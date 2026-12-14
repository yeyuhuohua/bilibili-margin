import { readVideoPosition, type VideoPosition } from './video-modal';

export const LISTENING_LIBRARY_KEY = 'margin:listening-library';

export interface SavedPlaylist {
  id: string;
  name: string;
  createdAt: number;
  items: VideoPosition[];
}

export interface RecentTrack {
  playedAt: number;
  item: VideoPosition;
}

export interface ListeningLibrary {
  v: 1;
  queue: VideoPosition[];
  playlists: SavedPlaylist[];
  recent: RecentTrack[];
  resume: Record<string, VideoPosition>;
}

export const emptyListeningLibrary = (): ListeningLibrary => ({ v: 1, queue: [], playlists: [], recent: [], resume: {} });
export const resumeKey = (item: VideoPosition) => `${item.bvid}:${item.p}`;

function videoList(raw: unknown, cap = 200): VideoPosition[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>(), out: VideoPosition[] = [];
  for (const value of raw) {
    const item = readVideoPosition(value);
    if (!item || seen.has(item.bvid)) continue;
    seen.add(item.bvid); out.push(item);
    if (out.length >= cap) break;
  }
  return out;
}

export function sanitizeListeningLibrary(raw: unknown): ListeningLibrary {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return emptyListeningLibrary();
  const value = raw as Record<string, unknown>, out = emptyListeningLibrary();
  out.queue = videoList(value.queue);
  if (Array.isArray(value.playlists)) {
    const ids = new Set<string>();
    for (const rawList of value.playlists) {
      if (!rawList || typeof rawList !== 'object') continue;
      const item = rawList as Record<string, unknown>;
      if (typeof item.id !== 'string' || !/^[\w-]{1,64}$/.test(item.id) || ids.has(item.id) || typeof item.name !== 'string' || !item.name.trim()) continue;
      ids.add(item.id);
      out.playlists.push({ id: item.id, name: item.name.trim().slice(0, 40), createdAt: typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : 0, items: videoList(item.items) });
      if (out.playlists.length >= 50) break;
    }
  }
  if (Array.isArray(value.recent)) {
    const seen = new Set<string>();
    for (const rawTrack of value.recent) {
      if (!rawTrack || typeof rawTrack !== 'object') continue;
      const entry = rawTrack as Record<string, unknown>, item = readVideoPosition(entry.item);
      if (!item || typeof entry.playedAt !== 'number' || !Number.isFinite(entry.playedAt) || entry.playedAt <= 0 || seen.has(resumeKey(item))) continue;
      seen.add(resumeKey(item)); out.recent.push({ playedAt: Math.floor(entry.playedAt), item });
      if (out.recent.length >= 50) break;
    }
    out.recent.sort((a, b) => b.playedAt - a.playedAt);
  }
  if (value.resume && typeof value.resume === 'object' && !Array.isArray(value.resume)) {
    for (const [key, rawItem] of Object.entries(value.resume).slice(-100)) {
      const item = readVideoPosition(rawItem);
      if (item && key === resumeKey(item)) out.resume[key] = item;
    }
  }
  return out;
}
