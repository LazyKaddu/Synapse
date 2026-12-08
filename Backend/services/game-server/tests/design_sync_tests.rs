use game_server::engine::{
    simulate_and_broadcast_tick, OutgoingMessage, PlayerSession, QueuedInput, SpatialGrid,
};
use synapse_protocol::{ServerBinaryPacket, SocialMessage};
use synapse_spatial::{CollisionEngine, WorldNoise, WorldPos, AABB};
use tokio::sync::mpsc;

const CHUNK_SIZE: f32 = 1000.0;
const WORLD_SEED: i32 = 42;

fn find_open_y_at_chunk_boundary(engine: &CollisionEngine) -> f64 {
    // x = 995..1020 sits inside tile tx = 15 (since 15 * 64 = 960, 16 * 64 = 1024)
    let tx = 15;
    for ty in -50..=50 {
        let cx = (tx as f64) * engine.tile_size + 32.0;
        let cy = (ty as f64) * engine.tile_size + 32.0;
        let wide_box = AABB {
            min_x: cx - engine.tile_size,
            min_y: cy - engine.tile_size,
            max_x: cx + engine.tile_size,
            max_y: cy + engine.tile_size,
        };
        if engine.check_collision(&wide_box).is_none() {
            return cy;
        }
    }
    panic!("Could not find open tile at chunk boundary");
}

fn make_session_with_design(
    id: i64,
    pos: WorldPos,
    design_code: &str,
) -> (PlayerSession, mpsc::UnboundedReceiver<OutgoingMessage>) {
    let (tx, rx) = mpsc::unbounded_channel();
    let mut session = PlayerSession::new(
        id,
        1,
        1,
        format!("Player{}", id),
        pos,
        pos.to_chunk(CHUNK_SIZE),
        tx,
    );
    session.design_code = design_code.to_string();
    (session, rx)
}

#[test]
fn test_player_session_stores_design_code() {
    let pos = WorldPos::new(100.0, 100.0);
    let (session, _rx) = make_session_with_design(1, pos, "00001200000");
    assert_eq!(session.design_code, "00001200000");
}

#[test]
fn test_character_design_sync_emitted_before_neighbor_movement_on_aoi_chunk_crossing() {
    let engine = CollisionEngine::new(WorldNoise::new(WORLD_SEED));
    let open_y = find_open_y_at_chunk_boundary(&engine) as f32;
    let grid = SpatialGrid::new();

    // Player 1 starts in chunk (0, 0) just before the x = 1000.0 boundary.
    // Player 2 is in chunk (2, 0), so its 3x3 AOI covers chunks x in 1..=3.
    // Initially Player 1 is outside Player 2's 3x3 AOI.
    let (s1, _rx1) = make_session_with_design(1, WorldPos::new(995.0, open_y), "00001200000");
    let (s2, mut rx2) = make_session_with_design(2, WorldPos::new(2500.0, open_y), "00009900000");
    grid.insert_player(s1);
    grid.insert_player(s2);

    // Move Player 1 right (+X) across x = 1000.0 into chunk (1, 0), entering Player 2's 3x3 AOI.
    {
        let mut s = grid.sessions.get_mut(&1).unwrap();
        assert!(s.enqueue_input(QueuedInput {
            seq: 1,
            dx: 1,
            dy: 0,
            sprint: true,
            dt_ms: 50,
        }));
    }

    // Run on a broadcast tick (tick = 6, interval = 6) so NeighborMovement is emitted.
    let crossings = simulate_and_broadcast_tick(&grid, &engine, 6, CHUNK_SIZE, 6);
    assert!(
        crossings.iter().any(|(id, ..)| *id == 1),
        "Player 1 should have crossed into chunk (1, 0)"
    );

    let mut design_sync_index: Option<usize> = None;
    let mut neighbor_move_index: Option<usize> = None;
    let mut idx = 0usize;

    while let Ok(msg) = rx2.try_recv() {
        match msg {
            OutgoingMessage::Text(json) => {
                if let Ok(SocialMessage::CharacterDesignSync {
                    character_id,
                    design_code,
                }) = serde_json::from_str::<SocialMessage>(&json)
                {
                    if character_id == 1 && design_code == "00001200000" && design_sync_index.is_none()
                    {
                        design_sync_index = Some(idx);
                    }
                }
            }
            OutgoingMessage::Binary(bytes) => {
                if let Ok(ServerBinaryPacket::NeighborMovement { player_id, .. }) =
                    ServerBinaryPacket::decode(&bytes)
                {
                    if player_id == 1 && neighbor_move_index.is_none() {
                        neighbor_move_index = Some(idx);
                    }
                }
            }
        }
        idx += 1;
    }

    let design_idx = design_sync_index.expect(
        "Player 2 should receive CharacterDesignSync for Player 1 when Player 1 enters AOI",
    );
    let move_idx = neighbor_move_index.expect(
        "Player 2 should receive NeighborMovement for Player 1 when Player 1 enters AOI",
    );
    assert!(
        design_idx < move_idx,
        "CharacterDesignSync (msg #{}) must be emitted BEFORE NeighborMovement (msg #{})",
        design_idx,
        move_idx
    );
}
