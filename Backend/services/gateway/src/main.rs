mod routes;
mod state;

use axum::{
    extract::DefaultBodyLimit,
    http::{header, Method},
    routing::{get, post},
    Router,
};
use state::AppState;
use std::net::SocketAddr;
use std::sync::Arc;
use synapse_common::{init_telemetry, AppConfig};
use synapse_storage::{
    DbRouter, PgAccountRepository, PgCharacterRepository, PgPrefabRepository, RedisStateCache,
};
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // 1. Load configuration
    dotenvy::dotenv().ok();
    let config = Arc::new(AppConfig::load("config")?);

    // 2. Initialize Telemetry (Logging & Prometheus metrics)
    init_telemetry(&config.telemetry)?;
    tracing::info!(region = %config.server.region, "Starting Synapse API Gateway...");

    // 3. Initialize PostgreSQL & PgBouncer Pool
    let master_pool = sqlx::postgres::PgPoolOptions::new()
        .max_connections(config.database.max_connections)
        .connect(&config.database.master_url)
        .await?;

    let router = Arc::new(DbRouter::new(
        master_pool,
        vec![],
        config.database.read_after_write_window_secs as i64,
    ));
    let _router_cleanup = router.spawn_cleanup_task(std::time::Duration::from_secs(30));

    // 4. Initialize Redis Cache
    let redis_client = redis::Client::open(config.redis.primary_url.as_str())?;
    let redis_conn = redis::aio::ConnectionManager::new(redis_client).await?;
    let cache = RedisStateCache::new(redis_conn);

    // 5. Build State & Handlers
    let state = AppState {
        config: config.clone(),
        account_repo: Arc::new(PgAccountRepository::new(router.clone())),
        character_repo: Arc::new(PgCharacterRepository::new(router.clone())),
        prefab_repo: Arc::new(PgPrefabRepository::new(router.clone())),
        cache: Arc::new(cache),
    };

    let app = build_router(state);

    let addr: SocketAddr = format!("{}:{}", config.gateway.host, config.gateway.port).parse()?;
    tracing::info!(addr = %addr, "Synapse Gateway listening for REST connections");

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(shutdown_signal())
    .await?;

    tracing::info!("Gateway gracefully stopped.");
    Ok(())
}

async fn shutdown_signal() {
    tokio::signal::ctrl_c()
        .await
        .expect("Failed to install Ctrl+C signal handler");
    tracing::info!("Shutdown signal received, draining Gateway connections...");
}

fn build_cors_layer() -> CorsLayer {
    let extra_origins: Vec<String> = std::env::var("CORS_ALLOWED_ORIGINS")
        .unwrap_or_default()
        .split(',')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(move |origin, _req_parts| {
            let Ok(origin_str) = origin.to_str() else {
                return false;
            };
            if origin_str.starts_with("http://localhost:")
                || origin_str.starts_with("http://127.0.0.1:")
                || origin_str == "http://localhost"
                || origin_str == "http://127.0.0.1"
            {
                return true;
            }
            extra_origins.iter().any(|allowed| allowed == origin_str)
        }))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            header::ACCEPT,
        ])
        .allow_credentials(true)
}

