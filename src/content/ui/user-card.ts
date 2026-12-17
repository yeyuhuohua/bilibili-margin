/* eslint-disable @typescript-eslint/no-explicit-any */
import { positiveId, type BiliId } from '../../shared/json';
import { csrf, getJSON } from '../api/http';
import { invalidateFollowStatus } from '../api/follow-status';
import { follow } from '../api/space';
import { fmtCount, h, svg } from '../dom';
import { toast } from './controls';
import { parseUserCard, placeUserCard, type UserCardInfo, type UserSex } from './user-card-data';
import { USER_LEVEL_SVGS, type UserLevelKey } from './user-card-levels';

export type { UserCardInfo, UserSex, CardPlacement } from './user-card-data';
export { parseUserCard, placeUserCard } from './user-card-data';

export interface UserCardSeed {
  mid: string;
  name: string;
  face: string;
  preferSide: boolean;
}

const CARD_TTL = 5 * 60_000;
const CARD_MAX = 64;
const SHOW_DELAY = 260;
const HIDE_DELAY = 220;
const DEFAULT_BANNER = 'https://i0.hdslb.com/bfs/static/c9dae917e24b4fc17c4d544caf6b6c0b17f8692b.jpg';

const cardCache = new Map<string, { at: number; info: UserCardInfo }>();
const inflight = new Map<string, Promise<UserCardInfo>>();
const levelTemplateCache = new Map<UserLevelKey, Node>();

export function clearUserCardCache(): void {
  cardCache.clear();
  inflight.clear();
}

export function updateCachedUserFollow(mid: BiliId, next: boolean): void {
  const key = String(mid);
  const hit = cardCache.get(key);
  if (!hit || hit.info.isFollowing === next) return;
  hit.info = {
    ...hit.info,
    isFollowing: next,
    follower: Math.max(0, hit.info.follower + (next ? 1 : -1)),
  };
}

export async function fetchUserCard(mid: BiliId): Promise<UserCardInfo> {
  const key = String(mid);
  const hit = cardCache.get(key);
  if (hit && Date.now() - hit.at < CARD_TTL) return hit.info;
  let pending = inflight.get(key);
  if (!pending) {
    pending = getJSON<any>('/x/web-interface/card', { mid: key, photo: 'true' }).then((data) => {
      const info = parseUserCard(data, key);
      if (!info) throw new Error('名片资料暂不可用');
      if (cardCache.size >= CARD_MAX) cardCache.delete(cardCache.keys().next().value!);
      cardCache.set(key, { at: Date.now(), info });
      return info;
    }).finally(() => { inflight.delete(key); });
    inflight.set(key, pending);
  }
  return pending;
}

const TRIGGER_SELECTOR = [
  '.dy-by-face',
  '.dy-by-name',
  '.dy-r-face',
  '.dy-r-name',
  'a.dy-mention',
  '.fd-up[data-mid]:not([data-mid="0"]) .fd-up-face',
  '.fd-follow-row[data-mid] .fd-follow-face',
  '.fd-live-row[data-mid] .fd-live-face',
].join(', ');

function midFromHref(href: string | null): string {
  if (!href) return '';
  const id = positiveId(href.match(/space\.bilibili\.com\/(?:[a-z-]+\/)?(\d+)/i)?.[1]);
  return id ? String(id) : '';
}

