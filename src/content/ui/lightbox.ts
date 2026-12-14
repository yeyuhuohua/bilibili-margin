/**
 * Displays images from dynamics and private messages in a shared lightbox. Owns keyboard navigation,
 * image prefetch, and teardown in the host Shadow DOM.
 */
import { h, icon, ICONS, revealInContainer } from '../dom';
import { uiReducedMotion } from '../motion';
import { httpUrl } from '../../shared/url';
import { containModalFocus } from './modal-focus';
import {
  clampPan, nextZoomStep, panLimits, wheelZoomFactor, zoomAtPoint,
  ZOOM_MAX, ZOOM_MIN, type ZoomBounds, type ZoomState,
} from './lightbox-zoom';

/**
 * 图组查看器（v0.47.2，GitHub #8：动态页点小图直接开新标签，不能连续看图组）。
 * 挂在卡片所在的 Shadow Root 里；← → 切换、Esc / 点空白关闭，滚轮 / 双击 / +/- 缩放，放大后拖拽平移，
 * 底部缩略图条，右上角「原图」新标签打开。背景是实底遮罩，不用 backdrop-filter。
 */
let cur: { close: () => void } | null = null;

const imageSource = (p: string, width: number) => /^https:\/\/[^/]+\.(?:hdslb|biliimg)\.com\/[^?@#]+$/.test(p) && !/\.gif$/i.test(p) ? `${p}@${width}w.webp` : p;

function imageFilename(url: string, fallbackIndex: number): string {
  try {
    const seg = decodeURIComponent(new URL(url).pathname.split('/').pop() || '');
    const clean = seg.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '');
    if (clean && /\.(?:png|jpe?g|webp|gif|avif|bmp)$/i.test(clean)) return clean.slice(0, 120);
  } catch { /* ignore */ }
  return `margin-image-${fallbackIndex + 1}.jpg`;
}

async function fetchBlob(url: string): Promise<Blob> {
  const res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
}

async function blobToPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas unavailable');
    ctx.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('encode failed'))), 'image/png');
    });
  } finally {
    bitmap.close();
  }
}

