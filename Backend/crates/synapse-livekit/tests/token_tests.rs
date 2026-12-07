use synapse_livekit::LiveKitTokenGenerator;

#[test]
fn test_livekit_token_generator_not_empty() {
    let gen = LiveKitTokenGenerator::new("devkey".to_string(), "test_secret_12345678".to_string());
    let token = gen
        .create_room_token("user_4092", "chunk_room_1_23_25", true, true, 6)
        .expect("token generation failed");

    assert!(!token.is_empty());
    // JWT tokens have 3 base64 parts separated by dots
    let parts: Vec<&str> = token.split('.').collect();
    assert_eq!(
        parts.len(),
        3,
        "JWT must consist of header, payload, and signature"
    );

    // Verify LiveKit camelCase video grant keys
    let decoded = jsonwebtoken::decode::<synapse_livekit::token::LiveKitClaims>(
        &token,
        &jsonwebtoken::DecodingKey::from_secret(b"test_secret_12345678"),
        &jsonwebtoken::Validation::default(),
    )
    .expect("token should decode");
    assert_eq!(decoded.claims.video.room_join, Some(true));
    assert_eq!(decoded.claims.video.can_publish, Some(true));
    assert_eq!(decoded.claims.video.can_subscribe, Some(true));

    let json = serde_json::to_string(&decoded.claims.video).unwrap();
    assert!(json.contains("\"roomJoin\":true"));
    assert!(json.contains("\"canPublish\":true"));
    assert!(json.contains("\"canSubscribe\":true"));
}
