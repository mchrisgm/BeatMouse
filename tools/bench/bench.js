// Draws fixed frames of the game (every stage, with notes, a wall, a chain, a bomb, debris and sparks)
// and saves screenshots plus GL draw calls per frame, to compare two builds of Public/.
// Usage: node tools/bench/bench.js <Public dir> <out dir> [stage ids...]
// Then: python3 tools/bench/diff.py <out A> <out B>
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const [root, out, ...only] = process.argv.slice(2);
const TYPES = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.obj': 'text/plain', '.png': 'image/png', '.ogg': 'audio/ogg' };
const API = { '/api/me': [401, null], '/api/songs': [200, []], '/api/likes': [200, []] };

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (API[url]) { res.writeHead(API[url][0], { 'content-type': 'application/json' }); return res.end(JSON.stringify(API[url][1])); }
  if (url == '/sw.js') { res.writeHead(404); return res.end(); }
  const file = path.join(root, url == '/' ? 'index.html' : url);
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

// Same random numbers in both builds, and every GL draw counted.
const INIT = () => {
  let s = 42;
  Math.random = () => { s = (1664525 * s + 1013904223) % 4294967296; return s / 4294967296; };
  window.__draws = 0;
  window.__cpu = 0; // JS time spent inside frame callbacks
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf((t) => { const s = performance.now(); cb(t); window.__cpu += performance.now() - s; });
  for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) {
    for (const f of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const orig = C.prototype[f];
      if (orig) C.prototype[f] = function (...a) { window.__draws++; return orig.apply(this, a); };
    }
  }
};

// Puts the game in a fixed paused frame on stage `id`.
const SCENE = (id) => {
  window.millis = () => 12345;
  window.songTime = () => 2;
  currentStage = STAGES.find((s) => s.id == id);
  levelScheme = { L: hexRgb(currentStage.L), R: hexRgb(currentStage.R), W: hexRgb(currentStage.W) };
  song_audio = { isPlaying: () => false, pause() {}, play() {}, time: () => 2, stop() {} };
  noteSpeed = 2000;
  beats = [];
  for (let i = 0; i < 9; i++) beats.push(new Block(2.06 + i * 0.12, i % 4, (i * 2) % 3, i % 2, i));
  beats.push(new Block(2.2, 1.5, 1, 3, 8));
  beats.push(new Block(2.5, 2.3, 0.5, 0, 8, 0, true));
  beats.sort((a, b) => a.time - b.time);
  obstacles = [new Obstacle(2.4, 0.4, 0, 0, 1, 5)];
  firstActive = 0;
  lightShow = new LightShow([]);
  clearEffects();
  spawnCut(new Block(2.02, 2, 1, 1, 0));
  canvasState = GAME; sp = true; paused = true; intro = false;
};

const frames = (page, n) => page.evaluate((n) => new Promise((r) => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);

(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = `http://localhost:${server.address().port}/`;
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const report = {};
  for (const [name, ctx] of [['phone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }],
    ['desktop', { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 }]]) {
    const page = await (await browser.newContext(ctx)).newPage();
    page.on('pageerror', (e) => console.error(name, 'page error:', e.message));
    await page.addInitScript(INIT);
    await page.goto(base);
    await page.waitForFunction(() => typeof prld != 'undefined' && prld && typeof STAGES != 'undefined', null, { timeout: 60000 });
    await page.evaluate(() => { window.millis = () => 12345; });
    await frames(page, 20);
    await page.screenshot({ path: path.join(out, `${name}-menu.png`) });
    const ids = only.length ? only : await page.evaluate(() => STAGES.map((s) => s.id));
    for (const id of name == 'desktop' && !only.length ? ids.filter((_, i) => i % 6 == 0) : ids) {
      await page.evaluate(SCENE, id);
      await frames(page, 30);
      await page.evaluate(() => { window.__draws = 0; window.__cpu = 0; });
      const t0 = Date.now();
      await frames(page, 10);
      const [draws, cpu] = await page.evaluate(() => [window.__draws / 10, window.__cpu / 10]);
      report[`${name}-${id}`] = { draws, cpuMs: cpu, msPerFrame: (Date.now() - t0) / 10 };
      await page.screenshot({ path: path.join(out, `${name}-${id}.png`) });
    }
  }
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
  await browser.close();
  server.close();
})();
