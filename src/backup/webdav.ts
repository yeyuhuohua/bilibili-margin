import { seal, unseal } from './crypto';
import { sanitizeBackup, type BackupData } from '../shared/backup';

export function davFile(raw: string): URL {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !/\/[^/]+\.json$/i.test(url.pathname)) {
    throw new Error('请填写不带凭据和查询参数的 HTTPS JSON 文件地址');
  }
  return url;
}

const limit = 10_000_000;
const revisions = new Map<string, {etag:string; encrypted:boolean}>();
export function forgetRevisions() { revisions.clear(); }
export async function webdav(method: 'GET' | 'PUT', raw: string, user: string, password: string, snapshot: () => Promise<BackupData>, passphrase = '', archive = false, retain?: (release: () => void) => void) {
  const url = davFile(raw);
  if (!user || !password || user.includes(':')) throw new Error('请输入用户名和应用密码');
  const key = JSON.stringify([user, url.href]);
  if (method==='GET') revisions.delete(key);
  if (method==='PUT' && !archive && revisions.get(key)?.encrypted && !passphrase) {
    throw new Error('不能将加密备份覆盖为明文，请填写加密口令或另存版本');
  }
  if (archive) url.pathname = url.pathname.replace(/\.json$/i, '.' + new Date().toISOString().replace(/[:.]/g, '-') + '.json');
  if (method === 'PUT' && !archive && !confirm('将设置、屏蔽规则、足迹和书签上传到 ' + url.href + (revisions.has(key) ? '，替换已读取的版本？' : '，仅创建新文件？'))) throw new Error('已取消上传');
  const access = { origins: ['https://' + url.hostname + '/*'] };
  const granted = await chrome.permissions.contains(access);
  if (!granted && !await chrome.permissions.request(access)) throw new Error('未获得服务器访问权限');
  try {
    const auth = new TextEncoder().encode(user + ':' + password);
    const headers = new Headers({ Authorization: 'Basic ' + btoa(Array.from(auth, byte => String.fromCharCode(byte)).join('')) });
    let body: string | undefined;
    if (method === 'PUT') {
      body = JSON.stringify(await snapshot());
      if (passphrase) body = await seal(body, passphrase);
      const revision = !archive && revisions.get(key);
      if (revision) headers.set('If-Match', revision.etag);
      else headers.set('If-None-Match', '*');
      if (new Blob([body]).size > limit) throw new Error('备份超过 10 MB');
      headers.set('Content-Type', 'application/json');
    }
    const response = await fetch(url, {
      method, body, headers, credentials: 'omit', redirect: 'error', cache: 'no-store',
      referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30000),
    });
    if (response.status === 412) throw new Error('远程文件已存在或已更改，请先下载预览，或另存为历史版本');
    if (!response.ok) throw new Error('请求失败，HTTP ' + response.status);
    const etag = response.headers.get('etag');
    const remember = (encrypted:boolean) => {
      if (archive) return;
      if (etag?.startsWith('"')) revisions.set(key, {etag,encrypted});
      else revisions.delete(key);
    };
    if (method === 'PUT') { remember(!!passphrase); return; }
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
    const rawText = await new Blob(chunks).text();
    const text = await unseal(rawText, passphrase);
    if (!sanitizeBackup(JSON.parse(text))) throw new Error('不是映间备份');
    remember(rawText!==text);
    return new File([text], 'WebDAV.json', { type: 'application/json' });
  } finally {
    if (!granted) {
      if (retain) retain(() => { void chrome.permissions.remove(access); });
      else await chrome.permissions.remove(access);
    }
  }
}
