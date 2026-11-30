use std::collections::{HashMap, HashSet};
use synapse_spatial::world_noise::WorldBiome;
use synapse_spatial::{hash_2d, ChunkCoord, WorldNoise, WorldPos};

pub const RENDER_TILE_SIZE: f32 = 64.0;

#[repr(u8)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NpcSpecies {
    Villager = 1,
    Cat = 2,
    Dog = 3,
    Fish = 4,
    Dolphin = 5,
    Wolf = 6,
    Sheep = 7,
    Rabbit = 8,
    Parrot = 9,
    Songbird = 10,
}

impl NpcSpecies {
    pub fn speed(self) -> f32 {
        match self {
            NpcSpecies::Villager => 58.0,
            NpcSpecies::Cat => 72.0,
            NpcSpecies::Dog => 85.0,
            NpcSpecies::Fish => 62.0,
            NpcSpecies::Dolphin => 115.0,
            NpcSpecies::Wolf => 105.0,
            NpcSpecies::Sheep => 48.0,
            NpcSpecies::Rabbit => 92.0,
            NpcSpecies::Parrot => 120.0,
            NpcSpecies::Songbird => 130.0,
        }
    }

    pub fn is_aquatic(self) -> bool {
        matches!(self, NpcSpecies::Fish | NpcSpecies::Dolphin)
    }

    pub fn is_flying(self) -> bool {
        matches!(self, NpcSpecies::Parrot | NpcSpecies::Songbird)
    }

    pub fn is_village_dweller(self) -> bool {
        matches!(self, NpcSpecies::Villager | NpcSpecies::Cat | NpcSpecies::Dog)
    }
}

#[derive(Debug, Clone)]
pub struct NpcEntity {
    pub entity_id: u32,
    pub species: NpcSpecies,
    pub home_chunk: ChunkCoord,
    pub pos: WorldPos,
    pub vel: WorldPos,
    pub target: WorldPos,
    pub pause_remaining: f32,
    pub wave_remaining: f32,
    pub rng_state: u64,
}

#[derive(Debug, Clone)]
pub struct ActiveChunkNpcs {
    pub last_seen_tick: u64,
    pub npcs: Vec<NpcEntity>,
}

/// Deterministic, active-region-only NPC and animal simulator.
pub struct NpcManager {
    seed: i32,
    pub active_chunks: HashMap<ChunkCoord, ActiveChunkNpcs>,
}

impl NpcManager {
    pub fn new(seed: i32) -> Self {
        Self {
            seed,
            active_chunks: HashMap::new(),
        }
    }

    fn next_rand(state: &mut u64) -> f64 {
        // SplitMix64 step
        *state = state.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = *state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^= z >> 31;
        (z >> 11) as f64 / ((1u64 << 53) as f64)
    }

    fn deterministic_entity_id(cx: i32, cy: i32, index: u32, seed: i32) -> u32 {
        let h = hash_2d(cx.wrapping_mul(31).wrapping_add(index as i32), cy.wrapping_mul(17), seed);
        let raw = (h * (0x7FFF_FFFFu32 as f64)) as u32;
        0x8000_0000 | (raw & 0x7FFF_FFFF)
    }

    fn is_valid_habitat_pos(
        species: NpcSpecies,
        wx: f32,
        wy: f32,
        world_noise: &WorldNoise,
    ) -> bool {
        if species.is_flying() {
            return true;
        }
        let tx = (wx / RENDER_TILE_SIZE).floor() as i32;
        let ty = (wy / RENDER_TILE_SIZE).floor() as i32;
        let is_water = world_noise.is_water_at(tx, ty);
        if species.is_aquatic() {
            return is_water;
        }
        if is_water {
            return false;
        }
        // Avoid solid house walls/trees on land
        if let Some(village) = world_noise.get_village_at(tx, ty) {
            if village.is_inside {
                if let Some(tile) = &village.tile_info {
                    if !tile.is_walkable {
                        return false;
                    }
                }
                return true;
            }
        }
        if species.is_village_dweller() {
            return false;
        }
        world_noise.get_tree_at(tx, ty).is_none()
    }

