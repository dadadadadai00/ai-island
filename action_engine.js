// ============================================================================
// 【共通動作エンジン：action_engine.js】
// ・1分割ブロック（0.2単位）の外周フットプリント基準による厳密移動＆距離判定
// ・掘った土の周囲散らばり物理／素手持ち運び（体格連動上限）／積み上げ＆出口閉塞
// ・完全詰み時の蹴り崩し脱出（push）／体格別基礎代謝＆回復／冒険MAX(200)滝落下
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
    DEFAULT_SLEEP_TURNS: 8
  };

  // --- 環境・アイテムの性質タグ定義 ---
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
      bag: [],
      dugCells: {},
      worldSubSoils: {},
      droppedItems: [],
      inWater: false,
      diveDepth: 0,
      diveTurns: 0,
      sleepTurnsLeft: 0,
      talkStreak: 0,
      lastTalkTargetId: null
    };
  }

  AE.state = createDefaultWorldState();

  function saveState() {
    try {
      if (typeof safeStorage !== 'undefined') safeStorage.setItem(CONST.STORAGE_KEY, JSON.stringify(AE.state));
      else if (typeof localStorage !== 'undefined') localStorage.setItem(CONST.STORAGE_KEY, JSON.stringify(AE.state));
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

  // --- 体格物理スペック ＆ 体格別・基礎代謝／回復／持ち運び上限 ---
  function getBodyStats() {
    const r = (typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT : {};
    const hRank = CONST.HEIGHT_RANK[r.sizeLevel || 'tiny'] || 1;
    const wRank = CONST.WIDTH_RANK[r.bodyType || 'slim1'] || 1;
    const isCrawl = (r.posture === 'crawl');
    const sizeAvg = (hRank + wRank) * 0.5;

    return {
      hRank,
      wRank,
      sizeAvg,
      stairMax: CONST.STAIR_MAX_BY_H[hRank] || 0,
      climbMax: hRank,
      jumpClimbMax: hRank + 1,
      standH: hRank,
      crawlH: CONST.CRAWL_H_BY_H[hRank] || 1,
      bodyHeight: isCrawl ? (CONST.CRAWL_H_BY_H[hRank] || 1) : hRank,
      digReachH: hRank + 1,
      digQuota: wRank * hRank,
      moveStep: 6 - wRank,
      safeDropH: hRank,
      maxStackHeight: hRank * 2,
      carryCap: Math.max(2, hRank * wRank + 2), // 体格連動（極小1×1=3個 〜 巨大5×5=27個）
      throwMaxDist: hRank + 1,
      baseThirstDrain: Math.round(1 + sizeAvg),
      baseHungerDrain: Math.round(1 + sizeAvg),
      baseEnergyDrain: Math.max(1, Math.round(sizeAvg * 0.6)),
      starveHealthDrain: Math.round(3 + sizeAvg),
      sleepHealthGain: sizeAvg <= 2 ? 3 : 2,
      sleepEnergyGain: Math.round(12 - sizeAvg * 0.8),
      sleepThirstDrain: Math.max(1, Math.round(sizeAvg * 0.5)),
      sleepHungerDrain: Math.max(1, Math.round(sizeAvg * 0.5)),
      eatHungerGain: Math.round(70 - sizeAvg * 10),
      eatHealthGain: sizeAvg <= 2 ? 6 : (sizeAvg <= 3.5 ? 4 : 2),
      drinkThirstGain: Math.round(75 - sizeAvg * 10),
      drinkHealthGain: sizeAvg <= 2 ? 5 : (sizeAvg <= 3.5 ? 3 : 2)
    };
  }

  function computeFallDamage(dropSubY, stats) {
    const excess = Math.max(0, Math.round(dropSubY) - stats.safeDropH);
    if (excess <= 0) return 0;
    return excess * (10 + stats.wRank * 2);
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

  // 掘った土の散らばり先決定（穴の中に詰め戻さず、手前・周囲の空き床へ転がり散らばる）
  function findScatterLandingSpot(dugAbsX, dugAbsZ, dugSubY, pAbsX, pAbsZ, baseSubY, stats, areaId, hooks = {}) {
    const candidates = [];
    const { minOff, maxOff } = getFootprintBounds(stats.wRank);
    const rMinX = pAbsX + minOff, rMaxX = pAbsX + maxOff;
    const rMinZ = pAbsZ + minOff, rMaxZ = pAbsZ + maxOff;

    // キャラ周囲1〜2分割の陸地床を候補として収集（キャラ自身の足元は避ける）
    for (let ox = minOff - 2; ox <= maxOff + 2; ox++) {
      for (let oz = minOff - 2; oz <= maxOff + 2; oz++) {
        const cx = pAbsX + ox, cz = pAbsZ + oz;
        if (!isInsideLandAbs(cx, cz)) continue;
        if (cx >= rMinX && cx <= rMaxX && cz >= rMinZ && cz <= rMaxZ) continue;
        // 掘った穴の座標そのものは後回し（まず手前の開けた床へ転がす）
        if (cx === dugAbsX && cz === dugAbsZ) continue;
        // 住人や湧き水スポットの上には落とさない
        if (typeof hooks.checkOverlapObstacle === 'function') {
          const obs = hooks.checkOverlapObstacle(cx, cz, 1);
          if (obs && obs.blocked) continue;
        }
        // キャラの足元付近で空気が開いている床を探す
        if (hasSolidTerrainAtAbsSubY(cx, baseSubY, cz)) continue;
        const fy = findFloorSubYBelow(cx, cz, baseSubY + 1);
        const curCnt = getLooseSoilAtFloor(cx, cz, fy, areaId);
        // 天井がつかえるほど埋まっていれば除外
        if (hasSolidTerrainAtAbsSubY(cx, fy + curCnt, cz)) continue;
        const distFromDug = Math.hypot(cx - dugAbsX, cz - dugAbsZ);
        const distFromPlayer = getFootprintEdgeDist(pAbsX, pAbsZ, stats.wRank, cx, cz, 1);
        // すでに積まれている数が少ない床を優先して周囲へ均等に散らばらせる
        const score = curCnt * 10 + distFromPlayer * 2.5 + distFromDug;
        candidates.push({ absX: cx, absZ: cz, floorSubY: fy, score });
      }
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => a.score - b.score);
      return candidates[0];
    }

    // 周囲が完全に囲まれている・空きがない場合のみ、掘った場所の床へ落とす
    return {
      absX: dugAbsX,
      absZ: dugAbsZ,
      floorSubY: findFloorSubYBelow(dugAbsX, dugAbsZ, dugSubY)
    };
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

  function computeFootprintFloorSubY(centerAbsX, centerAbsZ, wRank, hintSubY = 20) {
    const areaId = getCurAreaId();
    const { minOff, maxOff } = getFootprintBounds(wRank);
    let highest = getMinSubY();
    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = centerAbsX + ox, cz = centerAbsZ + oz;
        if (!isInsideLandAbs(cx, cz)) continue;
        const solid = findFloorSubYBelow(cx, cz, hintSubY);
        const loose = getLooseSoilAtFloor(cx, cz, solid, areaId);
        if (solid + loose > highest) highest = solid + loose;
      }
    }
    return highest;
  }

  function getRobotBaseSubY() {
    if (AE.state.inWater) return CONST.WATER_SURFACE_SUB_Y - (AE.state.diveDepth || 0);
    const r = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : {};
    if (Number.isFinite(r.subY)) return Math.round(r.subY);
    const stats = getBodyStats();
    const { absX, absZ } = getRobotAbsPos();
    const fy = computeFootprintFloorSubY(absX, absZ, stats.wRank, 20);
    if (r) r.subY = fy;
    return fy;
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

  // --- 1分割ステップ評価（積み上げ土や散らばり土で出口を塞ぐと本当に出られなくなる） ---
  function evaluateStepTarget(nextAbsX, nextAbsZ, curBaseSubY, curPosture, stats, extraClimb = 0, hooks = {}) {
    if (isBeyondWaterfallEdgeAbs(nextAbsX, nextAbsZ)) {
      if (isAdventureMax200()) {
        return { ok: true, waterfallGameOver: true, destSubY: -25, nextPosture: 'stand', diffSub: -20, stepKind: 'waterfall_fall' };
      }
      return { ok: false, reason: '外洋の滝の強い水流に押し戻された' };
    }

    if (typeof hooks.checkOverlapObstacle === 'function') {
      const obs = hooks.checkOverlapObstacle(nextAbsX, nextAbsZ, stats.wRank);
      if (obs && obs.blocked) {
        return { ok: false, reason: obs.reason || '目の前の物体・住人にぶつかった' };
      }
    }

    if (isInsideSwimmableSeaAbs(nextAbsX, nextAbsZ)) {
      const seaSubY = CONST.WATER_SURFACE_SUB_Y - (AE.state.diveDepth || 0);
      return {
        ok: true, enterWater: true, destSubY: seaSubY, nextPosture: 'swim',
        diffSub: seaSubY - curBaseSubY, stepKind: AE.state.inWater ? 'swim' : 'enter_water'
      };
    }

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
              ? 'しゃがみ姿勢では登れない段差・積み土'
              : `高さが届かない壁・積み土（よじ登り上限${stats.climbMax}段）`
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
    let nextPosture = (curPosture === 'swim' || curPosture === 'dive') ? 'stand' : curPosture;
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

  // 周囲センサー（頭上の屋根ではなく、キャラの足元高さ基準で正確に段差・散らばり土を検出）
  function getSurroundingsSummary() {
    const areaId = getCurAreaId();
    const stats = getBodyStats();
    const { absX, absZ } = getRobotAbsPos();
    const baseSubY = getRobotBaseSubY();
    const dirs = [
      { name: '北', dx: 0, dz: -1 },
      { name: '東', dx: 1, dz: 0 },
      { name: '南', dx: 0, dz: 1 },
      { name: '西', dx: -1, dz: 0 }
    ];

    const notes = [];
    const nearSoils = [];
    dirs.forEach(d => {
      const edge = getFrontEdgeOffset(d.dx, d.dz, stats.wRank);
      const tx = absX + edge.ox, tz = absZ + edge.oz;
      if (isBeyondWaterfallEdgeAbs(tx, tz)) {
        notes.push(`${d.name}:外周の滝`);
      } else if (isInsideSwimmableSeaAbs(tx, tz)) {
        notes.push(`${d.name}:海(泳げる)`);
      } else {
        // 目の前の足元高さ〜到達高さの床・散らばり土を正確に調べる
        const probeTop = baseSubY + stats.digReachH + 1;
        const floorY = findFloorSubYBelow(tx, tz, probeTop);
        const loose = getLooseSoilAtFloor(tx, tz, floorY, areaId);
        const effectiveTop = floorY + loose;
        const hasWallAtFoot = hasSolidTerrainAtAbsSubY(tx, baseSubY, tz);
        const diff = effectiveTop - baseSubY;

        if (hasWallAtFoot && diff > stats.climbMax) {
          notes.push(`${d.name}:高い壁(+${diff}分割)`);
        } else if (diff > 0) {
          notes.push(`${d.name}:段差+${diff}分割${loose > 0 ? `(積み土${loose}個)` : ''}`);
        } else if (diff < 0) {
          notes.push(`${d.name}:段差${diff}分割`);
        } else {
          notes.push(`${d.name}:通行可`);
        }
        if (loose > 0) nearSoils.push(`${d.name}の床に散らばり土${loose}個(拾える/押せる)`);
      }
    });

    // 斜め含む足元周囲1分割の散らばり土も拾える対象として把握
    const { minOff, maxOff } = getFootprintBounds(stats.wRank);
    let totalReachableSoil = 0;
    for (let ox = minOff - 1; ox <= maxOff + 1; ox++) {
      for (let oz = minOff - 1; oz <= maxOff + 1; oz++) {
        const stacks = getLooseSoilStacksInColumn(absX + ox, absZ + oz, areaId);
        stacks.forEach(s => {
          if (Math.abs(s.floorSubY - baseSubY) <= stats.digReachH) totalReachableSoil += s.count;
        });
      }
    }

    const nearDrops = (AE.state.droppedItems || []).filter(it =>
      it.areaId === areaId && it.count > 0 && getFootprintEdgeDist(absX, absZ, stats.wRank, it.absX, it.absZ, 1) <= 4
    ).map(it => {
      const meta = ITEM_TAGS[it.id] || { name: it.id, tags: [] };
      const d = getFootprintEdgeDist(absX, absZ, stats.wRank, it.absX, it.absZ, 1);
      const dirLbl = getRelativeDirName(absX, absZ, stats.wRank, it.absX, it.absZ, 1);
      return `${meta.name}×${it.count}(${dirLbl}・フチ距離${d}分割)[${meta.tags.join('・')}]`;
    });
    if (totalReachableSoil > 0) {
      nearDrops.unshift(`散らばり土×${totalReachableSoil}(手の届く距離1分割以内・pickupで拾える)`);
    }

    return {
      inWater: AE.state.inWater,
      diveDepth: AE.state.diveDepth,
      sleepTurnsLeft: AE.state.sleepTurnsLeft || 0,
      talkStreak: AE.state.talkStreak || 0,
      absX, absZ, baseSubY,
      bagCount: AE.state.bag.length,
      carryCap: stats.carryCap,
      bag: AE.state.bag.map(id => ITEM_TAGS[id] ? `${ITEM_TAGS[id].name}(${ITEM_TAGS[id].tags.join('/')})` : id),
      surroundingsText: notes.join(' / ') || '平坦な地面',
      nearbySoilText: nearSoils.join(' / ') || 'なし',
      nearbyItemsText: nearDrops.join('、') || 'なし'
    };
  }

  // --- 基本12アクション実行ハブ ---
  function executeAction(cmd = {}, hooks = {}) {
    const action = String(cmd.action || 'rest').toLowerCase();
    const dir = cmd.dir || { name: '南', dx: 0, dz: 1, rot: 0 };
    const target = String(cmd.target || '').toLowerCase();
    const reqStepsRaw = Number(cmd.steps || cmd.count || 0);
    const stats = getBodyStats();
    const areaId = getCurAreaId();
    const { absX, absZ } = getRobotAbsPos();
    const baseSubY = getRobotBaseSubY();
    const dName = (dir && dir.name) ? dir.name.replace('(斜め)', '') : '正面';

    if (action !== 'talk') {
      AE.state.talkStreak = 0;
      AE.state.lastTalkTargetId = null;
    }
    if (action !== 'rest') {
      AE.state.sleepTurnsLeft = 0;
    }

    const directionalActions = ['move', 'swim', 'dig', 'place', 'throw', 'push', 'posture'];
    if (directionalActions.includes(action) && dir && Number.isFinite(dir.rot) && typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = dir.rot;
    }

    // 1. 歩く・登る・降りる（move）
    if (action === 'move') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      if (dx === 0 && dz === 0) {
        return { ok: false, motionHint: 'idle', actionLabel: '👣 その場で足踏みした', physicalResult: '移動方向が指定されずその場に留まった' };
      }
      const reqSteps = (Number.isFinite(reqStepsRaw) && reqStepsRaw > 0)
        ? Math.max(1, Math.min(stats.moveStep, Math.floor(reqStepsRaw)))
        : Math.min(2, stats.moveStep);

      let curX = absX, curZ = absZ, curY = baseSubY;
      let curPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
      let moved = 0, fallDamageTotal = 0, stopReason = '', lastKind = 'walk';

      for (let s = 0; s < reqSteps; s++) {
        const nx = curX + dx, nz = curZ + dz;
        const ev = evaluateStepTarget(nx, nz, curY, curPosture, stats, 0, hooks);
        if (!ev.ok) { stopReason = ev.reason; break; }

        if (ev.waterfallGameOver) {
          applyAbsPositionToRobot(nx, nz, ev.destSubY, 'fall');
          saveState();
          return {
            ok: true, gameOver: true, gameOverReason: 'waterfall_adventure_200', motionHint: 'fall', energyCost: 5,
            actionLabel: '🌊 冒険心MAXで外洋を越え、大滝から落下した！',
            physicalResult: 'キャラの特徴「ぼうけん(100)」と裏ゲージ「ぼうけん(100)」の合計200に達し、海を越えて滝から落下した（ゲームオーバー）'
          };
        }

        if (ev.enterWater) {
          AE.state.inWater = true; AE.state.diveDepth = 0; AE.state.diveTurns = 0;
        } else if (AE.state.inWater) {
          AE.state.inWater = false; AE.state.diveDepth = 0; AE.state.diveTurns = 0;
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
        const dmgText = fallDamageTotal > 0 ? `（高所落下で体力-${fallDamageTotal}）` : '';
        const stopText = stopReason ? `。途中で${stopReason}のため停止` : '';
        return {
          ok: true, moved: true, fallDamage: fallDamageTotal,
          energyCost: AE.state.inWater ? 5 : Math.max(1, Math.ceil(moved * 0.7)),
          thirstCost: AE.state.inWater ? 2 : (moved >= 4 ? 1 : 0),
          hungerCost: AE.state.inWater ? 2 : (moved >= 4 ? 1 : 0),
          motionHint: AE.state.inWater ? 'swim' : lastKind,
          actionLabel: `👣 ${dName}へ${moved}分割移動${dmgText}`,
          physicalResult: `${dName}へ${moved}分割ブロック移動した（上限${stats.moveStep}分割）${dmgText}${stopText}`
        };
      }
      return {
        ok: false, moved: false, motionHint: 'blocked',
        actionLabel: `🚫 ${dName}へ進めなかった（${stopReason}）`,
        physicalResult: `${dName}へ進もうとしたが、${stopReason}のため1分割も進めなかった`
      };
    }

    // 2. 泳ぐ・潜る（swim / dive）
    if (action === 'swim' || action === 'dive') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      if (!AE.state.inWater) {
        const nx = absX + (dx || 0), nz = absZ + (dz || 1);
        if (isInsideSwimmableSeaAbs(nx, nz)) {
          AE.state.inWater = true;
          AE.state.diveDepth = (action === 'dive') ? 1 : 0;
          AE.state.diveTurns = (action === 'dive') ? 1 : 0;
          applyAbsPositionToRobot(nx, nz, CONST.WATER_SURFACE_SUB_Y - AE.state.diveDepth, 'swim');
          saveState();
          return {
            ok: true, moved: true, energyCost: 5, thirstCost: 1, hungerCost: 2,
            motionHint: action === 'dive' ? 'dive' : 'swim',
            actionLabel: action === 'dive' ? '🤿 海へ飛び込み水中へ潜った' : '🏊 海へ入り水面を泳ぎ始めた',
            physicalResult: action === 'dive' ? '海へ入って水中へ潜った' : '海へ入って水面を泳ぎ始めた'
          };
        }
        return { ok: false, motionHint: 'idle', actionLabel: '🏊 ここは陸地のため泳げなかった', physicalResult: '足元に水がないため泳げなかった（島のフチの海まで1分割ずつ歩く必要がある）' };
      }

      if (action === 'dive') {
        if (target === 'up' || target === 'surface') {
          AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          applyAbsPositionToRobot(absX, absZ, CONST.WATER_SURFACE_SUB_Y, 'swim');
          saveState();
          return { ok: true, energyCost: 3, motionHint: 'swim', actionLabel: '🏊 水面へ浮上した', physicalResult: '水中から水面へ浮上した' };
        }
        AE.state.diveTurns = (AE.state.diveTurns || 0) + 1;
        if (AE.state.diveTurns > CONST.MAX_DIVE_TURNS) {
          AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          applyAbsPositionToRobot(absX, absZ, CONST.WATER_SURFACE_SUB_Y, 'swim');
          saveState();
          return { ok: true, energyCost: 5, motionHint: 'swim', actionLabel: '😮‍💨 息が苦しくなり自動で水面へ浮上した', physicalResult: '潜り続けて息が苦しくなったため自動で水面へ浮上した' };
        }
        AE.state.diveDepth = Math.min(2, (AE.state.diveDepth || 0) + 1);
        applyAbsPositionToRobot(absX, absZ, CONST.WATER_SURFACE_SUB_Y - AE.state.diveDepth, 'dive');
        saveState();
        return { ok: true, energyCost: 6, thirstCost: 1, hungerCost: 2, motionHint: 'dive', actionLabel: `🤿 水中（深さ${AE.state.diveDepth}）へ潜った`, physicalResult: `海中の深さ${AE.state.diveDepth}まで潜った` };
      }

      const nx = absX + dx, nz = absZ + dz;
      if (isBeyondWaterfallEdgeAbs(nx, nz)) {
        if (isAdventureMax200()) {
          applyAbsPositionToRobot(nx, nz, -25, 'fall');
          saveState();
          return {
            ok: true, gameOver: true, gameOverReason: 'waterfall_adventure_200', motionHint: 'fall', energyCost: 5,
            actionLabel: '🌊 冒険心MAXで外洋を越え、大滝から落下した！',
            physicalResult: 'ぼうけん合計200（MAX）に達し、外洋を越えて大滝から落下した（ゲームオーバー）'
          };
        }
        return { ok: false, motionHint: 'swim', actionLabel: '🌊 外洋の滝の強い流れに押し戻された', physicalResult: '外洋の滝のフチは流れが強く押し戻された' };
      }
      if (isInsideLandAbs(nx, nz)) {
        const ev = evaluateStepTarget(nx, nz, getRobotBaseSubY(), 'swim', stats, 0, hooks);
        if (!ev.ok) {
          return { ok: false, motionHint: 'swim', actionLabel: `🧱 岸が高くて上がれなかった（${ev.reason}）`, physicalResult: `海から岸へ上がろうとしたが、岸の高さ（${ev.reason}）が急で上がれなかった（素手で岸の上2段を削ると階段状に登れる）` };
        }
        AE.state.inWater = false; AE.state.diveDepth = 0; AE.state.diveTurns = 0;
        applyAbsPositionToRobot(nx, nz, ev.destSubY, ev.nextPosture);
        saveState();
        return { ok: true, moved: true, energyCost: 4, motionHint: 'scramble_climb', actionLabel: `🏖️ 海から${dName}の岸へ上がった`, physicalResult: `海から${dName}の岸へ自力で上陸した` };
      }
      applyAbsPositionToRobot(nx, nz, CONST.WATER_SURFACE_SUB_Y - (AE.state.diveDepth || 0), AE.state.diveDepth > 0 ? 'dive' : 'swim');
      saveState();
      return { ok: true, moved: true, energyCost: 4, thirstCost: 1, hungerCost: 1, motionHint: AE.state.diveDepth > 0 ? 'dive' : 'swim', actionLabel: `🏊 ${dName}へ1分割泳いだ`, physicalResult: `海の中を${dName}へ1分割泳いで進んだ` };
    }

    // 3. 姿勢変更（posture）
    if (action === 'posture') {
      if (AE.state.inWater) return { ok: false, motionHint: 'swim', actionLabel: '🏊 水中では姿勢を変えられなかった', physicalResult: '泳いでいる最中のため陸上の姿勢切替はできなかった' };
      if (target === 'crouch' || target === 'crawl') {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'crawl';
        return { ok: true, energyCost: 1, motionHint: 'crawl', actionLabel: '🧎 しゃがみ（ほふく）姿勢になった', physicalResult: '体を低くしてしゃがみ姿勢になった' };
      }
      if (target === 'stand') {
        const clear = getCeilingClearanceSubAt(absX, absZ, baseSubY, stats.wRank);
        if (clear < stats.standH) return { ok: false, motionHint: 'crawl', actionLabel: '🚫 天井が低く立ち上がれなかった', physicalResult: `頭上の空きが${clear}段しかないため立ち上がれなかった` };
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'stand';
        return { ok: true, energyCost: 1, motionHint: 'stand', actionLabel: '🧍 立ち上がった', physicalResult: '立ち上がった' };
      }
      if (target === 'sit') {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'sit';
        return { ok: true, energyCost: 0, motionHint: 'sit', actionLabel: '🪑 その場に腰を下ろして座った', physicalResult: 'その場に座った' };
      }
      if (target === 'jump') {
        const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
        const clear = getCeilingClearanceSubAt(absX, absZ, baseSubY, stats.wRank);
        if (clear <= stats.bodyHeight) return { ok: false, motionHint: 'idle', actionLabel: '🚫 天井がつかえてジャンプできなかった', physicalResult: '頭上に余裕がなくジャンプできなかった' };
        if (dx !== 0 || dz !== 0) {
          const ev = evaluateStepTarget(absX + dx, absZ + dz, baseSubY, 'stand', stats, 1, hooks);
          if (ev.ok && !ev.waterfallGameOver) {
            AE.state.inWater = Boolean(ev.enterWater);
            applyAbsPositionToRobot(absX + dx, absZ + dz, ev.destSubY, ev.nextPosture);
            saveState();
            return { ok: true, moved: true, energyCost: 5, thirstCost: 1, motionHint: 'jump', actionLabel: `🦘 ${dName}へジャンプした`, physicalResult: `${dName}方向へ1分割ジャンプして着地した` };
          }
        }
        return { ok: true, energyCost: 4, motionHint: 'jump', actionLabel: '🦘 その場でジャンプした', physicalResult: 'その場で真上へジャンプした' };
      }
      return { ok: true, energyCost: 0, motionHint: 'look', actionLabel: `👀 ${dName}の方を見渡した`, physicalResult: `${dName}の方へ顔を向けて周囲を見渡した` };
    }

    // 4. 素手で掘る（dig：掘った土は穴の中に詰め戻さず、手前・周囲の床へ散らばる）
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

        // 掘った土を周囲の空き床へ転がり散らばらせる
        const spot = findScatterLandingSpot(t.absX, t.absZ, t.subY, absX, absZ, baseSubY, stats, areaId, hooks);
        addLooseSoilAtFloor(spot.absX, spot.absZ, spot.floorSubY, 1, areaId);
        dugCount++;
      });

      saveState();
      return {
        ok: true,
        energyCost: dugCount >= 10 ? 7 : 4,
        thirstCost: 2,
        hungerCost: 2,
        motionHint: 'dig',
        actionLabel: `✋ ${dName}の土を${dugCount}分割掘り周囲へ散らばらせた`,
        physicalResult: `素手で${dName}の表面から土を${dugCount}分割削り、削った土が周囲の床へ散らばった（pickupで拾って運べる）`
      };
    }

    // 5. 置く・積む（place：土を優先して積む／target指定でアイテム選択可・周囲を囲むと出口が塞がる）
    if (action === 'place') {
      let placeIdx = -1;
      if (target && target !== 'none' && target !== 'front' && ITEM_TAGS[target]) {
        placeIdx = AE.state.bag.findIndex(id => id === target && hasTag(id, '置ける'));
      }
      // 未指定時は積み上げ用の土（積めるタグ）を最優先
      if (placeIdx < 0) placeIdx = AE.state.bag.findIndex(id => hasTag(id, '積める'));
      if (placeIdx < 0) placeIdx = AE.state.bag.findIndex(id => hasTag(id, '置ける'));
      if (placeIdx < 0) {
        return { ok: false, motionHint: 'idle', actionLabel: '🟫 置ける土やアイテムを持っていなかった', physicalResult: '手元に置ける土やアイテムがなく置けなかった' };
      }

      const itemId = AE.state.bag[placeIdx];
      const meta = ITEM_TAGS[itemId] || { name: itemId };
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 1);
      const edge = getFrontEdgeOffset(dx, dz, stats.wRank);
      const tx = absX + edge.ox, tz = absZ + edge.oz;
      if (!isInsideLandAbs(tx, tz)) {
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${dName}は海のため置けなかった`, physicalResult: `${dName}は海の上で足場がなく置けなかった` };
      }
      if (typeof hooks.checkOverlapObstacle === 'function') {
        const obs = hooks.checkOverlapObstacle(tx, tz, 1);
        if (obs && obs.blocked) {
          return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${dName}は塞がっていて置けなかった`, physicalResult: `${dName}は${obs.reason}のため置けなかった` };
        }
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
      const heightNow = curStack + 1;
      const wallWarn = (itemId === 'soil' && heightNow > stats.climbMax) ? '（自分の背より高く積んだため壁になった）' : '';
      return {
        ok: true, energyCost: 2, motionHint: 'place',
        actionLabel: `🟫 ${dName}へ${meta.name}を積んだ（計${heightNow}段）`,
        physicalResult: `${dName}の目の前に${meta.name}を1個積み上げた（現在${heightNow}段）${wallWarn}`
      };
    }

    // 6. 拾う（pickup：フチ距離1分割以内・体格別持ち運び上限まで素手で持つ）
    if (action === 'pickup') {
      if (AE.state.bag.length >= stats.carryCap) {
        return { ok: false, motionHint: 'idle', actionLabel: `🤲 両手がいっぱい（上限${stats.carryCap}個）で拾えなかった`, physicalResult: `体格の持ち運び上限（${stats.carryCap}個）に達していて拾えなかった` };
      }
      // 落ちているアイテム（フチ距離1分割以内）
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
          return { ok: true, energyCost: 1, motionHint: 'pickup', actionLabel: `🤲 ${meta.name}を素手で拾った（${AE.state.bag.length}/${stats.carryCap}）`, physicalResult: `すぐそばの${meta.name}を素手で拾い上げた（所持${AE.state.bag.length}/${stats.carryCap}）` };
        }
      }
      // ワールドアイテム（リンゴ等）
      if (typeof hooks.onPickupWorldItem === 'function') {
        const picked = hooks.onPickupWorldItem(absX, absZ, stats.wRank);
        if (picked && picked.picked) {
          if (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(picked.faceAngle)) ROBOT.rotY = picked.faceAngle;
          AE.state.bag.push(picked.itemId);
          saveState();
          return { ok: true, energyCost: 1, motionHint: 'pickup', actionLabel: `🤲 ${picked.itemName}を拾った（${AE.state.bag.length}/${stats.carryCap}）`, physicalResult: `足元そばの${picked.itemName}を素手で拾った（所持${AE.state.bag.length}/${stats.carryCap}）` };
        }
      }
      // 周囲1分割以内の散らばり土
      const { minOff, maxOff } = getFootprintBounds(stats.wRank);
      for (let ox = minOff - 1; ox <= maxOff + 1; ox++) {
        for (let oz = minOff - 1; oz <= maxOff + 1; oz++) {
          const tx = absX + ox, tz = absZ + oz;
          const stacks = getLooseSoilStacksInColumn(tx, tz, areaId);
          const st = stacks.find(s => s.count > 0 && Math.abs(s.floorSubY - baseSubY) <= stats.digReachH);
          if (st) {
            if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = getAngleBetweenFootprints(absX, absZ, stats.wRank, tx, tz, 1);
            addLooseSoilAtFloor(tx, tz, st.floorSubY, -1, areaId);
            AE.state.bag.push('soil');
            saveState();
            return { ok: true, energyCost: 1, motionHint: 'pickup', actionLabel: `🤲 散らばり土を1個拾った（${AE.state.bag.length}/${stats.carryCap}）`, physicalResult: `手の届く距離1分割の散らばり土を1個拾った（所持${AE.state.bag.length}/${stats.carryCap}・移動してplaceで積める）` };
          }
        }
      }
      return { ok: false, motionHint: 'idle', actionLabel: '🤲 手の届く距離1分割に拾えるものがなかった', physicalResult: '体のフチから距離1分割以内に拾えるものがなかった（近づく必要がある）' };
    }

    // 7. 渡す（give）
    if (action === 'give') {
      const giveIdx = AE.state.bag.findIndex(id => hasTag(id, '渡せる'));
      if (giveIdx < 0) return { ok: false, motionHint: 'idle', actionLabel: '🎁 渡せるものを何も持っていなかった', physicalResult: '誰かに渡せるアイテムを持っていなかった' };
      const itemId = AE.state.bag[giveIdx];
      const meta = ITEM_TAGS[itemId] || { name: itemId };
      if (typeof hooks.onGiveToResident === 'function') {
        const res = hooks.onGiveToResident(itemId, meta, absX, absZ, stats.wRank);
        if (res && res.accepted) {
          if (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(res.faceAngle)) ROBOT.rotY = res.faceAngle;
          AE.state.bag.splice(giveIdx, 1);
          saveState();
          return {
            ok: true, energyCost: 1, fulfillmentGain: 8, motionHint: 'give', talkedResidentId: res.residentId,
            actionLabel: `🎁 ${res.residentName}の方を向いて${meta.name}を渡した`,
            physicalResult: `${res.residentName}のそば（距離${res.edgeDist}分割）で向き合って${meta.name}を渡し、喜ばれた`
          };
        }
        if (res && res.tooFarNote) return { ok: false, motionHint: 'idle', actionLabel: '🎁 相手が遠くて渡せなかった', physicalResult: res.tooFarNote };
      }
      return { ok: false, motionHint: 'idle', actionLabel: '🎁 近く（距離2分割以内）に渡せる相手がいなかった', physicalResult: '体のフチから2分割ブロック以内に渡せる住人がいなかった' };
    }

    // 8. 投げる／押す・蹴る（throw / push：完全詰み時は目の前の積み土を蹴り崩して脱出）
    if (action === 'throw' || action === 'push') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 1);
      if (action === 'throw') {
        const throwIdx = AE.state.bag.findIndex(id => hasTag(id, '投げられる'));
        if (throwIdx < 0) return { ok: false, motionHint: 'idle', actionLabel: '🎯 投げるものを持っていなかった', physicalResult: '手元に投げられるものを持っていなかった' };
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
        return { ok: true, energyCost: 4, thirstCost: 1, motionHint: 'throw', actionLabel: `🎯 ${dName}へ${meta.name}を投げた`, physicalResult: `${meta.name}を${dName}方向へ投げ、${seaNote}` };
      }

      // push（目の前の散らばり土・積み土を押す／奥が塞がっていれば蹴り崩して脱出）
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
          return { ok: true, energyCost: 3, motionHint: 'push', actionLabel: `🦵 ${dName}の土を押し動かした`, physicalResult: `目の前の積み土・散らばり土を${dName}へ1分割押し動かした` };
        }
        // 奥が塞がっていて押せない場合（閉じ込め脱出）：蹴り崩して1個粉砕
        addLooseSoilAtFloor(px, pz, st.floorSubY, -1, areaId);
        saveState();
        return { ok: true, energyCost: 4, motionHint: 'push', actionLabel: `🦵 ${dName}の積み土を蹴り崩して隙間を作った`, physicalResult: `奥が塞がっていた${dName}の積み土を1個蹴り崩して出口を確保した` };
      }
      return { ok: false, motionHint: 'push', actionLabel: `🦵 ${dName}に押せるものがなかった`, physicalResult: `${dName}に押し動かせる土や物がなかった` };
    }

    // 9. 食べる（eat）
    if (action === 'eat') {
      const eatIdx = AE.state.bag.findIndex(id => hasTag(id, '食べられる'));
      if (eatIdx >= 0) {
        const itemId = AE.state.bag.splice(eatIdx, 1)[0];
        const meta = ITEM_TAGS[itemId] || { name: itemId };
        saveState();
        return {
          ok: true, energyCost: 0, hungerGain: stats.eatHungerGain, healthGain: stats.eatHealthGain, fulfillmentGain: 6, motionHint: 'eat',
          actionLabel: `🍎 ${meta.name}を食べた（空腹+${stats.eatHungerGain}）`,
          physicalResult: `持っていた${meta.name}を食べ、体格に応じて空腹が+${stats.eatHungerGain}・体力が+${stats.eatHealthGain}回復した`
        };
      }
      if (typeof hooks.onEatNearby === 'function') {
        const res = hooks.onEatNearby(absX, absZ, stats.wRank);
        if (res && res.ate) {
          if (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(res.faceAngle)) ROBOT.rotY = res.faceAngle;
          return {
            ok: true, energyCost: 0, hungerGain: stats.eatHungerGain, healthGain: stats.eatHealthGain, fulfillmentGain: 6, motionHint: 'eat',
            actionLabel: `🍎 そばの${res.foodName}を食べた（空腹+${stats.eatHungerGain}）`,
            physicalResult: `距離${res.edgeDist}分割の${res.foodName}を食べ、体格に応じて空腹が+${stats.eatHungerGain}・体力が+${stats.eatHealthGain}回復した`
          };
        }
        if (res && res.tooFarNote) return { ok: false, motionHint: 'idle', actionLabel: '🍽️ 食べ物が遠くて届かなかった', physicalResult: res.tooFarNote };
      }
      return { ok: false, motionHint: 'idle', actionLabel: '🍽️ 食べられるものがなかった', physicalResult: '手元にも体のフチから距離1分割以内にも食べられるものがなかった' };
    }

    // 10. 飲む（drink）
    if (action === 'drink') {
      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🧂 海水はしょっぱくて飲めなかった！', physicalResult: '海の水を飲もうとしたが、しょっぱくて飲めなかった（陸の湧き水スポットのフチまで行く必要がある）' };
      }
      if (typeof hooks.onDrinkFreshWater === 'function') {
        const res = hooks.onDrinkFreshWater(absX, absZ, stats.wRank);
        if (res && res.drank) {
          if (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(res.faceAngle)) ROBOT.rotY = res.faceAngle;
          return {
            ok: true, energyCost: 0, thirstGain: stats.drinkThirstGain, healthGain: stats.drinkHealthGain, fulfillmentGain: 5, motionHint: 'drink',
            actionLabel: `💧 湧き水を飲んだ（水分+${stats.drinkThirstGain}）`,
            physicalResult: `湧き水スポットのフチ（距離${res.edgeDist}分割）で水を飲み、体格に応じて水分が+${stats.drinkThirstGain}・体力が+${stats.drinkHealthGain}回復した`
          };
        }
        if (res && res.tooFarNote) return { ok: false, motionHint: 'idle', actionLabel: '💧 湧き水が遠くて飲めなかった', physicalResult: res.tooFarNote };
      }
      return { ok: false, motionHint: 'idle', actionLabel: '💧 近くに飲める真水がなかった', physicalResult: '湧き水スポットのフチ（距離1分割以内）に隣接していないため飲めなかった' };
    }

    // 11. 寝る・休む（rest）
    if (action === 'rest') {
      if (AE.state.inWater) return { ok: false, motionHint: 'swim', actionLabel: '🏊 海の中では眠れなかった', physicalResult: '泳いでいる最中のため眠れなかった（陸へ上がる必要がある）' };
      const startingNew = (AE.state.sleepTurnsLeft || 0) <= 0;
      if (startingNew) AE.state.sleepTurnsLeft = CONST.DEFAULT_SLEEP_TURNS - 1;
      else AE.state.sleepTurnsLeft = Math.max(0, AE.state.sleepTurnsLeft - 1);
      saveState();
      const progressNum = CONST.DEFAULT_SLEEP_TURNS - AE.state.sleepTurnsLeft;
      const doneNote = AE.state.sleepTurnsLeft === 0 ? '（ぐっすり眠り終えた！）' : `（睡眠 ${progressNum}/${CONST.DEFAULT_SLEEP_TURNS}ターン目）`;
      return {
        ok: true, isRestTurn: true, isSleepingTurn: true,
        energyGain: stats.sleepEnergyGain, healthGain: stats.sleepHealthGain, fulfillmentGain: 2, motionHint: 'rest',
        actionLabel: `💤 眠って休んだ${doneNote}`,
        physicalResult: `その場で休養・睡眠をとった${doneNote}（元気+${stats.sleepEnergyGain}・体力+${stats.sleepHealthGain}）`
      };
    }

    // 12. 話す（talk）
    if (action === 'talk') {
      if (typeof hooks.onTalkWithResident === 'function') {
        const res = hooks.onTalkWithResident(absX, absZ, stats.wRank);
        if (res && res.talked) {
          if (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(res.faceAngle)) ROBOT.rotY = res.faceAngle;
          if (AE.state.lastTalkTargetId === res.residentId) AE.state.talkStreak = (AE.state.talkStreak || 0) + 1;
          else { AE.state.lastTalkTargetId = res.residentId; AE.state.talkStreak = 1; }
          saveState();
          const fulGain = AE.state.talkStreak === 1 ? 3 : (AE.state.talkStreak === 2 ? 1 : 0);
          const boreNote = AE.state.talkStreak >= 3 ? '（連続会話で少し話し飽きてきた）' : '';
          return {
            ok: true, energyCost: 1, fulfillmentGain: fulGain, motionHint: 'talk', talkedResidentId: res.residentId,
            actionLabel: `💬 ${res.residentName}と向き合って話した（充実+${fulGain}）`,
            physicalResult: `${res.residentName}と体のフチ距離${res.edgeDist}分割で互いに視線を合わせて会話した（充実+${fulGain}）${boreNote}`
          };
        }
        if (res && res.tooFarNote) return { ok: false, motionHint: 'idle', actionLabel: '💬 相手が遠くて話しかけられなかった', physicalResult: res.tooFarNote };
      }
      return { ok: false, motionHint: 'idle', actionLabel: '💬 距離2分割以内に話せる相手がいなかった', physicalResult: '互いの体のフチが2分割ブロック以内にいる住人がいなかった（まず相手へ近づく必要がある）' };
    }

    // play
    return {
      ok: true, energyCost: 4, thirstCost: 1, hungerCost: 1, fulfillmentGain: 10, motionHint: 'play',
      actionLabel: '🎵 思い思いに遊んだ',
      physicalResult: '周囲の景色や空気を感じながら気ままに遊んだ（充実+10）'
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
    AE.state.inWater = false; AE.state.diveDepth = 0; AE.state.diveTurns = 0;
    AE.state.sleepTurnsLeft = 0; AE.state.talkStreak = 0; AE.state.lastTalkTargetId = null;
    saveState();
  }

  AE.hasTag = hasTag;
  AE.saveState = saveState;
  AE.loadState = loadState;
  AE.resetState = resetState;
  AE.getFootprintBounds = getFootprintBounds;
  AE.getFootprintRect = getFootprintRect;
  AE.getFootprintEdgeDist = getFootprintEdgeDist;
  AE.getAngleBetweenFootprints = getAngleBetweenFootprints;
  AE.getRelativeDirName = getRelativeDirName;
  AE.getBodyStats = getBodyStats;
  AE.computeFallDamage = computeFallDamage;
  AE.isAdventureMax200 = isAdventureMax200;
  AE.getRobotAbsPos = getRobotAbsPos;
  AE.getRobotBaseSubY = getRobotBaseSubY;
  AE.computeFootprintFloorSubY = computeFootprintFloorSubY;
  AE.isInsideLandAbs = isInsideLandAbs;
  AE.getSurroundingsSummary = getSurroundingsSummary;
  AE.executeAction = executeAction;
  AE.updateSixGaugesAndExp = updateSixGaugesAndExp;
  AE.updateHiddenParamWithStreak = updateHiddenParamWithStreak;
  AE.handleGameOverReset = handleGameOverReset;

  if (window.DebugGuard) window.DebugGuard.markLoaded('action_engine.js');
})();
