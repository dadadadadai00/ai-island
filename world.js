// ============================================================================
// 【コア③後半：Three.js 3D空間・海・滝・亀・星座・本番3D骨組みリグ・観察窓カメラ制御】
// ・本番3D骨組みリグ（stickRigGroup）＆20種モーションを完全保持（削除禁止）
// ・キャラ視点カメラとAI視点カメラ（ai_camera.js）の位置・角度・デフォルト画角を完全統一
// ・水色ライト廃止：純白ニュートラル土台で素材色を明確化し、後から演出照明を足せる WORLD_LIGHTING を整備
// ・追従カメラの地下観察窓は「頭上に実際の天井あり」または「5段以上深い地下」のみで発動
// ・1分割ずつの定速歩行＋L字よじ登り／放物線落下(arc_fall)／階段／入水・上陸・浅瀬モーション
// ・海・湧き水の高所飛び込み時のみ体格差×落下高さ連動の軽量水しぶきを発動（平ら入水はなし）
// ・交換所（豆腐型建物）の天板上面を屋根判定(2分割＝0.40)と一致させ、高所落下着地に対応
// ============================================================================
const container = document.getElementById('canvas-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b1528);

const aspect = window.innerWidth / window.innerHeight;
const outerGroundCam = new THREE.PerspectiveCamera(42, aspect, 0.1, 180);
const outerUnderCam  = new THREE.PerspectiveCamera(42, aspect, 0.1, 180);
const followCam      = new THREE.PerspectiveCamera(42, aspect, 0.1, 180);
const innerRobotCam  = new THREE.PerspectiveCamera(102, aspect, 0.02, 180);

let activeCamera = followCam;
let manualCameraMode = null;
let fpvYawOffset = 0, fpvPitch = -0.08, fpvZoomFactor = 1.0;

let currentVisualPos = new THREE.Vector3(0, 0, 0);
let visualPosInitialized = false;
let currentFootLiftL = 0, currentFootLiftR = 0;
let healthFlashTimer = null;

// --- 1分割ステップ軌道・体型連動モーション＆5秒自然体復帰コントローラ ---
const WALK_SPEED_WORLD = 0.46; // 平地1分割(0.20)あたり約0.43秒の穏やかな定速歩行
let walkQueue = [];
let activeStep = null;         // 現在再生中のステップ
let isWalkingSteps = false;
let currentWalkPosture = 'stand';
let currentWalkInWater = false;
let currentWalkInSpring = false;
let currentWalkRotY = Math.PI;
let currentWalkStepKind = 'flat';
let currentPoseWaterBlend = 0; // 0:直立 〜 1:水平（泳ぎ／ほふく）
let pendingArrivalMotion = null;
let emotionRevertTimer = null;
let scheduledRevertEmotion = null;
let lastAnimElapsedTime = null;

function smooth01(x) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

// 湧き水（浅瀬）内での自然な浸かり底面オフセット（極小が顔まで埋もれないよう微補正）
function getSpringBottomOffset(scaleY) {
  const sy = Number.isFinite(scaleY) ? scaleY : 0.20;
  return Math.max(0, 0.055 - sy * 0.10);
}

function clearEmotionRevertTimer() {
  if (emotionRevertTimer) {
    clearTimeout(emotionRevertTimer);
    emotionRevertTimer = null;
  }
  scheduledRevertEmotion = null;
}

function clearWalkAnimationState() {
  walkQueue = [];
  activeStep = null;
  isWalkingSteps = false;
  currentWalkStepKind = 'flat';
  currentWalkInSpring = false;
  pendingArrivalMotion = null;
}

function scheduleEmotionRevertToNormal(holdMs = 5000, keepEmotion = false) {
  clearEmotionRevertTimer();
  if (keepEmotion) return;
  if (typeof ROBOT === 'undefined' || !ROBOT) return;
  const emo = ROBOT.emotion || 'normal';
  if (emo === 'normal' || emo === 'sleep') return;

  const isSleeping = Boolean(window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.sleepTurnsLeft > 0);
  if (isSleeping) return;

  scheduledRevertEmotion = emo;
  const waitMs = Math.max(500, Number(holdMs) || 5000);
  emotionRevertTimer = setTimeout(() => {
    emotionRevertTimer = null;
    if (isWalkingSteps) return;
    const stillSleeping = Boolean(window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.sleepTurnsLeft > 0);
    if (stillSleeping || ROBOT.emotion === 'sleep') return;
    if (scheduledRevertEmotion && ROBOT.emotion !== scheduledRevertEmotion) return;

    // 姿勢(sit / crawl / swim / dive)は変えず、感情モーションだけ自然体(normal)へ戻す
    ROBOT.emotion = 'normal';
    ROBOT.bulbEmotion = null;
    scheduledRevertEmotion = null;
    if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
    if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  }, waitMs);
}

function computeStepDurationSec(stepKind, diffSub, horizDist, hRank, wRank, horizSteps = 1) {
  const heavyMul = 0.88 + wRank * 0.06;
  const absDiff = Math.abs(diffSub || 0);
  const hSteps = Math.max(1, Number(horizSteps) || 1);

  if (stepKind === 'arc_fall') {
    return Math.max(0.62, Math.min(1.35, (0.44 + Math.sqrt(Math.max(3, absDiff)) * 0.14 + Math.max(0, hSteps - 2) * 0.045) * heavyMul));
  }
  if (stepKind === 'scramble_climb') {
    const heightEase = 1.24 - hRank * 0.07;
    return Math.max(0.56, (0.40 + absDiff * 0.16 * heightEase) * heavyMul);
  }
  if (stepKind === 'land_from_water') {
    return Math.max(0.64, (0.48 + Math.max(1, absDiff) * 0.14) * heavyMul);
  }
  if (stepKind === 'enter_water') {
    if (diffSub < 0) {
      return Math.max(0.56, Math.min(1.25, (0.46 + Math.sqrt(Math.max(1, absDiff)) * 0.11 + Math.max(0, hSteps - 1) * 0.04) * heavyMul));
    }
    return Math.max(0.44, 0.44 * heavyMul);
  }
  if (stepKind === 'enter_spring') {
    if (diffSub < 0) {
      return Math.max(0.56, Math.min(1.20, (0.44 + Math.sqrt(Math.max(1, absDiff)) * 0.12 + Math.max(0, hSteps - 1) * 0.045) * heavyMul));
    }
    return Math.max(0.42, 0.42 * heavyMul);
  }
  if (stepKind === 'spring_walk') {
    return Math.max(0.40, (Math.max(0.16, horizDist) / 0.38) * heavyMul);
  }
  if (stepKind === 'stairs_up') {
    return Math.max(0.38, (0.34 + absDiff * 0.09) * heavyMul);
  }
  if (stepKind === 'safe_drop') {
    return Math.max(0.42, (0.34 + Math.sqrt(Math.max(1, absDiff)) * 0.13) * heavyMul);
  }
  if (stepKind === 'high_drop') {
    return Math.max(0.58, (0.44 + Math.sqrt(Math.max(1, absDiff)) * 0.17) * heavyMul);
  }
  if (stepKind === 'jump_step') {
    return Math.max(0.46, (0.40 + absDiff * 0.06) * heavyMul);
  }
  if (stepKind === 'waterfall_fall') {
    return 0.95;
  }
  if (stepKind === 'swim') {
    return Math.max(0.42, (Math.max(0.18, horizDist) / 0.40) * heavyMul);
  }
  return Math.max(0.34, (Math.max(0.16, horizDist) / WALK_SPEED_WORLD) * heavyMul);
}

// ============================================================================
// 【軽量水しぶきプール（スマホ負荷対策：起動時1セット生成・使い回し方式）】
// ============================================================================
const SPLASH_POOL_MAX = 20;
const splashGroup = new THREE.Group();
splashGroup.visible = false;
scene.add(splashGroup);

const splashDropGeo = new THREE.BoxGeometry(0.055, 0.055, 0.055);
const splashDrops = [];
for (let i = 0; i < SPLASH_POOL_MAX; i++) {
  const mat = new THREE.MeshBasicMaterial({
    color: (i % 3 === 0) ? 0xffffff : 0xbae6fd,
    transparent: true,
    opacity: 0.92,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(splashDropGeo, mat);
  mesh.visible = false;
  splashGroup.add(mesh);
  splashDrops.push({ mesh, mat, vx: 0, vy: 0, vz: 0, baseScale: 1, active: false });
}

const splashRingGeo = new THREE.RingGeometry(0.06, 0.11, 24);
splashRingGeo.rotateX(-Math.PI / 2);
const splashRings = [];
for (let i = 0; i < 2; i++) {
  const mat = new THREE.MeshBasicMaterial({
    color: (i === 0) ? 0xffffff : 0x7dd3fc,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.85,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(splashRingGeo, mat);
  mesh.visible = false;
  splashGroup.add(mesh);
  splashRings.push({ mesh, mat, delay: i * 0.12, maxScale: 3.0, active: false });
}

const splashAnim = {
  active: false,
  elapsed: 0,
  duration: 0.72,
  originY: 0
};

function triggerWaterSplash(wx, wy, wz, hRank = 1, wRank = 1, dropSubY = 1, isSpring = false) {
  const h = Math.max(1, Math.min(5, Math.round(hRank || 1)));
  const w = Math.max(1, Math.min(5, Math.round(wRank || 1)));
  const drop = Math.max(1, Math.min(8, Math.round(dropSubY || 1)));
  const sizeScore = (h + w) * 0.5;
  const impact = Math.min(1.65, 0.72 + (sizeScore - 1) * 0.16 + Math.min(4, drop - 1) * 0.12);
  const count = Math.max(5, Math.min(SPLASH_POOL_MAX, Math.round(3 + sizeScore * 2.8 + Math.min(3, drop) * 1.0)));

  splashAnim.active = true;
  splashAnim.elapsed = 0;
  splashAnim.duration = 0.58 + sizeScore * 0.045;
  splashAnim.originY = wy;
  splashGroup.visible = true;

  for (let i = 0; i < SPLASH_POOL_MAX; i++) {
    const d = splashDrops[i];
    if (i < count) {
      const ang = (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const spreadSpd = (0.32 + Math.random() * 0.42) * impact * (isSpring ? 0.85 : 1.05);
      const upSpd = (1.15 + Math.random() * 0.75) * impact * (isSpring ? 0.90 : 1.05);
      d.active = true;
      d.mesh.visible = true;
      d.mesh.position.set(wx + Math.cos(ang) * 0.05, wy + 0.02, wz + Math.sin(ang) * 0.05);
      d.vx = Math.cos(ang) * spreadSpd;
      d.vy = upSpd;
      d.vz = Math.sin(ang) * spreadSpd;
      d.baseScale = (0.52 + sizeScore * 0.16) * (0.80 + Math.random() * 0.40);
      d.mesh.scale.setScalar(d.baseScale);
      d.mat.opacity = 0.95;
    } else {
      d.active = false;
      d.mesh.visible = false;
    }
  }

  const ringBaseMax = (1.6 + sizeScore * 0.65 + Math.min(3, drop) * 0.25) * (isSpring ? 0.78 : 1.15);
  splashRings.forEach((rg, idx) => {
    const enableSecond = (idx === 0) || (sizeScore >= 2.5 || drop >= 2);
    rg.active = enableSecond;
    rg.delay = idx * 0.10;
    rg.maxScale = ringBaseMax * (idx === 0 ? 1.0 : 1.32);
    rg.mesh.position.set(wx, wy + 0.015 + idx * 0.004, wz);
    rg.mesh.scale.setScalar(0.5);
    rg.mesh.visible = false;
    rg.mat.opacity = 0.88;
  });
}

function updateWaterSplash(dt) {
  if (!splashAnim.active) return;
  splashAnim.elapsed += dt;
  const u = splashAnim.elapsed / splashAnim.duration;
  if (u >= 1) {
    splashAnim.active = false;
    splashGroup.visible = false;
    splashDrops.forEach(d => { d.active = false; d.mesh.visible = false; });
    splashRings.forEach(r => { r.active = false; r.mesh.visible = false; });
    return;
  }

  const gravity = 4.6;
  for (let i = 0; i < splashDrops.length; i++) {
    const d = splashDrops[i];
    if (!d.active) continue;
    d.vy -= gravity * dt;
    d.mesh.position.x += d.vx * dt;
    d.mesh.position.y += d.vy * dt;
    d.mesh.position.z += d.vz * dt;
    d.mesh.rotation.x += 5.5 * dt;
    d.mesh.rotation.z += 4.2 * dt;

    if (d.mesh.position.y < splashAnim.originY - 0.05 && d.vy < 0) {
      d.active = false;
      d.mesh.visible = false;
      continue;
    }
    const fade = Math.max(0, 1 - u * 1.15);
    d.mat.opacity = fade * 0.92;
    d.mesh.scale.setScalar(Math.max(0.15, d.baseScale * (1 - u * 0.55)));
  }

  for (let i = 0; i < splashRings.length; i++) {
    const rg = splashRings[i];
    if (!rg.active) continue;
    const localT = splashAnim.elapsed - rg.delay;
    if (localT < 0) {
      rg.mesh.visible = false;
      continue;
    }
    const ru = Math.min(1, localT / Math.max(0.25, splashAnim.duration - rg.delay));
    rg.mesh.visible = ru < 1;
    const sc = 0.5 + (rg.maxScale - 0.5) * (1 - Math.pow(1 - ru, 2));
    rg.mesh.scale.setScalar(sc);
    rg.mat.opacity = Math.max(0, (1 - ru) * 0.85);
  }
}

function fireStepSplashIfNeeded(st) {
  if (!st || !st.splash || st.splashFired) return;
  st.splashFired = true;
  const dropSubY = Math.max(1, Math.abs(st.diffSub || 1));
  const isSpring = Boolean(st.inSpring || st.stepKind === 'enter_spring');
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;
  const surfaceY = isSpring
    ? (st.ey - getSpringBottomOffset(sSpec.scaleY) + 0.15)
    : (WATER_SURFACE_Y + 0.02);
  triggerWaterSplash(st.ex, surfaceY, st.ez, st.hRank, st.wRank, dropSubY, isSpring);
}

function startNextQueuedStep() {
  if (!walkQueue.length) {
    activeStep = null;
    isWalkingSteps = false;
    currentWalkStepKind = 'flat';
    currentWalkInSpring = false;
    const arrival = pendingArrivalMotion;
    pendingArrivalMotion = null;
    if (arrival) {
      ROBOT.emotion = arrival.finalEmotion;
      ROBOT.bulbEmotion = null;
      if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
      if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
      scheduleEmotionRevertToNormal(arrival.holdMs, arrival.keepEmotion);
    }
    return false;
  }

  const next = walkQueue.shift();
  const AE = window.ActionEngine;
  const stats = AE ? AE.getBodyStats() : { hRank: 1, wRank: 1 };
  const sx = currentVisualPos.x;
  const sy = currentVisualPos.y;
  const sz = currentVisualPos.z;
  const horizDist = Math.hypot(next.x - sx, next.z - sz);
  const diffSub = Number.isFinite(next.diffSub) ? next.diffSub : Math.round((next.y - sy) / 0.20);
  const horizSteps = Number.isFinite(next.horizSteps) ? next.horizSteps : Math.max(1, Math.round(horizDist / 0.20));
  let kind = next.stepKind || 'flat';
  if ((kind === 'stairs_up' || kind === 'scramble_climb') && diffSub <= 0) kind = 'flat';
  if ((kind === 'safe_drop' || kind === 'high_drop' || kind === 'arc_fall') && diffSub >= 0) kind = 'flat';

  const duration = computeStepDurationSec(kind, diffSub, horizDist, stats.hRank, stats.wRank, horizSteps);

  activeStep = {
    sx, sy, sz,
    ex: next.x, ey: next.y, ez: next.z,
    rotY: next.rotY,
    posture: next.posture,
    inWater: next.inWater,
    inSpring: Boolean(next.inSpring),
    stepKind: kind,
    diffSub,
    horizSteps,
    splash: Boolean(next.splash),
    splashFired: false,
    hRank: stats.hRank,
    wRank: stats.wRank,
    elapsed: 0,
    duration,
    ghostLinear: Boolean(next.ghostLinear)
  };

  currentWalkPosture = next.posture;
  currentWalkInWater = next.inWater;
  currentWalkInSpring = Boolean(next.inSpring);
  currentWalkRotY = next.rotY;
  currentWalkStepKind = kind;
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  return true;
}

window.playRobotTurnMotion = function(opts = {}) {
  clearEmotionRevertTimer();
  const AE = window.ActionEngine;
  const stats = AE ? AE.getBodyStats() : { wRank: 1 };
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;
  const rawPath = Array.isArray(opts.stepPath) ? opts.stepPath : [];
  const finalEmotion = (typeof POSE_TABLE !== 'undefined' && POSE_TABLE[opts.finalEmotion]) ? opts.finalEmotion : 'normal';
  const holdMs = Number.isFinite(opts.holdMs) ? opts.holdMs : 5000;
  const keepEmotion = Boolean(opts.keepEmotion);
  const ghostLinear = Boolean(opts.ghostLinear);

  if (rawPath.length > 0 && AE && typeof AE.getFootprintRect === 'function') {
    walkQueue = rawPath.map(st => {
      const rect = AE.getFootprintRect(st.absX, st.absZ, stats.wRank);
      const inSpring = Boolean(st.inSpring);
      const wy = st.inWater
        ? (st.subY * 0.20 - 0.10)
        : (inSpring ? (st.subY * 0.20 + getSpringBottomOffset(sSpec.scaleY)) : (st.subY * 0.20));
      return {
        x: rect.centerWX,
        y: wy,
        z: rect.centerWZ,
        rotY: Number.isFinite(st.rotY) ? st.rotY : (ROBOT.rotY || 0),
        posture: st.posture || 'stand',
        inWater: Boolean(st.inWater),
        inSpring,
        stepKind: st.stepKind || 'flat',
        diffSub: Number.isFinite(st.diffSub) ? st.diffSub : null,
        horizSteps: Number.isFinite(st.horizSteps) ? st.horizSteps : null,
        splash: Boolean(st.splash),
        ghostLinear
      };
    });
    isWalkingSteps = true;
    pendingArrivalMotion = { finalEmotion, holdMs, keepEmotion };
    ROBOT.emotion = 'normal';
    ROBOT.bulbEmotion = null;
    startNextQueuedStep();
    if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
    if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
    return;
  }

  clearWalkAnimationState();
  ROBOT.emotion = finalEmotion;
  ROBOT.bulbEmotion = null;
  if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  scheduleEmotionRevertToNormal(holdMs, keepEmotion);
};

// 歩種ごとの自然な3D軌道座標（ブロック貫通防止・放物線落下・海＆湧き水ダイブ／平ら入水）
function evaluateActiveStepTrajectory(st, u, scaleY) {
  const { sx, sy, sz, ex, ey, ez, stepKind, diffSub, horizSteps, ghostLinear } = st;
  const dx = ex - sx, dy = ey - sy, dz = ez - sz;

  if (ghostLinear || stepKind === 'flat' || stepKind === 'swim' || stepKind === 'spring_walk') {
    const waterBlend = (st.inWater || st.posture === 'crawl' || st.posture === 'swim' || st.posture === 'dive') ? 1 : 0;
    return { x: sx + dx * u, y: sy + dy * u, z: sz + dz * u, waterBlend, phaseTag: stepKind, localU: u };
  }

  // 放物線落下（3段以上の崖から歩いて前へ弧を描いて着地・建物屋根着地含む）
  if (stepKind === 'arc_fall') {
    const dropAbs = Math.abs(diffSub || 0);
    const isHigh = dropAbs > (st.hRank || 1);
    const fallEnd = isHigh ? 0.76 : 0.80;
    if (u < fallEnd) {
      const p = u / fallEnd;
      const launchArc = Math.sin(p * Math.PI) * Math.min(0.14, 0.05 + scaleY * 0.06);
      const grav = p * p;
      return {
        x: sx + dx * p,
        y: sy + dy * grav + launchArc,
        z: sz + dz * p,
        waterBlend: st.posture === 'crawl' ? 1 : 0,
        phaseTag: isHigh ? 'drop_fall_high' : 'drop_fall',
        localU: p
      };
    }
    const p = (u - fallEnd) / (1 - fallEnd);
    return {
      x: ex,
      y: ey,
      z: ez,
      waterBlend: st.posture === 'crawl' ? 1 : 0,
      phaseTag: isHigh ? 'drop_land_high' : 'drop_land',
      localU: p
    };
  }

  // 湧き水（浅瀬）へ入る：高所からは放物線飛び込み＋着水時水しぶき／平らからは静かに跨ぎ入り
  if (stepKind === 'enter_spring') {
    if (diffSub < 0) {
      if ((horizSteps || 1) >= 2) {
        const fallEnd = 0.74;
        if (u < fallEnd) {
          const p = u / fallEnd;
          const launchArc = Math.sin(p * Math.PI) * Math.min(0.14, 0.05 + scaleY * 0.06);
          const grav = p * p;
          return {
            x: sx + dx * p,
            y: sy + dy * grav + launchArc,
            z: sz + dz * p,
            waterBlend: 0,
            phaseTag: 'drop_fall',
            localU: p
          };
        }
        fireStepSplashIfNeeded(st);
        const p = (u - fallEnd) / (1 - fallEnd);
        return { x: ex, y: ey, z: ez, waterBlend: 0, phaseTag: 'drop_land', localU: p };
      }

      if (u < 0.34) {
        const p = smooth01(u / 0.34);
        const hop = Math.sin(p * Math.PI) * Math.min(0.06, 0.03 + scaleY * 0.03);
        return { x: sx + dx * (0.68 * p), y: sy + hop, z: sz + dz * (0.68 * p), waterBlend: 0, phaseTag: 'drop_stepout', localU: p };
      }
      if (u < 0.72) {
        const p = (u - 0.34) / 0.38;
        const grav = p * p;
        return { x: sx + dx * (0.68 + 0.32 * p), y: sy + dy * grav, z: sz + dz * (0.68 + 0.32 * p), waterBlend: 0, phaseTag: 'drop_fall', localU: p };
      }
      fireStepSplashIfNeeded(st);
      const p = (u - 0.72) / 0.28;
      return { x: ex, y: ey, z: ez, waterBlend: 0, phaseTag: 'drop_land', localU: p };
    }
    const stepArc = Math.sin(u * Math.PI) * Math.min(0.05, 0.03 + scaleY * 0.02);
    return { x: sx + dx * smooth01(u), y: sy + dy * smooth01(u) + stepArc, z: sz + dz * smooth01(u), waterBlend: 0, phaseTag: 'spring_walk', localU: u };
  }

  // 階段・小段差登り
  if (stepKind === 'stairs_up') {
    if (u < 0.48) {
      const p = smooth01(u / 0.48);
      const liftArc = Math.sin(p * Math.PI) * Math.min(0.05, 0.03 + scaleY * 0.03);
      return {
        x: sx + dx * (0.24 * p),
        y: sy + dy * p + liftArc,
        z: sz + dz * (0.24 * p),
        waterBlend: st.posture === 'crawl' ? 1 : 0,
        phaseTag: 'stairs_lift',
        localU: p
      };
    }
    const p = smooth01((u - 0.48) / 0.52);
    return {
      x: sx + dx * (0.24 + 0.76 * p),
      y: ey,
      z: sz + dz * (0.24 + 0.76 * p),
      waterBlend: st.posture === 'crawl' ? 1 : 0,
      phaseTag: 'stairs_step',
      localU: p
    };
  }

  // よじ登り（L字3段階）
  if (stepKind === 'scramble_climb') {
    if (u < 0.18) {
      const p = smooth01(u / 0.18);
      return {
        x: sx + dx * (0.16 * p),
        y: sy,
        z: sz + dz * (0.16 * p),
        waterBlend: 0,
        phaseTag: 'climb_approach',
        localU: p
      };
    }
    if (u < 0.76) {
      const p = smooth01((u - 0.18) / 0.58);
      return {
        x: sx + dx * (0.16 + 0.08 * p),
        y: sy + dy * p,
        z: sz + dz * (0.16 + 0.08 * p),
        waterBlend: 0,
        phaseTag: 'climb_pull',
        localU: p
      };
    }
    const p = smooth01((u - 0.76) / 0.24);
    const hop = Math.sin(p * Math.PI) * 0.025;
    return {
      x: sx + dx * (0.24 + 0.76 * p),
      y: ey + hop,
      z: sz + dz * (0.24 + 0.76 * p),
      waterBlend: st.posture === 'crawl' ? p : 0,
      phaseTag: 'climb_mantle',
      localU: p
    };
  }

  // 海から地上へ上がる
  if (stepKind === 'land_from_water') {
    if (u < 0.24) {
      const p = smooth01(u / 0.24);
      return {
        x: sx + dx * (0.20 * p),
        y: sy,
        z: sz + dz * (0.20 * p),
        waterBlend: 1 - 0.25 * p,
        phaseTag: 'land_approach',
        localU: p
      };
    }
    if (u < 0.76) {
      const p = smooth01((u - 0.24) / 0.52);
      return {
        x: sx + dx * (0.20 + 0.08 * p),
        y: sy + dy * p,
        z: sz + dz * (0.20 + 0.08 * p),
        waterBlend: Math.max(0, 0.75 * (1 - p)),
        phaseTag: 'climb_pull',
        localU: p
      };
    }
    const p = smooth01((u - 0.76) / 0.24);
    return {
      x: sx + dx * (0.28 + 0.72 * p),
      y: ey + Math.sin(p * Math.PI) * 0.02,
      z: sz + dz * (0.28 + 0.72 * p),
      waterBlend: st.posture === 'crawl' ? p : 0,
      phaseTag: 'climb_mantle',
      localU: p
    };
  }

  // 段差を下りる／高所飛び降り／真下掘り落下
  if (stepKind === 'safe_drop' || stepKind === 'high_drop') {
    const isHigh = (stepKind === 'high_drop');
    const isVerticalOnly = (Math.hypot(dx, dz) < 0.02);
    const stepOutEnd = isVerticalOnly ? 0.08 : 0.34;
    const fallEnd = isHigh ? 0.74 : 0.80;
    if (u < stepOutEnd) {
      const p = smooth01(u / Math.max(0.01, stepOutEnd));
      const smallHop = isVerticalOnly ? 0 : (Math.sin(p * Math.PI) * Math.min(0.05, 0.025 + scaleY * 0.02));
      return {
        x: sx + dx * (0.74 * p),
        y: sy + smallHop,
        z: sz + dz * (0.74 * p),
        waterBlend: st.posture === 'crawl' ? 1 : 0,
        phaseTag: 'drop_stepout',
        localU: p
      };
    }
    if (u < fallEnd) {
      const p = (u - stepOutEnd) / (fallEnd - stepOutEnd);
      const grav = p * p;
      return {
        x: sx + dx * (0.74 + 0.26 * p),
        y: sy + dy * grav,
        z: sz + dz * (0.74 + 0.26 * p),
        waterBlend: st.posture === 'crawl' ? 1 : 0,
        phaseTag: isHigh ? 'drop_fall_high' : 'drop_fall',
        localU: p
      };
    }
    const p = (u - fallEnd) / (1 - fallEnd);
    return {
      x: ex,
      y: ey,
      z: ez,
      waterBlend: st.posture === 'crawl' ? 1 : 0,
      phaseTag: isHigh ? 'drop_land_high' : 'drop_land',
      localU: p
    };
  }

  // 陸から海へ入る
  if (stepKind === 'enter_water') {
    if (diffSub < 0) {
      if ((horizSteps || 1) >= 2) {
        const fallEnd = 0.76;
        if (u < fallEnd) {
          const p = u / fallEnd;
          const launchArc = Math.sin(p * Math.PI) * Math.min(0.14, 0.05 + scaleY * 0.06);
          const grav = p * p;
          return {
            x: sx + dx * p,
            y: sy + dy * grav + launchArc,
            z: sz + dz * p,
            waterBlend: smooth01(p),
            phaseTag: p < 0.45 ? 'water_dive_out' : 'water_splash',
            localU: p
          };
        }
        fireStepSplashIfNeeded(st);
        const p = (u - fallEnd) / (1 - fallEnd);
        const dip = -Math.sin(p * Math.PI) * 0.06;
        return { x: ex, y: ey + dip, z: ez, waterBlend: 1, phaseTag: 'water_settle', localU: p };
      }

      if (u < 0.34) {
        const p = smooth01(u / 0.34);
        const arc = Math.sin(p * Math.PI) * Math.min(0.08, 0.04 + scaleY * 0.04);
        return {
          x: sx + dx * (0.62 * p),
          y: sy + arc,
          z: sz + dz * (0.62 * p),
          waterBlend: p * 0.55,
          phaseTag: 'water_dive_out',
          localU: p
        };
      }
      if (u < 0.74) {
        const p = (u - 0.34) / 0.40;
        const grav = p * p;
        return {
          x: sx + dx * (0.62 + 0.38 * p),
          y: sy + dy * grav,
          z: sz + dz * (0.62 + 0.38 * p),
          waterBlend: 0.55 + 0.45 * p,
          phaseTag: 'water_splash',
          localU: p
        };
      }
      fireStepSplashIfNeeded(st);
      const p = (u - 0.74) / 0.26;
      const dip = -Math.sin(p * Math.PI) * 0.06;
      return {
        x: ex,
        y: ey + dip,
        z: ez,
        waterBlend: 1,
        phaseTag: 'water_settle',
        localU: p
      };
    }
    const p = smooth01(u);
    return {
      x: sx + dx * p,
      y: sy + dy * p,
      z: sz + dz * p,
      waterBlend: p,
      phaseTag: p < 0.45 ? 'flat' : 'water_settle',
      localU: p
    };
  }

  // ジャンプ移動
  if (stepKind === 'jump_step') {
    const landStart = 0.82;
    if (u < landStart) {
      const p = u / landStart;
      const hT = (diffSub > 0) ? Math.pow(p, 1.35) : p;
      const apex = Math.max(sy, ey) + Math.max(0.14, 0.10 + scaleY * 0.14);
      const baseY = sy + dy * smooth01(p);
      const arc = 4 * p * (1 - p) * Math.max(0.08, apex - Math.max(sy, ey));
      return {
        x: sx + dx * hT,
        y: baseY + arc,
        z: sz + dz * hT,
        waterBlend: st.inWater ? p : 0,
        phaseTag: 'jump_air',
        localU: p
      };
    }
    const p = (u - landStart) / (1 - landStart);
    return {
      x: ex,
      y: ey,
      z: ez,
      waterBlend: st.inWater ? 1 : 0,
      phaseTag: 'drop_land',
      localU: p
    };
  }

  // 大滝落下
  if (stepKind === 'waterfall_fall') {
    const hT = Math.min(1, u * 2.2);
    const grav = u * u;
    return {
      x: sx + dx * hT,
      y: sy + dy * grav,
      z: sz + dz * hT,
      waterBlend: 0.4,
      phaseTag: 'drop_fall_high',
      localU: u
    };
  }

  return { x: sx + dx * u, y: sy + dy * u, z: sz + dz * u, waterBlend: st.inWater ? 1 : 0, phaseTag: 'flat', localU: u };
}

// キャラ視点の初期アングルを AI視点カメラ（ai_camera.js）と完全一致させる
function resetFpvToRobotFront() {
  const camMod = (window.AI_SYS && window.AI_SYS.camera) ? window.AI_SYS.camera : null;
  if (camMod && typeof camMod.getFaceLookOffsets === 'function') {
    const face = camMod.getFaceLookOffsets();
    fpvYawOffset = face.yawOff || 0;
    fpvPitch = Number.isFinite(face.pitch) ? face.pitch : -0.08;
  } else {
    fpvYawOffset = 0;
    fpvPitch = (ROBOT.posture === 'crawl') ? -0.04 : -0.08;
  }
  fpvZoomFactor = 1.0;
}

// 浅いくぼみでの地下モード誤発動を防ぐ厳密な地下判定
// （頭上に実際の天井ブロックがある、または地表から5段以上深く潜ったときだけ地下扱い）
function isRobotActuallyUnderground() {
  const AE = window.ActionEngine;
  if (AE && AE.state && AE.state.inWater) return false;
  if (AE && typeof AE.getRobotAbsPos === 'function' && typeof AE.getRobotBaseSubY === 'function' && typeof AE.hasSolidTerrainAtAbsSubY === 'function') {
    const stats = AE.getBodyStats();
    const { absX, absZ } = AE.getRobotAbsPos();
    const baseSubY = AE.getRobotBaseSubY();
    for (let up = stats.bodyHeight; up <= stats.bodyHeight + 12; up++) {
      if (AE.hasSolidTerrainAtAbsSubY(absX, baseSubY + up, absZ)) {
        return true;
      }
    }
    return baseSubY <= -5;
  }
  const h = getRobotHeightLevel();
  return (h <= -2 && h !== -99);
}

function getCamPhiLimits(mode) {
  if (mode === 'ground') return { min: 0.30, max: 1.38 };
  if (mode === 'underground') return { min: 1.05, max: 2.05 };
  return { min: 0.22, max: 1.62 };
}

function clampCamPhiForCurrentMode() {
  if (manualCameraMode === 'robot') {
    fpvPitch = Math.max(-1.35, Math.min(1.48, fpvPitch));
  } else {
    const lim = getCamPhiLimits(manualCameraMode);
    camPhi = Math.max(lim.min, Math.min(lim.max, camPhi));
  }
}

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
container.appendChild(renderer.domElement);

// ============================================================================
// 【照明土台ベース（WORLD_LIGHTING）：素材色を明確にする純白ベース＋演出ライト追加層】
// ・水色ライト（0xbae6fd）を廃止し、左右壁の極端な色差・天井の水色化を解消
// ・今後、夕焼け／夜／洞窟／松明などの演出ライトは effectGroup へそのまま付け足し可能
// ============================================================================
const baseAmbientLight = new THREE.AmbientLight(0xffffff, 0.82);
scene.add(baseAmbientLight);

const dirLight = new THREE.DirectionalLight(0xffffff, 0.24);
dirLight.position.set(8, 16, 10);
scene.add(dirLight);

const underLight = new THREE.DirectionalLight(0xffffff, 0.14);
underLight.position.set(-8, -10, -8);
scene.add(underLight);

const effectLightGroup = new THREE.Group();
scene.add(effectLightGroup);

window.WORLD_LIGHTING = {
  ambientLight: baseAmbientLight,
  keyLight: dirLight,
  fillLight: underLight,
  effectGroup: effectLightGroup,
  setBaseLights(opts = {}) {
    if (opts.ambientColor !== undefined) baseAmbientLight.color.set(opts.ambientColor);
    if (Number.isFinite(opts.ambientIntensity)) baseAmbientLight.intensity = opts.ambientIntensity;
    if (opts.keyColor !== undefined) dirLight.color.set(opts.keyColor);
    if (Number.isFinite(opts.keyIntensity)) dirLight.intensity = opts.keyIntensity;
    if (opts.fillColor !== undefined) underLight.color.set(opts.fillColor);
    if (Number.isFinite(opts.fillIntensity)) underLight.intensity = opts.fillIntensity;
  },
  resetBaseLights() {
    baseAmbientLight.color.setHex(0xffffff);
    baseAmbientLight.intensity = 0.82;
    dirLight.color.setHex(0xffffff);
    dirLight.intensity = 0.24;
    underLight.color.setHex(0xffffff);
    underLight.intensity = 0.14;
  },
  addEffectLight(lightObj) {
    if (lightObj) effectLightGroup.add(lightObj);
    return lightObj;
  },
  clearEffectLights() {
    while (effectLightGroup.children.length) {
      effectLightGroup.remove(effectLightGroup.children[0]);
    }
  }
};

const subCubeGeo = new THREE.BoxGeometry(0.2025, 0.2025, 0.2025);
const fullCubeEdgeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002));

const subEdgeCanvas = document.createElement('canvas');
subEdgeCanvas.width = 64; subEdgeCanvas.height = 64;
const seCtx = subEdgeCanvas.getContext('2d');
seCtx.fillStyle = '#ffffff'; seCtx.fillRect(0, 0, 64, 64);
seCtx.strokeStyle = 'rgba(15, 23, 42, 0.42)'; seCtx.lineWidth = 6;
seCtx.strokeRect(2, 2, 60, 60);
const subEdgeTex = new THREE.CanvasTexture(subEdgeCanvas);

const MAX_SUB_INSTANCES = 22000;
const opaqueSubMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
const opaqueSubMesh = new THREE.InstancedMesh(subCubeGeo, opaqueSubMat, MAX_SUB_INSTANCES);
opaqueSubMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
opaqueSubMesh.renderOrder = 0;
scene.add(opaqueSubMesh);

const glassDepthMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true, depthTest: true });
const glassDepthMesh = new THREE.InstancedMesh(subCubeGeo, glassDepthMat, MAX_SUB_INSTANCES);
glassDepthMesh.renderOrder = 9;
scene.add(glassDepthMesh);

const glassSubMat = new THREE.MeshLambertMaterial({
  color: 0xffffff, transparent: true, opacity: 0.20, depthWrite: false, depthTest: true, depthFunc: THREE.LessEqualDepth
});
const glassSubMesh = new THREE.InstancedMesh(subCubeGeo, glassSubMat, MAX_SUB_INSTANCES);
glassSubMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
glassSubMesh.renderOrder = 10;
glassDepthMesh.instanceMatrix = glassSubMesh.instanceMatrix;
scene.add(glassSubMesh);

const macroOutlineGroup = new THREE.Group();
scene.add(macroOutlineGroup);
const macroOutlineMat = new THREE.LineBasicMaterial({ color: 0x1e293b, transparent: true, opacity: 0.55 });

const itemGroup = new THREE.Group();
scene.add(itemGroup);

// 💧 湧き水スポット（浅瀬・水たまり）
const springWaterGroup = new THREE.Group();
scene.add(springWaterGroup);
let springRippleMesh = null;

function buildSpringWaterSpot() {
  while (springWaterGroup.children.length) springWaterGroup.remove(springWaterGroup.children[0]);
  const areaId = (typeof CURRENT_AREA_ID !== 'undefined') ? CURRENT_AREA_ID : 'home';
  if (areaId !== 'home') return;

  const sp = window.SPRING_SPOT || { absX: 7, absZ: -3, wRank: 3 };
  const AE = window.ActionEngine;
  const rect = AE ? AE.getFootprintRect(sp.absX, sp.absZ, sp.wRank) : { centerWX: 1.0, centerWZ: -1.0 };
  const baseSubY = AE ? AE.computeFootprintFloorSubY(sp.absX, sp.absZ, sp.wRank, 20) : 0;
  const baseY = baseSubY * 0.20;

  const rimMat = new THREE.MeshLambertMaterial({ color: 0xcbd5e1 });
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.35, 0.14, 16), rimMat);
  rim.position.set(rect.centerWX, baseY + 0.07, rect.centerWZ);

  const waterMat = new THREE.MeshLambertMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 0.22,
    transparent: true,
    opacity: 0.84
  });
  const pool = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.15, 16), waterMat);
  pool.position.set(rect.centerWX, baseY + 0.075, rect.centerWZ);

  springRippleMesh = new THREE.Mesh(
    new THREE.RingGeometry(0.08, 0.13, 20),
    new THREE.MeshBasicMaterial({ color: 0xe0f2fe, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
  );
  springRippleMesh.rotation.x = -Math.PI / 2;
  springRippleMesh.position.set(rect.centerWX, baseY + 0.16, rect.centerWZ);

  springWaterGroup.add(rim, pool, springRippleMesh);
}

// 🍎 島の西端：分割土ブロック5個 → リンゴ1個 交換所（天板上面＝屋根判定 2分割＝0.40 ぴったり一致）
const exchangeSpotGroup = new THREE.Group();
scene.add(exchangeSpotGroup);

function buildExchangeSpot() {
  while (exchangeSpotGroup.children.length) exchangeSpotGroup.remove(exchangeSpotGroup.children[0]);
  const areaId = (typeof CURRENT_AREA_ID !== 'undefined') ? CURRENT_AREA_ID : 'home';
  if (areaId !== 'home') return;

  const ex = window.EXCHANGE_SPOT || { absX: -8, absZ: 2, wRank: 2, needSoil: 5 };
  const AE = window.ActionEngine;
  const rect = AE ? AE.getFootprintRect(ex.absX, ex.absZ, ex.wRank) : { centerWX: -1.9, centerWZ: 0.1 };
  const baseSubY = AE ? AE.computeFootprintFloorSubY(ex.absX, ex.absZ, ex.wRank, 20) : 0;
  const baseY = baseSubY * 0.20;
  const roofH = ((AE && AE.CONST && AE.CONST.EXCHANGE_ROOF_HEIGHT_SUB) || 2) * 0.20;
  const deposited = (AE && AE.state && Number.isFinite(AE.state.exchangeSoilDeposited)) ? AE.state.exchangeSoilDeposited : 0;

  const g = new THREE.Group();
  g.position.set(rect.centerWX, baseY, rect.centerWZ);

  const boardThickness = 0.06;
  const bodyH = Math.max(0.16, roofH - boardThickness);
  const counterMat = new THREE.MeshLambertMaterial({ color: 0xd97706 });
  const counterTopMat = new THREE.MeshLambertMaterial({ color: 0xfef3c7 });
  const counter = new THREE.Mesh(new THREE.BoxGeometry(0.40, bodyH, 0.40), counterMat);
  counter.position.y = bodyH * 0.5;
  const topBoard = new THREE.Mesh(new THREE.BoxGeometry(0.44, boardThickness, 0.44), counterTopMat);
  topBoard.position.y = roofH - boardThickness * 0.5;
  g.add(counter, topBoard);

  const appleBody = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.11, 0.12), new THREE.MeshLambertMaterial({ color: 0xf87171 }));
  appleBody.position.set(-0.12, roofH + 0.055, -0.12);
  const appleStem = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.05, 0.035), new THREE.MeshLambertMaterial({ color: 0x4ade80 }));
  appleStem.position.set(-0.12, roofH + 0.13, -0.12);
  g.add(appleBody, appleStem);

  const c = document.createElement('canvas');
  c.width = 192; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(255, 251, 235, 0.95)';
  ctx.strokeStyle = '#d97706';
  ctx.lineWidth = 5;
  ctx.fillRect(4, 4, 184, 56);
  ctx.strokeRect(4, 4, 184, 56);
  ctx.fillStyle = '#92400e';
  ctx.font = 'bold 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`土5→🍎 (${deposited}/5)`, 96, 33);
  const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true }));
  sign.scale.set(0.86, 0.29, 1);
  sign.position.set(0, roofH + 0.44, 0);
  g.add(sign);

  const soilMat = new THREE.MeshLambertMaterial({ color: 0xb07d56 });
  for (let i = 0; i < Math.min(4, deposited); i++) {
    const sCube = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.075, 0.09), soilMat);
    sCube.position.set(0.12, roofH + 0.038 + i * 0.08, 0.12);
    g.add(sCube);
  }

  exchangeSpotGroup.add(g);
}

