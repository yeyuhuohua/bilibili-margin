import { dayKey, type Activity } from './activity';
import { secondsOf } from '../content/footprint/store';

export interface ActivitySummary {
  week: number;
  previousWeek: number;
  month: number;
  previousMonth: number;
  hours: { hour: number; seconds: number }[];
  topics: { name: string; seconds: number }[];
}

function sumRange(data: Activity, start: Date, end: Date): number {
  let total = 0;
  for (let at = new Date(start); at <= end; at.setDate(at.getDate() + 1)) total += secondsOf(data[dayKey(at)]);
  return total;
}

export function summarizeActivity(data: Activity, now = new Date()): ActivitySummary {
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const weekStart = new Date(today); weekStart.setDate(today.getDate() - (today.getDay() + 6) % 7);
  const previousWeekStart = new Date(weekStart); previousWeekStart.setDate(weekStart.getDate() - 7);
  const previousWeekEnd = new Date(today); previousWeekEnd.setDate(today.getDate() - 7);
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const previousMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const previousMonthEnd = new Date(today.getFullYear(), today.getMonth(), 0);
  previousMonthEnd.setDate(Math.min(today.getDate(), previousMonthEnd.getDate()));
  const hours = Array.from({ length: 24 }, () => 0), topics: Record<string, number> = {};
  for (const record of Object.values(data)) {
    record.hours?.forEach((seconds, hour) => { if (hour >= 0 && hour < 24 && Number.isFinite(seconds)) hours[hour] += seconds; });
    for (const [name, seconds] of Object.entries(record.topics ?? {})) if (Number.isFinite(seconds)) topics[name] = (topics[name] ?? 0) + seconds;
  }
  return {
    week: sumRange(data, weekStart, today),
    previousWeek: sumRange(data, previousWeekStart, previousWeekEnd),
    month: sumRange(data, monthStart, today),
    previousMonth: sumRange(data, previousMonthStart, previousMonthEnd),
    hours: hours.map((seconds, hour) => ({ hour, seconds })).filter(item => item.seconds > 0).sort((a, b) => b.seconds - a.seconds).slice(0, 5),
    topics: Object.entries(topics).map(([name, seconds]) => ({ name, seconds })).sort((a, b) => b.seconds - a.seconds).slice(0, 8),
  };
}
