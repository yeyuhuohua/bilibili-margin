export const BOOKMARKS_KEY = 'margin:video-bookmarks';
export interface VideoBookmark {
  video: string; page: number; second: number; title: string; note: string; updated: number;
}

export function cleanBookmarks(raw: unknown): VideoBookmark[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Map<string, VideoBookmark>();
  for (const item of raw) {
    if (!item || typeof item.video !== 'string' || !/^(BV[a-zA-Z0-9]{10}|av\d+|ep\d+)$/.test(item.video) ||
      !Number.isSafeInteger(item.page) || item.page < 1 || !Number.isSafeInteger(item.second) || item.second < 0 ||
      typeof item.title !== 'string' || typeof item.note !== 'string' || !Number.isSafeInteger(item.updated)) continue;
    const { video, page, second, title, note, updated } = item;
    const key = [video, page, second].join(':');
    if ((unique.get(key)?.updated ?? -1) <= updated) unique.set(key, { video, page, second, title: title.slice(0, 200), note: note.slice(0, 300), updated });
  }
  return [...unique.values()].sort((a,b) => b.updated - a.updated).slice(0, 2000);
}

export async function loadBookmarks(key: string = BOOKMARKS_KEY) {
  return cleanBookmarks((await chrome.storage.local.get(key))[key]);
}
