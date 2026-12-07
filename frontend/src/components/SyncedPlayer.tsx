import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { cueText, toVtt } from '../lib/subtitles';
import type { Segment, SubtitleKind } from '../lib/types';

export interface PlayerHandle {
  seek: (t: number) => void;
}

interface Props {
  src: string;
  mime: string;
  segments: Segment[];
  kind: SubtitleKind;
  active: number;
  onTime: (t: number) => void;
}

/** Audio/video player whose subtitle track is generated live from the (editable) segments. */
const SyncedPlayer = forwardRef<PlayerHandle, Props>(function SyncedPlayer({ src, mime, segments, kind, active, onTime }, ref) {
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useImperativeHandle(ref, () => ({
    seek: (t) => { if (media.current) { media.current.currentTime = t; media.current.play().catch(() => {}); } },
  }));

  // Rebuild the WebVTT track as a Blob URL whenever text or subtitle language changes,
  // so edits show up in the video immediately.
  const trackUrl = useMemo(() => URL.createObjectURL(new Blob([toVtt(segments, kind)], { type: 'text/vtt' })), [segments, kind]);
  useEffect(() => () => URL.revokeObjectURL(trackUrl), [trackUrl]);

  const isVideo = mime.startsWith('video/');
  const isImage = mime.startsWith('image/');
  const common = {
    ref: media,
    src,
    controls: true,
    preload: 'metadata' as const,
    onTimeUpdate: (e: React.SyntheticEvent<HTMLMediaElement>) => onTime(e.currentTarget.currentTime),
  };

  if (isImage) return <img src={src} alt="source" className="max-h-96 w-full rounded-xl object-contain" />;
  if (mime === 'application/pdf') return <iframe src={src} title="source document" className="h-96 w-full rounded-xl" />;

  return (
    <div className="space-y-3">
      {isVideo ? (
        <video {...common} crossOrigin="anonymous" className="aspect-video w-full rounded-xl bg-black">
          <track key={trackUrl} kind="subtitles" src={trackUrl} default label={kind} />
        </video>
      ) : (
        <>
          <audio {...common} className="w-full" />
          {/* audio has no picture to overlay captions on, so show a big "karaoke" caption instead */}
          <div className="flex min-h-28 flex-col items-center justify-center rounded-xl bg-slate-900 px-6 py-4 text-center text-white">
            {active >= 0 ? (
              <>
                <p className="text-xs uppercase tracking-wider text-indigo-300">{segments[active].speaker}</p>
                <p className="whitespace-pre-line text-xl font-semibold">{cueText(segments[active], kind)}</p>
              </>
            ) : <p className="text-slate-400">▶ Press play — captions appear here</p>}
          </div>
        </>
      )}
    </div>
  );
});

export default SyncedPlayer;
