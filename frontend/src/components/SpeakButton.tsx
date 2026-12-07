import { useEffect, useRef, useState } from 'react';
import { bcp47, hasOfflineVoice, lineLanguage, pickOsVoice, speakOffline } from '../lib/localTts';
import type { Gender } from '../lib/types';

// One shared <audio> so starting a new clip stops the previous one.
let current: HTMLAudioElement | null = null;
const cache = new Map<string, { url: string; source: string }>(); // avoid re-synthesizing

type State = 'idle' | 'loading' | 'playing';

/**
 * Speaks a line, trying in order:
 *   1. server  — Gemini TTS, then free Edge TTS (provider chain on the backend)
 *   2. browser — Meta MMS-TTS in a Web Worker (works offline once the voice is cached)
 *   3. OS      — Web Speech API (always available; quality depends on installed voices)
 */
export default function SpeakButton({ cacheKey, fetchAudio, text, langHint, gender = 'unknown', title = 'Listen' }: {
  cacheKey: string;
  fetchAudio?: () => Promise<Blob>;
  text: string;
  langHint?: string | null;
  gender?: Gender;
  title?: string;
}) {
  const [state, setState] = useState<State>('idle');
  const [source, setSource] = useState<string | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const set = (s: State) => mounted.current && setState(s);

  const playUrl = async (url: string, src: string) => {
    const audio = new Audio(url);
    current = audio;
    audio.onended = audio.onpause = () => set('idle');
    await audio.play();
    setSource(src);
    set('playing');
  };

  const speakWithOS = (language: string) => {
    const u = new SpeechSynthesisUtterance(text);
    const tag = bcp47(language);
    if (tag) u.lang = tag;
    const v = pickOsVoice(tag, gender);
    if (v) u.voice = v;
    u.onend = u.onerror = () => set('idle');
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
    setSource('device voice');
    set('playing');
  };

  const play = async () => {
    if (state === 'playing') { current?.pause(); speechSynthesis.cancel(); set('idle'); return; }
    current?.pause();
    const hit = cache.get(cacheKey);
    if (hit) return playUrl(hit.url, hit.source);

    const language = lineLanguage(text, langHint);
    set('loading');
    const attempts: [string, () => Promise<Blob>][] = [];
    if (fetchAudio && navigator.onLine) attempts.push(['AI voice', fetchAudio]);
    if (hasOfflineVoice(language)) attempts.push(['offline AI voice', () => speakOffline(text, language, setPct)]);

    for (const [label, get] of attempts) {
      try {
        const url = URL.createObjectURL(await get());
        cache.set(cacheKey, { url, source: label });
        setPct(null);
        return await playUrl(url, label);
      } catch { /* try the next one */ }
    }
    setPct(null);
    speakWithOS(language);
  };

  const icon = state === 'loading' ? (pct != null && pct < 100 ? `${pct}%` : '⏳') : state === 'playing' ? '⏹' : '🔊';
  return (
    <button onClick={play} title={source ? `${title} · ${source}` : title} aria-label={title}
      className="min-w-8 rounded-lg p-1.5 text-xs text-slate-500 hover:bg-indigo-50 hover:text-indigo-600 dark:hover:bg-slate-800">
      {icon}
    </button>
  );
}
