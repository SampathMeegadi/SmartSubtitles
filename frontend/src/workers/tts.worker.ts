/// <reference lib="webworker" />
// Offline text-to-speech: Meta MMS-TTS (VITS) running in the browser via ONNX Runtime.
// ~38 MB per language (quantized), downloaded once and then cached by the browser + PWA.
import { env, pipeline } from '@huggingface/transformers';

env.allowLocalModels = false;

export type TtsIn = { type: 'speak'; id: number; text: string; model: string };
export type TtsOut =
  | { type: 'progress'; id: number; progress: number; message: string }
  | { type: 'audio'; id: number; audio: Float32Array; sampleRate: number }
  | { type: 'error'; id: number; message: string };

type Synth = (text: string) => Promise<{ audio: Float32Array; sampling_rate: number }>;
const loaded = new Map<string, Promise<Synth>>(); // one pipeline per language model

function load(model: string, id: number): Promise<Synth> {
  if (!loaded.has(model)) {
    // see whisper.worker.ts: narrow pipeline()'s overloads to keep TS happy
    const make = pipeline as unknown as (task: string, model: string, opts: object) => Promise<Synth>;
    const p = make('text-to-speech', model, {
      dtype: 'q8',
      device: 'wasm', // VITS is small; WASM is fast enough and works everywhere
      progress_callback: (e: { status: string; progress?: number }) => {
        if (e.status === 'progress' && typeof e.progress === 'number')
          post({ type: 'progress', id, progress: Math.round(e.progress), message: 'Downloading offline voice…' });
      },
    });
    p.catch(() => loaded.delete(model)); // allow a retry after a failed download
    loaded.set(model, p);
  }
  return loaded.get(model)!;
}

const post = (m: TtsOut, transfer: Transferable[] = []) => self.postMessage(m, { transfer });

self.onmessage = async (e: MessageEvent<TtsIn>) => {
  const { id, text, model } = e.data;
  try {
    const synth = await load(model, id);
    const out = await synth(text);
    post({ type: 'audio', id, audio: out.audio, sampleRate: out.sampling_rate }, [out.audio.buffer]);
  } catch (err) {
    post({ type: 'error', id, message: err instanceof Error ? err.message : String(err) });
  }
};
