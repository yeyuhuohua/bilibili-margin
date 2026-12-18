/**
 * Matches explicit sponsor and ad chapter labels and validates their time intervals. Chapters from
 * multiple sources can merge when the CID and durations agree within the allowed tolerance.
 */
export interface SponsorSegment { cid: string; start: number; end: number; duration: number; title?: string }
export interface SponsorRange { start: number; end: number }
export interface SponsorNamedRange extends SponsorRange { title: string }
// Match the entire chapter title so discussions about ads play normally.
const adTitle = /^(?:广告(?:时间|环节|插播|推广)?|恰饭(?:时间|环节)?|本期赞助|赞助(?:推广|环节)|商业推广|商务推广)$/u;

export function parseSponsorChapters(raw: unknown, cid: string, duration: number): SponsorSegment[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((point): SponsorSegment[] => {
    if (!point || typeof point.content !== 'string') return [];
    const title = point.content.trim().replace(/^(?:【(.+)】|\[(.+)\])$/u, '$1$2').trim();
    const { from: start, to: end } = point;
    if (!adTitle.test(title) || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start
      || (duration > 0 && end > duration)) return [];
    return [{ cid, start, end, duration, title }];
  });
}

function mergeSponsor<T extends SponsorRange>(items: SponsorSegment[], cid: string, duration: number, create: (s: SponsorSegment) => T, merge: (last: T, s: SponsorSegment) => void): T[] {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const out: T[] = [];
  for (const s of items.filter((s) => s.cid === cid && s.end <= duration && (!s.duration || Math.abs(s.duration - duration) <= 2)).sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end) {
      last.end = Math.max(last.end, s.end);
      merge(last, s);
    } else {
      out.push(create(s));
    }
  }
  return out;
}

/** CID 必须一致；换源后时长偏差超过接口约定的 2 秒时不自动跳。合并重叠片段，撤销时一起放行。 */
export function sponsorRanges(segments: SponsorSegment[], cid: string, duration: number): SponsorRange[] {
  return mergeSponsor(segments, cid, duration, s => ({ start: s.start, end: s.end }), () => {});
}

export function sponsorNamedRanges(segments: SponsorSegment[], cid: string, duration: number): SponsorNamedRange[] {
  return mergeSponsor(
    segments,
    cid,
    duration,
    s => ({ start: s.start, end: s.end, title: s.title || '广告' }),
    (last, s) => {
      const next = s.title || '广告';
      if (!last.title.split(' / ').includes(next)) last.title += ' / ' + next;
    },
  );
}
