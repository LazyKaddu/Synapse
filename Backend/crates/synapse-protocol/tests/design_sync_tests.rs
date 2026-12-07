use synapse_protocol::{CharacterDto, SocialMessage, UpdateCharacterAppearanceRequest};

#[test]
fn test_character_design_sync_json_roundtrip() {
    let msg = SocialMessage::CharacterDesignSync {
        character_id: 42,
        design_code: "00001200000".to_string(),
    };

    let json = serde_json::to_string(&msg).expect("serialize CharacterDesignSync");
    let value: serde_json::Value = serde_json::from_str(&json).expect("parse JSON value");
    assert_eq!(value["character_id"], 42);
    assert_eq!(value["design_code"], "00001200000");

    let decoded: SocialMessage =
        serde_json::from_str(&json).expect("deserialize CharacterDesignSync");
    assert_eq!(decoded, msg);
}

#[test]
fn test_world_init_includes_design_code() {
    let msg = SocialMessage::WorldInit {
        world_seed: 12345,
        chunk_size: 1000.0,
        character_id: 7,
        pos_x: 10.0,
        pos_y: 20.0,
        appearance: serde_json::json!({"hair": 1}),
        design_code: "00001200000".to_string(),
    };

    let json = serde_json::to_string(&msg).expect("serialize WorldInit");
    let value: serde_json::Value = serde_json::from_str(&json).expect("parse JSON value");
    assert_eq!(value["design_code"], "00001200000");

    let decoded: SocialMessage = serde_json::from_str(&json).expect("deserialize WorldInit");
    assert_eq!(decoded, msg);
}

#[test]
fn test_character_dto_includes_design_code() {
    let dto = CharacterDto {
        character_id: 1,
        display_name: "Alice".to_string(),
        chunk_x: 0,
        chunk_y: 0,
        pos_x: 100.0,
        pos_y: 200.0,
        appearance: None,
        design_code: "00001200000".to_string(),
    };

    let json = serde_json::to_string(&dto).expect("serialize CharacterDto");
    let decoded: CharacterDto = serde_json::from_str(&json).expect("deserialize CharacterDto");
    assert_eq!(decoded.design_code, "00001200000");
}

#[test]
fn test_update_character_appearance_request_accepts_optional_design_code() {
    let req_with_code = UpdateCharacterAppearanceRequest {
        appearance: serde_json::json!({"hat": 2}),
        design_code: Some("00001200000".to_string()),
    };
    let json = serde_json::to_string(&req_with_code).expect("serialize request");
    let decoded: UpdateCharacterAppearanceRequest =
        serde_json::from_str(&json).expect("deserialize request with design_code");
    assert_eq!(decoded.design_code.as_deref(), Some("00001200000"));

    let json_without_code = r#"{"appearance":{"hat":2}}"#;
    let decoded_without_code: UpdateCharacterAppearanceRequest =
        serde_json::from_str(json_without_code)
            .expect("deserialize request without design_code");
    assert_eq!(decoded_without_code.design_code, None);
}
