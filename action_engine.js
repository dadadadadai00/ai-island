// ============================================================================
// 【新土台：action_engine.js（#1〜#5反映：斜め15歩統一・宝箱よじ登り/運搬/自動閉蓋・建物1ターン退室）】
// ・1×1×1極小・やせっちょ統一／1ターン移動上限15分割
// ・完全8方向(45度刻み)のキャラ向き・相対認知・掘削・穴降り対応
// ・土・建物・宝箱すべて統一で斜めわき片側空きなら斜め15歩移動可＋障害物回避方向を返却
// ・1ターン内で一度降りた後の上り段差侵入（降りて登るV字移動）を禁止
// ・建物入室時に自動で出口(ドア)向きへ回転／退室はドア正面へ1歩出て1ターン消費
// ・宝箱：出し入れ後に自動で蓋が閉じる／1段段差としてよじ登り可／空の宝箱のみ両手で抱えて運搬可
// ・開いた宝箱へのplaceは収納意図がある時のみ収納し、通常の地面置きと明確に分離
// ============================================================================
(function initActionEngine() {
  const AE = window.ActionEngine = window.ActionEngine || {};

  const CONST = AE.CONST = {
    STORAGE_KEY: 'ais_island_action_state_v7',
    HEIGHT_RANK: { tiny: 1, small: 2, medium: 3, large: 4, giant: 5 },
    WIDTH_RANK:  { slim1: 1, slim2: 2, normal3: 3, fat4: 4, fat5: 5 },
    STAIR_MAX_BY_H: [0, 0, 1, 1, 2, 2],
    CRAWL_H_BY_H:   [0, 1, 1, 2, 2, 3],
    FIXED_MOVE_STEP: 15,
    CHEST_MAX_SLOTS: 5,
    MAX_DIVE_TURNS: 3,
    SLEEP_MAX_ENERGY: 50,
    REST_MAX_ENERGY:  80,
    EAT_MAX_HUNGER:   80,
    DRINK_FULL_THRESHOLD: 100,
    WATER_BOTTLE_RECOVERY: 50,
    ONIGIRI_RECOVERY: 50,
    SPRING_RECOVERY: 100,
    GEM_POINTS_BY_LAYER: { 1: 10, 2: 30, 3: 50, 4: 80, 5: 100 }
  };

  const BAG_RULES = AE.BAG_RULES = {
    defaultBagSlots: 10,
    defaultMaxStack: 125,
    itemMaxStackOverrides: {},
    bodySlotOverrides: {}
  };

  const EXCHANGE_TRADES = AE.EXCHANGE_TRADES = [
    { id: 'water',   giveId: 'soil', giveIcon: '🟫', giveName: '土',   giveQty: 5, getId: 'water_bottle', getIcon: '💧', getName: '水',       getQty: 1, desc: '水分 +50 回復' },
    { id: 'onigiri', giveId: 'soil', giveIcon: '🟫', giveName: '土',   giveQty: 5, getId: 'onigiri',      getIcon: '🍙', getName: 'おにぎり', getQty: 1, desc: '空腹 +50 回復' },
    { id: 'spring',  giveId: 'gem',  giveIcon: '💎', giveName: '宝石', giveQty: 1, getId: 'spring_item',  getIcon: '⛲', getName: '湧き水',   getQty: 1, desc: '1×1×1設置・水分+100(何度でも可)' }
  ];

  const ITEM_TAGS = AE.ITEM_TAGS = {
    soil:         { id: 'soil',         name: '土',           tags: ['持てる', '置ける', '積める', '投げられる', '交換できる', '保管できる', '自然'] },
    water_bottle: { id: 'water_bottle', name: '水ボトル',     tags: ['持てる', '置ける', '投げられる', '飲める', '保管できる'] },
    onigiri:      { id: 'onigiri',      name: 'おにぎり',     tags: ['持てる', '置ける', '投げられる', '食べられる', '保管できる'] },
    gem:          { id: 'gem',          name: '宝石',         tags: ['持てる', '置ける', '投げられる', '交換できる', '保管できる', '貴重'] },
    spring_item:  { id: 'spring_item',  name: '湧き水のもと', tags: ['持てる', '置ける', '設置できる', '保管できる'] },
    seed:         { id: 'seed',         name: '種',           tags: ['持てる', '置ける', '投げられる', '保管できる', '自然'] },
    flower:       { id: 'flower',       name: '花',           tags: ['持てる', '置ける', '投げられる', '保管できる', 'きれい'] },
    stone:        { id: 'stone',        name: '石',           tags: ['持てる', '置ける', '投げられる', '保管できる', '硬い'] },
    wood:         { id: 'wood',         name: '木',           tags: ['持てる', '置ける', '投げられる', '保管できる', '浮かぶ'] },
    oil:          { id: 'oil',          name: 'オイル',       tags: ['持てる', '置ける', '投げられる', '保管できる', 'すべる'] },
    grass:        { id: 'grass',        name: '草',           tags: ['持てる', '置ける', '投げられる', '保管できる', '自然'] }
  };

  // --- 相対方向 ⇄ 世界方向 変換（キャラ基準：完全8方向45度刻み） ---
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

  const HORIZ_REL_DIRS_8 = ['前', '右前', '右', '右後', '後', '左後', '左', '左前'];
  const HORIZ_WORLD_DIRS_8 = [
    { key: 'N',  dx:  0, dz: -1 },
    { key: 'NE', dx:  1, dz: -1 },
    { key: 'E',  dx:  1, dz:  0 },
    { key: 'SE', dx:  1, dz:  1 },
    { key: 'S',  dx:  0, dz:  1 },
    { key: 'SW', dx: -1, dz:  1 },
    { key: 'W',  dx: -1, dz:  0 },
    { key: 'NW', dx: -1, dz: -1 }
  ];

  const ENTRANCE_FACE_OFFSETS = {
    N: { dx: 0, dz: -1 },
    S: { dx: 0, dz: 1 },
    E: { dx: 1, dz: 0 },
    W: { dx: -1, dz: 0 }
  };

  function getStepDistXZ(ax, az, wA, bx, bz, wB) {
    const VW = window.VoxelWorld;
    if (VW && typeof VW.getChebyshevDist === 'function') {
      return VW.getChebyshevDist(ax, az, wA, bx, bz, wB);
    }
    return Math.max(Math.abs(Math.round(ax) - Math.round(bx)), Math.abs(Math.round(az) - Math.round(bz)));
  }

  function getBuildingEntranceCell(bld, pos) {
    if (!bld) return null;
    const faces = (Array.isArray(bld.entrances) && bld.entrances.length) ? bld.entrances : ['E'];
    let best = null;
    let bestDist = 9999;
    for (let i = 0; i < faces.length; i++) {
      const off = ENTRANCE_FACE_OFFSETS[faces[i]];
      if (!off) continue;
      const ex = bld.x + off.dx;
      const ez = bld.z + off.dz;
      const d = pos ? Math.max(Math.abs(ex - pos.x), Math.abs(ez - pos.z)) : 0;
      if (d < bestDist) {
        bestDist = d;
        best = { x: ex, z: ez };
      }
    }
    return best || { x: bld.x, z: bld.z };
  }

  // #5 建物入室後に出口(ドア)方向を向くための角度を取得
  function getBuildingExitRotY(bld) {
    if (!bld) return Math.PI / 2;
    const faces = (Array.isArray(bld.entrances) && bld.entrances.length) ? bld.entrances : [bld.frontDir || 'E'];
    for (let i = 0; i < faces.length; i++) {
      const off = ENTRANCE_FACE_OFFSETS[faces[i]];
      if (off) return snapRotTo8Dir(Math.atan2(off.dx, off.dz));
    }
    return Math.PI / 2;
  }

  function worldVecToFacing4(dx, dz) {
    if (Math.abs(dx) >= Math.abs(dz)) return dx >= 0 ? 'E' : 'W';
    return dz >= 0 ? 'S' : 'N';
  }

  function isChestVisibleExposed(ch) {
    const VW = window.VoxelWorld;
    if (!ch || !VW) return false;
    if (typeof VW.isChestExposed === 'function') return VW.isChestExposed(ch);
    return true;
  }

  function markFacilityLearnedOnEnter(bld) {
    if (!bld || !bld.id) return;
    if (!AE.state.confirmedFacilities) AE.state.confirmedFacilities = {};
    if (!AE.state.learnedFacilities) AE.state.learnedFacilities = {};
    AE.state.confirmedFacilities[bld.id] = true;
    if (!AE.state.learnedFacilities[bld.id]) {
      AE.state.learnedFacilities[bld.id] = true;
      const idStr = String(bld.id).toLowerCase();
      const nameStr = String(bld.name || '');
      const isShop = Boolean(bld.isShop || bld.type === 'shop' || idStr.includes('shop') || idStr.includes('store') || nameStr.includes('店') || nameStr.includes('屋'));
      AE.state.justLearnedFacility = {
        id: bld.id,
        name: bld.name || '建物',
        kind: isShop ? 'item' : 'rule'
      };
    }
  }

  // 完全8方向化（45度刻み）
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
    const s = Math.sin(worldRot);
    const c = Math.cos(worldRot);
    const dx = Math.abs(s) < 0.35 ? 0 : Math.sign(s);
    const dz = Math.abs(c) < 0.35 ? 0 : Math.sign(c);
    const exactRot = (dx !== 0 || dz !== 0) ? snapRotTo8Dir(Math.atan2(dx, dz)) : rotBase;
    return { rel: REL_ANGLE_OFFSETS[clean] !== undefined ? clean : '前', dx, dz, dy: 0, rot: exactRot };
  }

  function worldVecToRelativeDir(vx, vz, baseRotY) {
    if (Math.hypot(vx, vz) < 0.05) return '足元';
    const rot = snapRotTo8Dir(baseRotY);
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

  function formatStepDistance(dist) {
    const d = Math.max(0, Math.round(Number(dist) || 0));
    if (d <= 1) return '目の前';
    return `${d}歩先`;
  }

  function hasTag(itemId, tag) {
    const meta = ITEM_TAGS[itemId];
    return Boolean(meta && Array.isArray(meta.tags) && meta.tags.includes(tag));
  }

  function isChestTargetText(raw) {
    const s = String(raw || '').trim().toLowerCase();
    return s.includes('宝箱') || s.includes('箱') || s.includes('chest');
  }

  // #1 宝箱へ収納する意図があるtarget指定か判定
  function isChestStoreIntent(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return false;
    return s.includes('宝箱') || s.includes('箱へ') || s.includes('箱に') || s.includes('箱の')
      || s.includes('しまう') || s.includes('入れ') || s.includes('収納') || s.includes('預')
      || s.includes('store') || s.includes('chest');
  }

  function resolveItemAlias(raw) {
    const t = String(raw || '').trim().toLowerCase();
    if (!t || t === 'none' || t === 'なし' || t === 'all' || t === 'すべて' || t === '全部' || t === 'まとめて') return '';
    if (ITEM_TAGS[t]) return t;
    if (t.includes('水ボトル') || t.includes('ペットボトル') || t === 'water' || t === 'bottle' || t === '水') return 'water_bottle';
    if (t.includes('おにぎり') || t === 'food' || t === 'rice' || t === 'riceball') return 'onigiri';
    if (t.includes('湧き水') || t === 'spring' || t === 'well') return 'spring_item';
    if (t.includes('種') || t.includes('たね') || t === 'seed') return 'seed';
    if (t.includes('土') || t === 'dirt' || t === 'earth') return 'soil';
    if (t.includes('宝石') || t === 'jewel' || t === 'crystal') return 'gem';
    if (t.includes('花') || t === 'flower') return 'flower';
    if (t.includes('石') || t === 'stone') return 'stone';
    if (t.includes('木') || t === 'wood') return 'wood';
    if (t.includes('オイル') || t === 'oil') return 'oil';
    if (t.includes('草') || t === 'grass') return 'grass';
    return '';
  }

  function resolveItemAliases(raw) {
    const s = String(raw || '').trim();
    if (!s) return [];
    const cleaned = s
      .replace(/宝箱の中へ|宝箱の中に|宝箱へ|宝箱に|宝箱|箱の中へ|箱の中に|箱へ|箱に|取り出す|取り出し|預ける|預け入れ|しまう|入れる|収納|すべて|全部|まとめて|take|store|chest|all/gi, ' ')
      .trim();
    if (!cleaned) return [];

    const out = [];
    const addId = (id) => {
      if (id && !out.includes(id)) out.push(id);
    };

    const parts = cleaned.split(/[、,・\/／\s　&＆＋+と]+/).filter(Boolean);
    parts.forEach(p => addId(resolveItemAlias(p)));

    const lower = cleaned.toLowerCase();
    const scanTable = [
      ['water_bottle', ['水ボトル', 'ペットボトル', 'water_bottle', 'water']],
      ['spring_item',  ['湧き水のもと', '湧き水', 'spring_item', 'spring']],
      ['onigiri',      ['おにぎり', 'onigiri']],
      ['gem',          ['宝石', 'gem']],
      ['seed',         ['種', 'たね', 'seed']],
      ['soil',         ['土', 'soil']],
      ['oil',          ['オイル', 'oil']],
      ['flower',       ['花', 'flower']],
      ['stone',        ['石', 'stone']],
      ['wood',         ['木', 'wood']],
      ['grass',        ['草', 'grass']]
    ];
    scanTable.forEach(([id, keys]) => {
      if (keys.some(k => lower.includes(k))) addId(id);
    });
    if (!out.includes('water_bottle') && !out.includes('spring_item') && cleaned.includes('水')) {
      addId('water_bottle');
    }

    return out;
  }

  function isWantAllText(raw) {
    const s = String(raw || '').trim().toLowerCase();
    return s.includes('すべて') || s.includes('全部') || s.includes('まとめて') || s.includes('一括') || s === 'all' || s.includes(' all');
  }

  function getMaxStackForItem(itemId) {
    const ov = BAG_RULES.itemMaxStackOverrides && BAG_RULES.itemMaxStackOverrides[itemId];
    if (Number.isFinite(ov) && ov > 0) return Math.floor(ov);
    return Math.max(1, Math.floor(Number(BAG_RULES.defaultMaxStack) || 125));
  }

  function getBagSlotCap() {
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

  function getChestLootList(ch) {
    if (!ch || !Array.isArray(ch.loot)) return [];
    return ch.loot.filter(e => e && e.id && Number(e.count) > 0);
  }

  function isKnownEmptyChest(ch) {
    return Boolean(ch && (ch.inspected || ch.opened) && getChestLootList(ch).length === 0);
  }

  function getChestLootSummaryJa(ch) {
    const list = getChestLootList(ch);
    if (!list.length) return '空っぽ';
    return list.map(e => {
      const base = `${ITEM_TAGS[e.id]?.name || e.id}×${Math.floor(Number(e.count))}`;
      return (Number.isFinite(Number(e.points)) && Number(e.points) > 0) ? `${base}(${Math.floor(Number(e.points))}点)` : base;
    }).join('・');
  }

  function addItemToChest(ch, itemId, qty = 1) {
    const want = Math.max(0, Math.floor(Number(qty) || 0));
    if (!ch || !itemId || want <= 0) return 0;
    if (!Array.isArray(ch.loot)) ch.loot = [];
    const maxSt = getMaxStackForItem(itemId);
    let rem = want;
    for (let i = 0; i < ch.loot.length && rem > 0; i++) {
      const slot = ch.loot[i];
      if (slot && slot.id === itemId && !slot.points && !slot.initial && slot.count < maxSt) {
        const put = Math.min(rem, maxSt - slot.count);
        slot.count += put;
        rem -= put;
      }
    }
    while (rem > 0 && ch.loot.length < CONST.CHEST_MAX_SLOTS) {
      const put = Math.min(rem, maxSt);
      ch.loot.push({ id: itemId, count: put, initial: false });
      rem -= put;
    }
    return want - rem;
  }

  function createDefaultActionState() {
    return {
      stage: 1,
      gemScore: 0,
      bag: [
        { id: 'onigiri', count: 5 },
        { id: 'water_bottle', count: 5 }
      ],
      storage: {},
      carriedChest: null,
      confirmedFacilities: {},
      learnedFacilities: {},
      justLearnedFacility: null,
      discoveredChests: {},
      signRead: false,
      inWater: false,
      inSpring: false,
      onBuilding: false,
      insideBuildingId: null,
      diveDepth: 0,
      diveTurns: 0,
      sleepTurnsLeft: 0,
      isResting: false,
      exchangeSoilDeposited: 0,
      lastAiMovePlan: null
    };
  }

  AE.state = createDefaultActionState();

  function syncRobotFlags() {
    const VW = window.VoxelWorld;
    if (typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.sleepTurnsLeft = Math.max(0, Math.floor(Number(AE.state.sleepTurnsLeft) || 0));
      ROBOT.isResting = Boolean(AE.state.isResting);
      ROBOT.carriedChest = AE.state.carriedChest || null;
      if (VW && typeof VW.getBuildingAt === 'function' && ROBOT.pos && !AE.state.inWater) {
        const b = VW.getBuildingAt(ROBOT.pos.x, ROBOT.pos.y, ROBOT.pos.z);
        AE.state.insideBuildingId = b ? b.id : null;
      } else {
        AE.state.insideBuildingId = null;
      }
      ROBOT.insideBuildingId = AE.state.insideBuildingId;
    }
  }

  function exportState() {
    syncRobotFlags();
    return JSON.parse(JSON.stringify(AE.state));
  }

  function importState(saved) {
    const base = createDefaultActionState();
    if (saved && typeof saved === 'object') {
      AE.state = Object.assign(base, JSON.parse(JSON.stringify(saved)));
      AE.state.stage = Math.max(1, Math.floor(Number(saved.stage) || 1));
      AE.state.gemScore = Math.max(0, Math.floor(Number(saved.gemScore) || 0));
      AE.state.bag = normalizeBagArray(saved.bag);
      AE.state.storage = normalizeStorageObj(saved.storage);
      AE.state.carriedChest = (saved.carriedChest && typeof saved.carriedChest === 'object')
        ? JSON.parse(JSON.stringify(saved.carriedChest))
        : null;
      if (!AE.state.confirmedFacilities || typeof AE.state.confirmedFacilities !== 'object') AE.state.confirmedFacilities = {};
      if (!AE.state.learnedFacilities || typeof AE.state.learnedFacilities !== 'object') AE.state.learnedFacilities = {};
      AE.state.justLearnedFacility = (saved.justLearnedFacility && typeof saved.justLearnedFacility === 'object' && saved.justLearnedFacility.name)
        ? saved.justLearnedFacility
        : null;
      if (!AE.state.discoveredChests || typeof AE.state.discoveredChests !== 'object') AE.state.discoveredChests = {};
      if (!Number.isFinite(AE.state.exchangeSoilDeposited)) AE.state.exchangeSoilDeposited = 0;
      AE.state.signRead = Boolean(saved.signRead);
      AE.state.inWater = Boolean(saved.inWater);
      AE.state.inSpring = false;
      AE.state.onBuilding = Boolean(saved.onBuilding);
      AE.state.insideBuildingId = saved.insideBuildingId ? String(saved.insideBuildingId) : null;
      AE.state.sleepTurnsLeft = Math.max(0, Math.floor(Number(saved.sleepTurnsLeft) || 0));
      AE.state.isResting = Boolean(saved.isResting);
      AE.state.lastAiMovePlan = null;
    } else {
      AE.state = base;
    }
    if (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) {
      ROBOT.rotY = snapRotTo8Dir(ROBOT.rotY);
    }
    syncRobotFlags();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
  }

  function saveState() {
    syncRobotFlags();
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
    syncRobotFlags();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
  }

  function resetState() {
    AE.state = createDefaultActionState();
    saveState();
  }

  // --- 体格（極小×やせっちょ 1×1×1 統一）・代謝・移動上限15分割 ---
  function computeMetabolismBySizeAvg(sizeAvg) {
    const s = Math.max(1, Math.min(5, Number(sizeAvg) || 1));
    return {
      baseThirstDrain: Math.round(1 + s),
      baseHungerDrain: Math.round(1 + s),
      baseEnergyDrain: Math.max(1, Math.round(s * 0.6)),
      starveHealthDrain: Math.round(3 + s),
      sleepHealthGain: s <= 2 ? 3 : 2,
      sleepEnergyGain: Math.round(12 - s * 0.8),
      restEnergyGain: Math.max(5, Math.round((12 - s * 0.8) * 0.65)),
      restHealthGain: 0,
      restFulfillmentGain: 4,
      sleepThirstDrain: Math.max(1, Math.round(s * 0.5)),
      sleepHungerDrain: Math.max(1, Math.round(s * 0.5)),
      eatHungerGain: CONST.ONIGIRI_RECOVERY,
      drinkThirstGain: CONST.WATER_BOTTLE_RECOVERY
    };
  }

  function getBodyStats() {
    const hRank = 1;
    const wRank = 1;
    const slimRank = 5;
    const moveStep = CONST.FIXED_MOVE_STEP;
    const sizeAvg = 1;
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
      bodyHeight: hRank,
      digReach: hRank,
      digQuota: wRank * hRank,
      moveMasses: Math.ceil(moveStep / 5),
      moveStep,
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
    if (window.TRAITS_SYSTEM_LOCKED) return false;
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
    syncRobotFlags();
  }

  function checkConditionFumble(action, target, lifeObj) {
    if (!lifeObj) return null;
    const heavyActions = ['dig', 'place', 'throw', 'push'];
    const isHeavy = heavyActions.includes(action) || (action === 'posture' && target === 'jump');
    if (!isHeavy) return null;
    const minVital = Math.min(lifeObj.health ?? 100, lifeObj.thirst ?? 100, lifeObj.hunger ?? 100, lifeObj.energy ?? 100);
    if (minVital >= 20) return null;
    const failRate = minVital <= 0 ? 0.32 : 0.15;
    if (Math.random() < failRate) return '体に力が入らず、ふらついてうまくいかなかった';
    return null;
  }

  function findReachablePlacedSpring(pos, stats) {
    const VW = window.VoxelWorld;
    if (!VW) return null;
    const springs = VW.getPlacedSprings();
    let best = null, bestScore = 9999;
    springs.forEach(sp => {
      const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, sp.x, sp.z, 1);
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
    const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, sp.x, sp.z, 1);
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

  function isCellExposedForDig(x, y, z) {
    const VW = window.VoxelWorld;
    if (!VW) return false;
    if (typeof VW.isDigExposed === 'function') return VW.isDigExposed(x, y, z);
    return VW.isExposed(x, y, z);
  }

  function isDiggableSoilCell(x, y, z) {
    const VW = window.VoxelWorld;
    if (!VW || !VW.inBounds(x, y, z)) return false;
    const B = VW.CONST.BLOCK;
    const blk = VW.get(x, y, z);
    if (blk === B.AIR || blk === B.BUILDING || blk === B.CHEST || blk === B.SIGN || blk === B.SPRING || blk === B.GEM) return false;
    return Boolean(VW.isDiggable(x, y, z) && isCellExposedForDig(x, y, z));
  }

  function canDigSoilInDirection(pos, dx, dz, dy) {
    const VW = window.VoxelWorld;
    if (!VW) return false;
    if (dy < 0) return false;
    if (dy > 0) return isDiggableSoilCell(pos.x, pos.y + 1, pos.z);
    if (dx === 0 && dz === 0) return false;
    const tx = pos.x + dx;
    const tz = pos.z + dz;
    if (!VW.isLandXZ(tx, tz)) return false;
    if (AE.state.inWater) {
      return isDiggableSoilCell(tx, pos.y + 1, tz) || isDiggableSoilCell(tx, pos.y, tz);
    }
    return isDiggableSoilCell(tx, pos.y, tz) || isDiggableSoilCell(tx, pos.y - 1, tz);
  }

  function findFirstDiggableSoilRelDir(pos, rotY, preferFlatFloor = false) {
    const VW = window.VoxelWorld;
    if (!VW || AE.state.inWater) return '';
    if (preferFlatFloor) {
      for (let i = 0; i < HORIZ_REL_DIRS_8.length; i++) {
        const wd = relativeDirToWorldDir(HORIZ_REL_DIRS_8[i], rotY);
        const tx = pos.x + wd.dx, tz = pos.z + wd.dz;
        if (VW.isLandXZ(tx, tz) && !VW.isSolid(tx, pos.y, tz) && isDiggableSoilCell(tx, pos.y - 1, tz)) {
          return HORIZ_REL_DIRS_8[i];
        }
      }
    }
    for (let i = 0; i < HORIZ_REL_DIRS_8.length; i++) {
      const wd = relativeDirToWorldDir(HORIZ_REL_DIRS_8[i], rotY);
      if (canDigSoilInDirection(pos, wd.dx, wd.dz, 0)) return HORIZ_REL_DIRS_8[i];
    }
    return '';
  }

  // #1 周囲8マスで本当に物を置ける空き地の方角を返す（箱・建物・看板・海・底なし穴を除外）
  function findFirstEmptyGroundRelDir(pos, rotY, stats) {
    const VW = window.VoxelWorld;
    if (!VW || AE.state.inWater) return '';
    const B = VW.CONST.BLOCK;
    for (let i = 0; i < HORIZ_REL_DIRS_8.length; i++) {
      const rel = HORIZ_REL_DIRS_8[i];
      const wd = relativeDirToWorldDir(rel, rotY);
      const tx = pos.x + wd.dx;
      const tz = pos.z + wd.dz;
      if (!VW.isLandXZ(tx, tz)) continue;
      if (VW.isBuilding(tx, pos.y, tz)) continue;
      if (VW.isChestBlock && VW.isChestBlock(tx, pos.y, tz)) continue;
      if (VW.isSignBlock && VW.isSignBlock(tx, pos.y, tz)) continue;
      const floorY = VW.findFloorBelowCell(tx, pos.y + (stats ? stats.digReach : 1) + 1, tz);
      if (floorY < VW.CONST.MIN_Y || !VW.inBounds(tx, floorY, tz) || VW.isSolid(tx, floorY, tz)) continue;
      const belowBlk = VW.get(tx, floorY - 1, tz);
      if (belowBlk === B.BUILDING || belowBlk === B.CHEST || belowBlk === B.SIGN || belowBlk === B.SPRING) continue;
      return rel;
    }
    return '';
  }

  function findFirstLowerStepRelDir(pos, rotY) {
    const VW = window.VoxelWorld;
    if (!VW || AE.state.inWater) return '';
    const B = VW.CONST.BLOCK;
    for (let i = 0; i < HORIZ_REL_DIRS_8.length; i++) {
      const wd = relativeDirToWorldDir(HORIZ_REL_DIRS_8[i], rotY);
      const tx = pos.x + wd.dx;
      const tz = pos.z + wd.dz;
      if (!VW.isLandXZ(tx, tz) || VW.isSeaXZ(tx, tz) || VW.isWaterfallXZ(tx, tz)) continue;
      if (VW.isSolid(tx, pos.y, tz)) continue;
      const floorY = VW.findFloorBelowCell(tx, pos.y + 1, tz);
      if (floorY < VW.CONST.MIN_Y) continue;
      if (floorY - pos.y !== -1) continue;
      if (wd.dx !== 0 && wd.dz !== 0 && isDiagonalCornerBlocked(pos.x, pos.z, tx, tz, pos.y, floorY)) continue;
      const belowBlk = VW.get(tx, floorY - 1, tz);
      if (belowBlk === B.BUILDING || belowBlk === B.CHEST || belowBlk === B.SIGN || belowBlk === B.SPRING) continue;
      return HORIZ_REL_DIRS_8[i];
    }
    return '';
  }

  function formatChestLabel(ch) {
    if (!ch) return '宝箱(閉)';
    const loot = getChestLootList(ch);
    if (ch.opened) {
      if (loot.length > 0) return `宝箱(開・中に${getChestLootSummaryJa(ch)})`;
      return '空の宝箱(開)';
    }
    if (ch.inspected) {
      if (loot.length > 0) return `宝箱(閉・中に${getChestLootSummaryJa(ch)})`;
      return '空の宝箱(閉)';
    }
    return '宝箱(閉)';
  }

  function isWithinChestOneCell(x, y, z, ch) {
    if (!ch) return false;
    return Math.abs(ch.x - x) <= 1 && Math.abs(ch.z - z) <= 1 && Math.abs(ch.y - y) <= 1;
  }

  function isWithinItemOneCell(x, y, z, it) {
    if (!it || it.count <= 0) return false;
    return Math.max(Math.abs(it.x - x), Math.abs(it.z - z)) <= 1 && Math.abs(it.y - y) <= 1;
  }

  function checkChestDiscoveryAt(pos) {
    const VW = window.VoxelWorld;
    if (!VW || AE.state.inWater) return null;
    if (!AE.state.discoveredChests) AE.state.discoveredChests = {};
    const chests = (typeof VW.getChests === 'function') ? VW.getChests() : [];
    for (let i = 0; i < chests.length; i++) {
      const ch = chests[i];
      if (!ch || !ch.id || !isChestVisibleExposed(ch)) continue;
      if (isWithinChestOneCell(pos.x, pos.y, pos.z, ch) && !AE.state.discoveredChests[ch.id]) {
        AE.state.discoveredChests[ch.id] = true;
        return { id: ch.id, name: '宝箱' };
      }
    }
    return null;
  }

  // --- #5 建物退室判定（正面出口1歩のみ許可・1ターン消費で外へ出てから次ターンで自由に移動） ---
  function canExitBuildingStep(curX, curY, curZ, nextX, nextZ) {
    const VW = window.VoxelWorld;
    if (!VW) return { ok: false, isDiagonal: false, blockedOuter: false };
    const dx = nextX - curX;
    const dz = nextZ - curZ;
    if (Math.abs(dx) > 1 || Math.abs(dz) > 1 || (dx === 0 && dz === 0)) {
      return { ok: false, isDiagonal: false, blockedOuter: false };
    }
    if (dx !== 0 && dz !== 0) {
      return { ok: false, isDiagonal: true, blockedOuter: false };
    }
    if (!VW.canExitBuildingTo(curX, curY, curZ, nextX, curY, nextZ)) {
      return { ok: false, isDiagonal: false, blockedOuter: false };
    }
    if (VW.isWaterfallXZ(nextX, nextZ)) return { ok: false, isDiagonal: false, blockedOuter: true };
    if (!VW.isSeaXZ(nextX, nextZ) && VW.isSolid(nextX, curY, nextZ)) {
      return { ok: false, isDiagonal: false, blockedOuter: true };
    }
    return { ok: true, isDiagonal: false, blockedOuter: false };
  }

  function getAvailableBuildingExitRels(pos, rotY) {
    const frontExits = [];
    HORIZ_REL_DIRS_8.forEach(rel => {
      const wd = relativeDirToWorldDir(rel, rotY);
      const res = canExitBuildingStep(pos.x, pos.y, pos.z, pos.x + wd.dx, pos.z + wd.dz);
      if (res.ok) frontExits.push(rel);
    });
    return { frontExits, diagExits: [], allExits: frontExits };
  }

  // --- 重力落下＆キャラ位置補正 ---
  function settleWorldGravity() {
    const VW = window.VoxelWorld;
    if (!VW) {
      return {
        fellBuildings: [], fellOutBuildings: [],
        fellChests: [], fellOutChests: [],
        fellSigns: [], fellOutSigns: [],
        fellItems: 0, fellOutItems: 0
      };
    }
    if (typeof VW.settleGravityStructures === 'function') {
      return VW.settleGravityStructures();
    }
    let fellItems = 0;
    (VW.items || []).forEach(it => {
      if (VW.isLandXZ(it.x, it.z)) {
        const ny = VW.findFloorBelowCell(it.x, it.y + 1, it.z);
        if (ny >= VW.CONST.MIN_Y && ny < it.y) { it.y = ny; fellItems++; }
      }
    });
    return {
      fellBuildings: [], fellOutBuildings: [],
      fellChests: [], fellOutChests: [],
      fellSigns: [], fellOutSigns: [],
      fellItems, fellOutItems: 0
    };
  }

  function formatGravityFallNotes(gravRes) {
    const notes = [];
    if (!gravRes) return notes;
    (gravRes.fellBuildings || []).forEach(b => {
      notes.push(`${b.name || '建物'}の下の土が抜けて下へ落ちた`);
    });
    (gravRes.fellOutBuildings || []).forEach(b => {
      notes.push(`${b.name || '建物'}が底の穴から下へ落ちた`);
    });
    (gravRes.fellChests || []).forEach(() => {
      notes.push('宝箱の下の土が抜けて下へ落ちた');
    });
    (gravRes.fellOutChests || []).forEach(() => {
      notes.push('宝箱が底の穴から下へ落ちた');
    });
    if ((gravRes.fellSigns || []).length > 0) {
      notes.push('木の板が下へ落ちた');
    }
    if ((gravRes.fellOutSigns || []).length > 0) {
      notes.push('木の板が底の穴から下へ落ちた');
    }
    if ((gravRes.fellItems || 0) > 0) {
      notes.push('上の落ち物が下へ落ちた');
    }
    if ((gravRes.fellOutItems || 0) > 0) {
      notes.push('落ち物が底の穴から下へ落ちた');
    }
    return notes;
  }

  function resolveRobotAfterGravity(pos, stats, stepPath) {
    const VW = window.VoxelWorld;
    const out = { curY: pos.y, digDropSub: 0, underFallDmg: 0, poppedUp: false, voidClearFall: false };
    if (!VW || AE.state.inWater) return out;

    const curPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
    const rotNow = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : 0);

    if (VW.isSolid(pos.x, pos.y, pos.z) && !AE.state.insideBuildingId) {
      let safeY = pos.y + 1;
      while (safeY <= VW.CONST.MAX_Y && VW.isSolid(pos.x, safeY, pos.z)) safeY++;
      if (safeY <= VW.CONST.MAX_Y) {
        out.curY = safeY;
        out.poppedUp = true;
        AE.state.onBuilding = VW.isOnBuildingRoof(pos.x, safeY, pos.z, stats.wRank);
        applyPosToRobot(pos.x, safeY, pos.z, curPosture === 'sit' ? 'stand' : curPosture);
        return out;
      }
    }

    const newFloorY = VW.findFootprintFloorBelow(pos.x, pos.y, pos.z, stats.wRank);
    if (newFloorY < VW.CONST.MIN_Y) {
      const clearTargetY = (VW.CONST.VOID_Y || -26) - 6;
      out.voidClearFall = true;
      out.digDropSub = pos.y - clearTargetY;
      out.curY = clearTargetY;
      out.underFallDmg = 0;
      AE.state.onBuilding = false;
      applyPosToRobot(pos.x, clearTargetY, pos.z, 'fall');
      if (Array.isArray(stepPath)) {
        stepPath.push({
          x: pos.x, y: clearTargetY, z: pos.z, absX: pos.x, absZ: pos.z, subY: clearTargetY,
          posture: 'fall', inWater: false, inSpring: false,
          rotY: rotNow,
          stepKind: 'void_clear_fall',
          diffSub: clearTargetY - pos.y, horizSteps: 0, splash: false
        });
      }
      return out;
    }

    if (newFloorY < pos.y) {
      out.digDropSub = pos.y - newFloorY;
      out.curY = newFloorY;
      out.underFallDmg = computeUnderDigFallDamage(out.digDropSub, stats);
      const clear = VW.getCeilingClearance(pos.x, newFloorY, pos.z, stats.wRank);
      let nextPosture = (curPosture === 'sit') ? 'stand' : curPosture;
      if (nextPosture === 'stand' && clear < stats.standH && clear >= stats.crawlH) nextPosture = 'crawl';
      AE.state.onBuilding = VW.isOnBuildingRoof(pos.x, newFloorY, pos.z, stats.wRank);
      applyPosToRobot(pos.x, newFloorY, pos.z, nextPosture);
      if (Array.isArray(stepPath)) {
        stepPath.push({
          x: pos.x, y: newFloorY, z: pos.z, absX: pos.x, absZ: pos.z, subY: newFloorY,
          posture: nextPosture, inWater: false, inSpring: false,
          rotY: rotNow,
          stepKind: out.underFallDmg > 0 ? 'high_drop' : 'safe_drop',
          diffSub: -out.digDropSub, horizSteps: 0, splash: false
        });
      }
    }
    return out;
  }

  function describeVisibleDistantHint(pos, stats, baseRotY, wantCategory = 'any') {
    const VW = window.VoxelWorld;
    if (!VW || AE.state.inWater) return '';
    const rot8 = snapRotTo8Dir(baseRotY);
    const eyeY = pos.y + Math.max(0.9, stats.bodyHeight * 0.78);
    const selfRect = VW.getFootprintRect(pos.x, pos.z, stats.wRank);
    const found = [];

    if (wantCategory === 'any' || wantCategory === 'interact') {
      (VW.getChests ? VW.getChests() : []).forEach(ch => {
        if (!ch || !isChestVisibleExposed(ch) || isKnownEmptyChest(ch) || VW.isFaceAdjacent6(pos.x, pos.y, pos.z, ch.x, ch.y, ch.z)) return;
        const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, ch.x, ch.z, 1);
        if (dist > 15) return;
        if (!VW.hasLineOfSight(pos.x, eyeY, pos.z, ch.x, ch.y + 0.5, ch.z, stats.wRank, 1)) return;
        const tRect = VW.getFootprintRect(ch.x, ch.z, 1);
        const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rot8);
        found.push({ dist, text: `${rel}${dist}歩先に${formatChestLabel(ch)}` });
      });

      const sp = (typeof VW.getSignPos === 'function') ? VW.getSignPos() : null;
      if (sp) {
        const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, sp.x, sp.z, 1);
        if (dist > 1 && dist <= 15 && VW.hasLineOfSight(pos.x, eyeY, pos.z, sp.x, sp.y + 0.6, sp.z, stats.wRank, 1)) {
          const tRect = VW.getFootprintRect(sp.x, sp.z, 1);
          const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rot8);
          found.push({ dist, text: `${rel}${dist}歩先に木の板` });
        }
      }

      VW.getVitalFacilities().forEach(f => {
        const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, f.x, f.z, f.wRank);
        if (dist <= 1 || dist > 15) return;
        if (!VW.hasLineOfSight(pos.x, eyeY, pos.z, f.x, f.eyeTargetY, f.z, stats.wRank, f.wRank)) return;
        const entCell = f.isPlacedSpring ? { x: f.x, z: f.z } : getBuildingEntranceCell(f, pos);
        const tRect = VW.getFootprintRect(entCell.x, entCell.z, 1);
        const entDist = Math.max(1, getStepDistXZ(pos.x, pos.z, stats.wRank, entCell.x, entCell.z, 1));
        const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rot8);
        const label = f.isPlacedSpring ? '湧き水' : `${f.name}の入口`;
        found.push({ dist: entDist, text: `${rel}${entDist}歩先に${label}` });
      });
    }

    if (wantCategory === 'any' || wantCategory === 'pickup') {
      (VW.items || []).forEach(it => {
        if (!it || it.count <= 0) return;
        const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1);
        if (dist <= 1 || dist > 15) return;
        if (!VW.hasLineOfSight(pos.x, eyeY, pos.z, it.x, it.y + 0.8, it.z, stats.wRank, 1)) return;
        const tRect = VW.getFootprintRect(it.x, it.z, 1);
        const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rot8);
        const name = (ITEM_TAGS[it.id] && ITEM_TAGS[it.id].name) || it.id;
        found.push({ dist, text: `${rel}${dist}歩先に${name}` });
      });
    }

    if (!found.length) return '';
    found.sort((a, b) => a.dist - b.dist);
    return `（${found[0].text}がある。近づくにはmoveが必要）`;
  }

  // ==========================================================================
  // 【対象ごとの5パターン選択肢生成（#1 空き地方向明示 / #4 宝箱運搬・自動閉蓋 / #5 退室1ターン）】
  // ==========================================================================
  function getContextualOptionSets() {
    const VW = window.VoxelWorld;
    const stats = getBodyStats();
    const pos = getRobotPos();
    const rotY = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const selfRect = VW ? VW.getFootprintRect(pos.x, pos.z, stats.wRank) : { centerWX: 0, centerWZ: 0 };
    const confirmed = AE.state.confirmedFacilities || {};
    const knowExchange = Boolean(confirmed.exchange || AE.state.signRead);
    const knowStorage  = Boolean(confirmed.storage  || AE.state.signRead);
    const diggableRel = findFirstDiggableSoilRelDir(pos, rotY, pos.y < 0);
    const lowerStepRel = findFirstLowerStepRelDir(pos, rotY);
    const emptyGroundRel = findFirstEmptyGroundRelDir(pos, rotY, stats);
    const sets = [];

    if (!VW) return sets;

    // #4 空の宝箱を両手で抱えて運んでいる間は、運搬専用選択肢を優先表示
    if (AE.state.carriedChest) {
      const dropHint = emptyGroundRel
        ? `①${emptyGroundRel}の空き地へ宝箱を下ろす(place / dir:${emptyGroundRel} / target:宝箱)`
        : '①宝箱を下ろせる空き地へ移動する(move)';
      const stepDownHint = lowerStepRel
        ? `③${lowerStepRel}の1段低い段差へ抱えたまま下りる(move / dir:${lowerStepRel} / n:1)`
        : '③周囲を見渡して置き場所を探す(posture / target:観察)';
      sets.push({
        subject: '両手で抱えている空の宝箱',
        options: [
          dropHint,
          '②平らな道を歩いて別の場所へ運ぶ(move)',
          stepDownHint,
          '④別の方向へ運んでみる(move)',
          '⑤その場で周囲を見渡す(posture / target:観察)'
        ]
      });
      return sets;
    }

    const buildGroundSet = () => {
      const isUnder = pos.y < 0;
      const digChoice = diggableRel
        ? (isUnder
          ? `①周囲8マスの(土)を掘ってさらに深く・広くする(dig / 例:dir:${diggableRel})`
          : `①周囲8マスの(土)から好きな方向を掘る(dig / 例:dir:${diggableRel})`)
        : '①掘れる土を探して別の場所へ移動する(move)';
      const secondOpt = lowerStepRel
        ? `②${lowerStepRel}の1段低い穴へ降りて下層を掘る(move / dir:${lowerStepRel} / n:1)`
        : '②まだ見ていない方向へ移動して探索する(move)';
      const thirdOpt = lowerStepRel
        ? '③別の方向へ移動して探索する(move)'
        : '③周囲を見渡して観察する(posture / target:観察)';
      return {
        subject: isUnder ? '穴の中の地面と壁' : '周囲の地面と穴',
        options: [
          digChoice,
          secondOpt,
          thirdOpt,
          '④気ままに遊ぶ(play)',
          '⑤ひと休みする(rest)'
        ]
      };
    };

    const insideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld) {
      const exits = getAvailableBuildingExitRels(pos, rotY);
      const exitRel = exits.frontExits[0] || '前';
      const exitDirHint = `${exitRel}の出口から外へ1歩出る(move / dir:${exitRel} / n:1)`;

      if (insideBld.id === 'exchange') {
        const depSoil = AE.state.exchangeSoilDeposited || 0;
        const heldSoil = countBagItem('soil');
        const heldGem = countBagItem('gem');
        const needSoil = insideBld.needSoil || 5;
        const canExchangeNow = (heldSoil + depSoil >= needSoil) || (heldGem >= 1);
        const canDepositSoil = !canExchangeNow && heldSoil > 0;

        let exchangeOpts;
        if (canExchangeNow) {
          exchangeOpts = [
            '①持ち込んだ土や宝石を水・おにぎり・湧き水と交換する(interact)',
            `②${exitDirHint}`,
            '③持ち物を飲食する(eat/drink)',
            '④室内でひと休みする(rest)',
            '⑤室内の様子を観察する(posture / target:観察)'
          ];
        } else if (canDepositSoil) {
          exchangeOpts = [
            '①持っている土を交換所へ預ける(interact)',
            `②${exitDirHint}`,
            '③持ち物を飲食する(eat/drink)',
            '④室内でひと休みする(rest)',
            '⑤室内で気ままに遊ぶ(play)'
          ];
        } else {
          exchangeOpts = [
            `①${exitDirHint}`,
            '②持ち物を飲食する(eat/drink)',
            '③室内でひと休みする(rest)',
            '④室内で気ままに遊ぶ(play)',
            '⑤持ち物や周囲を観察する(posture / target:観察)'
          ];
        }
        sets.push({ subject: '交換所の中', options: exchangeOpts });
      } else if (insideBld.id === 'storage') {
        const bagMapInSt = getBagCountsMap();
        const storableOrder = ['soil', 'seed', 'gem', 'flower', 'stone', 'wood', 'oil', 'grass', 'onigiri', 'water_bottle'];
        const heldStorable = storableOrder.filter(id => (bagMapInSt[id] || 0) > 0 && hasTag(id, '保管できる'));
        let putOpt;
        if (heldStorable.length >= 2) {
          const nonFood = heldStorable.filter(id => id !== 'onigiri' && id !== 'water_bottle');
          const sampleNames = (nonFood.length >= 2 ? nonFood : heldStorable).slice(0, 3).map(id => ITEM_TAGS[id]?.name || id).join('・');
          putOpt = `①持ち物を複数まとめて一気に預ける(place / target:${sampleNames} または すべて)`;
        } else if (heldStorable.length === 1) {
          const id = heldStorable[0];
          putOpt = `①持ち物の${ITEM_TAGS[id]?.name || id}をまとめて預ける(place / target:${ITEM_TAGS[id]?.name || id} / n:${Math.min(99, bagMapInSt[id])})`;
        } else {
          putOpt = '①持ち物をまとめて預ける(place / target:すべて)';
        }

        const stObj = AE.state.storage || {};
        const stKeys = Object.keys(stObj).filter(k => (stObj[k] || 0) > 0);
        let takeOpt;
        if (stKeys.length >= 2) {
          const sampleTake = stKeys.slice(0, 3).map(k => ITEM_TAGS[k]?.name || k).join('・');
          takeOpt = `②預けた物を複数まとめて一気に取り出す(interact / target:取り出す ${sampleTake} または すべて)`;
        } else if (stKeys.length === 1) {
          const k = stKeys[0];
          takeOpt = `②預けた${ITEM_TAGS[k]?.name || k}をまとめて取り出す(interact / target:取り出す ${ITEM_TAGS[k]?.name || k} / n:${Math.min(99, stObj[k])})`;
        } else {
          takeOpt = '②預けた物をまとめて取り出す(interact / target:取り出す すべて)';
        }

        sets.push({
          subject: '保管庫の中',
          options: [
            putOpt,
            takeOpt,
            '③保管庫の中身を確認する(interact)',
            `④${exitDirHint}`,
            '⑤室内でひと休みする(rest)'
          ]
        });
      }
    } else if (!AE.state.inWater) {
      const adjChests = (typeof VW.findAdjacentChests6 === 'function')
        ? VW.findAdjacentChests6(pos.x, pos.y, pos.z).filter(isChestVisibleExposed)
        : [];
      if (adjChests.length > 0) {
        const ch = adjChests[0];
        const tRect = VW.getFootprintRect(ch.x, ch.z, 1);
        const dy = ch.y - pos.y;
        const chDir = dy > 0 ? '上' : (dy < 0 ? '下' : worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY));
        const loot = getChestLootList(ch);
        const bagMapChest = getBagCountsMap();
        const samplePutId = ['seed', 'soil', 'gem', 'onigiri', 'water_bottle'].find(id => (bagMapChest[id] || 0) > 0);
        const samplePutName = samplePutId ? (ITEM_TAGS[samplePutId]?.name || samplePutId) : '';

        if (!ch.opened && !ch.inspected) {
          sets.push({
            subject: `${chDir}の宝箱(閉)`,
            options: [
              `①開けて中身を見る(interact / dir:${chDir})`,
              `②宝箱の上へよじ登る(move / dir:${chDir} / n:1)`,
              `③様子を観察する(posture / dir:${chDir} / target:観察)`,
              '④今は開けず別の場所へ移動する(move)',
              '⑤近くで気ままに遊ぶ(play)'
            ]
          });
        } else if (ch.opened && loot.length > 0) {
          const takeTarget = loot.length >= 2 ? 'すべて' : (ITEM_TAGS[loot[0].id]?.name || loot[0].id);
          const putInOpt = samplePutName
            ? `②宝箱の中に${samplePutName}を入れる(place / dir:${chDir} / target:宝箱へ${samplePutName})`
            : '②そのままにして別の場所へ移動する(move)';
          sets.push({
            subject: `${chDir}の宝箱(開・中に${getChestLootSummaryJa(ch)})`,
            options: [
              `①中の${loot.length >= 2 ? '持ち物を一気に' : takeTarget + 'を'}取り出す(pickup / target:${takeTarget})`,
              putInOpt,
              `③もう一度中身を見る(interact / dir:${chDir})`,
              '④別の場所へ移動する(move)',
              '⑤ひと休みする(rest)'
            ]
          });
        } else if (ch.opened && loot.length === 0) {
          const putInOpt = samplePutName
            ? `①宝箱の中に${samplePutName}を入れる(place / dir:${chDir} / target:宝箱へ${samplePutName})`
            : '①別の場所へ移動して探索する(move)';
          const digOpt = diggableRel
            ? `④周囲8マスの(土)を掘る(dig / 例:dir:${diggableRel})`
            : '④周囲を見渡す(posture / target:観察)';
          sets.push({
            subject: `${chDir}の空の宝箱(開)`,
            options: [
              putInOpt,
              `②空の宝箱を両手で抱えて持ち上げる(pickup / dir:${chDir} / target:宝箱)`,
              '③別の場所へ移動して探索する(move)',
              digOpt,
              '⑤ひと休みする(rest)'
            ]
          });
        } else if (!ch.opened && ch.inspected && loot.length === 0) {
          const digOpt = diggableRel
            ? `④周囲8マスの(土)を掘る(dig / 例:dir:${diggableRel})`
            : '④周囲を見渡す(posture / target:観察)';
          sets.push({
            subject: `${chDir}の空の宝箱(閉)`,
            options: [
              `①空の宝箱を両手で抱えて持ち上げる(pickup / dir:${chDir} / target:宝箱)`,
              `②宝箱の上へよじ登る(move / dir:${chDir} / n:1)`,
              `③蓋を開けて中に物をしまう準備をする(interact / dir:${chDir})`,
              digOpt,
              '⑤別の場所へ移動して探索する(move)'
            ]
          });
        } else {
          sets.push({
            subject: `${chDir}の${formatChestLabel(ch)}`,
            options: [
              `①蓋を開けて中身を見る(interact / dir:${chDir})`,
              `②宝箱の上へよじ登る(move / dir:${chDir} / n:1)`,
              '③別の場所へ移動して探索する(move)',
              diggableRel ? `④周囲8マスの(土)を掘る(dig / 例:dir:${diggableRel})` : '④周囲を見渡す(posture / target:観察)',
              '⑤ひと休みする(rest)'
            ]
          });
        }
      }

      if (Array.isArray(VW.BUILDINGS)) {
        const doorBld = VW.BUILDINGS.find(b => b && !b.fallenOut && (
          VW.isAtBuildingEntrance(pos.x, pos.y, pos.z, b)
          || (typeof VW.isAtBuildingDiagonalEntrance === 'function' && VW.isAtBuildingDiagonalEntrance(pos.x, pos.y, pos.z, b))
        ));
        if (doorBld) {
          const tRect = VW.getFootprintRect(doorBld.x, doorBld.z, 1);
          const dRel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
          const isDiagEntry = !VW.isAtBuildingEntrance(pos.x, pos.y, pos.z, doorBld);
          const climbTxt = (doorBld.y > pos.y) ? '入口をよじ登って' : (isDiagEntry ? '斜めからそのまま' : '');
          const enterOpt = `①${climbTxt}${doorBld.name}の中へ入る(move / dir:${dRel} / n:1)`;
          const digOrStepOpt = diggableRel
            ? `③周囲8マスの(土)を掘る(dig / 例:dir:${diggableRel})`
            : (lowerStepRel
              ? `③${lowerStepRel}の1段低い穴へ降りて下層を掘る(move / dir:${lowerStepRel} / n:1)`
              : `③${doorBld.name}を観察する(posture / dir:${dRel} / target:観察)`);
          sets.push({
            subject: `${dRel}の${doorBld.name}の入口`,
            options: [
              enterOpt,
              `②様子を確かめる(posture / dir:${dRel} / target:観察)`,
              digOrStepOpt,
              '④入らず別の場所へ移動して探索する(move)',
              '⑤近くで遊ぶ(play)'
            ]
          });
        }
      }

      const signPos = findReachableSign(pos, stats);
      if (signPos) {
        const tRect = VW.getFootprintRect(signPos.x, signPos.z, 1);
        const sRel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
        sets.push({
          subject: `${sRel}の木の本(文字の板)`,
          options: [
            `①書かれた文字を読む(interact / dir:${sRel})`,
            `②板を観察する(posture / dir:${sRel} / target:観察)`,
            '③読まずに別の場所へ移動する(move)',
            diggableRel ? `④周囲8マスの(土)を掘る(dig / 例:dir:${diggableRel})` : '④別の方向へ移動する(move)',
            '⑤近くで遊ぶ(play)'
          ]
        });
      }

      if (sets.length === 0) {
        sets.push(buildGroundSet());
      } else if (sets.length === 1 && (pos.y < 0 || lowerStepRel)) {
        sets.push(buildGroundSet());
      }
    }

    const remainSlots = Math.max(0, 2 - sets.length);
    if (remainSlots > 0) {
      const bagMap = getBagCountsMap();
      const itemPriority = ['seed', 'spring_item', 'gem', 'soil', 'onigiri', 'water_bottle', 'flower', 'stone', 'wood', 'oil', 'grass'];
      const heldIds = itemPriority.filter(id => (bagMap[id] || 0) > 0);
      const altStoreOrExplore = knowStorage
        ? '保管庫へまとめてしまう(place / target:すべて ※保管庫内)'
        : '周囲を見渡して使い道を探す(posture / target:観察)';

      // #1 隣の空き地方向を明示して宝箱方向への誤置きを防ぐ
      const groundPlaceLabel = (name) => emptyGroundRel
        ? `${emptyGroundRel}の空き地へ置く(place / dir:${emptyGroundRel} / target:${name})`
        : `別の空き地を探して移動する(move)`;
      const soilPlaceLabel = (name) => emptyGroundRel
        ? `${emptyGroundRel}の空き地や凹みへ積む(place / dir:${emptyGroundRel} / target:${name})`
        : `別の空き地を探して移動する(move)`;

      heldIds.slice(0, remainSlots).forEach(id => {
        const name = ITEM_TAGS[id]?.name || id;
        if (id === 'seed') {
          sets.push({
            subject: `持ち物の${name}`,
            options: [
              `①${groundPlaceLabel(name)}`,
              '②持ったまま別の場所へ運ぶ(move)',
              `③遠くや凹みへ投げる(throw / target:${name})`,
              `④食べられるか試す(eat / target:${name})`,
              `⑤${altStoreOrExplore}`
            ]
          });
        } else if (id === 'onigiri') {
          sets.push({
            subject: `持ち物の${name}`,
            options: [
              `①お腹が空いたら食べて満腹度を回復する(eat / target:${name})`,
              '②非常食として持ったまま移動する(move)',
              `③${groundPlaceLabel(name)}`,
              `④遠くや凹みへ投げる(throw / target:${name})`,
              `⑤${altStoreOrExplore}`
            ]
          });
        } else if (id === 'water_bottle') {
          sets.push({
            subject: `持ち物の${name}`,
            options: [
              `①飲んで水分を回復する(drink / target:${name})`,
              '②持ったまま別の場所へ移動する(move)',
              `③${groundPlaceLabel(name)}`,
              `④遠くや凹みへ投げる(throw / target:${name})`,
              `⑤${altStoreOrExplore}`
            ]
          });
        } else if (id === 'soil') {
          sets.push({
            subject: `持ち物の${name}`,
            options: [
              `①${soilPlaceLabel(name)}`,
              knowExchange ? '②交換所へ持ち込んで水やおにぎりと交換する(interact ※交換所内)' : '②使い道を探して移動する(move)',
              '③持ったまま別の場所へ運ぶ(move)',
              `④遠くや凹みへ投げ捨てる(throw / target:${name})`,
              `⑤${altStoreOrExplore}`
            ]
          });
        } else if (id === 'gem') {
          sets.push({
            subject: `持ち物の${name}`,
            options: [
              knowExchange ? '①交換所へ持ち込んで湧き水のもとと交換する(interact ※交換所内)' : '①使い道を探して移動する(move)',
              '②大切に持ったまま移動する(move)',
              `③${groundPlaceLabel(name)}`,
              `④遠くへ投げる(throw / target:${name})`,
              `⑤${altStoreOrExplore}`
            ]
          });
        } else if (id === 'spring_item') {
          sets.push({
            subject: `持ち物の${name}`,
            options: [
              `①${emptyGroundRel ? `${emptyGroundRel}の平らな地面に設置する(place / dir:${emptyGroundRel} / target:${name})` : '設置できる平らな地面へ移動する(move)'}`,
              '②設置場所を探して移動する(move)',
              '③周囲を見渡す(posture / target:観察)',
              `④${altStoreOrExplore}`,
              '⑤ひと休みする(rest)'
            ]
          });
        } else {
          sets.push({
            subject: `持ち物の${name}`,
            options: [
              `①${groundPlaceLabel(name)}`,
              '②持ったまま別の場所へ運ぶ(move)',
              `③遠くや凹みへ投げる(throw / target:${name})`,
              '④周囲を見渡す(posture / target:観察)',
              `⑤${altStoreOrExplore}`
            ]
          });
        }
      });
    }

    return sets.slice(0, 2);
  }

  // ==========================================================================
  // 【360°相対視界＆接触感覚（完全8方向・建物1歩退室・宝箱運搬＆よじ登り表示）】
  // ==========================================================================
  function getRelativeSurroundings() {
    const VW = window.VoxelWorld;
    const stats = getBodyStats();
    const pos = getRobotPos();
    const rotY = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const eyeY = pos.y + Math.max(0.9, stats.bodyHeight * 0.78);
    const selfRect = VW ? VW.getFootprintRect(pos.x, pos.z, stats.wRank) : { centerWX: 0, centerWZ: 0 };

    if (!VW) {
      return {
        reachable: [],
        distant: [],
        visible: [],
        adjacentText: '前:平ら(土) / 右前:平ら(土) / 右:平ら(土) / 右後:平ら(土) / 後:平ら(土) / 左後:平ら(土) / 左:平ら(土) / 左前:平ら(土) / 上:空 / 下:地面',
        drops: []
      };
    }

    const insideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld) {
      if (!AE.state.confirmedFacilities) AE.state.confirmedFacilities = {};
      AE.state.confirmedFacilities[insideBld.id] = true;

      const reachable = [];
      if (insideBld.id === 'exchange') {
        const dep = AE.state.exchangeSoilDeposited || 0;
        const need = insideBld.needSoil || 5;
        reachable.push(`室内:交換所(預け土:${dep}/${need}・外で集めた土×${need}を持ち込みinteractで水かおにぎり、宝石×1で湧き水と交換)`);
      } else if (insideBld.id === 'storage') {
        reachable.push(`室内:保管庫(中身:${getStorageSummaryJa()}・placeで複数種類や「すべて」を一気に預け入れ、interact/target:取り出すで一気に取り出し可)`);
      } else {
        reachable.push(`室内:${insideBld.name}`);
      }

      // 外にある既知施設（外へ1歩出てから次のターンで向かう）
      const distantFromInside = [];
      VW.getVitalFacilities().forEach(f => {
        if (!f || f.id === insideBld.id || f.fallenOut) return;
        const entCell = f.isPlacedSpring ? { x: f.x, z: f.z } : getBuildingEntranceCell(f, pos);
        const entRect = VW.getFootprintRect(entCell.x, entCell.z, 1);
        const entRel = worldVecToRelativeDir(entRect.centerWX - selfRect.centerWX, entRect.centerWZ - selfRect.centerWZ, rotY);
        const approxSteps = Math.max(2, getStepDistXZ(pos.x, pos.z, stats.wRank, entCell.x, entCell.z, 1) + (f.isPlacedSpring ? 0 : 1));
        const label = f.isPlacedSpring ? '湧き水' : (f.name || '建物');
        distantFromInside.push(`${entRel}(${formatStepDistance(approxSteps)}):${label}`);
      });

      // #5 室内からは正面出口のみ1歩で退室（1ターン消費）
      const adjLabels = [];
      HORIZ_REL_DIRS_8.forEach(rel => {
        const wd = relativeDirToWorldDir(rel, rotY);
        const exRes = canExitBuildingStep(pos.x, pos.y, pos.z, pos.x + wd.dx, pos.z + wd.dz);
        if (exRes.ok) {
          adjLabels.push(`${rel}:出口のドア(moveで外へ1歩出る)`);
        } else {
          adjLabels.push(`${rel}:室内の壁`);
        }
      });
      ['上', '下'].forEach(rel => {
        const wd = relativeDirToWorldDir(rel, rotY);
        const nx = pos.x + wd.dx, ny = pos.y + wd.dy, nz = pos.z + wd.dz;
        if (VW.canExitBuildingTo(pos.x, pos.y, pos.z, nx, ny, nz) && !VW.isSolid(nx, ny, nz)) {
          adjLabels.push(`${rel}:出口(moveで外へ)`);
        } else {
          adjLabels.push(`${rel}:室内の壁`);
        }
      });

      return {
        reachable,
        distant: distantFromInside.slice(0, 6),
        visible: [...reachable, ...distantFromInside].slice(0, 8),
        adjacentText: adjLabels.join(' / '),
        drops: []
      };
    }

    const reachable = [];
    const distant = [];

    if (AE.state.carriedChest) {
      reachable.push('両手:空の宝箱を抱えている(平らな歩行・下り・place/target:宝箱で下ろすのみ可)');
    }

    VW.getVitalFacilities().forEach(f => {
      const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, f.x, f.z, f.wRank);
      const dy = f.floorY - pos.y;
      const heightTag = dy >= 3 ? '(高い所)' : (dy <= -3 ? '(低い所)' : '');

      let inSight = false;
      if (dist <= 1 && Math.abs(pos.y - f.floorY) <= stats.hRank + 2) inSight = true;
      else if (VW.hasLineOfSight(pos.x, eyeY, pos.z, f.x, f.eyeTargetY, f.z, stats.wRank, f.wRank)) inSight = true;
      if (!inSight) return;

      if (f.isPlacedSpring) {
        const tRect = VW.getFootprintRect(f.x, f.z, f.wRank);
        const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
        if (!AE.state.inWater && dist <= 1 && Math.abs(dy) <= stats.hRank) {
          reachable.push(`${relDir}:湧き水(drinkで飲める)`);
        } else {
          distant.push(`${relDir}(${formatStepDistance(dist)})${heightTag}:湧き水`);
        }
        return;
      }

      const atFrontDoor = !AE.state.inWater && VW.isAtBuildingEntrance(pos.x, pos.y, pos.z, f);
      const atDiagDoor = !AE.state.inWater && !atFrontDoor
        && typeof VW.isAtBuildingDiagonalEntrance === 'function'
        && VW.isAtBuildingDiagonalEntrance(pos.x, pos.y, pos.z, f);

      if (atFrontDoor || atDiagDoor) {
        const tRect = VW.getFootprintRect(f.x, f.z, f.wRank);
        const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
        const climbNote = (f.floorY > pos.y)
          ? 'moveでよじ登って中に入れる'
          : (atDiagDoor ? '斜めへmoveですぐ中に入れる' : 'moveで中に入れる');
        reachable.push(`${relDir}:${f.name}のドア(${climbNote})`);
      } else {
        const bName = f.name || '建物';
        const entCell = getBuildingEntranceCell(f, pos);
        const entRect = VW.getFootprintRect(entCell.x, entCell.z, 1);
        const entRel = worldVecToRelativeDir(entRect.centerWX - selfRect.centerWX, entRect.centerWZ - selfRect.centerWZ, rotY);
        const entDist = Math.max(1, getStepDistXZ(pos.x, pos.z, stats.wRank, entCell.x, entCell.z, 1));
        if (dist <= 1) {
          distant.push(`${entRel}(${formatStepDistance(entDist)})${heightTag}:${bName}の入口前(いまは壁側)`);
        } else {
          distant.push(`${entRel}(${formatStepDistance(entDist)})${heightTag}:${bName}`);
        }
      }
    });

    (VW.getChests ? VW.getChests() : []).forEach(ch => {
      if (!ch || !isChestVisibleExposed(ch)) return;
      const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, ch.x, ch.z, 1);
      const tRect = VW.getFootprintRect(ch.x, ch.z, 1);
      const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      const dy = ch.y - pos.y;
      const heightTag = dy >= 3 ? '(高い所)' : (dy <= -3 ? '(低い所)' : '');
      const adj6 = !AE.state.inWater && VW.isFaceAdjacent6(pos.x, pos.y, pos.z, ch.x, ch.y, ch.z);
      const isDiag = !adj6 && Math.abs(ch.x - pos.x) <= 1 && Math.abs(ch.y - pos.y) <= 1 && Math.abs(ch.z - pos.z) <= 1;

      if (adj6) {
        const posTag = (dy > 0) ? '上' : (dy < 0 ? '下' : relDir);
        const loot = getChestLootList(ch);
        let hint;
        if (!ch.opened && !ch.inspected) hint = 'interactで開けて中身を見る・moveで上へよじ登れる';
        else if (ch.opened && loot.length > 0) hint = 'pickupで取り出せる・出し入れ後に自動で閉まる';
        else if (ch.opened && loot.length === 0) hint = '空っぽ・place/target:宝箱へ●●で収納可・pickup/target:宝箱で運べる';
        else if (!ch.opened && ch.inspected && loot.length === 0) hint = '空っぽ・pickup/target:宝箱で抱えて運べる・interactで開け直せる';
        else hint = 'interactで開けて中身を見る';
        reachable.push(`${posTag}:${formatChestLabel(ch)}(${hint})`);
        return;
      }

      if (isKnownEmptyChest(ch)) return;

      const canSee = VW.hasLineOfSight(pos.x, eyeY, pos.z, ch.x, ch.y + 0.5, ch.z, stats.wRank, 1);
      if (!canSee) return;

      const dLabel = isDiag ? '斜め・正面へ移動が必要' : formatStepDistance(dist);
      distant.push(`${relDir}(${dLabel})${heightTag}:${formatChestLabel(ch)}`);
    });

    const signPos = (typeof VW.getSignPos === 'function') ? VW.getSignPos() : null;
    if (signPos) {
      const sDist = getStepDistXZ(pos.x, pos.z, stats.wRank, signPos.x, signPos.z, 1);
      const tRect = VW.getFootprintRect(signPos.x, signPos.z, 1);
      const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      const dy = signPos.y - pos.y;
      const heightTag = dy >= 3 ? '(高い所)' : (dy <= -3 ? '(低い所)' : '');
      if (!AE.state.inWater && sDist <= 1 && Math.abs(dy) <= stats.hRank) {
        reachable.push(`${relDir}:文字が書かれた木の板(interactで読める)`);
      } else if (VW.hasLineOfSight(pos.x, eyeY, pos.z, signPos.x, signPos.y + 0.6, signPos.z, stats.wRank, 1)) {
        distant.push(`${relDir}(${formatStepDistance(sDist)})${heightTag}:木の板`);
      }
    }

    const drops = [];
    const seenDrop = new Set();
    (VW.items || []).forEach(it => {
      if (!it || it.count <= 0) return;
      const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1);
      if (dist > 18) return;
      if (dist > 1 && !VW.hasLineOfSight(pos.x, eyeY, pos.z, it.x, it.y + 0.8, it.z, stats.wRank, 1)) return;
      const key = `${it.id}|${it.x},${it.y},${it.z}`;
      if (seenDrop.has(key)) return;
      seenDrop.add(key);
      const tRect = VW.getFootprintRect(it.x, it.z, 1);
      const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      const meta = ITEM_TAGS[it.id] || { name: it.id };
      const qtyTxt = it.count > 1 ? `×${it.count}` : '';
      if (!AE.state.inWater && dist <= 1 && Math.abs(it.y - pos.y) <= stats.hRank + 1) {
        reachable.push(`${relDir}:${meta.name}${qtyTxt}(pickupで拾える)`);
      } else {
        distant.push(`${relDir}(${formatStepDistance(dist)}):落ちている${meta.name}${qtyTxt}`);
      }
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
    if (!AE.state.inWater && looseNear > 0) {
      reachable.push(`足元:崩れた土×${looseNear}(pickupで拾える)`);
      drops.unshift(`足元(目の前):崩れた土×${looseNear}`);
    }

    const adjLabels = [];
    HORIZ_REL_DIRS_8.forEach(rel => {
      const wd = relativeDirToWorldDir(rel, rotY);
      const tx = pos.x + wd.dx, tz = pos.z + wd.dz;
      const digSoilTag = canDigSoilInDirection(pos, wd.dx, wd.dz, 0) ? '(土)' : '';

      if (VW.isWaterfallXZ(tx, tz)) { adjLabels.push(`${rel}:滝`); return; }
      if (VW.isSeaXZ(tx, tz)) { adjLabels.push(`${rel}:海`); return; }

      const enterableBld = !AE.state.inWater ? VW.canEnterBuildingFrom(pos.x, pos.y, pos.z, tx, pos.y, tz) : null;
      if (enterableBld) {
        if (enterableBld.y > pos.y) {
          adjLabels.push(`${rel}:${enterableBld.name}のドア(1段上・よじ登り可)${digSoilTag}`);
        } else {
          adjLabels.push(`${rel}:${enterableBld.name}のドア`);
        }
        return;
      }

      if (VW.isSolid(tx, pos.y, tz)) {
        if (VW.isSignBlock && VW.isSignBlock(tx, pos.y, tz)) { adjLabels.push(`${rel}:文字の板`); return; }
        if (VW.isChestBlock && VW.isChestBlock(tx, pos.y, tz)) {
          const ch = VW.getChestAt(tx, pos.y, tz);
          if (ch && isChestVisibleExposed(ch)) {
            const climbTag = (!AE.state.carriedChest && !VW.isSolid(tx, pos.y + 1, tz)) ? '(よじ登り可)' : '';
            adjLabels.push(`${rel}:${formatChestLabel(ch)}${climbTag}`);
            return;
          }
        }
        if (VW.isBuilding(tx, pos.y, tz)) {
          const bld = VW.getBuildingAt(tx, pos.y, tz);
          adjLabels.push(`${rel}:${bld ? bld.name : '建物'}の壁`);
          return;
        }
        if (VW.isSpringBlock(tx, pos.y, tz)) { adjLabels.push(`${rel}:湧き水`); return; }
        const hDiff = measureWallHeightAbove(tx, pos.y, tz);
        adjLabels.push(`${rel}:段差+${hDiff}${digSoilTag}`);
        return;
      }

      const floorY = VW.findFloorBelowCell(tx, pos.y + 1, tz);
      if (floorY < VW.CONST.MIN_Y) {
        adjLabels.push(`${rel}:底の見えない穴`);
        return;
      }
      const diff = floorY - pos.y;
      if (VW.isBuilding(tx, floorY - 1, tz)) {
        const bld = VW.getBuildingAt(tx, floorY - 1, tz);
        adjLabels.push(`${rel}:${bld ? bld.name : '建物'}の屋根(${diff})`);
        return;
      }
      if (VW.isChestBlock && VW.isChestBlock(tx, floorY - 1, tz)) {
        const ch = VW.getChestAt(tx, floorY - 1, tz);
        if (ch && isChestVisibleExposed(ch)) {
          adjLabels.push(`${rel}:${formatChestLabel(ch)}の上(${diff})`);
          return;
        }
      }
      if (VW.isSpringBlock(tx, floorY - 1, tz)) { adjLabels.push(`${rel}:湧き水`); return; }
      if (diff === 0) adjLabels.push(`${rel}:平ら${digSoilTag}`);
      else if (diff > 0) adjLabels.push(`${rel}:段差+${diff}${digSoilTag}`);
      else adjLabels.push(`${rel}:低い(${diff})`);
    });

    if (AE.state.inWater) {
      const upTxt = (AE.state.diveDepth || 0) > 0 ? '水中(上に水面)' : '空';
      adjLabels.push(`上:${upTxt}`, '下:海の中');
    } else {
      const upChest = VW.getChestAt ? VW.getChestAt(pos.x, pos.y + 1, pos.z) : null;
      const downChest = VW.getChestAt ? VW.getChestAt(pos.x, pos.y - 1, pos.z) : null;
      const clear = VW.getCeilingClearance(pos.x, pos.y, pos.z, stats.wRank);
      const upTxt = (upChest && isChestVisibleExposed(upChest))
        ? formatChestLabel(upChest)
        : (clear >= 8 ? '空' : (clear <= stats.bodyHeight ? 'すぐ上に天井' : `上に天井(${clear})`));
      const underTxt = (downChest && isChestVisibleExposed(downChest))
        ? formatChestLabel(downChest)
        : (VW.isOnBuildingRoof(pos.x, pos.y, pos.z, stats.wRank) ? '建物の屋根' : '地面');
      adjLabels.push(`上:${upTxt}`, `下:${underTxt}`);
    }

    if (!AE.state.inWater) {
      const seaDirs = [];
      ['前', '右', '左', '後'].forEach(rel => {
        const wd = relativeDirToWorldDir(rel, rotY);
        for (let d = 2; d <= 14; d += 2) {
          const sx = pos.x + wd.dx * d, sz = pos.z + wd.dz * d;
          if (VW.isSeaXZ(sx, sz)) {
            if (VW.hasLineOfSight(pos.x, eyeY, pos.z, sx, VW.CONST.SEA_SURFACE_Y + 1, sz, stats.wRank, 1)) seaDirs.push(rel);
            break;
          }
          if (!VW.isLandXZ(sx, sz)) break;
        }
      });
      if (seaDirs.length) distant.push(`${seaDirs.join('・')}の先:海`);
    } else {
      const landDirs = [];
      HORIZ_REL_DIRS_8.forEach(rel => {
        const wd = relativeDirToWorldDir(rel, rotY);
        for (let d = 1; d <= 14; d++) {
          const sx = pos.x + wd.dx * d, sz = pos.z + wd.dz * d;
          if (VW.isLandXZ(sx, sz)) {
            landDirs.push(d <= 1 ? `${rel}(目の前):島の岸` : `${rel}の先:島の岸`);
            break;
          }
        }
      });
      if (landDirs.length) distant.push(...landDirs.slice(0, 3));
    }

    const rSlice = reachable.slice(0, 6);
    const dSlice = distant.slice(0, 8);
    return {
      reachable: rSlice,
      distant: dSlice,
      visible: [...rSlice, ...dSlice].slice(0, 8),
      adjacentText: adjLabels.join(' / '),
      drops: drops.slice(0, 6)
    };
  }

  // --- #3 斜め移動統一ルール（土・建物・宝箱・看板すべて：わき2マスの両方塞がり時のみ不可／片側空きならよけて進める） ---
  function checkMidAirBlockAt(tx, tz, probeY) {
    const VW = window.VoxelWorld;
    const yCheck = Math.floor(probeY);
    if (!VW.isLandXZ(tx, tz)) return false;
    return VW.isSolid(tx, yCheck, tz);
  }

  function isSingleCornerCellBlocked(cx, cz, curY, destY) {
    const VW = window.VoxelWorld;
    if (VW.isWaterfallXZ(cx, cz)) return true;
    if (!VW.isLandXZ(cx, cz)) return false;
    const topY = Math.max(curY, destY);

    if (VW.isBuilding(cx, curY, cz) || VW.isBuilding(cx, destY, cz)) return true;
    if (VW.isChestBlock && (VW.isChestBlock(cx, curY, cz) || VW.isChestBlock(cx, destY, cz))) return true;
    if (VW.isSignBlock && (VW.isSignBlock(cx, curY, cz) || VW.isSignBlock(cx, destY, cz))) return true;

    if (destY <= curY) {
      return VW.isSolid(cx, curY, cz);
    }
    return VW.isSolid(cx, topY, cz);
  }

  function analyzeDiagonalCorners(curX, curZ, nextX, nextZ, curY, destY) {
    if (curX === nextX || curZ === nextZ) {
      return { blocked: false, dodgeCell: null };
    }
    const c1 = { x: nextX, z: curZ };
    const c2 = { x: curX,  z: nextZ };
    const b1 = isSingleCornerCellBlocked(c1.x, c1.z, curY, destY);
    const b2 = isSingleCornerCellBlocked(c2.x, c2.z, curY, destY);

    if (b1 && b2) return { blocked: true, dodgeCell: null };
    if (b1 && !b2) return { blocked: false, dodgeCell: c2 };
    if (!b1 && b2) return { blocked: false, dodgeCell: c1 };
    return { blocked: false, dodgeCell: null };
  }

  function isDiagonalCornerBlocked(curX, curZ, nextX, nextZ, curY, destY) {
    return analyzeDiagonalCorners(curX, curZ, nextX, nextZ, curY, destY).blocked;
  }

  function evaluateStepTarget(curX, curZ, nextX, nextZ, curY, curPosture, stats, extraClimb = 0, simInWater = null) {
    const VW = window.VoxelWorld;
    const inWaterNow = (simInWater !== null) ? Boolean(simInWater) : Boolean(AE.state.inWater);
    const carryingChest = Boolean(AE.state.carriedChest);
    const isDiagonal = (curX !== nextX && curZ !== nextZ);

    // #5 建物内からの退室（正面出口1歩のみ許可・1ターン消費）
    const curInsideBld = !inWaterNow ? VW.getBuildingAt(curX, curY, curZ) : null;
    if (curInsideBld) {
      const exitCheck = canExitBuildingStep(curX, curY, curZ, nextX, nextZ);
      if (!exitCheck.ok) {
        return {
          ok: false,
          reason: exitCheck.blockedOuter
            ? '出口の外側に障害物があって出られなかった'
            : `${curInsideBld.name}の壁にぶつかって外へ出られなかった（正面の出口方向へ1歩出る必要がある）`
        };
      }
      if (VW.isSeaXZ(nextX, nextZ)) {
        const seaY = VW.CONST.SEA_SURFACE_Y;
        const diffSub = seaY - curY;
        return {
          ok: true, enterWater: true, enterSpring: false, onBuilding: false,
          enterBuilding: null, exitBuilding: curInsideBld, dodgeCell: null,
          destY: seaY, nextPosture: 'swim', diffSub,
          stepKind: 'enter_water', splash: diffSub < 0
        };
      }
      const exitFloorY = VW.findFloorBelowCell(nextX, curY + 1, nextZ);
      if (exitFloorY < VW.CONST.MIN_Y) {
        const clearY = (VW.CONST.VOID_Y || -26) - 6;
        return {
          ok: true, voidClearFall: true, enterWater: false, enterSpring: false, onBuilding: false,
          enterBuilding: null, exitBuilding: curInsideBld, dodgeCell: null,
          destY: clearY, nextPosture: 'fall', diffSub: clearY - curY,
          stepKind: 'void_clear_fall', splash: false
        };
      }
      const diffSub = exitFloorY - curY;
      const stepKind = (diffSub < -stats.safeDropH) ? 'high_drop' : 'exit_building';
      return {
        ok: true, enterWater: false, enterSpring: false, onBuilding: false,
        enterBuilding: null, exitBuilding: curInsideBld, dodgeCell: null,
        destY: exitFloorY, nextPosture: 'stand', diffSub,
        stepKind, splash: false
      };
    }

    if (VW.isWaterfallXZ(nextX, nextZ)) {
      if (!carryingChest && isAdventureMax200()) {
        return { ok: true, waterfallGameOver: true, destY: -25, nextPosture: 'fall', diffSub: -20, stepKind: 'waterfall_fall', splash: false, dodgeCell: null };
      }
      return { ok: false, reason: '強い水流に押し戻されて進めなかった' };
    }

    if (VW.isSeaXZ(nextX, nextZ)) {
      if (carryingChest) {
        return { ok: false, reason: '宝箱を抱えたまま海には入れなかった（先に地面へ下ろす必要がある）' };
      }
      const seaY = VW.CONST.SEA_SURFACE_Y - (inWaterNow ? (AE.state.diveDepth || 0) : 0);
      const diagInfo = isDiagonal ? analyzeDiagonalCorners(curX, curZ, nextX, nextZ, curY, seaY) : { blocked: false, dodgeCell: null };
      if (diagInfo.blocked) {
        return { ok: false, reason: '両わきが塞がっていて斜めには進めなかった' };
      }
      const diffSub = seaY - curY;
      const enteringSea = !inWaterNow;
      return {
        ok: true, enterWater: true, enterSpring: false, onBuilding: false,
        enterBuilding: null, exitBuilding: null, dodgeCell: diagInfo.dodgeCell,
        destY: seaY,
        nextPosture: (inWaterNow && (AE.state.diveDepth || 0) > 0) ? 'dive' : 'swim',
        diffSub,
        stepKind: enteringSea ? 'enter_water' : 'swim',
        splash: enteringSea && (diffSub < 0)
      };
    }

    const enterBld = !inWaterNow ? VW.canEnterBuildingFrom(curX, curY, curZ, nextX, curY, nextZ) : null;
    if (enterBld) {
      if (carryingChest) {
        return { ok: false, reason: `宝箱を抱えたまま${enterBld.name}には入れなかった（先に外へ下ろす必要がある）` };
      }
      const bldY = Number.isFinite(enterBld.y) ? enterBld.y : (enterBld.baseY || 0);
      return {
        ok: true, enterWater: false, enterSpring: false, onBuilding: false,
        enterBuilding: enterBld, exitBuilding: null, dodgeCell: null,
        destY: bldY, nextPosture: 'stand', diffSub: bldY - curY,
        stepKind: 'enter_building', splash: false
      };
    }

    const maxClimbUp = carryingChest ? 0 : (((curPosture === 'crawl') ? 1 : stats.climbMax) + extraClimb);

    if (VW.isSignBlock && VW.isSignBlock(nextX, curY, nextZ)) return { ok: false, reason: '目の前に木の板が立っていて進めなかった（interactで読める）' };
    if (VW.isBuilding(nextX, curY, nextZ)) {
      const bld = VW.getBuildingAt(nextX, curY, nextZ);
      return { ok: false, reason: `${bld ? bld.name : '建物'}の壁にぶつかって進めなかった（ドアのある面からなら入れる）` };
    }

    // #4 宝箱は土と同じ1段段差としてよじ登れる（箱を抱えている時や上が塞がっている時のみ通れない）
    if (VW.isChestBlock && VW.isChestBlock(nextX, curY, nextZ)) {
      if (carryingChest) {
        return { ok: false, reason: '宝箱を抱えたまま目の前の宝箱には登れなかった' };
      }
      if (maxClimbUp < 1 || VW.isSolid(nextX, curY + 1, nextZ)) {
        const ch = VW.getChestAt(nextX, curY, nextZ);
        const loot = getChestLootList(ch);
        if (ch && ch.opened) {
          return { ok: false, reason: loot.length > 0 ? '目の前に開いた宝箱があって進めなかった（中身はpickupで取れる）' : '目の前に空の宝箱があって進めなかった' };
        }
        return { ok: false, reason: '目の前に宝箱があって進めなかった（interactで開けて中身を見られる）' };
      }
    }

    let openY = null;
    for (let up = 0; up <= maxClimbUp; up++) {
      const yTest = curY + up;
      if (!VW.isSolid(nextX, yTest, nextZ)) { openY = yTest; break; }
    }
    if (openY === null) {
      return {
        ok: false,
        reason: carryingChest
          ? '宝箱を抱えているため段差を登れなかった（平らな道か下り段差のみ進める）'
          : (inWaterNow
            ? '岸の段差が高くて上がれなかった（土をdigで削って低くすると上がれる）'
            : (curPosture === 'crawl' ? 'しゃがみ姿勢では高くて登れなかった' : '段差が高くて登れなかった'))
      };
    }

    if (openY > curY && VW.isBuilding(nextX, openY - 1, nextZ)) {
      const bld = VW.getBuildingAt(nextX, openY - 1, nextZ);
      return { ok: false, reason: `${bld ? bld.name : '建物'}の壁にぶつかって登れなかった` };
    }
    if (openY > curY && VW.isSignBlock && VW.isSignBlock(nextX, openY - 1, nextZ)) return { ok: false, reason: '目の前に木の板があって登れなかった' };

    const destY = (openY === curY) ? VW.findFloorBelowCell(nextX, curY, nextZ) : openY;

    if (destY < VW.CONST.MIN_Y) {
      const diagVoid = isDiagonal ? analyzeDiagonalCorners(curX, curZ, nextX, nextZ, curY, curY) : { blocked: false, dodgeCell: null };
      if (diagVoid.blocked) {
        return { ok: false, reason: '両わきが塞がっていて斜めには進めなかった' };
      }
      const clearY = (VW.CONST.VOID_Y || -26) - 6;
      return {
        ok: true, voidClearFall: true, enterWater: false, enterSpring: false, onBuilding: false,
        enterBuilding: null, exitBuilding: null, dodgeCell: diagVoid.dodgeCell,
        destY: clearY, nextPosture: 'fall', diffSub: clearY - curY,
        stepKind: 'void_clear_fall', splash: false
      };
    }

    const diffSub = destY - curY;
    if (diffSub > maxClimbUp) {
      return {
        ok: false,
        reason: carryingChest ? '宝箱を抱えているため段差を登れなかった' : '段差が急すぎて登れなかった'
      };
    }

    const diagInfo = isDiagonal ? analyzeDiagonalCorners(curX, curZ, nextX, nextZ, curY, destY) : { blocked: false, dodgeCell: null };
    if (diagInfo.blocked) {
      return { ok: false, reason: '両わきが塞がっていて斜めには進めなかった' };
    }

    const clearance = VW.getCeilingClearance(nextX, destY, nextZ, stats.wRank);
    let nextPosture = (curPosture === 'swim' || curPosture === 'dive' || curPosture === 'sit') ? 'stand' : curPosture;
    if (nextPosture === 'stand' && clearance < stats.standH) {
      if (!carryingChest && clearance >= stats.crawlH) nextPosture = 'crawl';
      else return { ok: false, reason: carryingChest ? '宝箱を抱えたままでは狭い隙間に入れなかった' : '隙間が狭すぎて入れなかった' };
    } else if (nextPosture === 'crawl' && clearance < stats.crawlH) {
      return { ok: false, reason: '隙間が狭すぎて入れなかった' };
    }

    const onBuilding = VW.isOnBuildingRoof(nextX, destY, nextZ, stats.wRank);
    let stepKind = 'flat';
    if (inWaterNow) stepKind = 'land_from_water';
    else if (diffSub > 0) stepKind = (diffSub <= stats.stairMax) ? 'stairs_up' : 'scramble_climb';
    else if (diffSub < 0) stepKind = ((-diffSub) <= stats.safeDropH) ? 'safe_drop' : 'high_drop';

    return {
      ok: true, enterWater: false, enterSpring: false, onBuilding,
      enterBuilding: null, exitBuilding: null, dodgeCell: diagInfo.dodgeCell,
      destY, nextPosture, diffSub, stepKind, splash: false
    };
  }

  function resolveArcFallLanding(startX, startZ, startY, dx, dz, firstEv, curPosture, stats) {
    const VW = window.VoxelWorld;
    const firstDrop = Math.max(3, startY - firstEv.destY);
    const maxHoriz = computeArcHorizontalDist(firstDrop, stats);
    const rotY = snapRotTo8Dir(Math.atan2(dx, dz));

    let best = {
      x: startX + dx, z: startZ + dz, destY: firstEv.destY,
      enterWater: Boolean(firstEv.enterWater), enterSpring: false, onBuilding: Boolean(firstEv.onBuilding),
      nextPosture: firstEv.nextPosture, diffSub: firstEv.destY - startY,
      horizSteps: 1, waterfallGameOver: Boolean(firstEv.waterfallGameOver),
      voidClearFall: Boolean(firstEv.voidClearFall)
    };

    if (best.waterfallGameOver || best.voidClearFall || maxHoriz <= 1) return finalizeArcResult(best, startY, stats, rotY);

    for (let step = 2; step <= maxHoriz; step++) {
      const tx = startX + dx * step, tz = startZ + dz * step;
      const tPrev = (step - 1) / maxHoriz, tCur = step / maxHoriz;
      const prevArcY = startY - firstDrop * (tPrev * tPrev);
      const curArcY = startY - firstDrop * (tCur * tCur);

      if (VW.isWaterfallXZ(tx, tz)) {
        if (!AE.state.carriedChest && isAdventureMax200()) {
          best = { x: tx, z: tz, destY: -25, enterWater: true, enterSpring: false, onBuilding: false, nextPosture: 'fall', diffSub: -25 - startY, horizSteps: step, waterfallGameOver: true, voidClearFall: false };
        }
        break;
      }
      if (VW.isSeaXZ(tx, tz)) {
        if (AE.state.carriedChest) break;
        const seaY = VW.CONST.SEA_SURFACE_Y;
        best = { x: tx, z: tz, destY: seaY, enterWater: true, enterSpring: false, onBuilding: false, nextPosture: 'swim', diffSub: seaY - startY, horizSteps: step, waterfallGameOver: false, voidClearFall: false };
        if (curArcY <= seaY) break;
        continue;
      }
      if (checkMidAirBlockAt(tx, tz, prevArcY)) break;

      const landY = VW.findFootprintFloorBelow(tx, Math.ceil(prevArcY) + 1, tz, stats.wRank);
      if (landY < VW.CONST.MIN_Y) {
        const clearY = (VW.CONST.VOID_Y || -26) - 6;
        best = { x: tx, z: tz, destY: clearY, enterWater: false, enterSpring: false, onBuilding: false, nextPosture: 'fall', diffSub: clearY - startY, horizSteps: step, waterfallGameOver: false, voidClearFall: true };
        break;
      }

      const clear = VW.getCeilingClearance(tx, landY, tz, stats.wRank);
      let nextPosture = (curPosture === 'swim' || curPosture === 'dive' || curPosture === 'sit') ? 'stand' : curPosture;
      if (nextPosture === 'stand' && clear < stats.standH) {
        if (!AE.state.carriedChest && clear >= stats.crawlH) nextPosture = 'crawl';
        else break;
      } else if (nextPosture === 'crawl' && clear < stats.crawlH) break;

      best = {
        x: tx, z: tz, destY: landY, enterWater: false, enterSpring: false,
        onBuilding: VW.isOnBuildingRoof(tx, landY, tz, stats.wRank),
        nextPosture, diffSub: landY - startY, horizSteps: step, waterfallGameOver: false, voidClearFall: false
      };
      if (curArcY <= landY) break;
    }
    return finalizeArcResult(best, startY, stats, rotY);
  }

  function finalizeArcResult(best, startY, stats, rotY) {
    const drop = Math.max(0, startY - best.destY);
    if (best.voidClearFall) return Object.assign(best, { stepKind: 'void_clear_fall', splash: false, rotY });
    if (best.waterfallGameOver) return Object.assign(best, { stepKind: 'waterfall_fall', splash: false, rotY });
    if (best.enterWater) return Object.assign(best, { stepKind: 'enter_water', splash: drop > 0, rotY });
    const stepKind = (best.horizSteps >= 2) ? 'arc_fall' : ((drop <= stats.safeDropH) ? 'safe_drop' : 'high_drop');
    return Object.assign(best, { stepKind, splash: false, rotY });
  }

  // ==========================================================================
  // 【目的地targetの解決＆15歩圏内 最短ルート探索（建物退室時は1ターン消費で外へ出て停止）】
  // ==========================================================================
  function resolveMoveTargetGoal(targetRaw, pos, stats) {
    const VW = window.VoxelWorld;
    if (!VW) return null;
    const raw = String(targetRaw || '').trim();
    const low = raw.toLowerCase();
    if (!raw || raw === 'なし' || low === 'none') return null;

    const curInsideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;

    // 1. 建物（交換所・保管庫など）
    if (Array.isArray(VW.BUILDINGS)) {
      let bestBld = null, bestDist = 9999;
      VW.BUILDINGS.forEach(b => {
        if (!b || b.fallenOut) return;
        if (curInsideBld && curInsideBld.id === b.id) return;
        const bName = String(b.name || '');
        const bId = String(b.id || '').toLowerCase();
        const hit = (bName && raw.includes(bName))
          || (bId && low.includes(bId))
          || (b.id === 'exchange' && (raw.includes('交換') || low.includes('exchange')))
          || (b.id === 'storage' && (raw.includes('保管') || low.includes('storage')));
        if (!hit) return;
        const d = getStepDistXZ(pos.x, pos.z, stats.wRank, b.x, b.z, 1);
        if (d < bestDist) { bestDist = d; bestBld = b; }
      });
      if (bestBld) {
        const entCell = getBuildingEntranceCell(bestBld, pos);
        return {
          kind: 'building',
          name: bestBld.name || '建物',
          building: bestBld,
          anchorX: entCell.x,
          anchorY: bestBld.y || 0,
          anchorZ: entCell.z
        };
      }
    }

    // 2. 宝箱
    if (raw.includes('宝') || raw.includes('箱') || low.includes('chest')) {
      const chests = (typeof VW.getChests === 'function') ? VW.getChests().filter(c => c && isChestVisibleExposed(c)) : [];
      const nonEmpty = chests.filter(c => !isKnownEmptyChest(c));
      const pool = nonEmpty.length ? nonEmpty : chests;
      let bestCh = null, bestDist = 9999;
      pool.forEach(ch => {
        const d = getStepDistXZ(pos.x, pos.z, stats.wRank, ch.x, ch.z, 1) + Math.abs(ch.y - pos.y);
        if (d < bestDist) { bestDist = d; bestCh = ch; }
      });
      if (bestCh) {
        return {
          kind: 'chest',
          name: '宝箱',
          chest: bestCh,
          anchorX: bestCh.x,
          anchorY: bestCh.y,
          anchorZ: bestCh.z
        };
      }
    }

    // 3. 木の板（看板）
    if (raw.includes('板') || raw.includes('看板') || raw.includes('木の本') || low.includes('sign')) {
      const sp = (typeof VW.getSignPos === 'function') ? VW.getSignPos() : null;
      if (sp) {
        return {
          kind: 'sign',
          name: '木の板',
          signPos: sp,
          anchorX: sp.x,
          anchorY: sp.y,
          anchorZ: sp.z
        };
      }
    }

    // 4. 湧き水
    if (raw.includes('湧き水') || low.includes('spring')) {
      const springs = (typeof VW.getPlacedSprings === 'function') ? VW.getPlacedSprings() : [];
      let bestSp = null, bestDist = 9999;
      springs.forEach(sp => {
        const d = getStepDistXZ(pos.x, pos.z, stats.wRank, sp.x, sp.z, 1) + Math.abs(sp.y - pos.y);
        if (d < bestDist) { bestDist = d; bestSp = sp; }
      });
      if (bestSp) {
        return {
          kind: 'spring',
          name: '湧き水',
          spring: bestSp,
          anchorX: bestSp.x,
          anchorY: bestSp.y,
          anchorZ: bestSp.z
        };
      }
    }

    // 5. 落ちているアイテム
    const itemId = resolveItemAlias(raw);
    if (itemId && Array.isArray(VW.items)) {
      let bestIt = null, bestDist = 9999;
      VW.items.forEach(it => {
        if (!it || it.count <= 0 || it.id !== itemId) return;
        const d = getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1) + Math.abs(it.y - pos.y);
        if (d < bestDist) { bestDist = d; bestIt = it; }
      });
      if (bestIt) {
        return {
          kind: 'item',
          name: (ITEM_TAGS[itemId] && ITEM_TAGS[itemId].name) || itemId,
          item: bestIt,
          anchorX: bestIt.x,
          anchorY: bestIt.y,
          anchorZ: bestIt.z
        };
      }
    }

    return null;
  }

  function isGoalReachedAt(x, y, z, enteredBld, goal, stats) {
    const VW = window.VoxelWorld;
    if (!goal || !VW) return false;
    if (goal.kind === 'building') {
      return Boolean(enteredBld && goal.building && enteredBld.id === goal.building.id);
    }
    if (goal.kind === 'chest') {
      const c = goal.chest;
      return Boolean(c && VW.isFaceAdjacent6(x, y, z, c.x, c.y, c.z));
    }
    if (goal.kind === 'sign') {
      const s = goal.signPos;
      return Boolean(s && getStepDistXZ(x, z, stats.wRank, s.x, s.z, 1) <= 1 && Math.abs(y - s.y) <= stats.hRank);
    }
    if (goal.kind === 'spring') {
      const s = goal.spring;
      return Boolean(s && getStepDistXZ(x, z, stats.wRank, s.x, s.z, 1) <= 1 && Math.abs(y - s.y) <= stats.hRank);
    }
    if (goal.kind === 'item') {
      const it = goal.item;
      return Boolean(it && getStepDistXZ(x, z, stats.wRank, it.x, it.z, 1) <= 1 && Math.abs(y - it.y) <= stats.hRank + 1);
    }
    return false;
  }

  function findTargetMovePath(startPos, startPosture, inWaterStart, goal, maxSteps, stats) {
    const VW = window.VoxelWorld;
    if (!VW || !goal || maxSteps <= 0) return null;

    const startNode = {
      x: startPos.x,
      y: startPos.y,
      z: startPos.z,
      posture: startPosture,
      inWater: Boolean(inWaterStart),
      hasDescended: false,
      steps: 0,
      damage: 0,
      stopped: false,
      enteredBld: null,
      parent: null,
      edge: null
    };

    if (isGoalReachedAt(startNode.x, startNode.y, startNode.z, null, goal, stats)) {
      return { reachedGoal: true, steps: [] };
    }

    const distToAnchor = (n) => {
      const dx = Math.abs(n.x - goal.anchorX);
      const dz = Math.abs(n.z - goal.anchorZ);
      const dy = Math.abs(n.y - goal.anchorY);
      return Math.max(dx, dz) * 10 + (dx + dz) + dy * 4;
    };

    const startAnchorDist = distToAnchor(startNode);
    let bestGoalNode = null;
    let bestPartialNode = null;
    let bestPartialScore = Infinity;

    const visited = new Map();
    const makeKey = (n) => `${n.x},${n.y},${n.z},${n.posture},${n.inWater ? 1 : 0},${n.hasDescended ? 1 : 0},${n.stopped ? 1 : 0}`;
    visited.set(makeKey(startNode), { steps: 0, damage: 0 });

    const queue = [startNode];
    let qIdx = 0;

    while (qIdx < queue.length) {
      const cur = queue[qIdx++];
      if (cur.stopped || cur.steps >= maxSteps) continue;

      for (let i = 0; i < HORIZ_WORLD_DIRS_8.length; i++) {
        const d = HORIZ_WORLD_DIRS_8[i];
        const nx = cur.x + d.dx;
        const nz = cur.z + d.dz;
        const ev = evaluateStepTarget(cur.x, cur.z, nx, nz, cur.y, cur.posture, stats, 0, cur.inWater);
        if (!ev.ok) continue;
        if (ev.voidClearFall || ev.waterfallGameOver) continue;

        // 目的外の建物へ勝手に入室しない
        if (ev.enterBuilding) {
          if (goal.kind !== 'building' || !goal.building || ev.enterBuilding.id !== goal.building.id) continue;
        }

        // 1ターン中に一度でも降りたら上り段差は不可
        if (cur.hasDescended && (ev.diffSub || 0) > 0) continue;

        // 移動途中の陸→海は避ける（最初の一歩で海へ入る場合のみ許可）
        if (cur.steps > 0 && !cur.inWater && ev.enterWater) continue;

        let stepDmg = 0;
        if (ev.splash) {
          stepDmg = computeWaterFallDamage(-(ev.diffSub || 0), stats);
        } else if (ev.stepKind === 'high_drop') {
          stepDmg = computeFallDamage(-(ev.diffSub || 0), stats);
        }
        const nextDamage = cur.damage + stepDmg;
        if (!classifyFallTierAtHp100(nextDamage)) continue;

        const nextHasDescended = cur.hasDescended || ((ev.diffSub || 0) < 0);
        // #5 建物を出た歩(exitBuilding)は1ターン消費で必ず停止（1段上りscramble_climbは連続歩行可）
        const turnEndsHere = Boolean(
          ev.enterBuilding
          || ev.exitBuilding
          || ['enter_water', 'high_drop', 'arc_fall', 'land_from_water'].includes(ev.stepKind)
        );

        const nextNode = {
          x: nx,
          y: ev.destY,
          z: nz,
          posture: ev.nextPosture,
          inWater: Boolean(ev.enterWater),
          hasDescended: nextHasDescended,
          steps: cur.steps + 1,
          damage: nextDamage,
          stopped: turnEndsHere,
          enteredBld: ev.enterBuilding || null,
          parent: cur,
          edge: { dx: d.dx, dz: d.dz, nx, nz, ev }
        };

        const reached = isGoalReachedAt(nextNode.x, nextNode.y, nextNode.z, nextNode.enteredBld, goal, stats);
        if (reached) {
          if (
            !bestGoalNode
            || nextNode.damage < bestGoalNode.damage
            || (nextNode.damage === bestGoalNode.damage && nextNode.steps < bestGoalNode.steps)
          ) {
            bestGoalNode = nextNode;
          }
          continue;
        }

        const pDist = distToAnchor(nextNode);
        const pScore = nextNode.damage * 1000 + pDist * 20 + nextNode.steps;
        if ((pDist < startAnchorDist || ev.exitBuilding) && pScore < bestPartialScore) {
          bestPartialScore = pScore;
          bestPartialNode = nextNode;
        }

        const key = makeKey(nextNode);
        const prev = visited.get(key);
        if (prev && prev.damage <= nextNode.damage && prev.steps <= nextNode.steps) continue;
        visited.set(key, { steps: nextNode.steps, damage: nextNode.damage });
        queue.push(nextNode);
      }
    }

    const chosen = bestGoalNode || bestPartialNode;
    if (!chosen) return null;

    const steps = [];
    let cur = chosen;
    while (cur && cur.parent) {
      steps.push(cur.edge);
      cur = cur.parent;
    }
    steps.reverse();
    return {
      reachedGoal: Boolean(bestGoalNode),
      steps
    };
  }

  // ==========================================================================
  // 【行動範囲可視化用：8方向＋天・地(上下斜め含む)歩けるライン＋AI選択ライン】
  // ==========================================================================
  function classifyFallTierAtHp100(damage) {
    const dmg = Math.max(0, Math.round(Number(damage) || 0));
    const remainHp = 100 - dmg;
    if (remainHp <= 0) return null;      // 残存体力0以下は非表示
    if (dmg === 0) return 'green';       // ダメージ0：緑色
    if (remainHp >= 30) return 'yellow'; // ダメージあり残存体力30〜99：黄色
    return 'red';                        // ダメージあり残存体力1〜29：赤色
  }

  // #3(斜め片側空き統一)・#4(宝箱よじ登り＆運搬制限)・#5(退室1歩停止・1段上下斜め連続15歩) 反映済み
  function simulateDirectionRay(startPos, startPosture, inWaterStart, dx, dz, maxSteps, stats) {
    const VW = window.VoxelWorld;
    const pts = [];
    if (!VW) return pts;

    let curX = startPos.x, curY = startPos.y, curZ = startPos.z;
    let curPosture = startPosture;
    let simInWater = Boolean(inWaterStart);
    let cumDamage = 0;
    let hasDescended = false;

    for (let s = 0; s < maxSteps; s++) {
      let nx = curX + dx, nz = curZ + dz;
      let ev = evaluateStepTarget(curX, curZ, nx, nz, curY, curPosture, stats, 0, simInWater);

      if (!ev.ok) break;
      if (s > 0 && !simInWater && ev.enterWater) break;

      // 1ターン内で一度でも降りた後は上り段差で手前停止
      if (hasDescended && (ev.diffSub || 0) > 0) break;

      let arcUsed = false;
      if (!simInWater && !ev.waterfallGameOver && !ev.voidClearFall && !ev.enterBuilding && !ev.exitBuilding && (ev.diffSub <= -3)) {
        const arcRes = resolveArcFallLanding(curX, curZ, curY, dx, dz, ev, curPosture, stats);
        nx = arcRes.x; nz = arcRes.z;
        arcUsed = (arcRes.horizSteps || 1) >= 2;
        ev = {
          ok: true, waterfallGameOver: Boolean(arcRes.waterfallGameOver),
          voidClearFall: Boolean(arcRes.voidClearFall),
          enterWater: Boolean(arcRes.enterWater), enterSpring: false,
          onBuilding: Boolean(arcRes.onBuilding), enterBuilding: null, exitBuilding: null,
          destY: arcRes.destY, nextPosture: arcRes.nextPosture, diffSub: arcRes.diffSub,
          stepKind: arcRes.stepKind, splash: Boolean(arcRes.splash)
        };
      }

      if (ev.voidClearFall || ev.waterfallGameOver) break;

      let stepDmg = 0;
      if (ev.splash) {
        stepDmg = computeWaterFallDamage(-(ev.diffSub || 0), stats);
      } else if (ev.stepKind === 'high_drop' || ev.stepKind === 'arc_fall') {
        stepDmg = computeFallDamage(-(ev.diffSub || 0), stats);
      }
      cumDamage += stepDmg;

      const tier = classifyFallTierAtHp100(cumDamage);
      if (!tier) break;

      if ((ev.diffSub || 0) < 0) hasDescended = true;

      simInWater = Boolean(ev.enterWater);
      curX = nx; curY = ev.destY; curZ = nz; curPosture = ev.nextPosture;

      pts.push({
        x: curX,
        y: curY,
        z: curZ,
        tier,
        inWater: simInWater,
        isBuilding: Boolean(ev.enterBuilding)
      });

      // #5 建物入室・退室はそこで停止（1段の上り下りは連続15歩ラインを伸ばす）
      if (ev.enterBuilding || ev.exitBuilding) break;
      if (arcUsed || ['enter_building', 'exit_building', 'enter_water', 'high_drop', 'arc_fall', 'land_from_water'].includes(ev.stepKind)) break;
    }

    return pts;
  }

  function simulateVerticalLines(startPos, inWaterStart) {
    const VW = window.VoxelWorld;
    const vLines = [];
    if (!VW) return vLines;

    if (inWaterStart) {
      if ((AE.state.diveDepth || 0) > 0) {
        vLines.push({
          dirKey: 'UP',
          points: [
            { x: startPos.x, y: startPos.y, z: startPos.z, tier: 'green', inWater: true },
            { x: startPos.x, y: VW.CONST.SEA_SURFACE_Y, z: startPos.z, tier: 'green', inWater: true }
          ]
        });
      }
      if ((AE.state.diveTurns || 0) < CONST.MAX_DIVE_TURNS && (AE.state.diveDepth || 0) < 2) {
        const nextDepth = Math.min(2, (AE.state.diveDepth || 0) + 1);
        vLines.push({
          dirKey: 'DOWN',
          points: [
            { x: startPos.x, y: startPos.y, z: startPos.z, tier: 'green', inWater: true },
            { x: startPos.x, y: VW.CONST.SEA_SURFACE_Y - nextDepth, z: startPos.z, tier: 'green', inWater: true }
          ]
        });
      }
      return vLines;
    }

    if (AE.state.carriedChest) return vLines;

    const upY = startPos.y + 1;
    const canGoUp = Boolean(
      VW.canEnterBuildingFrom(startPos.x, startPos.y, startPos.z, startPos.x, upY, startPos.z)
      || (VW.getBuildingAt(startPos.x, startPos.y, startPos.z)
          && VW.canExitBuildingTo(startPos.x, startPos.y, startPos.z, startPos.x, upY, startPos.z)
          && !VW.isSolid(startPos.x, upY, startPos.z))
      || (typeof VW.isLadder === 'function' && VW.isLadder(startPos.x, startPos.y, startPos.z) && !VW.isSolid(startPos.x, upY, startPos.z))
    );
    if (canGoUp) {
      vLines.push({
        dirKey: 'UP',
        points: [
          { x: startPos.x, y: startPos.y, z: startPos.z, tier: 'green', inWater: false },
          { x: startPos.x, y: upY, z: startPos.z, tier: 'green', inWater: false }
        ]
      });
    }

    const downY = startPos.y - 1;
    const canGoDown = Boolean(
      VW.canEnterBuildingFrom(startPos.x, startPos.y, startPos.z, startPos.x, downY, startPos.z)
      || (VW.getBuildingAt(startPos.x, startPos.y, startPos.z)
          && VW.canExitBuildingTo(startPos.x, startPos.y, startPos.z, startPos.x, downY, startPos.z)
          && !VW.isSolid(startPos.x, downY, startPos.z))
      || (typeof VW.isLadder === 'function' && VW.isLadder(startPos.x, downY, startPos.z))
    );
    if (canGoDown) {
      vLines.push({
        dirKey: 'DOWN',
        points: [
          { x: startPos.x, y: startPos.y, z: startPos.z, tier: 'green', inWater: false },
          { x: startPos.x, y: downY, z: startPos.z, tier: 'green', inWater: false }
        ]
      });
    }

    return vLines;
  }

  function getReachableCellsForOverlay() {
    const VW = window.VoxelWorld;
    const stats = getBodyStats();
    const pos = getRobotPos();
    const cellsMap = new Map();
    const xzReachableSet = new Set();
    const lines = [];

    const registerCell = (x, y, z, meta = {}) => {
      const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
      const key = `${ix},${iy},${iz}`;
      if (!cellsMap.has(key)) {
        cellsMap.set(key, Object.assign({ x: ix, y: iy, z: iz }, meta));
      }
      xzReachableSet.add(`${ix},${iz}`);
    };

    if (!VW) {
      return { cells: [], cellKeySet: new Set(), xzReachableSet, lines: [], aiLine: null };
    }

    const originPt = { x: pos.x, y: pos.y, z: pos.z, tier: 'green', isOrigin: true, inWater: Boolean(AE.state.inWater) };
    registerCell(pos.x, pos.y, pos.z, originPt);

    const startPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
    const maxStepAllowed = AE.state.inWater ? Math.min(3, stats.moveStep) : stats.moveStep;

    // 1. 歩く移動ライン：水平8方向＋上下斜め(1段上り下り含む)の15歩ライン（緑・黄・赤）
    HORIZ_WORLD_DIRS_8.forEach(({ key, dx, dz }) => {
      const rayPts = simulateDirectionRay(
        pos, startPosture, Boolean(AE.state.inWater),
        dx, dz, maxStepAllowed, stats
      );
      if (rayPts.length > 0) {
        rayPts.forEach(pt => registerCell(pt.x, pt.y, pt.z, pt));
        lines.push({
          dirKey: key,
          points: [originPt, ...rayPts]
        });
      }
    });

    // 2. 天・地ライン（物理移動可能な真上・真下のみ）
    const vertLines = simulateVerticalLines(pos, Boolean(AE.state.inWater));
    vertLines.forEach(vl => {
      vl.points.forEach(pt => registerCell(pt.x, pt.y, pt.z, pt));
      lines.push(vl);
    });

    // 3. AI(API)が直近ターンに選択した単色重ねライン（直線およびtarget分岐折れ線）
    let aiLine = null;
    const plan = AE.state.lastAiMovePlan;
    if (plan && Array.isArray(plan.points) && plan.points.length >= 2) {
      aiLine = {
        points: plan.points.slice(),
        isTargetRoute: Boolean(plan.isTargetRoute),
        targetName: plan.targetName || ''
      };
    }

    const cellKeySet = new Set(cellsMap.keys());
    return {
      cells: Array.from(cellsMap.values()),
      cellKeySet,
      xzReachableSet,
      lines,
      aiLine
    };
  }
