use crate::models::WorldPrefabRecord;
use crate::repositories::prefab::validate_prefab_name;
use crate::router::{DbRouter, QueryIntent, ReadConsistency};
use std::sync::Arc;
use synapse_common::{Result, SynapseError};
use uuid::Uuid;

#[async_trait::async_trait]
pub trait WorldPrefabRepository: Send + Sync {
    #[allow(clippy::too_many_arguments)]
    async fn place_prefab(
        &self,
        id: Uuid,
        prefab_id: Option<i64>,
        account_id: i64,
        shard_id: i32,
        name: &str,
        chunk_x: i32,
        chunk_y: i32,
        world_x: f32,
        world_y: f32,
        anchor_z: i16,
        payload: Vec<u8>,
    ) -> Result<WorldPrefabRecord>;

    async fn list_in_chunks(
        &self,
        shard_id: i32,
        chunks: &[(i32, i32)],
    ) -> Result<Vec<WorldPrefabRecord>>;

    async fn remove_prefab(
        &self,
        id: Uuid,
        account_id: i64,
        shard_id: i32,
    ) -> Result<bool>;
}

pub struct PgWorldPrefabRepository {
    router: Arc<DbRouter>,
}

impl PgWorldPrefabRepository {
    pub fn new(router: Arc<DbRouter>) -> Self {
        Self { router }
    }
}

#[async_trait::async_trait]
impl WorldPrefabRepository for PgWorldPrefabRepository {
    async fn place_prefab(
        &self,
        id: Uuid,
        prefab_id: Option<i64>,
        account_id: i64,
        shard_id: i32,
        name: &str,
        chunk_x: i32,
        chunk_y: i32,
        world_x: f32,
        world_y: f32,
        anchor_z: i16,
        payload: Vec<u8>,
    ) -> Result<WorldPrefabRecord> {
        let valid_name = validate_prefab_name(name)?;
        let pool = self
            .router
            .resolve_pool(QueryIntent::Write, Some(account_id))
            .await?;

        let record = sqlx::query_as::<_, WorldPrefabRecord>(
            r#"
            INSERT INTO world_prefabs (
                id, prefab_id, account_id, shard_id, name,
                chunk_x, chunk_y, world_x, world_y, anchor_z, payload, created_at
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
            RETURNING id, prefab_id, account_id, shard_id, name,
                      chunk_x, chunk_y, world_x, world_y, anchor_z, payload, created_at
            "#,
        )
        .bind(id)
        .bind(prefab_id)
        .bind(account_id)
        .bind(shard_id)
        .bind(valid_name)
        .bind(chunk_x)
        .bind(chunk_y)
        .bind(world_x)
        .bind(world_y)
        .bind(anchor_z)
        .bind(payload)
        .fetch_one(pool)
        .await
        .map_err(|e| SynapseError::Database(e.to_string()))?;

        self.router.complete_write(account_id).await;
        Ok(record)
    }

    async fn list_in_chunks(
        &self,
        shard_id: i32,
        chunks: &[(i32, i32)],
    ) -> Result<Vec<WorldPrefabRecord>> {
        if chunks.is_empty() {
            return Ok(Vec::new());
        }

        let pool = self
            .router
            .resolve_pool(QueryIntent::Read(ReadConsistency::Session), None)
            .await?;

        let chunk_xs: Vec<i32> = chunks.iter().map(|(cx, _)| *cx).collect();
        let chunk_ys: Vec<i32> = chunks.iter().map(|(_, cy)| *cy).collect();

        let records = sqlx::query_as::<_, WorldPrefabRecord>(
            r#"
            SELECT id, prefab_id, account_id, shard_id, name,
                   chunk_x, chunk_y, world_x, world_y, anchor_z, payload, created_at
            FROM world_prefabs
            WHERE shard_id = $1
              AND (chunk_x, chunk_y) IN (SELECT * FROM UNNEST($2::int4[], $3::int4[]))
            ORDER BY created_at ASC, id ASC
            "#,
        )
        .bind(shard_id)
        .bind(chunk_xs)
        .bind(chunk_ys)
        .fetch_all(pool)
        .await
        .map_err(|e| SynapseError::Database(e.to_string()))?;

        Ok(records)
    }

    async fn remove_prefab(
        &self,
        id: Uuid,
        account_id: i64,
        shard_id: i32,
    ) -> Result<bool> {
        let pool = self
            .router
            .resolve_pool(QueryIntent::Write, Some(account_id))
            .await?;

        let result = sqlx::query(
            r#"
            DELETE FROM world_prefabs
            WHERE id = $1 AND account_id = $2 AND shard_id = $3
            "#,
        )
        .bind(id)
        .bind(account_id)
        .bind(shard_id)
        .execute(pool)
        .await
        .map_err(|e| SynapseError::Database(e.to_string()))?;

        self.router.complete_write(account_id).await;
        Ok(result.rows_affected() > 0)
    }
}
