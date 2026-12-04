// ============================================================================
// 【自律住人＆環境フックモジュール：entities.js】
// ・仕様書 第2章 2-6 ＆ 第3章 3-2 準拠
// ・固定物々交換NPC・敵・素材パズル・ペット特殊能力・side_1〜5を第1段階から休止
// ・自律住人（ミント・ルカ）をマイホームへ配置し、台本なし会話＆「渡す」反応を管理
// ・湧き水（淡水）＆近くの食べ物フックをActionEngineへ供給
// ============================================================================
window.ENTITY_DB = {
  residents: [
    { id: 'mint', name: 'ミント', icon: '🌿', color: 0x6ee7b7, x: -1, z: 1,  traits: 'のんびり屋で自然や水辺を眺めるのが好きな住人' },
    { id: 'luca', name: 'ルカ',   icon: '🔭', color: 0x93c5fd, x: 1,  z: 1,  traits: '好奇心が強く地形や空の変化を気にする住人' }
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
      items: [{ type: 'apple', x: -1, z: 1 }, { type: 'apple', x: 1, z: 0 }],
      portals: []
    };
  }
  const def = Object.assign({}, reg[CURRENT_AREA_ID]);
  // 第1段階では旧敵・旧物々交換NPC・旧パズル・旧ポータルを無効化
  def.npcId = null;
  def.enemyId = null;
  def.petId = null;
  def.puzzle = null;
  def.portals = [];
  return def;
}

function applyAreaPaletteToSpaceColors(areaDef) {
  if (!areaDef || !areaDef.palette || typeof SPACE_COLORS === 'undefined') return;
  if (areaDef.palette.pastelGreenTop !== undefined) SPACE_COLORS.pastelGreenTop = areaDef.palette.pastelGreenTop;
  if (areaDef.palette.pastelGreenMid !== undefined) SPACE_COLORS.pastelGreenMid = areaDef.palette.pastelGreenMid;
  if (areaDef.palette.dryPastelSoil  !== undefined) SPACE_COLORS.dryPastelSoil  = areaDef.palette.dryPastelSoil;
  if (areaDef.palette.wetSoilLv2     !== undefined) SPACE_COLORS.wetSoilLv2     = areaDef.palette.wetSoilLv2;
}

window.spawnAreaEntities = function(areaDef) {
  window.ACTIVE_ENTITIES.residents = [];
  if (!areaDef || areaDef.id !== 'home') return;
  window.ACTIVE_ENTITIES.residents = window.ENTITY_DB.residents.map(r => ({
    id: r.id,
    name: r.name,
    icon: r.icon,
    color: r.color,
    x: r.x,
    z: r.z,
    traits: r.traits,
    impressionOfPlayer: 'まだあまり話していない',
    recentChats: []
  }));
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
  HEIGHT_MAP = {};
  CHIP_MAP = {};
  WATER_MAP = {};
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
    ROBOT.pos.lv = HEIGHT_MAP[`${sp.x},${sp.z}`] ?? sp.lv ?? 0;
    ROBOT.pos.sx = 2; ROBOT.pos.sz = 2;
    ROBOT.posture = getSafePostureAt(ROBOT.pos.x, ROBOT.pos.z, ROBOT.pos.lv);
    clampCharSubPosForBodySize();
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
// 【自律住人の3D描画 ＆ 会話・渡す・湧き水・食事フック】
// ============================================================================
const residentGroup = new THREE.Group();
if (typeof scene !== 'undefined' && scene) scene.add(residentGroup);

function renderResidents3D() {
  while (residentGroup.children.length) residentGroup.remove(residentGroup.children[0]);
  const list = window.ACTIVE_ENTITIES.residents || [];
  list.forEach(res => {
    const ry = getSurfaceYAt(res.x, res.z, null, 3);
    const g = new THREE.Group();
    g.position.set(res.x, ry, res.z);
    g.userData.residentId = res.id;
    g.userData.baseY = ry;

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.24), new THREE.MeshLambertMaterial({ color: res.color || 0x93c5fd }));
    body.position.y = 0.26;
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.28, 0.28), new THREE.MeshLambertMaterial({ color: 0xfef3c7 }));
    head.position.y = 0.58;
    const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.07, 0.04), new THREE.MeshLambertMaterial({ color: 0x1e293b }));
    eyeL.position.set(-0.07, 0.60, 0.14);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.07;

    g.add(body, head, eyeL, eyeR);
    residentGroup.add(g);
  });
}

