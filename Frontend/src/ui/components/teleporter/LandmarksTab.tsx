import React, { useMemo } from 'react';
import {
  findNearestForest,
  findNearestVillage,
  findNearestWater,
  type LandmarkResult,
} from '../../../engine/procedural/landmarkFinder.ts';
import { WorldNoise } from '../../../engine/procedural/worldNoise.ts';
import { useGameStore } from '../../../store/gameStore.ts';
import {
  PIXEL_BTN_SMALL_PRIMARY,
  PIXEL_PANEL,
} from '../home/HomeModals.tsx';
import { ForestIcon, LandmarkIcon, TeleportIcon, WaterIcon } from './icons.tsx';

export interface LandmarksTabProps {
  worldNoise: WorldNoise;
  onTeleport: (worldX: number, worldY: number, label?: string) => void;
}

export const LandmarksTab: React.FC<LandmarksTabProps> = ({ worldNoise, onTeleport }) => {
  const currentTileCoords = useGameStore((state) => state.tileCoords);

  const landmarks = useMemo(() => {
    const originX = currentTileCoords.x;
    const originY = currentTileCoords.y;

    const village = findNearestVillage(worldNoise, originX, originY);
    const forest = findNearestForest(worldNoise, originX, originY);
    const water = findNearestWater(worldNoise, originX, originY);

    let forestZoneLabel = 'Woods';
    let forestCanopyLabel = 'Canopy Cover';
    if (forest) {
      const fInfo = worldNoise.getForestAt(forest.tileX, forest.tileY);
      forestZoneLabel =
        fInfo.zone === 'core'
          ? 'Core Old-Growth'
          : fInfo.zone === 'clearing'
            ? 'Sunlit Clearing'
            : fInfo.zone === 'edge'
              ? 'Forest Fringe'
              : 'Interior Woods';
      forestCanopyLabel = fInfo.isCanopy ? 'Dense Canopy' : 'Open Glade';
    }

    return {
      village,
      forest,
      water,
      forestZoneLabel,
      forestCanopyLabel,
    };
  }, [worldNoise, currentTileCoords.x, currentTileCoords.y]);

  const renderCard = (
    title: string,
    subtitle: string,
    categoryBadge: string,
    icon: React.ReactNode,
    landmark: LandmarkResult | null,
    extraInfo?: string
  ) => {
    if (!landmark) {
      return (
        <div className={`${PIXEL_PANEL} bg-[var(--ui-fg)]/5 p-3 text-xs text-[var(--ui-fg)]/60`}>
          No {title.toLowerCase()} found within search radius.
        </div>
      );
    }

    const distTiles = Math.round(landmark.distance);
    const distanceString =
      distTiles === 0 ? 'Current Location' : `${distTiles} tiles away`;

    return (
      <div className={`${PIXEL_PANEL} flex flex-col gap-3 bg-[var(--ui-fg)]/5 p-3.5`}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center border-2 border-[var(--ui-accent)] bg-[var(--ui-accent)]/15 text-[var(--ui-accent)]">
              {icon}
            </div>
            <div className="min-w-0">
              <div className="truncate font-['Press_Start_2P',ui-monospace,monospace] text-[10px] leading-snug text-[var(--ui-fg)]">
                {title}
              </div>
              <div className="mt-1 truncate text-xs text-[var(--ui-fg)]/70">
                {subtitle}
              </div>
            </div>
          </div>

          <span className="shrink-0 whitespace-nowrap border border-[var(--ui-accent)]/50 bg-[var(--ui-accent)]/15 px-2 py-0.5 text-[11px] font-medium text-[var(--ui-accent)]">
            {categoryBadge}
          </span>
        </div>

        {/* Distance & Coordinates Bar */}
        <div className="flex items-center justify-between border-2 border-[var(--ui-fg)]/20 bg-[var(--ui-bg)] px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-[var(--ui-fg)]/55">Coords:</span>
            <span className="font-mono font-semibold tabular-nums text-[var(--ui-fg)]">
              ({landmark.tileX}, {landmark.tileY})
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[var(--ui-fg)]/55">Distance:</span>
            <span className="font-mono font-semibold tabular-nums text-[var(--ui-accent)]">
              {distanceString}
            </span>
          </div>
        </div>

        {extraInfo && (
          <div className="text-xs leading-relaxed text-[var(--ui-fg)]/65">
            {extraInfo}
          </div>
        )}

        {/* 1-Click Teleport Action Button */}
        <button
          type="button"
          onClick={() => onTeleport(landmark.worldX, landmark.worldY, landmark.name)}
          className={`${PIXEL_BTN_SMALL_PRIMARY} h-9 w-full justify-center`}
        >
          <TeleportIcon size={14} />
          <span>Teleport to {title}</span>
        </button>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      {renderCard(
        landmarks.village?.name ?? 'Nearest Village Plaza',
        landmarks.village ? `Procedural Settlement: ${landmarks.village.villageName}` : 'Civilian Town Center',
        'Town Plaza',
        <LandmarkIcon size={18} />,
        landmarks.village,
        'Town plaza features cobblestone square, town well, street grid, and surrounding cottages.'
      )}

      {renderCard(
        'Nearest Forest Grove',
        `${landmarks.forestZoneLabel} · ${landmarks.forestCanopyLabel}`,
        'Forestry',
        <ForestIcon size={18} />,
        landmarks.forest,
        'Old-growth timber canopy, sunlit clearings, and ecological tree clusters with natural clearance.'
      )}

      {renderCard(
        'Nearest Water & Shoreline',
        'Natural Basin & Lake Shore',
        'Aquatic',
        <WaterIcon size={18} />,
        landmarks.water,
        'Freshwater basin. Safe landing auto-relocates arrival to adjacent walkable shore.'
      )}
    </div>
  );
};
