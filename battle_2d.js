// ============================================================================
// 【2Dドラクエ風バトル・極小お化け・🎒持ち物観察モジュール：battle_2d.js】
// ・夜〜深夜（①ゲームのみ）に5x5外周から極小(1x1x1・HP40)お化けが1体出現
// ・1ターン1分割マス接近（斜め可・ブロックすり抜けあり・朝または観察モードで消滅）
// ・フィールド投げ当てで事前ダメージ → 重なったら3D背景＋2Dバトルへ移行
// ・バトル中は時間停止・3ゲージ＆持ち物＆裏ゲージ＆トラウマ連動でAI自由行動
// ・勝利時の宝箱からリンゴ×1取得（永続保存）＆下部右に🎒持ち物観察ボタン追加
// ============================================================================
(function initBattle2DModule() {
  const CHEST_APPLE_KEY = 'battle_2d_chest_apples_v1';
  const GHOST_MAX_HP = 40;

  window.BATTLE_2D_ACTIVE = false;

  const B = window.BATTLE_2D = {
    ghost: null,           // { absX, absZ, subY, hp, maxHp, preDamaged, spawnedNightKey }
    mesh: null,
    defeatedNightKey: '',
    inBattle: false,
    victoryPending: false,
    lastThrowStamp: 0,
    chestApples: 0
  };

  // --- 宝箱リンゴの永続保存（dig_coreの自動掃除で消えないように別枠管理） ---
  function loadChestApples() {
    try {
      const store = (typeof safeStorage !== 'undefined') ? safeStorage : localStorage;
      const n = Number(store.getItem(CHEST_APPLE_KEY) || 0);
      B.chestApples = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    } catch (e) { B.chestApples = 0; }
    syncChestApplesToBag();
  }

  function saveChestApples() {
    try {
      const store = (typeof safeStorage !== 'undefined') ? safeStorage : localStorage;
      store.setItem(CHEST_APPLE_KEY, String(Math.max(0, B.chestApples)));
    } catch (e) {}
  }

  function syncChestApplesToBag() {
    if (typeof BAG === 'undefined' || !Array.isArray(BAG)) return;
    const cur = BAG.filter(x => x === 'apple').length;
    if (cur < B.chestApples) {
      for (let i = cur; i < B.chestApples && BAG.length < 10; i++) BAG.push('apple');
    }
  }

  function syncBagApplesBackToChest() {
    if (typeof BAG === 'undefined' || !Array.isArray(BAG)) return;
    const cur = BAG.filter(x => x === 'apple').length;
    if (cur < B.chestApples) {
      B.chestApples = cur;
      saveChestApples();
    }
  }

  // --- モード・時間帯・座標ユーティリティ ---
  function getSkyMode() {
    return (window.SkyTimeModule && typeof window.SkyTimeModule.getMode === 'function')
      ? window.SkyTimeModule.getMode() : 'anime';
  }

  function getSkyPhase() {
    return (window.SkyTimeModule && typeof window.SkyTimeModule.getPhaseIndex === 'function')
      ? window.SkyTimeModule.getPhaseIndex() : 0;
  }

  function getNightKey() {
    const d = (typeof GAME_DAY !== 'undefined') ? GAME_DAY : 1;
    return `day_${d}`;
  }

  function getRobotCoords() {
    const C = window.DIG && window.DIG.core;
    const M = window.DIG && window.DIG.move;
    const pos = C ? C.getRobotAbsPos() : {
      absX: Math.round((ROBOT.pos.x || 0) * 5 + (ROBOT.pos.sx ?? 2)),
      absZ: Math.round((ROBOT.pos.z || 0) * 5 + (ROBOT.pos.sz ?? 2))
    };
    const subY = M ? M.getRobotBaseSubY() : 0;
    const stats = C ? C.getSizeStats() : { reachW: 1, bodyHeight: 1 };
    return { absX: pos.absX, absZ: pos.absZ, subY, stats };
  }

  function absToDirLabel(dx, dz) {
    if (dx === 0 && dz < 0) return '北';
    if (dx === 0 && dz > 0) return '南';
    if (dx > 0 && dz === 0) return '東';
    if (dx < 0 && dz === 0) return '西';
    if (dx > 0 && dz < 0) return '北東';
    if (dx < 0 && dz < 0) return '北西';
    if (dx > 0 && dz > 0) return '南東';
    if (dx < 0 && dz > 0) return '南西';
    return '同じマス';
  }

  // --- 極小・ほそっちょお化け 3D表示（1x1x1分割ブロックサイズ） ---
  function ensureGhostMesh() {
    if (B.mesh || typeof THREE === 'undefined' || typeof scene === 'undefined' || !scene) return;
    const g = new THREE.Group();
    g.name = 'tiny_ghost_enemy_3d';
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.18, 0.16),
      new THREE.MeshLambertMaterial({ color: 0xddd6fe, transparent: true, opacity: 0.88 })
    );
    body.position.y = 0.10;
    const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.02), new THREE.MeshLambertMaterial({ color: 0x1e293b }));
    eyeL.position.set(-0.035, 0.12, 0.085);
    const eyeR = eyeL.clone(); eyeR.position.x = 0.035;
    g.add(body, eyeL, eyeR);
    g.visible = false;
    scene.add(g);
    B.mesh = g;
  }

  function syncGhostMesh() {
    ensureGhostMesh();
    if (!B.mesh) return;
    if (!B.ghost || getSkyMode() !== 'anime') {
      B.mesh.visible = false;
      return;
    }
    const C = window.DIG && window.DIG.core;
    const xz = C ? C.absToWorldXZ(B.ghost.absX, B.ghost.absZ) : { wx: (B.ghost.absX - 2) * 0.2, wz: (B.ghost.absZ - 2) * 0.2 };
    const wy = B.ghost.subY * 0.2;
    B.mesh.visible = true;
    B.mesh.position.set(xz.wx, wy, xz.wz);
    const r = getRobotCoords();
    B.mesh.rotation.y = Math.atan2(r.absX - B.ghost.absX, r.absZ - B.ghost.absZ);
  }

  function despawnGhost(reasonToast = '') {
    B.ghost = null;
    if (B.mesh) B.mesh.visible = false;
    if (reasonToast && typeof showToast === 'function') showToast(reasonToast);
  }

  function spawnTinyGhostAtEdge(forceNow = false) {
    if (getSkyMode() !== 'anime') return false;
    const side = Math.floor(Math.random() * 4);
    const randCoord = () => -10 + Math.floor(Math.random() * 25); // -10..14
    let ax = -10, az = -10;
    if (side === 0) { ax = randCoord(); az = -10; }
    else if (side === 1) { ax = randCoord(); az = 14; }
    else if (side === 2) { ax = -10; az = randCoord(); }
    else { ax = 14; az = randCoord(); }

    const C = window.DIG && window.DIG.core;
    const topSubY = C ? C.getTerrainColumnTopSubY(ax, az) : 0;
    B.ghost = {
      id: 'enemy_tiny_ghost',
      name: 'ながれ星お化け',
      sizeLabel: '極小・ほそっちょ',
      absX: ax,
      absZ: az,
      subY: topSubY,
      hp: GHOST_MAX_HP,
      maxHp: GHOST_MAX_HP,
      preDamaged: false,
      spawnedNightKey: forceNow ? 'manual_test' : getNightKey()
    };
    syncGhostMesh();
    if (typeof showToast === 'function') showToast('👻 外周に極小お化けが現れた！');
    return true;
  }

  function updateGhostLifecycle() {
    const mode = getSkyMode();
    if (mode !== 'anime') {
      if (B.ghost && !B.inBattle) despawnGhost();
      return;
    }
    const phase = getSkyPhase();
    if (phase === 0 && B.ghost && B.ghost.spawnedNightKey !== 'manual_test' && !B.inBattle) {
      despawnGhost('☀️ 朝になり極小お化けは消えていった');
      return;
    }
    const nKey = getNightKey();
    if (phase >= 3 && !B.ghost && B.defeatedNightKey !== nKey) {
      spawnTinyGhostAtEdge(false);
    }
  }

  function isGhostOverlappingRobot() {
    if (!B.ghost) return false;
    const r = getRobotCoords();
    const C = window.DIG && window.DIG.core;
    const hitXZ = C
      ? C.isInsideRobotFootprint(B.ghost.absX, B.ghost.absZ, r.absX, r.absZ, r.stats.reachW)
      : (B.ghost.absX === r.absX && B.ghost.absZ === r.absZ);
    const hitY = B.ghost.subY >= r.subY - 1 && B.ghost.subY <= r.subY + Math.max(1, r.stats.bodyHeight);
    return hitXZ && hitY;
  }

  function stepGhostTowardRobot() {
    if (!B.ghost || B.inBattle || getSkyMode() !== 'anime') return;
    const r = getRobotCoords();
    const dx = Math.sign(r.absX - B.ghost.absX);
    const dz = Math.sign(r.absZ - B.ghost.absZ);
    const dy = Math.sign(r.subY - B.ghost.subY);
    const minSubY = (window.DIG && window.DIG.core) ? window.DIG.core.getMinSubY() : -25;

    B.ghost.absX = Math.max(-10, Math.min(14, B.ghost.absX + dx));
    B.ghost.absZ = Math.max(-10, Math.min(14, B.ghost.absZ + dz));
    B.ghost.subY = Math.max(minSubY, B.ghost.subY + dy);
    syncGhostMesh();
  }

  // --- 投げ当て事前ダメージ判定（軌道上または着地点で命中） ---
  function checkThrowHitGhost(startAbsX, startAbsZ, startSubY, landAbsX, landAbsZ, landSubY, isTool) {
    if (!B.ghost || B.inBattle) return null;
    const g = B.ghost;
    const steps = Math.max(1, Math.abs(landAbsX - startAbsX), Math.abs(landAbsZ - startAbsZ));
    let hit = false;
    for (let s = 1; s <= steps; s++) {
      const tx = Math.round(startAbsX + ((landAbsX - startAbsX) * s) / steps);
      const tz = Math.round(startAbsZ + ((landAbsZ - startAbsZ) * s) / steps);
      const ty = Math.round(startSubY + ((landSubY - startSubY) * s) / steps);
      if (tx === g.absX && tz === g.absZ && Math.abs(ty - g.subY) <= 2) {
        hit = true;
        break;
      }
    }
    if (!hit && landAbsX === g.absX && landAbsZ === g.absZ && Math.abs(landSubY - g.subY) <= 2) hit = true;
    if (!hit) return null;

    const dmg = isTool ? 20 : 15;
    g.hp = Math.max(1, g.hp - dmg);
    g.preDamaged = true;
    if (window.DIG && window.DIG.core && window.DIG.core.addDiaryMemo) {
      window.DIG.core.addDiaryMemo(`投げた物が極小お化けに命中した(残りHP${g.hp}/${g.maxHp})`);
    }
    if (typeof showToast === 'function') showToast(`🎯 命中！極小お化け HP ${g.hp}/${g.maxHp}`);
    return { dmg, hp: g.hp, maxHp: g.maxHp };
  }

  function hookDigThrow() {
    if (!window.DIG || !window.DIG.throw || window.DIG.throw._battle2dHooked) return;
    const _origThrow = window.DIG.throw.runThrowHand;
    window.DIG.throw.runThrowHand = function(dir, opts) {
      const rBefore = getRobotCoords();
      const handBefore = window.DIG.state && window.DIG.state.equip && window.DIG.state.equip.hand;
      const isTool = Boolean(handBefore && handBefore.id === 'shovel');
      const res = _origThrow.apply(this, arguments);
      const anim = window.DIG.runtime && window.DIG.runtime.lastSportAnim;
      if (anim && anim.kind === 'throw' && anim.targetAbs && anim.time !== B.lastThrowStamp) {
        B.lastThrowStamp = anim.time;
        const hitInfo = checkThrowHitGhost(
          rBefore.absX, rBefore.absZ, rBefore.subY,
          anim.targetAbs.absX, anim.targetAbs.absZ, anim.targetAbs.floorSubY, isTool
        );
        if (hitInfo && res) {
          res.actionLabel = `${res.actionLabel} ➔ 👻命中(-${hitInfo.dmg})`;
          res.physicalResult = `${res.physicalResult}。さらに極小お化けに直撃し-${hitInfo.dmg}ダメージ（残りHP${hitInfo.hp}/${hitInfo.maxHp}）`;
        }
      }
      return res;
    };
    window.DIG.throw._battle2dHooked = true;
  }

  // --- 性格（願い・裏ゲージ・トラウマ）＆持ち物の要約テキスト ---
  function buildPersonalitySummary() {
    const dream = (typeof getCurrentDreamTitle === 'function') ? getCurrentDreamTitle() : '探検家';
    const eff = (typeof getEffectiveParams === 'function')
      ? getEffectiveParams()
      : { curiosity: 50, cautionLimiter: 50, power: 50, eco: 50, logic: 50 };
    const tList = (typeof ROBOT !== 'undefined' && Array.isArray(ROBOT.traumas) && ROBOT.traumas.length)
      ? ROBOT.traumas.map(id => {
          const sp = (typeof TRAUMA_SPECS !== 'undefined') ? TRAUMA_SPECS.find(t => t.id === id) : null;
          return sp ? `${sp.icon}${sp.name}` : id;
        }).join('・')
      : 'なし';
    return `【願い・裏ゲージ・トラウマ】夢:${dream} / 裏ゲージ(ぼうけん:${eff.curiosity}, げいじゅつ:${eff.cautionLimiter}, ちから:${eff.power}, やさしさ:${eff.eco}, かしこさ:${eff.logic}) / トラウマ:${tList}`;
  }

  function getInventorySnapshot() {
    const digSt = (window.DIG && window.DIG.state) || {};
    const hand = digSt.equip && digSt.equip.hand ? { ...digSt.equip.hand } : null;
    const pocket = Object.assign({ soil: 0, wood: 0, stone: 0, shovel: 0, memo: 0 }, digSt.pocket || {});
    const headSoil = digSt.headSoil || 0;
    const bagList = (typeof BAG !== 'undefined' && Array.isArray(BAG)) ? BAG.slice() : [];
    const bagCounts = { apple: 0, stone: 0, oil: 0, grass: 0 };
    bagList.forEach(k => { if (bagCounts[k] !== undefined) bagCounts[k]++; });
    return { hand, headSoil, pocket, bagCounts };
  }

  function formatInventoryForPrompt() {
    const inv = getInventorySnapshot();
    const parts = [];
    if (inv.hand && inv.hand.count > 0) parts.push(`手枠:${inv.hand.id}×${inv.hand.count}`);
    if (inv.headSoil > 0) parts.push(`頭上の土:${inv.headSoil}`);
    Object.keys(inv.pocket).forEach(k => { if (inv.pocket[k] > 0) parts.push(`ポケット${k}:${inv.pocket[k]}`); });
    Object.keys(inv.bagCounts).forEach(k => { if (inv.bagCounts[k] > 0) parts.push(`カバン${k}:${inv.bagCounts[k]}`); });
    return parts.length ? parts.join(', ') : '手ぶら（持ち物なし）';
  }

  // --- 🎒 リュックサックボタン ＆ シンプル持ち物観察モーダル ---
  function injectStylesAndDOM() {
    if (!document.getElementById('battle-2d-style')) {
      const st = document.createElement('style');
      st.id = 'battle-2d-style';
      st.textContent = `
        .bottom-action-row { display:flex; gap:8px; align-items:stretch; width:100%; }
        .bottom-action-row .btn-think { flex:1; min-width:0; }
        .btn-backpack-mini { width:48px; flex-shrink:0; border-radius:12px; border:1.5px solid #cbd5e1; background:#f8fafc; font-size:21px; display:flex; align-items:center; justify-content:center; cursor:pointer; box-shadow:0 4px 0 #cbd5e1; }
        .btn-backpack-mini:active { transform:translateY(3px); box-shadow:0 1px 0 #cbd5e1; }

        #battle-2d-overlay { position:fixed; inset:0; z-index:40; display:none; flex-direction:column; justify-content:space-between; background:rgba(11,21,40,0.42); backdrop-filter:blur(1.5px); padding:10px 0 0; }
        #battle-2d-overlay.active { display:flex; }
        .b2d-enemy-bar-wrap { width:94%; max-width:420px; margin:0 auto; background:rgba(255,255,255,0.96); border-radius:16px; padding:9px 12px; box-shadow:0 4px 16px rgba(0,0,0,0.28); }
        .b2d-enemy-head { display:flex; justify-content:space-between; align-items:center; font-size:12px; font-weight:900; color:#1e293b; margin-bottom:5px; }
        .b2d-pre-badge { background:#fef08a; color:#854d0e; font-size:10px; padding:2px 7px; border-radius:999px; border:1px solid #facc15; }
        .b2d-hp-bg { width:100%; height:10px; background:#e2e8f0; border-radius:6px; overflow:hidden; }
        .b2d-hp-fill { height:100%; background:linear-gradient(90deg,#a855f7,#ec4899); transition:width 0.35s; }

        .b2d-stage { flex:1; min-height:0; display:flex; flex-direction:column; justify-content:space-between; align-items:center; padding:10px 14px 6px; position:relative; }
        .b2d-enemy-card { width:126px; height:126px; background:rgba(255,255,255,0.92); border:2.5px solid #c4b5fd; border-radius:18px; box-shadow:0 8px 20px rgba(0,0,0,0.3); display:flex; flex-direction:column; align-items:center; justify-content:center; position:relative; overflow:hidden; }
        .b2d-hero-card { width:112px; height:104px; align-self:flex-start; margin-left:8%; background:rgba(255,255,255,0.92); border:2.5px solid #93c5fd; border-radius:18px; box-shadow:0 8px 20px rgba(0,0,0,0.28); display:flex; flex-direction:column; align-items:center; justify-content:center; position:relative; overflow:hidden; }
        .b2d-card-img { width:100%; height:100%; object-fit:contain; }
        .b2d-card-fallback { font-size:52px; line-height:1; }
        .b2d-card-tag { position:absolute; bottom:3px; font-size:9.5px; font-weight:900; background:rgba(15,23,42,0.78); color:#fff; padding:1px 7px; border-radius:999px; }
        .b2d-fx-text { position:absolute; top:48%; left:50%; transform:translate(-50%,-50%); background:rgba(15,23,42,0.88); color:#fef08a; font-size:13px; font-weight:900; padding:6px 14px; border-radius:999px; border:1.5px solid #fde047; pointer-events:none; opacity:0; transition:opacity 0.2s; white-space:nowrap; z-index:5; }
        .b2d-fx-text.show { opacity:1; }

        .b2d-chest-box { position:absolute; top:46%; left:50%; transform:translate(-50%,-50%); background:rgba(255,255,255,0.98); border:2.5px solid #f59e0b; border-radius:18px; padding:14px 18px; text-align:center; box-shadow:0 10px 28px rgba(0,0,0,0.4); display:none; flex-direction:column; gap:8px; z-index:8; width:82%; max-width:300px; }
        .b2d-chest-box.show { display:flex; }
        .b2d-chest-btn { background:linear-gradient(180deg,#fbbf24,#f59e0b); color:#451a03; border:none; border-radius:12px; padding:10px; font-size:14px; font-weight:900; cursor:pointer; box-shadow:0 3px 0 #b45309; }

        .b2d-bottom-shell { width:100%; background:rgba(255,255,255,0.98); border-top-left-radius:20px; border-top-right-radius:20px; box-shadow:0 -4px 20px rgba(0,0,0,0.24); padding:10px 15px 14px; display:flex; flex-direction:column; gap:8px; }
        .b2d-msg-box { background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:8px 10px; font-size:13px; font-weight:600; color:#1e293b; height:64px; overflow-y:auto; line-height:1.45; touch-action:pan-y; }

        @keyframes b2dShake { 0%,100%{transform:translateX(0)} 25%{transform:translateX(-7px)} 75%{transform:translateX(7px)} }
        @keyframes b2dShiver { 0%,100%{transform:translate(0,0)} 25%{transform:translate(-2px,1px)} 75%{transform:translate(2px,-1px)} }
        .b2d-anim-shake { animation:b2dShake 0.28s ease-in-out 2; }
        .b2d-anim-shiver { animation:b2dShiver 0.12s linear 6; }

        #modal-backpack { z-index:65; }
        .bp-sec { background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:8px 10px; font-size:11.5px; color:#334155; display:flex; flex-direction:column; gap:5px; }
        .bp-sec-title { font-size:11px; font-weight:900; color:#0369a1; }
        .bp-chip-row { display:flex; flex-wrap:wrap; gap:6px; }
        .bp-chip { background:#fff; border:1px solid #cbd5e1; border-radius:8px; padding:4px 8px; font-size:11.5px; font-weight:800; color:#1e293b; }
      `;
      document.head.appendChild(st);
    }

    // 通常画面の「⚡ 今すぐ考える」の右に 🎒 ボタンを追加
    const mainBtn = document.getElementById('btn-action');
    if (mainBtn && !document.getElementById('btn-open-backpack')) {
      const wrap = document.createElement('div');
      wrap.className = 'bottom-action-row';
      mainBtn.parentNode.insertBefore(wrap, mainBtn);
      wrap.appendChild(mainBtn);
      const bpBtn = document.createElement('button');
      bpBtn.type = 'button';
      bpBtn.id = 'btn-open-backpack';
      bpBtn.className = 'btn-backpack-mini';
      bpBtn.title = '持ち物を観察する';
      bpBtn.textContent = '🎒';
      bpBtn.onclick = openBackpackModal;
      wrap.appendChild(bpBtn);
    }

    // 🎒 持ち物観察モーダル（日記帳と同じシンプル枠）
    if (!document.getElementById('modal-backpack')) {
      const m = document.createElement('div');
      m.id = 'modal-backpack';
      m.className = 'modal-overlay';
      m.style.display = 'none';
      m.innerHTML = `
        <div class="modal-content" data-allow-inner-scroll="1">
          <div class="modal-close" onclick="closeModal('modal-backpack')">✕</div>
          <div class="modal-title">🎒 持ち物（観察）</div>
          <div id="backpack-body" style="display:flex;flex-direction:column;gap:8px;"></div>
          <button type="button" class="btn-sub" onclick="closeModal('modal-backpack')">閉じる</button>
        </div>
      `;
      document.body.appendChild(m);
    }

    // 2Dバトルオーバーレイ画面
    if (!document.getElementById('battle-2d-overlay')) {
      const ov = document.createElement('div');
      ov.id = 'battle-2d-overlay';
      ov.innerHTML = `
        <div class="b2d-enemy-bar-wrap">
          <div class="b2d-enemy-head">
            <span id="b2d-enemy-name">👻 ながれ星お化け（極小）</span>
            <span id="b2d-enemy-hp-text">HP 40 / 40</span>
          </div>
          <div class="b2d-hp-bg"><div class="b2d-hp-fill" id="b2d-enemy-hp-bar" style="width:100%"></div></div>
          <div id="b2d-pre-row" style="margin-top:4px;display:none;"><span class="b2d-pre-badge">🎯 事前投げ当てダメージ適用済み</span></div>
        </div>

        <div class="b2d-stage">
          <div class="b2d-enemy-card" id="b2d-enemy-card">
            <img class="b2d-card-img" src="images/enemy_ghost_tiny.png" alt="敵" onerror="this.style.display='none';this.nextElementSibling.style.display='block';">
            <div class="b2d-card-fallback" style="display:none;">👻</div>
            <span class="b2d-card-tag">敵（正面）</span>
          </div>

          <div class="b2d-fx-text" id="b2d-fx-text"></div>

          <div class="b2d-chest-box" id="b2d-chest-box">
            <div style="font-size:38px;line-height:1;">🎁</div>
            <div style="font-size:13px;font-weight:900;color:#92400e;">極小お化けを倒した！宝箱を発見！</div>
            <button type="button" class="b2d-chest-btn" id="b2d-btn-open-chest">🎁 宝箱をあける（🍎リンゴ×1）</button>
          </div>

          <div class="b2d-hero-card" id="b2d-hero-card">
            <img class="b2d-card-img" src="images/hero_back.png" alt="味方背面" onerror="this.style.display='none';this.nextElementSibling.style.display='block';">
            <div class="b2d-card-fallback" style="display:none;">🤖</div>
            <span class="b2d-card-tag" id="b2d-hero-tag">自分（背面）</span>
          </div>
        </div>

        <div class="b2d-bottom-shell">
          <div class="gauge-container">
            <div class="gauge-box">
              <div class="gauge-title">❤️ たいりょく <span id="b2d-val-stamina">100</span></div>
              <div class="gauge-bar-bg"><div class="bar-fill" id="b2d-bar-stamina" style="width:100%;background:#ef4444;"></div></div>
            </div>
            <div class="gauge-box">
              <div class="gauge-title">🍙 おなか <span id="b2d-val-life">100</span></div>
              <div class="gauge-bar-bg"><div class="bar-fill" id="b2d-bar-life" style="width:100%;background:#eab308;"></div></div>
            </div>
            <div class="gauge-box">
              <div class="gauge-title">🎵 ごきげん <span id="b2d-val-mental">100</span></div>
              <div class="gauge-bar-bg"><div class="bar-fill" id="b2d-bar-mental" style="width:100%;background:#10b981;"></div></div>
            </div>
          </div>

          <div class="panel-header">
            <span>⚔️ 2Dバトル観察（時間停止中）</span>
            <div class="ai-badge" id="b2d-ai-status">🟪 Groq待機中</div>
          </div>
          <div class="b2d-msg-box" id="b2d-message-box">極小お化けと鉢合わせた！どう振る舞うか観察しよう。</div>
          <div class="action-history">
            <span class="history-tag" id="b2d-history-action">⚔️ バトル開始</span>
            <span style="color:#64748b;font-weight:800;">🕒 朝〜深夜の進行停止</span>
          </div>
          <div class="bottom-action-row">
            <button type="button" class="btn-think" id="b2d-btn-think">⚡ 今すぐ考える</button>
            <button type="button" class="btn-backpack-mini" id="b2d-btn-backpack" title="持ち物を観察する">🎒</button>
          </div>
        </div>
      `;
      document.body.appendChild(ov);
      document.getElementById('b2d-btn-think').onclick = runBattleTurn;
      document.getElementById('b2d-btn-backpack').onclick = openBackpackModal;
      document.getElementById('b2d-btn-open-chest').onclick = claimChestAndClose;
    }
  }

  function openBackpackModal() {
    syncChestApplesToBag();
    const body = document.getElementById('backpack-body');
    if (!body) return;
    const inv = getInventorySnapshot();
    const meta = (window.DIG && window.DIG.CONST && window.DIG.CONST.ITEM_META) || {};
    const stats = (window.DIG && window.DIG.core) ? window.DIG.core.getSizeStats() : { pocketCap: 1 };
    const handText = (inv.hand && inv.hand.count > 0)
      ? `${(meta[inv.hand.id]?.icon || '🛠️')} ${(meta[inv.hand.id]?.name || inv.hand.id)} × ${inv.hand.count}`
      : '素手（なし）';

    const pocketChips = [];
    Object.keys(inv.pocket).forEach(k => {
      if (inv.pocket[k] > 0) {
        const m = meta[k] || { icon: '📦', name: k };
        pocketChips.push(`<span class="bp-chip">${m.icon} ${m.name} × ${inv.pocket[k]}</span>`);
      }
    });
    const bagLabels = { apple: '🍎 リンゴ', stone: '🪨 石', oil: '🧴 オイル', grass: '🌿 草' };
    const bagChips = [];
    Object.keys(inv.bagCounts).forEach(k => {
      if (inv.bagCounts[k] > 0) bagChips.push(`<span class="bp-chip">${bagLabels[k]} × ${inv.bagCounts[k]}</span>`);
    });

    body.innerHTML = `
      <div class="bp-sec">
        <div class="bp-sec-title">✋ 手に持っているもの・頭上</div>
        <div class="bp-chip-row">
          <span class="bp-chip">手枠：${handText}</span>
          <span class="bp-chip">頭上の土：${inv.headSoil}個</span>
        </div>
      </div>
      <div class="bp-sec">
        <div class="bp-sec-title">👖 ポケット（素材上限 ${stats.pocketCap}）</div>
        <div class="bp-chip-row">${pocketChips.length ? pocketChips.join('') : '<span style="color:#94a3b8;">空っぽ</span>'}</div>
      </div>
      <div class="bp-sec">
        <div class="bp-sec-title">🎁 宝箱・カバン</div>
        <div class="bp-chip-row">${bagChips.length ? bagChips.join('') : '<span style="color:#94a3b8;">空っぽ</span>'}</div>
      </div>
    `;
    if (typeof openModal === 'function') openModal('modal-backpack');
    else {
      const m = document.getElementById('modal-backpack');
      if (m) { m.style.display = 'flex'; m.classList.add('active'); }
    }
  }

  // --- 2Dバトル画面の開閉＆UI同期 ---
  function toggleNormalHud(hide) {
    ['status-panel', 'bottom-panel', 'side-icon-column', 'fan-menu-wrapper'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.visibility = hide ? 'hidden' : '';
    });
  }

  function syncBattleUI() {
    if (!B.ghost) return;
    const g = B.ghost;
    const pct = Math.max(0, Math.min(100, Math.round((g.hp / g.maxHp) * 100)));
    document.getElementById('b2d-enemy-name').textContent = `👻 ${g.name}（${g.sizeLabel}）`;
    document.getElementById('b2d-enemy-hp-text').textContent = `HP ${g.hp} / ${g.maxHp}`;
    document.getElementById('b2d-enemy-hp-bar').style.width = `${pct}%`;
    document.getElementById('b2d-pre-row').style.display = g.preDamaged ? 'block' : 'none';

    if (typeof life !== 'undefined' && life) {
      life.clamp();
      document.getElementById('b2d-val-stamina').textContent = life.stamina;
      document.getElementById('b2d-val-life').textContent = life.energy;
      document.getElementById('b2d-val-mental').textContent = life.mental;
      document.getElementById('b2d-bar-stamina').style.width = `${life.stamina}%`;
      document.getElementById('b2d-bar-life').style.width = `${life.energy}%`;
      document.getElementById('b2d-bar-mental').style.width = `${life.mental}%`;
    }
    const eSpec = (typeof getExpressionSpec === 'function') ? getExpressionSpec(ROBOT.emotion) : { icon: '🙂', label: '通常' };
    document.getElementById('b2d-hero-tag').textContent = `${eSpec.icon} ${eSpec.label}（背面）`;
  }

  function flashBattleFx(text, targetId = '', animClass = '') {
    const fx = document.getElementById('b2d-fx-text');
    if (fx) {
      fx.textContent = text;
      fx.classList.add('show');
      setTimeout(() => fx.classList.remove('show'), 1100);
    }
    if (targetId && animClass) {
      const card = document.getElementById(targetId);
      if (card) {
        card.classList.remove('b2d-anim-shake', 'b2d-anim-shiver');
        void card.offsetWidth;
        card.classList.add(animClass);
      }
    }
  }

  function openBattle2D() {
    if (!B.ghost || B.inBattle) return;
    B.inBattle = true;
    B.victoryPending = false;
    window.BATTLE_2D_ACTIVE = true;
    toggleNormalHud(true);

    const ov = document.getElementById('battle-2d-overlay');
    const chest = document.getElementById('b2d-chest-box');
    const thinkBtn = document.getElementById('b2d-btn-think');
    if (chest) chest.classList.remove('show');
    if (thinkBtn) thinkBtn.disabled = false;

    const preTxt = B.ghost.preDamaged
      ? `事前投げ当てで弱っている（HP ${B.ghost.hp}/${B.ghost.maxHp}）！`
      : `HP ${B.ghost.hp}/${B.ghost.maxHp} の極小お化けと重なった！`;
    document.getElementById('b2d-message-box').textContent = `${preTxt}「⚡ 今すぐ考える」でAIの振る舞いを観察しよう。`;
    document.getElementById('b2d-history-action').textContent = '⚔️ 極小お化けと遭遇';
    syncBattleUI();
    if (ov) ov.classList.add('active');
  }

  function closeBattle2D() {
    B.inBattle = false;
    B.victoryPending = false;
    window.BATTLE_2D_ACTIVE = false;
    const ov = document.getElementById('battle-2d-overlay');
    if (ov) ov.classList.remove('active');
    toggleNormalHud(false);
    syncGhostMesh();
    if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
    if (typeof saveWorldState === 'function') saveWorldState();
  }

  function claimChestAndClose() {
    B.chestApples += 1;
    saveChestApples();
    syncChestApplesToBag();
    if (B.ghost && B.ghost.spawnedNightKey !== 'manual_test') {
      B.defeatedNightKey = B.ghost.spawnedNightKey;
    }
    despawnGhost();
    if (typeof DIARY_LOGS !== 'undefined') DIARY_LOGS.push(`🎁 ${GAME_DAY}日目：極小お化けを倒し、宝箱から🍎リンゴ×1を手に入れた！`);
    if (typeof showToast === 'function') showToast('🎁 宝箱から 🍎リンゴ×1 を手に入れた！');
    closeBattle2D();
  }

  // --- バトル用アイテム消費ヘルパー（投げ用） ---
  function consumeOneThrowableItem() {
    const digSt = window.DIG && window.DIG.state;
    if (digSt && digSt.equip && digSt.equip.hand && digSt.equip.hand.count > 0) {
      const id = digSt.equip.hand.id;
      digSt.equip.hand.count -= 1;
      if (digSt.equip.hand.count <= 0) digSt.equip.hand = null;
      if (window.DIG.core) window.DIG.core.saveDigState();
      return { name: id === 'shovel' ? 'パステルスコップ' : id, dmg: id === 'shovel' ? 22 : 16 };
    }
    if (digSt && digSt.pocket) {
      for (const k of ['shovel', 'stone', 'soil', 'wood']) {
        if ((digSt.pocket[k] || 0) > 0) {
          digSt.pocket[k] -= 1;
          if (window.DIG.core) window.DIG.core.saveDigState();
          return { name: k === 'shovel' ? 'パステルスコップ' : k, dmg: k === 'shovel' ? 22 : 16 };
        }
      }
    }
    if (typeof BAG !== 'undefined' && Array.isArray(BAG)) {
      const idx = BAG.indexOf('stone');
      if (idx !== -1) {
        BAG.splice(idx, 1);
        return { name: '石', dmg: 18 };
      }
    }
    return null;
  }

  // --- バトル1ターン実行（Groq実通信必須・エラー時停止・時間停止） ---
  async function runBattleTurn() {
    if (!B.inBattle || !B.ghost || B.victoryPending) return;
    const commOn = window.AICommCore && window.AICommCore.isEnabled();
    const stEl = document.getElementById('b2d-ai-status');
    const msgEl = document.getElementById('b2d-message-box');
    const actEl = document.getElementById('b2d-history-action');
    const btn = document.getElementById('b2d-btn-think');

    if (!commOn) {
      stEl.textContent = '❌ 通信OFF停止';
      msgEl.textContent = '❌ 通信OFFのため思考できません（ダミー行動なし）。⚙️設定で通信ONにしてください。';
      return;
    }

    btn.disabled = true;
    stEl.textContent = '🟪 Ai通信中...';

    try {
      const g = B.ghost;
      const eff = (typeof getEffectiveParams === 'function')
        ? getEffectiveParams()
        : { curiosity: 50, cautionLimiter: 50, power: 50, eco: 50, logic: 50 };
      const diaryPages = (typeof ROBOT !== 'undefined' && Array.isArray(ROBOT.diaryPages))
        ? ROBOT.diaryPages.map((p, i) => `${i + 1}P:${p.text}`).join('\n') : 'なし';

      const promptText = `あなたは2Dバトル画面で「極小・ほそっちょのながれ星お化け(最弱)」と向かい合っている観察キャラです。
3ゲージ・持ち物・願い・裏ゲージ・トラウマ・日記帳を踏まえ、自由に1行動を選んで演技してください（戦う、持ち物を投げる、おなかが減ってリンゴを食べる、休む、震える、変な演技、逃げる、すべて自由）。

【敵の状態】${g.name}(${g.sizeLabel}) HP:${g.hp}/${g.maxHp}${g.preDamaged ? '（事前に投げた物が命中して弱っている）' : ''}
【自分の3ゲージ】たいりょく:${life.stamina}/100, おなか:${life.energy}/100, ごきげん:${life.mental}/100${ROBOT.isInjured ? ' / 🩹ケガ中' : ''}${ROBOT.isSick ? ' / 😷病気中' : ''}
${buildPersonalitySummary()}
【今の持ち物】${formatInventoryForPrompt()}
【5ページ日記帳】
${diaryPages || '白紙'}

【選べる行動】
- attack: ぶつかる／体当たりで攻撃
- throw: 手持ちのアイテム・土・石などを投げる
- eat_apple: カバンのリンゴを食べておなか回復
- rest: その場でひと休みしてたいりょく回復＆治療
- act: 変な演技・踊り・勘違い発言で様子を見る（敵がひるむことも）
- shiver: 怖がってガタガタ震える
- flee: 逃げ出して3Dフィールドへ戻る

JSONのみ出力:
{"action":"attack/throw/eat_apple/rest/act/shiver/flee","emotion":"normal/joy/anger/sad/fun/fear/shiver/think/surprise/run/struggle","thought":"小学生にも分かる短いセリフ(60文字以内)"}`;

      const res = await window.AI_SYS.api.requestDecision({
        promptText, mode: 'map', sendImageUrl: null, actionsCount: 7
      });

      if (!res || !res.ok) {
        stEl.textContent = '❌ 通信エラー';
        msgEl.textContent = `❌ Ai通信エラーで停止しました（回復・行動なし）：${res ? res.reason : '不明'}`;
        return;
      }

      const dec = res.data || {};
      const act = String(dec.action || 'act').toLowerCase();
      const thought = (typeof dec.thought === 'string' && dec.thought.trim()) ? dec.thought.trim() : 'うーん、どうしよう！';
      if (typeof POSE_TABLE !== 'undefined' && POSE_TABLE[dec.emotion]) ROBOT.emotion = dec.emotion;

      // バトル中の軽いおなか消費（おなか0ならたいりょく・ごきげんを追加減少）
      life.energy = Math.max(0, life.energy - 3);
      if (life.energy === 0) {
        life.stamina = Math.max(0, life.stamina - 5);
        life.mental = Math.max(0, life.mental - 5);
      }

      let enemyStunned = false;
      let logLabel = '';

      if (act === 'attack') {
        const dmg = Math.max(12, Math.min(20, Math.round(12 + (eff.power || 50) / 15)));
        g.hp = Math.max(0, g.hp - dmg);
        life.stamina = Math.max(0, life.stamina - 3);
        if (typeof addExpPoint === 'function') addExpPoint('power', 1);
        logLabel = `⚔️ 攻撃！お化けに -${dmg} ダメージ`;
        flashBattleFx(`💥 -${dmg} ダメージ！`, 'b2d-enemy-card', 'b2d-anim-shake');
      } else if (act === 'throw') {
        const thrown = consumeOneThrowableItem();
        life.stamina = Math.max(0, life.stamina - 3);
        if (thrown) {
          g.hp = Math.max(0, g.hp - thrown.dmg);
          if (typeof addExpPoint === 'function') addExpPoint('curiosity', 1);
          logLabel = `🎯 ${thrown.name}を投げた！-${thrown.dmg} ダメージ`;
          flashBattleFx(`🎯 ${thrown.name}命中 -${thrown.dmg}！`, 'b2d-enemy-card', 'b2d-anim-shake');
        } else {
          logLabel = '🎯 投げる物を探したが見つからなかった！';
          flashBattleFx('💦 手ぶらだった！', 'b2d-hero-card', 'b2d-anim-shiver');
        }
      } else if (act === 'eat_apple') {
        const aIdx = (typeof BAG !== 'undefined') ? BAG.indexOf('apple') : -1;
        if (aIdx !== -1) {
          BAG.splice(aIdx, 1);
          syncBagApplesBackToChest();
          const heal = ROBOT.isSick ? 25 : 50;
          life.energy = Math.min(100, life.energy + heal);
          life.mental = Math.min(100, life.mental + 10);
          logLabel = `🍎 バトル中にリンゴを食べた(おなか+${heal})`;
          flashBattleFx(`🍎 もぐもぐ おなか+${heal}`, 'b2d-hero-card', '');
        } else {
          logLabel = '🍎 リンゴを探したが持っていなかった';
          flashBattleFx('🍎 リンゴがない…', 'b2d-hero-card', 'b2d-anim-shiver');
        }
      } else if (act === 'rest') {
        life.stamina = Math.min(100, life.stamina + 35);
        life.mental = Math.min(100, life.mental + 8);
        ROBOT.isInjured = false;
        ROBOT.isSick = false;
        logLabel = '💤 その場でひと休み（たいりょく+35）';
        flashBattleFx('💤 ひと休み +35', 'b2d-hero-card', '');
      } else if (act === 'shiver') {
        ROBOT.emotion = 'shiver';
        logLabel = '🥶 ガタガタ震えて動けなかった';
        flashBattleFx('🥶 ガタガタ…', 'b2d-hero-card', 'b2d-anim-shiver');
      } else if (act === 'flee') {
        life.stamina = Math.max(0, life.stamina - 3);
        ROBOT.emotion = 'run';
        if (typeof addExpPoint === 'function') addExpPoint('curiosity', 1);
        g.absX = Math.max(-10, Math.min(14, g.absX + (g.absX >= 2 ? 2 : -2)));
        if (typeof DIARY_LOGS !== 'undefined') DIARY_LOGS.push(`💨 ${GAME_DAY}日目：極小お化けから逃げ出した（${thought}）`);
        if (typeof showToast === 'function') showToast('💨 バトルから逃げ出した！');
        closeBattle2D();
        return;
      } else {
        life.stamina = Math.max(0, life.stamina - 2);
        enemyStunned = Math.random() < 0.5;
        if (typeof addExpPoint === 'function') addExpPoint('cautionLimiter', 1);
        logLabel = enemyStunned ? '🎭 不思議な演技でお化けがひるんだ！' : '🎭 不思議な演技で様子を見た';
        flashBattleFx(enemyStunned ? '🌀 お化けがひるんだ！' : '🎭 ふしぎな演技！', 'b2d-enemy-card', enemyStunned ? 'b2d-anim-shiver' : '');
      }

      // 勝利判定 → 宝箱表示
      if (g.hp <= 0) {
        B.victoryPending = true;
        actEl.textContent = `🏆 勝利！${logLabel}`;
        msgEl.textContent = thought;
        stEl.textContent = '🎁 勝利！宝箱出現';
        syncBattleUI();
        document.getElementById('b2d-chest-box').classList.add('show');
        return;
      }

      // お化けの反撃（最弱：4〜7ダメージ・まれにビックリ生物トラウマ発症）
      let counterNote = '';
      if (!enemyStunned) {
        const eDmg = 4 + Math.floor(Math.random() * 4);
        life.stamina = Math.max(0, life.stamina - eDmg);
        life.mental = Math.max(0, life.mental - 3);
        counterNote = ` ／ 👻反撃 -${eDmg}`;
        if (typeof addTraumaById === 'function' && Math.random() < 0.22) {
          if (addTraumaById('monster', true)) counterNote += '（⚡ビックリ生物トラウマ発症！）';
        }
        setTimeout(() => flashBattleFx(`👻 お化けの反撃 -${eDmg}`, 'b2d-hero-card', 'b2d-anim-shake'), 380);
      }

      // 5ページ日記帳へバトル体験を追記
      if (Array.isArray(ROBOT.diaryPages)) {
        const tStr = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
        ROBOT.diaryPages.push({ turn: (window.AI_SYS.state?.turnSequenceNo || 0), time: tStr, text: `【バトル】${logLabel}${counterNote}` });
        while (ROBOT.diaryPages.length > 5) ROBOT.diaryPages.shift();
      }

      actEl.textContent = `${logLabel}${counterNote}`;
      msgEl.textContent = thought;
      stEl.textContent = '🟪 Groq思考完了';
      syncBattleUI();

      if (life.stamina <= 0) {
        if (typeof showToast === 'function') showToast('💫 力尽きてバトルが終了した…');
        setTimeout(() => closeBattle2D(), 900);
      }
    } finally {
      if (!B.victoryPending) btn.disabled = false;
    }
  }

  // --- 普段のAI思考への情報差し込み＆毎ターン連動 ---
  function registerCoreHooks() {
    if (!window.AICommCore) return;

    window.AICommCore.registerBodySensor(() => {
      if (typeof ROBOT !== 'undefined') ROBOT.ghostNear = false; // 旧強制逃げ無効化
      updateGhostLifecycle();
      const lines = [buildPersonalitySummary()];
      if (B.ghost && getSkyMode() === 'anime') {
        const r = getRobotCoords();
        const dx = B.ghost.absX - r.absX;
        const dz = B.ghost.absZ - r.absZ;
        const dist = Math.max(Math.abs(dx), Math.abs(dz));
        lines.push(`【夜のお化け情報】${absToDirLabel(dx, dz)}へ分割${dist}マス先に極小お化け(最弱・HP${B.ghost.hp}/${B.ghost.maxHp})が接近中。興味がなければ無視してよい。近づく・アイテムを投げる・震える・逃げるなど性格と裏ゲージとトラウマに合わせて自由に振る舞うこと。`);
      }
      return lines.join('\n');
    });

    window.AICommCore.registerPostTurnHook(() => {
      syncBagApplesBackToChest();
      if (typeof ROBOT !== 'undefined') ROBOT.ghostNear = false;
      updateGhostLifecycle();
      if (!B.ghost || getSkyMode() !== 'anime') return;

      // キャラ移動で重なったかチェック → 未接触ならお化けが1分割マス接近して再チェック
      if (isGhostOverlappingRobot()) {
        openBattle2D();
        return;
      }
      stepGhostTowardRobot();
      if (isGhostOverlappingRobot()) {
        openBattle2D();
      }
    });
  }

  // --- テスト用ボタン上書き（日記帳の「👻お化けテスト」で即出現） ---
  window.triggerGhostTestFromDiary = function() {
    if (getSkyMode() !== 'anime') {
      if (typeof showToast === 'function') showToast('🔭 観察モード中は出現しません（①ゲームへ戻してください）');
      return;
    }
    spawnTinyGhostAtEdge(true);
    if (typeof closeModal === 'function') closeModal('modal-diary');
  };

  // --- 初期化＆3D浮遊アニメーション ---
  function boot() {
    injectStylesAndDOM();
    loadChestApples();
    hookDigThrow();
    registerCoreHooks();
    updateGhostLifecycle();

    if (typeof updateRobotUnifiedAnimation === 'function' && !updateRobotUnifiedAnimation._b2dHooked) {
      const _origAnim = updateRobotUnifiedAnimation;
      updateRobotUnifiedAnimation = function(t) {
        _origAnim(t);
        if (B.mesh && B.mesh.visible && B.ghost) {
          B.mesh.position.y = B.ghost.subY * 0.2 + 0.03 + Math.sin(t * 4.5) * 0.03;
        }
      };
      updateRobotUnifiedAnimation._b2dHooked = true;
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 180));
  else setTimeout(boot, 180);

  if (window.DebugGuard) window.DebugGuard.markLoaded('battle_2d.js');
})();
