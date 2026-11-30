/**
 * Deterministic 8-Directional Pixel-Art NPC & Animal Sprite-Strip Generator
 *
 * Generates separate horizontal sprite-strip PNGs (8 rows for S, SW, W, NW, N, NE, E, SE)
 * under Frontend/public/npcs/{species}/:
 *   - villager (64x64): idle.png, move.png, wave.png
 *   - dolphin (64x64): idle.png, move.png
 *   - cat, dog, fish, wolf, sheep, rabbit, parrot, songbird (48x48): idle.png, move.png
 *
 * Run: node --experimental-strip-types scripts/generate-npc-sprites.ts
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DIRECTIONS = ['S', 'SW', 'W', 'NW', 'N', 'NE', 'E', 'SE'] as const;
type Direction8 = (typeof DIRECTIONS)[number];

type NpcSpeciesKey =
  | 'villager'
  | 'cat'
  | 'dog'
  | 'fish'
  | 'dolphin'
  | 'wolf'
  | 'sheep'
  | 'rabbit'
  | 'parrot'
  | 'songbird';

type RGBA = readonly [number, number, number, number];

const OUTLINE: RGBA = [20, 20, 30, 255];
const SHADOW_FLOOR: RGBA = [15, 23, 42, 65];
const WATER_RIPPLE: RGBA = [186, 230, 253, 180];
const EYE_DARK: RGBA = [15, 23, 42, 255];

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(
      raw,
      y * (stride + 1) + 1
    );
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

class PixelCanvas {
  public readonly width: number;
  public readonly height: number;
  public readonly data: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
  }

  public setPixel(x: number, y: number, c: RGBA): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height || c[3] === 0) return;
    const idx = (iy * this.width + ix) * 4;
    if (c[3] < 255 && this.data[idx + 3] > 0) {
      const a = c[3] / 255;
      const inv = 1 - a;
      this.data[idx] = Math.round(c[0] * a + this.data[idx] * inv);
      this.data[idx + 1] = Math.round(c[1] * a + this.data[idx + 1] * inv);
      this.data[idx + 2] = Math.round(c[2] * a + this.data[idx + 2] * inv);
      this.data[idx + 3] = Math.min(255, Math.round(c[3] + this.data[idx + 3] * inv));
      return;
    }
    this.data[idx] = c[0];
    this.data[idx + 1] = c[1];
    this.data[idx + 2] = c[2];
    this.data[idx + 3] = c[3];
  }

  public getPixel(x: number, y: number): [number, number, number, number] {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return [0, 0, 0, 0];
    const idx = (y * this.width + x) * 4;
    return [this.data[idx], this.data[idx + 1], this.data[idx + 2], this.data[idx + 3]];
  }

  public fillRect(x: number, y: number, w: number, h: number, c: RGBA): void {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        this.setPixel(x + dx, y + dy, c);
      }
    }
  }

  public fillEllipse(cx: number, cy: number, rx: number, ry: number, c: RGBA): void {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const nx = (x - cx) / rx;
        const ny = (y - cy) / ry;
        if (nx * nx + ny * ny <= 1.0) this.setPixel(x, y, c);
      }
    }
  }

  public applyOutline(): void {
    const out: Array<[number, number]> = [];
    for (let y = 1; y < this.height - 1; y++) {
      for (let x = 1; x < this.width - 1; x++) {
        if (this.getPixel(x, y)[3] > 200) continue;
        const n = [
          this.getPixel(x - 1, y)[3],
          this.getPixel(x + 1, y)[3],
          this.getPixel(x, y - 1)[3],
          this.getPixel(x, y + 1)[3],
        ];
        if (n.some((a) => a === 255)) out.push([x, y]);
      }
    }
    for (const [x, y] of out) this.setPixel(x, y, OUTLINE);
  }

  public blitFrame(frame: PixelCanvas, destX: number, destY: number): void {
    for (let y = 0; y < frame.height; y++) {
      for (let x = 0; x < frame.width; x++) {
        const p = frame.getPixel(x, y);
        if (p[3] > 0) this.setPixel(destX + x, destY + y, p);
      }
    }
  }
}

function getFacingVector(dir: Direction8): { fx: number; fy: number } {
  switch (dir) {
    case 'S': return { fx: 0, fy: 1 };
    case 'SW': return { fx: -0.7, fy: 0.7 };
    case 'W': return { fx: -1, fy: 0 };
    case 'NW': return { fx: -0.7, fy: -0.7 };
    case 'N': return { fx: 0, fy: -1 };
    case 'NE': return { fx: 0.7, fy: -0.7 };
    case 'E': return { fx: 1, fy: 0 };
    case 'SE': return { fx: 0.7, fy: 0.7 };
  }
}

function drawVillagerFrame(
  dir: Direction8,
  anim: 'idle' | 'move' | 'wave',
  frameIdx: number
): PixelCanvas {
  const c = new PixelCanvas(64, 64);
  const { fx, fy } = getFacingVector(dir);
  const isBack = fy < -0.3;
  const isSide = Math.abs(fx) > 0.85;
  const flipX = fx < 0 ? -1 : 1;

  const bob =
    anim === 'idle'
      ? [0, 1, 1, 0][frameIdx % 4]
      : anim === 'move'
        ? Math.round(Math.sin((frameIdx / 6) * Math.PI * 2) * 1.5)
        : frameIdx % 2 === 1
          ? -1
          : 0;
  const legSwing = anim === 'move' ? Math.round(Math.sin((frameIdx / 6) * Math.PI * 2) * 3) : 0;
  const waveRaise = anim === 'wave' ? [4, 7, 5, 7][frameIdx % 4] : 0;

  c.fillEllipse(32, 56, 11, 4, SHADOW_FLOOR);

  const cx = 32;
  const baseY = 13 + bob;
  const skin: RGBA = [240, 192, 152, 255];
  const tunic: RGBA = [216, 224, 232, 255]; // neutral white/cream so runtime tinting works cleanly
  const tunicLo: RGBA = [168, 178, 192, 255];
  const apron: RGBA = [146, 98, 56, 255];
  const hair: RGBA = [110, 68, 36, 255];

  // Legs & boots
  c.fillRect(cx - 5, baseY + 31 + legSwing, 4, 10, [68, 64, 60, 255]);
  c.fillRect(cx + 1, baseY + 31 - legSwing, 4, 10, [68, 64, 60, 255]);

  // Torso tunic + apron
  const tw = isSide ? 11 : 15;
  c.fillRect(cx - Math.floor(tw / 2), baseY + 18, tw, 14, tunic);
  c.fillRect(cx - Math.floor(tw / 2), baseY + 28, tw, 4, tunicLo);
  if (fy >= -0.2) {
    c.fillRect(cx - 4, baseY + 21, 8, 11, apron);
  }

  // Arms
  c.fillRect(cx - Math.floor(tw / 2) - 3, baseY + 19 - legSwing, 3, 9, tunicLo);
  c.fillRect(cx + Math.floor(tw / 2), baseY + 19 + legSwing - waveRaise, 3, 9, tunicLo);
  c.fillRect(cx + Math.floor(tw / 2), baseY + 26 + legSwing - waveRaise, 3, 3, skin);

  // Head
  c.fillEllipse(cx, baseY + 10, 8.5, 8.5, skin);
  c.fillEllipse(cx, baseY + 5, 9, 4, hair);
  if (isBack) {
    c.fillEllipse(cx, baseY + 9, 9, 7, hair);
  } else {
    const ex = Math.round(fx * 3);
    c.fillRect(cx - 4 + ex, baseY + 10, 2, 2, EYE_DARK);
    c.fillRect(cx + 2 + ex, baseY + 10, 2, 2, EYE_DARK);
  }

  // Straw/villager hat brim
  c.fillEllipse(cx, baseY + 4, 11, 3, [217, 167, 74, 255]);
  c.fillEllipse(cx, baseY + 2, 7, 3, [234, 189, 98, 255]);
  if (isSide) {
    c.fillRect(cx + flipX * 5, baseY + 3, 4, 2, [180, 130, 48, 255]);
  }

  c.applyOutline();
  return c;
}

function drawQuadrupedFrame(
  species: 'cat' | 'dog' | 'wolf' | 'sheep' | 'rabbit',
  dir: Direction8,
  anim: 'idle' | 'move',
  frameIdx: number
): PixelCanvas {
  const c = new PixelCanvas(48, 48);
  const { fx, fy } = getFacingVector(dir);
  const isSide = Math.abs(fx) > 0.4;
  const flipX = fx < 0 ? -1 : 1;
  const phase = anim === 'move' ? (frameIdx / 6) * Math.PI * 2 : (frameIdx / 4) * Math.PI * 2;
  const stride = anim === 'move' ? Math.round(Math.sin(phase) * 3) : 0;
  const hop = species === 'rabbit' && anim === 'move' ? -Math.abs(Math.round(Math.sin(phase) * 4)) : 0;
  const bob = anim === 'idle' ? [0, 1, 1, 0][frameIdx % 4] : hop;

  const palettes: Record<typeof species, { body: RGBA; hi: RGBA; lo: RGBA; ear: RGBA }> = {
    cat: { body: [245, 158, 66, 255], hi: [253, 186, 116, 255], lo: [194, 108, 36, 255], ear: [251, 146, 60, 255] },
    dog: { body: [180, 120, 72, 255], hi: [212, 156, 108, 255], lo: [130, 82, 46, 255], ear: [108, 66, 36, 255] },
    wolf: { body: [130, 140, 156, 255], hi: [176, 186, 200, 255], lo: [82, 92, 108, 255], ear: [100, 110, 126, 255] },
    sheep: { body: [241, 245, 249, 255], hi: [255, 255, 255, 255], lo: [203, 213, 225, 255], ear: [51, 65, 85, 255] },
    rabbit: { body: [226, 214, 198, 255], hi: [248, 240, 230, 255], lo: [178, 162, 146, 255], ear: [244, 164, 184, 255] },
  };
  const pal = palettes[species];

  c.fillEllipse(24, 37, species === 'rabbit' ? 7 : 10, 3.5, SHADOW_FLOOR);

  const cx = 24;
  const cy = 26 + bob;
  const bodyRx = species === 'rabbit' ? 6 : species === 'wolf' ? 10 : 8.5;
  const bodyRy = species === 'sheep' ? 7.5 : 5.5;

  // Tail
  const tailWag = Math.round(Math.sin(phase * 2) * 2);
  const tx = cx - Math.round(fx * (bodyRx + 2));
  const ty = cy - 2 + tailWag;
  if (species === 'sheep' || species === 'rabbit') {
    c.fillEllipse(tx, ty, 3, 3, pal.hi);
  } else {
    c.fillRect(tx - 1, ty - 4, 3, 6, pal.lo);
  }

  // Legs
  const legH = species === 'rabbit' ? 4 : 6;
  c.fillRect(cx - 5 + stride, cy + 3, 3, legH, pal.lo);
  c.fillRect(cx + 2 - stride, cy + 3, 3, legH, pal.lo);

  // Body
  c.fillEllipse(cx, cy, isSide ? bodyRx : bodyRx - 2, bodyRy, pal.body);
  c.fillEllipse(cx - 1, cy - 2, isSide ? bodyRx * 0.6 : bodyRx * 0.5, bodyRy * 0.5, pal.hi);

  // Head
  const hx = cx + Math.round(fx * (species === 'rabbit' ? 4 : 7));
  const hy = cy - 5 + Math.round(fy * 2);
  const headR = species === 'sheep' ? 5 : 5.5;
  c.fillEllipse(hx, hy, headR, headR - 0.5, species === 'sheep' ? pal.ear : pal.body);

  // Ears
  if (species === 'rabbit') {
    c.fillRect(hx - 3, hy - 10, 2, 6, pal.body);
    c.fillRect(hx + 1, hy - 10, 2, 6, pal.body);
    c.fillRect(hx - 2, hy - 9, 1, 4, pal.ear);
  } else if (species === 'dog') {
    c.fillRect(hx - 5, hy - 2, 2, 5, pal.ear);
    c.fillRect(hx + 3, hy - 2, 2, 5, pal.ear);
  } else {
    c.fillRect(hx - 4, hy - 6, 2, 3, pal.ear);
    c.fillRect(hx + 2, hy - 6, 2, 3, pal.ear);
  }

  // Eyes (if not facing straight North)
  if (fy > -0.4) {
    c.setPixel(hx - 2 + flipX, hy, EYE_DARK);
    c.setPixel(hx + 2 + flipX, hy, EYE_DARK);
  }

  c.applyOutline();
  return c;
}

function drawAquaticFrame(
  species: 'fish' | 'dolphin',
  dir: Direction8,
  anim: 'idle' | 'move',
  frameIdx: number
): PixelCanvas {
  const size = species === 'dolphin' ? 64 : 48;
  const c = new PixelCanvas(size, size);
  const { fx, fy } = getFacingVector(dir);
  const phase = (frameIdx / (anim === 'move' ? 6 : 4)) * Math.PI * 2;
  const wiggle = Math.round(Math.sin(phase) * (anim === 'move' ? 3 : 1));
  const cx = size / 2;
  const cy = size / 2 + (species === 'dolphin' && anim === 'move' ? Math.round(Math.cos(phase) * 2) : 0);

  // Water ripple ring
  c.fillEllipse(cx, cy + 5, species === 'dolphin' ? 14 : 9, 4, WATER_RIPPLE);

  const body: RGBA = species === 'dolphin' ? [56, 152, 216, 255] : [249, 115, 22, 255];
  const hi: RGBA = species === 'dolphin' ? [125, 211, 252, 255] : [253, 186, 116, 255];
  const belly: RGBA = species === 'dolphin' ? [224, 242, 254, 255] : [254, 215, 170, 255];

  const rx = species === 'dolphin' ? 13 : 8;
  const ry = species === 'dolphin' ? 6 : 4.5;

  // Tail fin
  const tx = cx - Math.round(fx * (rx + 3));
  const ty = cy - Math.round(fy * 3) + wiggle;
  c.fillEllipse(tx, ty, 4, 4, body);

  // Main body
  c.fillEllipse(cx, cy, Math.abs(fx) > 0.3 ? rx : 6, ry, body);
  c.fillEllipse(cx, cy - 2, Math.abs(fx) > 0.3 ? rx * 0.6 : 4, ry * 0.4, hi);
  c.fillEllipse(cx, cy + 2, Math.abs(fx) > 0.3 ? rx * 0.6 : 4, ry * 0.35, belly);

  // Dorsal fin for dolphin
  if (species === 'dolphin') {
    c.fillRect(cx - 2, cy - ry - 4, 4, 5, body);
  }

  // Eye
  if (fy > -0.6) {
    c.setPixel(cx + Math.round(fx * 5), cy - 1, EYE_DARK);
  }

  c.applyOutline();
  return c;
}

function drawBirdFrame(
  species: 'parrot' | 'songbird',
  dir: Direction8,
  anim: 'idle' | 'move',
  frameIdx: number
): PixelCanvas {
  const c = new PixelCanvas(48, 48);
  const { fx, fy } = getFacingVector(dir);
  const phase = (frameIdx / (anim === 'move' ? 6 : 4)) * Math.PI * 2;
  const flap = Math.round(Math.sin(phase * 2) * (anim === 'move' ? 5 : 2));
  const hoverY = Math.round(Math.cos(phase) * 2);

  // Ground shadow far below flying bird
  c.fillEllipse(24, 41, 6, 2.5, SHADOW_FLOOR);

  const cx = 24;
  const cy = 20 + hoverY;
  const body: RGBA = species === 'parrot' ? [239, 68, 68, 255] : [56, 189, 248, 255];
  const wing: RGBA = species === 'parrot' ? [34, 197, 94, 255] : [250, 204, 21, 255];
  const beak: RGBA = [245, 158, 11, 255];

  // Wings
  c.fillEllipse(cx - 7, cy - flap, 5, 2.5, wing);
  c.fillEllipse(cx + 7, cy - flap, 5, 2.5, wing);

  // Body + Head
  c.fillEllipse(cx, cy, 4.5, 5.5, body);
  c.fillEllipse(cx + Math.round(fx * 2), cy - 4 + Math.round(fy), 4, 4, body);

  // Beak & Eye
  if (fy > -0.5) {
    c.fillRect(cx + Math.round(fx * 4) - 1, cy - 4, 3, 2, beak);
    c.setPixel(cx + Math.round(fx * 2) - 1, cy - 5, EYE_DARK);
  }

  c.applyOutline();
  return c;
}

function drawNpcFrame(
  species: NpcSpeciesKey,
  dir: Direction8,
  anim: 'idle' | 'move' | 'wave',
  frameIdx: number
): PixelCanvas {
  if (species === 'villager') return drawVillagerFrame(dir, anim, frameIdx);
  if (species === 'fish' || species === 'dolphin') {
    return drawAquaticFrame(species, dir, anim === 'wave' ? 'idle' : anim, frameIdx);
  }
  if (species === 'parrot' || species === 'songbird') {
    return drawBirdFrame(species, dir, anim === 'wave' ? 'idle' : anim, frameIdx);
  }
  return drawQuadrupedFrame(species, dir, anim === 'wave' ? 'idle' : anim, frameIdx);
}

function main(): void {
  const outRoot = path.resolve(process.cwd(), 'public', 'npcs');
  fs.mkdirSync(outRoot, { recursive: true });

  const specs: Array<{
    key: NpcSpeciesKey;
    id: number;
    frameSize: number;
    layer: 'ground' | 'water' | 'air';
    anims: Array<'idle' | 'move' | 'wave'>;
  }> = [
    { key: 'villager', id: 1, frameSize: 64, layer: 'ground', anims: ['idle', 'move', 'wave'] },
    { key: 'cat', id: 2, frameSize: 48, layer: 'ground', anims: ['idle', 'move'] },
    { key: 'dog', id: 3, frameSize: 48, layer: 'ground', anims: ['idle', 'move'] },
    { key: 'fish', id: 4, frameSize: 48, layer: 'water', anims: ['idle', 'move'] },
    { key: 'dolphin', id: 5, frameSize: 64, layer: 'water', anims: ['idle', 'move'] },
    { key: 'wolf', id: 6, frameSize: 48, layer: 'ground', anims: ['idle', 'move'] },
    { key: 'sheep', id: 7, frameSize: 48, layer: 'ground', anims: ['idle', 'move'] },
    { key: 'rabbit', id: 8, frameSize: 48, layer: 'ground', anims: ['idle', 'move'] },
    { key: 'parrot', id: 9, frameSize: 48, layer: 'air', anims: ['idle', 'move'] },
    { key: 'songbird', id: 10, frameSize: 48, layer: 'air', anims: ['idle', 'move'] },
  ];

  const manifest: Record<string, unknown> = { directions: DIRECTIONS, species: {} };

  for (const spec of specs) {
    const dir = path.join(outRoot, spec.key);
    fs.mkdirSync(dir, { recursive: true });

    for (const anim of spec.anims) {
      const frames = anim === 'move' ? 6 : 4;
      const strip = new PixelCanvas(spec.frameSize * frames, spec.frameSize * DIRECTIONS.length);
      for (let d = 0; d < DIRECTIONS.length; d++) {
        for (let f = 0; f < frames; f++) {
          const frame = drawNpcFrame(spec.key, DIRECTIONS[d], anim, f);
          strip.blitFrame(frame, f * spec.frameSize, d * spec.frameSize);
        }
      }
      fs.writeFileSync(
        path.join(dir, `${anim}.png`),
        encodePng(strip.width, strip.height, strip.data)
      );
    }

    (manifest.species as Record<string, unknown>)[spec.key] = {
      id: spec.id,
      frameSize: spec.frameSize,
      layer: spec.layer,
      animations: Object.fromEntries(
        spec.anims.map((a) => [a, { frames: a === 'move' ? 6 : 4, fps: a === 'move' ? 9 : 5 }])
      ),
    };
  }

  fs.writeFileSync(path.join(outRoot, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`Generated NPC & animal sprite strips in ${outRoot}`);
}

main();
