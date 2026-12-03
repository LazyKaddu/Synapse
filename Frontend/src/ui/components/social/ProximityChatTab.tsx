import React, { useState, useRef, useEffect } from 'react';
import { useSocialStore } from '../../../store/socialStore.ts';
import { useAuthStore } from '../../../store/authStore.ts';
import { PIXEL_BTN_SMALL_PRIMARY, PIXEL_PANEL } from '../home/HomeModals.tsx';

function formatTime(isoString: string): string {
  try {
    const d = new Date(isoString);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const ProximityChatTab: React.FC = () => {
  const proximityMessages = useSocialStore((state) => state.proximityMessages);
  const sendProximityMessage = useSocialStore((state) => state.sendProximityMessage);
  const localName = useAuthStore(
    (state) => state.selectedCharacter?.name || state.username || 'You'
  );

  const [inputText, setInputText] = useState('');
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [proximityMessages.length]);

  const handleSend = () => {
    if (!inputText.trim()) return;
    sendProximityMessage(inputText.trim());
    setInputText('');
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b-2 border-[var(--ui-fg)]/20 bg-[var(--ui-fg)]/5 px-4 py-2.5">
        <span className="font-['Press_Start_2P',ui-monospace,monospace] text-[10px] text-[var(--ui-fg)]">
          Proximity Chat
        </span>
        <span className="font-mono text-[10px] text-[var(--ui-fg)]/55">3×3 AOI</span>
      </div>

      <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto p-3 [scrollbar-color:var(--ui-fg)_var(--ui-bg)] [scrollbar-width:thin]">
        {proximityMessages.length === 0 ? (
          <div className="m-auto text-center text-xs text-[var(--ui-fg)]/55">
            No nearby messages yet. Say hello to travelers around you!
          </div>
        ) : (
          proximityMessages.map((msg) => {
            const isSelf = msg.sender === localName || msg.sender === 'You';
            return (
              <div
                key={msg.id}
                className={`${PIXEL_PANEL} flex flex-col gap-1 px-3 py-2 ${
                  isSelf
                    ? 'ml-6 border-[var(--ui-accent)]/60 bg-[var(--ui-accent)]/10'
                    : 'mr-6 bg-[var(--ui-fg)]/5'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span
                    className={`font-semibold ${
                      isSelf ? 'text-[var(--ui-accent)]' : 'text-[var(--ui-fg)]/85'
                    }`}
                  >
                    {msg.sender}
                  </span>
                  <span className="font-mono text-[var(--ui-fg)]/45">
                    {formatTime(msg.created_at)}
                  </span>
                </div>
                <div className="break-words text-xs leading-relaxed text-[var(--ui-fg)]">
                  {msg.content}
                </div>
              </div>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
        }}
        className="flex items-center gap-2 border-t-2 border-[var(--ui-fg)]/20 bg-[var(--ui-fg)]/5 p-3"
      >
        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="Say something nearby..."
          className="h-8 min-w-0 flex-1 border-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] px-2.5 text-xs text-[var(--ui-fg)] outline-none focus:border-[var(--ui-accent)] placeholder:text-[var(--ui-fg)]/40"
        />
        <button type="submit" className={PIXEL_BTN_SMALL_PRIMARY}>
          Send
        </button>
      </form>
    </div>
  );
};
