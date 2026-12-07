import { describe, expect, it } from 'vitest';
import { floatToWav, hasOfflineVoice, lineLanguage } from './localTts';

describe('localTts', () => {
  it('picks the language from hint or script', () => {
    expect(lineLanguage('నమస్కారం')).toBe('telugu');
    expect(lineLanguage('What are you doing?', 'English')).toBe('english');
    expect(lineLanguage('नमस्ते', 'Hindi (India)')).toBe('hindi');
    expect(lineLanguage('hello')).toBe('english');
  });

  it('only offers official browser voices', () => {
    expect(hasOfflineVoice('hindi')).toBe(true);
    expect(hasOfflineVoice('kannada')).toBe(true);
    expect(hasOfflineVoice('telugu')).toBe(false); // falls back to Web Speech
  });

  it('encodes a valid 16-bit WAV', async () => {
    const wav = floatToWav(new Float32Array([0, 1, -1, 0.5]), 16000);
    const bytes = new Uint8Array(await wav.arrayBuffer());
    const v = new DataView(bytes.buffer);
    expect(new TextDecoder().decode(bytes.slice(0, 4))).toBe('RIFF');
    expect(v.getUint32(24, true)).toBe(16000);
    expect(v.getUint32(40, true)).toBe(8); // 4 samples * 2 bytes
    expect(v.getInt16(46, true)).toBe(32767);
    expect(v.getInt16(48, true)).toBe(-32768);
  });
});
