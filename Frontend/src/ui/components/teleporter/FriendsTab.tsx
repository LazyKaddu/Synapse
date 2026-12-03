import React, { useEffect, useMemo, useRef } from 'react';
import { useSocialStore, type FriendDto } from '../../../store/socialStore.ts';
import { useGameStore } from '../../../store/gameStore.ts';
import { useTeleportStore } from '../../../store/teleportStore.ts';
import { gameSocket } from '../../../network/socket.ts';
import {
  PIXEL_BTN_SMALL,
  PIXEL_BTN_SMALL_PRIMARY,
  PIXEL_KEYCAP,
  PIXEL_PANEL,
} from '../home/HomeModals.tsx';
import { FriendsIcon, TeleportIcon } from './icons.tsx';

export interface FriendsTabProps {
  onTeleport: (worldX: number, worldY: number, label?: string) => void;
}

const DEMO_FRIEND_COORDS: Record<string, { x: number; y: number }> = {
  'p-aria-101': { x: 256, y: 192 },
  'p-rowan-303': { x: -128, y: 384 },
  'u-1': { x: 320, y: 640 },
  'u-3': { x: 512, y: -256 },
  'u-5': { x: 192, y: 128 },
};

export const FriendsTab: React.FC<FriendsTabProps> = ({ onTeleport }) => {
  const friends = useSocialStore((state) => state.friends);
  const friendLocations = useSocialStore((state) => state.friendLocations);
  const players = useGameStore((state) => state.players);
  const showToast = useTeleportStore((state) => state.showToast);
  const pendingTeleportRef = useRef<{ userId: string; username: string } | null>(null);

  useEffect(() => {
    if (!gameSocket.isConnected) return;

    for (const friend of friends) {
      if (friend.is_online) {
        gameSocket.requestFriendLocation(friend.user_id);
      }
    }

    const unsubscribe = gameSocket.onSocial((msg) => {
      if (
        msg.type === 'FRIEND_LOCATION_RESPONSE' &&
        pendingTeleportRef.current?.userId === msg.friend_user_id
      ) {
        const target = pendingTeleportRef.current;
        pendingTeleportRef.current = null;
        if (msg.is_online && msg.pos_x != null && msg.pos_y != null) {
          onTeleport(msg.pos_x, msg.pos_y, target.username);
        } else {
          showToast(
            `Cannot teleport to ${target.username}: coordinates unavailable`,
            'error'
          );
        }
      }
    });

    return () => {
      unsubscribe();
      pendingTeleportRef.current = null;
    };
  }, [friends, onTeleport, showToast]);

  const sortedFriends = useMemo(() => {
    if (!friends || !Array.isArray(friends)) return [];
    return [...friends].sort((a, b) => {
      if (a.is_online === b.is_online) {
        return a.username.localeCompare(b.username);
      }
      return a.is_online ? -1 : 1;
    });
  }, [friends]);

  const handleFriendTeleport = (friend: FriendDto): void => {
    if (!friend.is_online) {
      showToast(`Cannot teleport to ${friend.username}: player is offline`, 'error');
      return;
    }

    if (gameSocket.isConnected) {
      const cached = friendLocations[friend.user_id];
      if (cached && cached.is_online && cached.pos_x != null && cached.pos_y != null) {
        onTeleport(cached.pos_x, cached.pos_y, friend.username);
        return;
      }
      pendingTeleportRef.current = {
        userId: friend.user_id,
        username: friend.username,
      };
      gameSocket.requestFriendLocation(friend.user_id);
      return;
    }

    const playerEntry = players.get(friend.user_id);
    const targetCoord = playerEntry?.position ?? DEMO_FRIEND_COORDS[friend.user_id] ?? { x: 256, y: 192 };

    onTeleport(targetCoord.x, targetCoord.y, friend.username);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between text-xs">
        <span className="flex items-center gap-2 font-['Press_Start_2P',ui-monospace,monospace] text-[10px] text-[var(--ui-fg)]">
          <FriendsIcon size={14} className="text-[var(--ui-accent)]" />
          <span>Friends Directory</span>
        </span>
        <span className="font-mono text-[11px] tabular-nums text-[var(--ui-fg)]/60">
          {friends.filter((f) => f.is_online).length} of {friends.length} online
        </span>
      </div>

      {sortedFriends.length === 0 ? (
        <div className={`${PIXEL_PANEL} bg-[var(--ui-fg)]/5 p-6 text-center text-xs text-[var(--ui-fg)]/70`}>
          <FriendsIcon size={24} className="mx-auto mb-2 text-[var(--ui-fg)]/50" />
          <div>No friends found in your social roster.</div>
          <div className="mt-2 flex items-center justify-center gap-1.5 text-[11px] text-[var(--ui-fg)]/55">
            <span>Press</span>
            <kbd className={PIXEL_KEYCAP}>Tab</kbd>
            <span>to open Social &amp; add friends</span>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {sortedFriends.map((friend) => {
            const isOnline = friend.is_online === true;
            const liveLoc = friendLocations[friend.user_id];
            const playerEntry = players.get(friend.user_id);
            const coord = isOnline
              ? gameSocket.isConnected
                ? liveLoc?.is_online && liveLoc.pos_x != null && liveLoc.pos_y != null
                  ? { x: liveLoc.pos_x, y: liveLoc.pos_y }
                  : playerEntry?.position ?? null
                : playerEntry?.position ?? DEMO_FRIEND_COORDS[friend.user_id] ?? { x: 256, y: 192 }
              : null;

            const tileX = coord ? Math.floor(coord.x / 64) : null;
            const tileY = coord ? Math.floor(coord.y / 64) : null;
            const cleanName = friend.username.replace(/\s*\[ID:\s*[^\]]+\]/, '');

            return (
              <div
                key={friend.user_id}
                className={`${PIXEL_PANEL} flex items-center justify-between gap-3 bg-[var(--ui-fg)]/5 px-3.5 py-2.5 ${
                  isOnline ? 'opacity-100' : 'opacity-65'
                }`}
              >
                {/* Friend Info & Online Status */}
                <div className="grid min-w-0 flex-1 grid-cols-[10px_minmax(0,1fr)] items-center gap-x-2 gap-y-1">
                  <span
                    className={`h-2 w-2 justify-self-center ${
                      isOnline ? 'bg-[var(--ui-accent)]' : 'bg-[var(--ui-fg)]/40'
                    }`}
                    title={isOnline ? 'Online' : 'Offline'}
                  />
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-['Press_Start_2P',ui-monospace,monospace] text-[10px] leading-none text-[var(--ui-fg)]">
                      {cleanName}
                    </span>
                    <span
                      className={`shrink-0 border px-1.5 py-0.5 font-mono text-[10px] leading-none ${
                        isOnline
                          ? 'border-[var(--ui-accent)]/60 bg-[var(--ui-accent)]/15 text-[var(--ui-accent)]'
                          : 'border-[var(--ui-fg)]/20 bg-[var(--ui-bg)] text-[var(--ui-fg)]/55'
                      }`}
                    >
                      {isOnline ? 'ONLINE' : 'OFFLINE'}
                    </span>
                  </div>

                  <span aria-hidden="true" />
                  <div
                    className={`truncate font-mono text-[11px] tabular-nums ${
                      isOnline ? 'text-[var(--ui-accent)]' : 'text-[var(--ui-fg)]/55'
                    }`}
                  >
                    {isOnline && coord && tileX !== null && tileY !== null ? (
                      <span>
                        Tile ({tileX}, {tileY}) · World ({Math.round(coord.x)}, {Math.round(coord.y)}) px
                      </span>
                    ) : (
                      <span>Coordinates unavailable (Player offline)</span>
                    )}
                  </div>
                </div>

                {/* 1-Click Teleport Button */}
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => handleFriendTeleport(friend)}
                  title={isOnline ? `Teleport directly to ${cleanName}` : 'Cannot teleport to offline friend'}
                  className={
                    isOnline
                      ? `${PIXEL_BTN_SMALL_PRIMARY} shrink-0`
                      : `${PIXEL_BTN_SMALL} shrink-0 cursor-not-allowed opacity-45`
                  }
                >
                  <TeleportIcon size={14} />
                  <span>Teleport</span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
