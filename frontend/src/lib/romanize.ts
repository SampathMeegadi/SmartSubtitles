/**
 * Dependency-free romanization for Indic scripts, used in offline mode (mirrors backend
 * app/services/transliteration.py). Output is casual "chat-style" a–z, e.g. "nuvvu em chestunnaav".
 *
 * Trick: the 9 major Brahmic Unicode blocks share one ISCII-derived layout, so
 * (codepoint − blockStart) means the same letter in every script. One table covers them all.
 */

const BLOCKS: [number, string][] = [
  [0x0900, 'Hindi'], [0x0980, 'Bengali'], [0x0a00, 'Punjabi'], [0x0a80, 'Gujarati'], [0x0b00, 'Odia'],
  [0x0b80, 'Tamil'], [0x0c00, 'Telugu'], [0x0c80, 'Kannada'], [0x0d00, 'Malayalam'],
];

// consonants by offset 0x15..0x39
const CONS = 'k kh g gh n ch chh j jh n t th d dh n t th d dh n n p ph b bh m y r r l l zh v sh sh s h'.split(' ');
const NUKTA_CONS: Record<number, string> = { 0x58: 'q', 0x59: 'kh', 0x5a: 'g', 0x5b: 'z', 0x5c: 'r', 0x5d: 'rh', 0x5e: 'f', 0x5f: 'y' };
// independent vowels by offset 0x05..0x14, and dependent signs (matras) by offset 0x3e..0x4c
const VOWELS: Record<number, string> = {
  0x05: 'a', 0x06: 'aa', 0x07: 'i', 0x08: 'ee', 0x09: 'u', 0x0a: 'oo', 0x0b: 'ri', 0x0c: 'li',
  0x0d: 'e', 0x0e: 'e', 0x0f: 'e', 0x10: 'ai', 0x11: 'o', 0x12: 'o', 0x13: 'o', 0x14: 'au',
};
const MATRAS: Record<number, string> = {
  0x3e: 'aa', 0x3f: 'i', 0x40: 'ee', 0x41: 'u', 0x42: 'oo', 0x43: 'ri', 0x44: 'ri',
  0x45: 'e', 0x46: 'e', 0x47: 'e', 0x48: 'ai', 0x49: 'o', 0x4a: 'o', 0x4b: 'o', 0x4c: 'au', 0x57: 'au',
};
const VIRAMA = 0x4d, NUKTA = 0x3c, ANUSVARA = 0x02, CANDRABINDU = 0x01, VISARGA = 0x03;
const SHORT: Record<string, string> = { aa: 'a', ee: 'i', oo: 'u' };

function blockOf(cp: number): [number, string] | null {
  for (const b of BLOCKS) if (cp >= b[0] && cp < b[0] + 0x80) return b;
  return null;
}

export function detectLanguage(text: string): string | null {
  const counts = new Map<string, number>();
  for (const ch of text) {
    const b = blockOf(ch.codePointAt(0)!);
    if (b) counts.set(b[1], (counts.get(b[1]) ?? 0) + 1);
  }
  let best: string | null = null, n = 0;
  counts.forEach((c, k) => { if (c > n) { best = k; n = c; } });
  return best;
}

const isLetterOffset = (o: number) => (o >= 0x05 && o <= 0x39) || (o >= 0x58 && o <= 0x5f);

