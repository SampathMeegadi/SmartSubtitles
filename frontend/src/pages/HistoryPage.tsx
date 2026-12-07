import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorBox } from '../components/ui';
import { api } from '../lib/api';
import type { TranscriptionSummary } from '../lib/types';

const STATUS = {
  queued: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  processing: 'bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300',
  done: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300',
  failed: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
};
const SOURCE_ICON = { upload: '📁', record: '🎙️', url: '🔗', offline: '📴' };

export default function HistoryPage() {
  const [items, setItems] = useState<TranscriptionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');

  useEffect(() => { api.list().then(setItems).catch((e) => setError(e.message)); }, []);

  if (error) return <ErrorBox>{error}</ErrorBox>;
  const shown = (items ?? []).filter((i) => `${i.file_name} ${i.detected_language ?? ''}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">History</h1>
        <input className="input max-w-xs" placeholder="Search by name or language…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {items && !items.length && (
        <div className="card text-center text-slate-500">Nothing yet. <Link className="text-indigo-600" to="/">Transcribe your first file →</Link></div>
      )}
      <ul className="grid gap-3 sm:grid-cols-2">
        {shown.map((i) => (
          <li key={i.id}>
            <Link to={`/t/${i.id}`} className="card flex items-center gap-3 hover:border-indigo-400">
              <span className="text-2xl">{SOURCE_ICON[i.source] ?? '📄'}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{i.file_name}</p>
                <p className="text-xs text-slate-500">
                  {new Date(i.created_at).toLocaleString()} {i.detected_language && `· ${i.detected_language}`}
                </p>
              </div>
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[i.status]}`}>
                {i.status === 'processing' ? `${i.progress}%` : i.status}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
