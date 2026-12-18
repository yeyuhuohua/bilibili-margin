import { sanitizeActivity, type Activity } from '../shared/activity';
import { BOOKMARKS_KEY, cleanBookmarks, loadBookmarks, type VideoBookmark } from '../shared/video-bookmarks';
import { forgetRevisions, webdav } from './webdav';
import { isBackupLibraryKey, LAST_BACKUP_AT_KEY, planBackup, ROLLBACK_KEY, sanitizeBackup, type BackupData } from '../shared/backup';
import { PRESETS_KEY, sanitizeCustomPresets, type CustomPreset } from '../shared/presets';
import { BG_IMAGE_KEY, loadStoredSettings, replaceSettings, type Settings } from '../shared/settings';
import { decodeZip, encodeZip, type ZipEntryInput } from '../shared/zip';
import { formatBytes, type WallpaperWebPackage } from '../shared/wallpaper';
import { LISTENING_LIBRARY_KEY, sanitizeListeningLibrary, type ListeningLibrary } from '../shared/listening-library';
import { exportActivity, importActivity, restoreActivity } from '../content/footprint/store';
import { getWallpaperMedia, listWallpapers, putWallpaper, syncWallpaperSummary, type WallpaperMediaRecord } from '../wallpaper/db';

let LISTENING_KEY = LISTENING_LIBRARY_KEY as string;
let marksKey: string = BOOKMARKS_KEY;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const checkbox = (id: string) => $<HTMLInputElement>(id).checked;
const encoder = new TextEncoder();
let pending: { data: BackupData; files?: Map<string, Uint8Array> } | null = null;
let busy = false;

interface Snapshot {
  bookmarks?: VideoBookmark[];
  listening?: ListeningLibrary | null;
  libraryExtras?: Record<string, unknown>;
  profile?: string;
  savedAt: number;
  settings: Settings;
  activity: Activity;
  backgroundImage?: string;
  presets: CustomPreset[];
}

async function allStorageKeys(): Promise<string[]> {
  return chrome.storage.local.getKeys ? chrome.storage.local.getKeys() : Object.keys(await chrome.storage.local.get(null));
}

async function loadLibraryExtras(onlyKeys?: readonly string[]): Promise<Record<string, unknown>> {
  const keys = (onlyKeys ?? (await allStorageKeys())).filter(isBackupLibraryKey);
  if (!keys.length) return {};
  const data = await chrome.storage.local.get(keys);
  const out: Record<string, unknown> = {};
  for (const k of keys) if (data[k] !== undefined) out[k] = data[k];
  return out;
}

async function paintLastBackup(): Promise<void> {
  const el = document.getElementById('lastBackup');
  if (!el) return;
  const ts = (await chrome.storage.local.get(LAST_BACKUP_AT_KEY))[LAST_BACKUP_AT_KEY];
  if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
    const days = Math.floor((Date.now() - ts) / 86400_000);
    el.textContent = `上次备份：${new Date(ts).toLocaleString()}${days > 0 ? `（${days} 天前）` : '（今天）'}`;
  } else {
    el.textContent = '尚未记录过本机导出或 WebDAV 上传。';
  }
}

async function markBackedUp(): Promise<void> {
  await chrome.storage.local.set({ [LAST_BACKUP_AT_KEY]: Date.now() }).catch(() => {});
  await paintLastBackup();
}

function status(text: string): void {
  $('status').textContent = text;
}

function setBusy(value: boolean): void {
  busy = value;
  for (const id of ['davGet', 'davPut', 'davArchive', 'importFile', 'profile', 'splitLibrary', 'davTimer']) $(id).toggleAttribute('disabled', value);
  $('exportBtn').toggleAttribute('disabled', value);
  $<HTMLButtonElement>('applyBtn').disabled = value || !pending;
  $<HTMLButtonElement>('rollbackBtn').disabled = value || !rollbackAvailable;
}

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.hidden = true;
  document.body.append(a);
  try { a.click(); } finally { a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60_000); }
}

