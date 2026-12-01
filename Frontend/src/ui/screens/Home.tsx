import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ANIMATION_META,
  CHARACTER_FRAME_SIZE,
  DIRECTIONS_8,
  type AnimationState,
} from '../../engine/character/characterTypes.ts';
import { CharacterSpriteBuilder } from '../../engine/character/CharacterSpriteBuilder.ts';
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
  id: 'start' | 'character' | 'auth' | 'contact' | 'about';
  label: string;
  primary?: boolean;
}

export default function Home({ onStartGame }: HomeProps): JSX.Element {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const username = useAuthStore((s) => s.username);
  const email = useAuthStore((s) => s.email);
  const appearance = useCharacterAppearanceStore((s) => s.appearance);

  const [activeModal, setActiveModal] = useState<ActiveModal>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [previewAnim, setPreviewAnim] = useState<AnimationState>('idle');

  const spriteCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const menuItems: MenuItem[] = useMemo(
    () => [
      { id: 'start', label: 'Start game', primary: true },
      { id: 'character', label: 'Character design' },
      { id: 'auth', label: isAuthenticated ? 'Account pass' : 'Login / Signup' },
      { id: 'contact', label: 'Contact us' },
      { id: 'about', label: 'About' },
    ],
    [isAuthenticated]
  );

  const activateMenuItem = useCallback(
    (id: MenuItem['id']) => {
      if (id === 'start') {
        onStartGame();
      } else if (id === 'character') {
        setActiveModal('character');
      } else if (id === 'auth') {
        setActiveModal('auth');
      } else if (id === 'contact') {
        setActiveModal('contact');
      } else if (id === 'about') {
        setActiveModal('about');
      }
    },
    [onStartGame]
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

  // Live animated pixel character sprite preview
  useEffect(() => {
    let cancelled = false;
    let rafId = 0;
    let frameIdx = 0;
    let lastTime = performance.now();
    let stripCanvas: HTMLCanvasElement | null = null;

    void CharacterSpriteBuilder.renderAnimationStripCanvas(appearance, previewAnim).then(
      (strip) => {
        if (cancelled) return;
        stripCanvas = strip;
        const meta = ANIMATION_META[previewAnim];
        const dirRow = DIRECTIONS_8.indexOf('S');

        const tick = (now: number) => {
          if (cancelled) return;
          const dt = (now - lastTime) / 1000;
          if (dt >= 1 / meta.fps) {
            lastTime = now;
            frameIdx = (frameIdx + 1) % meta.frames;
          }
          const target = spriteCanvasRef.current;
          if (target && stripCanvas) {
            const ctx = target.getContext('2d');
            if (ctx) {
              ctx.imageSmoothingEnabled = false;
              ctx.clearRect(0, 0, target.width, target.height);
              ctx.drawImage(
                stripCanvas,
                frameIdx * CHARACTER_FRAME_SIZE,
                dirRow * CHARACTER_FRAME_SIZE,
                CHARACTER_FRAME_SIZE,
                CHARACTER_FRAME_SIZE,
                0,
                0,
                target.width,
                target.height
              );
            }
          }
          rafId = requestAnimationFrame(tick);
        };

        rafId = requestAnimationFrame(tick);
      }
    );

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [appearance, previewAnim]);

  const playerLabel = isAuthenticated
    ? username || email?.split('@')[0] || 'Explorer'
    : 'Guest explorer';

  return (
    <div className="relative flex h-dvh w-screen select-none flex-col justify-between overflow-hidden bg-[#0b0e1a] font-sans text-[#f2efe4]">
      <PixelBackdropCanvas />
      <div
        className="pointer-events-none absolute inset-0 z-[1] bg-[repeating-linear-gradient(to_bottom,transparent_0px,transparent_3px,rgba(0,0,0,0.1)_4px)]"
        aria-hidden="true"
      />

      {/* Top Bar */}
      <header className="relative z-[2] flex items-center justify-between gap-3 px-6 py-4">
        <div
          className={`${PIXEL_PANEL} inline-flex h-8 items-center gap-2 px-3 text-xs text-slate-300`}
        >
          <span className="inline-block h-2 w-2 bg-[#52b788]" />
          <span>Realm 01 · Online</span>
        </div>

        <button
          type="button"
          onClick={() => setActiveModal('auth')}
          className={`${PIXEL_BTN_SMALL} ${
            isAuthenticated ? 'border-[#52b788]' : 'border-[#353f5e]'
          }`}
        >
          <span
            className={`inline-block h-2 w-2 ${
              isAuthenticated ? 'bg-amber-200' : 'bg-slate-500'
            }`}
          />
          <span>{playerLabel}</span>
        </button>
      </header>

      {/* Center Stage */}
      <main className="relative z-[2] flex min-h-0 flex-1 flex-col items-center justify-center gap-6 px-6">
        {/* Title Emblem */}
        <div className="text-center">
          <h1 className="m-0 font-['Press_Start_2P',ui-monospace,monospace] text-[clamp(28px,4.5vw,48px)] font-normal leading-[1.1] tracking-[0.12em] text-amber-200 [text-shadow:0_4px_0_#92400e,0_8px_0_#3b1806]">
            SYNAPSE
          </h1>
          <p className="mt-3 text-sm font-medium tracking-[0.04em] text-slate-300 [text-shadow:0_2px_0_#090c17]">
            Build, explore, and connect
          </p>
        </div>

        {/* Menu + Hero Pedestal */}
        <div className="flex w-full max-w-[640px] flex-col items-stretch justify-center gap-4 md:flex-row md:gap-6">
          {/* Main 5-Button RPG Menu */}
          <nav
            aria-label="Main Menu"
            className={`${PIXEL_PANEL} flex w-full flex-1 flex-col gap-3 p-4 md:max-w-[360px]`}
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
                    className="inline-flex w-3 items-center justify-center text-xs leading-none text-[#f6bd60]"
                    aria-hidden="true"
                  >
                    {isSelected ? '▶' : ''}
                  </span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Live Pixel Character Preview Pedestal */}
          <aside
            className={`${PIXEL_PANEL} hidden w-56 flex-col items-center justify-between gap-3 p-4 md:flex`}
          >
            <div className="flex w-full items-center justify-between text-xs font-medium text-slate-300">
              <span>Your hero</span>
              <button
                type="button"
                onClick={() => setPreviewAnim((a) => (a === 'idle' ? 'walk' : 'idle'))}
                className="cursor-pointer border border-[#353f5e] bg-[#1b2238] px-2 py-0.5 text-[11px] text-amber-200 hover:border-[#f6bd60]"
              >
                {previewAnim === 'idle' ? 'Idle' : 'Walk'}
              </button>
            </div>

            <div
              onClick={() => setActiveModal('character')}
              title="Customize hero"
              className="relative flex min-h-[152px] w-full flex-1 cursor-pointer items-center justify-center border-2 border-[#262e47] bg-[#0b0e1a]"
            >
              {/* Pixel turf pedestal */}
              <div className="absolute bottom-4 h-3 w-24 border-t-[3px] border-[#52b788] bg-[#1f4531] shadow-[0_4px_0_#0e2218]" />
              <canvas
                ref={spriteCanvasRef}
                width={128}
                height={128}
                className="relative z-[1] [image-rendering:pixelated]"
              />
            </div>

            <button
              type="button"
              onClick={() => setActiveModal('character')}
              className={`${PIXEL_BTN_SMALL} w-full`}
            >
              Customize hero
            </button>
          </aside>
        </div>
      </main>

      {/* Grounded Bottom Bar */}
      <footer className="relative z-[2] flex items-center justify-between border-t border-[#353f5e]/50 bg-[#0b0e1a]/80 px-6 py-2 text-xs text-slate-300">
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
        <span className="font-mono tabular-nums text-slate-400">v0.1</span>
      </footer>

      {/* Modals */}
      {activeModal === 'character' && (
        <CharacterEditorModal onClose={() => setActiveModal(null)} />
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
