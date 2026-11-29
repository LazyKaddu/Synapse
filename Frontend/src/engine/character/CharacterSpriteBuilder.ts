import { ImageSource, Rectangle, Texture } from 'pixi.js';
import {
  ANIMATION_META,
  ANIMATION_STATES,
  CHARACTER_FRAME_SIZE,
  DIRECTIONS_8,
  appearanceHash,
  hexToRgb,
  scaleRgb,
  type AnimationState,
  type BodyType,
  type CharacterAppearance,
  type CharacterColors,
  type ColorRegion,
} from './characterTypes.ts';

export type CharacterTextureSet = Record<AnimationState, Texture[][]>; // [dirIdx][frameIdx]

export type EditorViewKind = 'front' | 'back' | 'side' | 'top' | 'bottom';

// Canonical template RGB keys matching generate-character-sprites.ts
const TEMPLATE_KEY_MAP: Array<{
  rgb: [number, number, number];
  region: ColorRegion;
  shade: number; // multiplier relative to base
}> = [
  { rgb: [255, 223, 196], region: 'skin', shade: 1.15 },
  { rgb: [240, 192, 152], region: 'skin', shade: 1.0 },
  { rgb: [200, 144, 104], region: 'skin', shade: 0.78 },

  { rgb: [160, 96, 48], region: 'hair', shade: 1.25 },
  { rgb: [120, 64, 24], region: 'hair', shade: 1.0 },
  { rgb: [80, 40, 8], region: 'hair', shade: 0.7 },

  { rgb: [40, 96, 200], region: 'eyes', shade: 1.0 },

  { rgb: [96, 192, 248], region: 'top', shade: 1.2 },
  { rgb: [48, 144, 216], region: 'top', shade: 1.0 },
  { rgb: [24, 96, 160], region: 'top', shade: 0.72 },

  { rgb: [96, 120, 152], region: 'bottom', shade: 1.2 },
  { rgb: [64, 84, 112], region: 'bottom', shade: 1.0 },
  { rgb: [40, 54, 74], region: 'bottom', shade: 0.7 },

  { rgb: [232, 80, 80], region: 'shoes', shade: 1.2 },
  { rgb: [192, 40, 40], region: 'shoes', shade: 1.0 },
  { rgb: [136, 24, 24], region: 'shoes', shade: 0.7 },

  { rgb: [248, 208, 72], region: 'accessory', shade: 1.18 },
  { rgb: [216, 168, 32], region: 'accessory', shade: 1.0 },
  { rgb: [160, 120, 16], region: 'accessory', shade: 0.72 },
];

function packRgb(r: number, g: number, b: number): number {
  return (r << 16) | (g << 8) | b;
}

function buildLookupTable(colors: CharacterColors): Map<number, [number, number, number]> {
  const parsed: Record<ColorRegion, [number, number, number]> = {
    skin: hexToRgb(colors.skin),
    hair: hexToRgb(colors.hair),
    eyes: hexToRgb(colors.eyes),
    top: hexToRgb(colors.top),
    bottom: hexToRgb(colors.bottom),
    shoes: hexToRgb(colors.shoes),
    accessory: hexToRgb(colors.accessory),
  };

  const lut = new Map<number, [number, number, number]>();
  for (const entry of TEMPLATE_KEY_MAP) {
    const key = packRgb(entry.rgb[0], entry.rgb[1], entry.rgb[2]);
    lut.set(key, scaleRgb(parsed[entry.region], entry.shade));
  }
  return lut;
}

const REGION_BY_PACKED_RGB = new Map<number, ColorRegion>(
  TEMPLATE_KEY_MAP.map((e) => [packRgb(e.rgb[0], e.rgb[1], e.rgb[2]), e.region])
);

/**
 * Loads, composites, and palette-swaps 64x64 character sprite strips.
 */
export class CharacterSpriteBuilder {
  private static imageCache = new Map<string, Promise<HTMLImageElement>>();
  private static textureSetCache = new Map<string, Promise<CharacterTextureSet>>();

