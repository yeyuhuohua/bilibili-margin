// 映间 MARGIN · 视频 CDN 节点（v0.47.2，评论区：想像 bilisail 那样手动选节点）
// MAIN world, document_start. Use original URLs until the isolated script confirms a node.
(() => {
  if (new URLSearchParams(location.search).get('margin') === 'off') return;
  let host = '';
  try {
    if (sessionStorage.getItem('margin:off')) return;
  } catch (e) { return; }
  // Receive updates on a detached target shared only at document_start. Never trust page storage.
  const channel = document.createElement('span');
  let generation = 0, installed = false;
  channel.addEventListener('margin:cdn', ({ detail }) => {
    const next = typeof detail === 'string' && (/^upos-sz-mirror(?:ali|alib|cos|cosb|hw|hwb|08c|bd|aliov|cosov)\.bilivideo\.com$/.test(detail)
      || detail === 'upos-hz-mirrorakam.akamaized.net') ? detail : '';
    if (next === host) return;
    host = next;
    generation++;
    if (host && !installed) { installed = true; install(); }
  });
  const connect = () => document.dispatchEvent(new MouseEvent('margin:cdn-connect', { relatedTarget: channel, cancelable: true }));
  if (connect()) document.addEventListener('margin:cdn-ready', connect, { once: true });

  const mediaUrl = (u) => {
    if (typeof u !== 'string') return;
    try {
      const x = new URL(u);
      if (x.protocol !== 'https:' || x.username || x.password || x.port || !x.pathname.includes('/upgcxcode/')) return;
      if (/\.(?:bilivideo\.com|bilivideo\.cn|szbdyd\.com)$/.test(x.hostname) || x.hostname === 'upos-hz-mirrorakam.akamaized.net') return x;
    } catch (e) { /* Not a media URL. */ }
  };
  // 一条流：取第一个 upos 地址（主地址是 PCDN 时就用备用里的）改成选中的主机
  const fixStream = (s) => {
    if (!s || typeof s !== 'object') return false;
    let changed = false;
    for (const [main, back] of [['baseUrl', 'backupUrl'], ['base_url', 'backup_url'], ['url', 'backup_url']]) {
      if (typeof s[main] !== 'string') continue;
      const all = [s[main], ...(Array.isArray(s[back]) ? s[back] : [])].map(mediaUrl).filter(Boolean);
      const ok = all.find(x => !/(?:^|\.)mcdn\.bilivideo\.cn$|\.szbdyd\.com$/.test(x.hostname));
      if (!ok || ok.hostname === host && s[main] === ok.href) continue;
      if (Array.isArray(s[back])) s[back] = all.map(x => x.href);
      ok.hostname = host;
      s[main] = ok.href;
      changed = true;
    }
    return changed;
  };
  const walk = (o, d = 0) => {
    if (!o || typeof o !== 'object' || d > 8) return false;
    let changed = false;
    const fix = stream => { if (fixStream(stream)) changed = true; };
    if (o.dash && typeof o.dash === 'object') {
      for (const k of ['video', 'audio']) (o.dash[k] || []).forEach(fix);
      (o.dash.dolby?.audio || []).forEach(fix);
      if (o.dash.flac?.audio) fix(o.dash.flac.audio);
    }
    if (Array.isArray(o.durl)) o.durl.forEach(fix);
    for (const v of Object.values(o)) if (v && typeof v === 'object' && v !== o.dash && walk(v, d + 1)) changed = true;
    return changed;
  };
  const isPlay = (u) => {
    try {
      const x = new URL(u, location.href);
      return x.protocol === 'https:' && !x.username && !x.password && !x.port && /^(?:[\w-]+\.)*bilibili\.com$/.test(x.hostname)
        && /^\/(?:x\/player\/(?:(?:wbi|online)\/)?playurl|pgc\/player\/web\/(?:v2\/)?playurl|ogv\/player\/playview)\/?$/.test(x.pathname);
    } catch (e) { return false; }
  };
  // walk changes URLs only. Substitute small indexes for *all* numeric tokens while walking,
  // then put each exact original lexeme back. Quoted numbers and escaped strings stay strings.
  const tokens = /"(?:[^"\\]|\\.)*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?/g;
  const rewrite = (text) => {
    try {
      const numbers = [];
      const indexed = text.replace(tokens, t => t[0] === '"' ? t : String(numbers.push(t) - 1));
      const j = JSON.parse(indexed);
      if (!walk(j)) return text;
      return JSON.stringify(j).replace(tokens, t => t[0] === '"' ? t : numbers[t]);
    } catch (e) { return text; }
  };

  function install() {
    // 首屏：页面内联的 window.__playinfo__
    try {
      const seed = Object.getOwnPropertyDescriptor(window, '__playinfo__');
      // Never reprocess an earlier inline response or replace the site's own accessor.
      if (!seed || (seed.configurable && seed.writable)) {
        let pi = seed?.value;
        Object.defineProperty(window, '__playinfo__', {
          configurable: true, enumerable: seed?.enumerable, get: () => pi,
          set(v) {
            try { if (host) walk(v); } catch (e) { /* 保持原样 */ }
            pi = v;
          },
        });
      }
    } catch (e) { /* 已被定义 */ }

    // 切集 / 换清晰度：fetch 与 XHR
    const of = window.fetch;
    window.fetch = function (input, init) {
      const url = typeof input === 'string' || input instanceof URL ? input : input && input.url;
      const p = of.apply(this, arguments);
      if (!host || !isPlay(url)) return p;
      const request = generation;
      return p.then(async (r) => {
        if (request !== generation || (r.url && !isPlay(r.url))) return r;
        try {
          const raw = await r.clone().text();
          if (request !== generation) return r;
          const t = rewrite(raw);
          return t === raw ? r : new Response(t, { status: r.status, statusText: r.statusText, headers: r.headers });
        } catch (e) { return r; }
      });
    };
    const XO = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (m, u) {
      this.__mgPlay = host && isPlay(u) ? generation : 0; this.__mgOut = undefined; this.__mgObj = false;
      return XO.apply(this, arguments);
    };
    const desc = (k) => Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, k);
    const rt = desc('responseText'), rs = desc('response');
    Object.defineProperty(XMLHttpRequest.prototype, 'responseText', { configurable: true, get() {
      const v = rt.get.call(this);
      if (!host || this.__mgPlay !== generation || this.readyState !== 4 || (this.responseURL && !isPlay(this.responseURL))) return v;
      if (this.__mgOut === undefined) this.__mgOut = rewrite(v);
      return this.__mgOut;
    } });
    Object.defineProperty(XMLHttpRequest.prototype, 'response', { configurable: true, get() {
      const v = rs.get.call(this);
      if (!host || this.__mgPlay !== generation || this.readyState !== 4 || (this.responseURL && !isPlay(this.responseURL))) return v;
      if (typeof v === 'string') return this.responseText;
      if (v && typeof v === 'object' && !(v instanceof ArrayBuffer) && !(v instanceof Blob)) { if (!this.__mgObj) { walk(v); this.__mgObj = true; } return v; }
      return v;
    } });
  }
})();
