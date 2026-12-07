import { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useOnlineStatus, useTheme } from '../hooks';
import { useAuth } from '../lib/auth';
import { offlineStore } from '../lib/offlineStore';

export default function Layout() {
  const { email, logout } = useAuth();
  const online = useOnlineStatus();
  const { dark, toggle } = useTheme();
  const navigate = useNavigate();
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  // when connectivity returns, push results made offline into the account
  useEffect(() => {
    if (!online || !email) return;
    offlineStore.sync().then((n) => n && setSyncMsg(`Synced ${n} offline transcription${n > 1 ? 's' : ''} to your account`))
      .catch(() => { /* server unreachable, try next time */ });
  }, [online, email]);

  const link = ({ isActive }: { isActive: boolean }) => (isActive ? 'tab-active' : 'tab');

  return (
    <div className="min-h-screen bg-gradient-to-br from-indigo-50 via-slate-50 to-sky-50 dark:from-slate-950 dark:via-slate-950 dark:to-indigo-950">
      <header className="sticky top-0 z-20 border-b border-slate-200/70 bg-white/70 backdrop-blur dark:border-slate-800 dark:bg-slate-950/70">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <NavLink to="/" className="flex items-center gap-2 font-bold">
            <img src="/icon.svg" className="h-8 w-8" alt="" />
            <span className="hidden sm:inline">SmartSubtitles</span>
          </NavLink>
          <nav className="ml-2 flex gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-900">
            {email && <NavLink to="/" end className={link}>New</NavLink>}
            {email && <NavLink to="/history" className={link}>History</NavLink>}
            <NavLink to="/offline" className={link}>Offline</NavLink>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <span className={`hidden rounded-full px-2 py-0.5 text-xs font-medium sm:inline ${online ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'}`}>
              {online ? 'Online' : 'Offline'}
            </span>
            <button onClick={toggle} className="btn-ghost px-2.5" aria-label="Toggle theme">{dark ? '☀️' : '🌙'}</button>
            {email ? (
              <button className="btn-ghost" onClick={() => { logout(); navigate('/login'); }} title={email}>Log out</button>
            ) : (
              <NavLink to="/login" className="btn-primary">Log in</NavLink>
            )}
          </div>
        </div>
      </header>
      {syncMsg && (
        <div className="mx-auto mt-3 max-w-6xl px-4">
          <div className="flex items-center justify-between rounded-xl bg-emerald-100 px-4 py-2 text-sm text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
            {syncMsg}<button onClick={() => setSyncMsg(null)}>✕</button>
          </div>
        </div>
      )}
      <main className="mx-auto max-w-6xl px-4 py-8">
        <Outlet />
      </main>
    </div>
  );
}
