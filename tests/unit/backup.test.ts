import { describe, expect, it } from 'vitest';
import { isBackupLibraryKey, planBackup, sanitizeBackup } from '../../src/shared/backup';
import { DEFAULTS } from '../../src/shared/settings';

describe('完整备份校验与恢复预览', () => {
  it('兼容旧版 JSON，并拒绝非法主体和损坏字段', () => {
    expect(sanitizeBackup(null)).toBeNull();
    expect(sanitizeBackup({ app: 'other', format: 2 })).toBeNull();
    expect(sanitizeBackup({ app: 'margin', format: 1, settings: { theme: 'dark' }, activity: { '2026-12-01': { s: 90, f: '08:30' } } })).toMatchObject({
      settings: { theme: 'dark' }, activity: { '2026-12-01': { s: 90, f: '08:30' } },
    });
    expect(sanitizeBackup({ app: 'margin', format: 2, settings: 'bad' })).toBeNull();
    expect(sanitizeBackup({ app: 'margin', format: 2, backgroundImage: 'javascript:alert(1)' })?.backgroundImage).toBeUndefined();
  });

  it('校验并统计资料库、分P与UP主偏好等扩展数据', () => {
    expect(isBackupLibraryKey('margin:feed-library:123')).toBe(true);
    expect(isBackupLibraryKey('margin:parts:123:BV1xx411c7mD')).toBe(true);
    expect(isBackupLibraryKey('margin:player:123')).toBe(true);
    expect(isBackupLibraryKey('margin:smart:123')).toBe(true);
    expect(isBackupLibraryKey('margin:conversations:123')).toBe(true);
    expect(isBackupLibraryKey('margin:app-auth')).toBe(false);

    const data = sanitizeBackup({
      app: 'margin',
      format: 2,
      libraryExtras: {
        'margin:feed-library:42': { stars: ['1'] },
        'margin:player:99': { rate: 1.5 },
        'margin:app-auth': { token: 'secret' },
      },
    })!;
    expect(Object.keys(data.libraryExtras ?? {})).toEqual(['margin:feed-library:42', 'margin:player:99']);
    const plan = planBackup(data, { settings: DEFAULTS, activity: {}, wallpaperIds: [] });
    expect(plan.extraCount).toBe(2);
  });

  it('预览列出实际变化，已有壁纸只跳过不覆盖', () => {
    const data = sanitizeBackup({
      app: 'margin', format: 2,
      settings: { ...DEFAULTS, theme: 'dark' },
      activity: { '2026-12-01': { s: 60 }, '2026-12-02': { s: 120 } },
      wallpapers: [
        { id: 'existing', title: '已有', kind: 'image', source: 'upload', mime: 'image/webp', size: 1, inRotation: true, addedAt: 1 },
        { id: 'new-one', title: '新增', kind: 'image', source: 'upload', mime: 'image/webp', size: 1, inRotation: true, addedAt: 1 },
      ],
    })!;
    const plan = planBackup(data, {
      settings: DEFAULTS,
      activity: { '2026-12-01': { s: 30 }, '2026-11-30': { s: 60 } },
      wallpaperIds: ['existing'],
    });
    expect(plan).toMatchObject({ changedSettings: ['theme'], newDays: 1, mergedDays: 1, newWallpapers: 1, existingWallpapers: 1, extraCount: 0 });
  });
});
