import { parseVideoUrl, videoUrl, type VideoPosition } from '../../shared/video-modal';

export type DirectKind = 'video' | 'modal' | 'bangumi' | 'article' | 'space' | 'live' | 'dynamic';

export interface DirectAction {
  id: string;
  kind: DirectKind;
  title: string;
  desc: string;
  url: string;
  modal?: VideoPosition;
}

const BARE_BV = /^(BV[0-9A-Za-z]{10})$/i;
const EMBEDDED_BV = /(?<![0-9A-Za-z])(BV1[0-9A-Za-z]{9})(?![0-9A-Za-z])/i;
const BARE_AV = /^av(\d{1,12})$/i;
const BARE_PGC = /^(ep|ss)(\d{1,12})$/i;
const BARE_CV = /^cv(\d{1,12})$/i;
const UID_PATTERN = /^(?:uid|mid)\s*[:：#]?\s*(\d{1,16})$/i;
const LIVE_PATTERN = /^live\s*[:：#]?\s*(\d{1,12})$/i;
const OPUS_PATTERN = /^opus\s*[:：#/]?\s*(\d{6,24})$/i;
const EMBEDDED_BILI_URL = /https?:\/\/(?:[a-z0-9-]+\.)?bilibili\.com\/[^\s"'<>）)】，。！？；、]+/i;

function bvActions(id: string, p = 1, t = 0): DirectAction[] {
  const canonical = 'BV' + id.slice(2);
  const pos: VideoPosition = { bvid: canonical, p, t, title: canonical };
  const url = videoUrl(pos);
  const suffix = [p > 1 ? `P${p}` : '', t > 0 ? `${t}s` : ''].filter(Boolean).join(' · ');
  return [
    { id: `direct:video:${canonical}`, kind: 'video', title: `直达视频 ${canonical}${suffix ? ` (${suffix})` : ''}`, desc: '视频', url },
    { id: `direct:modal:${canonical}`, kind: 'modal', title: `在当前窗口播放 ${canonical}`, desc: '页内播放', url, modal: pos },
  ];
}

function parseBiliUrl(rawUrl: string): DirectAction[] {
  let url: URL;
  try { url = new URL(rawUrl); } catch { return []; }
  const host = url.hostname.toLowerCase();
  const path = url.pathname;

  // 兼容移动端 m.bilibili.com/video/... → 转为 www.bilibili.com 给 parseVideoUrl 解析分 P 与时间戳
  if (host === 'www.bilibili.com' || host === 'm.bilibili.com' || host === 'bilibili.com') {
    const normalized = host === 'www.bilibili.com' ? url.href : `https://www.bilibili.com${path}${url.search}${url.hash}`;
    const videoPos = parseVideoUrl(normalized);
    if (videoPos) return bvActions(videoPos.bvid, videoPos.p, videoPos.t);

    const av = /^\/video\/av(\d{1,12})(?:\/|$)/i.exec(path)?.[1];
    if (av) return [{ id: `direct:av:${av}`, kind: 'video', title: `直达视频 av${av}`, desc: '视频', url: `https://www.bilibili.com/video/av${av}/` }];

    const pgc = /^\/bangumi\/play\/(ep|ss)(\d{1,12})(?:\/|$)/i.exec(path);
    if (pgc) {
      const code = `${pgc[1].toLowerCase()}${pgc[2]}`;
      return [{ id: `direct:pgc:${code}`, kind: 'bangumi', title: `直达番剧 ${code}`, desc: '番剧', url: `https://www.bilibili.com/bangumi/play/${code}` }];
    }

    const cv = /^\/read\/(?:cv|mobile\/)(\d{1,12})(?:\/|$)/i.exec(path)?.[1];
    if (cv) return [{ id: `direct:cv:${cv}`, kind: 'article', title: `直达专栏 cv${cv}`, desc: '专栏', url: `https://www.bilibili.com/read/cv${cv}` }];

    const opus = /^\/opus\/(\d{6,24})(?:\/|$)/i.exec(path)?.[1];
    if (opus) return [{ id: `direct:opus:${opus}`, kind: 'dynamic', title: `直达图文 opus/${opus}`, desc: '图文', url: `https://www.bilibili.com/opus/${opus}` }];

    const mSpace = /^\/space\/(\d{1,16})(?:\/|$)/i.exec(path)?.[1];
    if (mSpace) return [{ id: `direct:space:${mSpace}`, kind: 'space', title: `打开 UP 主空间 UID ${mSpace}`, desc: '空间', url: `https://space.bilibili.com/${mSpace}` }];
  }

  if (host === 't.bilibili.com') {
    const dynId = /^\/(?:h5\/dynamic\/detail\/)?(\d{6,24})(?:\/|$)/i.exec(path)?.[1];
    if (dynId) return [{ id: `direct:dyn:${dynId}`, kind: 'dynamic', title: `直达动态 ${dynId}`, desc: '动态', url: `https://t.bilibili.com/${dynId}` }];
  }

  if (host === 'space.bilibili.com') {
    const uid = /^\/(\d{1,16})(?:\/|$)/.exec(path)?.[1];
    if (uid) return [{ id: `direct:space:${uid}`, kind: 'space', title: `打开 UP 主空间 UID ${uid}`, desc: '空间', url: `https://space.bilibili.com/${uid}` }];
  }

  if (host === 'live.bilibili.com') {
    const room = /^\/(?:h5\/|blanc\/)?(\d{1,12})(?:\/|$)/i.exec(path)?.[1];
    if (room) return [{ id: `direct:live:${room}`, kind: 'live', title: `进入直播间 ${room}`, desc: '直播', url: `https://live.bilibili.com/${room}` }];
  }

  return [];
}

/**
 * 解析命令面板中输入的 B 站直达标识、链接或复制的分享文案（BV / av / ep / ss / cv / opus / 动态 / uid / live），
 * 命中后提供直接跳转与（BV 视频的）当前窗口播放入口。
 */
export function parseDirectTarget(raw: string): DirectAction[] {
  const text = raw.trim();
  if (!text || text.length > 500) return [];

  const embeddedUrl = EMBEDDED_BILI_URL.exec(text)?.[0];
  if (embeddedUrl) {
    const parsed = parseBiliUrl(embeddedUrl);
    if (parsed.length) return parsed;
  }

  const bv = BARE_BV.exec(text)?.[1];
  if (bv) return bvActions(bv);

  const av = BARE_AV.exec(text)?.[1];
  if (av) {
    return [{ id: `direct:av:${av}`, kind: 'video', title: `直达视频 av${av}`, desc: '视频', url: `https://www.bilibili.com/video/av${av}/` }];
  }

  const pgc = BARE_PGC.exec(text);
  if (pgc) {
    const code = `${pgc[1].toLowerCase()}${pgc[2]}`;
    return [{ id: `direct:pgc:${code}`, kind: 'bangumi', title: `直达番剧 ${code}`, desc: '番剧', url: `https://www.bilibili.com/bangumi/play/${code}` }];
  }

  const cv = BARE_CV.exec(text)?.[1];
  if (cv) {
    return [{ id: `direct:cv:${cv}`, kind: 'article', title: `直达专栏 cv${cv}`, desc: '专栏', url: `https://www.bilibili.com/read/cv${cv}` }];
  }

  const opus = OPUS_PATTERN.exec(text)?.[1];
  if (opus) {
    return [{ id: `direct:opus:${opus}`, kind: 'dynamic', title: `直达图文 opus/${opus}`, desc: '图文', url: `https://www.bilibili.com/opus/${opus}` }];
  }

  const uid = UID_PATTERN.exec(text)?.[1];
  if (uid) {
    return [{ id: `direct:space:${uid}`, kind: 'space', title: `打开 UP 主空间 UID ${uid}`, desc: '空间', url: `https://space.bilibili.com/${uid}` }];
  }

  const room = LIVE_PATTERN.exec(text)?.[1];
  if (room) {
    return [{ id: `direct:live:${room}`, kind: 'live', title: `进入直播间 ${room}`, desc: '直播', url: `https://live.bilibili.com/${room}` }];
  }

  const inlineBv = EMBEDDED_BV.exec(text)?.[1];
  if (inlineBv) return bvActions(inlineBv);

  return [];
}
