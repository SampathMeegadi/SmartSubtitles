import { useRef, useState } from 'react';

export const ACCEPT = 'audio/*,video/*,image/*,application/pdf';
const ok = (f: File) => /^(audio|video|image)\//.test(f.type) || f.type === 'application/pdf';

export default function FileDrop({ onFile, accept = ACCEPT, hint }: { onFile: (f: File) => void; accept?: string; hint?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [bad, setBad] = useState(false);

  const take = (f?: File) => {
    if (!f) return;
    if (!ok(f)) { setBad(true); return; }
    setBad(false);
    onFile(f);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files[0]); }}
      className={`flex min-h-48 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition
        ${over ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40' : 'border-slate-300 hover:border-indigo-400 dark:border-slate-700'}`}
    >
      <div className="text-4xl">📁</div>
      <p className="mt-3 font-semibold">Drop a file here or click to browse</p>
      <p className="mt-1 text-sm text-slate-500">{hint ?? 'Audio, video, image or PDF — any language'}</p>
      {bad && <p className="mt-2 text-sm text-red-600">That file type isn't supported.</p>}
      <input ref={input} type="file" accept={accept} hidden onChange={(e) => take(e.target.files?.[0])} />
    </div>
  );
}
