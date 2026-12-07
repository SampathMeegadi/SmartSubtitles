import { describe, expect, it } from 'vitest';
import { activeIndex, toSrt, toVtt, timestamp } from './subtitles';
import type { Segment } from './types';

const segs: Segment[] = [
  { id: 0, speaker: 'Speaker 1', start: 0, end: 2.5, native: 'తెలుగు', roman: 'telugu' },
  { id: 1, speaker: 'Speaker 2', start: 3661.25, end: 3661.25, native: 'హలో', roman: 'halo' },
];

describe('subtitles', () => {
  it('formats timestamps', () => {
    expect(timestamp(3661.25, ',')).toBe('01:01:01,250');
  });
  it('builds SRT with a minimum cue length', () => {
    const srt = toSrt(segs, 'roman');
    expect(srt).toContain('1\n00:00:00,000 --> 00:00:02,500\ntelugu');
    expect(srt).toContain('01:01:01,250 --> 01:01:03,250\nhalo');
  });
  it('builds VTT with voice tags', () => {
    expect(toVtt(segs, 'dual')).toMatch(/^WEBVTT\n\n00:00:00.000 --> 00:00:02.500\n<v Speaker 1>తెలుగు\ntelugu/);
  });
  it('marks sound events and sung lyrics', () => {
    const extra: Segment[] = [
      { id: 2, speaker: 'Speaker 1', start: 5, end: 7, native: '[laughter]', roman: '[laughter]', type: 'event', event: 'laughter' },
      { id: 3, speaker: 'Speaker 1', start: 8, end: 9, native: 'పాట', roman: 'paata', type: 'lyrics' },
    ];
    const srt = toSrt(extra, 'translation');
    expect(srt).toContain('[laughter]');
    expect(srt).toContain('♪ paata ♪');
  });
  it('finds the active cue', () => {
    expect(activeIndex(segs, 1)).toBe(0);
    expect(activeIndex(segs, 3.0)).toBe(-1); // gap between cues
    expect(activeIndex(segs, 3662)).toBe(1);
  });
});
