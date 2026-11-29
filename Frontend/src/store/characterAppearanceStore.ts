import { create } from 'zustand';
import {
  DEFAULT_APPEARANCE,
  type CharacterAppearance,
} from '../engine/character/characterTypes.ts';

const STORAGE_KEY = 'synapse_character_appearance';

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
  remoteAppearances: Map<number, CharacterAppearance>;
  isCharacterEditorOpen: boolean;

  setAppearance: (appearance: CharacterAppearance) => void;
  setRemoteAppearance: (characterId: number, appearance: CharacterAppearance) => void;
  setCharacterEditorOpen: (open: boolean) => void;
  toggleCharacterEditor: () => void;
}

export const useCharacterAppearanceStore = create<CharacterAppearanceState>((set) => ({
  appearance: loadSavedAppearance(),
  remoteAppearances: new Map(),
  isCharacterEditorOpen: false,

  setAppearance: (appearance) => {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance));
      } catch {
        // Ignore storage quota errors
      }
    }
    set({ appearance });
  },

  setRemoteAppearance: (characterId, appearance) =>
    set((state) => {
      const next = new Map(state.remoteAppearances);
      next.set(characterId, appearance);
      return { remoteAppearances: next };
    }),

  setCharacterEditorOpen: (open) => set({ isCharacterEditorOpen: open }),
  toggleCharacterEditor: () =>
    set((state) => ({ isCharacterEditorOpen: !state.isCharacterEditorOpen })),
}));

