"""Job queue: ARQ on Redis in production, in-process asyncio tasks for dev/tests.

Run the worker with:  arq app.workers.queue.WorkerSettings
"""

import asyncio
import logging

from arq import create_pool
from arq.connections import ArqRedis, RedisSettings

from ..config import get_settings
from ..services.pipeline import process_transcription

log = logging.getLogger(__name__)
_pool: ArqRedis | None = None
_inline_tasks: set[asyncio.Task] = set()  # hold refs so tasks aren't garbage-collected


async def enqueue_transcription(job_id: str) -> None:
    global _pool
    s = get_settings()
    if s.queue_mode == "inline":
        task = asyncio.create_task(process_transcription(job_id))
        _inline_tasks.add(task)
        task.add_done_callback(_inline_tasks.discard)
        return
    if _pool is None:
        _pool = await create_pool(RedisSettings.from_dsn(s.redis_url))
    await _pool.enqueue_job("run_transcription", job_id, _job_id=f"transcription:{job_id}")


async def close_queue() -> None:
    if _pool is not None:
        await _pool.aclose()


# ---------------- worker side ----------------
async def run_transcription(ctx, job_id: str) -> None:
    await process_transcription(job_id)


async def _startup(ctx) -> None:
    from ..db import create_all

    if get_settings().auto_create_tables:
        await create_all()
    logging.basicConfig(level=logging.INFO)


class WorkerSettings:
    functions = [run_transcription]
    on_startup = _startup
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
    max_jobs = 4
    job_timeout = 60 * 30  # long videos
    max_tries = 1  # retries already happen inside the Gemini service
