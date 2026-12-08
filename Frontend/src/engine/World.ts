/**
 * World Manager.
 * Orchestrates procedural world generation, tileset slicing, loose viewport culling,
 * zero-allocation sprite pooling, character controller, and debug culling overlay.
 */

import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import { TilesetManager } from './tileset/tileset.ts';
import { UnifiedAtlasManager } from './tileset/unifiedAtlas.ts';
import { AssetLibraryLoader, EMPTY_ASSET_ID } from './prefab/assetRegistry.ts';
import { base64ToArrayBuffer } from './prefab/builderGrid.ts';
import {
  PrefabCodec,
  StackedPrefabCodec,
  type PrefabData,
  type StackedPrefabData,
} from './prefab/PrefabCodec.ts';
import { getTileAt, RENDER_TILE_SIZE, RENDER_SCALE, type WorldTile } from './procedural/worldGen.ts';
import { WorldNoise, getNoiseVisualTile } from './procedural/worldNoise.ts';
import { calculateTileBounds, type TileBounds } from './culling/looseCulling.ts';
import { SpritePool, type CullingTelemetry } from './culling/spritePool.ts';
import {
  collectStackedObjectsInBounds,
  type StackedSpriteDescriptor,
} from './culling/worldStacking.ts';
import { CollisionEngine, type WorldCollider, type AABB } from './collision/index.ts';
import { PredictionController } from './net/PredictionController.ts';
import { RemotePlayerInterpolator } from './net/RemotePlayerInterpolator.ts';
import type { ServerBinaryPacket, SocialMessage } from '../network/opcodes.ts';
import { gameSocket } from '../network/socket.ts';
import { useGameStore } from '../store/gameStore.ts';
import { usePrefabStore, type PlacedWorldPrefab } from '../store/prefabStore.ts';
import { useCharacterAppearanceStore } from '../store/characterAppearanceStore.ts';
import { CharacterAnimator } from './character/CharacterAnimator.ts';
import { NpcSpriteManager } from './character/NpcSpriteManager.ts';
import {
  CharacterSpriteBuilder,
  type CharacterTextureSet,
} from './character/CharacterSpriteBuilder.ts';
import {
  appearanceHash,
  defaultAppearanceForPlayer,
  type CharacterAppearance,
} from './character/characterTypes.ts';

interface RemotePlayerVisual {
  sprite: Sprite;
  animator: CharacterAnimator;
  textures: CharacterTextureSet | null;
  appearanceHash: string;
  loading: boolean;
}

export interface WorldConfig {
  seed: number;
  bufferMargin: number;
  viewportWidth: number;
  viewportHeight: number;
  tilesetPath?: string;
}

export class World {
  public readonly worldContainer: Container;
  public readonly tileContainer: Container;
  public readonly prefabBelowContainer: Container;
  public readonly characterContainer: Container;
  public readonly prefabAboveContainer: Container;
  public readonly prefabPreviewContainer: Container;
  public readonly debugOverlayContainer: Container;

  private readonly tilesetManager: TilesetManager;
  private readonly unifiedAtlas: UnifiedAtlasManager;
  private readonly assetLibrary: AssetLibraryLoader;
  private readonly spritePool: SpritePool<Sprite>;
  private readonly stackedBelowActive = new Map<string, Sprite>();
  private readonly stackedBelowFree: Sprite[] = [];
  private readonly stackedAboveActive = new Map<string, Sprite>();
  private readonly stackedAboveFree: Sprite[] = [];
  private readonly desiredBelowKeys = new Set<string>();
  private readonly desiredAboveKeys = new Set<string>();

  // Character controller state
  public playerX = 0;
  public playerY = 0;
  private readonly baseSpeed = 240; // px/sec (3.75 tiles/sec)
  private readonly sprintSpeed = 480; // px/sec (7.5 tiles/sec)
  private readonly keysDown = new Set<string>();

  // Collision & Physics
  public collisionEngine: CollisionEngine;
  public readonly playerHalfSize = 14; // 28x28 hitbox centered in 32x32 character sprite
  public isColliding = false;
  public lastCollider?: WorldCollider;

  // Client-Side Prediction & Remote Player Interpolation
  public readonly predictionController: PredictionController;
  public readonly remoteInterpolator: RemotePlayerInterpolator;
  private readonly remotePlayerSprites = new Map<number, RemotePlayerVisual>();
  private readonly placedPrefabSprites = new Map<string, Sprite[]>();
  private readonly npcSpriteManager: NpcSpriteManager;

  // Configuration and dimensions
  private seed: number;
  private bufferMargin: number;
  private viewportWidth: number;
  private viewportHeight: number;
  private showNoiseColors = false;
  private zoomLevel = 1.0;
  private worldNoise: WorldNoise;
  private lastInspectedTile: { tx: number; ty: number } | null = null;

