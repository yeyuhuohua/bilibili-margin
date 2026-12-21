/**
 * Renders dynamic cards and their like, repost, and comment actions for the feed and personal space.
 * The author avatar and name share the destination resolved by the dynamic API adapter.
 */
import { watchProgress } from './card';
import { parseDurationText } from '../../shared/parse';
import { positiveId, type BiliId } from '../../shared/json';
import { castVote, dynCommentTarget, dynLike, dynPreview, dynReplies, dynReply, dynReplyLike, dynRepost, dynReserve, dynSubReplies, inlineParts, voteInfo, type Dyn, type DynText, type Reply, type VoteInfo } from '../api/dyn';
import { nav } from '../api/http';
import { fmtAgo, fmtCount, h, icon, ICONS, safeUrl } from '../dom';
import { laterButton } from './later-btn';
import { cardPlayButton } from './card-play';
import { setCardMenuMeta } from './card-menu';
import { openLightbox } from './lightbox';
import { appUrl, openBili } from '../navigation';
import { decorateSendButton } from './send-button';
import { observeDynamicGlass } from './dynamic-glass';
import { commentTools } from './comment-tools';
import { toast } from './controls';
import { linkedText, replyMenu } from './comment-links';
import { textDraft } from './drafts';
import { syncQuote, type QuoteReply } from './reply-quote';

const img = (src: string, w: number, hgt?: number) => h('img', { src: src ? `${src}@${w}w${hgt ? `_${hgt}h_1c` : ''}.webp` : '', alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
const faceUrl = (src: string) => (!src ? '' : /^data:|[@?]/i.test(src) ? src : `${src}@80w_80h_1c.webp`);
const ext = { target: '_blank', rel: 'noopener' };

function hasSelection(el: Element): boolean {
  const root = el.getRootNode() as { getSelection?: () => Selection | null };
  const sel = root.getSelection?.() ?? window.getSelection();
  return !!String(sel ?? '').trim();
}

/** 整张动态卡与转发内的原动态均支持点卡进详情；卡内链接、按钮、表单、互动栏、评论框、投票、选字照常不误触。 */
function clickable(el: HTMLElement, url: string): HTMLElement {
  if (!url || !safeUrl(url)) return el;
  el.dataset.href = url;
  const isOrig = el.classList.contains('dy-orig');
  const interactive = 'a, button, input, textarea, select, label, video, .dy-box, .dy-vote, .dy-acts, .dy-manage';
  const ignored = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return true;
    if (target.closest(interactive)) return true;
    return !isOrig && !!target.closest('.dy-orig[data-href]');
  };
  const go = (e: MouseEvent) => {
    if (ignored(e.target)) return;
    if (hasSelection(el)) return;
    e.stopPropagation();
    openBili(url, '_blank', 'noopener', e);
  };
  el.addEventListener('click', go);
  // Windows 自动滚屏会吞掉非链接卡片的 auxclick，应用窗口内先取消它。
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 1 || ignored(e.target)) return;
    if (appUrl(url, e)) e.preventDefault();
  });
  el.addEventListener('auxclick', (e) => { if (e.button === 1) go(e); });
  return el;
}

