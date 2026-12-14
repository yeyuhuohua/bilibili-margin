import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { installMocks } from './mocks.mjs';

const ext = resolve(process.env.SMOKE_EXT || 'dist');
const out = resolve(process.env.SMOKE_OUT || 'tests/artifacts/space-follow-groups');
mkdirSync(out, { recursive: true });
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'margin-space-group-')), {
  channel: 'chromium', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const evidence = {};
try {
  let readAttempts = 0;
  const writes = [];
  await installMocks(context, url => {
    const p = new URL(url).pathname;
    if (p === '/x/space/wbi/acc/info') return { code: 0, data: { name: '离线作者', is_followed: true } };
    if (p === '/x/relation/tags') return { code: 0, data: [{ tagid: 77, name: '原有分组', count: 1 }] };
    if (p === '/x/relation/tag/user') return ++readAttempts === 1
      ? { code: -503, message: '模拟读取失败' } : { code: 0, data: { '77': '原有分组' } };
  });
  await context.addCookies([{ name: 'bili_jct', value: 'fixture-only', domain: '.bilibili.com', path: '/' }]);
  await context.route('**/x/relation/tags/addUsers', route => {
    writes.push(new URLSearchParams(route.request().postData()).get('tagids'));
    return route.fulfill({ json: { code: 0 } });
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ 'margin:settings': { intro: false, bg: { mode: 'off' } } }));
  const page = context.pages()[0];
  await page.goto('https://space.bilibili.com/42');
  await page.getByRole('button', { name: '已关注', exact: true }).click();
  const menu = page.locator('.sp-acts .sp-menu');
  const failedRead = page.waitForResponse(r => r.url().includes('/x/relation/tag/user?'));
  await menu.getByRole('menuitem', { name: '设置分组', exact: true }).click();
  await failedRead;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  evidence.offeredSaveOnFailure = await menu.getByRole('button', { name: '保存', exact: true }).count();
  assert.equal(evidence.offeredSaveOnFailure, 0, 'failed membership read must not permit overwriting current groups with defaults');
  await menu.getByRole('menuitem', { name: '重试', exact: true }).click();
  const group = menu.getByRole('checkbox', { name: /原有分组/ });
  await group.waitFor();
  evidence.retainedMembership = await group.isChecked();
  assert.equal(evidence.retainedMembership, true);
  await menu.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByText('已设置分组', { exact: true }).waitFor();
  evidence.writes = writes;
  assert.deepEqual(writes, ['77']);
} finally {
  writeFileSync(join(out, 'results.json'), JSON.stringify(evidence, null, 2));
  await context.close();
}
