import { guardTyping, h, icon, ICONS } from '../dom';
import { every } from '../sched';

// Keep the site's own episode nodes, click handlers, group switching and expand/collapse.
function enhance(pod: HTMLElement) {
  const search = h('input', { type: 'search', placeholder: '搜索本组视频', 'aria-label': '搜索本组视频' });
  const count = h('span', { role: 'status' });
  const locate = h('button', { type: 'button', title: '定位当前播放', 'aria-label': '定位当前播放' }, icon(ICONS.play));
  const tools = h('div', { class: 'margin-pod-tools' }, h('label', {}, icon(ICONS.search), search, count), locate);
  guardTyping(tools);
  let active: HTMLElement | null = null;
  let tab: HTMLElement | null = null;
  let menu: HTMLElement | null = null;
  let body: HTMLElement | null = null;
  let rows: { row: HTMLElement; title: string }[] = [];
  let frame = 0;
  const center = (box: HTMLElement, item: HTMLElement) => {
    const rect = item.getBoundingClientRect();
    box.scrollTop += rect.top - box.getBoundingClientRect().top - (box.clientHeight - rect.height) / 2;
  };
  const filter = () => {
    const term = search.value.trim().toLowerCase();
    let matched = 0;
    for (const { row, title } of rows) {
      const hide = !!term && !title.includes(term);
      row.toggleAttribute('data-margin-pod-hidden', hide);
      if (!hide) matched++;
    }
    const label = term ? matched ? matched + ' / ' + rows.length : '无匹配' : '';
    if (count.textContent !== label) count.textContent = label;
  };
  search.oninput = () => { filter(); if (body) body.scrollTop = 0; };
  locate.onclick = () => {
    search.value = ''; filter();
    if (body && active) center(body, active);
  };

  const resetMenu = () => {
    const slide = pod.querySelector<HTMLElement>('.pod-slide[data-margin-up]');
    slide?.removeAttribute('data-margin-up');
    slide?.style.removeProperty('--pod-room');
  };
  const positionMenu = () => {
    if (!menu) return;
    const slide = menu.closest<HTMLElement>('.pod-slide');
    if (!slide) return;
    const rect = slide.getBoundingClientRect();
    const below = innerHeight - rect.bottom - 24, above = rect.top - 104;
    const up = below < Math.min(260, menu.scrollHeight) && above > below;
    slide.toggleAttribute('data-margin-up', up);
    slide.style.setProperty('--pod-room', Math.max(80, Math.min(260, up ? above : below)) + 'px');
  };
  const sync = () => {
    frame = 0;
    const head = pod.querySelector<HTMLElement>('.video-pod__header');
    const amount = head?.querySelector('.amt')?.textContent?.match(/(\d+)\s*\/\s*(\d+)/);
    if (head && amount) head.style.setProperty('--pod-p', String(Math.min(1, +amount[1] / Math.max(1, +amount[2]))));
    else head?.style.removeProperty('--pod-p');

    const viewport = pod.querySelector<HTMLElement>('.slide-viewport');
    const selected = viewport?.querySelector<HTMLElement>('.slide-item.active') ?? null;
    const changed = selected !== tab;
    if (changed && viewport && selected) {
      const r = selected.getBoundingClientRect();
      viewport.scrollLeft += r.left - viewport.getBoundingClientRect().left - (viewport.clientWidth - r.width) / 2;
    }
    tab = selected;
    const trigger = pod.querySelector<HTMLElement>('.show-more-btn');
    if (trigger) trigger.setAttribute('aria-label', '全部分组');
    const popup = pod.querySelector<HTMLElement>('.pod-slide-more-dropdown');
    const open = popup?.getClientRects().length ? popup : null;
    if (menu !== open) {
      if (menu) resetMenu();
      menu = open;
      positionMenu();
      const current = menu?.querySelector<HTMLElement>('.slide-item.active');
      if (menu && current) center(menu, current);
    }

    body = pod.querySelector<HTMLElement>('.video-pod__body');
    const list = body?.querySelector<HTMLElement>(viewport ? '.video-pod__list' : '.video-pod__list.section');
    if (changed) search.value = '';
    rows = [...(list?.querySelectorAll<HTMLElement>('.pod-item') ?? [])].map(row => {
      const title = row.querySelector<HTMLElement>('.info .title, .title-txt');
      const text = title?.textContent?.trim() ?? '';
      if (title && title.title !== text) title.title = text;
      return { row, title: text.toLowerCase() };
    });
    if (!body || !rows.length) { tools.remove(); return; }
    const current = rows.find(({ row }) => row.matches('.active') || row.querySelector('.active'))?.row ?? null;
    if (active !== current) search.value = '';
    active = current;
    locate.disabled = !active;
    if (!tools.isConnected) body.before(tools);
    tools.hidden = rows.length < 6 && !search.value;
    filter();
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(sync); };
  const observer = new MutationObserver(records => {
    if (records.some(r => !tools.contains(r.target) && (r.attributeName !== 'style' ||
      (r.target as Element).matches('.pod-slide-more-panel,.pod-slide-more-dropdown')))) schedule();
  });
  observer.observe(pod, { childList: true, subtree: true, characterData: true, attributeFilter: ['class', 'hidden', 'style'] });
  window.addEventListener('resize', positionMenu);
  window.addEventListener('scroll', positionMenu, { passive: true });
  sync();
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    window.removeEventListener('resize', positionMenu);
    window.removeEventListener('scroll', positionMenu);
    resetMenu();
    tools.remove();
    for (const { row } of rows) row.removeAttribute('data-margin-pod-hidden');
  };
}

export function watchPod() {
  let last: HTMLElement | null = null, dispose: (() => void) | undefined;
  const stop = every(1000, () => {
    const pod = document.querySelector<HTMLElement>('.video-pod');
    if (pod === last) return;
    dispose?.();
    last = pod;
    dispose = pod ? enhance(pod) : undefined;
  }, { immediate: true });
  document.addEventListener('margin:page-dispose', () => { stop(); dispose?.(); }, { once: true });
}