const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
const tempColor = new THREE.Color();
let subVoxelsMeta = [];

function rebuildTerrainAndItems() {
  while (macroOutlineGroup.children.length) macroOutlineGroup.remove(macroOutlineGroup.children[0]);
  while (itemGroup.children.length) itemGroup.remove(itemGroup.children[0]);
  subVoxelsMeta = [];

  const showLines = (CAM_VISUAL_STYLE === 'glass_line');
  opaqueSubMat.map = showLines ? subEdgeTex : null;
  opaqueSubMat.needsUpdate = true;
  glassSubMat.map = showLines ? subEdgeTex : null;
  glassSubMat.depthFunc = showLines ? THREE.LessDepth : THREE.LessEqualDepth;
  glassSubMat.opacity = showLines ? 0.18 : 0.22;
  glassSubMat.needsUpdate = true;

  let subIdx = 0;
  for (let x = -2; x <= 2; x++) {
    for (let z = -2; z <= 2; z++) {
      const topLv = HEIGHT_MAP[`${x},${z}`] ?? 0;
      for (let lv = AREA1_MIN_UNDER_LV; lv <= topLv; lv++) {
        const centerY = lv * 1.0 - 0.5;
        const chippedSet = CHIP_MAP[`${x},${z},${lv}`] || null;
        const isChipped = Boolean(chippedSet && Object.keys(chippedSet).length > 0);

        if (showLines) {
          const wire = new THREE.LineSegments(fullCubeEdgeGeo, macroOutlineMat);
          wire.position.set(x, centerY, z);
          macroOutlineGroup.add(wire);
        }

        for (let sy = 0; sy < 5; sy++) {
          const layerColorHex = getSubVoxelColorHex(lv, sy);
          for (let sx = 0; sx < 5; sx++) {
            for (let sz = 0; sz < 5; sz++) {
              if (isChipped && chippedSet[`${sx},${sy},${sz}`]) continue;
              if (!isExposedSubVoxel(x, z, lv, sx, sy, sz)) continue;
              if (subIdx >= MAX_SUB_INSTANCES) break;

              const wx = x + (sx - 2) * 0.20;
              const wy = (lv - 1) * 1.0 + sy * 0.20 + 0.10;
              const wz = z + (sz - 2) * 0.20;

              const isCavityWall = isChipped && (sy < 4) && isAdjacentToCarvedCavity(chippedSet, sx, sy, sz);
              const useChecker = showLines || isCavityWall;
              const shade = useChecker ? (((sx + sy + sz) % 2 === 0) ? 1.0 : 0.93) : 1.0;

              tempColor.setHex(layerColorHex).multiplyScalar(shade);
              opaqueSubMesh.setColorAt(subIdx, tempColor);
              glassSubMesh.setColorAt(subIdx, tempColor);

              const fullMat = new THREE.Matrix4();
              if (showLines) {
                fullMat.compose(new THREE.Vector3(wx, wy, wz), new THREE.Quaternion(), new THREE.Vector3(0.93, 0.93, 0.93));
              } else {
                fullMat.makeTranslation(wx, wy, wz);
              }

              const isWaterWall = isWaterFacingOuterSubVoxel(x, z, lv, sx, sy, sz);
              subVoxelsMeta.push({ idx: subIdx, gx: x, gz: z, sx, sy, sz, wx, wy, wz, lv, isChipped, isWaterWall, fullMat, visState: -1 });
              subIdx++;
            }
          }
        }
      }
    }
  }

  opaqueSubMesh.count = subIdx;
  glassDepthMesh.count = subIdx;
  glassSubMesh.count = subIdx;
  if (opaqueSubMesh.instanceColor) opaqueSubMesh.instanceColor.needsUpdate = true;
  if (glassSubMesh.instanceColor) glassSubMesh.instanceColor.needsUpdate = true;

  WORLD_ITEMS.forEach(it => {
    const topY = getSurfaceYAt(it.x, it.z, null, 1);
    let mesh;
    if (it.type === 'apple') {
      mesh = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.24), new THREE.MeshLambertMaterial({ color: 0xf87171 }));
      body.position.y = 0.11;
      const stem = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 0.06), new THREE.MeshLambertMaterial({ color: 0x4ade80 }));
      stem.position.y = 0.25;
      mesh.add(body, stem);
    } else if (it.type === 'flower') {
      mesh = new THREE.Group();
      const stem = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.20, 0.05), new THREE.MeshLambertMaterial({ color: 0x4ade80 }));
      stem.position.y = 0.10;
      const petal = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.08, 0.20), new THREE.MeshLambertMaterial({ color: 0xf472b6 }));
      petal.position.y = 0.22;
      mesh.add(stem, petal);
    } else if (it.type === 'stone') {
      mesh = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.24), new THREE.MeshLambertMaterial({ color: 0x94a3b8 }));
      mesh.position.y = 0.09;
    } else if (it.type === 'oil') {
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.24, 10), new THREE.MeshLambertMaterial({ color: 0xf59e0b }));
      mesh.position.y = 0.12;
    } else if (it.type === 'grass') {
      mesh = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.20, 0.22), new THREE.MeshLambertMaterial({ color: 0x4ade80 }));
      mesh.position.y = 0.10;
    } else {
      mesh = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.14), new THREE.MeshLambertMaterial({ color: 0xd4a373 }));
      mesh.position.y = 0.06;
    }
    mesh.position.set(it.x, topY, it.z);
    itemGroup.add(mesh);
  });

  if (window.ActionEngine && window.ActionEngine.state) {
    const curArea = (typeof CURRENT_AREA_ID !== 'undefined') ? CURRENT_AREA_ID : 'home';
    const soilMat = new THREE.MeshLambertMaterial({ color: 0xc28b59 });
    const soils = window.ActionEngine.state.worldSubSoils || {};
    Object.keys(soils).forEach(k => {
      const cnt = soils[k] || 0;
      if (cnt <= 0 || !k.startsWith(curArea + '|')) return;
      const parts = k.split('|');
      const coords = (parts[1] || '').split(',').map(Number);
      const floorSubY = Number(parts[2] || 0);
      if (coords.length < 2) return;
      const wx = (coords[0] - 2) * 0.20;
      const wz = (coords[1] - 2) * 0.20;
      for (let i = 0; i < cnt; i++) {
        const cube = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.18), soilMat);
        cube.position.set(wx, (floorSubY + i) * 0.20 + 0.09, wz);
        itemGroup.add(cube);
      }
    });

    const dropColorMap = { apple: 0xf87171, flower: 0xf472b6, stone: 0x94a3b8, oil: 0xf59e0b, grass: 0x4ade80, wood: 0xd4a373 };
    (window.ActionEngine.state.droppedItems || []).forEach(it => {
      if (it.areaId !== curArea || it.count <= 0) return;
      const wx = (it.absX - 2) * 0.20;
      const wz = (it.absZ - 2) * 0.20;
      const wy = (it.floorSubY || 0) * 0.20;
      const col = dropColorMap[it.id] || 0xd4a373;
      const dropMesh = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.20, 0.20), new THREE.MeshLambertMaterial({ color: col }));
      dropMesh.position.set(wx, wy + 0.10, wz);
      itemGroup.add(dropMesh);
    });
  }

  buildSpringWaterSpot();
  buildExchangeSpot();
}

