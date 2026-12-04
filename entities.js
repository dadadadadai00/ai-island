// ============================================================================
// 【コア④：第1段階 舞台管理 ＆ 自律住人エンジン（entities.js）】
// ・旧要素（物々交換NPC・敵・素材パズル・ペット効果・side_1〜5・executeTurn上書き）を全廃
// ・マイホーム(home)定義の独立保護 ＋ 天1〜5／地1〜5の地形・色パレット管理
// ・独自の性格・記憶・印象を持つ自律住人（2名）の3D描画・移動・会話記録APIを提供
// ============================================================================
(function initPhase1EntitiesModule() {
  if (typeof THREE === 'undefined' || typeof scene === 'undefined') return;

  const STORAGE_KEY = 'island_phase1_entities_v1';
  const ALLOWED_GROUPS = new Set(['home', 'sky', 'earth']);

  // --------------------------------------------------------------------------
  // 1. マイホーム(home)定義の独立保護 ＆ 旧育成エリア(side_1~5)の遮断
  // --------------------------------------------------------------------------
  window.AREA_REGISTRY = window.AREA_REGISTRY || {};

  const CLEAN_HOME_DEF = {
    id: 'home',
    group: 'home',
    name: '🏠 マイホーム（パステル島・生活拠点）',
    stage: 1,
    persistent: true,
    palette: {
      pastelGreenTop: 0xa7f3d0,
      pastelGreenMid: 0x86efac,
      dryPastelSoil:  0xd4a373,
      wetSoilLv2:     0xb07d56
    },
    spawn: { x: 0, z: 0, lv: 0 },
    defaultHeight: 0,
    heights: { '1,2': 1, '0,0': 0 },
    carves: [],
    items: [
      { type: 'apple', x: -1, z: 1 },
      { type: 'apple', x: 1, z: 0 },
      { type: 'water', x: -1, z: -1 }
    ],
    portals: [
      { type: 'stairs_up', x: 2,  z: -2, target: 'sky_1',   label: '🪜 天1へ（第1段階）' },
      { type: 'hole_down', x: 0,  z: -1, target: 'earth_1', label: '🕳️ 地1へ（第1段階）' }
    ]
  };

  // homeを第1段階のきれいな生活拠点として保護
  window.AREA_REGISTRY.home = CLEAN_HOME_DEF;

  // --------------------------------------------------------------------------
  // 2. 自律住人データ（独自の性格・記憶・1号機への印象をアプリ側で保有）
  // --------------------------------------------------------------------------
  function createDefaultResidents() {
    return [
      {
        id: 'res_mint',
        name: 'ミント',
        icon: '🌿',
        areaId: 'home',
        x: 1,
        z: -1,
        lv: 0,
        rotY: Math.PI * 0.25,
        colorBody: 0x34d399,
        colorHead: 0xd1fae5,
        colorAccent: 0xfde047,
        personality: 'おだやかで観察好き。風や水辺の気配を楽しむ落ち着いた話し方をする',
        memory: [],
        impressionOfRobot: 'まだ話したばかり。どんな子か気になっている',
        lastSpoken: ''
      },
      {
        id: 'res_luka',
        name: 'ルカ',
        icon: '🌟',
        areaId: 'home',
        x: -2,
        z: 0,
        lv: 0,
        rotY: Math.PI * 0.5,
        colorBody: 0xf472b6,
        colorHead: 0xfce7f3,
        colorAccent: 0x38bdf8,
        personality: '好奇心旺盛でおしゃべり好き。思いついた遊びや発見を元気に共有したがる',
        memory: [],
        impressionOfRobot: '一緒に遊べそうな仲間だなと思っている',
        lastSpoken: ''
      }
    ];
  }

  const state = {
    currentAreaId: 'home',
    homeSnapshot: null,
    residents: createDefaultResidents()
  };

  function loadEntitiesState() {
    try {
      const store = (typeof safeStorage !== 'undefined') ? safeStorage : localStorage;
      const raw = store && store.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.currentAreaId === 'string' && isAreaAllowed(parsed.currentAreaId)) {
          state.currentAreaId = parsed.currentAreaId;
        }
        if (parsed.homeSnapshot && typeof parsed.homeSnapshot === 'object') {
          state.homeSnapshot = parsed.homeSnapshot;
        }
        if (Array.isArray(parsed.residents) && parsed.residents.length) {
          const defaults = createDefaultResidents();
          state.residents = defaults.map(def => {
            const saved = parsed.residents.find(r => r && r.id === def.id);
            if (!saved) return def;
            return {
              ...def,
              areaId: isAreaAllowed(saved.areaId) ? saved.areaId : def.areaId,
              x: Number.isFinite(saved.x) ? Math.max(-2, Math.min(2, saved.x)) : def.x,
              z: Number.isFinite(saved.z) ? Math.max(-2, Math.min(2, saved.z)) : def.z,
              lv: Number.isFinite(saved.lv) ? saved.lv : def.lv,
              rotY: Number.isFinite(saved.rotY) ? saved.rotY : def.rotY,
              memory: Array.isArray(saved.memory)
                ? saved.memory.map(m => String(m || '').trim().slice(0, 90)).filter(Boolean).slice(-4)
                : [],
              impressionOfRobot: (typeof saved.impressionOfRobot === 'string' && saved.impressionOfRobot.trim())
                ? saved.impressionOfRobot.trim().slice(0, 80)
                : def.impressionOfRobot,
              lastSpoken: (typeof saved.lastSpoken === 'string') ? saved.lastSpoken.trim().slice(0, 90) : ''
            };
          });
        }
      }
    } catch (e) {
      console.warn('Entities state load error:', e);
    }
  }

  function saveEntitiesState() {
    try {
      const store = (typeof safeStorage !== 'undefined') ? safeStorage : localStorage;
      if (!store) return;
      store.setItem(STORAGE_KEY, JSON.stringify({
        currentAreaId: state.currentAreaId,
        homeSnapshot: state.homeSnapshot,
        residents: state.residents
      }));
    } catch (e) {}
  }

  function isAreaAllowed(areaId) {
    if (!areaId || typeof areaId !== 'string') return false;
    if (areaId.startsWith('side_')) return false;
    const def = window.AREA_REGISTRY && window.AREA_REGISTRY[areaId];
    if (!def) return false;
    return ALLOWED_GROUPS.has(def.group);
  }

  function getAreaDef(areaId) {
    if (isAreaAllowed(areaId)) return window.AREA_REGISTRY[areaId];
    return CLEAN_HOME_DEF;
  }

  // --------------------------------------------------------------------------
  // 3. 3D住人メッシュ描画（箱型パステル住人・滑らかアニメ対応）
  // --------------------------------------------------------------------------
  const residentGroup = new THREE.Group();
  residentGroup.name = 'phase1_residents_group';
  scene.add(residentGroup);

  const residentVisuals = new Map(); // id -> { group, head, armL, armR, curPos, targetPos, rotY }

  function createResidentMesh(res) {
    const g = new THREE.Group();
    g.name = `resident_${res.id}`;

    const matBody = new THREE.MeshLambertMaterial({ color: res.colorBody });
    const matHead = new THREE.MeshLambertMaterial({ color: res.colorHead });
    const matDark = new THREE.MeshLambertMaterial({ color: 0x1e293b });
    const matAcc  = new THREE.MeshBasicMaterial({ color: res.colorAccent });

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.38, 0.28), matBody);
    body.position.y = 0.29;
    g.add(body);

    const head = new THREE.Group();
    head.position.set(0, 0.48, 0);
    const headBox = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.30, 0.30), matHead);
    headBox.position.y = 0.15;
    head.add(headBox);

    const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.08, 0.04), matDark);
    eyeL.position.set(-0.075, 0.16, 0.155);
    const eyeR = eyeL.clone();
    eyeR.position.x = 0.075;
    head.add(eyeL, eyeR);

    const crest = new THREE.Mesh(new THREE.OctahedronGeometry(0.065, 0), matAcc);
    crest.position.y = 0.36;
    head.add(crest);
    g.add(head);

    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.10), matDark);
    armL.position.set(-0.23, 0.34, 0);
    const armR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.10), matDark);
    armR.position.set(0.23, 0.34, 0);
    g.add(armL, armR);

    const legL = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.14, 0.12), matDark);
    legL.position.set(-0.09, 0.07, 0);
    const legR = legL.clone();
    legR.position.x = 0.09;
    g.add(legL, legR);

    // 頭上の軽量ネームプレート
    const cv = document.createElement('canvas');
    cv.width = 192; cv.height = 48;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = 'rgba(15,23,42,0.78)';
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(6, 6, 180, 36, 14) : ctx.fillRect(6, 6, 180, 36);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${res.icon} ${res.name}`, 96, 25);
    const nameTex = new THREE.CanvasTexture(cv);
    const labelSp = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTex, transparent: true, depthWrite: false }));
    labelSp.scale.set(0.88, 0.22, 1);
    labelSp.position.set(0, 1.02, 0);
    g.add(labelSp);

    // 1号機サイズ（標準〜極小）と馴染む控えめスケール
    g.scale.set(0.55, 0.55, 0.55);

    const topY = (typeof getSurfaceYAt === 'function') ? getSurfaceYAt(res.x, res.z, null, 2) : 0;
    const initPos = new THREE.Vector3(res.x, topY, res.z);
    g.position.copy(initPos);
    g.rotation.y = res.rotY || 0;

    return {
      group: g,
      head,
      armL,
      armR,
      curPos: initPos.clone(),
      targetPos: initPos.clone()
    };
  }

  function rebuildResidentMeshes(instant = false) {
    while (residentGroup.children.length) residentGroup.remove(residentGroup.children[0]);
    residentVisuals.clear();

    const active = getCurrentAreaResidents();
    active.forEach(res => {
      res.lv = (typeof HEIGHT_MAP !== 'undefined' && HEIGHT_MAP[`${res.x},${res.z}`] !== undefined)
        ? HEIGHT_MAP[`${res.x},${res.z}`] : 0;
      const vis = createResidentMesh(res);
      if (instant) vis.curPos.copy(vis.targetPos);
      residentVisuals.set(res.id, vis);
      residentGroup.add(vis.group);
    });
  }

  function animateResidents(t) {
    const active = getCurrentAreaResidents();
    active.forEach((res, idx) => {
      const vis = residentVisuals.get(res.id);
      if (!vis) return;
      const ty = (typeof getSurfaceYAt === 'function') ? getSurfaceYAt(res.x, res.z, null, 2) : 0;
      vis.targetPos.set(res.x, ty, res.z);
      vis.curPos.lerp(vis.targetPos, 0.14);
      vis.group.position.copy(vis.curPos);

      let diffRot = (res.rotY || 0) - vis.group.rotation.y;
      while (diffRot > Math.PI) diffRot -= Math.PI * 2;
      while (diffRot < -Math.PI) diffRot += Math.PI * 2;
      vis.group.rotation.y += diffRot * 0.16;

      // 穏やかな呼吸＆しぐさ
      const phase = t * 2.8 + idx * 1.9;
      vis.head.rotation.z = Math.sin(phase) * 0.07;
      vis.armL.rotation.x = Math.sin(phase * 1.2) * 0.14;
      vis.armR.rotation.x = -Math.sin(phase * 1.2) * 0.14;
    });
  }

  // --------------------------------------------------------------------------
  // 4. 住人の自律行動（ポストターン呼び出し）・距離判定・会話記憶API
  // --------------------------------------------------------------------------
  function getCurrentAreaResidents() {
    return state.residents.filter(r => r.areaId === state.currentAreaId);
  }

  function getDistanceToRobot(res) {
    if (!res || typeof ROBOT === 'undefined' || !ROBOT.pos) return 99;
    return Math.max(Math.abs(res.x - ROBOT.pos.x), Math.abs(res.z - ROBOT.pos.z));
  }

  function getDirLabelFromRobot(res) {
    if (!res || typeof ROBOT === 'undefined' || !ROBOT.pos) return '近く';
    const dx = res.x - ROBOT.pos.x;
    const dz = res.z - ROBOT.pos.z;
    if (dx === 0 && dz === 0) return '同じマス';
    const ns = dz < 0 ? '北' : (dz > 0 ? '南' : '');
    const ew = dx > 0 ? '東' : (dx < 0 ? '西' : '');
    return (ns + ew) || '近く';
  }

  function getNearbyResidents(maxDist = 1) {
    return getCurrentAreaResidents()
      .map(res => ({ resident: res, dist: getDistanceToRobot(res), dir: getDirLabelFromRobot(res) }))
      .filter(entry => entry.dist <= maxDist)
      .sort((a, b) => a.dist - b.dist);
  }

  function findResidentByName(nameHint = '') {
    const active = getCurrentAreaResidents();
    if (!active.length) return null;
    const clean = String(nameHint || '').trim();
    if (clean) {
      const hit = active.find(r => r.name === clean || clean.includes(r.name) || r.id === clean);
      if (hit) return hit;
    }
    // 指定がない場合は一番近い住人
    const sorted = active.slice().sort((a, b) => getDistanceToRobot(a) - getDistanceToRobot(b));
    return sorted[0] || null;
  }

  function recordResidentInteraction(residentId, robotSaid, residentReply, newImpression) {
    const res = state.residents.find(r => r.id === residentId || r.name === residentId);
    if (!res) return null;

    // 1号機の方を向く
    if (typeof ROBOT !== 'undefined' && ROBOT.pos) {
      const dx = ROBOT.pos.x - res.x;
      const dz = ROBOT.pos.z - res.z;
      if (dx !== 0 || dz !== 0) res.rotY = Math.atan2(dx, dz);
    }

    const rSaid = String(robotSaid || '').trim().slice(0, 60);
    const rRep  = String(residentReply || '').trim().slice(0, 75);
    if (rRep) res.lastSpoken = rRep;

    const memo = rSaid
      ? `1号機「${rSaid}」→自分「${rRep || 'うなずいた'}」`
      : `1号機と話した「${rRep || '挨拶した'}」`;
    res.memory.push(memo.slice(0, 90));
    while (res.memory.length > 4) res.memory.shift();

    if (typeof newImpression === 'string' && newImpression.trim() && newImpression.trim().toLowerCase() !== 'none') {
      res.impressionOfRobot = newImpression.trim().slice(0, 80);
    }

    saveEntitiesState();
    syncAreaAndResidentUI();
    return res;
  }

  // ターン終了後に住人が気ままに1マス散歩 or 1号機の方を見る（追加API通信ゼロ）
  function stepResidentsAfterTurn(interactedResidentId = '') {
    const active = getCurrentAreaResidents();
    const dirs = [
      { dx: 0, dz: -1, rot: Math.PI },
      { dx: 0, dz: 1,  rot: 0 },
      { dx: 1, dz: 0,  rot: Math.PI / 2 },
      { dx: -1, dz: 0, rot: -Math.PI / 2 }
    ];

    active.forEach(res => {
      if (res.id === interactedResidentId) return;

      // 1号機のすぐ隣にいたら時々こちらを向く
      const dist = getDistanceToRobot(res);
      if (dist <= 1 && Math.random() < 0.65) {
        const dx = ROBOT.pos.x - res.x;
        const dz = ROBOT.pos.z - res.z;
        if (dx !== 0 || dz !== 0) res.rotY = Math.atan2(dx, dz);
        return;
      }

      // 約45%の確率で隣接マスへ1歩散歩（水辺や他キャラと重なりすぎないように移動）
      if (Math.random() < 0.45) {
        const shuffled = dirs.slice().sort(() => Math.random() - 0.5);
        for (let i = 0; i < shuffled.length; i++) {
          const d = shuffled[i];
          const nx = res.x + d.dx;
          const nz = res.z + d.dz;
          if (nx < -2 || nx > 2 || nz < -2 || nz > 2) continue;
          if (typeof ROBOT !== 'undefined' && ROBOT.pos && nx === ROBOT.pos.x && nz === ROBOT.pos.z) continue;
          if (active.some(other => other.id !== res.id && other.x === nx && other.z === nz)) continue;
          const topLv = (typeof HEIGHT_MAP !== 'undefined' && HEIGHT_MAP[`${nx},${nz}`] !== undefined) ? HEIGHT_MAP[`${nx},${nz}`] : 0;
          if (Math.abs(topLv - (res.lv || 0)) > 1) continue;

          res.x = nx;
          res.z = nz;
          res.lv = topLv;
          res.rotY = d.rot;
          break;
        }
      }
    });

    saveEntitiesState();
    syncAreaAndResidentUI();
  }

  function formatResidentsForPrompt() {
    const active = getCurrentAreaResidents();
    if (!active.length) return 'このエリアには他の住人はいない。';
    return active.map(res => {
      const dist = getDistanceToRobot(res);
      const dir = getDirLabelFromRobot(res);
      const reachTag = dist <= 1 ? '【会話できる距離】' : `【${dir}へ${dist}マス先】`;
      const recentMemo = res.memory.length ? res.memory[res.memory.length - 1] : 'まだ会話していない';
      return `- ${res.icon}${res.name} ${reachTag} 座標(${res.x},${res.z}) / 性格:${res.personality} / 相手から見た1号機の印象:${res.impressionOfRobot} / 直近の出来事:${recentMemo}`;
    }).join('\n');
  }

  // --------------------------------------------------------------------------
  // 5. エリア切替（マイホーム保護 ＋ 天1〜5・地1〜5の地形パレット適用）
  // --------------------------------------------------------------------------
  function captureHomeSnapshot() {
    if (state.currentAreaId !== 'home') return;
    state.homeSnapshot = {
      heightMap: JSON.parse(JSON.stringify(HEIGHT_MAP || {})),
      chipMap: JSON.parse(JSON.stringify(CHIP_MAP || {})),
      items: JSON.parse(JSON.stringify(WORLD_ITEMS || []))
    };
  }

  function applyPalette(palette) {
    if (!palette || typeof SPACE_COLORS === 'undefined') return;
    if (palette.pastelGreenTop !== undefined) SPACE_COLORS.pastelGreenTop = palette.pastelGreenTop;
    if (palette.pastelGreenMid !== undefined) SPACE_COLORS.pastelGreenMid = palette.pastelGreenMid;
    if (palette.dryPastelSoil  !== undefined) SPACE_COLORS.dryPastelSoil  = palette.dryPastelSoil;
    if (palette.wetSoilLv2     !== undefined) SPACE_COLORS.wetSoilLv2     = palette.wetSoilLv2;
  }

  function applyAreaTerrain(def) {
    applyPalette(def.palette);

    if (def.id === 'home' && state.homeSnapshot) {
      Object.keys(HEIGHT_MAP).forEach(k => delete HEIGHT_MAP[k]);
      Object.assign(HEIGHT_MAP, JSON.parse(JSON.stringify(state.homeSnapshot.heightMap)));
      CHIP_MAP = JSON.parse(JSON.stringify(state.homeSnapshot.chipMap || {}));
      WORLD_ITEMS = JSON.parse(JSON.stringify(state.homeSnapshot.items || []));
    } else {
      for (let x = -2; x <= 2; x++) {
        for (let z = -2; z <= 2; z++) {
          HEIGHT_MAP[`${x},${z}`] = def.defaultHeight ?? 0;
        }
      }
      if (def.heights) {
        Object.keys(def.heights).forEach(k => { HEIGHT_MAP[k] = def.heights[k]; });
      }
      CHIP_MAP = {};
      if (Array.isArray(def.carves)) {
        def.carves.forEach(c => {
          if (c.type === 'top' && typeof carveTopSubLayers === 'function') {
            carveTopSubLayers(c.x, c.z, HEIGHT_MAP[`${c.x},${c.z}`] ?? 0, c.keep ?? 2);
          } else if (c.type === 'tunnel' && typeof carveCrawlTunnelBlock === 'function') {
            carveCrawlTunnelBlock(c.x, c.z, c.lv ?? 0, c.w ?? 3, c.h ?? 2);
          }
        });
      }
      // 第1段階のアイテムのみ残す（旧 stone / grass / oil は除外）
      WORLD_ITEMS = (Array.isArray(def.items) ? def.items : [])
        .filter(it => it && (it.type === 'apple' || it.type === 'water'))
        .map(it => ({ type: it.type, x: it.x, z: it.z }));
    }

    // マイホームおよび第1段階エリアには最低1つの湧き水スポットを保証
    if (!WORLD_ITEMS.some(it => it.type === 'water')) {
      WORLD_ITEMS.push({ type: 'water', x: -1, z: -1 });
    }
    if (typeof enforceOuterWaterWallIntegrity === 'function') enforceOuterWaterWallIntegrity();
  }

  function switchAreaById(areaId, silent = false) {
    if (!isAreaAllowed(areaId)) {
      if (!silent && typeof showToast === 'function') showToast('このエリアは第1段階では休止中です');
      return false;
    }

    const fade = document.getElementById('area-fade');
    const doSwitch = () => {
      captureHomeSnapshot();
      const def = getAreaDef(areaId);
      state.currentAreaId = def.id;
      applyAreaTerrain(def);

      if (typeof ROBOT !== 'undefined' && ROBOT.pos) {
        const sp = def.spawn || { x: 0, z: 0, lv: 0 };
        ROBOT.pos.x = sp.x;
        ROBOT.pos.z = sp.z;
        ROBOT.pos.lv = HEIGHT_MAP[`${sp.x},${sp.z}`] ?? 0;
        ROBOT.pos.sx = 2;
        ROBOT.pos.sz = 2;
        ROBOT.posture = (typeof getSafePostureAt === 'function') ? getSafePostureAt(sp.x, sp.z, ROBOT.pos.lv) : 'stand';
      }

      if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
      rebuildResidentMeshes(true);
      if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition(true);
      if (typeof cameraDirty !== 'undefined') cameraDirty = true;
      if (typeof updateAllCamerasTransform === 'function') updateAllCamerasTransform();
      if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
      syncAreaAndResidentUI();
      saveEntitiesState();
      if (typeof saveWorldState === 'function') saveWorldState();
      if (!silent && typeof showToast === 'function') showToast(`📍 ${def.name} へ移動しました`);
    };

    if (fade && !silent) {
      fade.style.opacity = '1';
      setTimeout(() => {
        doSwitch();
        fade.style.opacity = '0';
      }, 220);
    } else {
      doSwitch();
    }
    return true;
  }

  // --------------------------------------------------------------------------
  // 6. 上部UI・手帳UI・設定画面エリア移動との接続
  // --------------------------------------------------------------------------
  function syncAreaAndResidentUI() {
    const def = getAreaDef(state.currentAreaId);
    const active = getCurrentAreaResidents();

    const areaEl = document.getElementById('ui-area-name');
    if (areaEl) areaEl.innerText = def.name;

    const badgeEl = document.getElementById('ui-pet-badge');
    if (badgeEl) {
      badgeEl.innerText = active.length
        ? `🧑‍🤝‍🧑 住人:${active.map(r => r.name).join('・')}`
        : '🧑‍🤝‍🧑 住人:なし';
    }

    const dAreaEl = document.getElementById('diary-area-label');
    if (dAreaEl) dAreaEl.innerText = `📍 ${def.name}`;

    const dResEl = document.getElementById('diary-pet-label');
    if (dResEl) {
      dResEl.innerText = active.length
        ? `🧑‍🤝‍🧑 島の住人：${active.map(r => `${r.icon}${r.name}(${r.x},${r.z})`).join(' ／ ')}`
        : '🧑‍🤝‍🧑 このエリアに他の住人はいません';
    }
  }

  // 設定画面の「テスト用エリア移動」を保存時・選択時に連動
  if (typeof saveSettings === 'function' && !saveSettings._entitiesHooked) {
    const _origSave = saveSettings;
    saveSettings = function() {
      _origSave.apply(this, arguments);
      const jumpSel = document.getElementById('setting-jump-area');
      if (jumpSel && jumpSel.value) {
        const target = jumpSel.value;
        jumpSel.value = '';
        switchAreaById(target, false);
      }
    };
    saveSettings._entitiesHooked = true;
  }

  // 初期化時に住人・エリア保存も一緒に消去
  if (typeof resetGameDirectly === 'function' && !resetGameDirectly._entitiesHooked) {
    const _origReset = resetGameDirectly;
    resetGameDirectly = async function() {
      try {
        const store = (typeof safeStorage !== 'undefined') ? safeStorage : localStorage;
        if (store) store.removeItem(STORAGE_KEY);
      } catch (e) {}
      return await _origReset.apply(this, arguments);
    };
    resetGameDirectly._entitiesHooked = true;
  }

  // アニメーション・UI更新へ安全にフック
  if (typeof updateRobotUnifiedAnimation === 'function' && !updateRobotUnifiedAnimation._entitiesHooked) {
    const _origAnim = updateRobotUnifiedAnimation;
    updateRobotUnifiedAnimation = function(t) {
      _origAnim(t);
      animateResidents(t);
    };
    updateRobotUnifiedAnimation._entitiesHooked = true;
  }

  if (typeof updateEnvironmentAndUI === 'function' && !updateEnvironmentAndUI._entitiesHooked) {
    const _origUI = updateEnvironmentAndUI;
    updateEnvironmentAndUI = function() {
      const r = _origUI.apply(this, arguments);
      syncAreaAndResidentUI();
      return r;
    };
    updateEnvironmentAndUI._entitiesHooked = true;
  }

  // --------------------------------------------------------------------------
  // 7. 公開API ＆ 初期起動
  // --------------------------------------------------------------------------
  window.switchAreaById = switchAreaById;
  window.ISLAND_ENTITIES = Object.freeze({
    getCurrentAreaId: () => state.currentAreaId,
    getCurrentArea: () => getAreaDef(state.currentAreaId),
    switchAreaById,
    getResidents: getCurrentAreaResidents,
    getAllResidents: () => state.residents,
    getNearbyResidents,
    findResidentByName,
    recordResidentInteraction,
    stepResidentsAfterTurn,
    formatResidentsForPrompt,
    rebuildResidentMeshes,
    syncAreaAndResidentUI
  });

  loadEntitiesState();
  // 起動時に現在エリアを復元（マイホームの場合は既存地形を崩さず住人だけ配置）
  if (state.currentAreaId !== 'home') {
    applyAreaTerrain(getAreaDef(state.currentAreaId));
    if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
  }
  rebuildResidentMeshes(true);
  syncAreaAndResidentUI();

  if (window.DebugGuard) window.DebugGuard.markLoaded('entities.js');
})();
