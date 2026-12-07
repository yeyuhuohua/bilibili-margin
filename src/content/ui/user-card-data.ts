/* eslint-disable @typescript-eslint/no-explicit-any */
import { positiveId, type BiliId } from '../../shared/json';
import { https as toHttps } from '../api/http';

export type UserSex = 'male' | 'female' | '';

export interface UserCardInfo {
  mid: string;
  name: string;
  face: string;
  sex: UserSex;
  banner: string;
  sign: string;
  level: number;
  senior: boolean;
  vip: string;
  following: number;
  follower: number;
  likes: number | null;
  officialType: -1 | 0 | 1;
  officialTitle: string;
  isFollowing: boolean;
}

export interface CardPlacement {
  left: number;
  top: number;
  origin: string;
}

const normalizeImg = (u: unknown): string => {
  const s = String(u ?? '').trim();
  if (!s) return '';
  if (/^bfs\//.test(s) || /^\/bfs\//.test(s)) return `https://i0.hdslb.com/${s.replace(/^\//, '')}`;
  return toHttps(s);
};

const toNonNegInt = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
};

/** 解析 /x/web-interface/card 返回数据为名片结构；字段语义对齐视频播放页 .user-card-m-exp。 */
export function parseUserCard(raw: unknown, fallbackMid: BiliId): UserCardInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, any>;
  const c = data.card && typeof data.card === 'object' ? data.card : null;
  if (!c) return null;
  const rawMid = positiveId(c.mid) ?? positiveId(fallbackMid);
  if (!rawMid) return null;
  const mid = String(rawMid);

  const off = c.Official && typeof c.Official === 'object' ? c.Official : null;
  const offVerify = c.official_verify && typeof c.official_verify === 'object' ? c.official_verify : null;
  const rawType = typeof off?.type === 'number' ? off.type : typeof offVerify?.type === 'number' ? offVerify.type : -1;
  const role = Number(off?.role) || 0;
  let officialType: -1 | 0 | 1 = -1;
  if (rawType === 1 || [3, 4, 5, 6].includes(role)) officialType = 1;
  else if (rawType === 0 || [1, 2, 7, 9].includes(role)) officialType = 0;
  const officialTitle = String(off?.title || offVerify?.desc || '').trim();
  if (officialType < 0 && !officialTitle) officialType = -1;

  const vipObj = c.vip && typeof c.vip === 'object' ? c.vip : null;
  const vipActive = vipObj?.status === 1 || vipObj?.vipStatus === 1;
  const vipLabel = String(vipObj?.label?.text ?? '').trim();
  const vipType = Number(vipObj?.type ?? vipObj?.vipType) || 0;
  const vip = vipLabel || (vipActive ? (vipType === 2 ? '年度大会员' : vipType === 1 ? '大会员' : '') : '');

  const likeRaw = data.like_num;
  const likes = likeRaw != null && likeRaw !== '' && Number.isFinite(Number(likeRaw)) && Number(likeRaw) >= 0
    ? Math.floor(Number(likeRaw))
    : null;

  const rawSex = String(c.sex ?? '').trim();
  const sex: UserSex = rawSex === '男' ? 'male' : rawSex === '女' ? 'female' : '';

  const space = data.space && typeof data.space === 'object' ? data.space : null;
  return {
    mid,
    name: String(c.name ?? '').trim() || `UID ${mid}`,
    face: normalizeImg(c.face),
    sex,
    banner: normalizeImg(space?.l_img || space?.s_img),
    sign: String(off?.desc || c.sign || '').trim(),
    level: Math.max(0, Math.min(6, Math.floor(Number(c.level_info?.current_level) || 0))),
    senior: Number(c.is_senior_member) === 1,
    vip,
    following: toNonNegInt(c.attention ?? c.friend),
    follower: toNonNegInt(data.follower ?? c.fans),
    likes,
    officialType,
    officialTitle,
    isFollowing: Boolean(data.following),
  };
}

/** 计算名片弹窗在视口内的安全位置：优先放触发器下方，空间不足翻到上方；侧栏头像优先放右侧。 */
export function placeUserCard(
  anchor: { left: number; right: number; top: number; bottom: number },
  cardW: number,
  cardH: number,
  viewportW: number,
  viewportH: number,
  preferSide = false,
): CardPlacement {
  const pad = 12;
  const gap = 10;
  const maxLeft = Math.max(pad, viewportW - cardW - pad);
  const maxTop = Math.max(pad, viewportH - cardH - pad);

  if (preferSide && anchor.right + gap + cardW <= viewportW - pad) {
    const left = Math.min(maxLeft, Math.max(pad, anchor.right + gap));
    const top = Math.min(maxTop, Math.max(pad, anchor.top - 12));
    return { left: Math.round(left), top: Math.round(top), origin: 'left top' };
  }

  const fitsBelow = anchor.bottom + gap + cardH <= viewportH - pad;
  const fitsAbove = anchor.top - gap - cardH >= pad;
  const placeAbove = !fitsBelow && (fitsAbove || anchor.top > viewportH - anchor.bottom);
  const rawTop = placeAbove ? anchor.top - gap - cardH : anchor.bottom + gap;
  const left = Math.min(maxLeft, Math.max(pad, anchor.left));
  const top = Math.min(maxTop, Math.max(pad, rawTop));
  return {
    left: Math.round(left),
    top: Math.round(top),
    origin: `${left < anchor.left ? 'right' : 'left'} ${placeAbove ? 'bottom' : 'top'}`,
  };
}
