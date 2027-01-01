// ============================================================================
// 【新土台 4/4：ai_core.js（#2 429日本語案内・#3 look_far連動・#6 コマンド監査同期 反映版）】
// ・1回の「⚡ 今すぐ考える」内で以下を2段階分離して実行
//   第1段階：状況整理 → API通信 → 吹き出し＆コメント枠で思考宣言（数値・物理はまだ未反映）
//   第2段階：1.4秒後に物理実行・キャラ演技・6ゲージ・持ち物/保管庫・地形を反映
// ・#2 HTTP 429時にTPD/TPM上限・回復目安時間・別モデル切替を日本語で案内
// ・#3 motionHint:'look_far'（立ったままキョロキョロ）と近距離'look'（のぞき込む）を連動
// ・#6 ターン確定・復元・タイムマシン操作後にコマンド監査パネルを自動更新
// ・回復アイテム0ターン化・全回復じりじりUP演出・タイムマシン・記憶レポート10件を維持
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
  const THOUGHT_PAUSE_MS = 1400; // 第1段階（吹き出し宣言）→ 第2段階（演技・物理反映）の間
  const STAGE_CLEAR_DELAY_MS = 2200; // 底抜け落下アニメーション後に次ステージへ切り替える待機時間
  const GAUGE_KEYS = ['health', 'thirst', 'hunger', 'energy', 'fulfillment'];
  const tmState = { history: [], redoStack: [], pendingReplay: null };

  let turnRunSeq = 0;
  let activeTurnSeq = 0;
  let isTurnBusy = false;
  let thoughtPauseTimerId = null;
  let thoughtPauseResolve = null;
  let buttonUnlockTimerId = null;
  let pendingReplayTimerId = null;
  let stageClearTimerId = null;
  let gameOverTimerId = null;

  const ACTION_JP_MAP = {
    move: '移動', point: '確認', interact: '調べる・使う', dig: '掘る', place: '置く',
    pickup: '拾う', eat: '食べる', drink: '飲む', posture: '姿勢',
    throw: '投げる', push: '押す', play: '遊ぶ', rest: '休憩', sleep: '眠る', craft: '工作', build: '建築'
  };
  const VALID_ACTION_SET = new Set(Object.keys(ACTION_JP_MAP));

  function sleepInterruptible(ms, mySeq) {
    const delay = Math.max(0, Number(ms) || 0);
    if (delay === 0 || mySeq !== turnRunSeq) return Promise.resolve(mySeq === turnRunSeq);
    return new Promise(resolve => {
      if (thoughtPauseTimerId) {
        clearTimeout(thoughtPauseTimerId);
        thoughtPauseTimerId = null;
      }
      if (thoughtPauseResolve) {
        const prev = thoughtPauseResolve;
        thoughtPauseResolve = null;
        prev(false);
      }
      thoughtPauseResolve = resolve;
      thoughtPauseTimerId = setTimeout(() => {
        thoughtPauseTimerId = null;
        const done = thoughtPauseResolve;
        thoughtPauseResolve = null;
        if (done) done(mySeq === turnRunSeq);
      }, delay);
    });
  }

  function isActionLocked() {
    return Boolean(isTurnBusy || pendingReplayTimerId || stageClearTimerId || gameOverTimerId || isObserveCloseupActiveSafe());
  }

  // 観察アップ演出（3秒）中は操作ボタンをロックし、将来の自動再生でもこの状態を参照して待てるようにする
  function isObserveCloseupActiveSafe() {
    return Boolean(typeof window.isObserveCloseupActive === 'function' && window.isObserveCloseupActive());
  }

  // 演出の終了／タップスキップ時に world.js から呼ばれ、ロックを即解除する
  window.refreshActionLockAfterObserve = function() {
    const locked = isActionLocked();
    const btn = document.getElementById('btn-action');
    if (btn && !locked) btn.disabled = false;
    notifyTurnBusyState(locked);
  };

  // 食べた/飲んだ品の推定：持ち物の個数が減った最初のID（湧き水など持ち物が減らない場合は空＝行動種別から推定）
  function inferConsumedItemId(before, after) {
    const count = (slots) => {
      const m = {};
      (Array.isArray(slots) ? slots : []).forEach(sl => {
        if (!sl) return;
        const id = (typeof sl === 'string') ? sl : String(sl.id || '');
        if (!id) return;
        m[id] = (m[id] || 0) + ((typeof sl === 'object' && Number.isFinite(sl.count)) ? sl.count : 1);
      });
      return m;
    };
    const b = count(before), a = count(after);
    for (const id of Object.keys(b)) if ((a[id] || 0) < b[id]) return id;
    return '';
  }

  function notifyTurnBusyState(lockedOverride) {
    const locked = (lockedOverride !== undefined) ? Boolean(lockedOverride) : isActionLocked();
    if (typeof window.syncHumanControlButtonsLock === 'function') {
      try { window.syncHumanControlButtonsLock(locked); } catch (e) {}
    }
  }

  function scheduleActionButtonUnlock(mySeq, delayMs = 220) {
    if (buttonUnlockTimerId) {
      clearTimeout(buttonUnlockTimerId);
      buttonUnlockTimerId = null;
    }
    const btn = document.getElementById('btn-action');
    const unlock = () => {
      if (mySeq !== turnRunSeq) return;
      if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
      const locked = isActionLocked();
      if (btn && !locked) btn.disabled = false;
      notifyTurnBusyState(locked);
    };
    if (delayMs <= 0) {
      unlock();
      return;
    }
    buttonUnlockTimerId = setTimeout(() => {
      buttonUnlockTimerId = null;
      unlock();
    }, delayMs);
  }

  function syncWorld(opts) {
    if (typeof window.syncWorldAfterMutation === 'function') {
      return window.syncWorldAfterMutation(opts);
    }
    const o = (opts && typeof opts === 'object') ? opts : {};
    if (o.rebuildTerrain && typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
    if (o.syncRobot && typeof syncRobot3DPosition === 'function') {
      if (o.immediateRobot) syncRobot3DPosition(true);
      else syncRobot3DPosition();
    }
    if (o.syncBulb && typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
    if (o.markCameraDirty) {
      if (typeof window.markCameraDirty === 'function') window.markCameraDirty();
      else if (typeof cameraDirty !== 'undefined') cameraDirty = true;
    }
    if (o.updateUI !== false && typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
    if (o.updateRange && typeof window.updateReachableRangeVisual === 'function') window.updateReachableRangeVisual(true, true);
    if (o.updateAudit !== false && typeof window.updateCommandAuditPanel === 'function') window.updateCommandAuditPanel();
    if (o.syncBag !== false && typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    if (o.updateDebugPad && typeof window.updateDebugManualPadStatus === 'function') window.updateDebugManualPadStatus();
    if (o.save !== false && typeof saveWorldState === 'function') saveWorldState();
    return null;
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

  // #2 HTTP 429等の通信エラーを日本語の分かりやすい案内へ整形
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

  function cancelPendingTurnStages(reason = '操作中断') {
    turnRunSeq++;
    activeTurnSeq = 0;
    isTurnBusy = false;
    if (API && typeof API.abortActiveRequest === 'function') {
      API.abortActiveRequest(reason);
    }
    if (thoughtPauseTimerId) {
      clearTimeout(thoughtPauseTimerId);
      thoughtPauseTimerId = null;
    }
    if (thoughtPauseResolve) {
      const done = thoughtPauseResolve;
      thoughtPauseResolve = null;
      done(false);
    }
    if (buttonUnlockTimerId) {
      clearTimeout(buttonUnlockTimerId);
      buttonUnlockTimerId = null;
    }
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
    if (typeof window.cancelBagAcquireModalAnimation === 'function') {
      window.cancelBagAcquireModalAnimation(true);
    }
    if (typeof window.setDeferRangeVisual === 'function') {
      window.setDeferRangeVisual(false);
    }
    if (typeof window.hideRobotSpeechBubble === 'function') {
      window.hideRobotSpeechBubble();
    }
    if (typeof window.stopHumanAutoSleep === 'function') {
      try { window.stopHumanAutoSleep(reason); } catch (e) {}
    }
    const btn = document.getElementById('btn-action');
    if (btn) btn.disabled = false;
    notifyTurnBusyState(false);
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

  function ensureLongTermMemo() {
    if (typeof ROBOT === 'undefined' || !ROBOT) return [];
    const normalized = (typeof window.normalizeLongTermMemo === 'function')
      ? window.normalizeLongTermMemo(ROBOT.longTermMemo)
      : (Array.isArray(ROBOT.longTermMemo) ? ROBOT.longTermMemo.filter(x => typeof x === 'string' && x.trim()).slice(0, 5) : []);
    ROBOT.longTermMemo = normalized;
    return ROBOT.longTermMemo;
  }

  function areMemoLinesEqual(a, b) {
    const arrA = Array.isArray(a) ? a : [];
    const arrB = Array.isArray(b) ? b : [];
    if (arrA.length !== arrB.length) return false;
    for (let i = 0; i < arrA.length; i++) {
      if (arrA[i] !== arrB[i]) return false;
    }
    return true;
  }

  function getAiMemoryModeSafe() {
    return (typeof window.getAiMemoryMode === 'function' && window.getAiMemoryMode() === 'long_term')
      ? 'long_term'
      : 'rolling';
  }

  function saveTimeMachineStore() {
    const payload = {
      history: tmState.history.slice(-MAX_TM_HISTORY),
      redoStack: tmState.redoStack.slice(-MAX_TM_HISTORY),
      pendingReplay: tmState.pendingReplay || null
    };
    const store = (typeof safeStorage !== 'undefined') ? safeStorage : (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return false;
    const tryWrite = (data) => {
      try {
        const res = store.setItem(TIMEMACHINE_KEY, JSON.stringify(data), { skipRecovery: true });
        return res !== false;
      } catch (e) {
        return false;
      }
    };
    if (tryWrite(payload)) return true;
    while (payload.history.length > 0 || payload.redoStack.length > 0) {
      if (payload.history.length > 0) payload.history.shift();
      else if (payload.redoStack.length > 0) payload.redoStack.shift();
      if (payload.history.length === 0 && payload.redoStack.length === 0) {
        payload.pendingReplay = null;
      }
      if (tryWrite(payload)) {
        tmState.history = payload.history;
        tmState.redoStack = payload.redoStack;
        tmState.pendingReplay = payload.pendingReplay;
        return true;
      }
    }
    try { store.removeItem(TIMEMACHINE_KEY); } catch (e) {}
    tmState.history = [];
    tmState.redoStack = [];
    tmState.pendingReplay = null;
    return false;
  }

  function shrinkTimeMachineForQuota(targetKey) {
    if (targetKey === TIMEMACHINE_KEY) return false;
    const store = (typeof safeStorage !== 'undefined') ? safeStorage : (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return false;
    if (tmState.history.length > 1 || tmState.redoStack.length > 0) {
      tmState.history = tmState.history.slice(-1);
      tmState.redoStack = [];
      if (saveTimeMachineStore()) return true;
    }
    if (tmState.history.length > 0 || tmState.redoStack.length > 0 || tmState.pendingReplay || store.getItem(TIMEMACHINE_KEY) !== null) {
      tmState.history = [];
      tmState.redoStack = [];
      tmState.pendingReplay = null;
      try { store.removeItem(TIMEMACHINE_KEY); } catch (e) {}
      return true;
    }
    return false;
  }

  if (typeof safeStorage !== 'undefined' && typeof safeStorage.registerQuotaRecoveryHandler === 'function') {
    safeStorage.registerQuotaRecoveryHandler(shrinkTimeMachineForQuota);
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
    cancelPendingTurnStages('タイムマシン消去');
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
    const longMemoSnap = deepClone(ensureLongTermMemo()) || [];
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
      sizeLevel: (typeof window.getBodyPhysiqueState === 'function') ? window.getBodyPhysiqueState({ sizeLevel: ROBOT.sizeLevel }).sizeLevel : 'tiny',
      bodyType: (typeof window.getBodyPhysiqueState === 'function') ? window.getBodyPhysiqueState({ bodyType: ROBOT.bodyType }).bodyType : 'slim1',
      rigType: ROBOT.rigType || 'box',
      abilities: deepClone(typeof window.normalizeAbilityState === 'function' ? window.normalizeAbilityState(ROBOT.abilities) : (ROBOT.abilities || {})),
      diaryPages: deepClone(Array.isArray(ROBOT.diaryPages) ? ROBOT.diaryPages.slice(-lim.RECENT) : []),
      memoryReport: memSnap,
      longTermMemo: longMemoSnap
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

    const curWind = (typeof window.getWindState === 'function') ? window.getWindState() : { tier: 1, dir: null };
    const curHazard = (typeof window.getHazardState === 'function') ? window.getHazardState() : null;
    const curWeathering = (typeof window.getLastWeatheringState === 'function') ? window.getLastWeatheringState() : null;
    return {
      gameDay: (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? GAME_DAY : 1,
      timeStep: (typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? TIME_STEP : 0,
      weather: (typeof window.getWeatherKey === 'function') ? window.getWeatherKey() : 'sunny',
      windTier: curWind.tier,
      windDir: curWind.dir,
      hazard: curHazard,
      lastWeathering: curWeathering,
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
    if (typeof window.cancelBagAcquireModalAnimation === 'function') window.cancelBagAcquireModalAnimation(true);
    if (typeof window.closeDetailModal === 'function') window.closeDetailModal();

    if (typeof GAME_DAY !== 'undefined' && Number.isFinite(snap.gameDay)) GAME_DAY = snap.gameDay;
    if (typeof TIME_STEP !== 'undefined' && Number.isFinite(snap.timeStep)) TIME_STEP = snap.timeStep;
    if (typeof window.setWeatherKey === 'function') window.setWeatherKey(snap.weather);
    if (typeof window.setWindState === 'function') window.setWindState(snap.windTier, snap.windDir);
    if (typeof window.setHazardState === 'function') window.setHazardState(snap.hazard);
    if (typeof window.setLastWeatheringState === 'function') window.setLastWeatheringState(snap.lastWeathering);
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
        if (k === 'longTermMemory' || k === 'traits' || k === 'hiddenParams' || k === 'failStreaks' || k === 'failDebt') return;
        ROBOT[k] = deepClone(snap.robot[k]);
      });
      delete ROBOT.traits;
      delete ROBOT.hiddenParams;
      delete ROBOT.failStreaks;
      delete ROBOT.failDebt;
      ROBOT.abilities = (typeof window.normalizeAbilityState === 'function')
        ? window.normalizeAbilityState(snap.robot.abilities)
        : deepClone(snap.robot.abilities || { hidden: { forage: 0, stamina: 0, craft: 0, recovery: 0 }, wish: { forage: 0, stamina: 0, craft: 0, recovery: 0 } });
      const restoredPhys = (typeof window.getBodyPhysiqueState === 'function')
        ? window.getBodyPhysiqueState({ sizeLevel: snap.robot.sizeLevel, bodyType: snap.robot.bodyType })
        : null;
      ROBOT.sizeLevel = restoredPhys ? restoredPhys.sizeLevel : 'tiny';
      ROBOT.bodyType = restoredPhys ? restoredPhys.bodyType : 'slim1';
      delete ROBOT.longTermMemory;
      const rep = ensureMemoryReport();
      if (!rep.recent.length && Array.isArray(ROBOT.diaryPages) && ROBOT.diaryPages.length) {
        rep.recent = ROBOT.diaryPages.slice(-lim.RECENT);
      }
      ROBOT.diaryPages = deepClone(rep.recent) || [];
      ST.shortTermMemory = deepClone(rep.recent) || [];
      ROBOT.longTermMemo = Array.isArray(snap.robot.longTermMemo)
        ? ensureLongTermMemo()
        : (ROBOT.longTermMemo = []);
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
    syncWorld({
      rebuildTerrain: true,
      syncRobot: true,
      immediateRobot: true,
      syncBulb: true,
      markCameraDirty: true,
      updateUI: true,
      updateRange: true,
      updateAudit: true,
      syncBag: true,
      save: true
    });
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
      cancelPendingTurnStages('通信OFF');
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
    cancelPendingTurnStages('履歴リセット');
    ST.shortTermMemory = [];
    ST.lastTurnWasMoving = false;
    ST.turnSequenceNo = 0;
    ST.lastTurnAudit.hasData = false;
    ST.lastTurnAudit.usageSummary = '';
    if (typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.diaryPages = [];
      ROBOT.memoryReport = { recent: [], important: [], outcomes: [] };
      ROBOT.longTermMemo = [];
      ROBOT.abilities = (typeof window.createZeroAbilityState === 'function')
        ? window.createZeroAbilityState()
        : { hidden: { forage: 0, stamina: 0, craft: 0, recovery: 0 }, wish: { forage: 0, stamina: 0, craft: 0, recovery: 0 } };
    }
    if (typeof window.setWeatherKey === 'function') window.setWeatherKey('sunny');
    if (typeof window.setWindState === 'function') window.setWindState(1, null);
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

  // #3 距離別モーション（look_far=立ってキョロキョロ / look=かがんでのぞき込む）
  // 初回成功リアクション（よじ登り・発見・ルール習得・アイテム使用の1回目）のみ joy を再生し、
  // 2回目以降の同じ成功では AI が emotion:'joy' を返しても通常モーション（play は fun）へ落とす
  function resolveFinalMotion(aiEmotion, actionRes) {
    if (actionRes && (actionRes.stageClear || actionRes.gameClear)) return 'joy';
    if (actionRes && actionRes.isSleepingTurn) return 'sleep';
    if (actionRes && actionRes.gameOver) return 'sad';
    if (actionRes && actionRes.firstSuccessReaction) return 'joy';

    const hint = String((actionRes && actionRes.motionHint) || '');
    const hintToPose = {
      dig: 'swing_v', place: 'pickup', pickup: 'pickup', carry: 'carry',
      eat: 'pickup', drink: 'pickup',
      push: 'push', throw: 'swing_h', play: 'fun', look: 'peek', look_far: 'look_far',
      jump: 'normal', swim: 'swing_h', dive: 'swing_h', fishing: 'swing_h',
      scramble_climb: 'normal', struggle: 'struggle', blocked: 'anger',
      joy: 'joy', surprise: 'surprise', sleep: 'sleep', rest: 'normal'
    };

    if (aiEmotion && aiEmotion !== 'normal' && aiEmotion !== 'joy' && typeof POSE_TABLE !== 'undefined' && POSE_TABLE[aiEmotion]) {
      return aiEmotion;
    }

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

  function advanceTurnClock(opts = null) {
    const clockOpts = (opts && typeof opts === 'object') ? opts : {};
    const isSleeping = Boolean(clockOpts.isSleeping);
    ST.turnSequenceNo++;
    const maxTurns = (typeof TURNS_PER_DAY !== 'undefined') ? TURNS_PER_DAY : 24;
    if (++TIME_STEP >= maxTurns) {
      const prevDay = Math.max(1, Math.floor(Number(GAME_DAY) || 1));
      TIME_STEP = 0;
      GAME_DAY++;
      let dailyRes = null;
      if (window.ActionEngine && typeof window.ActionEngine.runDailyWorldUpdate === 'function') {
        dailyRes = window.ActionEngine.runDailyWorldUpdate({
          day: GAME_DAY,
          prevDay,
          deltaDays: 1,
          source: 'turn'
        });
      } else {
        if (typeof window.rollWeatherForNewDay === 'function') {
          window.rollWeatherForNewDay(GAME_DAY);
        }
        if (typeof window.rollWindForNewDay === 'function') {
          window.rollWindForNewDay(GAME_DAY);
        }
        if (typeof life !== 'undefined' && life && typeof life.commitTodayExpToConfirmed === 'function') {
          life.commitTodayExpToConfirmed();
        }
      }
      const cal = (typeof getCalendarInfo === 'function') ? getCalendarInfo(GAME_DAY, TIME_STEP) : null;
      const wInf = (typeof window.getWeatherInfo === 'function') ? window.getWeatherInfo() : null;
      const wNote = (wInf && wInf.label) ? `（${wInf.icon}${wInf.label}）` : '';
      const dayTitle = cal ? `${cal.seasonIcon} ${cal.fullDateLabel}（${GAME_DAY}日目・${cal.age}歳）` : `🌅 ${GAME_DAY}日目`;
      DIARY_LOGS.push(`${dayTitle}の朝を迎えた${wNote}`);
      const expiredNotes = (dailyRes && Array.isArray(dailyRes.expiredNotes))
        ? dailyRes.expiredNotes
        : ((window.ActionEngine && typeof window.ActionEngine.expireTimedItemsOnNewDay === 'function')
          ? ((window.ActionEngine.expireTimedItemsOnNewDay(GAME_DAY) || {}).expiredNotes || [])
          : []);
      if (expiredNotes.length > 0) {
        expiredNotes.forEach(note => DIARY_LOGS.push(`⏳ ${note}`));
      }
      const decayNotes = (dailyRes && Array.isArray(dailyRes.decayNotes)) ? dailyRes.decayNotes : [];
      if (decayNotes.length > 0) {
        decayNotes.forEach(note => DIARY_LOGS.push(`🏚️ ${note}`));
      }
      const weatheringNotes = (dailyRes && Array.isArray(dailyRes.weatheringNotes)) ? dailyRes.weatheringNotes : [];
      if (weatheringNotes.length > 0) {
        weatheringNotes.forEach(note => DIARY_LOGS.push(`🍃 ${note}`));
      }
      const hazardNotes = (dailyRes && Array.isArray(dailyRes.hazardNotes)) ? dailyRes.hazardNotes : [];
      if (hazardNotes.length > 0) {
        hazardNotes.forEach(note => DIARY_LOGS.push(`🌋 ${note}`));
      }
      if (!dailyRes && window.ActionEngine && typeof window.ActionEngine.syncAllNatureObjects === 'function') {
        window.ActionEngine.syncAllNatureObjects();
      }
    }
    if (typeof window.advanceHazardTurn === 'function') {
      const hzStep = window.advanceHazardTurn({ day: GAME_DAY });
      const AE = window.ActionEngine;
      let hazardMutatedWorld = false;
      if (hzStep && hzStep.transition === 'omen_to_active' && AE && typeof AE.applyHazardImpactOnce === 'function') {
        const imp = AE.applyHazardImpactOnce(hzStep.current);
        if (imp && imp.applied) {
          if (Array.isArray(imp.notes)) imp.notes.forEach(note => DIARY_LOGS.push(`⚠️ ${note}`));
          if (imp.affectedStructures > 0 || imp.collapsedSoil > 0 || (imp.droppedItems && imp.droppedItems.length > 0)) {
            hazardMutatedWorld = true;
          }
        }
      } else if (hzStep && hzStep.transition === 'ended' && AE && typeof AE.applyHazardAftermathOnce === 'function') {
        const aft = AE.applyHazardAftermathOnce(hzStep.prev);
        if (aft && aft.applied) {
          if (Array.isArray(aft.notes)) aft.notes.forEach(note => DIARY_LOGS.push(`🌤️ ${note}`));
          if (aft.droppedItems && aft.droppedItems.length > 0) {
            hazardMutatedWorld = true;
          }
        }
      }
      if (hazardMutatedWorld && typeof rebuildTerrainAndItems === 'function') {
        rebuildTerrainAndItems();
      }
    }
    if (window.ActionEngine && typeof window.ActionEngine.stepEntitiesTurn === 'function') {
      window.ActionEngine.stepEntitiesTurn({
        day: (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? GAME_DAY : 1,
        timeStep: (typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? TIME_STEP : 0,
        isSleeping,
        isZeroTurn: false
      });
    }
  }

  // --- 記憶レポート10件（最近5・重要3・失敗/成功2）の自動振り分け ---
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

  // --- 底抜けステージクリア＆次ステージ移行 ---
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
      syncWorld({
        rebuildTerrain: true,
        syncRobot: true,
        immediateRobot: true,
        markCameraDirty: true,
        updateUI: true,
        updateAudit: true,
        syncBag: true,
        save: true
      });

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
    const expEnabled = (AE && typeof AE.isExpAndScoreEnabled === 'function')
      ? AE.isExpAndScoreEnabled()
      : Boolean(AE && AE.CONST && AE.CONST.EXP_AND_SCORE_ENABLED);
    const resetSuffix = expEnabled
      ? '（当日経験がリセットされ、島中央へ戻ります）'
      : '（島中央へ戻ります）';
    if (msgEl) msgEl.innerText = `${reasonLabel}${resetSuffix}`;
    DIARY_LOGS.push(`💀 ${GAME_DAY}日目：${reasonLabel}`);
    if (typeof showToast === 'function') showToast(reasonLabel);

    if (typeof window.stopHumanAutoSleep === 'function') {
      try { window.stopHumanAutoSleep('ゲームオーバー'); } catch (e) {}
    }

    const mySeq = turnRunSeq;
    const btn = document.getElementById('btn-action');
    if (btn) btn.disabled = true;
    if (gameOverTimerId) clearTimeout(gameOverTimerId);
    gameOverTimerId = setTimeout(() => {
      gameOverTimerId = null;
      if (mySeq !== turnRunSeq) {
        notifyTurnBusyState();
        return;
      }
      if (AE && typeof AE.handleGameOverReset === 'function') AE.handleGameOverReset(ROBOT, life);
      resetRobotMotionOnStop();
      syncWorld({
        rebuildTerrain: true,
        syncRobot: true,
        immediateRobot: true,
        updateUI: true,
        updateAudit: true,
        syncBag: true,
        save: true
      });
      if (btn && !isActionLocked()) btn.disabled = false;
      notifyTurnBusyState();
    }, 2000);
    notifyTurnBusyState(true);
  }

  function showStopMessage(title, detail) {
    const msgEl = document.getElementById('message-box');
    if (msgEl) msgEl.innerText = detail;
    if (typeof showToast === 'function') showToast(title);
  }

  // 第1段階：思考・行動意図の吹き出し宣言（物理・数値はまだ一切変更しない）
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

  function applySleepAutoTurn(beforeSnapshot, payload, isReplayOrOpts = false) {
    const sOpts = (typeof isReplayOrOpts === 'object' && isReplayOrOpts !== null)
      ? isReplayOrOpts
      : { isReplay: Boolean(isReplayOrOpts) };
    const isReplay = Boolean(sOpts.isReplay);
    const source = String(sOpts.source || ((typeof window.isHumanControlMode === 'function' && window.isHumanControlMode()) ? 'human' : 'ai'));
    const isHumanSleep = (source === 'human' || source === 'manual');
    const safePayload = (payload && typeof payload === 'object') ? payload : { fpvImageUrl: null };
    const AE = window.ActionEngine;
    const facingBefore = CAM.rotToShortDirName(ROBOT.rotY || 0);
    const beforeGauges = snapshotLifeGauges();

    const actionRes = (AE && typeof AE.stepSleepTurn === 'function')
      ? AE.stepSleepTurn(life)
      : null;

    if (!actionRes) return { ok: false, recoveryPromise: Promise.resolve(false) };

    const turnWeatherKey = (typeof window.getWeatherKey === 'function') ? window.getWeatherKey() : 'sunny';
    const turnWeatherInfo = (typeof window.getWeatherInfo === 'function') ? window.getWeatherInfo(turnWeatherKey) : { label: '晴れ' };
    const turnWeatherLabel = (turnWeatherInfo && turnWeatherInfo.label) ? turnWeatherInfo.label : '晴れ';
    const turnTimeStep = (typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? Math.max(0, Math.floor(TIME_STEP)) : 0;
    const turnCal = (typeof getCalendarInfo === 'function') ? getCalendarInfo(typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, turnTimeStep) : null;
    const turnWind = (typeof window.getWindState === 'function') ? window.getWindState() : { tier: 1, dir: null };
    const turnHazard = (typeof window.getHazardState === 'function') ? window.getHazardState() : null;
    const turnWeathering = (typeof window.getLastWeatheringState === 'function') ? window.getLastWeatheringState() : null;
    actionRes.turnWeather = turnWeatherKey;
    actionRes.turnTimeStep = turnTimeStep;
    actionRes.turnSeasonKey = (turnCal && turnCal.seasonKey) ? turnCal.seasonKey : 'spring';
    actionRes.turnWindTier = turnWind.tier;
    actionRes.turnWindDir = turnWind.dir;
    actionRes.turnHazard = turnHazard;
    actionRes.turnWeathering = turnWeathering;

    const dayBeforeSleepStep = (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? GAME_DAY : 1;
    advanceTurnClock({ isSleeping: true });
    const dayChangedDuringSleep = (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) && (GAME_DAY !== dayBeforeSleepStep);
    if (AE) AE.updateSixGaugesAndExp(life, actionRes);
    const afterGauges = snapshotLifeGauges();
    const shouldAnimateRecovery = hasAnyGaugeRise(beforeGauges, afterGauges) && typeof window.animateGaugeRecovery === 'function';

    const stillSleeping = Boolean(AE && AE.state && AE.state.sleepTurnsLeft > 0);
    const finalEmo = stillSleeping ? 'sleep' : 'normal';
    const keepEmotion = stillSleeping || Boolean(actionRes.gameOver);
    const thoughtText = stillSleeping
      ? (isHumanSleep
        ? `💤 すやすや眠っている…（あと${AE.state.sleepTurnsLeft}ターン）`
        : `💤 すやすや眠っている…（あと${AE.state.sleepTurnsLeft}ターン・通信お休み中）`)
      : '☀️ よく眠れた！目が覚めた！';

    recordTurnMemoryReport('眠る', actionRes);
    DIARY_LOGS.push(`${isReplay ? '🔁' : '💤'} ${GAME_DAY}日目：${actionRes.physicalResult}`);

    const msgEl = document.getElementById('message-box');
    if (msgEl) msgEl.innerText = thoughtText;

    if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
      SYS.ui.setTrueLoopState(
        'sleep',
        stillSleeping
          ? (isHumanSleep
            ? `💤 睡眠中（残り${AE.state.sleepTurnsLeft}ターン）`
            : `💤 睡眠中（API通信スキップ・残り${AE.state.sleepTurnsLeft}ターン）`)
          : (isHumanSleep
            ? '☀️ 睡眠完了（目が覚めました！）'
            : '☀️ 睡眠完了（次のターンからAPI通信を再開します）')
      );
    }

    if (shouldAnimateRecovery && typeof window.setGaugeVisualOverride === 'function') {
      window.setGaugeVisualOverride(beforeGauges);
    }

    if (dayChangedDuringSleep && typeof rebuildTerrainAndItems === 'function') {
      rebuildTerrainAndItems();
    } else if (typeof window.syncEntitiesVisual === 'function') {
      window.syncEntitiesVisual();
    }
    if (typeof window.playRobotTurnMotion === 'function') {
      window.playRobotTurnMotion({ stepPath: [], finalEmotion: finalEmo, holdMs: 5000, keepEmotion });
    } else {
      ROBOT.emotion = finalEmo;
      ROBOT.bulbEmotion = null;
    }
    syncWorld({
      rebuildTerrain: false,
      syncRobot: true,
      immediateRobot: false,
      syncBulb: true,
      markCameraDirty: true,
      updateUI: true,
      updateAudit: true,
      syncBag: true,
      save: true
    });

    const recoveryPromise = shouldAnimateRecovery
      ? window.animateGaugeRecovery(beforeGauges, afterGauges, { leadMs: 500, afterMs: 360 })
      : Promise.resolve(false);

    const afterImageUrl = (CAM && typeof CAM.capturePanorama === 'function')
      ? CAM.capturePanorama({ useLogicalPos: true, hideHumanLabels: true, includeTopBottom: true, showLabels: true })
      : null;
    const facingAfter = CAM.rotToShortDirName(ROBOT.rotY || 0);
    const auditNowTime = new Date().toLocaleTimeString('ja-JP');
    const sleepModelLabel = isHumanSleep ? '睡眠中（人間操作）' : '睡眠中（API通信スキップ）';
    const sleepPromptLabel = isHumanSleep ? '（人間操作モード：睡眠ターン進行）' : '（睡眠中のためAPI通信をスキップしました）';

    ST.lastTurnAudit = {
      hasData: true, turnNo: ST.turnSequenceNo, time: auditNowTime,
      day: typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, mode: 'text',
      weatherLabel: turnWeatherLabel,
      skippedSleep: true,
      isMovingBefore: false, isMovingAfter: false,
      modelId: sleepModelLabel,
      facingBefore, facingAfter,
      beforeImageUrl: safePayload.fpvImageUrl || null, afterImageUrl,
      systemText: '', promptText: sleepPromptLabel,
      rawResponse: '-', parsedJson: null,
      actionId: 'sleep', dirName: 'なし', nVal: 1, targetVal: '-',
      emotionId: finalEmo, motionLabel: getMotionDisplayName(finalEmo),
      thoughtText,
      actionLabel: `${isReplay ? '■[再テスト] ' : ''}${actionRes.actionLabel}`,
      physicalResult: actionRes.physicalResult, error: '',
      usageSummary: '',
      memoryMode: getAiMemoryModeSafe(),
      longTermMemoUpdated: false,
      longTermMemoLines: deepClone(ensureLongTermMemo()) || []
    };

    if (!isReplay && beforeSnapshot) {
      const afterSnapshot = captureWorldSnapshot();
      const auditLite = Object.assign({}, ST.lastTurnAudit, { beforeImageUrl: null, afterImageUrl: null });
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
        resMeta: { modelId: sleepModelLabel, raw: '-', usageSummary: '' },
        systemText: '',
        promptText: ST.lastTurnAudit.promptText,
        auditLite
      });
      while (tmState.history.length > MAX_TM_HISTORY) tmState.history.shift();
      tmState.redoStack = [];
      tmState.pendingReplay = null;
      saveTimeMachineStore();
    }

    handleGameOverIfNeeded(actionRes);
    if (!stillSleeping && typeof window.stopHumanAutoSleep === 'function') {
      try { window.stopHumanAutoSleep('起床完了'); } catch (e) {}
    }
    if (typeof window.syncHumanControlModeUI === 'function') {
      try { window.syncHumanControlModeUI(); } catch (e) {}
    }
    return { ok: true, turnNo: ST.turnSequenceNo, actionRes, recoveryPromise, skippedSleep: true, stillSleeping };
  }

  function normalizeDecisionSafe(decInput) {
    const raw = (decInput && typeof decInput === 'object') ? decInput : {};
    if (SYS.input && typeof SYS.input.normalizeDecision === 'function') {
      return SYS.input.normalizeDecision(raw);
    }
    return Object.assign(
      { action: 'posture', dir: 'なし', n: 1, target: '観察', emotion: 'normal', thought: '……', craft: null, build: null, hasMemoUpdate: false, memo: null },
      raw
    );
  }

  // 第2段階：物理実行・キャラ演技・ゲージ＆地形反映（0ターン回復＆じりじりUP演出対応）
  function applyDecisionToWorld(decInput, resMetaInput, payloadInput, beforeSnapshot, isReplayOrOpts = false) {
    const opts = (typeof isReplayOrOpts === 'object' && isReplayOrOpts !== null)
      ? isReplayOrOpts
      : { isReplay: Boolean(isReplayOrOpts) };
    const isReplay = Boolean(opts.isReplay);
    const recordDex = (opts.recordDex !== undefined) ? Boolean(opts.recordDex) : !isReplay;
    const recordTimeMachine = (opts.recordTimeMachine !== undefined) ? Boolean(opts.recordTimeMachine) : !isReplay;
    const resMeta = (resMetaInput && typeof resMetaInput === 'object')
      ? resMetaInput
      : { modelId: '-', raw: '', usageSummary: '' };
    const payload = (payloadInput && typeof payloadInput === 'object')
      ? payloadInput
      : { systemText: '', promptText: '', fpvImageUrl: null };

    const isMovingBefore = Boolean(beforeSnapshot ? beforeSnapshot.lastTurnWasMoving : ST.lastTurnWasMoving);
    const facingBefore = CAM.rotToShortDirName(ROBOT.rotY || 0);
    const beforeGauges = snapshotLifeGauges();
    const memoryMode = getAiMemoryModeSafe();
    const beforeLongTermMemo = deepClone(ensureLongTermMemo()) || [];

    const dec = normalizeDecisionSafe(decInput);

    const AE = window.ActionEngine;
    const beforeBagSlots = (typeof window.captureNormalizedBagSlots === 'function')
      ? window.captureNormalizedBagSlots()
      : null;
    const actionRes = AE
      ? AE.executeAction({ action: dec.action, dir: dec.dir, n: dec.n, target: dec.target, craft: dec.craft || null, build: dec.build || null, lifeObj: life })
      : { ok: true, actionLabel: `🔄 ${dec.action}`, physicalResult: `${dec.action}を実行した` };
    const afterBagSlots = (typeof window.captureNormalizedBagSlots === 'function')
      ? window.captureNormalizedBagSlots()
      : null;

    const isRepairTurn = Boolean(
      actionRes && (actionRes.buildActionKind === 'repair' || actionRes.craftActionKind === 'repair')
    );
    if (recordDex && !isReplay && !isRepairTurn && actionRes && actionRes.ok
        && (dec.action === 'craft' || dec.action === 'build')
        && typeof window.recordInventionToDex === 'function') {
      try {
        window.recordInventionToDex({
          action: dec.action,
          actionRes,
          day: (typeof GAME_DAY !== 'undefined') ? GAME_DAY : 1,
          timeStep: (typeof TIME_STEP !== 'undefined') ? TIME_STEP : 0
        });
      } catch (e) {}
    }

    const isZeroTurn = Boolean(actionRes && actionRes.isZeroTurnRecovery);
    const turnWeatherKey = (typeof window.getWeatherKey === 'function') ? window.getWeatherKey() : 'sunny';
    const turnWeatherInfo = (typeof window.getWeatherInfo === 'function') ? window.getWeatherInfo(turnWeatherKey) : { label: '晴れ' };
    const turnWeatherLabel = (turnWeatherInfo && turnWeatherInfo.label) ? turnWeatherInfo.label : '晴れ';
    const turnTimeStep = (typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? Math.max(0, Math.floor(TIME_STEP)) : 0;
    const turnCal = (typeof getCalendarInfo === 'function') ? getCalendarInfo(typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, turnTimeStep) : null;
    const turnWind = (typeof window.getWindState === 'function') ? window.getWindState() : { tier: 1, dir: null };
    const turnHazard = (typeof window.getHazardState === 'function') ? window.getHazardState() : null;
    const turnWeathering = (typeof window.getLastWeatheringState === 'function') ? window.getLastWeatheringState() : null;
    if (actionRes && typeof actionRes === 'object') {
      actionRes.turnWeather = turnWeatherKey;
      actionRes.turnTimeStep = turnTimeStep;
      actionRes.turnSeasonKey = (turnCal && turnCal.seasonKey) ? turnCal.seasonKey : 'spring';
      actionRes.turnWindTier = turnWind.tier;
      actionRes.turnWindDir = turnWind.dir;
      actionRes.turnHazard = turnHazard;
      actionRes.turnWeathering = turnWeathering;
    }
    if (!isZeroTurn) {
      advanceTurnClock();
    }

    if (AE) {
      AE.updateSixGaugesAndExp(life, actionRes);
      if (typeof AE.accumulateHiddenAbilityForAction === 'function') {
        AE.accumulateHiddenAbilityForAction(ROBOT, dec.action, actionRes);
      }
    }

    const afterGauges = snapshotLifeGauges();
    const shouldAnimateRecovery = hasAnyGaugeRise(beforeGauges, afterGauges) && typeof window.animateGaugeRecovery === 'function';

    const isStageClear = Boolean(actionRes && (actionRes.stageClear || actionRes.gameClear));
    const finalEmo = resolveFinalMotion(dec.emotion, actionRes);
    const isSleepingNow = Boolean(actionRes.isSleepingTurn && AE && AE.state && AE.state.sleepTurnsLeft > 0);
    const keepEmotion = isSleepingNow || Boolean(actionRes.gameOver) || isStageClear;
    const stepPath = Array.isArray(actionRes.stepPath) ? actionRes.stepPath : [];
    const isHumanSource = (opts.source === 'human' || opts.source === 'manual');
    const rawThought = String(dec.thought || '').trim();
    const thoughtText = (isHumanSource && (!rawThought || rawThought === '……'))
      ? String((actionRes && (actionRes.physicalResult || actionRes.actionLabel)) || '……')
      : (rawThought || '……');

    const actJp = ACTION_JP_MAP[dec.action] || dec.action;
    const dirSuffix = (dec.dir && dec.dir !== 'なし' && ['move', 'dig', 'place', 'throw', 'push', 'build'].includes(dec.action))
      ? `(${dec.dir})` : '';
    recordTurnMemoryReport(`${actJp}${dirSuffix}`, actionRes);

    let longTermMemoUpdated = false;
    const isValidActionForMemo = Boolean(
      dec && VALID_ACTION_SET.has(dec.action) && !(actionRes && actionRes.invalidAction)
    );
    if (memoryMode === 'long_term' && isValidActionForMemo && dec.hasMemoUpdate && Array.isArray(dec.memo)) {
      const nextMemo = (typeof window.normalizeLongTermMemo === 'function')
        ? window.normalizeLongTermMemo(dec.memo)
        : dec.memo.slice(0, 5);
      if (!areMemoLinesEqual(beforeLongTermMemo, nextMemo)) {
        if (typeof ROBOT !== 'undefined' && ROBOT) {
          ROBOT.longTermMemo = nextMemo;
        }
        longTermMemoUpdated = true;
      }
    }
    const afterLongTermMemo = deepClone(ensureLongTermMemo()) || [];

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
      if (actionRes && actionRes.ok && !actionRes.gameOver && !actionRes.openChestAutoModal
          && dec.action !== 'drink' && dec.action !== 'rest'
          && beforeBagSlots && afterBagSlots
          && typeof window.playBagAcquireModalAnimation === 'function') {
        window.playBagAcquireModalAnimation(beforeBagSlots, afterBagSlots, {
          craftedItemId: actionRes.craftedItemId || '',
          craftedItemName: actionRes.craftedItemName || ''
        });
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
        onArrival: onArrivalEvents,
        action: dec.action,
        ok: Boolean(actionRes && actionRes.ok),
        itemId: inferConsumedItemId(beforeBagSlots, afterBagSlots)
      });
    } else {
      if (typeof window.setDeferRangeVisual === 'function') window.setDeferRangeVisual(false);
      ROBOT.emotion = finalEmo;
      ROBOT.bulbEmotion = null;
      if (typeof window.updateReachableRangeVisual === 'function') window.updateReachableRangeVisual(true, true);
      onArrivalEvents();
    }
    syncWorld({
      rebuildTerrain: false,
      syncRobot: true,
      immediateRobot: false,
      syncBulb: true,
      markCameraDirty: true,
      updateUI: true,
      updateAudit: true,
      syncBag: true,
      save: true
    });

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
      weatherLabel: turnWeatherLabel,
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
      usageSummary,
      memoryMode,
      longTermMemoUpdated,
      longTermMemoLines: afterLongTermMemo
    };

    if (recordTimeMachine && !isReplay && beforeSnapshot) {
      const afterSnapshot = captureWorldSnapshot();
      const auditLite = Object.assign({}, ST.lastTurnAudit, { beforeImageUrl: null, afterImageUrl: null });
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
        auditLite
      });
      while (tmState.history.length > MAX_TM_HISTORY) tmState.history.shift();
      tmState.redoStack = [];
      tmState.pendingReplay = null;
      saveTimeMachineStore();
    }

    if (!handleStageClearIfNeeded(actionRes)) {
      handleGameOverIfNeeded(actionRes);
    }
    if (typeof window.syncHumanControlModeUI === 'function') {
      try { window.syncHumanControlModeUI(); } catch (e) {}
    }
    return { ok: true, turnNo: ST.turnSequenceNo, actionRes, recoveryPromise };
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

  // ◀ 1ターン戻す
  function rewindOneTurn() {
    cancelPendingTurnStages('タイムマシン戻し');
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

  // ▶ 1ターン進む
  function forwardOneTurn() {
    cancelPendingTurnStages('タイムマシン進み');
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

  // ■ 直前ターンを再テスト（方式Bの2段階演出＋回復じりじりUPでAPI消費なし再実行）
  function replayLastDecision() {
    cancelPendingTurnStages('再テスト開始');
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

    if (entry.isSleepSkip) {
      if (btn) btn.disabled = true;
      const out = applySleepAutoTurn(entry.beforeSnapshot, replayPayload, true);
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
    const dec = normalizeDecisionSafe(deepClone(entry.decision));
    const resMeta = entry.resMeta || { modelId: '-', raw: JSON.stringify(dec), usageSummary: '' };
    if (btn) btn.disabled = true;

    announceThoughtPhase(dec, resMeta.modelId || '-', true);

    pendingReplayTimerId = setTimeout(() => {
      pendingReplayTimerId = null;
      if (mySeq !== turnRunSeq) {
        if (btn && !stageClearTimerId && !isTurnBusy) btn.disabled = false;
        return;
      }
      const res = applyDecisionToWorld(dec, resMeta, replayPayload, entry.beforeSnapshot, true);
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

  // 睡眠中（sleepTurnsLeft > 0）の自動スキップ共通処理（AIモード・人間操作モード共通）
  async function tryRunSleepAutoTurnLocked(beforeSnapshot, opts = {}) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    const source = String(o.source || 'ai');
    const AE = window.ActionEngine;
    const VW = window.VoxelWorld;
    if (!AE || !AE.state || !(AE.state.sleepTurnsLeft > 0)) return null;

    const canContinue = (typeof AE.canContinueSleeping === 'function')
      ? AE.canContinueSleeping()
      : (() => {
          const curPos = (typeof AE.getRobotPos === 'function')
            ? AE.getRobotPos()
            : ((typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : { x: 2, y: 0, z: 2 });
          const curBld = (!AE.state.inWater && VW && typeof VW.getBuildingAt === 'function')
            ? VW.getBuildingAt(curPos.x, curPos.y, curPos.z)
            : null;
          return Boolean(!AE.state.inWater && curBld && curBld.canSleep);
        })();

    if (canContinue) {
      const sleepPayload = (source === 'ai')
        ? buildPerceptionPayload('text', false)
        : ((o.payload && typeof o.payload === 'object') ? o.payload : { systemText: '', promptText: '', fpvImageUrl: null });
      const sleepOut = applySleepAutoTurn(beforeSnapshot, sleepPayload, { isReplay: false, source });
      if (sleepOut && sleepOut.ok) {
        if (sleepOut.recoveryPromise) await sleepOut.recoveryPromise;
        return sleepOut;
      }
    }

    AE.state.sleepTurnsLeft = 0;
    if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.sleepTurnsLeft = 0;
    if (typeof AE.saveState === 'function') AE.saveState();
    if (typeof saveWorldState === 'function') saveWorldState();
    if (typeof window.stopHumanAutoSleep === 'function') {
      try { window.stopHumanAutoSleep('睡眠継続不可'); } catch (e) {}
    }
    if (typeof window.syncHumanControlModeUI === 'function') {
      try { window.syncHumanControlModeUI(); } catch (e) {}
    }
    return null;
  }

  // 排他ロック獲得済みの内部ターン確定コア（AIターン・AI未使用ターン共通）
  async function commitTurnDecisionLocked(decInput, opts, mySeq) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    const source = String(o.source || 'manual');
    const isAi = source === 'ai';
    const isReplay = Boolean(o.isReplay || source === 'replay');
    const skipThoughtPause = (o.skipThoughtPause !== undefined) ? Boolean(o.skipThoughtPause) : !isAi;
    const beforeSnapshot = o.beforeSnapshot || captureWorldSnapshot();
    const payload = (o.payload && typeof o.payload === 'object')
      ? o.payload
      : { systemText: '', promptText: '', fpvImageUrl: null };

    if (!isReplay && !isAi && window.ActionEngine && window.ActionEngine.state && window.ActionEngine.state.sleepTurnsLeft > 0) {
      const sleepHandled = await tryRunSleepAutoTurnLocked(beforeSnapshot, { source, payload });
      if (sleepHandled) return sleepHandled;
      if (mySeq !== turnRunSeq) {
        return { ok: false, aborted: true, reason: '睡眠ターン確定中に中断されました' };
      }
    }

    const normalizedDec = normalizeDecisionSafe(decInput);
    const defaultModelLabel = isAi
      ? '-'
      : (isReplay ? '再テスト' : (source === 'human' ? '人間操作（AI未使用）' : '手動操作（AI未使用）'));
    const resMeta = (o.resMeta && typeof o.resMeta === 'object')
      ? Object.assign({ modelId: defaultModelLabel, raw: JSON.stringify(normalizedDec), usageSummary: '' }, o.resMeta)
      : { modelId: defaultModelLabel, raw: JSON.stringify(normalizedDec), usageSummary: '' };

    if (!skipThoughtPause) {
      announceThoughtPhase(normalizedDec, resMeta.modelId || '-', isReplay);
      const stillValid = await sleepInterruptible(THOUGHT_PAUSE_MS, mySeq);
      if (!stillValid || mySeq !== turnRunSeq || (isAi && !ST.commEnabled)) {
        return { ok: false, aborted: true, reason: '思考宣言待ち中に中断されました' };
      }
    }

    if (mySeq !== turnRunSeq || (isAi && !ST.commEnabled)) {
      return { ok: false, aborted: true, reason: 'ターン確定前に中断されました' };
    }

    const turnOut = applyDecisionToWorld(
      normalizedDec,
      resMeta,
      payload,
      beforeSnapshot,
      {
        isReplay,
        source,
        recordTimeMachine: (o.recordTimeMachine !== undefined) ? Boolean(o.recordTimeMachine) : !isReplay,
        recordDex: (o.recordDex !== undefined) ? Boolean(o.recordDex) : !isReplay
      }
    );
    if (turnOut && turnOut.recoveryPromise) {
      await turnOut.recoveryPromise;
    }
    return turnOut;
  }

  // ゲーム実行層の共通入口（通信OFF・APIキー未設定でも1ターンを正式確定できる）
  async function executeTurnDecision(decisionInput, opts = {}) {
    if (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen()) {
      return { ok: false, blocked: true, reason: 'title_screen' };
    }
    if (isTurnBusy || stageClearTimerId || gameOverTimerId) {
      return {
        ok: false,
        busy: true,
        reason: gameOverTimerId ? 'ゲームオーバー復帰待ち中' : '別ターン実行中'
      };
    }
    if (typeof window.cancelBagAcquireModalAnimation === 'function') {
      window.cancelBagAcquireModalAnimation(true);
    }

    const o = (opts && typeof opts === 'object') ? opts : {};
    const mySeq = ++turnRunSeq;
    activeTurnSeq = mySeq;
    isTurnBusy = true;
    const btn = document.getElementById('btn-action');
    if (btn) btn.disabled = true;
    notifyTurnBusyState(true);

    try {
      return await commitTurnDecisionLocked(
        decisionInput,
        Object.assign({ source: 'manual', skipThoughtPause: true }, o),
        mySeq
      );
    } finally {
      if (activeTurnSeq === mySeq) {
        isTurnBusy = false;
        activeTurnSeq = 0;
        scheduleActionButtonUnlock(mySeq, o.unlockDelayMs !== undefined ? o.unlockDelayMs : 0);
      }
    }
  }

  async function runTurn() {
    if (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen()) {
      return { ok: false, blocked: true, reason: 'title_screen' };
    }
    if (isTurnBusy || stageClearTimerId || gameOverTimerId) return;
    if (typeof window.cancelBagAcquireModalAnimation === 'function') {
      window.cancelBagAcquireModalAnimation(true);
    }
    if (!ST.commEnabled) {
      cancelPendingTurnStages('通信OFF');
      resetRobotMotionOnStop();
      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('error', '❌ 通信OFFのため輪っかが停止中（ダミー行動なし）');
      }
      showStopMessage('⏸️ 通信OFF（輪っか停止中）', '通信OFFのため停止しています。⚙️設定で通信ONにしてください。');
      return;
    }

    const mySeq = ++turnRunSeq;
    activeTurnSeq = mySeq;
    isTurnBusy = true;
    const btn = document.getElementById('btn-action');
    if (btn) btn.disabled = true;
    notifyTurnBusyState(true);

    try {
      const beforeSnapshot = captureWorldSnapshot();
      const isMovingBefore = Boolean(ST.lastTurnWasMoving);
      const facingBefore = CAM.rotToShortDirName(ROBOT.rotY || 0);
      const AE = window.ActionEngine;

      if (AE && AE.state && (AE.state.sleepTurnsLeft > 0)) {
        const sleepHandled = await tryRunSleepAutoTurnLocked(beforeSnapshot, { source: 'ai' });
        if (sleepHandled) return;
      }

      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('step1', '① 周囲・状態・選択肢・記憶レポートを整理中…');
      }

      const payload = buildPerceptionPayload('text', isMovingBefore);

      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('step2', '② Groq APIへ実通信中…');
      }

      const res = await API.requestDecision(payload);
      if (mySeq !== turnRunSeq || (res && res.aborted) || !ST.commEnabled) return;

      if (!res || !res.ok) {
        if (AE && AE.state && beforeSnapshot && beforeSnapshot.actionState) {
          AE.state.discoveredBalloon = Boolean(beforeSnapshot.actionState.discoveredBalloon);
          AE.state.justDiscoveredBalloon = Boolean(beforeSnapshot.actionState.justDiscoveredBalloon);
          AE.state.discoveredChests = deepClone(beforeSnapshot.actionState.discoveredChests) || {};
          AE.state.justDiscoveredChest = deepClone(beforeSnapshot.actionState.justDiscoveredChest) || null;
          if (beforeSnapshot.actionState.firstSuccessReactions) {
            AE.state.firstSuccessReactions = deepClone(beforeSnapshot.actionState.firstSuccessReactions) || AE.state.firstSuccessReactions;
          }
        }
        resetRobotMotionOnStop();

        // #2 429等を日本語の分かりやすい案内へ変換して表示
        const errUi = formatCommErrorForUser(res ? res.reason : '通信エラー', (res && res.lastModelId) || '');

        ST.lastTurnAudit = {
          hasData: true, turnNo: ST.turnSequenceNo + 1, time: new Date().toLocaleTimeString('ja-JP'),
          day: typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, mode: 'text',
          skippedSleep: false,
          isZeroTurn: false,
          isMovingBefore, isMovingAfter: isMovingBefore, modelId: (res && res.lastModelId) || '-',
          facingBefore, facingAfter: facingBefore,
          beforeImageUrl: payload.fpvImageUrl, afterImageUrl: payload.fpvImageUrl,
          systemText: payload.systemText || '', promptText: payload.promptText || '',
          rawResponse: (res && res.lastRaw) || '-', parsedJson: null,
          actionId: '-', dirName: '-', nVal: 1, targetVal: '-',
          emotionId: 'normal', motionLabel: getMotionDisplayName('normal'),
          thoughtText: '',
          actionLabel: errUi.isRateLimit ? '⏳ 利用上限(429)のため停止（回復なし）' : '❌ 通信エラーで輪っか停止（回復なし）',
          physicalResult: errUi.isRateLimit ? 'API上限到達のため行動停止（別モデル切替で再開可）' : '通信失敗のため行動・回復ともに停止',
          error: errUi.auditErrorText,
          usageSummary: (res && res.usageSummary) || '',
          memoryMode: getAiMemoryModeSafe(),
          longTermMemoUpdated: false,
          longTermMemoLines: deepClone(ensureLongTermMemo()) || []
        };
        if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
          SYS.ui.setTrueLoopState('error', errUi.loopBarText);
        }
        showStopMessage(errUi.toastTitle, errUi.boxDetail);
        return;
      }

      await commitTurnDecisionLocked(
        res.data || {},
        {
          source: 'ai',
          skipThoughtPause: false,
          beforeSnapshot,
          payload,
          resMeta: { modelId: res.modelId || '-', raw: res.raw || '-', usageSummary: res.usageSummary || '' }
        },
        mySeq
      );
    } finally {
      if (activeTurnSeq === mySeq) {
        isTurnBusy = false;
        activeTurnSeq = 0;
        scheduleActionButtonUnlock(mySeq, 220);
      }
    }
  }

  loadTimeMachineStore();

  window.executeTurn = runTurn;
  if (typeof executeTurn !== 'undefined') executeTurn = runTurn;
  const actionBtn = document.getElementById('btn-action');
  if (actionBtn) actionBtn.onclick = () => window.executeTurn();
  window.toggleAiCommSwitch = setEnabled;

  const coreApi = Object.freeze({
    version: '10.7-human-mode-core',
    isEnabled, setEnabled, getVisionMode, setVisionMode, isMovingVision,
    isTurnBusy: () => isTurnBusy,
    isActionLocked,
    executeTurnDecision,
    cancelPendingTurnStages,
    abortActiveRequest: (reason) => (API && typeof API.abortActiveRequest === 'function') ? API.abortActiveRequest(reason) : false,
    resetPhysicalHistory,
    getTimeMachineStatus,
    rewindOneTurn,
    forwardOneTurn,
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
    executeTurnDecision, cancelPendingTurnStages,
    abortActiveRequest: (reason) => (API && typeof API.abortActiveRequest === 'function') ? API.abortActiveRequest(reason) : false,
    isTurnBusy: () => isTurnBusy,
    isActionLocked,
    resolveFinalMotion,
    getTimeMachineStatus, rewindOneTurn, forwardOneTurn, replayLastDecision, clearTimeMachine
  };
})();
