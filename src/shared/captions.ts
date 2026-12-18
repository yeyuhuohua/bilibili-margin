export interface CaptionLine {
  at: number;
  end?: number;
  text: string;
}

function srtTimestamp(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const rem = ms % 1000;
  const p2 = (n: number) => String(n).padStart(2, '0');
  return `${p2(h)}:${p2(m)}:${p2(s)},${String(rem).padStart(3, '0')}`;
}

export function formatSrt(lines: readonly CaptionLine[]): string {
  return lines.map((line, idx) => {
    const start = Math.max(0, Number.isFinite(line.at) ? line.at : 0);
    const nextAt = lines[idx + 1]?.at;
    const rawEnd = line.end && line.end > start ? line.end : (nextAt && nextAt > start ? Math.min(nextAt, start + 5) : start + 3);
    return `${idx + 1}\n${srtTimestamp(start)} --> ${srtTimestamp(rawEnd)}\n${line.text}`;
  }).join('\n\n');
}

export function formatCaptionText(lines: readonly CaptionLine[]): string {
  return lines.map(line => line.text).join('\n');
}
