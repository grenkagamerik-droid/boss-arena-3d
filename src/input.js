// Touch + keyboard/mouse input. Normalized output, no DOM knowledge in sim.
// Joystick appears under the left thumb anywhere on the left half.
// Ult: press-and-hold to aim, drag to steer, release to fire.

export function createInput(canvas, dom, handlers) {
  const {
    onDash, onAttack, onUltStart, onUltAim, onUltRelease,
    onAnyInput, debugToggle,
  } = handlers;

  const stickZone = dom.stickZone;
  const stickBase = dom.stickBase;
  const stickKnob = dom.stickKnob;
  const dashBtn = dom.dashBtn;
  const attackBtn = dom.attackBtn;
  const ultBtn = dom.ultBtn;
  const debugBtn = dom.debugBtn;

  const state = {
    moveX: 0, moveZ: 0,
    joystickId: null,
    joystickOrigin: { x: 0, y: 0 },
    ultAiming: false,
    ultPointerId: null,
    ultScreenX: 0, ultScreenY: 0,
    isTouch: false,
  };

  const JOY_RADIUS = 62;
  const DEADZONE = 0.12;

  // Convert screen coords → normalized move vector (y down → z forward)
  function setStick(dx, dy) {
    const len = Math.hypot(dx, dy);
    if (len < DEADZONE * JOY_RADIUS) {
      state.moveX = 0;
      state.moveZ = 0;
    } else {
      const clamped = Math.min(len, JOY_RADIUS);
      const nx = (dx / len) * (clamped / JOY_RADIUS);
      const ny = (dy / len) * (clamped / JOY_RADIUS);
      state.moveX = nx;
      state.moveZ = ny;
    }
    // knob visual
    const kl = Math.hypot(dx, dy);
    const kd = Math.min(kl, JOY_RADIUS);
    const kx = kl > 0.001 ? (dx / kl) * kd : 0;
    const ky = kl > 0.001 ? (dy / kl) * kd : 0;
    stickKnob.style.transform = `translate(${kx}px, ${ky}px)`;
  }

  function showStick(x, y) {
    state.joystickOrigin.x = x;
    state.joystickOrigin.y = y;
    stickBase.style.left = x + 'px';
    stickBase.style.top = y + 'px';
    stickBase.classList.remove('hidden');
    stickKnob.style.transform = 'translate(0px, 0px)';
  }

  function hideStick() {
    stickBase.classList.add('hidden');
    stickKnob.style.transform = 'translate(0px, 0px)';
    state.moveX = 0;
    state.moveZ = 0;
  }

  // ---- touch handling on the stick zone ----------------------------------
  function onStickTouchStart(e) {
    state.isTouch = true;
    if (onAnyInput) onAnyInput();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      // Only claim a touch on the left 60% of the screen and if we don't have one
      if (state.joystickId === null && t.clientX < window.innerWidth * 0.62) {
        state.joystickId = t.identifier;
        showStick(t.clientX, t.clientY);
        e.preventDefault();
        return;
      }
    }
  }

  function onStickTouchMove(e) {
    if (state.joystickId === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === state.joystickId) {
        setStick(t.clientX - state.joystickOrigin.x, t.clientY - state.joystickOrigin.y);
        e.preventDefault();
        return;
      }
    }
  }

  function onStickTouchEnd(e) {
    if (state.joystickId === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === state.joystickId) {
        state.joystickId = null;
        hideStick();
        e.preventDefault();
        return;
      }
    }
  }

  if (stickZone) {
    stickZone.addEventListener('touchstart', onStickTouchStart, { passive: false });
    stickZone.addEventListener('touchmove', onStickTouchMove, { passive: false });
    stickZone.addEventListener('touchend', onStickTouchEnd, { passive: false });
    stickZone.addEventListener('touchcancel', onStickTouchEnd, { passive: false });
  }

  // ---- action buttons ----------------------------------------------------
  function bindPress(el, onDown, onUp) {
    if (!el) return;
    // touch
    el.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (onAnyInput) onAnyInput();
      if (onDown) onDown(e);
    }, { passive: false });
    el.addEventListener('touchend', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (onUp) onUp(e);
    }, { passive: false });
    el.addEventListener('touchcancel', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (onUp) onUp(e);
    }, { passive: false });
    // mouse (desktop)
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (onAnyInput) onAnyInput();
      if (onDown) onDown(e);
    });
    el.addEventListener('mouseup', (e) => {
      e.preventDefault();
      if (onUp) onUp(e);
    });
    el.addEventListener('mouseleave', (e) => {
      if (onUp) onUp(e);
    });
  }

  bindPress(dashBtn, () => onDash && onDash());
  bindPress(attackBtn, () => onAttack && onAttack());

  // ult: hold to aim, release to fire
  bindPress(ultBtn, (e) => {
    state.ultAiming = true;
    if (e && e.touches && e.touches[0]) {
      state.ultScreenX = e.touches[0].clientX;
      state.ultScreenY = e.touches[0].clientY;
    }
    if (onUltStart) onUltStart();
  }, () => {
    if (state.ultAiming) {
      state.ultAiming = false;
      if (onUltRelease) onUltRelease();
    }
  });

  if (debugBtn) {
    debugBtn.addEventListener('click', (e) => {
      e.preventDefault();
      if (onAnyInput) onAnyInput();
      if (debugToggle) debugToggle();
    });
  }

  // ---- keyboard / mouse aiming (PC) --------------------------------------
  const keys = Object.create(null);

  function onKeyDown(e) {
    if (onAnyInput) onAnyInput();
    const k = e.key.toLowerCase();
    keys[k] = true;
    if (k === ' ' || k === 'shift') { e.preventDefault(); }
    if (k === 'f') { if (onDash) onDash(); }
    if (k === ' ') { if (onAttack) onAttack(); }
    if (k === 'q') {
      if (!state.ultAiming) {
        state.ultAiming = true;
        if (onUltStart) onUltStart();
      }
    }
    if (k === 'escape' && state.ultAiming) {
      state.ultAiming = false;
      if (onUltRelease) onUltRelease();
    }
    if (k === '`') { if (debugToggle) debugToggle(); }
  }

  function onKeyUp(e) {
    const k = e.key.toLowerCase();
    keys[k] = false;
    if (k === 'q' && state.ultAiming) {
      state.ultAiming = false;
      if (onUltRelease) onUltRelease();
    }
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  // mouse aims the ult when charging on desktop
  if (canvas) {
    canvas.addEventListener('mousemove', (e) => {
      if (state.ultAiming) {
        state.ultScreenX = e.clientX;
        state.ultScreenY = e.clientY;
      }
    });
  }

  // ---- per-frame poll ----------------------------------------------------
  let lastMoveX = 0;
  let lastMoveZ = 0;

  function poll() {
    // keyboard overrides joystick when present
    let mx = state.moveX;
    let mz = state.moveZ;
    let kx = 0, kz = 0;
    if (keys['w'] || keys['arrowup']) kz -= 1;
    if (keys['s'] || keys['arrowdown']) kz += 1;
    if (keys['a'] || keys['arrowleft']) kx -= 1;
    if (keys['d'] || keys['arrowright']) kx += 1;
    if (kx !== 0 || kz !== 0) {
      const l = Math.hypot(kx, kz) || 1;
      mx = kx / l;
      mz = kz / l;
    }
    lastMoveX = mx;
    lastMoveZ = mz;
    return { moveX: mx, moveZ: mz };
  }

  function isUltAiming() { return state.ultAiming; }
  function getUltScreen() { return { x: state.ultScreenX, y: state.ultScreenY }; }
  function getState() { return state; }

  function dispose() {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
  }

  return { poll, isUltAiming, getUltScreen, getState, dispose, getMove: () => ({ x: lastMoveX, z: lastMoveZ }) };
}

export default createInput;
