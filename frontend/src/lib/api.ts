import type { Segment, Speaker, Transcription, TranscriptionSummary } from './types';

export type VoiceMode = 'gender' | 'clone';
export interface Health {
  status: string; model: string; tts_model: string; engine: string;
  features: { url_downloads: boolean; ffmpeg: boolean; voice_cloning: boolean; tts_providers: string[] };
}

const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '';
const TOKEN_KEY = 'ss_token';

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = tokenStore.get();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !(init.body instanceof URLSearchParams))
    headers.set('Content-Type', 'application/json');

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, 'Cannot reach the SmartSubtitles server. Use offline mode or try again.');
  }
  if (res.status === 401 && token) {
    tokenStore.clear();
    window.dispatchEvent(new Event('ss:logout'));
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (typeof body.detail === 'string') msg = body.detail;
      // FastAPI 422: [{loc: ['body','email'], msg: 'value is not a valid email address: …'}]
      else if (Array.isArray(body.detail))
        msg = body.detail.map((d: { loc?: string[]; msg: string }) => `${d.loc?.at(-1) ?? 'input'}: ${d.msg.split(':')[0]}`).join('; ');
      else if (body.error) msg = body.error;
    } catch { /* non-JSON error */ }
    throw new ApiError(res.status, msg);
  }
  if (res.status === 204) return undefined as T;
  const type = res.headers.get('content-type') ?? '';
  return (type.includes('json') ? res.json() : res.blob()) as Promise<T>;
}

/** URL usable in <video src>, <a href>, EventSource — those can't send an Authorization header. */
export const authedUrl = (path: string, params: Record<string, string> = {}) => {
  const q = new URLSearchParams({ ...params, token: tokenStore.get() ?? '' });
  return `${BASE}${path}?${q}`;
};

export const api = {
  register: (email: string, password: string) =>
    request<{ access_token: string }>('/api/auth/register', { method: 'POST', body: JSON.stringify({ email, password }) }),
  login: (email: string, password: string) =>
    request<{ access_token: string }>('/api/auth/login', {
      method: 'POST',
      body: new URLSearchParams({ username: email, password }),
    }),
  me: () => request<{ id: string; email: string }>('/api/auth/me'),
  health: () => request<Health>('/api/health'),

  upload: (file: File, translateTo: string, source: 'upload' | 'record') => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('source', source);
    if (translateTo) fd.append('translate_to', translateTo);
    return request<Transcription>('/api/transcriptions', { method: 'POST', body: fd });
  },
  fromUrl: (url: string, translateTo: string) =>
    request<Transcription>('/api/transcriptions/from-url', {
      method: 'POST',
      body: JSON.stringify({ url, translate_to: translateTo || null }),
    }),
  importOffline: (body: { file_name: string; detected_language: string | null; segments: Segment[] }) =>
    request<Transcription>('/api/transcriptions/import', { method: 'POST', body: JSON.stringify(body) }),

  list: () => request<TranscriptionSummary[]>('/api/transcriptions'),
  get: (id: string) => request<Transcription>(`/api/transcriptions/${id}`),
  saveSegments: (id: string, segments: Segment[], speakers?: Speaker[]) =>
    request<Transcription>(`/api/transcriptions/${id}/segments`, { method: 'PATCH', body: JSON.stringify({ segments, speakers }) }),
  setCloneConsent: (id: string) =>
    request<{ clone_consent: boolean }>(`/api/transcriptions/${id}/clone-consent`, { method: 'POST', body: JSON.stringify({ confirm: true }) }),
  revokeCloneConsent: (id: string) => request<void>(`/api/transcriptions/${id}/clone-consent`, { method: 'DELETE' }),
  upgradeSpeech: (id: string) => request<{ upgraded: number; remaining: number }>(`/api/transcriptions/${id}/speech/upgrade`, { method: 'POST' }),
  retry: (id: string) => request<Transcription>(`/api/transcriptions/${id}/retry`, { method: 'POST' }),
  remove: (id: string) => request<void>(`/api/transcriptions/${id}`, { method: 'DELETE' }),

  segmentSpeech: (id: string, segId: number, kind: 'native' | 'translation', mode: VoiceMode = 'gender') =>
    request<Blob>(`/api/transcriptions/${id}/segments/${segId}/speech?kind=${kind}&voice_mode=${mode}`),
  /** Full dubbed WAV + which TTS provider(s) produced it (gemini / edge). */
  dub: async (id: string, kind: 'native' | 'translation', mode: VoiceMode = 'gender') => {
    const res = await fetch(authedUrl(`/api/transcriptions/${id}/dub`, { kind, voice_mode: mode }));
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new ApiError(res.status, typeof body.detail === 'string' ? body.detail : `Dub failed (${res.status})`);
    }
    return {
      blob: await res.blob(),
      provider: res.headers.get('X-TTS-Provider') ?? 'unknown',
      degraded: Number(res.headers.get('X-Degraded-Lines') ?? 0),
      cloned: Number(res.headers.get('X-Cloned-Lines') ?? 0),
    };
  },
  tts: (text: string, style?: string) =>
    request<Blob>('/api/tts', { method: 'POST', body: JSON.stringify({ text, style }) }),
};