const seaCanvas = document.createElement('canvas');
seaCanvas.width = 256; seaCanvas.height = 256;
const sCtx = seaCanvas.getContext('2d');
const radGrad = sCtx.createRadialGradient(128, 128, 40, 128, 128, 128);
radGrad.addColorStop(0.0, 'rgba(125,211,252,0.95)');
radGrad.addColorStop(0.65, 'rgba(56,189,248,0.92)');
radGrad.addColorStop(0.90, 'rgba(186,230,253,0.96)');
radGrad.addColorStop(1.0, 'rgba(255,255,255,1.0)');
sCtx.fillStyle = radGrad; sCtx.fillRect(0, 0, 256, 256);
sCtx.fillStyle = 'rgba(255,255,255,0.72)';
for (let i = 0; i < 55; i++) {
  const ang = (i / 55) * Math.PI * 2 + (i % 3) * 0.4, dist = 76 + (i * 17 % 48);
  sCtx.beginPath(); sCtx.arc(128 + Math.cos(ang) * dist, 128 + Math.sin(ang) * dist, 2 + (i % 4) * 1.3, 0, Math.PI * 2); sCtx.fill();
}
sCtx.clearRect(65, 65, 126, 126);
sCtx.strokeStyle = '#d4a373';
sCtx.lineWidth = 5;
sCtx.strokeRect(65, 65, 126, 126);

const seaGeo = new THREE.CircleGeometry(5.1, 48); seaGeo.rotateX(-Math.PI / 2);
const seaMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(seaCanvas), transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
const seaMesh = new THREE.Mesh(seaGeo, seaMat);
seaMesh.position.y = WATER_SURFACE_Y;
scene.add(seaMesh);

