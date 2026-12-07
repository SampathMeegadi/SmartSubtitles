/// <reference lib="webworker" />
// Offline speech recognition: Whisper runs inside this Web Worker so the UI never freezes.
// Uses WebGPU when the browser has it, otherwise WebAssembly. Weights are cached by the browser
// (and the PWA service worker) after the first download, so later runs work without internet.
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';

env.allowLocalModels = false;

// Multilingual models only — the old app tried English-only "*.en" models first, which is useless
// for Telugu/Hindi/Tamil audio. Ordered best → most robust.
const FALLBACKS = ['onnx-community/whisper-base', 'onnx-community/whisper-tiny', 'Xenova/whisper-tiny'];

export type WorkerIn = { type: 'transcribe'; audio: Float32Array; model?: string; language?: string };
export type WorkerOut =
  | { type: 'progress'; progress: number; message: string }
  | { type: 'result'; text: string; chunks: { text: string; timestamp: [number, number | null] }[]; model: string; device: string }
  | { type: 'error'; message: string };

const post = (m: WorkerOut) => self.postMessage(m);

let cached: { model: string; pipe: AutomaticSpeechRecognitionPipeline; device: string } | null = null;

async function hasWebGPU() {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    return !!(gpu && (await gpu.requestAdapter()));
  } catch {
    return false;
  }
}

async function load(model: string) {
  if (cached?.model === model) return cached;
  const device = (await hasWebGPU()) ? 'webgpu' : 'wasm';
  // pipeline()'s overloads make TS build a union "too complex to represent"; narrow it up front.
  const makePipeline = pipeline as unknown as (task: string, model: string, opts: object) => Promise<AutomaticSpeechRecognitionPipeline>;
  const pipe = await makePipeline('automatic-speech-recognition', model, {
    device,
    dtype: device === 'webgpu' ? 'fp32' : 'q8',
    progress_callback: (p: { status: string; progress?: number; file?: string }) => {
      if (p.status === 'progress' && typeof p.progress === 'number')
        post({ type: 'progress', progress: Math.round(p.progress), message: `Downloading ${model.split('/')[1]} (${p.file})…` });
    },
  });
  cached = { model, pipe, device };
  return cached;
}

self.onmessage = async (e: MessageEvent<WorkerIn>) => {
  if (e.data.type !== 'transcribe') return;
  const chain = e.data.model ? [e.data.model, ...FALLBACKS.filter((m) => m !== e.data.model)] : FALLBACKS;
  let lastErr = 'No model could be loaded';
  for (const model of chain) {
    try {
      post({ type: 'progress', progress: 0, message: `Loading ${model.split('/')[1]}…` });
      const { pipe, device } = await load(model);
      post({ type: 'progress', progress: 100, message: `Transcribing on ${device.toUpperCase()}…` });
      const out = (await pipe(e.data.audio, {
        return_timestamps: true,
        chunk_length_s: 30,
        stride_length_s: 5,
        task: 'transcribe',
        ...(e.data.language ? { language: e.data.language } : {}),
      })) as { text: string; chunks?: { text: string; timestamp: [number, number | null] }[] };
      post({ type: 'result', text: out.text, chunks: out.chunks ?? [], model, device });
      return;
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      cached = null;
      post({ type: 'progress', progress: 0, message: `${model.split('/')[1]} failed, trying a smaller model…` });
    }
  }
  post({ type: 'error', message: /memory/i.test(lastErr) ? 'Ran out of memory — try a shorter file.' : lastErr });
};