async function currentActivity(): Promise<Activity> {
  const activity = sanitizeActivity(await exportActivity());
  if (!activity) throw new Error('当前足迹格式异常，请先使用原设置页导出恢复数据');
  return activity;
}

async function snapshot(includeListening = false, includeExtrasKeys?: readonly string[]): Promise<Snapshot> {
  const stored = await chrome.storage.local.get([BG_IMAGE_KEY, PRESETS_KEY, LISTENING_KEY]);
  return {
    savedAt: Date.now(),
    bookmarks: await loadBookmarks(marksKey),
    profile: LISTENING_KEY,
    ...(includeListening ? { listening: stored[LISTENING_KEY] === undefined ? null : sanitizeListeningLibrary(stored[LISTENING_KEY]) } : {}),
    ...(includeExtrasKeys ? { libraryExtras: await loadLibraryExtras(includeExtrasKeys) } : {}),
    settings: await loadStoredSettings(),
    activity: await currentActivity(),
    backgroundImage: typeof stored[BG_IMAGE_KEY] === 'string' ? stored[BG_IMAGE_KEY] : undefined,
    presets: sanitizeCustomPresets(stored[PRESETS_KEY]),
  };
}

async function restoreSnapshot(snapshot: Snapshot): Promise<void> {
  if ((snapshot.profile ?? LISTENING_LIBRARY_KEY) !== LISTENING_KEY) throw new Error('请先切换到执行恢复时的数据范围');
  await replaceSettings(snapshot.settings);
  if (snapshot.listening === null) await chrome.storage.local.remove(LISTENING_KEY);
  else if (snapshot.listening) await chrome.storage.local.set({ [LISTENING_KEY]: snapshot.listening });
  if (snapshot.libraryExtras) {
    const allKeys = Object.keys(snapshot.libraryExtras).filter(isBackupLibraryKey);
    const setEntries: Record<string, unknown> = {};
    const removeKeys: string[] = [];
    for (const k of allKeys) {
      if (snapshot.libraryExtras[k] == null) removeKeys.push(k);
      else setEntries[k] = snapshot.libraryExtras[k];
    }
    if (removeKeys.length) await chrome.storage.local.remove(removeKeys);
    if (Object.keys(setEntries).length) await chrome.storage.local.set(setEntries);
  }
  await restoreActivity(snapshot.activity);
  if (snapshot.bookmarks) await chrome.storage.local.set({ [marksKey]: snapshot.bookmarks });
  if (snapshot.backgroundImage === undefined) await chrome.storage.local.remove(BG_IMAGE_KEY);
  else await chrome.storage.local.set({ [BG_IMAGE_KEY]: snapshot.backgroundImage });
  await chrome.storage.local.set({ [PRESETS_KEY]: snapshot.presets });
}

