import {
  DEFAULT_APPEARANCE,
  hexToRgb,
  type AccessoryStyle,
  type BodyType,
  type CharacterAppearance,
  type ColorRegion,
  type ShoeStyle,
  type TopStyle,
} from './characterTypes.ts';

export const SWATCH_PALETTES: Record<ColorRegion, readonly string[]> = {
  skin: ['#ffdfc4', '#f0c098', '#d49a6a', '#a66e46', '#6b442b', '#86efac'],
  hair: ['#1e1b18', '#502808', '#784018', '#d97706', '#eab308', '#e11d48', '#38bdf8', '#f8fafc'],
  eyes: ['#2860c8', '#16a34a', '#78350f', '#475569', '#9333ea', '#dc2626'],
  top: ['#3090d8', '#ef4444', '#22c55e', '#f59e0b', '#8b5cf6', '#ec4899', '#1e293b', '#f8fafc'],
  bottom: ['#405470', '#1e293b', '#78350f', '#374151', '#1d4ed8', '#065f46', '#f1f5f9'],
  shoes: ['#c02828', '#111827', '#f8fafc', '#2563eb', '#d97706', '#16a34a', '#9333ea'],
  accessory: ['#d8a820', '#ef4444', '#38bdf8', '#10b981', '#1e293b', '#f8fafc', '#a855f7'],
};

const BODY_TYPES: readonly BodyType[] = ['male', 'female'];
const TOP_STYLES: readonly TopStyle[] = ['tshirt', 'hoodie', 'jacket'];
const SHOE_STYLES: readonly ShoeStyle[] = ['sneakers', 'boots', 'sandals'];
const ACCESSORY_STYLES: readonly AccessoryStyle[] = [
  'none',
  'cap',
  'beanie',
  'glasses',
  'backpack',
];

function indexOrDefault<T>(list: readonly T[], value: T, fallback = 0): number {
  const idx = list.indexOf(value);
  return idx >= 0 ? idx : fallback;
}

function nearestSwatchIndex(palette: readonly string[], hex: string): number {
  const normalized = hex.trim().toLowerCase();
  const exact = palette.findIndex((entry) => entry.toLowerCase() === normalized);
  if (exact >= 0) return exact;

  const [r1, g1, b1] = hexToRgb(normalized);
  if (Number.isNaN(r1) || Number.isNaN(g1) || Number.isNaN(b1)) return 0;

  let bestIndex = 0;
  let bestDist = Infinity;
  for (let i = 0; i < palette.length; i++) {
    const [r2, g2, b2] = hexToRgb(palette[i]);
    const dist = (r1 - r2) ** 2 + (g1 - g2) ** 2 + (b1 - b2) ** 2;
    if (dist < bestDist) {
      bestDist = dist;
      bestIndex = i;
    }
  }
  return bestIndex;
}

/** Encodes a CharacterAppearance into a compact 11-digit numeric design code. */
export function encodeDesignCode(appearance: CharacterAppearance): string {
  const d0 = indexOrDefault(BODY_TYPES, appearance.bodyType);
  const d1 = indexOrDefault(TOP_STYLES, appearance.top);
  const d2 = indexOrDefault(SHOE_STYLES, appearance.shoes);
  const d3 = indexOrDefault(ACCESSORY_STYLES, appearance.accessory);
  const d4 = nearestSwatchIndex(SWATCH_PALETTES.skin, appearance.colors.skin);
  const d5 = nearestSwatchIndex(SWATCH_PALETTES.hair, appearance.colors.hair);
  const d6 = nearestSwatchIndex(SWATCH_PALETTES.eyes, appearance.colors.eyes);
  const d7 = nearestSwatchIndex(SWATCH_PALETTES.top, appearance.colors.top);
  const d8 = nearestSwatchIndex(SWATCH_PALETTES.bottom, appearance.colors.bottom);
  const d9 = nearestSwatchIndex(SWATCH_PALETTES.shoes, appearance.colors.shoes);
  const d10 = nearestSwatchIndex(SWATCH_PALETTES.accessory, appearance.colors.accessory);

  return `${d0}${d1}${d2}${d3}${d4}${d5}${d6}${d7}${d8}${d9}${d10}`;
}

/** Decodes an 11-digit numeric design code, falling back to DEFAULT_APPEARANCE if invalid. */
export function decodeDesignCode(code: string): CharacterAppearance {
  if (typeof code !== 'string' || !/^\d{11}$/.test(code)) {
    return DEFAULT_APPEARANCE;
  }

  const digits = Array.from(code, (ch) => Number(ch));
  const [d0, d1, d2, d3, d4, d5, d6, d7, d8, d9, d10] = digits;

  if (
    d0 >= BODY_TYPES.length ||
    d1 >= TOP_STYLES.length ||
    d2 >= SHOE_STYLES.length ||
    d3 >= ACCESSORY_STYLES.length ||
    d4 >= SWATCH_PALETTES.skin.length ||
    d5 >= SWATCH_PALETTES.hair.length ||
    d6 >= SWATCH_PALETTES.eyes.length ||
    d7 >= SWATCH_PALETTES.top.length ||
    d8 >= SWATCH_PALETTES.bottom.length ||
    d9 >= SWATCH_PALETTES.shoes.length ||
    d10 >= SWATCH_PALETTES.accessory.length
  ) {
    return DEFAULT_APPEARANCE;
  }

  return {
    bodyType: BODY_TYPES[d0],
    top: TOP_STYLES[d1],
    shoes: SHOE_STYLES[d2],
    accessory: ACCESSORY_STYLES[d3],
    colors: {
      skin: SWATCH_PALETTES.skin[d4],
      hair: SWATCH_PALETTES.hair[d5],
      eyes: SWATCH_PALETTES.eyes[d6],
      top: SWATCH_PALETTES.top[d7],
      bottom: SWATCH_PALETTES.bottom[d8],
      shoes: SWATCH_PALETTES.shoes[d9],
      accessory: SWATCH_PALETTES.accessory[d10],
    },
  };
}

export const DEFAULT_DESIGN_CODE = encodeDesignCode(DEFAULT_APPEARANCE);
