-- ==============================================================================
-- Migration: 0007_init_world_prefabs
-- Description: In-world placed prefab instances indexed by shard and chunk
-- ==============================================================================

CREATE TABLE IF NOT EXISTS world_prefabs (
    id UUID PRIMARY KEY,
    prefab_id BIGINT REFERENCES prefabs(id) ON DELETE SET NULL,
    account_id BIGINT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    shard_id INT NOT NULL,
    name VARCHAR(100) NOT NULL,
    chunk_x INT NOT NULL,
    chunk_y INT NOT NULL,
    world_x REAL NOT NULL,
    world_y REAL NOT NULL,
    anchor_z SMALLINT NOT NULL DEFAULT 0,
    payload BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_world_prefabs_shard_chunk
    ON world_prefabs (shard_id, chunk_x, chunk_y);
