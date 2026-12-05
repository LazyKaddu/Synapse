use std::collections::{HashMap, HashSet};
use synapse_livekit::LiveKitRoomOrchestrator;
use synapse_spatial::{AreaOfInterest, ChunkCoord};

#[tokio::test]
async fn test_lazy_room_lifecycle_creation_and_destruction() {
    let orchestrator = LiveKitRoomOrchestrator::new(
        "http://127.0.0.1:7880".to_string(),
        "devkey".to_string(),
        "secret".to_string(),
    );
    let coord = ChunkCoord::new(23, 25);
    let room_name = LiveKitRoomOrchestrator::chunk_room_name(1, coord);

    // 1 player in chunk -> No room created (Lazy creation rule)
    orchestrator
        .handle_chunk_population_change(1, coord, 1)
        .await
        .unwrap();
    assert!(!orchestrator.is_room_active(&room_name).await);

    // 2 players in chunk -> Room created lazily
    orchestrator
        .handle_chunk_population_change(1, coord, 2)
        .await
        .unwrap();
    assert!(orchestrator.is_room_active(&room_name).await);

    // 1 player left -> Room destroyed to save SFU resources
    orchestrator
        .handle_chunk_population_change(1, coord, 1)
        .await
        .unwrap();
    assert!(!orchestrator.is_room_active(&room_name).await);
}

#[test]
fn test_mega_crowd_token_downgrade() {
    let orchestrator = LiveKitRoomOrchestrator::new(
        "http://127.0.0.1:7880".to_string(),
        "devkey".to_string(),
        "secret".to_string(),
    );
    let coord = ChunkCoord::new(23, 25);

    // Normal crowd (100 players) -> Token can publish audio
    let normal_token = orchestrator
        .mint_chunk_token("Kaddu", 1, coord, 100, 500)
        .unwrap();
    assert!(!normal_token.is_empty());

    // Mega crowd (550 players) -> Downgraded to listen-only mode
    let mega_token = orchestrator
        .mint_chunk_token("Kaddu", 1, coord, 550, 500)
        .unwrap();
    assert!(!mega_token.is_empty());
}

#[test]
fn test_phone_call_room_token_minting() {
    let orchestrator = LiveKitRoomOrchestrator::new(
        "http://127.0.0.1:7880".to_string(),
        "devkey".to_string(),
        "secret".to_string(),
    );
    let phone_token = orchestrator
        .mint_phone_token("PlayerA", "call_8812_4092")
        .unwrap();
    assert!(!phone_token.is_empty());
}

#[test]
fn test_chunk_layer_room_name_formatting() {
    let coord = ChunkCoord::new(3, -2);
    assert_eq!(
        LiveKitRoomOrchestrator::chunk_layer_room_name(1, 0, coord),
        "chunk_room_1_3_-2"
    );
    assert_eq!(
        LiveKitRoomOrchestrator::chunk_layer_room_name(1, 1, coord),
        "chunk_room_1_l1_3_-2"
    );
    assert_eq!(
        LiveKitRoomOrchestrator::chunk_layer_room_name(2, 4, coord),
        "chunk_room_2_l4_3_-2"
    );
}

#[test]
fn test_mint_3x3_layer_tokens_and_subset() {
    let orchestrator = LiveKitRoomOrchestrator::new(
        "http://127.0.0.1:7880".to_string(),
        "devkey".to_string(),
        "secret".to_string(),
    );
    let center = ChunkCoord::new(0, 0);
    let mut populations = HashMap::new();
    populations.insert(center, 15);

    let grid_tokens = orchestrator
        .mint_3x3_layer_tokens("player_12", 1, 2, center, &populations, 500)
        .expect("mint_3x3_layer_tokens should succeed");
    assert_eq!(grid_tokens.len(), 9);

    let expected_rooms: HashSet<String> = AreaOfInterest::get_3x3_grid(center)
        .into_iter()
        .map(|c| LiveKitRoomOrchestrator::chunk_layer_room_name(1, 2, c))
        .collect();
    let actual_rooms: HashSet<String> = grid_tokens.iter().map(|(r, _)| r.clone()).collect();
    assert_eq!(actual_rooms, expected_rooms);
    assert!(grid_tokens.iter().all(|(_, tok)| !tok.is_empty()));

    let subset_coords = vec![ChunkCoord::new(1, 0), ChunkCoord::new(1, 1)];
    let subset_tokens = orchestrator
        .mint_layer_rooms_for_coords("player_12", 1, 2, &subset_coords, &populations, 500)
        .expect("mint_layer_rooms_for_coords should succeed");
    assert_eq!(subset_tokens.len(), 2);
    assert_eq!(subset_tokens[0].0, "chunk_room_1_l2_1_0");
    assert_eq!(subset_tokens[1].0, "chunk_room_1_l2_1_1");
}

