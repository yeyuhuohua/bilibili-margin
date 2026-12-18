import { describe, expect, it } from 'vitest';
import { formatCaptionText, formatSrt } from '../../src/shared/captions';

describe('字幕导出格式化', () => {
  it('按标准 SRT 序号与时间戳格式导出字幕，缺失结束时间自动推导', () => {
    const srt = formatSrt([
      { at: 1.25, end: 3.5, text: '第一句' },
      { at: 65, text: '第二句' },
      { at: 67.5, text: '第三句' },
    ]);
    expect(srt).toBe([
      '1\n00:00:01,250 --> 00:00:03,500\n第一句',
      '2\n00:01:05,000 --> 00:01:07,500\n第二句',
      '3\n00:01:07,500 --> 00:01:10,500\n第三句',
    ].join('\n\n'));
  });

  it('导出纯文本字幕', () => {
    expect(formatCaptionText([
      { at: 0, text: 'hello' },
      { at: 2, text: 'world' },
    ])).toBe('hello\nworld');
  });
});
