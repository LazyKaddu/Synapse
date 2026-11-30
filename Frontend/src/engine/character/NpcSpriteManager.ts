import { Container, ImageSource, Rectangle, Sprite, Texture } from 'pixi.js';
import { CharacterAnimator } from './CharacterAnimator.ts';
import { DIRECTIONS_8, type Direction8 } from './characterTypes.ts';
import { RENDER_TILE_SIZE } from '../procedural/worldGen.ts';
import { WorldNoise } from '../procedural/worldNoise.ts';

export type NpcAnimName = 'idle' | 'move' | 'wave';

interface SpeciesMeta {
  key: string;
  frameSize: number;
  layer: 'ground' | 'water' | 'air';
  speed: number;
  hasWave: boolean;
}

const SPECIES_BY_TYPE: Record<number, SpeciesMeta> = {
  1: { key: 'villager', frameSize: 64, layer: 'ground', speed: 58, hasWave: true },
  2: { key: 'cat', frameSize: 48, layer: 'ground', speed: 72, hasWave: false },
  3: { key: 'dog', frameSize: 48, layer: 'ground', speed: 85, hasWave: false },
  4: { key: 'fish', frameSize: 48, layer: 'water', speed: 62, hasWave: false },
  5: { key: 'dolphin', frameSize: 64, layer: 'water', speed: 115, hasWave: false },
  6: { key: 'wolf', frameSize: 48, layer: 'ground', speed: 105, hasWave: false },
  7: { key: 'sheep', frameSize: 48, layer: 'ground', speed: 48, hasWave: false },
  8: { key: 'rabbit', frameSize: 48, layer: 'ground', speed: 92, hasWave: false },
  9: { key: 'parrot', frameSize: 48, layer: 'air', speed: 120, hasWave: false },
  10: { key: 'songbird', frameSize: 48, layer: 'air', speed: 130, hasWave: false },
};

const VILLAGER_TINTS = [0xffffff, 0xbae6fd, 0xfde68a, 0xbbf7d0, 0xfbcfe8, 0xddd6fe];

type NpcTextureMap = Record<NpcAnimName, Texture[][] | null>;

interface ActiveNpcVisual {
  entityId: number;
  entityType: number;
  sprite: Sprite;
  direction: Direction8;
  anim: NpcAnimName;
  frameIdx: number;
  elapsed: number;
  posX: number;
  posY: number;
  targetX: number;
  targetY: number;
  velX: number;
  velY: number;
  stateFlags: number;
  lastServerMs: number;
  // Offline local-preview fallback fields
  pauseRemaining: number;
  waveRemaining: number;
  homeChunkKey: string;
}

export class NpcSpriteManager {
  private readonly groundContainer: Container;
  private readonly airContainer: Container;
  private readonly npcs = new Map<number, ActiveNpcVisual>();
  private readonly textureCache = new Map<string, Promise<NpcTextureMap>>();
  private readonly loadedTextures = new Map<string, NpcTextureMap>();
  private readonly localChunks = new Set<string>();
  private worldNoise: WorldNoise;
  private readonly chunkSize = 1024;

  constructor(groundContainer: Container, airContainer: Container, worldNoise: WorldNoise) {
    this.groundContainer = groundContainer;
    this.airContainer = airContainer;
    this.worldNoise = worldNoise;
  }

  public setWorldNoise(worldNoise: WorldNoise): void {
    this.worldNoise = worldNoise;
    this.clearAll();
  }

