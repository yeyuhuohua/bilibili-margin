// 原生评论公开属地，以及原站发布请求等待期间的重复点击保护。
(() => {
  const pending = new WeakMap();
  let origin = null;
  const boxOf = event => event.composedPath().find(node => node instanceof HTMLElement && node.localName === 'bili-comment-box');
  const active = () => document.documentElement.classList.contains('margin-skin');
  const locationActive = () => active() && !document.documentElement.classList.contains('margin-hide-comment-location');
  const sailingActive = () => active() && !document.documentElement.classList.contains('margin-hide-comment-sailing');
  document.addEventListener('paste', event => {
    if (!event.isTrusted || !active() || !event.clipboardData?.files.length) return;
    const path = event.composedPath(), box = boxOf(event);
    if (!path.some(node => node instanceof HTMLElement && (node.isContentEditable || node.localName === 'textarea'))) return;
    const button = box?.shadowRoot?.querySelector('bili-icon[icon="BDC/image_line/3"]')?.closest('button');
    const input = box?.shadowRoot?.querySelector('bili-comment-pictures-upload')?.uploader?.el;
    if (!button || button.matches(':disabled,.disabled') || !button.getClientRects().length || !(input instanceof HTMLInputElement)) return;
    const files = new DataTransfer();
    for (const file of event.clipboardData.files) if (file.type.startsWith('image/')) files.items.add(file);
    if (!files.files.length) return;
    // Let the native tool perform its usual access checks and start its upload queue.
    const supply = click => {
      click.preventDefault();
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    input.addEventListener('click', supply, { once: true });
    try { button.click(); } finally { input.removeEventListener('click', supply); }
  }, true);
  document.addEventListener('click', event => {
    if (!active()) return;
    const box = boxOf(event);
    const button = box?.shadowRoot?.querySelector('#pub button');
    if (!button || !event.composedPath().includes(button)) { origin = null; return; }
    if (pending.has(box)) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    origin = box;
  }, true);
  document.addEventListener('keydown', event => {
    if (!active() || event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    const box = boxOf(event);
    if (!box) return;
    if (pending.has(box)) { event.preventDefault(); event.stopImmediatePropagation(); return; }
    origin = box;
  }, true);
  function begin() {
    const box = origin;
    const button = box?.isConnected && box.shadowRoot?.querySelector('#pub button');
    if (!active() || !button || pending.has(box)) return () => {};
    const previous = button.getAttribute('aria-busy');
    pending.set(box, button);
    button.setAttribute('aria-busy', 'true'); button.setAttribute('data-margin-sending', '');
    return () => {
      if (pending.get(box) !== button) return;
      pending.delete(box); button.removeAttribute('data-margin-sending');
      if (previous === null) button.removeAttribute('aria-busy'); else button.setAttribute('aria-busy', previous);
      if (origin === box) origin = null;
    };
  }
  function isPublish(input, method) {
    if (String(method || 'GET').toUpperCase() !== 'POST') return false;
    try { const url = new URL(input, location.href); return url.origin === 'https://api.bilibili.com' && url.pathname === '/x/v2/reply/add'; }
    catch { return false; }
  }
  // Observe only native comment submission; retain the request, response and native error handling.
  const nativeFetch = window.fetch;
  window.fetch = function(input, init) {
    const publish = isPublish(input instanceof Request ? input.url : input, init?.method || (input instanceof Request ? input.method : undefined));
    if (!publish || !active()) return Reflect.apply(nativeFetch, this, arguments);
    const end = begin();
    try {
      return Reflect.apply(nativeFetch, this, arguments).then(response => {
        try { response.clone().arrayBuffer().then(end, end); } catch { end(); }
        return response;
      }, error => { end(); throw error; });
    } catch (error) { end(); throw error; }
  };
  const requests = new WeakMap();
  const nativeOpen = XMLHttpRequest.prototype.open, nativeSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method, url) {
    const result = Reflect.apply(nativeOpen, this, arguments);
    requests.set(this, isPublish(url, method)); return result;
  };
  XMLHttpRequest.prototype.send = function() {
    if (!requests.get(this) || !active()) return Reflect.apply(nativeSend, this, arguments);
    const end = begin(); this.addEventListener('loadend', end, { once: true });
    try { return Reflect.apply(nativeSend, this, arguments); }
    catch (error) { end(); throw error; }
  };
  const renderers = new Set(['bili-comment-renderer', 'bili-comment-reply-renderer']);
  function findRenderer(node) {
    let cur = node;
    while (cur) {
      const root = cur.getRootNode?.();
      const host = root instanceof ShadowRoot ? root.host : null;
      if (host instanceof HTMLElement && renderers.has(host.localName)) return host;
      cur = host;
    }
    return null;
  }
  function locationText(target, renderer) {
    const source = renderer?.data !== undefined ? renderer.data : target?.data;
    const raw = source?.reply_control?.location;
    return typeof raw === 'string' && raw.length <= 80 ? raw.trim() : '';
  }
  function syncTarget(target, rendererHint, notify) {
    if (!(target instanceof HTMLElement) || target.localName !== 'bili-comment-action-buttons-renderer') return;
    const renderer = rendererHint ?? findRenderer(target);
    const text = locationText(target, renderer);
    if (text) {
      if (target.getAttribute('data-margin-location') !== text) target.setAttribute('data-margin-location', text);
    } else if (target.hasAttribute('data-margin-location')) {
      target.removeAttribute('data-margin-location');
    }
    if (!notify || !locationActive() || !target.isConnected) return;
    const sr = target.shadowRoot;
    if (!sr) return;
    const current = sr.querySelector('[data-margin-location-label]')?.textContent || '';
    const hasPub = !!sr.querySelector('#pubdate');
    if ((text && hasPub && current !== text) || (!text && current)) {
      target.dispatchEvent(new Event('margin:comment-location-sync', { bubbles: true, composed: true }));
    }
  }
  function safeBiliUrl(raw, imageOnly) {
    if (typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    const full = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed.replace(/^http:/i, 'https:');
    try {
      const u = new URL(full);
      if (u.protocol !== 'https:') return '';
      if (imageOnly && !/^([a-z0-9-]+\.)*(hdslb\.com|biliimg\.com)$/i.test(u.hostname)) return '';
      return u.href;
    } catch { return ''; }
  }
  function safeHexColor(val) {
    if (typeof val === 'number' || (typeof val === 'string' && /^\d+$/.test(val))) {
      const n = Number(val);
      if (Number.isInteger(n) && n >= 0 && n <= 0xffffff) return `#${n.toString(16).padStart(6, '0')}`;
      if (Number.isInteger(n) && n <= 0xffffffff) {
        const argb = n.toString(16).padStart(8, '0');
        return `#${argb.slice(2)}${argb.slice(0, 2)}`;
      }
    }
    const s = String(val ?? '').trim();
    return /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(s) ? s : '';
  }
  function sailingPayload(renderer) {
    const m = renderer?.data?.member;
    if (!m || typeof m !== 'object') return '';
    const candidates = [
      m.user_sailing?.cardbg,
      m.user_sailing?.cardbg_with_focus,
      m.user_sailing_v2?.card_bg,
      m.user_sailing_v2?.card_bg_with_focus,
    ];
    const card = candidates.find(c => c && typeof c === 'object' && safeBiliUrl(c.image, true));
    if (!card) return '';
    const image = safeBiliUrl(card.image, true);
    const fan = card.fan && typeof card.fan === 'object' ? card.fan : null;
    const isFan = fan?.is_fan === 1 || fan?.is_fan === true;
    let fanPrefix = '';
    let fanNumber = '';
    if (isFan) {
      const rawDesc = typeof fan?.num_desc === 'string' ? fan.num_desc.trim()
        : (typeof fan?.number === 'number' && Number.isFinite(fan.number) && fan.number > 0 ? String(Math.trunc(fan.number)).padStart(6, '0') : '');
      const rawPrefix = typeof fan?.num_prefix === 'string' ? fan.num_prefix.trim() : '';
      if (rawDesc) {
        const split = /^([A-Za-z]+\.?)\s*([0-9A-Za-z-]+)$/.exec(rawDesc);
        if (split) { fanPrefix = split[1]; fanNumber = split[2]; }
        else { fanPrefix = rawPrefix || 'NO.'; fanNumber = rawDesc; }
      }
    }
    const name = (typeof card.name === 'string' && card.name.trim()) || (typeof fan?.name === 'string' && fan.name.trim()) || '';
    const jumpUrl = safeBiliUrl(card.jump_url, false);
    const fanColor = safeHexColor(fan?.color);
    return JSON.stringify({
      name: name.slice(0, 48),
      image,
      ...(jumpUrl ? { jumpUrl } : {}),
      isFan,
      ...(fanPrefix ? { fanPrefix: fanPrefix.slice(0, 12) } : {}),
      ...(fanNumber ? { fanNumber: fanNumber.slice(0, 24) } : {}),
      ...(fanColor ? { fanColor } : {}),
    });
  }
  function syncSailingTarget(renderer, notify) {
    if (!(renderer instanceof HTMLElement) || renderer.localName !== 'bili-comment-renderer') return;
    const payload = sailingPayload(renderer);
    const prev = renderer.getAttribute('data-margin-sailing') || '';
    if (payload) {
      if (prev !== payload) renderer.setAttribute('data-margin-sailing', payload);
    } else if (prev) {
      renderer.removeAttribute('data-margin-sailing');
    }
    if (!notify || !sailingActive() || !renderer.isConnected) return;
    const sr = renderer.shadowRoot;
    if (!sr) return;
    const rendered = sr.querySelector('[data-margin-sailing-card]')?.getAttribute('data-margin-sailing-key') || '';
    if (payload !== rendered) {
      renderer.dispatchEvent(new Event('margin:comment-sailing-sync', { bubbles: true, composed: true }));
    }
  }
  function hookUpdated(name, onUpdate) {
    if (typeof customElements === 'undefined') return;
    const patch = ctor => {
      const proto = ctor?.prototype;
      if (!proto || typeof proto.updated !== 'function' || proto.updated.__marginLocationHook) return;
      const orig = proto.updated;
      const wrapped = function() {
        const result = Reflect.apply(orig, this, arguments);
        try { if (active()) onUpdate(this); } catch {}
        return result;
      };
      wrapped.__marginLocationHook = true;
      proto.updated = wrapped;
    };
    const existing = customElements.get(name);
    if (existing) patch(existing);
    else customElements.whenDefined(name).then(patch, () => {});
  }
  hookUpdated('bili-comment-action-buttons-renderer', el => { if (locationActive()) syncTarget(el, null, true); });
  hookUpdated('bili-comment-renderer', el => {
    if (locationActive()) {
      const btn = el.actionButtons || el.shadowRoot?.querySelector('bili-comment-action-buttons-renderer');
      if (btn) syncTarget(btn, el, true);
    }
    if (sailingActive()) syncSailingTarget(el, true);
  });
  // 隔离世界读不到组件的 data；只传回复关系，不复制整条评论。
  function syncReplyIds(el) {
    const data = el.data;
    const id = value => typeof value === 'string' && /^\d{1,24}$/.test(value) || Number.isSafeInteger(value) ? String(value) : '';
    const rpid = id(data?.rpid_str) || id(data?.rpid);
    const parent = id(data?.parent_str) || id(data?.parent);
    const root = id(data?.root_str) || id(data?.root);
    const value = rpid ? rpid + ':' + (root && root === parent ? '0' : parent) : '';
    if (!value) el.removeAttribute('data-margin-reply-ids');
    else if (el.dataset.marginReplyIds !== value) el.dataset.marginReplyIds = value;
  }
  document.addEventListener('margin:read-reply-ids', event => {
    const el = event.composedPath()[0];
    if (active() && el instanceof HTMLElement && el.localName === 'bili-comment-reply-renderer') syncReplyIds(el);
  }, true);
  hookUpdated('bili-comment-reply-renderer', el => {
    syncReplyIds(el);
    if (!locationActive()) return;
    const btn = el.actionButtons || el.shadowRoot?.querySelector('bili-comment-action-buttons-renderer');
    if (btn) syncTarget(btn, el, true);
  });
  document.addEventListener('margin:read-comment-location', (event) => {
    const path = event.composedPath();
    const target = path[0];
    if (!(target instanceof HTMLElement) || target.localName !== 'bili-comment-action-buttons-renderer') return;
    const renderer = path.find(node => node instanceof HTMLElement && renderers.has(node.localName)) ?? null;
    syncTarget(target, renderer, false);
  }, true);
  document.addEventListener('margin:read-comment-sailing', (event) => {
    const target = event.composedPath()[0];
    if (!(target instanceof HTMLElement) || target.localName !== 'bili-comment-renderer') return;
    syncSailingTarget(target, false);
  }, true);
})();