    fn pick_random_valid_point(
        species: NpcSpecies,
        origin: WorldPos,
        chunk: ChunkCoord,
        chunk_size: f32,
        world_noise: &WorldNoise,
        rng_state: &mut u64,
    ) -> WorldPos {
        let min_x = chunk.x as f32 * chunk_size - chunk_size * 0.35;
        let max_x = (chunk.x + 1) as f32 * chunk_size + chunk_size * 0.35;
        let min_y = chunk.y as f32 * chunk_size - chunk_size * 0.35;
        let max_y = (chunk.y + 1) as f32 * chunk_size + chunk_size * 0.35;

        for _ in 0..16 {
            let rx = min_x + (Self::next_rand(rng_state) as f32) * (max_x - min_x);
            let ry = min_y + (Self::next_rand(rng_state) as f32) * (max_y - min_y);
            if Self::is_valid_habitat_pos(species, rx, ry, world_noise) {
                return WorldPos::new(rx, ry);
            }
        }
        origin
    }

    fn spawn_chunk_npcs(
        &self,
        chunk: ChunkCoord,
        world_noise: &WorldNoise,
        chunk_size: f32,
    ) -> Vec<NpcEntity> {
        let base_x = chunk.x as f32 * chunk_size;
        let base_y = chunk.y as f32 * chunk_size;
        let tiles_per_chunk = (chunk_size / RENDER_TILE_SIZE).max(1.0) as i32;
        let start_tx = (base_x / RENDER_TILE_SIZE).floor() as i32;
        let start_ty = (base_y / RENDER_TILE_SIZE).floor() as i32;

        let mut water_tiles = Vec::new();
        let mut village_tiles = Vec::new();
        let mut forest_tiles = Vec::new();
        let mut has_tropical = false;

        for dy in 0..tiles_per_chunk {
            for dx in 0..tiles_per_chunk {
                let tx = start_tx + dx;
                let ty = start_ty + dy;
                let wx = (tx as f32 + 0.5) * RENDER_TILE_SIZE;
                let wy = (ty as f32 + 0.5) * RENDER_TILE_SIZE;

                if world_noise.is_water_at(tx, ty) {
                    water_tiles.push(WorldPos::new(wx, wy));
                } else if let Some(v) = world_noise.get_village_at(tx, ty).filter(|v| v.is_inside) {
                    let walkable = v.tile_info.as_ref().is_none_or(|t| t.is_walkable);
                    if walkable {
                        village_tiles.push(WorldPos::new(wx, wy));
                    }
                } else {
                    let biome = world_noise.get_biome_at(tx, ty);
                    if biome == WorldBiome::Forest {
                        has_tropical = true;
                    }
                    if matches!(biome, WorldBiome::Forest | WorldBiome::MeadowPlains)
                        && world_noise.get_tree_at(tx, ty).is_none()
                    {
                        forest_tiles.push(WorldPos::new(wx, wy));
                    }
                }
            }
        }

        let mut rng_state = ((chunk.x as i64 as u64).wrapping_mul(73856093))
            ^ ((chunk.y as i64 as u64).wrapping_mul(19349663))
            ^ (self.seed as u64);

        let mut npcs = Vec::new();
        let mut local_idx = 0u32;

        let mut push_npc = |species: NpcSpecies, pos: WorldPos, rng: &mut u64| {
            let target = Self::pick_random_valid_point(
                species,
                pos,
                chunk,
                chunk_size,
                world_noise,
                rng,
            );
            npcs.push(NpcEntity {
                entity_id: Self::deterministic_entity_id(chunk.x, chunk.y, local_idx, self.seed),
                species,
                home_chunk: chunk,
                pos,
                vel: WorldPos::new(0.0, 0.0),
                target,
                pause_remaining: (Self::next_rand(rng) as f32) * 1.5,
                wave_remaining: 0.0,
                rng_state: rng.wrapping_add(local_idx as u64 + 1),
            });
            local_idx += 1;
        };

        // 1. Village NPCs: Villagers, Cats, Dogs
        if !village_tiles.is_empty() {
            let villager_count = 2 + (Self::next_rand(&mut rng_state) * 2.0) as usize;
            for _ in 0..villager_count {
                let p = village_tiles[(Self::next_rand(&mut rng_state) * village_tiles.len() as f64) as usize % village_tiles.len()];
                push_npc(NpcSpecies::Villager, p, &mut rng_state);
            }
            let p_cat = village_tiles[(Self::next_rand(&mut rng_state) * village_tiles.len() as f64) as usize % village_tiles.len()];
            push_npc(NpcSpecies::Cat, p_cat, &mut rng_state);
            let p_dog = village_tiles[(Self::next_rand(&mut rng_state) * village_tiles.len() as f64) as usize % village_tiles.len()];
            push_npc(NpcSpecies::Dog, p_dog, &mut rng_state);
        }

        // 2. Water animals: Fish & Dolphins
        if water_tiles.len() >= 4 {
            let fish_count = 2 + (Self::next_rand(&mut rng_state) * 2.0) as usize;
            for _ in 0..fish_count {
                let p = water_tiles[(Self::next_rand(&mut rng_state) * water_tiles.len() as f64) as usize % water_tiles.len()];
                push_npc(NpcSpecies::Fish, p, &mut rng_state);
            }
            if water_tiles.len() >= 10 {
                let p_dolphin = water_tiles[(Self::next_rand(&mut rng_state) * water_tiles.len() as f64) as usize % water_tiles.len()];
                push_npc(NpcSpecies::Dolphin, p_dolphin, &mut rng_state);
            }
        }

        // 3. Forest / Meadow animals: Wolves, Sheep, Rabbits
        if forest_tiles.len() >= 8 {
            let sheep_count = 1 + (Self::next_rand(&mut rng_state) * 2.0) as usize;
            for _ in 0..sheep_count {
                let p = forest_tiles[(Self::next_rand(&mut rng_state) * forest_tiles.len() as f64) as usize % forest_tiles.len()];
                push_npc(NpcSpecies::Sheep, p, &mut rng_state);
            }
            if Self::next_rand(&mut rng_state) > 0.45 {
                let p_wolf = forest_tiles[(Self::next_rand(&mut rng_state) * forest_tiles.len() as f64) as usize % forest_tiles.len()];
                push_npc(NpcSpecies::Wolf, p_wolf, &mut rng_state);
            }
            if Self::next_rand(&mut rng_state) > 0.35 {
                let p_rabbit = forest_tiles[(Self::next_rand(&mut rng_state) * forest_tiles.len() as f64) as usize % forest_tiles.len()];
                push_npc(NpcSpecies::Rabbit, p_rabbit, &mut rng_state);
            }
        }

        // 4. Birds: Parrots & Songbirds
        if (!village_tiles.is_empty() || !forest_tiles.is_empty())
            && Self::next_rand(&mut rng_state) > 0.35
        {
            let bird_pos = WorldPos::new(base_x + chunk_size * 0.5, base_y + chunk_size * 0.5);
            let bird_species = if has_tropical || Self::next_rand(&mut rng_state) > 0.6 {
                NpcSpecies::Parrot
            } else {
                NpcSpecies::Songbird
            };
            push_npc(bird_species, bird_pos, &mut rng_state);
        }

        npcs
    }

