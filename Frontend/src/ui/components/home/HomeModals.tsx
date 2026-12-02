import { type FormEvent, type JSX, useEffect, useState } from 'react';
import { authService } from '../../../api/auth.ts';
import { useAuthStore } from '../../../store/authStore.ts';

interface ModalProps {
  onClose: () => void;
}

export const PIXEL_PANEL =
  'bg-[var(--ui-bg)]/92 border-2 border-[var(--ui-fg)]/25 shadow-[inset_0_0_0_2px_var(--ui-bg),0_4px_0_var(--ui-bg)] rounded-none';

export const PIXEL_BTN_BASE =
  'relative inline-flex items-center justify-start gap-3 w-full h-11 px-4 bg-[var(--ui-fg)]/10 text-[var(--ui-fg)] border-2 border-[var(--ui-fg)]/25 shadow-[inset_0_2px_0_rgba(255,255,255,0.08),inset_0_-2px_0_rgba(0,0,0,0.36),0_4px_0_var(--ui-bg)] text-sm font-medium tracking-[0.01em] cursor-pointer transition-[background-color,border-color,transform] duration-100 ease-out outline-none focus-visible:outline-2 focus-visible:outline-[var(--ui-accent)] focus-visible:outline-offset-2 active:translate-y-0.5 data-[active=true]:bg-[var(--ui-fg)]/15 data-[active=true]:border-[var(--ui-accent)] data-[active=true]:text-[var(--ui-fg)]';

export const PIXEL_BTN_PRIMARY =
  'bg-[var(--ui-accent)] border-[var(--ui-accent)] text-[var(--ui-bg)] font-semibold shadow-[inset_0_2px_0_rgba(255,255,255,0.28),inset_0_-2px_0_rgba(0,0,0,0.28),0_4px_0_var(--ui-bg)] data-[active=true]:bg-[var(--ui-accent)] data-[active=true]:border-[var(--ui-fg)] data-[active=true]:text-[var(--ui-bg)] hover:border-[var(--ui-fg)]';

export const PIXEL_BTN_SMALL =
  'relative inline-flex items-center justify-center gap-2 h-8 px-3 bg-[var(--ui-fg)]/10 text-[var(--ui-fg)] border-2 border-[var(--ui-fg)]/25 shadow-[inset_0_2px_0_rgba(255,255,255,0.08),inset_0_-2px_0_rgba(0,0,0,0.36),0_4px_0_var(--ui-bg)] text-xs font-medium cursor-pointer transition-[background-color,border-color,transform] duration-100 ease-out outline-none hover:bg-[var(--ui-fg)]/15 hover:border-[var(--ui-accent)] data-[active=true]:bg-[var(--ui-fg)]/15 data-[active=true]:border-[var(--ui-accent)] focus-visible:outline-2 focus-visible:outline-[var(--ui-accent)] focus-visible:outline-offset-2 active:translate-y-0.5';

export const PIXEL_BTN_SMALL_PRIMARY =
  'relative inline-flex items-center justify-center gap-2 h-8 px-3 bg-[var(--ui-accent)] text-[var(--ui-bg)] border-2 border-[var(--ui-accent)] shadow-[inset_0_2px_0_rgba(255,255,255,0.28),inset_0_-2px_0_rgba(0,0,0,0.28),0_4px_0_var(--ui-bg)] text-xs font-semibold cursor-pointer transition-[background-color,border-color,transform] duration-100 ease-out outline-none hover:border-[var(--ui-fg)] focus-visible:outline-2 focus-visible:outline-[var(--ui-accent)] focus-visible:outline-offset-2 active:translate-y-0.5';

export const PIXEL_KEYCAP =
  'inline-flex items-center justify-center px-1.5 py-0.5 font-mono text-[11px] tabular-nums leading-tight text-[var(--ui-fg)] bg-[var(--ui-bg)] border border-[var(--ui-fg)]/30';

const PIXEL_INPUT =
  'w-full px-3 py-2 bg-[var(--ui-bg)] text-[var(--ui-fg)] border-2 border-[var(--ui-fg)]/25 text-[13px] leading-snug outline-none focus:border-[var(--ui-accent)] placeholder:text-[var(--ui-fg)]/40';

const PIXEL_LABEL = 'block text-xs font-medium text-[var(--ui-fg)]/80 mb-1';

