/**
 * Pure Stacked Object Extractor for Y-sorted & roof-over-player world rendering.
 * Maps procedural village structures, props, trees, bushes, and ground tufts
 * onto 'below' and 'above' sprite descriptors from the unified Synapse atlases.
 */

import { hash2D } from '../procedural/noise.ts';
import type { BuildingModelId } from '../procedural/villageGen.ts';
import type { WorldNoise } from '../procedural/worldNoise.ts';
import type { TileBounds } from './looseCulling.ts';

export type StackedLayer = 'below' | 'above';
export type StackedSheet = 'plants' | 'structures' | 'props';

export interface StackedSpriteDescriptor {
  key: string;
  layer: StackedLayer;
  sheet: StackedSheet;
  col: number;
  row: number;
  worldX: number;
  worldY: number;
  zIndex: number;
}

interface HouseAtlasSpec {
  readonly baseCol: number;
  readonly baseRow: number;
  readonly width: number;
  readonly height: number;
  readonly roofRows: number;
}

const HOUSE_ATLAS_SPECS: Readonly<Record<BuildingModelId, HouseAtlasSpec>> = {
  manor_grand: { baseCol: 0, baseRow: 0, width: 8, height: 6, roofRows: 3 },
  cottage_red: { baseCol: 8, baseRow: 0, width: 6, height: 4, roofRows: 2 },
  cottage_blue: { baseCol: 0, baseRow: 6, width: 6, height: 4, roofRows: 2 },
  outpost_small: { baseCol: 6, baseRow: 6, width: 4, height: 4, roofRows: 2 },
  watchtower: { baseCol: 10, baseRow: 6, width: 4, height: 5, roofRows: 2 },
};

const PROP_ATLAS_COLS: Readonly<Record<string, number>> = {
  crate: 0,
  crate_stack: 0,
  barrel: 2,
  bench: 4,
  lantern: 6,
  fence: 8,
  notice_board: 12,
};

function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

/**
 * Collects all stacked foreground/overhead sprite descriptors within buffered tile bounds.
 */
