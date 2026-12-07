import { describe, expect, it } from 'vitest';
import { detectLanguage, romanize } from './romanize';

// Same expectations as the backend's Python romanizer, so offline and online output agree.
describe('romanize', () => {
  it.each([
    ['तुम क्या कर रहे हो', 'tum kya kar rahe ho'],
    ['मैं घर जा रहा हूँ', 'main ghar ja raha hun'],
    ['सड़क', 'sarak'],
    ['నువ్వు ఏం చేస్తున్నావ్', 'nuvvu em chestunnaav'],
    ['నేను ఇంటికి వెళ్తున్నాను', 'nenu intiki veltunnaanu'],
    ['எப்படி இருக்கீங்க', 'eppadi irukkeenga'],
    ['நான் வீட்டுக்கு போறேன்', 'naan veettukku poraen'],
    ['ನಮಸ್ಕಾರ', 'namaskaara'],
    ['നന്ദി', 'nandi'],
  ])('%s -> %s', (input, expected) => {
    expect(romanize(input)).toBe(expected);
  });

  it('only outputs ASCII', () => {
    expect(romanize('শুভ সকাল')).toMatch(/^[\x00-\x7f]+$/);
  });

  it('detects language from script', () => {
    expect(detectLanguage('నమస్కారం')).toBe('Telugu');
    expect(detectLanguage('hello')).toBeNull();
  });
});
