import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { World } from '../World.ts';
import { useCharacterAppearanceStore } from '../../store/characterAppearanceStore.ts';
import {
  appearanceHash,
  DEFAULT_APPEARANCE,
} from '../character/characterTypes.ts';
import { decodeDesignCode } from '../character/characterDesignCode.ts';

describe('World remote player rendering and CharacterDesignSync hot-swap', () => {
  let world: World;

  beforeEach(() => {
    useCharacterAppearanceStore.setState({
      appearance: DEFAULT_APPEARANCE,
      remoteAppearances: new Map(),
    });

    world = new World({
      seed: 1337,
      bufferMargin: 128,
      viewportWidth: 800,
      viewportHeight: 600,
    });
  });

  afterEach(() => {
    world.destroy();
  });

  it('renders a remote player sprite immediately on neighbor_movement before CharacterDesignSync, and hot-swaps on sync', () => {
    const remoteId = 77;
    const initialChildrenCount = world.characterContainer.children.length;

    world.handleServerPacket({
      kind: 'neighbor_movement',
      playerId: remoteId,
      serverTick: 1,
      posX: 256,
      posY: 384,
      velX: 0,
      velY: 0,
    });

    (world as unknown as { updateRemotePlayers: (dt: number) => void }).updateRemotePlayers(0.016);

    assert.equal(
      world.characterContainer.children.length,
      initialChildrenCount + 1,
      'Remote player sprite should be added to characterContainer immediately'
    );

    const remoteSprites = (
      world as unknown as {
        remotePlayerSprites: Map<
          number,
          {
            sprite: { position: { x: number; y: number } };
            appearanceHash: string;
          }
        >;
      }
    ).remotePlayerSprites;

    const visualBefore = remoteSprites.get(remoteId);
    assert.ok(visualBefore, 'RemotePlayerVisual should exist for playerId 77');
    assert.equal(visualBefore.sprite.position.x, 256);
    assert.equal(visualBefore.sprite.position.y, 384);

    // Now CharacterDesignSync arrives and updates remoteAppearances
    const syncedAppearance = decodeDesignCode('12130123456');
    useCharacterAppearanceStore.getState().setRemoteAppearance(remoteId, syncedAppearance);

    (world as unknown as { updateRemotePlayers: (dt: number) => void }).updateRemotePlayers(0.016);

    const visualAfter = remoteSprites.get(remoteId);
    assert.ok(visualAfter);
    assert.equal(visualAfter.appearanceHash, appearanceHash(syncedAppearance));
  });
});
