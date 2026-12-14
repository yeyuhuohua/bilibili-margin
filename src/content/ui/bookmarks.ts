import { BOOKMARKS_KEY, cleanBookmarks, loadBookmarks, type VideoBookmark } from '../../shared/video-bookmarks';
import { h, icon, ICONS, fmtDuration } from '../dom';
import { libraryDialog } from './library-dialog';

function currentPart() {
  const url = new URL(location.href);
  const video = url.pathname.match(/\/(BV[\w]{10}|av\d+|ep\d+)(?:\/|$)/)?.[1] || url.searchParams.get('bvid') || '';
  return { video, page: Math.max(1, Math.floor(Number(url.searchParams.get('p')) || 1)) };
}

export async function openBookmarks(root: HTMLElement, player: () => HTMLVideoElement | null | undefined) {
  const { dialog, tools, body, status } = libraryDialog(root, '时间点书签');
  const { video, page } = currentPart(), time = player()?.currentTime;
  const second = Math.floor(time || 0);
  const note = h('input', { type: 'text', maxlength: 300, placeholder: '备注（可选）', 'aria-label': '书签备注' });
  const save = h('button', { type: 'button', disabled: !video || time === undefined }, icon(ICONS.plus), '保存 ' + fmtDuration(second));
  tools.append(note, save);
  function matches(item: VideoBookmark) { return item.video === video && item.page === page && item.second === second; }
  const failed = () => { status.textContent = '书签读写失败，请重试'; };
  async function render() {
    const rows = await loadBookmarks();
    note.value = rows.find(matches)?.note ?? '';
    status.textContent = rows.length ? '共 ' + rows.length + ' 个书签' : '暂无书签';
    body.replaceChildren(...rows.map(item => {
      const part = item.video.startsWith('ep') ? '/bangumi/play/' : '/video/';
      const href = 'https://www.bilibili.com' + part + item.video + '?p=' + item.page + '&t=' + item.second;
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
          const next = (await loadBookmarks()).filter(mark => mark.video !== item.video || mark.page !== item.page || mark.second !== item.second);
          await chrome.storage.local.set({ [BOOKMARKS_KEY]: next }); await render();
        } catch { failed(); }
      } }, icon(ICONS.close)));
    }));
  }
  const title = document.querySelector('h1')?.textContent || document.title;
  save.onclick = async () => {
    save.disabled = true;
    try {
      const next = cleanBookmarks([...(await loadBookmarks()), { video, page, second, title, note: note.value.trim(), updated: Date.now() }]);
      if (!next.some(matches)) throw new Error();
      await chrome.storage.local.set({ [BOOKMARKS_KEY]: next }); await render(); status.textContent = '书签已保存';
    } catch { failed(); } finally { save.disabled = false; }
  };
  note.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) save.click(); };
  note.focus(); await render().catch(failed);
}
