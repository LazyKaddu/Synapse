use crate::engine::{OutgoingMessage, PlayerSession, PubSubContext, QueuedInput, SpatialGrid};
use crate::social::SocialManager;
use axum::{
    extract::{
        ws::{Message, WebSocket},
        Query, State, WebSocketUpgrade,
    },
    http::StatusCode,
    response::IntoResponse,
};
use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use futures_util::{SinkExt, StreamExt};
use redis::AsyncCommands;
use serde::Deserialize;
use std::sync::Arc;
use synapse_common::{verify_boarding_pass, AppConfig};
use synapse_livekit::LiveKitRoomOrchestrator;
use synapse_protocol::{
    validate_prefab_payload, ClientBinaryPacket, SocialMessage, WorldPrefabDto,
};
use synapse_spatial::{AreaOfInterest, ChunkCoord, CollisionEngine, GridDelta, WorldPos};
use synapse_storage::{
    spatial_topic, CharacterRepository, RedisPresenceManager, RedisStateCache, SpatialPubSubEvent,
    WorldPrefabRecord, WorldPrefabRepository,
};
use tokio::sync::mpsc;
use uuid::Uuid;

#[derive(Clone)]
pub struct ServerState {
    pub config: Arc<AppConfig>,
    pub grid: Arc<SpatialGrid>,
    pub collision: Arc<CollisionEngine>,
    pub cache: RedisStateCache,
    pub presence: RedisPresenceManager,
    pub livekit: Arc<LiveKitRoomOrchestrator>,
    pub character_repo: Arc<dyn CharacterRepository>,
    pub world_prefab_repo: Arc<dyn WorldPrefabRepository>,
    pub social: Arc<SocialManager>,
    pub pubsub: Option<PubSubContext>,
    pub primary_redis: Option<redis::Client>,
}

fn world_prefab_to_dto(record: WorldPrefabRecord) -> WorldPrefabDto {
    WorldPrefabDto {
        id: record.id.to_string(),
        prefab_id: record.prefab_id,
        account_id: record.account_id,
        name: record.name,
        chunk_x: record.chunk_x,
        chunk_y: record.chunk_y,
        world_x: record.world_x,
        world_y: record.world_y,
        anchor_z: record.anchor_z,
        payload_base64: BASE64_STANDARD.encode(&record.payload),
        created_at: record
            .created_at
            .map(|dt| dt.to_rfc3339())
            .unwrap_or_default(),
    }
}

fn broadcast_text_to_chunk_aoi(
    grid: &SpatialGrid,
    chunk: ChunkCoord,
    json: &str,
    exclude_character_id: Option<i64>,
) {
    let subscribers = grid.get_chunk_subscribers(chunk);
    for sub_id in subscribers {
        if exclude_character_id == Some(sub_id) {
            continue;
        }
        if let Some(sub_session) = grid.sessions.get(&sub_id) {
            sub_session.send(OutgoingMessage::Text(json.to_string()));
        }
    }
}

async fn publish_spatial_event(pubsub: &Option<PubSubContext>, event: SpatialPubSubEvent) {
    if let Some(ctx) = pubsub {
        if let Ok(payload) = serde_json::to_string(&event) {
            let topic = spatial_topic(&ctx.region, ctx.shard_id);
            let _ = ctx.publisher.publish(&topic, &payload).await;
        }
    }
}

async fn lookup_warm_player_coords(
    redis_client: &Option<redis::Client>,
    shard_id: i32,
    character_id: i64,
) -> Option<(f32, f32)> {
    let client = redis_client.as_ref()?;
    let mut conn = client.get_multiplexed_async_connection().await.ok()?;
    let key = format!("player:{}:{}", shard_id, character_id);
    let (px, py): (Option<String>, Option<String>) = conn
        .hget(&key, &["pos_x", "pos_y"])
        .await
        .ok()?;
    match (px?.parse::<f32>(), py?.parse::<f32>()) {
        (Ok(x), Ok(y)) => Some((x, y)),
        _ => None,
    }
}

