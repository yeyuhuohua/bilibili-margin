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

export function askText(root: HTMLElement, name: string, options: {
  action: string; initial?: string; maxLength?: number; multiline?: boolean; placeholder?: string;
}): Promise<string | null> {
  const { dialog, body } = libraryDialog(root, name);
  dialog.classList.add('lib-prompt');
  const field = options.multiline ? h('textarea', { rows: 5 }) : h('input', { type: 'text', autocomplete: 'off' });
  field.setAttribute('aria-label', name);
  field.value = options.initial ?? '';
  field.placeholder = options.placeholder ?? '';
  if (options.maxLength) field.maxLength = options.maxLength;
  const submit = h('button', { type: 'submit' }, options.action);
  const form = h('form', {}, field, h('div', { class: 'lib-prompt-actions' },
    h('button', { type: 'button', onclick: () => dialog.close() }, '取消'), submit));
  form.onsubmit = event => { event.preventDefault(); dialog.close('submit'); };
  body.append(form);
  field.focus();
  field.select();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'submit' ? field.value : null), { once: true });
  });
}
