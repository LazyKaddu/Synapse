export type BodyType = 'male' | 'female';

export const DIRECTIONS_8 = ['S', 'SW', 'W', 'NW', 'N', 'NE', 'E', 'SE'] as const;
export type Direction8 = (typeof DIRECTIONS_8)[number];

export const ANIMATION_STATES = ['idle', 'walk', 'sprint', 'interact', 'wave'] as const;
export type AnimationState = (typeof ANIMATION_STATES)[number];

export type ShoeStyle = 'sneakers' | 'boots' | 'sandals';
export type TopStyle = 'tshirt' | 'hoodie' | 'jacket';
export type AccessoryStyle = 'none' | 'cap' | 'beanie' | 'glasses' | 'backpack';

export type ColorRegion =
  | 'skin'
  | 'hair'
  | 'eyes'
  | 'top'
  | 'bottom'
  | 'shoes'
  | 'accessory';

export interface CharacterColors {
  skin: string;
  hair: string;
  eyes: string;
  top: string;
  bottom: string;
  shoes: string;
  accessory: string;
}

export interface CharacterAppearance {
  bodyType: BodyType;
  shoes: ShoeStyle;
  top: TopStyle;
  accessory: AccessoryStyle;
  colors: CharacterColors;
}

export const DEFAULT_APPEARANCE: CharacterAppearance = {
  bodyType: 'male',
  shoes: 'sneakers',
  top: 'tshirt',
  accessory: 'none',
  colors: {
    skin: '#f0c098',
    hair: '#784018',
    eyes: '#2860c8',
    top: '#3090d8',
    bottom: '#405470',
    shoes: '#c02828',
    accessory: '#d8a820',
  },
};

export interface AnimationMeta {
  frames: number;
  fps: number;
  loop: boolean;
}

export const ANIMATION_META: Record<AnimationState, AnimationMeta> = {
  idle: { frames: 4, fps: 5, loop: true },
  walk: { frames: 6, fps: 10, loop: true },
  sprint: { frames: 6, fps: 14, loop: true },
  interact: { frames: 4, fps: 10, loop: false },
  wave: { frames: 4, fps: 8, loop: false },
};

export const CHARACTER_FRAME_SIZE = 64;

export function appearanceHash(a: CharacterAppearance): string {
  const c = a.colors;
  return `${a.bodyType}|${a.shoes}|${a.top}|${a.accessory}|${c.skin}|${c.hair}|${c.eyes}|${c.top}|${c.bottom}|${c.shoes}|${c.accessory}`;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean.padEnd(6, '0');
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function scaleRgb(
  rgb: [number, number, number],
  factor: number
): [number, number, number] {
  return [
    Math.min(255, Math.max(0, Math.round(rgb[0] * factor))),
    Math.min(255, Math.max(0, Math.round(rgb[1] * factor))),
    Math.min(255, Math.max(0, Math.round(rgb[2] * factor))),
  ];
}

/** Deterministic fallback appearance for remote players without synced appearance */
export function defaultAppearanceForPlayer(playerId: number): CharacterAppearance {
  const palette = ['#38bdf8', '#f472b6', '#34d399', '#fbbf24', '#a78bfa', '#fb7185'];
  const topColor = palette[Math.abs(playerId) % palette.length];
  return {
    ...DEFAULT_APPEARANCE,
    bodyType: playerId % 2 === 0 ? 'male' : 'female',
    colors: {
      ...DEFAULT_APPEARANCE.colors,
      top: topColor,
    },
  };
}

