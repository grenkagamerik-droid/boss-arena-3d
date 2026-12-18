// Headless simulation test. Run: node tests/sim.test.mjs
// No DOM, no Three.js — imports the pure sim module directly.
import { createSim, ARENA_RADIUS, PLAYER_MAX_HP, BOSS_MAX_HP, TIME_SCALE_ULT } from '../src/sim.js';

let failures = 0;
let checks = 0;
const logs = [];

function ok(cond, msg) {
  checks++;
  if (!cond) {
    failures++;
    logs.push(`  ✗ FAIL: ${msg}`);
  }
}

function finite(...vals) {
  return vals.every((v) => typeof v === 'number' && Number.isFinite(v));
}

function assertState(s, where) {
  const p = s.player;
  const b = s.boss;
  ok(finite(p.x, p.z, p.hp, p.vx, p.vz), `${where}: player finite`);
  ok(finite(b.x, b.z, b.hp), `${where}: boss finite`);
  ok(finite(s.time, s.realTime, s.timeScale), `${where}: clock finite`);
  ok(p.hp >= 0 && p.hp <= PLAYER_MAX_HP, `${where}: player hp in range (${p.hp})`);
  ok(b.hp >= 0 && b.hp <= BOSS_MAX_HP, `${where}: boss hp in range (${b.hp})`);
  ok(s.timeScale > 0 && s.timeScale <= 1.0001, `${where}: timeScale in (0,1] (${s.timeScale})`);
  const pd = Math.hypot(p.x, p.z);
  ok(pd <= ARENA_RADIUS + 0.001, `${where}: player inside arena (${pd.toFixed(2)})`);
  const bd = Math.hypot(b.x, b.z);
  ok(bd <= ARENA_RADIUS + 0.001, `${where}: boss inside arena (${bd.toFixed(2)})`);
}

// ---------------------------------------------------------------------------
console.log('=== boss-arena-3d sim test ===\n');

// 1. Basic movement + arena bounds
{
  const sim = createSim();
  const s = sim.state;
  sim.setPlayerInput(1, 0);
  for (let i = 0; i < 400; i++) sim.step(1 / 60);
  ok(s.player.x > 5, 'player moved right');
  // push hard into the wall
  for (let i = 0; i < 600; i++) {
    sim.setPlayerInput(1, 0.2);
    sim.step(1 / 60);
  }
  const d = Math.hypot(s.player.x, s.player.z);
  ok(d <= ARENA_RADIUS + 0.001, `player clamped at arena edge (${d.toFixed(3)})`);
  assertState(s, 'movement');
  console.log(`[1] movement & bounds ......... ok (edge dist ${d.toFixed(2)})`);
}

// 2. Dash gives i-frames and moves the player
{
  const sim = createSim();
  const s = sim.state;
  sim.setPlayerInput(1, 0);
  sim.step(1 / 60);
  const x0 = s.player.x;
  const dashOk = sim.requestDash();
  ok(dashOk === true, 'dash accepted');
  ok(s.player.iframes > 0, 'dash grants i-frames');
  // try to damage during iframes
  const hp0 = s.player.hp;
  sim._internal.damagePlayer(30);
  ok(s.player.hp === hp0, 'i-frames block damage');
  for (let i = 0; i < 20; i++) sim.step(1 / 60);
  ok(s.player.x > x0 + 1, 'dash moved the player');
  ok(s.stats.dashes === 1, 'dash counted');
  assertState(s, 'dash');
  console.log(`[2] dash + i-frames ........... ok`);
}

// 3. Dash cooldown prevents spam
{
  const sim = createSim();
  sim.step(1 / 60);
  ok(sim.requestDash() === true, 'first dash ok');
  ok(sim.requestDash() === false, 'second dash blocked by cooldown');
  console.log(`[3] dash cooldown ............. ok`);
}

// 4. Attack damages the boss when in range
{
  const sim = createSim();
  const s = sim.state;
  // place player next to boss
  s.player.x = s.boss.x;
  s.player.z = s.boss.z + 3;
  const hp0 = s.boss.hp;
  sim.requestAttack();
  for (let i = 0; i < 40; i++) sim.step(1 / 60);
  ok(s.boss.hp < hp0, `attack damaged boss (${hp0} -> ${s.boss.hp})`);
  ok(s.stats.hits >= 1, 'hit registered');
  console.log(`[4] attack hits boss .......... ok (hp ${hp0} -> ${Math.round(s.boss.hp)})`);
}

