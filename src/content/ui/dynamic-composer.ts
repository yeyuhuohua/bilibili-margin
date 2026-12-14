/**
 * Dynamic post composer sheet: text + up to 9 images (pick / paste, uploaded one by one), publish with Ctrl/⌘+Enter;
 * on success calls back with the dyn id and toasts; controls locked while busy, draft preserved.
 */
import { publishDynamic, requireDynamicLogin, uploadDynamicImage, validateDynamicImage, type DynamicPicture } from '../api/dynamic-publish';
import { onPersonalDispose } from '../api/account';
import { h, icon, ICONS } from '../dom';
import { createSheet, type Sheet } from './sheet';
import { decorateSendButton } from './send-button';
import { toast } from './controls';
import { commentEmojiTools } from './comment-tools';

const DRAFT_KEY = 'margin:dyn-draft';

function readDraft(): string {
  try { return (localStorage.getItem(DRAFT_KEY) || '').slice(0, 2000); }
  catch { return ''; }
}

function writeDraft(value: string): void {
  try {
    if (value.trim()) localStorage.setItem(DRAFT_KEY, value.slice(0, 2000));
    else localStorage.removeItem(DRAFT_KEY);
  } catch { /* ignore storage errors */ }
}

export function createDynamicComposer(app: HTMLElement, onPublished: (id: string) => void): Sheet {
  const sheet = createSheet({ title: '发动态', eyebrow: 'New post', width: 600 });
  sheet.el.classList.add('dynamic-composer');
  const text = h('textarea', { class: 'dc-text', rows: '6', maxlength: '2000', placeholder: '有什么想分享的？（支持粘贴或拖拽图片）', 'aria-label': '动态内容' }) as HTMLTextAreaElement;
  const pictures = h('div', { class: 'dc-pictures' });
  const status = h('p', { class: 'dc-status', role: 'status' });
  const file = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/gif', multiple: '', hidden: '', 'aria-label': '添加动态图片' });
  const add = h('button', { type: 'button', class: 'ghost', onclick: () => file.click() }, icon(ICONS.image), '图片');
  const emojiTools = commentEmojiTools(text, (msg) => { status.textContent = msg; });
  emojiTools.emoji.classList.remove('small');
  const count = h('span', { class: 'dc-count' }, '0/2000');
  const send = h('button', { type: 'button', class: 'dc-send', disabled: '' }, '发布');
  sheet.body.append(text, pictures, emojiTools.panel, status, h('div', { class: 'dc-tools' }, add, emojiTools.emoji, count, send), file);
  app.append(sheet.el); decorateSendButton(send);
  type Image = { file: File; preview: string; uploaded?: DynamicPicture };
  const images: Image[] = [];
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let busy = false, focusFrame = 0;
  const clearImages = () => {
    for (const image of images) URL.revokeObjectURL(image.preview);
    images.length = 0;
  };
  const savedDraft = readDraft();
  if (savedDraft) {
    text.value = savedDraft;
    status.textContent = '已恢复上次草稿';
  }
  const sync = () => {
    count.textContent = `${text.value.length}/2000${images.length ? ` · ${images.length}/9 张` : ''}`;
    send.disabled = busy || (!text.value.trim() && !images.length);
    add.disabled = busy || images.length >= 9;
    emojiTools.emoji.disabled = busy;
    text.readOnly = busy;
    sheet.el.querySelector<HTMLButtonElement>('.sheet-x')!.disabled = busy;
    sheet.el.querySelector<HTMLElement>('.scrim')!.style.pointerEvents = busy ? 'none' : '';
    sheet.el.querySelectorAll<HTMLButtonElement>('.dc-remove').forEach(button => { button.disabled = busy; });
  };
  const render = () => {
    pictures.replaceChildren(...images.map((item, index) => h('div', { class: 'dc-picture' },
      h('img', { src: item.preview, alt: `待发布图片 ${index + 1}`, decoding: 'async' }),
      h('button', { type: 'button', class: 'dc-remove', 'aria-label': `移除图片 ${index + 1}`, onclick: () => {
        if (busy) return; const at = images.indexOf(item); if (at < 0) return;
        images.splice(at, 1); URL.revokeObjectURL(item.preview); render(); add.focus();
      } }, icon(ICONS.close)))));
    sync();
  };
  const addFiles = (files: File[]) => {
    if (busy || signal.aborted || !files.length) return;
    if (images.length + files.length > 9) { status.textContent = '最多添加 9 张图片'; return; }
    try { files.forEach(validateDynamicImage); } catch (error) { status.textContent = (error as Error).message; return; }
    for (const selected of files) images.push({ file: selected, preview: URL.createObjectURL(selected) });
    status.textContent = ''; render();
  };
  file.addEventListener('change', () => { addFiles([...file.files ?? []]); file.value = ''; });
  text.addEventListener('input', () => {
    writeDraft(text.value);
    if (status.textContent === '已恢复上次草稿') status.textContent = '';
    sync();
  });
  text.addEventListener('paste', event => {
    const pasted = [...event.clipboardData?.files ?? []];
    if (pasted.length) { event.preventDefault(); addFiles(pasted); }
  });
  let dragDepth = 0;
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types && [...e.dataTransfer.types].includes('Files');
  sheet.body.addEventListener('dragenter', (event) => {
    if (busy || !hasFiles(event)) return;
    event.preventDefault();
    dragDepth++;
    sheet.body.classList.add('dc-drag');
  });
  sheet.body.addEventListener('dragover', (event) => {
    if (busy || !hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  });
  sheet.body.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) sheet.body.classList.remove('dc-drag');
  });
  sheet.body.addEventListener('drop', (event) => {
    dragDepth = 0;
    sheet.body.classList.remove('dc-drag');
    const dropped = [...(event.dataTransfer?.files ?? [])];
    if (!dropped.length) return;
    event.preventDefault();
    addFiles(dropped);
  });
  text.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) { event.preventDefault(); send.click(); }
  });
  sheet.el.addEventListener('keydown', event => { if (busy && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); } });
  send.addEventListener('click', async () => {
    if (busy || send.disabled || signal.aborted) return;
    emojiTools.close();
    busy = true; sync(); status.textContent = '正在确认登录状态…';
    try {
      await requireDynamicLogin();
      if (signal.aborted) return;
      for (const [index, image] of images.entries()) {
        status.textContent = `正在上传图片 ${index + 1}/${images.length}…`;
        image.uploaded ??= await uploadDynamicImage(image.file);
        if (signal.aborted) return;
      }
      status.textContent = '正在发布…';
      const id = await publishDynamic(text.value, images.map(item => item.uploaded!));
      if (signal.aborted) return;
      text.value = ''; writeDraft(''); clearImages(); render();
      status.textContent = ''; busy = false; sync(); sheet.close(); toast(app, '动态已发布'); onPublished(id);
    } catch (error) { if (!signal.aborted) status.textContent = (error as Error).message || '发布失败，草稿已保留'; }
    finally { busy = false; if (!signal.aborted) sync(); }
  });
  sync();
  const open = sheet.open;
  sheet.open = () => {
    if (signal.aborted) return;
    open();
    cancelAnimationFrame(focusFrame);
    focusFrame = requestAnimationFrame(() => { if (sheet.isOpen()) text.focus({ preventScroll: true }); });
  };
  const close = sheet.close;
  sheet.close = () => { emojiTools.close(); close(); };
  const dispose = () => {
    lifetime.abort();
    sheet.close();
    cancelAnimationFrame(focusFrame);
    clearImages();
  };
  onPersonalDispose(dispose, { once: true, signal });
  addEventListener('pagehide', e => { if (!e.persisted) dispose(); }, { signal });
  return sheet;
}
