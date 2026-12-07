import { describe, expect, it } from 'vitest';
import { estimateGender } from './offlineTranscribe';

const tone = (hz: number, seconds = 2, sr = 16000) =>
  Float32Array.from({ length: seconds * sr }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / sr));

describe('estimateGender (pitch)', () => {
  it('low voice -> male, high voice -> female', () => {
    expect(estimateGender(tone(120))).toBe('male');
    expect(estimateGender(tone(220))).toBe('female');
  });
  it('ambiguous pitch or silence -> unknown', () => {
    expect(estimateGender(tone(160))).toBe('unknown');
    expect(estimateGender(new Float32Array(32000))).toBe('unknown');
  });
});
