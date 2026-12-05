use crate::token::LiveKitTokenGenerator;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use synapse_common::Result;
use synapse_spatial::{AreaOfInterest, ChunkCoord};
use tokio::sync::RwLock;

/// Returns the canonical LiveKit participant identity for a character (`player_{character_id}`).
pub fn player_identity(character_id: i64) -> String {
    format!("player_{}", character_id)
}

pub struct LiveKitRoomOrchestrator {
    host: String,
    token_generator: LiveKitTokenGenerator,
    active_rooms: Arc<RwLock<HashSet<String>>>,
    _client: reqwest::Client,
}

impl LiveKitRoomOrchestrator {
    pub fn new(host: String, api_key: String, api_secret: String) -> Self {
        Self {
            host,
            token_generator: LiveKitTokenGenerator::new(api_key, api_secret),
            active_rooms: Arc::new(RwLock::new(HashSet::new())),
            _client: reqwest::Client::new(),
        }
    }

    pub fn chunk_room_name(shard_id: i32, coord: ChunkCoord) -> String {
        format!("chunk_room_{}_{}_{}", shard_id, coord.x, coord.y)
    }

    pub fn chunk_layer_room_name(shard_id: i32, layer_id: u32, coord: ChunkCoord) -> String {
        if layer_id == 0 {
            Self::chunk_room_name(shard_id, coord)
        } else {
            format!("chunk_room_{}_l{}_{}_{}", shard_id, layer_id, coord.x, coord.y)
        }
    }

    pub fn player_identity(character_id: i64) -> String {
        player_identity(character_id)
    }

    pub fn phone_room_name(call_id: &str) -> String {
        format!("phone_call_{}", call_id)
    }

    /// Evaluates lazy room creation/destruction based on chunk population.
    /// Room created when chunk population >= 2.
    /// Room destroyed when chunk population <= 1.
    pub async fn handle_chunk_population_change(
        &self,
        shard_id: i32,
        coord: ChunkCoord,
        new_count: usize,
    ) -> Result<()> {
        let room_name = Self::chunk_room_name(shard_id, coord);

        if new_count >= 2 {
            let mut rooms = self.active_rooms.write().await;
            if !rooms.contains(&room_name) {
                tracing::info!(room = %room_name, population = new_count, "Creating LiveKit proximity voice room");
                rooms.insert(room_name);
                // Call LiveKit server API to initialize room if needed
            }
        } else if new_count <= 1 {
            let mut rooms = self.active_rooms.write().await;
            if rooms.remove(&room_name) {
                tracing::info!(room = %room_name, "Destroying LiveKit proximity voice room (population <= 1)");
                // Call LiveKit server API to delete room
            }
        }

        Ok(())
    }

    /// Mints proximity voice chat token, downgrading to listen-only if population exceeds mega-crowd threshold (500).
    pub fn mint_chunk_token(
        &self,
        participant_id: &str,
        shard_id: i32,
        coord: ChunkCoord,
        population: usize,
        mega_crowd_threshold: usize,
    ) -> Result<String> {
        self.mint_layer_chunk_token(
            participant_id,
            shard_id,
            0,
            coord,
            population,
            mega_crowd_threshold,
        )
    }

    /// Mints proximity voice chat token for a specific layer, downgrading to listen-only if population exceeds mega-crowd threshold.
    pub fn mint_layer_chunk_token(
        &self,
        participant_id: &str,
        shard_id: i32,
        layer_id: u32,
        coord: ChunkCoord,
        population: usize,
        mega_crowd_threshold: usize,
    ) -> Result<String> {
        let room_name = Self::chunk_layer_room_name(shard_id, layer_id, coord);
        let can_publish = population <= mega_crowd_threshold;
        let can_subscribe = true;

        if !can_publish {
            tracing::warn!(
                room = %room_name,
                population,
                "Mega-crowd threshold exceeded! Downgrading participant to listen-only mode"
            );
        }

        self.token_generator.create_room_token(
            participant_id,
            &room_name,
            can_publish,
            can_subscribe,
            6,
        )
    }

    /// Mints proximity voice tokens for all 9 chunks in the 3x3 Area of Interest around `center` on layer 0.
    /// Each entry is `(room_name, token)`, with `can_publish = population <= mega_crowd_threshold`
    /// and `can_subscribe = true` so the client can hand off mic publishing without reconnecting.
    pub fn mint_3x3_chunk_tokens(
        &self,
        participant_id: &str,
        shard_id: i32,
        center: ChunkCoord,
        chunk_populations: &HashMap<ChunkCoord, usize>,
        mega_crowd_threshold: usize,
    ) -> Result<Vec<(String, String)>> {
        self.mint_3x3_layer_tokens(
            participant_id,
            shard_id,
            0,
            center,
            chunk_populations,
            mega_crowd_threshold,
        )
    }

    /// Mints proximity voice tokens for all 9 chunks in the 3x3 Area of Interest around `center` on `layer_id`.
    pub fn mint_3x3_layer_tokens(
        &self,
        participant_id: &str,
        shard_id: i32,
        layer_id: u32,
        center: ChunkCoord,
        chunk_populations: &HashMap<ChunkCoord, usize>,
        mega_crowd_threshold: usize,
    ) -> Result<Vec<(String, String)>> {
        let coords = AreaOfInterest::get_3x3_grid(center);
        self.mint_layer_rooms_for_coords(
            participant_id,
            shard_id,
            layer_id,
            &coords,
            chunk_populations,
            mega_crowd_threshold,
        )
    }

