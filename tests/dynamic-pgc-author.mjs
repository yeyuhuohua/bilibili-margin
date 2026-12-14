// 动态页里剧集作者（如「镇魂街 第五季」）的头像和名字进番剧页；这类动态的 mid 是所有剧集共用的账号，进个人空间会落到无关用户。
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { installMocks } from './mocks.mjs';

const ext = resolve(process.env.SMOKE_EXT || 'dist'), out = resolve(process.env.SMOKE_OUT || 'tests/artifacts/dynamic-pgc-author');
mkdirSync(out, { recursive: true });
const results = [], errors = [];
const NOW = Math.floor(Date.now() / 1000);
const pgcItem = { id_str: '9101', type: 'DYNAMIC_TYPE_PGC', basic: { comment_type: 1, comment_id_str: '9101' },
  // 模拟动态响应，番剧和 PV 的目标使用公开页面地址。
  modules: { module_author: { type: 'AUTHOR_TYPE_PGC', mid: 1171670, name: '镇魂街 第五季', face: 'https://i0.hdslb.com/bfs/mock/avatar.jpg', pub_ts: NOW - 3600,
    jump_url: '//www.bilibili.com/bangumi/play/ss119021', pub_action: '更新了剧集' },
    module_dynamic: { major: { type: 'MAJOR_TYPE_PGC', pgc: { title: '镇魂街 第五季 PV', jump_url: '//www.bilibili.com/bangumi/play/ep2374980' } } },
    module_stat: { comment: { count: 1 }, like: { count: 2 }, forward: { count: 0 } } } };
const upItem = { id_str: '9102', type: 'DYNAMIC_TYPE_WORD', basic: { comment_type: 17, comment_id_str: '9102' },
  modules: { module_author: { type: 'AUTHOR_TYPE_NORMAL', mid: 1, name: '映间编辑部', face: 'https://i0.hdslb.com/bfs/mock/avatar.jpg', pub_ts: NOW - 7200,
    jump_url: '//space.bilibili.com/1/dynamic' },
    module_dynamic: { desc: { text: '普通 UP 的动态' } }, module_stat: { comment: { count: 1 }, like: { count: 2 }, forward: { count: 0 } } } };
const pgcFallback = structuredClone(pgcItem);
pgcFallback.id_str = '9103';
pgcFallback.modules.module_author.name = '镇魂街 第五季 · 无作者链接';
delete pgcFallback.modules.module_author.jump_url;
const collection = structuredClone(upItem);
collection.id_str = '9104';
collection.type = 'DYNAMIC_TYPE_UGC_SEASON';
collection.modules.module_author.name = '合集更新作者';
collection.modules.module_author.jump_url = '//www.bilibili.com/medialist/play/1?business=space_series&business_id=42';
collection.modules.module_dynamic.major = { type: 'MAJOR_TYPE_UGC_SEASON', ugc_season: { title: '合集新视频', jump_url: '//www.bilibili.com/video/BV1demo00001' } };
const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'margin-pgc-author-')), {
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
  headless: true, viewport: { width: 1440, height: 1000 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
try {
  await installMocks(ctx, async (url) => {
    const p = new URL(url).pathname;
    if (p.endsWith('/feed/all')) return { code: 0, data: { items: [pgcItem, pgcFallback, upItem, collection], has_more: false, offset: '' } };
    return undefined;
  });
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ 'margin:settings': { intro: false, weather: false, footprint: false, feedFollowList: false, bg: { mode: 'off' }, theme: 'dark' } }));
  const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('https://t.bilibili.com/');
  const cards = page.locator('.fd-list > .dy');
  await cards.nth(3).waitFor();
  for (const [item, url, label] of [
    [pgcItem, 'https://www.bilibili.com/bangumi/play/ss119021', '主页'],
    [pgcFallback, 'https://www.bilibili.com/bangumi/play/ep2374980', '主页'],
    [upItem, 'https://space.bilibili.com/1', '个人空间'],
    [collection, 'https://www.bilibili.com/medialist/play/1?business=space_series&business_id=42', '主页'],
  ]) {
    const author = item.modules.module_author.name;
    const card = cards.filter({ has: page.getByRole('link', { name: author, exact: true }) });
    for (const name of [author, `${author} 的${label}`]) {
      const link = card.getByRole('link', { name, exact: true });
      assert.equal(await link.getAttribute('href'), url);
      assert.equal(await link.getAttribute('target'), '_blank');
      assert.equal(await link.getAttribute('rel'), 'noopener');
      const opened = page.waitForEvent('popup');
      await link.click();
      const target = await opened;
      await target.waitForURL(url);
      await target.close();
    }
    if (item.type === 'DYNAMIC_TYPE_PGC') {
      assert.equal(await card.locator('a[href^="https://space.bilibili.com/1171670"]').count(), 0);
    }
  }
  await page.screenshot({ path: join(out, 'pgc-author.png') });
  assert.deepEqual(errors, []);
  results.push('season and fallback links, regular and collection authors, accessible avatar and name navigation');
  results.forEach((result) => console.log('PASS ' + result));
} finally {
  writeFileSync(join(out, 'results.json'), JSON.stringify({ results, errors }, null, 2));
  await ctx.close();
}