function authorHeader(d: Dyn, nested: boolean, openEl: HTMLElement | null, badgeEl: HTMLElement | null): HTMLElement | null {
  const hasFace = !!d.face;
  const hasName = !!d.author;
  if (nested && !hasFace && !hasName) return null;
  const href = d.authorUrl || (positiveId(d.mid) ? `https://space.bilibili.com/${d.mid}` : '');
  const hasLink = !!href && safeUrl(href);
  const isSpace = /^https:\/\/space\.bilibili\.com\/\d+(?:[/?#]|$)/.test(href);
  const avatarImg = hasFace || !nested
    ? h('img', { src: faceUrl(d.face), alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' })
    : null;
  const face = avatarImg
    ? (hasLink
      ? h('a', { class: 'dy-by-face', href, 'aria-label': isSpace ? `${d.author || '作者'} 的个人空间` : `${d.author || '作者'} 的主页`, ...ext }, avatarImg)
      : h('span', { class: 'dy-by-face' }, avatarImg))
    : null;
  const name = hasName
    ? (hasLink
      ? h('a', { class: 'dy-by-name', href, ...ext }, d.author)
      : h('span', { class: 'dy-by-name' }, d.author))
    : null;
  const when = d.ts ? fmtAgo(d.ts) : d.time;
  const meta = h('div', { class: 'dy-eyebrow' },
    when ? h('span', {}, when) : null,
    h('span', { class: 'dy-kind' }, kindLabel(d)),
    badgeEl);
  return h('div', { class: face ? 'dy-by' : 'dy-by no-face' },
    face,
    h('div', { class: 'dy-by-b' }, name, meta),
    openEl);
}

function replyText(text: string, emotes: Record<string, string> = {}, video?: string): (Node | string)[] {
  const out: (Node | string)[] = [];
  let rest = text;
  while (rest) {
    let at = -1, token = '';
    for (const key of Object.keys(emotes)) {
      if (!key) continue;
      const i = rest.indexOf(key);
      if (i >= 0 && (at < 0 || i < at || (i === at && key.length > token.length))) { at = i; token = key; }
    }
    if (at < 0) { out.push(...linkedText(rest, video)); break; }
    if (at) out.push(...linkedText(rest.slice(0, at), video));
    out.push(h('img', { class: 'dy-rem', src: emotes[token], alt: token, title: token, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }));
    rest = rest.slice(at + token.length);
  }
  return out;
}

function replySailing(r: Reply): HTMLElement | null {
  const s = r.sailing;
  if (!s?.image) return null;
  const numText = s.isFan && s.fanNumber ? `${s.fanPrefix ?? ''}${s.fanNumber}` : '';
  const tip = [s.name || '粉丝装扮', numText].filter(Boolean).join(' · ');
  const imgEl = h('img', {
    class: 'dy-r-sailing-img', src: s.image, alt: '',
    loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer',
  });
  const numEl = s.isFan && s.fanNumber
    ? h('span', { class: 'dy-r-sailing-num', style: s.fanColor ? `--sailing-color:${s.fanColor}` : undefined },
      s.fanPrefix ? h('i', { class: 'dy-r-sailing-pre' }, s.fanPrefix) : null,
      h('b', {}, s.fanNumber))
    : null;
  const wrap = s.jumpUrl
    ? h('a', { class: 'dy-r-sailing', href: s.jumpUrl, title: tip, 'aria-label': tip, ...ext }, imgEl, numEl)
    : h('span', { class: 'dy-r-sailing', title: tip }, imgEl, numEl);
  imgEl.addEventListener('error', () => wrap.remove(), { once: true });
  return wrap;
}

function replyUser(r: Reply, ownerMid: BiliId = 0, showSailing = false): HTMLElement {
  const m = r.medal;
  const medalStyle = m ? [
    m.color && `--medal-bg:${m.color}`, m.endColor && `--medal-end:${m.endColor}`,
    m.borderColor && `--medal-border:${m.borderColor}`, m.nameColor && `--medal-name:${m.nameColor}`, m.levelColor && `--medal-level:${m.levelColor}`,
  ].filter(Boolean).join(';') : '';
  return h('div', { class: 'dy-r-user' },
    h('a', {
      class: r.vipColor ? 'dy-r-name has-vip' : 'dy-r-name',
      style: r.vipColor ? `--dy-r-vip:${r.vipColor}` : undefined,
      href: `https://space.bilibili.com/${r.mid}`, ...ext,
    }, r.name),
    ownerMid && String(r.mid) === String(ownerMid) ? h('span', { class: 'dy-r-tag dy-r-up', 'aria-label': '动态作者' }, 'UP') : null,
    r.level ? h('img', { class: 'dy-r-level', src: `https://i0.hdslb.com/bfs/seed/jinkela/short/webui/user-profile/img/level_${r.senior ? 'h' : r.level}.svg`, alt: r.senior ? '硬核会员' : `Lv${r.level}`, title: r.senior ? '硬核会员' : `用户等级 Lv${r.level}`, width: '30', height: '30', loading: 'lazy' }) : null,
    m ? h('span', { class: `dy-r-medal${m.firstIcon || m.secondIcon ? ' has-icon' : ''}`, title: `${m.name} ${m.level} 级粉丝勋章`, style: medalStyle },
      m.firstIcon ? h('img', { class: 'dy-r-medal-first', src: m.firstIcon, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null,
      m.secondIcon ? h('img', { class: 'dy-r-medal-second', src: m.secondIcon, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null,
      h('span', { class: 'dy-r-medal-text' }, h('span', { class: 'dy-r-medal-name' }, m.name), h('b', { class: 'dy-r-medal-level' }, String(m.level)))) : null,
    r.nameplate ? h('img', { class: 'dy-r-nameplate', src: r.nameplate.image, alt: r.nameplate.name, title: r.nameplate.name, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : null,
    r.top ? h('span', { class: 'dy-r-tag dy-r-top' }, '置顶') : null,
    showSailing ? replySailing(r) : null);
}

/** 动态卡 → 原始数据；屏蔽词变化时重新判断用 */
export const dynData = new WeakMap<Element, Dyn>();

function mentionLink(text: string, mid: BiliId): HTMLAnchorElement | string {
  const id = positiveId(mid);
  return id ? h('a', { class: 'dy-mention', href: `https://space.bilibili.com/${id}`, ...ext }, text) : text;
}

function richText(text: string, parts?: DynText[], fallback?: string, video?: string): (Node | string)[] {
  return parts?.length ? parts.flatMap<Node | string>((part) => {
    if (part.pictures && fallback) {
      const pics = part.pictures;
      const link = h('a', { class: 'dy-picture-link', href: pics[0] || part.jump || fallback, ...ext }, part.text);
      link.addEventListener('click', e => {
        e.stopPropagation();
        if (!pics.length || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        openLightbox(pics, 0, link.getRootNode());
      });
      return [link];
    }
    if (part.mentionMid) return [mentionLink(part.text, part.mentionMid)];
    if (!part.emoji) return linkedText(part.text, video);
    const emoji = h('img', { class: 'dy-emoji dy-rem', src: part.emoji, alt: part.text, title: part.text,
      loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer',
      onerror: () => emoji.replaceWith(document.createTextNode(part.text)),
    });
    return [emoji];
  }) : [text];
}

function dynamicCopy(d: Dyn): HTMLElement[] {
  const long = !!d.text && (d.text.length > 240 || d.text.split('\n').length > 8);
  const text = d.text ? h('p', { class: long ? 'dy-text fold' : 'dy-text' }, ...(d.richText ? richText(d.text, d.richText, d.url) : replyText(d.text, d.emotes))) : null;
  const more = long ? h('button', { type: 'button', class: 'dy-more', 'aria-expanded': 'false', onclick: (e: Event) => {
    e.stopPropagation();
    const on = text!.classList.toggle('fold');
    more!.textContent = on ? '展开全文' : '收起';
    more!.setAttribute('aria-expanded', String(!on));
  } }, '展开全文') : null;
  const copy: HTMLElement[] = [];
  if (d.title) copy.push(h('h3', { class: 'dy-title' }, d.title));
  if (text) copy.push(text);
  if (more) copy.push(more);
  return copy;
}

let previewObserver: IntersectionObserver | undefined;
const previewLoaders = new WeakMap<Element, () => void>();
function observePreview(card: HTMLElement, d: Dyn, update: () => void): void {
  if (!d.blocked || d.text) return;
  previewObserver ??= new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting && entry.target.isConnected) continue;
      previewObserver!.unobserve(entry.target);
      if (entry.target.isConnected) previewLoaders.get(entry.target)?.();
      previewLoaders.delete(entry.target);
    }
  }, { rootMargin: '200px 0px' });
  previewLoaders.set(card, () => {
    void dynPreview(d).then(() => {
      if (!card.isConnected) return;
      update();
    });
  });
  previewObserver.observe(card);
}

/** 动态卡：杂志式单栏。日期眉标 + 正文 + 媒体（视频横卡 / 图片网格 / 专栏）+ 等宽统计 */
export function dynCard(d: Dyn, nested = false, withAuthor = false, onPreview?: () => void): HTMLElement {
  const media: (Node | null)[] = [];
  if (d.video) {
    const link = h('a', { class: 'dy-video', href: `https://www.bilibili.com/video/${d.video.bvid}`, ...ext },
      h('span', { class: 'dy-vcover', 'data-bvid': d.video.bvid },
        img(d.video.cover, 480, 270),
        watchProgress(d.video.progress, parseDurationText(d.video.dur) ?? 0),
        d.badge ? h('span', { class: 'tag-charge' }, d.badge) : null,
        d.video.dur ? h('span', { class: 'dur' }, d.video.dur) : null),
      h('span', { class: 'dy-vbody' },
        h('span', { class: 'dy-vtitle' }, d.video.title),
        d.video.desc ? h('span', { class: 'dy-vdesc' }, d.video.desc) : null,
        h('span', { class: 'dy-vmeta' }, d.video.play ? `${d.video.play} 播放` : 'VIDEO')));
    const mediaWrap = h('div', { class: 'dy-media' }, link, cardPlayButton(d.video), laterButton(d.video.bvid));
    setCardMenuMeta(mediaWrap, { bvid: d.video.bvid, title: d.video.title, author: d.author, mid: d.mid });
    media.push(mediaWrap);
  }
  if (d.pics.length) {
    const n = Math.min(d.pics.length, 9);
    media.push(h('div', { class: `dy-pics n${n === 1 ? 1 : n <= 4 && n !== 3 ? 2 : 3}` },
      ...d.pics.slice(0, 9).map((p, i) => {
        // 点小图在页内打开图组查看器（GitHub #8）；中键 / Ctrl 点仍按链接新标签打开原图
        const a = h('a', { href: p, 'aria-label': `查看第 ${i + 1} 张图`, ...ext }, img(p, n === 1 ? 720 : 360, n === 1 ? undefined : 360),
          i === 8 && d.pics.length > 9 ? h('span', { class: 'dy-pics-more' }, `+${d.pics.length - 9}`) : null);
        a.addEventListener('click', (e) => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); e.stopPropagation(); openLightbox(d.pics, i, a.getRootNode()); });
        return a;
      })));
  }
  if (d.article) {
    media.push(h('a', { class: 'dy-article', href: d.article.url, ...ext },
      d.article.cover ? img(d.article.cover, 320, 200) : null,
      h('span', {}, h('b', {}, d.article.title), h('span', {}, d.article.desc))));
  }
  if (d.live) {
    media.push(h('a', { class: 'dy-video dy-live', href: d.live.url, ...ext },
      h('span', { class: 'dy-vcover' }, img(d.live.cover, 480, 270), h('span', { class: `dy-livebadge${d.live.on ? ' on' : ''}` }, d.live.on ? '直播中' : '直播')),
      h('span', { class: 'dy-vbody' },
        h('span', { class: 'dy-vtitle' }, d.live.title || '开播了'),
        h('span', { class: 'dy-vmeta' }, d.live.meta || 'LIVE'))));
  }
  if (d.vote) media.push(voteCard(d));
  for (const link of [d.link, d.attachment]) {
    if (!link) continue;
    media.push(h('a', { class: 'dy-article', href: link.url, ...ext },
      link.cover ? img(link.cover, 320, 200) : null,
      h('span', {}, h('b', {}, link.title), h('span', {}, [link.kind, link.desc].filter(Boolean).join(' · ')))));
  }
  if (d.reserve) media.push(reserveCard(d));
  if (d.blocked) media.push(blockedCard(d));
  if (d.orig) {
    const original = clickable(h('div', { class: 'dy-orig' }, dynCard(d.orig, true, true, onPreview)), d.orig.url);
    observeDynamicGlass(original); media.push(original);
  }

  let copy = dynamicCopy(d);
  const body = h('div', { class: 'dy-body' }, ...copy, ...media);
  const updatePreview = () => {
    copy.forEach(node => node.remove());
    copy = dynamicCopy(d); body.prepend(...copy); onPreview?.();
  };
  const openTitle = nested ? '查看原动态' : '查看详情';
  const open = () => (d.url || !withAuthor)
    ? h('a', { class: 'dy-open', href: d.url, ...ext, title: openTitle, 'aria-label': openTitle }, icon(ICONS.arrow))
    : null;
  const badgeEl = () => d.badge && !d.blocked?.charging ? h('span', { class: 'dy-charge-badge' }, d.badge) : null;
  if (nested) {
    const head = withAuthor ? authorHeader(d, true, open(), badgeEl()) : null;
    const fallbackEyebrow = !head && (d.url || !withAuthor) ? h('div', { class: 'dy-eyebrow' }, open()) : null;
    const card = h('div', { class: 'dy nested' }, head ?? fallbackEyebrow, body);
    if (d.url && safeUrl(d.url)) card.dataset.href = d.url;
    observePreview(card, d, updatePreview);
    return card;
  }
  // 动态首页：21st SocialPostCard 的作者行（头像 · 名字 · 时间/类型），空间页作者固定所以只留眉标
  const by = withAuthor ? authorHeader(d, false, open(), badgeEl()) : null;
  const when = d.ts ? fmtAgo(d.ts) : d.time;
  const el = clickable(h('article', { class: withAuthor ? 'dy with-by' : 'dy' },
    by ?? h('div', { class: 'dy-eyebrow' },
      when ? h('span', {}, when) : null,
      h('span', { class: 'dy-kind' }, kindLabel(d)),
      badgeEl(),
      open()),
    body,
    actions(d)), d.url);
  dynData.set(el, d);
  observePreview(el, d, updatePreview);
  return el;
}

function blockedCard(d: Dyn): HTMLElement {
  const b = d.blocked!;
  const tag = b.charging ? h('span', { class: 'dy-blocked-tag' }, d.badge || '充电专属') : null;
  const detail = h('div', { class: 'dy-blocked-body' },
    h('div', { class: 'dy-blocked-head' }, tag, h('b', {}, b.title)),
    b.hint ? h('span', { class: 'dy-blocked-hint' }, b.hint) : null);
  const action = b.action && b.url && safeUrl(b.url)
    ? h('a', { class: 'dy-blocked-action', href: b.url, ...ext }, b.action, icon(ICONS.arrow))
    : null;
  return h('section', { class: b.charging ? 'dy-blocked is-charging' : 'dy-blocked', 'aria-label': b.title }, detail, action);
}

function reserveCard(d: Dyn): HTMLElement {
  const reserve = d.reserve!;
  const card = h('section', { class: 'dy-reserve', 'aria-label': '预约信息' });
  if (reserve.state === 1 || reserve.state === -1) {
    card.append(h('span', {}, reserve.state === 1 ? '原预约信息已删除' : '请在最新版哔哩哔哩客户端查看预约'));
    return card;
  }
  const description = h('span', { class: 'dy-reserve-desc' });
  const detail = h('a', { class: 'dy-reserve-detail', href: reserve.jump_url || d.url, ...ext },
    h('b', {}, reserve.title || '直播预约'), description);
  if (reserve.premiere?.cover) card.append(h('a', { class: 'dy-reserve-cover', href: reserve.jump_url || d.url, ...ext }, img(reserve.premiere.cover, 240, 150)));
  card.append(detail);
  const state = reserve.button;
  const status = h('span', { class: 'dy-reserve-status', role: 'status' });
  const updateDescription = () => { description.textContent = [reserve.badge_text, reserve.desc1?.text,
    reserve.desc2?.visible ? reserve.desc2.text : '', reserve.premiere?.online].filter(Boolean).join(' · '); };
  updateDescription();
  if (state?.type === 1) {
    card.append(h('a', { class: 'dy-reserve-action', href: reserve.jump_url || d.url, ...ext }, state.jump_style?.text || '查看详情'));
  } else if (state?.type === 2 && reserve.rid && (state.status === 1 || state.status === 2)) {
    const button = h('button', { class: 'dy-reserve-action', type: 'button' }) as HTMLButtonElement;
    const style = () => state.status === 2 ? state.check : state.uncheck;
    const render = () => {
      button.textContent = style()?.text || (state.status === 2 ? '已预约' : '预约');
      button.disabled = style()?.disable === 1;
      button.title = style()?.toast || '';
      button.setAttribute('aria-pressed', String(state.status === 2));
      updateDescription();
    };
    let busy = false;
    button.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (busy || button.disabled) return;
      const interactive = style()?.interactive;
      if (interactive && !confirm([interactive.popups, interactive.desc].filter(Boolean).join('\n') || '确认更改预约？')) return;
      busy = true; button.disabled = true; button.setAttribute('aria-busy', 'true'); status.textContent = '';
      try { status.textContent = await dynReserve(d.id, reserve); }
      catch (error) { status.textContent = (error as Error).message || '预约失败，请重试'; }
      finally { busy = false; button.removeAttribute('aria-busy'); render(); }
    });
    render(); card.append(button);
  }
  if (reserve.desc3?.text) {
    card.append(h('a', { class: 'dy-reserve-extra', href: reserve.desc3.jump_url || d.url, ...ext }, reserve.desc3.text));
  }
  card.append(status);
  return card;
}

/** 剩余时间：「剩 3 天」「剩 5 小时」，不到一小时也这么写 */
const voteRemaining = (endAt: number): string => {
  if (!endAt) return '';
  const left = endAt - Date.now();
  if (left <= 0) return '已结束';
  const days = Math.floor(left / 864e5);
  return days >= 1 ? `剩 ${days} 天` : `剩 ${Math.max(1, Math.floor(left / 36e5))} 小时`;
};

/**
 * 投票卡：列表接口只给投票 id，选项和票数走 /x/vote/vote_info，提交走 /x/vote/do_vote（都在 api/dyn.ts）。
 * 投过或已结束就显示结果；没登录点投票提示去登录；详情请求失败退化成指向 opus 页的链接卡。
 */
let voteCardCount = 0;
let pendingVoteViewer: Promise<BiliId | undefined> | undefined;
function voteViewer(): Promise<BiliId | undefined> {
  // 同一批卡片共用在途请求。后续批次重新确认账号，避免在长时间打开的动态页读到旧用户。
  pendingVoteViewer ??= nav(true)
    .then(user => user.isLogin ? positiveId(user.mid) : undefined)
    .finally(() => { pendingVoteViewer = undefined; });
  return pendingVoteViewer;
}

function voteCard(d: Dyn): HTMLElement {
  const group = `margin-vote-${++voteCardCount}`;
  const card = h('section', { class: 'dy-vote', 'aria-label': '投票', 'aria-busy': 'true' },
    h('span', { class: 'dy-vote-sk' }), h('span', { class: 'dy-vote-sk short' }));
  const fallback = () => {
    card.classList.add('is-fallback');
    card.removeAttribute('aria-busy');
    card.replaceChildren(h('a', { class: 'dy-article', href: d.url, ...ext },
      h('span', {}, h('b', {}, d.vote!.title || '投票'), h('span', {}, '投票 · 查看详情'))));
  };
  let account: BiliId | undefined;
  const load = async (mid?: BiliId) => { account = mid; render(await voteInfo(d.vote!.id, d.id, mid)); };
  const render = (info: VoteInfo) => {
    card.removeAttribute('aria-busy');
    card.classList.remove('is-fallback');
    const showResult = info.ended || info.myVotes.length > 0;
    card.dataset.state = info.ended ? 'ended' : showResult ? 'voted' : 'open';
    const total = info.options.reduce((sum, o) => sum + o.cnt, 0);
    const max = Math.max(0, ...info.options.map((o) => o.cnt));
    const status = h('span', { class: 'dy-vote-status', role: 'status' });
    const submit = h('button', { type: 'button', class: 'dy-vote-btn' }, '投票') as HTMLButtonElement;
    submit.disabled = true;
    const list = h('div', { class: 'dy-vote-opts', role: info.multi ? 'group' : 'radiogroup', 'aria-label': info.title || '投票选项' },
      ...info.options.map((o) => {
        const pct = total ? Math.round((o.cnt / total) * 100) : 0;
        const label = o.desc || `选项 ${o.idx}`;
        const input = h('input', { type: info.multi ? 'checkbox' : 'radio', name: group, value: o.idx,
          checked: o.mine || undefined, disabled: showResult || undefined, 'aria-label': label }) as HTMLInputElement;
        const row = h('label', { class: 'dy-vote-opt', 'data-mine': o.mine || undefined, 'data-max': showResult && o.cnt > 0 && o.cnt === max || undefined },
          input,
          h('span', { class: 'dy-vote-opt-text' }, o.img ? h('img', { src: o.img, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : null, label),
          showResult ? h('span', { class: 'dy-vote-bar', 'aria-hidden': 'true' }, h('span', { style: `width:${pct}%` })) : null,
          showResult ? h('span', { class: 'dy-vote-pct' }, `${pct}%`) : null);
        return row;
      }));
    let busy = false;
    const inputs = Array.from(list.querySelectorAll('input'));
    const picks = () => inputs.filter(input => input.checked).map(input => Number(input.value));
    const sync = () => {
      const count = picks().length;
      for (const input of inputs) {
        input.disabled = showResult || busy || (info.multi && !input.checked && count >= info.choiceCount);
        input.parentElement?.toggleAttribute('data-mine', input.checked);
      }
      submit.disabled = busy || !count || count > info.choiceCount;
    };
    list.addEventListener('change', sync);
    submit.addEventListener('click', async (e) => {
      e.stopPropagation();
      const choices = picks();
      if (busy || showResult || !choices.length || choices.length > info.choiceCount) return;
      busy = true; sync(); submit.setAttribute('aria-busy', 'true'); status.textContent = '';
      try {
        const mid = await voteViewer();
        if (!mid) { toast(card, '登录后才能投票'); return; }
        if (String(mid) !== String(account)) { await load(mid); toast(card, '账号已切换，请重新选择'); return; }
        if (info.endAt && info.endAt <= Date.now()) { render({ ...info, ended: true }); return; }
        render(await castVote(info, choices, mid)); toast(card, '投票成功');
      } catch (error) { status.textContent = (error as Error).message || '投票失败，请稍后重试'; }
      finally { busy = false; sync(); submit.removeAttribute('aria-busy'); }
    });
    const foot = h('div', { class: 'dy-vote-foot' },
      h('span', { class: 'dy-vote-time' }, info.ended ? '已结束' : voteRemaining(info.endAt)), status,
      showResult
        ? h('a', { class: 'dy-vote-btn is-link', href: d.url, ...ext }, info.myVotes.length && !info.ended ? '已投 · 查看详情' : '查看详情')
        : submit);
    const parts: (Node | null)[] = [
      h('div', { class: 'dy-vote-head' }, h('b', { class: 'dy-vote-title' }, info.title || d.vote!.title || '投票'),
        h('span', { class: 'dy-vote-meta' }, [info.multi ? `多选 · 最多 ${info.choiceCount} 项` : '', `${fmtCount(info.joinNum)} 人参与`].filter(Boolean).join(' · '))),
      info.desc ? h('p', { class: 'dy-vote-desc' }, info.desc) : null,
      list, foot,
    ];
    card.replaceChildren(...parts.filter((n): n is Node => !!n));
  };
  voteViewer().then(load).catch(fallback);
  return card;
}

function kindLabel(d: Dyn): string {
  if (d.orig) return 'REPOST';
  if (d.live) return 'LIVE';
  if (d.video) return 'VIDEO';
  if (d.article) return 'ARTICLE';
  if (d.pics.length) return 'PHOTO';
  if (d.blocked?.charging) return 'CHARGING';
  if (d.blocked) return 'NOTICE';
  return 'NOTE';
}

function replyBody(r: Reply, type: number, oid: string): (Node | string)[] {
  const video = type === 1 ? 'av' + oid : undefined;
  return r.richText ? richText(r.text, r.richText, video) : replyText(r.text, r.emotes, video);
}

function replyRow(r: Reply, ownerMid: BiliId, type: number, oid: string, onReply?: () => void, isSub = false): HTMLElement {
  const pictures = r.pics.length ? h('div', { class: `dy-r-pics n${Math.min(r.pics.length, 3)}` },
    ...r.pics.map((src, i) => {
      const link = h('a', { href: src, 'aria-label': `查看评论图片 ${i + 1}`, ...ext },
        h('img', { src, alt: `评论图片 ${i + 1}`, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }));
      link.addEventListener('click', (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        openLightbox(r.pics, i, link.getRootNode());
      });
      return link;
    })) : null;
  const count = h('span', {}, fmtCount(r.like));
  const like = h('button', { class: 'dy-r-like', type: 'button', 'aria-label': '点赞评论', 'aria-pressed': String(r.liked) }, icon(ICONS.like), count);
  like.disabled = !/^\d+$/.test(r.rpid);
  like.addEventListener('click', async () => {
    if (like.disabled || like.hasAttribute('aria-busy')) return;
    like.setAttribute('aria-busy', 'true');
    const next = !r.liked;
    try {
      await dynReplyLike(type, oid, r.rpid, next);
      r.liked = next;
      r.like = Math.max(0, r.like + (next ? 1 : -1));
      like.setAttribute('aria-pressed', String(next));
      count.textContent = fmtCount(r.like);
    } catch (error) {
      const root = like.closest<HTMLElement>('.app');
      if (root) toast(root, `操作失败：${(error as Error).message}`);
    } finally { like.removeAttribute('aria-busy'); }
  });
  return h('div', { class: 'dy-r' },
    h('a', { class: `dy-r-face${r.pendant ? ' has-pendant' : ''}`, href: `https://space.bilibili.com/${r.mid}`, ...ext },
      h('img', { class: 'dy-r-avatar', src: r.face ? `${r.face}@64w_64h_1c.webp` : '', alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }),
      r.pendant ? h('img', { class: 'dy-r-pendant', src: r.pendant, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }) : null),
    h('div', { class: 'dy-r-b' },
      replyUser(r, ownerMid, !isSub),
      h('p', {}, ...replyBody(r, type, oid)),
      pictures,
      h('span', { class: 'dy-r-meta' }, [fmtAgo(r.ts), r.location].filter(Boolean).join(' · '), like,
        replyMenu(r, type, oid),
        onReply ? h('button', { type: 'button', class: 'dy-r-reply', 'aria-label': `回复 ${r.name}`, onclick: onReply }, '回复') : null)));
}

type AppendReply = (reply: Reply | HTMLElement, parent: string) => void;

/** 21st 嵌套回复的缩进与收起交互；B 站楼中楼按根评论分页，首次展开才请求。 */
function replyThread(r: Reply, type: number, oid: string, active: () => boolean, ownerMid: BiliId,
  onReply: (target: Reply, root: string, append: AppendReply) => void): HTMLElement {
  const choose = (target: Reply) => onReply(target, r.rpid, append);
  const row = replyRow(r, ownerMid, type, oid, () => choose(r));
  const toggle = h('button', { type: 'button', class: 'dy-replies-toggle', 'aria-expanded': 'false' }, `展开 ${r.rcount} 条回复`);
  toggle.hidden = !r.rcount;
  const status = h('div', { class: 'dy-rempty', role: 'status' });
  const more = h('button', { type: 'button', class: 'dy-replies-more' }, '加载更多回复') as HTMLButtonElement;
  const list = h('div', { class: 'dy-sublist', hidden: '' }, status, more);
  const authors = new Map([[r.rpid, { mid: r.mid, name: r.name }]]);
  let page = 0, busy = false;
  const nodes = new Map<string, QuoteReply>([[r.rpid, { row, name: r.name, text: r.text, pictures: r.pics, renderText: () => replyBody(r, type, oid) }]]);
  const parents = new Map<string, string>();
  const waiting = new Map<string, QuoteReply[]>();
  const tree = () => !!list.closest('[data-reply-tree]');
  const quote = (entry: QuoteReply) => syncQuote(entry.row.querySelector('.dy-r-b > p')!, entry);
  const insert = (reply: Reply | HTMLElement, parent: string) => {
    const local = reply instanceof HTMLElement;
    const id = local ? 'pending-' + nodes.size : reply.rpid;
    if (nodes.has(id)) return;
    if (!local) authors.set(id, { mid: reply.mid, name: reply.name });
    const child = local ? reply : replyRow(reply, ownerMid, type, oid, () => choose(reply), true);
    if (id === parent) parent = r.rpid;
    const entry: QuoteReply = {
      row: child, name: local ? '我' : reply.name,
      text: local ? child.querySelector('p')?.textContent ?? '' : reply.text,
      renderText: local ? undefined : () => replyBody(reply, type, oid),
      pictures: local ? undefined : reply.pics,
      get parent() { return nodes.get(parent); },
    };
    nodes.set(id, entry);
    parents.set(id, parent);
    child.dataset.replyId = id;
    list.insertBefore(child, status);
    if (parent !== r.rpid) {
      if (!entry.parent) {
        const pending = waiting.get(parent) ?? [];
        pending.push(entry);
        waiting.set(parent, pending);
      }
      if (!tree()) quote(entry);
      child.querySelector('.dy-r-meta')?.append(h('button', {
        type: 'button', class: 'dy-context', hidden: true, onclick: () => {
          const el = entry.parent?.row;
          if (!el) { status.textContent = '原回复尚未加载或已删除'; return; }
          el.scrollIntoView({ block: 'center' });
          el.animate([{ background: 'var(--chip)' }, { background: 'transparent' }], { duration: 1200 });
        },
      }, '查看上文'));
    }
    // 跨页补齐只更新等候此 ID 的引用，旧回复的顺序、缩进和高度都不变。
    if (!tree()) for (const pending of waiting.get(id) ?? []) quote(pending);
    waiting.delete(id);
  };
  const arrangeTree = () => {
    const byParent = new Map<string, string[]>();
    for (const [id, parent] of parents) {
      const key = nodes.has(parent) && parent !== id ? parent : r.rpid;
      const siblings = byParent.get(key) ?? [];
      siblings.push(id);
      byParent.set(key, siblings);
    }
    const seen = new Set<string>();
    let cursor: Element | null = list.firstElementChild;
    const visit = (id: string, depth: number) => {
      if (seen.has(id)) return;
      seen.add(id);
      const child = nodes.get(id)!.row;
      // 只按当前能接上的上文缩进；父回复可能已删除，也可能在下一页。
      child.classList.toggle('dy-deeper', depth > 0);
      child.classList.toggle('dy-third', depth > 1);
      child.querySelector('.dy-context')?.toggleAttribute('hidden', depth === 0);
      if (child !== cursor) list.insertBefore(child, cursor);
      cursor = child.nextElementSibling;
      for (const next of byParent.get(id) ?? []) visit(next, depth + 1);
    };
    for (const id of byParent.get(r.rpid) ?? []) visit(id, 0);
    for (const id of parents.keys()) visit(id, 0);
  };
  list.addEventListener('margin:reply-layout', () => {
    const nested = tree();
    for (const [id, parent] of parents) {
      const entry = nodes.get(id)!;
      if (parent !== r.rpid) syncQuote(entry.row.querySelector('.dy-r-b > p')!, nested ? undefined : entry);
      if (!nested) {
        entry.row.classList.remove('dy-deeper', 'dy-third');
        entry.row.querySelector('.dy-context')?.setAttribute('hidden', '');
        list.insertBefore(entry.row, status);
      }
    }
    if (nested) arrangeTree();
  });
  const load = async () => {
    if (busy || !active()) return;
    busy = true; more.disabled = true; status.textContent = '加载中…';
    try {
      const result = await dynSubReplies(type, oid, r.rpid, page + 1, authors);
      if (!active()) return;
      page++;
      for (const reply of result.list) insert(reply, reply.parent && reply.parent !== '0' ? reply.parent : r.rpid);
      if (tree()) arrangeTree();
      status.textContent = authors.size > 1 ? '' : '暂无回复';
      more.textContent = '加载更多回复';
      if (!result.more) {
        if (more.matches(':focus')) toggle.focus({ preventScroll: true });
        more.remove();
      }
    } catch (err) {
      if (!active()) return;
      status.textContent = `回复加载失败：${(err as Error).message}`;
      more.textContent = '重试加载回复';
    } finally { busy = false; more.disabled = false; }
  };
  more.addEventListener('click', () => void load());
  const append: AppendReply = (reply, parent) => {
    if (!active()) return;
    if (!page && r.rcount) void load();
    insert(reply, parent);
    if (tree()) arrangeTree();
    r.rcount++; toggle.hidden = false; toggle.textContent = '收起回复'; toggle.setAttribute('aria-expanded', 'true'); list.hidden = false;
    status.textContent = '';
    if (!page && r.rcount === 1) more.hidden = true;
  };
  toggle.addEventListener('click', () => {
    const open = list.hidden;
    list.hidden = !open; toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? '收起回复' : `展开 ${r.rcount} 条回复`;
    if (open && !page) void load();
  });
  row.querySelector('.dy-r-b')!.append(toggle, list);
  return row;
}

/**
 * 动态卡底部互动条（v0.50，B 站评论建议：点赞、转发、评论不用跳详情页）。
 * 赞：直接切换；转发：卡片里展开一句话输入框，点「转发」才发出；评论：卡片里展开热门评论 + 输入框，
 * 评论参考 21st cnippet-dev Collapsible：页内展开/收起，保留已读内容和草稿，按需分页。
 */
function actions(d: Dyn): HTMLElement {
  const bar = h('div', { class: 'dy-stat dy-acts' });
  const wrap = h('div', { class: 'dy-foot' }, bar);
  const say = (t: string) => { const tip = h('span', { class: 'dy-tip', role: 'status' }, t); bar.querySelector('.dy-tip')?.remove(); bar.append(tip); setTimeout(() => tip.remove(), 2400); };
  // 转发
  const fwd = h('button', { type: 'button', class: 'dy-act', 'aria-expanded': 'false' }, `转发 ${fmtCount(d.stat.forward)}`);
  let fwdBox: HTMLElement | null = null;
  fwd.addEventListener('click', (e) => {
    e.stopPropagation();
    if (fwdBox) { fwdBox.remove(); fwdBox = null; fwd.setAttribute('aria-expanded', 'false'); return; }
    closeCmt();
    const ta = h('textarea', { class: 'dy-in', rows: '2', maxlength: '233', placeholder: '说点什么（可留空）' }) as HTMLTextAreaElement;
    const send = h('button', { type: 'button', class: 'dy-send' }, '转发');
    send.addEventListener('click', async () => {
      send.setAttribute('disabled', '');
      try {
        await dynRepost(d.id, ta.value.trim());
        d.stat.forward++; fwd.textContent = `转发 ${fmtCount(d.stat.forward)}`;
        fwdBox?.remove(); fwdBox = null; fwd.setAttribute('aria-expanded', 'false'); say('已转发');
      } catch (err) { send.removeAttribute('disabled'); say(`转发失败：${(err as Error).message}`); }
    });
    fwdBox = h('div', { class: 'dy-box' }, ta, h('div', { class: 'dy-box-foot' }, send));
    wrap.append(fwdBox); fwd.setAttribute('aria-expanded', 'true'); ta.focus();
  });
  // 评论
  const canCmt = !!d.id;
  const cmt = canCmt
    ? h('button', { type: 'button', class: 'dy-act', 'aria-expanded': 'false' }, `评论 ${fmtCount(d.stat.comment)}`)
    : d.url ? h('a', { class: 'dy-cmt', href: `${d.url}#comment`, ...ext, title: '查看评论' }, `评论 ${fmtCount(d.stat.comment)}`) : h('span', {}, `评论 ${fmtCount(d.stat.comment)}`);
  let cmtBox: HTMLElement | null = null;
  let commentGen = 0;
  function closeCmt(): void { if (cmtBox) cmtBox.hidden = true; if (canCmt) cmt.setAttribute('aria-expanded', 'false'); }
  if (canCmt) cmt.addEventListener('click', (e) => {
    e.stopPropagation();
    if (cmtBox) {
      if (!cmtBox.hidden) closeCmt();
      else { fwdBox?.remove(); fwdBox = null; fwd.setAttribute('aria-expanded', 'false'); cmtBox.hidden = false; cmt.setAttribute('aria-expanded', 'true'); }
      return;
    }
    const gen = ++commentGen;
    fwdBox?.remove(); fwdBox = null; fwd.setAttribute('aria-expanded', 'false');
    const status = h('div', { class: 'dy-rempty', role: 'status' });
    const list = h('div', { class: 'dy-rlist' });
    const ta = h('textarea', { class: 'dy-in', rows: '1', maxlength: '1000', placeholder: '发一条友善的评论', 'aria-label': '发表评论' }) as HTMLTextAreaElement;
    const send = h('button', { type: 'button', class: 'dy-send', disabled: '' }, '发布') as HTMLButtonElement;
    let replyTo: { target: Reply; root: string; append: AppendReply } | null = null;
    const replyLabel = h('span');
    let pendingTarget = '';
    const clearReply = () => { pendingTarget = ''; replyTo = null; replyContext.hidden = true; ta.placeholder = '发一条友善的评论'; };
    const replyContext = h('div', { class: 'dy-reply-context', hidden: '' }, replyLabel,
      h('button', { type: 'button', class: 'dy-reply-cancel', onclick: () => { clearReply(); saveDraft(); ta.focus({ preventScroll: true }); } }, '取消回复'));
    const chooseReply = (target: Reply, root: string, append: AppendReply) => {
      replyTo = { target, root, append }; replyLabel.replaceChildren('回复 ', mentionLink(`@${target.name}`, target.mid)); replyContext.hidden = false;
      pendingTarget = ''; saveDraft(); ta.placeholder = `回复 @${target.name}`; ta.focus();
    };
    const tools = commentTools(ta, say);
    const saveDraft = textDraft('reply:' + d.id, () => ta.value, (value, context) => {
      if (!ta.isConnected || replyTo) return;
      ta.value = value;
      for (const [name, mid] of Object.entries(context?.mentions ?? {})) tools.mentions.set(name, mid);
      pendingTarget = context?.target ?? '';
      if (pendingTarget) {
        replyContext.hidden = false;
        replyLabel.textContent = '草稿原回复 @' + pendingTarget + '，请重新选择回复对象';
      }
      say('已恢复文字草稿');
    }, () => ({target: replyTo?.target.name || pendingTarget, mentions: Object.fromEntries(tools.mentions)}));
    ta.addEventListener('input', saveDraft);
    const { order } = tools;
    let posting = false;
    const post = async () => {
      const msg = ta.value.trim();
      if ((!msg && !tools.hasPictures()) || posting || send.disabled || !d.cmtType || !d.cmtOid) return;
      if (pendingTarget) { say('请重新选择回复对象，或取消回复后发为主评论'); return; }
      const target = replyTo;
      posting = true; tools.el.disabled = true; send.disabled = true; send.setAttribute('aria-busy', 'true'); send.dataset.marginSending = '';
      try {
        const fields = await tools.fields(msg);
        if (!fields || gen !== commentGen || !cmtBox?.isConnected) return;
        const reply = await dynReply(d.cmtType!, d.cmtOid!, msg, target ? { root: target.root, parent: target.target.rpid } : undefined, fields);
        if (gen !== commentGen || !cmtBox.isConnected) return;
        tools.clear();
        if (ta.value.trim() === msg && replyTo === target) { ta.value = ''; saveDraft(); clearReply(); }
        d.stat.comment++; cmt.textContent = `评论 ${fmtCount(d.stat.comment)}`;
        status.textContent = '';
        const posted = reply ?? h('div', { class: 'dy-r mine' }, h('div', { class: 'dy-r-b' },
          h('b', {}, target ? '我 回复 ' : '我', target ? mentionLink(`@${target.target.name}`, target.target.mid) : null),
          h('p', {}, ...richText(msg, inlineParts(msg, fields.mentions)))));
        if (target) target.append(posted, target.target.rpid);
        else list.prepend(posted instanceof HTMLElement ? posted
          : replyThread(posted, d.cmtType!, d.cmtOid!, () => gen === commentGen && !!cmtBox?.isConnected, d.mid, chooseReply));
      } catch (err) { say(`发布失败：${(err as Error).message}`); }
      finally { posting = false; tools.el.disabled = false; send.disabled = false; send.removeAttribute('aria-busy'); delete send.dataset.marginSending; }
    };
    send.addEventListener('click', post);
    ta.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && ev.keyCode !== 229) { ev.preventDefault(); post(); } });
    const more = h('button', { type: 'button', class: 'dy-comment-more', hidden: '' }, '加载更多评论') as HTMLButtonElement;
    const collapse = h('button', { type: 'button', class: 'dy-comment-collapse', onclick: () => {
      closeCmt();
      cmt.focus({ preventScroll: true });
      const rect = cmt.getBoundingClientRect();
      if (rect.top < 88 || rect.bottom > window.innerHeight) {
        cmt.scrollIntoView({ block: 'center', behavior: 'instant' });
      }
    } }, icon(ICONS.top), '收起评论');
    cmtBox = h('div', { class: 'dy-box dy-cbox', id: `dy-comments-${d.id}`, role: 'region', 'aria-label': `${d.author} 的动态评论` },
      replyContext, h('div', { class: 'dy-box-row' }, ta, send), tools.el, list, status, h('div', { class: 'dy-comment-footer' }, more, collapse));
    cmt.setAttribute('aria-controls', cmtBox.id);
    wrap.append(cmtBox); cmt.setAttribute('aria-expanded', 'true');
    observeDynamicGlass(cmtBox);
    decorateSendButton(send);
    let pn = 0, loading = false;
    const seen = new Set<string>();
    const load = async () => {
      if (loading) return;
      loading = true; order.disabled = true; more.disabled = true; status.textContent = '加载中…';
      try {
        const target = await dynCommentTarget(d);
        if (!target) throw new Error('暂时无法读取此动态的评论，请稍后重试');
        if (gen !== commentGen || !cmtBox?.isConnected) return;
        send.disabled = posting;
        const result = await dynReplies(target.type, target.oid, 8, pn + 1, order.value === '0' ? 0 : 1);
        if (gen !== commentGen || !cmtBox?.isConnected) return;
        pn++;
        for (const reply of result.list) if (!seen.has(reply.rpid)) {
          seen.add(reply.rpid); list.append(replyThread(reply, target.type, target.oid, () => gen === commentGen && !!cmtBox?.isConnected, d.mid, chooseReply));
        }
        status.textContent = seen.size ? '' : '还没有评论'; more.hidden = !result.more; more.textContent = '加载更多评论';
      } catch (err) {
        if (gen === commentGen && cmtBox?.isConnected) { status.textContent = `评论加载失败：${(err as Error).message}`; more.hidden = false; more.textContent = '重试加载评论'; }
      } finally { loading = false; order.disabled = false; more.disabled = false; }
    };
    order.onchange = () => {
      if (replyTo) { order.value = order.value === '1' ? '0' : '1'; say('请先完成或取消回复'); return; }
      pn = 0; seen.clear(); list.replaceChildren(); void load();
    };
    more.addEventListener('click', () => { void load(); });
    void load();
  });
  // 赞
  const like = h('button', { type: 'button', class: 'dy-act dy-like', 'aria-pressed': String(!!d.liked) }, `赞 ${fmtCount(d.stat.like)}`);
  like.addEventListener('click', async (e) => {
    e.stopPropagation();
    const on = !d.liked;
    like.setAttribute('disabled', '');
    try {
      await dynLike(d.id, on);
      d.liked = on; d.stat.like += on ? 1 : -1;
      like.setAttribute('aria-pressed', String(on)); like.textContent = `赞 ${fmtCount(d.stat.like)}`;
    } catch (err) { say(`操作失败：${(err as Error).message}`); }
    like.removeAttribute('disabled');
  });
  bar.append(fwd, cmt, like);
  return wrap;
}