async function exportBackup(): Promise<void> {
  const includeMedia = checkbox('exportMedia');
  const data: BackupData = {
    app: 'margin', format: 2,
    version: chrome.runtime.getManifest().version,
    exportedAt: new Date().toISOString(),
  };
  if (checkbox('exportSettings')) {
    const stored = await chrome.storage.local.get(PRESETS_KEY);
    data.settings = await loadStoredSettings();
    data.presets = sanitizeCustomPresets(stored[PRESETS_KEY]);
  }
  if (checkbox('exportActivity')) data.activity = await currentActivity();
  if (checkbox('exportBookmarks')) data.bookmarks = await loadBookmarks(marksKey);
  if (checkbox('exportBackground')) {
    const stored = await chrome.storage.local.get(BG_IMAGE_KEY);
    if (typeof stored[BG_IMAGE_KEY] === 'string') data.backgroundImage = stored[BG_IMAGE_KEY];
  }
  if (checkbox('exportListening')) {
    const stored = await chrome.storage.local.get(LISTENING_KEY);
    if (stored[LISTENING_KEY] !== undefined) data.listening = stored[LISTENING_KEY];
  }
  if (checkbox('exportExtras')) {
    const extras = await loadLibraryExtras();
    if (Object.keys(extras).length) data.libraryExtras = extras;
  }
  if (!data.settings && !data.activity && !data.bookmarks && data.backgroundImage === undefined && data.listening === undefined && !data.libraryExtras && !checkbox('exportWallpapers')) throw new Error('请至少选择一项导出内容');
  const entries: ZipEntryInput[] = [];
  if (checkbox('exportWallpapers')) {
    const wallpapers = await listWallpapers();
    data.wallpapers = wallpapers;
    if (includeMedia) {
      data.media = []; data.webFiles = []; data.webEntries = {};
      let total = 0;
      for (let index = 0; index < wallpapers.length; index++) {
        const meta = wallpapers[index], media = await getWallpaperMedia(meta.id);
        if (!media) continue;
        for (const field of ['blob', 'thumb', 'scenePkg'] as const) {
          const blob = media[field];
          if (!blob) continue;
          total += blob.size;
          const path = `media/${index}/${field}`;
          data.media.push({ id: meta.id, field, path, type: blob.type || 'application/octet-stream' });
          entries.push({ name: path, data: new Uint8Array(await blob.arrayBuffer()) });
        }
        if (media.webPackage) {
          data.webEntries[meta.id] = { entry: media.webPackage.entry, projectJson: media.projectJson };
          let fileIndex = 0;
          for (const [name, blob] of Object.entries(media.webPackage.files)) {
            total += blob.size;
            const path = `media/${index}/web/${fileIndex++}`;
            data.webFiles.push({ id: meta.id, name, path, type: blob.type || 'application/octet-stream' });
            entries.push({ name: path, data: new Uint8Array(await blob.arrayBuffer()) });
          }
        }
        status(`正在读取壁纸 ${index + 1}/${wallpapers.length} · ${formatBytes(total)}`);
      }
    }
  }
  const manifest = encoder.encode(JSON.stringify(data));
  const date = data.exportedAt.slice(0, 10), version = chrome.runtime.getManifest().version_name || chrome.runtime.getManifest().version;
  if (includeMedia) {
    entries.unshift({ name: 'manifest.json', data: manifest });
    const zip = encodeZip(entries);
    download(new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), `margin-full-backup-${version}-${date}.zip`);
    await markBackedUp();
    status(`已生成完整 ZIP 备份：${data.wallpapers?.length ?? 0} 项壁纸，${entries.length - 1} 个媒体文件。`);
  } else {
    download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `margin-backup-${version}-${date}.json`);
    await markBackedUp();
    status('已生成 JSON 备份。');
  }
}

function readManifest(files: Map<string, Uint8Array>): unknown {
  const manifest = files.get('manifest.json');
  if (!manifest || manifest.byteLength > 10_000_000) throw new Error('ZIP 中缺少有效的 manifest.json');
  return JSON.parse(new TextDecoder().decode(manifest));
}

function previewLines(data: BackupData, plan: ReturnType<typeof planBackup>): string[] {
  const lines = [
    plan.changedSettings.length ? `设置：${plan.changedSettings.length} 项会变化（${plan.changedSettings.join('、')}）` : '设置：没有需要变更的项目',
    data.activity ? `足迹：新增 ${plan.newDays} 天，合并 ${plan.mergedDays} 天；不会删除其他日期` : '',
    plan.backgroundChanges ? '自定义背景：会替换；执行前会保存当前背景用于回滚' : '',
    data.presets ? `自定义快照：新增 ${plan.newPresets} 个，已有 ${plan.existingPresets} 个保持不变` : '',
    data.wallpapers ? `壁纸：新增 ${plan.newWallpapers} 项，跳过 ${plan.existingWallpapers} 项已有项目` : '',
    data.media?.length ? `媒体：恢复 ${data.media.length} 个文件` : '',
    data.webFiles?.length ? `网页壁纸资源：恢复 ${data.webFiles.length} 个文件` : '',
    plan.hasListening ? '聆听数据：替换队列、歌单、最近播放与续播位置，支持回滚' : '',
    plan.extraCount ? `扩展资料库：恢复 ${plan.extraCount} 项阅读/偏好/智能筛选记录，支持回滚` : '',
    data.bookmarks ? '时间点书签：合并 ' + data.bookmarks.length + ' 条，同一位置保留较新备注' : '',
  ];
  return lines.filter(Boolean);
}

