// ============================================================================
// 【新土台 4/6：action_engine.js】
// ・VoxelWorld（3Dボクセル単一配列）のみを参照する共通物理エンジン
// ・初期正面1×1×1看板（BLOCK.SIGN）：read（または隣接look）で確認すると消滅し①〜⑤を解放
// ・施設の位置情報漏れを完全遮断（未発見の交換所・保管庫の距離／方角は一切出力しない）
// ・ゾーン機能ON/OFF（isZoneFeatureEnabled）と完全連動（デフォルトOFF）
// ・満タン時の睡眠禁止（HP>=90 かつ Stamina>=90 では rest 不可）
// ・交換所3種（土5→水 / 土5→おにぎり / 宝石1→湧き水）・保管庫（store/take）・設置湧き水＆崩壊
// ============================================================================
(function initActionEngine() {
  const AE = window.ActionEngine = window.ActionEngine || {};

  const CONST = AE.CONST = {
    STORAGE_KEY: 'ais_island_action_state_v5',
    HEIGHT_RANK: { tiny: 1, small: 2, medium: 3, large: 4, giant: 5 },
    WIDTH_RANK:  { slim1: 1, slim2: 2, normal3: 3, fat4: 4, fat5: 5 },
    STAIR_MAX_BY_H: [0, 0, 1, 1, 2, 2],
    CRAWL_H_BY_H:   [0, 1, 1, 2, 2, 3],
    MAX_DIVE_TURNS: 3,
    DEFAULT_SLEEP_TURNS: 8,
    DRINK_FULL_THRESHOLD: 100,
    REST_FULL_THRESHOLD: 90,
    WATER_BOTTLE_RECOVERY: 50,
    ONIGIRI_RECOVERY: 50,
    SPRING_RECOVERY: 100
  };

  const ITEM_TAGS = AE.ITEM_TAGS = {
    soil:         { id: 'soil',         name: '土の塊',           en: 'soil',         tags: ['持てる', '置ける', '積める', '投げられる', '交換できる', '保管できる', '自然'] },
    water_bottle: { id: 'water_bottle', name: 'ペットボトルの水', en: 'water_bottle', tags: ['持てる', '置ける', '投げられる', '飲める'] },
    onigiri:      { id: 'onigiri',      name: 'おにぎり',         en: 'onigiri',      tags: ['持てる', '置ける', '投げられる', '食べられる'] },
    gem:          { id: 'gem',          name: '宝石',             en: 'gem',          tags: ['持てる', '置ける', '投げられる', '交換できる', '保管できる', '貴重'] },
    spring_item:  { id: 'spring_item',  name: '湧き水(設置用)',   en: 'spring_item',  tags: ['持てる', '置ける', '設置できる'] },
    flower:       { id: 'flower',       name: 'パステル花',       en: 'flower',       tags: ['持てる', '置ける', '投げられる', 'きれい'] },
    stone:        { id: 'stone',        name: '丸い石',           en: 'stone',        tags: ['持てる', '置ける', '投げられる', '硬い'] },
    wood:         { id: 'wood',         name: '流木',             en: 'wood',         tags: ['持てる', '置ける', '投げられる', '浮かぶ'] },
    oil:          { id: 'oil',          name: 'オイル',           en: 'oil',          tags: ['持てる', '置ける', '投げられる', 'すべる'] },
    grass:        { id: 'grass',        name: '草ブロック',       en: 'grass',        tags: ['持てる', '置ける', '投げられる', '自然'] }
  };

  const DIR_JA_TO_EN = {
    '北': 'N', '南': 'S', '東': 'E', '西': 'W',
    '北西': 'NW', '北東': 'NE', '南西': 'SW', '南東': 'SE',
    '同位置': 'HERE', '正面': 'FRONT'
  };

  function dirJaToEn(name) {
    const clean = String(name || '').replace('(斜め)', '').trim();
    return DIR_JA_TO_EN[clean] || clean || 'FRONT';
  }

  function buildingJaToEn(name) {
    if (name === '交換所') return 'EXCHANGE';
    if (name === '保管庫') return 'STORAGE';
    return 'BUILDING';
  }

  function hasTag(itemId, tag) {
    const meta = ITEM_TAGS[itemId];
    return Boolean(meta && Array.isArray(meta.tags) && meta.tags.includes(tag));
  }

  function createDefaultActionState() {
    return {
      bag: [],
      storage: { soil: 0, gem: 0 },
      notebookLocations: {},
      signRead: false,
      inWater: false,
      inSpring: false,
      onBuilding: false,
      diveDepth: 0,
      diveTurns: 0,
      sleepTurnsLeft: 0,
      exchangeSoilDeposited: 0
    };
  }

  AE.state = createDefaultActionState();

  function exportState() {
    return JSON.parse(JSON.stringify(AE.state));
  }

  function importState(saved) {
    const base = createDefaultActionState();
    if (saved && typeof saved === 'object') {
      AE.state = Object.assign(base, JSON.parse(JSON.stringify(saved)));
      delete AE.state.aiNotebookMemos;
      if (!Array.isArray(AE.state.bag)) AE.state.bag = [];
      if (!AE.state.storage || typeof AE.state.storage !== 'object') AE.state.storage = { soil: 0, gem: 0 };
      AE.state.storage.soil = Math.max(0, Math.floor(Number(AE.state.storage.soil) || 0));
      AE.state.storage.gem  = Math.max(0, Math.floor(Number(AE.state.storage.gem) || 0));
      if (!AE.state.notebookLocations || typeof AE.state.notebookLocations !== 'object') AE.state.notebookLocations = {};
      if (!Number.isFinite(AE.state.exchangeSoilDeposited)) AE.state.exchangeSoilDeposited = 0;
      AE.state.signRead = Boolean(AE.state.signRead);
      AE.state.inWater = Boolean(AE.state.inWater);
      AE.state.inSpring = false;
      AE.state.onBuilding = Boolean(AE.state.onBuilding);
    } else {
      AE.state = base;
    }
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
  }

  function saveState() {
    try {
      const json = JSON.stringify(AE.state);
      if (typeof safeStorage !== 'undefined') safeStorage.setItem(CONST.STORAGE_KEY, json);
      else if (typeof localStorage !== 'undefined') localStorage.setItem(CONST.STORAGE_KEY, json);
    } catch (e) {}
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
  }

  function loadState() {
    try {
      if (window._PENDING_LOADED_WORLD_DATA && window._PENDING_LOADED_WORLD_DATA.actionState) {
        importState(window._PENDING_LOADED_WORLD_DATA.actionState);
        saveState();
        return;
      }
      const raw = (typeof safeStorage !== 'undefined')
        ? safeStorage.getItem(CONST.STORAGE_KEY)
        : (typeof localStorage !== 'undefined' ? localStorage.getItem(CONST.STORAGE_KEY) : null);
      if (raw) importState(JSON.parse(raw));
      else AE.state = createDefaultActionState();
    } catch (e) {
      AE.state = createDefaultActionState();
    }
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
  }

  function resetState() {
    AE.state = createDefaultActionState();
    saveState();
  }

  // --- 体格・代謝・落下ダメージ計算 ---
  function computeMetabolismBySizeAvg(sizeAvg) {
    const s = Math.max(1, Math.min(5, Number(sizeAvg) || 2));
    return {
      baseThirstDrain: Math.round(1 + s),
      baseHungerDrain: Math.round(1 + s),
      baseEnergyDrain: Math.max(1, Math.round(s * 0.6)),
      starveHealthDrain: Math.round(3 + s),
      sleepHealthGain: s <= 2 ? 3 : 2,
      sleepEnergyGain: Math.round(12 - s * 0.8),
      sleepThirstDrain: Math.max(1, Math.round(s * 0.5)),
      sleepHungerDrain: Math.max(1, Math.round(s * 0.5)),
      eatHungerGain: CONST.ONIGIRI_RECOVERY,
      eatHealthGain: 0,
      drinkThirstGain: CONST.WATER_BOTTLE_RECOVERY,
      drinkHealthGain: 0
    };
  }

  function getBodyStats() {
    const r = (typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT : {};
    const hRank = CONST.HEIGHT_RANK[r.sizeLevel || 'tiny'] || 1;
    const wRank = CONST.WIDTH_RANK[r.bodyType || 'slim1'] || 1;
    const isCrawl = (r.posture === 'crawl');
    const sizeAvg = (hRank + wRank) * 0.5;
    const meta = computeMetabolismBySizeAvg(sizeAvg);

    return Object.assign({
      hRank,
      wRank,
      sizeAvg,
      stairMax: CONST.STAIR_MAX_BY_H[hRank] || 0,
      climbMax: hRank,
      jumpClimbMax: hRank + 1,
      standH: hRank,
      crawlH: CONST.CRAWL_H_BY_H[hRank] || 1,
      bodyHeight: isCrawl ? (CONST.CRAWL_H_BY_H[hRank] || 1) : hRank,
      digReach: hRank,
      digQuota: wRank * hRank,
      moveStep: 6 - wRank,
      safeDropH: hRank,
      maxStackHeight: hRank * 2,
      carryCap: Math.max(2, hRank * wRank + 2),
      throwMaxDist: hRank + 1
    }, meta);
  }

  function computeArcHorizontalDist(dropSubY, stats) {
    const drop = Math.max(0, Math.round(dropSubY));
    if (drop < 3) return 1;
    const s01 = Math.max(0, Math.min(1, ((stats.sizeAvg || 1) - 1) / 4));
    const baseAt5 = 3.0 + s01 * 0.4;
    const exp = 0.52 + s01 * 0.30;
    return Math.max(2, Math.round(baseAt5 * Math.pow(drop / 5, exp)));
  }

  function computeFallDamage(dropSubY, stats) {
    const excess = Math.max(0, Math.round(dropSubY) - stats.safeDropH);
    if (excess <= 0) return 0;
    return excess * (10 + stats.wRank * 2);
  }

  function computeUnderDigFallDamage(dropSubY, stats) {
    const drop = Math.max(0, Math.round(dropSubY));
    if (drop < stats.hRank) return 0;
    return (drop - stats.hRank + 1) * (8 + stats.wRank * 2);
  }

  function computeOverheadDigDamage(overheadDugCount, stats) {
    const cnt = Math.max(0, Math.round(overheadDugCount));
    if (cnt <= 0) return 0;
    const perBlock = Math.max(0.8, 3.0 - (stats.sizeAvg - 1) * 0.5);
    return Math.max(1, Math.round(cnt * perBlock));
  }

  function computeWaterFallDamage(dropSubY, stats) {
    const drop = Math.max(0, Math.round(dropSubY));
    if (drop <= 0) return 0;
    const landDmg = computeFallDamage(drop, stats);
    if (landDmg > 0) return Math.max(3, Math.round(landDmg * 0.5));
    if (drop >= 2) return Math.max(1, Math.floor(stats.wRank * 0.5) + 1);
    return 0;
  }

  function isAdventureMax200() {
    const r = (typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT : {};
    const tAdv = Math.min(100, Math.max(0, Math.round(Number(r.traits?.adventure || 0))));
    const hAdv = Math.min(100, Math.max(0, Math.round(Number(r.hiddenParams?.adventure || 0))));
    return (tAdv === 100 && hAdv === 100 && (tAdv + hAdv) === 200);
  }

  // --- キャラ座標ヘルパー ---
  function getRobotPos() {
    const p = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : { x: 2, y: 0, z: 2 };
    const x = Number.isFinite(p.x) ? Math.round(p.x) : 2;
    const z = Number.isFinite(p.z) ? Math.round(p.z) : 2;
    const VW = window.VoxelWorld;
    const y = AE.state.inWater
      ? ((VW ? VW.CONST.SEA_SURFACE_Y : -2) - (AE.state.diveDepth || 0))
      : (Number.isFinite(p.y) ? Math.round(p.y) : 0);
    return { x, y, z, absX: x, absZ: z };
  }

  function getRobotAbsPos() {
    const p = getRobotPos();
    return { absX: p.x, absZ: p.z, x: p.x, y: p.y, z: p.z };
  }

  function getRobotBaseSubY() {
    return getRobotPos().y;
  }

  function applyPosToRobot(x, y, z, posture) {
    if (typeof ROBOT === 'undefined' || !ROBOT) return;
    ROBOT.pos = { x: Math.round(x), y: Math.round(y), z: Math.round(z) };
    ROBOT.posture = posture;
  }

  function getNearestLandShoreInfo(x, z, wRank = 1) {
    const VW = window.VoxelWorld;
    if (!VW || VW.isLandXZ(x, z)) return null;
    const cx = Math.max(VW.CONST.MIN_X, Math.min(VW.CONST.MAX_X, Math.round(x)));
    const cz = Math.max(VW.CONST.MIN_Z, Math.min(VW.CONST.MAX_Z, Math.round(z)));
    const dist = Math.max(1, VW.getEdgeDist(x, z, wRank, cx, cz, 1));
    const dirName = VW.getDirNameBetween(x, z, wRank, cx, cz, 1);
    return { x: cx, z: cz, dist, dirName, dirEn: dirJaToEn(dirName) };
  }

  function checkConditionFumble(action, target, lifeObj) {
    if (!lifeObj) return null;
    const heavyActions = ['dig', 'place', 'throw', 'push', 'swim', 'dive'];
    const isHeavy = heavyActions.includes(action) || (action === 'posture' && target === 'jump');
    if (!isHeavy) return null;

    const minVital = Math.min(lifeObj.health ?? 100, lifeObj.thirst ?? 100, lifeObj.hunger ?? 100, lifeObj.energy ?? 100);
    if (minVital >= 20) return null;

    const failRate = minVital <= 0 ? 0.32 : 0.15;
    if (Math.random() < failRate) {
      return {
        ja: `体調が${minVital <= 0 ? '限界' : '危険'}状態で力が入らず、ふらついて失敗した`,
        en: `FUMBLE(${action}):LOW_VITALS`
      };
    }
    return null;
  }

  // --- 到着済み施設マップ（自動記録・崩壊湧き水掃除） ---
  function pruneCollapsedSpringsFromNotebook() {
    const VW = window.VoxelWorld;
    if (!VW || !AE.state.notebookLocations) return;
    const aliveIds = new Set(VW.getVitalFacilities().map(f => f.id));
    let removed = false;
    Object.keys(AE.state.notebookLocations).forEach(k => {
      if (k.startsWith('spring_') && !aliveIds.has(k)) {
        delete AE.state.notebookLocations[k];
        removed = true;
      }
    });
    if (removed) saveState();
  }

  function checkAndRecordVitalLocations(x, z, wRank, y = null) {
    const VW = window.VoxelWorld;
    if (!VW) return [];
    if (!AE.state.notebookLocations || typeof AE.state.notebookLocations !== 'object') {
      AE.state.notebookLocations = {};
    }
    pruneCollapsedSpringsFromNotebook();
    const newlyDiscovered = [];
    const dayNow = (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? GAME_DAY : 1;
    const curY = Number.isFinite(y) ? y : getRobotBaseSubY();

    VW.getVitalFacilities().forEach(f => {
      const dist = VW.getEdgeDist(x, z, wRank, f.x, f.z, f.wRank);
      const yOk = !f.isPlacedSpring || Math.abs(curY - f.floorY) <= 2;
      if (dist <= 1 && yOk && !AE.state.notebookLocations[f.id]) {
        AE.state.notebookLocations[f.id] = {
          id: f.id,
          icon: f.icon,
          name: f.name,
          x: f.x,
          y: f.floorY,
          z: f.z,
          absX: f.x,
          absZ: f.z,
          wRank: f.wRank,
          discoveredDay: dayNow
        };
        newlyDiscovered.push(f);
      }
    });

    if (newlyDiscovered.length > 0) saveState();
    return newlyDiscovered;
  }

  function addAiNotebookMemo() { return false; }

  function getNotebookSummaryData() {
    pruneCollapsedSpringsFromNotebook();
    const locs = [];
    const mapObj = AE.state.notebookLocations || {};
    Object.keys(mapObj).forEach(k => { if (mapObj[k]) locs.push(mapObj[k]); });
    return { locations: locs, memos: [] };
  }

  // --- カメラ視界検知（体格差の広角視野連動・壁裏は見えない） ---
  function getVisionHalfFovRad(wRank, isRunning = false) {
    if (isRunning) return 0.39;
    return 0.96 + (Math.max(1, Math.min(5, wRank || 1)) - 1) * 0.055;
  }

  function classifyInCameraFov(selfX, selfZ, selfW, targetX, targetZ, targetW, rotY, isRunning = false) {
    const VW = window.VoxelWorld;
    const rA = VW.getFootprintRect(selfX, selfZ, selfW);
    const rB = VW.getFootprintRect(targetX, targetZ, targetW);
    const vx = rB.centerWX - rA.centerWX;
    const vz = rB.centerWZ - rA.centerWZ;
    if (Math.hypot(vx, vz) < 0.05) return { visible: true, sector: '足元', sectorEn: 'FEET', relAngle: 0 };

    const fwdX = Math.sin(rotY);
    const fwdZ = Math.cos(rotY);
    const rightX = -fwdZ;
    const rightZ = fwdX;

    const fwdDot = vx * fwdX + vz * fwdZ;
    const rightDot = vx * rightX + vz * rightZ;
    const relAngle = Math.atan2(rightDot, fwdDot);

    const maxHalfFov = getVisionHalfFovRad(selfW, isRunning);
    if (Math.abs(relAngle) > maxHalfFov) return { visible: false, sector: '', sectorEn: '', relAngle };

    let sector = '正面', sectorEn = 'CENTER';
    if (relAngle < -0.35) { sector = '左'; sectorEn = 'LEFT'; }
    else if (relAngle > 0.35) { sector = '右'; sectorEn = 'RIGHT'; }
    return { visible: true, sector, sectorEn, relAngle };
  }

  function findReachablePlacedSpring(pos, stats) {
    const VW = window.VoxelWorld;
    if (!VW) return null;
    const springs = VW.getPlacedSprings();
    let best = null;
    let bestScore = 9999;
    springs.forEach(sp => {
      const dist = VW.getEdgeDist(pos.x, pos.z, stats.wRank, sp.x, sp.z, 1);
      const dy = Math.abs(pos.y - sp.y);
      if (dist <= 1 && dy <= Math.max(1, stats.hRank)) {
        const sc = dist * 10 + dy;
        if (sc < bestScore) { bestScore = sc; best = sp; }
      }
    });
    return best;
  }

  function findReachableSign(pos, stats) {
    const VW = window.VoxelWorld;
    if (!VW || typeof VW.getSignPos !== 'function' || AE.state.inWater) return null;
    const sp = VW.getSignPos();
    if (!sp) return null;
    const dist = VW.getEdgeDist(pos.x, pos.z, stats.wRank, sp.x, sp.z, 1);
    const dy = Math.abs(pos.y - sp.y);
    if (dist <= 1 && dy <= Math.max(1, stats.hRank)) return sp;
    return null;
  }

  // 看板確認＆消滅共通処理
  function readAndVanishSign(signPos, pos, stats) {
    const VW = window.VoxelWorld;
    const B = VW.CONST.BLOCK;
    if (typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = VW.getAngleBetween(pos.x, pos.z, stats.wRank, signPos.x, signPos.z, 1);
    }
    VW.set(signPos.x, signPos.y, signPos.z, B.AIR);
    AE.state.signRead = true;
    saveState();
    return {
      ok: true,
      energyCost: 0,
      fulfillmentGain: 2,
      motionHint: 'look',
      actionLabel: '🪧 看板を確認した（看板は消滅した）',
      physicalResult: '看板を確認し消滅した（①自由にしてよい ②交換所がある ③保管庫がある ④この島に宝石あり ⑤この島に危険あり）',
      physicalResultEn: 'READ_SIGN_OK(SIGN_VANISHED):1.FREE_TO_ACT 2.EXCHANGE_EXISTS 3.STORAGE_EXISTS 4.GEMS_ON_ISLAND 5.DANGERS_ON_ISLAND'
    };
  }

  function getCameraVisionAndNotebookSummary(opts = {}) {
    const VW = window.VoxelWorld;
    if (!VW) {
      return {
        visibleVitalsText: 'なし', visibleGeneralText: 'なし', notebookMapText: '未記録',
        visibleVitalsEn: 'NONE', visibleGeneralEn: 'NONE', notebookMapEn: 'NONE'
      };
    }

    const stats = getBodyStats();
    const pos = getRobotPos();
    const rotY = (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI;
    const isRunning = Boolean(opts.isRunning);
    const eyeY = pos.y + Math.max(0.9, stats.bodyHeight * 0.78);
    const lf = opts.lifeObj || (typeof life !== 'undefined' ? life : null);
    const hydrationNow = lf && Number.isFinite(lf.thirst) ? Math.round(lf.thirst) : 100;

    const soilInBag = AE.state.bag.filter(id => id === 'soil').length;
    const gemInBag = AE.state.bag.filter(id => id === 'gem').length;
    const isBagFull = AE.state.bag.length >= stats.carryCap;

    checkAndRecordVitalLocations(pos.x, pos.z, stats.wRank, pos.y);

    const visibleVitals = [], visibleVitalsEn = [];
    const notebookVitals = [], notebookVitalsEn = [];

    VW.getVitalFacilities().forEach(f => {
      const dist = VW.getEdgeDist(pos.x, pos.z, stats.wRank, f.x, f.z, f.wRank);
      const dirName = VW.getDirNameBetween(pos.x, pos.z, stats.wRank, f.x, f.z, f.wRank);
      const dirEn = dirJaToEn(dirName);
      const isRecorded = Boolean(AE.state.notebookLocations && AE.state.notebookLocations[f.id]);

      let statusNote = '', statusEn = '', enName = 'FACILITY';
      if (f.id === 'exchange') {
        enName = 'EXCHANGE';
        const dep = AE.state.exchangeSoilDeposited || 0;
        const need = f.needSoil || 5;
        const hasOffer = (soilInBag > 0 || gemInBag > 0 || dep >= need);
        if (dist <= 1 && !AE.state.inWater) {
          statusNote = hasOffer ? `今exchange可・預け土${dep}/${need}` : `預け土${dep}/${need}・資材なし`;
          statusEn = hasOffer ? `CAN_EXCHANGE,depSoil:${dep}/${need}` : `NEED_SOIL_OR_GEM,depSoil:${dep}/${need}`;
        } else {
          statusNote = `預け土${dep}/${need}`;
          statusEn = `depSoil:${dep}/${need}`;
        }
      } else if (f.id === 'storage') {
        enName = 'STORAGE';
        const stSoil = AE.state.storage?.soil || 0;
        const stGem = AE.state.storage?.gem || 0;
        const canSt = (soilInBag > 0 || gemInBag > 0);
        const canTk = (!isBagFull && (stSoil > 0 || stGem > 0));
        if (dist <= 1 && !AE.state.inWater) {
          const flags = [];
          if (canSt) flags.push('CAN_STORE');
          if (canTk) flags.push('CAN_TAKE');
          statusNote = `保管(土${stSoil}/宝石${stGem})`;
          statusEn = `${flags.length ? flags.join(',') + ',' : ''}soil:${stSoil},gem:${stGem}`;
        } else {
          statusNote = `保管(土${stSoil}/宝石${stGem})`;
          statusEn = `soil:${stSoil},gem:${stGem}`;
        }
      } else if (f.isPlacedSpring) {
        enName = 'PLACED_SPRING';
        const dy = Math.abs(pos.y - f.floorY);
        if (!AE.state.inWater && dist <= 1 && dy <= Math.max(1, stats.hRank)) {
          const canDr = hydrationNow < CONST.DRINK_FULL_THRESHOLD;
          statusNote = canDr ? '設置湧き水・今drink可(+100)' : '設置湧き水(水分100満タン)';
          statusEn = `y:${f.floorY},${canDr ? 'CAN_DRINK' : 'HYDRATION_100_FULL'}`;
        } else {
          statusNote = `設置湧き水(高さ${f.floorY})`;
          statusEn = `y:${f.floorY}`;
        }
      }

      let inSight = false;
      let sectorLabel = '', sectorEn = '';
      if (dist <= 1 && Math.abs(pos.y - f.floorY) <= stats.hRank + 2) {
        inSight = true;
        sectorLabel = dist === 0 ? '足元' : '目の前';
        sectorEn = dist === 0 ? 'FEET' : 'NEAR';
      } else {
        const fov = classifyInCameraFov(pos.x, pos.z, stats.wRank, f.x, f.z, f.wRank, rotY, isRunning);
        if (fov.visible && VW.hasLineOfSight(pos.x, eyeY, pos.z, f.x, f.eyeTargetY, f.z, stats.wRank, f.wRank)) {
          inSight = true;
          sectorLabel = fov.sector;
          sectorEn = fov.sectorEn;
        }
      }

      if (inSight) {
        visibleVitals.push(`${sectorLabel}(${dirName}${dist}):${f.name}(${statusNote})`);
        visibleVitalsEn.push(`${sectorEn}(${dirEn} d:${dist}):${enName}(${statusEn})`);
      }
      if (isRecorded) {
        const coordText = f.isPlacedSpring ? `${f.x},${f.floorY},${f.z}` : `${f.x},${f.z}`;
        notebookVitals.push(`${f.icon}${f.name}(${dirName}${dist}・座標${coordText}・${statusNote})`);
        notebookVitalsEn.push(`${enName}(${dirEn} d:${dist},pos:${coordText},${statusEn})`);
      }
    });

    const visibleGeneralItems = [], visibleGeneralItemsEn = [];
    const seenGeneral = new Set();

    // 1×1×1看板がまだ存在していれば視界検知
    const signPos = (typeof VW.getSignPos === 'function') ? VW.getSignPos() : null;
    if (signPos) {
      const sDist = VW.getEdgeDist(pos.x, pos.z, stats.wRank, signPos.x, signPos.z, 1);
      const sDirName = VW.getDirNameBetween(pos.x, pos.z, stats.wRank, signPos.x, signPos.z, 1);
      const sDirEn = dirJaToEn(sDirName);
      let sInSight = false, sSecJa = '', sSecEn = '';
      if (sDist <= 1 && Math.abs(pos.y - signPos.y) <= stats.hRank + 1) {
        sInSight = true; sSecJa = '目の前'; sSecEn = 'NEAR';
      } else {
        const sfov = classifyInCameraFov(pos.x, pos.z, stats.wRank, signPos.x, signPos.z, 1, rotY, isRunning);
        if (sfov.visible && VW.hasLineOfSight(pos.x, eyeY, pos.z, signPos.x, signPos.y + 0.6, signPos.z, stats.wRank, 1)) {
          sInSight = true; sSecJa = sfov.sector; sSecEn = sfov.sectorEn;
        }
      }
      if (sInSight) {
        const canReadTagJa = (sDist <= 1 && !AE.state.inWater) ? '・今read可' : '';
        const canReadTagEn = (sDist <= 1 && !AE.state.inWater) ? ',CAN_READ' : '';
        visibleGeneralItems.push(`${sSecJa}(${sDirName}${sDist}):🪧看板${canReadTagJa}`);
        visibleGeneralItemsEn.push(`${sSecEn}(${sDirEn} d:${sDist}):SIGN(1x1x1${canReadTagEn})`);
      }
    }

    (VW.items || []).forEach(it => {
      if (!it || it.count <= 0) return;
      const dist = VW.getEdgeDist(pos.x, pos.z, stats.wRank, it.x, it.z, 1);
      if (dist > 18) return;
      let sector = '', sectorEn = '';
      if (dist <= 1 && Math.abs(pos.y - it.y) <= stats.hRank + 1) {
        sector = '目の前'; sectorEn = 'NEAR';
      } else {
        const fov = classifyInCameraFov(pos.x, pos.z, stats.wRank, it.x, it.z, 1, rotY, isRunning);
        if (!fov.visible) return;
        if (!VW.hasLineOfSight(pos.x, eyeY, pos.z, it.x, it.y + 0.8, it.z, stats.wRank, 1)) return;
        sector = fov.sector; sectorEn = fov.sectorEn;
      }
      const key = `${it.id}|${it.x},${it.y},${it.z}`;
      if (seenGeneral.has(key)) return;
      seenGeneral.add(key);
      const meta = ITEM_TAGS[it.id] || { name: it.id, en: it.id };
      const dirName = VW.getDirNameBetween(pos.x, pos.z, stats.wRank, it.x, it.z, 1);
      const dirEn = dirJaToEn(dirName);
      const countPart = it.count > 1 ? `*${it.count}` : '';
      const canReach = (dist <= 1 && Math.abs(pos.y - it.y) <= stats.hRank && !AE.state.inWater);
      let tagJa = '', tagEn = '';
      if (canReach) {
        if (it.id === 'onigiri') { tagJa = '・今eat/pickup可'; tagEn = ',CAN_EAT_OR_PICKUP'; }
        else if (it.id === 'water_bottle') {
          tagJa = hydrationNow < CONST.DRINK_FULL_THRESHOLD ? '・今drink/pickup可' : '・今pickup可';
          tagEn = hydrationNow < CONST.DRINK_FULL_THRESHOLD ? ',CAN_DRINK_OR_PICKUP' : ',CAN_PICKUP';
        } else {
          tagJa = !isBagFull ? '・今pickup可' : '・満杯';
          tagEn = !isBagFull ? ',CAN_PICKUP' : ',BAG_FULL';
        }
      }
      visibleGeneralItems.push(`${sector}(${dirName}${dist}):${meta.name}${countPart}${tagJa}`);
      visibleGeneralItemsEn.push(`${sectorEn}(${dirEn} d:${dist}):${meta.en}${countPart}${tagEn}`);
    });

    const scanR = 8;
    for (let x = Math.max(VW.CONST.MIN_X, pos.x - scanR); x <= Math.min(VW.CONST.MAX_X, pos.x + scanR); x++) {
      for (let z = Math.max(VW.CONST.MIN_Z, pos.z - scanR); z <= Math.min(VW.CONST.MAX_Z, pos.z + scanR); z++) {
        for (let y = Math.max(VW.CONST.MIN_Y, pos.y - 6); y <= Math.min(VW.CONST.MAX_Y, pos.y + 6); y++) {
          if (!VW.isGem(x, y, z) || !VW.isExposed(x, y, z)) continue;
          const dist = VW.getEdgeDist(pos.x, pos.z, stats.wRank, x, z, 1);
          const fov = classifyInCameraFov(pos.x, pos.z, stats.wRank, x, z, 1, rotY, isRunning);
          if (dist > 1 && !fov.visible) continue;
          if (dist > 1 && !VW.hasLineOfSight(pos.x, eyeY, pos.z, x, y + 0.5, z, stats.wRank, 1)) continue;
          const dirName = VW.getDirNameBetween(pos.x, pos.z, stats.wRank, x, z, 1);
          const dirEn = dirJaToEn(dirName);
          const sector = dist <= 1 ? '目の前' : fov.sector;
          const sectorEn = dist <= 1 ? 'NEAR' : fov.sectorEn;
          visibleGeneralItems.push(`${sector}(${dirName}${dist}):💎宝石ブロック(高さ${y}・dig可)`);
          visibleGeneralItemsEn.push(`${sectorEn}(${dirEn} d:${dist}):GEM_BLOCK(y:${y},CAN_DIG)`);
          if (visibleGeneralItems.length >= 6) break;
        }
        if (visibleGeneralItems.length >= 6) break;
      }
      if (visibleGeneralItems.length >= 6) break;
    }

    return {
      visibleVitalsText: visibleVitals.join(' / ') || 'なし',
      visibleGeneralText: visibleGeneralItems.slice(0, 6).join(' / ') || 'なし',
      notebookMapText: notebookVitals.join(' / ') || '未記録',
      visibleVitalsEn: visibleVitalsEn.join(' | ') || 'NONE',
      visibleGeneralEn: visibleGeneralItemsEn.slice(0, 6).join(' | ') || 'NONE',
      notebookMapEn: notebookVitalsEn.join(' | ') || 'NONE'
    };
  }

  // --- 移動・よじ登り・放物線落下 ---
  function measureWallHeightAbove(x, fromY, z) {
    const VW = window.VoxelWorld;
    let y = fromY;
    while (y <= VW.CONST.MAX_Y && VW.isSolid(x, y, z)) y++;
    return Math.max(0, y - fromY);
  }

  function checkMidAirBlockAt(tx, tz, probeY, stats) {
    const VW = window.VoxelWorld;
    const yCheck = Math.floor(probeY);
    const { minOff, maxOff } = VW.getFootprintBounds(stats.wRank);
    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = tx + ox, cz = tz + oz;
        if (!VW.isLandXZ(cx, cz)) continue;
        for (let h = 0; h < stats.bodyHeight; h++) {
          if (VW.isSolid(cx, yCheck + h, cz)) return true;
        }
      }
    }
    return false;
  }

  function evaluateStepTarget(nextX, nextZ, curY, curPosture, stats, extraClimb = 0) {
    const VW = window.VoxelWorld;

    if (VW.isWaterfallXZ(nextX, nextZ)) {
      if (isAdventureMax200()) {
        return { ok: true, waterfallGameOver: true, destY: -25, nextPosture: 'fall', diffSub: -20, stepKind: 'waterfall_fall', splash: false };
      }
      return { ok: false, reason: '外洋の滝の強い水流に押し戻された', reasonEn: 'WATERFALL_PUSHBACK' };
    }

    if (VW.isSeaXZ(nextX, nextZ)) {
      const seaY = VW.CONST.SEA_SURFACE_Y - (AE.state.diveDepth || 0);
      const diffSub = seaY - curY;
      const enteringSea = !AE.state.inWater;
      return {
        ok: true,
        enterWater: true,
        enterSpring: false,
        onBuilding: false,
        destY: seaY,
        nextPosture: (AE.state.diveDepth || 0) > 0 ? 'dive' : 'swim',
        diffSub,
        stepKind: enteringSea ? 'enter_water' : 'swim',
        splash: enteringSea && (diffSub < 0)
      };
    }

    const seaBuoyancy = (AE.state.inWater && (AE.state.diveDepth || 0) === 0) ? 1 : 0;
    const maxClimbUp = ((curPosture === 'crawl') ? 1 : stats.climbMax) + extraClimb + seaBuoyancy;
    const { minOff, maxOff } = VW.getFootprintBounds(stats.wRank);
    const footSamples = [];

    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = nextX + ox, cz = nextZ + oz;
        if (!VW.isLandXZ(cx, cz)) continue;

        if (VW.isSignBlock && VW.isSignBlock(cx, curY, cz)) {
          return { ok: false, reason: '目の前に看板があり進めない（readで確認すると消滅）', reasonEn: 'BLOCKED_BY_SIGN(USE_READ)' };
        }

        let openY = null;
        for (let up = 0; up <= maxClimbUp; up++) {
          const yTest = curY + up;
          if (!VW.isSolid(cx, yTest, cz)) {
            openY = yTest;
            break;
          }
        }
        if (openY === null) {
          if (VW.isBuilding(cx, curY, cz)) {
            const bName = VW.getBuildingNameAt(cx, cz);
            return { ok: false, reason: `目の前に${bName}があり進めない`, reasonEn: `BLOCKED_BY_${buildingJaToEn(bName)}` };
          }
          const wallDiff = measureWallHeightAbove(cx, curY, cz);
          return {
            ok: false,
            wallDiff,
            reason: curPosture === 'crawl'
              ? 'しゃがみ姿勢では登れない段差・壁'
              : (seaBuoyancy > 0
                ? `岸が+${wallDiff}段あり高すぎる（上陸上限${maxClimbUp}段）`
                : `高さが届かない壁（よじ登り上限${stats.climbMax}段）`),
            reasonEn: `WALL_TOO_HIGH(+${wallDiff},climbMax:${maxClimbUp})`
          };
        }

        if (openY > curY && VW.isBuilding(cx, openY - 1, cz)) {
          const bName = VW.getBuildingNameAt(cx, cz);
          return { ok: false, reason: `目の前に${bName}があり登れない`, reasonEn: `BLOCKED_BY_${buildingJaToEn(bName)}` };
        }
        if (openY > curY && VW.isSignBlock && VW.isSignBlock(cx, openY - 1, cz)) {
          return { ok: false, reason: '目の前に看板があり登れない（readで確認すると消滅）', reasonEn: 'BLOCKED_BY_SIGN(USE_READ)' };
        }

        const cellFloorY = (openY === curY) ? VW.findFloorBelowCell(cx, curY, cz) : openY;
        footSamples.push(cellFloorY);
      }
    }

    if (!footSamples.length) return { ok: false, reason: '足場がない', reasonEn: 'NO_FLOOR' };
    footSamples.sort((a, b) => a - b);
    const destY = footSamples[Math.floor((footSamples.length - 1) / 2)];
    const diffSub = destY - curY;

    if (diffSub > maxClimbUp) {
      return { ok: false, wallDiff: diffSub, reason: `段差が急で登れない（+${diffSub}段）`, reasonEn: `STEP_TOO_HIGH(+${diffSub})` };
    }

    const clearance = VW.getCeilingClearance(nextX, destY, nextZ, stats.wRank);
    let nextPosture = (curPosture === 'swim' || curPosture === 'dive' || curPosture === 'sit') ? 'stand' : curPosture;
    if (nextPosture === 'stand' && clearance < stats.standH) {
      if (clearance >= stats.crawlH) nextPosture = 'crawl';
      else return { ok: false, reason: `天井が低すぎて入れない（空き${clearance}段）`, reasonEn: `CEIL_TOO_LOW(${clearance})` };
    } else if (nextPosture === 'crawl' && clearance < stats.crawlH) {
      return { ok: false, reason: `天井が低すぎて入れない（空き${clearance}段）`, reasonEn: `CEIL_TOO_LOW(${clearance})` };
    }

    const onBuilding = VW.isOnBuildingRoof(nextX, destY, nextZ, stats.wRank);
    let stepKind = 'flat';
    if (AE.state.inWater) {
      stepKind = 'land_from_water';
    } else if (diffSub > 0) {
      stepKind = (diffSub <= stats.stairMax) ? 'stairs_up' : 'scramble_climb';
    } else if (diffSub < 0) {
      stepKind = ((-diffSub) <= stats.safeDropH) ? 'safe_drop' : 'high_drop';
    }

    return {
      ok: true,
      enterWater: false,
      enterSpring: false,
      onBuilding,
      destY,
      nextPosture,
      diffSub,
      stepKind,
      splash: false
    };
  }

  function resolveArcFallLanding(startX, startZ, startY, dx, dz, firstEv, curPosture, stats) {
    const VW = window.VoxelWorld;
    const firstDrop = Math.max(3, startY - firstEv.destY);
    const maxHoriz = computeArcHorizontalDist(firstDrop, stats);
    const rotY = Math.atan2(dx, dz);

    let best = {
      x: startX + dx,
      z: startZ + dz,
      destY: firstEv.destY,
      enterWater: Boolean(firstEv.enterWater),
      enterSpring: false,
      onBuilding: Boolean(firstEv.onBuilding),
      nextPosture: firstEv.nextPosture,
      diffSub: firstEv.destY - startY,
      horizSteps: 1,
      waterfallGameOver: Boolean(firstEv.waterfallGameOver)
    };

    if (best.waterfallGameOver || maxHoriz <= 1) {
      return finalizeArcResult(best, startY, stats, rotY);
    }

    for (let step = 2; step <= maxHoriz; step++) {
      const tx = startX + dx * step;
      const tz = startZ + dz * step;
      const tPrev = (step - 1) / maxHoriz;
      const tCur = step / maxHoriz;
      const prevArcY = startY - firstDrop * (tPrev * tPrev);
      const curArcY = startY - firstDrop * (tCur * tCur);

      if (VW.isWaterfallXZ(tx, tz)) {
        if (isAdventureMax200()) {
          best = {
            x: tx, z: tz, destY: -25,
            enterWater: true, enterSpring: false, onBuilding: false,
            nextPosture: 'fall', diffSub: -25 - startY,
            horizSteps: step, waterfallGameOver: true
          };
        }
        break;
      }

      if (VW.isSeaXZ(tx, tz)) {
        const seaY = VW.CONST.SEA_SURFACE_Y;
        best = {
          x: tx, z: tz, destY: seaY,
          enterWater: true, enterSpring: false, onBuilding: false,
          nextPosture: 'swim', diffSub: seaY - startY,
          horizSteps: step, waterfallGameOver: false
        };
        if (curArcY <= seaY) break;
        continue;
      }

      if (checkMidAirBlockAt(tx, tz, prevArcY, stats)) break;

      const landY = VW.findFootprintFloorBelow(tx, Math.ceil(prevArcY) + 1, tz, stats.wRank);
      const clear = VW.getCeilingClearance(tx, landY, tz, stats.wRank);
      let nextPosture = (curPosture === 'swim' || curPosture === 'dive' || curPosture === 'sit') ? 'stand' : curPosture;
      if (nextPosture === 'stand' && clear < stats.standH) {
        if (clear >= stats.crawlH) nextPosture = 'crawl';
        else break;
      } else if (nextPosture === 'crawl' && clear < stats.crawlH) {
        break;
      }

      const onBuilding = VW.isOnBuildingRoof(tx, landY, tz, stats.wRank);
      best = {
        x: tx, z: tz, destY: landY,
        enterWater: false, enterSpring: false, onBuilding,
        nextPosture, diffSub: landY - startY,
        horizSteps: step, waterfallGameOver: false
      };

      if (curArcY <= landY) break;
    }

    return finalizeArcResult(best, startY, stats, rotY);
  }

  function finalizeArcResult(best, startY, stats, rotY) {
    const drop = Math.max(0, startY - best.destY);
    if (best.waterfallGameOver) return Object.assign(best, { stepKind: 'waterfall_fall', splash: false, rotY });
    if (best.enterWater) return Object.assign(best, { stepKind: 'enter_water', splash: drop > 0, rotY });
    const stepKind = (best.horizSteps >= 2) ? 'arc_fall' : ((drop <= stats.safeDropH) ? 'safe_drop' : 'high_drop');
    return Object.assign(best, { stepKind, splash: false, rotY });
  }

  // --- 掘削候補・散らばり先探し ---
  function buildDigCandidates(mode, px, py, pz, dx, dz, stats) {
    const VW = window.VoxelWorld;
    const reach = stats.digReach;
    const rect = VW.getFootprintRect(px, pz, stats.wRank);
    const { minOff, maxOff } = VW.getFootprintBounds(stats.wRank);
    const fdx = (dx === 0 && dz === 0) ? 0 : dx;
    const fdz = (dx === 0 && dz === 0) ? 1 : dz;
    const list = [];
    const seen = new Set();

    const addCell = (cx, cy, cz, priority, isOverhead = false) => {
      const k = `${cx},${cy},${cz}`;
      if (seen.has(k) || !VW.inBounds(cx, cy, cz)) return;
      seen.add(k);
      list.push({ x: cx, y: cy, z: cz, priority, isOverhead });
    };

    if (mode === 'front') {
      for (let step = 1; step <= reach; step++) {
        for (let h = stats.hRank - 1; h >= 0; h--) {
          const cy = py + h;
          if (fdx === 0) {
            const cz = (fdz > 0 ? rect.maxZ : rect.minZ) + fdz * step;
            for (let ox = minOff; ox <= maxOff; ox++) {
              addCell(px + ox, cy, cz, step * 100 + Math.abs(ox) * 10 + (stats.hRank - h), false);
            }
          } else if (fdz === 0) {
            const cx = (fdx > 0 ? rect.maxX : rect.minX) + fdx * step;
            for (let oz = minOff; oz <= maxOff; oz++) {
              addCell(cx, cy, pz + oz, step * 100 + Math.abs(oz) * 10 + (stats.hRank - h), false);
            }
          } else {
            const cxBase = (fdx > 0 ? rect.maxX : rect.minX) + fdx * step;
            const czBase = (fdz > 0 ? rect.maxZ : rect.minZ) + fdz * step;
            addCell(cxBase, cy, czBase, step * 100 + (stats.hRank - h), false);
            for (let ox = minOff; ox <= maxOff; ox++) {
              addCell(px + ox, cy, czBase, step * 100 + 20 + Math.abs(ox) * 5 + (stats.hRank - h), false);
            }
            for (let oz = minOff; oz <= maxOff; oz++) {
              addCell(cxBase, cy, pz + oz, step * 100 + 20 + Math.abs(oz) * 5 + (stats.hRank - h), false);
            }
          }
        }
      }
    } else if (mode === 'down') {
      for (let d = 1; d <= reach; d++) {
        const cy = py - d;
        const maxHoriz = Math.max(1, reach - d + 1);
        for (let cx = rect.minX - maxHoriz; cx <= rect.maxX + maxHoriz; cx++) {
          for (let cz = rect.minZ - maxHoriz; cz <= rect.maxZ + maxHoriz; cz++) {
            const distOut = VW.getChebyshevDistToCell(px, pz, stats.wRank, cx, cz);
            if (distOut < 1 || distOut > maxHoriz) continue;
            const relX = cx - px, relZ = cz - pz;
            const dot = relX * fdx + relZ * fdz;
            if (dot < 0) continue;
            const sideDist = Math.abs(relX * (-fdz) + relZ * fdx);
            addCell(cx, cy, cz, d * 1000 + distOut * 100 + sideDist * 10 - dot, false);
          }
        }
      }
    } else if (mode === 'under') {
      for (let d = 1; d <= reach; d++) {
        const cy = py - d;
        for (let ox = minOff; ox <= maxOff; ox++) {
          for (let oz = minOff; oz <= maxOff; oz++) {
            addCell(px + ox, cy, pz + oz, d * 1000 + Math.hypot(ox, oz) * 10, false);
          }
        }
      }
    } else if (mode === 'up') {
      const headY = py + stats.bodyHeight;
      for (let u = 0; u < reach; u++) {
        const cy = headY + u;
        const maxHoriz = Math.max(0, reach - u - 1);
        for (let cx = rect.minX - maxHoriz; cx <= rect.maxX + maxHoriz; cx++) {
          for (let cz = rect.minZ - maxHoriz; cz <= rect.maxZ + maxHoriz; cz++) {
            const distOut = VW.getChebyshevDistToCell(px, pz, stats.wRank, cx, cz);
            if (distOut > maxHoriz) continue;
            const isDirectOverhead = (distOut === 0);
            const prio = (isDirectOverhead ? 0 : 5000) + u * 500 + distOut * 100 + Math.hypot(cx - px, cz - pz) * 10;
            addCell(cx, cy, cz, prio, isDirectOverhead);
          }
        }
      }
    }

    list.sort((a, b) => a.priority - b.priority);
    return list;
  }

  function countLooseSoilStackAt(x, topY, z) {
    const VW = window.VoxelWorld;
    let cnt = 0;
    for (let y = topY - 1; y >= VW.CONST.MIN_Y; y--) {
      if (VW.isLooseSoil(x, y, z)) cnt++;
      else break;
    }
    return cnt;
  }

  function findScatterLandingSpot(dugX, dugZ, px, py, pz, stats) {
    const VW = window.VoxelWorld;
    const { minOff, maxOff } = VW.getFootprintBounds(stats.wRank);
    const rMinX = px + minOff, rMaxX = px + maxOff;
    const rMinZ = pz + minOff, rMaxZ = pz + maxOff;
    const candidates = [];

    for (let ox = minOff - 2; ox <= maxOff + 2; ox++) {
      for (let oz = minOff - 2; oz <= maxOff + 2; oz++) {
        const cx = px + ox, cz = pz + oz;
        if (!VW.isLandXZ(cx, cz)) continue;
        if (cx >= rMinX && cx <= rMaxX && cz >= rMinZ && cz <= rMaxZ) continue;
        if (cx === dugX && cz === dugZ) continue;
        if (VW.isSolid(cx, py, cz)) continue;
        const fy = VW.findFloorBelowCell(cx, py + 1, cz);
        if (!VW.inBounds(cx, fy, cz) || VW.isSolid(cx, fy, cz)) continue;
        if (VW.isSpringBlock(cx, fy - 1, cz)) continue;
        const looseCnt = countLooseSoilStackAt(cx, fy, cz);
        const distFromDug = Math.hypot(cx - dugX, cz - dugZ);
        const distFromPlayer = VW.getEdgeDist(px, pz, stats.wRank, cx, cz, 1);
        candidates.push({ x: cx, y: fy, z: cz, score: looseCnt * 10 + distFromPlayer * 2.5 + distFromDug });
      }
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => a.score - b.score);
    return candidates[0];
  }

  function settleFloatingWorldItems() {
    const VW = window.VoxelWorld;
    if (!VW || !Array.isArray(VW.items)) return;
    VW.items.forEach(it => {
      if (VW.isLandXZ(it.x, it.z)) {
        it.y = VW.findFloorBelowCell(it.x, it.y + 1, it.z);
      }
    });
  }

  // --- 周囲サマリー（位置情報漏れゼロ・看板read可否含む） ---
  function getSurroundingsSummary(lifeObjOpt = null) {
    const VW = window.VoxelWorld;
    const stats = getBodyStats();
    const pos = getRobotPos();
    const lf = lifeObjOpt || (typeof life !== 'undefined' ? life : null);

    AE.state.inSpring = false;
    AE.state.onBuilding = !AE.state.inWater && VW.isOnBuildingRoof(pos.x, pos.y, pos.z, stats.wRank);
    if (AE.state.inWater && AE.state.sleepTurnsLeft > 0) AE.state.sleepTurnsLeft = 0;

    const hpNow = lf && Number.isFinite(lf.health) ? Math.round(lf.health) : 100;
    const staminaNow = lf && Number.isFinite(lf.energy) ? Math.round(lf.energy) : 100;
    const hydrationNow = lf && Number.isFinite(lf.thirst) ? Math.round(lf.thirst) : 100;
    const isRestFull = (hpNow >= CONST.REST_FULL_THRESHOLD && staminaNow >= CONST.REST_FULL_THRESHOLD);
    if (isRestFull && AE.state.sleepTurnsLeft > 0) AE.state.sleepTurnsLeft = 0;

    const dirs = [
      { name: '北', en: 'N', dx: 0, dz: -1 },
      { name: '東', en: 'E', dx: 1, dz: 0 },
      { name: '南', en: 'S', dx: 0, dz: 1 },
      { name: '西', en: 'W', dx: -1, dz: 0 }
    ];

    const notes = [], notesEn = [];
    const nearSoils = [], nearSoilsEn = [];

    dirs.forEach(d => {
      const stepX = pos.x + d.dx, stepZ = pos.z + d.dz;
      const edge = VW.getFrontEdgeOffset(d.dx, d.dz, stats.wRank);
      const tx = pos.x + edge.ox, tz = pos.z + edge.oz;

      if (VW.isWaterfallXZ(stepX, stepZ) || VW.isWaterfallXZ(tx, tz)) {
        notes.push(`${d.name}:滝`); notesEn.push(`${d.en}:WATERFALL`);
        return;
      }
      if (VW.isSeaXZ(tx, tz)) {
        notes.push(`${d.name}:海`); notesEn.push(`${d.en}:SEA`);
        return;
      }

      const hasBlockAtFoot = VW.isSolid(tx, pos.y, tz);
      const seaBuoyancy = (AE.state.inWater && (AE.state.diveDepth || 0) === 0 && VW.isLandXZ(tx, tz)) ? 1 : 0;
      const effClimbLimit = stats.climbMax + seaBuoyancy;

      if (hasBlockAtFoot) {
        if (VW.isSignBlock && VW.isSignBlock(tx, pos.y, tz)) {
          notes.push(`${d.name}:看板(read可)`);
          notesEn.push(`${d.en}:SIGN(CAN_READ)`);
          return;
        }
        if (VW.isBuilding(tx, pos.y, tz)) {
          const bJa = VW.getBuildingNameAt(tx, tz);
          notes.push(`${d.name}:${bJa}(進入不可)`);
          notesEn.push(`${d.en}:${buildingJaToEn(bJa)}(SOLID)`);
          return;
        }
        if (VW.isSpringBlock(tx, pos.y, tz)) {
          notes.push(`${d.name}:設置湧き水(drink可)`);
          notesEn.push(`${d.en}:SPRING(DRINK)`);
          return;
        }
        if (VW.isGem(tx, pos.y, tz)) {
          notes.push(`${d.name}:💎宝石(dig可)`);
          notesEn.push(`${d.en}:GEM(DIG)`);
          return;
        }
        const diff = measureWallHeightAbove(tx, pos.y, tz);
        const topY = pos.y + diff;
        const loose = countLooseSoilStackAt(tx, topY, tz);
        if (diff > effClimbLimit) {
          notes.push(`${d.name}:壁+${diff}`);
          notesEn.push(`${d.en}:WALL+${diff}`);
        } else if (seaBuoyancy > 0) {
          notes.push(`${d.name}:岸+${diff}(上陸可)`);
          notesEn.push(`${d.en}:SHORE+${diff}(LAND_OK)`);
        } else {
          notes.push(`${d.name}:+${diff}${loose > 0 ? `(土${loose})` : ''}`);
          notesEn.push(`${d.en}:+${diff}${loose > 0 ? `(soil*${loose})` : ''}`);
        }
        if (loose > 0) { nearSoils.push(`${d.name}土${loose}`); nearSoilsEn.push(`${d.en}:soil*${loose}`); }
        return;
      }

      const floorY = VW.findFloorBelowCell(tx, pos.y + 1, tz);
      const diff = floorY - pos.y;
      const loose = countLooseSoilStackAt(tx, floorY, tz);

      if (VW.isBuilding(tx, floorY - 1, tz)) {
        const bJa = VW.getBuildingNameAt(tx, tz);
        notes.push(`${d.name}:${bJa}屋根(${diff})`);
        notesEn.push(`${d.en}:${buildingJaToEn(bJa)}_ROOF(${diff})`);
        return;
      }
      if (VW.isSpringBlock(tx, floorY - 1, tz)) {
        notes.push(`${d.name}:設置湧き水(${diff})`);
        notesEn.push(`${d.en}:SPRING(${diff})`);
        return;
      }

      let hasOverheadWall = false;
      for (let up = 1; up <= 10; up++) {
        if (VW.isSolid(tx, floorY + up, tz)) { hasOverheadWall = true; break; }
      }

      if (hasOverheadWall) {
        const dp = diff === 0 ? '0' : (diff > 0 ? `+${diff}` : `${diff}`);
        notes.push(`${d.name}:横穴${dp}(上壁あり)`);
        notesEn.push(`${d.en}:TUNNEL(${dp})`);
      } else if (diff > 0) {
        notes.push(`${d.name}:+${diff}${loose > 0 ? `(土${loose})` : ''}`);
        notesEn.push(`${d.en}:+${diff}${loose > 0 ? `(soil*${loose})` : ''}`);
      } else if (diff < 0) {
        notes.push(`${d.name}:${diff}`);
        notesEn.push(`${d.en}:${diff}`);
      } else {
        notes.push(`${d.name}:平`);
        notesEn.push(`${d.en}:FLAT`);
      }
      if (loose > 0) { nearSoils.push(`${d.name}土${loose}`); nearSoilsEn.push(`${d.en}:soil*${loose}`); }
    });

    const isBagFull = AE.state.bag.length >= stats.carryCap;
    const { minOff, maxOff } = VW.getFootprintBounds(stats.wRank);
    let totalReachableSoil = 0;
    for (let ox = minOff - 1; ox <= maxOff + 1; ox++) {
      for (let oz = minOff - 1; oz <= maxOff + 1; oz++) {
        const cx = pos.x + ox, cz = pos.z + oz;
        if (!VW.isLandXZ(cx, cz)) continue;
        for (let dy = -1; dy <= Math.max(1, stats.digReach); dy++) {
          if (VW.isLooseSoil(cx, pos.y + dy, cz)) totalReachableSoil++;
        }
      }
    }

    const nearDrops = [], nearDropsEn = [];
    let nearOnigiri = false, nearBottle = false, hasNearDropItem = false;

    (VW.items || []).forEach(it => {
      if (!it || it.count <= 0) return;
      const d = VW.getEdgeDist(pos.x, pos.z, stats.wRank, it.x, it.z, 1);
      if (d > 1 || Math.abs(it.y - pos.y) > stats.hRank + 1) return;
      hasNearDropItem = true;
      if (!AE.state.inWater && it.id === 'onigiri') nearOnigiri = true;
      if (!AE.state.inWater && it.id === 'water_bottle') nearBottle = true;
      const meta = ITEM_TAGS[it.id] || { name: it.id, en: it.id };
      const dirLbl = VW.getDirNameBetween(pos.x, pos.z, stats.wRank, it.x, it.z, 1);
      const dirEn = dirJaToEn(dirLbl);
      const reachJa = AE.state.inWater ? '水中不可' : (isBagFull ? '満杯' : 'pickup可');
      const reachEn = AE.state.inWater ? 'IN_SEA' : (isBagFull ? 'BAG_FULL' : 'PICKUP_OK');
      nearDrops.push(`${meta.name}×${it.count}(${dirLbl}${d}・${reachJa})`);
      nearDropsEn.push(`${meta.en}*${it.count}(${dirEn} d:${d},${reachEn})`);
    });
    if (totalReachableSoil > 0) {
      nearDrops.unshift(`散らばり土×${totalReachableSoil}(距離1・${isBagFull ? '満杯' : 'pickup可'})`);
      nearDropsEn.unshift(`loose_soil*${totalReachableSoil}(d:1,${isBagFull ? 'BAG_FULL' : 'PICKUP_OK'})`);
    }

    const counts = {};
    AE.state.bag.forEach(id => { counts[id] = (counts[id] || 0) + 1; });
    const bagSummaryEn = Object.keys(counts).length
      ? Object.keys(counts).map(id => `${(ITEM_TAGS[id]?.en || id)}*${counts[id]}`).join(',')
      : 'EMPTY';

    const soilInBag = counts.soil || 0;
    const gemInBag = counts.gem || 0;
    const waterInBag = counts.water_bottle || 0;
    const onigiriInBag = counts.onigiri || 0;
    const springInBag = counts.spring_item || 0;

    // 施設距離＆実行可否フラグ（未到達時の距離・方角は一切漏らさない）
    const ex = VW.EXCHANGE_SPOT;
    const stSpot = VW.STORAGE_SPOT;
    const exchangeDist = VW.getEdgeDist(pos.x, pos.z, stats.wRank, ex.x, ex.z, ex.wRank);
    const storageDist = VW.getEdgeDist(pos.x, pos.z, stats.wRank, stSpot.x, stSpot.z, stSpot.wRank);
    const nearSpring = !AE.state.inWater ? findReachablePlacedSpring(pos, stats) : null;
    const nearSign = findReachableSign(pos, stats);
    const signExists = Boolean(typeof VW.getSignPos === 'function' && VW.getSignPos());

    let canDrink = false;
    let drinkReasonEn = 'NO_WATER_OR_SPRING';
    if (hydrationNow >= CONST.DRINK_FULL_THRESHOLD) {
      canDrink = false;
      drinkReasonEn = 'HYDRATION_100_FULL';
    } else if (nearSpring) {
      canDrink = true;
      drinkReasonEn = 'OK(PLACED_SPRING:+100)';
    } else if (waterInBag > 0 || nearBottle) {
      canDrink = true;
      drinkReasonEn = 'OK(WATER_BOTTLE:+50)';
    }

    const canEat = (onigiriInBag > 0 || nearOnigiri);

    const depNow = AE.state.exchangeSoilDeposited || 0;
    const needSoil = ex.needSoil || 5;
    let canExchange = false;
    let exchangeReasonEn = '';
    if (AE.state.inWater) {
      exchangeReasonEn = 'IN_SEA';
    } else if (exchangeDist > 1) {
      exchangeReasonEn = 'NOT_AT_EXCHANGE(need d<=1)';
    } else if (soilInBag > 0 || gemInBag > 0 || depNow >= needSoil) {
      canExchange = true;
      exchangeReasonEn = 'OK';
    } else {
      exchangeReasonEn = `NEED_SOIL_OR_GEM(dep:${depNow}/${needSoil})`;
    }

    const stSoil = AE.state.storage?.soil || 0;
    const stGem = AE.state.storage?.gem || 0;
    let canStore = false;
    let storeReasonEn = '';
    if (AE.state.inWater) {
      storeReasonEn = 'IN_SEA';
    } else if (storageDist > 1) {
      storeReasonEn = 'NOT_AT_STORAGE(need d<=1)';
    } else if (soilInBag > 0 || gemInBag > 0) {
      canStore = true;
      storeReasonEn = 'OK';
    } else {
      storeReasonEn = 'NO_SOIL_OR_GEM_IN_BAG';
    }

    let canTake = false;
    let takeReasonEn = '';
    if (AE.state.inWater) {
      takeReasonEn = 'IN_SEA';
    } else if (storageDist > 1) {
      takeReasonEn = 'NOT_AT_STORAGE(need d<=1)';
    } else if (isBagFull) {
      takeReasonEn = 'BAG_FULL';
    } else if (stSoil > 0 || stGem > 0) {
      canTake = true;
      takeReasonEn = 'OK';
    } else {
      takeReasonEn = 'STORAGE_EMPTY';
    }

    const canRead = Boolean(nearSign);
    const readReasonEn = canRead ? 'OK(SIGN_IN_FRONT)' : (signExists ? 'NOT_AT_SIGN' : 'NO_SIGN');
    const canPickup = (!AE.state.inWater && !isBagFull && (totalReachableSoil > 0 || hasNearDropItem));
    const canPlace = (!AE.state.inWater && AE.state.bag.some(id => hasTag(id, '置ける')));

    let canRest = false;
    let restReasonEn = '';
    if (AE.state.inWater) {
      restReasonEn = 'IN_SEA';
    } else if (isRestFull) {
      restReasonEn = `ALREADY_FULL(HP>=${CONST.REST_FULL_THRESHOLD}&Stamina>=${CONST.REST_FULL_THRESHOLD})`;
    } else {
      canRest = true;
      restReasonEn = `OK(8T,Stamina+${stats.sleepEnergyGain}/T,HP+${stats.sleepHealthGain}/T,NO_Mood/Hydration/Satiety)`;
    }

    const shoreInfo = AE.state.inWater ? getNearestLandShoreInfo(pos.x, pos.z, stats.wRank) : null;

    return {
      inWater: AE.state.inWater,
      inSpring: false,
      onBuilding: AE.state.onBuilding,
      diveDepth: AE.state.diveDepth,
      sleepTurnsLeft: AE.state.inWater ? 0 : (AE.state.sleepTurnsLeft || 0),
      signRead: Boolean(AE.state.signRead),
      signExists,
      exchangeSoilDeposited: depNow,
      storageSoil: stSoil,
      storageGem: stGem,
      soilInBag, gemInBag, waterInBag, onigiriInBag, springInBag,
      x: pos.x, y: pos.y, z: pos.z,
      absX: pos.x, absZ: pos.z, baseSubY: pos.y,
      bagCount: AE.state.bag.length,
      carryCap: stats.carryCap,
      isBagFull,
      bag: AE.state.bag.map(id => ITEM_TAGS[id] ? ITEM_TAGS[id].name : id),
      bagSummaryEn,
      surroundingsText: notes.join(' '),
      surroundingsEn: notesEn.join(' '),
      nearbySoilText: nearSoils.join(' ') || 'なし',
      nearbySoilEn: nearSoilsEn.join(' ') || 'NONE',
      nearbyItemsText: nearDrops.join('、') || 'なし',
      nearbyItemsEn: nearDropsEn.join(' | ') || 'NONE',
      nearestShoreText: shoreInfo ? `最寄りの島の岸は${shoreInfo.dirName}方向へ${shoreInfo.dist}分割先` : '',
      nearestShoreEn: shoreInfo ? `SHORE:${shoreInfo.dirEn} d:${shoreInfo.dist}` : '',
      hasNearSpring: Boolean(nearSpring),
      canDo: {
        read: canRead,
        readReasonEn,
        drink: canDrink,
        drinkReasonEn,
        eat: canEat,
        exchange: canExchange,
        exchangeReasonEn,
        store: canStore,
        storeReasonEn,
        take: canTake,
        takeReasonEn,
        pickup: canPickup,
        place: canPlace,
        rest: canRest,
        restReasonEn
      }
    };
  }

  // --- 交換所処理（位置情報漏れなし） ---
  function runExchangeWithSpot(pos, stats, targetRaw, lifeObj) {
    const VW = window.VoxelWorld;
    const ex = VW.EXCHANGE_SPOT;
    const dist = VW.getEdgeDist(pos.x, pos.z, stats.wRank, ex.x, ex.z, ex.wRank);

    if (AE.state.inWater || dist > 1) {
      return {
        ok: false, motionHint: 'idle',
        actionLabel: '🏪 近くに交換所がない',
        physicalResult: '周囲(距離1)に交換所がないため交換できなかった',
        physicalResultEn: 'EXCHANGE_FAIL:NOT_AT_EXCHANGE(need d<=1)'
      };
    }
    if (typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = VW.getAngleBetween(pos.x, pos.z, stats.wRank, ex.x, ex.z, ex.wRank);
    }

    const tgt = String(targetRaw || '').toLowerCase();
    const wantSpring = (tgt === 'spring' || tgt === 'spring_item' || tgt === 'gem');
    const wantWater  = (tgt === 'water' || tgt === 'water_bottle');
    const wantFood   = (tgt === 'onigiri' || tgt === 'food');

    const gemIdx = AE.state.bag.indexOf('gem');
    const heldSoils = AE.state.bag.filter(id => id === 'soil').length;
    const curDeposited = AE.state.exchangeSoilDeposited || 0;

    if (wantSpring || (!wantWater && !wantFood && gemIdx >= 0 && (heldSoils + curDeposited < (ex.needSoil || 5)))) {
      if (gemIdx < 0) {
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '💎 湧き水と交換する宝石を持っていない',
          physicalResult: '湧き水(1×1×1)の交換には宝石が1個必要だが持っていなかった',
          physicalResultEn: 'EXCHANGE_FAIL:NO_GEM(need gem*1)'
        };
      }
      AE.state.bag.splice(gemIdx, 1);
      AE.state.bag.push('spring_item');
      checkAndRecordVitalLocations(pos.x, pos.z, stats.wRank, pos.y);
      saveState();
      return {
        ok: true, energyCost: 1, fulfillmentGain: 12, motionHint: 'joy',
        actionLabel: '⛲ 宝石1個を湧き水(設置用)と交換した！',
        physicalResult: '交換所で宝石1個を湧き水(設置用・1×1×1)1個と交換して受け取った',
        physicalResultEn: 'EXCHANGE_OK:gem*1->spring_item*1(in_bag)'
      };
    }

    const needTotal = ex.needSoil || 5;
    let removed = 0;
    for (let i = AE.state.bag.length - 1; i >= 0; i--) {
      if (AE.state.bag[i] === 'soil') { AE.state.bag.splice(i, 1); removed++; }
    }

    const totalNow = curDeposited + removed;
    if (removed === 0 && totalNow < needTotal) {
      return {
        ok: false, motionHint: 'idle',
        actionLabel: `🏪 交換用の土が足りない(現在${totalNow}/${needTotal})`,
        physicalResult: `交換所に着いたが土を持っていなかった（現在預け土${totalNow}/${needTotal}個）`,
        physicalResultEn: `EXCHANGE_FAIL:NEED_SOIL(dep:${totalNow}/${needTotal})`
      };
    }

    if (totalNow >= needTotal) {
      let chosenId = 'onigiri';
      if (wantWater) chosenId = 'water_bottle';
      else if (wantFood) chosenId = 'onigiri';
      else {
        const th = lifeObj ? (lifeObj.thirst ?? 100) : 100;
        const hu = lifeObj ? (lifeObj.hunger ?? 100) : 100;
        chosenId = (th <= hu) ? 'water_bottle' : 'onigiri';
      }

      const itemCount = Math.floor(totalNow / needTotal);
      const remainSoil = totalNow % needTotal;
      AE.state.exchangeSoilDeposited = remainSoil;

      let droppedCount = 0;
      for (let k = 0; k < itemCount; k++) {
        if (AE.state.bag.length < stats.carryCap) AE.state.bag.push(chosenId);
        else { VW.addItem(chosenId, pos.x, pos.y, pos.z, 1); droppedCount++; }
      }
      checkAndRecordVitalLocations(pos.x, pos.z, stats.wRank, pos.y);
      saveState();

      const itemMeta = ITEM_TAGS[chosenId];
      const icon = chosenId === 'water_bottle' ? '💧' : '🍙';
      const dropNote = droppedCount > 0 ? `（持ちきれず${droppedCount}個は足元へ）` : '（持ち物枠で受け取った）';
      return {
        ok: true, energyCost: 1, fulfillmentGain: 8, motionHint: 'joy',
        actionLabel: `${icon} ${itemMeta.name}×${itemCount}と交換した！(残土${remainSoil}/${needTotal})`,
        physicalResult: `交換所で土${needTotal}個を使い${itemMeta.name}×${itemCount}を獲得した${dropNote}`,
        physicalResultEn: `EXCHANGE_OK:soil*${needTotal}->${itemMeta.en}*${itemCount}(remSoil:${remainSoil}/${needTotal}${droppedCount > 0 ? `,dropped:${droppedCount}` : ''})`
      };
    }

    AE.state.exchangeSoilDeposited = totalNow;
    checkAndRecordVitalLocations(pos.x, pos.z, stats.wRank, pos.y);
    saveState();
    const moreNeed = needTotal - totalNow;
    return {
      ok: true, energyCost: 1, fulfillmentGain: 3, motionHint: 'carry',
      actionLabel: `🟫 交換所へ土${removed}個を預けた(${totalNow}/${needTotal}・あと${moreNeed}個)`,
      physicalResult: `交換所へ土を${removed}個預けた（現在${totalNow}/${needTotal}個。あと${moreNeed}個で交換可）`,
      physicalResultEn: `EXCHANGE_DEPOSIT:soil+${removed}(dep:${totalNow}/${needTotal},need:${moreNeed})`
    };
  }

  // --- 保管庫処理（位置情報漏れなし） ---
  function runStorageAction(action, pos, stats, targetRaw, reqCountRaw) {
    const VW = window.VoxelWorld;
    const stSpot = VW.STORAGE_SPOT;
    const dist = VW.getEdgeDist(pos.x, pos.z, stats.wRank, stSpot.x, stSpot.z, stSpot.wRank);

    if (AE.state.inWater || dist > 1) {
      return {
        ok: false, motionHint: 'idle',
        actionLabel: '📦 近くに保管庫がない',
        physicalResult: '周囲(距離1)に保管庫がないため利用できなかった',
        physicalResultEn: 'STORAGE_FAIL:NOT_AT_STORAGE(need d<=1)'
      };
    }
    if (typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = VW.getAngleBetween(pos.x, pos.z, stats.wRank, stSpot.x, stSpot.z, stSpot.wRank);
    }

    AE.state.storage = AE.state.storage || { soil: 0, gem: 0 };
    const tgt = String(targetRaw || '').toLowerCase();

    if (action === 'store') {
      const storeSoil = (tgt !== 'gem');
      const storeGem  = (tgt !== 'soil');
      let movedSoil = 0, movedGem = 0;
      for (let i = AE.state.bag.length - 1; i >= 0; i--) {
        if (storeSoil && AE.state.bag[i] === 'soil') {
          AE.state.bag.splice(i, 1); AE.state.storage.soil++; movedSoil++;
        } else if (storeGem && AE.state.bag[i] === 'gem') {
          AE.state.bag.splice(i, 1); AE.state.storage.gem++; movedGem++;
        }
      }
      if (movedSoil === 0 && movedGem === 0) {
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '📦 保管庫へ預ける土・宝石を持っていない',
          physicalResult: `保管庫に着いたが預けられる土や宝石を持っていなかった（保管中：土${AE.state.storage.soil}・宝石${AE.state.storage.gem}）`,
          physicalResultEn: `STORE_FAIL:NO_SOIL_OR_GEM_IN_BAG(stored:soil=${AE.state.storage.soil},gem=${AE.state.storage.gem})`
        };
      }
      checkAndRecordVitalLocations(pos.x, pos.z, stats.wRank, pos.y);
      saveState();
      const parts = [], partsEn = [];
      if (movedSoil > 0) { parts.push(`土${movedSoil}個`); partsEn.push(`soil+${movedSoil}`); }
      if (movedGem > 0)  { parts.push(`宝石${movedGem}個`); partsEn.push(`gem+${movedGem}`); }
      return {
        ok: true, energyCost: 1, fulfillmentGain: 3, motionHint: 'carry',
        actionLabel: `📦 保管庫へ${parts.join('・')}を預けた(保管:土${AE.state.storage.soil}/宝石${AE.state.storage.gem})`,
        physicalResult: `保管庫へ${parts.join('・')}を預けた（保管中：土${AE.state.storage.soil}・宝石${AE.state.storage.gem}）`,
        physicalResultEn: `STORE_OK:${partsEn.join(',')}(total:soil=${AE.state.storage.soil},gem=${AE.state.storage.gem})`
      };
    }

    const freeSlots = Math.max(0, stats.carryCap - AE.state.bag.length);
    if (freeSlots <= 0) {
      return {
        ok: false, motionHint: 'idle',
        actionLabel: `📦 持ち物が満杯(${AE.state.bag.length}/${stats.carryCap})で取り出せず`,
        physicalResult: `持ち物上限(${stats.carryCap}個)のため保管庫から取り出せなかった`,
        physicalResultEn: `TAKE_FAIL:BAG_FULL(${AE.state.bag.length}/${stats.carryCap})`
      };
    }

    let itemKey = 'soil';
    if (tgt === 'gem') itemKey = 'gem';
    else if (tgt === 'soil') itemKey = 'soil';
    else itemKey = (AE.state.storage.soil > 0) ? 'soil' : 'gem';

    const avail = AE.state.storage[itemKey] || 0;
    if (avail <= 0) {
      const label = itemKey === 'gem' ? '宝石' : '土';
      return {
        ok: false, motionHint: 'idle',
        actionLabel: `📦 保管庫に${label}が入っていない`,
        physicalResult: `保管庫に${label}が入っていなかった（保管中：土${AE.state.storage.soil}・宝石${AE.state.storage.gem}）`,
        physicalResultEn: `TAKE_FAIL:STORAGE_EMPTY(${itemKey})`
      };
    }

    const req = (Number.isFinite(reqCountRaw) && reqCountRaw > 0)
      ? Math.floor(reqCountRaw)
      : (itemKey === 'gem' ? 1 : freeSlots);
    const takeCnt = Math.max(1, Math.min(avail, freeSlots, req));
    AE.state.storage[itemKey] -= takeCnt;
    for (let k = 0; k < takeCnt; k++) AE.state.bag.push(itemKey);
    checkAndRecordVitalLocations(pos.x, pos.z, stats.wRank, pos.y);
    saveState();

    const itemMeta = ITEM_TAGS[itemKey];
    return {
      ok: true, energyCost: 1, fulfillmentGain: 2, motionHint: 'pickup',
      actionLabel: `📦 保管庫から${itemMeta.name}×${takeCnt}を取り出した(残:土${AE.state.storage.soil}/宝石${AE.state.storage.gem})`,
      physicalResult: `保管庫から${itemMeta.name}を${takeCnt}個取り出した（手持ち${AE.state.bag.length}/${stats.carryCap}）`,
      physicalResultEn: `TAKE_OK:${itemMeta.en}*${takeCnt}(bag:${AE.state.bag.length}/${stats.carryCap},rem:soil=${AE.state.storage.soil},gem=${AE.state.storage.gem})`
    };
  }

  // --- 基本アクション実行ハブ ---
  function executeAction(cmd = {}) {
    const VW = window.VoxelWorld;
    const B = VW.CONST.BLOCK;
    const action = String(cmd.action || 'rest').toLowerCase();
    const dir = cmd.dir || { name: '南', en: 'S', dx: 0, dz: 1, rot: 0 };
    const target = String(cmd.target || '').toLowerCase();
    const reqStepsRaw = Number(cmd.steps || 0);
    const reqCountRaw = Number(cmd.count || 0);
    const lifeObj = cmd.lifeObj || (typeof life !== 'undefined' ? life : null);
    const stats = getBodyStats();
    const pos = getRobotPos();
    const dName = (dir && dir.name) ? dir.name.replace('(斜め)', '') : '正面';
    const dEn = (dir && dir.en) ? dir.en : dirJaToEn(dName);

    AE.state.inSpring = false;
    if (action !== 'rest' || AE.state.inWater) AE.state.sleepTurnsLeft = 0;

    const directionalActions = ['move', 'swim', 'dig', 'place', 'throw', 'push', 'posture', 'read'];
    if (directionalActions.includes(action) && dir && Number.isFinite(dir.rot) && typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = dir.rot;
    }

    const fumble = checkConditionFumble(action, target, lifeObj);
    if (fumble) {
      return {
        ok: false, energyCost: 2, motionHint: 'struggle',
        actionLabel: `💫 ${fumble.ja}`,
        physicalResult: `${action}を試みたが、${fumble.ja}`,
        physicalResultEn: fumble.en
      };
    }

    // 0. read（看板を確認して消滅させる）
    if (action === 'read') {
      const signPos = findReachableSign(pos, stats);
      if (!signPos) {
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🪧 近くに確認できる看板がない',
          physicalResult: '距離1以内に確認できる看板がなかった',
          physicalResultEn: 'READ_FAIL:NO_SIGN_IN_RANGE'
        };
      }
      return readAndVanishSign(signPos, pos, stats);
    }

    // 0-A. exchange / give
    if (action === 'exchange' || action === 'give') {
      return runExchangeWithSpot(pos, stats, target, lifeObj);
    }

    // 0-B. store / take
    if (action === 'store' || action === 'take') {
      return runStorageAction(action, pos, stats, target, reqCountRaw);
    }

    // 1. move
    if (action === 'move') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      if (dx === 0 && dz === 0) {
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '👣 その場で足踏みした',
          physicalResult: '移動方向が指定されずその場に留まった',
          physicalResultEn: 'MOVE_FAIL:NO_DIR'
        };
      }
      const reqSteps = (Number.isFinite(reqStepsRaw) && reqStepsRaw > 0)
        ? Math.max(1, Math.min(stats.moveStep, Math.floor(reqStepsRaw)))
        : Math.min(2, stats.moveStep);

      let curX = pos.x, curY = pos.y, curZ = pos.z;
      let curPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
      let moved = 0, fallDamageTotal = 0, diveFulfillGain = 0, stopReason = '', stopReasonEn = '', lastKind = 'walk';
      let didSplashDive = false, didEnterSea = false, landedRoof = false, slidCorner = false;
      const stepPath = [];

      for (let s = 0; s < reqSteps; s++) {
        let stepDx = dx, stepDz = dz;
        let nx = curX + stepDx, nz = curZ + stepDz;
        let ev = evaluateStepTarget(nx, nz, curY, curPosture, stats, 0);

        if (!ev.ok && dx !== 0 && dz !== 0) {
          const evX = evaluateStepTarget(curX + dx, curZ, curY, curPosture, stats, 0);
          const evZ = evaluateStepTarget(curX, curZ + dz, curY, curPosture, stats, 0);
          if (evX.ok && evZ.ok) {
            if (Math.abs(evX.diffSub || 0) <= Math.abs(evZ.diffSub || 0)) {
              stepDx = dx; stepDz = 0; nx = curX + dx; nz = curZ; ev = evX;
            } else {
              stepDx = 0; stepDz = dz; nx = curX; nz = curZ + dz; ev = evZ;
            }
            slidCorner = true;
          } else if (evX.ok) {
            stepDx = dx; stepDz = 0; nx = curX + dx; nz = curZ; ev = evX; slidCorner = true;
          } else if (evZ.ok) {
            stepDx = 0; stepDz = dz; nx = curX; nz = curZ + dz; ev = evZ; slidCorner = true;
          }
        }

        if (!ev.ok) { stopReason = ev.reason; stopReasonEn = ev.reasonEn || 'BLOCKED'; break; }

        let arcUsed = false;
        let horizSteps = 1;
        if (!AE.state.inWater && !ev.waterfallGameOver && (ev.diffSub <= -3)) {
          const arcRes = resolveArcFallLanding(curX, curZ, curY, stepDx, stepDz, ev, curPosture, stats);
          nx = arcRes.x; nz = arcRes.z;
          horizSteps = arcRes.horizSteps || 1;
          arcUsed = horizSteps >= 2;
          ev = {
            ok: true,
            waterfallGameOver: Boolean(arcRes.waterfallGameOver),
            enterWater: Boolean(arcRes.enterWater),
            enterSpring: false,
            onBuilding: Boolean(arcRes.onBuilding),
            destY: arcRes.destY,
            nextPosture: arcRes.nextPosture,
            diffSub: arcRes.diffSub,
            stepKind: arcRes.stepKind,
            splash: Boolean(arcRes.splash)
          };
        }

        const stepRotY = Math.atan2(nx - curX, nz - curZ);

        if (ev.waterfallGameOver) {
          stepPath.push({
            x: nx, y: ev.destY, z: nz, absX: nx, absZ: nz, subY: ev.destY,
            posture: 'fall', inWater: true, inSpring: false, rotY: stepRotY,
            stepKind: 'waterfall_fall', diffSub: ev.diffSub, horizSteps, splash: false
          });
          AE.state.onBuilding = false;
          applyPosToRobot(nx, ev.destY, nz, 'fall');
          saveState();
          return {
            ok: true, moved: true, stepPath, gameOver: true, gameOverReason: 'waterfall_adventure_200', motionHint: 'fall', energyCost: 5,
            actionLabel: '🌊 冒険心MAXで外洋を越え、大滝から落下した！',
            physicalResult: 'ぼうけん合計200（MAX）に達し、海を越えて滝から落下した（ゲームオーバー）',
            physicalResultEn: 'WATERFALL_FALL:GAME_OVER'
          };
        }

        if (ev.enterWater) {
          AE.state.inWater = true; AE.state.onBuilding = false; AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          if (ev.stepKind === 'enter_water') didEnterSea = true;
        } else {
          if (AE.state.inWater) { AE.state.inWater = false; AE.state.diveDepth = 0; AE.state.diveTurns = 0; }
          AE.state.onBuilding = Boolean(ev.onBuilding);
          if (ev.onBuilding && (ev.diffSub || 0) < 0) landedRoof = true;
        }

        const isSplashHere = Boolean(ev.splash);
        if (isSplashHere) {
          didSplashDive = true;
          fallDamageTotal += computeWaterFallDamage(-(ev.diffSub || 0), stats);
          diveFulfillGain += 1;
        } else if (ev.stepKind === 'high_drop' || ev.stepKind === 'arc_fall') {
          fallDamageTotal += computeFallDamage(-(ev.diffSub || 0), stats);
        }

        curX = nx; curY = ev.destY; curZ = nz; curPosture = ev.nextPosture;
        lastKind = ev.stepKind;
        moved += horizSteps;

        stepPath.push({
          x: curX, y: curY, z: curZ, absX: curX, absZ: curZ, subY: curY,
          posture: curPosture, inWater: Boolean(AE.state.inWater), inSpring: false,
          rotY: stepRotY, stepKind: ev.stepKind, diffSub: ev.diffSub, horizSteps, splash: isSplashHere
        });

        if (arcUsed || ['enter_water', 'scramble_climb', 'high_drop', 'arc_fall', 'land_from_water'].includes(ev.stepKind)) break;
      }

      if (moved > 0) {
        if (typeof ROBOT !== 'undefined' && ROBOT && stepPath.length > 0) ROBOT.rotY = stepPath[stepPath.length - 1].rotY;
        applyPosToRobot(curX, curY, curZ, curPosture);
        const newlyDiscovered = checkAndRecordVitalLocations(curX, curZ, stats.wRank, curY);
        saveState();

        const dmgText = fallDamageTotal > 0 ? `（水軽減落下ダメージ-${fallDamageTotal}）` : '';
        const landDmgText = fallDamageTotal > 0 ? `（落下ダメージ-${fallDamageTotal}）` : '';
        const slideNote = slidCorner ? '（角を避けて回り込み）' : '';
        const stopText = stopReason ? `。途中で${stopReason}` : '';
        const discText = newlyDiscovered.length ? `【📍${newlyDiscovered.map(f => f.name).join('・')}を記録】` : '';

        let labelText = `👣 ${dName}へ${moved}分割移動${slideNote}${landDmgText}${discText}`;
        let resultText = `${dName}へ${moved}分割移動した${slideNote}${landDmgText}${stopText}${discText}`;
        if (didEnterSea && didSplashDive) {
          labelText = `💦 ${dName}の海へ飛び込んだ（水しぶき・充実+1）${dmgText}${discText}`;
          resultText = `${dName}の海へ高い岸から飛び込み水しぶきが上がった（充実+1）${dmgText}${discText}`;
        } else if (didEnterSea) {
          labelText = `🌊 ${dName}の海へ静かに入った`;
          resultText = `${dName}の海へ平らな岸から静かに入った`;
        } else if (landedRoof) {
          labelText = `🏠 高所から建物の屋根へ着地した${landDmgText}${discText}`;
          resultText = `高所から弧を描いて建物の屋根の上へ着地した${landDmgText}${discText}`;
        }

        const enParts = [`MOVE_OK:${dEn}*${moved}->(${curX},${curY},${curZ})`];
        if (didEnterSea) enParts.push('IN_SEA');
        if (fallDamageTotal > 0) enParts.push(`DMG:-${fallDamageTotal}`);
        if (stopReasonEn) enParts.push(`STOP:${stopReasonEn}`);
        if (newlyDiscovered.length) enParts.push(`MAPPED:${newlyDiscovered.map(f => f.id).join(',')}`);

        return {
          ok: true, moved: true, stepPath, newlyDiscovered, fallDamage: fallDamageTotal, fulfillmentGain: diveFulfillGain,
          energyCost: AE.state.inWater ? 5 : Math.max(1, Math.ceil(moved * 0.7)),
          thirstCost: AE.state.inWater ? 2 : (moved >= 4 ? 1 : 0),
          hungerCost: AE.state.inWater ? 2 : (moved >= 4 ? 1 : 0),
          motionHint: AE.state.inWater ? 'swim' : lastKind,
          actionLabel: labelText,
          physicalResult: resultText,
          physicalResultEn: enParts.join(' ')
        };
      }
      return {
        ok: false, moved: false, motionHint: 'blocked',
        actionLabel: `🚫 ${dName}へ進めなかった（${stopReason}）`,
        physicalResult: `${dName}へ進めず（${stopReason}）`,
        physicalResultEn: `MOVE_FAIL:${dEn}(${stopReasonEn || 'BLOCKED'})`
      };
    }

    // 2. swim / dive
    if (action === 'swim' || action === 'dive') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      if (!AE.state.inWater) {
        const nx = pos.x + (dx || 0), nz = pos.z + (dz || 1);
        if (VW.isSeaXZ(nx, nz)) {
          AE.state.inWater = true; AE.state.onBuilding = false;
          AE.state.diveDepth = (action === 'dive') ? 1 : 0;
          AE.state.diveTurns = (action === 'dive') ? 1 : 0;
          const destY = VW.CONST.SEA_SURFACE_Y - AE.state.diveDepth;
          const diffSub = destY - pos.y;
          const isSplash = (diffSub < 0);
          const waterDmg = isSplash ? computeWaterFallDamage(-diffSub, stats) : 0;
          const fulfillUp = isSplash ? 1 : 0;
          const rotY = Math.atan2(nx - pos.x, nz - pos.z);
          applyPosToRobot(nx, destY, nz, AE.state.diveDepth > 0 ? 'dive' : 'swim');
          saveState();
          const dmgText = waterDmg > 0 ? `（水軽減落下ダメージ-${waterDmg}）` : '';
          return {
            ok: true, moved: true, fallDamage: waterDmg, fulfillmentGain: fulfillUp,
            stepPath: [{ x: nx, y: destY, z: nz, absX: nx, absZ: nz, subY: destY, posture: 'swim', inWater: true, inSpring: false, rotY, stepKind: 'enter_water', diffSub, horizSteps: 1, splash: isSplash }],
            energyCost: 5, thirstCost: 1, hungerCost: 2,
            motionHint: action === 'dive' ? 'dive' : 'swim',
            actionLabel: isSplash ? `💦 海へ飛び込んだ${dmgText}` : (action === 'dive' ? '🤿 海へ潜った' : '🏊 海へ入った'),
            physicalResult: isSplash ? `岸から海へ飛び込み水しぶきが上がった${dmgText}` : '海へ入った',
            physicalResultEn: `ENTER_SEA(${nx},${destY},${nz})${waterDmg > 0 ? ` DMG:-${waterDmg}` : ''}`
          };
        }
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🏊 ここは陸地のため泳げなかった',
          physicalResult: '陸地のため泳げなかった',
          physicalResultEn: 'SWIM_FAIL:ON_LAND'
        };
      }

      if (action === 'dive') {
        if (target === 'up' || target === 'surface') {
          AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          applyPosToRobot(pos.x, VW.CONST.SEA_SURFACE_Y, pos.z, 'swim');
          saveState();
          return { ok: true, energyCost: 3, motionHint: 'swim', actionLabel: '🏊 水面へ浮上した', physicalResult: '水面へ浮上した', physicalResultEn: 'DIVE_UP:SURFACE' };
        }
        AE.state.diveTurns = (AE.state.diveTurns || 0) + 1;
        if (AE.state.diveTurns > CONST.MAX_DIVE_TURNS) {
          AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          applyPosToRobot(pos.x, VW.CONST.SEA_SURFACE_Y, pos.z, 'swim');
          saveState();
          return { ok: true, energyCost: 5, motionHint: 'swim', actionLabel: '😮‍💨 息継ぎのため自動で水面へ浮上した', physicalResult: '自動で水面へ浮上した', physicalResultEn: 'DIVE_AUTO_SURFACE:BREATH' };
        }
        AE.state.diveDepth = Math.min(2, (AE.state.diveDepth || 0) + 1);
        applyPosToRobot(pos.x, VW.CONST.SEA_SURFACE_Y - AE.state.diveDepth, pos.z, 'dive');
        saveState();
        return { ok: true, energyCost: 6, thirstCost: 1, hungerCost: 2, motionHint: 'dive', actionLabel: `🤿 深さ${AE.state.diveDepth}へ潜った`, physicalResult: `海中の深さ${AE.state.diveDepth}へ潜った`, physicalResultEn: `DIVE_OK:depth=${AE.state.diveDepth}` };
      }

      const nx = pos.x + dx, nz = pos.z + dz;
      const swimRotY = (dx !== 0 || dz !== 0) ? Math.atan2(dx, dz) : ((typeof ROBOT !== 'undefined' && ROBOT) ? (ROBOT.rotY || 0) : 0);
      if (VW.isWaterfallXZ(nx, nz)) {
        if (isAdventureMax200()) {
          applyPosToRobot(nx, -25, nz, 'fall');
          saveState();
          return {
            ok: true, moved: true,
            stepPath: [{ x: nx, y: -25, z: nz, absX: nx, absZ: nz, subY: -25, posture: 'fall', inWater: true, inSpring: false, rotY: swimRotY, stepKind: 'waterfall_fall', diffSub: -20, horizSteps: 1, splash: false }],
            gameOver: true, gameOverReason: 'waterfall_adventure_200', motionHint: 'fall', energyCost: 5,
            actionLabel: '🌊 冒険心MAXで大滝から落下した！',
            physicalResult: 'ぼうけん合計200（MAX）で大滝から落下した（ゲームオーバー）',
            physicalResultEn: 'WATERFALL_FALL:GAME_OVER'
          };
        }
        return { ok: false, motionHint: 'swim', actionLabel: '🌊 滝の強い流れに押し戻された', physicalResult: '外洋の滝の強い流れに押し戻された', physicalResultEn: 'SWIM_FAIL:WATERFALL_PUSHBACK' };
      }
      if (VW.isLandXZ(nx, nz)) {
        const ev = evaluateStepTarget(nx, nz, pos.y, 'swim', stats, 0);
        if (!ev.ok) {
          return {
            ok: false, motionHint: 'swim',
            actionLabel: `🧱 岸が高くて上がれなかった（${ev.reason}）`,
            physicalResult: `海から${dName}へ上陸失敗：${ev.reason}`,
            physicalResultEn: `LAND_FAIL:${dEn}(${ev.reasonEn || 'SHORE_HIGH'})`
          };
        }
        AE.state.inWater = false; AE.state.onBuilding = Boolean(ev.onBuilding);
        AE.state.diveDepth = 0; AE.state.diveTurns = 0;
        applyPosToRobot(nx, ev.destY, nz, ev.nextPosture);
        checkAndRecordVitalLocations(nx, nz, stats.wRank, ev.destY);
        saveState();
        return {
          ok: true, moved: true,
          stepPath: [{ x: nx, y: ev.destY, z: nz, absX: nx, absZ: nz, subY: ev.destY, posture: ev.nextPosture, inWater: false, inSpring: false, rotY: swimRotY, stepKind: 'land_from_water', diffSub: ev.destY - pos.y, horizSteps: 1, splash: false }],
          energyCost: 4, motionHint: 'scramble_climb',
          actionLabel: `🏖️ 海から${dName}の岸へ上がった`,
          physicalResult: `海から${dName}の岸へ上陸した`,
          physicalResultEn: `LAND_OK:${dEn}->(${nx},${ev.destY},${nz})`
        };
      }
      const nextSeaY = VW.CONST.SEA_SURFACE_Y - (AE.state.diveDepth || 0);
      const nextSeaPosture = AE.state.diveDepth > 0 ? 'dive' : 'swim';
      applyPosToRobot(nx, nextSeaY, nz, nextSeaPosture);
      saveState();
      return {
        ok: true, moved: true,
        stepPath: [{ x: nx, y: nextSeaY, z: nz, absX: nx, absZ: nz, subY: nextSeaY, posture: nextSeaPosture, inWater: true, inSpring: false, rotY: swimRotY, stepKind: 'swim', diffSub: 0, horizSteps: 1, splash: false }],
        energyCost: 4, thirstCost: 1, hungerCost: 1, motionHint: nextSeaPosture,
        actionLabel: `🏊 ${dName}へ1分割泳いだ`,
        physicalResult: `${dName}へ1分割泳いだ`,
        physicalResultEn: `SWIM_OK:${dEn}->(${nx},${nextSeaY},${nz})`
      };
    }

    // 3. posture（看板が目の前の look 時はそのまま確認＆消滅）
    if (action === 'posture') {
      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🏊 水中では姿勢を変えられなかった', physicalResult: '水中のため姿勢切替不可', physicalResultEn: 'POSTURE_FAIL:IN_SEA' };
      }
      if (target === 'crouch' || target === 'crawl') {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'crawl';
        return { ok: true, energyCost: 1, motionHint: 'crawl', actionLabel: '🧎 しゃがみ姿勢になった', physicalResult: 'しゃがみ姿勢になった', physicalResultEn: 'POSTURE_OK:crawl' };
      }
      if (target === 'stand') {
        const clear = VW.getCeilingClearance(pos.x, pos.y, pos.z, stats.wRank);
        if (clear < stats.standH) return { ok: false, motionHint: 'crawl', actionLabel: '🚫 天井が低く立てなかった', physicalResult: `頭上の空き${clear}段で立ち上がれず`, physicalResultEn: `POSTURE_FAIL:CEIL_LOW(${clear})` };
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'stand';
        return { ok: true, energyCost: 1, motionHint: 'stand', actionLabel: '🧍 立ち上がった', physicalResult: '立ち上がった', physicalResultEn: 'POSTURE_OK:stand' };
      }
      if (target === 'sit') {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'sit';
        return { ok: true, energyCost: 0, motionHint: 'sit', actionLabel: '🪑 座った', physicalResult: 'その場に座った', physicalResultEn: 'POSTURE_OK:sit' };
      }
      if (target === 'jump') {
        const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
        const clear = VW.getCeilingClearance(pos.x, pos.y, pos.z, stats.wRank);
        if (clear <= stats.bodyHeight) return { ok: false, motionHint: 'idle', actionLabel: '🚫 天井がつかえジャンプ不可', physicalResult: '頭上余裕なしでジャンプ不可', physicalResultEn: 'JUMP_FAIL:CEIL_BLOCKED' };
        if (dx !== 0 || dz !== 0) {
          const ev = evaluateStepTarget(pos.x + dx, pos.z + dz, pos.y, 'stand', stats, 1);
          if (ev.ok && !ev.waterfallGameOver) {
            AE.state.inWater = Boolean(ev.enterWater);
            AE.state.onBuilding = Boolean(ev.onBuilding);
            const jRot = Math.atan2(dx, dz);
            const jDiff = ev.destY - pos.y;
            const jKind = ev.enterWater ? 'enter_water' : 'jump_step';
            const jSplash = ev.enterWater && (jDiff < 0);
            const jDmg = jSplash ? computeWaterFallDamage(-jDiff, stats) : 0;
            const jFul = jSplash ? 1 : 0;
            applyPosToRobot(pos.x + dx, ev.destY, pos.z + dz, ev.nextPosture);
            checkAndRecordVitalLocations(pos.x + dx, pos.z + dz, stats.wRank, ev.destY);
            saveState();
            const dmgText = jDmg > 0 ? `（水軽減落下ダメージ-${jDmg}）` : '';
            return {
              ok: true, moved: true, fallDamage: jDmg, fulfillmentGain: jFul,
              stepPath: [{ x: pos.x + dx, y: ev.destY, z: pos.z + dz, absX: pos.x + dx, absZ: pos.z + dz, subY: ev.destY, posture: ev.nextPosture, inWater: Boolean(ev.enterWater), inSpring: false, rotY: jRot, stepKind: jKind, diffSub: jDiff, horizSteps: 1, splash: jSplash }],
              energyCost: 5, thirstCost: 1, motionHint: 'jump',
              actionLabel: jSplash ? `💦 ${dName}へジャンプ飛び込み${dmgText}` : `🦘 ${dName}へジャンプした`,
              physicalResult: jSplash ? `${dName}の海へ飛び込み水しぶきが上がった${dmgText}` : `${dName}へ1分割ジャンプした`,
              physicalResultEn: `JUMP_OK:${dEn}->(${pos.x + dx},${ev.destY},${pos.z + dz})${jDmg > 0 ? ` DMG:-${jDmg}` : ''}`
            };
          }
        }
        return { ok: true, energyCost: 4, motionHint: 'jump', actionLabel: '🦘 その場でジャンプした', physicalResult: 'その場でジャンプした', physicalResultEn: 'JUMP_OK:IN_PLACE' };
      }

      // look 実行時、看板が距離1以内にありその方向を向いていれば確認＆消滅
      const nearSign = findReachableSign(pos, stats);
      if (nearSign) {
        const sDirEn = dirJaToEn(VW.getDirNameBetween(pos.x, pos.z, stats.wRank, nearSign.x, nearSign.z, 1));
        if (sDirEn === dEn || sDirEn === 'HERE') {
          return readAndVanishSign(nearSign, pos, stats);
        }
      }
      return { ok: true, energyCost: 0, motionHint: 'look', actionLabel: `👀 ${dName}を見渡した`, physicalResult: `${dName}を見渡した`, physicalResultEn: `LOOK_OK:${dEn}` };
    }

    // 4. dig
    if (action === 'dig') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      const maxDig = (Number.isFinite(reqCountRaw) && reqCountRaw > 0)
        ? Math.max(1, Math.min(stats.digQuota, Math.floor(reqCountRaw)))
        : stats.digQuota;

      let primaryMode = 'front';
      if (target === 'under') primaryMode = 'under';
      else if (target === 'up') primaryMode = 'up';
      else if (target === 'down') primaryMode = 'down';
      const modeOrder = (primaryMode === 'front') ? ['front', 'down'] : [primaryMode];

      let hitProtected = false, hitBuilding = false, hitSpring = false, hitSign = false;
      let dugCount = 0, overheadDugCount = 0;
      let baggedCount = 0, scatteredCount = 0, droppedBackCount = 0;
      let gemsBagged = 0, gemsDropped = 0;
      let usedMode = primaryMode;
      const dugSoils = [];

      const runDigPass = (modeName) => {
        const candidates = buildDigCandidates(modeName, pos.x, pos.y, pos.z, dx, dz, stats);
        let dugInPass = 0;
        while (dugCount < maxDig) {
          let picked = null;
          for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i];
            if (c.done) continue;
            const blk = VW.get(c.x, c.y, c.z);
            if (blk === B.AIR) { c.done = true; continue; }
            if (blk === B.SIGN) { hitSign = true; c.done = true; continue; }
            if (blk === B.BUILDING) { hitBuilding = true; c.done = true; continue; }
            if (blk === B.SPRING) { hitSpring = true; c.done = true; continue; }
            if (!VW.isDiggable(c.x, c.y, c.z)) { hitProtected = true; c.done = true; continue; }
            if (!VW.isExposed(c.x, c.y, c.z)) continue;
            picked = c;
            break;
          }
          if (!picked) break;
          picked.done = true;
          const prevBlk = VW.get(picked.x, picked.y, picked.z);
          VW.set(picked.x, picked.y, picked.z, B.AIR);
          if (picked.isOverhead) overheadDugCount++;

          if (prevBlk === B.GEM) {
            if (AE.state.bag.length < stats.carryCap) {
              AE.state.bag.push('gem');
              gemsBagged++;
            } else {
              const fy = VW.findFloorBelowCell(picked.x, picked.y + 1, picked.z);
              VW.addItem('gem', picked.x, fy, picked.z, 1);
              gemsDropped++;
            }
          } else {
            dugSoils.push({ x: picked.x, y: picked.y, z: picked.z });
          }
          dugCount++;
          dugInPass++;
        }
        return dugInPass;
      };

      for (let m = 0; m < modeOrder.length && dugCount === 0; m++) {
        if (runDigPass(modeOrder[m]) > 0) usedMode = modeOrder[m];
      }

      if (dugCount === 0) {
        const modeJa = primaryMode === 'under' ? '真下' : (primaryMode === 'up' ? '真上' : `${dName}の正面`);
        const reason = hitSign
          ? `${modeJa}は看板のため掘れない（readで確認できる）`
          : (hitBuilding
            ? `${modeJa}は施設があり掘れない`
            : (hitSpring ? `${modeJa}は設置湧き水で直接は掘れない`
              : (hitProtected ? `${modeJa}は保護壁・岩盤で掘れない` : `${modeJa}(リーチ${stats.digReach}分割)に手が届くブロックがない`)));
        const reasonEn = hitSign ? 'SIGN(USE_READ)' : (hitBuilding ? 'BUILDING' : (hitSpring ? 'SPRING' : (hitProtected ? 'PROTECTED' : 'NO_BLOCK_IN_REACH')));
        return {
          ok: false, motionHint: 'dig',
          actionLabel: `✋ ${modeJa}は掘れなかった`,
          physicalResult: reason,
          physicalResultEn: `DIG_FAIL:${primaryMode}(${reasonEn})`
        };
      }

      const collapsedSprings = VW.checkAndCollapseSprings();
      if (collapsedSprings > 0) pruneCollapsedSpringsFromNotebook();

      let digDropSub = 0, underFallDmg = 0;
      const stepPath = [];
      let curY = pos.y;

      if (!AE.state.inWater) {
        const newFloorY = VW.findFootprintFloorBelow(pos.x, pos.y, pos.z, stats.wRank);
        if (newFloorY < pos.y) {
          digDropSub = pos.y - newFloorY;
          curY = newFloorY;
          underFallDmg = computeUnderDigFallDamage(digDropSub, stats);

          const curPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
          const clear = VW.getCeilingClearance(pos.x, newFloorY, pos.z, stats.wRank);
          let nextPosture = (curPosture === 'sit') ? 'stand' : curPosture;
          if (nextPosture === 'stand' && clear < stats.standH && clear >= stats.crawlH) nextPosture = 'crawl';

          AE.state.onBuilding = VW.isOnBuildingRoof(pos.x, newFloorY, pos.z, stats.wRank);
          applyPosToRobot(pos.x, newFloorY, pos.z, nextPosture);
          stepPath.push({
            x: pos.x, y: newFloorY, z: pos.z, absX: pos.x, absZ: pos.z, subY: newFloorY,
            posture: nextPosture, inWater: false, inSpring: false,
            rotY: (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : 0,
            stepKind: underFallDmg > 0 ? 'high_drop' : 'safe_drop', diffSub: -digDropSub, horizSteps: 0, splash: false
          });
        }
      }

      dugSoils.forEach(t => {
        const spot = findScatterLandingSpot(t.x, t.z, pos.x, curY, pos.z, stats);
        if (spot) {
          VW.set(spot.x, spot.y, spot.z, B.LOOSE_SOIL);
          scatteredCount++;
        } else if (AE.state.bag.length < stats.carryCap) {
          AE.state.bag.push('soil');
          baggedCount++;
        } else {
          const fy = VW.findFloorBelowCell(t.x, Math.max(t.y, curY) + 1, t.z);
          if (VW.inBounds(t.x, fy, t.z) && !VW.isSolid(t.x, fy, t.z)) {
            VW.set(t.x, fy, t.z, B.LOOSE_SOIL);
            droppedBackCount++;
          }
        }
      });

      settleFloatingWorldItems();
      const overheadDmg = computeOverheadDigDamage(overheadDugCount, stats);
      const totalDigDamage = underFallDmg + overheadDmg;
      saveState();

      const modeLabel = usedMode === 'under' ? '真下' : (usedMode === 'up' ? '真上' : dName);
      const notes = [], enNotes = [`DIG_OK:${usedMode}(${dEn})*${dugCount}`];
      if (gemsBagged > 0) { notes.push(`💎宝石×${gemsBagged}を掘り出して手持ちへ入れた`); enNotes.push(`gem+${gemsBagged}(bag)`); }
      if (gemsDropped > 0) { notes.push(`💎宝石×${gemsDropped}を掘り出した(満杯で足元へ)`); enNotes.push(`gem+${gemsDropped}(drop)`); }
      if (scatteredCount > 0) { notes.push(`土${scatteredCount}個が周囲へ散らばった`); enNotes.push(`looseSoil+${scatteredCount}`); }
      if (baggedCount > 0) { notes.push(`土${baggedCount}個を手持ちへ入れた`); enNotes.push(`soil+${baggedCount}(bag)`); }
      if (droppedBackCount > 0) { notes.push(`土${droppedBackCount}個が足元に残った`); enNotes.push(`soilDrop+${droppedBackCount}`); }
      if (collapsedSprings > 0) { notes.push(`設置湧き水×${collapsedSprings}が崩壊消滅した`); enNotes.push(`SPRING_COLLAPSED*${collapsedSprings}`); }

      const eventNotes = [];
      if (digDropSub > 0) {
        eventNotes.push(underFallDmg > 0 ? `足場が抜けて${digDropSub}段落下(ダメージ-${underFallDmg})` : `足場が抜けて${digDropSub}段下へ降りた(無傷)`);
        enNotes.push(`DROP:-${digDropSub}`);
      }
      if (totalDigDamage > 0) enNotes.push(`DMG:-${totalDigDamage}`);
      if (overheadDmg > 0) eventNotes.push(`真上の土${overheadDugCount}個をかぶった(ダメージ-${overheadDmg})`);
      const extraText = eventNotes.length ? `・${eventNotes.join('・')}` : '';

      const gemFulfill = (gemsBagged + gemsDropped) * 10;
      const headIcon = (gemsBagged + gemsDropped) > 0 ? '💎' : '✋';
      return {
        ok: true, moved: digDropSub > 0, stepPath, fallDamage: totalDigDamage, fulfillmentGain: gemFulfill,
        energyCost: dugCount >= 10 ? 7 : (dugCount >= 4 ? 5 : 4),
        thirstCost: dugCount >= 10 ? 3 : 2,
        hungerCost: dugCount >= 10 ? 3 : 2,
        motionHint: totalDigDamage > 0 ? 'struggle' : ((gemsBagged + gemsDropped) > 0 ? 'joy' : 'dig'),
        actionLabel: `${headIcon} ${modeLabel}を${dugCount}分割掘った${(gemsBagged + gemsDropped) > 0 ? `(💎宝石×${gemsBagged + gemsDropped})` : ''}${collapsedSprings > 0 ? '(湧き水崩壊)' : ''}${extraText}`,
        physicalResult: `${modeLabel}を素手で${dugCount}分割掘り、${notes.join('・')}${extraText}`,
        physicalResultEn: enNotes.join(' ')
      };
    }

    // 5. place
    if (action === 'place') {
      let placeIdx = -1;
      if (target === 'spring' || target === 'spring_item') {
        placeIdx = AE.state.bag.findIndex(id => id === 'spring_item');
      } else if (target === 'water' || target === 'water_bottle') {
        placeIdx = AE.state.bag.findIndex(id => id === 'water_bottle');
      } else if (target && target !== 'none' && target !== 'front' && ITEM_TAGS[target]) {
        placeIdx = AE.state.bag.findIndex(id => id === target && hasTag(id, '置ける'));
      }
      if (placeIdx < 0) placeIdx = AE.state.bag.findIndex(id => hasTag(id, '積める'));
      if (placeIdx < 0) placeIdx = AE.state.bag.findIndex(id => hasTag(id, '置ける'));
      if (placeIdx < 0) {
        return { ok: false, motionHint: 'idle', actionLabel: '🟫 置けるものを持っていない', physicalResult: '手元に置ける土やアイテムなし', physicalResultEn: 'PLACE_FAIL:NO_ITEM' };
      }

      const itemId = AE.state.bag[placeIdx];
      const meta = ITEM_TAGS[itemId] || { name: itemId, en: itemId };
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 1);
      const edge = VW.getFrontEdgeOffset(dx, dz, stats.wRank);
      const tx = pos.x + edge.ox, tz = pos.z + edge.oz;

      if (!VW.isLandXZ(tx, tz)) {
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${dName}は海のため置けず`, physicalResult: `${dName}は海の上で置けず`, physicalResultEn: `PLACE_FAIL:${dEn}_SEA` };
      }

      const floorY = VW.findFloorBelowCell(tx, pos.y + stats.digReach + 1, tz);
      if (!VW.inBounds(tx, floorY, tz) || VW.isSolid(tx, floorY, tz)) {
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${dName}は塞がっていて置けず`, physicalResult: `${dName}は壁で塞がっていて置けず`, physicalResultEn: `PLACE_FAIL:${dEn}_BLOCKED` };
      }

      if (itemId === 'spring_item') {
        const belowBlk = VW.get(tx, floorY - 1, tz);
        if (belowBlk === B.AIR || belowBlk === B.SPRING) {
          return { ok: false, motionHint: 'idle', actionLabel: '⛲ 足場がなく湧き水を設置できず', physicalResult: '真下に足場がないため湧き水を設置できなかった', physicalResultEn: 'PLACE_FAIL:NO_SUPPORT_FOR_SPRING' };
        }
        AE.state.bag.splice(placeIdx, 1);
        VW.set(tx, floorY, tz, B.SPRING);
        checkAndRecordVitalLocations(pos.x, pos.z, stats.wRank, pos.y);
        saveState();
        return {
          ok: true, energyCost: 2, fulfillmentGain: 12, motionHint: 'joy',
          actionLabel: `⛲ ${dName}(${tx},${floorY},${tz})へ湧き水(1×1×1)を設置した！`,
          physicalResult: `${dName}の座標(${tx},${floorY},${tz})へ1×1×1湧き水を設置した`,
          physicalResultEn: `PLACE_SPRING_OK:(${tx},${floorY},${tz})`
        };
      }

      if (itemId === 'soil') {
        if (VW.isSpringBlock(tx, floorY - 1, tz)) {
          return { ok: false, motionHint: 'idle', actionLabel: '🟫 湧き水の上には土を積めず', physicalResult: '湧き水の上には土を積めなかった', physicalResultEn: 'PLACE_FAIL:ON_SPRING' };
        }
        const curStack = countLooseSoilStackAt(tx, floorY, tz);
        if (curStack >= stats.maxStackHeight) {
          return { ok: false, motionHint: 'idle', actionLabel: `🟫 積み上限(${stats.maxStackHeight}段)`, physicalResult: `${dName}は積み上限(${stats.maxStackHeight}段)で置けず`, physicalResultEn: `PLACE_FAIL:STACK_MAX(${stats.maxStackHeight})` };
        }
        AE.state.bag.splice(placeIdx, 1);
        VW.set(tx, floorY, tz, B.LOOSE_SOIL);
        saveState();
        const heightNow = curStack + 1;
        return {
          ok: true, energyCost: 2, motionHint: 'place',
          actionLabel: `🟫 ${dName}へ${meta.name}を積んだ(計${heightNow}段)`,
          physicalResult: `${dName}へ${meta.name}を積んだ(計${heightNow}段)`,
          physicalResultEn: `PLACE_OK:soil@${dEn}(h:${heightNow})`
        };
      }

      AE.state.bag.splice(placeIdx, 1);
      VW.addItem(itemId, tx, floorY, tz, 1);
      saveState();
      return {
        ok: true, energyCost: 2, motionHint: 'place',
        actionLabel: `🟫 ${dName}へ${meta.name}を置いた`,
        physicalResult: `${dName}へ${meta.name}を置いた`,
        physicalResultEn: `PLACE_OK:${meta.en}@${dEn}`
      };
    }

    // 6. pickup
    if (action === 'pickup') {
      if (AE.state.bag.length >= stats.carryCap) {
        return {
          ok: false, motionHint: 'idle',
          actionLabel: `🤲 持ち運び上限(${stats.carryCap}個)`,
          physicalResult: `持ち運び上限(${stats.carryCap}個)で拾えず`,
          physicalResultEn: `PICKUP_FAIL:BAG_FULL(${AE.state.bag.length}/${stats.carryCap})`
        };
      }
      for (let i = VW.items.length - 1; i >= 0; i--) {
        const it = VW.items[i];
        if (!it || it.count <= 0 || !hasTag(it.id, '持てる')) continue;
        if (VW.getEdgeDist(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1 && Math.abs(it.y - pos.y) <= stats.hRank + 1) {
          if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = VW.getAngleBetween(pos.x, pos.z, stats.wRank, it.x, it.z, 1);
          const itemId = it.id;
          VW.removeItemAt(i, 1);
          AE.state.bag.push(itemId);
          saveState();
          const meta = ITEM_TAGS[itemId] || { name: itemId, en: itemId };
          return {
            ok: true, energyCost: 1, motionHint: 'pickup',
            actionLabel: `🤲 ${meta.name}を拾った(${AE.state.bag.length}/${stats.carryCap})`,
            physicalResult: `${meta.name}を拾った(${AE.state.bag.length}/${stats.carryCap})`,
            physicalResultEn: `PICKUP_OK:${meta.en}(bag:${AE.state.bag.length}/${stats.carryCap})`
          };
        }
      }
      const { minOff, maxOff } = VW.getFootprintBounds(stats.wRank);
      for (let ox = minOff - 1; ox <= maxOff + 1; ox++) {
        for (let oz = minOff - 1; oz <= maxOff + 1; oz++) {
          const tx = pos.x + ox, tz = pos.z + oz;
          if (!VW.isLandXZ(tx, tz)) continue;
          for (let y = pos.y + Math.max(2, stats.digReach); y >= pos.y - 1; y--) {
            if (VW.isLooseSoil(tx, y, tz) && !VW.isSolid(tx, y + 1, tz)) {
              if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = VW.getAngleBetween(pos.x, pos.z, stats.wRank, tx, tz, 1);
              VW.set(tx, y, tz, B.AIR);
              AE.state.bag.push('soil');
              const collapsed = VW.checkAndCollapseSprings();
              if (collapsed > 0) pruneCollapsedSpringsFromNotebook();
              settleFloatingWorldItems();
              saveState();
              return {
                ok: true, energyCost: 1, motionHint: 'pickup',
                actionLabel: `🤲 散らばり土を拾った(${AE.state.bag.length}/${stats.carryCap})${collapsed > 0 ? '(湧き水崩壊)' : ''}`,
                physicalResult: `散らばり土を1個拾った(${AE.state.bag.length}/${stats.carryCap})`,
                physicalResultEn: `PICKUP_OK:soil(bag:${AE.state.bag.length}/${stats.carryCap})${collapsed > 0 ? ' SPRING_COLLAPSED' : ''}`
              };
            }
          }
        }
      }
      return { ok: false, motionHint: 'idle', actionLabel: '🤲 距離1分割に拾える物なし', physicalResult: '距離1分割以内に拾える物なし', physicalResultEn: 'PICKUP_FAIL:NONE_IN_RANGE' };
    }

    // 7. throw / push
    if (action === 'throw' || action === 'push') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 1);
      if (action === 'throw') {
        const throwIdx = AE.state.bag.findIndex(id => hasTag(id, '投げられる'));
        if (throwIdx < 0) return { ok: false, motionHint: 'idle', actionLabel: '🎯 投げる物なし', physicalResult: '投げられる物なし', physicalResultEn: 'THROW_FAIL:NO_ITEM' };
        const itemId = AE.state.bag.splice(throwIdx, 1)[0];
        const meta = ITEM_TAGS[itemId] || { name: itemId, en: itemId };
        let lx = pos.x, lz = pos.z;
        for (let step = 1; step <= stats.throwMaxDist; step++) {
          const tx = pos.x + dx * step, tz = pos.z + dz * step;
          if (!VW.isLandXZ(tx, tz) && !VW.isSeaXZ(tx, tz)) break;
          if (VW.isLandXZ(tx, tz) && VW.isSolid(tx, pos.y + 1, tz)) break;
          lx = tx; lz = tz;
        }
        if (VW.isLandXZ(lx, lz)) {
          const fy = VW.findFloorBelowCell(lx, pos.y + 2, lz);
          if (VW.inBounds(lx, fy, lz) && !VW.isSolid(lx, fy, lz) && !VW.isSpringBlock(lx, fy - 1, lz)) {
            if (itemId === 'soil') VW.set(lx, fy, lz, B.LOOSE_SOIL);
            else VW.addItem(itemId, lx, fy, lz, 1);
          }
        }
        saveState();
        return { ok: true, energyCost: 4, thirstCost: 1, motionHint: 'throw', actionLabel: `🎯 ${dName}へ${meta.name}を投げた`, physicalResult: `${meta.name}を${dName}へ投げた`, physicalResultEn: `THROW_OK:${meta.en}->${dEn}` };
      }

      const edge = VW.getFrontEdgeOffset(dx, dz, stats.wRank);
      const px = pos.x + edge.ox, pz = pos.z + edge.oz;
      let targetY = null;
      for (let y = pos.y + Math.max(1, stats.digReach); y >= pos.y; y--) {
        if (VW.isLooseSoil(px, y, pz)) { targetY = y; break; }
      }
      if (targetY !== null) {
        const nx = px + dx, nz = pz + dz;
        VW.set(px, targetY, pz, B.AIR);
        const collapsed = VW.checkAndCollapseSprings();
        if (collapsed > 0) pruneCollapsedSpringsFromNotebook();
        if (VW.isLandXZ(nx, nz) && !VW.isSolid(nx, targetY, nz)) {
          const fy = VW.findFloorBelowCell(nx, targetY + 1, nz);
          if (VW.inBounds(nx, fy, nz) && !VW.isSolid(nx, fy, nz) && !VW.isSpringBlock(nx, fy - 1, nz)) {
            VW.set(nx, fy, nz, B.LOOSE_SOIL);
            settleFloatingWorldItems();
            saveState();
            return { ok: true, energyCost: 3, motionHint: 'push', actionLabel: `🦵 ${dName}の土を押した`, physicalResult: `${dName}の土を1分割押し動かした`, physicalResultEn: `PUSH_OK:${dEn}` };
          }
        }
        settleFloatingWorldItems();
        saveState();
        return { ok: true, energyCost: 4, motionHint: 'push', actionLabel: `🦵 ${dName}の積み土を蹴り崩した`, physicalResult: `${dName}の積み土を1個蹴り崩した`, physicalResultEn: `PUSH_BREAK_OK:${dEn}` };
      }
      return { ok: false, motionHint: 'push', actionLabel: `🦵 ${dName}に押せる物なし`, physicalResult: `${dName}に押せる土なし`, physicalResultEn: `PUSH_FAIL:NONE@${dEn}` };
    }

    // 8. eat（おにぎり：空腹+50回復）
    if (action === 'eat') {
      const eatIdx = AE.state.bag.findIndex(id => hasTag(id, '食べられる'));
      if (eatIdx >= 0) {
        const itemId = AE.state.bag.splice(eatIdx, 1)[0];
        const meta = ITEM_TAGS[itemId] || { name: itemId, en: itemId };
        saveState();
        return {
          ok: true, energyCost: 0, hungerGain: CONST.ONIGIRI_RECOVERY, healthGain: 0, fulfillmentGain: 6, motionHint: 'eat',
          actionLabel: `🍙 ${meta.name}を食べた(空腹+${CONST.ONIGIRI_RECOVERY})`,
          physicalResult: `${meta.name}を食べて空腹+${CONST.ONIGIRI_RECOVERY}回復した`,
          physicalResultEn: `EAT_OK:${meta.en}(Satiety+${CONST.ONIGIRI_RECOVERY})`
        };
      }
      for (let i = VW.items.length - 1; i >= 0; i--) {
        const it = VW.items[i];
        if (!it || it.count <= 0 || !hasTag(it.id, '食べられる')) continue;
        if (!AE.state.inWater && VW.getEdgeDist(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1 && Math.abs(it.y - pos.y) <= stats.hRank + 1) {
          if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = VW.getAngleBetween(pos.x, pos.z, stats.wRank, it.x, it.z, 1);
          const meta = ITEM_TAGS[it.id] || { name: it.id, en: it.id };
          VW.removeItemAt(i, 1);
          saveState();
          return {
            ok: true, energyCost: 0, hungerGain: CONST.ONIGIRI_RECOVERY, healthGain: 0, fulfillmentGain: 6, motionHint: 'eat',
            actionLabel: `🍙 足元の${meta.name}を食べた(空腹+${CONST.ONIGIRI_RECOVERY})`,
            physicalResult: `足元の${meta.name}を食べて空腹+${CONST.ONIGIRI_RECOVERY}回復した`,
            physicalResultEn: `EAT_OK:${meta.en}(Satiety+${CONST.ONIGIRI_RECOVERY})`
          };
        }
      }
      return {
        ok: false, motionHint: 'idle',
        actionLabel: '🍽️ 食べられる物なし',
        physicalResult: '手元・距離1分割におにぎりなし',
        physicalResultEn: 'EAT_FAIL:NO_ONIGIRI'
      };
    }

    // 9. drink（設置湧き水:+100・何度でも可 / ペットボトル:+50 / 水分100時は不可）
    if (action === 'drink') {
      if (lifeObj && Number.isFinite(lifeObj.thirst) && Math.round(lifeObj.thirst) >= CONST.DRINK_FULL_THRESHOLD) {
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '💧 水分が満タン(100)のため飲めず',
          physicalResult: '水分が100（満タン）のため飲めなかった',
          physicalResultEn: 'DRINK_FAIL:HYDRATION_100_FULL'
        };
      }

      const wantBottle = (target === 'water' || target === 'water_bottle');
      const nearSpring = !AE.state.inWater ? findReachablePlacedSpring(pos, stats) : null;
      const bottleIdx = AE.state.bag.indexOf('water_bottle');

      if (nearSpring && !(wantBottle && bottleIdx >= 0)) {
        if (typeof ROBOT !== 'undefined' && ROBOT) {
          ROBOT.rotY = VW.getAngleBetween(pos.x, pos.z, stats.wRank, nearSpring.x, nearSpring.z, 1);
        }
        checkAndRecordVitalLocations(pos.x, pos.z, stats.wRank, pos.y);
        return {
          ok: true, energyCost: 0, thirstGain: CONST.SPRING_RECOVERY, healthGain: 0, fulfillmentGain: 5, motionHint: 'drink',
          actionLabel: `⛲ 設置湧き水を飲んだ(水分+${CONST.SPRING_RECOVERY})`,
          physicalResult: `設置した湧き水を飲み水分が全回復(+${CONST.SPRING_RECOVERY})した`,
          physicalResultEn: `DRINK_OK:PLACED_SPRING(Hydration+${CONST.SPRING_RECOVERY})`
        };
      }

      if (bottleIdx >= 0) {
        AE.state.bag.splice(bottleIdx, 1);
        saveState();
        return {
          ok: true, energyCost: 0, thirstGain: CONST.WATER_BOTTLE_RECOVERY, healthGain: 0, fulfillmentGain: 4, motionHint: 'drink',
          actionLabel: `💧 ペットボトルの水を飲んだ(水分+${CONST.WATER_BOTTLE_RECOVERY})`,
          physicalResult: `ペットボトルの水を1本飲み水分+${CONST.WATER_BOTTLE_RECOVERY}回復した`,
          physicalResultEn: `DRINK_OK:water_bottle(Hydration+${CONST.WATER_BOTTLE_RECOVERY})`
        };
      }

      if (!AE.state.inWater) {
        for (let i = VW.items.length - 1; i >= 0; i--) {
          const it = VW.items[i];
          if (!it || it.count <= 0 || it.id !== 'water_bottle') continue;
          if (VW.getEdgeDist(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1 && Math.abs(it.y - pos.y) <= stats.hRank + 1) {
            if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = VW.getAngleBetween(pos.x, pos.z, stats.wRank, it.x, it.z, 1);
            VW.removeItemAt(i, 1);
            saveState();
            return {
              ok: true, energyCost: 0, thirstGain: CONST.WATER_BOTTLE_RECOVERY, healthGain: 0, fulfillmentGain: 4, motionHint: 'drink',
              actionLabel: `💧 足元のペットボトルの水を飲んだ(水分+${CONST.WATER_BOTTLE_RECOVERY})`,
              physicalResult: `足元のペットボトルの水を飲み水分+${CONST.WATER_BOTTLE_RECOVERY}回復した`,
              physicalResultEn: `DRINK_OK:water_bottle(Hydration+${CONST.WATER_BOTTLE_RECOVERY})`
            };
          }
        }
      }

      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🧂 海水はしょっぱくて飲めず', physicalResult: '海水は飲めない', physicalResultEn: 'DRINK_FAIL:SALTWATER' };
      }
      return {
        ok: false, motionHint: 'idle',
        actionLabel: '💧 飲める水がない',
        physicalResult: 'ペットボトルの水も近くの設置湧き水もなかった',
        physicalResultEn: 'DRINK_FAIL:NO_WATER_OR_SPRING'
      };
    }

    // 10. rest（体力90以上かつ元気90以上では不可）
    if (action === 'rest') {
      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🏊 海中では眠れず', physicalResult: '水中のため睡眠不可', physicalResultEn: 'REST_FAIL:IN_SEA' };
      }
      const hpNow = lifeObj && Number.isFinite(lifeObj.health) ? Math.round(lifeObj.health) : 100;
      const stNow = lifeObj && Number.isFinite(lifeObj.energy) ? Math.round(lifeObj.energy) : 100;
      if (hpNow >= CONST.REST_FULL_THRESHOLD && stNow >= CONST.REST_FULL_THRESHOLD) {
        AE.state.sleepTurnsLeft = 0;
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '⚡ 体力・元気ともに十分なため眠れず',
          physicalResult: `体力(${hpNow})と元気(${stNow})がどちらも${CONST.REST_FULL_THRESHOLD}以上のため眠れなかった`,
          physicalResultEn: `REST_FAIL:ALREADY_FULL(HP:${hpNow},Stamina:${stNow})`
        };
      }
      const startingNew = (AE.state.sleepTurnsLeft || 0) <= 0;
      AE.state.sleepTurnsLeft = startingNew ? (CONST.DEFAULT_SLEEP_TURNS - 1) : Math.max(0, AE.state.sleepTurnsLeft - 1);
      saveState();
      const progressNum = CONST.DEFAULT_SLEEP_TURNS - AE.state.sleepTurnsLeft;
      const doneNote = AE.state.sleepTurnsLeft === 0 ? '(起床)' : `(${progressNum}/${CONST.DEFAULT_SLEEP_TURNS}T)`;
      return {
        ok: true, isRestTurn: true, isSleepingTurn: true,
        energyGain: stats.sleepEnergyGain, healthGain: stats.sleepHealthGain, fulfillmentGain: 0, motionHint: 'rest',
        actionLabel: `💤 眠って休んだ${doneNote}`,
        physicalResult: `休養・睡眠${doneNote}(元気+${stats.sleepEnergyGain}・体力+${stats.sleepHealthGain})`,
        physicalResultEn: `REST_OK(${progressNum}/${CONST.DEFAULT_SLEEP_TURNS}T,Stamina+${stats.sleepEnergyGain},HP+${stats.sleepHealthGain})`
      };
    }

    // 11. play
    return {
      ok: true, energyCost: 4, thirstCost: 1, hungerCost: 1, fulfillmentGain: 10, motionHint: 'play',
      actionLabel: '🎵 気ままに遊んだ',
      physicalResult: '気ままに遊んだ(充実+10)',
      physicalResultEn: 'PLAY_OK(Mood+10)'
    };
  }

  // --- 6ゲージ＆裏ゲージ更新・ゲームオーバー復帰（ゾーンON/OFF連動） ---
  function updateSixGaugesAndExp(lifeObj, actionRes) {
    if (!lifeObj) return;
    const stats = getBodyStats();
    if (!Number.isFinite(lifeObj.health))       lifeObj.health = 100;
    if (!Number.isFinite(lifeObj.thirst))       lifeObj.thirst = 100;
    if (!Number.isFinite(lifeObj.hunger))       lifeObj.hunger = 100;
    if (!Number.isFinite(lifeObj.energy))       lifeObj.energy = 100;
    if (!Number.isFinite(lifeObj.fulfillment))  lifeObj.fulfillment = 60;
    if (!Number.isFinite(lifeObj.expConfirmed)) lifeObj.expConfirmed = 0;
    if (!Number.isFinite(lifeObj.expToday))     lifeObj.expToday = 0;

    const expFatigueReduce = (lifeObj.expConfirmed + lifeObj.expToday) >= 50 ? 1 : 0;

    if (actionRes.isSleepingTurn) {
      lifeObj.thirst = Math.max(0, lifeObj.thirst - stats.sleepThirstDrain);
      lifeObj.hunger = Math.max(0, lifeObj.hunger - stats.sleepHungerDrain);
    } else {
      lifeObj.thirst = Math.max(0, lifeObj.thirst - stats.baseThirstDrain - (actionRes.thirstCost || 0));
      lifeObj.hunger = Math.max(0, lifeObj.hunger - stats.baseHungerDrain - (actionRes.hungerCost || 0));
      const actEnergyCost = Math.max(0, (actionRes.energyCost || 0) - expFatigueReduce);
      lifeObj.energy = Math.max(0, lifeObj.energy - stats.baseEnergyDrain - actEnergyCost);
    }

    lifeObj.energy      = Math.min(100, Math.max(0, lifeObj.energy + (actionRes.energyGain || 0)));
    lifeObj.thirst      = Math.min(100, Math.max(0, lifeObj.thirst + (actionRes.thirstGain || 0)));
    lifeObj.hunger      = Math.min(100, Math.max(0, lifeObj.hunger + (actionRes.hungerGain || 0)));
    lifeObj.fulfillment = Math.min(100, Math.max(0, lifeObj.fulfillment + (actionRes.fulfillmentGain || 0) - (actionRes.isSleepingTurn ? 0 : 1)));
    lifeObj.health      = Math.min(100, Math.max(0, lifeObj.health - (actionRes.fallDamage || 0) + (actionRes.healthGain || 0)));

    if (lifeObj.thirst <= 0 || lifeObj.hunger <= 0 || lifeObj.energy <= 0) {
      lifeObj.health = Math.max(0, lifeObj.health - stats.starveHealthDrain);
    }
    if ((actionRes.fallDamage || 0) > 0 && typeof window.triggerHealthDamageFlash === 'function') {
      window.triggerHealthDamageFlash();
    }

    const zoneEnabled = (typeof window.isZoneFeatureEnabled === 'function') ? window.isZoneFeatureEnabled() : false;
    lifeObj.isZone = Boolean(zoneEnabled && lifeObj.fulfillment >= 85);
    lifeObj.expToday += (actionRes.ok ? 2 : 1) + (lifeObj.isZone ? 1 : 0);

    if (lifeObj.health <= 0 && !actionRes.gameOver) {
      actionRes.gameOver = true;
      actionRes.gameOverReason = 'health_zero';
    }
  }

  function updateHiddenParamWithStreak(robotObj, fieldKey, isSuccess) {
    if (!robotObj) return;
    robotObj.hiddenParams = robotObj.hiddenParams || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
    robotObj.failStreaks  = robotObj.failStreaks  || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
    robotObj.failDebt     = robotObj.failDebt     || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };

    const k = fieldKey || 'adventure';
    const curVal = Number(robotObj.hiddenParams[k] || 0);
    const streak = Number(robotObj.failStreaks[k] || 0);
    const debt   = Number(robotObj.failDebt[k] || 0);

    if (isSuccess) {
      const gain = 2 + ((streak > 0 && streak <= 5) ? debt : 0);
      robotObj.failStreaks[k] = 0;
      robotObj.failDebt[k] = 0;
      robotObj.hiddenParams[k] = Math.min(100, Math.max(-100, curVal + gain));
    } else {
      const nextStreak = streak + 1;
      const loss = nextStreak <= 5 ? 1 : 2;
      robotObj.failStreaks[k] = nextStreak;
      robotObj.failDebt[k] = (nextStreak <= 5) ? (debt + loss) : 0;
      robotObj.hiddenParams[k] = Math.min(100, Math.max(-100, curVal - loss));
    }
  }

  function handleGameOverReset(robotObj, lifeObj) {
    if (lifeObj) {
      lifeObj.expToday = 0;
      lifeObj.health = 100; lifeObj.thirst = 100; lifeObj.hunger = 100;
      lifeObj.energy = 100; lifeObj.fulfillment = 50; lifeObj.isZone = false;
    }
    if (robotObj) {
      robotObj.hiddenParams = { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
      robotObj.failStreaks  = { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
      robotObj.failDebt     = { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
      robotObj.posture = 'stand';
      const VW = window.VoxelWorld;
      const spawnY = VW ? VW.findFloorBelowCell(2, 24, 2) : 0;
      robotObj.pos = { x: 2, y: spawnY, z: 2 };
    }
    AE.state.inWater = false; AE.state.inSpring = false; AE.state.onBuilding = false;
    AE.state.diveDepth = 0; AE.state.diveTurns = 0; AE.state.sleepTurnsLeft = 0;
    saveState();
  }

  AE.hasTag = hasTag;
  AE.dirJaToEn = dirJaToEn;
  AE.exportState = exportState;
  AE.importState = importState;
  AE.saveState = saveState;
  AE.loadState = loadState;
  AE.resetState = resetState;
  AE.computeMetabolismBySizeAvg = computeMetabolismBySizeAvg;
  AE.getBodyStats = getBodyStats;
  AE.computeArcHorizontalDist = computeArcHorizontalDist;
  AE.computeFallDamage = computeFallDamage;
  AE.computeUnderDigFallDamage = computeUnderDigFallDamage;
  AE.computeOverheadDigDamage = computeOverheadDigDamage;
  AE.computeWaterFallDamage = computeWaterFallDamage;
  AE.isAdventureMax200 = isAdventureMax200;
  AE.getRobotPos = getRobotPos;
  AE.getRobotAbsPos = getRobotAbsPos;
  AE.getRobotBaseSubY = getRobotBaseSubY;
  AE.getFootprintRect = (x, z, w) => window.VoxelWorld.getFootprintRect(x, z, w);
  AE.checkAndRecordVitalLocations = checkAndRecordVitalLocations;
  AE.addAiNotebookMemo = addAiNotebookMemo;
  AE.getNotebookSummaryData = getNotebookSummaryData;
  AE.getCameraVisionAndNotebookSummary = getCameraVisionAndNotebookSummary;
  AE.getNearestLandShoreInfo = getNearestLandShoreInfo;
  AE.getSurroundingsSummary = getSurroundingsSummary;
  AE.executeAction = executeAction;
  AE.updateSixGaugesAndExp = updateSixGaugesAndExp;
  AE.updateHiddenParamWithStreak = updateHiddenParamWithStreak;
  AE.handleGameOverReset = handleGameOverReset;
})();
