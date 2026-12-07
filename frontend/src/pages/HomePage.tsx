import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import FileDrop from '../components/FileDrop';
import Recorder from '../components/Recorder';
import { ErrorBox, LanguageSelect, ProgressBar } from '../components/ui';
import { useOnlineStatus } from '../hooks';
import { api } from '../lib/api';

type Mode = 'upload' | 'record' | 'url';

export default function HomePage() {
  const navigate = useNavigate();
  const online = useOnlineStatus();
  const [mode, setMode] = useState<Mode>('upload');
  const [translateTo, setTranslateTo] = useState('English');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<{ id: string }>) => {
    setBusy(true);
    setError(null);
    try {
      navigate(`/t/${(await fn()).id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <section className="text-center">
        <h1 className="bg-gradient-to-r from-indigo-600 to-sky-500 bg-clip-text text-4xl font-extrabold text-transparent sm:text-5xl">
          Hear it. Read it. Say it.
        </h1>
        <p className="mx-auto mt-3 max-w-2xl text-slate-600 dark:text-slate-400">
          Transcribe speech or extract text in any language, see it in its native script <em>and</em> romanized
          English letters, translate it, export real subtitles, and listen back with AI voices.
        </p>
      </section>

      {!online && (
        <ErrorBox>
          You're offline. <button className="font-semibold underline" onClick={() => navigate('/offline')}>Switch to offline mode</button> to
          transcribe on this device.
        </ErrorBox>
      )}

      <section className="card mx-auto max-w-3xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800/60">
            {(['upload', 'record', 'url'] as Mode[]).map((m) => (
              <button key={m} className={mode === m ? 'tab-active' : 'tab'} onClick={() => setMode(m)}>
                {{ upload: '📁 Upload', record: '🎙️ Record', url: '🔗 URL' }[m]}
              </button>
            ))}
          </div>
          <LanguageSelect value={translateTo} onChange={setTranslateTo} />
        </div>

        {busy ? (
          <div className="py-12"><ProgressBar value={8} label="Uploading…" /></div>
        ) : mode === 'upload' ? (
          <FileDrop onFile={(f) => run(() => api.upload(f, translateTo, 'upload'))} />
        ) : mode === 'record' ? (
          <Recorder onRecorded={(f) => run(() => api.upload(f, translateTo, 'record'))} />
        ) : (
          <form className="flex min-h-48 flex-col justify-center gap-3" onSubmit={(e) => { e.preventDefault(); run(() => api.fromUrl(url, translateTo)); }}>
            <input className="input" type="url" required placeholder="https://www.youtube.com/watch?v=… or any media link" value={url} onChange={(e) => setUrl(e.target.value)} />
            <p className="text-xs text-slate-500">
              Links from YouTube, Instagram, X, Facebook, Vimeo, SoundCloud and 1,000+ other sites, or a direct media file.
              Private, login-only, DRM-protected, live and playlist links aren't supported.
            </p>
            <button className="btn-primary self-start">Transcribe URL</button>
          </form>
        )}
        {error && <ErrorBox>{error}</ErrorBox>}
      </section>

      <section className="mx-auto grid max-w-5xl gap-4 sm:grid-cols-3">
        {[
          ['🗣️', 'Speaker-aware', 'Diarization labels who said what, with timestamps for every line.'],
          ['🔤', 'Native + romanized', 'Read Telugu, Hindi, Tamil and more in English letters, exactly as spoken.'],
          ['🔊', 'Audio to audio', 'Hear any line spoken aloud, or export a full dubbed track in another language.'],
        ].map(([icon, title, body]) => (
          <div key={title} className="card">
            <div className="text-2xl">{icon}</div>
            <h3 className="mt-2 font-semibold">{title}</h3>
            <p className="mt-1 text-sm text-slate-500">{body}</p>
          </div>
        ))}
      </section>
    </div>
  );
}
