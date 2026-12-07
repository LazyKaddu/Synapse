use crate::engine::session::PlayerSession;
use dashmap::DashMap;
use std::collections::HashSet;
use std::sync::Arc;
use std::time::{Duration, Instant};
use synapse_spatial::{AreaOfInterest, ChunkCoord, GridDelta, WorldPos};

#[derive(Debug, Clone)]
pub struct RemotePlayerState {
    pub pos: WorldPos,
    pub chunk: ChunkCoord,
    pub layer_id: u32,
    pub last_seen: Instant,
}

pub struct SpatialGrid {
    // Maps character_id -> PlayerSession
    pub sessions: Arc<DashMap<i64, PlayerSession>>,
    // Maps ChunkCoord -> Set of character_ids currently located in that chunk
    pub chunk_players: Arc<DashMap<ChunkCoord, HashSet<i64>>>,
    // Maps ChunkCoord -> Set of character_ids subscribed to this chunk's AOI updates
    pub chunk_subscribers: Arc<DashMap<ChunkCoord, HashSet<i64>>>,
    // Lightweight cache of players hosted on remote pods for AudioCuller
    pub remote_players: Arc<DashMap<i64, RemotePlayerState>>,
    // Queued player positions where an interact/wave action should trigger nearby Villager wave-backs
    pub npc_wave_triggers: std::sync::Mutex<Vec<WorldPos>>,
}

impl Default for SpatialGrid {
    fn default() -> Self {
        Self::new()
    }
}

