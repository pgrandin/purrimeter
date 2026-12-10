// WebKit touch smoke test: an iPad-sized first wave on the ordinary 150-fish budget.
// Usage: node tools/webkit-smoke.mjs http://localhost:8000/
import { webkit, devices } from 'playwright-webkit';
import { mkdirSync, writeFileSync } from 'node:fs';

const url = process.argv[2] || 'http://localhost:8000/';
mkdirSync('shots', { recursive: true });
const errors = [], fails = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };

const browser = await webkit.launch();
const context = await browser.newContext({ ...devices['iPad Pro 11 landscape'] });
const page = await context.newPage();
page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
page.on('console', m => { console.log(`[page:${m.type()}] ${m.text()}`); if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
page.on('requestfailed', r => errors.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`));
page.on('response', r => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });

await page.goto(url + '#test', { waitUntil: 'load' });
await page.waitForFunction(() => window.__p?.ready, { timeout: 60000 });

const ev = (fn, arg) => page.evaluate(fn, arg);
const step = sec => ev(s => __p.step(s), sec);
const state = () => ev(() => {
  const G = __p.G;
  return { phase: G.phase, wave: G.wave, gold: Math.floor(G.gold), treats: G.treats, critters: G.critters.length,
    towers: G.towers.filter(Boolean).length, paused: G.paused, ...G.stats };
});
const waveSnapshot = () => ev(() => ({
  t: __p.G.t, gold: __p.G.gold, treats: __p.G.treats, defeated: __p.G.stats.defeated,
  critters: __p.G.critters.map(c => [c.kind, +c.d.toFixed(3)]),
}));
const shot = async name => {
  await ev(() => { __p.resize(); __p.draw(); });
  await page.screenshot({ path: `shots/${name}.png` });
  console.log('shot', name, JSON.stringify(await state()));
};
const setHidden = hidden => ev(h => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
  document.dispatchEvent(new Event('visibilitychange'));
}, hidden);

// 1. The picture guide leads into a fresh game with only the starting fish.
await shot('webkit-01-title');
await page.locator('#play').tap();
check(await ev(() => !document.getElementById('overlay').hidden && !!document.querySelector('#overlay .howto')),
  'the first Play shows How to play in WebKit');
check(await ev(() => document.querySelectorAll('#overlay .howto .step').length === 4), 'the picture guide has four steps');
await shot('webkit-02-guide');
await page.locator('#play').tap();
check(await ev(() => __p.G.phase === 'build' && __p.G.gold === 150 && document.getElementById('overlay').hidden),
  'Play starts a fresh game with the ordinary 150 fish');

// 2. Real touch input opens a cushion and buys the first Yarn Tabby.
const pad = await ev(() => __p.pad(4));
await page.touchscreen.tap(pad.x, pad.y);
check(await ev(() => !document.getElementById('menu').hidden), 'tapping a cushion opens the build menu');
const cost = await ev(() => +document.querySelector('#menu button').dataset.cost);
check(cost === 50, `the first cat costs 50 fish (${cost})`);
await shot('webkit-03-build-menu');
await page.locator('#menu button').first().tap();
check(await ev(() => __p.G.towers[4]?.kind === 'yarn' && __p.G.gold === 100),
  'tapping the cat buys a Yarn Tabby for 50 fish');
await step(0);
check(await ev(() => document.getElementById('gold').textContent === '100'), 'the fish counter shows the purchase');

// 3. Call wave one and let it run in real time with no added fish.
await step(0);
check(await ev(() => !document.getElementById('go').hidden), 'the wave button is visible');
await page.locator('#go').tap();
check(await ev(() => __p.G.phase === 'wave' && __p.G.wave === 1), 'tapping go starts wave 1');
for (let i = 0; i < 6; i++) await step(1);
await shot('webkit-04-wave');
await ev(() => __p.run());
await page.waitForFunction(() => __p.G.t > 6.5, null, { timeout: 10000 });

// 4. Background the game tab: the visibility handler pauses the wave and shows Play.
let nativeBackground = false;
const other = await context.newPage();
await other.goto('about:blank');
try {
  await other.bringToFront();
  await page.waitForFunction(() => document.hidden, null, { timeout: 3000 });
  nativeBackground = true;
} catch {}
check(nativeBackground, 'WebKit reports the game tab as backgrounded');
if (!nativeBackground) await setHidden(true);
await page.waitForFunction(() => __p.G.paused, null, { timeout: 3000 });
check(await ev(() => !document.getElementById('overlay').hidden && document.getElementById('dialog-title').textContent === 'Cat nap'),
  'backgrounding shows the visible Play control');
const frozen = await waveSnapshot();
await new Promise(r => setTimeout(r, 1200));
check(JSON.stringify(await waveSnapshot()) === JSON.stringify(frozen), 'wave progress stays paused while backgrounded');
await shot('webkit-05-background-paused');

if (nativeBackground) {
  await page.bringToFront();
  await page.waitForFunction(() => !document.hidden, null, { timeout: 3000 });
} else await setHidden(false);
check(await ev(() => __p.G.paused && !document.getElementById('overlay').hidden), 'returning to the game leaves it paused');
await other.close();
await page.locator('#play').tap();
check(await ev(() => !__p.G.paused && document.getElementById('overlay').hidden), 'the visible Play control resumes the wave');

// 5. Ordinary play finishes wave one and returns to the build phase.
await page.waitForFunction(() => __p.G.phase === 'build' && __p.G.wave === 1, null, { timeout: 120000, polling: 250 });
await step(0);
const s1 = await state();
check(s1.phase === 'build' && s1.wave === 1 && s1.waves === 1, 'wave 1 completes and returns to the build phase');
check(s1.defeated > 0, `the starting cat defeated critters (${s1.defeated})`);
check(s1.gold > 100, `ordinary earnings raised the fish total (${s1.gold})`);
check(await ev(() => !document.getElementById('go').hidden), 'the next-wave control is visible again');
await shot('webkit-06-build');

const final = await state();
writeFileSync('shots/webkit-state.json', JSON.stringify({ final, errors, fails }, null, 2));
check(errors.length === 0, `no page errors${errors.length ? ':\n  ' + errors.join('\n  ') : ''}`);
await browser.close();
if (fails.length) { console.error(`\n${fails.length} check(s) failed`); process.exit(1); }
console.log('\nall WebKit checks passed');
