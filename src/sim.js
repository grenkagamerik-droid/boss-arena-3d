// Pure simulation — no DOM, no Three.js. Runs in Node and in the browser.
// All state lives in plain objects / typed arrays so tests can assert on it.

export const ARENA_RADIUS = 26;
export const PLAYER_RADIUS = 0.9;
export const BOSS_RADIUS = 2.6;

export const BOSS_MAX_HP = 4200;
export const PLAYER_MAX_HP = 120;

export const TIME_SCALE_NORMAL = 1;
export const TIME_SCALE_ULT = 0.15;

export const ULT_MIN_SCALE = 0.15;
export const ULT_RAMP_DOWN = 1.1; // seconds of real time to reach full slow-mo
export const ULT_RAMP_UP = 0.45;  // recovery when released

const DASH_DURATION = 0.18;
const DASH_IFRAMES = 0.34;
const DASH_COOLDOWN = 1.15;
const DASH_SPEED = 34;
const PLAYER_SPEED = 11.5;

const ATTACK_WINDUP = 0.1;
const ATTACK_ACTIVE = 0.12;
const ATTACK_RECOVER = 0.14;
const ATTACK_RANGE = 4.6;
const ATTACK_ARC = Math.PI * 0.62;
const ATTACK_DMG = 58;
const COMBO_WINDOW = 0.55;
const COMBO_DMG_MUL = [1, 1.0, 1.15, 1.45];

const ULT_DAMAGE = 900;
const ULT_RADIUS = 7.2;

const STAGGER_MAX = 100;
const STAGGER_DECAY = 12;
const STAGGER_STUN_TIME = 3.0;
const STAGGER_DMG_MUL = 1.85;

const PHASE2_HP = 0.65;
const PHASE3_HP = 0.30;

// Boss attack timings per phase (seconds). Tighter in later phases.
const BOSS_ATTACKS = {
  1: { cone: { telegraph: 1.05, recover: 1.9 }, charge: { telegraph: 0.85, recover: 1.7 } },
  2: { cone: { telegraph: 0.95, recover: 1.5 }, charge: { telegraph: 0.75, recover: 1.4 }, meteors: { telegraph: 1.15, recover: 2.1 } },
  3: { cone: { telegraph: 0.8, recover: 1.1 }, charge: { telegraph: 0.62, recover: 1.0 }, meteors: { telegraph: 0.95, recover: 1.6 }, laser: { telegraph: 0.9, recover: 2.0 } },
};

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function len2(x, z) { return Math.sqrt(x * x + z * z); }

