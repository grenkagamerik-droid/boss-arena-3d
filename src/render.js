// Three.js presentation layer. Reads sim state, never writes it.
// Zero allocations inside update()/render(): all scratch objects pre-created.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ARENA_RADIUS, PLAYER_RADIUS, BOSS_RADIUS } from './sim.js';

const MAX_PARTICLES = 700;
const MAX_TRAILS = 90;
const MAX_SHOCKWAVES = 24;
const MAX_METEOR_VIS = 6;
const MAX_COLUMNS = 16;

const ARENA_FLOOR = 0.0;

function lerp(a, b, t) { return a + (b - a) * t; }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export function createRenderer(canvas, sim) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false,
    stencil: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x05070d);
  scene.fog = new THREE.FogExp2(0x070b16, 0.017);

  // ---- IBL -------------------------------------------------------------
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const roomEnv = new RoomEnvironment();
  const envRT = pmrem.fromScene(roomEnv, 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.55;
  roomEnv.dispose();
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.1, 260);
  const cameraBase = new THREE.Vector3(0, 30, 30);
  const cameraTarget = new THREE.Vector3(0, 0, 0);
  const camPos = new THREE.Vector3(0, 30, 30);
  const camLook = new THREE.Vector3(0, 0, 0);

  // ---- lights ----------------------------------------------------------
  const hemi = new THREE.HemisphereLight(0x88bbff, 0x0a1020, 0.85);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xbfe6ff, 2.1);
  key.position.set(16, 30, 12);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 2;
  key.shadow.camera.far = 90;
  key.shadow.camera.left = -34;
  key.shadow.camera.right = 34;
  key.shadow.camera.top = 34;
  key.shadow.camera.bottom = -34;
  key.shadow.bias = -0.0009;
  key.shadow.normalBias = 0.02;
  scene.add(key);

  const rimA = new THREE.PointLight(0x33eeff, 60, 60, 2);
  rimA.position.set(-14, 9, -14);
  scene.add(rimA);
  const rimB = new THREE.PointLight(0x9a6bff, 55, 60, 2);
  rimB.position.set(15, 9, -10);
  scene.add(rimB);

  // ---- shared material factory ----------------------------------------
  const matStone = new THREE.MeshStandardMaterial({
    color: 0x2a3247, roughness: 0.62, metalness: 0.18,
  });
  const matStoneDark = new THREE.MeshStandardMaterial({
    color: 0x141a28, roughness: 0.7, metalness: 0.25,
  });
  const matMetal = new THREE.MeshStandardMaterial({
    color: 0x8fa6c4, roughness: 0.28, metalness: 1.0,
  });
  const matNeonCyan = new THREE.MeshStandardMaterial({
    color: 0x081a22, emissive: 0x35e2ff, emissiveIntensity: 2.6,
    roughness: 0.3, metalness: 0.4,
  });
  const matNeonViolet = new THREE.MeshStandardMaterial({
    color: 0x120a22, emissive: 0x8b5bff, emissiveIntensity: 2.2,
    roughness: 0.3, metalness: 0.4,
  });
  const matNeonRed = new THREE.MeshStandardMaterial({
    color: 0x22060c, emissive: 0xff2f5e, emissiveIntensity: 2.4,
    roughness: 0.35, metalness: 0.3,
  });
  const matHeroBody = new THREE.MeshStandardMaterial({
    color: 0x16324f, roughness: 0.35, metalness: 0.85,
  });
  const matHeroAccent = new THREE.MeshStandardMaterial({
    color: 0x0a1b26, emissive: 0x2ef2c5, emissiveIntensity: 1.9,
    roughness: 0.3, metalness: 0.5,
  });
  const matBossShell = new THREE.MeshStandardMaterial({
    color: 0x241a2e, roughness: 0.45, metalness: 0.9,
  });
  const matBossCore = new THREE.MeshStandardMaterial({
    color: 0x2a0410, emissive: 0xff3366, emissiveIntensity: 2.8,
    roughness: 0.25, metalness: 0.4,
  });

  // ---- arena -----------------------------------------------------------
  const arenaGroup = new THREE.Group();
  scene.add(arenaGroup);

  const floorGeo = new THREE.CylinderGeometry(ARENA_RADIUS, ARENA_RADIUS * 0.985, 1.1, 72, 1, false);
  const floor = new THREE.Mesh(floorGeo, matStone);
  floor.position.y = ARENA_FLOOR - 0.56;
  floor.receiveShadow = true;
  arenaGroup.add(floor);

  // decorative concentric rings on the floor
  const ringGeo = new THREE.TorusGeometry(1, 0.055, 6, 96);
  for (let i = 0; i < 4; i++) {
    const r = 7.5 + i * 5.2;
    const ring = new THREE.Mesh(ringGeo, matNeonCyan.clone());
    ring.material.emissiveIntensity = 0.9 - i * 0.12;
    ring.rotation.x = Math.PI / 2;
    ring.scale.setScalar(r);
    ring.position.y = ARENA_FLOOR + 0.012;
    arenaGroup.add(ring);
  }

  // center glyph
  const glyph = new THREE.Mesh(
    new THREE.RingGeometry(2.6, 3.4, 6, 1),
    new THREE.MeshStandardMaterial({
      color: 0x0a1620, emissive: 0x1f8ea8, emissiveIntensity: 1.2,
      roughness: 0.4, metalness: 0.6, side: THREE.DoubleSide,
    }),
  );
  glyph.rotation.x = -Math.PI / 2;
  glyph.position.y = ARENA_FLOOR + 0.02;
  arenaGroup.add(glyph);

  // outer wall
  const wallGeo = new THREE.CylinderGeometry(ARENA_RADIUS + 0.7, ARENA_RADIUS + 0.7, 5.2, 72, 1, true);
  const wall = new THREE.Mesh(wallGeo, matStoneDark.clone());
  wall.material.side = THREE.DoubleSide;
  wall.position.y = ARENA_FLOOR + 2.6;
  arenaGroup.add(wall);

  // columns around the rim (instanced-styled via shared geometry, few draw calls each)
  const colGeo = new THREE.CylinderGeometry(0.85, 1.15, 9, 10, 1);
  const colCapGeo = new THREE.CylinderGeometry(1.35, 1.35, 0.7, 10, 1);
  const colGlowGeo = new THREE.TorusGeometry(0.95, 0.09, 5, 14);
  const columns = [];
  for (let i = 0; i < MAX_COLUMNS; i++) {
    const a = (i / MAX_COLUMNS) * Math.PI * 2;
    const r = ARENA_RADIUS + 1.6;
    const g = new THREE.Group();
    g.position.set(Math.cos(a) * r, ARENA_FLOOR, Math.sin(a) * r);
    const shaft = new THREE.Mesh(colGeo, matStone);
    shaft.position.y = 4.5;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    g.add(shaft);
    const cap = new THREE.Mesh(colCapGeo, matStoneDark);
    cap.position.y = 9.1;
    cap.castShadow = true;
    g.add(cap);
    const glowMat = (i % 3 === 0) ? matNeonViolet : matNeonCyan;
    const glow = new THREE.Mesh(colGlowGeo, glowMat);
    glow.rotation.x = Math.PI / 2;
    glow.position.y = 8.1;
    g.add(glow);
    columns.push(g);
    arenaGroup.add(g);
  }

  // distant backdrop pillars for depth
  const backGeo = new THREE.BoxGeometry(3, 26, 3);
  const backMat = new THREE.MeshStandardMaterial({ color: 0x0d1220, roughness: 0.9, metalness: 0.1 });
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.31;
    const r = ARENA_RADIUS + 12;
    const m = new THREE.Mesh(backGeo, backMat);
    m.position.set(Math.cos(a) * r, 10, Math.sin(a) * r);
    m.rotation.y = -a;
    scene.add(m);
  }

  // ---- hero model ------------------------------------------------------
  const hero = {
    root: new THREE.Group(),
    body: new THREE.Group(),
    torso: null,
    head: null,
    armL: new THREE.Group(),
    armR: new THREE.Group(),
    blade: null,
    legs: [],
  };

  {
    const root = hero.root;
    const body = hero.body;
    root.add(body);

    // pelvis
    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.55, 0.75), matHeroBody);
    pelvis.position.y = 1.05;
    pelvis.castShadow = true;
    body.add(pelvis);

    // torso — tapered
    const torsoGeo = new THREE.CylinderGeometry(0.72, 0.95, 1.45, 8, 1);
    const torso = new THREE.Mesh(torsoGeo, matHeroBody);
    torso.position.y = 2.02;
    torso.castShadow = true;
    body.add(torso);
    hero.torso = torso;

    // chest core light
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), matHeroAccent);
    core.position.set(0, 2.18, 0.72);
    body.add(core);
    hero.core = core;

    // shoulders
    const shGeo = new THREE.SphereGeometry(0.42, 10, 8);
    for (const sx of [-1, 1]) {
      const sh = new THREE.Mesh(shGeo, matHeroBody);
      sh.position.set(sx * 0.82, 2.5, 0);
      sh.castShadow = true;
      body.add(sh);
    }

    // head
    const headGeo = new THREE.IcosahedronGeometry(0.42, 1);
    const head = new THREE.Mesh(headGeo, matMetal);
    head.position.y = 3.05;
    head.castShadow = true;
    body.add(head);
    hero.head = head;

    // visor
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, 0.14), matHeroAccent);
    visor.position.set(0, 3.06, 0.36);
    body.add(visor);

    // arms
    const armGeo = new THREE.CapsuleGeometry(0.2, 0.85, 4, 8);
    for (const [sign, grp] of [[-1, hero.armL], [1, hero.armR]]) {
      grp.position.set(sign * 0.86, 2.42, 0);
      const upper = new THREE.Mesh(armGeo, matHeroBody);
      upper.position.y = -0.55;
      upper.castShadow = true;
      grp.add(upper);
      const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.55, 4, 8), matHeroAccent);
      fore.position.set(0, -1.32, 0.12);
      grp.add(fore);
      body.add(grp);
    }

    // blade on right hand (energy saber)
    const bladeGeo = new THREE.BoxGeometry(0.11, 1.9, 0.11);
    const blade = new THREE.Mesh(bladeGeo, new THREE.MeshStandardMaterial({
      color: 0x0affd0, emissive: 0x2ef2c5, emissiveIntensity: 3.4,
      roughness: 0.2, metalness: 0.6,
    }));
    blade.position.set(0, -2.1, 0.3);
    hero.armR.add(blade);
    hero.blade = blade;

    // legs
    const legGeo = new THREE.CapsuleGeometry(0.24, 0.85, 4, 8);
    for (const sx of [-1, 1]) {
      const leg = new THREE.Group();
      leg.position.set(sx * 0.32, 0.9, 0);
      const thigh = new THREE.Mesh(legGeo, matHeroBody);
      thigh.position.y = -0.6;
      thigh.castShadow = true;
      leg.add(thigh);
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.3, 0.62), matMetal);
      boot.position.set(0, -1.22, 0.1);
      leg.add(boot);
      body.add(leg);
      hero.legs.push(leg);
    }

    // cape-ish back plate
    const cape = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.2, 0.08), matNeonViolet);
    cape.position.set(0, 2.05, -0.62);
    cape.rotation.x = -0.12;
    body.add(cape);
    hero.cape = cape;

    root.position.set(sim.state.player.x, 0, sim.state.player.z);
  }
  scene.add(hero.root);

  // hero ground ring (reads as "player marker")
  const heroRing = new THREE.Mesh(
    new THREE.RingGeometry(0.95, 1.18, 32),
    new THREE.MeshBasicMaterial({ color: 0x2ef2c5, transparent: true, opacity: 0.5, side: THREE.DoubleSide }),
  );
  heroRing.rotation.x = -Math.PI / 2;
  heroRing.position.y = ARENA_FLOOR + 0.03;
  scene.add(heroRing);

  // ---- boss model ------------------------------------------------------
  const boss = {
    root: new THREE.Group(),
    body: new THREE.Group(),
    torso: null,
    head: null,
    arms: [],
    crown: [],
    core: null,
  };

  {
    const root = boss.root;
    const body = boss.body;
    root.add(body);

    // lower body — heavy
    const hips = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 2.0, 1.3, 10, 1), matBossShell);
    hips.position.y = 1.7;
    hips.castShadow = true;
    body.add(hips);

    // chest — wide tapered
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 1.55, 2.3, 10, 1), matBossShell);
    chest.position.y = 3.4;
    chest.castShadow = true;
    body.add(chest);
    boss.torso = chest;

    // chest core
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.62, 1), matBossCore);
    core.position.set(0, 3.55, 1.5);
    body.add(core);
    boss.core = core;

    // head
    const head = new THREE.Mesh(new THREE.DodecahedronGeometry(0.72, 0), matBossShell);
    head.position.y = 5.15;
    head.castShadow = true;
    body.add(head);
    boss.head = head;

    // eyes
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), matNeonRed);
      eye.position.set(sx * 0.26, 5.22, 0.6);
      body.add(eye);
    }

    // crown spikes
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.9, 5), matNeonRed);
      spike.position.set(Math.cos(a) * 0.5, 5.8, Math.sin(a) * 0.5);
      spike.rotation.z = Math.cos(a) * 0.35;
      spike.rotation.x = -Math.sin(a) * 0.35;
      body.add(spike);
      boss.crown.push(spike);
    }

    // arms — big, jointed
    const upperGeo = new THREE.CapsuleGeometry(0.42, 1.4, 4, 8);
    const foreGeo = new THREE.CapsuleGeometry(0.36, 1.2, 4, 8);
    for (const sx of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(sx * 2.15, 4.1, 0);
      const upper = new THREE.Mesh(upperGeo, matBossShell);
      upper.position.y = -0.9;
      upper.castShadow = true;
      arm.add(upper);
      const fore = new THREE.Mesh(foreGeo, matBossShell);
      fore.position.set(sx * 0.18, -2.0, 0.22);
      fore.castShadow = true;
      arm.add(fore);
      // claw
      const claw = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.0, 6), matNeonRed);
      claw.position.set(sx * 0.28, -2.95, 0.34);
      claw.rotation.x = Math.PI;
      arm.add(claw);
      body.add(arm);
      boss.arms.push(arm);
    }

    // shoulder pads
    for (const sx of [-1, 1]) {
      const pad = new THREE.Mesh(new THREE.SphereGeometry(0.95, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.6), matBossShell);
      pad.position.set(sx * 2.3, 4.6, 0);
      pad.castShadow = true;
      body.add(pad);
      const padGlow = new THREE.Mesh(new THREE.TorusGeometry(0.7, 0.08, 5, 16), matNeonRed);
      padGlow.position.set(sx * 2.3, 4.75, 0);
      padGlow.rotation.x = Math.PI / 2;
      body.add(padGlow);
    }

    // back spikes
    for (let i = 0; i < 4; i++) {
      const sp = new THREE.Mesh(new THREE.ConeGeometry(0.3, 1.4, 5), matBossShell);
      sp.position.set(0, 4.3 - i * 0.62, -1.1 - i * 0.16);
      sp.rotation.x = -0.55;
      sp.castShadow = true;
      body.add(sp);
    }

    root.position.set(sim.state.boss.x, 0, sim.state.boss.z);
  }
  scene.add(boss.root);

  // boss shadow disc
  const bossRing = new THREE.Mesh(
    new THREE.RingGeometry(BOSS_RADIUS * 0.92, BOSS_RADIUS * 1.12, 40),
    new THREE.MeshBasicMaterial({ color: 0xff3366, transparent: true, opacity: 0.42, side: THREE.DoubleSide }),
  );
  bossRing.rotation.x = -Math.PI / 2;
  bossRing.position.y = ARENA_FLOOR + 0.03;
  scene.add(bossRing);

  // ---- telegraphs (all preallocated) -----------------------------------
  // cone
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xff3355, transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false,
  });
  const coneTelegraph = new THREE.Mesh(new THREE.CircleGeometry(1, 28, -0.62, 1.24), coneMat);
  coneTelegraph.rotation.x = -Math.PI / 2;
  coneTelegraph.position.y = ARENA_FLOOR + 0.05;
  coneTelegraph.visible = false;
  scene.add(coneTelegraph);

  // charge lane
  const chargeMat = new THREE.MeshBasicMaterial({
    color: 0xff8844, transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false,
  });
  const chargeTelegraph = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), chargeMat);
  chargeTelegraph.rotation.x = -Math.PI / 2;
  chargeTelegraph.position.y = ARENA_FLOOR + 0.05;
  chargeTelegraph.visible = false;
  scene.add(chargeTelegraph);

  // laser sweep
  const laserMat = new THREE.MeshBasicMaterial({
    color: 0xff2266, transparent: true, opacity: 0.0, side: THREE.DoubleSide, depthWrite: false,
  });
  const laserTelegraph = new THREE.Mesh(new THREE.RingGeometry(0.1, 1, 40, 1, 0, Math.PI * 2 - 1.0), laserMat);
  laserTelegraph.rotation.x = -Math.PI / 2;
  laserTelegraph.position.y = ARENA_FLOOR + 0.05;
  laserTelegraph.visible = false;
  scene.add(laserTelegraph);

  // meteor markers (pooled)
  const meteorMarkers = [];
  const meteorMarkerGeo = new THREE.RingGeometry(0.82, 1, 28);
  const meteorInnerGeo = new THREE.CircleGeometry(1, 24);
  for (let i = 0; i < MAX_METEOR_VIS; i++) {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(meteorMarkerGeo, new THREE.MeshBasicMaterial({
      color: 0xff5522, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false,
    }));
    ring.rotation.x = -Math.PI / 2;
    const inner = new THREE.Mesh(meteorInnerGeo, new THREE.MeshBasicMaterial({
      color: 0xffaa33, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false,
    }));
    inner.rotation.x = -Math.PI / 2;
    g.add(ring, inner);
    g.position.y = ARENA_FLOOR + 0.045;
    g.visible = false;
    g.userData.ring = ring;
    g.userData.inner = inner;
    scene.add(g);
    meteorMarkers.push(g);
  }

  // falling meteor bodies (pooled)
  const meteorBodies = [];
  const meteorBodyGeo = new THREE.IcosahedronGeometry(1, 1);
  for (let i = 0; i < MAX_METEOR_VIS; i++) {
    const m = new THREE.Mesh(meteorBodyGeo, new THREE.MeshStandardMaterial({
      color: 0x3a0a06, emissive: 0xff5522, emissiveIntensity: 2.2, roughness: 0.5, metalness: 0.3,
    }));
    m.visible = false;
    m.castShadow = false;
    scene.add(m);
    meteorBodies.push(m);
  }

  // ---- ult indicator ---------------------------------------------------
  const ultGroup = new THREE.Group();
  ultGroup.visible = false;
  scene.add(ultGroup);

  const ultZoneMat = new THREE.MeshBasicMaterial({
    color: 0x47e6ff, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false,
  });
  const ultZone = new THREE.Mesh(new THREE.CircleGeometry(1, 48), ultZoneMat);
  ultZone.rotation.x = -Math.PI / 2;
  ultZone.position.y = ARENA_FLOOR + 0.06;
  ultGroup.add(ultZone);

  const ultRingMat = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false,
  });
  const ultZoneRing = new THREE.Mesh(new THREE.RingGeometry(0.94, 1.0, 56), ultRingMat);
  ultZoneRing.rotation.x = -Math.PI / 2;
  ultZoneRing.position.y = ARENA_FLOOR + 0.062;
  ultGroup.add(ultZoneRing);

  // aiming beam from hero to target
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0x47e6ff, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false,
  });
  const aimBeam = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), beamMat);
  aimBeam.rotation.x = -Math.PI / 2;
  aimBeam.position.y = ARENA_FLOOR + 0.055;
  ultGroup.add(aimBeam);

  // ---- instanced particle pool ----------------------------------------
  const partGeo = new THREE.IcosahedronGeometry(0.16, 0);
  const partMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 2.4,
    roughness: 0.35, metalness: 0.2, transparent: true, opacity: 1,
  });
  const particles = new THREE.InstancedMesh(partGeo, partMat, MAX_PARTICLES);
  particles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  particles.frustumCulled = false;
  const pColor = new Float32Array(MAX_PARTICLES * 3);
  particles.instanceColor = new THREE.InstancedBufferAttribute(pColor, 3);
  particles.instanceColor.setUsage(THREE.DynamicDrawUsage);
  scene.add(particles);

  // particle pool data (SoA-ish plain arrays, preallocated)
  const pPos = new Float32Array(MAX_PARTICLES * 3);
  const pVel = new Float32Array(MAX_PARTICLES * 3);
  const pCol = new Float32Array(MAX_PARTICLES * 3);
  const pLife = new Float32Array(MAX_PARTICLES);
  const pMax = new Float32Array(MAX_PARTICLES);
  const pSize = new Float32Array(MAX_PARTICLES);
  const pGrav = new Float32Array(MAX_PARTICLES);
  let pCursor = 0;
  const _m4 = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _v3 = new THREE.Vector3();
  const _s3 = new THREE.Vector3();
  const _euler = new THREE.Euler();

  function spawnParticle(x, y, z, vx, vy, vz, r, g, b, life, size, grav) {
    const i = pCursor;
    pCursor = (pCursor + 1) % MAX_PARTICLES;
    const i3 = i * 3;
    pPos[i3] = x; pPos[i3 + 1] = y; pPos[i3 + 2] = z;
    pVel[i3] = vx; pVel[i3 + 1] = vy; pVel[i3 + 2] = vz;
    pCol[i3] = r; pCol[i3 + 1] = g; pCol[i3 + 2] = b;
    pLife[i] = life; pMax[i] = life;
    pSize[i] = size;
    pGrav[i] = grav;
  }

  // ---- instanced dash ghosts ------------------------------------------
  const ghostGeo = new THREE.CapsuleGeometry(0.42, 1.6, 4, 10);
  const ghostMat = new THREE.MeshStandardMaterial({
    color: 0x2ef2c5, emissive: 0x2ef2c5, emissiveIntensity: 1.6,
    transparent: true, opacity: 0.42, roughness: 0.4, metalness: 0.3, depthWrite: false,
  });
  const ghosts = new THREE.InstancedMesh(ghostGeo, ghostMat, MAX_TRAILS);
  ghosts.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  ghosts.frustumCulled = false;
  ghosts.count = 0;
  scene.add(ghosts);
  const ghostData = [];
  for (let i = 0; i < MAX_TRAILS; i++) {
    ghostData.push({ x: 0, z: 0, y: 0, life: 0, max: 1, facing: 0, scale: 1 });
  }

  // ---- instanced shockwave rings --------------------------------------
  const shockGeo = new THREE.RingGeometry(0.86, 1.0, 48);
  const shockMat = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false,
  });
  const shockwaves = new THREE.InstancedMesh(shockGeo, shockMat, MAX_SHOCKWAVES);
  shockwaves.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shockwaves.frustumCulled = false;
  shockwaves.count = 0;
  scene.add(shockwaves);
  const shockColors = new Float32Array(MAX_SHOCKWAVES * 3);
  shockwaves.instanceColor = new THREE.InstancedBufferAttribute(shockColors, 3);
  shockwaves.instanceColor.setUsage(THREE.DynamicDrawUsage);
  const shockData = [];
  for (let i = 0; i < MAX_SHOCKWAVES; i++) shockData.push({ x: 0, z: 0, r: 0, maxR: 1, life: 0, maxLife: 1, cr: 1, cg: 1, cb: 1 });
  let shockCount = 0;

  function spawnShock(x, z, maxR, color, life) {
    if (shockCount >= MAX_SHOCKWAVES) return;
    const d = shockData[shockCount];
    d.x = x; d.z = z; d.r = 0.2; d.maxR = maxR;
    d.life = life; d.maxLife = life;
    d.cr = color.r; d.cg = color.g; d.cb = color.b;
    shockCount++;
  }

  const COL_CYAN = new THREE.Color(0x47e6ff);
  const COL_WHITE = new THREE.Color(0xffffff);
  const COL_AMBER = new THREE.Color(0xffb347);
  const COL_RED = new THREE.Color(0xff3355);
  const COL_VIOLET = new THREE.Color(0x9a6bff);
  const COL_GREEN = new THREE.Color(0x2ef2c5);

  // ---- camera shake / fov state ---------------------------------------
  let shake = 0;
  let shakeDecay = 4.5;
  let fovTarget = 52;
  const _camOffset = new THREE.Vector3();
  let ultZoom = 0;

  // ---- light streak behind hero during dash/laser ----------------------
  // (handled via particles + ghosts to keep draw calls low)

  // ---- resize ----------------------------------------------------------
  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 120), { passive: true });

  // ---- event reactions -------------------------------------------------
  function handleEvents(events) {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const p = sim.state.player;
      const b = sim.state.boss;
      switch (ev.type) {
        case 'hit': {
          shake = Math.max(shake, 0.55);
          for (let k = 0; k < 12; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 2.5 + Math.random() * 5;
            spawnParticle(b.x, 2.6 + Math.random() * 1.6, b.z,
              Math.sin(a) * sp, 1 + Math.random() * 4, Math.cos(a) * sp,
              0.4, 1.0, 0.85, 0.35 + Math.random() * 0.2, 1, -9);
          }
          break;
        }
        case 'ultHit': {
          shake = Math.max(shake, 1.2);
          for (let k = 0; k < 40; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 5 + Math.random() * 12;
            spawnParticle(sim.state.ult.x, 1 + Math.random() * 3, sim.state.ult.z,
              Math.sin(a) * sp, 3 + Math.random() * 9, Math.cos(a) * sp,
              0.6, 0.95, 1.0, 0.5 + Math.random() * 0.5, 1.6, -10);
          }
          spawnShock(sim.state.ult.x, sim.state.ult.z, 12, COL_WHITE, 0.6);
          spawnShock(sim.state.ult.x, sim.state.ult.z, 8.5, COL_CYAN, 0.75);
          break;
        }
        case 'ultCharge': {
          for (let k = 0; k < 18; k++) {
            const a = Math.random() * Math.PI * 2;
            const r = 2 + Math.random() * 8;
            spawnParticle(p.x + Math.sin(a) * r, 0.3 + Math.random() * 1.6, p.z + Math.cos(a) * r,
              0, 1 + Math.random() * 2.5, 0, 0.35, 0.95, 1.0, 0.7, 0.9, 0.6);
          }
          break;
        }
        case 'ultRelease': {
          shake = Math.max(shake, 0.9);
          break;
        }
        case 'dash': {
          for (let k = 0; k < 8; k++) {
            spawnParticle(p.x, 0.4 + Math.random() * 1.8, p.z,
              (Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3,
              0.2, 1.0, 0.85, 0.4, 1, 0);
          }
          break;
        }
        case 'bossSlam': {
          shake = Math.max(shake, 0.8);
          spawnShock(b.x, b.z, 15, COL_RED, 0.65);
          for (let k = 0; k < 16; k++) {
            const a = Math.random() * Math.PI * 2;
            spawnParticle(b.x + Math.sin(a) * 2, 0.4, b.z + Math.cos(a) * 2,
              Math.sin(a) * 6, 1 + Math.random() * 3, Math.cos(a) * 6,
              1.0, 0.3, 0.35, 0.5, 1.2, -7);
          }
          break;
        }
        case 'bossCharge': {
          shake = Math.max(shake, 1.0);
          spawnShock(b.x, b.z, 7, COL_RED, 0.5);
          break;
        }
        case 'bossLaser': {
          shake = Math.max(shake, 0.55);
          break;
        }
        case 'meteorImpact': {
          const d = ev.d;
          if (d) {
            shake = Math.max(shake, 0.6);
            spawnShock(d.x, d.z, 5, COL_AMBER, 0.55);
            for (let k = 0; k < 14; k++) {
              const a = Math.random() * Math.PI * 2;
              const sp = 3 + Math.random() * 7;
              spawnParticle(d.x, 0.6, d.z,
                Math.sin(a) * sp, 2 + Math.random() * 6, Math.cos(a) * sp,
                1.0, 0.55, 0.2, 0.45, 1.3, -8);
            }
          }
          break;
        }
        case 'bossStunned': {
          spawnShock(b.x, b.z, 9, COL_AMBER, 0.9);
          shake = Math.max(shake, 0.7);
          for (let k = 0; k < 30; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 3 + Math.random() * 6;
            spawnParticle(b.x, 3 + Math.random() * 3, b.z,
              Math.sin(a) * sp, 2 + Math.random() * 5, Math.cos(a) * sp,
              1.0, 0.75, 0.3, 0.6, 1.4, -6);
          }
          break;
        }
        case 'phaseChange': {
          spawnShock(b.x, b.z, 16, COL_VIOLET, 0.9);
          shake = Math.max(shake, 1.3);
          for (let k = 0; k < 36; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 4 + Math.random() * 9;
            spawnParticle(b.x, 1 + Math.random() * 5, b.z,
              Math.sin(a) * sp, 2 + Math.random() * 7, Math.cos(a) * sp,
              0.7, 0.45, 1.0, 0.7, 1.5, -7);
          }
          break;
        }
        case 'hurt': {
          shake = Math.max(shake, 0.5);
          for (let k = 0; k < 10; k++) {
            const a = Math.random() * Math.PI * 2;
            spawnParticle(p.x, 1.4 + Math.random() * 1.4, p.z,
              Math.sin(a) * 3, 1 + Math.random() * 3, Math.cos(a) * 3,
              1.0, 0.35, 0.4, 0.4, 1, -6);
          }
          break;
        }
        case 'dodge': {
          for (let k = 0; k < 8; k++) {
            spawnParticle(p.x, 1.2 + Math.random() * 1.4, p.z,
              0, 1.5 + Math.random() * 2, 0, 0.85, 0.85, 1.0, 0.32, 0.8, 1);
          }
          break;
        }
        case 'victory': {
          for (let k = 0; k < 80; k++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 4 + Math.random() * 11;
            spawnParticle(b.x, 2 + Math.random() * 4, b.z,
              Math.sin(a) * sp, 4 + Math.random() * 10, Math.cos(a) * sp,
              0.4 + Math.random() * 0.6, 1.0, 0.6 + Math.random() * 0.4, 1.3, 1.5, -6);
          }
          spawnShock(b.x, b.z, 20, COL_GREEN, 1.2);
          break;
        }
        case 'defeat': {
          shake = Math.max(shake, 0.8);
          break;
        }
        default: break;
      }
    }
  }

  // ---- main per-frame visual update -----------------------------------
  function update(dtReal, elapsed) {
    const s = sim.state;
    const p = s.player;
    const b = s.boss;

    // --- hero transform / animation ---
    const hx = p.x, hz = p.z;
    hero.root.position.x = damp(hero.root.position.x, hx, 26, dtReal);
    hero.root.position.z = damp(hero.root.position.z, hz, 26, dtReal);

    // face movement direction or boss
    let targetFacing = p.facing;
    const curFacing = hero.root.rotation.y;
    let df = targetFacing - curFacing;
    while (df > Math.PI) df -= Math.PI * 2;
    while (df < -Math.PI) df += Math.PI * 2;
    hero.root.rotation.y = curFacing + df * clamp(dtReal * 14, 0, 1);

    // bob + legs
    const moving = Math.hypot(p.vx, p.vz) > 0.5;
    const bob = moving ? Math.sin(elapsed * 16) * 0.09 : Math.sin(elapsed * 2.4) * 0.03;
    hero.body.position.y = bob;
    const legSwing = moving ? Math.sin(elapsed * 16) * 0.55 : 0;
    hero.legs[0].rotation.x = legSwing;
    hero.legs[1].rotation.x = -legSwing;

    // arms — attack swing / dash tuck
    let armR = -0.2, armL = 0.2;
    if (p.attackPhase === 'windup') { armR = -2.2; armL = 0.7; }
    else if (p.attackPhase === 'active') { armR = 0.9; armL = -0.3; }
    else if (p.attackPhase === 'recover') { armR = 0.4; armL = 0.1; }
    if (p.dashTimer > 0) { armR = 0.5; armL = 0.5; }
    hero.armR.rotation.x = damp(hero.armR.rotation.x, armR, 22, dtReal);
    hero.armL.rotation.x = damp(hero.armL.rotation.x, armL, 22, dtReal);

    // torso lean into movement
    const lean = moving ? 0.12 : 0;
    hero.torso.rotation.x = damp(hero.torso.rotation.x, lean + (p.dashTimer > 0 ? 0.35 : 0), 14, dtReal);
    // core pulse + ult charge spin
    const corePulse = 1 + Math.sin(elapsed * 6) * 0.08;
    hero.core.scale.setScalar(corePulse + (p.ultCharging ? 0.6 : 0));
    hero.core.rotation.y += dtReal * 3;
    hero.blade.material.emissiveIntensity = p.ultCharging ? 3.4 + Math.sin(elapsed * 22) * 1.2 : 3.0;

    heroRing.position.x = hero.root.position.x;
    heroRing.position.z = hero.root.position.z;

    // ghost trail — sample from sim's trailSamples
    // sim gives us sample list with life; mirror newest ones into instanced ghosts
    syncGhosts(dtReal);

    // --- boss transform / animation ---
    boss.root.position.x = damp(boss.root.position.x, b.x, 9, dtReal);
    boss.root.position.z = damp(boss.root.position.z, b.z, 9, dtReal);

    let bf = b.facing - boss.root.rotation.y;
    while (bf > Math.PI) bf -= Math.PI * 2;
    while (bf < -Math.PI) bf += Math.PI * 2;
    boss.root.rotation.y += bf * clamp(dtReal * 6, 0, 1);

    // idle float
    const bossFloat = Math.sin(elapsed * 1.7) * 0.12;
    boss.body.position.y = bossFloat;

    // telegraph pose: wind up arms
    let armTarget = 0;
    if (b.state === 'telegraph') armTarget = -1.6;
    else if (b.state === 'recover') armTarget = 0.3;
    for (let i = 0; i < boss.arms.length; i++) {
      boss.arms[i].rotation.x = damp(boss.arms[i].rotation.x, armTarget, 8, dtReal);
    }
    // stunned: slump + shake
    if (b.stunned > 0) {
      boss.body.rotation.z = Math.sin(elapsed * 26) * 0.06;
      boss.body.position.y = bossFloat - 0.5;
    } else {
      boss.body.rotation.z = damp(boss.body.rotation.z, 0, 10, dtReal);
    }
    // core glow: flash on hit, brighter while stunned
    const coreBase = b.stunned > 0 ? 4.2 : 2.6;
    boss.core.material.emissiveIntensity = coreBase + b.flash * 4.0;
    boss.core.rotation.y += dtReal * (1.2 + b.phase * 0.6);
    boss.core.scale.setScalar(1 + b.flash * 0.3 + Math.sin(elapsed * 3) * 0.05);
    bossRing.position.x = boss.root.position.x;
    bossRing.position.z = boss.root.position.z;
    // crown glow by phase
    const crownIntensity = b.phase >= 3 ? 3.4 : b.phase === 2 ? 2.4 : 1.6;
    for (let i = 0; i < boss.crown.length; i++) {
      boss.crown[i].material.emissiveIntensity = crownIntensity;
    }

    // --- telegraph visuals ---
    updateTelegraphs(s, dtReal);

    // --- meteors falling bodies ---
    updateMeteors(s, elapsed);

    // --- ult aim indicator ---
    updateUltIndicator(s, p, dtReal);

    // --- particles ---
    updateParticles(dtReal);

    // --- shockwaves ---
    updateShockInstances(dtReal);

    // --- camera ---
    updateCamera(s, p, b, dtReal, elapsed);

    // --- lights breathing ---
    rimA.intensity = 52 + Math.sin(elapsed * 1.3) * 10;
    rimB.intensity = 48 + Math.sin(elapsed * 1.1 + 1.7) * 10;

    // glyph spin
    glyph.rotation.z += dtReal * 0.12;
  }

  // ---- ghosts ----------------------------------------------------------
  const _ghostM = new THREE.Matrix4();
  const _ghostQ = new THREE.Quaternion();
  const _ghostP = new THREE.Vector3();
  const _ghostS = new THREE.Vector3();

  function syncGhosts(dtReal) {
    const p = sim.state.player;
    // decay existing ghosts
    for (let i = ghostData.length - 1; i >= 0; i--) {
      const g = ghostData[i];
      if (g.life > 0) {
        g.life -= dtReal;
        if (g.life <= 0) {
          // swap-remove by moving last active into place: simpler to compact at draw
        }
      }
    }
    // During dash, add a ghost every few frames
    if (p.dashTimer > 0) {
      let slot = -1;
      for (let i = 0; i < ghostData.length; i++) {
        if (ghostData[i].life <= 0) { slot = i; break; }
      }
      if (slot >= 0) {
        const g = ghostData[slot];
        g.x = p.x; g.z = p.z; g.y = 0;
        g.facing = p.facing;
        g.life = 0.42; g.max = 0.42;
        g.scale = 1;
      }
    }
    // write instances
    let n = 0;
    for (let i = 0; i < ghostData.length; i++) {
      const g = ghostData[i];
      if (g.life <= 0) continue;
      const k = g.life / g.max;
      _ghostP.set(g.x, 1.7 + Math.sin((1 - k) * 3) * 0.15, g.z);
      _euler.set(0, g.facing, 0);
      _ghostQ.setFromEuler(_euler);
      const sc = 0.6 + k * 0.5;
      _ghostS.set(sc, sc, sc);
      _ghostM.compose(_ghostP, _ghostQ, _ghostS);
      ghosts.setMatrixAt(n, _ghostM);
      n++;
      if (n >= MAX_TRAILS) break;
    }
    ghosts.count = n;
    if (n > 0) ghosts.instanceMatrix.needsUpdate = true;
  }

  // ---- telegraphs ------------------------------------------------------
  const _eulerT = new THREE.Euler();

  function updateTelegraphs(s, dtReal) {
    const t = s.telegraphs;
    // cone
    if (t.cone.active) {
      coneTelegraph.visible = true;
      coneTelegraph.position.x = t.cone.x;
      coneTelegraph.position.z = t.cone.z;
      coneTelegraph.scale.set(t.cone.radius, t.cone.radius, 1);
      // CircleGeometry sector centered on +X in local; rotate so +X aligns with facing
      coneTelegraph.rotation.z = -t.cone.angle + Math.PI / 2;
      coneMat.opacity = 0.16 + t.cone.progress * 0.32;
      coneMat.color.setRGB(1.0, 0.2 + (1 - t.cone.progress) * 0.4, 0.28);
    } else {
      coneTelegraph.visible = false;
    }

    // charge lane
    if (t.charge.active) {
      chargeTelegraph.visible = true;
      const cx = t.charge.x + t.charge.dirX * t.charge.length * 0.5;
      const cz = t.charge.z + t.charge.dirZ * t.charge.length * 0.5;
      chargeTelegraph.position.x = cx;
      chargeTelegraph.position.z = cz;
      chargeTelegraph.scale.set(t.charge.width, t.charge.length, 1);
      const ang = Math.atan2(t.charge.dirX, t.charge.dirZ);
      chargeTelegraph.rotation.z = -ang + Math.PI / 2;
      // plane local: width along X, length along Y -> after rotX(-90) length along Z
      chargeMat.opacity = 0.13 + t.charge.progress * 0.34;
    } else {
      chargeTelegraph.visible = false;
    }

    // laser
    if (t.laser.active) {
      laserTelegraph.visible = true;
      laserTelegraph.position.x = t.laser.x;
      laserTelegraph.position.z = t.laser.z;
      laserTelegraph.scale.setScalar(18);
      laserTelegraph.rotation.z = -t.laser.angle;
      laserMat.opacity = 0.1 + t.laser.progress * 0.24;
    } else {
      laserTelegraph.visible = false;
    }

    // meteor markers are driven in updateMeteors
  }

  // ---- meteors ---------------------------------------------------------
  const _meteorP = new THREE.Vector3();

  function updateMeteors(s, elapsed) {
    const list = s.telegraphs.meteors;
    const active = s.meteors;
    // merge: sim.meteors holds the authoritative list (removed on impact).
    // telegraphs.meteors may contain stale refs; use s.meteors instead.
    const n = Math.min(active.length, MAX_METEOR_VIS);
    for (let i = 0; i < MAX_METEOR_VIS; i++) {
      const marker = meteorMarkers[i];
      const body = meteorBodies[i];
      if (i < n) {
        const m = active[i];
        marker.visible = true;
        marker.position.x = m.x;
        marker.position.z = m.z;
        const prog = 1 - clamp(m.timer / (m.total || 1), 0, 1);
        const sc = m.radius * (0.35 + prog * 0.65);
        marker.scale.setScalar(sc);
        marker.userData.ring.material.opacity = 0.5 + prog * 0.5;
        marker.userData.inner.material.opacity = 0.08 + prog * 0.26;

        // falling body: descends as timer runs out
        body.visible = true;
        const height = 26 * clamp(m.timer / (m.total || 1), 0, 1);
        _meteorP.set(m.x, height + 1.2, m.z);
        body.position.copy(_meteorP);
        body.scale.setScalar(m.radius * 0.6);
        body.rotation.x += 0.08;
        body.rotation.y += 0.05;
      } else {
        marker.visible = false;
        body.visible = false;
      }
    }
  }

  // ---- ult indicator ---------------------------------------------------
  const _aimA = new THREE.Vector2();
  const _aimB = new THREE.Vector2();

  function updateUltIndicator(s, p, dtReal) {
    const charging = p.ultCharging;
    if (charging) {
      ultGroup.visible = true;
      const tx = p.ultAimX;
      const tz = p.ultAimZ;
      ultZone.position.x = tx;
      ultZone.position.z = tz;
      ultZoneRing.position.x = tx;
      ultZoneRing.position.z = tz;
      const r = s.ult.radius;
      ultZone.scale.setScalar(r);
      ultZoneRing.scale.setScalar(r);
      const pulse = 0.16 + Math.sin(performance.now() * 0.008) * 0.05;
      ultZoneMat.opacity = pulse;

      // aim beam from hero to aim point
      const dx = tx - p.x;
      const dz = tz - p.z;
      const dist = Math.hypot(dx, dz) || 0.001;
      aimBeam.position.x = p.x + dx * 0.5;
      aimBeam.position.z = p.z + dz * 0.5;
      aimBeam.scale.set(0.5, dist, 1);
      const ang = Math.atan2(dx, dz);
      aimBeam.rotation.z = -ang + Math.PI / 2;
      beamMat.opacity = 0.18 + Math.sin(performance.now() * 0.01) * 0.06;
    } else if (s.ult.active) {
      ultGroup.visible = true;
      ultZone.position.x = s.ult.x;
      ultZone.position.z = s.ult.z;
      ultZoneRing.position.x = s.ult.x;
      ultZoneRing.position.z = s.ult.z;
      const k = clamp(s.ult.timer / 0.55, 0, 1);
      const r = s.ult.radius * (0.5 + (1 - k) * 0.6);
      ultZone.scale.setScalar(r);
      ultZoneRing.scale.setScalar(r);
      ultZoneMat.opacity = 0.35 * k;
      beamMat.opacity = 0;
    } else {
      ultGroup.visible = false;
    }
  }

  // ---- particles -------------------------------------------------------
  function updateParticles(dtReal) {
    let n = 0;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (pLife[i] <= 0) continue;
      pLife[i] -= dtReal;
      if (pLife[i] <= 0) continue;
      const i3 = i * 3;
      pVel[i3 + 1] += pGrav[i] * dtReal;
      pPos[i3] += pVel[i3] * dtReal;
      pPos[i3 + 1] += pVel[i3 + 1] * dtReal;
      pPos[i3 + 2] += pVel[i3 + 2] * dtReal;
      // floor bounce-ish kill
      if (pPos[i3 + 1] < 0.06) {
        pPos[i3 + 1] = 0.06;
        pVel[i3 + 1] *= -0.35;
        pVel[i3] *= 0.7;
        pVel[i3 + 2] *= 0.7;
      }
      const k = pLife[i] / pMax[i];
      const sc = pSize[i] * (0.35 + k * 0.85);
      _v3.set(pPos[i3], pPos[i3 + 1], pPos[i3 + 2]);
      _s3.set(sc, sc, sc);
      _m4.compose(_v3, _q.identity(), _s3);
      particles.setMatrixAt(n, _m4);
      // fade color to black by life
      const ci = n * 3;
      pColor[ci] = pCol[i3] * k;
      pColor[ci + 1] = pCol[i3 + 1] * k;
      pColor[ci + 2] = pCol[i3 + 2] * k;
      n++;
    }
    particles.count = n;
    if (n > 0) {
      particles.instanceMatrix.needsUpdate = true;
      particles.instanceColor.needsUpdate = true;
    }
  }

  // ---- shockwave instances --------------------------------------------
  const _shockM = new THREE.Matrix4();
  const _shockP = new THREE.Vector3();
  const _shockS = new THREE.Vector3();
  const _shockQ = new THREE.Quaternion();
  const _qx = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);

  function updateShockInstances(dtReal) {
    let n = 0;
    for (let i = 0; i < shockCount; i++) {
      const d = shockData[i];
      d.life -= dtReal;
      if (d.life <= 0) continue;
      const k = d.life / d.maxLife;
      const ease = 1 - k * k;
      const r = d.r + (d.maxR - d.r) * ease;
      _shockP.set(d.x, ARENA_FLOOR + 0.07, d.z);
      _shockS.set(r, r, 1);
      _shockM.compose(_shockP, _qx, _shockS);
      shockwaves.setMatrixAt(n, _shockM);
      const ci = n * 3;
      shockColors[ci] = d.cr * k;
      shockColors[ci + 1] = d.cg * k;
      shockColors[ci + 2] = d.cb * k;
      n++;
    }
    // compact the pool
    let alive = 0;
    for (let i = 0; i < shockCount; i++) {
      if (shockData[i].life > 0) {
        if (alive !== i) {
          const tmp = shockData[alive];
          shockData[alive] = shockData[i];
          shockData[i] = tmp;
        }
        alive++;
      }
    }
    shockCount = alive;
    shockwaves.count = n;
    if (n > 0) {
      shockwaves.instanceMatrix.needsUpdate = true;
      shockwaves.instanceColor.needsUpdate = true;
    }
  }

  // ---- camera ----------------------------------------------------------
  const _camTargetV = new THREE.Vector3();
  const _camDesired = new THREE.Vector3();

  function updateCamera(s, p, b, dtReal, elapsed) {
    // midpoint framing between hero and boss, weighted to hero
    const mx = p.x * 0.62 + b.x * 0.38;
    const mz = p.z * 0.62 + b.z * 0.38;
    _camTargetV.set(mx * 0.55, 2.2, mz * 0.55);

    // distance of separation drives pull-back
    const sep = Math.hypot(p.x - b.x, p.z - b.z);
    const baseDist = 30 + clamp(sep, 0, 26) * 0.16;

    // ult slow-mo zoom-in
    ultZoom = damp(ultZoom, p.ultCharging ? 1 : 0, 3.5, dtReal);
    const zoomFactor = lerp(1, 0.72, ultZoom);
    const camDist = baseDist * zoomFactor;
    const camHeight = (30 + clamp(sep, 0, 26) * -0.04) * lerp(1, 0.92, ultZoom);

    _camDesired.set(mx * 0.55, camHeight, mz * 0.55 + camDist);

    camPos.x = damp(camPos.x, _camDesired.x, 5.5, dtReal);
    camPos.y = damp(camPos.y, _camDesired.y, 5.5, dtReal);
    camPos.z = damp(camPos.z, _camDesired.z, 5.5, dtReal);

    camLook.x = damp(camLook.x, _camTargetV.x, 7, dtReal);
    camLook.y = damp(camLook.y, _camTargetV.y, 7, dtReal);
    camLook.z = damp(camLook.z, _camTargetV.z, 7, dtReal);

    // shake
    if (shake > 0) {
      shake = Math.max(0, shake - shakeDecay * dtReal);
      const amp = shake * 0.6;
      _camOffset.set(
        (Math.random() - 0.5) * amp,
        (Math.random() - 0.5) * amp * 0.7,
        (Math.random() - 0.5) * amp * 0.5,
      );
      camera.position.set(camPos.x + _camOffset.x, camPos.y + _camOffset.y, camPos.z + _camOffset.z);
    } else {
      camera.position.copy(camPos);
    }
    camera.lookAt(camLook);

    // fov: ult charge slightly narrower for focus
    const wantedFov = lerp(52, 46, ultZoom);
    if (Math.abs(camera.fov - wantedFov) > 0.02) {
      camera.fov = damp(camera.fov, wantedFov, 4, dtReal);
      camera.updateProjectionMatrix();
    }
  }

  // ---- render ----------------------------------------------------------
  function render() {
    renderer.render(scene, camera);
  }

  function getInfo() {
    const info = renderer.info;
    let geometries = 0;
    let textures = 0;
    scene.traverse((o) => {
      if (o.geometry) geometries++;
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (let i = 0; i < mats.length; i++) if (mats[i] && mats[i].map) textures++;
      }
    });
    return {
      calls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs ? info.programs.length : 0,
    };
  }

  function dispose() {
    window.removeEventListener('resize', resize);
    renderer.dispose();
  }

  return {
    scene, camera, renderer,
    update, render, resize, handleEvents, getInfo, dispose,
    spawnShock,
    // exposed for debug
    _stats: () => ({ particles: particles.count, ghosts: ghosts.count, shocks: shockwaves.count }),
  };
}

export default createRenderer;
