use game_server::engine::{PlayerSession, SpatialGrid};
use synapse_spatial::{ChunkCoord, WorldPos};
use tokio::sync::mpsc;

#[test]
fn test_spatial_grid_lifecycle_and_transition() {
    let grid = SpatialGrid::new();
    let (tx, _rx) = mpsc::unbounded_channel();

    let initial_pos = WorldPos::new(10500.0, 10500.0);
    let initial_chunk = initial_pos.to_chunk(1000.0);
    assert_eq!(initial_chunk, ChunkCoord::new(10, 10));

    let session = PlayerSession::new(
        4092,
        1,
        1,
        "LazyKaddu".to_string(),
        initial_pos,
        initial_chunk,
        tx,
    );

    // 1. Insert player into hot RAM spatial grid
    grid.insert_player(session);
    assert!(grid.sessions.contains_key(&4092));
    assert!(grid
        .chunk_players
        .get(&initial_chunk)
        .unwrap()
        .contains(&4092));

    // 2. Subscribed to all 9 chunks in initial 3x3 grid
    let subscribers = grid.get_chunk_subscribers(initial_chunk);
    assert!(subscribers.contains(&4092));

    // 3. Movement inside same chunk -> No diff triggered
    let same_chunk_pos = WorldPos::new(10600.0, 10700.0);
    let delta = grid.update_player_position(4092, same_chunk_pos, 1000.0);
    assert!(delta.is_none());

    // 4. Movement across boundary into chunk (11, 10)
    let cross_chunk_pos = WorldPos::new(11200.0, 10700.0);
    let delta = grid.update_player_position(4092, cross_chunk_pos, 1000.0);
    assert!(delta.is_some());
    let d = delta.unwrap();
    assert_eq!(d.to_unsubscribe.len(), 3);
    assert_eq!(d.to_subscribe.len(), 3);

    // Player now registered in new chunk and removed from old chunk
    let new_chunk = ChunkCoord::new(11, 10);
    assert!(grid.chunk_players.get(&new_chunk).unwrap().contains(&4092));
    assert!(!grid
        .chunk_players
        .get(&initial_chunk)
        .unwrap()
        .contains(&4092));

    // 5. Remove player on disconnect
    let removed = grid.remove_player(4092);
    assert!(removed.is_some());
    assert!(!grid.sessions.contains_key(&4092));
    assert!(!grid.chunk_players.get(&new_chunk).unwrap().contains(&4092));
}

#[test]
fn test_assign_layer_for_chunk_overflow_and_reuse() {
    let grid = SpatialGrid::new();
    let chunk = ChunkCoord::new(0, 0);
    let pos = WorldPos::new(100.0, 100.0);

    // Layer 0 accepts players while < threshold (2)
    assert_eq!(grid.assign_layer_for_chunk(chunk, 2), 0);

    let (tx1, _rx1) = mpsc::unbounded_channel();
    let mut p1 = PlayerSession::new(1, 1, 1, "P1".to_string(), pos, chunk, tx1);
    p1.layer_id = 0;
    grid.insert_player(p1);
    assert_eq!(grid.assign_layer_for_chunk(chunk, 2), 0);

    let (tx2, _rx2) = mpsc::unbounded_channel();
    let mut p2 = PlayerSession::new(2, 2, 1, "P2".to_string(), pos, chunk, tx2);
    p2.layer_id = 0;
    grid.insert_player(p2);

    // Layer 0 is now at threshold (2) -> overflows to layer 1
    assert_eq!(grid.assign_layer_for_chunk(chunk, 2), 1);

    let (tx3, _rx3) = mpsc::unbounded_channel();
    let mut p3 = PlayerSession::new(3, 3, 1, "P3".to_string(), pos, chunk, tx3);
    p3.layer_id = 1;
    grid.insert_player(p3);
    assert_eq!(grid.assign_layer_for_chunk(chunk, 2), 1);

    // Removing a player from layer 0 allows layer 0 to be reused
    grid.remove_player(1);
    assert_eq!(grid.assign_layer_for_chunk(chunk, 2), 0);
}

#[test]
fn test_layer_isolation_for_subscribers_candidates_and_switch() {
    let grid = SpatialGrid::new();
    let chunk = ChunkCoord::new(0, 0);
    let pos = WorldPos::new(100.0, 100.0);

    let (tx1, _rx1) = mpsc::unbounded_channel();
    let mut p1 = PlayerSession::new(1, 1, 1, "L0".to_string(), pos, chunk, tx1);
    p1.layer_id = 0;
    grid.insert_player(p1);

    let (tx2, _rx2) = mpsc::unbounded_channel();
    let mut p2 = PlayerSession::new(2, 2, 1, "L1".to_string(), pos, chunk, tx2);
    p2.layer_id = 1;
    grid.insert_player(p2);

    // Remote player in layer 0 vs layer 1
    grid.upsert_remote_player_in_layer(100, pos, chunk, 0);
    grid.upsert_remote_player_in_layer(101, pos, chunk, 1);

    let subs_l0 = grid.get_chunk_subscribers_in_layer(chunk, 0);
    assert_eq!(subs_l0, vec![1]);
    let subs_l1 = grid.get_chunk_subscribers_in_layer(chunk, 1);
    assert_eq!(subs_l1, vec![2]);

    let cand_l0: Vec<u32> = grid
        .get_nearby_candidates_in_layer(chunk, 0)
        .into_iter()
        .map(|(id, _)| id)
        .collect();
    assert!(cand_l0.contains(&1));
    assert!(cand_l0.contains(&100));
    assert!(!cand_l0.contains(&2));
    assert!(!cand_l0.contains(&101));

    // Switch p1 from layer 0 to layer 1
    assert!(grid.switch_player_layer(1, 1));
    assert_eq!(grid.sessions.get(&1).unwrap().layer_id, 1);
    let subs_l1_after = grid.get_chunk_subscribers_in_layer(chunk, 1);
    assert!(subs_l1_after.contains(&1));
    assert!(subs_l1_after.contains(&2));
}
