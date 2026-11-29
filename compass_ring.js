// ============================================================================
// 【独立ビジュアルモジュール：compass_ring.js】
// ・丸い海の外周へ余白を空けて配置する未来風・青ホログラム3Dコンパス
// ・①ゲーム：くるくる回転
// ・②天体観察前：回転停止。スマホ方角と画面方角が一致で青／ズレで赤＆パステルピンク発光
// ・③天体観察時：回転停止。通常色（青）で観察表示
// ============================================================================
(function initCompassRingModule() {
  if (typeof THREE === 'undefined' || typeof scene === 'undefined') return;

  const STORAGE_KEY = 'island_compass_ring_v3';
  const state = { unlocked: true, visible: true, rotating: true, radiusOffset: 0.9 };
  let externalHide = false;

  const alignState = {
    fixedMode: false,     // ②観察前・③観察時は目盛りリング回転を停止して東西南北へ固定
    isMismatch: false     // ②観察前でスマホ方角と画面方角がズレている間 true（赤＆パステルピンク発光）
  };

  function loadState() {
    try {
      const store = (typeof safeStorage !== 'undefined') ? safeStorage : window.localStorage;
      const raw = store && store.getItem(STORAGE_KEY);
      if (raw) Object.assign(state, JSON.parse(raw));
    } catch (e) {}
  }
  function saveState() {
    try {
      const store = (typeof safeStorage !== 'undefined') ? safeStorage : window.localStorage;
      if (store) store.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {}
  }
  loadState();

  function detectSeaMetrics() {
    let radius = 5.0, topY = -0.12;
    const candidates = [];
    if (typeof seaMesh !== 'undefined' && seaMesh) candidates.push(seaMesh);
    scene.traverse((obj) => {
      if (!obj || !obj.isMesh || !obj.geometry || obj.name.startsWith('holo_')) return;
      if (obj === candidates[0]) return;
      const gType = obj.geometry.type || '';
      if (gType.includes('Cylinder') || gType.includes('Circle')) candidates.push(obj);
    });
    for (let i = 0; i < candidates.length; i++) {
      const m = candidates[i];
      try {
        m.updateWorldMatrix(true, false);
        const box = new THREE.Box3().setFromObject(m);
        const size = new THREE.Vector3();
        box.getSize(size);
        const r = Math.max(size.x, size.z) * 0.5;
        if (r >= 3.2 && r <= 18 && Math.abs(size.x - size.z) < 1.2 && size.y <= 3.5) {
          radius = r;
          topY = Number.isFinite(box.max.y) ? box.max.y : topY;
          break;
        }
      } catch (e) {}
    }
    return { radius, topY };
  }

  function buildCleanKanjiTexture(char, fillRgba, glowRgba, glowBlur, rimWidth, rimColor = 'rgba(255, 255, 255, 0.96)') {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 256;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, 256, 256);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 148px "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif';

    if (rimWidth > 0) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = rimWidth * 2;
      ctx.strokeStyle = rimColor;
      ctx.strokeText(char, 128, 134);

      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000000';
      ctx.fillText(char, 128, 134);
      ctx.globalCompositeOperation = 'source-over';
    }

    if (glowBlur > 0 && glowRgba) {
      ctx.shadowColor = glowRgba;
      ctx.shadowBlur = glowBlur;
    }
    ctx.fillStyle = fillRgba;
    ctx.fillText(char, 128, 134);
    ctx.shadowBlur = 0;

    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
    for (let y = 0; y < 256; y += 8) ctx.fillRect(0, y, 256, 2);
    ctx.globalCompositeOperation = 'source-over';

    const tex = new THREE.CanvasTexture(cv);
    tex.needsUpdate = true;
    return tex;
  }

  function createBeamGradientTexture() {
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 128;
    const ctx = cv.getContext('2d');
    const grad = ctx.createLinearGradient(0, 128, 0, 0);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.85)');
    grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.36)');
    grad.addColorStop(0.75, 'rgba(255, 255, 255, 0.10)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 128);
    const tex = new THREE.CanvasTexture(cv);
    tex.needsUpdate = true;
    return tex;
  }

  function createBaseGlowTexture() {
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 128;
    const ctx = cv.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0.0, 'rgba(255, 255, 255, 0.85)');
    g.addColorStop(0.45, 'rgba(255, 255, 255, 0.36)');
    g.addColorStop(0.82, 'rgba(255, 255, 255, 0.08)');
    g.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(cv);
    tex.needsUpdate = true;
    return tex;
  }

  const rootGroup = new THREE.Group();
  rootGroup.name = 'holo_compass_root';
  rootGroup.visible = false;
  scene.add(rootGroup);

  const staticGroup = new THREE.Group();
  const rotatingGroup = new THREE.Group();
  rootGroup.add(staticGroup, rotatingGroup);

  const mats = {
    ringMain:  new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.44, side: THREE.DoubleSide, depthWrite: false }),
    ringSub:   new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false }),
    ticks:     new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.38, depthWrite: false }),
    majorTick: new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.52, side: THREE.DoubleSide, depthWrite: false }),
    northTick: new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.52, side: THREE.DoubleSide, depthWrite: false }),
    node:      new THREE.MeshBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false }),
    baseGlow:  new THREE.MeshBasicMaterial({ map: createBaseGlowTexture(), color: 0x38bdf8, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }),
    beam:      new THREE.MeshBasicMaterial({ map: createBeamGradientTexture(), color: 0x38bdf8, transparent: true, opacity: 0.20, side: THREE.DoubleSide, depthWrite: false }),
    kanji:     []
  };

  let builtRadius = 0;
  let cardinalBarMeshes = [];

  function buildCompassGeometry() {
    while (staticGroup.children.length) staticGroup.remove(staticGroup.children[0]);
    while (rotatingGroup.children.length) rotatingGroup.remove(rotatingGroup.children[0]);
    mats.kanji.length = 0;
    cardinalBarMeshes = [];

    const { radius: seaR, topY } = detectSeaMetrics();
    const R = seaR + state.radiusOffset;
    builtRadius = R;
    rootGroup.position.set(0, topY + 0.08, 0);

    const outerGuide = new THREE.Mesh(new THREE.RingGeometry(R + 0.12, R + 0.155, 96), mats.ringSub);
    outerGuide.rotation.x = -Math.PI / 2;
    staticGroup.add(outerGuide);

    const baseRing = new THREE.Mesh(new THREE.RingGeometry(R - 0.028, R + 0.028, 96), mats.ringMain);
    baseRing.rotation.x = -Math.PI / 2;
    rotatingGroup.add(baseRing);

    const totalTicks = 48;
    const tickPositions = [];
    const majorBarGeo = new THREE.BoxGeometry(0.068, 0.50, 0.022);

    for (let i = 0; i < totalTicks; i++) {
      const ang = (i / totalTicks) * Math.PI * 2;
      if (i % 12 === 0) {
        const holder = new THREE.Group();
        holder.rotation.y = -ang;
        const isNorth = (i === 0);
        const bar = new THREE.Mesh(majorBarGeo, isNorth ? mats.northTick : mats.majorTick);
        bar.position.set(0, 0.25, -R);
        holder.add(bar);
        rotatingGroup.add(holder);
        cardinalBarMeshes.push(bar);
      } else {
        const x = Math.sin(ang) * R;
        const z = -Math.cos(ang) * R;
        tickPositions.push(x, 0.006, z, x, 0.24, z);
      }
    }
    const tickGeo = new THREE.BufferGeometry();
    tickGeo.setAttribute('position', new THREE.Float32BufferAttribute(tickPositions, 3));
    rotatingGroup.add(new THREE.LineSegments(tickGeo, mats.ticks));

    const cardinals = [
      { label: '北', rotY: 0 },
      { label: '東', rotY: -Math.PI / 2 },
      { label: '南', rotY: Math.PI },
      { label: '西', rotY: Math.PI / 2 }
    ];

    const labelDist = R + 0.88;
    const baseGlowGeo  = new THREE.CircleGeometry(0.78, 32);
    const outerPadGeo  = new THREE.RingGeometry(0.50, 0.58, 36);
    const innerPadGeo  = new THREE.RingGeometry(0.24, 0.29, 32);
    const beamGeo      = new THREE.CylinderGeometry(0.64, 0.44, 1.32, 28, 1, true);
    const plateGeo     = new THREE.PlaneGeometry(1.06, 1.06);

    cardinals.forEach(({ label, rotY }) => {
      const holder = new THREE.Group();
      holder.rotation.y = rotY;

      const padGlow = new THREE.Mesh(baseGlowGeo, mats.baseGlow);
      padGlow.rotation.x = -Math.PI / 2;
      padGlow.position.set(0, 0.005, -labelDist);
      holder.add(padGlow);

      const outerPad = new THREE.Mesh(outerPadGeo, mats.node);
      outerPad.rotation.x = -Math.PI / 2;
      outerPad.position.set(0, 0.012, -labelDist);
      holder.add(outerPad);

      const innerPad = new THREE.Mesh(innerPadGeo, mats.node);
      innerPad.rotation.x = -Math.PI / 2;
      innerPad.position.set(0, 0.014, -labelDist);
      holder.add(innerPad);

      const beam = new THREE.Mesh(beamGeo, mats.beam);
      beam.position.set(0, 0.66, -labelDist);
      holder.add(beam);

      // 通常ブルー系（昼・夜）
      const dayFrontTex   = buildCleanKanjiTexture(label, 'rgba(56, 189, 248, 0.34)', 'rgba(14, 165, 233, 0.3)', 4, 2.8);
      const dayBackTex    = buildCleanKanjiTexture(label, 'rgba(56, 189, 248, 0.22)', '', 0, 0);
      const nightFrontTex = buildCleanKanjiTexture(label, 'rgba(186, 230, 253, 0.72)', 'rgba(56, 189, 248, 0.90)', 10, 3.0);
      const nightBackTex  = buildCleanKanjiTexture(label, 'rgba(125, 211, 252, 0.48)', '', 0, 0);

      // 方角ズレ用：白飛びしないパステルピンク（昼・夜）
      const pinkDayFrontTex   = buildCleanKanjiTexture(label, 'rgba(244, 114, 182, 0.88)', 'rgba(249, 168, 212, 0.72)', 6, 3.0, 'rgba(255, 240, 248, 0.96)');
      const pinkDayBackTex    = buildCleanKanjiTexture(label, 'rgba(249, 168, 212, 0.42)', '', 0, 0);
      const pinkNightFrontTex = buildCleanKanjiTexture(label, 'rgba(251, 207, 232, 0.92)', 'rgba(244, 114, 182, 0.95)', 10, 3.0, 'rgba(255, 245, 250, 0.96)');
      const pinkNightBackTex  = buildCleanKanjiTexture(label, 'rgba(249, 168, 212, 0.52)', '', 0, 0);

      const layers = [
        { dz: -0.048, dayTex: dayBackTex,  nightTex: nightBackTex,  pinkDayTex: pinkDayBackTex,  pinkNightTex: pinkNightBackTex,  dayMul: 0.22, nightMul: 0.26, pinkMul: 0.24, sc: 1.03 },
        { dz:  0.000, dayTex: dayBackTex,  nightTex: nightBackTex,  pinkDayTex: pinkDayBackTex,  pinkNightTex: pinkNightBackTex,  dayMul: 0.42, nightMul: 0.48, pinkMul: 0.42, sc: 1.00 },
        { dz:  0.048, dayTex: dayFrontTex, nightTex: nightFrontTex, pinkDayTex: pinkDayFrontTex, pinkNightTex: pinkNightFrontTex, dayMul: 1.00, nightMul: 1.00, pinkMul: 1.00, sc: 1.00 }
      ];
      layers.forEach((ly) => {
        const km = new THREE.MeshBasicMaterial({
          map: ly.dayTex, color: 0xffffff, transparent: true, opacity: 0.62 * ly.dayMul,
          side: THREE.DoubleSide, depthWrite: false
        });
        km.userData.dayTex       = ly.dayTex;
        km.userData.nightTex     = ly.nightTex;
        km.userData.pinkDayTex   = ly.pinkDayTex;
        km.userData.pinkNightTex = ly.pinkNightTex;
        km.userData.dayMul       = ly.dayMul;
        km.userData.nightMul     = ly.nightMul;
        km.userData.pinkMul      = ly.pinkMul;
        mats.kanji.push(km);
        const mesh = new THREE.Mesh(plateGeo, km);
        mesh.scale.set(ly.sc, ly.sc, 1);
        mesh.position.set(0, 0.78, -labelDist + ly.dz);
        holder.add(mesh);
      });

      staticGroup.add(holder);
    });

    rootGroup.traverse((obj) => { obj.frustumCulled = false; });
  }

  const PHASE_PALETTE = [
    { main: 0x0284c7, sub: 0x38bdf8, textOp: 0.62, isNight: false, ringOp: 0.42, subOp: 0.24, tickOp: 0.36, majorOp: 0.50, beamOp: 0.18, glowOp: 0.26, add: false },
    { main: 0x0369a1, sub: 0x0284c7, textOp: 0.66, isNight: false, ringOp: 0.46, subOp: 0.28, tickOp: 0.40, majorOp: 0.54, beamOp: 0.16, glowOp: 0.24, add: false },
    { main: 0x0ea5e9, sub: 0x38bdf8, textOp: 0.64, isNight: false, ringOp: 0.44, subOp: 0.26, tickOp: 0.38, majorOp: 0.52, beamOp: 0.22, glowOp: 0.30, add: false },
    { main: 0x38bdf8, sub: 0x7dd3fc, textOp: 0.90, isNight: true,  ringOp: 0.72, subOp: 0.42, tickOp: 0.64, majorOp: 0.80, beamOp: 0.38, glowOp: 0.48, add: true }
  ];

  function getCurrentPhaseIndex() {
    if (window.SkyTimeModule && typeof window.SkyTimeModule.getPhaseIndex === 'function') {
      return window.SkyTimeModule.getPhaseIndex();
    }
    const ts = (typeof TIME_STEP !== 'undefined' && Number.isFinite(Number(TIME_STEP))) ? Math.floor(Number(TIME_STEP)) : 0;
    return ((ts % 4) + 4) % 4;
  }

  let currentPal = PHASE_PALETTE[0];
  let lastPhaseApplied = -1;

  function applyPaletteOrMismatch(nowMs, force = false) {
    const pIdx = getCurrentPhaseIndex();
    if (force || pIdx !== lastPhaseApplied) {
      lastPhaseApplied = pIdx;
      currentPal = PHASE_PALETTE[pIdx] || PHASE_PALETTE[0];
    }

    const pal = currentPal;
    const isNight = pal.isNight;

    if (alignState.isMismatch) {
      // スマホ方角と画面方角がズレている間：
      // ・コンパスリング＆東西南北の縦線 ＝ 赤色発光
      // ・ホログラムライトアップ＆東西南北テキスト ＝ パステルピンク発光（朝昼夕は白飛び防止）
      const blend = isNight ? THREE.AdditiveBlending : THREE.NormalBlending;
      const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.005);
      const redMul = 0.80 + 0.20 * pulse;
      const pinkMul = 0.80 + 0.20 * pulse;

      mats.ringMain.color.setHex(isNight ? 0xff3b4e : 0xe11d48);
      mats.ringMain.opacity = (isNight ? 0.84 : 0.78) * redMul;
      mats.ringMain.blending = blend;

      mats.ringSub.color.setHex(isNight ? 0xff6b7a : 0xf43f5e);
      mats.ringSub.opacity = (isNight ? 0.52 : 0.45) * redMul;
      mats.ringSub.blending = blend;

      mats.ticks.color.setHex(isNight ? 0xff4d5e : 0xe11d48);
      mats.ticks.opacity = (isNight ? 0.68 : 0.60) * redMul;
      mats.ticks.blending = blend;

      mats.majorTick.color.setHex(isNight ? 0xff2942 : 0xdc2626);
      mats.majorTick.opacity = 0.94 * redMul;
      mats.majorTick.blending = blend;

      mats.northTick.color.setHex(isNight ? 0xff2942 : 0xdc2626);
      mats.northTick.opacity = 0.98 * redMul;
      mats.northTick.blending = blend;

      const barSc = 1.14 + 0.14 * pulse;
      for (let i = 0; i < cardinalBarMeshes.length; i++) {
        cardinalBarMeshes[i].scale.set(barSc, 1.10 + 0.08 * pulse, barSc);
      }

      mats.node.color.setHex(isNight ? 0xfbcfe8 : 0xf472b6);
      mats.node.opacity = (isNight ? 0.74 : 0.66) * pinkMul;
      mats.node.blending = blend;

      mats.baseGlow.color.setHex(isNight ? 0xf9a8d4 : 0xf472b6);
      mats.baseGlow.opacity = (isNight ? 0.46 : 0.34) * pinkMul;
      mats.baseGlow.blending = blend;

      mats.beam.color.setHex(isNight ? 0xfbcfe8 : 0xf9a8d4);
      mats.beam.opacity = (isNight ? 0.36 : 0.32) * pinkMul;
      mats.beam.blending = blend;

      mats.kanji.forEach((km) => {
        const nextTex = isNight ? km.userData.pinkNightTex : km.userData.pinkDayTex;
        if (km.map !== nextTex) {
          km.map = nextTex;
          km.needsUpdate = true;
        }
        km.color.setHex(0xffffff);
        km.opacity = (isNight ? 0.94 : 0.88) * (km.userData.pinkMul || 1) * pinkMul;
        km.blending = THREE.NormalBlending;
      });
      return;
    }

    // 通常色（未来風ブルー）
    const blend = pal.add ? THREE.AdditiveBlending : THREE.NormalBlending;
    mats.ringMain.color.setHex(pal.main);  mats.ringMain.opacity  = pal.ringOp;  mats.ringMain.blending  = blend;
    mats.ringSub.color.setHex(pal.sub);    mats.ringSub.opacity   = pal.subOp;   mats.ringSub.blending   = blend;
    mats.ticks.color.setHex(pal.main);     mats.ticks.opacity     = pal.tickOp;  mats.ticks.blending     = blend;
    mats.majorTick.color.setHex(pal.sub);  mats.majorTick.opacity = pal.majorOp; mats.majorTick.blending = blend;
    mats.northTick.color.setHex(pal.sub);  mats.northTick.opacity = pal.majorOp; mats.northTick.blending = blend;

    for (let i = 0; i < cardinalBarMeshes.length; i++) {
      cardinalBarMeshes[i].scale.set(1, 1, 1);
    }

    mats.node.color.setHex(pal.sub);       mats.node.opacity      = pal.textOp * 0.68; mats.node.blending = blend;
    mats.baseGlow.color.setHex(pal.sub);   mats.baseGlow.opacity  = pal.glowOp;  mats.baseGlow.blending  = isNight ? THREE.AdditiveBlending : THREE.NormalBlending;
    mats.beam.color.setHex(pal.sub);       mats.beam.opacity      = pal.beamOp;  mats.beam.blending      = isNight ? THREE.AdditiveBlending : THREE.NormalBlending;

    mats.kanji.forEach((km) => {
      const nextTex = isNight ? km.userData.nightTex : km.userData.dayTex;
      if (km.map !== nextTex) {
        km.map = nextTex;
        km.needsUpdate = true;
      }
      km.color.setHex(0xffffff);
      const mul = isNight ? (km.userData.nightMul || 1) : (km.userData.dayMul || 1);
      km.opacity = pal.textOp * mul;
      km.blending = THREE.NormalBlending;
    });
  }

  function applyVisibility() {
    const baseOn = Boolean(state.unlocked && state.visible && !externalHide);
    rootGroup.visible = baseOn;
    if (rootGroup.visible) applyPaletteOrMismatch(performance.now(), true);
    if (window.SkyTimeModule && typeof window.SkyTimeModule.syncSettingsUI === 'function') {
      window.SkyTimeModule.syncSettingsUI();
    }
  }

  let lastTs = performance.now();
  function tick(now) {
    const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
    lastTs = now;

    const baseOn = Boolean(state.unlocked && state.visible && !externalHide);
    if (baseOn) {
      rootGroup.visible = true;
      if (alignState.fixedMode) {
        // ②観察前・③観察時：目盛りリング回転停止＆東西南北へピタリと揃える
        rotatingGroup.rotation.y *= Math.max(0, 1 - dt * 10);
      } else if (state.rotating) {
        // ①ゲーム：くるくる回転
        rotatingGroup.rotation.y -= 0.055 * dt;
      }
      applyPaletteOrMismatch(now, false);
    } else {
      rootGroup.visible = false;
    }

    requestAnimationFrame(tick);
  }

  buildCompassGeometry();
  applyVisibility();
  setTimeout(() => {
    const m = detectSeaMetrics();
    if (Math.abs((m.radius + state.radiusOffset) - builtRadius) > 0.2) {
      buildCompassGeometry();
      applyPaletteOrMismatch(performance.now(), true);
    }
  }, 1000);
  requestAnimationFrame(tick);

  window.CompassRingModule = {
    unlock: () => { state.unlocked = true; state.visible = true; saveState(); applyVisibility(); },
    setVisible: (v) => { state.visible = Boolean(v); if (v) state.unlocked = true; saveState(); applyVisibility(); },
    toggleVisible: () => {
      const next = !(state.unlocked && state.visible);
      state.unlocked = next;
      state.visible = next;
      saveState();
      applyVisibility();
      return next;
    },
    isUserEnabled: () => Boolean(state.unlocked && state.visible),
    setExternalHide: (hide) => { externalHide = Boolean(hide); applyVisibility(); },
    isVisible: () => Boolean(state.unlocked && state.visible && !externalHide),
    setFixedCompassMode: (fixed) => {
      const next = Boolean(fixed);
      if (alignState.fixedMode !== next) {
        alignState.fixedMode = next;
        if (!next) alignState.isMismatch = false;
        applyVisibility();
      }
    },
    setDirectionMismatch: (isMismatch) => {
      alignState.isMismatch = Boolean(isMismatch);
    },
    setRadiusOffset: (off) => { if (Number.isFinite(off)) { state.radiusOffset = off; saveState(); buildCompassGeometry(); applyPaletteOrMismatch(performance.now(), true); } },
    refresh: () => { buildCompassGeometry(); applyPaletteOrMismatch(performance.now(), true); }
  };

  if (window.DebugGuard) window.DebugGuard.markLoaded('compass_ring.js');
})();
