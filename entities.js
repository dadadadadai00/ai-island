// ============================================================================
// 【自律住人＆湧き水スポット（厳密サブ座標・視線合わせ・独立生活）：entities.js】
// ・すべての距離判定を1分割ブロック単位の外周フチ距離（ActionEngine）で厳密計算
// ・湧き水（距離1分割以内）・会話＆手渡し（距離2分割以内＋双方視線合わせ）
// ・住人（ミント・ルカ）も独立した生活リズムで島内を1分割単位で移動
// ============================================================================
window.SPRING_SPOT = {
  areaId: 'home',
  name: '湧き水スポット',
  absX: 7,   // タイル(1, -1)の中央サブ座標（占有: absX=6..8, absZ=-4..-2）
  absZ: -3,
  wRank: 3
};

window.ENTITY_DB = {
  residents: [
    { id: 'mint', name: 'ミント', icon: '🌿', color: 0x6ee7b7, absX: -3, absZ: 7, wRank: 2, rotY: 0,       traits: 'のんびり屋で自然や水辺を眺めるのが好きな住人' },
    { id: 'luca', name: 'ルカ',   icon: '🔭', color: 0x93c5fd, absX: 7,  absZ: 7, wRank: 2, rotY: Math.PI, traits: '好奇心が強く地形や空の変化を気にする住人' }
  ]
};

window.ACTIVE_ENTITIES = {
  residents: []
};

let CURRENT_AREA_ID = 'home';
let HOME_SAVE_DATA = null;

function getCurrentAreaDef() {
  const reg = window.AREA_REGISTRY || {};
  if (CURRENT_AREA_ID === 'home' || !reg[CURRENT_AREA_ID]) {
    return {
      id: 'home',
      group: 'home',
      name: '🏠 マイホーム（パステル島・創作保存）',
      persistent: true,
      palette: { pastelGreenTop: 0xa7f3d0, pastelGreenMid: 0x86efac, dryPastelSoil: 0xd4a373, wetSoilLv2: 0xb07d56 },
      spawn: { x: 0, z: 0, lv: 0 },
      defaultHeight: 0,
      heights: { '0,-1': 1, '0,-2': 1 },
      items: [{ type: 'apple', x: -1, z: -1 }, { type: 'apple', x: 2, z: 1 }],
      portals: []
    };
  }
  const def = Object.assign({}, reg[CURRENT_AREA_ID]);
  def.npcId = null; def.enemyId = null; def.petId = null; def.puzzle = null; def.portals = [];
  return def;
}

function applyAreaPaletteToSpaceColors(areaDef) {
  if (!areaDef || !areaDef.palette || typeof SPACE_COLORS === 'undefined') return;
  if (areaDef.palette.pastelGreenTop !== undefined) SPACE_COLORS.pastelGreenTop = areaDef.palette.pastelGreenTop;
  if (areaDef.palette.pastelGreenMid !== undefined) SPACE_COLORS.pastelGreenMid = areaDef.palette.pastelGreenMid;
  if (areaDef.palette.dryPastelSoil  !== undefined) SPACE_COLORS.dryPastelSoil  = areaDef.palette.dryPastelSoil;
  if (areaDef.palette.wetSoilLv2     !== undefined) SPACE_COLORS.wetSoilLv2     = areaDef.palette.wetSoilLv2;
}

function syncResidentFloorSubY(res) {
  const AE = window.ActionEngine;
  if (!AE || !res) return;
  res.subY = AE.computeFootprintFloorSubY(res.absX, res.absZ, res.wRank || 2, 20);
}

