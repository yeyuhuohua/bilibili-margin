/**
 * Bilibili favorites API for personal and public folders, subscribed collections, pageable video lists
 * and search, and followed series. Supports folder creation, deletion, rename, and ordering, plus
 * video removal, move, and copy. Used by the favorites drawer, top-bar popovers, and space pages.
 */
import { positiveId, decimalId, type BiliId } from '../../shared/json';
import { getJSON, nav, postForm, https } from './http';
import type { Video } from './feed';

export interface Folder { id: BiliId; title: string; count: number; cover: string; mid: BiliId; kind?: 'collected' | 'season'; /** 默认收藏夹不能删除 */ isDefault: boolean; isPrivate: boolean; readOnly?: boolean }

/** 其他人的空间只列公开收藏夹；登录者自己的空间也保留私密夹。 */
export async function publicFolders(mid: BiliId, page: number): Promise<{ list: Folder[]; more: boolean }> {
  if (!positiveId(mid)) throw new Error('空间标识无效');
  type Entry = { id: BiliId; title: string; media_count: number; cover?: string; attr?: number };
  const own = await nav().then(n => n.isLogin && decimalId(n.mid) === decimalId(mid), () => false);
  const data = await getJSON<{ list?: Entry[]; count?: number; has_more?: boolean } | null>(
    '/x/v3/fav/folder/created/list', { up_mid: mid, pn: page, ps: 20 });
  let list = data?.list || [], more = data?.has_more ?? page * 20 < (data?.count || 0);
  // 空间公开列表受隐私开关影响；完整列表只用于已核对身份的本人。
  if (own && (!data?.list || (page === 1 && !list.length))) {
    const all = await getJSON<{ list?: Entry[] } | null>('/x/v3/fav/folder/created/list-all', { up_mid: mid });
    list = (all?.list || []).slice((page - 1) * 20, page * 20);
    more = page * 20 < (all?.list?.length || 0);
  }
  return {
    list: list.filter(f => positiveId(f.id) && (own || (Number.isInteger(f.attr) && ((f.attr! & 1) === 0)))).map(f => ({
      id: f.id, title: f.title, count: f.media_count, cover: https(f.cover), mid, isDefault: ((f.attr ?? 0) & 2) === 0, isPrivate: ((f.attr ?? 0) & 1) === 1,
    })),
    more,
  };
}

export async function publicFolder(mid: BiliId, id: BiliId): Promise<Folder> {
  if (!positiveId(mid) || !positiveId(id)) throw new Error('收藏夹标识无效');
  const data = await getJSON<{ id: BiliId; mid: BiliId; title: string; media_count: number; cover?: string; attr: number } | null>('/x/v3/fav/folder/info', { media_id: id });
  if (!data || decimalId(data.id) !== decimalId(id) || decimalId(data.mid) !== decimalId(mid) || !Number.isInteger(data.attr)) throw new Error('收藏夹不可用或不属于当前空间');
  if (data.attr & 1) {
    const own = await nav().then(n => n.isLogin && decimalId(n.mid) === decimalId(mid), () => false);
    if (!own) throw new Error('收藏夹未公开');
  }
  return { id: data.id, mid, title: data.title, count: data.media_count, cover: https(data.cover), isDefault: (data.attr & 2) === 0, isPrivate: (data.attr & 1) === 1 };
}

type CreatedFolder = {
  id: BiliId; title: string; media_count: number; cover?: string; attr?: number; mid?: BiliId; state?: number;
};

async function createdFolders(mid: BiliId, page: number, ...request: [signal?: AbortSignal]) {
  const data = await getJSON<{ list: CreatedFolder[] | null; count?: number; has_more?: boolean }>(
    '/x/v3/fav/folder/created/list', { up_mid: mid, pn: page, ps: 50 }, ...request);
  const raw = data.list ?? [];
  const list = raw.filter(f => positiveId(f.id)).map((f): Folder => ({
    id: f.id, title: f.title, count: f.media_count, cover: https(f.cover), mid: f.mid ?? mid,
    isDefault: ((f.attr ?? 0) & 2) === 0, isPrivate: ((f.attr ?? 0) & 1) === 1,
    readOnly: !Number.isInteger(f.attr) || (f.mid != null && decimalId(f.mid) !== decimalId(mid)) || !!f.state,
  }));
  return {
    list,
    more: data.has_more ?? (data.count != null && page * 50 < data.count),
    complete: list.length === raw.length && (data.has_more != null || data.count != null || raw.length < 50),
  };
}

export async function folders(refreshLogin = false, page = 1): Promise<Folder[] | null> {
  const n = await nav(refreshLogin);
  if (!n?.isLogin || !n.mid || !positiveId(n.mid)) return null;
  return (await createdFolders(n.mid, page)).list;
}

