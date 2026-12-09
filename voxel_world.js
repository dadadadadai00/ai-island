// ============================================================================
// 【新土台 1/7：voxel_world.js】
// ・唯一の3D空間データ（分割座標 x:-10..14, y:-25..24, z:-10..14 の単一配列）
// ・初期リンゴ＆初期湧き水を完全削除
// ・地中2〜5層目中央に宝石（GEM）を配置（2層:1個 / 3層:2個 / 4層:3個 / 5層:5個）
// ・西端に交換所(-8,2)、東端に保管庫(9,2)を配置（どちらも2×2×2の豆腐型建物）
// ・1×1×1設置型湧き水（BLOCK.SPRING）：真下の分割土ブロックを削ると崩壊消滅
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
    SEA_SURFACE_Y: -2,     // ワールドY = -0.40（平地 y=0 より2段下）
    BLOCK: {
      AIR:        0,
      GRASS_TOP:  1,
      GRASS_MID:  2,
      SOIL:       3,
      WET_1:      4,
      WET_2:      5,
      WET_3:      6,
      BEDROCK:    7, // 最下層＆水面下の保護壁（掘れない）
      LOOSE_SOIL: 8, // 掘って散らばった／積んだ土（掘れる・拾える・押せる）
      BUILDING:   9, // 豆腐型建物（交換所・保管庫・掘れない・上面は屋根）
      GEM:        10, // 地中の宝石ブロック（掘ると宝石アイテムを入手）
      SPRING:     11  // 設置型1×1×1湧き水（真下ブロックが消えると崩壊消滅）
    },
    BLOCK_COLOR: {
      1:  0xa7f3d0, // 明るい草（地上から1層目）
      2:  0x86efac, // 草下層（地上から2層目）
      3:  0xd4a373, // 乾いた土
      4:  0xb07d56, // 地下浅層
      5:  0x9c6644, // 地下中層
      6:  0x7f5539, // 地下深層
      7:  0x603813, // 保護壁・岩盤
      8:  0xc28b59, // 散らばり土・積み土
      9:  0xd97706, // 建物本体
      10: 0xe879f9, // 宝石（鮮やかなマゼンタピンク）
      11: 0x38bdf8  // 設置型湧き水
    }
  };

  const B = CONST.BLOCK;
  const TOTAL_CELLS = CONST.SIZE_X * CONST.SIZE_Y * CONST.SIZE_Z;
  const grid = new Uint8Array(TOTAL_CELLS);

  // 西端：交換所（土5→ペットボトル水 / 土5→おにぎり / 宝石1→湧き水）
  const EXCHANGE_SPOT = VW.EXCHANGE_SPOT = {
    id: 'exchange',
    icon: '🏪',
    name: '交換所',
    x: -8,
    z: 2,
    wRank: 2,
    baseY: 0,
    roofH: 2,
    needSoil: 5
  };

  // 東端：保管庫（交換所から離れた場所・土と宝石を無限に預け入れ／取り出し可能）
  const STORAGE_SPOT = VW.STORAGE_SPOT = {
    id: 'storage',
    icon: '📦',
    name: '保管庫',
    x: 9,
    z: 2,
    wRank: 2,
    baseY: 0,
    roofH: 2
  };

  // ワールド上に落ちている一般アイテム（初期は空：リンゴ削除済み）
  VW.items = [];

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
    return id !== B.AIR && id !== B.BUILDING && id !== B.SPRING;
  }
  function isLooseSoil(x, y, z) { return get(x, y, z) === B.LOOSE_SOIL; }
  function isBuilding(x, y, z) { return get(x, y, z) === B.BUILDING; }
  function isGem(x, y, z) { return get(x, y, z) === B.GEM; }
  function isSpringBlock(x, y, z) { return get(x, y, z) === B.SPRING; }

  // 建物名判定（交換所／保管庫）
  function getBuildingNameAt(x, z) {
    if (getEdgeDist(x, z, 1, EXCHANGE_SPOT.x, EXCHANGE_SPOT.z, EXCHANGE_SPOT.wRank) === 0) return EXCHANGE_SPOT.name;
    if (getEdgeDist(x, z, 1, STORAGE_SPOT.x, STORAGE_SPOT.z, STORAGE_SPOT.wRank) === 0) return STORAGE_SPOT.name;
    return '建物';
  }

  function isFacilityBedCell(x, y, z) {
    if (y > -1) return false;
    if (getEdgeDist(x, z, 1, EXCHANGE_SPOT.x, EXCHANGE_SPOT.z, EXCHANGE_SPOT.wRank) === 0) return true;
    if (getEdgeDist(x, z, 1, STORAGE_SPOT.x, STORAGE_SPOT.z, STORAGE_SPOT.wRank) === 0) return true;
    return false;
  }

  function isWaterProtected(x, y, z) {
    if (y <= CONST.MIN_Y) return true;
    if (y > -3) return false;
    return x === CONST.MIN_X || x === CONST.MAX_X || z === CONST.MIN_Z || z === CONST.MAX_Z;
  }

  function isDiggable(x, y, z) {
    const id = get(x, y, z);
    if (id === B.AIR || id === B.BEDROCK || id === B.BUILDING || id === B.SPRING) return false;
    if (isWaterProtected(x, y, z)) return false;
    if (isFacilityBedCell(x, y, z)) return false;
    return true;
  }

  function isExposed(x, y, z) {
    if (!isOpaqueTerrain(x, y, z)) return false;
    return !isOpaqueTerrain(x + 1, y, z) || !isOpaqueTerrain(x - 1, y, z)
      || !isOpaqueTerrain(x, y + 1, z) || !isOpaqueTerrain(x, y - 1, z)
      || !isOpaqueTerrain(x, y, z + 1) || !isOpaqueTerrain(x, y, z - 1);
  }

  // 設置型湧き水（1×1×1）の一覧取得＆真下ブロック削りによる崩壊チェック
  function getPlacedSprings() {
    const list = [];
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let y = CONST.MIN_Y; y <= CONST.MAX_Y; y++) {
        for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
          if (grid[idxOf(x, y, z)] === B.SPRING) {
            list.push({ x, y, z });
          }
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
          // 真下の分割ブロックが1つでも削られて空気（または水）になったら崩壊して消滅
          if (below === B.AIR || below === B.SPRING) {
            grid[idxOf(x, y, z)] = B.AIR;
            collapsed++;
          }
        }
      }
    }
    return collapsed;
  }

  function isSpringOverlap(x, z, wRank = 1) {
    return false; // 初期固定の浅瀬湧き水は廃止（1×1×1設置型へ統一）
  }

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

  // 生命・生活に関わる施設（交換所・保管庫＋設置された湧き水）
  function getVitalFacilities() {
    const list = [
      {
        id: EXCHANGE_SPOT.id,
        icon: EXCHANGE_SPOT.icon,
        name: EXCHANGE_SPOT.name,
        x: EXCHANGE_SPOT.x,
        z: EXCHANGE_SPOT.z,
        wRank: EXCHANGE_SPOT.wRank,
        needSoil: EXCHANGE_SPOT.needSoil,
        floorY: EXCHANGE_SPOT.baseY,
        eyeTargetY: EXCHANGE_SPOT.baseY + EXCHANGE_SPOT.roofH + 0.5
      },
      {
        id: STORAGE_SPOT.id,
        icon: STORAGE_SPOT.icon,
        name: STORAGE_SPOT.name,
        x: STORAGE_SPOT.x,
        z: STORAGE_SPOT.z,
        wRank: STORAGE_SPOT.wRank,
        floorY: STORAGE_SPOT.baseY,
        eyeTargetY: STORAGE_SPOT.baseY + STORAGE_SPOT.roofH + 0.5
      }
    ];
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
    // 1. 水面下の外周保護壁＆最下層岩盤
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

    // 2. 西端：交換所（直下は緑草ブロック維持）
    const exRect = getFootprintRect(EXCHANGE_SPOT.x, EXCHANGE_SPOT.z, EXCHANGE_SPOT.wRank);
    for (let x = exRect.minX; x <= exRect.maxX; x++) {
      for (let z = exRect.minZ; z <= exRect.maxZ; z++) {
        set(x, -1, z, B.GRASS_TOP);
        if (!isSolid(x, -2, z)) set(x, -2, z, B.GRASS_MID);
        for (let y = EXCHANGE_SPOT.baseY; y < EXCHANGE_SPOT.baseY + EXCHANGE_SPOT.roofH; y++) {
          set(x, y, z, B.BUILDING);
        }
      }
    }

    // 3. 東端：保管庫（交換所と同サイズ2×2×2・直下は緑草ブロック維持）
    const stRect = getFootprintRect(STORAGE_SPOT.x, STORAGE_SPOT.z, STORAGE_SPOT.wRank);
    for (let x = stRect.minX; x <= stRect.maxX; x++) {
      for (let z = stRect.minZ; z <= stRect.maxZ; z++) {
        set(x, -1, z, B.GRASS_TOP);
        if (!isSolid(x, -2, z)) set(x, -2, z, B.GRASS_MID);
        for (let y = STORAGE_SPOT.baseY; y < STORAGE_SPOT.baseY + STORAGE_SPOT.roofH; y++) {
          set(x, y, z, B.BUILDING);
        }
      }
    }
  }

  function resetToDefault() {
    grid.fill(B.AIR);

    // 基礎地盤（y = -25 〜 -1、平地面は y = 0）
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
        for (let y = CONST.MIN_Y; y <= -1; y++) {
          set(x, y, z, getDefaultLayerBlock(y));
        }
      }
    }

    // 北側の丘ブロック（x = 0..4, z = -10..-6 は高さ5段、z = -5..-1 は5段スロープ階段）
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

    // 地中の宝石配置（ブロック単位で2〜5層目の中央・各分割ブロックサイズ）
    // 2層目 (y=-10..-6)：中央に1個
    set(2, -8, 2, B.GEM);
    // 3層目 (y=-15..-11)：中央に2個
    set(2, -13, 2, B.GEM);
    set(3, -13, 2, B.GEM);
    // 4層目 (y=-20..-16)：中央に3個
    set(1, -18, 2, B.GEM);
    set(2, -18, 2, B.GEM);
    set(3, -18, 2, B.GEM);
    // 5層目 (y=-24..-21 ※y=-25は岩盤)：中央に5個
    set(2, -23, 2, B.GEM);
    set(1, -23, 2, B.GEM);
    set(3, -23, 2, B.GEM);
    set(2, -23, 1, B.GEM);
    set(2, -23, 3, B.GEM);

    enforceStaticStructures();
    VW.items = []; // 初期リンゴなし
  }

  function forEachExposedVoxel(cb) {
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      const wx = voxelToWorldX(x);
      for (let y = CONST.MIN_Y; y <= CONST.MAX_Y; y++) {
        const wy = y * CONST.SUB_SIZE + 0.10;
        for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
          const id = grid[idxOf(x, y, z)];
          if (id === B.AIR || id === B.BUILDING || id === B.SPRING) continue;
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
      v: 2,
      rle,
      items: JSON.parse(JSON.stringify(VW.items || []))
    };
  }

  function importState(saved) {
    if (!saved || !Array.isArray(saved.rle) || saved.rle.length < 2) {
      resetToDefault();
      return false;
    }
    grid.fill(B.AIR);
    let pos = 0;
    for (let i = 0; i < saved.rle.length; i += 2) {
      const val = Number(saved.rle[i]) || 0;
      const cnt = Number(saved.rle[i + 1]) || 0;
      const end = Math.min(TOTAL_CELLS, pos + cnt);
      for (let p = pos; p < end; p++) grid[p] = val;
      pos = end;
      if (pos >= TOTAL_CELLS) break;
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
    enforceStaticStructures();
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
  VW.get = get;
  VW.set = set;
  VW.isSolid = isSolid;
  VW.isOpaqueTerrain = isOpaqueTerrain;
  VW.isLooseSoil = isLooseSoil;
  VW.isBuilding = isBuilding;
  VW.isGem = isGem;
  VW.isSpringBlock = isSpringBlock;
  VW.getBuildingNameAt = getBuildingNameAt;
  VW.isSpringOverlap = isSpringOverlap;
  VW.isWaterProtected = isWaterProtected;
  VW.isDiggable = isDiggable;
  VW.isExposed = isExposed;
  VW.getPlacedSprings = getPlacedSprings;
  VW.checkAndCollapseSprings = checkAndCollapseSprings;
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