window.spawnAreaEntities = function(areaDef) {
  window.ACTIVE_ENTITIES.residents = [];
  if (!areaDef || areaDef.id !== 'home') return;
  window.ACTIVE_ENTITIES.residents = window.ENTITY_DB.residents.map(r => {
    const obj = {
      id: r.id, name: r.name, icon: r.icon, color: r.color,
      absX: r.absX, absZ: r.absZ, wRank: r.wRank || 2, rotY: r.rotY || 0, subY: 0,
      traits: r.traits,
      activity: '島を散歩中',
      impressionOfPlayer: 'まだあまり話していない',
      recentChats: []
    };
    syncResidentFloorSubY(obj);
    return obj;
  });
};

function saveHomeSnapshotIfHome() {
  if (CURRENT_AREA_ID !== 'home') return;
  HOME_SAVE_DATA = {
    heightMap: JSON.parse(JSON.stringify(HEIGHT_MAP)),
    chipMap: JSON.parse(JSON.stringify(CHIP_MAP)),
    items: JSON.parse(JSON.stringify(WORLD_ITEMS))
  };
}

function applyAreaTerrainToWorld(areaDef) {
  HEIGHT_MAP = {}; CHIP_MAP = {}; WATER_MAP = {};
  applyAreaPaletteToSpaceColors(areaDef);

  if (areaDef.persistent && HOME_SAVE_DATA && HOME_SAVE_DATA.heightMap) {
    HEIGHT_MAP  = JSON.parse(JSON.stringify(HOME_SAVE_DATA.heightMap));
    CHIP_MAP    = JSON.parse(JSON.stringify(HOME_SAVE_DATA.chipMap || {}));
    WORLD_ITEMS = JSON.parse(JSON.stringify(HOME_SAVE_DATA.items || []));
  } else {
    const defH = Number.isFinite(areaDef.defaultHeight) ? areaDef.defaultHeight : 0;
    for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) HEIGHT_MAP[`${x},${z}`] = defH;
    if (areaDef.heights) Object.keys(areaDef.heights).forEach(k => { HEIGHT_MAP[k] = areaDef.heights[k]; });
    if (Array.isArray(areaDef.carves)) {
      areaDef.carves.forEach(c => {
        if (c.type === 'top') carveTopSubLayers(c.x, c.z, HEIGHT_MAP[`${c.x},${c.z}`] ?? 0, c.keep ?? 2);
        else if (c.type === 'tunnel') carveCrawlTunnelBlock(c.x, c.z, c.lv ?? 0, c.w ?? 3, c.h ?? 2);
      });
    }
    WORLD_ITEMS = Array.isArray(areaDef.items) ? areaDef.items.map(it => ({ ...it })) : [];
  }
  enforceOuterWaterWallIntegrity();
  window.spawnAreaEntities(areaDef);
}

window.switchAreaById = function(targetAreaId, withFade = true) {
  const allowed = ['home', 'sky_1', 'earth_1'];
  if (!allowed.includes(targetAreaId)) {
    if (typeof showToast === 'function') showToast('🔒 このエリアは第2段階以降で解放されます');
    return false;
  }
  if (CURRENT_AREA_ID === 'home') saveHomeSnapshotIfHome();

  const finishSwitch = () => {
    CURRENT_AREA_ID = targetAreaId;
    const areaDef = getCurrentAreaDef();
    applyAreaTerrainToWorld(areaDef);

    const sp = areaDef.spawn || { x: 0, z: 0, lv: 0 };
    ROBOT.pos.x = sp.x; ROBOT.pos.z = sp.z;
    ROBOT.pos.sx = 2; ROBOT.pos.sz = 2;
    ROBOT.pos.lv = HEIGHT_MAP[`${sp.x},${sp.z}`] ?? sp.lv ?? 0;
    if (window.ActionEngine) {
      const stats = window.ActionEngine.getBodyStats();
      ROBOT.pos.subY = window.ActionEngine.computeFootprintFloorSubY(sp.x * 5 + 2, sp.z * 5 + 2, stats.wRank, 20);
    }
    ROBOT.posture = getSafePostureAt(ROBOT.pos.x, ROBOT.pos.z, ROBOT.pos.lv);
    if (typeof visualPosInitialized !== 'undefined') visualPosInitialized = false;
    if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
    if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition(true);
    if (typeof cameraDirty !== 'undefined') cameraDirty = true;
    if (typeof updateAllCamerasTransform === 'function') updateAllCamerasTransform();
    if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
    updateAreaAndPetBadgeUI();
    if (typeof saveWorldState === 'function') saveWorldState();
    if (typeof showToast === 'function') showToast(`🗺️ ${areaDef.name}`);
  };

  const fadeEl = document.getElementById('area-fade');
  if (withFade && fadeEl) {
    fadeEl.style.opacity = '1';
    setTimeout(() => { finishSwitch(); setTimeout(() => { fadeEl.style.opacity = '0'; }, 80); }, 200);
  } else {
    finishSwitch();
  }
  return true;
};

