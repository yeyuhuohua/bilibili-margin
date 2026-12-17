import { dayKey, hhmm, type Activity } from '../../shared/activity';
import { secondsOf } from '../footprint/store';
import { historyList, type Cursor } from '../api/history';
import { h, icon, ICONS } from '../dom';
import { libraryDialog } from './library-dialog';

export function openDay(root: HTMLElement, date: string) {
  const { dialog, body, status } = libraryDialog(root, date + ' · 观看历史');
  let cursor: Cursor | null = null;
  const seen = new Set<string>();
  const more = h('button', { type: 'button', onclick: () => void load() }, '继续读取');
  async function load() {
    status.textContent = '正在查找当天记录…';
    try {
      for (let n = 0; n < 5 && dialog.open; n++) {
        const page = await historyList('archive', cursor);
        let end = !page.cursor || JSON.stringify(page.cursor) === JSON.stringify(cursor);
        cursor = page.cursor;
        for (const item of page.list) {
          const when = new Date(item.viewAt * 1000);
          const key = dayKey(when);
          if (key < date) end = true;
          if (key !== date || !item.url || seen.has(item.url)) continue;
          seen.add(item.url);
          body.append(h('div', { class: 'lib-row' }, h('a', { href: item.url, target: '_blank' },
            item.title, h('small', {}, item.author)), hhmm(when)));
        }
        if (end) {
          status.textContent = seen.size ? '共 ' + seen.size + ' 条可用记录' : 'B 站未返回当天的视频记录';
          return;
        }
      }
      status.replaceChildren(more);
    } catch { status.replaceChildren('读取失败，请检查登录状态。', more); }
  }
  void load();
}