// 5. Ult slow-mo ramp + release + damage
{
  const sim = createSim();
  const s = sim.state;
  ok(sim.startUltCharge() === true, 'ult charge started');
  // Ramp-down is tuned to ~1.1s of real time. Assert it actually completes there:
  // at 0.8s it must still be > 0.15 (ramp in progress, not instant), and by 1.6s
  // it must be at slow-mo. A regression to the old 3.2s ramp fails this.
  let rampT = 0;
  while (rampT < 0.8) { sim.step(1 / 60); rampT += 1 / 60; }
  ok(s.timeScale > TIME_SCALE_ULT + 0.02, `ramp is gradual, not instant (ts ${s.timeScale.toFixed(3)} at 0.8s)`);
  ok(s.timeScale >= 0.3, `ramp halfway-ish at 0.8s (ts ${s.timeScale.toFixed(3)})`);
  while (rampT < 1.6) { sim.step(1 / 60); rampT += 1 / 60; }
  ok(Math.abs(s.timeScale - TIME_SCALE_ULT) < 0.02, `time slowed to ~0.15 within 1.6s (got ${s.timeScale.toFixed(3)} at ${rampT.toFixed(2)}s)`);
  sim.setUltAim(s.boss.x, s.boss.z);
  ok(sim.releaseUlt() === true, 'ult released');
  const hp0 = s.boss.hp;
  for (let i = 0; i < 60; i++) sim.step(1 / 60);
  ok(s.boss.hp < hp0, `ult damaged boss (${hp0} -> ${s.boss.hp})`);
  let backT = 0;
  while (backT < 0.6 && s.timeScale < 1) { sim.step(1 / 60); backT += 1 / 60; }
  ok(s.timeScale > 0.99, `time restored within 0.6s of release (ts ${s.timeScale.toFixed(3)}, ${backT.toFixed(2)}s)`);
  ok(s.stats.ults === 1, 'ult counted');
  assertState(s, 'ult');
  console.log(`[5] ult slow-mo + release ...... ok (boss hp ${hp0} -> ${Math.round(s.boss.hp)})`);
}

// 6. Phase transitions through 3 phases
{
  const sim = createSim();
  const s = sim.state;
  const seen = new Set([1]);
  for (let i = 0; i < 60 * 30 && s.status === 'playing'; i++) {
    sim.setPlayerInput(0, 0);
    s.player.x = s.boss.x; s.player.z = s.boss.z + 2.5;
    sim.requestAttack();
    sim.step(1 / 60);
    seen.add(s.boss.phase);
  }
  ok(seen.has(1) && seen.has(2) && seen.has(3), `boss passed all 3 phases (saw ${[...seen].join(',')})`);
  assertState(s, 'phases');
  console.log(`[6] phase transitions ......... ok (phases seen: ${[...seen].sort().join(',')})`);
}

// 7. Stagger → stun
{
  const sim = createSim();
  const s = sim.state;
  let stunnedSeen = false;
  for (let i = 0; i < 200; i++) {
    sim._internal.damageBoss(20, true);
    if (s.boss.stunned > 0) { stunnedSeen = true; break; }
  }
  ok(stunnedSeen, 'stagger filled and boss stunned');
  const dmgBefore = s.boss.hp;
  sim._internal.damageBoss(100, false);
  const dealt = dmgBefore - s.boss.hp;
  ok(dealt > 100, `stunned boss takes bonus damage (${dealt.toFixed(1)} > 100)`);
  console.log(`[7] stagger + stun bonus ....... ok`);
}

// 8. Victory
{
  const sim = createSim();
  const s = sim.state;
  sim._internal.damageBoss(BOSS_MAX_HP + 10, true);
  ok(s.status === 'won', 'boss killed -> won');
  ok(s.boss.hp === 0, 'boss hp clamped to 0');
  console.log(`[8] victory .................... ok`);
}

