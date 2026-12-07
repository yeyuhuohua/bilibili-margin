import { DEFAULTS, sanitizeSettings, type Settings } from './settings';

export const SYNC_KEY = 'margin:sync:v1';
/** 低于 chrome.storage.sync 单项 8192 字节硬限额的安全上限 */
export const SYNC_MAX_BYTES = 7200;

/** 本机环境相关或隐私边界字段，不写入浏览器账号同步。 */
const LOCAL_ONLY_KEYS = new Set<keyof Settings>(['cdn', 'syncSettings']);

export interface SyncPayload {
  v: 1;
  updatedAt: number;
  diff: Record<string, unknown>;
}

function stableEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 只打包偏离默认值的轻量设置，节省 sync 配额并避免未来新增默认值被旧设备覆盖。 */
export function packSyncPayload(settings: Settings, updatedAt = Date.now()): { payload: SyncPayload; bytes: number } {
  const diff: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    if (LOCAL_ONLY_KEYS.has(key)) continue;
    if (key === 'bg') {
      const bgDiff: Record<string, unknown> = {};
      const cur = settings.bg;
      const def = DEFAULTS.bg;
      // 自定义图片与动态壁纸只保存在本机存储，不同步 image / wallpaper 模式避免另一台设备缺失资源。
      if (cur.mode !== def.mode && cur.mode !== 'image' && cur.mode !== 'wallpaper') bgDiff.mode = cur.mode;
      if (cur.shader !== def.shader) bgDiff.shader = cur.shader;
      if (cur.intensity !== def.intensity) bgDiff.intensity = cur.intensity;
      if (!stableEqual(cur.pool ?? [], def.pool ?? [])) bgDiff.pool = cur.pool ?? [];
      if (Object.keys(bgDiff).length) diff.bg = bgDiff;
      continue;
    }
    if (key === 'filters') {
      const fDiff: Record<string, unknown> = {};
      const cur = settings.filters;
      const def = DEFAULTS.filters;
      for (const fk of Object.keys(def) as (keyof Settings['filters'])[]) {
        if (!stableEqual(cur[fk], def[fk])) fDiff[fk] = cur[fk];
      }
      if (Object.keys(fDiff).length) diff.filters = fDiff;
      continue;
    }
    if (!stableEqual(settings[key], DEFAULTS[key])) diff[key] = settings[key];
  }
  const payload: SyncPayload = { v: 1, updatedAt: Math.floor(updatedAt), diff };
  const bytes = new TextEncoder().encode(JSON.stringify(payload)).length;
  return { payload, bytes };
}

/** 解包并严格清洗远端同步数据，同时保留本机环境与同步开关自身。 */
export function unpackSyncPayload(raw: unknown, current: Settings): { settings: Settings; updatedAt: number } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (rec.v !== 1 || typeof rec.updatedAt !== 'number' || !Number.isFinite(rec.updatedAt) || rec.updatedAt <= 0) return null;
  if (!rec.diff || typeof rec.diff !== 'object' || Array.isArray(rec.diff)) return null;
  const diff = rec.diff as Record<string, unknown>;
  const cleaned = sanitizeSettings(diff);
  if (!cleaned) return null;
  const merged: Settings = {
    ...cleaned,
    cdn: current.cdn,
    syncSettings: current.syncSettings,
    // 本机正在使用自定义背景图或本地动态壁纸且远端未指定其他背景模式时，保留本机背景。
    bg: (current.bg.mode === 'image' || current.bg.mode === 'wallpaper') && !(diff.bg && typeof diff.bg === 'object' && 'mode' in diff.bg)
      ? { ...cleaned.bg, mode: current.bg.mode, wallpaperId: current.bg.wallpaperId }
      : cleaned.bg,
  };
  return { settings: merged, updatedAt: Math.floor(rec.updatedAt) };
}

export async function pushSyncSettings(settings: Settings): Promise<{ updatedAt: number; bytes: number }> {
  if (!chrome.storage?.sync) throw new Error('当前浏览器不支持扩展账号同步');
  const { payload, bytes } = packSyncPayload(settings);
  if (bytes > SYNC_MAX_BYTES) {
    throw new Error(`同步数据过大（${bytes} 字节，超过 ${SYNC_MAX_BYTES} 字节上限），请精简屏蔽词或改用 JSON 备份`);
  }
  await chrome.storage.sync.set({ [SYNC_KEY]: payload });
  return { updatedAt: payload.updatedAt, bytes };
}

export async function pullSyncSettings(current: Settings): Promise<{ settings: Settings; updatedAt: number } | null> {
  if (!chrome.storage?.sync) throw new Error('当前浏览器不支持扩展账号同步');
  const data = await chrome.storage.sync.get(SYNC_KEY);
  return unpackSyncPayload(data[SYNC_KEY], current);
}

export async function readSyncMeta(): Promise<{ updatedAt: number } | null> {
  if (!chrome.storage?.sync) return null;
  const data = await chrome.storage.sync.get(SYNC_KEY);
  const raw = data[SYNC_KEY] as Partial<SyncPayload> | undefined;
  if (!raw || raw.v !== 1 || typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt)) return null;
  return { updatedAt: Math.floor(raw.updatedAt) };
}
