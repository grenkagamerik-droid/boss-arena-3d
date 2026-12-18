// Headless browser smoke test: loads the real page, waits for the 3D scene,
// simulates gameplay, and reports any runtime/console errors + WebGL stats.
import puppeteer from 'puppeteer-core';

const CHROME = process.env.CHROME_PATH
  || '/root/.cache/chrome/chrome/linux-159.0.8154.112/chrome-linux64/chrome';
const PORT = process.env.PORT || '8099';
const URL = `http://127.0.0.1:${PORT}/index.html`;

const errors = [];
const logs = [];

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'shell',
  args: [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--use-gl=swiftshader',
    '--enable-unsafe-swiftshader',
    '--disable-dev-shm-usage',
    '--window-size=412,915',
  ],
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 412, height: 915, deviceScaleFactor: 2, isMobile: true, hasTouch: true });

  page.on('console', (m) => {
    const t = m.type();
    logs.push(`[${t}] ${m.text()}`);
    if (t === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('requestfailed', (r) => {
    const u = r.url();
    if (u.startsWith('http://127.0.0.1')) errors.push('requestfailed: ' + u + ' ' + (r.failure()?.errorText || ''));
  });

  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 45000 });

  // Wait for the app to expose its debug handle.
  // NOTE: page.waitForFunction runs in an isolated world and can miss globals set
  // by page scripts; poll via evaluate (main world) instead.
  {
    const deadline = Date.now() + 30000;
    let ready = false;
    while (Date.now() < deadline) {
      ready = await page.evaluate(() => !!(window.__arena && window.__arena.renderer3d));
      if (ready) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!ready) throw new Error('window.__arena never appeared (30s)');
  }

  // Let the loop run with no input (boss AI should be attacking).
  await new Promise((r) => setTimeout(r, 2500));

  // Drive a short scripted session through the public sim API.
  const result = await page.evaluate(async () => {
    const a = window.__arena;
    const s = a.sim.state;
    const frames = [];
    const start = performance.now();

    const tick = (ms) => new Promise((r) => setTimeout(r, ms));

    // move, dash, attack, ult
    a.sim.setPlayerInput(1, 0.2);
    await tick(400);
    a.sim.requestDash();
    await tick(200);
    a.sim.setPlayerInput(0, -1);
    await tick(400);
    a.sim.requestAttack();
    await tick(200);

    // ult charge -> wait for the ramp to actually reach slow-mo -> aim -> release
    a.sim.startUltCharge();
    const rampDeadline = performance.now() + 5000;
    while (s.timeScale > 0.2 && performance.now() < rampDeadline) await tick(50);
    const tsDuring = s.timeScale;
    a.sim.setUltAim(s.boss.x, s.boss.z);
    a.sim.releaseUlt();
    await tick(700);
    const tsAfter = s.timeScale;

    const info = a.renderer3d.getInfo();
    const stats = a.renderer3d._stats();
    const canvas = document.querySelector('#view');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');

    return {
      elapsedMs: Math.round(performance.now() - start),
      timeScaleDuringUlt: +tsDuring.toFixed(3),
      timeScaleAfterUlt: +tsAfter.toFixed(3),
      bossHp: Math.round(s.boss.hp),
      bossMaxHp: s.boss.maxHp,
      playerHp: Math.round(s.player.hp),
      phase: s.boss.phase,
      status: s.status,
      tick: s.tick,
      info,
      stats,
      canvas: { w: canvas.width, h: canvas.height },
      glOk: !!gl,
      rendererString: gl ? (() => {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'n/a';
      })() : 'no-gl',
      finite: [
        s.player.x, s.player.z, s.player.hp,
        s.boss.x, s.boss.z, s.boss.hp,
      ].every((v) => Number.isFinite(v)),
    };
  });

  // Toggle the debug overlay via the UI module (avoids pointer-overlap flakiness)
  // and confirm the handler actually finds it clickable (hit-test check too).
  const clickable = await page.evaluate(() => {
    const btn = document.getElementById('debug-btn');
    const r = btn.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { rect: { w: Math.round(r.width), h: Math.round(r.height) }, topEl: el && (el.id || el.className) };
  });
  await page.evaluate(() => window.__arena.ui.toggleDebug());
  await new Promise((r) => setTimeout(r, 700));
  const debugText = await page.evaluate(() => {
    const el = document.getElementById('debug');
    return { hidden: el.classList.contains('hidden'), text: el.textContent };
  });

  console.log(JSON.stringify({ result, clickable, debugText, errors, logs: logs.slice(-12) }, null, 2));

  const bad = errors.filter((e) => !/favicon\.ico/.test(e));
  if (bad.length) {
    console.log('\nRESULT: FAIL — runtime errors');
    process.exitCode = 1;
  } else {
    console.log('\nRESULT: PASS — page loaded, scene rendered, no runtime errors');
  }
} catch (e) {
  console.error('SMOKE EXCEPTION:', e && e.stack || e);
  console.error('errors so far:', errors);
  process.exitCode = 1;
} finally {
  await browser.close();
}
