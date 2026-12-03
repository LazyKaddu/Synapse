use async_trait::async_trait;
use std::sync::Arc;
use synapse_common::{AppConfig, Result};
use synapse_storage::{
    AccountRepository, CharacterRepository, PrefabRepository, RedisStateCache,
};

#[async_trait]
pub trait GatewayCache: Send + Sync {
    async fn check_and_increment_rate_limit(
        &self,
        ip: &str,
        max_attempts: i64,
        ttl_secs: u64,
    ) -> Result<bool>;
    async fn is_token_blacklisted(&self, token: &str) -> Result<bool>;
    async fn blacklist_token(&self, token: &str, ttl_secs: u64) -> Result<()>;
}

#[async_trait]
impl GatewayCache for RedisStateCache {
    async fn check_and_increment_rate_limit(
        &self,
        ip: &str,
        max_attempts: i64,
        ttl_secs: u64,
    ) -> Result<bool> {
        RedisStateCache::check_and_increment_rate_limit(self, ip, max_attempts, ttl_secs).await
    }

    async fn is_token_blacklisted(&self, token: &str) -> Result<bool> {
        RedisStateCache::is_token_blacklisted(self, token).await
    }

    async fn blacklist_token(&self, token: &str, ttl_secs: u64) -> Result<()> {
        RedisStateCache::blacklist_token(self, token, ttl_secs).await
    }
}

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<AppConfig>,
    pub account_repo: Arc<dyn AccountRepository>,
    pub character_repo: Arc<dyn CharacterRepository>,
    pub prefab_repo: Arc<dyn PrefabRepository>,
    pub cache: Arc<dyn GatewayCache>,
}
