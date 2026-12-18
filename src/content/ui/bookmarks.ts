import { BOOKMARKS_KEY, cleanBookmarks, loadBookmarks, type VideoBookmark } from '../../shared/video-bookmarks';
import { h, icon, ICONS, fmtDuration } from '../dom';
import { libraryScope } from '../library-scope';
import { getJSON } from '../api/http';
import { studyTools, exportFile, type LoopControl } from './study';
import { libraryDialog } from './library-dialog';

function currentPart() {
  const url = new URL(location.href);
  const video = url.pathname.match(/\/(BV[\w]{10}|av\d+|ep\d+)(?:\/|$)/)?.[1] || url.searchParams.get('bvid') || '';
  return { video, page: Math.max(1, Math.floor(Number(url.searchParams.get('p')) || 1)) };
}

export async function openBookmarks(root: HTMLElement, player: () => HTMLVideoElement | null | undefined, loop: LoopControl) {
  const { dialog, tools, body, status } = libraryDialog(root, '时间点书签');
  const { video, page } = currentPart(), time = player()?.currentTime;
  const second = Math.floor(time || 0);
  let key: string;
  try { key = BOOKMARKS_KEY + await libraryScope(); }
  catch { status.textContent = '请登录后使用独立资料库'; return; }
  const load = () => loadBookmarks(key);
  const note = h('input', { type: 'text', maxlength: 300, placeholder: '备注（可选）', 'aria-label': '书签备注' });
  const save = h('button', { type: 'button', disabled: !video || time === undefined }, icon(ICONS.plus), '保存 ' + fmtDuration(second));
  const search = h('input', {type:'search',placeholder:'搜索标题、备注、#标签', 'aria-label':'搜索视频笔记'});
  const filter = h('select',{'aria-label':'书签范围'},h('option',{value:'all'},'所有视频'),h('option',{value:'current'},'当前视频'));
  const download = h('button', {type:'button',title:'导出 Markdown'},icon(ICONS.download),'Markdown');
  tools.append(note, save);
  const v = player();
  const timeline=h('div',{class:'mark-track',role:'group','aria-label':'本集书签'});
  if(v) tools.after(timeline,studyTools(v,video,page,dialog,status,loop));
  if (/^BV[0-9a-zA-Z]{10}$/.test(video)) {
    const parts = h('button',{type:'button'},'分集');
    const panel = h('div',{hidden:true,class:'study-parts'});
    tools.append(parts);timeline.after(panel);
    parts.onclick=async()=>{
      if(panel.childElementCount) {panel.hidden=!panel.hidden;return;}
      parts.disabled=true;
      const partKey = 'margin:parts'+key.slice(BOOKMARKS_KEY.length)+':'+video;
      try {
        const { pages } = await getJSON<{ pages: { part: string; duration?: number }[] }>('/x/web-interface/view', { bvid: video });
        if (!pages?.length || pages.length === 1) { status.textContent = '当前视频没有更多分集'; return; }
        const watched = new Set((await chrome.storage.local.get(partKey))[partKey] as number[] | undefined);
        const href = (p: number) => 'https://www.bilibili.com/video/' + video + '?p=' + p;
        const summary = h('small', { class: 'study-parts-summary' });
        const next = h('a', { class: 'ghost small' });
        const update = () => {
          const unseen = pages.map((_, i) => i + 1).filter(p => p !== page && !watched.has(p));
          const p = unseen.find(i => i > page) ?? unseen[0];
          next.hidden = !p;
          if (p) { next.href = href(p); next.textContent = '下一未看 · P' + p; }
          const doneCount = pages.filter((_, i) => watched.has(i + 1)).length;
          let totalSec = 0, doneSec = 0;
          for (const [i, item] of pages.entries()) {
            const sec = Number(item.duration);
            if (Number.isFinite(sec) && sec > 0) {
              totalSec += sec;
              if (watched.has(i + 1)) doneSec += sec;
            }
          }
          const pct = Math.round((totalSec > 0 ? doneSec / totalSec : doneCount / pages.length) * 100);
          summary.textContent = totalSec > 0
            ? `已看 ${doneCount}/${pages.length} 集（${pct}%）· 剩余 ${fmtDuration(Math.max(0, Math.round(totalSec - doneSec)))} / 总 ${fmtDuration(Math.round(totalSec))}`
            : `已看 ${doneCount}/${pages.length} 集（${pct}%）`;
        };
        panel.append(h('div', { class: 'lib-tools' }, summary, next));
        pages.forEach((part, i) => {
          const p = i + 1, box = h('input', { type: 'checkbox', 'aria-label': 'P' + p + ' 已看' });
          box.checked = watched.has(p);
          box.onchange = async () => {
            if (box.checked) watched.add(p); else watched.delete(p);
            update();
            try { await chrome.storage.local.set({ [partKey]: [...watched] }); }
            catch { status.textContent = '分集记录保存失败'; }
          };
          const durText = Number(part.duration) > 0 ? ` (${fmtDuration(Math.round(Number(part.duration)))})` : '';
          panel.append(h('div', { class: 'lib-row' }, h('a', { href: href(p) }, (page === p ? '当前 · ' : '') + 'P' + p + ' ' + part.part + durText),
            h('label', {}, box, ' 已看')));
        });
        update(); panel.hidden = false;
      } catch { status.textContent = '分集加载失败'; } finally { parts.disabled = false; }
    };
  }
  body.before(h('div',{class:'lib-tools'},search,filter,download));
  search.oninput = filter.onchange = () => void render(false).catch(failed);
  function matches(item: VideoBookmark) { return item.video === video && item.page === page && item.second === second; }
  const failed = () => { status.textContent = '书签读写失败，请重试'; };
  async function render(refreshNote = true) {
    const all = await load();
    timeline.replaceChildren();
    if(v && Number.isFinite(v.duration) && v.duration>0) {
      for (const mark of all.filter(m=>m.video===video && m.page===page)) {
        const label=fmtDuration(mark.second)+' '+mark.note;
        const tick=h('button',{type:'button',title:label,'aria-label':label,onclick:()=>{
          v.currentTime=mark.second;dialog.close();
        }});
        tick.style.left=Math.min(100,mark.second/v.duration*100)+'%';
        timeline.append(tick);
      }
    }
    timeline.hidden=!timeline.childElementCount;
    const rows = all.filter(item => (filter.value === 'all' || item.video === video) &&
      [item.video,item.title,item.note].join(' ').toLowerCase().includes(search.value.trim().toLowerCase()));
    if (refreshNote) note.value = all.find(matches)?.note ?? '';
    const url = (m:VideoBookmark) => 'https://www.bilibili.com/'+(m.video.startsWith('ep')?'bangumi/play/':'video/')+m.video+'?p='+m.page+'&t='+m.second;
    download.disabled = !rows.length;
    download.onclick = () => {
      const safe = (s:string) => s.replace(/[<>\\[\]()_*#`]/g, c=>'\\'+c);
      exportFile('视频笔记.md',rows.map(m=>'- ['+fmtDuration(m.second)+']('+url(m)+') '+safe(m.title)+' · P'+m.page+' '+safe(m.note)).join('\n'),'text/markdown');
    };
    status.textContent = rows.length ? '共 ' + rows.length + ' 个书签' : '暂无书签';
    body.replaceChildren(...rows.map(item => {
      const href = url(item);
      const link = h('a', { href, target: '_blank' }, fmtDuration(item.second) + ' · ' + (item.note || item.title),
        h('small', {}, item.title + ' · P' + item.page));
      link.onclick = e => {
        const current = currentPart(), target = player();
        if (!target || current.video !== item.video || current.page !== item.page) return;
        e.preventDefault(); target.currentTime = item.second; dialog.close();
      };
      return h('div', { class: 'lib-row' }, link, h('button', { type: 'button', title: '删除书签', 'aria-label': '删除书签', onclick: async () => {
        if (!confirm('删除此书签？')) return;
        try {
          const next = (await load()).filter(mark => mark.video !== item.video || mark.page !== item.page || mark.second !== item.second);
          await chrome.storage.local.set({ [key]: next }); await render();
        } catch { failed(); }
      } }, icon(ICONS.close)));
    }));
  }
  const title = document.querySelector('h1')?.textContent || document.title;
  save.onclick = async () => {
    save.disabled = true;
    try {
      const next = cleanBookmarks([...(await load()), { video, page, second, title, note: note.value.trim(), updated: Date.now() }]);
      if (!next.some(matches)) throw new Error();
      await chrome.storage.local.set({ [key]: next }); await render(); status.textContent = '书签已保存';
    } catch { failed(); } finally { save.disabled = false; }
  };
  note.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) save.click(); };
  note.focus(); await render().catch(failed);
}
