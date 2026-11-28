// ============================================================================
// 【独立ビジュアルモジュール：compass_ring.js】
// ・丸い海の外周へ配置する未来風・青ホログラム3Dコンパス（スマホ縦画面収まり最適化）
// ・「北・東・南・西」の文字が常にカメラ方向を向き、斜めアングルでもくっきり読める仕様
// ============================================================================
(function initCompassRingModule() {
  if (typeof THREE === 'undefined' || typeof scene === 'undefined') return;

  const STORAGE_KEY = 'island_compass_ring_v6';
  const state = { unlocked: true, visible: true, rotating: true, radiusOffset: 0.28 };
  let externalHide = false;

  const alignState = {
    enabled: false,
    isAligned: false,
    lockFlashTimer: 0,
    fadeAlpha: 1.0,
    preObsPulseTimer: 0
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

  function buildCleanKanjiTexture(char, fillRgba, glowRgba, glowBlur, rimWidth) {
    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 256;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, 256, 256);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 166px "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif';

    if (rimWidth > 0) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = rimWidth * 2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.98)';
      ctx.strokeText(char, 128, 134);

      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000000';
      ctx.fillText(char, 128, 134);
      ctx.globalCompositeOperation = 'source-over';
    }

    if (glowBlur > 0) {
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
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 0.88)');
    grad.addColorStop(0.35, 'rgba(186, 230, 253, 0.38)');
    grad.addColorStop(0.78, 'rgba(125, 211, 252, 0.10)');
    grad.addColorStop(1.0, 'rgba(56, 189, 248, 0.0)');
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
    g.addColorStop(0.0, 'rgba(224, 242, 254, 0.85)');
    g.addColorStop(0.45, 'rgba(125, 211, 252, 0.38)');
    g.addColorStop(0.82, 'rgba(56, 189, 248, 0.08)');
    g.addColorStop(1.0, 'rgba(56, 189, 248, 0.0)');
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

  let builtRadius = 5.28;
  let builtLabelDist = 5.76;
  let builtTopY = -0.12;
  let northBarMesh = null;
  const labelBillboards = [];
  const tmpCamWorldPos = new THREE.Vector3();
  const tmpLabelWorldPos = new THREE.Vector3();

  function buildCompassGeometry() {
    while (staticGroup.children.length) staticGroup.remove(staticGroup.children[0]);
    while (rotatingGroup.children.length) rotatingGroup.remove(rotatingGroup.children[0]);
    mats.kanji.length = 0;
    labelBillboards.length = 0;
    northBarMesh = null;

    const { radius: seaR, topY } = detectSeaMetrics();
    const R = seaR + state.radiusOffset;
    const labelDist = R + 0.48;
    builtRadius = R;
    builtLabelDist = labelDist;
    builtTopY = topY;
    rootGroup.position.set(0, topY + 0.08, 0);

    const outerGuide = new THREE.Mesh(new THREE.RingGeometry(R + 0.08, R + 0.115, 96), mats.ringSub);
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
        if (isNorth) northBarMesh = bar;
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
      { label: '北', x: 0, z: -labelDist },
      { label: '東', x: labelDist, z: 0 },
      { label: '南', x: 0, z: labelDist },
      { label: '西', x: -labelDist, z: 0 }
    ];

    const baseGlowGeo  = new THREE.CircleGeometry(0.68, 32);
    const outerPadGeo  = new THREE.RingGeometry(0.44, 0.51, 36);
    const innerPadGeo  = new THREE.RingGeometry(0.20, 0.25, 32);
    const beamGeo      = new THREE.CylinderGeometry(0.56, 0.36, 1.18, 28, 1, true);
    const plateGeo     = new THREE.PlaneGeometry(1.16, 1.16);

    cardinals.forEach(({ label, x, z }) => {
      const holder = new THREE.Group();
      holder.position.set(x, 0, z);

      const padGlow = new THREE.Mesh(baseGlowGeo, mats.baseGlow);
      padGlow.rotation.x = -Math.PI / 2;
      padGlow.position.y = 0.005;
      holder.add(padGlow);

      const outerPad = new THREE.Mesh(outerPadGeo, mats.node);
      outerPad.rotation.x = -Math.PI / 2;
      outerPad.position.y = 0.012;
      holder.add(outerPad);

      const innerPad = new THREE.Mesh(innerPadGeo, mats.node);
      innerPad.rotation.x = -Math.PI / 2;
      innerPad.position.y = 0.014;
      holder.add(innerPad);

      const beam = new THREE.Mesh(beamGeo, mats.beam);
      beam.position.y = 0.60;
      holder.add(beam);

      // カメラ方向へ水平回転するビルボード用グループ（東西南北の横潰れ防止）
      const textGroup = new THREE.Group();
      textGroup.position.y = 0.74;

      const dayFrontTex   = buildCleanKanjiTexture(label, 'rgba(14, 165, 233, 0.82)', 'rgba(2, 132, 199, 0.45)', 6, 3.2);
      const dayBackTex    = buildCleanKanjiTexture(label, 'rgba(56, 189, 248, 0.32)', '', 0, 0);
      const nightFrontTex = buildCleanKanjiTexture(label, 'rgba(224, 242, 254, 0.90)', 'rgba(56, 189, 248, 0.95)', 16, 3.4);
      const nightBackTex  = buildCleanKanjiTexture(label, 'rgba(125, 211, 252, 0.55)', '', 0, 0);

      const layers = [
        { dz: -0.045, dayTex: dayBackTex,  nightTex: nightBackTex,  dayMul: 0.25, nightMul: 0.28, sc: 1.03 },
        { dz:  0.000, dayTex: dayBackTex,  nightTex: nightBackTex,  dayMul: 0.46, nightMul: 0.50, sc: 1.00 },
        { dz:  0.045, dayTex: dayFrontTex, nightTex: nightFrontTex, dayMul: 1.00, nightMul: 1.00, sc: 1.00 }
      ];
      layers.forEach((ly) => {
        const km = new THREE.MeshBasicMaterial({
          map: ly.dayTex, color: 0xffffff, transparent: true, opacity: 0.82 * ly.dayMul,
          side: THREE.DoubleSide, depthWrite: false
        });
        km.userData.dayTex   = ly.dayTex;
        km.userData.nightTex = ly.nightTex;
        km.userData.dayMul   = ly.dayMul;
        km.userData.nightMul = ly.nightMul;
        mats.kanji.push(km);
        const mesh = new THREE.Mesh(plateGeo, km);
        mesh.scale.set(ly.sc, ly.sc, 1);
        mesh.position.z = ly.dz;
        textGroup.add(mesh);
      });

      holder.add(textGroup);
      labelBillboards.push(textGroup);
      staticGroup.add(holder);
    });

    rootGroup.traverse((obj) => { obj.frustumCulled = false; });
  }

  const PHASE_PALETTE = [
    { main: 0x0284c7, sub: 0x38bdf8, textOp: 0.84, isNight: false, ringOp: 0.46, subOp: 0.26, tickOp: 0.40, majorOp: 0.54, beamOp: 0.20, glowOp: 0.30, add: false },
    { main: 0x0369a1, sub: 0x0284c7, textOp: 0.86, isNight: false, ringOp: 0.48, subOp: 0.30, tickOp: 0.42, majorOp: 0.56, beamOp: 0.18, glowOp: 0.28, add: false },
    { main: 0x0ea5e9, sub: 0x38bdf8, textOp: 0.86, isNight: false, ringOp: 0.46, subOp: 0.28, tickOp: 0.40, majorOp: 0.54, beamOp: 0.24, glowOp: 0.32, add: false },
    { main: 0x38bdf8, sub: 0x7dd3fc, textOp: 0.94, isNight: true,  ringOp: 0.74, subOp: 0.44, tickOp: 0.66, majorOp: 0.82, beamOp: 0.38, glowOp: 0.50, add: true }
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

  function applyTimePalette(force = false) {
    const pIdx = getCurrentPhaseIndex();
    if (force || pIdx !== lastPhaseApplied) {
      lastPhaseApplied = pIdx;
      currentPal = PHASE_PALETTE[pIdx] || PHASE_PALETTE[0];
    }
    const pal = currentPal;
    const a = alignState.enabled ? alignState.fadeAlpha : 1.0;
    const blend = pal.add ? THREE.AdditiveBlending : THREE.NormalBlending;

    mats.ringMain.color.setHex(pal.main);  mats.ringMain.opacity  = pal.ringOp * a;  mats.ringMain.blending  = blend;
    mats.ringSub.color.setHex(pal.sub);    mats.ringSub.opacity   = pal.subOp * a;   mats.ringSub.blending   = blend;
    mats.ticks.color.setHex(pal.main);     mats.ticks.opacity     = pal.tickOp * a;  mats.ticks.blending     = blend;
    mats.majorTick.color.setHex(pal.sub);  mats.majorTick.opacity = pal.majorOp * a; mats.majorTick.blending = blend;
    mats.node.color.setHex(pal.sub);       mats.node.opacity      = pal.textOp * 0.62 * a; mats.node.blending = blend;
    mats.baseGlow.color.setHex(pal.sub);   mats.baseGlow.opacity  = pal.glowOp * a;  mats.baseGlow.blending  = THREE.AdditiveBlending;
    mats.beam.color.setHex(pal.sub);       mats.beam.opacity      = pal.beamOp * a;  mats.beam.blending      = THREE.AdditiveBlending;

    if (!alignState.enabled && alignState.preObsPulseTimer <= 0) {
      mats.northTick.color.setHex(pal.sub);
      mats.northTick.opacity = pal.majorOp * a;
      mats.northTick.blending = blend;
      if (northBarMesh) northBarMesh.scale.set(1, 1, 1);
    }

    mats.kanji.forEach((km) => {
      const nextTex = pal.isNight ? km.userData.nightTex : km.userData.dayTex;
      if (km.map !== nextTex) {
        km.map = nextTex;
        km.needsUpdate = true;
      }
      km.color.setHex(0xffffff);
      const mul = pal.isNight ? (km.userData.nightMul || 1) : (km.userData.dayMul || 1);
      km.opacity = pal.textOp * mul * a;
      km.blending = blend;
    });
  }

  function orientLabelsToCamera() {
    if (typeof activeCamera === 'undefined' || !activeCamera) return;
    activeCamera.getWorldPosition(tmpCamWorldPos);
    for (let i = 0; i < labelBillboards.length; i++) {
      const tg = labelBillboards[i];
      tg.getWorldPosition(tmpLabelWorldPos);
      tg.lookAt(tmpCamWorldPos.x, tmpLabelWorldPos.y, tmpCamWorldPos.z);
    }
  }

  function applyVisibility() {
    const baseOn = Boolean(state.unlocked && state.visible && !externalHide);
    const alphaOk = !alignState.enabled || alignState.fadeAlpha > 0.01;
    rootGroup.visible = Boolean(baseOn && alphaOk);
    if (rootGroup.visible) {
      applyTimePalette(true);
      orientLabelsToCamera();
    }
    if (window.SkyTimeModule && typeof window.SkyTimeModule.syncSettingsUI === 'function') {
      window.SkyTimeModule.syncSettingsUI();
    }
  }

  // --- 毎フレームアニメーション ---
  let lastTs = performance.now();
  function tick(now) {
    const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000));
    lastTs = now;
    const baseOn = Boolean(state.unlocked && state.visible && !externalHide);

    if (baseOn) {
      if (alignState.enabled) {
        rotatingGroup.rotation.y *= Math.max(0, 1 - dt * 10);

        if (alignState.isAligned) {
          if (alignState.lockFlashTimer > 0) {
            alignState.lockFlashTimer = Math.max(0, alignState.lockFlashTimer - dt);
            alignState.fadeAlpha = Math.min(1.0, alignState.fadeAlpha + dt * 4.0);
          } else {
            alignState.fadeAlpha = Math.max(0.0, alignState.fadeAlpha - dt * 0.95);
          }
        } else {
          alignState.lockFlashTimer = 0;
          alignState.fadeAlpha = Math.min(1.0, alignState.fadeAlpha + dt * 1.35);
        }

        const alphaOk = alignState.fadeAlpha > 0.01;
        rootGroup.visible = alphaOk;

        if (alphaOk) {
          applyTimePalette(false);
          orientLabelsToCamera();
          const a = alignState.fadeAlpha;
          mats.northTick.blending = THREE.AdditiveBlending;

          if (alignState.isAligned) {
            mats.northTick.color.setHex(0xff85c0);
            mats.northTick.opacity = 1.0 * a;
            if (northBarMesh) northBarMesh.scale.set(1.35, 1.18, 1.35);
          } else {
            const pulse = 0.5 + 0.5 * Math.sin(now * 0.0075);
            mats.northTick.color.setHex(pulse > 0.45 ? 0xff4da6 : 0xf472b6);
            mats.northTick.opacity = (0.32 + 0.68 * pulse) * a;
            if (northBarMesh) {
              const sc = 1.15 + 0.22 * pulse;
              northBarMesh.scale.set(sc, 1.06 + 0.10 * pulse, sc);
            }
          }
        }
      } else {
        alignState.fadeAlpha = 1.0;
        rootGroup.visible = true;
        if (state.rotating) {
          rotatingGroup.rotation.y -= 0.055 * dt;
        }
        applyTimePalette(false);
        orientLabelsToCamera();

        if (alignState.preObsPulseTimer > 0) {
          alignState.preObsPulseTimer = Math.max(0, alignState.preObsPulseTimer - dt);
          const pulse = 0.5 + 0.5 * Math.sin(now * 0.01);
          mats.northTick.blending = THREE.AdditiveBlending;
          mats.northTick.color.setHex(0xff85c0);
          mats.northTick.opacity = 0.5 + 0.5 * pulse;
          if (northBarMesh) northBarMesh.scale.set(1.32, 1.15, 1.32);
        }
      }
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
      applyTimePalette(true);
    }
  }, 1000);
  requestAnimationFrame(tick);

  window.CompassRingModule = {
    unlock: () => { state.unlocked = true; state.visible = true; alignState.fadeAlpha = 1.0; saveState(); applyVisibility(); },
    setVisible: (v) => { state.visible = Boolean(v); if (v) { state.unlocked = true; alignState.fadeAlpha = 1.0; } saveState(); applyVisibility(); },
    toggleVisible: () => {
      const next = !(state.unlocked && state.visible);
      state.unlocked = next;
      state.visible = next;
      if (next) alignState.fadeAlpha = 1.0;
      saveState();
      applyVisibility();
      return next;
    },
    isUserEnabled: () => Boolean(state.unlocked && state.visible),
    setExternalHide: (hide) => { externalHide = Boolean(hide); applyVisibility(); },
    isVisible: () => Boolean(state.unlocked && state.visible && !externalHide && (!alignState.enabled || alignState.fadeAlpha > 0.01)),
    getMetrics: () => ({
      radius: builtRadius,
      labelDist: builtLabelDist,
      outerRadius: builtLabelDist + 0.62,
      topY: builtTopY
    }),
    setObsAlignmentMode: (enabled) => {
      const next = Boolean(enabled);
      if (alignState.enabled !== next) {
        alignState.enabled = next;
        alignState.isAligned = false;
        alignState.lockFlashTimer = 0;
        alignState.fadeAlpha = 1.0;
        applyVisibility();
      }
    },
    updateNorthAlignment: (isAligned) => {
      const next = Boolean(isAligned);
      if (next && !alignState.isAligned) {
        alignState.lockFlashTimer = 0.85;
      }
      alignState.isAligned = next;
    },
    triggerNorthLocked: () => {
      alignState.isAligned = true;
      alignState.lockFlashTimer = 1.2;
      alignState.preObsPulseTimer = 2.5;
      alignState.fadeAlpha = 1.0;
      applyVisibility();
    },
    setRadiusOffset: (off) => { if (Number.isFinite(off)) { state.radiusOffset = off; saveState(); buildCompassGeometry(); applyTimePalette(true); } },
    refresh: () => { buildCompassGeometry(); applyTimePalette(true); }
  };

  if (window.DebugGuard) window.DebugGuard.markLoaded('compass_ring.js');
})();
