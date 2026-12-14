import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { davFile, webdav } from '../../src/backup/webdav';

const manifest = JSON.parse(readFileSync(new URL('../../public/manifest.json', import.meta.url), 'utf8'));
const policy = new Map<string, string[]>(manifest.content_security_policy.extension_pages.split(';').map((part: string) => { const [name, ...values] = part.trim().split(/\s+/); return [name, values]; }));
describe('weather CSP recovery', () => {
  it('allows user-selected HTTPS WebDAV and weather endpoints, never plaintext HTTP', () => {
    expect(policy.get('connect-src')).toEqual(["'self'", 'https:']);
  });
  it('keeps script restrictions and only adds what the reminder needs', () => {
    expect(policy.get('script-src')).toEqual(["'self'"]); expect(policy.get('object-src')).toEqual(["'none'"]);
    // 定时检查只需要 alarms；不碰定位等敏感权限，也没有通知权限
    expect(manifest.permissions).toEqual(['storage', 'alarms']);
    expect(manifest.permissions).not.toContain('geolocation');
    expect(manifest.permissions).not.toContain('notifications');
    expect(manifest.host_permissions).toEqual(['https://app.bilibili.com/*']);
    expect(manifest.optional_host_permissions).toEqual(['https://*/*']);
  });
});

describe('WebDAV', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('rejects plaintext, embedded credentials and unexpected targets', () => {
    for (const url of ['http://example.org/a.json', 'https://u:p@example.org/a.json', 'https://example.org/', 'https://example.org/x.json?q=1']) {
      expect(() => davFile(url)).toThrow();
    }
  });
  it('requests only the chosen host, refuses redirects and releases permission on failure', async () => {
    const permissions = { contains: vi.fn(async () => false), request: vi.fn(async () => true), remove: vi.fn(async () => true) };
    vi.stubGlobal('chrome', { permissions });
    const send = vi.fn(async () => new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', send);
    await expect(webdav('GET', 'https://dav.example.org/a.json', 'user', 'test', vi.fn())).rejects.toThrow('401');
    const scope = { origins: ['https://dav.example.org/*'] };
    expect(permissions.request).toHaveBeenCalledWith(scope);
    expect(permissions.remove).toHaveBeenCalledWith(scope);
    expect(send).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ redirect: 'error', credentials: 'omit' }));
  });
});
