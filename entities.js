// ============================================================================
// 【自律住人・湧き水スポット・西端交換所・エリア管理：entities.js】
// ・障害物共通窓口（checkOverlapObstacle）が shortLabel を返し全処理と同期
// ・土0個での「今exchange可」誤表示および非食品への「eat可」誤表示を排除
// ・後付けセーブ上書きを廃止し、window.EntitiesModule で brain.js と正規連携
// ・設定の「他の住人表示（デフォルトOFF）」に完全連動（非表示時は3D・衝突・AI送信除外）
// ============================================================================
window.SPRING_SPOT = {
  areaId: 'home',
  name: '湧き水スポット',
  shortLabel: '湧き水',
  absX: 7,
  absZ: -3,
  wRank: 3
};

window.EXCHANGE_SPOT = {
  areaId: 'home',
  name: '土→リンゴ交換所',
  shortLabel: '交換所',
  absX: -8,
  absZ: 2,
  wRank: 2,
  needSoil: 5
};

function createDefaultResidentGauges() {
  return {
    health: 100,
    thirst: 100,
    hunger: 100,
    energy: 100,
    fulfillment: 60,
    expConfirmed: 0,
    expToday: 0
  };
}

function isResidentsShown() {
  return (typeof window.isResidentsVisible === 'function') ? window.isResidentsVisible() : false;
}

