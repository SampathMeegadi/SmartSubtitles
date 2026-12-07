# SmartSubtitles

**Hear it. Read it. Say it.** A full-stack multilingual speech platform. Upload or record audio, video, images or PDFs in any language and get:

- a **speaker-labelled, timestamped transcript** in the native script, with each speaker's **voice gender** and each line's **emotion** (angry, sad, excited …)
- **sound events** like `[music]`, `[laughter]`, `[crying]` written into the transcript without inventing words, and sung parts shown as `♪ lyrics ♪`
- a **phonetic romanization** in plain English letters (`నువ్వు ఏం చేస్తున్నావ్` → `nuvvu em chestunnaav`)
- an optional **translation**
- real **SRT / VTT subtitles** and a **synced player** with karaoke-style captions and an inline editor
- **audio → audio**: hear any line spoken by an AI voice, or export a **time-aligned dubbed track** in another language. Male speakers get male voices, female speakers female voices, each line keeps its emotion, sound events stay silent, and you can optionally **clone the original voices** (with consent)
- links from **YouTube, Instagram, X, Vimeo, SoundCloud and 1,000+ sites** (yt-dlp); private, login-only, DRM, live and playlist links are refused with a clear message
- a fully **offline mode**: Whisper running in the browser (WebGPU/WASM), on-device romanization, auto-sync when back online

---

## Architecture

```mermaid
flowchart LR
  subgraph Browser["React 19 PWA (Vite, Tailwind v4)"]
    UI[Pages: Home · Job · History · Offline]
    W[Web Worker<br/>Whisper ONNX<br/>WebGPU / WASM]
    R[romanize.ts<br/>rule-based]
    LS[(localStorage<br/>offline results)]
  end
  subgraph API["FastAPI (Python 3.11)"]
    A[Auth: JWT + bcrypt]
    T[Transcriptions API<br/>upload · URL · import · edit · export]
    S[Speech API<br/>TTS · dub]
    SSE[SSE progress stream]
    RL[slowapi rate limits]
  end
  Q[(Redis)] --> WK[ARQ worker<br/>pipeline.py]
  T -- enqueue --> Q
  WK --> G[Gemini 3.8 Flash<br/>File API + JSON schema<br/>fallback → 3.7 → 2.5]
  S --> TTS[Gemini 3.8 Flash TTS]
  WK -.ENGINE=local.-> L[faster-whisper + pyannote]
  API --> DB[(PostgreSQL<br/>SQLAlchemy + Alembic)]
  WK --> DB
  UI -- REST / SSE --> API
  UI --> W --> R --> LS -- sync when online --> T
```

**Request lifecycle:** upload → file streamed to disk → row `queued` in Postgres → job on Redis → ARQ worker uploads the media to the Gemini File API → structured JSON (speakers, timestamps, native, roman, translation) → cleaned and validated (any native script that leaks into `roman` is re-romanized by rules) → row `done` → the browser, subscribed over **Server-Sent Events**, renders the result.

### Key design decisions

| Decision | Why |
|---|---|
| API key only on the server | The original app baked `GEMINI_API_KEY` into the JS bundle, so anyone could extract it. |
| Gemini **File API** instead of inline base64 | Supports long videos (hundreds of MB) and keeps request bodies small. |
| **Structured output** (`response_schema`) | The model must return typed JSON, so no fragile text parsing. |
| **Model fallback chain** + exponential backoff with jitter | During demand spikes the newest model returns 503s, and the job degrades gracefully instead of failing. |
| Progress in DB + **SSE** | Works regardless of which process runs the job, and the browser doesn't poll. |
| Rule-based romanizer (Python + TS, identical output) | Works offline, repairs AI output, and is benchmarked at a 3.8% CER. |
| **Speech provider chain**: Gemini TTS → Edge TTS (free, no key) → MMS-TTS in the browser → device voice | Rate limits and quotas are per provider, so a chain keeps audio working when one is busy or exhausted. All providers are normalized to 24 kHz PCM, so one dub can mix them. |
| **One Gemini call** returns transcript, speaker genders, per-line emotion and sound events | No extra models or requests; a pitch-based estimate fills in when the AI is unsure. |
| **Emotion-aware voice chain** Gemini → Indic Parler-TTS (local GPU) → OpenAI-compatible → ElevenLabs → Edge | Neutral lines go to free Edge first to save quota. Exhausted providers are skipped for an hour (circuit breaker). Lines that only got Edge's approximate emotion are re-voiced later by an hourly job. |
| **Voice cloning as a post-process** (OpenVoice V2 tone-color converter) | Works on top of any provider and any language. It needs explicit consent per transcription, and revoking consent deletes the voice samples. |
| **yt-dlp in the worker, Gemini-direct for blocked YouTube** | Long downloads don't block the API. When YouTube blocks the server with a bot check, Gemini watches the public URL itself. |
| Whisper in a **Web Worker** with WebGPU | The UI never freezes; inference is 10–20× faster on GPU-capable browsers. |
| SSRF guard on URL import | Server-side downloads refuse private/loopback addresses. |