impl SpatialGrid {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(DashMap::new()),
            chunk_players: Arc::new(DashMap::new()),
            chunk_subscribers: Arc::new(DashMap::new()),
            remote_players: Arc::new(DashMap::new()),
            npc_wave_triggers: std::sync::Mutex::new(Vec::new()),
        }
    }

    pub fn upsert_remote_player(&self, character_id: i64, pos: WorldPos, chunk: ChunkCoord) {
        self.upsert_remote_player_in_layer(character_id, pos, chunk, 0);
    }

    pub fn upsert_remote_player_in_layer(
        &self,
        character_id: i64,
        pos: WorldPos,
        chunk: ChunkCoord,
        layer_id: u32,
    ) {
        if self.sessions.contains_key(&character_id) {
            return;
        }
        self.remote_players.insert(
            character_id,
            RemotePlayerState {
                pos,
                chunk,
                layer_id,
                last_seen: Instant::now(),
            },
        );
    }

    pub fn prune_stale_remote_players(&self, max_age: Duration) {
        let now = Instant::now();
        self.remote_players
            .retain(|_, state| now.duration_since(state.last_seen) <= max_age);
    }

    pub fn insert_player(&self, session: PlayerSession) {
        let character_id = session.character_id;
        let chunk = session.current_chunk;

        // Register in chunk players
        self.chunk_players
            .entry(chunk)
            .or_default()
            .insert(character_id);

        // Subscribe to initial 3x3 grid
        let grid_3x3 = AreaOfInterest::get_3x3_grid(chunk);
        for c in grid_3x3 {
            self.chunk_subscribers
                .entry(c)
                .or_default()
                .insert(character_id);
        }

        self.sessions.insert(character_id, session);
    }

    pub fn remove_player(&self, character_id: i64) -> Option<PlayerSession> {
        if let Some((_, session)) = self.sessions.remove(&character_id) {
            // Remove from current chunk
            if let Some(mut set) = self.chunk_players.get_mut(&session.current_chunk) {
                set.remove(&character_id);
            }

            // Unsubscribe from 3x3 grid
            let grid_3x3 = AreaOfInterest::get_3x3_grid(session.current_chunk);
            for c in grid_3x3 {
                if let Some(mut subscribers) = self.chunk_subscribers.get_mut(&c) {
                    subscribers.remove(&character_id);
                }
            }

            Some(session)
        } else {
            None
        }
    }

    /// Removes a player session only if it matches `connection_id`, preventing a stale
    /// socket's disconnect cleanup from evicting a newer active connection for the same character.
    pub fn remove_player_if_connection(
        &self,
        character_id: i64,
        connection_id: u64,
    ) -> Option<PlayerSession> {
        let matches = self
            .sessions
            .get(&character_id)
            .is_some_and(|s| s.connection_id == connection_id);
        if matches {
            self.remove_player(character_id)
        } else {
            None
        }
    }

    pub fn update_player_position(
        &self,
        character_id: i64,
        new_pos: WorldPos,
        chunk_size: f32,
    ) -> Option<GridDelta> {
        let mut session = self.sessions.get_mut(&character_id)?;
        session.position = new_pos;

        let new_chunk = new_pos.to_chunk(chunk_size);
        let old_chunk = session.current_chunk;

        if old_chunk != new_chunk {
            // Cross-boundary chunk transition
            session.current_chunk = new_chunk;

            // Update chunk players
            if let Some(mut old_set) = self.chunk_players.get_mut(&old_chunk) {
                old_set.remove(&character_id);
            }
            self.chunk_players
                .entry(new_chunk)
                .or_default()
                .insert(character_id);

            // Compute grid diff
            let delta = AreaOfInterest::calculate_diff(old_chunk, new_chunk);

            // Unsubscribe trailing chunks
            for c in &delta.to_unsubscribe {
                if let Some(mut sub) = self.chunk_subscribers.get_mut(c) {
                    sub.remove(&character_id);
                }
            }

            // Subscribe new chunks
            for c in &delta.to_subscribe {
                self.chunk_subscribers
                    .entry(*c)
                    .or_default()
                    .insert(character_id);
            }

            Some(delta)
        } else {
            None
        }
    }

    /// Retrieves all subscribers for a given chunk to broadcast neighbor movement
    pub fn get_chunk_subscribers(&self, chunk: ChunkCoord) -> Vec<i64> {
        self.chunk_subscribers
            .get(&chunk)
            .map(|s| s.iter().copied().collect())
            .unwrap_or_default()
    }

    /// Retrieves subscribers for a given chunk who are currently on `layer_id`.
    pub fn get_chunk_subscribers_in_layer(&self, chunk: ChunkCoord, layer_id: u32) -> Vec<i64> {
        self.chunk_subscribers
            .get(&chunk)
            .map(|s| {
                s.iter()
                    .copied()
                    .filter(|id| self.sessions.get(id).is_some_and(|sess| sess.layer_id == layer_id))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Counts how many local and remote players are currently in `(chunk, layer_id)`.
    pub fn count_players_in_chunk_layer(&self, chunk: ChunkCoord, layer_id: u32) -> usize {
        let local_count = self
            .chunk_players
            .get(&chunk)
            .map(|ids| {
                ids.iter()
                    .filter(|id| self.sessions.get(id).is_some_and(|s| s.layer_id == layer_id))
                    .count()
            })
            .unwrap_or(0);
        let remote_count = self
            .remote_players
            .iter()
            .filter(|entry| {
                !self.sessions.contains_key(entry.key())
                    && entry.value().chunk == chunk
                    && entry.value().layer_id == layer_id
            })
            .count();
        local_count + remote_count
    }

    /// Scans `layer_id = 0, 1, 2, ...` and returns the lowest layer whose population
    /// in `chunk` is strictly less than `threshold`.
    pub fn assign_layer_for_chunk(&self, chunk: ChunkCoord, threshold: usize) -> u32 {
        let limit = threshold.max(1);
        let mut layer_id = 0u32;
        while self.count_players_in_chunk_layer(chunk, layer_id) >= limit {
            layer_id = layer_id.saturating_add(1);
        }
        layer_id
    }

    /// Switches a local player's active `layer_id` and clears stale audio subscriptions.
    pub fn switch_player_layer(&self, character_id: i64, new_layer: u32) -> bool {
        if let Some(mut session) = self.sessions.get_mut(&character_id) {
            session.layer_id = new_layer;
            session.subscribed_audio_tracks.clear();
            true
        } else {
            false
        }
    }

    /// Gets candidate players located in chunks surrounding a center chunk (local + remote pods)
    pub fn get_nearby_candidates(&self, center: ChunkCoord) -> Vec<(u32, WorldPos)> {
        let grid = AreaOfInterest::get_3x3_grid(center);
        let grid_set: HashSet<ChunkCoord> = grid.iter().copied().collect();
        let mut candidates = Vec::new();

        for c in grid {
            if let Some(player_ids) = self.chunk_players.get(&c) {
                for id in player_ids.iter() {
                    if let Some(session) = self.sessions.get(id) {
                        candidates.push((*id as u32, session.position));
                    }
                }
            }
        }

        for entry in self.remote_players.iter() {
            let id = *entry.key();
            if !self.sessions.contains_key(&id) && grid_set.contains(&entry.value().chunk) {
                candidates.push((id as u32, entry.value().pos));
            }
        }

        candidates
    }

    /// Gets candidate players in chunks surrounding `center` who are on `layer_id`.
    pub fn get_nearby_candidates_in_layer(
        &self,
        center: ChunkCoord,
        layer_id: u32,
    ) -> Vec<(u32, WorldPos)> {
        let grid = AreaOfInterest::get_3x3_grid(center);
        let grid_set: HashSet<ChunkCoord> = grid.iter().copied().collect();
        let mut candidates = Vec::new();

        for c in grid {
            if let Some(player_ids) = self.chunk_players.get(&c) {
                for id in player_ids.iter() {
                    if let Some(session) = self.sessions.get(id) {
                        if session.layer_id == layer_id {
                            candidates.push((*id as u32, session.position));
                        }
                    }
                }
            }
        }

        for entry in self.remote_players.iter() {
            let id = *entry.key();
            let remote = entry.value();
            if !self.sessions.contains_key(&id)
                && remote.layer_id == layer_id
                && grid_set.contains(&remote.chunk)
            {
                candidates.push((id as u32, remote.pos));
            }
        }

        candidates
    }
}