const wfCanvas = document.createElement('canvas');
wfCanvas.width = 256; wfCanvas.height = 256;
const wfCtx = wfCanvas.getContext('2d');
wfCtx.fillStyle = '#58c4f6'; wfCtx.fillRect(0, 0, 256, 256);
for (let i = 0; i < 36; i++) {
  const x = (i * 7) % 256, y = (i * 37) % 256, w = 3 + (i % 3) * 2, h = 45 + (i % 4) * 22;
  wfCtx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.55)' : 'rgba(224,242,254,0.45)';
  wfCtx.fillRect(x, y, w, h); if (y + h > 256) wfCtx.fillRect(x, y - 256, w, h);
}
wfCtx.fillStyle = 'rgba(255,255,255,0.82)';
for (let i = 0; i < 28; i++) {
  wfCtx.beginPath(); wfCtx.ellipse((i * 29 + 11) % 240 + 8, (i * 43 + 7) % 240 + 8, 6 + (i % 4) * 3, 2.5 + (i % 2) * 1.5, 0, 0, Math.PI * 2); wfCtx.fill();
}
const wfTex = new THREE.CanvasTexture(wfCanvas);
wfTex.wrapS = THREE.RepeatWrapping; wfTex.wrapT = THREE.RepeatWrapping; wfTex.repeat.set(3, 1.5);
const waterfallMat = new THREE.MeshBasicMaterial({ map: wfTex, transparent: true, opacity: 0.92, side: THREE.DoubleSide, depthWrite: false });
const waterfallMesh = new THREE.Mesh(new THREE.CylinderGeometry(5.1, 5.2, 7.45, 48, 1, true), waterfallMat);
waterfallMesh.position.y = -4.125;
scene.add(waterfallMesh);

const foamRingGeo = new THREE.RingGeometry(3.8, 6.3, 48); foamRingGeo.rotateX(-Math.PI / 2);
const foamRingMesh = new THREE.Mesh(foamRingGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
foamRingMesh.position.y = -7.85; scene.add(foamRingMesh);

const mistGeo = new THREE.CircleGeometry(14, 36); mistGeo.rotateX(-Math.PI / 2);
const mistMesh = new THREE.Mesh(mistGeo, new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.78, side: THREE.DoubleSide }));
mistMesh.position.y = -7.95; scene.add(mistMesh);

const turtleGroup = new THREE.Group();
const sMain = new THREE.MeshLambertMaterial({ color: 0xd6bfa3 }), sDark = new THREE.MeshLambertMaterial({ color: 0xb89f80 }), sAcc = new THREE.MeshLambertMaterial({ color: 0xe7d8c5 });
turtleGroup.add(new THREE.Mesh(new THREE.BoxGeometry(6.4, 1.4, 7.4), sMain));
const shMid = new THREE.Mesh(new THREE.BoxGeometry(5.0, 1.1, 5.8), sDark); shMid.position.y = 1.1; turtleGroup.add(shMid);
const shTop = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.8, 4.0), sAcc); shTop.position.y = 1.9; turtleGroup.add(shTop);
const tHead = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.3, 2.0), sMain); tHead.position.set(0, 0.2, 4.4); turtleGroup.add(tHead);
[[3.8,-0.2,2.4,0.3],[-3.8,-0.2,2.4,-0.3],[3.6,-0.2,-2.4,-0.2],[-3.6,-0.2,-2.4,0.2]].forEach(fc => {
  const fl = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.45, 1.5), sDark); fl.position.set(fc[0], fc[1], fc[2]); fl.rotation.y = fc[3]; turtleGroup.add(fl);
});
turtleGroup.position.y = -10.4; scene.add(turtleGroup);

const skyGroup = new THREE.Group(); scene.add(skyGroup);
const starGeo = new THREE.BufferGeometry(), starPos = [];
for (let i = 0; i < 420; i++) {
  const theta = Math.random() * 2 * Math.PI, phi = Math.acos(2 * Math.random() - 1), r = 46;
  starPos.push(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
}
starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
const starMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.45, transparent: true, opacity: 0.75 });
skyGroup.add(new THREE.Points(starGeo, starMat));

function addConstellation(name, pts, labelPos) {
  const pGeo = new THREE.BufferGeometry().setFromPoints(pts.map(p => new THREE.Vector3(p[0], p[1], p[2])));
  skyGroup.add(new THREE.Line(pGeo, new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.72 })));
  skyGroup.add(new THREE.Points(pGeo, new THREE.PointsMaterial({ color: 0xfde047, size: 0.85 })));
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(15,23,42,0.78)'; ctx.strokeStyle = 'rgba(125,211,252,0.85)'; ctx.lineWidth = 3;
  ctx.strokeRect(8, 8, 240, 48); ctx.fillRect(8, 8, 240, 48);
  ctx.fillStyle = '#bae6fd'; ctx.font = 'bold 24px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(name, 128, 32);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, opacity: 0.9 }));
  sp.scale.set(6.5, 1.65, 1); sp.position.set(labelPos[0], labelPos[1], labelPos[2]); skyGroup.add(sp);
}
addConstellation('🦢 はくちょう座', [[0,24,-22],[0,18,-26],[0,11,-30],[-7,18,-26],[7,18,-26]], [0,8,-30]);
addConstellation('👑 カシオペア座', [[-26,18,0],[-24,14,5],[-26,16,10],[-24,13,15],[-26,17,20]], [-26,9,10]);
addConstellation('🥄 北斗七星', [[26,20,-8],[26,17,-3],[25,15,2],[24,12,6],[24,8,10],[27,7,14],[27,11,11]], [26,4,5]);
addConstellation('🏹 オリオン座', [[-5,20,26],[5,20,26],[-2,14,28],[0,14,28],[2,14,28],[-5,8,26],[5,8,26]], [0,4,28]);

// ============================================================================
// 【コア②：キャラ骨格コア（🎲サイコロ箱型 ＆ 🦴本番3D骨組みリグ・削除禁止）】
// ============================================================================
const robotGroup = new THREE.Group();
const robotPoseGroup = new THREE.Group();
robotGroup.add(robotPoseGroup);
scene.add(robotGroup);

const matMainBlue   = new THREE.MeshLambertMaterial({ color: 0x38bdf8 });
const matLightBlue  = new THREE.MeshLambertMaterial({ color: 0xbae6fd });
const matDarkLimb   = new THREE.MeshLambertMaterial({ color: 0x0f172a });
const matStickJoint = new THREE.MeshLambertMaterial({ color: 0xfef08a });
const matStickBone  = new THREE.MeshLambertMaterial({ color: 0xf8fafc });
const matStickFrame = new THREE.MeshLambertMaterial({ color: 0x7dd3fc });
const sharedBulbMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });

// A. 🎲 サイコロ箱型モデル（boxRigGroup）
const boxRigGroup = new THREE.Group();
robotPoseGroup.add(boxRigGroup);

const boxBody = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.44, 0.32), matMainBlue);
boxBody.position.y = 0.34;
boxRigGroup.add(boxBody);

const boxHeadPivot = new THREE.Group();
boxHeadPivot.position.set(0, 0.56, 0);
boxRigGroup.add(boxHeadPivot);

const boxHead = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.36, 0.36), matLightBlue);
boxHead.position.y = 0.18;
boxHeadPivot.add(boxHead);

const boxEyeL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.10, 0.05), matDarkLimb);
boxEyeL.position.set(-0.09, 0.19, 0.18);
boxHeadPivot.add(boxEyeL);

const boxEyeR = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.10, 0.05), matDarkLimb);
boxEyeR.position.set(0.09, 0.19, 0.18);
boxHeadPivot.add(boxEyeR);

const boxBulb = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.12), sharedBulbMat);
boxBulb.position.y = 0.42;
boxHeadPivot.add(boxBulb);

const boxArmLPivot = new THREE.Group();
boxArmLPivot.position.set(-0.27, 0.50, 0);
const boxArmL = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.32, 0.12), matDarkLimb);
boxArmL.position.y = -0.15;
boxArmLPivot.add(boxArmL);
boxRigGroup.add(boxArmLPivot);

const boxArmRPivot = new THREE.Group();
boxArmRPivot.position.set(0.27, 0.50, 0);
const boxArmR = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.32, 0.12), matDarkLimb);
boxArmR.position.y = -0.15;
boxArmRPivot.add(boxArmR);
boxRigGroup.add(boxArmRPivot);

const boxTool = new THREE.Group();
const boxToolBar = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.32, 0.04), new THREE.MeshLambertMaterial({ color: 0xd4a373 }));
boxToolBar.position.set(0, -0.26, 0.12);
boxToolBar.rotation.x = Math.PI / 2.5;
const boxToolHead = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.05, 0.05), new THREE.MeshLambertMaterial({ color: 0x94a3b8 }));
boxToolHead.position.set(0, -0.26, 0.24);
boxTool.add(boxToolBar); boxTool.add(boxToolHead);
boxTool.visible = false;
boxArmRPivot.add(boxTool);

const boxLegLPivot = new THREE.Group();
boxLegLPivot.position.set(-0.11, 0.15, 0);
const boxLegL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.15, 0.14), matDarkLimb);
boxLegL.position.y = -0.07;
boxLegLPivot.add(boxLegL);
boxRigGroup.add(boxLegLPivot);

const boxLegRPivot = new THREE.Group();
boxLegRPivot.position.set(0.11, 0.15, 0);
const boxLegR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.15, 0.14), matDarkLimb);
boxLegR.position.y = -0.07;
boxLegRPivot.add(boxLegR);
boxRigGroup.add(boxLegRPivot);

// B. 🦴 本番3D骨組みモデル（stickRigGroup・Adobeモーション比較検証用・保持必須）
const stickRigGroup = new THREE.Group();
robotPoseGroup.add(stickRigGroup);
const SB = {};

function makeSphereJoint(r = 0.042) {
  return new THREE.Mesh(new THREE.SphereGeometry(r, 10, 10), matStickJoint);
}
function makeStickRod(len = 0.16, r = 0.022) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), matStickBone);
  m.position.y = -len / 2;
  return m;
}

SB.pelvis = new THREE.Group();
SB.pelvis.position.set(0, 0.38, 0);
stickRigGroup.add(SB.pelvis);
SB.pelvis.add(makeSphereJoint(0.048));
const pelvisBar = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.24, 8), matStickFrame);
pelvisBar.rotation.z = Math.PI / 2;
SB.pelvis.add(pelvisBar);

SB.chest = new THREE.Group();
SB.chest.position.set(0, 0.0, 0);
SB.pelvis.add(SB.chest);
const spineRod = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.020, 0.26, 8), matStickBone);
spineRod.position.y = 0.13;
SB.chest.add(spineRod);
const ribCage = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.09, 0.20, 10), matStickFrame);
ribCage.scale.set(1.0, 1.0, 0.62);
ribCage.position.y = 0.15;
SB.chest.add(ribCage);
const chestJoint = makeSphereJoint(0.042);
chestJoint.position.y = 0.15;
SB.chest.add(chestJoint);
const clavicleBar = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.38, 8), matStickBone);
clavicleBar.rotation.z = Math.PI / 2;
clavicleBar.position.y = 0.25;
SB.chest.add(clavicleBar);

SB.neck = new THREE.Group();
SB.neck.position.set(0, 0.26, 0);
SB.chest.add(SB.neck);
SB.neck.add(makeSphereJoint(0.036));
const neckRod = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.06, 8), matStickBone);
neckRod.position.y = 0.03;
SB.neck.add(neckRod);

SB.head = new THREE.Group();
SB.head.position.set(0, 0.06, 0);
SB.neck.add(SB.head);
const stickHeadMesh = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 12), matStickBone);
stickHeadMesh.scale.set(0.88, 1.12, 0.92);
stickHeadMesh.position.y = 0.14;
SB.head.add(stickHeadMesh);
const faceCrossV = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.24, 0.02), matDarkLimb);
faceCrossV.position.set(0, 0.14, 0.125);
SB.head.add(faceCrossV);
const faceCrossH = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.018, 0.02), matDarkLimb);
faceCrossH.position.set(0, 0.15, 0.125);
SB.head.add(faceCrossH);
const stickBulb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), sharedBulbMat);
stickBulb.position.y = 0.33;
SB.head.add(stickBulb);

SB.shoulderL = new THREE.Group();
SB.shoulderL.position.set(-0.19, 0.25, 0);
SB.chest.add(SB.shoulderL);
SB.shoulderL.add(makeSphereJoint(0.044));
SB.shoulderL.add(makeStickRod(0.16, 0.022));

SB.elbowL = new THREE.Group();
SB.elbowL.position.set(0, -0.16, 0);
SB.shoulderL.add(SB.elbowL);
SB.elbowL.add(makeSphereJoint(0.038));
SB.elbowL.add(makeStickRod(0.15, 0.020));

SB.wristL = new THREE.Group();
SB.wristL.position.set(0, -0.15, 0);
SB.elbowL.add(SB.wristL);
SB.wristL.add(makeSphereJoint(0.034));
const palmL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.07), matStickFrame);
palmL.position.y = -0.04;
SB.wristL.add(palmL);

SB.shoulderR = new THREE.Group();
SB.shoulderR.position.set(0.19, 0.25, 0);
SB.chest.add(SB.shoulderR);
SB.shoulderR.add(makeSphereJoint(0.044));
SB.shoulderR.add(makeStickRod(0.16, 0.022));

SB.elbowR = new THREE.Group();
SB.elbowR.position.set(0, -0.16, 0);
SB.shoulderR.add(SB.elbowR);
SB.elbowR.add(makeSphereJoint(0.038));
SB.elbowR.add(makeStickRod(0.15, 0.020));

SB.wristR = new THREE.Group();
SB.wristR.position.set(0, -0.15, 0);
SB.elbowR.add(SB.wristR);
SB.wristR.add(makeSphereJoint(0.034));
const palmR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.07), matStickFrame);
palmR.position.y = -0.04;
SB.wristR.add(palmR);

const stickTool = new THREE.Group();
const sToolBar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.34, 8), new THREE.MeshLambertMaterial({ color: 0xd4a373 }));
sToolBar.position.set(0, -0.04, 0.14);
sToolBar.rotation.x = Math.PI / 2.2;
const sToolHead = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.045, 0.05), new THREE.MeshLambertMaterial({ color: 0x94a3b8 }));
sToolHead.position.set(0, -0.04, 0.28);
stickTool.add(sToolBar); stickTool.add(sToolHead);
stickTool.visible = false;
SB.wristR.add(stickTool);

SB.hipL = new THREE.Group();
SB.hipL.position.set(-0.11, -0.02, 0);
SB.pelvis.add(SB.hipL);
SB.hipL.add(makeSphereJoint(0.044));
SB.hipL.add(makeStickRod(0.17, 0.025));

SB.kneeL = new THREE.Group();
SB.kneeL.position.set(0, -0.17, 0);
SB.hipL.add(SB.kneeL);
SB.kneeL.add(makeSphereJoint(0.040));
SB.kneeL.add(makeStickRod(0.16, 0.022));

SB.ankleL = new THREE.Group();
SB.ankleL.position.set(0, -0.16, 0);
SB.kneeL.add(SB.ankleL);
SB.ankleL.add(makeSphereJoint(0.034));
const stickFootL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.15), matStickFrame);
stickFootL.position.set(0, -0.02, 0.03);
SB.ankleL.add(stickFootL);

SB.hipR = new THREE.Group();
SB.hipR.position.set(0.11, -0.02, 0);
SB.pelvis.add(SB.hipR);
SB.hipR.add(makeSphereJoint(0.044));
SB.hipR.add(makeStickRod(0.17, 0.025));

SB.kneeR = new THREE.Group();
SB.kneeR.position.set(0, -0.17, 0);
SB.hipR.add(SB.kneeR);
SB.kneeR.add(makeSphereJoint(0.040));
SB.kneeR.add(makeStickRod(0.16, 0.022));

SB.ankleR = new THREE.Group();
SB.ankleR.position.set(0, -0.16, 0);
SB.kneeR.add(SB.ankleR);
SB.ankleR.add(makeSphereJoint(0.034));
const stickFootR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.15), matStickFrame);
stickFootR.position.set(0, -0.02, 0.03);
SB.ankleR.add(stickFootR);

// --- 2関節解析IK：体は垂直のまま、高い段の片足だけ股関節・膝・足首を曲げる ---
function computeLegIK(liftWorld, scaleY) {
  if (!Number.isFinite(liftWorld) || liftWorld <= 0.005 || scaleY <= 0.05) {
    return { hip: 0, knee: 0, ankle: 0 };
  }
  const L1 = 0.17, L2 = 0.16, D0 = L1 + L2;
  const h = Math.min(0.25, liftWorld / scaleY);
  const D = Math.max(0.075, D0 - h);
  const cosA = Math.max(-1, Math.min(1, (L1 * L1 + D * D - L2 * L2) / (2 * L1 * D)));
  const cosB = Math.max(-1, Math.min(1, (L1 * L1 + L2 * L2 - D * D) / (2 * L1 * L2)));
  const hip = -Math.acos(cosA);
  const knee = Math.PI - Math.acos(cosB);
  const ankle = -(hip + knee);
  return { hip, knee, ankle };
}