// 9. Defeat
{
  const sim = createSim();
  const s = sim.state;
  sim._internal.damagePlayer(PLAYER_MAX_HP + 10);
  ok(s.status === 'lost', 'player killed -> lost');
  ok(s.player.hp === 0, 'player hp clamped to 0');
  console.log(`[9] defeat ..................... ok`);
}

// 10. Restart is clean
{
  const sim = createSim();
  const s = sim.state;
  sim._internal.damageBoss(BOSS_MAX_HP + 10, true);
  sim._internal.damagePlayer(999);
  sim.reset();
  ok(s.status === 'playing', 'reset -> playing');
  ok(s.boss.hp === BOSS_MAX_HP, 'reset boss hp');
  ok(s.player.hp === PLAYER_MAX_HP, 'reset player hp');
  ok(s.boss.phase === 1, 'reset phase 1');
  ok(s.meteors.length === 0, 'reset meteors empty');
  ok(s.shockwaves.length === 0, 'reset shockwaves empty');
  ok(s.timeScale === 1, 'reset timeScale 1');
  ok(s.tick === 0 && s.time === 0, 'reset clocks');
  assertState(s, 'reset');
  console.log(`[10] clean restart ............. ok`);
}

// 11. Long soak: 3000+ ticks with random inputs, assert no NaN and bounded pools
{
  const sim = createSim();
  const s = sim.state;
  let maxMeteors = 0;
  let maxShock = 0;
  let maxTrail = 0;
  let maxEvents = 0;
  let seed = 1337;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  let iters = 0;
  for (let i = 0; i < 5000; i++) {
    iters++;
    if (i % 7 === 0) sim.setPlayerInput(rnd() * 2 - 1, rnd() * 2 - 1);
    if (rnd() < 0.06) sim.requestDash();
    if (rnd() < 0.3) sim.requestAttack();
    if (rnd() < 0.01 && !s.player.ultCharging) sim.startUltCharge();
    if (s.player.ultCharging) {
      sim.setUltAim((rnd() * 2 - 1) * 15, (rnd() * 2 - 1) * 15);
      if (rnd() < 0.12) sim.releaseUlt();
    }
    // keep the player alive-ish so the soak actually exercises boss AI
    sim.step(1 / 60 + (rnd() - 0.5) * 0.004);

    maxMeteors = Math.max(maxMeteors, s.meteors.length);
    maxShock = Math.max(maxShock, s.shockwaves.length);
    maxTrail = Math.max(maxTrail, s.player.trailSamples.length);
    maxEvents = Math.max(maxEvents, s.events.length);

    if (i % 50 === 0) { sim.drainEvents(); assertState(s, `soak@${i}`); }
    if (s.status !== 'playing') { sim.reset(); }
  }
  sim.drainEvents();
  assertState(s, 'soak end');
  ok(maxMeteors <= 12, `meteor pool bounded (max ${maxMeteors})`);
  ok(maxShock <= 40, `shockwave pool bounded (max ${maxShock})`);
  ok(maxTrail <= 20, `trail samples bounded (max ${maxTrail})`);
  ok(maxEvents <= 80, `event queue bounded (max ${maxEvents})`);
  ok(iters >= 5000, `ran enough ticks (${iters})`);
  console.log(`[11] 5000-tick soak ............ ok (meteors<${maxMeteors} shock<${maxShock} trail<${maxTrail} ev<${maxEvents})`);
}

// 12. dt clamp: huge delta must not teleport/explode
{
  const sim = createSim();
  const s = sim.state;
  const x0 = s.player.x;
  sim.setPlayerInput(1, 0);
  sim.step(5.0); // absurd frame
  ok(Math.abs(s.player.x - x0) < 2, `dt clamped (moved ${(s.player.x - x0).toFixed(3)})`);
  assertState(s, 'dtclamp');
  console.log(`[12] dt clamp ................. ok`);
}

// ---------------------------------------------------------------------------
console.log('\n----------------------------------------');
console.log(`checks: ${checks}  failures: ${failures}`);
if (failures > 0) {
  console.log(logs.join('\n'));
  console.log('RESULT: FAIL');
  process.exit(1);
} else {
  console.log('RESULT: PASS — all simulation invariants hold');
  process.exit(0);
}
