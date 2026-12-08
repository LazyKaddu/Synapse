import { create } from 'zustand';
import {
  DEFAULT_APPEARANCE,
  type CharacterAppearance,
} from '../engine/character/characterTypes.ts';
import {
  decodeDesignCode,
  encodeDesignCode,
} from '../engine/character/characterDesignCode.ts';

const STORAGE_KEY = 'synapse_character_appearance';

function saveAppearanceToStorage(appearance: CharacterAppearance): void {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance));
    } catch {
      // Ignore storage quota errors
    }
  }
}

function loadSavedAppearance(): CharacterAppearance {
  if (typeof localStorage === 'undefined') return DEFAULT_APPEARANCE;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_APPEARANCE;
    const parsed = JSON.parse(raw) as Partial<CharacterAppearance>;
    return {
      ...DEFAULT_APPEARANCE,
      ...parsed,
      colors: {
        ...DEFAULT_APPEARANCE.colors,
        ...(parsed.colors ?? {}),
      },
    };
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

interface CharacterAppearanceState {
  appearance: CharacterAppearance;
  designCode: string;
  remoteAppearances: Map<number, CharacterAppearance>;
  isCharacterEditorOpen: boolean;

  setAppearance: (appearance: CharacterAppearance) => void;
  setDesignCode: (code: string) => void;
  setRemoteAppearance: (characterId: number, appearance: CharacterAppearance) => void;
  setRemoteDesignCode: (characterId: number, designCode: string) => void;
  setCharacterEditorOpen: (open: boolean) => void;
  toggleCharacterEditor: () => void;
}

const initialAppearance = loadSavedAppearance();

export const useCharacterAppearanceStore = create<CharacterAppearanceState>((set) => ({
  appearance: initialAppearance,
  designCode: encodeDesignCode(initialAppearance),
  remoteAppearances: new Map(),
  isCharacterEditorOpen: false,

  setAppearance: (appearance) => {
    saveAppearanceToStorage(appearance);
    set({ appearance, designCode: encodeDesignCode(appearance) });
  },

  setDesignCode: (code) => {
    const appearance = decodeDesignCode(code);
    saveAppearanceToStorage(appearance);
    set({ appearance, designCode: encodeDesignCode(appearance) });
  },

  setRemoteAppearance: (characterId, appearance) =>
    set((state) => {
      const next = new Map(state.remoteAppearances);
      next.set(characterId, appearance);
      return { remoteAppearances: next };
    }),

  setRemoteDesignCode: (characterId, designCode) =>
    set((state) => {
      const next = new Map(state.remoteAppearances);
      next.set(characterId, decodeDesignCode(designCode));
      return { remoteAppearances: next };
    }),

  setCharacterEditorOpen: (open) => set({ isCharacterEditorOpen: open }),
  toggleCharacterEditor: () =>
    set((state) => ({ isCharacterEditorOpen: !state.isCharacterEditorOpen })),
}));

