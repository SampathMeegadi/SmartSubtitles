import { detectLanguage, romanize } from './romanize';
import type { Gender, Segment } from './types';
import type { WorkerIn, WorkerOut } from '../workers/whisper.worker';

/** Decode any browser-playable audio/video to 16 kHz mono — the format Whisper was trained on. */
async function decodeTo16kMono(file: File): Promise<Float32Array> {
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
    const length = Math.ceil(decoded.duration * 16000);
    const offline = new OfflineAudioContext(1, length, 16000); // also downmixes stereo -> mono
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start();
    return (await offline.startRendering()).getChannelData(0);
  } catch {
    throw new Error('This browser cannot decode the file. Convert it to MP3/WAV and try again.');
  } finally {
    await ctx.close();
  }
}

/** Median pitch (autocorrelation) -> voice gender; mirrors backend app/services/gender.py. */
export function estimateGender(audio: Float32Array, sr = 16000): Gender {
  const size = Math.floor(0.04 * sr), hop = Math.floor(0.02 * sr);
  const lo = Math.floor(sr / 400), hi = Math.floor(sr / 60);
  const f0s: number[] = [];
  // sample at most ~600 frames spread over the file so long recordings stay fast
  const step = Math.max(hop, Math.floor((audio.length - size) / 600));
  for (let i = 0; i + size < audio.length; i += step) {
    const f = audio.subarray(i, i + size);
    let mean = 0, energy = 0;
    for (const x of f) mean += x;
    mean /= size;
    for (const x of f) energy += (x - mean) ** 2;
    if (Math.sqrt(energy / size) < 0.01) continue;
    let best = 0, bestLag = 0;
    for (let lag = lo; lag <= hi; lag++) {
      let c = 0;
      for (let j = 0; j + lag < size; j++) c += (f[j] - mean) * (f[j + lag] - mean);
      if (c > best) { best = c; bestLag = lag; }
    }
    if (bestLag && best > 0.3 * energy) f0s.push(sr / bestLag);
  }
  if (f0s.length < 10) return 'unknown';
  f0s.sort((a, b) => a - b);
  const median = f0s[f0s.length >> 1];
  return median <= 150 ? 'male' : median >= 170 ? 'female' : 'unknown';
}

export interface OfflineOutput {
  gender: Gender;
  detected_language: string | null;
  segments: Segment[];
  model: string;
  device: string;
}

export async function transcribeOffline(
  file: File,
  onProgress: (pct: number, msg: string) => void,
  signal?: AbortSignal,
): Promise<OfflineOutput> {
  onProgress(0, 'Decoding audio…');
  const audio = await decodeTo16kMono(file);
  const gender = estimateGender(audio); // before the buffer is transferred to the worker
  const worker = new Worker(new URL('../workers/whisper.worker.ts', import.meta.url), { type: 'module' });

  return new Promise<OfflineOutput>((resolve, reject) => {
    const stop = () => {
      worker.terminate();
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    signal?.addEventListener('abort', stop, { once: true });

    worker.onmessage = (e: MessageEvent<WorkerOut>) => {
      const m = e.data;
      if (m.type === 'progress') return onProgress(m.progress, m.message);
      signal?.removeEventListener('abort', stop);
      worker.terminate();
      if (m.type === 'error') return reject(new Error(m.message));

      const chunks = m.chunks.length ? m.chunks : [{ text: m.text, timestamp: [0, null] as [number, number | null] }];
      const segments: Segment[] = chunks
        .map((c) => c.text.trim() ? c : null)
        .filter((c): c is NonNullable<typeof c> => !!c)
        .map((c, i) => {
          const native = c.text.trim();
          const start = c.timestamp[0] ?? 0;
          return { id: i, speaker: 'Speaker 1', start, end: c.timestamp[1] ?? start + 3, native, roman: romanize(native), translation: null };
        });
      if (!segments.length) return reject(new Error('No speech detected.'));
      resolve({ gender, detected_language: detectLanguage(m.text), segments, model: m.model, device: m.device });
    };
    worker.onerror = (e) => reject(new Error(e.message || 'Offline engine crashed'));
    // transfer the buffer instead of copying a potentially huge array
    worker.postMessage({ type: 'transcribe', audio } satisfies WorkerIn, [audio.buffer]);
  });
}
