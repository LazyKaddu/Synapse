import React, { useMemo } from 'react';
import { useSocialStore } from '../../../store/socialStore.ts';
import {
  PIXEL_BTN_SMALL,
  PIXEL_KEYCAP,
  PIXEL_PANEL,
} from '../home/HomeModals.tsx';
import { DirectChatTab } from './DirectChatTab.tsx';
import { GroupChatTab } from './GroupChatTab.tsx';
import { ProximityChatTab } from './ProximityChatTab.tsx';
import { AddFriendTab } from './AddFriendTab.tsx';

export const SocialSidebar: React.FC = () => {
  const isOpen = useSocialStore((state) => state.isOpen);
  const toggleSidebar = useSocialStore((state) => state.toggleSidebar);
  const activeTab = useSocialStore((state) => state.activeTab);
  const setActiveTab = useSocialStore((state) => state.setActiveTab);
  const unreadDirect = useSocialStore((state) => state.unreadDirect);
  const unreadGroups = useSocialStore((state) => state.unreadGroups);
  const unreadProximity = useSocialStore((state) => state.unreadProximity);
  const pendingIncoming = useSocialStore((state) => state.pendingIncoming);

  const directUnreadCount = useMemo(() => {
    return Object.values(unreadDirect).reduce((sum: number, count: number) => sum + count, 0);
  }, [unreadDirect]);

  const groupUnreadCount = useMemo(() => {
    return Object.values(unreadGroups).reduce((sum: number, count: number) => sum + count, 0);
  }, [unreadGroups]);

  const incomingRequestCount = pendingIncoming.length;
  const totalUnreadBadge =
    directUnreadCount + groupUnreadCount + unreadProximity + incomingRequestCount;

  const tabClass = (isActive: boolean) =>
    `${PIXEL_BTN_SMALL} h-9 w-full whitespace-nowrap px-1.5 text-[11px] ${
      isActive
        ? 'border-[var(--ui-accent)] bg-[var(--ui-fg)]/15 text-[var(--ui-accent)]'
        : 'text-[var(--ui-fg)]/75'
    }`;

  return (
    <>
      {/* Floating Toggle Button (only shown when drawer is closed) */}
      {!isOpen && (
        <button
          type="button"
          onClick={toggleSidebar}
          title="Open Social & Chat (Tab)"
          className={`${PIXEL_PANEL} pointer-events-auto fixed top-4 right-4 z-[9999] flex cursor-pointer items-center gap-2 bg-[var(--ui-bg)] px-3 py-2 text-[var(--ui-fg)] transition-colors hover:border-[var(--ui-accent)] active:translate-y-0.5`}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-[var(--ui-accent)]"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>

          <span className="font-['Press_Start_2P',ui-monospace,monospace] text-[10px]">
            Social
          </span>

          <kbd className={PIXEL_KEYCAP}>Tab</kbd>

          {totalUnreadBadge > 0 && (
            <span className="min-w-[18px] bg-[var(--ui-accent)] px-1.5 py-0.5 text-center font-mono text-[10px] font-semibold tabular-nums text-[var(--ui-bg)]">
              {totalUnreadBadge}
            </span>
          )}
        </button>
      )}

      {/* Right-docked Sliding Drawer (360px wide, 8-bit RPG frame) */}
      <aside
        className={`fixed top-0 right-0 bottom-0 z-[9998] flex w-[360px] max-w-[90vw] select-none flex-col border-l-2 border-[var(--ui-fg)]/30 bg-[var(--ui-bg)] text-[var(--ui-fg)] shadow-[inset_2px_0_0_var(--ui-bg),-6px_0_0_rgba(0,0,0,0.45)] transition-transform duration-200 ease-out ${
          isOpen ? 'pointer-events-auto translate-x-0' : 'pointer-events-none translate-x-full'
        }`}
      >
        {/* Header Bar */}
        <div className="flex items-center justify-between border-b-2 border-[var(--ui-fg)]/25 bg-[var(--ui-fg)]/5 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <span className="inline-block h-2.5 w-2.5 bg-[var(--ui-accent)]" />
            <h2 className="m-0 font-['Press_Start_2P',ui-monospace,monospace] text-[11px] leading-none text-[var(--ui-accent)]">
              Social &amp; Chat
            </h2>
          </div>

          <button
            type="button"
            onClick={toggleSidebar}
            aria-label="Close Social drawer"
            title="Close (Tab)"
            className={`${PIXEL_BTN_SMALL} w-8 px-0`}
          >
            ✕
          </button>
        </div>

        {/* 4-Tab Bar */}
        <div className="grid grid-cols-4 gap-1.5 border-b-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] px-3 py-2.5">
          <button
            type="button"
            onClick={() => setActiveTab('direct')}
            data-active={activeTab === 'direct'}
            className={tabClass(activeTab === 'direct')}
          >
            <span>Direct</span>
            {directUnreadCount > 0 && (
              <span className="min-w-[16px] bg-[var(--ui-accent)] px-1 text-center font-mono text-[10px] font-semibold tabular-nums text-[var(--ui-bg)]">
                {directUnreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('groups')}
            data-active={activeTab === 'groups'}
            className={tabClass(activeTab === 'groups')}
          >
            <span>Groups</span>
            {groupUnreadCount > 0 && (
              <span className="min-w-[16px] bg-[var(--ui-accent)] px-1 text-center font-mono text-[10px] font-semibold tabular-nums text-[var(--ui-bg)]">
                {groupUnreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('proximity')}
            data-active={activeTab === 'proximity'}
            className={tabClass(activeTab === 'proximity')}
          >
            <span>Nearby</span>
            {unreadProximity > 0 && (
              <span className="min-w-[16px] bg-[var(--ui-accent)] px-1 text-center font-mono text-[10px] font-semibold tabular-nums text-[var(--ui-bg)]">
                {unreadProximity}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('add_friend')}
            data-active={activeTab === 'add_friend'}
            className={tabClass(activeTab === 'add_friend')}
          >
            <span>Friends</span>
            {incomingRequestCount > 0 && (
              <span className="min-w-[16px] bg-[var(--ui-accent)] px-1 text-center font-mono text-[10px] font-semibold tabular-nums text-[var(--ui-bg)]">
                {incomingRequestCount}
              </span>
            )}
          </button>
        </div>

        {/* Tab Content Body */}
        <div className="relative flex-1 overflow-hidden bg-[var(--ui-bg)] text-[var(--ui-fg)]">
          {activeTab === 'direct' && <DirectChatTab />}
          {activeTab === 'groups' && <GroupChatTab />}
          {activeTab === 'proximity' && <ProximityChatTab />}
          {activeTab === 'add_friend' && <AddFriendTab />}
        </div>
      </aside>
    </>
  );
};
