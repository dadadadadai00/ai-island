// ============================================================================
// 【新土台 5/9 改：action_engine.js】
// ・純粋な5×5×5物理エンジン（攻略ヒント・UNAVAILABLE・東西南北・遠隔透視を全廃）
// ・360°相対視界（前後左右・斜め・上下／障害物裏不可視／未確認は見た目のみ／歩数距離表示）
// ・move（水中自動泳ぎ・潜る/浮上・上陸統合）＋ interact（調べる・使う1本化）
// ・睡眠（元気50未満・ターン数決定・自動経過用stepSleepTurn）＆休憩（元気80未満・毎ターン判断）
// ============================================================================
(function initActionEngine() {
  const AE = window.ActionEngine = window.ActionEngine || {};

  const CONST = AE.CONST = {
    STORAGE_KEY: 'ais_island_action_state_v6',
    HEIGHT_RANK: { tiny: 1, small: 2, medium: 3, large: 4, giant: 5 },
    WIDTH_RANK:  { slim1: 1, slim2: 2, normal3: 3, fat4: 4, fat5: 5 },
    STAIR_MAX_BY_H: [0, 0, 1, 1, 2, 2],
    CRAWL_H_BY_H:   [0, 1, 1, 2, 2, 3],
    MAX_DIVE_TURNS: 3,
    SLEEP_MAX_ENERGY: 50,
    REST_MAX_ENERGY:  80,
    DRINK_FULL_THRESHOLD: 100,
    WATER_BOTTLE_RECOVERY: 50,
    ONIGIRI_RECOVERY: 50,
    SPRING_RECOVERY: 100
  };

  const BAG_RULES = AE.BAG_RULES = {
    defaultBagSlots: 10,
    defaultMaxStack: 125,
    itemMaxStackOverrides: {},
    bodySlotOverrides: {}
  };

  const EXCHANGE_TRADES = AE.EXCHANGE_TRADES = [
    { id: 'water',   giveId: 'soil', giveIcon: '🟫', giveName: '土の塊', giveQty: 5, getId: 'water_bottle', getIcon: '💧', getName: 'ペットボトルの水', getQty: 1, desc: '水分 +50 回復' },
    { id: 'onigiri', giveId: 'soil', giveIcon: '🟫', giveName: '土の塊', giveQty: 5, getId: 'onigiri',      getIcon: '🍙', getName: 'おにぎり',         getQty: 1, desc: '空腹 +50 回復' },
    { id: 'spring',  giveId: 'gem',  giveIcon: '💎', giveName: '宝石',   giveQty: 1, getId: 'spring_item',  getIcon: '⛲', getName: '湧き水(設置用)',   getQty: 1, desc: '1×1×1設置・水分+100(何度でも可)' }
  ];

  const ITEM_TAGS = AE.ITEM_TAGS = {
    soil:         { id: 'soil',         name: '土',           tags: ['持てる', '置ける', '積める', '投げられる', '交換できる', '保管できる', '自然'] },
    water_bottle: { id: 'water_bottle', name: '水ボトル',     tags: ['持てる', '置ける', '投げられる', '飲める', '保管できる'] },
    onigiri:      { id: 'onigiri',      name: 'おにぎり',     tags: ['持てる', '置ける', '投げられる', '食べられる', '保管できる'] },
    gem:          { id: 'gem',          name: '宝石',         tags: ['持てる', '置ける', '投げられる', '交換できる', '保管できる', '貴重'] },
    spring_item:  { id: 'spring_item',  name: '湧き水のもと', tags: ['持てる', '置ける', '設置できる', '保管できる'] },
    flower:       { id: 'flower',       name: '花',           tags: ['持てる', '置ける', '投げられる', '保管できる', 'きれい'] },
    stone:        { id: 'stone',        name: '石',           tags: ['持てる', '置ける', '投げられる', '保管できる', '硬い'] },
    wood:         { id: 'wood',         name: '木',           tags: ['持てる', '置ける', '投げられる', '保管できる', '浮かぶ'] },
    oil:          { id: 'oil',          name: 'オイル',       tags: ['持てる', '置ける', '投げられる', '保管できる', 'すべる'] },
    grass:        { id: 'grass',        name: '草',           tags: ['持てる', '置ける', '投げられる', '保管できる', '自然'] }
  };

  // --- 相対方向 ⇄ 世界方向 変換（キャラ基準：東西南北をAIへ渡さない） ---
  const REL_ANGLE_OFFSETS = {
    '前':   0,
    '右前': Math.PI / 4,
    '右':   Math.PI / 2,
    '右後': Math.PI * 0.75,
    '後':   Math.PI,
    '左後': -Math.PI * 0.75,
    '左':   -Math.PI / 2,
    '左前': -Math.PI / 4
  };

  function snapRotTo8Dir(rotY) {
    const base = Number.isFinite(rotY) ? rotY : Math.PI;
    const step = Math.PI / 4;
    return Math.round(base / step) * step;
  }

  function relativeDirToWorldDir(relDir, baseRotY) {
    const clean = String(relDir || '前').trim();
    const rotBase = snapRotTo8Dir(baseRotY);
    if (clean === '上') return { rel: '上', dx: 0, dz: 0, dy: 1, rot: rotBase };
    if (clean === '下') return { rel: '下', dx: 0, dz: 0, dy: -1, rot: rotBase };
    if (clean === 'なし') return { rel: 'なし', dx: 0, dz: 0, dy: 0, rot: rotBase };
    const off = REL_ANGLE_OFFSETS[clean] ?? 0;
    const worldRot = rotBase - off;
    const dx = Math.round(Math.sin(worldRot));
    const dz = Math.round(Math.cos(worldRot));
    const exactRot = (dx !== 0 || dz !== 0) ? Math.atan2(dx, dz) : rotBase;
    return { rel: REL_ANGLE_OFFSETS[clean] !== undefined ? clean : '前', dx, dz, dy: 0, rot: exactRot };
  }

  function worldVecToRelativeDir(vx, vz, baseRotY) {
    if (Math.hypot(vx, vz) < 0.05) return '足元';
    const rot = Number.isFinite(baseRotY) ? baseRotY : Math.PI;
    const fwdX = Math.sin(rot), fwdZ = Math.cos(rot);
    const rightX = -fwdZ, rightZ = fwdX;
    const fDot = vx * fwdX + vz * fwdZ;
    const rDot = vx * rightX + vz * rightZ;
    const ang = Math.atan2(rDot, fDot);
    const deg = ang * 180 / Math.PI;
    if (deg >= -22.5 && deg < 22.5) return '前';
    if (deg >= 22.5 && deg < 67.5) return '右前';
    if (deg >= 67.5 && deg < 112.5) return '右';
    if (deg >= 112.5 && deg < 157.5) return '右後';
    if (deg >= -67.5 && deg < -22.5) return '左前';
    if (deg >= -112.5 && deg < -67.5) return '左';
    if (deg >= -157.5 && deg < -112.5) return '左後';
    return '後';
  }

  // 触れる距離(1以下)は「目の前」、離れている場合は歩数で明確に伝える
  function formatStepDistance(dist) {
    const d = Math.max(0, Math.round(Number(dist) || 0));
    if (d <= 1) return '目の前';
    return `${d}歩先`;
  }

  function hasTag(itemId, tag) {
    const meta = ITEM_TAGS[itemId];
    return Boolean(meta && Array.isArray(meta.tags) && meta.tags.includes(tag));
  }

  function resolveItemAlias(raw) {
    const t = String(raw || '').trim().toLowerCase();
    if (!t || t === 'none' || t === 'なし' || t === 'all' || t === 'すべて') return '';
    if (ITEM_TAGS[t]) return t;
    if (t.includes('水ボトル') || t.includes('ペットボトル') || t === 'water' || t === 'bottle' || t === '水') return 'water_bottle';
    if (t.includes('おにぎり') || t === 'food' || t === 'rice' || t === 'riceball') return 'onigiri';
    if (t.includes('湧き水') || t === 'spring' || t === 'well') return 'spring_item';
    if (t.includes('土') || t === 'dirt' || t === 'earth') return 'soil';
    if (t.includes('宝石') || t === 'jewel' || t === 'crystal') return 'gem';
    if (t.includes('花')) return 'flower';
    if (t.includes('石')) return 'stone';
    if (t.includes('木')) return 'wood';
    if (t.includes('オイル')) return 'oil';
    if (t.includes('草')) return 'grass';
    return '';
  }

  function getMaxStackForItem(itemId) {
    const ov = BAG_RULES.itemMaxStackOverrides && BAG_RULES.itemMaxStackOverrides[itemId];
    if (Number.isFinite(ov) && ov > 0) return Math.floor(ov);
    return Math.max(1, Math.floor(Number(BAG_RULES.defaultMaxStack) || 125));
  }

  function getBagSlotCap() {
    const r = (typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT : {};
    const key = `${r.sizeLevel || 'tiny'}_${r.bodyType || 'slim1'}`;
    const ov = BAG_RULES.bodySlotOverrides && BAG_RULES.bodySlotOverrides[key];
    if (Number.isFinite(ov) && ov > 0) return Math.floor(ov);
    return Math.max(1, Math.floor(Number(BAG_RULES.defaultBagSlots) || 10));
  }

  function normalizeBagArray(rawBag) {
    const out = [];
    if (!Array.isArray(rawBag)) return out;
    rawBag.forEach(entry => {
      if (!entry) return;
      let id = '', qty = 0;
      if (typeof entry === 'string') { id = entry; qty = 1; }
      else if (entry.id && Number(entry.count) > 0) { id = String(entry.id); qty = Math.floor(Number(entry.count)); }
      if (!id || qty <= 0) return;
      const maxSt = getMaxStackForItem(id);
      let rem = qty;
      for (let i = 0; i < out.length && rem > 0; i++) {
        if (out[i].id === id && out[i].count < maxSt) {
          const add = Math.min(rem, maxSt - out[i].count);
          out[i].count += add;
          rem -= add;
        }
      }
      while (rem > 0) {
        const add = Math.min(rem, maxSt);
        out.push({ id, count: add });
        rem -= add;
      }
    });
    return out;
  }

  function normalizeStorageObj(rawStorage) {
    const out = {};
    if (rawStorage && typeof rawStorage === 'object') {
      Object.keys(rawStorage).forEach(k => {
        const qty = Math.max(0, Math.floor(Number(rawStorage[k]) || 0));
        if (qty > 0) out[k] = qty;
      });
    }
    return out;
  }

  function getBagCountsMap() {
    const map = {};
    (AE.state.bag || []).forEach(slot => {
      if (!slot || !slot.id || slot.count <= 0) return;
      map[slot.id] = (map[slot.id] || 0) + slot.count;
    });
    return map;
  }

  function countBagItem(itemId) {
    let sum = 0;
    (AE.state.bag || []).forEach(slot => {
      if (slot && slot.id === itemId && slot.count > 0) sum += slot.count;
    });
    return sum;
  }

  function getMaxAddableQty(itemId) {
    const slots = AE.state.bag || [];
    const cap = getBagSlotCap();
    const maxSt = getMaxStackForItem(itemId);
    let room = 0;
    slots.forEach(s => {
      if (s && s.id === itemId && s.count < maxSt) room += (maxSt - s.count);
    });
    room += Math.max(0, cap - slots.length) * maxSt;
    return room;
  }

  function canAddBagItem(itemId, qty = 1) {
    return getMaxAddableQty(itemId) >= Math.max(1, Math.floor(qty));
  }

  function addBagItem(itemId, qty = 1) {
    const want = Math.max(0, Math.floor(Number(qty) || 0));
    if (!itemId || want <= 0) return 0;
    if (!Array.isArray(AE.state.bag)) AE.state.bag = [];
    const cap = getBagSlotCap();
    const maxSt = getMaxStackForItem(itemId);
    let rem = want;
    for (let i = 0; i < AE.state.bag.length && rem > 0; i++) {
      const s = AE.state.bag[i];
      if (s.id === itemId && s.count < maxSt) {
        const put = Math.min(rem, maxSt - s.count);
        s.count += put;
        rem -= put;
      }
    }
    while (rem > 0 && AE.state.bag.length < cap) {
      const put = Math.min(rem, maxSt);
      AE.state.bag.push({ id: itemId, count: put });
      rem -= put;
    }
    return want - rem;
  }

  function removeBagItem(itemId, qty = 1) {
    const want = Math.max(0, Math.floor(Number(qty) || 0));
    if (!itemId || want <= 0 || !Array.isArray(AE.state.bag)) return 0;
    let rem = want;
    for (let i = AE.state.bag.length - 1; i >= 0 && rem > 0; i--) {
      const s = AE.state.bag[i];
      if (s.id !== itemId) continue;
      const take = Math.min(rem, s.count);
      s.count -= take;
      rem -= take;
      if (s.count <= 0) AE.state.bag.splice(i, 1);
    }
    return want - rem;
  }

  function findFirstBagItemByTag(tag) {
    const slots = AE.state.bag || [];
    for (let i = 0; i < slots.length; i++) {
      if (slots[i] && slots[i].count > 0 && hasTag(slots[i].id, tag)) return slots[i].id;
    }
    return '';
  }

  function getStorageSummaryJa() {
    const st = AE.state.storage || {};
    const keys = Object.keys(st).filter(k => (st[k] || 0) > 0);
    if (!keys.length) return '空っぽ';
    return keys.map(k => `${ITEM_TAGS[k]?.name || k}×${st[k]}`).join('、');
  }

  function getStorageTotalCount() {
    const st = AE.state.storage || {};
    return Object.keys(st).reduce((acc, k) => acc + Math.max(0, Math.floor(Number(st[k]) || 0)), 0);
  }

  function createDefaultActionState() {
    return {
      bag: [
        { id: 'onigiri', count: 5 },
        { id: 'water_bottle', count: 5 }
      ],
      storage: {},
      confirmedFacilities: {},
      signRead: false,
      inWater: false,
      inSpring: false,
      onBuilding: false,
      diveDepth: 0,
      diveTurns: 0,
      sleepTurnsLeft: 0,
      isResting: false,
      exchangeSoilDeposited: 0
    };
  }

  AE.state = createDefaultActionState();

  function syncRobotSleepRestFlags() {
    if (typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.sleepTurnsLeft = Math.max(0, Math.floor(Number(AE.state.sleepTurnsLeft) || 0));
      ROBOT.isResting = Boolean(AE.state.isResting);
    }
  }

  function exportState() {
    return JSON.parse(JSON.stringify(AE.state));
  }

  function importState(saved) {
    const base = createDefaultActionState();
    if (saved && typeof saved === 'object') {
      AE.state = Object.assign(base, JSON.parse(JSON.stringify(saved)));
      AE.state.bag = normalizeBagArray(saved.bag);
      AE.state.storage = normalizeStorageObj(saved.storage);
      if (!AE.state.confirmedFacilities || typeof AE.state.confirmedFacilities !== 'object') AE.state.confirmedFacilities = {};
      if (!Number.isFinite(AE.state.exchangeSoilDeposited)) AE.state.exchangeSoilDeposited = 0;
      AE.state.signRead = Boolean(AE.state.signRead);
      AE.state.inWater = Boolean(AE.state.inWater);
      AE.state.inSpring = false;
      AE.state.onBuilding = Boolean(AE.state.onBuilding);
      AE.state.sleepTurnsLeft = Math.max(0, Math.floor(Number(AE.state.sleepTurnsLeft) || 0));
      AE.state.isResting = Boolean(AE.state.isResting);
    } else {
      AE.state = base;
    }
    syncRobotSleepRestFlags();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
  }

  function saveState() {
    syncRobotSleepRestFlags();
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
    syncRobotSleepRestFlags();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
  }

  function resetState() {
    AE.state = createDefaultActionState();
    saveState();
  }

  // --- 体格・代謝・移動範囲・落下ダメージ ---
  function computeMetabolismBySizeAvg(sizeAvg) {
    const s = Math.max(1, Math.min(5, Number(sizeAvg) || 2));
    return {
      baseThirstDrain: Math.round(1 + s),
      baseHungerDrain: Math.round(1 + s),
      baseEnergyDrain: Math.max(1, Math.round(s * 0.6)),
      starveHealthDrain: Math.round(3 + s),
      sleepHealthGain: s <= 2 ? 3 : 2,
      sleepEnergyGain: Math.round(12 - s * 0.8),
      restEnergyGain: Math.max(4, Math.round((12 - s * 0.8) * 0.55)),
      restHealthGain: 1,
      sleepThirstDrain: Math.max(1, Math.round(s * 0.5)),
      sleepHungerDrain: Math.max(1, Math.round(s * 0.5)),
      eatHungerGain: CONST.ONIGIRI_RECOVERY,
      drinkThirstGain: CONST.WATER_BOTTLE_RECOVERY
    };
  }

  function getBodyStats() {
    const r = (typeof ROBOT !== 'undefined' && ROBOT) ? ROBOT : {};
    const hRank = CONST.HEIGHT_RANK[r.sizeLevel || 'tiny'] || 1;
    const wRank = CONST.WIDTH_RANK[r.bodyType || 'slim1'] || 1;
    const slimRank = 6 - wRank;
    const moveMasses = Math.max(hRank, slimRank);
    const moveStep = moveMasses * 5;
    const isCrawl = (r.posture === 'crawl');
    const sizeAvg = (hRank + wRank) * 0.5;
    const meta = computeMetabolismBySizeAvg(sizeAvg);
    const bagSlots = getBagSlotCap();
    const maxStack = Math.max(1, Math.floor(Number(BAG_RULES.defaultMaxStack) || 125));

    return Object.assign({
      hRank, wRank, slimRank, sizeAvg,
      stairMax: CONST.STAIR_MAX_BY_H[hRank] || 0,
      climbMax: hRank,
      jumpClimbMax: hRank + 1,
      standH: hRank,
      crawlH: CONST.CRAWL_H_BY_H[hRank] || 1,
      bodyHeight: isCrawl ? (CONST.CRAWL_H_BY_H[hRank] || 1) : hRank,
      digReach: hRank,
      digQuota: wRank * hRank,
      moveMasses, moveStep,
      safeDropH: hRank,
      maxStackHeight: hRank * 2,
      bagSlots, maxStack,
      carryCap: bagSlots,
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

  function checkConditionFumble(action, target, lifeObj) {
    if (!lifeObj) return null;
    const heavyActions = ['dig', 'place', 'throw', 'push'];
    const isHeavy = heavyActions.includes(action) || (action === 'posture' && target === 'jump');
    if (!isHeavy) return null;
    const minVital = Math.min(lifeObj.health ?? 100, lifeObj.thirst ?? 100, lifeObj.hunger ?? 100, lifeObj.energy ?? 100);
    if (minVital >= 20) return null;
    const failRate = minVital <= 0 ? 0.32 : 0.15;
    if (Math.random() < failRate) {
      return '体に力が入らず、ふらついてうまくいかなかった';
    }
    return null;
  }

  function findReachablePlacedSpring(pos, stats) {
    const VW = window.VoxelWorld;
    if (!VW) return null;
    const springs = VW.getPlacedSprings();
    let best = null, bestScore = 9999;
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

  function measureWallHeightAbove(x, fromY, z) {
    const VW = window.VoxelWorld;
    let y = fromY;
    while (y <= VW.CONST.MAX_Y && VW.isSolid(x, y, z)) y++;
    return Math.max(0, y - fromY);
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

  // ==========================================================================
  // 【360°相対視界＆接触感覚（ai_input.js専用窓口・ネタバレゼロ）】
  // ・東西南北、絶対座標、未発見施設名、遠隔在庫、UNAVAILABLE、計算式なし
  // ・障害物裏は見えない（hasLineOfSight維持）
  // ==========================================================================
  function getRelativeSurroundings() {
    const VW = window.VoxelWorld;
    const stats = getBodyStats();
    const pos = getRobotPos();
    const rotY = (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI;
    const eyeY = pos.y + Math.max(0.9, stats.bodyHeight * 0.78);
    const selfRect = VW ? VW.getFootprintRect(pos.x, pos.z, stats.wRank) : { centerWX: 0, centerWZ: 0 };

    if (!VW) {
      return { visible: [], adjacentText: '前:平ら / 右:平ら / 左:平ら / 後:平ら / 上:空 / 下:地面', drops: [] };
    }

    const visible = [];
    const confirmed = AE.state.confirmedFacilities || {};

    // 1. 建物・設置湧き水（360°視界・障害物裏不可視・未確認は見た目のみ・遠隔透視なし）
    VW.getVitalFacilities().forEach(f => {
      const dist = VW.getEdgeDist(pos.x, pos.z, stats.wRank, f.x, f.z, f.wRank);
      const tRect = VW.getFootprintRect(f.x, f.z, f.wRank);
      const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      const dy = f.floorY - pos.y;
      const heightTag = dy >= 3 ? '(高い所)' : (dy <= -3 ? '(低い所)' : '');

      let inSight = false;
      if (dist <= 1 && Math.abs(pos.y - f.floorY) <= stats.hRank + 2) {
        inSight = true;
      } else if (VW.hasLineOfSight(pos.x, eyeY, pos.z, f.x, f.eyeTargetY, f.z, stats.wRank, f.wRank)) {
        inSight = true;
      }
      if (!inSight) return;

      const distLabel = formatStepDistance(dist);
      if (f.isPlacedSpring) {
        visible.push(`${relDir}(${distLabel})${heightTag}:湧き水`);
        return;
      }

      const isFront = !AE.state.inWater && (
        (f.id === 'exchange' && VW.isAtFacilityFront(pos.x, pos.y, pos.z, stats.wRank, VW.EXCHANGE_SPOT)) ||
        (f.id === 'storage'  && VW.isAtFacilityFront(pos.x, pos.y, pos.z, stats.wRank, VW.STORAGE_SPOT))
      );

      if (isFront) {
        if (!AE.state.confirmedFacilities) AE.state.confirmedFacilities = {};
        AE.state.confirmedFacilities[f.id] = true;
        if (f.id === 'exchange') {
          const dep = AE.state.exchangeSoilDeposited || 0;
          visible.push(`${relDir}(目の前):交換所の入口(預け土:${dep})`);
        } else if (f.id === 'storage') {
          visible.push(`${relDir}(目の前):保管庫の入口(中身:${getStorageSummaryJa()})`);
        }
      } else if (confirmed[f.id]) {
        visible.push(`${relDir}(${distLabel})${heightTag}:${f.name}`);
      } else {
        visible.push(`${relDir}(${distLabel})${heightTag}:四角い建物`);
      }
    });

    // 2. 木の板（未読看板：存在している間だけ360°視界で見た目ベース検知）
    const signPos = (typeof VW.getSignPos === 'function') ? VW.getSignPos() : null;
    if (signPos) {
      const sDist = VW.getEdgeDist(pos.x, pos.z, stats.wRank, signPos.x, signPos.z, 1);
      const tRect = VW.getFootprintRect(signPos.x, signPos.z, 1);
      const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      const dy = signPos.y - pos.y;
      const heightTag = dy >= 3 ? '(高い所)' : (dy <= -3 ? '(低い所)' : '');
      let sInSight = false;
      if (sDist <= 1 && Math.abs(pos.y - signPos.y) <= stats.hRank + 1) sInSight = true;
      else if (VW.hasLineOfSight(pos.x, eyeY, pos.z, signPos.x, signPos.y + 0.6, signPos.z, stats.wRank, 1)) sInSight = true;

      if (sInSight) {
        const label = (sDist <= 1 && Math.abs(pos.y - signPos.y) <= stats.hRank)
          ? '文字が書かれた木の板'
          : '木の板';
        visible.push(`${relDir}(${formatStepDistance(sDist)})${heightTag}:${label}`);
      }
    }

    // 3. 露出している光る石（宝石ブロック：未掘削なので名前は伏せて見た目のみ）
    let gemShown = 0;
    const scanR = 8;
    for (let x = Math.max(VW.CONST.MIN_X, pos.x - scanR); x <= Math.min(VW.CONST.MAX_X, pos.x + scanR) && gemShown < 2; x++) {
      for (let z = Math.max(VW.CONST.MIN_Z, pos.z - scanR); z <= Math.min(VW.CONST.MAX_Z, pos.z + scanR) && gemShown < 2; z++) {
        for (let y = Math.max(VW.CONST.MIN_Y, pos.y - 5); y <= Math.min(VW.CONST.MAX_Y, pos.y + 5) && gemShown < 2; y++) {
          if (!VW.isGem(x, y, z) || !VW.isExposed(x, y, z)) continue;
          const dist = VW.getEdgeDist(pos.x, pos.z, stats.wRank, x, z, 1);
          if (dist > 1 && !VW.hasLineOfSight(pos.x, eyeY, pos.z, x, y + 0.5, z, stats.wRank, 1)) continue;
          const tRect = VW.getFootprintRect(x, z, 1);
          const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
          visible.push(`${relDir}(${formatStepDistance(dist)}):光る石の塊`);
          gemShown++;
        }
      }
    }

    // 4. 視界内の落ち物（障害物裏不可視）
    const drops = [];
    const seenDrop = new Set();
    (VW.items || []).forEach(it => {
      if (!it || it.count <= 0) return;
      const dist = VW.getEdgeDist(pos.x, pos.z, stats.wRank, it.x, it.z, 1);
      if (dist > 18) return;
      if (dist > 1 && !VW.hasLineOfSight(pos.x, eyeY, pos.z, it.x, it.y + 0.8, it.z, stats.wRank, 1)) return;
      const key = `${it.id}|${it.x},${it.y},${it.z}`;
      if (seenDrop.has(key)) return;
      seenDrop.add(key);
      const tRect = VW.getFootprintRect(it.x, it.z, 1);
      const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      const meta = ITEM_TAGS[it.id] || { name: it.id };
      const qtyTxt = it.count > 1 ? `×${it.count}` : '';
      drops.push(`${relDir}(${formatStepDistance(dist)}):${meta.name}${qtyTxt}`);
    });

    const { minOff, maxOff } = VW.getFootprintBounds(stats.wRank);
    let looseNear = 0;
    for (let ox = minOff - 1; ox <= maxOff + 1; ox++) {
      for (let oz = minOff - 1; oz <= maxOff + 1; oz++) {
        const cx = pos.x + ox, cz = pos.z + oz;
        if (!VW.isLandXZ(cx, cz)) continue;
        for (let dy = -1; dy <= Math.max(1, stats.digReach); dy++) {
          if (VW.isLooseSoil(cx, pos.y + dy, cz)) looseNear++;
        }
      }
    }
    if (looseNear > 0) drops.unshift(`足元(目の前):崩れた土×${looseNear}`);

    // 5. 前・右・左・後・上・下の隣接状況（相対方向・ヒントなし）
    const adjLabels = [];
    ['前', '右', '左', '後'].forEach(rel => {
      const wd = relativeDirToWorldDir(rel, rotY);
      const stepX = pos.x + wd.dx, stepZ = pos.z + wd.dz;
      const edge = VW.getFrontEdgeOffset(wd.dx, wd.dz, stats.wRank);
      const tx = pos.x + edge.ox, tz = pos.z + edge.oz;

      if (VW.isWaterfallXZ(stepX, stepZ) || VW.isWaterfallXZ(tx, tz)) {
        adjLabels.push(`${rel}:滝`); return;
      }
      if (VW.isSeaXZ(tx, tz)) {
        adjLabels.push(`${rel}:海`); return;
      }
      if (VW.isSolid(tx, pos.y, tz)) {
        if (VW.isSignBlock && VW.isSignBlock(tx, pos.y, tz)) {
          adjLabels.push(`${rel}:文字の板`); return;
        }
        if (VW.isBuilding(tx, pos.y, tz)) {
          const bId = (VW.getBuildingNameAt(tx, tz) === '交換所') ? 'exchange' : 'storage';
          const isFront = (bId === 'exchange' && VW.isAtFacilityFront(pos.x, pos.y, pos.z, stats.wRank, VW.EXCHANGE_SPOT))
            || (bId === 'storage' && VW.isAtFacilityFront(pos.x, pos.y, pos.z, stats.wRank, VW.STORAGE_SPOT));
          if (isFront) {
            adjLabels.push(`${rel}:${bId === 'exchange' ? '交換所の入口' : '保管庫の入口'}`);
          } else {
            adjLabels.push(`${rel}:建物の壁`);
          }
          return;
        }
        if (VW.isSpringBlock(tx, pos.y, tz)) {
          adjLabels.push(`${rel}:湧き水`); return;
        }
        if (VW.isGem(tx, pos.y, tz)) {
          adjLabels.push(`${rel}:光る石の壁`); return;
        }
        const hDiff = measureWallHeightAbove(tx, pos.y, tz);
        adjLabels.push(`${rel}:段差+${hDiff}`);
        return;
      }

      const floorY = VW.findFloorBelowCell(tx, pos.y + 1, tz);
      const diff = floorY - pos.y;
      if (VW.isBuilding(tx, floorY - 1, tz)) {
        adjLabels.push(`${rel}:建物の屋根(${diff})`); return;
      }
      if (VW.isSpringBlock(tx, floorY - 1, tz)) {
        adjLabels.push(`${rel}:湧き水`); return;
      }
      if (diff === 0) adjLabels.push(`${rel}:平ら`);
      else if (diff > 0) adjLabels.push(`${rel}:段差+${diff}`);
      else adjLabels.push(`${rel}:低い(${diff})`);
    });

    if (AE.state.inWater) {
      const upTxt = (AE.state.diveDepth || 0) > 0 ? '水中(上に水面)' : '空';
      adjLabels.push(`上:${upTxt}`, '下:海の中');
    } else {
      const clear = VW.getCeilingClearance(pos.x, pos.y, pos.z, stats.wRank);
      const upTxt = clear >= 8 ? '空' : (clear <= stats.bodyHeight ? 'すぐ上に天井' : `上に天井(${clear})`);
      const underTxt = VW.isOnBuildingRoof(pos.x, pos.y, pos.z, stats.wRank) ? '建物の屋根' : '地面';
      adjLabels.push(`上:${upTxt}`, `下:${underTxt}`);
    }

    if (!AE.state.inWater) {
      const seaDirs = [];
      ['前', '右', '左', '後'].forEach(rel => {
        const wd = relativeDirToWorldDir(rel, rotY);
        for (let d = 2; d <= 14; d += 2) {
          const sx = pos.x + wd.dx * d, sz = pos.z + wd.dz * d;
          if (VW.isSeaXZ(sx, sz)) {
            if (VW.hasLineOfSight(pos.x, eyeY, pos.z, sx, VW.CONST.SEA_SURFACE_Y + 1, sz, stats.wRank, 1)) {
              seaDirs.push(rel);
            }
            break;
          }
          if (!VW.isLandXZ(sx, sz)) break;
        }
      });
      if (seaDirs.length) visible.push(`${seaDirs.join('・')}の先:海`);
    } else {
      // 海中から見える岸の方向（数値距離の特別ガイドなし・通常視界のみ）
      const landDirs = [];
      ['前', '右前', '右', '右後', '後', '左後', '左', '左前'].forEach(rel => {
        const wd = relativeDirToWorldDir(rel, rotY);
        for (let d = 1; d <= 14; d++) {
          const sx = pos.x + wd.dx * d, sz = pos.z + wd.dz * d;
          if (VW.isLandXZ(sx, sz)) {
            landDirs.push(d <= 1 ? `${rel}(目の前):島の岸` : `${rel}の先:島の岸`);
            break;
          }
        }
      });
      if (landDirs.length) visible.push(...landDirs.slice(0, 3));
    }

    return {
      visible: visible.slice(0, 8),
      adjacentText: adjLabels.join(' / '),
      drops: drops.slice(0, 6)
    };
  }

  // --- 移動・よじ登り・放物線落下 ---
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
      return { ok: false, reason: '強い水流に押し戻されて進めなかった' };
    }

    if (VW.isSeaXZ(nextX, nextZ)) {
      const seaY = VW.CONST.SEA_SURFACE_Y - (AE.state.diveDepth || 0);
      const diffSub = seaY - curY;
      const enteringSea = !AE.state.inWater;
      return {
        ok: true, enterWater: true, enterSpring: false, onBuilding: false,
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
          return { ok: false, reason: '目の前に木の板が立っていて進めなかった' };
        }

        let openY = null;
        for (let up = 0; up <= maxClimbUp; up++) {
          const yTest = curY + up;
          if (!VW.isSolid(cx, yTest, cz)) { openY = yTest; break; }
        }
        if (openY === null) {
          if (VW.isBuilding(cx, curY, cz)) return { ok: false, reason: '建物の壁にぶつかって進めなかった' };
          return { ok: false, reason: curPosture === 'crawl' ? 'しゃがみ姿勢では高くて登れなかった' : '段差が高くて登れなかった' };
        }

        if (openY > curY && VW.isBuilding(cx, openY - 1, cz)) return { ok: false, reason: '建物の壁にぶつかって登れなかった' };
        if (openY > curY && VW.isSignBlock && VW.isSignBlock(cx, openY - 1, cz)) return { ok: false, reason: '目の前に木の板があって登れなかった' };

        const cellFloorY = (openY === curY) ? VW.findFloorBelowCell(cx, curY, cz) : openY;
        footSamples.push(cellFloorY);
      }
    }

    if (!footSamples.length) return { ok: false, reason: '足場がなかった' };
    footSamples.sort((a, b) => a - b);
    const destY = footSamples[Math.floor((footSamples.length - 1) / 2)];
    const diffSub = destY - curY;

    if (diffSub > maxClimbUp) return { ok: false, reason: '段差が急すぎて登れなかった' };

    const clearance = VW.getCeilingClearance(nextX, destY, nextZ, stats.wRank);
    let nextPosture = (curPosture === 'swim' || curPosture === 'dive' || curPosture === 'sit') ? 'stand' : curPosture;
    if (nextPosture === 'stand' && clearance < stats.standH) {
      if (clearance >= stats.crawlH) nextPosture = 'crawl';
      else return { ok: false, reason: '隙間が狭すぎて入れなかった' };
    } else if (nextPosture === 'crawl' && clearance < stats.crawlH) {
      return { ok: false, reason: '隙間が狭すぎて入れなかった' };
    }

    const onBuilding = VW.isOnBuildingRoof(nextX, destY, nextZ, stats.wRank);
    let stepKind = 'flat';
    if (AE.state.inWater) stepKind = 'land_from_water';
    else if (diffSub > 0) stepKind = (diffSub <= stats.stairMax) ? 'stairs_up' : 'scramble_climb';
    else if (diffSub < 0) stepKind = ((-diffSub) <= stats.safeDropH) ? 'safe_drop' : 'high_drop';

    return { ok: true, enterWater: false, enterSpring: false, onBuilding, destY, nextPosture, diffSub, stepKind, splash: false };
  }

  function resolveArcFallLanding(startX, startZ, startY, dx, dz, firstEv, curPosture, stats) {
    const VW = window.VoxelWorld;
    const firstDrop = Math.max(3, startY - firstEv.destY);
    const maxHoriz = computeArcHorizontalDist(firstDrop, stats);
    const rotY = Math.atan2(dx, dz);

    let best = {
      x: startX + dx, z: startZ + dz, destY: firstEv.destY,
      enterWater: Boolean(firstEv.enterWater), enterSpring: false, onBuilding: Boolean(firstEv.onBuilding),
      nextPosture: firstEv.nextPosture, diffSub: firstEv.destY - startY,
      horizSteps: 1, waterfallGameOver: Boolean(firstEv.waterfallGameOver)
    };

    if (best.waterfallGameOver || maxHoriz <= 1) return finalizeArcResult(best, startY, stats, rotY);

    for (let step = 2; step <= maxHoriz; step++) {
      const tx = startX + dx * step, tz = startZ + dz * step;
      const tPrev = (step - 1) / maxHoriz, tCur = step / maxHoriz;
      const prevArcY = startY - firstDrop * (tPrev * tPrev);
      const curArcY = startY - firstDrop * (tCur * tCur);

      if (VW.isWaterfallXZ(tx, tz)) {
        if (isAdventureMax200()) {
          best = { x: tx, z: tz, destY: -25, enterWater: true, enterSpring: false, onBuilding: false, nextPosture: 'fall', diffSub: -25 - startY, horizSteps: step, waterfallGameOver: true };
        }
        break;
      }
      if (VW.isSeaXZ(tx, tz)) {
        const seaY = VW.CONST.SEA_SURFACE_Y;
        best = { x: tx, z: tz, destY: seaY, enterWater: true, enterSpring: false, onBuilding: false, nextPosture: 'swim', diffSub: seaY - startY, horizSteps: step, waterfallGameOver: false };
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
      } else if (nextPosture === 'crawl' && clear < stats.crawlH) break;

      best = {
        x: tx, z: tz, destY: landY, enterWater: false, enterSpring: false,
        onBuilding: VW.isOnBuildingRoof(tx, landY, tz, stats.wRank),
        nextPosture, diffSub: landY - startY, horizSteps: step, waterfallGameOver: false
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
            for (let ox = minOff; ox <= maxOff; ox++) addCell(px + ox, cy, cz, step * 100 + Math.abs(ox) * 10 + (stats.hRank - h), false);
          } else if (fdz === 0) {
            const cx = (fdx > 0 ? rect.maxX : rect.minX) + fdx * step;
            for (let oz = minOff; oz <= maxOff; oz++) addCell(cx, cy, pz + oz, step * 100 + Math.abs(oz) * 10 + (stats.hRank - h), false);
          } else {
            const cxBase = (fdx > 0 ? rect.maxX : rect.minX) + fdx * step;
            const czBase = (fdz > 0 ? rect.maxZ : rect.minZ) + fdz * step;
            addCell(cxBase, cy, czBase, step * 100 + (stats.hRank - h), false);
            for (let ox = minOff; ox <= maxOff; ox++) addCell(px + ox, cy, czBase, step * 100 + 20 + Math.abs(ox) * 5 + (stats.hRank - h), false);
            for (let oz = minOff; oz <= maxOff; oz++) addCell(cxBase, cy, pz + oz, step * 100 + 20 + Math.abs(oz) * 5 + (stats.hRank - h), false);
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
          for (let oz = minOff; oz <= maxOff; oz++) addCell(px + ox, cy, pz + oz, d * 1000 + Math.hypot(ox, oz) * 10, false);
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
            addCell(cx, cy, cz, (distOut === 0 ? 0 : 5000) + u * 500 + distOut * 100 + Math.hypot(cx - px, cz - pz) * 10, distOut === 0);
          }
        }
      }
    }

    list.sort((a, b) => a.priority - b.priority);
    return list;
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
      if (VW.isLandXZ(it.x, it.z)) it.y = VW.findFloorBelowCell(it.x, it.y + 1, it.z);
    });
  }

  // --- interact（調べる・使うの1本化：看板・交換所・保管庫・湧き水） ---
  function runInteractAction(pos, stats, targetRaw, reqN, lifeObj, dir, baseRotY) {
    const VW = window.VoxelWorld;
    const B = VW.CONST.BLOCK;

    // 1. 目の前に看板（木の板）があれば読んで消滅
    const signPos = findReachableSign(pos, stats);
    if (signPos) {
      if (typeof ROBOT !== 'undefined' && ROBOT) {
        ROBOT.rotY = VW.getAngleBetween(pos.x, pos.z, stats.wRank, signPos.x, signPos.z, 1);
      }
      VW.set(signPos.x, signPos.y, signPos.z, B.AIR);
      AE.state.signRead = true;
      saveState();
      return {
        ok: true, energyCost: 0, fulfillmentGain: 3, motionHint: 'look',
        actionLabel: '🪧 木の板の文字を読んだ（板は消えた）',
        physicalResult: '木の板の文字を読んだら板が消えた。書かれていた内容：「①おにぎりと水は交換所で土と交換できる ②持ち物は保管庫に預けられる ③毎朝、持ち物と保管庫を確認しよう」'
      };
    }

    // 2. 交換所正面（東側面）
    const ex = VW.EXCHANGE_SPOT;
    if (!AE.state.inWater && VW.isAtFacilityFront(pos.x, pos.y, pos.z, stats.wRank, ex)) {
      if (!AE.state.confirmedFacilities) AE.state.confirmedFacilities = {};
      AE.state.confirmedFacilities.exchange = true;
      if (typeof ROBOT !== 'undefined' && ROBOT) {
        ROBOT.rotY = VW.getAngleBetween(pos.x, pos.z, stats.wRank, ex.x, ex.z, ex.wRank);
      }

      const tgt = String(targetRaw || '').toLowerCase();
      const wantSpring = tgt.includes('湧き水') || tgt.includes('spring') || tgt.includes('宝石') || tgt.includes('gem');
      const wantWater  = tgt.includes('水') || tgt.includes('water');
      const wantFood   = tgt.includes('おにぎり') || tgt.includes('onigiri') || tgt.includes('食');

      const heldGems = countBagItem('gem');
      const heldSoils = countBagItem('soil');
      const curDep = AE.state.exchangeSoilDeposited || 0;
      const needTotal = ex.needSoil || 5;

      if ((wantSpring && heldGems > 0) || (!wantWater && !wantFood && heldGems > 0 && (heldSoils + curDep < needTotal))) {
        removeBagItem('gem', 1);
        const added = addBagItem('spring_item', 1);
        if (added <= 0) VW.addItem('spring_item', pos.x, pos.y, pos.z, 1);
        saveState();
        return {
          ok: true, energyCost: 1, fulfillmentGain: 12, motionHint: 'joy',
          actionLabel: '⛲ 交換所で宝石を湧き水のもとと交換した',
          physicalResult: `交換所で宝石1個を「湧き水のもと」1個と交換した${added > 0 ? '' : '（持ちきれず足元へ落ちた）'}`
        };
      }

      if (heldSoils > 0 || curDep >= needTotal) {
        const removed = removeBagItem('soil', heldSoils);
        const totalNow = curDep + removed;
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
          AE.state.exchangeSoilDeposited = totalNow % needTotal;
          const added = addBagItem(chosenId, itemCount);
          const dropped = itemCount - added;
          if (dropped > 0) VW.addItem(chosenId, pos.x, pos.y, pos.z, dropped);
          saveState();
          const meta = ITEM_TAGS[chosenId];
          return {
            ok: true, energyCost: 1, fulfillmentGain: 8, motionHint: 'joy',
            actionLabel: `🏪 交換所で${meta.name}×${itemCount}を手に入れた`,
            physicalResult: `交換所で土を使って${meta.name}を${itemCount}個手に入れた${dropped > 0 ? `（${dropped}個は足元へ落ちた）` : ''}`
          };
        }
        AE.state.exchangeSoilDeposited = totalNow;
        saveState();
        return {
          ok: true, energyCost: 1, fulfillmentGain: 3, motionHint: 'carry',
          actionLabel: `🟫 交換所へ土${removed}個を預けた（計${totalNow}個）`,
          physicalResult: `交換所の窓口へ土を${removed}個預けた（いま預けている土は${totalNow}個）`
        };
      }

      saveState();
      return {
        ok: true, energyCost: 0, motionHint: 'look',
        actionLabel: '🏪 交換所の窓口を覗いた',
        physicalResult: `ここは交換所の窓口だった。張り紙には「土×${needTotal}で水ボトルかおにぎり1個、宝石×1で湧き水のもと1個と交換」と書かれている（預け土:${curDep}個）`
      };
    }

    // 3. 保管庫正面（東側面）
    const stSpot = VW.STORAGE_SPOT;
    if (!AE.state.inWater && VW.isAtFacilityFront(pos.x, pos.y, pos.z, stats.wRank, stSpot)) {
      if (!AE.state.confirmedFacilities) AE.state.confirmedFacilities = {};
      AE.state.confirmedFacilities.storage = true;
      if (typeof ROBOT !== 'undefined' && ROBOT) {
        ROBOT.rotY = VW.getAngleBetween(pos.x, pos.z, stats.wRank, stSpot.x, stSpot.z, stSpot.wRank);
      }
      AE.state.storage = normalizeStorageObj(AE.state.storage);

      const tgtStr = String(targetRaw || '').trim();
      const wantTake = tgtStr.includes('取') || tgtStr.includes('出') || tgtStr.toLowerCase().includes('take');
      const specificId = resolveItemAlias(tgtStr);

      const bagCounts = getBagCountsMap();
      const bagTotal = Object.keys(bagCounts).reduce((a, k) => a + bagCounts[k], 0);
      const stTotal = getStorageTotalCount();

      if (wantTake || (bagTotal === 0 && stTotal > 0)) {
        let itemKey = specificId;
        if (!itemKey) itemKey = Object.keys(AE.state.storage).find(k => (AE.state.storage[k] || 0) > 0) || '';
        const avail = itemKey ? (AE.state.storage[itemKey] || 0) : 0;
        if (!itemKey || avail <= 0) {
          saveState();
          return { ok: false, motionHint: 'look', actionLabel: '📦 保管庫は空だった', physicalResult: `保管庫の中を見たが、取り出せるものがなかった（中身:${getStorageSummaryJa()}）` };
        }
        const addable = getMaxAddableQty(itemKey);
        if (addable <= 0) {
          return { ok: false, motionHint: 'idle', actionLabel: '📦 持ち物がいっぱいで取り出せなかった', physicalResult: '持ち物がいっぱいで保管庫から取り出せなかった' };
        }
        const takeCnt = Math.max(1, Math.min(avail, addable, reqN > 0 ? reqN : avail));
        AE.state.storage[itemKey] -= takeCnt;
        if (AE.state.storage[itemKey] <= 0) delete AE.state.storage[itemKey];
        addBagItem(itemKey, takeCnt);
        saveState();
        const meta = ITEM_TAGS[itemKey] || { name: itemKey };
        return {
          ok: true, energyCost: 1, fulfillmentGain: 2, motionHint: 'pickup',
          actionLabel: `📦 保管庫から${meta.name}×${takeCnt}を取り出した`,
          physicalResult: `保管庫から${meta.name}を${takeCnt}個取り出した（残り中身:${getStorageSummaryJa()}）`
        };
      }

      if (specificId && countBagItem(specificId) > 0 && hasTag(specificId, '保管できる')) {
        const have = countBagItem(specificId);
        const putCnt = Math.max(1, Math.min(have, reqN > 0 ? reqN : have));
        const removed = removeBagItem(specificId, putCnt);
        AE.state.storage[specificId] = (AE.state.storage[specificId] || 0) + removed;
        saveState();
        const meta = ITEM_TAGS[specificId] || { name: specificId };
        return {
          ok: true, energyCost: 1, fulfillmentGain: 3, motionHint: 'carry',
          actionLabel: `📦 保管庫へ${meta.name}×${removed}を預けた`,
          physicalResult: `保管庫へ${meta.name}を${removed}個預けた（中身:${getStorageSummaryJa()}）`
        };
      }

      const storableIds = Object.keys(bagCounts).filter(id => hasTag(id, '保管できる') && bagCounts[id] > 0);
      if (storableIds.length > 0 && (tgtStr.includes('預') || tgtStr.toLowerCase().includes('store') || countBagItem('soil') > 0)) {
        const putId = countBagItem('soil') > 0 ? 'soil' : storableIds[0];
        const have = countBagItem(putId);
        const putCnt = Math.max(1, Math.min(have, reqN > 0 ? reqN : have));
        const removed = removeBagItem(putId, putCnt);
        AE.state.storage[putId] = (AE.state.storage[putId] || 0) + removed;
        saveState();
        const meta = ITEM_TAGS[putId] || { name: putId };
        return {
          ok: true, energyCost: 1, fulfillmentGain: 3, motionHint: 'carry',
          actionLabel: `📦 保管庫へ${meta.name}×${removed}を預けた`,
          physicalResult: `保管庫へ${meta.name}を${removed}個預けた（中身:${getStorageSummaryJa()}）`
        };
      }

      saveState();
      return {
        ok: true, energyCost: 0, motionHint: 'look',
        actionLabel: '📦 保管庫の中を覗いた',
        physicalResult: `ここは荷物を預けられる保管庫の入口だった（いまの中身:${getStorageSummaryJa()}）`
      };
    }

    // 4. 建物の側面や裏に触れた場合（ヒントは言わない）
    const nearExAny = !AE.state.inWater && (VW.getEdgeDist(pos.x, pos.z, stats.wRank, ex.x, ex.z, ex.wRank) <= 1);
    const nearStAny = !AE.state.inWater && (VW.getEdgeDist(pos.x, pos.z, stats.wRank, stSpot.x, stSpot.z, stSpot.wRank) <= 1);
    if (nearExAny || nearStAny) {
      return {
        ok: false, motionHint: 'look',
        actionLabel: '🧱 建物の壁に触れたが何も起きなかった',
        physicalResult: '建物の壁を調べてみたが、こちら側には入口がなく何も起きなかった'
      };
    }

    // 5. 近くに湧き水があれば飲む
    const nearSpring = !AE.state.inWater ? findReachablePlacedSpring(pos, stats) : null;
    if (nearSpring) {
      return executeAction({ action: 'drink', dir: '前', n: 1, target: '湧き水', lifeObj });
    }

    // 6. 水中・壁・空き地の物理事実のみを返す
    if (AE.state.inWater) {
      return {
        ok: false, motionHint: 'swim',
        actionLabel: '🔍 水中で探ったが何も触れなかった',
        physicalResult: '水の中を探ってみたが、手の届くものに何も触れなかった'
      };
    }

    const useDir = (dir && (dir.dx !== 0 || dir.dz !== 0)) ? dir : relativeDirToWorldDir('前', baseRotY);
    const edge = VW.getFrontEdgeOffset(useDir.dx, useDir.dz, stats.wRank);
    const fx = pos.x + edge.ox, fz = pos.z + edge.oz;
    const frontBlocked = VW.isLandXZ(fx, fz) && VW.isSolid(fx, pos.y, fz);

    if (frontBlocked) {
      return {
        ok: false, motionHint: 'look',
        actionLabel: '🔍 目の前の土や壁に触れたが何も起きなかった',
        physicalResult: '目の前の土や壁に触れてみたが、特に何も起きなかった'
      };
    }

    return {
      ok: false, motionHint: 'look',
      actionLabel: '🔍 目の前は開けていて何も触れなかった',
      physicalResult: '目の前は開けていて、手の届くものに何も触れなかった'
    };
  }

  // --- 睡眠1ターン自動経過（API通信スキップ用） ---
  function stepSleepTurn(lifeObj) {
    const stats = getBodyStats();
    if (AE.state.inWater || (AE.state.sleepTurnsLeft || 0) <= 0) {
      AE.state.sleepTurnsLeft = 0;
      saveState();
      return null;
    }
    AE.state.sleepTurnsLeft = Math.max(0, AE.state.sleepTurnsLeft - 1);
    AE.state.isResting = false;
    saveState();
    const wakeNote = AE.state.sleepTurnsLeft === 0 ? '（目が覚めた）' : `（あと${AE.state.sleepTurnsLeft}ターン）`;
    return {
      ok: true,
      isSleepingTurn: true,
      skippedApi: true,
      energyGain: stats.sleepEnergyGain,
      healthGain: stats.sleepHealthGain,
      fulfillmentGain: 0,
      motionHint: 'sleep',
      actionLabel: `💤 ぐっすり眠っている${wakeNote}`,
      physicalResult: `ぐっすり眠って休んだ${wakeNote}`
    };
  }

  // --- 基本アクション実行ハブ ---
  function executeAction(cmd = {}) {
    const VW = window.VoxelWorld;
    const B = VW.CONST.BLOCK;
    const actionRaw = String(cmd.action || 'move').toLowerCase();
    const action = (actionRaw === 'swim') ? 'move'
      : (['read', 'exchange', 'store', 'take', 'use', 'check'].includes(actionRaw) ? 'interact' : actionRaw);

    const baseRotY = (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI;
    const relDirStr = (typeof cmd.dir === 'string') ? cmd.dir : (cmd.dir?.rel || '前');
    const dir = relativeDirToWorldDir(relDirStr, baseRotY);
    const target = String(cmd.target || '').trim();
    const reqN = Math.max(1, Math.floor(Number(cmd.n ?? cmd.steps ?? cmd.count ?? 1) || 1));
    const lifeObj = cmd.lifeObj || (typeof life !== 'undefined' ? life : null);
    const stats = getBodyStats();
    const pos = getRobotPos();

    AE.state.inSpring = false;
    if (action !== 'sleep') AE.state.sleepTurnsLeft = 0;
    if (action !== 'rest') AE.state.isResting = false;
    syncRobotSleepRestFlags();

    const directionalActions = ['move', 'interact', 'dig', 'place', 'throw', 'push', 'posture'];
    if (directionalActions.includes(action) && (dir.dx !== 0 || dir.dz !== 0) && typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = dir.rot;
    }

    const fumble = checkConditionFumble(action, target, lifeObj);
    if (fumble) {
      return { ok: false, energyCost: 2, motionHint: 'struggle', actionLabel: `💫 ${fumble}`, physicalResult: fumble };
    }

    // 0. interact（調べる・使う1本化）
    if (action === 'interact') {
      return runInteractAction(pos, stats, target, reqN, lifeObj, dir, baseRotY);
    }

    // 1. move（陸移動＋水中自動泳ぎ・潜る/浮上・上陸をすべて統合）
    if (action === 'move') {
      if (AE.state.inWater && dir.dy !== 0) {
        if (dir.dy > 0) {
          AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          applyPosToRobot(pos.x, VW.CONST.SEA_SURFACE_Y, pos.z, 'swim');
          saveState();
          return { ok: true, energyCost: 3, motionHint: 'swim', actionLabel: '🏊 水面へ浮上した', physicalResult: '水面へ浮上した' };
        }
        AE.state.diveTurns = (AE.state.diveTurns || 0) + 1;
        if (AE.state.diveTurns > CONST.MAX_DIVE_TURNS) {
          AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          applyPosToRobot(pos.x, VW.CONST.SEA_SURFACE_Y, pos.z, 'swim');
          saveState();
          return { ok: true, energyCost: 5, motionHint: 'swim', actionLabel: '😮‍💨 息が苦しくなって水面へ浮上した', physicalResult: '息が苦しくなって自動で水面へ浮上した' };
        }
        AE.state.diveDepth = Math.min(2, (AE.state.diveDepth || 0) + 1);
        applyPosToRobot(pos.x, VW.CONST.SEA_SURFACE_Y - AE.state.diveDepth, pos.z, 'dive');
        saveState();
        return { ok: true, energyCost: 6, thirstCost: 1, hungerCost: 2, motionHint: 'dive', actionLabel: '🤿 海の中へ潜った', physicalResult: '海の中へ潜った' };
      }

      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      if (dx === 0 && dz === 0) {
        return { ok: false, motionHint: 'idle', actionLabel: '👣 その場で足踏みした', physicalResult: '移動する向きが決まらずその場に留まった' };
      }

      const maxStepAllowed = AE.state.inWater ? Math.min(3, stats.moveStep) : stats.moveStep;
      const reqSteps = Math.max(1, Math.min(maxStepAllowed, reqN));

      let curX = pos.x, curY = pos.y, curZ = pos.z;
      let curPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
      let moved = 0, fallDamageTotal = 0, diveFulfillGain = 0, stopReason = '', lastKind = 'walk';
      let didSplashDive = false, didEnterSea = false, didLandFromWater = false, landedRoof = false;
      const stepPath = [];

      for (let s = 0; s < reqSteps; s++) {
        let stepDx = dx, stepDz = dz;
        let nx = curX + stepDx, nz = curZ + stepDz;
        let ev = evaluateStepTarget(nx, nz, curY, curPosture, stats, 0);

        if (!ev.ok && dx !== 0 && dz !== 0) {
          const evX = evaluateStepTarget(curX + dx, curZ, curY, curPosture, stats, 0);
          const evZ = evaluateStepTarget(curX, curZ + dz, curY, curPosture, stats, 0);
          if (evX.ok && evZ.ok) {
            if (Math.abs(evX.diffSub || 0) <= Math.abs(evZ.diffSub || 0)) { stepDx = dx; stepDz = 0; nx = curX + dx; nz = curZ; ev = evX; }
            else { stepDx = 0; stepDz = dz; nx = curX; nz = curZ + dz; ev = evZ; }
          } else if (evX.ok) { stepDx = dx; stepDz = 0; nx = curX + dx; nz = curZ; ev = evX; }
          else if (evZ.ok) { stepDx = 0; stepDz = dz; nx = curX; nz = curZ + dz; ev = evZ; }
        }

        if (!ev.ok) { stopReason = ev.reason; break; }

        let arcUsed = false, horizSteps = 1;
        if (!AE.state.inWater && !ev.waterfallGameOver && (ev.diffSub <= -3)) {
          const arcRes = resolveArcFallLanding(curX, curZ, curY, stepDx, stepDz, ev, curPosture, stats);
          nx = arcRes.x; nz = arcRes.z;
          horizSteps = arcRes.horizSteps || 1;
          arcUsed = horizSteps >= 2;
          ev = {
            ok: true, waterfallGameOver: Boolean(arcRes.waterfallGameOver),
            enterWater: Boolean(arcRes.enterWater), enterSpring: false,
            onBuilding: Boolean(arcRes.onBuilding), destY: arcRes.destY,
            nextPosture: arcRes.nextPosture, diffSub: arcRes.diffSub,
            stepKind: arcRes.stepKind, splash: Boolean(arcRes.splash)
          };
        }

        const stepRotY = Math.atan2(nx - curX, nz - curZ);

        if (ev.waterfallGameOver) {
          stepPath.push({ x: nx, y: ev.destY, z: nz, absX: nx, absZ: nz, subY: ev.destY, posture: 'fall', inWater: true, inSpring: false, rotY: stepRotY, stepKind: 'waterfall_fall', diffSub: ev.diffSub, horizSteps, splash: false });
          AE.state.onBuilding = false;
          applyPosToRobot(nx, ev.destY, nz, 'fall');
          saveState();
          return {
            ok: true, moved: true, stepPath, gameOver: true, gameOverReason: 'waterfall_adventure_200', motionHint: 'fall', energyCost: 5,
            actionLabel: '🌊 勢いよく外洋を越え、大滝から落下した！',
            physicalResult: '海を越えて大きな滝から落ちてしまった'
          };
        }

        if (ev.enterWater) {
          AE.state.inWater = true; AE.state.onBuilding = false; AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          if (ev.stepKind === 'enter_water') didEnterSea = true;
        } else {
          if (AE.state.inWater) { AE.state.inWater = false; AE.state.diveDepth = 0; AE.state.diveTurns = 0; didLandFromWater = true; }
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
        saveState();

        const dmgText = fallDamageTotal > 0 ? '（衝撃で少し痛かった）' : '';
        const stopText = stopReason ? `。途中で${stopReason}` : '';
        let labelText = `👣 ${dir.rel}へ進んだ${dmgText}`;
        let resultText = `${dir.rel}へ${moved}歩ぶん進んだ${dmgText}${stopText}`;

        if (didEnterSea && didSplashDive) {
          labelText = `💦 ${dir.rel}の海へ飛び込んだ${dmgText}`;
          resultText = `${dir.rel}の海へ飛び込んで水しぶきが上がった${dmgText}`;
        } else if (didEnterSea) {
          labelText = `🌊 ${dir.rel}の海へ入った`;
          resultText = `${dir.rel}の海へ入って浮かんだ`;
        } else if (didLandFromWater) {
          labelText = `🏖️ 海から${dir.rel}の岸へ上がった`;
          resultText = `海から${dir.rel}の岸へ上がった`;
        } else if (AE.state.inWater) {
          labelText = `🏊 ${dir.rel}へ泳いだ`;
          resultText = `海を${dir.rel}へ泳いだ${stopText}`;
        } else if (landedRoof) {
          labelText = `🏠 建物の屋根へ着地した${dmgText}`;
          resultText = `建物の屋根の上へ着地した${dmgText}`;
        }

        const moveEnergyCost = AE.state.inWater ? 5 : Math.max(1, Math.min(6, Math.ceil(moved / 4)));
        const moveExtraDrinkFood = AE.state.inWater ? 2 : (moved >= 15 ? 2 : (moved >= 6 ? 1 : 0));

        return {
          ok: true, moved: true, stepPath, fallDamage: fallDamageTotal, fulfillmentGain: diveFulfillGain,
          energyCost: moveEnergyCost, thirstCost: moveExtraDrinkFood, hungerCost: moveExtraDrinkFood,
          motionHint: AE.state.inWater ? 'swim' : lastKind,
          actionLabel: labelText,
          physicalResult: resultText
        };
      }
      return {
        ok: false, moved: false, motionHint: 'blocked',
        actionLabel: `🚫 ${dir.rel}へ進めなかった`,
        physicalResult: `${dir.rel}へ進もうとしたが、${stopReason || '塞がっていて進めなかった'}`
      };
    }

    // 2. posture（立ち・しゃがみ・座り・ジャンプ）
    if (action === 'posture') {
      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🏊 水中では姿勢を変えられなかった', physicalResult: '水の中では姿勢を変えられなかった' };
      }
      const tLow = target.toLowerCase();
      if (tLow.includes('しゃが') || tLow === 'crouch' || tLow === 'crawl') {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'crawl';
        return { ok: true, energyCost: 1, motionHint: 'crawl', actionLabel: '🧎 しゃがんだ', physicalResult: 'しゃがみ姿勢になった' };
      }
      if (tLow.includes('立') || tLow === 'stand') {
        const clear = VW.getCeilingClearance(pos.x, pos.y, pos.z, stats.wRank);
        if (clear < stats.standH) return { ok: false, motionHint: 'crawl', actionLabel: '🚫 天井がつかえて立てなかった', physicalResult: '頭上の天井が低くて立ち上がれなかった' };
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'stand';
        return { ok: true, energyCost: 1, motionHint: 'stand', actionLabel: '🧍 立ち上がった', physicalResult: '立ち上がった' };
      }
      if (tLow.includes('座') || tLow === 'sit') {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'sit';
        return { ok: true, energyCost: 0, motionHint: 'sit', actionLabel: '🪑 その場に座った', physicalResult: 'その場に座った' };
      }
      if (tLow.includes('ジャンプ') || tLow === 'jump') {
        const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
        const clear = VW.getCeilingClearance(pos.x, pos.y, pos.z, stats.wRank);
        if (clear <= stats.bodyHeight) return { ok: false, motionHint: 'idle', actionLabel: '🚫 頭上がつかえて跳べなかった', physicalResult: '頭上に余裕がなくジャンプできなかった' };
        if (dx !== 0 || dz !== 0) {
          const ev = evaluateStepTarget(pos.x + dx, pos.z + dz, pos.y, 'stand', stats, 1);
          if (ev.ok && !ev.waterfallGameOver) {
            AE.state.inWater = Boolean(ev.enterWater);
            AE.state.onBuilding = Boolean(ev.onBuilding);
            const jRot = Math.atan2(dx, dz);
            const jDiff = ev.destY - pos.y;
            const jSplash = ev.enterWater && (jDiff < 0);
            const jDmg = jSplash ? computeWaterFallDamage(-jDiff, stats) : 0;
            applyPosToRobot(pos.x + dx, ev.destY, pos.z + dz, ev.nextPosture);
            saveState();
            return {
              ok: true, moved: true, fallDamage: jDmg, fulfillmentGain: jSplash ? 1 : 0,
              stepPath: [{ x: pos.x + dx, y: ev.destY, z: pos.z + dz, absX: pos.x + dx, absZ: pos.z + dz, subY: ev.destY, posture: ev.nextPosture, inWater: Boolean(ev.enterWater), inSpring: false, rotY: jRot, stepKind: ev.enterWater ? 'enter_water' : 'jump_step', diffSub: jDiff, horizSteps: 1, splash: jSplash }],
              energyCost: 5, thirstCost: 1, motionHint: 'jump',
              actionLabel: jSplash ? `💦 ${dir.rel}の海へ跳び込んだ` : `🦘 ${dir.rel}へジャンプした`,
              physicalResult: jSplash ? `${dir.rel}の海へジャンプして飛び込んだ` : `${dir.rel}へジャンプした`
            };
          }
        }
        return { ok: true, energyCost: 4, motionHint: 'jump', actionLabel: '🦘 その場でジャンプした', physicalResult: 'その場でぴょんとジャンプした' };
      }
      return { ok: true, energyCost: 0, motionHint: 'look', actionLabel: `👀 ${dir.rel}を見渡した`, physicalResult: `${dir.rel}のあたりを見渡した` };
    }

    // 3. dig（素手掘り）
    if (action === 'dig') {
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      const maxDig = Math.max(1, Math.min(stats.digQuota, reqN));

      let primaryMode = 'front';
      if (dir.dy < 0 || target.includes('下') || target === 'under') primaryMode = 'under';
      else if (dir.dy > 0 || target.includes('上') || target === 'up') primaryMode = 'up';
      const modeOrder = (primaryMode === 'front') ? ['front', 'down'] : [primaryMode];

      let hitProtected = false, hitBuilding = false, hitSpring = false, hitSign = false;
      let dugCount = 0, overheadDugCount = 0;
      let baggedCount = 0, scatteredCount = 0;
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
            if (addBagItem('gem', 1) > 0) gemsBagged++;
            else {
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
        const modeJa = primaryMode === 'under' ? '足元' : (primaryMode === 'up' ? '頭上' : dir.rel);
        const reason = hitSign ? '硬い木の板があって掘れなかった'
          : (hitBuilding ? '硬い建物の壁で掘れなかった'
            : (hitSpring ? '湧き水は掘れなかった'
              : (hitProtected ? '硬すぎて素手では掘れなかった' : `${modeJa}には手の届く土がなかった`)));
        return { ok: false, motionHint: 'dig', actionLabel: `✋ ${modeJa}は掘れなかった`, physicalResult: reason };
      }

      const collapsedSprings = VW.checkAndCollapseSprings();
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
        if (spot) { VW.set(spot.x, spot.y, spot.z, B.LOOSE_SOIL); scatteredCount++; }
        else if (addBagItem('soil', 1) > 0) baggedCount++;
        else {
          const fy = VW.findFloorBelowCell(t.x, Math.max(t.y, curY) + 1, t.z);
          if (VW.inBounds(t.x, fy, t.z) && !VW.isSolid(t.x, fy, t.z)) VW.set(t.x, fy, t.z, B.LOOSE_SOIL);
        }
      });

      settleFloatingWorldItems();
      const overheadDmg = computeOverheadDigDamage(overheadDugCount, stats);
      const totalDigDamage = underFallDmg + overheadDmg;
      saveState();

      const modeLabel = usedMode === 'under' ? '足元' : (usedMode === 'up' ? '頭上' : dir.rel);
      const notes = [];
      if (gemsBagged > 0) notes.push(`宝石を${gemsBagged}個掘り出した`);
      if (gemsDropped > 0) notes.push(`宝石を${gemsDropped}個掘り出したが持ちきれず落ちた`);
      if (scatteredCount > 0) notes.push(`土が周囲へ${scatteredCount}個転がった`);
      if (baggedCount > 0) notes.push(`土を${baggedCount}個手に入れた`);
      if (collapsedSprings > 0) notes.push('足場が崩れて湧き水が消えてしまった');
      if (digDropSub > 0) notes.push(underFallDmg > 0 ? '足場が抜けて落ちて少し痛かった' : '足場が抜けて下へ降りた');
      if (overheadDmg > 0) notes.push('上から土をかぶって痛かった');

      const gemFulfill = (gemsBagged + gemsDropped) * 10;
      return {
        ok: true, moved: digDropSub > 0, stepPath, fallDamage: totalDigDamage, fulfillmentGain: gemFulfill,
        energyCost: dugCount >= 10 ? 7 : (dugCount >= 4 ? 5 : 4),
        thirstCost: dugCount >= 10 ? 3 : 2,
        hungerCost: dugCount >= 10 ? 3 : 2,
        motionHint: totalDigDamage > 0 ? 'struggle' : ((gemsBagged + gemsDropped) > 0 ? 'joy' : 'dig'),
        actionLabel: `${(gemsBagged + gemsDropped) > 0 ? '💎' : '✋'} ${modeLabel}を掘った`,
        physicalResult: `${modeLabel}を素手で掘った。${notes.join('、') || '少し削れた'}`
      };
    }

    // 4. place（置く・積む）
    if (action === 'place') {
      let itemId = resolveItemAlias(target);
      if (itemId && (countBagItem(itemId) <= 0 || !hasTag(itemId, '置ける'))) itemId = '';
      if (!itemId) itemId = findFirstBagItemByTag('積める');
      if (!itemId) itemId = findFirstBagItemByTag('置ける');
      if (!itemId) {
        return { ok: false, motionHint: 'idle', actionLabel: '🟫 置けるものを持っていない', physicalResult: '置けるものを何も持っていなかった' };
      }

      const meta = ITEM_TAGS[itemId] || { name: itemId };
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      const useDir = (dx === 0 && dz === 0) ? relativeDirToWorldDir('前', baseRotY) : dir;
      const edge = VW.getFrontEdgeOffset(useDir.dx, useDir.dz, stats.wRank);
      const tx = pos.x + edge.ox, tz = pos.z + edge.oz;

      if (!VW.isLandXZ(tx, tz)) {
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${useDir.rel}は海の上で置けなかった`, physicalResult: `${useDir.rel}は海の上なので置けなかった` };
      }
      const floorY = VW.findFloorBelowCell(tx, pos.y + stats.digReach + 1, tz);
      if (!VW.inBounds(tx, floorY, tz) || VW.isSolid(tx, floorY, tz)) {
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${useDir.rel}は塞がっていて置けなかった`, physicalResult: `${useDir.rel}は塞がっていて置けなかった` };
      }

      if (itemId === 'spring_item') {
        const belowBlk = VW.get(tx, floorY - 1, tz);
        if (belowBlk === B.AIR || belowBlk === B.SPRING) {
          return { ok: false, motionHint: 'idle', actionLabel: '⛲ 足場がなく湧き水を置けなかった', physicalResult: '足場が不安定で湧き水のもとを置けなかった' };
        }
        removeBagItem('spring_item', 1);
        VW.set(tx, floorY, tz, B.SPRING);
        saveState();
        return {
          ok: true, energyCost: 2, fulfillmentGain: 12, motionHint: 'joy',
          actionLabel: `⛲ ${useDir.rel}に湧き水を設置した`,
          physicalResult: `${useDir.rel}に湧き水のもとを置いたら、きれいな水が湧き出した`
        };
      }

      if (itemId === 'soil') {
        if (VW.isSpringBlock(tx, floorY - 1, tz)) {
          return { ok: false, motionHint: 'idle', actionLabel: '🟫 湧き水の上には積めなかった', physicalResult: '湧き水の上には土を積めなかった' };
        }
        const curStack = countLooseSoilStackAt(tx, floorY, tz);
        if (curStack >= stats.maxStackHeight) {
          return { ok: false, motionHint: 'idle', actionLabel: '🟫 これ以上高く積めなかった', physicalResult: '手が届かず、これ以上高く土を積めなかった' };
        }
        removeBagItem('soil', 1);
        VW.set(tx, floorY, tz, B.LOOSE_SOIL);
        saveState();
        return {
          ok: true, energyCost: 2, motionHint: 'place',
          actionLabel: `🟫 ${useDir.rel}へ土を積んだ`,
          physicalResult: `${useDir.rel}へ土を1つ積んだ`
        };
      }

      removeBagItem(itemId, 1);
      VW.addItem(itemId, tx, floorY, tz, 1);
      saveState();
      return {
        ok: true, energyCost: 2, motionHint: 'place',
        actionLabel: `🟫 ${useDir.rel}へ${meta.name}を置いた`,
        physicalResult: `${useDir.rel}へ${meta.name}を置いた`
      };
    }

    // 5. pickup（拾う）
    if (action === 'pickup') {
      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🤲 水中では拾えなかった', physicalResult: '泳ぎながらでは何も拾えなかった' };
      }
      for (let i = VW.items.length - 1; i >= 0; i--) {
        const it = VW.items[i];
        if (!it || it.count <= 0 || !hasTag(it.id, '持てる')) continue;
        if (VW.getEdgeDist(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1 && Math.abs(it.y - pos.y) <= stats.hRank + 1) {
          if (!canAddBagItem(it.id, 1)) {
            return { ok: false, motionHint: 'idle', actionLabel: '🤲 持ち物がいっぱいで拾えなかった', physicalResult: '持ち物がいっぱいで拾えなかった' };
          }
          if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = VW.getAngleBetween(pos.x, pos.z, stats.wRank, it.x, it.z, 1);
          const itemId = it.id;
          VW.removeItemAt(i, 1);
          addBagItem(itemId, 1);
          saveState();
          const meta = ITEM_TAGS[itemId] || { name: itemId };
          return {
            ok: true, energyCost: 1, motionHint: 'pickup',
            actionLabel: `🤲 ${meta.name}を拾った`,
            physicalResult: `近くの${meta.name}を拾った`
          };
        }
      }
      if (canAddBagItem('soil', 1)) {
        const { minOff, maxOff } = VW.getFootprintBounds(stats.wRank);
        for (let ox = minOff - 1; ox <= maxOff + 1; ox++) {
          for (let oz = minOff - 1; oz <= maxOff + 1; oz++) {
            const tx = pos.x + ox, tz = pos.z + oz;
            if (!VW.isLandXZ(tx, tz)) continue;
            for (let y = pos.y + Math.max(2, stats.digReach); y >= pos.y - 1; y--) {
              if (VW.isLooseSoil(tx, y, tz) && !VW.isSolid(tx, y + 1, tz)) {
                if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = VW.getAngleBetween(pos.x, pos.z, stats.wRank, tx, tz, 1);
                VW.set(tx, y, tz, B.AIR);
                addBagItem('soil', 1);
                VW.checkAndCollapseSprings();
                settleFloatingWorldItems();
                saveState();
                return {
                  ok: true, energyCost: 1, motionHint: 'pickup',
                  actionLabel: '🤲 崩れた土を拾った',
                  physicalResult: '足元付近の崩れた土を1個拾った'
                };
              }
            }
          }
        }
      }
      return { ok: false, motionHint: 'idle', actionLabel: '🤲 近くに拾えるものがなかった', physicalResult: '手の届く範囲に拾えるものがなかった' };
    }

    // 6. throw / push
    if (action === 'throw' || action === 'push') {
      const useDir = (dir.dx === 0 && dir.dz === 0) ? relativeDirToWorldDir('前', baseRotY) : dir;
      if (action === 'throw') {
        let itemId = resolveItemAlias(target);
        if (itemId && (countBagItem(itemId) <= 0 || !hasTag(itemId, '投げられる'))) itemId = '';
        if (!itemId) itemId = findFirstBagItemByTag('投げられる');
        if (!itemId) return { ok: false, motionHint: 'idle', actionLabel: '🎯 投げられるものを持っていない', physicalResult: '投げられるものを持っていなかった' };
        removeBagItem(itemId, 1);
        const meta = ITEM_TAGS[itemId] || { name: itemId };
        let lx = pos.x, lz = pos.z;
        for (let step = 1; step <= stats.throwMaxDist; step++) {
          const tx = pos.x + useDir.dx * step, tz = pos.z + useDir.dz * step;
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
        return { ok: true, energyCost: 4, thirstCost: 1, motionHint: 'throw', actionLabel: `🎯 ${useDir.rel}へ${meta.name}を投げた`, physicalResult: `${meta.name}を${useDir.rel}へ投げた` };
      }

      const edge = VW.getFrontEdgeOffset(useDir.dx, useDir.dz, stats.wRank);
      const px = pos.x + edge.ox, pz = pos.z + edge.oz;
      let targetY = null;
      for (let y = pos.y + Math.max(1, stats.digReach); y >= pos.y; y--) {
        if (VW.isLooseSoil(px, y, pz)) { targetY = y; break; }
      }
      if (targetY !== null) {
        const nx = px + useDir.dx, nz = pz + useDir.dz;
        VW.set(px, targetY, pz, B.AIR);
        VW.checkAndCollapseSprings();
        if (VW.isLandXZ(nx, nz) && !VW.isSolid(nx, targetY, nz)) {
          const fy = VW.findFloorBelowCell(nx, targetY + 1, nz);
          if (VW.inBounds(nx, fy, nz) && !VW.isSolid(nx, fy, nz) && !VW.isSpringBlock(nx, fy - 1, nz)) {
            VW.set(nx, fy, nz, B.LOOSE_SOIL);
            settleFloatingWorldItems();
            saveState();
            return { ok: true, energyCost: 3, motionHint: 'push', actionLabel: `🦵 ${useDir.rel}の土を押した`, physicalResult: `${useDir.rel}の土を押して動かした` };
          }
        }
        settleFloatingWorldItems();
        saveState();
        return { ok: true, energyCost: 4, motionHint: 'push', actionLabel: `🦵 ${useDir.rel}の土を崩した`, physicalResult: `${useDir.rel}に積まれていた土を蹴り崩した` };
      }
      return { ok: false, motionHint: 'push', actionLabel: `🦵 ${useDir.rel}に押せるものがなかった`, physicalResult: `${useDir.rel}には押して動かせるものがなかった` };
    }

    // 7. eat（食べる）
    if (action === 'eat') {
      const eatId = findFirstBagItemByTag('食べられる');
      if (eatId) {
        removeBagItem(eatId, 1);
        const meta = ITEM_TAGS[eatId] || { name: eatId };
        saveState();
        return {
          ok: true, energyCost: 0, hungerGain: CONST.ONIGIRI_RECOVERY, healthGain: 0, fulfillmentGain: 6, motionHint: 'eat',
          actionLabel: `🍙 ${meta.name}を食べた`,
          physicalResult: `${meta.name}を食べてお腹が少し満たされた`
        };
      }
      for (let i = VW.items.length - 1; i >= 0; i--) {
        const it = VW.items[i];
        if (!it || it.count <= 0 || !hasTag(it.id, '食べられる')) continue;
        if (!AE.state.inWater && VW.getEdgeDist(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1 && Math.abs(it.y - pos.y) <= stats.hRank + 1) {
          const meta = ITEM_TAGS[it.id] || { name: it.id };
          VW.removeItemAt(i, 1);
          saveState();
          return {
            ok: true, energyCost: 0, hungerGain: CONST.ONIGIRI_RECOVERY, healthGain: 0, fulfillmentGain: 6, motionHint: 'eat',
            actionLabel: `🍙 足元の${meta.name}を食べた`,
            physicalResult: `近くの${meta.name}を食べてお腹が少し満たされた`
          };
        }
      }
      return { ok: false, motionHint: 'idle', actionLabel: '🍽️ 食べられるものがなかった', physicalResult: '手元にも近くにも食べられるものがなかった' };
    }

    // 8. drink（飲む）
    if (action === 'drink') {
      if (lifeObj && Number.isFinite(lifeObj.thirst) && Math.round(lifeObj.thirst) >= CONST.DRINK_FULL_THRESHOLD) {
        return { ok: false, motionHint: 'idle', actionLabel: '💧 喉は潤っていて飲めなかった', physicalResult: '十分に潤っていて今は飲めなかった' };
      }

      const wantBottle = target.includes('ボトル') || target.toLowerCase().includes('bottle');
      const nearSpring = !AE.state.inWater ? findReachablePlacedSpring(pos, stats) : null;
      const bottleCount = countBagItem('water_bottle');

      if (nearSpring && !(wantBottle && bottleCount > 0)) {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = VW.getAngleBetween(pos.x, pos.z, stats.wRank, nearSpring.x, nearSpring.z, 1);
        return {
          ok: true, energyCost: 0, thirstGain: CONST.SPRING_RECOVERY, healthGain: 0, fulfillmentGain: 5, motionHint: 'drink',
          actionLabel: '⛲ 湧き水を飲んだ',
          physicalResult: '湧き水を飲んで喉がしっかり潤った'
        };
      }

      if (bottleCount > 0) {
        removeBagItem('water_bottle', 1);
        saveState();
        return {
          ok: true, energyCost: 0, thirstGain: CONST.WATER_BOTTLE_RECOVERY, healthGain: 0, fulfillmentGain: 4, motionHint: 'drink',
          actionLabel: '💧 水ボトルを飲んだ',
          physicalResult: '水ボトルの水を飲んで喉が潤った'
        };
      }

      if (!AE.state.inWater) {
        for (let i = VW.items.length - 1; i >= 0; i--) {
          const it = VW.items[i];
          if (!it || it.count <= 0 || it.id !== 'water_bottle') continue;
          if (VW.getEdgeDist(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1 && Math.abs(it.y - pos.y) <= stats.hRank + 1) {
            VW.removeItemAt(i, 1);
            saveState();
            return {
              ok: true, energyCost: 0, thirstGain: CONST.WATER_BOTTLE_RECOVERY, healthGain: 0, fulfillmentGain: 4, motionHint: 'drink',
              actionLabel: '💧 近くの水ボトルを飲んだ',
              physicalResult: '近くにあった水ボトルの水を飲んで喉が潤った'
            };
          }
        }
      }

      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🧂 しょっぱくて飲めなかった', physicalResult: '海の水はしょっぱくて飲めなかった' };
      }
      return { ok: false, motionHint: 'idle', actionLabel: '💧 飲める水がなかった', physicalResult: '飲める水が見当たらなかった' };
    }

    // 9. sleep（睡眠：元気50未満で実行可・nターン決定・頭上💤・経過中はAPIスキップ）
    if (action === 'sleep') {
      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🏊 水の中では眠れなかった', physicalResult: '水の中では眠れなかった' };
      }
      const stNow = lifeObj && Number.isFinite(lifeObj.energy) ? Math.round(lifeObj.energy) : 100;
      if (stNow >= CONST.SLEEP_MAX_ENERGY) {
        AE.state.sleepTurnsLeft = 0;
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: '⚡ まだ眠くなかった', physicalResult: 'まだ元気があって眠れなかった' };
      }
      const planTurns = Math.max(1, Math.min(12, reqN || 4));
      AE.state.sleepTurnsLeft = Math.max(0, planTurns - 1);
      AE.state.isResting = false;
      saveState();
      const note = AE.state.sleepTurnsLeft > 0 ? `（${planTurns}ターン眠ることにした）` : '（少しだけ眠った）';
      return {
        ok: true, isSleepingTurn: true,
        energyGain: stats.sleepEnergyGain, healthGain: stats.sleepHealthGain, fulfillmentGain: 0,
        motionHint: 'sleep',
        actionLabel: `💤 眠りについた${note}`,
        physicalResult: `横になって眠りについた${note}`
      };
    }

    // 10. rest（休憩：元気80未満で実行可・頭上🍵・毎ターンAPI通信で途中行動移行可）
    if (action === 'rest') {
      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🏊 水の中では休めなかった', physicalResult: '水の中では落ち着いて休めなかった' };
      }
      const stNow = lifeObj && Number.isFinite(lifeObj.energy) ? Math.round(lifeObj.energy) : 100;
      if (stNow >= CONST.REST_MAX_ENERGY) {
        AE.state.isResting = false;
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: '⚡ まだ休む気になれなかった', physicalResult: 'まだ元気があって休む気になれなかった' };
      }
      AE.state.isResting = true;
      AE.state.sleepTurnsLeft = 0;
      if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'sit';
      saveState();
      return {
        ok: true, isRestingTurn: true,
        energyGain: stats.restEnergyGain, healthGain: stats.restHealthGain, fulfillmentGain: 0,
        motionHint: 'rest',
        actionLabel: '🍵 ひと休みした',
        physicalResult: '座ってひと休みして少し落ち着いた'
      };
    }

    // 11. play
    return {
      ok: true, energyCost: 4, thirstCost: 1, hungerCost: 1, fulfillmentGain: 10, motionHint: 'play',
      actionLabel: '🎵 気ままに遊んだ',
      physicalResult: 'その場で気ままに遊んで気分が弾んだ'
    };
  }

  // --- 6ゲージ＆裏ゲージ更新・ゲームオーバー復帰 ---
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

    if (actionRes.isSleepingTurn || actionRes.isRestingTurn) {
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
    lifeObj.fulfillment = Math.min(100, Math.max(0, lifeObj.fulfillment + (actionRes.fulfillmentGain || 0) - ((actionRes.isSleepingTurn || actionRes.isRestingTurn) ? 0 : 1)));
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
      robotObj.sleepTurnsLeft = 0;
      robotObj.isResting = false;
      const VW = window.VoxelWorld;
      const spawnY = VW ? VW.findFloorBelowCell(2, 24, 2) : 0;
      robotObj.pos = { x: 2, y: spawnY, z: 2 };
    }
    AE.state.inWater = false; AE.state.inSpring = false; AE.state.onBuilding = false;
    AE.state.diveDepth = 0; AE.state.diveTurns = 0;
    AE.state.sleepTurnsLeft = 0; AE.state.isResting = false;
    saveState();
  }

  // --- 公開窓口 ---
  AE.hasTag = hasTag;
  AE.relativeDirToWorldDir = relativeDirToWorldDir;
  AE.worldVecToRelativeDir = worldVecToRelativeDir;
  AE.getRelativeSurroundings = getRelativeSurroundings;
  AE.getMaxStackForItem = getMaxStackForItem;
  AE.getBagSlotCap = getBagSlotCap;
  AE.countBagItem = countBagItem;
  AE.addBagItem = addBagItem;
  AE.removeBagItem = removeBagItem;
  AE.canAddBagItem = canAddBagItem;
  AE.getStorageTotalCount = getStorageTotalCount;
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
  AE.stepSleepTurn = stepSleepTurn;
  AE.executeAction = executeAction;
  AE.updateSixGaugesAndExp = updateSixGaugesAndExp;
  AE.updateHiddenParamWithStreak = updateHiddenParamWithStreak;
  AE.handleGameOverReset = handleGameOverReset;
})();
