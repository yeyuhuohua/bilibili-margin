import { afterEach, expect, it, vi } from 'vitest';
import { appPoll } from '../../src/content/api/appfeed';

afterEach(() => vi.unstubAllGlobals());

it('reports failed background credential saves instead of successful authorization', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 0, data: { access_token: 'fixture_token_123456', mid: 123, expires_in: 3600 } }))));
  vi.stubGlobal('chrome', { runtime: { sendMessage: vi.fn(async () => ({ ok: false, error: '保存失败' })) } });
  expect(await appPoll('abcd')).toEqual({ ok: false, state: 'error', error: '保存失败' });
});

it('does not hand the credentials from a superseded QR poll to the background', async () => {
  let respond!: (value: Response) => void;
  const response = new Promise<Response>(resolve => { respond = resolve; });
  const sendMessage = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal('fetch', vi.fn(() => response));
  vi.stubGlobal('chrome', { runtime: { sendMessage } });
  let active = true;
  const poll = appPoll('abcd', () => active);
  active = false;
  respond(Response.json({ code: 0, data: { access_token: 'fixture_token_123456', mid: 123, expires_in: 3600 } }));
  expect(await poll).toEqual({ ok: false, state: 'cancelled' });
  expect(sendMessage).not.toHaveBeenCalled();
});
