import { h, icon, ICONS } from '../dom';

export function libraryDialog(root: HTMLElement, name: string) {
  const title = h('strong', {}, name);
  const tools = h('div', { class: 'lib-tools' });
  const body = h('div', { class: 'lib-body' });
  const status = h('div', { role: 'status', class: 'lib-status' });
  const dialog = h('dialog', { class: 'lib-dialog', 'aria-label': name },
    h('div', { class: 'lib-head' }, title, h('button', { type: 'button', title: '关闭', 'aria-label': '关闭', onclick: () => dialog.close() }, icon(ICONS.close))),
    tools, body, status);
  dialog.onclose = () => dialog.remove();
  dialog.onkeydown = e => e.stopPropagation();
  (root.closest('.app') ?? root).append(dialog);
  dialog.showModal();
  return { dialog, tools, body, status };
}
