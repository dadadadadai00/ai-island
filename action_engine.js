// ============================================================================
// 【共通動作エンジン：action_engine.js】
// ・1分割ブロック（0.2単位）の外周フットプリント基準・辺隣接距離（dx + dz）
// ・カメラ視界検知（広角クリア／将来走る用の狭視野フック付・壁遮蔽レイ判定・完全無料）
// ・生命施設（湧き水・交換所）の到着時自動手帳記録＋AI自由手帳メモ（発見専用・重複＆行動ログ自動除外）
// ・海からの上陸浮力補正（水面のみ+1段：極小でも平地の岸へ上陸可、高い崖は実際段差を通知）
// ・横穴掘り時の上壁判定（横穴・上壁あり表示）
// ・放物線落下ルール・豆腐型建物屋根着地・掘削の体格差ルール・湧き水浅瀬＆水しぶき
// ・持ち物満杯時の pickup 不可表示・統合セーブ（exportState / importState）対応
// ============================================================================
(function initActionEngine() {
  const AE = window.ActionEngine = window.ActionEngine || {};

  const CONST = AE.CONST = {
    STORAGE_KEY: 'ais_island_action_state_v2',
    SUB_SIZE: 0.2,
    HEIGHT_RANK: { tiny: 1, small: 2, medium: 3, large: 4, giant: 5 },
    WIDTH_RANK:  { slim1: 1, slim2: 2, normal3: 3, fat4: 4, fat5: 5 },
    STAIR_MAX_BY_H: [0, 0, 1, 1, 2, 2],
    CRAWL_H_BY_H:   [0, 1, 1, 2, 2, 3],
    WATER_SURFACE_SUB_Y: -2,
    SEA_SWIM_MIN_ABS: -18,
    SEA_SWIM_MAX_ABS: 22,
    MAX_DIVE_TURNS: 3,
    DEFAULT_SLEEP_TURNS: 8,
    EXCHANGE_NEED_SOIL: 5,
    EXCHANGE_ROOF_HEIGHT_SUB: 2, // 交換所の豆腐型天板高さ（2分割＝0.40単位）
    DRINK_FULL_THRESHOLD: 90,    // 水分90以上はお腹タプタプでdrink不可
    MAX_AI_NOTEBOOK_MEMOS: 6     // AIが個性で自由に書き留める発見メモ上限
  };

  const ITEM_TAGS = AE.ITEM_TAGS = {
    soil:   { id: 'soil',   name: '土の塊',     tags: ['持てる', '置ける', '積める', '渡せる', '投げられる', '交換できる', '自然'] },
    apple:  { id: 'apple',  name: 'リンゴ',     tags: ['持てる', '置ける', '渡せる', '投げられる', '食べられる', '甘い'] },
    water:  { id: 'water',  name: '湧き水',     tags: ['飲める', '冷たい', '清潔'] },
    flower: { id: 'flower', name: 'パステル花', tags: ['持てる', '置ける', '渡せる', '投げられる', 'きれい'] },
    stone:  { id: 'stone',  name: '丸い石',     tags: ['持てる', '置ける', '渡せる', '投げられる', '硬い'] },
    wood:   { id: 'wood',   name: '流木',       tags: ['持てる', '置ける', '渡せる', '投げられる', '浮かぶ'] },
    oil:    { id: 'oil',    name: 'オイル',     tags: ['持てる', '置ける', '渡せる', '投げられる', 'すべる'] },
    grass:  { id: 'grass',  name: '草ブロック', tags: ['持てる', '置ける', '渡せる', '投げられる', '自然'] }
  };

  function hasTag(itemId, tag) {
    const meta = ITEM_TAGS[itemId];
    return Boolean(meta && Array.isArray(meta.tags) && meta.tags.includes(tag));
  }

  function createDefaultWorldState() {
    return {
      bag: [],
      dugCells: {},
      worldSubSoils: {},
      droppedItems: [],
      notebookLocations: {},
      aiNotebookMemos: [],
      inWater: false,
      inSpring: false,
      onBuildingId: '',
      diveDepth: 0,
      diveTurns: 0,
      sleepTurnsLeft: 0,
      exchangeSoilDeposited: 0
    };
  }

  AE.state = createDefaultWorldState();

  function exportState() {
    return JSON.parse(JSON.stringify(AE.state));
  }

  function importState(saved) {
    const base = createDefaultWorldState();
    if (saved && typeof saved === 'object') {
      AE.state = Object.assign(base, JSON.parse(JSON.stringify(saved)));
      if (!Array.isArray(AE.state.bag)) AE.state.bag = [];
      if (!Array.isArray(AE.state.droppedItems)) AE.state.droppedItems = [];
      if (!AE.state.dugCells || typeof AE.state.dugCells !== 'object') AE.state.dugCells = {};
      if (!AE.state.worldSubSoils || typeof AE.state.worldSubSoils !== 'object') AE.state.worldSubSoils = {};
      if (!AE.state.notebookLocations || typeof AE.state.notebookLocations !== 'object') AE.state.notebookLocations = {};
      if (!Array.isArray(AE.state.aiNotebookMemos)) AE.state.aiNotebookMemos = [];
      if (!Number.isFinite(AE.state.exchangeSoilDeposited)) AE.state.exchangeSoilDeposited = 0;
      AE.state.inSpring = Boolean(AE.state.inSpring);
      AE.state.onBuildingId = String(AE.state.onBuildingId || '');
    } else {
      AE.state = base;
    }
    syncDugCellsToChipMap();
  }

  function saveState() {
    try {
      const json = JSON.stringify(AE.state);
      if (typeof safeStorage !== 'undefined') safeStorage.setItem(CONST.STORAGE_KEY, json);
      else if (typeof localStorage !== 'undefined') localStorage.setItem(CONST.STORAGE_KEY, json);
    } catch (e) {}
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
      if (raw) {
        importState(JSON.parse(raw));
      } else {
        AE.state = createDefaultWorldState();
      }
    } catch (e) {
      AE.state = createDefaultWorldState();
    }
    syncDugCellsToChipMap();
  }

  function resetState() {
    AE.state = createDefaultWorldState();
    saveState();
  }

  // --- 障害物ラベル抽出（共通窓口） ---
  function extractObstacleShortLabel(obs) {
    if (!obs || !obs.blocked) return '';
    if (obs.shortLabel) return String(obs.shortLabel);
    const r = String(obs.reason || '');
    if (r.includes('交換所')) return '交換所';
    if (r.includes('湧き水')) return '湧き水';
    const m = r.match(/住人「([^」]+)」/);
    if (m && m[1]) return m[1];
    return '障害物';
  }

  function resolveHooks(hooks) {
    return Object.assign({}, window.ENTITY_HOOKS || {}, hooks || {});
  }

  // --- 座標・フットプリント外周距離ヘルパー ---
  function getCurAreaId() {
    return (typeof getCurrentAreaDef === 'function' && getCurrentAreaDef())
      ? getCurrentAreaDef().id : 'home';
  }
  function getMinUnderLv() { return (typeof AREA1_MIN_UNDER_LV !== 'undefined') ? AREA1_MIN_UNDER_LV : -4; }
  function getMinSubY() { return (getMinUnderLv() - 1) * 5; }

  function absToTile(absVal) {
    const n = Math.round(absVal);
    return { tile: Math.floor(n / 5), sub: ((n % 5) + 5) % 5 };
  }
  function subYToLvSy(totalSubY) {
    const n = Math.round(totalSubY);
    return { lv: Math.floor(n / 5) + 1, sy: ((n % 5) + 5) % 5 };
  }
  function floorSubYToRobotLv(floorSubY) {
    return Math.max(getMinUnderLv(), Math.floor((Math.round(floorSubY) - 1) / 5) + 1);
  }
  function isInsideLandAbs(absX, absZ) {
    return absX >= -10 && absX <= 14 && absZ >= -10 && absZ <= 14;
  }
  function isInsideSwimmableSeaAbs(absX, absZ) {
    return !isInsideLandAbs(absX, absZ)
      && absX >= CONST.SEA_SWIM_MIN_ABS && absX <= CONST.SEA_SWIM_MAX_ABS
      && absZ >= CONST.SEA_SWIM_MIN_ABS && absZ <= CONST.SEA_SWIM_MAX_ABS;
  }
  function isBeyondWaterfallEdgeAbs(absX, absZ) {
    return absX < CONST.SEA_SWIM_MIN_ABS || absX > CONST.SEA_SWIM_MAX_ABS
      || absZ < CONST.SEA_SWIM_MIN_ABS || absZ > CONST.SEA_SWIM_MAX_ABS;
  }

  function getFootprintBounds(wRank) {
    const w = Math.max(1, Math.min(5, Math.round(wRank || 1)));
    return { minOff: -Math.floor((w - 1) / 2), maxOff: Math.floor(w / 2) };
  }

  function getFootprintRect(absX, absZ, wRank) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    const minX = Math.round(absX) + minOff;
    const maxX = Math.round(absX) + maxOff;
    const minZ = Math.round(absZ) + minOff;
    const maxZ = Math.round(absZ) + maxOff;
    return {
      minX, maxX, minZ, maxZ,
      centerWX: ((minX + maxX) * 0.5 - 2) * CONST.SUB_SIZE,
      centerWZ: ((minZ + maxZ) * 0.5 - 2) * CONST.SUB_SIZE
    };
  }

  function getFootprintEdgeDist(ax, az, wA, bx, bz, wB) {
    const rA = getFootprintRect(ax, az, wA);
    const rB = getFootprintRect(bx, bz, wB);
    const dx = Math.max(0, rB.minX - rA.maxX, rA.minX - rB.maxX);
    const dz = Math.max(0, rB.minZ - rA.maxZ, rA.minZ - rB.maxZ);
    return dx + dz;
  }

  function getFootprintChebyshevDistToCell(absX, absZ, wRank, cx, cz) {
    const r = getFootprintRect(absX, absZ, wRank);
    const dx = Math.max(0, cx - r.maxX, r.minX - cx);
    const dz = Math.max(0, cz - r.maxZ, r.minZ - cz);
    return Math.max(dx, dz);
  }

  function getAngleBetweenFootprints(ax, az, wA, bx, bz, wB) {
    const rA = getFootprintRect(ax, az, wA);
    const rB = getFootprintRect(bx, bz, wB);
    return Math.atan2(rB.centerWX - rA.centerWX, rB.centerWZ - rA.centerWZ);
  }

  function getRelativeDirName(ax, az, wA, bx, bz, wB) {
    const rA = getFootprintRect(ax, az, wA);
    const rB = getFootprintRect(bx, bz, wB);
    const dx = rB.centerWX - rA.centerWX;
    const dz = rB.centerWZ - rA.centerWZ;
    if (Math.hypot(dx, dz) < 0.01) return '同位置';
    const ns = dz < -0.15 ? '北' : (dz > 0.15 ? '南' : '');
    const ew = dx > 0.15 ? '東' : (dx < -0.15 ? '西' : '');
    return (ns + ew) || '正面';
  }

  function getFrontEdgeOffset(dx, dz, wRank) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    return {
      ox: dx > 0 ? (maxOff + 1) : (dx < 0 ? (minOff - 1) : 0),
      oz: dz > 0 ? (maxOff + 1) : (dz < 0 ? (minOff - 1) : 0)
    };
  }

  // --- 豆腐型建物（交換所・将来追加建物）の屋根共通窓口 ---
  function getBuildingsInArea(areaId = getCurAreaId()) {
    const list = [];
    if (areaId === 'home') {
      const ex = (typeof window !== 'undefined' && window.EXCHANGE_SPOT)
        ? window.EXCHANGE_SPOT
        : { absX: -8, absZ: 2, wRank: 2, needSoil: 5 };
      const baseFloorY = computeTerrainOnlyFloorSubY(ex.absX, ex.absZ, ex.wRank, 20);
      const roofH = Number.isFinite(ex.roofHeightSub) ? ex.roofHeightSub : CONST.EXCHANGE_ROOF_HEIGHT_SUB;
      list.push({
        id: 'exchange',
        name: '交換所',
        absX: ex.absX,
        absZ: ex.absZ,
        wRank: ex.wRank || 2,
        baseSubY: baseFloorY,
        roofHeightSub: roofH,
        roofSubY: baseFloorY + roofH
      });
    }
    if (typeof window !== 'undefined' && Array.isArray(window.WORLD_BUILDINGS)) {
      window.WORLD_BUILDINGS.forEach((b, idx) => {
        if (!b || (b.areaId && b.areaId !== areaId)) return;
        const w = Math.max(1, Math.round(b.wRank || 2));
        const baseY = Number.isFinite(b.baseSubY) ? b.baseSubY : computeTerrainOnlyFloorSubY(b.absX, b.absZ, w, 20);
        const roofH = Math.max(1, Math.round(b.roofHeightSub || 5));
        list.push({
          id: b.id || `building_${idx}`,
          name: b.name || '建物',
          absX: Math.round(b.absX),
          absZ: Math.round(b.absZ),
          wRank: w,
          baseSubY: baseY,
          roofHeightSub: roofH,
          roofSubY: baseY + roofH
        });
      });
    }
    return list;
  }

  function findOverlappingBuilding(absX, absZ, wRank = 1, areaId = getCurAreaId()) {
    const blds = getBuildingsInArea(areaId);
    let best = null;
    for (let i = 0; i < blds.length; i++) {
      const b = blds[i];
      if (getFootprintEdgeDist(absX, absZ, wRank, b.absX, b.absZ, b.wRank) === 0) {
        if (!best || b.roofSubY > best.roofSubY) best = b;
      }
    }
    return best;
  }

  function getBuildingRoofAtCell(cx, cz, areaId = getCurAreaId()) {
    const b = findOverlappingBuilding(cx, cz, 1, areaId);
    return b ? b.roofSubY : null;
  }

  // --- 湧き水（浅瀬）単一情報源ヘルパー ---
  function getSpringSpotInfo() {
    if (getCurAreaId() !== 'home') return null;
    const sp = (typeof window !== 'undefined' && window.SPRING_SPOT)
      ? window.SPRING_SPOT
      : { absX: 7, absZ: -3, wRank: 3 };
    const floorSubY = computeTerrainOnlyFloorSubY(sp.absX, sp.absZ, sp.wRank, 20);
    return { absX: sp.absX, absZ: sp.absZ, wRank: sp.wRank, floorSubY };
  }

  function isOverlappingSpring(absX, absZ, wRank = 1) {
    const sp = getSpringSpotInfo();
    if (!sp) return false;
    return getFootprintEdgeDist(absX, absZ, wRank, sp.absX, sp.absZ, sp.wRank) === 0;
  }

  // --- 生命に関わる固定施設一覧（湧き水・交換所のみ） ---
  function getVitalFacilitiesInArea(areaId = getCurAreaId()) {
    const list = [];
    if (areaId === 'home') {
      const sp = getSpringSpotInfo();
      if (sp) {
        list.push({
          id: 'spring',
          areaId,
          icon: '💧',
          name: '湧き水',
          absX: sp.absX,
          absZ: sp.absZ,
          wRank: sp.wRank,
          floorSubY: sp.floorSubY,
          eyeTargetSubY: sp.floorSubY + 1.0
        });
      }
      const ex = (typeof window !== 'undefined' && window.EXCHANGE_SPOT)
        ? window.EXCHANGE_SPOT
        : { absX: -8, absZ: 2, wRank: 2, needSoil: 5 };
      const exFloorY = computeTerrainOnlyFloorSubY(ex.absX, ex.absZ, ex.wRank || 2, 20);
      list.push({
        id: 'exchange',
        areaId,
        icon: '🍎',
        name: '土→リンゴ交換所',
        absX: ex.absX,
        absZ: ex.absZ,
        wRank: ex.wRank || 2,
        needSoil: ex.needSoil || CONST.EXCHANGE_NEED_SOIL,
        floorSubY: exFloorY,
        eyeTargetSubY: exFloorY + 2.4
      });
    }
    return list;
  }

  function checkAndRecordVitalLocations(absX, absZ, wRank, areaId = getCurAreaId()) {
    if (!AE.state.notebookLocations || typeof AE.state.notebookLocations !== 'object') {
      AE.state.notebookLocations = {};
    }
    const newlyDiscovered = [];
    const facilities = getVitalFacilitiesInArea(areaId);
    const dayNow = (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? GAME_DAY : 1;

    facilities.forEach(f => {
      const dist = getFootprintEdgeDist(absX, absZ, wRank, f.absX, f.absZ, f.wRank);
      if (dist <= 1) {
        const key = `${areaId}|${f.id}`;
        if (!AE.state.notebookLocations[key]) {
          AE.state.notebookLocations[key] = {
            areaId,
            id: f.id,
            icon: f.icon,
            name: f.name,
            absX: f.absX,
            absZ: f.absZ,
            wRank: f.wRank,
            discoveredDay: dayNow
          };
          newlyDiscovered.push(f);
        }
      }
    });

    if (newlyDiscovered.length > 0) saveState();
    return newlyDiscovered;
  }

  // 文字列バイグラム類似度（似たメモの連続書き込み防止用）
  function computeBigramSimilarity(a, b) {
    const s1 = String(a || '').replace(/[\s。、,.!！?？・()（）「」]/g, '');
    const s2 = String(b || '').replace(/[\s。、,.!！?？・()（）「」]/g, '');
    if (!s1 || !s2) return 0;
    if (s1 === s2) return 1;
    if (s1.length < 2 || s2.length < 2) return 0;
    const set1 = new Set();
    for (let i = 0; i < s1.length - 1; i++) set1.add(s1.slice(i, i + 2));
    let hit = 0;
    const total2 = s2.length - 1;
    for (let i = 0; i < total2; i++) {
      if (set1.has(s2.slice(i, i + 2))) hit++;
    }
    return (2 * hit) / (set1.size + total2);
  }

  // AI自由メモ（発見専用フィルタ：単なる移動・試行・失敗ログや似た文面の連続書き込みを自動除外）
  function addAiNotebookMemo(text, turnNo = 0) {
    const clean = String(text || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    if (!clean || clean.length < 4) return false;
    if (/^(なし|特になし|不要|空|none|null|-)$/i.test(clean)) return false;

    // 発見・場所・アイテム系の具体的な言葉を含まない単なる行動予定・試行ログは保存しない
    const hasDiscoveryKeyword = /(リンゴ|りんご|宝箱|湧き水|交換所|パステル花|丸い石|流木|オイル|草ブロック|洞窟|穴|秘密|住人|ミント|ルカ|発見|見つけ|見えた|落ち|生えて|置い|ある場所|座標|\(-?\d+,\s*-?\d+\))/.test(clean);
    const isRoutineActionLog = /(予定|目指す|試みる|試みた|再挑戦|再度|もう一度|上陸成功|上陸でき|上れず|登れず|向かう|移動し|歩いた|泳いだ|泳いで|掘った|拾った|食べた|飲んだ|眠った|休んだ|押して)/.test(clean);
    if (isRoutineActionLog && !hasDiscoveryKeyword) return false;

    if (!Array.isArray(AE.state.aiNotebookMemos)) AE.state.aiNotebookMemos = [];

    // 既存メモと重複または高類似（60%以上）なら連打を弾く
    for (let i = 0; i < AE.state.aiNotebookMemos.length; i++) {
      const m = AE.state.aiNotebookMemos[i];
      if (!m || !m.text) continue;
      if (m.text === clean || computeBigramSimilarity(m.text, clean) >= 0.60) {
        return false;
      }
    }

    const dayNow = (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? GAME_DAY : 1;
    AE.state.aiNotebookMemos.push({ day: dayNow, turn: turnNo || 0, text: clean });
    while (AE.state.aiNotebookMemos.length > CONST.MAX_AI_NOTEBOOK_MEMOS) {
      AE.state.aiNotebookMemos.shift();
    }
    saveState();
    return true;
  }

  function getNotebookSummaryData(areaId = getCurAreaId()) {
    const locs = [];
    const mapObj = AE.state.notebookLocations || {};
    Object.keys(mapObj).forEach(k => {
      const it = mapObj[k];
      if (it && it.areaId === areaId) locs.push(it);
    });
    const memos = Array.isArray(AE.state.aiNotebookMemos) ? AE.state.aiNotebookMemos.slice() : [];
    return { locations: locs, memos };
  }

  function hasClearLineOfSight(sx, sy, sz, tx, ty, tz, selfW, targetW) {
    const dx = tx - sx, dy = ty - sy, dz = tz - sz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 1.2) return true;

    const rSelf = getFootprintRect(sx, sz, selfW);
    const rTgt = getFootprintRect(tx, tz, targetW);
    const areaId = getCurAreaId();
    const steps = Math.max(2, Math.ceil(dist * 2));

    for (let i = 1; i < steps; i++) {
      const u = i / steps;
      const px = Math.round(sx + dx * u);
      const pz = Math.round(sz + dz * u);
      const py = Math.floor(sy + dy * u);

      if (px >= rSelf.minX && px <= rSelf.maxX && pz >= rSelf.minZ && pz <= rSelf.maxZ) continue;
      if (px >= rTgt.minX && px <= rTgt.maxX && pz >= rTgt.minZ && pz <= rTgt.maxZ) continue;
      if (!isInsideLandAbs(px, pz)) continue;

      if (hasSolidTerrainAtAbsSubY(px, py, pz) || hasLooseSoilAtSubY(px, py, pz, areaId)) {
        return false;
      }
    }
    return true;
  }

  function classifyInCameraFov(selfX, selfZ, selfW, targetX, targetZ, targetW, rotY, isRunning = false) {
    const rA = getFootprintRect(selfX, selfZ, selfW);
    const rB = getFootprintRect(targetX, targetZ, targetW);
    const vx = rB.centerWX - rA.centerWX;
    const vz = rB.centerWZ - rA.centerWZ;
    const distWorld = Math.hypot(vx, vz);
    if (distWorld < 0.05) return { visible: true, sector: '足元', relAngle: 0 };

    const fwdX = Math.sin(rotY);
    const fwdZ = Math.cos(rotY);
    const rightX = -fwdZ;
    const rightZ = fwdX;

    const fwdDot = vx * fwdX + vz * fwdZ;
    const rightDot = vx * rightX + vz * rightZ;
    const relAngle = Math.atan2(rightDot, fwdDot);

    const maxHalfFov = isRunning ? 0.39 : 1.08;
    if (Math.abs(relAngle) > maxHalfFov) {
      return { visible: false, sector: '', relAngle };
    }

    let sector = '正面';
    if (relAngle < -0.35) sector = '左';
    else if (relAngle > 0.35) sector = '右';
    return { visible: true, sector, relAngle };
  }

  function getCameraVisionAndNotebookSummary(opts = {}) {
    const areaId = getCurAreaId();
    const stats = getBodyStats();
    const { absX, absZ } = getRobotAbsPos();
    const baseSubY = getRobotBaseSubY();
    const rotY = (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI;
    const isRunning = Boolean(opts.isRunning);
    const eyeSubY = baseSubY + Math.max(0.9, stats.bodyHeight * 0.78);

    checkAndRecordVitalLocations(absX, absZ, stats.wRank, areaId);

    const facilities = getVitalFacilitiesInArea(areaId);
    const visibleVitals = [];
    const notebookVitals = [];

    facilities.forEach(f => {
      const dist = getFootprintEdgeDist(absX, absZ, stats.wRank, f.absX, f.absZ, f.wRank);
      const dirName = getRelativeDirName(absX, absZ, stats.wRank, f.absX, f.absZ, f.wRank);
      const nbKey = `${areaId}|${f.id}`;
      const isRecorded = Boolean(AE.state.notebookLocations && AE.state.notebookLocations[nbKey]);

      let statusNote = '';
      if (f.id === 'spring') {
        const dy = baseSubY - f.floorSubY;
        if (AE.state.inWater) statusNote = '海上からdrink不可';
        else if (dist <= 1 && dy > 0) statusNote = `高所+${dy}・飛び込み可・drink不可`;
        else if (dist <= 1 && dy < -stats.hRank) statusNote = `深穴${dy}・drink不可`;
        else if (dist <= 1) statusNote = '今drink可';
        else statusNote = '遠くて今drink不可';
      } else if (f.id === 'exchange') {
        const dep = AE.state.exchangeSoilDeposited || 0;
        const need = f.needSoil || CONST.EXCHANGE_NEED_SOIL;
        statusNote = (dist <= 1 && !AE.state.inWater)
          ? `今exchange可・預け${dep}/${need}`
          : `預け${dep}/${need}`;
      }

      let inSight = false;
      let sectorLabel = '';
      if (dist <= 1) {
        inSight = true;
        sectorLabel = dist === 0 ? '足元' : '目の前';
      } else {
        const fov = classifyInCameraFov(absX, absZ, stats.wRank, f.absX, f.absZ, f.wRank, rotY, isRunning);
        if (fov.visible && hasClearLineOfSight(absX, eyeSubY, absZ, f.absX, f.eyeTargetSubY, f.absZ, stats.wRank, f.wRank)) {
          inSight = true;
          sectorLabel = fov.sector;
        }
      }

      if (inSight) {
        const posTag = `${sectorLabel}(${dirName}${dist})`;
        const recTag = isRecorded ? '・手帳済' : '・未到着';
        visibleVitals.push(`${posTag}:${f.name}(${statusNote}${recTag})`);
      }

      if (isRecorded) {
        notebookVitals.push(`${f.icon}${f.name}(${dirName}${dist}・座標${f.absX},${f.absZ}・${statusNote})`);
      }
    });

    const visibleGeneralItems = [];
    const seenGeneral = new Set();
    const pushGeneralIfVisible = (label, tx, ty, tz, itemId) => {
      const dist = getFootprintEdgeDist(absX, absZ, stats.wRank, tx, tz, 1);
      if (dist > 18) return;
      let sector = '';
      if (dist <= 1) {
        sector = '目の前';
      } else {
        const fov = classifyInCameraFov(absX, absZ, stats.wRank, tx, tz, 1, rotY, isRunning);
        if (!fov.visible) return;
        if (!hasClearLineOfSight(absX, eyeSubY, absZ, tx, ty, tz, stats.wRank, 1)) return;
        sector = fov.sector;
      }
      const key = `${itemId}|${tx},${tz}`;
      if (seenGeneral.has(key)) return;
      seenGeneral.add(key);
      const dirName = getRelativeDirName(absX, absZ, stats.wRank, tx, tz, 1);
      const actionTag = (dist <= 1 && !AE.state.inWater)
        ? (itemId === 'apple' ? '・今eat/pickup可' : (AE.state.bag.length < stats.carryCap ? '・今pickup可' : '・満杯'))
        : '';
      visibleGeneralItems.push(`${sector}(${dirName}${dist}):${label}${actionTag}`);
    };

    if (typeof WORLD_ITEMS !== 'undefined' && Array.isArray(WORLD_ITEMS)) {
      WORLD_ITEMS.forEach(it => {
        if (!it || !it.type) return;
        const tx = Math.round(it.x * 5 + 2);
        const tz = Math.round(it.z * 5 + 2);
        const fy = computeTerrainOnlyFloorSubY(tx, tz, 1, 20);
        const meta = ITEM_TAGS[it.type] || { name: it.type };
        pushGeneralIfVisible(meta.name, tx, fy + 0.8, tz, it.type);
      });
    }
    (AE.state.droppedItems || []).forEach(it => {
      if (!it || it.areaId !== areaId || it.count <= 0) return;
      const meta = ITEM_TAGS[it.id] || { name: it.id };
      pushGeneralIfVisible(`${meta.name}×${it.count}`, it.absX, (it.floorSubY || 0) + 0.8, it.absZ, it.id);
    });

    const memos = Array.isArray(AE.state.aiNotebookMemos) ? AE.state.aiNotebookMemos : [];
    const memosText = memos.length
      ? memos.map((m, idx) => `${idx + 1}:${m.text}(${m.day}日目)`).join(' / ')
      : 'なし';

    return {
      visibleVitalsText: visibleVitals.join(' / ') || 'なし（周囲を見渡すと見つかる）',
      visibleGeneralText: visibleGeneralItems.slice(0, 4).join(' / ') || 'なし',
      notebookMapText: notebookVitals.join(' / ') || '未記録（到着した湧き水・交換所が自動記録される）',
      aiMemosText: memosText
    };
  }

  function checkObstacleWithHeightRule(nextAbsX, nextAbsZ, wRank, opts, effHooks) {
    const bld = findOverlappingBuilding(nextAbsX, nextAbsZ, wRank);
    const hasCustomObs = (typeof effHooks.checkOverlapObstacle === 'function');
    const obs = hasCustomObs ? effHooks.checkOverlapObstacle(nextAbsX, nextAbsZ, wRank) : { blocked: false };

    if (bld && opts && opts.allowBuildingRoof) {
      const aboveRoof = Number.isFinite(opts.curBaseSubY) && (opts.curBaseSubY >= bld.roofSubY);
      if (aboveRoof) {
        const lbl = obs && obs.blocked ? extractObstacleShortLabel(obs) : '';
        if (!obs || !obs.blocked || lbl === bld.name || lbl === '交換所') {
          return { blocked: false, buildingRoofAllowed: true, building: bld };
        }
      }
    }

    if (!obs || !obs.blocked) {
      if (bld) {
        return { blocked: true, shortLabel: bld.name, reason: `目の前に${bld.name}があり進めない` };
      }
      return { blocked: false };
    }

    const label = extractObstacleShortLabel(obs);
    if (label === '湧き水' && opts && opts.allowSpring) {
      const sp = getSpringSpotInfo();
      if (sp) {
        const isHigher = Number.isFinite(opts.curBaseSubY) && (opts.curBaseSubY > sp.floorSubY);
        if (isHigher || opts.fromInSpring || opts.forceSpringEnter) {
          return { blocked: false, springAllowed: true, springFloorSubY: sp.floorSubY };
        }
      }
    }
    return obs;
  }

  function getNearestLandShoreInfo(absX, absZ, wRank = 1) {
    if (isInsideLandAbs(absX, absZ)) return null;
    const cx = Math.max(-10, Math.min(14, Math.round(absX)));
    const cz = Math.max(-10, Math.min(14, Math.round(absZ)));
    const dist = Math.max(1, getFootprintEdgeDist(absX, absZ, wRank, cx, cz, 1));
    const dirName = getRelativeDirName(absX, absZ, wRank, cx, cz, 1);
    return { absX: cx, absZ: cz, dist, dirName };
  }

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
      eatHungerGain: Math.round(70 - s * 10),
      eatHealthGain: s <= 2 ? 6 : (s <= 3.5 ? 4 : 2),
      drinkThirstGain: Math.round(75 - s * 10),
      drinkHealthGain: s <= 2 ? 5 : (s <= 3.5 ? 3 : 2)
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
      digReachH: hRank,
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
    const stepsOver = drop - stats.hRank + 1;
    return stepsOver * (8 + stats.wRank * 2);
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
    const traits = r.traits || {};
    const hidden = r.hiddenParams || {};
    const tAdv = Math.min(100, Math.max(0, Math.round(Number(traits.adventure || 0))));
    const hAdv = Math.min(100, Math.max(0, Math.round(Number(hidden.adventure || 0))));
    return (tAdv === 100 && hAdv === 100 && (tAdv + hAdv) === 200);
  }

  function getRobotAbsPos() {
    const r = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : { x: 0, z: 0, sx: 2, sz: 2 };
    const gx = Number.isFinite(r.x) ? Math.round(r.x) : 0;
    const gz = Number.isFinite(r.z) ? Math.round(r.z) : 0;
    const sx = Number.isFinite(r.sx) ? Math.max(0, Math.min(4, Math.round(r.sx))) : 2;
    const sz = Number.isFinite(r.sz) ? Math.max(0, Math.min(4, Math.round(r.sz))) : 2;
    return { absX: gx * 5 + sx, absZ: gz * 5 + sz };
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
      const stateName = minVital <= 0 ? '限界' : '危険';
      return `体調が${stateName}状態で力が入らず、ふらついて失敗した`;
    }
    return null;
  }

  // --- 地形・保護壁・散らばり土 ---
  function isWaterProtectedCell(tx, tz, lv, sx, sy, sz) {
    if (typeof isWaterFacingOuterSubVoxel === 'function') {
      return Boolean(isWaterFacingOuterSubVoxel(tx, tz, lv, sx, sy, sz));
    }
    if (lv > 0 || (lv === 0 && sy >= 3)) return false;
    return (tx === -2 && sx === 0) || (tx === 2 && sx === 4) || (tz === -2 && sz === 0) || (tz === 2 && sz === 4);
  }

  function hasSolidTerrainSubVoxel(tx, tz, lv, sx, sy, sz) {
    if (tx < -2 || tx > 2 || tz < -2 || tz > 2) return false;
    const topLv = (typeof HEIGHT_MAP !== 'undefined' && HEIGHT_MAP[`${tx},${tz}`] !== undefined)
      ? HEIGHT_MAP[`${tx},${tz}`] : 0;
    if (lv < getMinUnderLv() || lv > topLv) return false;
    if (typeof CHIP_MAP !== 'undefined') {
      const ch = CHIP_MAP[`${tx},${tz},${lv}`];
      if (ch && ch[`${sx},${sy},${sz}`]) return false;
    }
    return true;
  }

  function hasSolidTerrainAtAbsSubY(absX, totalSubY, absZ) {
    const ix = Math.round(absX), iz = Math.round(absZ);
    if (!isInsideLandAbs(ix, iz)) return false;
    const tX = absToTile(ix), tZ = absToTile(iz), yInfo = subYToLvSy(totalSubY);
    return hasSolidTerrainSubVoxel(tX.tile, tZ.tile, yInfo.lv, tX.sub, yInfo.sy, tZ.sub);
  }

  function isExposedToAir(tx, tz, lv, sx, sy, sz) {
    const ax = tx * 5 + sx, az = tz * 5 + sz, ay = (lv - 1) * 5 + sy;
    const nb = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
    for (let i = 0; i < nb.length; i++) {
      const nx = ax + nb[i][0], ny = ay + nb[i][1], nz = az + nb[i][2];
      if (!isInsideLandAbs(nx, nz) || !hasSolidTerrainAtAbsSubY(nx, ny, nz)) return true;
    }
    return false;
  }

  function findFloorSubYBelow(absX, absZ, startSubY) {
    const minSubY = getMinSubY();
    for (let y = Math.max(minSubY, Math.floor(startSubY)) - 1; y >= minSubY; y--) {
      if (hasSolidTerrainAtAbsSubY(absX, y, absZ)) return y + 1;
    }
    return minSubY;
  }

  function makeSoilKey(absX, absZ, floorSubY, areaId = getCurAreaId()) {
    return `${areaId}|${Math.round(absX)},${Math.round(absZ)}|${Math.round(floorSubY)}`;
  }

  function getLooseSoilAtFloor(absX, absZ, floorSubY, areaId = getCurAreaId()) {
    return AE.state.worldSubSoils[makeSoilKey(absX, absZ, floorSubY, areaId)] || 0;
  }

  function addLooseSoilAtFloor(absX, absZ, floorSubY, delta, areaId = getCurAreaId()) {
    const key = makeSoilKey(absX, absZ, floorSubY, areaId);
    const next = Math.max(0, (AE.state.worldSubSoils[key] || 0) + delta);
    if (next === 0) delete AE.state.worldSubSoils[key];
    else AE.state.worldSubSoils[key] = next;
  }

  function getLooseSoilStacksInColumn(absX, absZ, areaId = getCurAreaId()) {
    const prefix = `${areaId}|${Math.round(absX)},${Math.round(absZ)}|`;
    const res = [];
    Object.keys(AE.state.worldSubSoils).forEach(k => {
      if (!k.startsWith(prefix)) return;
      const cnt = AE.state.worldSubSoils[k] || 0;
      if (cnt <= 0) return;
      const fy = Number(k.slice(prefix.length));
      if (Number.isFinite(fy)) res.push({ key: k, floorSubY: fy, count: cnt });
    });
    return res.sort((a, b) => a.floorSubY - b.floorSubY);
  }

  function hasLooseSoilAtSubY(absX, totalSubY, absZ, areaId = getCurAreaId()) {
    return getLooseSoilStacksInColumn(absX, absZ, areaId)
      .some(s => totalSubY >= s.floorSubY && totalSubY < s.floorSubY + s.count);
  }

  function getGroundYAtWorldXZ(wx, wz, refSubY = 0) {
    const ax = Math.round(wx / CONST.SUB_SIZE + 2);
    const az = Math.round(wz / CONST.SUB_SIZE + 2);
    if (!isInsideLandAbs(ax, az)) return null;
    const areaId = getCurAreaId();
    const probeStart = Math.round(refSubY) + 3;
    const solid = findFloorSubYBelow(ax, az, probeStart);
    const loose = getLooseSoilAtFloor(ax, az, solid, areaId);
    let topSub = solid + loose;
    const roofY = getBuildingRoofAtCell(ax, az, areaId);
    if (roofY !== null && refSubY >= roofY) topSub = Math.max(topSub, roofY);
    return topSub * CONST.SUB_SIZE;
  }

  function findScatterLandingSpot(dugAbsX, dugAbsZ, dugSubY, pAbsX, pAbsZ, baseSubY, stats, areaId, hooks = {}) {
    const effHooks = resolveHooks(hooks);
    const candidates = [];
    const { minOff, maxOff } = getFootprintBounds(stats.wRank);
    const rMinX = pAbsX + minOff, rMaxX = pAbsX + maxOff;
    const rMinZ = pAbsZ + minOff, rMaxZ = pAbsZ + maxOff;

    for (let ox = minOff - 2; ox <= maxOff + 2; ox++) {
      for (let oz = minOff - 2; oz <= maxOff + 2; oz++) {
        const cx = pAbsX + ox, cz = pAbsZ + oz;
        if (!isInsideLandAbs(cx, cz)) continue;
        if (cx >= rMinX && cx <= rMaxX && cz >= rMinZ && cz <= rMaxZ) continue;
        if (cx === dugAbsX && cz === dugAbsZ) continue;
        if (typeof effHooks.checkOverlapObstacle === 'function') {
          const obs = effHooks.checkOverlapObstacle(cx, cz, 1);
          if (obs && obs.blocked) continue;
        }
        if (hasSolidTerrainAtAbsSubY(cx, baseSubY, cz)) continue;
        const fy = findFloorSubYBelow(cx, cz, baseSubY + 1);
        const curCnt = getLooseSoilAtFloor(cx, cz, fy, areaId);
        if (hasSolidTerrainAtAbsSubY(cx, fy + curCnt, cz)) continue;
        const distFromDug = Math.hypot(cx - dugAbsX, cz - dugAbsZ);
        const distFromPlayer = getFootprintEdgeDist(pAbsX, pAbsZ, stats.wRank, cx, cz, 1);
        const score = curCnt * 10 + distFromPlayer * 2.5 + distFromDug;
        candidates.push({ absX: cx, absZ: cz, floorSubY: fy, score });
      }
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => a.score - b.score);
      return candidates[0];
    }
    return null;
  }

  function syncDugCellsToChipMap() {
    if (typeof CHIP_MAP === 'undefined') return;
    const areaId = getCurAreaId();
    Object.keys(AE.state.dugCells).forEach(k => {
      if (!k.startsWith(areaId + '|')) return;
      const chipKey = k.slice(areaId.length + 1);
      const list = AE.state.dugCells[k];
      if (!Array.isArray(list) || !list.length) return;
      if (!CHIP_MAP[chipKey]) CHIP_MAP[chipKey] = {};
      list.forEach(tag => { CHIP_MAP[chipKey][tag] = true; });
    });
  }

  function computeTerrainOnlyFloorSubY(centerAbsX, centerAbsZ, wRank, refSubY = 20) {
    const areaId = getCurAreaId();
    const { minOff, maxOff } = getFootprintBounds(wRank);
    const samples = [];

    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = centerAbsX + ox, cz = centerAbsZ + oz;
        if (!isInsideLandAbs(cx, cz)) continue;
        const solid = findFloorSubYBelow(cx, cz, refSubY);
        const loose = getLooseSoilAtFloor(cx, cz, solid, areaId);
        samples.push(Math.min(refSubY, solid + loose));
      }
    }
    if (!samples.length) return getMinSubY();
    samples.sort((a, b) => a - b);
    return samples[Math.floor((samples.length - 1) / 2)];
  }

  function computeFootprintGravityFloorSubY(centerAbsX, centerAbsZ, wRank, refSubY = 20, includeRoofs = false) {
    const areaId = getCurAreaId();
    const { minOff, maxOff } = getFootprintBounds(wRank);
    const samples = [];

    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = centerAbsX + ox, cz = centerAbsZ + oz;
        if (!isInsideLandAbs(cx, cz)) continue;
        const solid = findFloorSubYBelow(cx, cz, refSubY);
        const loose = getLooseSoilAtFloor(cx, cz, solid, areaId);
        let h = Math.min(refSubY, solid + loose);
        if (includeRoofs) {
          const roofY = getBuildingRoofAtCell(cx, cz, areaId);
          if (roofY !== null && refSubY >= roofY) h = Math.max(h, roofY);
        }
        samples.push(h);
      }
    }
    if (!samples.length) return getMinSubY();
    samples.sort((a, b) => a - b);
    return samples[Math.floor((samples.length - 1) / 2)];
  }

  function computeSupportFloorSubY(centerAbsX, centerAbsZ, wRank, hintSubY = 20) {
    return computeTerrainOnlyFloorSubY(centerAbsX, centerAbsZ, wRank, hintSubY);
  }

  function computeFootprintFloorSubY(centerAbsX, centerAbsZ, wRank, hintSubY = 20) {
    return computeTerrainOnlyFloorSubY(centerAbsX, centerAbsZ, wRank, hintSubY);
  }

  function getRobotBaseSubY() {
    if (AE.state.inWater) return CONST.WATER_SURFACE_SUB_Y - (AE.state.diveDepth || 0);
    const r = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : {};
    if (Number.isFinite(r.subY)) return Math.round(r.subY);
    const stats = getBodyStats();
    const { absX, absZ } = getRobotAbsPos();
    const fy = computeFootprintGravityFloorSubY(absX, absZ, stats.wRank, 20, true);
    if (r) r.subY = fy;
    return fy;
  }

  function getCeilingClearanceSubAt(centerAbsX, centerAbsZ, footSubY, wRank, maxStepUp = 0) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    let minClear = 20;
    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = centerAbsX + ox, cz = centerAbsZ + oz;
        if (!isInsideLandAbs(cx, cz)) continue;
        let startY = null;
        for (let up = 0; up <= maxStepUp; up++) {
          if (!hasSolidTerrainAtAbsSubY(cx, footSubY + up, cz)) {
            startY = footSubY + up;
            break;
          }
        }
        if (startY === null) return 0;
        let clearHere = 0;
        for (let h = 0; h < 20; h++) {
          if (hasSolidTerrainAtAbsSubY(cx, startY + h, cz)) break;
          clearHere++;
        }
        if (clearHere < minClear) minClear = clearHere;
      }
    }
    return minClear;
  }

  function checkMidAirBlockAt(tx, tz, probeSubY, stats, effHooks) {
    const areaId = getCurAreaId();
    const yCheck = Math.floor(probeSubY);
    const { minOff, maxOff } = getFootprintBounds(stats.wRank);

    const bld = findOverlappingBuilding(tx, tz, stats.wRank, areaId);
    if (typeof effHooks.checkOverlapObstacle === 'function') {
      const obs = effHooks.checkOverlapObstacle(tx, tz, stats.wRank);
      if (obs && obs.blocked) {
        const lbl = extractObstacleShortLabel(obs);
        if (lbl === '湧き水') {
          const sp = getSpringSpotInfo();
          if (sp && probeSubY <= sp.floorSubY) return { blocked: true, reason: '湧き水フチに衝突' };
        } else if (bld && (lbl === bld.name || lbl === '交換所')) {
          if (probeSubY < bld.roofSubY) return { blocked: true, reason: `${bld.name}の側面に衝突` };
        } else {
          return { blocked: true, reason: obs.reason || '空中で障害物に衝突' };
        }
      }
    } else if (bld && probeSubY < bld.roofSubY) {
      return { blocked: true, reason: `${bld.name}の側面に衝突` };
    }

    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = tx + ox, cz = tz + oz;
        if (!isInsideLandAbs(cx, cz)) continue;
        for (let h = 0; h < stats.bodyHeight; h++) {
          if (hasSolidTerrainAtAbsSubY(cx, yCheck + h, cz) || hasLooseSoilAtSubY(cx, yCheck + h, cz, areaId)) {
            return { blocked: true, reason: '空中で壁に衝突' };
          }
        }
      }
    }
    return { blocked: false, building: bld };
  }

  function resolveArcFallLanding(startX, startZ, startSubY, dx, dz, firstEv, curPosture, stats, effHooks) {
    const firstDrop = Math.max(3, startSubY - firstEv.destSubY);
    const maxHoriz = computeArcHorizontalDist(firstDrop, stats);
    const areaId = getCurAreaId();
    const rotY = Math.atan2(dx, dz);

    let best = {
      absX: startX + dx,
      absZ: startZ + dz,
      destSubY: firstEv.destSubY,
      enterWater: Boolean(firstEv.enterWater),
      enterSpring: Boolean(firstEv.enterSpring),
      onBuilding: firstEv.onBuilding || null,
      nextPosture: firstEv.nextPosture,
      diffSub: firstEv.destSubY - startSubY,
      horizSteps: 1,
      waterfallGameOver: Boolean(firstEv.waterfallGameOver)
    };

    if (best.waterfallGameOver || maxHoriz <= 1) {
      return finalizeArcResult(best, startSubY, stats, rotY);
    }

    for (let step = 2; step <= maxHoriz; step++) {
      const tx = startX + dx * step;
      const tz = startZ + dz * step;
      const tPrev = (step - 1) / maxHoriz;
      const tCur = step / maxHoriz;
      const prevArcY = startSubY - firstDrop * (tPrev * tPrev);
      const curArcY = startSubY - firstDrop * (tCur * tCur);

      if (isBeyondWaterfallEdgeAbs(tx, tz)) {
        if (isAdventureMax200()) {
          best = {
            absX: tx, absZ: tz, destSubY: -25,
            enterWater: true, enterSpring: false, onBuilding: null,
            nextPosture: 'fall', diffSub: -25 - startSubY,
            horizSteps: step, waterfallGameOver: true
          };
        }
        break;
      }

      if (isInsideSwimmableSeaAbs(tx, tz)) {
        const seaY = CONST.WATER_SURFACE_SUB_Y;
        best = {
          absX: tx, absZ: tz, destSubY: seaY,
          enterWater: true, enterSpring: false, onBuilding: null,
          nextPosture: 'swim', diffSub: seaY - startSubY,
          horizSteps: step, waterfallGameOver: false
        };
        if (curArcY <= seaY) break;
        continue;
      }

      const midChk = checkMidAirBlockAt(tx, tz, prevArcY, stats, effHooks);
      if (midChk.blocked) break;

      const bld = midChk.building || findOverlappingBuilding(tx, tz, stats.wRank, areaId);
      const terrainFloorY = computeTerrainOnlyFloorSubY(tx, tz, stats.wRank, Math.ceil(prevArcY) + 1);
      let landY = terrainFloorY;
      let landedBuilding = null;

      if (bld && prevArcY >= bld.roofSubY && bld.roofSubY >= terrainFloorY) {
        landY = bld.roofSubY;
        landedBuilding = bld;
      }

      const clear = getCeilingClearanceSubAt(tx, tz, landY, stats.wRank, 0);
      let nextPosture = (curPosture === 'swim' || curPosture === 'dive' || curPosture === 'sit') ? 'stand' : curPosture;
      if (nextPosture === 'stand' && clear < stats.standH) {
        if (clear >= stats.crawlH) nextPosture = 'crawl';
        else break;
      } else if (nextPosture === 'crawl' && clear < stats.crawlH) {
        break;
      }

      const inSpringHere = !landedBuilding && isOverlappingSpring(tx, tz, stats.wRank);
      best = {
        absX: tx,
        absZ: tz,
        destSubY: landY,
        enterWater: false,
        enterSpring: inSpringHere,
        onBuilding: landedBuilding,
        nextPosture,
        diffSub: landY - startSubY,
        horizSteps: step,
        waterfallGameOver: false
      };

      if (curArcY <= landY) break;
    }

    return finalizeArcResult(best, startSubY, stats, rotY);
  }

  function finalizeArcResult(best, startSubY, stats, rotY) {
    const drop = Math.max(0, startSubY - best.destSubY);
    if (best.waterfallGameOver) {
      return Object.assign(best, { stepKind: 'waterfall_fall', splash: false, rotY });
    }
    if (best.enterWater) {
      return Object.assign(best, { stepKind: 'enter_water', splash: drop > 0, rotY });
    }
    if (best.enterSpring) {
      return Object.assign(best, { stepKind: 'enter_spring', splash: drop > 0, rotY });
    }
    const stepKind = (best.horizSteps >= 2) ? 'arc_fall' : ((drop <= stats.safeDropH) ? 'safe_drop' : 'high_drop');
    return Object.assign(best, { stepKind, splash: false, rotY });
  }

  // 海面から陸へ上がる際の岸の高さ差計測（正確な失敗メッセージ用）
  function measureLandWallDiffFromSea(nextAbsX, nextAbsZ, seaSubY, areaId = getCurAreaId()) {
    let topY = seaSubY;
    while (topY < seaSubY + 25 && (hasSolidTerrainAtAbsSubY(nextAbsX, topY, nextAbsZ) || hasLooseSoilAtSubY(nextAbsX, topY, nextAbsZ, areaId))) {
      topY++;
    }
    return Math.max(0, topY - seaSubY);
  }

  function evaluateStepTarget(nextAbsX, nextAbsZ, curBaseSubY, curPosture, stats, extraClimb = 0, hooks = {}, moveOpts = {}) {
    const effHooks = resolveHooks(hooks);
    const fromInSpring = Boolean(moveOpts.fromInSpring);
    const forceSpringEnter = Boolean(moveOpts.forceSpringEnter || extraClimb > 0);
    const areaId = getCurAreaId();

    if (isBeyondWaterfallEdgeAbs(nextAbsX, nextAbsZ)) {
      if (isAdventureMax200()) {
        return { ok: true, waterfallGameOver: true, destSubY: -25, nextPosture: 'stand', diffSub: -20, stepKind: 'waterfall_fall', splash: false };
      }
      return { ok: false, reason: '外洋の滝の強い水流に押し戻された' };
    }

    const obs = checkObstacleWithHeightRule(
      nextAbsX, nextAbsZ, stats.wRank,
      { allowSpring: true, allowBuildingRoof: true, curBaseSubY, fromInSpring, forceSpringEnter },
      effHooks
    );
    if (obs && obs.blocked) {
      return { ok: false, reason: obs.reason || '目の前の物体・住人にぶつかった' };
    }

    if (isInsideSwimmableSeaAbs(nextAbsX, nextAbsZ)) {
      const seaSubY = CONST.WATER_SURFACE_SUB_Y - (AE.state.diveDepth || 0);
      const diffSub = seaSubY - curBaseSubY;
      const enteringSea = !AE.state.inWater;
      return {
        ok: true,
        enterWater: true,
        enterSpring: false,
        onBuilding: null,
        destSubY: seaSubY,
        nextPosture: 'swim',
        diffSub,
        stepKind: enteringSea ? 'enter_water' : 'swim',
        splash: enteringSea && (diffSub < 0)
      };
    }

    if (obs && obs.buildingRoofAllowed && obs.building) {
      const bld = obs.building;
      const destFloorY = bld.roofSubY;
      const diffSub = destFloorY - curBaseSubY;
      const clear = getCeilingClearanceSubAt(nextAbsX, nextAbsZ, destFloorY, stats.wRank, 0);
      let nextPosture = (curPosture === 'swim' || curPosture === 'dive' || curPosture === 'sit') ? 'stand' : curPosture;
      if (nextPosture === 'stand' && clear < stats.standH) {
        if (clear >= stats.crawlH) nextPosture = 'crawl';
        else return { ok: false, reason: `天井が低すぎて入れない（空き${clear}段）` };
      }
      let stepKind = 'flat';
      if (diffSub < 0) stepKind = ((-diffSub) <= stats.safeDropH) ? 'safe_drop' : 'high_drop';
      return {
        ok: true,
        enterWater: false,
        enterSpring: false,
        onBuilding: bld,
        destSubY: destFloorY,
        nextPosture,
        diffSub,
        stepKind,
        splash: false
      };
    }

    // 海面（diveDepth === 0）から陸の岸へ上がるときだけ浮力補正（+1段）を付与
    const seaLandingBuoyancy = (AE.state.inWater && (AE.state.diveDepth || 0) === 0 && isInsideLandAbs(nextAbsX, nextAbsZ)) ? 1 : 0;
    const { minOff, maxOff } = getFootprintBounds(stats.wRank);
    const maxClimbUp = ((curPosture === 'crawl') ? 1 : stats.climbMax) + extraClimb + seaLandingBuoyancy;
    const footSamples = [];

    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = nextAbsX + ox, cz = nextAbsZ + oz;
        if (!isInsideLandAbs(cx, cz)) continue;

        let openY = null;
        for (let up = 0; up <= maxClimbUp; up++) {
          const yTest = curBaseSubY + up;
          if (!hasSolidTerrainAtAbsSubY(cx, yTest, cz) && !hasLooseSoilAtSubY(cx, yTest, cz, areaId)) {
            openY = yTest;
            break;
          }
        }
        if (openY === null) {
          const wallDiff = measureLandWallDiffFromSea(cx, cz, curBaseSubY, areaId);
          return {
            ok: false,
            wallDiff,
            reason: curPosture === 'crawl'
              ? 'しゃがみ姿勢では登れない段差・積み土'
              : (seaLandingBuoyancy > 0
                ? `岸が+${wallDiff}段あり高すぎる（上陸上限${maxClimbUp}段）`
                : `高さが届かない壁・積み土（よじ登り上限${stats.climbMax}段）`)
          };
        }

        let cellFloorY = openY;
        if (openY === curBaseSubY) {
          const solidBelow = findFloorSubYBelow(cx, cz, curBaseSubY);
          const looseBelow = getLooseSoilAtFloor(cx, cz, solidBelow, areaId);
          cellFloorY = Math.min(curBaseSubY, solidBelow + looseBelow);
        }

        footSamples.push(cellFloorY);
      }
    }

    if (!footSamples.length) return { ok: false, reason: '足場がない' };
    footSamples.sort((a, b) => a - b);
    const destFloorY = footSamples[Math.floor((footSamples.length - 1) / 2)];
    const diffSub = destFloorY - curBaseSubY;

    if (diffSub > maxClimbUp) {
      return { ok: false, wallDiff: diffSub, reason: `段差が急で登れない（+${diffSub}段）` };
    }

    const stepUpTol = Math.max(maxClimbUp, Math.max(0, curBaseSubY - destFloorY) + maxClimbUp);
    const clearance = getCeilingClearanceSubAt(nextAbsX, nextAbsZ, destFloorY, stats.wRank, stepUpTol);
    let nextPosture = (curPosture === 'swim' || curPosture === 'dive' || curPosture === 'sit') ? 'stand' : curPosture;
    if (nextPosture === 'stand' && clearance < stats.standH) {
      if (clearance >= stats.crawlH) nextPosture = 'crawl';
      else return { ok: false, reason: `天井が低すぎて入れない（空き${clearance}段）` };
    } else if (nextPosture === 'crawl' && clearance < stats.crawlH) {
      return { ok: false, reason: `天井が低すぎて入れない（空き${clearance}段）` };
    }

    const destInSpring = isOverlappingSpring(nextAbsX, nextAbsZ, stats.wRank);
    let stepKind = 'flat';
    let splash = false;

    if (destInSpring) {
      if (!fromInSpring) {
        stepKind = 'enter_spring';
        splash = (diffSub < 0);
      } else {
        stepKind = 'spring_walk';
      }
    } else if (AE.state.inWater) {
      stepKind = 'land_from_water';
    } else if (diffSub > 0) {
      stepKind = (diffSub <= stats.stairMax) ? 'stairs_up' : 'scramble_climb';
    } else if (diffSub < 0) {
      const drop = -diffSub;
      stepKind = (drop <= stats.safeDropH) ? 'safe_drop' : 'high_drop';
    }

    return {
      ok: true,
      enterWater: false,
      enterSpring: destInSpring,
      onBuilding: null,
      destSubY: destFloorY,
      nextPosture,
      diffSub,
      stepKind,
      splash
    };
  }

  function applyAbsPositionToRobot(absX, absZ, subY, posture) {
    if (typeof ROBOT === 'undefined' || !ROBOT) return;
    const tX = absToTile(absX), tZ = absToTile(absZ);
    ROBOT.pos = ROBOT.pos || {};
    ROBOT.pos.x = tX.tile;
    ROBOT.pos.z = tZ.tile;
    ROBOT.pos.sx = tX.sub;
    ROBOT.pos.sz = tZ.sub;
    ROBOT.pos.subY = subY;
    ROBOT.pos.lv = floorSubYToRobotLv(subY);
    ROBOT.posture = posture;
  }

  function buildDigCandidates(mode, absX, absZ, baseSubY, dx, dz, stats) {
    const reach = stats.digReach;
    const rect = getFootprintRect(absX, absZ, stats.wRank);
    const { minOff, maxOff } = getFootprintBounds(stats.wRank);
    const fdx = (dx === 0 && dz === 0) ? 0 : dx;
    const fdz = (dx === 0 && dz === 0) ? 1 : dz;
    const list = [];
    const seen = new Set();

    const addCell = (cx, cy, cz, priority, isOverhead = false) => {
      const k = `${cx},${cy},${cz}`;
      if (seen.has(k) || !isInsideLandAbs(cx, cz)) return;
      seen.add(k);
      list.push({ absX: cx, subY: cy, absZ: cz, priority, isOverhead });
    };

    if (mode === 'front') {
      for (let step = 1; step <= reach; step++) {
        for (let h = stats.hRank - 1; h >= 0; h--) {
          const cy = baseSubY + h;
          if (fdx === 0) {
            const cz = (fdz > 0 ? rect.maxZ : rect.minZ) + fdz * step;
            for (let ox = minOff; ox <= maxOff; ox++) {
              addCell(absX + ox, cy, cz, step * 100 + Math.abs(ox) * 10 + (stats.hRank - h), false);
            }
          } else if (fdz === 0) {
            const cx = (fdx > 0 ? rect.maxX : rect.minX) + fdx * step;
            for (let oz = minOff; oz <= maxOff; oz++) {
              addCell(cx, cy, absZ + oz, step * 100 + Math.abs(oz) * 10 + (stats.hRank - h), false);
            }
          } else {
            const cxBase = (fdx > 0 ? rect.maxX : rect.minX) + fdx * step;
            const czBase = (fdz > 0 ? rect.maxZ : rect.minZ) + fdz * step;
            addCell(cxBase, cy, czBase, step * 100 + (stats.hRank - h), false);
            for (let ox = minOff; ox <= maxOff; ox++) {
              addCell(absX + ox, cy, czBase, step * 100 + 20 + Math.abs(ox) * 5 + (stats.hRank - h), false);
            }
            for (let oz = minOff; oz <= maxOff; oz++) {
              addCell(cxBase, cy, absZ + oz, step * 100 + 20 + Math.abs(oz) * 5 + (stats.hRank - h), false);
            }
          }
        }
      }
    } else if (mode === 'down') {
      for (let d = 1; d <= reach; d++) {
        const cy = baseSubY - d;
        const maxHoriz = Math.max(1, reach - d + 1);
        for (let cx = rect.minX - maxHoriz; cx <= rect.maxX + maxHoriz; cx++) {
          for (let cz = rect.minZ - maxHoriz; cz <= rect.maxZ + maxHoriz; cz++) {
            const distOut = getFootprintChebyshevDistToCell(absX, absZ, stats.wRank, cx, cz);
            if (distOut < 1 || distOut > maxHoriz) continue;
            const relX = cx - absX, relZ = cz - absZ;
            const dot = relX * fdx + relZ * fdz;
            if (dot < 0) continue;
            const sideDist = Math.abs(relX * (-fdz) + relZ * fdx);
            const prio = d * 1000 + distOut * 100 + sideDist * 10 - dot;
            addCell(cx, cy, cz, prio, false);
          }
        }
      }
    } else if (mode === 'under') {
      for (let d = 1; d <= reach; d++) {
        const cy = baseSubY - d;
        for (let ox = minOff; ox <= maxOff; ox++) {
          for (let oz = minOff; oz <= maxOff; oz++) {
            const cx = absX + ox, cz = absZ + oz;
            const centerDist = Math.hypot(ox, oz);
            addCell(cx, cy, cz, d * 1000 + centerDist * 10, false);
          }
        }
      }
    } else if (mode === 'up') {
      const headY = baseSubY + stats.bodyHeight;
      for (let u = 0; u < reach; u++) {
        const cy = headY + u;
        const maxHoriz = Math.max(0, reach - u - 1);
        for (let cx = rect.minX - maxHoriz; cx <= rect.maxX + maxHoriz; cx++) {
          for (let cz = rect.minZ - maxHoriz; cz <= rect.maxZ + maxHoriz; cz++) {
            const distOut = getFootprintChebyshevDistToCell(absX, absZ, stats.wRank, cx, cz);
            if (distOut > maxHoriz) continue;
            const isDirectOverhead = (distOut === 0);
            const centerDist = Math.hypot(cx - absX, cz - absZ);
            const prio = (isDirectOverhead ? 0 : 5000) + u * 500 + distOut * 100 + centerDist * 10;
            addCell(cx, cy, cz, prio, isDirectOverhead);
          }
        }
      }
    }

    list.sort((a, b) => a.priority - b.priority);
    return list;
  }

  // --- AI視界サマリー（横穴・上壁あり判定＆海面浮力補正込みの岸表示対応） ---
  function getSurroundingsSummary(hooks = {}) {
    const effHooks = resolveHooks(hooks);
    const areaId = getCurAreaId();
    const stats = getBodyStats();
    const { absX, absZ } = getRobotAbsPos();
    const baseSubY = getRobotBaseSubY();
    const spInfo = getSpringSpotInfo();
    const curInSpring = !AE.state.inWater && isOverlappingSpring(absX, absZ, stats.wRank);
    AE.state.inSpring = curInSpring;
    if ((AE.state.inWater || curInSpring) && AE.state.sleepTurnsLeft > 0) {
      AE.state.sleepTurnsLeft = 0;
    }
    const curBld = !AE.state.inWater ? findOverlappingBuilding(absX, absZ, stats.wRank, areaId) : null;
    AE.state.onBuildingId = (curBld && baseSubY >= curBld.roofSubY) ? curBld.id : '';

    const dirs = [
      { name: '北', dx: 0, dz: -1 },
      { name: '東', dx: 1, dz: 0 },
      { name: '南', dx: 0, dz: 1 },
      { name: '西', dx: -1, dz: 0 }
    ];

    const notes = [];
    const nearSoils = [];
    dirs.forEach(d => {
      const stepX = absX + d.dx;
      const stepZ = absZ + d.dz;
      const edge = getFrontEdgeOffset(d.dx, d.dz, stats.wRank);
      const tx = absX + edge.ox, tz = absZ + edge.oz;

      if (isBeyondWaterfallEdgeAbs(stepX, stepZ) || isBeyondWaterfallEdgeAbs(tx, tz)) {
        notes.push(`${d.name}:滝`);
        return;
      }

      const bld = findOverlappingBuilding(stepX, stepZ, stats.wRank, areaId);
      if (typeof effHooks.checkOverlapObstacle === 'function') {
        const obs = effHooks.checkOverlapObstacle(stepX, stepZ, stats.wRank);
        if (obs && obs.blocked) {
          const lbl = extractObstacleShortLabel(obs);
          if (lbl === '湧き水' && spInfo) {
            if (curInSpring) notes.push(`${d.name}:湧き水(浅瀬・rest不可)`);
            else if (baseSubY > spInfo.floorSubY) notes.push(`${d.name}:湧き水(高所・飛び込み可・drink不可)`);
            else if (baseSubY < spInfo.floorSubY - stats.hRank) notes.push(`${d.name}:湧き水(上段・drink不可)`);
            else notes.push(`${d.name}:湧き水(フチ・drink可)`);
          } else if (bld && baseSubY >= bld.roofSubY) {
            const rDiff = bld.roofSubY - baseSubY;
            notes.push(`${d.name}:${bld.name}屋根${rDiff === 0 ? '(平)' : `(${rDiff})`}`);
          } else {
            notes.push(`${d.name}:${lbl}(進入不可)`);
          }
          return;
        }
      }

      if (isInsideSwimmableSeaAbs(tx, tz)) {
        notes.push(`${d.name}:海`);
        return;
      }

      const hasWallAtFoot = hasSolidTerrainAtAbsSubY(tx, baseSubY, tz);
      const seaBuoyancy = (AE.state.inWater && (AE.state.diveDepth || 0) === 0 && isInsideLandAbs(tx, tz)) ? 1 : 0;
      const effClimbLimit = stats.climbMax + seaBuoyancy;
      let effectiveTop;
      let loose = 0;

      if (hasWallAtFoot) {
        let topY = baseSubY;
        while (topY < baseSubY + 25 && hasSolidTerrainAtAbsSubY(tx, topY, tz)) topY++;
        loose = getLooseSoilAtFloor(tx, tz, topY, areaId);
        effectiveTop = topY + loose;
        const diff = effectiveTop - baseSubY;

        if (diff > effClimbLimit) notes.push(`${d.name}:壁+${diff}`);
        else if (seaBuoyancy > 0) notes.push(`${d.name}:岸+${diff}(上陸可)`);
        else notes.push(`${d.name}:+${diff}${loose > 0 ? `(土${loose})` : ''}`);
        if (loose > 0) nearSoils.push(`${d.name}土${loose}`);
        return;
      }

      // 足元が空いている場合：横穴（上に壁・天井が被さっているか）をチェック
      const floorY = findFloorSubYBelow(tx, tz, baseSubY + 1);
      loose = getLooseSoilAtFloor(tx, tz, floorY, areaId);
      effectiveTop = floorY + loose;
      const diff = effectiveTop - baseSubY;

      let hasOverheadWall = false;
      for (let up = 1; up <= 10; up++) {
        if (hasSolidTerrainAtAbsSubY(tx, effectiveTop + up, tz)) {
          hasOverheadWall = true;
          break;
        }
      }

      if (hasOverheadWall) {
        const diffPart = diff === 0 ? '' : (diff > 0 ? `+${diff}` : `${diff}`);
        notes.push(`${d.name}:横穴${diffPart}(上壁あり)`);
      } else if (diff > 0) {
        notes.push(`${d.name}:+${diff}${loose > 0 ? `(土${loose})` : ''}`);
      } else if (diff < 0) {
        notes.push(`${d.name}:${diff}`);
      } else {
        notes.push(`${d.name}:平`);
      }
      if (loose > 0) nearSoils.push(`${d.name}土${loose}`);
    });

    const isBagFull = AE.state.bag.length >= stats.carryCap;
    const { minOff, maxOff } = getFootprintBounds(stats.wRank);
    let totalReachableSoil = 0;
    for (let ox = minOff - 1; ox <= maxOff + 1; ox++) {
      for (let oz = minOff - 1; oz <= maxOff + 1; oz++) {
        const stacks = getLooseSoilStacksInColumn(absX + ox, absZ + oz, areaId);
        stacks.forEach(s => {
          if (Math.abs(s.floorSubY - baseSubY) <= Math.max(2, stats.digReach)) totalReachableSoil += s.count;
        });
      }
    }

    const nearDrops = (AE.state.droppedItems || []).filter(it =>
      it.areaId === areaId && it.count > 0 && getFootprintEdgeDist(absX, absZ, stats.wRank, it.absX, it.absZ, 1) <= 1
    ).map(it => {
      const meta = ITEM_TAGS[it.id] || { name: it.id, tags: [] };
      const d = getFootprintEdgeDist(absX, absZ, stats.wRank, it.absX, it.absZ, 1);
      const dirLbl = getRelativeDirName(absX, absZ, stats.wRank, it.absX, it.absZ, 1);
      const reachTag = AE.state.inWater ? '水中不可' : (isBagFull ? '満杯でpickup不可' : 'pickup可');
      return `${meta.name}×${it.count}(${dirLbl}${d}・${reachTag})`;
    });
    if (totalReachableSoil > 0) {
      nearDrops.unshift(`散らばり土×${totalReachableSoil}(距離1・${isBagFull ? '満杯でpickup不可' : 'pickup可'})`);
    }

    const soilInBag = AE.state.bag.filter(id => id === 'soil').length;
    const shoreInfo = AE.state.inWater ? getNearestLandShoreInfo(absX, absZ, stats.wRank) : null;

    return {
      inWater: AE.state.inWater,
      inSpring: curInSpring,
      onBuildingId: AE.state.onBuildingId,
      diveDepth: AE.state.diveDepth,
      sleepTurnsLeft: (AE.state.inWater || curInSpring) ? 0 : (AE.state.sleepTurnsLeft || 0),
      exchangeSoilDeposited: AE.state.exchangeSoilDeposited || 0,
      soilInBag,
      absX, absZ, baseSubY,
      bagCount: AE.state.bag.length,
      carryCap: stats.carryCap,
      isBagFull,
      bag: AE.state.bag.map(id => ITEM_TAGS[id] ? ITEM_TAGS[id].name : id),
      surroundingsText: notes.join(' '),
      nearbySoilText: nearSoils.join(' ') || 'なし',
      nearbyItemsText: nearDrops.join('、') || 'なし',
      nearestShoreText: shoreInfo ? `最寄りの島の岸は${shoreInfo.dirName}方向へ${shoreInfo.dist}分割先` : ''
    };
  }

  function runExchangeWithSpot(absX, absZ, baseSubY, stats, areaId, effHooks) {
    if (typeof effHooks.onExchangeAtSpot !== 'function') {
      return { ok: false, motionHint: 'idle', actionLabel: '🍎 ここに交換所はない', physicalResult: 'このエリアに交換所がない' };
    }
    const check = effHooks.onExchangeAtSpot(absX, absZ, stats.wRank);
    if (!check || !check.canExchange) {
      const note = (check && check.tooFarNote) ? check.tooFarNote : '交換所のフチ（距離1分割以内）まで移動して近づく必要あり';
      return { ok: false, motionHint: 'idle', actionLabel: '🍎 交換所が遠くて届かず', physicalResult: note };
    }
    if (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(check.faceAngle)) {
      ROBOT.rotY = check.faceAngle;
    }

    const needTotal = check.needSoil || CONST.EXCHANGE_NEED_SOIL;
    const heldSoils = AE.state.bag.filter(id => id === 'soil').length;
    if (heldSoils <= 0) {
      return {
        ok: false, motionHint: 'idle',
        actionLabel: `🍎 交換用の土を持っていない(現在${AE.state.exchangeSoilDeposited || 0}/${needTotal})`,
        physicalResult: `交換所に着いたが土の塊を持っていなかった（現在預け${AE.state.exchangeSoilDeposited || 0}/${needTotal}個。まずdigで地面を掘りpickupで土を拾う必要あり）`
      };
    }

    let removed = 0;
    for (let i = AE.state.bag.length - 1; i >= 0; i--) {
      if (AE.state.bag[i] === 'soil') {
        AE.state.bag.splice(i, 1);
        removed++;
      }
    }

    const totalNow = (AE.state.exchangeSoilDeposited || 0) + removed;
    const applesEarned = Math.floor(totalNow / needTotal);
    const remainSoil = totalNow % needTotal;
    AE.state.exchangeSoilDeposited = remainSoil;

    let droppedCount = 0;
    for (let a = 0; a < applesEarned; a++) {
      if (AE.state.bag.length < stats.carryCap) {
        AE.state.bag.push('apple');
      } else {
        AE.state.droppedItems.push({ id: 'apple', areaId, absX, absZ, floorSubY: baseSubY, count: 1 });
        droppedCount++;
      }
    }
    saveState();

    if (applesEarned > 0) {
      const dropNote = droppedCount > 0 ? `（持ちきれず${droppedCount}個は足元へ）` : '（手持ちに入った）';
      return {
        ok: true, energyCost: 1, fulfillmentGain: 10, motionHint: 'joy',
        actionLabel: `🍎 土${removed}個を交換しリンゴ×${applesEarned}獲得！(残${remainSoil}/${needTotal})`,
        physicalResult: `交換所へ土を${removed}個預けて累計${needTotal}個達成し、リンゴを${applesEarned}個獲得した${dropNote}（次の交換まで土${remainSoil}/${needTotal}）`
      };
    }

    const moreNeed = needTotal - remainSoil;
    return {
      ok: true, energyCost: 1, fulfillmentGain: 3, motionHint: 'carry',
      actionLabel: `🟫 交換所へ土${removed}個を預けた(${remainSoil}/${needTotal}・あと${moreNeed}個)`,
      physicalResult: `交換所へ土を${removed}個預けた（現在${remainSoil}/${needTotal}個。あと${moreNeed}個預けるとリンゴ1個と交換できる）`
    };
  }

  // --- 基本アクション実行ハブ ---
  function executeAction(cmd = {}, hooks = {}) {
    const effHooks = resolveHooks(hooks);
    const action = String(cmd.action || 'rest').toLowerCase();
    const dir = cmd.dir || { name: '南', dx: 0, dz: 1, rot: 0 };
    const target = String(cmd.target || '').toLowerCase();
    const reqStepsRaw = Number(cmd.steps || 0);
    const reqCountRaw = Number(cmd.count || 0);
    const lifeObj = cmd.lifeObj || (typeof life !== 'undefined' ? life : null);
    const stats = getBodyStats();
    const areaId = getCurAreaId();
    const { absX, absZ } = getRobotAbsPos();
    const baseSubY = getRobotBaseSubY();
    const dName = (dir && dir.name) ? dir.name.replace('(斜め)', '') : '正面';

    AE.state.inSpring = !AE.state.inWater && isOverlappingSpring(absX, absZ, stats.wRank);
    if (action !== 'rest' || AE.state.inWater || AE.state.inSpring) AE.state.sleepTurnsLeft = 0;

    const directionalActions = ['move', 'swim', 'dig', 'place', 'throw', 'push', 'posture'];
    if (directionalActions.includes(action) && dir && Number.isFinite(dir.rot) && typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = dir.rot;
    }

    const fumbleReason = checkConditionFumble(action, target, lifeObj);
    if (fumbleReason) {
      return {
        ok: false, energyCost: 2, motionHint: 'struggle',
        actionLabel: `💫 ${fumbleReason}`,
        physicalResult: `${action}を試みたが、${fumbleReason}`
      };
    }

    // 0. exchange
    if (action === 'exchange') {
      return runExchangeWithSpot(absX, absZ, baseSubY, stats, areaId, effHooks);
    }

    // 1. move
    if (action === 'move') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      if (dx === 0 && dz === 0) {
        return { ok: false, motionHint: 'idle', actionLabel: '👣 その場で足踏みした', physicalResult: '移動方向が指定されずその場に留まった' };
      }
      const reqSteps = (Number.isFinite(reqStepsRaw) && reqStepsRaw > 0)
        ? Math.max(1, Math.min(stats.moveStep, Math.floor(reqStepsRaw)))
        : Math.min(2, stats.moveStep);

      let curX = absX, curZ = absZ, curY = baseSubY;
      let curInSpring = Boolean(AE.state.inSpring);
      let curPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
      let moved = 0, fallDamageTotal = 0, diveFulfillGain = 0, stopReason = '', lastKind = 'walk';
      let didSplashDive = false, didEnterSpring = false, didEnterSea = false;
      let landedRoofName = '';
      let slidCorner = false;
      const stepPath = [];

      for (let s = 0; s < reqSteps; s++) {
        const mOpts = { fromInSpring: curInSpring };
        let stepDx = dx, stepDz = dz;
        let nx = curX + stepDx, nz = curZ + stepDz;
        let ev = evaluateStepTarget(nx, nz, curY, curPosture, stats, 0, effHooks, mOpts);

        if (!ev.ok && dx !== 0 && dz !== 0) {
          const evX = evaluateStepTarget(curX + dx, curZ, curY, curPosture, stats, 0, effHooks, mOpts);
          const evZ = evaluateStepTarget(curX, curZ + dz, curY, curPosture, stats, 0, effHooks, mOpts);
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

        if (!ev.ok) { stopReason = ev.reason; break; }

        let arcUsed = false;
        let horizSteps = 1;
        if (!AE.state.inWater && !ev.waterfallGameOver && (ev.diffSub <= -3)) {
          const arcRes = resolveArcFallLanding(curX, curZ, curY, stepDx, stepDz, ev, curPosture, stats, effHooks);
          nx = arcRes.absX;
          nz = arcRes.absZ;
          horizSteps = arcRes.horizSteps || 1;
          arcUsed = horizSteps >= 2;
          ev = {
            ok: true,
            waterfallGameOver: Boolean(arcRes.waterfallGameOver),
            enterWater: Boolean(arcRes.enterWater),
            enterSpring: Boolean(arcRes.enterSpring),
            onBuilding: arcRes.onBuilding || null,
            destSubY: arcRes.destSubY,
            nextPosture: arcRes.nextPosture,
            diffSub: arcRes.diffSub,
            stepKind: arcRes.stepKind,
            splash: Boolean(arcRes.splash)
          };
        }

        const stepRotY = Math.atan2(nx - curX, nz - curZ);

        if (ev.waterfallGameOver) {
          stepPath.push({
            absX: nx, absZ: nz, subY: ev.destSubY, posture: 'fall',
            inWater: true, inSpring: false, rotY: stepRotY, stepKind: 'waterfall_fall',
            diffSub: ev.diffSub, horizSteps, splash: false
          });
          AE.state.inSpring = false;
          AE.state.onBuildingId = '';
          applyAbsPositionToRobot(nx, nz, ev.destSubY, 'fall');
          saveState();
          return {
            ok: true, moved: true, stepPath, gameOver: true, gameOverReason: 'waterfall_adventure_200', motionHint: 'fall', energyCost: 5,
            actionLabel: '🌊 冒険心MAXで外洋を越え、大滝から落下した！',
            physicalResult: 'ぼうけん合計200（MAX）に達し、海を越えて滝から落下した（ゲームオーバー）'
          };
        }

        if (ev.enterWater) {
          AE.state.inWater = true; AE.state.inSpring = false; AE.state.onBuildingId = ''; AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          curInSpring = false;
          if (ev.stepKind === 'enter_water') didEnterSea = true;
        } else {
          if (AE.state.inWater) { AE.state.inWater = false; AE.state.diveDepth = 0; AE.state.diveTurns = 0; }
          curInSpring = Boolean(ev.enterSpring);
          AE.state.inSpring = curInSpring;
          AE.state.onBuildingId = ev.onBuilding ? ev.onBuilding.id : '';
          if (ev.stepKind === 'enter_spring') didEnterSpring = true;
          if (ev.onBuilding && (ev.diffSub || 0) < 0) landedRoofName = ev.onBuilding.name;
        }

        const isSplashHere = Boolean(ev.splash);
        if (isSplashHere) {
          didSplashDive = true;
          fallDamageTotal += computeWaterFallDamage(-(ev.diffSub || 0), stats);
          diveFulfillGain += 1;
        } else if (ev.stepKind === 'high_drop' || ev.stepKind === 'arc_fall') {
          fallDamageTotal += computeFallDamage(-(ev.diffSub || 0), stats);
        }

        curX = nx; curZ = nz; curY = ev.destSubY; curPosture = ev.nextPosture;
        lastKind = ev.stepKind;
        moved += horizSteps;

        stepPath.push({
          absX: curX,
          absZ: curZ,
          subY: curY,
          posture: curPosture,
          inWater: Boolean(AE.state.inWater),
          inSpring: curInSpring,
          rotY: stepRotY,
          stepKind: ev.stepKind,
          diffSub: ev.diffSub,
          horizSteps,
          splash: isSplashHere
        });

        if (arcUsed || ev.stepKind === 'enter_spring' || ev.stepKind === 'enter_water' || ev.stepKind === 'scramble_climb' || ev.stepKind === 'high_drop' || ev.stepKind === 'arc_fall' || ev.stepKind === 'land_from_water') break;
      }

      if (moved > 0) {
        if (typeof ROBOT !== 'undefined' && ROBOT && stepPath.length > 0) {
          ROBOT.rotY = stepPath[stepPath.length - 1].rotY;
        }
        applyAbsPositionToRobot(curX, curZ, curY, curPosture);
        const newlyDiscovered = checkAndRecordVitalLocations(curX, curZ, stats.wRank, areaId);
        saveState();

        const dmgText = fallDamageTotal > 0 ? `（水軽減落下ダメージ-${fallDamageTotal}）` : '';
        const landDmgText = fallDamageTotal > 0 ? `（落下ダメージ-${fallDamageTotal}）` : '';
        const slideNote = slidCorner ? '（角を避けて回り込み）' : '';
        const stopText = stopReason ? `。途中で${stopReason}` : '';
        const discText = newlyDiscovered.length
          ? `【📍${newlyDiscovered.map(f => f.name).join('・')}を手帳に記録】`
          : '';

        let labelText = `👣 ${dName}へ${moved}分割移動${slideNote}${landDmgText}${discText}`;
        let resultText = `${dName}へ${moved}分割移動した${slideNote}${landDmgText}${stopText}${discText}`;
        if (didEnterSpring && didSplashDive) {
          labelText = `💦 高い場所から弧を描いて湧き水へ着水（水しぶき・充実+1）${dmgText}${discText}`;
          resultText = `高い場所から弧を描いて湧き水へ飛び込み水しぶきが上がった（浅瀬に浸かり充実+1）${dmgText}${discText}`;
        } else if (didEnterSea && didSplashDive) {
          labelText = `💦 ${dName}の海へ飛び込んだ（水しぶき・充実+1）${dmgText}`;
          resultText = `${dName}の海へ高い岸から飛び込み水しぶきが上がった（充実+1）${dmgText}`;
        } else if (didEnterSea) {
          labelText = `🌊 ${dName}の海へ静かに入った`;
          resultText = `${dName}の海へ平らな岸から静かに入った（水しぶきなし）`;
        } else if (landedRoofName) {
          labelText = `🏠 高所から${landedRoofName}の屋根へ着地した${landDmgText}${discText}`;
          resultText = `高所から弧を描いて${landedRoofName}の屋根の上へ着地した${landDmgText}${discText}`;
        }

        return {
          ok: true, moved: true, stepPath, newlyDiscovered, fallDamage: fallDamageTotal,
          fulfillmentGain: diveFulfillGain,
          energyCost: AE.state.inWater ? 5 : Math.max(1, Math.ceil(moved * 0.7)),
          thirstCost: AE.state.inWater ? 2 : (moved >= 4 ? 1 : 0),
          hungerCost: AE.state.inWater ? 2 : (moved >= 4 ? 1 : 0),
          motionHint: AE.state.inWater ? 'swim' : lastKind,
          actionLabel: labelText,
          physicalResult: resultText
        };
      }
      return {
        ok: false, moved: false, motionHint: 'blocked',
        actionLabel: `🚫 ${dName}へ進めなかった（${stopReason}）`,
        physicalResult: `${dName}へ進めず（${stopReason}）`
      };
    }

    // 2. swim / dive
    if (action === 'swim' || action === 'dive') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      if (!AE.state.inWater) {
        const nx = absX + (dx || 0), nz = absZ + (dz || 1);
        if (isInsideSwimmableSeaAbs(nx, nz)) {
          AE.state.inWater = true;
          AE.state.inSpring = false;
          AE.state.onBuildingId = '';
          AE.state.diveDepth = (action === 'dive') ? 1 : 0;
          AE.state.diveTurns = (action === 'dive') ? 1 : 0;
          const subY = CONST.WATER_SURFACE_SUB_Y - AE.state.diveDepth;
          const diffSub = subY - baseSubY;
          const isSplash = (diffSub < 0);
          const waterDmg = isSplash ? computeWaterFallDamage(-diffSub, stats) : 0;
          const fulfillUp = isSplash ? 1 : 0;
          const rotY = Math.atan2(nx - absX, nz - absZ);
          applyAbsPositionToRobot(nx, nz, subY, 'swim');
          saveState();
          const dmgText = waterDmg > 0 ? `（水軽減落下ダメージ-${waterDmg}）` : '';
          return {
            ok: true, moved: true, fallDamage: waterDmg, fulfillmentGain: fulfillUp,
            stepPath: [{ absX: nx, absZ: nz, subY, posture: 'swim', inWater: true, inSpring: false, rotY, stepKind: 'enter_water', diffSub, horizSteps: 1, splash: isSplash }],
            energyCost: 5, thirstCost: 1, hungerCost: 2,
            motionHint: action === 'dive' ? 'dive' : 'swim',
            actionLabel: isSplash
              ? (action === 'dive' ? `💦 海へ飛び込み潜った（充実+1）${dmgText}` : `💦 海へ飛び込んだ（水しぶき・充実+1）${dmgText}`)
              : (action === 'dive' ? '🤿 海へ静かに潜った' : '🏊 海へ静かに入って泳ぎ始めた'),
            physicalResult: isSplash
              ? `岸から海へ飛び込み水しぶきが上がった（充実+1）${dmgText}`
              : (action === 'dive' ? '平らな岸から海へ静かに潜った' : '平らな岸から海へ静かに入って泳ぎ始めた')
          };
        }
        if (action === 'swim' && isOverlappingSpring(nx, nz, stats.wRank)) {
          const ev = evaluateStepTarget(nx, nz, baseSubY, 'stand', stats, 0, effHooks, { fromInSpring: AE.state.inSpring, forceSpringEnter: true });
          if (ev.ok && ev.enterSpring) {
            const isSplash = Boolean(ev.splash);
            const waterDmg = isSplash ? computeWaterFallDamage(-(ev.diffSub || 0), stats) : 0;
            const fulfillUp = isSplash ? 1 : 0;
            const rotY = Math.atan2(nx - absX, nz - absZ);
            AE.state.inSpring = true;
            AE.state.onBuildingId = '';
            applyAbsPositionToRobot(nx, nz, ev.destSubY, ev.nextPosture);
            const newlyDiscovered = checkAndRecordVitalLocations(nx, nz, stats.wRank, areaId);
            saveState();
            const dmgText = waterDmg > 0 ? `（水軽減落下ダメージ-${waterDmg}）` : '';
            const discText = newlyDiscovered.length ? `【📍${newlyDiscovered.map(f => f.name).join('・')}を手帳に記録】` : '';
            return {
              ok: true, moved: true, newlyDiscovered, fallDamage: waterDmg, fulfillmentGain: fulfillUp,
              stepPath: [{ absX: nx, absZ: nz, subY: ev.destSubY, posture: ev.nextPosture, inWater: false, inSpring: true, rotY, stepKind: 'enter_spring', diffSub: ev.diffSub, horizSteps: 1, splash: isSplash }],
              energyCost: 2, motionHint: 'enter_spring',
              actionLabel: (isSplash ? `💦 湧き水へ飛び込んだ（水しぶき・充実+1）${dmgText}` : '💧 湧き水（浅瀬）の中へ静かに入った') + discText,
              physicalResult: (isSplash ? `湧き水へ飛び込んで水しぶきが上がった（充実+1）${dmgText}` : '湧き水（浅瀬）の中へ静かに入って浸かった') + discText
            };
          }
        }
        return { ok: false, motionHint: 'idle', actionLabel: '🏊 ここは陸地のため泳げなかった', physicalResult: '陸地のため泳げなかった' };
      }

      if (action === 'dive') {
        if (target === 'up' || target === 'surface') {
          AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          applyAbsPositionToRobot(absX, absZ, CONST.WATER_SURFACE_SUB_Y, 'swim');
          saveState();
          return { ok: true, energyCost: 3, motionHint: 'swim', actionLabel: '🏊 水面へ浮上した', physicalResult: '水面へ浮上した' };
        }
        AE.state.diveTurns = (AE.state.diveTurns || 0) + 1;
        if (AE.state.diveTurns > CONST.MAX_DIVE_TURNS) {
          AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          applyAbsPositionToRobot(absX, absZ, CONST.WATER_SURFACE_SUB_Y, 'swim');
          saveState();
          return { ok: true, energyCost: 5, motionHint: 'swim', actionLabel: '😮‍💨 息継ぎのため自動で水面へ浮上した', physicalResult: '息が苦しくなり自動で水面へ浮上した' };
        }
        AE.state.diveDepth = Math.min(2, (AE.state.diveDepth || 0) + 1);
        applyAbsPositionToRobot(absX, absZ, CONST.WATER_SURFACE_SUB_Y - AE.state.diveDepth, 'dive');
        saveState();
        return { ok: true, energyCost: 6, thirstCost: 1, hungerCost: 2, motionHint: 'dive', actionLabel: `🤿 深さ${AE.state.diveDepth}へ潜った`, physicalResult: `海中の深さ${AE.state.diveDepth}へ潜った` };
      }

      const nx = absX + dx, nz = absZ + dz;
      const swimRotY = (dx !== 0 || dz !== 0) ? Math.atan2(dx, dz) : ((typeof ROBOT !== 'undefined' && ROBOT) ? (ROBOT.rotY || 0) : 0);
      if (isBeyondWaterfallEdgeAbs(nx, nz)) {
        if (isAdventureMax200()) {
          applyAbsPositionToRobot(nx, nz, -25, 'fall');
          saveState();
          return {
            ok: true, moved: true,
            stepPath: [{ absX: nx, absZ: nz, subY: -25, posture: 'fall', inWater: true, inSpring: false, rotY: swimRotY, stepKind: 'waterfall_fall', diffSub: -20, horizSteps: 1, splash: false }],
            gameOver: true, gameOverReason: 'waterfall_adventure_200', motionHint: 'fall', energyCost: 5,
            actionLabel: '🌊 冒険心MAXで大滝から落下した！',
            physicalResult: 'ぼうけん合計200（MAX）で大滝から落下した（ゲームオーバー）'
          };
        }
        return { ok: false, motionHint: 'swim', actionLabel: '🌊 滝の強い流れに押し戻された', physicalResult: '外洋の滝の強い流れに押し戻された' };
      }
      if (isInsideLandAbs(nx, nz)) {
        const curSeaY = getRobotBaseSubY();
        const ev = evaluateStepTarget(nx, nz, curSeaY, 'swim', stats, 0, effHooks, { fromInSpring: false });
        if (!ev.ok) {
          const wallDiff = Number.isFinite(ev.wallDiff) ? ev.wallDiff : measureLandWallDiffFromSea(nx, nz, curSeaY, areaId);
          const hint = (AE.state.diveDepth > 0)
            ? 'まずdive(target:up)で水面へ浮上してから上陸する必要あり'
            : (wallDiff > 0
              ? `岸が+${wallDiff}段あり高すぎる（左右の低い平地岸へ泳ぐか、正面をdigで削る必要あり）`
              : ev.reason);
          return {
            ok: false, motionHint: 'swim',
            actionLabel: `🧱 岸が高くて上がれなかった（${ev.reason}）`,
            physicalResult: `海から${dName}へ上陸失敗：${hint}`
          };
        }
        AE.state.inWater = false; AE.state.inSpring = Boolean(ev.enterSpring); AE.state.onBuildingId = ''; AE.state.diveDepth = 0; AE.state.diveTurns = 0;
        applyAbsPositionToRobot(nx, nz, ev.destSubY, ev.nextPosture);
        checkAndRecordVitalLocations(nx, nz, stats.wRank, areaId);
        saveState();
        return {
          ok: true, moved: true,
          stepPath: [{ absX: nx, absZ: nz, subY: ev.destSubY, posture: ev.nextPosture, inWater: false, inSpring: Boolean(ev.enterSpring), rotY: swimRotY, stepKind: 'land_from_water', diffSub: ev.destSubY - curSeaY, horizSteps: 1, splash: false }],
          energyCost: 4, motionHint: 'scramble_climb',
          actionLabel: `🏖️ 海から${dName}の岸へ上がった`, physicalResult: `海から${dName}の岸へ上陸した`
        };
      }
      const nextSeaY = CONST.WATER_SURFACE_SUB_Y - (AE.state.diveDepth || 0);
      const nextSeaPosture = AE.state.diveDepth > 0 ? 'dive' : 'swim';
      applyAbsPositionToRobot(nx, nz, nextSeaY, nextSeaPosture);
      saveState();
      return {
        ok: true, moved: true,
        stepPath: [{ absX: nx, absZ: nz, subY: nextSeaY, posture: nextSeaPosture, inWater: true, inSpring: false, rotY: swimRotY, stepKind: 'swim', diffSub: 0, horizSteps: 1, splash: false }],
        energyCost: 4, thirstCost: 1, hungerCost: 1, motionHint: nextSeaPosture,
        actionLabel: `🏊 ${dName}へ1分割泳いだ`, physicalResult: `${dName}へ1分割泳いだ`
      };
    }

    // 3. posture
    if (action === 'posture') {
      if (AE.state.inWater) return { ok: false, motionHint: 'swim', actionLabel: '🏊 水中では姿勢を変えられなかった', physicalResult: '水中のため姿勢切替不可' };
      if (target === 'crouch' || target === 'crawl') {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'crawl';
        return { ok: true, energyCost: 1, motionHint: 'crawl', actionLabel: '🧎 しゃがみ姿勢になった', physicalResult: 'しゃがみ姿勢になった' };
      }
      if (target === 'stand') {
        const clear = getCeilingClearanceSubAt(absX, absZ, baseSubY, stats.wRank, stats.climbMax);
        if (clear < stats.standH) return { ok: false, motionHint: 'crawl', actionLabel: '🚫 天井が低く立てなかった', physicalResult: `頭上の空き${clear}段で立ち上がれず` };
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'stand';
        return { ok: true, energyCost: 1, motionHint: 'stand', actionLabel: '🧍 立ち上がった', physicalResult: '立ち上がった' };
      }
      if (target === 'sit') {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'sit';
        return { ok: true, energyCost: 0, motionHint: 'sit', actionLabel: '🪑 座った', physicalResult: 'その場に座った' };
      }
      if (target === 'jump') {
        const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
        const clear = getCeilingClearanceSubAt(absX, absZ, baseSubY, stats.wRank, stats.climbMax);
        if (clear <= stats.bodyHeight) return { ok: false, motionHint: 'idle', actionLabel: '🚫 天井がつかえジャンプ不可', physicalResult: '頭上余裕なしでジャンプ不可' };
        if (dx !== 0 || dz !== 0) {
          const ev = evaluateStepTarget(absX + dx, absZ + dz, baseSubY, 'stand', stats, 1, effHooks, { fromInSpring: AE.state.inSpring, forceSpringEnter: true });
          if (ev.ok && !ev.waterfallGameOver) {
            AE.state.inWater = Boolean(ev.enterWater);
            AE.state.inSpring = Boolean(ev.enterSpring);
            AE.state.onBuildingId = ev.onBuilding ? ev.onBuilding.id : '';
            const jRot = Math.atan2(dx, dz);
            const jDiff = ev.destSubY - baseSubY;
            const jKind = ev.enterWater ? 'enter_water' : (ev.enterSpring ? 'enter_spring' : 'jump_step');
            const jSplash = (ev.enterWater || ev.enterSpring) && (jDiff < 0);
            const jDmg = jSplash ? computeWaterFallDamage(-jDiff, stats) : 0;
            const jFul = jSplash ? 1 : 0;
            applyAbsPositionToRobot(absX + dx, absZ + dz, ev.destSubY, ev.nextPosture);
            checkAndRecordVitalLocations(absX + dx, absZ + dz, stats.wRank, areaId);
            saveState();
            const dmgText = jDmg > 0 ? `（水軽減落下ダメージ-${jDmg}）` : '';
            return {
              ok: true, moved: true, fallDamage: jDmg, fulfillmentGain: jFul,
              stepPath: [{ absX: absX + dx, absZ: absZ + dz, subY: ev.destSubY, posture: ev.nextPosture, inWater: Boolean(ev.enterWater), inSpring: Boolean(ev.enterSpring), rotY: jRot, stepKind: jKind, diffSub: jDiff, horizSteps: 1, splash: jSplash }],
              energyCost: 5, thirstCost: 1, motionHint: 'jump',
              actionLabel: jSplash ? `💦 ${dName}へジャンプ飛び込み（水しぶき・充実+1）${dmgText}` : `🦘 ${dName}へジャンプした`,
              physicalResult: jSplash ? `${dName}の水場へ飛び込み水しぶきが上がった（充実+1）${dmgText}` : `${dName}へ1分割ジャンプした`
            };
          }
        }
        return { ok: true, energyCost: 4, motionHint: 'jump', actionLabel: '🦘 その場でジャンプした', physicalResult: 'その場でジャンプした' };
      }
      return { ok: true, energyCost: 0, motionHint: 'look', actionLabel: `👀 ${dName}を見渡した`, physicalResult: `${dName}を見渡した` };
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

      let hitProtected = false;
      let hitObstacleLabel = '';
      let dugCount = 0;
      let overheadDugCount = 0;
      let baggedCount = 0;
      let scatteredCount = 0;
      let droppedBackCount = 0;
      let usedMode = primaryMode;
      const dugList = [];

      const runDigPass = (modeName) => {
        const candidates = buildDigCandidates(modeName, absX, absZ, baseSubY, dx, dz, stats);
        let dugInPass = 0;
        while (dugCount < maxDig) {
          let pickedCell = null;
          for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i];
            if (c.done) continue;

            if (typeof effHooks.checkOverlapObstacle === 'function') {
              const obs = effHooks.checkOverlapObstacle(c.absX, c.absZ, 1);
              if (obs && obs.blocked) {
                if (!hitObstacleLabel) hitObstacleLabel = extractObstacleShortLabel(obs);
                c.done = true;
                continue;
              }
            }
            const bld = findOverlappingBuilding(c.absX, c.absZ, 1, areaId);
            if (bld) {
              if (!hitObstacleLabel) hitObstacleLabel = bld.name;
              c.done = true;
              continue;
            }

            const tX = absToTile(c.absX), tZ = absToTile(c.absZ), yInfo = subYToLvSy(c.subY);
            if (!hasSolidTerrainSubVoxel(tX.tile, tZ.tile, yInfo.lv, tX.sub, yInfo.sy, tZ.sub)) {
              c.done = true;
              continue;
            }
            if (isWaterProtectedCell(tX.tile, tZ.tile, yInfo.lv, tX.sub, yInfo.sy, tZ.sub)) {
              hitProtected = true;
              c.done = true;
              continue;
            }
            if (!isExposedToAir(tX.tile, tZ.tile, yInfo.lv, tX.sub, yInfo.sy, tZ.sub)) {
              continue;
            }

            pickedCell = { c, tX, tZ, yInfo };
            break;
          }

          if (!pickedCell) break;
          pickedCell.c.done = true;

          const { c, tX, tZ, yInfo } = pickedCell;
          const chipKey = `${tX.tile},${tZ.tile},${yInfo.lv}`;
          const tag = `${tX.sub},${yInfo.sy},${tZ.sub}`;
          if (typeof CHIP_MAP !== 'undefined') {
            if (!CHIP_MAP[chipKey]) CHIP_MAP[chipKey] = {};
            CHIP_MAP[chipKey][tag] = true;
          }
          const stateKey = `${areaId}|${chipKey}`;
          if (!AE.state.dugCells[stateKey]) AE.state.dugCells[stateKey] = [];
          if (!AE.state.dugCells[stateKey].includes(tag)) AE.state.dugCells[stateKey].push(tag);

          dugList.push({ absX: c.absX, absZ: c.absZ, subY: c.subY, isOverhead: Boolean(c.isOverhead) });
          if (c.isOverhead) overheadDugCount++;
          dugCount++;
          dugInPass++;
        }
        return dugInPass;
      };

      for (let m = 0; m < modeOrder.length && dugCount === 0; m++) {
        const gained = runDigPass(modeOrder[m]);
        if (gained > 0) usedMode = modeOrder[m];
      }

      if (dugCount === 0) {
        const modeJa = primaryMode === 'under' ? '真下' : (primaryMode === 'up' ? '真上' : `${dName}の正面`);
        let reason;
        if (hitObstacleLabel) {
          reason = `${modeJa}は${hitObstacleLabel}があり掘れない`;
        } else if (hitProtected) {
          reason = `${modeJa}は水面下の保護壁で掘れない`;
        } else {
          reason = `${modeJa}(リーチ${stats.digReach}分割)に手が届く土がない（すでに掘られているか空洞）`;
        }
        return { ok: false, motionHint: 'dig', actionLabel: `✋ ${modeJa}は掘れなかった`, physicalResult: reason };
      }

      let digDropSub = 0;
      let underFallDmg = 0;
      const stepPath = [];
      let curSubY = baseSubY;

      if (!AE.state.inWater) {
        const newFloorY = computeFootprintGravityFloorSubY(absX, absZ, stats.wRank, baseSubY, true);
        if (newFloorY < baseSubY) {
          digDropSub = baseSubY - newFloorY;
          curSubY = newFloorY;
          underFallDmg = computeUnderDigFallDamage(digDropSub, stats);

          const curPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
          const clear = getCeilingClearanceSubAt(absX, absZ, newFloorY, stats.wRank, 0);
          let nextPosture = (curPosture === 'sit') ? 'stand' : curPosture;
          if (nextPosture === 'stand' && clear < stats.standH && clear >= stats.crawlH) {
            nextPosture = 'crawl';
          }
          applyAbsPositionToRobot(absX, absZ, newFloorY, nextPosture);
          stepPath.push({
            absX,
            absZ,
            subY: newFloorY,
            posture: nextPosture,
            inWater: false,
            inSpring: isOverlappingSpring(absX, absZ, stats.wRank),
            rotY: (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : 0,
            stepKind: underFallDmg > 0 ? 'high_drop' : 'safe_drop',
            diffSub: -digDropSub,
            horizSteps: 0,
            splash: false
          });
        }
      }

      dugList.forEach(t => {
        const spot = findScatterLandingSpot(t.absX, t.absZ, t.subY, absX, absZ, curSubY, stats, areaId, effHooks);
        if (spot) {
          addLooseSoilAtFloor(spot.absX, spot.absZ, spot.floorSubY, 1, areaId);
          scatteredCount++;
        } else if (AE.state.bag.length < stats.carryCap) {
          AE.state.bag.push('soil');
          baggedCount++;
        } else {
          const fy = findFloorSubYBelow(t.absX, t.absZ, Math.max(t.subY, curSubY));
          addLooseSoilAtFloor(t.absX, t.absZ, fy, 1, areaId);
          droppedBackCount++;
        }
      });

      const overheadDmg = computeOverheadDigDamage(overheadDugCount, stats);
      const totalDigDamage = underFallDmg + overheadDmg;

      saveState();

      const modeLabel = usedMode === 'under' ? '真下' : (usedMode === 'up' ? '真上' : dName);
      const soilNotes = [];
      if (scatteredCount > 0) soilNotes.push(`周囲へ${scatteredCount}個散らばった`);
      if (baggedCount > 0) soilNotes.push(`狭い穴のため${baggedCount}個を手持ちへ入れた`);
      if (droppedBackCount > 0) soilNotes.push(`手持ち満杯で${droppedBackCount}個が足元に残った`);

      const eventNotes = [];
      if (digDropSub > 0) {
        eventNotes.push(
          underFallDmg > 0
            ? `足場が抜けて${digDropSub}段落下(ダメージ-${underFallDmg})`
            : `足場が抜けて${digDropSub}段下へ降りた(無傷)`
        );
      }
      if (overheadDmg > 0) {
        eventNotes.push(`真上の土${overheadDugCount}個をかぶった(土かぶりダメージ-${overheadDmg})`);
      }

      const extraText = eventNotes.length ? `・${eventNotes.join('・')}` : '';
      return {
        ok: true,
        moved: digDropSub > 0,
        stepPath,
        fallDamage: totalDigDamage,
        energyCost: dugCount >= 10 ? 7 : (dugCount >= 4 ? 5 : 4),
        thirstCost: dugCount >= 10 ? 3 : 2,
        hungerCost: dugCount >= 10 ? 3 : 2,
        motionHint: totalDigDamage > 0 ? 'struggle' : 'dig',
        actionLabel: `✋ ${modeLabel}の土を${dugCount}分割掘った${extraText}`,
        physicalResult: `${modeLabel}を素手で${dugCount}分割掘り、${soilNotes.join('・')}${extraText}`
      };
    }

    // 5. place
    if (action === 'place') {
      let placeIdx = -1;
      if (target && target !== 'none' && target !== 'front' && ITEM_TAGS[target]) {
        placeIdx = AE.state.bag.findIndex(id => id === target && hasTag(id, '置ける'));
      }
      if (placeIdx < 0) placeIdx = AE.state.bag.findIndex(id => hasTag(id, '積める'));
      if (placeIdx < 0) placeIdx = AE.state.bag.findIndex(id => hasTag(id, '置ける'));
      if (placeIdx < 0) return { ok: false, motionHint: 'idle', actionLabel: '🟫 置けるものを持っていない', physicalResult: '手元に置ける土やアイテムなし' };

      const itemId = AE.state.bag[placeIdx];
      const meta = ITEM_TAGS[itemId] || { name: itemId };
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 1);
      const edge = getFrontEdgeOffset(dx, dz, stats.wRank);
      const tx = absX + edge.ox, tz = absZ + edge.oz;
      if (!isInsideLandAbs(tx, tz)) return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${dName}は海のため置けず`, physicalResult: `${dName}は海の上で置けず` };
      if (typeof effHooks.checkOverlapObstacle === 'function') {
        const obs = effHooks.checkOverlapObstacle(tx, tz, 1);
        if (obs && obs.blocked) return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${dName}は塞がっていて置けず`, physicalResult: `${dName}は${extractObstacleShortLabel(obs)}があり置けず` };
      }

      const floorY = findFloorSubYBelow(tx, tz, baseSubY + stats.digReach + 1);
      const curStack = getLooseSoilAtFloor(tx, tz, floorY, areaId);
      if (curStack >= stats.maxStackHeight) {
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 積み上限(${stats.maxStackHeight}段)`, physicalResult: `${dName}は積み上限(${stats.maxStackHeight}段)で置けず` };
      }
      AE.state.bag.splice(placeIdx, 1);
      if (itemId === 'soil') addLooseSoilAtFloor(tx, tz, floorY, 1, areaId);
      else AE.state.droppedItems.push({ id: itemId, areaId, absX: tx, absZ: tz, floorSubY: floorY + curStack, count: 1 });
      saveState();
      const heightNow = curStack + 1;
      const wallWarn = (itemId === 'soil' && heightNow > stats.climbMax) ? '(壁化)' : '';
      return {
        ok: true, energyCost: 2, motionHint: 'place',
        actionLabel: `🟫 ${dName}へ${meta.name}を積んだ(計${heightNow}段)`,
        physicalResult: `${dName}へ${meta.name}を積んだ(計${heightNow}段)${wallWarn}`
      };
    }

    // 6. pickup
    if (action === 'pickup') {
      if (AE.state.bag.length >= stats.carryCap) {
        return { ok: false, motionHint: 'idle', actionLabel: `🤲 持ち運び上限(${stats.carryCap}個)`, physicalResult: `持ち運び上限(${stats.carryCap}個)で拾えず` };
      }
      for (let i = AE.state.droppedItems.length - 1; i >= 0; i--) {
        const it = AE.state.droppedItems[i];
        if (it.areaId !== areaId || it.count <= 0 || !hasTag(it.id, '持てる')) continue;
        if (getFootprintEdgeDist(absX, absZ, stats.wRank, it.absX, it.absZ, 1) <= 1) {
          if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = getAngleBetweenFootprints(absX, absZ, stats.wRank, it.absX, it.absZ, 1);
          it.count -= 1;
          if (it.count <= 0) AE.state.droppedItems.splice(i, 1);
          AE.state.bag.push(it.id);
          saveState();
          const meta = ITEM_TAGS[it.id] || { name: it.id };
          return { ok: true, energyCost: 1, motionHint: 'pickup', actionLabel: `🤲 ${meta.name}を拾った(${AE.state.bag.length}/${stats.carryCap})`, physicalResult: `${meta.name}を拾った(${AE.state.bag.length}/${stats.carryCap})` };
        }
      }
      if (typeof effHooks.onPickupWorldItem === 'function') {
        const picked = effHooks.onPickupWorldItem(absX, absZ, stats.wRank);
        if (picked && picked.picked) {
          if (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(picked.faceAngle)) ROBOT.rotY = picked.faceAngle;
          AE.state.bag.push(picked.itemId);
          saveState();
          return { ok: true, energyCost: 1, motionHint: 'pickup', actionLabel: `🤲 ${picked.itemName}を拾った(${AE.state.bag.length}/${stats.carryCap})`, physicalResult: `${picked.itemName}を拾った(${AE.state.bag.length}/${stats.carryCap})` };
        }
      }
      const { minOff, maxOff } = getFootprintBounds(stats.wRank);
      for (let ox = minOff - 1; ox <= maxOff + 1; ox++) {
        for (let oz = minOff - 1; oz <= maxOff + 1; oz++) {
          const tx = absX + ox, tz = absZ + oz;
          const stacks = getLooseSoilStacksInColumn(tx, tz, areaId);
          const st = stacks.find(s => s.count > 0 && Math.abs(s.floorSubY - baseSubY) <= Math.max(2, stats.digReach));
          if (st) {
            if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = getAngleBetweenFootprints(absX, absZ, stats.wRank, tx, tz, 1);
            addLooseSoilAtFloor(tx, tz, st.floorSubY, -1, areaId);
            AE.state.bag.push('soil');
            saveState();
            return { ok: true, energyCost: 1, motionHint: 'pickup', actionLabel: `🤲 散らばり土を拾った(${AE.state.bag.length}/${stats.carryCap})`, physicalResult: `散らばり土を1個拾った(${AE.state.bag.length}/${stats.carryCap})` };
          }
        }
      }
      return { ok: false, motionHint: 'idle', actionLabel: '🤲 距離1分割に拾える物なし', physicalResult: '距離1分割以内に拾える物なし' };
    }

    // 7. give
    if (action === 'give') {
      if (typeof effHooks.onExchangeAtSpot === 'function' && AE.state.bag.includes('soil')) {
        const exCheck = effHooks.onExchangeAtSpot(absX, absZ, stats.wRank);
        if (exCheck && exCheck.canExchange) {
          return runExchangeWithSpot(absX, absZ, baseSubY, stats, areaId, effHooks);
        }
      }
      const giveIdx = AE.state.bag.findIndex(id => hasTag(id, '渡せる'));
      if (giveIdx < 0) return { ok: false, motionHint: 'idle', actionLabel: '🎁 渡せる物なし', physicalResult: '渡せる物なし' };
      const itemId = AE.state.bag[giveIdx];
      const meta = ITEM_TAGS[itemId] || { name: itemId };
      if (typeof effHooks.onGiveToResident === 'function') {
        const res = effHooks.onGiveToResident(itemId, meta, absX, absZ, stats.wRank);
        if (res && res.accepted) {
          if (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(res.faceAngle)) ROBOT.rotY = res.faceAngle;
          AE.state.bag.splice(giveIdx, 1);
          saveState();
          return {
            ok: true, energyCost: 1, fulfillmentGain: 8, motionHint: 'give', talkedResidentId: res.residentId,
            actionLabel: `🎁 ${res.residentName}へ${meta.name}を渡した`,
            physicalResult: `${res.residentName}と向き合って${meta.name}を渡した`
          };
        }
        if (res && res.tooFarNote) return { ok: false, motionHint: 'idle', actionLabel: '🎁 相手が遠くて渡せず', physicalResult: res.tooFarNote };
      }
      return { ok: false, motionHint: 'idle', actionLabel: '🎁 近くに渡せる相手・交換所なし', physicalResult: '距離以内に渡せる住人・交換所なし' };
    }

    // 8. throw / push
    if (action === 'throw' || action === 'push') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 1);
      if (action === 'throw') {
        const throwIdx = AE.state.bag.findIndex(id => hasTag(id, '投げられる'));
        if (throwIdx < 0) return { ok: false, motionHint: 'idle', actionLabel: '🎯 投げる物なし', physicalResult: '投げられる物なし' };
        const itemId = AE.state.bag.splice(throwIdx, 1)[0];
        const meta = ITEM_TAGS[itemId] || { name: itemId };
        let lx = absX, lz = absZ;
        for (let step = 1; step <= stats.throwMaxDist; step++) {
          const tx = absX + dx * step, tz = absZ + dz * step;
          if (!isInsideLandAbs(tx, tz) && !isInsideSwimmableSeaAbs(tx, tz)) break;
          if (isInsideLandAbs(tx, tz) && hasSolidTerrainAtAbsSubY(tx, baseSubY + 1, tz)) break;
          lx = tx; lz = tz;
        }
        if (isInsideLandAbs(lx, lz)) {
          const fy = findFloorSubYBelow(lx, lz, baseSubY + 2);
          if (itemId === 'soil') addLooseSoilAtFloor(lx, lz, fy, 1, areaId);
          else AE.state.droppedItems.push({ id: itemId, areaId, absX: lx, absZ: lz, floorSubY: fy, count: 1 });
        }
        saveState();
        return { ok: true, energyCost: 4, thirstCost: 1, motionHint: 'throw', actionLabel: `🎯 ${dName}へ${meta.name}を投げた`, physicalResult: `${meta.name}を${dName}へ投げた` };
      }

      const edge = getFrontEdgeOffset(dx, dz, stats.wRank);
      const px = absX + edge.ox, pz = absZ + edge.oz;
      const stacks = getLooseSoilStacksInColumn(px, pz, areaId);
      const st = stacks.find(s => s.count > 0 && Math.abs(s.floorSubY - baseSubY) <= Math.max(2, stats.digReach));
      if (st) {
        const nx = px + dx, nz = pz + dz;
        if (isInsideLandAbs(nx, nz) && !hasSolidTerrainAtAbsSubY(nx, baseSubY, nz)) {
          const fy = findFloorSubYBelow(nx, nz, baseSubY + 1);
          addLooseSoilAtFloor(px, pz, st.floorSubY, -1, areaId);
          addLooseSoilAtFloor(nx, nz, fy, 1, areaId);
          saveState();
          return { ok: true, energyCost: 3, motionHint: 'push', actionLabel: `🦵 ${dName}の土を押した`, physicalResult: `${dName}の土を1分割押し動かした` };
        }
        addLooseSoilAtFloor(px, pz, st.floorSubY, -1, areaId);
        saveState();
        return { ok: true, energyCost: 4, motionHint: 'push', actionLabel: `🦵 ${dName}の積み土を蹴り崩した`, physicalResult: `${dName}の積み土を1個蹴り崩し出口を確保した` };
      }
      return { ok: false, motionHint: 'push', actionLabel: `🦵 ${dName}に押せる物なし`, physicalResult: `${dName}に押せる土なし` };
    }

    // 9. eat
    if (action === 'eat') {
      const eatIdx = AE.state.bag.findIndex(id => hasTag(id, '食べられる'));
      if (eatIdx >= 0) {
        const itemId = AE.state.bag.splice(eatIdx, 1)[0];
        const meta = ITEM_TAGS[itemId] || { name: itemId };
        saveState();
        return {
          ok: true, energyCost: 0, hungerGain: stats.eatHungerGain, healthGain: stats.eatHealthGain, fulfillmentGain: 6, motionHint: 'eat',
          actionLabel: `🍎 ${meta.name}を食べた(空腹+${stats.eatHungerGain})`,
          physicalResult: `${meta.name}を食べ空腹+${stats.eatHungerGain}・体力+${stats.eatHealthGain}`
        };
      }
      for (let i = AE.state.droppedItems.length - 1; i >= 0; i--) {
        const it = AE.state.droppedItems[i];
        if (it.areaId !== areaId || it.count <= 0 || !hasTag(it.id, '食べられる')) continue;
        if (getFootprintEdgeDist(absX, absZ, stats.wRank, it.absX, it.absZ, 1) <= 1) {
          it.count -= 1;
          if (it.count <= 0) AE.state.droppedItems.splice(i, 1);
          saveState();
          const meta = ITEM_TAGS[it.id] || { name: it.id };
          return {
            ok: true, energyCost: 0, hungerGain: stats.eatHungerGain, healthGain: stats.eatHealthGain, fulfillmentGain: 6, motionHint: 'eat',
            actionLabel: `🍎 足元の${meta.name}を食べた(空腹+${stats.eatHungerGain})`,
            physicalResult: `足元の${meta.name}を食べ空腹+${stats.eatHungerGain}・体力+${stats.eatHealthGain}`
          };
        }
      }
      if (typeof effHooks.onEatNearby === 'function') {
        const res = effHooks.onEatNearby(absX, absZ, stats.wRank);
        if (res && res.ate) {
          if (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(res.faceAngle)) ROBOT.rotY = res.faceAngle;
          return {
            ok: true, energyCost: 0, hungerGain: stats.eatHungerGain, healthGain: stats.eatHealthGain, fulfillmentGain: 6, motionHint: 'eat',
            actionLabel: `🍎 ${res.foodName}を食べた(空腹+${stats.eatHungerGain})`,
            physicalResult: `${res.foodName}を食べ空腹+${stats.eatHungerGain}・体力+${stats.eatHealthGain}`
          };
        }
        if (res && res.tooFarNote) return { ok: false, motionHint: 'idle', actionLabel: '🍽️ 食べ物が遠くて届かず', physicalResult: res.tooFarNote };
      }
      return { ok: false, motionHint: 'idle', actionLabel: '🍽️ 食べられる物なし', physicalResult: '手元・距離1分割に食べ物なし（digで土を掘りpickupで拾い、交換所で土5個→リンゴ1個に交換できる）' };
    }

    // 10. drink
    if (action === 'drink') {
      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🧂 海水はしょっぱくて飲めず', physicalResult: '海水は飲めない（陸の湧き水スポットへ移動する必要あり）' };
      }

      const spInfo = getSpringSpotInfo();
      if (spInfo && getFootprintEdgeDist(absX, absZ, stats.wRank, spInfo.absX, spInfo.absZ, spInfo.wRank) <= 1) {
        const dy = baseSubY - spInfo.floorSubY;
        if (dy > 0) {
          return {
            ok: false, motionHint: 'idle',
            actionLabel: `💧 高所(+${dy}段)のため湧き水に届かず`,
            physicalResult: `湧き水より${dy}段高い場所にいるため水面に手が届かなかった（降りるか飛び込む必要あり）`
          };
        }
        if (dy < -stats.hRank) {
          return {
            ok: false, motionHint: 'idle',
            actionLabel: `💧 深い穴(${dy}段)のため湧き水に届かず`,
            physicalResult: `湧き水より${-dy}段低い穴の中にいるため水面に手が届かなかった（段差を登る必要あり）`
          };
        }
      }

      if (lifeObj && Number.isFinite(lifeObj.thirst) && lifeObj.thirst >= CONST.DRINK_FULL_THRESHOLD) {
        const curThirst = Math.round(lifeObj.thirst);
        return {
          ok: false, motionHint: 'idle',
          actionLabel: `💧 お腹がタプタプで飲めず(水分${curThirst})`,
          physicalResult: `水分が十分(${curThirst}/100)でお腹がタプタプのため飲めなかった（水分${CONST.DRINK_FULL_THRESHOLD - 1}以下で飲める）`
        };
      }

      if (typeof effHooks.onDrinkFreshWater === 'function') {
        const res = effHooks.onDrinkFreshWater(absX, absZ, stats.wRank);
        if (res && res.drank) {
          if (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(res.faceAngle) && !AE.state.inSpring) ROBOT.rotY = res.faceAngle;
          checkAndRecordVitalLocations(absX, absZ, stats.wRank, areaId);
          return {
            ok: true, energyCost: 0, thirstGain: stats.drinkThirstGain, healthGain: stats.drinkHealthGain, fulfillmentGain: 5, motionHint: 'drink',
            actionLabel: `💧 湧き水を飲んだ(水分+${stats.drinkThirstGain})`,
            physicalResult: `湧き水を飲み水分+${stats.drinkThirstGain}・体力+${stats.drinkHealthGain}`
          };
        }
        if (res && res.tooFarNote) return { ok: false, motionHint: 'idle', actionLabel: '💧 湧き水が遠くて飲めず', physicalResult: res.tooFarNote };
      }
      return { ok: false, motionHint: 'idle', actionLabel: '💧 距離1分割に湧き水なし', physicalResult: '湧き水スポットのフチ(距離1分割以内)にいない' };
    }

    // 11. rest
    if (action === 'rest') {
      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🏊 海中では眠れず', physicalResult: '水中のため睡眠不可' };
      }
      if (AE.state.inSpring) {
        AE.state.sleepTurnsLeft = 0;
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '💧 湧き水の中では眠れず',
          physicalResult: '湧き水(浅瀬)の中では眠れない（陸へ上がってからrestする必要あり）'
        };
      }
      const startingNew = (AE.state.sleepTurnsLeft || 0) <= 0;
      if (startingNew) AE.state.sleepTurnsLeft = CONST.DEFAULT_SLEEP_TURNS - 1;
      else AE.state.sleepTurnsLeft = Math.max(0, AE.state.sleepTurnsLeft - 1);
      saveState();
      const progressNum = CONST.DEFAULT_SLEEP_TURNS - AE.state.sleepTurnsLeft;
      const doneNote = AE.state.sleepTurnsLeft === 0 ? '(起床)' : `(${progressNum}/${CONST.DEFAULT_SLEEP_TURNS}T)`;
      return {
        ok: true, isRestTurn: true, isSleepingTurn: true,
        energyGain: stats.sleepEnergyGain, healthGain: stats.sleepHealthGain, fulfillmentGain: 0, motionHint: 'rest',
        actionLabel: `💤 眠って休んだ${doneNote}`,
        physicalResult: `休養・睡眠${doneNote}(元気+${stats.sleepEnergyGain}・体力+${stats.sleepHealthGain})`
      };
    }

    // 12. talk
    if (action === 'talk') {
      if (typeof effHooks.onTalkWithResident === 'function') {
        const res = effHooks.onTalkWithResident(absX, absZ, stats.wRank);
        if (res && res.talked) {
          if (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(res.faceAngle)) ROBOT.rotY = res.faceAngle;
          return {
            ok: true, energyCost: 1, fulfillmentGain: 2, motionHint: 'talk', talkedResidentId: res.residentId,
            actionLabel: `💬 ${res.residentName}と向き合って会話(充実+2)`,
            physicalResult: `${res.residentName}と向き合って会話した(充実+2)`
          };
        }
        if (res && res.tooFarNote) return { ok: false, motionHint: 'idle', actionLabel: '💬 相手が遠くて会話不可', physicalResult: res.tooFarNote };
      }
      return { ok: false, motionHint: 'idle', actionLabel: '💬 距離2分割に話せる相手なし', physicalResult: '距離2分割以内に住人なし' };
    }

    // play
    if (AE.state.inSpring) {
      return {
        ok: true, energyCost: 3, thirstCost: 0, hungerCost: 1, fulfillmentGain: 10, motionHint: 'play',
        actionLabel: '💦 湧き水の浅瀬で水遊びした',
        physicalResult: '湧き水の浅瀬でぱちゃぱちゃ水遊びした(充実+10)'
      };
    }
    return {
      ok: true, energyCost: 4, thirstCost: 1, hungerCost: 1, fulfillmentGain: 10, motionHint: 'play',
      actionLabel: '🎵 気ままに遊んだ',
      physicalResult: '気ままに遊んだ(充実+10)'
    };
  }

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

    const totalExpBefore = lifeObj.expConfirmed + lifeObj.expToday;
    const expFatigueReduce = totalExpBefore >= 50 ? 1 : 0;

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

    const isZone = lifeObj.fulfillment >= 85;
    lifeObj.isZone = isZone;
    const baseExp = actionRes.ok ? 2 : 1;
    lifeObj.expToday += baseExp + (isZone ? 1 : 0);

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
      let gain = 2;
      if (streak > 0 && streak <= 5) gain += debt;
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
      robotObj.pos = { x: 0, z: 0, lv: 0, sx: 2, sz: 2, subY: 0 };
    }
    AE.state.inWater = false; AE.state.inSpring = false; AE.state.onBuildingId = ''; AE.state.diveDepth = 0; AE.state.diveTurns = 0;
    AE.state.sleepTurnsLeft = 0;
    saveState();
  }

  AE.hasTag = hasTag;
  AE.exportState = exportState;
  AE.importState = importState;
  AE.saveState = saveState;
  AE.loadState = loadState;
  AE.resetState = resetState;
  AE.getFootprintBounds = getFootprintBounds;
  AE.getFootprintRect = getFootprintRect;
  AE.getFootprintEdgeDist = getFootprintEdgeDist;
  AE.getFootprintChebyshevDistToCell = getFootprintChebyshevDistToCell;
  AE.getAngleBetweenFootprints = getAngleBetweenFootprints;
  AE.getRelativeDirName = getRelativeDirName;
  AE.getBuildingsInArea = getBuildingsInArea;
  AE.findOverlappingBuilding = findOverlappingBuilding;
  AE.getSpringSpotInfo = getSpringSpotInfo;
  AE.isOverlappingSpring = isOverlappingSpring;
  AE.getVitalFacilitiesInArea = getVitalFacilitiesInArea;
  AE.checkAndRecordVitalLocations = checkAndRecordVitalLocations;
  AE.addAiNotebookMemo = addAiNotebookMemo;
  AE.getNotebookSummaryData = getNotebookSummaryData;
  AE.getCameraVisionAndNotebookSummary = getCameraVisionAndNotebookSummary;
  AE.getNearestLandShoreInfo = getNearestLandShoreInfo;
  AE.computeMetabolismBySizeAvg = computeMetabolismBySizeAvg;
  AE.getBodyStats = getBodyStats;
  AE.computeArcHorizontalDist = computeArcHorizontalDist;
  AE.computeFallDamage = computeFallDamage;
  AE.computeUnderDigFallDamage = computeUnderDigFallDamage;
  AE.computeOverheadDigDamage = computeOverheadDigDamage;
  AE.computeWaterFallDamage = computeWaterFallDamage;
  AE.isAdventureMax200 = isAdventureMax200;
  AE.getRobotAbsPos = getRobotAbsPos;
  AE.getRobotBaseSubY = getRobotBaseSubY;
  AE.hasSolidTerrainAtAbsSubY = hasSolidTerrainAtAbsSubY;
  AE.getGroundYAtWorldXZ = getGroundYAtWorldXZ;
  AE.computeFootprintGravityFloorSubY = computeFootprintGravityFloorSubY;
  AE.computeSupportFloorSubY = computeSupportFloorSubY;
  AE.computeFootprintFloorSubY = computeFootprintFloorSubY;
  AE.isInsideLandAbs = isInsideLandAbs;
  AE.getSurroundingsSummary = getSurroundingsSummary;
  AE.executeAction = executeAction;
  AE.updateSixGaugesAndExp = updateSixGaugesAndExp;
  AE.updateHiddenParamWithStreak = updateHiddenParamWithStreak;
  AE.handleGameOverReset = handleGameOverReset;

  if (window.DebugGuard) window.DebugGuard.markLoaded('action_engine.js');
})();
