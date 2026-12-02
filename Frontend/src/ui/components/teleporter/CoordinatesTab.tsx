import React, { useMemo, useState } from 'react';
import { RENDER_TILE_SIZE, tileToWorld } from '../../../engine/procedural/landmarkFinder.ts';
import { getNoiseVisualTile, WorldNoise } from '../../../engine/procedural/worldNoise.ts';
import { CollisionEngine } from '../../../engine/collision/collision.ts';
import { useGameStore } from '../../../store/gameStore.ts';
import {
  PIXEL_BTN_SMALL,
  PIXEL_BTN_SMALL_PRIMARY,
  PIXEL_PANEL,
} from '../home/HomeModals.tsx';
import { CompassIcon, TeleportIcon } from './icons.tsx';

export interface CoordinatesTabProps {
  worldNoise: WorldNoise;
  onTeleport: (worldX: number, worldY: number, label?: string) => void;
}

export const CoordinatesTab: React.FC<CoordinatesTabProps> = ({ worldNoise, onTeleport }) => {
  const currentTileCoords = useGameStore((state) => state.tileCoords);

  const [inputTx, setInputTx] = useState<string>(String(currentTileCoords.x));
  const [inputTy, setInputTy] = useState<string>(String(currentTileCoords.y));

  const parsedTx = Number.parseInt(inputTx, 10);
  const parsedTy = Number.parseInt(inputTy, 10);
  const isValidCoord = !Number.isNaN(parsedTx) && !Number.isNaN(parsedTy);

  const tx = isValidCoord ? parsedTx : 0;
  const ty = isValidCoord ? parsedTy : 0;

  const originWorld = tileToWorld(tx, ty, RENDER_TILE_SIZE, false);
  const centerWorld = tileToWorld(tx, ty, RENDER_TILE_SIZE, true);

  const terrainPreview = useMemo(() => {
    if (!isValidCoord) return null;

    const visual = getNoiseVisualTile(worldNoise, tx, ty);
    const biome = worldNoise.getBiomeAt(tx, ty);
    const isWater = worldNoise.isWaterAt(tx, ty);
    const tree = worldNoise.getTreeAt(tx, ty);
    const village = worldNoise.getVillageAt(tx, ty);
    const forest = worldNoise.getForestAt(tx, ty);

    const collisionEngine = new CollisionEngine(worldNoise, RENDER_TILE_SIZE);
    const playerHalfSize = 14;
    const hit = collisionEngine.checkCollision({
      minX: centerWorld.worldX - playerHalfSize,
      minY: centerWorld.worldY - playerHalfSize,
      maxX: centerWorld.worldX + playerHalfSize,
      maxY: centerWorld.worldY + playerHalfSize,
    });

    let statusType: 'walkable' | 'water' | 'obstacle' = 'walkable';
    let statusLabel = 'Walkable Terrain';

    if (hit) {
      if (hit.type === 'water' || isWater) {
        statusType = 'water';
        statusLabel = 'Water Basin';
      } else {
        statusType = 'obstacle';
        statusLabel = hit.label ? `Obstacle (${hit.label})` : 'Solid Obstacle';
      }
    }

    return {
      visual,
      biome,
      isWater,
      tree,
      village,
      forest,
      hit,
      statusType,
      statusLabel,
    };
  }, [worldNoise, tx, ty, isValidCoord, centerWorld.worldX, centerWorld.worldY]);

  const handleFillOrigin = (): void => {
    setInputTx('0');
    setInputTy('0');
  };

  const handleFillCurrent = (): void => {
    setInputTx(String(currentTileCoords.x));
    setInputTy(String(currentTileCoords.y));
  };

  const handleExecuteTeleport = (): void => {
    if (!isValidCoord) return;
    onTeleport(centerWorld.worldX, centerWorld.worldY, `Tile (${tx}, ${ty})`);
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Coordinate Input Controls */}
      <div className={`${PIXEL_PANEL} bg-[var(--ui-fg)]/5 p-3.5`}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-['Press_Start_2P',ui-monospace,monospace] text-[10px] text-[var(--ui-fg)]">
            <CompassIcon size={14} className="text-[var(--ui-accent)]" />
            <span>Target Coordinates</span>
          </span>

          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={handleFillOrigin}
              title="Set coordinates to world center (0, 0)"
              className={`${PIXEL_BTN_SMALL} h-7 px-2 text-[11px]`}
            >
              Origin (0, 0)
            </button>
            <button
              type="button"
              onClick={handleFillCurrent}
              title={`Fill current player tile (${currentTileCoords.x}, ${currentTileCoords.y})`}
              className={`${PIXEL_BTN_SMALL} h-7 border-[var(--ui-accent)]/60 px-2 text-[11px] text-[var(--ui-accent)]`}
            >
              Current Tile
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="teleport-input-tile-x"
              className="mb-1.5 block text-xs font-medium text-[var(--ui-fg)]/75"
            >
              Tile X Coordinate
            </label>
            <input
              id="teleport-input-tile-x"
              type="number"
              value={inputTx}
              onChange={(e) => setInputTx(e.target.value)}
              placeholder="0"
              className="h-9 w-full border-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] px-2.5 font-mono text-sm tabular-nums text-[var(--ui-fg)] outline-none focus:border-[var(--ui-accent)]"
            />
          </div>

          <div>
            <label
              htmlFor="teleport-input-tile-y"
              className="mb-1.5 block text-xs font-medium text-[var(--ui-fg)]/75"
            >
              Tile Y Coordinate
            </label>
            <input
              id="teleport-input-tile-y"
              type="number"
              value={inputTy}
              onChange={(e) => setInputTy(e.target.value)}
              placeholder="0"
              className="h-9 w-full border-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] px-2.5 font-mono text-sm tabular-nums text-[var(--ui-fg)] outline-none focus:border-[var(--ui-accent)]"
            />
          </div>
        </div>
      </div>

      {/* Live Conversion Display to World Pixels */}
      <div className="grid grid-cols-2 gap-3">
        <div className={`${PIXEL_PANEL} bg-[var(--ui-fg)]/5 px-3.5 py-2.5`}>
          <div className="mb-1 text-[11px] text-[var(--ui-fg)]/60">Tile Coordinates</div>
          <div className="font-mono text-sm font-semibold tabular-nums text-[var(--ui-fg)]">
            ({tx}, {ty})
          </div>
        </div>

        <div className={`${PIXEL_PANEL} bg-[var(--ui-fg)]/5 px-3.5 py-2.5`}>
          <div className="mb-1 text-[11px] text-[var(--ui-fg)]/60">World Pixels (Tile × 64)</div>
          <div className="font-mono text-sm font-semibold tabular-nums text-[var(--ui-accent)]">
            ({originWorld.worldX}, {originWorld.worldY}) px
          </div>
        </div>
      </div>

      {/* Live Biome & Terrain Preview */}
      {terrainPreview && (
        <div className={`${PIXEL_PANEL} bg-[var(--ui-fg)]/5 p-3.5`}>
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="font-['Press_Start_2P',ui-monospace,monospace] text-[10px] text-[var(--ui-fg)]">
              Terrain Preview
            </span>

            <span
              className={`inline-flex items-center gap-1.5 border px-2 py-0.5 text-xs font-medium ${
                terrainPreview.statusType === 'walkable'
                  ? 'border-[var(--ui-accent)]/60 bg-[var(--ui-accent)]/15 text-[var(--ui-accent)]'
                  : 'border-[var(--ui-fg)]/30 bg-[var(--ui-bg)] text-[var(--ui-fg)]'
              }`}
            >
              <span
                className={`h-2 w-2 ${
                  terrainPreview.statusType === 'walkable'
                    ? 'bg-[var(--ui-accent)]'
                    : 'bg-[var(--ui-fg)]/60'
                }`}
              />
              {terrainPreview.statusLabel}
            </span>
          </div>

          <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs tabular-nums">
            <span className="text-[var(--ui-fg)]/60">Biome Class:</span>
            <span className="flex items-center gap-2 font-medium text-[var(--ui-fg)]">
              <span
                className="inline-block h-2.5 w-2.5 border border-[var(--ui-fg)]/40"
                style={{ backgroundColor: terrainPreview.visual.hexColor }}
              />
              {terrainPreview.visual.label} ({terrainPreview.biome.replace('_', ' ')})
            </span>

            {terrainPreview.village && terrainPreview.village.isInside && (
              <>
                <span className="text-[var(--ui-fg)]/60">Village:</span>
                <span className="font-semibold text-[var(--ui-accent)]">
                  {terrainPreview.village.villageName ?? 'Settlement'}{' '}
                  {terrainPreview.village.isPlaza ? '· Plaza Center' : ''}
                </span>
              </>
            )}

            {terrainPreview.tree && (
              <>
                <span className="text-[var(--ui-fg)]/60">Tree Growth:</span>
                <span className="text-[var(--ui-fg)]">
                  Variant {terrainPreview.tree.variant} · {(terrainPreview.tree.maturity ?? 'mature').toUpperCase()}
                </span>
              </>
            )}

            {terrainPreview.forest.zone !== 'none' && (
              <>
                <span className="text-[var(--ui-fg)]/60">Forest Zone:</span>
                <span className="text-[var(--ui-accent)]">
                  {terrainPreview.forest.zone.toUpperCase()} (Density: {(terrainPreview.forest.density * 100).toFixed(0)}%)
                </span>
              </>
            )}
          </div>

          {terrainPreview.statusType !== 'walkable' && (
            <div className="mt-2.5 border border-[var(--ui-accent)]/50 bg-[var(--ui-accent)]/15 px-2.5 py-1.5 text-xs text-[var(--ui-accent)]">
              Safe-landing protection enabled: Teleportation will relocate landing to the nearest walkable ground.
            </div>
          )}
        </div>
      )}

      {/* Action Button */}
      <button
        type="button"
        disabled={!isValidCoord}
        onClick={handleExecuteTeleport}
        className={
          isValidCoord
            ? `${PIXEL_BTN_SMALL_PRIMARY} h-10 w-full justify-center`
            : `${PIXEL_BTN_SMALL} h-10 w-full cursor-not-allowed justify-center opacity-45`
        }
      >
        <TeleportIcon size={16} />
        <span>Teleport to Coordinates ({tx}, {ty})</span>
      </button>
    </div>
  );
};
