/**
 * Unified Synapse Atlas Loader & Pure Region-Tile Coordinate Mapping.
 * Maps procedural WorldNoise biomes, villages, water shorelines, buildings,
 * trees, and props onto the 4 unified synapse_*.png texture atlases.
 */

import { Assets, Rectangle, Texture } from 'pixi.js';
import { hash2D } from '../procedural/noise.ts';
import type { WorldNoise } from '../procedural/worldNoise.ts';

export const UNIFIED_TILE_SIZE = 32;

export const GROUND_ATLAS_COLS = 16;
export const GROUND_ATLAS_ROWS = 8;

export const PLANTS_ATLAS_COLS = 16;
export const PLANTS_ATLAS_ROWS = 16;

export const STRUCTURES_ATLAS_COLS = 16;
export const STRUCTURES_ATLAS_ROWS = 16;

export const PROPS_ATLAS_COLS = 16;
export const PROPS_ATLAS_ROWS = 8;

export const UNIFIED_ATLAS_PATHS = Object.freeze({
  ground: '/tilesets/synapse/synapse_ground.png',
  plants: '/tilesets/synapse/synapse_plants.png',
  structures: '/tilesets/synapse/synapse_structures.png',
  props: '/tilesets/synapse/synapse_props.png',
} as const);

export interface AtlasRect {
  readonly col: number;
  readonly row: number;
  readonly width: number;
  readonly height: number;
}

export interface AtlasCoord {
  readonly col: number;
  readonly row: number;
}

export interface GroundAtlasCoord extends AtlasCoord {
  readonly region: string;
}

export const BUILDING_ATLAS_RECTS: Readonly<
  Record<
    | 'manor_grand'
    | 'cottage_red'
    | 'cottage_blue'
    | 'outpost_small'
    | 'watchtower'
    | 'fountain'
    | 'well',
    AtlasRect
  >
> = Object.freeze({
  manor_grand: Object.freeze({ col: 0, row: 0, width: 8, height: 6 }),
  cottage_red: Object.freeze({ col: 8, row: 0, width: 6, height: 4 }),
  cottage_blue: Object.freeze({ col: 0, row: 6, width: 6, height: 4 }),
  outpost_small: Object.freeze({ col: 6, row: 6, width: 4, height: 4 }),
  watchtower: Object.freeze({ col: 10, row: 6, width: 4, height: 5 }),
  fountain: Object.freeze({ col: 0, row: 10, width: 2, height: 2 }),
  well: Object.freeze({ col: 2, row: 10, width: 2, height: 2 }),
});

export const TREE_ATLAS_RECTS: Readonly<Record<'large' | 'medium' | 'small', AtlasRect>> =
  Object.freeze({
    large: Object.freeze({ col: 0, row: 0, width: 3, height: 4 }),
    medium: Object.freeze({ col: 3, row: 0, width: 2, height: 3 }),
    small: Object.freeze({ col: 5, row: 0, width: 2, height: 2 }),
  });

export const PROP_ATLAS_COORDS: Readonly<
  Record<
    'crate' | 'barrel' | 'bench' | 'lantern' | 'fence' | 'signpost' | 'chest' | 'rock' | 'bush',
    AtlasCoord
  >
> = Object.freeze({
  crate: Object.freeze({ col: 0, row: 0 }),
  barrel: Object.freeze({ col: 2, row: 0 }),
  bench: Object.freeze({ col: 4, row: 0 }),
  lantern: Object.freeze({ col: 6, row: 0 }),
  fence: Object.freeze({ col: 8, row: 0 }),
  signpost: Object.freeze({ col: 10, row: 0 }),
  chest: Object.freeze({ col: 12, row: 0 }),
  rock: Object.freeze({ col: 0, row: 2 }),
  bush: Object.freeze({ col: 2, row: 2 }),
});

function pickCols8(tx: number, ty: number, seed: number, offset: number = 0): number {
  const h = hash2D(tx, ty, seed);
  return offset + Math.min(7, Math.floor(h * 8));
}

function pickCols16(tx: number, ty: number, seed: number): number {
  const h = hash2D(tx, ty, seed);
  return Math.min(15, Math.floor(h * 16));
}

/**
 * Pure deterministic ground tile selector mapping (tx, ty) to (col, row, region)
 * in synapse_ground.png (16x8 of 32x32).
 */