function updateAreaAndPetBadgeUI() {
  const areaDef = getCurrentAreaDef();
  const aEl = document.getElementById('ui-area-name');
  if (aEl) aEl.innerText = areaDef.name;
  const resNames = (window.ACTIVE_ENTITIES.residents || []).map(r => r.name).join('・');
  const pEl = document.getElementById('ui-pet-badge');
  if (pEl) pEl.innerText = resNames ? `🏝️ 自律住人：${resNames}` : '🏝️ 単独探索エリア';
  const daEl = document.getElementById('diary-area-label');
  if (daEl) daEl.innerText = `📍 ${areaDef.name}${areaDef.persistent ? '（創作保存ON）' : ''}`;
  const dpEl = document.getElementById('diary-pet-label');
  if (dpEl) dpEl.innerText = resNames ? `🏝️ 島の自律住人：${resNames}` : '🏝️ このエリアには他の住人はいません';
}

// ============================================================================
// 【自律住人の3D描画（厳密サブ座標＆視線連動）】
// ============================================================================
const residentGroup = new THREE.Group();
if (typeof scene !== 'undefined' && scene) scene.add(residentGroup);
const residentMeshesById = {};

function renderResidents3D() {
  while (residentGroup.children.length) residentGroup.remove(residentGroup.children[0]);
  Object.keys(residentMeshesById).forEach(k => delete residentMeshesById[k]);

  const AE = window.ActionEngine;
  const list = window.ACTIVE_ENTITIES.residents || [];
  list.forEach(res => {
    syncResidentFloorSubY(res);
    const rect = AE ? AE.getFootprintRect(res.absX, res.absZ, res.wRank || 2) : { centerWX: 0, centerWZ: 0 };
    const ry = (res.subY || 0) * 0.20;

    const g = new THREE.Group();
    g.position.set(rect.centerWX, ry, rect.centerWZ);
    g.rotation.y = res.rotY || 0;
    g.userData.residentId = res.id;

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.34, 0.24), new THREE.MeshLambertMaterial({ color: res.color || 0x93c5fd }));
    body.position.y = 0.24;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.26, 0.26), new THREE.MeshLambertMaterial({ color: 0xfef3c7 }));
    head.position.y = 0.54;
    const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.07, 0.04), new THREE.MeshLambertMaterial({ color: 0x1e293b }));
    eyeL.position.set(-0.06, 0.56, 0.13);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.06;

    g.add(body, head, eyeL, eyeR);
    residentGroup.add(g);
    residentMeshesById[res.id] = g;
  });
}