function PixelModalShell({
  title,
  badge,
  onClose,
  children,
}: {
  title: string;
  badge?: string;
  onClose: () => void;
  children: React.ReactNode;
}): JSX.Element {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--ui-bg)]/80 p-4"
    >
      <div
        className={`${PIXEL_PANEL} flex max-h-[calc(100dvh-32px)] w-full max-w-[460px] flex-col overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b-2 border-[var(--ui-fg)]/25 bg-[var(--ui-fg)]/5 px-4 py-3">
          <div className="flex items-center gap-3">
            <span className="text-[15px] font-semibold text-[var(--ui-accent)]">
              {title}
            </span>
            {badge && (
              <span className="border border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] px-2 py-0.5 font-mono text-[11px] tabular-nums text-[var(--ui-fg)]/70">
                {badge}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className={`${PIXEL_BTN_SMALL} w-8 px-0`}
          >
            ✕
          </button>
        </div>

        <div className="overflow-y-auto p-4 text-[13px] leading-normal text-[var(--ui-fg)]/85 [scrollbar-color:var(--ui-fg)_var(--ui-bg)] [scrollbar-width:thin]">
          {children}
        </div>
      </div>
    </div>
  );
}

export function AuthModal({ onClose }: ModalProps): JSX.Element {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const username = useAuthStore((s) => s.username);
  const email = useAuthStore((s) => s.email);
  const accountId = useAuthStore((s) => s.accountId);
  const setAccountInfo = useAuthStore((s) => s.setAccountInfo);

  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [formEmail, setFormEmail] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);

    try {
      if (mode === 'login') {
        const res = await authService.login({ email: formEmail.trim(), password });
        setAccountInfo(res.accountId, formEmail.split('@')[0] || 'Explorer', formEmail.trim());
        setSuccessMsg('Signed in. Ready to enter Synapse.');
      } else {
        const res = await authService.register({
          email: formEmail.trim(),
          username: formUsername.trim(),
          password,
        });
        setAccountInfo(res.accountId, formUsername.trim(), formEmail.trim());
        setSuccessMsg('Account created. Welcome to Synapse.');
      }
    } catch (err: unknown) {
      const raw = err instanceof Error ? err.message : '';
      const isOffline =
        raw.includes('Failed to fetch') ||
        raw.includes('NetworkError') ||
        raw.includes('ERR_CONNECTION_REFUSED');
      setError(
        isOffline
          ? 'Auth server is offline (localhost:8080). Start the backend or close to play as a guest.'
          : raw || 'Unable to reach auth server.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    setSubmitting(true);
    try {
      await authService.logout();
      setSuccessMsg('Signed out.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PixelModalShell
      title={isAuthenticated ? 'Account pass' : 'Login / Signup'}
      badge={isAuthenticated ? 'Online' : undefined}
      onClose={onClose}
    >
      {isAuthenticated ? (
        <div className="flex flex-col gap-4">
          <div className="border-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] p-3">
            <div className="mb-1 text-xs text-[var(--ui-fg)]/65">Connected account</div>
            <div className="text-[15px] font-semibold text-[var(--ui-accent)]">
              {username || email || 'Explorer'}
            </div>
            {accountId && (
              <div className="mt-1 font-mono text-xs text-[var(--ui-fg)]/50">
                ID: {accountId}
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={handleLogout}
              disabled={submitting}
              className={`${PIXEL_BTN_SMALL} border-[var(--ui-accent)]/60`}
            >
              {submitting ? 'Signing out...' : 'Log out'}
            </button>
            <button type="button" onClick={onClose} className={PIXEL_BTN_SMALL_PRIMARY}>
              Done
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`${PIXEL_BTN_SMALL} flex-1`}
              data-active={mode === 'login'}
            >
              Log in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
              className={`${PIXEL_BTN_SMALL} flex-1`}
              data-active={mode === 'signup'}
            >
              Sign up
            </button>
          </div>

          {mode === 'signup' && (
            <div>
              <label className={PIXEL_LABEL} htmlFor="auth-username">
                Explorer name
              </label>
              <input
                id="auth-username"
                className={PIXEL_INPUT}
                type="text"
                autoComplete="username"
                required
                minLength={3}
                placeholder="PixelRanger"
                value={formUsername}
                onChange={(e) => setFormUsername(e.target.value)}
              />
            </div>
          )}

          <div>
            <label className={PIXEL_LABEL} htmlFor="auth-email">
              Email
            </label>
            <input
              id="auth-email"
              className={PIXEL_INPUT}
              type="email"
              autoComplete="email"
              required
              placeholder="ranger@synapse.world"
              value={formEmail}
              onChange={(e) => setFormEmail(e.target.value)}
            />
          </div>

          <div>
            <label className={PIXEL_LABEL} htmlFor="auth-password">
              Password
            </label>
            <input
              id="auth-password"
              className={PIXEL_INPUT}
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              required
              minLength={6}
              placeholder="Enter password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {error && (
            <div className="border-2 border-[var(--ui-accent)] bg-[var(--ui-accent)]/15 px-3 py-2 text-xs text-[var(--ui-fg)]">
              {error}
            </div>
          )}

          {successMsg && (
            <div className="border-2 border-[var(--ui-fg)]/40 bg-[var(--ui-fg)]/10 px-3 py-2 text-xs text-[var(--ui-fg)]">
              {successMsg}
            </div>
          )}

          <div className="mt-1 flex justify-end gap-2">
            <button type="button" onClick={onClose} className={PIXEL_BTN_SMALL}>
              Cancel
            </button>
            <button type="submit" disabled={submitting} className={PIXEL_BTN_SMALL_PRIMARY}>
              {submitting
                ? 'Connecting...'
                : mode === 'login'
                  ? 'Log in'
                  : 'Create account'}
            </button>
          </div>
        </form>
      )}
    </PixelModalShell>
  );
}

export function ContactModal({ onClose }: ModalProps): JSX.Element {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [topic, setTopic] = useState('general');
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState(false);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSent(true);
  };

  return (
    <PixelModalShell title="Contact us" badge="Support" onClose={onClose}>
      {sent ? (
        <div className="flex flex-col gap-4">
          <div className="border-2 border-[var(--ui-accent)] bg-[var(--ui-accent)]/15 p-3 text-[var(--ui-fg)]">
            Message sent. Thanks, {name || 'Explorer'}. We will reply to{' '}
            {email || 'your email'} soon.
          </div>
          <div className="flex justify-end">
            <button type="button" onClick={onClose} className={PIXEL_BTN_SMALL_PRIMARY}>
              Back to home
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <p className="m-0 text-[13px] text-[var(--ui-fg)]/80">
            Report a bug, share world feedback, or reach the team directly.
          </p>

          <div>
            <label className={PIXEL_LABEL} htmlFor="contact-name">
              Your name
            </label>
            <input
              id="contact-name"
              className={PIXEL_INPUT}
              type="text"
              required
              placeholder="Aria of Oakvale"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div>
            <label className={PIXEL_LABEL} htmlFor="contact-email">
              Reply email
            </label>
            <input
              id="contact-email"
              className={PIXEL_INPUT}
              type="email"
              required
              placeholder="aria@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div>
            <label className={PIXEL_LABEL} htmlFor="contact-topic">
              Topic
            </label>
            <select
              id="contact-topic"
              className={PIXEL_INPUT}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
            >
              <option value="general">General question</option>
              <option value="bug">Bug report</option>
              <option value="feature">World or feature idea</option>
              <option value="account">Account support</option>
            </select>
          </div>

          <div>
            <label className={PIXEL_LABEL} htmlFor="contact-msg">
              Message
            </label>
            <textarea
              id="contact-msg"
              className={`${PIXEL_INPUT} resize-none`}
              rows={3}
              required
              placeholder="Describe what happened..."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </div>

          <div className="mt-1 flex items-center justify-between gap-3">
            <span className="text-xs text-[var(--ui-fg)]/60">support@synapse.world</span>
            <button type="submit" className={PIXEL_BTN_SMALL_PRIMARY}>
              Send message
            </button>
          </div>
        </form>
      )}
    </PixelModalShell>
  );
}

export function AboutModal({ onClose }: ModalProps): JSX.Element {
  return (
    <PixelModalShell title="About Synapse" badge="v0.1" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <p className="m-0 text-[var(--ui-fg)]">
          Synapse is a pixel-art multiplayer sandbox where you explore a
          procedural world, design custom structures, and meet other players in
          real time.
        </p>

        <div className="border-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] p-3">
          <div className="mb-2 text-xs font-semibold text-[var(--ui-accent)]">
            Core features
          </div>
          <ul className="m-0 grid list-disc gap-1 pl-4 text-xs text-[var(--ui-fg)]/85">
            <li>Procedural pixel biomes, wildlife NPCs, and dynamic culling</li>
            <li>8-direction animated pixel character designer</li>
            <li>Stacked prefab building editor and world placement</li>
            <li>Waypoint teleporter and real-time social chat</li>
          </ul>
        </div>

        <div className="border-2 border-[var(--ui-fg)]/25 bg-[var(--ui-bg)] p-3">
          <div className="mb-2 text-xs font-semibold text-[var(--ui-fg)]/85">
            Controls
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
            <span className="flex items-center gap-2">
              <kbd className={PIXEL_KEYCAP}>WASD</kbd> Move
            </span>
            <span className="flex items-center gap-2">
              <kbd className={PIXEL_KEYCAP}>B</kbd> Building editor
            </span>
            <span className="flex items-center gap-2">
              <kbd className={PIXEL_KEYCAP}>C</kbd> Character design
            </span>
            <span className="flex items-center gap-2">
              <kbd className={PIXEL_KEYCAP}>T</kbd> Teleporter
            </span>
          </div>
        </div>

        <div className="mt-1 flex justify-end">
          <button type="button" onClick={onClose} className={PIXEL_BTN_SMALL_PRIMARY}>
            Close
          </button>
        </div>
      </div>
    </PixelModalShell>
  );
}