// --- 【action_engine.js 前半 1/2 ここまで】 ---

  function buildDigCandidates(mode, px, py, pz, dx, dz, stats) {
    const VW = window.VoxelWorld;
    const list = [];
    const seen = new Set();

    const addCell = (cx, cy, cz, priority, isOverhead = false) => {
      const k = `${cx},${cy},${cz}`;
      if (seen.has(k) || !VW.inBounds(cx, cy, cz)) return;
      seen.add(k);
      list.push({ x: cx, y: cy, z: cz, priority, isOverhead });
    };

    if (mode === 'up') {
      addCell(px, py + stats.bodyHeight, pz, 100, true);
    } else if (dx !== 0 || dz !== 0) {
      if (mode === 'front') {
        if (AE.state.inWater) {
          addCell(px + dx, py + 1, pz + dz, 90, false);
          addCell(px + dx, py, pz + dz, 100, false);
        } else {
          addCell(px + dx, py, pz + dz, 100, false);
        }
      } else if (mode === 'down') {
        addCell(px + dx, py - 1, pz + dz, 100, false);
      }
    }

    list.sort((a, b) => a.priority - b.priority);
    return list;
  }

  function findFullBagSoilStackSpot(px, py, pz, baseRotY, stats) {
    const VW = window.VoxelWorld;
    const B = VW.CONST.BLOCK;
    const order = ['左', '右', '後'];
    for (let i = 0; i < order.length; i++) {
      const wd = relativeDirToWorldDir(order[i], baseRotY);
      const cx = px + wd.dx;
      const cz = pz + wd.dz;
      if (cx === px && cz === pz) continue;
      if (!VW.isLandXZ(cx, cz)) continue;
      if (VW.isBuilding(cx, py, cz) || (VW.isChestBlock && VW.isChestBlock(cx, py, cz)) || (VW.isSignBlock && VW.isSignBlock(cx, py, cz))) continue;
      const fy = VW.findFloorBelowCell(cx, py + stats.digReach + 1, cz);
      if (fy < VW.CONST.MIN_Y || !VW.inBounds(cx, fy, cz) || VW.isSolid(cx, fy, cz)) continue;
      const belowBlk = VW.get(cx, fy - 1, cz);
      if (belowBlk === B.BUILDING || belowBlk === B.CHEST || belowBlk === B.SIGN || belowBlk === B.SPRING) continue;
      if (countLooseSoilStackAt(cx, fy, cz) >= stats.maxStackHeight) continue;
      return { x: cx, y: fy, z: cz, rel: order[i] };
    }
    return null;
  }

  // --- 保管庫の室内預け入れ・取り出し処理 ---
  function runInsideStorage(pos, stats, targetRaw, reqN, forceStoreOnly = false) {
    AE.state.storage = normalizeStorageObj(AE.state.storage);
    const tgtStr = String(targetRaw || '').trim();
    const wantTake = !forceStoreOnly && (tgtStr.includes('取') || tgtStr.includes('出') || tgtStr.toLowerCase().includes('take'));
    const wantAll = isWantAllText(tgtStr);
    const requestedIds = resolveItemAliases(tgtStr);

    const bagCounts = getBagCountsMap();
    const bagTotal = Object.keys(bagCounts).reduce((a, k) => a + bagCounts[k], 0);
    const stTotal = getStorageTotalCount();

    if (wantTake || (!forceStoreOnly && bagTotal === 0 && stTotal > 0)) {
      const availKeys = Object.keys(AE.state.storage).filter(k => (AE.state.storage[k] || 0) > 0);
      if (!availKeys.length) {
        saveState();
        return { ok: false, motionHint: 'look', actionLabel: '📦 保管庫は空っぽだった', physicalResult: '保管庫の中を見たが空っぽだった' };
      }

      const targetKeys = wantAll
        ? availKeys
        : (requestedIds.length > 0 ? requestedIds : availKeys);
      const isBatchMode = wantAll || requestedIds.length !== 1;
      const takenList = [];
      let blockedByFull = false;

      targetKeys.forEach(itemKey => {
        const avail = AE.state.storage[itemKey] || 0;
        if (avail <= 0) return;
        const addable = getMaxAddableQty(itemKey);
        if (addable <= 0) { blockedByFull = true; return; }
        const wantQty = isBatchMode ? (reqN > 1 ? Math.min(avail, reqN) : avail) : Math.min(avail, reqN);
        const takeCnt = Math.max(1, Math.min(avail, addable, wantQty));
        AE.state.storage[itemKey] -= takeCnt;
        if (AE.state.storage[itemKey] <= 0) delete AE.state.storage[itemKey];
        addBagItem(itemKey, takeCnt);
        takenList.push({ id: itemKey, name: ITEM_TAGS[itemKey]?.name || itemKey, count: takeCnt });
      });

      if (!takenList.length) {
        saveState();
        if (blockedByFull) {
          return { ok: false, motionHint: 'idle', actionLabel: '📦 持ち物がいっぱいで取り出せなかった', physicalResult: '持ち物がいっぱいで保管庫から取り出せなかった' };
        }
        const wantName = requestedIds.length ? requestedIds.map(id => ITEM_TAGS[id]?.name || id).join('・') : '取り出せるもの';
        return { ok: false, motionHint: 'look', actionLabel: `📦 保管庫に${wantName}がなかった`, physicalResult: `保管庫の中を見たが、${wantName}がなかった（中身:${getStorageSummaryJa()}）` };
      }

      saveState();
      const summaryTxt = takenList.map(t => `${t.name}×${t.count}`).join('・');
      const fullNote = blockedByFull ? '（持ち物がいっぱいになり残りは保管庫に置いた）' : '';
      return {
        ok: true, energyCost: 1, fulfillmentGain: 1, motionHint: 'pickup',
        flashStorageItemId: takenList.length === 1 ? takenList[0].id : '__all__',
        importantMemo: '保管庫の中では複数種類や「すべて」を1回でまとめて預けたり取り出したりできる',
        outcomeMemo: `成功：保管庫から${summaryTxt}を取り出した`,
        actionLabel: `📦 保管庫から${summaryTxt}を取り出した`,
        physicalResult: `保管庫から${summaryTxt}を一気に取り出した${fullNote}（残り中身:${getStorageSummaryJa()}）`
      };
    }

    const storableIds = Object.keys(bagCounts).filter(id => hasTag(id, '保管できる') && bagCounts[id] > 0);
    const shouldStore = forceStoreOnly
      || wantAll
      || requestedIds.length > 0
      || tgtStr.includes('預')
      || tgtStr.includes('入')
      || tgtStr.includes('整理')
      || tgtStr.toLowerCase().includes('store');

    if (shouldStore) {
      let targetIds;
      if (wantAll) {
        targetIds = storableIds;
      } else if (requestedIds.length > 0) {
        targetIds = requestedIds;
      } else {
        const nonConsumable = storableIds.filter(id => id !== 'onigiri' && id !== 'water_bottle');
        targetIds = nonConsumable.length > 0 ? nonConsumable : storableIds;
      }

      const isBatchMode = wantAll || requestedIds.length !== 1;
      const putList = [];
      targetIds.forEach(itemId => {
        if (!hasTag(itemId, '保管できる')) return;
        const have = countBagItem(itemId);
        if (have <= 0) return;
        const wantQty = isBatchMode ? (reqN > 1 ? Math.min(have, reqN) : have) : Math.min(have, reqN);
        const putCnt = Math.max(1, Math.min(have, wantQty));
        const removed = removeBagItem(itemId, putCnt);
        if (removed > 0) {
          AE.state.storage[itemId] = (AE.state.storage[itemId] || 0) + removed;
          putList.push({ id: itemId, name: ITEM_TAGS[itemId]?.name || itemId, count: removed });
        }
      });

      if (!putList.length) {
        saveState();
        const missName = requestedIds.length ? requestedIds.map(id => ITEM_TAGS[id]?.name || id).join('・') : '預けられる持ち物';
        return {
          ok: false, motionHint: 'idle',
          actionLabel: `📦 ${missName}を持っていない`,
          physicalResult: `持ち物に${missName}がないため保管庫へ預けられなかった`
        };
      }

      saveState();
      const summaryTxt = putList.map(p => `${p.name}×${p.count}`).join('・');
      return {
        ok: true, energyCost: 1, fulfillmentGain: 1, motionHint: 'carry',
        flashStorageItemId: putList.length === 1 ? putList[0].id : '__all__',
        importantMemo: '保管庫の中では複数種類や「すべて」を1回でまとめて預けたり取り出したりできる',
        outcomeMemo: `成功：保管庫へ${summaryTxt}を預けた`,
        actionLabel: `📦 保管庫へ${summaryTxt}を預けた`,
        physicalResult: `保管庫へ${summaryTxt}をまとめて預けた（いまの中身:${getStorageSummaryJa()}）`
      };
    }

    saveState();
    return {
      ok: true, energyCost: 0, motionHint: 'look',
      importantMemo: '保管庫の中では複数種類や「すべて」を1回でまとめて預けたり取り出したりできる',
      actionLabel: '📦 保管庫の中を確認した',
      physicalResult: `保管庫の中にいる。いまの中身は「${getStorageSummaryJa()}」`
    };
  }

  // --- 交換所の室内取引処理 ---
  function runInsideExchange(pos, stats, ex, targetRaw, lifeObj) {
    const VW = window.VoxelWorld;
    const tgt = String(targetRaw || '').toLowerCase();
    const wantSpring = tgt.includes('湧き水') || tgt.includes('spring') || tgt.includes('宝石') || tgt.includes('gem');
    const wantWater  = tgt.includes('水') || tgt.includes('water');
    const wantFood   = tgt.includes('おにぎり') || tgt.includes('onigiri') || tgt.includes('食');

    const heldGems = countBagItem('gem');
    const heldSoils = countBagItem('soil');
    const curDep = AE.state.exchangeSoilDeposited || 0;
    const needTotal = ex.needSoil || 5;
    const exchangeMemo = `外の地面を掘って集めた土×${needTotal}を交換所へ持ち込むと水かおにぎり、宝石×1で湧き水と交換できる`;

    if ((wantSpring && heldGems > 0) || (!wantWater && !wantFood && heldGems > 0 && (heldSoils + curDep < needTotal))) {
      removeBagItem('gem', 1);
      const added = addBagItem('spring_item', 1);
      if (added <= 0) VW.addItem('spring_item', pos.x + 1, pos.y, pos.z, 1);
      saveState();
      return {
        ok: true, energyCost: 1, fulfillmentGain: 12, motionHint: 'joy',
        flashExchangeKey: 'spring',
        importantMemo: exchangeMemo,
        outcomeMemo: '成功：交換所で宝石を湧き水と交換した',
        actionLabel: '⛲ 交換所で宝石を湧き水と交換した',
        physicalResult: '交換所で宝石1個を「湧き水のもと」1個と交換した'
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
        if (dropped > 0) VW.addItem(chosenId, pos.x + 1, pos.y, pos.z, dropped);
        saveState();
        const meta = ITEM_TAGS[chosenId];
        return {
          ok: true, energyCost: 1, fulfillmentGain: 8, motionHint: 'joy',
          flashExchangeKey: chosenId === 'water_bottle' ? 'water' : 'onigiri',
          importantMemo: exchangeMemo,
          outcomeMemo: `成功：交換所で土を使って${meta.name}×${itemCount}を手に入れた`,
          actionLabel: `🏪 交換所で${meta.name}×${itemCount}を手に入れた`,
          physicalResult: `交換所で持ち込んだ土を使って${meta.name}を${itemCount}個手に入れた`
        };
      }
      AE.state.exchangeSoilDeposited = totalNow;
      saveState();
      return {
        ok: true, energyCost: 1, fulfillmentGain: 3, motionHint: 'carry',
        flashExchangeKey: 'deposit',
        importantMemo: exchangeMemo,
        actionLabel: `🟫 交換所へ土${removed}個を預けた（計${totalNow}個）`,
        physicalResult: `交換所へ持ち込んだ土を${removed}個預けた（いま預けている土は${totalNow}/${needTotal}個。残りは外で掘って集める）`
      };
    }

    saveState();
    return {
      ok: true, energyCost: 0, motionHint: 'look',
      importantMemo: exchangeMemo,
      actionLabel: '🏪 交換所の案内を見た',
      physicalResult: `交換所の中にいる。張り紙には「外で集めた土×${needTotal}を持ち込むと水かおにぎり1個、宝石×1で湧き水1個と交換」と書かれている（預け土:${curDep}個）`
    };
  }

  function runInspectChest(chest, pos, stats) {
    const VW = window.VoxelWorld;
    if (typeof ROBOT !== 'undefined' && ROBOT && (chest.x !== pos.x || chest.z !== pos.z)) {
      ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, chest.x, chest.z, 1));
    }
    if (!AE.state.discoveredChests) AE.state.discoveredChests = {};
    if (chest.id) AE.state.discoveredChests[chest.id] = true;

    const loot = getChestLootList(chest);
    const summary = getChestLootSummaryJa(chest);
    const wasOpened = Boolean(chest.opened);
    const wasInspected = Boolean(chest.inspected);
    chest.opened = true;
    chest.inspected = true;
    saveState();

    if (!wasOpened) {
      if (loot.length > 0) {
        return {
          ok: true, energyCost: 1, fulfillmentGain: wasInspected ? 0 : 4, noExpGain: wasInspected, motionHint: 'look',
          openChestAutoModal: chest.id || 'chest_ground_1',
          importantMemo: wasInspected ? '' : `宝箱を開けると中に${summary}が入っていた（pickupで取り出せる）`,
          actionLabel: `🧰 宝箱を開けて中身を確認した（${summary}）`,
          physicalResult: `宝箱の蓋がパカッと開いた！中をのぞくと${summary}が入っている（取り出すにはpickupが必要）`
        };
      }
      return {
        ok: true, energyCost: 1, fulfillmentGain: wasInspected ? 0 : 4, noExpGain: wasInspected, motionHint: 'look',
        openChestAutoModal: chest.id || 'chest_ground_1',
        actionLabel: '🧰 宝箱を開けた（中は空っぽ）',
        physicalResult: '宝箱の蓋を開けて中を見たが、空っぽだった（place/target:宝箱へ●●で収納、またはpickup/target:宝箱で抱えて運べる）'
      };
    }

    if (loot.length > 0) {
      return {
        ok: true, energyCost: 0, motionHint: 'look',
        openChestAutoModal: chest.id || 'chest_ground_1',
        actionLabel: `🧰 宝箱の中を確認した（${summary}）`,
        physicalResult: `開いた宝箱の中をのぞいた。${summary}がまだ入っている（取り出すにはpickupが必要）`
      };
    }

    return {
      ok: false, energyCost: 0, motionHint: 'look',
      openChestAutoModal: chest.id || 'chest_ground_1',
      actionLabel: '🧰 空の宝箱で何も入っていなかった',
      physicalResult: '宝箱はすでに蓋が開いていて空っぽだった（pickup/target:宝箱で抱えて運べる）'
    };
  }

  // #4 宝箱から取り出したあと自動で蓋が閉じる
  function runPickupFromOpenChest(chest, pos, stats, targetRaw, reqN) {
    const VW = window.VoxelWorld;
    if (typeof ROBOT !== 'undefined' && ROBOT && (chest.x !== pos.x || chest.z !== pos.z)) {
      ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, chest.x, chest.z, 1));
    }
    const loot = getChestLootList(chest);
    if (!loot.length) return null;

    const wantAll = isWantAllText(targetRaw);
    const requestedIds = resolveItemAliases(targetRaw);
    const takeAllSlots = wantAll || requestedIds.length === 0;

    const takenSummaryMap = {};
    let totalGemPoints = 0;
    let tookInitialTreasure = false;
    let blockedByFull = false;

    for (let i = 0; i < chest.loot.length; i++) {
      const slot = chest.loot[i];
      if (!slot || !slot.id || slot.count <= 0) continue;
      if (!takeAllSlots && !requestedIds.includes(slot.id)) continue;

      const itemId = slot.id;
      const avail = Math.floor(Number(slot.count) || 0);
      const addable = getMaxAddableQty(itemId);
      if (addable <= 0) { blockedByFull = true; continue; }

      const wantCnt = (!takeAllSlots && requestedIds.length === 1 && reqN > 1)
        ? Math.min(avail, reqN)
        : avail;
      const takeCnt = Math.max(1, Math.min(avail, addable, wantCnt));
      const added = addBagItem(itemId, takeCnt);
      if (added <= 0) { blockedByFull = true; continue; }

      slot.count = Math.max(0, avail - added);
      takenSummaryMap[itemId] = (takenSummaryMap[itemId] || 0) + added;
      if (slot.initial) tookInitialTreasure = true;

      if (itemId === 'gem' && slot.initial) {
        let unitPoints = 0;
        if (Number.isFinite(Number(slot.points)) && Number(slot.points) > 0) {
          unitPoints = Math.floor(Number(slot.points));
        } else if (Number.isFinite(Number(chest.layer)) && CONST.GEM_POINTS_BY_LAYER[chest.layer]) {
          unitPoints = CONST.GEM_POINTS_BY_LAYER[chest.layer];
        }
        totalGemPoints += unitPoints * added;
      }
    }

    chest.loot = chest.loot.filter(e => e && e.id && Number(e.count) > 0);
    const takenIds = Object.keys(takenSummaryMap);

    if (!takenIds.length) {
      if (blockedByFull) {
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🤲 持ち物がいっぱいで宝箱から取り出せなかった',
          physicalResult: '持ち物がいっぱいで宝箱の中身を取り出せなかった'
        };
      }
      return null;
    }

    // #4 アイテムを取り出したあと自動で蓋が閉じる
    chest.opened = false;
    chest.inspected = true;

    if (totalGemPoints > 0) {
      AE.state.gemScore = (AE.state.gemScore || 0) + totalGemPoints;
    }
    saveState();

    const summaryTxt = takenIds.map(id => `${ITEM_TAGS[id]?.name || id}×${takenSummaryMap[id]}`).join('・');
    const restLoot = getChestLootList(chest);
    const restNote = restLoot.length > 0 ? `（蓋は閉じた・箱の残り:${getChestLootSummaryJa(chest)}）` : '（宝箱は空になり蓋が閉じた）';
    const ptNote = totalGemPoints > 0 ? `（宝石価値 +${totalGemPoints}点 / 合計${AE.state.gemScore}点）` : '';

    return {
      ok: true,
      energyCost: 1,
      fulfillmentGain: tookInitialTreasure ? (totalGemPoints > 0 ? 12 : 8) : 0,
      noExpGain: !tookInitialTreasure,
      gemPointsGain: totalGemPoints,
      motionHint: totalGemPoints > 0 ? 'joy' : 'pickup',
      importantMemo: tookInitialTreasure ? `宝箱から${summaryTxt}を取り出して持ち物に入れた${ptNote}` : '',
      outcomeMemo: tookInitialTreasure ? `成功：宝箱から${summaryTxt}を取り出した${ptNote}` : '',
      actionLabel: `🤲 宝箱から${summaryTxt}を取り出した${tookInitialTreasure ? '！' : ''}${totalGemPoints > 0 ? ` (+${totalGemPoints}点)` : ''}`,
      physicalResult: `開いた宝箱から${summaryTxt}を取り出して持ち物に入れた${ptNote}${restNote}`
    };
  }

  function runInteractAction(pos, stats, targetRaw, reqN, lifeObj, dir, baseRotY) {
    const VW = window.VoxelWorld;
    const B = VW.CONST.BLOCK;

    const insideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld) {
      if (!AE.state.confirmedFacilities) AE.state.confirmedFacilities = {};
      AE.state.confirmedFacilities[insideBld.id] = true;
      if (insideBld.id === 'exchange') return runInsideExchange(pos, stats, insideBld, targetRaw, lifeObj);
      if (insideBld.id === 'storage') return runInsideStorage(pos, stats, targetRaw, reqN, false);
    }

    if (!AE.state.inWater && typeof VW.findAdjacentChests6 === 'function') {
      const adjChests = VW.findAdjacentChests6(pos.x, pos.y, pos.z).filter(isChestVisibleExposed);
      if (adjChests.length > 0) {
        let picked = null;
        if (dir && (dir.dx !== 0 || dir.dy !== 0 || dir.dz !== 0)) {
          picked = adjChests.find(c => c.x === pos.x + dir.dx && c.y === pos.y + dir.dy && c.z === pos.z + dir.dz) || null;
        }
        return runInspectChest(picked || adjChests[0], pos, stats);
      }
      const diagChest = (VW.getChests ? VW.getChests() : []).find(c =>
        c && isChestVisibleExposed(c)
        && !VW.isFaceAdjacent6(pos.x, pos.y, pos.z, c.x, c.y, c.z)
        && Math.abs(c.x - pos.x) <= 1 && Math.abs(c.y - pos.y) <= 1 && Math.abs(c.z - pos.z) <= 1
      );
      if (diagChest) {
        return {
          ok: false, motionHint: 'look',
          actionLabel: '🧰 斜めからは宝箱に手が届かなかった',
          physicalResult: '宝箱は斜め横にあり手が届かなかった（正面か真横の隣1マスへmoveで移動が必要）'
        };
      }
    }

    const signPos = findReachableSign(pos, stats);
    if (signPos) {
      if (typeof ROBOT !== 'undefined' && ROBOT) {
        ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, signPos.x, signPos.z, 1));
      }
      VW.set(signPos.x, signPos.y, signPos.z, B.AIR);
      AE.state.signRead = true;
      saveState();
      return {
        ok: true, energyCost: 0, fulfillmentGain: 3, motionHint: 'look',
        importantMemo: '木の板の内容：外で掘った土を交換所へ持ち込むとおにぎりや水と交換でき、持ち物は保管庫に預けられる',
        outcomeMemo: '成功：木の板の文字を読んで島の仕組みを知った',
        actionLabel: '🪧 木の板の文字を読んだ（板は消えた）',
        physicalResult: '木の板の文字を読んだら板が消えた。書かれていた内容：「①外で掘った土を交換所へ持ち込むとおにぎりや水と交換できる ②持ち物は保管庫に預けられる ③毎朝、持ち物と保管庫を確認しよう」'
      };
    }

    if (!AE.state.inWater && Array.isArray(VW.BUILDINGS)) {
      const doorBld = VW.BUILDINGS.find(b => b && !b.fallenOut && (
        VW.isAtBuildingEntrance(pos.x, pos.y, pos.z, b)
        || (typeof VW.isAtBuildingDiagonalEntrance === 'function' && VW.isAtBuildingDiagonalEntrance(pos.x, pos.y, pos.z, b))
      ));
      if (doorBld) {
        if (!AE.state.confirmedFacilities) AE.state.confirmedFacilities = {};
        const alreadyKnown = Boolean(AE.state.confirmedFacilities[doorBld.id]);
        AE.state.confirmedFacilities[doorBld.id] = true;
        saveState();
        const climbHint = (doorBld.y > pos.y) ? '入口をよじ登って中へ入るには建物方向へmoveが必要' : '中へ入るには建物方向へmoveが必要';
        if (alreadyKnown) {
          return {
            ok: false, energyCost: 0, motionHint: 'look',
            actionLabel: `🚪 ${doorBld.name}の入口前（中へはmoveで入る）`,
            physicalResult: `${doorBld.name}の外側からは使えなかった（${climbHint}）`
          };
        }
        return {
          ok: true, energyCost: 0, motionHint: 'look',
          actionLabel: `🚪 ${doorBld.name}の入口を確かめた`,
          physicalResult: `${doorBld.name}の入口だった（${climbHint}）`
        };
      }
      const wallBld = VW.BUILDINGS.find(b => b && !b.fallenOut && getStepDistXZ(pos.x, pos.z, 1, b.x, b.z, 1) <= 1 && Math.abs(pos.y - b.y) <= 1);
      if (wallBld) {
        return {
          ok: false, motionHint: 'look',
          actionLabel: `🧱 ${wallBld.name}の壁側で入口がなかった`,
          physicalResult: `${wallBld.name}の壁側には入口がなく何もできなかった（入口がある面へ回る必要がある）`
        };
      }
    }

    const nearSpring = !AE.state.inWater ? findReachablePlacedSpring(pos, stats) : null;
    if (nearSpring) {
      return executeAction({ action: 'drink', dir: '前', n: 1, target: '湧き水', lifeObj });
    }

    if (AE.state.inWater) {
      return { ok: false, motionHint: 'swim', actionLabel: '🔍 水中で探ったが何も触れなかった', physicalResult: '水の中を探ってみたが、手の届くものに何も触れなかった' };
    }

    const useDir = (dir && (dir.dx !== 0 || dir.dz !== 0)) ? dir : relativeDirToWorldDir('前', baseRotY);
    const fx = pos.x + useDir.dx, fz = pos.z + useDir.dz;
    const frontBlocked = VW.isLandXZ(fx, fz) && VW.isSolid(fx, pos.y, fz);

    if (frontBlocked) {
      return { ok: false, motionHint: 'look', actionLabel: '🔍 目の前の土や壁に触れたが何も起きなかった', physicalResult: '目の前の土や壁に触れてみたが、特に何も起きなかった' };
    }

    const distHint = describeVisibleDistantHint(pos, stats, baseRotY, 'interact');
    return {
      ok: false, motionHint: 'look',
      actionLabel: '🔍 目の前1マスは空き地で届かなかった',
      physicalResult: `目の前1マスは空き地で、手の届くものに何も触れなかった${distHint}`
    };
  }

  function stepSleepTurn() {
    const stats = getBodyStats();
    if (AE.state.inWater || (AE.state.sleepTurnsLeft || 0) <= 0) {
      AE.state.sleepTurnsLeft = 0;
      saveState();
      return null;
    }
    AE.state.sleepTurnsLeft = Math.max(0, AE.state.sleepTurnsLeft - 1);
    AE.state.isResting = false;
    AE.state.justLearnedFacility = null;
    AE.state.lastAiMovePlan = null;
    saveState();
    const wakeNote = AE.state.sleepTurnsLeft === 0 ? '（目が覚めた）' : `（あと${AE.state.sleepTurnsLeft}ターン）`;
    return {
      ok: true, isSleepingTurn: true, skippedApi: true,
      energyGain: stats.sleepEnergyGain, healthGain: stats.sleepHealthGain, fulfillmentGain: 0,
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
      : (['read', 'exchange', 'store', 'take', 'use', 'check', 'open'].includes(actionRaw) ? 'interact' : actionRaw);

    const baseRotY = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const relDirStr = (typeof cmd.dir === 'string') ? cmd.dir : (cmd.dir?.rel || '前');
    const dir = relativeDirToWorldDir(relDirStr, baseRotY);
    const target = String(cmd.target || '').trim();
    const reqN = Math.max(1, Math.floor(Number(cmd.n ?? cmd.steps ?? cmd.count ?? 1) || 1));
    const lifeObj = cmd.lifeObj || (typeof life !== 'undefined' ? life : null);
    const stats = getBodyStats();
    const pos = getRobotPos();

    AE.state.justLearnedFacility = null;
    AE.state.inSpring = false;
    AE.state.lastAiMovePlan = null;
    if (action !== 'sleep') AE.state.sleepTurnsLeft = 0;
    if (action !== 'rest') AE.state.isResting = false;
    syncRobotFlags();

    const directionalActions = ['move', 'interact', 'place', 'throw', 'push', 'posture'];
    if (directionalActions.includes(action) && (dir.dx !== 0 || dir.dz !== 0) && typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = snapRotTo8Dir(dir.rot);
    }

    // #4 両手で空の宝箱を抱えている間の行動制限（案A：平らな歩行・下り・下ろす・観察のみ可）
    if (AE.state.carriedChest) {
      const tLowCarry = target.toLowerCase();
      const allowPosture = (action === 'posture') && (
        !tLowCarry || tLowCarry === 'なし' || tLowCarry === 'none'
        || tLowCarry.includes('観察') || tLowCarry.includes('見') || tLowCarry === 'look'
        || tLowCarry.includes('立') || tLowCarry === 'stand'
      );
      if (action !== 'move' && action !== 'place' && !allowPosture) {
        saveState();
        return {
          ok: false, motionHint: 'carry',
          actionLabel: '🧰 宝箱を抱えていてできなかった',
          physicalResult: '両手で宝箱を抱えているためその行動はできなかった（先に空き地へplace / target:宝箱で下ろす必要がある）'
        };
      }
    }

    const fumble = checkConditionFumble(action, target, lifeObj);
    if (fumble) {
      saveState();
      return { ok: false, energyCost: 2, motionHint: 'struggle', actionLabel: `💫 ${fumble}`, physicalResult: fumble };
    }

    if (action === 'interact') {
      return runInteractAction(pos, stats, target, reqN, lifeObj, dir, baseRotY);
    }

    // 1. move
    if (action === 'move') {
      const maxStepAllowed = AE.state.inWater ? Math.min(3, stats.moveStep) : stats.moveStep;

      // 1-A. 水中・陸上の垂直移動（上・下）
      if (AE.state.inWater && dir.dy !== 0) {
        if (dir.dy > 0) {
          AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          AE.state.lastAiMovePlan = {
            points: [
              { x: pos.x, y: pos.y, z: pos.z, inWater: true },
              { x: pos.x, y: VW.CONST.SEA_SURFACE_Y, z: pos.z, inWater: true }
            ],
            isTargetRoute: false,
            targetName: ''
          };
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
        const nextDiveY = VW.CONST.SEA_SURFACE_Y - AE.state.diveDepth;
        AE.state.lastAiMovePlan = {
          points: [
            { x: pos.x, y: pos.y, z: pos.z, inWater: true },
            { x: pos.x, y: nextDiveY, z: pos.z, inWater: true }
          ],
          isTargetRoute: false,
          targetName: ''
        };
        applyPosToRobot(pos.x, nextDiveY, pos.z, 'dive');
        saveState();
        return { ok: true, energyCost: 6, thirstCost: 1, hungerCost: 2, motionHint: 'dive', actionLabel: '🤿 海の中へ潜った', physicalResult: '海の中へ潜った' };
      }

      if (!AE.state.inWater && dir.dy !== 0) {
        const ny = pos.y + dir.dy;
        const enterVert = !AE.state.carriedChest ? VW.canEnterBuildingFrom(pos.x, pos.y, pos.z, pos.x, ny, pos.z) : null;
        if (enterVert) {
          markFacilityLearnedOnEnter(enterVert);
          if (typeof ROBOT !== 'undefined' && ROBOT) {
            ROBOT.rotY = getBuildingExitRotY(enterVert);
          }
          AE.state.lastAiMovePlan = {
            points: [
              { x: pos.x, y: pos.y, z: pos.z, inWater: false },
              { x: pos.x, y: ny, z: pos.z, inWater: false }
            ],
            isTargetRoute: false,
            targetName: ''
          };
          applyPosToRobot(pos.x, ny, pos.z, 'stand');
          saveState();
          return { ok: true, moved: true, energyCost: 1, motionHint: 'normal', actionLabel: `🚪 ${enterVert.name}に入った`, physicalResult: `${enterVert.name}の中に入った` };
        }
        const curBld = VW.getBuildingAt(pos.x, pos.y, pos.z);
        if (curBld && VW.canExitBuildingTo(pos.x, pos.y, pos.z, pos.x, ny, pos.z) && !VW.isSolid(pos.x, ny, pos.z)) {
          AE.state.lastAiMovePlan = {
            points: [
              { x: pos.x, y: pos.y, z: pos.z, inWater: false },
              { x: pos.x, y: ny, z: pos.z, inWater: false }
            ],
            isTargetRoute: false,
            targetName: ''
          };
          applyPosToRobot(pos.x, ny, pos.z, 'stand');
          saveState();
          return { ok: true, moved: true, energyCost: 1, motionHint: 'normal', actionLabel: `🚪 ${curBld.name}から外へ出た`, physicalResult: `${curBld.name}から外へ出た` };
        }
      }

      // 1-B. target指定による15歩圏内・最短折れ線ルート移動（建物退室時は1歩出てターン終了）
      const moveGoal = resolveMoveTargetGoal(target, pos, stats);
      if (moveGoal) {
        const startPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
        const targetStepLimit = (reqN <= 1) ? maxStepAllowed : Math.min(maxStepAllowed, reqN);
        const pathRes = findTargetMovePath(pos, startPosture, Boolean(AE.state.inWater), moveGoal, targetStepLimit, stats);

        if (pathRes && pathRes.reachedGoal && pathRes.steps.length === 0) {
          saveState();
          return {
            ok: false, moved: false, motionHint: 'look',
            actionLabel: `👣 ${moveGoal.name}はすでに目の前にある`,
            physicalResult: `${moveGoal.name}はすでに手が届く距離にある`
          };
        }

        if (pathRes && pathRes.steps.length > 0) {
          const planPts = [{ x: pos.x, y: pos.y, z: pos.z, inWater: Boolean(AE.state.inWater) }];
          let curX = pos.x, curY = pos.y, curZ = pos.z;
          let curPosture = startPosture;
          let moved = 0, fallDamageTotal = 0, diveFulfillGain = 0, lastKind = 'walk';
          let didSplashDive = false, didEnterSea = false, didLandFromWater = false, landedRoof = false;
          let enteredBuilding = null, enteredBuildingClimb = false, exitedBuilding = null;
          const stepPath = [];

          for (let i = 0; i < pathRes.steps.length; i++) {
            const st = pathRes.steps[i];
            const ev = st.ev;
            const nx = st.nx, nz = st.nz;
            const stepRotY = snapRotTo8Dir(Math.atan2(nx - curX, nz - curZ));

            if (ev.enterBuilding) {
              enteredBuilding = ev.enterBuilding;
              enteredBuildingClimb = (ev.diffSub || 0) > 0;
              markFacilityLearnedOnEnter(enteredBuilding);
            }
            if (ev.exitBuilding) exitedBuilding = ev.exitBuilding;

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
            moved += 1;

            planPts.push({ x: curX, y: curY, z: curZ, inWater: Boolean(AE.state.inWater) });
            stepPath.push({
              x: curX, y: curY, z: curZ, absX: curX, absZ: curZ, subY: curY,
              posture: curPosture, inWater: Boolean(AE.state.inWater), inSpring: false,
              rotY: stepRotY, stepKind: ev.stepKind, diffSub: ev.diffSub, horizSteps: 1,
              splash: isSplashHere, dodgeCell: ev.dodgeCell || null
            });
          }

          AE.state.lastAiMovePlan = {
            points: planPts,
            isTargetRoute: true,
            targetName: moveGoal.name
          };

          if (typeof ROBOT !== 'undefined' && ROBOT && stepPath.length > 0) {
            if (enteredBuilding) {
              // #5 建物に入ったら自動で出口(ドア)側を向く
              ROBOT.rotY = getBuildingExitRotY(enteredBuilding);
            } else {
              let finalRot = snapRotTo8Dir(stepPath[stepPath.length - 1].rotY);
              if (pathRes.reachedGoal && (moveGoal.anchorX !== curX || moveGoal.anchorZ !== curZ)) {
                finalRot = snapRotTo8Dir(VW.getAngleBetween(curX, curZ, stats.wRank, moveGoal.anchorX, moveGoal.anchorZ, 1));
              }
              ROBOT.rotY = finalRot;
              stepPath[stepPath.length - 1].rotY = finalRot;
            }
          }

          applyPosToRobot(curX, curY, curZ, curPosture);
          const chestDiscovered = checkChestDiscoveryAt({ x: curX, y: curY, z: curZ });
          saveState();

          const dmgText = fallDamageTotal > 0 ? '（衝撃で少し痛かった）' : '';
          const discText = chestDiscovered ? '。目の前で宝箱を発見した！' : '';
          let labelText = chestDiscovered ? '🧰 宝箱を発見した！' : `👣 ${moveGoal.name}へ向かって進んだ${dmgText}`;
          let resultText = `${moveGoal.name}へ向かって${moved}歩ぶん進んだ${dmgText}${discText}`;
          let importantMemo = '';

          if (enteredBuilding) {
            const climbWord = enteredBuildingClimb ? '入口をよじ登って' : '入口から';
            labelText = `🚪 ${enteredBuilding.name}の中に入った`;
            if (enteredBuilding.id === 'exchange') {
              resultText = `${climbWord}交換所の中に入った（計${moved}歩・預け土:${AE.state.exchangeSoilDeposited || 0}/${enteredBuilding.needSoil || 5}）`;
              importantMemo = `外の地面を掘って集めた土×${enteredBuilding.needSoil || 5}を交換所へ持ち込むと水かおにぎり、宝石×1で湧き水と交換できる`;
            } else if (enteredBuilding.id === 'storage') {
              resultText = `${climbWord}保管庫の中に入った（計${moved}歩・中身:${getStorageSummaryJa()}）`;
              importantMemo = '保管庫の中では複数種類や「すべて」を1回でまとめて預けたり取り出したりできる';
            } else {
              resultText = `${climbWord}${enteredBuilding.name}の中に入った（計${moved}歩）`;
            }
          } else if (exitedBuilding) {
            labelText = `🚪 ${exitedBuilding.name}から外へ出た`;
            resultText = `${exitedBuilding.name}の入口から外へ1歩出た`;
          } else if (pathRes.reachedGoal) {
            labelText = chestDiscovered ? '🧰 宝箱を発見した！' : `👣 ${moveGoal.name}の近くへ着いた${dmgText}`;
            resultText = `${moveGoal.name}へ向かって${moved}歩ぶん進み、手の届く位置に着いた${dmgText}${discText}`;
          } else if (didEnterSea && didSplashDive) {
            labelText = `💦 ${moveGoal.name}へ向かい海へ飛び込んだ${dmgText}`;
            resultText = `${moveGoal.name}へ向かって海へ飛び込んだ${dmgText}`;
          } else if (didLandFromWater) {
            labelText = `🏖️ 海から岸へ上がって${moveGoal.name}へ向かった`;
            resultText = `海から岸へ上がり、${moveGoal.name}へ向かって${moved}歩ぶん進んだ`;
          } else if (landedRoof) {
            labelText = `🏠 建物の屋根へ着地した${dmgText}`;
            resultText = `建物の屋根の上へ着地した${dmgText}`;
          }

          const moveEnergyCost = AE.state.inWater ? 5 : Math.max(1, Math.min(4, Math.ceil(moved / 6)));
          const moveExtraDrinkFood = AE.state.inWater ? 2 : (moved >= 12 ? 2 : (moved >= 6 ? 1 : 0));

          return {
            ok: true, moved: true, stepPath, fallDamage: fallDamageTotal, fulfillmentGain: diveFulfillGain,
            energyCost: moveEnergyCost, thirstCost: moveExtraDrinkFood, hungerCost: moveExtraDrinkFood,
            motionHint: AE.state.inWater ? 'swim' : (AE.state.carriedChest ? 'carry' : (chestDiscovered ? 'surprise' : (enteredBuilding ? 'normal' : lastKind))),
            chestDiscovered,
            importantMemo,
            actionLabel: labelText,
            physicalResult: resultText
          };
        }

        // target経路が見つからない場合、dir指定がなければブロック報告
        if (Math.sign(dir.dx || 0) === 0 && Math.sign(dir.dz || 0) === 0) {
          saveState();
          return {
            ok: false, moved: false, motionHint: 'blocked',
            actionLabel: `🚫 ${moveGoal.name}へ進めなかった`,
            physicalResult: `${moveGoal.name}へ向かう道が塞がっていて進めなかった`
          };
        }
      }

      // 1-C. 通常の直線移動（#3 斜め片側空き統一＆よけ動作・#4 宝箱よじ登り/運搬・#5 建物退室1ターン消費）
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      if (dx === 0 && dz === 0) {
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: '👣 移動方向が指定されなかった', physicalResult: '移動する向き（前・右前・右・後など）が決まらずその場に留まった' };
      }

      const reqSteps = Math.max(1, Math.min(maxStepAllowed, reqN));
      let curX = pos.x, curY = pos.y, curZ = pos.z;
      let curPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
      let moved = 0, fallDamageTotal = 0, diveFulfillGain = 0, stopReason = '', lastKind = 'walk';
      let didSplashDive = false, didEnterSea = false, didLandFromWater = false, landedRoof = false;
      let enteredBuilding = null, enteredBuildingClimb = false, exitedBuilding = null;
      let hasDescended = false;
      const stepPath = [];
      const linePts = [{ x: pos.x, y: pos.y, z: pos.z, inWater: Boolean(AE.state.inWater) }];

      for (let s = 0; s < reqSteps; s++) {
        let nx = curX + dx, nz = curZ + dz;
        let ev = evaluateStepTarget(curX, curZ, nx, nz, curY, curPosture, stats, 0);

        if (!ev.ok) { stopReason = ev.reason; break; }

        if (s > 0 && !AE.state.inWater && ev.enterWater) {
          stopReason = '目の前が海だったため手前で立ち止まった';
          break;
        }

        // 1ターン中に一度でも降りたら、同じ高さや下りへは直進可・上り段差で手前停止
        if (hasDescended && (ev.diffSub || 0) > 0) {
          stopReason = '穴の底から登る段差の手前で立ち止まった';
          break;
        }

        let arcUsed = false, horizSteps = 1;
        if (!AE.state.inWater && !ev.waterfallGameOver && !ev.voidClearFall && !ev.enterBuilding && !ev.exitBuilding && (ev.diffSub <= -3)) {
          const arcRes = resolveArcFallLanding(curX, curZ, curY, dx, dz, ev, curPosture, stats);
          nx = arcRes.x; nz = arcRes.z;
          horizSteps = arcRes.horizSteps || 1;
          arcUsed = horizSteps >= 2;
          ev = {
            ok: true, waterfallGameOver: Boolean(arcRes.waterfallGameOver),
            voidClearFall: Boolean(arcRes.voidClearFall),
            enterWater: Boolean(arcRes.enterWater), enterSpring: false,
            onBuilding: Boolean(arcRes.onBuilding), enterBuilding: null, exitBuilding: null, dodgeCell: null,
            destY: arcRes.destY, nextPosture: arcRes.nextPosture, diffSub: arcRes.diffSub,
            stepKind: arcRes.stepKind, splash: Boolean(arcRes.splash)
          };
        }

        const stepRotY = snapRotTo8Dir(Math.atan2(nx - curX, nz - curZ));

        if (ev.voidClearFall) {
          stepPath.push({
            x: nx, y: ev.destY, z: nz, absX: nx, absZ: nz, subY: ev.destY,
            posture: 'fall', inWater: false, inSpring: false,
            rotY: stepRotY, stepKind: 'void_clear_fall', diffSub: ev.diffSub, horizSteps, splash: false,
            dodgeCell: ev.dodgeCell || null
          });
          AE.state.onBuilding = false;
          applyPosToRobot(nx, ev.destY, nz, 'fall');
          saveState();
          return {
            ok: true, moved: true, stepPath, fallDamage: 0,
            stageClear: true, gameClear: true, clearedStage: AE.state.stage || 1,
            motionHint: 'joy', energyCost: 0,
            actionLabel: `🎉 ステージ${AE.state.stage || 1}クリア！底を突き抜けた！`,
            physicalResult: `地下5層の底辺を突き抜けて下へ落下し、ステージ${AE.state.stage || 1}をクリアした！（宝石スコア:${AE.state.gemScore || 0}点）`
          };
        }

        if (ev.waterfallGameOver) {
          stepPath.push({ x: nx, y: ev.destY, z: nz, absX: nx, absZ: nz, subY: ev.destY, posture: 'fall', inWater: true, inSpring: false, rotY: stepRotY, stepKind: 'waterfall_fall', diffSub: ev.diffSub, horizSteps, splash: false, dodgeCell: null });
          AE.state.onBuilding = false;
          applyPosToRobot(nx, ev.destY, nz, 'fall');
          saveState();
          return {
            ok: true, moved: true, stepPath, gameOver: true, gameOverReason: 'waterfall_adventure_200', motionHint: 'fall', energyCost: 5,
            actionLabel: '🌊 勢いよく外洋を越え、大滝から落下した！',
            physicalResult: '海を越えて大きな滝から落ちてしまった'
          };
        }

        if (ev.enterBuilding) {
          enteredBuilding = ev.enterBuilding;
          enteredBuildingClimb = (ev.diffSub || 0) > 0;
          markFacilityLearnedOnEnter(enteredBuilding);
        }
        if (ev.exitBuilding) exitedBuilding = ev.exitBuilding;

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

        if ((ev.diffSub || 0) < 0) hasDescended = true;

        curX = nx; curY = ev.destY; curZ = nz; curPosture = ev.nextPosture;
        lastKind = ev.stepKind;
        moved += horizSteps;

        linePts.push({ x: curX, y: curY, z: curZ, inWater: Boolean(AE.state.inWater) });
        stepPath.push({
          x: curX, y: curY, z: curZ, absX: curX, absZ: curZ, subY: curY,
          posture: curPosture, inWater: Boolean(AE.state.inWater), inSpring: false,
          rotY: stepRotY, stepKind: ev.stepKind, diffSub: ev.diffSub, horizSteps, splash: isSplashHere,
          dodgeCell: ev.dodgeCell || null
        });

        // #5 建物入室・退室は1ターン消費で停止（1段の上り下りは15歩ラインに合わせて連続移動）
        if (ev.enterBuilding || ev.exitBuilding) break;
        if (arcUsed || ['enter_building', 'exit_building', 'enter_water', 'high_drop', 'arc_fall', 'land_from_water'].includes(ev.stepKind)) break;
      }

      if (moved > 0) {
        if (linePts.length >= 2) {
          AE.state.lastAiMovePlan = {
            points: linePts,
            isTargetRoute: false,
            targetName: ''
          };
        }
        if (typeof ROBOT !== 'undefined' && ROBOT && stepPath.length > 0) {
          if (enteredBuilding) {
            // #5 建物に入ったら自動で出口(ドア)側を向く
            ROBOT.rotY = getBuildingExitRotY(enteredBuilding);
          } else {
            const finalRot = snapRotTo8Dir(stepPath[stepPath.length - 1].rotY);
            ROBOT.rotY = finalRot;
            stepPath[stepPath.length - 1].rotY = finalRot;
          }
        }
        applyPosToRobot(curX, curY, curZ, curPosture);
        const chestDiscovered = checkChestDiscoveryAt({ x: curX, y: curY, z: curZ });
        saveState();

        const dmgText = fallDamageTotal > 0 ? '（衝撃で少し痛かった）' : '';
        const stopText = stopReason ? `。途中で${stopReason}` : '';
        const discText = chestDiscovered ? '。目の前で宝箱を発見した！' : '';
        let labelText = chestDiscovered ? '🧰 宝箱を発見した！' : (AE.state.carriedChest ? `🧰 宝箱を抱えて${dir.rel}へ運んだ${dmgText}` : `👣 ${dir.rel}へ進んだ${dmgText}`);
        let resultText = AE.state.carriedChest
          ? `空の宝箱を抱えて${dir.rel}へ${moved}歩ぶん運んだ${dmgText}${stopText}${discText}`
          : `${dir.rel}へ${moved}歩ぶん進んだ${dmgText}${stopText}${discText}`;
        let importantMemo = '';

        if (enteredBuilding) {
          const climbWord = enteredBuildingClimb ? '入口をよじ登って' : '入口から';
          labelText = `🚪 ${enteredBuilding.name}の中に入った`;
          if (enteredBuilding.id === 'exchange') {
            resultText = `${climbWord}交換所の中に入った（預け土:${AE.state.exchangeSoilDeposited || 0}/${enteredBuilding.needSoil || 5}）`;
            importantMemo = `外の地面を掘って集めた土×${enteredBuilding.needSoil || 5}を交換所へ持ち込むと水かおにぎり、宝石×1で湧き水と交換できる`;
          } else if (enteredBuilding.id === 'storage') {
            resultText = `${climbWord}保管庫の中に入った（中身:${getStorageSummaryJa()}）`;
            importantMemo = '保管庫の中では複数種類や「すべて」を1回でまとめて預けたり取り出したりできる';
          } else {
            resultText = `${climbWord}${enteredBuilding.name}の中に入った`;
          }
        } else if (exitedBuilding) {
          labelText = `🚪 ${exitedBuilding.name}から外へ出た`;
          resultText = `${exitedBuilding.name}の入口から${dir.rel}へ外へ出た`;
        } else if (didEnterSea && didSplashDive) {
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

        const moveEnergyCost = AE.state.inWater ? 5 : Math.max(1, Math.min(4, Math.ceil(moved / 6)));
        const moveExtraDrinkFood = AE.state.inWater ? 2 : (moved >= 12 ? 2 : (moved >= 6 ? 1 : 0));

        return {
          ok: true, moved: true, stepPath, fallDamage: fallDamageTotal, fulfillmentGain: diveFulfillGain,
          energyCost: moveEnergyCost, thirstCost: moveExtraDrinkFood, hungerCost: moveExtraDrinkFood,
          motionHint: AE.state.inWater ? 'swim' : (AE.state.carriedChest ? 'carry' : (chestDiscovered ? 'surprise' : (enteredBuilding ? 'normal' : lastKind))),
          chestDiscovered,
          importantMemo,
          actionLabel: labelText,
          physicalResult: resultText
        };
      }
      saveState();
      return {
        ok: false, moved: false, motionHint: 'blocked',
        actionLabel: `🚫 ${dir.rel}へ進めなかった`,
        physicalResult: `${dir.rel}へ進もうとしたが、${stopReason || '塞がっていて進めなかった'}`
      };
    }

    const insideBldNow = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBldNow && ['dig', 'throw', 'push'].includes(action)) {
      saveState();
      return { ok: false, motionHint: 'idle', actionLabel: `🚫 ${insideBldNow.name}の中ではできなかった`, physicalResult: `${insideBldNow.name}の室内ではその行動はできなかった` };
    }

    // 2. posture
    if (action === 'posture') {
      if (AE.state.inWater) {
        saveState();
        return { ok: false, motionHint: 'swim', actionLabel: '🏊 水中では姿勢を変えられなかった', physicalResult: '水の中では姿勢を変えられなかった' };
      }
      const tLow = target.toLowerCase();
      if (tLow.includes('しゃが') || tLow === 'crouch' || tLow === 'crawl') {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'crawl';
        saveState();
        return { ok: true, energyCost: 1, motionHint: 'crawl', actionLabel: '🧎 しゃがんだ', physicalResult: 'しゃがみ姿勢になった' };
      }
      if (tLow.includes('立') || tLow === 'stand') {
        if (!insideBldNow) {
          const clear = VW.getCeilingClearance(pos.x, pos.y, pos.z, stats.wRank);
          if (clear < stats.standH) {
            saveState();
            return { ok: false, motionHint: 'crawl', actionLabel: '🚫 天井がつかえて立てなかった', physicalResult: '頭上の天井が低くて立ち上がれなかった' };
          }
        }
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'stand';
        saveState();
        return { ok: true, energyCost: 1, motionHint: AE.state.carriedChest ? 'carry' : 'stand', actionLabel: '🧍 立ち上がった', physicalResult: '立ち上がった' };
      }
      if (tLow.includes('座') || tLow === 'sit') {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'sit';
        saveState();
        return { ok: true, energyCost: 0, motionHint: 'sit', actionLabel: '🪑 その場に座った', physicalResult: 'その場に座った' };
      }
      if (tLow.includes('ジャンプ') || tLow === 'jump') {
        if (insideBldNow) {
          saveState();
          return { ok: false, motionHint: 'idle', actionLabel: '🚫 室内では跳べなかった', physicalResult: '建物の中ではジャンプできなかった' };
        }
        const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
        const clear = VW.getCeilingClearance(pos.x, pos.y, pos.z, stats.wRank);
        if (clear <= stats.bodyHeight) {
          saveState();
          return { ok: false, motionHint: 'idle', actionLabel: '🚫 頭上がつかえて跳べなかった', physicalResult: '頭上に余裕がなくジャンプできなかった' };
        }
        if (dx !== 0 || dz !== 0) {
          const ev = evaluateStepTarget(pos.x, pos.z, pos.x + dx, pos.z + dz, pos.y, 'stand', stats, 1);
          if (ev.ok && !ev.waterfallGameOver && !ev.enterBuilding) {
            const jRot = snapRotTo8Dir(Math.atan2(dx, dz));
            if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = jRot;
            if (ev.voidClearFall) {
              AE.state.inWater = false;
              AE.state.onBuilding = false;
              applyPosToRobot(pos.x + dx, ev.destY, pos.z + dz, 'fall');
              saveState();
              return {
                ok: true, moved: true, fallDamage: 0,
                stageClear: true, gameClear: true, clearedStage: AE.state.stage || 1,
                stepPath: [{ x: pos.x + dx, y: ev.destY, z: pos.z + dz, absX: pos.x + dx, absZ: pos.z + dz, subY: ev.destY, posture: 'fall', inWater: false, inSpring: false, rotY: jRot, stepKind: 'void_clear_fall', diffSub: ev.destY - pos.y, horizSteps: 1, splash: false, dodgeCell: ev.dodgeCell || null }],
                energyCost: 0, motionHint: 'joy',
                actionLabel: `🎉 ステージ${AE.state.stage || 1}クリア！底を突き抜けた！`,
                physicalResult: `地下5層の底辺へ飛び降り、ステージ${AE.state.stage || 1}をクリアした！（宝石スコア:${AE.state.gemScore || 0}点）`
              };
            }
            AE.state.inWater = Boolean(ev.enterWater);
            AE.state.onBuilding = Boolean(ev.onBuilding);
            const jDiff = ev.destY - pos.y;
            const jSplash = ev.enterWater && (jDiff < 0);
            const jDmg = jSplash ? computeWaterFallDamage(-jDiff, stats) : 0;
            applyPosToRobot(pos.x + dx, ev.destY, pos.z + dz, ev.nextPosture);
            saveState();
            return {
              ok: true, moved: true, fallDamage: jDmg, fulfillmentGain: jSplash ? 1 : 0,
              stepPath: [{ x: pos.x + dx, y: ev.destY, z: pos.z + dz, absX: pos.x + dx, absZ: pos.z + dz, subY: ev.destY, posture: ev.nextPosture, inWater: Boolean(ev.enterWater), inSpring: false, rotY: jRot, stepKind: ev.enterWater ? 'enter_water' : 'jump_step', diffSub: jDiff, horizSteps: 1, splash: jSplash, dodgeCell: ev.dodgeCell || null }],
              energyCost: 5, thirstCost: 1, motionHint: 'jump',
              actionLabel: jSplash ? `💦 ${dir.rel}の海へ跳び込んだ` : `🦘 ${dir.rel}へジャンプした`,
              physicalResult: jSplash ? `${dir.rel}の海へジャンプして飛び込んだ` : `${dir.rel}へジャンプした`
            };
          }
        }
        saveState();
        return { ok: true, energyCost: 4, motionHint: 'jump', actionLabel: '🦘 その場でジャンプした', physicalResult: 'その場でぴょんとジャンプした' };
      }
      saveState();
      return { ok: true, energyCost: 0, motionHint: AE.state.carriedChest ? 'carry' : 'look', actionLabel: `👀 ${dir.rel}を見渡した`, physicalResult: `${dir.rel}のあたりをじっくり観察した` };
    }

    // 3. dig（完全8方向で掘った方向を向く）
    if (action === 'dig') {
      if (dir.dy < 0 || target.includes('下') || target.toLowerCase() === 'under') {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🚫 真下は掘れなかった',
          physicalResult: '自分の真下の地面は掘れなかった（隣の1段低い穴へmoveで降りてから横の土を掘る必要がある）'
        };
      }

      const digDir = (dir.rel === 'なし' || (dir.dx === 0 && dir.dz === 0 && dir.dy === 0))
        ? relativeDirToWorldDir('前', baseRotY)
        : dir;
      const dx = Math.sign(digDir.dx || 0), dz = Math.sign(digDir.dz || 0);
      const maxDig = Math.max(1, Math.min(stats.digQuota, reqN));

      const primaryMode = (digDir.dy > 0 || target.includes('上') || target.toLowerCase() === 'up') ? 'up' : 'front';
      const modeOrder = (primaryMode === 'front') ? ['front', 'down'] : [primaryMode];

      let hitProtected = false, hitBuilding = false, hitSpring = false, hitSign = false, hitChest = false;
      let dugCount = 0, overheadDugCount = 0;
      let baggedCount = 0, stackedCount = 0, returnedCount = 0;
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
            if (blk === B.CHEST) { hitChest = true; c.done = true; continue; }
            if (blk === B.BUILDING) { hitBuilding = true; c.done = true; continue; }
            if (blk === B.SPRING) { hitSpring = true; c.done = true; continue; }
            if (!VW.isDiggable(c.x, c.y, c.z)) { hitProtected = true; c.done = true; continue; }
            if (!isCellExposedForDig(c.x, c.y, c.z)) continue;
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
              if (fy >= VW.CONST.MIN_Y && VW.inBounds(picked.x, fy, picked.z)) VW.addItem('gem', picked.x, fy, picked.z, 1);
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
        const modeJa = primaryMode === 'up' ? '頭上' : digDir.rel;
        let reason = '';
        if (hitSign) reason = '硬い木の板があって掘れなかった';
        else if (hitChest) reason = '硬い宝箱があって掘れなかった（周囲を掘って下の土が見えれば掘り落とせる）';
        else if (hitBuilding) reason = '硬い建物の壁で掘れなかった（周囲を掘って下の土が見えれば掘り落とせる）';
        else if (hitSpring) reason = '湧き水は掘れなかった';
        else if (hitProtected) reason = '硬すぎて素手では掘れなかった';
        else if (primaryMode === 'front') {
          const tx = pos.x + dx, tz = pos.z + dz;
          if (!VW.isLandXZ(tx, tz)) {
            reason = `${modeJa}は海のため掘れる土がなかった`;
          } else {
            const floorY = VW.findFloorBelowCell(tx, pos.y + 1, tz);
            if (floorY < VW.CONST.MIN_Y) {
              reason = `${modeJa}は底の見えない穴で掘れる土がなかった`;
            } else if (floorY < pos.y) {
              const depthGap = pos.y - floorY;
              reason = `${modeJa}は${depthGap}段低くて手が届かなかった（moveで穴へ降りてから掘る必要がある）`;
            } else {
              reason = `${modeJa}の1マス先に露出して掘れる土がなかった`;
            }
          }
        } else {
          reason = `${modeJa}に掘れる土がなかった`;
        }
        saveState();
        return { ok: false, motionHint: 'dig', actionLabel: `✋ ${modeJa}は掘れなかった`, physicalResult: reason };
      }

      if ((dx !== 0 || dz !== 0) && typeof ROBOT !== 'undefined' && ROBOT) {
        ROBOT.rotY = snapRotTo8Dir(digDir.rot);
      }

      const collapsedSprings = VW.checkAndCollapseSprings();
      const gravRes = settleWorldGravity();
      const stepPath = [];
      const robGrav = resolveRobotAfterGravity(pos, stats, stepPath);
      const curY = robGrav.curY;
      const digDropSub = robGrav.digDropSub;
      const underFallDmg = robGrav.underFallDmg;

      const rotAfterDig = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : baseRotY);
      dugSoils.forEach(t => {
        if (addBagItem('soil', 1) > 0) {
          baggedCount++;
          return;
        }
        if (robGrav.voidClearFall) return;
        const stackSpot = findFullBagSoilStackSpot(pos.x, curY, pos.z, rotAfterDig, stats);
        if (stackSpot) {
          VW.set(stackSpot.x, stackSpot.y, stackSpot.z, B.LOOSE_SOIL);
          stackedCount++;
          return;
        }
        if (t.x !== pos.x || t.z !== pos.z) {
          const fy = VW.findFloorBelowCell(t.x, Math.max(t.y, curY) + 1, t.z);
          if (fy >= VW.CONST.MIN_Y && VW.inBounds(t.x, fy, t.z) && !VW.isSolid(t.x, fy, t.z)) {
            VW.set(t.x, fy, t.z, B.LOOSE_SOIL);
            returnedCount++;
          }
        }
      });

      if (robGrav.voidClearFall) {
        saveState();
        return {
          ok: true, moved: true, stepPath, fallDamage: 0,
          stageClear: true, gameClear: true, clearedStage: AE.state.stage || 1,
          energyCost: 0, motionHint: 'joy',
          actionLabel: `🎉 ステージ${AE.state.stage || 1}クリア！最下層を掘り抜いた！`,
          physicalResult: `地下5層の最下層を掘り抜いて下へ落下し、ステージ${AE.state.stage || 1}をクリアした！（宝石スコア:${AE.state.gemScore || 0}点）`
        };
      }

      const overheadDmg = computeOverheadDigDamage(overheadDugCount, stats);
      const totalDigDamage = underFallDmg + overheadDmg;
      saveState();

      const modeLabel = usedMode === 'up' ? '頭上' : digDir.rel;
      const notes = [];
      if (gemsBagged > 0) notes.push(`宝石を${gemsBagged}個掘り出した`);
      if (gemsDropped > 0) notes.push(`宝石を${gemsDropped}個掘り出したが持ちきれず落ちた`);
      if (baggedCount > 0) notes.push(`土を${baggedCount}個持ち物に入れた`);
      if (stackedCount > 0) notes.push(`持ち物がいっぱいで土を周囲へ${stackedCount}個積んだ`);
      if (returnedCount > 0) notes.push(`持ち物がいっぱいで土を削った穴へ${returnedCount}個戻した`);
      if (collapsedSprings > 0) notes.push('足場が崩れて湧き水が消えてしまった');
      formatGravityFallNotes(gravRes).forEach(n => notes.push(n));
      if (digDropSub > 0) notes.push(underFallDmg > 0 ? '足場が抜けて落ちて少し痛かった' : '足場が抜けて下へ降りた');
      if (overheadDmg > 0) notes.push('上から土をかぶって痛かった');

      const totalGems = gemsBagged + gemsDropped;
      return {
        ok: true, moved: digDropSub > 0, stepPath, fallDamage: totalDigDamage, fulfillmentGain: totalGems * 10,
        energyCost: dugCount >= 10 ? 7 : (dugCount >= 4 ? 5 : 4),
        thirstCost: dugCount >= 10 ? 3 : 2,
        hungerCost: dugCount >= 10 ? 3 : 2,
        motionHint: totalDigDamage > 0 ? 'struggle' : (totalGems > 0 ? 'joy' : 'dig'),
        actionLabel: `${totalGems > 0 ? '💎' : '✋'} ${modeLabel}を掘った`,
        physicalResult: `${modeLabel}を素手で掘った。${notes.join('、') || '少し削れた'}`
      };
    }

    // 4. place（#1 宝箱収納と地面置きの分離 / #4 自動閉蓋・抱えた宝箱の下ろし）
    if (action === 'place') {
      // #4 両手で抱えている空の宝箱を地面へ下ろす
      if (AE.state.carriedChest) {
        const otherItemReq = resolveItemAlias(target);
        if (otherItemReq && !isChestTargetText(target)) {
          saveState();
          return {
            ok: false, motionHint: 'carry',
            actionLabel: '🧰 宝箱を抱えていて他の物は置けなかった',
            physicalResult: '両手で宝箱を抱えているため他の物は置けなかった（先に空き地へplace / target:宝箱で宝箱を下ろす必要がある）'
          };
        }
        if (insideBldNow || AE.state.inWater) {
          saveState();
          return {
            ok: false, motionHint: 'carry',
            actionLabel: '🧰 ここには宝箱を下ろせなかった',
            physicalResult: '室内や水中では宝箱を下ろせなかった（外の空き地へ下ろす必要がある）'
          };
        }
        const dxC = Math.sign(dir.dx || 0), dzC = Math.sign(dir.dz || 0);
        const useDirC = (dxC === 0 && dzC === 0 && dir.dy === 0) ? relativeDirToWorldDir('前', baseRotY) : dir;
        const txC = pos.x + useDirC.dx, tzC = pos.z + useDirC.dz;
        if (txC === pos.x && tzC === pos.z) {
          saveState();
          return { ok: false, motionHint: 'carry', actionLabel: '🚫 自分の足元には下ろせなかった', physicalResult: '自分の足元や真下には宝箱を下ろせなかった（周囲8マスの空き地へ下ろす必要がある）' };
        }
        if (!VW.isLandXZ(txC, tzC)) {
          saveState();
          return { ok: false, motionHint: 'carry', actionLabel: `🧰 ${useDirC.rel}は海の上で下ろせなかった`, physicalResult: `${useDirC.rel}は海の上なので宝箱を下ろせなかった` };
        }
        if (VW.isBuilding(txC, pos.y, tzC) || (VW.isChestBlock && VW.isChestBlock(txC, pos.y, tzC)) || (VW.isSignBlock && VW.isSignBlock(txC, pos.y, tzC))) {
          saveState();
          return { ok: false, motionHint: 'carry', actionLabel: `🧰 ${useDirC.rel}は塞がっていて下ろせなかった`, physicalResult: `${useDirC.rel}には障害物があり宝箱を下ろせなかった` };
        }
        const floorYC = VW.findFloorBelowCell(txC, pos.y + stats.digReach + 1, tzC);
        if (floorYC < VW.CONST.MIN_Y || !VW.inBounds(txC, floorYC, tzC) || VW.isSolid(txC, floorYC, tzC)) {
          saveState();
          return { ok: false, motionHint: 'carry', actionLabel: `🧰 ${useDirC.rel}には宝箱を下ろせなかった`, physicalResult: `${useDirC.rel}には足場がないか塞がっていて宝箱を下ろせなかった` };
        }
        const belowBlkC = VW.get(txC, floorYC - 1, tzC);
        if (belowBlkC === B.BUILDING || belowBlkC === B.CHEST || belowBlkC === B.SIGN || belowBlkC === B.SPRING) {
          saveState();
          return { ok: false, motionHint: 'carry', actionLabel: '🧰 建物や箱・湧き水の上には下ろせなかった', physicalResult: '建物や箱・湧き水の上には宝箱を下ろせなかった' };
        }
        const faceStr = worldVecToFacing4(-useDirC.dx, -useDirC.dz);
        const placedCh = (typeof VW.placeChestAt === 'function')
          ? VW.placeChestAt(AE.state.carriedChest, txC, floorYC, tzC, faceStr)
          : null;
        if (!placedCh) {
          saveState();
          return { ok: false, motionHint: 'carry', actionLabel: '🧰 宝箱を下ろせなかった', physicalResult: '宝箱を地面へ下ろせなかった' };
        }
        AE.state.carriedChest = null;
        settleWorldGravity();
        saveState();
        return {
          ok: true, energyCost: 2, motionHint: 'place',
          actionLabel: `🧰 ${useDirC.rel}の地面へ宝箱を下ろした`,
          physicalResult: `抱えていた空の宝箱を${useDirC.rel}の地面へ下ろした`
        };
      }

      if (insideBldNow) {
        if (insideBldNow.id === 'storage') {
          return runInsideStorage(pos, stats, target, reqN, true);
        }
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: `🚫 ${insideBldNow.name}の床には置けなかった`, physicalResult: `${insideBldNow.name}の中では床に物を置けなかった` };
      }

      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      const useDir = (dx === 0 && dz === 0 && dir.dy === 0) ? relativeDirToWorldDir('前', baseRotY) : dir;
      const tx = pos.x + useDir.dx, ty = pos.y + (useDir.dy || 0), tz = pos.z + useDir.dz;

      // #1 宝箱方向へのplace：収納意図(target:宝箱へ●● 等)がある時のみ収納し、普通の地面置きは失敗にする
      if (!AE.state.inWater && VW.getChestAt) {
        const targetChest = VW.getChestAt(tx, ty, tz);
        if (targetChest && isChestVisibleExposed(targetChest)) {
          const storeIntent = isChestStoreIntent(target);
          if (!targetChest.opened) {
            saveState();
            return {
              ok: false, motionHint: 'idle',
              actionLabel: storeIntent ? '🧰 閉じた宝箱には入れられなかった' : `🚫 ${useDir.rel}は宝箱があり地面に置けなかった`,
              physicalResult: storeIntent
                ? '宝箱は蓋が閉じていて入れられなかった（先にinteractで開ける必要がある）'
                : `${useDir.rel}には宝箱があるため地面には置けなかった（別の空き地方向へ置くか、宝箱へ入れる時は先にinteractで開けてからtarget:宝箱へ●●で指定する）`
            };
          }
          if (!storeIntent) {
            saveState();
            return {
              ok: false, motionHint: 'idle',
              actionLabel: `🚫 ${useDir.rel}は宝箱があり地面に置けなかった`,
              physicalResult: `${useDir.rel}には宝箱があるため地面の土には置けなかった（隣の空き地方向へ置くか、宝箱の中へ入れるならtarget:宝箱へ●●と指定する必要がある）`
            };
          }
          const wantAllChest = isWantAllText(target);
          const reqIdsChest = resolveItemAliases(target);
          const bagCountsNow = getBagCountsMap();
          const storableBagIds = Object.keys(bagCountsNow).filter(id => bagCountsNow[id] > 0 && hasTag(id, '保管できる'));
          let chestPutTargets = wantAllChest
            ? storableBagIds
            : (reqIdsChest.length > 0 ? reqIdsChest : storableBagIds.slice(0, 1));
          const isBatchChest = wantAllChest || reqIdsChest.length !== 1;
          const putChestList = [];
          let chestFull = false;

          chestPutTargets.forEach(itemId => {
            const have = countBagItem(itemId);
            if (have <= 0) return;
            const wantCnt = isBatchChest ? (reqN > 1 ? Math.min(have, reqN) : have) : Math.min(have, reqN);
            const added = addItemToChest(targetChest, itemId, wantCnt);
            if (added > 0) {
              removeBagItem(itemId, added);
              putChestList.push({ name: ITEM_TAGS[itemId]?.name || itemId, count: added });
            } else {
              chestFull = true;
            }
          });

          if (!putChestList.length) {
            saveState();
            if (chestFull) {
              return {
                ok: false, motionHint: 'idle',
                actionLabel: '🧰 宝箱がいっぱいで入れられなかった',
                physicalResult: '宝箱の5枠がいっぱいで入れられなかった'
              };
            }
            return {
              ok: false, motionHint: 'idle',
              actionLabel: '🧰 宝箱に入れられる持ち物がなかった',
              physicalResult: '宝箱に入れられる持ち物がなかった'
            };
          }

          // #4 宝箱へ収納したあと自動で蓋が閉じる
          targetChest.opened = false;
          targetChest.inspected = true;
          saveState();
          const sumTxt = putChestList.map(p => `${p.name}×${p.count}`).join('・');
          return {
            ok: true, energyCost: 1, fulfillmentGain: 0, noExpGain: true, motionHint: 'place',
            openChestAutoModal: targetChest.id || 'chest_ground_1',
            actionLabel: `🧰 宝箱の中へ${sumTxt}を入れて蓋を閉めた`,
            physicalResult: `宝箱の中へ${sumTxt}を入れ、蓋が閉じた（中身:${getChestLootSummaryJa(targetChest)}）`
          };
        }
      }

      const requestedItemId = resolveItemAlias(target);
      if (requestedItemId) {
        const reqMeta = ITEM_TAGS[requestedItemId] || { name: target };
        if (countBagItem(requestedItemId) <= 0) {
          saveState();
          return {
            ok: false, motionHint: 'idle',
            actionLabel: `🟫 ${reqMeta.name}を持っていない`,
            physicalResult: `持ち物に${reqMeta.name}がないため置けなかった`
          };
        }
        if (!hasTag(requestedItemId, '置ける')) {
          saveState();
          return {
            ok: false, motionHint: 'idle',
            actionLabel: `🟫 ${reqMeta.name}は置けなかった`,
            physicalResult: `${reqMeta.name}はその場へ置けなかった`
          };
        }
      }

      let itemId = requestedItemId;
      if (!itemId) itemId = findFirstBagItemByTag('積める');
      if (!itemId) itemId = findFirstBagItemByTag('置ける');
      if (!itemId) {
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: '🟫 置けるものを持っていない', physicalResult: '持ち物に置けるものがなかった' };
      }

      const meta = ITEM_TAGS[itemId] || { name: itemId };

      if (tx === pos.x && tz === pos.z) {
        saveState();
        const isDown = (useDir.dy || 0) < 0;
        return {
          ok: false, motionHint: 'idle',
          actionLabel: isDown ? '🚫 真下には積めなかった' : '🚫 自分の足元・真上には置けなかった',
          physicalResult: isDown
            ? '自分の真下には物を置いたり積んだりできなかった（周囲8マスの空き地や凹みへ置く必要がある）'
            : '自分の足元や真上には物を置けなかった（周囲8マスへ置く必要がある）'
        };
      }

      if (!VW.isLandXZ(tx, tz)) {
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${useDir.rel}は海の上で置けなかった`, physicalResult: `${useDir.rel}は海の上なので置けなかった` };
      }

      if (VW.isBuilding(tx, pos.y, tz) || (VW.isChestBlock && VW.isChestBlock(tx, pos.y, tz)) || (VW.isSignBlock && VW.isSignBlock(tx, pos.y, tz))) {
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${useDir.rel}には置けなかった`, physicalResult: `${useDir.rel}の1マス先には建物や箱があり、物を置けなかった` };
      }

      const floorY = VW.findFloorBelowCell(tx, pos.y + stats.digReach + 1, tz);
      if (floorY < VW.CONST.MIN_Y) {
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${useDir.rel}は底なし穴で置けなかった`, physicalResult: `${useDir.rel}は底が抜けていて床がないため置けなかった` };
      }
      if (!VW.inBounds(tx, floorY, tz) || VW.isSolid(tx, floorY, tz)) {
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${useDir.rel}は塞がっていて置けなかった`, physicalResult: `${useDir.rel}は塞がっていて置けなかった` };
      }

      const belowBlk = VW.get(tx, floorY - 1, tz);
      if (belowBlk === B.BUILDING || belowBlk === B.CHEST || belowBlk === B.SIGN) {
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: '🟫 建物や箱の上には置けなかった', physicalResult: '建物や箱の上には物を置けなかった' };
      }

      if (itemId === 'spring_item') {
        if (belowBlk === B.AIR || belowBlk === B.SPRING) {
          saveState();
          return { ok: false, motionHint: 'idle', actionLabel: '⛲ 足場がなく湧き水を置けなかった', physicalResult: '足場が不安定で湧き水のもとを置けなかった' };
        }
        removeBagItem('spring_item', 1);
        VW.set(tx, floorY, tz, B.SPRING);
        saveState();
        return {
          ok: true, energyCost: 2, fulfillmentGain: 12, motionHint: 'joy',
          importantMemo: '湧き水のもとを置くと何度でも飲める湧き水ができる',
          outcomeMemo: '成功：湧き水を設置した',
          actionLabel: `⛲ ${useDir.rel}に湧き水を設置した`,
          physicalResult: `${useDir.rel}に湧き水のもとを置いたら、きれいな水が湧き出した`
        };
      }

      if (itemId === 'soil') {
        if (belowBlk === B.SPRING) {
          saveState();
          return { ok: false, motionHint: 'idle', actionLabel: '🟫 湧き水の上には積めなかった', physicalResult: '湧き水の上には土を積めなかった' };
        }
        const curStack = countLooseSoilStackAt(tx, floorY, tz);
        if (curStack >= stats.maxStackHeight) {
          saveState();
          return { ok: false, motionHint: 'idle', actionLabel: '🟫 これ以上高く積めなかった', physicalResult: '手が届かず、これ以上高く土を積めなかった' };
        }
        removeBagItem('soil', 1);
        VW.set(tx, floorY, tz, B.LOOSE_SOIL);
        saveState();
        const inHollow = floorY < pos.y;
        return {
          ok: true, energyCost: 2, motionHint: 'place',
          actionLabel: inHollow ? `🟫 ${useDir.rel}の凹みへ土を入れた` : `🟫 ${useDir.rel}へ土を積んだ`,
          physicalResult: inHollow ? `${useDir.rel}の凹みに土を1つ入れた` : `${useDir.rel}へ土を1つ積んだ`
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

    // 5. pickup（#4 取り出し後自動閉蓋・空の宝箱を両手で抱えて運ぶ）
    if (action === 'pickup') {
      if (AE.state.inWater) {
        saveState();
        return { ok: false, motionHint: 'swim', actionLabel: '🤲 水中では拾えなかった', physicalResult: '泳ぎながらでは何も拾えなかった' };
      }
      if (insideBldNow) {
        if (insideBldNow.id === 'storage') {
          return runInsideStorage(pos, stats, `取り出す ${target}`, reqN, false);
        }
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: '🤲 室内には拾えるものがなかった', physicalResult: '室内の床に拾えるものはなかった' };
      }

      if (typeof VW.findAdjacentChests6 === 'function') {
        const adjChests = VW.findAdjacentChests6(pos.x, pos.y, pos.z).filter(isChestVisibleExposed);
        const wantLiftChest = isChestTargetText(target) && resolveItemAliases(target).length === 0 && !isWantAllText(target);

        // #4 空の宝箱を両手で抱えて持ち上げる（中身ありはB案で不可）
        if (wantLiftChest && adjChests.length > 0) {
          let targetCh = null;
          if (dir && (dir.dx !== 0 || dir.dy !== 0 || dir.dz !== 0)) {
            targetCh = adjChests.find(c => c.x === pos.x + dir.dx && c.y === pos.y + dir.dy && c.z === pos.z + dir.dz) || null;
          }
          if (!targetCh) targetCh = adjChests[0];
          const lootNow = getChestLootList(targetCh);
          if (lootNow.length > 0) {
            saveState();
            return {
              ok: false, motionHint: 'struggle',
              actionLabel: '🧰 中身が入っていて宝箱を持ち上げられなかった',
              physicalResult: '宝箱は中身が入っていて重く、持ち上げられなかった（空っぽの宝箱だけ抱えて運べる）'
            };
          }
          const lifted = (typeof VW.takeChestOut === 'function') ? VW.takeChestOut(targetCh.id) : null;
          if (!lifted) {
            saveState();
            return { ok: false, motionHint: 'idle', actionLabel: '🧰 宝箱を持ち上げられなかった', physicalResult: '宝箱を持ち上げられなかった' };
          }
          lifted.opened = false;
          lifted.inspected = true;
          AE.state.carriedChest = lifted;
          if (typeof ROBOT !== 'undefined' && ROBOT && (targetCh.x !== pos.x || targetCh.z !== pos.z)) {
            ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, targetCh.x, targetCh.z, 1));
          }
          VW.checkAndCollapseSprings();
          const gravRes = settleWorldGravity();
          const stepPath = [];
          const robGrav = resolveRobotAfterGravity(pos, stats, stepPath);
          const fallNotes = formatGravityFallNotes(gravRes);
          saveState();
          return {
            ok: true, moved: robGrav.digDropSub > 0, stepPath, fallDamage: robGrav.underFallDmg,
            energyCost: 2, motionHint: 'carry',
            importantMemo: '空の宝箱はpickup(target:宝箱)で両手で抱えて運び、空き地でplace(target:宝箱)で下ろせる',
            actionLabel: '🧰 空の宝箱を両手で抱え上げた',
            physicalResult: `空の宝箱を両手で抱えて持ち上げた（平らな移動・下り・空き地へplace/target:宝箱で下ろせる）${fallNotes.length ? '。' + fallNotes.join('、') : ''}`
          };
        }

        const openWithLoot = adjChests.find(c => c && c.opened && getChestLootList(c).length > 0);
        if (openWithLoot) {
          const takeRes = runPickupFromOpenChest(openWithLoot, pos, stats, target, reqN);
          if (takeRes) return takeRes;
        }
        const closedAdj = adjChests.find(c => c && !c.opened);
        if (closedAdj && (target.includes('宝') || target.includes('箱') || target.includes('種') || target.includes('宝石') || isWantAllText(target))) {
          saveState();
          return {
            ok: false, motionHint: 'look',
            actionLabel: '🧰 宝箱は閉じていて取り出せなかった',
            physicalResult: '宝箱はまだ蓋が閉じていて中身を取り出せなかった（先にinteractで開ける必要がある）'
          };
        }
      }

      const wantAllPickup = isWantAllText(target);
      const requestedPickupIds = wantAllPickup ? [] : resolveItemAliases(target);

      const pickGroundItem = (matchIdsOnly) => {
        for (let i = VW.items.length - 1; i >= 0; i--) {
          const it = VW.items[i];
          if (!it || it.count <= 0 || !hasTag(it.id, '持てる')) continue;
          if (matchIdsOnly && !requestedPickupIds.includes(it.id)) continue;
          if (getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1 && Math.abs(it.y - pos.y) <= stats.hRank + 1) {
            if (!canAddBagItem(it.id, 1)) {
              saveState();
              return { ok: false, motionHint: 'idle', actionLabel: '🤲 持ち物がいっぱいで拾えなかった', physicalResult: '持ち物がいっぱいで拾えなかった' };
            }
            if (typeof ROBOT !== 'undefined' && ROBOT && (it.x !== pos.x || it.z !== pos.z)) {
              ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, it.x, it.z, 1));
            }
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
        return null;
      };

      const itemRes = pickGroundItem(requestedPickupIds.length > 0);
      if (itemRes) return itemRes;

      const allowLooseSoil = (requestedPickupIds.length === 0) || requestedPickupIds.includes('soil');
      if (allowLooseSoil && canAddBagItem('soil', 1)) {
        for (let ox = -1; ox <= 1; ox++) {
          for (let oz = -1; oz <= 1; oz++) {
            const tx = pos.x + ox, tz = pos.z + oz;
            if (!VW.isLandXZ(tx, tz)) continue;
            for (let y = pos.y + 2; y >= pos.y - 1; y--) {
              if (VW.isLooseSoil(tx, y, tz) && !VW.isSolid(tx, y + 1, tz)) {
                if (typeof ROBOT !== 'undefined' && ROBOT && (tx !== pos.x || tz !== pos.z)) {
                  ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, tx, tz, 1));
                }
                VW.set(tx, y, tz, B.AIR);
                addBagItem('soil', 1);
                VW.checkAndCollapseSprings();
                const gravRes = settleWorldGravity();
                const stepPath = [];
                const robGrav = resolveRobotAfterGravity(pos, stats, stepPath);
                if (robGrav.voidClearFall) {
                  saveState();
                  return {
                    ok: true, moved: true, stepPath, fallDamage: 0,
                    stageClear: true, gameClear: true, clearedStage: AE.state.stage || 1,
                    energyCost: 0, motionHint: 'joy',
                    actionLabel: `🎉 ステージ${AE.state.stage || 1}クリア！底を突き抜けた！`,
                    physicalResult: `足元の土を拾って底へ落下し、ステージ${AE.state.stage || 1}をクリアした！（宝石スコア:${AE.state.gemScore || 0}点）`
                  };
                }
                const fallNotes = formatGravityFallNotes(gravRes);
                saveState();
                return {
                  ok: true, moved: robGrav.digDropSub > 0, stepPath, fallDamage: robGrav.underFallDmg,
                  energyCost: 1, motionHint: 'pickup',
                  actionLabel: '🤲 崩れた土を拾った',
                  physicalResult: `足元付近の崩れた土を1個拾った${fallNotes.length ? '。' + fallNotes.join('、') : ''}`
                };
              }
            }
          }
        }
      }

      const distHint = describeVisibleDistantHint(pos, stats, baseRotY, 'pickup');
      const missTargetName = requestedPickupIds.length
        ? requestedPickupIds.map(id => ITEM_TAGS[id]?.name || id).join('・')
        : '拾えるもの';
      saveState();
      return {
        ok: false, motionHint: 'idle',
        actionLabel: `🤲 足元と周囲8マスに${missTargetName}がなかった`,
        physicalResult: `足元と周囲8マスに${missTargetName}がなかった${distHint}`
      };
    }

    // 6. throw / push
    if (action === 'throw' || action === 'push') {
      const useDir = (dir.dx === 0 && dir.dz === 0) ? relativeDirToWorldDir('前', baseRotY) : dir;
      if (action === 'throw') {
        const requestedItemId = resolveItemAlias(target);
        if (requestedItemId) {
          const reqMeta = ITEM_TAGS[requestedItemId] || { name: target };
          if (countBagItem(requestedItemId) <= 0) {
            saveState();
            return {
              ok: false, motionHint: 'idle',
              actionLabel: `🎯 ${reqMeta.name}を持っていない`,
              physicalResult: `持ち物に${reqMeta.name}がないため投げられなかった`
            };
          }
          if (!hasTag(requestedItemId, '投げられる')) {
            saveState();
            return {
              ok: false, motionHint: 'idle',
              actionLabel: `🎯 ${reqMeta.name}は投げられなかった`,
              physicalResult: `${reqMeta.name}は投げられなかった`
            };
          }
        }
        let itemId = requestedItemId;
        if (!itemId) itemId = findFirstBagItemByTag('投げられる');
        if (!itemId) {
          saveState();
          return { ok: false, motionHint: 'idle', actionLabel: '🎯 投げられるものを持っていない', physicalResult: '持ち物に投げられるものがなかった' };
        }
        const meta = ITEM_TAGS[itemId] || { name: itemId };
        let lx = pos.x, lz = pos.z;
        for (let step = 1; step <= stats.throwMaxDist; step++) {
          const tx = pos.x + useDir.dx * step, tz = pos.z + useDir.dz * step;
          if (!VW.isLandXZ(tx, tz) && !VW.isSeaXZ(tx, tz)) break;
          if (VW.isLandXZ(tx, tz) && VW.isSolid(tx, pos.y, tz)) break;
          lx = tx; lz = tz;
        }
        if (lx === pos.x && lz === pos.z) {
          saveState();
          return {
            ok: false, motionHint: 'throw',
            actionLabel: `🎯 ${useDir.rel}は塞がっていて投げられなかった`,
            physicalResult: `${useDir.rel}の目の前が塞がっていて${meta.name}を投げられなかった`
          };
        }
        removeBagItem(itemId, 1);
        let droppedInHollow = false;
        let droppedIntoVoid = false;
        if (VW.isLandXZ(lx, lz)) {
          const fy = VW.findFloorBelowCell(lx, pos.y + 2, lz);
          if (fy < VW.CONST.MIN_Y) {
            droppedIntoVoid = true;
          } else {
            const bl = VW.get(lx, fy - 1, lz);
            if (VW.inBounds(lx, fy, lz) && !VW.isSolid(lx, fy, lz) && bl !== B.SPRING && bl !== B.BUILDING && bl !== B.CHEST) {
              if (itemId === 'soil') VW.set(lx, fy, lz, B.LOOSE_SOIL);
              else VW.addItem(itemId, lx, fy, lz, 1);
              if (fy < pos.y) droppedInHollow = true;
            }
          }
        }
        saveState();
        return {
          ok: true, energyCost: 4, thirstCost: 1, motionHint: 'throw',
          actionLabel: droppedIntoVoid ? `🎯 ${useDir.rel}の底の穴へ${meta.name}を投げ落とした` : (droppedInHollow ? `🎯 ${useDir.rel}の凹みへ${meta.name}を投げ捨てた` : `🎯 ${useDir.rel}へ${meta.name}を投げた`),
          physicalResult: droppedIntoVoid ? `${meta.name}を${useDir.rel}の底の穴へ投げ落とした` : (droppedInHollow ? `${meta.name}を${useDir.rel}の凹み（下の空間）へ投げ捨てた` : `${meta.name}を${useDir.rel}へ投げた`)
        };
      }

      const px = pos.x + useDir.dx, pz = pos.z + useDir.dz;
      if (VW.isChestBlock && VW.isChestBlock(px, pos.y, pz)) {
        saveState();
        return {
          ok: false, energyCost: 2, motionHint: 'push',
          actionLabel: '🦵 宝箱を押したが重くて動かなかった',
          physicalResult: '宝箱を押してみたが重くてビクともしなかった（空の宝箱ならpickup/target:宝箱で抱えて運べる）'
        };
      }
      let targetY = null;
      for (let y = pos.y + 1; y >= pos.y; y--) {
        if (VW.isLooseSoil(px, y, pz)) { targetY = y; break; }
      }
      if (targetY !== null) {
        const nx = px + useDir.dx, nz = pz + useDir.dz;
        VW.set(px, targetY, pz, B.AIR);
        VW.checkAndCollapseSprings();
        let movedSoil = false;
        if (VW.isLandXZ(nx, nz) && !VW.isSolid(nx, targetY, nz)) {
          const fy = VW.findFloorBelowCell(nx, targetY + 1, nz);
          if (fy >= VW.CONST.MIN_Y) {
            const bl = VW.get(nx, fy - 1, nz);
            if (VW.inBounds(nx, fy, nz) && !VW.isSolid(nx, fy, nz) && bl !== B.SPRING && bl !== B.BUILDING && bl !== B.CHEST) {
              VW.set(nx, fy, nz, B.LOOSE_SOIL);
              movedSoil = true;
            }
          }
        }
        const gravRes = settleWorldGravity();
        const stepPath = [];
        const robGrav = resolveRobotAfterGravity(pos, stats, stepPath);
        if (robGrav.voidClearFall) {
          saveState();
          return {
            ok: true, moved: true, stepPath, fallDamage: 0,
            stageClear: true, gameClear: true, clearedStage: AE.state.stage || 1,
            energyCost: 0, motionHint: 'joy',
            actionLabel: `🎉 ステージ${AE.state.stage || 1}クリア！底を突き抜けた！`,
            physicalResult: `土を押して底へ落下し、ステージ${AE.state.stage || 1}をクリアした！（宝石スコア:${AE.state.gemScore || 0}点）`
          };
        }
        const fallNotes = formatGravityFallNotes(gravRes);
        saveState();
        if (movedSoil) {
          return {
            ok: true, moved: robGrav.digDropSub > 0, stepPath, fallDamage: robGrav.underFallDmg,
            energyCost: 3, motionHint: 'push',
            actionLabel: `🦵 ${useDir.rel}の土を押した`,
            physicalResult: `${useDir.rel}の土を押して動かした${fallNotes.length ? '。' + fallNotes.join('、') : ''}`
          };
        }
        return {
          ok: true, moved: robGrav.digDropSub > 0, stepPath, fallDamage: robGrav.underFallDmg,
          energyCost: 4, motionHint: 'push',
          actionLabel: `🦵 ${useDir.rel}の土を崩した`,
          physicalResult: `${useDir.rel}に積まれていた土を蹴り崩した${fallNotes.length ? '。' + fallNotes.join('、') : ''}`
        };
      }
      saveState();
      return { ok: false, motionHint: 'push', actionLabel: `🦵 ${useDir.rel}に押せるものがなかった`, physicalResult: `${useDir.rel}の隣1マスに押して動かせるものがなかった` };
    }

    // 7. eat
    if (action === 'eat') {
      const wantEatId = resolveItemAlias(target);
      if (wantEatId && !hasTag(wantEatId, '食べられる')) {
        const badMeta = ITEM_TAGS[wantEatId] || { name: target };
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: `🍽️ ${badMeta.name}は食べられなかった`,
          physicalResult: `${badMeta.name}をかじってみたが、硬くて食べ物ではなかった`
        };
      }

      const curHunger = (lifeObj && Number.isFinite(lifeObj.hunger)) ? Math.round(lifeObj.hunger) : 100;
      if (curHunger >= CONST.EAT_MAX_HUNGER) {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: `🍙 満腹度${curHunger}でまだ食べられなかった`,
          physicalResult: `いま満腹度は${curHunger}でまだお腹が空いていないため食べられなかった（食べられるのは満腹度${CONST.EAT_MAX_HUNGER}未満のとき）`
        };
      }

      const eatId = (wantEatId && countBagItem(wantEatId) > 0) ? wantEatId : findFirstBagItemByTag('食べられる');
      if (eatId) {
        removeBagItem(eatId, 1);
        const meta = ITEM_TAGS[eatId] || { name: eatId };
        saveState();
        return {
          ok: true, energyCost: 0, hungerGain: CONST.ONIGIRI_RECOVERY, healthGain: 0, fulfillmentGain: 6, motionHint: 'eat',
          importantMemo: `${meta.name}を食べると満腹度が回復する`,
          actionLabel: `🍙 ${meta.name}を食べた`,
          physicalResult: `${meta.name}を食べてお腹が少し満たされた`
        };
      }
      if (!insideBldNow && !AE.state.inWater) {
        for (let i = VW.items.length - 1; i >= 0; i--) {
          const it = VW.items[i];
          if (!it || it.count <= 0 || !hasTag(it.id, '食べられる')) continue;
          if (getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1 && Math.abs(it.y - pos.y) <= stats.hRank + 1) {
            const meta = ITEM_TAGS[it.id] || { name: it.id };
            VW.removeItemAt(i, 1);
            saveState();
            return {
              ok: true, energyCost: 0, hungerGain: CONST.ONIGIRI_RECOVERY, healthGain: 0, fulfillmentGain: 6, motionHint: 'eat',
              importantMemo: `${meta.name}を食べると満腹度が回復する`,
              actionLabel: `🍙 足元の${meta.name}を食べた`,
              physicalResult: `近くの${meta.name}を食べてお腹が少し満たされた`
            };
          }
        }
      }
      saveState();
      return { ok: false, motionHint: 'idle', actionLabel: '🍽️ 食べられるものがなかった', physicalResult: '持ち物にも足元にも食べられるものがなかった' };
    }

    // 8. drink
    if (action === 'drink') {
      const curThirst = (lifeObj && Number.isFinite(lifeObj.thirst)) ? Math.round(lifeObj.thirst) : 99;
      if (curThirst >= CONST.DRINK_FULL_THRESHOLD) {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '💧 水分100で飲めなかった',
          physicalResult: `いま水分は${curThirst}で満タンのため飲めなかった（水分100未満のときに飲める）`
        };
      }

      const wantBottle = target.includes('ボトル') || target.toLowerCase().includes('bottle');
      const nearSpring = (!AE.state.inWater && !insideBldNow) ? findReachablePlacedSpring(pos, stats) : null;
      const bottleCount = countBagItem('water_bottle');

      if (nearSpring && !(wantBottle && bottleCount > 0)) {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, nearSpring.x, nearSpring.z, 1));
        saveState();
        return {
          ok: true, energyCost: 0, thirstGain: CONST.SPRING_RECOVERY, healthGain: 0, fulfillmentGain: 5, motionHint: 'drink',
          importantMemo: '湧き水を飲むと水分が大きく回復する',
          actionLabel: '⛲ 湧き水を飲んだ',
          physicalResult: '湧き水を飲んで喉がしっかり潤った'
        };
      }

      if (bottleCount > 0) {
        removeBagItem('water_bottle', 1);
        saveState();
        return {
          ok: true, energyCost: 0, thirstGain: CONST.WATER_BOTTLE_RECOVERY, healthGain: 0, fulfillmentGain: 4, motionHint: 'drink',
          importantMemo: '水ボトルを飲むと水分が回復する',
          actionLabel: '💧 水ボトルを飲んだ',
          physicalResult: '水ボトルの水を飲んで喉が潤った'
        };
      }

      if (!AE.state.inWater && !insideBldNow) {
        for (let i = VW.items.length - 1; i >= 0; i--) {
          const it = VW.items[i];
          if (!it || it.count <= 0 || it.id !== 'water_bottle') continue;
          if (getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1 && Math.abs(it.y - pos.y) <= stats.hRank + 1) {
            VW.removeItemAt(i, 1);
            saveState();
            return {
              ok: true, energyCost: 0, thirstGain: CONST.WATER_BOTTLE_RECOVERY, healthGain: 0, fulfillmentGain: 4, motionHint: 'drink',
              importantMemo: '水ボトルを飲むと水分が回復する',
              actionLabel: '💧 近くの水ボトルを飲んだ',
              physicalResult: '近くにあった水ボトルの水を飲んで喉が潤った'
            };
          }
        }
      }

      saveState();
      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🧂 しょっぱくて飲めなかった', physicalResult: '海の水はしょっぱくて飲めなかった' };
      }
      return { ok: false, motionHint: 'idle', actionLabel: '💧 飲める水がなかった', physicalResult: '持ち物にも隣1マスにも飲める水がなかった' };
    }

    // 9. sleep
    if (action === 'sleep') {
      if (AE.state.inWater) {
        saveState();
        return { ok: false, motionHint: 'swim', actionLabel: '🏊 水の中では眠れなかった', physicalResult: '水の中では眠れなかった' };
      }
      const stNow = lifeObj && Number.isFinite(lifeObj.energy) ? Math.round(lifeObj.energy) : 100;
      if (stNow >= CONST.SLEEP_MAX_ENERGY) {
        AE.state.sleepTurnsLeft = 0;
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: `⚡ 元気${stNow}でまだ眠れなかった`,
          physicalResult: `いま元気は${stNow}でまだ眠れなかった（眠れるのは元気${CONST.SLEEP_MAX_ENERGY}未満のとき）`
        };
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

    // 10. rest
    if (action === 'rest') {
      if (AE.state.inWater) {
        saveState();
        return { ok: false, motionHint: 'swim', actionLabel: '🏊 水の中では休めなかった', physicalResult: '水の中では落ち着いて休めなかった' };
      }
      const stNow = lifeObj && Number.isFinite(lifeObj.energy) ? Math.round(lifeObj.energy) : 100;
      if (stNow >= CONST.REST_MAX_ENERGY) {
        AE.state.isResting = false;
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: `⚡ 元気${stNow}でまだ休めなかった`,
          physicalResult: `いま元気は${stNow}でまだ休めなかった（休憩できるのは元気${CONST.REST_MAX_ENERGY}未満のとき）`
        };
      }
      AE.state.isResting = true;
      AE.state.sleepTurnsLeft = 0;
      if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'sit';
      saveState();
      return {
        ok: true, isRestingTurn: true,
        energyGain: stats.restEnergyGain, healthGain: stats.restHealthGain, fulfillmentGain: stats.restFulfillmentGain || 4,
        motionHint: 'rest',
        actionLabel: '🍵 リラックスしてひと休みした',
        physicalResult: '座ってリラックスし、元気と気分が少し整った'
      };
    }

    // 11. play
    saveState();
    return {
      ok: true, energyCost: 4, thirstCost: 1, hungerCost: 1, fulfillmentGain: 10, motionHint: 'play',
      actionLabel: '🎵 気ままに遊んだ',
      physicalResult: 'その場で気ままに遊んで気分が弾んだ'
    };
  }

  // --- 6ゲージ＆経験・宝石価値加算 ---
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

    if (actionRes && actionRes.stageClear) {
      lifeObj.fulfillment = Math.min(100, lifeObj.fulfillment + 20);
      return;
    }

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
    const gemBonus = Math.max(0, Math.floor(Number(actionRes.gemPointsGain) || 0));
    if (!actionRes.noExpGain) {
      lifeObj.expToday += (actionRes.ok ? 2 : 1) + (lifeObj.isZone ? 1 : 0) + gemBonus;
    }

    if (lifeObj.health <= 0 && !actionRes.gameOver) {
      actionRes.gameOver = true;
      actionRes.gameOverReason = 'health_zero';
    }
  }

  function updateHiddenParamWithStreak(robotObj, fieldKey, isSuccess) {
    if (window.TRAITS_SYSTEM_LOCKED) return;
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

  function handleStageClearAdvance(robotObj, lifeObj) {
    const VW = window.VoxelWorld;
    AE.state.stage = Math.max(1, Math.floor(Number(AE.state.stage) || 1)) + 1;

    if (VW && typeof VW.resetToDefault === 'function') {
      VW.resetToDefault();
    }

    if (lifeObj) {
      if (typeof lifeObj.commitTodayExpToConfirmed === 'function') {
        lifeObj.commitTodayExpToConfirmed();
      }
      lifeObj.health = 100;
      lifeObj.thirst = 100;
      lifeObj.hunger = 100;
      lifeObj.energy = 100;
      lifeObj.fulfillment = Math.max(60, Math.min(100, Number(lifeObj.fulfillment) || 60));
    }

    if (robotObj) {
      robotObj.posture = 'stand';
      robotObj.rotY = Math.PI;
      robotObj.sleepTurnsLeft = 0;
      robotObj.isResting = false;
      robotObj.insideBuildingId = null;
      robotObj.carriedChest = null;
      robotObj.pos = { x: 2, y: 0, z: 2 };
    }

    AE.state.carriedChest = null;
    AE.state.inWater = false;
    AE.state.inSpring = false;
    AE.state.onBuilding = false;
    AE.state.insideBuildingId = null;
    AE.state.justLearnedFacility = null;
    AE.state.discoveredChests = {};
    AE.state.diveDepth = 0;
    AE.state.diveTurns = 0;
    AE.state.sleepTurnsLeft = 0;
    AE.state.isResting = false;
    AE.state.lastAiMovePlan = null;
    saveState();
    return AE.state.stage;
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
      robotObj.insideBuildingId = null;
      robotObj.carriedChest = null;
      const VW = window.VoxelWorld;
      let spawnY = VW ? VW.findFloorBelowCell(2, 24, 2) : 0;
      if (VW && spawnY < VW.CONST.MIN_Y) spawnY = 0;
      robotObj.pos = { x: 2, y: spawnY, z: 2 };
    }
    AE.state.carriedChest = null;
    AE.state.inWater = false; AE.state.inSpring = false; AE.state.onBuilding = false;
    AE.state.insideBuildingId = null;
    AE.state.justLearnedFacility = null;
    AE.state.diveDepth = 0; AE.state.diveTurns = 0;
    AE.state.sleepTurnsLeft = 0; AE.state.isResting = false;
    AE.state.lastAiMovePlan = null;
    saveState();
  }

  AE.hasTag = hasTag;
  AE.relativeDirToWorldDir = relativeDirToWorldDir;
  AE.worldVecToRelativeDir = worldVecToRelativeDir;
  AE.getRelativeSurroundings = getRelativeSurroundings;
  AE.getContextualOptionSets = getContextualOptionSets;
  AE.getReachableCellsForOverlay = getReachableCellsForOverlay;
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
  AE.handleStageClearAdvance = handleStageClearAdvance;
  AE.handleGameOverReset = handleGameOverReset;
})();

 
