import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { WorldNoise } from '../procedural/worldNoise.ts';
import { calculateTileBounds } from '../culling/looseCulling.ts';
import {
  collectStackedObjectsInBounds,
  type StackedSpriteDescriptor,
} from '../culling/worldStacking.ts';

describe('worldStacking', () => {
  const tileSize = 64;

  it('produces strictly deterministic output for identical seed and bounds', () => {
    const noiseA = new WorldNoise(42);
    const noiseB = new WorldNoise(42);
    const bounds = calculateTileBounds(0, 0, 800, 600, tileSize, 2);

    const first = collectStackedObjectsInBounds(noiseA, bounds, tileSize);
    const second = collectStackedObjectsInBounds(noiseB, bounds, tileSize);

    assert.deepEqual(first, second);
    assert.ok(first.length > 0, 'expected stacked objects around origin');

    // Keys must be unique
    const keys = new Set(first.map((d) => d.key));
    assert.equal(keys.size, first.length, 'descriptor keys must be unique');
  });

  it('splits village house roofs onto above layer and walls/doors onto below layer', () => {
    const noise = new WorldNoise(42);
    // Find a village with houses by scanning Voronoi cell centers
    let foundHouseTile = false;
    const descriptorsByHouse = new Map<string, StackedSpriteDescriptor[]>();

    for (let cy = -2; cy <= 2 && !foundHouseTile; cy++) {
      for (let cx = -2; cx <= 2 && !foundHouseTile; cx++) {
        const tx = cx * 64;
        const ty = cy * 64;
        const v = noise.getVillageAt(tx, ty);
        if (!v) continue;

        const bounds = calculateTileBounds(
          v.plazaCenter.x * tileSize,
          v.plazaCenter.y * tileSize,
          1600,
          1600,
          tileSize,
          2
        );
        const list = collectStackedObjectsInBounds(noise, bounds, tileSize);
        const houseSprites = list.filter((d) => d.key.startsWith('house:'));
        if (houseSprites.length > 0) {
          foundHouseTile = true;
          for (const s of houseSprites) {
            assert.equal(s.sheet, 'structures');
            assert.ok(s.col >= 0 && s.col < 16, `col ${s.col} out of bounds`);
            assert.ok(s.row >= 0 && s.row < 16, `row ${s.row} out of bounds`);
            assert.equal(s.zIndex, Math.floor(s.worldY));
            const group = descriptorsByHouse.get(s.layer) ?? [];
            group.push(s);
            descriptorsByHouse.set(s.layer, group);
          }
        }
      }
    }

    assert.ok(foundHouseTile, 'expected to find at least one village house');
    assert.ok((descriptorsByHouse.get('above')?.length ?? 0) > 0, 'expected house roof sprites on above layer');
    assert.ok((descriptorsByHouse.get('below')?.length ?? 0) > 0, 'expected house wall/door sprites on below layer');
  });

  it('splits tree trunks onto below layer and canopies onto above layer', () => {
    const noise = new WorldNoise(99);
    // Scan a wide area to ensure we hit small/medium/large trees and bushes
    const bounds = calculateTileBounds(0, 0, 4096, 4096, tileSize, 0);
    const list = collectStackedObjectsInBounds(noise, bounds, tileSize);

    const treeSprites = list.filter((d) => d.key.startsWith('tree:'));
    assert.ok(treeSprites.length > 0, 'expected tree sprites');

    const belowTrees = treeSprites.filter((d) => d.layer === 'below');
    const aboveTrees = treeSprites.filter((d) => d.layer === 'above');

    assert.ok(belowTrees.length > 0, 'expected tree trunks/bushes on below layer');
    assert.ok(aboveTrees.length > 0, 'expected tree canopies on above layer');

    for (const s of treeSprites) {
      assert.equal(s.sheet, 'plants');
      assert.ok(s.col >= 0 && s.col < 16, `tree col ${s.col} out of bounds`);
      assert.ok(s.row >= 0 && s.row < 16, `tree row ${s.row} out of bounds`);
      assert.equal(s.zIndex, Math.floor(s.worldY));
    }
  });

  it('places village well/fountain from structures and village props from props sheet on below layer', () => {
    const noise = new WorldNoise(42);
    let foundWell = false;
    let foundProp = false;

    for (let cy = -2; cy <= 2 && (!foundWell || !foundProp); cy++) {
      for (let cx = -2; cx <= 2 && (!foundWell || !foundProp); cx++) {
        const v = noise.getVillageAt(cx * 64, cy * 64);
        if (!v) continue;

        const bounds = calculateTileBounds(
          v.plazaCenter.x * tileSize,
          v.plazaCenter.y * tileSize,
          1600,
          1600,
          tileSize,
          2
        );
        const list = collectStackedObjectsInBounds(noise, bounds, tileSize);

        for (const d of list) {
          if (d.key.startsWith('well:')) {
            foundWell = true;
            assert.equal(d.layer, 'below');
            assert.equal(d.sheet, 'structures');
            assert.ok(d.col >= 0 && d.col <= 3, `well/fountain col ${d.col}`);
            assert.ok(d.row >= 10 && d.row <= 11, `well/fountain row ${d.row}`);
          } else if (d.key.startsWith('prop:')) {
            foundProp = true;
            assert.equal(d.layer, 'below');
            assert.equal(d.sheet, 'props');
            assert.equal(d.row, 0);
            assert.ok(d.col >= 0 && d.col < 16);
          }
        }
      }
    }

    assert.ok(foundWell, 'expected to find village fountain/well');
    assert.ok(foundProp, 'expected to find village props');
  });

  it('places subtle grass/flower tufts only on non-water, non-village, non-tree meadow/forest tiles', () => {
    const noise = new WorldNoise(1337);
    const bounds = calculateTileBounds(0, 0, 4096, 4096, tileSize, 0);
    const list = collectStackedObjectsInBounds(noise, bounds, tileSize);
    const tufts = list.filter((d) => d.key.startsWith('tuft:'));

    assert.ok(tufts.length > 0, 'expected some grass/flower tufts');
    for (const tuft of tufts) {
      assert.equal(tuft.layer, 'below');
      assert.equal(tuft.sheet, 'plants');
      assert.equal(tuft.row, 6);
      assert.ok(tuft.col >= 0 && tuft.col < 16);

      const tx = Math.round(tuft.worldX / tileSize);
      const ty = Math.round(tuft.worldY / tileSize);
      assert.equal(noise.isWaterAt(tx, ty), false);
      assert.equal(noise.getTreeAt(tx, ty), null);
      const v = noise.getVillageAt(tx, ty);
      assert.ok(!v || !v.isInside);
    }
  });
});
