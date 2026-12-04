// ============================================================================
// 【共通動作エンジン：action_engine.js】
// ・仕様書（2026-12-04 開発記録）準拠の「生身・素手」物理＆動作エンジン
// ・AI判断（思考・記憶）と身体動作（物理判定・環境干渉）を完全分離
// ・5x5x5分割サブ座標／体格別移動・階段・よじ登り・落下ダメージ／泳ぐ・潜る
// ・素手掘り（手前表面 幅×高＝1〜25個・到達高さ＝身長+1）／置く・拾う・渡す・投げる
// ・性質タグ駆動／冒険MAX（100+100=計200）滝落下ゲームオーバー判定
// ============================================================================
(function initActionEngine() {
  const AE = window.ActionEngine = window.ActionEngine || {};

  // --- 基本定数（5x5x5分割ブロック＆体格スペック） ---
  const CONST = AE.CONST = {
    STORAGE_KEY: 'ais_island_action_state_v1',
    SUB_SIZE: 0.2,
    HEIGHT_RANK: { tiny: 1, small: 2, medium: 3, large: 4, giant: 5 },
    WIDTH_RANK:  { slim1: 1, slim2: 2, normal3: 3, fat4: 4, fat5: 5 },
    STAIR_MAX_BY_H: [0, 0, 1, 1, 2, 2], // 極小0, 小1, 標準1, 大2, 巨大2
    CRAWL_H_BY_H:   [0, 1, 1, 2, 2, 3], // 極小1, 小1, 標準2, 大2, 巨大3
    WATER_SURFACE_SUB_Y: -2,            // 水面 Y = -0.40 相当
    SEA_SWIM_MIN_ABS: -18,              // 島(-10〜14)の外周海エリア（泳ぎ・潜水可能範囲）
    SEA_SWIM_MAX_ABS: 22,
    MAX_DIVE_TURNS: 3                   // 連続潜水限界（超えると自動で水面へ浮上）
  };

  // --- 環境・アイテムの「性質タグ」定義（個別条件を書かない拡張土台） ---
  const ITEM_TAGS = AE.ITEM_TAGS = {
    soil:   { id: 'soil',   name: '土の塊',     tags: ['持てる', '置ける', '積める', '渡せる', '投げられる', '自然'] },
    apple:  { id: 'apple',  name: 'リンゴ',     tags: ['持てる', '置ける', '渡せる', '投げられる', '食べられる', '甘い'] },
    water:  { id: 'water',  name: '湧き水',     tags: ['飲める', '冷たい', '清潔'] },
    flower: { id: 'flower', name: 'パステル花', tags: ['持てる', '置ける', '渡せる', '投げられる', 'きれい'] },
    stone:  { id: 'stone',  name: '丸い石',     tags: ['持てる', '置ける', '渡せる', '投げられる', '硬い'] },
    wood:   { id: 'wood',   name: '流木',       tags: ['持てる', '置ける', '渡せる', '投げられる', '浮かぶ'] }
  };

  function hasTag(itemId, tag) {
    const meta = ITEM_TAGS[itemId];
    return Boolean(meta && Array.isArray(meta.tags) && meta.tags.includes(tag));
  }

  function createDefaultWorldState() {
    return {
      bag: [],              // 生身で抱えている・持っているアイテムID配列（上限は体格連動）
      dugCells: {},         // "areaId|tx,tz,lv": ["sx,sy,sz", ...]
      worldSubSoils: {},    // "areaId|absX,absZ|floorSubY": count
      droppedItems: [],     // { id, areaId, absX, absZ, floorSubY, count }
      inWater: false,       // 海に入っているか
      diveDepth: 0,         // 0=水面泳ぎ, 1〜2=潜水深度
      diveTurns: 0          // 連続潜水ターン数
    };
  }

  AE.state = createDefaultWorldState();

  function saveState() {
    try {
      if (typeof safeStorage !== 'undefined') {
        safeStorage.setItem(CONST.STORAGE_KEY, JSON.stringify(AE.state));
      } else if (typeof localStorage !== 'undefined') {
        localStorage.setItem(CONST.STORAGE_KEY, JSON.stringify(AE.state));
      }
    } catch (e) {}
  }

  function loadState() {
    try {
      const raw = (typeof safeStorage !== 'undefined')
        ? safeStorage.getItem(CONST.STORAGE_KEY)
        : (typeof localStorage !== 'undefined' ? localStorage.getItem(CONST.STORAGE_KEY) : null);
      if (raw) {
        const parsed = JSON.parse(raw);
        AE.state = Object.assign(createDefaultWorldState(), parsed || {});
        if (!Array.isArray(AE.state.bag)) AE.state.bag = [];
        if (!Array.isArray(AE.state.droppedItems)) AE.state.droppedItems = [];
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

  // --- 座標・エリア参照ヘルパー ---
  function getCurAreaId() {
    return (typeof getCurrentAreaDef === 'function' && getCurrentAreaDef())
      ? getCurrentAreaDef().id : 'home';
  }

  function getMinUnderLv() {
    return (typeof AREA1_MIN_UNDER_LV !== 'undefined') ? AREA1_MIN_UNDER_LV : -4;
  }

  function getMinSubY() {
    return (getMinUnderLv() - 1) * 5;
  }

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

  // --- 体格物理スペック計算（仕様書 4-3 表準拠） ---
  function getBodyStats() {
    const r = (typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT : {};
    const hRank = CONST.HEIGHT_RANK[r.sizeLevel || 'medium'] || 3;
    const wRank = CONST.WIDTH_RANK[r.bodyType || 'normal3'] || 3;
    const isCrawl = (r.posture === 'crawl');

    return {
      hRank,
      wRank,
      stairMax: CONST.STAIR_MAX_BY_H[hRank] || 0,          // 階段上限（連続移動可）
      climbMax: hRank,                                     // よじ登り上限（1段で停止）
      jumpClimbMax: hRank + 1,                             // ジャンプ登り上限
      standH: hRank,                                       // 立位身長
      crawlH: CONST.CRAWL_H_BY_H[hRank] || 1,              // ほふく高
      bodyHeight: isCrawl ? (CONST.CRAWL_H_BY_H[hRank] || 1) : hRank,
      digReachH: hRank + 1,                                // 素手掘り到達高さ（身長+1段＝極小も2段可）
      digQuota: wRank * hRank,                             // 1ターン素手掘削量（幅×高：1〜25個）
      moveStep: 6 - wRank,                                 // 歩数上限（6 - 太さ：5〜1歩）
      safeDropH: hRank,                                    // 落下ダメージ0の安全高さ
      maxStackHeight: hRank * 2,                           // 積める高さ上限
      carryCap: Math.max(2, hRank * wRank + 2),            // 素手で抱えられる上限
      throwMaxDist: hRank + 1                              // 投擲飛距離
    };
  }

  // 落下ダメージ計算（超過段数 × 太さ重み補正）
  function computeFallDamage(dropSubY, stats) {
    const excess = Math.max(0, Math.round(dropSubY) - stats.safeDropH);
    if (excess <= 0) return 0;
    return excess * (10 + stats.wRank * 2);
  }

  // 冒険MAX（キャラの特徴 100 ＋ 裏ゲージ 100 ＝ 計200）滝落下ゲームオーバー判定
  function isAdventureMax200() {
    const r = (typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT : {};
    const traits = r.traits || r.wishes || {};
    const hidden = r.hiddenParams || r.params || {};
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

  function getFootprintBounds(wRank) {
    return { minOff: -Math.floor((wRank - 1) / 2), maxOff: Math.floor(wRank / 2) };
  }

  function getFrontEdgeOffset(dx, dz, wRank) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    return {
      ox: dx > 0 ? (maxOff + 1) : (dx < 0 ? (minOff - 1) : 0),
      oz: dz > 0 ? (maxOff + 1) : (dz < 0 ? (minOff - 1) : 0)
    };
  }

  // --- 地形・保護壁・散らばり土判定 ---
  function isWaterProtectedCell(tx, tz, lv, sx, sy, sz) {
    if (typeof isWaterFacingOuterSubVoxel === 'function') {
      return Boolean(isWaterFacingOuterSubVoxel(tx, tz, lv, sx, sy, sz));
    }
    // 水面下(sy=0〜2)のみ保護。水面より上の岸2段(sy=3,4)は素手で削れる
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

  function getRobotBaseSubY() {
    if (AE.state.inWater) return CONST.WATER_SURFACE_SUB_Y - (AE.state.diveDepth || 0);
    const r = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : {};
    if (Number.isFinite(r.subY)) return Math.round(r.subY);
    const { absX, absZ } = getRobotAbsPos();
    return findFloorSubYBelow(absX, absZ, 20);
  }

  function getCeilingClearanceSubAt(centerAbsX, centerAbsZ, footSubY, wRank) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    let minClear = 20;
    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = centerAbsX + ox, cz = centerAbsZ + oz;
        if (!isInsideLandAbs(cx, cz)) return 20;
        let clearHere = 0;
        for (let h = 0; h < 20; h++) {
          if (hasSolidTerrainAtAbsSubY(cx, footSubY + h, cz)) break;
          clearHere++;
        }
        if (clearHere < minClear) minClear = clearHere;
      }
    }
    return minClear;
  }

  // --- 1分割ステップ移動・階段・よじ登り・陸⇔海判定 ---
  function evaluateStepTarget(nextAbsX, nextAbsZ, curBaseSubY, curPosture, stats, extraClimb = 0) {
    // 海の外周（滝のフチ）を越える場合
    if (isBeyondWaterfallEdgeAbs(nextAbsX, nextAbsZ)) {
      if (isAdventureMax200()) {
        return { ok: true, waterfallGameOver: true, destSubY: -25, nextPosture: 'stand', diffSub: -20, stepKind: 'waterfall_fall' };
      }
      return { ok: false, reason: '外洋の滝の強い水流に押し戻された' };
    }

    // 島の外周の海エリアへ入る／海の中を泳ぐ場合
    if (isInsideSwimmableSeaAbs(nextAbsX, nextAbsZ)) {
      const seaSubY = CONST.WATER_SURFACE_SUB_Y - (AE.state.diveDepth || 0);
      return {
        ok: true,
        enterWater: true,
        destSubY: seaSubY,
        nextPosture: 'swim',
        diffSub: seaSubY - curBaseSubY,
        stepKind: AE.state.inWater ? 'swim' : 'enter_water'
      };
    }

    // 陸地（5x5マス内）の判定
    const areaId = getCurAreaId();
    const { minOff, maxOff } = getFootprintBounds(stats.wRank);
    const maxClimbUp = ((curPosture === 'crawl') ? 1 : stats.climbMax) + extraClimb;
    let highestFloorY = getMinSubY();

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
          return {
            ok: false,
            reason: curPosture === 'crawl'
              ? 'しゃがみ姿勢では登れない段差（壁）'
              : `高さが届かない壁（よじ登り上限${stats.climbMax}段）`
          };
        }

        let cellFloorY = openY;
        if (openY === curBaseSubY) {
          const solidBelow = findFloorSubYBelow(cx, cz, curBaseSubY);
          const looseBelow = getLooseSoilAtFloor(cx, cz, solidBelow, areaId);
          cellFloorY = Math.min(curBaseSubY, solidBelow + looseBelow);
        }
        if (cellFloorY > highestFloorY) highestFloorY = cellFloorY;
      }
    }

    const diffSub = highestFloorY - curBaseSubY;
    if (diffSub > maxClimbUp) {
      return { ok: false, reason: `段差が急で登れない（+${diffSub}段）` };
    }

    const clearance = getCeilingClearanceSubAt(nextAbsX, nextAbsZ, highestFloorY, stats.wRank);
    let nextPosture = (curPosture === 'swim') ? 'stand' : curPosture;
    if (nextPosture === 'stand' && clearance < stats.standH) {
      if (clearance >= stats.crawlH) nextPosture = 'crawl';
      else return { ok: false, reason: `天井が低すぎて入れない（空き${clearance}段）` };
    } else if (nextPosture === 'crawl' && clearance < stats.crawlH) {
      return { ok: false, reason: `天井が低すぎて入れない（空き${clearance}段）` };
    }

    let stepKind = 'flat';
    if (AE.state.inWater) stepKind = 'land_from_water';
    else if (diffSub > 0) stepKind = (diffSub <= stats.stairMax) ? 'stairs_up' : 'scramble_climb';
    else if (diffSub < 0) {
      const drop = -diffSub;
      stepKind = (drop <= stats.safeDropH) ? 'safe_drop' : 'high_drop';
    }

    return { ok: true, enterWater: false, destSubY: highestFloorY, nextPosture, diffSub, stepKind };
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

  // --- 周囲の事実センサー（AIへ毎ターン渡す客観情報） ---
  function getSurroundingsSummary() {
    const areaId = getCurAreaId();
    const stats = getBodyStats();
    const { absX, absZ } = getRobotAbsPos();
    const baseSubY = getRobotBaseSubY();
    const dirs = (typeof ALL_DIRS !== 'undefined' && ALL_DIRS.length)
      ? ALL_DIRS
      : [
          { name: '北', dx: 0, dz: -1, rot: Math.PI },
          { name: '東', dx: 1, dz: 0, rot: Math.PI / 2 },
          { name: '南', dx: 0, dz: 1, rot: 0 },
          { name: '西', dx: -1, dz: 0, rot: -Math.PI / 2 }
        ];

    const notes = [];
    dirs.forEach(d => {
      if (Math.abs(d.dx) + Math.abs(d.dz) !== 1) return;
      const edge = getFrontEdgeOffset(d.dx, d.dz, stats.wRank);
      const tx = absX + edge.ox, tz = absZ + edge.oz;
      if (isBeyondWaterfallEdgeAbs(tx, tz)) {
        notes.push(`${d.name}:外周の滝`);
      } else if (isInsideSwimmableSeaAbs(tx, tz)) {
        notes.push(`${d.name}:海(泳げる)`);
      } else {
        const floorY = findFloorSubYBelow(tx, tz, baseSubY + 10);
        const loose = getLooseSoilAtFloor(tx, tz, floorY, areaId);
        const diff = (floorY + loose) - baseSubY;
        if (diff > 0) notes.push(`${d.name}:段差+${diff}段`);
        else if (diff < 0) notes.push(`${d.name}:段差${diff}段`);
        if (loose > 0) notes.push(`${d.name}:散らばり土${loose}個`);
      }
    });

    const nearDrops = (AE.state.droppedItems || []).filter(it =>
      it.areaId === areaId && it.count > 0 && Math.abs(it.absX - absX) <= 3 && Math.abs(it.absZ - absZ) <= 3
    ).map(it => {
      const meta = ITEM_TAGS[it.id] || { name: it.id, tags: [] };
      return `${meta.name}×${it.count}[${meta.tags.join('・')}]`;
    });

    return {
      inWater: AE.state.inWater,
      diveDepth: AE.state.diveDepth,
      bag: AE.state.bag.map(id => ITEM_TAGS[id] ? `${ITEM_TAGS[id].name}(${ITEM_TAGS[id].tags.join('/')})` : id),
      surroundingsText: notes.join(' / ') || '平坦な地面',
      nearbyItemsText: nearDrops.join('、') || 'なし'
    };
  }

  // --- 基本12アクション実行ハブ ---
  function executeAction(cmd = {}, hooks = {}) {
    const action = String(cmd.action || 'rest').toLowerCase();
    const dir = cmd.dir || { name: '南', dx: 0, dz: 1, rot: 0 };
    const target = String(cmd.target || '').toLowerCase();
    const stats = getBodyStats();
    const areaId = getCurAreaId();
    const { absX, absZ } = getRobotAbsPos();
    const baseSubY = getRobotBaseSubY();

    if (dir && Number.isFinite(dir.rot) && typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = dir.rot;
    }
    const dName = (dir && dir.name) ? dir.name.replace('(斜め)', '') : '正面';

    // 1. 歩く・登る・降りる（move）
    if (action === 'move') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      if (dx === 0 && dz === 0) {
        return { ok: false, motionHint: 'idle', actionLabel: '👣 その場で足踏みした', physicalResult: '移動方向が指定されずその場に留まった' };
      }
      let curX = absX, curZ = absZ, curY = baseSubY;
      let curPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
      let moved = 0, fallDamageTotal = 0, stopReason = '', lastKind = 'walk';

      for (let s = 0; s < stats.moveStep; s++) {
        const nx = curX + dx, nz = curZ + dz;
        const ev = evaluateStepTarget(nx, nz, curY, curPosture, stats, 0);
        if (!ev.ok) { stopReason = ev.reason; break; }

        if (ev.waterfallGameOver) {
          applyAbsPositionToRobot(nx, nz, ev.destSubY, 'fall');
          saveState();
          return {
            ok: true,
            gameOver: true,
            gameOverReason: 'waterfall_adventure_200',
            motionHint: 'fall',
            energyCost: 5,
            actionLabel: '🌊 冒険心MAXで外洋を越え、大滝から落下した！',
            physicalResult: 'キャラの特徴「ぼうけん(100)」と裏ゲージ「ぼうけん(100)」の合計200に達し、海を越えて滝から落下した（ゲームオーバー）'
          };
        }

        if (ev.enterWater) {
          AE.state.inWater = true;
          AE.state.diveDepth = 0;
          AE.state.diveTurns = 0;
        } else if (AE.state.inWater) {
          AE.state.inWater = false;
          AE.state.diveDepth = 0;
          AE.state.diveTurns = 0;
        }

        if (ev.stepKind === 'high_drop') {
          fallDamageTotal += computeFallDamage(-ev.diffSub, stats);
        }

        curX = nx; curZ = nz; curY = ev.destSubY; curPosture = ev.nextPosture;
        lastKind = ev.stepKind;
        moved++;

        if (ev.stepKind === 'scramble_climb' || ev.stepKind === 'high_drop' || ev.stepKind === 'land_from_water') break;
      }

      if (moved > 0) {
        applyAbsPositionToRobot(curX, curZ, curY, curPosture);
        saveState();
        const dmgText = fallDamageTotal > 0 ? `（高所落下により体力-${fallDamageTotal}ダメージ）` : '';
        const stopText = stopReason ? `。途中で${stopReason}に当たり停止` : '';
        return {
          ok: true,
          moved: true,
          fallDamage: fallDamageTotal,
          energyCost: AE.state.inWater ? 5 : 3,
          motionHint: AE.state.inWater ? 'swim' : lastKind,
          actionLabel: `👣 ${dName}へ${moved}分割進んだ${dmgText}`,
          physicalResult: `${dName}へ${moved}分割進んだ${dmgText}${stopText}`
        };
      }
      return {
        ok: false,
        moved: false,
        motionHint: 'blocked',
        actionLabel: `🚫 ${dName}へ進めなかった（${stopReason}）`,
        physicalResult: `${dName}へ進もうとしたが、${stopReason}のため進めなかった`
      };
    }

    // 2. 泳ぐ・潜る（swim / dive）
    if (action === 'swim' || action === 'dive') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      if (!AE.state.inWater) {
        // 陸にいる場合は海方向へ1歩踏み込んで入水
        const nx = absX + (dx || 0), nz = absZ + (dz || 1);
        if (isInsideSwimmableSeaAbs(nx, nz)) {
          AE.state.inWater = true;
          AE.state.diveDepth = (action === 'dive') ? 1 : 0;
          AE.state.diveTurns = (action === 'dive') ? 1 : 0;
          applyAbsPositionToRobot(nx, nz, CONST.WATER_SURFACE_SUB_Y - AE.state.diveDepth, 'swim');
          saveState();
          return {
            ok: true,
            moved: true,
            energyCost: 5,
            motionHint: action === 'dive' ? 'dive' : 'swim',
            actionLabel: action === 'dive' ? '🤿 海へ飛び込み水中へ潜った' : '🏊 海へ入り水面を泳ぎ始めた',
            physicalResult: action === 'dive' ? '海へ入って水中へ潜った' : '海へ入って水面を泳ぎ始めた'
          };
        }
        return {
          ok: false,
          motionHint: 'idle',
          actionLabel: '🏊 ここは陸地のため泳げなかった',
          physicalResult: '足元に水がないため泳げなかった（海辺まで移動する必要がある）'
        };
      }

      // すでに海の中にいる場合
      if (action === 'dive') {
        if (target === 'up' || target === 'surface') {
          AE.state.diveDepth = 0;
          AE.state.diveTurns = 0;
          applyAbsPositionToRobot(absX, absZ, CONST.WATER_SURFACE_SUB_Y, 'swim');
          saveState();
          return { ok: true, energyCost: 4, motionHint: 'swim', actionLabel: '🏊 水面へ浮上した', physicalResult: '水中から水面へ浮上して息をついた' };
        }
        AE.state.diveTurns = (AE.state.diveTurns || 0) + 1;
        if (AE.state.diveTurns > CONST.MAX_DIVE_TURNS) {
          AE.state.diveDepth = 0;
          AE.state.diveTurns = 0;
          applyAbsPositionToRobot(absX, absZ, CONST.WATER_SURFACE_SUB_Y, 'swim');
          saveState();
          return {
            ok: true,
            energyCost: 5,
            motionHint: 'swim',
            actionLabel: '😮‍💨 息が苦しくなり自動で水面へ浮上した',
            physicalResult: '潜り続けて息が苦しくなったため自動で水面へ浮上した'
          };
        }
        AE.state.diveDepth = Math.min(2, (AE.state.diveDepth || 0) + 1);
        applyAbsPositionToRobot(absX, absZ, CONST.WATER_SURFACE_SUB_Y - AE.state.diveDepth, 'dive');
        saveState();
        return {
          ok: true,
          energyCost: 6,
          motionHint: 'dive',
          actionLabel: `🤿 水中（深さ${AE.state.diveDepth}）へ潜った`,
          physicalResult: `海中の深さ${AE.state.diveDepth}まで潜って周囲を観察した`
        };
      }

      // 水面／水中での泳ぎ移動
      const nx = absX + dx, nz = absZ + dz;
      if (isBeyondWaterfallEdgeAbs(nx, nz)) {
        if (isAdventureMax200()) {
          applyAbsPositionToRobot(nx, nz, -25, 'fall');
          saveState();
          return {
            ok: true,
            gameOver: true,
            gameOverReason: 'waterfall_adventure_200',
            motionHint: 'fall',
            energyCost: 5,
            actionLabel: '🌊 冒険心MAXで外洋を越え、大滝から落下した！',
            physicalResult: 'ぼうけん合計200（MAX）に達し、外洋を越えて大滝から落下した（ゲームオーバー）'
          };
        }
        return { ok: false, motionHint: 'swim', actionLabel: '🌊 外洋の滝の強い流れに押し戻された', physicalResult: '外洋の滝のフチは流れが強く押し戻された' };
      }
      if (isInsideLandAbs(nx, nz)) {
        const ev = evaluateStepTarget(nx, nz, getRobotBaseSubY(), 'swim', stats, 0);
        if (!ev.ok) {
          return {
            ok: false,
            motionHint: 'swim',
            actionLabel: `🧱 岸が高くて上がれなかった（${ev.reason}）`,
            physicalResult: `海から岸へ上がろうとしたが、岸の高さ（${ev.reason}）が急で上がれなかった（素手で岸の上2段を階段状に削ると登れる）`
          };
        }
        AE.state.inWater = false;
        AE.state.diveDepth = 0;
        AE.state.diveTurns = 0;
        applyAbsPositionToRobot(nx, nz, ev.destSubY, ev.nextPosture);
        saveState();
        return { ok: true, moved: true, energyCost: 4, motionHint: 'scramble_climb', actionLabel: `🏖️ 海から${dName}の岸へ上がった`, physicalResult: `海から${dName}の岸へ自力で上陸した` };
      }
      applyAbsPositionToRobot(nx, nz, CONST.WATER_SURFACE_SUB_Y - (AE.state.diveDepth || 0), AE.state.diveDepth > 0 ? 'dive' : 'swim');
      saveState();
      return { ok: true, moved: true, energyCost: 5, motionHint: AE.state.diveDepth > 0 ? 'dive' : 'swim', actionLabel: `🏊 ${dName}へ泳いで進んだ`, physicalResult: `海の中を${dName}へ1分割泳いで進んだ` };
    }

    // 3. 姿勢を変える（posture：stand / crouch / jump / sit / look）
    if (action === 'posture') {
      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🏊 水中では姿勢を変えられなかった', physicalResult: '泳いでいる最中のため陸上の姿勢切替はできなかった' };
      }
      if (target === 'crouch' || target === 'crawl') {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'crawl';
        return { ok: true, energyCost: 1, motionHint: 'crawl', actionLabel: '🧎 しゃがみ（ほふく）姿勢になった', physicalResult: '体を低くしてしゃがみ姿勢になった' };
      }
      if (target === 'stand') {
        const clear = getCeilingClearanceSubAt(absX, absZ, baseSubY, stats.wRank);
        if (clear < stats.standH) {
          return { ok: false, motionHint: 'crawl', actionLabel: '🚫 天井が低く立ち上がれなかった', physicalResult: `頭上の空きが${clear}段しかないため立ち上がれなかった` };
        }
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'stand';
        return { ok: true, energyCost: 1, motionHint: 'stand', actionLabel: '🧍 立ち上がった', physicalResult: '背筋を伸ばして立ち上がった' };
      }
      if (target === 'sit') {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'sit';
        return { ok: true, energyCost: 0, motionHint: 'sit', actionLabel: '🪑 その場に腰を下ろして座った', physicalResult: 'その場に座って一息ついた' };
      }
      if (target === 'jump') {
        const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
        const clear = getCeilingClearanceSubAt(absX, absZ, baseSubY, stats.wRank);
        if (clear <= stats.bodyHeight) {
          return { ok: false, motionHint: 'idle', actionLabel: '🚫 天井がつかえてジャンプできなかった', physicalResult: '頭上に余裕がなくジャンプできなかった' };
        }
        if (dx !== 0 || dz !== 0) {
          const ev = evaluateStepTarget(absX + dx, absZ + dz, baseSubY, 'stand', stats, 1);
          if (ev.ok && !ev.waterfallGameOver) {
            AE.state.inWater = Boolean(ev.enterWater);
            applyAbsPositionToRobot(absX + dx, absZ + dz, ev.destSubY, ev.nextPosture);
            saveState();
            return {
              ok: true,
              moved: true,
              energyCost: 5,
              motionHint: 'jump',
              actionLabel: `🦘 ${dName}へジャンプした（段差+${Math.max(0, ev.diffSub)}段）`,
              physicalResult: `${dName}方向へジャンプして1分割先へ着地した`
            };
          }
        }
        return { ok: true, energyCost: 4, motionHint: 'jump', actionLabel: '🦘 その場で元気にジャンプした', physicalResult: 'その場で真上へジャンプして着地した' };
      }
      return { ok: true, energyCost: 0, motionHint: 'look', actionLabel: `👀 ${dName}の方を見渡した`, physicalResult: `${dName}の方へ顔を向けて周囲を見渡した` };
    }

    // 4. 素手で掘る（dig：手前表面 幅×高＝1〜25個、到達高さ＝身長+1段）
    if (action === 'dig') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      const { minOff, maxOff } = getFootprintBounds(stats.wRank);
      const edge = getFrontEdgeOffset(dx || 0, dz || 1, stats.wRank);
      const frontCells = [];
      if ((dx || 0) === 0) {
        for (let ox = minOff; ox <= maxOff; ox++) frontCells.push({ absX: absX + ox, absZ: absZ + edge.oz });
      } else if ((dz || 0) === 0) {
        for (let oz = minOff; oz <= maxOff; oz++) frontCells.push({ absX: absX + edge.ox, absZ: absZ + oz });
      } else {
        frontCells.push({ absX: absX + edge.ox, absZ: absZ + edge.oz });
      }

      const targets = [];
      const seen = new Set();
      let hitProtected = false;

      // 到達高さ（身長+1段：極小も2段可）の上から手前表面を太さ幅ぶん連結探索
      const maxH = stats.digReachH - 1;
      const minH = (target === 'down' || target === 'under') ? -1 : 0;

      for (let h = maxH; h >= minH && targets.length < stats.digQuota; h--) {
        for (let i = 0; i < frontCells.length && targets.length < stats.digQuota; i++) {
          const cx = frontCells[i].absX, cz = frontCells[i].absZ, cy = baseSubY + h;
          const key = `${cx},${cy},${cz}`;
          if (seen.has(key) || !isInsideLandAbs(cx, cz)) continue;
          seen.add(key);
          const tX = absToTile(cx), tZ = absToTile(cz), yInfo = subYToLvSy(cy);
          if (!hasSolidTerrainSubVoxel(tX.tile, tZ.tile, yInfo.lv, tX.sub, yInfo.sy, tZ.sub)) continue;
          if (!isExposedToAir(tX.tile, tZ.tile, yInfo.lv, tX.sub, yInfo.sy, tZ.sub)) continue;
          if (isWaterProtectedCell(tX.tile, tZ.tile, yInfo.lv, tX.sub, yInfo.sy, tZ.sub)) {
            hitProtected = true;
            continue;
          }
          targets.push({ tx: tX.tile, tz: tZ.tile, lv: yInfo.lv, sx: tX.sub, sy: yInfo.sy, sz: tZ.sub, absX: cx, absZ: cz, subY: cy });
        }
      }

      if (!targets.length) {
        const reason = hitProtected
          ? '水面下の外周保護壁のため素手では削れなかった'
          : `${dName}の手の届く範囲（高さ${stats.digReachH}段まで）に削れる土がなかった`;
        return { ok: false, motionHint: 'dig', actionLabel: `✋ ${dName}を素手で掘ろうとしたが空振りした`, physicalResult: reason };
      }

      let dugCount = 0;
      targets.forEach(t => {
        const chipKey = `${t.tx},${t.tz},${t.lv}`;
        const tag = `${t.sx},${t.sy},${t.sz}`;
        if (typeof CHIP_MAP !== 'undefined') {
          if (!CHIP_MAP[chipKey]) CHIP_MAP[chipKey] = {};
          CHIP_MAP[chipKey][tag] = true;
        }
        const stateKey = `${areaId}|${chipKey}`;
        if (!AE.state.dugCells[stateKey]) AE.state.dugCells[stateKey] = [];
        if (!AE.state.dugCells[stateKey].includes(tag)) AE.state.dugCells[stateKey].push(tag);

        const dropFloor = findFloorSubYBelow(t.absX, t.absZ, t.subY);
        addLooseSoilAtFloor(t.absX, t.absZ, dropFloor, 1, areaId);
        dugCount++;
      });

      saveState();
      return {
        ok: true,
        energyCost: dugCount >= 10 ? 6 : 4,
        motionHint: 'dig',
        actionLabel: `✋ ${dName}の土を素手で${dugCount}分割削った`,
        physicalResult: `素手で${dName}の表面（幅${stats.wRank}×高${stats.digReachH}範囲）から土を${dugCount}分割削り落とした`
      };
    }

    // 5. 置く・積む（place：性質タグ「置ける」対応）
    if (action === 'place') {
      const placeIdx = AE.state.bag.findIndex(id => hasTag(id, '置ける'));
      if (placeIdx < 0) {
        return { ok: false, motionHint: 'idle', actionLabel: '🟫 置けるものを何も持っていなかった', physicalResult: '手元に置ける土やアイテムがなく置けなかった' };
      }
      const itemId = AE.state.bag[placeIdx];
      const meta = ITEM_TAGS[itemId] || { name: itemId };
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 1);
      const edge = getFrontEdgeOffset(dx, dz, stats.wRank);
      const tx = absX + edge.ox, tz = absZ + edge.oz;
      if (!isInsideLandAbs(tx, tz)) {
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${dName}は海のため置けなかった`, physicalResult: `${dName}は海の上で足場がなく置けなかった` };
      }
      const floorY = findFloorSubYBelow(tx, tz, baseSubY + stats.digReachH);
      const curStack = getLooseSoilAtFloor(tx, tz, floorY, areaId);
      if (curStack >= stats.maxStackHeight) {
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 積み上限（${stats.maxStackHeight}段）でこれ以上積めなかった`, physicalResult: `${dName}は積み上限（${stats.maxStackHeight}段）に達していて置けなかった` };
      }
      AE.state.bag.splice(placeIdx, 1);
      if (itemId === 'soil') {
        addLooseSoilAtFloor(tx, tz, floorY, 1, areaId);
      } else {
        AE.state.droppedItems.push({ id: itemId, areaId, absX: tx, absZ: tz, floorSubY: floorY + curStack, count: 1 });
      }
      saveState();
      return {
        ok: true,
        energyCost: 2,
        motionHint: 'place',
        actionLabel: `🟫 ${dName}へ${meta.name}を置いた`,
        physicalResult: `${dName}の目の前に${meta.name}を1個そっと置いた`
      };
    }

    // 6. 拾う（pickup：性質タグ「持てる」対応）
    if (action === 'pickup') {
      if (AE.state.bag.length >= stats.carryCap) {
        return { ok: false, motionHint: 'idle', actionLabel: `🤲 両手がいっぱい（上限${stats.carryCap}個）で拾えなかった`, physicalResult: `持ち物上限（${stats.carryCap}個）に達していて拾えなかった` };
      }
      // まず落ちているアイテム（性質タグ「持てる」）を探索
      for (let i = AE.state.droppedItems.length - 1; i >= 0; i--) {
        const it = AE.state.droppedItems[i];
        if (it.areaId !== areaId || it.count <= 0 || !hasTag(it.id, '持てる')) continue;
        if (Math.abs(it.absX - absX) <= stats.wRank + 1 && Math.abs(it.absZ - absZ) <= stats.wRank + 1) {
          it.count -= 1;
          if (it.count <= 0) AE.state.droppedItems.splice(i, 1);
          AE.state.bag.push(it.id);
          saveState();
          const meta = ITEM_TAGS[it.id] || { name: it.id };
          return { ok: true, energyCost: 1, motionHint: 'pickup', actionLabel: `🤲 ${meta.name}を素手で拾った`, physicalResult: `足元付近の${meta.name}を素手で拾い上げた` };
        }
      }
      // 次に散らばり土を探索
      for (let ox = -stats.wRank; ox <= stats.wRank; ox++) {
        for (let oz = -stats.wRank; oz <= stats.wRank; oz++) {
          const stacks = getLooseSoilStacksInColumn(absX + ox, absZ + oz, areaId);
          const st = stacks.find(s => s.count > 0 && Math.abs(s.floorSubY - baseSubY) <= stats.digReachH);
          if (st) {
            addLooseSoilAtFloor(absX + ox, absZ + oz, st.floorSubY, -1, areaId);
            AE.state.bag.push('soil');
            saveState();
            return { ok: true, energyCost: 1, motionHint: 'pickup', actionLabel: '🤲 散らばった土を1個拾った', physicalResult: '近くの地面に散らばっていた土の塊を1個拾った' };
          }
        }
      }
      return { ok: false, motionHint: 'idle', actionLabel: '🤲 周囲に拾えるものがなかった', physicalResult: '手の届く範囲に拾えるものが落ちていなかった' };
    }

    // 7. 渡す（give：性質タグ「渡せる」対応・住人連携フック）
    if (action === 'give') {
      const giveIdx = AE.state.bag.findIndex(id => hasTag(id, '渡せる'));
      if (giveIdx < 0) {
        return { ok: false, motionHint: 'idle', actionLabel: '🎁 渡せるものを何も持っていなかった', physicalResult: '誰かに渡せるアイテムを持っていなかった' };
      }
      const itemId = AE.state.bag[giveIdx];
      const meta = ITEM_TAGS[itemId] || { name: itemId };
      if (typeof hooks.onGiveToResident === 'function') {
        const res = hooks.onGiveToResident(itemId, meta);
        if (res && res.accepted) {
          AE.state.bag.splice(giveIdx, 1);
          saveState();
          return {
            ok: true,
            energyCost: 1,
            fulfillmentGain: 12,
            motionHint: 'give',
            actionLabel: `🎁 ${res.residentName || '住人'}へ${meta.name}を渡した`,
            physicalResult: `${res.residentName || '近くの住人'}に${meta.name}を差し出して喜ばれた`
          };
        }
      }
      return { ok: false, motionHint: 'idle', actionLabel: '🎁 近くに渡せる相手がいなかった', physicalResult: '周囲にアイテムを渡せる住人がいなかった' };
    }

    // 8. 投げる／押す・蹴る（throw / push）
    if (action === 'throw' || action === 'push') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 1);
      if (action === 'throw') {
        const throwIdx = AE.state.bag.findIndex(id => hasTag(id, '投げられる'));
        if (throwIdx < 0) {
          return { ok: false, motionHint: 'idle', actionLabel: '🎯 投げるものを持っていなかった', physicalResult: '手元に投げられるものを持っていなかった' };
        }
        const itemId = AE.state.bag.splice(throwIdx, 1)[0];
        const meta = ITEM_TAGS[itemId] || { name: itemId };
        let lx = absX, lz = absZ, hitWall = false;
        for (let step = 1; step <= stats.throwMaxDist; step++) {
          const tx = absX + dx * step, tz = absZ + dz * step;
          if (!isInsideLandAbs(tx, tz) && !isInsideSwimmableSeaAbs(tx, tz)) { hitWall = true; break; }
          if (isInsideLandAbs(tx, tz) && hasSolidTerrainAtAbsSubY(tx, baseSubY + 1, tz)) { hitWall = true; break; }
          lx = tx; lz = tz;
        }
        if (isInsideLandAbs(lx, lz)) {
          const fy = findFloorSubYBelow(lx, lz, baseSubY + 2);
          if (itemId === 'soil') addLooseSoilAtFloor(lx, lz, fy, 1, areaId);
          else AE.state.droppedItems.push({ id: itemId, areaId, absX: lx, absZ: lz, floorSubY: fy, count: 1 });
        }
        saveState();
        const dist = Math.max(Math.abs(lx - absX), Math.abs(lz - absZ));
        const seaNote = isInsideSwimmableSeaAbs(lx, lz) ? '海へポチャンと落ちた' : `${dist}分割先へ着地した${hitWall ? '（壁に当たって手前落下）' : ''}`;
        return {
          ok: true,
          energyCost: 4,
          motionHint: 'throw',
          actionLabel: `🎯 ${dName}へ${meta.name}を投げた`,
          physicalResult: `${meta.name}を${dName}方向へ投げ、${seaNote}`
        };
      }

      // push（目の前の散らばり土を押す・蹴り飛ばす）
      const edge = getFrontEdgeOffset(dx, dz, stats.wRank);
      const px = absX + edge.ox, pz = absZ + edge.oz;
      const stacks = getLooseSoilStacksInColumn(px, pz, areaId);
      const st = stacks.find(s => s.count > 0 && Math.abs(s.floorSubY - baseSubY) <= stats.digReachH);
      if (st) {
        const nx = px + dx, nz = pz + dz;
        if (isInsideLandAbs(nx, nz) && !hasSolidTerrainAtAbsSubY(nx, baseSubY, nz)) {
          const fy = findFloorSubYBelow(nx, nz, baseSubY + 1);
          addLooseSoilAtFloor(px, pz, st.floorSubY, -1, areaId);
          addLooseSoilAtFloor(nx, nz, fy, 1, areaId);
          saveState();
          return { ok: true, energyCost: 3, motionHint: 'push', actionLabel: `🦵 ${dName}の土を押し飛ばした`, physicalResult: `目の前の散らばり土を${dName}へ1分割押し動かした` };
        }
      }
      return { ok: false, motionHint: 'push', actionLabel: `🦵 ${dName}に押せるものがなかった`, physicalResult: `${dName}に押し動かせる土や物がなかった` };
    }

    // 9. 食べる（eat：性質タグ「食べられる」対応）
    if (action === 'eat') {
      const eatIdx = AE.state.bag.findIndex(id => hasTag(id, '食べられる'));
      if (eatIdx >= 0) {
        const itemId = AE.state.bag.splice(eatIdx, 1)[0];
        const meta = ITEM_TAGS[itemId] || { name: itemId };
        saveState();
        return {
          ok: true,
          energyCost: 0,
          hungerGain: 45,
          healthGain: 5,
          fulfillmentGain: 8,
          motionHint: 'eat',
          actionLabel: `🍎 持っていた${meta.name}を食べた`,
          physicalResult: `${meta.name}を食べてお腹が満たされた`
        };
      }
      if (typeof hooks.onEatNearby === 'function') {
        const res = hooks.onEatNearby();
        if (res && res.ate) {
          return {
            ok: true,
            energyCost: 0,
            hungerGain: res.hungerGain || 45,
            healthGain: 5,
            fulfillmentGain: 8,
            motionHint: 'eat',
            actionLabel: `🍎 近くの${res.foodName || '食べ物'}を食べた`,
            physicalResult: `近くの${res.foodName || '食べ物'}を食べて空腹が回復した`
          };
        }
      }
      return { ok: false, motionHint: 'idle', actionLabel: '🍽️ 食べられるものがなかった', physicalResult: '手元にも近くにも食べられるものがなかった' };
    }

    // 10. 飲む（drink：淡水OK／海水はしょっぱくて飲めない事実を返す）
    if (action === 'drink') {
      if (AE.state.inWater) {
        return {
          ok: false,
          motionHint: 'swim',
          actionLabel: '🧂 海水はしょっぱくて飲めなかった！',
          physicalResult: '海の水を飲もうとしたが、しょっぱくて飲めなかった（島の湧き水を探す必要がある）'
        };
      }
      if (typeof hooks.onDrinkFreshWater === 'function') {
        const res = hooks.onDrinkFreshWater();
        if (res && res.drank) {
          return {
            ok: true,
            energyCost: 0,
            thirstGain: 50,
            healthGain: 5,
            fulfillmentGain: 6,
            motionHint: 'drink',
            actionLabel: '💧 湧き水をゴクゴク飲んだ',
            physicalResult: '島の湧き水を飲んで喉の渇きが潤った'
          };
        }
      }
      return { ok: false, motionHint: 'idle', actionLabel: '💧 近くに飲める真水がなかった', physicalResult: '手の届く範囲に飲める湧き水が見当たらなかった' };
    }

    // 11. 寝る・休む（rest：長期記憶のAI要約更新トリガー）
    if (action === 'rest') {
      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🏊 海の中では眠れなかった', physicalResult: '泳いでいる最中のため眠れなかった（陸へ上がる必要がある）' };
      }
      return {
        ok: true,
        isRestTurn: true,
        energyGain: 45,
        healthGain: 8,
        fulfillmentGain: 5,
        motionHint: 'rest',
        actionLabel: '💤 ゆっくり休んで眠った（記憶を整理）',
        physicalResult: 'その場でゆっくり休養し、今日の出来事を振り返って記憶を整理した'
      };
    }

    // 12. 遊ぶ／話す（play / talk）
    if (action === 'talk') {
      if (typeof hooks.onTalkWithResident === 'function') {
        const res = hooks.onTalkWithResident();
        if (res && res.talked) {
          return {
            ok: true,
            energyCost: 2,
            fulfillmentGain: 18,
            motionHint: 'talk',
            actionLabel: `💬 ${res.residentName || '住人'}と楽しくおしゃべりした`,
            physicalResult: `${res.residentName || '近くの住人'}と台本なしで自由に会話した`
          };
        }
      }
      return { ok: false, motionHint: 'idle', actionLabel: '💬 近くに話しかける相手がいなかった', physicalResult: '周囲に会話できる住人がいなかった' };
    }

    // play（その場で自由に遊ぶ）
    return {
      ok: true,
      energyCost: 5,
      fulfillmentGain: 22,
      motionHint: 'play',
      actionLabel: '🎵 思い思いに楽しく遊んだ',
      physicalResult: '周囲の景色や空気を感じながら気ままに遊んだ'
    };
  }

  // --- 新・基本6ゲージ＆経験＆ゾーン＆裏ゲージ連続失敗ヘルパー ---
  function updateSixGaugesAndExp(lifeObj, actionRes) {
    if (!lifeObj) return;
    // 初期値補完（体力・水分・空腹・元気・充実・経験）
    if (!Number.isFinite(lifeObj.health))      lifeObj.health = 100;
    if (!Number.isFinite(lifeObj.thirst))      lifeObj.thirst = 100;
    if (!Number.isFinite(lifeObj.hunger))      lifeObj.hunger = 100;
    if (!Number.isFinite(lifeObj.energy))      lifeObj.energy = 100;
    if (!Number.isFinite(lifeObj.fulfillment)) lifeObj.fulfillment = 60;
    if (!Number.isFinite(lifeObj.expConfirmed)) lifeObj.expConfirmed = 0; // 前日までの確定経験
    if (!Number.isFinite(lifeObj.expToday))     lifeObj.expToday = 0;     // 当日分の経験（ゲームオーバーで0）

    // 自然減少（水分・空腹）
    lifeObj.thirst = Math.max(0, lifeObj.thirst - 3);
    lifeObj.hunger = Math.max(0, lifeObj.hunger - 2);

    // 行動による増減
    lifeObj.energy      = Math.min(100, Math.max(0, lifeObj.energy - (actionRes.energyCost || 0) + (actionRes.energyGain || 0)));
    lifeObj.thirst      = Math.min(100, Math.max(0, lifeObj.thirst + (actionRes.thirstGain || 0)));
    lifeObj.hunger      = Math.min(100, Math.max(0, lifeObj.hunger + (actionRes.hungerGain || 0)));
    lifeObj.fulfillment = Math.min(100, Math.max(0, lifeObj.fulfillment + (actionRes.fulfillmentGain || 0) - 1));
    lifeObj.health      = Math.min(100, Math.max(0, lifeObj.health - (actionRes.fallDamage || 0) + (actionRes.healthGain || 0)));

    // 6ゲージ連動：水分・空腹・元気が尽きた状態で無理をすると体力が削れる
    if (lifeObj.thirst <= 0 || lifeObj.hunger <= 0 || lifeObj.energy <= 0) {
      lifeObj.health = Math.max(0, lifeObj.health - 6);
    }

    // 充実85以上＝ゾーン突入（経験+1追加）
    const isZone = lifeObj.fulfillment >= 85;
    lifeObj.isZone = isZone;

    // 経験加算（できた+2 / できなかった+1 / ゾーン+1）
    const baseExp = actionRes.ok ? 2 : 1;
    lifeObj.expToday += baseExp + (isZone ? 1 : 0);

    // 体力0でのゲームオーバー判定
    if (lifeObj.health <= 0 && !actionRes.gameOver) {
      actionRes.gameOver = true;
      actionRes.gameOverReason = 'health_zero';
    }
  }

  // 裏ゲージ更新（連続失敗1〜5回クリア／6回超マイナスループ）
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
      // 連続失敗5回以内なら、成功時に溜まっていたマイナス分を達成感としてクリア
      if (streak > 0 && streak <= 5) {
        gain += debt;
      }
      robotObj.failStreaks[k] = 0;
      robotObj.failDebt[k] = 0;
      robotObj.hiddenParams[k] = Math.min(100, Math.max(-100, curVal + gain));
    } else {
      const nextStreak = streak + 1;
      const loss = nextStreak <= 5 ? 1 : 2;
      robotObj.failStreaks[k] = nextStreak;
      // 6回を超えたループでは救済クリア対象外（debtへ積まない）
      if (nextStreak <= 5) {
        robotObj.failDebt[k] = debt + loss;
      } else {
        robotObj.failDebt[k] = 0;
      }
      robotObj.hiddenParams[k] = Math.min(100, Math.max(-100, curVal - loss));
    }
  }

  // ゲームオーバー時のリセット処理（当日経験のみ0・前日確定分は維持／裏ゲージ全0リセット）
  function handleGameOverReset(robotObj, lifeObj) {
    if (lifeObj) {
      lifeObj.expToday = 0; // 当日分のみ0（expConfirmedは維持）
      lifeObj.health = 100;
      lifeObj.thirst = 100;
      lifeObj.hunger = 100;
      lifeObj.energy = 100;
      lifeObj.fulfillment = 50;
      lifeObj.isZone = false;
    }
    if (robotObj) {
      robotObj.hiddenParams = { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
      robotObj.failStreaks  = { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
      robotObj.failDebt     = { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
      robotObj.posture = 'stand';
      robotObj.pos = { x: 0, z: 0, lv: 0, sx: 2, sz: 2, subY: 0 };
    }
    AE.state.inWater = false;
    AE.state.diveDepth = 0;
    AE.state.diveTurns = 0;
    saveState();
  }

  AE.hasTag = hasTag;
  AE.saveState = saveState;
  AE.loadState = loadState;
  AE.resetState = resetState;
  AE.getBodyStats = getBodyStats;
  AE.computeFallDamage = computeFallDamage;
  AE.isAdventureMax200 = isAdventureMax200;
  AE.getRobotBaseSubY = getRobotBaseSubY;
  AE.getSurroundingsSummary = getSurroundingsSummary;
  AE.executeAction = executeAction;
  AE.updateSixGaugesAndExp = updateSixGaugesAndExp;
  AE.updateHiddenParamWithStreak = updateHiddenParamWithStreak;
  AE.handleGameOverReset = handleGameOverReset;

  if (window.DebugGuard) window.DebugGuard.markLoaded('action_engine.js');
})();