function findNearestResident(maxTileDist = 1) {
  const list = window.ACTIVE_ENTITIES.residents || [];
  let best = null, bestDist = 99;
  list.forEach(r => {
    const d = Math.max(Math.abs((ROBOT.pos.x || 0) - r.x), Math.abs((ROBOT.pos.z || 0) - r.z));
    if (d <= maxTileDist && d < bestDist) {
      best = r;
      bestDist = d;
    }
  });
  return best;
}

function getSurroundingsEntitiesSummary() {
  const parts = [];
  if (CURRENT_AREA_ID === 'home') {
    const distSpring = Math.max(Math.abs((ROBOT.pos.x || 0) - 1), Math.abs((ROBOT.pos.z || 0) - (-1)));
    parts.push(`湧き水スポット(東1・北1 / 現在距離${distSpring}マス)`);
  }
  const list = window.ACTIVE_ENTITIES.residents || [];
  list.forEach(r => {
    const d = Math.max(Math.abs((ROBOT.pos.x || 0) - r.x), Math.abs((ROBOT.pos.z || 0) - r.z));
    parts.push(`住人「${r.name}」(位置x=${r.x},z=${r.z} / 距離${d}マス / 印象:${r.impressionOfPlayer})`);
  });
  return parts.join(' / ') || 'なし';
}

// ActionEngine 連携フック群
window.ENTITY_HOOKS = {
  onDrinkFreshWater() {
    if (CURRENT_AREA_ID !== 'home') return { drank: false };
    const dist = Math.max(Math.abs((ROBOT.pos.x || 0) - 1), Math.abs((ROBOT.pos.z || 0) - (-1)));
    if (dist <= 1) return { drank: true };
    return { drank: false };
  },
  onEatNearby() {
    const idx = WORLD_ITEMS.findIndex(it =>
      it.type === 'apple' &&
      Math.abs((ROBOT.pos.x || 0) - it.x) <= 1 &&
      Math.abs((ROBOT.pos.z || 0) - it.z) <= 1
    );
    if (idx >= 0) {
      WORLD_ITEMS.splice(idx, 1);
      if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
      return { ate: true, foodName: 'リンゴ', hungerGain: 45 };
    }
    return { ate: false };
  },
  onGiveToResident(itemId, meta) {
    const res = findNearestResident(1);
    if (!res) return { accepted: false };
    res.impressionOfPlayer = `${meta.name}を分けてくれた親切な仲間`;
    res.recentChats.push(`${meta.name}をもらって喜んだ`);
    if (res.recentChats.length > 4) res.recentChats.shift();
    return { accepted: true, residentName: res.name };
  },
  onTalkWithResident(playerLine = '') {
    const res = findNearestResident(1);
    if (!res) return { talked: false };
    res.impressionOfPlayer = 'よく話しかけてくれる気の合う仲間';
    if (playerLine) {
      res.recentChats.push(`1号機「${playerLine}」`);
      if (res.recentChats.length > 4) res.recentChats.shift();
    }
    return { talked: true, residentName: res.name, residentTraits: res.traits };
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
    if (d.areaId && ['home', 'sky_1', 'earth_1'].includes(d.areaId)) {
      CURRENT_AREA_ID = d.areaId;
    }
    applyAreaPaletteToSpaceColors(getCurrentAreaDef());
    window.spawnAreaEntities(getCurrentAreaDef());
    if (Array.isArray(d.residents) && d.residents.length && CURRENT_AREA_ID === 'home') {
      window.ACTIVE_ENTITIES.residents = d.residents;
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

// 初期起動時のマイホーム住人配置＆アニメーション連動
saveHomeSnapshotIfHome();
window.spawnAreaEntities(getCurrentAreaDef());
renderResidents3D();
updateAreaAndPetBadgeUI();

if (typeof updateRobotUnifiedAnimation === 'function') {
  const _origAnim = updateRobotUnifiedAnimation;
  updateRobotUnifiedAnimation = function(t) {
    _origAnim(t);
    residentGroup.children.forEach((g, idx) => {
      g.position.y = (g.userData.baseY ?? 0) + Math.abs(Math.sin(t * 2.4 + idx * 1.5)) * 0.03;
      if (typeof robotGroup !== 'undefined') {
        const dx = robotGroup.position.x - g.position.x;
        const dz = robotGroup.position.z - g.position.z;
        if (Math.hypot(dx, dz) < 2.2) {
          g.rotation.y = Math.atan2(dx, dz);
        }
      }
    });
  };
}
