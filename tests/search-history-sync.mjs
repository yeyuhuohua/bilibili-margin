import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { installMocks } from './mocks.mjs';

const ext = resolve(process.env.SMOKE_EXT || 'dist');
const ctx = await chromium.launchPersistentContext('', { channel: 'chromium', headless: true,
  args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext] });
ctx.setDefaultTimeout(10000);
try {
  await installMocks(ctx, url => url.startsWith('https://s.search.bilibili.com/main/suggest?')
    ? { code: 0, result: { tag: [{ value: '你好世界', name: '<em>你好</em>世界' }] } } : null);
  const url = 'https://search.bilibili.com/all?keyword=initial';
  await ctx.route(url, r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html>
    <style>.search-input-wrap{display:flex;width:600px;position:relative}</style>
    <main id="app"><div class="search-header"><div class="search-input-wrap">
    <input class="search-input-el"><button class="search-button">搜索</button>
    <div class="search-panel"><div class="history">原站历史</div><div class="trending">热搜</div></div>
    </div></div></main>` }));
  const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const enable = value => worker.evaluate(value => chrome.storage.local.set({
    'margin:settings': { intro: false, weather: false, footprint: false, bg: {mode:'off'}, searchHistory: value },
  }), value);
  const saved = () => worker.evaluate(async () => ((await chrome.storage.local.get('margin:private-search-history'))['margin:private-search-history'] ?? []).map(x => x.text));
  await enable(false);
  const p = ctx.pages()[0];
  await p.goto(url);
  await p.locator('[data-margin-search-controls]').first().waitFor();
  const field = p.locator('.search-input-el'), recent = p.locator('.ms-recent');
  await field.fill('disabled'); await field.press('Enter');
  assert.deepEqual(await saved(), []);
  await enable(true);
  await recent.waitFor({state:'attached'});
  assert(await p.locator('.history').isHidden());
  await field.fill('typed');
  await field.press('Enter');
  await recent.waitFor();
  assert.deepEqual(await saved(), ['typed']);
  const home = await ctx.newPage();
  await home.goto('https://www.bilibili.com/');
  const hero = home.locator('.hs-input').first();
  await hero.click();
  const chip = home.locator('.hs-chip').filter({hasText:'typed'});
  await chip.locator('button').click();
  await recent.waitFor({state:'hidden'});
  assert.deepEqual(await saved(), []);
  await hero.fill('你好');
  const suggestion = home.locator('.hs-row-i:not(.hs-go)').first();
  await suggestion.waitFor();
  await suggestion.hover();
  await hero.press('Tab');
  assert.equal(await hero.inputValue(), '你好', 'hover alone cannot complete');
  await hero.click();
  await hero.fill('你好');
  await suggestion.waitFor();
  await hero.press('ArrowDown');
  await hero.press('Tab');
  assert.equal(await hero.inputValue(), '你好世界');
  assert(await hero.evaluate(el => el.matches(':focus') && el.selectionStart === el.value.length));
  await home.keyboard.insertText('电影解析');
  assert.equal(await hero.inputValue(), '你好世界电影解析');
  assert.deepEqual(await saved(), [], 'completing does not record a search');
  await hero.fill('from home');
  await hero.press('Enter');
  await p.bringToFront();
  await recent.waitFor();
  assert.deepEqual(await saved(), ['from home']);
  assert.equal(await recent.textContent(), '');
  const box = await recent.boundingBox();
  await p.mouse.click(box.x + box.width - 29, box.y + 14);
  await recent.waitFor({state:'hidden'});
  assert.deepEqual(await saved(), []);
  await field.fill('cli');
  await p.locator('.search-panel').evaluate(panel => {
    const row = document.createElement('div');
    row.className = 'suggest-item'; row.textContent = 'click';
    panel.append(row);
  });
  await p.locator('.suggest-item').click();
  await p.locator('.suggest-item').evaluate(el => el.remove());
  await recent.waitFor();
  assert.deepEqual(await saved(), ['click']);
  await enable(false);
  await recent.waitFor({state:'detached'});
  assert(await p.locator('.history').isVisible());
  assert.equal(await p.locator('.history').textContent(),'原站历史');
  console.log('PASS opt-in, both search directions, Enter, click, delete, clear, native history restored');
} finally { await ctx.close(); }
