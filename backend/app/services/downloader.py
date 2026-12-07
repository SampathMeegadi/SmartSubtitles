"""Download media from (almost) any platform with yt-dlp.

Refused on purpose, with a clear message: private / login-only / members-only / age-gated content,
DRM-protected streams, live streams and playlists. We never use cookies or bypass protection.
"""

import asyncio
import re
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

from ..config import get_settings
from .gemini import AIUserError
from .media import ffmpeg_path

YOUTUBE_HOSTS = ("youtube.com", "youtu.be", "youtube-nocookie.com")


def is_youtube(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return any(host == h or host.endswith("." + h) for h in YOUTUBE_HOSTS)


class DownloadRefused(AIUserError):
    """The link is reachable but deliberately not supported (private, DRM, live, playlist…)."""


class DownloadBlocked(AIUserError):
    """The platform blocked our server (bot check / rate limit) — another route may still work."""


@dataclass
class Downloaded:
    path: Path
    mime: str
    title: str
    duration: float | None


# yt-dlp error text -> (exception type, user message). Order matters: first match wins.
_ERRORS: list[tuple[str, type[AIUserError], str]] = [
    (r"not a bot|confirm you.?re not|429|too many requests|rate.?limit", DownloadBlocked,
     "The platform blocked the download from this server (bot check)."),
    (r"private video|is private|private account", DownloadRefused, "This video is private."),
    (r"members.only|join this channel|subscriber|premium", DownloadRefused,
     "This content is for members/subscribers only."),
    (r"confirm your age|age.restricted|inappropriate for some users", DownloadRefused,
     "This video is age-restricted and needs a login."),
    (r"log ?in|sign ?in|login required|authentication|cookies", DownloadRefused,
     "This content needs a login, which isn't supported."),
    (r"drm", DownloadRefused, "This content is DRM-protected and can't be downloaded."),
    (r"live event|is live|live stream|premieres in", DownloadRefused,
     "Live streams and premieres aren't supported — try again after it ends."),
    (r"unsupported url", DownloadRefused, "This website isn't supported. Try a direct link to the media file."),
    (r"unavailable|removed|not available|does not exist|404", DownloadRefused,
     "This media is unavailable (removed, region-locked or wrong link)."),
]


def _friendly(err: Exception) -> AIUserError:
    text = str(err)
    for pattern, kind, message in _ERRORS:
        if re.search(pattern, text, re.IGNORECASE):
            return kind(message)
    return AIUserError(f"Could not download this link: {text[:200]}")


def _check(info: dict, max_minutes: int) -> None:
    if info.get("_type") in ("playlist", "multi_video") or info.get("entries"):
        raise DownloadRefused("Playlists aren't supported — paste the link of a single video.")
    if info.get("is_live") or info.get("live_status") in ("is_live", "is_upcoming", "post_live"):
        raise DownloadRefused("Live streams and premieres aren't supported — try again after it ends.")
    if info.get("availability") in ("private", "premium_only", "subscriber_only", "needs_auth"):
        raise DownloadRefused("This content is private or needs a login, which isn't supported.")
    if info.get("has_drm") or info.get("_has_drm"):
        raise DownloadRefused("This content is DRM-protected and can't be downloaded.")
    duration = info.get("duration")
    if duration and duration > max_minutes * 60:
        raise DownloadRefused(f"This media is {round(duration / 60)} min long; the limit is {max_minutes} min.")


def _download(url: str, dest_dir: Path) -> Downloaded:
    import yt_dlp

    s = get_settings()
    has_ff = ffmpeg_path() is not None
    opts = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "playlist_items": "1",
        "outtmpl": str(dest_dir / "%(id)s.%(ext)s"),
        "max_filesize": s.max_upload_mb * 1024 * 1024,
        "socket_timeout": 30,
        "retries": 2,
        "restrictfilenames": True,
        # video ≤720p for the synced player when ffmpeg can merge streams; otherwise one file with audio
        "format": ("bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/ba[ext=m4a]/b[height<=720]/ba/b"
                   if has_ff else "b[height<=720][ext=mp4]/ba[ext=m4a]/b/ba"),
        "merge_output_format": "mp4",
    }
    if has_ff:
        opts["ffmpeg_location"] = ffmpeg_path()
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)  # inspect first: refuse before downloading anything
            _check(info, s.max_url_minutes)
            info = ydl.extract_info(url, download=True)
            path = Path(ydl.prepare_filename(info))
    except AIUserError:
        raise
    except Exception as e:  # yt_dlp.utils.DownloadError / ExtractorError
        raise _friendly(e) from e

    if not path.exists():  # merged output may have a different extension
        matches = list(dest_dir.glob(f"{info.get('id')}.*"))
        if not matches:
            raise AIUserError("The download finished but no media file was produced.")
        path = matches[0]
    ext = path.suffix.lower()
    mime = {".mp4": "video/mp4", ".webm": "video/webm", ".m4a": "audio/mp4", ".mp3": "audio/mpeg",
            ".ogg": "audio/ogg", ".opus": "audio/ogg", ".wav": "audio/wav", ".flac": "audio/flac"}.get(ext, "video/mp4")
    if info.get("vcodec") in (None, "none") and mime.startswith("video/"):
        mime = "audio/" + mime.split("/")[1]
    return Downloaded(path=path, mime=mime, title=info.get("title") or path.stem, duration=info.get("duration"))


async def download(url: str, dest_dir: Path) -> Downloaded:
    dest_dir.mkdir(parents=True, exist_ok=True)
    return await asyncio.to_thread(_download, url, dest_dir)
