// ============================================================================
// 【新土台 1/4：ai_core.js（スマホ裏エラー自動捕獲＋5ターン統合原因追求報告書 反映版）】
// ・1回の「⚡ 今すぐ考える」内で2段階分離実行（思考宣言 → 演技・物理反映）
// ・HTTP 429時にTPD/TPM上限・回復目安時間・別モデル切替を日本語で案内
// ・motionHint:'look_far'（立ったままキョロキョロ）と近距離'look'（のぞき込む）を連動
// ・【新】スマホ用裏エラー自動捕獲（window error / unhandledrejection / runTurn）＆画面通知
// ・【新】タイムマシン直近5ターン推移＋コマンド監査＋入出庫検算＋裏エラーを1ボタンで出力する
//   AICommCore.buildIntegratedDebugReport() を追加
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

  const TIMEMACHINE_KEY = 'ais_island_timemachine_v6';
  const MAX_TM_HISTORY = 5;
  const THOUGHT_PAUSE_MS = 1400;
  const STAGE_CLEAR_DELAY_MS = 2200;
  const GAUGE_KEYS = ['health', 'thirst', 'hunger', 'energy', 'fulfillment'];
  const tmState = { history: [], redoStack: [], pendingReplay: null };

  // ==========================================================================
  // 【① スマホ用・裏エラー自動捕獲システム（最大15件保持・報告書へ自動挿入）】
  // ==========================================================================
  const RUNTIME_ERROR_MAX = 15;
  const runtimeErrors = [];
  let lastErrorToastAt = 0;

  function shortenErrorSource(rawSrc) {
    const s = String(rawSrc || '').trim();
    if (!s) return 'unknown';
    const parts = s.split('/');
    return parts[parts.length - 1].split('?')[0] || s;
  }

  function formatStackHead(rawStack) {
    if (!rawStack) return '';
    return String(rawStack)
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean)
      .slice(0, 2)
      .join(' | ')
      .slice(0, 180);
  }

  function recordRuntimeError(kind, rawMsg, rawFile, lineNo, colNo, rawStack) {
    const nowMs = Date.now();
    const timeStr = new Date(nowMs).toLocaleTimeString('ja-JP');
    const msg = String(rawMsg || '不明な実行エラー').replace(/\s+/g, ' ').trim().slice(0, 220);
    const file = shortenErrorSource(rawFile);
    const loc = (Number(lineNo) > 0) ? `${file}:${lineNo}${Number(colNo) > 0 ? ':' + colNo : ''}` : file;
    const stack = formatStackHead(rawStack);
    const turnNo = Number(ST.turnSequenceNo) || 0;

    const prev = runtimeErrors[runtimeErrors.length - 1];
    if (prev && prev.msg === msg && prev.loc === loc && (nowMs - prev.ts) < 2500) {
      prev.count = (prev.count || 1) + 1;
      prev.ts = nowMs;
      prev.time = timeStr;
    } else {
      runtimeErrors.push({
        ts: nowMs,
        time: timeStr,
        turnNo,
        kind: String(kind || 'error'),
        msg,
        loc,
        stack,
        count: 1
      });
      while (runtimeErrors.length > RUNTIME_ERROR_MAX) runtimeErrors.shift();
    }

    if (typeof window.updateCommandAuditPanel === 'function') {
      try { window.updateCommandAuditPanel(); } catch (e) {}
    }

    if ((nowMs - lastErrorToastAt) >= 3000 && typeof showToast === 'function') {
      lastErrorToastAt = nowMs;
      try {
        showToast(`💥 裏エラー検知(${runtimeErrors.length}件): ${loc} — 統合報告書へ自動記録`);
      } catch (e) {}
    }
  }

  if (!window.__AI_GAME_ERROR_HOOK_INSTALLED) {
    window.__AI_GAME_ERROR_HOOK_INSTALLED = true;
    window.addEventListener('error', (ev) => {
      if (!ev) return;
      const errObj = ev.error;
      const msg = ev.message || (errObj && errObj.message) || 'Script error';
      const file = ev.filename || '';
      const line = ev.lineno || 0;
      const col = ev.colno || 0;
      const stack = (errObj && errObj.stack) ? errObj.stack : '';
      recordRuntimeError('error', msg, file, line, col, stack);
    });

    window.addEventListener('unhandledrejection', (ev) => {
      const reason = ev ? ev.reason : null;
      const msg = (reason && typeof reason === 'object' && reason.message)
        ? reason.message
        : String(reason || 'Unhandled Promise rejection');
      const stack = (reason && typeof reason === 'object' && reason.stack) ? reason.stack : '';
      recordRuntimeError('promise', msg, 'Promise', 0, 0, stack);
    });
  }

  window.getCapturedRuntimeErrors = function() {
    return runtimeErrors.slice();
  };

  window.clearCapturedRuntimeErrors = function() {
    runtimeErrors.length = 0;
    if (typeof window.updateCommandAuditPanel === 'function') {
      try { window.updateCommandAuditPanel(); } catch (e) {}
    }
  };

  let turnRunSeq = 0;
  let isTurnBusy = false;
  let pendingReplayTimerId = null;
  let stageClearTimerId = null;
  let gameOverTimerId = null;

  const ACTION_JP_MAP = {
    move: '移動', point: '確認', interact: '調べる・使う', dig: '掘る', place: '置く',
    pickup: '拾う', eat: '食べる', drink: '飲む', posture: '姿勢',
    throw: '投げる', push: '押す', play: '遊ぶ', rest: '休憩', sleep: '眠る'
  };

  function sleepMs(ms) {
    return new Promise(resolve => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
  }

  function snapshotLifeGauges() {
    if (typeof life === 'undefined' || !life) return null;
    return {
      health: Number(life.health ?? 100),
      thirst: Number(life.thirst ?? 100),
      hunger: Number(life.hunger ?? 100),
      energy: Number(life.energy ?? 100),
      fulfillment: Number(life.fulfillment ?? 60)
    };
  }

  function hasAnyGaugeRise(beforeG, afterG) {
    if (!beforeG || !afterG) return false;
    for (let i = 0; i < GAUGE_KEYS.length; i++) {
      const k = GAUGE_KEYS[i];
      if (Number(afterG[k]) > Number(beforeG[k])) return true;
    }
    return false;
  }

  function summarizeBagCompact(bagArr) {
    if (!Array.isArray(bagArr) || !bagArr.length) return 'なし';
    const totals = {};
    bagArr.forEach(s => {
      if (!s) return;
      if (typeof s === 'string') totals[s] = (totals[s] || 0) + 1;
      else if (s.id && Number(s.count) > 0) totals[s.id] = (totals[s.id] || 0) + Math.floor(Number(s.count));
    });
    const labels = (SYS.input && SYS.input.CONFIG && SYS.input.CONFIG.ITEM_LABELS) || {};
    const keys = Object.keys(totals);
    if (!keys.length) return 'なし';
    return keys.map(k => `${labels[k] || k}×${totals[k]}`).join(', ');
  }

  function formatCompactPosAndPlace(snap) {
    if (!snap) return '-';
    const p = (snap.robot && snap.robot.pos) ? snap.robot.pos : { x: 0, y: 0, z: 0 };
    const ae = snap.actionState || {};
    const place = ae.insideBuildingId ? ae.insideBuildingId : (ae.inWater ? '海' : '屋外');
    const carry = ae.carriedChest ? ' / 空箱運搬' : '';
    return `(${p.x},y:${p.y},${p.z})[${place}${carry}]`;
  }

  function formatCompactGauges(lifeObj) {
    if (!lifeObj) return '-';
    const r = (v) => Number.isFinite(Number(v)) ? Math.round(Number(v)) : '-';
    return `体:${r(lifeObj.health)} 水:${r(lifeObj.thirst)} 腹:${r(lifeObj.hunger)} 元:${r(lifeObj.energy)} 充:${r(lifeObj.fulfillment)}`;
  }

  function captureTurnTraceSummary(beforeSnapshot, afterSnapshot, turnStartTs) {
    const AE = window.ActionEngine;
    let auditCounts = null;
    let auditIssues = [];
    if (AE && typeof AE.getCommandAuditData === 'function') {
      try {
        const aData = AE.getCommandAuditData();
        if (aData && aData.counts) {
          auditCounts = {
            green: aData.counts.green || 0,
            yellow: aData.counts.yellow || 0,
            red: aData.counts.red || 0
          };
          auditIssues = (aData.items || [])
            .filter(it => it && (it.status === 'red' || it.status === 'yellow'))
            .slice(0, 4)
            .map(it => `${it.status === 'red' ? '🔴' : '🟡'}${it.id}: ${it.reason}`);
        }
      } catch (e) {}
    }

    const trAudit = (AE && typeof AE.getLastTransferAudit === 'function') ? AE.getLastTransferAudit() : null;
    const transferBar = (trAudit && trAudit.barText) ? String(trAudit.barText) : '';
    const turnErrors = runtimeErrors
      .filter(er => er && er.ts >= turnStartTs)
      .slice(-3)
      .map(er => `[${er.loc}] ${er.msg}`);

    const bGoal = (beforeSnapshot && beforeSnapshot.actionState && beforeSnapshot.actionState.currentGoalTarget)
      ? `${beforeSnapshot.actionState.currentGoal || ''}(${beforeSnapshot.actionState.currentGoalTarget})`
      : '未定';
    const aGoal = (afterSnapshot && afterSnapshot.actionState && afterSnapshot.actionState.currentGoalTarget)
      ? `${afterSnapshot.actionState.currentGoal || ''}(${afterSnapshot.actionState.currentGoalTarget})`
      : '未定';

    return {
      beforePos: formatCompactPosAndPlace(beforeSnapshot),
      afterPos: formatCompactPosAndPlace(afterSnapshot),
      beforeGauges: formatCompactGauges(beforeSnapshot && beforeSnapshot.life),
      afterGauges: formatCompactGauges(afterSnapshot && afterSnapshot.life),
      beforeBag: summarizeBagCompact(beforeSnapshot && beforeSnapshot.actionState && beforeSnapshot.actionState.bag),
      afterBag: summarizeBagCompact(afterSnapshot && afterSnapshot.actionState && afterSnapshot.actionState.bag),
      beforeGoal: bGoal,
      afterGoal: aGoal,
      auditCounts,
      auditIssues,
      transferBar,
      turnErrors
    };
  }

  function parseWaitDurationJa(rawText) {
    const m = String(rawText || '').match(/try again in\s+([0-9hms.\s]+)/i);
    if (!m) return '';
    const token = m[1].trim();
    const hm = token.match(/(\d+)\s*h/i);
    const mm = token.match(/(\d+)\s*m(?!s)/i);
    const sm = token.match(/([\d.]+)\s*s/i);
    const parts = [];
    if (hm && Number(hm[1]) > 0) parts.push(`${Number(hm[1])}時間`);
    if (mm && Number(mm[1]) > 0) parts.push(`${Number(mm[1])}分`);
    if (sm && Number(sm[1]) > 0) parts.push(`${Math.ceil(Number(sm[1]))}秒`);
    if (!parts.length) return '';
    return `回復目安:約${parts.join('')}後`;
  }

  function formatCommErrorForUser(rawReason, fallbackModelId = '') {
    const raw = String(rawReason || '不明なエラー');
    const low = raw.toLowerCase();
    const isRateLimit = low.includes('429') || low.includes('rate limit') || low.includes('tpd') || low.includes('tpm');

    if (isRateLimit) {
      const modelMatch = raw.match(/model\s+[`'"]([^`'"]+)[`'"]/i) || raw.match(/^\[([^\]]+)\]/);
      const modelName = (modelMatch && modelMatch[1]) ? modelMatch[1] : (fallbackModelId || '選択中のモデル');
      const isTpd = low.includes('tokens per day') || low.includes('(tpd)') || low.includes('rpd');
      const isTpm = low.includes('tokens per minute') || low.includes('(tpm)') || low.includes('rpm');
      const limitLabel = isTpd
        ? '1日トークン上限（TPD）に到達しました'
        : (isTpm ? '1分間の利用上限（TPM）に到達しました' : '利用回数・トークン上限（HTTP 429）に到達しました');
      const waitJa = parseWaitDurationJa(raw);
      const waitSuffix = waitJa ? `（${waitJa}）` : '';
      const switchAdvice = isTpd
        ? '⚙️設定で別モデルへ切り替えるとすぐ再開できます。'
        : '少し待つか、⚙️設定で別モデルへ切り替えてください。';

      return {
        isRateLimit: true,
        toastTitle: isTpd ? '⏳ 1日上限(TPD)到達・別モデル切替推奨' : '⏳ 利用上限(429)到達',
        loopBarText: `⏳ ${modelName}: ${isTpd ? '1日上限(TPD)' : '利用上限(429)'}${waitSuffix} / ⚙️設定で別モデル切替可`,
        boxDetail: `「${modelName}」の${limitLabel}${waitSuffix}。\n${switchAdvice}`,
        auditErrorText: `【日本語案内】「${modelName}」の${limitLabel}${waitSuffix}。${switchAdvice}\n---\n${raw}`
      };
    }

    const isJsonErr = raw.includes('HTTP 200');
    return {
      isRateLimit: false,
      toastTitle: isJsonErr ? '⚠️ 返答JSON解析失敗（停止）' : '❌ Ai通信エラー（輪っか停止）',
      loopBarText: `❌ 通信エラーで停止：${raw}`,
      boxDetail: isJsonErr
        ? `Groqとの通信(200)は成功しましたが、返答JSONを読み取れなかったため停止しました。\n理由：${raw}`
        : `Groq APIと通信できなかったため停止しました。\n理由：${raw}`,
      auditErrorText: raw
    };
  }

  function cancelPendingTurnStages() {
    turnRunSeq++;
    if (pendingReplayTimerId) {
      clearTimeout(pendingReplayTimerId);
      pendingReplayTimerId = null;
    }
    if (stageClearTimerId) {
      clearTimeout(stageClearTimerId);
      stageClearTimerId = null;
    }
    if (gameOverTimerId) {
      clearTimeout(gameOverTimerId);
      gameOverTimerId = null;
    }
    if (typeof window.cancelGaugeRecoveryAnimation === 'function') {
      window.cancelGaugeRecoveryAnimation();
    }
    if (typeof window.setDeferRangeVisual === 'function') {
      window.setDeferRangeVisual(false);
    }
    if (typeof window.hideRobotSpeechBubble === 'function') {
      window.hideRobotSpeechBubble();
    }
    const btn = document.getElementById('btn-action');
    if (btn && !isTurnBusy) btn.disabled = false;
  }

  function getMemoryLimits() {
    return window.MEMORY_LIMITS || { RECENT: 5, IMPORTANT: 3, OUTCOMES: 2 };
  }

  function deepClone(obj) {
    try { return JSON.parse(JSON.stringify(obj)); } catch (e) { return null; }
  }

  function ensureMemoryReport() {
    const lim = getMemoryLimits();
    if (typeof ROBOT === 'undefined' || !ROBOT) {
      return { recent: [], important: [], outcomes: [] };
    }
    if (!ROBOT.memoryReport || typeof ROBOT.memoryReport !== 'object') {
      ROBOT.memoryReport = { recent: [], important: [], outcomes: [] };
    }
    if (!Array.isArray(ROBOT.memoryReport.recent)) ROBOT.memoryReport.recent = [];
    if (!Array.isArray(ROBOT.memoryReport.important)) ROBOT.memoryReport.important = [];
    if (!Array.isArray(ROBOT.memoryReport.outcomes)) ROBOT.memoryReport.outcomes = [];
    ROBOT.memoryReport.recent = ROBOT.memoryReport.recent.filter(Boolean).slice(-lim.RECENT);
    ROBOT.memoryReport.important = ROBOT.memoryReport.important.filter(Boolean).slice(-lim.IMPORTANT);
    ROBOT.memoryReport.outcomes = ROBOT.memoryReport.outcomes.filter(Boolean).slice(-lim.OUTCOMES);
    return ROBOT.memoryReport;
  }

  function saveTimeMachineStore() {
    const payload = {
      history: tmState.history.slice(-MAX_TM_HISTORY),
      redoStack: tmState.redoStack.slice(-MAX_TM_HISTORY),
      pendingReplay: tmState.pendingReplay || null
    };
    const store = (typeof safeStorage !== 'undefined') ? safeStorage : (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return;
    try {
      store.setItem(TIMEMACHINE_KEY, JSON.stringify(payload));
    } catch (e) {
      while (payload.history.length > 1 || payload.redoStack.length > 1) {
        if (payload.history.length > 1) payload.history.shift();
        else if (payload.redoStack.length > 1) payload.redoStack.shift();
        try {
          store.setItem(TIMEMACHINE_KEY, JSON.stringify(payload));
          tmState.history = payload.history;
          tmState.redoStack = payload.redoStack;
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
      if (parsed && Array.isArray(parsed.redoStack)) tmState.redoStack = parsed.redoStack.slice(-MAX_TM_HISTORY);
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
    cancelPendingTurnStages();
    tmState.history = [];
    tmState.redoStack = [];
    tmState.pendingReplay = null;
    const store = (typeof safeStorage !== 'undefined') ? safeStorage : (typeof localStorage !== 'undefined' ? localStorage : null);
    if (store) {
      try { store.removeItem(TIMEMACHINE_KEY); } catch (e) {}
    }
  }

  function captureWorldSnapshot() {
    const lim = getMemoryLimits();
    const memSnap = deepClone(ensureMemoryReport());
    const robotSnap = (typeof ROBOT !== 'undefined' && ROBOT) ? {
      pos: deepClone(ROBOT.pos || { x: 2, y: 0, z: 2 }),
      rotY: Number.isFinite(ROBOT.rotY) ? ROBOT.rotY : Math.PI,
      posture: ROBOT.posture || 'stand',
      emotion: ROBOT.emotion || 'normal',
      bulbEmotion: ROBOT.bulbEmotion || null,
      sleepTurnsLeft: Math.max(0, Math.floor(Number(ROBOT.sleepTurnsLeft) || 0)),
      isResting: Boolean(ROBOT.isResting),
      insideBuildingId: ROBOT.insideBuildingId || null,
      carriedChest: ROBOT.carriedChest ? deepClone(ROBOT.carriedChest) : null,
      sizeLevel: 'tiny',
      bodyType: 'slim1',
      rigType: ROBOT.rigType || 'box',
      traits: deepClone(ROBOT.traits || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }),
      hiddenParams: deepClone(ROBOT.hiddenParams || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }),
      failStreaks: deepClone(ROBOT.failStreaks || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }),
      failDebt: deepClone(ROBOT.failDebt || { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 }),
      diaryPages: deepClone(Array.isArray(ROBOT.diaryPages) ? ROBOT.diaryPages.slice(-lim.RECENT) : []),
      memoryReport: memSnap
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
    const lim = getMemoryLimits();

    if (typeof window.cancelGaugeRecoveryAnimation === 'function') window.cancelGaugeRecoveryAnimation();
    if (typeof window.hideRobotSpeechBubble === 'function') window.hideRobotSpeechBubble();
    if (typeof window.closeChestModal === 'function') window.closeChestModal();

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
      ROBOT.sizeLevel = 'tiny';
      ROBOT.bodyType = 'slim1';
      delete ROBOT.longTermMemory;
      const rep = ensureMemoryReport();
      if (!rep.recent.length && Array.isArray(ROBOT.diaryPages) && ROBOT.diaryPages.length) {
        rep.recent = ROBOT.diaryPages.slice(-lim.RECENT);
      }
      ROBOT.diaryPages = deepClone(rep.recent) || [];
      ST.shortTermMemory = deepClone(rep.recent) || [];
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

    if (typeof window.setDeferRangeVisual === 'function') window.setDeferRangeVisual(false);
    if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
    if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition(true);
    if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
    if (typeof cameraDirty !== 'undefined') cameraDirty = true;
    if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
    if (typeof window.updateReachableRangeVisual === 'function') window.updateReachableRangeVisual(true, true);
    if (typeof window.updateCommandAuditPanel === 'function') window.updateCommandAuditPanel();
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
    if (!ST.commEnabled) {
      cancelPendingTurnStages();
      resetRobotMotionOnStop();
    }
    if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
      SYS.ui.setTrueLoopState(
        ST.commEnabled ? 'idle' : 'error',
        ST.commEnabled
          ? '待機中：「⚡ 今すぐ考える」で1ターン進みます（思考宣言 → 演技・反映）'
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
    cancelPendingTurnStages();
    ST.shortTermMemory = [];
    ST.lastTurnWasMoving = false;
    ST.turnSequenceNo = 0;
    ST.lastTurnAudit.hasData = false;
    ST.lastTurnAudit.usageSummary = '';
    if (typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.diaryPages = [];
      ROBOT.memoryReport = { recent: [], important: [], outcomes: [] };
    }
    clearTimeMachine();
  }

  function getMotionDisplayName(emotionId) {
    if (emotionId === 'look_far') return '立って見わたす (look_far)';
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

  function resolveFinalMotion(aiEmotion, actionRes) {
    if (actionRes && (actionRes.stageClear || actionRes.gameClear)) return 'joy';
    if (actionRes && actionRes.isSleepingTurn) return 'sleep';
    if (actionRes && actionRes.gameOver) return 'sad';
    if (aiEmotion && aiEmotion !== 'normal' && typeof POSE_TABLE !== 'undefined' && POSE_TABLE[aiEmotion]) {
      return aiEmotion;
    }
    const hint = String((actionRes && actionRes.motionHint) || '');
    const hintToPose = {
      dig: 'swing_v', place: 'pickup', pickup: 'pickup', carry: 'carry',
      eat: 'pickup', drink: 'pickup',
      push: 'push', throw: 'swing_h', play: 'fun', look: 'peek', look_far: 'look_far',
      jump: 'joy', swim: 'swing_h', dive: 'swing_h',
      scramble_climb: 'struggle', struggle: 'struggle', blocked: 'anger',
      joy: 'joy', surprise: 'surprise', sleep: 'sleep', rest: 'normal'
    };
    const mapped = hintToPose[hint] || 'normal';
    if (mapped === 'look_far') return 'look_far';
    return (typeof POSE_TABLE !== 'undefined' && POSE_TABLE[mapped]) ? mapped : 'normal';
  }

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

  function recordTurnMemoryReport(actionText, actionRes) {
    const lim = getMemoryLimits();
    const rep = ensureMemoryReport();
    const nowTimeStr = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
    const act = String(actionText || '').trim();
    const resText = String((actionRes && actionRes.physicalResult) || '').trim();
    const isOk = Boolean(actionRes && actionRes.ok);

    if (resText) {
      const lastRecent = rep.recent[rep.recent.length - 1];
      if (!isOk && lastRecent && lastRecent.actionText === act && lastRecent.resultText === resText) {
        lastRecent.turn = ST.turnSequenceNo;
        lastRecent.time = nowTimeStr;
        lastRecent.repeatCount = (Number(lastRecent.repeatCount) || 1) + 1;
      } else {
        rep.recent.push({
          turn: ST.turnSequenceNo,
          time: nowTimeStr,
          actionText: act,
          resultText: resText,
          repeatCount: 1
        });
      }
      while (rep.recent.length > lim.RECENT) rep.recent.shift();
    }

    const impMemo = String((actionRes && actionRes.importantMemo) || '').trim();
    if (impMemo) {
      const dupIdx = rep.important.findIndex(e => String((e && (e.text || e.resultText)) || e || '') === impMemo);
      if (dupIdx >= 0) rep.important.splice(dupIdx, 1);
      rep.important.push({
        turn: ST.turnSequenceNo,
        time: nowTimeStr,
        text: impMemo
      });
      while (rep.important.length > lim.IMPORTANT) rep.important.shift();
    }

    const outMemo = String((actionRes && actionRes.outcomeMemo) || '').trim();
    if (outMemo) {
      const dupIdx = rep.outcomes.findIndex(e => String((e && (e.text || e.resultText)) || e || '') === outMemo);
      if (dupIdx >= 0) rep.outcomes.splice(dupIdx, 1);
      rep.outcomes.push({
        turn: ST.turnSequenceNo,
        time: nowTimeStr,
        kind: 'success',
        text: outMemo,
        repeatCount: 1
      });
      while (rep.outcomes.length > lim.OUTCOMES) rep.outcomes.shift();
    } else if (!isOk && resText) {
      const failText = act ? `失敗：${act} → ${resText}` : `失敗：${resText}`;
      const lastOut = rep.outcomes[rep.outcomes.length - 1];
      if (lastOut && lastOut.kind === 'fail' && lastOut.text === failText) {
        lastOut.turn = ST.turnSequenceNo;
        lastOut.time = nowTimeStr;
        lastOut.repeatCount = (Number(lastOut.repeatCount) || 1) + 1;
      } else {
        const dupIdx = rep.outcomes.findIndex(e => e && e.kind === 'fail' && e.text === failText);
        if (dupIdx >= 0) rep.outcomes.splice(dupIdx, 1);
        rep.outcomes.push({
          turn: ST.turnSequenceNo,
          time: nowTimeStr,
          kind: 'fail',
          text: failText,
          repeatCount: 1
        });
      }
      while (rep.outcomes.length > lim.OUTCOMES) rep.outcomes.shift();
    }

    if (typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.diaryPages = deepClone(rep.recent) || [];
    }
    ST.shortTermMemory = deepClone(rep.recent) || [];
  }

  function handleStageClearIfNeeded(actionRes) {
    if (!actionRes || !(actionRes.stageClear || actionRes.gameClear)) return false;
    const AE = window.ActionEngine;
    const clearedStage = Math.max(1, Math.floor(Number(actionRes.clearedStage || (AE && AE.state && AE.state.stage) || 1)));
    const nextStageNum = clearedStage + 1;
    const gemScore = Math.max(0, Math.floor(Number((AE && AE.state && AE.state.gemScore) || 0)));

    const msgEl = document.getElementById('message-box');
    const clearBanner = `🎉 ステージ${clearedStage}クリア！（宝石スコア：${gemScore}点）次のステージ（S${nextStageNum}）へ進みます…`;
    if (msgEl) msgEl.innerText = clearBanner;
    DIARY_LOGS.push(`🎉 ${GAME_DAY}日目：ステージ${clearedStage}クリア！（宝石スコア:${gemScore}点）`);
    if (typeof showToast === 'function') showToast(`🎉 ステージ${clearedStage}クリア！次へ進みます`);
    if (typeof window.showRobotSpeechBubble === 'function') {
      window.showRobotSpeechBubble(`🎉 ステージ${clearedStage}クリア！`, STAGE_CLEAR_DELAY_MS, { kind: 'event' });
    }
    if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
      SYS.ui.setTrueLoopState('step3', `🎉 ステージ${clearedStage}クリア！S${nextStageNum}を準備中…`);
    }

    const btn = document.getElementById('btn-action');
    if (btn) btn.disabled = true;

    const mySeq = turnRunSeq;
    if (stageClearTimerId) clearTimeout(stageClearTimerId);
    stageClearTimerId = setTimeout(() => {
      stageClearTimerId = null;
      if (mySeq !== turnRunSeq) {
        if (btn) btn.disabled = false;
        return;
      }
      let nextStage = nextStageNum;
      if (AE && typeof AE.handleStageClearAdvance === 'function') {
        nextStage = AE.handleStageClearAdvance(ROBOT, life) || nextStageNum;
      }
      if (typeof window.hideRobotSpeechBubble === 'function') window.hideRobotSpeechBubble();
      resetRobotMotionOnStop();
      if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
      if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition(true);
      if (typeof cameraDirty !== 'undefined') cameraDirty = true;
      if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
      if (typeof window.updateCommandAuditPanel === 'function') window.updateCommandAuditPanel();
      if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
      if (typeof saveWorldState === 'function') saveWorldState();

      const nowScore = Math.max(0, Math.floor(Number((AE && AE.state && AE.state.gemScore) || 0)));
      if (msgEl) msgEl.innerText = `🌱 ステージ${nextStage}スタート！（累計宝石スコア：${nowScore}点）`;
      if (typeof showToast === 'function') showToast(`🌱 ステージ${nextStage}スタート！`);
      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('idle', `🌱 ステージ${nextStage}開始：「⚡ 今すぐ考える」で1ターン進みます`);
      }
      if (btn) btn.disabled = false;
    }, STAGE_CLEAR_DELAY_MS);

    return true;
  }

  function handleGameOverIfNeeded(actionRes) {
    if (!actionRes || !actionRes.gameOver || actionRes.stageClear || actionRes.gameClear) return;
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
    if (msgEl) msgEl.innerText = `${reasonLabel}（当日経験がリセットされ、島中央へ戻ります）`;
    DIARY_LOGS.push(`💀 ${GAME_DAY}日目：${reasonLabel}`);
    if (typeof showToast === 'function') showToast(reasonLabel);

    const mySeq = turnRunSeq;
    if (gameOverTimerId) clearTimeout(gameOverTimerId);
    gameOverTimerId = setTimeout(() => {
      gameOverTimerId = null;
      if (mySeq !== turnRunSeq) return;
      if (AE && typeof AE.handleGameOverReset === 'function') AE.handleGameOverReset(ROBOT, life);
      resetRobotMotionOnStop();
      if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
      if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition(true);
      if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
      if (typeof window.updateCommandAuditPanel === 'function') window.updateCommandAuditPanel();
      if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
      if (typeof saveWorldState === 'function') saveWorldState();
    }, 2000);
  }

  function showStopMessage(title, detail) {
    const msgEl = document.getElementById('message-box');
    if (msgEl) msgEl.innerText = detail;
    if (typeof showToast === 'function') showToast(title);
  }

  function announceThoughtPhase(dec, modelId, isReplay = false) {
    const thoughtText = (dec && dec.thought) ? dec.thought : '……';
    const msgEl = document.getElementById('message-box');
    if (msgEl) msgEl.innerText = thoughtText;

    if (typeof window.showRobotSpeechBubble === 'function') {
      window.showRobotSpeechBubble(thoughtText, THOUGHT_PAUSE_MS + 1400, { kind: 'thought' });
    }

    if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
      const label = isReplay
        ? `■[再テスト] 思考を吹き出し宣言中… (${modelId || '-'})`
        : `② 思考を吹き出し宣言中… (${modelId || '-'}) → まもなく行動`;
      SYS.ui.setTrueLoopState('step2', label);
    }
  }

  function applySleepAutoTurn(beforeSnapshot, payload, isReplay = false, turnStartTs = Date.now()) {
    const AE = window.ActionEngine;
    const facingBefore = CAM.rotToShortDirName(ROBOT.rotY || 0);
    const beforeGauges = snapshotLifeGauges();

    const actionRes = (AE && typeof AE.stepSleepTurn === 'function')
      ? AE.stepSleepTurn(life)
      : null;

    if (!actionRes) return { ok: false, recoveryPromise: Promise.resolve(false) };

    advanceTurnClock();
    if (AE) AE.updateSixGaugesAndExp(life, actionRes);
    const afterGauges = snapshotLifeGauges();
    const shouldAnimateRecovery = hasAnyGaugeRise(beforeGauges, afterGauges) && typeof window.animateGaugeRecovery === 'function';

    const stillSleeping = Boolean(AE && AE.state && AE.state.sleepTurnsLeft > 0);
    const finalEmo = stillSleeping ? 'sleep' : 'normal';
    const keepEmotion = stillSleeping || Boolean(actionRes.gameOver);
    const thoughtText = stillSleeping
      ? `💤 すやすや眠っている…（あと${AE.state.sleepTurnsLeft}ターン・通信お休み中）`
      : '☀️ よく眠れた！目が覚めた！';

    recordTurnMemoryReport('眠る', actionRes);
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

    if (shouldAnimateRecovery && typeof window.setGaugeVisualOverride === 'function') {
      window.setGaugeVisualOverride(beforeGauges);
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
    if (typeof window.updateCommandAuditPanel === 'function') window.updateCommandAuditPanel();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    if (typeof saveWorldState === 'function') saveWorldState();

    const recoveryPromise = shouldAnimateRecovery
      ? window.animateGaugeRecovery(beforeGauges, afterGauges, { leadMs: 500, afterMs: 360 })
      : Promise.resolve(false);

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
      actionLabel: `${isReplay ? '■[再テスト] ' : ''}${actionRes.actionLabel}`,
      physicalResult: actionRes.physicalResult, error: '',
      usageSummary: ''
    };

    if (!isReplay && beforeSnapshot) {
      const afterSnapshot = captureWorldSnapshot();
      const auditLite = Object.assign({}, ST.lastTurnAudit, { beforeImageUrl: null, afterImageUrl: null });
      const trace = captureTurnTraceSummary(beforeSnapshot, afterSnapshot, turnStartTs);
      tmState.history.push({
        turnNo: ST.turnSequenceNo,
        day: beforeSnapshot.gameDay,
        timeStep: beforeSnapshot.timeStep,
        savedAt: auditNowTime,
        isSleepSkip: true,
        isZeroTurn: false,
        beforeSnapshot,
        afterSnapshot,
        decision: { action: 'sleep', dir: 'なし', n: 1, target: 'なし', emotion: 'normal', thought: thoughtText },
        resMeta: { modelId: '睡眠中（API通信スキップ）', raw: '-', usageSummary: '' },
        systemText: '',
        promptText: ST.lastTurnAudit.promptText,
        auditLite,
        trace
      });
      while (tmState.history.length > MAX_TM_HISTORY) tmState.history.shift();
      tmState.redoStack = [];
      tmState.pendingReplay = null;
      saveTimeMachineStore();
    }

    handleGameOverIfNeeded(actionRes);
    return { ok: true, turnNo: ST.turnSequenceNo, actionRes, recoveryPromise };
  }

  function applyDecisionToWorld(decInput, resMeta, payload, beforeSnapshot, isReplay = false, turnStartTs = Date.now()) {
    const isMovingBefore = Boolean(beforeSnapshot ? beforeSnapshot.lastTurnWasMoving : ST.lastTurnWasMoving);
    const facingBefore = CAM.rotToShortDirName(ROBOT.rotY || 0);
    const beforeGauges = snapshotLifeGauges();

    const dec = (SYS.input && typeof SYS.input.normalizeDecision === 'function')
      ? SYS.input.normalizeDecision(decInput)
      : Object.assign({ action: 'move', dir: '前', n: 1, target: 'なし', emotion: 'normal', thought: '……' }, decInput || {});

    const AE = window.ActionEngine;
    const actionRes = AE
      ? AE.executeAction({ action: dec.action, dir: dec.dir, n: dec.n, target: dec.target, lifeObj: life })
      : { ok: true, actionLabel: `🔄 ${dec.action}`, physicalResult: `${dec.action}を実行した` };

    const isZeroTurn = Boolean(actionRes && actionRes.isZeroTurnRecovery);
    if (!isZeroTurn) {
      advanceTurnClock();
    }

    if (AE) {
      AE.updateSixGaugesAndExp(life, actionRes);
      if (!window.TRAITS_SYSTEM_LOCKED) {
        AE.updateHiddenParamWithStreak(ROBOT, getHiddenFieldForAction(dec.action), Boolean(actionRes.ok));
      }
    }

    const afterGauges = snapshotLifeGauges();
    const shouldAnimateRecovery = hasAnyGaugeRise(beforeGauges, afterGauges) && typeof window.animateGaugeRecovery === 'function';

    const isStageClear = Boolean(actionRes && (actionRes.stageClear || actionRes.gameClear));
    const finalEmo = resolveFinalMotion(dec.emotion, actionRes);
    const isSleepingNow = Boolean(actionRes.isSleepingTurn && AE && AE.state && AE.state.sleepTurnsLeft > 0);
    const keepEmotion = isSleepingNow || Boolean(actionRes.gameOver) || isStageClear;
    const stepPath = Array.isArray(actionRes.stepPath) ? actionRes.stepPath : [];
    const thoughtText = dec.thought || '……';

    const actJp = ACTION_JP_MAP[dec.action] || dec.action;
    const dirSuffix = (dec.dir && dec.dir !== 'なし' && ['move', 'dig', 'place', 'throw', 'push'].includes(dec.action))
      ? `(${dec.dir})` : '';
    recordTurnMemoryReport(`${actJp}${dirSuffix}`, actionRes);

    ST.lastTurnWasMoving = Boolean(actionRes.moved);
    DIARY_LOGS.push(`${isReplay ? '■' : (isZeroTurn ? '✨' : '📖')} ${GAME_DAY}日目：${actionRes.physicalResult}${isZeroTurn ? '（0ターン）' : ''}`);

    const msgEl = document.getElementById('message-box');
    const replayPrefix = isReplay ? '■[再テスト] ' : '';
    if (msgEl && !isStageClear) msgEl.innerText = thoughtText;

    if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function' && !isStageClear) {
      const zoneNote = (life && life.isZone) ? '🔥ゾーン突入中！' : '';
      const zeroNote = isZeroTurn ? '（0ターン回復）' : '';
      SYS.ui.setTrueLoopState(
        'step3',
        isReplay
          ? `■ 再テスト完了(${resMeta.modelId || '-'})${zeroNote}！${zoneNote}`
          : (shouldAnimateRecovery
            ? `③ 回復演出中(${resMeta.modelId || '-'})${zeroNote}…`
            : `③ 行動・反映完了(${resMeta.modelId || '-'})${zeroNote}！${zoneNote}`)
      );
    }

    const onArrivalEvents = () => {
      if (isStageClear) return;
      if (typeof window.showRobotSpeechBubble === 'function') {
        if (actionRes && actionRes.balloonDiscovered && actionRes.chestDiscovered) {
          window.showRobotSpeechBubble('🎈 気球発見! / 🧰 宝箱発見!', 3200, { kind: 'event' });
        } else if (actionRes && actionRes.balloonDiscovered) {
          window.showRobotSpeechBubble('🎈 気球発見!', 3200, { kind: 'event' });
        } else if (actionRes && actionRes.chestDiscovered) {
          window.showRobotSpeechBubble('🧰 宝箱発見!', 3200, { kind: 'event' });
        }
      }
      if (actionRes && actionRes.openChestAutoModal && typeof window.openChestModal === 'function') {
        window.openChestModal(actionRes.openChestAutoModal, { autoCloseMs: 3000 });
      }
      if (actionRes && actionRes.flashExchangeKey && typeof window.triggerExchangeFlash === 'function') {
        window.triggerExchangeFlash(actionRes.flashExchangeKey, 3000);
      }
      if (actionRes && actionRes.flashStorageItemId && typeof window.triggerStorageFlash === 'function') {
        window.triggerStorageFlash(actionRes.flashStorageItemId, 3000);
      }
    };

    if (shouldAnimateRecovery && typeof window.setGaugeVisualOverride === 'function') {
      window.setGaugeVisualOverride(beforeGauges);
    }

    if (typeof window.setDeferRangeVisual === 'function') {
      window.setDeferRangeVisual(stepPath.length > 0);
    }
    if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
    if (typeof window.playRobotTurnMotion === 'function') {
      window.playRobotTurnMotion({
        stepPath,
        finalEmotion: finalEmo,
        motionHint: actionRes.motionHint || 'normal',
        pointDiscovery: actionRes.pointDiscovery || null,
        holdMs: 5000,
        keepEmotion,
        onArrival: onArrivalEvents
      });
    } else {
      if (typeof window.setDeferRangeVisual === 'function') window.setDeferRangeVisual(false);
      ROBOT.emotion = finalEmo;
      ROBOT.bulbEmotion = null;
      if (typeof window.updateReachableRangeVisual === 'function') window.updateReachableRangeVisual(true, true);
      onArrivalEvents();
    }
    if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
    if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
    if (typeof cameraDirty !== 'undefined') cameraDirty = true;
    if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
    if (typeof window.updateCommandAuditPanel === 'function') window.updateCommandAuditPanel();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    if (typeof saveWorldState === 'function') saveWorldState();

    let recoveryPromise = Promise.resolve(false);
    if (shouldAnimateRecovery) {
      const zeroNote = isZeroTurn ? '（0ターン回復）' : '';
      const zoneNote = (life && life.isZone) ? '🔥ゾーン突入中！' : '';
      recoveryPromise = window.animateGaugeRecovery(beforeGauges, afterGauges, { leadMs: 600, afterMs: 400 })
        .then((completed) => {
          if (completed && SYS.ui && typeof SYS.ui.setTrueLoopState === 'function' && !isStageClear) {
            SYS.ui.setTrueLoopState(
              'step3',
              isReplay
                ? `■ 再テスト完了(${resMeta.modelId || '-'})${zeroNote}！${zoneNote}`
                : `③ 行動・回復完了(${resMeta.modelId || '-'})${zeroNote}！${zoneNote}`
            );
          }
          if (typeof window.updateCommandAuditPanel === 'function') window.updateCommandAuditPanel();
          return completed;
        });
    }

    const afterImageUrl = (CAM && typeof CAM.capturePanorama === 'function')
      ? CAM.capturePanorama({ useLogicalPos: true, hideHumanLabels: true, includeTopBottom: true, showLabels: true })
      : null;
    const facingAfter = CAM.rotToShortDirName(ROBOT.rotY || 0);
    const auditNowTime = new Date().toLocaleTimeString('ja-JP');
    const usageSummary = (resMeta && resMeta.usageSummary) ? String(resMeta.usageSummary) : '';

    ST.lastTurnAudit = {
      hasData: true, turnNo: ST.turnSequenceNo, time: auditNowTime,
      day: typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, mode: 'text',
      skippedSleep: false,
      isZeroTurn,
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
      physicalResult: actionRes.physicalResult, error: '',
      usageSummary
    };

    if (!isReplay && beforeSnapshot) {
      const afterSnapshot = captureWorldSnapshot();
      const auditLite = Object.assign({}, ST.lastTurnAudit, { beforeImageUrl: null, afterImageUrl: null });
      const trace = captureTurnTraceSummary(beforeSnapshot, afterSnapshot, turnStartTs);
      tmState.history.push({
        turnNo: ST.turnSequenceNo,
        day: beforeSnapshot.gameDay,
        timeStep: beforeSnapshot.timeStep,
        savedAt: auditNowTime,
        isSleepSkip: false,
        isZeroTurn,
        beforeSnapshot,
        afterSnapshot,
        decision: deepClone(dec),
        resMeta: { modelId: resMeta.modelId || '-', raw: resMeta.raw || JSON.stringify(dec), usageSummary },
        systemText: payload.systemText || '',
        promptText: payload.promptText || '',
        auditLite,
        trace
      });
      while (tmState.history.length > MAX_TM_HISTORY) tmState.history.shift();
      tmState.redoStack = [];
      tmState.pendingReplay = null;
      saveTimeMachineStore();
    }

    if (!handleStageClearIfNeeded(actionRes)) {
      handleGameOverIfNeeded(actionRes);
    }
    return { ok: true, turnNo: ST.turnSequenceNo, actionRes, recoveryPromise };
  }

  // ==========================================================================
  // 【② 5ターン統合原因追求報告書（1ボタンで全原因を追跡可能）】
  // ==========================================================================
  function extractPromptOptionLines(promptText) {
    if (!promptText) return [];
    const lines = String(promptText).split('\n');
    const idx = lines.findIndex(l => l.startsWith('[選択肢(5パターン)]'));
    if (idx < 0) return [];
    const out = [];
    for (let i = idx + 1; i < lines.length; i++) {
      if (!lines[i].startsWith('・')) break;
      out.push(lines[i]);
    }
    return out;
  }

  function buildIntegratedDebugReport() {
    const AE = window.ActionEngine;
    const nowStr = new Date().toLocaleTimeString('ja-JP');
    const out = [];

    out.push('================================================');
    out.push(`【5ターン統合・原因追求報告書】（出力:${nowStr} / 現在第${ST.turnSequenceNo || 0}T）`);
    out.push('================================================');

    out.push('');
    out.push(`--- [1] スマホ裏エラー自動捕獲 (${runtimeErrors.length}件) ---`);
    if (runtimeErrors.length === 0) {
      out.push('なし（未処理JSエラー・Promiseエラー未発生）');
    } else {
      runtimeErrors.slice(-8).forEach((er, idx) => {
        const repTag = (er.count && er.count > 1) ? ` ×${er.count}` : '';
        out.push(`${idx + 1}. [${er.time} / 第${er.turnNo}T / ${er.kind}] ${er.loc}${repTag}: ${er.msg}`);
        if (er.stack) out.push(`   stack: ${er.stack}`);
      });
    }

    if (ST.lastTurnAudit && ST.lastTurnAudit.error) {
      out.push(`※直近API通信エラー: ${String(ST.lastTurnAudit.error).replace(/\n/g, ' / ')}`);
    }

    out.push('');
    out.push('--- [2] 現在の状態 ＆ 1ターン実行可能コマンド監査 ---');
    if (AE && typeof AE.buildCommandAuditCopyText === 'function') {
      out.push(AE.buildCommandAuditCopyText());
    } else {
      out.push('(ActionEngine 未読込)');
    }

    out.push('');
    const hist = tmState.history.slice(-MAX_TM_HISTORY);
    out.push(`--- [3] タイムマシン直近${hist.length}ターン推移（古→新 / 最大${MAX_TM_HISTORY}T） ---`);
    if (!hist.length) {
      out.push('履歴なし（1ターン以上進めると自動で最大5ターン分記録されます）');
    } else {
      hist.forEach((entry, idx) => {
        const tr = entry.trace || {
          beforePos: formatCompactPosAndPlace(entry.beforeSnapshot),
          afterPos: formatCompactPosAndPlace(entry.afterSnapshot),
          beforeGauges: formatCompactGauges(entry.beforeSnapshot && entry.beforeSnapshot.life),
          afterGauges: formatCompactGauges(entry.afterSnapshot && entry.afterSnapshot.life),
          beforeBag: summarizeBagCompact(entry.beforeSnapshot && entry.beforeSnapshot.actionState && entry.beforeSnapshot.actionState.bag),
          afterBag: summarizeBagCompact(entry.afterSnapshot && entry.afterSnapshot.actionState && entry.afterSnapshot.actionState.bag),
          beforeGoal: (entry.beforeSnapshot && entry.beforeSnapshot.actionState && entry.beforeSnapshot.actionState.currentGoalTarget) || '未定',
          afterGoal: (entry.afterSnapshot && entry.afterSnapshot.actionState && entry.afterSnapshot.actionState.currentGoalTarget) || '未定',
          auditCounts: null,
          auditIssues: [],
          transferBar: '',
          turnErrors: []
        };
        const dec = entry.decision || {};
        const aud = entry.auditLite || {};
        const modelStr = (entry.resMeta && entry.resMeta.modelId) || aud.modelId || '-';
        const usageStr = (entry.resMeta && entry.resMeta.usageSummary) ? ` / ${entry.resMeta.usageSummary}` : '';
        const modeTag = entry.isSleepSkip ? '睡眠自動' : (entry.isZeroTurn ? '0ターン回復' : '通常');

        out.push(`[#${idx + 1}] 第${entry.turnNo}T（${entry.day}日目 ${entry.savedAt || ''} / ${modeTag} / ${modelStr}${usageStr}）`);
        out.push(`  位置: ${tr.beforePos} → ${tr.afterPos}`);
        out.push(`  ゲージ: ${tr.beforeGauges} → ${tr.afterGauges}`);
        if (tr.beforeBag !== tr.afterBag) {
          out.push(`  持ち物変化: ${tr.beforeBag} → ${tr.afterBag}`);
        }
        out.push(`  目標: ${tr.beforeGoal} → ${tr.afterGoal}`);
        out.push(`  AI判断: action:${dec.action || '-'} / dir:${dec.dir || '-'} / n:${dec.n ?? 1} / target:${dec.target || 'なし'} / goalTarget:${dec.goalTarget || 'なし'}`);
        out.push(`  思考枠: ${dec.thought || aud.thoughtText || '……'}`);
        out.push(`  物理結果: ${aud.physicalResult || aud.actionLabel || '-'}`);

        const optLines = extractPromptOptionLines(entry.promptText);
        if (optLines.length) {
          out.push(`  送信選択肢: ${optLines.join(' || ')}`);
        }
        if (tr.auditCounts) {
          out.push(`  実行後監査: 🟢${tr.auditCounts.green} 🟡${tr.auditCounts.yellow} 🔴${tr.auditCounts.red}`);
        }
        if (Array.isArray(tr.auditIssues) && tr.auditIssues.length) {
          out.push(`  監査指摘: ${tr.auditIssues.join(' / ')}`);
        }
        if (tr.transferBar) {
          out.push(`  入出庫検算: ${tr.transferBar}`);
        }
        if (Array.isArray(tr.turnErrors) && tr.turnErrors.length) {
          out.push(`  💥ターン内エラー: ${tr.turnErrors.join(' / ')}`);
        }
      });
    }

    out.push('================================================');
    return out.join('\n');
  }

  function getTimeMachineStatus() {
    const latest = tmState.history[tmState.history.length - 1] || null;
    const nextRedo = tmState.redoStack[tmState.redoStack.length - 1] || null;
    const rep = tmState.pendingReplay || latest || nextRedo;
    const formatEntry = (e) => {
      if (!e) return '';
      if (e.isSleepSkip) return `第${e.turnNo}T(睡眠)`;
      const act = (e.decision && e.decision.action) ? e.decision.action : '-';
      const dir = (e.decision && e.decision.dir && e.decision.dir !== 'なし') ? e.decision.dir : '';
      const zPrefix = e.isZeroTurn ? '0T:' : '';
      return `第${e.turnNo}T(${zPrefix}${act}${dir ? '/' + dir : ''})`;
    };
    return {
      historyCount: tmState.history.length,
      redoCount: tmState.redoStack.length,
      maxHistory: MAX_TM_HISTORY,
      canRewind: tmState.history.length > 0,
      canForward: tmState.redoStack.length > 0,
      hasReplay: Boolean(rep && rep.beforeSnapshot && rep.decision),
      latestLabel: formatEntry(latest),
      forwardLabel: formatEntry(nextRedo),
      replayLabel: formatEntry(rep)
    };
  }

  function rewindOneTurn() {
    cancelPendingTurnStages();
    if (!tmState.history.length) {
      return { ok: false, message: '戻せる控えターンがまだありません（1ターン進めると自動保存されます）' };
    }
    const entry = tmState.history.pop();
    if (!entry.afterSnapshot) {
      entry.afterSnapshot = captureWorldSnapshot();
    }

    const ok = restoreWorldSnapshot(entry.beforeSnapshot);
    if (!ok) {
      tmState.history.push(entry);
      return { ok: false, message: 'スナップショットの復元に失敗しました' };
    }

    tmState.redoStack.push(entry);
    while (tmState.redoStack.length > MAX_TM_HISTORY) tmState.redoStack.shift();
    tmState.pendingReplay = entry;
    saveTimeMachineStore();

    if (entry.auditLite) {
      ST.lastTurnAudit = Object.assign({}, ST.lastTurnAudit, entry.auditLite, { hasData: true });
    }

    const msgEl = document.getElementById('message-box');
    const actName = (entry.decision && entry.decision.action) ? entry.decision.action : '-';
    if (msgEl) msgEl.innerText = `◀ 第${entry.turnNo}ターン（${actName}）の開始前へ戻しました。通信レポートの ▶ で進めるか、■ で再テストできます。`;
    if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
      SYS.ui.setTrueLoopState('idle', `◀ 第${entry.turnNo}T開始前へ戻しました（戻${tmState.history.length} / 進${tmState.redoStack.length}）`);
    }
    return { ok: true, turnNo: entry.turnNo, message: `◀ 第${entry.turnNo}ターン開始前へ戻しました` };
  }

  function forwardOneTurn() {
    cancelPendingTurnStages();
    if (!tmState.redoStack.length) {
      return { ok: false, message: '進められるターンがありません（◀ で戻した分だけ進めます）' };
    }
    const entry = tmState.redoStack.pop();
    if (!entry.afterSnapshot) {
      tmState.redoStack.push(entry);
      return { ok: false, message: '進める先のスナップショットがありません' };
    }

    const ok = restoreWorldSnapshot(entry.afterSnapshot);
    if (!ok) {
      tmState.redoStack.push(entry);
      return { ok: false, message: 'スナップショットの復元に失敗しました' };
    }

    tmState.history.push(entry);
    while (tmState.history.length > MAX_TM_HISTORY) tmState.history.shift();
    tmState.pendingReplay = entry;
    saveTimeMachineStore();

    if (entry.auditLite) {
      ST.lastTurnAudit = Object.assign({}, ST.lastTurnAudit, entry.auditLite, { hasData: true });
    }

    const msgEl = document.getElementById('message-box');
    const actName = (entry.decision && entry.decision.action) ? entry.decision.action : '-';
    if (msgEl) msgEl.innerText = `▶ 第${entry.turnNo}ターン（${actName}）実行後の状態へ進みました。`;
    if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
      SYS.ui.setTrueLoopState('idle', `▶ 第${entry.turnNo}T後へ進みました（戻${tmState.history.length} / 進${tmState.redoStack.length}）`);
    }
    return { ok: true, turnNo: entry.turnNo, message: `▶ 第${entry.turnNo}ターン後へ進みました` };
  }

  function replayLastDecision() {
    cancelPendingTurnStages();
    const entry = tmState.pendingReplay
      || tmState.history[tmState.history.length - 1]
      || tmState.redoStack[tmState.redoStack.length - 1];
    if (!entry || !entry.beforeSnapshot || !entry.decision) {
      return { ok: false, message: '再テストできるターンがまだありません' };
    }

    restoreWorldSnapshot(entry.beforeSnapshot);
    const livePayload = buildPerceptionPayload('text', Boolean(entry.beforeSnapshot.lastTurnWasMoving));
    const replayPayload = Object.assign({}, livePayload, {
      systemText: entry.systemText || livePayload.systemText,
      promptText: entry.promptText || livePayload.promptText
    });

    const btn = document.getElementById('btn-action');
    const startTs = Date.now();

    if (entry.isSleepSkip) {
      if (btn) btn.disabled = true;
      const out = applySleepAutoTurn(entry.beforeSnapshot, replayPayload, true, startTs);
      Promise.resolve(out && out.recoveryPromise).finally(() => {
        if (btn && !pendingReplayTimerId && !stageClearTimerId && !isTurnBusy) btn.disabled = false;
      });
      return {
        ok: Boolean(out && out.ok),
        turnNo: entry.turnNo,
        message: `■ 第${entry.turnNo}ターン（睡眠）を再テストしました`
      };
    }

    const mySeq = ++turnRunSeq;
    const dec = (SYS.input && typeof SYS.input.normalizeDecision === 'function')
      ? SYS.input.normalizeDecision(deepClone(entry.decision))
      : deepClone(entry.decision);
    const resMeta = entry.resMeta || { modelId: '-', raw: JSON.stringify(dec), usageSummary: '' };
    if (btn) btn.disabled = true;

    announceThoughtPhase(dec, resMeta.modelId || '-', true);

    pendingReplayTimerId = setTimeout(() => {
      pendingReplayTimerId = null;
      if (mySeq !== turnRunSeq) {
        if (btn && !stageClearTimerId && !isTurnBusy) btn.disabled = false;
        return;
      }
      const res = applyDecisionToWorld(dec, resMeta, replayPayload, entry.beforeSnapshot, true, startTs);
      Promise.resolve(res && res.recoveryPromise).finally(() => {
        if (mySeq === turnRunSeq && btn && !stageClearTimerId && !isTurnBusy) btn.disabled = false;
      });
    }, THOUGHT_PAUSE_MS);

    return {
      ok: true,
      turnNo: entry.turnNo,
      message: `■ 第${entry.turnNo}ターン（${dec.action || '-'}）を再テスト中…`
    };
  }

  async function runTurn() {
    if (isTurnBusy || stageClearTimerId) return;
    if (!ST.commEnabled) {
      cancelPendingTurnStages();
      resetRobotMotionOnStop();
      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('error', '❌ 通信OFFのため輪っかが停止中（ダミー行動なし）');
      }
      showStopMessage('⏸️ 通信OFF（輪っか停止中）', '通信OFFのため停止しています。⚙️設定で通信ONにしてください。');
      return;
    }

    isTurnBusy = true;
    const mySeq = ++turnRunSeq;
    const turnStartTs = Date.now();
    const btn = document.getElementById('btn-action');
    if (btn) btn.disabled = true;

    try {
      const beforeSnapshot = captureWorldSnapshot();
      const isMovingBefore = Boolean(ST.lastTurnWasMoving);
      const facingBefore = CAM.rotToShortDirName(ROBOT.rotY || 0);
      const AE = window.ActionEngine;
      const VW = window.VoxelWorld;

      if (AE && AE.state && (AE.state.sleepTurnsLeft > 0)) {
        const curPos = (typeof AE.getRobotPos === 'function')
          ? AE.getRobotPos()
          : ((typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : { x: 2, y: 0, z: 2 });
        const curBld = (!AE.state.inWater && VW && typeof VW.getBuildingAt === 'function')
          ? VW.getBuildingAt(curPos.x, curPos.y, curPos.z)
          : null;
        if (!AE.state.inWater && curBld && curBld.canSleep) {
          const sleepPayload = buildPerceptionPayload('text', false);
          const sleepOut = applySleepAutoTurn(beforeSnapshot, sleepPayload, false, turnStartTs);
          if (sleepOut && sleepOut.ok) {
            if (sleepOut.recoveryPromise) await sleepOut.recoveryPromise;
            return;
          }
        }
        AE.state.sleepTurnsLeft = 0;
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.sleepTurnsLeft = 0;
        if (typeof AE.saveState === 'function') AE.saveState();
      }

      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('step1', '① 周囲・状態・選択肢・記憶レポートを整理中…');
      }

      const payload = buildPerceptionPayload('text', isMovingBefore);

      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('step2', '② Groq APIへ実通信中…');
      }

      const res = await API.requestDecision(payload);
      if (mySeq !== turnRunSeq) return;

      if (!res.ok) {
        if (AE && AE.state && beforeSnapshot && beforeSnapshot.actionState) {
          AE.state.discoveredBalloon = Boolean(beforeSnapshot.actionState.discoveredBalloon);
          AE.state.justDiscoveredBalloon = Boolean(beforeSnapshot.actionState.justDiscoveredBalloon);
          AE.state.discoveredChests = deepClone(beforeSnapshot.actionState.discoveredChests) || {};
          AE.state.justDiscoveredChest = deepClone(beforeSnapshot.actionState.justDiscoveredChest) || null;
        }
        resetRobotMotionOnStop();

        const errUi = formatCommErrorForUser(res.reason, res.lastModelId || '');

        ST.lastTurnAudit = {
          hasData: true, turnNo: ST.turnSequenceNo + 1, time: new Date().toLocaleTimeString('ja-JP'),
          day: typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, mode: 'text',
          skippedSleep: false,
          isZeroTurn: false,
          isMovingBefore, isMovingAfter: isMovingBefore, modelId: res.lastModelId || '-',
          facingBefore, facingAfter: facingBefore,
          beforeImageUrl: payload.fpvImageUrl, afterImageUrl: payload.fpvImageUrl,
          systemText: payload.systemText || '', promptText: payload.promptText || '',
          rawResponse: res.lastRaw || '-', parsedJson: null,
          actionId: '-', dirName: '-', nVal: 1, targetVal: '-',
          emotionId: 'normal', motionLabel: getMotionDisplayName('normal'),
          thoughtText: '',
          actionLabel: errUi.isRateLimit ? '⏳ 利用上限(429)のため停止（回復なし）' : '❌ 通信エラーで輪っか停止（回復なし）',
          physicalResult: errUi.isRateLimit ? 'API上限到達のため行動停止（別モデル切替で再開可）' : '通信失敗のため行動・回復ともに停止',
          error: errUi.auditErrorText,
          usageSummary: res.usageSummary || ''
        };
        if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
          SYS.ui.setTrueLoopState('error', errUi.loopBarText);
        }
        showStopMessage(errUi.toastTitle, errUi.boxDetail);
        return;
      }

      const normalizedDec = (SYS.input && typeof SYS.input.normalizeDecision === 'function')
        ? SYS.input.normalizeDecision(res.data || {})
        : Object.assign({ action: 'move', dir: '前', n: 1, target: 'なし', emotion: 'normal', thought: '……' }, res.data || {});

      announceThoughtPhase(normalizedDec, res.modelId || '-', false);

      await sleepMs(THOUGHT_PAUSE_MS);
      if (mySeq !== turnRunSeq || !ST.commEnabled) return;

      const turnOut = applyDecisionToWorld(
        normalizedDec,
        { modelId: res.modelId || '-', raw: res.raw || '-', usageSummary: res.usageSummary || '' },
        payload,
        beforeSnapshot,
        false,
        turnStartTs
      );
      if (turnOut && turnOut.recoveryPromise) {
        await turnOut.recoveryPromise;
      }
    } catch (unhandledTurnErr) {
      recordRuntimeError(
        'runTurn',
        unhandledTurnErr && unhandledTurnErr.message ? unhandledTurnErr.message : String(unhandledTurnErr),
        'ai_core.js',
        0,
        0,
        unhandledTurnErr && unhandledTurnErr.stack ? unhandledTurnErr.stack : ''
      );
      showStopMessage('💥 ターン実行中にエラー発生', '処理中にエラーが発生しました。📋の「5ターン統合報告書をコピペ」で原因を確認できます。');
    } finally {
      isTurnBusy = false;
      setTimeout(() => {
        if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
        if (btn && !pendingReplayTimerId && !stageClearTimerId) btn.disabled = false;
      }, 220);
    }
  }

  loadTimeMachineStore();

  window.executeTurn = runTurn;
  if (typeof executeTurn !== 'undefined') executeTurn = runTurn;
  const actionBtn = document.getElementById('btn-action');
  if (actionBtn) actionBtn.onclick = () => window.executeTurn();
  window.toggleAiCommSwitch = setEnabled;
  window.buildIntegratedDebugReport = buildIntegratedDebugReport;

  const coreApi = Object.freeze({
    version: '10.6-error-hook-5turn-report',
    isEnabled, setEnabled, getVisionMode, setVisionMode, isMovingVision,
    resetPhysicalHistory,
    getTimeMachineStatus,
    rewindOneTurn,
    forwardOneTurn,
    replayLastDecision,
    clearTimeMachine,
    buildIntegratedDebugReport,
    getCapturedRuntimeErrors: () => runtimeErrors.slice(),
    clearCapturedRuntimeErrors: () => window.clearCapturedRuntimeErrors(),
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
    getTimeMachineStatus, rewindOneTurn, forwardOneTurn, replayLastDecision, clearTimeMachine,
    buildIntegratedDebugReport
  };
})();