export async function allFolders(refreshLogin = false): Promise<{ list: Folder[]; mid: BiliId; complete: boolean } | null> {
  const n = await nav(refreshLogin);
  const mid = positiveId(n.mid);
  if (!n.isLogin || !mid) return null;
  const list = new Map<string, Folder>();
  let complete = true;
  for (let page = 1; ; page++) {
    const result = await createdFolders(mid, page, AbortSignal.timeout(12_000));
    complete &&= result.complete;
    for (const f of result.list) {
      if (list.has(String(f.id))) complete = false;
      list.set(String(f.id), f);
    }
    if (!result.more) break;
    if (!complete || !result.list.length) { complete = false; break; }
  }
  return { list: [...list.values()], mid, complete };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function collectedFolders(page = 1, refreshLogin = false): Promise<{ list: Folder[]; more: boolean } | null> {
  const n = await nav(refreshLogin);
  if (!n?.isLogin || !n.mid || !positiveId(n.mid)) return null;
  const data = await getJSON<{ list: any[] | null; has_more: boolean }>('/x/v3/fav/folder/collected/list', { up_mid: n.mid, pn: page, ps: 50, platform: 'web' });
  return { list: (data.list ?? []).filter((f) => positiveId(f.id) && (f.type === 11 || f.type === 21)).map((f) => ({
    id: f.id, title: f.title, count: f.media_count, cover: https(f.cover), mid: n.mid!,
    kind: f.type === 21 ? 'season' : 'collected', isDefault: false, isPrivate: false,
  })), more: !!data.has_more };
}

export const folderUrl = (f: Folder) => `https://space.bilibili.com/${f.mid}/favlist?fid=${f.id}${f.kind ? `&ftype=collect&ctype=${f.kind === 'season' ? 21 : 11}` : ''}`;
export const mediaVideo = (m: any, upper = m.upper): Video => ({
  bvid: m.bvid, aid: positiveId(m.id), cid: positiveId(m.ugc?.first_cid) ?? 0, title: m.title,
  cover: https(m.cover), duration: m.duration ?? 0,
  author: upper?.name ?? '', mid: positiveId(upper?.mid) ?? 0, face: upper?.face ?? '',
  views: m.cnt_info?.play ?? 0, danmaku: m.cnt_info?.danmaku ?? 0, pubdate: m.fav_time ?? m.pubtime ?? 0,
});

/** 原站的订阅合集接口一次返回完整 medias，由收藏抽屉缓存并分批展示。 */
export async function seasonVideos(id: BiliId): Promise<Video[]> {
  if (!positiveId(id)) throw new Error('收藏夹标识无效');
  const data = await getJSON<{ medias: any[] | null; info?: { upper?: any } }>('/x/space/fav/season/list', { season_id: id }, AbortSignal.timeout(12_000));
  return (data.medias ?? []).filter((m) => m.bvid && (m.attr == null || m.attr === 0)).map((m) => mediaVideo(m, m.upper ?? data.info?.upper));
}

export async function folderEntries(
  id: BiliId,
  page: number,
  keyword?: string,
  scope: 'folder' | 'all' = 'folder',
): Promise<{ list: Video[]; invalid: { aid: BiliId; title: string }[]; more: boolean }> {
  if (!positiveId(id)) throw new Error('收藏夹标识无效');
  const q = keyword?.trim();
  const data = await getJSON<{ medias: any[] | null; has_more: boolean }>(
    '/x/v3/fav/resource/list',
    { media_id: id, pn: page, ps: 20, platform: 'web', ...(q ? { keyword: q, ...(scope === 'all' ? { type: 1 } : {}) } : {}) },
    AbortSignal.timeout(12_000),
  );
  const list = (data.medias ?? [])
    .filter((m) => m.type === 2 && m.bvid && m.attr === 0)
    .map((m) => mediaVideo(m));
  const invalid = (data.medias ?? []).flatMap(m => {
    const aid = positiveId(m.id);
    return aid && m.type === 2 && (m.attr === 9 || m.attr === 1 && m.title === '已失效视频')
      ? [{ aid, title: String(m.title || '已失效视频') }] : [];
  });
  return { list, invalid, more: !!data.has_more };
}

export async function folderVideos(...args: Parameters<typeof folderEntries>): Promise<{ list: Video[]; more: boolean }> {
  const { list, more } = await folderEntries(...args);
  return { list, more };
}

/** 新建收藏夹（B 站限制标题 20 字、简介 200 字） */
export async function createFolder(title: string, isPrivate: boolean, intro = ''): Promise<Folder> {
  const n = await nav();
  const d = await postForm<any>('/x/v3/fav/folder/add', { title, intro, privacy: isPrivate ? 1 : 0, cover: '' });
  if (!positiveId(d.id)) throw new Error('创建收藏夹返回的编号无效');
  return { id: d.id, title: d.title ?? title, count: 0, cover: '', mid: n.mid ?? 0, isDefault: false, isPrivate };
}

/** 删除收藏夹（连同里面的收藏记录，B 站不可恢复） */
export async function deleteFolder(id: BiliId) {
  if (!positiveId(id)) throw new Error('收藏夹标识无效');
  return postForm<unknown>('/x/v3/fav/folder/del', { media_ids: id });
}

/** Remove one resource from this owned folder, without deleting the video or other favorites. */
export async function removeFolderVideo(folder: BiliId, aid: BiliId): Promise<void> {
  if (!positiveId(aid)) throw new Error('视频标识缺失，请刷新收藏夹后重试');
  if (!positiveId(folder)) throw new Error('收藏夹标识无效');
  await postForm('/x/v3/fav/resource/batch-del', { media_id: folder, resources: `${aid}:2` });
}

/** 复用原站移动／复制接口；由服务器校验收藏夹归属。 */
export async function transferFolderVideo(action: 'move' | 'copy', source: Folder, target: Folder, aid: BiliId): Promise<void> {
  if (!positiveId(aid)) throw new Error('视频标识缺失，请刷新收藏夹后重试');
  const from = positiveId(source.id), to = positiveId(target.id);
  if (!from || !to || String(from) === String(to) || source.kind || target.kind || source.readOnly || target.readOnly) throw new Error('请选择自己的其他收藏夹');
  const n = await nav();
  const mid = decimalId(positiveId(n.mid));
  if (!n.isLogin || !mid || decimalId(source.mid) !== mid || decimalId(target.mid) !== mid) throw new Error('请选择自己的其他收藏夹');
  await postForm(`/x/v3/fav/resource/${action}`, { src_media_id: from, tar_media_id: to, mid, resources: `${aid}:2`, platform: 'web' });
}

export const canManageFolder = (folder: Folder, mid: BiliId) => !folder.kind && !folder.readOnly
  && !!positiveId(folder.id) && !!positiveId(mid) && decimalId(folder.mid) === decimalId(mid);

export async function renameFolder(folder: Folder, title: string) {
  const n = await nav(true);
  if (!n.isLogin || !n.mid || !canManageFolder(folder, n.mid) || folder.isDefault) throw new Error('此收藏夹不能重命名');
  const media_id = positiveId(folder.id);
  if (!media_id || !title.trim() || [...title].length > 20) throw new Error('收藏夹名称须为 1–20 个字');
  const info = await getJSON<{ id: BiliId; mid: BiliId; attr: number; intro: string; cover: string; state?: number } | null>(
    '/x/v3/fav/folder/info', { media_id }, AbortSignal.timeout(12_000));
  if (!info || decimalId(info.id) !== decimalId(media_id) || decimalId(info.mid) !== decimalId(n.mid)
      || !Number.isInteger(info.attr) || !(info.attr & 2) || info.state
      || typeof info.intro !== 'string' || typeof info.cover !== 'string') throw new Error('无法确认收藏夹权限或资料');
  await postForm('/x/v3/fav/folder/edit', { media_id, title, intro: info.intro, cover: info.cover, privacy: info.attr & 1 }, AbortSignal.timeout(12_000));
}

export async function sortFolders(previous: Folder[], next: Folder[]) {
  if (previous.length !== next.length || new Set(next).size !== previous.length
      || next.some((folder, index) => !previous.includes(folder) || (folder.isDefault && folder !== previous[index]))) {
    throw new Error('收藏夹顺序无效');
  }
  const fresh = await allFolders(true);
  if (!fresh?.complete || fresh.list.some(f => !canManageFolder(f, fresh.mid))) throw new Error('无法确认完整的可编辑收藏夹列表');
  const order = (list: Folder[]) => list.map(f => String(f.id)).join(',');
  if (order(fresh.list) !== order(previous) || previous.some(f => !canManageFolder(f, fresh.mid))) {
    throw new Error('收藏夹列表已变化，请重新打开页面后排序');
  }
  await postForm('/x/v3/fav/folder/sort', { sort: order(next) }, AbortSignal.timeout(12_000));
}

type BatchAction = 'remove' | 'move' | 'copy';

export function favoriteError(error: unknown) {
  const e = error as Error;
  return e.name === 'TimeoutError' ? '请求超时' : e instanceof TypeError ? '网络请求失败' : e.message;
}

async function folderResourceIds(folder: Folder) {
  const data = await getJSON<{ id: BiliId; type: number }[] | null>(
    '/x/v3/fav/resource/ids', { media_id: folder.id, platform: 'web', _t: Date.now() }, AbortSignal.timeout(12_000));
  if (!Array.isArray(data) || data.some(item => !item || !positiveId(item.id))) throw new Error('无法确认收藏夹内容');
  return new Set(data.filter(item => item.type === 2).map(item => String(item.id)));
}

export async function manageFolderVideos(action: BatchAction, source: Folder, ids: BiliId[], target?: Folder) {
  const n = await nav(true);
  if (!n.isLogin || !n.mid || !canManageFolder(source, n.mid) || !positiveId(source.id)) throw new Error('此收藏夹不可编辑，请刷新页面');
  if (action !== 'remove' && (!target || !canManageFolder(target, n.mid) || !positiveId(target.id) || String(source.id) === String(target.id))) {
    throw new Error('请选择自己的其他收藏夹');
  }
  const pending = [...new Set(ids.map(id => positiveId(id)).filter(id => id != null).map(String))];
  const done = new Set<string>();
  const unknown: string[] = [];
  let error = '';
  for (let i = 0; i < pending.length; i += 20) {
    const chunk = pending.slice(i, i + 20);
    const params = { resources: chunk.map(id => `${id}:2`).join(','), platform: 'web' };
    try {
      const signal = AbortSignal.timeout(12_000);
      if (action === 'remove') await postForm('/x/v3/fav/resource/batch-del', { ...params, media_id: source.id }, signal);
      else await postForm(`/x/v3/fav/resource/${action}`, { ...params, src_media_id: source.id, tar_media_id: target!.id, mid: n.mid }, signal);
      chunk.forEach(id => done.add(id));
    } catch (e) {
      error = favoriteError(e);
      // The write may have reached Bilibili before the response was lost. Check membership before allowing retry.
      try {
        const [from, to] = await Promise.all([
          action !== 'copy' ? folderResourceIds(source) : null,
          action !== 'remove' ? folderResourceIds(target!) : null,
        ]);
        for (const id of chunk) {
          const atSource = from?.has(id);
          const atTarget = to?.has(id);
          if (!atSource && atTarget !== false) done.add(id);
          // A move missing at both ends cannot be retried against the original source.
          else if (atSource === false && atTarget === false) unknown.push(id);
        }
      } catch {
        unknown.push(...chunk);
      }
      break;
    }
  }
  return { done, unknown, error };
}

export const folderPlayUrl = (f: Folder) => `https://www.bilibili.com/list/ml${f.id}?sid=${f.id}`;

export interface FollowMedia {
  seasonId: BiliId;
  title: string;
  cover: string;
  badge: string;
  progress: string;
  indexShow: string;
  url: string;
  status: 0 | 1 | 2 | 3;
}

/** 追番（type=1）/ 追剧（type=2）列表，支持按状态筛选（0 全部 / 1 想看 / 2 在看 / 3 看过）。 */
export async function followedMedia(
  kind: 'bangumi' | 'cinema',
  page = 1,
  followStatus: 0 | 1 | 2 | 3 = 0,
  refreshLogin = false,
): Promise<{ list: FollowMedia[]; total: number; more: boolean; mid: BiliId } | null> {
  const n = await nav(refreshLogin);
  if (!n?.isLogin || !n.mid || !positiveId(n.mid)) return null;
  const ps = 15;
  const params: Record<string, string | number> = { vmid: n.mid, type: kind === 'cinema' ? 2 : 1, pn: page, ps };
  if (followStatus) params.follow_status = followStatus;
  const data = await getJSON<{ list?: any[] | null; total?: number }>(
    '/x/space/bangumi/follow/list',
    params,
    AbortSignal.timeout(12_000),
  );
  const raw = Array.isArray(data?.list) ? data.list : [];
  const list: FollowMedia[] = raw.map((x) => {
    const seasonId = positiveId(x.season_id) ?? 0;
    const st = x.follow_status;
    return {
      seasonId,
      title: String(x.title || ''),
      cover: https(x.cover || x.square_cover || x.horizontal_cover_169 || x.horizontal_cover_1610 || ''),
      badge: String(x.badge || x.badge_info?.text || ''),
      progress: String(x.progress || ''),
      indexShow: String(x.new_ep?.index_show || ''),
      url: https(x.url) || (seasonId ? `https://www.bilibili.com/bangumi/play/ss${seasonId}` : ''),
      status: (st === 1 || st === 2 || st === 3 ? st : 0) as 0 | 1 | 2 | 3,
    };
  }).filter((x) => x.title && x.url);
  const total = Number(data?.total) || 0;
  return { list, total, more: raw.length > 0 && (total > 0 ? page * ps < total : raw.length >= ps), mid: n.mid };
}
