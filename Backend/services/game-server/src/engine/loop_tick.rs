use crate::engine::grid::SpatialGrid;
use crate::engine::npc::NpcManager;
use crate::engine::pubsub::PubSubContext;
use crate::engine::session::{OutgoingMessage, QueuedInput, MAX_INPUT_DT_MS};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;
use synapse_common::AppConfig;
use synapse_livekit::LiveKitRoomOrchestrator;
use synapse_protocol::{ServerBinaryPacket, SocialMessage, VoiceRoomToken};
use synapse_spatial::{
    AreaOfInterest, AudioCuller, ChunkCoord, CollisionEngine, GridDelta, WorldNoise, WorldPos,
};

const DEFAULT_MEGA_CROWD_THRESHOLD: usize = 500;

pub(crate) fn chunk_populations_for_layer(
    grid: &SpatialGrid,
    layer_id: u32,
    coords: &[ChunkCoord],
) -> HashMap<ChunkCoord, usize> {
    let mut pops = HashMap::with_capacity(coords.len());
    for &c in coords {
        pops.insert(c, grid.count_players_in_chunk_layer(c, layer_id));
    }
    pops
}

pub(crate) fn build_voice_sync_rooms(
    grid: &SpatialGrid,
    livekit: &LiveKitRoomOrchestrator,
    character_id: i64,
    shard_id: i32,
    layer_id: u32,
    center: ChunkCoord,
    mega_crowd_threshold: usize,
) -> Option<SocialMessage> {
    let coords = AreaOfInterest::get_3x3_grid(center);
    let pops = chunk_populations_for_layer(grid, layer_id, &coords);
    let participant_id = LiveKitRoomOrchestrator::player_identity(character_id);
    let minted = livekit
        .mint_3x3_layer_tokens(
            &participant_id,
            shard_id,
            layer_id,
            center,
            &pops,
            mega_crowd_threshold,
        )
        .ok()?;
    let rooms = minted
        .into_iter()
        .map(|(room_name, token)| VoiceRoomToken { room_name, token })
        .collect();
    Some(SocialMessage::VoiceSyncRooms {
        sfu_url: livekit.sfu_url().to_string(),
        publish_room: LiveKitRoomOrchestrator::chunk_layer_room_name(shard_id, layer_id, center),
        rooms,
        layer_id: Some(layer_id),
    })
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn build_voice_rooms_delta(
    grid: &SpatialGrid,
    livekit: &LiveKitRoomOrchestrator,
    character_id: i64,
    shard_id: i32,
    layer_id: u32,
    new_chunk: ChunkCoord,
    delta: &GridDelta,
    mega_crowd_threshold: usize,
) -> Option<SocialMessage> {
    let pops = chunk_populations_for_layer(grid, layer_id, &delta.to_subscribe);
    let participant_id = LiveKitRoomOrchestrator::player_identity(character_id);
    let minted = livekit
        .mint_layer_rooms_for_coords(
            &participant_id,
            shard_id,
            layer_id,
            &delta.to_subscribe,
            &pops,
            mega_crowd_threshold,
        )
        .ok()?;
    let join = minted
        .into_iter()
        .map(|(room_name, token)| VoiceRoomToken { room_name, token })
        .collect();
    let leave = delta
        .to_unsubscribe
        .iter()
        .map(|c| LiveKitRoomOrchestrator::chunk_layer_room_name(shard_id, layer_id, *c))
        .collect();
    Some(SocialMessage::VoiceRoomsDelta {
        publish_room: LiveKitRoomOrchestrator::chunk_layer_room_name(
            shard_id, layer_id, new_chunk,
        ),
        join,
        leave,
    })
}

/// Runs one audio-culling pass across all local sessions, persisting
/// `culled_tracks` back into `session.subscribed_audio_tracks` for hysteresis
/// and emitting `VOICE_SET_TRACKS` with `player_{id}` identities.
pub fn run_audio_culling_tick(grid: &SpatialGrid, audio_culler: &AudioCuller) {
    let player_ids: Vec<i64> = grid.sessions.iter().map(|s| *s.key()).collect();
    for character_id in player_ids {
        let Some((pos, chunk, layer_id, prev_tracks)) = grid.sessions.get(&character_id).map(|s| {
            (
                s.position,
                s.current_chunk,
                s.layer_id,
                s.subscribed_audio_tracks.clone(),
            )
        }) else {
            continue;
        };

        let mut candidates = grid.get_nearby_candidates_in_layer(chunk, layer_id);
        candidates.retain(|(id, _)| *id != character_id as u32);
        let culled_tracks = audio_culler.cull_audio_tracks(&pos, &prev_tracks, candidates);

        let track_names: Vec<String> = culled_tracks
            .iter()
            .map(|id| LiveKitRoomOrchestrator::player_identity(*id as i64))
            .collect();

        let voice_msg = SocialMessage::VoiceSetTracks {
            subscribe_to: track_names,
        };

        if let Some(mut session) = grid.sessions.get_mut(&character_id) {
            session.subscribed_audio_tracks = culled_tracks;
            if let Ok(json_str) = serde_json::to_string(&voice_msg) {
                session.send(OutgoingMessage::Text(json_str));
            }
        }
    }
}
use synapse_storage::{spatial_topic, RedisStateCache, SpatialPubSubEvent, WarmPlayerState};
use tokio::time::interval;

/// Exchanges `SocialMessage::CharacterDesignSync` in both directions between
/// `character_id` and all players on `layer_id` currently located in `chunks`.
pub(crate) fn exchange_design_sync_for_chunks(
    grid: &SpatialGrid,
    character_id: i64,
    layer_id: u32,
    chunks: &[ChunkCoord],
) {
    let Some(my_design_code) = grid.sessions.get(&character_id).map(|s| s.design_code.clone())
    else {
        return;
    };

    let mut neighbor_ids = Vec::new();
    for chunk in chunks {
        if let Some(ids) = grid.chunk_players.get(chunk) {
            for &id in ids.iter() {
                if id != character_id {
                    neighbor_ids.push(id);
                }
            }
        }
    }

    let my_sync_json = serde_json::to_string(&SocialMessage::CharacterDesignSync {
        character_id,
        design_code: my_design_code,
    })
    .ok();

    for other_id in neighbor_ids {
        let Some((other_layer, other_design_code)) = grid
            .sessions
            .get(&other_id)
            .map(|s| (s.layer_id, s.design_code.clone()))
        else {
            continue;
        };
        if other_layer != layer_id {
            continue;
        }

        if let Some(ref json) = my_sync_json {
            if let Some(other_session) = grid.sessions.get(&other_id) {
                other_session.send(OutgoingMessage::Text(json.clone()));
            }
        }

        if let Ok(other_json) = serde_json::to_string(&SocialMessage::CharacterDesignSync {
            character_id: other_id,
            design_code: other_design_code,
        }) {
            if let Some(my_session) = grid.sessions.get(&character_id) {
                my_session.send(OutgoingMessage::Text(other_json));
            }
        }
    }
}

/// Simulates one 60Hz tick for all connected players and, on broadcast ticks,
/// emits `PlayerStateAck` (0x13) to each player and `NeighborMovement` (0x10)
/// to AOI subscribers. Returns any chunk crossings `(character_id, shard_id, layer_id, new_chunk, delta)`.
pub fn simulate_and_broadcast_tick(
    grid: &SpatialGrid,
    collision: &CollisionEngine,
    tick_counter: u64,
    chunk_size: f32,
    broadcast_interval_ticks: u64,
) -> Vec<(i64, i32, u32, ChunkCoord, GridDelta)> {
    // 1. Simulate queued inputs at 60Hz
    let player_ids: Vec<i64> = grid.sessions.iter().map(|s| *s.key()).collect();
    let mut crossings = Vec::new();

    for character_id in player_ids {
        let (start_pos, drained_inputs) = {
            let Some(mut session) = grid.sessions.get_mut(&character_id) else {
                continue;
            };
            let inputs: Vec<QueuedInput> = session.input_queue.drain(..).collect();
            (session.position, inputs)
        };

        if drained_inputs.is_empty() {
            if let Some(mut session) = grid.sessions.get_mut(&character_id) {
                session.velocity = WorldPos::new(0.0, 0.0);
            }
            continue;
        }

        let mut pos_x = start_pos.x as f64;
        let mut pos_y = start_pos.y as f64;
        let mut final_vel = WorldPos::new(0.0, 0.0);
        let mut last_seq = None;

        for input in drained_inputs {
            let raw_dx = input.dx as f64;
            let raw_dy = input.dy as f64;
            let (dir_x, dir_y) = if raw_dx != 0.0 || raw_dy != 0.0 {
                let len = (raw_dx * raw_dx + raw_dy * raw_dy).sqrt();
                (raw_dx / len, raw_dy / len)
            } else {
                (0.0, 0.0)
            };

            let speed = if input.sprint {
                collision.sprint_speed
            } else {
                collision.base_speed
            };
            let dt = (input.dt_ms.min(MAX_INPUT_DT_MS) as f64) / 1000.0;

            let res = collision.resolve_movement(
                pos_x,
                pos_y,
                dir_x,
                dir_y,
                speed,
                dt,
                collision.player_half_size,
                collision.player_half_size,
            );
            pos_x = res.new_x;
            pos_y = res.new_y;

            let vx = if res.x_blocked || dir_x == 0.0 {
                0.0
            } else {
                (dir_x * speed) as f32
            };
            let vy = if res.y_blocked || dir_y == 0.0 {
                0.0
            } else {
                (dir_y * speed) as f32
            };
            final_vel = WorldPos::new(vx, vy);
            last_seq = Some(input.seq);
        }

        if let Some(mut session) = grid.sessions.get_mut(&character_id) {
            session.velocity = final_vel;
            if let Some(seq) = last_seq {
                session.last_processed_seq = seq;
            }
        }

        let new_pos = WorldPos::new(pos_x as f32, pos_y as f32);
        if new_pos != start_pos {
            if let Some(delta) = grid.update_player_position(character_id, new_pos, chunk_size) {
                if let Some(session) = grid.sessions.get(&character_id) {
                    crossings.push((
                        character_id,
                        session.shard_id,
                        session.layer_id,
                        session.current_chunk,
                        delta,
                    ));
                }
            }
        }
    }

    // Exchange CharacterDesignSync for any AOI chunk crossings BEFORE NeighborMovement is broadcast
    for (character_id, _shard_id, layer_id, _new_chunk, delta) in &crossings {
        exchange_design_sync_for_chunks(grid, *character_id, *layer_id, &delta.to_subscribe);
    }

    // 2. Broadcast 10Hz state snapshots (every `broadcast_interval_ticks`, default 6)
    let interval = broadcast_interval_ticks.max(1);
    if !tick_counter.is_multiple_of(interval) {
        return crossings;
    }

    let server_tick = tick_counter as u32;
    for item in grid.sessions.iter() {
        let session = item.value();
        let character_id = session.character_id;
        let current_pos = session.position;
        let current_vel = session.velocity;
        let current_chunk = session.current_chunk;

        // Authoritative ack to owning player (OpCode 0x13)
        let ack_packet = ServerBinaryPacket::PlayerStateAck {
            last_processed_seq: session.last_processed_seq,
            pos_x: current_pos.x,
            pos_y: current_pos.y,
            vel_x: current_vel.x,
            vel_y: current_vel.y,
            server_tick,
        };
        session.send(OutgoingMessage::Binary(ack_packet.encode()));

        // Neighbor movement broadcast to AOI subscribers (OpCode 0x10)
        let neighbor_packet = ServerBinaryPacket::NeighborMovement {
            player_id: character_id as u32,
            pos_x: current_pos.x,
            pos_y: current_pos.y,
            vel_x: current_vel.x,
            vel_y: current_vel.y,
            server_tick,
        };
        let neighbor_bytes = neighbor_packet.encode();

        let subscribers = grid.get_chunk_subscribers_in_layer(current_chunk, session.layer_id);
        for sub_id in subscribers {
            if sub_id != character_id {
                if let Some(target_session) = grid.sessions.get(&sub_id) {
                    target_session.send(OutgoingMessage::Binary(neighbor_bytes.clone()));
                }
            }
        }
    }

    crossings
}

/// Runs one 60Hz simulation tick, emits `VoiceRoomsDelta` on chunk crossings,
/// and when `publish_snapshots` is true (10Hz), sends local acks/neighbor broadcasts
/// AND publishes `SpatialPubSubEvent::NeighborMovement` for remote pods in the same region/shard.
pub async fn simulate_and_broadcast_tick_with_pubsub(
    grid: &SpatialGrid,
    collision: &CollisionEngine,
    chunk_size: f32,
    server_tick: u64,
    publish_snapshots: bool,
    pubsub: Option<&PubSubContext>,
    livekit: &LiveKitRoomOrchestrator,
) {
    let broadcast_interval = if publish_snapshots { 1 } else { u64::MAX };
    let crossings =
        simulate_and_broadcast_tick(grid, collision, server_tick, chunk_size, broadcast_interval);

    for (character_id, shard_id, layer_id, new_chunk, delta) in crossings {
        if let Some(voice_delta) = build_voice_rooms_delta(
            grid,
            livekit,
            character_id,
            shard_id,
            layer_id,
            new_chunk,
            &delta,
            DEFAULT_MEGA_CROWD_THRESHOLD,
        ) {
            if let Ok(json_str) = serde_json::to_string(&voice_delta) {
                if let Some(session) = grid.sessions.get(&character_id) {
                    session.send(OutgoingMessage::Text(json_str));
                }
            }
        }
    }

    if !publish_snapshots {
        return;
    }

    let Some(ctx) = pubsub else {
        return;
    };

    let topic = spatial_topic(&ctx.region, ctx.shard_id);
    let tick_u32 = server_tick as u32;

    for item in grid.sessions.iter() {
        let session = item.value();
        let event = SpatialPubSubEvent::NeighborMovement {
            origin_pod_id: ctx.pod_id.clone(),
            player_id: session.character_id as u32,
            chunk_x: session.current_chunk.x,
            chunk_y: session.current_chunk.y,
            pos_x: session.position.x,
            pos_y: session.position.y,
            vel_x: session.velocity.x,
            vel_y: session.velocity.y,
            server_tick: tick_u32,
        };
        if let Ok(payload) = serde_json::to_string(&event) {
            let _ = ctx.publisher.publish(&topic, &payload).await;
        }
    }
}

pub async fn run_tick_loop(
    config: Arc<AppConfig>,
    grid: Arc<SpatialGrid>,
    cache: RedisStateCache,
    livekit: Arc<LiveKitRoomOrchestrator>,
    pubsub: Option<PubSubContext>,
) {
    let tick_interval = Duration::from_micros(16_667); // 60Hz simulation
    let mut ticker = interval(tick_interval);

    let world_seed = config.game_server.world_seed as i32;
    let collision = CollisionEngine::new(WorldNoise::new(world_seed));
    let mut npc_manager = NpcManager::new(world_seed);
    let mut owned_npc_chunks: HashSet<ChunkCoord> = HashSet::new();
    let shard_id = pubsub.as_ref().map(|p| p.shard_id).unwrap_or(1);
    let pod_id = pubsub
        .as_ref()
        .map(|p| p.pod_id.clone())
        .unwrap_or_else(|| "local-pod".to_string());
    let audio_culler = AudioCuller::new(
        config.game_server.max_voice_tracks,
        config.game_server.voice_hysteresis_max,
    );

    let chunk_size = config.game_server.chunk_size as f32;
    let broadcast_interval_ticks = (60 / config.game_server.tick_rate_hz.max(1)).max(1);

    let mut tick_counter: u64 = 0;

    loop {
        ticker.tick().await;
        tick_counter += 1;

        // 1. 60Hz physics/collision simulation & 10Hz snapshot broadcast + Redis pub/sub fan-out
        let publish_snapshots = tick_counter.is_multiple_of(broadcast_interval_ticks);
        simulate_and_broadcast_tick_with_pubsub(
            &grid,
            &collision,
            chunk_size,
            tick_counter,
            publish_snapshots,
            pubsub.as_ref(),
            &livekit,
        )
        .await;

        // 2. Periodic Warm State Flush to Redis, NPC Active-Region Lease Sync, & stale remote prune (every 60 ticks / 1 second)
        if tick_counter.is_multiple_of(60) {
            grid.prune_stale_remote_players(Duration::from_secs(5));
            for item in grid.sessions.iter() {
                let session = item.value();
                let warm_state = WarmPlayerState {
                    display_name: session.display_name.clone(),
                    chunk_x: session.current_chunk.x,
                    chunk_y: session.current_chunk.y,
                    pos_x: session.position.x,
                    pos_y: session.position.y,
                    health: 100.0,
                };
                let cache_clone = cache.clone();
                let shard_id = session.shard_id;
                let character_id = session.character_id;
                tokio::spawn(async move {
                    let _ = cache_clone
                        .update_player_state(shard_id, character_id, &warm_state)
                        .await;
                });
            }

            // Collect active player chunks from local sessions, remote cache, and Redis
            let mut candidate_chunks: HashSet<ChunkCoord> = HashSet::new();
            for item in grid.sessions.iter() {
                let c = item.value().current_chunk;
                for dy in -1..=1 {
                    for dx in -1..=1 {
                        candidate_chunks.insert(ChunkCoord::new(c.x + dx, c.y + dy));
                    }
                }
            }
            for item in grid.remote_players.iter() {
                let c = item.value().chunk;
                for dy in -1..=1 {
                    for dx in -1..=1 {
                        candidate_chunks.insert(ChunkCoord::new(c.x + dx, c.y + dy));
                    }
                }
            }
            if let Ok(redis_chunks) = cache.get_active_player_chunks(shard_id).await {
                for (cx, cy) in redis_chunks {
                    for dy in -1..=1 {
                        for dx in -1..=1 {
                            candidate_chunks.insert(ChunkCoord::new(cx + dx, cy + dy));
                        }
                    }
                }
            }

            owned_npc_chunks.clear();
            for chunk in candidate_chunks {
                let owns = cache
                    .try_acquire_npc_chunk_lease(shard_id, chunk.x, chunk.y, &pod_id, 3000)
                    .await
                    .unwrap_or(true);
                if owns {
                    owned_npc_chunks.insert(chunk);
                }
            }

            let despawned = npc_manager.sync_active_chunks(
                &owned_npc_chunks,
                tick_counter,
                &collision.world_noise,
                chunk_size,
                300,
            );
            for (chunk, entity_id) in despawned {
                let bytes = ServerBinaryPacket::EntityDespawn { entity_id }.encode();
                for sub_id in grid.get_chunk_subscribers(chunk) {
                    if let Some(sub_session) = grid.sessions.get(&sub_id) {
                        sub_session.send(OutgoingMessage::Binary(bytes.clone()));
                    }
                }
                if let Some(ctx) = &pubsub {
                    let ev = SpatialPubSubEvent::NpcDespawn {
                        origin_pod_id: ctx.pod_id.clone(),
                        entity_id,
                        chunk_x: chunk.x,
                        chunk_y: chunk.y,
                    };
                    if let Ok(payload) = serde_json::to_string(&ev) {
                        let topic = spatial_topic(&ctx.region, ctx.shard_id);
                        let _ = ctx.publisher.publish(&topic, &payload).await;
                    }
                }
            }
        }

        // 2b. Simulate active-region NPCs & Villager wave-back reactions
        if let Ok(mut triggers) = grid.npc_wave_triggers.lock() {
            for pos in triggers.drain(..) {
                npc_manager.trigger_nearby_villager_wave(pos, 160.0);
            }
        }
        npc_manager.step(1.0 / 60.0, &collision.world_noise, chunk_size);

        if publish_snapshots {
            let server_tick = tick_counter as u32;
            for entry in npc_manager.active_chunks.values() {
                for npc in &entry.npcs {
                    let chunk = npc.pos.to_chunk(chunk_size);
                    let state_flags = if npc.wave_remaining > 0.0 { 1 } else { 0 };
                    let packet = ServerBinaryPacket::NpcMovement {
                        entity_id: npc.entity_id,
                        entity_type: npc.species as u8,
                        state_flags,
                        pos_x: npc.pos.x,
                        pos_y: npc.pos.y,
                        vel_x: npc.vel.x,
                        vel_y: npc.vel.y,
                        server_tick,
                    };
                    let bytes = packet.encode();
                    for sub_id in grid.get_chunk_subscribers(chunk) {
                        if let Some(sub_session) = grid.sessions.get(&sub_id) {
                            sub_session.send(OutgoingMessage::Binary(bytes.clone()));
                        }
                    }
                    if let Some(ctx) = &pubsub {
                        let ev = SpatialPubSubEvent::NpcMovement {
                            origin_pod_id: ctx.pod_id.clone(),
                            entity_id: npc.entity_id,
                            entity_type: npc.species as u8,
                            state_flags,
                            chunk_x: chunk.x,
                            chunk_y: chunk.y,
                            pos_x: npc.pos.x,
                            pos_y: npc.pos.y,
                            vel_x: npc.vel.x,
                            vel_y: npc.vel.y,
                            server_tick,
                        };
                        if let Ok(payload) = serde_json::to_string(&ev) {
                            let topic = spatial_topic(&ctx.region, ctx.shard_id);
                            let _ = ctx.publisher.publish(&topic, &payload).await;
                        }
                    }
                }
            }
        }

        // 3. Audio Culling: Top 50 nearest neighbor tracks (every 30 ticks / 500ms)
        if tick_counter.is_multiple_of(30) {
            run_audio_culling_tick(&grid, &audio_culler);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::session::PlayerSession;
    use tokio::sync::mpsc;

    fn test_livekit() -> LiveKitRoomOrchestrator {
        LiveKitRoomOrchestrator::new(
            "ws://localhost:7880".to_string(),
            "devkey".to_string(),
            "secret_key_for_unit_tests_32_bytes!".to_string(),
        )
    }

    #[tokio::test]
    async fn test_chunk_crossing_emits_voice_rooms_delta() {
        let grid = SpatialGrid::new();
        let collision = CollisionEngine::new(WorldNoise::new(42));
        let livekit = test_livekit();
        let chunk_size = 1024.0;

        let (tx, mut rx) = mpsc::unbounded_channel();
        // Start just inside chunk (0, 0) near the right boundary x = 1024.0
        let pos = WorldPos::new(1022.0, 500.0);
        let mut session = PlayerSession::new(
            42,
            1,
            1,
            "Alice".to_string(),
            pos,
            pos.to_chunk(chunk_size),
            tx,
        );
        // Move right (+x) across x = 1024.0 into chunk (1, 0)
        session.enqueue_input(QueuedInput {
            seq: 1,
            dx: 1,
            dy: 0,
            sprint: true,
            dt_ms: 50,
        });
        grid.insert_player(session);

        simulate_and_broadcast_tick_with_pubsub(
            &grid,
            &collision,
            chunk_size,
            1,
            false,
            None,
            &livekit,
        )
        .await;

        let msg = rx.try_recv().expect("expected VoiceRoomsDelta message");
        let OutgoingMessage::Text(json) = msg else {
            panic!("expected text message");
        };
        let parsed: SocialMessage = serde_json::from_str(&json).expect("valid SocialMessage");
        match parsed {
            SocialMessage::VoiceRoomsDelta {
                publish_room,
                join,
                leave,
            } => {
                assert_eq!(publish_room, "chunk_room_1_1_0");
                assert_eq!(join.len(), 3);
                assert_eq!(leave.len(), 3);
                assert!(join.iter().any(|r| r.room_name == "chunk_room_1_2_0"));
                assert!(leave.iter().any(|r| r == "chunk_room_1_-1_0"));
            }
            other => panic!("expected VoiceRoomsDelta, got {:?}", other),
        }
    }

    #[test]
    fn test_audio_culling_emits_player_identity_and_persists_tracks() {
        let grid = SpatialGrid::new();
        let audio_culler = AudioCuller::new(1, 2);
        let chunk_size = 1024.0;

        let (tx1, mut rx1) = mpsc::unbounded_channel();
        let listener_pos = WorldPos::new(100.0, 100.0);
        let listener = PlayerSession::new(
            1,
            1,
            1,
            "Listener".to_string(),
            listener_pos,
            listener_pos.to_chunk(chunk_size),
            tx1,
        );
        grid.insert_player(listener);

        let (tx2, _rx2) = mpsc::unbounded_channel();
        let near_pos = WorldPos::new(120.0, 100.0);
        let near_speaker = PlayerSession::new(
            20,
            1,
            1,
            "Near".to_string(),
            near_pos,
            near_pos.to_chunk(chunk_size),
            tx2,
        );
        grid.insert_player(near_speaker);

        let (tx3, _rx3) = mpsc::unbounded_channel();
        let far_pos = WorldPos::new(400.0, 100.0);
        let far_speaker = PlayerSession::new(
            30,
            1,
            1,
            "Far".to_string(),
            far_pos,
            far_pos.to_chunk(chunk_size),
            tx3,
        );
        grid.insert_player(far_speaker);

        run_audio_culling_tick(&grid, &audio_culler);

        // Verify VoiceSetTracks uses `player_{id}` instead of `trk_{id}`
        let msg = rx1.try_recv().expect("expected VoiceSetTracks");
        let OutgoingMessage::Text(json) = msg else {
            panic!("expected text message");
        };
        let parsed: SocialMessage = serde_json::from_str(&json).expect("valid SocialMessage");
        match parsed {
            SocialMessage::VoiceSetTracks { subscribe_to } => {
                assert_eq!(subscribe_to, vec!["player_20".to_string()]);
            }
            other => panic!("expected VoiceSetTracks, got {:?}", other),
        }

        // Verify culled_tracks persisted on session.subscribed_audio_tracks
        let persisted = grid
            .sessions
            .get(&1)
            .expect("listener session")
            .subscribed_audio_tracks
            .clone();
        assert_eq!(persisted, vec![20]);
    }

    #[test]
    fn test_build_voice_sync_rooms_and_delta_respect_layer_id() {
        let grid = SpatialGrid::new();
        let livekit = test_livekit();
        let chunk = ChunkCoord::new(0, 0);

        let msg = build_voice_sync_rooms(&grid, &livekit, 42, 1, 2, chunk, 500)
            .expect("voice sync rooms");
        match msg {
            SocialMessage::VoiceSyncRooms {
                publish_room,
                rooms,
                layer_id,
                ..
            } => {
                assert_eq!(layer_id, Some(2));
                assert_eq!(publish_room, "chunk_room_1_l2_0_0");
                assert_eq!(rooms.len(), 9);
                assert!(rooms.iter().any(|r| r.room_name == "chunk_room_1_l2_1_1"));
            }
            other => panic!("expected VoiceSyncRooms, got {:?}", other),
        }

        let delta = AreaOfInterest::calculate_diff(ChunkCoord::new(0, 0), ChunkCoord::new(1, 0));
        let delta_msg = build_voice_rooms_delta(
            &grid,
            &livekit,
            42,
            1,
            2,
            ChunkCoord::new(1, 0),
            &delta,
            500,
        )
        .expect("voice rooms delta");
        match delta_msg {
            SocialMessage::VoiceRoomsDelta {
                publish_room,
                join,
                leave,
            } => {
                assert_eq!(publish_room, "chunk_room_1_l2_1_0");
                assert!(join.iter().any(|r| r.room_name == "chunk_room_1_l2_2_0"));
                assert!(leave.iter().any(|r| r == "chunk_room_1_l2_-1_0"));
            }
            other => panic!("expected VoiceRoomsDelta, got {:?}", other),
        }
    }
}
