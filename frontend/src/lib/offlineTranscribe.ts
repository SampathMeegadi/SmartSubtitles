import { detectLanguage, romanize } from './romanize';
import type { Segment } from './types';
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

export interface OfflineOutput {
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
      resolve({ detected_language: detectLanguage(m.text), segments, model: m.model, device: m.device });
    };
    worker.onerror = (e) => reject(new Error(e.message || 'Offline engine crashed'));
    // transfer the buffer instead of copying a potentially huge array
    worker.postMessage({ type: 'transcribe', audio } satisfies WorkerIn, [audio.buffer]);
  });
}
