import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { apiBody, installMocks } from './mocks.mjs';

const out = resolve(process.env.SMOKE_OUT || 'delivery/favorites-management');
const ext = resolve(process.env.SMOKE_EXT || 'dist');
mkdirSync(out, { recursive: true });
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'margin-fav-management-')), {
  channel: 'chromium', headless: true, viewport: { width: 1440, height: 1080 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const checks = [];
const writes = [];
const folderPath = 'https://api.bilibili.com/x/v3/fav/folder/';
const resourcePath = 'https://api.bilibili.com/x/v3/fav/resource/';
const fixtures = apiBody(folderPath + 'created/list').data.list;
const metadata = new Map(fixtures.map(f => [String(f.id), { ...f, mid: 1, intro: '原简介' }]));
metadata.set('404', { id: 404, title: '旅行灵感', attr: 2, mid: 1, intro: '', cover: '' });
metadata.set('505', { id: 505, title: '他人收藏夹', attr: 2, mid: 9, intro: '', cover: '' });
let order = ['101', '202', '303', '404'];
let rejectSort = false;
let rejectRename = false;
let loseMove = false;
let removeCount = 0;
let allowSecondDelete;
let secondDeleteStarted;
const secondDelete = new Promise(resolve => { secondDeleteStarted = resolve; });
const template = apiBody(resourcePath + 'list').data.medias;
const media = (offset, length) => Array.from({ length }, (_, i) => ({
  ...template[i % template.length], id: offset + i, bvid: `BV1AA4y1${String(offset + i).padStart(4, '0')}`, title: `收藏视频 ${offset + i}`,
}));
const resources = new Map([
  ['101', media(1000, 3)], ['202', media(2000, 24)], ['303', media(3000, 2)], ['404', media(4000, 1)], ['505', media(5000, 1)],
]);
const ok = data => ({ code: 0, data });
const failure = message => ({ code: -400, message });
const p = url => new URL(url).searchParams;
const folder = id => ({ ...metadata.get(id), media_count: resources.get(id).length });

try {
  await installMocks(context, url => {
    if (url.startsWith(folderPath + 'created/list?')) {
      const page = Number(p(url).get('pn'));
      return ok({ list: (page === 1 ? order.slice(0, 3) : order.slice(3)).map(folder), has_more: page === 1, count: order.length });
    }
    if (url.startsWith(folderPath + 'collected/list?')) {
      return ok({ list: [{ ...folder('505'), type: 11 }], has_more: false });
    }
    if (url.startsWith(folderPath + 'info?')) return ok(folder(p(url).get('media_id')));
    if (url.startsWith(resourcePath + 'ids?')) {
      return ok(resources.get(p(url).get('media_id')).map(({ id, type }) => ({ id, type })));
    }
    if (url.startsWith(resourcePath + 'list?')) {
      const items = resources.get(p(url).get('media_id'));
      const page = Number(p(url).get('pn'));
      return ok({ medias: items.slice((page - 1) * 20, page * 20), has_more: items.length > page * 20 });
    }
  });
  await context.route(/^https:\/\/api\.bilibili\.com\/x\/v3\/fav\/(folder|resource)\//, async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const path = new URL(request.url()).pathname.split('/').pop();
    const body = Object.fromEntries(new URLSearchParams(request.postData()));
    writes.push({ path, body });
    const respond = json => route.fulfill({ json, headers: {
      'access-control-allow-origin': 'https://www.bilibili.com', 'access-control-allow-credentials': 'true',
    } });
    if (path === 'sort') {
      if (rejectSort) return respond(failure('暂时无法排序'));
      assert.equal(body.sort.split(',')[0], '101');
      assert.deepEqual([...body.sort.split(',')].sort(), [...order].sort());
      order = body.sort.split(',');
      return respond(ok(null));
    }
    if (path === 'edit') {
      if (rejectRename) return respond(failure('名称审核失败'));
      const previous = metadata.get(body.media_id);
      assert.equal(body.intro, previous.intro);
      assert.equal(body.cover, previous.cover);
      assert.equal(body.privacy, String(previous.attr & 1));
      previous.title = body.title;
      return respond(ok(null));
    }
    const ids = new Set(body.resources.split(','));
    const picked = item => ids.has(`${item.id}:2`);
    if (path === 'batch-del') {
      const items = resources.get(body.media_id);
      if (++removeCount === 2) {
        secondDeleteStarted();
        await new Promise(resolve => { allowSecondDelete = resolve; });
        // Commit one item and lose the response to simulate a network failure with partial server success.
        const first = items.find(picked);
        resources.set(body.media_id, items.filter(item => item !== first));
        return route.abort('failed');
      }
      resources.set(body.media_id, items.filter(item => !picked(item)));
      return respond(ok(null));
    }
    assert(['copy', 'move'].includes(path), `Unexpected write ${path}`);
    assert.equal(body.mid, '1');
    const source = resources.get(body.src_media_id);
    const target = resources.get(body.tar_media_id);
    if (path === 'move' && loseMove) {
      resources.set(body.src_media_id, source.filter(item => !picked(item)));
      return route.abort('failed');
    }
    for (const item of source.filter(picked)) if (!target.some(other => other.id === item.id)) target.push(item);
    if (path === 'move') resources.set(body.src_media_id, source.filter(item => !picked(item)));
    return respond(ok(null));
  });

  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const theme = value => worker.evaluate(theme => chrome.storage.local.set({
    'margin:settings': { intro: false, theme, bg: { mode: 'off' }, favDirect: true, favColumns: 3 },
  }), value);
  await theme('light');
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  const sheet = page.getByRole('dialog', { name: '收藏夹', exact: true });
  const open = async (reload = false) => {
    if (reload) await page.reload();
    else await page.goto('https://www.bilibili.com/');
    await page.locator('#margin-root .top [aria-label="收藏"]').click();
    await sheet.locator('.gf-root').first().waitFor();
  };
  const button = name => sheet.getByRole('button', { name, exact: true });
  const tile = id => sheet.locator(`.gf-root[data-id="${id}"]`);
  const visibleOrder = () => sheet.locator('.gf-root').evaluateAll(els => els.map(el => el.dataset.id));
  const check = id => sheet.getByRole('checkbox', { name: `选择「收藏视频 ${id}」`, exact: true });
  const status = fragment => sheet.locator('.fav-manage-feedback').filter({ hasText: fragment }).waitFor();
  const rename = async (id, value) => {
    await tile(id).locator('.gf-key--more').click();
    await sheet.getByRole('menuitem', { name: '重命名', exact: true }).click();
    const input = sheet.getByRole('textbox', { name: '收藏夹新名称' });
    assert(await input.evaluate(el => el.matches(':focus')));
    await input.fill(value);
    await button('保存名称').click();
  };
  const manage = async id => {
    await tile(id).locator('.gf-hit').click();
    await button('批量管理').click();
    await button('选择已加载视频').waitFor();
  };

  await open();
  await tile('101').locator('.gf-sheet-art[data-ready]').first().waitFor({ state: 'attached' });
  assert.equal(await tile('101').locator('.gf-sheet-art[data-ready]').count(), 3);
  assert.equal(await tile('101').locator('.gf-back img[data-ready]').count(), 1);
  assert(await tile('101').locator('.gf-front').isVisible());
  await tile('101').locator('.gf-hit').hover();
  assert.equal(await tile('101').evaluate(el => getComputedStyle(el).getPropertyValue('--gf-lift').trim()), '-34px');
  await tile('101').locator('.gf-key--more').click();
  assert.equal(await sheet.getByRole('menuitem', { name: '重命名', exact: true }).count(), 0);
  await page.keyboard.press('Escape');
  await sheet.screenshot({ path: join(out, 'light-folder-preview.png'), animations: 'disabled' });

  await button('调整收藏夹顺序').click();
  const handle = id => tile(id).locator('.fav-sort-handle');
  const dragFolder = async (sourceId, targetId) => {
    const source = handle(sourceId);
    const targetTile = tile(targetId);
    const target = targetTile.locator('.gf-hit');
    await target.hover({ trial: true });
    await source.hover();
    const fromBox = await source.boundingBox();
    const toBox = await target.boundingBox();
    assert(fromBox && toBox, 'the drag handle and target must both have a layout box');
    const press = { x: fromBox.x + fromBox.width / 2, y: fromBox.y + fromBox.height / 2 };
    const enter = { x: toBox.x + toBox.width * 0.45, y: toBox.y + toBox.height * 0.55 };
    const release = { x: toBox.x + toBox.width * 0.55, y: enter.y };
    const capture = async reset => sheet.locator('.shelf').evaluate((shelf, { reset, points }) => {
      const root = shelf.getRootNode();
      const describe = el => el instanceof Element ? {
        selector: `${el.tagName.toLowerCase()}.${[...el.classList].join('.')}`,
        folder: el.closest('.gf-root')?.dataset.id,
      } : null;
      if (reset) {
        window.favoriteDragCapture?.stop();
        const controller = new AbortController();
        const events = [];
        for (const type of ['pointerdown', 'pointerup', 'dragstart', 'dragenter', 'dragover', 'dragleave', 'drop', 'dragend']) {
          root.addEventListener(type, event => {
            events.push({ type, target: describe(event.target), x: event.clientX, y: event.clientY, trusted: event.isTrusted });
            if (events.length > 80) events.shift();
          }, { capture: true, signal: controller.signal });
        }
        window.favoriteDragCapture = { events, stop: () => controller.abort() };
      }
      const body = shelf.closest('.sheet-body');
      return {
        events: window.favoriteDragCapture.events,
        hits: points.map(({ x, y }) => describe(root.elementFromPoint(x, y))),
        scrollTop: body?.scrollTop, scrollLeft: body?.scrollLeft, viewport: body?.getBoundingClientRect().toJSON(),
        focus: describe(root.activeElement), sorting: shelf.hasAttribute('data-sorting'),
        folders: [...shelf.querySelectorAll('.gf-root')].map(folder => ({
          id: folder.dataset.id, rect: folder.getBoundingClientRect().toJSON(),
        })),
        dropTarget: shelf.querySelector('[data-drop-target]')?.dataset.id,
      };
    }, { reset, points: [press, enter, release] });
    const before = await capture(true);
    let pressed = false;
    try {
      assert(before.sorting, 'sorting mode must be active before pressing the drag handle');
      assert.equal(before.hits[0]?.folder, sourceId);
      assert.match(before.hits[0]?.selector ?? '', /\.fav-sort-handle\b/);
      assert.equal(before.hits[1]?.folder, targetId);
      assert.equal(before.hits[2]?.folder, targetId);
      await page.mouse.move(press.x, press.y);
      await page.mouse.down();
      pressed = true;
      // Cross the drag threshold while still over the source, then cross to the target.
      await page.mouse.move(press.x + Math.sign(enter.x - press.x || 1) * fromBox.width * 0.4, press.y);
      await page.waitForFunction(id => window.favoriteDragCapture.events.some(event =>
        event.type === 'dragstart' && event.trusted && event.target?.folder === id), sourceId);
      await page.mouse.move(enter.x, enter.y, { steps: 8 });
      await page.mouse.move(release.x, release.y);
      await targetTile.and(sheet.locator('[data-drop-target]')).waitFor({ state: 'attached' });
      await page.mouse.up();
      pressed = false;
      await page.waitForFunction(id => window.favoriteDragCapture.events.some(event =>
        event.type === 'drop' && event.trusted && event.target?.folder === id), targetId);
    } catch (error) {
      const after = await capture(false).catch(() => null);
      const evidence = { sourceId, targetId, fromBox, toBox, points: { press, enter, release }, before, after };
      writeFileSync(join(out, `drag-${sourceId}-to-${targetId}-failure.json`), JSON.stringify(evidence, null, 2));
      console.error('Favorites drag failure:', JSON.stringify(evidence));
      await page.screenshot({ path: join(out, `drag-${sourceId}-to-${targetId}-failure.png`), timeout: 3000 }).catch(() => {});
      throw error;
    } finally {
      if (pressed) await page.mouse.up().catch(() => {});
      await page.evaluate(() => window.favoriteDragCapture?.stop());
    }
  };
  assert.equal(await handle('101').count(), 0);
  await handle('303').press('ArrowLeft');
  assert.deepEqual(await visibleOrder(), ['101', '303', '202', '404']);
  assert(await handle('303').evaluate(el => el.matches(':focus')));
  await dragFolder('404', '303');
  await status('「旅行灵感」移至第 2 个位置，尚未保存');
  assert.deepEqual(await visibleOrder(), ['101', '404', '303', '202']);
  assert.match(await sheet.locator('.crumb > span').textContent(), /默认收藏夹/);
  await sheet.screenshot({ path: join(out, 'light-folder-sort.png'), animations: 'disabled' });
  rejectSort = true;
  await button('保存顺序').click();
  await status('保存顺序失败');
  assert.equal(writes.at(-1)?.body.sort, '101,404,303,202');
  assert.deepEqual(await visibleOrder(), order);
  await sheet.locator('.shelf:not([data-sorting])').waitFor();
  rejectSort = false;
  await button('调整收藏夹顺序').click();
  await dragFolder('303', '202');
  await status('「字体与排版」移至第 2 个位置，尚未保存');
  assert.deepEqual(await visibleOrder(), ['101', '303', '202', '404']);
  await button('保存顺序').click();
  await status('收藏夹顺序已保存');
  assert.equal(writes.at(-1)?.body.sort, '101,303,202,404');
  await open(true);
  assert.deepEqual(await visibleOrder(), ['101', '303', '202', '404']);
  checks.push('正常入口、原版文件夹封面和悬停、键盘及拖动排序、分页列表、排序失败回退及刷新持久化');

  rejectRename = true;
  await rename('303', '私密设计');
  await sheet.getByRole('alert').filter({ hasText: '重命名失败' }).waitFor();
  assert.equal(await tile('303').locator('.gf-title').textContent(), '字体与排版');
  rejectRename = false;
  await button('保存名称').click();
  await status('已重命名');
  await open(true);
  assert.equal(await tile('303').locator('.gf-title').textContent(), '私密设计');
  checks.push('自建私密收藏夹失败可重试，重命名保留简介、封面及私密设置');

  await theme('dark');
  await page.locator('#margin-root .app[data-theme="dark"]').waitFor();
  await manage('202');
  await check(2000).check();
  const target = sheet.getByRole('combobox', { name: '批量操作的目标收藏夹' });
  await target.selectOption('303');
  await button('复制所选').click();
  await status('复制完成 1/1');
  assert(resources.get('202').some(item => item.id === 2000));
  assert(resources.get('303').some(item => item.id === 2000));
  await check(2001).check();
  await button('移动所选').click();
  await status('移动完成 1/1');
  assert(!resources.get('202').some(item => item.id === 2001));
  assert(resources.get('303').some(item => item.id === 2001));
  await button('选择已加载视频').click();
  const next = button('加载更多视频');
  if (await next.isVisible()) await next.click();
  await check(2023).waitFor();
  await button('选择已加载视频').click();
  await sheet.getByText('已选 23 个 · 范围：当前收藏夹的已加载视频', { exact: true }).waitFor();
  await sheet.screenshot({ path: join(out, 'dark-batch-selection.png'), animations: 'disabled' });

  page.once('dialog', async dialog => {
    assert.match(dialog.message(), /动效参考.*23/);
    await dialog.dismiss();
  });
  await button('取消所选收藏').click();
  assert.equal(removeCount, 0);
  page.once('dialog', dialog => dialog.accept());
  await button('取消所选收藏').click();
  await secondDelete;
  assert(await button('取消所选收藏').isDisabled());
  const sent = writes.length;
  await button('取消所选收藏').evaluate(el => el.click());
  assert.equal(writes.length, sent);
  allowSecondDelete();
  await status('取消收藏完成 21/23 个，2 个未完成');
  await check(2022).waitFor();
  assert(await check(2022).isChecked());
  assert(await check(2023).isChecked());
  await sheet.screenshot({ path: join(out, 'dark-partial-failure.png'), animations: 'disabled' });
  page.once('dialog', dialog => dialog.accept());
  await button('取消所选收藏').click();
  await status('取消收藏完成 2/2');
  assert.equal(writes.at(-1).body.resources, '2022:2,2023:2');
  await open(true);
  await tile('202').locator('.gf-hit').click();
  await sheet.getByText('这个收藏夹是空的', { exact: true }).waitFor();
  await tile('303').locator('.gf-hit').click();
  await sheet.getByRole('link', { name: '收藏视频 2001', exact: true }).first().waitFor();
  checks.push('复制保留源视频、移动更新两夹、分页选择、取消确认、重复点击保护、断网部分成功对账、仅重试剩余、刷新持久化');

  loseMove = true;
  await button('批量管理').click();
  await check(2001).check();
  await target.selectOption('202');
  await button('移动所选').click();
  await status('1 个结果无法确认，已取消勾选');
  assert(await button('移动所选').isDisabled());
  checks.push('移动断线且视频不在任一文件夹时标记无法确认，避免重试无效源');

  await sheet.getByRole('radio', { name: '订阅内容', exact: true }).click();
  await sheet.getByText('订阅内容 · 只读', { exact: true }).waitFor();
  assert.equal(await button('批量管理').count(), 0);
  order.push('505');
  await sheet.getByRole('radio', { name: '我的收藏', exact: true }).click();
  await tile('505').locator('.gf-hit').click();
  await sheet.getByText('只读', { exact: true }).waitFor();
  assert.equal(await button('批量管理').count(), 0);
  assert(await button('调整收藏夹顺序').isDisabled());
  checks.push('默认收藏夹能管理视频，订阅及不属于自己的文件夹只读');
} finally {
  await context.close();
  writeFileSync(join(out, 'report.json'), JSON.stringify({ checks, writes }, null, 2));
}
console.log(JSON.stringify({ checks }));
