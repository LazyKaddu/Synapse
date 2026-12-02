import React from 'react';
import { useTeleportStore, type ToastType } from '../../../store/teleportStore.ts';
import { TOKENS } from '../building-editor/theme.ts';
import { CloseIcon, SparklesIcon, TeleportIcon } from './icons.tsx';

export const TeleportFeedback: React.FC = () => {
  const flashActive = useTeleportStore((state) => state.flashActive);
  const toast = useTeleportStore((state) => state.toast);
  const clearToast = useTeleportStore((state) => state.clearToast);

  const getToastColors = (type: ToastType = 'info') => {
    switch (type) {
      case 'success':
      case 'warning':
      case 'info':
        return {
          border: TOKENS.accent,
          badgeColor: TOKENS.accentText,
          badgeBg: TOKENS.accent,
        };
      case 'error':
      default:
        return {
          border: TOKENS.hairlineStrong,
          badgeColor: TOKENS.textPrimary,
          badgeBg: TOKENS.bgHover,
        };
    }
  };

  const toastStyle = toast ? getToastColors(toast.type) : null;

  return (
    <>
      {/* 1. Fullscreen Teleport Pulse Vignette */}
      <div
        aria-hidden="true"
        style={{
          position: 'fixed',
          inset: 0,
          pointerEvents: 'none',
          zIndex: 99990,
          opacity: flashActive ? 1 : 0,
          transition: 'opacity 240ms cubic-bezier(0.22, 1, 0.36, 1)',
          background:
            'radial-gradient(circle at center, color-mix(in srgb, var(--ui-accent) 32%, transparent) 0%, color-mix(in srgb, var(--ui-accent) 55%, transparent) 100%)',
        }}
      />

      {/* 2. Floating HUD Toast Notification */}
      {toast && toastStyle && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            top: 24,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 99999,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '10px 18px',
            borderRadius: 0,
            backgroundColor: TOKENS.bgPanel,
            border: `2px solid ${toastStyle.border}`,
            boxShadow: 'inset 0 0 0 2px var(--ui-bg), 0 4px 0 var(--ui-bg)',
            color: TOKENS.textPrimary,
            fontFamily: TOKENS.fontSans,
            fontSize: 13,
            maxWidth: '90vw',
            animation: 'teleportToastIn 200ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          <div
            style={{
              width: 24,
              height: 24,
              borderRadius: 0,
              backgroundColor: toastStyle.badgeBg,
              color: toastStyle.badgeColor,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            {toast.type === 'success' ? (
              <SparklesIcon size={14} />
            ) : (
              <TeleportIcon size={14} />
            )}
          </div>

          <div
            style={{
              fontWeight: 500,
              lineHeight: 1.4,
              color: TOKENS.textPrimary,
            }}
          >
            {toast.message}
          </div>

          <button
            type="button"
            onClick={clearToast}
            aria-label="Dismiss notification"
            style={{
              background: 'none',
              border: 'none',
              color: TOKENS.textMuted,
              cursor: 'pointer',
              padding: 2,
              marginLeft: 4,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 0,
            }}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      )}
    </>
  );
};
