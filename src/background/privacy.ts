/**
 * Validates runtime message senders, including eligible Bilibili pages and the extension's popup and
 * wallpaper manager. Restricts session storage to trusted extension contexts and owns local search
 * history, including cleanup when recording is disabled.
 */
import { loadSettings } from '../shared/settings';
import { cleanHistory, SEARCH_HISTORY_KEY, type HistoryMessage } from '../shared/privacy';
import { APP_AUTH_KEY } from '../shared/app-feed';
import { trustedBiliOrigin } from '../shared/url';
import { isCoursePage } from '../content/routes';

const TRUSTED_EXT_PAGES = new Set(['/popup.html', '/wallpaper.html', '/backup.html']);

export function trustedSender(sender: chrome.runtime.MessageSender, extensionId: string): boolean {
  if (sender.id !== extensionId || !sender.url) return false;
  if (typeof sender.frameId === 'number' && sender.frameId > 0) return false;
  try {
    const url = new URL(sender.url);
    if (url.username || url.password) return false;
    if (url.protocol === 'chrome-extension:') return url.host === extensionId && TRUSTED_EXT_PAGES.has(url.pathname);
    if (url.protocol === 'moz-extension:') {
      return sender.url === chrome.runtime.getURL('popup.html') ||
        sender.url === chrome.runtime.getURL('popup.html') + '#release-check' ||
        sender.url === chrome.runtime.getURL('wallpaper.html') ||
        sender.url === chrome.runtime.getURL('backup.html');
    }
    if (url.protocol !== 'https:') return false;
    return trustedBiliOrigin(url.origin) || (url.origin === 'https://mall.bilibili.com' && isCoursePage(url));
  } catch { return false; }
}

export async function protectAuthStorage(): Promise<void> {
  // Firefox keeps session storage limited to trusted contexts without this API.
  await chrome.storage.session.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });
  // 清理旧版 storage.local 凭据；主动记住的授权由后台专用 IndexedDB 保存。
  await chrome.storage.local.remove(APP_AUTH_KEY);
}

export async function clearSearchHistory(): Promise<void> {
  await chrome.storage.local.remove(SEARCH_HISTORY_KEY);
}

export async function handleHistory(message: HistoryMessage): Promise<{
  ok: boolean;
  entries: ReturnType<typeof cleanHistory>;
}> {
  if (message.op === 'history-forget' && message.query === undefined) {
    await clearSearchHistory();
    return { ok: true, entries: [] };
  }
  const settings = await loadSettings();
  if (!settings.searchHistory) {
    await chrome.storage.local.remove(SEARCH_HISTORY_KEY);
    return { ok: true, entries: [] };
  }
  let entries = cleanHistory((await chrome.storage.local.get(SEARCH_HISTORY_KEY))[SEARCH_HISTORY_KEY]);
  if (message.op === 'history-remember') {
    if (typeof message.query !== 'string' || !message.query.trim() || message.query.length > 200) return { ok: false, entries };
    const text = message.query.trim();
    entries = [{ text, at: Date.now() }, ...entries.filter(entry => entry.text !== text)].slice(0, 8);
  } else if (message.op === 'history-forget') {
    if (typeof message.query !== 'string') return { ok: false, entries };
    entries = entries.filter(entry => entry.text !== message.query);
  } else if (message.op !== 'history-read') return { ok: false, entries: [] };
  // 关闭记录与写入并发时，避免在用户关闭后重新保存。
  if (!(await loadSettings()).searchHistory) entries = [];
  if (entries.length) await chrome.storage.local.set({ [SEARCH_HISTORY_KEY]: entries });
  else await chrome.storage.local.remove(SEARCH_HISTORY_KEY);
  return { ok: true, entries };
}
