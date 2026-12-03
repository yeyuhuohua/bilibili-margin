import { parseVideoUrl, videoUrl, type VideoPosition } from '../../shared/video-modal';

export type DirectKind = 'video' | 'modal' | 'bangumi' | 'article' | 'space' | 'live';

export interface DirectAction {
  id: string;
  kind: DirectKind;
  title: string;
  desc: string;
  url: string;
  modal?: VideoPosition;
}

const BARE_BV = /^(BV[0-9A-Za-z]{10})$/i;
const BARE_AV = /^av(\d{1,12})$/i;
const BARE_PGC = /^(ep|ss)(\d{1,12})$/i;
const BARE_CV = /^cv(\d{1,12})$/i;
const UID_PATTERN = /^(?:uid|mid)\s*[:：#]?\s*(\d{1,16})$/i;
const LIVE_PATTERN = /^live\s*[:：#]?\s*(\d{1,12})$/i;

/**
 * 解析命令面板中输入的 B 站直达标识或链接（BV / av / ep / ss / cv / uid / live），
 * 命中后提供直接跳转与（BV 视频的）当前窗口播放入口。
 */
export function parseDirectTarget(raw: string): DirectAction[] {
  const text = raw.trim();
  if (!text || text.length > 300) return [];

  const bv = BARE_BV.exec(text)?.[1];
  if (bv) {
    const id = 'BV' + bv.slice(2);
    const pos: VideoPosition = { bvid: id, p: 1, t: 0, title: id };
    const url = videoUrl(pos);
    return [
      { id: `direct:video:${id}`, kind: 'video', title: `直达视频 ${id}`, desc: '视频', url },
      { id: `direct:modal:${id}`, kind: 'modal', title: `在当前窗口播放 ${id}`, desc: '页内播放', url, modal: pos },
    ];
  }

  const videoPos = /^https?:\/\//i.test(text) ? parseVideoUrl(text) : null;
  if (videoPos) {
    const url = videoUrl(videoPos);
    const suffix = [videoPos.p > 1 ? `P${videoPos.p}` : '', videoPos.t > 0 ? `${videoPos.t}s` : ''].filter(Boolean).join(' · ');
    return [
      { id: `direct:video:${videoPos.bvid}`, kind: 'video', title: `直达视频 ${videoPos.bvid}${suffix ? ` (${suffix})` : ''}`, desc: '视频', url },
      { id: `direct:modal:${videoPos.bvid}`, kind: 'modal', title: `在当前窗口播放 ${videoPos.bvid}`, desc: '页内播放', url, modal: videoPos },
    ];
  }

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

  const uid = UID_PATTERN.exec(text)?.[1]
    ?? (/^https?:\/\/space\.bilibili\.com\/(\d{1,16})(?:[/?#]|$)/i.exec(text)?.[1]);
  if (uid) {
    return [{ id: `direct:space:${uid}`, kind: 'space', title: `打开 UP 主空间 UID ${uid}`, desc: '空间', url: `https://space.bilibili.com/${uid}` }];
  }

  const room = LIVE_PATTERN.exec(text)?.[1]
    ?? (/^https?:\/\/live\.bilibili\.com\/(\d{1,12})(?:[/?#]|$)/i.exec(text)?.[1]);
  if (room) {
    return [{ id: `direct:live:${room}`, kind: 'live', title: `进入直播间 ${room}`, desc: '直播', url: `https://live.bilibili.com/${room}` }];
  }

  return [];
}
