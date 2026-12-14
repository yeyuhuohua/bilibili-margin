import { allFolders, canManageFolder, folderEntries, removeFolderVideo, type Folder } from '../api/fav';
import { h } from '../dom';
import { libraryDialog } from './library-dialog';
import type { BiliId } from '../../shared/json';

interface Entry { folder: Folder; aid: BiliId; title: string; bvid?: string; author?: string }

export function organizeFavorites(root: HTMLElement, refresh: () => void) {
  const { dialog, body, tools, status } = libraryDialog(root, '搜索与整理');
  const query = h('input', { type: 'search', placeholder: '标题、UP 主或 BV 号', 'aria-label': '搜索我的所有收藏夹' });
  const view = h('select', { 'aria-label': '收藏类型' }, h('option', { value: 'all' }, '全部视频'),
    h('option', { value: 'repeat' }, '跨夹重复'), h('option', { value: 'invalid' }, '已失效'));
  const entries = new Map<string, Entry>();
  let progress = '', changed = false, limit = 60;
  function render() {
    const counts = new Map<string, number>();
    for (const item of entries.values()) counts.set(String(item.aid), (counts.get(String(item.aid)) || 0) + 1);
    const q = query.value.trim().toLowerCase();
    const rows = [...entries].filter(([,item]) => {
      if (view.value === 'repeat' && counts.get(String(item.aid))! < 2) return false;
      if (view.value === 'invalid' && item.bvid) return false;
      return [item.title, item.author, item.bvid, item.folder.title].join(' ').toLowerCase().includes(q);
    });
    if (view.value === 'repeat') rows.sort((a,b) => String(a[1].aid).localeCompare(String(b[1].aid)));
    status.textContent = progress + ' · 匹配 ' + rows.length + ' 条';
    body.replaceChildren(...rows.slice(0, limit).map(([id, item]) => {
      const title = item.bvid ? h('a', { href: 'https://www.bilibili.com/video/' + item.bvid, target: '_blank' }, item.title) : h('span', {}, '已失效 · ' + item.title);
      const remove = h('button', { type: 'button', onclick: async () => {
        if (!confirm('仅从「' + item.folder.title + '」移除「' + item.title + '」？')) return;
        remove.disabled = true;
        try {
          await removeFolderVideo(item.folder.id, item.aid);
          entries.delete(id); changed = true; render();
          if (!dialog.open) refresh();
        } catch { status.textContent = '移除失败，请重试'; remove.disabled = false; }
      } }, '移出此夹');
      return h('div', { class: 'lib-row' }, h('div', {}, title, h('small', {}, item.folder.title, ' · ', item.author || 'av' + item.aid)), remove);
    }));
    if (limit < rows.length) body.append(h('button', { onclick: () => { limit += 60; render(); } }, '显示更多'));
  }
  view.onchange = query.oninput = () => { limit = 60; render(); };
  dialog.addEventListener('close', () => { if (changed) refresh(); });
  tools.append(query, view);
  status.textContent = '正在读取我的收藏夹…';
  void (async () => {
    const data = await allFolders();
    if (!data) throw new Error('请先登录');
    for (const folder of data.list.filter(f => canManageFolder(f, data.mid))) {
      for (let page = 1; dialog.open; page++) {
        const { list, invalid, more } = await folderEntries(folder.id, page);
        if (!dialog.open) return;
        for (const v of [...list, ...invalid]) {
          if (!v.aid) continue;
          entries.set(folder.id + ':' + v.aid, { folder, aid: v.aid, title: v.title,
            ...('bvid' in v ? { bvid: v.bvid, author: v.author } : {}) });
        }
        progress = '已扫描 ' + entries.size + ' 条'; render();
        if (!more || page >= Math.max(1, Math.ceil(folder.count / 20))) break;
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      if (!dialog.open) return;
    }
    progress = data.complete ? '扫描完成' : '部分收藏夹未读取'; render();
  })().catch(() => { progress = '读取中断，仅显示已加载内容'; render(); });
}
