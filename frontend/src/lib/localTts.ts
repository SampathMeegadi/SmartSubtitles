import { detectLanguage } from './romanize';
import type { TtsIn, TtsOut } from '../workers/tts.worker';

/**
 * Official ONNX conversions of Meta MMS-TTS that run in the browser. Telugu/Tamil/etc. only exist
 * as uploads from unknown individual accounts, so they're deliberately not loaded automatically;
 * those languages fall back to the OS voice (Web Speech API).
 */
export const MMS_MODELS: Record<string, string> = {
  hindi: 'Xenova/mms-tts-hin',
  kannada: 'onnx-community/mms-tts-kan-ONNX',
  english: 'Xenova/mms-tts-eng',
  spanish: 'Xenova/mms-tts-spa',
  french: 'Xenova/mms-tts-fra',
  german: 'Xenova/mms-tts-deu',
  korean: 'Xenova/mms-tts-kor',
  arabic: 'Xenova/mms-tts-ara',
  portuguese: 'Xenova/mms-tts-por',
  russian: 'Xenova/mms-tts-rus',
  vietnamese: 'Xenova/mms-tts-vie',
};

// BCP-47 tags for the Web Speech fallback
const BCP47: Record<string, string> = {
  telugu: 'te-IN', hindi: 'hi-IN', tamil: 'ta-IN', kannada: 'kn-IN', malayalam: 'ml-IN', bengali: 'bn-IN',
  marathi: 'mr-IN', gujarati: 'gu-IN', punjabi: 'pa-IN', english: 'en-US', spanish: 'es-ES', french: 'fr-FR',
  german: 'de-DE', japanese: 'ja-JP', korean: 'ko-KR', chinese: 'zh-CN', arabic: 'ar-SA',
};

/** Language name for a line: explicit hint (e.g. translation target) first, else detect from the script. */
export function lineLanguage(text: string, hint?: string | null): string {
  const h = hint?.trim().toLowerCase();
  if (h) {
    const known = Object.keys(BCP47).find((l) => h === l || h.startsWith(l));
    if (known) return known;
  }
  return detectLanguage(text)?.toLowerCase() ?? 'english';
}

export const bcp47 = (language: string) => BCP47[language];

// OS voices carry no gender field; their names usually reveal it ("Microsoft Ravi", "Google हिन्दी" …).
const MALE_HINT = /\b(male|man|ravi|hemant|madhur|mohan|valluvar|prabhat|david|mark|guy|daniel|alex|fred|george|james)\b/i;
const FEMALE_HINT = /\b(female|woman|heera|kalpana|swara|shruti|pallavi|neerja|zira|hazel|susan|samantha|victoria|karen|moira|tessa|veena)\b/i;

export function pickOsVoice(lang: string | undefined, gender: string): SpeechSynthesisVoice | null {
  if (typeof speechSynthesis === 'undefined') return null;
  const voices = speechSynthesis.getVoices().filter((v) => !lang || v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
  if (!voices.length) return null;
  const want = gender === 'male' ? MALE_HINT : gender === 'female' ? FEMALE_HINT : null;
  return (want && voices.find((v) => want.test(v.name))) || voices[0];
}
export const hasOfflineVoice = (language: string) => language in MMS_MODELS;

let worker: Worker | null = null;
let nextId = 0;

/** Synthesize with MMS-TTS in a Web Worker and return a playable WAV blob. */
export function speakOffline(text: string, language: string, onProgress?: (pct: number) => void): Promise<Blob> {
  const model = MMS_MODELS[language];
  if (!model) return Promise.reject(new Error(`No offline voice for ${language}`));
  worker ??= new Worker(new URL('../workers/tts.worker.ts', import.meta.url), { type: 'module' });
  const id = ++nextId;
  const w = worker;
  return new Promise((resolve, reject) => {
    const onMsg = (e: MessageEvent<TtsOut>) => {
      const m = e.data;
      if (m.id !== id) return;
      if (m.type === 'progress') return onProgress?.(m.progress);
      w.removeEventListener('message', onMsg);
      if (m.type === 'error') reject(new Error(m.message));
      else resolve(floatToWav(m.audio, m.sampleRate));
    };
    w.addEventListener('message', onMsg);
    w.postMessage({ type: 'speak', id, text, model } satisfies TtsIn);
  });
}

/** Float32 [-1, 1] mono samples -> 16-bit PCM WAV. */
export function floatToWav(samples: Float32Array, sampleRate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}