---

## Tech stack

**Frontend:** React 19, TypeScript, Vite 7, Tailwind CSS v4, React Router 7, `@huggingface/transformers` (Whisper/ONNX Runtime Web), vite-plugin-pwa (Workbox), Vitest, Playwright
**Backend:** FastAPI, SQLAlchemy 2 (async), Alembic, PostgreSQL (SQLite for dev), ARQ + Redis, google-genai (Gemini 3.8 Flash and Flash TTS), edge-tts + miniaudio (free TTS fallback), slowapi, PyJWT, bcrypt, indic-transliteration, jiwer
**Links:** yt-dlp + ffmpeg
**Optional GPU voice stack:** PyTorch (CUDA), AI4Bharat Indic Parler-TTS, OpenVoice V2. See `backend/requirements-voice.txt`
**Optional local engine:** faster-whisper, pyannote.audio (speaker diarization)
**CI:** GitHub Actions: lint, tests on PostgreSQL, migration up/down check, romanization benchmark, typecheck, build, Playwright e2e

---

## Run it locally

Prerequisites: Python 3.11+, Node 20+, ffmpeg (`winget install Gyan.FFmpeg`). Optional: PostgreSQL and Redis (on Windows use [Memurai](https://www.memurai.com/), or the hosted Neon/Upstash free tiers).

```bash
# 1. API key — put it in the repo-root .env.local (git-ignored)
echo GEMINI_API_KEY=your-key > .env.local

# 2. Backend
cd backend
python -m venv .venv && .venv/Scripts/activate      # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env                                  # adjust DATABASE_URL / REDIS_URL if you have them
uvicorn app.main:app --reload --port 8000
# in a second terminal, with Redis running:
arq app.workers.queue.WorkerSettings
# no Redis? run the API with QUEUE_MODE=inline instead (jobs run in-process)

# 3. Frontend
cd ../frontend
npm install
npm run dev            # http://localhost:5173 (proxies /api to :8000)
```

With PostgreSQL: set `DATABASE_URL=postgresql://…`, `AUTO_CREATE_TABLES=false`, then run `alembic upgrade head`.

## Tests and evaluation

```bash
cd backend && pytest -q                         # unit + API tests (Gemini mocked)
python -m eval.evaluate --engine rule           # romanization benchmark (no API calls)
python -m eval.make_samples                     # create sample audio with TTS (then swap in real recordings)
python -m eval.evaluate --out eval/report.md    # end-to-end WER/CER through Gemini

cd frontend && npm test && npm run typecheck && npx playwright test
```

### Current results

| Benchmark | Result |
|---|---|
| Rule-based romanization CER (8 phrases, 5 languages) | **3.8%** |
| Gemini 3.8 Flash language detection (Telugu sample) | Telugu, 0.98 confidence |

> For credible resume numbers, add 30+ real recordings per language to `eval/manifest.csv` (your own voice, friends, or Common Voice / IndicVoices clips) and report WER/CER from `eval/report.md`.

## Deployment (no Docker needed)

- **Frontend:** Vercel or Netlify, with `VITE_API_URL=https://your-api.onrender.com`
- **API + worker:** Render or Railway (two services from `backend/`: `uvicorn app.main:app --host 0.0.0.0 --port $PORT` and `arq app.workers.queue.WorkerSettings`)
- **Postgres:** Neon / Supabase / Render · **Redis:** Upstash
- Set `JWT_SECRET`, `GEMINI_API_KEY`, `CORS_ORIGINS`, `AUTO_CREATE_TABLES=false`, and run `alembic upgrade head` on deploy.

## API overview

| Method | Path | |
|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login` | JWT auth |
| POST | `/api/transcriptions` | multipart upload (`translate_to` optional) |
| POST | `/api/transcriptions/from-url` | server-side download (SSRF-guarded) |
| POST | `/api/transcriptions/import` | sync an offline (browser) result |
| GET | `/api/transcriptions/{id}/events` | SSE progress |
| PATCH | `/api/transcriptions/{id}/segments` | save editor changes |
| GET | `/api/transcriptions/{id}/export?format=srt\|vtt\|txt\|json&kind=native\|roman\|dual\|translation` | |
| GET | `/api/transcriptions/{id}/segments/{n}/speech` | TTS for one line (cached) |
| GET | `/api/transcriptions/{id}/dub?kind=native\|translation` | full time-aligned dubbed WAV |

Interactive docs: http://localhost:8000/docs