  private loadSpeciesTextures(meta: SpeciesMeta): Promise<NpcTextureMap> {
    const existing = this.textureCache.get(meta.key);
    if (existing) return existing;

    const loadStrip = (anim: NpcAnimName, frames: number): Promise<Texture[][] | null> => {
      if (typeof document === 'undefined') return Promise.resolve(null);
      return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const source = new ImageSource({ resource: img, scaleMode: 'nearest' });
          const grid: Texture[][] = [];
          for (let d = 0; d < DIRECTIONS_8.length; d++) {
            const row: Texture[] = [];
            for (let f = 0; f < frames; f++) {
              row.push(
                new Texture({
                  source,
                  frame: new Rectangle(
                    f * meta.frameSize,
                    d * meta.frameSize,
                    meta.frameSize,
                    meta.frameSize
                  ),
                })
              );
            }
            grid.push(row);
          }
          resolve(grid);
        };
        img.onerror = () => resolve(null);
        img.src = `/npcs/${meta.key}/${anim}.png`;
      });
    };

    const p = (async () => {
      const [idle, move, wave] = await Promise.all([
        loadStrip('idle', 4),
        loadStrip('move', 6),
        meta.hasWave ? loadStrip('wave', 4) : Promise.resolve(null),
      ]);
      const result: NpcTextureMap = { idle, move, wave };
      this.loadedTextures.set(meta.key, result);
      return result;
    })();

    this.textureCache.set(meta.key, p);
    return p;
  }

  private ensureVisual(
    entityId: number,
    entityType: number,
    posX: number,
    posY: number,
    homeChunkKey = ''
  ): ActiveNpcVisual | null {
    const existing = this.npcs.get(entityId);
    if (existing) return existing;

    const meta = SPECIES_BY_TYPE[entityType];
    if (!meta) return null;

    const sprite = new Sprite(Texture.EMPTY);
    sprite.anchor.set(0.5, meta.layer === 'air' ? 0.5 : 0.72);
    sprite.position.set(posX, posY);
    if (entityType === 1) {
      sprite.tint = VILLAGER_TINTS[Math.abs(entityId) % VILLAGER_TINTS.length];
    }

    const parent = meta.layer === 'air' ? this.airContainer : this.groundContainer;
    parent.addChild(sprite);
    if (typeof document !== 'undefined') {
      void this.loadSpeciesTextures(meta);
    }

    const visual: ActiveNpcVisual = {
      entityId,
      entityType,
      sprite,
      direction: 'S',
      anim: 'idle',
      frameIdx: 0,
      elapsed: 0,
      posX,
      posY,
      targetX: posX,
      targetY: posY,
      velX: 0,
      velY: 0,
      stateFlags: 0,
      lastServerMs: typeof performance !== 'undefined' ? performance.now() : Date.now(),
      pauseRemaining: 0.5,
      waveRemaining: 0,
      homeChunkKey,
    };
    this.npcs.set(entityId, visual);
    return visual;
  }

  public pushServerSnapshot(
    entityId: number,
    entityType: number,
    stateFlags: number,
    posX: number,
    posY: number,
    velX: number,
    velY: number
  ): void {
    const v = this.ensureVisual(entityId, entityType, posX, posY);
    if (!v) return;
    v.targetX = posX;
    v.targetY = posY;
    v.velX = velX;
    v.velY = velY;
    v.stateFlags = stateFlags;
    v.lastServerMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  }

  public removeEntity(entityId: number): void {
    const v = this.npcs.get(entityId);
    if (!v) return;
    v.sprite.parent?.removeChild(v.sprite);
    v.sprite.destroy();
    this.npcs.delete(entityId);
  }

  public triggerNearbyVillagerWave(playerX: number, playerY: number, radius = 160): void {
    const rSq = radius * radius;
    for (const v of this.npcs.values()) {
      if (v.entityType !== 1) continue;
      const dx = v.posX - playerX;
      const dy = v.posY - playerY;
      if (dx * dx + dy * dy <= rSq) {
        v.waveRemaining = 1.4;
      }
    }
  }

  private isValidLocalPos(entityType: number, wx: number, wy: number): boolean {
    const meta = SPECIES_BY_TYPE[entityType];
    if (!meta) return false;
    if (meta.layer === 'air') return true;
    const tx = Math.floor(wx / RENDER_TILE_SIZE);
    const ty = Math.floor(wy / RENDER_TILE_SIZE);
    const isWater = this.worldNoise.isWaterAt(tx, ty);
    if (meta.layer === 'water') return isWater;
    if (isWater) return false;
    const village = this.worldNoise.getVillageAt(tx, ty);
    if (village?.isInside) {
      const tile = village.tileInfo;
      return !tile?.housePart && !tile?.prop;
    }
    if (entityType <= 3) return false; // villager/cat/dog stay in village
    return this.worldNoise.getTreeAt(tx, ty) === null;
  }

  private populateOfflineChunk(cx: number, cy: number): void {
    const key = `${cx},${cy}`;
    if (this.localChunks.has(key)) return;
    this.localChunks.add(key);

    const startTx = Math.floor((cx * this.chunkSize) / RENDER_TILE_SIZE);
    const startTy = Math.floor((cy * this.chunkSize) / RENDER_TILE_SIZE);
    const tilesPerChunk = Math.floor(this.chunkSize / RENDER_TILE_SIZE);

    const water: Array<[number, number]> = [];
    const village: Array<[number, number]> = [];
    const forest: Array<[number, number]> = [];

    for (let dy = 0; dy < tilesPerChunk; dy += 2) {
      for (let dx = 0; dx < tilesPerChunk; dx += 2) {
        const tx = startTx + dx;
        const ty = startTy + dy;
        const wx = (tx + 0.5) * RENDER_TILE_SIZE;
        const wy = (ty + 0.5) * RENDER_TILE_SIZE;
        if (this.worldNoise.isWaterAt(tx, ty)) {
          water.push([wx, wy]);
        } else if (this.worldNoise.getVillageAt(tx, ty)) {
          if (this.isValidLocalPos(1, wx, wy)) village.push([wx, wy]);
        } else if (this.isValidLocalPos(7, wx, wy)) {
          forest.push([wx, wy]);
        }
      }
    }

    let idx = 0;
    const spawn = (entityType: number, pt: [number, number]) => {
      const id = (0x80000000 | (((cx * 73856093) ^ (cy * 19349663) ^ idx++) & 0x7fffffff)) >>> 0;
      const v = this.ensureVisual(id, entityType, pt[0], pt[1], key);
      if (v) {
        v.targetX = pt[0] + (Math.random() - 0.5) * 180;
        v.targetY = pt[1] + (Math.random() - 0.5) * 180;
      }
    };

    if (village.length > 0) {
      spawn(1, village[0]);
      if (village.length > 1) spawn(1, village[Math.floor(village.length / 2)]);
      spawn(2, village[village.length - 1]);
      spawn(3, village[Math.floor(village.length / 3)]);
    }
    if (water.length >= 2) {
      spawn(4, water[0]);
      if (water.length >= 4) spawn(5, water[Math.floor(water.length / 2)]);
    }
    if (forest.length >= 4) {
      spawn(7, forest[0]);
      spawn(6, forest[Math.floor(forest.length / 2)]);
      spawn(8, forest[forest.length - 1]);
    }
    if (village.length > 0 || forest.length > 0) {
      const mid: [number, number] = [
        cx * this.chunkSize + this.chunkSize * 0.5,
        cy * this.chunkSize + this.chunkSize * 0.5,
      ];
      spawn((cx + cy) % 2 === 0 ? 9 : 10, mid);
    }
  }

  public update(dt: number, playerX: number, playerY: number, isConnected: boolean): void {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    if (!isConnected) {
      // Offline local-preview fallback around player's active chunks
      const pcx = Math.floor(playerX / this.chunkSize);
      const pcy = Math.floor(playerY / this.chunkSize);
      const activeKeys = new Set<string>();
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          activeKeys.add(`${pcx + dx},${pcy + dy}`);
          this.populateOfflineChunk(pcx + dx, pcy + dy);
        }
      }
      for (const [id, v] of this.npcs) {
        if (v.homeChunkKey && !activeKeys.has(v.homeChunkKey)) {
          this.removeEntity(id);
        }
      }
      for (const k of this.localChunks) {
        if (!activeKeys.has(k)) this.localChunks.delete(k);
      }
    }

    for (const [id, v] of this.npcs) {
      const meta = SPECIES_BY_TYPE[v.entityType];
      if (!meta) continue;

      if (isConnected) {
        if (nowMs - v.lastServerMs > 8000) {
          this.removeEntity(id);
          continue;
        }
        // Smooth interpolation toward server snapshot
        const blend = Math.min(1, dt * 10);
        v.posX += (v.targetX - v.posX) * blend;
        v.posY += (v.targetY - v.posY) * blend;
      } else {
        // Offline local-preview wander AI
        if (v.waveRemaining > 0) {
          v.waveRemaining = Math.max(0, v.waveRemaining - dt);
          v.velX = 0;
          v.velY = 0;
          v.stateFlags = v.waveRemaining > 0 ? 1 : 0;
        } else if (v.pauseRemaining > 0) {
          v.pauseRemaining = Math.max(0, v.pauseRemaining - dt);
          v.velX = 0;
          v.velY = 0;
        } else {
          const dx = v.targetX - v.posX;
          const dy = v.targetY - v.posY;
          const dist = Math.hypot(dx, dy);
          if (dist < 8) {
            v.pauseRemaining = 1 + Math.random() * 2;
            v.targetX = v.posX + (Math.random() - 0.5) * 260;
            v.targetY = v.posY + (Math.random() - 0.5) * 260;
            v.velX = 0;
            v.velY = 0;
          } else {
            const vx = (dx / dist) * meta.speed;
            const vy = (dy / dist) * meta.speed;
            const nx = v.posX + vx * dt;
            const ny = v.posY + vy * dt;
            if (this.isValidLocalPos(v.entityType, nx, ny)) {
              v.posX = nx;
              v.posY = ny;
              v.velX = vx;
              v.velY = vy;
            } else {
              v.targetX = v.posX + (Math.random() - 0.5) * 200;
              v.targetY = v.posY + (Math.random() - 0.5) * 200;
              v.velX = 0;
              v.velY = 0;
            }
          }
        }
      }

      v.sprite.position.set(v.posX, v.posY);

      const isMoving = Math.hypot(v.velX, v.velY) > 1.0;
      if (isMoving) {
        v.direction = CharacterAnimator.vectorToDirection(v.velX, v.velY, v.direction);
      }

      const nextAnim: NpcAnimName =
        v.stateFlags === 1 && meta.hasWave ? 'wave' : isMoving ? 'move' : 'idle';
      if (v.anim !== nextAnim) {
        v.anim = nextAnim;
        v.frameIdx = 0;
        v.elapsed = 0;
      }

      const fps = v.anim === 'move' ? 9 : 5;
      const frameCount = v.anim === 'move' ? 6 : 4;
      v.elapsed += dt;
      while (v.elapsed >= 1 / fps) {
        v.elapsed -= 1 / fps;
        v.frameIdx = (v.frameIdx + 1) % frameCount;
      }

      const texMap = this.loadedTextures.get(meta.key);
      const grid = texMap?.[v.anim] ?? texMap?.idle;
      if (grid) {
        const dirRow = DIRECTIONS_8.indexOf(v.direction);
        const frames = grid[dirRow];
        if (frames && frames.length > 0) {
          v.sprite.texture = frames[v.frameIdx % frames.length];
        }
      }
    }
  }

  public clearAll(): void {
    for (const id of Array.from(this.npcs.keys())) {
      this.removeEntity(id);
    }
    this.localChunks.clear();
  }
}