function getTargetCharacterWorldPos(useInstantRot = false) {
  const AE = window.ActionEngine;
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;
  const bSpec = BODY_SPECS[ROBOT.bodyType] || BODY_SPECS.slim1;

  if (AE && typeof AE.getFootprintRect === 'function') {
    const stats = AE.getBodyStats();
    const { absX, absZ } = AE.getRobotAbsPos();
    const rect = AE.getFootprintRect(absX, absZ, stats.wRank);
    const inWater = Boolean(AE.state && AE.state.inWater);
    const inSpring = !inWater && Boolean(AE.state && AE.state.inSpring);
    const onBuilding = !inWater && Boolean(AE.state && AE.state.onBuildingId);
    const baseSubY = AE.getRobotBaseSubY();
    let groundY = inWater
      ? (baseSubY * 0.20 - 0.10)
      : (inSpring ? (baseSubY * 0.20 + getSpringBottomOffset(sSpec.scaleY)) : (baseSubY * 0.20));
    let footLiftL = 0, footLiftR = 0;

    if (!inWater && !inSpring && !onBuilding && ROBOT.posture !== 'crawl' && typeof AE.getGroundYAtWorldXZ === 'function') {
      const rot = useInstantRot ? (ROBOT.rotY || 0) : (robotGroup.rotation.y || 0);
      const cosR = Math.cos(rot), sinR = Math.sin(rot);
      const footOff = 0.11 * bSpec.scaleX;
      const lx = rect.centerWX - footOff * cosR;
      const lz = rect.centerWZ + footOff * sinR;
      const rx = rect.centerWX + footOff * cosR;
      const rz = rect.centerWZ - footOff * sinR;

      const yL = AE.getGroundYAtWorldXZ(lx, lz, baseSubY);
      const yR = AE.getGroundYAtWorldXZ(rx, rz, baseSubY);
      const yC = AE.getGroundYAtWorldXZ(rect.centerWX, rect.centerWZ, baseSubY);
      const maxBend = Math.min(0.40, 0.34 * sSpec.scaleY);

      if (yL !== null && yR !== null) {
        const lowY = Math.min(yL, yR);
        const highY = Math.max(yL, yR);
        const diff = highY - lowY;
        if (diff <= maxBend) {
          groundY = lowY;
          footLiftL = Math.max(0, yL - lowY);
          footLiftR = Math.max(0, yR - lowY);
        } else {
          groundY = (yC !== null) ? Math.max(lowY, Math.min(highY, yC)) : highY;
          footLiftL = Math.max(0, Math.min(maxBend, yL - groundY));
          footLiftR = Math.max(0, Math.min(maxBend, yR - groundY));
        }
      } else if (yC !== null) {
        groundY = yC;
      }
    }

    return { x: rect.centerWX, y: groundY, z: rect.centerWZ, inWater, inSpring, onBuilding, footLiftL, footLiftR };
  }

  const gx = ROBOT.pos.x, gz = ROBOT.pos.z;
  const subX = ((ROBOT.pos.sx ?? 2) - 2) * 0.20, subZ = ((ROBOT.pos.sz ?? 2) - 2) * 0.20;
  return { x: gx + subX, y: getSurfaceYAt(gx, gz, ROBOT.pos.lv, bSpec.reqWidth), z: gz + subZ, inWater: false, inSpring: false, onBuilding: false, footLiftL: 0, footLiftR: 0 };
}

function applyRobotPoseGroupBlend(waterBlend, sSpec) {
  const b = Math.max(0, Math.min(1, Number(waterBlend) || 0));
  robotPoseGroup.rotation.x = (Math.PI / 2) * b;
  robotPoseGroup.position.set(0, 0.18 * sSpec.scaleY * b, -0.35 * sSpec.scaleY * b);
}

function applyRobotPoseGroupTransform(posture, inWater, sSpec) {
  const isSwimOrCrawl = (posture === 'crawl' || posture === 'swim' || posture === 'dive' || inWater);
  currentPoseWaterBlend = isSwimOrCrawl ? 1 : 0;
  applyRobotPoseGroupBlend(currentPoseWaterBlend, sSpec);
}

function syncRobot3DPosition(instant = false) {
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;
  const bSpec = BODY_SPECS[ROBOT.bodyType] || BODY_SPECS.slim1;
  const target = getTargetCharacterWorldPos(true);

  if (scheduledRevertEmotion && ROBOT.emotion !== scheduledRevertEmotion) {
    clearEmotionRevertTimer();
  }

  if (instant || !visualPosInitialized) {
    clearWalkAnimationState();
    clearEmotionRevertTimer();
    currentVisualPos.set(target.x, target.y, target.z);
    currentFootLiftL = target.footLiftL || 0;
    currentFootLiftR = target.footLiftR || 0;
    robotGroup.position.copy(currentVisualPos);
    robotGroup.rotation.y = ROBOT.rotY || 0;
    visualPosInitialized = true;
  }

  const isStick = (ROBOT.rigType === 'stick');
  stickRigGroup.visible = isStick;
  boxRigGroup.visible = !isStick;

  robotPoseGroup.scale.set(bSpec.scaleX, sSpec.scaleY, bSpec.scaleZ);

  if (!isWalkingSteps) {
    applyRobotPoseGroupTransform(ROBOT.posture, target.inWater, sSpec);
  }

  applyRobotBulbColor();
}