fn build_router(state: AppState) -> Router {
    Router::new()
        .route("/healthz", get(|| async { "OK" }))
        .route("/readyz", get(|| async { "READY" }))
        .route("/api/v1/auth/login", post(routes::auth::login_handler))
        .route(
            "/api/v1/auth/register",
            post(routes::auth::register_handler),
        )
        .route("/api/v1/auth/logout", post(routes::auth::logout_handler))
        .route("/api/v1/auth/refresh", post(routes::auth::refresh_handler))
        .route(
            "/api/v1/characters",
            get(routes::characters::list_characters_handler),
        )
        .route(
            "/api/v1/characters",
            post(routes::characters::create_character_handler),
        )
        .route(
            "/api/v1/characters/:id/appearance",
            axum::routing::put(routes::characters::update_character_appearance_handler),
        )
        .route(
            "/api/v1/prefabs",
            get(routes::prefabs::list_prefabs_handler).post(routes::prefabs::create_prefab_handler),
        )
        .route(
            "/api/v1/prefabs/:id",
            get(routes::prefabs::get_prefab_handler)
                .delete(routes::prefabs::delete_prefab_handler),
        )
        .route(
            "/api/v1/world/join",
            post(routes::world::join_world_handler),
        )
        .layer(DefaultBodyLimit::max(routes::prefabs::MAX_PREFAB_BYTES))
        .layer(TraceLayer::new_for_http())
        .layer(build_cors_layer())
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::GatewayCache;
    use async_trait::async_trait;
    use axum::{
        body::Body,
        extract::ConnectInfo,
        http::{Request, StatusCode},
    };
    use std::collections::{HashMap, HashSet};
    use std::sync::Mutex;
    use synapse_common::{
        verify_boarding_pass, verify_jwt, Result as SynapseResult, SynapseError,
    };
    use synapse_storage::{
        Account, AccountRepository, Character, CharacterRepository, PrefabRecord, PrefabRepository,
    };
    use tower::ServiceExt;

    #[derive(Default)]
    struct MockAccountRepo {
        accounts: Mutex<Vec<Account>>,
    }

    #[async_trait]
    impl AccountRepository for MockAccountRepo {
        async fn find_by_id(&self, id: i64, shard_id: i32) -> SynapseResult<Option<Account>> {
            Ok(self
                .accounts
                .lock()
                .unwrap()
                .iter()
                .find(|a| a.id == id && a.shard_id == shard_id)
                .cloned())
        }

        async fn find_by_username(
            &self,
            username: &str,
            shard_id: i32,
        ) -> SynapseResult<Option<Account>> {
            Ok(self
                .accounts
                .lock()
                .unwrap()
                .iter()
                .find(|a| a.username == username && a.shard_id == shard_id)
                .cloned())
        }

        async fn find_by_email(
            &self,
            email: &str,
            shard_id: i32,
        ) -> SynapseResult<Option<Account>> {
            Ok(self
                .accounts
                .lock()
                .unwrap()
                .iter()
                .find(|a| a.email == email && a.shard_id == shard_id)
                .cloned())
        }

        async fn find_by_username_or_email(
            &self,
            identifier: &str,
            shard_id: i32,
        ) -> SynapseResult<Option<Account>> {
            Ok(self
                .accounts
                .lock()
                .unwrap()
                .iter()
                .find(|a| {
                    a.shard_id == shard_id
                        && (a.username == identifier || a.email.eq_ignore_ascii_case(identifier))
                })
                .cloned())
        }

        async fn create(
            &self,
            username: &str,
            email: &str,
            password: &str,
            shard_id: i32,
        ) -> SynapseResult<Account> {
            let mut guard = self.accounts.lock().unwrap();
            if guard
                .iter()
                .any(|a| a.username == username || a.email == email)
            {
                return Err(SynapseError::Database("Duplicate account".to_string()));
            }
            let id = (guard.len() as i64) + 1;
            let account = Account {
                id,
                username: username.to_string(),
                email: email.to_string(),
                password_hash: password.to_string(),
                is_banned: false,
                ban_reason: None,
                role: "player".to_string(),
                shard_id,
                created_at: None,
                last_login_at: None,
            };
            guard.push(account.clone());
            Ok(account)
        }

        async fn verify_password(&self, account: &Account, password: &str) -> SynapseResult<bool> {
            Ok(account.password_hash == password)
        }

        async fn update_last_login(&self, _id: i64, _shard_id: i32) -> SynapseResult<()> {
            Ok(())
        }

        async fn log_login_attempt(
            &self,
            _account_id: i64,
            _ip: &str,
            _user_agent: Option<&str>,
            _status: &str,
        ) -> SynapseResult<()> {
            Ok(())
        }
    }

    #[derive(Default)]
    struct MockCharacterRepo {
        characters: Mutex<Vec<Character>>,
    }

    #[async_trait]
    impl CharacterRepository for MockCharacterRepo {
        async fn find_by_id(&self, id: i64, shard_id: i32) -> SynapseResult<Option<Character>> {
            Ok(self
                .characters
                .lock()
                .unwrap()
                .iter()
                .find(|c| c.id == id && c.shard_id == shard_id)
                .cloned())
        }

        async fn find_by_account(
            &self,
            account_id: i64,
            shard_id: i32,
        ) -> SynapseResult<Vec<Character>> {
            Ok(self
                .characters
                .lock()
                .unwrap()
                .iter()
                .filter(|c| c.account_id == account_id && c.shard_id == shard_id)
                .cloned()
                .collect())
        }

        async fn create(
            &self,
            account_id: i64,
            display_name: &str,
            shard_id: i32,
        ) -> SynapseResult<Character> {
            let mut guard = self.characters.lock().unwrap();
            let id = (guard.len() as i64) + 100;
            let character = Character {
                id,
                account_id,
                shard_id,
                display_name: display_name.to_string(),
                chunk_x: 0,
                chunk_y: 0,
                pos_x: 12.5,
                pos_y: -8.0,
                appearance: serde_json::json!({ "body": "default" }),
                design_code: "00001200000".to_string(),
                last_saved_at: None,
            };
            guard.push(character.clone());
            Ok(character)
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
            character_id: i64,
            account_id: i64,
            shard_id: i32,
            appearance: &serde_json::Value,
            design_code: Option<&str>,
        ) -> SynapseResult<Option<Character>> {
            let mut guard = self.characters.lock().unwrap();
            if let Some(ch) = guard
                .iter_mut()
                .find(|c| c.id == character_id && c.account_id == account_id && c.shard_id == shard_id)
            {
                ch.appearance = appearance.clone();
                if let Some(code) = design_code {
                    ch.design_code = code.to_string();
                }
                return Ok(Some(ch.clone()));
            }
            Ok(None)
        }
    }

    #[derive(Default)]
    struct MockPrefabRepo;

    #[async_trait]
    impl PrefabRepository for MockPrefabRepo {
        async fn create(
            &self,
            _account_id: i64,
            _shard_id: i32,
            _name: &str,
            _width: i32,
            _height: i32,
            _anchor_x: i16,
            _anchor_y: i16,
            _anchor_z: i16,
            _payload: Vec<u8>,
        ) -> SynapseResult<PrefabRecord> {
            unreachable!()
        }

        async fn list_by_account(
            &self,
            _account_id: i64,
            _shard_id: i32,
        ) -> SynapseResult<Vec<PrefabRecord>> {
            Ok(vec![])
        }

        async fn find_by_id(
            &self,
            _id: i64,
            _account_id: i64,
            _shard_id: i32,
        ) -> SynapseResult<Option<PrefabRecord>> {
            Ok(None)
        }

        async fn delete(&self, _id: i64, _account_id: i64, _shard_id: i32) -> SynapseResult<bool> {
            Ok(false)
        }
    }

    #[derive(Default)]
    struct MockCache {
        blacklisted: Mutex<HashSet<String>>,
        rate_limits: Mutex<HashMap<String, i64>>,
    }

    #[async_trait]
    impl GatewayCache for MockCache {
        async fn check_and_increment_rate_limit(
            &self,
            ip: &str,
            max_attempts: i64,
            _ttl_secs: u64,
        ) -> SynapseResult<bool> {
            let mut guard = self.rate_limits.lock().unwrap();
            let count = guard.entry(ip.to_string()).or_insert(0);
            *count += 1;
            Ok(*count <= max_attempts)
        }

        async fn is_token_blacklisted(&self, token: &str) -> SynapseResult<bool> {
            Ok(self.blacklisted.lock().unwrap().contains(token))
        }

        async fn blacklist_token(&self, token: &str, _ttl_secs: u64) -> SynapseResult<()> {
            self.blacklisted.lock().unwrap().insert(token.to_string());
            Ok(())
        }
    }

    fn test_config() -> Arc<AppConfig> {
        let cfg: AppConfig = serde_json::from_value(serde_json::json!({
            "server": {
                "environment": "development",
                "region": "us-east-1",
                "shard_id": 1
            },
            "gateway": {
                "host": "127.0.0.1",
                "port": 8080
            },
            "game_server": {
                "host": "127.0.0.1",
                "port": 8081,
                "tick_rate_hz": 60,
                "chunk_size": 1024,
                "world_seed": 1337,
                "max_voice_tracks": 16,
                "voice_hysteresis_max": 18,
                "mega_crowd_threshold": 40,
                "flush_interval_secs": 60
            },
            "telemetry": {
                "metrics_port": 9090,
                "log_level": "info",
                "json_logs": false
            },
            "database": {
                "master_url": "postgres://localhost/test",
                "replica_urls": [],
                "max_connections": 5,
                "read_after_write_window_secs": 2
            },
            "redis": {
                "primary_url": "redis://127.0.0.1:6379",
                "global_presence_url": "redis://127.0.0.1:6379",
                "presence_ttl_secs": 120,
                "session_ttl_secs": 300,
                "blacklist_ttl_secs": 3600,
                "login_rate_limit_secs": 900
            },
            "livekit": {
                "host": "http://localhost:7880",
                "api_key": "key",
                "api_secret": "secret"
            },
            "auth": {
                "jwt_secret": "test_super_secret_key_for_gateway_tests",
                "jwt_expiration_hours": 24,
                "boarding_pass_expiration_seconds": 60
            }
        }))
        .expect("valid test AppConfig");
        Arc::new(cfg)
    }

    fn test_state() -> (AppState, Arc<MockAccountRepo>, Arc<MockCharacterRepo>, Arc<MockCache>) {
        let account_repo = Arc::new(MockAccountRepo::default());
        let character_repo = Arc::new(MockCharacterRepo::default());
        let cache = Arc::new(MockCache::default());
        let state = AppState {
            config: test_config(),
            account_repo: account_repo.clone(),
            character_repo: character_repo.clone(),
            prefab_repo: Arc::new(MockPrefabRepo),
            cache: cache.clone(),
        };
        (state, account_repo, character_repo, cache)
    }

    async fn read_json(resp: axum::response::Response) -> serde_json::Value {
        let bytes = axum::body::to_bytes(resp.into_body(), usize::MAX)
            .await
            .unwrap();
        serde_json::from_slice(&bytes).unwrap()
    }

    #[tokio::test]
    async fn test_register_login_refresh_and_logout_flow() {
        let (state, _, character_repo, cache) = test_state();
        let app = build_router(state.clone());

        // 1. Register returns 201 Created + LoginResponse camelCase fields
        let reg_req = Request::builder()
            .method("POST")
            .uri("/api/v1/auth/register")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::json!({
                    "username": "alice",
                    "email": "alice@example.com",
                    "password": "password123"
                })
                .to_string(),
            ))
            .unwrap();
        let reg_resp = app.clone().oneshot(reg_req).await.unwrap();
        assert_eq!(reg_resp.status(), StatusCode::CREATED);
        let reg_json = read_json(reg_resp).await;
        assert!(reg_json["accessToken"].as_str().is_some());
        assert!(reg_json["refreshToken"].as_str().is_some());
        assert_eq!(reg_json["accountId"], 1);
        assert_eq!(reg_json["username"], "alice");
        assert_eq!(reg_json["characters"].as_array().unwrap().len(), 0);

        // Seed a character for account 1
        character_repo
            .create(1, "AliceHero", 1)
            .await
            .unwrap();

        // 2. Login by email returns LoginResponse with characters
        let login_email_req = Request::builder()
            .method("POST")
            .uri("/api/v1/auth/login")
            .header(header::CONTENT_TYPE, "application/json")
            .extension(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 10001))))
            .body(Body::from(
                serde_json::json!({
                    "email": "alice@example.com",
                    "password": "password123"
                })
                .to_string(),
            ))
            .unwrap();
        let login_email_resp = app.clone().oneshot(login_email_req).await.unwrap();
        assert_eq!(login_email_resp.status(), StatusCode::OK);
        let login_json = read_json(login_email_resp).await;
        assert_eq!(login_json["username"], "alice");
        assert_eq!(login_json["characters"].as_array().unwrap().len(), 1);
        assert_eq!(login_json["characters"][0]["display_name"], "AliceHero");

        // 3. Login by username also succeeds
        let login_user_req = Request::builder()
            .method("POST")
            .uri("/api/v1/auth/login")
            .header(header::CONTENT_TYPE, "application/json")
            .extension(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 10002))))
            .body(Body::from(
                serde_json::json!({
                    "username": "alice",
                    "password": "password123"
                })
                .to_string(),
            ))
            .unwrap();
        let login_user_resp = app.clone().oneshot(login_user_req).await.unwrap();
        assert_eq!(login_user_resp.status(), StatusCode::OK);
        let refresh_token = read_json(login_user_resp).await["refreshToken"]
            .as_str()
            .unwrap()
            .to_string();

        // 4. Refresh mints fresh accessToken
        let refresh_req = Request::builder()
            .method("POST")
            .uri("/api/v1/auth/refresh")
            .header(header::AUTHORIZATION, format!("Bearer {}", refresh_token))
            .body(Body::empty())
            .unwrap();
        let refresh_resp = app.clone().oneshot(refresh_req).await.unwrap();
        assert_eq!(refresh_resp.status(), StatusCode::OK);
        let refresh_json = read_json(refresh_resp).await;
        let fresh_access = refresh_json["accessToken"].as_str().unwrap();
        let claims = verify_jwt(fresh_access, &state.config.auth.jwt_secret).unwrap();
        assert_eq!(claims.account_id, 1);

        // 5. Logout blacklists token and subsequent refresh with that token is rejected
        let logout_req = Request::builder()
            .method("POST")
            .uri("/api/v1/auth/logout")
            .header(header::AUTHORIZATION, format!("Bearer {}", refresh_token))
            .body(Body::empty())
            .unwrap();
        let logout_resp = app.clone().oneshot(logout_req).await.unwrap();
        assert_eq!(logout_resp.status(), StatusCode::OK);
        assert!(cache.is_token_blacklisted(&refresh_token).await.unwrap());

        let rejected_refresh_req = Request::builder()
            .method("POST")
            .uri("/api/v1/auth/refresh")
            .header(header::AUTHORIZATION, format!("Bearer {}", refresh_token))
            .body(Body::empty())
            .unwrap();
        let rejected_resp = app.oneshot(rejected_refresh_req).await.unwrap();
        assert_eq!(rejected_resp.status(), StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn test_characters_and_world_join_handlers() {
        let (state, account_repo, _, _) = test_state();
        account_repo
            .create("bob", "bob@example.com", "pw", 1)
            .await
            .unwrap();
        let token = synapse_common::create_jwt(
            1,
            "player",
            1,
            &state.config.auth.jwt_secret,
            24,
        )
        .unwrap();
        let app = build_router(state.clone());

        // 1. Create character accepts `name` alias and returns { character: ... }
        let create_req = Request::builder()
            .method("POST")
            .uri("/api/v1/characters")
            .header(header::AUTHORIZATION, format!("Bearer {}", token))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::json!({ "name": "BobRanger" }).to_string(),
            ))
            .unwrap();
        let create_resp = app.clone().oneshot(create_req).await.unwrap();
        assert_eq!(create_resp.status(), StatusCode::CREATED);
        let create_json = read_json(create_resp).await;
        let char_id = create_json["character"]["character_id"].as_i64().unwrap();
        assert_eq!(create_json["character"]["display_name"], "BobRanger");

        // 2. List characters returns { characters: [...] }
        let list_req = Request::builder()
            .method("GET")
            .uri("/api/v1/characters")
            .header(header::AUTHORIZATION, format!("Bearer {}", token))
            .body(Body::empty())
            .unwrap();
        let list_resp = app.clone().oneshot(list_req).await.unwrap();
        assert_eq!(list_resp.status(), StatusCode::OK);
        let list_json = read_json(list_resp).await;
        assert_eq!(list_json["characters"].as_array().unwrap().len(), 1);
        assert_eq!(list_json["characters"][0]["character_id"], char_id);

        // 3. World join returns ws_url + valid boarding pass ticket
        let join_req = Request::builder()
            .method("POST")
            .uri("/api/v1/world/join")
            .header(header::AUTHORIZATION, format!("Bearer {}", token))
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                serde_json::json!({
                    "character_id": char_id,
                    "target_region": "us-east-1"
                })
                .to_string(),
            ))
            .unwrap();
        let join_resp = app.oneshot(join_req).await.unwrap();
        assert_eq!(join_resp.status(), StatusCode::OK);
        let join_json = read_json(join_resp).await;
        let ws_url = join_json["ws_url"].as_str().unwrap();
        assert!(ws_url.starts_with("ws://") || ws_url.starts_with("wss://"));
        let ticket = join_json["ticket"].as_str().unwrap();
        let pass = verify_boarding_pass(ticket, &state.config.auth.jwt_secret).unwrap();
        assert_eq!(pass.character_id, char_id);
        assert_eq!(pass.account_id, 1);
    }
}
