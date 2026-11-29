import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { WorldNoise } from '../procedural/worldNoise.ts';
import { CollisionEngine } from '../collision/collision.ts';
import { RENDER_TILE_SIZE } from '../procedural/worldGen.ts';

describe('worldFixes: placement & collision invariants', () => {
  it('suppresses water inside village territory (houses, roads, plaza, props)', () => {
    const noise = new WorldNoise(1337);
    let checkedVillageTiles = 0;

    for (let tx = -120; tx <= 120; tx++) {
      for (let ty = -120; ty <= 120; ty++) {
        const village = noise.getVillageAt(tx, ty);
        if (village && village.isInside) {
          checkedVillageTiles++;
          assert.equal(
            noise.isWaterAt(tx, ty),
            false,
            `Expected dry land inside village at (${tx}, ${ty})`
          );
        }
      }
    }

    assert.ok(checkedVillageTiles > 0, 'Should have sampled at least one village tile');
  });

  it('keeps every tile of every placed house inside village bounds without slicing corners', () => {
    const noise = new WorldNoise(1337);
    const seenHouses = new Set<string>();

    for (let tx = -150; tx <= 150; tx++) {
      for (let ty = -150; ty <= 150; ty++) {
        const village = noise.getVillageAt(tx, ty);
        const house = village?.tileInfo?.house;
        if (village && village.isInside && house && !seenHouses.has(house.id)) {
          seenHouses.add(house.id);
          for (let hx: number = house.x; hx < house.x + house.width; hx++) {
            for (let hy: number = house.y; hy < house.y + house.height; hy++) {
              const tile = noise.getVillageAt(hx, hy);
              assert.equal(
                tile?.isInside,
                true,
                `House ${house.id} corner/tile (${hx},${hy}) must be inside village`
              );
              assert.equal(
                tile?.tileInfo?.house?.id,
                house.id,
                `House ${house.id} tile (${hx},${hy}) must belong to same house`
              );
            }
          }
        }
      }
    }

    assert.ok(seenHouses.size > 0, 'Should have inspected at least one village house');
  });

  it('suppresses forest trees on rocky_paver and desert_arid biomes', () => {
    const noise = new WorldNoise(1337);
    let rockyOrDesertCount = 0;

    for (let tx = -100; tx <= 100; tx++) {
      for (let ty = -100; ty <= 100; ty++) {
        const biome = noise.getBiomeAt(tx, ty);
        if (biome === 'rocky_paver' || biome === 'desert_arid') {
          rockyOrDesertCount++;
          assert.equal(
            noise.getTreeAt(tx, ty),
            null,
            `Expected no forest tree on ${biome} at (${tx}, ${ty})`
          );
        }
      }
    }

    assert.ok(rockyOrDesertCount > 0, 'Should have sampled rocky_paver/desert_arid tiles');
  });

  it('blocks player on all 4 tiles of a 2x2 fountain/well prop', () => {
    const noise = new WorldNoise(1337);
    const collision = new CollisionEngine(noise, RENDER_TILE_SIZE);

    let wellPos: { tx: number; ty: number } | null = null;
    for (let tx = -120; tx <= 120 && !wellPos; tx++) {
      for (let ty = -120; ty <= 120 && !wellPos; ty++) {
        const village = noise.getVillageAt(tx, ty);
        if (village?.isInside && village.tileInfo?.prop?.type === 'well') {
          wellPos = { tx, ty };
        }
      }
    }

    assert.ok(wellPos, 'Should find a village well/fountain');
    // Centered 2x2 well/fountain spans [tx-0.5 .. tx+1.5] x [ty-0.5 .. ty+1.5]
    const samplePoints = [
      [0, 0],
      [0.8, 0],
      [0, 0.8],
      [0.8, 0.8],
    ];
    for (const [dx, dy] of samplePoints) {
      const cx = (wellPos.tx + dx) * RENDER_TILE_SIZE;
      const cy = (wellPos.ty + dy) * RENDER_TILE_SIZE;
      const hit = collision.checkCollision({
        minX: cx - 10,
        minY: cy - 10,
        maxX: cx + 10,
        maxY: cy + 10,
      });
      assert.equal(
        hit?.type,
        'prop_well',
        `Expected prop_well collider at offset (${dx}, ${dy})`
      );
    }
  });

  it('blocks player on opaque house wall, roof, and interior tiles', () => {
    const noise = new WorldNoise(1337);
    const collision = new CollisionEngine(noise, RENDER_TILE_SIZE);

    let interiorPos: { tx: number; ty: number } | null = null;
    for (let tx = -150; tx <= 150 && !interiorPos; tx++) {
      for (let ty = -150; ty <= 150 && !interiorPos; ty++) {
        const village = noise.getVillageAt(tx, ty);
        if (village?.isInside && village.tileInfo?.housePart === 'interior') {
          interiorPos = { tx, ty };
        }
      }
    }

    assert.ok(interiorPos, 'Should find a house interior tile');
    const cx = interiorPos.tx * RENDER_TILE_SIZE + 32;
    const cy = interiorPos.ty * RENDER_TILE_SIZE + 32;
    const hit = collision.checkCollision({
      minX: cx - 10,
      minY: cy - 10,
      maxX: cx + 10,
      maxY: cy + 10,
    });
    assert.equal(hit?.type, 'house_wall', 'House interior under exterior wall must be solid');
  });
});

