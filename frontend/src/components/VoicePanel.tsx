import { useState } from 'react';
import { api, type VoiceMode } from '../lib/api';
import { download } from '../lib/subtitles';
import type { Transcription } from '../lib/types';
import { ErrorBox, ProgressBar } from './ui';

const PROVIDER_LABEL: Record<string, string> = {
  gemini: 'Gemini TTS', parler: 'Indic Parler-TTS (local GPU)', openai: 'OpenAI-compatible',
  elevenlabs: 'ElevenLabs', edge: 'Edge TTS (free)',
};

interface Props {
  job: Transcription;
  cloningAvailable: boolean;
  mode: VoiceMode;
  onModeChange: (m: VoiceMode) => void;
  onConsentChange: (given: boolean) => void;
}

/** Audio → audio: dub the whole recording with gender-matched or cloned voices, with emotions. */
export default function VoicePanel({ job, cloningAvailable, mode, onModeChange, onConsentChange }: Props) {
  const [dub, setDub] = useState<{ busy: boolean; url?: string; kind?: string; provider?: string; degraded?: number; cloned?: number; error?: string }>({ busy: false });
  const [askConsent, setAskConsent] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [upgradeMsg, setUpgradeMsg] = useState<string | null>(null);
  const hasTranslation = job.segments.some((s) => s.translation);
  const stem = job.file_name.replace(/\.[^.]+$/, '');
  const spoken = job.segments.filter((s) => (s.type ?? 'speech') === 'speech').length;
  const silent = job.segments.length - spoken;

  const make = async (kind: 'native' | 'translation') => {
    setDub({ busy: true });
    setUpgradeMsg(null);
    try {
      const r = await api.dub(job.id, kind, mode);
      setDub({ busy: false, url: URL.createObjectURL(r.blob), kind, provider: r.provider, degraded: r.degraded, cloned: r.cloned });
    } catch (e) {
      setDub({ busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  };

  const chooseClone = () => {
    if (job.clone_consent) onModeChange('clone');
    else setAskConsent(true);
  };

  const confirmConsent = async () => {
    await api.setCloneConsent(job.id);
    onConsentChange(true);
    setAskConsent(false);
    onModeChange('clone');
  };

  const upgrade = async () => {
    const r = await api.upgradeSpeech(job.id);
    setUpgradeMsg(r.upgraded
      ? `Upgraded ${r.upgraded} line${r.upgraded > 1 ? 's' : ''} to an emotional voice — generate the dub again to hear it.`
      : `No emotional voice is available right now (${r.remaining} line${r.remaining === 1 ? '' : 's'} waiting). The server retries every hour.`);
  };

  return (
    <div className="card space-y-3">
      <h2 className="font-semibold">Audio → audio</h2>
      <p className="text-sm text-slate-500">
        Every spoken line is re-voiced at its original timestamp with its detected emotion.
        {silent > 0 && ` ${silent} sound/music line${silent > 1 ? 's stay' : ' stays'} silent.`}
      </p>

      <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800/60" role="radiogroup" aria-label="Voice">
        <button role="radio" aria-checked={mode === 'gender'} className={mode === 'gender' ? 'tab-active' : 'tab'} onClick={() => onModeChange('gender')}>
          ♂♀ Gender-matched voices
        </button>
        <button role="radio" aria-checked={mode === 'clone'} className={mode === 'clone' ? 'tab-active' : 'tab'} disabled={!cloningAvailable || !job.has_media}
          title={!cloningAvailable ? 'Voice cloning is not installed on this server' : !job.has_media ? 'Needs the original media' : ''}
          onClick={chooseClone}>
          🧬 Original voices (clone)
        </button>
      </div>

      {askConsent && (
        <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40">
          <p className="font-medium">Before recreating real people's voices</p>
          <label className="flex gap-2">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>These are my own voices, or I have permission from every speaker to recreate their voice. I won't use the result to impersonate or deceive anyone.</span>
          </label>
          <div className="flex gap-2">
            <button className="btn-primary" disabled={!agreed} onClick={confirmConsent}>Confirm</button>
            <button className="btn-ghost" onClick={() => setAskConsent(false)}>Cancel</button>
          </div>
        </div>
      )}
      {mode === 'clone' && job.clone_consent && (
        <p className="text-xs text-slate-500">
          Cloning uses up to 20 s of each speaker's clean speech. Speakers with less than ~4 s use a gender-matched voice.{' '}
          <button className="underline" onClick={async () => { await api.revokeCloneConsent(job.id); onConsentChange(false); onModeChange('gender'); }}>
            Revoke consent & delete voice samples
          </button>
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" disabled={dub.busy || !spoken} onClick={() => make('native')}>🔁 Re-voice original</button>
        {hasTranslation && (
          <button className="btn-primary" disabled={dub.busy || !spoken} onClick={() => make('translation')}>🌍 Dub in {job.translate_to}</button>
        )}
      </div>
      {dub.busy && <ProgressBar value={50} label={mode === 'clone' ? 'Generating and cloning every line on the GPU…' : 'Generating speech for every line… (cached after the first time)'} />}
      {dub.error && <ErrorBox>{dub.error}</ErrorBox>}
      {dub.url && (
        <div className="space-y-2">
          <audio controls src={dub.url} className="w-full" />
          <p className="text-xs text-slate-500">
            Voice: {dub.provider?.split(',').map((p) => PROVIDER_LABEL[p] ?? p).join(' + ')}
            {!!dub.cloned && ` · ${dub.cloned} line${dub.cloned > 1 ? 's' : ''} cloned`}
          </p>
          {!!dub.degraded && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              {dub.degraded} emotional line{dub.degraded > 1 ? 's' : ''} used the free voice's approximate emotion.
              <button className="btn-ghost py-0.5 text-xs" onClick={upgrade}>Upgrade now</button>
            </div>
          )}
          {upgradeMsg && <p className="text-xs text-slate-500">{upgradeMsg}</p>}
          <button className="btn-ghost" onClick={() => fetch(dub.url!).then((r) => r.blob()).then((b) => download(b, `${stem}.${dub.kind}.${mode}.dub.wav`))}>
            ⬇ Download WAV
          </button>
        </div>
      )}
    </div>
  );
}
