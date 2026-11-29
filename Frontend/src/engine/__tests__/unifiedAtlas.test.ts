import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { WorldNoise } from '../procedural/worldNoise.ts';
import {
  BUILDING_ATLAS_RECTS,
  GROUND_ATLAS_COLS,
  GROUND_ATLAS_ROWS,
  PLANTS_ATLAS_COLS,
  PLANTS_ATLAS_ROWS,
  PROP_ATLAS_COORDS,
  PROPS_ATLAS_COLS,
  PROPS_ATLAS_ROWS,
  STRUCTURES_ATLAS_COLS,
  STRUCTURES_ATLAS_ROWS,
  TREE_ATLAS_RECTS,
  UNIFIED_ATLAS_PATHS,
  getGroundAtlasCoord,
} from '../tileset/unifiedAtlas.ts';

describe('unifiedAtlas', () => {
  describe('1. Atlas Paths & Dimensions', () => {
    it('defines all 4 unified synapse atlas paths', () => {
      assert.strictEqual(UNIFIED_ATLAS_PATHS.ground, '/tilesets/synapse/synapse_ground.png');
      assert.strictEqual(UNIFIED_ATLAS_PATHS.plants, '/tilesets/synapse/synapse_plants.png');
      assert.strictEqual(UNIFIED_ATLAS_PATHS.structures, '/tilesets/synapse/synapse_structures.png');
      assert.strictEqual(UNIFIED_ATLAS_PATHS.props, '/tilesets/synapse/synapse_props.png');
    });

    it('validates BUILDING_ATLAS_RECTS fit within synapse_structures.png (16x16)', () => {
      assert.deepStrictEqual(BUILDING_ATLAS_RECTS.manor_grand, { col: 0, row: 0, width: 8, height: 6 });
      assert.deepStrictEqual(BUILDING_ATLAS_RECTS.cottage_red, { col: 8, row: 0, width: 6, height: 4 });
      assert.deepStrictEqual(BUILDING_ATLAS_RECTS.cottage_blue, { col: 0, row: 6, width: 6, height: 4 });
      assert.deepStrictEqual(BUILDING_ATLAS_RECTS.outpost_small, { col: 6, row: 6, width: 4, height: 4 });
      assert.deepStrictEqual(BUILDING_ATLAS_RECTS.watchtower, { col: 10, row: 6, width: 4, height: 5 });
      assert.deepStrictEqual(BUILDING_ATLAS_RECTS.fountain, { col: 0, row: 10, width: 2, height: 2 });
      assert.deepStrictEqual(BUILDING_ATLAS_RECTS.well, { col: 2, row: 10, width: 2, height: 2 });

      for (const rect of Object.values(BUILDING_ATLAS_RECTS)) {
        assert.ok(rect.col >= 0 && rect.col + rect.width <= STRUCTURES_ATLAS_COLS);
        assert.ok(rect.row >= 0 && rect.row + rect.height <= STRUCTURES_ATLAS_ROWS);
        assert.ok(rect.width > 0 && rect.height > 0);
      }
    });

    it('validates TREE_ATLAS_RECTS fit within synapse_plants.png (16x16)', () => {
      assert.deepStrictEqual(TREE_ATLAS_RECTS.large, { col: 0, row: 0, width: 3, height: 4 });
      assert.deepStrictEqual(TREE_ATLAS_RECTS.medium, { col: 3, row: 0, width: 2, height: 3 });
      assert.deepStrictEqual(TREE_ATLAS_RECTS.small, { col: 5, row: 0, width: 2, height: 2 });

      for (const rect of Object.values(TREE_ATLAS_RECTS)) {
        assert.ok(rect.col >= 0 && rect.col + rect.width <= PLANTS_ATLAS_COLS);
        assert.ok(rect.row >= 0 && rect.row + rect.height <= PLANTS_ATLAS_ROWS);
      }
    });

    it('validates PROP_ATLAS_COORDS fit within synapse_props.png (16x8)', () => {
      const expectedKeys = [
        'crate',
        'barrel',
        'bench',
        'lantern',
        'fence',
        'signpost',
        'chest',
        'rock',
        'bush',
      ] as const;

      for (const key of expectedKeys) {
        const coord = PROP_ATLAS_COORDS[key];
        assert.ok(coord !== undefined, `Missing prop coord for ${key}`);
        assert.ok(Number.isInteger(coord.col) && coord.col >= 0 && coord.col < PROPS_ATLAS_COLS);
        assert.ok(Number.isInteger(coord.row) && coord.row >= 0 && coord.row < PROPS_ATLAS_ROWS);
      }
    });
  });

  describe('2. Pure Deterministic Ground Atlas Coordinate Selection', () => {
    it('is strictly deterministic for identical coordinates and seed', () => {
      const wn1 = new WorldNoise({ seed: 4242 });
      const wn2 = new WorldNoise({ seed: 4242 });

      for (let ty = -25; ty <= 25; ty += 3) {
        for (let tx = -25; tx <= 25; tx += 3) {
          assert.deepStrictEqual(
            getGroundAtlasCoord(wn1, tx, ty),
            getGroundAtlasCoord(wn2, tx, ty)
          );
        }
      }
    });

    it('produces zero out-of-bounds coordinates across 20,000+ sampled tiles', () => {
      const wn = new WorldNoise({ seed: 1337 });

      for (let ty = -70; ty < 75; ty++) {
        for (let tx = -70; tx < 75; tx++) {
          const coord = getGroundAtlasCoord(wn, tx, ty);
          assert.ok(
            Number.isInteger(coord.col) && coord.col >= 0 && coord.col < GROUND_ATLAS_COLS,
            `col out of bounds at (${tx}, ${ty}): ${coord.col}`
          );
          assert.ok(
            Number.isInteger(coord.row) && coord.row >= 0 && coord.row < GROUND_ATLAS_ROWS,
            `row out of bounds at (${tx}, ${ty}): ${coord.row}`
          );
          assert.ok(coord.region.length > 0);
        }
      }
    });

    it('maps village plaza, village pavement, water, shoreline, and all biomes to expected rows/cols', () => {
      const wn = new WorldNoise({ seed: 101 });
      let sawPlaza = false;
      let sawPavement = false;
      let sawDeepWater = false;
      let sawShoreline = false;
      let sawDesert = false;
      let sawRocky = false;
      let sawForest = false;
      let sawMeadowGrass = false;
      let sawMeadowFlower = false;

      for (let ty = -120; ty <= 120; ty++) {
        for (let tx = -120; tx <= 120; tx++) {
          const coord = getGroundAtlasCoord(wn, tx, ty);
          const village = wn.getVillageAt(tx, ty);

          if (village?.isInside && village.isPlaza) {
            assert.strictEqual(coord.row, 5);
            assert.ok(coord.col >= 8 && coord.col <= 15);
            sawPlaza = true;
            continue;
          }

          if (village?.isInside && village.tileInfo?.isPavement) {
            assert.strictEqual(coord.row, 5);
            assert.ok(coord.col >= 0 && coord.col <= 7);
            sawPavement = true;
            continue;
          }

          if (wn.isWaterAt(tx, ty)) {
            assert.strictEqual(coord.row, 4);
            const hasLandNeighbor =
              !wn.isWaterAt(tx + 1, ty) ||
              !wn.isWaterAt(tx - 1, ty) ||
              !wn.isWaterAt(tx, ty + 1) ||
              !wn.isWaterAt(tx, ty - 1);
            if (hasLandNeighbor) {
              assert.ok(coord.col >= 8 && coord.col <= 15);
              sawShoreline = true;
            } else {
              assert.ok(coord.col >= 0 && coord.col <= 7);
              sawDeepWater = true;
            }
            continue;
          }

          const biome = wn.getBiomeAt(tx, ty);
          const forest = wn.getForestAt(tx, ty);

          if (biome === 'desert_arid') {
            assert.strictEqual(coord.row, 2);
            assert.ok(coord.col >= 0 && coord.col <= 15);
            sawDesert = true;
          } else if (biome === 'rocky_paver') {
            assert.strictEqual(coord.row, 3);
            assert.ok(coord.col >= 0 && coord.col <= 15);
            sawRocky = true;
          } else if (biome === 'forest' || forest.zone !== 'none') {
            assert.strictEqual(coord.row, 1);
            assert.ok(coord.col >= 0 && coord.col <= 15);
            sawForest = true;
          } else if (biome === 'meadow_plains') {
            assert.strictEqual(coord.row, 0);
            assert.ok(coord.col >= 0 && coord.col <= 15);
            if (coord.col <= 7) sawMeadowGrass = true;
            else sawMeadowFlower = true;
          }
        }
      }

      assert.ok(sawPlaza, 'Expected to observe village plaza tiles');
      assert.ok(sawPavement, 'Expected to observe village pavement tiles');
      assert.ok(sawDeepWater, 'Expected to observe deep water tiles');
      assert.ok(sawShoreline, 'Expected to observe water shoreline tiles');
      assert.ok(sawDesert, 'Expected to observe desert_arid tiles');
      assert.ok(sawRocky, 'Expected to observe rocky_paver tiles');
      assert.ok(sawForest, 'Expected to observe forest tiles');
      assert.ok(sawMeadowGrass, 'Expected to observe meadow grass tiles');
      assert.ok(sawMeadowFlower, 'Expected to observe meadow wildflower tiles');
    });
  });
});
