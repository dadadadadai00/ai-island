// ============================================================================
// 【新土台 1/6：voxel_world.js（建物・宝箱・看板・アイテム土台分離＆重力落下対応）】
// ・唯一の3D空間データ（分割座標 x:-10..14, y:-25..24, z:-10..14 の単一配列）
// ・建物(交換所・保管庫)および宝箱・看板・設置湧き水をすべて1×1×1サイズへ統一
// ・建物・宝箱・看板の真下の土ブロック保護ロックを撤廃（通常ルールで掘削可能）
// ・真下に空間がある限り、建物・宝箱・看板・アイテムが下へ落下する settleGravityStructures() を追加
// ・建物の現在高さ(y / baseY)をセーブ・復元(exportState / importState)へ対応
// ============================================================================
(function initVoxelWorld() {
  const VW = window.VoxelWorld = {};

  const CONST = VW.CONST = {
    SUB_SIZE: 0.20,
    MIN_X: -10, MAX_X: 14, // 25分割（5×5大ブロック）
    MIN_Y: -25, MAX_Y: 24, // 50分割（地下5段 -25..-1 / 地上5段 0..24）
    MIN_Z: -10, MAX_Z: 14, // 25分割（5×5大ブロック）
    SIZE_X: 25,
    SIZE_Y: 50,
    SIZE_Z: 25,
    SEA_MIN_X: -18, SEA_MAX_X: 22,
    SEA_MIN_Z: -18, SEA_MAX_Z: 22,
    SEA_SURFACE_Y: -2,
    BLOCK: {
      AIR:        0,
      GRASS_TOP:  1,
      GRASS_MID:  2,
      SOIL:       3,
      WET_1:      4,
      WET_2:      5,
      WET_3:      6,
      BEDROCK:    7,  // 最下層＆水面下の保護壁（掘れない）
      LOOSE_SOIL: 8,  // 掘って散らばった／積んだ土
      BUILDING:   9,  // 建物グループ（交換所・保管庫・1×1×1・入室型・掘れない）
      GEM:        10, // 地中の宝石ブロック
      SPRING:     11, // 設置型1×1×1湧き水
      SIGN:       12, // チュートリアル看板（1×1×1・確認で消滅）
      CHEST:      13  // 宝箱・木箱グループ（1×1×1・6面外接アクセス・斜め禁止・開封後残存）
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
      13: 0xb45309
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

  // 初期座標定義（初期化・旧セーブ復元用）
  const DEFAULT_SIGN_POS = { x: 2, y: 5, z: -8 };
  const DEFAULT_BUILDING_POS = {
    exchange: { x: -8, y: 0, z: 2 },
    storage:  { x: -8, y: 0, z: 0 }
  };

  // チュートリアル看板：北の階段先の地上ブロック上部中央(2,5,-8)
  const SIGN_SPOT = VW.SIGN_SPOT = { x: DEFAULT_SIGN_POS.x, y: DEFAULT_SIGN_POS.y, z: DEFAULT_SIGN_POS.z };

  // 建物グループ（入室型・キャラ非表示対象・1×1×1統一・ドア面配列で6面すべて追加可能）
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
    entrances: ['E'], // ドアを取り付ける面（E/W/N/S/U/D いずれも追加可能）
    frontDir: 'E',
    needSoil: 5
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
    entrances: ['E'], // ドアを取り付ける面
    frontDir: 'E'
  };

  const BUILDINGS = VW.BUILDINGS = [EXCHANGE_SPOT, STORAGE_SPOT];

  // 宝箱・木箱グループ（外接6面アクセス型・斜め禁止・1×1×1統一・開封後残存）
  function createDefaultChests() {
    return [
      {
        id: 'chest_ground_1',
        kind: 'chest',
        group: 'container',
        accessType: 'adjacent6',
        icon: '🧰',
        name: '宝箱',
        x: 4,
        y: 0,
        z: 2,
        facing: 'W', // 初期位置(2,0,2)側を向く正面デザイン
        opened: false,
        loot: [{ id: 'seed', count: 1 }]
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

  // --- 建物（入室型）の座標・ドア面判定ヘルパー ---
  function getBuildingAt(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    for (let i = 0; i < BUILDINGS.length; i++) {
      const b = BUILDINGS[i];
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

  // 建物のいずれかの「ドアがある面」の外側1マス（斜め禁止）にいるかを判定
  function isAtBuildingEntrance(x, y, z, spot) {
    if (!spot) return false;
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    const by = Number.isFinite(spot.y) ? spot.y : (spot.baseY || 0);
    const faces = Array.isArray(spot.entrances) && spot.entrances.length ? spot.entrances : [spot.frontDir || 'E'];
    for (let i = 0; i < faces.length; i++) {
      const v = FACE_VECTORS[faces[i]];
      if (!v) continue;
      if (ix === spot.x + v.dx && iy === by + v.dy && iz === spot.z + v.dz) {
        return true;
      }
    }
    return false;
  }

  // 互換ヘルパー：ドア面の前に立っているか（1×1×1基準・6面対応）
  function isAtFacilityFront(x, y, z, wRank, spot) {
    return isAtBuildingEntrance(x, y, z, spot);
  }

  // ドアのある面から建物座標へ入室できるか（斜め進入は不可）
  function canEnterBuildingFrom(fromX, fromY, fromZ, toX, toY, toZ) {
    const b = getBuildingAt(toX, toY, toZ);
    if (!b || b.accessType !== 'enter') return null;
    if (isAtBuildingEntrance(fromX, fromY, fromZ, b)) return b;
    return null;
  }

  // 入室中の建物からドアのある面へ退室できるか（斜め退室は不可）
  function canExitBuildingTo(fromX, fromY, fromZ, toX, toY, toZ) {
    const b = getBuildingAt(fromX, fromY, fromZ);
    if (!b || b.accessType !== 'enter') return true;
    return isAtBuildingEntrance(toX, toY, toZ, b);
  }

  // --- 宝箱・木箱グループ（外接6面アクセス・斜め禁止）ヘルパー ---
  function getChests() {
    return Array.isArray(VW.chests) ? VW.chests : [];
  }

  function getChestAt(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    return getChests().find(c => c && c.x === ix && c.y === iy && c.z === iz) || null;
  }

  function findAdjacentChests6(x, y, z) {
    return getChests().filter(c => c && isFaceAdjacent6(x, y, z, c.x, c.y, c.z));
  }

  function get(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    if (!inBounds(ix, iy, iz)) {
      if (isLandXZ(ix, iz) && iy < CONST.MIN_Y) return B.BEDROCK;
      return B.AIR;
    }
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
    if (get(SIGN_SPOT.x, SIGN_SPOT.y, SIGN_SPOT.z) === B.SIGN) {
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
    const b = getBuildingAt(x, y, z) || BUILDINGS.find(sp => sp.x === Math.round(x) && sp.z === Math.round(z));
    return b ? b.name : '建物';
  }

  function isWaterProtected(x, y, z) {
    if (y <= CONST.MIN_Y) return true;
    if (y > -3) return false;
    return x === CONST.MIN_X || x === CONST.MAX_X || z === CONST.MIN_Z || z === CONST.MAX_Z;
  }

  // 建物・宝箱・看板の真下の土ブロックも通常ルールで掘削可能
  function isDiggable(x, y, z) {
    const id = get(x, y, z);
    if (id === B.AIR || id === B.BEDROCK || id === B.BUILDING || id === B.SPRING || id === B.SIGN || id === B.CHEST) return false;
    if (isWaterProtected(x, y, z)) return false;
    return true;
  }

  function isExposed(x, y, z) {
    if (!isOpaqueTerrain(x, y, z)) return false;
    return !isOpaqueTerrain(x + 1, y, z) || !isOpaqueTerrain(x - 1, y, z)
      || !isOpaqueTerrain(x, y + 1, z) || !isOpaqueTerrain(x, y - 1, z)
      || !isOpaqueTerrain(x, y, z + 1) || !isOpaqueTerrain(x, y, z - 1);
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

  // --- 重力落下処理：建物・宝箱・看板・アイテムの真下に空間がある限り下へ落下 ---
  function settleGravityStructures() {
    const result = {
      fellBuildings: [],
      fellChests: [],
      fellSigns: [],
      fellItems: 0
    };
    const bStartY = new Map();
    const cStartY = new Map();
    let signStart = null;

    let changed = true;
    let safety = 0;
    while (changed && safety < 60) {
      changed = false;
      safety++;

      // 1. 建物（1×1×1）
      for (let i = 0; i < BUILDINGS.length; i++) {
        const b = BUILDINGS[i];
        if (!b) continue;
        const curY = Number.isFinite(b.y) ? Math.round(b.y) : Math.round(b.baseY || 0);
        if (curY > CONST.MIN_Y + 1 && !isSolid(b.x, curY - 1, b.z)) {
          if (!bStartY.has(b.id)) bStartY.set(b.id, curY);
          if (get(b.x, curY, b.z) === B.BUILDING) set(b.x, curY, b.z, B.AIR);
          let ny = curY - 1;
          while (ny > CONST.MIN_Y + 1 && !isSolid(b.x, ny - 1, b.z)) {
            ny--;
          }
          b.y = ny;
          b.baseY = ny;
          set(b.x, ny, b.z, B.BUILDING);
          changed = true;
        }
      }

      // 2. 宝箱（1×1×1）
      const chests = getChests();
      for (let i = 0; i < chests.length; i++) {
        const c = chests[i];
        if (!c) continue;
        const curY = Math.round(Number(c.y) || 0);
        if (curY > CONST.MIN_Y + 1 && !isSolid(c.x, curY - 1, c.z)) {
          if (!cStartY.has(c.id)) cStartY.set(c.id, curY);
          if (get(c.x, curY, c.z) === B.CHEST) set(c.x, curY, c.z, B.AIR);
          let ny = curY - 1;
          while (ny > CONST.MIN_Y + 1 && !isSolid(c.x, ny - 1, c.z)) {
            ny--;
          }
          c.y = ny;
          set(c.x, ny, c.z, B.CHEST);
          changed = true;
        }
      }

      // 3. 看板（1×1×1）
      const sp = getSignPos();
      if (sp && sp.y > CONST.MIN_Y + 1 && !isSolid(sp.x, sp.y - 1, sp.z)) {
        if (!signStart) signStart = { x: sp.x, y: sp.y, z: sp.z };
        set(sp.x, sp.y, sp.z, B.AIR);
        let ny = sp.y - 1;
        while (ny > CONST.MIN_Y + 1 && !isSolid(sp.x, ny - 1, sp.z)) {
          ny--;
        }
        set(sp.x, ny, sp.z, B.SIGN);
        SIGN_SPOT.x = sp.x;
        SIGN_SPOT.y = ny;
        SIGN_SPOT.z = sp.z;
        changed = true;
      }
    }

    // 4. 落ちているアイテム
    (VW.items || []).forEach(it => {
      if (!it || it.count <= 0) return;
      if (isLandXZ(it.x, it.z)) {
        const ny = findFloorBelowCell(it.x, it.y + 1, it.z);
        if (ny < it.y) {
          it.y = ny;
          result.fellItems++;
        }
      }
    });

    bStartY.forEach((fromY, id) => {
      const b = BUILDINGS.find(x => x && x.id === id);
      if (b && b.y < fromY) {
        result.fellBuildings.push({ id: b.id, name: b.name || '建物', x: b.x, fromY, toY: b.y, z: b.z });
      }
    });
    cStartY.forEach((fromY, id) => {
      const c = getChests().find(x => x && x.id === id);
      if (c && c.y < fromY) {
        result.fellChests.push({ id: c.id, name: c.name || '宝箱', x: c.x, fromY, toY: c.y, z: c.z });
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

  function findFloorBelowCell(x, startY, z) {
    const ix = Math.round(x), iz = Math.round(z);
    const sy = Math.min(CONST.MAX_Y + 1, Math.floor(startY));
    for (let y = sy - 1; y >= CONST.MIN_Y; y--) {
      if (isSolid(ix, y, iz)) return y + 1;
    }
    return CONST.MIN_Y;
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
    if (!samples.length) return CONST.MIN_Y;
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

  function hasLineOfSight(sx, sy, sz, tx, ty, tz, selfW = 1, targetW = 1) {
    const dx = tx - sx, dy = ty - sy, dz = tz - sz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 1.2) return true;

    const rSelf = getFootprintRect(sx, sz, selfW);
    const rTgt = getFootprintRect(tx, tz, targetW);
    const steps = Math.max(2, Math.ceil(dist * 2));

    for (let i = 1; i < steps; i++) {
      const u = i / steps;
      const px = Math.round(sx + dx * u);
      const py = Math.floor(sy + dy * u);
      const pz = Math.round(sz + dz * u);

      if (px >= rSelf.minX && px <= rSelf.maxX && pz >= rSelf.minZ && pz <= rSelf.maxZ) continue;
      if (px >= rTgt.minX && px <= rTgt.maxX && pz >= rTgt.minZ && pz <= rTgt.maxZ) continue;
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
    const list = BUILDINGS.map(b => {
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

  function getDefaultLayerBlock(y) {
    if (y === -1) return B.GRASS_TOP;
    if (y === -2) return B.GRASS_MID;
    if (y >= -5)  return B.SOIL;
    if (y >= -10) return B.WET_1;
    if (y >= -15) return B.WET_2;
    if (y >= -20) return B.WET_3;
    return B.BEDROCK;
  }

  function enforceStaticStructures() {
    // 外周・最下層の保護
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
        set(x, CONST.MIN_Y, z, B.BEDROCK);
        const isEdge = (x === CONST.MIN_X || x === CONST.MAX_X || z === CONST.MIN_Z || z === CONST.MAX_Z);
        if (isEdge) {
          for (let y = CONST.MIN_Y; y <= -3; y++) {
            if (!isSolid(x, y, z)) set(x, y, z, getDefaultLayerBlock(y));
          }
        }
      }
    }

    // 座標リストと一致しない残留BUILDING/CHESTブロックを掃除
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let y = CONST.MIN_Y + 1; y <= CONST.MAX_Y; y++) {
        for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
          const blk = grid[idxOf(x, y, z)];
          if (blk === B.BUILDING && !getBuildingAt(x, y, z)) {
            grid[idxOf(x, y, z)] = B.AIR;
          } else if (blk === B.CHEST && !getChestAt(x, y, z)) {
            grid[idxOf(x, y, z)] = B.AIR;
          }
        }
      }
    }

    // 1×1×1建物グループ配置（真下の土は再生成せず独立維持）
    BUILDINGS.forEach(b => {
      const by = Math.max(CONST.MIN_Y + 1, Math.min(CONST.MAX_Y, Math.round(Number.isFinite(b.y) ? b.y : (b.baseY || 0))));
      b.y = by;
      b.baseY = by;
      set(b.x, b.y, b.z, B.BUILDING);
    });

    // 1×1×1宝箱・木箱グループ配置（真下の土は再生成せず独立維持）
    if (!Array.isArray(VW.chests) || !VW.chests.length) {
      VW.chests = createDefaultChests();
    }
    VW.chests.forEach(c => {
      if (!c) return;
      c.y = Math.max(CONST.MIN_Y + 1, Math.min(CONST.MAX_Y, Math.round(Number(c.y) || 0)));
      set(c.x, c.y, c.z, B.CHEST);
    });
  }

  function resetBuildingAndSignPositions() {
    EXCHANGE_SPOT.x = DEFAULT_BUILDING_POS.exchange.x;
    EXCHANGE_SPOT.y = DEFAULT_BUILDING_POS.exchange.y;
    EXCHANGE_SPOT.baseY = DEFAULT_BUILDING_POS.exchange.y;
    EXCHANGE_SPOT.z = DEFAULT_BUILDING_POS.exchange.z;

    STORAGE_SPOT.x = DEFAULT_BUILDING_POS.storage.x;
    STORAGE_SPOT.y = DEFAULT_BUILDING_POS.storage.y;
    STORAGE_SPOT.baseY = DEFAULT_BUILDING_POS.storage.y;
    STORAGE_SPOT.z = DEFAULT_BUILDING_POS.storage.z;

    SIGN_SPOT.x = DEFAULT_SIGN_POS.x;
    SIGN_SPOT.y = DEFAULT_SIGN_POS.y;
    SIGN_SPOT.z = DEFAULT_SIGN_POS.z;
  }

  function resetToDefault() {
    grid.fill(B.AIR);
    resetBuildingAndSignPositions();

    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
        for (let y = CONST.MIN_Y; y <= -1; y++) {
          set(x, y, z, getDefaultLayerBlock(y));
        }
      }
    }

    // 北側の丘＆5段スロープ階段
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

    // 地中の宝石配置（2層1・3層2・4層3・5層5個）
    set(2, -8, 2, B.GEM);
    set(2, -13, 2, B.GEM);
    set(3, -13, 2, B.GEM);
    set(1, -18, 2, B.GEM);
    set(2, -18, 2, B.GEM);
    set(3, -18, 2, B.GEM);
    set(2, -23, 2, B.GEM);
    set(1, -23, 2, B.GEM);
    set(3, -23, 2, B.GEM);
    set(2, -23, 1, B.GEM);
    set(2, -23, 3, B.GEM);

    // 階段先の地上ブロック上部中央(2,5,-8)に1×1×1チュートリアル看板を配置
    set(SIGN_SPOT.x, SIGN_SPOT.y, SIGN_SPOT.z, B.SIGN);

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
      v: 6,
      rle,
      buildings: BUILDINGS.map(b => ({
        id: b.id,
        x: b.x,
        y: Number.isFinite(b.y) ? b.y : (b.baseY || 0),
        z: b.z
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
      const val = Number(saved.rle[i]) || 0;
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
    if (Array.isArray(saved.chests) && saved.chests.length) {
      VW.chests = saved.chests.map(c => ({
        id: String(c.id || 'chest_ground_1'),
        kind: String(c.kind || 'chest'),
        group: 'container',
        accessType: 'adjacent6',
        icon: String(c.icon || '🧰'),
        name: String(c.name || '宝箱'),
        x: Math.round(Number(c.x) || 4),
        y: Math.round(Number(c.y) || 0),
        z: Math.round(Number(c.z) || 2),
        facing: String(c.facing || 'W'),
        opened: Boolean(c.opened),
        loot: Array.isArray(c.loot)
          ? c.loot.filter(l => l && l.id && Number(l.count) > 0).map(l => ({ id: String(l.id), count: Math.floor(Number(l.count)) }))
          : []
      }));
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
  VW.getChebyshevDistToCell = getChebyshevDistToCell;
  VW.getAngleBetween = getAngleBetween;
  VW.getDirNameBetween = getDirNameBetween;
  VW.getFrontEdgeOffset = getFrontEdgeOffset;
  VW.isFaceAdjacent6 = isFaceAdjacent6;
  VW.getBuildingAt = getBuildingAt;
  VW.isInsideBuilding = isInsideBuilding;
  VW.isAtBuildingEntrance = isAtBuildingEntrance;
  VW.isAtFacilityFront = isAtFacilityFront;
  VW.canEnterBuildingFrom = canEnterBuildingFrom;
  VW.canExitBuildingTo = canExitBuildingTo;
  VW.getChests = getChests;
  VW.getChestAt = getChestAt;
  VW.findAdjacentChests6 = findAdjacentChests6;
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
