import React, { useEffect, useMemo } from 'react';
import { useGameStore } from '../../../store/gameStore.ts';
import {
  type TeleportTab,
  useTeleportStore,
} from '../../../store/teleportStore.ts';
import { WorldNoise } from '../../../engine/procedural/worldNoise.ts';
import {
  PIXEL_BTN_SMALL,
  PIXEL_KEYCAP,
  PIXEL_PANEL,
} from '../home/HomeModals.tsx';
import {
  CloseIcon,
  CompassIcon,
  FriendsIcon,
  LandmarkIcon,
  TeleportIcon,
} from './icons.tsx';
import { LandmarksTab } from './LandmarksTab.tsx';
import { CoordinatesTab } from './CoordinatesTab.tsx';
import { FriendsTab } from './FriendsTab.tsx';

export interface TeleporterModalProps {
  onTeleport?: (worldX: number, worldY: number, label?: string) => void;
}

export const TeleporterModal: React.FC<TeleporterModalProps> = ({ onTeleport }) => {
  const isOpen = useTeleportStore((state) => state.isOpen);
  const closeModal = useTeleportStore((state) => state.closeModal);
  const activeTab = useTeleportStore((state) => state.activeTab);
  const setActiveTab = useTeleportStore((state) => state.setActiveTab);
  const showToast = useTeleportStore((state) => state.showToast);

  const worldSeed = useGameStore((state) => state.worldSeed);
  const worldNoise = useMemo(() => new WorldNoise(worldSeed), [worldSeed]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeModal();
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [isOpen, closeModal]);

  if (!isOpen) {
    return null;
  }

  const handleExecuteTeleport = (worldX: number, worldY: number, label?: string): void => {
    if (onTeleport) {
      onTeleport(worldX, worldY, label);
    } else {
      showToast(label ? `Teleported to ${label}` : 'Teleported.', 'success');
      closeModal();
    }
  };

  const tabs: Array<{ id: TeleportTab; label: string; icon: React.ReactNode }> = [
    { id: 'landmarks', label: 'Landmarks', icon: <LandmarkIcon size={14} /> },
    { id: 'coordinates', label: 'Coordinates', icon: <CompassIcon size={14} /> },
    { id: 'friends', label: 'Friends', icon: <FriendsIcon size={14} /> },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Teleportation Waypoint Modal"
      onClick={closeModal}
      className="fixed inset-0 z-[99900] flex select-none items-center justify-center bg-[var(--ui-bg)]/80 p-4 font-sans text-[var(--ui-fg)]"
    >
      {/* Modal Dialog Card */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`${PIXEL_PANEL} flex max-h-[90vh] w-full max-w-[620px] flex-col overflow-hidden bg-[var(--ui-bg)]`}
      >
        {/* Modal Header */}
        <header className="flex items-center justify-between gap-4 border-b-2 border-[var(--ui-fg)]/25 bg-[var(--ui-fg)]/5 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center border-2 border-[var(--ui-accent)] bg-[var(--ui-accent)]/15 text-[var(--ui-accent)]">
              <TeleportIcon size={18} />
            </div>

            <div>
              <h2 className="m-0 font-['Press_Start_2P',ui-monospace,monospace] text-[12px] leading-snug text-[var(--ui-accent)]">
                Teleportation Waypoint
              </h2>
              <p className="mt-1 text-xs text-[var(--ui-fg)]/70">
                Instant transit across landmarks, coordinates, and online friends
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={closeModal}
            aria-label="Close modal"
            className={`${PIXEL_BTN_SMALL} shrink-0 gap-1.5 px-2.5`}
          >
            <CloseIcon size={14} />
            <span className="leading-none">Esc</span>
          </button>
        </header>

        {/* Tab Switcher Navigation */}
        <div
          role="tablist"
          className="grid grid-cols-3 gap-2 border-b-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] px-4 py-2.5"
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={isActive}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                data-active={isActive}
                className={`${PIXEL_BTN_SMALL} h-9 w-full whitespace-nowrap px-2 text-xs ${
                  isActive
                    ? 'border-[var(--ui-accent)] bg-[var(--ui-fg)]/15 text-[var(--ui-accent)]'
                    : 'text-[var(--ui-fg)]/75'
                }`}
              >
                <span className={isActive ? 'text-[var(--ui-accent)]' : 'text-[var(--ui-fg)]/60'}>
                  {tab.icon}
                </span>
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Modal Scrollable Body */}
        <main className="max-h-[calc(90vh-170px)] overflow-y-auto bg-[var(--ui-bg)] p-4 [scrollbar-color:var(--ui-fg)_var(--ui-bg)] [scrollbar-width:thin]">
          {activeTab === 'landmarks' && (
            <LandmarksTab worldNoise={worldNoise} onTeleport={handleExecuteTeleport} />
          )}

          {activeTab === 'coordinates' && (
            <CoordinatesTab worldNoise={worldNoise} onTeleport={handleExecuteTeleport} />
          )}

          {activeTab === 'friends' && (
            <FriendsTab onTeleport={handleExecuteTeleport} />
          )}
        </main>

        {/* Modal Footer Hints */}
        <footer className="flex items-center justify-between border-t-2 border-[var(--ui-fg)]/20 bg-[var(--ui-fg)]/5 px-5 py-2.5 text-xs text-[var(--ui-fg)]/65">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 bg-[var(--ui-accent)]" />
            <span>Anti-stuck safe landing enabled</span>
          </div>

          <div className="flex items-center gap-1.5">
            <span>Toggle</span>
            <kbd className={PIXEL_KEYCAP}>T</kbd>
          </div>
        </footer>
      </div>
    </div>
  );
};
