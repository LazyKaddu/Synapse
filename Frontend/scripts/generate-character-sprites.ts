/**
 * Deterministic 64x64 Pixel-Art Character Sprite-Strip Generator
 *
 * Generates separate horizontal sprite-strip PNGs (8 rows for 8 directions:
 * S, SW, W, NW, N, NE, E, SE) for Male and Female body styles, plus
 * wearable overlays (shoes, tops, accessories) and a 5-view static sheet
 * (Front, Back, Side, Top, Bottom) for the Character Editor.
 *
 * All template pixels use canonical semantic RGB values so the runtime
 * palette-swapper can recolor each region cleanly while preserving shading.
 *
 * Run: node --experimental-strip-types scripts/generate-character-sprites.ts
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const FRAME_SIZE = 64;
const DIRECTIONS = ['S', 'SW', 'W', 'NW', 'N', 'NE', 'E', 'SE'] as const;
type Direction8 = (typeof DIRECTIONS)[number];
type BodyType = 'male' | 'female';

// Canonical template palette (RGBA)
export const TEMPLATE_PALETTE = {
  transparent: [0, 0, 0, 0] as const,
  outline: [20, 20, 30, 255] as const,
  sclera: [248, 250, 252, 255] as const,
  sole: [224, 228, 236, 255] as const,

  skinHi: [255, 223, 196, 255] as const,
  skin: [240, 192, 152, 255] as const,
  skinLo: [200, 144, 104, 255] as const,

  hairHi: [160, 96, 48, 255] as const,
  hair: [120, 64, 24, 255] as const,
  hairLo: [80, 40, 8, 255] as const,

  eyes: [40, 96, 200, 255] as const,

  topHi: [96, 192, 248, 255] as const,
  top: [48, 144, 216, 255] as const,
  topLo: [24, 96, 160, 255] as const,

  bottomHi: [96, 120, 152, 255] as const,
  bottom: [64, 84, 112, 255] as const,
  bottomLo: [40, 54, 74, 255] as const,

  shoesHi: [232, 80, 80, 255] as const,
  shoes: [192, 40, 40, 255] as const,
  shoesLo: [136, 24, 24, 255] as const,

  accHi: [248, 208, 72, 255] as const,
  acc: [216, 168, 32, 255] as const,
  accLo: [160, 120, 16, 255] as const,

  shadowFloor: [15, 23, 42, 70] as const,
};

type RGBA = readonly [number, number, number, number];

// Minimal pure-Node PNG encoder (RGBA 8-bit)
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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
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
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return;
    if (c[3] === 0) return;
    const idx = (iy * this.width + ix) * 4;
    if (c[3] < 255 && this.data[idx + 3] > 0) {
      // Simple alpha blend over existing pixel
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
    const x0 = Math.floor(cx - rx);
    const x1 = Math.ceil(cx + rx);
    const y0 = Math.floor(cy - ry);
    const y1 = Math.ceil(cy + ry);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const nx = (x - cx) / rx;
        const ny = (y - cy) / ry;
        if (nx * nx + ny * ny <= 1.0) {
          this.setPixel(x, y, c);
        }
      }
    }
  }

  /** Draws a 1px dark outline around all opaque non-shadow pixels in a region */
  public applyOutline(ox: number, oy: number, w: number, h: number): void {
    const toOutline: Array<[number, number]> = [];
    for (let y = oy; y < oy + h; y++) {
      for (let x = ox; x < ox + w; x++) {
        const p = this.getPixel(x, y);
        if (p[3] > 200) continue; // already solid
        const neighbors = [
          this.getPixel(x - 1, y),
          this.getPixel(x + 1, y),
          this.getPixel(x, y - 1),
          this.getPixel(x, y + 1),
        ];
        if (neighbors.some((n) => n[3] === 255)) {
          toOutline.push([x, y]);
        }
      }
    }
    for (const [x, y] of toOutline) {
      this.setPixel(x, y, TEMPLATE_PALETTE.outline);
    }
  }

  public blitFrame(frame: PixelCanvas, destX: number, destY: number): void {
    for (let y = 0; y < frame.height; y++) {
      for (let x = 0; x < frame.width; x++) {
        const p = frame.getPixel(x, y);
        if (p[3] > 0) {
          this.setPixel(destX + x, destY + y, p);
        }
      }
    }
  }
}