async function selectBackup(file: File): Promise<void> {
  let raw: unknown;
  let files: Map<string, Uint8Array> | undefined;
  if (/\.zip$/i.test(file.name) || file.type === 'application/zip') {
    files = await decodeZip(file);
    raw = readManifest(files);
  } else {
    if (file.size > 10_000_000) throw new Error('JSON 备份超过 10 MB');
    raw = JSON.parse(await file.text());
  }
  const data = sanitizeBackup(raw);
  if (!data) throw new Error('不是受支持的映间备份文件');
  const current = await snapshot();
  const plan = planBackup(data, {
    settings: current.settings,
    activity: current.activity,
    wallpaperIds: (await listWallpapers()).map(item => item.id),
    backgroundImage: current.backgroundImage,
    presets: current.presets,
  });
  const list = document.createElement('ul');
  for (const text of previewLines(data, plan)) {
    const li = document.createElement('li'); li.textContent = text; list.append(li);
  }
  const preview = $('preview');
  preview.replaceChildren();
  const title = document.createElement('strong');
  title.textContent = `${file.name}${data.exportedAt ? ` · 导出于 ${data.exportedAt.slice(0, 10)}` : ''}`;
  const note = document.createElement('p'); note.textContent = '确认后才会写入。执行前会自动保存回滚数据；已有壁纸不会被覆盖。';
  preview.append(title, list, note); preview.hidden = false;
  pending = { data, files };
  $<HTMLButtonElement>('applyBtn').disabled = false;
  status('预览已就绪，尚未修改任何数据。');
}