export function openLightbox(sources: string[], start: number, root: Node): void {
  cur?.close();
  const valid = sources.map(p => httpUrl(p));
  const pics = valid.filter((p): p is string => !!p);
  if (!pics.length) return;
  let closed = false;
  let i = Math.min(pics.length - 1, valid.slice(0, Math.max(0, start)).filter(Boolean).length);
  const big = h('img', { class: 'lb-img', alt: '', referrerpolicy: 'no-referrer', decoding: 'async', draggable: 'false' }) as HTMLImageElement;
  big.draggable = false;
  const count = h('span', { class: 'lb-count' });
  const zoomOut = h('button', { type: 'button', class: 'lb-zoom-btn', 'aria-label': '缩小', title: '缩小 (-)', onclick: (e: Event) => { e.stopPropagation(); stepZoom(-1); } }, icon(ICONS.minus));
  const zoomPct = h('button', { type: 'button', class: 'lb-zoom-val', 'aria-label': '重置缩放，当前 100%', title: '重置为 100% (0)', onclick: (e: Event) => { e.stopPropagation(); resetZoom(true); } }, '100%');
  const zoomIn = h('button', { type: 'button', class: 'lb-zoom-btn', 'aria-label': '放大', title: '放大 (+)', onclick: (e: Event) => { e.stopPropagation(); stepZoom(1); } }, icon(ICONS.plus));
  const zoomBar = h('div', { class: 'lb-zoom', role: 'group', 'aria-label': '缩放控制' }, zoomOut, zoomPct, zoomIn);
  const rotLeft = h('button', { type: 'button', class: 'lb-zoom-btn', 'aria-label': '向左旋转', title: '向左旋转 90° (L)', onclick: (e: Event) => { e.stopPropagation(); rotate(-90); } }, icon(ICONS.rotateLeft));
  const rotRight = h('button', { type: 'button', class: 'lb-zoom-btn', 'aria-label': '向右旋转', title: '向右旋转 90° (R)', onclick: (e: Event) => { e.stopPropagation(); rotate(90); } }, icon(ICONS.rotateRight));
  const rotBar = h('div', { class: 'lb-zoom lb-rot', role: 'group', 'aria-label': '旋转控制' }, rotLeft, rotRight);
  let copyTimer = 0, dlTimer = 0;
  const flashBtn = (btn: HTMLButtonElement, base: string, msg: string, isCopy: boolean) => {
    btn.textContent = msg;
    const prev = isCopy ? copyTimer : dlTimer;
    clearTimeout(prev);
    const id = window.setTimeout(() => { if (!closed) btn.textContent = base; }, 1800);
    if (isCopy) copyTimer = id; else dlTimer = id;
  };
  const copyBtn = h('button', {
    type: 'button', class: 'lb-btn lb-copy', 'aria-label': '复制图片', title: '复制图片到剪贴板',
    onclick: async (e: Event) => {
      e.stopPropagation();
      const targetUrl = pics[i];
      if (!targetUrl) return;
      copyBtn.disabled = true;
      try {
        if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error('clipboard image unsupported');
        const png = await blobToPng(await fetchBlob(targetUrl));
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
        if (!closed) flashBtn(copyBtn, '复制', '已复制', true);
      } catch {
        try {
          await navigator.clipboard.writeText(targetUrl);
          if (!closed) flashBtn(copyBtn, '复制', '已复制链接', true);
        } catch {
          if (!closed) flashBtn(copyBtn, '复制', '复制失败', true);
        }
      } finally {
        if (!closed) copyBtn.disabled = false;
      }
    },
  }, '复制') as HTMLButtonElement;
  const dlBtn = h('button', {
    type: 'button', class: 'lb-btn lb-dl', 'aria-label': '下载原图', title: '下载原图到本地',
    onclick: async (e: Event) => {
      e.stopPropagation();
      const targetUrl = pics[i];
      if (!targetUrl) return;
      dlBtn.disabled = true;
      try {
        const blob = await fetchBlob(targetUrl);
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = imageFilename(targetUrl, i);
        a.hidden = true;
        document.body.append(a);
        try { a.click(); } finally { a.remove(); setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000); }
        if (!closed) flashBtn(dlBtn, '下载', '已下载', false);
      } catch {
        window.open(targetUrl, '_blank', 'noopener');
        if (!closed) flashBtn(dlBtn, '下载', '已新开原图', false);
      } finally {
        if (!closed) dlBtn.disabled = false;
      }
    },
  }, '下载') as HTMLButtonElement;
  const raw = h('a', { class: 'lb-btn lb-raw', target: '_blank', rel: 'noopener' }, '原图');
  const thumbs = pics.length > 1 ? h('div', { class: 'lb-thumbs' }, ...pics.map((p, k) => h('button', { type: 'button', class: 'lb-th', 'aria-label': `第 ${k + 1} 张`, onclick: (e: Event) => { e.stopPropagation(); go(k); } },
    h('img', { src: imageSource(p, 96), alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })))) : null;
  const prev = h('button', { type: 'button', class: 'lb-nav prev', 'aria-label': '上一张', onclick: (e: Event) => { e.stopPropagation(); go(i - 1); } }, icon(ICONS.back));
  const next = h('button', { type: 'button', class: 'lb-nav next', 'aria-label': '下一张', onclick: (e: Event) => { e.stopPropagation(); go(i + 1); } }, icon(ICONS.chevronRight));
  const shut = h('button', { type: 'button', class: 'lb-btn', 'aria-label': '关闭', onclick: () => close() }, '关闭');
  const stage = h('div', { class: 'lb-stage' }, pics.length > 1 ? prev : null, big, pics.length > 1 ? next : null);
  const el = h('div', { class: 'lb', role: 'dialog', tabindex: '-1', 'aria-modal': 'true', 'aria-label': '查看图片' },
    h('div', { class: 'lb-top' }, count, h('span', { class: 'lb-sp' }), zoomBar, rotBar, copyBtn, dlBtn, raw, shut),
    stage,
    thumbs);

  let zoom: ZoomState = { scale: 1, x: 0, y: 0 };
  let rotateDeg = 0;
  let animTimer = 0;
  const quarterTurn = () => Math.abs(rotateDeg) % 180 === 90;
  const bounds = (): ZoomBounds => ({ baseW: big.offsetWidth, baseH: big.offsetHeight, stageW: stage.clientWidth, stageH: stage.clientHeight });
  const stageCenter = () => { const r = stage.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };

  function renderZoom(animate = false): void {
    const b = bounds();
    const qt = quarterTurn();
    const clampedPos = clampPan(zoom.x, zoom.y, zoom.scale, b, qt);
    zoom = { scale: zoom.scale, x: clampedPos.x, y: clampedPos.y };
    const pct = Math.round(zoom.scale * 100);
    zoomPct.textContent = `${pct}%`;
    zoomPct.setAttribute('aria-label', `重置缩放，当前 ${pct}%`);
    zoomOut.setAttribute('aria-disabled', String(pct <= Math.round(ZOOM_MIN * 100)));
    zoomIn.setAttribute('aria-disabled', String(pct >= Math.round(ZOOM_MAX * 100)));
    const { maxX, maxY } = panLimits(zoom.scale, b, qt);
    const canPan = maxX > 0.5 || maxY > 0.5;
    big.toggleAttribute('data-pan', canPan);
    big.toggleAttribute('data-zoom-max', !canPan && pct >= Math.round(ZOOM_MAX * 100));
    const isIdentity = Math.abs(zoom.scale - 1) < 0.001 && Math.abs(zoom.x) < 0.1 && Math.abs(zoom.y) < 0.1 && rotateDeg === 0;
    big.toggleAttribute('data-zoomed', !isIdentity);
    const rotPart = rotateDeg ? ` rotate(${rotateDeg}deg)` : '';
    const transform = isIdentity ? '' : `translate3d(${zoom.x.toFixed(2)}px, ${zoom.y.toFixed(2)}px, 0) scale(${zoom.scale})${rotPart}`;
    clearTimeout(animTimer);
    if (animate && !uiReducedMotion()) {
      big.setAttribute('data-anim', '');
      big.style.transform = isIdentity ? 'translate3d(0px, 0px, 0) scale(1)' : transform;
      if (isIdentity) {
        animTimer = window.setTimeout(() => {
          if (Math.abs(zoom.scale - 1) < 0.001 && Math.abs(zoom.x) < 0.1 && Math.abs(zoom.y) < 0.1 && rotateDeg === 0) {
            big.removeAttribute('data-anim');
            big.style.transform = '';
          }
        }, 180);
      }
    } else {
      big.removeAttribute('data-anim');
      big.style.transform = transform;
    }
  }

  function setZoom(nextScale: number, clientX?: number, clientY?: number, animate = false): void {
    const center = stageCenter();
    const px = clientX === undefined ? 0 : clientX - center.x;
    const py = clientY === undefined ? 0 : clientY - center.y;
    zoom = zoomAtPoint(zoom, nextScale, px, py, bounds(), quarterTurn());
    renderZoom(animate);
  }

  function stepZoom(direction: 1 | -1): void {
    setZoom(nextZoomStep(zoom.scale, direction), undefined, undefined, true);
  }

  function rotate(delta: 90 | -90): void {
    rotateDeg = ((rotateDeg + delta) % 360 + 360) % 360;
    renderZoom(true);
  }

  function resetZoom(animate = false): void {
    zoom = { scale: 1, x: 0, y: 0 };
    rotateDeg = 0;
    renderZoom(animate);
  }

  // 大图用 B 站图床缩放到 2000 宽以内的 webp，比原图小得多；预取相邻两张
  const src = (p: string) => imageSource(p, 2000);
  const pre = (k: number) => { if (k >= 0 && k < pics.length) { const im = new Image(); im.referrerPolicy = 'no-referrer'; im.src = src(pics[k]); } };
  function go(k: number): void {
    i = (k + pics.length) % pics.length;
    resetZoom(false);
    clearTimeout(copyTimer); clearTimeout(dlTimer);
    copyBtn.textContent = '复制';
    dlBtn.textContent = '下载';
    big.src = src(pics[i]);
    raw.setAttribute('href', pics[i]);
    count.textContent = pics.length > 1 ? `${i + 1} / ${pics.length}` : '';
    thumbs?.querySelectorAll('.lb-th').forEach((t, n) => t.toggleAttribute('data-on', n === i));
    revealInContainer(thumbs?.children[i] as HTMLElement | undefined, thumbs, { block: 'nearest', inline: 'center', pad: 4 });
    pre(i + 1); pre(i - 1);
  }

  big.addEventListener('load', () => { if (!closed) renderZoom(false); });
  big.addEventListener('dragstart', (e) => e.preventDefault());
  big.addEventListener('dblclick', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const target = Math.abs(zoom.scale - 1) > 0.05 ? 1 : 2;
    setZoom(target, e.clientX, e.clientY, true);
  });

  const onWheel = (e: WheelEvent) => {
    if (closed) return;
    if (thumbs && e.composedPath().includes(thumbs)) {
      if (Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
        e.preventDefault();
        thumbs.scrollLeft += e.deltaY;
      } else if (thumbs.scrollWidth <= thumbs.clientWidth) {
        e.preventDefault();
      }
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const factor = wheelZoomFactor(e.deltaY, e.deltaMode, e.ctrlKey);
    setZoom(zoom.scale * factor, e.clientX, e.clientY, false);
  };

  const pointers = new Map<number, { x: number; y: number }>();
  let downX = 0, downY = 0, panning = false, suppressClick = false, suppressTimer = 0;
  const clearSuppressSoon = () => { clearTimeout(suppressTimer); suppressTimer = window.setTimeout(() => { suppressClick = false; }, 0); };

  stage.addEventListener('pointerdown', (e) => {
    if (closed || (e.target as HTMLElement).closest('.lb-nav')) return;
    if (e.pointerType === 'mouse' && (e.button !== 0 || e.target !== big)) return;
    if (e.pointerType !== 'mouse' && pointers.size === 0 && e.target !== big && e.target !== stage) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      downX = e.clientX;
      downY = e.clientY;
      panning = false;
      suppressClick = false;
      clearTimeout(suppressTimer);
    } else {
      panning = false;
      suppressClick = true;
      big.removeAttribute('data-panning');
    }
  });

  const onPointerMove = (e: PointerEvent) => {
    const prevPoint = pointers.get(e.pointerId);
    if (!prevPoint) return;
    if (pointers.size === 1) {
      const dx = e.clientX - prevPoint.x;
      const dy = e.clientY - prevPoint.y;
      prevPoint.x = e.clientX;
      prevPoint.y = e.clientY;
      if (!panning && Math.hypot(e.clientX - downX, e.clientY - downY) > 4) {
        suppressClick = true;
        const { maxX, maxY } = panLimits(zoom.scale, bounds(), quarterTurn());
        if (maxX > 0.5 || maxY > 0.5) {
          panning = true;
          big.setAttribute('data-panning', '');
          big.removeAttribute('data-anim');
        }
      }
      if (panning) {
        const pos = clampPan(zoom.x + dx, zoom.y + dy, zoom.scale, bounds(), quarterTurn());
        zoom = { scale: zoom.scale, x: pos.x, y: pos.y };
        renderZoom(false);
      }
    } else if (pointers.size === 2) {
      const pair = [...pointers.entries()];
      const a = pair[0][1], b = pair[1][1];
      const d0 = Math.hypot(b.x - a.x, b.y - a.y);
      const m0x = (a.x + b.x) / 2, m0y = (a.y + b.y) / 2;
      prevPoint.x = e.clientX;
      prevPoint.y = e.clientY;
      const d1 = Math.hypot(b.x - a.x, b.y - a.y);
      const m1x = (a.x + b.x) / 2, m1y = (a.y + b.y) / 2;
      suppressClick = true;
      panning = false;
      big.removeAttribute('data-panning');
      zoom = { scale: zoom.scale, x: zoom.x + (m1x - m0x), y: zoom.y + (m1y - m0y) };
      if (d0 > 0 && d1 > 0) setZoom(zoom.scale * (d1 / d0), m1x, m1y, false);
      else renderZoom(false);
    }
  };
  const onPointerEnd = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return;
    if (pointers.size < 2) {
      panning = false;
      big.removeAttribute('data-panning');
    }
    if (pointers.size === 1) {
      const [rem] = pointers.values();
      downX = rem.x;
      downY = rem.y;
    }
    if (pointers.size === 0 && suppressClick) clearSuppressSoon();
  };

  const onResize = () => { if (!closed) renderZoom(false); };

  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); if (pics.length > 1) go(i - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); if (pics.length > 1) go(i + 1); }
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd')) { e.preventDefault(); e.stopPropagation(); stepZoom(1); }
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract')) { e.preventDefault(); e.stopPropagation(); stepZoom(-1); }
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && (e.key === '0' || e.code === 'Numpad0')) { e.preventDefault(); e.stopPropagation(); resetZoom(true); }
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'r') { e.preventDefault(); e.stopPropagation(); rotate(e.shiftKey ? -90 : 90); }
    else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'l') { e.preventDefault(); e.stopPropagation(); rotate(-90); }
  };
  const dispose = () => close(true);
  function close(immediate = false): void {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(frame);
    clearTimeout(animTimer);
    clearTimeout(suppressTimer);
    clearTimeout(copyTimer);
    clearTimeout(dlTimer);
    removeEventListener('keydown', key, true);
    removeEventListener('pointermove', onPointerMove);
    removeEventListener('pointerup', onPointerEnd);
    removeEventListener('pointercancel', onPointerEnd);
    removeEventListener('resize', onResize);
    document.removeEventListener('margin:page-dispose', dispose);
    el.removeEventListener('wheel', onWheel);
    el.inert = true;
    el.removeAttribute('data-open');
    releaseFocus();
    if (immediate) el.remove();
    else setTimeout(() => el.remove(), 200);
    cur = null;
  }
  el.addEventListener('click', (e) => {
    if (suppressClick) { suppressClick = false; clearTimeout(suppressTimer); return; }
    if (e.target === el || e.target === stage) close();
  });
  el.addEventListener('wheel', onWheel, { passive: false });
  addEventListener('keydown', key, true);
  addEventListener('pointermove', onPointerMove);
  addEventListener('pointerup', onPointerEnd);
  addEventListener('pointercancel', onPointerEnd);
  addEventListener('resize', onResize);
  const host = root instanceof ShadowRoot ? root : document.body;
  (host.querySelector('.app') ?? host).append(el);
  const releaseFocus = containModalFocus(el, el, close, true);
  go(i);
  const frame = requestAnimationFrame(() => { el.setAttribute('data-open', ''); shut.focus({ preventScroll: true }); });
  document.addEventListener('margin:page-dispose', dispose, { once: true });
  cur = { close };
}