function resolveTrigger(target: EventTarget | null): { el: HTMLElement; seed: UserCardSeed } | null {
  if (!(target instanceof Element)) return null;
  const el = target.closest<HTMLElement>(TRIGGER_SELECTOR);
  if (!el || el.closest('.fd-me')) return null;

  const owner = el.closest<HTMLElement>('[data-mid]');
  const rawMid = positiveId(el.dataset.mid) ?? positiveId(midFromHref(el.getAttribute('href'))) ?? positiveId(owner?.dataset.mid);
  if (!rawMid) return null;
  const mid = String(rawMid);

  let face = '';
  const img = el instanceof HTMLImageElement ? el : el.querySelector<HTMLImageElement>('img');
  if (img?.src) face = img.src;
  else if (el.classList.contains('dy-by-name')) {
    face = el.closest('.dy-by')?.querySelector<HTMLImageElement>('.dy-by-face img')?.src ?? '';
  } else if (el.classList.contains('dy-r-name')) {
    face = el.closest('.dy-r')?.querySelector<HTMLImageElement>('.dy-r-face img')?.src ?? '';
  }

  let name = '';
  if (el.classList.contains('dy-mention')) {
    name = el.textContent?.trim().replace(/^@/, '') ?? '';
  } else if (el.classList.contains('dy-by-name') || el.classList.contains('dy-r-name')) {
    name = el.textContent?.trim() ?? '';
  } else if (el.classList.contains('dy-by-face')) {
    name = el.closest('.dy-by')?.querySelector('.dy-by-name')?.textContent?.trim() ?? '';
  } else if (el.classList.contains('dy-r-face')) {
    name = el.closest('.dy-r')?.querySelector('.dy-r-name')?.textContent?.trim() ?? '';
  } else if (owner?.classList.contains('fd-up')) {
    name = owner.querySelector('.fd-up-name')?.textContent?.trim() ?? '';
  } else if (owner?.classList.contains('fd-follow-row')) {
    name = owner.querySelector('.fd-follow-name')?.textContent?.trim() ?? '';
  } else if (owner?.classList.contains('fd-live-row')) {
    name = owner.querySelector('.fd-live-b b')?.textContent?.trim() ?? '';
  }

  return {
    el,
    seed: {
      mid,
      name,
      face,
      preferSide: Boolean(el.closest('.fd-left')),
    },
  };
}

const OFFICIAL_BOLT = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="7" fill="currentColor" stroke="#fff" stroke-width="1"/><path d="M8.9 3.6 5 8.6h2.8l-.6 3.7 4-5.2H8.4l.5-3.5Z" fill="#fff"/></svg>';
const SEX_FALLBACK: Record<'male' | 'female', string> = {
  male: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="#23ade5" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="6.5" cy="9.5" r="3.6"/><path d="M9.2 6.8 13 3m0 0h-3m3 0v3"/></svg>',
  female: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="#fb7299" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="8" cy="6.2" r="3.5"/><path d="M8 9.7v4.1M6 12h4"/></svg>',
};

const sizedImg = (url: string, suffix: string): string =>
  !url ? '' : (/^data:|[@?]/i.test(url) ? url : `${url}${suffix}`);

function sexBadge(sex: UserSex): HTMLElement | null {
  if (!sex) return null;
  const label = sex === 'male' ? '男' : '女';
  const wrap = h('span', { class: `uc-sex is-${sex}`, title: label, 'aria-label': label });
  const img = h('img', {
    src: `https://i0.hdslb.com/bfs/static/jinkela/video/asserts/${sex === 'male' ? 'man' : 'women'}.png`,
    alt: label,
    width: '16',
    height: '16',
    decoding: 'async',
    referrerpolicy: 'no-referrer',
  });
  img.addEventListener('error', () => { wrap.replaceChildren(svg(SEX_FALLBACK[sex])); }, { once: true });
  wrap.append(img);
  return wrap;
}

function officialBadge(type: -1 | 0 | 1, title: string): HTMLElement {
  const kind = type === 1 ? '机构' : type === 0 ? '个人' : '';
  const text = kind && !/^(?:bilibili\s*)?(?:机构认证|个人认证)/i.test(title)
    ? `bilibili${kind}认证${title ? `：${title}` : ''}`
    : title;
  const kindClass = type === 1 ? ' is-org' : type === 0 ? ' is-person' : '';
  let iconWrap: HTMLElement | null = null;
  if (type === 0 || type === 1) {
    iconWrap = h('span', { class: 'uc-official-ic' });
    const img = h('img', {
      src: `https://i0.hdslb.com/bfs/static/jinkela/video/asserts/${type === 1 ? 'organization' : 'personal'}.png`,
      alt: '',
      width: '14',
      height: '14',
      decoding: 'async',
      referrerpolicy: 'no-referrer',
    });
    img.addEventListener('error', () => { iconWrap!.replaceChildren(svg(OFFICIAL_BOLT)); }, { once: true });
    iconWrap.append(img);
  }
  return h('div', { class: `uc-official${kindClass}` },
    iconWrap,
    h('span', { class: 'uc-official-tx' }, text));
}

