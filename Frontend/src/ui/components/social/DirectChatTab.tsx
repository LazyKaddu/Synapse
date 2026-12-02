import React, { useState, useRef, useEffect } from 'react';
import { useSocialStore, type ChatMessageDto } from '../../../store/socialStore.ts';
import { useAuthStore } from '../../../store/authStore.ts';
import {
  PIXEL_BTN_SMALL,
  PIXEL_BTN_SMALL_PRIMARY,
  PIXEL_PANEL,
} from '../home/HomeModals.tsx';

function formatTime(isoString: string): string {
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const DirectChatTab: React.FC = () => {
  const friends = useSocialStore((state) => state.friends);
  const selectedFriendId = useSocialStore((state) => state.selectedFriendId);
  const selectFriend = useSocialStore((state) => state.selectFriend);
  const directMessages = useSocialStore((state) => state.directMessages);
  const unreadDirect = useSocialStore((state) => state.unreadDirect);
  const sendDirectMessage = useSocialStore((state) => state.sendDirectMessage);

  const authUser = useAuthStore(
    (state) => state.selectedCharacter?.id || state.accountId || 'p-player-self'
  );
  const [isThreadOpen, setIsThreadOpen] = useState(false);
  const [inputText, setInputText] = useState('');
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const selectedFriend = friends.find((f) => f.user_id === selectedFriendId) || friends[0] || null;

  const activeConversation: ChatMessageDto[] = selectedFriend
    ? directMessages[selectedFriend.user_id] || []
    : [];

  useEffect(() => {
    if (isThreadOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeConversation.length, selectedFriend?.user_id, isThreadOpen]);

  const handleOpenFriend = (friendId: string) => {
    selectFriend(friendId);
    setIsThreadOpen(true);
  };

  const handleSend = () => {
    if (!selectedFriend || !inputText.trim()) return;
    sendDirectMessage(selectedFriend.user_id, inputText.trim());
    setInputText('');
  };

  // 1. Friends List View (default)
  if (!isThreadOpen || !selectedFriend) {
    return (
      <div className="flex h-full flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b-2 border-[var(--ui-fg)]/20 bg-[var(--ui-fg)]/5 px-4 py-2.5">
          <span className="font-['Press_Start_2P',ui-monospace,monospace] text-[10px] text-[var(--ui-fg)]">
            Friends ({friends.length})
          </span>
        </div>

        <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-3 [scrollbar-color:var(--ui-fg)_var(--ui-bg)] [scrollbar-width:thin]">
          {friends.length === 0 ? (
            <div className="m-auto text-center text-xs text-[var(--ui-fg)]/55">
              No friends yet. Use Add Friend to connect.
            </div>
          ) : (
            friends.map((friend) => {
              const unread = unreadDirect[friend.user_id] || 0;
              const displayName = friend.username.replace(/\s*\[ID:\s*[^\]]+\]/, '');
              const msgs = directMessages[friend.user_id] || [];
              const lastMsg = msgs[msgs.length - 1];

              return (
                <button
                  key={friend.user_id}
                  type="button"
                  onClick={() => handleOpenFriend(friend.user_id)}
                  className={`${PIXEL_PANEL} flex w-full cursor-pointer items-center justify-between gap-3 bg-[var(--ui-fg)]/5 px-3 py-2.5 text-left transition-colors hover:border-[var(--ui-accent)] hover:bg-[var(--ui-fg)]/10 active:translate-y-0.5`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 ${
                          friend.is_online ? 'bg-[var(--ui-accent)]' : 'bg-[var(--ui-fg)]/35'
                        }`}
                      />
                      <span className="truncate font-['Press_Start_2P',ui-monospace,monospace] text-[10px] text-[var(--ui-fg)]">
                        {displayName}
                      </span>
                      <span
                        className={`shrink-0 font-mono text-[11px] ${
                          friend.is_online ? 'text-[var(--ui-accent)]' : 'text-[var(--ui-fg)]/55'
                        }`}
                      >
                        {friend.is_online ? 'Online' : 'Offline'}
                      </span>
                    </div>
                    <div className="mt-1.5 truncate text-xs text-[var(--ui-fg)]/75">
                      {lastMsg ? lastMsg.content : 'No messages yet'}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {unread > 0 && (
                      <span className="min-w-[18px] bg-[var(--ui-accent)] px-1.5 py-0.5 text-center font-mono text-[10px] font-semibold tabular-nums text-[var(--ui-bg)]">
                        {unread}
                      </span>
                    )}
                    <span className="text-sm font-medium text-[var(--ui-accent)]">▶</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    );
  }

  // 2. Active Direct Chat Thread View
  const activeFriendName = selectedFriend.username.replace(/\s*\[ID:\s*[^\]]+\]/, '');

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header of Active Friend Chat: Friend info on left, Back button on right */}
      <div className="flex items-center justify-between gap-3 border-b-2 border-[var(--ui-fg)]/20 bg-[var(--ui-fg)]/5 px-4 py-2.5">
        <div className="grid min-w-0 grid-cols-[10px_minmax(0,1fr)] items-center gap-x-2 gap-y-1">
          <span
            className={`h-2 w-2 justify-self-center ${
              selectedFriend.is_online ? 'bg-[var(--ui-accent)]' : 'bg-[var(--ui-fg)]/35'
            }`}
          />
          <span className="truncate font-['Press_Start_2P',ui-monospace,monospace] text-[10px] leading-none text-[var(--ui-fg)]">
            {activeFriendName}
          </span>
          <span aria-hidden="true" />
          <span
            className={`font-mono text-[11px] leading-none ${
              selectedFriend.is_online ? 'text-[var(--ui-accent)]' : 'text-[var(--ui-fg)]/55'
            }`}
          >
            {selectedFriend.is_online ? 'Online' : 'Offline'}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setIsThreadOpen(false)}
          aria-label="Back to friends"
          className={`${PIXEL_BTN_SMALL} shrink-0 gap-1.5 px-2.5`}
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M19 12H5" />
            <path d="M12 19l-7-7 7-7" />
          </svg>
          <span className="leading-none">Back</span>
        </button>
      </div>

      {/* Conversation Bubble Stream */}
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-3 [scrollbar-color:var(--ui-fg)_var(--ui-bg)] [scrollbar-width:thin]">
        {activeConversation.length === 0 ? (
          <div className="m-auto text-center text-xs text-[var(--ui-fg)]/55">
            No messages yet. Send a greeting to start the conversation.
          </div>
        ) : (
          activeConversation.map((msg) => {
            const isMe = msg.sender_id === authUser || msg.sender_id === 'current_user';
            return (
              <div
                key={msg.id}
                className={`flex max-w-[85%] flex-col ${
                  isMe ? 'items-end self-end' : 'items-start self-start'
                }`}
              >
                <div className="mb-1 flex items-baseline gap-2 px-0.5">
                  <span
                    className={`text-xs font-medium ${
                      isMe ? 'text-[var(--ui-accent)]' : 'text-[var(--ui-fg)]/75'
                    }`}
                  >
                    {isMe ? 'You' : msg.sender_name}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[var(--ui-fg)]/55">
                    {formatTime(msg.created_at)}
                  </span>
                </div>

                <div
                  className={`break-words border-2 px-3 py-2 text-xs leading-relaxed shadow-[0_3px_0_var(--ui-bg)] ${
                    isMe
                      ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)] text-[var(--ui-bg)]'
                      : 'border-[var(--ui-fg)]/25 bg-[var(--ui-fg)]/10 text-[var(--ui-fg)]'
                  }`}
                >
                  {msg.content}
                </div>
              </div>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Message Input Bar */}
      <div className="flex items-center gap-2 border-t-2 border-[var(--ui-fg)]/20 bg-[var(--ui-fg)]/5 px-3 py-2.5">
        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              handleSend();
            }
          }}
          placeholder={`Message ${activeFriendName}...`}
          className="min-w-0 flex-1 border-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] px-3 py-2 text-xs text-[var(--ui-fg)] outline-none placeholder:text-[var(--ui-fg)]/45 focus:border-[var(--ui-accent)]"
        />
        <button
          type="button"
          onClick={handleSend}
          disabled={!inputText.trim()}
          className={
            inputText.trim()
              ? `${PIXEL_BTN_SMALL_PRIMARY} shrink-0`
              : `${PIXEL_BTN_SMALL} shrink-0 cursor-not-allowed opacity-45`
          }
        >
          Send
        </button>
      </div>
    </div>
  );
};