  private characterSprite: Sprite;
  private characterAnimator = new CharacterAnimator();
  private characterTextures: CharacterTextureSet | null = null;
  private currentAppearanceHash = '';
  private appearanceUnsubscribe: (() => void) | null = null;
  private debugGraphics: Graphics;
  private isInitialized = false;
  private isDestroyed = false;
  private isEditorOpen = false;
  private showDebugOverlay = false;
  private inspectInsetCulling = false;
  private lastTelemetry: CullingTelemetry = {
    visibleCount: -1,
    loadedCount: -1,
    pooledCount: -1,
    totalAllocated: -1,
  };

  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;
  private storeUnsubscribe: (() => void) | null = null;
  private prefabStoreUnsubscribe: (() => void) | null = null;
  private socialUnsubscribe: (() => void) | null = null;

  constructor(config: WorldConfig) {
    this.seed = config.seed;
    this.bufferMargin = config.bufferMargin;
    this.viewportWidth = config.viewportWidth;
    this.viewportHeight = config.viewportHeight;

    // Root containers: character is permanently zIndex = 0;
    // worldZ <= 0 prefabs render below character, worldZ > 0 prefabs render above character.
    this.worldContainer = new Container();
    this.worldContainer.sortableChildren = true;

    this.tileContainer = new Container();
    this.tileContainer.zIndex = -40000;
    this.worldContainer.addChild(this.tileContainer);

    this.prefabBelowContainer = new Container();
    this.prefabBelowContainer.zIndex = -1;
    this.prefabBelowContainer.sortableChildren = true;
    this.worldContainer.addChild(this.prefabBelowContainer);

    this.characterContainer = new Container();
    this.characterContainer.zIndex = 0;
    this.worldContainer.addChild(this.characterContainer);

    this.prefabAboveContainer = new Container();
    this.prefabAboveContainer.zIndex = 1;
    this.prefabAboveContainer.sortableChildren = true;
    this.worldContainer.addChild(this.prefabAboveContainer);

    this.prefabPreviewContainer = new Container();
    this.prefabPreviewContainer.zIndex = 40000;
    this.prefabPreviewContainer.sortableChildren = true;
    this.worldContainer.addChild(this.prefabPreviewContainer);

    this.debugOverlayContainer = new Container();
    this.debugOverlayContainer.zIndex = 50000;
    this.worldContainer.addChild(this.debugOverlayContainer);

    // Tileset manager, unified atlas & prefab asset library
    this.tilesetManager = new TilesetManager();
    this.unifiedAtlas = new UnifiedAtlasManager();
    this.assetLibrary = new AssetLibraryLoader();

    // Sprite pool with zero net allocations during movement
    this.spritePool = new SpritePool<Sprite>({
      createItem: () => {
        const sprite = new Sprite();
        this.tileContainer.addChild(sprite);
        return sprite;
      },
      onActivate: (sprite: Sprite, tx: number, ty: number, _tile: WorldTile) => {
        if (this.showNoiseColors) {
          const visual = getNoiseVisualTile(this.worldNoise, tx, ty);
          sprite.texture = Texture.WHITE;
          sprite.width = RENDER_TILE_SIZE - 1;
          sprite.height = RENDER_TILE_SIZE - 1;
          sprite.tint = visual.color;
        } else {
          sprite.texture = this.unifiedAtlas.getGroundTexture(this.worldNoise, tx, ty);
          sprite.scale.set(RENDER_SCALE);
          sprite.tint = 0xffffff;
        }
        sprite.position.set(tx * RENDER_TILE_SIZE, ty * RENDER_TILE_SIZE);
        sprite.visible = true;
      },
      onRecycle: (sprite: Sprite) => {
        sprite.visible = false;
      },
    });

    // Animated 64x64 player character sprite
    this.characterSprite = new Sprite(Texture.EMPTY);
    this.characterSprite.anchor.set(0.5, 0.72);
    this.characterContainer.addChild(this.characterSprite);
    this.loadLocalCharacterTextures(useCharacterAppearanceStore.getState().appearance);
    this.appearanceUnsubscribe = useCharacterAppearanceStore.subscribe((state) => {
      this.loadLocalCharacterTextures(state.appearance);
    });

    // Debug overlay graphics
    this.debugGraphics = new Graphics();
    this.debugOverlayContainer.addChild(this.debugGraphics);

    // Event handlers
    this.boundKeyDown = this.handleKeyDown.bind(this);
    this.boundKeyUp = this.handleKeyUp.bind(this);
    this.boundBlur = () => this.keysDown.clear();
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.boundKeyDown);
      window.addEventListener('keyup', this.boundKeyUp);
      window.addEventListener('blur', this.boundBlur);
    }

    // Subscribe to store debug overlay, inset inspector, buffer margin, and seed updates
    this.storeUnsubscribe = useGameStore.subscribe((state) => {
      const seedChanged = state.worldSeed !== this.seed;
      const overlayChanged =
        state.showDebugOverlay !== this.showDebugOverlay ||
        state.inspectInsetCulling !== this.inspectInsetCulling ||
        state.bufferMargin !== this.bufferMargin;
      const noiseColorsChanged = state.showNoiseVisualizer !== this.showNoiseColors;
      const zoomChanged = state.zoomLevel !== this.zoomLevel;

      this.showDebugOverlay = state.showDebugOverlay;
      this.inspectInsetCulling = state.inspectInsetCulling;
      this.bufferMargin = state.bufferMargin;
      this.seed = state.worldSeed;
      this.showNoiseColors = state.showNoiseVisualizer;
      this.zoomLevel = state.zoomLevel;

      if (seedChanged) {
        this.worldNoise = new WorldNoise(this.seed);
        this.npcSpriteManager.setWorldNoise(this.worldNoise);
        this.collisionEngine = new CollisionEngine(this.worldNoise);
        this.predictionController.setCollisionEngine(this.collisionEngine);
        const safe = this.collisionEngine.findSafeSpawn(
          this.playerX,
          this.playerY,
          this.playerHalfSize,
          this.playerHalfSize
        );
        this.playerX = safe.x;
        this.playerY = safe.y;
        this.predictionController.resetPosition(safe.x, safe.y);
        this.characterSprite.position.set(this.playerX, this.playerY);
      }
      if (seedChanged || noiseColorsChanged || zoomChanged) {
        this.spritePool.clear();
        this.clearStackedPools();
      }
      if (
        (seedChanged || overlayChanged || noiseColorsChanged || zoomChanged) &&
        !this.isDestroyed
      ) {
        this.updateCameraAndCulling();
      }
    });

    // Sync initial state
    const currentStore = useGameStore.getState();
    this.showDebugOverlay = currentStore.showDebugOverlay;
    this.inspectInsetCulling = currentStore.inspectInsetCulling;
    this.bufferMargin = currentStore.bufferMargin;
    this.seed = currentStore.worldSeed;
    this.showNoiseColors = currentStore.showNoiseVisualizer;
    this.zoomLevel = currentStore.zoomLevel;
    this.worldNoise = new WorldNoise(this.seed);
    this.collisionEngine = new CollisionEngine(this.worldNoise);
    this.predictionController = new PredictionController({
      collisionEngine: this.collisionEngine,
      initialX: this.playerX,
      initialY: this.playerY,
      playerHalfSize: this.playerHalfSize,
      baseSpeed: this.baseSpeed,
      sprintSpeed: this.sprintSpeed,
    });
    this.remoteInterpolator = new RemotePlayerInterpolator();
    this.npcSpriteManager = new NpcSpriteManager(
      this.characterContainer,
      this.prefabAboveContainer,
      this.worldNoise
    );

    this.prefabStoreUnsubscribe = usePrefabStore.subscribe((state, prevState) => {
      if (
        state.placedWorldPrefabs !== prevState.placedWorldPrefabs &&
        this.isInitialized &&
        !this.isDestroyed
      ) {
        this.syncPlacedPrefabsFromStore(state.placedWorldPrefabs);
      }
    });

    this.socialUnsubscribe = gameSocket.onSocial((msg) => {
      this.handleSocialMessage(msg);
    });
  }

  /**
   * Initializes tileset textures, prefab asset library, and populates initial view tiles.
   */
  public async init(tilesetPath?: string): Promise<void> {
    await Promise.all([
      this.tilesetManager.load(tilesetPath),
      this.unifiedAtlas.load(),
      this.assetLibrary.load(),
    ]);
    if (this.isDestroyed) return;
    this.isInitialized = true;

    // Verify initial safe spawn (anti-stuck solver)
    const safe = this.collisionEngine.findSafeSpawn(
      this.playerX,
      this.playerY,
      this.playerHalfSize,
      this.playerHalfSize
    );
    this.playerX = safe.x;
    this.playerY = safe.y;
    this.predictionController.resetPosition(safe.x, safe.y);
    this.characterSprite.position.set(this.playerX, this.playerY);

    this.syncPlacedPrefabsFromStore(usePrefabStore.getState().placedWorldPrefabs);
    this.updateCameraAndCulling();
  }

  /**
   * Pauses/resumes keyboard movement while the Building Editor modal is open.
   */
  public setEditorOpen(open: boolean): void {
    this.isEditorOpen = open;
    if (open) {
      this.keysDown.clear();
    }
  }

  /**
   * Retrieves the current WorldNoise procedural sampler.
   */
  public getWorldNoise(): WorldNoise {
    return this.worldNoise;
  }

  public getAssetLibrary(): AssetLibraryLoader {
    return this.assetLibrary;
  }

  public getAssetTexture(assetId: number): Texture {
    return this.assetLibrary.getTexture(assetId);
  }

  /**
   * Converts screen pixel coordinates into snapped world tile indices and top-left world pixel coordinates.
   */
  public screenToSnappedTileWorld(
    screenX: number,
    screenY: number
  ): { tileX: number; tileY: number; worldX: number; worldY: number } {
    const rawWorldX = (screenX - this.worldContainer.position.x) / this.zoomLevel;
    const rawWorldY = (screenY - this.worldContainer.position.y) / this.zoomLevel;
    const tileX = Math.floor(rawWorldX / RENDER_TILE_SIZE);
    const tileY = Math.floor(rawWorldY / RENDER_TILE_SIZE);
    return {
      tileX,
      tileY,
      worldX: tileX * RENDER_TILE_SIZE,
      worldY: tileY * RENDER_TILE_SIZE,
    };
  }

  private syncPlacedPrefabsFromStore(prefabs: PlacedWorldPrefab[]): void {
    const activeIds = new Set(prefabs.map((p) => p.id));

    for (const [id, sprites] of this.placedPrefabSprites.entries()) {
      if (!activeIds.has(id)) {
        for (const sprite of sprites) {
          sprite.parent?.removeChild(sprite);
          sprite.destroy({ children: false, texture: false, textureSource: false });
        }
        this.placedPrefabSprites.delete(id);
      }
    }

    for (const entry of prefabs) {
      if (this.placedPrefabSprites.has(entry.id) || !entry.payloadBase64) continue;
      try {
        const buffer = base64ToArrayBuffer(entry.payloadBase64);
        const sprites = this.stampPrefabInWorld(
          buffer,
          entry.worldX,
          entry.worldY,
          entry.anchorZ
        );
        this.placedPrefabSprites.set(entry.id, sprites);
      } catch (err: unknown) {
        console.warn('Skipping invalid persisted placed prefab:', entry.id, err);
      }
    }
  }

  private handleSocialMessage(msg: SocialMessage): void {
    if (this.isDestroyed) return;

    if (msg.type === 'WORLD_INIT') {
      this.teleportTo(msg.pos_x, msg.pos_y, { safeCheck: false });
    } else if (msg.type === 'CharacterActionBroadcast') {
      const visual = this.remotePlayerSprites.get(msg.character_id);
      if (visual) {
        visual.animator.triggerAction(msg.action_id === 1 ? 'interact' : 'wave');
      }
    }
  }

  /**
   * Decodes and instantiates a single-layer or stacked binary prefab relative to character zIndex = 0.
   * Blocks with worldZ <= 0 render below the character; blocks with worldZ > 0 render above the character.
   */
  public stampPrefabInWorld(
    buffer: ArrayBuffer,
    worldX: number,
    worldY: number,
    anchorZOverride?: number
  ): Sprite[] {
    const stacked = StackedPrefabCodec.decodeAny(buffer);
    return StackedPrefabCodec.instantiate(
      stacked,
      worldX,
      worldY,
      this.prefabBelowContainer,
      (id) => this.getAssetTexture(id),
      {
        emptyAssetId: EMPTY_ASSET_ID,
        anchorZOverride,
        resolveContainer: (worldZ) =>
          worldZ > 0 ? this.prefabAboveContainer : this.prefabBelowContainer,
      }
    );
  }

  private clearPlacementPreview(): void {
    const removed = this.prefabPreviewContainer.removeChildren();
    for (const child of removed) {
      child.destroy({ children: false, texture: false, textureSource: false });
    }
  }

  /**
   * Renders a semi-transparent placement preview on prefabPreviewContainer, or clears it when null.
   */
  public updatePlacementPreview(
    prefab: PrefabData | StackedPrefabData | null,
    worldX: number,
    worldY: number,
    anchorZOverride?: number
  ): void {
    this.clearPlacementPreview();
    if (!prefab) return;

    const sprites =
      'layers' in prefab
        ? StackedPrefabCodec.instantiate(
            prefab,
            worldX,
            worldY,
            this.prefabPreviewContainer,
            (id) => this.getAssetTexture(id),
            { emptyAssetId: EMPTY_ASSET_ID, anchorZOverride }
          )
        : PrefabCodec.instantiate(
            prefab,
            worldX,
            worldY,
            this.prefabPreviewContainer,
            (id) => this.getAssetTexture(id),
            { emptyAssetId: EMPTY_ASSET_ID, anchorZOverride }
          );
    for (const sprite of sprites) {
      sprite.alpha = 0.55;
    }
  }

  private loadLocalCharacterTextures(appearance: CharacterAppearance): void {
    if (typeof document === 'undefined') return;
    const hash = appearanceHash(appearance);
    if (hash === this.currentAppearanceHash) return;
    this.currentAppearanceHash = hash;
    void CharacterSpriteBuilder.getTextureSet(appearance)
      .then((textures) => {
        if (this.isDestroyed || this.currentAppearanceHash !== hash) return;
        this.characterTextures = textures;
        this.syncCharacterSpriteFrame();
      })
      .catch((err) => {
        console.warn('Failed to load character textures:', err);
      });
  }

  private syncCharacterSpriteFrame(): void {
    if (!this.characterTextures) return;
    const frames =
      this.characterTextures[this.characterAnimator.state]?.[
        this.characterAnimator.directionRowIndex
      ];
    if (frames && frames.length > 0) {
      this.characterSprite.texture =
        frames[this.characterAnimator.frameIndex % frames.length];
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (this.isEditorOpen) {
      return;
    }

    // Ignore input if user is typing in a text field
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      return;
    }

    if (e.code === 'KeyC' && !e.repeat) {
      useGameStore.getState().toggleDebugOverlay();
      return;
    }
    if (e.code === 'KeyI' && !e.repeat) {
      useGameStore.getState().toggleInspectInsetCulling();
      return;
    }
    if (e.code === 'KeyE' && !e.repeat) {
      this.characterAnimator.triggerAction('interact');
      this.syncCharacterSpriteFrame();
      if (gameSocket.isConnected) {
        gameSocket.sendAction(1);
      } else {
        this.npcSpriteManager.triggerNearbyVillagerWave(this.playerX, this.playerY);
      }
      return;
    }
    if ((e.code === 'KeyG' || e.code === 'Digit1') && !e.repeat) {
      this.characterAnimator.triggerAction('wave');
      this.syncCharacterSpriteFrame();
      if (gameSocket.isConnected) {
        gameSocket.sendAction(2);
      } else {
        this.npcSpriteManager.triggerNearbyVillagerWave(this.playerX, this.playerY);
      }
      return;
    }
    if (e.code === 'KeyP' && !e.repeat) {
      useCharacterAppearanceStore.getState().toggleCharacterEditor();
      return;
    }

    this.keysDown.add(e.code);
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keysDown.delete(e.code);
  }

  /**
   * Ticker update: processes delta-time normalized input, updates camera position,
   * performs loose viewport culling, and renders debug overlay.
   */
  public update(deltaSeconds: number): void {
    if (this.isDestroyed) return;

    this.processMovement(deltaSeconds);
    this.updateRemotePlayers(deltaSeconds);
    this.npcSpriteManager.update(
      deltaSeconds,
      this.playerX,
      this.playerY,
      gameSocket.isConnected
    );
    this.updateCameraAndCulling();
  }

  private processMovement(dt: number): void {
    if (this.isEditorOpen) {
      return;
    }

    let rawDx = 0;
    let rawDy = 0;

    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) rawDy -= 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) rawDy += 1;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) rawDx -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) rawDx += 1;

    const isSprinting = this.keysDown.has('ShiftLeft') || this.keysDown.has('ShiftRight');
    const step = this.predictionController.stepInput(rawDx, rawDy, isSprinting, dt);

    this.playerX = step.renderX;
    this.playerY = step.renderY;

    if (rawDx !== 0 || rawDy !== 0) {
      this.isColliding = step.xBlocked || step.yBlocked;
      this.lastCollider = step.collider;

      // Sync player coordinates with store
      useGameStore.getState().setPlayerCoordinates(this.playerX, this.playerY, RENDER_TILE_SIZE);

      if (gameSocket.isConnected) {
        const dtMs = Math.max(1, Math.min(0xffff, Math.round(dt * 1000)));
        gameSocket.sendInput(step.seq, rawDx, rawDy, isSprinting, dtMs);
      }
    } else {
      this.isColliding = false;
      if (this.predictionController.visualErrorX !== 0 || this.predictionController.visualErrorY !== 0) {
        useGameStore.getState().setPlayerCoordinates(this.playerX, this.playerY, RENDER_TILE_SIZE);
      }
    }

    // Update animated character sprite position and frame
    this.characterAnimator.update(dt, rawDx, rawDy, isSprinting);
    this.characterSprite.position.set(this.playerX, this.playerY);
    this.syncCharacterSpriteFrame();
  }

  /**
   * Handles incoming binary packets from the game server (reconciliation acks & remote player snapshots).
   */
  public handleServerPacket(packet: ServerBinaryPacket): void {
    if (this.isDestroyed) return;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    switch (packet.kind) {
      case 'player_state_ack': {
        const res = this.predictionController.reconcile({
          lastProcessedSeq: packet.lastProcessedSeq,
          posX: packet.posX,
          posY: packet.posY,
        });
        if (res.mode === 'snap') {
          this.playerX = this.predictionController.renderX;
          this.playerY = this.predictionController.renderY;
          if (this.characterSprite) {
            this.characterSprite.position.set(this.playerX, this.playerY);
          }
          useGameStore.getState().setPlayerCoordinates(this.playerX, this.playerY, RENDER_TILE_SIZE);
        }
        break;
      }

      case 'neighbor_movement': {
        this.remoteInterpolator.pushSnapshot(packet.playerId, {
          serverTick: packet.serverTick,
          timestampMs: nowMs,
          posX: packet.posX,
          posY: packet.posY,
          velX: packet.velX,
          velY: packet.velY,
        });
        break;
      }

      case 'entity_despawn': {
        this.remoteInterpolator.removePlayer(packet.entityId);
        const visual = this.remotePlayerSprites.get(packet.entityId);
        if (visual) {
          this.characterContainer.removeChild(visual.sprite);
          visual.sprite.destroy();
          this.remotePlayerSprites.delete(packet.entityId);
        }
        this.npcSpriteManager.removeEntity(packet.entityId);
        break;
      }

      case 'npc_movement': {
        this.npcSpriteManager.pushServerSnapshot(
          packet.entityId,
          packet.entityType,
          packet.stateFlags,
          packet.posX,
          packet.posY,
          packet.velX,
          packet.velY
        );
        break;
      }
    }
  }

  private updateRemotePlayers(dt: number): void {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const remoteAppearances = useCharacterAppearanceStore.getState().remoteAppearances;

    for (const playerId of this.remoteInterpolator.getPlayerIds()) {
      const sample = this.remoteInterpolator.sample(playerId, nowMs);
      if (!sample) continue;

      const appearance =
        remoteAppearances.get(playerId) ?? defaultAppearanceForPlayer(playerId);
      const hash = appearanceHash(appearance);

      let visual = this.remotePlayerSprites.get(playerId);
      if (!visual) {
        const sprite = new Sprite(Texture.EMPTY);
        sprite.anchor.set(0.5, 0.72);
        this.characterContainer.addChild(sprite);
        visual = {
          sprite,
          animator: new CharacterAnimator(),
          textures: null,
          appearanceHash: '',
          loading: false,
        };
        this.remotePlayerSprites.set(playerId, visual);
      }

      if (visual.appearanceHash !== hash) {
        visual.appearanceHash = hash;
        if (typeof document !== 'undefined') {
          visual.loading = true;
          const targetVisual = visual;
          void CharacterSpriteBuilder.getTextureSet(appearance)
            .then((textures) => {
              if (this.isDestroyed || targetVisual.appearanceHash !== hash) return;
              targetVisual.textures = textures;
              targetVisual.loading = false;
            })
            .catch(() => {
              if (targetVisual.appearanceHash === hash) {
                targetVisual.loading = false;
              }
            });
        }
      }

      visual.sprite.position.set(sample.posX, sample.posY);
      const speed = Math.hypot(sample.velX, sample.velY);
      const isSprinting = speed > this.baseSpeed * 1.3;
      visual.animator.update(dt, sample.velX, sample.velY, isSprinting);
      if (visual.textures) {
        const frames =
          visual.textures[visual.animator.state]?.[visual.animator.directionRowIndex];
        if (frames && frames.length > 0) {
          visual.sprite.texture = frames[visual.animator.frameIndex % frames.length];
        }
      }
    }
  }

  /**
   * Teleports player directly to target world coordinate (worldX, worldY).
   * Resolves safe spawn via CollisionEngine when safeCheck is true (default true)
   * to avoid spawning inside water basins, tree trunks, or village house walls.
   * Updates playerX/playerY, character graphics, camera, culling, and syncs to useGameStore.
   */
  public teleportTo(
    worldX: number,
    worldY: number,
    options?: { safeCheck?: boolean }
  ): { x: number; y: number; safeAdjusted: boolean } {
    const safeCheck = options?.safeCheck ?? true;
    let targetX = worldX;
    let targetY = worldY;
    let safeAdjusted = false;

    if (safeCheck && this.collisionEngine) {
      const safe = this.collisionEngine.findSafeSpawn(
        worldX,
        worldY,
        this.playerHalfSize,
        this.playerHalfSize
      );
      if (safe.x !== worldX || safe.y !== worldY) {
        safeAdjusted = true;
      }
      targetX = safe.x;
      targetY = safe.y;
    }

    this.playerX = targetX;
    this.playerY = targetY;
    this.predictionController.resetPosition(targetX, targetY);
    if (this.characterSprite) {
      this.characterSprite.position.set(this.playerX, this.playerY);
    }

    // Sync to zustand game store
    useGameStore.getState().setPlayerCoordinates(this.playerX, this.playerY, RENDER_TILE_SIZE);

    // Refresh camera, sprite pool, and culling bounds
    this.updateCameraAndCulling();

    return { x: targetX, y: targetY, safeAdjusted };
  }

  /**
   * Updates camera position with integer pixel rounding to eliminate tile shimmering,
   * evaluates loose culling bounds, and recycles sprites through the pool.
   */
  public updateCameraAndCulling(): void {
    if (!this.isInitialized || this.isDestroyed) return;

    // Apply zoom scale to world container
    this.worldContainer.scale.set(this.zoomLevel);

    // Center camera on player with integer pixel rounding
    const cameraWorldX = Math.round(this.viewportWidth / 2 - this.playerX * this.zoomLevel);
    const cameraWorldY = Math.round(this.viewportHeight / 2 - this.playerY * this.zoomLevel);
    this.worldContainer.position.set(cameraWorldX, cameraWorldY);

    const insetScale = this.showDebugOverlay && this.inspectInsetCulling ? 0.55 : 1.0;
    const effectiveWidth = (this.viewportWidth / this.zoomLevel) * insetScale;
    const effectiveHeight = (this.viewportHeight / this.zoomLevel) * insetScale;

    // Calculate loose culling bounds
    const bounds = calculateTileBounds(
      this.playerX,
      this.playerY,
      effectiveWidth,
      effectiveHeight,
      RENDER_TILE_SIZE,
      this.bufferMargin
    );

    // Update sprite pool
    this.spritePool.update(bounds, (tx, ty) => getTileAt(tx, ty, this.seed));

    // Update stacked world objects (houses, props, trees, tufts)
    this.updateStackedObjects(bounds);

    // Update active player tile noise telemetry
    const playerTileX = Math.floor(this.playerX / RENDER_TILE_SIZE);
    const playerTileY = Math.floor(this.playerY / RENDER_TILE_SIZE);
    if (
      !this.lastInspectedTile ||
      this.lastInspectedTile.tx !== playerTileX ||
      this.lastInspectedTile.ty !== playerTileY
    ) {
      this.lastInspectedTile = { tx: playerTileX, ty: playerTileY };
      const visual = getNoiseVisualTile(this.worldNoise, playerTileX, playerTileY);
      const village = this.worldNoise.getVillageAt(playerTileX, playerTileY);
      const tree = this.worldNoise.getTreeAt(playerTileX, playerTileY);
      const forest = this.worldNoise.getForestAt(playerTileX, playerTileY);
      useGameStore.getState().setActiveTileNoise({
        tx: playerTileX,
        ty: playerTileY,
        label: visual.label,
        category: visual.category,
        hexColor: visual.hexColor,
        biome: visual.biome,
        isWater: visual.isWater,
        hasTree: !!tree,
        isVillage: !!(village && village.isInside),
        isPlaza: !!(village && village.isPlaza),
        continentalness: this.worldNoise.sampleContinentalness(playerTileX, playerTileY),
        temperature: this.worldNoise.sampleTemperature(playerTileX, playerTileY),
        humidity: this.worldNoise.sampleHumidity(playerTileX, playerTileY),
        erosion: this.worldNoise.sampleErosion(playerTileX, playerTileY),
        forestDensity: forest.density,
        forestZone: forest.zone,
        isCanopy: forest.isCanopy,
        treeMaturity: tree?.maturity,
        villageName: village?.villageName,
        villageDistrict: village?.tileInfo?.district,
        villageBuilding: village?.tileInfo?.house?.model.name,
        villageHousePart: village?.tileInfo?.housePart,
        villageProp: village?.tileInfo?.prop?.label,
        isVillagePavement: village?.tileInfo?.isPavement,
        isColliding: this.isColliding,
        collidedWith: this.lastCollider?.label,
      });
    }

    // Telemetry (push to React store only on change)
    const telemetry = this.spritePool.getTelemetry(bounds);
    if (
      telemetry.visibleCount !== this.lastTelemetry.visibleCount ||
      telemetry.loadedCount !== this.lastTelemetry.loadedCount ||
      telemetry.pooledCount !== this.lastTelemetry.pooledCount ||
      telemetry.totalAllocated !== this.lastTelemetry.totalAllocated
    ) {
      this.lastTelemetry = telemetry;
      useGameStore.getState().setCullingTelemetry(telemetry);
    }

    // Update debug overlay
    this.renderDebugOverlay(bounds);
  }

  private getStackedTexture(desc: StackedSpriteDescriptor): Texture {
    if (desc.sheet === 'plants') {
      return this.unifiedAtlas.getPlantTile(desc.col, desc.row);
    }
    if (desc.sheet === 'structures') {
      return this.unifiedAtlas.getStructureTile(desc.col, desc.row);
    }
    return this.unifiedAtlas.getPropTile(desc.col, desc.row);
  }

  private recycleLayerMap(
    active: Map<string, Sprite>,
    free: Sprite[],
    desiredKeys?: Set<string>
  ): void {
    for (const [key, sprite] of active.entries()) {
      if (!desiredKeys || !desiredKeys.has(key)) {
        sprite.visible = false;
        active.delete(key);
        free.push(sprite);
      }
    }
  }

  private clearStackedPools(): void {
    this.recycleLayerMap(this.stackedBelowActive, this.stackedBelowFree);
    this.recycleLayerMap(this.stackedAboveActive, this.stackedAboveFree);
  }

  private updateStackedObjects(bounds: TileBounds): void {
    if (this.showNoiseColors) {
      this.clearStackedPools();
      return;
    }

    const descriptors = collectStackedObjectsInBounds(this.worldNoise, bounds, RENDER_TILE_SIZE);
    this.desiredBelowKeys.clear();
    this.desiredAboveKeys.clear();

    for (const desc of descriptors) {
      if (desc.layer === 'below') {
        this.desiredBelowKeys.add(desc.key);
      } else {
        this.desiredAboveKeys.add(desc.key);
      }
    }

    this.recycleLayerMap(this.stackedBelowActive, this.stackedBelowFree, this.desiredBelowKeys);
    this.recycleLayerMap(this.stackedAboveActive, this.stackedAboveFree, this.desiredAboveKeys);

    for (const desc of descriptors) {
      const isBelow = desc.layer === 'below';
      const active = isBelow ? this.stackedBelowActive : this.stackedAboveActive;
      if (active.has(desc.key)) continue;

      const free = isBelow ? this.stackedBelowFree : this.stackedAboveFree;
      const container = isBelow ? this.prefabBelowContainer : this.prefabAboveContainer;
      let sprite = free.pop();
      if (!sprite) {
        sprite = new Sprite();
        container.addChild(sprite);
      }
      sprite.texture = this.getStackedTexture(desc);
      sprite.scale.set(RENDER_SCALE);
      sprite.position.set(desc.worldX, desc.worldY);
      sprite.zIndex = desc.zIndex;
      sprite.visible = true;
      active.set(desc.key, sprite);
    }
  }

  private renderDebugOverlay(bounds: TileBounds): void {
    this.debugGraphics.clear();
    if (!this.showDebugOverlay) return;

    // 1. Draw Visible Viewport Bounds in Green
    const visLeft = bounds.minVisX * RENDER_TILE_SIZE;
    const visTop = bounds.minVisY * RENDER_TILE_SIZE;
    const visWidth = (bounds.maxVisX - bounds.minVisX + 1) * RENDER_TILE_SIZE;
    const visHeight = (bounds.maxVisY - bounds.minVisY + 1) * RENDER_TILE_SIZE;

    this.debugGraphics.rect(visLeft, visTop, visWidth, visHeight);
    this.debugGraphics.stroke({ color: 0x22c55e, width: 3, alpha: 0.9 });

    // 2. Draw Preload Buffer Bounds in Amber/Orange
    const bufLeft = bounds.minBufX * RENDER_TILE_SIZE;
    const bufTop = bounds.minBufY * RENDER_TILE_SIZE;
    const bufWidth = (bounds.maxBufX - bounds.minBufX + 1) * RENDER_TILE_SIZE;
    const bufHeight = (bounds.maxBufY - bounds.minBufY + 1) * RENDER_TILE_SIZE;

    this.debugGraphics.rect(bufLeft, bufTop, bufWidth, bufHeight);
    this.debugGraphics.stroke({ color: 0xf59e0b, width: 2, alpha: 0.8 });

    // 3. Draw Player Collision Hitbox AABB
    const hw = this.playerHalfSize;
    const hh = this.playerHalfSize;
    this.debugGraphics.rect(this.playerX - hw, this.playerY - hh, hw * 2, hh * 2);
    this.debugGraphics.stroke({
      color: this.isColliding ? 0xef4444 : 0x22c55e,
      width: 2,
      alpha: 1.0,
    });

    // 4. Center crosshair at player position
    this.debugGraphics.moveTo(this.playerX - 10, this.playerY);
    this.debugGraphics.lineTo(this.playerX + 10, this.playerY);
    this.debugGraphics.moveTo(this.playerX, this.playerY - 10);
    this.debugGraphics.lineTo(this.playerX, this.playerY + 10);
    this.debugGraphics.stroke({ color: 0xffffff, width: 1.5, alpha: 0.9 });

    // 5. Draw Solid Colliders in Viewport Bounds
    const viewAABB: AABB = {
      minX: bounds.minVisX * RENDER_TILE_SIZE,
      minY: bounds.minVisY * RENDER_TILE_SIZE,
      maxX: (bounds.maxVisX + 1) * RENDER_TILE_SIZE,
      maxY: (bounds.maxVisY + 1) * RENDER_TILE_SIZE,
    };
    const colliders = this.collisionEngine.getCollidersInArea(viewAABB);
    for (const c of colliders) {
      const w = c.aabb.maxX - c.aabb.minX;
      const h = c.aabb.maxY - c.aabb.minY;
      this.debugGraphics.rect(c.aabb.minX, c.aabb.minY, w, h);
      const color =
        c.type === 'water'
          ? 0x3b82f6
          : c.type === 'tree_trunk'
            ? 0x22c55e
            : c.type === 'house_wall' || c.type === 'house_roof'
              ? 0xf97316
              : 0x06b6d4;
      this.debugGraphics.stroke({ color, width: 1.5, alpha: 0.75 });
    }
  }

  public resize(width: number, height: number): void {
    this.viewportWidth = width;
    this.viewportHeight = height;
    this.updateCameraAndCulling();
  }

  public getTelemetry(): CullingTelemetry {
    const insetScale = this.showDebugOverlay && this.inspectInsetCulling ? 0.55 : 1.0;
    const bounds = calculateTileBounds(
      this.playerX,
      this.playerY,
      this.viewportWidth * insetScale,
      this.viewportHeight * insetScale,
      RENDER_TILE_SIZE,
      this.bufferMargin
    );
    return this.spritePool.getTelemetry(bounds);
  }

  public destroy(): void {
    if (this.isDestroyed) return;
    this.isDestroyed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.boundKeyDown);
      window.removeEventListener('keyup', this.boundKeyUp);
      window.removeEventListener('blur', this.boundBlur);
    }
    if (this.storeUnsubscribe) {
      this.storeUnsubscribe();
      this.storeUnsubscribe = null;
    }
    if (this.appearanceUnsubscribe) {
      this.appearanceUnsubscribe();
      this.appearanceUnsubscribe = null;
    }
    if (this.prefabStoreUnsubscribe) {
      this.prefabStoreUnsubscribe();
      this.prefabStoreUnsubscribe = null;
    }
    if (this.socialUnsubscribe) {
      this.socialUnsubscribe();
      this.socialUnsubscribe = null;
    }
    this.placedPrefabSprites.clear();
    this.clearPlacementPreview();
    this.npcSpriteManager.clearAll();
    this.remotePlayerSprites.clear();
    this.remoteInterpolator.clear();
    this.spritePool.clear();
    this.clearStackedPools();
    this.tilesetManager.destroy();
    this.unifiedAtlas.destroy();
    this.assetLibrary.destroy();
    this.worldContainer.destroy({ children: true });
  }
}