export function collectStackedObjectsInBounds(
  worldNoise: WorldNoise,
  bounds: TileBounds,
  tileSize: number
): StackedSpriteDescriptor[] {
  const descriptors: StackedSpriteDescriptor[] = [];

  for (let ty = bounds.minBufY; ty <= bounds.maxBufY; ty++) {
    for (let tx = bounds.minBufX; tx <= bounds.maxBufX; tx++) {
      const village = worldNoise.getVillageAt(tx, ty);

      // 1. Village Houses & Props
      if (village && village.isInside && village.tileInfo) {
        const info = village.tileInfo;

        if (info.house) {
          const spec = HOUSE_ATLAS_SPECS[info.house.model.id];
          const localX = tx - info.house.x;
          const localY = ty - info.house.y;
          const atlasX = clamp(localX, 0, spec.width - 1);
          const atlasY = clamp(localY, 0, spec.height - 1);
          const worldX = tx * tileSize;
          const worldY = ty * tileSize;

          descriptors.push({
            key: `house:${tx},${ty}`,
            layer: localY < spec.roofRows ? 'above' : 'below',
            sheet: 'structures',
            col: spec.baseCol + atlasX,
            row: spec.baseRow + atlasY,
            worldX,
            worldY,
            zIndex: Math.floor(worldY),
          });
          continue;
        }

        if (info.prop) {
          const propType = info.prop.type;
          if (propType === 'well') {
            // 2x2 Plaza Fountain (col 0..1, row 10..11) or Town Well (col 2..3, row 10..11), centered on (tx, ty)
            const baseCol = village.cellId % 2 === 0 ? 0 : 2;
            const baseRow = 10;
            for (let dy = 0; dy < 2; dy++) {
              for (let dx = 0; dx < 2; dx++) {
                const worldX = (tx + dx - 0.5) * tileSize;
                const worldY = (ty + dy - 0.5) * tileSize;
                descriptors.push({
                  key: `well:${tx},${ty}:${dx},${dy}`,
                  layer: 'below',
                  sheet: 'structures',
                  col: baseCol + dx,
                  row: baseRow + dy,
                  worldX,
                  worldY,
                  zIndex: Math.floor(worldY),
                });
              }
            }
          } else {
            const propCol = PROP_ATLAS_COLS[propType] ?? 0;
            const worldX = tx * tileSize;
            const worldY = ty * tileSize;
            descriptors.push({
              key: `prop:${tx},${ty}`,
              layer: 'below',
              sheet: 'props',
              col: propCol,
              row: 0,
              worldX,
              worldY,
              zIndex: Math.floor(worldY),
            });
          }
          continue;
        }
      }

      // 2. Trees & Bushes
      const tree = worldNoise.getTreeAt(tx, ty);
      if (tree) {
        const maturity = tree.maturity ?? 'medium';

        if (maturity === 'bush') {
          const worldX = tx * tileSize;
          const worldY = ty * tileSize;
          descriptors.push({
            key: `tree:${tx},${ty}:0,0`,
            layer: 'below',
            sheet: 'plants',
            col: Math.abs(tree.variant) % 8,
            row: 4,
            worldX,
            worldY,
            zIndex: Math.floor(worldY),
          });
        } else if (maturity === 'small') {
          // 2x2 at plants (5, 0): row 1 trunk -> below, row 0 canopy -> above, horizontally centered on tx
          for (let ly = 0; ly < 2; ly++) {
            for (let lx = 0; lx < 2; lx++) {
              const worldX = (tx + lx - 0.5) * tileSize;
              const worldY = (ty + ly - 1) * tileSize;
              descriptors.push({
                key: `tree:${tx},${ty}:${lx},${ly}`,
                layer: ly === 1 ? 'below' : 'above',
                sheet: 'plants',
                col: 5 + lx,
                row: ly,
                worldX,
                worldY,
                zIndex: Math.floor(worldY),
              });
            }
          }
        } else if (maturity === 'medium') {
          // 2x3 at plants (3, 0): row 2 trunk -> below, rows 0..1 canopy -> above, horizontally centered on tx
          for (let ly = 0; ly < 3; ly++) {
            for (let lx = 0; lx < 2; lx++) {
              const worldX = (tx + lx - 0.5) * tileSize;
              const worldY = (ty + ly - 2) * tileSize;
              descriptors.push({
                key: `tree:${tx},${ty}:${lx},${ly}`,
                layer: ly === 2 ? 'below' : 'above',
                sheet: 'plants',
                col: 3 + lx,
                row: ly,
                worldX,
                worldY,
                zIndex: Math.floor(worldY),
              });
            }
          }
        } else {
          // 'large': 3x4 at plants (0, 0): row 3 trunk -> below, rows 0..2 canopy -> above
          for (let ly = 0; ly < 4; ly++) {
            for (let lx = 0; lx < 3; lx++) {
              const worldX = (tx + lx - 1) * tileSize;
              const worldY = (ty + ly - 3) * tileSize;
              descriptors.push({
                key: `tree:${tx},${ty}:${lx},${ly}`,
                layer: ly === 3 ? 'below' : 'above',
                sheet: 'plants',
                col: lx,
                row: ly,
                worldX,
                worldY,
                zIndex: Math.floor(worldY),
              });
            }
          }
        }
        continue;
      }

      // 3. Subtle Grass / Flower Tufts on non-water, non-village, non-tree meadow/forest tiles
      if (!worldNoise.isWaterAt(tx, ty) && !(village && village.isInside)) {
        const biome = worldNoise.getBiomeAt(tx, ty);
        if (biome === 'meadow_plains' || biome === 'forest') {
          const tuftChance = hash2D(tx, ty, worldNoise.seed + 777);
          if (tuftChance < 0.14) {
            const tuftCol = Math.floor(hash2D(tx, ty, worldNoise.seed + 778) * 16) % 16;
            const worldX = tx * tileSize;
            const worldY = ty * tileSize;
            descriptors.push({
              key: `tuft:${tx},${ty}`,
              layer: 'below',
              sheet: 'plants',
              col: tuftCol,
              row: 6,
              worldX,
              worldY,
              zIndex: Math.floor(worldY),
            });
          }
        }
      }
    }
  }

  return descriptors;
}