// 住人の独立した生活リズム（毎ターン1〜2分割ブロック自律移動・重なり回避）
window.stepResidentsAutonomousTurn = function(lockedResidentId = null) {
  const AE = window.ActionEngine;
  if (!AE || CURRENT_AREA_ID !== 'home') return;
  const stats = AE.getBodyStats();
  const { absX: pAbsX, absZ: pAbsZ } = AE.getRobotAbsPos();
  const list = window.ACTIVE_ENTITIES.residents || [];
  const dirs = [
    { dx: 1, dz: 0, rot: Math.PI / 2 },
    { dx: -1, dz: 0, rot: -Math.PI / 2 },
    { dx: 0, dz: 1, rot: 0 },
    { dx: 0, dz: -1, rot: Math.PI }
  ];

  list.forEach(res => {
    if (res.id === lockedResidentId) {
      res.activity = '1号機と会話中';
      return;
    }
    // 35%の確率でその場でひと休み・景色を眺める
    if (Math.random() < 0.35) {
      res.activity = '島でのんびり休憩中';
      return;
    }
    const steps = Math.random() < 0.5 ? 1 : 2;
    const d = dirs[Math.floor(Math.random() * dirs.length)];
    for (let s = 0; s < steps; s++) {
      const nx = res.absX + d.dx;
      const nz = res.absZ + d.dz;
      // 島の内側（余裕1分割残し）に収める
      if (nx < -8 || nx > 12 || nz < -8 || nz > 12) break;
      // プレイヤー・湧き水・他の住人と重ならない
      if (AE.getFootprintEdgeDist(nx, nz, res.wRank, pAbsX, pAbsZ, stats.wRank) === 0) break;
      if (AE.getFootprintEdgeDist(nx, nz, res.wRank, window.SPRING_SPOT.absX, window.SPRING_SPOT.absZ, window.SPRING_SPOT.wRank) === 0) break;
      const hitOther = list.some(o => o.id !== res.id && AE.getFootprintEdgeDist(nx, nz, res.wRank, o.absX, o.absZ, o.wRank) === 0);
      if (hitOther) break;
      const nextSubY = AE.computeFootprintFloorSubY(nx, nz, res.wRank, 20);
      if (Math.abs(nextSubY - (res.subY || 0)) > 2) break;
      res.absX = nx;
      res.absZ = nz;
      res.subY = nextSubY;
      res.rotY = d.rot;
      res.activity = '島を散歩中';
    }
  });
};

function findNearestResidentByEdge(pAbsX, pAbsZ, pWidth, maxEdgeDist = 2) {
  const AE = window.ActionEngine;
  if (!AE) return null;
  const list = window.ACTIVE_ENTITIES.residents || [];
  let best = null, bestDist = 999;
  list.forEach(r => {
    const d = AE.getFootprintEdgeDist(pAbsX, pAbsZ, pWidth, r.absX, r.absZ, r.wRank || 2);
    if (d < bestDist) {
      bestDist = d;
      best = r;
    }
  });
  if (!best) return null;
  return { resident: best, edgeDist: bestDist, withinRange: bestDist <= maxEdgeDist };
}

function getSurroundingsEntitiesSummary() {
  const AE = window.ActionEngine;
  if (!AE) return 'なし';
  const stats = AE.getBodyStats();
  const { absX, absZ } = AE.getRobotAbsPos();
  const parts = [];

  if (CURRENT_AREA_ID === 'home') {
    const sp = window.SPRING_SPOT;
    const d = AE.getFootprintEdgeDist(absX, absZ, stats.wRank, sp.absX, sp.absZ, sp.wRank);
    const dirLbl = AE.getRelativeDirName(absX, absZ, stats.wRank, sp.absX, sp.absZ, sp.wRank);
    parts.push(`湧き水スポット(${dirLbl}・体のフチ距離${d}分割 / 距離1分割以内で飲水可)`);
  }

  (WORLD_ITEMS || []).forEach(it => {
    const ix = it.x * 5 + 2, iz = it.z * 5 + 2;
    const d = AE.getFootprintEdgeDist(absX, absZ, stats.wRank, ix, iz, 1);
    const dirLbl = AE.getRelativeDirName(absX, absZ, stats.wRank, ix, iz, 1);
    const name = it.type === 'apple' ? 'リンゴ' : it.type;
    parts.push(`${name}(${dirLbl}・フチ距離${d}分割 / 距離1分割以内で食事・拾う可)`);
  });

  (window.ACTIVE_ENTITIES.residents || []).forEach(r => {
    const d = AE.getFootprintEdgeDist(absX, absZ, stats.wRank, r.absX, r.absZ, r.wRank || 2);
    const dirLbl = AE.getRelativeDirName(absX, absZ, stats.wRank, r.absX, r.absZ, r.wRank || 2);
    parts.push(`住人「${r.name}」(${dirLbl}・フチ距離${d}分割 / 距離2分割以内で会話・手渡し可 / ${r.activity})`);
  });

  return parts.join(' / ') || 'なし';
}

