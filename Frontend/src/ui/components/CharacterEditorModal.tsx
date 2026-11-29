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

interface CharacterEditorModalProps {
  onClose: () => void;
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

export const CharacterEditorModal: React.FC<CharacterEditorModalProps> = ({ onClose }) => {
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
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1200,
        backgroundColor: 'rgba(2, 6, 23, 0.78)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        style={{
          width: 'min(1040px, 96vw)',
          maxHeight: '92vh',
          backgroundColor: '#0f172a',
          border: '1px solid rgba(148, 163, 184, 0.25)',
          borderRadius: 14,
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.65)',
          color: '#f8fafc',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 20px',
            borderBottom: '1px solid rgba(148, 163, 184, 0.18)',
            backgroundColor: '#1e293b',
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
              Character Personalizer (Color-Only 5-View Editor)
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: 12, color: '#94a3b8' }}>
              Click any region on the Front, Back, Side, Top, or Bottom views to recolor it. Template shape is preserved for sprite-strip animations.
            </p>
          </div>
          <button
            onClick={onClose}
            style={{
              background: 'rgba(148, 163, 184, 0.15)',
              border: '1px solid rgba(148, 163, 184, 0.25)',
              color: '#e2e8f0',
              borderRadius: 8,
              padding: '6px 12px',
              cursor: 'pointer',
              fontWeight: 600,
            }}
          >
            Close [Esc]
          </button>
        </div>

        {/* Body */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1.35fr 1fr',
            gap: 16,
            padding: 18,
            overflowY: 'auto',
          }}
        >
          {/* Left: 5-View Color Editor + Live Animated Preview */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 600, color: '#cbd5e1' }}>
                5-View Color Canvas (Click to {paintOnClick ? 'Paint' : 'Select'} Region)
              </span>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={paintOnClick}
                  onChange={(e) => setPaintOnClick(e.target.checked)}
                />
                Paint on click
              </label>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 10,
              }}
            >
              {VIEW_LABELS.map(({ key, label }) => (
                <div
                  key={key}
                  style={{
                    backgroundColor: '#1e293b',
                    border: '1px solid rgba(148, 163, 184, 0.2)',
                    borderRadius: 10,
                    padding: 8,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <canvas
                    ref={(el) => {
                      viewCanvasRefs.current[key] = el;
                    }}
                    width={128}
                    height={128}
                    onClick={(e) => void handleViewClick(key, e)}
                    style={{
                      width: 112,
                      height: 112,
                      imageRendering: 'pixelated',
                      cursor: 'crosshair',
                      backgroundColor: 'rgba(15, 23, 42, 0.7)',
                      borderRadius: 6,
                    }}
                  />
                  <span style={{ fontSize: 11, fontWeight: 600, color: '#94a3b8' }}>
                    {label} View
                  </span>
                </div>
              ))}

              {/* Live Animated Preview in 6th grid cell */}
              <div
                style={{
                  backgroundColor: '#1e293b',
                  border: '1px solid rgba(56, 189, 248, 0.35)',
                  borderRadius: 10,
                  padding: 8,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <canvas
                  ref={previewCanvasRef}
                  width={128}
                  height={128}
                  style={{
                    width: 112,
                    height: 112,
                    imageRendering: 'pixelated',
                    backgroundColor: 'rgba(15, 23, 42, 0.9)',
                    borderRadius: 6,
                  }}
                />
                <span style={{ fontSize: 11, fontWeight: 700, color: '#38bdf8' }}>
                  Live Strip ({previewAnim} · {previewDir})
                </span>
              </div>
            </div>

            {/* Animation & 8-Direction Preview Controls */}
            <div
              style={{
                backgroundColor: '#1e293b',
                border: '1px solid rgba(148, 163, 184, 0.2)',
                borderRadius: 10,
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: '#94a3b8', marginRight: 4 }}>Animation:</span>
                {ANIMATION_STATES.map((anim) => (
                  <button
                    key={anim}
                    onClick={() => setPreviewAnim(anim)}
                    style={{
                      padding: '4px 10px',
                      borderRadius: 6,
                      border: '1px solid rgba(148,163,184,0.25)',
                      backgroundColor: previewAnim === anim ? '#0284c7' : '#0f172a',
                      color: '#f8fafc',
                      fontSize: 12,
                      cursor: 'pointer',
                      textTransform: 'capitalize',
                    }}
                  >
                    {anim}
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: '#94a3b8', marginRight: 4 }}>Direction:</span>
                {DIRECTIONS_8.map((dir) => (
                  <button
                    key={dir}
                    onClick={() => setPreviewDir(dir)}
                    style={{
                      padding: '4px 8px',
                      borderRadius: 6,
                      border: '1px solid rgba(148,163,184,0.25)',
                      backgroundColor: previewDir === dir ? '#0284c7' : '#0f172a',
                      color: '#f8fafc',
                      fontSize: 11,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    {dir}
                  </button>
                ))}
              </div>
            </div>

            {statusMessage && (
              <div style={{ fontSize: 12, color: '#38bdf8' }}>{statusMessage}</div>
            )}
          </div>

          {/* Right: Body Type, Wearables, & Color Palette */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {/* Body Style */}
            <div
              style={{
                backgroundColor: '#1e293b',
                borderRadius: 10,
                padding: 12,
                border: '1px solid rgba(148, 163, 184, 0.2)',
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700, color: '#cbd5e1', marginBottom: 8 }}>
                Body Style
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                {(['male', 'female'] as BodyType[]).map((bt) => (
                  <button
                    key={bt}
                    onClick={() => setDraft((p) => ({ ...p, bodyType: bt }))}
                    style={{
                      flex: 1,
                      padding: '8px 12px',
                      borderRadius: 8,
                      border:
                        draft.bodyType === bt
                          ? '1px solid #38bdf8'
                          : '1px solid rgba(148,163,184,0.2)',
                      backgroundColor: draft.bodyType === bt ? 'rgba(56,189,248,0.18)' : '#0f172a',
                      color: '#f8fafc',
                      fontWeight: 600,
                      textTransform: 'capitalize',
                      cursor: 'pointer',
                    }}
                  >
                    {bt}
                  </button>
                ))}
              </div>
            </div>

            {/* Wearables */}
            <div
              style={{
                backgroundColor: '#1e293b',
                borderRadius: 10,
                padding: 12,
                border: '1px solid rgba(148, 163, 184, 0.2)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700, color: '#cbd5e1' }}>
                Wearables & Gear
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: '#94a3b8' }}>
                  Top / Outfit
                  <select
                    value={draft.top}
                    onChange={(e) => setDraft((p) => ({ ...p, top: e.target.value as TopStyle }))}
                    style={{
                      backgroundColor: '#0f172a',
                      color: '#f8fafc',
                      border: '1px solid rgba(148,163,184,0.3)',
                      borderRadius: 6,
                      padding: '6px 8px',
                    }}
                  >
                    <option value="tshirt">T-Shirt</option>
                    <option value="hoodie">Hoodie</option>
                    <option value="jacket">Jacket</option>
                  </select>
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: '#94a3b8' }}>
                  Shoes
                  <select
                    value={draft.shoes}
                    onChange={(e) => setDraft((p) => ({ ...p, shoes: e.target.value as ShoeStyle }))}
                    style={{
                      backgroundColor: '#0f172a',
                      color: '#f8fafc',
                      border: '1px solid rgba(148,163,184,0.3)',
                      borderRadius: 6,
                      padding: '6px 8px',
                    }}
                  >
                    <option value="sneakers">Sneakers</option>
                    <option value="boots">Boots</option>
                    <option value="sandals">Sandals</option>
                  </select>
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11, color: '#94a3b8' }}>
                  Accessory
                  <select
                    value={draft.accessory}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, accessory: e.target.value as AccessoryStyle }))
                    }
                    style={{
                      backgroundColor: '#0f172a',
                      color: '#f8fafc',
                      border: '1px solid rgba(148,163,184,0.3)',
                      borderRadius: 6,
                      padding: '6px 8px',
                    }}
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
            <div
              style={{
                backgroundColor: '#1e293b',
                borderRadius: 10,
                padding: 12,
                border: '1px solid rgba(148, 163, 184, 0.2)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700, color: '#cbd5e1' }}>
                Color Region
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {REGION_LABELS.map(({ key, label }) => (
                  <button
                    key={key}
                    onClick={() => handleSelectRegion(key)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: '5px 10px',
                      borderRadius: 6,
                      border:
                        activeRegion === key
                          ? '1px solid #38bdf8'
                          : '1px solid rgba(148,163,184,0.2)',
                      backgroundColor: activeRegion === key ? 'rgba(56,189,248,0.16)' : '#0f172a',
                      color: '#f8fafc',
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    <span
                      style={{
                        width: 12,
                        height: 12,
                        borderRadius: 3,
                        backgroundColor: draft.colors[key],
                        border: '1px solid rgba(255,255,255,0.4)',
                      }}
                    />
                    {label}
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
                <input
                  type="color"
                  value={brushColor}
                  onChange={(e) => applyColorToRegion(activeRegion, e.target.value)}
                  style={{
                    width: 42,
                    height: 32,
                    border: 'none',
                    borderRadius: 6,
                    cursor: 'pointer',
                    backgroundColor: 'transparent',
                  }}
                />
                <span style={{ fontSize: 12, fontFamily: 'monospace', color: '#cbd5e1' }}>
                  {brushColor.toUpperCase()}
                </span>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {SWATCH_PALETTES[activeRegion].map((hex) => (
                  <button
                    key={hex}
                    onClick={() => applyColorToRegion(activeRegion, hex)}
                    title={hex}
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 6,
                      backgroundColor: hex,
                      border:
                        draft.colors[activeRegion].toLowerCase() === hex.toLowerCase()
                          ? '2px solid #38bdf8'
                          : '1px solid rgba(255,255,255,0.25)',
                      cursor: 'pointer',
                    }}
                  />
                ))}
              </div>
            </div>

            {/* Footer Actions */}
            <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
              <button
                onClick={handleRandomize}
                style={{
                  padding: '9px 12px',
                  borderRadius: 8,
                  border: '1px solid rgba(148,163,184,0.25)',
                  backgroundColor: '#1e293b',
                  color: '#e2e8f0',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: 13,
                }}
              >
                Randomize
              </button>
              <button
                onClick={() => {
                  setDraft({ ...DEFAULT_APPEARANCE, colors: { ...DEFAULT_APPEARANCE.colors } });
                  setBrushColor(DEFAULT_APPEARANCE.colors[activeRegion]);
                }}
                style={{
                  padding: '9px 12px',
                  borderRadius: 8,
                  border: '1px solid rgba(148,163,184,0.25)',
                  backgroundColor: '#1e293b',
                  color: '#e2e8f0',
                  cursor: 'pointer',
                  fontWeight: 600,
                  fontSize: 13,
                }}
              >
                Reset
              </button>
              <button
                onClick={() => void handleSave()}
                disabled={isSaving}
                style={{
                  flex: 1,
                  padding: '9px 16px',
                  borderRadius: 8,
                  border: 'none',
                  backgroundColor: '#0284c7',
                  color: '#ffffff',
                  cursor: isSaving ? 'wait' : 'pointer',
                  fontWeight: 700,
                  fontSize: 13,
                }}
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

