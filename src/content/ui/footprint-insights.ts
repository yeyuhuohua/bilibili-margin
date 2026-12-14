import { type Activity } from '../../shared/activity';
import { summarizeActivity } from '../../shared/activity-insights';
import { h } from '../dom';

function duration(seconds: number): string {
  if (seconds > 0 && seconds < 60) return '不到 1 分钟';
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds % 3600 / 60);
  return hours ? `${hours} 小时 ${minutes} 分` : `${minutes} 分钟`;
}

function bar(value: number, max: number): HTMLElement {
  const percent = max > 0 ? Math.min(100, 100 * value / max) : 0;
  return h('span', { class: 'fp-insight-bar', 'aria-hidden': 'true', style: `--fp-bar-width:${percent}%` });
}

function comparison(currentLabel: string, current: number, priorLabel: string, previous: number): HTMLElement {
  const max = Math.max(current, previous);
  const change = previous ? Math.round((current - previous) / previous * 100) : null;
  return h('div', { class: 'fp-insight-comparison' },
    h('div', { class: 'fp-insight-period fp-insight-period-current' },
      h('span', {}, currentLabel), h('b', {}, duration(current)),
      change === null ? null : h('span', { class: 'fp-insight-trend',
        'aria-label': `较${priorLabel}${change === 0 ? '持平' : `${change > 0 ? '增加' : '减少'} ${Math.abs(change)}%`}`,
      }, change === 0 ? '持平' : `${change > 0 ? '↑' : '↓'} ${Math.abs(change)}%`)),
    bar(current, max),
    h('div', { class: 'fp-insight-period' }, h('span', {}, priorLabel), h('b', {}, duration(previous))),
    bar(previous, max));
}

function ranking(title: string, empty: string, items: { label: string; seconds: number }[]): HTMLElement {
  const max = items[0]?.seconds ?? 0;
  return h('div', { class: 'fp-insight-ranking' }, h('h4', {}, title), items.length
    ? h('ul', {}, ...items.map(({ label, seconds }) => h('li', {},
      h('span', { class: 'fp-insight-label' }, label), h('b', {}, duration(seconds)), bar(seconds, max))))
    : h('p', { class: 'fp-insight-empty' }, empty));
}

export function createFootprintInsights(data: Activity, now = new Date()): HTMLElement {
  const summary = summarizeActivity(data, now);
  const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
  const hours = summary.hours.map(({ hour, seconds }) => ({ label: `${hourLabel(hour)}–${hourLabel((hour + 1) % 24)}`, seconds }));
  const topics = summary.topics.map(({ name, seconds }) => ({ label: name, seconds }));
  return h('div', { class: 'fp-insights-body' },
    h('div', { class: 'fp-insight-totals' }, h('h4', {}, '同期时长对比'),
      h('div', { class: 'fp-insight-periods' },
        comparison('本周', summary.week, '上周', summary.previousWeek),
        comparison('本月', summary.month, '上月', summary.previousMonth))),
    ranking('常用时段', '暂无分时记录', hours),
    ranking('UP 主与分区', '暂无 UP 主或分区记录', topics),
    h('p', { class: 'fp-insight-note' }, '仅统计本机记录，周月时长含历史估算，不用于时长提醒。'));
}
