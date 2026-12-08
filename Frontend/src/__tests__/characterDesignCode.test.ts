import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_APPEARANCE,
  type AccessoryStyle,
  type BodyType,
  type CharacterAppearance,
  type ShoeStyle,
  type TopStyle,
} from '../engine/character/characterTypes.ts';
import {
  encodeDesignCode,
  decodeDesignCode,
} from '../engine/character/characterDesignCode.ts';

const SWATCH_PALETTES = {
  skin: ['#ffdfc4', '#f0c098', '#d49a6a', '#a66e46', '#6b442b', '#86efac'],
  hair: ['#1e1b18', '#502808', '#784018', '#d97706', '#eab308', '#e11d48', '#38bdf8', '#f8fafc'],
  eyes: ['#2860c8', '#16a34a', '#78350f', '#475569', '#9333ea', '#dc2626'],
  top: ['#3090d8', '#ef4444', '#22c55e', '#f59e0b', '#8b5cf6', '#ec4899', '#1e293b', '#f8fafc'],
  bottom: ['#405470', '#1e293b', '#78350f', '#374151', '#1d4ed8', '#065f46', '#f1f5f9'],
  shoes: ['#c02828', '#111827', '#f8fafc', '#2563eb', '#d97706', '#16a34a', '#9333ea'],
  accessory: ['#d8a820', '#ef4444', '#38bdf8', '#10b981', '#1e293b', '#f8fafc', '#a855f7'],
} as const;

describe('characterDesignCode', () => {
  it('encodeDesignCode produces an 11-digit numeric string for DEFAULT_APPEARANCE and custom appearances', () => {
    const defaultCode = encodeDesignCode(DEFAULT_APPEARANCE);
    assert.match(defaultCode, /^\d{11}$/);

    const custom: CharacterAppearance = {
      bodyType: 'female',
      shoes: 'boots',
      top: 'jacket',
      accessory: 'backpack',
      colors: {
        skin: SWATCH_PALETTES.skin[4],
        hair: SWATCH_PALETTES.hair[5],
        eyes: SWATCH_PALETTES.eyes[3],
        top: SWATCH_PALETTES.top[6],
        bottom: SWATCH_PALETTES.bottom[2],
        shoes: SWATCH_PALETTES.shoes[1],
        accessory: SWATCH_PALETTES.accessory[6],
      },
    };
    const customCode = encodeDesignCode(custom);
    assert.match(customCode, /^\d{11}$/);
    assert.notEqual(customCode, defaultCode);
  });

  it('decodeDesignCode round-trips palette-based CharacterAppearance values accurately', () => {
    const bodyTypes: BodyType[] = ['male', 'female'];
    const shoeStyles: ShoeStyle[] = ['sneakers', 'boots', 'sandals'];
    const topStyles: TopStyle[] = ['tshirt', 'hoodie', 'jacket'];
    const accessoryStyles: AccessoryStyle[] = ['none', 'cap', 'beanie', 'glasses', 'backpack'];

    for (let i = 0; i < 12; i++) {
      const appearance: CharacterAppearance = {
        bodyType: bodyTypes[i % bodyTypes.length],
        shoes: shoeStyles[i % shoeStyles.length],
        top: topStyles[i % topStyles.length],
        accessory: accessoryStyles[i % accessoryStyles.length],
        colors: {
          skin: SWATCH_PALETTES.skin[i % SWATCH_PALETTES.skin.length],
          hair: SWATCH_PALETTES.hair[(i + 1) % SWATCH_PALETTES.hair.length],
          eyes: SWATCH_PALETTES.eyes[(i + 2) % SWATCH_PALETTES.eyes.length],
          top: SWATCH_PALETTES.top[(i + 3) % SWATCH_PALETTES.top.length],
          bottom: SWATCH_PALETTES.bottom[(i + 4) % SWATCH_PALETTES.bottom.length],
          shoes: SWATCH_PALETTES.shoes[(i + 5) % SWATCH_PALETTES.shoes.length],
          accessory: SWATCH_PALETTES.accessory[(i + 6) % SWATCH_PALETTES.accessory.length],
        },
      };

      const code = encodeDesignCode(appearance);
      assert.match(code, /^\d{11}$/);
      const decoded = decodeDesignCode(code);
      assert.deepEqual(decoded, appearance);
    }

    assert.deepEqual(decodeDesignCode(encodeDesignCode(DEFAULT_APPEARANCE)), DEFAULT_APPEARANCE);
  });

  it('maps custom non-palette hex colors to the nearest swatch', () => {
    const slightlyOff: CharacterAppearance = {
      ...DEFAULT_APPEARANCE,
      colors: {
        ...DEFAULT_APPEARANCE.colors,
        skin: '#f1c199', // very close to '#f0c098'
        top: '#ee4545', // very close to '#ef4444'
      },
    };

    const code = encodeDesignCode(slightlyOff);
    assert.match(code, /^\d{11}$/);

    const decoded = decodeDesignCode(code);
    assert.equal(decoded.colors.skin, '#f0c098');
    assert.equal(decoded.colors.top, '#ef4444');
  });

  it('falls back safely to DEFAULT_APPEARANCE for malformed, empty, or out-of-range codes', () => {
    const invalidCodes = [
      '',
      'abc',
      '12345',
      '123456789012',
      '0000000000a',
      '99999999999',
    ];

    for (const bad of invalidCodes) {
      assert.deepEqual(decodeDesignCode(bad), DEFAULT_APPEARANCE);
    }
  });
});
