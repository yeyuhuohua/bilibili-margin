import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import ts from 'typescript';

const source = readFileSync(resolve(process.env.TRIPLE_SOURCE || 'src/content/ui/triple.ts'), 'utf8')
  .replace(/^import .*? from '[^']+';/gm, '')
  .replace('export function startTriple', 'function startTriple');
const code = ts.transpileModule(`
const reducedMotion = () => false;
const onUiMotionChange = () => {};
const setMarkup = (el, markup) => { el.innerHTML = markup; };
${source}
startTriple();
`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const out = resolve(process.env.SMOKE_OUT || 'tests/artifacts/triple-observer');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chromium', headless: true });
const evidence = {};
try {
  const page = await browser.newPage();
  await page.clock.install();
  await page.setContent(`<div class="video-toolbar-left-main">
    <button class="video-like">like</button><button class="video-coin">coin</button><button class="video-fav">fav</button>
  </div>`);
  await page.addScriptTag({ content: code });
  await page.evaluate(() => {
    window.releases = 0;
    document.querySelector('.video-like').addEventListener('pointerup', () => window.releases++);
  });
  const pointer = type => page.locator('.video-like').dispatchEvent(type, {
    bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse',
  });
  await pointer('pointerdown');
  await page.clock.runFor(1650);
  await pointer('pointerup');
  await page.clock.runFor(2800);
  assert.equal(await page.evaluate(() => window.releases), 1);
  await pointer('pointerdown');
  await page.clock.runFor(1650);
  await pointer('pointerup');
  // First watch expires after 5.2 s. The second release is still waiting for native confirmation.
  await page.clock.runFor(1000);
  evidence.beforeConfirmation = await page.evaluate(() => window.releases);
  assert.equal(evidence.beforeConfirmation, 1);
  await page.evaluate(() => {
    document.querySelector('.video-coin').classList.add('on');
    document.querySelector('.video-fav').classList.add('on');
  });
  await page.clock.runFor(16);
  evidence.bursts = await page.locator('.mt-tag').count();
  evidence.releases = await page.evaluate(() => window.releases);
  assert.deepEqual(evidence, { beforeConfirmation: 1, bursts: 1, releases: 2 });
} finally {
  writeFileSync(join(out, 'results.json'), JSON.stringify(evidence, null, 2));
  await browser.close();
}
