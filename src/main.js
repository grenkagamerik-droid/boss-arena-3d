// Wires sim + render + audio + input + ui with a fixed-step simulation loop.
// Render runs at display rate; sim steps in fixed 1/120 s slices (clamped).
import * as THREE from 'three';
import { createSim } from './sim.js';
import { createRenderer } from './render.js';
import { createAudio } from './audio.js';
import { createInput } from './input.js';
import { createUI } from './ui.js';

const SIM_STEP = 1 / 120;
const MAX_FRAME = 0.1;      // hard clamp on real dt
const MAX_STEPS = 12;       // cap catch-up steps per frame

const $ = (id) => document.getElementById(id);

const canvas = $('view');
const dom = {
  heroHp: $('hero-hp'), heroHpTxt: $('hero-hp-txt'),
  bossHp: $('boss-hp'), bossHpTxt: $('boss-hp-txt'),
  bossStagger: $('boss-stagger'), phaseTxt: $('phase-txt'), staggerTxt: $('stagger-txt'),
  bossCast: $('boss-cast'),
  stickZone: $('stick-zone'), stickBase: $('stick-base'), stickKnob: $('stick-knob'),
  dashBtn: $('dash-btn'), attackBtn: $('attack-btn'), ultBtn: $('ult-btn'),
  ultHint: $('ult-hint'),
  banner: $('banner'), bannerH: $('banner')?.querySelector('h1'), bannerP: $('banner')?.querySelector('p'),
  againBtn: $('again'),
  debugEl: $('debug'), debugBtn: $('debug-btn'),
};

const sim = createSim();
const renderer3d = createRenderer(canvas, sim);
const audio = createAudio();
const ui = createUI(dom);

let audioUnlocked = false;
function unlockAudio() {
  if (audioUnlocked) return;
  audioUnlocked = true;
  audio.unlock();
}

// --- audio event routing ----------------------------------------------------
// Map sim events -> procedural sounds. Keeps sim decoupled from audio.
function playEvents(events) {
  if (!events) return;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    switch (ev.type) {
      case 'hit': audio.hit(sim.state.player.combo); break;
      case 'ultHit': audio.ultHit(); break;
      case 'dash': audio.dash(); break;
      case 'ultCharge': audio.ultCharge(); break;
      case 'ultRelease': audio.ultRelease(); break;
      case 'telegraph': audio.telegraph(ev.d && ev.d.kind); break;
      case 'bossSlam': audio.bossSlam(); break;
      case 'bossCharge': audio.bossCharge(); break;
      case 'bossLaser': audio.bossLaser(); break;
      case 'meteorImpact': audio.meteorImpact(); break;
      case 'bossStunned': audio.bossStunned(); break;
      case 'phaseChange': audio.phaseChange(ev.d && ev.d.phase); break;
      case 'hurt': audio.hurt(); break;
      case 'dodge': audio.dodge(); break;
      case 'victory': audio.victory(); break;
      case 'defeat': audio.defeat(); break;
      default: break;
    }
  }
}

// --- ult aiming: screen coords -> arena point via unprojected ground plane ---
// Scratch objects created once; no allocations inside the frame loop.
const _ndc = new THREE.Vector2();
const _origin = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _hit = new THREE.Vector3();

function screenToArena(sx, sy) {
  const cam = renderer3d.camera;
  _ndc.x = (sx / window.innerWidth) * 2 - 1;
  _ndc.y = -(sy / window.innerHeight) * 2 + 1;
  _origin.copy(cam.position);
  _dir.set(_ndc.x, _ndc.y, 0.5).unproject(cam).sub(_origin).normalize();
  // intersect y = 0.1 plane
  const planeY = 0.1;
  if (Math.abs(_dir.y) < 1e-5) return null;
  const t = (planeY - _origin.y) / _dir.y;
  if (t < 0) return null;
  _hit.copy(_dir).multiplyScalar(t).add(_origin);
  return { x: _hit.x, z: _hit.z };
}

// --- input ------------------------------------------------------------------
const input = createInput(canvas, dom, {
  onAnyInput: unlockAudio,
  onDash: () => { unlockAudio(); sim.requestDash(); },
  onAttack: () => { unlockAudio(); sim.requestAttack(); },
  onUltStart: () => { unlockAudio(); sim.startUltCharge(); },
  onUltAim: () => {},
  onUltRelease: () => { unlockAudio(); sim.releaseUlt(); },
  debugToggle: () => { ui.toggleDebug(); },
});

// ult aim from the held pointer (touch drag or mouse)
let ultPointerActive = false;
let ultScreenX = 0;
let ultScreenY = 0;

