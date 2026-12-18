// Safari 版：在 dist/ 的基础上生成 dist-safari/ 和 margin-safari.zip。
// 保留 service_worker 与 MAIN world 脚本（Safari 18+），移除 Chromium 专属字段：
// · minimum_chrome_version（xcrun safari-web-extension-packager 会报警告）
// · manifest.sandbox / content_security_policy.sandbox 及场景壁纸沙箱文件（Scene 壁纸在 Safari 退回静态封面）
import { cp, rm, readFile, writeFile } from 'node:fs/promises';
import { execSync } from 'node:child_process';

await rm('dist-safari', { recursive: true, force: true });
await cp('dist', 'dist-safari', { recursive: true });
const m = JSON.parse(await readFile('dist-safari/manifest.json', 'utf8'));
delete m.minimum_chrome_version;
delete m.sandbox;
const sceneRendererFiles = ['wallpaper-sandbox.html', 'wallpaperSandbox.js', 'wallpaper-visualizer.html', 'wallpaperVisualizer.js', 'wallpaper-visualizer-author.js'];
for (const group of m.web_accessible_resources ?? []) {
  group.resources = group.resources.filter(file => !sceneRendererFiles.includes(file));
}
if (Array.isArray(m.web_accessible_resources)) {
  m.web_accessible_resources = m.web_accessible_resources.filter(group => group.resources?.length);
}
for (const file of sceneRendererFiles) await rm('dist-safari/' + file, { force: true });
if (m.content_security_policy && typeof m.content_security_policy === 'object') {
  delete m.content_security_policy.sandbox;
  if (!Object.keys(m.content_security_policy).length) delete m.content_security_policy;
}
await writeFile('dist-safari/manifest.json', JSON.stringify(m, null, 2) + '\n');
execSync('rm -f ../margin-safari.zip && zip -qrX ../margin-safari.zip .', { cwd: 'dist-safari', stdio: 'inherit' });
console.log('built → dist-safari/ + margin-safari.zip');
