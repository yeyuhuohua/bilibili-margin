import { describe, expect, it } from 'vitest';
import { decodeZip, encodeZip } from '../../src/shared/zip';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('备份 ZIP', () => {
  it('保存多个中文路径并校验内容', async () => {
    const input = [
      { name: 'manifest.json', data: bytes('{"app":"margin"}') },
      { name: 'media/壁纸 1/cover.webp', data: new Uint8Array([0, 1, 2, 255]) },
    ];
    const zip = encodeZip(input);
    const decoded = await decodeZip(new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }));
    expect([...decoded.keys()]).toEqual(input.map(entry => entry.name));
    for (const entry of input) expect([...decoded.get(entry.name)!]).toEqual([...entry.data]);
  });

  it('拒绝路径穿越和重复路径', () => {
    expect(() => encodeZip([{ name: '../secret', data: bytes('x') }])).toThrow('路径无效');
    expect(() => encodeZip([{ name: 'a', data: bytes('x') }, { name: './a', data: bytes('y') }])).toThrow();
  });

  it('检测内容损坏', async () => {
    const zip = encodeZip([{ name: 'manifest.json', data: bytes('original') }]);
    zip[30 + 'manifest.json'.length] ^= 1;
    await expect(decodeZip(new Blob([zip as Uint8Array<ArrayBuffer>]))).rejects.toThrow('校验失败');
  });
});
