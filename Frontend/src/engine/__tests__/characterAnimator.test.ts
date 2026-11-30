import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { CharacterAnimator } from '../character/CharacterAnimator.ts';
import {
  DEFAULT_APPEARANCE,
  appearanceHash,
  defaultAppearanceForPlayer,
  hexToRgb,
  scaleRgb,
} from '../character/characterTypes.ts';

test('CharacterAnimator maps 8-directional movement vectors accurately', () => {
  assert.equal(CharacterAnimator.vectorToDirection(0, 1), 'S');
  assert.equal(CharacterAnimator.vectorToDirection(-1, 1), 'SW');
  assert.equal(CharacterAnimator.vectorToDirection(-1, 0), 'W');
  assert.equal(CharacterAnimator.vectorToDirection(-1, -1), 'NW');
  assert.equal(CharacterAnimator.vectorToDirection(0, -1), 'N');
  assert.equal(CharacterAnimator.vectorToDirection(1, -1), 'NE');
  assert.equal(CharacterAnimator.vectorToDirection(1, 0), 'E');
  assert.equal(CharacterAnimator.vectorToDirection(1, 1), 'SE');
  assert.equal(CharacterAnimator.vectorToDirection(0, 0, 'NW'), 'NW');
});

test('CharacterAnimator transitions between idle, walk, sprint, and one-shot actions', () => {
  const anim = new CharacterAnimator();
  assert.equal(anim.state, 'idle');
  assert.equal(anim.direction, 'S');

  // Walk East
  anim.update(0.11, 1, 0, false);
  assert.equal(anim.state, 'walk');
  assert.equal(anim.direction, 'E');
  assert.equal(anim.frameIndex, 1);

  // Sprint North-West
  anim.update(0.08, -1, -1, true);
  assert.equal(anim.state, 'sprint');
  assert.equal(anim.direction, 'NW');

  // Stop -> Idle
  anim.update(0.05, 0, 0, false);
  assert.equal(anim.state, 'idle');
  assert.equal(anim.direction, 'NW');

  // Trigger wave (4 frames at 8 fps = 0.5s total)
  anim.triggerAction('wave');
  assert.equal(anim.state, 'wave');
  anim.update(0.26, 0, 0, false);
  assert.equal(anim.state, 'wave');
  anim.update(0.3, 0, 0, false);
  assert.equal(anim.state, 'idle');
});

test('Character appearance helpers compute hashes and shades deterministically', () => {
  assert.deepEqual(hexToRgb('#3090d8'), [48, 144, 216]);
  assert.deepEqual(scaleRgb([100, 200, 50], 0.5), [50, 100, 25]);
  assert.equal(appearanceHash(DEFAULT_APPEARANCE), appearanceHash({ ...DEFAULT_APPEARANCE }));

  const p1 = defaultAppearanceForPlayer(1);
  const p2 = defaultAppearanceForPlayer(2);
  assert.equal(p1.bodyType, 'female');
  assert.equal(p2.bodyType, 'male');
  assert.notEqual(appearanceHash(p1), appearanceHash(p2));
});

test('Generated 64x64 Male and Female sprite-strip assets exist', () => {
  const charsDir = path.resolve(process.cwd(), 'public', 'characters');
  assert.ok(fs.existsSync(path.join(charsDir, 'manifest.json')));
  for (const body of ['male', 'female']) {
    for (const anim of ['idle', 'walk', 'sprint', 'interact', 'wave', 'views']) {
      const p = path.join(charsDir, body, `${anim}.png`);
      assert.ok(fs.existsSync(p), `Missing ${p}`);
    }
  }
});

test('Generated 8-directional NPC and animal sprite-strip assets exist', () => {
  const npcsDir = path.resolve(process.cwd(), 'public', 'npcs');
  assert.ok(fs.existsSync(path.join(npcsDir, 'manifest.json')));
  const species = [
    'villager',
    'cat',
    'dog',
    'fish',
    'dolphin',
    'wolf',
    'sheep',
    'rabbit',
    'parrot',
    'songbird',
  ];
  for (const s of species) {
    assert.ok(fs.existsSync(path.join(npcsDir, s, 'idle.png')), `Missing ${s}/idle.png`);
    assert.ok(fs.existsSync(path.join(npcsDir, s, 'move.png')), `Missing ${s}/move.png`);
  }
  assert.ok(fs.existsSync(path.join(npcsDir, 'villager', 'wave.png')));
});

