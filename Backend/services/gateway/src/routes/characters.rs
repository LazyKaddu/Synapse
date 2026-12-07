use crate::state::AppState;
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::Serialize;
use synapse_common::verify_jwt;
use synapse_protocol::{CharacterDto, CreateCharacterRequest, UpdateCharacterAppearanceRequest};

#[derive(Debug, Serialize)]
pub struct CharacterListResponse {
    pub characters: Vec<CharacterDto>,
}

#[derive(Debug, Serialize)]
pub struct CreateCharacterResponse {
    pub character: CharacterDto,
}

fn extract_bearer_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get("Authorization")
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
}

pub async fn list_characters_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> std::result::Result<Json<CharacterListResponse>, (StatusCode, String)> {
    let token = extract_bearer_token(&headers).ok_or_else(|| {
        (
            StatusCode::UNAUTHORIZED,
            "Missing authorization header".to_string(),
        )
    })?;

    let claims = verify_jwt(token, &state.config.auth.jwt_secret)
        .map_err(|e| (StatusCode::UNAUTHORIZED, e.to_string()))?;

    let characters = state
        .character_repo
        .find_by_account(claims.account_id, claims.shard_id)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let dtos = characters
        .into_iter()
        .map(|c| CharacterDto {
            character_id: c.id,
            display_name: c.display_name,
            chunk_x: c.chunk_x,
            chunk_y: c.chunk_y,
            pos_x: c.pos_x,
            pos_y: c.pos_y,
            appearance: Some(c.appearance),
            design_code: c.design_code,
        })
        .collect();

    Ok(Json(CharacterListResponse { characters: dtos }))
}

pub async fn create_character_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<CreateCharacterRequest>,
) -> std::result::Result<(StatusCode, Json<CreateCharacterResponse>), (StatusCode, String)> {
    let token = extract_bearer_token(&headers).ok_or_else(|| {
        (
            StatusCode::UNAUTHORIZED,
            "Missing authorization header".to_string(),
        )
    })?;

    let claims = verify_jwt(token, &state.config.auth.jwt_secret)
        .map_err(|e| (StatusCode::UNAUTHORIZED, e.to_string()))?;

    let character = state
        .character_repo
        .create(claims.account_id, &payload.display_name, claims.shard_id)
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;

    Ok((
        StatusCode::CREATED,
        Json(CreateCharacterResponse {
            character: CharacterDto {
                character_id: character.id,
                display_name: character.display_name,
                chunk_x: character.chunk_x,
                chunk_y: character.chunk_y,
                pos_x: character.pos_x,
                pos_y: character.pos_y,
                appearance: Some(character.appearance),
                design_code: character.design_code,
            },
        }),
    ))
}

pub async fn update_character_appearance_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(character_id): Path<i64>,
    Json(payload): Json<UpdateCharacterAppearanceRequest>,
) -> std::result::Result<Json<CharacterDto>, (StatusCode, String)> {
    let token = extract_bearer_token(&headers).ok_or_else(|| {
        (
            StatusCode::UNAUTHORIZED,
            "Missing authorization header".to_string(),
        )
    })?;

    let claims = verify_jwt(token, &state.config.auth.jwt_secret)
        .map_err(|e| (StatusCode::UNAUTHORIZED, e.to_string()))?;

    let updated = state
        .character_repo
        .update_appearance(
            character_id,
            claims.account_id,
            claims.shard_id,
            &payload.appearance,
            payload.design_code.as_deref(),
        )
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "Character not found".to_string()))?;

    Ok(Json(CharacterDto {
        character_id: updated.id,
        display_name: updated.display_name,
        chunk_x: updated.chunk_x,
        chunk_y: updated.chunk_y,
        pos_x: updated.pos_x,
        pos_y: updated.pos_y,
        appearance: Some(updated.appearance),
        design_code: updated.design_code,
    }))
}