    /// Mints proximity voice tokens for an arbitrary slice of chunk coordinates (e.g. `GridDelta.to_subscribe`) on layer 0.
    /// Each entry is `(room_name, token)`.
    pub fn mint_rooms_for_coords(
        &self,
        participant_id: &str,
        shard_id: i32,
        coords: &[ChunkCoord],
        chunk_populations: &HashMap<ChunkCoord, usize>,
        mega_crowd_threshold: usize,
    ) -> Result<Vec<(String, String)>> {
        self.mint_layer_rooms_for_coords(
            participant_id,
            shard_id,
            0,
            coords,
            chunk_populations,
            mega_crowd_threshold,
        )
    }

    /// Mints proximity voice tokens for an arbitrary slice of chunk coordinates on `layer_id`.
    pub fn mint_layer_rooms_for_coords(
        &self,
        participant_id: &str,
        shard_id: i32,
        layer_id: u32,
        coords: &[ChunkCoord],
        chunk_populations: &HashMap<ChunkCoord, usize>,
        mega_crowd_threshold: usize,
    ) -> Result<Vec<(String, String)>> {
        let mut tokens = Vec::with_capacity(coords.len());
        for &coord in coords {
            let room_name = Self::chunk_layer_room_name(shard_id, layer_id, coord);
            let population = chunk_populations.get(&coord).copied().unwrap_or(0);
            let token = self.mint_layer_chunk_token(
                participant_id,
                shard_id,
                layer_id,
                coord,
                population,
                mega_crowd_threshold,
            )?;
            tokens.push((room_name, token));
        }
        Ok(tokens)
    }

    /// Mints 1-on-1 private phone call token.
    pub fn mint_phone_token(&self, participant_id: &str, call_id: &str) -> Result<String> {
        let room_name = Self::phone_room_name(call_id);
        self.token_generator
            .create_room_token(participant_id, &room_name, true, true, 2)
    }

    pub fn sfu_url(&self) -> &str {
        &self.host
    }

    pub async fn is_room_active(&self, room_name: &str) -> bool {
        self.active_rooms.read().await.contains(room_name)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::token::LiveKitClaims;
    use jsonwebtoken::{decode, DecodingKey, Validation};

    fn decode_claims(token: &str, secret: &str) -> LiveKitClaims {
        decode::<LiveKitClaims>(
            token,
            &DecodingKey::from_secret(secret.as_bytes()),
            &Validation::default(),
        )
        .expect("token should decode")
        .claims
    }

    #[test]
    fn test_player_identity_format() {
        assert_eq!(player_identity(42), "player_42");
        assert_eq!(LiveKitRoomOrchestrator::player_identity(42), "player_42");
        assert_eq!(player_identity(0), "player_0");
    }

    #[test]
    fn test_mint_3x3_chunk_tokens_mints_all_9_rooms_with_expected_grants() {
        let secret = "test_secret";
        let orchestrator = LiveKitRoomOrchestrator::new(
            "ws://127.0.0.1:7880".to_string(),
            "devkey".to_string(),
            secret.to_string(),
        );
        let center = ChunkCoord::new(5, -3);
        let crowded = ChunkCoord::new(6, -3);
        let mut populations = HashMap::new();
        populations.insert(center, 10);
        populations.insert(crowded, 501);

        let identity = LiveKitRoomOrchestrator::player_identity(99);
        let tokens = orchestrator
            .mint_3x3_chunk_tokens(&identity, 2, center, &populations, 500)
            .expect("minting 3x3 tokens should succeed");

        assert_eq!(tokens.len(), 9);

        let expected_rooms: HashSet<String> = AreaOfInterest::get_3x3_grid(center)
            .into_iter()
            .map(|c| LiveKitRoomOrchestrator::chunk_room_name(2, c))
            .collect();
        let actual_rooms: HashSet<String> = tokens.iter().map(|(r, _)| r.clone()).collect();
        assert_eq!(actual_rooms, expected_rooms);

        let crowded_room = LiveKitRoomOrchestrator::chunk_room_name(2, crowded);
        for (room_name, jwt) in &tokens {
            let claims = decode_claims(jwt, secret);
            assert_eq!(claims.sub, "player_99");
            assert_eq!(claims.video.room.as_deref(), Some(room_name.as_str()));
            assert_eq!(claims.video.room_join, Some(true));
            assert_eq!(claims.video.can_subscribe, Some(true));
            let expected_publish = room_name != &crowded_room;
            assert_eq!(claims.video.can_publish, Some(expected_publish));
        }
    }

    #[test]
    fn test_mint_rooms_for_coords_empty_and_subset() {
        let secret = "test_secret";
        let orchestrator = LiveKitRoomOrchestrator::new(
            "ws://127.0.0.1:7880".to_string(),
            "devkey".to_string(),
            secret.to_string(),
        );
        let populations = HashMap::new();

        let empty = orchestrator
            .mint_rooms_for_coords("player_7", 1, &[], &populations, 500)
            .unwrap();
        assert!(empty.is_empty());

        let coords = vec![ChunkCoord::new(0, 0), ChunkCoord::new(1, 0)];
        let subset = orchestrator
            .mint_rooms_for_coords("player_7", 1, &coords, &populations, 500)
            .unwrap();
        assert_eq!(subset.len(), 2);
        assert_eq!(subset[0].0, "chunk_room_1_0_0");
        assert_eq!(subset[1].0, "chunk_room_1_1_0");
        for (room_name, jwt) in &subset {
            let claims = decode_claims(jwt, secret);
            assert_eq!(claims.sub, "player_7");
            assert_eq!(claims.video.room.as_deref(), Some(room_name.as_str()));
            assert_eq!(claims.video.can_publish, Some(true));
            assert_eq!(claims.video.can_subscribe, Some(true));
        }
    }
}
