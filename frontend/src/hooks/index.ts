import { useEffect, useState } from 'react';
import { authedUrl } from '../lib/api';
import type { ProgressEvent } from '../lib/types';

export function useOnlineStatus() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

export function useTheme() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.theme = dark ? 'dark' : 'light';
  }, [dark]);
  return { dark, toggle: () => setDark((d) => !d) };
}

/** Live job progress over Server-Sent Events (the backend pushes; no polling loop in the browser). */
export function useJobEvents(id: string | undefined, active: boolean, onEnd: () => void) {
  const [event, setEvent] = useState<ProgressEvent | null>(null);
  useEffect(() => {
    if (!id || !active) return;
    const es = new EventSource(authedUrl(`/api/transcriptions/${id}/events`));
    es.addEventListener('progress', (e) => setEvent(JSON.parse((e as MessageEvent).data)));
    es.addEventListener('end', () => { es.close(); onEnd(); });
    es.onerror = () => { es.close(); setTimeout(onEnd, 2000); }; // fall back to a refetch
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, active]);
  return event;
}
