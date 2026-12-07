import type { Segment, SubtitleKind } from './types';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function timestamp(seconds: number, sep: ',' | '.'): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(ms % 1000, 3)}`;
}

export const clock = (seconds: number) => timestamp(seconds, '.').slice(3, 8); // mm:ss

export function cueText(seg: Segment, kind: SubtitleKind): string {
  if (seg.type === 'event') return seg.native || `[${seg.event ?? 'sound'}]`;
  const body = plainText(seg, kind);
  return seg.type === 'lyrics' && body ? `♪ ${body} ♪` : body;
}

function plainText(seg: Segment, kind: SubtitleKind): string {
  if (kind === 'roman') return seg.roman || seg.native;
  if (kind === 'translation') return seg.translation || seg.roman || seg.native;
  if (kind === 'dual') return [seg.native, seg.roman].filter(Boolean).join('\n');
  return seg.native;
}

const end = (s: Segment) => (s.end > s.start ? s.end : s.start + 2);

export function toSrt(segments: Segment[], kind: SubtitleKind = 'native'): string {
  return segments
    .map((s, i) => `${i + 1}\n${timestamp(s.start, ',')} --> ${timestamp(end(s), ',')}\n${cueText(s, kind)}\n`)
    .join('\n');
}

export function toVtt(segments: Segment[], kind: SubtitleKind = 'native'): string {
  const cues = segments.map(
    (s) => `${timestamp(s.start, '.')} --> ${timestamp(end(s), '.')}\n<v ${s.speaker}>${cueText(s, kind)}\n`,
  );
  return ['WEBVTT', '', ...cues].join('\n');
}

/** Index of the segment playing at time t (binary search; segments are sorted by start). */
export function activeIndex(segments: Segment[], t: number): number {
  let lo = 0, hi = segments.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].start <= t) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found >= 0 && t <= end(segments[found]) + 0.25 ? found : -1;
}

export function download(content: string | Blob, filename: string, type = 'text/plain') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: `${type};charset=utf-8` });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
