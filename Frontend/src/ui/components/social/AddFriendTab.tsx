import React, { useEffect, useRef, useState } from 'react';
import { useSocialStore } from '../../../store/socialStore.ts';
import { useAuthStore } from '../../../store/authStore.ts';
import {
  PIXEL_BTN_SMALL,
  PIXEL_BTN_SMALL_PRIMARY,
  PIXEL_PANEL,
} from '../home/HomeModals.tsx';

function MarqueeName({ name }: { name: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const [overflowPx, setOverflowPx] = useState(0);

  useEffect(() => {
    const measure = () => {
      const container = containerRef.current;
      const text = textRef.current;
      if (!container || !text) return;
      const diff = Math.ceil(text.scrollWidth - container.clientWidth);
      setOverflowPx(diff > 2 ? diff : 0);
    };

    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    if (containerRef.current) ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [name]);

  return (
    <div ref={containerRef} className="w-full overflow-hidden whitespace-nowrap">
      <span
        ref={textRef}
        className={`inline-block text-[13px] font-semibold text-[var(--ui-fg)] ${overflowPx > 0 ? 'animate-pixel-marquee' : ''
          }`}
        style={
          overflowPx > 0
            ? ({ '--marquee-distance': `${overflowPx}px` } as React.CSSProperties)
            : undefined
        }
      >
        {name}
      </span>
    </div>
  );
}

export const AddFriendTab: React.FC = () => {
  const pendingIncoming = useSocialStore((state) => state.pendingIncoming);
  const pendingOutgoing = useSocialStore((state) => state.pendingOutgoing);
  const sendFriendRequest = useSocialStore((state) => state.sendFriendRequest);
  const acceptFriendRequest = useSocialStore((state) => state.acceptFriendRequest);
  const declineFriendRequest = useSocialStore((state) => state.declineFriendRequest);

  const authUser = useAuthStore(
    (state) => state.selectedCharacter?.id || state.accountId || 'p-hero-777'
  );
  const authName = useAuthStore(
    (state) => state.selectedCharacter?.name || state.username || 'Adventurer'
  );

  const [targetId, setTargetId] = useState('');
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleCopyId = () => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(authUser);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = targetId.trim();
    if (!trimmed) return;
    if (trimmed === authUser) {
      setFeedback('You cannot send a friend request to yourself.');
      return;
    }

    sendFriendRequest(trimmed);
    setTargetId('');
    setFeedback(`Friend request sent to ${trimmed}.`);
    setTimeout(() => setFeedback(null), 3000);
  };

  return (
    <div className="flex h-full flex-col gap-3 overflow-y-auto p-3 [scrollbar-color:var(--ui-fg)_var(--ui-bg)] [scrollbar-width:thin]">
      {/* "My ID" Single-Line Row */}
      <div
        className={`${PIXEL_PANEL} flex items-center justify-between gap-2 bg-[var(--ui-fg)]/5 px-2.5 py-2`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 font-['Press_Start_2P',ui-monospace,monospace] text-[10px] text-[var(--ui-fg)]">
            My ID:
          </span>
          <span className="truncate font-mono text-xs text-[var(--ui-fg)]">{authUser}</span>
          <button
            type="button"
            onClick={handleCopyId}
            aria-label={copied ? 'Copied ID' : 'Copy My ID'}
            title={copied ? 'Copied' : 'Copy My ID'}
            className={`flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center border transition-colors ${copied
              ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-[var(--ui-bg)]'
              : 'border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] text-[var(--ui-fg)]/80 hover:border-[var(--ui-accent)] hover:text-[var(--ui-accent)]'
              }`}
          >
            {copied ? (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            ) : (
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="9" y="9" width="13" height="13" rx="0" ry="0" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
            )}
          </button>
        </div>

        <span className="shrink-0 truncate text-xs font-medium text-[var(--ui-accent)]">
          {authName}
        </span>
      </div>

      {/* Send Friend Request Box */}
      <form onSubmit={handleSend} className="flex flex-col gap-2">
        <label
          htmlFor="add-friend-id"
          className="font-['Press_Start_2P',ui-monospace,monospace] text-[10px] text-[var(--ui-fg)]"
        >
          Add friend
        </label>
        <div className="flex gap-2">
          <input
            id="add-friend-id"
            type="text"
            value={targetId}
            onChange={(e) => setTargetId(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            placeholder="e.g. p-kaelen-202"
            className="min-w-0 flex-1 border-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] px-2.5 py-2 text-xs text-[var(--ui-fg)] outline-none placeholder:text-[var(--ui-fg)]/45 focus:border-[var(--ui-accent)]"
          />
          <button
            type="submit"
            disabled={!targetId.trim()}
            className={
              targetId.trim()
                ? `${PIXEL_BTN_SMALL_PRIMARY} h-auto shrink-0 whitespace-nowrap`
                : `${PIXEL_BTN_SMALL} h-auto shrink-0 cursor-not-allowed whitespace-nowrap opacity-45`
            }
          >
            Send
          </button>
        </div>
        {feedback && <div className="text-xs text-[var(--ui-accent)]">{feedback}</div>}
      </form>

      {/* Incoming Requests Section */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center gap-2">
          <span className="font-['Press_Start_2P',ui-monospace,monospace] text-[10px] text-[var(--ui-fg)]">
            Incoming
          </span>
          {pendingIncoming.length > 0 && (
            <span className="bg-[var(--ui-accent)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--ui-bg)]">
              {pendingIncoming.length}
            </span>
          )}
        </div>

        {pendingIncoming.length === 0 ? (
          <div className="py-1 text-xs text-[var(--ui-fg)]/55">
            No incoming friend requests.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {pendingIncoming.map((req) => {
              const cleanName = req.from_user_name.replace(/\s*\[ID:\s*[^\]]+\]/, '').trim();
              return (
                <div
                  key={req.id}
                  className={`${PIXEL_PANEL} flex items-center justify-between gap-2.5 bg-[var(--ui-fg)]/5 px-2.5 py-1.5`}
                >
                  <div className="min-w-0 flex-1 leading-tight">
                    <MarqueeName name={cleanName || req.from_user_id} />
                    <div className="truncate font-mono text-[11px] text-[var(--ui-fg)]/55">
                      ID: {req.from_user_id}
                    </div>
                  </div>

                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      onClick={() => acceptFriendRequest(req.id)}
                      className={`${PIXEL_BTN_SMALL_PRIMARY} h-7 px-2 text-[11px]`}
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => declineFriendRequest(req.id)}
                      className={`${PIXEL_BTN_SMALL} h-7 px-2 text-[11px]`}
                    >
                      Decline
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Outgoing Requests Section */}
      <div className="flex flex-col gap-2">
        <span className="font-['Press_Start_2P',ui-monospace,monospace] text-[10px] text-[var(--ui-fg)]">
          Outgoing
        </span>

        {pendingOutgoing.length === 0 ? (
          <div className="py-1 text-xs text-[var(--ui-fg)]/55">
            No outgoing requests pending.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {pendingOutgoing.map((req) => (
              <div
                key={req.id}
                className={`${PIXEL_PANEL} flex items-center justify-between gap-2 bg-[var(--ui-fg)]/5 px-3 py-2`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs text-[var(--ui-fg)]">
                    Sent to: {req.to_user_id}
                  </div>
                  <div className="font-mono text-[11px] text-[var(--ui-fg)]/55">
                    Status: {req.status}
                  </div>
                </div>
                <span className="shrink-0 border border-[var(--ui-accent)]/50 bg-[var(--ui-accent)]/15 px-1.5 py-0.5 text-[11px] font-medium text-[var(--ui-accent)]">
                  Pending
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
