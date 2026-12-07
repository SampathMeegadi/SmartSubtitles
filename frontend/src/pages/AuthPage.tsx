import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';

export default function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const auth = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await (mode === 'login' ? auth.login(email, password) : auth.register(email, password));
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-sm">
      <h1 className="mb-1 text-2xl font-bold">{mode === 'login' ? 'Welcome back' : 'Create your account'}</h1>
      <p className="mb-6 text-sm text-slate-500">
        Your transcriptions are saved to your account and synced across devices.
      </p>
      <form onSubmit={submit} className="card space-y-4">
        <label className="block text-sm font-medium">
          Email
          <input className="input mt-1" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input className="input mt-1" type="password" minLength={8} required
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Sign up'}</button>
        <p className="text-center text-sm text-slate-500">
          {mode === 'login' ? <>No account? <Link className="text-indigo-600" to="/register">Sign up</Link></>
            : <>Have an account? <Link className="text-indigo-600" to="/login">Log in</Link></>}
          {' · '}<Link className="text-indigo-600" to="/offline">Use offline</Link>
        </p>
      </form>
    </div>
  );
}
