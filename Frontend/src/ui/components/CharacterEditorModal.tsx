import React, { useEffect, useRef, useState } from 'react';
import {
  ANIMATION_META,
  ANIMATION_STATES,
  CHARACTER_FRAME_SIZE,
  DEFAULT_APPEARANCE,
  DIRECTIONS_8,
  type AccessoryStyle,
  type AnimationState,
  type BodyType,
  type CharacterAppearance,
  type ColorRegion,
  type Direction8,
  type ShoeStyle,
  type TopStyle,
} from '../../engine/character/characterTypes.ts';
import {
  CharacterSpriteBuilder,
  type EditorViewKind,
} from '../../engine/character/CharacterSpriteBuilder.ts';
import { useCharacterAppearanceStore } from '../../store/characterAppearanceStore.ts';
import { useAuthStore } from '../../store/authStore.ts';
import { apiClient } from '../../api/client.ts';
import { gameSocket } from '../../network/socket.ts';
import {
  PIXEL_BTN_SMALL,
  PIXEL_BTN_SMALL_PRIMARY,
  PIXEL_PANEL,
} from './home/HomeModals.tsx';

interface CharacterEditorModalProps {
  onClose: () => void;
  onPreviewChange?: (appearance: CharacterAppearance) => void;
}

const VIEW_LABELS: Array<{ key: EditorViewKind; label: string }> = [
  { key: 'front', label: 'Front' },
  { key: 'back', label: 'Back' },
  { key: 'side', label: 'Side' },
  { key: 'top', label: 'Top' },
  { key: 'bottom', label: 'Bottom' },
];

const REGION_LABELS: Array<{ key: ColorRegion; label: string }> = [
  { key: 'skin', label: 'Skin' },
  { key: 'hair', label: 'Hair' },
  { key: 'eyes', label: 'Eyes' },
  { key: 'top', label: 'Shirt / Top' },
  { key: 'bottom', label: 'Pants / Bottom' },
  { key: 'shoes', label: 'Shoes' },
  { key: 'accessory', label: 'Accessory' },
];

const SWATCH_PALETTES: Record<ColorRegion, string[]> = {
  skin: ['#ffdfc4', '#f0c098', '#d49a6a', '#a66e46', '#6b442b', '#86efac'],
  hair: ['#1e1b18', '#502808', '#784018', '#d97706', '#eab308', '#e11d48', '#38bdf8', '#f8fafc'],
  eyes: ['#2860c8', '#16a34a', '#78350f', '#475569', '#9333ea', '#dc2626'],
  top: ['#3090d8', '#ef4444', '#22c55e', '#f59e0b', '#8b5cf6', '#ec4899', '#1e293b', '#f8fafc'],
  bottom: ['#405470', '#1e293b', '#78350f', '#374151', '#1d4ed8', '#065f46', '#f1f5f9'],
  shoes: ['#c02828', '#111827', '#f8fafc', '#2563eb', '#d97706', '#16a34a', '#9333ea'],
  accessory: ['#d8a820', '#ef4444', '#38bdf8', '#10b981', '#1e293b', '#f8fafc', '#a855f7'],
};