async function applyBackup(): Promise<void> {
  if (!pending) return;
  const extraKeys = pending.data.libraryExtras ? Object.keys(pending.data.libraryExtras).filter(isBackupLibraryKey) : undefined;
  const current = await snapshot(pending.data.listening !== undefined, extraKeys);
  if (extraKeys && current.libraryExtras) {
    for (const k of extraKeys) if (!(k in current.libraryExtras)) current.libraryExtras[k] = null;
  }
  await chrome.storage.local.set({ [ROLLBACK_KEY]: current });
  rollbackAvailable = true;
  const { data, files } = pending;
  try {
    if (data.settings) await replaceSettings(data.settings);
    if (data.activity && Object.keys(data.activity).length) await importActivity(data.activity);
    if (data.bookmarks) await chrome.storage.local.set({ [marksKey]: cleanBookmarks([...(current.bookmarks ?? []), ...data.bookmarks]) });
    if (data.backgroundImage !== undefined) await chrome.storage.local.set({ [BG_IMAGE_KEY]: data.backgroundImage });
    if (data.presets) {
      const existing = current.presets;
      const ids = new Set(existing.map(item => item.id));
      await chrome.storage.local.set({ [PRESETS_KEY]: [...existing, ...data.presets.filter(item => !ids.has(item.id))] });
    }
    if (data.listening !== undefined) {
      if (!data.listening || typeof data.listening !== 'object' || JSON.stringify(data.listening).length > 5_000_000) throw new Error('聆听备份格式无效');
      await chrome.storage.local.set({ [LISTENING_KEY]: sanitizeListeningLibrary(data.listening) });
    }
    if (data.libraryExtras) {
      const toSet: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(data.libraryExtras)) if (isBackupLibraryKey(k) && v != null) toSet[k] = v;
      if (Object.keys(toSet).length) await chrome.storage.local.set(toSet);
    }
    const existing = await listWallpapers();
    const existingIds = new Set(existing.map(item => item.id));
    let restored = 0;
    for (const meta of data.wallpapers ?? []) {
      if (existingIds.has(meta.id)) continue;
      const media: Omit<WallpaperMediaRecord, 'id'> = {};
      for (const record of data.media ?? []) {
        if (record.id !== meta.id) continue;
        const bytes = files?.get(record.path);
        if (!bytes) throw new Error(`备份缺少媒体文件：${record.path}`);
        media[record.field] = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: record.type });
      }
      const webEntry = data.webEntries?.[meta.id];
      const webRecords = (data.webFiles ?? []).filter(record => record.id === meta.id);
      if (webEntry && webRecords.length) {
        const webFiles: Record<string, Blob> = {};
        for (const record of webRecords) {
          const bytes = files?.get(record.path);
          if (!bytes || !record.name || record.name.includes('\0')) throw new Error('网页壁纸资源无效');
          webFiles[record.name] = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: record.type });
        }
        const webPackage: WallpaperWebPackage = { entry: 'index.html', files: webFiles };
        media.webPackage = webPackage; media.projectJson = webEntry.projectJson;
      }
      await putWallpaper(meta, media);
      restored++;
    }
    if (restored) await syncWallpaperSummary((await loadStoredSettings()).bg.wallpaperId || restored && data.wallpapers?.[0]?.id || '');
    pending = null; $('preview').hidden = true; $<HTMLInputElement>('importFile').value = '';
    $<HTMLButtonElement>('applyBtn').disabled = true;
    status(`恢复完成${restored ? `，新增 ${restored} 项壁纸` : ''}。如需撤销，可点击“回滚上次恢复”。`);
  } catch (error) {
    try { await restoreSnapshot(current); }
    catch { throw new Error('恢复失败，自动回滚未完成。请保留备份并重试回滚'); }
    throw error;
  }
}

let rollbackAvailable = false;
const profile = $<HTMLSelectElement>('profile');
const split = $<HTMLInputElement>('splitLibrary');
const timer = $<HTMLSelectElement>('davTimer');
let schedule = 0;
let release: (() => void)|undefined;
const stopSchedule = () => {
  clearInterval(schedule); schedule=0; timer.value='0';
  release?.(); release=undefined;
};
window.addEventListener('pagehide',stopSchedule);
profile.onchange = () => {
  forgetRevisions();
  stopSchedule();
  marksKey = BOOKMARKS_KEY + profile.value;
  LISTENING_KEY = LISTENING_LIBRARY_KEY + profile.value;
  pending = null; $('preview').hidden = true; setBusy(false);
};
void paintLastBackup();
void chrome.storage.local.get('margin:split-library').then(data => { split.checked = data['margin:split-library'] === true; });
void allStorageKeys().then(keys => {
  const ids = new Set(keys.map(k => k.match(/^margin:(?:video-bookmarks|listening-library):(\d+)$/)?.[1]));
  for (const id of ids) if (id) profile.add(new Option('UID ' + id, ':' + id));
});
split.onchange = () => void chrome.storage.local.set({ 'margin:split-library': split.checked });

