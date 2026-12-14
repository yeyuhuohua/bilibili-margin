import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { apiBody, installMocks } from './mocks.mjs';

const ext = resolve(process.env.SMOKE_EXT || 'dist');
const context = await chromium.launchPersistentContext('', {
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
  headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
try {
  await installMocks(context, url => {
    // Card follow-state lookups also use nav and can retry it after a failed header check.
    if (!url.includes('/feed/rcmd')) return null;
    const feed = apiBody(url);
    for (const video of feed.data.item) video.owner.mid = 0;
    return feed;
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ 'margin:settings': {
    intro: false, weather: false, footprint: false, bg: { mode: 'off' },
  } }));
  for (const mode of ['switch', 'logout', 'offline', '503', 'broadcast']) {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const gate = Promise.withResolvers();
    let calls = 0;
    const path = '**/x/web-interface/nav';
    await page.route(path, async route => {
      const first = ++calls === 1;
      const json = apiBody(route.request().url());
      if (first) await gate.promise;
      else if (mode === 'offline') return route.abort('internetdisconnected');
      else if (mode === 'switch') json.data.mid = 2;
      else { json.code = -101; json.data.isLogin = false; }
      await route.fulfill({ status: !first && mode === '503' ? 503 : 200, json, headers: {
        'access-control-allow-origin': 'https://www.bilibili.com', 'access-control-allow-credentials': 'true',
      } });
    });
    // Seed the dynamic counter so its first WBI key lookup cannot add an unrelated nav retry.
    await page.addInitScript(() => localStorage.setItem('margin:dyn-baseline', '100'));
    const start = page.waitForRequest(path);
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    const top = page.locator('#margin-root .top');
    await top.waitFor();
    await start;
    const refreshed = top.getByRole('button', { name: '刷新页面', exact: true });
    const settled = page.waitForResponse(path);
    if (mode === 'broadcast') {
      await worker.evaluate(() => chrome.storage.local.set({ 'margin:logout': crypto.randomUUID() }));
      await refreshed.waitFor();
    } else {
      await page.evaluate(() => {
        dispatchEvent(new Event('focus'));
        dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      });
    }
    gate.resolve();
    await settled;
    const changed = !['offline', '503'].includes(mode);
    const user = top.locator('.user.in');
    await (changed ? refreshed : user).waitFor();
    await page.evaluate(() => {
      dispatchEvent(new CustomEvent('margin:unread', { detail: { total: 75 } }));
      return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    assert.equal(await user.count(), changed ? 0 : 1);
    if (changed) assert.equal(await top.locator('.et-badge').count(), 0);
    assert.equal(calls, mode === 'broadcast' ? 1 : 2);
    assert.deepEqual(errors, []);
    console.log('PASS first nav', mode, calls);
    await page.close();
  }
} finally {
  await context.close();
}
