import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { installMocks } from './mocks.mjs';

const ext = resolve(process.env.SMOKE_EXT || 'dist');
const out = resolve(process.env.SMOKE_OUT || 'tests/artifacts/history-recording');
mkdirSync(out, { recursive: true });
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'margin-history-rec-')), {
  channel: 'chromium', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const evidence = {};
const releaseRead = Promise.withResolvers(), startRead = Promise.withResolvers();
const releaseWrite = Promise.withResolvers(), startWrite = Promise.withResolvers();
try {
  await installMocks(context);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ 'margin:settings': { intro: false, msgRemind: false, bg: { mode: 'off' } } }));
  let paused = false;
  const writes = [];
  const page = context.pages()[0];
  await page.route('**/x/v2/history/shadow', async route => {
    const before = paused;
    startRead.resolve();
    await releaseRead.promise;
    await route.fulfill({ json: { code: 0, data: before } });
  });
  await page.route('**/x/v2/history/shadow/set', async route => {
    const requested = new URLSearchParams(route.request().postData()).get('switch');
    writes.push(requested);
    if (writes.length === 1) {
      startWrite.resolve();
      await releaseWrite.promise;
      paused = requested === 'true';
      return route.fulfill({ json: { code: 0 } });
    }
    return route.fulfill({ json: { code: -111, message: '模拟保存失败' } });
  });
  await page.goto('https://www.bilibili.com/history');
  const toggle = page.getByRole('switch', { name: '记录历史', exact: true });
  await startRead.promise;
  await toggle.click();
  await startWrite.promise;
  evidence.writeLocked = await toggle.isDisabled();
  const written = page.waitForResponse(r => r.url().endsWith('/shadow/set'));
  releaseWrite.resolve();
  await written;
  await page.getByText('已暂停记录，之后看的视频不会出现在这里', { exact: true }).waitFor();
  const read = page.waitForResponse(r => r.url().endsWith('/history/shadow'));
  releaseRead.resolve();
  await read;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  evidence.fromLateRead = await toggle.getAttribute('aria-checked');
  await toggle.click();
  await page.getByText('操作失败：模拟保存失败', { exact: true }).waitFor();
  evidence.afterFailedWrite = await toggle.getAttribute('aria-checked');
  evidence.paused = paused;
  evidence.writes = writes;
  assert.deepEqual(evidence, {
    writeLocked: true, fromLateRead: 'false', afterFailedWrite: 'false', paused: true, writes: ['true', 'false'],
  });
} finally {
  releaseRead.resolve();
  releaseWrite.resolve();
  writeFileSync(join(out, 'results.json'), JSON.stringify(evidence, null, 2));
  await context.close();
}
