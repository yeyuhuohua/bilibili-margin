import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { apiBody, installMocks } from './mocks.mjs';

const ext = resolve(process.env.SMOKE_EXT || 'dist');
const out = resolve(process.env.SMOKE_OUT || 'tests/artifacts/favorites-account');
mkdirSync(out, { recursive: true });
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'margin-fav-account-')), {
  channel: 'chromium', headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const evidence = {};
try {
  let user = 1;
  const folders = [];
  const ownerTitle = '账号甲的私密文件夹';
  const otherTitle = '账号乙的文件夹';
  await installMocks(context, raw => {
    const url = new URL(raw);
    if (url.pathname === '/x/web-interface/nav') {
      return { code: 0, data: { ...apiBody(raw).data, isLogin: user > 0, mid: user, uname: '模拟帐号 ' + user } };
    }
    if (url.pathname === '/x/v3/fav/folder/created/list') {
      const mid = Number(url.searchParams.get('up_mid'));
      folders.push({ user, mid });
      const list = user === mid ? [{ id: 100 + mid, mid, title: mid === 1 ? ownerTitle : otherTitle, attr: 3, media_count: 0, cover: '' }] : [];
      return { code: 0, data: { list, count: list.length, has_more: false } };
    }
    if (url.pathname === '/x/v3/fav/resource/list') return { code: 0, data: { medias: [], has_more: false } };
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ 'margin:settings': { intro: false, weather: false, footprint: false, bg: { mode: 'off' } } }));
  const page = context.pages()[0];
  await page.goto('https://www.bilibili.com/');
  const dialog = page.getByRole('dialog', { name: '收藏夹', exact: true });
  const open = () => page.evaluate(() => window.dispatchEvent(new Event('margin:open-fav', { cancelable: true })));
  const close = () => dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await page.locator('#margin-root .top').waitFor();
  await open();
  const old = dialog.locator('.gf-title', { hasText: ownerTitle });
  await old.waitFor();
  await close();
  user = 0;
  evidence.oldMadeVisible = await page.evaluate(title => {
    const shadow = document.getElementById('margin-root').shadowRoot;
    window.dispatchEvent(new Event('margin:open-fav', { cancelable: true }));
    const former = [...shadow.querySelectorAll('.gf-title')].find(el => el.textContent === title);
    return !!former && former.checkVisibility({ visibilityProperty: true });
  }, ownerTitle);
  assert.equal(evidence.oldMadeVisible, false, 'reopen must hide the previous private folder while checking identity');
  await dialog.getByText('登录后才能看到你的收藏夹', { exact: true }).waitFor();
  assert.equal(await old.count(), 0);
  await close();
  user = 2;
  await open();
  await dialog.locator('.gf-title', { hasText: otherTitle }).waitFor();
  assert.equal(await old.count(), 0);
  evidence.folderRequests = folders;
  assert.deepEqual(folders, [{ user: 1, mid: 1 }, { user: 2, mid: 2 }]);
} finally {
  writeFileSync(join(out, 'results.json'), JSON.stringify(evidence, null, 2));
  await context.close();
}