// --- ActionEngine 連携フック（厳密な外周フチ距離判定＆視線合わせ） ---
window.ENTITY_HOOKS = {
  checkOverlapObstacle(nextAbsX, nextAbsZ, pWidth) {
    const AE = window.ActionEngine;
    if (!AE || CURRENT_AREA_ID !== 'home') return { blocked: false };
    const sp = window.SPRING_SPOT;
    if (AE.getFootprintEdgeDist(nextAbsX, nextAbsZ, pWidth, sp.absX, sp.absZ, sp.wRank) === 0) {
      return { blocked: true, reason: '湧き水スポットのフチに隣接した' };
    }
    const list = window.ACTIVE_ENTITIES.residents || [];
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (AE.getFootprintEdgeDist(nextAbsX, nextAbsZ, pWidth, r.absX, r.absZ, r.wRank || 2) === 0) {
        return { blocked: true, reason: `住人「${r.name}」のすぐそばに隣接した` };
      }
    }
    return { blocked: false };
  },

  onDrinkFreshWater(pAbsX, pAbsZ, pWidth) {
    const AE = window.ActionEngine;
    if (!AE || CURRENT_AREA_ID !== 'home') return { drank: false };
    const sp = window.SPRING_SPOT;
    const edgeDist = AE.getFootprintEdgeDist(pAbsX, pAbsZ, pWidth, sp.absX, sp.absZ, sp.wRank);
    const dirLbl = AE.getRelativeDirName(pAbsX, pAbsZ, pWidth, sp.absX, sp.absZ, sp.wRank);
    if (edgeDist <= 1) {
      const faceAngle = AE.getAngleBetweenFootprints(pAbsX, pAbsZ, pWidth, sp.absX, sp.absZ, sp.wRank);
      return { drank: true, edgeDist, faceAngle };
    }
    return {
      drank: false,
      tooFarNote: `湧き水スポットまで体のフチ距離${edgeDist}分割（${dirLbl}方向）離れていて飲めなかった（距離1分割以内まで近づく必要がある）`
    };
  },

  onEatNearby(pAbsX, pAbsZ, pWidth) {
    const AE = window.ActionEngine;
    if (!AE) return { ate: false };
    let nearestDist = 999, nearestDir = '';
    for (let i = 0; i < WORLD_ITEMS.length; i++) {
      const it = WORLD_ITEMS[i];
      if (it.type !== 'apple') continue;
      const ix = it.x * 5 + 2, iz = it.z * 5 + 2;
      const d = AE.getFootprintEdgeDist(pAbsX, pAbsZ, pWidth, ix, iz, 1);
      if (d <= 1) {
        const faceAngle = AE.getAngleBetweenFootprints(pAbsX, pAbsZ, pWidth, ix, iz, 1);
        WORLD_ITEMS.splice(i, 1);
        if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
        return { ate: true, foodName: 'リンゴ', edgeDist: d, faceAngle };
      }
      if (d < nearestDist) {
        nearestDist = d;
        nearestDir = AE.getRelativeDirName(pAbsX, pAbsZ, pWidth, ix, iz, 1);
      }
    }
    if (nearestDist < 999) {
      return {
        ate: false,
        tooFarNote: `一番近いリンゴまで体のフチ距離${nearestDist}分割（${nearestDir}方向）離れていて食べられなかった（距離1分割以内まで近づく必要がある）`
      };
    }
    return { ate: false };
  },

  onPickupWorldItem(pAbsX, pAbsZ, pWidth) {
    const AE = window.ActionEngine;
    if (!AE) return { picked: false };
    for (let i = 0; i < WORLD_ITEMS.length; i++) {
      const it = WORLD_ITEMS[i];
      const ix = it.x * 5 + 2, iz = it.z * 5 + 2;
      const d = AE.getFootprintEdgeDist(pAbsX, pAbsZ, pWidth, ix, iz, 1);
      if (d <= 1) {
        const faceAngle = AE.getAngleBetweenFootprints(pAbsX, pAbsZ, pWidth, ix, iz, 1);
        WORLD_ITEMS.splice(i, 1);
        if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
        const nameMap = { apple: 'リンゴ', flower: 'パステル花', stone: '丸い石', wood: '流木' };
        return { picked: true, itemId: it.type, itemName: nameMap[it.type] || it.type, faceAngle };
      }
    }
    return { picked: false };
  },

  onGiveToResident(itemId, meta, pAbsX, pAbsZ, pWidth) {
    const AE = window.ActionEngine;
    if (!AE) return { accepted: false };
    const hit = findNearestResidentByEdge(pAbsX, pAbsZ, pWidth, 2);
    if (!hit) return { accepted: false };
    const res = hit.resident;
    if (!hit.withinRange) {
      const dirLbl = AE.getRelativeDirName(pAbsX, pAbsZ, pWidth, res.absX, res.absZ, res.wRank || 2);
      return {
        accepted: false,
        tooFarNote: `一番近い「${res.name}」まで体のフチ距離${hit.edgeDist}分割（${dirLbl}方向）離れていて渡せなかった（距離2分割以内まで近づく必要がある）`
      };
    }
    // 互いに相手の方角へ向き直る
    const faceAngle = AE.getAngleBetweenFootprints(pAbsX, pAbsZ, pWidth, res.absX, res.absZ, res.wRank || 2);
    res.rotY = AE.getAngleBetweenFootprints(res.absX, res.absZ, res.wRank || 2, pAbsX, pAbsZ, pWidth);
    res.impressionOfPlayer = `${meta.name}を分けてくれた親切な仲間`;
    res.recentChats.push(`${meta.name}をもらって喜んだ`);
    if (res.recentChats.length > 4) res.recentChats.shift();
    return { accepted: true, residentId: res.id, residentName: res.name, edgeDist: hit.edgeDist, faceAngle };
  },

  onTalkWithResident(pAbsX, pAbsZ, pWidth, playerLine = '') {
    const AE = window.ActionEngine;
    if (!AE) return { talked: false };
    const hit = findNearestResidentByEdge(pAbsX, pAbsZ, pWidth, 2);
    if (!hit) return { talked: false };
    const res = hit.resident;
    if (!hit.withinRange) {
      const dirLbl = AE.getRelativeDirName(pAbsX, pAbsZ, pWidth, res.absX, res.absZ, res.wRank || 2);
      return {
        talked: false,
        tooFarNote: `一番近い「${res.name}」まで体のフチ距離${hit.edgeDist}分割（${dirLbl}方向）離れていて会話できなかった（互いのフチ距離2分割以内まで歩み寄る必要がある）`
      };
    }
    // 互いに相手の方角へ向き直って視線を合わせる
    const faceAngle = AE.getAngleBetweenFootprints(pAbsX, pAbsZ, pWidth, res.absX, res.absZ, res.wRank || 2);
    res.rotY = AE.getAngleBetweenFootprints(res.absX, res.absZ, res.wRank || 2, pAbsX, pAbsZ, pWidth);
    res.impressionOfPlayer = '向き合って話してくれる気の合う仲間';
    if (playerLine) {
      res.recentChats.push(`1号機「${playerLine}」`);
      if (res.recentChats.length > 4) res.recentChats.shift();
    }
    return { talked: true, residentId: res.id, residentName: res.name, residentTraits: res.traits, edgeDist: hit.edgeDist, faceAngle };
  }
};

