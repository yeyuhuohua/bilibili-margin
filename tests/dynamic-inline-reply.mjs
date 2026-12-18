import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { installMocks } from './mocks.mjs';

const ext = resolve(process.env.SMOKE_EXT || 'dist'), out = resolve(process.env.SMOKE_OUT || 'delivery/dynamic-inline-reply');
mkdirSync(out, { recursive: true });
const root = '90071992547409931', child = '90071992547409932';
const mentioned = '90071992547409933';
const desc = { text: '内联回复测试 @动态提及', rich_text_nodes: [
  { text: '内联回复测试 ' }, { type: 'RICH_TEXT_NODE_TYPE_AT', text: '@动态提及', rid: mentioned },
] };
const row = (id, name, text, count = 0) => ({ rpid_str: id, member: { mid: 2, uname: name }, content: { message: text }, rcount: count });
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'margin-inline-reply-')), {
  channel: 'chromium', headless: true, viewport: { width: 1200, height: 1000 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
const results = [], errors = [], posts = [], reactions = [];
let release, reject = false;
try {
  await installMocks(context, raw => {
    const p = new URL(raw).pathname;
    if (p === '/x/web-interface/wbi/search/type') return { code: 0, data: { result: [{ mid: 713, uname: '努力的Lorre' }] } };
    if (p === '/x/emote/user/panel/web') return {code:0,data:{packages:[{id:1,text:'默认',emote:[{text:'[支持]',url:'//i0.hdslb.com/ok.png',flags:{unlocked:0}}]}]}};
    if (p === '/x/relation/followings/search') return {code:0,data:{list:[{mid:710,uname:'测试关注',face:''}]}};
    if (p.endsWith('/feed/all')) return { code: 0, data: { items: [{ id_str: '8101', type: 'DYNAMIC_TYPE_WORD', basic: { comment_type: 17, comment_id_str: '8101' }, modules: { module_author: { mid: 1, name: '动态作者', pub_ts: 1 }, module_dynamic: { desc }, module_stat: { comment: { count: 2 }, like: { count: 0 }, forward: { count: 0 } } } }], has_more: false } };
    if (p === '/x/web-interface/card') {
      const mid = new URL(raw).searchParams.get('mid');
      return { code: 0, data: { card: { mid, name: mid === mentioned ? '动态提及' : '评论提及', sign: '悬停资料' } } };
    }
    if (p === '/x/v2/reply') return { code: 0, data: { replies: [row(root, '主评论作者', '主评论正文', 1), row('90071992547409939', '暂无回复作者', '零回复主评论')], page: { count: 2, size: 8 } } };
    if (p === '/x/v2/reply/reply') {
      const first = new URL(raw).searchParams.get('pn') === '1';
      return { code: 0, data: { replies: first ? [
        { ...row(child, '楼中楼作者', ''), action: 1, like: 2,
          content: { message: '回复 @评论提及 : 楼中楼正文[吃瓜]', members: [{ uname: '评论提及', mid: 712 }],
            emote: { '[吃瓜]': { url: '//i0.hdslb.com/bfs/emote/quote.gif' } } } },
        row('80', '其他人', '为什么没有@努力的Lorre[支持]'),
        { ...row('81', '对话', '回复楼中楼作者'), parent_str: child },
        { ...row('82', '跨页', '跨页子回复'), parent_str: '84' },
        row('83', '无关', '其他话题'),
      ] : [
        row('84', '上文', '跨页父回复'),
        { ...row('85', '独立回复', '回复 @已删除的作者 : 仍保留原文'), parent_str: '99' },
      ], page: { count: 7, size: 5 } } };
    }
  });
  let acceptLike, notifyLike;
  const likeStarted = () => new Promise(resolve => { notifyLike = resolve; });
  await context.route('**/x/v2/reply/action', async route => {
    const form = Object.fromEntries(new URLSearchParams(route.request().postData()));
    reactions.push(form);
    if (form.rpid === root) await new Promise(resolve => { acceptLike = resolve; notifyLike(); });
    await route.fulfill({ json: form.rpid === root ? { code: 0 } : { code: -101, message: '模拟未登录' } });
  });
  const submissions = new EventEmitter();
  await context.route('**/x/v2/reply/add', async route => {
    const form = Object.fromEntries(new URLSearchParams(route.request().postData())); posts.push(form);
    await new Promise(resolve => { release = resolve; submissions.emit('received'); });
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(reject ? { code: -400, message: '模拟发送失败' } : { code: 0, data: { reply: row(`9007199254740994${posts.length}`, '我', form.message) } }) });
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  await worker.evaluate(() => chrome.storage.local.set({ 'margin:settings': { intro: false, weather: false, footprint: false, theme: 'dark', bg: { mode: 'off' } } }));
  const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(5000);
  await page.goto('https://t.bilibili.com/');
  const card = page.locator('.fd-list > .dy:not(.sk)').first();
  const checkMention = async (link, mid) => {
    const href = `https://space.bilibili.com/${mid}`;
    assert.equal(await link.getAttribute('href'), href);
    assert(await link.evaluate(el => getComputedStyle(el).color !== getComputedStyle(el.parentElement).color));
    await link.hover();
    await page.locator('.uc-card:visible').getByText('悬停资料').waitFor();
    assert.equal(await page.locator('.uc-card:visible .uc-name').getAttribute('href'), href);
    assert.equal(await link.evaluate(el => getComputedStyle(el).textDecorationLine), 'underline');
    const before = context.pages().length;
    const [space] = await Promise.all([page.waitForEvent('popup'), link.click()]);
    await space.waitForURL(href, { waitUntil: 'commit' });
    assert.equal(context.pages().length, before + 1, 'mention also opened the dynamic');
    await space.close();
  };
  await checkMention(card.locator('.dy-text a.dy-mention'), mentioned);
  await card.getByRole('button', { name: /^评论 / }).click();
  const main = card.locator('.dy-rlist > .dy-r').filter({ has: page.getByText('主评论正文', { exact: true }) }), input = card.getByRole('textbox', { name: '发表评论' });
  const send = () => Promise.all([
    once(submissions, 'received', { signal: AbortSignal.timeout(5000) }),
    card.locator('.dy-send').click(),
  ]);
  await main.locator('.dy-r-reply').first().click();
  assert.match(await card.locator('.dy-reply-context').textContent(), /主评论作者/);
  await page.screenshot({ path: join(out, 'reply-selected.png') });
  await input.fill('回复主评论'); await send();
  await page.waitForFunction(() => document.getElementById('margin-root').shadowRoot.querySelector('.dy-send')?.getAttribute('aria-busy') === 'true');
  await card.locator('.dy-send').evaluate(button => button.click()); await input.press('Enter');
  await page.waitForTimeout(80); assert.equal(posts.length, 1);
  assert.equal(posts[0].root, root); assert.equal(posts[0].parent, root); assert.equal(posts[0].oid, '8101'); assert.equal(posts[0].type, '17');
  release(); await main.getByText('回复主评论', { exact: true }).waitFor();
  assert.equal(await input.inputValue(), ''); results.push('root reply preserves exact IDs and pending requests cannot submit twice');
  const nested = main.locator('[data-reply-id="' + child + '"]');
  if (!await nested.count()) { await main.locator('.dy-replies-toggle').click(); }
  await checkMention(nested.locator('p a.dy-mention'), 712);
  const unresolved = main.getByText('@努力的Lorre', { exact: true });
  await unresolved.hover();
  await main.locator('a.dy-mention[href$="/713"]').waitFor();
  await checkMention(unresolved, 713);
  const reply = id => main.locator(`[data-reply-id="${id}"]`);
  const left = id => reply(id).locator('.dy-r-face').evaluate(el => el.getBoundingClientRect().left);
  const quote = id => reply(id).locator('.margin-reply-quote .quote');
  const positions = () => main.locator('.dy-sublist > .dy-r').evaluateAll(nodes => nodes.map(el => {
    const rect = el.getBoundingClientRect();
    return [el.dataset.replyId, rect.top, rect.left, rect.height];
  }));
  const setTree = async replyTree => worker.evaluate(async replyTree => {
    const saved = (await chrome.storage.local.get('margin:settings'))['margin:settings'];
    await chrome.storage.local.set({ 'margin:settings': { ...saved, replyTree } });
  }, replyTree);
  assert.equal(await left('82'), await left('83'));
  assert.equal(await reply('82').locator('.dy-context').isVisible(), false);
  assert(await quote('82').isDisabled());
  await main.locator('.dy-replies-more').scrollIntoViewIfNeeded();
  const before = await positions();
  await main.locator('.dy-replies-more').click();
  await main.locator('[data-reply-id="84"]').waitFor();
  const after = await positions();
  assert.deepEqual(after.slice(0, before.length), before);
  assert.deepEqual(after.map(r => r[0]).slice(-7), [child, '80', '81', '82', '83', '84', '85']);
  assert(await quote('85').isDisabled());
  assert.match(await quote('82').textContent(), /@上文：跨页父回复/);
  results.push('loading more keeps previous rows, heights and viewport positions unchanged');
  await quote('82').hover();
  await reply('82').getByRole('tooltip').getByText('跨页父回复').waitFor();
  await page.screenshot({ path: join(out, 'reply-preview.png') });
  const original = await quote('82').boundingBox();
  await quote('82').click();
  await page.getByRole('button', { name: '返回原位置' }).click();
  assert.deepEqual(await quote('82').boundingBox(), original);
  const checkRichQuote = async container => {
    const emoji = container.locator('p img[alt="[吃瓜]"]');
    await emoji.waitFor();
    await emoji.evaluate(img => img.decode());
    assert(await emoji.evaluate(img => img.naturalWidth > 0 && img.getBoundingClientRect().height < 25));
    assert.doesNotMatch(await container.textContent(), /\[吃瓜\]/);
    const mention = container.getByRole('link', { name: '@评论提及' });
    assert.equal(await mention.getAttribute('href'), 'https://space.bilibili.com/712');
    assert(await mention.evaluate(a => getComputedStyle(a).color !== getComputedStyle(a.parentElement).color));
    return mention;
  };
  await quote('81').hover();
  await checkRichQuote(reply('81').getByRole('tooltip'));
  await reply('81').getByRole('button', { name: '查看对话' }).click();
  const dialog = page.getByRole('dialog', { name: '查看对话' });
  assert.deepEqual(await dialog.locator('article b').allTextContents(), ['主评论作者', '楼中楼作者', '对话']);
  const dialogMention = await checkRichQuote(dialog);
  await page.screenshot({ path: join(out, 'conversation.png') });
  const [profile] = await Promise.all([page.waitForEvent('popup'), dialogMention.click()]);
  await profile.waitForURL('https://space.bilibili.com/712', { waitUntil: 'commit' });
  await profile.close();
  results.push('conversation and hover preview show inline emotes and highlighted profile links');
  await dialog.getByRole('button', { name: '关闭' }).click();
  await dialog.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 390, height: 812 });
  await quote('81').scrollIntoViewIfNeeded();
  const fits = await quote('81').evaluate(button => {
    const bar = button.parentElement;
    const thread = bar.querySelector('.thread').getBoundingClientRect();
    return bar.scrollWidth <= bar.clientWidth && thread.right <= innerWidth && button.getBoundingClientRect().right <= thread.left;
  });
  assert(fits, 'quote and conversation button must fit the narrow layout');
  await page.screenshot({ path: join(out, 'narrow-quotes.png') });
  await page.setViewportSize({ width: 1200, height: 1000 });
  results.push('hover, jump, back and conversation use the loaded parent chain');
  await setTree(true);
  await reply('82').locator('.dy-context').waitFor();
  assert.equal(await main.locator('.margin-reply-quote').count(), 0);
  const ids = await main.locator('.dy-sublist > .dy-r').evaluateAll(nodes => nodes.map(n => n.dataset.replyId));
  assert.equal(ids[ids.indexOf(child) + 1], '81');
  assert.equal(ids[ids.indexOf('84') + 1], '82');
  assert(await left('82') > await left('84'));
  assert(await reply('82').locator('.dy-context').isVisible());
  assert.equal(await left('85'), await left('84'));
  assert.equal(await reply('85').locator('.dy-context').isVisible(), false);
  assert.match(await reply('85').textContent(), /@已删除的作者/);
  await setTree(false);
  await quote('82').waitFor();
  assert.deepEqual((await positions()).map(r => r[0]), after.map(r => r[0]));
  assert.equal(await left('82'), await left('84'));
  results.push('switching to tree groups loaded replies, switching back restores page order');
  results.push('feed and nested reply mentions highlight, show the correct user card and open only their space');
  await nested.locator('.dy-r-reply').click(); await input.fill('失败草稿'); reject = true;
  await send(); assert.equal(posts[1].root, root); assert.equal(posts[1].parent, child);
  release(); await card.getByText(/发布失败/).waitFor(); assert.equal(await input.inputValue(), '失败草稿');
  assert.match(await card.locator('.dy-reply-context').textContent(), /楼中楼作者/); results.push('nested reply uses root and parent separately and rejection retains its target and draft');
  await card.getByRole('button', { name: '取消回复', exact: true }).click();
  assert.equal(await input.inputValue(), '失败草稿'); assert(await card.locator('.dy-reply-context').isHidden());
  reject = false; await send();
  assert.equal(posts[2].root, undefined); assert.equal(posts[2].parent, undefined); release();
  await card.locator('.dy-rlist > .dy-r').filter({ has: page.getByText('失败草稿', { exact: true }) }).waitFor(); results.push('cancel keeps the draft and restores a top-level comment');
  const emptyThread = card.locator('.dy-rlist > .dy-r').filter({ has: page.getByText('零回复主评论', { exact: true }) });
  await emptyThread.locator('.dy-r-reply').click(); await input.fill('新增第一条回复'); await send();
  assert.equal(posts[3].root, '90071992547409939');
  await main.locator(':scope > .dy-r-b > .dy-r-meta > .dy-r-reply').click(); await input.fill('发送期间新草稿');
  release(); await emptyThread.getByText('新增第一条回复', { exact: true }).waitFor();
  assert.equal(await input.inputValue(), '发送期间新草稿'); assert.match(await card.locator('.dy-reply-context').textContent(), /主评论作者/);
  assert.equal(await emptyThread.locator('.dy-replies-toggle').getAttribute('aria-expanded'), 'true');
  results.push('a previously empty thread accepts replies and completion preserves a newer target and draft');
  await card.getByRole('button',{name:'取消回复'}).click();
  await input.fill('');
  await card.getByRole('button',{name:'表情',exact:true}).click();
  await card.getByRole('button',{name:'[支持]',exact:true}).click();
  await card.getByRole('button',{name:'@ 提及'}).click();
  await card.getByRole('searchbox',{name:'搜索已关注的 UP 主'}).fill('测试');
  await card.getByRole('button',{name:'测试关注',exact:true}).click();
  const uploaded = [];
  await context.addCookies([{name:'bili_jct',value:'mock',domain:'.bilibili.com',path:'/'}]);
  await context.route('**/draw/upload_bfs', async route => {
    uploaded.push(route.request().postDataBuffer().toString());
    await route.fulfill({json:{code:0,data:{image_url:'https://i0.hdslb.com/test.png',image_width:32,image_height:32}}});
  });
  await input.evaluate(el => {
    const transfer = new DataTransfer(); transfer.items.add(new File(['fixture'],'pasted.png',{type:'image/png'}));
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true}));
  });
  await card.getByRole('button',{name:'移除 pasted.png'}).waitFor();
  assert.equal(uploaded.length,0);
  await send();
  assert.equal(posts.at(-1).message,'[支持]@测试关注');
  assert.deepEqual(JSON.parse(posts.at(-1).at_name_to_mid),{'测试关注':710});
  assert.equal(JSON.parse(posts.at(-1).pictures)[0].img_width,32);
  assert.match(uploaded[0],/new_dyn/);
  release();
  await card.getByRole('button',{name:'移除 pasted.png'}).waitFor({state:'hidden'});
  assert.equal(await card.getByRole('link', { name: '@测试关注' }).getAttribute('href'), 'https://space.bilibili.com/710');
  results.push('comment emoji, mention UID and pasted picture submit together');
  const rootLike = main.locator(':scope > .dy-r-b > .dy-r-meta > .dy-r-like');
  const childLike = nested.locator('.dy-r-like');
  assert.equal(await rootLike.getAttribute('aria-pressed', { timeout: 3000 }), 'false');
  assert.equal(await rootLike.textContent(), '0');
  const firstLike = likeStarted();
  await rootLike.click();
  await firstLike;
  await rootLike.evaluate(button => button.click());
  assert.deepEqual(reactions.map(({ type, oid, rpid, action }) => [type, oid, rpid, action]), [['17', '8101', root, '1']]);
  assert.equal(await rootLike.textContent(), '0');
  acceptLike();
  await rootLike.getByText('1', { exact: true }).waitFor();
  assert.equal(await rootLike.getAttribute('aria-pressed'), 'true');
  const undoLike = likeStarted();
  await rootLike.click();
  await undoLike;
  assert.equal(reactions.at(-1).action, '0');
  acceptLike();
  await rootLike.getByText('0', { exact: true }).waitFor();
  assert.equal(await rootLike.getAttribute('aria-pressed'), 'false');
  assert.equal(await childLike.getAttribute('aria-pressed'), 'true');
  await childLike.click();
  await page.getByRole('status').filter({ hasText: '模拟未登录' }).waitFor();
  assert.equal(reactions.at(-1).rpid, child);
  assert.equal(await childLike.getAttribute('aria-pressed'), 'true');
  assert.equal(await childLike.textContent(), '2');
  results.push('comment likes target the exact IDs, prevent duplicate writes, and retain server state on error');
  for (const theme of ['dark', 'light']) {
    await worker.evaluate(async theme => { const saved = (await chrome.storage.local.get('margin:settings'))['margin:settings']; await chrome.storage.local.set({ 'margin:settings': { ...saved, theme } }); }, theme);
    await page.screenshot({ path: join(out, `${theme}.png`) });
  }
  assert.deepEqual(errors, []);
} finally {
  writeFileSync(join(out, 'report.json'), JSON.stringify({ results, errors, posts, scope: 'Isolated built extension with mocked HTTP; no real comments posted.' }, null, 2));
  await context.close();
}
console.log(`PASS ${results.length} inline reply groups`);
