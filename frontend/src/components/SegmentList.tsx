import { useEffect, useRef } from 'react';
import { clock } from '../lib/subtitles';
import type { Segment } from '../lib/types';
import SpeakButton from './SpeakButton';

const SPEAKER_COLORS = ['text-indigo-600 dark:text-indigo-400', 'text-emerald-600 dark:text-emerald-400', 'text-amber-600 dark:text-amber-400', 'text-pink-600 dark:text-pink-400', 'text-sky-600 dark:text-sky-400'];

interface Props {
  segments: Segment[];
  active: number;
  editing: boolean;
  timed: boolean;
  onSeek: (t: number) => void;
  onChange: (i: number, patch: Partial<Segment>) => void;
  speech?: (seg: Segment, kind: 'native' | 'translation') => () => Promise<Blob>;
  idPrefix: string;
  /** voice language hints, e.g. detected language and translation target */
  languages?: { native?: string | null; translation?: string | null };
}

export default function SegmentList({ segments, active, editing, timed, onSeek, onChange, speech, idPrefix, languages }: Props) {
  const speakers = [...new Set(segments.map((s) => s.speaker))];
  const activeRow = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (!editing) activeRow.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [active, editing]);

  const field = (i: number, key: 'native' | 'roman' | 'translation', cls: string) =>
    editing ? (
      <textarea className={`input min-h-0 resize-y ${cls}`} rows={1} value={segments[i][key] ?? ''}
        onChange={(e) => onChange(i, { [key]: e.target.value })} aria-label={key} />
    ) : (segments[i][key] ? <p className={cls}>{segments[i][key]}</p> : null);

  return (
    <ol className="max-h-[32rem] space-y-1 overflow-y-auto pr-1">
      {segments.map((s, i) => (
        <li key={s.id} ref={i === active ? activeRow : undefined}
          className={`group rounded-xl border p-3 transition ${i === active ? 'border-indigo-400 bg-indigo-50 dark:border-indigo-600 dark:bg-indigo-950/40' : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60'}`}>
          <div className="mb-1 flex items-center gap-2 text-xs">
            {editing ? (
              <input className="input w-32 py-1 text-xs" value={s.speaker} onChange={(e) => onChange(i, { speaker: e.target.value })} aria-label="speaker" />
            ) : (
              <span className={`font-semibold ${SPEAKER_COLORS[speakers.indexOf(s.speaker) % SPEAKER_COLORS.length]}`}>{s.speaker}</span>
            )}
            {timed && (
              <button className="font-mono text-slate-400 hover:text-indigo-600" onClick={() => onSeek(s.start)} title="Jump to this line">
                {clock(s.start)}
              </button>
            )}
            <span className="ml-auto flex opacity-60 group-hover:opacity-100">
              <SpeakButton cacheKey={`${idPrefix}-${s.id}-n-${s.native}`} fetchAudio={speech?.(s, 'native')} text={s.native} langHint={languages?.native} title="Hear pronunciation" />
              {s.translation && (
                <SpeakButton cacheKey={`${idPrefix}-${s.id}-t-${s.translation}`} fetchAudio={speech?.(s, 'translation')} text={s.translation} langHint={languages?.translation} title="Hear translation" />
              )}
            </span>
          </div>
          <div className="space-y-1">
            {field(i, 'native', 'text-lg leading-snug')}
            {field(i, 'roman', 'font-medium text-indigo-700 dark:text-indigo-300')}
            {field(i, 'translation', 'text-sm italic text-slate-500')}
          </div>
        </li>
      ))}
    </ol>
  );
}