window.ENTITY_DB = {
  residents: [
    { id: 'mint', name: 'ミント', icon: '🌿', color: 0x6ee7b7, absX: -3, absZ: 7, wRank: 2, sizeAvg: 2.0, rotY: 0,       traits: 'のんびり屋で水辺や植物を眺めるのが好きな住人' },
    { id: 'luca', name: 'ルカ',   icon: '🔭', color: 0x93c5fd, absX: 7,  absZ: 7, wRank: 2, sizeAvg: 2.5, rotY: Math.PI, traits: '好奇心が強く地形や空の変化を気にする住人' }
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
      items: [{ type: 'apple', x: -1, z: -1 }],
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
      absX: r.absX, absZ: r.absZ, wRank: r.wRank || 2, sizeAvg: r.sizeAvg || 2.5,
      rotY: r.rotY || 0, subY: 0,
      traits: r.traits,
      gauges: createDefaultResidentGauges(),
      sleepTurnsLeft: 0,
      activity: '島で過ごしている',
      lastSay: '',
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
  HEIGHT_MAP = {};
  CHIP_MAP = {};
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
      window.ActionEngine.state.inWater = false;
      window.ActionEngine.state.diveDepth = 0;
      window.ActionEngine.state.diveTurns = 0;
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
  const pEl = document.getElementById('ui-pet-badge');
  const exDep = (window.ActionEngine && window.ActionEngine.state) ? (window.ActionEngine.state.exchangeSoilDeposited || 0) : 0;
  if (pEl) {
    if (CURRENT_AREA_ID !== 'home') {
      pEl.innerText = '🏝️ 単独探索エリア';
    } else if (isResidentsShown()) {
      const resNames = (window.ACTIVE_ENTITIES.residents || []).map(r => r.name).join('・');
      pEl.innerText = `🏝️ ${resNames}｜🍎${exDep}/5`;
    } else {
      pEl.innerText = `🍎 交換所 土${exDep}/5`;
    }
  }
  const daEl = document.getElementById('diary-area-label');
  if (daEl) daEl.innerText = `📍 ${areaDef.name}${areaDef.persistent ? '（創作保存ON）' : ''}`;
}

// ============================================================================
// 【統合セーブ／ロード窓口（brain.js から正規呼び出し）】
// ============================================================================
window.EntitiesModule = {
  syncHomeSnapshot: saveHomeSnapshotIfHome,
  exportState() {
    saveHomeSnapshotIfHome();
    return {
      areaId: CURRENT_AREA_ID,
      homeSave: HOME_SAVE_DATA ? JSON.parse(JSON.stringify(HOME_SAVE_DATA)) : null,
      residents: JSON.parse(JSON.stringify(window.ACTIVE_ENTITIES.residents || []))
    };
  },
  importState(data) {
    if (!data || typeof data !== 'object') return;
    if (data.homeSave && typeof data.homeSave === 'object') {
      HOME_SAVE_DATA = JSON.parse(JSON.stringify(data.homeSave));
    }
    if (data.areaId && ['home', 'sky_1', 'earth_1'].includes(data.areaId)) {
      CURRENT_AREA_ID = data.areaId;
    }
    applyAreaPaletteToSpaceColors(getCurrentAreaDef());
    window.spawnAreaEntities(getCurrentAreaDef());
    if (Array.isArray(data.residents) && data.residents.length && CURRENT_AREA_ID === 'home') {
      window.ACTIVE_ENTITIES.residents = data.residents.map(r => Object.assign({
        absX: -3, absZ: 7, wRank: 2, sizeAvg: 2.5, rotY: 0, subY: 0,
        gauges: createDefaultResidentGauges(), sleepTurnsLeft: 0, activity: '島で過ごしている', lastSay: ''
      }, r));
      window.ACTIVE_ENTITIES.residents.forEach(syncResidentFloorSubY);
    }
    renderResidents3D();
    updateAreaAndPetBadgeUI();
  }
};

// ============================================================================
// 【自律住人の3D描画（設定OFF時は完全非表示）】
// ============================================================================
const residentGroup = new THREE.Group();
if (typeof scene !== 'undefined' && scene) scene.add(residentGroup);
const residentMeshesById = {};

function renderResidents3D() {
  while (residentGroup.children.length) residentGroup.remove(residentGroup.children[0]);
  Object.keys(residentMeshesById).forEach(k => delete residentMeshesById[k]);

  if (!isResidentsShown()) return;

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

// ============================================================================
// 【住人の6ゲージ更新＆AI判断実行（住人表示ON時のみ稼働）】
// ============================================================================
function resolveDirByName(dirName) {
  if (typeof ALL_DIRS !== 'undefined' && ALL_DIRS.length && typeof dirName === 'string') {
    const clean = dirName.trim();
    const hit = ALL_DIRS.find(d => d.name.replace('(斜め)', '') === clean || d.name === clean);
    if (hit) return hit;
  }
  return { name: '南', dx: 0, dz: 1, rot: 0 };
}

function updateResidentSixGauges(res, delta = {}) {
  const AE = window.ActionEngine;
  res.gauges = Object.assign(createDefaultResidentGauges(), res.gauges || {});
  const g = res.gauges;
  const meta = AE ? AE.computeMetabolismBySizeAvg(res.sizeAvg || 2.5) : {
    baseThirstDrain: 4, baseHungerDrain: 4, baseEnergyDrain: 2, starveHealthDrain: 6,
    sleepThirstDrain: 1, sleepHungerDrain: 1
  };

  if (delta.isSleeping) {
    g.thirst = Math.max(0, g.thirst - meta.sleepThirstDrain);
    g.hunger = Math.max(0, g.hunger - meta.sleepHungerDrain);
  } else {
    g.thirst = Math.max(0, g.thirst - meta.baseThirstDrain - (delta.thirstCost || 0));
    g.hunger = Math.max(0, g.hunger - meta.baseHungerDrain - (delta.hungerCost || 0));
    g.energy = Math.max(0, g.energy - meta.baseEnergyDrain - (delta.energyCost || 0));
  }

  g.energy      = Math.min(100, Math.max(0, g.energy + (delta.energyGain || 0)));
  g.thirst      = Math.min(100, Math.max(0, g.thirst + (delta.thirstGain || 0)));
  g.hunger      = Math.min(100, Math.max(0, g.hunger + (delta.hungerGain || 0)));
  g.fulfillment = Math.min(100, Math.max(0, g.fulfillment + (delta.fulfillmentGain || 0) - (delta.isSleeping ? 0 : 1)));
  g.health      = Math.min(100, Math.max(0, g.health + (delta.healthGain || 0)));

  if (g.thirst <= 0 || g.hunger <= 0 || g.energy <= 0) {
    g.health = Math.max(0, g.health - meta.starveHealthDrain);
  }
  g.expToday = (g.expToday || 0) + (delta.ok ? 2 : 1) + (g.fulfillment >= 85 ? 1 : 0);

  if (g.health <= 0) {
    g.expToday = 0;
    g.health = 100; g.thirst = 100; g.hunger = 100; g.energy = 100; g.fulfillment = 50;
    res.activity = '力尽きて休養後に復帰した';
  }
}

window.commitResidentsDailyExp = function() {
  if (!isResidentsShown()) return;
  (window.ACTIVE_ENTITIES.residents || []).forEach(r => {
    if (!r.gauges) return;
    r.gauges.expConfirmed = (r.gauges.expConfirmed || 0) + (r.gauges.expToday || 0);
    r.gauges.expToday = 0;
  });
};

window.applyResidentAiDecisions = function(resDecisions = []) {
  const AE = window.ActionEngine;
  if (!AE || CURRENT_AREA_ID !== 'home' || !isResidentsShown()) return [];
  const pStats = AE.getBodyStats();
  const { absX: pAbsX, absZ: pAbsZ } = AE.getRobotAbsPos();
  const list = window.ACTIVE_ENTITIES.residents || [];
  const mapById = {};
  (Array.isArray(resDecisions) ? resDecisions : []).forEach(d => {
    if (d && d.id) mapById[String(d.id).toLowerCase()] = d;
  });

  const replies = [];

  list.forEach(res => {
    res.gauges = Object.assign(createDefaultResidentGauges(), res.gauges || {});
    const meta = AE.computeMetabolismBySizeAvg(res.sizeAvg || 2.5);
    const cmd = mapById[res.id] || mapById[res.name] || null;
    const act = cmd ? String(cmd.action || 'play').toLowerCase() : 'wait';
    const rawSay = (cmd && typeof cmd.say === 'string') ? cmd.say.trim().slice(0, 45) : '';
    const isSilentSay = !rawSay || /^[\.\・…\s　]+$/.test(rawSay);
    const say = isSilentSay ? '' : rawSay;
    res.lastSay = say;

    if (act !== 'rest') res.sleepTurnsLeft = 0;

    if (act === 'move') {
      const dir = resolveDirByName(cmd.dir);
      const reqSteps = Math.max(1, Math.min(3, Math.floor(Number(cmd.steps) || 1)));
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      let moved = 0;
      const canResStep = (nx, nz) => {
        if (nx < -9 || nx > 13 || nz < -9 || nz > 13) return null;
        if (AE.getFootprintEdgeDist(nx, nz, res.wRank, pAbsX, pAbsZ, pStats.wRank) === 0) return null;
        if (AE.getFootprintEdgeDist(nx, nz, res.wRank, window.SPRING_SPOT.absX, window.SPRING_SPOT.absZ, window.SPRING_SPOT.wRank) === 0) return null;
        if (AE.getFootprintEdgeDist(nx, nz, res.wRank, window.EXCHANGE_SPOT.absX, window.EXCHANGE_SPOT.absZ, window.EXCHANGE_SPOT.wRank) === 0) return null;
        if (list.some(o => o.id !== res.id && AE.getFootprintEdgeDist(nx, nz, res.wRank, o.absX, o.absZ, o.wRank) === 0)) return null;
        const nextY = AE.computeFootprintFloorSubY(nx, nz, res.wRank, 20);
        if (Math.abs(nextY - (res.subY || 0)) > 2) return null;
        return nextY;
      };
      for (let s = 0; s < reqSteps; s++) {
        let nx = res.absX + dx, nz = res.absZ + dz;
        let nextY = canResStep(nx, nz);
        if (nextY === null && dx !== 0 && dz !== 0) {
          const yX = canResStep(res.absX + dx, res.absZ);
          const yZ = canResStep(res.absX, res.absZ + dz);
          if (yX !== null) { nx = res.absX + dx; nz = res.absZ; nextY = yX; }
          else if (yZ !== null) { nx = res.absX; nz = res.absZ + dz; nextY = yZ; }
        }
        if (nextY === null) break;
        res.absX = nx; res.absZ = nz; res.subY = nextY; res.rotY = dir.rot;
        moved++;
      }
      res.activity = moved > 0 ? `${dir.name.replace('(斜め)', '')}へ${moved}分割移動` : '道がつかえて立ち止まった';
      updateResidentSixGauges(res, { ok: moved > 0, energyCost: Math.max(1, moved) });
    } else if (act === 'drink') {
      const sp = window.SPRING_SPOT;
      const d = AE.getFootprintEdgeDist(res.absX, res.absZ, res.wRank, sp.absX, sp.absZ, sp.wRank);
      if (d <= 1) {
        res.rotY = AE.getAngleBetweenFootprints(res.absX, res.absZ, res.wRank, sp.absX, sp.absZ, sp.wRank);
        res.activity = '湧き水を飲んだ';
        updateResidentSixGauges(res, { ok: true, thirstGain: meta.drinkThirstGain, healthGain: meta.drinkHealthGain, fulfillmentGain: 4 });
      } else {
        res.activity = '湧き水に届かず飲めなかった';
        updateResidentSixGauges(res, { ok: false });
      }
    } else if (act === 'eat') {
      let ate = false;
      for (let i = 0; i < WORLD_ITEMS.length; i++) {
        const it = WORLD_ITEMS[i];
        if (it.type !== 'apple') continue;
        const ix = it.x * 5 + 2, iz = it.z * 5 + 2;
        if (AE.getFootprintEdgeDist(res.absX, res.absZ, res.wRank, ix, iz, 1) <= 1) {
          res.rotY = AE.getAngleBetweenFootprints(res.absX, res.absZ, res.wRank, ix, iz, 1);
          WORLD_ITEMS.splice(i, 1);
          ate = true;
          break;
        }
      }
      res.activity = ate ? 'リンゴを食べた' : '近くに食べ物がなかった';
      updateResidentSixGauges(res, ate ? { ok: true, hungerGain: meta.eatHungerGain, healthGain: meta.eatHealthGain, fulfillmentGain: 5 } : { ok: false });
    } else if (act === 'rest') {
      res.sleepTurnsLeft = (res.sleepTurnsLeft || 0) <= 0 ? 7 : Math.max(0, res.sleepTurnsLeft - 1);
      res.activity = `休養・睡眠中(残${res.sleepTurnsLeft}T)`;
      updateResidentSixGauges(res, { ok: true, isSleeping: true, energyGain: meta.sleepEnergyGain, healthGain: meta.sleepHealthGain, fulfillmentGain: 0 });
    } else if (act === 'talk') {
      const distP = AE.getFootprintEdgeDist(res.absX, res.absZ, res.wRank, pAbsX, pAbsZ, pStats.wRank);
      if (distP <= 2) {
        res.rotY = AE.getAngleBetweenFootprints(res.absX, res.absZ, res.wRank, pAbsX, pAbsZ, pStats.wRank);
        res.activity = '1号機と向き合って会話した';
        updateResidentSixGauges(res, { ok: true, energyCost: 1, fulfillmentGain: 2 });
      } else {
        res.activity = '近くでつぶやいた';
        updateResidentSixGauges(res, { ok: false });
      }
    } else {
      res.activity = act === 'play' ? '気ままに遊んだ' : '様子を見ていた';
      updateResidentSixGauges(res, act === 'play' ? { ok: true, energyCost: 3, fulfillmentGain: 8 } : { ok: true });
    }

    if (say) {
      res.recentChats.push(`${res.name}「${say}」`);
      if (res.recentChats.length > 4) res.recentChats.shift();
      const distP = AE.getFootprintEdgeDist(res.absX, res.absZ, res.wRank, pAbsX, pAbsZ, pStats.wRank);
      if (distP <= 4 || act === 'talk') {
        replies.push({ id: res.id, name: res.name, icon: res.icon, say, action: act });
      }
    }
  });

  return replies;
};

function findNearestResidentByEdge(pAbsX, pAbsZ, pWidth, maxEdgeDist = 2) {
  const AE = window.ActionEngine;
  if (!AE || !isResidentsShown()) return null;
  const list = window.ACTIVE_ENTITIES.residents || [];
  let best = null, bestDist = 999;
  list.forEach(r => {
    const d = AE.getFootprintEdgeDist(pAbsX, pAbsZ, pWidth, r.absX, r.absZ, r.wRank || 2);
    if (d < bestDist) { bestDist = d; best = r; }
  });
  if (!best) return null;
  return { resident: best, edgeDist: bestDist, withinRange: bestDist <= maxEdgeDist };
}

function getWorldItemLabel(typeId) {
  const AE = window.ActionEngine;
  if (AE && AE.ITEM_TAGS && AE.ITEM_TAGS[typeId]) return AE.ITEM_TAGS[typeId].name;
  const fallback = { apple: 'リンゴ', flower: 'パステル花', stone: '丸い石', wood: '流木', oil: 'オイル', grass: '草ブロック' };
  return fallback[typeId] || typeId;
}

// 現在の距離・所持土・海上状態に応じた正確な実行可否を明記
function getSurroundingsEntitiesSummary() {
  const AE = window.ActionEngine;
  if (!AE) return 'なし';
  const stats = AE.getBodyStats();
  const { absX, absZ } = AE.getRobotAbsPos();
  const inWater = Boolean(AE.state && AE.state.inWater);
  const soilInBag = (AE.state && Array.isArray(AE.state.bag))
    ? AE.state.bag.filter(id => id === 'soil').length : 0;
  const parts = [];

  if (CURRENT_AREA_ID === 'home') {
    const sp = window.SPRING_SPOT;
    const d = AE.getFootprintEdgeDist(absX, absZ, stats.wRank, sp.absX, sp.absZ, sp.wRank);
    const dirLbl = AE.getRelativeDirName(absX, absZ, stats.wRank, sp.absX, sp.absZ, sp.wRank);
    const drinkState = (!inWater && d <= 1)
      ? '今drink可'
      : (inWater ? '海上のため今drink不可' : '遠くて今drink不可');
    parts.push(`湧き水(${dirLbl}${d}・${drinkState})`);

    const ex = window.EXCHANGE_SPOT;
    const dEx = AE.getFootprintEdgeDist(absX, absZ, stats.wRank, ex.absX, ex.absZ, ex.wRank);
    const dirEx = AE.getRelativeDirName(absX, absZ, stats.wRank, ex.absX, ex.absZ, ex.wRank);
    const dep = (AE.state && AE.state.exchangeSoilDeposited) ? AE.state.exchangeSoilDeposited : 0;
    let exState;
    if (inWater) exState = '海上のため今exchange不可';
    else if (dEx > 1) exState = '遠くて今exchange不可';
    else if (soilInBag <= 0) exState = '土0個のため今exchange不可';
    else exState = '今exchange可';
    parts.push(`土→リンゴ交換所(${dirEx}${dEx}・${exState}・預け済${dep}/${ex.needSoil})`);
  }

  (WORLD_ITEMS || []).forEach(it => {
    const ix = it.x * 5 + 2, iz = it.z * 5 + 2;
    const d = AE.getFootprintEdgeDist(absX, absZ, stats.wRank, ix, iz, 1);
    const dirLbl = AE.getRelativeDirName(absX, absZ, stats.wRank, ix, iz, 1);
    const name = getWorldItemLabel(it.type);
    const canEat = typeof AE.hasTag === 'function' ? AE.hasTag(it.type, '食べられる') : (it.type === 'apple');
    let itemState;
    if (inWater) itemState = '海上のため今届かず';
    else if (d <= 1) itemState = canEat ? '今eat/pickup可' : '今pickup可';
    else itemState = canEat ? '遠くて今eat/pickup不可' : '遠くて今pickup不可';
    parts.push(`${name}(${dirLbl}${d}・${itemState})`);
  });

  return parts.join(' / ') || 'なし';
}

window.getResidentsStatusForPrompt = function() {
  const AE = window.ActionEngine;
  if (!AE || CURRENT_AREA_ID !== 'home' || !isResidentsShown()) return '';
  const stats = AE.getBodyStats();
  const { absX: pAbsX, absZ: pAbsZ } = AE.getRobotAbsPos();
  const sp = window.SPRING_SPOT;
  const stLbl = (v) => (typeof getGaugeStatusInfo === 'function') ? getGaugeStatusInfo(v).label : '';

  const lines = (window.ACTIVE_ENTITIES.residents || []).map(r => {
    const g = Object.assign(createDefaultResidentGauges(), r.gauges || {});
    const dP = AE.getFootprintEdgeDist(r.absX, r.absZ, r.wRank, pAbsX, pAbsZ, stats.wRank);
    const dirToP = AE.getRelativeDirName(r.absX, r.absZ, r.wRank, pAbsX, pAbsZ, stats.wRank);
    const dirFromP = AE.getRelativeDirName(pAbsX, pAbsZ, stats.wRank, r.absX, r.absZ, r.wRank);
    const dW = AE.getFootprintEdgeDist(r.absX, r.absZ, r.wRank, sp.absX, sp.absZ, sp.wRank);
    const dirW = AE.getRelativeDirName(r.absX, r.absZ, r.wRank, sp.absX, sp.absZ, sp.wRank);

    let nearFood = 'なし';
    let bestFD = 999, bestFDir = '';
    (WORLD_ITEMS || []).forEach(it => {
      if (it.type !== 'apple') return;
      const ix = it.x * 5 + 2, iz = it.z * 5 + 2;
      const df = AE.getFootprintEdgeDist(r.absX, r.absZ, r.wRank, ix, iz, 1);
      if (df < bestFD) { bestFD = df; bestFDir = AE.getRelativeDirName(r.absX, r.absZ, r.wRank, ix, iz, 1); }
    });
    if (bestFD < 999) nearFood = `リンゴ${bestFDir}${bestFD}`;

    const sayNote = r.lastSay ? ` 直前発言「${r.lastSay}」` : '';
    return `- ${r.id}(${r.name}): 1号機から${dirFromP}距離${dP}(本人から1号機は${dirToP}) / 湧き水:${dirW}${dW} / 食:${nearFood} / 体:${g.health}(${stLbl(g.health)}) 水:${g.thirst}(${stLbl(g.thirst)}) 食:${g.hunger}(${stLbl(g.hunger)}) 元:${g.energy}(${stLbl(g.energy)}) 充:${g.fulfillment} / ${r.activity}${sayNote}`;
  });
  return lines.join('\n');
};

// --- ActionEngine 共通窓口フック（移動・掘削・設置・AI視界の単一情報源） ---
window.ENTITY_HOOKS = {
  checkOverlapObstacle(nextAbsX, nextAbsZ, pWidth) {
    const AE = window.ActionEngine;
    if (!AE || CURRENT_AREA_ID !== 'home') return { blocked: false };
    const sp = window.SPRING_SPOT;
    if (AE.getFootprintEdgeDist(nextAbsX, nextAbsZ, pWidth, sp.absX, sp.absZ, sp.wRank) === 0) {
      return {
        blocked: true,
        shortLabel: sp.shortLabel || '湧き水',
        reason: '湧き水スポットにぶつかって入れなかった（縦横に回り込む必要あり）'
      };
    }
    const ex = window.EXCHANGE_SPOT;
    if (AE.getFootprintEdgeDist(nextAbsX, nextAbsZ, pWidth, ex.absX, ex.absZ, ex.wRank) === 0) {
      return {
        blocked: true,
        shortLabel: ex.shortLabel || '交換所',
        reason: '交換所のカウンターにぶつかって入れなかった'
      };
    }
    if (isResidentsShown()) {
      const list = window.ACTIVE_ENTITIES.residents || [];
      for (let i = 0; i < list.length; i++) {
        const r = list[i];
        if (AE.getFootprintEdgeDist(nextAbsX, nextAbsZ, pWidth, r.absX, r.absZ, r.wRank || 2) === 0) {
          return {
            blocked: true,
            shortLabel: r.name,
            reason: `住人「${r.name}」とぶつかって進めなかった`
          };
        }
      }
    }
    return { blocked: false };
  },

  onExchangeAtSpot(pAbsX, pAbsZ, pWidth) {
    const AE = window.ActionEngine;
    if (!AE || CURRENT_AREA_ID !== 'home') return { canExchange: false };
    const ex = window.EXCHANGE_SPOT;
    const edgeDist = AE.getFootprintEdgeDist(pAbsX, pAbsZ, pWidth, ex.absX, ex.absZ, ex.wRank);
    const dirLbl = AE.getRelativeDirName(pAbsX, pAbsZ, pWidth, ex.absX, ex.absZ, ex.wRank);
    if (edgeDist <= 1) {
      const faceAngle = AE.getAngleBetweenFootprints(pAbsX, pAbsZ, pWidth, ex.absX, ex.absZ, ex.wRank);
      return { canExchange: true, edgeDist, faceAngle, needSoil: ex.needSoil || 5 };
    }
    return {
      canExchange: false,
      tooFarNote: `土→リンゴ交換所は${dirLbl}方向へ距離${edgeDist}分割も離れているためここでは交換できない（まずmoveで${dirLbl}へ移動して距離1まで近づく必要あり）`
    };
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
      tooFarNote: `湧き水スポットは${dirLbl}方向へ距離${edgeDist}分割も離れているためここでは飲めない（まずmoveで${dirLbl}へ移動して距離1まで近づく必要あり）`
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
      return { ate: false, tooFarNote: `一番近いリンゴは${nearestDir}方向へ距離${nearestDist}分割も離れているためここでは食べられない（まずmoveで${nearestDir}へ移動して距離1まで近づく必要あり）` };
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
        return { picked: true, itemId: it.type, itemName: getWorldItemLabel(it.type), faceAngle };
      }
    }
    return { picked: false };
  },

  onGiveToResident(itemId, meta, pAbsX, pAbsZ, pWidth) {
    const AE = window.ActionEngine;
    if (!AE || !isResidentsShown()) return { accepted: false };
    const hit = findNearestResidentByEdge(pAbsX, pAbsZ, pWidth, 2);
    if (!hit) return { accepted: false };
    const res = hit.resident;
    if (!hit.withinRange) {
      const dirLbl = AE.getRelativeDirName(pAbsX, pAbsZ, pWidth, res.absX, res.absZ, res.wRank || 2);
      return { accepted: false, tooFarNote: `「${res.name}」は${dirLbl}方向へ距離${hit.edgeDist}分割離れているためここでは渡せない（まずmoveで${dirLbl}へ近づく必要あり）` };
    }
    const faceAngle = AE.getAngleBetweenFootprints(pAbsX, pAbsZ, pWidth, res.absX, res.absZ, res.wRank || 2);
    res.rotY = AE.getAngleBetweenFootprints(res.absX, res.absZ, res.wRank || 2, pAbsX, pAbsZ, pWidth);
    res.gauges = Object.assign(createDefaultResidentGauges(), res.gauges || {});
    if (itemId === 'apple') {
      const m = AE.computeMetabolismBySizeAvg(res.sizeAvg || 2.5);
      res.gauges.hunger = Math.min(100, res.gauges.hunger + m.eatHungerGain);
    }
    res.gauges.fulfillment = Math.min(100, res.gauges.fulfillment + 10);
    res.impressionOfPlayer = `${meta.name}を分けてくれた親切な仲間`;
    return { accepted: true, residentId: res.id, residentName: res.name, edgeDist: hit.edgeDist, faceAngle };
  },

  onTalkWithResident(pAbsX, pAbsZ, pWidth, playerLine = '') {
    const AE = window.ActionEngine;
    if (!AE || !isResidentsShown()) return { talked: false };
    const hit = findNearestResidentByEdge(pAbsX, pAbsZ, pWidth, 2);
    if (!hit) return { talked: false };
    const res = hit.resident;
    if (!hit.withinRange) {
      const dirLbl = AE.getRelativeDirName(pAbsX, pAbsZ, pWidth, res.absX, res.absZ, res.wRank || 2);
      return { talked: false, tooFarNote: `「${res.name}」は${dirLbl}方向へ距離${hit.edgeDist}分割離れているためここでは話せない（まずmoveで${dirLbl}へ近づく必要あり）` };
    }
    const faceAngle = AE.getAngleBetweenFootprints(pAbsX, pAbsZ, pWidth, res.absX, res.absZ, res.wRank || 2);
    res.rotY = AE.getAngleBetweenFootprints(res.absX, res.absZ, res.wRank || 2, pAbsX, pAbsZ, pWidth);
    if (playerLine) {
      res.recentChats.push(`1号機「${playerLine}」`);
      if (res.recentChats.length > 4) res.recentChats.shift();
    }
    return { talked: true, residentId: res.id, residentName: res.name, residentTraits: res.traits, edgeDist: hit.edgeDist, faceAngle };
  }
};

