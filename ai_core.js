// ============================================================================
// 【新土台 8/9：ai_core.js】
// ・1ターン進行／ai_input.js連携／睡眠中API通信スキップ／タイムマシン(5T)＆再テスト
// ・旧英語プロンプト・ネタバレ要素・東西南北変換を全削除
// ・AI感情5種＋既存20種モーション物理連動／直近3Tは日本語の物理結果のみ保持
// ============================================================================
(function initAiCoreModule() {
  const SYS = window.AI_SYS;
  if (!SYS || !SYS.state || !SYS.api) return;
  if (window.AICommCore) return;

  const ST = SYS.state;
  const API = SYS.api;
  const CAM = SYS.camera || {
    capturePanorama: () => null,
    rotToShortDirName: () => '-'
  };

  const MAX_RECENT_TURNS = 3;
  const TIMEMACHINE_KEY = 'ais_island_timemachine_v6';
  const MAX_TM_HISTORY = 5;
  const tmState = { history: [], pendingReplay: null };

  const ACTION_JP_MAP = {
    move: '移動', interact: '調べる・使う', dig: '掘る', place: '置く',
    pickup: '拾う', eat: '食べる', drink: '飲む', posture: '姿勢',
    throw: '投げる', push: '押す', play: '遊ぶ', rest: '休憩', sleep: '眠る'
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
      if (parsed && Array.isArray(parsed.history)) tmState.history = parsed.history.slice(-MAX_TM_HISTORY);
      if (parsed && parsed.pendingReplay && typeof parsed.pendingReplay === 'object') tmState.pendingReplay = parsed.pendingReplay;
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
      sleepTurnsLeft: Math.max(0, Math.floor(Number(ROBOT.sleepTurnsLeft) || 0)),
      isResting: Boolean(ROBOT.isResting),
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
      ST.shortTermMemory = deepClone(ROBOT.diaryPages) || [];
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
  function setVisionMode() { ST.visionMode = 'text'; }
  function getVisionMode() { return 'text'; }
  function isMovingVision() { return Boolean(ST.lastTurnWasMoving); }

  function resetPhysicalHistory() {
    ST.shortTermMemory = [];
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

  function getHiddenFieldForAction(actionId) {
    if (actionId === 'move') return 'adventure';
    if (actionId === 'play' || actionId === 'posture') return 'art';
    if (actionId === 'dig' || actionId === 'place' || actionId === 'throw' || actionId === 'push') return 'power';
    if (actionId === 'interact') return 'kindness';
    return 'wisdom';
  }

  // AI感情5種＋物理結果ヒントから既存20種モーションを決定（骨組みリグ連動維持）
  function resolveFinalMotion(aiEmotion, actionRes) {
    if (actionRes && actionRes.isSleepingTurn) return 'sleep';
    if (actionRes && actionRes.gameOver) return 'sad';
    if (aiEmotion && aiEmotion !== 'normal' && typeof POSE_TABLE !== 'undefined' && POSE_TABLE[aiEmotion]) {
      return aiEmotion;
    }
    const hint = String((actionRes && actionRes.motionHint) || '');
    const hintToPose = {
      dig: 'swing_v', place: 'pickup', pickup: 'pickup', carry: 'carry',
      push: 'push', throw: 'swing_h', play: 'fun', look: 'peek',
      jump: 'joy', swim: 'swing_h', dive: 'swing_h',
      scramble_climb: 'struggle', struggle: 'struggle', blocked: 'anger',
      joy: 'joy', sleep: 'sleep', rest: 'normal'
    };
    const mapped = hintToPose[hint] || 'normal';
    return (typeof POSE_TABLE !== 'undefined' && POSE_TABLE[mapped]) ? mapped : 'normal';
  }

  // ai_input.js 経由で送信ペイロード＋プレビュー画像を生成
  function buildPerceptionPayload(targetMode = 'text', isRunning = false) {
    if (SYS.input && typeof SYS.input.buildPayload === 'function') {
      const p = SYS.input.buildPayload({ isMoving: Boolean(isRunning), capturePreview: true, useLogicalPos: true });
      return Object.assign({}, p, { fpvImageUrl: p.previewImageUrl || null });
    }
    const fallbackImg = (CAM && typeof CAM.capturePanorama === 'function')
      ? CAM.capturePanorama({ useLogicalPos: true, hideHumanLabels: true, includeTopBottom: true, showLabels: true })
      : null;
    return {
      mode: 'text',
      systemText: '',
      promptText: '(ai_input.js 未読込)',
      sendImageUrl: null,
      previewImageUrl: fallbackImg,
      fpvImageUrl: fallbackImg,
      isMoving: Boolean(isRunning)
    };
  }

  function advanceTurnClock() {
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
  }

  // 直近3ターン記憶（日本語の物理結果のみ・過去thoughtは保存しない）
  function pushRecentEvent(actionText, resultText, isOk) {
    const nowTimeStr = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
    if (!Array.isArray(ROBOT.diaryPages)) ROBOT.diaryPages = [];
    const act = String(actionText || '').trim();
    const res = String(resultText || '').trim();
    const last = ROBOT.diaryPages[ROBOT.diaryPages.length - 1];

    if (!isOk && last && last.actionText === act && last.resultText === res) {
      last.turn = ST.turnSequenceNo;
      last.time = nowTimeStr;
      last.repeatCount = (Number(last.repeatCount) || 1) + 1;
    } else {
      ROBOT.diaryPages.push({
        turn: ST.turnSequenceNo,
        time: nowTimeStr,
        actionText: act,
        resultText: res,
        repeatCount: 1
      });
    }
    while (ROBOT.diaryPages.length > MAX_RECENT_TURNS) ROBOT.diaryPages.shift();
    ST.shortTermMemory = deepClone(ROBOT.diaryPages) || [];
  }

  function handleGameOverIfNeeded(actionRes) {
    if (!actionRes || !actionRes.gameOver) return;
    const AE = window.ActionEngine;
    const msgEl = document.getElementById('message-box');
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

  function showStopMessage(title, detail) {
    const msgEl = document.getElementById('message-box');
    if (msgEl) msgEl.innerText = detail;
    if (typeof showToast === 'function') showToast(title);
  }

  // --- 睡眠中の1ターン自動経過（API通信スキップ） ---
  function applySleepAutoTurn(beforeSnapshot, payload, isReplay = false) {
    const AE = window.ActionEngine;
    const facingBefore = CAM.rotToShortDirName(ROBOT.rotY || 0);
    advanceTurnClock();

    const actionRes = (AE && typeof AE.stepSleepTurn === 'function')
      ? AE.stepSleepTurn(life)
      : { ok: true, isSleepingTurn: true, skippedApi: true, energyGain: 10, healthGain: 2, actionLabel: '💤 眠っている', physicalResult: 'ぐっすり眠って休んだ' };

    if (!actionRes) return { ok: false };

    if (AE) AE.updateSixGaugesAndExp(life, actionRes);

    const stillSleeping = Boolean(AE && AE.state && AE.state.sleepTurnsLeft > 0);
    const finalEmo = stillSleeping ? 'sleep' : 'normal';
    const keepEmotion = stillSleeping || Boolean(actionRes.gameOver);
    const thoughtText = stillSleeping
      ? `💤 すやすや眠っているよ…（あと${AE.state.sleepTurnsLeft}ターン・通信お休み中）`
      : '☀️ よく眠れたよ！目が覚めた！';

    pushRecentEvent('眠る', actionRes.physicalResult, true);
    DIARY_LOGS.push(`${isReplay ? '🔁' : '💤'} ${GAME_DAY}日目：${actionRes.physicalResult}`);

    const msgEl = document.getElementById('message-box');
    if (msgEl) msgEl.innerText = thoughtText;

    if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
      SYS.ui.setTrueLoopState(
        'sleep',
        stillSleeping
          ? `💤 睡眠中（API通信スキップ・残り${AE.state.sleepTurnsLeft}ターン）`
          : '☀️ 睡眠完了（次のターンからAPI通信を再開します）'
      );
    }

    if (typeof window.playRobotTurnMotion === 'function') {
      window.playRobotTurnMotion({ stepPath: [], finalEmotion: finalEmo, holdMs: 5000, keepEmotion });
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

    const afterImageUrl = (CAM && typeof CAM.capturePanorama === 'function')
      ? CAM.capturePanorama({ useLogicalPos: true, hideHumanLabels: true, includeTopBottom: true, showLabels: true })
      : null;
    const facingAfter = CAM.rotToShortDirName(ROBOT.rotY || 0);
    const auditNowTime = new Date().toLocaleTimeString('ja-JP');

    ST.lastTurnAudit = {
      hasData: true, turnNo: ST.turnSequenceNo, time: auditNowTime,
      day: typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, mode: 'text',
      skippedSleep: true,
      isMovingBefore: false, isMovingAfter: false,
      modelId: '睡眠中（API通信スキップ）',
      facingBefore, facingAfter,
      beforeImageUrl: payload.fpvImageUrl || null, afterImageUrl,
      systemText: '', promptText: '（睡眠中のためAPI通信をスキップしました）',
      rawResponse: '-', parsedJson: null,
      actionId: 'sleep', dirName: 'なし', nVal: 1, targetVal: '-',
      emotionId: finalEmo, motionLabel: getMotionDisplayName(finalEmo),
      thoughtText,
      actionLabel: `${isReplay ? '🔁[再テスト] ' : ''}${actionRes.actionLabel}`,
      physicalResult: actionRes.physicalResult, error: ''
    };

    if (!isReplay && beforeSnapshot) {
      const auditLite = Object.assign({}, ST.lastTurnAudit, { beforeImageUrl: null, afterImageUrl: null });
      tmState.history.push({
        turnNo: ST.turnSequenceNo,
        day: beforeSnapshot.gameDay,
        timeStep: beforeSnapshot.timeStep,
        savedAt: auditNowTime,
        isSleepSkip: true,
        beforeSnapshot,
        decision: { action: 'sleep', dir: 'なし', n: 1, target: 'なし', emotion: 'normal', thought: thoughtText },
        resMeta: { modelId: '睡眠中（API通信スキップ）', raw: '-' },
        systemText: '',
        promptText: ST.lastTurnAudit.promptText,
        auditLite
      });
      while (tmState.history.length > MAX_TM_HISTORY) tmState.history.shift();
      tmState.pendingReplay = null;
      saveTimeMachineStore();
    }

    handleGameOverIfNeeded(actionRes);
    return { ok: true, turnNo: ST.turnSequenceNo, actionRes };
  }

  // --- 共通の1ターン物理適用エンジン（通常実通信＆再テスト1本化） ---
  function applyDecisionToWorld(decInput, resMeta, payload, beforeSnapshot, isReplay = false) {
    const isMovingBefore = Boolean(beforeSnapshot ? beforeSnapshot.lastTurnWasMoving : ST.lastTurnWasMoving);
    const facingBefore = CAM.rotToShortDirName(ROBOT.rotY || 0);
    advanceTurnClock();

    const dec = (SYS.input && typeof SYS.input.normalizeDecision === 'function')
      ? SYS.input.normalizeDecision(decInput)
      : Object.assign({ action: 'move', dir: '前', n: 1, target: 'なし', emotion: 'normal', thought: '……' }, decInput || {});

    const AE = window.ActionEngine;
    const actionRes = AE
      ? AE.executeAction({ action: dec.action, dir: dec.dir, n: dec.n, target: dec.target, lifeObj: life })
      : { ok: true, actionLabel: `🔄 ${dec.action}`, physicalResult: `${dec.action}を実行した` };

    if (AE) {
      AE.updateSixGaugesAndExp(life, actionRes);
      AE.updateHiddenParamWithStreak(ROBOT, getHiddenFieldForAction(dec.action), Boolean(actionRes.ok));
    }

    const finalEmo = resolveFinalMotion(dec.emotion, actionRes);
    const isSleepingNow = Boolean(actionRes.isSleepingTurn && AE && AE.state && AE.state.sleepTurnsLeft > 0);
    const keepEmotion = isSleepingNow || Boolean(actionRes.gameOver);
    const stepPath = Array.isArray(actionRes.stepPath) ? actionRes.stepPath : [];
    const thoughtText = dec.thought || '……';

    const actJp = ACTION_JP_MAP[dec.action] || dec.action;
    const dirSuffix = (dec.dir && dec.dir !== 'なし' && ['move', 'dig', 'place', 'throw', 'push'].includes(dec.action))
      ? `(${dec.dir})` : '';
    pushRecentEvent(`${actJp}${dirSuffix}`, actionRes.physicalResult, Boolean(actionRes.ok));

    ST.lastTurnWasMoving = Boolean(actionRes.moved);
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

    const afterImageUrl = (CAM && typeof CAM.capturePanorama === 'function')
      ? CAM.capturePanorama({ useLogicalPos: true, hideHumanLabels: true, includeTopBottom: true, showLabels: true })
      : null;
    const facingAfter = CAM.rotToShortDirName(ROBOT.rotY || 0);
    const auditNowTime = new Date().toLocaleTimeString('ja-JP');

    ST.lastTurnAudit = {
      hasData: true, turnNo: ST.turnSequenceNo, time: auditNowTime,
      day: typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, mode: 'text',
      skippedSleep: false,
      isMovingBefore, isMovingAfter: ST.lastTurnWasMoving,
      modelId: isReplay ? `${resMeta.modelId || '-'} (再テスト)` : (resMeta.modelId || '-'),
      facingBefore, facingAfter,
      beforeImageUrl: payload.fpvImageUrl || null, afterImageUrl,
      systemText: payload.systemText || '',
      promptText: payload.promptText || '',
      rawResponse: resMeta.raw || JSON.stringify(dec),
      parsedJson: dec,
      actionId: dec.action, dirName: dec.dir, nVal: dec.n, targetVal: dec.target || 'なし',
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
        isSleepSkip: false,
        beforeSnapshot,
        decision: deepClone(dec),
        resMeta: { modelId: resMeta.modelId || '-', raw: resMeta.raw || JSON.stringify(dec) },
        systemText: payload.systemText || '',
        promptText: payload.promptText || '',
        auditLite
      });
      while (tmState.history.length > MAX_TM_HISTORY) tmState.history.shift();
      tmState.pendingReplay = null;
      saveTimeMachineStore();
    }

    handleGameOverIfNeeded(actionRes);
    return { ok: true, turnNo: ST.turnSequenceNo, actionRes };
  }

  // --- ① 自動タイムマシン：1ターン前へ巻き戻す ---
  function getTimeMachineStatus() {
    const latest = tmState.history[tmState.history.length - 1] || null;
    const rep = tmState.pendingReplay || latest;
    const formatEntry = (e) => {
      if (!e) return '';
      if (e.isSleepSkip) return `第${e.turnNo}T(睡眠)`;
      const act = (e.decision && e.decision.action) ? e.decision.action : '-';
      const dir = (e.decision && e.decision.dir && e.decision.dir !== 'なし') ? e.decision.dir : '';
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

  // --- ② 再テスト（API消費ゼロで物理再実行） ---
  function replayLastDecision() {
    let entry = tmState.pendingReplay;
    if (!entry) {
      if (!tmState.history.length) return { ok: false, message: '再テストできる直前のターンがまだありません' };
      entry = tmState.history.pop();
      tmState.pendingReplay = entry;
      saveTimeMachineStore();
    }
    if (!entry || !entry.beforeSnapshot || !entry.decision) {
      return { ok: false, message: '再テスト用データが不足しています' };
    }

    restoreWorldSnapshot(entry.beforeSnapshot);
    const livePayload = buildPerceptionPayload('text', Boolean(entry.beforeSnapshot.lastTurnWasMoving));
    const replayPayload = Object.assign({}, livePayload, {
      systemText: entry.systemText || livePayload.systemText,
      promptText: entry.promptText || livePayload.promptText
    });

    const out = entry.isSleepSkip
      ? applySleepAutoTurn(entry.beforeSnapshot, replayPayload, true)
      : applyDecisionToWorld(
          deepClone(entry.decision),
          entry.resMeta || { modelId: '-', raw: JSON.stringify(entry.decision) },
          replayPayload,
          entry.beforeSnapshot,
          true
        );

    return {
      ok: Boolean(out && out.ok),
      turnNo: entry.turnNo,
      message: `🔁 第${entry.turnNo}ターン（${entry.decision.action || '-'}）を再テストしました`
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
      const beforeSnapshot = captureWorldSnapshot();
      const isMovingBefore = Boolean(ST.lastTurnWasMoving);
      const facingBefore = CAM.rotToShortDirName(ROBOT.rotY || 0);
      const AE = window.ActionEngine;

      // 睡眠中の経過ターンはAPI通信を消費せず自動経過
      const isAutoSleeping = Boolean(
        AE && AE.state && !AE.state.inWater && (AE.state.sleepTurnsLeft > 0)
      );
      if (isAutoSleeping) {
        const sleepPayload = buildPerceptionPayload('text', false);
        applySleepAutoTurn(beforeSnapshot, sleepPayload, false);
        return;
      }

      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('step1', '① 360°周囲・6ゲージを日本語データへ整理中…');
      }

      const payload = buildPerceptionPayload('text', isMovingBefore);

      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('step2', '② Groq APIへ実通信中…');
      }

      const res = await API.requestDecision(payload);
      if (!res.ok) {
        resetRobotMotionOnStop();
        ST.lastTurnAudit = {
          hasData: true, turnNo: ST.turnSequenceNo + 1, time: new Date().toLocaleTimeString('ja-JP'),
          day: typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, mode: 'text',
          skippedSleep: false,
          isMovingBefore, isMovingAfter: isMovingBefore, modelId: res.lastModelId || '-',
          facingBefore, facingAfter: facingBefore,
          beforeImageUrl: payload.fpvImageUrl, afterImageUrl: payload.fpvImageUrl,
          systemText: payload.systemText || '', promptText: payload.promptText || '',
          rawResponse: res.lastRaw || '-', parsedJson: null,
          actionId: '-', dirName: '-', nVal: 1, targetVal: '-',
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
    version: '9.0-clean-jp-relative',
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
