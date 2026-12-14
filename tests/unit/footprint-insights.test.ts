import { describe, expect, it } from 'vitest';
import { applyBeat, mergeActivity, sanitizeActivity, SLOT, type Activity } from '../../src/shared/activity';
import { summarizeActivity } from '../../src/shared/activity-insights';

describe('足迹细分统计', () => {
  it('按相同星期进度对比，月底不会计入前月之外的记录', () => {
    const result = summarizeActivity({
      '2026-03-31': { s: 120 }, '2026-03-23': { s: 100 }, '2026-03-25': { s: 150 },
      '2026-02-28': { s: 300 }, '2026-03-01': { s: 60 },
    }, new Date(2026, 2, 31));
    expect(result).toMatchObject({ week: 120, previousWeek: 100, previousMonth: 300 });
  });
  it('心跳按本地小时和 UP／分区记录，重复时间片不重复累计', () => {
    const from = new Date(2026, 11, 14, 9, 0, 0).getTime(), to = from + SLOT;
    const activity: Activity = {}, slots: Record<string, number[]> = {};
    expect(applyBeat(activity, slots, from, to, ['UP:测试作者', '分区:科技'])).toBe(15);
    const day = activity['2026-12-14'];
    expect(day.hours?.[9]).toBe(15);
    expect(day.topics).toEqual({ 'UP:测试作者': 15, '分区:科技': 15 });
    expect(applyBeat(activity, slots, from, to, ['UP:测试作者'])).toBe(0);
    expect(sanitizeActivity(activity)).toEqual(activity);
  });

  it('合并细分字段取各项最大值，不叠加重复备份', () => {
    const activity: Activity = { '2026-12-14': { s: 60, hours: [0, 30], topics: { 'UP:A': 30 } } };
    mergeActivity(activity, { '2026-12-14': { s: 60, hours: [0, 30], topics: { 'UP:A': 30 } } });
    expect(activity['2026-12-14'].hours?.[1]).toBe(30);
    expect(activity['2026-12-14'].topics?.['UP:A']).toBe(30);
  });

  it('汇总本周、上周、本月、上月和小时／主题排行', () => {
    const activity: Activity = {
      '2026-12-14': { s: 600, hours: [0, 0, 600], topics: { 'UP:A': 600 } },
      '2026-12-10': { s: 300, hours: [0, 0, 300] },
      '2026-12-01': { s: 200 },
      '2026-11-15': { s: 100 },
    };
    const result = summarizeActivity(activity, new Date('2026-12-14T12:00:00'));
    expect(result).toMatchObject({ week: 600, previousWeek: 0, month: 1100, previousMonth: 0 });
    expect(result.hours[0]).toEqual({ hour: 2, seconds: 900 });
    expect(result.topics[0]).toEqual({ name: 'UP:A', seconds: 600 });
  });
});
