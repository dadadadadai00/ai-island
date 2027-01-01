// ============================================================================
// 【新土台 2/2：world.js（5ターン統合報告書ボタン・裏エラー表示・状態再現ショートカット 反映版）】
// ・家([H1]自分の家)・施設([F1]交換所/[F2]保管庫)・乗り物([V1]気球)を1×1×1サイズで統一
// ・目的地(青矢印)と気球着陸予定地点(緑矢印＋地面リング)の3D識別表示を維持
// ・遠距離確認・観察・目標切替の「立ったままキョロキョロ(look_far)」ポーズを維持
// ・#6 自分の家タップ時の説明を5T(+50)/10T(+100)へ更新
// ・#7 コマンド監査ウィンドウを右端アイコン回避でスマホ中央配置＆全体拡大
// ・【新】📋パネル最下部ボタンを「5ターン統合報告書をコピペ」へ1本化＆裏エラー件数表示
// ・【新】手動テストパッドに状態再現ショートカット3種（満タン / 危険25 / 土5+宝石1）を追加
// ============================================================================
const container = document.getElementById('canvas-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b1528);

const WATER_SURFACE_Y = (window.VoxelWorld ? window.VoxelWorld.CONST.SEA_SURFACE_Y * window.VoxelWorld.CONST.SUB_SIZE : -0.40);

const aspect = window.innerWidth / window.innerHeight;
const outerGroundCam = new THREE.PerspectiveCamera(42, aspect, 0.1, 180);
const outerUnderCam  = new THREE.PerspectiveCamera(42, aspect, 0.1, 180);
const followCam      = new THREE.PerspectiveCamera(42, aspect, 0.1, 180);
const innerRobotCam  = new THREE.PerspectiveCamera(108, aspect, 0.02, 180);

let activeCamera = followCam;
let manualCameraMode = null; // null(追従) | 'ground' | 'underground' | 'robot'
let cameraViewVariant = 'play'; // 'play'(プレイ用) | 'production'(制作用)
let fpvYawOffset = 0, fpvPitch = -0.04, fpvZoomFactor = 1.0;

let currentVisualPos = new THREE.Vector3(0, 0, 0);
let visualPosInitialized = false;
let healthFlashTimer = null;

// --- 立ったままキョロキョロ(look_far)ポーズを POSE_TABLE へ安全登録 ---
function ensureLookFarPoseEntry() {
  if (typeof POSE_TABLE !== 'undefined' && POSE_TABLE && !POSE_TABLE.look_far) {
    POSE_TABLE.look_far = {
      mode: 'look_far',
      spd: 2.2,
      bodyX: 0,
      headX: -0.04,
      shLX: 0.05,
      shLZ: 0.08,
      elLX: -0.18,
      shRX: 0.05,
      shRZ: -0.08,
      elRX: -0.18,
      hipX: 0,
      kneeX: 0.04,
      bounce: 0
    };
  }
}
ensureLookFarPoseEntry();

// --- デバッグ可視化＆手動テストパッド＆コマンド監査のON/OFF管理（すべてデフォルトOFF） ---
let fullRangeDebugEnabled     = false;
let digRangeDebugEnabled      = false;
let airRangeDebugEnabled      = false;
let fallArcDebugEnabled       = false;
let spatialMemoryDebugEnabled = false;
let debugPadEnabled           = false;
let commandAuditEnabled       = false;

window.isFullRangeDebugEnabled = function() { return Boolean(fullRangeDebugEnabled); };
window.setFullRangeDebugEnabled = function(flag) {
  fullRangeDebugEnabled = Boolean(flag);
  const cb = document.getElementById('setting-debug-full-range');
  if (cb && cb.checked !== fullRangeDebugEnabled) cb.checked = fullRangeDebugEnabled;
  if (typeof updateReachableRangeVisual === 'function') updateReachableRangeVisual(true, true);
};

window.isDigRangeDebugEnabled = function() { return Boolean(digRangeDebugEnabled); };
window.setDigRangeDebugEnabled = function(flag) {
  digRangeDebugEnabled = Boolean(flag);
  const cb = document.getElementById('setting-debug-dig-range');
  if (cb && cb.checked !== digRangeDebugEnabled) cb.checked = digRangeDebugEnabled;
  if (typeof updateReachableRangeVisual === 'function') updateReachableRangeVisual(true, true);
};

window.isAirRangeDebugEnabled = function() { return Boolean(airRangeDebugEnabled); };
window.setAirRangeDebugEnabled = function(flag) {
  airRangeDebugEnabled = Boolean(flag);
  const cb = document.getElementById('setting-debug-air-range');
  if (cb && cb.checked !== airRangeDebugEnabled) cb.checked = airRangeDebugEnabled;
  if (typeof updateReachableRangeVisual === 'function') updateReachableRangeVisual(true, true);
};

window.isFallArcDebugEnabled = function() { return Boolean(fallArcDebugEnabled); };
window.setFallArcDebugEnabled = function(flag) {
  fallArcDebugEnabled = Boolean(flag);
  const cb = document.getElementById('setting-debug-fall-arc');
  if (cb && cb.checked !== fallArcDebugEnabled) cb.checked = fallArcDebugEnabled;
  if (typeof updateReachableRangeVisual === 'function') updateReachableRangeVisual(true, true);
};

window.isSpatialMemoryDebugEnabled = function() { return Boolean(spatialMemoryDebugEnabled); };
window.setSpatialMemoryDebugEnabled = function(flag) {
  spatialMemoryDebugEnabled = Boolean(flag);
  const cb = document.getElementById('setting-debug-spatial-memory');
  if (cb && cb.checked !== spatialMemoryDebugEnabled) cb.checked = spatialMemoryDebugEnabled;
  if (typeof updateReachableRangeVisual === 'function') updateReachableRangeVisual(true, true);
};

window.isDebugPadEnabled = function() { return Boolean(debugPadEnabled); };
window.setDebugPadEnabled = function(flag) {
  debugPadEnabled = Boolean(flag);
  const cb = document.getElementById('setting-debug-manual-pad');
  if (cb && cb.checked !== debugPadEnabled) cb.checked = debugPadEnabled;
  if (typeof syncDebugManualPadVisibility === 'function') syncDebugManualPadVisibility();
};

window.isCommandAuditEnabled = function() { return Boolean(commandAuditEnabled); };
window.setCommandAuditEnabled = function(flag) {
  commandAuditEnabled = Boolean(flag);
  if (typeof syncCommandAuditVisibility === 'function') syncCommandAuditVisibility();
};

function isProductionCameraActive() {
  return Boolean(
    cameraViewVariant === 'production'
    && (manualCameraMode === 'ground' || manualCameraMode === 'underground')
  );
}
window.isProductionCameraActive = isProductionCameraActive;

// --- 発見確認時の腕差しポーズ演出タイマー（フェーズ1初回のみ発火） ---
const armPointAnim = { active: false, startedAt: 0, durationMs: 2400 };
window.triggerRobotArmPoint = function(durationMs = 2400) {
  armPointAnim.active = true;
  armPointAnim.startedAt = performance.now();
  armPointAnim.durationMs = Math.max(800, Number(durationMs) || 2400);
};
function clearArmPointAnim() {
  armPointAnim.active = false;
  armPointAnim.startedAt = 0;
}

// 人間用3Dラベル・ターゲット矢印管理（AIカメラ撮影時のみ非表示にする）
let humanLabelSprites = [];
let humanLabelsVisible = true;
window.setHumanLabelsVisible = function(isVisible) {
  humanLabelsVisible = Boolean(isVisible);
  for (let i = 0; i < humanLabelSprites.length; i++) {
    if (humanLabelSprites[i]) humanLabelSprites[i].visible = humanLabelsVisible;
  }
  if (typeof targetIndicatorGroup !== 'undefined' && targetIndicatorGroup) {
    targetIndicatorGroup.visible = humanLabelsVisible;
  }
  if (typeof eventBubbleSprite !== 'undefined' && eventBubbleSprite) {
    eventBubbleSprite.visible = humanLabelsVisible
      && manualCameraMode !== 'robot'
      && eventBubbleState.active
      && (performance.now() < eventBubbleState.expiresAt);
  }
  if (typeof statusBubbleSprite !== 'undefined' && statusBubbleSprite) {
    statusBubbleSprite.visible = humanLabelsVisible
      && manualCameraMode !== 'robot'
      && currentStatusBubbleMode !== 'none'
      && !(typeof eventBubbleSprite !== 'undefined' && eventBubbleSprite && eventBubbleSprite.visible);
  }
  if (typeof updateReachableRangeVisual === 'function') {
    updateReachableRangeVisual(true, true);
  }
};

// --- 1分割ステップ軌道・連続曲線気球飛行・5秒自然体復帰コントローラ ---
const WALK_SPEED_WORLD = 0.56;
const STRIDE_RAD_PER_WORLD = Math.PI / 0.28;
const STRIDE_RAD_PER_WORLD_CRAWL = 9.8;
let walkQueue = [];
let walkBatchTotalSteps = 1;
let activeStep = null;
let isWalkingSteps = false;
let deferRangeVisualUntilArrival = false;
let currentWalkPosture = 'stand';
let currentWalkInWater = false;
let currentWalkStepKind = 'flat';
let currentPoseWaterBlend = 0;
let walkStridePhase = 0;
let pendingArrivalMotion = null;
let emotionRevertTimer = null;
let scheduledRevertEmotion = null;
let lastAnimElapsedTime = null;

window.setDeferRangeVisual = function(flag) {
  deferRangeVisualUntilArrival = Boolean(flag);
};

window.markCameraDirty = function() {
  cameraDirty = true;
};

function smooth01(x) {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
}

function isRobotCarryingChest() {
  if (window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.carriedChest) return true;
  if (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.carriedChest) return true;
  return false;
}

function getCurrentInsideBuildingId() {
  if (window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.insideBuildingId) {
    return window.ActionEngine.state.insideBuildingId;
  }
  if (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.insideBuildingId) {
    return ROBOT.insideBuildingId;
  }
  if (window.VoxelWorld && typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos
      && !(window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.inWater)) {
    const b = (typeof window.VoxelWorld.getBuildingAt === 'function')
      ? window.VoxelWorld.getBuildingAt(ROBOT.pos.x, ROBOT.pos.y, ROBOT.pos.z)
      : null;
    if (b && b.id) return b.id;
  }
  return null;
}
window.getCurrentInsideBuildingId = getCurrentInsideBuildingId;

function isRobotHiddenInsideBuilding(stepObj = null, stepU = 1) {
  if (stepObj) {
    if (stepObj.stepKind === 'balloon_move') return true;
    if (stepObj.stepKind === 'enter_building') return stepU >= 0.72;
    if (stepObj.stepKind === 'exit_building') return stepU < 0.25;
    return false;
  }
  if (getCurrentInsideBuildingId()) return true;
  if (window.VoxelWorld && typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos
      && !(window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.inWater)) {
    return Boolean(window.VoxelWorld.isInsideBuilding(ROBOT.pos.x, ROBOT.pos.y, ROBOT.pos.z));
  }
  return false;
}

function syncRobotVisibility(stepObj = null, stepU = 1) {
  if (typeof robotGroup === 'undefined' || !robotGroup) return;
  if (manualCameraMode === 'robot') {
    robotGroup.visible = false;
    return;
  }
  robotGroup.visible = !isRobotHiddenInsideBuilding(stepObj, stepU);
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
  walkBatchTotalSteps = 1;
  activeStep = null;
  isWalkingSteps = false;
  deferRangeVisualUntilArrival = false;
  currentWalkStepKind = 'flat';
  walkStridePhase = 0;
  pendingArrivalMotion = null;
  clearArmPointAnim();
}

function scheduleEmotionRevertToNormal(holdMs = 5000, keepEmotion = false) {
  clearEmotionRevertTimer();
  if (keepEmotion || typeof ROBOT === 'undefined' || !ROBOT) return;
  const emo = ROBOT.emotion || 'normal';
  if (emo === 'normal' || emo === 'sleep') return;

  const isSleeping = Boolean(
    ROBOT.sleepTurnsLeft > 0 ||
    (window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.sleepTurnsLeft > 0)
  );
  if (isSleeping) return;

  scheduledRevertEmotion = emo;
  const waitMs = Math.max(500, Number(holdMs) || 5000);
  emotionRevertTimer = setTimeout(() => {
    emotionRevertTimer = null;
    if (isWalkingSteps) return;
    const stillSleeping = Boolean(
      ROBOT.sleepTurnsLeft > 0 ||
      (window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.sleepTurnsLeft > 0)
    );
    if (stillSleeping || ROBOT.emotion === 'sleep') return;
    if (scheduledRevertEmotion && ROBOT.emotion !== scheduledRevertEmotion) return;

    ROBOT.emotion = 'normal';
    ROBOT.bulbEmotion = null;
    scheduledRevertEmotion = null;
    if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
    if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  }, waitMs);
}

function computeStepDurationSec(stepKind, diffSub, horizDist, hRank, wRank, horizSteps = 1, batchSteps = 1) {
  const heavyMul = 0.88 + wRank * 0.06;
  const absDiff = Math.abs(diffSub || 0);
  const hSteps = Math.max(1, Number(horizSteps) || 1);
  const totalN = Math.max(1, Number(batchSteps) || 1);

  let baseSec;
  if (stepKind === 'void_clear_fall') return 1.10;
  else if (stepKind === 'enter_building' || stepKind === 'exit_building') baseSec = 0.36;
  else if (stepKind === 'balloon_move') {
    const span = Math.max(hSteps, absDiff);
    return Math.max(0.46, Math.min(2.25, 0.38 + span * 0.13));
  }
  else if (stepKind === 'arc_fall') baseSec = Math.max(0.62, Math.min(1.35, (0.44 + Math.sqrt(Math.max(3, absDiff)) * 0.14 + Math.max(0, hSteps - 2) * 0.045) * heavyMul));
  else if (stepKind === 'scramble_climb') baseSec = Math.max(0.56, (0.40 + absDiff * 0.16 * (1.24 - hRank * 0.07)) * heavyMul);
  else if (stepKind === 'land_from_water') baseSec = Math.max(0.64, (0.48 + Math.max(1, absDiff) * 0.14) * heavyMul);
  else if (stepKind === 'enter_water') baseSec = diffSub < 0 ? Math.max(0.56, Math.min(1.25, (0.46 + Math.sqrt(Math.max(1, absDiff)) * 0.11 + Math.max(0, hSteps - 1) * 0.04) * heavyMul)) : Math.max(0.44, 0.44 * heavyMul);
  else if (stepKind === 'stairs_up') baseSec = Math.max(0.38, (0.34 + absDiff * 0.09) * heavyMul);
  else if (stepKind === 'safe_drop') baseSec = Math.max(0.42, (0.34 + Math.sqrt(Math.max(1, absDiff)) * 0.13) * heavyMul);
  else if (stepKind === 'high_drop') baseSec = Math.max(0.58, (0.44 + Math.sqrt(Math.max(1, absDiff)) * 0.17) * heavyMul);
  else if (stepKind === 'jump_step') baseSec = Math.max(0.46, (0.40 + absDiff * 0.06) * heavyMul);
  else if (stepKind === 'waterfall_fall') return 0.95;
  else if (stepKind === 'swim') baseSec = Math.max(0.42, (Math.max(0.18, horizDist) / 0.40) * heavyMul);
  else baseSec = Math.max(0.32, (Math.max(0.16, horizDist) / WALK_SPEED_WORLD) * heavyMul);

  if (stepKind === 'flat' || totalN <= 3) return baseSec;

  const maxTurnBudgetSec = Math.min(2.35, 1.10 + totalN * 0.05);
  const perStepBudget = maxTurnBudgetSec / totalN;
  const compressKinds = ['stairs_up', 'safe_drop', 'swim'];
  if (compressKinds.includes(stepKind)) {
    return Math.max(0.075, Math.min(baseSec, perStepBudget));
  }
  return Math.max(0.28, baseSec * 0.72);
}

// ============================================================================
// 【軽量水しぶきプール】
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
    transparent: true, opacity: 0.92, depthWrite: false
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
    side: THREE.DoubleSide, transparent: true, opacity: 0.85, depthWrite: false
  });
  const mesh = new THREE.Mesh(splashRingGeo, mat);
  mesh.visible = false;
  splashGroup.add(mesh);
  splashRings.push({ mesh, mat, delay: i * 0.12, maxScale: 3.0, active: false });
}

const splashAnim = { active: false, elapsed: 0, duration: 0.72, originY: 0 };

function triggerWaterSplash(wx, wy, wz, hRank = 1, wRank = 1, dropSubY = 1) {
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
      const spreadSpd = (0.32 + Math.random() * 0.42) * impact * 1.05;
      const upSpd = (1.15 + Math.random() * 0.75) * impact * 1.05;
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

  const ringBaseMax = (1.6 + sizeScore * 0.65 + Math.min(3, drop) * 0.25) * 1.15;
  splashRings.forEach((rg, idx) => {
    rg.active = (idx === 0) || (sizeScore >= 2.5 || drop >= 2);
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
      d.active = false; d.mesh.visible = false; continue;
    }
    d.mat.opacity = Math.max(0, 1 - u * 1.15) * 0.92;
    d.mesh.scale.setScalar(Math.max(0.15, d.baseScale * (1 - u * 0.55)));
  }

  for (let i = 0; i < splashRings.length; i++) {
    const rg = splashRings[i];
    if (!rg.active) continue;
    const localT = splashAnim.elapsed - rg.delay;
    if (localT < 0) { rg.mesh.visible = false; continue; }
    const ru = Math.min(1, localT / Math.max(0.25, splashAnim.duration - rg.delay));
    rg.mesh.visible = ru < 1;
    rg.mesh.scale.setScalar(0.5 + (rg.maxScale - 0.5) * (1 - Math.pow(1 - ru, 2)));
    rg.mat.opacity = Math.max(0, (1 - ru) * 0.85);
  }
}

function fireStepSplashIfNeeded(st) {
  if (!st || !st.splash || st.splashFired) return;
  st.splashFired = true;
  const dropSubY = Math.max(1, Math.abs(st.diffSub || 1));
  triggerWaterSplash(st.ex, WATER_SURFACE_Y + 0.02, st.ez, st.hRank, st.wRank, dropSubY);
}

// ============================================================================
// 【見た目専用の安全角丸め曲線ヘルパー（二次ベジェ角フィレット＋弧長等速補間）】
// ・物理の通過マス・判定は一切変えず、連続平地歩行と青ラインの角だけを安全に丸める
// ============================================================================
function isFlatCurveCellSafe(gx, gy, gz) {
  const VW = window.VoxelWorld;
  if (!VW) return false;
  const ix = Math.round(gx), iy = Math.round(gy), iz = Math.round(gz);
  if (!VW.isLandXZ(ix, iz)) return false;
  if (!VW.inBounds(ix, iy, iz) || !VW.inBounds(ix, iy - 1, iz)) return false;
  if (VW.isSolid(ix, iy, iz)) return false;
  if (!VW.isSolid(ix, iy - 1, iz)) return false;
  if (typeof VW.isNatureBlock === 'function' && (VW.isNatureBlock(ix, iy, iz) || VW.isNatureBlock(ix, iy - 1, iz))) return false;
  if (typeof VW.isStructureBlock === 'function') {
    if (VW.isStructureBlock(ix, iy, iz)) return false;
    if (VW.isStructureBlock(ix, iy - 1, iz)) {
      const belowSt = (typeof VW.getStructureAt === 'function') ? VW.getStructureAt(ix, iy - 1, iz) : null;
      if (!belowSt || !belowSt.climbable) return false;
    }
  }
  if (typeof VW.getBuildingAt === 'function' && (VW.getBuildingAt(ix, iy, iz) || VW.getBuildingAt(ix, iy - 1, iz))) return false;
  if (typeof VW.isChestBlock === 'function' && (VW.isChestBlock(ix, iy, iz) || VW.isChestBlock(ix, iy - 1, iz))) return false;
  if (typeof VW.isSignBlock === 'function' && (VW.isSignBlock(ix, iy, iz) || VW.isSignBlock(ix, iy - 1, iz))) return false;
  if (typeof VW.getPlacedSprings === 'function') {
    const springs = VW.getPlacedSprings();
    for (let i = 0; i < springs.length; i++) {
      const sp = springs[i];
      if (sp && Math.round(sp.x) === ix && Math.round(sp.z) === iz && (Math.round(sp.y) === iy || Math.round(sp.y) === iy - 1)) {
        return false;
      }
    }
  }
  if (typeof VW.getEntityAt === 'function' && (VW.getEntityAt(ix, iy, iz) || VW.getEntityAt(ix, iy - 1, iz))) return false;
  return true;
}

function isWorldPointSafeForFlatCurve(wx, wz, gy, margin = 0.048) {
  const VW = window.VoxelWorld;
  const sub = (VW && VW.CONST && Number(VW.CONST.SUB_SIZE)) || 0.20;
  const toGrid = (v) => Math.round(v / sub + 2);
  if (!isFlatCurveCellSafe(toGrid(wx), gy, toGrid(wz))) return false;
  if (margin > 0) {
    if (!isFlatCurveCellSafe(toGrid(wx + margin), gy, toGrid(wz))) return false;
    if (!isFlatCurveCellSafe(toGrid(wx - margin), gy, toGrid(wz))) return false;
    if (!isFlatCurveCellSafe(toGrid(wx), gy, toGrid(wz + margin))) return false;
    if (!isFlatCurveCellSafe(toGrid(wx), gy, toGrid(wz - margin))) return false;
  }
  return true;
}

function buildSafeRoundedFlatCurve(anchorPts, gy, opts = {}) {
  const VW = window.VoxelWorld;
  const sub = (VW && VW.CONST && Number(VW.CONST.SUB_SIZE)) || 0.20;
  const maxRatio = Number.isFinite(opts.maxRadiusRatio) ? opts.maxRadiusRatio : 0.42;
  const smallRatio = Number.isFinite(opts.smallRadiusRatio) ? opts.smallRadiusRatio : 0.12;
  const cornerSubdivs = Math.max(2, Math.min(8, Math.round(opts.cornerSubdivs || 5)));

  const clean = [];
  (Array.isArray(anchorPts) ? anchorPts : []).forEach(p => {
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) return;
    if (clean.length > 0) {
      const prev = clean[clean.length - 1];
      if (Math.hypot(p.x - prev.x, p.z - prev.z) < 1e-4 && Math.abs(p.y - prev.y) < 1e-4) return;
    }
    clean.push({ x: p.x, y: p.y, z: p.z, isDodgeMid: Boolean(p.isDodgeMid) });
  });

  if (clean.length < 2) {
    const p0 = clean[0] || { x: 0, y: 0, z: 0 };
    return { samples: [p0], arcLengths: [0], totalLen: 0, cornerRadii: [] };
  }

  const samples = [{ x: clean[0].x, y: clean[0].y, z: clean[0].z }];
  const cornerRadii = [];
  const pushSample = (x, y, z) => {
    const last = samples[samples.length - 1];
    if (Math.hypot(x - last.x, z - last.z) < 1e-4 && Math.abs(y - last.y) < 1e-4) return;
    samples.push({ x, y, z });
  };

  const toGrid = (v) => Math.round(v / sub + 2);
  const checkCornerBezierSafe = (ax, az, px, pz, bx, bz, margin) => {
    for (let s = 1; s <= 3; s++) {
      const t = s * 0.25;
      const omt = 1 - t;
      const qx = omt * omt * ax + 2 * omt * t * px + t * t * bx;
      const qz = omt * omt * az + 2 * omt * t * pz + t * t * bz;
      if (!isWorldPointSafeForFlatCurve(qx, qz, gy, margin)) return false;
    }
    return true;
  };

  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1];
    const cur = clean[i];
    const next = clean[i + 1];

    const vInX = cur.x - prev.x, vInZ = cur.z - prev.z;
    const vOutX = next.x - cur.x, vOutZ = next.z - cur.z;
    const len1 = Math.hypot(vInX, vInZ);
    const len2 = Math.hypot(vOutX, vOutZ);

    if (len1 < 1e-4 || len2 < 1e-4) {
      cornerRadii.push(0);
      pushSample(cur.x, cur.y, cur.z);
      continue;
    }

    const uInX = vInX / len1, uInZ = vInZ / len1;
    const uOutX = vOutX / len2, uOutZ = vOutZ / len2;
    const dot = Math.max(-1, Math.min(1, uInX * uOutX + uInZ * uOutZ));

    // 直線または180°折り返しは角丸めせず通過（ゼロ除算・不自然な膨らみを防止）
    if (dot > 0.995 || dot < -0.95) {
      cornerRadii.push(0);
      pushSample(cur.x, cur.y, cur.z);
      continue;
    }

    const isAcute = dot < -0.2;
    const maxCapRatio = isAcute ? Math.min(maxRatio, 0.24) : maxRatio;
    const lenFracCap = isAcute ? 0.35 : 0.45;
    const rFull = Math.min(maxCapRatio * sub, len1 * lenFracCap, len2 * lenFracCap);

    // 内角側セルの安全確認（曲がる内側方向に木・岩・湧き水・壁・海・段差がないか検査）
    let bisX = -uInX + uOutX;
    let bisZ = -uInZ + uOutZ;
    const bisLen = Math.hypot(bisX, bisZ);
    let innerSideSafe = true;
    if (bisLen > 1e-4) {
      bisX /= bisLen;
      bisZ /= bisLen;
      const probeDist = sub * 0.95;
      const innerGX = toGrid(cur.x + bisX * probeDist);
      const innerGZ = toGrid(cur.z + bisZ * probeDist);
      if (!isFlatCurveCellSafe(innerGX, gy, innerGZ)) innerSideSafe = false;
      // 90°/45°角の直交内角セルも明示チェック
      const gxPrev = toGrid(prev.x), gzPrev = toGrid(prev.z);
      const gxCur = toGrid(cur.x), gzCur = toGrid(cur.z);
      const gxNext = toGrid(next.x), gzNext = toGrid(next.z);
      const innerDiagX = gxPrev + (gxNext - gxCur);
      const innerDiagZ = gzPrev + (gzNext - gzCur);
      if (!cur.isDodgeMid && (innerDiagX !== gxCur || innerDiagZ !== gzCur)) {
        if (!isFlatCurveCellSafe(innerDiagX, gy, innerDiagZ)) innerSideSafe = false;
      }
    }

    let rChosen = 0;
    if (innerSideSafe && rFull > 1e-4) {
      const ax = cur.x - uInX * rFull, az = cur.z - uInZ * rFull;
      const bx = cur.x + uOutX * rFull, bz = cur.z + uOutZ * rFull;
      if (checkCornerBezierSafe(ax, az, cur.x, cur.z, bx, bz, 0.048)) {
        rChosen = rFull;
      }
    }

    if (rChosen === 0 && !isAcute && !cur.isDodgeMid) {
      const rSmall = Math.min(smallRatio * sub, len1 * 0.25, len2 * 0.25);
      if (rSmall > 1e-4) {
        const ax = cur.x - uInX * rSmall, az = cur.z - uInZ * rSmall;
        const bx = cur.x + uOutX * rSmall, bz = cur.z + uOutZ * rSmall;
        if (checkCornerBezierSafe(ax, az, cur.x, cur.z, bx, bz, 0.042)) {
          rChosen = rSmall;
        }
      }
    }

    cornerRadii.push(rChosen);
    if (rChosen <= 1e-4) {
      pushSample(cur.x, cur.y, cur.z);
      continue;
    }

    const ax = cur.x - uInX * rChosen, az = cur.z - uInZ * rChosen;
    const bx = cur.x + uOutX * rChosen, bz = cur.z + uOutZ * rChosen;
    pushSample(ax, cur.y, az);
    for (let s = 1; s <= cornerSubdivs; s++) {
      const t = s / cornerSubdivs;
      const omt = 1 - t;
      const qx = omt * omt * ax + 2 * omt * t * cur.x + t * t * bx;
      const qz = omt * omt * az + 2 * omt * t * cur.z + t * t * bz;
      pushSample(qx, cur.y, qz);
    }
  }

  const lastPt = clean[clean.length - 1];
  pushSample(lastPt.x, lastPt.y, lastPt.z);
  // 最終点を必ず物理終点へ厳密一致させる
  samples[samples.length - 1] = { x: lastPt.x, y: lastPt.y, z: lastPt.z };

  const arcLengths = [0];
  let totalLen = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i];
    totalLen += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    arcLengths.push(totalLen);
  }

  return { samples, arcLengths, totalLen, cornerRadii };
}

function sampleFlatCurveAtArcDist(curve, dist) {
  if (!curve || !Array.isArray(curve.samples) || !curve.samples.length) {
    return { x: 0, y: 0, z: 0 };
  }
  const samples = curve.samples;
  const arcLengths = curve.arcLengths;
  const totalLen = curve.totalLen || 0;
  if (samples.length === 1 || totalLen <= 1e-6) return samples[samples.length - 1];

  const d = Math.max(0, Math.min(totalLen, Number(dist) || 0));
  if (d <= 0) return samples[0];
  if (d >= totalLen) return samples[samples.length - 1];

  let lo = 0, hi = arcLengths.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (arcLengths[mid] <= d) lo = mid;
    else hi = mid;
  }
  const segStart = arcLengths[lo];
  const segLen = arcLengths[hi] - segStart;
  const t = (segLen > 1e-6) ? ((d - segStart) / segLen) : 0;
  const pA = samples[lo], pB = samples[hi];
  return {
    x: pA.x + (pB.x - pA.x) * t,
    y: pA.y + (pB.y - pA.y) * t,
    z: pA.z + (pB.z - pA.z) * t
  };
}

function buildWalkAnchorPointsFromRun(startWorld, runSteps) {
  const anchors = [{ x: startWorld.x, y: startWorld.y, z: startWorld.z, isDodgeMid: false }];
  let prevX = startWorld.x, prevY = startWorld.y, prevZ = startWorld.z;
  for (let i = 0; i < runSteps.length; i++) {
    const st = runSteps[i];
    if (Number.isFinite(st.dodgeWX) && Number.isFinite(st.dodgeWZ)) {
      const midX = (prevX + st.x) * 0.5;
      const midZ = (prevZ + st.z) * 0.5;
      anchors.push({
        x: midX + (st.dodgeWX - midX) * 0.45,
        y: (prevY + st.y) * 0.5,
        z: midZ + (st.dodgeWZ - midZ) * 0.45,
        isDodgeMid: true
      });
    }
    anchors.push({ x: st.x, y: st.y, z: st.z, isDodgeMid: false });
    prevX = st.x; prevY = st.y; prevZ = st.z;
  }
  return anchors;
}

function buildRoundedOverlayPointsForAiLine(points) {
  const VW = window.VoxelWorld;
  if (!VW || !Array.isArray(points) || points.length < 3) return points;
  const sub = (VW.CONST && Number(VW.CONST.SUB_SIZE)) || 0.20;
  const out = [];
  let i = 0;

  while (i < points.length) {
    const pStart = points[i];
    if (!pStart || pStart.inWater) {
      if (pStart) out.push(pStart);
      i++;
      continue;
    }
    // 連続する同一高度の屋外平地区間を抽出
    let j = i;
    while (j + 1 < points.length) {
      const nxt = points[j + 1];
      if (!nxt || nxt.inWater || Math.round(nxt.y) !== Math.round(pStart.y)) break;
      j++;
    }
    const runLen = j - i + 1;
    if (runLen >= 3) {
      const gy = Math.round(pStart.y);
      const wy = VW.voxelToWorldY(gy);
      const anchors = [];
      for (let k = i; k <= j; k++) {
        anchors.push({ x: VW.voxelToWorldX(points[k].x), y: wy, z: VW.voxelToWorldZ(points[k].z), isDodgeMid: false });
      }
      const curve = buildSafeRoundedFlatCurve(anchors, gy, { cornerSubdivs: 4 });
      for (let s = 0; s < curve.samples.length; s++) {
        const sp = curve.samples[s];
        const ptObj = { x: sp.x / sub + 2, y: gy, z: sp.z / sub + 2, inWater: false };
        if (out.length > 0 && s === 0) {
          const prevOut = out[out.length - 1];
          if (Math.hypot(prevOut.x - ptObj.x, prevOut.z - ptObj.z) < 1e-3 && prevOut.y === ptObj.y) continue;
        }
        out.push(ptObj);
      }
      i = j + 1;
    } else {
      out.push(pStart);
      i++;
    }
  }

  return out.length >= 2 ? out : points;
}

function startNextQueuedStep() {
  if (!walkQueue.length) {
    activeStep = null;
    isWalkingSteps = false;
    deferRangeVisualUntilArrival = false;
    walkBatchTotalSteps = 1;
    currentWalkStepKind = 'flat';
    walkStridePhase = 0;
    syncRobotVisibility(null, 1);
    syncBalloonPosToWorld();
    const arrival = pendingArrivalMotion;
    pendingArrivalMotion = null;
    if (arrival) {
      ROBOT.emotion = arrival.finalEmotion;
      ROBOT.bulbEmotion = null;
      if (arrival.triggerPoint) {
        window.triggerRobotArmPoint(2400);
      }
      if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
      if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
      if (typeof arrival.onArrival === 'function') {
        try { arrival.onArrival(); } catch (e) {}
      }
      scheduleEmotionRevertToNormal(arrival.holdMs, arrival.keepEmotion);
    }
    if (typeof updateReachableRangeVisual === 'function') updateReachableRangeVisual(true, true);
    if (typeof window.updateCommandAuditPanel === 'function') window.updateCommandAuditPanel();
    cameraDirty = true;
    return false;
  }

  const next = walkQueue.shift();
  const AE = window.ActionEngine;
  const stats = AE ? AE.getBodyStats() : { hRank: 1, wRank: 1 };
  const sx = currentVisualPos.x, sy = currentVisualPos.y, sz = currentVisualPos.z;
  const horizDist = Math.hypot(next.x - sx, next.z - sz);
  const diffSub = Number.isFinite(next.diffSub) ? next.diffSub : Math.round((next.y - sy) / 0.20);
  const horizSteps = Number.isFinite(next.horizSteps) ? next.horizSteps : Math.max(1, Math.round(horizDist / 0.20));
  let kind = next.stepKind || 'flat';
  if ((kind === 'stairs_up' || kind === 'scramble_climb') && diffSub <= 0) kind = 'flat';
  if ((kind === 'safe_drop' || kind === 'high_drop' || kind === 'arc_fall') && diffSub >= 0) kind = 'flat';

  let balloonCurve = null;
  if (kind === 'balloon_move' && Array.isArray(next.waypoints) && next.waypoints.length >= 3) {
    const pts = next.waypoints.map(p => p.clone());
    pts[0].set(sx, sy, sz);
    pts[pts.length - 1].set(next.x, next.y, next.z);
    try {
      balloonCurve = new THREE.CatmullRomCurve3(pts, false, 'centripetal', 0.45);
    } catch (e) {
      balloonCurve = null;
    }
  }

  let walkCurve = null;
  let durationSec = computeStepDurationSec(kind, diffSub, horizDist, stats.hRank, stats.wRank, horizSteps, walkBatchTotalSteps);
  if (kind === 'flat_curve' && Array.isArray(next.runSteps) && next.runSteps.length >= 2) {
    const sub = (window.VoxelWorld && window.VoxelWorld.CONST && Number(window.VoxelWorld.CONST.SUB_SIZE)) || 0.20;
    const gy = Number.isFinite(next.gy) ? Math.round(next.gy) : Math.round(sy / sub);
    const anchors = buildWalkAnchorPointsFromRun({ x: sx, y: sy, z: sz }, next.runSteps);
    walkCurve = buildSafeRoundedFlatCurve(anchors, gy, { cornerSubdivs: 5 });
    const heavyMul = 0.88 + stats.wRank * 0.06;
    const curveLen = (walkCurve && Number.isFinite(walkCurve.totalLen) && walkCurve.totalLen > 1e-4)
      ? walkCurve.totalLen
      : Math.max(0.16, horizDist);
    durationSec = Math.max(0.32, (curveLen / WALK_SPEED_WORLD) * heavyMul);
  }

  activeStep = {
    sx, sy, sz,
    ex: next.x, ey: next.y, ez: next.z,
    dodgeWX: Number.isFinite(next.dodgeWX) ? next.dodgeWX : null,
    dodgeWZ: Number.isFinite(next.dodgeWZ) ? next.dodgeWZ : null,
    rotY: next.rotY,
    finalRotY: next.rotY,
    isLastWalkStep: Boolean(next.isLastWalkStep || walkQueue.length === 0),
    posture: next.posture,
    inWater: next.inWater,
    stepKind: kind, diffSub, horizSteps,
    isArcFlight: Boolean(next.isArcFlight),
    dySign: Number.isFinite(next.dySign) ? next.dySign : Math.sign(diffSub || 0),
    balloonCurve,
    walkCurve,
    splash: Boolean(next.splash), splashFired: false,
    hRank: stats.hRank, wRank: stats.wRank,
    batchSteps: walkBatchTotalSteps,
    elapsed: 0,
    duration: durationSec
  };

  currentWalkPosture = next.posture;
  currentWalkInWater = next.inWater;
  currentWalkStepKind = kind;
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  return true;
}

function groupMappedWalkQueue(mappedSteps, startY) {
  const VW = window.VoxelWorld;
  const grouped = [];
  let i = 0;
  let prevY = startY;

  const isOutdoorFlat = (st, baseY) => {
    if (!st || st.inWater || st.stepKind !== 'flat') return false;
    const sameH = (st.diffSub === 0) || (st.diffSub === null && Math.abs(st.y - baseY) < 0.01);
    if (!sameH) return false;
    if (VW && typeof VW.getBuildingAt === 'function' && Number.isFinite(st.gx) && Number.isFinite(st.gy) && Number.isFinite(st.gz)) {
      if (VW.getBuildingAt(st.gx, st.gy, st.gz)) return false;
    }
    return true;
  };

  while (i < mappedSteps.length) {
    const st = mappedSteps[i];
    if (isOutdoorFlat(st, prevY)) {
      let j = i;
      while (j + 1 < mappedSteps.length) {
        const nxt = mappedSteps[j + 1];
        if (!isOutdoorFlat(nxt, st.y) || nxt.posture !== st.posture) break;
        j++;
      }
      const runLen = j - i + 1;
      if (runLen >= 2) {
        const runSteps = mappedSteps.slice(i, j + 1);
        const lastSt = runSteps[runSteps.length - 1];
        grouped.push({
          x: lastSt.x, y: lastSt.y, z: lastSt.z,
          gx: lastSt.gx, gy: lastSt.gy, gz: lastSt.gz,
          dodgeWX: null, dodgeWZ: null,
          waypoints: null,
          rotY: lastSt.rotY,
          posture: st.posture,
          inWater: false,
          stepKind: 'flat_curve',
          diffSub: 0,
          horizSteps: runSteps.length,
          isArcFlight: false,
          dySign: 0,
          splash: false,
          runSteps
        });
        prevY = lastSt.y;
        i = j + 1;
        continue;
      }
    }
    grouped.push(st);
    prevY = st.y;
    i++;
  }

  for (let k = 0; k < grouped.length; k++) {
    grouped[k].isLastWalkStep = (k === grouped.length - 1);
  }
  return grouped;
}

// ===== 観察アップ演出（PR #89）：eat/drink/play 成功時のみ、追従カメラを3秒だけ正面全身アップへ寄せる =====
// ・新規 WebGLRenderer は作らず、followCam の位置計算へ上書き値（ブレンド率 k）を足すだけ。終了/スキップで上書きを外して元の視点へ戻る。
// ・演出中は shouldSkipFrameForProfile() の30fps上限を解除し、操作ボタンは ai_core 側でロック（タップで即スキップ）。
const OBSERVE_CLOSEUP_ACTIONS = Object.freeze(['eat', 'drink', 'play']);
const OBSERVE_CLOSEUP_MS = 3000;
const OBSERVE_CLOSEUP_BLEND_MS = 350;
const HELD_ITEM_VISUALS = Object.freeze({
  apple:              { color: 0xef4444, shape: 'round' },
  coconut:            { color: 0x92400e, shape: 'round' },
  onigiri:            { color: 0xf8fafc, shape: 'round' },
  fish:               { color: 0x38bdf8, shape: 'round' },
  water:              { color: 0x7dd3fc, shape: 'cup' },
  spring_item:        { color: 0x7dd3fc, shape: 'cup' },
  water_bottle:       { color: 0x7dd3fc, shape: 'cup' },
  empty_water_bottle: { color: 0xe2e8f0, shape: 'cup' },
  fishing_rod:        { color: 0xd4a373, shape: 'stick' },
  branch:             { color: 0xa16207, shape: 'stick' },
  wood:               { color: 0xa16207, shape: 'stick' }
});

// id → {color, shape}（固定表 → tags 推定 → 既定 round）。新しい食べ物・飲み物は専用モデル無しでそのまま持てる。
function resolveHeldItemVisual(itemId, tags, action) {
  const id = String(itemId || '');
  if (id && HELD_ITEM_VISUALS[id]) return HELD_ITEM_VISUALS[id];
  const tg = Array.isArray(tags) ? tags : [];
  if (tg.includes('飲める') || (!id && action === 'drink')) return { color: 0x7dd3fc, shape: 'cup' };
  if (tg.includes('道具')) return { color: 0xd4a373, shape: 'stick' };
  if (tg.includes('食べられる')) return { color: 0xfbbf24, shape: 'round' };
  return { color: 0xcbd5e1, shape: 'round' };
}

// 発動条件（純粋関数）：対象行動ID・成功・演出ON・追従カメラ時のみ。motionHint（初回joyへ化ける）には依存しない。
function shouldStartObserveCloseup(o) {
  const s = o || {};
  return Boolean(s.enabled && s.ok && s.camFollow && !s.titleOpen && OBSERVE_CLOSEUP_ACTIONS.includes(String(s.action || '')));
}

// 寄せ具合 0〜1（開始/終了の各350msでなめらかに出入り）
function computeObserveCloseupBlend(elapsedMs, totalMs) {
  const tot = Math.max(1, Number(totalMs) || OBSERVE_CLOSEUP_MS);
  const e = Math.max(0, Math.min(tot, Number(elapsedMs) || 0));
  const kin = Math.min(1, e / OBSERVE_CLOSEUP_BLEND_MS);
  const kout = Math.min(1, (tot - e) / OBSERVE_CLOSEUP_BLEND_MS);
  const k = Math.max(0, Math.min(kin, kout));
  return k * k * (3 - 2 * k);
}

const observeCloseup = { active: false, startedAt: 0, totalMs: OBSERVE_CLOSEUP_MS, action: '', timerId: null, held: null, lastSkipAt: -1e9 };

function isObserveCloseupActive() { return observeCloseup.active; }
window.isObserveCloseupActive = isObserveCloseupActive;

function buildHeldItemMesh(visual) {
  const g = new THREE.Group();
  const mk = (w, h, d, color, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
    m.position.set(x, y, z); g.add(m);
  };
  const c = visual.color;
  if (visual.shape === 'cup') {
    mk(0.09, 0.13, 0.09, c, 0, 0.02, 0);
    mk(0.10, 0.03, 0.10, 0xffffff, 0, 0.095, 0);
  } else if (visual.shape === 'stick') {
    mk(0.035, 0.26, 0.035, c, 0, 0.04, 0);
    mk(0.09, 0.04, 0.04, 0x94a3b8, 0, 0.18, 0);
  } else {
    mk(0.12, 0.12, 0.12, c, 0, 0.04, 0);
    mk(0.04, 0.04, 0.04, 0x22c55e, 0, 0.12, 0);
  }
  return g;
}

function disposeObserveHeldItem() {
  const h = observeCloseup.held;
  observeCloseup.held = null;
  if (!h) return;
  if (h.parent) h.parent.remove(h);
  h.traverse(o => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) o.material.dispose();
  });
}

function endObserveCloseup(bySkip) {
  if (observeCloseup.timerId) { clearTimeout(observeCloseup.timerId); observeCloseup.timerId = null; }
  const was = observeCloseup.active;
  observeCloseup.active = false;
  disposeObserveHeldItem();
  if (bySkip) observeCloseup.lastSkipAt = (typeof performance !== 'undefined') ? performance.now() : Date.now();
  if (was) {
    cameraDirty = true;
    if (typeof window.refreshActionLockAfterObserve === 'function') {
      try { window.refreshActionLockAfterObserve(); } catch (e) {}
    }
  }
}
window.endObserveCloseup = endObserveCloseup;

window.startObserveCloseup = function(o) {
  const opt = o || {};
  const enabled = (typeof window.isObserveCloseupEnabled === 'function') ? Boolean(window.isObserveCloseupEnabled()) : true;
  const insideId = (typeof getCurrentInsideBuildingId === 'function') ? getCurrentInsideBuildingId() : null;
  const ok = shouldStartObserveCloseup({
    enabled, ok: Boolean(opt.ok), action: opt.action,
    camFollow: manualCameraMode === null && !insideId,
    titleOpen: (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen())
  });
  if (!ok) return false;
  endObserveCloseup(false);
  const action = String(opt.action);
  observeCloseup.active = true;
  observeCloseup.action = action;
  observeCloseup.totalMs = OBSERVE_CLOSEUP_MS;
  observeCloseup.startedAt = performance.now();
  if (action === 'eat' || action === 'drink') {
    const AE = window.ActionEngine;
    const tagRec = AE && AE.ITEM_TAGS ? AE.ITEM_TAGS[String(opt.itemId || '')] : null;
    const visual = resolveHeldItemVisual(opt.itemId, tagRec ? tagRec.tags : null, action);
    const mesh = buildHeldItemMesh(visual);
    if (ROBOT.rigType !== 'stick') { mesh.position.set(0, -0.32, 0.05); boxArmRPivot.add(mesh); }
    else { mesh.position.set(0, -0.06, 0.04); SB.wristR.add(mesh); }
    observeCloseup.held = mesh;
  }
  observeCloseup.timerId = setTimeout(() => endObserveCloseup(false), OBSERVE_CLOSEUP_MS);
  cameraDirty = true;
  return true;
};

// 右腕を口元へ上げて軽く上下（eat/drink 専用の最小モーション。play は既存 fun を流用）
function applyObserveArmPose(t) {
  if (!observeCloseup.active || observeCloseup.action === 'play') return;
  if (isWalkingSteps || ROBOT.posture === 'crawl') return;
  const bob = Math.sin(t * 7.0) * 0.10;
  if (ROBOT.rigType !== 'stick') {
    boxArmRPivot.rotation.set(-2.05 + bob, 0, -0.08);
  } else {
    SB.shoulderR.rotation.set(-1.35 + bob * 0.6, 0, -0.10);
    SB.elbowR.rotation.set(-1.55 + bob, 0, 0);
    SB.wristR.rotation.set(0, 0, 0);
  }
}

document.addEventListener('pointerdown', () => {
  if (observeCloseup.active) endObserveCloseup(true);
}, true);

window.playRobotTurnMotion = function(opts = {}) {
  clearEmotionRevertTimer();
  ensureLookFarPoseEntry();
  const VW = window.VoxelWorld;
  const AE = window.ActionEngine;
  const stats = AE ? AE.getBodyStats() : { wRank: 1 };
  const rawPath = Array.isArray(opts.stepPath) ? opts.stepPath : [];
  const rawEmo = String(opts.finalEmotion || 'normal');
  const triggerPoint = Boolean(rawEmo === 'point' || opts.motionHint === 'point' || opts.pointDiscovery);
  const wantLookFar = Boolean(rawEmo === 'look_far' || opts.motionHint === 'look_far');
  const resolvedEmo = wantLookFar ? 'look_far' : rawEmo;
  const finalEmotion = (typeof POSE_TABLE !== 'undefined' && POSE_TABLE[resolvedEmo]) ? resolvedEmo : 'normal';
  const holdMs = Number.isFinite(opts.holdMs) ? opts.holdMs : 5000;
  const keepEmotion = Boolean(opts.keepEmotion);
  const onArrival = (typeof opts.onArrival === 'function') ? opts.onArrival : null;

  if (rawPath.length > 0 && VW) {
    clearArmPointAnim();
    if (!isWalkingSteps || !Number.isFinite(walkStridePhase)) {
      walkStridePhase = 0;
    }
    activeStep = null;
    const mappedSteps = rawPath.map(st => {
      const gx = Number.isFinite(st.x) ? st.x : st.absX;
      const gy = Number.isFinite(st.y) ? st.y : st.subY;
      const gz = Number.isFinite(st.z) ? st.z : st.absZ;
      const rect = VW.getFootprintRect(gx, gz, stats.wRank);
      const wy = st.inWater ? (gy * 0.20 - 0.10) : (gy * 0.20);
      let dodgeWX = null, dodgeWZ = null;
      if (st.dodgeCell && Number.isFinite(st.dodgeCell.x) && Number.isFinite(st.dodgeCell.z)) {
        const dRect = VW.getFootprintRect(st.dodgeCell.x, st.dodgeCell.z, stats.wRank);
        dodgeWX = dRect.centerWX;
        dodgeWZ = dRect.centerWZ;
      }
      let worldWaypoints = null;
      if (Array.isArray(st.waypoints) && st.waypoints.length >= 2) {
        worldWaypoints = st.waypoints.map(wp => new THREE.Vector3(
          VW.voxelToWorldX(wp.x),
          VW.voxelToWorldY(wp.y),
          VW.voxelToWorldZ(wp.z)
        ));
      }
      return {
        x: rect.centerWX, y: wy, z: rect.centerWZ,
        gx, gy, gz,
        dodgeWX, dodgeWZ,
        waypoints: worldWaypoints,
        rotY: Number.isFinite(st.rotY) ? st.rotY : (ROBOT.rotY || 0),
        posture: st.posture || 'stand',
        inWater: Boolean(st.inWater),
        stepKind: st.stepKind || 'flat',
        diffSub: Number.isFinite(st.diffSub) ? st.diffSub : null,
        horizSteps: Number.isFinite(st.horizSteps) ? st.horizSteps : null,
        isArcFlight: Boolean(st.isArcFlight),
        dySign: Number.isFinite(st.dySign) ? st.dySign : 0,
        splash: Boolean(st.splash)
      };
    });
    walkQueue = groupMappedWalkQueue(mappedSteps, currentVisualPos.y);
    walkBatchTotalSteps = rawPath.length;
    isWalkingSteps = true;
    deferRangeVisualUntilArrival = true;
    pendingArrivalMotion = { finalEmotion, holdMs, keepEmotion, onArrival, triggerPoint };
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
  if (opts.action) window.startObserveCloseup({ action: opts.action, ok: opts.ok, itemId: opts.itemId });
  if (triggerPoint) {
    window.triggerRobotArmPoint(2400);
  }
  syncRobotVisibility(null, 1);
  syncBalloonPosToWorld();
  if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
  if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  if (typeof updateReachableRangeVisual === 'function') updateReachableRangeVisual(true, true);
  if (typeof window.updateCommandAuditPanel === 'function') window.updateCommandAuditPanel();
  if (onArrival) {
    try { onArrival(); } catch (e) {}
  }
  scheduleEmotionRevertToNormal(holdMs, keepEmotion);
};

function getDiagonalDodgeOffset(st, u) {
  if (!st || !Number.isFinite(st.dodgeWX) || !Number.isFinite(st.dodgeWZ)) {
    return { ox: 0, oz: 0 };
  }
  const midX = (st.sx + st.ex) * 0.5;
  const midZ = (st.sz + st.ez) * 0.5;
  const bulge = Math.sin(Math.max(0, Math.min(1, u)) * Math.PI) * 0.58;
  return {
    ox: (st.dodgeWX - midX) * bulge,
    oz: (st.dodgeWZ - midZ) * bulge
  };
}

function evaluateActiveStepTrajectory(st, u, scaleY) {
  const { sx, sy, sz, ex, ey, ez, stepKind, diffSub, horizSteps } = st;
  const dx = ex - sx, dy = ey - sy, dz = ez - sz;
  const dodge = getDiagonalDodgeOffset(st, u);

  if (stepKind === 'void_clear_fall') {
    const hT = Math.min(1, u * 2.5);
    return {
      x: sx + dx * smooth01(hT),
      y: sy + dy * (u * u),
      z: sz + dz * smooth01(hT),
      waterBlend: 0,
      phaseTag: 'drop_fall_high',
      localU: u
    };
  }

  if (stepKind === 'balloon_move') {
    const p = smooth01(u);
    if (st.balloonCurve) {
      const pt = st.balloonCurve.getPoint(p);
      const tan = st.balloonCurve.getTangent(p);
      const hTan = Math.hypot(tan.x, tan.z);
      const curveRotY = (hTan > 0.05 && p < 0.92) ? Math.atan2(tan.x, tan.z) : null;
      const tiltAmt = (hTan > 0.05) ? (Math.sin(p * Math.PI) * 0.11) : 0;
      return {
        x: pt.x,
        y: pt.y,
        z: pt.z,
        waterBlend: 0,
        phaseTag: 'balloon_glide',
        localU: p,
        balloonTilt: tiltAmt,
        curveRotY
      };
    }
    const hLen = Math.hypot(dx, dz);
    let arcLift = 0;
    if (st.isArcFlight || (Math.abs(dy) > 0.01 && hLen > 0.01)) {
      const span = Math.max(1, horizSteps || 1);
      const bow = (dy > 0)
        ? Math.min(0.11, 0.036 + span * 0.008)
        : Math.min(0.085, 0.026 + span * 0.006);
      arcLift = Math.sin(p * Math.PI) * bow;
    } else if (hLen > 0.01) {
      arcLift = Math.sin(p * Math.PI) * 0.024;
    }
    const tiltAmt = (hLen > 0.01) ? (Math.sin(p * Math.PI) * 0.12) : 0;
    return {
      x: sx + dx * p,
      y: sy + dy * p + arcLift,
      z: sz + dz * p,
      waterBlend: 0,
      phaseTag: 'balloon_glide',
      localU: p,
      balloonTilt: tiltAmt,
      curveRotY: null
    };
  }

  if (stepKind === 'flat_curve' && st.walkCurve && st.walkCurve.totalLen > 1e-5) {
    const curve = st.walkCurve;
    const totalLen = curve.totalLen;
    const dist = Math.max(0, Math.min(totalLen, u * totalLen));
    const pt = sampleFlatCurveAtArcDist(curve, dist);

    const lookDist = Math.min(0.16, Math.max(0.06, totalLen * 0.14));
    const aheadDist = Math.min(totalLen, dist + lookDist);
    const ptAhead = sampleFlatCurveAtArcDist(curve, aheadDist);
    let tanX = ptAhead.x - pt.x;
    let tanZ = ptAhead.z - pt.z;
    if (Math.hypot(tanX, tanZ) < 1e-4) {
      const behindDist = Math.max(0, dist - lookDist);
      const ptBehind = sampleFlatCurveAtArcDist(curve, behindDist);
      tanX = pt.x - ptBehind.x;
      tanZ = pt.z - ptBehind.z;
    }

    let curveRotY = Number.isFinite(st.finalRotY) ? st.finalRotY : st.rotY;
    if (Math.hypot(tanX, tanZ) >= 1e-4) {
      const tanYaw = Math.atan2(tanX, tanZ);
      if (st.isLastWalkStep && u > 0.85 && Number.isFinite(st.finalRotY)) {
        const blend = smooth01((u - 0.85) / 0.15);
        let dYaw = st.finalRotY - tanYaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        curveRotY = tanYaw + dYaw * blend;
      } else {
        curveRotY = tanYaw;
      }
    }

    const waterBlend = (st.posture === 'crawl') ? 1 : 0;
    return {
      x: pt.x,
      y: pt.y,
      z: pt.z,
      waterBlend,
      phaseTag: 'flat',
      localU: u,
      curveRotY
    };
  }

  if (stepKind === 'flat' || stepKind === 'swim' || stepKind === 'enter_building' || stepKind === 'exit_building') {
    const waterBlend = (st.inWater || st.posture === 'crawl' || st.posture === 'swim' || st.posture === 'dive') ? 1 : 0;
    return {
      x: sx + dx * u + dodge.ox,
      y: sy + dy * u,
      z: sz + dz * u + dodge.oz,
      waterBlend,
      phaseTag: (stepKind === 'swim' ? 'swim' : 'flat'),
      localU: u
    };
  }

  if (stepKind === 'arc_fall') {
    const isHigh = Math.abs(diffSub || 0) > (st.hRank || 1);
    const fallEnd = isHigh ? 0.76 : 0.80;
    if (u < fallEnd) {
      const p = u / fallEnd;
      const launchArc = Math.sin(p * Math.PI) * Math.min(0.14, 0.05 + scaleY * 0.06);
      return { x: sx + dx * p, y: sy + dy * (p * p) + launchArc, z: sz + dz * p, waterBlend: st.posture === 'crawl' ? 1 : 0, phaseTag: isHigh ? 'drop_fall_high' : 'drop_fall', localU: p };
    }
    return { x: ex, y: ey, z: ez, waterBlend: st.posture === 'crawl' ? 1 : 0, phaseTag: isHigh ? 'drop_land_high' : 'drop_land', localU: (u - fallEnd) / (1 - fallEnd) };
  }

  if (stepKind === 'stairs_up') {
    if (u < 0.48) {
      const p = smooth01(u / 0.48);
      return { x: sx + dx * (0.24 * p) + dodge.ox * 0.6, y: sy + dy * p + Math.sin(p * Math.PI) * Math.min(0.05, 0.03 + scaleY * 0.03), z: sz + dz * (0.24 * p) + dodge.oz * 0.6, waterBlend: st.posture === 'crawl' ? 1 : 0, phaseTag: 'stairs_lift', localU: p };
    }
    const p = smooth01((u - 0.48) / 0.52);
    return { x: sx + dx * (0.24 + 0.76 * p) + dodge.ox * 0.6, y: ey, z: sz + dz * (0.24 + 0.76 * p) + dodge.oz * 0.6, waterBlend: st.posture === 'crawl' ? 1 : 0, phaseTag: 'stairs_step', localU: p };
  }

  if (stepKind === 'scramble_climb') {
    if (u < 0.18) { const p = smooth01(u / 0.18); return { x: sx + dx * (0.16 * p) + dodge.ox * 0.5, y: sy, z: sz + dz * (0.16 * p) + dodge.oz * 0.5, waterBlend: 0, phaseTag: 'climb_approach', localU: p }; }
    if (u < 0.76) { const p = smooth01((u - 0.18) / 0.58); return { x: sx + dx * (0.16 + 0.08 * p) + dodge.ox * 0.5, y: sy + dy * p, z: sz + dz * (0.16 + 0.08 * p) + dodge.oz * 0.5, waterBlend: 0, phaseTag: 'climb_pull', localU: p }; }
    const p = smooth01((u - 0.76) / 0.24);
    return { x: sx + dx * (0.24 + 0.76 * p) + dodge.ox * 0.4, y: ey + Math.sin(p * Math.PI) * 0.025, z: sz + dz * (0.24 + 0.76 * p) + dodge.oz * 0.4, waterBlend: st.posture === 'crawl' ? p : 0, phaseTag: 'climb_mantle', localU: p };
  }

  if (stepKind === 'land_from_water') {
    if (u < 0.24) { const p = smooth01(u / 0.24); return { x: sx + dx * (0.20 * p), y: sy, z: sz + dz * (0.20 * p), waterBlend: 1 - 0.25 * p, phaseTag: 'land_approach', localU: p }; }
    if (u < 0.76) { const p = smooth01((u - 0.24) / 0.52); return { x: sx + dx * (0.20 + 0.08 * p), y: sy + dy * p, z: sz + dz * (0.20 + 0.08 * p), waterBlend: Math.max(0, 0.75 * (1 - p)), phaseTag: 'climb_pull', localU: p }; }
    const p = smooth01((u - 0.76) / 0.24);
    return { x: sx + dx * (0.28 + 0.72 * p), y: ey + Math.sin(p * Math.PI) * 0.02, z: sz + dz * (0.28 + 0.72 * p), waterBlend: st.posture === 'crawl' ? p : 0, phaseTag: 'climb_mantle', localU: p };
  }

  if (stepKind === 'safe_drop' || stepKind === 'high_drop') {
    const isHigh = (stepKind === 'high_drop');
    const isVerticalOnly = (Math.hypot(dx, dz) < 0.02);
    const stepOutEnd = isVerticalOnly ? 0.08 : 0.34;
    const fallEnd = isHigh ? 0.74 : 0.80;
    if (u < stepOutEnd) {
      const p = smooth01(u / Math.max(0.01, stepOutEnd));
      return { x: sx + dx * (0.74 * p) + dodge.ox * 0.5, y: sy + (isVerticalOnly ? 0 : Math.sin(p * Math.PI) * Math.min(0.05, 0.025 + scaleY * 0.02)), z: sz + dz * (0.74 * p) + dodge.oz * 0.5, waterBlend: st.posture === 'crawl' ? 1 : 0, phaseTag: 'drop_stepout', localU: p };
    }
    if (u < fallEnd) {
      const p = (u - stepOutEnd) / (fallEnd - stepOutEnd);
      return { x: sx + dx * (0.74 + 0.26 * p) + dodge.ox * 0.3, y: sy + dy * (p * p), z: sz + dz * (0.74 + 0.26 * p) + dodge.oz * 0.3, waterBlend: st.posture === 'crawl' ? 1 : 0, phaseTag: isHigh ? 'drop_fall_high' : 'drop_fall', localU: p };
    }
    return { x: ex, y: ey, z: ez, waterBlend: st.posture === 'crawl' ? 1 : 0, phaseTag: isHigh ? 'drop_land_high' : 'drop_land', localU: (u - fallEnd) / (1 - fallEnd) };
  }

  if (stepKind === 'enter_water') {
    if (diffSub < 0) {
      if ((horizSteps || 1) >= 2) {
        const fallEnd = 0.76;
        if (u < fallEnd) {
          const p = u / fallEnd;
          return { x: sx + dx * p, y: sy + dy * (p * p) + Math.sin(p * Math.PI) * Math.min(0.14, 0.05 + scaleY * 0.06), z: sz + dz * p, waterBlend: smooth01(p), phaseTag: p < 0.45 ? 'water_dive_out' : 'water_splash', localU: p };
        }
        fireStepSplashIfNeeded(st);
        const p = (u - fallEnd) / (1 - fallEnd);
        return { x: ex, y: ey - Math.sin(p * Math.PI) * 0.06, z: ez, waterBlend: 1, phaseTag: 'water_settle', localU: p };
      }
      if (u < 0.34) {
        const p = smooth01(u / 0.34);
        return { x: sx + dx * (0.62 * p), y: sy + Math.sin(p * Math.PI) * Math.min(0.08, 0.04 + scaleY * 0.04), z: sz + dz * (0.62 * p), waterBlend: p * 0.55, phaseTag: 'water_dive_out', localU: p };
      }
      if (u < 0.74) {
        const p = (u - 0.34) / 0.40;
        return { x: sx + dx * (0.62 + 0.38 * p), y: sy + dy * (p * p), z: sz + dz * (0.62 + 0.38 * p), waterBlend: 0.55 + 0.45 * p, phaseTag: 'water_splash', localU: p };
      }
      fireStepSplashIfNeeded(st);
      const p = (u - 0.74) / 0.26;
      return { x: ex, y: ey - Math.sin(p * Math.PI) * 0.06, z: ez, waterBlend: 1, phaseTag: 'water_settle', localU: p };
    }
    const p = smooth01(u);
    return { x: sx + dx * p, y: sy + dy * p, z: sz + dz * p, waterBlend: p, phaseTag: p < 0.45 ? 'flat' : 'water_settle', localU: p };
  }

  if (stepKind === 'jump_step') {
    const landStart = 0.82;
    if (u < landStart) {
      const p = u / landStart;
      const hT = (diffSub > 0) ? Math.pow(p, 1.35) : p;
      const apex = Math.max(sy, ey) + Math.max(0.14, 0.10 + scaleY * 0.14);
      const arc = 4 * p * (1 - p) * Math.max(0.08, apex - Math.max(sy, ey));
      return { x: sx + dx * hT + dodge.ox * 0.4, y: sy + dy * smooth01(p) + arc, z: sz + dz * hT + dodge.oz * 0.4, waterBlend: st.inWater ? p : 0, phaseTag: 'jump_air', localU: p };
    }
    return { x: ex, y: ey, z: ez, waterBlend: st.inWater ? 1 : 0, phaseTag: 'drop_land', localU: (u - landStart) / (1 - landStart) };
  }

  if (stepKind === 'waterfall_fall') {
    const hT = Math.min(1, u * 2.2);
    return { x: sx + dx * hT, y: sy + dy * (u * u), z: sz + dz * hT, waterBlend: 0.4, phaseTag: 'drop_fall_high', localU: u };
  }

  return { x: sx + dx * u + dodge.ox, y: sy + dy * u, z: sz + dz * u + dodge.oz, waterBlend: st.inWater ? 1 : 0, phaseTag: 'flat', localU: u };
}

function getFpvZoomBoundsSafe() {
  const camMod = (window.AI_SYS && window.AI_SYS.camera) ? window.AI_SYS.camera : null;
  if (camMod && typeof camMod.getFpvZoomBounds === 'function') return camMod.getFpvZoomBounds();
  return { min: 0.45, defaultZoom: 1.0, max: 1.0 };
}

function resetFpvToRobotFront() {
  const camMod = (window.AI_SYS && window.AI_SYS.camera) ? window.AI_SYS.camera : null;
  const zb = getFpvZoomBoundsSafe();
  if (camMod && typeof camMod.getFaceLookOffsets === 'function') {
    const face = camMod.getFaceLookOffsets();
    fpvYawOffset = face.yawOff || 0;
    fpvPitch = Number.isFinite(face.pitch) ? face.pitch : -0.04;
  } else {
    fpvYawOffset = 0;
    fpvPitch = -0.04;
  }
  fpvZoomFactor = zb.defaultZoom;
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

// 描画プロファイル（世界ロジック・セーブとは完全分離。描画層だけが参照する）
// mobile_eco：スマホ既定（dpr上限1.5・影OFF・30fps上限）／pc_rich：将来のPC接続用
const RENDER_PROFILES = window.RENDER_PROFILES = Object.freeze({
  mobile_eco: Object.freeze({ key: 'mobile_eco', maxDpr: 1.5, shadows: false, maxFps: 30 }),
  pc_rich:    Object.freeze({ key: 'pc_rich',    maxDpr: 2,   shadows: false, maxFps: 60 })
});
let activeRenderProfile = RENDER_PROFILES.mobile_eco;
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, activeRenderProfile.maxDpr));
renderer.shadowMap.enabled = Boolean(activeRenderProfile.shadows);
window.setRenderProfile = function (key) {
  const p = RENDER_PROFILES[String(key || '')];
  if (!p) return false;
  activeRenderProfile = p;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, p.maxDpr));
  renderer.shadowMap.enabled = Boolean(p.shadows);
  renderer.setSize(window.innerWidth, window.innerHeight);
  return true;
};
window.getRenderProfileKey = function () { return activeRenderProfile.key; };
container.appendChild(renderer.domElement);

// ============================================================================
// 【照明土台ベース（WORLD_LIGHTING）】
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
    if (opts.keyPosition && Number.isFinite(opts.keyPosition.x) && Number.isFinite(opts.keyPosition.y) && Number.isFinite(opts.keyPosition.z)) {
      dirLight.position.set(opts.keyPosition.x, opts.keyPosition.y, opts.keyPosition.z);
    }
    if (opts.fillColor !== undefined) underLight.color.set(opts.fillColor);
    if (Number.isFinite(opts.fillIntensity)) underLight.intensity = opts.fillIntensity;
  },
  resetBaseLights() {
    baseAmbientLight.color.setHex(0xffffff); baseAmbientLight.intensity = 0.82;
    dirLight.color.setHex(0xffffff); dirLight.intensity = 0.24;
    dirLight.position.set(8, 16, 10);
    underLight.color.setHex(0xffffff); underLight.intensity = 0.14;
  },
  addEffectLight(lightObj) { if (lightObj) effectLightGroup.add(lightObj); return lightObj; },
  clearEffectLights() { while (effectLightGroup.children.length) effectLightGroup.remove(effectLightGroup.children[0]); }
};

// ============================================================================
// 【天候ビジュアル土台：使い回し軽量雨粒（LineSegments 1回生成・解放対象外）】
// ============================================================================
const RAIN_DROP_COUNT = 140;
const RAIN_Y_MIN = -0.5;
const RAIN_Y_MAX = 14.5;
const RAIN_DROP_LEN = 0.55;
const rainDropSpeeds = new Float32Array(RAIN_DROP_COUNT);
const rainPositions = new Float32Array(RAIN_DROP_COUNT * 6);
for (let i = 0; i < RAIN_DROP_COUNT; i++) {
  const rx = (Math.random() - 0.5) * 26;
  const ry = RAIN_Y_MIN + Math.random() * (RAIN_Y_MAX - RAIN_Y_MIN);
  const rz = (Math.random() - 0.5) * 26;
  rainDropSpeeds[i] = 10.5 + Math.random() * 4.0;
  const b = i * 6;
  rainPositions[b]     = rx;
  rainPositions[b + 1] = ry;
  rainPositions[b + 2] = rz;
  rainPositions[b + 3] = rx + 0.06;
  rainPositions[b + 4] = ry + RAIN_DROP_LEN;
  rainPositions[b + 5] = rz;
}
const rainGeo = new THREE.BufferGeometry();
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
const rainMat = new THREE.LineBasicMaterial({ color: 0xcbd5e1, transparent: true, opacity: 0.45, depthWrite: false });
const rainLines = new THREE.LineSegments(rainGeo, rainMat);
rainLines.visible = false;
rainLines.frustumCulled = false;
scene.add(rainLines);

// Step 9-2：軽量降灰パーティクル（起動時1回生成・72粒・新規ライトなし・clearGroupWithDispose 対象外）
const ASH_PARTICLE_COUNT = 72;
const ashPositions = new Float32Array(ASH_PARTICLE_COUNT * 3);
const ashFallSpeeds = new Float32Array(ASH_PARTICLE_COUNT);
for (let i = 0; i < ASH_PARTICLE_COUNT; i++) {
  ashPositions[i * 3]     = (Math.random() - 0.5) * 24;
  ashPositions[i * 3 + 1] = RAIN_Y_MIN + Math.random() * (RAIN_Y_MAX - RAIN_Y_MIN);
  ashPositions[i * 3 + 2] = (Math.random() - 0.5) * 24;
  ashFallSpeeds[i] = 1.6 + Math.random() * 1.4;
}
const ashGeo = new THREE.BufferGeometry();
ashGeo.setAttribute('position', new THREE.BufferAttribute(ashPositions, 3));
const ashMat = new THREE.PointsMaterial({ color: 0x9ca3af, size: 0.16, transparent: true, opacity: 0.72, depthWrite: false });
const ashParticles = new THREE.Points(ashGeo, ashMat);
ashParticles.visible = false;
ashParticles.frustumCulled = false;
scene.add(ashParticles);

function blendSkyHexColor(baseHex, targetHex, ratio) {
  const t = Math.max(0, Math.min(1, Number(ratio) || 0));
  const br = (baseHex >> 16) & 0xff, bg = (baseHex >> 8) & 0xff, bb = baseHex & 0xff;
  const tr = (targetHex >> 16) & 0xff, tg = (targetHex >> 8) & 0xff, tb = targetHex & 0xff;
  const r = Math.round(br + (tr - br) * t);
  const g = Math.round(bg + (tg - bg) * t);
  const b = Math.round(bb + (tb - bb) * t);
  return (r << 16) | (g << 8) | b;
}

function computeWeatherSkyHex(baseHex, weatherKey) {
  if (weatherKey === 'cloudy') return blendSkyHexColor(baseHex, 0x475569, 0.35);
  if (weatherKey === 'rain') return blendSkyHexColor(baseHex, 0x1e293b, 0.55);
  return baseHex;
}

function syncRainVisibility() {
  const wKey = (typeof window.getWeatherKey === 'function') ? window.getWeatherKey() : 'sunny';
  const isUnderground = (typeof manualCameraMode !== 'undefined' && manualCameraMode === 'underground');
  const legacyOn = !(window.VoxelWorld && typeof window.VoxelWorld.isLegacyFacilitiesEnabled === 'function')
    || window.VoxelWorld.isLegacyFacilitiesEnabled();
  const isInsideBuilding = Boolean(legacyOn && typeof ROBOT !== 'undefined' && ROBOT && ROBOT.insideBuildingId);
  rainLines.visible = (wKey === 'rain' && !isUnderground && !isInsideBuilding);
  const hz = (typeof window.getHazardState === 'function') ? window.getHazardState() : null;
  ashParticles.visible = Boolean(hz && hz.kind === 'eruption' && hz.phase === 'active' && !isUnderground && !isInsideBuilding);
}

function updateAshParticlesVisual(dt) {
  if (!ashParticles.visible || dt <= 0) return;
  const stepDt = Math.min(0.05, dt);
  const wSt = (typeof window.getWindState === 'function') ? window.getWindState() : { tier: 1, vec: { dx: 0, dz: 0 } };
  const wTier = Number(wSt && wSt.tier) || 1;
  const wVec = (wSt && wSt.vec) ? wSt.vec : { dx: 0, dz: 0 };
  const drift = Math.max(0.25, (wTier - 1) * 0.65);
  const posAttr = ashGeo.getAttribute('position');
  const arr = posAttr.array;
  for (let i = 0; i < ASH_PARTICLE_COUNT; i++) {
    const b = i * 3;
    let x = arr[b] + (wVec.dx * drift + 0.12) * stepDt;
    let y = arr[b + 1] - ashFallSpeeds[i] * stepDt;
    let z = arr[b + 2] + (wVec.dz * drift) * stepDt;
    if (y < RAIN_Y_MIN) y = RAIN_Y_MAX;
    if (x > 12) x -= 24;
    else if (x < -12) x += 24;
    if (z > 12) z -= 24;
    else if (z < -12) z += 24;
    arr[b] = x;
    arr[b + 1] = y;
    arr[b + 2] = z;
  }
  posAttr.needsUpdate = true;
}

function updateRainParticlesVisual(dt) {
  if (!rainLines.visible || dt <= 0) return;
  const stepDt = Math.min(0.05, dt);
  const wSt = (typeof window.getWindState === 'function') ? window.getWindState() : { tier: 1, vec: { dx: 0, dz: 0 } };
  const wTier = Number(wSt && wSt.tier) || 1;
  const wVec = (wSt && wSt.vec) ? wSt.vec : { dx: 0, dz: 0 };
  const windStrength = Math.max(0, wTier - 1);
  const driftSpeed = windStrength * 2.1;
  const slantScale = windStrength * 0.12;
  const posAttr = rainGeo.getAttribute('position');
  const arr = posAttr.array;
  for (let i = 0; i < RAIN_DROP_COUNT; i++) {
    const b = i * 6;
    let x = arr[b] + wVec.dx * driftSpeed * stepDt;
    let y = arr[b + 1] - rainDropSpeeds[i] * stepDt;
    let z = arr[b + 2] + wVec.dz * driftSpeed * stepDt;
    if (y < RAIN_Y_MIN) {
      y = RAIN_Y_MAX;
    }
    if (x > 13) x -= 26;
    else if (x < -13) x += 26;
    if (z > 13) z -= 26;
    else if (z < -13) z += 26;
    arr[b] = x;
    arr[b + 1] = y;
    arr[b + 2] = z;
    // 雨粒の上端は風上側へわずかに傾け、風下へ流される見た目にする
    arr[b + 3] = x + (windStrength > 0 ? -wVec.dx * slantScale : 0.06);
    arr[b + 4] = y + RAIN_DROP_LEN;
    arr[b + 5] = z + (windStrength > 0 ? -wVec.dz * slantScale : 0);
  }
  posAttr.needsUpdate = true;
}

function updateWindSwayVisual(nowMs) {
  if (!natureObjectsGroup || !natureObjectsGroup.children || !natureObjectsGroup.children.length) return;
  const wSt = (typeof window.getWindState === 'function') ? window.getWindState() : { tier: 1, vec: { dx: 0, dz: 0 } };
  const wTier = Number(wSt && wSt.tier) || 1;
  const wVec = (wSt && wSt.vec) ? wSt.vec : { dx: 0, dz: 0 };
  const t = (Number(nowMs) || 0) * 0.001;
  const windAmp = wTier <= 1 ? 0 : (0.015 + (wTier - 1) * 0.018);
  const windFreq = 1.4 + (wTier - 1) * 0.65;
  for (let i = 0; i < natureObjectsGroup.children.length; i++) {
    const child = natureObjectsGroup.children[i];
    if (!child || !child.userData || !child.userData.windSway) continue;
    if (windAmp <= 0) {
      child.rotation.x = 0;
      child.rotation.z = 0;
      continue;
    }
    const phase = Number(child.userData.windPhase) || 0;
    const wave = 0.65 + 0.35 * Math.sin(t * windFreq + phase);
    const lean = windAmp * wave;
    // 風下（+dx は -Z回転、+dz は +X回転）へ軽くしなる
    child.rotation.z = -wVec.dx * lean;
    child.rotation.x = wVec.dz * lean;
  }
}

// ============================================================================
// 【空・太陽・月ビジュアル（起動時1回生成・使い回し・clearGroupWithDispose 対象外）】
// ============================================================================
function makeToonSunCanvasTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  const cx = 64, cy = 64;
  // やわらかい光の輪
  const glow = ctx.createRadialGradient(cx, cy, 24, cx, cy, 62);
  glow.addColorStop(0, 'rgba(255, 244, 150, 0.95)');
  glow.addColorStop(0.65, 'rgba(255, 200, 75, 0.45)');
  glow.addColorStop(1, 'rgba(255, 190, 60, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(cx, cy, 62, 0, Math.PI * 2); ctx.fill();
  // 三角の光線12本
  ctx.fillStyle = '#fbbf24';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const tipX = cx + Math.cos(a) * 56;
    const tipY = cy + Math.sin(a) * 56;
    const leftX = cx + Math.cos(a - 0.16) * 38;
    const leftY = cy + Math.sin(a - 0.16) * 38;
    const rightX = cx + Math.cos(a + 0.16) * 38;
    const rightY = cy + Math.sin(a + 0.16) * 38;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY); ctx.lineTo(leftX, leftY); ctx.lineTo(rightX, rightY);
    ctx.closePath(); ctx.fill();
  }
  // 太陽本体
  ctx.fillStyle = '#fde047';
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(cx, cy, 34, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  // にっこり顔
  ctx.fillStyle = '#78350f';
  ctx.beginPath(); ctx.arc(cx - 11, cy - 5, 3.6, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(cx + 11, cy - 5, 3.6, 0, Math.PI * 2); ctx.fill();
  // ほっぺ
  ctx.fillStyle = 'rgba(248, 113, 113, 0.65)';
  ctx.beginPath(); ctx.arc(cx - 18, cy + 4, 5, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(cx + 18, cy + 4, 5, 0, Math.PI * 2); ctx.fill();
  // 笑顔の口
  ctx.strokeStyle = '#78350f';
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(cx, cy + 2, 11, 0.2 * Math.PI, 0.8 * Math.PI); ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function makeToonMoonCanvasTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  const cx = 64, cy = 64;
  // やわらかい月明かり
  const glow = ctx.createRadialGradient(cx, cy, 18, cx, cy, 58);
  glow.addColorStop(0, 'rgba(254, 249, 195, 0.72)');
  glow.addColorStop(0.7, 'rgba(254, 240, 138, 0.22)');
  glow.addColorStop(1, 'rgba(254, 240, 138, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(cx, cy, 58, 0, Math.PI * 2); ctx.fill();
  // 三日月シルエット
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, 34, 0, Math.PI * 2); ctx.fillStyle = '#fef08a'; ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath(); ctx.arc(cx + 15, cy - 8, 28, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  // にっこり目・口
  ctx.strokeStyle = '#713f12';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(cx - 12, cy - 2, 4.5, 0.1 * Math.PI, 0.9 * Math.PI); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx - 10, cy + 12, 6, 0.15 * Math.PI, 0.75 * Math.PI); ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function makeOrbitalSunGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 64, 64);
  const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 31);
  g.addColorStop(0, 'rgba(255, 248, 210, 0.85)');
  g.addColorStop(0.45, 'rgba(255, 210, 110, 0.35)');
  g.addColorStop(1, 'rgba(255, 200, 90, 0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(32, 32, 31, 0, Math.PI * 2); ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

const celestialGroup = new THREE.Group();
scene.add(celestialGroup);

const toonSunTex = makeToonSunCanvasTexture();
const toonMoonTex = makeToonMoonCanvasTexture();
const orbitalSunGlowTex = makeOrbitalSunGlowTexture();

const toonSunMat = new THREE.SpriteMaterial({ map: toonSunTex, transparent: true, opacity: 1, depthWrite: false, fog: false });
const toonSunSprite = new THREE.Sprite(toonSunMat);
toonSunSprite.scale.set(7.6, 7.6, 1);
toonSunSprite.visible = false;
celestialGroup.add(toonSunSprite);

const toonMoonMat = new THREE.SpriteMaterial({ map: toonMoonTex, transparent: true, opacity: 1, depthWrite: false, fog: false });
const toonMoonSprite = new THREE.Sprite(toonMoonMat);
toonMoonSprite.scale.set(6.2, 6.2, 1);
toonMoonSprite.visible = false;
celestialGroup.add(toonMoonSprite);

const orbitalSunGeo = new THREE.SphereGeometry(2.1, 16, 12);
const orbitalSunMat = new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 1, depthWrite: false, fog: false });
const orbitalSunMesh = new THREE.Mesh(orbitalSunGeo, orbitalSunMat);
orbitalSunMesh.visible = false;
celestialGroup.add(orbitalSunMesh);

const orbitalSunGlowMat = new THREE.SpriteMaterial({ map: orbitalSunGlowTex, transparent: true, opacity: 0.7, depthWrite: false, fog: false });
const orbitalSunGlowSprite = new THREE.Sprite(orbitalSunGlowMat);
orbitalSunGlowSprite.scale.set(8.8, 8.8, 1);
orbitalSunGlowSprite.visible = false;
celestialGroup.add(orbitalSunGlowSprite);

const orbitalMoonGeo = new THREE.SphereGeometry(1.5, 16, 12);
const orbitalMoonMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 1, depthWrite: false, fog: false });
const orbitalMoonMesh = new THREE.Mesh(orbitalMoonGeo, orbitalMoonMat);
orbitalMoonMesh.visible = false;
celestialGroup.add(orbitalMoonMesh);

// Tier 3+：朝焼け・夕焼けグラデ空ドーム（起動時1回生成・頂点カラー使い回し・解放対象外）
const GRADIENT_SKY_RADIUS = 48;
const gradientSkyGeo = new THREE.SphereGeometry(GRADIENT_SKY_RADIUS, 20, 12);
const gradPosAttr = gradientSkyGeo.getAttribute('position');
const gradVertCount = gradPosAttr.count;
const gradNormY = new Float32Array(gradVertCount);
const gradColors = new Float32Array(gradVertCount * 3);
for (let i = 0; i < gradVertCount; i++) {
  gradNormY[i] = gradPosAttr.getY(i) / GRADIENT_SKY_RADIUS;
  gradColors[i * 3] = 1;
  gradColors[i * 3 + 1] = 1;
  gradColors[i * 3 + 2] = 1;
}
gradientSkyGeo.setAttribute('color', new THREE.BufferAttribute(gradColors, 3));
const gradientSkyMat = new THREE.MeshBasicMaterial({
  vertexColors: true,
  side: THREE.BackSide,
  transparent: true,
  opacity: 0,
  depthWrite: false,
  fog: false
});
const gradientSkyMesh = new THREE.Mesh(gradientSkyGeo, gradientSkyMat);
gradientSkyMesh.visible = false;
gradientSkyMesh.frustumCulled = false;
scene.add(gradientSkyMesh);
let lastGradientKey = '';

// Tier 4+：主要星座ライン（北極星＝北-Z・北斗七星・カシオペヤ座・オリオン座・起動時1回生成・解放対象外）
const constellationGroup = new THREE.Group();
constellationGroup.visible = false;
scene.add(constellationGroup);

function skyAzAltToVec3(azDegFromNorth, altDeg, radius) {
  // 座標規約：北=-Z, 東=+X, 南=+Z, 西=-X（ISLAND_CARDINAL_AXES と厳密一致）
  const axes = window.ISLAND_CARDINAL_AXES || {
    N: { dx: 0, dz: -1 },
    E: { dx: 1, dz: 0 }
  };
  const az = (azDegFromNorth * Math.PI) / 180;
  const alt = (altDeg * Math.PI) / 180;
  const cosAlt = Math.cos(alt);
  const sinAlt = Math.sin(alt);
  const nComp = Math.cos(az) * cosAlt;
  const eComp = Math.sin(az) * cosAlt;
  return [
    radius * (eComp * axes.E.dx + nComp * axes.N.dx),
    radius * sinAlt,
    radius * (eComp * axes.E.dz + nComp * axes.N.dz)
  ];
}

const CONSTELLATION_RADIUS = 44;
const CONSTELLATION_DEFS = [
  // 北極星（真北 az=0°, alt=35°）＋こぐま座ミニ軸
  { pts: [[0, 35], [-4, 38], [-8, 41]], edges: [[0, 1], [1, 2]] },
  // 北斗七星（北西〜北の空）
  { pts: [[-34, 42], [-27, 45], [-21, 43], [-15, 39], [-12, 33], [-4, 31], [-2, 37]], edges: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 3]] },
  // カシオペヤ座（北東の空・W字）
  { pts: [[18, 48], [24, 43], [30, 46], [36, 40], [42, 44]], edges: [[0, 1], [1, 2], [2, 3], [3, 4]] },
  // オリオン座（南の空・az=180°付近）
  { pts: [[168, 44], [190, 42], [176, 32], [180, 31], [184, 30], [170, 20], [192, 22]], edges: [[0, 2], [1, 4], [2, 3], [3, 4], [2, 5], [4, 6], [0, 1]] }
];
const constLineCoords = [];
const constStarCoords = [];
for (let c = 0; c < CONSTELLATION_DEFS.length; c++) {
  const def = CONSTELLATION_DEFS[c];
  const vecs = def.pts.map(([az, alt]) => skyAzAltToVec3(az, alt, CONSTELLATION_RADIUS));
  for (let i = 0; i < vecs.length; i++) {
    constStarCoords.push(vecs[i][0], vecs[i][1], vecs[i][2]);
  }
  for (let e = 0; e < def.edges.length; e++) {
    const a = vecs[def.edges[e][0]];
    const b = vecs[def.edges[e][1]];
    constLineCoords.push(a[0], a[1], a[2], b[0], b[1], b[2]);
  }
}
const constellationLineGeo = new THREE.BufferGeometry();
constellationLineGeo.setAttribute('position', new THREE.Float32BufferAttribute(constLineCoords, 3));
const constellationLineMat = new THREE.LineBasicMaterial({ color: 0xbae6fd, transparent: true, opacity: 0, depthWrite: false, fog: false });
const constellationLines = new THREE.LineSegments(constellationLineGeo, constellationLineMat);
constellationLines.frustumCulled = false;
constellationGroup.add(constellationLines);

const constellationStarGeo = new THREE.BufferGeometry();
constellationStarGeo.setAttribute('position', new THREE.Float32BufferAttribute(constStarCoords, 3));
const constellationStarMat = new THREE.PointsMaterial({ color: 0xe0f2fe, size: 0.72, transparent: true, opacity: 0, depthWrite: false, fog: false });
const constellationStars = new THREE.Points(constellationStarGeo, constellationStarMat);
constellationStars.frustumCulled = false;
constellationGroup.add(constellationStars);

// 軸②：軽量3Dコンパスリング（海の外周 seaMesh 半径5.1 のすぐ外側・起動時1回生成・解放対象外）
function makeCompassLabelTexture(mainText, subText, accentColor) {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 64, 64);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(32, 32, 27, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = accentColor;
  ctx.font = 'bold 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(mainText, 32, 25);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText(subText, 32, 46);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

const compassRingGroup = new THREE.Group();
compassRingGroup.position.y = WATER_SURFACE_Y + 0.08;
compassRingGroup.visible = false;
scene.add(compassRingGroup);

const compassBaseRingGeo = new THREE.RingGeometry(5.45, 5.62, 48);
compassBaseRingGeo.rotateX(-Math.PI / 2);
const compassBaseRingMat = new THREE.MeshBasicMaterial({
  color: 0x38bdf8,
  transparent: true,
  opacity: 0.62,
  side: THREE.DoubleSide,
  depthWrite: false
});
compassRingGroup.add(new THREE.Mesh(compassBaseRingGeo, compassBaseRingMat));

const compassAxesRef = window.ISLAND_CARDINAL_AXES || {
  N: { key: 'N', name: '北', dx: 0, dz: -1 },
  E: { key: 'E', name: '東', dx: 1, dz: 0 },
  S: { key: 'S', name: '南', dx: 0, dz: 1 },
  W: { key: 'W', name: '西', dx: -1, dz: 0 }
};
const compassTickGeo = new THREE.BoxGeometry(0.14, 0.06, 0.42);
[
  { axis: compassAxesRef.N, color: '#f87171', hex: 0xf87171 },
  { axis: compassAxesRef.E, color: '#38bdf8', hex: 0x38bdf8 },
  { axis: compassAxesRef.S, color: '#94a3b8', hex: 0x94a3b8 },
  { axis: compassAxesRef.W, color: '#38bdf8', hex: 0x38bdf8 }
].forEach(({ axis, color, hex }) => {
  const tickMat = new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity: 0.9 });
  const tickMesh = new THREE.Mesh(compassTickGeo, tickMat);
  tickMesh.position.set(axis.dx * 5.75, 0.02, axis.dz * 5.75);
  if (axis.dx !== 0) tickMesh.rotation.y = Math.PI / 2;
  compassRingGroup.add(tickMesh);

  const labelTex = makeCompassLabelTexture(axis.key, axis.name, color);
  const labelMat = new THREE.SpriteMaterial({ map: labelTex, transparent: true, opacity: 0.94, depthWrite: false });
  const labelSprite = new THREE.Sprite(labelMat);
  labelSprite.position.set(axis.dx * 6.32, 0.36, axis.dz * 6.32);
  labelSprite.scale.set(1.05, 1.05, 1);
  compassRingGroup.add(labelSprite);
});

let latestSkyVisualState = null;

function isCelestialHiddenByView() {
  const isUnderground = (typeof manualCameraMode !== 'undefined' && manualCameraMode === 'underground');
  const legacyOn = !(window.VoxelWorld && typeof window.VoxelWorld.isLegacyFacilitiesEnabled === 'function')
    || window.VoxelWorld.isLegacyFacilitiesEnabled();
  const isInsideBuilding = Boolean(legacyOn && typeof ROBOT !== 'undefined' && ROBOT && ROBOT.insideBuildingId);
  return isUnderground || isInsideBuilding;
}

function syncGradientSkyFromState(skyState, hiddenByView) {
  const hg = skyState && skyState.horizonGradient;
  const shouldShow = Boolean(!hiddenByView && skyState && skyState.effectiveTier >= 3 && hg && hg.active && hg.intensity > 0);
  gradientSkyMesh.visible = shouldShow;
  if (!shouldShow) return;

  gradientSkyMat.opacity = hg.intensity;
  const key = `${hg.zenithColorHex}:${hg.horizonColorHex}`;
  if (key !== lastGradientKey) {
    lastGradientKey = key;
    const zr = ((hg.zenithColorHex >> 16) & 0xff) / 255;
    const zg = ((hg.zenithColorHex >> 8) & 0xff) / 255;
    const zb = (hg.zenithColorHex & 0xff) / 255;
    const hr = ((hg.horizonColorHex >> 16) & 0xff) / 255;
    const hgC = ((hg.horizonColorHex >> 8) & 0xff) / 255;
    const hb = (hg.horizonColorHex & 0xff) / 255;
    const colAttr = gradientSkyGeo.getAttribute('color');
    const arr = colAttr.array;
    for (let i = 0; i < gradVertCount; i++) {
      // 水平線付近(ny<=0.12)を暖色、天頂(ny>=0.65)を空色へ滑らかに補間
      const t = Math.max(0, Math.min(1, (gradNormY[i] - 0.08) / 0.57));
      arr[i * 3]     = hr + (zr - hr) * t;
      arr[i * 3 + 1] = hgC + (zg - hgC) * t;
      arr[i * 3 + 2] = hb + (zb - hb) * t;
    }
    colAttr.needsUpdate = true;
  }
}

function syncCelestialVisualFromState(skyState) {
  latestSkyVisualState = skyState || null;
  const hiddenByView = isCelestialHiddenByView();
  if (!skyState || hiddenByView) {
    celestialGroup.visible = false;
    gradientSkyMesh.visible = false;
    constellationGroup.visible = false;
    compassRingGroup.visible = false;
    return;
  }
  celestialGroup.visible = true;
  const isToon = (skyState.renderMode === 'toon');
  const sun = skyState.sun;
  const moon = skyState.moon;

  toonSunSprite.visible = Boolean(isToon && sun && sun.visible && sun.opacity > 0);
  toonMoonSprite.visible = Boolean(isToon && moon && moon.visible && moon.opacity > 0);
  orbitalSunMesh.visible = Boolean(!isToon && sun && sun.visible && sun.opacity > 0);
  orbitalSunGlowSprite.visible = orbitalSunMesh.visible;
  orbitalMoonMesh.visible = Boolean(!isToon && moon && moon.visible && moon.opacity > 0);

  if (sun && sun.pos) {
    toonSunSprite.position.set(sun.pos.x, sun.pos.y, sun.pos.z);
    toonSunMat.opacity = sun.opacity;
    const ts = Number(sun.scale) || 7.6;
    toonSunSprite.scale.set(ts, ts, 1);

    orbitalSunMesh.position.set(sun.pos.x, sun.pos.y, sun.pos.z);
    orbitalSunMat.color.setHex(sun.colorHex || 0xffe066);
    orbitalSunMat.opacity = sun.opacity;
    orbitalSunGlowSprite.position.set(sun.pos.x, sun.pos.y, sun.pos.z);
    const gs = Number(sun.glowScale) || 8.8;
    orbitalSunGlowSprite.scale.set(gs, gs, 1);
    orbitalSunGlowMat.opacity = Number.isFinite(Number(sun.glowOpacity))
      ? Number(sun.glowOpacity)
      : Number((sun.opacity * 0.72).toFixed(3));
  }

  if (moon && moon.pos) {
    toonMoonSprite.position.set(moon.pos.x, moon.pos.y, moon.pos.z);
    toonMoonMat.opacity = moon.opacity;
    const ms = Number(moon.scale) || 6.2;
    toonMoonSprite.scale.set(ms, ms, 1);

    orbitalMoonMesh.position.set(moon.pos.x, moon.pos.y, moon.pos.z);
    orbitalMoonMat.color.setHex(moon.colorHex || 0xe2e8f0);
    orbitalMoonMat.opacity = moon.opacity;
  }

  syncGradientSkyFromState(skyState, hiddenByView);

  const cState = skyState.constellations;
  const showConst = Boolean(cState && cState.visible && cState.opacity > 0);
  constellationGroup.visible = showConst;
  if (showConst) {
    constellationLineMat.opacity = cState.opacity;
    constellationStarMat.opacity = Math.min(1, Number((cState.opacity * 1.45).toFixed(3)));
  }

  compassRingGroup.visible = Boolean(skyState.compassRingEnabled);
}

function updateCelestialVisualAnimation(t) {
  if (!latestSkyVisualState) return;
  if (isCelestialHiddenByView()) {
    celestialGroup.visible = false;
    gradientSkyMesh.visible = false;
    constellationGroup.visible = false;
    compassRingGroup.visible = false;
    return;
  }
  celestialGroup.visible = true;
  compassRingGroup.visible = Boolean(latestSkyVisualState.compassRingEnabled);
  if (toonSunSprite.visible) {
    const baseScale = (latestSkyVisualState.sun && Number(latestSkyVisualState.sun.scale)) || 7.6;
    const s = baseScale * (1 + Math.sin(t * 1.4) * 0.035);
    toonSunSprite.scale.set(s, s, 1);
  }
  if (toonMoonSprite.visible) {
    const baseScale = (latestSkyVisualState.moon && Number(latestSkyVisualState.moon.scale)) || 6.2;
    const s = baseScale * (1 + Math.sin(t * 1.1) * 0.03);
    toonMoonSprite.scale.set(s, s, 1);
  }
  if (orbitalSunGlowSprite.visible) {
    const baseGlow = (latestSkyVisualState.sun && Number(latestSkyVisualState.sun.glowScale)) || 8.8;
    const g = baseGlow * (1 + Math.sin(t * 1.2) * 0.04);
    orbitalSunGlowSprite.scale.set(g, g, 1);
  }
}

// ============================================================================
// 【単一ボクセル描画メッシュ＆行動範囲・デバッグ可視化】
// ============================================================================
const MAX_SUB_INSTANCES = 31250;
const voxelWorkMatrix = new THREE.Matrix4();
const subCubeGeo = new THREE.BoxGeometry(0.202, 0.202, 0.202);
const opaqueSubMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
const opaqueSubMesh = new THREE.InstancedMesh(subCubeGeo, opaqueSubMat, MAX_SUB_INSTANCES);
opaqueSubMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
scene.add(opaqueSubMesh);

const translucentSubMat = new THREE.MeshLambertMaterial({
  color: 0xffffff,
  transparent: true,
  opacity: 0.24,
  depthWrite: false
});
const translucentSubMesh = new THREE.InstancedMesh(subCubeGeo, translucentSubMat, MAX_SUB_INSTANCES);
translucentSubMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
translucentSubMesh.visible = false;
scene.add(translucentSubMesh);

const rangeOverlayGroup = new THREE.Group();
rangeOverlayGroup.visible = false;
scene.add(rangeOverlayGroup);

const rangeLineUnitGeo = new THREE.BoxGeometry(1, 1, 1);
const rangeTileUnitGeo = new THREE.BoxGeometry(0.175, 0.008, 0.175);
const debugCubeUnitGeo = new THREE.BoxGeometry(0.186, 0.186, 0.186);
const debugLandingGeo  = new THREE.BoxGeometry(0.194, 0.026, 0.194);
const debugWireGeo     = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.198, 0.198, 0.198));

const rangeTierMats = {
  green:  new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.92, depthWrite: false }),
  yellow: new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.94, depthWrite: false }),
  red:    new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.94, depthWrite: false }),
  ai:     new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.80, depthWrite: false }),
  debugReachWater: new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.62, depthWrite: false }),
  debugReachLand:  new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.36, depthWrite: false }),
  debugBlocked:    new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.64, depthWrite: false }),
  digGreen:  new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.36, depthWrite: false }),
  digYellow: new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.44, depthWrite: false }),
  digRed:    new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.34, depthWrite: false }),
  wireGreen:  new THREE.LineBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.95 }),
  wireYellow: new THREE.LineBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.95 }),
  wireRed:    new THREE.LineBasicMaterial({ color: 0xf87171, transparent: true, opacity: 0.90 }),
  airGreen:   new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.85, depthWrite: false }),
  airArc:     new THREE.MeshBasicMaterial({ color: 0x2dd4bf, transparent: true, opacity: 0.68, depthWrite: false }),
  airYellow:  new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.56, depthWrite: false }),
  airRed:     new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.54, depthWrite: false }),
  landGreen:  new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.84, depthWrite: false }),
  landYellow: new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.88, depthWrite: false }),
  landRed:    new THREE.MeshBasicMaterial({ color: 0xf43f5e, transparent: true, opacity: 0.90, depthWrite: false }),
  memFill:    new THREE.MeshBasicMaterial({ color: 0xc084fc, transparent: true, opacity: 0.38, depthWrite: false }),
  memWire:    new THREE.LineBasicMaterial({ color: 0xe879f9, transparent: true, opacity: 0.98 }),
  memPillar:  new THREE.MeshBasicMaterial({ color: 0xe879f9, transparent: true, opacity: 0.86, depthWrite: false }),
  prodGreenFill:  new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.45, depthWrite: false }),
  prodGreenWire:  new THREE.LineBasicMaterial({ color: 0x86efac, transparent: true, opacity: 0.95 }),
  prodYellowFill: new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.45, depthWrite: false }),
  prodYellowWire: new THREE.LineBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.95 }),
  prodRedFill:    new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.52, depthWrite: false }),
  prodRedWire:    new THREE.LineBasicMaterial({ color: 0xfca5a5, transparent: true, opacity: 0.98 })
};
const rangeVecA = new THREE.Vector3();
const rangeVecB = new THREE.Vector3();
const rangeVecMid = new THREE.Vector3();

function updateProductionBlinkAnimation(t) {
  if (!isProductionCameraActive()) return;
  const wave = 0.5 + 0.5 * Math.sin(t * 2.4);
  const fillOp = 0.14 + wave * 0.48;
  const wireOp = 0.32 + wave * 0.66;
  rangeTierMats.prodGreenFill.opacity  = fillOp;
  rangeTierMats.prodGreenWire.opacity  = wireOp;
  rangeTierMats.prodYellowFill.opacity = fillOp;
  rangeTierMats.prodYellowWire.opacity = wireOp;
  rangeTierMats.prodRedFill.opacity    = Math.min(0.75, fillOp + 0.10);
  rangeTierMats.prodRedWire.opacity    = Math.min(1.0, wireOp + 0.08);
}

// ============================================================================
// 【プレイヤー向け3Dターゲット矢印（目的地＝青矢印 / 気球着陸地点＝緑矢印＋地面リング）】
// ============================================================================
const targetIndicatorGroup = new THREE.Group();
scene.add(targetIndicatorGroup);

function createDownArrowMesh(mainHex, rimHex) {
  const g = new THREE.Group();
  const mainMat = new THREE.MeshBasicMaterial({ color: mainHex, transparent: true, opacity: 0.94, depthWrite: false });
  const rimMat  = new THREE.MeshBasicMaterial({ color: rimHex, transparent: true, opacity: 0.96, depthWrite: false });

  const head = new THREE.Mesh(new THREE.ConeGeometry(0.088, 0.135, 4), mainMat);
  head.rotation.x = Math.PI;
  head.position.y = 0.068;

  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.125, 0.056), mainMat);
  shaft.position.y = 0.195;

  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.020, 0.068), rimMat);
  cap.position.y = 0.264;

  head.renderOrder = 30;
  shaft.renderOrder = 30;
  cap.renderOrder = 30;
  g.add(head, shaft, cap);
  return g;
}

const goalArrowGroup = createDownArrowMesh(0x38bdf8, 0xe0f2fe);
goalArrowGroup.visible = false;
targetIndicatorGroup.add(goalArrowGroup);

const landingIndicatorGroup = new THREE.Group();
landingIndicatorGroup.visible = false;
const landingArrowMesh = createDownArrowMesh(0x4ade80, 0xdcfce7);
landingArrowMesh.position.y = 0.08;

const landingRingOuterMat = new THREE.MeshBasicMaterial({
  color: 0x22c55e,
  side: THREE.DoubleSide,
  transparent: true,
  opacity: 0.92,
  depthWrite: false
});
const landingRingOuter = new THREE.Mesh(new THREE.RingGeometry(0.085, 0.132, 24), landingRingOuterMat);
landingRingOuter.rotation.x = -Math.PI / 2;
landingRingOuter.position.y = 0.016;
landingRingOuter.renderOrder = 29;

const landingRingInnerMat = new THREE.MeshBasicMaterial({
  color: 0xbbf7d0,
  side: THREE.DoubleSide,
  transparent: true,
  opacity: 0.72,
  depthWrite: false
});
const landingRingInner = new THREE.Mesh(new THREE.CircleGeometry(0.072, 20), landingRingInnerMat);
landingRingInner.rotation.x = -Math.PI / 2;
landingRingInner.position.y = 0.013;
landingRingInner.renderOrder = 28;

landingIndicatorGroup.add(landingArrowMesh, landingRingOuter, landingRingInner);
targetIndicatorGroup.add(landingIndicatorGroup);

function updateTargetIndicators(t) {
  const VW = window.VoxelWorld;
  const AE = window.ActionEngine;
  if (!humanLabelsVisible || !VW || !AE || typeof AE.getTargetIndicatorData !== 'function') {
    goalArrowGroup.visible = false;
    landingIndicatorGroup.visible = false;
    return;
  }

  const data = AE.getTargetIndicatorData();
  const bob = Math.sin(t * 3.8) * 0.032;

  if (data && data.goal) {
    const g = data.goal;
    const gx = VW.voxelToWorldX(g.x);
    const gy = VW.voxelToWorldY(g.y);
    const gz = VW.voxelToWorldZ(g.z);
    const baseLift = g.isTall ? 0.44 : 0.28;
    goalArrowGroup.position.set(gx, gy + baseLift + bob, gz);
    goalArrowGroup.rotation.y = t * 1.4;
    goalArrowGroup.visible = true;
  } else {
    goalArrowGroup.visible = false;
  }

  if (data && data.landing) {
    const ld = data.landing;
    const lx = VW.voxelToWorldX(ld.x);
    const ly = VW.voxelToWorldY(ld.y);
    const lz = VW.voxelToWorldZ(ld.z);
    landingIndicatorGroup.position.set(lx, ly, lz);
    landingArrowMesh.position.y = 0.08 + bob * 0.85;
    landingArrowMesh.rotation.y = -t * 1.6;
    const ringPulse = 1.0 + Math.sin(t * 4.2) * 0.12;
    landingRingOuter.scale.set(ringPulse, ringPulse, 1);
    landingRingOuterMat.opacity = 0.68 + 0.28 * (0.5 + 0.5 * Math.sin(t * 4.2));
    landingIndicatorGroup.visible = true;
  } else {
    landingIndicatorGroup.visible = false;
  }
}

const itemGroup = new THREE.Group();
scene.add(itemGroup);

// --- 3Dグループの安全な後片付け（入れ子・配列マテリアル対応／共有テクスチャは解放しない） ---
function clearGroupWithDispose(group) {
  if (!group || !Array.isArray(group.children) || group.children.length === 0) return;

  const geometries = new Set();
  const materials = new Set();
  const isSharedObj = (obj) => Boolean(obj && obj.userData && (obj.userData.shared || obj.userData.keepAlive));

  const collectFromNode = (node) => {
    if (!node || isSharedObj(node)) return;

    if (node.geometry && typeof node.geometry.dispose === 'function' && !isSharedObj(node.geometry)) {
      geometries.add(node.geometry);
    }

    if (node.material) {
      const matList = Array.isArray(node.material) ? node.material : [node.material];
      for (let i = 0; i < matList.length; i++) {
        const m = matList[i];
        if (m && typeof m.dispose === 'function' && !isSharedObj(m)) {
          materials.add(m);
        }
      }
    }

    if (Array.isArray(node.children) && node.children.length > 0) {
      for (let i = 0; i < node.children.length; i++) {
        collectFromNode(node.children[i]);
      }
    }
  };

  for (let i = 0; i < group.children.length; i++) {
    collectFromNode(group.children[i]);
  }

  while (group.children.length) {
    group.remove(group.children[0]);
  }

  geometries.forEach(geo => {
    try { geo.dispose(); } catch (e) {}
  });
  materials.forEach(mat => {
    // テクスチャ（mat.map 等）は気球・看板・室内ゴンドラ等で共有キャッシュしているため解放しない
    try { mat.dispose(); } catch (e) {}
  });
}

// Step 11-1：動く住人・生き物・敵対キャラ用の軽量3Dエンティティ枠（出現時1回生成・移動時は位置/向きのみ更新・新規ライトなし）
const entitiesGroup = new THREE.Group();
scene.add(entitiesGroup);
const entityMeshMap = new Map();

function parseEntityVisualHex(rawColor, fallbackHex) {
  const s = String(rawColor || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return parseInt(s.slice(1), 16);
  return fallbackHex;
}

function getEntityDesignKey(ent) {
  const d = (ent && ent.design && typeof ent.design === 'object') ? ent.design : {};
  return `${String(d.style || ent.faction || 'critter')}|${String(d.color || '')}|${String(d.accentColor || '')}|${Number(d.scale || 1).toFixed(2)}`;
}

function createEntityVisualMesh(ent) {
  const grp = new THREE.Group();
  const d = (ent && ent.design && typeof ent.design === 'object') ? ent.design : {};
  const style = String(d.style || (ent && ent.faction === 'friendly' ? 'resident' : (ent && ent.faction === 'hostile' ? 'hostile' : 'critter'))).toLowerCase();
  const mainHex = parseEntityVisualHex(d.color, style === 'resident' ? 0x38bdf8 : (style === 'hostile' ? 0x7c3aed : 0xf59e0b));
  const accentHex = parseEntityVisualHex(d.accentColor, style === 'resident' ? 0xfef08a : (style === 'hostile' ? 0xef4444 : 0xfde68a));
  const scale = Number.isFinite(Number(d.scale)) ? Math.max(0.55, Math.min(1.25, Number(d.scale))) : 0.9;

  const mainMat = new THREE.MeshLambertMaterial({ color: mainHex });
  const accentMat = new THREE.MeshLambertMaterial({ color: accentHex });
  const eyeMat = new THREE.MeshLambertMaterial({ color: style === 'hostile' ? 0xef4444 : 0x1e293b });

  if (style === 'resident') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.08), mainMat);
    body.position.y = 0.055;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.09, 0.095), accentMat);
    head.position.y = 0.15;
    const hatBrim = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.016, 0.135), mainMat);
    hatBrim.position.y = 0.20;
    const hatTop = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.04, 0.085), mainMat);
    hatTop.position.y = 0.225;
    const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.016, 0.01), eyeMat);
    eyeL.position.set(-0.022, 0.155, 0.048);
    const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.016, 0.01), eyeMat);
    eyeR.position.set(0.022, 0.155, 0.048);
    grp.add(body, head, hatBrim, hatTop, eyeL, eyeR);
  } else if (style === 'seabird') {
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.058, 8, 8), mainMat);
    body.scale.set(0.95, 0.85, 1.25);
    body.position.y = 0.065;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.038, 8, 8), mainMat);
    head.position.set(0, 0.12, 0.048);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.042, 5), accentMat);
    beak.rotation.x = Math.PI / 2;
    beak.position.set(0, 0.118, 0.095);
    const wingL = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.045, 0.085), mainMat);
    wingL.position.set(-0.058, 0.072, -0.005);
    const wingR = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.045, 0.085), mainMat);
    wingR.position.set(0.058, 0.072, -0.005);
    const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.01), eyeMat);
    eyeL.position.set(-0.024, 0.128, 0.068);
    const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.012, 0.01), eyeMat);
    eyeR.position.set(0.024, 0.128, 0.068);
    grp.add(body, head, beak, wingL, wingR, eyeL, eyeR);
  } else if (style === 'hostile') {
    // かげの生き物：黒紫シルエット＋赤い目＋影のツノ（既存プリミティブ流用・新規ライトなし）
    const cloak = new THREE.Mesh(new THREE.ConeGeometry(0.078, 0.16, 6), mainMat);
    cloak.position.y = 0.085;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.052, 8, 8), mainMat);
    head.position.y = 0.16;
    const hornL = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.045, 5), mainMat);
    hornL.position.set(-0.028, 0.21, 0);
    const hornR = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.045, 5), mainMat);
    hornR.position.set(0.028, 0.21, 0);
    const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.019, 0.015, 0.012), eyeMat);
    eyeL.position.set(-0.02, 0.165, 0.048);
    const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.019, 0.015, 0.012), eyeMat);
    eyeR.position.set(0.02, 0.165, 0.048);
    grp.add(cloak, head, hornL, hornR, eyeL, eyeR);
  } else {
    // critter（しまリス等：茶系丸ボディ＋大きめ尻尾＋耳）
    const torso = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), mainMat);
    torso.scale.set(0.95, 0.88, 1.18);
    torso.position.y = 0.05;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.066, 0.072), accentMat);
    head.position.set(0, 0.095, 0.042);
    const earL = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.024, 0.014), mainMat);
    earL.position.set(-0.024, 0.135, 0.036);
    const earR = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.024, 0.014), mainMat);
    earR.position.set(0.024, 0.135, 0.036);
    const tail = new THREE.Mesh(new THREE.SphereGeometry(0.048, 8, 8), mainMat);
    tail.scale.set(0.75, 1.35, 0.85);
    tail.position.set(0, 0.095, -0.075);
    const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 0.01), eyeMat);
    eyeL.position.set(-0.018, 0.10, 0.078);
    const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 0.01), eyeMat);
    eyeR.position.set(0.018, 0.10, 0.078);
    grp.add(torso, head, earL, earR, tail, eyeL, eyeR);
  }

  grp.scale.set(scale, scale, scale);
  grp.userData = { entityId: ent.id, entityCode: ent.code || '' };
  return grp;
}

function syncEntitiesVisual() {
  const VW = window.VoxelWorld;
  const list = (VW && typeof VW.getEntities === 'function') ? VW.getEntities() : [];
  const activeIds = new Set();

  for (let i = 0; i < list.length; i++) {
    const ent = list[i];
    if (!ent || !ent.id) continue;
    activeIds.add(ent.id);
    const designKey = getEntityDesignKey(ent);
    let entry = entityMeshMap.get(ent.id);
    if (entry && entry.designKey !== designKey) {
      clearGroupWithDispose(entry.group);
      entitiesGroup.remove(entry.group);
      entityMeshMap.delete(ent.id);
      entry = null;
    }
    if (!entry) {
      const grp = createEntityVisualMesh(ent);
      entitiesGroup.add(grp);
      entry = { group: grp, designKey };
      entityMeshMap.set(ent.id, entry);
    }
    const wx = (typeof VW.voxelToWorldX === 'function') ? VW.voxelToWorldX(ent.x) : 0;
    const wy = (typeof VW.voxelToWorldY === 'function') ? VW.voxelToWorldY(ent.y) : 0;
    const wz = (typeof VW.voxelToWorldZ === 'function') ? VW.voxelToWorldZ(ent.z) : 0;
    entry.group.position.set(wx, wy, wz);
    entry.group.rotation.y = Number.isFinite(Number(ent.rotY)) ? Number(ent.rotY) : 0;
    entry.group.userData.entityCode = ent.code || '';
  }

  // 退去・島初期化・タイムマシン復元で消えたエンティティのジオメトリ／マテリアルを確実に破棄
  const staleIds = [];
  entityMeshMap.forEach((entry, id) => {
    if (!activeIds.has(id)) staleIds.push(id);
  });
  for (let i = 0; i < staleIds.length; i++) {
    const id = staleIds[i];
    const entry = entityMeshMap.get(id);
    if (entry && entry.group) {
      clearGroupWithDispose(entry.group);
      entitiesGroup.remove(entry.group);
    }
    entityMeshMap.delete(id);
  }
  return entityMeshMap.size;
}
window.syncEntitiesVisual = syncEntitiesVisual;

function tagFacilityClickable(rootObj, facilityType, extraData = null) {
  rootObj.traverse(obj => {
    obj.userData = obj.userData || {};
    obj.userData.facilityClick = facilityType;
    if (extraData && typeof extraData === 'object') {
      Object.assign(obj.userData, extraData);
    }
  });
}

// --- 統一入口（ドア）デザイン部品（東西南北・天地6面どこにでも装着可能） ---
function attachUnifiedEntrance(parentGroup, faceKey, awningHex = 0xf59e0b) {
  const frameMat  = new THREE.MeshLambertMaterial({ color: 0x78350f });
  const doorMat   = new THREE.MeshLambertMaterial({ color: 0x29170b });
  const knobMat   = new THREE.MeshLambertMaterial({ color: 0xfacc15 });
  const awningMat = new THREE.MeshLambertMaterial({ color: awningHex });
  const matMeshMt = new THREE.MeshLambertMaterial({ color: 0xfde68a });

  if (faceKey === 'U' || faceKey === 'D') {
    const hatchGroup = new THREE.Group();
    const yPos = (faceKey === 'U') ? 0.202 : 0.002;
    const hFrame = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.012, 0.11), frameMat);
    hFrame.position.set(0, yPos, 0);
    const hDoor = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.015, 0.082), doorMat);
    hDoor.position.set(0, yPos, 0);
    const hKnob = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.020, 0.016), knobMat);
    hKnob.position.set(0.024, yPos + (faceKey === 'U' ? 0.004 : -0.004), 0);
    hatchGroup.add(hFrame, hDoor, hKnob);
    parentGroup.add(hatchGroup);
    return;
  }

  const sideGroup = new THREE.Group();
  const rotMap = { S: 0, E: Math.PI / 2, N: Math.PI, W: -Math.PI / 2 };
  sideGroup.rotation.y = rotMap[faceKey] ?? (Math.PI / 2);

  const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.098, 0.128, 0.014), frameMat);
  doorFrame.position.set(0, 0.064, 0.096);
  const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.074, 0.114, 0.016), doorMat);
  doorPanel.position.set(0, 0.058, 0.098);
  const doorKnob = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 0.018), knobMat);
  doorKnob.position.set(0.022, 0.060, 0.102);

  const awning = new THREE.Mesh(new THREE.BoxGeometry(0.124, 0.018, 0.044), awningMat);
  awning.position.set(0, 0.152, 0.112);
  awning.rotation.x = 0.24;

  const welcomeMat = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.006, 0.052), matMeshMt);
  welcomeMat.position.set(0, 0.003, 0.128);

  sideGroup.add(doorFrame, doorPanel, doorKnob, awning, welcomeMat);
  parentGroup.add(sideGroup);
}

// --- 設置型1×1×1湧き水（既存プール型を温存＋自然の湧き水スタイル対応） ---
const placedSpringsGroup = new THREE.Group();
scene.add(placedSpringsGroup);
let placedSpringRipples = [];

function buildPlacedSprings() {
  clearGroupWithDispose(placedSpringsGroup);
  placedSpringRipples = [];
  const VW = window.VoxelWorld;
  if (!VW || typeof VW.getPlacedSprings !== 'function') return;

  const springs = VW.getPlacedSprings();
  if (!springs.length) return;

  const rimMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0 });
  const waterMat = new THREE.MeshLambertMaterial({
    color: 0x38bdf8,
    emissive: 0x0284c7,
    emissiveIntensity: 0.28,
    transparent: true,
    opacity: 0.88
  });

  springs.forEach((sp, idx) => {
    const wx = VW.voxelToWorldX(sp.x);
    const wy = VW.voxelToWorldY(sp.y);
    const wz = VW.voxelToWorldZ(sp.z);

    const g = new THREE.Group();
    g.position.set(wx, wy, wz);

    if (sp.style === 'natural') {
      // 自然の湧き水：苔むした石縁と澄んだ水面
      const basinFloor = new THREE.Mesh(
        new THREE.CylinderGeometry(0.095, 0.102, 0.032, 12),
        new THREE.MeshLambertMaterial({ color: 0x475569 })
      );
      basinFloor.position.y = 0.016;
      g.add(basinFloor);

      const naturalWater = new THREE.Mesh(
        new THREE.CylinderGeometry(0.088, 0.084, 0.056, 14),
        new THREE.MeshLambertMaterial({
          color: 0x22d3ee,
          emissive: 0x0284c7,
          emissiveIntensity: 0.26,
          transparent: true,
          opacity: 0.86
        })
      );
      naturalWater.position.y = 0.044;
      g.add(naturalWater);

      const stoneColors = [0x64748b, 0x94a3b8, 0x57534e, 0x78716c];
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + 0.18;
        const r = 0.082 + (i % 2) * 0.008;
        const stone = new THREE.Mesh(
          new THREE.DodecahedronGeometry(0.026 + (i % 3) * 0.005, 0),
          new THREE.MeshLambertMaterial({ color: stoneColors[i % stoneColors.length] })
        );
        stone.scale.set(1.1, 0.78, 0.95);
        stone.position.set(Math.cos(ang) * r, 0.036 + (i % 2) * 0.008, Math.sin(ang) * r);
        stone.rotation.set(i * 0.5, i * 0.9, 0);
        g.add(stone);
      }
      // 湧き出し口の石と苔
      const sourceRock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.042, 0),
        new THREE.MeshLambertMaterial({ color: 0x64748b })
      );
      sourceRock.scale.set(1.15, 0.95, 0.9);
      sourceRock.position.set(-0.058, 0.064, -0.052);
      const mossCap = new THREE.Mesh(
        new THREE.SphereGeometry(0.028, 8, 6),
        new THREE.MeshLambertMaterial({ color: 0x4d7c0f })
      );
      mossCap.scale.set(1.2, 0.45, 1.0);
      mossCap.position.set(-0.058, 0.095, -0.052);
      g.add(sourceRock, mossCap);

      const ripple = new THREE.Mesh(
        new THREE.RingGeometry(0.024, 0.052, 16),
        new THREE.MeshBasicMaterial({ color: 0xe0f2fe, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
      );
      ripple.rotation.x = -Math.PI / 2;
      ripple.position.y = 0.078;
      g.add(ripple);

      placedSpringsGroup.add(g);
      placedSpringRipples.push({ mesh: ripple, phaseOffset: idx * 0.37 });
      return;
    }

    // 既存プール型湧き水（温存）
    const baseRim = new THREE.Mesh(new THREE.BoxGeometry(0.198, 0.16, 0.198), rimMat);
    baseRim.position.y = 0.08;
    const waterCube = new THREE.Mesh(new THREE.BoxGeometry(0.165, 0.195, 0.165), waterMat);
    waterCube.position.y = 0.10;
    const ripple = new THREE.Mesh(
      new THREE.RingGeometry(0.03, 0.06, 16),
      new THREE.MeshBasicMaterial({ color: 0xe0f2fe, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
    );
    ripple.rotation.x = -Math.PI / 2;
    ripple.position.y = 0.205;

    g.add(baseRim, waterCube, ripple);
    placedSpringsGroup.add(g);
    placedSpringRipples.push({ mesh: ripple, phaseOffset: idx * 0.37 });
  });
}

// --- 自然オブジェクト（りんごの木・ヤシの木・桜の木・杉の木・岩・温泉の源泉／共通データ拡張対応） ---
const natureObjectsGroup = new THREE.Group();
scene.add(natureObjectsGroup);
let hotSpringSteams = [];
let hotSpringElapsedTime = 0;

function updateHotSpringSteamVisual(sp, t) {
  if (!sp || !sp.mesh || !sp.mesh.material) return;
  const raw = t * sp.speed + sp.phaseOffset;
  const cyc = ((raw % 1.0) + 1.0) % 1.0;
  const swayAng = cyc * Math.PI * 2 + sp.phaseOffset * 6.28;
  sp.mesh.position.set(
    sp.baseX + Math.sin(swayAng) * sp.swayR,
    sp.baseY + cyc * sp.riseH,
    sp.baseZ + Math.cos(swayAng) * sp.swayR * 0.75
  );
  const s = sp.baseScale * (0.72 + cyc * 0.85);
  sp.mesh.scale.set(s, s * 0.92, s);
  const fadeIn = Math.min(1, cyc / 0.22);
  const fadeOut = Math.max(0, 1 - Math.max(0, (cyc - 0.55) / 0.45));
  sp.mesh.material.opacity = sp.maxOpacity * fadeIn * fadeOut;
}

// 再利用可能な1×1×1温泉の源泉ビジュアル生成ヘルパー（全ジオメトリ・マテリアルを内部完結生成）
function createHotSpringVisualMesh(opts = {}) {
  const visualGroup = new THREE.Group();
  const phaseSeed = Number.isFinite(Number(opts.phaseSeed)) ? Number(opts.phaseSeed) : 0;
  const elapsedSec = Number.isFinite(Number(opts.elapsedSec)) ? Number(opts.elapsedSec) : hotSpringElapsedTime;
  const steamCount = Math.max(3, Math.min(4, Math.floor(Number(opts.steamCount) || 4)));

  // 温かみのある石底・石縁（自然の湧き水の苔石と差別化）
  const basinFloor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.095, 0.102, 0.030, 12),
    new THREE.MeshLambertMaterial({ color: 0x57534e })
  );
  basinFloor.position.y = 0.015;
  visualGroup.add(basinFloor);

  // 温泉らしい乳白エメラルド系の湯色
  const hotWater = new THREE.Mesh(
    new THREE.CylinderGeometry(0.086, 0.082, 0.054, 14),
    new THREE.MeshLambertMaterial({
      color: 0x99f6e4,
      emissive: 0x2dd4bf,
      emissiveIntensity: 0.22,
      transparent: true,
      opacity: 0.88
    })
  );
  hotWater.position.y = 0.044;
  visualGroup.add(hotWater);

  // 石縁（8個の岩を1×1×1枠内へ配置）
  const rimColors = [0x78716c, 0x57534e, 0xa8a29e, 0x6b5b4f];
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + 0.22;
    const r = 0.080 + (i % 2) * 0.008;
    const rock = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.025 + (i % 3) * 0.005, 0),
      new THREE.MeshLambertMaterial({ color: rimColors[i % rimColors.length] })
    );
    rock.scale.set(1.12, 0.80, 0.96);
    rock.position.set(Math.cos(ang) * r, 0.036 + (i % 2) * 0.009, Math.sin(ang) * r);
    rock.rotation.set(i * 0.45, i * 0.85, 0.15);
    visualGroup.add(rock);
  }

  // 湯口岩と湯の花アクセント
  const ventRock = new THREE.Mesh(
    new THREE.DodecahedronGeometry(0.042, 0),
    new THREE.MeshLambertMaterial({ color: 0x6b5b4f })
  );
  ventRock.scale.set(1.12, 0.96, 0.92);
  ventRock.position.set(-0.054, 0.062, -0.050);
  const mineralCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.022, 8, 6),
    new THREE.MeshLambertMaterial({ color: 0xe7e5e4 })
  );
  mineralCap.scale.set(1.2, 0.45, 1.0);
  mineralCap.position.set(-0.050, 0.092, -0.046);
  visualGroup.add(ventRock, mineralCap);

  // 軽量な湯気（3〜4粒・各粒独立マテリアル・経過時間ベース位相）
  const steamOffsets = [
    { x: -0.024, z: -0.018, r: 0.019, riseH: 0.125, swayR: 0.010, speed: 0.34 },
    { x:  0.022, z:  0.014, r: 0.017, riseH: 0.115, swayR: 0.009, speed: 0.30 },
    { x: -0.008, z:  0.024, r: 0.020, riseH: 0.130, swayR: 0.011, speed: 0.36 },
    { x:  0.016, z: -0.022, r: 0.016, riseH: 0.110, swayR: 0.008, speed: 0.32 }
  ];
  const steamParticles = [];
  for (let p = 0; p < steamCount; p++) {
    const cfg = steamOffsets[p % steamOffsets.length];
    const puffMat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.40,
      depthWrite: false
    });
    const puff = new THREE.Mesh(new THREE.SphereGeometry(cfg.r, 7, 6), puffMat);
    const entry = {
      mesh: puff,
      baseX: cfg.x,
      baseY: 0.076,
      baseZ: cfg.z,
      riseH: cfg.riseH,
      swayR: cfg.swayR,
      speed: cfg.speed,
      phaseOffset: ((phaseSeed + p / steamCount) % 1.0 + 1.0) % 1.0,
      baseScale: 1.0,
      maxOpacity: 0.44
    };
    updateHotSpringSteamVisual(entry, elapsedSec);
    visualGroup.add(puff);
    steamParticles.push(entry);
    if (Array.isArray(opts.steamList)) {
      opts.steamList.push(entry);
    }
  }

  return { group: visualGroup, steamParticles };
}

function buildNatureObjects() {
  clearGroupWithDispose(natureObjectsGroup);
  hotSpringSteams = [];
  const VW = window.VoxelWorld;
  if (!VW || typeof VW.getNatureObjects !== 'function') return;
  if (window.ActionEngine && typeof window.ActionEngine.syncAllNatureObjects === 'function') {
    window.ActionEngine.syncAllNatureObjects();
  }

  const objs = VW.getNatureObjects();
  if (!objs.length) return;

  const cal = (typeof getCalendarInfo === 'function')
    ? getCalendarInfo(
        (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? GAME_DAY : 1,
        (typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? TIME_STEP : 0
      )
    : { month: 3, seasonKey: 'spring' };
  const curMonth = cal ? cal.month : 3;
  const curWeather = (typeof window.getWeatherKey === 'function') ? window.getWeatherKey() : 'sunny';
  const isRainWeather = (curWeather === 'rain');

  objs.forEach((obj, objIdx) => {
    if (!obj) return;
    const wx = VW.voxelToWorldX(obj.x);
    const wy = VW.voxelToWorldY(obj.y);
    const wz = VW.voxelToWorldZ(obj.z);

    const g = new THREE.Group();
    g.position.set(wx, wy, wz);

    const growthState = (window.ActionEngine && typeof window.ActionEngine.getPlantGrowthState === 'function')
      ? window.ActionEngine.getPlantGrowthState(obj)
      : null;
    const growthStage = growthState ? growthState.stage : 3;

    if (growthState && growthStage === 1) {
      // 段階1（種・芽）：小さな土盛り＋双葉の軽量表現
      const mound = new THREE.Mesh(
        new THREE.SphereGeometry(0.042, 8, 6),
        new THREE.MeshLambertMaterial({ color: 0x78350f })
      );
      mound.scale.set(1.2, 0.45, 1.2);
      mound.position.y = 0.012;
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.006, 0.008, 0.042, 6),
        new THREE.MeshLambertMaterial({ color: 0x4ade80 })
      );
      stem.position.y = 0.036;
      const leafMat = new THREE.MeshLambertMaterial({ color: 0x86efac });
      const leafL = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), leafMat);
      leafL.scale.set(1.3, 0.45, 0.85);
      leafL.position.set(-0.020, 0.058, 0);
      leafL.rotation.z = 0.35;
      const leafR = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), leafMat);
      leafR.scale.set(1.3, 0.45, 0.85);
      leafR.position.set(0.020, 0.058, 0);
      leafR.rotation.z = -0.35;
      g.add(mound, stem, leafL, leafR);
    } else if (obj.typeId === 'apple_tree') {
      // 1×1×1 りんごの木（getPlantGrowthState の段階2〜5＋実の個数に連動）
      const canopyScale = growthStage <= 2 ? 0.82 : (growthStage === 3 ? 0.94 : (growthStage >= 5 ? 1.04 : 1.0));
      const mainColor = growthStage <= 2 ? 0x4ade80 : 0x22c55e;
      const topColor = growthStage <= 2 ? 0x22c55e : 0x16a34a;
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.030, 0.11, 8),
        new THREE.MeshLambertMaterial({ color: 0x7c4a2d })
      );
      trunk.position.y = 0.055;
      const canopyMain = new THREE.Mesh(
        new THREE.SphereGeometry(0.076, 12, 10),
        new THREE.MeshLambertMaterial({ color: mainColor })
      );
      canopyMain.scale.set(1.06 * canopyScale, 0.92 * canopyScale, 1.06 * canopyScale);
      canopyMain.position.y = 0.142;
      const canopyTop = new THREE.Mesh(
        new THREE.SphereGeometry(0.054, 10, 8),
        new THREE.MeshLambertMaterial({ color: topColor })
      );
      canopyTop.scale.setScalar(canopyScale);
      canopyTop.position.set(0.015, 0.178, -0.01);
      g.add(trunk, canopyMain, canopyTop);

      const stock = Math.max(0, Math.min(10, Math.floor(Number(obj.stockCount) || 0)));
      if (stock > 0 && growthStage >= 4) {
        const appleColor = growthStage >= 5 ? 0xef4444 : 0xf97316;
        const appleMat = new THREE.MeshLambertMaterial({ color: appleColor, emissive: 0x991b1b, emissiveIntensity: 0.15 });
        const radius = stock === 1 ? 0.022 : 0.018;
        for (let i = 0; i < stock; i++) {
          const ang = (i / Math.max(1, stock)) * Math.PI * 2 + 0.4;
          const ringR = (i % 2 === 0) ? 0.068 : 0.054;
          const ay = (i % 3 === 0) ? 0.128 : ((i % 3 === 1) ? 0.154 : 0.172);
          const appleMesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 8, 8), appleMat);
          appleMesh.position.set(Math.cos(ang) * ringR, ay, Math.sin(ang) * ringR);
          g.add(appleMesh);
        }
      }
    } else if (obj.typeId === 'palm_tree') {
      // 2×1×1（高さ2）ヤシの木（getPlantGrowthState の段階2〜5＋実の個数に連動）
      const frondScale = growthStage <= 2 ? 0.85 : (growthStage === 3 ? 0.95 : 1.0);
      const frondColor = growthStage <= 2 ? 0x4ade80 : 0x16a34a;
      const segMatA = new THREE.MeshLambertMaterial({ color: 0x92400e });
      const segMatB = new THREE.MeshLambertMaterial({ color: 0xb45309 });
      for (let s = 0; s < 5; s++) {
        const seg = new THREE.Mesh(
          new THREE.CylinderGeometry(0.024 - s * 0.002, 0.028 - s * 0.002, 0.072, 8),
          (s % 2 === 0) ? segMatA : segMatB
        );
        const leanX = Math.sin((s / 4) * 1.0) * 0.022;
        seg.position.set(leanX, 0.036 + s * 0.068, 0);
        seg.rotation.z = -0.08 * (s / 4);
        g.add(seg);
      }
      const crownX = 0.020;
      const crownY = 0.365;
      const frondMat = new THREE.MeshLambertMaterial({ color: frondColor });
      for (let f = 0; f < 6; f++) {
        const ang = (f / 6) * Math.PI * 2;
        const frondGroup = new THREE.Group();
        frondGroup.position.set(crownX, crownY, 0);
        frondGroup.rotation.y = ang;
        frondGroup.scale.setScalar(frondScale);
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.010, 0.115), frondMat);
        blade.position.set(0, 0.008, 0.056);
        blade.rotation.x = 0.28;
        const tip = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.008, 0.058), frondMat);
        tip.position.set(0, -0.016, 0.125);
        tip.rotation.x = 0.72;
        frondGroup.add(blade, tip);
        g.add(frondGroup);
      }
      const stock = Math.max(0, Math.min(4, Math.floor(Number(obj.stockCount) || 0)));
      if (stock > 0 && growthStage >= 4) {
        const cocoMat = new THREE.MeshLambertMaterial({ color: 0x713f12 });
        for (let i = 0; i < stock; i++) {
          const ang = (i / Math.max(1, stock)) * Math.PI * 2 + 0.5;
          const coco = new THREE.Mesh(new THREE.SphereGeometry(0.021, 8, 8), cocoMat);
          coco.scale.set(0.95, 1.15, 0.95);
          coco.position.set(crownX + Math.cos(ang) * 0.028, crownY - 0.024, Math.sin(ang) * 0.028);
          g.add(coco);
        }
      }
    } else if (obj.typeId === 'sakura_tree') {
      // 1×1×1 桜の木（春3〜5月は満開ピンク、夏は緑、秋は紅葉、冬は枝のみ）
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.020, 0.030, 0.11, 8),
        new THREE.MeshLambertMaterial({ color: 0x5c3a2e })
      );
      trunk.position.y = 0.055;
      g.add(trunk);

      const isSpringBloom = (curMonth >= 3 && curMonth <= 5);
      const isWinterBare = (curMonth === 12 || curMonth <= 2);
      const isAutumn = (curMonth >= 9 && curMonth <= 11);

      if (isWinterBare) {
        const twigMat = new THREE.MeshLambertMaterial({ color: 0x5c3a2e });
        for (let b = 0; b < 4; b++) {
          const ang = (b / 4) * Math.PI * 2 + 0.3;
          const twig = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.010, 0.075, 6), twigMat);
          twig.position.set(Math.cos(ang) * 0.028, 0.135, Math.sin(ang) * 0.028);
          twig.rotation.z = Math.cos(ang) * -0.55;
          twig.rotation.x = Math.sin(ang) * 0.55;
          g.add(twig);
        }
      } else {
        const c1 = isSpringBloom ? 0xf9a8d4 : (isAutumn ? 0xf59e0b : 0x4ade80);
        const c2 = isSpringBloom ? 0xfbcfe8 : (isAutumn ? 0xfb923c : 0x22c55e);
        const c3 = isSpringBloom ? 0xfce7f3 : (isAutumn ? 0xfbbf24 : 0x86efac);
        const p1 = new THREE.Mesh(new THREE.SphereGeometry(0.072, 12, 10), new THREE.MeshLambertMaterial({ color: c1 }));
        p1.scale.set(1.12, 0.82, 1.12);
        p1.position.y = 0.140;
        const p2 = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 8), new THREE.MeshLambertMaterial({ color: c2 }));
        p2.position.set(0.032, 0.162, 0.018);
        const p3 = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), new THREE.MeshLambertMaterial({ color: c3 }));
        p3.position.set(-0.030, 0.168, -0.020);
        g.add(p1, p2, p3);

        if (isSpringBloom) {
          const petalMat = new THREE.MeshBasicMaterial({ color: 0xfbcfe8 });
          for (let pt = 0; pt < 5; pt++) {
            const ang = (pt / 5) * Math.PI * 2;
            const petal = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.004, 0.014), petalMat);
            petal.position.set(Math.cos(ang) * 0.072, 0.004, Math.sin(ang) * 0.072);
            g.add(petal);
          }
        }
      }
    } else if (obj.typeId === 'cedar_tree') {
      // 2×1×1（高さ2）杉の木
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.032, 0.14, 8),
        new THREE.MeshLambertMaterial({ color: 0x6b3e26 })
      );
      trunk.position.y = 0.07;
      const tier1 = new THREE.Mesh(
        new THREE.ConeGeometry(0.088, 0.15, 8),
        new THREE.MeshLambertMaterial({ color: 0x166534 })
      );
      tier1.position.y = 0.17;
      const tier2 = new THREE.Mesh(
        new THREE.ConeGeometry(0.072, 0.14, 8),
        new THREE.MeshLambertMaterial({ color: 0x15803d })
      );
      tier2.position.y = 0.255;
      const tier3 = new THREE.Mesh(
        new THREE.ConeGeometry(0.052, 0.12, 8),
        new THREE.MeshLambertMaterial({ color: 0x16a34a })
      );
      tier3.position.y = 0.335;
      g.add(trunk, tier1, tier2, tier3);
    } else if (obj.typeId === 'rock') {
      // 1×1×1 岩
      const mainRock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.078, 0),
        new THREE.MeshLambertMaterial({ color: 0x64748b })
      );
      mainRock.scale.set(1.12, 0.88, 1.04);
      mainRock.position.set(0, 0.068, 0);
      mainRock.rotation.set(0.3, 0.5, 0.2);

      const subRock = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.048, 0),
        new THREE.MeshLambertMaterial({ color: 0x94a3b8 })
      );
      subRock.scale.set(1.0, 0.82, 1.1);
      subRock.position.set(0.045, 0.042, 0.032);
      subRock.rotation.set(0.8, 0.2, 0.4);

      const moss = new THREE.Mesh(
        new THREE.SphereGeometry(0.032, 8, 6),
        new THREE.MeshLambertMaterial({ color: 0x4d7c0f })
      );
      moss.scale.set(1.2, 0.4, 1.0);
      moss.position.set(-0.025, 0.125, -0.015);
      g.add(mainRock, subRock, moss);
    } else if (obj.typeId === 'hot_spring') {
      // 1×1×1 温泉の源泉（再利用ヘルパー・石縁＋湯色＋軽量湯気4粒）
      const hotSpringVisual = createHotSpringVisualMesh({
        phaseSeed: objIdx * 0.29,
        elapsedSec: hotSpringElapsedTime,
        steamCount: 4,
        steamList: hotSpringSteams
      });
      g.add(hotSpringVisual.group);
    } else if (obj.typeId === 'floating_rock') {
      // 1×1×1 浮かぶ岩（4メッシュ：本体・下のとがり・小さな欠片2つ。共有せず毎回新規生成して破棄漏れゼロ）
      const frMain = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.074, 0),
        new THREE.MeshLambertMaterial({ color: 0x78716c })
      );
      frMain.scale.set(1.1, 0.85, 1.05);
      frMain.position.set(0, 0.090, 0);
      frMain.rotation.set(0.25, 0.6, 0.15);
      const frSpike = new THREE.Mesh(
        new THREE.ConeGeometry(0.040, 0.075, 6),
        new THREE.MeshLambertMaterial({ color: 0x57534e })
      );
      frSpike.rotation.x = Math.PI;
      frSpike.position.set(0.004, 0.030, 0);
      const frChipA = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.020, 0),
        new THREE.MeshLambertMaterial({ color: 0xa8a29e })
      );
      frChipA.position.set(0.085, 0.040, 0.030);
      const frChipB = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.014, 0),
        new THREE.MeshLambertMaterial({ color: 0x8b8580 })
      );
      frChipB.position.set(-0.075, 0.018, -0.040);
      g.add(frMain, frSpike, frChipA, frChipB);
    } else if (obj.typeId === 'wildflower_patch') {
      // 1×1×1 野花のしげみ（冬12〜2月は花なし・春〜秋は花3輪、雨はしっとり濃い色味）
      const isWinter = (curMonth === 12 || curMonth <= 2);
      const bushColorA = isWinter ? 0x4d7c0f : (isRainWeather ? 0x15803d : 0x22c55e);
      const bushColorB = isWinter ? 0x65a30d : (isRainWeather ? 0x166534 : 0x4ade80);
      const bushA = new THREE.Mesh(
        new THREE.SphereGeometry(0.068, 10, 8),
        new THREE.MeshLambertMaterial({ color: bushColorA })
      );
      bushA.scale.set(1.18, 0.56, 1.12);
      bushA.position.set(-0.012, 0.036, 0.008);
      const bushB = new THREE.Mesh(
        new THREE.SphereGeometry(0.052, 10, 8),
        new THREE.MeshLambertMaterial({ color: bushColorB })
      );
      bushB.scale.set(1.10, 0.62, 1.05);
      bushB.position.set(0.032, 0.032, -0.022);
      g.add(bushA, bushB);

      if (!isWinter) {
        const flowerColors = isRainWeather
          ? [0xeab308, 0xe2e8f0, 0xf472b6]
          : [0xfacc15, 0xfef9c3, 0xf9a8d4];
        const flowerOffsets = [
          [-0.034, 0.068, 0.022],
          [0.036, 0.062, -0.018],
          [0.004, 0.074, -0.028]
        ];
        for (let f = 0; f < 3; f++) {
          const fl = new THREE.Mesh(
            new THREE.SphereGeometry(0.016, 8, 6),
            new THREE.MeshLambertMaterial({ color: flowerColors[f] })
          );
          fl.position.set(flowerOffsets[f][0], flowerOffsets[f][1], flowerOffsets[f][2]);
          g.add(fl);
        }
      }
    } else if (obj.typeId === 'tide_pool') {
      // 1×1×1 潮だまり（低い石縁＋薄い水面ディスク＋小石、雨は濃い濡れ色）
      const rimColor = isRainWeather ? 0x475569 : 0x94a3b8;
      const waterColor = isRainWeather ? 0x0284c7 : 0x38bdf8;
      const waterMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.072, 0.072, 0.014, 12),
        new THREE.MeshLambertMaterial({ color: waterColor })
      );
      waterMesh.position.y = 0.008;
      const rimA = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.040, 0),
        new THREE.MeshLambertMaterial({ color: rimColor })
      );
      rimA.scale.set(1.2, 0.55, 0.9);
      rimA.position.set(-0.056, 0.018, -0.036);
      const rimB = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.036, 0),
        new THREE.MeshLambertMaterial({ color: rimColor })
      );
      rimB.scale.set(1.1, 0.50, 1.0);
      rimB.position.set(0.054, 0.016, 0.038);
      const shell = new THREE.Mesh(
        new THREE.SphereGeometry(0.014, 8, 6),
        new THREE.MeshLambertMaterial({ color: 0xfde68a })
      );
      shell.scale.set(1.2, 0.65, 1.0);
      shell.position.set(0.022, 0.016, -0.020);
      g.add(waterMesh, rimA, rimB, shell);
    } else if (obj.typeId === 'hilltop_stump') {
      // 1×1×1 見晴らしの切り株（幹＋年輪の上面＋苔、雨はしっとり濃い木肌）
      const barkColor = isRainWeather ? 0x5c341d : 0x7c4a2d;
      const ringColor = isRainWeather ? 0xb8895a : 0xd4a373;
      const mossColor = isRainWeather ? 0x15803d : 0x4d7c0f;
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.058, 0.072, 0.088, 10),
        new THREE.MeshLambertMaterial({ color: barkColor })
      );
      trunk.position.y = 0.044;
      const topRing = new THREE.Mesh(
        new THREE.CylinderGeometry(0.052, 0.054, 0.010, 10),
        new THREE.MeshLambertMaterial({ color: ringColor })
      );
      topRing.position.y = 0.090;
      const moss = new THREE.Mesh(
        new THREE.SphereGeometry(0.026, 8, 6),
        new THREE.MeshLambertMaterial({ color: mossColor })
      );
      moss.scale.set(1.15, 0.50, 1.0);
      moss.position.set(-0.042, 0.076, 0.026);
      g.add(trunk, topRing, moss);
    } else {
      // 将来の追加自然オブジェクト用フォールバック
      const fallbackH = obj.h || 1;
      const fallbackMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.16 * fallbackH, 0.16),
        new THREE.MeshLambertMaterial({ color: 0x22c55e })
      );
      fallbackMesh.position.y = 0.08 * fallbackH;
      g.add(fallbackMesh);
    }

    if (obj.typeId === 'apple_tree' || obj.typeId === 'palm_tree' || obj.typeId === 'sakura_tree' || obj.typeId === 'cedar_tree' || obj.typeId === 'wildflower_patch') {
      g.userData.windSway = true;
      g.userData.windPhase = objIdx * 1.17;
    }
    natureObjectsGroup.add(g);
  });
}

// --- 2-C AI建築物（10グループ目・1×1×1・clearGroupWithDispose で安全解放） ---
const aiStructuresGroup = new THREE.Group();
scene.add(aiStructuresGroup);

function resolveStructureDisplayColor(colorInput, isDarkened = false) {
  let num = 0x8b5a2b;
  if (typeof colorInput === 'number' && Number.isFinite(colorInput)) {
    num = (colorInput >>> 0) & 0xffffff;
  } else if (typeof colorInput === 'string') {
    const cleaned = colorInput.trim().replace(/^#/, '');
    if (/^[0-9a-f]{6}$/i.test(cleaned)) {
      num = parseInt(cleaned, 16);
    }
  }
  if (!isDarkened) {
    return '#' + num.toString(16).padStart(6, '0');
  }
  const r = (num >> 16) & 0xff;
  const g = (num >> 8) & 0xff;
  const b = num & 0xff;
  const luma = Math.round(r * 0.299 + g * 0.587 + b * 0.114);
  const darken = (ch) => Math.max(12, Math.min(255, Math.round((ch * 0.55 + luma * 0.45) * 0.38)));
  const dr = darken(r);
  const dg = darken(g);
  const db = darken(b);
  return '#' + ((dr << 16) | (dg << 8) | db).toString(16).padStart(6, '0');
}
window.resolveStructureDisplayColor = resolveStructureDisplayColor;

function buildAiStructures() {
  clearGroupWithDispose(aiStructuresGroup);
  const VW = window.VoxelWorld;
  const AE = window.ActionEngine;
  if (!VW || typeof VW.getStructures !== 'function') return;
  const list = VW.getStructures();
  if (!Array.isArray(list) || list.length === 0) return;

  const MAT_COLORS = {
    branch: '#8b5a2b',
    wood: '#a16207',
    driftwood: '#b45309',
    fiber: '#e7e5e4',
    grass: '#4ade80',
    large_leaf: '#16a34a',
    stone: '#94a3b8',
    gem: '#e879f9',
    soil: '#92400e',
    clay: '#a8a29e',
    flower: '#f472b6',
    oil: '#f59e0b',
    seed: '#854d0e'
  };

  function addStakeRopeFrame(group) {
    const stakeMat = new THREE.MeshLambertMaterial({ color: 0x78350f });
    const ropeYellowMat = new THREE.MeshLambertMaterial({ color: 0xfacc15 });
    const ropeWhiteMat = new THREE.MeshLambertMaterial({ color: 0xf8fafc });
    const flagMat = new THREE.MeshLambertMaterial({ color: 0xf59e0b });
    const corners = [
      [-0.082, -0.082],
      [0.082, -0.082],
      [-0.082, 0.082],
      [0.082, 0.082]
    ];
    corners.forEach(([cx, cz]) => {
      const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.010, 0.064, 6), stakeMat);
      stake.position.set(cx, 0.032, cz);
      group.add(stake);
    });
    const rFront = new THREE.Mesh(new THREE.BoxGeometry(0.168, 0.008, 0.008), ropeYellowMat);
    rFront.position.set(0, 0.048, 0.082);
    const rBack = new THREE.Mesh(new THREE.BoxGeometry(0.168, 0.008, 0.008), ropeWhiteMat);
    rBack.position.set(0, 0.048, -0.082);
    const rLeft = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.008, 0.168), ropeWhiteMat);
    rLeft.position.set(-0.082, 0.048, 0);
    const rRight = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.008, 0.168), ropeYellowMat);
    rRight.position.set(0.082, 0.048, 0);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.006, 0.105, 6), stakeMat);
    pole.position.set(0.082, 0.0525, 0.082);
    const flag = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.026, 0.006), flagMat);
    flag.position.set(0.060, 0.092, 0.082);
    group.add(rFront, rBack, rLeft, rRight, pole, flag);
  }

  list.forEach(st => {
    if (!st) return;
    const wx = VW.voxelToWorldX(st.x);
    const wy = VW.voxelToWorldY(st.y);
    const wz = VW.voxelToWorldZ(st.z);
    const style = (st.design && st.design.style) || st.structureType || 'marker';
    const plannedType = st.plannedType || style;
    const buildState = st.buildState === 'building' ? 'building' : 'built';
    const invested = Array.isArray(st.investedMaterials) && st.investedMaterials.length > 0
      ? st.investedMaterials
      : (Array.isArray(st.materials) ? st.materials : []);
    const lv = Math.max(1, Math.min(5, Math.floor(Number(st.durabilityTier) || 1)));
    const isDarkened = (AE && typeof AE.getStructureConditionState === 'function')
      ? Boolean(AE.getStructureConditionState(st).isDarkened)
      : (buildState !== 'building' && Number.isFinite(Number(st.durability)) && Number(st.durability) <= 0);

    const rawColor = (st.design && st.design.color) || '#8b5a2b';
    const mainColor = /^#[0-9a-f]{6}$/i.test(rawColor) ? rawColor : '#8b5a2b';
    const matColor1 = (invested[0] && MAT_COLORS[invested[0]]) ? MAT_COLORS[invested[0]] : mainColor;
    const matColor2 = (invested[1] && MAT_COLORS[invested[1]]) ? MAT_COLORS[invested[1]] : mainColor;
    const hasStone = invested.includes('stone');
    const hasClay = invested.includes('clay');
    const hasLeaf = invested.includes('large_leaf') || invested.includes('grass');
    const baseStoneColor = hasStone ? '#94a3b8' : (hasClay ? '#a8a29e' : '#64748b');
    const roofColor = invested.includes('large_leaf')
      ? '#16a34a'
      : (invested.includes('grass') ? '#4ade80' : '#78350f');

    const g = new THREE.Group();
    g.position.set(wx, wy, wz);
    const tint = (c) => resolveStructureDisplayColor(c, isDarkened);
    const mainMat = new THREE.MeshLambertMaterial({ color: tint(mainColor) });
    const primaryMat = new THREE.MeshLambertMaterial({ color: tint(matColor1) });
    const secondaryMat = new THREE.MeshLambertMaterial({ color: tint(matColor2) });
    const frameMat = new THREE.MeshLambertMaterial({ color: tint(0x78350f) });
    const stoneMat = new THREE.MeshLambertMaterial({ color: tint(baseStoneColor) });
    const roofMat = new THREE.MeshLambertMaterial({ color: tint(roofColor) });

    // --- 未完成（建設中）：杭とロープ枠＋旗＋素材カラーの段階組み上げ ---
    if (buildState === 'building') {
      addStakeRopeFrame(g);
      if (invested.length <= 1) {
        // 段階0（累計1個・仮置き）：中央に最初の素材カラーの資材塊
        const pile1 = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.028, 0.056), primaryMat);
        pile1.position.set(-0.012, 0.014, 0.008);
        const pile2 = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.022, 0.044), primaryMat);
        pile2.position.set(0.026, 0.011, -0.016);
        g.add(pile1, pile2);
      } else {
        // 段階1（累計2個・建築中）：ロープ枠の中に実体カラーの土台と柱が立つ
        const baseH = plannedType === 'step' ? 0.045 : 0.024;
        const baseMesh = new THREE.Mesh(new THREE.BoxGeometry(0.140, baseH, 0.140), primaryMat);
        baseMesh.position.y = baseH / 2;
        g.add(baseMesh);
        if (plannedType === 'marker') {
          const corePost = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.115, 8), secondaryMat);
          corePost.position.y = baseH + 0.0575;
          g.add(corePost);
        } else {
          const postH = plannedType === 'bed' ? 0.065 : (plannedType === 'step' ? 0.095 : 0.110);
          const postW = plannedType === 'step' ? 0.026 : 0.018;
          [[-0.054, -0.054], [0.054, -0.054], [-0.054, 0.054], [0.054, 0.054]].forEach(([px, pz]) => {
            const p = new THREE.Mesh(new THREE.BoxGeometry(postW, postH, postW), secondaryMat);
            p.position.set(px, baseH + postH / 2, pz);
            g.add(p);
          });
        }
      }
      aiStructuresGroup.add(g);
      return;
    }

    // --- 完成済み（Lv1〜Lv5）：ロープが外れ、強化段階に応じてパーツが増える ---
    if (style === 'bed') {
      const baseY = lv >= 4 ? 0.022 : 0;
      if (lv >= 4) {
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.190, 0.022, 0.175), stoneMat);
        plinth.position.y = 0.011;
        g.add(plinth);
      }
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.036, 0.155), frameMat);
      base.position.y = baseY + 0.018;
      const matMesh = new THREE.Mesh(new THREE.BoxGeometry(0.155, lv >= 2 ? 0.042 : 0.030, 0.135), mainMat);
      matMesh.position.y = baseY + (lv >= 2 ? 0.055 : 0.049);
      const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.028, 0.038), new THREE.MeshLambertMaterial({ color: tint(0xf8fafc) }));
      pillow.position.set(0, baseY + 0.082, -0.042);
      g.add(base, matMesh, pillow);
      if (lv >= 2) {
        const headBoard = new THREE.Mesh(new THREE.BoxGeometry(0.175, 0.055, 0.018), secondaryMat);
        headBoard.position.set(0, baseY + 0.062, -0.072);
        g.add(headBoard);
      }
      if (lv >= 3) {
        [[-0.078, -0.068], [0.078, -0.068], [-0.078, 0.068], [0.078, 0.068]].forEach(([px, pz]) => {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.016, lv >= 5 ? 0.125 : 0.085, 0.016), frameMat);
          post.position.set(px, baseY + (lv >= 5 ? 0.0625 : 0.0425), pz);
          g.add(post);
        });
      }
      if (lv >= 5) {
        const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.176, 0.016, 0.156), hasLeaf ? roofMat : secondaryMat);
        canopy.position.y = baseY + 0.130;
        g.add(canopy);
      }
    } else if (style === 'shelter') {
      const baseY = lv >= 4 ? 0.022 : 0;
      if (lv >= 4) {
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.194, 0.022, 0.194), stoneMat);
        plinth.position.y = 0.011;
        g.add(plinth);
      }
      const floor = new THREE.Mesh(new THREE.BoxGeometry(0.180, 0.024, 0.180), frameMat);
      floor.position.y = baseY + 0.012;
      const wallH = lv >= 3 ? 0.138 : 0.118;
      const wallBack = new THREE.Mesh(new THREE.BoxGeometry(0.180, wallH, 0.024), mainMat);
      wallBack.position.set(0, baseY + 0.024 + wallH / 2, -0.078);
      const wallL = new THREE.Mesh(new THREE.BoxGeometry(0.024, wallH, 0.160), lv >= 2 ? secondaryMat : mainMat);
      wallL.position.set(-0.078, baseY + 0.024 + wallH / 2, 0);
      const wallR = new THREE.Mesh(new THREE.BoxGeometry(0.024, wallH, 0.160), lv >= 2 ? secondaryMat : mainMat);
      wallR.position.set(0.078, baseY + 0.024 + wallH / 2, 0);
      g.add(floor, wallBack, wallL, wallR);
      if (lv >= 3) {
        const leanRoof = new THREE.Mesh(new THREE.BoxGeometry(0.194, 0.020, 0.190), roofMat);
        leanRoof.position.set(0, baseY + 0.024 + wallH + 0.008, -0.004);
        leanRoof.rotation.x = 0.08;
        g.add(leanRoof);
      }
      if (lv >= 5) {
        [[-0.082, -0.082], [0.082, -0.082], [-0.082, 0.076], [0.082, 0.076]].forEach(([px, pz]) => {
          const beam = new THREE.Mesh(new THREE.BoxGeometry(0.020, wallH + 0.024, 0.020), frameMat);
          beam.position.set(px, baseY + (wallH + 0.024) / 2, pz);
          g.add(beam);
        });
      }
    } else if (style === 'hut') {
      const baseY = lv >= 4 ? 0.024 : 0;
      if (lv >= 4) {
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.194, 0.024, 0.194), stoneMat);
        plinth.position.y = 0.012;
        g.add(plinth);
      }
      const bodyH = lv >= 4 ? 0.112 : 0.120;
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.168, bodyH, 0.168), mainMat);
      body.position.y = baseY + bodyH / 2;
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.072, 0.010), frameMat);
      door.position.set(0, baseY + 0.036, 0.084);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(0.148, 0.082, 4), roofMat);
      roof.rotation.y = Math.PI / 4;
      roof.position.y = baseY + bodyH + 0.041;
      g.add(body, door, roof);
      if (lv >= 3) {
        [[-0.080, -0.080], [0.080, -0.080], [-0.080, 0.080], [0.080, 0.080]].forEach(([px, pz]) => {
          const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.020, bodyH, 0.020), secondaryMat);
          pillar.position.set(px, baseY + bodyH / 2, pz);
          g.add(pillar);
        });
      }
      if (lv >= 5) {
        const topRoof = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.042, 4), frameMat);
        topRoof.rotation.y = Math.PI / 4;
        topRoof.position.y = baseY + bodyH + 0.082;
        g.add(topRoof);
      }
    } else if (style === 'step') {
      if (lv >= 4) {
        const lower = new THREE.Mesh(new THREE.BoxGeometry(0.196, 0.068, 0.196), stoneMat);
        lower.position.y = 0.034;
        const upper = new THREE.Mesh(new THREE.BoxGeometry(0.192, 0.108, 0.192), mainMat);
        upper.position.y = 0.068 + 0.054;
        g.add(lower, upper);
      } else {
        const block = new THREE.Mesh(new THREE.BoxGeometry(lv >= 2 ? 0.194 : 0.180, 0.176, lv >= 2 ? 0.194 : 0.180), mainMat);
        block.position.y = 0.088;
        g.add(block);
      }
      const topTrim = new THREE.Mesh(new THREE.BoxGeometry(0.200, lv >= 3 ? 0.028 : 0.020, 0.200), lv >= 3 ? secondaryMat : frameMat);
      topTrim.position.y = 0.186;
      g.add(topTrim);
      if (lv >= 2) {
        const band = new THREE.Mesh(new THREE.BoxGeometry(0.198, 0.020, 0.198), frameMat);
        band.position.y = 0.095;
        g.add(band);
      }
      if (lv >= 5) {
        [[-0.088, -0.088], [0.088, -0.088], [-0.088, 0.088], [0.088, 0.088]].forEach(([px, pz]) => {
          const corner = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.180, 0.024), frameMat);
          corner.position.set(px, 0.090, pz);
          g.add(corner);
        });
      }
    } else {
      if (lv >= 2) {
        const ped = new THREE.Mesh(new THREE.BoxGeometry(0.120, lv >= 4 ? 0.040 : 0.024, 0.120), lv >= 4 ? stoneMat : secondaryMat);
        ped.position.y = lv >= 4 ? 0.020 : 0.012;
        g.add(ped);
      }
      const post = new THREE.Mesh(new THREE.CylinderGeometry(lv >= 3 ? 0.024 : 0.018, lv >= 3 ? 0.030 : 0.024, 0.140, 8), frameMat);
      post.position.y = 0.070;
      const topMark = new THREE.Mesh(new THREE.BoxGeometry(lv >= 3 ? 0.105 : 0.085, 0.058, lv >= 3 ? 0.105 : 0.085), mainMat);
      topMark.position.y = 0.148;
      g.add(post, topMark);
      if (lv >= 5) {
        const crown = new THREE.Mesh(new THREE.ConeGeometry(0.068, 0.044, 4), secondaryMat);
        crown.rotation.y = Math.PI / 4;
        crown.position.y = 0.196;
        g.add(crown);
      }
    }

    aiStructuresGroup.add(g);
  });
}

// --- 施設：交換所（1×1×1統一・底落ち時は非表示） ---
const exchangeSpotGroup = new THREE.Group();
scene.add(exchangeSpotGroup);

function buildExchangeSpot() {
  clearGroupWithDispose(exchangeSpotGroup);
  const VW = window.VoxelWorld;
  if (!VW || (typeof VW.isLegacyFacilitiesEnabled === 'function' && !VW.isLegacyFacilitiesEnabled())) return;
  if (!VW.EXCHANGE_SPOT || VW.EXCHANGE_SPOT.fallenOut) return;
  const ex = VW.EXCHANGE_SPOT;
  const wx = VW.voxelToWorldX(ex.x);
  const wy = VW.voxelToWorldY(Number.isFinite(ex.y) ? ex.y : (ex.baseY || 0));
  const wz = VW.voxelToWorldZ(ex.z);

  const g = new THREE.Group();
  g.position.set(wx, wy, wz);

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.194, 0.168, 0.194), new THREE.MeshLambertMaterial({ color: 0xd97706 }));
  body.position.y = 0.084;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(0.206, 0.032, 0.206), new THREE.MeshLambertMaterial({ color: 0xfef3c7 }));
  roof.position.y = 0.184;
  g.add(body, roof);

  const faces = Array.isArray(ex.entrances) && ex.entrances.length ? ex.entrances : ['E'];
  faces.forEach(faceKey => attachUnifiedEntrance(g, faceKey, 0xf59e0b));

  const hitBox = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.26, 0.28),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
  );
  hitBox.position.y = 0.13;
  g.add(hitBox);

  tagFacilityClickable(g, 'exchange');
  exchangeSpotGroup.add(g);
}

// --- 施設：保管庫（1×1×1統一・底落ち時は非表示） ---
const storageSpotGroup = new THREE.Group();
scene.add(storageSpotGroup);

function buildStorageSpot() {
  clearGroupWithDispose(storageSpotGroup);
  const VW = window.VoxelWorld;
  if (!VW || (typeof VW.isLegacyFacilitiesEnabled === 'function' && !VW.isLegacyFacilitiesEnabled())) return;
  if (!VW.STORAGE_SPOT || VW.STORAGE_SPOT.fallenOut) return;
  const st = VW.STORAGE_SPOT;
  const wx = VW.voxelToWorldX(st.x);
  const wy = VW.voxelToWorldY(Number.isFinite(st.y) ? st.y : (st.baseY || 0));
  const wz = VW.voxelToWorldZ(st.z);

  const g = new THREE.Group();
  g.position.set(wx, wy, wz);

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.194, 0.168, 0.194), new THREE.MeshLambertMaterial({ color: 0x475569 }));
  body.position.y = 0.084;
  const band = new THREE.Mesh(new THREE.BoxGeometry(0.200, 0.026, 0.200), new THREE.MeshLambertMaterial({ color: 0x94a3b8 }));
  band.position.y = 0.086;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(0.206, 0.032, 0.206), new THREE.MeshLambertMaterial({ color: 0xe2e8f0 }));
  roof.position.y = 0.184;
  g.add(body, band, roof);

  const faces = Array.isArray(st.entrances) && st.entrances.length ? st.entrances : ['E'];
  faces.forEach(faceKey => attachUnifiedEntrance(g, faceKey, 0x64748b));

  const hitBox = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.26, 0.28),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
  );
  hitBox.position.y = 0.13;
  g.add(hitBox);

  tagFacilityClickable(g, 'storage');
  storageSpotGroup.add(g);
}

// --- 家：自分の家（🏠 1×1×1統一・赤い屋根＋小さな窓） ---
const homeSpotGroup = new THREE.Group();
scene.add(homeSpotGroup);

function buildHomeSpot() {
  clearGroupWithDispose(homeSpotGroup);
  const VW = window.VoxelWorld;
  if (!VW || (typeof VW.isLegacyFacilitiesEnabled === 'function' && !VW.isLegacyFacilitiesEnabled())) return;
  if (!VW.HOME_SPOT || VW.HOME_SPOT.fallenOut) return;
  const hm = VW.HOME_SPOT;
  const wx = VW.voxelToWorldX(hm.x);
  const wy = VW.voxelToWorldY(Number.isFinite(hm.y) ? hm.y : (hm.baseY || 0));
  const wz = VW.voxelToWorldZ(hm.z);

  const g = new THREE.Group();
  g.position.set(wx, wy, wz);

  const wallMat   = new THREE.MeshLambertMaterial({ color: 0xfef3c7 });
  const baseMat   = new THREE.MeshLambertMaterial({ color: 0xb45309 });
  const roofMat   = new THREE.MeshLambertMaterial({ color: 0xdc2626 });
  const roofTopMt = new THREE.MeshLambertMaterial({ color: 0xb91c1c });
  const winMat    = new THREE.MeshLambertMaterial({ color: 0x7dd3fc, emissive: 0x0284c7, emissiveIntensity: 0.25 });

  const baseTrim = new THREE.Mesh(new THREE.BoxGeometry(0.198, 0.022, 0.198), baseMat);
  baseTrim.position.y = 0.011;
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.190, 0.136, 0.190), wallMat);
  body.position.y = 0.090;
  const roofLower = new THREE.Mesh(new THREE.BoxGeometry(0.214, 0.028, 0.214), roofMat);
  roofLower.position.y = 0.172;
  const roofUpper = new THREE.Mesh(new THREE.BoxGeometry(0.156, 0.024, 0.156), roofTopMt);
  roofUpper.position.y = 0.196;

  const winS = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.048, 0.008), winMat);
  winS.position.set(0, 0.098, 0.096);
  const winN = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.048, 0.008), winMat);
  winN.position.set(0, 0.098, -0.096);

  g.add(baseTrim, body, roofLower, roofUpper, winS, winN);

  const faces = Array.isArray(hm.entrances) && hm.entrances.length ? hm.entrances : ['E'];
  faces.forEach(faceKey => attachUnifiedEntrance(g, faceKey, 0xef4444));

  const hitBox = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.26, 0.28),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
  );
  hitBox.position.y = 0.13;
  g.add(hitBox);

  tagFacilityClickable(g, 'home');
  homeSpotGroup.add(g);
}

// --- 気球用テクスチャ群 ---
let cachedBalloonFrontBadgeTex = null;
let cachedBalloonUndersideTex  = null;
let cachedBasketWickerTex      = null;
let cachedBasketFloorTex       = null;

function getBalloonFrontBadgeTexture() {
  if (cachedBalloonFrontBadgeTex) return cachedBalloonFrontBadgeTex;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);

  ctx.fillStyle = '#0f172a';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(64, 64, 54, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.moveTo(64, 18);
  ctx.lineTo(84, 46);
  ctx.lineTo(44, 46);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#facc15';
  ctx.beginPath();
  const cx = 64, cy = 76, spikes = 5, outerR = 30, innerR = 13;
  for (let i = 0; i < spikes * 2; i++) {
    const r = (i % 2 === 0) ? outerR : innerR;
    const a = (i * Math.PI / spikes) - Math.PI / 2;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();

  cachedBalloonFrontBadgeTex = new THREE.CanvasTexture(c);
  cachedBalloonFrontBadgeTex.needsUpdate = true;
  return cachedBalloonFrontBadgeTex;
}

function getBalloonUndersideTexture() {
  if (cachedBalloonUndersideTex) return cachedBalloonUndersideTex;
  const c = document.createElement('canvas');
  c.width = 192; c.height = 192;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 192, 192);

  const segColors = ['#0ea5e9', '#f43f5e', '#38bdf8', '#fb7185', '#0284c7', '#e11d48', '#38bdf8', '#f43f5e'];
  for (let i = 0; i < 8; i++) {
    ctx.fillStyle = segColors[i];
    ctx.beginPath();
    ctx.moveTo(96, 96);
    ctx.arc(96, 96, 90, (i * Math.PI) / 4, ((i + 1) * Math.PI) / 4);
    ctx.closePath();
    ctx.fill();
  }

  ctx.strokeStyle = '#fef3c7';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(96, 96, 88, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.arc(96, 96, 24, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.arc(96, 96, 11, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#facc15';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(96, 14);
  ctx.lineTo(122, 60);
  ctx.lineTo(70, 60);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  cachedBalloonUndersideTex = new THREE.CanvasTexture(c);
  cachedBalloonUndersideTex.needsUpdate = true;
  return cachedBalloonUndersideTex;
}

function getBasketWickerTexture() {
  if (cachedBasketWickerTex) return cachedBasketWickerTex;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#b45309';
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = '#92400e';
  for (let y = 0; y < 64; y += 16) {
    ctx.fillRect(0, y, 128, 6);
  }
  ctx.fillStyle = '#d97706';
  for (let x = 0; x < 128; x += 24) {
    ctx.fillRect(x, 0, 8, 64);
  }
  cachedBasketWickerTex = new THREE.CanvasTexture(c);
  cachedBasketWickerTex.needsUpdate = true;
  return cachedBasketWickerTex;
}

function getBasketFloorTexture() {
  if (cachedBasketFloorTex) return cachedBasketFloorTex;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#92400e';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#b45309';
  for (let y = 6; y < 128; y += 22) {
    ctx.fillRect(6, y, 116, 16);
  }
  ctx.strokeStyle = '#78350f';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 122, 122);
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(28, 108, 72, 12);
  cachedBasketFloorTex = new THREE.CanvasTexture(c);
  cachedBasketFloorTex.needsUpdate = true;
  return cachedBasketFloorTex;
}

// --- 乗り物：気球（🎈 1×1×1統一・玉膨らみ演出・正面絵＆回転連動） ---
const balloonSpotGroup = new THREE.Group();
scene.add(balloonSpotGroup);
let balloonMeshRoot = null;
let balloonBulbPivot = null;
let balloonRopeMeshes = [];
let balloonInflateBlend = 0;

function isBalloonInflatedState() {
  const VW = window.VoxelWorld;
  const insideId = getCurrentInsideBuildingId();
  if (insideId === 'balloon') return true;
  if (VW && VW.BALLOON_SPOT && !VW.BALLOON_SPOT.fallenOut) {
    const bl = VW.BALLOON_SPOT;
    const by = Number.isFinite(bl.y) ? bl.y : (bl.baseY || 0);
    if (VW.inBounds(bl.x, by - 1, bl.z) && !VW.isSolid(bl.x, by - 1, bl.z)) {
      return true;
    }
  }
  return false;
}

function buildBalloonSpot() {
  clearGroupWithDispose(balloonSpotGroup);
  balloonMeshRoot = null;
  balloonBulbPivot = null;
  balloonRopeMeshes = [];
  const VW = window.VoxelWorld;
  if (!VW || (typeof VW.isLegacyFacilitiesEnabled === 'function' && !VW.isLegacyFacilitiesEnabled())) return;
  if (!VW.BALLOON_SPOT || VW.BALLOON_SPOT.fallenOut) return;
  const bl = VW.BALLOON_SPOT;
  const wx = VW.voxelToWorldX(bl.x);
  const wy = VW.voxelToWorldY(Number.isFinite(bl.y) ? bl.y : (bl.baseY || 0));
  const wz = VW.voxelToWorldZ(bl.z);

  const g = new THREE.Group();
  g.position.set(wx, wy, wz);
  g.rotation.y = Number.isFinite(bl.facingYaw) ? bl.facingYaw : (Math.PI / 2);

  const basketMat = new THREE.MeshLambertMaterial({ map: getBasketWickerTexture() });
  const rimMat    = new THREE.MeshLambertMaterial({ color: 0x78350f });
  const frontRimM = new THREE.MeshLambertMaterial({ color: 0x38bdf8 });
  const ropeMat   = new THREE.MeshLambertMaterial({ color: 0xfde68a });
  const bagMatA   = new THREE.MeshLambertMaterial({ color: 0x0ea5e9 });
  const bagMatB   = new THREE.MeshLambertMaterial({ color: 0xf43f5e });

  const basket = new THREE.Mesh(new THREE.BoxGeometry(0.172, 0.088, 0.172), basketMat);
  basket.position.y = 0.044;
  const basketRim = new THREE.Mesh(new THREE.BoxGeometry(0.184, 0.016, 0.184), rimMat);
  basketRim.position.y = 0.092;
  const frontMarker = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.018, 0.014), frontRimM);
  frontMarker.position.set(0, 0.093, 0.090);
  g.add(basket, basketRim, frontMarker);

  const ropeOffsets = [[-0.068, -0.068], [0.068, -0.068], [-0.068, 0.068], [0.068, 0.068]];
  ropeOffsets.forEach(([rx, rz]) => {
    const rope = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.068, 0.007), ropeMat);
    rope.position.set(rx, 0.128, rz);
    g.add(rope);
    balloonRopeMeshes.push(rope);
  });

  const bulbPivot = new THREE.Group();
  bulbPivot.position.set(0, 0.198, 0);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 14), bagMatA);
  dome.scale.set(1.06, 0.98, 1.06);
  const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.100, 0.095, 0.050, 16), bagMatB);
  bulbPivot.add(dome, stripe);

  const frontBadge = new THREE.Mesh(
    new THREE.CircleGeometry(0.046, 20),
    new THREE.MeshBasicMaterial({ map: getBalloonFrontBadgeTexture(), transparent: true })
  );
  frontBadge.position.set(0, 0.002, 0.102);
  bulbPivot.add(frontBadge);

  const underDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.072, 20),
    new THREE.MeshBasicMaterial({ map: getBalloonUndersideTexture(), transparent: true, side: THREE.DoubleSide })
  );
  underDisc.rotation.x = Math.PI / 2;
  underDisc.position.set(0, -0.088, 0);
  bulbPivot.add(underDisc);

  g.add(bulbPivot);

  const hitBox = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.34, 0.28),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
  );
  hitBox.position.y = 0.17;
  g.add(hitBox);

  tagFacilityClickable(g, 'balloon');
  balloonSpotGroup.add(g);
  balloonMeshRoot = g;
  balloonBulbPivot = bulbPivot;
  balloonInflateBlend = isBalloonInflatedState() ? 1 : 0;
  updateBalloonBulbAnimation(0, 0.016, true);
}

function updateBalloonBulbAnimation(t, dt, snap = false) {
  if (!balloonBulbPivot) return;
  const target = isBalloonInflatedState() ? 1 : 0;
  if (snap) {
    balloonInflateBlend = target;
  } else {
    const rate = Math.min(1, Math.max(0.04, (dt || 0.016) * 5.2));
    balloonInflateBlend += (target - balloonInflateBlend) * rate;
  }
  const b = balloonInflateBlend;
  const pulse = b > 0.05 ? (Math.sin(t * 2.8) * 0.045 * b) : 0;
  const sx = 0.78 + b * 0.64 + pulse;
  const sy = 0.70 + b * 0.66 - pulse * 0.5;
  balloonBulbPivot.scale.set(sx, sy, sx);
  balloonBulbPivot.position.y = 0.168 + b * 0.088 + (b > 0.05 ? Math.sin(t * 2.2) * 0.008 * b : 0);

  const ropeScaleY = 0.85 + b * 0.70;
  const ropePosY = 0.096 + (0.068 * ropeScaleY) * 0.5;
  for (let i = 0; i < balloonRopeMeshes.length; i++) {
    balloonRopeMeshes[i].scale.y = ropeScaleY;
    balloonRopeMeshes[i].position.y = ropePosY;
  }
}

function syncBalloonPosToWorld() {
  const VW = window.VoxelWorld;
  if (!balloonMeshRoot || !VW || !VW.BALLOON_SPOT || VW.BALLOON_SPOT.fallenOut) return;
  const bl = VW.BALLOON_SPOT;
  balloonMeshRoot.position.set(
    VW.voxelToWorldX(bl.x),
    VW.voxelToWorldY(Number.isFinite(bl.y) ? bl.y : (bl.baseY || 0)),
    VW.voxelToWorldZ(bl.z)
  );
  const insideBalloon = (getCurrentInsideBuildingId() === 'balloon');
  const targetYaw = (insideBalloon && typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY))
    ? ROBOT.rotY
    : (Number.isFinite(bl.facingYaw) ? bl.facingYaw : (Math.PI / 2));
  bl.facingYaw = targetYaw;
  balloonMeshRoot.rotation.set(0, targetYaw, 0);
}

// --- キャラ視点・AI視点共通の室内表示（箱型室内 room ／ 気球専用360度ゴンドラ open_basket） ---
const interiorRoomGroup = new THREE.Group();
interiorRoomGroup.visible = false;
scene.add(interiorRoomGroup);

const INTERIOR_THEMES = {
  exchange: { wall: 0xffedd5, ceil: 0xfed7aa, floor: 0xb45309, frame: 0x78350f },
  storage:  { wall: 0xe2e8f0, ceil: 0xcbd5e1, floor: 0x475569, frame: 0x334155 },
  home:     { wall: 0xfef9c3, ceil: 0xfde68a, floor: 0xa16207, frame: 0x713f12 }
};
const interiorWallMat  = new THREE.MeshLambertMaterial({ color: 0xfef9c3 });
const interiorCeilMat  = new THREE.MeshLambertMaterial({ color: 0xfde68a });
const interiorFloorMat = new THREE.MeshLambertMaterial({ color: 0xa16207 });
const interiorFrameMat = new THREE.MeshLambertMaterial({ color: 0x713f12 });

{
  const t = 0.006;
  const floorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.20, t, 0.20), interiorFloorMat);
  floorMesh.position.set(0, t * 0.5, 0);
  const ceilMesh = new THREE.Mesh(new THREE.BoxGeometry(0.20, t, 0.20), interiorCeilMat);
  ceilMesh.position.set(0, 0.20 - t * 0.5, 0);
  const backWall = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.20, t), interiorWallMat);
  backWall.position.set(0, 0.10, -0.10 + t * 0.5);
  const leftWall = new THREE.Mesh(new THREE.BoxGeometry(t, 0.20, 0.20), interiorWallMat);
  leftWall.position.set(-0.10 + t * 0.5, 0.10, 0);
  const rightWall = new THREE.Mesh(new THREE.BoxGeometry(t, 0.20, 0.20), interiorWallMat);
  rightWall.position.set(0.10 - t * 0.5, 0.10, 0);

  const frontLeft = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.20, t), interiorWallMat);
  frontLeft.position.set(-0.073, 0.10, 0.10 - t * 0.5);
  const frontRight = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.20, t), interiorWallMat);
  frontRight.position.set(0.073, 0.10, 0.10 - t * 0.5);
  const frontTop = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.068, t), interiorWallMat);
  frontTop.position.set(0, 0.166, 0.10 - t * 0.5);

  const frameL = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.132, 0.010), interiorFrameMat);
  frameL.position.set(-0.046, 0.066, 0.097);
  const frameR = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.132, 0.010), interiorFrameMat);
  frameR.position.set(0.046, 0.066, 0.097);
  const frameT = new THREE.Mesh(new THREE.BoxGeometry(0.100, 0.008, 0.010), interiorFrameMat);
  frameT.position.set(0, 0.132, 0.097);

  interiorRoomGroup.add(
    floorMesh, ceilMesh, backWall, leftWall, rightWall,
    frontLeft, frontRight, frontTop, frameL, frameR, frameT
  );
}

const interiorBasketGroup = new THREE.Group();
interiorBasketGroup.visible = false;
scene.add(interiorBasketGroup);

{
  const bFloorMat  = new THREE.MeshLambertMaterial({ map: getBasketFloorTexture() });
  const bFenceMat  = new THREE.MeshLambertMaterial({ map: getBasketWickerTexture() });
  const bRimMat    = new THREE.MeshLambertMaterial({ color: 0x78350f });
  const bFrontRim  = new THREE.MeshLambertMaterial({ color: 0x38bdf8 });
  const bRopeMat   = new THREE.MeshLambertMaterial({ color: 0xfde68a });
  const bDomeMat   = new THREE.MeshLambertMaterial({ color: 0x0ea5e9 });
  const bStripeMat = new THREE.MeshLambertMaterial({ color: 0xf43f5e });

  const floorBoard = new THREE.Mesh(new THREE.BoxGeometry(0.164, 0.008, 0.164), bFloorMat);
  floorBoard.position.set(0, 0.004, 0);
  interiorBasketGroup.add(floorBoard);

  const fenceH = 0.068, fenceY = 0.008 + fenceH * 0.5, fThick = 0.007, fSpan = 0.168, fOff = 0.082;
  const fFront = new THREE.Mesh(new THREE.BoxGeometry(fSpan, fenceH, fThick), bFenceMat);
  fFront.position.set(0, fenceY, fOff);
  const fBack = new THREE.Mesh(new THREE.BoxGeometry(fSpan, fenceH, fThick), bFenceMat);
  fBack.position.set(0, fenceY, -fOff);
  const fLeft = new THREE.Mesh(new THREE.BoxGeometry(fThick, fenceH, fSpan), bFenceMat);
  fLeft.position.set(-fOff, fenceY, 0);
  const fRight = new THREE.Mesh(new THREE.BoxGeometry(fThick, fenceH, fSpan), bFenceMat);
  fRight.position.set(fOff, fenceY, 0);
  interiorBasketGroup.add(fFront, fBack, fLeft, fRight);

  const rimY = 0.080, rH = 0.010, rW = 0.013;
  const rimF = new THREE.Mesh(new THREE.BoxGeometry(0.178, rH, rW), bRimMat);
  rimF.position.set(0, rimY, fOff);
  const rimB = new THREE.Mesh(new THREE.BoxGeometry(0.178, rH, rW), bRimMat);
  rimB.position.set(0, rimY, -fOff);
  const rimL = new THREE.Mesh(new THREE.BoxGeometry(rW, rH, 0.178), bRimMat);
  rimL.position.set(-fOff, rimY, 0);
  const rimR = new THREE.Mesh(new THREE.BoxGeometry(rW, rH, 0.178), bRimMat);
  rimR.position.set(fOff, rimY, 0);
  const frontGuide = new THREE.Mesh(new THREE.BoxGeometry(0.084, 0.012, 0.016), bFrontRim);
  frontGuide.position.set(0, rimY + 0.001, fOff);
  interiorBasketGroup.add(rimF, rimB, rimL, rimR, frontGuide);

  const ropeCorners = [
    [-0.080, -0.080, -0.048, -0.048],
    [ 0.080, -0.080,  0.048, -0.048],
    [-0.080,  0.080, -0.048,  0.048],
    [ 0.080,  0.080,  0.048,  0.048]
  ];
  const ropeTopY = 0.365, ropeBotY = 0.082;
  ropeCorners.forEach(([bx, bz, tx, tz]) => {
    const pA = new THREE.Vector3(bx, ropeBotY, bz);
    const pB = new THREE.Vector3(tx, ropeTopY, tz);
    const len = pA.distanceTo(pB);
    const rope = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.0022, len, 6), bRopeMat);
    rope.position.copy(pA).add(pB).multiplyScalar(0.5);
    rope.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pB.clone().sub(pA).normalize());
    interiorBasketGroup.add(rope);
  });

  const overheadCanopy = new THREE.Group();
  overheadCanopy.position.set(0, 0.455, 0);
  const ovDome = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 14), bDomeMat);
  ovDome.scale.set(1.04, 0.94, 1.04);
  const ovStripe = new THREE.Mesh(new THREE.CylinderGeometry(0.099, 0.095, 0.044, 16), bStripeMat);
  const ovUnderDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.082, 24),
    new THREE.MeshBasicMaterial({ map: getBalloonUndersideTexture(), transparent: true, side: THREE.DoubleSide })
  );
  ovUnderDisc.rotation.x = Math.PI / 2;
  ovUnderDisc.position.set(0, -0.090, 0);
  overheadCanopy.add(ovDome, ovStripe, ovUnderDisc);
  interiorBasketGroup.add(overheadCanopy);
}

function syncInteriorRoomVisual(isRobotFpv, insideId, opts = null) {
  const VW = window.VoxelWorld;
  exchangeSpotGroup.visible = true;
  storageSpotGroup.visible = true;
  homeSpotGroup.visible = true;
  balloonSpotGroup.visible = true;
  interiorRoomGroup.visible = false;
  interiorBasketGroup.visible = false;

  if (!isRobotFpv || !insideId || !VW || !Array.isArray(VW.BUILDINGS)) return null;
  if (typeof VW.isLegacyFacilitiesEnabled === 'function' && !VW.isLegacyFacilitiesEnabled()) return null;
  const bld = VW.BUILDINGS.find(b => b && b.id === insideId && !b.fallenOut);
  if (!bld) return null;

  if (insideId === 'exchange') exchangeSpotGroup.visible = false;
  else if (insideId === 'storage') storageSpotGroup.visible = false;
  else if (insideId === 'home') homeSpotGroup.visible = false;
  else if (insideId === 'balloon') balloonSpotGroup.visible = false;

  const useLogical = Boolean(opts && opts.useLogicalPos);
  const isMovingBalloon = (!useLogical && insideId === 'balloon' && isWalkingSteps && activeStep && activeStep.stepKind === 'balloon_move');
  const wx = isMovingBalloon ? currentVisualPos.x : VW.voxelToWorldX(bld.x);
  const wy = isMovingBalloon ? currentVisualPos.y : VW.voxelToWorldY(Number.isFinite(bld.y) ? bld.y : (bld.baseY || 0));
  const wz = isMovingBalloon ? currentVisualPos.z : VW.voxelToWorldZ(bld.z);

  const interiorType = bld.interiorType || (insideId === 'balloon' ? 'open_basket' : 'room');

  if (interiorType === 'open_basket') {
    const yaw = (isMovingBalloon && typeof robotGroup !== 'undefined' && robotGroup)
      ? robotGroup.rotation.y
      : ((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY))
        ? ROBOT.rotY
        : (Number.isFinite(bld.facingYaw) ? bld.facingYaw : (Math.PI / 2)));
    interiorBasketGroup.position.set(wx, wy, wz);
    interiorBasketGroup.rotation.set(0, yaw, 0);
    interiorBasketGroup.visible = true;
    return { wx, wy, wz, eyeY: wy + 0.132, interiorType: 'open_basket', yaw };
  }

  const theme = INTERIOR_THEMES[insideId] || INTERIOR_THEMES.home;
  interiorWallMat.color.setHex(theme.wall);
  interiorCeilMat.color.setHex(theme.ceil);
  interiorFloorMat.color.setHex(theme.floor);
  interiorFrameMat.color.setHex(theme.frame);

  const faceKey = (Array.isArray(bld.entrances) && bld.entrances.length) ? bld.entrances[0] : 'E';
  const rotMap = { S: 0, E: Math.PI / 2, N: Math.PI, W: -Math.PI / 2 };
  const yaw = rotMap[faceKey] ?? (Math.PI / 2);

  interiorRoomGroup.position.set(wx, wy, wz);
  interiorRoomGroup.rotation.set(0, yaw, 0);
  interiorRoomGroup.visible = true;

  return { wx, wy, wz, eyeY: wy + 0.095, interiorType: 'room', yaw };
}
window.syncInteriorRoomVisual = syncInteriorRoomVisual;

// --- 宝箱グループ ---
const chestGroup = new THREE.Group();
scene.add(chestGroup);

function buildChests() {
  clearGroupWithDispose(chestGroup);
  const VW = window.VoxelWorld;
  if (!VW || (typeof VW.isLegacyFacilitiesEnabled === 'function' && !VW.isLegacyFacilitiesEnabled())) return;
  if (typeof VW.getChests !== 'function') return;

  const woodMat   = new THREE.MeshLambertMaterial({ color: 0x92400e });
  const lidMat    = new THREE.MeshLambertMaterial({ color: 0xb45309 });
  const goldMat   = new THREE.MeshLambertMaterial({ color: 0xfacc15 });
  const insideMat = new THREE.MeshLambertMaterial({ color: 0x1c1917 });
  const hitMat    = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  const rotMap    = { S: 0, E: Math.PI / 2, N: Math.PI, W: -Math.PI / 2 };

  VW.getChests().forEach(ch => {
    if (!ch) return;
    const g = new THREE.Group();
    g.position.set(
      VW.voxelToWorldX(ch.x),
      VW.voxelToWorldY(ch.y),
      VW.voxelToWorldZ(ch.z)
    );
    g.rotation.y = rotMap[ch.facing || 'W'] ?? (-Math.PI / 2);

    const baseBox = new THREE.Mesh(new THREE.BoxGeometry(0.176, 0.108, 0.144), woodMat);
    baseBox.position.y = 0.054;
    const trimL = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.112, 0.148), goldMat);
    trimL.position.set(-0.062, 0.055, 0);
    const trimR = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.112, 0.148), goldMat);
    trimR.position.set(0.062, 0.055, 0);
    const hollow = new THREE.Mesh(new THREE.BoxGeometry(0.148, 0.010, 0.116), insideMat);
    hollow.position.y = 0.106;
    const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.036, 0.016), goldMat);
    clasp.position.set(0, 0.094, 0.074);
    g.add(baseBox, trimL, trimR, hollow, clasp);

    const lidPivot = new THREE.Group();
    lidPivot.position.set(0, 0.108, -0.072);
    const lidBody = new THREE.Mesh(new THREE.BoxGeometry(0.180, 0.054, 0.148), lidMat);
    lidBody.position.set(0, 0.027, 0.072);
    const lidBandL = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.058, 0.152), goldMat);
    lidBandL.position.set(-0.062, 0.028, 0.072);
    const lidBandR = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.058, 0.152), goldMat);
    lidBandR.position.set(0.062, 0.028, 0.072);
    lidPivot.add(lidBody, lidBandL, lidBandR);

    if (ch.opened) {
      lidPivot.rotation.x = -Math.PI * 0.62;
    }
    g.add(lidPivot);

    const hitBox = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.26, 0.30), hitMat);
    hitBox.position.y = 0.12;
    g.add(hitBox);

    tagFacilityClickable(g, 'chest', { chestId: ch.id || 'chest_ground_1' });
    chestGroup.add(g);
  });
}

// --- 丘上チュートリアル看板 ---
const signBoardGroup = new THREE.Group();
scene.add(signBoardGroup);
let cachedSignFaceTex = null;

function getSignFaceTexture() {
  if (cachedSignFaceTex) return cachedSignFaceTex;
  const c = document.createElement('canvas');
  c.width = 128; c.height = 96;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fef3c7';
  ctx.fillRect(0, 0, 128, 96);
  ctx.strokeStyle = '#92400e';
  ctx.lineWidth = 8;
  ctx.strokeRect(4, 4, 120, 88);
  ctx.fillStyle = '#b45309';
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('!', 28, 48);
  ctx.fillStyle = '#78350f';
  ctx.fillRect(50, 24, 58, 8);
  ctx.fillRect(50, 44, 52, 8);
  ctx.fillRect(50, 64, 44, 8);
  cachedSignFaceTex = new THREE.CanvasTexture(c);
  return cachedSignFaceTex;
}

function buildSignBoard() {
  clearGroupWithDispose(signBoardGroup);
  const VW = window.VoxelWorld;
  if (!VW || (typeof VW.isLegacyFacilitiesEnabled === 'function' && !VW.isLegacyFacilitiesEnabled())) return;
  if (typeof VW.getSignPos !== 'function') return;
  const sp = VW.getSignPos();
  if (!sp) return;

  const g = new THREE.Group();
  g.position.set(
    VW.voxelToWorldX(sp.x),
    VW.voxelToWorldY(sp.y),
    VW.voxelToWorldZ(sp.z)
  );

  const postMat = new THREE.MeshLambertMaterial({ color: 0x78350f });
  const boardMat = new THREE.MeshLambertMaterial({ color: 0xd97706 });
  const faceMat = new THREE.MeshBasicMaterial({ map: getSignFaceTexture() });

  const post = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.11, 0.036), postMat);
  post.position.y = 0.055;
  const board = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.115, 0.03), boardMat);
  board.position.y = 0.135;
  const frontFace = new THREE.Mesh(new THREE.PlaneGeometry(0.145, 0.092), faceMat);
  frontFace.position.set(0, 0.135, 0.016);
  const backFace = new THREE.Mesh(new THREE.PlaneGeometry(0.145, 0.092), faceMat);
  backFace.position.set(0, 0.135, -0.016);
  backFace.rotation.y = Math.PI;

  g.add(post, board, frontFace, backFace);
  signBoardGroup.add(g);
}

const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
const tempColor = new THREE.Color();
let subVoxelsMeta = [];
let lastRangeOverlayKey = '';

// --- 行動範囲ライン＆デバッグ可視化（採掘 / 空中 / 落下弧 / 入出庫 / 空間記憶 / 制作用カメラ） ---
function clearRangeOverlayLines() {
  while (rangeOverlayGroup.children.length) {
    rangeOverlayGroup.remove(rangeOverlayGroup.children[0]);
  }
  rangeOverlayGroup.visible = false;
}

function pointToRangeWorldVec(pt, yLift, outVec) {
  const VW = window.VoxelWorld;
  const wx = VW ? VW.voxelToWorldX(pt.x) : 0;
  const wz = VW ? VW.voxelToWorldZ(pt.z) : 0;
  const wy = pt.inWater
    ? (WATER_SURFACE_Y + yLift)
    : ((VW ? VW.voxelToWorldY(pt.y) : 0) + yLift);
  outVec.set(wx, wy, wz);
  return outVec;
}

function addConnectedRangePolyline(points, opts = {}) {
  if (!Array.isArray(points) || points.length < 2) return;
  const width = Number(opts.width) || 0.044;
  const height = Number(opts.height) || 0.014;
  const yLift = (opts.yLift !== undefined) ? Number(opts.yLift) : 0.022;
  const fixedMat = opts.fixedMat || null;
  const renderOrder = Number(opts.renderOrder) || 9;

  for (let i = 0; i < points.length - 1; i++) {
    const pA = points[i];
    const pB = points[i + 1];
    const mat = fixedMat || rangeTierMats[pB.tier || 'green'] || rangeTierMats.green;

    pointToRangeWorldVec(pA, yLift, rangeVecA);
    pointToRangeWorldVec(pB, yLift, rangeVecB);
    const len = rangeVecA.distanceTo(rangeVecB);
    if (len < 0.001) continue;

    rangeVecMid.addVectors(rangeVecA, rangeVecB).multiplyScalar(0.5);
    const seg = new THREE.Mesh(rangeLineUnitGeo, mat);
    seg.position.copy(rangeVecMid);
    seg.lookAt(rangeVecB);
    seg.scale.set(width, height, len + width * 0.55);
    seg.renderOrder = renderOrder;
    rangeOverlayGroup.add(seg);
  }
}

function addDebugRangeTiles(markers, mat, yLift = 0.014, renderOrder = 6) {
  if (!Array.isArray(markers) || !markers.length) return;
  for (let i = 0; i < markers.length; i++) {
    const m = markers[i];
    if (!m) continue;
    pointToRangeWorldVec(m, yLift, rangeVecA);
    const tile = new THREE.Mesh(rangeTileUnitGeo, mat);
    tile.position.copy(rangeVecA);
    tile.renderOrder = renderOrder;
    rangeOverlayGroup.add(tile);
  }
}

function addDigDebugCubes(digData) {
  const VW = window.VoxelWorld;
  if (!VW || !digData || !Array.isArray(digData.cells)) return;
  const fillMap = { green: rangeTierMats.digGreen, yellow: rangeTierMats.digYellow, red: rangeTierMats.digRed };
  const wireMap = { green: rangeTierMats.wireGreen, yellow: rangeTierMats.wireYellow, red: rangeTierMats.wireRed };

  digData.cells.forEach(c => {
    if (!c) return;
    const wx = VW.voxelToWorldX(c.x);
    const wy = VW.voxelToWorldY(c.y) + 0.10;
    const wz = VW.voxelToWorldZ(c.z);
    const fillMat = fillMap[c.tier] || rangeTierMats.digRed;
    const wireMat = wireMap[c.tier] || rangeTierMats.wireRed;

    const box = new THREE.Mesh(debugCubeUnitGeo, fillMat);
    box.position.set(wx, wy, wz);
    box.renderOrder = 12;
    rangeOverlayGroup.add(box);

    const wire = new THREE.LineSegments(debugWireGeo, wireMat);
    wire.position.set(wx, wy, wz);
    wire.renderOrder = 13;
    rangeOverlayGroup.add(wire);
  });
}

function addAirDebugVisuals(airData) {
  const VW = window.VoxelWorld;
  if (!VW || !airData) return;

  (airData.lines || []).forEach(ln => {
    if (!ln || !Array.isArray(ln.points) || ln.points.length < 2) return;
    const isArc = Boolean(ln.isArc);
    addConnectedRangePolyline(ln.points, {
      width: isArc ? 0.022 : 0.032,
      height: isArc ? 0.022 : 0.032,
      yLift: 0.10,
      fixedMat: isArc ? rangeTierMats.airArc : rangeTierMats.airGreen,
      renderOrder: isArc ? 9 : 10
    });
  });

  if (airData.aiAirLine && Array.isArray(airData.aiAirLine.points) && airData.aiAirLine.points.length >= 2) {
    addConnectedRangePolyline(airData.aiAirLine.points, {
      width: 0.068,
      height: 0.024,
      yLift: 0.10,
      fixedMat: rangeTierMats.ai,
      renderOrder: 13
    });
  }

  const drawMarkerBox = (list, fillMat, wireMat) => {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m) continue;
      const wx = VW.voxelToWorldX(m.x);
      const wy = VW.voxelToWorldY(m.y) + 0.10;
      const wz = VW.voxelToWorldZ(m.z);
      const box = new THREE.Mesh(debugCubeUnitGeo, fillMat);
      box.position.set(wx, wy, wz);
      box.scale.setScalar(0.55);
      box.renderOrder = 11;
      rangeOverlayGroup.add(box);
      if (wireMat) {
        const wire = new THREE.LineSegments(debugWireGeo, wireMat);
        wire.position.set(wx, wy, wz);
        wire.scale.setScalar(0.58);
        wire.renderOrder = 12;
        rangeOverlayGroup.add(wire);
      }
    }
  };

  drawMarkerBox(airData.yellowMarkers, rangeTierMats.airYellow, rangeTierMats.wireYellow);
  drawMarkerBox(airData.redMarkers,    rangeTierMats.airRed,    rangeTierMats.wireRed);
}

function addFallArcVisuals(fallData) {
  const VW = window.VoxelWorld;
  if (!VW || !fallData || !Array.isArray(fallData.arcs)) return;
  const lineMatMap = { green: rangeTierMats.green, yellow: rangeTierMats.yellow, red: rangeTierMats.red };
  const landMatMap = { green: rangeTierMats.landGreen, yellow: rangeTierMats.landYellow, red: rangeTierMats.landRed };
  const wireMatMap = { green: rangeTierMats.wireGreen, yellow: rangeTierMats.wireYellow, red: rangeTierMats.wireRed };

  fallData.arcs.forEach(arc => {
    if (!arc || !Array.isArray(arc.points) || arc.points.length < 2) return;
    const tier = arc.tier || 'green';
    addConnectedRangePolyline(arc.points, {
      width: 0.036,
      height: 0.036,
      yLift: 0.06,
      fixedMat: lineMatMap[tier] || rangeTierMats.green,
      renderOrder: 14
    });

    if (arc.landing) {
      const L = arc.landing;
      const wx = VW.voxelToWorldX(L.x);
      const wy = L.inWater ? (WATER_SURFACE_Y + 0.018) : (VW.voxelToWorldY(L.y) + 0.018);
      const wz = VW.voxelToWorldZ(L.z);
      const pad = new THREE.Mesh(debugLandingGeo, landMatMap[tier] || rangeTierMats.landGreen);
      pad.position.set(wx, wy, wz);
      pad.renderOrder = 15;
      rangeOverlayGroup.add(pad);

      const frame = new THREE.LineSegments(debugWireGeo, wireMatMap[tier] || rangeTierMats.wireGreen);
      frame.position.set(wx, wy + 0.082, wz);
      frame.renderOrder = 16;
      rangeOverlayGroup.add(frame);
    }
  });
}

function addSpatialMemoryVisuals(memData) {
  const VW = window.VoxelWorld;
  if (!VW || !memData || !Array.isArray(memData.places)) return;

  memData.places.forEach(p => {
    if (!p) return;
    const wx = VW.voxelToWorldX(p.x);
    const wy = VW.voxelToWorldY(p.y) + 0.10;
    const wz = VW.voxelToWorldZ(p.z);

    const box = new THREE.Mesh(debugCubeUnitGeo, rangeTierMats.memFill);
    box.position.set(wx, wy, wz);
    box.scale.setScalar(1.08);
    box.renderOrder = 17;
    rangeOverlayGroup.add(box);

    const wire = new THREE.LineSegments(debugWireGeo, rangeTierMats.memWire);
    wire.position.set(wx, wy, wz);
    wire.scale.setScalar(1.10);
    wire.renderOrder = 18;
    rangeOverlayGroup.add(wire);

    addConnectedRangePolyline([
      { x: p.x, y: p.y, z: p.z, inWater: false },
      { x: p.x, y: p.y + 1.8, z: p.z, inWater: false }
    ], {
      width: 0.028,
      height: 0.028,
      yLift: 0.10,
      fixedMat: rangeTierMats.memPillar,
      renderOrder: 18
    });
  });
}

// 制作用カメラ（地上/地下）：AI認識済み対象を緑/黄/赤の3色でゆっくり点滅表示
function addProductionAuditVisuals(prodData) {
  const VW = window.VoxelWorld;
  if (!VW || !prodData || !Array.isArray(prodData.entries)) return;

  const fillMap = {
    green:  rangeTierMats.prodGreenFill,
    yellow: rangeTierMats.prodYellowFill,
    red:    rangeTierMats.prodRedFill
  };
  const wireMap = {
    green:  rangeTierMats.prodGreenWire,
    yellow: rangeTierMats.prodYellowWire,
    red:    rangeTierMats.prodRedWire
  };

  prodData.entries.forEach(e => {
    if (!e) return;
    const wx = VW.voxelToWorldX(e.x);
    const wy = VW.voxelToWorldY(e.y) + 0.10;
    const wz = VW.voxelToWorldZ(e.z);
    const fillMat = fillMap[e.status] || rangeTierMats.prodYellowFill;
    const wireMat = wireMap[e.status] || rangeTierMats.prodYellowWire;

    const isTall = (e.id === 'balloon');
    const sx = 1.18;
    const sy = isTall ? 1.65 : 1.18;
    const sz = 1.18;
    const centerY = isTall ? (wy + 0.055) : wy;

    const box = new THREE.Mesh(debugCubeUnitGeo, fillMat);
    box.position.set(wx, centerY, wz);
    box.scale.set(sx, sy, sz);
    box.renderOrder = 20;
    rangeOverlayGroup.add(box);

    const wire = new THREE.LineSegments(debugWireGeo, wireMat);
    wire.position.set(wx, centerY, wz);
    wire.scale.set(sx + 0.04, sy + 0.04, sz + 0.04);
    wire.renderOrder = 21;
    rangeOverlayGroup.add(wire);
  });
}

function addTransferAuditVisuals(audit) {
  const VW = window.VoxelWorld;
  if (!VW || !audit || !audit.fromPos || !audit.toPos) return;
  const st = audit.status || 'green';
  const lineMat = (st === 'red') ? rangeTierMats.red : (st === 'yellow' ? rangeTierMats.yellow : rangeTierMats.green);
  const wireMat = (st === 'red') ? rangeTierMats.wireRed : (st === 'yellow' ? rangeTierMats.wireYellow : rangeTierMats.wireGreen);
  const fillMat = (st === 'red') ? rangeTierMats.digRed : (st === 'yellow' ? rangeTierMats.digYellow : rangeTierMats.digGreen);

  const fp = audit.fromPos;
  const tp = audit.toPos;
  const sameCell = (fp.x === tp.x && fp.y === tp.y && fp.z === tp.z);

  if (sameCell) {
    addConnectedRangePolyline([
      { x: tp.x, y: tp.y, z: tp.z, inWater: false },
      { x: tp.x, y: tp.y + 1.4, z: tp.z, inWater: false }
    ], {
      width: 0.040,
      height: 0.040,
      yLift: 0.10,
      fixedMat: lineMat,
      renderOrder: 18
    });
  } else {
    addConnectedRangePolyline([
      { x: fp.x, y: fp.y, z: fp.z, inWater: false },
      { x: tp.x, y: tp.y, z: tp.z, inWater: false }
    ], {
      width: 0.042,
      height: 0.042,
      yLift: 0.12,
      fixedMat: lineMat,
      renderOrder: 18
    });
  }

  const twx = VW.voxelToWorldX(tp.x);
  const twy = VW.voxelToWorldY(tp.y) + 0.10;
  const twz = VW.voxelToWorldZ(tp.z);
  const box = new THREE.Mesh(debugCubeUnitGeo, fillMat);
  box.position.set(twx, twy, twz);
  box.scale.setScalar(1.06);
  box.renderOrder = 17;
  rangeOverlayGroup.add(box);

  const wire = new THREE.LineSegments(debugWireGeo, wireMat);
  wire.position.set(twx, twy, twz);
  wire.scale.setScalar(1.08);
  wire.renderOrder = 19;
  rangeOverlayGroup.add(wire);
}

function rebuildRangeOverlayLines(overlayData, debugData, digData, airData, fallData, transferAuditData, spatialMemData, prodAuditData, flags) {
  clearRangeOverlayLines();

  if (flags.showFullDebug && debugData) {
    if (Array.isArray(debugData.waterReachMarkers) && debugData.waterReachMarkers.length) {
      addDebugRangeTiles(debugData.waterReachMarkers, rangeTierMats.debugReachWater, 0.014, 5);
    }
    if (Array.isArray(debugData.blockedMarkers) && debugData.blockedMarkers.length) {
      addDebugRangeTiles(debugData.blockedMarkers, rangeTierMats.debugBlocked, 0.016, 6);
    }
  }

  if (flags.showLines && overlayData) {
    const lines = Array.isArray(overlayData.lines) ? overlayData.lines : [];
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (!ln || !Array.isArray(ln.points) || ln.points.length < 2) continue;
      const isArc = Boolean(ln.isArc);
      addConnectedRangePolyline(ln.points, {
        width: isArc ? 0.022 : 0.042,
        height: isArc ? 0.022 : 0.014,
        yLift: isArc ? 0.10 : 0.024,
        fixedMat: isArc ? rangeTierMats.airArc : null,
        renderOrder: 9
      });
    }

    const aiLine = overlayData.aiLine;
    if (aiLine && Array.isArray(aiLine.points) && aiLine.points.length >= 2) {
      const isAir = Boolean(aiLine.isAirRoute);
      const renderAiPts = isAir ? aiLine.points : buildRoundedOverlayPointsForAiLine(aiLine.points);
      addConnectedRangePolyline(renderAiPts, {
        width: isAir ? 0.072 : 0.088,
        height: isAir ? 0.024 : 0.010,
        yLift: isAir ? 0.10 : 0.038,
        fixedMat: rangeTierMats.ai,
        renderOrder: 12
      });
    }
  }

  if (flags.showDigDebug && digData) addDigDebugCubes(digData);
  if (flags.showAirDebug && airData) addAirDebugVisuals(airData);
  if (flags.showFallArc && fallData) addFallArcVisuals(fallData);
  if (flags.showSpatialMemory && spatialMemData) addSpatialMemoryVisuals(spatialMemData);
  if (flags.showProductionAudit && prodAuditData) addProductionAuditVisuals(prodAuditData);
  if (flags.showTransferAudit && transferAuditData) addTransferAuditVisuals(transferAuditData);

  rangeOverlayGroup.visible = rangeOverlayGroup.children.length > 0;
}

function updateReachableRangeVisual(force = false, ignoreDefer = false) {
  if (!subVoxelsMeta.length) {
    clearRangeOverlayLines();
    return;
  }
  if (!ignoreDefer && (isWalkingSteps || deferRangeVisualUntilArrival)) {
    return;
  }

  const AE = window.ActionEngine;
  const lineSettingOn = (typeof window.isRangeOverlayEnabled === 'function')
    ? window.isRangeOverlayEnabled()
    : false;
  const transferAuditOn = (typeof window.isTransferAuditDebugEnabled === 'function')
    ? window.isTransferAuditDebugEnabled()
    : false;
  const canQuery = Boolean(humanLabelsVisible && AE && typeof AE.getReachableCellsForOverlay === 'function');
  const prodCamOn = Boolean(isProductionCameraActive() && canQuery && typeof AE.getProductionCameraAuditData === 'function');

  const flags = {
    showLines:           Boolean(lineSettingOn && canQuery),
    showFullDebug:       Boolean(fullRangeDebugEnabled && canQuery),
    showDigDebug:        Boolean(digRangeDebugEnabled && canQuery && typeof AE.getDigRangeDebugData === 'function'),
    showAirDebug:        Boolean(airRangeDebugEnabled && canQuery && typeof AE.getAirRangeDebugData === 'function'),
    showFallArc:         Boolean(fallArcDebugEnabled && canQuery && typeof AE.getFallArcDebugData === 'function'),
    showSpatialMemory:   Boolean(spatialMemoryDebugEnabled && canQuery && typeof AE.getSpatialMemoryDebugData === 'function'),
    showProductionAudit: prodCamOn,
    showTransferAudit:   Boolean(transferAuditOn && canQuery && typeof AE.getLastTransferAudit === 'function')
  };
  const anyOverlay = flags.showLines || flags.showFullDebug || flags.showDigDebug || flags.showAirDebug || flags.showFallArc || flags.showSpatialMemory || flags.showProductionAudit || flags.showTransferAudit;
  const tintGround = flags.showLines || flags.showFullDebug || flags.showSpatialMemory;

  const pos = (AE && typeof AE.getRobotPos === 'function')
    ? AE.getRobotPos()
    : ((typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : { x: 2, y: 0, z: 2 });
  const posture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
  const rotKey = Math.round(((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : 0) * 100);
  const inWater = Boolean(AE && AE.state && AE.state.inWater);
  const insideId = getCurrentInsideBuildingId() || '';
  const carrying = isRobotCarryingChest();
  const aiPlan = (AE && AE.state) ? AE.state.lastAiMovePlan : null;
  const aiSig = (aiPlan && Array.isArray(aiPlan.points) && aiPlan.points.length >= 2)
    ? `${aiPlan.isTargetRoute ? 'T' : 'D'}${aiPlan.isAirRoute ? 'A' : ''}:${aiPlan.points.map(p => `${p.x},${p.y},${p.z}`).join('>')}`
    : 'none';
  const transferAuditData = flags.showTransferAudit ? AE.getLastTransferAudit() : null;
  const auditSig = transferAuditData ? `${transferAuditData.timestamp}_${transferAuditData.status}` : 'none';
  const spatialMemData = flags.showSpatialMemory ? AE.getSpatialMemoryDebugData() : null;
  const memSig = spatialMemData ? `${spatialMemData.seenCount}_${spatialMemData.places.length}` : 'none';
  const prodAuditData = flags.showProductionAudit ? AE.getProductionCameraAuditData(manualCameraMode) : null;
  const prodSig = prodAuditData
    ? `${manualCameraMode}:${prodAuditData.entries.map(e => `${e.id}:${e.status}:${e.x},${e.y},${e.z}`).join('|')}`
    : 'none';

  const key = anyOverlay
    ? `L${flags.showLines?1:0}F${flags.showFullDebug?1:0}D${flags.showDigDebug?1:0}A${flags.showAirDebug?1:0}P${flags.showFallArc?1:0}M${flags.showSpatialMemory?1:0}V${flags.showProductionAudit?1:0}T${flags.showTransferAudit?1:0}|${pos.x},${pos.y},${pos.z}|r${rotKey}|${posture}|${inWater}|${insideId}|${carrying}|${aiSig}|${auditSig}|${memSig}|${prodSig}|${subVoxelsMeta.length}`
    : `OFF|${subVoxelsMeta.length}`;

  if (!force && key === lastRangeOverlayKey) return;
  lastRangeOverlayKey = key;

  let overlayData = null;
  let debugData   = null;
  let digData     = null;
  let airData     = null;
  let fallData    = null;
  let lineKeySet  = null;
  let fullReachSet = null;
  let blockedSet  = null;

  if (flags.showLines) {
    overlayData = AE.getReachableCellsForOverlay();
    lineKeySet = (overlayData && overlayData.cellKeySet) ? overlayData.cellKeySet : new Set();
  }
  if (flags.showFullDebug) {
    debugData = (typeof AE.getFullTurnRangeDebugData === 'function')
      ? AE.getFullTurnRangeDebugData()
      : { reachableKeySet: lineKeySet || new Set(), blockedKeySet: new Set() };
    fullReachSet = (debugData && debugData.reachableKeySet) ? debugData.reachableKeySet : new Set();
    blockedSet   = (debugData && debugData.blockedKeySet)   ? debugData.blockedKeySet   : new Set();
  }
  if (flags.showDigDebug) digData  = AE.getDigRangeDebugData();
  if (flags.showAirDebug) airData  = AE.getAirRangeDebugData();
  if (flags.showFallArc)  fallData = AE.getFallArcDebugData();

  const DIM_FACTOR = 0.42;
  const FOG_FACTOR = 0.10;
  const checkSeenFn = (spatialMemData && typeof spatialMemData.isVoxelSeen === 'function')
    ? spatialMemData.isVoxelSeen : null;

  for (let i = 0; i < subVoxelsMeta.length; i++) {
    const sv = subVoxelsMeta[i];
    if (!tintGround) {
      tempColor.setRGB(sv.baseR, sv.baseG, sv.baseB);
    } else if (flags.showSpatialMemory && checkSeenFn) {
      const seen = checkSeenFn(sv.x, sv.y, sv.z);
      const mul = seen ? 1.0 : FOG_FACTOR;
      tempColor.setRGB(sv.baseR * mul, sv.baseG * mul, sv.baseB * mul);
    } else if (flags.showFullDebug) {
      const standKey = `${sv.x},${sv.y + 1},${sv.z}`;
      if (fullReachSet.has(standKey)) {
        tempColor.setRGB(
          Math.min(1, sv.baseR * 0.96),
          Math.min(1, sv.baseG * 1.12 + 0.06),
          Math.min(1, sv.baseB * 1.04 + 0.04)
        );
      } else if (blockedSet.has(standKey)) {
        tempColor.setRGB(
          Math.min(1, sv.baseR * 0.65 + 0.46),
          sv.baseG * 0.24,
          sv.baseB * 0.30
        );
      } else {
        tempColor.setRGB(sv.baseR * DIM_FACTOR, sv.baseG * DIM_FACTOR, sv.baseB * DIM_FACTOR);
      }
    } else {
      const standKey = `${sv.x},${sv.y + 1},${sv.z}`;
      const isReachableFloor = lineKeySet.has(standKey);
      const mul = isReachableFloor ? 1.0 : DIM_FACTOR;
      tempColor.setRGB(sv.baseR * mul, sv.baseG * mul, sv.baseB * mul);
    }
    opaqueSubMesh.setColorAt(sv.idx, tempColor);
    translucentSubMesh.setColorAt(sv.idx, tempColor);
  }

  if (opaqueSubMesh.instanceColor) opaqueSubMesh.instanceColor.needsUpdate = true;
  if (translucentSubMesh.instanceColor) translucentSubMesh.instanceColor.needsUpdate = true;

  if (anyOverlay) {
    rebuildRangeOverlayLines(overlayData, debugData, digData, airData, fallData, transferAuditData, spatialMemData, prodAuditData, flags);
  } else {
    clearRangeOverlayLines();
  }
}
window.updateReachableRangeVisual = updateReachableRangeVisual;

function rebuildTerrainAndItems() {
  const VW = window.VoxelWorld;
  if (!VW) return;

  clearGroupWithDispose(itemGroup);
  subVoxelsMeta = [];
  humanLabelSprites = [];

  const colors = VW.CONST.BLOCK_COLOR;
  const B = VW.CONST.BLOCK;
  const { MIN_X, MAX_X, MIN_Z, MAX_Z } = VW.CONST;
  let subIdx = 0;

  VW.forEachExposedVoxel((x, y, z, id, wx, wy, wz) => {
    if (subIdx >= MAX_SUB_INSTANCES) return;
    const hex = colors[id] || 0xd4a373;
    const shade = (id === B.LOOSE_SOIL) ? (((x + y + z) % 2 === 0) ? 1.0 : 0.94) : 1.0;
    tempColor.setHex(hex).multiplyScalar(shade);
    const baseR = tempColor.r, baseG = tempColor.g, baseB = tempColor.b;
    opaqueSubMesh.setColorAt(subIdx, tempColor);
    translucentSubMesh.setColorAt(subIdx, tempColor);

    voxelWorkMatrix.makeTranslation(wx, wy, wz);
    opaqueSubMesh.setMatrixAt(subIdx, voxelWorkMatrix);
    translucentSubMesh.setMatrixAt(subIdx, zeroMatrix);

    const isOuterWall = (x === MIN_X || x === MAX_X || z === MIN_Z || z === MAX_Z);
    subVoxelsMeta.push({ idx: subIdx, x, y, z, wx, wy, wz, id, isOuterWall, mode: 'opaque', baseR, baseG, baseB });
    subIdx++;
  });

  opaqueSubMesh.count = subIdx;
  opaqueSubMesh.instanceMatrix.needsUpdate = true;
  if (opaqueSubMesh.instanceColor) opaqueSubMesh.instanceColor.needsUpdate = true;

  translucentSubMesh.count = subIdx;
  translucentSubMesh.instanceMatrix.needsUpdate = true;
  if (translucentSubMesh.instanceColor) translucentSubMesh.instanceColor.needsUpdate = true;
  translucentSubMesh.visible = false;

  const parseCraftedColorHex = (rawColor) => {
    const s = String(rawColor || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return parseInt(s.slice(1), 16);
    return 0x8b5a2b;
  };
  const createCraftedDropMesh = (it) => {
    const grp = new THREE.Group();
    const isFood = Boolean(it && it.craftKind === 'food');
    const shape = isFood ? 'food' : ((it && it.design && it.design.shape) ? String(it.design.shape) : 'tool');
    const mainHex = parseCraftedColorHex(it && it.design ? it.design.color : '');
    const handleMat = new THREE.MeshLambertMaterial({ color: 0x78350f });
    const accentMat = new THREE.MeshLambertMaterial({ color: mainHex });
    if (shape === 'food') {
      const dish = new THREE.Mesh(
        new THREE.CylinderGeometry(0.088, 0.072, 0.024, 10),
        new THREE.MeshLambertMaterial({ color: 0x22c55e })
      );
      dish.position.y = 0.014;
      const meal = new THREE.Mesh(new THREE.SphereGeometry(0.056, 10, 8), accentMat);
      meal.scale.set(1.12, 0.78, 1.05);
      meal.position.y = 0.052;
      grp.add(dish, meal);
    } else if (shape === 'rod') {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.013, 0.22, 6), accentMat);
      pole.position.set(-0.02, 0.06, 0);
      pole.rotation.z = -0.95;
      const line = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.10, 4), new THREE.MeshLambertMaterial({ color: 0xf8fafc }));
      line.position.set(0.065, 0.068, 0);
      grp.add(pole, line);
    } else if (shape === 'pole') {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.014, 0.24, 6), accentMat);
      pole.rotation.z = Math.PI / 2 - 0.12;
      pole.position.y = 0.032;
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), handleMat);
      tip.position.set(0.11, 0.044, 0);
      grp.add(pole, tip);
    } else if (shape === 'hammer') {
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.20, 6), handleMat);
      handle.rotation.z = Math.PI / 2;
      handle.position.set(-0.02, 0.032, 0);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.055, 0.085), accentMat);
      head.position.set(0.075, 0.04, 0);
      grp.add(handle, head);
    } else if (shape === 'shovel' || shape === 'scoop') {
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.18, 6), handleMat);
      handle.rotation.z = Math.PI / 2;
      handle.position.set(-0.03, 0.03, 0);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.018, 0.075), accentMat);
      blade.position.set(0.075, 0.025, 0);
      grp.add(handle, blade);
    } else if (shape === 'blade') {
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.012, 0.11, 6), handleMat);
      handle.rotation.z = Math.PI / 2;
      handle.position.set(-0.045, 0.028, 0);
      const edge = new THREE.Mesh(new THREE.ConeGeometry(0.032, 0.12, 4), accentMat);
      edge.rotation.z = -Math.PI / 2;
      edge.position.set(0.055, 0.03, 0);
      grp.add(handle, edge);
    } else {
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.19, 6), handleMat);
      handle.rotation.z = Math.PI / 2;
      handle.position.set(-0.01, 0.032, 0);
      const part = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.045, 0.06), accentMat);
      part.position.set(0.07, 0.038, 0);
      grp.add(handle, part);
    }
    return grp;
  };

  (VW.items || []).forEach(it => {
    if (!it || it.count <= 0) return;
    const wx = VW.voxelToWorldX(it.x);
    const wy = VW.voxelToWorldY(it.y);
    const wz = VW.voxelToWorldZ(it.z);
    let mesh;
    if (it.isCrafted) {
      mesh = createCraftedDropMesh(it);
    } else if (it.id === 'water_bottle') {
      mesh = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.16, 10), new THREE.MeshLambertMaterial({ color: 0x38bdf8 }));
      body.position.y = 0.08;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.035, 8), new THREE.MeshLambertMaterial({ color: 0xffffff }));
      cap.position.y = 0.175;
      mesh.add(body, cap);
    } else if (it.id === 'empty_water_bottle') {
      mesh = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.06, 0.16, 10),
        new THREE.MeshLambertMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.55 })
      );
      body.position.y = 0.08;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.035, 8), new THREE.MeshLambertMaterial({ color: 0x94a3b8 }));
      cap.position.y = 0.175;
      mesh.add(body, cap);
    } else if (it.id === 'onigiri') {
      mesh = new THREE.Group();
      const rice = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.16, 3), new THREE.MeshLambertMaterial({ color: 0xffffff }));
      rice.position.y = 0.08;
      const nori = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.075, 0.11), new THREE.MeshLambertMaterial({ color: 0x1e293b }));
      nori.position.y = 0.04;
      mesh.add(rice, nori);
    } else if (it.id === 'gem') {
      mesh = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.095, 0),
        new THREE.MeshLambertMaterial({ color: 0xe879f9, emissive: 0xa21caf, emissiveIntensity: 0.35 })
      );
      mesh.position.y = 0.10;
    } else if (it.id === 'seed') {
      mesh = new THREE.Group();
      const nut = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), new THREE.MeshLambertMaterial({ color: 0x854d0e }));
      nut.scale.set(1.0, 0.78, 1.2);
      nut.position.y = 0.045;
      const sprout = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.06, 0.02), new THREE.MeshLambertMaterial({ color: 0x4ade80 }));
      sprout.position.set(0, 0.095, 0);
      sprout.rotation.z = 0.25;
      mesh.add(nut, sprout);
    } else if (it.id === 'spring_item') {
      mesh = new THREE.Group();
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.16), new THREE.MeshLambertMaterial({ color: 0xe2e8f0 }));
      frame.position.y = 0.07;
      const core = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.16, 0.13), new THREE.MeshLambertMaterial({ color: 0x38bdf8 }));
      core.position.y = 0.08;
      mesh.add(frame, core);
    } else if (it.id === 'apple') {
      mesh = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), new THREE.MeshLambertMaterial({ color: 0xef4444 }));
      body.position.y = 0.068;
      const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.016, 0.022), new THREE.MeshLambertMaterial({ color: 0x22c55e }));
      leaf.position.set(0.02, 0.135, 0);
      leaf.rotation.z = 0.4;
      mesh.add(body, leaf);
    } else if (it.id === 'coconut') {
      mesh = new THREE.Mesh(new THREE.SphereGeometry(0.072, 10, 8), new THREE.MeshLambertMaterial({ color: 0x713f12 }));
      mesh.scale.set(0.95, 1.12, 0.95);
      mesh.position.y = 0.075;
    } else if (it.id === 'branch') {
      mesh = new THREE.Group();
      const mainTwig = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.19, 6), new THREE.MeshLambertMaterial({ color: 0x78350f }));
      mainTwig.rotation.z = Math.PI / 2 - 0.15;
      mainTwig.position.y = 0.026;
      const subTwig = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.012, 0.075, 6), new THREE.MeshLambertMaterial({ color: 0x92400e }));
      subTwig.position.set(0.025, 0.045, 0.018);
      subTwig.rotation.set(0.5, 0.3, -0.7);
      mesh.add(mainTwig, subTwig);
    } else if (it.id === 'fiber') {
      mesh = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.018, 6, 12), new THREE.MeshLambertMaterial({ color: 0xd6d3d1 }));
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = 0.024;
    } else if (it.id === 'fishing_rod') {
      mesh = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.014, 0.22, 6), new THREE.MeshLambertMaterial({ color: 0x92400e }));
      pole.position.set(-0.02, 0.06, 0);
      pole.rotation.z = -0.95;
      const line = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.10, 4), new THREE.MeshLambertMaterial({ color: 0xf8fafc }));
      line.position.set(0.065, 0.068, 0);
      const floatBall = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), new THREE.MeshLambertMaterial({ color: 0xef4444 }));
      floatBall.position.set(0.065, 0.02, 0);
      mesh.add(pole, line, floatBall);
    } else if (it.id === 'fish') {
      mesh = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), new THREE.MeshLambertMaterial({ color: 0x38bdf8 }));
      body.scale.set(1.35, 0.72, 0.55);
      body.position.set(-0.01, 0.042, 0);
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.036, 0.055, 4), new THREE.MeshLambertMaterial({ color: 0x0284c7 }));
      tail.rotation.z = Math.PI / 2;
      tail.position.set(0.072, 0.042, 0);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.009, 6, 6), new THREE.MeshLambertMaterial({ color: 0x0f172a }));
      eye.position.set(-0.055, 0.052, 0.022);
      mesh.add(body, tail, eye);
    } else if (it.id === 'flower') {
      mesh = new THREE.Group();
      const stem = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.04), new THREE.MeshLambertMaterial({ color: 0x4ade80 }));
      stem.position.y = 0.08;
      const petal = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.16), new THREE.MeshLambertMaterial({ color: 0xf472b6 }));
      petal.position.y = 0.18;
      mesh.add(stem, petal);
    } else if (it.id === 'stone') {
      mesh = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.18), new THREE.MeshLambertMaterial({ color: 0x94a3b8 }));
      mesh.position.y = 0.07;
    } else if (it.id === 'oil') {
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.18, 10), new THREE.MeshLambertMaterial({ color: 0xf59e0b }));
      mesh.position.y = 0.09;
    } else if (it.id === 'grass') {
      mesh = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.16, 0.18), new THREE.MeshLambertMaterial({ color: 0x4ade80 }));
      mesh.position.y = 0.08;
    } else if (it.id === 'large_leaf') {
      mesh = new THREE.Group();
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.025, 0.12), new THREE.MeshLambertMaterial({ color: 0x16a34a }));
      blade.position.y = 0.025;
      blade.rotation.y = 0.25;
      const vein = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.015, 0.02), new THREE.MeshLambertMaterial({ color: 0x4ade80 }));
      vein.position.y = 0.04;
      vein.rotation.y = 0.25;
      mesh.add(blade, vein);
    } else if (it.id === 'clay') {
      mesh = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), new THREE.MeshLambertMaterial({ color: 0xa8a29e }));
      mesh.scale.set(1.15, 0.72, 1.0);
      mesh.position.y = 0.055;
    } else if (it.id === 'driftwood') {
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, 0.22, 8), new THREE.MeshLambertMaterial({ color: 0xb45309 }));
      mesh.rotation.z = Math.PI / 2;
      mesh.rotation.y = 0.3;
      mesh.position.y = 0.036;
    } else {
      mesh = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.10, 0.12), new THREE.MeshLambertMaterial({ color: 0xd4a373 }));
      mesh.position.y = 0.05;
    }
    mesh.position.set(wx, wy, wz);
    itemGroup.add(mesh);
  });

  buildPlacedSprings();
  buildNatureObjects();
  buildAiStructures();
  buildExchangeSpot();
  buildStorageSpot();
  buildHomeSpot();
  buildBalloonSpot();
  buildChests();
  buildSignBoard();
  syncEntitiesVisual();
  lastRangeOverlayKey = '';
  updateReachableRangeVisual(true);
  updateDebugManualPadStatus();
  updateCommandAuditPanel();
  cameraDirty = true;
}

// --- 海・滝・泡・亀・星空 ---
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
sCtx.strokeStyle = '#d4a373'; sCtx.lineWidth = 5;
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

// ============================================================================
// 【キャラ骨格コア（🎲サイコロ箱型 ＆ 🦴本番3D骨組みリグ・完全保持）】
// ============================================================================
const robotGroup = new THREE.Group();
const robotPoseGroup = new THREE.Group();
robotGroup.add(robotPoseGroup);
scene.add(robotGroup);

function makeStatusBubbleTexture(emojiText, borderHex, bgHex) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  ctx.fillStyle = bgHex;
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(64, 54, 44, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(52, 95);
  ctx.lineTo(64, 118);
  ctx.lineTo(76, 95);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.font = 'bold 52px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emojiText, 64, 56);
  return new THREE.CanvasTexture(c);
}

const sleepBubbleTex = makeStatusBubbleTexture('💤', '#6366f1', 'rgba(238, 242, 255, 0.96)');
const restBubbleTex  = makeStatusBubbleTexture('🍵', '#16a34a', 'rgba(240, 253, 244, 0.96)');
const statusBubbleMat = new THREE.SpriteMaterial({
  map: sleepBubbleTex,
  transparent: true,
  depthTest: false,
  depthWrite: false
});
const statusBubbleSprite = new THREE.Sprite(statusBubbleMat);
statusBubbleSprite.scale.set(0.32, 0.32, 1);
statusBubbleSprite.visible = false;
statusBubbleSprite.renderOrder = 998;
scene.add(statusBubbleSprite);

function wrapBubbleLines(ctx, text, maxWidth, maxLines = 3) {
  const chars = Array.from(String(text || '').replace(/\s+/g, ' ').trim());
  if (!chars.length) return ['……'];
  const lines = [];
  let cur = '';
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const test = cur + ch;
    if (ctx.measureText(test).width > maxWidth && cur.length > 0) {
      lines.push(cur);
      cur = ch;
      if (lines.length >= maxLines - 1) {
        const rest = chars.slice(i).join('');
        let last = rest;
        while (last.length > 1 && ctx.measureText(last + '…').width > maxWidth) {
          last = last.slice(0, -1);
        }
        lines.push(ctx.measureText(rest).width <= maxWidth ? rest : (last + '…'));
        return lines;
      }
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function makeSpeechBubbleTexture(labelText, borderHex = '#d97706', bgHex = 'rgba(255, 251, 235, 0.98)', textHex = '#92400e') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 192;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);

  const fontSize = 28;
  ctx.font = `bold ${fontSize}px sans-serif`;
  const maxTextW = 452;
  const lines = wrapBubbleLines(ctx, labelText, maxTextW, 3);
  const lineH = 36;
  const textBlockH = lines.length * lineH;

  const rx = 14;
  const rw = c.width - 28;
  const rh = Math.max(74, textBlockH + 32);
  const tailH = 24;
  const ry = Math.max(8, c.height - tailH - rh - 8);
  const r = 24;

  ctx.fillStyle = bgHex;
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(rx + r, ry);
  ctx.lineTo(rx + rw - r, ry);
  ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + r);
  ctx.lineTo(rx + rw, ry + rh - r);
  ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - r, ry + rh);
  ctx.lineTo(c.width / 2 + 18, ry + rh);
  ctx.lineTo(c.width / 2, ry + rh + tailH);
  ctx.lineTo(c.width / 2 - 18, ry + rh);
  ctx.lineTo(rx + r, ry + rh);
  ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - r);
  ctx.lineTo(rx, ry + r);
  ctx.quadraticCurveTo(rx, ry, rx + r, ry);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = textHex;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const startY = ry + rh / 2 - ((lines.length - 1) * lineH) / 2 + 1;
  lines.forEach((ln, idx) => {
    ctx.fillText(ln, c.width / 2, startY + idx * lineH);
  });

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

const eventBubbleMat = new THREE.SpriteMaterial({
  map: makeSpeechBubbleTexture('🧰 宝箱発見!'),
  transparent: true,
  depthTest: false,
  depthWrite: false
});
const eventBubbleSprite = new THREE.Sprite(eventBubbleMat);
eventBubbleSprite.scale.set(1.38, 0.52, 1);
eventBubbleSprite.visible = false;
eventBubbleSprite.renderOrder = 999;
scene.add(eventBubbleSprite);

const eventBubbleState = { active: false, expiresAt: 0, cacheKey: '' };

function showRobotSpeechBubble(text, durationMs = 3200, opts = null) {
  const msg = String(text || '').trim();
  if (!msg) return;
  const kind = (opts && opts.kind) ? String(opts.kind) : 'event';
  const isThought = (kind === 'thought');
  const borderHex = (opts && opts.borderHex) || (isThought ? '#2563eb' : '#d97706');
  const bgHex     = (opts && opts.bgHex)     || (isThought ? 'rgba(255, 255, 255, 0.98)' : 'rgba(255, 251, 235, 0.98)');
  const textHex   = (opts && opts.textHex)   || (isThought ? '#0f172a' : '#92400e');

  const cacheKey = `${kind}|${borderHex}|${bgHex}|${textHex}|${msg}`;
  if (eventBubbleState.cacheKey !== cacheKey) {
    if (eventBubbleMat.map && typeof eventBubbleMat.map.dispose === 'function') {
      eventBubbleMat.map.dispose();
    }
    eventBubbleMat.map = makeSpeechBubbleTexture(msg, borderHex, bgHex, textHex);
    eventBubbleMat.needsUpdate = true;
    eventBubbleState.cacheKey = cacheKey;
  }
  eventBubbleSprite.scale.set(isThought ? 1.56 : 1.32, isThought ? 0.58 : 0.49, 1);
  eventBubbleState.active = true;
  eventBubbleState.expiresAt = performance.now() + Math.max(800, Number(durationMs) || 3200);
  eventBubbleSprite.visible = humanLabelsVisible && manualCameraMode !== 'robot';
}

function hideRobotSpeechBubble() {
  eventBubbleState.active = false;
  eventBubbleState.expiresAt = 0;
  eventBubbleSprite.visible = false;
}

window.showRobotSpeechBubble = showRobotSpeechBubble;
window.hideRobotSpeechBubble = hideRobotSpeechBubble;

let currentStatusBubbleMode = 'none';
function updateRobotStatusBubble(t, sSpec) {
  const headTopY = 0.95 * (sSpec ? sSpec.scaleY : 0.20) + 0.24;

  if (eventBubbleState.active) {
    if (performance.now() >= eventBubbleState.expiresAt) {
      eventBubbleState.active = false;
      eventBubbleSprite.visible = false;
    } else {
      eventBubbleSprite.visible = humanLabelsVisible && manualCameraMode !== 'robot';
      const floatY = Math.sin(t * 3.8) * 0.022;
      eventBubbleSprite.position.set(
        robotGroup.position.x,
        robotGroup.position.y + headTopY + 0.22 + floatY,
        robotGroup.position.z
      );
      statusBubbleSprite.visible = false;
      currentStatusBubbleMode = 'none';
      return;
    }
  }

  const aeSt = (window.ActionEngine && window.ActionEngine.state) ? window.ActionEngine.state : null;
  const isSleeping = Boolean((ROBOT && ROBOT.sleepTurnsLeft > 0) || (aeSt && aeSt.sleepTurnsLeft > 0));
  const isResting  = !isSleeping && Boolean((ROBOT && ROBOT.isResting) || (aeSt && aeSt.isResting));
  const nextMode = isSleeping ? 'sleep' : (isResting ? 'rest' : 'none');

  if (nextMode === 'none') {
    statusBubbleSprite.visible = false;
    currentStatusBubbleMode = 'none';
    return;
  }
  if (currentStatusBubbleMode !== nextMode) {
    statusBubbleMat.map = (nextMode === 'sleep') ? sleepBubbleTex : restBubbleTex;
    statusBubbleMat.needsUpdate = true;
    currentStatusBubbleMode = nextMode;
  }
  statusBubbleSprite.visible = humanLabelsVisible && manualCameraMode !== 'robot';
  const floatY = Math.sin(t * 2.6) * 0.035;
  const pulse = 0.30 + Math.sin(t * 2.2) * 0.025;
  statusBubbleSprite.position.set(
    robotGroup.position.x,
    robotGroup.position.y + headTopY + floatY,
    robotGroup.position.z
  );
  statusBubbleSprite.scale.set(pulse, pulse, 1);
}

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
boxToolBar.position.set(0, -0.26, 0.12); boxToolBar.rotation.x = Math.PI / 2.5;
const boxToolHead = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.05, 0.05), new THREE.MeshLambertMaterial({ color: 0x94a3b8 }));
boxToolHead.position.set(0, -0.26, 0.24);
boxTool.add(boxToolBar, boxToolHead);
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

// B. 🦴 本番3D骨組みモデル（stickRigGroup）
const stickRigGroup = new THREE.Group();
robotPoseGroup.add(stickRigGroup);
const SB = {};

function makeSphereJoint(r = 0.042) { return new THREE.Mesh(new THREE.SphereGeometry(r, 10, 10), matStickJoint); }
function makeStickRod(len = 0.16, r = 0.022) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), matStickBone);
  m.position.y = -len / 2;
  return m;
}

SB.pelvis = new THREE.Group(); SB.pelvis.position.set(0, 0.38, 0); stickRigGroup.add(SB.pelvis);
SB.pelvis.add(makeSphereJoint(0.048));
const pelvisBar = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.24, 8), matStickFrame);
pelvisBar.rotation.z = Math.PI / 2; SB.pelvis.add(pelvisBar);

SB.chest = new THREE.Group(); SB.pelvis.add(SB.chest);
const spineRod = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.020, 0.26, 8), matStickBone);
spineRod.position.y = 0.13; SB.chest.add(spineRod);
const ribCage = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.09, 0.20, 10), matStickFrame);
ribCage.scale.set(1.0, 1.0, 0.62); ribCage.position.y = 0.15; SB.chest.add(ribCage);
const chestJoint = makeSphereJoint(0.042); chestJoint.position.y = 0.15; SB.chest.add(chestJoint);
const clavicleBar = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.38, 8), matStickBone);
clavicleBar.rotation.z = Math.PI / 2; clavicleBar.position.y = 0.25; SB.chest.add(clavicleBar);

SB.neck = new THREE.Group(); SB.neck.position.set(0, 0.26, 0); SB.chest.add(SB.neck);
SB.neck.add(makeSphereJoint(0.036));
const neckRod = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.06, 8), matStickBone);
neckRod.position.y = 0.03; SB.neck.add(neckRod);

SB.head = new THREE.Group(); SB.head.position.set(0, 0.06, 0); SB.neck.add(SB.head);
const stickHeadMesh = new THREE.Mesh(new THREE.SphereGeometry(0.14, 14, 12), matStickBone);
stickHeadMesh.scale.set(0.88, 1.12, 0.92); stickHeadMesh.position.y = 0.14; SB.head.add(stickHeadMesh);
const faceCrossV = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.24, 0.02), matDarkLimb);
faceCrossV.position.set(0, 0.14, 0.125); SB.head.add(faceCrossV);
const faceCrossH = new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.018, 0.02), matDarkLimb);
faceCrossH.position.set(0, 0.15, 0.125); SB.head.add(faceCrossH);
const stickBulb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), sharedBulbMat);
stickBulb.position.y = 0.33; SB.head.add(stickBulb);

SB.shoulderL = new THREE.Group(); SB.shoulderL.position.set(-0.19, 0.25, 0); SB.chest.add(SB.shoulderL);
SB.shoulderL.add(makeSphereJoint(0.044), makeStickRod(0.16, 0.022));
SB.elbowL = new THREE.Group(); SB.elbowL.position.set(0, -0.16, 0); SB.shoulderL.add(SB.elbowL);
SB.elbowL.add(makeSphereJoint(0.038), makeStickRod(0.15, 0.020));
SB.wristL = new THREE.Group(); SB.wristL.position.set(0, -0.15, 0); SB.elbowL.add(SB.wristL);
SB.wristL.add(makeSphereJoint(0.034));
const palmL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.07), matStickFrame); palmL.position.y = -0.04; SB.wristL.add(palmL);

SB.shoulderR = new THREE.Group(); SB.shoulderR.position.set(0.19, 0.25, 0); SB.chest.add(SB.shoulderR);
SB.shoulderR.add(makeSphereJoint(0.044), makeStickRod(0.16, 0.022));
SB.elbowR = new THREE.Group(); SB.elbowR.position.set(0, -0.16, 0); SB.shoulderR.add(SB.elbowR);
SB.elbowR.add(makeSphereJoint(0.038), makeStickRod(0.15, 0.020));
SB.wristR = new THREE.Group(); SB.wristR.position.set(0, -0.15, 0); SB.elbowR.add(SB.wristR);
SB.wristR.add(makeSphereJoint(0.034));
const palmR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.07), matStickFrame); palmR.position.y = -0.04; SB.wristR.add(palmR);

const stickTool = new THREE.Group();
const sToolBar = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.34, 8), new THREE.MeshLambertMaterial({ color: 0xd4a373 }));
sToolBar.position.set(0, -0.04, 0.14); sToolBar.rotation.x = Math.PI / 2.2;
const sToolHead = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.045, 0.05), new THREE.MeshLambertMaterial({ color: 0x94a3b8 }));
sToolHead.position.set(0, -0.04, 0.28);
stickTool.add(sToolBar, sToolHead); stickTool.visible = false; SB.wristR.add(stickTool);

SB.hipL = new THREE.Group(); SB.hipL.position.set(-0.11, -0.02, 0); SB.pelvis.add(SB.hipL);
SB.hipL.add(makeSphereJoint(0.044), makeStickRod(0.17, 0.025));
SB.kneeL = new THREE.Group(); SB.kneeL.position.set(0, -0.17, 0); SB.hipL.add(SB.kneeL);
SB.kneeL.add(makeSphereJoint(0.040), makeStickRod(0.16, 0.022));
SB.ankleL = new THREE.Group(); SB.ankleL.position.set(0, -0.16, 0); SB.kneeL.add(SB.ankleL);
SB.ankleL.add(makeSphereJoint(0.034));
const stickFootL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.15), matStickFrame); stickFootL.position.set(0, -0.02, 0.03); SB.ankleL.add(stickFootL);

SB.hipR = new THREE.Group(); SB.hipR.position.set(0.11, -0.02, 0); SB.pelvis.add(SB.hipR);
SB.hipR.add(makeSphereJoint(0.044), makeStickRod(0.17, 0.025));
SB.kneeR = new THREE.Group(); SB.kneeR.position.set(0, -0.17, 0); SB.hipR.add(SB.kneeR);
SB.kneeR.add(makeSphereJoint(0.040), makeStickRod(0.16, 0.022));
SB.ankleR = new THREE.Group(); SB.ankleR.position.set(0, -0.16, 0); SB.kneeR.add(SB.ankleR);
SB.ankleR.add(makeSphereJoint(0.034));
const stickFootR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.15), matStickFrame); stickFootR.position.set(0, -0.02, 0.03); SB.ankleR.add(stickFootR);

// C. 🧰 両手で抱えて運ぶ空の宝箱ビジュアル
const carriedChestRig = new THREE.Group();
{
  const cWoodMat = new THREE.MeshLambertMaterial({ color: 0x92400e });
  const cLidMat  = new THREE.MeshLambertMaterial({ color: 0xb45309 });
  const cGoldMat = new THREE.MeshLambertMaterial({ color: 0xfacc15 });

  const cBase = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.30, 0.42), cWoodMat);
  cBase.position.y = 0.15;
  const cLid = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.15, 0.44), cLidMat);
  cLid.position.y = 0.375;
  const cBandL = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.46, 0.45), cGoldMat);
  cBandL.position.set(-0.18, 0.23, 0);
  const cBandR = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.46, 0.45), cGoldMat);
  cBandR.position.set(0.18, 0.23, 0);
  const cClasp = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.105, 0.045), cGoldMat);
  cClasp.position.set(0, 0.28, 0.225);

  carriedChestRig.add(cBase, cLid, cBandL, cBandR, cClasp);
  carriedChestRig.position.set(0, 0.25, 0.36);
  carriedChestRig.visible = false;
  robotPoseGroup.add(carriedChestRig);
}

function updateCarriedChestVisual(bobY = 0) {
  const carrying = isRobotCarryingChest();
  carriedChestRig.visible = carrying;
  if (carrying) {
    carriedChestRig.position.set(0, 0.25 + bobY, 0.36);
  }
}

function getTargetCharacterWorldPos() {
  const VW = window.VoxelWorld;
  const AE = window.ActionEngine;
  const phys = (typeof window.getBodyPhysiqueState === 'function') ? window.getBodyPhysiqueState() : null;
  const bSpec = (phys && phys.bodySpec) ? phys.bodySpec : BODY_SPECS.slim1;
  const pos = (AE && typeof AE.getRobotPos === 'function') ? AE.getRobotPos() : { x: ROBOT.pos.x, y: ROBOT.pos.y, z: ROBOT.pos.z };
  const inWater = Boolean(AE && AE.state && AE.state.inWater);
  const onBuilding = !inWater && Boolean(AE && AE.state && AE.state.onBuilding);

  const rect = VW ? VW.getFootprintRect(pos.x, pos.z, bSpec.reqWidth) : { centerWX: 0, centerWZ: 0 };
  const groundY = inWater ? (pos.y * 0.20 - 0.10) : (pos.y * 0.20);

  return { x: rect.centerWX, y: groundY, z: rect.centerWZ, gridY: pos.y, inWater, onBuilding };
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
  const phys = (typeof window.getBodyPhysiqueState === 'function') ? window.getBodyPhysiqueState() : null;
  const sSpec = (phys && phys.sizeSpec) ? phys.sizeSpec : SIZE_SPECS.tiny;
  const bSpec = (phys && phys.bodySpec) ? phys.bodySpec : BODY_SPECS.slim1;
  const target = getTargetCharacterWorldPos();

  if (scheduledRevertEmotion && ROBOT.emotion !== scheduledRevertEmotion) clearEmotionRevertTimer();

  if (instant || !visualPosInitialized) {
    clearWalkAnimationState();
    clearEmotionRevertTimer();
    currentVisualPos.set(target.x, target.y, target.z);
    robotGroup.position.copy(currentVisualPos);
    robotGroup.rotation.y = ROBOT.rotY || 0;
    visualPosInitialized = true;
  }

  const isStick = (ROBOT.rigType === 'stick');
  stickRigGroup.visible = isStick;
  boxRigGroup.visible = !isStick;
  robotPoseGroup.scale.set(bSpec.scaleX, sSpec.scaleY, bSpec.scaleZ);
  updateCarriedChestVisual(0);

  if (!isWalkingSteps) {
    applyRobotPoseGroupTransform(ROBOT.posture, target.inWater, sSpec);
    syncRobotVisibility(null, 1);
    syncBalloonPosToWorld();
    updateReachableRangeVisual(false);
  }
  applyRobotBulbColor();
  updateDebugManualPadStatus();
  updateCommandAuditPanel();
  cameraDirty = true;
}

function applyActiveStepRigPose(t, st, traj) {
  const phaseTag = traj.phaseTag;
  const lu = traj.localU;
  const isStick = (ROBOT.rigType === 'stick');
  const hFactor = Math.max(0.75, 1.35 - (st.hRank || 1) * 0.12);
  const carrying = isRobotCarryingChest();

  boxTool.visible = false;
  stickTool.visible = false;

  if (phaseTag === 'swim' || phaseTag === 'land_approach' || phaseTag === 'water_settle') {
    updateCarriedChestVisual(0);
    const sw = Math.sin(t * 7.8);
    if (!isStick) {
      boxRigGroup.position.set(0, Math.sin(t * 3.5) * 0.025, 0);
      boxRigGroup.rotation.set(0, sw * 0.15, 0);
      boxHeadPivot.rotation.set(-Math.PI / 2.6, 0, 0);
      boxArmLPivot.rotation.set(-2.3 + sw * 0.65, 0, 0.35);
      boxArmRPivot.rotation.set(-2.3 - sw * 0.65, 0, -0.35);
      boxLegLPivot.rotation.set(-sw * 0.55, 0, 0);
      boxLegRPivot.rotation.set(sw * 0.55, 0, 0);
      return;
    }
    SB.pelvis.position.set(0, 0.38 + Math.sin(t * 3.5) * 0.025, 0);
    SB.pelvis.rotation.set(0, sw * 0.12, 0); SB.chest.rotation.set(0, sw * 0.18, 0);
    SB.neck.rotation.set(0, 0, 0); SB.head.rotation.set(-Math.PI / 2.5, 0, 0);
    SB.shoulderL.rotation.set(-2.45 + sw * 0.72, 0, 0.35); SB.elbowL.rotation.set(-0.35, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(-2.45 - sw * 0.72, 0, -0.35); SB.elbowR.rotation.set(-0.35, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    SB.hipL.rotation.set(-0.2 - sw * 0.55, 0, 0); SB.kneeL.rotation.set(0.35 + Math.max(0, sw) * 0.4, 0, 0); SB.ankleL.rotation.set(0, 0, 0);
    SB.hipR.rotation.set(-0.2 + sw * 0.55, 0, 0); SB.kneeR.rotation.set(0.35 + Math.max(0, -sw) * 0.4, 0, 0); SB.ankleR.rotation.set(0, 0, 0);
    return;
  }

  if (phaseTag === 'water_dive_out' || phaseTag === 'water_splash') {
    updateCarriedChestVisual(0);
    const reach = phaseTag === 'water_dive_out' ? smooth01(lu) : 1.0;
    if (!isStick) {
      boxRigGroup.position.set(0, 0, 0); boxRigGroup.rotation.set(0.18 * reach, 0, 0);
      boxHeadPivot.rotation.set(-0.45 * reach, 0, 0);
      boxArmLPivot.rotation.set(-2.6 * reach, 0, 0.22); boxArmRPivot.rotation.set(-2.6 * reach, 0, -0.22);
      boxLegLPivot.rotation.set(0.35 * reach, 0, 0); boxLegRPivot.rotation.set(0.25 * reach, 0, 0);
      return;
    }
    SB.pelvis.position.set(0, 0.38, 0); SB.pelvis.rotation.set(0.15 * reach, 0, 0); SB.chest.rotation.set(0.18 * reach, 0, 0);
    SB.neck.rotation.set(-0.25 * reach, 0, 0); SB.head.rotation.set(-0.35 * reach, 0, 0);
    SB.shoulderL.rotation.set(-2.7 * reach, 0, 0.20); SB.elbowL.rotation.set(-0.15, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(-2.7 * reach, 0, -0.20); SB.elbowR.rotation.set(-0.15, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    SB.hipL.rotation.set(0.25 * reach, 0, 0); SB.kneeL.rotation.set(0.20 * reach, 0, 0); SB.ankleL.rotation.set(0.20 * reach, 0, 0);
    SB.hipR.rotation.set(0.18 * reach, 0, 0); SB.kneeR.rotation.set(0.25 * reach, 0, 0); SB.ankleR.rotation.set(0.20 * reach, 0, 0);
    return;
  }

  if (phaseTag === 'climb_approach' || phaseTag === 'climb_pull' || phaseTag === 'climb_mantle') {
    updateCarriedChestVisual(0);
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
      boxLegLPivot.rotation.set(isPull ? (-0.65 - cyc * 0.40) : (-0.35 * mantleEase), 0, 0);
      boxLegRPivot.rotation.set(isPull ? (-0.65 + cyc * 0.40) : (-0.35 * mantleEase), 0, 0);
      return;
    }
    SB.pelvis.position.set(0, 0.38 - (isMantle ? 0.04 * mantleEase : 0.02), 0);
    SB.pelvis.rotation.set(0.12 * mantleEase, isPull ? cyc * 0.08 : 0, isPull ? cyc * 0.05 : 0);
    SB.chest.rotation.set(isPull ? 0.24 : (0.30 * mantleEase), isPull ? -cyc * 0.10 : 0, 0);
    SB.neck.rotation.set(isPull ? -0.18 : 0, 0, 0); SB.head.rotation.set(isPull ? -0.28 : (-0.12 * mantleEase), 0, 0);
    SB.shoulderL.rotation.set(isPull ? (-1.85 + cyc * 0.58) : (-1.15 * mantleEase), 0, 0.14);
    SB.elbowL.rotation.set(isPull ? (-0.55 - Math.max(0, cyc) * 0.45) : (-0.45 * mantleEase), 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(isPull ? (-1.85 - cyc * 0.58) : (-1.15 * mantleEase), 0, -0.14);
    SB.elbowR.rotation.set(isPull ? (-0.55 - Math.max(0, -cyc) * 0.45) : (-0.45 * mantleEase), 0, 0); SB.wristR.rotation.set(0, 0, 0);
    const legUpL = isPull ? (0.55 + Math.max(0, -cyc) * 0.55 * hFactor) : (0.45 * mantleEase);
    const legUpR = isPull ? (0.55 + Math.max(0, cyc) * 0.55 * hFactor) : (0.45 * mantleEase);
    SB.hipL.rotation.set(-legUpL, 0, 0); SB.kneeL.rotation.set(legUpL * 1.15, 0, 0); SB.ankleL.rotation.set(-0.25, 0, 0);
    SB.hipR.rotation.set(-legUpR, 0, 0); SB.kneeR.rotation.set(legUpR * 1.15, 0, 0); SB.ankleR.rotation.set(-0.25, 0, 0);
    return;
  }

  if (phaseTag === 'stairs_lift' || phaseTag === 'stairs_step') {
    updateCarriedChestVisual(0);
    const liftAmt = (phaseTag === 'stairs_lift' ? Math.sin(lu * Math.PI * 0.5) : (1 - lu)) * Math.min(1.0, 0.65 * hFactor);
    if (!isStick) {
      boxRigGroup.position.set(0, liftAmt * 0.03, 0); boxRigGroup.rotation.set(0.12, 0, liftAmt * 0.04);
      boxHeadPivot.rotation.set(-0.08, 0, 0);
      boxArmLPivot.rotation.set(-0.30 * liftAmt, 0, 0.08); boxArmRPivot.rotation.set(0.28 * liftAmt, 0, -0.08);
      boxLegLPivot.rotation.set(-0.78 * liftAmt, 0, 0); boxLegRPivot.rotation.set(0.24 * liftAmt, 0, 0);
      return;
    }
    SB.pelvis.position.set(0, 0.38 - 0.02 * (1 - liftAmt), 0);
    SB.pelvis.rotation.set(0.06, 0.05 * liftAmt, 0.03 * liftAmt); SB.chest.rotation.set(0.14, -0.05 * liftAmt, 0);
    SB.neck.rotation.set(-0.06, 0, 0); SB.head.rotation.set(-0.06, 0, 0);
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
      const squat = Math.sin(lu * Math.PI) * (isHigh ? 1.0 : 0.55);
      updateCarriedChestVisual(-0.07 * squat);
      if (!isStick) {
        boxRigGroup.position.set(0, -0.09 * squat, 0);
        boxRigGroup.rotation.set(0.26 * squat, 0, isHigh ? Math.sin(lu * Math.PI * 2) * 0.08 : 0);
        boxHeadPivot.rotation.set(-0.12 * squat, 0, 0);
        if (carrying) {
          boxArmLPivot.rotation.set(-1.35, 0, -0.14); boxArmRPivot.rotation.set(-1.35, 0, 0.14);
        } else {
          boxArmLPivot.rotation.set(-0.45 * squat, 0, 0.35 * squat); boxArmRPivot.rotation.set(-0.45 * squat, 0, -0.35 * squat);
        }
        boxLegLPivot.rotation.set(-0.55 * squat, 0, 0); boxLegRPivot.rotation.set(-0.55 * squat, 0, 0);
        return;
      }
      SB.pelvis.position.set(0, 0.38 - 0.11 * squat, 0);
      SB.pelvis.rotation.set(0.12 * squat, 0, isHigh ? Math.sin(lu * Math.PI * 2) * 0.06 : 0);
      SB.chest.rotation.set(0.28 * squat, 0, 0); SB.neck.rotation.set(-0.12 * squat, 0, 0); SB.head.rotation.set(-0.14 * squat, 0, 0);
      if (carrying) {
        SB.shoulderL.rotation.set(-1.15, 0, -0.10); SB.elbowL.rotation.set(-0.55, 0, 0); SB.wristL.rotation.set(0, 0, 0);
        SB.shoulderR.rotation.set(-1.15, 0, 0.10); SB.elbowR.rotation.set(-0.55, 0, 0); SB.wristR.rotation.set(0, 0, 0);
      } else {
        SB.shoulderL.rotation.set(-0.40 * squat, 0, 0.25 + 0.35 * squat); SB.elbowL.rotation.set(-0.55 * squat, 0, 0); SB.wristL.rotation.set(0, 0, 0);
        SB.shoulderR.rotation.set(-0.40 * squat, 0, -0.25 - 0.35 * squat); SB.elbowR.rotation.set(-0.55 * squat, 0, 0); SB.wristR.rotation.set(0, 0, 0);
      }
      SB.hipL.rotation.set(-0.85 * squat, 0, 0); SB.kneeL.rotation.set(1.45 * squat, 0, 0); SB.ankleL.rotation.set(-0.55 * squat, 0, 0);
      SB.hipR.rotation.set(-0.85 * squat, 0, 0); SB.kneeR.rotation.set(1.45 * squat, 0, 0); SB.ankleR.rotation.set(-0.55 * squat, 0, 0);
      return;
    }

    updateCarriedChestVisual(0);
    const spread = isAir ? (isHigh ? 1.05 : 0.72) : (0.35 * lu);
    const flail = (isHigh && isAir) ? Math.sin(t * 18) * 0.28 : 0;
    if (!isStick) {
      boxRigGroup.position.set(0, 0, 0); boxRigGroup.rotation.set(isAir ? -0.06 : 0.10, 0, flail * 0.25);
      boxHeadPivot.rotation.set(isAir ? 0.14 : 0.06, 0, 0);
      if (carrying) {
        boxArmLPivot.rotation.set(-1.35, 0, -0.14); boxArmRPivot.rotation.set(-1.35, 0, 0.14);
      } else {
        boxArmLPivot.rotation.set(-0.45 * spread + flail, 0, 0.75 * spread); boxArmRPivot.rotation.set(-0.45 * spread - flail, 0, -0.75 * spread);
      }
      boxLegLPivot.rotation.set(-0.32 * spread + flail * 0.5, 0, 0); boxLegRPivot.rotation.set(0.24 * spread - flail * 0.5, 0, 0);
      return;
    }
    SB.pelvis.position.set(0, 0.38, 0); SB.pelvis.rotation.set(isAir ? -0.05 : 0.08, 0, flail * 0.2);
    SB.chest.rotation.set(isAir ? 0.06 : 0.14, 0, 0); SB.neck.rotation.set(0.08, 0, 0); SB.head.rotation.set(0.14, 0, 0);
    if (carrying) {
      SB.shoulderL.rotation.set(-1.15, 0, -0.10); SB.elbowL.rotation.set(-0.55, 0, 0); SB.wristL.rotation.set(0, 0, 0);
      SB.shoulderR.rotation.set(-1.15, 0, 0.10); SB.elbowR.rotation.set(-0.55, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    } else {
      SB.shoulderL.rotation.set(-0.45 * spread + flail, 0, 0.85 * spread); SB.elbowL.rotation.set(-0.35, 0, 0); SB.wristL.rotation.set(0, 0, 0);
      SB.shoulderR.rotation.set(-0.45 * spread - flail, 0, -0.85 * spread); SB.elbowR.rotation.set(-0.35, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    }
    SB.hipL.rotation.set(-0.45 * spread + flail * 0.4, 0, 0); SB.kneeL.rotation.set(0.55 * spread, 0, 0); SB.ankleL.rotation.set(0.15, 0, 0);
    SB.hipR.rotation.set(0.18 * spread - flail * 0.4, 0, 0); SB.kneeR.rotation.set(0.35 * spread, 0, 0); SB.ankleR.rotation.set(0.15, 0, 0);
    return;
  }

  const useDistStride = (st.stepKind === 'flat' || st.stepKind === 'flat_curve');

  if (st.posture === 'crawl') {
    updateCarriedChestVisual(0);
    const cw = useDistStride ? Math.sin(walkStridePhase) : Math.sin(t * 5.8);
    if (!isStick) {
      boxRigGroup.position.set(0, cw * 0.015, 0); boxRigGroup.rotation.set(0, cw * 0.08, 0);
      boxHeadPivot.rotation.set(-Math.PI / 3, 0, 0);
      boxArmLPivot.rotation.set(-2.1 + cw * 0.35, 0, 0.15); boxArmRPivot.rotation.set(-2.1 - cw * 0.35, 0, -0.15);
      boxLegLPivot.rotation.set(-cw * 0.35, 0, 0); boxLegRPivot.rotation.set(cw * 0.35, 0, 0);
      return;
    }
    SB.pelvis.position.set(0, 0.38 + cw * 0.015, 0); SB.pelvis.rotation.set(0, 0, 0); SB.chest.rotation.set(0, cw * 0.10, 0);
    SB.neck.rotation.set(0, 0, 0); SB.head.rotation.set(-Math.PI / 2.8, 0, 0);
    SB.shoulderL.rotation.set(-2.1 + cw * 0.36, 0, 0.15); SB.elbowL.rotation.set(-0.65, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(-2.1 - cw * 0.36, 0, -0.15); SB.elbowR.rotation.set(-0.65, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    SB.hipL.rotation.set(-0.4 - cw * 0.32, 0, 0); SB.kneeL.rotation.set(0.75, 0, 0); SB.ankleL.rotation.set(0, 0, 0);
    SB.hipR.rotation.set(-0.4 + cw * 0.32, 0, 0); SB.kneeR.rotation.set(0.75, 0, 0); SB.ankleR.rotation.set(0, 0, 0);
    return;
  }

  const wSin = useDistStride ? Math.sin(walkStridePhase) : Math.sin(t * 6.4);
  const wBounce = Math.abs(wSin) * 0.018;
  const armSwing = wSin * 0.28;
  const legSwing = wSin * 0.40;
  updateCarriedChestVisual(wBounce);

  if (!isStick) {
    boxRigGroup.position.set(0, wBounce, 0); boxRigGroup.rotation.set(carrying ? 0.08 : 0.05, 0, wSin * 0.035);
    boxHeadPivot.rotation.set(-0.02, 0, -wSin * 0.025);
    if (carrying) {
      boxArmLPivot.rotation.set(-1.35, 0, -0.14);
      boxArmRPivot.rotation.set(-1.35, 0, 0.14);
    } else {
      boxArmLPivot.rotation.set(-armSwing, 0, 0.05);
      boxArmRPivot.rotation.set(armSwing, 0, -0.05);
    }
    boxLegLPivot.rotation.set(legSwing, 0, 0); boxLegRPivot.rotation.set(-legSwing, 0, 0);
    return;
  }
  SB.pelvis.position.set(0, 0.38 + wBounce, 0); SB.pelvis.rotation.set(0, wSin * 0.04, wSin * 0.03);
  SB.chest.rotation.set(carrying ? 0.08 : 0.06, -wSin * 0.05, -wSin * 0.02); SB.neck.rotation.set(-0.02, 0, 0); SB.head.rotation.set(-0.02, 0, -wSin * 0.02);
  if (carrying) {
    SB.shoulderL.rotation.set(-1.15, 0, -0.10); SB.elbowL.rotation.set(-0.55, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(-1.15, 0, 0.10); SB.elbowR.rotation.set(-0.55, 0, 0); SB.wristR.rotation.set(0, 0, 0);
  } else {
    SB.shoulderL.rotation.set(-armSwing, 0, 0.06); SB.elbowL.rotation.set(-0.22 - Math.max(0, armSwing) * 0.18, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(armSwing, 0, -0.06); SB.elbowR.rotation.set(-0.22 - Math.max(0, -armSwing) * 0.18, 0, 0); SB.wristR.rotation.set(0, 0, 0);
  }
  const kL = 0.10 + Math.max(0, -wSin) * 0.34;
  const kR = 0.10 + Math.max(0, wSin) * 0.34;
  SB.hipL.rotation.set(legSwing - 0.06, 0, 0); SB.kneeL.rotation.set(kL, 0, 0); SB.ankleL.rotation.set(-kL * 0.35, 0, 0);
  SB.hipR.rotation.set(-legSwing - 0.06, 0, 0); SB.kneeR.rotation.set(kR, 0, 0); SB.ankleR.rotation.set(-kR * 0.35, 0, 0);
}

function updateRobotUnifiedAnimation(t) {
  ensureLookFarPoseEntry();
  const dt = (lastAnimElapsedTime === null) ? 0.016 : Math.min(0.05, Math.max(0.001, t - lastAnimElapsedTime));
  lastAnimElapsedTime = t;
  updateWaterSplash(dt);
  updateBalloonBulbAnimation(t, dt, false);

  const phys = (typeof window.getBodyPhysiqueState === 'function') ? window.getBodyPhysiqueState() : null;
  const sSpec = (phys && phys.sizeSpec) ? phys.sizeSpec : SIZE_SPECS.tiny;
  const target = getTargetCharacterWorldPos();

  if (!visualPosInitialized) {
    currentVisualPos.set(target.x, target.y, target.z);
    robotGroup.position.copy(currentVisualPos);
    visualPosInitialized = true;
  }

  if (isWalkingSteps) {
    if (!activeStep) startNextQueuedStep();
    if (activeStep) {
      activeStep.elapsed += dt;
      const u = Math.min(1, activeStep.elapsed / Math.max(0.04, activeStep.duration));
      const traj = evaluateActiveStepTrajectory(activeStep, u, sSpec.scaleY);

      const prevVisX = currentVisualPos.x;
      const prevVisZ = currentVisualPos.z;
      currentVisualPos.set(traj.x, traj.y, traj.z);
      robotGroup.position.copy(currentVisualPos);

      if (activeStep.stepKind === 'flat' || activeStep.stepKind === 'flat_curve') {
        const movedHoriz = Math.hypot(traj.x - prevVisX, traj.z - prevVisZ);
        const radPerWorld = (activeStep.posture === 'crawl') ? STRIDE_RAD_PER_WORLD_CRAWL : STRIDE_RAD_PER_WORLD;
        if (!Number.isFinite(walkStridePhase)) walkStridePhase = 0;
        if (Number.isFinite(movedHoriz) && movedHoriz > 0 && movedHoriz < 1.0) {
          walkStridePhase = (walkStridePhase + movedHoriz * radPerWorld) % (Math.PI * 200);
        }
      }

      const desiredRotY = ((activeStep.stepKind === 'balloon_move' || activeStep.stepKind === 'flat_curve') && Number.isFinite(traj.curveRotY))
        ? traj.curveRotY
        : activeStep.rotY;
      let diffRot = desiredRotY - robotGroup.rotation.y;
      while (diffRot > Math.PI) diffRot -= Math.PI * 2;
      while (diffRot < -Math.PI) diffRot += Math.PI * 2;
      const walkTurnRate = (activeStep.stepKind === 'balloon_move') ? 10.5 : (activeStep.stepKind === 'flat_curve' ? 12.5 : 15.0);
      robotGroup.rotation.y += diffRot * (1 - Math.exp(-walkTurnRate * dt));

      if (activeStep.stepKind === 'balloon_move' && balloonMeshRoot) {
        balloonMeshRoot.position.set(traj.x, traj.y, traj.z);
        balloonMeshRoot.rotation.set(Number(traj.balloonTilt) || 0, robotGroup.rotation.y, 0);
      }

      currentPoseWaterBlend = traj.waterBlend;
      applyRobotPoseGroupBlend(currentPoseWaterBlend, sSpec);
      syncRobotVisibility(activeStep, u);
      updateRobotStatusBubble(t, sSpec);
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

  syncRobotVisibility(null, 1);
  syncBalloonPosToWorld();

  const dist = Math.abs(target.x - currentVisualPos.x) + Math.abs(target.y - currentVisualPos.y) + Math.abs(target.z - currentVisualPos.z);
  currentVisualPos.x += (target.x - currentVisualPos.x) * 0.16;
  currentVisualPos.y += (target.y - currentVisualPos.y) * 0.16;
  currentVisualPos.z += (target.z - currentVisualPos.z) * 0.16;
  if (dist > 0.002) cameraDirty = true;

  robotGroup.position.copy(currentVisualPos);
  applyRobotPoseGroupTransform(ROBOT.posture, target.inWater, sSpec);
  updateRobotStatusBubble(t, sSpec);

  let diffRot = (ROBOT.rotY || 0) - robotGroup.rotation.y;
  while (diffRot > Math.PI) diffRot -= Math.PI * 2;
  while (diffRot < -Math.PI) diffRot += Math.PI * 2;
  robotGroup.rotation.y += diffRot * (1 - Math.exp(-11.0 * dt));
  if (Math.abs(diffRot) > 0.0015) cameraDirty = true;

  const isSwim = (ROBOT.posture === 'swim' || ROBOT.posture === 'dive' || target.inWater);
  const isCrawl = (ROBOT.posture === 'crawl');
  const isSitPosture = (!isSwim && !isCrawl && ROBOT.posture === 'sit');
  const carrying = isRobotCarryingChest();

  // 発見確認時の腕差しポーズ（フェーズ1初回のみ発火・時間経過で自然体へ戻す）
  let isArmPointing = false;
  if (armPointAnim.active) {
    if ((performance.now() - armPointAnim.startedAt) < armPointAnim.durationMs) {
      isArmPointing = true;
    } else {
      clearArmPointAnim();
    }
  }

  const emoKey = POSE_TABLE[ROBOT.emotion] ? ROBOT.emotion : 'normal';
  const p = POSE_TABLE[emoKey];
  const eSpec = (typeof getExpressionSpec === 'function' ? getExpressionSpec(emoKey) : null) || { tool: false };
  const effStamina = (typeof window.getEffectiveAbility === 'function')
    ? Math.max(0, Math.min(200, Number(window.getEffectiveAbility('stamina')) || 0))
    : 0;
  const powFactor = 0.75 + (Math.min(100, effStamina) / 100) * 0.52;
  const phase = t * p.spd;
  const wave = Math.sin(phase), cosW = Math.cos(phase), absW = Math.abs(wave);

  let dy = 0, bodyRotX = p.bodyX, bodyRotY = 0, bodyRotZ = 0, headRotX = p.headX, headRotY = 0, headRotZ = 0;
  let armLDX = 0, armRDX = 0, armRDZ = 0, elRDX = 0, legLDX = 0, legRDX = 0;

  if (p.mode === 'breath') {
    const sway1 = Math.sin(t * 1.45), sway2 = Math.sin(t * 0.85), breath = (Math.sin(t * 2.1) + 1) * 0.5;
    dy = breath * 0.012;
    bodyRotX = Math.sin(t * 1.1) * 0.025; bodyRotY = sway2 * 0.055; bodyRotZ = sway1 * 0.048;
    headRotX = Math.sin(t * 1.05 + 0.5) * 0.03; headRotY = Math.sin(t * 0.72) * 0.095; headRotZ = -sway1 * 0.042;
    armLDX = sway1 * 0.075; armRDX = -sway1 * 0.075;
  } else if (p.mode === 'look_far') {
    const scan = Math.sin(t * 2.2);
    dy = (Math.sin(t * 2.0) + 1) * 0.004;
    bodyRotX = 0;
    bodyRotY = scan * 0.16;
    bodyRotZ = scan * 0.02;
    headRotX = -0.04 + Math.sin(t * 1.1) * 0.02;
    headRotY = scan * 0.52;
    headRotZ = -scan * 0.04;
    armLDX = scan * 0.06;
    armRDX = -scan * 0.06;
  } else if (p.mode === 'jump') {
    dy = absW * p.bounce * powFactor; bodyRotY = Math.sin(phase * 0.5) * 0.18;
    armLDX = wave * 0.25 * powFactor; armRDX = -wave * 0.25 * powFactor; legLDX = wave * 0.30; legRDX = -wave * 0.30;
  } else if (p.mode === 'stomp') {
    dy = absW * p.bounce * powFactor; bodyRotZ = wave * 0.08 * powFactor;
    armLDX = wave * 0.55 * powFactor; armRDX = -wave * 0.55 * powFactor;
    legLDX = Math.max(0, wave) * p.hipX * powFactor; legRDX = Math.max(0, -wave) * p.hipX * powFactor;
  } else if (p.mode === 'dance') {
    dy = absW * p.bounce; bodyRotZ = wave * 0.14; bodyRotY = Math.sin(phase * 0.5) * 0.25; headRotZ = -wave * 0.18;
    armLDX = wave * 0.35; armRDX = -wave * 0.35;
  } else if (p.mode === 'tremor') {
    dy = p.bounce; bodyRotZ = wave * 0.04; headRotY = wave * 0.12;
  } else if (p.mode === 'fan') {
    dy = p.bounce; elRDX = wave * 0.50; armRDX = wave * 0.35;
  } else if (p.mode === 'think') {
    headRotZ = wave * 0.22;
  } else if (p.mode === 'wave') {
    armRDZ = wave * 0.40; elRDX = wave * 0.30;
  } else if (p.mode === 'sleep' || p.mode === 'sit') {
    dy = p.bounce; headRotZ = wave * 0.08;
  } else if (p.mode === 'swing_v') {
    bodyRotY = wave * 0.20 * powFactor; armRDX = wave * 1.25 * powFactor; elRDX = Math.max(0, wave) * 0.65;
  } else if (p.mode === 'swing_h') {
    bodyRotY = wave * 0.45 * powFactor; armRDZ = wave * 0.75 * powFactor; armLDX = -wave * 0.35;
  } else if (p.mode === 'pickup') {
    const r = (wave + 1) * 0.5; dy = p.bounce * r; armLDX = p.shLX * r; armRDX = p.shRX * r;
  } else if (p.mode === 'carry') {
    dy = p.bounce + absW * 0.04; legLDX = wave * 0.40; legRDX = -wave * 0.40;
  } else if (p.mode === 'push') {
    armLDX = wave * 0.45 * powFactor; armRDX = -wave * 0.45 * powFactor; legLDX = wave * 0.35; legRDX = -wave * 0.35;
  } else if (p.mode === 'run') {
    const softRun = Math.sin(t * 9.0);
    dy = Math.abs(softRun) * 0.03; armLDX = softRun * 0.45; armRDX = -softRun * 0.45; legLDX = -softRun * 0.52; legRDX = softRun * 0.52;
  } else if (p.mode === 'peek') {
    headRotY = wave * 0.45; bodyRotY = wave * 0.20;
  } else if (p.mode === 'struggle') {
    dy = absW * p.bounce * powFactor; bodyRotY = Math.sin(phase * 0.7) * 0.35; bodyRotZ = cosW * 0.16; headRotZ = wave * 0.28;
    armLDX = wave * 0.95 * powFactor; armRDX = cosW * 0.95 * powFactor; legLDX = cosW * 0.85; legRDX = -wave * 0.85;
  }

  updateCarriedChestVisual(carrying ? Math.max(-0.04, dy) : 0);

  if (ROBOT.rigType !== 'stick') {
    boxTool.visible = !carrying && !isArmPointing && Boolean(eSpec.tool);
    boxLegLPivot.position.y = 0.15; boxLegRPivot.position.y = 0.15;
    if (isSwim) {
      const sw = Math.sin(t * 4.5);
      boxRigGroup.position.set(0, Math.sin(t * 2.6) * 0.03, 0); boxRigGroup.rotation.set(0, sw * 0.10, 0);
      boxHeadPivot.rotation.set(-Math.PI / 2.6, 0, 0);
      boxArmLPivot.rotation.set(-2.2 + sw * 0.35, 0, 0.35); boxArmRPivot.rotation.set(-2.2 - sw * 0.35, 0, -0.35);
      boxLegLPivot.rotation.set(-sw * 0.35, 0, 0); boxLegRPivot.rotation.set(sw * 0.35, 0, 0);
      return;
    }
    if (isCrawl) {
      const cw = Math.sin(t * 1.6) * 0.16;
      boxRigGroup.position.set(0, cw * 0.015, 0); boxRigGroup.rotation.set(0, cw * 0.06, 0);
      boxHeadPivot.rotation.set(-Math.PI / 3, Math.sin(t * 0.9) * 0.08, 0);
      boxArmLPivot.rotation.set(-2.1 + cw * 0.25, 0, 0.15); boxArmRPivot.rotation.set(-2.1 - cw * 0.25, 0, -0.15);
      boxLegLPivot.rotation.set(-cw * 0.25, 0, 0); boxLegRPivot.rotation.set(cw * 0.25, 0, 0);
      return;
    }
    if (isSitPosture) {
      boxRigGroup.position.set(0, -0.11 + Math.max(0, dy * 0.35), 0);
      boxRigGroup.rotation.set(Math.max(0.08, bodyRotX * 0.4), isArmPointing ? -0.10 : bodyRotY, bodyRotZ);
      boxHeadPivot.rotation.set(isArmPointing ? (-0.05 + Math.sin(t * 5.0) * 0.04) : headRotX, headRotY, headRotZ);
      if (isArmPointing && !carrying) {
        boxArmLPivot.rotation.set(0.14, 0, 0.14);
        boxArmRPivot.rotation.set(-Math.PI / 2 + Math.sin(t * 4.2) * 0.04, 0, -0.04);
      } else {
        boxArmLPivot.rotation.set((p.mode === 'breath' || p.mode === 'look_far') ? (-0.35 + armLDX * 0.5) : (p.shLX + armLDX), 0, p.shLZ);
        boxArmRPivot.rotation.set((p.mode === 'breath' || p.mode === 'look_far') ? (-0.35 + armRDX * 0.5) : (p.shRX + armRDX), 0, p.shRZ + armRDZ);
      }
      boxLegLPivot.rotation.set(-1.35, 0, 0); boxLegRPivot.rotation.set(-1.35, 0, 0);
      return;
    }
    if (isArmPointing && !carrying) {
      const nod = Math.sin(t * 5.2) * 0.045;
      boxRigGroup.position.set(0, Math.max(0, dy * 0.5), 0);
      boxRigGroup.rotation.set(0.06, -0.12, 0);
      boxHeadPivot.rotation.set(-0.05 + nod, 0.08, 0);
      boxArmLPivot.rotation.set(0.18, 0, 0.16);
      boxArmRPivot.rotation.set(-Math.PI / 2 + Math.sin(t * 4.2) * 0.04, 0, -0.04);
      boxLegLPivot.rotation.set(0.06, 0, 0); boxLegRPivot.rotation.set(-0.06, 0, 0);
      return;
    }
    boxRigGroup.position.set(0, Math.max(-0.09, dy), 0);
    boxRigGroup.rotation.set(carrying ? 0.05 : (bodyRotX * 0.5), bodyRotY, bodyRotZ);
    boxHeadPivot.rotation.set(headRotX, headRotY, headRotZ);
    if (carrying) {
      boxArmLPivot.rotation.set(-1.35, 0, -0.14);
      boxArmRPivot.rotation.set(-1.35, 0, 0.14);
    } else {
      boxArmLPivot.rotation.set(p.shLX + armLDX, 0, p.shLZ);
      boxArmRPivot.rotation.set(p.shRX + armRDX, 0, p.shRZ + armRDZ);
    }
    boxLegLPivot.rotation.set(p.mode === 'stomp' ? legLDX : (p.hipX * 0.7 + legLDX), 0, 0);
    boxLegRPivot.rotation.set(p.mode === 'stomp' ? legRDX : (p.hipX * 0.7 + legRDX), 0, 0);
    return;
  }

  stickTool.visible = !carrying && !isArmPointing && Boolean(eSpec.tool);
  if (isSwim) {
    const sw = Math.sin(t * 4.5);
    SB.pelvis.position.set(0, 0.38 + Math.sin(t * 2.6) * 0.03, 0);
    SB.pelvis.rotation.set(0, sw * 0.08, 0); SB.chest.rotation.set(0, sw * 0.12, 0);
    SB.neck.rotation.set(0, 0, 0); SB.head.rotation.set(-Math.PI / 2.5, 0, 0);
    SB.shoulderL.rotation.set(-2.35 + sw * 0.42, 0, 0.35); SB.elbowL.rotation.set(-0.35, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(-2.35 - sw * 0.42, 0, -0.35); SB.elbowR.rotation.set(-0.35, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    SB.hipL.rotation.set(-0.2 - sw * 0.35, 0, 0); SB.kneeL.rotation.set(0.35 + Math.max(0, sw) * 0.25, 0, 0); SB.ankleL.rotation.set(0, 0, 0);
    SB.hipR.rotation.set(-0.2 + sw * 0.35, 0, 0); SB.kneeR.rotation.set(0.35 + Math.max(0, -sw) * 0.25, 0, 0); SB.ankleR.rotation.set(0, 0, 0);
    return;
  }
  if (isCrawl) {
    const cw = Math.sin(t * 1.6) * 0.16;
    SB.pelvis.position.set(0, 0.38 + cw * 0.015, 0); SB.pelvis.rotation.set(0, 0, 0); SB.chest.rotation.set(0, cw * 0.08, 0);
    SB.neck.rotation.set(0, 0, 0); SB.head.rotation.set(-Math.PI / 2.8, Math.sin(t * 0.8) * 0.10, 0);
    SB.shoulderL.rotation.set(-2.1 + cw * 0.24, 0, 0.15); SB.elbowL.rotation.set(-0.65, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(-2.1 - cw * 0.24, 0, -0.15); SB.elbowR.rotation.set(-0.65, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    SB.hipL.rotation.set(-0.4 - cw * 0.22, 0, 0); SB.kneeL.rotation.set(0.75, 0, 0); SB.ankleL.rotation.set(0, 0, 0);
    SB.hipR.rotation.set(-0.4 + cw * 0.22, 0, 0); SB.kneeR.rotation.set(0.75, 0, 0); SB.ankleR.rotation.set(0, 0, 0);
    return;
  }
  if (isSitPosture) {
    SB.pelvis.position.set(0, 0.27 + Math.max(0, dy * 0.4), 0);
    SB.pelvis.rotation.set(0, bodyRotY * 0.4, bodyRotZ * 0.5);
    SB.chest.rotation.set(Math.max(0.08, bodyRotX), isArmPointing ? -0.12 : (bodyRotY * 0.6), bodyRotZ * 0.5);
    SB.neck.rotation.set(headRotX * 0.4, 0, 0); SB.head.rotation.set(isArmPointing ? (-0.05 + Math.sin(t * 5.0) * 0.04) : (headRotX * 0.6), isArmPointing ? 0.08 : headRotY, headRotZ);
    if (isArmPointing && !carrying) {
      SB.shoulderL.rotation.set(0.14, 0, 0.14); SB.elbowL.rotation.set(-0.24, 0, 0);
      SB.shoulderR.rotation.set(-Math.PI / 2 + Math.sin(t * 4.2) * 0.04, 0, -0.04); SB.elbowR.rotation.set(-0.04, 0, 0);
    } else if (p.mode === 'breath' || p.mode === 'look_far') {
      SB.shoulderL.rotation.set(-0.35 + armLDX * 0.5, 0, 0.10); SB.elbowL.rotation.set(-0.65, 0, 0);
      SB.shoulderR.rotation.set(-0.35 + armRDX * 0.5, 0, -0.10); SB.elbowR.rotation.set(-0.65, 0, 0);
    } else {
      SB.shoulderL.rotation.set(p.shLX + armLDX, 0, p.shLZ); SB.elbowL.rotation.set(p.elLX, 0, 0);
      SB.shoulderR.rotation.set(p.shRX + armRDX, 0, p.shRZ + armRDZ); SB.elbowR.rotation.set(p.elRX + elRDX, 0, 0);
    }
    SB.wristL.rotation.set(0, 0, 0); SB.wristR.rotation.set(0, 0, isArmPointing ? 0 : (armRDZ * 0.5));
    SB.hipL.rotation.set(-1.40, 0, 0); SB.kneeL.rotation.set(0.85, 0, 0); SB.ankleL.rotation.set(0.20, 0, 0);
    SB.hipR.rotation.set(-1.40, 0, 0); SB.kneeR.rotation.set(0.85, 0, 0); SB.ankleR.rotation.set(0.20, 0, 0);
    return;
  }

  if (isArmPointing && !carrying) {
    const nod = Math.sin(t * 5.2) * 0.045;
    SB.pelvis.position.set(0, 0.38 + Math.max(0, dy * 0.5), 0);
    SB.pelvis.rotation.set(0, -0.06, 0);
    SB.chest.rotation.set(0.06, -0.14, 0);
    SB.neck.rotation.set(-0.02, 0.06, 0);
    SB.head.rotation.set(-0.05 + nod, 0.12, 0);
    SB.shoulderL.rotation.set(0.16, 0, 0.14); SB.elbowL.rotation.set(-0.22, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(-Math.PI / 2 + Math.sin(t * 4.2) * 0.04, 0, -0.04); SB.elbowR.rotation.set(-0.04, 0, 0); SB.wristR.rotation.set(0, 0, 0);
    SB.hipL.rotation.set(0.08, 0, 0); SB.kneeL.rotation.set(0.08, 0, 0); SB.ankleL.rotation.set(0, 0, 0);
    SB.hipR.rotation.set(-0.08, 0, 0); SB.kneeR.rotation.set(0.12, 0, 0); SB.ankleR.rotation.set(0, 0, 0);
    return;
  }

  SB.pelvis.position.set(0, 0.38 + dy, 0);
  SB.pelvis.rotation.set(0, bodyRotY * 0.4, bodyRotZ * 0.5);
  SB.chest.rotation.set(carrying ? 0.06 : bodyRotX, bodyRotY * 0.6, bodyRotZ * 0.5);
  SB.neck.rotation.set(headRotX * 0.4, 0, 0); SB.head.rotation.set(headRotX * 0.6, headRotY, headRotZ);
  if (carrying) {
    SB.shoulderL.rotation.set(-1.15, 0, -0.10); SB.elbowL.rotation.set(-0.55, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(-1.15, 0, 0.10); SB.elbowR.rotation.set(-0.55, 0, 0); SB.wristR.rotation.set(0, 0, 0);
  } else {
    SB.shoulderL.rotation.set(p.shLX + armLDX, 0, p.shLZ); SB.elbowL.rotation.set(p.elLX, 0, 0); SB.wristL.rotation.set(0, 0, 0);
    SB.shoulderR.rotation.set(p.shRX + armRDX, 0, p.shRZ + armRDZ); SB.elbowR.rotation.set(p.elRX + elRDX, 0, 0); SB.wristR.rotation.set(0, 0, armRDZ * 0.5);
  }

  const hL = (p.mode === 'stomp' ? legLDX : (p.hipX + legLDX));
  const hR = (p.mode === 'stomp' ? legRDX : (p.hipX + legRDX));
  const kL = (p.mode === 'stomp' ? (-legLDX * 1.4) : (p.kneeX + Math.max(0, -legLDX)));
  const kR = (p.mode === 'stomp' ? (-legRDX * 1.4) : (p.kneeX + Math.max(0, -legRDX)));
  SB.hipL.rotation.set(hL, 0, 0); SB.kneeL.rotation.set(kL, 0, 0); SB.ankleL.rotation.set(-kL * 0.35, 0, 0);
  SB.hipR.rotation.set(hR, 0, 0); SB.kneeR.rotation.set(kR, 0, 0); SB.ankleR.rotation.set(-kR * 0.35, 0, 0);
}

// ============================================================================
// 【カメラ描画制御・地上/地下プレイ用＆制作用選択モーダル・施設タップ】
// ============================================================================
let camTheta = Math.PI / 4, camPhi = 0.95, camRadius = 9.8, isDragging = false, prevPointer = { x: 0, y: 0 }, cameraDirty = true;
let activePointers = new Map();
let prevPinchDist = null;
let pendingCameraModalTarget = 'ground';

const facilityRaycaster = new THREE.Raycaster();
const facilityPointerNdc = new THREE.Vector2();
let tapCandidate = null;

function ensureCameraModeModalUI() {
  if (document.getElementById('modal-camera-variant')) return;

  const overlay = document.createElement('div');
  overlay.id = 'modal-camera-variant';
  overlay.style.cssText = [
    'display:none;',
    'position:fixed;',
    'inset:0;',
    'z-index:2200;',
    'background:rgba(15,23,42,0.58);',
    'align-items:center;',
    'justify-content:center;',
    'padding:16px;',
    'box-sizing:border-box;',
    'font-family:sans-serif;'
  ].join('');

  const card = document.createElement('div');
  card.style.cssText = [
    'width:100%;',
    'max-width:300px;',
    'background:#ffffff;',
    'color:#0f172a;',
    'border-radius:16px;',
    'padding:18px 16px 14px;',
    'box-shadow:0 16px 40px rgba(0,0,0,0.35);',
    'display:flex;',
    'flex-direction:column;',
    'gap:10px;',
    'box-sizing:border-box;'
  ].join('');

  const titleEl = document.createElement('div');
  titleEl.id = 'camera-variant-title';
  titleEl.style.cssText = 'font-size:15px;font-weight:800;text-align:center;color:#0f172a;';
  titleEl.textContent = '地上カメラの表示モード';

  const descEl = document.createElement('div');
  descEl.id = 'camera-variant-desc';
  descEl.style.cssText = 'font-size:11.5px;color:#475569;text-align:center;line-height:1.45;';
  descEl.textContent = '制作用はAI認識済みの対象をゆっくり点滅（緑:1ターン到達&アクセス可 / 黄:未達 / 赤:ズレ・透視異常）';

  const playBtn = document.createElement('button');
  playBtn.type = 'button';
  playBtn.id = 'camera-variant-play-btn';
  playBtn.textContent = '🎮 プレイ用（通常表示）';
  playBtn.style.cssText = 'width:100%;padding:12px 10px;border:none;border-radius:11px;background:#2563eb;color:#ffffff;font-size:14px;font-weight:700;cursor:pointer;';
  playBtn.onclick = () => applyCameraModeSelection(pendingCameraModalTarget, 'play');

  const prodBtn = document.createElement('button');
  prodBtn.type = 'button';
  prodBtn.id = 'camera-variant-prod-btn';
  prodBtn.textContent = '🛠️ 制作用（AI認識・3色点滅）';
  prodBtn.style.cssText = 'width:100%;padding:12px 10px;border:none;border-radius:11px;background:#0f766e;color:#ffffff;font-size:14px;font-weight:700;cursor:pointer;';
  prodBtn.onclick = () => applyCameraModeSelection(pendingCameraModalTarget, 'production');

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.id = 'camera-variant-close-btn';
  closeBtn.textContent = '閉じる';
  closeBtn.style.cssText = 'width:100%;margin-top:4px;padding:10px;border:1px solid #cbd5e1;border-radius:10px;background:#f1f5f9;color:#334155;font-size:13px;font-weight:700;cursor:pointer;';
  closeBtn.onclick = () => closeCameraModeModal();

  card.append(titleEl, descEl, playBtn, prodBtn, closeBtn);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}

function openCameraModeModal(targetCam) {
  ensureCameraModeModalUI();
  pendingCameraModalTarget = (targetCam === 'underground') ? 'underground' : 'ground';
  const titleEl = document.getElementById('camera-variant-title');
  if (titleEl) {
    titleEl.textContent = (pendingCameraModalTarget === 'underground')
      ? '⛏️ 地下カメラの表示モード'
      : '🌌 地上カメラの表示モード';
  }
  const overlay = document.getElementById('modal-camera-variant');
  if (overlay) overlay.style.display = 'flex';
}

function closeCameraModeModal() {
  const overlay = document.getElementById('modal-camera-variant');
  if (overlay) overlay.style.display = 'none';
}

function applyCameraModeSelection(nextMode, variant = 'play') {
  closeCameraModeModal();
  manualCameraMode = nextMode;
  cameraViewVariant = (nextMode === 'ground' || nextMode === 'underground') ? variant : 'play';
  if (nextMode === 'ground') camPhi = 0.88;
  else if (nextMode === 'underground') camPhi = 1.45;
  else camPhi = 0.95;

  activePointers.clear();
  isDragging = false;
  tapCandidate = null;

  updateReachableRangeVisual(true, true);
  cameraDirty = true;
  updateEnvironmentAndUI();

  if (typeof showToast === 'function') {
    if (!nextMode) {
      showToast('🤖 追従カメラに戻しました');
    } else if (cameraViewVariant === 'production') {
      const AE = window.ActionEngine;
      const audit = (AE && typeof AE.getProductionCameraAuditData === 'function')
        ? AE.getProductionCameraAuditData(nextMode) : null;
      const list = (audit && Array.isArray(audit.entries)) ? audit.entries : [];
      const gCnt = list.filter(e => e.status === 'green').length;
      const yCnt = list.filter(e => e.status === 'yellow').length;
      const rCnt = list.filter(e => e.status === 'red').length;
      const label = nextMode === 'underground' ? '⛏️ 地下カメラ（制作用）' : '🌌 地上カメラ（制作用）';
      showToast(`${label} 🟢${gCnt} 🟡${yCnt} 🔴${rCnt}`);
    } else {
      showToast(nextMode === 'underground' ? '⛏️ 地下カメラ（プレイ用）' : '🌌 地上カメラ（プレイ用）');
    }
  }
}

function tryOpenFacilityByTap(clientX, clientY) {
  if (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen()) return false;
  if (!activeCamera || !renderer) return false;
  const rect = renderer.domElement.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return false;

  facilityPointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  facilityPointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  facilityRaycaster.setFromCamera(facilityPointerNdc, activeCamera);

  const hits = facilityRaycaster.intersectObjects([exchangeSpotGroup, storageSpotGroup, homeSpotGroup, balloonSpotGroup, chestGroup], true);
  for (let i = 0; i < hits.length; i++) {
    const ud = (hits[i].object && hits[i].object.userData) ? hits[i].object.userData : null;
    const kind = ud ? ud.facilityClick : null;
    if (kind === 'exchange' && typeof window.openExchangeModal === 'function') {
      window.openExchangeModal();
      return true;
    }
    if (kind === 'storage' && typeof window.openStorageModal === 'function') {
      window.openStorageModal();
      return true;
    }
    if (kind === 'home') {
      if (typeof showToast === 'function') {
        showToast('🏠 自分の家：中に入って眠ると5ターンで各+50回復、10ターンで各+100回復（体力・元気・充実）');
      }
      return true;
    }
    if (kind === 'balloon') {
      if (typeof showToast === 'function') {
        const bMax = (window.ActionEngine && typeof window.ActionEngine.getMoveLimits === 'function')
          ? window.ActionEngine.getMoveLimits().balloonMaxStep : 15;
        showToast(`🎈 気球：側面8方向から乗降・最大${bMax}マス(26方向＆target自動ルート)飛行・建物/宝箱の周囲1マスは着陸不可`);
      }
      return true;
    }
    if (kind === 'chest') {
      const VW = window.VoxelWorld;
      const chestId = ud.chestId || 'chest_ground_1';
      const ch = (VW && typeof VW.getChests === 'function')
        ? VW.getChests().find(c => c && c.id === chestId) : null;
      if (ch && (ch.opened || ch.inspected)) {
        if (typeof window.openChestModal === 'function') {
          window.openChestModal(ch.id);
        }
      } else if (typeof showToast === 'function') {
        showToast('🧰 キャラが宝箱の周囲8方向から調べると中身を見られるよ');
      }
      return true;
    }
  }
  return false;
}

// Step 10-A2：人間操作モード専用 3Dタップ移動・調査補助（AIモード・モーダル表示中・睡眠中・ロック中・タイトル表示中は完全無効）
function tryHumanTapWorldAction(clientX, clientY) {
  if (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen()) return false;
  if (typeof window.isHumanControlMode !== 'function' || !window.isHumanControlMode()) return false;
  if (typeof window.resolveHumanTapDecision !== 'function') return false;
  const core = window.AICommCore;
  if (!core || typeof core.executeTurnDecision !== 'function') return false;
  if (typeof core.isActionLocked === 'function' && core.isActionLocked()) return false;
  const modalOpen = Boolean(document.querySelector('.modal-overlay.active'));
  if (modalOpen) return false;
  if (!activeCamera || !renderer) return false;

  const VW = window.VoxelWorld;
  const AE = window.ActionEngine;
  if (!VW || !VW.CONST || !Number.isFinite(VW.CONST.SUB_SIZE)) return false;
  if (AE && AE.state && AE.state.sleepTurnsLeft > 0) return false;

  const rect = renderer.domElement.getBoundingClientRect();
  if (!rect || rect.width <= 0 || rect.height <= 0) return false;

  facilityPointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  facilityPointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  facilityRaycaster.setFromCamera(facilityPointerNdc, activeCamera);

  const subSize = VW.CONST.SUB_SIZE;
  const x0 = typeof VW.voxelToWorldX === 'function' ? VW.voxelToWorldX(0) : (-2 * subSize);
  const y0 = typeof VW.voxelToWorldY === 'function' ? VW.voxelToWorldY(0) : 0;
  const z0 = typeof VW.voxelToWorldZ === 'function' ? VW.voxelToWorldZ(0) : (-2 * subSize);
  const toVoxel = (pt) => ({
    x: Math.round((pt.x - x0) / subSize),
    y: Math.round((pt.y - y0) / subSize),
    z: Math.round((pt.z - z0) / subSize)
  });

  const isDescendantOf = (obj, parentGroup) => {
    let cur = obj;
    while (cur) {
      if (cur === parentGroup) return true;
      cur = cur.parent;
    }
    return false;
  };

  let tapInfo = null;
  const objHits = facilityRaycaster.intersectObjects(
    [entitiesGroup, natureObjectsGroup, aiStructuresGroup, itemGroup, placedSpringsGroup],
    true
  );
  if (objHits.length > 0) {
    const h = objHits[0];
    const v = toVoxel(h.point);
    if (isDescendantOf(h.object, entitiesGroup)) {
      const entList = (typeof VW.getEntities === 'function') ? VW.getEntities() : [];
      let best = null;
      let curObj = h.object;
      while (curObj && curObj !== entitiesGroup) {
        if (curObj.userData && curObj.userData.entityId) {
          best = entList.find(e => e && e.id === curObj.userData.entityId) || null;
          if (best) break;
        }
        curObj = curObj.parent;
      }
      if (!best && entList.length) {
        let bestD = 999;
        entList.forEach(e => {
          if (!e) return;
          const d = Math.hypot((e.x - v.x), (e.z - v.z));
          if (d < bestD && d <= 1.8) { bestD = d; best = e; }
        });
      }
      if (best) {
        tapInfo = { kind: 'entity', x: best.x, y: best.y, z: best.z, targetCode: best.code || '', targetName: best.name || '' };
      }
    } else if (isDescendantOf(h.object, natureObjectsGroup)) {
      const natList = (typeof VW.getNatureObjects === 'function') ? VW.getNatureObjects() : (Array.isArray(VW.natureObjects) ? VW.natureObjects : []);
      let best = (typeof VW.getNatureObjectAt === 'function') ? VW.getNatureObjectAt(v.x, v.y, v.z) : null;
      if (!best && natList.length) {
        let bestD = 999;
        natList.forEach(n => {
          if (!n) return;
          const d = Math.hypot((n.x - v.x), (n.z - v.z));
          if (d < bestD && d <= 1.8) { bestD = d; best = n; }
        });
      }
      if (best) {
        tapInfo = { kind: 'nature', x: best.x, y: best.y, z: best.z, targetCode: best.code || '', targetName: best.name || '' };
      }
    } else if (isDescendantOf(h.object, aiStructuresGroup)) {
      const stList = (typeof VW.getStructures === 'function') ? VW.getStructures() : (Array.isArray(VW.structures) ? VW.structures : []);
      let best = (typeof VW.getStructureAt === 'function') ? VW.getStructureAt(v.x, v.y, v.z) : null;
      if (!best && stList.length) {
        let bestD = 999;
        stList.forEach(s => {
          if (!s) return;
          const d = Math.hypot((s.x - v.x), (s.z - v.z));
          if (d < bestD && d <= 1.8) { bestD = d; best = s; }
        });
      }
      if (best) {
        tapInfo = { kind: 'structure', x: best.x, y: best.y, z: best.z, targetCode: best.code || '', targetName: best.name || '' };
      }
    } else if (isDescendantOf(h.object, itemGroup)) {
      const items = (typeof VW.getItems === 'function') ? VW.getItems() : (Array.isArray(VW.items) ? VW.items : []);
      let best = null;
      let bestD = 999;
      items.forEach(it => {
        if (!it) return;
        const d = Math.hypot((it.x - v.x), (it.z - v.z));
        if (d < bestD && d <= 1.5) { bestD = d; best = it; }
      });
      if (best) {
        tapInfo = { kind: 'item', x: best.x, y: best.y, z: best.z, targetName: best.name || best.id || '' };
      }
    } else if (isDescendantOf(h.object, placedSpringsGroup)) {
      const springs = (typeof VW.getSprings === 'function') ? VW.getSprings() : (Array.isArray(VW.springs) ? VW.springs : []);
      let best = null;
      let bestD = 999;
      springs.forEach(sp => {
        if (!sp) return;
        const d = Math.hypot((sp.x - v.x), (sp.z - v.z));
        if (d < bestD && d <= 1.8) { bestD = d; best = sp; }
      });
      if (best) {
        tapInfo = { kind: 'spring', x: best.x, y: best.y, z: best.z, targetName: '湧き水' };
      }
    }
  }

  if (!tapInfo) {
    const groundHits = facilityRaycaster.intersectObjects([opaqueSubMesh, translucentSubMesh], false);
    if (groundHits.length > 0) {
      const v = toVoxel(groundHits[0].point);
      tapInfo = { kind: 'ground', x: v.x, y: v.y, z: v.z };
    }
  }

  if (!tapInfo) return false;
  const dec = window.resolveHumanTapDecision(tapInfo, { modalOpen });
  if (!dec) return false;
  core.executeTurnDecision(dec, { source: 'manual', skipThoughtPause: true });
  return true;
}

function syncCameraButtonsUI() {
  document.getElementById('cam-ground-btn').classList.toggle('cam-active', manualCameraMode === 'ground');
  document.getElementById('cam-ug-btn').classList.toggle('cam-active', manualCameraMode === 'underground');
  document.getElementById('cam-fpv-btn').classList.toggle('cam-active', manualCameraMode === 'robot');
}

function setVoxelRenderMode(sv, nextMode) {
  if (sv.mode === nextMode) return false;
  sv.mode = nextMode;
  voxelWorkMatrix.makeTranslation(sv.wx, sv.wy, sv.wz);
  if (nextMode === 'translucent') {
    opaqueSubMesh.setMatrixAt(sv.idx, zeroMatrix);
    translucentSubMesh.setMatrixAt(sv.idx, voxelWorkMatrix);
  } else {
    opaqueSubMesh.setMatrixAt(sv.idx, voxelWorkMatrix);
    translucentSubMesh.setMatrixAt(sv.idx, zeroMatrix);
  }
  return true;
}

function updateTransparencyAndOcclusion(modeType, refCamPos, focusX, focusY, focusZ) {
  let changed = false;

  if (modeType !== 'underground_fixed') {
    waterfallMesh.visible = true; seaMesh.visible = true;
    waterfallMat.opacity = 0.92; seaMat.opacity = 0.95;
    for (let i = 0; i < subVoxelsMeta.length; i++) {
      if (setVoxelRenderMode(subVoxelsMeta[i], 'opaque')) changed = true;
    }
    translucentSubMesh.visible = false;
    if (changed) {
      opaqueSubMesh.instanceMatrix.needsUpdate = true;
      translucentSubMesh.instanceMatrix.needsUpdate = true;
    }
    return;
  }

  waterfallMesh.visible = true; seaMesh.visible = true;
  waterfallMat.opacity = 0.22; seaMat.opacity = 0.26;

  const dirX = refCamPos.x - focusX, dirZ = refCamPos.z - focusZ;
  const lenXZ = Math.hypot(dirX, dirZ) || 1;
  const nx = dirX / lenXZ, nz = dirZ / lenXZ;
  let hasTranslucent = false;

  for (let i = 0; i < subVoxelsMeta.length; i++) {
    const sv = subVoxelsMeta[i];
    let nextMode = 'opaque';
    if (sv.y <= -3 && sv.isOuterWall) {
      const relX = sv.wx - focusX, relZ = sv.wz - focusZ;
      const dotFront = relX * nx + relZ * nz;
      if (dotFront > 0.25) {
        nextMode = 'translucent';
        hasTranslucent = true;
      }
    }
    if (setVoxelRenderMode(sv, nextMode)) changed = true;
  }

  translucentSubMesh.visible = hasTranslucent;
  if (changed) {
    opaqueSubMesh.instanceMatrix.needsUpdate = true;
    translucentSubMesh.instanceMatrix.needsUpdate = true;
  }
}

function updateAllCamerasTransform() {
  camRadius = Math.max(5.5, Math.min(20.0, camRadius));
  clampCamPhiForCurrentMode();

  const statusPanel = document.getElementById('status-panel');
  const phys = (typeof window.getBodyPhysiqueState === 'function') ? window.getBodyPhysiqueState() : null;
  const sSpec = (phys && phys.sizeSpec) ? phys.sizeSpec : SIZE_SPECS.tiny;

  if (manualCameraMode === 'robot') {
    robotGroup.visible = false;
    const insideId = getCurrentInsideBuildingId();
    const roomCenter = syncInteriorRoomVisual(true, insideId);

    const zb = getFpvZoomBoundsSafe();
    fpvZoomFactor = Math.max(zb.min, Math.min(zb.max, fpvZoomFactor));
    const curAspect = window.innerWidth / Math.max(1, window.innerHeight);
    const camMod = (window.AI_SYS && window.AI_SYS.camera) ? window.AI_SYS.camera : null;

    let baseFov;
    if (roomCenter) {
      baseFov = (roomCenter.interiorType === 'open_basket') ? 102 : 92;
    } else {
      baseFov = (camMod && typeof camMod.getUnifiedFpvBaseVFov === 'function')
        ? camMod.getUnifiedFpvBaseVFov(curAspect, ROBOT.posture)
        : (ROBOT.posture === 'crawl' ? 84 : 112);
    }
    const nextFov = Math.max(45, Math.min(130, baseFov * fpvZoomFactor));
    if (Math.abs(innerRobotCam.fov - nextFov) > 0.05) {
      innerRobotCam.fov = nextFov;
      innerRobotCam.updateProjectionMatrix();
    }

    const useLiveYaw = Boolean(
      !roomCenter
      || (roomCenter.interiorType === 'open_basket' && isWalkingSteps && activeStep && activeStep.stepKind === 'balloon_move')
    );
    const baseLookYaw = useLiveYaw
      ? robotGroup.rotation.y
      : (ROBOT.rotY || 0);
    const lookYaw = baseLookYaw + fpvYawOffset;
    const lookDirX = Math.sin(lookYaw), lookDirZ = Math.cos(lookYaw);

    let eyeX, eyeY, eyeZ;
    if (roomCenter) {
      eyeX = roomCenter.wx;
      eyeY = Number.isFinite(roomCenter.eyeY) ? roomCenter.eyeY : (roomCenter.wy + 0.095);
      eyeZ = roomCenter.wz;
    } else if (camMod && typeof camMod.getSafeEyePosition === 'function') {
      const eye = camMod.getSafeEyePosition(robotGroup.position.x, robotGroup.position.y, robotGroup.position.z);
      eyeX = eye.eyeX; eyeY = eye.eyeY; eyeZ = eye.eyeZ;
    } else {
      const eyeH = (ROBOT.posture === 'crawl')
        ? Math.max(0.11, Math.min(0.26, 0.08 + 0.18 * sSpec.scaleY))
        : Math.max(0.17, Math.min(0.84, 0.01 + 0.82 * sSpec.scaleY));
      eyeX = robotGroup.position.x; eyeY = robotGroup.position.y + eyeH; eyeZ = robotGroup.position.z;
    }

    innerRobotCam.position.set(eyeX, eyeY, eyeZ);
    innerRobotCam.lookAt(
      eyeX + 20 * Math.cos(fpvPitch) * lookDirX,
      eyeY + 20 * Math.sin(fpvPitch),
      eyeZ + 20 * Math.cos(fpvPitch) * lookDirZ
    );
    statusPanel.classList.toggle('sky-hidden', fpvPitch > 0.35);
    activeCamera = innerRobotCam;
    updateTransparencyAndOcclusion('robot_fpv', innerRobotCam.position, robotGroup.position.x, robotGroup.position.y, robotGroup.position.z);

  } else if (manualCameraMode === 'ground') {
    syncInteriorRoomVisual(false, null);
    syncRobotVisibility(activeStep, activeStep ? Math.min(1, activeStep.elapsed / Math.max(0.04, activeStep.duration)) : 1);
    statusPanel.classList.remove('sky-hidden');
    const titleOpenForGround = Boolean(typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen());
    const robotWY = (robotGroup && robotGroup.position && Number.isFinite(robotGroup.position.y)) ? robotGroup.position.y : 0;
    const highTargetOffset = (!titleOpenForGround && robotWY >= 1.6) ? Math.min(3.6, (robotWY - 1.2) * 0.85) : 0;
    const fixedDist = 14.8, centerTargetY = 0.8 + highTargetOffset;
    outerGroundCam.position.set(
      fixedDist * Math.sin(camPhi) * Math.sin(camTheta),
      centerTargetY + fixedDist * Math.cos(camPhi),
      fixedDist * Math.sin(camPhi) * Math.cos(camTheta)
    );
    outerGroundCam.lookAt(0, centerTargetY, 0);
    activeCamera = outerGroundCam;
    updateTransparencyAndOcclusion('ground_fixed', outerGroundCam.position, 0, centerTargetY, 0);

  } else if (manualCameraMode === 'underground') {
    syncInteriorRoomVisual(false, null);
    syncRobotVisibility(activeStep, activeStep ? Math.min(1, activeStep.elapsed / Math.max(0.04, activeStep.duration)) : 1);
    statusPanel.classList.remove('sky-hidden');
    const fixedUGDist = 13.5, ugCenterY = -2.6;
    const camY = Math.max(-6.2, Math.min(-0.65, ugCenterY + fixedUGDist * Math.cos(camPhi)));
    outerUnderCam.position.set(
      fixedUGDist * Math.sin(camPhi) * Math.sin(camTheta),
      camY,
      fixedUGDist * Math.sin(camPhi) * Math.cos(camTheta)
    );
    outerUnderCam.lookAt(0, -2.7, 0);
    activeCamera = outerUnderCam;
    updateTransparencyAndOcclusion('underground_fixed', outerUnderCam.position, 0, -2.7, 0);

  } else {
    syncInteriorRoomVisual(false, null);
    syncRobotVisibility(activeStep, activeStep ? Math.min(1, activeStep.elapsed / Math.max(0.04, activeStep.duration)) : 1);
    statusPanel.classList.remove('sky-hidden');
    const followDist = Math.max(4.5, Math.min(12.5, camRadius * 0.72));
    const tx = robotGroup.position.x;
    const ty = robotGroup.position.y + Math.max(0.15, (ROBOT.posture === 'crawl' ? 0.25 : 0.45) * sSpec.scaleY);
    const tz = robotGroup.position.z;

    let fcx = tx + followDist * Math.sin(camPhi) * Math.sin(camTheta);
    let fcy = ty + followDist * Math.cos(camPhi);
    let fcz = tz + followDist * Math.sin(camPhi) * Math.cos(camTheta);
    let lkx = tx, lky = ty, lkz = tz;
    if (observeCloseup.active) {
      // 観察アップ：キャラ正面の全身アップへ k でブレンド（終了時は上書きを外すだけで元の視点へ戻る）
      const k = computeObserveCloseupBlend(performance.now() - observeCloseup.startedAt, observeCloseup.totalMs);
      const h = Math.max(0.5, sSpec.scaleY);
      const yaw = robotGroup.rotation.y;
      const cd = h * 2.3 + 0.6;
      const cx = robotGroup.position.x + Math.sin(yaw) * cd;
      const cy = robotGroup.position.y + h * 0.65;
      const cz = robotGroup.position.z + Math.cos(yaw) * cd;
      const ly = robotGroup.position.y + h * 0.5;
      fcx += (cx - fcx) * k; fcy += (cy - fcy) * k; fcz += (cz - fcz) * k;
      lky += (ly - lky) * k;
    }
    followCam.position.set(fcx, fcy, fcz);
    followCam.lookAt(lkx, lky, lkz);
    activeCamera = followCam;
    updateTransparencyAndOcclusion('follow', followCam.position, tx, robotGroup.position.y, tz);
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
  healthFlashTimer = setTimeout(() => { box.classList.remove('health-hit-flash'); healthFlashTimer = null; }, 1350);
};

// ============================================================================
// 【回復時じりじりUP演出コントローラ（数値とバーを同期して段階表示）】
// ============================================================================
const RECOVERY_GAUGE_KEYS = ['health', 'thirst', 'hunger', 'energy', 'fulfillment'];
let gaugeVisualOverride = null;
let gaugeRecoverySeq = 0;
let gaugeRecoveryRafId = null;
let gaugeRecoveryTimerId = null;

function ensureGaugeRecoveryStyle() {
  if (document.getElementById('gauge-recovery-anim-style')) return;
  const st = document.createElement('style');
  st.id = 'gauge-recovery-anim-style';
  st.textContent = [
    '.gauge-recover-glow {',
    '  box-shadow: 0 0 0 2px #4ade80, 0 0 14px rgba(74, 222, 128, 0.82) !important;',
    '  background: rgba(34, 197, 94, 0.16) !important;',
    '  transition: box-shadow 0.22s ease, background 0.22s ease;',
    '}'
  ].join('\n');
  document.head.appendChild(st);
}

function clearGaugeRecoveryHighlightsAndTransitions() {
  RECOVERY_GAUGE_KEYS.forEach(key => {
    const box = document.getElementById(`gauge-box-${key}`);
    if (box) box.classList.remove('gauge-recover-glow');
    const bEl = document.getElementById(`bar-${key}`);
    if (bEl) bEl.style.transition = '';
  });
}

function cancelGaugeRecoveryAnimation() {
  gaugeRecoverySeq++;
  if (gaugeRecoveryRafId !== null) {
    cancelAnimationFrame(gaugeRecoveryRafId);
    gaugeRecoveryRafId = null;
  }
  if (gaugeRecoveryTimerId !== null) {
    clearTimeout(gaugeRecoveryTimerId);
    gaugeRecoveryTimerId = null;
  }
  gaugeVisualOverride = null;
  clearGaugeRecoveryHighlightsAndTransitions();
}
window.cancelGaugeRecoveryAnimation = cancelGaugeRecoveryAnimation;

window.setGaugeVisualOverride = function(overrideMap) {
  if (!overrideMap || typeof overrideMap !== 'object') {
    gaugeVisualOverride = null;
    clearGaugeRecoveryHighlightsAndTransitions();
    updateEnvironmentAndUI();
    return;
  }
  gaugeVisualOverride = Object.assign({}, overrideMap);
  updateEnvironmentAndUI();
};

window.animateGaugeRecovery = function(beforeGauges, afterGauges, opts = {}) {
  ensureGaugeRecoveryStyle();
  cancelGaugeRecoveryAnimation();

  if (!beforeGauges || !afterGauges) {
    updateEnvironmentAndUI();
    return Promise.resolve(false);
  }

  const risingKeys = [];
  let maxGain = 0;
  RECOVERY_GAUGE_KEYS.forEach(k => {
    const bv = Number(beforeGauges[k]);
    const av = Number(afterGauges[k]);
    if (Number.isFinite(bv) && Number.isFinite(av) && av > bv) {
      risingKeys.push(k);
      maxGain = Math.max(maxGain, av - bv);
    }
  });

  if (!risingKeys.length) {
    updateEnvironmentAndUI();
    return Promise.resolve(false);
  }

  const seq = ++gaugeRecoverySeq;
  const leadMs = Number.isFinite(opts.leadMs) ? Math.max(0, Number(opts.leadMs)) : 600;
  const autoRiseMs = (maxGain <= 5)
    ? 420
    : Math.max(850, Math.min(1150, 720 + maxGain * 7));
  const riseMs = Number.isFinite(opts.riseMs) ? Math.max(200, Number(opts.riseMs)) : autoRiseMs;
  const afterMs = Number.isFinite(opts.afterMs) ? Math.max(0, Number(opts.afterMs)) : 400;

  gaugeVisualOverride = {};
  RECOVERY_GAUGE_KEYS.forEach(k => {
    const bv = Number(beforeGauges[k]);
    const av = Number(afterGauges[k]);
    gaugeVisualOverride[k] = Number.isFinite(bv) ? bv : (Number.isFinite(av) ? av : 0);
  });
  updateEnvironmentAndUI();

  return new Promise(resolve => {
    const finishAnim = (completed) => {
      if (seq !== gaugeRecoverySeq) {
        resolve(false);
        return;
      }
      gaugeRecoveryRafId = null;
      gaugeRecoveryTimerId = null;
      gaugeVisualOverride = null;
      clearGaugeRecoveryHighlightsAndTransitions();
      updateEnvironmentAndUI();
      resolve(completed);
    };

    const startRisePhase = () => {
      if (seq !== gaugeRecoverySeq) {
        resolve(false);
        return;
      }
      risingKeys.forEach(k => {
        const box = document.getElementById(`gauge-box-${k}`);
        if (box) box.classList.add('gauge-recover-glow');
      });
      RECOVERY_GAUGE_KEYS.forEach(k => {
        const bEl = document.getElementById(`bar-${k}`);
        if (bEl) bEl.style.transition = 'none';
      });

      const startAt = performance.now();
      const tick = (now) => {
        if (seq !== gaugeRecoverySeq) {
          resolve(false);
          return;
        }
        const rawU = Math.min(1, (now - startAt) / riseMs);
        const eased = 1 - Math.pow(1 - rawU, 1.65);

        const nextOverride = {};
        RECOVERY_GAUGE_KEYS.forEach(k => {
          const bv = Number(beforeGauges[k]);
          const av = Number(afterGauges[k]);
          if (Number.isFinite(bv) && Number.isFinite(av)) {
            const curVal = bv + (av - bv) * eased;
            nextOverride[k] = (rawU >= 1) ? av : curVal;
          } else if (Number.isFinite(av)) {
            nextOverride[k] = av;
          }
        });
        gaugeVisualOverride = nextOverride;
        updateEnvironmentAndUI();

        if (rawU < 1) {
          gaugeRecoveryRafId = requestAnimationFrame(tick);
        } else {
          gaugeRecoveryRafId = null;
          gaugeRecoveryTimerId = setTimeout(() => finishAnim(true), afterMs);
        }
      };

      gaugeRecoveryRafId = requestAnimationFrame(tick);
    };

    if (leadMs > 0) {
      gaugeRecoveryTimerId = setTimeout(startRisePhase, leadMs);
    } else {
      startRisePhase();
    }
  });
};

function updateEnvironmentAndUI() {
  const st = life.getState();
  const hLevel = getRobotHeightLevel();

  function setSixGauge(key, rawVal) {
    const useVal = (gaugeVisualOverride && Number.isFinite(Number(gaugeVisualOverride[key])))
      ? Number(gaugeVisualOverride[key])
      : Number(rawVal);
    const clamped = Math.max(0, Math.min(100, Number.isFinite(useVal) ? useVal : 0));
    const displayInt = Math.round(clamped);

    const vEl = document.getElementById(`val-${key}`);
    const bEl = document.getElementById(`bar-${key}`);
    const sEl = document.getElementById(`stg-${key}`);
    const box = document.getElementById(`gauge-box-${key}`);
    const info = getGaugeStatusInfo(displayInt);
    if (vEl) vEl.innerText = displayInt;
    if (bEl) bEl.style.width = `${clamped.toFixed(2)}%`;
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
  if (expValEl) expValEl.innerText = st.totalExp;
  if (expBarEl) expBarEl.style.width = `${Math.min(100, (st.totalExp % 100))}%`;
  if (expStgEl) expStgEl.innerText = `当日+${st.expToday}`;

  const aeSt = (window.ActionEngine && window.ActionEngine.state) ? window.ActionEngine.state : null;
  const stageNo = Math.max(1, Math.floor(Number((aeSt && aeSt.stage) || 1)));
  const gemScore = Math.max(0, Math.floor(Number((aeSt && aeSt.gemScore) || 0)));
  const legacyOn = !(window.VoxelWorld && typeof window.VoxelWorld.isLegacyFacilitiesEnabled === 'function')
    || window.VoxelWorld.isLegacyFacilitiesEnabled();
  const cal = (typeof getCalendarInfo === 'function') ? getCalendarInfo(GAME_DAY, TIME_STEP) : null;
  const daysEl = document.getElementById('ui-days');
  if (daysEl) {
    if (!legacyOn && cal) {
      daysEl.innerText = `${cal.shortHeaderLabel} / ${GAME_DAY}日目`;
    } else if (cal) {
      daysEl.innerText = `${cal.seasonIcon} S${stageNo} ${cal.dateLabel}(${cal.seasonLabel}) ${cal.age}歳 💎${gemScore}点`;
    } else {
      daysEl.innerText = `🌱 S${stageNo} ${GAME_DAY}日目 💎${gemScore}点`;
    }
  }

  const tp = getTimePeriodInfo(TIME_STEP);
  const wInf = (typeof window.getWeatherInfo === 'function')
    ? window.getWeatherInfo()
    : { key: 'sunny', label: '晴れ', short: '晴', icon: '☀️' };
  const wKey = wInf.key || 'sunny';
  const starBoost = (hLevel >= 1 || manualCameraMode === 'robot' || manualCameraMode === 'ground') ? 0.25 : 0;
  const skyState = (typeof window.getSkyVisualState === 'function')
    ? window.getSkyVisualState({ starBoost })
    : null;

  if (skyState) {
    scene.background.setHex(skyState.skyHex);
    starMat.opacity = skyState.starOpacity;
    if (window.WORLD_LIGHTING && skyState.lighting) {
      window.WORLD_LIGHTING.setBaseLights(skyState.lighting);
    }
    syncCelestialVisualFromState(skyState);
  } else {
    let starOpacity = tp.starOpacity;
    if (starBoost > 0) starOpacity = Math.min(1.0, starOpacity + starBoost);
    if (wKey === 'cloudy') starOpacity *= 0.35;
    else if (wKey === 'rain') starOpacity *= 0.12;
    scene.background.setHex(computeWeatherSkyHex(tp.skyHex, wKey));
    starMat.opacity = starOpacity;
    if (window.WORLD_LIGHTING) {
      if (wKey === 'cloudy') {
        window.WORLD_LIGHTING.setBaseLights({ ambientColor: 0xe2e8f0, ambientIntensity: 0.74, keyIntensity: 0.12 });
      } else if (wKey === 'rain') {
        window.WORLD_LIGHTING.setBaseLights({ ambientColor: 0xcbd5e1, ambientIntensity: 0.66, keyIntensity: 0.08 });
      } else {
        window.WORLD_LIGHTING.resetBaseLights();
      }
    }
    syncCelestialVisualFromState(null);
  }
  syncRainVisibility();

  const timeEl = document.getElementById('ui-time');
  if (timeEl) {
    if (skyState && skyState.clockDisplayEnabled && skyState.clockText) {
      timeEl.innerText = `${wInf.icon}${wInf.short}｜${tp.short} ${skyState.clockText} (${TIME_STEP + 1}/${TURNS_PER_DAY})`;
    } else {
      timeEl.innerText = `${wInf.icon}${wInf.short}｜${tp.short} ${TIME_STEP + 1}/${TURNS_PER_DAY}`;
    }
  }
  const timeBtn = document.getElementById('debug-pad-time-btn');
  if (timeBtn) timeBtn.textContent = tp.label;
  const weatherBtn = document.getElementById('debug-pad-weather-btn');
  if (weatherBtn) weatherBtn.textContent = `${wInf.icon}${wInf.label}`;

  if (typeof window.syncNativeCompassHudUI === 'function') {
    window.syncNativeCompassHudUI();
  }
  updateDebugManualPadStatus();
  if (!isWalkingSteps && !deferRangeVisualUntilArrival) {
    updateReachableRangeVisual(false);
    updateCommandAuditPanel();
  }
}

// ============================================================================
// 【右端縦列アイコン：コマンド監査＆5ターン統合報告書(1ボタン化)＆裏エラー監視】
// ============================================================================
let selectedCommandAuditId = '';

function copyTextWithFallback(text) {
  const str = String(text || '');
  if (!str) return Promise.resolve(false);
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    return navigator.clipboard.writeText(str).then(() => true).catch(() => fallbackTextareaCopy(str));
  }
  return Promise.resolve(fallbackTextareaCopy(str));
}

function fallbackTextareaCopy(str) {
  try {
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, str.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return Boolean(ok);
  } catch (e) {
    return false;
  }
}

function getCapturedErrorsSafe() {
  if (typeof window.getCapturedRuntimeErrors === 'function') {
    const arr = window.getCapturedRuntimeErrors();
    return Array.isArray(arr) ? arr : [];
  }
  if (window.AICommCore && typeof window.AICommCore.getCapturedRuntimeErrors === 'function') {
    const arr = window.AICommCore.getCapturedRuntimeErrors();
    return Array.isArray(arr) ? arr : [];
  }
  return [];
}

function syncCommandAuditButtonAppearance() {
  const btn = document.getElementById('btn-command-audit');
  if (!btn) return;
  const errCount = getCapturedErrorsSafe().length;
  btn.classList.toggle('cam-active', commandAuditEnabled);
  if (errCount > 0) {
    btn.style.boxShadow = '0 0 0 3px #ef4444, 0 4px 12px rgba(239,68,68,0.45)';
    btn.title = `1ターン実行可能コマンド監査 / 💥裏エラー${errCount}件あり`;
  } else if (commandAuditEnabled) {
    btn.style.boxShadow = '0 0 0 2.5px #38bdf8, 0 4px 12px rgba(0,0,0,0.28)';
    btn.title = '1ターン実行可能コマンド監査 (ON)';
  } else {
    btn.style.boxShadow = '';
    btn.title = '1ターン実行可能コマンド監査 (ON/OFF)';
  }
}

function ensureCommandAuditUI() {
  if (!document.getElementById('btn-command-audit')) {
    const refBtn = document.getElementById('cam-fpv-btn') || document.getElementById('cam-ug-btn') || document.getElementById('diary-btn');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-command-audit';
    btn.title = '1ターン実行可能コマンド監査 (ON/OFF)';
    btn.textContent = '📋';

    if (refBtn && refBtn.parentElement) {
      const baseClasses = Array.from(refBtn.classList).filter(c => c !== 'cam-active');
      if (baseClasses.length) btn.className = baseClasses.join(' ');
      refBtn.parentElement.appendChild(btn);
    } else {
      btn.style.cssText = 'position:fixed;right:12px;top:378px;z-index:1150;width:44px;height:44px;border-radius:50%;border:2px solid #cbd5e1;background:rgba(255,255,255,0.92);font-size:20px;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,0.25);';
      document.body.appendChild(btn);
    }

    btn.onclick = () => {
      const next = !commandAuditEnabled;
      window.setCommandAuditEnabled(next);
      if (typeof showToast === 'function') {
        showToast(next ? '📋 コマンド監査＆5ターン統合報告書 ON' : '📋 コマンド監査 OFF');
      }
    };
  }

  if (!document.getElementById('command-audit-panel')) {
    const panel = document.createElement('div');
    panel.id = 'command-audit-panel';
    panel.style.cssText = [
      'display:none;',
      'position:fixed;',
      'left:calc((100vw - 72px) / 2);',
      'top:47%;',
      'transform:translate(-50%, -50%);',
      'z-index:1250;',
      'width:min(340px, calc(100vw - 82px));',
      'max-height:60vh;',
      'background:rgba(15,23,42,0.93);',
      'color:#f8fafc;',
      'border:1.5px solid rgba(125,211,252,0.65);',
      'border-radius:14px;',
      'backdrop-filter:blur(7px);',
      'box-shadow:0 14px 36px rgba(0,0,0,0.45);',
      'font-family:sans-serif;',
      'overflow:hidden;',
      'flex-direction:column;',
      'box-sizing:border-box;'
    ].join('');

    const header = document.createElement('div');
    header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;background:rgba(30,41,59,0.95);border-bottom:1px solid rgba(148,163,184,0.30);';

    const titleWrap = document.createElement('div');
    titleWrap.style.cssText = 'display:flex;flex-direction:column;gap:3px;min-width:0;';
    const titleTxt = document.createElement('div');
    titleTxt.textContent = '📋 実行可能コマンド監査';
    titleTxt.style.cssText = 'font-size:14px;font-weight:800;color:#e0f2fe;';
    const countsTxt = document.createElement('div');
    countsTxt.id = 'command-audit-counts';
    countsTxt.style.cssText = 'font-size:12.5px;font-weight:700;color:#cbd5e1;';
    countsTxt.textContent = '🟢0 🟡0 🔴0';
    titleWrap.append(titleTxt, countsTxt);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.style.cssText = 'background:rgba(255,255,255,0.16);color:#fff;border:none;border-radius:8px;width:30px;height:30px;font-size:17px;font-weight:700;cursor:pointer;flex-shrink:0;';
    closeBtn.onclick = () => window.setCommandAuditEnabled(false);
    header.append(titleWrap, closeBtn);

    // 裏エラー発生時のみ表示される赤バー
    const errBar = document.createElement('div');
    errBar.id = 'command-audit-error-bar';
    errBar.style.cssText = 'display:none;align-items:center;justify-content:space-between;gap:6px;padding:7px 10px;background:rgba(153,27,27,0.92);border-bottom:1px solid rgba(248,113,113,0.65);font-size:12px;color:#fee2e2;';
    const errText = document.createElement('span');
    errText.id = 'command-audit-error-text';
    errText.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700;';
    const errClearBtn = document.createElement('button');
    errClearBtn.type = 'button';
    errClearBtn.textContent = '消去';
    errClearBtn.style.cssText = 'background:rgba(255,255,255,0.18);color:#fff;border:none;border-radius:6px;padding:3px 7px;font-size:11px;font-weight:700;cursor:pointer;flex-shrink:0;';
    errClearBtn.onclick = () => {
      if (typeof window.clearCapturedRuntimeErrors === 'function') window.clearCapturedRuntimeErrors();
      updateCommandAuditPanel();
    };
    errBar.append(errText, errClearBtn);

    const listWrap = document.createElement('div');
    listWrap.id = 'command-audit-list';
    listWrap.style.cssText = 'overflow-y:auto;padding:8px 10px;display:flex;flex-direction:column;gap:6px;max-height:34vh;';

    const reasonBox = document.createElement('div');
    reasonBox.id = 'command-audit-reason';
    reasonBox.style.cssText = 'padding:9px 10px;background:rgba(2,6,23,0.72);border-top:1px solid rgba(148,163,184,0.28);font-size:12.5px;line-height:1.48;color:#e2e8f0;word-break:break-word;';
    reasonBox.textContent = '項目をタップすると判定理由を表示します';

    const footer = document.createElement('div');
    footer.style.cssText = 'padding:8px 10px 10px;border-top:1px solid rgba(148,163,184,0.28);background:rgba(15,23,42,0.96);';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.id = 'command-audit-copy-btn';
    copyBtn.textContent = '📋 5ターン統合報告書をコピペ';
    copyBtn.style.cssText = 'width:100%;padding:11px 10px;border:none;border-radius:10px;background:#2563eb;color:#ffffff;font-size:13.5px;font-weight:700;cursor:pointer;';
    copyBtn.onclick = () => {
      let txt = '';
      if (window.AICommCore && typeof window.AICommCore.buildIntegratedDebugReport === 'function') {
        txt = window.AICommCore.buildIntegratedDebugReport();
      } else if (typeof window.buildIntegratedDebugReport === 'function') {
        txt = window.buildIntegratedDebugReport();
      } else if (window.ActionEngine && typeof window.ActionEngine.buildCommandAuditCopyText === 'function') {
        txt = window.ActionEngine.buildCommandAuditCopyText();
      }
      if (!txt) {
        if (typeof showToast === 'function') showToast('⚠️ 報告書データがありません');
        return;
      }
      copyTextWithFallback(txt).then(ok => {
        if (typeof showToast === 'function') {
          showToast(ok ? '📋 5ターン統合報告書をコピーしました' : '⚠️ コピーに失敗しました');
        }
      });
    };
    footer.appendChild(copyBtn);

    panel.append(header, errBar, listWrap, reasonBox, footer);
    document.body.appendChild(panel);
  }
}

function syncCommandAuditVisibility() {
  ensureCommandAuditUI();
  syncCommandAuditButtonAppearance();
  const panel = document.getElementById('command-audit-panel');
  if (panel) {
    panel.style.display = commandAuditEnabled ? 'flex' : 'none';
  }
  if (commandAuditEnabled) {
    updateCommandAuditPanel();
  }
}

function updateCommandAuditPanel() {
  ensureCommandAuditUI();
  syncCommandAuditButtonAppearance();
  if (!commandAuditEnabled) return;

  const AE = window.ActionEngine;
  const countsEl = document.getElementById('command-audit-counts');
  const errBar = document.getElementById('command-audit-error-bar');
  const errText = document.getElementById('command-audit-error-text');
  const listEl = document.getElementById('command-audit-list');
  const reasonEl = document.getElementById('command-audit-reason');
  const copyBtn = document.getElementById('command-audit-copy-btn');
  if (!countsEl || !listEl || !reasonEl || !AE || typeof AE.getCommandAuditData !== 'function') return;

  const errs = getCapturedErrorsSafe();
  if (errBar && errText) {
    if (errs.length > 0) {
      const lastErr = errs[errs.length - 1];
      errBar.style.display = 'flex';
      errText.textContent = `💥 裏エラー${errs.length}件 (${lastErr.loc}: ${lastErr.msg})`;
    } else {
      errBar.style.display = 'none';
    }
  }

  const tmCount = (window.AICommCore && typeof window.AICommCore.getTimeMachineStatus === 'function')
    ? (window.AICommCore.getTimeMachineStatus().historyCount || 0) : 0;
  if (copyBtn) {
    const errSuffix = errs.length > 0 ? `・💥${errs.length}` : '';
    copyBtn.textContent = `📋 5ターン統合報告書をコピペ (履歴${tmCount}T${errSuffix})`;
    copyBtn.style.background = errs.length > 0 ? '#dc2626' : '#2563eb';
  }

  const data = AE.getCommandAuditData();
  const c = data.counts || { green: 0, yellow: 0, red: 0, total: 0 };
  const errTag = errs.length > 0 ? ` / 💥${errs.length}` : '';
  countsEl.textContent = `🟢${c.green} 🟡${c.yellow} 🔴${c.red}（計${c.total}件${errTag}）`;

  listEl.innerHTML = '';
  const items = Array.isArray(data.items) ? data.items : [];
  if (!items.length) {
    const empty = document.createElement('div');
    empty.style.cssText = 'font-size:13px;color:#94a3b8;padding:8px 4px;';
    empty.textContent = '現在1ターン実行可能なコマンドがありません';
    listEl.appendChild(empty);
    reasonEl.textContent = '実行可能なコマンドがありません';
    return;
  }

  const foundSelected = items.find(it => it.id === selectedCommandAuditId);
  if (!foundSelected) {
    const firstIssue = items.find(it => it.status === 'red') || items.find(it => it.status === 'yellow') || items[0];
    selectedCommandAuditId = firstIssue ? firstIssue.id : '';
  }

  const styleByStatus = {
    green:  { dot: '🟢', bg: 'rgba(34,197,94,0.18)',  border: 'rgba(74,222,128,0.58)',  tag: '正常' },
    yellow: { dot: '🟡', bg: 'rgba(250,204,21,0.20)', border: 'rgba(250,204,21,0.68)',  tag: '注意' },
    red:    { dot: '🔴', bg: 'rgba(239,68,68,0.26)',  border: 'rgba(248,113,113,0.88)', tag: 'バグ' }
  };

  items.forEach(it => {
    const st = styleByStatus[it.status] || styleByStatus.green;
    const isSel = (it.id === selectedCommandAuditId);
    const rowBtn = document.createElement('button');
    rowBtn.type = 'button';
    rowBtn.style.cssText = [
      'width:100%;',
      'display:flex;',
      'align-items:center;',
      'justify-content:space-between;',
      'gap:8px;',
      'padding:9px 10px;',
      `background:${st.bg};`,
      `border:${isSel ? '2px' : '1px'} solid ${isSel ? '#ffffff' : st.border};`,
      'border-radius:10px;',
      'color:#f8fafc;',
      'font-size:13.5px;',
      'font-weight:700;',
      'text-align:left;',
      'cursor:pointer;',
      'box-sizing:border-box;'
    ].join('');

    const leftSpan = document.createElement('span');
    leftSpan.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    leftSpan.textContent = `${st.dot} ${it.label}`;

    const rightSpan = document.createElement('span');
    rightSpan.style.cssText = 'font-size:12px;opacity:0.92;flex-shrink:0;';
    rightSpan.textContent = st.tag;

    rowBtn.append(leftSpan, rightSpan);
    rowBtn.onclick = () => {
      selectedCommandAuditId = it.id;
      updateCommandAuditPanel();
    };
    listEl.appendChild(rowBtn);
  });

  const activeItem = items.find(it => it.id === selectedCommandAuditId) || items[0];
  reasonEl.textContent = activeItem ? `[${activeItem.id}] ${activeItem.reason}` : '項目をタップすると判定理由を表示します';
}
window.updateCommandAuditPanel = updateCommandAuditPanel;

// ============================================================================
// 【設定ページのデバッグ可視化6種＋手動操作パッド（すべてデフォルトOFF）】
// ============================================================================
function createDebugSettingRow(id, titleText, descText, initialChecked, onChangeFn) {
  const row = document.createElement('div');
  row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;margin:6px 0;background:rgba(15,23,42,0.06);border:1px solid rgba(148,163,184,0.35);border-radius:10px;';

  const labelWrap = document.createElement('div');
  labelWrap.style.cssText = 'display:flex;flex-direction:column;gap:2px;';
  const title = document.createElement('span');
  title.textContent = titleText;
  title.style.cssText = 'font-size:12.5px;font-weight:700;color:#0f172a;';
  const desc = document.createElement('span');
  desc.textContent = descText;
  desc.style.cssText = 'font-size:10.5px;color:#475569;line-height:1.35;';
  labelWrap.appendChild(title);
  labelWrap.appendChild(desc);

  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.id = id;
  cb.checked = Boolean(initialChecked);
  cb.style.cssText = 'width:20px;height:20px;cursor:pointer;flex-shrink:0;';
  cb.addEventListener('change', () => onChangeFn(cb.checked));

  row.appendChild(labelWrap);
  row.appendChild(cb);
  return row;
}

function ensureDebugSettingsUI() {
  if (document.getElementById('debug-settings-block')) return;
  const modal = document.getElementById('modal-settings');
  if (!modal) return;

  const lims = (window.ActionEngine && typeof window.ActionEngine.getMoveLimits === 'function')
    ? window.ActionEngine.getMoveLimits()
    : { walkMaxStep: 5, balloonMaxStep: 15 };

  const block = document.createElement('div');
  block.id = 'debug-settings-block';
  block.style.cssText = 'margin:10px 0;';

  block.appendChild(createDebugSettingRow(
    'setting-debug-spatial-memory',
    '🧠 AIの空間記憶マップ表示（見た＝明 / 未確認＝暗霧）',
    'AIが見たマス:通常色 / 未確認:暗霧 / 紫枠＆柱:所定アクションで記憶した座標',
    spatialMemoryDebugEnabled,
    (v) => {
      window.setSpatialMemoryDebugEnabled(v);
      if (typeof showToast === 'function') {
        const mem = (window.ActionEngine && typeof window.ActionEngine.getSpatialMemoryDebugData === 'function')
          ? window.ActionEngine.getSpatialMemoryDebugData() : null;
        const cntTxt = (v && mem) ? `（記録:${mem.seenCount}/${mem.totalCount}マス・場所${mem.places.length}件）` : '';
        showToast(v ? `🧠 空間記憶マップ ON${cntTxt}` : '🧠 空間記憶マップ OFF');
      }
    }
  ));

  block.appendChild(createDebugSettingRow(
    'setting-debug-full-range',
    `🧭 1ターン${lims.walkMaxStep}マス 全範囲＆移動不可チェック`,
    `緑:移動可 / 水色:海着水 / 赤:${lims.walkMaxStep}マス圏内で制限・移動不可`,
    fullRangeDebugEnabled,
    (v) => { window.setFullRangeDebugEnabled(v); if (typeof showToast === 'function') showToast(v ? '🧭 全範囲チェック ON' : '🧭 全範囲チェック OFF'); }
  ));

  block.appendChild(createDebugSettingRow(
    'setting-debug-dig-range',
    '⛏️ 1ターン採掘範囲 3色チェック',
    '緑:掘れる＆AI選択可 / 黄:物理OKだがAI直接不可 / 赤:掘れない',
    digRangeDebugEnabled,
    (v) => { window.setDigRangeDebugEnabled(v); if (typeof showToast === 'function') showToast(v ? '⛏️ 採掘3色チェック ON' : '⛏️ 採掘3色チェック OFF'); }
  ));

  block.appendChild(createDebugSettingRow(
    'setting-debug-air-range',
    `🎈 気球・空中26方向 3色チェック（最大${lims.balloonMaxStep}マス・AIルート連動）`,
    '水色:水平＆上下 / 青緑:斜め上下弧 / 太白水:AIルート / 赤:接地・空き不足・着陸禁止',
    airRangeDebugEnabled,
    (v) => { window.setAirRangeDebugEnabled(v); if (typeof showToast === 'function') showToast(v ? '🎈 空中移動3色チェック ON' : '🎈 空中移動3色チェック OFF'); }
  ));

  block.appendChild(createDebugSettingRow(
    'setting-debug-fall-arc',
    '☄️ 落下弧ライン＆着地点ブロックチェック',
    '弧の1本ライン＋着地点（1マス=1m歩き落下基準・緑:0 / 黄:1〜80 / 赤:80超）',
    fallArcDebugEnabled,
    (v) => { window.setFallArcDebugEnabled(v); if (typeof showToast === 'function') showToast(v ? '☄️ 落下弧チェック ON' : '☄️ 落下弧チェック OFF'); }
  ));

  const initAuditOn = (typeof window.isTransferAuditDebugEnabled === 'function')
    ? window.isTransferAuditDebugEnabled()
    : false;
  block.appendChild(createDebugSettingRow(
    'setting-debug-transfer-audit',
    '📦 入出庫バグチェック（検算バー＆3D接続ライン）',
    '緑:一致 / 黄:正規ブロック・部分 / 赤:位置向き・総数・API送信ズレ異常',
    initAuditOn,
    (v) => {
      if (typeof window.setTransferAuditDebugEnabled === 'function') window.setTransferAuditDebugEnabled(v);
      if (typeof showToast === 'function') showToast(v ? '📦 入出庫バグチェック ON' : '📦 入出庫バグチェック OFF');
    }
  ));

  block.appendChild(createDebugSettingRow(
    'setting-debug-manual-pad',
    '🎮 デバッグ手動操作パッド（移動・状態再現テスト用）',
    '1手戻る・記憶・状態ショートカット（満タン/危険25/土5宝1）で繰り返しテスト可能',
    debugPadEnabled,
    (v) => { window.setDebugPadEnabled(v); if (typeof showToast === 'function') showToast(v ? '🎮 手動操作パッド ON' : '🎮 手動操作パッド OFF'); }
  ));

  const anchor = modal.querySelector('#setting-range-overlay, #setting-range-overlay-toggle, #setting-show-range, input[type="checkbox"]');
  if (anchor && anchor.parentElement && anchor.parentElement.parentElement) {
    anchor.parentElement.parentElement.insertBefore(block, anchor.parentElement.nextSibling);
    return;
  }
  const body = modal.querySelector('.modal-body, .modal-content') || modal;
  body.appendChild(block);
}

// --- デバッグ手動操作パッド（初期 display:none / 1手戻る・記憶・状態再現ショートカット3種） ---
let debugPadStepN = 1;
const DEBUG_PAD_MAX_UNDO = 20;
const debugPadUndoStack = [];
let debugPadCheckpoint = null;

function captureDebugSnapshot() {
  const VW = window.VoxelWorld;
  const AE = window.ActionEngine;
  const curWind = (typeof window.getWindState === 'function') ? window.getWindState() : { tier: 1, dir: null };
  const curHazard = (typeof window.getHazardState === 'function') ? window.getHazardState() : null;
  const curWeathering = (typeof window.getLastWeatheringState === 'function') ? window.getLastWeatheringState() : null;
  const snap = {
    gameDay: (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? GAME_DAY : 1,
    timeStep: (typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? TIME_STEP : 0,
    weather: (typeof window.getWeatherKey === 'function') ? window.getWeatherKey() : 'sunny',
    windTier: curWind.tier,
    windDir: curWind.dir,
    hazard: curHazard,
    lastWeathering: curWeathering,
    voxelState: (VW && typeof VW.exportState === 'function') ? VW.exportState() : null,
    actionState: (AE && typeof AE.exportState === 'function') ? AE.exportState() : null,
    robot: null,
    life: null
  };
  if (typeof ROBOT !== 'undefined' && ROBOT) {
    snap.robot = {
      pos: ROBOT.pos ? { x: ROBOT.pos.x, y: ROBOT.pos.y, z: ROBOT.pos.z } : { x: 2, y: 0, z: 2 },
      rotY: Number.isFinite(ROBOT.rotY) ? ROBOT.rotY : Math.PI,
      posture: ROBOT.posture || 'stand',
      emotion: ROBOT.emotion || 'normal',
      bulbEmotion: ROBOT.bulbEmotion || null,
      sleepTurnsLeft: Number(ROBOT.sleepTurnsLeft) || 0,
      isResting: Boolean(ROBOT.isResting),
      insideBuildingId: ROBOT.insideBuildingId || null,
      carriedChest: ROBOT.carriedChest ? JSON.parse(JSON.stringify(ROBOT.carriedChest)) : null,
      abilities: JSON.parse(JSON.stringify(typeof window.normalizeAbilityState === 'function' ? window.normalizeAbilityState(ROBOT.abilities) : (ROBOT.abilities || {}))),
      longTermMemo: Array.isArray(ROBOT.longTermMemo) ? JSON.parse(JSON.stringify(ROBOT.longTermMemo)) : []
    };
  }
  if (typeof life !== 'undefined' && life) {
    snap.life = {
      health: Number(life.health),
      thirst: Number(life.thirst),
      hunger: Number(life.hunger),
      energy: Number(life.energy),
      fulfillment: Number(life.fulfillment),
      expConfirmed: Number(life.expConfirmed) || 0,
      expToday: Number(life.expToday) || 0,
      isZone: Boolean(life.isZone)
    };
  }
  return snap;
}

function pushDebugUndoSnapshot(snap) {
  if (!snap) return;
  debugPadUndoStack.push(snap);
  while (debugPadUndoStack.length > DEBUG_PAD_MAX_UNDO) {
    debugPadUndoStack.shift();
  }
}

function restoreDebugSnapshot(snap, toastMsg = '') {
  if (!snap) return false;
  const VW = window.VoxelWorld;
  const AE = window.ActionEngine;

  cancelGaugeRecoveryAnimation();
  clearWalkAnimationState();
  clearEmotionRevertTimer();
  if (typeof window.cancelBagAcquireModalAnimation === 'function') window.cancelBagAcquireModalAnimation(true);

  if (typeof GAME_DAY !== 'undefined' && Number.isFinite(snap.gameDay)) GAME_DAY = Math.max(1, Math.floor(snap.gameDay));
  if (typeof TIME_STEP !== 'undefined' && Number.isFinite(snap.timeStep)) TIME_STEP = Math.max(0, Math.floor(snap.timeStep));
  if (typeof window.setWeatherKey === 'function') window.setWeatherKey(snap.weather);
  if (typeof window.setWindState === 'function') window.setWindState(snap.windTier, snap.windDir);
  if (typeof window.setHazardState === 'function') window.setHazardState(snap.hazard);
  if (typeof window.setLastWeatheringState === 'function') window.setLastWeatheringState(snap.lastWeathering);

  if (snap.voxelState && VW && typeof VW.importState === 'function') {
    VW.importState(snap.voxelState);
  }
  if (snap.robot && typeof ROBOT !== 'undefined' && ROBOT) {
    ROBOT.pos = { x: snap.robot.pos.x, y: snap.robot.pos.y, z: snap.robot.pos.z };
    ROBOT.rotY = snap.robot.rotY;
    ROBOT.posture = snap.robot.posture;
    ROBOT.emotion = snap.robot.emotion;
    ROBOT.bulbEmotion = snap.robot.bulbEmotion;
    ROBOT.sleepTurnsLeft = snap.robot.sleepTurnsLeft;
    ROBOT.isResting = snap.robot.isResting;
    ROBOT.insideBuildingId = snap.robot.insideBuildingId;
    ROBOT.carriedChest = snap.robot.carriedChest ? JSON.parse(JSON.stringify(snap.robot.carriedChest)) : null;
    ROBOT.abilities = (typeof window.normalizeAbilityState === 'function')
      ? window.normalizeAbilityState(snap.robot.abilities)
      : JSON.parse(JSON.stringify(snap.robot.abilities || { hidden: { forage: 0, stamina: 0, craft: 0, recovery: 0 }, wish: { forage: 0, stamina: 0, craft: 0, recovery: 0 } }));
    ROBOT.longTermMemo = (typeof window.normalizeLongTermMemo === 'function')
      ? window.normalizeLongTermMemo(snap.robot.longTermMemo)
      : (Array.isArray(snap.robot.longTermMemo) ? JSON.parse(JSON.stringify(snap.robot.longTermMemo)) : []);
  }
  if (snap.actionState && AE && typeof AE.importState === 'function') {
    AE.importState(snap.actionState);
    if (typeof AE.saveState === 'function') AE.saveState();
  }
  if (snap.life && typeof life !== 'undefined' && life) {
    if (Number.isFinite(snap.life.health)) life.health = snap.life.health;
    if (Number.isFinite(snap.life.thirst)) life.thirst = snap.life.thirst;
    if (Number.isFinite(snap.life.hunger)) life.hunger = snap.life.hunger;
    if (Number.isFinite(snap.life.energy)) life.energy = snap.life.energy;
    if (Number.isFinite(snap.life.fulfillment)) life.fulfillment = snap.life.fulfillment;
    life.expConfirmed = snap.life.expConfirmed || 0;
    life.expToday = snap.life.expToday || 0;
    life.isZone = Boolean(snap.life.isZone);
  }
  if (typeof window.syncWorldAfterMutation === 'function') {
    window.syncWorldAfterMutation({
      rebuildTerrain: true,
      syncRobot: true,
      immediateRobot: true,
      updateUI: true,
      updateRange: true,
      updateAudit: true,
      syncBag: true,
      updateDebugPad: true,
      save: true
    });
  } else {
    if (typeof saveWorldState === 'function') saveWorldState();
    rebuildTerrainAndItems();
    syncRobot3DPosition(true);
    updateEnvironmentAndUI();
    updateReachableRangeVisual(true, true);
    updateDebugManualPadStatus();
    updateCommandAuditPanel();
  }

  if (toastMsg && typeof showToast === 'function') {
    showToast(toastMsg);
  }
  return true;
}

function advanceDebugCalendarDays(deltaDays, customLabel = '') {
  const AE = window.ActionEngine;
  const addDays = Math.max(1, Math.floor(Number(deltaDays) || 1));
  const prevDay = Math.max(1, Math.floor(Number(GAME_DAY) || 1));
  GAME_DAY = prevDay + addDays;
  TIME_STEP = 0;

  let expiredNotes = [];
  let decayNotes = [];
  let weatheringNotes = [];
  if (AE && typeof AE.runDailyWorldUpdate === 'function') {
    const dailyRes = AE.runDailyWorldUpdate({
      day: GAME_DAY,
      prevDay,
      deltaDays: addDays,
      source: 'debug_pad',
      skipExpCommit: true
    });
    if (dailyRes && Array.isArray(dailyRes.expiredNotes)) expiredNotes = dailyRes.expiredNotes;
    if (dailyRes && Array.isArray(dailyRes.decayNotes)) decayNotes = dailyRes.decayNotes;
    if (dailyRes && Array.isArray(dailyRes.weatheringNotes)) weatheringNotes = dailyRes.weatheringNotes;
  } else {
    if (typeof window.rollWeatherForNewDay === 'function') {
      window.rollWeatherForNewDay(GAME_DAY);
    }
    if (AE && typeof AE.expireTimedItemsOnNewDay === 'function') {
      const expRes = AE.expireTimedItemsOnNewDay(GAME_DAY);
      if (expRes && Array.isArray(expRes.expiredNotes)) expiredNotes = expRes.expiredNotes;
    }
  }

  if (expiredNotes.length > 0 && typeof DIARY_LOGS !== 'undefined' && Array.isArray(DIARY_LOGS)) {
    expiredNotes.forEach(note => DIARY_LOGS.push(`⏳ ${note}`));
  }
  if (decayNotes.length > 0 && typeof DIARY_LOGS !== 'undefined' && Array.isArray(DIARY_LOGS)) {
    decayNotes.forEach(note => DIARY_LOGS.push(`🏚️ ${note}`));
  }
  if (weatheringNotes.length > 0 && typeof DIARY_LOGS !== 'undefined' && Array.isArray(DIARY_LOGS)) {
    weatheringNotes.forEach(note => DIARY_LOGS.push(`🍃 ${note}`));
  }
  const cal = (typeof getCalendarInfo === 'function') ? getCalendarInfo(GAME_DAY, TIME_STEP) : null;
  const wInf = (typeof window.getWeatherInfo === 'function') ? window.getWeatherInfo() : null;
  const wNote = (wInf && wInf.label) ? `・${wInf.icon}${wInf.label}` : '';
  const label = cal ? `${cal.seasonIcon} ${cal.fullDateLabel}（${GAME_DAY}日目・${cal.age}歳${wNote}）` : `${GAME_DAY}日目`;
  if (typeof DIARY_LOGS !== 'undefined' && Array.isArray(DIARY_LOGS)) {
    DIARY_LOGS.push(`⏩ [検証] ${label}へ進めた`);
  }
  return customLabel ? `${customLabel} → ${label}` : `📅 ${label}へ進めました`;
}

function computeDaysToNextAugustFirst() {
  const cfg = (typeof CALENDAR_CONFIG !== 'undefined' && CALENDAR_CONFIG)
    ? CALENDAR_CONFIG
    : { DAYS_PER_MONTH: 5, MONTHS_PER_YEAR: 12 };
  const cal = (typeof getCalendarInfo === 'function') ? getCalendarInfo(GAME_DAY, TIME_STEP) : null;
  if (!cal) return 25;
  const targetMonth = 8;
  let monthsAhead = (targetMonth - cal.month + cfg.MONTHS_PER_YEAR) % cfg.MONTHS_PER_YEAR;
  if (monthsAhead === 0) monthsAhead = cfg.MONTHS_PER_YEAR;
  const daysToEndOfCurMonth = cfg.DAYS_PER_MONTH - cal.dayOfMonth + 1;
  return daysToEndOfCurMonth + (monthsAhead - 1) * cfg.DAYS_PER_MONTH;
}

function applyDebugQuickState(presetId) {
  const AE = window.ActionEngine;
  pushDebugUndoSnapshot(captureDebugSnapshot());
  cancelGaugeRecoveryAnimation();
  if (typeof window.cancelBagAcquireModalAnimation === 'function') window.cancelBagAcquireModalAnimation(true);

  let msg = '';
  let needTerrainRebuild = false;
  if (presetId === 'full_diet') {
    if (typeof life !== 'undefined' && life) {
      life.thirst = 100;
      life.hunger = 100;
      if (typeof life.clamp === 'function') life.clamp();
    }
    msg = '💧 水分100・空腹100にしました（飲食非表示テスト用）';
  } else if (presetId === 'full_recover') {
    if (typeof life !== 'undefined' && life) {
      life.health = 100;
      life.thirst = 100;
      life.hunger = 100;
      life.energy = 100;
      life.fulfillment = 100;
      if (typeof life.clamp === 'function') life.clamp();
    }
    msg = '💚 全ゲージを100に回復しました';
  } else if (presetId === 'danger_low') {
    if (typeof life !== 'undefined' && life) {
      life.health = 25;
      life.thirst = 25;
      life.hunger = 25;
      if (typeof life.clamp === 'function') life.clamp();
    }
    msg = '❤️ 体力/水分/空腹を25（危険）にしました';
  } else if (presetId === 'add_mats') {
    let addedSoil = 0, addedGem = 0;
    if (AE && typeof AE.addBagItem === 'function') {
      addedSoil = AE.addBagItem('soil', 5);
      addedGem = AE.addBagItem('gem', 1);
      if (typeof AE.saveState === 'function') AE.saveState();
    }
    msg = `🎒 持ち物へ 土+${addedSoil}・宝石+${addedGem} を付与しました`;
  } else if (presetId === 'add_fishing_mats') {
    let addedBranch = 0, addedFiber = 0, addedStone = 0;
    let craftRes = { crafted: false, firstCraft: false };
    if (AE && typeof AE.addBagItem === 'function') {
      addedBranch = AE.addBagItem('branch', 1);
      addedFiber = AE.addBagItem('fiber', 1);
      addedStone = AE.addBagItem('stone', 1);
      if (typeof AE.tryAutoCraftFishingRod === 'function') {
        craftRes = AE.tryAutoCraftFishingRod();
      }
      if (typeof AE.saveState === 'function') AE.saveState();
    }
    if (craftRes && craftRes.crafted) {
      msg = `🎣 枝+${addedBranch}・繊維+${addedFiber}・石+${addedStone} → 釣り竿が自動完成しました！`;
      if (craftRes.firstCraft && typeof window.playRobotTurnMotion === 'function') {
        window.playRobotTurnMotion({ stepPath: [], finalEmotion: 'joy', motionHint: 'joy', holdMs: 2400 });
      }
    } else {
      const autoOn = Boolean(AE && AE.CONST && AE.CONST.AUTO_CRAFT_FISHING_ROD_ENABLED);
      const hasRodNote = (autoOn && AE && typeof AE.countBagItem === 'function' && AE.countBagItem('fishing_rod') > 0)
        ? '（釣り竿所持済のため重複作成なし）'
        : '';
      msg = `🎣 枝+${addedBranch}・繊維+${addedFiber}・石+${addedStone} を持ち物へ付与しました${hasRodNote}`;
    }
  } else if (presetId === 'day_plus_1') {
    msg = advanceDebugCalendarDays(1, '📅 +1日');
    needTerrainRebuild = true;
  } else if (presetId === 'month_plus_1') {
    const dpm = (typeof CALENDAR_CONFIG !== 'undefined' && CALENDAR_CONFIG && CALENDAR_CONFIG.DAYS_PER_MONTH) ? CALENDAR_CONFIG.DAYS_PER_MONTH : 5;
    msg = advanceDebugCalendarDays(dpm, `🗓️ 翌月(+${dpm}日)`);
    needTerrainRebuild = true;
  } else if (presetId === 'jump_august') {
    const delta = computeDaysToNextAugustFirst();
    msg = advanceDebugCalendarDays(delta, '🍎 8月へ');
    needTerrainRebuild = true;
  } else if (presetId === 'cycle_weather') {
    if (typeof window.cycleWeatherKey === 'function') window.cycleWeatherKey();
    const wInf = (typeof window.getWeatherInfo === 'function') ? window.getWeatherInfo() : { icon: '☀️', label: '晴れ' };
    msg = `${wInf.icon} 天気を「${wInf.label}」に切り替えました`;
    buildNatureObjects();
  } else if (presetId === 'cycle_time_period') {
    const curStep = (typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? Math.max(0, Math.floor(TIME_STEP)) : 0;
    const nextStep = curStep < 5 ? 5 : (curStep < 10 ? 10 : (curStep < 13 ? 13 : (curStep < 18 ? 18 : 0)));
    if (typeof TIME_STEP !== 'undefined') TIME_STEP = nextStep;
    const tpInf = (typeof getTimePeriodInfo === 'function')
      ? getTimePeriodInfo(nextStep)
      : { label: '☀️ 朝', short: '朝' };
    msg = `${tpInf.label}（${nextStep + 1}/${typeof TURNS_PER_DAY !== 'undefined' ? TURNS_PER_DAY : 24}T）に切り替えました`;
    buildNatureObjects();
  } else if (presetId === 'hazard_quake' || presetId === 'hazard_tsunami' || presetId === 'hazard_eruption') {
    const kind = presetId.replace('hazard_', '');
    if (typeof window.setHazardEnabled === 'function' && !window.getHazardEnabled()) {
      window.setHazardEnabled(true);
    }
    const dur = (typeof window.resolveHazardDurations === 'function')
      ? window.resolveHazardDurations(kind, 3)
      : { activeTurns: 2 };
    if (typeof window.setHazardState === 'function') {
      window.setHazardState({
        kind,
        scale: 3,
        phase: 'active',
        remainingTurns: dur.activeTurns,
        lastRollDay: (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? GAME_DAY : 1,
        impactApplied: false,
        aftermathApplied: false
      });
    }
    if (AE && typeof AE.applyHazardImpactOnce === 'function') {
      const imp = AE.applyHazardImpactOnce();
      if (imp && imp.applied && (imp.affectedStructures > 0 || imp.collapsedSoil > 0 || (imp.droppedItems && imp.droppedItems.length > 0))) {
        needTerrainRebuild = true;
      }
    }
    const lblMap = { quake: '🪨 地震', tsunami: '🌊 津波', eruption: '🌋 噴火' };
    msg = `${lblMap[kind] || '🌋 災害'}（検証用・発生中）をセットしました`;
  } else if (presetId === 'hazard_clear') {
    if (typeof window.clearHazardState === 'function') window.clearHazardState();
    msg = '✨ 災害状態を解除して平常へ戻しました';
  } else if (presetId === 'hostile_spawn') {
    if (AE && typeof AE.spawnHostileEntityNow === 'function') {
      const sp = AE.spawnHostileEntityNow({ force: true });
      if (typeof syncEntitiesVisual === 'function') syncEntitiesVisual();
      msg = sp ? `👾 ${sp.name}（検証用）を出現させました` : '👾 すでに出現中か空きマスがありません';
    }
  } else if (presetId === 'hostile_clear') {
    const cnt = (typeof window.removeAllHostileEntitiesNow === 'function') ? window.removeAllHostileEntitiesNow() : 0;
    if (typeof syncEntitiesVisual === 'function') syncEntitiesVisual();
    msg = cnt > 0 ? '✨ 敵対キャラを解除しました' : '✨ 敵対キャラはいませんでした';
  }

  if (typeof window.syncWorldAfterMutation === 'function') {
    window.syncWorldAfterMutation({
      rebuildTerrain: needTerrainRebuild,
      updateUI: true,
      updateRange: true,
      updateAudit: true,
      syncBag: true,
      updateDebugPad: true,
      save: true
    });
  } else {
    if (needTerrainRebuild) rebuildTerrainAndItems();
    if (typeof saveWorldState === 'function') saveWorldState();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    updateEnvironmentAndUI();
    updateReachableRangeVisual(true, true);
    updateDebugManualPadStatus();
    updateCommandAuditPanel();
  }
  if (msg && typeof showToast === 'function') showToast(msg);
}

function updateDebugManualPadStatus() {
  const stEl = document.getElementById('debug-pad-status');
  const AE = window.ActionEngine;
  if (stEl) {
    const pos = (AE && typeof AE.getRobotPos === 'function') ? AE.getRobotPos() : { x: 0, y: 0, z: 0 };
    const insideId = getCurrentInsideBuildingId();
    const locText = insideId === 'balloon' ? '🎈気球中'
      : (insideId === 'home' ? '🏠家' : (insideId === 'exchange' ? '🏪交換所' : (insideId === 'storage' ? '📦保管庫' : (AE && AE.state && AE.state.inWater ? '🌊海' : '🏝️地上'))));
    const cal = (typeof getCalendarInfo === 'function') ? getCalendarInfo(GAME_DAY, TIME_STEP) : null;
    const calTag = cal ? ` ${cal.dateLabel}(${cal.seasonLabel})` : '';
    stEl.textContent = `${locText}${calTag} (${pos.x},${pos.y},${pos.z})/${debugPadStepN}歩`;
  }

  const undoBtn = document.getElementById('debug-pad-undo-btn');
  if (undoBtn) {
    const cnt = debugPadUndoStack.length;
    undoBtn.textContent = cnt > 0 ? `↩️戻(${cnt})` : '↩️ 1手戻る';
    undoBtn.style.opacity = cnt > 0 ? '1' : '0.45';
  }
  const saveBtn = document.getElementById('debug-pad-save-btn');
  if (saveBtn) {
    saveBtn.textContent = debugPadCheckpoint ? '📌記憶済' : '📌 記憶';
    saveBtn.style.background = debugPadCheckpoint ? '#0d9488' : '#475569';
  }
  const loadBtn = document.getElementById('debug-pad-load-btn');
  if (loadBtn) {
    loadBtn.style.opacity = debugPadCheckpoint ? '1' : '0.45';
  }
}

function runDebugManualCommand(cmd) {
  const AE = window.ActionEngine;
  if (!AE || typeof AE.executeAction !== 'function') return;

  if (typeof window.cancelBagAcquireModalAnimation === 'function') window.cancelBagAcquireModalAnimation(true);

  const beforeSnap = captureDebugSnapshot();
  pushDebugUndoSnapshot(beforeSnap);

  const beforeBagSlots = (typeof window.captureNormalizedBagSlots === 'function')
    ? window.captureNormalizedBagSlots()
    : null;

  const res = AE.executeAction(Object.assign(
    { n: debugPadStepN, lifeObj: (typeof life !== 'undefined' ? life : null), isManualDebug: true, skipGoalSwitch: true },
    cmd
  ));
  const afterBagSlots = (typeof window.captureNormalizedBagSlots === 'function')
    ? window.captureNormalizedBagSlots()
    : null;
  const manualActName = String((cmd && cmd.action) || '').toLowerCase();
  const triggerManualBagAnim = () => {
    if (!beforeBagSlots || !afterBagSlots) return;
    if (!res || !res.ok || res.gameOver || res.stageClear || res.gameClear || res.openChestAutoModal) return;
    if (manualActName === 'drink' || manualActName === 'rest') return;
    if (typeof window.playBagAcquireModalAnimation === 'function') {
      window.playBagAcquireModalAnimation(beforeBagSlots, afterBagSlots, {
        craftedItemId: res.craftedItemId || ''
      });
    }
  };
  const hasSteps = Boolean(res && Array.isArray(res.stepPath) && res.stepPath.length > 0);
  const isPointMotion = Boolean(res && (res.motionHint === 'point' || res.pointDiscovery));
  const isLookFarMotion = Boolean(res && res.motionHint === 'look_far');
  const isFirstJoy = Boolean(res && (res.firstSuccessReaction || res.motionHint === 'joy'));
  const isPlayMotion = Boolean(res && res.motionHint === 'play');
  const isFishingMotion = Boolean(res && res.motionHint === 'fishing');
  const resolvedManualEmo = isFirstJoy
    ? 'joy'
    : (isPlayMotion ? 'fun' : (isFishingMotion ? 'swing_h' : (isLookFarMotion ? 'look_far' : 'normal')));
  if (hasSteps) deferRangeVisualUntilArrival = true;
  rebuildTerrainAndItems();
  if (hasSteps && typeof window.playRobotTurnMotion === 'function') {
    window.playRobotTurnMotion({
      stepPath: res.stepPath,
      finalEmotion: resolvedManualEmo,
      motionHint: res.motionHint || 'normal',
      pointDiscovery: res.pointDiscovery || null,
      holdMs: isFirstJoy ? 2400 : 1200,
      onArrival: triggerManualBagAnim
    });
  } else {
    deferRangeVisualUntilArrival = false;
    syncRobot3DPosition(true);
    if (isPointMotion) {
      if (isFirstJoy && typeof window.playRobotTurnMotion === 'function') {
        window.playRobotTurnMotion({
          stepPath: [],
          finalEmotion: 'joy',
          motionHint: res.motionHint || 'point',
          pointDiscovery: res.pointDiscovery || null,
          holdMs: 2600
        });
      } else {
        window.triggerRobotArmPoint(2400);
      }
      if (res.pointDiscovery && typeof showRobotSpeechBubble === 'function') {
        showRobotSpeechBubble(`✨ ${res.pointDiscovery.discoverWord} ${res.pointDiscovery.label}`, 2600);
      }
    } else if (typeof window.playRobotTurnMotion === 'function') {
      window.playRobotTurnMotion({
        stepPath: [],
        finalEmotion: resolvedManualEmo,
        motionHint: res.motionHint || resolvedManualEmo,
        holdMs: isFirstJoy ? 2400 : ((isPlayMotion || isLookFarMotion) ? 2200 : 1200)
      });
    }
    updateReachableRangeVisual(true, true);
    triggerManualBagAnim();
  }
  if (typeof window.syncWorldAfterMutation === 'function') {
    window.syncWorldAfterMutation({
      rebuildTerrain: false,
      updateUI: true,
      updateAudit: true,
      syncBag: true,
      updateDebugPad: true,
      save: true
    });
  } else {
    updateEnvironmentAndUI();
    updateDebugManualPadStatus();
    updateCommandAuditPanel();
  }
  if (typeof showToast === 'function' && res && res.actionLabel) {
    const rawNote = (res.rawFallDamage && res.rawFallDamage > 0) ? ` [仮ダメ:${res.rawFallDamage}]` : '';
    showToast(`${res.actionLabel}${rawNote}`);
  }
}

function ensureDebugManualPadUI() {
  if (document.getElementById('debug-manual-pad')) return;
  const pad = document.createElement('div');
  pad.id = 'debug-manual-pad';
  pad.style.cssText = [
    'display:none;',
    'position:fixed;',
    'left:10px;',
    'bottom:96px;',
    'z-index:1200;',
    'width:228px;',
    'padding:8px;',
    'background:rgba(15,23,42,0.88);',
    'color:#f8fafc;',
    'border:1px solid rgba(125,211,252,0.55);',
    'border-radius:12px;',
    'backdrop-filter:blur(6px);',
    'font-family:sans-serif;',
    'user-select:none;'
  ].join('');

  const head = document.createElement('div');
  head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:5px;';
  const st = document.createElement('div');
  st.id = 'debug-pad-status';
  st.style.cssText = 'font-size:10.5px;font-weight:700;color:#bae6fd;';
  st.textContent = 'テストパッド';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = '×';
  closeBtn.style.cssText = 'background:rgba(255,255,255,0.14);color:#fff;border:none;border-radius:6px;width:22px;height:22px;font-size:13px;cursor:pointer;';
  closeBtn.onclick = () => window.setDebugPadEnabled(false);
  head.append(st, closeBtn);
  pad.appendChild(head);

  const mkBtn = (label, bg, onClick, id = '') => {
    const b = document.createElement('button');
    b.type = 'button';
    if (id) b.id = id;
    b.textContent = label;
    b.style.cssText = `background:${bg};color:#fff;border:1px solid rgba(255,255,255,0.2);border-radius:7px;padding:5px 2px;font-size:11px;font-weight:700;cursor:pointer;`;
    b.onclick = onClick;
    return b;
  };

  const stepRow = document.createElement('div');
  stepRow.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:4px;margin-bottom:5px;';
  const stepBtns = [];
  [1, 5, 15].forEach(nVal => {
    const sb = mkBtn(`${nVal}マス`, nVal === debugPadStepN ? '#0284c7' : 'rgba(255,255,255,0.12)', () => {
      debugPadStepN = nVal;
      stepBtns.forEach(x => { x.btn.style.background = (x.val === debugPadStepN) ? '#0284c7' : 'rgba(255,255,255,0.12)'; });
      updateDebugManualPadStatus();
    });
    stepBtns.push({ val: nVal, btn: sb });
    stepRow.appendChild(sb);
  });
  pad.appendChild(stepRow);

  const dirGrid = document.createElement('div');
  dirGrid.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:4px;margin-bottom:5px;';
  const dirs = [
    ['↖左前', '左前'], ['↑前', '前'], ['↗右前', '右前'],
    ['←左', '左'],     ['👀見', null], ['→右', '右'],
    ['↙左後', '左後'], ['↓後', '後'], ['↘右後', '右後']
  ];
  dirs.forEach(([txt, rel]) => {
    if (rel === null) {
      dirGrid.appendChild(mkBtn(txt, 'rgba(100,116,139,0.55)', () => runDebugManualCommand({ action: 'posture', dir: 'なし', target: '観察', n: 1 })));
    } else {
      dirGrid.appendChild(mkBtn(txt, 'rgba(30,64,175,0.72)', () => runDebugManualCommand({ action: 'move', dir: rel, target: 'なし' })));
    }
  });
  pad.appendChild(dirGrid);

  const actRow1 = document.createElement('div');
  actRow1.style.cssText = 'display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-bottom:4px;';
  actRow1.appendChild(mkBtn('⬆️上', '#0ea5e9', () => runDebugManualCommand({ action: 'move', dir: '上', target: 'なし' })));
  actRow1.appendChild(mkBtn('⬇️下', '#0369a1', () => runDebugManualCommand({ action: 'move', dir: '下', target: 'なし' })));
  actRow1.appendChild(mkBtn('↗前上', '#0d9488', () => runDebugManualCommand({ action: 'move', dir: '前上', target: 'なし' })));
  actRow1.appendChild(mkBtn('↘前下', '#0f766e', () => runDebugManualCommand({ action: 'move', dir: '前下', target: 'なし' })));
  pad.appendChild(actRow1);

  const legacyOn = !(window.VoxelWorld && typeof window.VoxelWorld.isLegacyFacilitiesEnabled === 'function')
    || window.VoxelWorld.isLegacyFacilitiesEnabled();

  const actRow2 = document.createElement('div');
  actRow2.style.cssText = 'display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-bottom:5px;';
  if (legacyOn) {
    actRow2.appendChild(mkBtn('🎈気球', '#db2777', () => runDebugManualCommand({ action: 'move', dir: '前', target: 'V1', n: 15 })));
    actRow2.appendChild(mkBtn('🚪降車', '#d97706', () => runDebugManualCommand({ action: 'move', dir: 'なし', target: '降りる', n: 1 })));
  } else {
    actRow2.appendChild(mkBtn('🔍調', '#0284c7', () => runDebugManualCommand({ action: 'interact', dir: '前', target: 'なし', n: 1 })));
    actRow2.appendChild(mkBtn('🤲拾', '#d97706', () => runDebugManualCommand({ action: 'pickup', dir: '前', target: 'なし', n: 1 })));
  }
  actRow2.appendChild(mkBtn('⛏️掘る', '#16a34a', () => runDebugManualCommand({ action: 'dig', dir: '前', target: 'なし', n: 1 })));
  actRow2.appendChild(mkBtn('✨確認', '#7c3aed', () => runDebugManualCommand({ action: 'point', dir: '前', target: 'なし', n: 1 })));
  pad.appendChild(actRow2);

  // 【新】スマホ検証用：日付送り＆全回復ショートカット（+1日 / 翌月+5日 / 8月へ / 全回復）
  const calRow = document.createElement('div');
  calRow.style.cssText = 'display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-bottom:5px;padding-top:5px;border-top:1px solid rgba(148,163,184,0.30);';
  calRow.appendChild(mkBtn('+1日', '#0369a1', () => applyDebugQuickState('day_plus_1')));
  calRow.appendChild(mkBtn('+5日', '#0284c7', () => applyDebugQuickState('month_plus_1')));
  calRow.appendChild(mkBtn('🍎8月へ', '#ea580c', () => applyDebugQuickState('jump_august')));
  calRow.appendChild(mkBtn('💚全回復', '#15803d', () => applyDebugQuickState('full_recover')));
  pad.appendChild(calRow);

  // 状態再現ショートカット（満タン / 危険25 / 🎣釣り素材 / 既存施設ON時は土5宝1）
  const presetRow = document.createElement('div');
  presetRow.style.cssText = `display:grid;grid-template-columns:repeat(${legacyOn ? 4 : 3},1fr);gap:4px;margin-bottom:5px;padding-top:5px;border-top:1px solid rgba(148,163,184,0.30);`;
  presetRow.appendChild(mkBtn('💧満タン', '#0284c7', () => applyDebugQuickState('full_diet')));
  presetRow.appendChild(mkBtn('❤️危険25', '#dc2626', () => applyDebugQuickState('danger_low')));
  presetRow.appendChild(mkBtn('🎣釣り素材', '#0f766e', () => applyDebugQuickState('add_fishing_mats')));
  if (legacyOn) {
    presetRow.appendChild(mkBtn('🎒土5宝1', '#b45309', () => applyDebugQuickState('add_mats')));
  }
  pad.appendChild(presetRow);

  // 環境切替ショートカット（時間帯1タップ送り / 天気切替の2列配置）
  const envRow = document.createElement('div');
  envRow.style.cssText = 'display:grid;grid-template-columns:repeat(2,1fr);gap:4px;margin-bottom:5px;';
  const initTpInf = (typeof getTimePeriodInfo === 'function')
    ? getTimePeriodInfo(typeof TIME_STEP !== 'undefined' ? TIME_STEP : 0)
    : { label: '☀️ 朝' };
  envRow.appendChild(mkBtn(initTpInf.label, '#4f46e5', () => applyDebugQuickState('cycle_time_period'), 'debug-pad-time-btn'));
  const initWInf = (typeof window.getWeatherInfo === 'function') ? window.getWeatherInfo() : { icon: '☀️', label: '晴れ' };
  envRow.appendChild(mkBtn(`${initWInf.icon}${initWInf.label}`, '#2563eb', () => applyDebugQuickState('cycle_weather'), 'debug-pad-weather-btn'));
  pad.appendChild(envRow);

  // Step 9-2：災害検証ショートカット（地震 / 津波 / 噴火 / 解除 の4列配置・スマホ幅対応）
  const hazardRow = document.createElement('div');
  hazardRow.style.cssText = 'display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-bottom:5px;';
  hazardRow.appendChild(mkBtn('🪨地震', '#b45309', () => applyDebugQuickState('hazard_quake')));
  hazardRow.appendChild(mkBtn('🌊津波', '#0369a1', () => applyDebugQuickState('hazard_tsunami')));
  hazardRow.appendChild(mkBtn('🌋噴火', '#991b1b', () => applyDebugQuickState('hazard_eruption')));
  hazardRow.appendChild(mkBtn('✨解除', '#475569', () => applyDebugQuickState('hazard_clear')));
  pad.appendChild(hazardRow);

  // Step 11-3：敵対キャラ検証ショートカット（2列配置・スマホ幅対応）
  const hostileRow = document.createElement('div');
  hostileRow.style.cssText = 'display:grid;grid-template-columns:repeat(2,1fr);gap:4px;margin-bottom:5px;';
  hostileRow.appendChild(mkBtn('👾敵出現', '#6b21a8', () => applyDebugQuickState('hostile_spawn')));
  hostileRow.appendChild(mkBtn('✨敵解除', '#475569', () => applyDebugQuickState('hostile_clear')));
  pad.appendChild(hostileRow);

  const histRow = document.createElement('div');
  histRow.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:4px;padding-top:5px;border-top:1px solid rgba(148,163,184,0.35);';

  histRow.appendChild(mkBtn('↩️ 1手戻る', '#6366f1', () => {
    if (!debugPadUndoStack.length) {
      if (typeof showToast === 'function') showToast('↩️ これ以上戻せる履歴がありません');
      return;
    }
    const prevSnap = debugPadUndoStack.pop();
    restoreDebugSnapshot(prevSnap, `↩️ 1手前へ戻しました（残り${debugPadUndoStack.length}回）`);
  }, 'debug-pad-undo-btn'));

  histRow.appendChild(mkBtn('📌 記憶', '#475569', () => {
    debugPadCheckpoint = captureDebugSnapshot();
    updateDebugManualPadStatus();
    const AE = window.ActionEngine;
    const p = (AE && typeof AE.getRobotPos === 'function') ? AE.getRobotPos() : { x: 0, y: 0, z: 0 };
    if (typeof showToast === 'function') showToast(`📌 今の状態(${p.x}, y:${p.y}, ${p.z})を記憶しました`);
  }, 'debug-pad-save-btn'));

  histRow.appendChild(mkBtn('🔁 記憶へ', '#0f766e', () => {
    if (!debugPadCheckpoint) {
      if (typeof showToast === 'function') showToast('📌 先に「記憶」ボタンで開始点を保存してください');
      return;
    }
    pushDebugUndoSnapshot(captureDebugSnapshot());
    restoreDebugSnapshot(debugPadCheckpoint, '🔁 記憶したテスト地点へ戻しました');
  }, 'debug-pad-load-btn'));

  pad.appendChild(histRow);
  document.body.appendChild(pad);
  updateDebugManualPadStatus();
}

function syncDebugManualPadPosition() {
  const pad = document.getElementById('debug-manual-pad');
  if (!pad) return;
  const isHuman = (typeof window.isHumanControlMode === 'function') && window.isHumanControlMode();
  if (!isHuman) {
    pad.style.bottom = '96px';
    return;
  }
  const bottomPanel = document.getElementById('bottom-panel');
  const h = (bottomPanel && typeof bottomPanel.getBoundingClientRect === 'function')
    ? Math.ceil(bottomPanel.getBoundingClientRect().height || 0)
    : 0;
  pad.style.bottom = `${Math.max(250, h + 10)}px`;
}
window.syncDebugManualPadPosition = syncDebugManualPadPosition;

function syncDebugManualPadVisibility() {
  ensureDebugManualPadUI();
  const pad = document.getElementById('debug-manual-pad');
  if (!pad) return;
  pad.style.display = debugPadEnabled ? 'block' : 'none';
  syncDebugManualPadPosition();
  if (debugPadEnabled) updateDebugManualPadStatus();
}

// --- カメラボタン操作：未選択時は選択小窓、同カメラ再押下で追従復帰 ---
document.getElementById('cam-ground-btn').onclick = () => {
  if (manualCameraMode === 'ground') {
    applyCameraModeSelection(null, 'play');
    return;
  }
  openCameraModeModal('ground');
};

document.getElementById('cam-ug-btn').onclick = () => {
  if (manualCameraMode === 'underground') {
    applyCameraModeSelection(null, 'play');
    return;
  }
  openCameraModeModal('underground');
};

document.getElementById('cam-fpv-btn').onclick = () => {
  closeCameraModeModal();
  manualCameraMode = (manualCameraMode === 'robot') ? null : 'robot';
  cameraViewVariant = 'play';
  activePointers.clear(); isDragging = false; tapCandidate = null;
  if (manualCameraMode === 'robot') {
    resetFpvToRobotFront();
    showToast('🤖 キャラ視点に切り替えました');
  } else {
    camPhi = 0.95;
    showToast('🤖 追従カメラに戻しました');
  }
  updateReachableRangeVisual(true, true);
  cameraDirty = true; updateEnvironmentAndUI();
};

const domElem = renderer.domElement;

domElem.addEventListener('pointerdown', e => {
  if (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen()) return;
  if (performance.now() - observeCloseup.lastSkipAt < 60) return; // スキップ用タップは通常のタップ操作にしない
  if (e.isPrimary && activePointers.size > 0) { activePointers.clear(); prevPinchDist = null; }
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  try { domElem.setPointerCapture(e.pointerId); } catch (err) {}

  if (activePointers.size === 1) {
    isDragging = true;
    prevPointer.x = e.clientX; prevPointer.y = e.clientY;
    prevPinchDist = null;
    tapCandidate = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: performance.now(),
      moved: false,
      multiTouch: false
    };
  } else if (activePointers.size >= 2) {
    isDragging = false;
    if (tapCandidate) tapCandidate.multiTouch = true;
    const pts = Array.from(activePointers.values());
    prevPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }
}, { passive: true });

window.addEventListener('pointermove', e => {
  if (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen()) return;
  if (!activePointers.has(e.pointerId)) { if (!isDragging) return; }
  else activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (tapCandidate && tapCandidate.pointerId === e.pointerId) {
    if (Math.hypot(e.clientX - tapCandidate.startX, e.clientY - tapCandidate.startY) > 10) {
      tapCandidate.moved = true;
    }
  }

  if (activePointers.size >= 2) {
    if (tapCandidate) tapCandidate.multiTouch = true;
    const pts = Array.from(activePointers.values());
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    if (prevPinchDist !== null) {
      const delta = prevPinchDist - dist;
      if (Math.abs(delta) >= 0.4) {
        if (manualCameraMode === 'robot') {
          const zb = getFpvZoomBoundsSafe();
          fpvZoomFactor = Math.max(zb.min, Math.min(zb.max, fpvZoomFactor + delta * 0.0025));
        } else {
          camRadius = Math.max(5.5, Math.min(20.0, camRadius + delta * 0.025));
        }
        cameraDirty = true; prevPinchDist = dist;
      }
    } else prevPinchDist = dist;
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
  if (typeof pauseNativeCompassCameraTrackingByDrag === 'function') {
    pauseNativeCompassCameraTrackingByDrag();
  }
  cameraDirty = true;
}, { passive: true });

function onPointerUpOrCancel(e) {
  const wasTap = Boolean(
    e.type === 'pointerup'
    && tapCandidate
    && tapCandidate.pointerId === e.pointerId
    && !tapCandidate.moved
    && !tapCandidate.multiTouch
    && (performance.now() - tapCandidate.startTime) < 420
  );
  const tapX = e.clientX, tapY = e.clientY;

  activePointers.delete(e.pointerId);
  try { domElem.releasePointerCapture(e.pointerId); } catch (err) {}
  if (activePointers.size === 1) {
    const remaining = Array.from(activePointers.values())[0];
    prevPointer.x = remaining.x; prevPointer.y = remaining.y;
    isDragging = true; prevPinchDist = null;
  } else if (activePointers.size === 0) {
    isDragging = false; prevPinchDist = null;
    tapCandidate = null;
  }

  if (wasTap) {
    if (!tryOpenFacilityByTap(tapX, tapY)) {
      tryHumanTapWorldAction(tapX, tapY);
    }
  }
}
window.addEventListener('pointerup', onPointerUpOrCancel, { passive: true });
window.addEventListener('pointercancel', onPointerUpOrCancel, { passive: true });
window.addEventListener('blur', () => { activePointers.clear(); isDragging = false; prevPinchDist = null; tapCandidate = null; }, { passive: true });

domElem.addEventListener('wheel', e => {
  if (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen()) return;
  if (manualCameraMode === 'robot') {
    const zb = getFpvZoomBoundsSafe();
    fpvZoomFactor = Math.max(zb.min, Math.min(zb.max, fpvZoomFactor + e.deltaY * 0.0008));
  } else {
    camRadius = Math.max(5.5, Math.min(20.0, camRadius + e.deltaY * 0.01));
  }
  cameraDirty = true;
}, { passive: true });

// Step 10-D：Tier 5 実機コンパス連動（カメラ滑らか追従・ドラッグ自動一時停止・ミニ方位バッジ同期）
let nativeCompassCameraTracking = true;
let nativeCompassSmoothedDeg = null;

function syncNativeCompassHudUI() {
  const hud = document.getElementById('native-compass-hud');
  const badge = document.getElementById('native-compass-badge');
  const calChip = document.getElementById('native-compass-cal-chip');
  if (!hud || !badge) return;

  const tier = (typeof window.getSkyVisualTier === 'function') ? window.getSkyVisualTier() : 1;
  const titleOpen = Boolean(typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen());
  const isUnderground = (typeof manualCameraMode !== 'undefined' && manualCameraMode === 'underground');

  if (tier !== 5 || titleOpen || isUnderground) {
    hud.style.display = 'none';
    if (calChip) calChip.style.display = 'none';
    return;
  }

  hud.style.display = 'flex';
  const st = (typeof window.getNativeCompassState === 'function') ? window.getNativeCompassState() : null;
  if (!st || !st.connected) {
    badge.className = 'is-fallback';
    badge.textContent = '🌐 センサー未接続（Tier 4相当）';
    if (calChip) calChip.style.display = 'none';
    return;
  }

  const dispDeg = (st.kidSnapped && st.kidHeading !== null) ? st.kidHeading : st.rawHeading;
  const dirLabel = (typeof window.formatCompassDirectionLabel === 'function')
    ? window.formatCompassDirectionLabel(dispDeg, st.kidSnapped)
    : '—';
  const dirPart = st.kidSnapped ? `【${dirLabel}】` : dirLabel;
  const degText = (st.rawHeading !== null) ? `${Math.round(st.rawHeading)}°` : '—';
  const postureTag = st.isUpright ? '立て持ち' : '寝かせ持ち';
  const modeTag = nativeCompassCameraTracking ? '' : '｜手動中';
  badge.textContent = `🧭 ${dirPart} ${degText}｜${postureTag}${modeTag}`;
  if (!nativeCompassCameraTracking) {
    badge.className = 'is-paused';
  } else if (st.kidSnapped) {
    badge.className = 'is-snapped';
  } else {
    badge.className = '';
  }

  if (calChip) {
    calChip.style.display = st.lowAccuracy ? 'block' : 'none';
  }
}
window.syncNativeCompassHudUI = syncNativeCompassHudUI;

function pauseNativeCompassCameraTrackingByDrag() {
  if (!nativeCompassCameraTracking) return;
  const tier = (typeof window.getSkyVisualTier === 'function') ? window.getSkyVisualTier() : 1;
  if (tier !== 5) return;
  const st = (typeof window.getNativeCompassState === 'function') ? window.getNativeCompassState() : null;
  if (!st || !st.connected) return;
  nativeCompassCameraTracking = false;
  syncNativeCompassHudUI();
}

window.toggleNativeCompassCameraTracking = function() {
  const st = (typeof window.getNativeCompassState === 'function') ? window.getNativeCompassState() : null;
  if (!st || !st.connected) {
    if (typeof showToast === 'function') {
      showToast('🌐 センサー未接続（Tier 4相当で表示中）');
    }
    return false;
  }
  nativeCompassCameraTracking = !nativeCompassCameraTracking;
  if (nativeCompassCameraTracking) {
    nativeCompassSmoothedDeg = null;
    cameraDirty = true;
    if (typeof showToast === 'function') showToast('🧭 実方位カメラ追従 ON');
  } else {
    if (typeof showToast === 'function') showToast('✋ 実方位カメラ追従 一時停止（手動回転）');
  }
  syncNativeCompassHudUI();
  return nativeCompassCameraTracking;
};

function updateNativeCompassCameraTracking(dt, titleOpenNow) {
  if (titleOpenNow) return;
  const tier = (typeof window.getSkyVisualTier === 'function') ? window.getSkyVisualTier() : 1;
  if (tier !== 5) {
    nativeCompassSmoothedDeg = null;
    return;
  }
  if (manualCameraMode === 'underground' || isDragging || !nativeCompassCameraTracking) return;
  const st = (typeof window.getNativeCompassState === 'function') ? window.getNativeCompassState() : null;
  if (!st || !st.connected || st.rawHeading === null) return;
  if (typeof window.stepSmoothedCompassHeadingDeg !== 'function' || typeof window.compassAzimuthDegToCamTheta !== 'function') return;

  const nextDeg = window.stepSmoothedCompassHeadingDeg(nativeCompassSmoothedDeg, st.rawHeading, {
    dtSec: dt,
    deadbandDeg: 1.5
  });
  if (nextDeg === null) return;

  const moved = (nativeCompassSmoothedDeg === null)
    || Math.abs(window.shortestCompassAngleDiffDeg(nextDeg, nativeCompassSmoothedDeg)) > 0.01;
  nativeCompassSmoothedDeg = nextDeg;

  if (manualCameraMode === 'robot') {
    // キャラ視点では ROBOT.rotY を一切書き換えず fpvYawOffset のみで実方位へ視線連動する
    const azRad = (nextDeg * Math.PI) / 180;
    const baseLookYaw = (typeof robotGroup !== 'undefined' && robotGroup) ? robotGroup.rotation.y : (ROBOT.rotY || 0);
    const targetOffset = (Math.PI - azRad) - baseLookYaw;
    if (moved || Math.abs(fpvYawOffset - targetOffset) > 0.0008) {
      fpvYawOffset = targetOffset;
      cameraDirty = true;
    }
  } else {
    const targetTheta = window.compassAzimuthDegToCamTheta(nextDeg);
    if (moved || Math.abs(camTheta - targetTheta) > 0.0008) {
      camTheta = targetTheta;
      cameraDirty = true;
    }
  }
}

// Step 10-B1：タイトル画面表示中の3D背景緩やか旋回と、閉じた瞬間の通常カメラ復帰
let titleCameraSavedState = null;
let titleCameraAngle = camTheta;

window.onTitleScreenStateChange = function(isOpen) {
  activePointers.clear();
  isDragging = false;
  prevPinchDist = null;
  tapCandidate = null;
  if (isOpen) {
    if (!titleCameraSavedState) {
      titleCameraSavedState = {
        manualCameraMode,
        cameraViewVariant,
        camTheta,
        camPhi,
        camRadius
      };
    }
    titleCameraAngle = camTheta;
    cameraDirty = true;
  } else {
    if (titleCameraSavedState) {
      manualCameraMode = titleCameraSavedState.manualCameraMode;
      cameraViewVariant = titleCameraSavedState.cameraViewVariant;
      camTheta = titleCameraSavedState.camTheta;
      camPhi = titleCameraSavedState.camPhi;
      camRadius = titleCameraSavedState.camRadius;
      titleCameraSavedState = null;
    }
    updateAllCamerasTransform();
    cameraDirty = false;
  }
  syncNativeCompassHudUI();
};

const fanWrapper = document.getElementById('fan-menu-wrapper');
document.getElementById('plus-main-btn').onclick = () => { fanWrapper.classList.toggle('open'); };
document.getElementById('diary-btn').onclick = () => openModal('modal-diary');
document.getElementById('btn-settings').onclick = () => {
  ensureDebugSettingsUI();
  openModal('modal-settings');
};
document.getElementById('btn-action').onclick = () => { if (typeof executeTurn === 'function') executeTurn(); };

const initPhys = (typeof window.getBodyPhysiqueState === 'function') ? window.getBodyPhysiqueState() : null;
const sizeSelEl = document.getElementById('setting-size-level');
if (sizeSelEl) { sizeSelEl.value = initPhys ? initPhys.sizeLevel : 'tiny'; sizeSelEl.disabled = initPhys ? initPhys.locked : true; }
const bodySelEl = document.getElementById('setting-body-type');
if (bodySelEl) { bodySelEl.value = initPhys ? initPhys.bodyType : 'slim1'; bodySelEl.disabled = initPhys ? initPhys.locked : true; }
const groqKeyEl = document.getElementById('setting-groq-key');
if (groqKeyEl) groqKeyEl.value = safeStorage.getItem('api_groq') || '';
if (typeof window.syncSkyVisualTierSelectUI === 'function') window.syncSkyVisualTierSelectUI();
if (typeof window.syncCompassRingToggleUI === 'function') window.syncCompassRingToggleUI();
if (typeof window.syncClockDisplayToggleUI === 'function') window.syncClockDisplayToggleUI();
if (typeof window.syncControlModeSelectUI === 'function') window.syncControlModeSelectUI();
if (typeof window.syncNativeCompassPollingLifecycle === 'function') window.syncNativeCompassPollingLifecycle();

ensureCameraModeModalUI();
ensureDebugSettingsUI();
ensureDebugManualPadUI();
ensureCommandAuditUI();

if (window.ActionEngine && typeof window.ActionEngine.loadState === 'function') {
  window.ActionEngine.loadState();
}
rebuildTerrainAndItems();
syncRobot3DPosition(true);
updateAllCamerasTransform();
updateEnvironmentAndUI();
if (typeof window.syncTitleScreenUI === 'function') {
  window.syncTitleScreenUI();
}
if (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen()) {
  window.onTitleScreenStateChange(true);
} else if (typeof window.flushPendingSaveWarningToast === 'function') {
  window.flushPendingSaveWarningToast();
}
syncNativeCompassHudUI();

const clock = new THREE.Clock();
let prevAnimElapsed = 0;

let lastRenderedAtMs = 0;
// フレーム間引き：非表示時は停止。カメラ操作・タイトル・災害演出中は上限を解除。それ以外はプロファイル上限。
function shouldSkipFrameForProfile() {
  if (typeof document !== 'undefined' && document.hidden) return true;
  const maxFps = Number(activeRenderProfile && activeRenderProfile.maxFps) || 60;
  if (maxFps >= 60) return false;
  if (cameraDirty || isDragging) return false;
  if (observeCloseup.active) return false; // 観察アップ演出中は30fps上限を解除
  if (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen()) return false;
  const hz = (typeof window.getHazardState === 'function') ? window.getHazardState() : null;
  if (hz && hz.kind && hz.phase && hz.phase !== 'none' && hz.phase !== 'idle') return false;
  const nowMs = (typeof performance !== 'undefined') ? performance.now() : Date.now();
  if (nowMs - lastRenderedAtMs < (1000 / maxFps) - 2) return true;
  return false;
}

function animate() {
  requestAnimationFrame(animate);
  if (shouldSkipFrameForProfile()) return;
  lastRenderedAtMs = (typeof performance !== 'undefined') ? performance.now() : Date.now();
  const t = clock.getElapsedTime();
  const dt = Math.min(0.05, Math.max(0, t - prevAnimElapsed));
  prevAnimElapsed = t;
  hotSpringElapsedTime = t;

  updateRobotUnifiedAnimation(t);
  if (observeCloseup.active) { applyObserveArmPose(t); cameraDirty = true; }
  updateProductionBlinkAnimation(t);
  updateTargetIndicators(t);
  updateRainParticlesVisual(dt);
  updateAshParticlesVisual(dt);
  updateWindSwayVisual(t * 1000);
  updateCelestialVisualAnimation(t);

  const titleOpenNow = (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen());
  if (!titleOpenNow) {
    updateNativeCompassCameraTracking(dt, false);
  }
  if (titleOpenNow) {
    titleCameraAngle += dt * 0.14;
    const titleDist = 15.2;
    const titlePhi = 0.92;
    const centerTargetY = 0.8;
    syncInteriorRoomVisual(false, null);
    syncRobotVisibility(activeStep, activeStep ? Math.min(1, activeStep.elapsed / Math.max(0.04, activeStep.duration)) : 1);
    outerGroundCam.position.set(
      titleDist * Math.sin(titlePhi) * Math.sin(titleCameraAngle),
      centerTargetY + titleDist * Math.cos(titlePhi),
      titleDist * Math.sin(titlePhi) * Math.cos(titleCameraAngle)
    );
    outerGroundCam.lookAt(0, centerTargetY, 0);
    activeCamera = outerGroundCam;
    updateTransparencyAndOcclusion('ground_fixed', outerGroundCam.position, 0, centerTargetY, 0);
    cameraDirty = false;
  } else if (cameraDirty) {
    updateAllCamerasTransform();
    cameraDirty = false;
  }

  const hzNow = (typeof window.getHazardState === 'function') ? window.getHazardState() : null;
  wfTex.offset.y = (t * 0.17) % 1.0;
  let seaPulse = 1 + Math.sin(t * 1.8) * 0.006;
  let foamScale = 1 + Math.sin(t * 2.2) * 0.025;
  let seaY = WATER_SURFACE_Y;
  if (hzNow && hzNow.kind === 'tsunami' && hzNow.phase === 'omen') {
    // 引き潮
    seaY = WATER_SURFACE_Y - (0.08 + hzNow.scale * 0.025);
    seaPulse = 0.985 + Math.sin(t * 1.5) * 0.004;
    foamScale = 0.94 + Math.sin(t * 2.0) * 0.02;
  } else if (hzNow && hzNow.kind === 'tsunami' && hzNow.phase === 'active') {
    // 高波
    seaY = WATER_SURFACE_Y + (0.14 + hzNow.scale * 0.038) + Math.sin(t * 5.2) * 0.03;
    seaPulse = 1.02 + Math.sin(t * 4.5) * 0.012;
    foamScale = 1.06 + Math.sin(t * 4.8) * 0.04;
  }
  seaMesh.position.y = seaY;
  seaMesh.scale.set(seaPulse, 1, seaPulse);
  foamRingMesh.scale.set(foamScale, foamScale, 1);

  if (placedSpringRipples.length > 0) {
    for (let i = 0; i < placedSpringRipples.length; i++) {
      const rp = placedSpringRipples[i];
      const cyc = ((t * 0.8 + rp.phaseOffset) % 1.0);
      const rScale = 0.75 + cyc * 1.15;
      rp.mesh.scale.set(rScale, rScale, 1);
      rp.mesh.material.opacity = Math.max(0, 0.9 - cyc);
    }
  }
  if (hotSpringSteams.length > 0) {
    for (let i = 0; i < hotSpringSteams.length; i++) {
      updateHotSpringSteamVisual(hotSpringSteams[i], t);
    }
  }
  turtleGroup.position.y = -10.4 + Math.sin(t * 0.7) * 0.18; turtleGroup.rotation.y = Math.sin(t * 0.25) * 0.06;
  skyGroup.rotation.y = t * 0.015;

  // 地震発生中のみカメラ位置へ一時的な微小ゆれを加算し、描画直後に完全0復帰する
  let shakeX = 0, shakeY = 0, shakeZ = 0;
  if (!titleOpenNow && hzNow && hzNow.kind === 'quake' && hzNow.phase === 'active' && activeCamera && activeCamera.position) {
    const amp = 0.025 + hzNow.scale * 0.012;
    shakeX = Math.sin(t * 43.0) * amp;
    shakeY = Math.cos(t * 37.0) * amp * 0.7;
    shakeZ = Math.sin(t * 51.0) * amp * 0.5;
    activeCamera.position.x += shakeX;
    activeCamera.position.y += shakeY;
    activeCamera.position.z += shakeZ;
  }
  renderer.render(scene, activeCamera);
  if (shakeX !== 0 || shakeY !== 0 || shakeZ !== 0) {
    activeCamera.position.x -= shakeX;
    activeCamera.position.y -= shakeY;
    activeCamera.position.z -= shakeZ;
  }
}
requestAnimationFrame(animate);

window.addEventListener('resize', () => {
  const a = window.innerWidth / Math.max(1, window.innerHeight);
  [outerGroundCam, outerUnderCam, followCam, innerRobotCam].forEach(c => { c.aspect = a; c.updateProjectionMatrix(); });
  renderer.setSize(window.innerWidth, window.innerHeight);
  cameraDirty = true;
});
