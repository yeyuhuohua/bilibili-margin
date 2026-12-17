import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { installMocks } from './mocks.mjs';

const out = resolve(process.env.SMOKE_OUT || 'artifacts/new-features'); mkdirSync(out, { recursive: true });
const ext = resolve(process.env.SMOKE_EXT || 'dist');
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'margin-new-features-')), {
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chromium' }),
  headless: true, acceptDownloads: true, viewport: { width: 1440, height: 1000 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const results = [], errors = [];
const check = async (name, run) => {
  try { await run(); results.push({ name, ok: true }); console.log('PASS', name); }
  catch (error) { results.push({ name, ok: false, error: error.message }); console.error('FAIL', name, error.message); }
};
const stored = worker => worker.evaluate(async () => (await chrome.storage.local.get('margin:settings'))['margin:settings']);

function manifestFromZip(path) {
  const bytes = readFileSync(path);
  for (let offset = 0; offset + 30 <= bytes.length;) {
    assert.equal(bytes.readUInt32LE(offset), 0x04034b50);
    const method = bytes.readUInt16LE(offset + 8), size = bytes.readUInt32LE(offset + 18);
    const nameLength = bytes.readUInt16LE(offset + 26), extraLength = bytes.readUInt16LE(offset + 28);
    const name = bytes.subarray(offset + 30, offset + 30 + nameLength).toString();
    const start = offset + 30 + nameLength + extraLength;
    assert.equal(method, 0);
    if (name === 'manifest.json') return JSON.parse(bytes.subarray(start, start + size).toString());
    offset = start + size;
  }
  throw new Error('manifest missing');
}

try {
  await installMocks(context,url=>{
    if(new URL(url).pathname==='/x/web-interface/view') return {code:0,data:{pages:[{part:'上集',cid:1},{part:'下集',cid:2}]}};
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ 'margin:settings': {
    intro: false, basicMode: false, glass: 'liquid', hoverPreview: true, watchHdLayout: true, reduceMotion: false, uiEffects: true,
    bg: { mode: 'fixed', shader: 'silk', intensity: .6 }, weather: false,
  } }));
  const page = await context.newPage(); page.setDefaultTimeout(12_000); page.on('pageerror', error => errors.push(error.message));
  await page.goto('https://www.bilibili.com/');
  await page.locator('#margin-root .top [aria-label="设置"]').click();
  const settings = page.getByRole('dialog', { name: '设置', exact: true });
  await check('基础模式保留并恢复原外观', async () => {
    const toggle = settings.getByRole('switch', { name: '基础模式', exact: true });
    await toggle.click();
    await page.waitForFunction(() => document.querySelector('#margin-root')?.shadowRoot?.querySelector('.app')?.dataset.glass === 'flat');
    assert.equal((await stored(worker)).basicMode, true);
    assert.equal((await stored(worker)).glass, 'liquid');
    assert.equal(await page.locator('#margin-root .app').getAttribute('data-bg'), 'off');
    await toggle.click();
    await page.waitForFunction(() => document.querySelector('#margin-root')?.shadowRoot?.querySelector('.app')?.dataset.glass === 'liquid');
    assert.equal((await stored(worker)).basicMode, false);
  });
  await check('快捷键录入与重复冲突拦截', async () => {
    await settings.getByRole('tab', { name: '搜索与顶栏', exact: true }).click();
    await settings.getByText('自定义快捷键', { exact: true }).click();
    const down = settings.locator('.row').filter({ hasText: '倍速降低 0.1×' }).getByRole('button');
    await down.click(); await page.keyboard.press('A');
    await settings.getByText(/已保存：倍速降低 0\.1× = A/).waitFor();
    let value = await stored(worker);
    assert.equal(value.shortcuts.speedDown, 'A');
    const up = settings.locator('.row').filter({ hasText: '倍速提高 0.1×' }).getByRole('button');
    await up.click(); await page.keyboard.press('A');
    await settings.getByText(/已与「倍速降低 0\.1×」重复/).waitFor();
    value = await stored(worker);
    assert.equal(value.shortcuts.speedUp, 'C');
    await page.keyboard.press('Escape');
  });
  await check('批量导入使用应用内多行输入，支持取消和重新提交', async () => {
    await settings.getByRole('tab', { name: '内容过滤', exact: true }).click();
    const bulk = settings.getByRole('button', { name: '批量导入', exact: true }).first();
    const prompt = page.getByRole('dialog', { name: /批量导入/ });
    await bulk.click();
    const field = prompt.getByRole('textbox');
    await field.fill('取消的内容');
    await page.keyboard.press('Escape');
    await prompt.waitFor({ state: 'detached' });
    await bulk.click();
    assert.equal(await field.inputValue(), '');
    await field.fill('测试词一\n测试词二');
    await prompt.getByRole('button', { name: '导入', exact: true }).click();
    await page.getByText(/已新增 2 条/).first().waitFor();
  });
  let backup;
  await check('打开备份中心并导出真实 JSON', async () => {
    await settings.getByRole('tab', { name: '隐私与数据', exact: true }).click();
    const opened = context.waitForEvent('page');
    await settings.getByRole('button', { name: '完整备份与恢复', exact: true }).click();
    backup = await opened; backup.setDefaultTimeout(12_000);
    await backup.waitForLoadState('domcontentloaded');
    assert(await backup.locator('#profile').evaluate(el =>
      getComputedStyle(el).appearance === (CSS.supports('appearance', 'base-select') ? 'base-select' : 'none')));
    assert.equal(await backup.locator('#exportActivity').evaluate(el => getComputedStyle(el).appearance), 'none');
    const downloaded = backup.waitForEvent('download');
    await backup.getByRole('button', { name: '生成备份', exact: true }).click();
    await backup.waitForFunction(() => /已生成|导出失败/.test(document.getElementById('status').textContent));
    const state = await backup.locator('#status').textContent();
    if (state.includes('导出失败')) throw new Error(state);
    const file = await downloaded, path = await file.path();
    const body = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(body.app, 'margin'); assert.equal(body.format, 2); assert.equal(body.settings.shortcuts.speedDown, 'A');
    assert.match(file.suggestedFilename(), /^margin-backup-.*\.json$/);
    await check('恢复预览、执行和回滚', async () => {
      await worker.evaluate(() => chrome.storage.local.set({ 'margin:settings': { theme: 'dark', basicMode: false } }));
      await backup.locator('#importFile').setInputFiles(path);
      await backup.locator('#preview').waitFor({ state: 'visible' });
      assert.match(await backup.locator('#preview').textContent(), /设置：/);
      await backup.getByRole('button', { name: '执行恢复', exact: true }).click();
      await backup.getByText(/恢复完成/).waitFor();
      assert.equal((await stored(worker)).theme, 'auto');
      await backup.getByRole('button', { name: '回滚上次恢复', exact: true }).click();
      await backup.getByText(/已回滚设置/).waitFor();
      assert.equal((await stored(worker)).theme, 'dark');
    });
    await check('回滚还原原歌单及未建立的资料库', async () => {
      const key = 'margin:listening-library';
      const library = name => ({v:1,queue:[],recent:[],resume:{},playlists:[{id:'a',name,createdAt:1,items:[]}]});
      const read = () => worker.evaluate(async key=>(await chrome.storage.local.get(key))[key],key);
      for (const before of [library('恢复前'),undefined]) {
        await worker.evaluate(({key,before})=>before ? chrome.storage.local.set({[key]:before}):chrome.storage.local.remove(key),{key,before});
        const listening = library('恢复后');
        await backup.locator('#importFile').setInputFiles({name:'library.json',mimeType:'application/json',
          buffer:Buffer.from(JSON.stringify({app:'margin',format:2,listening}))});
        await backup.locator('#preview').waitFor({state:'visible'});
        await backup.locator('#applyBtn').click();
        await backup.locator('#status').filter({hasText:/恢复完成/}).waitFor();
        assert.deepEqual(await read(),listening);
        await backup.locator('#rollbackBtn').click();
        await backup.locator('#status').filter({hasText:/已回滚/}).waitFor();
        assert.deepEqual(await read(),before);
      }
    });
    await check('ZIP 媒体导出与新增恢复', async () => {
      await backup.evaluate(async () => {
        const db = await new Promise((resolve, reject) => {
          const request = indexedDB.open('margin-wallpapers', 2);
          request.onupgradeneeded = () => {
            if (!request.result.objectStoreNames.contains('meta')) request.result.createObjectStore('meta', { keyPath: 'id' });
            if (!request.result.objectStoreNames.contains('media')) request.result.createObjectStore('media', { keyPath: 'id' });
          };
          request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
        });
        const tx = db.transaction(['meta', 'media'], 'readwrite');
        tx.objectStore('meta').put({ id: 'backup-test', title: '备份测试', kind: 'image', source: 'upload', mime: 'image/webp', size: 4, inRotation: true, addedAt: 1 });
        tx.objectStore('media').put({ id: 'backup-test', blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/webp' }) });
        await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = reject; });
      });
      await backup.locator('#exportWallpapers').check(); await backup.locator('#exportMedia').check();
      const downloaded = backup.waitForEvent('download'); await backup.getByRole('button', { name: '生成备份', exact: true }).click();
      const file = await downloaded, path = await file.path();
      assert.match(file.suggestedFilename(), /\.zip$/);
      const manifest = manifestFromZip(path);
      assert.equal(manifest.media[0].field, 'blob'); assert.equal(manifest.wallpapers[0].id, 'backup-test');
      await backup.evaluate(async () => {
        const db = await new Promise(resolve => { const request = indexedDB.open('margin-wallpapers', 2); request.onsuccess = () => resolve(request.result); });
        const tx = db.transaction(['meta', 'media'], 'readwrite'); tx.objectStore('meta').delete('backup-test'); tx.objectStore('media').delete('backup-test');
        await new Promise(resolve => { tx.oncomplete = resolve; });
      });
      await backup.locator('#importFile').setInputFiles({ name: file.suggestedFilename(), mimeType: 'application/zip', buffer: readFileSync(path) });
      await backup.waitForFunction(() => !document.getElementById('preview').hidden || document.getElementById('status').textContent.startsWith('无法预览'));
      if (await backup.locator('#preview').isHidden()) throw new Error(await backup.locator('#status').textContent());
      await backup.getByText(/壁纸：新增 1 项/).waitFor();
      await backup.getByRole('button', { name: '执行恢复', exact: true }).click();
      await backup.getByText(/新增 1 项壁纸/).waitFor();
      const size = await backup.evaluate(async () => {
        const db = await new Promise(resolve => { const request = indexedDB.open('margin-wallpapers', 2); request.onsuccess = () => resolve(request.result); });
        return await new Promise(resolve => { const request = db.transaction('media').objectStore('media').get('backup-test'); request.onsuccess = () => resolve(request.result.blob.size); });
      });
      assert.equal(size, 4);
    });
  });
  await check('WebDAV 手动上传、预览、合并和回滚书签', async () => {
    const dav = await context.newPage();
    try {
      await dav.goto(backup.url());
      await dav.evaluate(() => {
        chrome.permissions.contains = async () => false;
        chrome.permissions.request = async access => access.origins.join() === 'https://dav.example.org/*';
        chrome.permissions.remove = async () => true;
        window.fetch = async (url, options) => {
          if (String(url) !== 'https://dav.example.org/test.json' || options.credentials !== 'omit' || options.redirect !== 'error') throw new Error('invalid DAV request');
          if (options.method === 'PUT') {
            if (!window.uploaded && options.headers.get('if-none-match')!=='*') throw new Error('missing precondition');
            if (window.uploaded && options.headers.get('if-match')!=='"v1"') throw new Error('missing etag');
            if (window.conflict) return new Response(null,{status:412});
            window.uploaded=options.body; return new Response(null,{status:201,headers:{etag:'"v1"'}});
          }
          return new Response(window.uploaded,{headers:{etag:'"v1"'}});
        };
      });
      const marks = [{ video: 'BV1xx411c7mD', page: 2, title: '视频', note: '备注', second: 12, updated: 123 }];
      const key = 'margin:video-bookmarks';
      await worker.evaluate(({ key, marks }) => chrome.storage.local.set({ [key]: marks }), { key, marks });
      await dav.locator('summary').click();
      await dav.locator('#davUrl').fill('https://dav.example.org/test.json');
      await dav.locator('#davUser').fill('test');
      await dav.locator('#davPass').fill('dummy-password');
      dav.once('dialog', d => d.accept());
      await dav.locator('#davPut').click();
      await dav.getByText('已上传到 WebDAV。').waitFor({ timeout: 4000 });
      const remote = await dav.evaluate(() => window.uploaded);
      assert(!remote.includes('dummy-password'));
      assert.deepEqual(JSON.parse(remote).bookmarks, marks);
      const readMarks = () => worker.evaluate(async k => (await chrome.storage.local.get(k))[k], key);
      await worker.evaluate(k => chrome.storage.local.set({ [k]: [] }), key);
      await dav.locator('#davGet').click();
      await dav.locator('#preview').waitFor({ timeout: 4000 });
      assert.deepEqual(await readMarks(), []);
      await dav.locator('#applyBtn').click();
      await dav.getByText(/恢复完成/).waitFor({ timeout: 4000 });
      assert.deepEqual(await readMarks(), marks);
      await dav.locator('#rollbackBtn').click();
      await dav.locator('#status').filter({ hasText: /已回滚.*书签/ }).waitFor({ timeout: 4000 });
      assert.deepEqual(await readMarks(), []);
      await dav.locator('#davSecret').fill('sample-test-only');
      dav.once('dialog', d=>d.accept());
      await dav.locator('#davPut').click();
      await dav.locator('#status').filter({hasText:'已上传'}).waitFor();
      const ciphertext = await dav.evaluate(()=>window.uploaded);
      assert.equal(JSON.parse(ciphertext).encrypted,'margin-v1');
      assert(!ciphertext.includes('sample-test-only'));
      await dav.locator('#davSecret').fill('');
      await dav.locator('#davPut').click();
      await dav.locator('#status').filter({hasText:'覆盖为明文'}).waitFor();
      await dav.locator('#davSecret').fill('sample-test-only');
      await dav.locator('#davGet').click();
      await dav.locator('#preview').waitFor({state:'visible'});
      await dav.evaluate(()=>{ window.conflict=true; });
      dav.once('dialog', d=>d.accept());
      await dav.locator('#davPut').click();
      await dav.locator('#status').filter({hasText:'已更改'}).waitFor();
      assert.equal(await dav.evaluate(()=>window.uploaded),ciphertext);
    } finally { await dav.close(); }
  });
  await check('视频页在正文创建前启动，设置控件正常显示', async () => {
    const watch = await context.newPage();
    watch.setDefaultTimeout(6000);
    const url = 'https://www.bilibili.com/video/BV1xx411c7mD/';
    let resume;
    const gate = new Promise(resolve => { resume = resolve; });
    try {
      // 同步脚本暂停 HTML 解析，让扩展先在 document.body 为空时挂载。
      await watch.route(url, route => route.fulfill({
        contentType: 'text/html', body: '<!doctype html><head><script src="/wait-for-watch.js"></script></head><body></body>',
      }));
      await watch.route('**/wait-for-watch.js', async route => {
        await gate;
        await route.fulfill({ contentType: 'text/javascript', body: '' });
      });
      await watch.goto(url, { waitUntil: 'commit' });
      const host = watch.locator('#margin-watch-top');
      await host.locator('.app .uc-card').waitFor({ state: 'attached' });
      assert(await watch.evaluate(() => document.body === null));
      resume();
      await watch.waitForLoadState('domcontentloaded');
      assert.equal(await watch.locator('#margin-recovery').count(), 0);
      await host.locator('[aria-label="设置"]:visible').first().click();
      const dialog = host.locator('.sheet.stg');
      await dialog.locator('.stg-nav button').filter({ hasText: '首页' }).click();
      const watched = dialog.getByLabel('看过的视频', { exact: true });
      await watched.waitFor();
      const sizes = await dialog.locator('select:visible').evaluateAll(els => els.map(el => [el.offsetWidth, el.offsetHeight]));
      assert(sizes.length >= 5 && sizes.every(([w, h]) => w === sizes[0][0] && h >= 32));
      await dialog.locator('.stg-nav button').filter({ hasText: '搜索与顶栏' }).click();
      const words = dialog.getByLabel('通知屏蔽词', { exact: true });
      await words.focus();
      assert(await words.evaluate(el => el.offsetHeight >= 32 && el.clientWidth > 200));
    } finally { resume(); await watch.close(); }
  });
  await check('合集筛选、定位、向上展开不被弹幕列表遮挡和切组重置', async () => {
    const watch = await context.newPage();
    watch.setDefaultTimeout(6000);
    try {
      await watch.goto('https://www.bilibili.com/video/BV1xx411c7mD/');
      await watch.locator('#margin-watch-top .app').waitFor({ state: 'attached' });
      await watch.evaluate(() => {
        const rail = document.createElement('div');
        rail.className = 'right-container';
        rail.style.cssText = 'position:fixed;top:140px;left:16px;width:350px;z-index:1000';
        rail.innerHTML = '<div id="danmukuBox" style="position:absolute;top:-100px;width:100%;z-index:100">' +
          '<div class="bui-collapse-wrap" style="height:46px">弹幕列表</div></div>';
        const pod = document.createElement('div');
        pod.className = 'video-pod';
        pod.style.isolation = 'isolate';
        const groups = Array.from({ length: 10 }, (_, i) =>
          '<div class="slide-item ' + (i ? '' : 'active') + '">分组' + i + '</div>').join('');
        pod.innerHTML = '<div class="video-pod__slide"><div class="pod-slide">' +
          '<div class="slide-viewport"><div class="slide-inner" style="display:flex">' + groups + '</div></div>' +
          '<div class="show-more"><button class="show-more-btn"></button></div>' +
          '<div class="pod-slide-more-panel" hidden><div class="pod-slide-more-dropdown">' + groups + '</div></div></div></div>' +
          '<div class="video-pod__body" style="height:220px;overflow:auto"><div class="video-pod__list section"></div></div>';
        const list = pod.querySelector('.video-pod__list');
        for (let i = 1; i <= 80; i++) list.insertAdjacentHTML('beforeend',
          '<div class="pod-item ' + (i === 60 ? 'active' : '') + '" style="height:50px"><span class="title-txt">第' + i + '集</span></div>');
        const panel = pod.querySelector('.pod-slide-more-panel');
        pod.querySelector('.show-more-btn').onclick = () => { panel.hidden = !panel.hidden; };
        panel.querySelectorAll('.slide-item').forEach((item, i) => item.onclick = () => {
          pod.querySelectorAll('.slide-inner .slide-item').forEach((tab, j) => tab.classList.toggle('active', i === j));
          panel.hidden = true;
        });
        rail.append(pod);
        document.body.prepend(rail);
      });
      const pod = watch.locator('.video-pod').first();
      const input = pod.getByLabel('搜索本组视频');
      await input.fill('第12集');
      assert.equal(await pod.locator('.pod-item:visible').count(), 1);
      await pod.getByLabel('定位当前播放').click();
      assert.equal(await input.inputValue(), '');
      await watch.waitForFunction(() => document.querySelector('.video-pod__body').scrollTop > 2600);
      await input.fill('无匹配项');
      await pod.evaluate(el => { el.parentElement.style.top = '78vh'; });
      await pod.getByLabel('全部分组').click();
      const menu = pod.locator('.pod-slide[data-margin-up] .pod-slide-more-panel');
      await menu.waitFor();
      assert((await menu.boundingBox()).y < (await pod.getByLabel('全部分组').boundingBox()).y);
      const danmaku = watch.locator('#danmukuBox .bui-collapse-wrap');
      const hit = () => danmaku.evaluate(el => {
        const r = el.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.textContent;
      });
      const group = await hit();
      assert.match(group, /^分组\d+$/);
      await menu.getByText(group, { exact: true }).click();
      await pod.locator('[data-margin-up]').waitFor({ state: 'detached' });
      assert.equal(await hit(), '弹幕列表');
      await pod.locator('.pod-item').first().waitFor();
      assert.equal(await input.inputValue(), '');
      assert.equal(await pod.locator('.pod-item:visible').count(), 80);
    } finally { await watch.close(); }
  });
  await check('播放工具、分集、字幕、书签时间线和导出', async () => {
    const watch=await context.newPage();
    watch.setDefaultTimeout(6000);
    try {
      await watch.goto('https://www.bilibili.com/video/BV1xx411c7mD/');
      await watch.locator('#margin-watch-top .app').waitFor({state:'attached'});
      await watch.evaluate(async()=>{
        const wrap=document.createElement('div');
        wrap.className='bpx-player-video-wrap';
        const video=document.createElement('video');
        // Real in-memory PCM media, visible in both the page and extension worlds.
        const size=8000*90;
        const wav=new Uint8Array(44+size).fill(128), header=new DataView(wav.buffer);
        const write=(i,text)=>wav.set(new TextEncoder().encode(text),i);
        write(0,'RIFF');header.setUint32(4,size+36,true);write(8,'WAVEfmt ');
        header.setUint32(16,16,true);header.setUint16(20,1,true);header.setUint16(22,1,true);
        header.setUint32(24,8000,true);header.setUint32(28,8000,true);
        header.setUint16(32,1,true);header.setUint16(34,8,true);write(36,'data');header.setUint32(40,size,true);
        video.src=URL.createObjectURL(new Blob([wav],{type:'audio/wav'}));
        await new Promise((resolve,reject)=>{video.onloadedmetadata=resolve;video.onerror=()=>reject(new Error('test media'));});
        video.currentTime=30;
        wrap.append(video);document.body.prepend(wrap);
        const track=video.addTextTrack('captions','中文');
        track.mode='hidden';track.addCue(new VTTCue(77,81,'回归字幕测试'));
      });
      await watch.keyboard.press('Alt+b');
      const panel=watch.locator('dialog.lib-dialog[open]');
      await panel.getByLabel('书签备注').fill('第一段 #笔记');
      await panel.getByRole('button',{name:/保存 .*:30/}).click();
      await panel.locator('.mark-track button').waitFor();
      const download=watch.waitForEvent('download');
      await panel.getByText('Markdown',{exact:true}).click();
      assert.match((await download).suggestedFilename(),/\.md$/);
      await panel.getByText('分集',{exact:true}).click();
      await panel.getByLabel('P1 已看').check();
      assert.match(await panel.getByText('下一未看 · P2').getAttribute('href'),/p=2/);
      await panel.getByText('字幕与播放工具').click();
      await panel.getByText('读取字幕').click();
      await panel.getByText('回归字幕测试').waitFor();
      for(const width of [1280,390]){
        await watch.setViewportSize({width,height:850});
        await panel.screenshot({path:join(out,'bookmarks-'+width+'.png')});
        assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth));
      }
      await panel.getByRole('button',{name:/1:17/}).click();
      assert.equal(await watch.locator('.bpx-player-video-wrap video').first().evaluate(el=>el.currentTime),77);
    } finally {await watch.close();}
  });
  await check('模块失败后进入基础模式恢复', async () => {
    const recovery = await context.newPage(); recovery.setDefaultTimeout(15_000);
    await recovery.goto('https://www.bilibili.com/');
    await recovery.evaluate(() => localStorage.setItem('margin:test-throw', 'home'));
    await recovery.reload();
    await recovery.locator('#margin-recovery').waitFor();
    await recovery.evaluate(() => localStorage.removeItem('margin:test-throw'));
    await recovery.getByRole('button', { name: '使用基础模式', exact: true }).click();
    await recovery.locator('#margin-root').waitFor();
    assert.equal((await stored(worker)).basicMode, true);
    await recovery.close();
  });
  await check('足迹统计在真实首页展示周月与细分记录', async () => {
    const days = {};
    for (let offset = 0; offset < 3; offset++) {
      const date = new Date(); date.setDate(date.getDate() - offset);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      days[key] = { s: 3600, hours: [0, 0, 3600], topics: { 'UP:测试作者': 3600, '分区:科技': 3600 } };
    }
    await worker.evaluate(days => chrome.storage.local.set({ 'margin:activity': days, 'margin:activity-migrated-v2': true }), days);
    const stats = await context.newPage();
    await stats.addInitScript(() => localStorage.setItem('margin:fp-view', 'year'));
    await stats.goto('https://www.bilibili.com/');
    const card = stats.locator('.fp-card');
    const toggle = card.getByRole('button', { name: '统计', exact: true });
    const insights = card.getByRole('region', { name: '足迹统计' });
    await toggle.click();
    await insights.getByText('UP:测试作者', { exact: true }).waitFor();
    for (const label of ['本周', '上周', '本月', '上月']) await insights.getByText(label, { exact: true }).waitFor();
    assert.match(await insights.textContent(), /02:00–03:00/);
    await insights.getByRole('button', { name: '观看报告' }).click();
    const report = stats.getByRole('dialog', { name: '观看报告' });
    await report.locator('canvas').waitFor();
    assert(await report.locator('canvas').evaluate(el => new Set(el.getContext('2d').getImageData(0,0,el.width,el.height).data).size > 12));
    const png = stats.waitForEvent('download');
    await report.getByRole('button', { name: '导出图片' }).click();
    assert.match((await png).suggestedFilename(), /\.png$/);
    await stats.keyboard.press('Escape');
    await card.locator('.fp-cells .today').click();
    await stats.getByRole('dialog', { name: /观看历史/ }).waitFor();
    await stats.keyboard.press('Escape');
    for (const width of [1440, 1280, 800, 390]) {
      await stats.setViewportSize({ width, height: 1000 });
      const lines = await toggle.locator('span').evaluate(label => {
        const range = document.createRange();
        range.selectNodeContents(label);
        return range.getClientRects().length;
      });
      assert.equal(lines, 1, `统计 should stay on one line at ${width}px`);
      assert(await insights.evaluate(el => el.scrollWidth <= el.clientWidth), `insights overflow at ${width}px`);
    }
    await card.getByRole('button', { name: '月', exact: true }).click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert(await insights.isVisible());
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert(await insights.isHidden());
    await stats.close();
  });
  assert.deepEqual(errors, []);
} finally {
  writeFileSync(join(out, 'results.json'), JSON.stringify({ results, errors }, null, 2));
  await context.close();
}
if (results.some(result => !result.ok)) process.exitCode = 1;