pub async fn process_client_action(
    grid: &SpatialGrid,
    pubsub: &Option<PubSubContext>,
    character_id: i64,
    action_id: u32,
) {
    let chunk = grid.sessions.get(&character_id).map(|session| {
        if action_id == 1 || action_id == 2 {
            if let Ok(mut triggers) = grid.npc_wave_triggers.lock() {
                triggers.push(session.position);
            }
        }
        session.current_chunk
    });

    if let Some(chunk) = chunk {
        let broadcast_msg = SocialMessage::CharacterActionBroadcast {
            character_id,
            action_id,
        };
        if let Ok(json) = serde_json::to_string(&broadcast_msg) {
            broadcast_text_to_chunk_aoi(grid, chunk, &json, Some(character_id));
        }
        if let Some(ctx) = pubsub {
            let origin_pod_id = ctx.pod_id.clone();
            publish_spatial_event(
                pubsub,
                SpatialPubSubEvent::CharacterActionBroadcast {
                    origin_pod_id,
                    chunk_x: chunk.x,
                    chunk_y: chunk.y,
                    character_id,
                    action_id,
                },
            )
            .await;
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub async fn process_world_prefab_place(
    world_prefab_repo: &dyn WorldPrefabRepository,
    grid: &SpatialGrid,
    pubsub: &Option<PubSubContext>,
    chunk_size: f32,
    character_id: i64,
    account_id: i64,
    shard_id: i32,
    prefab_id: Option<i64>,
    name: &str,
    world_x: f32,
    world_y: f32,
    anchor_z: i16,
    payload_base64: &str,
) -> bool {
    let payload = match BASE64_STANDARD.decode(payload_base64) {
        Ok(p) => p,
        Err(err) => {
            tracing::warn!(%err, character_id, "Invalid base64 in WorldPrefabPlace");
            return false;
        }
    };
    if let Err(err) = validate_prefab_payload(&payload) {
        tracing::warn!(%err, character_id, "Invalid world prefab payload");
        return false;
    }

    let chunk = WorldPos::new(world_x, world_y).to_chunk(chunk_size);
    let id = Uuid::new_v4();
    match world_prefab_repo
        .place_prefab(
            id,
            prefab_id,
            account_id,
            shard_id,
            name,
            chunk.x,
            chunk.y,
            world_x,
            world_y,
            anchor_z,
            payload,
        )
        .await
    {
        Ok(record) => {
            let dto = world_prefab_to_dto(record);
            let placed_msg = SocialMessage::WorldPrefabPlaced {
                prefab: dto.clone(),
            };
            if let Ok(json) = serde_json::to_string(&placed_msg) {
                broadcast_text_to_chunk_aoi(grid, chunk, &json, None);
            }
            if let Some(ctx) = pubsub {
                let origin_pod_id = ctx.pod_id.clone();
                publish_spatial_event(
                    pubsub,
                    SpatialPubSubEvent::WorldPrefabPlaced {
                        origin_pod_id,
                        chunk_x: chunk.x,
                        chunk_y: chunk.y,
                        prefab: dto,
                    },
                )
                .await;
            }
            true
        }
        Err(err) => {
            tracing::warn!(%err, character_id, "Failed to persist world prefab");
            false
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub async fn process_world_prefab_remove(
    world_prefab_repo: &dyn WorldPrefabRepository,
    grid: &SpatialGrid,
    pubsub: &Option<PubSubContext>,
    fallback_chunk: ChunkCoord,
    character_id: i64,
    account_id: i64,
    shard_id: i32,
    id: &str,
) -> bool {
    let Ok(uuid) = Uuid::parse_str(id) else {
        return false;
    };
    match world_prefab_repo
        .remove_prefab(uuid, account_id, shard_id)
        .await
    {
        Ok(true) => {
            let chunk = grid
                .sessions
                .get(&character_id)
                .map(|s| s.current_chunk)
                .unwrap_or(fallback_chunk);
            let removed_msg = SocialMessage::WorldPrefabRemoved { id: id.to_string() };
            if let Ok(json) = serde_json::to_string(&removed_msg) {
                broadcast_text_to_chunk_aoi(grid, chunk, &json, None);
            }
            if let Some(ctx) = pubsub {
                let origin_pod_id = ctx.pod_id.clone();
                publish_spatial_event(
                    pubsub,
                    SpatialPubSubEvent::WorldPrefabRemoved {
                        origin_pod_id,
                        chunk_x: chunk.x,
                        chunk_y: chunk.y,
                        id: id.to_string(),
                    },
                )
                .await;
            }
            true
        }
        Ok(false) => {
            tracing::debug!(character_id, prefab_id = %id, "World prefab not found or not owned");
            false
        }
        Err(err) => {
            tracing::warn!(%err, character_id, "Failed to remove world prefab");
            false
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub async fn resolve_friend_location(
    social: &SocialManager,
    grid: &SpatialGrid,
    character_repo: &dyn CharacterRepository,
    presence: Option<&RedisPresenceManager>,
    primary_redis: &Option<redis::Client>,
    region: &str,
    shard_id: i32,
    requester_id: i64,
    friend_user_id: &str,
) -> SocialMessage {
    let requester_str = requester_id.to_string();
    let is_friend = social.is_friend(&requester_str, friend_user_id).await;
    if !is_friend {
        return SocialMessage::FriendLocationResponse {
            friend_user_id: friend_user_id.to_string(),
            is_online: false,
            pos_x: None,
            pos_y: None,
            region: None,
        };
    }

    let Ok(friend_char_id) = friend_user_id
        .strip_prefix("p-")
        .unwrap_or(friend_user_id)
        .parse::<i64>()
    else {
        return SocialMessage::FriendLocationResponse {
            friend_user_id: friend_user_id.to_string(),
            is_online: false,
            pos_x: None,
            pos_y: None,
            region: None,
        };
    };

    if let Some(session) = grid.sessions.get(&friend_char_id) {
        return SocialMessage::FriendLocationResponse {
            friend_user_id: friend_user_id.to_string(),
            is_online: true,
            pos_x: Some(session.position.x),
            pos_y: Some(session.position.y),
            region: Some(region.to_string()),
        };
    }

    if let Some(remote) = grid.remote_players.get(&friend_char_id) {
        return SocialMessage::FriendLocationResponse {
            friend_user_id: friend_user_id.to_string(),
            is_online: true,
            pos_x: Some(remote.pos.x),
            pos_y: Some(remote.pos.y),
            region: Some(region.to_string()),
        };
    }

    if let Some(presence_mgr) = presence {
        if let Ok(Some(region_str)) = presence_mgr.lookup_presence(friend_char_id).await {
            let remote_region = region_str.trim_start_matches("region:").to_string();
            let coords = lookup_warm_player_coords(primary_redis, shard_id, friend_char_id).await;
            let (pos_x, pos_y) = match coords {
                Some((x, y)) => (Some(x), Some(y)),
                None => {
                    if let Ok(Some(ch)) = character_repo.find_by_id(friend_char_id, shard_id).await
                    {
                        (Some(ch.pos_x), Some(ch.pos_y))
                    } else {
                        (None, None)
                    }
                }
            };
            return SocialMessage::FriendLocationResponse {
                friend_user_id: friend_user_id.to_string(),
                is_online: true,
                pos_x,
                pos_y,
                region: Some(remote_region),
            };
        }
    }

    SocialMessage::FriendLocationResponse {
        friend_user_id: friend_user_id.to_string(),
        is_online: false,
        pos_x: None,
        pos_y: None,
        region: None,
    }
}

/// Resolves a safe spawn position via `CollisionEngine`, resets movement state,
/// and updates the player's position in `SpatialGrid`.
pub fn apply_teleport(
    grid: &SpatialGrid,
    collision: &CollisionEngine,
    character_id: i64,
    target_x: f32,
    target_y: f32,
    chunk_size: f32,
) -> Option<GridDelta> {
    let (safe_x, safe_y) = collision.find_safe_spawn(
        target_x as f64,
        target_y as f64,
        collision.player_half_size,
        collision.player_half_size,
    );
    let new_pos = WorldPos::new(safe_x as f32, safe_y as f32);

    if let Some(mut session) = grid.sessions.get_mut(&character_id) {
        session.reset_movement_state();
    }

    grid.update_player_position(character_id, new_pos, chunk_size)
}

#[derive(Deserialize)]
pub struct WsAuthQuery {
    pub ticket: String,
}

pub async fn ws_handler(
    ws: WebSocketUpgrade,
    Query(query): Query<WsAuthQuery>,
    State(state): State<ServerState>,
) -> std::result::Result<impl IntoResponse, (StatusCode, String)> {
    // 1. Validate Boarding Pass Ticket
    let claims = verify_boarding_pass(&query.ticket, &state.config.auth.jwt_secret)
        .map_err(|e| (StatusCode::UNAUTHORIZED, e.to_string()))?;

    // Check JWT blacklist in Redis
    let is_blacklisted = state
        .cache
        .is_token_blacklisted(&query.ticket)
        .await
        .unwrap_or(false);

    if is_blacklisted {
        return Err((StatusCode::FORBIDDEN, "Ticket blacklisted".to_string()));
    }

    // 2. Load Cold State Character from DB
    let character = state
        .character_repo
        .find_by_id(claims.character_id, claims.shard_id)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Character not found".to_string()))?;

    Ok(ws.on_upgrade(move |socket| handle_socket(socket, state, character)))
}

async fn handle_socket(
    socket: WebSocket,
    state: ServerState,
    character: synapse_storage::Character,
) {
    let (mut ws_sender, mut ws_receiver) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<OutgoingMessage>();

    let character_id = character.id;
    let initial_pos = WorldPos::new(character.pos_x, character.pos_y);
    let initial_chunk = initial_pos.to_chunk(state.config.game_server.chunk_size as f32);

    // Assign overflow layer for initial chunk & register active player in RAM Spatial Grid
    let assigned_layer = state.grid.assign_layer_for_chunk(
        initial_chunk,
        state.config.game_server.layer_overflow_threshold,
    );
    let mut session = PlayerSession::new(
        character_id,
        character.account_id,
        character.shard_id,
        character.display_name.clone(),
        initial_pos,
        initial_chunk,
        tx.clone(),
    );
    session.layer_id = assigned_layer;
    session.design_code = character.design_code.clone();
    let connection_id = session.connection_id;
    state.grid.insert_player(session);

    // Exchange CharacterDesignSync in both directions with existing 3x3 AOI neighbors on same layer_id
    let aoi_grid = AreaOfInterest::get_3x3_grid(initial_chunk);
    crate::engine::loop_tick::exchange_design_sync_for_chunks(
        &state.grid,
        character_id,
        assigned_layer,
        &aoi_grid,
    );

    // Register active player in SocialManager (sends initial friend & group list sync)
    let user_id = character_id.to_string();
    state
        .social
        .on_player_connected(
            &user_id,
            character_id,
            &character.display_name,
            tx,
        )
        .await;

    // Update Global Presence Phonebook
    let _ = state
        .presence
        .update_presence(
            character_id,
            &state.config.server.region,
            state.config.redis.presence_ttl_secs,
        )
        .await;

    // Send initial WorldInit & 3x3 AOI WorldPrefabsSync
    let world_init = SocialMessage::WorldInit {
        world_seed: state.config.game_server.world_seed as u32,
        chunk_size: state.config.game_server.chunk_size as f32,
        character_id,
        pos_x: initial_pos.x,
        pos_y: initial_pos.y,
        appearance: character.appearance.clone(),
        design_code: character.design_code.clone(),
    };
    if let Ok(json) = serde_json::to_string(&world_init) {
        let _ = ws_sender.send(Message::Text(json)).await;
    }

    let aoi_chunks: Vec<(i32, i32)> = AreaOfInterest::get_3x3_grid(initial_chunk)
        .into_iter()
        .map(|c| (c.x, c.y))
        .collect();
    if let Ok(records) = state
        .world_prefab_repo
        .list_in_chunks(character.shard_id, &aoi_chunks)
        .await
    {
        let prefabs: Vec<WorldPrefabDto> = records.into_iter().map(world_prefab_to_dto).collect();
        let sync_msg = SocialMessage::WorldPrefabsSync { prefabs };
        if let Ok(json) = serde_json::to_string(&sync_msg) {
            let _ = ws_sender.send(Message::Text(json)).await;
        }
    }

    // Send initial 3x3 LiveKit Voice Sync Rooms credentials
    if let Some(voice_sync) = crate::engine::loop_tick::build_voice_sync_rooms(
        &state.grid,
        &state.livekit,
        character_id,
        character.shard_id,
        assigned_layer,
        initial_chunk,
        state.config.game_server.mega_crowd_threshold,
    ) {
        if let Ok(json) = serde_json::to_string(&voice_sync) {
            let _ = ws_sender.send(Message::Text(json)).await;
        }
    }

    // Task 1: Pump outgoing messages to WebSocket
    let mut send_task = tokio::spawn(async move {
        while let Some(msg) = rx.recv().await {
            let ws_msg = match msg {
                OutgoingMessage::Binary(bytes) => Message::Binary(bytes.to_vec()),
                OutgoingMessage::Text(txt) => Message::Text(txt),
            };
            if ws_sender.send(ws_msg).await.is_err() {
                break;
            }
        }
    });

    // Task 2: Receive upstream WebSocket frames (Binary vs JSON demux)
    let state_clone = state.clone();
    let mut recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = ws_receiver.next().await {
            match msg {
                // 60FPS Binary Data Plane: Input (0x01), Action (0x02), or Teleport (0x03)
                Message::Binary(bin_bytes) => {
                    if let Ok(packet) = ClientBinaryPacket::decode(&bin_bytes) {
                        match packet {
                            ClientBinaryPacket::Input {
                                seq,
                                dx,
                                dy,
                                sprint,
                                dt_ms,
                            } => {
                                if let Some(mut session) =
                                    state_clone.grid.sessions.get_mut(&character_id)
                                {
                                    session.enqueue_input(QueuedInput {
                                        seq,
                                        dx,
                                        dy,
                                        sprint,
                                        dt_ms,
                                    });
                                }
                            }
                            ClientBinaryPacket::Teleport { pos_x, pos_y } => {
                                let chunk_size = state_clone.config.game_server.chunk_size as f32;
                                if let Some(delta) = apply_teleport(
                                    &state_clone.grid,
                                    &state_clone.collision,
                                    character_id,
                                    pos_x,
                                    pos_y,
                                    chunk_size,
                                ) {
                                    // Chunk boundary crossed! Exchange CharacterDesignSync & handle lazy audio room transition
                                    if let Some((new_chunk, layer_id)) = state_clone
                                        .grid
                                        .sessions
                                        .get(&character_id)
                                        .map(|s| (s.current_chunk, s.layer_id))
                                    {
                                        crate::engine::loop_tick::exchange_design_sync_for_chunks(
                                            &state_clone.grid,
                                            character_id,
                                            layer_id,
                                            &delta.to_subscribe,
                                        );
                                        let pop = state_clone
                                            .grid
                                            .count_players_in_chunk_layer(new_chunk, layer_id)
                                            .max(1);
                                        let _ = state_clone
                                            .livekit
                                            .handle_chunk_population_change(
                                                character.shard_id,
                                                new_chunk,
                                                pop,
                                            )
                                            .await;

                                        if let Some(voice_sync) =
                                            crate::engine::loop_tick::build_voice_sync_rooms(
                                                &state_clone.grid,
                                                &state_clone.livekit,
                                                character_id,
                                                character.shard_id,
                                                layer_id,
                                                new_chunk,
                                                state_clone.config.game_server.mega_crowd_threshold,
                                            )
                                        {
                                            if let Ok(json) = serde_json::to_string(&voice_sync) {
                                                if let Some(session) =
                                                    state_clone.grid.sessions.get(&character_id)
                                                {
                                                    session.send(OutgoingMessage::Text(json));
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            ClientBinaryPacket::Action { action_id } => {
                                tracing::debug!(character_id, action_id, "Action executed");
                                process_client_action(
                                    &state_clone.grid,
                                    &state_clone.pubsub,
                                    character_id,
                                    action_id,
                                )
                                .await;
                            }
                        }
                    }
                }
                // Social Plane: Chat, Calls, Signaling
                Message::Text(json_str) => {
                    if let Ok(social_msg) = serde_json::from_str::<SocialMessage>(&json_str) {
                        match &social_msg {
                            SocialMessage::PhoneRing { target_id, .. } => {
                                if let Ok(Some(region_str)) =
                                    state_clone.presence.lookup_presence(*target_id as i64).await
                                {
                                    let target_region = region_str.trim_start_matches("region:");
                                    let _ = state_clone
                                        .presence
                                        .publish_call_event(target_region, &json_str)
                                        .await;
                                }
                            }
                            SocialMessage::PhoneAnswer { caller_id, .. } => {
                                if let Ok(Some(region_str)) =
                                    state_clone.presence.lookup_presence(*caller_id as i64).await
                                {
                                    let target_region = region_str.trim_start_matches("region:");
                                    let _ = state_clone
                                        .presence
                                        .publish_call_event(target_region, &json_str)
                                        .await;
                                }
                            }
                            SocialMessage::PhoneHangup { session_id } => {
                                let mut routed = false;
                                for part in session_id.split(['-', ':']) {
                                    if let Ok(peer_id) = part.parse::<i64>() {
                                        if peer_id != character_id {
                                            if let Ok(Some(region_str)) =
                                                state_clone.presence.lookup_presence(peer_id).await
                                            {
                                                let target_region =
                                                    region_str.trim_start_matches("region:");
                                                let _ = state_clone
                                                    .presence
                                                    .publish_call_event(target_region, &json_str)
                                                    .await;
                                                routed = true;
                                            }
                                        }
                                    }
                                }
                                if !routed {
                                    let _ = state_clone
                                        .presence
                                        .publish_call_event(
                                            &state_clone.config.server.region,
                                            &json_str,
                                        )
                                        .await;
                                }
                            }
                            SocialMessage::WorldPrefabPlace {
                                prefab_id,
                                name,
                                world_x,
                                world_y,
                                anchor_z,
                                payload_base64,
                            } => {
                                process_world_prefab_place(
                                    state_clone.world_prefab_repo.as_ref(),
                                    &state_clone.grid,
                                    &state_clone.pubsub,
                                    state_clone.config.game_server.chunk_size as f32,
                                    character_id,
                                    character.account_id,
                                    character.shard_id,
                                    *prefab_id,
                                    name,
                                    *world_x,
                                    *world_y,
                                    *anchor_z,
                                    payload_base64,
                                )
                                .await;
                            }
                            SocialMessage::WorldPrefabRemove { id } => {
                                process_world_prefab_remove(
                                    state_clone.world_prefab_repo.as_ref(),
                                    &state_clone.grid,
                                    &state_clone.pubsub,
                                    initial_chunk,
                                    character_id,
                                    character.account_id,
                                    character.shard_id,
                                    id,
                                )
                                .await;
                            }
                            SocialMessage::FriendLocationRequest { friend_user_id } => {
                                let response = resolve_friend_location(
                                    &state_clone.social,
                                    &state_clone.grid,
                                    state_clone.character_repo.as_ref(),
                                    Some(&state_clone.presence),
                                    &state_clone.primary_redis,
                                    &state_clone.config.server.region,
                                    character.shard_id,
                                    character_id,
                                    friend_user_id,
                                )
                                .await;

                                if let Ok(resp_json) = serde_json::to_string(&response) {
                                    if let Some(session) =
                                        state_clone.grid.sessions.get(&character_id)
                                    {
                                        session.send(OutgoingMessage::Text(resp_json));
                                    }
                                }
                            }
                            SocialMessage::SwitchLayer { layer_id } => {
                                if state_clone.grid.switch_player_layer(character_id, *layer_id) {
                                    if let Some(chunk) = state_clone
                                        .grid
                                        .sessions
                                        .get(&character_id)
                                        .map(|s| s.current_chunk)
                                    {
                                        if let Some(voice_sync) =
                                            crate::engine::loop_tick::build_voice_sync_rooms(
                                                &state_clone.grid,
                                                &state_clone.livekit,
                                                character_id,
                                                character.shard_id,
                                                *layer_id,
                                                chunk,
                                                state_clone.config.game_server.mega_crowd_threshold,
                                            )
                                        {
                                            if let Ok(resp_json) = serde_json::to_string(&voice_sync)
                                            {
                                                if let Some(session) =
                                                    state_clone.grid.sessions.get(&character_id)
                                                {
                                                    session.send(OutgoingMessage::Text(resp_json));
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            SocialMessage::ChatMessage {
                                channel,
                                sender,
                                content,
                            } => {
                                tracing::info!(channel = %channel, sender = %sender, content = %content, "Chat broadcast");
                                if let Some(session) = state_clone.grid.sessions.get(&character_id) {
                                    let chunk = session.current_chunk;
                                    let subscribers = state_clone.grid.get_chunk_subscribers(chunk);
                                    for sub_id in subscribers {
                                        if let Some(sub_session) = state_clone.grid.sessions.get(&sub_id) {
                                            sub_session.send(OutgoingMessage::Text(json_str.clone()));
                                        }
                                    }
                                    drop(session);

                                    if let Some(ctx) = &state_clone.pubsub {
                                        let event = SpatialPubSubEvent::ProximityChat {
                                            origin_pod_id: ctx.pod_id.clone(),
                                            chunk_x: chunk.x,
                                            chunk_y: chunk.y,
                                            payload_json: json_str.clone(),
                                        };
                                        if let Ok(payload) = serde_json::to_string(&event) {
                                            let topic = spatial_topic(&ctx.region, ctx.shard_id);
                                            let _ = ctx.publisher.publish(&topic, &payload).await;
                                        }
                                    }
                                }
                            }
                            SocialMessage::CharacterAppearanceUpdate {
                                appearance,
                                design_code,
                            } => {
                                if let Err(err) = state_clone
                                    .character_repo
                                    .update_appearance(
                                        character_id,
                                        character.account_id,
                                        character.shard_id,
                                        &appearance,
                                        design_code.as_deref(),
                                    )
                                    .await
                                {
                                    tracing::warn!(%err, character_id, "Failed to persist character appearance update");
                                }

                                let session_info = if let Some(mut session) =
                                    state_clone.grid.sessions.get_mut(&character_id)
                                {
                                    if let Some(ref code) = design_code {
                                        session.design_code = code.clone();
                                    }
                                    Some((session.current_chunk, session.layer_id))
                                } else {
                                    None
                                };

                                if let Some((chunk, layer_id)) = session_info {
                                    if let Some(code) = design_code {
                                        let design_sync = SocialMessage::CharacterDesignSync {
                                            character_id,
                                            design_code: code.clone(),
                                        };
                                        if let Ok(design_json) = serde_json::to_string(&design_sync)
                                        {
                                            let subscribers = state_clone
                                                .grid
                                                .get_chunk_subscribers_in_layer(chunk, layer_id);
                                            for sub_id in subscribers {
                                                if sub_id != character_id {
                                                    if let Some(sub_session) =
                                                        state_clone.grid.sessions.get(&sub_id)
                                                    {
                                                        sub_session.send(OutgoingMessage::Text(
                                                            design_json.clone(),
                                                        ));
                                                    }
                                                }
                                            }
                                        }

                                        if let Some(ctx) = &state_clone.pubsub {
                                            let event = SpatialPubSubEvent::CharacterDesignSync {
                                                origin_pod_id: ctx.pod_id.clone(),
                                                chunk_x: chunk.x,
                                                chunk_y: chunk.y,
                                                layer_id,
                                                character_id,
                                                design_code: code.to_string(),
                                            };
                                            if let Ok(payload) = serde_json::to_string(&event) {
                                                let topic =
                                                    spatial_topic(&ctx.region, ctx.shard_id);
                                                let _ = ctx.publisher.publish(&topic, &payload).await;
                                            }
                                        }
                                    }

                                    let sync_msg = SocialMessage::CharacterAppearanceSync {
                                        character_id,
                                        appearance: appearance.clone(),
                                    };
                                    if let Ok(sync_json) = serde_json::to_string(&sync_msg) {
                                        let subscribers =
                                            state_clone.grid.get_chunk_subscribers(chunk);
                                        for sub_id in subscribers {
                                            if sub_id != character_id {
                                                if let Some(sub_session) =
                                                    state_clone.grid.sessions.get(&sub_id)
                                                {
                                                    sub_session.send(OutgoingMessage::Text(
                                                        sync_json.clone(),
                                                    ));
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            _ => {
                                let user_id = character_id.to_string();
                                if let Err(err) = state_clone
                                    .social
                                    .handle_social_message(
                                        &user_id,
                                        &character.display_name,
                                        social_msg,
                                    )
                                    .await
                                {
                                    tracing::warn!(%err, character_id, "Error handling social message");
                                }
                            }
                        }
                    }
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
    });

    // Wait until either task completes (disconnect or client close)
    tokio::select! {
        _ = (&mut send_task) => {},
        _ = (&mut recv_task) => {},
    }

    send_task.abort();
    recv_task.abort();

    // Cleanup: Remove from Hot RAM state & Flush Cold State to PostgreSQL
    let user_id = character_id.to_string();
    state.social.on_player_disconnected(&user_id).await;

    if let Some(removed_session) = state
        .grid
        .remove_player_if_connection(character_id, connection_id)
    {
        let pos = removed_session.position;
        let chunk = removed_session.current_chunk;
        let _ = state
            .character_repo
            .save_position(
                character_id,
                character.shard_id,
                chunk.x,
                chunk.y,
                pos.x,
                pos.y,
            )
            .await;
        tracing::info!(
            character_id,
            "Player disconnected, cold state flushed to DB"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;
    use synapse_common::Result as SynapseResult;
    use synapse_storage::{
        Character, ChatRepository, InMemoryChatRepository, InMemoryPubSubBus,
    };

    #[derive(Default)]
    struct MockWorldPrefabRepo {
        records: Mutex<Vec<WorldPrefabRecord>>,
    }

    #[async_trait::async_trait]
    impl WorldPrefabRepository for MockWorldPrefabRepo {
        async fn place_prefab(
            &self,
            id: Uuid,
            prefab_id: Option<i64>,
            account_id: i64,
            shard_id: i32,
            name: &str,
            chunk_x: i32,
            chunk_y: i32,
            world_x: f32,
            world_y: f32,
            anchor_z: i16,
            payload: Vec<u8>,
        ) -> SynapseResult<WorldPrefabRecord> {
            let record = WorldPrefabRecord {
                id,
                prefab_id,
                account_id,
                shard_id,
                name: name.to_string(),
                chunk_x,
                chunk_y,
                world_x,
                world_y,
                anchor_z,
                payload,
                created_at: None,
            };
            self.records.lock().unwrap().push(record.clone());
            Ok(record)
        }

        async fn list_in_chunks(
            &self,
            shard_id: i32,
            chunks: &[(i32, i32)],
        ) -> SynapseResult<Vec<WorldPrefabRecord>> {
            Ok(self
                .records
                .lock()
                .unwrap()
                .iter()
                .filter(|r| r.shard_id == shard_id && chunks.contains(&(r.chunk_x, r.chunk_y)))
                .cloned()
                .collect())
        }

        async fn remove_prefab(
            &self,
            id: Uuid,
            account_id: i64,
            shard_id: i32,
        ) -> SynapseResult<bool> {
            let mut guard = self.records.lock().unwrap();
            let before = guard.len();
            guard.retain(|r| !(r.id == id && r.account_id == account_id && r.shard_id == shard_id));
            Ok(guard.len() < before)
        }
    }

    struct MockCharacterRepo;

    #[async_trait::async_trait]
    impl CharacterRepository for MockCharacterRepo {
        async fn find_by_id(&self, _id: i64, _shard_id: i32) -> SynapseResult<Option<Character>> {
            Ok(None)
        }
        async fn find_by_account(
            &self,
            _account_id: i64,
            _shard_id: i32,
        ) -> SynapseResult<Vec<Character>> {
            Ok(vec![])
        }
        async fn create(
            &self,
            _account_id: i64,
            _display_name: &str,
            _shard_id: i32,
        ) -> SynapseResult<Character> {
            unreachable!()
        }
        async fn save_position(
            &self,
            _character_id: i64,
            _shard_id: i32,
            _chunk_x: i32,
            _chunk_y: i32,
            _pos_x: f32,
            _pos_y: f32,
        ) -> SynapseResult<()> {
            Ok(())
        }
        async fn update_appearance(
            &self,
            _character_id: i64,
            _account_id: i64,
            _shard_id: i32,
            _appearance: &serde_json::Value,
            _design_code: Option<&str>,
        ) -> SynapseResult<Option<Character>> {
            Ok(None)
        }
    }

    fn make_session(
        character_id: i64,
        pos: WorldPos,
        chunk_size: f32,
    ) -> (PlayerSession, mpsc::UnboundedReceiver<OutgoingMessage>) {
        let (tx, rx) = mpsc::unbounded_channel();
        let session = PlayerSession::new(
            character_id,
            character_id * 10,
            1,
            format!("Player{}", character_id),
            pos,
            pos.to_chunk(chunk_size),
            tx,
        );
        (session, rx)
    }

    fn minimal_valid_prefab_base64() -> String {
        // 1x1 single-layer PrefabCodec payload:
        // width=1, height=1, anchor=(0,0,0), palette_count=1, 1 palette entry (4B), 1 RLE pair (run=1, idx=0)
        let bytes = vec![
            1, 0, // width = 1
            1, 0, // height = 1
            0, 0, // anchor_x = 0
            0, 0, // anchor_y = 0
            0, 0, // anchor_z = 0
            1, // palette_count = 1
            1, 0, 0, 0, // palette[0]
            1, 0, // RLE: count=1, idx=0
        ];
        BASE64_STANDARD.encode(bytes)
    }

    #[tokio::test]
    async fn test_process_client_action_broadcasts_and_triggers_npc_wave() {
        let bus = Arc::new(InMemoryPubSubBus::new());
        let topic = spatial_topic("us-east-1", 1);
        let mut pubsub_rx = bus.subscribe(&topic);

        let grid = SpatialGrid::new();
        let (p1, mut p1_rx) = make_session(1, WorldPos::new(100.0, 100.0), 1024.0);
        let (p2, mut p2_rx) = make_session(2, WorldPos::new(150.0, 150.0), 1024.0);
        grid.insert_player(p1);
        grid.insert_player(p2);

        let ctx = Some(PubSubContext {
            publisher: bus,
            pod_id: "pod-1".to_string(),
            region: "us-east-1".to_string(),
            shard_id: 1,
        });

        process_client_action(&grid, &ctx, 1, 2).await;

        // Villager wave trigger recorded
        assert_eq!(grid.npc_wave_triggers.lock().unwrap().len(), 1);
        // Sender excluded from local broadcast
        assert!(p1_rx.try_recv().is_err());
        // Neighbor receives CharacterActionBroadcast
        match p2_rx.try_recv().expect("p2 action broadcast") {
            OutgoingMessage::Text(txt) => {
                let parsed: SocialMessage = serde_json::from_str(&txt).unwrap();
                assert_eq!(
                    parsed,
                    SocialMessage::CharacterActionBroadcast {
                        character_id: 1,
                        action_id: 2
                    }
                );
            }
            _ => panic!("Expected text CharacterActionBroadcast"),
        }
        // Spatial pubsub received event
        let published = pubsub_rx.recv().await.expect("pubsub action event");
        let event: SpatialPubSubEvent = serde_json::from_str(&published).unwrap();
        assert!(matches!(
            event,
            SpatialPubSubEvent::CharacterActionBroadcast {
                character_id: 1,
                action_id: 2,
                ..
            }
        ));
    }

    #[tokio::test]
    async fn test_world_prefab_place_and_remove_flow() {
        let bus = Arc::new(InMemoryPubSubBus::new());
        let topic = spatial_topic("us-east-1", 1);
        let mut pubsub_rx = bus.subscribe(&topic);

        let repo = MockWorldPrefabRepo::default();
        let grid = SpatialGrid::new();
        let (p1, mut p1_rx) = make_session(1, WorldPos::new(50.0, 50.0), 1024.0);
        grid.insert_player(p1);

        let ctx = Some(PubSubContext {
            publisher: bus,
            pod_id: "pod-1".to_string(),
            region: "us-east-1".to_string(),
            shard_id: 1,
        });

        let ok = process_world_prefab_place(
            &repo,
            &grid,
            &ctx,
            1024.0,
            1,
            10,
            1,
            Some(9),
            "camp",
            50.0,
            50.0,
            0,
            &minimal_valid_prefab_base64(),
        )
        .await;
        assert!(ok);

        let placed_id = match p1_rx.try_recv().expect("p1 WorldPrefabPlaced") {
            OutgoingMessage::Text(txt) => {
                let parsed: SocialMessage = serde_json::from_str(&txt).unwrap();
                match parsed {
                    SocialMessage::WorldPrefabPlaced { prefab } => {
                        assert_eq!(prefab.name, "camp");
                        assert_eq!(prefab.prefab_id, Some(9));
                        prefab.id
                    }
                    other => panic!("Expected WorldPrefabPlaced, got {:?}", other),
                }
            }
            _ => panic!("Expected text WorldPrefabPlaced"),
        };
        let pub_placed: SpatialPubSubEvent =
            serde_json::from_str(&pubsub_rx.recv().await.unwrap()).unwrap();
        assert!(matches!(pub_placed, SpatialPubSubEvent::WorldPrefabPlaced { .. }));

        let removed = process_world_prefab_remove(
            &repo,
            &grid,
            &ctx,
            ChunkCoord::new(0, 0),
            1,
            10,
            1,
            &placed_id,
        )
        .await;
        assert!(removed);

        match p1_rx.try_recv().expect("p1 WorldPrefabRemoved") {
            OutgoingMessage::Text(txt) => {
                let parsed: SocialMessage = serde_json::from_str(&txt).unwrap();
                assert_eq!(parsed, SocialMessage::WorldPrefabRemoved { id: placed_id });
            }
            _ => panic!("Expected text WorldPrefabRemoved"),
        }
        let pub_removed: SpatialPubSubEvent =
            serde_json::from_str(&pubsub_rx.recv().await.unwrap()).unwrap();
        assert!(matches!(pub_removed, SpatialPubSubEvent::WorldPrefabRemoved { .. }));
    }

    #[tokio::test]
    async fn test_resolve_friend_location_online_offline_and_non_friend() {
        let chat_repo = Arc::new(InMemoryChatRepository::new());
        chat_repo.create_friendship("1", "2").await.unwrap();
        chat_repo.create_friendship("1", "3").await.unwrap();
        let social = SocialManager::new(chat_repo);

        let grid = SpatialGrid::new();
        let (p2, _p2_rx) = make_session(2, WorldPos::new(420.5, -180.0), 1024.0);
        grid.insert_player(p2);

        // Online friend
        let online_resp = resolve_friend_location(
            &social,
            &grid,
            &MockCharacterRepo,
            None,
            &None,
            "us-east-1",
            1,
            1,
            "2",
        )
        .await;
        assert_eq!(
            online_resp,
            SocialMessage::FriendLocationResponse {
                friend_user_id: "2".to_string(),
                is_online: true,
                pos_x: Some(420.5),
                pos_y: Some(-180.0),
                region: Some("us-east-1".to_string()),
            }
        );

        // Offline friend
        let offline_resp = resolve_friend_location(
            &social,
            &grid,
            &MockCharacterRepo,
            None,
            &None,
            "us-east-1",
            1,
            1,
            "3",
        )
        .await;
        assert_eq!(
            offline_resp,
            SocialMessage::FriendLocationResponse {
                friend_user_id: "3".to_string(),
                is_online: false,
                pos_x: None,
                pos_y: None,
                region: None,
            }
        );

        // Non-friend (even if online in grid)
        let (p4, _p4_rx) = make_session(4, WorldPos::new(10.0, 20.0), 1024.0);
        grid.insert_player(p4);
        let non_friend_resp = resolve_friend_location(
            &social,
            &grid,
            &MockCharacterRepo,
            None,
            &None,
            "us-east-1",
            1,
            1,
            "4",
        )
        .await;
        assert_eq!(
            non_friend_resp,
            SocialMessage::FriendLocationResponse {
                friend_user_id: "4".to_string(),
                is_online: false,
                pos_x: None,
                pos_y: None,
                region: None,
            }
        );
    }
}
