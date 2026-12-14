export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

const encoder = new TextEncoder();
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function cleanName(name: string): string {
  const normalized = name.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/');
  if (!normalized || parts.some(part => !part || part === '.' || part === '..') || normalized.length > 240) throw new Error('备份内部路径无效');
  return normalized;
}

function write(view: DataView, offset: number, value: number, bytes: 2 | 4): void {
  if (bytes === 2) view.setUint16(offset, value, true);
  else view.setUint32(offset, value >>> 0, true);
}

/** Store-only ZIP: no compression dependency, with UTF-8 names and CRC-32. */
export function encodeZip(inputs: readonly ZipEntryInput[]): Uint8Array {
  if (inputs.length > 10_000) throw new Error('备份文件数量过多');
  const seen = new Set<string>();
  const entries = inputs.map(input => {
    const name = cleanName(input.name);
    if (seen.has(name)) throw new Error('备份内部路径重复');
    seen.add(name);
    const data = input.data;
    if (data.byteLength > 0xffffffff) throw new Error('单个文件超过 ZIP32 上限');
    return { name, nameBytes: encoder.encode(name), data, crc: crc32(data) };
  });
  const localSize = entries.reduce((sum, entry) => sum + 30 + entry.nameBytes.length + entry.data.byteLength, 0);
  const centralSize = entries.reduce((sum, entry) => sum + 46 + entry.nameBytes.length, 0);
  if (localSize + centralSize + 22 > 0xffffffff) throw new Error('备份超过 ZIP32 上限');
  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  let offset = 0;
  for (const entry of entries) {
    write(view, offset, 0x04034b50, 4); write(view, offset + 4, 20, 2); write(view, offset + 6, 0x0800, 2);
    write(view, offset + 14, entry.crc, 4); write(view, offset + 18, entry.data.byteLength, 4); write(view, offset + 22, entry.data.byteLength, 4);
    write(view, offset + 26, entry.nameBytes.length, 2);
    out.set(entry.nameBytes, offset + 30); out.set(entry.data, offset + 30 + entry.nameBytes.length);
    offset += 30 + entry.nameBytes.length + entry.data.byteLength;
  }
  let localOffset = 0;
  for (const entry of entries) {
    write(view, offset, 0x02014b50, 4); write(view, offset + 4, 20, 2); write(view, offset + 6, 20, 2); write(view, offset + 8, 0x0800, 2);
    write(view, offset + 16, entry.crc, 4); write(view, offset + 20, entry.data.byteLength, 4); write(view, offset + 24, entry.data.byteLength, 4);
    write(view, offset + 28, entry.nameBytes.length, 2); write(view, offset + 42, localOffset, 4);
    out.set(entry.nameBytes, offset + 46);
    offset += 46 + entry.nameBytes.length;
    localOffset += 30 + entry.nameBytes.length + entry.data.byteLength;
  }
  write(view, offset, 0x06054b50, 4); write(view, offset + 8, entries.length, 2); write(view, offset + 10, entries.length, 2);
  write(view, offset + 12, centralSize, 4); write(view, offset + 16, localSize, 4);
  return out;
}

/** Read the store-only archives produced above; rejects traversal, overflow, unsupported methods and CRC mismatches. */
export async function decodeZip(blob: Blob): Promise<Map<string, Uint8Array>> {
  if (blob.size > 0xffffffff || blob.size < 22) throw new Error('ZIP 文件无效或超过 ZIP32 上限');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ZIP 目录缺失');
  const count = view.getUint16(eocd + 10, true), centralSize = view.getUint32(eocd + 12, true), centralOffset = view.getUint32(eocd + 16, true);
  if (centralOffset + centralSize !== eocd || count > 10_000) throw new Error('ZIP 目录无效');
  const out = new Map<string, Uint8Array>();
  let cursor = centralOffset;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > eocd || view.getUint32(cursor, true) !== 0x02014b50) throw new Error('ZIP 条目无效');
    const method = view.getUint16(cursor + 10, true), expectedCrc = view.getUint32(cursor + 16, true);
    const size = view.getUint32(cursor + 20, true), packed = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true), extraLength = view.getUint16(cursor + 30, true), commentLength = view.getUint16(cursor + 32, true);
    const local = view.getUint32(cursor + 42, true);
    const nameStart = cursor + 46;
    const name = cleanName(new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLength)));
    if (out.has(name) || method !== 0 || packed !== size) throw new Error('ZIP 条目重复或压缩方式不受支持');
    if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) throw new Error('ZIP 本地条目无效');
    const dataStart = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (dataStart < local + 30 || dataStart + size > bytes.length || dataStart + size > centralOffset) throw new Error('ZIP 条目越界');
    const data = bytes.slice(dataStart, dataStart + size);
    if (crc32(data) !== expectedCrc) throw new Error(`文件校验失败：${name}`);
    out.set(name, data);
    cursor = nameStart + nameLength + extraLength + commentLength;
  }
  if (cursor !== eocd) throw new Error('ZIP 目录长度不符');
  return out;
}