  private static loadImage(url: string): Promise<HTMLImageElement> {
    const existing = this.imageCache.get(url);
    if (existing) return existing;

    const promise = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to load character asset: ${url}`));
      img.src = url;
    });
    this.imageCache.set(url, promise);
    return promise;
  }

  private static applyPaletteSwap(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    colors: CharacterColors
  ): void {
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;
    const lut = buildLookupTable(colors);

    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      const packed = packRgb(data[i], data[i + 1], data[i + 2]);
      const mapped = lut.get(packed);
      if (mapped) {
        data[i] = mapped[0];
        data[i + 1] = mapped[1];
        data[i + 2] = mapped[2];
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  private static async buildAnimationCanvas(
    appearance: CharacterAppearance,
    anim: AnimationState
  ): Promise<HTMLCanvasElement> {
    const baseUrl = `/characters/${appearance.bodyType}/${anim}.png`;
    const layers: Promise<HTMLImageElement | null>[] = [this.loadImage(baseUrl)];

    if (appearance.shoes !== 'sneakers') {
      layers.push(
        this.loadImage(`/characters/${appearance.bodyType}/shoes/${appearance.shoes}_${anim}.png`).catch(
          () => null
        )
      );
    }
    if (appearance.top !== 'tshirt') {
      layers.push(
        this.loadImage(`/characters/${appearance.bodyType}/tops/${appearance.top}_${anim}.png`).catch(
          () => null
        )
      );
    }
    if (appearance.accessory !== 'none') {
      layers.push(
        this.loadImage(
          `/characters/${appearance.bodyType}/accessories/${appearance.accessory}_${anim}.png`
        ).catch(() => null)
      );
    }

    const loaded = (await Promise.all(layers)).filter(
      (img): img is HTMLImageElement => img !== null
    );
    const baseImg = loaded[0];

    const canvas = document.createElement('canvas');
    canvas.width = baseImg.width;
    canvas.height = baseImg.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return canvas;

    for (const img of loaded) {
      ctx.drawImage(img, 0, 0);
    }
    this.applyPaletteSwap(ctx, canvas.width, canvas.height, appearance.colors);
    return canvas;
  }

  /**
   * Builds (and caches) a full PixiJS Texture set for all 5 animations x 8 directions.
   */
  public static getTextureSet(appearance: CharacterAppearance): Promise<CharacterTextureSet> {
    const hash = appearanceHash(appearance);
    const cached = this.textureSetCache.get(hash);
    if (cached) return cached;

    const promise = (async () => {
      const result = {} as CharacterTextureSet;

      for (const anim of ANIMATION_STATES) {
        const canvas = await this.buildAnimationCanvas(appearance, anim);
        const source = new ImageSource({
          resource: canvas,
          scaleMode: 'nearest',
        });

        const meta = ANIMATION_META[anim];
        const dirGrid: Texture[][] = [];
        for (let d = 0; d < DIRECTIONS_8.length; d++) {
          const row: Texture[] = [];
          for (let f = 0; f < meta.frames; f++) {
            row.push(
              new Texture({
                source,
                frame: new Rectangle(
                  f * CHARACTER_FRAME_SIZE,
                  d * CHARACTER_FRAME_SIZE,
                  CHARACTER_FRAME_SIZE,
                  CHARACTER_FRAME_SIZE
                ),
              })
            );
          }
          dirGrid.push(row);
        }
        result[anim] = dirGrid;
      }

      return result;
    })();

    this.textureSetCache.set(hash, promise);
    return promise;
  }

  /**
   * Renders the 5 static views (front, back, side, top, bottom) for the Character Editor,
   * including wearable overlays on front/back/side and recolored to `appearance.colors`.
   */
  public static async renderFiveViews(
    appearance: CharacterAppearance
  ): Promise<Record<EditorViewKind, HTMLCanvasElement>> {
    const viewsImg = await this.loadImage(`/characters/${appearance.bodyType}/views.png`);
    const sheet = document.createElement('canvas');
    sheet.width = viewsImg.width;
    sheet.height = viewsImg.height;
    const sCtx = sheet.getContext('2d', { willReadFrequently: true })!;
    sCtx.drawImage(viewsImg, 0, 0);

    // Composite wearable overlays onto Front (col 0 = S), Back (col 1 = N), Side (col 2 = E)
    const dirRows = [0, 4, 6]; // S=0, N=4, E=6 in idle.png
    const overlayUrls: string[] = [];
    if (appearance.shoes !== 'sneakers') {
      overlayUrls.push(`/characters/${appearance.bodyType}/shoes/${appearance.shoes}_idle.png`);
    }
    if (appearance.top !== 'tshirt') {
      overlayUrls.push(`/characters/${appearance.bodyType}/tops/${appearance.top}_idle.png`);
    }
    if (appearance.accessory !== 'none') {
      overlayUrls.push(
        `/characters/${appearance.bodyType}/accessories/${appearance.accessory}_idle.png`
      );
    }

    for (const url of overlayUrls) {
      const overlayImg = await this.loadImage(url).catch(() => null);
      if (!overlayImg) continue;
      dirRows.forEach((rowIdx, viewIdx) => {
        sCtx.drawImage(
          overlayImg,
          0,
          rowIdx * CHARACTER_FRAME_SIZE,
          CHARACTER_FRAME_SIZE,
          CHARACTER_FRAME_SIZE,
          viewIdx * CHARACTER_FRAME_SIZE,
          0,
          CHARACTER_FRAME_SIZE,
          CHARACTER_FRAME_SIZE
        );
      });
    }

    this.applyPaletteSwap(sCtx, sheet.width, sheet.height, appearance.colors);

    const viewNames: EditorViewKind[] = ['front', 'back', 'side', 'top', 'bottom'];
    const out = {} as Record<EditorViewKind, HTMLCanvasElement>;
    viewNames.forEach((name, idx) => {
      const c = document.createElement('canvas');
      c.width = CHARACTER_FRAME_SIZE;
      c.height = CHARACTER_FRAME_SIZE;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(
        sheet,
        idx * CHARACTER_FRAME_SIZE,
        0,
        CHARACTER_FRAME_SIZE,
        CHARACTER_FRAME_SIZE,
        0,
        0,
        CHARACTER_FRAME_SIZE,
        CHARACTER_FRAME_SIZE
      );
      out[name] = c;
    });
    return out;
  }

  /**
   * Returns which ColorRegion is at pixel (px, py) on the un-recolored template view.
   * Used for click-to-recolor in the 5-View Character Editor.
   */
  public static async getRegionAtViewPixel(
    bodyType: BodyType,
    view: EditorViewKind,
    px: number,
    py: number
  ): Promise<ColorRegion | null> {
    const viewIndexMap: Record<EditorViewKind, number> = {
      front: 0,
      back: 1,
      side: 2,
      top: 3,
      bottom: 4,
    };
    const viewsImg = await this.loadImage(`/characters/${bodyType}/views.png`);
    const c = document.createElement('canvas');
    c.width = CHARACTER_FRAME_SIZE;
    c.height = CHARACTER_FRAME_SIZE;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(
      viewsImg,
      viewIndexMap[view] * CHARACTER_FRAME_SIZE,
      0,
      CHARACTER_FRAME_SIZE,
      CHARACTER_FRAME_SIZE,
      0,
      0,
      CHARACTER_FRAME_SIZE,
      CHARACTER_FRAME_SIZE
    );
    const ix = Math.max(0, Math.min(CHARACTER_FRAME_SIZE - 1, Math.floor(px)));
    const iy = Math.max(0, Math.min(CHARACTER_FRAME_SIZE - 1, Math.floor(py)));
    const d = ctx.getImageData(ix, iy, 1, 1).data;
    if (d[3] === 0) return null;
    return REGION_BY_PACKED_RGB.get(packRgb(d[0], d[1], d[2])) ?? null;
  }

  /** Renders a single animated frame onto a 2D canvas (for the Editor's live preview) */
  public static async renderAnimationStripCanvas(
    appearance: CharacterAppearance,
    anim: AnimationState
  ): Promise<HTMLCanvasElement> {
    return this.buildAnimationCanvas(appearance, anim);
  }
}