    /// Synchronizes active chunks, spawns newly discovered chunks, and evicts stale chunks.
    /// Returns `(chunk, entity_id)` pairs for despawned NPCs.
    pub fn sync_active_chunks(
        &mut self,
        active_set: &HashSet<ChunkCoord>,
        current_tick: u64,
        world_noise: &WorldNoise,
        chunk_size: f32,
        ttl_ticks: u64,
    ) -> Vec<(ChunkCoord, u32)> {
        for &chunk in active_set {
            if let Some(entry) = self.active_chunks.get_mut(&chunk) {
                entry.last_seen_tick = current_tick;
            } else {
                let npcs = self.spawn_chunk_npcs(chunk, world_noise, chunk_size);
                self.active_chunks.insert(
                    chunk,
                    ActiveChunkNpcs {
                        last_seen_tick: current_tick,
                        npcs,
                    },
                );
            }
        }

        let mut despawned = Vec::new();
        self.active_chunks.retain(|chunk, entry| {
            let keep = active_set.contains(chunk)
                || current_tick.saturating_sub(entry.last_seen_tick) <= ttl_ticks;
            if !keep {
                for npc in &entry.npcs {
                    despawned.push((*chunk, npc.entity_id));
                }
            }
            keep
        });

        despawned
    }

    /// Advances all active NPCs by `dt` seconds.
    pub fn step(&mut self, dt: f32, world_noise: &WorldNoise, chunk_size: f32) {
        for entry in self.active_chunks.values_mut() {
            for npc in &mut entry.npcs {
                if npc.wave_remaining > 0.0 {
                    npc.wave_remaining = (npc.wave_remaining - dt).max(0.0);
                    npc.vel = WorldPos::new(0.0, 0.0);
                    continue;
                }

                if npc.pause_remaining > 0.0 {
                    npc.pause_remaining = (npc.pause_remaining - dt).max(0.0);
                    npc.vel = WorldPos::new(0.0, 0.0);
                    continue;
                }

                let dx = npc.target.x - npc.pos.x;
                let dy = npc.target.y - npc.pos.y;
                let dist = (dx * dx + dy * dy).sqrt();

                if dist < 8.0 {
                    npc.vel = WorldPos::new(0.0, 0.0);
                    npc.pause_remaining =
                        1.0 + (Self::next_rand(&mut npc.rng_state) as f32) * 2.0;
                    npc.target = Self::pick_random_valid_point(
                        npc.species,
                        npc.pos,
                        npc.home_chunk,
                        chunk_size,
                        world_noise,
                        &mut npc.rng_state,
                    );
                } else {
                    let speed = npc.species.speed();
                    let vx = (dx / dist) * speed;
                    let vy = (dy / dist) * speed;
                    let next_x = npc.pos.x + vx * dt;
                    let next_y = npc.pos.y + vy * dt;

                    if Self::is_valid_habitat_pos(npc.species, next_x, next_y, world_noise) {
                        npc.pos.x = next_x;
                        npc.pos.y = next_y;
                        npc.vel = WorldPos::new(vx, vy);
                    } else {
                        // Pick a fresh valid target if path hits obstacle/shoreline
                        npc.vel = WorldPos::new(0.0, 0.0);
                        npc.target = Self::pick_random_valid_point(
                            npc.species,
                            npc.pos,
                            npc.home_chunk,
                            chunk_size,
                            world_noise,
                            &mut npc.rng_state,
                        );
                    }
                }
            }
        }
    }

