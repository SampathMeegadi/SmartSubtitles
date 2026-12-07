import { useEffect, useRef, useState } from 'react';
import FileDrop from '../components/FileDrop';
import Recorder from '../components/Recorder';
import SegmentList from '../components/SegmentList';
import { ErrorBox, ProgressBar } from '../components/ui';
import { useAuth } from '../lib/auth';
import { offlineStore, type OfflineResult } from '../lib/offlineStore';
import { transcribeOffline } from '../lib/offlineTranscribe';
import { download, toSrt, toVtt } from '../lib/subtitles';

/** Fully on-device: Whisper (WebGPU/WASM) + rule-based romanization. No server, no API key, no internet after first model download. */
export default function OfflinePage() {
  const { email } = useAuth();
  const [progress, setProgress] = useState<{ pct: number; msg: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<OfflineResult[]>(offlineStore.all());
  const [open, setOpen] = useState<string | null>(results[0]?.localId ?? null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    const refresh = () => setResults(offlineStore.all());
    window.addEventListener('ss:offline-changed', refresh);
    return () => window.removeEventListener('ss:offline-changed', refresh);
  }, []);

  const run = async (file: File) => {
    setError(null);
    abort.current = new AbortController();
    try {
      const out = await transcribeOffline(file, (pct, msg) => setProgress({ pct, msg }), abort.current.signal);
      const saved = offlineStore.add({ file_name: file.name, detected_language: out.detected_language, segments: out.segments, gender: out.gender });
      setOpen(saved.localId);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError((e as Error).message);
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Offline mode</h1>
        <p className="mt-1 text-sm text-slate-500">
          Runs Whisper inside your browser (WebGPU when available). The model downloads once (~80 MB) and is then cached, so this works
          without internet. Results are romanized on-device{email ? ' and synced to your account when you reconnect' : ''}.
          Speaker separation and translation need online mode.
        </p>
      </div>

      <div className="card grid gap-4 md:grid-cols-2">
        {progress ? (
          <div className="col-span-full space-y-3 py-8">
            <ProgressBar value={progress.pct} label={progress.msg} />
            <button className="btn-ghost" onClick={() => abort.current?.abort()}>Cancel</button>
          </div>
        ) : (
          <>
            <FileDrop onFile={run} accept="audio/*,video/*" hint="Audio or video (images/PDF need online mode)" />
            <Recorder onRecorded={run} />
          </>
        )}
      </div>
      {error && <ErrorBox>{error}</ErrorBox>}

      {results.map((r) => (
        <div key={r.localId} className="card">
          <div className="flex flex-wrap items-center gap-2">
            <button className="min-w-0 flex-1 truncate text-left font-semibold" onClick={() => setOpen(open === r.localId ? null : r.localId)}>
              {open === r.localId ? '▾' : '▸'} {r.file_name}
              <span className="ml-2 text-xs font-normal text-slate-500">{r.detected_language ?? 'unknown language'} · {new Date(r.created_at).toLocaleString()}</span>
            </button>
            <span className="text-xs text-slate-500">{r.synced ? '☁️ synced' : '📴 local only'}</span>
            <button className="btn-ghost py-1" onClick={() => download(toSrt(r.segments, 'dual'), `${r.file_name}.srt`)}>SRT</button>
            <button className="btn-ghost py-1" onClick={() => download(toVtt(r.segments, 'dual'), `${r.file_name}.vtt`, 'text/vtt')}>VTT</button>
            <button className="btn-ghost py-1" onClick={() => offlineStore.remove(r.localId)}>✕</button>
          </div>
          {open === r.localId && (
            <div className="mt-3">
              <SegmentList segments={r.segments} active={-1} editing={false} timed idPrefix={r.localId} languages={{ native: r.detected_language }}
                speakers={[{ label: 'Speaker 1', gender: r.gender ?? 'unknown' }]}
                onSeek={() => {}} onChange={() => {}} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
