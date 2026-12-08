// ============================================================================
// 【分割AI通信モジュール 3/4：ai_core.js】
// ・非プロンプト方針（データ駆動・AI要約循環・表現の増幅）
// ・カメラ視界検知（生命施設＋見かけた一般物）＋到着時自動手帳記録＋発見専用自由メモ(diary_memo)
// ・海上からの水面浮力上陸（平地岸へ上陸可／高壁は別岸へ泳ぐかdig）の物理事実を正確に提示
// ・歩くは基本視界（左右）クリア、走る動作追加時用の狭視野・暗部フックを温存
// ・持ち物満杯時の事実明示（満杯pickup空振り防止）
// ・掘削の体格差ルール対応（リーチ＝身長1〜5、count 1〜幅×身長の自由選択、front/down/under/up）
// ・自動タイムマシン（直前5ターン分の開始前状態＋実AI判断JSONを自動保存・巻き戻し）
// ・直前の実AI判断JSONを再テストする共通実行パス（API消費ゼロ・修正答え合わせ用）
// ・1分割ずつの定速歩行 → 到着後5秒で自然体（ゆらゆら待機）へ自動復帰を連携
// ============================================================================
(function initAiCoreModule() {
  const SYS = window.AI_SYS;
  if (!SYS || !SYS.state || !SYS.api) return;
  if (window.AICommCore) return;

  const CONST = SYS.CONST;
  const ST = SYS.state;
  const API = SYS.api;
  const CAM = SYS.camera || {
    captureRobotFirstPersonImage: () => null,
    rotToShortDirName: (rot) => (typeof getDirNameFromRot === 'function' ? getDirNameFromRot(rot).replace('(斜め)', '') : '北')
  };

  // --- 自動タイムマシン（直前5ターン保存＆実AI判断再テスト） ---
  const TIMEMACHINE_KEY = 'ais_island_timemachine_v1';
  const MAX_TM_HISTORY = 5;
  const tmState = {
    history: [],        // [{ turnNo, day, timeStep, savedAt, beforeSnapshot, decision, resMeta, promptText, auditLite }]
    pendingReplay: null // 巻き戻し済みの直前ターンエントリ（何回でも再テスト可能）
  };

  function deepClone(obj) {
    try { return JSON.parse(JSON.stringify(obj)); } catch (e) { return null; }
  }

  function saveTimeMachineStore() {
    const payload = {
      history: tmState.history.slice(-MAX_TM_HISTORY),
      pendingReplay: tmState.pendingReplay || null
    };
    const store = (typeof safeStorage !== 'undefined') ? safeStorage : (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return;
    try {
      store.setItem(TIMEMACHINE_KEY, JSON.stringify(payload));
    } catch (e) {
      while (payload.history.length > 1) {
        payload.history.shift();
        try {
          store.setItem(TIMEMACHINE_KEY, JSON.stringify(payload));
          tmState.history = payload.history;
          return;
        } catch (e2) {}
      }
    }
  }

  function loadTimeMachineStore() {
    const store = (typeof safeStorage !== 'undefined') ? safeStorage : (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return;
    try {
      const raw = store.getItem(TIMEMACHINE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.history)) {
        tmState.history = parsed.history.slice(-MAX_TM_HISTORY);
      }
      if (parsed && parsed.pendingReplay && typeof parsed.pendingReplay === 'object') {
        tmState.pendingReplay = parsed.pendingReplay;
      }
      const latest = tmState.pendingReplay || tmState.history[tmState.history.length - 1];
      if (latest && latest.auditLite && !ST.lastTurnAudit.hasData) {
        ST.lastTurnAudit = Object.assign({}, ST.lastTurnAudit, latest.auditLite, { hasData: true });
        if (Number.isFinite(latest.turnNo) && ST.turnSequenceNo < latest.turnNo) {
          ST.turnSequenceNo = latest.turnNo;
        }
      }
    } catch (e) {}
  }

  function clearTimeMachine() {
    tmState.history = [];
    tmState.pendingReplay = null;
    const store = (typeof safeStorage !== 'undefined') ? safeStorage : (typeof localStorage !== 'undefined' ? localStorage : null);
    if (store) {
      try { store.removeItem(TIMEMACHINE_KEY); } catch (e) {}
    }
  }

  function captureWorldSnapshot() {
    const robotSnap = (typeof ROBOT !== 'undefined' && ROBOT) ? {
      pos: deepClone(ROBOT.pos || { x: 0, z: 0, lv: 0, sx: 2, sz: 2, subY: 0 }),
      rotY: Number.isFinite(ROBOT.rotY) ? ROBOT.rotY : 0,
      posture: ROBOT.posture || 'stand',
      emotion: ROBOT.emotion || 'normal',
      bulbEmotion: ROBOT.bulbEmotion || null,
      sizeLevel: ROBOT.sizeLevel || 'tiny',
      bodyType: ROBOT.bodyType || 'slim1',
      rigType: ROBOT.rigType || 'box',
      traits: deepClone(ROBOT.traits || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }),
      hiddenParams: deepClone(ROBOT.hiddenParams || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }),
      failStreaks: deepClone(ROBOT.failStreaks || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }),
      failDebt: deepClone(ROBOT.failDebt || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }),
      longTermMemory: deepClone(ROBOT.longTermMemory || { goal: '', personality: '', learnings: '', residents: {} }),
      diaryPages: deepClone(Array.isArray(ROBOT.diaryPages) ? ROBOT.diaryPages : [])
    } : null;

    const lifeSnap = (typeof life !== 'undefined' && life) ? {
      health: Number(life.health ?? 100),
      thirst: Number(life.thirst ?? 100),
      hunger: Number(life.hunger ?? 100),
      energy: Number(life.energy ?? 100),
      fulfillment: Number(life.fulfillment ?? 60),
      expConfirmed: Number(life.expConfirmed ?? 0),
      expToday: Number(life.expToday ?? 0),
      isZone: Boolean(life.isZone)
    } : null;

    const actionSnap = (window.ActionEngine && typeof window.ActionEngine.exportState === 'function')
      ? window.ActionEngine.exportState() : null;

    const entitiesSnap = (window.EntitiesModule && typeof window.EntitiesModule.exportState === 'function')
      ? window.EntitiesModule.exportState() : null;

    return {
      gameDay: (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? GAME_DAY : 1,
      timeStep: (typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? TIME_STEP : 0,
      turnSequenceNo: ST.turnSequenceNo || 0,
      lastTurnWasMoving: Boolean(ST.lastTurnWasMoving),
      robot: robotSnap,
      life: lifeSnap,
      actionState: actionSnap,
      entitiesState: entitiesSnap,
      chipMap: (typeof CHIP_MAP !== 'undefined') ? deepClone(CHIP_MAP) : {},
      worldItems: (typeof WORLD_ITEMS !== 'undefined' && Array.isArray(WORLD_ITEMS)) ? deepClone(WORLD_ITEMS) : [],
      diaryLogs: (typeof DIARY_LOGS !== 'undefined' && Array.isArray(DIARY_LOGS)) ? deepClone(DIARY_LOGS.slice(-40)) : []
    };
  }

  function restoreWorldSnapshot(snap) {
    if (!snap || typeof snap !== 'object') return false;

    if (typeof GAME_DAY !== 'undefined' && Number.isFinite(snap.gameDay)) GAME_DAY = snap.gameDay;
    if (typeof TIME_STEP !== 'undefined' && Number.isFinite(snap.timeStep)) TIME_STEP = snap.timeStep;
    ST.turnSequenceNo = Number.isFinite(snap.turnSequenceNo) ? snap.turnSequenceNo : 0;
    ST.lastTurnWasMoving = Boolean(snap.lastTurnWasMoving);

    if (typeof CHIP_MAP !== 'undefined' && snap.chipMap && typeof snap.chipMap === 'object') {
      Object.keys(CHIP_MAP).forEach(k => { delete CHIP_MAP[k]; });
      Object.keys(snap.chipMap).forEach(k => { CHIP_MAP[k] = deepClone(snap.chipMap[k]); });
    }

    if (typeof WORLD_ITEMS !== 'undefined' && Array.isArray(WORLD_ITEMS) && Array.isArray(snap.worldItems)) {
      WORLD_ITEMS.length = 0;
      snap.worldItems.forEach(it => WORLD_ITEMS.push(deepClone(it)));
    }

    if (typeof DIARY_LOGS !== 'undefined' && Array.isArray(DIARY_LOGS) && Array.isArray(snap.diaryLogs)) {
      DIARY_LOGS.length = 0;
      snap.diaryLogs.forEach(line => DIARY_LOGS.push(line));
    }

    if (typeof ROBOT !== 'undefined' && ROBOT && snap.robot) {
      Object.keys(snap.robot).forEach(k => {
        ROBOT[k] = deepClone(snap.robot[k]);
      });
    }

    if (typeof life !== 'undefined' && life && snap.life) {
      life.health = snap.life.health;
      life.thirst = snap.life.thirst;
      life.hunger = snap.life.hunger;
      life.energy = snap.life.energy;
      life.fulfillment = snap.life.fulfillment;
      life.expConfirmed = snap.life.expConfirmed;
      life.expToday = snap.life.expToday;
      life.isZone = Boolean(snap.life.isZone);
    }

    if (window.ActionEngine && typeof window.ActionEngine.importState === 'function' && snap.actionState) {
      window.ActionEngine.importState(snap.actionState);
      if (typeof window.ActionEngine.saveState === 'function') window.ActionEngine.saveState();
    }

    if (window.EntitiesModule && typeof window.EntitiesModule.importState === 'function' && snap.entitiesState) {
      window.EntitiesModule.importState(snap.entitiesState);
    }

    if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
    if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition(true);
    if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
    if (typeof cameraDirty !== 'undefined') cameraDirty = true;
    if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
    if (window.SkyTimeModule && typeof window.SkyTimeModule.refresh === 'function') {
      window.SkyTimeModule.refresh();
    }
    if (typeof saveWorldState === 'function') saveWorldState();
    return true;
  }

  function resetRobotMotionOnStop() {
    if (typeof ROBOT === 'undefined' || !ROBOT) return;
    if (typeof window.playRobotTurnMotion === 'function') {
      window.playRobotTurnMotion({ stepPath: [], finalEmotion: 'normal', holdMs: 5000, keepEmotion: true });
      return;
    }
    ROBOT.emotion = 'normal';
    ROBOT.bulbEmotion = null;
    if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
    if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  }

  function setEnabled(isOn) {
    ST.commEnabled = Boolean(isOn);
    window.AI_COMM_ENABLED = ST.commEnabled;
    if (typeof safeStorage !== 'undefined') safeStorage.setItem('ai_comm_enabled', ST.commEnabled ? '1' : '0');
    const chk = document.getElementById('setting-ai-comm-toggle');
    if (chk) chk.checked = ST.commEnabled;
    const label = document.getElementById('comm-toggle-label');
    if (label) {
      label.innerText = ST.commEnabled
        ? '📡 通信 ON（実通信・自律思考稼働中）'
        : '⏸️ 通信 OFF（輪っか停止・ダミー行動なし）';
    }
    if (!ST.commEnabled) resetRobotMotionOnStop();
    if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
      SYS.ui.setTrueLoopState(
        ST.commEnabled ? 'idle' : 'error',
        ST.commEnabled
          ? '待機中：「⚡ 今すぐ考える」または「▶ 自動」で1ターン進みます'
          : '⏸️ 通信OFFのため輪っかが停止しています'
      );
    }
    if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  }

  function isEnabled() { return ST.commEnabled; }

  function setVisionMode(mode) {
    ST.visionMode = CONST.B_MODE_LOCKED ? 'map' : ((mode === 'image') ? 'image' : 'map');
    if (typeof safeStorage !== 'undefined') safeStorage.setItem(CONST.VISION_MODE_KEY, ST.visionMode);
    const sel = document.getElementById('setting-ai-vision-mode');
    if (sel) sel.value = ST.visionMode;
    if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
  }

  function getVisionMode() { return ST.visionMode; }
  function isMovingVision() { return Boolean(ST.lastTurnWasMoving); }

  function resetPhysicalHistory() {
    ST.shortTermMemory = [];
    ST.currentGoal = '';
    ST.lastTurnWasMoving = false;
    ST.turnSequenceNo = 0;
    ST.lastTurnAudit.hasData = false;
    if (typeof ROBOT !== 'undefined') ROBOT.diaryPages = [];
    clearTimeMachine();
  }

  function getMotionDisplayName(emotionId) {
    try {
      if (typeof getExpressionSpec === 'function') {
        const spec = getExpressionSpec(emotionId);
        if (spec && spec.label) return `${spec.label} (${emotionId})`;
      }
    } catch (e) {}
    return String(emotionId || 'normal');
  }

  function findDirByShortName(name) {
    if (typeof ALL_DIRS === 'undefined' || !ALL_DIRS.length) return { name: '北', dx: 0, dz: -1, rot: Math.PI };
    const clean = (typeof name === 'string') ? name.trim() : '';
    if (clean && clean.toLowerCase() !== 'none' && clean.toLowerCase() !== 'null') {
      const hit = ALL_DIRS.find(d => d.name.replace('(斜め)', '') === clean || d.name === clean);
      if (hit) return hit;
    }
    const rot = (typeof ROBOT !== 'undefined' && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI;
    let best = ALL_DIRS[0], minDiff = 999;
    ALL_DIRS.forEach(d => {
      const diff = Math.abs(Math.atan2(Math.sin(rot - d.rot), Math.cos(rot - d.rot)));
      if (diff < minDiff) { minDiff = diff; best = d; }
    });
    return best;
  }

  function getHiddenFieldForAction(actionId) {
    if (actionId === 'move' || actionId === 'swim' || actionId === 'dive') return 'adventure';
    if (actionId === 'play' || actionId === 'posture') return 'art';
    if (actionId === 'dig' || actionId === 'place' || actionId === 'throw' || actionId === 'push') return 'power';
    if (actionId === 'give' || actionId === 'talk') return 'kindness';
    return 'wisdom';
  }

  function buildPerceptionPayload(targetMode = ST.visionMode, isRunning = false) {
    const effectiveMode = CONST.B_MODE_LOCKED ? 'map' : targetMode;
    const useNarrowRunFov = Boolean(isRunning); // 歩くは基本左右クリア、将来走る機能追加時のみtrue
    const showRes = (typeof window.isResidentsVisible === 'function') ? window.isResidentsVisible() : false;
    const st = (typeof life !== 'undefined' && life)
      ? life.getState()
      : { health: 100, thirst: 100, hunger: 100, energy: 100, fulfillment: 60, totalExp: 0, isZone: false };
    const AE = window.ActionEngine;
    const bs = AE
      ? AE.getBodyStats()
      : { hRank: 1, wRank: 1, moveStep: 5, digQuota: 1, digReach: 1, digReachH: 1, carryCap: 3, maxStackHeight: 2, baseThirstDrain: 2, baseHungerDrain: 2, baseEnergyDrain: 1, starveHealthDrain: 4, eatHungerGain: 60, drinkThirstGain: 65 };
    const digReach = bs.digReach || bs.digReachH || bs.hRank || 1;
    const surr = AE
      ? AE.getSurroundingsSummary(window.ENTITY_HOOKS || {})
      : { inWater: false, inSpring: false, diveDepth: 0, sleepTurnsLeft: 0, exchangeSoilDeposited: 0, soilInBag: 0, absX: 2, absZ: 2, bagCount: 0, carryCap: 3, isBagFull: false, bag: [], surroundingsText: '', nearbySoilText: 'なし', nearbyItemsText: 'なし', nearestShoreText: '' };
    const vis = (AE && typeof AE.getCameraVisionAndNotebookSummary === 'function')
      ? AE.getCameraVisionAndNotebookSummary({ isRunning: useNarrowRunFov })
      : { visibleVitalsText: 'なし', visibleGeneralText: 'なし', notebookMapText: '未記録', aiMemosText: 'なし' };
    const residentsBlock = showRes && (typeof window.getResidentsStatusForPrompt === 'function') ? window.getResidentsStatusForPrompt() : '';

    const stLbl = (v) => (typeof getGaugeStatusInfo === 'function') ? getGaugeStatusInfo(v).label : '';
    const condFacts = [];
    if (surr.inWater) {
      const shorePart = surr.nearestShoreText ? `・${surr.nearestShoreText}` : '';
      condFacts.push(`現在海上（外側の水は海水のためdrink不可${shorePart}・水面から平地岸へswimで上陸可、高い壁は横の低い岸へ泳ぐかdig）`);
    }
    if (surr.inSpring) {
      condFacts.push('現在湧き水(浅瀬)の中（ここではrest不可・陸へ上がると休める）');
    }
    if (surr.isBagFull) {
      condFacts.push(`持ち物満杯(${surr.bagCount}/${surr.carryCap}・pickup不可)`);
    }
    if (st.thirst <= 0) condFacts.push(`水分が限界(0)で毎T体力-${bs.starveHealthDrain}`);
    else if (st.thirst < 40) condFacts.push(`水分あと約${Math.max(1, Math.ceil(st.thirst / Math.max(1, bs.baseThirstDrain)))}Tで限界0`);
    if (st.hunger <= 0) condFacts.push(`空腹が限界(0)で毎T体力-${bs.starveHealthDrain}`);
    else if (st.hunger < 40) condFacts.push(`空腹あと約${Math.max(1, Math.ceil(st.hunger / Math.max(1, bs.baseHungerDrain)))}Tで限界0`);
    if (st.energy <= 0) condFacts.push(`元気が限界(0)で毎T体力-${bs.starveHealthDrain}`);
    else if (st.energy < 20) condFacts.push('元気が危険(重動作ふらつきあり)');
    if (st.health < 20) condFacts.push('体力が危険(0でゲームオーバー)');
    const condLine = condFacts.length ? `\n[物理事実] ${condFacts.join(' / ')}` : '';

    const tr = (typeof ROBOT !== 'undefined' && ROBOT.traits) ? ROBOT.traits : { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
    const hd = (typeof ROBOT !== 'undefined' && ROBOT.hiddenParams) ? ROBOT.hiddenParams : { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
    const ltm = (typeof ROBOT !== 'undefined' && ROBOT.longTermMemory) ? ROBOT.longTermMemory : { goal: '', personality: '', learnings: '', residents: {} };
    const pages = (typeof ROBOT !== 'undefined' && Array.isArray(ROBOT.diaryPages)) ? ROBOT.diaryPages : [];

    const sSpec = (typeof SIZE_SPECS !== 'undefined' && SIZE_SPECS[ROBOT.sizeLevel]) ? SIZE_SPECS[ROBOT.sizeLevel] : { label: '極小' };
    const bSpec = (typeof BODY_SPECS !== 'undefined' && BODY_SPECS[ROBOT.bodyType]) ? BODY_SPECS[ROBOT.bodyType] : { label: 'やせっちょ' };
    const facing = CAM.rotToShortDirName(ROBOT.rotY || 0);
    const tp = (typeof getTimePeriodInfo === 'function') ? getTimePeriodInfo(TIME_STEP) : { short: '朝' };
    const maxTurns = (typeof TURNS_PER_DAY !== 'undefined') ? TURNS_PER_DAY : 25;

    const resImpKeys = Object.keys(ltm.residents || {});
    const ltmLines = [];
    if (ltm.goal) ltmLines.push(`目標:${ltm.goal}`);
    if (ltm.personality) ltmLines.push(`個性:${ltm.personality}`);
    if (ltm.learnings) ltmLines.push(`学び:${ltm.learnings}`);
    if (showRes && resImpKeys.length) ltmLines.push(`住人:${resImpKeys.map(k => `${k}=${ltm.residents[k]}`).join('/')}`);
    const ltmBlock = ltmLines.length ? ltmLines.join('\n') : '白紙';

    const shortMemText = pages.length
      ? pages.map((p, i) => `${i + 1}:${String(p.text || '').slice(0, 68)}`).join('\n')
      : '白紙';

    const sleepNote = surr.sleepTurnsLeft > 0 ? `睡眠中(残${surr.sleepTurnsLeft}T)` : '起床';
    const fpvImageUrl = CAM.captureRobotFirstPersonImage(useNarrowRunFov, true, true);
    const placeStatus = surr.inWater
      ? `海中(深${surr.diveDepth}・海水)`
      : (surr.inSpring ? `湧き水浅瀬(${ROBOT.posture || 'stand'})` : (surr.onBuildingId ? `建物屋根上(${ROBOT.posture || 'stand'})` : `陸(${ROBOT.posture || 'stand'})`));

    const bagHeader = surr.isBagFull
      ? `[所持(${surr.bagCount}/${surr.carryCap}・満杯)]`
      : `[所持(${surr.bagCount}/${surr.carryCap})]`;

    const residentSection = (showRes && residentsBlock)
      ? `\n[自律住人たち(各自6ゲージで独立生活)]\n${residentsBlock}`
      : '';

    const socialActionsLine = showRes
      ? `give:距離2の住人へ渡す(交換所距離1で土預けも可) / talk:距離2の住人と会話 / `
      : '';

    const memoSchemaDesc = '新しい物(リンゴ/宝箱等)や場所の発見時のみ記録(通常の行動・移動・失敗は書かず必ず空文字"")';
    const jsonSchemaLine = showRes
      ? `{"action":"ID","dir":"北/南/東/西/北西/北東/南西/南東","steps":1,"count":1,"target":"front/down/under/up/soil/apple/stand/crawl/jump/sit/look/none","emotion":"normal/joy/anger/sad/fun/fear/shiver/hot/think/surprise/wave/sleep/swing_v/swing_h/pickup/carry/push/run/peek/struggle","thought":"1号機のやさしい心の声(50字以内)","talk_line":"1号機が住人に話す一言(talk時のみ)","diary_memo":"${memoSchemaDesc}","long_memory":{"goal":"","personality":"","learnings":"","resident_note":""},"residents":[{"id":"mint","action":"move/drink/eat/rest/talk/play","dir":"北/南/東/西/北西/北東/南西/南東","steps":1,"say":"ミントの返事(35字以内・無言は空)"},{"id":"luca","action":"move/drink/eat/rest/talk/play","dir":"北/南/東/西/北西/北東/南西/南東","steps":1,"say":"ルカの返事(35字以内・無言は空)"}]}`
      : `{"action":"ID","dir":"北/南/東/西/北西/北東/南西/南東","steps":1,"count":1,"target":"front/down/under/up/soil/apple/stand/crawl/jump/sit/look/none","emotion":"normal/joy/anger/sad/fun/fear/shiver/hot/think/surprise/wave/sleep/swing_v/swing_h/pickup/carry/push/run/peek/struggle","thought":"1号機のやさしい心の声(50字以内)","diary_memo":"${memoSchemaDesc}","long_memory":{"goal":"","personality":"","learnings":""}}`;

    const promptText = `[日時] ${GAME_DAY}日目 ${tp.short}(${TIME_STEP + 1}/${maxTurns}T) ${sleepNote}
[1号機6ゲージ(70良好/40普通/20注意/1危険/0限界)]
体:${st.health}(${stLbl(st.health)}) 水:${st.thirst}(${stLbl(st.thirst)}) 食:${st.hunger}(${stLbl(st.hunger)}) 元:${st.energy}(${stLbl(st.energy)}) 充:${st.fulfillment}(${st.isZone ? 'ゾーン' : stLbl(st.fulfillment)}) 経:${st.totalExp}
(1T消費 水-${bs.baseThirstDrain}/食-${bs.baseHungerDrain}/元-${bs.baseEnergyDrain} 回復 食+${bs.eatHungerGain}/水+${bs.drinkThirstGain})${condLine}
[特徴+裏] ぼうけん:${tr.adventure}+${hd.adventure}/200 げいじゅつ:${tr.art}+${hd.art} ちから:${tr.power}+${hd.power} やさしさ:${tr.kindness}+${hd.kindness} かしこさ:${tr.wisdom}+${hd.wisdom}
[身体] ${sSpec.label}(高${bs.hRank})×${bSpec.label}(幅${bs.wRank}) 歩1~${bs.moveStep} 掘1~${bs.digQuota}(リーチ${digReach}) 積${bs.maxStackHeight} 座標(${surr.absX},${surr.absZ}) 向:${facing} ${placeStatus}
${bagHeader} ${surr.bag.length ? surr.bag.join('・') : 'なし'} (うち土:${surr.soilInBag}個)
[カメラ視界(${useNarrowRunFov ? '走行・正面集中' : '広角クリア'}・壁裏は見えない)]
生命施設:${vis.visibleVitalsText}
見かけた物:${vis.visibleGeneralText}
[手帳の地図(到着時に自動記録)] ${vis.notebookMapText}
[手帳の発見メモ(新しい物や場所の発見時のみ記録)] ${vis.aiMemosText}
[周囲(1分割距離)] 地形:${surr.surroundingsText} / 散らばり土:${surr.nearbySoilText} / 足元の物:${surr.nearbyItemsText}${residentSection}
[長期記憶]
${ltmBlock}
[一時記憶5P]
${shortMemText}
[1号機動作ID]
move(dir,steps 1~${bs.moveStep}):歩登降 / posture(target:stand/crawl/jump/sit/look) / swim(dir):泳ぐ・水面から平地岸へ上陸(高壁は横の低い岸へ泳ぐかdig)・浅瀬入 / dive(target:down/up)
dig(dir,target:front/down/under/up,count 1~${bs.digQuota}):素手掘り(手前からリーチ${digReach}分割・front正面壁/down正面地面/under真下[足場過半数抜けで落下]/up真上[直上土かぶりダメージ]) / place(dir,target:soil/apple/none):積む / pickup:距離1の土・物を拾う
exchange:交換所(距離1)へ持っている土を預ける(累計5個でリンゴ1個獲得・複数回預け可) / ${socialActionsLine}throw(dir):投げる / push(dir):土を押す・蹴り崩す
eat:食べる(所持or距離1) / drink:湧き水(陸上・距離1・同高度のみ・水分89以下) / rest:睡眠8T(陸上のみ・この時long_memory更新) / play:遊ぶ
[JSON出力(自然文は日本語のみ・英語禁止)]
${jsonSchemaLine}`;

    return { promptText, sendImageUrl: null, fpvImageUrl, mode: effectiveMode, isMoving: useNarrowRunFov, actionsCount: showRes ? 16 : 14 };
  }

  function showStopMessage(title, detail) {
    const actEl = document.getElementById('history-action');
    const msgEl = document.getElementById('message-box');
    const stEl = document.getElementById('ai-status');
    if (actEl) actEl.innerText = title;
    if (msgEl) msgEl.innerText = detail;
    if (stEl && typeof getActiveBrainBadgeText === 'function') stEl.innerText = getActiveBrainBadgeText();
    if (typeof showToast === 'function') showToast(title);
  }

  // --- 共通の1ターン物理適用エンジン（通常実通信＆直前判断再テストで1本化） ---
  function applyDecisionToWorld(decInput, resMeta, payload, beforeSnapshot, isReplay = false) {
    const showRes = (typeof window.isResidentsVisible === 'function') ? window.isResidentsVisible() : false;
    const isMovingBefore = Boolean(beforeSnapshot ? beforeSnapshot.lastTurnWasMoving : ST.lastTurnWasMoving);
    const facingBefore = CAM.rotToShortDirName(ROBOT.rotY || 0);

    ST.turnSequenceNo++;
    const maxTurns = (typeof TURNS_PER_DAY !== 'undefined') ? TURNS_PER_DAY : 25;
    if (++TIME_STEP >= maxTurns) {
      TIME_STEP = 0;
      GAME_DAY++;
      if (typeof life !== 'undefined' && life && typeof life.commitTodayExpToConfirmed === 'function') {
        life.commitTodayExpToConfirmed();
      }
      if (typeof window.commitResidentsDailyExp === 'function') {
        window.commitResidentsDailyExp();
      }
      DIARY_LOGS.push(`🌅 ${GAME_DAY}日目の朝を迎えた（前日までの経験ポイントを確定）`);
    }

    const dec = decInput || {};
    const dir = findDirByShortName(dec.dir);
    const dirShort = dir.name.replace('(斜め)', '');
    const actionId = String(dec.action || 'rest').trim().toLowerCase();
    const targetStr = String(dec.target || '').trim().toLowerCase();
    const stepsNum = (Number.isFinite(Number(dec.steps)) && Number(dec.steps) > 0)
      ? Math.floor(Number(dec.steps)) : 0;
    const countNum = (Number.isFinite(Number(dec.count)) && Number(dec.count) > 0)
      ? Math.floor(Number(dec.count)) : 0;
    const talkLine = (typeof dec.talk_line === 'string') ? dec.talk_line.trim() : '';
    const diaryMemo = (typeof dec.diary_memo === 'string') ? dec.diary_memo.trim() : '';

    const hooks = Object.assign({}, window.ENTITY_HOOKS || {});
    if (hooks.onTalkWithResident) {
      const origTalk = hooks.onTalkWithResident;
      hooks.onTalkWithResident = (pAbsX, pAbsZ, pWidth) => origTalk(pAbsX, pAbsZ, pWidth, talkLine);
    }

    const AE = window.ActionEngine;
    const actionRes = AE
      ? AE.executeAction({ action: actionId, dir, target: targetStr, steps: stepsNum, count: countNum, lifeObj: life }, hooks)
      : { ok: true, actionLabel: `🔄 ${actionId}`, physicalResult: `${actionId}を実行した` };

    if (AE) {
      AE.updateSixGaugesAndExp(life, actionRes);
      const hiddenField = getHiddenFieldForAction(actionId);
      AE.updateHiddenParamWithStreak(ROBOT, hiddenField, Boolean(actionRes.ok));
    }

    // 発見専用フィルタを通過したメモのみ日記帳へ保存（行動・失敗ログや重複は自動除外）
    let savedMemoText = '';
    if (diaryMemo && AE && typeof AE.addAiNotebookMemo === 'function') {
      if (AE.addAiNotebookMemo(diaryMemo, ST.turnSequenceNo)) {
        savedMemoText = diaryMemo.slice(0, 60);
        DIARY_LOGS.push(`📝 ${GAME_DAY}日目[発見メモ]：${savedMemoText}`);
      }
    }

    // 新規到着した生命施設があれば日記帳にも記録
    if (Array.isArray(actionRes.newlyDiscovered) && actionRes.newlyDiscovered.length > 0) {
      const names = actionRes.newlyDiscovered.map(f => `${f.icon || '📍'}${f.name}`).join('・');
      DIARY_LOGS.push(`📍 ${GAME_DAY}日目[地図記録]：${names}へ到着し手帳に記録した`);
    }

    let residentReplies = [];
    if (showRes && typeof window.applyResidentAiDecisions === 'function') {
      residentReplies = window.applyResidentAiDecisions(dec.residents || []);
    }

    if (actionRes.isRestTurn && dec.long_memory && typeof dec.long_memory === 'object') {
      ROBOT.longTermMemory = ROBOT.longTermMemory || { goal: '', personality: '', learnings: '', residents: {} };
      if (typeof dec.long_memory.goal === 'string' && dec.long_memory.goal.trim()) {
        ROBOT.longTermMemory.goal = dec.long_memory.goal.trim().slice(0, 80);
      }
      if (typeof dec.long_memory.personality === 'string' && dec.long_memory.personality.trim()) {
        ROBOT.longTermMemory.personality = dec.long_memory.personality.trim().slice(0, 140);
      }
      if (typeof dec.long_memory.learnings === 'string' && dec.long_memory.learnings.trim()) {
        ROBOT.longTermMemory.learnings = dec.long_memory.learnings.trim().slice(0, 240);
      }
      if (showRes && typeof dec.long_memory.resident_note === 'string' && dec.long_memory.resident_note.trim()) {
        let rName = '島の住人';
        if (AE && typeof findNearestResidentByEdge === 'function') {
          const { absX, absZ } = AE.getRobotAbsPos();
          const hit = findNearestResidentByEdge(absX, absZ, AE.getBodyStats().wRank, 10);
          if (hit && hit.resident) rName = hit.resident.name;
        }
        ROBOT.longTermMemory.residents = ROBOT.longTermMemory.residents || {};
        ROBOT.longTermMemory.residents[rName] = dec.long_memory.resident_note.trim().slice(0, 80);
      }
    }

    const reqEmo = typeof dec.emotion === 'string' ? dec.emotion.trim() : '';
    let finalEmo = (typeof POSE_TABLE !== 'undefined' && POSE_TABLE[reqEmo]) ? reqEmo : 'normal';
    const isSleepingNow = Boolean(actionRes.isSleepingTurn || actionId === 'rest');
    if (isSleepingNow) {
      finalEmo = 'sleep';
    } else if (actionId === 'move' && finalEmo === 'run') {
      finalEmo = 'normal';
    }
    const keepEmotion = isSleepingNow || finalEmo === 'sleep' || Boolean(actionRes.gameOver);
    const stepPath = Array.isArray(actionRes.stepPath) ? actionRes.stepPath : [];

    let thoughtText = (typeof dec.thought === 'string' && dec.thought.trim())
      ? dec.thought.trim()
      : 'まわりを見ながら、自分のペースで動いてみたよ！';
    if (showRes && talkLine && actionId === 'talk' && actionRes.ok) {
      if (thoughtText === talkLine || thoughtText.includes(talkLine)) {
        thoughtText = `「${talkLine}」`;
      } else {
        thoughtText = `「${talkLine}」 ${thoughtText}`;
      }
    }
    if (residentReplies.length > 0) {
      const repLines = residentReplies.map(r => `${r.icon}${r.name}「${r.say}」`).join(' / ');
      thoughtText = `${thoughtText}\n${repLines}`;
    }

    const nowTimeStr = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
    if (!Array.isArray(ROBOT.diaryPages)) ROBOT.diaryPages = [];
    const rawResult = String(actionRes.physicalResult || '');
    const lastPage = ROBOT.diaryPages[ROBOT.diaryPages.length - 1];
    const lastBase = lastPage ? String(lastPage.baseText || lastPage.text || '') : '';

    if (!actionRes.ok && lastPage && lastBase === rawResult) {
      const nextCount = (Number(lastPage.repeatCount) || 1) + 1;
      lastPage.turn = ST.turnSequenceNo;
      lastPage.time = nowTimeStr;
      lastPage.baseText = rawResult;
      lastPage.repeatCount = nextCount;
      lastPage.text = `${rawResult}（×${nextCount}回連続失敗）`;
    } else {
      ROBOT.diaryPages.push({
        turn: ST.turnSequenceNo,
        time: nowTimeStr,
        baseText: rawResult,
        repeatCount: 1,
        text: rawResult
      });
    }
    while (ROBOT.diaryPages.length > CONST.MAX_SHORT_MEMORY) ROBOT.diaryPages.shift();

    // 歩くは視界クリア（将来「走る」動作で actionRes.isRunning=true を返した時のみ暗部視界へ移行）
    ST.lastTurnWasMoving = Boolean(actionRes.isRunning);
    DIARY_LOGS.push(`${isReplay ? '🔁' : '📖'} ${GAME_DAY}日目：${actionRes.physicalResult}`);

    const actEl = document.getElementById('history-action');
    const msgEl = document.getElementById('message-box');
    const replayPrefix = isReplay ? '🔁[再テスト] ' : '';
    if (actEl) actEl.innerText = `${replayPrefix}${actionRes.actionLabel || `🔄 ${actionId}`}`;
    if (msgEl) msgEl.innerText = thoughtText;

    if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
      const zoneNote = (life && life.isZone) ? '🔥ゾーン突入中！' : '';
      SYS.ui.setTrueLoopState(
        'step3',
        isReplay
          ? `🔁 再テスト完了(${resMeta.modelId || '-'})！${zoneNote}一時記憶(${ROBOT.diaryPages.length}/5P)`
          : `③ 輪っか成功(${resMeta.modelId || '-'})！${zoneNote}一時記憶(${ROBOT.diaryPages.length}/5P)`
      );
    }

    if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
    if (typeof window.playRobotTurnMotion === 'function') {
      window.playRobotTurnMotion({
        stepPath,
        finalEmotion: finalEmo,
        holdMs: 5000,
        keepEmotion
      });
    } else {
      ROBOT.emotion = finalEmo;
      ROBOT.bulbEmotion = null;
    }
    if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
    if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
    if (typeof cameraDirty !== 'undefined') cameraDirty = true;
    if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
    if (window.SkyTimeModule && typeof window.SkyTimeModule.refresh === 'function') {
      window.SkyTimeModule.refresh();
    }
    if (typeof saveWorldState === 'function') saveWorldState();

    const afterImageUrl = CAM.captureRobotFirstPersonImage(ST.lastTurnWasMoving, true, true);
    const facingAfter = CAM.rotToShortDirName(ROBOT.rotY || 0);
    const auditNowTime = new Date().toLocaleTimeString('ja-JP');

    ST.lastTurnAudit = {
      hasData: true, turnNo: ST.turnSequenceNo, time: auditNowTime,
      day: typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, mode: payload.mode || 'map',
      isMovingBefore, isMovingAfter: ST.lastTurnWasMoving,
      modelId: isReplay ? `${resMeta.modelId || '-'} (再テスト)` : (resMeta.modelId || '-'),
      facingBefore, facingAfter, beforeImageUrl: payload.fpvImageUrl || null, afterImageUrl,
      promptText: payload.promptText || '', rawResponse: resMeta.raw || JSON.stringify(dec), parsedJson: dec,
      actionId, dirName: dirShort,
      subVal: '-', targetVal: targetStr || '-', shapeVal: '-', faceVal: '-',
      itemName: '-',
      countVal: (actionId === 'dig' && countNum > 0) ? String(countNum) : (stepsNum > 0 ? String(stepsNum) : '-'),
      goalText: ROBOT.longTermMemory?.goal || `一時記憶 ${ROBOT.diaryPages.length}/5P`,
      diaryMemo: savedMemoText,
      emotionId: finalEmo, motionLabel: getMotionDisplayName(finalEmo),
      thoughtText,
      actionLabel: `${replayPrefix}${actionRes.actionLabel || ''}`,
      physicalResult: actionRes.physicalResult, error: ''
    };

    if (!isReplay && beforeSnapshot) {
      const auditLite = Object.assign({}, ST.lastTurnAudit, { beforeImageUrl: null, afterImageUrl: null });
      tmState.history.push({
        turnNo: ST.turnSequenceNo,
        day: beforeSnapshot.gameDay,
        timeStep: beforeSnapshot.timeStep,
        savedAt: auditNowTime,
        beforeSnapshot,
        decision: deepClone(dec),
        resMeta: { modelId: resMeta.modelId || '-', raw: resMeta.raw || JSON.stringify(dec) },
        promptText: payload.promptText || '',
        auditLite
      });
      while (tmState.history.length > MAX_TM_HISTORY) tmState.history.shift();
      tmState.pendingReplay = null;
      saveTimeMachineStore();
    }

    if (actionRes.gameOver) {
      const reasonLabel = actionRes.gameOverReason === 'waterfall_adventure_200'
        ? '🌊 冒険MAX（合計200）で外洋の大滝から落下しゲームオーバーになりました！'
        : '💀 体力が0になりゲームオーバーになりました！';
      if (typeof window.playRobotTurnMotion === 'function') {
        window.playRobotTurnMotion({ stepPath: [], finalEmotion: 'sad', holdMs: 5000, keepEmotion: true });
      } else {
        ROBOT.emotion = 'sad';
      }
      if (msgEl) msgEl.innerText = `${reasonLabel}（当日経験と裏ゲージが0にリセットされ、マイホームへ戻ります）`;
      DIARY_LOGS.push(`💀 ${GAME_DAY}日目：${reasonLabel}`);
      if (typeof showToast === 'function') showToast(reasonLabel);

      setTimeout(() => {
        if (AE && typeof AE.handleGameOverReset === 'function') AE.handleGameOverReset(ROBOT, life);
        resetRobotMotionOnStop();
        if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
        if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition(true);
        if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
        if (typeof saveWorldState === 'function') saveWorldState();
      }, 2000);
    }

    return { ok: true, turnNo: ST.turnSequenceNo, actionRes };
  }

  // --- ① 自動タイムマシン：1ターン前へ巻き戻す ---
  function getTimeMachineStatus() {
    const latest = tmState.history[tmState.history.length - 1] || null;
    const rep = tmState.pendingReplay || latest;
    const formatEntry = (e) => {
      if (!e) return '';
      const act = (e.decision && e.decision.action) ? e.decision.action : '-';
      const dir = (e.decision && e.decision.dir) ? e.decision.dir : '';
      return `第${e.turnNo}T(${act}${dir ? '/' + dir : ''})`;
    };
    return {
      historyCount: tmState.history.length,
      maxHistory: MAX_TM_HISTORY,
      hasReplay: Boolean(rep && rep.beforeSnapshot && rep.decision),
      latestLabel: formatEntry(latest),
      replayLabel: formatEntry(rep)
    };
  }

  function rewindOneTurn() {
    if (!tmState.history.length) {
      return { ok: false, message: '戻せる控えターンがまだありません（1ターン進めると自動保存されます）' };
    }
    const entry = tmState.history.pop();
    const ok = restoreWorldSnapshot(entry.beforeSnapshot);
    if (!ok) {
      return { ok: false, message: 'スナップショットの復元に失敗しました' };
    }

    tmState.pendingReplay = entry;
    saveTimeMachineStore();

    if (entry.auditLite) {
      ST.lastTurnAudit = Object.assign({}, ST.lastTurnAudit, entry.auditLite, { hasData: true });
    }

    const actEl = document.getElementById('history-action');
    const msgEl = document.getElementById('message-box');
    const actName = (entry.decision && entry.decision.action) ? entry.decision.action : '-';
    if (actEl) actEl.innerText = `⏪ 第${entry.turnNo}ターン開始前へ戻しました（残${tmState.history.length}件）`;
    if (msgEl) msgEl.innerText = `直前の判断（${actName}）を実行する前の状態へ巻き戻しました。👁️モニターから「🔁 再テスト」または「⚡ 今すぐ考える」を実行できます。`;
    if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
      SYS.ui.setTrueLoopState('idle', `⏪ 第${entry.turnNo}T開始前へ巻き戻し完了（再テスト待機中）`);
    }
    return { ok: true, turnNo: entry.turnNo, message: `⏪ 第${entry.turnNo}ターン開始前へ戻しました（残${tmState.history.length}件）` };
  }

  // --- ② 答え合わせ再テスト：直前の実AI判断JSONをそのまま物理再実行（API消費なし） ---
  function replayLastDecision() {
    let entry = tmState.pendingReplay;
    if (!entry) {
      if (!tmState.history.length) {
        return { ok: false, message: '再テストできる直前の実AI判断がまだありません' };
      }
      entry = tmState.history.pop();
      tmState.pendingReplay = entry;
      saveTimeMachineStore();
    }
    if (!entry || !entry.beforeSnapshot || !entry.decision) {
      return { ok: false, message: '再テスト用データが不足しています' };
    }

    restoreWorldSnapshot(entry.beforeSnapshot);
    const livePayload = buildPerceptionPayload(ST.visionMode, Boolean(entry.beforeSnapshot.lastTurnWasMoving));
    const replayPayload = Object.assign({}, livePayload, {
      promptText: entry.promptText || livePayload.promptText
    });

    const out = applyDecisionToWorld(
      deepClone(entry.decision),
      entry.resMeta || { modelId: '-', raw: JSON.stringify(entry.decision) },
      replayPayload,
      entry.beforeSnapshot,
      true
    );

    return {
      ok: Boolean(out && out.ok),
      turnNo: entry.turnNo,
      message: `🔁 第${entry.turnNo}ターンのAI判断（${entry.decision.action || '-'}）を再テストしました`
    };
  }

  async function runTurn() {
    if (!ST.commEnabled) {
      resetRobotMotionOnStop();
      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('error', '❌ 通信OFFのため輪っかが停止中（ダミー行動なし）');
      }
      showStopMessage('⏸️ 通信OFF（輪っか停止中）', '通信OFFのため停止しています。⚙️設定で通信ONにしてください。');
      return;
    }

    const btn = document.getElementById('btn-action');
    const stEl = document.getElementById('ai-status');
    if (btn) btn.disabled = true;
    if (stEl) stEl.innerText = '🟪 Ai通信中...';

    try {
      const showRes = (typeof window.isResidentsVisible === 'function') ? window.isResidentsVisible() : false;
      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('step1', showRes ? '① カメラ視界・手帳・全員の6ゲージを整理中…' : '① カメラ視界・手帳・1号機の6ゲージを整理中…');
      }

      const beforeSnapshot = captureWorldSnapshot();
      const isMovingBefore = Boolean(ST.lastTurnWasMoving);
      const facingBefore = CAM.rotToShortDirName(ROBOT.rotY || 0);
      const payload = buildPerceptionPayload(ST.visionMode, isMovingBefore);

      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('step2', showRes ? '② Groq APIへ実通信中（1号機＋住人判断）…' : '② Groq APIへ実通信中（1号機単独思考）…');
      }

      const res = await API.requestDecision(payload);
      if (!res.ok) {
        resetRobotMotionOnStop();
        ST.lastTurnAudit = {
          hasData: true, turnNo: ST.turnSequenceNo + 1, time: new Date().toLocaleTimeString('ja-JP'),
          day: typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, mode: payload.mode,
          isMovingBefore, isMovingAfter: isMovingBefore, modelId: res.lastModelId || '-',
          facingBefore, facingAfter: facingBefore,
          beforeImageUrl: payload.fpvImageUrl, afterImageUrl: payload.fpvImageUrl,
          promptText: payload.promptText, rawResponse: res.lastRaw || '-', parsedJson: null,
          actionId: '-', dirName: '-', subVal: '-', targetVal: '-', shapeVal: '-', faceVal: '-',
          itemName: '-', countVal: '-', goalText: '', diaryMemo: '',
          emotionId: 'normal', motionLabel: getMotionDisplayName('normal'),
          thoughtText: '', actionLabel: '❌ 通信エラーで輪っか停止（回復なし）',
          physicalResult: '通信失敗のため行動・回復ともに停止', error: res.reason
        };
        if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
          SYS.ui.setTrueLoopState('error', `❌ 通信エラーで停止：${res.reason}`);
        }
        const isJsonErr = String(res.reason || '').includes('HTTP 200');
        showStopMessage(
          isJsonErr ? '⚠️ 返答JSON解析失敗（停止）' : '❌ Ai通信エラー（輪っか停止）',
          isJsonErr
            ? `Groqとの通信(200)は成功しましたが、返答JSONを読み取れなかったため停止しました。\n理由：${res.reason}`
            : `Groq APIと通信できなかったため停止しました。\n理由：${res.reason}`
        );
        return;
      }

      applyDecisionToWorld(res.data || {}, { modelId: res.modelId || '-', raw: res.raw || '-' }, payload, beforeSnapshot, false);
    } finally {
      setTimeout(() => {
        if (stEl && typeof getActiveBrainBadgeText === 'function') stEl.innerText = getActiveBrainBadgeText();
        if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
        if (btn) btn.disabled = false;
      }, 220);
    }
  }

  loadTimeMachineStore();

  window.executeTurn = runTurn;
  if (typeof executeTurn !== 'undefined') executeTurn = runTurn;
  const actionBtn = document.getElementById('btn-action');
  if (actionBtn) actionBtn.onclick = () => window.executeTurn();

  window.toggleAiCommSwitch = setEnabled;

  const coreApi = Object.freeze({
    version: '7.6-buoyancy-discovery-memo',
    portalTravelDisabled: CONST.PORTAL_TRAVEL_DISABLED,
    isEnabled, setEnabled, getVisionMode, setVisionMode, isMovingVision,
    resetPhysicalHistory,
    getTimeMachineStatus,
    rewindOneTurn,
    replayLastDecision,
    clearTimeMachine,
    getGoal: () => (ROBOT.longTermMemory && ROBOT.longTermMemory.goal) || '',
    setGoal: (g) => { if (ROBOT.longTermMemory) ROBOT.longTermMemory.goal = String(g || '').slice(0, 80); },
    openVisionMonitor: (tab) => SYS.ui && SYS.ui.openVisionMonitor(tab),
    enablePinchZoomOnAllModals: () => SYS.ui && SYS.ui.enablePinchZoomOnAllModals(),
    resetAllModalZooms: () => SYS.ui && SYS.ui.resetAllModalZooms(),
    buildTurnCopyText: () => (SYS.ui && SYS.ui.buildTurnCopyText) ? SYS.ui.buildTurnCopyText() : '',
    getLastTurnAudit: () => ST.lastTurnAudit,
    getLastInspection: () => ST.lastTurnAudit
  });
  Object.defineProperty(window, 'AICommCore', { value: coreApi, writable: false, configurable: false });

  SYS.core = {
    buildPerceptionPayload, setEnabled, setVisionMode, resetPhysicalHistory, runTurn,
    getTimeMachineStatus, rewindOneTurn, replayLastDecision, clearTimeMachine
  };
  if (window.DebugGuard) window.DebugGuard.markLoaded('ai_core.js');
})();
