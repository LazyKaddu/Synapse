-- ==============================================================================
-- Migration: 0006_character_appearance
-- Description: Persist customizable character appearance (bodyType, wearables, colors)
-- ==============================================================================

ALTER TABLE characters
    ADD COLUMN IF NOT EXISTS appearance JSONB NOT NULL DEFAULT '{}'::jsonb;

