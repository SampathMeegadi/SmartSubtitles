import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import SegmentList from '../components/SegmentList';
import SyncedPlayer, { type PlayerHandle } from '../components/SyncedPlayer';
import { ErrorBox, ProgressBar } from '../components/ui';
import { useJobEvents } from '../hooks';
import { api, authedUrl } from '../lib/api';
import { activeIndex, download } from '../lib/subtitles';
import type { Segment, SubtitleKind, Transcription } from '../lib/types';

export default function JobPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [job, setJob] = useState<Transcription | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState<SubtitleKind>('dual');
  const [time, setTime] = useState(0);
  const [dub, setDub] = useState<{ busy: boolean; url?: string; kind?: string; provider?: string; error?: string }>({ busy: false });
  const player = useRef<PlayerHandle>(null);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const j = await api.get(id);
      setJob(j);
      setSegments(j.segments);
      setDirty(false);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const running = job?.status === 'queued' || job?.status === 'processing';
  const live = useJobEvents(id, running, load);

  if (loadError) return <ErrorBox>{loadError}</ErrorBox>;
  if (!job) return <ProgressBar value={5} label="Loading…" />;

  if (running || job.status === 'failed') {
    return (
      <div className="card mx-auto max-w-2xl space-y-4">
        <h1 className="truncate text-lg font-semibold">{job.file_name}</h1>
        {job.status === 'failed' || live?.status === 'failed' ? (
          <ErrorBox onRetry={job.has_media ? async () => { await api.retry(job.id); load(); } : undefined}>
            {live?.error ?? job.error ?? 'Processing failed.'}
          </ErrorBox>
        ) : (
          <ProgressBar value={live?.progress ?? job.progress} label={live?.message ?? job.message} />
        )}
        <p className="text-xs text-slate-500">You can leave this page — the job keeps running and will appear in History.</p>
      </div>
    );
  }

  const timed = segments.some((s) => s.end > 0);
  const hasTranslation = segments.some((s) => s.translation);
  const active = timed ? activeIndex(segments, time) : -1;
  const stem = job.file_name.replace(/\.[^.]+$/, '');

  const patch = (i: number, p: Partial<Segment>) => {
    setSegments((s) => s.map((x, j) => (j === i ? { ...x, ...p } : x)));
    setDirty(true);
  };
  const save = async () => {
    const j = await api.saveSegments(job.id, segments);
    setJob(j);
    setSegments(j.segments);
    setDirty(false);
    setEditing(false);
  };
  const exportFile = (format: 'srt' | 'vtt' | 'txt' | 'json') => {
    // server-side export so it always matches what's saved; links carry the token for the download
    window.location.href = authedUrl(`/api/transcriptions/${job.id}/export`, { format, kind });
  };
  const makeDub = async (k: 'native' | 'translation') => {
    setDub({ busy: true });
    try {
      const { blob, provider } = await api.dub(job.id, k);
      setDub({ busy: false, url: URL.createObjectURL(blob), kind: k, provider });
    } catch (e) {
      setDub({ busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold">{job.file_name}</h1>
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            {[
              job.detected_language && `🌐 ${job.detected_language}`,
              job.confidence != null && `🎯 ${Math.round(job.confidence * 100)}% confidence`,
              job.speaker_count && `🗣️ ${job.speaker_count} speaker${job.speaker_count > 1 ? 's' : ''}`,
              job.translate_to && `↪ ${job.translate_to}`,
              `⚙️ ${job.engine}`,
            ].filter(Boolean).map((t) => (
              <span key={String(t)} className="rounded-full bg-slate-200/70 px-2.5 py-1 dark:bg-slate-800">{t}</span>
            ))}
          </div>
        </div>
        <div className="flex gap-2">
          <button className="btn-ghost" onClick={async () => {
            if (confirm('Delete this transcription and its media permanently?')) { await api.remove(job.id); navigate('/history'); }
          }}>Delete</button>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-5">
        <section className="space-y-4 lg:col-span-2">
          {job.has_media && (
            <div className="card">
              <SyncedPlayer ref={player} src={authedUrl(`/api/transcriptions/${job.id}/media`)} mime={job.mime_type}
                segments={segments} kind={kind} active={active} onTime={setTime} />
            </div>
          )}

          <div className="card space-y-3">
            <h2 className="font-semibold">Subtitles</h2>
            <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800/60">
              {(['native', 'roman', 'dual', ...(hasTranslation ? ['translation'] : [])] as SubtitleKind[]).map((k) => (
                <button key={k} className={kind === k ? 'tab-active' : 'tab'} onClick={() => setKind(k)}>
                  {{ native: 'Native', roman: 'Romanized', dual: 'Both', translation: 'Translation' }[k]}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              {timed && <button className="btn-ghost" onClick={() => exportFile('srt')}>⬇ SRT</button>}
              {timed && <button className="btn-ghost" onClick={() => exportFile('vtt')}>⬇ VTT</button>}
              <button className="btn-ghost" onClick={() => exportFile('txt')}>⬇ TXT</button>
              <button className="btn-ghost" onClick={() => exportFile('json')}>⬇ JSON</button>
              <button className="btn-ghost" onClick={() => navigator.clipboard.writeText(segments.map((s) => s.roman).join('\n'))}>📋 Copy romanized</button>
            </div>
          </div>

          {timed && (
            <div className="card space-y-3">
              <h2 className="font-semibold">Audio → audio</h2>
              <p className="text-sm text-slate-500">
                Re-voice the whole recording with an AI voice. Every line is spoken at its original timestamp, so the track lines up with the video.
              </p>
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary" disabled={dub.busy} onClick={() => makeDub('native')}>🔁 Re-voice original</button>
                {hasTranslation && (
                  <button className="btn-primary" disabled={dub.busy} onClick={() => makeDub('translation')}>🌍 Dub in {job.translate_to}</button>
                )}
              </div>
              {dub.busy && <ProgressBar value={50} label="Generating speech for every line… (cached after the first time)" />}
              {dub.error && <ErrorBox>{dub.error}</ErrorBox>}
              {dub.url && (
                <div className="space-y-2">
                  <audio controls src={dub.url} className="w-full" />
                  <p className="text-xs text-slate-500">
                    Voice: {dub.provider?.split(',').map((p) => ({ gemini: 'Gemini TTS', edge: 'Edge TTS (free fallback)' }[p] ?? p)).join(' + ')}
                  </p>
                  <button className="btn-ghost" onClick={() => fetch(dub.url!).then((r) => r.blob()).then((b) => download(b, `${stem}.${dub.kind}.dub.wav`))}>
                    ⬇ Download WAV
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="card lg:col-span-3">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Transcript <span className="text-sm font-normal text-slate-500">· {segments.length} lines</span></h2>
            <div className="flex gap-2">
              {editing && <button className="btn-ghost" onClick={() => { setSegments(job.segments); setDirty(false); setEditing(false); }}>Cancel</button>}
              {editing
                ? <button className="btn-primary" disabled={!dirty} onClick={save}>Save</button>
                : <button className="btn-ghost" onClick={() => setEditing(true)}>✏️ Edit</button>}
            </div>
          </div>
          <SegmentList segments={segments} active={active} editing={editing} timed={timed} idPrefix={job.id}
            languages={{ native: job.detected_language, translation: job.translate_to }}
            onSeek={(t) => player.current?.seek(t)} onChange={patch}
            speech={(s, k) => () => api.segmentSpeech(job.id, s.id, k)} />
        </section>
      </div>
    </div>
  );
}
