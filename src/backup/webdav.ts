import type { BackupData } from '../shared/backup';

export function davFile(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !/\/[^/]+\.json$/i.test(url.pathname)) {
    throw new Error('请填写不带凭据和查询参数的 HTTPS JSON 文件地址');
  }
  return url;
}

const limit = 10_000_000;
export async function webdav(method: 'GET' | 'PUT', raw: string, user: string, password: string, snapshot: () => Promise<BackupData>) {
  const url = davFile(raw);
  if (!user || !password || user.includes(':')) throw new Error('请输入用户名和应用密码');
  if (method === 'PUT' && !confirm('将设置、屏蔽规则、足迹和书签上传到 ' + url.href + '，覆盖该文件？')) throw new Error('已取消上传');
  const access = { origins: ['https://' + url.hostname + '/*'] };
  const granted = await chrome.permissions.contains(access);
  if (!granted && !await chrome.permissions.request(access)) throw new Error('未获得服务器访问权限');
  try {
    const auth = new TextEncoder().encode(user + ':' + password);
    const headers = new Headers({ Authorization: 'Basic ' + btoa(Array.from(auth, byte => String.fromCharCode(byte)).join('')) });
    let body: string | undefined;
    if (method === 'PUT') {
      body = JSON.stringify(await snapshot());
      if (new Blob([body]).size > limit) throw new Error('备份超过 10 MB');
      headers.set('Content-Type', 'application/json');
    }
    const response = await fetch(url, {
      method, body, headers, credentials: 'omit', redirect: 'error', cache: 'no-store',
      referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error('请求失败，HTTP ' + response.status);
    if (method === 'PUT') return;
    const reader = response.body?.getReader();
    if (!reader) throw new Error('文件为空');
    const chunks: BlobPart[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error('备份超过 10 MB'); }
      chunks.push(value);
    }
    return new File(chunks, 'WebDAV.json', { type: 'application/json' });
  } finally {
    if (!granted) await chrome.permissions.remove(access);
  }
}
