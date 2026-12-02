import React, { useState, useRef, useEffect } from 'react';
import { useSocialStore, type GroupDto, type ChatMessageDto } from '../../../store/socialStore.ts';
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

export const GroupChatTab: React.FC = () => {
  const groups = useSocialStore((state) => state.groups);
  const selectedGroupId = useSocialStore((state) => state.selectedGroupId);
  const selectGroup = useSocialStore((state) => state.selectGroup);
  const groupMessages = useSocialStore((state) => state.groupMessages);
  const unreadGroups = useSocialStore((state) => state.unreadGroups);
  const sendGroupMessage = useSocialStore((state) => state.sendGroupMessage);
  const createGroup = useSocialStore((state) => state.createGroup);
  const inviteToGroup = useSocialStore((state) => state.inviteToGroup);
  const friends = useSocialStore((state) => state.friends);

  const authUser = useAuthStore(
    (state) => state.selectedCharacter?.id || state.accountId || 'p-player-self'
  );
  const [isThreadOpen, setIsThreadOpen] = useState(false);
  const [inputText, setInputText] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [selectedInitialFriends, setSelectedInitialFriends] = useState<string[]>([]);
  const [showMembersDrawer, setShowMembersDrawer] = useState(false);
  const [selectedInviteFriendId, setSelectedInviteFriendId] = useState('');

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const activeGroup: GroupDto | null =
    groups.find((g) => g.id === selectedGroupId) || groups[0] || null;

  const activeMessages: ChatMessageDto[] = activeGroup
    ? groupMessages[activeGroup.id] || []
    : [];

  useEffect(() => {
    if (isThreadOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeMessages.length, activeGroup?.id, isThreadOpen]);

  const handleOpenGroup = (groupId: string) => {
    selectGroup(groupId);
    setShowMembersDrawer(false);
    setIsThreadOpen(true);
  };

  const handleSend = () => {
    if (!activeGroup || !inputText.trim()) return;
    sendGroupMessage(activeGroup.id, inputText.trim());
    setInputText('');
  };

  const handleCreateGroupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    createGroup(newGroupName.trim(), selectedInitialFriends);
    setNewGroupName('');
    setSelectedInitialFriends([]);
    setShowCreateModal(false);
  };

  const handleInviteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeGroup || !selectedInviteFriendId) return;
    inviteToGroup(activeGroup.id, selectedInviteFriendId);
    setSelectedInviteFriendId('');
  };

  const unjoinedFriends = activeGroup
    ? friends.filter((f) => !activeGroup.members.some((m) => m.user_id === f.user_id))
    : [];

  // 1. Group List View (default)
  if (!isThreadOpen || !activeGroup) {
    return (
      <div className="flex h-full flex-col overflow-hidden">
        {/* List Header */}
        <div className="flex items-center justify-between border-b-2 border-[var(--ui-fg)]/20 bg-[var(--ui-fg)]/5 px-4 py-2.5">
          <span className="font-['Press_Start_2P',ui-monospace,monospace] text-[10px] text-[var(--ui-fg)]">
            Groups ({groups.length})
          </span>
          <button
            type="button"
            onClick={() => setShowCreateModal((prev) => !prev)}
            className={showCreateModal ? PIXEL_BTN_SMALL : PIXEL_BTN_SMALL_PRIMARY}
          >
            {showCreateModal ? 'Cancel' : '+ New Group'}
          </button>
        </div>

        {/* Inline Create Group Form */}
        {showCreateModal && (
          <form
            onSubmit={handleCreateGroupSubmit}
            className="flex flex-col gap-2.5 border-b-2 border-[var(--ui-accent)]/40 bg-[var(--ui-fg)]/5 px-4 py-3"
          >
            <input
              type="text"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder="Group name (e.g. Dungeon Squad)"
              className="border-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] px-2.5 py-2 text-xs text-[var(--ui-fg)] outline-none placeholder:text-[var(--ui-fg)]/45 focus:border-[var(--ui-accent)]"
            />

            {friends.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-[var(--ui-fg)]/75">
                  Add friends:
                </span>
                <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto">
                  {friends.map((f) => {
                    const isChecked = selectedInitialFriends.includes(f.user_id);
                    return (
                      <label
                        key={f.user_id}
                        className={`flex cursor-pointer items-center gap-1.5 border-2 px-2 py-1 text-xs ${
                          isChecked
                            ? 'border-[var(--ui-accent)] bg-[var(--ui-accent)]/15 text-[var(--ui-accent)]'
                            : 'border-[var(--ui-fg)]/20 bg-[var(--ui-bg)] text-[var(--ui-fg)]/75'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => {
                            setSelectedInitialFriends((prev) =>
                              isChecked
                                ? prev.filter((id) => id !== f.user_id)
                                : [...prev, f.user_id]
                            );
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                          className="accent-[var(--ui-accent)]"
                        />
                        <span>{f.username.split(' [')[0]}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={!newGroupName.trim()}
              className={
                newGroupName.trim()
                  ? PIXEL_BTN_SMALL_PRIMARY
                  : `${PIXEL_BTN_SMALL} cursor-not-allowed opacity-45`
              }
            >
              Create Group
            </button>
          </form>
        )}

        {/* Group Rows */}
        <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-3 [scrollbar-color:var(--ui-fg)_var(--ui-bg)] [scrollbar-width:thin]">
          {groups.length === 0 ? (
            <div className="m-auto text-center text-xs text-[var(--ui-fg)]/55">
              No groups yet. Create one to start a party chat.
            </div>
          ) : (
            groups.map((group) => {
              const unread = unreadGroups[group.id] || 0;
              const msgs = groupMessages[group.id] || [];
              const lastMsg = msgs[msgs.length - 1];

              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => handleOpenGroup(group.id)}
                  className={`${PIXEL_PANEL} flex w-full cursor-pointer items-center justify-between gap-3 bg-[var(--ui-fg)]/5 px-3 py-3 text-left transition-colors hover:border-[var(--ui-accent)] hover:bg-[var(--ui-fg)]/10 active:translate-y-0.5`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-['Press_Start_2P',ui-monospace,monospace] text-[10px] text-[var(--ui-accent)]">
                        # {group.name}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--ui-fg)]/55">
                        {group.members.length} members
                      </span>
                    </div>
                    <div className="mt-1.5 truncate text-xs text-[var(--ui-fg)]/75">
                      {lastMsg
                        ? `${lastMsg.sender_name}: ${lastMsg.content}`
                        : 'No messages yet'}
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

  // 2. Active Group Chat Thread View
  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Group Thread Header: Name + Members toggle on left, Back button on right */}
      <div className="flex items-center justify-between gap-3 border-b-2 border-[var(--ui-fg)]/20 bg-[var(--ui-fg)]/5 px-4 py-2.5">
        <div className="grid min-w-0 grid-cols-[12px_minmax(0,1fr)] items-center gap-x-2 gap-y-1">
          <span className="justify-self-center font-['Press_Start_2P',ui-monospace,monospace] text-[10px] leading-none text-[var(--ui-accent)]">
            #
          </span>
          <span className="truncate font-['Press_Start_2P',ui-monospace,monospace] text-[10px] leading-none text-[var(--ui-accent)]">
            {activeGroup.name}
          </span>
          <span aria-hidden="true" />
          <button
            type="button"
            onClick={() => setShowMembersDrawer((prev) => !prev)}
            aria-expanded={showMembersDrawer}
            className="inline-flex w-fit cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 font-mono text-[11px] leading-none tabular-nums text-[var(--ui-fg)]/70 transition-colors hover:text-[var(--ui-accent)]"
          >
            <span>{activeGroup.members.length} members</span>
            <svg
              width="12"
              height="12"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className={`text-[var(--ui-accent)] transition-transform ${
                showMembersDrawer ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            >
              <polyline points="6 9 12 15 18 9" />
            </svg>
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setIsThreadOpen(false);
            setShowMembersDrawer(false);
          }}
          aria-label="Back to groups"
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

      {/* Members List Drawer */}
      {showMembersDrawer && (
        <div className="flex flex-col gap-2 border-b-2 border-[var(--ui-fg)]/20 bg-[var(--ui-bg)] px-4 py-3">
          <div className="font-['Press_Start_2P',ui-monospace,monospace] text-[10px] text-[var(--ui-fg)]">
            Members
          </div>

          <div className="flex max-h-[110px] flex-col gap-1 overflow-y-auto">
            {activeGroup.members.map((member) => (
              <div
                key={member.user_id}
                className="flex items-center justify-between py-0.5 text-xs text-[var(--ui-fg)]"
              >
                <span>{member.username.replace(/\s*\[ID:\s*[^\]]+\]/, '')}</span>
                {member.is_owner && (
                  <span className="border border-[var(--ui-accent)] bg-[var(--ui-accent)]/15 px-1.5 py-0.5 text-[11px] font-medium text-[var(--ui-accent)]">
                    Leader
                  </span>
                )}
              </div>
            ))}
          </div>

          {unjoinedFriends.length > 0 && (
            <form onSubmit={handleInviteSubmit} className="mt-1 flex items-center gap-2">
              <select
                value={selectedInviteFriendId}
                onChange={(e) => setSelectedInviteFriendId(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                className="flex-1 border-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] px-2 py-1 text-xs text-[var(--ui-fg)] outline-none focus:border-[var(--ui-accent)]"
              >
                <option value="">+ Select friend to invite...</option>
                {unjoinedFriends.map((f) => (
                  <option key={f.user_id} value={f.user_id}>
                    {f.username.replace(/\s*\[ID:\s*[^\]]+\]/, '')}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={!selectedInviteFriendId}
                className={
                  selectedInviteFriendId
                    ? PIXEL_BTN_SMALL_PRIMARY
                    : `${PIXEL_BTN_SMALL} cursor-not-allowed opacity-45`
                }
              >
                Invite
              </button>
            </form>
          )}
        </div>
      )}

      {/* Group Message Stream */}
      <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-4 py-3 [scrollbar-color:var(--ui-fg)_var(--ui-bg)] [scrollbar-width:thin]">
        {activeMessages.length === 0 ? (
          <div className="m-auto text-center text-xs text-[var(--ui-fg)]/55">
            No group messages yet. Start the conversation.
          </div>
        ) : (
          activeMessages.map((msg) => {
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

      {/* Group Message Input Bar */}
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
          placeholder={`Message #${activeGroup.name}...`}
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