function romanizeBrahmic(text: string, hindi: boolean): string {
  const cps = Array.from(text, (c) => c.codePointAt(0)!);
  const off = (i: number) => { const b = i < cps.length ? blockOf(cps[i]) : null; return b ? cps[i] - b[0] : -1; };
  const atWordEnd = (i: number) => off(i) < 0 || !(off(i) >= 0x01 && off(i) <= 0x5f);
  let out = '';
  let wordLen = 0;
  for (let i = 0; i < cps.length; i++) {
    const o = off(i);
    if (o < 0) { out += String.fromCodePoint(cps[i]); wordLen = 0; continue; }
    if (o >= 0x66 && o <= 0x6f) { out += String(o - 0x66); continue; } // native digits
    const vowel = (v: string) => (hindi ? SHORT[v] ?? v : v);

    if ((o >= 0x15 && o <= 0x39) || NUKTA_CONS[o]) {
      let c = NUKTA_CONS[o] ?? CONS[o - 0x15];
      let j = i + 1;
      if (off(j) === NUKTA) { c = { j: 'z', ph: 'f', d: 'r', dh: 'rh', k: 'q', g: 'g', kh: 'kh' }[c] ?? c; j++; }
      wordLen++;
      const next = off(j);
      if (MATRAS[next]) { out += c + vowel(MATRAS[next]); i = j; }
      else if (next === VIRAMA) { out += c; i = j; }
      // Hindi drops the inherent final "a" (कर = kar); other languages keep it (Telugu "nenu")
      else if (hindi && wordLen > 1 && atWordEnd(j)) { out += c; i = j - 1; }
      else { out += c + 'a'; i = j - 1; }
      continue;
    }
    if (VOWELS[o]) { out += vowel(VOWELS[o]); wordLen++; continue; }
    if (o === ANUSVARA || o === CANDRABINDU) {
      // nasal takes the place of articulation of what follows: "intiki", "sambandh"; word-final: hi "main", te "em"
      const nextC = isLetterOffset(off(i + 1)) ? CONS[off(i + 1) - 0x15] ?? '' : '';
      out += /^[pbm]/.test(nextC) ? 'm' : atWordEnd(i + 1) ? (hindi ? 'n' : 'm') : 'n';
      continue;
    }
    if (o === VISARGA) { out += 'h'; continue; }
    if (o === 0x64 || o === 0x65) { out += '.'; continue; } // danda
  }
  return out;
}

// ---- Tamil: stops are voiced between vowels / after nasals, unvoiced when doubled or word-initial
const TA_V: Record<string, string> = { அ: 'a', ஆ: 'aa', இ: 'i', ஈ: 'ee', உ: 'u', ஊ: 'oo', எ: 'e', ஏ: 'ae', ஐ: 'ai', ஒ: 'o', ஓ: 'o', ஔ: 'au' };
const TA_S: Record<string, string> = { 'ா': 'aa', 'ி': 'i', 'ீ': 'ee', 'ு': 'u', 'ூ': 'oo', 'ெ': 'e', 'ே': 'ae', 'ை': 'ai', 'ொ': 'o', 'ோ': 'o', 'ௌ': 'au' };
const TA_C: Record<string, string> = {
  க: 'k', ங: 'ng', ச: 'ch', ஞ: 'nj', ட: 't', ண: 'n', த: 'th', ந: 'n', ப: 'p', ம: 'm', ய: 'y', ர: 'r',
  ல: 'l', வ: 'v', ழ: 'zh', ள: 'l', ற: 'r', ன: 'n', ஜ: 'j', ஷ: 'sh', ஸ: 's', ஹ: 'h',
};
const TA_VOICED: Record<string, string> = { k: 'g', t: 'd', th: 'dh', p: 'b', ch: 's' };
const PULLI = '்';

function romanizeTamil(text: string): string {
  const ch = Array.from(text);
  const out: string[] = [];
  let prev: 'space' | 'vowel' | 'nasal' | 'stop' = 'space';
  for (let i = 0; i < ch.length; i++) {
    const c = ch[i];
    if (TA_V[c]) { out.push(TA_V[c]); prev = 'vowel'; continue; }
    if (c === 'ஃ') { out.push('h'); continue; }
    if (!TA_C[c]) { out.push(c); if (!/\p{L}|\p{M}/u.test(c)) prev = 'space'; continue; }
    let cons = TA_C[c];
    const nxt = ch[i + 1] ?? '';
    const doubled = prev === 'stop' && out[out.length - 1] === cons;
    if (TA_VOICED[cons] && !doubled && (prev === 'vowel' || prev === 'nasal') && nxt !== PULLI) cons = TA_VOICED[cons];
    if (nxt === PULLI) { out.push(cons); prev = ['ng', 'n', 'nj', 'm'].includes(cons) ? 'nasal' : 'stop'; i++; continue; }
    if (TA_S[nxt]) { out.push(cons + TA_S[nxt]); i++; } else out.push(cons + 'a');
    prev = 'vowel';
  }
  return out.join('').replace(/ngg/g, 'ng');
}

export function romanize(text: string): string {
  if (!text.trim()) return '';
  const lang = detectLanguage(text);
  let out: string;
  if (!lang) out = text.normalize('NFKD').replace(/\p{M}/gu, '');
  else if (lang === 'Tamil') out = romanizeTamil(text);
  else out = romanizeBrahmic(text, lang === 'Hindi');
  return out.toLowerCase().replace(/\s+/g, ' ').trim();
}
