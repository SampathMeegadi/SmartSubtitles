// Cross-environment UUID v4 generator with secure fallbacks.
// Uses `crypto.randomUUID` when available, otherwise `crypto.getRandomValues` (browser)
// or Node's `crypto.randomBytes`. Falls back to a non-crypto implementation only as last resort.
export function getUuid(): string {
  try {
    const gbl: any = typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : typeof global !== 'undefined' ? global : {};

    // Prefer native randomUUID when available
    if (gbl && gbl.crypto && typeof gbl.crypto.randomUUID === 'function') {
      return gbl.crypto.randomUUID();
    }

    // Browser / WebCrypto fallback: getRandomValues
    if (gbl && gbl.crypto && typeof gbl.crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      gbl.crypto.getRandomValues(bytes);
      // Per RFC4122 v4
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = Array.from(bytes, (b: number) => b.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
    }

    // Node.js fallback: try require('crypto')
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const nodeCrypto = require && require('crypto');
      if (nodeCrypto && typeof nodeCrypto.randomBytes === 'function') {
        const buf: Buffer = nodeCrypto.randomBytes(16);
        buf[6] = (buf[6] & 0x0f) | 0x40;
        buf[8] = (buf[8] & 0x3f) | 0x80;
        const hex = buf.toString('hex');
        return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
      }
    } catch (e) {
      // ignore
    }

  } catch (e) {
    // ignore and fall through to non-crypto fallback
  }

  // Last-resort fallback (not crypto-secure)
  const rand = () => Math.floor((1 + Math.random()) * 0x10000).toString(16).substring(1);
  return `${rand()}${rand()}-${rand()}-${rand()}-${rand()}-${rand()}${rand()}${rand()}`;
}