export function createSim() {
  const s = {
    tick: 0,
    time: 0,              // simulated game time (scaled)
    realTime: 0,          // unscaled time
    timeScale: TIME_SCALE_NORMAL,
    targetTimeScale: TIME_SCALE_NORMAL,
    status: 'playing',    // playing | won | lost
    hitStop: 0,

    arenaRadius: ARENA_RADIUS,

    player: {
      x: 0, z: 6, vx: 0, vz: 0,  y: 0,
      hp: PLAYER_MAX_HP, maxHp: PLAYER_MAX_HP,
      facing: Math.PI,
      moveX: 0, moveZ: 0,
      dashTimer: 0, dashCd: 0, iframes: 0,
      attackTimer: 0, attackPhase: 'idle', attackCd: 0, combo: 0, comboWindow: 0,
      attackHitDone: false,
      ultCharging: false, ultAimX: 0, ultAimZ: 0,
      ultCooldown: 0,
      alive: true,
      trailSamples: [],   // render reads these to draw ghost trail
    },

    boss: {
      x: 0, z: -9, y: 0, facing: 0,
      hp: BOSS_MAX_HP, maxHp: BOSS_MAX_HP,
      phase: 1,
      stagger: 0, staggerDecayDelay: 0,
      stunned: 0,
      state: 'idle',      // idle | telegraph | active | recover
      attackKind: null,   // cone | charge | meteors | laser
      stateTimer: 0,
      telegraph: 0,       // 0..1 progress of telegraph
      telegraphTotal: 0,
      idleTimer: 0.9,
      chargeDirX: 0, chargeDirZ: 0,
      attackIndex: 0,
      flash: 0,
    },

    // Telegraph descriptors consumed by render.js (arena-space).
    telegraphs: {
      cone: { active: false, x: 0, z: 0, angle: 0, halfAngle: 0.6, radius: 12, progress: 0 },
      charge: { active: false, x: 0, z: 0, dirX: 0, dirZ: 0, length: 22, width: 3.2, progress: 0 },
      meteors: [],   // filled when phase 2+
      laser: { active: false, x: 0, z: 0, angle: 0, safeArc: 0.55, progress: 0 },
    },

    meteors: [],     // active meteor objects {x,z,radius,timer,total,fallen}
    shockwaves: [],  // {x,z,r,maxR,speed,dmg,hit}
    ult: { active: false, x: 0, z: 0, radius: ULT_RADIUS, timer: 0, hitDone: false },
    events: [],      // one-shot events for audio/render, drained by main loop
    stats: { hits: 0, dashes: 0, ults: 0, meteorsSpawned: 0, shockwaves: 0 },
    poolHighWater: { meteors: 0, shockwaves: 0, events: 0 },
  };

  const tmpPlayer = s.player;
  const tmpBoss = s.boss;

  function pushEvent(type, payload) {
    // Bounded event queue: drop oldest if it grows too much (should never)
    if (s.events.length > 64) s.events.shift();
    s.events.push({ type, t: s.realTime, d: payload || null });
    if (s.events.length > s.poolHighWater.events) s.poolHighWater.events = s.events.length;
  }

  function reset() {
    s.tick = 0;
    s.time = 0;
    s.realTime = 0;
    s.timeScale = 1;
    s.targetTimeScale = 1;
    s.status = 'playing';
    s.hitStop = 0;
    s.events.length = 0;
    s.meteors.length = 0;
    s.shockwaves.length = 0;

    const p = s.player;
    p.x = 0; p.z = 6; p.vx = 0; p.vz = 0;
    p.hp = p.maxHp;
    p.facing = Math.PI;
    p.moveX = 0; p.moveZ = 0;
    p.dashTimer = 0; p.dashCd = 0; p.iframes = 0;
    p.attackTimer = 0; p.attackPhase = 'idle'; p.attackCd = 0; p.combo = 0; p.comboWindow = 0;
    p.attackHitDone = false;
    p.ultCharging = false; p.ultAimX = 0; p.ultAimZ = 0; p.ultCooldown = 0;
    p.alive = true;
    p.trailSamples.length = 0;

    const b = s.boss;
    b.x = 0; b.z = -9; b.facing = 0;
    b.hp = b.maxHp;
    b.phase = 1;
    b.stagger = 0; b.staggerDecayDelay = 0; b.stunned = 0;
    b.state = 'idle'; b.attackKind = null; b.stateTimer = 0;
    b.telegraph = 0; b.telegraphTotal = 0; b.idleTimer = 0.9;
    b.chargeDirX = 0; b.chargeDirZ = 0; b.attackIndex = 0; b.flash = 0;

    const t = s.telegraphs;
    t.cone.active = false; t.cone.progress = 0;
    t.charge.active = false; t.charge.progress = 0;
    t.laser.active = false; t.laser.progress = 0;
    t.meteors.length = 0;

    s.ult.active = false; s.ult.hitDone = false; s.ult.timer = 0;
    return s;
  }

  function setPlayerInput(ix, iz) {
    // ix,iz normalized-ish from joystick/keyboard; clamped to unit length.
    // Guard against non-numeric input: a single NaN here would poison the whole
    // player transform and never recover, so fall back to "no input".
    if (!Number.isFinite(ix) || !Number.isFinite(iz)) { ix = 0; iz = 0; }
    const m = len2(ix, iz);
    if (m > 1) { ix /= m; iz /= m; }
    tmpPlayer.moveX = ix;
    tmpPlayer.moveZ = iz;
  }

  function requestDash() {
    const p = s.player;
    if (s.status !== 'playing' || !p.alive) return false;
    if (p.dashCd > 0 || p.dashTimer > 0) return false;
    let dx = p.moveX, dz = p.moveZ;
    if (len2(dx, dz) < 0.15) { dx = Math.sin(p.facing); dz = Math.cos(p.facing); }
    const m = len2(dx, dz) || 1;
    dx /= m; dz /= m;
    p.dashDirX = dx; p.dashDirZ = dz;
    p.dashTimer = DASH_DURATION;
    p.dashCd = DASH_COOLDOWN;
    p.iframes = DASH_IFRAMES;
    p.facing = Math.atan2(dx, dz);
    s.stats.dashes++;
    pushEvent('dash');
    return true;
  }

  function requestAttack() {
    const p = s.player;
    if (s.status !== 'playing' || !p.alive) return false;
    if (p.attackPhase !== 'idle' || p.attackCd > 0) return false;
    p.combo = p.comboWindow > 0 ? (p.combo % 3) + 1 : 1;
    p.attackPhase = 'windup';
    p.attackTimer = ATTACK_WINDUP;
    p.attackHitDone = false;
    // face the boss if roughly nearby
    const dx = tmpBoss.x - p.x, dz = tmpBoss.z - p.z;
    if (len2(dx, dz) < ATTACK_RANGE * 1.4) p.facing = Math.atan2(dx, dz);
    return true;
  }

  function startUltCharge() {
    const p = s.player;
    if (s.status !== 'playing' || !p.alive) return false;
    if (p.ultCooldown > 0 || p.ultCharging) return false;
    p.ultCharging = true;
    p.ultAimX = tmpBoss.x;
    p.ultAimZ = tmpBoss.z;
    s.targetTimeScale = ULT_MIN_SCALE;
    pushEvent('ultCharge');
    return true;
  }

  function setUltAim(x, z) {
    const p = s.player;
    if (!p.ultCharging) return;
    // clamp inside arena
    const d = len2(x, z);
    if (d > ARENA_RADIUS - 1) { x = x / d * (ARENA_RADIUS - 1); z = z / d * (ARENA_RADIUS - 1); }
    p.ultAimX = x;
    p.ultAimZ = z;
  }

  function releaseUlt() {
    const p = s.player;
    if (!p.ultCharging || s.status !== 'playing') return false;
    p.ultCharging = false;
    p.ultCooldown = 7.5;
    s.targetTimeScale = TIME_SCALE_NORMAL;
    s.ult.active = true;
    s.ult.x = p.ultAimX;
    s.ult.z = p.ultAimZ;
    s.ult.radius = ULT_RADIUS;
    s.ult.timer = 0.55;
    s.ult.hitDone = false;
    s.hitStop = 0.11;
    s.stats.ults++;
    pushEvent('ultRelease', { x: s.ult.x, z: s.ult.z });
    return true;
  }

  function damageBoss(amount, isUlt) {
    const b = s.boss;
    if (s.status !== 'playing' || b.hp <= 0) return;
    let dmg = amount;
    if (b.stunned > 0) dmg *= STAGGER_DMG_MUL;
    b.hp -= dmg;
    b.flash = 1;
    if (b.hp <= 0) {
      b.hp = 0;
      s.status = 'won';
      pushEvent('victory');
      return;
    }
    // Add stagger (ults add a lot, normal hits a bit)
    const add = isUlt ? 55 : 7.5;
    b.stagger = clamp(b.stagger + add, 0, STAGGER_MAX);
    b.staggerDecayDelay = 0.6;
    if (b.stagger >= STAGGER_MAX && b.stunned <= 0) {
      b.stagger = 0;
      b.stunned = STAGGER_STUN_TIME;
      b.state = 'idle';
      b.attackKind = null;
      b.stateTimer = 0;
      b.telegraph = 0;
      b.telegraphTotal = 0;
      // clear pending telegraphs
      s.telegraphs.cone.active = false;
      s.telegraphs.charge.active = false;
      s.telegraphs.laser.active = false;
      s.telegraphs.meteors.length = 0;
      s.meteors.length = 0;
      pushEvent('bossStunned');
    } else {
      pushEvent(isUlt ? 'ultHit' : 'hit');
    }
  }

  function damagePlayer(amount) {
    const p = s.player;
    if (s.status !== 'playing' || !p.alive) return;
    if (p.iframes > 0) { pushEvent('dodge'); return; }
    p.hp -= amount;
    if (p.hp <= 0) {
      p.hp = 0;
      p.alive = false;
      s.status = 'lost';
      pushEvent('defeat');
    } else {
      pushEvent('hurt');
    }
  }

  function updateBossPhase() {
    const b = s.boss;
    const frac = b.hp / b.maxHp;
    let want = 1;
    if (frac < PHASE3_HP) want = 3;
    else if (frac < PHASE2_HP) want = 2;
    if (want !== b.phase) {
      b.phase = want;
      b.state = 'idle';
      b.attackKind = null;
      b.stateTimer = 0;
      b.idleTimer = 0.7;
      b.telegraph = 0;
      s.telegraphs.cone.active = false;
      s.telegraphs.charge.active = false;
      s.telegraphs.laser.active = false;
      s.telegraphs.meteors.length = 0;
      pushEvent('phaseChange', { phase: want });
    }
  }

  function chooseBossAttack() {
    const b = s.boss;
    const p = s.player;
    const opts = [];
    if (b.phase === 1) opts.push('cone', 'charge');
    else if (b.phase === 2) opts.push('cone', 'charge', 'meteors', 'meteors');
    else opts.push('cone', 'charge', 'meteors', 'laser', 'laser');
    // prefer variety: avoid same as last when possible
    let pick = opts[(b.attackIndex * 7 + 3) % opts.length];
    b.attackIndex++;
    b.attackKind = pick;
    b.state = 'telegraph';
    b.facing = Math.atan2(p.x - b.x, p.z - b.z);

    const cfg = BOSS_ATTACKS[b.phase][pick];
    b.telegraphTotal = cfg.telegraph;
    b.telegraph = 0;
    b.stateTimer = cfg.telegraph;

    const t = s.telegraphs;
    if (pick === 'cone') {
      t.cone.active = true; t.cone.x = b.x; t.cone.z = b.z;
      t.cone.angle = b.facing; t.cone.halfAngle = 0.62; t.cone.radius = 13; t.cone.progress = 0;
    } else if (pick === 'charge') {
      const dx = p.x - b.x, dz = p.z - b.z;
      const m = len2(dx, dz) || 1;
      b.chargeDirX = dx / m; b.chargeDirZ = dz / m;
      t.charge.active = true; t.charge.x = b.x; t.charge.z = b.z;
      t.charge.dirX = b.chargeDirX; t.charge.dirZ = b.chargeDirZ;
      t.charge.length = 22; t.charge.width = 3.4; t.charge.progress = 0;
    } else if (pick === 'meteors') {
      t.meteors.length = 0;
      const count = 3;
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const dist = 3 + Math.random() * 9;
        let mx = p.x + Math.sin(ang) * dist;
        let mz = p.z + Math.cos(ang) * dist;
        const d = len2(mx, mz);
        if (d > ARENA_RADIUS - 3) { mx = mx / d * (ARENA_RADIUS - 3); mz = mz / d * (ARENA_RADIUS - 3); }
        const mm = { x: mx, z: mz, radius: 2.6, timer: cfg.telegraph + i * 0.28, total: cfg.telegraph + i * 0.28, fallen: false };
        s.meteors.push(mm);
        t.meteors.push(mm);
        s.stats.meteorsSpawned++;
      }
      if (s.meteors.length > s.poolHighWater.meteors) s.poolHighWater.meteors = s.meteors.length;
    } else if (pick === 'laser') {
      t.laser.active = true; t.laser.x = b.x; t.laser.z = b.z;
      t.laser.angle = Math.random() * Math.PI * 2;
      t.laser.safeArc = 0.5; t.laser.progress = 0;
    }
    pushEvent('telegraph', { kind: pick });
  }

  function resolveBossActive() {
    const b = s.boss;
    const p = s.player;
    const t = s.telegraphs;
    if (b.attackKind === 'cone') {
      const dx = p.x - b.x, dz = p.z - b.z;
      const d = len2(dx, dz);
      if (d < 13 + PLAYER_RADIUS) {
        const ang = Math.atan2(dx, dz);
        let da = ang - t.cone.angle;
        while (da > Math.PI) da -= Math.PI * 2;
        while (da < -Math.PI) da += Math.PI * 2;
        if (Math.abs(da) < t.cone.halfAngle + 0.12) damagePlayer(16);
      }
      s.shockwaves.push({ x: b.x, z: b.z, r: 1, maxR: 14, speed: 26, dmg: 0, hit: true, cosmetic: true });
      pushEvent('bossSlam');
    } else if (b.attackKind === 'charge') {
      // instant dash along the line: check distance to segment
      const ex = b.x + b.chargeDirX * 22, ez = b.z + b.chargeDirZ * 22;
      const dist = pointSegmentDist(p.x, p.z, b.x, b.z, ex, ez);
      if (dist < BOSS_RADIUS + PLAYER_RADIUS) damagePlayer(22);
      // move boss to end (clamped in arena)
      let nx = ex, nz = ez;
      const d = len2(nx, nz);
      if (d > ARENA_RADIUS - BOSS_RADIUS) { nx = nx / d * (ARENA_RADIUS - BOSS_RADIUS); nz = nz / d * (ARENA_RADIUS - BOSS_RADIUS); }
      b.x = nx; b.z = nz;
      s.shockwaves.push({ x: b.x, z: b.z, r: 1, maxR: 6, speed: 22, dmg: 0, hit: true, cosmetic: true });
      pushEvent('bossCharge');
    } else if (b.attackKind === 'meteors') {
      // meteors resolve individually in their own timer
    } else if (b.attackKind === 'laser') {
      const dx = p.x - b.x, dz = p.z - b.z;
      const d = len2(dx, dz);
      const ang = Math.atan2(dx, dz);
      let da = ang - t.laser.angle;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      if (Math.abs(da) > t.laser.safeArc) damagePlayer(20);
      pushEvent('bossLaser');
    }
    t.cone.active = false;
    t.charge.active = false;
    t.laser.active = false;
    b.state = 'recover';
    const cfg = BOSS_ATTACKS[b.phase][b.attackKind] || { recover: 1.4 };
    b.stateTimer = cfg.recover;
    b.attackKind = null;
  }

  function pointSegmentDist(px, pz, ax, az, bx, bz) {
    const abx = bx - ax, abz = bz - az;
    const apx = px - ax, apz = pz - az;
    const ab2 = abx * abx + abz * abz || 1e-6;
    let t = (apx * abx + apz * abz) / ab2;
    t = clamp(t, 0, 1);
    const cx = ax + abx * t, cz = az + abz * t;
    return len2(px - cx, pz - cz);
  }

  function stepMeteors(dt) {
    const p = s.player;
    const arr = s.meteors;
    for (let i = arr.length - 1; i >= 0; i--) {
      const m = arr[i];
      m.timer -= dt;
      if (!m.fallen && m.timer <= 0) {
        m.fallen = true;
        const d = len2(p.x - m.x, p.z - m.z);
        if (d < m.radius + PLAYER_RADIUS) damagePlayer(18);
        s.shockwaves.push({ x: m.x, z: m.z, r: 0.5, maxR: m.radius + 2.5, speed: 20, dmg: 0, hit: true, cosmetic: true });
        pushEvent('meteorImpact', { x: m.x, z: m.z });
        if (s.shockwaves.length > s.poolHighWater.shockwaves) s.poolHighWater.shockwaves = s.shockwaves.length;
      }
      if (m.fallen) arr.splice(i, 1);
    }
  }

  function updateShockwaves(dt) {
    const arr = s.shockwaves;
    for (let i = arr.length - 1; i >= 0; i--) {
      const w = arr[i];
      w.r += w.speed * dt;
      if (w.r >= w.maxR) arr.splice(i, 1);
    }
  }

  function updatePlayer(dt) {
    const p = s.player;
    if (!p.alive) return;

    // timers
    if (p.dashCd > 0) p.dashCd = Math.max(0, p.dashCd - dt);
    if (p.iframes > 0) p.iframes = Math.max(0, p.iframes - dt);
    if (p.ultCooldown > 0) p.ultCooldown = Math.max(0, p.ultCooldown - dt);
    if (p.comboWindow > 0) p.comboWindow = Math.max(0, p.comboWindow - dt);
    if (p.attackCd > 0) p.attackCd = Math.max(0, p.attackCd - dt);

    // attack state machine
    if (p.attackPhase !== 'idle') {
      p.attackTimer -= dt;
      if (p.attackPhase === 'windup' && p.attackTimer <= 0) {
        p.attackPhase = 'active';
        p.attackTimer = ATTACK_ACTIVE;
        // resolve hit
        const b = s.boss;
        const dx = b.x - p.x, dz = b.z - p.z;
        const d = len2(dx, dz);
        if (d < ATTACK_RANGE + BOSS_RADIUS && b.stunned <= 0 || (d < ATTACK_RANGE + BOSS_RADIUS)) {
          const ang = Math.atan2(dx, dz);
          let da = ang - p.facing;
          while (da > Math.PI) da -= Math.PI * 2;
          while (da < -Math.PI) da += Math.PI * 2;
          if (Math.abs(da) < ATTACK_ARC * 0.5) {
            const mul = COMBO_DMG_MUL[Math.min(p.combo, 3)] || 1;
            damageBoss(ATTACK_DMG * mul, false);
            s.stats.hits++;
            p.attackHitDone = true;
            s.hitStop = p.combo === 3 ? 0.085 : 0.05;
            p.comboWindow = COMBO_WINDOW;
          }
        }
      } else if (p.attackPhase === 'active' && p.attackTimer <= 0) {
        p.attackPhase = 'recover';
        p.attackTimer = ATTACK_RECOVER;
      } else if (p.attackPhase === 'recover' && p.attackTimer <= 0) {
        p.attackPhase = 'idle';
        p.attackTimer = 0;
        p.attackCd = 0.06;
      }
    }

    // movement
    const slow = s.ult.active ? 0.55 : 1;
    if (p.dashTimer > 0) {
      p.dashTimer -= dt;
      p.vx = p.dashDirX * DASH_SPEED * slow;
      p.vz = p.dashDirZ * DASH_SPEED * slow;
      // ghost trail sample
      if (p.trailSamples.length > 16) p.trailSamples.shift();
      p.trailSamples.push({ x: p.x, z: p.z, life: 0.35, max: 0.35 });
    } else {
      const sp = PLAYER_SPEED * slow;
      p.vx = p.moveX * sp;
      p.vz = p.moveZ * sp;
      if (len2(p.moveX, p.moveZ) > 0.1) p.facing = Math.atan2(p.moveX, p.moveZ);
    }

    p.x += p.vx * dt;
    p.z += p.vz * dt;

    // arena bounds
    const d = len2(p.x, p.z);
    const lim = ARENA_RADIUS - PLAYER_RADIUS;
    if (d > lim) { p.x = p.x / d * lim; p.z = p.z / d * lim; p.vx = 0; p.vz = 0; }

    // ghost trail decay
    for (let i = p.trailSamples.length - 1; i >= 0; i--) {
      p.trailSamples[i].life -= dt;
      if (p.trailSamples[i].life <= 0) p.trailSamples.splice(i, 1);
    }
  }

  function updateBoss(dt) {
    const b = s.boss;
    const p = s.player;
    if (b.flash > 0) b.flash = Math.max(0, b.flash - dt * 4);

    if (b.stunned > 0) {
      b.stunned -= dt;
      // slowly face player, no attacks
      if (b.stunned <= 0) { b.stunned = 0; b.idleTimer = 0.4; }
      return;
    }

    // stagger decay
    if (b.staggerDecayDelay > 0) b.staggerDecayDelay -= dt;
    else if (b.stagger > 0) b.stagger = Math.max(0, b.stagger - STAGGER_DECAY * dt);

    if (b.state === 'idle') {
      b.idleTimer -= dt;
      // drift toward player slowly
      const dx = p.x - b.x, dz = p.z - b.z;
      const d = len2(dx, dz);
      if (d > BOSS_RADIUS + 6) {
        const sp = 3.4;
        b.x += dx / d * sp * dt;
        b.z += dz / d * sp * dt;
        const bd = len2(b.x, b.z);
        if (bd > ARENA_RADIUS - BOSS_RADIUS) { b.x = b.x / bd * (ARENA_RADIUS - BOSS_RADIUS); b.z = b.z / bd * (ARENA_RADIUS - BOSS_RADIUS); }
        b.facing = Math.atan2(dx, dz);
      }
      if (b.idleTimer <= 0) chooseBossAttack();
    } else if (b.state === 'telegraph') {
      b.stateTimer -= dt;
      b.telegraph = 1 - clamp(b.stateTimer / b.telegraphTotal, 0, 1);
      const t = s.telegraphs;
      if (t.cone.active) t.cone.progress = b.telegraph;
      if (t.charge.active) t.charge.progress = b.telegraph;
      if (t.laser.active) t.laser.progress = b.telegraph;
      if (b.stateTimer <= 0) {
        b.state = 'active';
        resolveBossActive();
      }
    } else if (b.state === 'active') {
      // instantaneous attacks already resolved, go to recover immediately
      b.state = 'recover';
    } else if (b.state === 'recover') {
      b.stateTimer -= dt;
      if (b.stateTimer <= 0) {
        b.state = 'idle';
        const base = b.phase === 1 ? 1.1 : b.phase === 2 ? 0.85 : 0.6;
        b.idleTimer = base * (0.75 + Math.random() * 0.5);
      }
    }
  }

  function updateUlt(dt) {
    const p = s.player;
    if (p.ultCharging) {
      s.ult.x = p.ultAimX;
      s.ult.z = p.ultAimZ;
      return;
    }
    if (s.ult.active) {
      s.ult.timer -= dt;
      if (!s.ult.hitDone) {
        const b = s.boss;
        const d = len2(b.x - s.ult.x, b.z - s.ult.z);
        if (d < ULT_RADIUS + BOSS_RADIUS) {
          s.ult.hitDone = true;
          damageBoss(ULT_DAMAGE, true);
          s.shockwaves.push({ x: s.ult.x, z: s.ult.z, r: 1, maxR: ULT_RADIUS + 3, speed: 34, dmg: 0, hit: true, cosmetic: true });
        }
      }
      if (s.ult.timer <= 0) s.ult.active = false;
    }
  }

  function step(dtReal) {
    // clamp dt to avoid spiral of death
    let dtR = dtReal;
    if (!isFinite(dtR) || dtR < 0) dtR = 0;
    if (dtR > 0.1) dtR = 0.1;
    s.realTime += dtR;

    if (s.hitStop > 0) {
      s.hitStop = Math.max(0, s.hitStop - dtR);
      s.tick++;
      return;
    }

    // smooth time scale toward target (slow-mo ramp)
    const target = s.targetTimeScale;
    if (s.timeScale > target) {
      const rate = (TIME_SCALE_NORMAL - ULT_MIN_SCALE) / ULT_RAMP_DOWN;
      s.timeScale = Math.max(target, s.timeScale - rate * dtR);
    } else if (s.timeScale < target) {
      const rate = (TIME_SCALE_NORMAL - ULT_MIN_SCALE) / ULT_RAMP_UP;
      s.timeScale = Math.min(target, s.timeScale + rate * dtR);
    }

    const dt = dtR * s.timeScale;
    s.time += dt;
    s.tick++;

    if (s.status === 'playing') {
      updatePlayer(dt);
      updateBoss(dt);
      updateUlt(dt);
      stepMeteors(dt);
      updateShockwaves(dt);
      updateBossPhase();
      // keep player facing bossish when idle (subtle)
    } else {
      // still animate timers down for render
      updateShockwaves(dt);
      const p = s.player;
      for (let i = p.trailSamples.length - 1; i >= 0; i--) {
        p.trailSamples[i].life -= dt;
        if (p.trailSamples[i].life <= 0) p.trailSamples.splice(i, 1);
      }
    }
    return s;
  }

  function drainEvents() {
    if (s.events.length === 0) return null;
    const out = s.events.slice();
    s.events.length = 0;
    return out;
  }

  const api = {
    state: s,
    reset,
    step,
    setPlayerInput,
    requestDash,
    requestAttack,
    startUltCharge,
    setUltAim,
    releaseUlt,
    drainEvents,
    // helpers for tests
    _internal: { damageBoss, damagePlayer, pointSegmentDist },
  };
  reset();
  return api;
}

export default createSim;