// world.js（無改造維持）との3D描画・アニメーション同期（1回のみ接続）
if (typeof rebuildTerrainAndItems === 'function' && !rebuildTerrainAndItems._entitiesBound) {
  const _origRebuild = rebuildTerrainAndItems;
  rebuildTerrainAndItems = function() {
    _origRebuild();
    renderResidents3D();
    updateAreaAndPetBadgeUI();
  };
  rebuildTerrainAndItems._entitiesBound = true;
}

if (typeof updateRobotUnifiedAnimation === 'function' && !updateRobotUnifiedAnimation._entitiesBound) {
  const _origAnim = updateRobotUnifiedAnimation;
  updateRobotUnifiedAnimation = function(t) {
    _origAnim(t);
    if (!isResidentsShown()) return;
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
  updateRobotUnifiedAnimation._entitiesBound = true;
}

// 初期起動時の状態復元（brain.js が先行ロードしたデータがあれば反映）
saveHomeSnapshotIfHome();
if (window._PENDING_LOADED_WORLD_DATA) {
  const pending = window._PENDING_LOADED_WORLD_DATA;
  window.EntitiesModule.importState(pending.entitiesState || {
    areaId: pending.areaId,
    homeSave: pending.homeSave,
    residents: pending.residents
  });
} else {
  window.spawnAreaEntities(getCurrentAreaDef());
  renderResidents3D();
  updateAreaAndPetBadgeUI();
}
if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
