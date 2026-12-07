import { api } from './api';
import type { Gender, Segment } from './types';

/** Results produced offline (browser Whisper), kept locally until they can be synced to the account. */
export interface OfflineResult {
  localId: string;
  file_name: string;
  detected_language: string | null;
  segments: Segment[];
  gender?: Gender;
  created_at: string;
  synced: boolean;
}

const KEY = 'ss_offline_results';

export const offlineStore = {
  all(): OfflineResult[] {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? '[]');
    } catch {
      return [];
    }
  },
  save(list: OfflineResult[]) {
    localStorage.setItem(KEY, JSON.stringify(list));
    window.dispatchEvent(new Event('ss:offline-changed'));
  },
  add(r: Omit<OfflineResult, 'localId' | 'created_at' | 'synced'>): OfflineResult {
    const item = { ...r, localId: crypto.randomUUID(), created_at: new Date().toISOString(), synced: false };
    this.save([item, ...this.all()]);
    return item;
  },
  remove(localId: string) {
    this.save(this.all().filter((r) => r.localId !== localId));
  },
  /** Push unsynced results to the server; returns how many were synced. */
  async sync(): Promise<number> {
    let n = 0;
    for (const r of this.all().filter((x) => !x.synced)) {
      await api.importOffline({ file_name: r.file_name, detected_language: r.detected_language, segments: r.segments });
      this.save(this.all().map((x) => (x.localId === r.localId ? { ...x, synced: true } : x)));
      n++;
    }
    return n;
  },
};