export const CharacterEditorModal: React.FC<CharacterEditorModalProps> = ({
  onClose,
  onPreviewChange,
}) => {
  const savedAppearance = useCharacterAppearanceStore((s) => s.appearance);
  const setAppearance = useCharacterAppearanceStore((s) => s.setAppearance);
  const selectedCharacter = useAuthStore((s) => s.selectedCharacter);

  const [draft, setDraft] = useState<CharacterAppearance>(() => ({
    ...savedAppearance,
    colors: { ...savedAppearance.colors },
  }));
  const [activeRegion, setActiveRegion] = useState<ColorRegion>('top');
  const [paintOnClick, setPaintOnClick] = useState(true);
  const [brushColor, setBrushColor] = useState(savedAppearance.colors.top);
  const [previewAnim, setPreviewAnim] = useState<AnimationState>('idle');
  const [previewDir, setPreviewDir] = useState<Direction8>('S');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const viewCanvasRefs = useRef<Partial<Record<EditorViewKind, HTMLCanvasElement | null>>>({});
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stripCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Sync brush color when switching active region
  useEffect(() => {
    onPreviewChange?.(draft);
  }, [draft, onPreviewChange]);

  const handleSelectRegion = (region: ColorRegion) => {
    setActiveRegion(region);
    setBrushColor(draft.colors[region]);
  };

  const applyColorToRegion = (region: ColorRegion, hex: string) => {
    setDraft((prev) => ({
      ...prev,
      colors: {
        ...prev.colors,
        [region]: hex,
      },
    }));
    if (region === activeRegion) {
      setBrushColor(hex);
    }
  };

  // Render the 5 static views whenever draft changes
  useEffect(() => {
    let cancelled = false;
    void CharacterSpriteBuilder.renderFiveViews(draft).then((views) => {
      if (cancelled) return;
      for (const { key } of VIEW_LABELS) {
        const target = viewCanvasRefs.current[key];
        const src = views[key];
        if (target && src) {
          const ctx = target.getContext('2d');
          if (ctx) {
            ctx.imageSmoothingEnabled = false;
            ctx.clearRect(0, 0, target.width, target.height);
            ctx.drawImage(src, 0, 0, target.width, target.height);
          }
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [draft]);

  // Render live animated sprite-strip preview
  useEffect(() => {
    let cancelled = false;
    let rafId = 0;
    let frameIdx = 0;
    let lastTime = performance.now();

    void CharacterSpriteBuilder.renderAnimationStripCanvas(draft, previewAnim).then((strip) => {
      if (cancelled) return;
      stripCanvasRef.current = strip;
      const meta = ANIMATION_META[previewAnim];
      const dirRow = DIRECTIONS_8.indexOf(previewDir);

      const tick = (now: number) => {
        if (cancelled) return;
        const dt = (now - lastTime) / 1000;
        if (dt >= 1 / meta.fps) {
          lastTime = now;
          frameIdx = (frameIdx + 1) % meta.frames;
        }
        const canvas = previewCanvasRef.current;
        const s = stripCanvasRef.current;
        if (canvas && s) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.imageSmoothingEnabled = false;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(
              s,
              frameIdx * CHARACTER_FRAME_SIZE,
              dirRow * CHARACTER_FRAME_SIZE,
              CHARACTER_FRAME_SIZE,
              CHARACTER_FRAME_SIZE,
              0,
              0,
              canvas.width,
              canvas.height
            );
          }
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [draft, previewAnim, previewDir]);

  const handleViewClick = async (
    view: EditorViewKind,
    e: React.MouseEvent<HTMLCanvasElement>
  ) => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * CHARACTER_FRAME_SIZE;
    const py = ((e.clientY - rect.top) / rect.height) * CHARACTER_FRAME_SIZE;

    const region = await CharacterSpriteBuilder.getRegionAtViewPixel(
      draft.bodyType,
      view,
      px,
      py
    );
    if (!region) return;

    setActiveRegion(region);
    if (paintOnClick) {
      applyColorToRegion(region, brushColor);
      setStatusMessage(`Recolored ${region} (${brushColor})`);
    } else {
      setBrushColor(draft.colors[region]);
      setStatusMessage(`Selected ${region}`);
    }
  };

  const handleRandomize = () => {
    const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)];
    const next: CharacterAppearance = {
      bodyType: pick(['male', 'female'] as const),
      shoes: pick(['sneakers', 'boots', 'sandals'] as const),
      top: pick(['tshirt', 'hoodie', 'jacket'] as const),
      accessory: pick(['none', 'cap', 'beanie', 'glasses', 'backpack'] as const),
      colors: {
        skin: pick(SWATCH_PALETTES.skin),
        hair: pick(SWATCH_PALETTES.hair),
        eyes: pick(SWATCH_PALETTES.eyes),
        top: pick(SWATCH_PALETTES.top),
        bottom: pick(SWATCH_PALETTES.bottom),
        shoes: pick(SWATCH_PALETTES.shoes),
        accessory: pick(SWATCH_PALETTES.accessory),
      },
    };
    setDraft(next);
    setBrushColor(next.colors[activeRegion]);
  };

  const handleSave = async () => {
    setIsSaving(true);
    setAppearance(draft);
    if (gameSocket.isConnected) {
      gameSocket.sendAppearanceUpdate(draft);
    }
    if (selectedCharacter?.id) {
      try {
        await apiClient.updateCharacterAppearance(selectedCharacter.id, draft);
      } catch {
        // Local appearance is already saved even if offline/unauthenticated
      }
    }
    setIsSaving(false);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[1200] flex items-center justify-center bg-[var(--ui-bg)]/80 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`${PIXEL_PANEL} flex max-h-[92vh] w-[min(1040px,96vw)] flex-col overflow-hidden text-[var(--ui-fg)]`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b-2 border-[var(--ui-fg)]/25 bg-[var(--ui-fg)]/5 px-5 py-3">
          <div>
            <h2 className="m-0 text-base font-semibold text-[var(--ui-accent)]">
              Character design
            </h2>
            <p className="mt-0.5 text-xs text-[var(--ui-fg)]/70">
              Click any region on the 5 views to recolor it. Changes update the hero in real time.
            </p>
          </div>
          <button onClick={onClose} className={PIXEL_BTN_SMALL}>
            Close [Esc]
          </button>
        </div>

        {/* Body */}
        <div className="grid grid-cols-1 gap-4 overflow-y-auto p-4 lg:grid-cols-[1.35fr_1fr] [scrollbar-color:var(--ui-fg)_var(--ui-bg)] [scrollbar-width:thin]">
          {/* Left: 5-View Color Editor + Live Animated Preview */}
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[var(--ui-fg)]/85">
                5-view canvas (click to {paintOnClick ? 'paint' : 'select'})
              </span>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--ui-fg)]/80">
                <input
                  type="checkbox"
                  checked={paintOnClick}
                  onChange={(e) => setPaintOnClick(e.target.checked)}
                  className="accent-[var(--ui-accent)]"
                />
                Paint on click
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              {VIEW_LABELS.map(({ key, label }) => (
                <div
                  key={key}
                  className="flex flex-col items-center gap-1.5 border-2 border-[var(--ui-fg)]/20 bg-[var(--ui-bg)] p-2"
                >
                  <canvas
                    ref={(el) => {
                      viewCanvasRefs.current[key] = el;
                    }}
                    width={128}
                    height={128}
                    onClick={(e) => void handleViewClick(key, e)}
                    className="h-24 w-24 cursor-crosshair border border-[var(--ui-fg)]/15 bg-[var(--ui-fg)]/5 [image-rendering:pixelated]"
                  />
                  <span className="text-[11px] font-medium text-[var(--ui-fg)]/70">
                    {label} view
                  </span>
                </div>
              ))}

              {/* Live Animated Preview in 6th grid cell */}
              <div className="flex flex-col items-center gap-1.5 border-2 border-[var(--ui-accent)] bg-[var(--ui-bg)] p-2">
                <canvas
                  ref={previewCanvasRef}
                  width={128}
                  height={128}
                  className="h-24 w-24 border border-[var(--ui-fg)]/15 bg-[var(--ui-fg)]/5 [image-rendering:pixelated]"
                />
                <span className="text-[11px] font-semibold text-[var(--ui-accent)]">
                  Live ({previewAnim} · {previewDir})
                </span>
              </div>
            </div>

            {/* Animation & 8-Direction Preview Controls */}
            <div className="flex flex-col gap-2.5 border-2 border-[var(--ui-fg)]/20 bg-[var(--ui-bg)] p-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs text-[var(--ui-fg)]/70">Animation:</span>
                {ANIMATION_STATES.map((anim) => (
                  <button
                    key={anim}
                    type="button"
                    onClick={() => setPreviewAnim(anim)}
                    className={`cursor-pointer border px-2.5 py-1 text-xs capitalize transition-colors ${
                      previewAnim === anim
                        ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] font-semibold text-[var(--ui-bg)]'
                        : 'border-[var(--ui-fg)]/25 bg-[var(--ui-fg)]/10 text-[var(--ui-fg)] hover:border-[var(--ui-accent)]'
                    }`}
                  >
                    {anim}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-xs text-[var(--ui-fg)]/70">Direction:</span>
                {DIRECTIONS_8.map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => setPreviewDir(dir)}
                    className={`cursor-pointer border px-2 py-1 font-mono text-[11px] font-semibold transition-colors ${
                      previewDir === dir
                        ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-[var(--ui-bg)]'
                        : 'border-[var(--ui-fg)]/25 bg-[var(--ui-fg)]/10 text-[var(--ui-fg)] hover:border-[var(--ui-accent)]'
                    }`}
                  >
                    {dir}
                  </button>
                ))}
              </div>
            </div>

            {statusMessage && (
              <div className="text-xs text-[var(--ui-accent)]">{statusMessage}</div>
            )}
          </div>

          {/* Right: Body Type, Wearables, & Color Palette */}
          <div className="flex flex-col gap-3">
            {/* Body Style */}
            <div className="border-2 border-[var(--ui-fg)]/20 bg-[var(--ui-bg)] p-3">
              <div className="mb-2 text-xs font-semibold text-[var(--ui-fg)]/85">
                Body style
              </div>
              <div className="flex gap-2">
                {(['male', 'female'] as BodyType[]).map((bt) => (
                  <button
                    key={bt}
                    type="button"
                    onClick={() => setDraft((p) => ({ ...p, bodyType: bt }))}
                    className={`flex-1 cursor-pointer border-2 px-3 py-2 text-xs font-semibold capitalize transition-colors ${
                      draft.bodyType === bt
                        ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-[var(--ui-bg)]'
                        : 'border-[var(--ui-fg)]/25 bg-[var(--ui-fg)]/10 text-[var(--ui-fg)] hover:border-[var(--ui-accent)]'
                    }`}
                  >
                    {bt}
                  </button>
                ))}
              </div>
            </div>

            {/* Wearables */}
            <div className="flex flex-col gap-2.5 border-2 border-[var(--ui-fg)]/20 bg-[var(--ui-bg)] p-3">
              <div className="text-xs font-semibold text-[var(--ui-fg)]/85">
                Wearables &amp; gear
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="flex flex-col gap-1 text-[11px] text-[var(--ui-fg)]/70">
                  Top / Outfit
                  <select
                    value={draft.top}
                    onChange={(e) => setDraft((p) => ({ ...p, top: e.target.value as TopStyle }))}
                    className="border-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] px-2 py-1.5 text-xs text-[var(--ui-fg)] outline-none focus:border-[var(--ui-accent)]"
                  >
                    <option value="tshirt">T-Shirt</option>
                    <option value="hoodie">Hoodie</option>
                    <option value="jacket">Jacket</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-[var(--ui-fg)]/70">
                  Shoes
                  <select
                    value={draft.shoes}
                    onChange={(e) => setDraft((p) => ({ ...p, shoes: e.target.value as ShoeStyle }))}
                    className="border-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] px-2 py-1.5 text-xs text-[var(--ui-fg)] outline-none focus:border-[var(--ui-accent)]"
                  >
                    <option value="sneakers">Sneakers</option>
                    <option value="boots">Boots</option>
                    <option value="sandals">Sandals</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-[var(--ui-fg)]/70">
                  Accessory
                  <select
                    value={draft.accessory}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, accessory: e.target.value as AccessoryStyle }))
                    }
                    className="border-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] px-2 py-1.5 text-xs text-[var(--ui-fg)] outline-none focus:border-[var(--ui-accent)]"
                  >
                    <option value="none">None</option>
                    <option value="cap">Cap</option>
                    <option value="beanie">Beanie</option>
                    <option value="glasses">Glasses</option>
                    <option value="backpack">Backpack</option>
                  </select>
                </label>
              </div>
            </div>

            {/* Color Region Selector & Palette */}
            <div className="flex flex-col gap-2.5 border-2 border-[var(--ui-fg)]/20 bg-[var(--ui-bg)] p-3">
              <div className="text-xs font-semibold text-[var(--ui-fg)]/85">
                Color region
              </div>

              <div className="flex flex-wrap gap-1.5">
                {REGION_LABELS.map(({ key, label }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleSelectRegion(key)}
                    className={`flex cursor-pointer items-center gap-1.5 border px-2.5 py-1 text-xs transition-colors ${
                      activeRegion === key
                        ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)]/15 font-semibold text-[var(--ui-accent)]'
                        : 'border-[var(--ui-fg)]/20 bg-[var(--ui-fg)]/5 text-[var(--ui-fg)] hover:border-[var(--ui-accent)]'
                    }`}
                  >
                    <span
                      className="h-3 w-3 border border-[var(--ui-fg)]/40"
                      style={{ backgroundColor: draft.colors[key] }}
                    />
                    {label}
                  </button>
                ))}
              </div>

              <div className="mt-1 flex items-center gap-2.5">
                <input
                  type="color"
                  value={brushColor}
                  onChange={(e) => applyColorToRegion(activeRegion, e.target.value)}
                  className="h-8 w-10 cursor-pointer border border-[var(--ui-fg)]/25 bg-transparent p-0"
                />
                <span className="font-mono text-xs text-[var(--ui-fg)]/85">
                  {brushColor.toUpperCase()}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {SWATCH_PALETTES[activeRegion].map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => applyColorToRegion(activeRegion, hex)}
                    title={hex}
                    className={`h-6 w-6 cursor-pointer ${
                      draft.colors[activeRegion].toLowerCase() === hex.toLowerCase()
                        ? 'border-2 border-[var(--ui-accent)]'
                        : 'border border-[var(--ui-fg)]/25'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>

            {/* Footer Actions */}
            <div className="mt-auto flex gap-2">
              <button type="button" onClick={handleRandomize} className={PIXEL_BTN_SMALL}>
                Randomize
              </button>
              <button
                type="button"
                onClick={() => {
                  setDraft({ ...DEFAULT_APPEARANCE, colors: { ...DEFAULT_APPEARANCE.colors } });
                  setBrushColor(DEFAULT_APPEARANCE.colors[activeRegion]);
                }}
                className={PIXEL_BTN_SMALL}
              >
                Reset
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={isSaving}
                className={`${PIXEL_BTN_SMALL_PRIMARY} flex-1`}
              >
                {isSaving ? 'Saving...' : 'Save & Apply'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

