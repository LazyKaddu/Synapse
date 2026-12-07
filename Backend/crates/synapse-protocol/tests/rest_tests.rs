use synapse_protocol::{
    CharacterDto, CreateCharacterRequest, LoginRequest, LoginResponse, RegisterRequest,
    WorldJoinRequest, WorldJoinResponse,
};

#[test]
fn test_login_request_and_response_dto() {
    let req = LoginRequest {
        username: Some("LazyKaddu".to_string()),
        email: None,
        password: "password123".to_string(),
    };
    let json = serde_json::to_string(&req).unwrap();
    let decoded: LoginRequest = serde_json::from_str(&json).unwrap();
    assert_eq!(decoded.username.as_deref(), Some("LazyKaddu"));

    let email_req: LoginRequest =
        serde_json::from_str(r#"{"email":"kaddu@synapse.mmo","password":"password123"}"#).unwrap();
    assert_eq!(email_req.email.as_deref(), Some("kaddu@synapse.mmo"));
    assert_eq!(email_req.username, None);

    let resp = LoginResponse {
        access_token: "auth_jwt_sample".to_string(),
        refresh_token: "refresh_jwt_sample".to_string(),
        account_id: 4092,
        username: "LazyKaddu".to_string(),
        characters: vec![],
    };
    let json_resp = serde_json::to_string(&resp).unwrap();
    assert!(json_resp.contains(r#""accessToken":"auth_jwt_sample""#));
    assert!(json_resp.contains(r#""refreshToken":"refresh_jwt_sample""#));
    assert!(json_resp.contains(r#""accountId":4092"#));
    let decoded_resp: LoginResponse = serde_json::from_str(&json_resp).unwrap();
    assert_eq!(decoded_resp.account_id, 4092);
    assert_eq!(decoded_resp.username, "LazyKaddu");

    let reg = RegisterRequest {
        username: "LazyKaddu".to_string(),
        email: "kaddu@synapse.mmo".to_string(),
        password: "secure_password".to_string(),
    };
    let json_reg = serde_json::to_string(&reg).unwrap();
    let decoded_reg: RegisterRequest = serde_json::from_str(&json_reg).unwrap();
    assert_eq!(decoded_reg.email, "kaddu@synapse.mmo");
}

#[test]
fn test_character_dtos() {
    let dto = CharacterDto {
        character_id: 1,
        display_name: "LazyKaddu".to_string(),
        chunk_x: 23,
        chunk_y: 25,
        pos_x: 23500.5,
        pos_y: 25100.2,
        appearance: None,
        design_code: "00001200000".to_string(),
    };
    let json = serde_json::to_string(&dto).unwrap();
    let decoded: CharacterDto = serde_json::from_str(&json).unwrap();
    assert_eq!(decoded.display_name, "LazyKaddu");
    assert_eq!(decoded.chunk_x, 23);

    let create_req = CreateCharacterRequest {
        display_name: "Warrior".to_string(),
    };
    let create_json = serde_json::to_string(&create_req).unwrap();
    let decoded_create: CreateCharacterRequest = serde_json::from_str(&create_json).unwrap();
    assert_eq!(decoded_create.display_name, "Warrior");

    let aliased_create: CreateCharacterRequest =
        serde_json::from_str(r#"{"name":"Mage"}"#).unwrap();
    assert_eq!(aliased_create.display_name, "Mage");
}

#[test]
fn test_world_join_boarding_pass_dto() {
    let join_req = WorldJoinRequest {
        character_id: 1,
        target_region: "eu-west".to_string(),
    };
    let json = serde_json::to_string(&join_req).unwrap();
    let decoded_req: WorldJoinRequest = serde_json::from_str(&json).unwrap();
    assert_eq!(decoded_req.target_region, "eu-west");

    let join_resp = WorldJoinResponse {
        ws_url: "wss://eu-west.game.com/socket".to_string(),
        ticket: "short_lived_ticket".to_string(),
    };
    let json_resp = serde_json::to_string(&join_resp).unwrap();
    let decoded_resp: WorldJoinResponse = serde_json::from_str(&json_resp).unwrap();
    assert_eq!(decoded_resp.ws_url, "wss://eu-west.game.com/socket");
}