canvas.addEventListener('pointerdown', (e) => {
  if (sim.state.player.ultCharging) {
    ultPointerActive = true;
    ultScreenX = e.clientX;
    ultScreenY = e.clientY;
  }
}, { passive: true });

canvas.addEventListener('pointermove', (e) => {
  if (ultPointerActive || sim.state.player.ultCharging) {
    ultScreenX = e.clientX;
    ultScreenY = e.clientY;
  }
}, { passive: true });

canvas.addEventListener('pointerup', () => { ultPointerActive = false; }, { passive: true });

function updateUltAim() {
  const p = sim.state.player;
  if (!p.ultCharging) return;
  const os = input.getUltScreen();
  let sx = ultScreenX;
  let sy = ultScreenY;
  if (os && (os.x || os.y)) { sx = os.x; sy = os.y; }
  if (sx === 0 && sy === 0) {
    // no aim yet: default to boss position (handled in sim)
    return;
  }
  const pt = screenToArena(sx, sy);
  if (pt) sim.setUltAim(pt.x, pt.z);
}

// --- restart ----------------------------------------------------------------
function restart() {
  sim.reset();
  ui.update(sim, input);
}

ui.onRetry(restart);
window.addEventListener('keydown', (e) => {
  if (e.key === 'r' && sim.state.status !== 'playing') restart();
});

// --- loop -------------------------------------------------------------------
let lastTime = performance.now() / 1000;
let accumulator = 0;
let fpsAccum = 0;
let fpsFrames = 0;
let fpsValue = 0;
let frameMsAvg = 0;
let debugAccum = 0;
let elapsed = 0;

function frame() {
  requestAnimationFrame(frame);

  const nowSec = performance.now() / 1000;
  let dtReal = nowSec - lastTime;
  lastTime = nowSec;

  if (dtReal > MAX_FRAME) dtReal = MAX_FRAME;
  if (dtReal < 0) dtReal = 0;
  elapsed += dtReal;

  const frameStart = performance.now();

  // input -> sim (steering)
  const mv = input.poll();
  sim.setPlayerInput(mv.moveX, mv.moveZ);
  updateUltAim();

  // Fixed-step simulation with backlog carry-over.
  // Never zero the accumulator on a slow frame: discarding real time dilates
  // every time-based ramp (notably the ult slow-mo). Instead run one merged
  // step when the backlog exceeds the cap — sim.step() clamps dt itself.
  accumulator += dtReal;
  let steps = 0;
  while (accumulator >= SIM_STEP && steps < MAX_STEPS) {
    sim.step(SIM_STEP);
    accumulator -= SIM_STEP;
    steps++;
  }
  if (accumulator >= SIM_STEP) {
    // budget exhausted: consume the whole backlog in a single clamped step
    sim.step(accumulator);
    accumulator = 0;
  }

  // drain events once per frame
  const events = sim.drainEvents();
  if (events) {
    playEvents(events);
    renderer3d.handleEvents(events);
  }

  // presentation
  renderer3d.update(dtReal, elapsed);
  renderer3d.render();
  ui.update(sim, input);

  // debug overlay (throttled to 4 Hz)
  if (ui.isDebugOn()) {
    fpsAccum += dtReal;
    fpsFrames++;
    debugAccum += dtReal;
    if (debugAccum >= 0.25) {
      debugAccum = 0;
      fpsValue = fpsFrames / Math.max(0.0001, fpsAccum);
      fpsAccum = 0;
      fpsFrames = 0;
      updateDebugText();
    }
  }

  const frameCost = performance.now() - frameStart;
  frameMsAvg = frameMsAvg * 0.92 + frameCost * 0.08;
}

// Debug readout — shared by the 4 Hz tick and the moment the overlay opens.
function updateDebugText() {
  const info = renderer3d.getInfo();
  const st = renderer3d._stats();
  ui.setDebugText(
    `fps   ${fpsValue.toFixed(0)}\n` +
    `ms    ${frameMsAvg.toFixed(2)}\n` +
    `calls ${info.calls}\n` +
    `tris  ${(info.triangles / 1000).toFixed(1)}k\n` +
    `geo   ${info.geometries}\n` +
    `tex   ${info.textures}\n` +
    `prog  ${info.programs}\n` +
    `part  ${st.particles}  ghost ${st.ghosts}  shock ${st.shocks}\n` +
    `ts    ${sim.state.timeScale.toFixed(2)}  tick ${sim.state.tick}`,
  );
}
ui.setDebugSampler(updateDebugText);

// kick off
renderer3d.resize();
requestAnimationFrame(frame);

// expose for manual debugging in console
window.__arena = { sim, renderer3d, audio, input, ui, restart };
