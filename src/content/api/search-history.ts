/** Only the extension service worker owns and persists search history. */
import { loadSettings, onSettingsChange } from '../../shared/settings';
import { cleanHistory, SEARCH_HISTORY_KEY, type HistoryMessage, type SearchEntry } from '../../shared/privacy';

let entries: SearchEntry[] = [];
let started = false;
let revision = 0;
let enabled = false;
const notify = () => dispatchEvent(new Event('margin:search-history'));

function ask(message: HistoryMessage): void {
  const current = ++revision;
  chrome.runtime.sendMessage(message).then(response => {
    if (current !== revision || !response?.ok) return;
    entries = cleanHistory(response.entries);
    notify();
  }).catch(() => { if (current === revision) { entries = []; notify(); } });
}

function readHistory(): void {
  ask({ margin: 'privacy', op: 'history-read' });
}

function start(): void {
  if (started) return;
  started = true;
  let initialized = false;
  loadSettings().then(data => {
    if (initialized) return;
    initialized = true;
    enabled = data.searchHistory;
    if (enabled) readHistory();
    notify();
  }).catch(() => {});
  onSettingsChange((next) => {
    if (initialized && enabled === next.searchHistory) return;
    initialized = true;
    enabled = next.searchHistory;
    if (enabled) readHistory();
    else { ++revision; entries = []; }
    notify();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[SEARCH_HISTORY_KEY]) return;
    entries = enabled ? cleanHistory(changes[SEARCH_HISTORY_KEY].newValue) : [];
    notify();
  });
}

export function isSearchHistoryEnabled(): boolean { start(); return enabled; }
export function searchHistory(): string[] { return isSearchHistoryEnabled() ? cleanHistory(entries).map(entry => entry.text) : []; }
export function rememberSearch(query: string): void {
  start();
  if (enabled && query.trim() && query.length <= 200) entries = cleanHistory([{ text: query.trim(), at: Date.now() }, ...entries.filter(entry => entry.text !== query.trim())]);
  ask({ margin: 'privacy', op: 'history-remember', query });
}
export function forgetSearch(query?: string): void {
  start();
  entries = query === undefined ? [] : entries.filter(entry => entry.text !== query);
  ask({ margin: 'privacy', op: 'history-forget', query });
  notify();
}
