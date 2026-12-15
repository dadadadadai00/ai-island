// ============================================================================
// 【新土台 1/6：voxel_world.js（#8反映：建物「家(HOME_SPOT)」追加）】
// ・唯一の3D空間データ（分割座標 x:-10..14, y:-25..24, z:-10..14 の単一配列）
// ・岩盤(BEDROCK)と外周保護壁(isWaterProtected)を全撤廃：地下1〜5層すべて掘削可能
// ・地下1〜5層の各中央(2,-3,2 / 2,-8,2 / 2,-13,2 / 2,-18,2 / 2,-23,2)に宝箱各1個配置
//   表示名はすべて「宝箱」統一／宝石価値：地下5層100点 / 4層80点 / 3層50点 / 2層30点 / 1層10点
// ・hasLineOfSight を3Dセル遮蔽へ修正＋isChestExposed で埋蔵宝箱の透視を完全防止
// ・建物共通ルール(entrances配列)：交換所・保管庫・家（正面入口およびドア側斜め手前・1段低よじ登り入室対応）
// ・宝箱の持ち上げ(takeChestOut)／地面再配置(placeChestAt)＋開封確認履歴(inspected)を追加
// ・底辺(y=-25)より下は完全な空間(VOID_Y=-26)：建物・宝箱・看板・アイテムも底抜け落下
// ============================================================================
(function initVoxelWorld() {
  const VW = window.VoxelWorld = {};

  const CONST = VW.CONST = {
    SUB_SIZE: 0.20,
    MIN_X: -10, MAX_X: 14, // 25分割（5×5大ブロック）
    MIN_Y: -25, MAX_Y: 24, // 50分割（地下5層 -25..-1 / 地上5段 0..24）
    MIN_Z: -10, MAX_Z: 14, // 25分割（5×5大ブロック）
    VOID_Y: -26,           // 底辺(-25)を突き抜けた先の底抜け空間
    SIZE_X: 25,
    SIZE_Y: 50,
    SIZE_Z: 25,
    SEA_MIN_X: -18, SEA_MAX_X: 22,
    SEA_MIN_Z: -18, SEA_MAX_Z: 22,
    SEA_SURFACE_Y: -2,
    BLOCK: {
      AIR:        0,
      GRASS_TOP:  1,  // 地下1層(y=-1)
      GRASS_MID:  2,  // 地下1層(y=-2)
      SOIL:       3,  // 地下1層(y=-3..-5)
      WET_1:      4,  // 地下2層(y=-6..-10)
      WET_2:      5,  // 地下3層(y=-11..-15)
      WET_3:      6,  // 地下4層(y=-16..-20)
      BEDROCK:    7,  // 互換予約（未使用）
      LOOSE_SOIL: 8,  // 掘って散らばった／積んだ土
      BUILDING:   9,  // 建物グループ（交換所・保管庫・家・1×1×1・入室型）
      GEM:        10, // 互換予約（宝石は宝箱配置へ統一）
      SPRING:     11, // 設置型1×1×1湧き水
      SIGN:       12, // チュートリアル看板（1×1×1・確認で消滅）
      CHEST:      13, // 宝箱・木箱グループ（1×1×1・6面外接アクセス・よじ登り＆運搬対応）
      WET_4:      14  // 地下5層(y=-21..-25・掘削可能)
    },
    BLOCK_COLOR: {
      1:  0xa7f3d0,
      2:  0x86efac,
      3:  0xd4a373,
      4:  0xb07d56,
      5:  0x9c6644,
      6:  0x7f5539,
      7:  0x603813,
      8:  0xc28b59,
      9:  0xd97706,
      10: 0xe879f9,
      11: 0x38bdf8,
      12: 0xf59e0b,
      13: 0xb45309,
      14: 0x603813
    }
  };

  // 6面（東西南北・天地）の共通ベクトル定義
  const FACE_VECTORS = VW.FACE_VECTORS = {
    E: { dx:  1, dy:  0, dz:  0 },
    W: { dx: -1, dy:  0, dz:  0 },
    S: { dx:  0, dy:  0, dz:  1 },
    N: { dx:  0, dy:  0, dz: -1 },
    U: { dx:  0, dy:  1, dz:  0 },
    D: { dx:  0, dy: -1, dz:  0 }
  };

  const B = CONST.BLOCK;
  const TOTAL_CELLS = CONST.SIZE_X * CONST.SIZE_Y * CONST.SIZE_Z;
  const grid = new Uint8Array(TOTAL_CELLS);

  // 初期座標定義
  const DEFAULT_SIGN_POS = { x: 2, y: 5, z: -8 };
  const DEFAULT_BUILDING_POS = {
    exchange: { x: -8, y: 0, z: 2 },
    storage:  { x: -8, y: 0, z: 0 },
    home:     { x: -8, y: 0, z: -2 }
  };

  const SIGN_SPOT = VW.SIGN_SPOT = { x: DEFAULT_SIGN_POS.x, y: DEFAULT_SIGN_POS.y, z: DEFAULT_SIGN_POS.z };

  // 建物グループ（1×1×1統一・entrances配列で出入口面を共通定義・底抜け時は fallenOut:true）
  const EXCHANGE_SPOT = VW.EXCHANGE_SPOT = {
    id: 'exchange',
    group: 'building',
    accessType: 'enter',
    icon: '🏪',
    name: '交換所',
    x: DEFAULT_BUILDING_POS.exchange.x,
    y: DEFAULT_BUILDING_POS.exchange.y,
    z: DEFAULT_BUILDING_POS.exchange.z,
    wRank: 1,
    baseY: DEFAULT_BUILDING_POS.exchange.y,
    roofH: 1,
    entrances: ['E'],
    frontDir: 'E',
    needSoil: 5,
    fallenOut: false
  };

  const STORAGE_SPOT = VW.STORAGE_SPOT = {
    id: 'storage',
    group: 'building',
    accessType: 'enter',
    icon: '📦',
    name: '保管庫',
    x: DEFAULT_BUILDING_POS.storage.x,
    y: DEFAULT_BUILDING_POS.storage.y,
    z: DEFAULT_BUILDING_POS.storage.z,
    wRank: 1,
    baseY: DEFAULT_BUILDING_POS.storage.y,
    roofH: 1,
    entrances: ['E'],
    frontDir: 'E',
    fallenOut: false
  };

  const HOME_SPOT = VW.HOME_SPOT = {
    id: 'home',
    group: 'building',
    accessType: 'enter',
    icon: '🏠',
    name: '家',
    x: DEFAULT_BUILDING_POS.home.x,
    y: DEFAULT_BUILDING_POS.home.y,
    z: DEFAULT_BUILDING_POS.home.z,
    wRank: 1,
    baseY: DEFAULT_BUILDING_POS.home.y,
    roofH: 1,
    entrances: ['E'],
    frontDir: 'E',
    fallenOut: false
  };

  const BUILDINGS = VW.BUILDINGS = [EXCHANGE_SPOT, STORAGE_SPOT, HOME_SPOT];

  // 宝箱グループ：地上テスト用1個 ＋ 地下1〜5層の中央各1個（名称はすべて「宝箱」へ統一）
  function createDefaultChests() {
    return [
      {
        id: 'chest_ground_1',
        kind: 'chest',
        group: 'container',
        accessType: 'adjacent6',
        icon: '🧰',
        name: '宝箱',
        layer: 0,
        x: 4,
        y: 0,
        z: 2,
        facing: 'W',
        opened: false,
        inspected: false,
        loot: [{ id: 'seed', count: 1, initial: true }]
      },
      {
        id: 'chest_ug_1',
        kind: 'chest',
        group: 'container',
        accessType: 'adjacent6',
        icon: '🧰',
        name: '宝箱',
        layer: 1,
        x: 2,
        y: -3,
        z: 2,
        facing: 'S',
        opened: false,
        inspected: false,
        loot: [{ id: 'gem', count: 1, points: 10, initial: true }]
      },
      {
        id: 'chest_ug_2',
        kind: 'chest',
        group: 'container',
        accessType: 'adjacent6',
        icon: '🧰',
        name: '宝箱',
        layer: 2,
        x: 2,
        y: -8,
        z: 2,
        facing: 'S',
        opened: false,
        inspected: false,
        loot: [{ id: 'gem', count: 1, points: 30, initial: true }]
      },
      {
        id: 'chest_ug_3',
        kind: 'chest',
        group: 'container',
        accessType: 'adjacent6',
        icon: '🧰',
        name: '宝箱',
        layer: 3,
        x: 2,
        y: -13,
        z: 2,
        facing: 'S',
        opened: false,
        inspected: false,
        loot: [{ id: 'gem', count: 1, points: 50, initial: true }]
      },
      {
        id: 'chest_ug_4',
        kind: 'chest',
        group: 'container',
        accessType: 'adjacent6',
        icon: '🧰',
        name: '宝箱',
        layer: 4,
        x: 2,
        y: -18,
        z: 2,
        facing: 'S',
        opened: false,
        inspected: false,
        loot: [{ id: 'gem', count: 1, points: 80, initial: true }]
      },
      {
        id: 'chest_ug_5',
        kind: 'chest',
        group: 'container',
        accessType: 'adjacent6',
        icon: '🧰',
        name: '宝箱',
        layer: 5,
        x: 2,
        y: -23,
        z: 2,
        facing: 'S',
        opened: false,
        inspected: false,
        loot: [{ id: 'gem', count: 1, points: 100, initial: true }]
      }
    ];
  }

  VW.items = [];
  VW.chests = createDefaultChests();

  function inBounds(x, y, z) {
    return x >= CONST.MIN_X && x <= CONST.MAX_X
      && y >= CONST.MIN_Y && y <= CONST.MAX_Y
      && z >= CONST.MIN_Z && z <= CONST.MAX_Z;
  }

  function idxOf(x, y, z) {
    return ((x - CONST.MIN_X) * CONST.SIZE_Y + (y - CONST.MIN_Y)) * CONST.SIZE_Z + (z - CONST.MIN_Z);
  }

  function isLandXZ(x, z) {
    return x >= CONST.MIN_X && x <= CONST.MAX_X && z >= CONST.MIN_Z && z <= CONST.MAX_Z;
  }

  function isSeaXZ(x, z) {
    return !isLandXZ(x, z)
      && x >= CONST.SEA_MIN_X && x <= CONST.SEA_MAX_X
      && z >= CONST.SEA_MIN_Z && z <= CONST.SEA_MAX_Z;
  }

  function isWaterfallXZ(x, z) {
    return x < CONST.SEA_MIN_X || x > CONST.SEA_MAX_X || z < CONST.SEA_MIN_Z || z > CONST.SEA_MAX_Z;
  }

  function voxelToWorldX(x) { return (x - 2) * CONST.SUB_SIZE; }
  function voxelToWorldY(y) { return y * CONST.SUB_SIZE; }
  function voxelToWorldZ(z) { return (z - 2) * CONST.SUB_SIZE; }

  function getFootprintBounds(wRank) {
    const w = Math.max(1, Math.min(5, Math.round(wRank || 1)));
    return { minOff: -Math.floor((w - 1) / 2), maxOff: Math.floor(w / 2) };
  }

  function getFootprintRect(x, z, wRank) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    const minX = Math.round(x) + minOff;
    const maxX = Math.round(x) + maxOff;
    const minZ = Math.round(z) + minOff;
    const maxZ = Math.round(z) + maxOff;
    return {
      minX, maxX, minZ, maxZ,
      centerWX: ((minX + maxX) * 0.5 - 2) * CONST.SUB_SIZE,
      centerWZ: ((minZ + maxZ) * 0.5 - 2) * CONST.SUB_SIZE
    };
  }

  function getEdgeDist(ax, az, wA, bx, bz, wB) {
    const rA = getFootprintRect(ax, az, wA);
    const rB = getFootprintRect(bx, bz, wB);
    const dx = Math.max(0, rB.minX - rA.maxX, rA.minX - rB.maxX);
    const dz = Math.max(0, rB.minZ - rA.maxZ, rA.minZ - rB.maxZ);
    return dx + dz;
  }

  function getChebyshevDist(ax, az, wA, bx, bz, wB) {
    const rA = getFootprintRect(ax, az, wA);
    const rB = getFootprintRect(bx, bz, wB);
    const dx = Math.max(0, rB.minX - rA.maxX, rA.minX - rB.maxX);
    const dz = Math.max(0, rB.minZ - rA.maxZ, rA.minZ - rB.maxZ);
    return Math.max(dx, dz);
  }

  function getChebyshevDistToCell(ax, az, wA, cx, cz) {
    const r = getFootprintRect(ax, az, wA);
    const dx = Math.max(0, cx - r.maxX, r.minX - cx);
    const dz = Math.max(0, cz - r.maxZ, r.minZ - cz);
    return Math.max(dx, dz);
  }

  function getAngleBetween(ax, az, wA, bx, bz, wB) {
    const rA = getFootprintRect(ax, az, wA);
    const rB = getFootprintRect(bx, bz, wB);
    return Math.atan2(rB.centerWX - rA.centerWX, rB.centerWZ - rA.centerWZ);
  }

  function getDirNameBetween(ax, az, wA, bx, bz, wB) {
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

  // --- 6面隣接判定（東西南北・上下のみ許可、斜め禁止） ---
  function isFaceAdjacent6(ax, ay, az, bx, by, bz) {
    const d = Math.abs(Math.round(ax) - Math.round(bx))
      + Math.abs(Math.round(ay) - Math.round(by))
      + Math.abs(Math.round(az) - Math.round(bz));
    return d === 1;
  }

  // --- 建物（入室型）の座標・ドア面判定ヘルパー（entrances配列ベース・正面＆ドア側斜め＆1段低よじ登り対応） ---
  function getBuildingAt(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    for (let i = 0; i < BUILDINGS.length; i++) {
      const b = BUILDINGS[i];
      if (!b || b.fallenOut) continue;
      const by = Number.isFinite(b.y) ? b.y : (b.baseY || 0);
      if (ix === b.x && iy === by && iz === b.z) return b;
    }
    return null;
  }

  function isInsideBuilding(x, y, z, spot = null) {
    const b = getBuildingAt(x, y, z);
    if (!b) return false;
    return spot ? (b.id === spot.id) : true;
  }

  // 正面入口1マス（1段低い床からのよじ登り含む）
  function isAtBuildingEntrance(x, y, z, spot) {
    if (!spot || spot.fallenOut) return false;
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    const by = Number.isFinite(spot.y) ? spot.y : (spot.baseY || 0);
    const faces = Array.isArray(spot.entrances) && spot.entrances.length ? spot.entrances : [spot.frontDir || 'E'];
    for (let i = 0; i < faces.length; i++) {
      const v = FACE_VECTORS[faces[i]];
      if (!v) continue;
      if (ix !== spot.x + v.dx || iz !== spot.z + v.dz) continue;
      if (iy === by + v.dy) return true;
      // 水平入口面は、床が1段下がった位置(by - 1)からでもドア前が空いていればよじ登って入室可
      if (v.dy === 0 && iy === by - 1 && !isSolid(ix, by, iz)) return true;
    }
    return false;
  }

  // ドア側の斜め手前マス（例：東ドアなら北東・南東の2マス。ドア正面が空いていれば斜め1手で直接入室可）
  function isAtBuildingDiagonalEntrance(x, y, z, spot) {
    if (!spot || spot.fallenOut) return false;
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    const by = Number.isFinite(spot.y) ? spot.y : (spot.baseY || 0);
    if (iy !== by && iy !== by - 1) return false;
    const faces = Array.isArray(spot.entrances) && spot.entrances.length ? spot.entrances : [spot.frontDir || 'E'];
    for (let i = 0; i < faces.length; i++) {
      const v = FACE_VECTORS[faces[i]];
      if (!v || v.dy !== 0) continue;
      const ex = spot.x + v.dx;
      const ez = spot.z + v.dz;
      // ドア正面が塞がっている場合は斜めからも入れない
      if (isSolid(ex, by, ez)) continue;
      const isDiagFront = (v.dx !== 0)
        ? (ix === ex && Math.abs(iz - spot.z) === 1)
        : (iz === ez && Math.abs(ix - spot.x) === 1);
      if (!isDiagFront) continue;
      // 1段低い位置から斜めよじ登り入室する場合は頭上(ix, by, iz)が空いていること
      if (iy === by - 1 && isSolid(ix, by, iz)) continue;
      return true;
    }
    return false;
  }

  function isAtFacilityFront(x, y, z, wRank, spot) {
    return isAtBuildingEntrance(x, y, z, spot);
  }

  function canEnterBuildingFrom(fromX, fromY, fromZ, toX, toY, toZ) {
    const ix = Math.round(toX), iy = Math.round(toY), iz = Math.round(toZ);
    const fx = Math.round(fromX), fy = Math.round(fromY), fz = Math.round(fromZ);
    let b = getBuildingAt(ix, iy, iz);
    // 入口前（正面・斜め手前）が1段低い場合、水平移動先(toX, toZ)の1段上(iy + 1)にある建物へよじ登り入室を許可
    if (!b && iy === fy && (ix !== fx || iz !== fz)) {
      b = getBuildingAt(ix, iy + 1, iz);
    }
    if (!b || b.accessType !== 'enter') return null;
    if (isAtBuildingEntrance(fx, fy, fz, b)) return b;
    if (isAtBuildingDiagonalEntrance(fx, fy, fz, b)) return b;
    return null;
  }

  function canExitBuildingTo(fromX, fromY, fromZ, toX, toY, toZ) {
    const b = getBuildingAt(fromX, fromY, fromZ);
    if (!b || b.accessType !== 'enter') return true;
    return isAtBuildingEntrance(toX, toY, toZ, b);
  }

  // --- 宝箱・木箱グループ ---
  function getChests() {
    return Array.isArray(VW.chests) ? VW.chests : [];
  }

  function getChestAt(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    return getChests().find(c => c && c.x === ix && c.y === iy && c.z === iz) || null;
  }

  // 宝箱が6面のいずれかで空気(AIR)に面して露出しているか（埋蔵状態の透視防止）
  function isChestExposed(ch) {
    if (!ch) return false;
    const x = Math.round(ch.x), y = Math.round(ch.y), z = Math.round(ch.z);
    return get(x + 1, y, z) === B.AIR || get(x - 1, y, z) === B.AIR
      || get(x, y + 1, z) === B.AIR || get(x, y - 1, z) === B.AIR
      || get(x, y, z + 1) === B.AIR || get(x, y, z - 1) === B.AIR;
  }

  function findAdjacentChests6(x, y, z) {
    return getChests().filter(c => c && isFaceAdjacent6(x, y, z, c.x, c.y, c.z));
  }

  // 空の宝箱をワールドから持ち上げて取り外す
  function takeChestOut(chestId) {
    if (!chestId || !Array.isArray(VW.chests)) return null;
    const idx = VW.chests.findIndex(c => c && c.id === chestId);
    if (idx < 0) return null;
    const ch = VW.chests[idx];
    if (get(ch.x, ch.y, ch.z) === B.CHEST) {
      set(ch.x, ch.y, ch.z, B.AIR);
    }
    VW.chests.splice(idx, 1);
    return JSON.parse(JSON.stringify(ch));
  }

  // 抱えて運んだ宝箱を指定座標へ再配置する
  function placeChestAt(chestData, x, y, z, facing = null) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    if (!inBounds(ix, iy, iz) || isSolid(ix, iy, iz)) return null;
    if (!Array.isArray(VW.chests)) VW.chests = [];
    const base = (chestData && typeof chestData === 'object') ? JSON.parse(JSON.stringify(chestData)) : {};
    const placed = {
      id: String(base.id || `chest_${Date.now()}`),
      kind: String(base.kind || 'chest'),
      group: 'container',
      accessType: 'adjacent6',
      icon: String(base.icon || '🧰'),
      name: '宝箱',
      layer: Number.isFinite(Number(base.layer)) ? Math.round(Number(base.layer)) : 0,
      x: ix,
      y: iy,
      z: iz,
      facing: String(facing || base.facing || 'W'),
      opened: false,
      inspected: Boolean(base.inspected || base.opened),
      loot: Array.isArray(base.loot) ? base.loot : []
    };
    VW.chests.push(placed);
    set(ix, iy, iz, B.CHEST);
    return placed;
  }

  // 範囲外（底辺 y < -25 を含む）はすべて完全な空間(AIR)
  function get(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    if (!inBounds(ix, iy, iz)) return B.AIR;
    return grid[idxOf(ix, iy, iz)];
  }

  function set(x, y, z, blockId) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    if (!inBounds(ix, iy, iz)) return false;
    grid[idxOf(ix, iy, iz)] = blockId;
    return true;
  }

  function isSolid(x, y, z) { return get(x, y, z) !== B.AIR; }
  function isOpaqueTerrain(x, y, z) {
    const id = get(x, y, z);
    return id !== B.AIR && id !== B.BUILDING && id !== B.SPRING && id !== B.SIGN && id !== B.CHEST;
  }
  function isLooseSoil(x, y, z) { return get(x, y, z) === B.LOOSE_SOIL; }
  function isBuilding(x, y, z) { return get(x, y, z) === B.BUILDING; }
  function isGem(x, y, z) { return get(x, y, z) === B.GEM; }
  function isSpringBlock(x, y, z) { return get(x, y, z) === B.SPRING; }
  function isSignBlock(x, y, z) { return get(x, y, z) === B.SIGN; }
  function isChestBlock(x, y, z) { return get(x, y, z) === B.CHEST; }

  function getSignPos() {
    if (inBounds(SIGN_SPOT.x, SIGN_SPOT.y, SIGN_SPOT.z) && get(SIGN_SPOT.x, SIGN_SPOT.y, SIGN_SPOT.z) === B.SIGN) {
      return { x: SIGN_SPOT.x, y: SIGN_SPOT.y, z: SIGN_SPOT.z };
    }
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let y = CONST.MIN_Y; y <= CONST.MAX_Y; y++) {
        for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
          if (grid[idxOf(x, y, z)] === B.SIGN) {
            SIGN_SPOT.x = x;
            SIGN_SPOT.y = y;
            SIGN_SPOT.z = z;
            return { x, y, z };
          }
        }
      }
    }
    return null;
  }

  function getBuildingNameAt(x, z, y = 0) {
    const b = getBuildingAt(x, y, z) || BUILDINGS.find(sp => sp && !sp.fallenOut && sp.x === Math.round(x) && sp.z === Math.round(z));
    return b ? b.name : '建物';
  }

  // 外周保護・最下層保護を完全撤廃（地下5層15,625マスすべて制限なし）
  function isWaterProtected() {
    return false;
  }

  function isDiggable(x, y, z) {
    const id = get(x, y, z);
    if (id === B.AIR || id === B.BEDROCK || id === B.BUILDING || id === B.SPRING || id === B.SIGN || id === B.CHEST) return false;
    return true;
  }

  // 描画用の露出判定（建物・宝箱の下の土も3D描画上で穴にならないよう描画する）
  function isExposed(x, y, z) {
    if (!isOpaqueTerrain(x, y, z)) return false;
    return !isOpaqueTerrain(x + 1, y, z) || !isOpaqueTerrain(x - 1, y, z)
      || !isOpaqueTerrain(x, y + 1, z) || !isOpaqueTerrain(x, y - 1, z)
      || !isOpaqueTerrain(x, y, z + 1) || !isOpaqueTerrain(x, y, z - 1);
  }

  // 掘削用の露出判定：6隣接のいずれかが空間(AIR)に面して見えている土ブロックのみ掘れる
  // （建物・宝箱・看板の真下の土は、周囲・手前を掘って見えた時点で掘り落とせる共通ルール）
  function isDigExposed(x, y, z) {
    if (!isOpaqueTerrain(x, y, z)) return false;
    return get(x + 1, y, z) === B.AIR || get(x - 1, y, z) === B.AIR
      || get(x, y + 1, z) === B.AIR || get(x, y - 1, z) === B.AIR
      || get(x, y, z + 1) === B.AIR || get(x, y, z - 1) === B.AIR;
  }

  function getPlacedSprings() {
    const list = [];
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let y = CONST.MIN_Y; y <= CONST.MAX_Y; y++) {
        for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
          if (grid[idxOf(x, y, z)] === B.SPRING) list.push({ x, y, z });
        }
      }
    }
    return list;
  }

  function checkAndCollapseSprings() {
    let collapsed = 0;
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let y = CONST.MIN_Y; y <= CONST.MAX_Y; y++) {
        for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
          if (grid[idxOf(x, y, z)] !== B.SPRING) continue;
          const below = get(x, y - 1, z);
          if (below === B.AIR || below === B.SPRING) {
            grid[idxOf(x, y, z)] = B.AIR;
            collapsed++;
          }
        }
      }
    }
    return collapsed;
  }

  // --- 重力落下処理：建物・宝箱・看板・アイテムすべて空間がある限り下へ落下（底抜け時は領域外へ落下） ---
  function settleGravityStructures() {
    const result = {
      fellBuildings: [],
      fellOutBuildings: [],
      fellChests: [],
      fellOutChests: [],
      fellSigns: [],
      fellOutSigns: [],
      fellItems: 0,
      fellOutItems: 0
    };
    const bStartY = new Map();
    const cStartY = new Map();
    let signStart = null;

    let changed = true;
    let safety = 0;
    while (changed && safety < 80) {
      changed = false;
      safety++;

      // 1. 建物（1×1×1）
      for (let i = 0; i < BUILDINGS.length; i++) {
        const b = BUILDINGS[i];
        if (!b || b.fallenOut) continue;
        const curY = Number.isFinite(b.y) ? Math.round(b.y) : Math.round(b.baseY || 0);
        if (curY >= CONST.MIN_Y && !isSolid(b.x, curY - 1, b.z)) {
          if (!bStartY.has(b.id)) bStartY.set(b.id, curY);
          if (get(b.x, curY, b.z) === B.BUILDING) set(b.x, curY, b.z, B.AIR);
          let ny = curY - 1;
          while (ny >= CONST.MIN_Y && !isSolid(b.x, ny - 1, b.z)) {
            ny--;
          }
          if (ny < CONST.MIN_Y) {
            b.y = CONST.VOID_Y;
            b.baseY = CONST.VOID_Y;
            b.fallenOut = true;
            result.fellOutBuildings.push({ id: b.id, name: b.name || '建物', x: b.x, fromY: bStartY.get(b.id), z: b.z });
          } else {
            b.y = ny;
            b.baseY = ny;
            set(b.x, ny, b.z, B.BUILDING);
          }
          changed = true;
        }
      }

      // 2. 宝箱（1×1×1）
      const chests = getChests();
      for (let i = chests.length - 1; i >= 0; i--) {
        const c = chests[i];
        if (!c) continue;
        const curY = Math.round(Number(c.y) || 0);
        if (curY >= CONST.MIN_Y && !isSolid(c.x, curY - 1, c.z)) {
          if (!cStartY.has(c.id)) cStartY.set(c.id, curY);
          if (get(c.x, curY, c.z) === B.CHEST) set(c.x, curY, c.z, B.AIR);
          let ny = curY - 1;
          while (ny >= CONST.MIN_Y && !isSolid(c.x, ny - 1, c.z)) {
            ny--;
          }
          if (ny < CONST.MIN_Y) {
            result.fellOutChests.push({ id: c.id, name: '宝箱', x: c.x, fromY: cStartY.get(c.id), z: c.z });
            chests.splice(i, 1);
          } else {
            c.y = ny;
            set(c.x, ny, c.z, B.CHEST);
          }
          changed = true;
        }
      }

      // 3. 看板（1×1×1）
      const sp = getSignPos();
      if (sp && sp.y >= CONST.MIN_Y && !isSolid(sp.x, sp.y - 1, sp.z)) {
        if (!signStart) signStart = { x: sp.x, y: sp.y, z: sp.z };
        set(sp.x, sp.y, sp.z, B.AIR);
        let ny = sp.y - 1;
        while (ny >= CONST.MIN_Y && !isSolid(sp.x, ny - 1, sp.z)) {
          ny--;
        }
        if (ny < CONST.MIN_Y) {
          SIGN_SPOT.y = CONST.VOID_Y;
          result.fellOutSigns.push({ x: sp.x, fromY: signStart.y, z: sp.z });
        } else {
          set(sp.x, ny, sp.z, B.SIGN);
          SIGN_SPOT.x = sp.x;
          SIGN_SPOT.y = ny;
          SIGN_SPOT.z = sp.z;
        }
        changed = true;
      }
    }

    // 4. 落ちているアイテム（底抜け時は下へ落下消滅）
    for (let i = (VW.items || []).length - 1; i >= 0; i--) {
      const it = VW.items[i];
      if (!it || it.count <= 0) continue;
      if (isLandXZ(it.x, it.z)) {
        const ny = findFloorBelowCell(it.x, it.y + 1, it.z);
        if (ny < CONST.MIN_Y) {
          VW.items.splice(i, 1);
          result.fellOutItems++;
        } else if (ny < it.y) {
          it.y = ny;
          result.fellItems++;
        }
      }
    }

    bStartY.forEach((fromY, id) => {
      const b = BUILDINGS.find(x => x && x.id === id);
      if (b && !b.fallenOut && b.y < fromY) {
        result.fellBuildings.push({ id: b.id, name: b.name || '建物', x: b.x, fromY, toY: b.y, z: b.z });
      }
    });
    cStartY.forEach((fromY, id) => {
      const c = getChests().find(x => x && x.id === id);
      if (c && c.y < fromY) {
        result.fellChests.push({ id: c.id, name: '宝箱', x: c.x, fromY, toY: c.y, z: c.z });
      }
    });
    if (signStart) {
      const spNow = getSignPos();
      if (spNow && spNow.y < signStart.y) {
        result.fellSigns.push({ x: spNow.x, fromY: signStart.y, toY: spNow.y, z: spNow.z });
      }
    }

    return result;
  }

  function isSpringOverlap() { return false; }

  // 底辺(MIN_Y=-25)まで床がなければ VOID_Y(-26) を返す
  function findFloorBelowCell(x, startY, z) {
    const ix = Math.round(x), iz = Math.round(z);
    const sy = Math.min(CONST.MAX_Y + 1, Math.floor(startY));
    for (let y = sy - 1; y >= CONST.MIN_Y; y--) {
      if (isSolid(ix, y, iz)) return y + 1;
    }
    return CONST.VOID_Y;
  }

  function findFootprintFloorBelow(x, startY, z, wRank = 1) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    const samples = [];
    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = Math.round(x) + ox;
        const cz = Math.round(z) + oz;
        if (!isLandXZ(cx, cz)) continue;
        samples.push(findFloorBelowCell(cx, startY, cz));
      }
    }
    if (!samples.length) return CONST.VOID_Y;
    samples.sort((a, b) => a - b);
    return samples[Math.floor((samples.length - 1) / 2)];
  }

  function getCeilingClearance(x, footY, z, wRank = 1) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    let minClear = 25;
    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = Math.round(x) + ox;
        const cz = Math.round(z) + oz;
        if (!isLandXZ(cx, cz)) continue;
        let clear = 0;
        for (let h = 0; h < 25; h++) {
          if (isSolid(cx, footY + h, cz)) break;
          clear++;
        }
        if (clear < minClear) minClear = clear;
      }
    }
    return minClear;
  }

  function hasCeilingAbove(x, footY, z, bodyH = 1, wRank = 1) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = Math.round(x) + ox;
        const cz = Math.round(z) + oz;
        if (!isLandXZ(cx, cz)) continue;
        for (let y = footY + bodyH; y <= CONST.MAX_Y; y++) {
          if (isSolid(cx, y, cz)) return true;
        }
      }
    }
    return false;
  }

  function isOnBuildingRoof(x, footY, z, wRank = 1) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        if (isBuilding(Math.round(x) + ox, footY - 1, Math.round(z) + oz)) return true;
      }
    }
    return false;
  }

  // 3Dセル単位の視線遮蔽チェック（始点セルと終点セルのみスキップし、上下の土ブロックを透過させない）
  function hasLineOfSight(sx, sy, sz, tx, ty, tz, selfW = 1, targetW = 1) {
    const dx = tx - sx, dy = ty - sy, dz = tz - sz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 1.05) return true;

    const rSelf = getFootprintRect(sx, sz, selfW);
    const rTgt = getFootprintRect(tx, tz, targetW);
    const selfCellY = Math.floor(sy);
    const tgtCellY = Math.floor(ty);
    const steps = Math.max(4, Math.ceil(dist * 3));

    for (let i = 1; i < steps; i++) {
      const u = i / steps;
      const px = Math.round(sx + dx * u);
      const py = Math.floor(sy + dy * u);
      const pz = Math.round(sz + dz * u);

      if (py === selfCellY && px >= rSelf.minX && px <= rSelf.maxX && pz >= rSelf.minZ && pz <= rSelf.maxZ) continue;
      if (py === tgtCellY && px >= rTgt.minX && px <= rTgt.maxX && pz >= rTgt.minZ && pz <= rTgt.maxZ) continue;
      if (!isLandXZ(px, pz)) continue;
      if (isSolid(px, py, pz)) return false;
    }
    return true;
  }

  function addItem(id, x, y, z, count = 1) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    const hit = VW.items.find(it => it.id === id && it.x === ix && it.y === iy && it.z === iz);
    if (hit) hit.count += count;
    else VW.items.push({ id, x: ix, y: iy, z: iz, count });
  }

  function removeItemAt(index, count = 1) {
    if (index < 0 || index >= VW.items.length) return false;
    VW.items[index].count -= count;
    if (VW.items[index].count <= 0) VW.items.splice(index, 1);
    return true;
  }

  function getVitalFacilities() {
    const list = BUILDINGS.filter(b => b && !b.fallenOut).map(b => {
      const by = Number.isFinite(b.y) ? b.y : (b.baseY || 0);
      return {
        id: b.id,
        group: b.group,
        accessType: b.accessType,
        icon: b.icon,
        name: b.name,
        x: b.x,
        y: by,
        z: b.z,
        wRank: b.wRank,
        entrances: b.entrances,
        frontDir: b.frontDir,
        needSoil: b.needSoil,
        floorY: by,
        eyeTargetY: by + 0.6
      };
    });
    getPlacedSprings().forEach((sp) => {
      list.push({
        id: `spring_${sp.x}_${sp.y}_${sp.z}`,
        isPlacedSpring: true,
        icon: '💧',
        name: '湧き水',
        x: sp.x,
        y: sp.y,
        z: sp.z,
        wRank: 1,
        floorY: sp.y,
        eyeTargetY: sp.y + 0.6
      });
    });
    return list;
  }

  // 地下1〜5層すべて掘削可能な土ブロック（岩盤なし）
  function getDefaultLayerBlock(y) {
    if (y === -1) return B.GRASS_TOP;
    if (y === -2) return B.GRASS_MID;
    if (y >= -5)  return B.SOIL;   // 地下1層目
    if (y >= -10) return B.WET_1;  // 地下2層目
    if (y >= -15) return B.WET_2;  // 地下3層目
    if (y >= -20) return B.WET_3;  // 地下4層目
    return B.WET_4;                // 地下5層目（掘削可能）
  }

  function enforceStaticStructures() {
    // 座標リストと一致しない残留BUILDING/CHESTブロックを掃除（外周・最下層の自動埋め戻しは全撤廃）
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let y = CONST.MIN_Y; y <= CONST.MAX_Y; y++) {
        for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
          const idx = idxOf(x, y, z);
          const blk = grid[idx];
          if (blk === B.BEDROCK) {
            grid[idx] = B.WET_4;
          } else if (blk === B.BUILDING && !getBuildingAt(x, y, z)) {
            grid[idx] = B.AIR;
          } else if (blk === B.CHEST && !getChestAt(x, y, z)) {
            grid[idx] = B.AIR;
          }
        }
      }
    }

    // 1×1×1建物グループ配置（底抜け済みは配置しない）
    BUILDINGS.forEach(b => {
      if (!b || b.fallenOut) return;
      const by = Math.max(CONST.MIN_Y, Math.min(CONST.MAX_Y, Math.round(Number.isFinite(b.y) ? b.y : (b.baseY || 0))));
      b.y = by;
      b.baseY = by;
      set(b.x, b.y, b.z, B.BUILDING);
    });

    // 1×1×1宝箱グループ配置
    if (!Array.isArray(VW.chests)) VW.chests = [];
    VW.chests.forEach(c => {
      if (!c) return;
      c.name = '宝箱';
      c.y = Math.max(CONST.MIN_Y, Math.min(CONST.MAX_Y, Math.round(Number(c.y) || 0)));
      set(c.x, c.y, c.z, B.CHEST);
    });
  }

  function resetBuildingAndSignPositions() {
    EXCHANGE_SPOT.x = DEFAULT_BUILDING_POS.exchange.x;
    EXCHANGE_SPOT.y = DEFAULT_BUILDING_POS.exchange.y;
    EXCHANGE_SPOT.baseY = DEFAULT_BUILDING_POS.exchange.y;
    EXCHANGE_SPOT.z = DEFAULT_BUILDING_POS.exchange.z;
    EXCHANGE_SPOT.fallenOut = false;

    STORAGE_SPOT.x = DEFAULT_BUILDING_POS.storage.x;
    STORAGE_SPOT.y = DEFAULT_BUILDING_POS.storage.y;
    STORAGE_SPOT.baseY = DEFAULT_BUILDING_POS.storage.y;
    STORAGE_SPOT.z = DEFAULT_BUILDING_POS.storage.z;
    STORAGE_SPOT.fallenOut = false;

    HOME_SPOT.x = DEFAULT_BUILDING_POS.home.x;
    HOME_SPOT.y = DEFAULT_BUILDING_POS.home.y;
    HOME_SPOT.baseY = DEFAULT_BUILDING_POS.home.y;
    HOME_SPOT.z = DEFAULT_BUILDING_POS.home.z;
    HOME_SPOT.fallenOut = false;

    SIGN_SPOT.x = DEFAULT_SIGN_POS.x;
    SIGN_SPOT.y = DEFAULT_SIGN_POS.y;
    SIGN_SPOT.z = DEFAULT_SIGN_POS.z;
  }

  function resetToDefault() {
    grid.fill(B.AIR);
    resetBuildingAndSignPositions();

    // 地下5層（25×25×25 = 15,625マス）をすべて掘削可能な土ブロックで生成
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
        for (let y = CONST.MIN_Y; y <= -1; y++) {
          set(x, y, z, getDefaultLayerBlock(y));
        }
      }
    }

    // 北側の丘＆5段スロープ階段（通常の土と同じ扱いで掘削可能）
    for (let x = 0; x <= 4; x++) {
      for (let z = -10; z <= -6; z++) {
        for (let y = 0; y <= 4; y++) {
          const blk = (y === 4) ? B.GRASS_TOP : (y === 3 ? B.GRASS_MID : B.SOIL);
          set(x, y, z, blk);
        }
      }
      for (let z = -5; z <= -1; z++) {
        const topH = -z;
        for (let y = 0; y < topH; y++) {
          const blk = (y === topH - 1) ? B.GRASS_TOP : (y === topH - 2 ? B.GRASS_MID : B.SOIL);
          set(x, y, z, blk);
        }
      }
    }

    // 階段先の地上ブロック上部中央(2,5,-8)に1×1×1チュートリアル看板を配置
    set(SIGN_SPOT.x, SIGN_SPOT.y, SIGN_SPOT.z, B.SIGN);

    // 地上宝箱1個 ＋ 地下1〜5層の中央宝箱5個を配置
    VW.chests = createDefaultChests();
    enforceStaticStructures();
    VW.items = [];
  }

  function forEachExposedVoxel(cb) {
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      const wx = voxelToWorldX(x);
      for (let y = CONST.MIN_Y; y <= CONST.MAX_Y; y++) {
        const wy = y * CONST.SUB_SIZE + 0.10;
        for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
          const id = grid[idxOf(x, y, z)];
          if (id === B.AIR || id === B.BUILDING || id === B.SPRING || id === B.SIGN || id === B.CHEST) continue;
          const forceGreenBottom = (y === -2);
          if (!forceGreenBottom && !isExposed(x, y, z)) continue;
          cb(x, y, z, id, wx, wy, voxelToWorldZ(z));
        }
      }
    }
  }

  function exportState() {
    const rle = [];
    let cur = grid[0], cnt = 1;
    for (let i = 1; i < TOTAL_CELLS; i++) {
      if (grid[i] === cur) {
        cnt++;
      } else {
        rle.push(cur, cnt);
        cur = grid[i];
        cnt = 1;
      }
    }
    rle.push(cur, cnt);
    return {
      v: 9,
      rle,
      buildings: BUILDINGS.map(b => ({
        id: b.id,
        x: b.x,
        y: Number.isFinite(b.y) ? b.y : (b.baseY || 0),
        z: b.z,
        fallenOut: Boolean(b.fallenOut)
      })),
      items: JSON.parse(JSON.stringify(VW.items || [])),
      chests: JSON.parse(JSON.stringify(VW.chests || []))
    };
  }

  function importState(saved) {
    if (!saved || !Array.isArray(saved.rle) || saved.rle.length < 2) {
      resetToDefault();
      return false;
    }
    grid.fill(B.AIR);
    resetBuildingAndSignPositions();

    let pos = 0;
    for (let i = 0; i < saved.rle.length; i += 2) {
      const rawVal = Number(saved.rle[i]) || 0;
      const val = (rawVal === B.BEDROCK) ? B.WET_4 : rawVal;
      const cnt = Number(saved.rle[i + 1]) || 0;
      const end = Math.min(TOTAL_CELLS, pos + cnt);
      for (let p = pos; p < end; p++) grid[p] = val;
      pos = end;
      if (pos >= TOTAL_CELLS) break;
    }

    if (Array.isArray(saved.buildings)) {
      saved.buildings.forEach(sb => {
        if (!sb || !sb.id) return;
        const target = BUILDINGS.find(b => b && b.id === sb.id);
        if (!target) return;
        if (Number.isFinite(Number(sb.x))) target.x = Math.round(Number(sb.x));
        if (Number.isFinite(Number(sb.y))) {
          target.y = Math.round(Number(sb.y));
          target.baseY = target.y;
        }
        if (Number.isFinite(Number(sb.z))) target.z = Math.round(Number(sb.z));
        target.fallenOut = Boolean(sb.fallenOut);
      });
    }

    VW.items = Array.isArray(saved.items)
      ? saved.items.map(it => ({
        id: String(it.id || 'onigiri'),
        x: Math.round(Number(it.x) || 0),
        y: Math.round(Number(it.y) || 0),
        z: Math.round(Number(it.z) || 0),
        count: Math.max(1, Math.round(Number(it.count) || 1))
      }))
      : [];

    if (Array.isArray(saved.chests)) {
      VW.chests = saved.chests.map(c => {
        const openedFlag = Boolean(c.opened);
        const inspectedFlag = (c.inspected !== undefined) ? Boolean(c.inspected) : openedFlag;
        return {
          id: String(c.id || 'chest_ground_1'),
          kind: String(c.kind || 'chest'),
          group: 'container',
          accessType: 'adjacent6',
          icon: String(c.icon || '🧰'),
          name: '宝箱',
          layer: Number.isFinite(Number(c.layer)) ? Math.round(Number(c.layer)) : 0,
          x: Math.round(Number(c.x) || 4),
          y: Math.round(Number(c.y) || 0),
          z: Math.round(Number(c.z) || 2),
          facing: String(c.facing || 'W'),
          opened: openedFlag,
          inspected: inspectedFlag,
          loot: Array.isArray(c.loot)
            ? c.loot.filter(l => l && l.id && Number(l.count) > 0).map(l => {
                const out = {
                  id: String(l.id),
                  count: Math.floor(Number(l.count)),
                  initial: (l.initial !== undefined) ? Boolean(l.initial) : !inspectedFlag
                };
                if (Number.isFinite(Number(l.points)) && Number(l.points) > 0) {
                  out.points = Math.floor(Number(l.points));
                }
                return out;
              })
            : []
        };
      });
    } else {
      VW.chests = createDefaultChests();
    }

    enforceStaticStructures();
    settleGravityStructures();
    checkAndCollapseSprings();
    return true;
  }

  resetToDefault();

  VW.inBounds = inBounds;
  VW.isLandXZ = isLandXZ;
  VW.isSeaXZ = isSeaXZ;
  VW.isWaterfallXZ = isWaterfallXZ;
  VW.voxelToWorldX = voxelToWorldX;
  VW.voxelToWorldY = voxelToWorldY;
  VW.voxelToWorldZ = voxelToWorldZ;
  VW.getFootprintBounds = getFootprintBounds;
  VW.getFootprintRect = getFootprintRect;
  VW.getEdgeDist = getEdgeDist;
  VW.getChebyshevDist = getChebyshevDist;
  VW.getChebyshevDistToCell = getChebyshevDistToCell;
  VW.getAngleBetween = getAngleBetween;
  VW.getDirNameBetween = getDirNameBetween;
  VW.getFrontEdgeOffset = getFrontEdgeOffset;
  VW.isFaceAdjacent6 = isFaceAdjacent6;
  VW.getBuildingAt = getBuildingAt;
  VW.isInsideBuilding = isInsideBuilding;
  VW.isAtBuildingEntrance = isAtBuildingEntrance;
  VW.isAtBuildingDiagonalEntrance = isAtBuildingDiagonalEntrance;
  VW.isAtFacilityFront = isAtFacilityFront;
  VW.canEnterBuildingFrom = canEnterBuildingFrom;
  VW.canExitBuildingTo = canExitBuildingTo;
  VW.getChests = getChests;
  VW.getChestAt = getChestAt;
  VW.isChestExposed = isChestExposed;
  VW.findAdjacentChests6 = findAdjacentChests6;
  VW.takeChestOut = takeChestOut;
  VW.placeChestAt = placeChestAt;
  VW.get = get;
  VW.set = set;
  VW.isSolid = isSolid;
  VW.isOpaqueTerrain = isOpaqueTerrain;
  VW.isLooseSoil = isLooseSoil;
  VW.isBuilding = isBuilding;
  VW.isGem = isGem;
  VW.isSpringBlock = isSpringBlock;
  VW.isSignBlock = isSignBlock;
  VW.isChestBlock = isChestBlock;
  VW.getSignPos = getSignPos;
  VW.getBuildingNameAt = getBuildingNameAt;
  VW.isSpringOverlap = isSpringOverlap;
  VW.isWaterProtected = isWaterProtected;
  VW.isDiggable = isDiggable;
  VW.isExposed = isExposed;
  VW.isDigExposed = isDigExposed;
  VW.getPlacedSprings = getPlacedSprings;
  VW.checkAndCollapseSprings = checkAndCollapseSprings;
  VW.settleGravityStructures = settleGravityStructures;
  VW.findFloorBelowCell = findFloorBelowCell;
  VW.findFootprintFloorBelow = findFootprintFloorBelow;
  VW.getCeilingClearance = getCeilingClearance;
  VW.hasCeilingAbove = hasCeilingAbove;
  VW.isOnBuildingRoof = isOnBuildingRoof;
  VW.hasLineOfSight = hasLineOfSight;
  VW.addItem = addItem;
  VW.removeItemAt = removeItemAt;
  VW.getVitalFacilities = getVitalFacilities;
  VW.enforceStaticStructures = enforceStaticStructures;
  VW.resetToDefault = resetToDefault;
  VW.forEachExposedVoxel = forEachExposedVoxel;
  VW.exportState = exportState;
  VW.importState = importState;
})();
