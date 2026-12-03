import { DEFAULTS, sanitizeSettings, type Settings, type SettingsWrite } from './settings';

export const PRESETS_KEY = 'margin:presets';
export const MAX_CUSTOM_PRESETS = 5;

export interface BuiltinPreset {
  id: string;
  name: string;
  desc: string;
  patch: SettingsWrite['patch'];
}

export interface CustomPreset {
  id: string;
  name: string;
  savedAt: number;
  settings: Settings;
}

/** 内置场景预设：只调整视觉、布局与交互偏好，不修改用户的屏蔽词、隐私开关与账号授权。 */
export const BUILTIN_PRESETS: readonly BuiltinPreset[] = [
  {
    id: 'balanced',
    name: '标准平衡',
    desc: '映间默认外观：柔和磨砂、自动列数、普通播放页布局',
    patch: {
      glass: DEFAULTS.glass,
      accent: DEFAULTS.accent,
      reduceMotion: false,
      uiEffects: true,
      homeWidth: 'current',
      cols: 0,
      homeHide: [],
      footprint: true,
      weather: true,
      hideHotSearch: false,
      headerStatic: false,
      watchHeaderHide: false,
      watchHdLayout: false,
      wide: false,
      bg: { mode: 'random', intensity: 0.6 },
    },
  },
  {
    id: 'cinema',
    name: '大屏影院',
    desc: 'HD 分栏播放 + 顶栏下滚隐藏 + 宽幅首页 5 列',
    patch: {
      glass: 'soft',
      reduceMotion: false,
      uiEffects: true,
      homeWidth: 'fluid',
      cols: 5,
      homeHide: [],
      headerStatic: false,
      watchHeaderHide: true,
      watchHdLayout: true,
      watchHdWidth: 400,
      watchHdTab: 'comments',
      wide: false,
    },
  },
  {
    id: 'focus',
    name: '极简专注',
    desc: '平面无背景 + 隐藏热搜/足迹/天气 + 居中紧凑 4 列',
    patch: {
      glass: 'flat',
      reduceMotion: true,
      uiEffects: false,
      homeWidth: 'compact',
      cols: 4,
      homeHide: ['date'],
      footprint: false,
      weather: false,
      hideHotSearch: true,
      headerStatic: false,
      watchHeaderHide: true,
      bg: { mode: 'off' },
    },
  },
];

export function sanitizeCustomPresets(raw: unknown): CustomPreset[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomPreset[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim().slice(0, 48) : '';
    const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 32) : '';
    const savedAt = typeof rec.savedAt === 'number' && Number.isFinite(rec.savedAt) && rec.savedAt > 0 ? Math.floor(rec.savedAt) : 0;
    const settings = sanitizeSettings(rec.settings);
    if (!id || !name || !settings || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name, savedAt, settings });
    if (out.length >= MAX_CUSTOM_PRESETS) break;
  }
  return out;
}

export async function loadCustomPresets(): Promise<CustomPreset[]> {
  const data = await chrome.storage.local.get(PRESETS_KEY);
  return sanitizeCustomPresets(data[PRESETS_KEY]);
}

export async function saveCustomPreset(name: string, settings: Settings): Promise<CustomPreset[]> {
  const cleanName = name.trim().slice(0, 32);
  if (!cleanName) throw new Error('请输入预设名称');
  const existing = await loadCustomPresets();
  const safe = sanitizeSettings(settings);
  if (!safe) throw new Error('当前设置无效');
  const id = `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const next = [{ id, name: cleanName, savedAt: Date.now(), settings: safe }, ...existing.filter(p => p.name !== cleanName)].slice(0, MAX_CUSTOM_PRESETS);
  await chrome.storage.local.set({ [PRESETS_KEY]: next });
  return next;
}

export async function deleteCustomPreset(id: string): Promise<CustomPreset[]> {
  const existing = await loadCustomPresets();
  const next = existing.filter(p => p.id !== id);
  await chrome.storage.local.set({ [PRESETS_KEY]: next });
  return next;
}

/** 应用自定义快照时保留当前设备的隐私开关、外部服务与同步设置。 */
export function applyCustomPreset(preset: CustomPreset, current: Settings): Settings {
  return {
    ...preset.settings,
    privacyExternal: current.privacyExternal,
    searchHistory: current.searchHistory,
    updateInterval: current.updateInterval,
    syncSettings: current.syncSettings,
    cdn: current.cdn,
  };
}