import { exportFile } from './study';
export function openReport(root: HTMLElement, activity: Activity) {
  const { tools, body, status } = libraryDialog(root, '观看报告');
  const now = dayKey(new Date());
  const dates = [...Object.keys(activity).filter(key => key <= now), now];
  const periods = [...new Set(dates.flatMap(key => [key.slice(0, 7), key.slice(0, 4)]))].sort().reverse();
  const pick = h('select', { 'aria-label': '报告周期' }, ...periods.map(value =>
    h('option', { value }, value.length === 4 ? value + ' 年报' : value + ' 月报')));
  const canvas = h('canvas', { width: 1200, height: 1220, role: 'img' });
  const ctx = canvas.getContext('2d')!;
  const insights = h('div');
  const rows = () => Object.entries(activity).filter(([key])=>key.startsWith(pick.value) && key<=now).sort(([a],[b])=>a.localeCompare(b));
  function draw() {
    const key = pick.value;
    const [year, month] = key.split('-').map(Number);
    const daily: number[] = [], hourly = Array(24).fill(0) as number[];
    const topics = new Map<string, number>();
    const start = new Date(year, (month || 1) - 1, 1);
    for (let d = start; dayKey(d).startsWith(key) && dayKey(d) <= now; d.setDate(d.getDate() + 1)) {
      const record = activity[dayKey(d)];
      daily.push(secondsOf(record));
      record?.hours?.forEach((s, i) => { hourly[i] += s; });
      for (const [name, seconds] of Object.entries(record?.topics ?? {})) topics.set(name, (topics.get(name) ?? 0) + seconds);
    }
    const total = daily.reduce((sum, s) => sum + s, 0);
    const duration = (s: number) => s < 3600 ? (s > 0 && s < 60 ? '不到 1 分钟' : Math.floor(s / 60) + ' 分钟')
      : Math.floor(s / 3600) + ' 小时 ' + Math.floor(s % 3600 / 60) + ' 分';
    const ink = '#182737', muted = '#506576', accent = '#0089ba';
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.fillStyle = '#f6fafb'; ctx.fillRect(0, 0, 600, 610);
    function label(text: string, x: number, y: number, size = 14, color = ink, width = 540) {
      ctx.fillStyle = color; ctx.font = (size >= 16 ? '600 ' : '') + size + 'px sans-serif';
      ctx.fillText(text, x, y, width);
    }
    label('映间   /   ' + key + (month ? ' 月报' : ' 年报'), 24, 36, 15, accent);
    label(duration(total) + '   ·   ' + daily.filter(v => v >= 60).length + ' 天', 24, 78, 26);
    function chart(title: string, values: number[], top: number, ticks: string[], color: string) {
      const max = Math.max(...values, 0);
      label(title, 24, top, 16);
      label(max ? '峰值  ' + duration(max) : '暂无记录', 410, top, 13, muted);
      const unit = 552 / values.length;
      ctx.fillStyle = '#dce6eb'; ctx.fillRect(24, top + 86, 552, 1);
      ctx.fillStyle = color;
      values.forEach((value, i) => {
        const height = value / (max || 1) * 68;
        ctx.fillRect(24 + unit * i, top + 86 - height, Math.max(1, unit * .76), height);
      });
      ticks.forEach((text, i) => label(text, 24 + i * 519 / (ticks.length - 1), top + 105, 12, muted));
    }
    chart('每日时长', daily, 119, ['1' + (month ? ' 日' : ' 月'), month ? daily.length + ' 日' : (new Date(year, 0, daily.length).getMonth() + 1) + ' 月'], accent);
    chart('24 小时分布', hourly, 263, ['0 时', '6 时', '12 时', '18 时', '23 时'], '#128674');
    for (const [prefix, x] of [['UP:', 24], ['分区:', 310]] as const) {
      const rows = [...topics].filter(([name]) => name.startsWith(prefix)).sort((a,b) => b[1]-a[1]);
      const sum = rows.reduce((total, [,s]) => total + s, 0);
      label(x === 24 ? '常看 UP 主' : '分区占比', x, 412, 16);
      if (!sum) label('暂无记录', x, 446, 14, muted);
      rows.slice(0, 5).forEach(([name, s], i) => {
        label(name.slice(prefix.length), x, 444 + i * 28, 14, ink, 150);
        label(x === 24 ? duration(s) : (100 * s / sum).toFixed(1) + '%', x + 158, 444 + i * 28, 13, muted, 103);
      });
    }
    label('总时长含历史估算，小时和偏好仅统计本机可识别记录。', 24, 591, 12, muted);
    canvas.setAttribute('aria-label', key + ' 观看报告，' + duration(total));
    const prior = month ? dayKey(new Date(year,month-2,1)).slice(0,7) : String(year-1);
    const previous = new Map<string, number>();
    for (const [date, entry] of Object.entries(activity)) {
      if (date.startsWith(prior)) for(const [name, seconds] of Object.entries(entry.topics??{})) previous.set(name,(previous.get(name)??0)+seconds);
    }
    const average=(weekend:boolean)=>{
      const days=daily.filter((_,i)=>[0,6].includes(new Date(year,(month||1)-1,i+1).getDay())===weekend);
      return days.length?duration(days.reduce((sum,v)=>sum+v,0)/days.length):'暂无记录';
    };
    const peak = daily.indexOf(Math.max(...daily));
    insights.replaceChildren(h('div',{class:'lib-row'},'周一至周五日均 '+average(false),'周末日均 '+average(true)));
    if(total) insights.append(h('div',{class:'lib-row'},'最长观看日 '+dayKey(new Date(year,(month||1)-1,peak+1)),duration(daily[peak])));
    const authors=[...topics].filter(([name])=>name.startsWith('UP:')).sort((a,b)=>b[1]-a[1]).slice(0,5);
    if(authors.length)insights.append(h('strong',{},'常看 UP 主 · 对比 '+prior));
    for(const [name,sec] of authors){
      const diff=sec-(previous.get(name)??0);
      insights.append(h('div',{class:'lib-row'},name.slice(3),duration(sec),previous.has(name)?(diff===0?'持平':(diff>0?'+':'−')+duration(Math.abs(diff))):'上期无记录'));
    }
  }
  pick.onchange = draw;
  tools.append(pick, h('button', { type: 'button', onclick: () => {
    const name = 'margin-' + pick.value + '.png';
    canvas.toBlob(blob => {
      if (!blob) { status.textContent = '图片生成失败'; return; }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = url; link.download = name; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    });
  } }, icon(ICONS.download), '导出图片'));
  tools.append(h('button',{onclick:()=>exportFile('margin-'+pick.value+'.csv','\uFEFF日期,时长（秒）\r\n'+rows().map(([key,v])=>key+','+secondsOf(v)).join('\r\n'),'text/csv')},'CSV'),
    h('button',{onclick:()=>exportFile('margin-'+pick.value+'.json',JSON.stringify(Object.fromEntries(rows()),null,2),'application/json')},'JSON'));
  body.append(canvas,insights); draw();
}