for (const id of ['davUrl', 'davUser', 'davPass', 'davSecret']) $(id).oninput = stopSchedule;
timer.onchange = () => {
  const interval = Number(timer.value);
  stopSchedule();
  if (!interval) return;
  timer.value=String(interval);
  if (!confirm('仅本页打开时，定时在所填地址另存设置、足迹和书签。关闭页面即停止。未填写加密口令时将保存明文。确定启动？')) return stopSchedule();
  schedule = window.setInterval(() => void transfer('PUT', true), interval * 3600000);
  void transfer('PUT', true);
};
$('davArchive').onclick = () => {
  if (confirm('将设置、足迹和书签另存为带时间戳的远程版本？')) void transfer('PUT', true);
};
$('davGet').onclick = () => void transfer('GET');
$('davPut').onclick = () => void transfer('PUT');
async function transfer(method: 'GET' | 'PUT', archive = false) {
    if (busy) return;
    if (method === 'GET') { pending = null; $('preview').hidden = true; }
    setBusy(true); status('正在连接 WebDAV…');
    try {
      const file = await webdav(method, $<HTMLInputElement>('davUrl').value, $<HTMLInputElement>('davUser').value,
        $<HTMLInputElement>('davPass').value, async () => ({
          app: 'margin', format: 2, version: chrome.runtime.getManifest().version, exportedAt: new Date().toISOString(),
          settings: await loadStoredSettings(), activity: await currentActivity(), bookmarks: await loadBookmarks(marksKey),
        }), $<HTMLInputElement>('davSecret').value, archive, schedule ? revoke => {
          if (!schedule) revoke();
          else release = revoke;
        } : undefined);
      if (file) await selectBackup(file);
      else { await markBackedUp(); status('已上传到 WebDAV。'); }
    } catch (err) { if (archive) stopSchedule(); status('WebDAV：' + (err instanceof Error ? err.message : '连接失败')); }
    finally { setBusy(false); }
}

$('exportMedia').addEventListener('change', () => {
  if (checkbox('exportMedia')) $<HTMLInputElement>('exportWallpapers').checked = true;
});
$('exportBtn').addEventListener('click', async () => {
  if (busy) return;
  setBusy(true); status('正在生成本机备份…');
  try { await exportBackup(); } catch (error) { status(`导出失败：${error instanceof Error ? error.message : '请重试'}`); }
  finally { setBusy(false); }
});
$('importFile').addEventListener('change', async () => {
  const file = $<HTMLInputElement>('importFile').files?.[0];
  pending = null; $('preview').hidden = true; $<HTMLButtonElement>('applyBtn').disabled = true;
  if (!file) return;
  status('正在读取并校验备份…');
  try { await selectBackup(file); } catch (error) { status(`无法预览：${error instanceof Error ? error.message : '文件格式无效'}`); }
});
$('applyBtn').addEventListener('click', async () => {
  if (busy) return;
  setBusy(true); status('正在保存回滚数据并恢复…');
  try { await applyBackup(); } catch (error) { status(`恢复失败：${error instanceof Error ? error.message : '请重试'}；已尝试还原执行前数据。`); }
  finally { setBusy(false); }
});
$('rollbackBtn').addEventListener('click', async () => {
  if (busy) return;
  setBusy(true);
  try {
    const stored = await chrome.storage.local.get(ROLLBACK_KEY);
    const value = stored[ROLLBACK_KEY] as Snapshot | undefined;
    if (!value?.settings || !value.activity) throw new Error('没有可回滚的记录');
    await restoreSnapshot(value);
    await chrome.storage.local.remove(ROLLBACK_KEY);
    rollbackAvailable = false;
    status(value.bookmarks ? '已回滚设置、足迹、书签、自定义背景和快照' + (value.listening !== undefined ? '及聆听数据' : '') + '；恢复时新增的壁纸仍保留。'
      : '已回滚设置、足迹、自定义背景和快照；恢复时新增的壁纸仍保留。');
  } catch (error) { status(`回滚失败：${error instanceof Error ? error.message : '请重试'}`); }
  finally { setBusy(false); }
});
void chrome.storage.local.get(ROLLBACK_KEY).then(stored => {
  rollbackAvailable = !!stored[ROLLBACK_KEY];
  $<HTMLButtonElement>('rollbackBtn').disabled = !rollbackAvailable;
}).catch(() => {});