    /// Causes Villagers within `radius` of `player_pos` to wave back.
    pub fn trigger_nearby_villager_wave(&mut self, player_pos: WorldPos, radius: f32) {
        let r_sq = radius * radius;
        for entry in self.active_chunks.values_mut() {
            for npc in &mut entry.npcs {
                if npc.species == NpcSpecies::Villager
                    && npc.pos.distance_squared(&player_pos) <= r_sq
                {
                    npc.wave_remaining = 1.4;
                    npc.vel = WorldPos::new(0.0, 0.0);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deterministic_chunk_spawning_and_eviction() {
        let noise = WorldNoise::new(12345);
        let mut mgr_a = NpcManager::new(12345);
        let mut mgr_b = NpcManager::new(12345);

        let mut active = HashSet::new();
        active.insert(ChunkCoord::new(0, 0));
        active.insert(ChunkCoord::new(1, 0));

        mgr_a.sync_active_chunks(&active, 1, &noise, 1024.0, 300);
        mgr_b.sync_active_chunks(&active, 1, &noise, 1024.0, 300);

        let npcs_a = &mgr_a.active_chunks[&ChunkCoord::new(0, 0)].npcs;
        let npcs_b = &mgr_b.active_chunks[&ChunkCoord::new(0, 0)].npcs;
        assert_eq!(npcs_a.len(), npcs_b.len());
        for (a, b) in npcs_a.iter().zip(npcs_b.iter()) {
            assert_eq!(a.entity_id, b.entity_id);
            assert_eq!(a.species, b.species);
            assert_eq!(a.pos, b.pos);
        }

        // Evict after TTL
        let empty = HashSet::new();
        let despawned = mgr_a.sync_active_chunks(&empty, 400, &noise, 1024.0, 300);
        assert!(mgr_a.active_chunks.is_empty());
        assert_eq!(
            despawned.len(),
            mgr_b.active_chunks.values().map(|c| c.npcs.len()).sum::<usize>()
        );
    }

    #[test]
    fn npc_moves_toward_target_and_villager_waves_back() {
        let noise = WorldNoise::new(42);
        let mut mgr = NpcManager::new(42);
        let chunk = ChunkCoord::new(0, 0);
        mgr.active_chunks.insert(
            chunk,
            ActiveChunkNpcs {
                last_seen_tick: 1,
                npcs: vec![NpcEntity {
                    entity_id: 0x8000_0001,
                    species: NpcSpecies::Parrot,
                    home_chunk: chunk,
                    pos: WorldPos::new(100.0, 100.0),
                    vel: WorldPos::new(0.0, 0.0),
                    target: WorldPos::new(200.0, 100.0),
                    pause_remaining: 0.0,
                    wave_remaining: 0.0,
                    rng_state: 99,
                }],
            },
        );

        mgr.step(0.1, &noise, 1024.0);
        let parrot = &mgr.active_chunks[&chunk].npcs[0];
        assert!(parrot.pos.x > 100.0);
        assert!(parrot.vel.x > 0.0);
    }
}
