use crate::state::AppState;
use axum::{
    body::Bytes,
    extract::{ConnectInfo, State},
    http::{header, HeaderMap, StatusCode},
    Json,
};
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use synapse_common::{create_jwt, verify_jwt};
use synapse_protocol::{CharacterDto, LoginRequest, LoginResponse, RegisterRequest};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefreshResponse {
    pub access_token: String,
    pub refresh_token: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RefreshBody {
    #[serde(alias = "refresh_token")]
    refresh_token: Option<String>,
}

fn extract_bearer_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
}

fn extract_cookie_token<'a>(headers: &'a HeaderMap, names: &[&str]) -> Option<&'a str> {
    let cookie_header = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in cookie_header.split(';') {
        let trimmed = part.trim();
        for name in names {
            if let Some(val) = trimmed.strip_prefix(name).and_then(|s| s.strip_prefix('=')) {
                if !val.is_empty() {
                    return Some(val);
                }
            }
        }
    }
    None
}

fn character_to_dto(c: synapse_storage::Character) -> CharacterDto {
    CharacterDto {
        character_id: c.id,
        display_name: c.display_name,
        chunk_x: c.chunk_x,
        chunk_y: c.chunk_y,
        pos_x: c.pos_x,
        pos_y: c.pos_y,
        appearance: Some(c.appearance),
        design_code: c.design_code,
    }
}

pub async fn login_handler(
    State(state): State<AppState>,
    ConnectInfo(addr): ConnectInfo<SocketAddr>,
    Json(payload): Json<LoginRequest>,
) -> std::result::Result<Json<LoginResponse>, (StatusCode, String)> {
    let ip = addr.ip().to_string();

    // 1. Check IP rate limit (10 attempts / 15 minutes)
    let allowed = state
        .cache
        .check_and_increment_rate_limit(&ip, 10, state.config.redis.login_rate_limit_secs)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if !allowed {
        return Err((
            StatusCode::TOO_MANY_REQUESTS,
            "Too many login attempts. Please try again later.".to_string(),
        ));
    }

    let identifier = payload
        .email
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            payload
                .username
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .ok_or_else(|| {
            (
                StatusCode::BAD_REQUEST,
                "Username or email is required".to_string(),
            )
        })?;

    // 2. Fetch account by username or email
    let account = state
        .account_repo
        .find_by_username_or_email(identifier, state.config.server.shard_id)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                "Invalid username or password".to_string(),
            )
        })?;

    // 3. Check if banned
    if account.is_banned {
        let _ = state
            .account_repo
            .log_login_attempt(account.id, &ip, None, "BANNED")
            .await;
        return Err((
            StatusCode::FORBIDDEN,
            account
                .ban_reason
                .unwrap_or_else(|| "Account is banned".to_string()),
        ));
    }

    // 4. Verify password
    let valid = state
        .account_repo
        .verify_password(&account, &payload.password)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if !valid {
        let _ = state
            .account_repo
            .log_login_attempt(account.id, &ip, None, "FAILED_PASSWORD")
            .await;
        return Err((
            StatusCode::UNAUTHORIZED,
            "Invalid username or password".to_string(),
        ));
    }

    // 5. Update last login & log audit
    let _ = state
        .account_repo
        .update_last_login(account.id, account.shard_id)
        .await;
    let _ = state
        .account_repo
        .log_login_attempt(account.id, &ip, None, "SUCCESS")
        .await;

    // 6. Fetch characters for account
    let characters = state
        .character_repo
        .find_by_account(account.id, account.shard_id)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .into_iter()
        .map(character_to_dto)
        .collect();

    // 7. Mint access + refresh JWT tokens
    let access_token = create_jwt(
        account.id,
        &account.role,
        account.shard_id,
        &state.config.auth.jwt_secret,
        state.config.auth.jwt_expiration_hours,
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let refresh_ttl_hours = state.config.auth.jwt_expiration_hours.max(24) * 7;
    let refresh_token = create_jwt(
        account.id,
        &account.role,
        account.shard_id,
        &state.config.auth.jwt_secret,
        refresh_ttl_hours,
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(LoginResponse {
        access_token,
        refresh_token,
        account_id: account.id,
        username: account.username,
        characters,
    }))
}

pub async fn register_handler(
    State(state): State<AppState>,
    Json(payload): Json<RegisterRequest>,
) -> std::result::Result<(StatusCode, Json<LoginResponse>), (StatusCode, String)> {
    let account = state
        .account_repo
        .create(
            &payload.username,
            &payload.email,
            &payload.password,
            state.config.server.shard_id,
        )
        .await
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;

    let access_token = create_jwt(
        account.id,
        &account.role,
        account.shard_id,
        &state.config.auth.jwt_secret,
        state.config.auth.jwt_expiration_hours,
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let refresh_ttl_hours = state.config.auth.jwt_expiration_hours.max(24) * 7;
    let refresh_token = create_jwt(
        account.id,
        &account.role,
        account.shard_id,
        &state.config.auth.jwt_secret,
        refresh_ttl_hours,
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok((
        StatusCode::CREATED,
        Json(LoginResponse {
            access_token,
            refresh_token,
            account_id: account.id,
            username: account.username,
            characters: Vec::new(),
        }),
    ))
}

pub async fn logout_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> std::result::Result<StatusCode, (StatusCode, String)> {
    let token = extract_bearer_token(&headers).ok_or_else(|| {
        (
            StatusCode::UNAUTHORIZED,
            "Missing authorization header".to_string(),
        )
    })?;

    state
        .cache
        .blacklist_token(token, state.config.redis.blacklist_ttl_secs)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(StatusCode::OK)
}

pub async fn refresh_handler(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> std::result::Result<Json<RefreshResponse>, (StatusCode, String)> {
    let body_token = if !body.is_empty() {
        serde_json::from_slice::<RefreshBody>(&body)
            .ok()
            .and_then(|b| b.refresh_token)
            .filter(|s| !s.trim().is_empty())
    } else {
        None
    };

    let token = extract_bearer_token(&headers)
        .or_else(|| extract_cookie_token(&headers, &["refreshToken", "refresh_token"]))
        .or(body_token.as_deref())
        .ok_or_else(|| {
            (
                StatusCode::UNAUTHORIZED,
                "Missing refresh token".to_string(),
            )
        })?;

    let is_blacklisted = state
        .cache
        .is_token_blacklisted(token)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if is_blacklisted {
        return Err((StatusCode::UNAUTHORIZED, "Token blacklisted".to_string()));
    }

    let claims = verify_jwt(token, &state.config.auth.jwt_secret)
        .map_err(|e| (StatusCode::UNAUTHORIZED, e.to_string()))?;

    let access_token = create_jwt(
        claims.account_id,
        &claims.role,
        claims.shard_id,
        &state.config.auth.jwt_secret,
        state.config.auth.jwt_expiration_hours,
    )
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(RefreshResponse {
        access_token,
        refresh_token: token.to_string(),
    }))
}
