// ============================================================================
// 【新土台 7/7：ai_core.js】
// ・丘上チュートリアル看板（readで確認→消滅）後に①〜③（SIGN_INFO）のみ送信
// ・AI視点：前方180度パノラマ（L60/C60/R60・障害物裏不可視）＋3面合成画像連携
// ・移動範囲（5〜25分割・入水一度停止）／スタック持ち物（1枠最大125個・10枠）対応
// ・交換所＆保管庫：入口正面（東側面）限定アクセス／保管庫は全アイテム種別・個数指定対応
// ・ゾーン機能ON/OFFトグル（デフォルトOFF）連動・短期ログ3ターン（RECENT_3T）維持
// ・自動タイムマシン（v5・直前5ターン巻き戻し）＋API消費ゼロ再テスト・実通信必須を維持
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

  const MAX_RECENT_TURNS = 3;

  // --- 自動タイムマシン（直前5ターン保存＆実AI判断再テスト） ---
  const TIMEMACHINE_KEY = 'ais_island_timemachine_v5';
  const MAX_TM_HISTORY = 5;
  const tmState = {
    history: [],
    pendingReplay: null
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
      pos: deepClone(ROBOT.pos || { x: 2, y: 0, z: 2 }),
      rotY: Number.isFinite(ROBOT.rotY) ? ROBOT.rotY : Math.PI,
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
      diaryPages: deepClone(Array.isArray(ROBOT.diaryPages) ? ROBOT.diaryPages.slice(-MAX_RECENT_TURNS) : [])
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

    const voxelSnap = (window.VoxelWorld && typeof window.VoxelWorld.exportState === 'function')
      ? window.VoxelWorld.exportState() : null;

    const actionSnap = (window.ActionEngine && typeof window.ActionEngine.exportState === 'function')
      ? window.ActionEngine.exportState() : null;

    return {
      gameDay: (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? GAME_DAY : 1,
      timeStep: (typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? TIME_STEP : 0,
      turnSequenceNo: ST.turnSequenceNo || 0,
      lastTurnWasMoving: Boolean(ST.lastTurnWasMoving),
      robot: robotSnap,
      life: lifeSnap,
      voxelWorld: voxelSnap,
      actionState: actionSnap,
      diaryLogs: (typeof DIARY_LOGS !== 'undefined' && Array.isArray(DIARY_LOGS)) ? deepClone(DIARY_LOGS.slice(-40)) : []
    };
  }

  function restoreWorldSnapshot(snap) {
    if (!snap || typeof snap !== 'object') return false;

    if (typeof GAME_DAY !== 'undefined' && Number.isFinite(snap.gameDay)) GAME_DAY = snap.gameDay;
    if (typeof TIME_STEP !== 'undefined' && Number.isFinite(snap.timeStep)) TIME_STEP = snap.timeStep;
    ST.turnSequenceNo = Number.isFinite(snap.turnSequenceNo) ? snap.turnSequenceNo : 0;
    ST.lastTurnWasMoving = Boolean(snap.lastTurnWasMoving);

    if (window.VoxelWorld && typeof window.VoxelWorld.importState === 'function' && snap.voxelWorld) {
      window.VoxelWorld.importState(snap.voxelWorld);
    }

    if (typeof DIARY_LOGS !== 'undefined' && Array.isArray(DIARY_LOGS) && Array.isArray(snap.diaryLogs)) {
      DIARY_LOGS.length = 0;
      snap.diaryLogs.forEach(line => DIARY_LOGS.push(line));
    }

    if (typeof ROBOT !== 'undefined' && ROBOT && snap.robot) {
      Object.keys(snap.robot).forEach(k => {
        if (k === 'longTermMemory') return;
        ROBOT[k] = deepClone(snap.robot[k]);
      });
      delete ROBOT.longTermMemory;
      if (Array.isArray(ROBOT.diaryPages)) ROBOT.diaryPages = ROBOT.diaryPages.slice(-MAX_RECENT_TURNS);
    }

    if (typeof life !== 'undefined' && life && snap.life) {
      life.health = snap.life.health;
      life.thirst = snap.life.thirst;
      life.hunger = snap.life.hunger;
      life.energy = snap.life.energy;
      life.fulfillment = snap.life.fulfillment;
      life.expConfirmed = snap.life.expConfirmed;
      life.expToday = snap.life.expToday;
      if (typeof life.clamp === 'function') life.clamp();
    }

    if (window.ActionEngine && typeof window.ActionEngine.importState === 'function' && snap.actionState) {
      window.ActionEngine.importState(snap.actionState);
      if (typeof window.ActionEngine.saveState === 'function') window.ActionEngine.saveState();
    }

    if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
    if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition(true);
    if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
    if (typeof cameraDirty !== 'undefined') cameraDirty = true;
    if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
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

  // 英語方角（N/S/E/W/NW/NE/SW/SE・NORTH等）＋日本語方角の両方を吸収
  const EN_WORD_TO_CODE = {
    N: 'N', NORTH: 'N',
    S: 'S', SOUTH: 'S',
    E: 'E', EAST: 'E',
    W: 'W', WEST: 'W',
    NW: 'NW', NORTHWEST: 'NW', 'NORTH-WEST': 'NW',
    NE: 'NE', NORTHEAST: 'NE', 'NORTH-EAST': 'NE',
    SW: 'SW', SOUTHWEST: 'SW', 'SOUTH-WEST': 'SW',
    SE: 'SE', SOUTHEAST: 'SE', 'SOUTH-EAST': 'SE'
  };

  function findDirByAnyName(name) {
    if (typeof ALL_DIRS === 'undefined' || !ALL_DIRS.length) {
      return { name: '北', en: 'N', dx: 0, dz: -1, rot: Math.PI };
    }
    const clean = (typeof name === 'string') ? name.trim() : '';
    if (clean && !/^(none|null|-|front)$/i.test(clean)) {
      const upper = clean.toUpperCase();
      const code = EN_WORD_TO_CODE[upper];
      if (code) {
        const hitEn = ALL_DIRS.find(d => d.en === code);
        if (hitEn) return hitEn;
      }
      const cleanJa = clean.replace('(斜め)', '');
      const hitJa = ALL_DIRS.find(d => d.name.replace('(斜め)', '') === cleanJa || d.name === clean);
      if (hitJa) return hitJa;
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
    if (actionId === 'exchange' || actionId === 'give') return 'kindness';
    return 'wisdom';
  }

  // --- 完全英語・記号・数字での送信データ生成（180°パノラマ視界・新チュートリアル①〜③・スタック対応） ---
  function buildPerceptionPayload(targetMode = ST.visionMode, isRunning = false) {
    const effectiveMode = CONST.B_MODE_LOCKED ? 'map' : targetMode;
    const lf = (typeof life !== 'undefined' && life) ? life : null;
    const st = lf
      ? lf.getState()
      : { health: 100, thirst: 100, hunger: 100, energy: 100, fulfillment: 60, totalExp: 0, isZone: false };
    const AE = window.ActionEngine;
    const bs = AE
      ? AE.getBodyStats()
      : { hRank: 1, wRank: 1, moveStep: 25, digQuota: 1, digReach: 1, bagSlots: 10, maxStack: 125, carryCap: 10, maxStackHeight: 2, climbMax: 1, safeDropH: 1, baseThirstDrain: 2, baseHungerDrain: 2, baseEnergyDrain: 1, starveHealthDrain: 4, sleepEnergyGain: 11, sleepHealthGain: 3 };
    const surr = AE
      ? AE.getSurroundingsSummary(lf)
      : {
          inWater: false, onBuilding: false, diveDepth: 0, sleepTurnsLeft: 0,
          signRead: false, signExists: true,
          exchangeSoilDeposited: 0, storageTotal: 0, storageSummaryEn: 'EMPTY',
          atExchangeFront: false, atStorageFront: false,
          x: 2, y: 0, z: 2, bagCount: 2, carryCap: 10, maxStack: 125, isBagFull: false,
          bagSummaryEn: 'onigiri*5,water_bottle*5', surroundingsEn: 'N:FLAT E:FLAT S:FLAT W:FLAT',
          nearbySoilEn: 'NONE', nearbyItemsEn: 'NONE', nearestShoreEn: '',
          canDo: {
            read: false, readReasonEn: 'NOT_AT_SIGN',
            drink: false, drinkReasonEn: 'HYDRATION_100_FULL',
            eat: true,
            exchange: false, exchangeReasonEn: 'NOT_AT_EXCHANGE_FRONT',
            store: false, storeReasonEn: 'NOT_AT_STORAGE_FRONT',
            take: false, takeReasonEn: 'NOT_AT_STORAGE_FRONT',
            pickup: false, place: true,
            rest: false, restReasonEn: 'ALREADY_FULL(HP>=90&Stamina>=90)'
          }
        };
    const vis = (AE && typeof AE.getCameraVisionAndNotebookSummary === 'function')
      ? AE.getCameraVisionAndNotebookSummary({ lifeObj: lf })
      : { visibleVitalsEn: 'NONE', visibleGeneralEn: 'NONE', notebookMapEn: 'NONE' };

    const cd = surr.canDo || {};
    const stEn = (v) => (typeof getGaugeStatusInfo === 'function') ? getGaugeStatusInfo(v).en : 'OK';

    const alerts = [];
    if (surr.inWater) {
      alerts.push(`IN_SEA(SALTWATER_UNDRINKABLE,${surr.nearestShoreEn || 'SWIM_TO_SHORE'})`);
    }
    if (surr.isBagFull) alerts.push(`BAG_SLOTS_FULL(${surr.bagCount}/${surr.carryCap},new_type=UNAVAILABLE)`);
    if (!cd.drink) alerts.push(`drink=UNAVAILABLE(${cd.drinkReasonEn || 'NO_WATER'})`);
    if (!cd.eat) alerts.push('eat=UNAVAILABLE(NO_ONIGIRI)');
    if (!cd.rest) alerts.push(`rest=UNAVAILABLE(${cd.restReasonEn || 'ALREADY_FULL'})`);
    if (st.thirst <= 0) alerts.push(`Hydration=0(HP-${bs.starveHealthDrain}/T)`);
    else if (st.thirst < 40) alerts.push(`Hydration_LOW(~${Math.max(1, Math.ceil(st.thirst / Math.max(1, bs.baseThirstDrain)))}T_LEFT)`);
    if (st.hunger <= 0) alerts.push(`Satiety=0(HP-${bs.starveHealthDrain}/T)`);
    else if (st.hunger < 40) alerts.push(`Satiety_LOW(~${Math.max(1, Math.ceil(st.hunger / Math.max(1, bs.baseHungerDrain)))}T_LEFT)`);
    if (st.energy <= 0) alerts.push(`Stamina=0(HP-${bs.starveHealthDrain}/T)`);
    else if (st.energy < 20) alerts.push('Stamina_DANGER(HEAVY_ACTION_FUMBLE)');
    if (st.health < 20) alerts.push('HP_DANGER(0=GAME_OVER)');

    const tr = (typeof ROBOT !== 'undefined' && ROBOT.traits) ? ROBOT.traits : { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
    const hd = (typeof ROBOT !== 'undefined' && ROBOT.hiddenParams) ? ROBOT.hiddenParams : { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
    const pages = (typeof ROBOT !== 'undefined' && Array.isArray(ROBOT.diaryPages))
      ? ROBOT.diaryPages.slice(-MAX_RECENT_TURNS) : [];

    const facingEn = (typeof getDirEnFromRot === 'function')
      ? getDirEnFromRot(ROBOT.rotY || 0)
      : (AE && typeof AE.dirJaToEn === 'function' ? AE.dirJaToEn(CAM.rotToShortDirName(ROBOT.rotY || 0)) : 'N');
    const tp = (typeof getTimePeriodInfo === 'function') ? getTimePeriodInfo(TIME_STEP) : { en: 'MORNING' };
    const maxTurns = (typeof TURNS_PER_DAY !== 'undefined') ? TURNS_PER_DAY : 25;

    const recentText = pages.length
      ? pages.map((p, i) => `${i + 1}:${String(p.textEn || p.text || '').slice(0, 76)}`).join('\n')
      : 'EMPTY';

    const sleepState = surr.sleepTurnsLeft > 0 ? `SLEEPING(rem:${surr.sleepTurnsLeft}T)` : 'AWAKE';
    const fpvImageUrl = CAM.captureRobotFirstPersonImage(false, true);
    const placeEn = surr.inWater
      ? `SEA(depth:${surr.diveDepth})`
      : (surr.onBuilding ? `ROOF(${ROBOT.posture || 'stand'})` : `LAND(${ROBOT.posture || 'stand'})`);

    // 丘上チュートリアル看板（確認前は未読状態のみ・確認後に①〜③のみを伝達）
    let signInfoLine = '';
    if (surr.signRead) {
      signInfoLine = '[SIGN_INFO] 1:ONIGIRI_AND_WATER_EXCHANGEABLE_FOR_SOIL_AT_EXCHANGE | 2:BAG_ITEMS_CAN_BE_STORED_IN_STORAGE | 3:CHECK_BAG_AND_STORAGE_EVERY_MORNING';
    } else if (cd.read) {
      signInfoLine = '[SIGN_INFO] UNREAD_SIGN_IN_FRONT(use action "read" to check; vanishes after reading)';
    } else if (surr.signExists) {
      signInfoLine = '[SIGN_INFO] UNREAD_SIGN_EXISTS';
    } else {
      signInfoLine = '[SIGN_INFO] NONE';
    }

    // 交換所レートは入口正面（東側面）到達時のみ表示
    const exRateNote = surr.atExchangeFront ? ' (soil*5->water|onigiri, gem*1->spring)' : '';
    const stContentNote = surr.atStorageFront ? ` (stored:${surr.storageSummaryEn || 'EMPTY'})` : '';

    const exAvailTag = cd.exchange ? `OK${exRateNote}` : `UNAVAILABLE(${cd.exchangeReasonEn || 'NOT_AT_EXCHANGE_FRONT'})${exRateNote}`;
    const stAvailTag = cd.store ? `OK${stContentNote}` : `UNAVAILABLE(${cd.storeReasonEn || 'NOT_AT_STORAGE_FRONT'})${stContentNote}`;
    const tkAvailTag = cd.take ? `OK${stContentNote}` : `UNAVAILABLE(${cd.takeReasonEn || 'NOT_AT_STORAGE_FRONT'})${stContentNote}`;
    const pkAvailTag = cd.pickup ? 'OK' : 'UNAVAILABLE(NONE_AT_d<=1_OR_FULL)';
    const plAvailTag = cd.place ? 'OK' : 'UNAVAILABLE(NO_PLACEABLE_ITEM)';
    const drAvailTag = cd.drink ? cd.drinkReasonEn : `UNAVAILABLE(${cd.drinkReasonEn || 'NO_WATER'})`;
    const eaAvailTag = cd.eat ? 'OK(onigiri:+50)' : 'UNAVAILABLE(NO_ONIGIRI)';
    const rsAvailTag = cd.rest ? (cd.restReasonEn || 'OK') : `UNAVAILABLE(${cd.restReasonEn || 'ALREADY_FULL'})`;
    const rdLine = surr.signExists
      ? `read:[${cd.read ? 'OK(SIGN_IN_FRONT)' : `UNAVAILABLE(${cd.readReasonEn || 'NOT_AT_SIGN'})`}]\n`
      : '';

    const moodStageEn = st.isZone ? 'ZONE' : stEn(st.fulfillment);
    const jsonSchemaLine = `{"action":"ID","dir":"N/S/E/W/NW/NE/SW/SE","steps":1,"count":1,"target":"front/down/under/up/water/onigiri/spring/soil/gem/water_bottle/spring_item/all/stand/crawl/jump/sit/look/none","emotion":"normal/joy/anger/sad/fun/fear/shiver/hot/think/surprise/wave/sleep/swing_v/swing_h/pickup/carry/push/run/peek/struggle","thought":"JP_ONLY(<=50chars)"}`;

    const promptText = `[TIME] D${GAME_DAY} ${tp.en}(${TIME_STEP + 1}/${maxTurns}T) ${sleepState}
[GAUGES 0-100: >=70 GOOD / >=40 OK / >=20 WARN / >=1 DANGER / 0 CRITICAL]
HP:${st.health}(${stEn(st.health)}) Hydration:${st.thirst}(${stEn(st.thirst)}) Satiety:${st.hunger}(${stEn(st.hunger)}) Stamina:${st.energy}(${stEn(st.energy)}) Mood:${st.fulfillment}(${moodStageEn}) EXP:${st.totalExp}
[METABOLISM] -Hydration:${bs.baseThirstDrain}/T -Satiety:${bs.baseHungerDrain}/T -Stamina:${bs.baseEnergyDrain}/T | water_bottle:+50Hydration | onigiri:+50Satiety | placed_spring:+100Hydration(reusable) | play:+10Mood | rest:Stamina&HP_ONLY(NOT_Mood)
[ALERTS] ${alerts.length ? alerts.join(' | ') : 'NONE'}
[TRAITS base+hidden] Adventure:${tr.adventure}+${hd.adventure}/200 Art:${tr.art}+${hd.art} Power:${tr.power}+${hd.power} Kindness:${tr.kindness}+${hd.kindness} Wisdom:${tr.wisdom}+${hd.wisdom}
[BODY] H:${bs.hRank}/5 W:${bs.wRank}/5 step:1..${bs.moveStep}(enterSea:STOP_ONCE) climb:${bs.climbMax} safeDrop:${bs.safeDropH} dig:1..${bs.digQuota}(reach:${bs.digReach}) stackMax:${bs.maxStackHeight} pos:(${surr.x},${surr.y},${surr.z}) dir:${facingEn} loc:${placeEn}
[BAG ${surr.bagCount}/${surr.carryCap}slots max${surr.maxStack || 125}/slot${surr.isBagFull ? ' SLOTS_FULL' : ''}] ${surr.bagSummaryEn}
${signInfoLine}
[FOV 180_PANORAMA(L60/C60/R60) NO_XRAY]
FACILITIES:${vis.visibleVitalsEn}
ITEMS:${vis.visibleGeneralEn}
[MAP_RECORDED] ${vis.notebookMapEn}
[ADJACENT d=1] TERRAIN:${surr.surroundingsEn} | LOOSE_SOIL:${surr.nearbySoilEn} | DROPS:${surr.nearbyItemsEn}
[RECENT_3T]
${recentText}
[ACTIONS]
${rdLine}move(dir,steps:1..${bs.moveStep}) | posture(target:stand/crawl/jump/sit/look) | swim(dir) | dive(target:down/up)
dig(dir,target:front/down/under/up,count:1..${bs.digQuota}):reach=${bs.digReach}
pickup:[${pkAvailTag}] | place(dir,target:soil/spring/water_bottle/onigiri/gem):[${plAvailTag}]
exchange(target:water/onigiri/spring):[${exAvailTag}]
store(target:all/soil/gem/onigiri/water_bottle/spring_item,count):[${stAvailTag}]
take(target:soil/gem/onigiri/water_bottle/spring_item,count):[${tkAvailTag}]
throw(dir) | push(dir) | eat:[${eaAvailTag}] | drink(target:spring/water):[${drAvailTag}]
rest:[${rsAvailTag}] | play:+10Mood
[OUTPUT_RULES] Return ONLY 1 JSON object. Choose ONLY available actions (do NOT pick UNAVAILABLE). Use N/S/E/W/NW/NE/SW/SE for dir. Write thought strictly in natural Japanese (NO English).
${jsonSchemaLine}`;

    return {
      promptText,
      sendImageUrl: null,
      fpvImageUrl,
      mode: effectiveMode,
      isMoving: Boolean(isRunning),
      actionsCount: surr.signExists ? 17 : 16
    };
  }

  function showStopMessage(title, detail) {
    const msgEl = document.getElementById('message-box');
    if (msgEl) msgEl.innerText = detail;
    if (typeof showToast === 'function') showToast(title);
  }

  // --- 共通の1ターン物理適用エンジン（通常実通信＆直前判断再テストで1本化） ---
  function applyDecisionToWorld(decInput, resMeta, payload, beforeSnapshot, isReplay = false) {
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
      DIARY_LOGS.push(`🌅 ${GAME_DAY}日目の朝を迎えた（前日までの経験ポイントを確定）`);
    }

    const dec = decInput || {};
    const dir = findDirByAnyName(dec.dir);
    const dirShort = dir.name.replace('(斜め)', '');
    const actionId = String(dec.action || 'rest').trim().toLowerCase();
    const targetStr = String(dec.target || '').trim().toLowerCase();
    const stepsNum = (Number.isFinite(Number(dec.steps)) && Number(dec.steps) > 0) ? Math.floor(Number(dec.steps)) : 0;
    const countNum = (Number.isFinite(Number(dec.count)) && Number(dec.count) > 0) ? Math.floor(Number(dec.count)) : 0;

    const AE = window.ActionEngine;
    const actionRes = AE
      ? AE.executeAction({ action: actionId, dir, target: targetStr, steps: stepsNum, count: countNum, lifeObj: life })
      : { ok: true, actionLabel: `🔄 ${actionId}`, physicalResult: `${actionId}を実行した`, physicalResultEn: `ACT_OK:${actionId}` };

    if (AE) {
      AE.updateSixGaugesAndExp(life, actionRes);
      AE.updateHiddenParamWithStreak(ROBOT, getHiddenFieldForAction(actionId), Boolean(actionRes.ok));
    }

    if (Array.isArray(actionRes.newlyDiscovered) && actionRes.newlyDiscovered.length > 0) {
      const names = actionRes.newlyDiscovered.map(f => `${f.icon || '📍'}${f.name}`).join('・');
      DIARY_LOGS.push(`📍 ${GAME_DAY}日目：${names}へ到着した`);
    }

    const reqEmo = typeof dec.emotion === 'string' ? dec.emotion.trim() : '';
    let finalEmo = (typeof POSE_TABLE !== 'undefined' && POSE_TABLE[reqEmo]) ? reqEmo : 'normal';
    const isSleepingNow = Boolean(actionRes.isSleepingTurn);
    if (isSleepingNow) finalEmo = 'sleep';
    else if (actionId === 'move' && finalEmo === 'run') finalEmo = 'normal';

    const keepEmotion = isSleepingNow || finalEmo === 'sleep' || Boolean(actionRes.gameOver);
    const stepPath = Array.isArray(actionRes.stepPath) ? actionRes.stepPath : [];

    const thoughtText = (typeof dec.thought === 'string' && dec.thought.trim())
      ? dec.thought.trim()
      : 'まわりを見ながら、自分のペースで動いてみたよ！';

    // 裏の短期ログ（最大3件・システム自動生成の英語事実のみ）
    const nowTimeStr = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
    if (!Array.isArray(ROBOT.diaryPages)) ROBOT.diaryPages = [];
    const rawResult = String(actionRes.physicalResult || '');
    const rawResultEn = String(actionRes.physicalResultEn || rawResult);
    const lastPage = ROBOT.diaryPages[ROBOT.diaryPages.length - 1];
    const lastBaseEn = lastPage ? String(lastPage.baseTextEn || lastPage.textEn || '') : '';

    if (!actionRes.ok && lastPage && lastBaseEn === rawResultEn) {
      const nextCount = (Number(lastPage.repeatCount) || 1) + 1;
      lastPage.turn = ST.turnSequenceNo;
      lastPage.time = nowTimeStr;
      lastPage.baseText = rawResult;
      lastPage.baseTextEn = rawResultEn;
      lastPage.repeatCount = nextCount;
      lastPage.text = `${rawResult}（×${nextCount}回連続失敗）`;
      lastPage.textEn = `${rawResultEn} (x${nextCount} FAIL)`;
    } else {
      ROBOT.diaryPages.push({
        turn: ST.turnSequenceNo,
        time: nowTimeStr,
        baseText: rawResult,
        baseTextEn: rawResultEn,
        repeatCount: 1,
        text: rawResult,
        textEn: rawResultEn
      });
    }
    while (ROBOT.diaryPages.length > MAX_RECENT_TURNS) ROBOT.diaryPages.shift();

    ST.lastTurnWasMoving = Boolean(actionRes.isRunning);
    DIARY_LOGS.push(`${isReplay ? '🔁' : '📖'} ${GAME_DAY}日目：${actionRes.physicalResult}`);

    const msgEl = document.getElementById('message-box');
    const replayPrefix = isReplay ? '🔁[再テスト] ' : '';
    if (msgEl) msgEl.innerText = thoughtText;

    if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
      const zoneNote = (life && life.isZone) ? '🔥ゾーン突入中！' : '';
      SYS.ui.setTrueLoopState(
        'step3',
        isReplay
          ? `🔁 再テスト完了(${resMeta.modelId || '-'})！${zoneNote}`
          : `③ 輪っか成功(${resMeta.modelId || '-'})！${zoneNote}`
      );
    }

    if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
    if (typeof window.playRobotTurnMotion === 'function') {
      window.playRobotTurnMotion({ stepPath, finalEmotion: finalEmo, holdMs: 5000, keepEmotion });
    } else {
      ROBOT.emotion = finalEmo;
      ROBOT.bulbEmotion = null;
    }
    if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
    if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
    if (typeof cameraDirty !== 'undefined') cameraDirty = true;
    if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    if (typeof saveWorldState === 'function') saveWorldState();

    const afterImageUrl = CAM.captureRobotFirstPersonImage(false, true);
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
      countVal: ((actionId === 'dig' || actionId === 'take' || actionId === 'store') && countNum > 0) ? String(countNum) : (stepsNum > 0 ? String(stepsNum) : '-'),
      goalText: '',
      diaryMemo: '',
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
      if (msgEl) msgEl.innerText = `${reasonLabel}（当日経験と裏ゲージが0にリセットされ、島中央へ戻ります）`;
      DIARY_LOGS.push(`💀 ${GAME_DAY}日目：${reasonLabel}`);
      if (typeof showToast === 'function') showToast(reasonLabel);

      setTimeout(() => {
        if (AE && typeof AE.handleGameOverReset === 'function') AE.handleGameOverReset(ROBOT, life);
        resetRobotMotionOnStop();
        if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
        if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition(true);
        if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
        if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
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
    if (!ok) return { ok: false, message: 'スナップショットの復元に失敗しました' };

    tmState.pendingReplay = entry;
    saveTimeMachineStore();

    if (entry.auditLite) {
      ST.lastTurnAudit = Object.assign({}, ST.lastTurnAudit, entry.auditLite, { hasData: true });
    }

    const msgEl = document.getElementById('message-box');
    const actName = (entry.decision && entry.decision.action) ? entry.decision.action : '-';
    if (msgEl) msgEl.innerText = `直前の判断（${actName}）を実行する前の状態へ巻き戻しました。👁️通信レポートから「🔁 再テスト」または「⚡ 今すぐ考える」を実行できます。`;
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
    const replayPayload = Object.assign({}, livePayload, { promptText: entry.promptText || livePayload.promptText });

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
    if (btn) btn.disabled = true;

    try {
      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('step1', '① 180°視界・6ゲージを英語データへ整理中…');
      }

      const beforeSnapshot = captureWorldSnapshot();
      const isMovingBefore = Boolean(ST.lastTurnWasMoving);
      const facingBefore = CAM.rotToShortDirName(ROBOT.rotY || 0);
      const payload = buildPerceptionPayload(ST.visionMode, isMovingBefore);

      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('step2', '② Groq APIへ実通信中（1号機単独思考）…');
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
    version: '8.5-panorama-stack-front',
    portalTravelDisabled: CONST.PORTAL_TRAVEL_DISABLED,
    isEnabled, setEnabled, getVisionMode, setVisionMode, isMovingVision,
    resetPhysicalHistory,
    getTimeMachineStatus,
    rewindOneTurn,
    replayLastDecision,
    clearTimeMachine,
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
})();
