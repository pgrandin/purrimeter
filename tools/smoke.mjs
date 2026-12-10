// CI smoke test: plays the game in headless Chrome at iPad size, takes screenshots and fails on any error.
// Usage: node tools/smoke.mjs http://localhost:8000/
import puppeteer from 'puppeteer';
import { mkdirSync, writeFileSync } from 'node:fs';

const url = process.argv[2] || 'http://localhost:8000/';
mkdirSync('shots', { recursive: true });
const errors = [], fails = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };

const browser = await puppeteer.launch({
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage();
page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
page.on('console', m => { console.log(`[page:${m.type()}] ${m.text()}`); if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
page.on('requestfailed', r => errors.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`));
page.on('response', r => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });

await page.setViewport({ width: 1180, height: 820, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.goto(url + '#test', { waitUntil: 'load' });
await page.waitForFunction(() => window.__p?.ready, { timeout: 60000 });

const ev = (fn, arg) => page.evaluate(fn, arg);
const step = sec => ev(s => __p.step(s), sec);
const state = () => ev(() => {
  const G = __p.G;
  return { phase: G.phase, wave: G.wave, gold: Math.floor(G.gold), treats: G.treats, critters: G.critters.length,
    kinds: [...new Set(G.critters.map(c => c.kind))], towers: G.towers.filter(Boolean).length, ...G.stats };
});
const shot = async name => {
  await ev(() => { __p.resize(); __p.draw(); });
  await page.screenshot({ path: `shots/${name}.png` });
  console.log('shot', name, JSON.stringify(await state()));
};
const grandma = async n => { for (let i = 0; i < n; i++) await page.tap('#grandma'); };

// 1. Title screen, then Play.
await shot('01-title');
await page.tap('#play');
const howtoUp = () => ev(() => !document.getElementById('overlay').hidden && !!document.querySelector('#overlay .howto'));
check(await howtoUp(), 'the first Play shows How to play');
await shot('01b-howto');
await page.setViewport({ width: 820, height: 1180, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await shot('01c-howto-portrait');
await page.setViewport({ width: 1180, height: 820, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.tap('#play');
check(await ev(() => __p.G.phase === 'build' && document.getElementById('overlay').hidden), 'its Play button starts the game');
check(await ev(() => localStorage.getItem('purr.howto') === '1'), 'How to play is remembered as seen');

// 2. A finger points at a cushion. Tap it (real touch input), the build menu opens, build a Yarn Tabby.
const pad = await ev(() => __p.pad(4));
const fingerAt = () => ev(() => {
  const f = document.getElementById('finger');
  if (f.hidden) return null;
  const r = f.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top };
});
await step(0);
let f = await fingerAt();
check(f && Math.abs(f.x - pad.x) < 30 && Math.abs(f.y - pad.y) < 60, `a finger points at the middle cushion (${JSON.stringify(f)} vs ${JSON.stringify(pad)})`);
await shot('01d-finger');
await page.touchscreen.tap(pad.x, pad.y);
check(await ev(() => !document.getElementById('menu').hidden), 'tapping a cushion opens the build menu');
await step(0);
f = await fingerAt();
const first = await ev(() => { const r = document.querySelector('#menu button').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
check(f && Math.abs(f.x - first.x) < 30 && Math.abs(f.y - first.y) < 40, 'then it moves to the first cat in the menu');
await shot('02-build-menu');
await page.tap('#menu button');
check(await ev(() => __p.G.towers[4]?.kind === 'yarn'), 'the first menu button builds a Yarn Tabby on that cushion');
await step(0);
check(await fingerAt() === null, 'the finger goes away once a cat is placed');

// 3. Upgrade the cat, then reload: the title offers Continue with the same board and balances.
await page.touchscreen.tap(pad.x, pad.y);
await page.tap('#menu button');
await step(0);
const beforeSave = await state();
const saved = await ev(() => JSON.parse(localStorage.getItem('purr.save')));
check(beforeSave.gold === 55 && await ev(() => __p.G.towers[4]?.lvl === 2), 'the cat is upgraded to level 2');
check(saved?.phase === 'build' && saved.wave === 0 && saved.gold === 55 && saved.treats === 20 &&
  saved.nextMax === 20 && saved.towers.some(t => t.i === 4 && t.kind === 'yarn' && t.lvl === 2),
'the checkpoint includes cushion, cat, level, fish, treats and wave');
await shot('02c-saved-game');
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__p?.ready, { timeout: 60000 });
check(await ev(() => !!document.getElementById('continue')), 'reopening offers Continue');
await shot('02d-continue');
await page.tap('#continue');
const resumed = await ev(() => ({
  phase: __p.G.phase,
  wave: __p.G.wave,
  gold: Math.floor(__p.G.gold),
  treats: __p.G.treats,
  kind: __p.G.towers[4]?.kind,
  lvl: __p.G.towers[4]?.lvl,
  nextMax: __p.G.nextMax,
  built: __p.G.stats.built,
  overlay: !document.getElementById('overlay').hidden,
}));
check(resumed.phase === 'build' && resumed.wave === beforeSave.wave && resumed.gold === beforeSave.gold &&
  resumed.treats === beforeSave.treats && resumed.kind === 'yarn' && resumed.lvl === 2 && resumed.nextMax === 20 &&
  resumed.built === 1 && !resumed.overlay,
`Continue restores the board and balances (${JSON.stringify(resumed)})`);

// 4. Grandma Cat spends the rest, then the first wave.
await grandma(3);
await step(0.1);
await page.tap('#go');
check(await ev(() => __p.G.phase === 'wave' && __p.G.wave === 1), 'the go button starts wave 1');
for (let i = 0; i < 14; i++) await step(1);
await shot('03-wave-1');
for (let i = 0; i < 60 && (await ev(() => __p.G.phase)) === 'wave'; i++) await step(1);
const s1 = await state();
check(s1.phase === 'build' && s1.wave === 1, 'wave 1 ends');
const waveEndSave = await ev(() => JSON.parse(localStorage.getItem('purr.save')));
check(waveEndSave?.phase === 'build' && waveEndSave.wave === 1 && waveEndSave.nextMax === 10,
  'ending a wave saves the next build phase');

await ev(() => { __p.G.nextT = 4; __p.game.checkpoint(); });
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__p?.ready, { timeout: 60000 });
await page.tap('#continue');
const countdown = await ev(() => ({ phase: __p.G.phase, nextT: __p.G.nextT, nextMax: __p.G.nextMax }));
check(countdown.phase === 'build' && countdown.nextT === 4 && countdown.nextMax === 10,
  `Continue restores the remaining countdown and its full length (${JSON.stringify(countdown)})`);

await page.tap('#help');
check(await howtoUp() && await ev(() => __p.G.paused), 'the ? button pauses and shows How to play');
await page.tap('#play');
check(await ev(() => !__p.G.paused && __p.G.phase === 'build'), 'and Play goes back to the game');
await step(0);
check(s1.defeated > 0, `critters were defeated (${s1.defeated})`);

// 4. Fast-forward to the boss on wave 5 with plenty of fish for Grandma.
await ev(() => { __p.G.gold += 3000; });
await grandma(25);
for (let i = 0; i < 600; i++) {
  const st = await state();
  if (st.wave >= 5 && st.kinds.includes('boss')) break;
  if (st.phase === 'build') await page.tap('#go');
  if (st.phase === 'lost') await page.tap('#play');
  await step(1);
}
await step(3);
const s5 = await state();
check(s5.wave === 5 && s5.kinds.includes('boss'), 'wave 5 brings the boss');
await shot('04-boss');

// 5. Upgraded tower menu, portrait layout, then losing and retrying.
const built = await ev(() => __p.G.towers.findIndex(t => t && t.lvl === 3));
check(built >= 0, 'Grandma upgraded a cat to level 3');
const bp = await ev(i => __p.pad(i), Math.max(0, built));
await page.touchscreen.tap(bp.x, bp.y);
await shot('05-tower-menu');
await page.keyboard.press('Escape');

await page.setViewport({ width: 820, height: 1180, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await shot('06-portrait');
await page.setViewport({ width: 1180, height: 820, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

await ev(() => {
  const G = __p.G;
  for (const t of G.towers) if (t) t.cd = 1e9; // cats nap so the critters get through
  G.treats = 2;
});
for (let i = 0; i < 120 && (await ev(() => __p.G.phase)) !== 'lost'; i++) {
  if ((await ev(() => __p.G.phase)) === 'build') await page.tap('#go');
  await step(1);
}
check(await ev(() => __p.G.phase === 'lost'), 'running out of treats shows the snack party');
await shot('07-lost');
await page.tap('#play');
check(await ev(() => __p.G.phase === 'build' && __p.G.treats === 20), 'retry refills the treat jar');

// 6. The real requestAnimationFrame loop runs without errors.
await ev(() => { for (const t of __p.G.towers) if (t) t.cd = 0; __p.run(); });
await new Promise(r => setTimeout(r, 4000));
const frames = await ev(() => __p.frames());
check(frames >= 2, `the real-time loop draws frames (${frames} in 4 s)`);
await page.screenshot({ path: 'shots/08-live.png' });

const final = await state();
writeFileSync('shots/state.json', JSON.stringify({ final, errors, fails }, null, 2));

// 7. A mid-wave save keeps purchases but does not pay the same rewards twice.
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__p?.ready, { timeout: 60000 });
await ev(() => {
  __p.game.newGame();
  __p.game.begin();
  __p.game.build(4, 'yarn');
  __p.game.startWave();
  document.getElementById('overlay').hidden = true;
});
for (let i = 0; i < 60 && await ev(() => __p.G.waveEarned) === 0; i++) await step(1);
const midwave = await ev(() => {
  const built = __p.game.build(0, 'yarn');
  const saved = JSON.parse(localStorage.getItem('purr.save'));
  return { built, gold: Math.floor(__p.G.gold), earned: __p.G.waveEarned, saved };
});
check(midwave.built && midwave.saved.phase === 'wave' && midwave.saved.gold === midwave.gold &&
  midwave.saved.debt === midwave.earned && midwave.saved.towers.some(t => t.i === 0 && t.kind === 'yarn'),
'a mid-wave purchase saves the current fish and the rewards already counted');
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__p?.ready, { timeout: 60000 });
await page.tap('#continue');
const replay = await ev(() => ({
  phase: __p.G.phase,
  gold: Math.floor(__p.G.gold),
  debt: __p.G.replayDebt,
  earned: __p.G.waveEarned,
  tower: __p.G.towers[0]?.kind,
}));
check(replay.phase === 'wave' && replay.gold === midwave.saved.gold && replay.debt === midwave.saved.debt &&
  replay.earned === 0 && replay.tower === 'yarn', 'Continue replays the wave with the purchase intact');
await ev(() => {
  window.fishPops = [];
  const pop = __p.game.hooks.pop;
  __p.game.hooks.pop = (text, ...args) => {
    if (String(text).includes('🐟')) window.fishPops.push(String(text));
    return pop(text, ...args);
  };
});
for (let i = 0; i < 600 && await ev(() => __p.G.waveEarned) === 0; i++) await step(1 / 60);
const firstReplay = await ev(() => ({
  gold: Math.floor(__p.G.gold),
  earned: __p.G.waveEarned,
  pops: [...window.fishPops],
}));
const popTotal = firstReplay.pops.reduce((sum, text) => sum + (parseInt(text, 10) || 0), 0);
check(firstReplay.earned > 0 &&
  firstReplay.gold === replay.gold + Math.max(0, firstReplay.earned - replay.debt) &&
  popTotal === firstReplay.gold - replay.gold && !firstReplay.pops.includes('+0🐟'),
`replayed reward popups show only the fish actually paid (${JSON.stringify(firstReplay)})`);

for (let i = 0; i < 60 && await ev(() => __p.G.replayDebt) > 0; i++) await step(1);
const repaid = await ev(() => ({
  gold: Math.floor(__p.G.gold),
  debt: __p.G.replayDebt,
  earned: __p.G.waveEarned,
}));
check(repaid.debt === Math.max(0, replay.debt - repaid.earned) &&
  repaid.gold === replay.gold + Math.max(0, repaid.earned - replay.debt),
`replayed rewards are counted once (${JSON.stringify(repaid)})`);
await shot('09-midwave-replay');

// 8. Selling and starting a wave are checkpoints too.
await ev(() => {
  __p.game.newGame();
  __p.game.begin();
  __p.game.build(0, 'yarn');
  __p.game.sell(0);
  document.getElementById('overlay').hidden = true;
});
const soldSave = await ev(() => JSON.parse(localStorage.getItem('purr.save')));
check(soldSave?.phase === 'build' && soldSave.gold === 135 && soldSave.towers.length === 0,
  'selling saves the refund and empty cushion');
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__p?.ready, { timeout: 60000 });
await page.tap('#continue');
const sold = await ev(() => ({ phase: __p.G.phase, gold: Math.floor(__p.G.gold), towers: __p.G.towers.filter(Boolean).length }));
check(sold.phase === 'build' && sold.gold === 135 && sold.towers === 0,
  `Continue restores the sell checkpoint (${JSON.stringify(sold)})`);

await ev(() => {
  __p.game.newGame();
  __p.game.begin();
  __p.game.build(4, 'yarn');
  __p.game.startWave();
  document.getElementById('overlay').hidden = true;
});
const waveStartSave = await ev(() => JSON.parse(localStorage.getItem('purr.save')));
check(waveStartSave?.phase === 'wave' && waveStartSave.wave === 1 && waveStartSave.towers.some(t => t.i === 4),
  'starting a wave saves the wave and its cats');
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__p?.ready, { timeout: 60000 });
await page.tap('#continue');
const waveStart = await ev(() => ({ phase: __p.G.phase, wave: __p.G.wave, kind: __p.G.towers[4]?.kind }));
check(waveStart.phase === 'wave' && waveStart.wave === 1 && waveStart.kind === 'yarn',
  `Continue restores the wave-start checkpoint (${JSON.stringify(waveStart)})`);

// 9. Storage failures are visible, and malformed saves never reach the board.
const warning = await ev(() => {
  __p.game.newGame();
  __p.game.begin();
  Object.defineProperty(localStorage, 'setItem', {
    configurable: true,
    value() { throw new DOMException('full', 'QuotaExceededError'); },
  });
  try { __p.game.build(0, 'yarn'); } finally { delete localStorage.setItem; }
  return document.getElementById('card').textContent;
});
check(warning.includes('Progress is not saved'), 'a storage failure shows a friendly warning');

await ev(() => {
  localStorage.setItem('purr.save', JSON.stringify({
    v: 1, phase: 'build', wave: 0, gold: 100, treats: 20, nextT: 10, nextMax: 10, debt: 0,
    towers: [{ i: 0, kind: 'constructor', lvl: 1, spent: 50 }],
    stats: { defeated: 0, built: 1, bites: 0, waves: 0, helps: 0 }, seen: [],
  }));
});
await page.reload({ waitUntil: 'load' });
await page.waitForFunction(() => window.__p?.ready, { timeout: 60000 });
check(await ev(() => !document.getElementById('continue')), 'a malformed save is rejected before Continue');

check(errors.length === 0, `no page errors${errors.length ? ':\n  ' + errors.join('\n  ') : ''}`);
await browser.close();
if (fails.length) { console.error(`\n${fails.length} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