if (typeof rebuildTerrainAndItems === 'function') {
  const _origRebuild = rebuildTerrainAndItems;
  rebuildTerrainAndItems = function() {
    _origRebuild();
    renderResidents3D();
  };
  rebuildTerrainAndItems();
}

if (typeof saveWorldState === 'function') {
  const _origSave = saveWorldState;
  saveWorldState = function() {
    saveHomeSnapshotIfHome();
    _origSave();
    try {
      const raw = safeStorage.getItem('ais_island_v30_core');
      if (raw) {
        const obj = JSON.parse(raw);
        obj.areaId = CURRENT_AREA_ID;
        obj.homeSave = HOME_SAVE_DATA;
        obj.residents = window.ACTIVE_ENTITIES.residents;
        safeStorage.setItem('ais_island_v30_core', JSON.stringify(obj));
      }
    } catch (e) {}
  };
}

if (typeof applyLoadedWorldData === 'function') {
  const _origApply = applyLoadedWorldData;
  applyLoadedWorldData = function(d) {
    _origApply(d);
    if (!d) return;
    if (d.homeSave && typeof d.homeSave === 'object') HOME_SAVE_DATA = d.homeSave;
    if (d.areaId && ['home', 'sky_1', 'earth_1'].includes(d.areaId)) CURRENT_AREA_ID = d.areaId;
    applyAreaPaletteToSpaceColors(getCurrentAreaDef());
    window.spawnAreaEntities(getCurrentAreaDef());
    if (Array.isArray(d.residents) && d.residents.length && CURRENT_AREA_ID === 'home') {
      window.ACTIVE_ENTITIES.residents = d.residents.map(r => Object.assign({
        absX: -3, absZ: 7, wRank: 2, rotY: 0, subY: 0, activity: '島を散歩中'
      }, r));
      window.ACTIVE_ENTITIES.residents.forEach(syncResidentFloorSubY);
    }
    updateAreaAndPetBadgeUI();
  };
}