export function getGroundAtlasCoord(
  worldNoise: WorldNoise,
  tx: number,
  ty: number
): GroundAtlasCoord {
  const ix = tx | 0;
  const iy = ty | 0;
  const baseSeed = worldNoise.config.seed | 0;

  const village = worldNoise.getVillageAt(ix, iy);
  if (village?.isInside) {
    if (village.isPlaza) {
      return {
        col: pickCols8(ix, iy, baseSeed + 701, 8),
        row: 5,
        region: 'village_plaza',
      };
    }
    if (village.tileInfo?.isPavement) {
      return {
        col: pickCols8(ix, iy, baseSeed + 709, 0),
        row: 5,
        region: 'village_pavement',
      };
    }
  }

  if (worldNoise.isWaterAt(ix, iy)) {
    const isShoreline =
      !worldNoise.isWaterAt(ix + 1, iy) ||
      !worldNoise.isWaterAt(ix - 1, iy) ||
      !worldNoise.isWaterAt(ix, iy + 1) ||
      !worldNoise.isWaterAt(ix, iy - 1);

    if (isShoreline) {
      return {
        col: pickCols8(ix, iy, baseSeed + 719, 8),
        row: 4,
        region: 'water_shoreline',
      };
    }
    return {
      col: pickCols8(ix, iy, baseSeed + 727, 0),
      row: 4,
      region: 'water',
    };
  }

  const biome = worldNoise.getBiomeAt(ix, iy);
  if (biome === 'desert_arid') {
    const isAccent = hash2D(ix, iy, baseSeed + 733) < 0.2;
    return {
      col: pickCols8(ix, iy, baseSeed + 739, isAccent ? 8 : 0),
      row: 2,
      region: 'desert_arid',
    };
  }

  if (biome === 'rocky_paver') {
    return {
      col: pickCols16(ix, iy, baseSeed + 743),
      row: 3,
      region: 'rocky_paver',
    };
  }

  const forest = worldNoise.getForestAt(ix, iy);
  if (biome === 'forest' || forest.zone !== 'none') {
    return {
      col: pickCols16(ix, iy, baseSeed + 751),
      row: 1,
      region: 'forest',
    };
  }

  // Meadow plains: grass (cols 0..7) or wildflowers (cols 8..15)
  const isWildflower = hash2D(ix, iy, baseSeed + 757) < 0.2;
  return {
    col: pickCols8(ix, iy, baseSeed + 761, isWildflower ? 8 : 0),
    row: 0,
    region: 'meadow_plains',
  };
}

function sliceSheet(baseTexture: Texture, cols: number, rows: number): Texture[][] {
  baseTexture.source.scaleMode = 'nearest';

  const grid: Texture[][] = [];
  for (let row = 0; row < rows; row++) {
    const rowTextures: Texture[] = [];
    for (let col = 0; col < cols; col++) {
      const frame = new Rectangle(
        col * UNIFIED_TILE_SIZE,
        row * UNIFIED_TILE_SIZE,
        UNIFIED_TILE_SIZE,
        UNIFIED_TILE_SIZE
      );
      rowTextures.push(
        new Texture({
          source: baseTexture.source,
          frame,
        })
      );
    }
    grid.push(rowTextures);
  }
  return grid;
}

function getTileFromGrid(
  grid: Texture[][],
  sheetName: string,
  col: number,
  row: number
): Texture {
  const texRow = grid[row];
  if (!texRow || !texRow[col]) {
    throw new Error(`Invalid ${sheetName} tile coordinates (${col}, ${row}).`);
  }
  return texRow[col];
}

function destroyGrid(grid: Texture[][]): void {
  for (const row of grid) {
    for (const tex of row) {
      tex.destroy(false);
    }
  }
}

/**
 * Manages loading, nearest-neighbor slicing, and lookup of the 4 unified synapse atlases.
 */
export class UnifiedAtlasManager {
  private groundTiles: Texture[][] = [];
  private plantTiles: Texture[][] = [];
  private structureTiles: Texture[][] = [];
  private propTiles: Texture[][] = [];
  private isLoaded = false;

  /**
   * Loads all 4 unified synapse_* PNG atlases and slices them into 32x32 sub-textures.
   */
  public async load(): Promise<void> {
    if (this.isLoaded) return;

    const [groundTex, plantsTex, structuresTex, propsTex] = await Promise.all([
      Assets.load<Texture>(encodeURI(UNIFIED_ATLAS_PATHS.ground)),
      Assets.load<Texture>(encodeURI(UNIFIED_ATLAS_PATHS.plants)),
      Assets.load<Texture>(encodeURI(UNIFIED_ATLAS_PATHS.structures)),
      Assets.load<Texture>(encodeURI(UNIFIED_ATLAS_PATHS.props)),
    ]);

    this.groundTiles = sliceSheet(groundTex, GROUND_ATLAS_COLS, GROUND_ATLAS_ROWS);
    this.plantTiles = sliceSheet(plantsTex, PLANTS_ATLAS_COLS, PLANTS_ATLAS_ROWS);
    this.structureTiles = sliceSheet(structuresTex, STRUCTURES_ATLAS_COLS, STRUCTURES_ATLAS_ROWS);
    this.propTiles = sliceSheet(propsTex, PROPS_ATLAS_COLS, PROPS_ATLAS_ROWS);
    this.isLoaded = true;
  }

  public getGroundTexture(worldNoise: WorldNoise, tx: number, ty: number): Texture {
    this.assertLoaded();
    const { col, row } = getGroundAtlasCoord(worldNoise, tx, ty);
    return getTileFromGrid(this.groundTiles, 'ground', col, row);
  }

  public getPlantTile(col: number, row: number): Texture {
    this.assertLoaded();
    return getTileFromGrid(this.plantTiles, 'plants', col, row);
  }

  public getStructureTile(col: number, row: number): Texture {
    this.assertLoaded();
    return getTileFromGrid(this.structureTiles, 'structures', col, row);
  }

  public getPropTile(col: number, row: number): Texture {
    this.assertLoaded();
    return getTileFromGrid(this.propTiles, 'props', col, row);
  }

  public destroy(): void {
    destroyGrid(this.groundTiles);
    destroyGrid(this.plantTiles);
    destroyGrid(this.structureTiles);
    destroyGrid(this.propTiles);
    this.groundTiles = [];
    this.plantTiles = [];
    this.structureTiles = [];
    this.propTiles = [];
    this.isLoaded = false;
  }

  private assertLoaded(): void {
    if (!this.isLoaded) {
      throw new Error('UnifiedAtlasManager has not loaded textures yet.');
    }
  }
}