interface PoseParams {
  bobY: number;
  leanX: number;
  leftLegY: number;
  rightLegY: number;
  leftLegX: number;
  rightLegX: number;
  leftArmY: number;
  rightArmY: number;
  armRaiseRight: number; // for wave / interact
  armReach: number;      // forward reach for interact
}

type AnimName = 'idle' | 'walk' | 'sprint' | 'interact' | 'wave';

const ANIM_CONFIG: Record<AnimName, { frames: number; fps: number; loop: boolean }> = {
  idle: { frames: 4, fps: 5, loop: true },
  walk: { frames: 6, fps: 10, loop: true },
  sprint: { frames: 6, fps: 14, loop: true },
  interact: { frames: 4, fps: 10, loop: false },
  wave: { frames: 4, fps: 8, loop: false },
};

function getPose(anim: AnimName, frameIdx: number): PoseParams {
  const base: PoseParams = {
    bobY: 0,
    leanX: 0,
    leftLegY: 0,
    rightLegY: 0,
    leftLegX: 0,
    rightLegX: 0,
    leftArmY: 0,
    rightArmY: 0,
    armRaiseRight: 0,
    armReach: 0,
  };

  if (anim === 'idle') {
    const breath = [0, 1, 1, 0][frameIdx % 4];
    base.bobY = breath;
    return base;
  }

  if (anim === 'walk') {
    const phase = (frameIdx / 6) * Math.PI * 2;
    const swing = Math.sin(phase);
    base.bobY = Math.abs(Math.cos(phase)) > 0.7 ? -1 : 0;
    base.leftLegY = Math.round(swing * 3);
    base.rightLegY = Math.round(-swing * 3);
    base.leftLegX = Math.round(swing * 2);
    base.rightLegX = Math.round(-swing * 2);
    base.leftArmY = Math.round(-swing * 2);
    base.rightArmY = Math.round(swing * 2);
    return base;
  }

  if (anim === 'sprint') {
    const phase = (frameIdx / 6) * Math.PI * 2;
    const swing = Math.sin(phase);
    base.bobY = Math.abs(Math.cos(phase)) > 0.65 ? -2 : 0;
    base.leanX = 2;
    base.leftLegY = Math.round(swing * 4);
    base.rightLegY = Math.round(-swing * 4);
    base.leftLegX = Math.round(swing * 4);
    base.rightLegX = Math.round(-swing * 4);
    base.leftArmY = Math.round(-swing * 4);
    base.rightArmY = Math.round(swing * 4);
    return base;
  }

  if (anim === 'interact') {
    const reach = [1, 4, 5, 2][frameIdx % 4];
    base.bobY = frameIdx === 1 || frameIdx === 2 ? 1 : 0;
    base.armReach = reach;
    return base;
  }

  if (anim === 'wave') {
    const wave = [4, 7, 5, 7][frameIdx % 4];
    base.bobY = frameIdx % 2 === 1 ? -1 : 0;
    base.armRaiseRight = wave;
    return base;
  }

  return base;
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

/**
 * Draws one 64x64 character frame for a given bodyType, direction, and pose.
 */
function drawCharacterFrame(
  bodyType: BodyType,
  dir: Direction8,
  pose: PoseParams
): PixelCanvas {
  const c = new PixelCanvas(FRAME_SIZE, FRAME_SIZE);
  const { fx, fy } = getFacingVector(dir);
  const isBack = fy < -0.3;
  const isSide = Math.abs(fx) > 0.85;
  const isDiag = Math.abs(fx) > 0.2 && Math.abs(fx) < 0.85;
  const flipX = fx < 0 ? -1 : 1;

  // Ground shadow
  c.fillEllipse(32, 56, 11, 4, TEMPLATE_PALETTE.shadowFloor);

  const cx = 32 + Math.round(fx * pose.leanX);
  const baseY = 12 + pose.bobY;

  // Body proportions differ subtly between Male and Female
  const shoulderW = bodyType === 'male' ? 16 : 13;
  const waistW = bodyType === 'male' ? 14 : 11;
  const hipW = bodyType === 'male' ? 14 : 14;
  const torsoH = bodyType === 'male' ? 14 : 13;
  const headRx = bodyType === 'male' ? 9 : 8.5;
  const headRy = bodyType === 'male' ? 8.5 : 8.5;

  const torsoTop = baseY + 18;
  const hipY = torsoTop + torsoH;
  const legH = 10;

  // 1. Legs & Shoes
  const legSpread = isSide ? 2 : 4;
  const drawLeg = (side: -1 | 1, legOffX: number, legOffY: number) => {
    const lx = cx + side * legSpread + Math.round(fx * legOffX * 0.5) - 3;
    const ly = hipY + Math.min(2, Math.max(-3, legOffY));
    // Pants
    c.fillRect(lx, ly, 6, legH - 3, TEMPLATE_PALETTE.bottom);
    c.fillRect(lx, ly, 2, legH - 3, TEMPLATE_PALETTE.bottomHi);
    c.fillRect(lx + 4, ly, 2, legH - 3, TEMPLATE_PALETTE.bottomLo);
    // Shoes
    const sy = ly + legH - 3;
    c.fillRect(lx - (flipX < 0 ? 1 : 0), sy, 7, 4, TEMPLATE_PALETTE.shoes);
    c.fillRect(lx, sy, 4, 2, TEMPLATE_PALETTE.shoesHi);
    c.fillRect(lx - (flipX < 0 ? 1 : 0), sy + 3, 7, 1, TEMPLATE_PALETTE.sole);
  };

  if (fy < 0) {
    drawLeg(-1, pose.leftLegX, pose.leftLegY);
    drawLeg(1, pose.rightLegX, pose.rightLegY);
  } else {
    drawLeg(1, pose.rightLegX, pose.rightLegY);
    drawLeg(-1, pose.leftLegX, pose.leftLegY);
  }

  // 2. Back Arm (when facing side/diag)
  const drawArm = (side: -1 | 1, armOffY: number, raise: number, reach: number) => {
    const ax = cx + side * Math.floor(shoulderW / 2 + 1) - 2 + Math.round(fx * reach);
    const ay = torsoTop + 1 + armOffY - raise;
    const armLen = raise > 0 ? 8 : 10;
    // Sleeve
    c.fillRect(ax, ay, 4, 5, TEMPLATE_PALETTE.topLo);
    c.fillRect(ax, ay, 2, 4, TEMPLATE_PALETTE.top);
    // Forearm / Hand
    c.fillRect(ax, ay + 5, 4, armLen - 5, TEMPLATE_PALETTE.skin);
    c.fillRect(ax, ay + armLen - 2, 4, 2, TEMPLATE_PALETTE.skinLo);
  };

  if (isSide) {
    // Draw back arm behind torso
    drawArm(-flipX as -1 | 1, pose.leftArmY, 0, pose.armReach);
  }

  // 3. Torso (Shirt / Top)
  const effectiveW = isSide ? Math.max(10, shoulderW - 4) : isDiag ? shoulderW - 2 : shoulderW;
  const tx = cx - Math.floor(effectiveW / 2);
  c.fillRect(tx, torsoTop, effectiveW, torsoH, TEMPLATE_PALETTE.top);
  // Highlight on upper-left, shadow on bottom/right
  c.fillRect(tx + 1, torsoTop + 1, Math.max(3, Math.floor(effectiveW * 0.45)), torsoH - 3, TEMPLATE_PALETTE.topHi);
  c.fillRect(tx, torsoTop + torsoH - 3, effectiveW, 3, TEMPLATE_PALETTE.topLo);
  // Collar / Neck
  c.fillRect(cx - 2, torsoTop - 1, 4, 3, TEMPLATE_PALETTE.skinLo);

  // Female waist/hip taper accent
  if (bodyType === 'female' && !isSide) {
    c.fillRect(cx - Math.floor(hipW / 2), hipY - 2, hipW, 3, TEMPLATE_PALETTE.bottom);
    c.fillRect(cx - Math.floor(waistW / 2), torsoTop + 6, waistW, 4, TEMPLATE_PALETTE.top);
  }

  // 4. Front Arm(s)
  if (!isSide) {
    drawArm(-1, pose.leftArmY, 0, pose.armReach);
    drawArm(1, pose.rightArmY, pose.armRaiseRight, pose.armReach);
  } else {
    drawArm(flipX as -1 | 1, pose.rightArmY, pose.armRaiseRight, pose.armReach);
  }

  // 5. Head & Face
  const headCy = baseY + 10;
  c.fillEllipse(cx, headCy, headRx, headRy, TEMPLATE_PALETTE.skin);
  // Subtle forehead highlight & chin shadow
  c.fillEllipse(cx - 2, headCy - 3, headRx * 0.5, headRy * 0.4, TEMPLATE_PALETTE.skinHi);
  c.fillRect(cx - 5, headCy + 6, 10, 2, TEMPLATE_PALETTE.skinLo);

  // Eyes (only when not facing straight North/Back)
  if (!isBack) {
    const eyeShiftX = Math.round(fx * 3);
    const eyeY = headCy + (fy > 0.3 ? 1 : 0);
    if (isSide) {
      const ex = cx + flipX * 4;
      c.fillRect(ex, eyeY, 2, 3, TEMPLATE_PALETTE.sclera);
      c.fillRect(ex + (flipX > 0 ? 1 : 0), eyeY + 1, 1, 2, TEMPLATE_PALETTE.eyes);
    } else {
      // Left & Right eye
      c.fillRect(cx - 4 + eyeShiftX, eyeY, 2, 3, TEMPLATE_PALETTE.sclera);
      c.fillRect(cx - 4 + eyeShiftX, eyeY + 1, 2, 2, TEMPLATE_PALETTE.eyes);
      c.fillRect(cx + 2 + eyeShiftX, eyeY, 2, 3, TEMPLATE_PALETTE.sclera);
      c.fillRect(cx + 2 + eyeShiftX, eyeY + 1, 2, 2, TEMPLATE_PALETTE.eyes);
    }
  }

  // 6. Hair (Male short/styled vs Female longer/flowing)
  c.fillEllipse(cx, headCy - 5, headRx + 0.5, 4.5, TEMPLATE_PALETTE.hair);
  c.fillEllipse(cx - 2, headCy - 6, headRx * 0.55, 2.5, TEMPLATE_PALETTE.hairHi);

  if (isBack) {
    // Full back of head hair
    c.fillEllipse(cx, headCy - 1, headRx + 0.5, headRy - 1, TEMPLATE_PALETTE.hair);
    c.fillRect(cx - 6, headCy + 2, 12, 5, TEMPLATE_PALETTE.hairLo);
    if (bodyType === 'female') {
      c.fillRect(cx - 7, headCy + 4, 14, 9, TEMPLATE_PALETTE.hair);
      c.fillRect(cx - 6, headCy + 10, 12, 4, TEMPLATE_PALETTE.hairLo);
    }
  } else {
    // Sideburns / framing
    if (bodyType === 'male') {
      if (!isSide || fx < 0) c.fillRect(cx - 9, headCy - 4, 2, 5, TEMPLATE_PALETTE.hairLo);
      if (!isSide || fx > 0) c.fillRect(cx + 7, headCy - 4, 2, 5, TEMPLATE_PALETTE.hairLo);
    } else {
      // Female longer side locks
      if (!isSide || fx < 0) c.fillRect(cx - 9, headCy - 4, 3, 13, TEMPLATE_PALETTE.hair);
      if (!isSide || fx > 0) c.fillRect(cx + 6, headCy - 4, 3, 13, TEMPLATE_PALETTE.hair);
      if (isSide) {
        c.fillRect(cx - flipX * 7, headCy - 2, 4, 14, TEMPLATE_PALETTE.hairLo);
      }
    }
  }

  // Apply crisp 1px pixel-art outline around character
  c.applyOutline(4, 2, 56, 54);
  return c;
}

/**
 * Draws wearable / accessory overlay frames (using acc / top / shoes template colors)
 */
function drawWearableOverlayFrame(
  category: 'shoes' | 'tops' | 'accessories',
  style: string,
  bodyType: BodyType,
  dir: Direction8,
  pose: PoseParams
): PixelCanvas {
  const c = new PixelCanvas(FRAME_SIZE, FRAME_SIZE);
  const { fx, fy } = getFacingVector(dir);
  const isSide = Math.abs(fx) > 0.85;
  const cx = 32 + Math.round(fx * pose.leanX);
  const baseY = 12 + pose.bobY;
  const headCy = baseY + 10;
  const torsoTop = baseY + 18;
  const hipY = torsoTop + (bodyType === 'male' ? 14 : 13);

  if (category === 'shoes') {
    const legSpread = isSide ? 2 : 4;
    for (const side of [-1, 1] as const) {
      const legOffY = side === -1 ? pose.leftLegY : pose.rightLegY;
      const legOffX = side === -1 ? pose.leftLegX : pose.rightLegX;
      const lx = cx + side * legSpread + Math.round(fx * legOffX * 0.5) - 3;
      const sy = hipY + Math.min(2, Math.max(-3, legOffY)) + 7;
      if (style === 'boots') {
        c.fillRect(lx, sy - 3, 6, 6, TEMPLATE_PALETTE.shoes);
        c.fillRect(lx, sy - 3, 6, 1, TEMPLATE_PALETTE.shoesHi);
        c.fillRect(lx, sy + 2, 6, 2, TEMPLATE_PALETTE.shoesLo);
      } else if (style === 'sandals') {
        c.fillRect(lx, sy + 1, 6, 2, TEMPLATE_PALETTE.shoesHi);
        c.fillRect(lx, sy + 2, 6, 2, TEMPLATE_PALETTE.sole);
      } else {
        // sneakers (default stripe accent)
        c.fillRect(lx, sy, 6, 3, TEMPLATE_PALETTE.shoes);
        c.fillRect(lx + 1, sy + 1, 4, 1, TEMPLATE_PALETTE.shoesHi);
        c.fillRect(lx, sy + 3, 6, 1, TEMPLATE_PALETTE.sole);
      }
    }
  } else if (category === 'tops') {
    const w = bodyType === 'male' ? 16 : 13;
    const tx = cx - Math.floor(w / 2);
    if (style === 'hoodie') {
      // Hood rim + front pocket
      c.fillRect(tx, torsoTop, w, 3, TEMPLATE_PALETTE.topHi);
      if (fy >= 0) {
        c.fillRect(cx - 4, torsoTop + 7, 8, 4, TEMPLATE_PALETTE.topLo);
      } else {
        c.fillRect(cx - 5, torsoTop - 3, 10, 5, TEMPLATE_PALETTE.top);
      }
    } else if (style === 'jacket') {
      // Open jacket lapels + trim
      c.fillRect(tx, torsoTop, 4, 12, TEMPLATE_PALETTE.topLo);
      c.fillRect(tx + w - 4, torsoTop, 4, 12, TEMPLATE_PALETTE.topLo);
      c.fillRect(cx - 1, torsoTop + 1, 2, 11, TEMPLATE_PALETTE.accHi);
    }
  } else if (category === 'accessories') {
    if (style === 'cap') {
      c.fillEllipse(cx, headCy - 7, 9, 3.5, TEMPLATE_PALETTE.acc);
      c.fillEllipse(cx - 2, headCy - 8, 5, 2, TEMPLATE_PALETTE.accHi);
      // Brim facing direction
      const brimX = cx + Math.round(fx * 6) - 5;
      c.fillRect(brimX, headCy - 5, 10, 2, TEMPLATE_PALETTE.accLo);
    } else if (style === 'beanie') {
      c.fillEllipse(cx, headCy - 7, 9, 4.5, TEMPLATE_PALETTE.acc);
      c.fillRect(cx - 8, headCy - 6, 16, 3, TEMPLATE_PALETTE.accLo);
      c.fillEllipse(cx, headCy - 11, 2.5, 2, TEMPLATE_PALETTE.accHi);
    } else if (style === 'glasses' && fy >= -0.2) {
      const gx = cx + Math.round(fx * 3);
      const gy = headCy;
      c.fillRect(gx - 6, gy, 5, 3, TEMPLATE_PALETTE.outline);
      c.fillRect(gx + 1, gy, 5, 3, TEMPLATE_PALETTE.outline);
      c.fillRect(gx - 1, gy + 1, 2, 1, TEMPLATE_PALETTE.accHi);
    } else if (style === 'backpack' && fy <= 0.3) {
      const bx = cx - Math.round(fx * 6) - 5;
      c.fillRect(bx, torsoTop + 1, 10, 11, TEMPLATE_PALETTE.acc);
      c.fillRect(bx + 1, torsoTop + 2, 8, 4, TEMPLATE_PALETTE.accHi);
      c.fillRect(bx + 1, torsoTop + 8, 8, 3, TEMPLATE_PALETTE.accLo);
    }
  }

  return c;
}

/**
 * Draws the 5-View Static Editor Sheet (320x64):
 * [0] Front (S), [1] Back (N), [2] Side (E), [3] Top (Overhead), [4] Bottom (Underside/Soles)
 */
function drawFiveViewsSheet(bodyType: BodyType): PixelCanvas {
  const sheet = new PixelCanvas(FRAME_SIZE * 5, FRAME_SIZE);
  const pose = getPose('idle', 0);

  // 0: Front, 1: Back, 2: Side
  sheet.blitFrame(drawCharacterFrame(bodyType, 'S', pose), 0, 0);
  sheet.blitFrame(drawCharacterFrame(bodyType, 'N', pose), FRAME_SIZE, 0);
  sheet.blitFrame(drawCharacterFrame(bodyType, 'E', pose), FRAME_SIZE * 2, 0);

  // 3: Top-down overhead view
  const topView = new PixelCanvas(FRAME_SIZE, FRAME_SIZE);
  const sw = bodyType === 'male' ? 12 : 10;
  topView.fillEllipse(32, 32, sw, 6, TEMPLATE_PALETTE.top);
  topView.fillEllipse(32, 31, sw - 2, 4, TEMPLATE_PALETTE.topHi);
  // Shoes peeking slightly forward
  topView.fillRect(26, 37, 4, 4, TEMPLATE_PALETTE.shoes);
  topView.fillRect(34, 37, 4, 4, TEMPLATE_PALETTE.shoes);
  // Hands at sides
  topView.fillRect(32 - sw - 2, 30, 3, 5, TEMPLATE_PALETTE.skin);
  topView.fillRect(32 + sw - 1, 30, 3, 5, TEMPLATE_PALETTE.skin);
  // Crown of head & hair
  topView.fillEllipse(32, 32, 9, 9, TEMPLATE_PALETTE.hair);
  topView.fillEllipse(30, 30, 5, 5, TEMPLATE_PALETTE.hairHi);
  topView.applyOutline(14, 16, 36, 32);
  sheet.blitFrame(topView, FRAME_SIZE * 3, 0);

  // 4: Bottom-up view (soles of shoes, underside of pants/shirt/head)
  const botView = new PixelCanvas(FRAME_SIZE, FRAME_SIZE);
  botView.fillEllipse(32, 32, 9, 8, TEMPLATE_PALETTE.skinLo); // chin/jaw underside
  botView.fillEllipse(32, 32, sw, 6, TEMPLATE_PALETTE.bottomLo); // pants underside
  // Two prominent shoe soles
  botView.fillRect(24, 27, 6, 10, TEMPLATE_PALETTE.shoes);
  botView.fillRect(25, 28, 4, 8, TEMPLATE_PALETTE.sole);
  botView.fillRect(34, 27, 6, 10, TEMPLATE_PALETTE.shoes);
  botView.fillRect(35, 28, 4, 8, TEMPLATE_PALETTE.sole);
  botView.applyOutline(14, 16, 36, 32);
  sheet.blitFrame(botView, FRAME_SIZE * 4, 0);

  return sheet;
}

function main(): void {
  const outRoot = path.resolve(process.cwd(), 'public', 'characters');
  fs.mkdirSync(outRoot, { recursive: true });

  const bodyTypes: BodyType[] = ['male', 'female'];
  const anims: AnimName[] = ['idle', 'walk', 'sprint', 'interact', 'wave'];

  for (const bodyType of bodyTypes) {
    const bodyDir = path.join(outRoot, bodyType);
    fs.mkdirSync(bodyDir, { recursive: true });

    // 1. Base animation strips (8 rows x N frames)
    for (const anim of anims) {
      const cfg = ANIM_CONFIG[anim];
      const strip = new PixelCanvas(FRAME_SIZE * cfg.frames, FRAME_SIZE * DIRECTIONS.length);
      for (let d = 0; d < DIRECTIONS.length; d++) {
        const dir = DIRECTIONS[d];
        for (let f = 0; f < cfg.frames; f++) {
          const frame = drawCharacterFrame(bodyType, dir, getPose(anim, f));
          strip.blitFrame(frame, f * FRAME_SIZE, d * FRAME_SIZE);
        }
      }
      fs.writeFileSync(path.join(bodyDir, `${anim}.png`), encodePng(strip.width, strip.height, strip.data));
    }

    // 2. 5-View static sheet
    const views = drawFiveViewsSheet(bodyType);
    fs.writeFileSync(path.join(bodyDir, 'views.png'), encodePng(views.width, views.height, views.data));

    // 3. Wearable overlays
    const wearables: Array<{ category: 'shoes' | 'tops' | 'accessories'; styles: string[] }> = [
      { category: 'shoes', styles: ['sneakers', 'boots', 'sandals'] },
      { category: 'tops', styles: ['tshirt', 'hoodie', 'jacket'] },
      { category: 'accessories', styles: ['cap', 'beanie', 'glasses', 'backpack'] },
    ];

    for (const { category, styles } of wearables) {
      const catDir = path.join(bodyDir, category);
      fs.mkdirSync(catDir, { recursive: true });
      for (const style of styles) {
        if (style === 'tshirt') continue; // base body already has tshirt
        for (const anim of anims) {
          const cfg = ANIM_CONFIG[anim];
          const strip = new PixelCanvas(FRAME_SIZE * cfg.frames, FRAME_SIZE * DIRECTIONS.length);
          for (let d = 0; d < DIRECTIONS.length; d++) {
            const dir = DIRECTIONS[d];
            for (let f = 0; f < cfg.frames; f++) {
              const frame = drawWearableOverlayFrame(category, style, bodyType, dir, getPose(anim, f));
              strip.blitFrame(frame, f * FRAME_SIZE, d * FRAME_SIZE);
            }
          }
          fs.writeFileSync(
            path.join(catDir, `${style}_${anim}.png`),
            encodePng(strip.width, strip.height, strip.data)
          );
        }
      }
    }
  }

  // Write manifest.json
  const manifest = {
    frameSize: FRAME_SIZE,
    directions: DIRECTIONS,
    bodyTypes,
    animations: ANIM_CONFIG,
    wearables: {
      shoes: ['sneakers', 'boots', 'sandals'],
      tops: ['tshirt', 'hoodie', 'jacket'],
      accessories: ['none', 'cap', 'beanie', 'glasses', 'backpack'],
    },
    templatePalette: TEMPLATE_PALETTE,
  };
  fs.writeFileSync(path.join(outRoot, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`Generated character sprite-strip assets in ${outRoot}`);
}

main();