function levelBadge(level: number, senior: boolean): HTMLElement | null {
  if (level < 0 || level > 6) return null;
  const key = (senior ? 'h' : String(level)) as UserLevelKey;
  let tmpl = levelTemplateCache.get(key);
  if (!tmpl) {
    tmpl = svg(USER_LEVEL_SVGS[key]);
    levelTemplateCache.set(key, tmpl);
  }
  const title = senior ? '硬核会员' : `用户等级 Lv${level}`;
  return h('a', {
    class: `uc-lv${senior ? ' is-senior' : ''}`,
    href: 'https://www.bilibili.com/html/help.html#k_5',
    target: '_blank',
    rel: 'noopener',
    title,
    'aria-label': title,
  }, tmpl.cloneNode(true));
}

export interface UserCardOptions {
  isSelf?: (mid: string) => boolean;
}

/** 在动态 / 空间容器内挂载 UP 主悬停名片弹窗（与视频播放页映间 .user-card-m-exp 完全一致）。 */
export function attachUserCard(container: HTMLElement, app: HTMLElement, options: UserCardOptions = {}): () => void {
  const card = h('div', { class: 'uc-card', role: 'dialog', 'aria-label': 'UP 主名片', hidden: '' });
  app.append(card);

  const lifetime = new AbortController();
  const { signal } = lifetime;

  let activeEl: HTMLElement | null = null;
  let activeMid = '';
  let activePreferSide = false;
  let showTimer = 0;
  let hideTimer = 0;
  let closeAnimTimer = 0;
  let hoverCard = false;
  let gen = 0;

  const clearTimers = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    clearTimeout(closeAnimTimer);
  };

  const hideNow = () => {
    clearTimers();
    gen++;
    activeEl = null;
    activeMid = '';
    hoverCard = false;
    card.hidden = true;
    delete card.dataset.state;
  };

  const scheduleHide = () => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      if (hoverCard || card.hidden) return;
      gen++;
      activeEl = null;
      activeMid = '';
      card.dataset.state = 'closing';
      clearTimeout(closeAnimTimer);
      closeAnimTimer = window.setTimeout(() => {
        if (card.dataset.state === 'closing') {
          card.hidden = true;
          delete card.dataset.state;
        }
      }, 150);
    }, HIDE_DELAY);
  };

  const position = () => {
    if (card.hidden || !activeEl?.isConnected) return;
    const rect = activeEl.getBoundingClientRect();
    if (!rect.width && !rect.height) { hideNow(); return; }
    const w = card.offsetWidth || 366;
    const hgt = card.offsetHeight || 260;
    const { left, top, origin } = placeUserCard(rect, w, hgt, innerWidth, innerHeight, activePreferSide);
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
    card.style.transformOrigin = origin;
  };

  const renderSkeleton = (seed: UserCardSeed) => {
    const spaceUrl = `https://space.bilibili.com/${seed.mid}`;
    const bg = h('div', { class: 'uc-bg uc-bg-empty' });
    const faceEl = h('a', { class: 'uc-face', href: spaceUrl, target: '_blank', rel: 'noopener', 'aria-label': `${seed.name || 'UP 主'} 的个人空间` },
      seed.face ? h('img', { src: seed.face, alt: '', decoding: 'async', referrerpolicy: 'no-referrer' }) : null);
    const body = h('div', { class: 'uc-body' },
      faceEl,
      h('div', { class: 'uc-user' },
        h('a', { class: 'uc-name', href: spaceUrl, target: '_blank', rel: 'noopener' }, seed.name || '加载中…')),
      h('div', { class: 'uc-sk-stats' }, h('span', { class: 'uc-sk-line' }), h('span', { class: 'uc-sk-line' }), h('span', { class: 'uc-sk-line' })),
      h('div', { class: 'uc-sk-line uc-sk-sign' }));
    card.replaceChildren(bg, body);
  };

  const renderInfo = (info: UserCardInfo) => {
    const spaceUrl = `https://space.bilibili.com/${info.mid}`;
    const rawBanner = info.banner || DEFAULT_BANNER;
    const bg = h('div', { class: 'uc-bg' });
    const bannerSrc = sizedImg(rawBanner, '@760w_220h_1c.webp');
    const bannerImg = h('img', { class: 'uc-bg-img', src: bannerSrc, alt: '', decoding: 'async', referrerpolicy: 'no-referrer' });
    bannerImg.addEventListener('error', () => {
      if (bannerImg.src !== rawBanner) bannerImg.src = rawBanner;
      else if (rawBanner !== DEFAULT_BANNER && bannerImg.src !== DEFAULT_BANNER) bannerImg.src = DEFAULT_BANNER;
      else { bannerImg.remove(); bg.classList.add('uc-bg-empty'); }
    });
    bg.append(bannerImg);

    const faceUrl = sizedImg(info.face, '@120w_120h_1c.webp');
    const faceEl = h('a', { class: 'uc-face', href: spaceUrl, target: '_blank', rel: 'noopener', 'aria-label': `${info.name} 的个人空间` },
      faceUrl ? h('img', { src: faceUrl, alt: '', decoding: 'async', referrerpolicy: 'no-referrer' }) : null);

    const userRow = h('div', { class: 'uc-user' },
      h('a', { class: 'uc-name', href: spaceUrl, target: '_blank', rel: 'noopener' }, info.name),
      sexBadge(info.sex),
      levelBadge(info.level, info.senior),
      info.vip ? h('span', { class: 'uc-vip' }, info.vip) : null);

    const followerVal = h('b', {}, fmtCount(info.follower));
    const statItem = (label: string, val: HTMLElement | string, href?: string) => {
      const inner = [h('span', { class: 'uc-stat-label' }, label), typeof val === 'string' ? h('b', {}, val) : val];
      return href
        ? h('a', { class: 'uc-stat', href, target: '_blank', rel: 'noopener' }, ...inner)
        : h('div', { class: 'uc-stat' }, ...inner);
    };
    const stats = h('div', { class: 'uc-stats' },
      statItem('关注', fmtCount(info.following), `${spaceUrl}/relation/follow`),
      statItem('粉丝', followerVal, `${spaceUrl}/relation/fans`),
      info.likes !== null ? statItem('获赞', fmtCount(info.likes)) : null);

    const official = (info.officialType === 0 || info.officialType === 1 || info.officialTitle)
      ? officialBadge(info.officialType, info.officialTitle)
      : null;
    const sign = info.sign ? h('p', { class: 'uc-sign', title: info.sign }, info.sign) : null;

    let acts: HTMLElement | null = null;
    if (!options.isSelf?.(info.mid)) {
      let following = info.isFollowing;
      let followerCount = info.follower;
      let hoveringFollow = false;
      const followBtn = h('button', {
        type: 'button',
        class: `uc-btn uc-follow${following ? ' is-followed' : ''}`,
        'aria-pressed': String(following),
      }, following ? '已关注' : '+ 关注') as HTMLButtonElement;
      const syncFollowBtn = () => {
        followBtn.classList.toggle('is-followed', following);
        followBtn.setAttribute('aria-pressed', String(following));
        followBtn.textContent = following ? (hoveringFollow ? '取消关注' : '已关注') : '+ 关注';
      };
      followBtn.addEventListener('pointerenter', () => { hoveringFollow = true; if (following) followBtn.textContent = '取消关注'; });
      followBtn.addEventListener('pointerleave', () => { hoveringFollow = false; if (following) followBtn.textContent = '已关注'; });
      followBtn.addEventListener('click', async () => {
        if (followBtn.disabled) return;
        const token = csrf();
        if (!token) { toast(app, '请先登录 B 站账号'); return; }
        const next = !following;
        followBtn.disabled = true;
        try {
          const ok = await follow(info.mid, next, token);
          if (!ok) throw new Error();
          following = next;
          followerCount = Math.max(0, followerCount + (next ? 1 : -1));
          updateCachedUserFollow(info.mid, next);
          invalidateFollowStatus(info.mid);
          followerVal.textContent = fmtCount(followerCount);
          syncFollowBtn();
          toast(app, next ? `已关注 ${info.name}` : `已取消关注 ${info.name}`);
        } catch {
          toast(app, next ? '关注失败，请重试' : '取消关注失败，请重试');
        } finally {
          followBtn.disabled = false;
        }
      });

      const msgBtn = h('a', {
        class: 'uc-btn uc-msg',
        href: `https://message.bilibili.com/#/whisper/mid${info.mid}`,
        target: '_blank',
        rel: 'noopener',
      }, '发消息');

      acts = h('div', { class: 'uc-acts' }, followBtn, msgBtn);
    }

    const body = h('div', { class: 'uc-body' }, faceEl, userRow, stats, official, sign, acts);
    card.replaceChildren(bg, body);
  };

  const openFor = (el: HTMLElement, seed: UserCardSeed) => {
    clearTimeout(hideTimer);
    clearTimeout(closeAnimTimer);
    if (!el.isConnected) return;
    activeEl = el;
    activeMid = seed.mid;
    activePreferSide = seed.preferSide;
    const req = ++gen;

    const cached = cardCache.get(seed.mid);
    if (cached && Date.now() - cached.at < CARD_TTL) {
      renderInfo(cached.info);
      card.hidden = false;
      card.dataset.state = 'open';
      position();
      return;
    }

    renderSkeleton(seed);
    card.hidden = false;
    card.dataset.state = 'open';
    position();

    void fetchUserCard(seed.mid).then((info) => {
      if (req !== gen || card.hidden || activeMid !== seed.mid) return;
      renderInfo(info);
      position();
    }).catch(() => {
      if (req !== gen || card.hidden || activeMid !== seed.mid) return;
      const body = card.querySelector('.uc-body');
      body?.querySelector('.uc-sk-stats')?.remove();
      body?.querySelector('.uc-sk-sign')?.replaceWith(h('p', { class: 'uc-err' }, '名片加载失败，点击头像前往主页'));
      position();
    });
  };

  const triggerFor = (e: Event) => {
    if (container !== document.documentElement) return resolveTrigger(e.target);
    const link = e.composedPath().find(n => n instanceof HTMLAnchorElement && n.classList.contains('dy-mention'));
    return link ? resolveTrigger(link) : null;
  };
  container.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const hit = triggerFor(e);
    if (!hit) return;
    if (activeEl === hit.el && !card.hidden && card.dataset.state === 'open') {
      clearTimeout(hideTimer);
      return;
    }
    clearTimeout(hideTimer);
    clearTimeout(showTimer);
    showTimer = window.setTimeout(() => openFor(hit.el, hit.seed), SHOW_DELAY);
  }, { signal });

  container.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'touch') return;
    const hit = triggerFor(e);
    if (!hit) return;
    const related = e.relatedTarget;
    if (related instanceof Node && (hit.el.contains(related) || card.contains(related))) return;
    clearTimeout(showTimer);
    if (!card.hidden) scheduleHide();
  }, { signal });

  container.addEventListener('click', (e) => {
    const hit = resolveTrigger(e.target);
    if (hit && hit.el.closest('button')) hideNow();
  }, { capture: true, signal });

  card.addEventListener('pointerenter', () => {
    hoverCard = true;
    clearTimeout(hideTimer);
    clearTimeout(closeAnimTimer);
    if (!card.hidden) card.dataset.state = 'open';
  }, { signal });

  card.addEventListener('pointerleave', (e) => {
    hoverCard = false;
    const related = e.relatedTarget;
    if (related instanceof Node && activeEl?.contains(related)) return;
    scheduleHide();
  }, { signal });

  card.addEventListener('click', (e) => {
    if ((e.target as Element | null)?.closest('a[href]')) hideNow();
  }, { signal });

  app.addEventListener('scroll', () => {
    if (!card.hidden && !hoverCard) hideNow();
  }, { passive: true, signal });
  if (container === document.documentElement) window.addEventListener('scroll', hideNow, { passive: true, signal });

  addEventListener('pointerdown', (e) => {
    if (card.hidden) return;
    if (!e.composedPath().includes(card)) hideNow();
  }, { capture: true, signal });

  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !card.hidden) hideNow();
  }, { signal });

  addEventListener('resize', () => {
    if (!card.hidden) position();
  }, { passive: true, signal });

  addEventListener('blur', hideNow, { signal });
  addEventListener('pagehide', hideNow, { signal });

  return () => {
    hideNow();
    lifetime.abort();
    card.remove();
  };
}
