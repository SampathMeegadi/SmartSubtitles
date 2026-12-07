import { useEffect, useRef, useState } from 'react';

export default function Recorder({ onRecorded }: { onRecorded: (f: File) => void }) {
  const [state, setState] = useState<'idle' | 'recording' | 'denied'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [level, setLevel] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const cleanup = useRef<() => void>(() => {});

  useEffect(() => () => cleanup.current(), []);

  const start = async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      setState('denied');
      return;
    }
    const chunks: Blob[] = [];
    const mr = new MediaRecorder(stream);
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    mr.onstop = () => {
      const type = mr.mimeType || 'audio/webm';
      const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
      onRecorded(new File(chunks, `recording-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.${ext}`, { type }));
    };

    // live input level meter
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Uint8Array(analyser.fftSize);
    let raf = 0;
    const tick = () => {
      analyser.getByteTimeDomainData(buf);
      setLevel(Math.min(1, Math.max(...buf.map((v) => Math.abs(v - 128))) / 64));
      raf = requestAnimationFrame(tick);
    };
    tick();
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);

    cleanup.current = () => {
      cancelAnimationFrame(raf);
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      ctx.close();
    };
    mr.start();
    rec.current = mr;
    setSeconds(0);
    setState('recording');
  };

  const stop = () => {
    rec.current?.stop();
    cleanup.current();
    setState('idle');
    setLevel(0);
  };

  return (
    <div className="flex min-h-48 flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed border-slate-300 p-8 dark:border-slate-700">
      <button
        onClick={state === 'recording' ? stop : start}
        className={`flex h-20 w-20 items-center justify-center rounded-full text-3xl text-white shadow-lg transition
          ${state === 'recording' ? 'bg-red-600' : 'bg-indigo-600 hover:bg-indigo-500'}`}
        style={state === 'recording' ? { boxShadow: `0 0 0 ${4 + level * 24}px rgb(220 38 38 / 0.25)` } : undefined}
        aria-label={state === 'recording' ? 'Stop recording' : 'Start recording'}
      >
        {state === 'recording' ? '■' : '🎙️'}
      </button>
      <p className="text-sm text-slate-500">
        {state === 'recording' ? `Recording… ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} — click to stop`
          : state === 'denied' ? 'Microphone permission was denied. Allow it in your browser settings.'
          : 'Click to record from your microphone'}
      </p>
    </div>
  );
}
