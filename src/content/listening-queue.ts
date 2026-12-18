/**
 * MARGIN · Listening queue and local library: cross-tab queue, named playlists, recent tracks and resume positions.
 */
import { parseVideoUrl, readVideoPosition, type VideoPosition } from '../shared/video-modal';
import { emptyListeningLibrary, LISTENING_LIBRARY_KEY, resumeKey, sanitizeListeningLibrary, type ListeningLibrary, type SavedPlaylist } from '../shared/listening-library';

import { libraryScope } from './library-scope';
export let queueKey = 'margin:listen-queue';
let libraryKey: string = LISTENING_LIBRARY_KEY;
let ready: Promise<void> | undefined;
export function prepareQueue() {
  return ready ??= libraryScope().then(async scope => {
    libraryKey = LISTENING_LIBRARY_KEY + scope;
    queueKey = 'margin:listen-queue' + scope;
    // Extension storage also receives restores from the backup page across Bilibili origins.
    const sync = (raw: unknown) => {
      const next = sanitizeListeningLibrary(raw).queue;
      if (JSON.stringify(readQueue()) === JSON.stringify(next)) return;
      localStorage.setItem(queueKey,JSON.stringify(next));
      notifyQueue();
    };
    const stored = await chrome.storage.local.get(libraryKey);
    if (stored[libraryKey] !== undefined) sync(stored[libraryKey]);
    chrome.storage.onChanged.addListener((changes,area) => {
      if(area==='local' && changes[libraryKey]) sync(changes[libraryKey].newValue);
    });
  }).catch(error => { ready = undefined; throw error; });
}
export type QueueMode = 'list' | 'shuffle' | 'single';

export function readQueue(): VideoPosition[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(queueKey) || '[]');
    return sanitizeListeningLibrary({ queue: data }).queue;
  } catch { return []; }
}

export async function readListeningLibrary(): Promise<ListeningLibrary> {
  try {
    await prepareQueue();
    const stored = await chrome.storage.local.get(libraryKey);
    return sanitizeListeningLibrary(stored[libraryKey]);
  } catch { return emptyListeningLibrary(); }
}

async function updateListeningLibrary(update: (data: ListeningLibrary) => void): Promise<ListeningLibrary> {
  await prepareQueue();
  return navigator.locks.request(libraryKey, async () => {
    const data = await readListeningLibrary();
    update(data);
    const clean = sanitizeListeningLibrary(data);
    await chrome.storage.local.set({ [libraryKey]: clean });
    return clean;
  });
}

function mirrorQueue(queue: VideoPosition[]): void {
  void updateListeningLibrary(data => { data.queue = queue; }).catch(() => {});
}

function notifyQueue(): void {
  window.dispatchEvent(new Event(queueKey));
}

export async function editQueue(item: VideoPosition, remove = false): Promise<string> {
  await prepareQueue();
  return navigator.locks.request(queueKey, () => {
    let queue = readQueue();
    if (remove) queue = queue.filter(entry => entry.bvid !== item.bvid);
    else {
      if (queue.some(entry => entry.bvid === item.bvid)) return '已在聆听列表中';
      if (queue.length >= 200) return '列表已满（200 首）';
      queue.push(item);
    }
    localStorage.setItem(queueKey, JSON.stringify(queue));
    notifyQueue(); mirrorQueue(queue);
    return remove ? '已从列表移除' : '已加入聆听列表';
  });
}

export async function replaceQueue(items: VideoPosition[]): Promise<number> {
  await prepareQueue();
  const queue = sanitizeListeningLibrary({ queue: items }).queue;
  await navigator.locks.request(queueKey, () => {
    localStorage.setItem(queueKey, JSON.stringify(queue));
  });
  notifyQueue(); mirrorQueue(queue);
  return queue.length;
}

export async function addTrackPosition(target: VideoPosition): Promise<string> {
  const item = readVideoPosition(target);
  if (!item) return '请在普通视频页加入聆听列表';
  return editQueue({ ...item, t: 0 }).catch(() => '保存聆听列表失败');
}

export async function addCurrentTrack(): Promise<string> {
  const item = parseVideoUrl(location.href);
  if (!item) return '请在普通视频页加入聆听列表';
  item.title = (document.querySelector('.video-title')?.textContent || document.title).trim().slice(0, 200);
  return addTrackPosition(item);
}

export async function saveQueueAsPlaylist(name: string): Promise<SavedPlaylist> {
  const cleanName = name.trim().slice(0, 40);
  if (!cleanName) throw new Error('请输入歌单名称');
  await prepareQueue();
  const items = readQueue();
  if (!items.length) throw new Error('当前列表为空');
  const playlist: SavedPlaylist = {
    id: `playlist-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName, createdAt: Date.now(), items,
  };
  await updateListeningLibrary(data => {
    data.queue = items;
    data.playlists = [playlist, ...data.playlists.filter(item => item.name !== cleanName)].slice(0, 50);
  });
  return playlist;
}

export async function deletePlaylist(id: string): Promise<void> {
  await updateListeningLibrary(data => { data.playlists = data.playlists.filter(item => item.id !== id); });
}

export async function loadPlaylist(id: string): Promise<number> {
  const playlist = (await readListeningLibrary()).playlists.find(item => item.id === id);
  if (!playlist) throw new Error('歌单不存在或已删除');
  return replaceQueue(playlist.items);
}

const progressWrites = new Map<string, number>();
export async function recordListeningProgress(raw: VideoPosition, playing: boolean): Promise<void> {
  const item = readVideoPosition(raw);
  if (!item) return;
  await prepareQueue();
  const now = Date.now(), key = libraryKey + ':' + resumeKey(item), previous = progressWrites.get(key) ?? 0;
  if (now - previous < 10_000) return;
  progressWrites.set(key, now);
  let updatedQueue: VideoPosition[] | null = null;
  await navigator.locks.request(queueKey, () => {
    const queue = readQueue();
    if (!queue.some(entry => entry.bvid === item.bvid)) return;
    updatedQueue = queue.map(entry => entry.bvid === item.bvid ? item : entry);
    localStorage.setItem(queueKey, JSON.stringify(updatedQueue));
  });
  if (updatedQueue) mirrorQueue(updatedQueue);
  await updateListeningLibrary(data => {
    data.resume[resumeKey(item)] = item;
    if (playing) data.recent = [{ playedAt: now, item }, ...data.recent.filter(entry => resumeKey(entry.item) !== resumeKey(item))].slice(0, 50);
  });
}

export async function exportListeningLibrary(): Promise<Blob> {
  const data = await updateListeningLibrary(library => { library.queue = readQueue(); });
  return new Blob([JSON.stringify({ app: 'margin', type: 'listening-library', exportedAt: new Date().toISOString(), data }, null, 2)], { type: 'application/json' });
}

export function nextTrack(queue: VideoPosition[], current: string, mode: QueueMode, heard: Set<string>) {
  if (!queue.length) return;
  const index = queue.findIndex(item => item.bvid === current);
  if (mode !== 'shuffle') return queue[(index + 1) % queue.length];
  heard.add(current);
  let choices = queue.filter(item => !heard.has(item.bvid));
  if (!choices.length) {
    heard.clear();
    choices = queue.filter(item => item.bvid !== current);
  }
  return choices[Math.floor(Math.random() * choices.length)] || queue[0];
}
