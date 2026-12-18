import { sanitizeActivity, type Activity } from './activity';
import { cleanBookmarks, type VideoBookmark } from './video-bookmarks';
import { DEFAULTS, sanitizeSettings, type Settings } from './settings';
import { sanitizeCustomPresets, type CustomPreset } from './presets';
import { isWallpaperAccent, type WallpaperKind, type WallpaperMeta, type WallpaperSource } from './wallpaper';

export const ROLLBACK_KEY = 'margin:backup-rollback';
export const LAST_BACKUP_AT_KEY = 'margin:last-backup-at';

const LIBRARY_EXTRA_KEY = /^margin:(?:feed-library:\d+|parts(?::\d+)?:BV[0-9A-Za-z]{10}|player:\d+|smart:\d+|conversations:\d+)$/;
export const isBackupLibraryKey = (key: string): boolean => LIBRARY_EXTRA_KEY.test(key);

export interface BackupMediaRecord {
  id: string;
  field: 'blob' | 'thumb' | 'scenePkg';
  path: string;
  type: string;
}

export interface BackupWebFile {
  id: string;
  name: string;
  path: string;
  type: string;
}

export interface BackupData {
  app: 'margin';
  format: 1 | 2;
  version: string;
  exportedAt: string;
  settings?: Settings;
  activity?: Activity;
  bookmarks?: VideoBookmark[];
  backgroundImage?: string;
  presets?: CustomPreset[];
  listening?: unknown;
  libraryExtras?: Record<string, unknown>;
  wallpapers?: WallpaperMeta[];
  media?: BackupMediaRecord[];
  webFiles?: BackupWebFile[];
  webEntries?: Record<string, { entry: string; projectJson?: string }>;
}

function wallpaperMeta(raw: unknown): WallpaperMeta | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const kinds: WallpaperKind[] = ['video', 'scene-video', 'scene-image', 'image', 'web', 'url'];
  const sources: WallpaperSource[] = ['upload', 'steam-431960', 'folder', 'url'];
  if (typeof value.id !== 'string' || !/^[\w-]{1,120}$/.test(value.id) || typeof value.title !== 'string' || !value.title.trim()) return null;
  if (!kinds.includes(value.kind as WallpaperKind) || !sources.includes(value.source as WallpaperSource)) return null;
  if (typeof value.size !== 'number' || !Number.isFinite(value.size) || value.size < 0) return null;
  const meta: WallpaperMeta = {
    ...value,
    id: value.id,
    title: value.title.trim().slice(0, 300),
    kind: value.kind as WallpaperKind,
    source: value.source as WallpaperSource,
    mime: typeof value.mime === 'string' ? value.mime.slice(0, 100) : 'application/octet-stream',
    size: Math.round(value.size),
    inRotation: value.inRotation !== false,
    addedAt: typeof value.addedAt === 'number' && Number.isFinite(value.addedAt) ? value.addedAt : Date.now(),
  } as WallpaperMeta;
  if (meta.accent !== undefined && !isWallpaperAccent(meta.accent)) delete meta.accent;
  return meta;
}

