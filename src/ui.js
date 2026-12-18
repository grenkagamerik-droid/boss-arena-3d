// Minimal mobile HUD. Writes DOM only when values change, never per-frame reflow.
// Safe-area aware via CSS; this module only touches text/widths.

function fmt(n) {
  return String(Math.max(0, Math.round(n)));
}

export function createUI(dom) {
  const {
    heroHp, heroHpTxt,
    bossHp, bossHpTxt,
    bossStagger, phaseTxt, staggerTxt,
    bossCast, ultHint, ultBtn, dashBtn, attackBtn,
    banner, bannerH, bannerP, againBtn,
    debugEl, debugBtn,
  } = dom;

  const cache = {
    heroHp: -1, bossHp: -1, bossStagger: -1,
    phase: -1, staggerTxt: '', castKind: '',
    castProgress: -1, banner: '', ultReady: -1, ultAiming: -1,
    dashCool: -1, attackCool: -1,
  };

  let debugOn = false;

  function setBar(el, frac) {
    const w = Math.max(0, Math.min(1, frac)) * 100;
    return w.toFixed(1) + '%';
  }

  function update(sim, input) {
    const s = sim.state;
    const p = s.player;
    const b = s.boss;

    // hero HP
    const hp = Math.round(p.hp);
    if (hp !== cache.heroHp) {
      cache.heroHp = hp;
      if (heroHpTxt) heroHpTxt.textContent = fmt(hp);
      if (heroHp) heroHp.style.width = setBar(heroHp, p.hp / p.maxHp);
    }

    // boss HP
    const bhp = Math.round(b.hp);
    if (bhp !== cache.bossHp) {
      cache.bossHp = bhp;
      if (bossHpTxt) bossHpTxt.textContent = fmt(bhp);
      if (bossHp) bossHp.style.width = setBar(bossHp, b.hp / b.maxHp);
    }

    // stagger
    const st = Math.round((b.stagger / 100) * 100);
    if (st !== cache.bossStagger) {
      cache.bossStagger = st;
      if (bossStagger) bossStagger.style.width = setBar(bossStagger, b.stagger / 100);
    }

    // phase
    const phaseKey = b.stunned > 0 ? -b.phase : b.phase;
    if (phaseKey !== cache.phase) {
      cache.phase = phaseKey;
      if (phaseTxt) phaseTxt.textContent = b.stunned > 0 ? 'STAGGERED' : 'PHASE ' + b.phase;
    }

    const stTxt = b.stunned > 0 ? Math.ceil(b.stunned) + 's x1.85' : '';
    if (stTxt !== cache.staggerTxt) {
      cache.staggerTxt = stTxt;
      if (staggerTxt) staggerTxt.textContent = stTxt;
    }

    // boss cast bar
    const casting = b.state === 'telegraph' && b.attackKind;
    if (casting) {
      if (bossCast) bossCast.classList.remove('hidden');
      const kind = b.attackKind;
      if (kind !== cache.castKind) {
        cache.castKind = kind;
        const label = kind === 'cone' ? 'CONE SWING'
          : kind === 'charge' ? 'CHARGE'
            : kind === 'meteors' ? 'METEOR RAIN'
              : 'LASER SWEEP';
        const span = bossCast && bossCast.querySelector('span');
        if (span) span.textContent = label;
      }
      const prog = Math.round(b.telegraph * 100);
      if (prog !== cache.castProgress) {
        cache.castProgress = prog;
        const bar = bossCast && bossCast.querySelector('i');
        if (bar) bar.style.transform = `scaleX(${(b.telegraph).toFixed(3)})`;
      }
    } else {
      if (cache.castKind !== '') {
        cache.castKind = '';
        cache.castProgress = -1;
        if (bossCast) bossCast.classList.add('hidden');
      }
    }

    // ult button state
    const ready = p.ultCooldown <= 0 && s.status === 'playing' ? 1 : 0;
    if (ready !== cache.ultReady) {
      cache.ultReady = ready;
      if (ultBtn) ultBtn.classList.toggle('ready', ready === 1);
    }
    const aiming = p.ultCharging ? 1 : 0;
    if (aiming !== cache.ultAiming) {
      cache.ultAiming = aiming;
      if (ultBtn) ultBtn.classList.toggle('aiming', aiming === 1);
      if (ultHint) ultHint.classList.toggle('hidden', aiming === 0);
    }

    // cooldown dimming
    const dashCool = p.dashCd > 0 ? 1 : 0;
    if (dashCool !== cache.dashCool) {
      cache.dashCool = dashCool;
      if (dashBtn) dashBtn.classList.toggle('cool', dashCool === 1);
    }
    const atkCool = p.attackPhase !== 'idle' ? 1 : 0;
    if (atkCool !== cache.attackCool) {
      cache.attackCool = atkCool;
      if (attackBtn) attackBtn.classList.toggle('cool', atkCool === 1);
    }

    // banner
    const wantBanner = s.status === 'playing' ? '' : s.status;
    if (wantBanner !== cache.banner) {
      cache.banner = wantBanner;
      if (wantBanner === '') {
        if (banner) banner.classList.add('hidden');
      } else {
        if (banner) banner.classList.remove('hidden');
        if (bannerH) bannerH.textContent = wantBanner === 'won' ? 'VICTORY' : 'DEFEAT';
        if (bannerP) {
          bannerP.textContent = wantBanner === 'won'
            ? `HITS ${s.stats.hits} · ULTS ${s.stats.ults} · DASHES ${s.stats.dashes}`
            : 'THE ARENA CLAIMS YOU';
        }
      }
    }
  }

  function setDebugText(text) {
    if (!debugEl) return;
    debugEl.textContent = text;
  }

  let onOpen = null;

  function toggleDebug() {
    debugOn = !debugOn;
    if (debugEl) debugEl.classList.toggle('hidden', !debugOn);
    if (debugOn && onOpen) onOpen();
    return debugOn;
  }

  // main.js supplies the sampler so the overlay has text the moment it opens
  function setDebugSampler(fn) { onOpen = fn; }

  function isDebugOn() { return debugOn; }

  function onRetry(fn) {
    if (againBtn) {
      againBtn.addEventListener('click', (e) => {
        e.preventDefault();
        fn();
      });
    }
  }

  return { update, setDebugText, toggleDebug, isDebugOn, onRetry, setDebugSampler };
}

export default createUI;
