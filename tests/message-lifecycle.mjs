import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { installMocks } from './mocks.mjs';

const ext = resolve(process.env.SMOKE_EXT || 'dist');
const out = resolve(process.env.SMOKE_OUT || 'tests/artifacts/message-lifecycle');
mkdirSync(out, { recursive: true });
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'margin-message-life-')), {
  channel: 'chromium', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const result = {};
try {
  await installMocks(context);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ 'margin:settings': { intro: false, msgRemind: false, bg: { mode: 'off' } } }));
  const page = context.pages()[0];
  await page.clock.install();
  await page.goto('https://message.bilibili.com/#/reply');
  const root = page.locator('#margin-root');
  await root.locator('article.ms-row').first().waitFor();
  const refresh = root.getByRole('button', { name: '刷新', exact: true });
  const block = Promise.withResolvers();
  const intercepted = Promise.withResolvers();
  let calls = 0;
  await page.route('**/x/im/web/msgfeed/unread?**', async route => {
    calls++;
    if (calls === 1) { intercepted.resolve(); await block.promise; }
    await route.fulfill({json: { code: 0, data: { reply: 19, at: 0, like: 0, sys_msg: 0 } }});
  });
  await page.evaluate(() => {
    window.afterDispose = [];
    window.addEventListener('margin:unread', e => window.afterDispose.push(e.detail.total));
  });
  await refresh.click();
  await intercepted.promise;
  await page.evaluate(() => {
    document.dispatchEvent(new Event('margin:page-dispose'));
    document.getElementById('margin-root').remove();
  });
  const response = page.waitForResponse(r => r.url().includes('/x/im/web/msgfeed/unread'));
  block.resolve();
  await response;
  await page.clock.runFor(16_000);
  result.totals = await page.evaluate(() => window.afterDispose);
  result.unreadRequests = calls;
  assert.deepEqual(result, { totals: [], unreadRequests: 1 }, 'permanent disposal must ignore the held response and stop the next poll');
} finally {
  writeFileSync(join(out, 'results.json'), JSON.stringify(result, null, 2));
  await context.close();
}
