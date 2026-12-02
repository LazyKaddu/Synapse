import type { CSSProperties } from 'react';

/**
 * 3-color pixel-art palette tokens (--ui-bg, --ui-fg, --ui-accent) aligned to a 4px grid.
 */
export const TOKENS = {
  bgDeepest: 'var(--ui-bg)',
  bgCanvas: 'var(--ui-bg)',
  bgPanel: 'var(--ui-bg)',
  bgRaised: 'color-mix(in srgb, var(--ui-fg) 6%, var(--ui-bg))',
  bgHover: 'color-mix(in srgb, var(--ui-fg) 12%, var(--ui-bg))',
  hairline: 'color-mix(in srgb, var(--ui-fg) 18%, transparent)',
  hairlineStrong: 'color-mix(in srgb, var(--ui-fg) 28%, transparent)',
  textPrimary: 'var(--ui-fg)',
  textSecondary: 'color-mix(in srgb, var(--ui-fg) 75%, transparent)',
  textMuted: 'color-mix(in srgb, var(--ui-fg) 55%, transparent)',
  accent: 'var(--ui-accent)',
  accentText: 'var(--ui-bg)',
  accentSurface: 'color-mix(in srgb, var(--ui-accent) 16%, transparent)',
  accentHairline: 'color-mix(in srgb, var(--ui-accent) 55%, transparent)',
  positive: 'var(--ui-accent)',
  positiveSurface: 'color-mix(in srgb, var(--ui-accent) 16%, transparent)',
  warning: 'var(--ui-accent)',
  warningSurface: 'color-mix(in srgb, var(--ui-accent) 14%, transparent)',
  negative: 'var(--ui-fg)',
  negativeSurface: 'color-mix(in srgb, var(--ui-fg) 12%, transparent)',
  fontSans: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  fontMono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  ease: 'cubic-bezier(0.22, 1, 0.36, 1)',
} as const;

export const keycapStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontFamily: TOKENS.fontMono,
  fontSize: 11,
  lineHeight: 1,
  color: TOKENS.textPrimary,
  backgroundColor: TOKENS.bgDeepest,
  border: `1px solid ${TOKENS.hairlineStrong}`,
  borderRadius: 0,
  padding: '3px 6px',
  fontVariantNumeric: 'tabular-nums',
};

export const baseButtonStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  height: 32,
  padding: '0 10px',
  borderRadius: 0,
  border: `2px solid ${TOKENS.hairlineStrong}`,
  backgroundColor: TOKENS.bgRaised,
  color: TOKENS.textPrimary,
  fontFamily: TOKENS.fontSans,
  fontSize: 13,
  fontWeight: 500,
  cursor: 'pointer',
  boxShadow: 'inset 0 2px 0 rgba(255, 255, 255, 0.08), 0 3px 0 var(--ui-bg)',
  transition: `background-color 140ms ${TOKENS.ease}, border-color 140ms ${TOKENS.ease}, color 140ms ${TOKENS.ease}`,
  whiteSpace: 'nowrap',
};

export const activeButtonStyle: CSSProperties = {
  ...baseButtonStyle,
  backgroundColor: TOKENS.accentSurface,
  borderColor: TOKENS.accent,
  color: TOKENS.accent,
  fontWeight: 600,
};

export const primaryButtonStyle: CSSProperties = {
  ...baseButtonStyle,
  backgroundColor: TOKENS.accent,
  borderColor: TOKENS.accent,
  color: TOKENS.accentText,
  fontWeight: 600,
};

export const accentButtonStyle: CSSProperties = {
  ...baseButtonStyle,
  backgroundColor: TOKENS.accent,
  borderColor: TOKENS.accent,
  color: TOKENS.accentText,
  fontWeight: 600,
};

export const compactIconButtonStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 4,
  height: 28,
  padding: '0 8px',
  borderRadius: 0,
  border: `2px solid ${TOKENS.hairlineStrong}`,
  backgroundColor: TOKENS.bgRaised,
  color: TOKENS.textSecondary,
  fontFamily: TOKENS.fontSans,
  fontSize: 12,
  fontWeight: 500,
  cursor: 'pointer',
  transition: `background-color 140ms ${TOKENS.ease}, border-color 140ms ${TOKENS.ease}, color 140ms ${TOKENS.ease}`,
  whiteSpace: 'nowrap',
};
