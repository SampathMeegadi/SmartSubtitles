import { useEffect, useRef } from 'react';
import { clock } from '../lib/subtitles';
import type { Emotion, Gender, Segment, Speaker } from '../lib/types';
import SpeakButton from './SpeakButton';

const SPEAKER_COLORS = ['text-indigo-600 dark:text-indigo-400', 'text-emerald-600 dark:text-emerald-400', 'text-amber-600 dark:text-amber-400', 'text-pink-600 dark:text-pink-400', 'text-sky-600 dark:text-sky-400'];

export const EMOTIONS: Record<Emotion, { icon: string; cls: string }> = {
  neutral: { icon: '😐', cls: '' },
  happy: { icon: '😊', cls: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-200' },
  sad: { icon: '😢', cls: 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200' },
  angry: { icon: '😠', cls: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200' },
  excited: { icon: '🤩', cls: 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200' },
  fearful: { icon: '😨', cls: 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200' },
  surprised: { icon: '😲', cls: 'bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-200' },
  calm: { icon: '😌', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200' },
  loving: { icon: '🥰', cls: 'bg-pink-100 text-pink-800 dark:bg-pink-900/40 dark:text-pink-200' },
  disgusted: { icon: '🤢', cls: 'bg-lime-100 text-lime-800 dark:bg-lime-900/40 dark:text-lime-200' },
};
const EVENT_ICONS: Record<string, string> = {
  music: '🎵', laughter: '😂', crying: '😭', applause: '👏', cheering: '🙌', silence: '🤫', noise: '🔊',
  sigh: '😮‍💨', cough: '🤧', screaming: '😱', breathing: '💨', footsteps: '👣', door: '🚪', phone: '📱',
};
const GENDER_ICON: Record<Gender, string> = { male: '♂', female: '♀', unknown: '?' };

interface Props {
  segments: Segment[];
  speakers?: Speaker[];
  active: number;
  editing: boolean;
  timed: boolean;
  onSeek: (t: number) => void;
  onChange: (i: number, patch: Partial<Segment>) => void;
  onSpeakerChange?: (label: string, gender: Gender) => void;
  speech?: (seg: Segment, kind: 'native' | 'translation') => () => Promise<Blob>;
  idPrefix: string;
  /** voice language hints, e.g. detected language and translation target */
  languages?: { native?: string | null; translation?: string | null };
  /** cache-busting voice choice, so switching to cloned voices re-fetches audio */
  voiceKey?: string;
}

export default function SegmentList({ segments, speakers = [], active, editing, timed, onSeek, onChange, onSpeakerChange, speech, idPrefix, languages, voiceKey = '' }: Props) {
  const labels = [...new Set(segments.map((s) => s.speaker))];
  const genderOf = (label: string): Gender => speakers.find((sp) => sp.label === label)?.gender ?? 'unknown';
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
    <div className="space-y-3">
      {editing && onSpeakerChange && speakers.length > 0 && (
        <div className="flex flex-wrap gap-2 rounded-xl bg-slate-100 p-2 text-xs dark:bg-slate-800/60">
          <span className="self-center text-slate-500">Voice gender:</span>
          {speakers.map((sp) => (
            <label key={sp.label} className="flex items-center gap-1">
              {sp.label}
              <select className="input w-auto py-0.5 text-xs" value={sp.gender} aria-label={`${sp.label} gender`}
                onChange={(e) => onSpeakerChange(sp.label, e.target.value as Gender)}>
                <option value="male">♂ male</option><option value="female">♀ female</option><option value="unknown">? unknown</option>
              </select>
            </label>
          ))}
        </div>
      )}
      <ol className="max-h-[32rem] space-y-1 overflow-y-auto pr-1">
        {segments.map((s, i) => {
          const isEvent = s.type === 'event';
          const isLyrics = s.type === 'lyrics';
          const emo = EMOTIONS[s.emotion ?? 'neutral'] ?? EMOTIONS.neutral;
          const rowCls = i === active ? 'border-indigo-400 bg-indigo-50 dark:border-indigo-600 dark:bg-indigo-950/40' : 'border-transparent hover:bg-slate-100 dark:hover:bg-slate-800/60';

          if (isEvent) {
            return (
              <li key={s.id} ref={i === active ? activeRow : undefined}
                className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-sm italic text-slate-500 ${rowCls}`}>
                <span>{EVENT_ICONS[s.event ?? ''] ?? '🔈'}</span>
                <span>{s.native}</span>
                {timed && <button className="ml-auto font-mono text-xs not-italic text-slate-400 hover:text-indigo-600" onClick={() => onSeek(s.start)}>{clock(s.start)}</button>}
              </li>
            );
          }

          return (
            <li key={s.id} ref={i === active ? activeRow : undefined} className={`group rounded-xl border p-3 transition ${rowCls}`}>
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                {editing ? (
                  <input className="input w-32 py-1 text-xs" value={s.speaker} onChange={(e) => onChange(i, { speaker: e.target.value })} aria-label="speaker" />
                ) : (
                  <span className={`font-semibold ${SPEAKER_COLORS[labels.indexOf(s.speaker) % SPEAKER_COLORS.length]}`}>
                    {s.speaker} {speakers.length > 0 && <span title={`voice: ${genderOf(s.speaker)}`}>{GENDER_ICON[genderOf(s.speaker)]}</span>}
                  </span>
                )}
                {timed && (
                  <button className="font-mono text-slate-400 hover:text-indigo-600" onClick={() => onSeek(s.start)} title="Jump to this line">
                    {clock(s.start)}
                  </button>
                )}
                {s.emotion && s.emotion !== 'neutral' && (
                  <span className={`rounded-full px-2 py-0.5 ${emo.cls}`} title="detected emotion">{emo.icon} {s.emotion}</span>
                )}
                {isLyrics && <span className="rounded-full bg-violet-100 px-2 py-0.5 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200">♪ sung</span>}
                {!isLyrics && (
                  <span className="ml-auto flex opacity-60 group-hover:opacity-100">
                    <SpeakButton cacheKey={`${idPrefix}-${s.id}-n-${voiceKey}-${s.native}`} fetchAudio={speech?.(s, 'native')} text={s.native} langHint={languages?.native} gender={genderOf(s.speaker)} title="Hear pronunciation" />
                    {s.translation && (
                      <SpeakButton cacheKey={`${idPrefix}-${s.id}-t-${voiceKey}-${s.translation}`} fetchAudio={speech?.(s, 'translation')} text={s.translation} langHint={languages?.translation} gender={genderOf(s.speaker)} title="Hear translation" />
                    )}
                  </span>
                )}
              </div>
              <div className={`space-y-1 ${isLyrics ? 'border-l-2 border-violet-300 pl-3' : ''}`}>
                {field(i, 'native', 'text-lg leading-snug')}
                {field(i, 'roman', 'font-medium text-indigo-700 dark:text-indigo-300')}
                {field(i, 'translation', 'text-sm italic text-slate-500')}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
