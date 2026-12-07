export function ProgressBar({ value, label }: { value: number; label?: string | null }) {
  return (
    <div className="space-y-2">
      <div className="h-2.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
        <div className="h-full rounded-full bg-indigo-600 transition-all duration-500" style={{ width: `${Math.max(3, value)}%` }} />
      </div>
      {label && <p className="text-sm text-slate-500">{label}</p>}
    </div>
  );
}

export function ErrorBox({ children, onRetry }: { children: React.ReactNode; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-start justify-between gap-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200">
      <span>{children}</span>
      {onRetry && <button className="btn-ghost shrink-0" onClick={onRetry}>Retry</button>}
    </div>
  );
}

export const LANGUAGES = ['', 'English', 'Hindi', 'Telugu', 'Tamil', 'Kannada', 'Malayalam', 'Bengali', 'Marathi', 'Spanish', 'French', 'German', 'Japanese', 'Korean', 'Chinese', 'Arabic'];

export function LanguageSelect({ value, onChange, label = 'Also translate to' }: { value: string; onChange: (v: string) => void; label?: string }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="text-slate-500">{label}</span>
      <select className="input w-auto" value={value} onChange={(e) => onChange(e.target.value)}>
        {LANGUAGES.map((l) => <option key={l} value={l}>{l || 'No translation'}</option>)}
      </select>
    </label>
  );
}