// --- 移動ステップ中の専用モーション ---
function applyActiveStepRigPose(t, st, traj) {
  const phaseTag = traj.phaseTag;
  const lu = traj.localU;
  const isStick = (ROBOT.rigType === 'stick');
  const hFactor = Math.max(0.75, 1.35 - (st.hRank || 1) * 0.12);

  boxTool.visible = false;
  stickTool.visible = false;

  if (phaseTag === 'swim' || phaseTag === 'land_approach' || phaseTag === 'water_settle') {
    const sw = Math.sin(t * 7.8);
    if (!isStick) {
      boxRigGroup.position.set(0, Math.sin(t * 3.5) * 0.025, 0);
      boxRigGroup.rotation.set(0, sw * 0.15, 0);
      boxHeadPivot.rotation.set(-Math.PI / 2.6, 0, 0);
      boxArmLPivot.rotation.set(-2.3 + sw * 0.65, 0, 0.35);
      boxArmRPivot.rotation.set(-2.3 - sw * 0.65, 0, -0.35);
      boxLegLPivot.position.y = 0.15; boxLegRPivot.position.y = 0.15;
      boxLegLPivot.rotation.set(-sw * 0.55, 0, 0);
      boxLegRPivot.rotation.set(sw * 0.55, 0, 0);
      return;
    }
    SB.pelvis.position.set(0, 0.38 + Math.sin(t * 3.5) * 0.025, 0);
    SB.pelvis.rotation.set(0, sw * 0.12, 0);
    SB.chest.rotation.set(0, sw * 0.18, 0);
    SB.neck.rotation.set(0, 0, 0);
    SB.head.rotation.set(-Math.PI / 2.5, 0, 0);
    SB.shoulderL.rotation.set(-2.45 + sw * 0.72, 0, 0.35); SB.elbowL.rotation.set(-0.35, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(-2.45 - sw * 0.72, 0, -0.35); SB.elbowR.rotation.set(-0.35, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    SB.hipL.rotation.set(-0.2 - sw * 0.55, 0, 0); SB.kneeL.rotation.set(0.35 + Math.max(0, sw) * 0.4, 0, 0); SB.ankleL.rotation.set(0, 0, 0);
    SB.hipR.rotation.set(-0.2 + sw * 0.55, 0, 0); SB.kneeR.rotation.set(0.35 + Math.max(0, -sw) * 0.4, 0, 0); SB.ankleR.rotation.set(0, 0, 0);
    return;
  }

  if (phaseTag === 'water_dive_out' || phaseTag === 'water_splash') {
    const reach = phaseTag === 'water_dive_out' ? smooth01(lu) : 1.0;
    if (!isStick) {
      boxRigGroup.position.set(0, 0, 0);
      boxRigGroup.rotation.set(0.18 * reach, 0, 0);
      boxHeadPivot.rotation.set(-0.45 * reach, 0, 0);
      boxArmLPivot.rotation.set(-2.6 * reach, 0, 0.22);
      boxArmRPivot.rotation.set(-2.6 * reach, 0, -0.22);
      boxLegLPivot.position.y = 0.15; boxLegRPivot.position.y = 0.15;
      boxLegLPivot.rotation.set(0.35 * reach, 0, 0);
      boxLegRPivot.rotation.set(0.25 * reach, 0, 0);
      return;
    }
    SB.pelvis.position.set(0, 0.38, 0);
    SB.pelvis.rotation.set(0.15 * reach, 0, 0);
    SB.chest.rotation.set(0.18 * reach, 0, 0);
    SB.neck.rotation.set(-0.25 * reach, 0, 0);
    SB.head.rotation.set(-0.35 * reach, 0, 0);
    SB.shoulderL.rotation.set(-2.7 * reach, 0, 0.20); SB.elbowL.rotation.set(-0.15, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(-2.7 * reach, 0, -0.20); SB.elbowR.rotation.set(-0.15, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    SB.hipL.rotation.set(0.25 * reach, 0, 0); SB.kneeL.rotation.set(0.20 * reach, 0, 0); SB.ankleL.rotation.set(0.20 * reach, 0, 0);
    SB.hipR.rotation.set(0.18 * reach, 0, 0); SB.kneeR.rotation.set(0.25 * reach, 0, 0); SB.ankleR.rotation.set(0.20 * reach, 0, 0);
    return;
  }

  if (phaseTag === 'climb_approach' || phaseTag === 'climb_pull' || phaseTag === 'climb_mantle') {
    const cyc = Math.sin(t * (9.5 + hFactor * 2.5));
    const isPull = (phaseTag === 'climb_pull');
    const isMantle = (phaseTag === 'climb_mantle');
    const mantleEase = isMantle ? (1 - lu) : 1;

    if (!isStick) {
      boxRigGroup.position.set(0, isPull ? Math.abs(cyc) * 0.025 : 0, 0);
      boxRigGroup.rotation.set(isPull ? 0.22 : (0.28 * mantleEase), 0, isPull ? cyc * 0.08 : 0);
      boxHeadPivot.rotation.set(isPull ? -0.35 : -0.15 * mantleEase, 0, 0);
      boxArmLPivot.rotation.set(isPull ? (-1.95 + cyc * 0.55) : (-1.1 * mantleEase), 0, 0.14);
      boxArmRPivot.rotation.set(isPull ? (-1.95 - cyc * 0.55) : (-1.1 * mantleEase), 0, -0.14);
      boxLegLPivot.position.y = 0.15; boxLegRPivot.position.y = 0.15;
      boxLegLPivot.rotation.set(isPull ? (-0.65 - cyc * 0.40) : (-0.35 * mantleEase), 0, 0);
      boxLegRPivot.rotation.set(isPull ? (-0.65 + cyc * 0.40) : (-0.35 * mantleEase), 0, 0);
      return;
    }

    SB.pelvis.position.set(0, 0.38 - (isMantle ? 0.04 * mantleEase : 0.02), 0);
    SB.pelvis.rotation.set(0.12 * mantleEase, isPull ? cyc * 0.08 : 0, isPull ? cyc * 0.05 : 0);
    SB.chest.rotation.set(isPull ? 0.24 : (0.30 * mantleEase), isPull ? -cyc * 0.10 : 0, 0);
    SB.neck.rotation.set(isPull ? -0.18 : 0, 0, 0);
    SB.head.rotation.set(isPull ? -0.28 : (-0.12 * mantleEase), 0, 0);

    const armL = isPull ? (-1.85 + cyc * 0.58) : (-1.15 * mantleEase);
    const armR = isPull ? (-1.85 - cyc * 0.58) : (-1.15 * mantleEase);
    const elbL = isPull ? (-0.55 - Math.max(0, cyc) * 0.45) : (-0.45 * mantleEase);
    const elbR = isPull ? (-0.55 - Math.max(0, -cyc) * 0.45) : (-0.45 * mantleEase);
    SB.shoulderL.rotation.set(armL, 0, 0.14); SB.elbowL.rotation.set(elbL, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(armR, 0, -0.14); SB.elbowR.rotation.set(elbR, 0, 0); SB.wristR.rotation.set(0, 0, 0);

    const legUpL = isPull ? (0.55 + Math.max(0, -cyc) * 0.55 * hFactor) : (0.45 * mantleEase);
    const legUpR = isPull ? (0.55 + Math.max(0, cyc) * 0.55 * hFactor) : (0.45 * mantleEase);
    SB.hipL.rotation.set(-legUpL, 0, 0); SB.kneeL.rotation.set(legUpL * 1.15, 0, 0); SB.ankleL.rotation.set(-0.25, 0, 0);
    SB.hipR.rotation.set(-legUpR, 0, 0); SB.kneeR.rotation.set(legUpR * 1.15, 0, 0); SB.ankleR.rotation.set(-0.25, 0, 0);
    return;
  }

  if (phaseTag === 'stairs_lift' || phaseTag === 'stairs_step') {
    const liftAmt = (phaseTag === 'stairs_lift' ? Math.sin(lu * Math.PI * 0.5) : (1 - lu)) * Math.min(1.0, 0.65 * hFactor);
    if (!isStick) {
      boxRigGroup.position.set(0, liftAmt * 0.03, 0);
      boxRigGroup.rotation.set(0.12, 0, liftAmt * 0.04);
      boxHeadPivot.rotation.set(-0.08, 0, 0);
      boxArmLPivot.rotation.set(-0.30 * liftAmt, 0, 0.08);
      boxArmRPivot.rotation.set(0.28 * liftAmt, 0, -0.08);
      boxLegLPivot.position.y = 0.15; boxLegRPivot.position.y = 0.15;
      boxLegLPivot.rotation.set(-0.78 * liftAmt, 0, 0);
      boxLegRPivot.rotation.set(0.24 * liftAmt, 0, 0);
      return;
    }
    SB.pelvis.position.set(0, 0.38 - 0.02 * (1 - liftAmt), 0);
    SB.pelvis.rotation.set(0.06, 0.05 * liftAmt, 0.03 * liftAmt);
    SB.chest.rotation.set(0.14, -0.05 * liftAmt, 0);
    SB.neck.rotation.set(-0.06, 0, 0);
    SB.head.rotation.set(-0.06, 0, 0);
    SB.shoulderL.rotation.set(-0.28 * liftAmt, 0, 0.08); SB.elbowL.rotation.set(-0.32, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(0.32 * liftAmt, 0, -0.08); SB.elbowR.rotation.set(-0.38, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    SB.hipL.rotation.set(-0.92 * liftAmt, 0, 0); SB.kneeL.rotation.set(1.05 * liftAmt, 0, 0); SB.ankleL.rotation.set(-0.18 * liftAmt, 0, 0);
    SB.hipR.rotation.set(0.22 * liftAmt, 0, 0); SB.kneeR.rotation.set(0.25, 0, 0); SB.ankleR.rotation.set(-0.10, 0, 0);
    return;
  }

  if (phaseTag === 'drop_stepout' || phaseTag === 'drop_fall' || phaseTag === 'drop_fall_high' || phaseTag === 'drop_land' || phaseTag === 'drop_land_high' || phaseTag === 'jump_air') {
    const isAir = (phaseTag === 'drop_fall' || phaseTag === 'drop_fall_high' || phaseTag === 'jump_air');
    const isHigh = (phaseTag === 'drop_fall_high' || phaseTag === 'drop_land_high');
    const isLand = (phaseTag === 'drop_land' || phaseTag === 'drop_land_high');

    if (isLand) {
      const squatCurve = Math.sin(lu * Math.PI);
      const squat = squatCurve * (isHigh ? 1.0 : 0.55);
      if (!isStick) {
        boxRigGroup.position.set(0, -0.09 * squat, 0);
        boxRigGroup.rotation.set(0.26 * squat, 0, isHigh ? Math.sin(lu * Math.PI * 2) * 0.08 : 0);
        boxHeadPivot.rotation.set(-0.12 * squat, 0, 0);
        boxArmLPivot.rotation.set(-0.45 * squat, 0, 0.35 * squat);
        boxArmRPivot.rotation.set(-0.45 * squat, 0, -0.35 * squat);
        boxLegLPivot.position.y = 0.15; boxLegRPivot.position.y = 0.15;
        boxLegLPivot.rotation.set(-0.55 * squat, 0, 0);
        boxLegRPivot.rotation.set(-0.55 * squat, 0, 0);
        return;
      }
      SB.pelvis.position.set(0, 0.38 - 0.11 * squat, 0);
      SB.pelvis.rotation.set(0.12 * squat, 0, isHigh ? Math.sin(lu * Math.PI * 2) * 0.06 : 0);
      SB.chest.rotation.set(0.28 * squat, 0, 0);
      SB.neck.rotation.set(-0.12 * squat, 0, 0);
      SB.head.rotation.set(-0.14 * squat, 0, 0);
      SB.shoulderL.rotation.set(-0.40 * squat, 0, 0.25 + 0.35 * squat); SB.elbowL.rotation.set(-0.55 * squat, 0, 0); SB.wristL.rotation.set(0, 0, 0);
      SB.shoulderR.rotation.set(-0.40 * squat, 0, -0.25 - 0.35 * squat); SB.elbowR.rotation.set(-0.55 * squat, 0, 0); SB.wristR.rotation.set(0, 0, 0);
      SB.hipL.rotation.set(-0.85 * squat, 0, 0); SB.kneeL.rotation.set(1.45 * squat, 0, 0); SB.ankleL.rotation.set(-0.55 * squat, 0, 0);
      SB.hipR.rotation.set(-0.85 * squat, 0, 0); SB.kneeR.rotation.set(1.45 * squat, 0, 0); SB.ankleR.rotation.set(-0.55 * squat, 0, 0);
      return;
    }

    const spread = isAir ? (isHigh ? 1.05 : 0.72) : (0.35 * lu);
    const flail = (isHigh && isAir) ? Math.sin(t * 18) * 0.28 : 0;
    if (!isStick) {
      boxRigGroup.position.set(0, 0, 0);
      boxRigGroup.rotation.set(isAir ? -0.06 : 0.10, 0, flail * 0.25);
      boxHeadPivot.rotation.set(isAir ? 0.14 : 0.06, 0, 0);
      boxArmLPivot.rotation.set(-0.45 * spread + flail, 0, 0.75 * spread);
      boxArmRPivot.rotation.set(-0.45 * spread - flail, 0, -0.75 * spread);
      boxLegLPivot.position.y = 0.15; boxLegRPivot.position.y = 0.15;
      boxLegLPivot.rotation.set(-0.32 * spread + flail * 0.5, 0, 0);
      boxLegRPivot.rotation.set(0.24 * spread - flail * 0.5, 0, 0);
      return;
    }
    SB.pelvis.position.set(0, 0.38, 0);
    SB.pelvis.rotation.set(isAir ? -0.05 : 0.08, 0, flail * 0.2);
    SB.chest.rotation.set(isAir ? 0.06 : 0.14, 0, 0);
    SB.neck.rotation.set(0.08, 0, 0);
    SB.head.rotation.set(0.14, 0, 0);
    SB.shoulderL.rotation.set(-0.45 * spread + flail, 0, 0.85 * spread); SB.elbowL.rotation.set(-0.35, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(-0.45 * spread - flail, 0, -0.85 * spread); SB.elbowR.rotation.set(-0.35, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    SB.hipL.rotation.set(-0.45 * spread + flail * 0.4, 0, 0); SB.kneeL.rotation.set(0.55 * spread, 0, 0); SB.ankleL.rotation.set(0.15, 0, 0);
    SB.hipR.rotation.set(0.18 * spread - flail * 0.4, 0, 0); SB.kneeR.rotation.set(0.35 * spread, 0, 0); SB.ankleR.rotation.set(0.15, 0, 0);
    return;
  }

  if (st.posture === 'crawl') {
    const cw = Math.sin(t * 5.8);
    if (!isStick) {
      boxRigGroup.position.set(0, cw * 0.015, 0);
      boxRigGroup.rotation.set(0, cw * 0.08, 0);
      boxHeadPivot.rotation.set(-Math.PI / 3, 0, 0);
      boxArmLPivot.rotation.set(-2.1 + cw * 0.35, 0, 0.15);
      boxArmRPivot.rotation.set(-2.1 - cw * 0.35, 0, -0.15);
      boxLegLPivot.position.y = 0.15; boxLegRPivot.position.y = 0.15;
      boxLegLPivot.rotation.set(-cw * 0.35, 0, 0);
      boxLegRPivot.rotation.set(cw * 0.35, 0, 0);
      return;
    }
    SB.pelvis.position.set(0, 0.38 + cw * 0.015, 0);
    SB.pelvis.rotation.set(0, 0, 0);
    SB.chest.rotation.set(0, cw * 0.10, 0);
    SB.neck.rotation.set(0, 0, 0);
    SB.head.rotation.set(-Math.PI / 2.8, 0, 0);
    SB.shoulderL.rotation.set(-2.1 + cw * 0.36, 0, 0.15); SB.elbowL.rotation.set(-0.65, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(-2.1 - cw * 0.36, 0, -0.15); SB.elbowR.rotation.set(-0.65, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    SB.hipL.rotation.set(-0.4 - cw * 0.32, 0, 0); SB.kneeL.rotation.set(0.75, 0, 0); SB.ankleL.rotation.set(0, 0, 0);
    SB.hipR.rotation.set(-0.4 + cw * 0.32, 0, 0); SB.kneeR.rotation.set(0.75, 0, 0); SB.ankleR.rotation.set(0, 0, 0);
    return;
  }

  const isWading = (phaseTag === 'spring_walk');
  const walkPhase = t * (isWading ? 5.2 : 6.4);
  const wSin = Math.sin(walkPhase);
  const wBounce = Math.abs(wSin) * (isWading ? 0.024 : 0.018);
  const armSwing = wSin * (isWading ? 0.20 : 0.24);
  const legSwing = wSin * (isWading ? 0.44 : 0.36);

  if (!isStick) {
    boxRigGroup.position.set(0, wBounce, 0);
    boxRigGroup.rotation.set(0.05, 0, wSin * 0.035);
    boxHeadPivot.rotation.set(-0.02, 0, -wSin * 0.025);
    boxArmLPivot.rotation.set(-armSwing, 0, isWading ? 0.16 : 0.05);
    boxArmRPivot.rotation.set(armSwing, 0, isWading ? -0.16 : -0.05);
    boxLegLPivot.position.y = 0.15; boxLegRPivot.position.y = 0.15;
    boxLegLPivot.rotation.set(legSwing, 0, 0);
    boxLegRPivot.rotation.set(-legSwing, 0, 0);
    return;
  }

  SB.pelvis.position.set(0, 0.38 + wBounce, 0);
  SB.pelvis.rotation.set(0, wSin * 0.04, wSin * 0.03);
  SB.chest.rotation.set(0.06, -wSin * 0.05, -wSin * 0.02);
  SB.neck.rotation.set(-0.02, 0, 0);
  SB.head.rotation.set(-0.02, 0, -wSin * 0.02);

  SB.shoulderL.rotation.set(-armSwing, 0, isWading ? 0.18 : 0.06);
  SB.elbowL.rotation.set(-0.22 - Math.max(0, armSwing) * 0.18, 0, 0);
  SB.wristL.rotation.set(0, 0, 0);

  SB.shoulderR.rotation.set(armSwing, 0, isWading ? -0.18 : -0.06);
  SB.elbowR.rotation.set(-0.22 - Math.max(0, -armSwing) * 0.18, 0, 0);
  SB.wristR.rotation.set(0, 0, 0);

  const kL = (isWading ? 0.18 : 0.10) + Math.max(0, -wSin) * (isWading ? 0.48 : 0.34);
  const kR = (isWading ? 0.18 : 0.10) + Math.max(0, wSin) * (isWading ? 0.48 : 0.34);
  SB.hipL.rotation.set(legSwing - 0.06, 0, 0);
  SB.kneeL.rotation.set(kL, 0, 0);
  SB.ankleL.rotation.set(-kL * 0.35, 0, 0);

  SB.hipR.rotation.set(-legSwing - 0.06, 0, 0);
  SB.kneeR.rotation.set(kR, 0, 0);
  SB.ankleR.rotation.set(-kR * 0.35, 0, 0);
}

function updateRobotUnifiedAnimation(t) {
  const dt = (lastAnimElapsedTime === null) ? 0.016 : Math.min(0.05, Math.max(0.001, t - lastAnimElapsedTime));
  lastAnimElapsedTime = t;

  updateWaterSplash(dt);

  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;
  const target = getTargetCharacterWorldPos(false);

  if (!visualPosInitialized) {
    currentVisualPos.set(target.x, target.y, target.z);
    currentFootLiftL = target.footLiftL || 0;
    currentFootLiftR = target.footLiftR || 0;
    visualPosInitialized = true;
  }

  if (isWalkingSteps) {
    if (!activeStep) startNextQueuedStep();
    if (activeStep) {
      activeStep.elapsed += dt;
      const u = Math.min(1, activeStep.elapsed / Math.max(0.05, activeStep.duration));
      const traj = evaluateActiveStepTrajectory(activeStep, u, sSpec.scaleY);

      currentVisualPos.set(traj.x, traj.y, traj.z);
      robotGroup.position.copy(currentVisualPos);
      currentPoseWaterBlend = traj.waterBlend;
      applyRobotPoseGroupBlend(currentPoseWaterBlend, sSpec);

      let diffRot = activeStep.rotY - robotGroup.rotation.y;
      while (diffRot > Math.PI) diffRot -= Math.PI * 2;
      while (diffRot < -Math.PI) diffRot += Math.PI * 2;
      robotGroup.rotation.y += diffRot * 0.25;

      currentFootLiftL *= 0.78;
      currentFootLiftR *= 0.78;
      cameraDirty = true;

      applyActiveStepRigPose(t, activeStep, traj);

      if (u >= 1) {
        fireStepSplashIfNeeded(activeStep);
        currentVisualPos.set(activeStep.ex, activeStep.ey, activeStep.ez);
        activeStep = null;
        startNextQueuedStep();
      }
      return;
    }
  }

  const dist = Math.abs(target.x - currentVisualPos.x) + Math.abs(target.y - currentVisualPos.y) + Math.abs(target.z - currentVisualPos.z);
  currentVisualPos.x += (target.x - currentVisualPos.x) * 0.16;
  currentVisualPos.y += (target.y - currentVisualPos.y) * 0.16;
  currentVisualPos.z += (target.z - currentVisualPos.z) * 0.16;
  currentFootLiftL += ((target.footLiftL || 0) - currentFootLiftL) * 0.22;
  currentFootLiftR += ((target.footLiftR || 0) - currentFootLiftR) * 0.22;
  if (dist > 0.002) cameraDirty = true;

  robotGroup.position.copy(currentVisualPos);
  applyRobotPoseGroupTransform(ROBOT.posture, target.inWater, sSpec);

  const desiredRotY = ROBOT.rotY || 0;
  let diffRot = desiredRotY - robotGroup.rotation.y;
  while (diffRot > Math.PI) diffRot -= Math.PI * 2;
  while (diffRot < -Math.PI) diffRot += Math.PI * 2;
  robotGroup.rotation.y += diffRot * 0.22;

  const isSwim = (ROBOT.posture === 'swim' || ROBOT.posture === 'dive' || target.inWater);
  const isCrawl = (ROBOT.posture === 'crawl');
  const isSitPosture = (!isSwim && !isCrawl && ROBOT.posture === 'sit');
  const inSpringNow = Boolean(target.inSpring);
  const onBuildingNow = Boolean(target.onBuilding);

  const emoKey = POSE_TABLE[ROBOT.emotion] ? ROBOT.emotion : 'normal';
  const p = POSE_TABLE[emoKey];
  const eSpec = getExpressionSpec(emoKey);
  const effP = getEffectiveParams();
  const powFactor = 0.75 + (Math.min(100, effP.power) / 100) * 0.52;
  const phase = t * p.spd;
  const wave = Math.sin(phase);
  const cosW = Math.cos(phase);
  const absW = Math.abs(wave);

  let dy = 0, bodyRotX = p.bodyX, bodyRotY = 0, bodyRotZ = 0, headRotX = p.headX, headRotY = 0, headRotZ = 0;
  let armLDX = 0, armRDX = 0, armRDZ = 0, elRDX = 0, legLDX = 0, legRDX = 0;

  if (p.mode === 'breath') {
    const sway1 = Math.sin(t * 1.45);
    const sway2 = Math.sin(t * 0.85);
    const breath = (Math.sin(t * 2.1) + 1) * 0.5;
    dy = breath * 0.012 + (inSpringNow ? Math.sin(t * 2.4) * 0.008 : 0);
    bodyRotX = Math.sin(t * 1.1) * 0.025;
    bodyRotY = sway2 * 0.055;
    bodyRotZ = sway1 * (inSpringNow ? 0.06 : 0.048);
    headRotX = Math.sin(t * 1.05 + 0.5) * 0.03;
    headRotY = Math.sin(t * 0.72) * 0.095;
    headRotZ = -sway1 * 0.042;
    armLDX = sway1 * 0.075;
    armRDX = -sway1 * 0.075;
  } else if (p.mode === 'jump') {
    dy = absW * p.bounce * powFactor;
    bodyRotY = Math.sin(phase * 0.5) * 0.18;
    armLDX = wave * 0.25 * powFactor; armRDX = -wave * 0.25 * powFactor;
    legLDX = wave * 0.30; legRDX = -wave * 0.30;
  } else if (p.mode === 'stomp') {
    dy = absW * p.bounce * powFactor;
    bodyRotZ = wave * 0.08 * powFactor;
    armLDX = wave * 0.55 * powFactor; armRDX = -wave * 0.55 * powFactor;
    legLDX = Math.max(0, wave) * p.hipX * powFactor; legRDX = Math.max(0, -wave) * p.hipX * powFactor;
  } else if (p.mode === 'dance') {
    dy = absW * p.bounce;
    bodyRotZ = wave * 0.14; bodyRotY = Math.sin(phase * 0.5) * 0.25;
    headRotZ = -wave * 0.18;
    armLDX = wave * 0.35; armRDX = -wave * 0.35;
  } else if (p.mode === 'tremor') {
    dy = p.bounce;
    bodyRotZ = wave * 0.04; headRotY = wave * 0.12;
  } else if (p.mode === 'fan') {
    dy = p.bounce;
    elRDX = wave * 0.50; armRDX = wave * 0.35;
  } else if (p.mode === 'think') {
    headRotZ = wave * 0.22;
  } else if (p.mode === 'wave') {
    armRDZ = wave * 0.40; elRDX = wave * 0.30;
  } else if (p.mode === 'sleep' || p.mode === 'sit') {
    dy = p.bounce;
    headRotZ = wave * 0.08;
  } else if (p.mode === 'swing_v') {
    bodyRotY = wave * 0.20 * powFactor;
    armRDX = wave * 1.25 * powFactor; elRDX = Math.max(0, wave) * 0.65;
  } else if (p.mode === 'swing_h') {
    bodyRotY = wave * 0.45 * powFactor;
    armRDZ = wave * 0.75 * powFactor; armLDX = -wave * 0.35;
  } else if (p.mode === 'pickup') {
    const r = (wave + 1) * 0.5;
    dy = p.bounce * r;
    armLDX = p.shLX * r; armRDX = p.shRX * r;
  } else if (p.mode === 'carry') {
    dy = p.bounce + absW * 0.04;
    legLDX = wave * 0.40; legRDX = -wave * 0.40;
  } else if (p.mode === 'push') {
    armLDX = wave * 0.45 * powFactor; armRDX = -wave * 0.45 * powFactor;
    legLDX = wave * 0.35; legRDX = -wave * 0.35;
  } else if (p.mode === 'run') {
    const softRun = Math.sin(t * 9.0);
    dy = Math.abs(softRun) * 0.03;
    armLDX = softRun * 0.45; armRDX = -softRun * 0.45;
    legLDX = -softRun * 0.52; legRDX = softRun * 0.52;
  } else if (p.mode === 'peek') {
    headRotY = wave * 0.45; bodyRotY = wave * 0.20;
  } else if (p.mode === 'struggle') {
    dy = absW * p.bounce * powFactor;
    bodyRotY = Math.sin(phase * 0.7) * 0.35;
    bodyRotZ = cosW * 0.16;
    headRotZ = wave * 0.28;
    armLDX = wave * 0.95 * powFactor; armRDX = cosW * 0.95 * powFactor;
    legLDX = cosW * 0.85; legRDX = -wave * 0.85;
  }

  const allowFootIK = !isSwim && !isCrawl && !inSpringNow && !onBuildingNow && !isSitPosture && p.mode !== 'sit' && p.mode !== 'sleep' && p.mode !== 'jump';

  if (ROBOT.rigType !== 'stick') {
    boxTool.visible = Boolean(eSpec.tool);
    if (isSwim) {
      const sw = Math.sin(t * 4.5);
      boxRigGroup.position.set(0, Math.sin(t * 2.6) * 0.03, 0);
      boxRigGroup.rotation.set(0, sw * 0.10, 0);
      boxHeadPivot.rotation.set(-Math.PI / 2.6, 0, 0);
      boxArmLPivot.rotation.set(-2.2 + sw * 0.35, 0, 0.35);
      boxArmRPivot.rotation.set(-2.2 - sw * 0.35, 0, -0.35);
      boxLegLPivot.position.y = 0.15;
      boxLegRPivot.position.y = 0.15;
      boxLegLPivot.rotation.set(-sw * 0.35, 0, 0);
      boxLegRPivot.rotation.set(sw * 0.35, 0, 0);
      return;
    }
    if (isCrawl) {
      const cw = Math.sin(t * 1.6) * 0.16;
      boxRigGroup.position.set(0, cw * 0.015, 0);
      boxRigGroup.rotation.set(0, cw * 0.06, 0);
      boxHeadPivot.rotation.set(-Math.PI / 3, Math.sin(t * 0.9) * 0.08, 0);
      boxArmLPivot.rotation.set(-2.1 + cw * 0.25, 0, 0.15);
      boxArmRPivot.rotation.set(-2.1 - cw * 0.25, 0, -0.15);
      boxLegLPivot.position.y = 0.15;
      boxLegRPivot.position.y = 0.15;
      boxLegLPivot.rotation.set(-cw * 0.25, 0, 0);
      boxLegRPivot.rotation.set(cw * 0.25, 0, 0);
      return;
    }
    if (isSitPosture) {
      boxRigGroup.position.set(0, -0.11 + Math.max(0, dy * 0.35), 0);
      boxRigGroup.rotation.set(Math.max(0.08, bodyRotX * 0.4), bodyRotY, bodyRotZ);
      boxHeadPivot.rotation.set(headRotX, headRotY, headRotZ);
      boxArmLPivot.rotation.set(p.mode === 'breath' ? (-0.35 + armLDX * 0.5) : (p.shLX + armLDX), 0, p.shLZ);
      boxArmRPivot.rotation.set(p.mode === 'breath' ? (-0.35 + armRDX * 0.5) : (p.shRX + armRDX), 0, p.shRZ + armRDZ);
      boxLegLPivot.position.y = 0.15;
      boxLegRPivot.position.y = 0.15;
      boxLegLPivot.rotation.set(-1.35, 0, 0);
      boxLegRPivot.rotation.set(-1.35, 0, 0);
      return;
    }

    const bLiftL = allowFootIK ? Math.min(0.14, currentFootLiftL / sSpec.scaleY) : 0;
    const bLiftR = allowFootIK ? Math.min(0.14, currentFootLiftR / sSpec.scaleY) : 0;
    boxRigGroup.position.set(0, Math.max(-0.09, dy), 0);
    boxRigGroup.rotation.set(bodyRotX * 0.5, bodyRotY, bodyRotZ);
    boxHeadPivot.rotation.set(headRotX, headRotY, headRotZ);
    boxArmLPivot.rotation.set(p.shLX + armLDX, 0, p.shLZ);
    boxArmRPivot.rotation.set(p.shRX + armRDX, 0, p.shRZ + armRDZ);
    boxLegLPivot.position.y = 0.15 + bLiftL;
    boxLegRPivot.position.y = 0.15 + bLiftR;
    boxLegLPivot.rotation.set((p.mode === 'stomp' ? legLDX : (p.hipX * 0.7 + legLDX)) - bLiftL * 2.4, 0, 0);
    boxLegRPivot.rotation.set((p.mode === 'stomp' ? legRDX : (p.hipX * 0.7 + legRDX)) - bLiftR * 2.4, 0, 0);
    return;
  }

  stickTool.visible = Boolean(eSpec.tool);
  if (isSwim) {
    const sw = Math.sin(t * 4.5);
    SB.pelvis.position.set(0, 0.38 + Math.sin(t * 2.6) * 0.03, 0);
    SB.pelvis.rotation.set(0, sw * 0.08, 0);
    SB.chest.rotation.set(0, sw * 0.12, 0);
    SB.neck.rotation.set(0, 0, 0);
    SB.head.rotation.set(-Math.PI / 2.5, 0, 0);
    SB.shoulderL.rotation.set(-2.35 + sw * 0.42, 0, 0.35); SB.elbowL.rotation.set(-0.35, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(-2.35 - sw * 0.42, 0, -0.35); SB.elbowR.rotation.set(-0.35, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    SB.hipL.rotation.set(-0.2 - sw * 0.35, 0, 0); SB.kneeL.rotation.set(0.35 + Math.max(0, sw) * 0.25, 0, 0); SB.ankleL.rotation.set(0, 0, 0);
    SB.hipR.rotation.set(-0.2 + sw * 0.35, 0, 0); SB.kneeR.rotation.set(0.35 + Math.max(0, -sw) * 0.25, 0, 0); SB.ankleR.rotation.set(0, 0, 0);
    return;
  }

  if (isCrawl) {
    const cw = Math.sin(t * 1.6) * 0.16;
    SB.pelvis.position.set(0, 0.38 + cw * 0.015, 0);
    SB.pelvis.rotation.set(0, 0, 0);
    SB.chest.rotation.set(0, cw * 0.08, 0);
    SB.neck.rotation.set(0, 0, 0);
    SB.head.rotation.set(-Math.PI / 2.8, Math.sin(t * 0.8) * 0.10, 0);
    SB.shoulderL.rotation.set(-2.1 + cw * 0.24, 0, 0.15); SB.elbowL.rotation.set(-0.65, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(-2.1 - cw * 0.24, 0, -0.15); SB.elbowR.rotation.set(-0.65, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    SB.hipL.rotation.set(-0.4 - cw * 0.22, 0, 0); SB.kneeL.rotation.set(0.75, 0, 0); SB.ankleL.rotation.set(0, 0, 0);
    SB.hipR.rotation.set(-0.4 + cw * 0.22, 0, 0); SB.kneeR.rotation.set(0.75, 0, 0); SB.ankleR.rotation.set(0, 0, 0);
    return;
  }

  if (isSitPosture) {
    SB.pelvis.position.set(0, 0.27 + Math.max(0, dy * 0.4), 0);
    SB.pelvis.rotation.set(0, bodyRotY * 0.4, bodyRotZ * 0.5);
    SB.chest.rotation.set(Math.max(0.08, bodyRotX), bodyRotY * 0.6, bodyRotZ * 0.5);
    SB.neck.rotation.set(headRotX * 0.4, 0, 0);
    SB.head.rotation.set(headRotX * 0.6, headRotY, headRotZ);

    if (p.mode === 'breath') {
      SB.shoulderL.rotation.set(-0.35 + armLDX * 0.5, 0, 0.10);
      SB.elbowL.rotation.set(-0.65, 0, 0);
      SB.shoulderR.rotation.set(-0.35 + armRDX * 0.5, 0, -0.10);
      SB.elbowR.rotation.set(-0.65, 0, 0);
    } else {
      SB.shoulderL.rotation.set(p.shLX + armLDX, 0, p.shLZ);
      SB.elbowL.rotation.set(p.elLX, 0, 0);
      SB.shoulderR.rotation.set(p.shRX + armRDX, 0, p.shRZ + armRDZ);
      SB.elbowR.rotation.set(p.elRX + elRDX, 0, 0);
    }
    SB.wristL.rotation.set(0, 0, 0);
    SB.wristR.rotation.set(0, 0, armRDZ * 0.5);

    SB.hipL.rotation.set(-1.40, 0, 0); SB.kneeL.rotation.set(0.85, 0, 0); SB.ankleL.rotation.set(0.20, 0, 0);
    SB.hipR.rotation.set(-1.40, 0, 0); SB.kneeR.rotation.set(0.85, 0, 0); SB.ankleR.rotation.set(0.20, 0, 0);
    return;
  }

  SB.pelvis.position.set(0, 0.38 + dy, 0);
  SB.pelvis.rotation.set(0, bodyRotY * 0.4, bodyRotZ * 0.5);
  SB.chest.rotation.set(bodyRotX, bodyRotY * 0.6, bodyRotZ * 0.5);
  SB.neck.rotation.set(headRotX * 0.4, 0, 0);
  SB.head.rotation.set(headRotX * 0.6, headRotY, headRotZ);

  SB.shoulderL.rotation.set(p.shLX + armLDX, 0, p.shLZ);
  SB.elbowL.rotation.set(p.elLX, 0, 0);
  SB.wristL.rotation.set(0, 0, 0);

  SB.shoulderR.rotation.set(p.shRX + armRDX, 0, p.shRZ + armRDZ);
  SB.elbowR.rotation.set(p.elRX + elRDX, 0, 0);
  SB.wristR.rotation.set(0, 0, armRDZ * 0.5);

  const ikL = allowFootIK ? computeLegIK(currentFootLiftL, sSpec.scaleY) : { hip: 0, knee: 0, ankle: 0 };
  const ikR = allowFootIK ? computeLegIK(currentFootLiftR, sSpec.scaleY) : { hip: 0, knee: 0, ankle: 0 };

  const hL = (p.mode === 'stomp' ? legLDX : (p.hipX + legLDX)) + ikL.hip;
  const hR = (p.mode === 'stomp' ? legRDX : (p.hipX + legRDX)) + ikR.hip;
  const kL = (p.mode === 'stomp' ? (-legLDX * 1.4) : (p.kneeX + Math.max(0, -legLDX))) + ikL.knee;
  const kR = (p.mode === 'stomp' ? (-legRDX * 1.4) : (p.kneeX + Math.max(0, -legRDX))) + ikR.knee;

  SB.hipL.rotation.set(hL, 0, 0);
  SB.kneeL.rotation.set(kL, 0, 0);
  SB.ankleL.rotation.set(ikL.knee > 0.02 ? ikL.ankle : (-kL * 0.35), 0, 0);

  SB.hipR.rotation.set(hR, 0, 0);
  SB.kneeR.rotation.set(kR, 0, 0);
  SB.ankleR.rotation.set(ikR.knee > 0.02 ? ikR.ankle : (-kR * 0.35), 0, 0);
}

let camTheta = Math.PI / 4, camPhi = 0.95, camRadius = 9.8, isDragging = false, prevPointer = { x: 0, y: 0 }, cameraDirty = true;
let activePointers = new Map();
let prevPinchDist = null;
let lastAppliedFrostedState = null;

function syncCameraButtonsUI() {
  document.getElementById('cam-ground-btn').classList.toggle('cam-active', manualCameraMode === 'ground');
  document.getElementById('cam-ug-btn').classList.toggle('cam-active', manualCameraMode === 'underground');
  document.getElementById('cam-fpv-btn').classList.toggle('cam-active', manualCameraMode === 'robot');
}

function applyVoxelVisState(sv, newState, useFrostedGlass) {
  if (sv.visState === newState && lastAppliedFrostedState === useFrostedGlass) return false;
  sv.visState = newState;
  if (newState === 0) {
    opaqueSubMesh.setMatrixAt(sv.idx, sv.fullMat);
    if (useFrostedGlass) glassSubMesh.setMatrixAt(sv.idx, zeroMatrix);
  } else {
    opaqueSubMesh.setMatrixAt(sv.idx, zeroMatrix);
    if (useFrostedGlass) glassSubMesh.setMatrixAt(sv.idx, sv.fullMat);
  }
  return true;
}

function updateTransparencyAndOcclusion(modeType, refCamPos, focusX, focusY, focusZ, targetFloorLv, lookDirX = 0, lookDirZ = 0) {
  const showLines = (CAM_VISUAL_STYLE === 'glass_line');
  macroOutlineGroup.visible = showLines;
  let opaqueChanged = false, glassChanged = false;

  if (modeType === 'ground_fixed') {
    waterfallMesh.visible = true; seaMesh.visible = true;
    waterfallMat.opacity = 0.92; seaMat.opacity = 0.95;
    glassDepthMesh.visible = false; glassSubMesh.visible = false;
    for (let i = 0; i < subVoxelsMeta.length; i++) {
      if (applyVoxelVisState(subVoxelsMeta[i], 0, false)) opaqueChanged = true;
    }
    lastAppliedFrostedState = false;
    if (opaqueChanged) opaqueSubMesh.instanceMatrix.needsUpdate = true;
    return;
  }

  // 1人称（キャラ視点・AI視点共通）：目の前の壁も海も一切消さずありのまま表示
  if (modeType === 'robot_fpv') {
    waterfallMesh.visible = true;
    seaMesh.visible = true;
    waterfallMat.opacity = 0.92;
    seaMat.opacity = 0.95;
    glassDepthMesh.visible = false;
    glassSubMesh.visible = false;
    for (let i = 0; i < subVoxelsMeta.length; i++) {
      if (applyVoxelVisState(subVoxelsMeta[i], 0, false)) opaqueChanged = true;
    }
    lastAppliedFrostedState = false;
    if (opaqueChanged) opaqueSubMesh.instanceMatrix.needsUpdate = true;
    return;
  }

  if (modeType === 'follow_spot') {
    waterfallMesh.visible = false; seaMesh.visible = false;
  } else {
    waterfallMesh.visible = true; seaMesh.visible = true;
    waterfallMat.opacity = (CAM_VISUAL_STYLE === 'hide') ? 0.12 : 0.18;
    seaMat.opacity = (CAM_VISUAL_STYLE === 'hide') ? 0.15 : 0.22;
  }

  const useFrostedGlass = (CAM_VISUAL_STYLE !== 'hide');
  glassSubMesh.visible = useFrostedGlass;
  glassDepthMesh.visible = (CAM_VISUAL_STYLE === 'glass_noline');

  const dirX = refCamPos.x - focusX, dirZ = refCamPos.z - focusZ;
  const lenXZ = Math.hypot(dirX, dirZ) || 1;
  const nx = dirX / lenXZ, nz = dirZ / lenXZ;

  for (let i = 0; i < subVoxelsMeta.length; i++) {
    const sv = subVoxelsMeta[i];
    // 足元より下の床ブロックは絶対にくり抜かない（空中浮遊防止）
    if (sv.lv <= targetFloorLv || (modeType === 'follow_spot' && sv.wy <= focusY + 0.05)) {
      if (applyVoxelVisState(sv, 0, useFrostedGlass)) { opaqueChanged = true; glassChanged = true; }
      continue;
    }
    if (modeType === 'underground_fixed') {
      if (sv.lv >= 0) {
        if (applyVoxelVisState(sv, 0, useFrostedGlass)) { opaqueChanged = true; glassChanged = true; }
        continue;
      }
      const relX = sv.gx - focusX, relZ = sv.gz - focusZ;
      const dotFront = relX * nx + relZ * nz, perpDist = Math.abs(-relX * nz + relZ * nx);
      const inFront = (dotFront > -0.45 && perpDist < 2.65);
      if (applyVoxelVisState(sv, inFront ? 1 : 0, useFrostedGlass)) { opaqueChanged = true; glassChanged = true; }
      continue;
    }
    if (sv.isChipped) {
      const subRelX = sv.wx - focusX, subRelZ = sv.wz - focusZ;
      const subDotFront = subRelX * nx + subRelZ * nz;
      const subPerpDist = Math.abs(-subRelX * nz + subRelZ * nx);
      const blockCharDirectly = (subDotFront > 0.15 && subDotFront < 1.15 && subPerpDist < 0.42 && sv.wy > focusY + 0.1);
      if (applyVoxelVisState(sv, blockCharDirectly ? 1 : 0, useFrostedGlass)) { opaqueChanged = true; glassChanged = true; }
    } else {
      const relX = sv.gx - focusX, relZ = sv.gz - focusZ;
      const dotFront = relX * nx + relZ * nz;
      const perpDist = Math.abs(-relX * nz + relZ * nx);
      const radialDist = Math.hypot(relX, relZ);
      const inSpotWindow = (dotFront > -0.15 && perpDist < 1.35 && radialDist < 1.85);
      if (applyVoxelVisState(sv, inSpotWindow ? 1 : 0, useFrostedGlass)) { opaqueChanged = true; glassChanged = true; }
    }
  }

  lastAppliedFrostedState = useFrostedGlass;
  if (opaqueChanged) opaqueSubMesh.instanceMatrix.needsUpdate = true;
  if (useFrostedGlass && glassChanged) glassSubMesh.instanceMatrix.needsUpdate = true;
}

function updateAllCamerasTransform() {
  camRadius = Math.max(5.5, Math.min(20.0, camRadius));
  clampCamPhiForCurrentMode();

  const statusPanel = document.getElementById('status-panel');
  const h = getRobotHeightLevel();
  const isRobotUG = isRobotActuallyUnderground();
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;

  if (manualCameraMode === 'robot') {
    robotGroup.visible = false;
    fpvZoomFactor = Math.max(0.50, Math.min(1.15, fpvZoomFactor));
    const isCrawl = (ROBOT.posture === 'crawl');
    const curAspect = window.innerWidth / Math.max(1, window.innerHeight);
    const camMod = (window.AI_SYS && window.AI_SYS.camera) ? window.AI_SYS.camera : null;

    // AI視点カメラ（ai_camera.js）と完全同一のデフォルト画角を参照
    const baseFov = (camMod && typeof camMod.getUnifiedFpvBaseVFov === 'function')
      ? camMod.getUnifiedFpvBaseVFov(curAspect, ROBOT.posture)
      : (isCrawl ? (68 + (curAspect < 0.75 ? 6 : 0)) : (98 + (curAspect < 0.75 ? 10 : 0)));
    const nextFov = Math.max(45, Math.min(118, baseFov * fpvZoomFactor));
    if (Math.abs(innerRobotCam.fov - nextFov) > 0.05) {
      innerRobotCam.fov = nextFov;
      innerRobotCam.updateProjectionMatrix();
    }

    const rot = ROBOT.rotY || 0;
    const lookYaw = rot + fpvYawOffset;
    const lookDirX = Math.sin(lookYaw), lookDirZ = Math.cos(lookYaw);

    // AI視点カメラ（ai_camera.js）と完全同一の目の中心位置を参照（ズレ・後ろはみ出しゼロ）
    let eyeX, eyeY, eyeZ;
    if (camMod && typeof camMod.getSafeEyePosition === 'function') {
      const eye = camMod.getSafeEyePosition(robotGroup.position.x, robotGroup.position.y, robotGroup.position.z, lookYaw);
      eyeX = eye.eyeX; eyeY = eye.eyeY; eyeZ = eye.eyeZ;
    } else {
      const eyeH = isCrawl
        ? Math.max(0.11, Math.min(0.24, 0.18 * sSpec.scaleY + 0.07))
        : Math.max(0.16, Math.min(0.86, 0.01 + 0.80 * sSpec.scaleY));
      eyeX = robotGroup.position.x;
      eyeY = robotGroup.position.y + eyeH;
      eyeZ = robotGroup.position.z;
    }

    innerRobotCam.position.set(eyeX, eyeY, eyeZ);
    innerRobotCam.lookAt(
      eyeX + 20 * Math.cos(fpvPitch) * lookDirX,
      eyeY + 20 * Math.sin(fpvPitch),
      eyeZ + 20 * Math.cos(fpvPitch) * lookDirZ
    );

    statusPanel.classList.toggle('sky-hidden', fpvPitch > 0.35);
    activeCamera = innerRobotCam;
    updateTransparencyAndOcclusion('robot_fpv', innerRobotCam.position, robotGroup.position.x, robotGroup.position.y, robotGroup.position.z, h, lookDirX, lookDirZ);

  } else if (manualCameraMode === 'ground') {
    robotGroup.visible = true;
    statusPanel.classList.remove('sky-hidden');
    const gPhi = camPhi, fixedDist = 14.8, centerTargetY = 0.8;
    outerGroundCam.position.set(
      fixedDist * Math.sin(gPhi) * Math.sin(camTheta),
      centerTargetY + fixedDist * Math.cos(gPhi),
      fixedDist * Math.sin(gPhi) * Math.cos(camTheta)
    );
    outerGroundCam.lookAt(0, centerTargetY, 0);
    activeCamera = outerGroundCam;
    updateTransparencyAndOcclusion('ground_fixed', outerGroundCam.position, 0, centerTargetY, 0, AREA1_MIN_UNDER_LV);

  } else if (manualCameraMode === 'underground') {
    robotGroup.visible = true;
    statusPanel.classList.remove('sky-hidden');
    const uPhi = camPhi, fixedUGDist = 13.5, ugCenterY = -2.6;
    let camY = Math.max(-6.2, Math.min(-0.65, ugCenterY + fixedUGDist * Math.cos(uPhi)));
    outerUnderCam.position.set(
      fixedUGDist * Math.sin(uPhi) * Math.sin(camTheta),
      camY,
      fixedUGDist * Math.sin(uPhi) * Math.cos(camTheta)
    );
    outerUnderCam.lookAt(0, -2.7, 0);
    activeCamera = outerUnderCam;
    updateTransparencyAndOcclusion('underground_fixed', outerUnderCam.position, 0, -2.7, 0, AREA1_MIN_UNDER_LV);

  } else {
    robotGroup.visible = true;
    statusPanel.classList.remove('sky-hidden');
    const fPhi = camPhi, followDist = Math.max(4.5, Math.min(12.5, camRadius * 0.72));
    const tx = robotGroup.position.x;
    const ty = robotGroup.position.y + Math.max(0.15, (ROBOT.posture === 'crawl' ? 0.25 : 0.45) * sSpec.scaleY);
    const tz = robotGroup.position.z;

    followCam.position.set(
      tx + followDist * Math.sin(fPhi) * Math.sin(camTheta),
      ty + followDist * Math.cos(fPhi),
      tz + followDist * Math.sin(fPhi) * Math.cos(camTheta)
    );
    followCam.lookAt(tx, ty, tz);
    activeCamera = followCam;
    updateTransparencyAndOcclusion(isRobotUG ? 'follow_spot' : 'ground_fixed', followCam.position, tx, robotGroup.position.y, tz, h);
  }

  syncCameraButtonsUI();
}

window.triggerHealthDamageFlash = function() {
  const box = document.getElementById('gauge-box-health');
  if (!box) return;
  if (healthFlashTimer) { clearTimeout(healthFlashTimer); healthFlashTimer = null; }
  box.classList.remove('health-hit-flash');
  void box.offsetWidth;
  box.classList.add('health-hit-flash');
  healthFlashTimer = setTimeout(() => {
    box.classList.remove('health-hit-flash');
    healthFlashTimer = null;
  }, 1350);
};

function updateEnvironmentAndUI() {
  const st = life.getState();
  const hLevel = getRobotHeightLevel();
  const sSpec = SIZE_SPECS[ROBOT.sizeLevel] || SIZE_SPECS.tiny;
  const bSpec = BODY_SPECS[ROBOT.bodyType] || BODY_SPECS.slim1;
  const eSpec = getExpressionSpec(ROBOT.emotion);
  const rigBadge = ROBOT.rigType === 'stick' ? '🦴3D骨組み' : '🎲箱型';
  const aeState = (window.ActionEngine && window.ActionEngine.state) ? window.ActionEngine.state : null;
  const inSpringState = Boolean(aeState && aeState.inSpring && !aeState.inWater);
  const onBuildingState = Boolean(aeState && aeState.onBuildingId && !aeState.inWater);

  function setSixGauge(key, val) {
    const vEl = document.getElementById(`val-${key}`);
    const bEl = document.getElementById(`bar-${key}`);
    const sEl = document.getElementById(`stg-${key}`);
    const box = document.getElementById(`gauge-box-${key}`);
    const info = (typeof getGaugeStatusInfo === 'function')
      ? getGaugeStatusInfo(val)
      : { label: val < 20 ? '危険' : '普通', isLow: val < 20 };

    if (vEl) vEl.innerText = val;
    if (bEl) bEl.style.width = `${Math.max(0, Math.min(100, val))}%`;
    if (sEl) sEl.innerText = info.label;
    if (box) {
      if (key === 'health') {
        box.classList.toggle('health-danger-blink', Boolean(info.isLow));
        box.classList.remove('danger-blink');
      } else {
        box.classList.toggle('danger-blink', Boolean(info.isLow));
      }
    }
  }

  setSixGauge('health', st.health);
  setSixGauge('thirst', st.thirst);
  setSixGauge('hunger', st.hunger);
  setSixGauge('energy', st.energy);
  setSixGauge('fulfillment', st.fulfillment);

  const fulBox = document.getElementById('gauge-box-fulfillment');
  const fulStg = document.getElementById('stg-fulfillment');
  if (fulBox) fulBox.classList.toggle('zone-active', Boolean(st.isZone));
  if (fulStg && st.isZone) fulStg.innerText = '🔥ゾーン';

  const expValEl = document.getElementById('val-exp');
  const expBarEl = document.getElementById('bar-exp');
  const expStgEl = document.getElementById('stg-exp');
  const expBox = document.getElementById('gauge-box-exp');
  if (expValEl) expValEl.innerText = st.totalExp;
  if (expBarEl) expBarEl.style.width = `${Math.min(100, (st.totalExp % 100))}%`;
  if (expStgEl) expStgEl.innerText = `当日+${st.expToday}`;
  if (expBox) expBox.classList.remove('danger-blink', 'health-danger-blink');

  document.getElementById('ui-robot-id').innerText = `${rigBadge}・${ROBOT.unitModel}号機`;
  document.getElementById('ui-days').innerText = `🌱 ${GAME_DAY}日目`;

  const tp = (typeof getTimePeriodInfo === 'function')
    ? getTimePeriodInfo(TIME_STEP)
    : { label: '☀️ 朝', skyHex: 0x0f1d36, starOpacity: 0.55 };
  let starOpacity = tp.starOpacity;
  if (hLevel >= 1 || manualCameraMode === 'robot' || manualCameraMode === 'ground') {
    starOpacity = Math.min(1.0, starOpacity + 0.25);
  }
  scene.background.setHex(tp.skyHex);
  starMat.opacity = starOpacity;
  document.getElementById('ui-time').innerText = `${tp.label} ${TIME_STEP + 1}/${typeof TURNS_PER_DAY !== 'undefined' ? TURNS_PER_DAY : 25}`;

  let postureOrEmoIcon;
  if (isWalkingSteps) {
    if (currentWalkStepKind === 'scramble_climb') postureOrEmoIcon = '🧗よじ登り';
    else if (currentWalkStepKind === 'stairs_up') postureOrEmoIcon = '🪜段差登り';
    else if (currentWalkStepKind === 'arc_fall') postureOrEmoIcon = '⬇️飛び降り';
    else if (currentWalkStepKind === 'safe_drop' || currentWalkStepKind === 'high_drop') postureOrEmoIcon = '⬇️段差降り';
    else if (currentWalkStepKind === 'enter_spring') postureOrEmoIcon = (activeStep && activeStep.splash) ? '💦飛び込み' : '💧浅瀬入り';
    else if (currentWalkStepKind === 'spring_walk' || currentWalkInSpring) postureOrEmoIcon = '💧浅瀬';
    else if (currentWalkStepKind === 'enter_water') postureOrEmoIcon = (activeStep && activeStep.splash) ? '💦海へ飛び込み' : '🌊入水';
    else if (currentWalkStepKind === 'land_from_water') postureOrEmoIcon = '🏖️上陸';
    else if (currentWalkStepKind === 'jump_step') postureOrEmoIcon = '🦘ジャンプ';
    else if (currentWalkInWater || currentWalkStepKind === 'swim') postureOrEmoIcon = '🏊泳ぎ';
    else if (currentWalkPosture === 'crawl') postureOrEmoIcon = '🐛ほふく';
    else postureOrEmoIcon = '🚶歩き';
  } else if (ROBOT.posture === 'crawl') {
    postureOrEmoIcon = '🐛ほふく';
  } else if (ROBOT.posture === 'swim' || ROBOT.posture === 'dive') {
    postureOrEmoIcon = '🏊泳ぎ';
  } else if (inSpringState) {
    postureOrEmoIcon = ROBOT.emotion === 'normal' ? '💧浅瀬' : `💧${eSpec.icon}${eSpec.label}`;
  } else if (onBuildingState) {
    postureOrEmoIcon = ROBOT.emotion === 'normal' ? '🏠屋根上' : `🏠${eSpec.icon}${eSpec.label}`;
  } else if (ROBOT.posture === 'sit') {
    postureOrEmoIcon = ROBOT.emotion === 'normal' ? '🪑座り' : `🪑${eSpec.icon}${eSpec.label}`;
  } else {
    postureOrEmoIcon = `${eSpec.icon}${eSpec.label}`;
  }
  document.getElementById('ui-mood').innerText = `${postureOrEmoIcon}(${sSpec.label}${sSpec.subH}・${bSpec.label}${bSpec.reqWidth})`;

  const facingName = getDirNameFromRot(ROBOT.rotY || 0);
  const camBadge = manualCameraMode === 'ground'
    ? '🌌外カメラ(地上)'
    : (manualCameraMode === 'underground'
      ? '⛏️外カメラ(地下)'
      : (manualCameraMode === 'robot'
        ? `🤖視点(${facingName})`
        : `🤖追従(${getStyleShortName()})`));
  document.getElementById('history-loc').innerText = `${camBadge}・${formatHeightText(hLevel)}`;
  document.getElementById('ai-status').innerText = getActiveBrainBadgeText();
}

document.getElementById('cam-ground-btn').onclick = () => {
  manualCameraMode = (manualCameraMode === 'ground') ? null : 'ground';
  camPhi = (manualCameraMode === 'ground') ? 0.88 : 0.95;
  activePointers.clear(); isDragging = false;
  showToast(manualCameraMode ? '🌌 外カメラ（地上固定）' : '🤖 追従カメラに戻しました');
  cameraDirty = true; updateEnvironmentAndUI();
};

document.getElementById('cam-ug-btn').onclick = () => {
  manualCameraMode = (manualCameraMode === 'underground') ? null : 'underground';
  camPhi = (manualCameraMode === 'underground') ? 1.45 : 0.95;
  activePointers.clear(); isDragging = false;
  showToast(manualCameraMode ? '⛏️ 外カメラ（地下固定）' : '🤖 追従カメラに戻しました');
  cameraDirty = true; updateEnvironmentAndUI();
};

document.getElementById('cam-fpv-btn').onclick = () => {
  manualCameraMode = (manualCameraMode === 'robot') ? null : 'robot';
  activePointers.clear(); isDragging = false;
  if (manualCameraMode === 'robot') {
    resetFpvToRobotFront();
    showToast('🤖 キャラ視点に切り替えました');
  } else {
    camPhi = 0.95;
    showToast('🤖 追従カメラに戻しました');
  }
  cameraDirty = true; updateEnvironmentAndUI();
};

const domElem = renderer.domElement;

domElem.addEventListener('pointerdown', e => {
  if (e.isPrimary && activePointers.size > 0) {
    activePointers.clear();
    prevPinchDist = null;
  }
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  try { domElem.setPointerCapture(e.pointerId); } catch (err) {}

  if (activePointers.size === 1) {
    isDragging = true;
    prevPointer.x = e.clientX;
    prevPointer.y = e.clientY;
    prevPinchDist = null;
  } else if (activePointers.size >= 2) {
    isDragging = false;
    const pts = Array.from(activePointers.values());
    prevPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }
}, { passive: true });

window.addEventListener('pointermove', e => {
  if (!activePointers.has(e.pointerId)) {
    if (!isDragging) return;
  } else {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  if (activePointers.size >= 2) {
    const pts = Array.from(activePointers.values());
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    if (prevPinchDist !== null) {
      const delta = prevPinchDist - dist;
      if (Math.abs(delta) >= 0.4) {
        if (manualCameraMode === 'robot') {
          fpvZoomFactor = Math.max(0.50, Math.min(1.15, fpvZoomFactor + delta * 0.0025));
        } else {
          camRadius = Math.max(5.5, Math.min(20.0, camRadius + delta * 0.025));
        }
        cameraDirty = true;
        prevPinchDist = dist;
      }
    } else {
      prevPinchDist = dist;
    }
    return;
  }

  if (!isDragging) return;
  const dx = e.clientX - prevPointer.x, dy = e.clientY - prevPointer.y;
  if (Math.abs(dx) < 0.35 && Math.abs(dy) < 0.35) return;
  prevPointer.x = e.clientX; prevPointer.y = e.clientY;

  if (manualCameraMode === 'robot') {
    fpvYawOffset -= dx * 0.0078;
    fpvPitch = Math.max(-1.35, Math.min(1.48, fpvPitch + dy * 0.0075));
  } else {
    camTheta -= dx * 0.0090;
    const lim = getCamPhiLimits(manualCameraMode);
    camPhi = Math.max(lim.min, Math.min(lim.max, camPhi + dy * 0.0085));
  }
  cameraDirty = true;
}, { passive: true });

function onPointerUpOrCancel(e) {
  activePointers.delete(e.pointerId);
  try { domElem.releasePointerCapture(e.pointerId); } catch (err) {}
  if (activePointers.size === 1) {
    const remaining = Array.from(activePointers.values())[0];
    prevPointer.x = remaining.x; prevPointer.y = remaining.y;
    isDragging = true; prevPinchDist = null;
  } else if (activePointers.size === 0) {
    isDragging = false; prevPinchDist = null;
  }
}
window.addEventListener('pointerup', onPointerUpOrCancel, { passive: true });
window.addEventListener('pointercancel', onPointerUpOrCancel, { passive: true });
window.addEventListener('blur', () => { activePointers.clear(); isDragging = false; prevPinchDist = null; }, { passive: true });

domElem.addEventListener('wheel', e => {
  if (manualCameraMode === 'robot') {
    fpvZoomFactor = Math.max(0.50, Math.min(1.15, fpvZoomFactor + e.deltaY * 0.0008));
  } else {
    camRadius = Math.max(5.5, Math.min(20.0, camRadius + e.deltaY * 0.01));
  }
  cameraDirty = true;
}, { passive: true });

const fanWrapper = document.getElementById('fan-menu-wrapper');
document.getElementById('plus-main-btn').onclick = () => { fanWrapper.classList.toggle('open'); };
document.getElementById('diary-btn').onclick = () => openModal('modal-diary');
document.getElementById('btn-settings').onclick = () => openModal('modal-settings');
document.getElementById('btn-action').onclick = () => { if (typeof executeTurn === 'function') executeTurn(); };

document.getElementById('btn-spin').onclick = () => {
  const pool = [
    { type: 'apple',  icon: '🍎', name: 'リンゴ（食べられる・置ける）' },
    { type: 'flower', icon: '🌸', name: 'パステル花（きれい・渡せる）' },
    { type: 'stone',  icon: '🪨', name: '丸い石（硬い・投げられる）' },
    { type: 'wood',   icon: '🪵', name: '流木（浮かぶ・置ける）' }
  ];
  const picked = pool[Math.floor(Math.random() * pool.length)];
  if (window.ActionEngine && window.ActionEngine.state) {
    window.ActionEngine.state.bag.push(picked.type);
    window.ActionEngine.saveState();
  }
  life.fulfillment = Math.min(100, life.fulfillment + 15);
  ROBOT.emotion = 'joy';
  const resText = document.getElementById('gacha-result-text');
  if (resText) resText.innerText = `${picked.icon} ${picked.name}`;
  rebuildTerrainAndItems(); syncRobot3DPosition();
  if (typeof window.playRobotTurnMotion === 'function') {
    window.playRobotTurnMotion({ stepPath: [], finalEmotion: 'joy', holdMs: 5000, keepEmotion: false });
  }
  cameraDirty = true; updateEnvironmentAndUI(); saveWorldState();
  showToast(`${picked.icon} ゲット！`);
};

const camStyleEl = document.getElementById('setting-cam-style');
if (camStyleEl) camStyleEl.value = CAM_VISUAL_STYLE;
const sizeSelEl = document.getElementById('setting-size-level');
if (sizeSelEl) sizeSelEl.value = ROBOT.sizeLevel;
const bodySelEl = document.getElementById('setting-body-type');
if (bodySelEl) bodySelEl.value = ROBOT.bodyType;
const groqKeyEl = document.getElementById('setting-groq-key');
if (groqKeyEl) groqKeyEl.value = safeStorage.getItem('api_groq') || '';
if (typeof syncResidentsToggleUI === 'function') syncResidentsToggleUI();

if (window.ActionEngine && typeof window.ActionEngine.loadState === 'function') {
  window.ActionEngine.loadState();
}
rebuildTerrainAndItems();
syncRobot3DPosition(true);
updateAllCamerasTransform();
updateEnvironmentAndUI();
loadCloudWorldState();

const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();

  updateRobotUnifiedAnimation(t);

  if (cameraDirty) {
    updateAllCamerasTransform();
    cameraDirty = false;
  }

  wfTex.offset.y = (t * 0.17) % 1.0;
  const seaPulse = 1 + Math.sin(t * 1.8) * 0.006; seaMesh.scale.set(seaPulse, 1, seaPulse);
  const foamScale = 1 + Math.sin(t * 2.2) * 0.025; foamRingMesh.scale.set(foamScale, foamScale, 1);
  if (springRippleMesh) {
    const rScale = 0.8 + ((t * 0.8) % 1.0) * 1.1;
    springRippleMesh.scale.set(rScale, rScale, 1);
    springRippleMesh.material.opacity = Math.max(0, 0.9 - ((t * 0.8) % 1.0));
  }
  turtleGroup.position.y = -10.4 + Math.sin(t * 0.7) * 0.18; turtleGroup.rotation.y = Math.sin(t * 0.25) * 0.06;
  skyGroup.rotation.y = t * 0.015;

  renderer.render(scene, activeCamera);
}
requestAnimationFrame(animate);

window.addEventListener('resize', () => {
  const a = window.innerWidth / window.innerHeight;
  [outerGroundCam, outerUnderCam, followCam, innerRobotCam].forEach(c => { c.aspect = a; c.updateProjectionMatrix(); });
  renderer.setSize(window.innerWidth, window.innerHeight);
  cameraDirty = true;
});
