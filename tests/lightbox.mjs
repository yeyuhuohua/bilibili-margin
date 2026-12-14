import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { installMocks } from './mocks.mjs';

const ext = resolve(process.env.SMOKE_EXT || 'dist');
const out = resolve(process.env.SMOKE_OUT || 'tests/artifacts/lightbox');
mkdirSync(out, { recursive: true });
const results = [], errors = [];
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'margin-lightbox-')), {
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
  headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  viewport: { width: 1280, height: 800 }, locale: 'zh-CN',
});
try {
  await installMocks(context);
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ 'margin:settings': { intro: false, theme: 'dark', bg: { mode: 'off' } } }));
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('https://t.bilibili.com/', { waitUntil: 'domcontentloaded' });
  const picture = page.locator('#margin-root .dy-pics a').first();
  await picture.waitFor();
  const viewer = page.locator('#margin-root .lb');
  const scrollTop = () => page.locator('#margin-root .app').evaluate(element => element.scrollTop);
  const open = async () => { await picture.click(); await viewer.locator('[aria-label="关闭"]').waitFor(); await page.waitForTimeout(250); };
  const close = async () => { await page.keyboard.press('Escape'); await viewer.waitFor({ state: 'detached' }); };
  const check = async (name, run) => {
    const result = { name, ok: false };
    results.push(result);
    try { await run(result); result.ok = true; console.log(`PASS ${name}`); }
    catch (error) { result.error = error.message; console.log(`FAIL ${name}: ${error.message}`); }
    finally { if (await viewer.count()) await close(); }
  };
  await check('wheel-stays-in-viewer', async result => {
    await open();
    result.before = await scrollTop();
    await page.mouse.move(640, 380);
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(350);
    result.after = await scrollTop();
    await page.screenshot({ path: join(out, 'open.png') });
    assert.equal(result.after, result.before, 'background page scrolls while the image viewer is open');
  });
  await check('focus-stays-in-viewer-and-returns', async result => {
    await open();
    result.initial = await viewer.evaluate(element => element.contains(element.getRootNode().activeElement));
    const first = viewer.locator('a[href],button').first();
    const last = viewer.locator('a[href],button').last();
    await first.focus();
    await page.keyboard.press('Shift+Tab');
    result.reverse = await last.evaluate(element => element === element.getRootNode().activeElement);
    await page.keyboard.press('Tab');
    result.forward = await first.evaluate(element => element === element.getRootNode().activeElement);
    await close();
    result.returned = await picture.evaluate(element => element === element.getRootNode().activeElement);
    assert(result.initial && result.reverse && result.forward && result.returned, JSON.stringify(result));
  });
  await check('closing-restores-existing-scroll-style', async result => {
    await picture.scrollIntoViewIfNeeded();
    await page.evaluate(() => document.documentElement.style.setProperty('overflow', 'clip', 'important'));
    try {
      await open();
      await close();
      result.style = await page.evaluate(() => ({ value: document.documentElement.style.getPropertyValue('overflow'), priority: document.documentElement.style.getPropertyPriority('overflow') }));
      assert.deepEqual(result.style, { value: 'clip', priority: 'important' });
    } finally { await page.evaluate(() => document.documentElement.style.removeProperty('overflow')); }
  });
  await check('image-navigation-and-reopening', async result => {
    await open();
    await page.keyboard.press('ArrowRight');
    assert.equal(await viewer.locator('.lb-count').textContent(), '2 / 3');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await viewer.locator('.lb-count').textContent(), '1 / 3');
    await viewer.locator('.lb-th').last().click();
    assert.equal(await viewer.locator('.lb-count').textContent(), '3 / 3');
    result.original = await viewer.locator('.lb-raw').getAttribute('href');
    assert(result.original.startsWith('https://'));
    await close();
    await open();
    assert.equal(await viewer.locator('.lb-count').textContent(), '1 / 3');
    await close();
    const before = await scrollTop();
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(300);
    assert(await scrollTop() > before, 'page scrolling stays locked after closing');
  });
  await check('zoom-and-pan', async result => {
    await open();
    const img = viewer.locator('.lb-img');
    const zoomValue = viewer.locator('.lb-zoom-val');
    const zoomIn = viewer.getByRole('button', { name: '放大', exact: true });
    const zoomOut = viewer.getByRole('button', { name: '缩小', exact: true });
    await page.waitForFunction(() => document.getElementById('margin-root').shadowRoot.querySelector('.lb-img')?.complete);
    const box100 = await img.boundingBox();
    assert.equal(await zoomValue.textContent(), '100%');

    await zoomIn.click();
    await page.waitForTimeout(220);
    assert.equal(await zoomValue.textContent(), '125%');
    const box125 = await img.boundingBox();
    assert(box125.width > box100.width * 1.15, JSON.stringify({ box100, box125 }));

    await zoomOut.click();
    await zoomOut.click();
    await page.waitForTimeout(220);
    assert.equal(await zoomValue.textContent(), '75%');
    const box75 = await img.boundingBox();
    assert(box75.width < box100.width * 0.85, JSON.stringify({ box100, box75 }));

    await zoomValue.click();
    await page.waitForTimeout(220);
    assert.equal(await zoomValue.textContent(), '100%');

    await page.keyboard.press('Equal');
    await page.waitForTimeout(220);
    assert.equal(await zoomValue.textContent(), '125%');
    await page.keyboard.press('Control+Digit0');
    assert.equal(await zoomValue.textContent(), '125%');
    await page.keyboard.press('Digit0');
    await page.waitForTimeout(220);
    assert.equal(await zoomValue.textContent(), '100%');

    await img.dblclick();
    await page.waitForTimeout(220);
    assert.equal(await zoomValue.textContent(), '200%');
    // Mock placeholder SVGs are 320x200; zoom to 500% (1600x1000) so both axes overflow the 1280x800 stage.
    for (let k = 0; k < 4; k++) await zoomIn.click();
    await page.waitForTimeout(220);
    assert.equal(await zoomValue.textContent(), '500%');
    const box500 = await img.boundingBox();
    await page.mouse.move(box500.x + box500.width / 2, box500.y + box500.height / 2);
    await page.mouse.down();
    await page.mouse.move(box500.x + box500.width / 2 + 60, box500.y + box500.height / 2 + 40, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(100);
    assert.equal(await viewer.isVisible(), true);
    const panned = await img.boundingBox();
    assert(Math.abs(panned.x - box500.x) > 10 && Math.abs(panned.y - box500.y) > 10, JSON.stringify({ box500, panned }));
    await page.screenshot({ path: join(out, 'zoomed.png') });

    await img.dblclick();
    await page.waitForTimeout(220);
    assert.equal(await zoomValue.textContent(), '100%');

    await page.mouse.move(640, 380);
    await page.mouse.wheel(0, -180);
    await page.waitForTimeout(100);
    assert.notEqual(await zoomValue.textContent(), '100%');

    await page.keyboard.press('ArrowRight');
    assert.equal(await zoomValue.textContent(), '100%');
    result.finalPercent = await zoomValue.textContent();
    await close();
  });
  await check('permanent disposal releases native image-navigation keys', async result => {
    await open();
    Object.assign(result, await viewer.evaluate(element => {
      document.dispatchEvent(new Event('margin:page-dispose'));
      document.getElementById('margin-root').remove();
      const key = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
      document.body.dispatchEvent(key);
      return { consumed: key.defaultPrevented, position: element.querySelector('.lb-count').textContent };
    }));
    assert.deepEqual({ consumed: result.consumed, position: result.position }, { consumed: false, position: '1 / 3' });
  });
} finally {
  writeFileSync(join(out, 'results.json'), JSON.stringify({ results, errors }, null, 2));
  await context.close();
}
if (results.some(result => !result.ok) || errors.length) process.exitCode = 1;