export function sanitizeBackup(raw: unknown): BackupData | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (value.app !== 'margin' || (value.format !== 1 && value.format !== 2)) return null;
  const out: BackupData = {
    app: 'margin', format: value.format,
    version: typeof value.version === 'string' ? value.version.slice(0, 40) : '',
    exportedAt: typeof value.exportedAt === 'string' ? value.exportedAt.slice(0, 40) : '',
  };
  if (value.settings !== undefined) {
    const settings = sanitizeSettings(value.settings);
    if (!settings) return null;
    out.settings = settings;
  }
  if (value.bookmarks !== undefined) {
    if (!Array.isArray(value.bookmarks)) return null;
    out.bookmarks = cleanBookmarks(value.bookmarks);
  }
  if (value.activity !== undefined) {
    const activity = sanitizeActivity(value.activity);
    if (!activity) return null;
    out.activity = activity;
  }
  if (typeof value.backgroundImage === 'string' && (/^data:image\//.test(value.backgroundImage) || /^https:\/\//.test(value.backgroundImage))) out.backgroundImage = value.backgroundImage;
  if (value.presets !== undefined) out.presets = sanitizeCustomPresets(value.presets);
  if (value.listening !== undefined) out.listening = value.listening;
  if (value.libraryExtras && typeof value.libraryExtras === 'object' && !Array.isArray(value.libraryExtras)) {
    const extras: Record<string, unknown> = {};
    let totalBytes = 0;
    for (const [k, v] of Object.entries(value.libraryExtras)) {
      if (!isBackupLibraryKey(k) || v === undefined) continue;
      const encoded = JSON.stringify(v);
      if (!encoded || totalBytes + encoded.length > 5_000_000) continue;
      totalBytes += encoded.length;
      extras[k] = JSON.parse(encoded);
      if (Object.keys(extras).length >= 1000) break;
    }
    if (Object.keys(extras).length) out.libraryExtras = extras;
  }
  if (Array.isArray(value.wallpapers)) out.wallpapers = value.wallpapers.map(wallpaperMeta).filter((item): item is WallpaperMeta => !!item).slice(0, 2000);
  if (Array.isArray(value.media)) out.media = value.media.flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    const record = item as Record<string, unknown>;
    return typeof record.id === 'string' && ['blob', 'thumb', 'scenePkg'].includes(String(record.field)) && typeof record.path === 'string' && typeof record.type === 'string'
      ? [{ id: record.id, field: record.field as BackupMediaRecord['field'], path: record.path, type: record.type.slice(0, 100) }] : [];
  });
  if (Array.isArray(value.webFiles)) out.webFiles = value.webFiles.flatMap(item => {
    if (!item || typeof item !== 'object') return [];
    const record = item as Record<string, unknown>;
    return typeof record.id === 'string' && typeof record.name === 'string' && typeof record.path === 'string' && typeof record.type === 'string'
      ? [{ id: record.id, name: record.name, path: record.path, type: record.type.slice(0, 100) }] : [];
  });
  if (value.webEntries && typeof value.webEntries === 'object' && !Array.isArray(value.webEntries)) {
    out.webEntries = {};
    for (const [id, rawEntry] of Object.entries(value.webEntries)) {
      if (!rawEntry || typeof rawEntry !== 'object') continue;
      const entry = rawEntry as Record<string, unknown>;
      if (entry.entry === 'index.html') out.webEntries[id] = { entry: 'index.html', projectJson: typeof entry.projectJson === 'string' ? entry.projectJson.slice(0, 5_000_000) : undefined };
    }
  }
  return out;
}

export interface BackupPlan {
  changedSettings: string[];
  newDays: number;
  mergedDays: number;
  newWallpapers: number;
  existingWallpapers: number;
  backgroundChanges: boolean;
  newPresets: number;
  existingPresets: number;
  hasListening: boolean;
  extraCount: number;
}

export function planBackup(data: BackupData, current: { settings: Settings; activity: Activity; wallpaperIds: readonly string[]; backgroundImage?: string; presets?: readonly CustomPreset[] }): BackupPlan {
  const currentSettings = sanitizeSettings(current.settings) ?? DEFAULTS;
  const changedSettings = data.settings
    ? (Object.keys(DEFAULTS) as (keyof Settings)[]).filter(key => JSON.stringify(data.settings![key]) !== JSON.stringify(currentSettings[key]))
    : [];
  let newDays = 0, mergedDays = 0;
  for (const [key, record] of Object.entries(data.activity ?? {})) {
    if (!current.activity[key]) newDays++;
    else if (JSON.stringify(current.activity[key]) !== JSON.stringify(record)) mergedDays++;
  }
  const ids = new Set(current.wallpaperIds);
  const presetIds = new Set((current.presets ?? []).map(preset => preset.id));
  return {
    changedSettings,
    newDays,
    mergedDays,
    newWallpapers: (data.wallpapers ?? []).filter(item => !ids.has(item.id)).length,
    existingWallpapers: (data.wallpapers ?? []).filter(item => ids.has(item.id)).length,
    backgroundChanges: data.backgroundImage !== undefined && data.backgroundImage !== current.backgroundImage,
    newPresets: (data.presets ?? []).filter(item => !presetIds.has(item.id)).length,
    existingPresets: (data.presets ?? []).filter(item => presetIds.has(item.id)).length,
    hasListening: data.listening !== undefined,
    extraCount: Object.keys(data.libraryExtras ?? {}).length,
  };
}
