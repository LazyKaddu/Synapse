import { type JSX, useCallback, useEffect, useMemo, useState } from 'react';
import { authService } from '../../api/auth.ts';
import type { CharacterAppearance } from '../../engine/character/characterTypes.ts';
import { useAuthStore } from '../../store/authStore.ts';
import { useCharacterAppearanceStore } from '../../store/characterAppearanceStore.ts';
import { CharacterEditorModal } from '../components/CharacterEditorModal.tsx';
import {
  AboutModal,
  AuthModal,
  ContactModal,
  PIXEL_BTN_BASE,
  PIXEL_BTN_PRIMARY,
  PIXEL_BTN_SMALL,
  PIXEL_KEYCAP,
  PIXEL_PANEL,
} from '../components/home/HomeModals.tsx';
import { PixelBackdropCanvas } from '../components/home/PixelBackdropCanvas.tsx';

export interface HomeProps {
  onStartGame: () => void;
}

type ActiveModal = null | 'character' | 'auth' | 'contact' | 'about';

interface MenuItem {
  id: 'start' | 'character' | 'contact' | 'about';
  label: string;
  primary?: boolean;
}

export default function Home({ onStartGame }: HomeProps): JSX.Element {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const username = useAuthStore((s) => s.username);
  const email = useAuthStore((s) => s.email);
  const selectedCharacter = useAuthStore((s) => s.selectedCharacter);
  const savedAppearance = useCharacterAppearanceStore((s) => s.appearance);

  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [startingGame, setStartingGame] = useState(false);
  const [livePreviewAppearance, setLivePreviewAppearance] =
    useState<CharacterAppearance | null>(null);

  const activeHeroAppearance = livePreviewAppearance ?? savedAppearance;

  const menuItems: MenuItem[] = useMemo(
    () => [
      { id: 'start', label: 'Start game', primary: true },
      { id: 'character', label: 'Character design' },
      { id: 'contact', label: 'Contact us' },
      { id: 'about', label: 'About' },
    ],
    []
  );

  const handleStartGame = useCallback(async () => {
    if (startingGame) return;

    const authState = useAuthStore.getState();
    if (!authState.isAuthenticated || !authState.accessToken) {
      onStartGame();
      return;
    }

    setStartingGame(true);
    try {
      let character = authState.selectedCharacter;
      if (!character) {
        let chars = authState.characters;
        if (!chars || chars.length === 0) {
          chars = await authService.fetchCharacters();
        }
        if (chars.length > 0) {
          character = chars[0];
        } else {
          const fallbackName =
            authState.username || authState.email?.split('@')[0] || 'Explorer';
          character = await authService.createCharacter({
            name: fallbackName,
            classId: 0,
          });
        }
        authState.setSelectedCharacter(character);
      }

      if (character?.id) {
        await authService.joinWorld(character.id);
      }
    } catch (err) {
      console.warn('Online world join failed, falling back to local mode:', err);
    } finally {
      setStartingGame(false);
      onStartGame();
    }
  }, [onStartGame, startingGame]);

  const activateMenuItem = useCallback(
    (id: MenuItem['id']) => {
      if (id === 'start') {
        void handleStartGame();
      } else if (id === 'character') {
        setActiveModal('character');
      } else if (id === 'contact') {
        setActiveModal('contact');
      } else if (id === 'about') {
        setActiveModal('about');
      }
    },
    [handleStartGame]
  );

  // Keyboard navigation on the title menu when no modal is open
  useEffect(() => {
    if (activeModal !== null) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + menuItems.length) % menuItems.length);
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % menuItems.length);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activateMenuItem(menuItems[selectedIndex].id);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeModal, activateMenuItem, menuItems, selectedIndex]);

  const topLeftLabel = isAuthenticated
    ? selectedCharacter?.name || username || email?.split('@')[0] || 'Explorer'
    : 'Login / Signup';

  return (
    <div className="relative flex h-dvh w-screen select-none flex-col justify-between overflow-hidden bg-[var(--ui-bg)] font-sans text-[var(--ui-fg)]">
      <PixelBackdropCanvas heroAppearance={activeHeroAppearance} />
      <div
        className="pointer-events-none absolute inset-0 z-[1] bg-[repeating-linear-gradient(to_bottom,transparent_0px,transparent_3px,rgba(0,0,0,0.1)_4px)]"
        aria-hidden="true"
      />

      {/* Top Bar: Login/Profile on Top-Left, Realm status on Top-Right */}
      <header className="relative z-[2] flex items-center justify-between gap-3 px-6 py-4">
        <button
          type="button"
          onClick={() => setActiveModal('auth')}
          className={`${PIXEL_BTN_SMALL} ${
            isAuthenticated ? 'border-[var(--ui-accent)]' : ''
          }`}
        >
          <span
            className={`inline-block h-2 w-2 ${
              isAuthenticated ? 'bg-[var(--ui-accent)]' : 'bg-[var(--ui-fg)]/45'
            }`}
          />
          <span>{topLeftLabel}</span>
        </button>

        <div
          className={`${PIXEL_PANEL} inline-flex h-8 items-center gap-2 px-3 text-xs text-[var(--ui-fg)]/80`}
        >
          <span className="inline-block h-2 w-2 bg-[var(--ui-accent)]" />
          <span>Realm 01 · Online</span>
        </div>
      </header>

      {/* Centered Title + Navigation Menu */}
      <main className="relative z-[2] flex min-h-0 flex-1 flex-col items-center justify-center gap-6 px-6 pb-8">
        <div className="text-center">
          <h1 className="m-0 font-['Press_Start_2P',ui-monospace,monospace] text-[clamp(28px,4.5vw,48px)] font-normal leading-[1.1] tracking-[0.12em] text-[var(--ui-accent)] [text-shadow:0_4px_0_var(--ui-bg),0_8px_0_var(--ui-bg)]">
            SYNAPSE
          </h1>
          <p className="mt-3 text-sm font-medium tracking-[0.04em] text-[var(--ui-fg)]/80 [text-shadow:0_2px_0_var(--ui-bg)]">
            Build, explore, and connect
          </p>
        </div>

        <nav
          aria-label="Main Menu"
          className={`${PIXEL_PANEL} flex w-full max-w-[340px] flex-col gap-3 p-4`}
        >
          {menuItems.map((item, idx) => {
            const isSelected = idx === selectedIndex;
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setSelectedIndex(idx)}
                onFocus={() => setSelectedIndex(idx)}
                onClick={() => activateMenuItem(item.id)}
                data-active={isSelected}
                className={`${PIXEL_BTN_BASE} ${item.primary ? PIXEL_BTN_PRIMARY : ''}`}
              >
                <span
                  className={`inline-flex w-3 items-center justify-center text-xs leading-none ${
                    item.primary ? 'text-[var(--ui-bg)]' : 'text-[var(--ui-accent)]'
                  }`}
                  aria-hidden="true"
                >
                  {isSelected ? '▶' : ''}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </main>

      {/* Grounded Bottom Bar */}
      <footer className="relative z-[2] flex items-center justify-between border-t border-[var(--ui-fg)]/15 bg-[var(--ui-bg)]/85 px-6 py-2 text-xs text-[var(--ui-fg)]/75">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <kbd className={PIXEL_KEYCAP}>↑↓</kbd> Select
          </span>
          <span className="inline-flex items-center gap-1.5">
            <kbd className={PIXEL_KEYCAP}>Enter</kbd> Confirm
          </span>
          <span className="inline-flex items-center gap-1.5">
            <kbd className={PIXEL_KEYCAP}>Esc</kbd> Close
          </span>
        </div>
        <span className="font-mono tabular-nums text-[var(--ui-fg)]/55">v0.1</span>
      </footer>

      {/* Modals */}
      {activeModal === 'character' && (
        <CharacterEditorModal
          onPreviewChange={setLivePreviewAppearance}
          onClose={() => {
            setLivePreviewAppearance(null);
            setActiveModal(null);
          }}
        />
      )}
      {activeModal === 'auth' && (
        <AuthModal onClose={() => setActiveModal(null)} />
      )}
      {activeModal === 'contact' && (
        <ContactModal onClose={() => setActiveModal(null)} />
      )}
      {activeModal === 'about' && (
        <AboutModal onClose={() => setActiveModal(null)} />
      )}
    </div>
  );
}