if (typeof saveSettings === 'function') {
  const _origSaveSettings = saveSettings;
  saveSettings = function() {
    const jumpEl = document.getElementById('setting-jump-area');
    const jumpId = jumpEl ? jumpEl.value : '';
    _origSaveSettings();
    if (jumpId) {
      if (jumpEl) jumpEl.value = '';
      window.switchAreaById(jumpId, true);
    }
    updateAreaAndPetBadgeUI();
  };
}

saveHomeSnapshotIfHome();
window.spawnAreaEntities(getCurrentAreaDef());
renderResidents3D();
updateAreaAndPetBadgeUI();

// 住人の滑らかなサブ座標移動 ＆ 向き（res.rotY）の補間アニメーション
if (typeof updateRobotUnifiedAnimation === 'function') {
  const _origAnim = updateRobotUnifiedAnimation;
  updateRobotUnifiedAnimation = function(t) {
    _origAnim(t);
    const AE = window.ActionEngine;
    (window.ACTIVE_ENTITIES.residents || []).forEach((res, idx) => {
      const g = residentMeshesById[res.id];
      if (!g || !AE) return;
      const rect = AE.getFootprintRect(res.absX, res.absZ, res.wRank || 2);
      const targetY = (res.subY || 0) * 0.20 + Math.abs(Math.sin(t * 2.4 + idx * 1.5)) * 0.025;
      g.position.x += (rect.centerWX - g.position.x) * 0.14;
      g.position.y += (targetY - g.position.y) * 0.14;
      g.position.z += (rect.centerWZ - g.position.z) * 0.14;

      let diff = (res.rotY || 0) - g.rotation.y;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      g.rotation.y += diff * 0.22;
    });
  };
}
