// ============================================================================
// 【新土台 8/9：ai_monitor_ui.js（#3入出庫検算連動・#8思考消費ログ表示対応）】
// ・自動思考ボタン(▶ 自動)および自動実行間隔を一時停止・暗転(AUTO_PLAY_LOCKED = true)
// ・輪っかビジュアライザーを「① 周囲・状態 ➡ ② 思考・宣言 ➡ ③ 演技・反映」へ統一
// ・#8 推論モデルのトークン・思考文字消費ログ(usageSummary)を画面＆コピペへ表示
// ・#3 入出庫バグチェックON時、通信レポート＆コピペへ直近の検算1行バーを連動表示
// ・タイムマシン操作「◀（戻す）」「■（再テスト）」「▶（進む）」・記憶バッジ・ピンチズームを維持
// ============================================================================
(function initAiMonitorUiModule() {
  const SYS = window.AI_SYS;
  if (!SYS || !SYS.state || !SYS.api || !SYS.core) return;

  const ST = SYS.state;
  const API = SYS.api;
  const CORE = SYS.core;

  // 自動思考機能の一時停止・暗転ロック
  const AUTO_PLAY_LOCKED = true;

  const AUTO_INTERVAL_KEY = 'ai_auto_interval_ms_v2';
  // 観察アップ演出（eat/drink/play 成功時の3秒全身アップ）ON/OFF。既定ON・'0' のときだけOFF
  const OBSERVE_CAM_KEY = 'ai_observe_cam_v1';
  function isObserveCloseupEnabled() {
    try {
      return !(typeof safeStorage !== 'undefined' && safeStorage.getItem(OBSERVE_CAM_KEY) === '0');
    } catch (e) { return true; }
  }
  function setObserveCloseupEnabled(on) {
    if (typeof safeStorage !== 'undefined') safeStorage.setItem(OBSERVE_CAM_KEY, on ? '1' : '0');
    if (!on && typeof window.endObserveCloseup === 'function') window.endObserveCloseup(false);
  }
  window.isObserveCloseupEnabled = isObserveCloseupEnabled;
  window.setObserveCloseupEnabled = setObserveCloseupEnabled;
  const AUTO_INTERVAL_OPTIONS = [
    { ms: 2500,  label: '① 2.5秒（高速・有料枠向け）' },
    { ms: 5000,  label: '② 5.0秒（標準・有料枠向け）' },
    { ms: 10000, label: '③ 10秒（やや遅め・軽負荷）' },
    { ms: 16000, label: '④ 16秒（無料枠・安定推奨）' },
    { ms: 25000, label: '⑤ 25秒（無料枠・超安全）' },
    { ms: 60000, label: '⑥ 60秒（通信節約・ゆっくり思考）' }
  ];

  let currentMonitorTab = 'before';
  const modalResetFns = [];

  let autoPlayEnabled = false;
  let autoTimerId = null;
  let autoBusy = false;

  function getMemoryReportCounts() {
    const lim = window.MEMORY_LIMITS || { RECENT: 5, IMPORTANT: 3, OUTCOMES: 2 };
    const maxTotal = (lim.RECENT || 5) + (lim.IMPORTANT || 3) + (lim.OUTCOMES || 2);
    if (typeof ROBOT === 'undefined' || !ROBOT) return { count: 0, maxTotal };
    const rep = ROBOT.memoryReport;
    if (rep && typeof rep === 'object') {
      const r = Array.isArray(rep.recent) ? Math.min(lim.RECENT, rep.recent.length) : 0;
      const i = Array.isArray(rep.important) ? Math.min(lim.IMPORTANT, rep.important.length) : 0;
      const o = Array.isArray(rep.outcomes) ? Math.min(lim.OUTCOMES, rep.outcomes.length) : 0;
      return { count: r + i + o, maxTotal };
    }
    const fallback = Array.isArray(ROBOT.diaryPages) ? Math.min(lim.RECENT, ROBOT.diaryPages.length) : 0;
    return { count: fallback, maxTotal };
  }

  function getActiveTransferAuditSafe() {
    if (typeof window.isTransferAuditDebugEnabled !== 'function' || !window.isTransferAuditDebugEnabled()) {
      return null;
    }
    const AE = window.ActionEngine;
    if (!AE || typeof AE.getLastTransferAudit !== 'function') return null;
    return AE.getLastTransferAudit() || null;
  }

  function getAutoIntervalMs() {
    const raw = (typeof safeStorage !== 'undefined') ? Number(safeStorage.getItem(AUTO_INTERVAL_KEY)) : 60000;
    const hit = AUTO_INTERVAL_OPTIONS.find(o => o.ms === raw);
    return hit ? hit.ms : 60000;
  }

  function isAnyBlockingModalOpen() {
    return Array.from(document.querySelectorAll('.modal-overlay')).some(el => {
      if (el.dataset && el.dataset.keepAuto === '1') return false;
      return el.classList.contains('active') || (el.style.display && el.style.display !== 'none');
    });
  }

  function syncDiaryNotebookPanel() {
    const oldBox = document.getElementById('diary-notebook-summary-box');
    if (oldBox && oldBox.parentNode) oldBox.parentNode.removeChild(oldBox);
  }

  function syncTimeMachineButtonsUI() {
    const st = (typeof CORE.getTimeMachineStatus === 'function')
      ? CORE.getTimeMachineStatus()
      : {
          historyCount: 0, redoCount: 0, maxHistory: 5,
          canRewind: false, canForward: false, hasReplay: false,
          latestLabel: '', forwardLabel: '', replayLabel: ''
        };

    const canRewind = Boolean(st.canRewind ?? (st.historyCount > 0));
    const canForward = Boolean(st.canForward ?? (st.redoCount > 0));
    const canReplay = Boolean(st.hasReplay);
    const redoCount = Number(st.redoCount) || 0;

    const monRewindBtn = document.getElementById('btn-mon-rewind-turn');
    if (monRewindBtn) {
      monRewindBtn.disabled = !canRewind;
      monRewindBtn.style.opacity = canRewind ? '1' : '0.4';
      monRewindBtn.style.cursor = canRewind ? 'pointer' : 'not-allowed';
      monRewindBtn.innerText = '◀';
      monRewindBtn.title = canRewind ? `1ターン戻す (${st.latestLabel})` : '戻せる控えなし';
    }

    const monReplayBtn = document.getElementById('btn-mon-replay-turn');
    if (monReplayBtn) {
      monReplayBtn.disabled = !canReplay;
      monReplayBtn.style.opacity = canReplay ? '1' : '0.4';
      monReplayBtn.style.cursor = canReplay ? 'pointer' : 'not-allowed';
      monReplayBtn.innerText = '■';
      monReplayBtn.title = canReplay ? `再テスト (${st.replayLabel || '直前ターン'})` : '再テスト対象なし';
    }

    const monForwardBtn = document.getElementById('btn-mon-forward-turn');
    if (monForwardBtn) {
      monForwardBtn.disabled = !canForward;
      monForwardBtn.style.opacity = canForward ? '1' : '0.4';
      monForwardBtn.style.cursor = canForward ? 'pointer' : 'not-allowed';
      monForwardBtn.innerText = '▶';
      monForwardBtn.title = canForward ? `1ターン進む (${st.forwardLabel})` : '進める控えなし';
    }

    const monHint = document.getElementById('mon-tm-hint');
    if (monHint) {
      if (canRewind || canForward || canReplay) {
        const repTxt = st.replayLabel ? ` ／ ■:${st.replayLabel}` : '';
        monHint.innerText = `◀戻:${st.historyCount}/${st.maxHistory}  ▶進:${redoCount}/${st.maxHistory}${repTxt}`;
      } else {
        monHint.innerText = `控え 0/${st.maxHistory}（1ターン実行ごとに自動保存）`;
      }
    }

    const setRewindBtn = document.getElementById('btn-settings-rewind-turn');
    if (setRewindBtn) {
      setRewindBtn.disabled = !canRewind;
      setRewindBtn.style.opacity = canRewind ? '1' : '0.45';
      setRewindBtn.style.cursor = canRewind ? 'pointer' : 'not-allowed';
      setRewindBtn.innerText = `◀ 戻す (${st.historyCount}/${st.maxHistory})`;
    }

    const setForwardBtn = document.getElementById('btn-settings-forward-turn');
    if (setForwardBtn) {
      setForwardBtn.disabled = !canForward;
      setForwardBtn.style.opacity = canForward ? '1' : '0.45';
      setForwardBtn.style.cursor = canForward ? 'pointer' : 'not-allowed';
      setForwardBtn.innerText = `▶ 進む (${redoCount}/${st.maxHistory})`;
    }
  }

  function handleRewindClick(fromSettings = false) {
    if (autoPlayEnabled) stopAutoPlay('◀ 巻き戻しのため自動思考を停止しました');
    if (typeof CORE.rewindOneTurn !== 'function') return;
    const res = CORE.rewindOneTurn();
    if (typeof showToast === 'function' && res && res.message) showToast(res.message);
    syncTimeMachineButtonsUI();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    if (typeof window.syncHumanControlModeUI === 'function') window.syncHumanControlModeUI();
    if (fromSettings) {
      if (res && res.ok && typeof closeModal === 'function') closeModal('modal-settings');
    } else {
      renderUnifiedMonitor('after');
    }
  }

  function handleForwardClick(fromSettings = false) {
    if (autoPlayEnabled) stopAutoPlay('▶ ターン移動のため自動思考を停止しました');
    if (typeof CORE.forwardOneTurn !== 'function') return;
    const res = CORE.forwardOneTurn();
    if (typeof showToast === 'function' && res && res.message) showToast(res.message);
    syncTimeMachineButtonsUI();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    if (typeof window.syncHumanControlModeUI === 'function') window.syncHumanControlModeUI();
    if (fromSettings) {
      if (res && res.ok && typeof closeModal === 'function') closeModal('modal-settings');
    } else {
      renderUnifiedMonitor('after');
    }
  }

  function handleReplayClick() {
    if (autoPlayEnabled) stopAutoPlay('■ 再テストのため自動思考を停止しました');
    if (typeof CORE.replayLastDecision !== 'function') return;
    closeVisionMonitor();
    const res = CORE.replayLastDecision();
    syncTimeMachineButtonsUI();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    if (typeof showToast === 'function' && res && res.message) showToast(res.message);
  }

  function injectTrueLoopVisualizer() {
    const bottomPanel = document.getElementById('bottom-panel');
    const msgBox = document.getElementById('message-box');
    if (!bottomPanel || !msgBox || document.getElementById('true-loop-visualizer')) return;

    const mc = getMemoryReportCounts();
    const wrap = document.createElement('div');
    wrap.id = 'true-loop-visualizer';
    wrap.style.cssText = 'background:#f0f9ff;border:1.5px solid #38bdf8;border-radius:10px;padding:5px 8px;display:flex;flex-direction:column;gap:4px;transition:all 0.25s;';
    wrap.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:3px;font-size:10px;font-weight:900;text-align:center;">
        <span id="loop-node-1" style="flex:1;background:#fff;border:1px solid #cbd5e1;border-radius:6px;padding:2px 3px;color:#334155;">① 周囲・状態</span>
        <span style="color:#64748b;">➡</span>
        <span id="loop-node-2" style="flex:1;background:#fff;border:1px solid #cbd5e1;border-radius:6px;padding:2px 3px;color:#334155;">② 思考・宣言</span>
        <span style="color:#64748b;">➡</span>
        <span id="loop-node-3" style="flex:1;background:#fff;border:1px solid #cbd5e1;border-radius:6px;padding:2px 3px;color:#334155;">③ 演技・反映</span>
        <span id="loop-diary-pill" style="background:#fef9c3;border:1px solid #facc15;color:#854d0e;border-radius:999px;padding:2px 6px;white-space:nowrap;">📝 ${mc.count}/${mc.maxTotal}件</span>
      </div>
      <div id="loop-detail-line" style="font-size:10px;font-weight:800;color:#0369a1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
        待機中：「⚡ 今すぐ考える」で1ターン進みます（思考宣言 → 演技・反映）
      </div>
    `;
    bottomPanel.insertBefore(wrap, msgBox);
  }

  function setTrueLoopState(mode, detailText = '') {
    injectTrueLoopVisualizer();
    const wrap = document.getElementById('true-loop-visualizer');
    const n1 = document.getElementById('loop-node-1');
    const n2 = document.getElementById('loop-node-2');
    const n3 = document.getElementById('loop-node-3');
    const line = document.getElementById('loop-detail-line');
    const pill = document.getElementById('loop-diary-pill');
    if (!wrap || !n1 || !n2 || !n3) return;

    const resetNode = (el) => { el.style.background = '#ffffff'; el.style.borderColor = '#cbd5e1'; el.style.color = '#334155'; };
    const setNodeOk = (el) => { el.style.background = '#dcfce7'; el.style.borderColor = '#22c55e'; el.style.color = '#166534'; };
    const setNodeActive = (el) => { el.style.background = '#dbeafe'; el.style.borderColor = '#3b82f6'; el.style.color = '#1e40af'; };
    const setNodeSleep = (el) => { el.style.background = '#e0e7ff'; el.style.borderColor = '#6366f1'; el.style.color = '#3730a3'; };
    const setNodeErr = (el) => { el.style.background = '#fee2e2'; el.style.borderColor = '#ef4444'; el.style.color = '#991b1b'; };

    resetNode(n1); resetNode(n2); resetNode(n3);
    wrap.style.background = '#f0f9ff';
    wrap.style.borderColor = '#38bdf8';
    if (line) line.style.color = '#0369a1';

    if (mode === 'step1') {
      setNodeActive(n1);
    } else if (mode === 'step2') {
      setNodeOk(n1); setNodeActive(n2);
    } else if (mode === 'step3') {
      wrap.style.background = '#f0fdf4';
      wrap.style.borderColor = '#22c55e';
      setNodeOk(n1); setNodeOk(n2); setNodeOk(n3);
      if (line) line.style.color = '#166534';
    } else if (mode === 'sleep') {
      wrap.style.background = '#eef2ff';
      wrap.style.borderColor = '#6366f1';
      setNodeSleep(n1); resetNode(n2); setNodeSleep(n3);
      if (line) line.style.color = '#3730a3';
    } else if (mode === 'error') {
      wrap.style.background = '#fef2f2';
      wrap.style.borderColor = '#ef4444';
      setNodeOk(n1); setNodeErr(n2);
      if (line) line.style.color = '#dc2626';
    }

    if (pill) {
      const mc = getMemoryReportCounts();
      const aeSt = (window.ActionEngine && window.ActionEngine.state) ? window.ActionEngine.state : null;
      const statusIcon = (aeSt && aeSt.sleepTurnsLeft > 0) ? '💤'
        : ((aeSt && aeSt.isResting) ? '🍵'
          : ((typeof life !== 'undefined' && life && life.isZone) ? '🔥' : ''));
      pill.innerText = `${statusIcon}📝 ${mc.count}/${mc.maxTotal}件`;
    }
    if (line && detailText) line.innerText = detailText;
    syncTimeMachineButtonsUI();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
  }

  function updateAutoPlayButtonUI() {
    const btn = document.getElementById('btn-auto-play');
    if (!btn) return;
    if (AUTO_PLAY_LOCKED) {
      btn.disabled = true;
      btn.innerText = '🔒 自動';
      btn.title = '自動思考は一時停止中です（「⚡ 今すぐ考える」で1ターンずつ確認できます）';
      btn.style.background = '#1e293b';
      btn.style.color = '#64748b';
      btn.style.borderColor = '#334155';
      btn.style.opacity = '0.58';
      btn.style.cursor = 'not-allowed';
      btn.style.boxShadow = 'none';
      btn.style.filter = 'grayscale(0.5)';
      return;
    }
    btn.disabled = false;
    btn.style.opacity = '1';
    btn.style.cursor = 'pointer';
    btn.style.filter = 'none';
    if (autoPlayEnabled) {
      btn.innerText = '⏹ 停止';
      btn.style.background = '#ef4444';
      btn.style.color = '#ffffff';
      btn.style.borderColor = '#dc2626';
    } else {
      btn.innerText = '▶ 自動';
      btn.style.background = '#0f172a';
      btn.style.color = '#38bdf8';
      btn.style.borderColor = '#38bdf8';
    }
  }

  function stopAutoPlay(reasonToast = '') {
    autoPlayEnabled = false;
    if (autoTimerId) { clearTimeout(autoTimerId); autoTimerId = null; }
    updateAutoPlayButtonUI();
    if (reasonToast && typeof showToast === 'function') showToast(reasonToast);
  }

  function scheduleNextAutoTick(delayMs) {
    if (AUTO_PLAY_LOCKED || !autoPlayEnabled) return;
    if (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen()) return;
    if (autoTimerId) clearTimeout(autoTimerId);
    autoTimerId = setTimeout(runAutoTick, delayMs);
  }

  async function runAutoTick() {
    autoTimerId = null;
    if (AUTO_PLAY_LOCKED || !autoPlayEnabled) { stopAutoPlay(); return; }
    if (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen()) { stopAutoPlay(); return; }
    if (!ST.commEnabled) { stopAutoPlay('⏸️ 通信OFFのため自動思考を停止しました'); return; }
    if (isAnyBlockingModalOpen()) { stopAutoPlay('⏹ 画面を開いたため自動思考を停止しました'); return; }
    if (autoBusy) { scheduleNextAutoTick(500); return; }

    const actBtn = document.getElementById('btn-action');
    if (actBtn && actBtn.disabled) { scheduleNextAutoTick(500); return; }

    autoBusy = true;
    try {
      await CORE.runTurn();
    } catch (e) {
      stopAutoPlay('⚠️ 実行エラーのため自動思考を停止しました');
      autoBusy = false;
      return;
    }
    autoBusy = false;

    if (AUTO_PLAY_LOCKED || !autoPlayEnabled) return;
    if (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen()) { stopAutoPlay(); return; }
    if (isAnyBlockingModalOpen()) { stopAutoPlay('⏹ 画面を開いたため自動思考を停止しました'); return; }
    if (ST.lastTurnAudit && ST.lastTurnAudit.error) {
      const is429 = String(ST.lastTurnAudit.error).includes('429');
      stopAutoPlay(is429
        ? '⚠️ レート制限(429)で停止：⚙️設定で間隔を⑥60秒へ広げるか別モデルを選んでください'
        : '❌ 通信エラーのため輪っかと自動思考を停止しました');
      return;
    }

    const nextDelay = (ST.lastTurnAudit && ST.lastTurnAudit.skippedSleep)
      ? Math.min(getAutoIntervalMs(), 1800)
      : getAutoIntervalMs();
    scheduleNextAutoTick(nextDelay);
  }

  function setAutoPlay(isOn) {
    if (AUTO_PLAY_LOCKED) {
      stopAutoPlay();
      if (isOn && typeof showToast === 'function') {
        showToast('🔒 自動思考は一時停止中です（「⚡ 今すぐ考える」を使用してください）');
      }
      return;
    }
    if (!isOn) { stopAutoPlay('⏹ 自動思考を停止しました'); return; }
    if (!ST.commEnabled) {
      if (typeof showToast === 'function') showToast('⚠️ 先に⚙️設定で通信ONにしてください');
      updateAutoPlayButtonUI();
      return;
    }
    if (isAnyBlockingModalOpen()) {
      if (typeof showToast === 'function') showToast('⚠️ 開いている画面を閉じてから自動思考を押してください');
      updateAutoPlayButtonUI();
      return;
    }
    autoPlayEnabled = true;
    updateAutoPlayButtonUI();
    const sec = (getAutoIntervalMs() / 1000).toFixed(1).replace(/\.0$/, '');
    if (typeof showToast === 'function') showToast(`▶ 自動思考ON（間隔 ${sec}秒）`);
    scheduleNextAutoTick(250);
  }

  function buildLivePayloadSafe() {
    if (SYS.input && typeof SYS.input.buildPayload === 'function') {
      return SYS.input.buildPayload({ isMoving: Boolean(ST.lastTurnWasMoving), capturePreview: true, useLogicalPos: true });
    }
    return CORE.buildPerceptionPayload('text', Boolean(ST.lastTurnWasMoving));
  }

  // コピペ中身：system指示文＋日本語送信データ全文＋トークン/思考消費＋生返答JSON＋物理結果＋(#3検算)
  function buildTurnCopyText() {
    const a = ST.lastTurnAudit;
    const liveMode = (typeof window.getAiMemoryMode === 'function') ? window.getAiMemoryMode() : 'rolling';
    const liveModeShort = liveMode === 'long_term' ? '長期記憶' : '回転式';
    if (!a.hasData) {
      const p = buildLivePayloadSafe();
      return [
        '=== 【通信前プレビュー（まだ1ターン未実行）】 ===',
        `記憶モード: ${liveModeShort}`,
        '', '--- [system指示文] ---', p.systemText || '(なし)',
        '', '--- [送信予定の日本語データ] ---', p.promptText || '(なし)'
      ].join('\n');
    }

    const auditMode = (a.memoryMode === 'long_term' || a.memoryMode === 'rolling') ? a.memoryMode : liveMode;
    const auditModeShort = auditMode === 'long_term' ? '長期記憶' : '回転式';
    const memoLines = Array.isArray(a.longTermMemoLines)
      ? a.longTermMemoLines
      : ((typeof ROBOT !== 'undefined' && ROBOT && Array.isArray(ROBOT.longTermMemo)) ? ROBOT.longTermMemo : []);
    const memoStatusText = auditMode === 'long_term'
      ? (a.longTermMemoUpdated ? '更新あり' : '変化なし')
      : '停止中（回転式）';

    const weatherPart = a.weatherLabel ? ` / ${a.weatherLabel}` : '';
    const lines = [
      `=== 【1ターン答え合わせレポート】第${a.turnNo}ターン（${a.day}日目 / ${a.time}${weatherPart}）===`,
      `使用モデル: ${a.modelId}`,
      `記憶モード: ${auditModeShort}（長期メモ: ${memoStatusText}・${memoLines.length}/5行）`
    ];
    if (a.usageSummary) {
      lines.push(`トークン・思考消費: ${a.usageSummary}`);
    }

    if (a.skippedSleep) {
      lines.push('', '--- [1] API通信 ---', '睡眠中のためAPI通信をスキップしました。');
    } else {
      lines.push('', '--- [1-A] system指示文 ---', a.systemText || '(なし)');
      lines.push('', '--- [1-B] AIへ送信した日本語データ ---', a.promptText || '(なし)');
    }

    lines.push('', '--- [2] ロボットからの返信 ---');
    if (a.error) {
      lines.push(`エラー: ${a.error}`, `生データ: ${a.rawResponse || '-'}`);
    } else if (a.skippedSleep) {
      lines.push(`状態: ${a.thoughtText}`);
    } else {
      lines.push(`気持ち枠: ${a.thoughtText}`);
      lines.push(`行動 / 相対方向 / 回数・対象: ${a.actionId} / ${a.dirName} / n:${a.nVal ?? 1} / target:${a.targetVal || 'なし'}`);
      lines.push(`モーション: ${a.motionLabel}`, `生返答JSON: ${a.rawResponse}`);
    }
    lines.push('', '--- [3] 実行後の物理結果 ---', `表示ログ: ${a.actionLabel}`, `物理結果: ${a.physicalResult}`);
    lines.push(`長期メモ(${memoLines.length}/5行): ${memoLines.length ? memoLines.join(' / ') : '（なし）'}`);

    const transferAudit = getActiveTransferAuditSafe();
    if (transferAudit && transferAudit.barText) {
      lines.push(`入出庫検算: ${transferAudit.barText}`);
    }
    if (typeof window.getAbilityDebugSummary === 'function') {
      lines.push(`[内部監査・AI非送信] 実能力: ${window.getAbilityDebugSummary()}`);
    }
    lines.push('================================================');
    return lines.join('\n');
  }

  async function copyTextToClipboard(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
      document.body.appendChild(ta);
      ta.select(); ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  function resetAllModalZooms() { modalResetFns.forEach(fn => { try { fn(); } catch (e) {} }); }

  function findInnerScrollableBox(startEl, stopEl) {
    let el = startEl;
    while (el && el !== stopEl && el !== document.body) {
      if (el.dataset && el.dataset.allowInnerScroll === '1') return el;
      try {
        const oy = window.getComputedStyle(el)?.overflowY || '';
        if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 2) return el;
      } catch (e) {}
      el = el.parentElement;
    }
    return null;
  }

  function attachPinchZoomToModal(overlay) {
    if (!overlay || overlay.dataset.pinchBound === '3') return;
    const content = overlay.querySelector('.modal-content');
    if (!content) return;
    overlay.dataset.pinchBound = '3';

    const MIN_SCALE = 1.0, MAX_SCALE = 2.5;
    let scale = 1.0, panX = 0, panY = 0;
    let pinchActive = false, startDist = 0, startScale = 1.0, startPanX = 0, startPanY = 0, startMidX = 0, startMidY = 0;
    let dragMode = 'none', innerScrollEl = null, dragStartX = 0, dragStartY = 0, dragLastY = 0, dragInitPanX = 0, dragInitPanY = 0;

    content.style.transformOrigin = 'center center';
    content.style.willChange = 'transform';

    const badge = document.createElement('button');
    badge.type = 'button';
    badge.style.cssText = 'position:fixed;bottom:18px;right:18px;z-index:9999;display:none;padding:6px 12px;border-radius:999px;border:1.5px solid #38bdf8;background:rgba(15,23,42,0.92);color:#f8fafc;font-size:11.5px;font-weight:900;box-shadow:0 4px 14px rgba(0,0,0,0.35);cursor:pointer;';
    overlay.appendChild(badge);

    function clampPan(nx, ny, ns) {
      if (ns <= 1.001) return { x: 0, y: 0 };
      const bw = content.offsetWidth || Math.min(window.innerWidth * 0.92, 420);
      const bh = content.offsetHeight || (window.innerHeight * 0.85);
      const maxX = Math.max(20, (bw * ns - window.innerWidth) / 2 + 28);
      const maxY = Math.max(20, (bh * ns - window.innerHeight) / 2 + 48);
      return { x: Math.max(-maxX, Math.min(maxX, nx)), y: Math.max(-maxY, Math.min(maxY, ny)) };
    }

    function applyTransform(ns, nx, ny) {
      const s = Math.max(MIN_SCALE, Math.min(MAX_SCALE, ns));
      if (s < 1.03) {
        scale = 1.0; panX = 0; panY = 0;
        content.style.zoom = ''; content.style.transform = ''; badge.style.display = 'none';
        return;
      }
      const cl = clampPan(nx, ny, s);
      scale = s; panX = cl.x; panY = cl.y;
      content.style.zoom = '';
      content.style.transform = `translate3d(${panX.toFixed(1)}px,${panY.toFixed(1)}px,0) scale(${scale.toFixed(3)})`;
      badge.style.display = 'block';
      badge.innerText = `🔍 ${Math.round(scale * 100)}%（元に戻す）`;
    }

    function resetZoom() { pinchActive = false; dragMode = 'none'; innerScrollEl = null; applyTransform(1.0, 0, 0); }
    modalResetFns.push(resetZoom);
    badge.addEventListener('click', (e) => { e.stopPropagation(); resetZoom(); });

    let prevVis = overlay.classList.contains('active') || (overlay.style.display && overlay.style.display !== 'none');
    new MutationObserver(() => {
      const nowVis = overlay.classList.contains('active') || (overlay.style.display && overlay.style.display !== 'none');
      if (nowVis !== prevVis) {
        prevVis = nowVis;
        resetZoom();
        if (nowVis) {
          syncTimeMachineButtonsUI();
          syncDiaryNotebookPanel();
          if (autoPlayEnabled && !(overlay.dataset && overlay.dataset.keepAuto === '1')) {
            stopAutoPlay('⏹ 画面を開いたため自動思考を停止しました');
          }
        }
      }
    }).observe(overlay, { attributes: true, attributeFilter: ['style', 'class'] });

    ['pointerdown', 'pointermove', 'pointerup'].forEach(ev => overlay.addEventListener(ev, (e) => e.stopPropagation()));
    overlay.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });

    overlay.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        pinchActive = true; dragMode = 'none'; innerScrollEl = null;
        const t0 = e.touches[0], t1 = e.touches[1];
        startDist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY) || 1;
        startMidX = (t0.clientX + t1.clientX) / 2; startMidY = (t0.clientY + t1.clientY) / 2;
        startScale = scale; startPanX = panX; startPanY = panY;
      } else if (e.touches.length === 1 && scale > 1.01) {
        const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
        if (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') { dragMode = 'none'; return; }
        innerScrollEl = findInnerScrollableBox(e.target, content);
        dragMode = 'undecided';
        dragStartX = e.touches[0].clientX; dragStartY = e.touches[0].clientY; dragLastY = dragStartY;
        dragInitPanX = panX; dragInitPanY = panY;
      }
    }, { passive: true });

    overlay.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && pinchActive) {
        e.preventDefault(); e.stopPropagation();
        const t0 = e.touches[0], t1 = e.touches[1];
        const dist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
        const curMidX = (t0.clientX + t1.clientX) / 2, curMidY = (t0.clientY + t1.clientY) / 2;
        const ns = Math.max(MIN_SCALE, Math.min(MAX_SCALE, startScale * (dist / startDist)));
        const ratio = ns / startScale;
        const cx = window.innerWidth / 2, cy = window.innerHeight / 2;
        applyTransform(ns, (curMidX - cx) - ((startMidX - cx) - startPanX) * ratio, (curMidY - cy) - ((startMidY - cy) - startPanY) * ratio);
        return;
      }
      if (e.touches.length === 1 && scale > 1.01 && dragMode !== 'none') {
        const cx = e.touches[0].clientX, cy = e.touches[0].clientY;
        const dx = cx - dragStartX, dy = cy - dragStartY;
        if (dragMode === 'undecided') {
          if (Math.hypot(dx, dy) < 6) return;
          if (innerScrollEl && Math.abs(dy) >= Math.abs(dx)) { dragMode = 'inner-scroll'; dragLastY = cy; }
          else dragMode = 'pan';
        }
        if (dragMode === 'inner-scroll' && innerScrollEl) {
          const stepY = cy - dragLastY; dragLastY = cy;
          e.preventDefault(); e.stopPropagation();
          innerScrollEl.scrollTop -= stepY / scale;
          return;
        }
        if (dragMode === 'pan') { e.preventDefault(); e.stopPropagation(); applyTransform(scale, dragInitPanX + dx, dragInitPanY + dy); }
      }
    }, { passive: false });

    const endTouch = (e) => {
      if (!e.touches || e.touches.length < 2) pinchActive = false;
      if (!e.touches || e.touches.length === 0) { dragMode = 'none'; innerScrollEl = null; }
    };
    overlay.addEventListener('touchend', endTouch, { passive: true });
    overlay.addEventListener('touchcancel', endTouch, { passive: true });
  }

  function enablePinchZoomOnAllModals() {
    document.querySelectorAll('.modal-overlay').forEach(attachPinchZoomToModal);
    const sideCol = document.getElementById('side-icon-column');
    if (sideCol && sideCol.dataset.resetHookBound !== '1') {
      sideCol.dataset.resetHookBound = '1';
      sideCol.addEventListener('click', () => resetAllModalZooms(), true);
    }
  }

  function renderUnifiedMonitor(tab = currentMonitorTab) {
    currentMonitorTab = tab;
    const isBefore = (tab === 'before');
    const bBtn = document.getElementById('btn-tab-before'), aBtn = document.getElementById('btn-tab-after');
    if (bBtn && aBtn) {
      bBtn.style.background = isBefore ? '#0284c7' : '#e2e8f0'; bBtn.style.color = isBefore ? '#ffffff' : '#334155';
      aBtn.style.background = !isBefore ? '#0284c7' : '#e2e8f0'; aBtn.style.color = !isBefore ? '#ffffff' : '#334155';
    }

    syncTimeMachineButtonsUI();

    const metaEl = document.getElementById('mon-meta');
    const imgEl = document.getElementById('mon-img');
    const rSumEl = document.getElementById('mon-reply-summary');
    const a = ST.lastTurnAudit;

    if (rSumEl) {
      const transferAudit = getActiveTransferAuditSafe();
      const auditLineHtml = (transferAudit && transferAudit.barText)
        ? `<div class="transfer-audit-bar ${transferAudit.status === 'red' ? 'audit-red' : (transferAudit.status === 'yellow' ? 'audit-yellow' : 'audit-green')}" style="margin-top:4px;">${API.escapeHtml(transferAudit.barText)}</div>`
        : '';

      if (!a.hasData) {
        rSumEl.innerHTML = `<div style="color:#64748b;">まだ「⚡ 今すぐ考える」が実行されていません</div>${auditLineHtml}`;
      } else if (a.error) {
        const usageHtml = a.usageSummary
          ? `<div style="font-size:10px;color:#7f1d1d;margin-top:3px;">📊 ${API.escapeHtml(a.usageSummary)}</div>`
          : '';
        rSumEl.innerHTML = `<div style="color:#dc2626;font-weight:900;">❌ 通信エラー（輪っか停止）：${API.escapeHtml(a.error).replace(/\n/g, '<br>')}</div>${usageHtml}${auditLineHtml}`;
      } else if (a.skippedSleep) {
        rSumEl.innerHTML = [
          `<div style="color:#3730a3;font-weight:900;">💤 睡眠中（API通信スキップ）</div>`,
          `<div>${API.escapeHtml(a.thoughtText)}</div>`,
          auditLineHtml
        ].join('');
      } else {
        const extra = (a.targetVal && a.targetVal !== 'なし' && a.targetVal !== '-') ? ` / 対象:${API.escapeHtml(a.targetVal)}` : '';
        const usageHtml = a.usageSummary
          ? `<div style="font-size:10px;color:#0369a1;margin-top:2px;"><strong>📊 消費：</strong>${API.escapeHtml(a.usageSummary)}</div>`
          : '';
        const liveMode = (typeof window.getAiMemoryMode === 'function') ? window.getAiMemoryMode() : 'rolling';
        const auditMode = (a.memoryMode === 'long_term' || a.memoryMode === 'rolling') ? a.memoryMode : liveMode;
        const memModeShort = auditMode === 'long_term' ? '長期記憶' : '回転式';
        const memoLines = Array.isArray(a.longTermMemoLines)
          ? a.longTermMemoLines
          : ((typeof ROBOT !== 'undefined' && ROBOT && Array.isArray(ROBOT.longTermMemo)) ? ROBOT.longTermMemo : []);
        const memoStatus = auditMode === 'long_term'
          ? (a.longTermMemoUpdated ? '更新あり' : '変化なし')
          : '停止中';
        const memoPreview = memoLines.length
          ? ` ／ ${memoLines.map(x => API.escapeHtml(x)).join(' / ')}`
          : '';
        const memoHtml = `<div style="font-size:10px;color:#166534;margin-top:2px;"><strong>🗒️ 記憶：</strong>${API.escapeHtml(memModeShort)}（${API.escapeHtml(memoStatus)}・${memoLines.length}/5行）${memoPreview}</div>`;
        rSumEl.innerHTML = [
          `<div><strong>💬 気持ち：</strong>${API.escapeHtml(a.thoughtText)}</div>`,
          `<div><strong>🧭 行動：</strong><code>${API.escapeHtml(a.actionId)}</code> ／ 相対方向:<strong>${API.escapeHtml(a.dirName)}</strong> ／ n:${API.escapeHtml(String(a.nVal ?? 1))}${extra}</div>`,
          `<div><strong>🤖 動き：</strong>${API.escapeHtml(a.motionLabel)}</div>`,
          usageHtml,
          memoHtml,
          auditLineHtml
        ].join('');
      }
    }

    if (isBefore) {
      if (!a.hasData) {
        const live = buildLivePayloadSafe();
        if (metaEl) metaEl.innerText = '未実行（通信前プレビュー）';
        if (imgEl && (live.previewImageUrl || live.fpvImageUrl)) imgEl.src = live.previewImageUrl || live.fpvImageUrl;
        return;
      }
      if (metaEl) metaEl.innerText = `第${a.turnNo}ターン(${a.day}日目 ${a.time}) ／ 行動前`;
      if (imgEl) {
        if (a.beforeImageUrl) {
          imgEl.src = a.beforeImageUrl;
        } else {
          const fallbackLive = buildLivePayloadSafe();
          if (fallbackLive.previewImageUrl || fallbackLive.fpvImageUrl) imgEl.src = fallbackLive.previewImageUrl || fallbackLive.fpvImageUrl;
        }
      }
    } else {
      const live = buildLivePayloadSafe();
      if (metaEl) metaEl.innerText = a.hasData ? `第${a.turnNo}ターン後(${a.day}日目 ${a.time})` : '現在状態（未実行）';
      if (imgEl && (live.previewImageUrl || live.fpvImageUrl)) imgEl.src = live.previewImageUrl || live.fpvImageUrl;
    }
  }

  function openVisionMonitor(initialTab = null) {
    if (autoPlayEnabled) stopAutoPlay('📡 通信レポートを開いたため自動思考を停止しました');
    const modal = document.getElementById('modal-ai-vision');
    if (!modal) return;
    resetAllModalZooms();
    renderUnifiedMonitor(initialTab || (ST.lastTurnAudit.hasData ? 'before' : 'after'));
    modal.style.display = 'flex';
    modal.classList.add('active');
    const scrollBody = document.getElementById('mon-scroll-body');
    if (scrollBody) scrollBody.scrollTop = 0;
  }

  function closeVisionMonitor() {
    const modal = document.getElementById('modal-ai-vision');
    if (!modal) return;
    resetAllModalZooms();
    modal.style.display = 'none';
    modal.classList.remove('active');
  }

  function injectAutoPlayButton() {
    const actionBtn = document.getElementById('btn-action');
    if (!actionBtn || document.getElementById('btn-auto-play')) return;
    const parent = actionBtn.parentNode;
    if (!parent) return;

    const row = document.createElement('div');
    row.id = 'action-auto-row';
    row.style.cssText = 'display:flex;gap:6px;align-items:stretch;width:100%;';
    parent.insertBefore(row, actionBtn);
    row.appendChild(actionBtn);
    actionBtn.style.flex = '1';
    actionBtn.style.width = 'auto';
    actionBtn.style.minWidth = '0';

    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.id = 'btn-auto-play';
    autoBtn.style.cssText = 'flex:0 0 74px;border-radius:12px;border:2px solid #334155;font-size:11.5px;font-weight:900;padding:0 5px;white-space:nowrap;transition:background 0.15s ease;';
    autoBtn.onclick = () => setAutoPlay(!autoPlayEnabled);
    row.appendChild(autoBtn);

    const humanBtn = document.createElement('button');
    humanBtn.type = 'button';
    humanBtn.id = 'btn-switch-human-mode';
    humanBtn.textContent = '👤 操作';
    humanBtn.title = '人間操作モードへ切替（通信不要）';
    humanBtn.style.cssText = 'flex:0 0 auto;border-radius:12px;border:2px solid #2563eb;background:#eff6ff;color:#1d4ed8;font-size:11.5px;font-weight:900;padding:0 9px;white-space:nowrap;cursor:pointer;';
    humanBtn.onclick = () => {
      if (typeof window.setControlMode === 'function') window.setControlMode('human', { toast: true });
    };
    row.appendChild(humanBtn);

    updateAutoPlayButtonUI();
  }

  // ============================================================================
  // Step 10-A1：人間操作モード（スマホ片手操作UI・方向自動補完・睡眠連続進行）
  // ============================================================================
  const HUMAN_REL_DIRS_PRIORITY = ['前', '左前', '右前', '左', '右', '左後', '右後', '後'];
  let humanSelectedStepN = 1;
  let humanExtraRowOpen = false;
  let humanAutoSleepRunning = false;
  let humanAutoSleepSeq = 0;
  let humanAutoSleepTimerId = null;

  function getHumanForwardUnit() {
    const rotY = (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI;
    const fx = Math.round(Math.sin(rotY));
    const fz = Math.round(Math.cos(rotY));
    if (fx === 0 && fz === 0) return { fx: 0, fz: -1 };
    return { fx, fz };
  }

  function relDirToOffsetXZ(relDir) {
    const { fx, fz } = getHumanForwardUnit();
    // 右手系（前=(fx,fz), 右=(-fz, fx) ※rotY=PIで前=(0,-1), 右=(+1,0)）
    const rx = -fz;
    const rz = fx;
    switch (relDir) {
      case '前':   return { dx: fx,      dz: fz };
      case '後':   return { dx: -fx,     dz: -fz };
      case '右':   return { dx: rx,      dz: rz };
      case '左':   return { dx: -rx,     dz: -rz };
      case '右前': return { dx: fx + rx, dz: fz + rz };
      case '左前': return { dx: fx - rx, dz: fz - rz };
      case '右後': return { dx: -fx + rx, dz: -fz + rz };
      case '左後': return { dx: -fx - rx, dz: -fz - rz };
      default:     return { dx: 0, dz: 0 };
    }
  }

  function hasSpringAtCell(VW, x, y, z) {
    if (!VW) return false;
    const springs = (typeof VW.getSprings === 'function') ? VW.getSprings() : (Array.isArray(VW.springs) ? VW.springs : []);
    return springs.some(sp => sp && Math.round(sp.x) === x && Math.round(sp.y) === y && Math.round(sp.z) === z);
  }

  function hasGroundItemAtCell(VW, x, y, z) {
    if (!VW) return false;
    const items = (typeof VW.getItems === 'function') ? VW.getItems() : (Array.isArray(VW.items) ? VW.items : []);
    return items.some(it => it && Math.round(it.x) === x && Math.round(it.y) === y && Math.round(it.z) === z);
  }

  function isCellDiggableDirt(VW, x, y, z) {
    if (!VW) return false;
    if (typeof VW.isDiggable === 'function') return Boolean(VW.isDiggable(x, y, z));
    if (typeof VW.getBlock !== 'function' || !VW.BLOCK) return false;
    const blk = VW.getBlock(x, y, z);
    return blk === VW.BLOCK.GRASS_TOP
      || blk === VW.BLOCK.GRASS_MID
      || blk === VW.BLOCK.SOIL
      || blk === VW.BLOCK.LOOSE_SOIL;
  }

  function isCellAdjacentSea(VW, x, y, z) {
    if (!VW) return false;
    if (typeof VW.isSeaAt === 'function') return Boolean(VW.isSeaAt(x, y, z));
    if (typeof VW.getBlock === 'function' && VW.BLOCK) {
      const blk = VW.getBlock(x, y, z);
      if (blk === VW.BLOCK.WATER) return true;
    }
    const maxR = (VW.CONST && Number.isFinite(VW.CONST.MAX_COORD)) ? VW.CONST.MAX_COORD : 12;
    return (Math.abs(x) > maxR || Math.abs(z) > maxR) && y >= -2 && y <= 2;
  }

  function hasNearbySpringForHuman() {
    const VW = window.VoxelWorld;
    const AE = window.ActionEngine;
    if (!VW || !AE) return false;
    const pos = (typeof AE.getRobotPos === 'function') ? AE.getRobotPos() : ((typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : { x: 2, y: 0, z: 2 });
    const px = Math.round(pos.x), py = Math.round(pos.y), pz = Math.round(pos.z);
    for (let i = 0; i < HUMAN_REL_DIRS_PRIORITY.length; i++) {
      const d = relDirToOffsetXZ(HUMAN_REL_DIRS_PRIORITY[i]);
      if (hasSpringAtCell(VW, px + d.dx, py, pz + d.dz)) return true;
    }
    return false;
  }

  // UI側の方向自動補完（物理ルール非改変・正面優先→周囲8マスの有効対象/空き地/土を探索）
  function resolveHumanAutoDir(action, target = 'なし') {
    const VW = window.VoxelWorld;
    const AE = window.ActionEngine;
    if (!VW || !AE) return '前';
    const pos = (typeof AE.getRobotPos === 'function') ? AE.getRobotPos() : ((typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : { x: 2, y: 0, z: 2 });
    const px = Math.round(pos.x), py = Math.round(pos.y), pz = Math.round(pos.z);

    if (action === 'pickup') {
      if (hasGroundItemAtCell(VW, px, py, pz)) return 'なし';
      for (let i = 0; i < HUMAN_REL_DIRS_PRIORITY.length; i++) {
        const rel = HUMAN_REL_DIRS_PRIORITY[i];
        const d = relDirToOffsetXZ(rel);
        if (hasGroundItemAtCell(VW, px + d.dx, py, pz + d.dz)) return rel;
      }
      return '前';
    }

    if (action === 'drink') {
      for (let i = 0; i < HUMAN_REL_DIRS_PRIORITY.length; i++) {
        const rel = HUMAN_REL_DIRS_PRIORITY[i];
        const d = relDirToOffsetXZ(rel);
        if (hasSpringAtCell(VW, px + d.dx, py, pz + d.dz)) return rel;
      }
      return 'なし';
    }

    if (action === 'interact') {
      for (let i = 0; i < HUMAN_REL_DIRS_PRIORITY.length; i++) {
        const rel = HUMAN_REL_DIRS_PRIORITY[i];
        const d = relDirToOffsetXZ(rel);
        const tx = px + d.dx, tz = pz + d.dz;
        if (typeof VW.getEntityAt === 'function' && VW.getEntityAt(tx, py, tz)) return rel;
        if (typeof VW.getNatureObjectAt === 'function' && VW.getNatureObjectAt(tx, py, tz)) return rel;
        if (typeof VW.getStructureAt === 'function' && VW.getStructureAt(tx, py, tz)) return rel;
        if (hasSpringAtCell(VW, tx, py, tz)) return rel;
        if (isCellAdjacentSea(VW, tx, py, tz)) return rel;
      }
      return '前';
    }

    if (action === 'dig') {
      for (let i = 0; i < HUMAN_REL_DIRS_PRIORITY.length; i++) {
        const rel = HUMAN_REL_DIRS_PRIORITY[i];
        const d = relDirToOffsetXZ(rel);
        const tx = px + d.dx, tz = pz + d.dz;
        if (isCellDiggableDirt(VW, tx, py, tz)) return rel;
      }
      const downCandidates = [
        ['前下', '前'],
        ['左下', '左'],
        ['右下', '右'],
        ['後下', '後']
      ];
      for (let i = 0; i < downCandidates.length; i++) {
        const [downRel, baseRel] = downCandidates[i];
        const d = relDirToOffsetXZ(baseRel);
        const tx = px + d.dx, tz = pz + d.dz;
        const hasObj = (typeof VW.getNatureObjectAt === 'function' && Boolean(VW.getNatureObjectAt(tx, py, tz)))
          || (typeof VW.getStructureAt === 'function' && Boolean(VW.getStructureAt(tx, py, tz)))
          || hasSpringAtCell(VW, tx, py, tz);
        if (!hasObj && isCellDiggableDirt(VW, tx, py - 1, tz)) return downRel;
      }
      return '前下';
    }

    if (action === 'place' || action === 'throw') {
      for (let i = 0; i < HUMAN_REL_DIRS_PRIORITY.length; i++) {
        const rel = HUMAN_REL_DIRS_PRIORITY[i];
        const d = relDirToOffsetXZ(rel);
        const tx = px + d.dx, tz = pz + d.dz;
        const blk = (typeof VW.getBlock === 'function') ? VW.getBlock(tx, py, tz) : 0;
        const hasNat = (typeof VW.getNatureObjectAt === 'function') && Boolean(VW.getNatureObjectAt(tx, py, tz));
        const hasSt = (typeof VW.getStructureAt === 'function') && Boolean(VW.getStructureAt(tx, py, tz));
        if (blk === 0 && !hasNat && !hasSt && !hasSpringAtCell(VW, tx, py, tz) && !isCellAdjacentSea(VW, tx, py, tz)) {
          return rel;
        }
      }
      return '前';
    }

    if (action === 'push') {
      for (let i = 0; i < HUMAN_REL_DIRS_PRIORITY.length; i++) {
        const rel = HUMAN_REL_DIRS_PRIORITY[i];
        const d = relDirToOffsetXZ(rel);
        const tx = px + d.dx, tz = pz + d.dz;
        if (typeof VW.getBlock === 'function' && VW.getBlock(tx, py, tz) !== 0) return rel;
      }
      return '前';
    }

    return '前';
  }
  window.resolveHumanAutoDir = resolveHumanAutoDir;

  function getHumanStepOptions() {
    const AE = window.ActionEngine;
    const maxStep = (AE && typeof AE.getMoveLimits === 'function')
      ? Math.max(1, Number(AE.getMoveLimits().walkMaxStep) || 5)
      : 5;
    const opts = [1];
    if (maxStep >= 3) opts.push(3);
    if (maxStep >= 5) opts.push(5);
    [10, 15, 20, 25].forEach(v => {
      if (maxStep >= v) opts.push(v);
    });
    if (!opts.includes(maxStep)) opts.push(maxStep);
    return opts;
  }

  function stopHumanAutoSleep(reason = '') {
    humanAutoSleepSeq++;
    humanAutoSleepRunning = false;
    if (humanAutoSleepTimerId) {
      clearTimeout(humanAutoSleepTimerId);
      humanAutoSleepTimerId = null;
    }
    syncHumanSleepBarUI();
    return Boolean(reason);
  }
  window.stopHumanAutoSleep = stopHumanAutoSleep;

  async function startHumanAutoSleep() {
    if (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen()) {
      stopHumanAutoSleep('タイトル画面');
      return;
    }
    if (humanAutoSleepRunning) {
      stopHumanAutoSleep('手動停止');
      return;
    }
    const AE = window.ActionEngine;
    if (!AE || !AE.state || !(AE.state.sleepTurnsLeft > 0)) return;
    if (typeof window.isHumanControlMode === 'function' && !window.isHumanControlMode()) return;

    const mySleepSeq = ++humanAutoSleepSeq;
    humanAutoSleepRunning = true;
    syncHumanSleepBarUI();

    const stepLoop = async () => {
      if (!humanAutoSleepRunning || mySleepSeq !== humanAutoSleepSeq) return;
      if (typeof window.isTitleScreenOpen === 'function' && window.isTitleScreenOpen()) {
        stopHumanAutoSleep('タイトル画面');
        return;
      }
      if (typeof window.isHumanControlMode === 'function' && !window.isHumanControlMode()) {
        stopHumanAutoSleep('モード切替');
        return;
      }
      if (!AE || !AE.state || !(AE.state.sleepTurnsLeft > 0)) {
        stopHumanAutoSleep('起床完了');
        return;
      }
      if (CORE && typeof CORE.isActionLocked === 'function' && CORE.isActionLocked()) {
        humanAutoSleepTimerId = setTimeout(stepLoop, 180);
        return;
      }
      const res = await CORE.executeTurnDecision({ action: 'sleep', dir: 'なし', n: 1, target: 'なし' }, {
        source: 'human',
        skipThoughtPause: true
      });
      if (!humanAutoSleepRunning || mySleepSeq !== humanAutoSleepSeq) return;
      if (!res || !res.ok || res.aborted || !AE.state || !(AE.state.sleepTurnsLeft > 0)) {
        stopHumanAutoSleep('睡眠終了');
        return;
      }
      humanAutoSleepTimerId = setTimeout(stepLoop, 280);
    };

    stepLoop();
  }

  function runHumanCommand(decision) {
    if (!CORE || typeof CORE.executeTurnDecision !== 'function') return;
    if (typeof CORE.isActionLocked === 'function' && CORE.isActionLocked()) return;
    const dec = Object.assign({ dir: 'なし', n: 1, target: 'なし' }, decision || {});
    if (dec.dir === 'auto') {
      dec.dir = resolveHumanAutoDir(dec.action, dec.target);
    }
    CORE.executeTurnDecision(dec, { source: 'human', skipThoughtPause: true });
  }

  function syncHumanStepChipsUI() {
    const wrap = document.getElementById('human-step-chips');
    if (!wrap) return;
    const opts = getHumanStepOptions();
    if (!opts.includes(humanSelectedStepN)) {
      humanSelectedStepN = opts[opts.length - 1] || 1;
    }
    wrap.innerHTML = '';
    opts.forEach(stepVal => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'human-step-chip' + (stepVal === humanSelectedStepN ? ' active' : '');
      b.textContent = `${stepVal}歩`;
      b.onclick = () => {
        humanSelectedStepN = stepVal;
        syncHumanStepChipsUI();
      };
      wrap.appendChild(b);
    });
  }

  function syncHumanSleepBarUI() {
    const sleepBar = document.getElementById('human-sleep-bar');
    const mainGrid = document.getElementById('human-main-grid');
    const extraRow = document.getElementById('human-extra-row');
    const titleEl = document.getElementById('human-sleep-title');
    const autoBtn = document.getElementById('btn-human-sleep-auto');
    if (!sleepBar || !mainGrid) return;

    const AE = window.ActionEngine;
    const left = (AE && AE.state && Number.isFinite(AE.state.sleepTurnsLeft)) ? Math.max(0, Math.floor(AE.state.sleepTurnsLeft)) : 0;
    const isSleeping = left > 0;

    sleepBar.classList.toggle('active', isSleeping);
    mainGrid.style.display = isSleeping ? 'none' : 'grid';
    if (extraRow) extraRow.classList.toggle('open', !isSleeping && humanExtraRowOpen);

    if (titleEl) {
      titleEl.textContent = humanAutoSleepRunning
        ? `💤 すやすや自動進行中…（あと${left}ターン）`
        : `💤 すやすや睡眠中（あと${left}ターン）`;
    }
    if (autoBtn) {
      autoBtn.textContent = humanAutoSleepRunning ? '⏹ 停止' : '⏩ 起きるまで自動';
      autoBtn.className = 'human-sleep-btn ' + (humanAutoSleepRunning ? 'stop' : 'auto');
    }
  }

  function syncHumanContextButtonsUI() {
    const drinkOrRestBtn = document.getElementById('btn-human-drink-rest');
    if (drinkOrRestBtn) {
      const nearSpring = hasNearbySpringForHuman();
      drinkOrRestBtn.dataset.mode = nearSpring ? 'drink' : 'rest';
      drinkOrRestBtn.textContent = nearSpring ? '💧 飲む' : '☕ 休む';
    }
    const postureBtn = document.getElementById('btn-human-extra-posture');
    if (postureBtn) {
      const isCrawl = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture === 'crawl');
      postureBtn.textContent = isCrawl ? '🧍 立つ' : '🧎 しゃがむ';
    }
  }

  // ============================================================================
  // Step 10-A2：工作・建築ペイロード組み立て＆3Dタップ解決（純粋関数ヘルパー＋モーダルUI）
  // ============================================================================
  const HUMAN_CRAFT_PRESETS = Object.freeze({
    tool:     { key: 'tool',     label: '🛠️ 道具',     intent: '道具として使う',       shape: 'tool', suffix: 'の道具' },
    mobility: { key: 'mobility', label: '👟 移動装備', intent: '速く歩くための靴',     shape: 'tool', suffix: 'のわらじ' },
    wear:     { key: 'wear',     label: '🧥 防寒・雨具', intent: '雨や寒さを防ぐマント', shape: 'tool', suffix: 'のマント' },
    food:     { key: 'food',     label: '🍲 回復料理', intent: 'おいしく食べる料理',   shape: 'dish', suffix: 'の料理' }
  });

  const HUMAN_BUILD_STYLES = Object.freeze({
    bed:     { key: 'bed',     label: '🛏️ ねどこ',   defaultName: 'ねどこ',   intent: '休める寝床' },
    shelter: { key: 'shelter', label: '🏕️ かこい',   defaultName: 'かこい',   intent: '雨と風を防ぐかこい' },
    hut:     { key: 'hut',     label: '🏠 こや',     defaultName: 'こや',     intent: 'しっかり休める小屋' },
    step:    { key: 'step',    label: '🪜 あしば',   defaultName: 'あしば',   intent: '上に登れる足場' },
    marker:  { key: 'marker',  label: '🚩 めじるし', defaultName: 'めじるし', intent: '場所の目印' }
  });

  const HUMAN_DESIGN_COLORS = Object.freeze([
    { hex: '#8b5cf6', label: 'むらさき' },
    { hex: '#10b981', label: 'みどり' },
    { hex: '#f59e0b', label: 'きいろ' },
    { hex: '#0ea5e9', label: 'みずいろ' },
    { hex: '#ef4444', label: 'あか' },
    { hex: '#b45309', label: 'ちゃいろ' }
  ]);

  const HUMAN_BUILD_DIR_OPTIONS = Object.freeze([
    { val: 'auto', label: 'おまかせ(空き地)' },
    { val: '前',   label: '前' },
    { val: '左前', label: '左前' },
    { val: '右前', label: '右前' },
    { val: '左',   label: '左' },
    { val: '右',   label: '右' },
    { val: '後',   label: '後' }
  ]);

  const HUMAN_ITEM_JP_FALLBACK = Object.freeze({
    onigiri: 'おにぎり', water_bottle: '水ボトル', dirt: '土', gem: '宝石', spring_seed: '湧き水のもと',
    seed: '種', apple: 'リンゴ', flower: '花', stone: '石', wood: '木', oil: 'オイル', grass: '草',
    empty_bottle: '空の水ボトル', coconut: 'ヤシの実', branch: '枝', fiber: '繊維',
    fishing_rod: '釣り竿', fish: '魚', large_leaf: '大きな葉', clay: '粘土', driftwood: '流木'
  });

  function resolveHumanItemDisplayLabel(idOrSlot) {
    if (!idOrSlot) return '素材';
    if (typeof idOrSlot === 'object') {
      if (idOrSlot.name && String(idOrSlot.name).trim()) return String(idOrSlot.name).trim();
      if (typeof window.resolveBagSlotDisplayInfo === 'function') {
        const inf = window.resolveBagSlotDisplayInfo(idOrSlot);
        if (inf && inf.label) return inf.label;
      }
      idOrSlot = idOrSlot.id;
    }
    const key = String(idOrSlot || '').trim();
    if (HUMAN_ITEM_JP_FALLBACK[key]) return HUMAN_ITEM_JP_FALLBACK[key];
    if (window.ActionEngine && typeof window.ActionEngine.formatItemName === 'function') {
      try {
        const n = window.ActionEngine.formatItemName(key, false);
        if (n) return n;
      } catch (e) {}
    }
    return key || '素材';
  }

  function isHumanFoodMaterialId(id) {
    return ['apple', 'coconut', 'fish', 'onigiri'].includes(String(id || '').trim());
  }

  // 工作ペイロードの純粋組み立て関数（ヘッドレス検証対応）
  function buildHumanCraftDecision(input = {}) {
    const inp = (input && typeof input === 'object') ? input : {};
    if (inp.mode === 'repair') {
      const targetItem = String(inp.repairTarget || '').trim();
      const matId = String(inp.repairMaterial || (Array.isArray(inp.materials) ? inp.materials[0] : '') || '').trim();
      if (!targetItem || !matId) return null;
      return {
        action: 'craft',
        dir: 'なし',
        n: 1,
        target: 'なし',
        craft: {
          materials: [targetItem, matId]
        }
      };
    }

    const rawMats = Array.isArray(inp.materials)
      ? inp.materials.map(x => String(x || '').trim()).filter(Boolean).slice(0, 3)
      : [];
    if (rawMats.length < 2 || rawMats.length > 3) return null;

    const presetKey = HUMAN_CRAFT_PRESETS[inp.preset] ? inp.preset : 'tool';
    const preset = HUMAN_CRAFT_PRESETS[presetKey];
    const firstLabel = resolveHumanItemDisplayLabel(rawMats[0]);
    const rawName = String(inp.name || '').trim();
    const safeName = (rawName || `${firstLabel}${preset.suffix}`).slice(0, 24);
    const safeIntent = String(inp.intent || preset.intent).trim().slice(0, 32);
    const safeShape = String(inp.shape || preset.shape).trim().slice(0, 20);
    const safeColor = String(inp.color || HUMAN_DESIGN_COLORS[0].hex).trim().slice(0, 20);

    return {
      action: 'craft',
      dir: 'なし',
      n: 1,
      target: 'なし',
      craft: {
        materials: rawMats,
        name: safeName,
        intent: safeIntent,
        shape: safeShape,
        color: safeColor
      }
    };
  }
  window.buildHumanCraftDecision = buildHumanCraftDecision;

  // 建築ペイロードの純粋組み立て関数（ヘッドレス検証対応）
  function buildHumanBuildDecision(input = {}) {
    const inp = (input && typeof input === 'object') ? input : {};
    const rawMats = Array.isArray(inp.materials)
      ? inp.materials.map(x => String(x || '').trim()).filter(Boolean).slice(0, 4)
      : [];
    if (rawMats.length < 1 || rawMats.length > 4) return null;

    if (inp.mode === 'upgrade') {
      const targetCode = String(inp.targetCode || inp.target || '').trim();
      if (!targetCode) return null;
      return {
        action: 'build',
        dir: 'なし',
        n: 1,
        target: targetCode,
        build: {
          materials: rawMats,
          target: targetCode
        }
      };
    }

    const styleKey = HUMAN_BUILD_STYLES[inp.style] ? inp.style : 'bed';
    const styleMeta = HUMAN_BUILD_STYLES[styleKey];
    const rawName = String(inp.name || '').trim();
    const safeName = (rawName || styleMeta.defaultName).slice(0, 24);
    const safeIntent = String(inp.intent || styleMeta.intent).trim().slice(0, 32);
    const safeColor = String(inp.color || HUMAN_DESIGN_COLORS[1].hex).trim().slice(0, 20);
    const rawDir = String(inp.dir || 'auto').trim();
    const resolvedDir = (!rawDir || rawDir === 'auto') ? resolveHumanAutoDir('place', safeName) : rawDir;

    return {
      action: 'build',
      dir: resolvedDir,
      n: 1,
      target: 'なし',
      build: {
        materials: rawMats,
        style: styleKey,
        color: safeColor,
        name: safeName,
        intent: safeIntent
      }
    };
  }
  window.buildHumanBuildDecision = buildHumanBuildDecision;

  // ワールド差分 (dx, dz) → キャラ向き基準の相対8方向へ変換
  function worldDeltaToHumanRelDir(dx, dz, rotYOverride) {
    const rotY = Number.isFinite(rotYOverride)
      ? rotYOverride
      : ((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const fx = Math.sin(rotY);
    const fz = Math.cos(rotY);
    const rx = -fz;
    const rz = fx;
    const fwdDot = dx * fx + dz * fz;
    const rightDot = dx * rx + dz * rz;
    if (Math.abs(fwdDot) < 1e-6 && Math.abs(rightDot) < 1e-6) return 'なし';
    // atan2(rightDot, fwdDot): 0=前, +PI/4=右前, +PI/2=右, +3PI/4=右後, PI=後, -3PI/4=左後, -PI/2=左, -PI/4=左前
    const deg = (Math.atan2(rightDot, fwdDot) * 180) / Math.PI;
    if (deg >= -22.5 && deg < 22.5) return '前';
    if (deg >= 22.5 && deg < 67.5) return '右前';
    if (deg >= 67.5 && deg < 112.5) return '右';
    if (deg >= 112.5 && deg < 157.5) return '右後';
    if (deg >= 157.5 || deg < -157.5) return '後';
    if (deg >= -157.5 && deg < -112.5) return '左後';
    if (deg >= -112.5 && deg < -67.5) return '左';
    return '左前';
  }

  // 3Dタップ補助の純粋決定ヘルパー（ヘッドレス検証対応）
  function resolveHumanTapDecision(tapInfo, ctxOverride = null) {
    const t = (tapInfo && typeof tapInfo === 'object') ? tapInfo : null;
    if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.z)) return null;
    const ov = (ctxOverride && typeof ctxOverride === 'object') ? ctxOverride : {};

    const isHuman = (ov.isHuman !== undefined)
      ? Boolean(ov.isHuman)
      : (typeof window.isHumanControlMode === 'function' && window.isHumanControlMode());
    if (!isHuman) return null;

    if (ov.modalOpen === true) return null;

    const AE = window.ActionEngine;
    const sleepLeft = (ov.sleepTurnsLeft !== undefined)
      ? Number(ov.sleepTurnsLeft)
      : Number((AE && AE.state && AE.state.sleepTurnsLeft) || 0);
    if (sleepLeft > 0) return null;

    const isLocked = (ov.isLocked !== undefined)
      ? Boolean(ov.isLocked)
      : Boolean(CORE && typeof CORE.isActionLocked === 'function' && CORE.isActionLocked());
    if (isLocked) return null;

    const pos = ov.pos
      || ((AE && typeof AE.getRobotPos === 'function') ? AE.getRobotPos() : ((typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : { x: 2, y: 0, z: 2 }));
    const px = Math.round(pos.x);
    const py = Math.round(pos.y);
    const pz = Math.round(pos.z);
    const tx = Math.round(t.x);
    const ty = Number.isFinite(t.y) ? Math.round(t.y) : py;
    const tz = Math.round(t.z);

    const dx = tx - px;
    const dz = tz - pz;
    const chebDist = Math.max(Math.abs(dx), Math.abs(dz));
    const sameY = Math.abs(ty - py) <= 1;
    const rotY = Number.isFinite(ov.rotY)
      ? ov.rotY
      : ((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const walkMax = Number.isFinite(ov.walkMaxStep)
      ? Math.max(1, Math.floor(ov.walkMaxStep))
      : ((AE && typeof AE.getMoveLimits === 'function') ? Math.max(1, Number(AE.getMoveLimits().walkMaxStep) || 5) : 5);

    const relDir = worldDeltaToHumanRelDir(dx, dz, rotY);
    const clampedSteps = Math.max(1, Math.min(walkMax, chebDist || 1));
    const kind = String(t.kind || 'ground');
    const targetRef = String(t.targetCode || t.targetName || 'なし').trim() || 'なし';

    if (kind === 'item') {
      if (chebDist <= 1 && sameY) {
        return { action: 'pickup', dir: chebDist === 0 ? 'なし' : relDir, n: 1, target: String(t.targetName || 'なし').trim() || 'なし' };
      }
      return { action: 'move', dir: relDir, n: clampedSteps, target: 'なし' };
    }

    if (kind === 'spring') {
      if (chebDist <= 1 && sameY) {
        return { action: 'drink', dir: relDir, n: 1, target: '湧き水' };
      }
      return { action: 'move', dir: relDir, n: clampedSteps, target: '湧き水' };
    }

    if (kind === 'nature' || kind === 'structure' || kind === 'entity') {
      if (chebDist <= 1 && sameY) {
        return { action: 'interact', dir: relDir, n: 1, target: targetRef };
      }
      return { action: 'move', dir: relDir, n: clampedSteps, target: targetRef };
    }

    // ground（地面ブロック）
    if (dx === 0 && dz === 0) return null;
    return { action: 'move', dir: relDir, n: clampedSteps, target: 'なし' };
  }
  window.resolveHumanTapDecision = resolveHumanTapDecision;

  // --- 工作・建築モーダル状態＆描画 ---
  const hcState = {
    tab: 'craft',        // 'craft' | 'build'
    craftMode: 'create', // 'create' | 'repair'
    craftMats: [],       // string[] (max 3)
    craftPreset: 'tool',
    craftColor: HUMAN_DESIGN_COLORS[0].hex,
    craftName: '',
    repairTarget: '',
    repairMat: '',
    buildMode: 'new',    // 'new' | 'upgrade'
    buildMats: [],       // string[] (max 4)
    buildStyle: 'bed',
    buildColor: HUMAN_DESIGN_COLORS[1].hex,
    buildDir: 'auto',
    buildName: '',
    upgradeTargetCode: ''
  };

  function collectHumanCraftBagSummary() {
    const slots = (typeof window.getNormalizedBagSlots === 'function')
      ? window.getNormalizedBagSlots()
      : ((window.ActionEngine && window.ActionEngine.state && Array.isArray(window.ActionEngine.state.bag)) ? window.ActionEngine.state.bag : []);
    const materials = [];
    const repairTargets = [];
    slots.forEach(s => {
      if (!s || !s.id || !(Number(s.count) > 0)) return;
      const isCrafted = Boolean(s.crafted || s.craftKind === 'tool' || s.craftKind === 'food' || s.equipSlot);
      if (isCrafted) {
        const dur = Number(s.durability);
        const maxDur = Number(s.maxDurability || 5);
        if (s.craftKind !== 'food' && Number.isFinite(dur) && dur < maxDur) {
          repairTargets.push({
            key: String(s.name || s.id),
            label: `${resolveHumanItemDisplayLabel(s)}（耐久 ${dur}/${maxDur}）`
          });
        }
        return;
      }
      if (s.id === 'fishing_rod' || s.id === 'empty_bottle') return;
      materials.push({
        id: s.id,
        label: resolveHumanItemDisplayLabel(s),
        count: Math.floor(Number(s.count) || 0),
        isFood: isHumanFoodMaterialId(s.id)
      });
    });

    // 装着中の傷んだ装備も修理候補に含める
    const AE = window.ActionEngine;
    const eqState = (AE && typeof AE.getEquipmentState === 'function') ? AE.getEquipmentState() : null;
    if (eqState && typeof eqState === 'object') {
      ['mobility', 'wear', 'tool'].forEach(slotKey => {
        const eq = eqState[slotKey];
        if (!eq || !eq.id) return;
        const dur = Number(eq.durability);
        const maxDur = Number(eq.maxDurability || 5);
        if (Number.isFinite(dur) && dur < maxDur) {
          repairTargets.push({
            key: String(eq.name || eq.id),
            label: `${resolveHumanItemDisplayLabel(eq)}（装着中・耐久 ${dur}/${maxDur}）`
          });
        }
      });
    }
    return { materials, repairTargets };
  }

  function getAdjacentStructuresForHumanBuild() {
    const VW = window.VoxelWorld;
    const AE = window.ActionEngine;
    if (!VW || typeof VW.findAdjacentStructures8 !== 'function') return [];
    const pos = (AE && typeof AE.getRobotPos === 'function')
      ? AE.getRobotPos()
      : ((typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : { x: 2, y: 0, z: 2 });
    return VW.findAdjacentStructures8(Math.round(pos.x), Math.round(pos.y), Math.round(pos.z)) || [];
  }

  function countSelectedMat(arr, matId) {
    return arr.filter(x => x === matId).length;
  }

  function renderHumanCraftModal() {
    const body = document.getElementById('hc-scroll-body');
    const submitBtn = document.getElementById('btn-hc-submit');
    const tabCraft = document.getElementById('tab-hc-craft');
    const tabBuild = document.getElementById('tab-hc-build');
    if (!body) return;

    if (tabCraft) tabCraft.classList.toggle('active', hcState.tab === 'craft');
    if (tabBuild) tabBuild.classList.toggle('active', hcState.tab === 'build');

    const { materials, repairTargets } = collectHumanCraftBagSummary();
    const nonFoodMats = materials.filter(m => !m.isFood);
    const adjStructs = getAdjacentStructuresForHumanBuild();

    body.innerHTML = '';

    if (hcState.tab === 'craft') {
      // 修理候補があるときは修理セクションを表示
      if (repairTargets.length > 0) {
        const subBar = document.createElement('div');
        subBar.className = 'hc-submode-bar';
        [
          ['create', '🛠️ 新しくつくる'],
          ['repair', `🔧 修理する（${repairTargets.length}件）`]
        ].forEach(([mKey, label]) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'hc-submode-btn' + (hcState.craftMode === mKey ? ' active' : '');
          b.textContent = label;
          b.onclick = () => { hcState.craftMode = mKey; renderHumanCraftModal(); };
          subBar.appendChild(b);
        });
        body.appendChild(subBar);
      } else {
        hcState.craftMode = 'create';
      }

      if (hcState.craftMode === 'repair') {
        if (!repairTargets.some(r => r.key === hcState.repairTarget)) {
          hcState.repairTarget = repairTargets[0] ? repairTargets[0].key : '';
        }
        if (!nonFoodMats.some(m => m.id === hcState.repairMat)) {
          hcState.repairMat = nonFoodMats[0] ? nonFoodMats[0].id : '';
        }

        const secTarget = document.createElement('div');
        secTarget.className = 'hc-section';
        secTarget.innerHTML = '<div class="hc-section-title"><span>🔧 修理する道具・装備</span></div>';
        const tGrid = document.createElement('div');
        tGrid.className = 'hc-chip-grid';
        repairTargets.forEach(rt => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'hc-chip' + (hcState.repairTarget === rt.key ? ' active' : '');
          b.textContent = rt.label;
          b.onclick = () => { hcState.repairTarget = rt.key; renderHumanCraftModal(); };
          tGrid.appendChild(b);
        });
        secTarget.appendChild(tGrid);
        body.appendChild(secTarget);

        const secMat = document.createElement('div');
        secMat.className = 'hc-section';
        secMat.innerHTML = '<div class="hc-section-title"><span>📦 使う素材（非食料1個）</span></div>';
        const mGrid = document.createElement('div');
        mGrid.className = 'hc-chip-grid';
        if (!nonFoodMats.length) {
          mGrid.innerHTML = '<span class="hc-sub-note">修理に使える素材がありません</span>';
        } else {
          nonFoodMats.forEach(m => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'hc-chip' + (hcState.repairMat === m.id ? ' active' : '');
            b.textContent = `${m.label} ×${m.count}`;
            b.onclick = () => { hcState.repairMat = m.id; renderHumanCraftModal(); };
            mGrid.appendChild(b);
          });
        }
        secMat.appendChild(mGrid);
        body.appendChild(secMat);

        if (submitBtn) {
          const ready = Boolean(hcState.repairTarget && hcState.repairMat);
          submitBtn.textContent = '🔧 修理する';
          submitBtn.disabled = !ready;
        }
        return;
      }

      // 新規工作モード
      const secSel = document.createElement('div');
      secSel.className = 'hc-section';
      secSel.innerHTML = `<div class="hc-section-title"><span>📦 素材を2〜3個選ぶ</span><span class="hc-sub-note">${hcState.craftMats.length} / 3個</span></div>`;

      const selBar = document.createElement('div');
      selBar.className = 'hc-selected-bar';
      if (!hcState.craftMats.length) {
        selBar.innerHTML = '<span class="hc-sub-note">下の素材をタップして追加（タップで外せます）</span>';
      } else {
        hcState.craftMats.forEach((mid, idx) => {
          const tag = document.createElement('span');
          tag.className = 'hc-sel-tag';
          tag.textContent = `${resolveHumanItemDisplayLabel(mid)} ✕`;
          tag.onclick = () => { hcState.craftMats.splice(idx, 1); renderHumanCraftModal(); };
          selBar.appendChild(tag);
        });
      }
      secSel.appendChild(selBar);

      const mGrid = document.createElement('div');
      mGrid.className = 'hc-chip-grid';
      if (!materials.length) {
        mGrid.innerHTML = '<span class="hc-sub-note">持ち物に工作素材がありません</span>';
      } else {
        materials.forEach(m => {
          const used = countSelectedMat(hcState.craftMats, m.id);
          const rem = m.count - used;
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'hc-chip' + (used > 0 ? ' active' : '');
          b.disabled = hcState.craftMats.length >= 3 || rem <= 0;
          b.textContent = `${m.label} (${rem})`;
          b.onclick = () => {
            if (hcState.craftMats.length < 3 && rem > 0) {
              hcState.craftMats.push(m.id);
              renderHumanCraftModal();
            }
          };
          mGrid.appendChild(b);
        });
      }
      secSel.appendChild(mGrid);
      body.appendChild(secSel);

      // ねらいチップ
      const secPreset = document.createElement('div');
      secPreset.className = 'hc-section';
      secPreset.innerHTML = '<div class="hc-section-title"><span>🎯 ねらいを選ぶ</span></div>';
      const pGrid = document.createElement('div');
      pGrid.className = 'hc-chip-grid';
      Object.values(HUMAN_CRAFT_PRESETS).forEach(p => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hc-chip' + (hcState.craftPreset === p.key ? ' active' : '');
        b.textContent = p.label;
        b.onclick = () => { hcState.craftPreset = p.key; renderHumanCraftModal(); };
        pGrid.appendChild(b);
      });
      secPreset.appendChild(pGrid);
      body.appendChild(secPreset);

      // 色＆名前（空欄自動補完）
      const secOpt = document.createElement('div');
      secOpt.className = 'hc-section';
      secOpt.innerHTML = '<div class="hc-section-title"><span>🎨 色・名前（空欄でおまかせ命名）</span></div>';
      const cGrid = document.createElement('div');
      cGrid.className = 'hc-chip-grid';
      HUMAN_DESIGN_COLORS.forEach(c => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'hc-color-dot' + (hcState.craftColor === c.hex ? ' active' : '');
        dot.style.background = c.hex;
        dot.title = c.label;
        dot.onclick = () => { hcState.craftColor = c.hex; renderHumanCraftModal(); };
        cGrid.appendChild(dot);
      });
      secOpt.appendChild(cGrid);

      const nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.className = 'setting-input';
      nameInp.maxLength = 24;
      nameInp.placeholder = '名前（空欄なら自動で名前をつけます）';
      nameInp.value = hcState.craftName;
      nameInp.oninput = (e) => { hcState.craftName = e.target.value; };
      secOpt.appendChild(nameInp);
      body.appendChild(secOpt);

      if (submitBtn) {
        submitBtn.textContent = '🛠️ 工作する';
        submitBtn.disabled = hcState.craftMats.length < 2;
      }
      return;
    }

    // --- 建築タブ ---
    if (adjStructs.length > 0) {
      const subBar = document.createElement('div');
      subBar.className = 'hc-submode-bar';
      [
        ['new', '🏗️ 新しく建てる'],
        ['upgrade', `🔧 隣の建築に足す・修繕（${adjStructs.length}棟）`]
      ].forEach(([mKey, label]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hc-submode-btn' + (hcState.buildMode === mKey ? ' active' : '');
        b.textContent = label;
        b.onclick = () => { hcState.buildMode = mKey; renderHumanCraftModal(); };
        subBar.appendChild(b);
      });
      body.appendChild(subBar);
    } else {
      hcState.buildMode = 'new';
    }

    // 隣接建築選択（upgrade時）
    if (hcState.buildMode === 'upgrade') {
      if (!adjStructs.some(s => s && s.code === hcState.upgradeTargetCode)) {
        hcState.upgradeTargetCode = adjStructs[0] ? adjStructs[0].code : '';
      }
      const secAdj = document.createElement('div');
      secAdj.className = 'hc-section';
      secAdj.innerHTML = '<div class="hc-section-title"><span>🏠 対象の建築（周囲8マス）</span></div>';
      const aGrid = document.createElement('div');
      aGrid.className = 'hc-chip-grid';
      adjStructs.forEach(s => {
        const stTag = s.buildState === 'building' ? '建設中' : `Lv${s.level || 1}`;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hc-chip warm' + (hcState.upgradeTargetCode === s.code ? ' active' : '');
        b.textContent = `[${s.code}]${s.name || '建築'}（${stTag}）`;
        b.onclick = () => { hcState.upgradeTargetCode = s.code; renderHumanCraftModal(); };
        aGrid.appendChild(b);
      });
      secAdj.appendChild(aGrid);
      body.appendChild(secAdj);
    }

    // 非食料素材1〜4個選択
    const secMat = document.createElement('div');
    secMat.className = 'hc-section';
    secMat.innerHTML = `<div class="hc-section-title"><span>🧱 使う素材（非食料1〜4個）</span><span class="hc-sub-note">${hcState.buildMats.length} / 4個</span></div>`;
    const selBar = document.createElement('div');
    selBar.className = 'hc-selected-bar';
    if (!hcState.buildMats.length) {
      selBar.innerHTML = '<span class="hc-sub-note">下の素材をタップして追加（タップで外せます）</span>';
    } else {
      hcState.buildMats.forEach((mid, idx) => {
        const tag = document.createElement('span');
        tag.className = 'hc-sel-tag';
        tag.textContent = `${resolveHumanItemDisplayLabel(mid)} ✕`;
        tag.onclick = () => { hcState.buildMats.splice(idx, 1); renderHumanCraftModal(); };
        selBar.appendChild(tag);
      });
    }
    secMat.appendChild(selBar);

    const mGrid = document.createElement('div');
    mGrid.className = 'hc-chip-grid';
    if (!nonFoodMats.length) {
      mGrid.innerHTML = '<span class="hc-sub-note">持ち物に建築できる素材がありません</span>';
    } else {
      nonFoodMats.forEach(m => {
        const used = countSelectedMat(hcState.buildMats, m.id);
        const rem = m.count - used;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hc-chip' + (used > 0 ? ' active' : '');
        b.disabled = hcState.buildMats.length >= 4 || rem <= 0;
        b.textContent = `${m.label} (${rem})`;
        b.onclick = () => {
          if (hcState.buildMats.length < 4 && rem > 0) {
            hcState.buildMats.push(m.id);
            renderHumanCraftModal();
          }
        };
        mGrid.appendChild(b);
      });
    }
    secMat.appendChild(mGrid);
    body.appendChild(secMat);

    if (hcState.buildMode === 'new') {
      // スタイル5種
      const secStyle = document.createElement('div');
      secStyle.className = 'hc-section';
      secStyle.innerHTML = '<div class="hc-section-title"><span>🏠 種類を選ぶ</span></div>';
      const sGrid = document.createElement('div');
      sGrid.className = 'hc-chip-grid';
      Object.values(HUMAN_BUILD_STYLES).forEach(st => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hc-chip' + (hcState.buildStyle === st.key ? ' active' : '');
        b.textContent = st.label;
        b.onclick = () => { hcState.buildStyle = st.key; renderHumanCraftModal(); };
        sGrid.appendChild(b);
      });
      secStyle.appendChild(sGrid);
      body.appendChild(secStyle);

      // 設置方向
      const secDir = document.createElement('div');
      secDir.className = 'hc-section';
      secDir.innerHTML = '<div class="hc-section-title"><span>🧭 建てる向き</span></div>';
      const dGrid = document.createElement('div');
      dGrid.className = 'hc-chip-grid';
      HUMAN_BUILD_DIR_OPTIONS.forEach(d => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'hc-chip' + (hcState.buildDir === d.val ? ' active' : '');
        b.textContent = d.label;
        b.onclick = () => { hcState.buildDir = d.val; renderHumanCraftModal(); };
        dGrid.appendChild(b);
      });
      secDir.appendChild(dGrid);
      body.appendChild(secDir);

      // 色＆名前
      const secOpt = document.createElement('div');
      secOpt.className = 'hc-section';
      secOpt.innerHTML = '<div class="hc-section-title"><span>🎨 色・名前（空欄でおまかせ命名）</span></div>';
      const cGrid = document.createElement('div');
      cGrid.className = 'hc-chip-grid';
      HUMAN_DESIGN_COLORS.forEach(c => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'hc-color-dot' + (hcState.buildColor === c.hex ? ' active' : '');
        dot.style.background = c.hex;
        dot.title = c.label;
        dot.onclick = () => { hcState.buildColor = c.hex; renderHumanCraftModal(); };
        cGrid.appendChild(dot);
      });
      secOpt.appendChild(cGrid);

      const nameInp = document.createElement('input');
      nameInp.type = 'text';
      nameInp.className = 'setting-input';
      nameInp.maxLength = 24;
      nameInp.placeholder = '名前（空欄なら自動で名前をつけます）';
      nameInp.value = hcState.buildName;
      nameInp.oninput = (e) => { hcState.buildName = e.target.value; };
      secOpt.appendChild(nameInp);
      body.appendChild(secOpt);
    }

    if (submitBtn) {
      const ready = hcState.buildMode === 'upgrade'
        ? Boolean(hcState.upgradeTargetCode && hcState.buildMats.length >= 1)
        : (hcState.buildMats.length >= 1);
      submitBtn.textContent = hcState.buildMode === 'upgrade' ? '🔧 素材を足す・修繕' : '🏗️ 建てる';
      submitBtn.disabled = !ready;
    }
  }

  function openHumanCraftModal(initialTab = 'craft') {
    if (typeof window.closeFanMenu === 'function') window.closeFanMenu();
    if (typeof window.cancelBagAcquireModalAnimation === 'function') window.cancelBagAcquireModalAnimation(true);
    hcState.tab = (initialTab === 'build') ? 'build' : 'craft';
    hcState.craftMats = [];
    hcState.buildMats = [];
    hcState.craftName = '';
    hcState.buildName = '';
    renderHumanCraftModal();
    if (typeof window.openModal === 'function') {
      window.openModal('modal-human-craft');
    } else {
      const m = document.getElementById('modal-human-craft');
      if (m) { m.style.display = 'flex'; m.classList.add('active'); }
    }
  }
  window.openHumanCraftModal = openHumanCraftModal;

  function submitHumanCraftModal() {
    if (!CORE || typeof CORE.executeTurnDecision !== 'function') return;
    let dec = null;
    if (hcState.tab === 'craft') {
      dec = hcState.craftMode === 'repair'
        ? buildHumanCraftDecision({ mode: 'repair', repairTarget: hcState.repairTarget, repairMaterial: hcState.repairMat })
        : buildHumanCraftDecision({
            mode: 'create',
            materials: hcState.craftMats,
            preset: hcState.craftPreset,
            color: hcState.craftColor,
            name: hcState.craftName
          });
    } else {
      dec = hcState.buildMode === 'upgrade'
        ? buildHumanBuildDecision({ mode: 'upgrade', targetCode: hcState.upgradeTargetCode, materials: hcState.buildMats })
        : buildHumanBuildDecision({
            mode: 'new',
            materials: hcState.buildMats,
            style: hcState.buildStyle,
            color: hcState.buildColor,
            dir: hcState.buildDir,
            name: hcState.buildName
          });
    }
    if (!dec) return;
    if (typeof window.closeModal === 'function') {
      window.closeModal('modal-human-craft');
    } else {
      const m = document.getElementById('modal-human-craft');
      if (m) { m.style.display = 'none'; m.classList.remove('active'); }
    }
    CORE.executeTurnDecision(dec, { source: 'manual', skipThoughtPause: true });
  }

  function bindHumanCraftModalEvents() {
    const tabCraft = document.getElementById('tab-hc-craft');
    const tabBuild = document.getElementById('tab-hc-build');
    const submitBtn = document.getElementById('btn-hc-submit');
    if (tabCraft && !tabCraft._hcBound) {
      tabCraft._hcBound = true;
      tabCraft.onclick = () => { hcState.tab = 'craft'; renderHumanCraftModal(); };
    }
    if (tabBuild && !tabBuild._hcBound) {
      tabBuild._hcBound = true;
      tabBuild.onclick = () => { hcState.tab = 'build'; renderHumanCraftModal(); };
    }
    if (submitBtn && !submitBtn._hcBound) {
      submitBtn._hcBound = true;
      submitBtn.onclick = submitHumanCraftModal;
    }
  }

  function syncHumanControlButtonsLock(lockedOverride) {
    const panel = document.getElementById('human-control-panel');
    if (!panel) return;
    const locked = (lockedOverride !== undefined)
      ? Boolean(lockedOverride)
      : Boolean(CORE && typeof CORE.isActionLocked === 'function' && CORE.isActionLocked());
    const btns = panel.querySelectorAll('button[data-human-turn-btn="1"]');
    btns.forEach(b => {
      b.disabled = locked;
    });
  }
  window.syncHumanControlButtonsLock = syncHumanControlButtonsLock;

  function injectHumanControlUI() {
    bindHumanCraftModalEvents();
    const bottomPanel = document.getElementById('bottom-panel');
    if (!bottomPanel || document.getElementById('human-control-panel')) return;

    const panel = document.createElement('div');
    panel.id = 'human-control-panel';
    panel.innerHTML = `
      <div class="human-top-bar">
        <div class="human-top-left">
          <span class="human-mode-badge">👤 操作</span>
          <div class="human-step-chips" id="human-step-chips"></div>
        </div>
        <div style="display:flex;align-items:center;gap:4px;flex-shrink:0;">
          <button type="button" class="human-more-mini-btn" id="btn-human-more">⋯ 他</button>
          <button type="button" class="human-switch-ai-btn" id="btn-switch-ai-mode">🤖 AIへ</button>
        </div>
      </div>
      <div class="human-sleep-bar" id="human-sleep-bar">
        <div class="human-sleep-title" id="human-sleep-title">💤 すやすや睡眠中</div>
        <div class="human-sleep-btn-row">
          <button type="button" class="human-sleep-btn" id="btn-human-sleep-one" data-human-turn-btn="1">▶ 1ターン進める</button>
          <button type="button" class="human-sleep-btn auto" id="btn-human-sleep-auto">⏩ 起きるまで自動</button>
        </div>
      </div>
      <div class="human-main-grid" id="human-main-grid">
        <div class="human-dpad" id="human-dpad"></div>
        <div class="human-actions-grid" id="human-actions-grid">
          <button type="button" class="human-act-btn primary" id="btn-human-interact" data-human-turn-btn="1">🔍 調べる</button>
          <button type="button" class="human-act-btn" id="btn-human-dig" data-human-turn-btn="1">⛏️ 掘る</button>
          <button type="button" class="human-act-btn warm" id="btn-human-pickup" data-human-turn-btn="1">🤲 拾う</button>
          <button type="button" class="human-act-btn primary" id="btn-human-drink-rest" data-human-turn-btn="1">💧 飲む</button>
          <button type="button" class="human-act-btn warm" id="btn-human-craft" data-human-turn-btn="1">🔨 つくる</button>
          <button type="button" class="human-act-btn sleep" id="btn-human-sleep" data-human-turn-btn="1">💤 眠る</button>
        </div>
      </div>
      <div class="human-extra-row" id="human-extra-row">
        <button type="button" class="human-extra-btn" id="btn-human-extra-bag">🎒 持ち物</button>
        <button type="button" class="human-extra-btn" id="btn-human-extra-point" data-human-turn-btn="1">✨ 確認</button>
        <button type="button" class="human-extra-btn" id="btn-human-extra-posture" data-human-turn-btn="1">🧎 しゃがむ</button>
        <button type="button" class="human-extra-btn" id="btn-human-extra-play" data-human-turn-btn="1">🎵 遊ぶ</button>
        <button type="button" class="human-extra-btn" id="btn-human-extra-push" data-human-turn-btn="1">✋ 押す</button>
      </div>
    `;
    bottomPanel.appendChild(panel);

    const dpad = document.getElementById('human-dpad');
    if (dpad) {
      const cells = [
        ['↖', '左前'], ['↑', '前'], ['↗', '右前'],
        ['←', '左'],   ['👀', null], ['→', '右'],
        ['↙', '左後'], ['↓', '後'], ['↘', '右後']
      ];
      cells.forEach(([label, rel]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'human-dir-btn' + (rel === null ? ' center' : '');
        b.dataset.humanTurnBtn = '1';
        b.textContent = label;
        b.title = rel ? `${rel}へ移動` : 'まわりを見わたす';
        b.onclick = () => {
          if (rel === null) {
            runHumanCommand({ action: 'posture', dir: 'なし', n: 1, target: '観察' });
          } else {
            runHumanCommand({ action: 'move', dir: rel, n: humanSelectedStepN, target: 'なし' });
          }
        };
        dpad.appendChild(b);
      });
    }

    const bind = (id, fn) => {
      const el = document.getElementById(id);
      if (el) el.onclick = fn;
    };
    bind('btn-switch-ai-mode', () => {
      if (typeof window.setControlMode === 'function') window.setControlMode('ai', { toast: true });
    });
    bind('btn-human-sleep-one', () => runHumanCommand({ action: 'sleep', dir: 'なし', n: 1, target: 'なし' }));
    bind('btn-human-sleep-auto', () => startHumanAutoSleep());
    bind('btn-human-interact', () => runHumanCommand({ action: 'interact', dir: 'auto', n: 1, target: 'なし' }));
    bind('btn-human-dig', () => runHumanCommand({ action: 'dig', dir: 'auto', n: 1, target: 'なし' }));
    bind('btn-human-pickup', () => runHumanCommand({ action: 'pickup', dir: 'auto', n: 1, target: 'なし' }));
    bind('btn-human-drink-rest', () => {
      const nearSpring = hasNearbySpringForHuman();
      if (nearSpring) {
        runHumanCommand({ action: 'drink', dir: 'auto', n: 1, target: '湧き水' });
      } else {
        runHumanCommand({ action: 'rest', dir: 'なし', n: 1, target: 'なし' });
      }
    });
    bind('btn-human-craft', () => openHumanCraftModal('craft'));
    bind('btn-human-sleep', () => runHumanCommand({ action: 'sleep', dir: 'なし', n: 1, target: 'なし' }));
    bind('btn-human-more', () => {
      humanExtraRowOpen = !humanExtraRowOpen;
      const moreBtn = document.getElementById('btn-human-more');
      if (moreBtn) moreBtn.classList.toggle('open', humanExtraRowOpen);
      const extraRow = document.getElementById('human-extra-row');
      if (extraRow) extraRow.classList.toggle('open', humanExtraRowOpen);
      if (typeof window.syncDebugManualPadPosition === 'function') window.syncDebugManualPadPosition();
    });
    bind('btn-human-extra-bag', () => {
      if (typeof window.openRobotBagModal === 'function') window.openRobotBagModal();
    });
    bind('btn-human-extra-point', () => runHumanCommand({ action: 'point', dir: '前', n: 1, target: 'なし' }));
    bind('btn-human-extra-posture', () => {
      const isCrawl = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture === 'crawl');
      runHumanCommand({ action: 'posture', dir: 'なし', n: 1, target: isCrawl ? '立つ' : 'しゃがむ' });
    });
    bind('btn-human-extra-play', () => runHumanCommand({ action: 'play', dir: 'なし', n: 1, target: 'なし' }));
    bind('btn-human-extra-push', () => runHumanCommand({ action: 'push', dir: 'auto', n: 1, target: 'なし' }));
  }

  function syncHumanControlModeUI(modeOverride) {
    injectHumanControlUI();
    const mode = modeOverride || ((typeof window.getControlMode === 'function') ? window.getControlMode() : 'ai');
    const isHuman = (mode === 'human');

    const bottomPanel = document.getElementById('bottom-panel');
    const loopVis = document.getElementById('true-loop-visualizer');
    const actionRow = document.getElementById('action-auto-row');
    const humanPanel = document.getElementById('human-control-panel');
    const fanWrap = document.getElementById('fan-menu-wrapper');

    if (bottomPanel) bottomPanel.classList.toggle('human-mode', isHuman);
    if (loopVis) loopVis.style.display = isHuman ? 'none' : 'flex';
    if (actionRow) actionRow.style.display = isHuman ? 'none' : 'flex';
    if (humanPanel) humanPanel.classList.toggle('active', isHuman);
    if (fanWrap) fanWrap.classList.toggle('human-mode-offset', isHuman);

    if (isHuman) {
      syncHumanStepChipsUI();
      syncHumanContextButtonsUI();
      syncHumanSleepBarUI();
      syncHumanControlButtonsLock();
    } else if (humanAutoSleepRunning) {
      stopHumanAutoSleep('AIモード復帰');
    }

    if (typeof window.syncControlModeSelectUI === 'function') window.syncControlModeSelectUI();
    if (typeof window.syncDebugManualPadPosition === 'function') window.syncDebugManualPadPosition();
  }
  window.syncHumanControlModeUI = syncHumanControlModeUI;

  function injectVisionControlsUI() {
    injectTrueLoopVisualizer();
    injectAutoPlayButton();
    injectHumanControlUI();
    syncHumanControlModeUI();
    syncDiaryNotebookPanel();

    const settingsModal = document.getElementById('modal-settings');
    if (settingsModal && !document.getElementById('setting-auto-interval')) {
      const commPanel = document.getElementById('settings-tab-panel-comm') || settingsModal;
      const commCard = commPanel.querySelector('.comm-toggle-card');
      const group = document.createElement('div');
      group.className = 'setting-group';
      group.style.cssText = 'background:#f0f9ff;border:1.5px solid #7dd3fc;border-radius:12px;padding:8px 10px;gap:6px;';
      const intervalOptsHtml = AUTO_INTERVAL_OPTIONS.map(o => `<option value="${o.ms}">${o.label}</option>`).join('');
      const intervalLabelText = AUTO_PLAY_LOCKED
        ? '🔒 自動思考の実行間隔（一時停止・暗転中）'
        : '▶ 自動思考の実行間隔（6段階）';
      const intervalSelectClass = AUTO_PLAY_LOCKED ? 'setting-input locked-dark' : 'setting-input';
      const intervalDisabledAttr = AUTO_PLAY_LOCKED ? 'disabled' : '';

      group.innerHTML = `
        <label class="setting-label" style="color:${AUTO_PLAY_LOCKED ? '#64748b' : '#0369a1'};">${intervalLabelText}</label>
        <select id="setting-auto-interval" class="${intervalSelectClass}" ${intervalDisabledAttr}>${intervalOptsHtml}</select>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
          <button type="button" id="btn-settings-rewind-turn" class="btn-sub" style="padding:7px;font-size:11px;font-weight:900;background:#fffbeb;border:1.5px solid #f59e0b;color:#92400e;">◀ 戻す</button>
          <button type="button" id="btn-settings-forward-turn" class="btn-sub" style="padding:7px;font-size:11px;font-weight:900;background:#fffbeb;border:1.5px solid #f59e0b;color:#92400e;">▶ 進む</button>
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-size:12px;font-weight:800;color:#0369a1;">
          <input type="checkbox" id="setting-observe-cam" ${isObserveCloseupEnabled() ? 'checked' : ''}>
          🎥 食べる・飲む・遊ぶの3秒アップ観察
        </label>
        <button type="button" id="btn-open-vision-mon-from-settings" class="btn-sub" style="padding:6px;font-size:11px;">📡 通信レポート・タイムマシンを開く</button>
      `;
      if (commCard && commCard.parentNode) commCard.parentNode.insertBefore(group, commCard.nextSibling);
      else commPanel.appendChild(group);

      const intSel = document.getElementById('setting-auto-interval');
      if (intSel) {
        intSel.value = String(getAutoIntervalMs());
        intSel.addEventListener('change', () => {
          if (AUTO_PLAY_LOCKED) return;
          if (typeof safeStorage !== 'undefined') safeStorage.setItem(AUTO_INTERVAL_KEY, intSel.value);
        });
      }
      const observeChk = document.getElementById('setting-observe-cam');
      if (observeChk) observeChk.addEventListener('change', () => setObserveCloseupEnabled(observeChk.checked));
      const setRewindBtn = document.getElementById('btn-settings-rewind-turn');
      if (setRewindBtn) setRewindBtn.addEventListener('click', () => handleRewindClick(true));

      const setForwardBtn = document.getElementById('btn-settings-forward-turn');
      if (setForwardBtn) setForwardBtn.addEventListener('click', () => handleForwardClick(true));

      const openBtn = document.getElementById('btn-open-vision-mon-from-settings');
      if (openBtn) openBtn.addEventListener('click', () => { if (typeof closeModal === 'function') closeModal('modal-settings'); openVisionMonitor(); });
    }

    const sideCol = document.getElementById('side-icon-column');
    if (sideCol && !document.getElementById('ai-vision-btn')) {
      const btn = document.createElement('div');
      btn.id = 'ai-vision-btn'; btn.className = 'side-circle-btn';
      btn.title = '📡 通信レポート'; btn.innerText = '👁️';
      btn.addEventListener('click', () => openVisionMonitor());
      sideCol.appendChild(btn);
    }

    if (!document.getElementById('modal-ai-vision')) {
      const overlay = document.createElement('div');
      overlay.id = 'modal-ai-vision';
      overlay.className = 'modal-overlay';
      overlay.style.cssText = 'display:none;z-index:2000;padding:12px 10px;box-sizing:border-box;';
      overlay.innerHTML = `
        <div class="modal-content" style="max-height:88vh;overflow:hidden;display:flex;flex-direction:column;gap:0;box-sizing:border-box;padding:12px 12px;">
          <div id="mon-fixed-header" style="flex-shrink:0;display:flex;flex-direction:column;gap:7px;padding-bottom:8px;border-bottom:1px solid #e2e8f0;background:#ffffff;">
            <div class="modal-title" style="font-size:14px;margin:0;padding:0;text-align:left;">📡 通信レポート</div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
              <button type="button" id="btn-tab-before" style="padding:7px 6px;border:none;border-radius:8px;font-size:11px;font-weight:900;cursor:pointer;">⏪ 今すぐ考える前</button>
              <button type="button" id="btn-tab-after"  style="padding:7px 6px;border:none;border-radius:8px;font-size:11px;font-weight:900;cursor:pointer;">⏩ 考えた結果</button>
            </div>
          </div>

          <div id="mon-scroll-body" data-allow-inner-scroll="1" style="flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;touch-action:pan-y;overscroll-behavior:contain;display:flex;flex-direction:column;gap:8px;padding:9px 2px 10px;">
            <div style="flex-shrink:0;display:flex;flex-direction:column;gap:4px;">
              <div style="font-size:11.5px;font-weight:900;color:#166534;">🤖 ロボットからの返信</div>
              <div id="mon-reply-summary" style="background:#f0fdf4;border:1.5px solid #86efac;color:#14532d;padding:8px 9px;border-radius:9px;font-size:11px;line-height:1.5;word-break:break-word;"></div>
            </div>

            <div id="mon-meta" style="flex-shrink:0;font-size:10px;font-weight:800;color:#0369a1;background:#f0f9ff;padding:5px 8px;border-radius:8px;border:1px solid #bae6fd;"></div>

            <div id="mon-tm-box" style="flex-shrink:0;background:#fffbeb;border:1.5px solid #f59e0b;border-radius:9px;padding:6px 7px;display:flex;flex-direction:column;gap:5px;">
              <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;">
                <button type="button" id="btn-mon-rewind-turn" aria-label="1ターン戻す" style="padding:8px 4px;border:1.5px solid #d97706;border-radius:8px;background:#fef3c7;color:#92400e;font-size:15px;font-weight:900;cursor:pointer;line-height:1;">◀</button>
                <button type="button" id="btn-mon-replay-turn" aria-label="再テスト" style="padding:8px 4px;border:1.5px solid #0284c7;border-radius:8px;background:#e0f2fe;color:#075985;font-size:15px;font-weight:900;cursor:pointer;line-height:1;">■</button>
                <button type="button" id="btn-mon-forward-turn" aria-label="1ターン進む" style="padding:8px 4px;border:1.5px solid #d97706;border-radius:8px;background:#fef3c7;color:#92400e;font-size:15px;font-weight:900;cursor:pointer;line-height:1;">▶</button>
              </div>
              <div id="mon-tm-hint" style="font-size:9.5px;font-weight:800;color:#92400e;line-height:1.35;text-align:center;"></div>
            </div>

            <div id="mon-img-wrap" style="flex-shrink:0;background:#0f172a;padding:6px;border-radius:10px;">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:5px;">
                <span style="font-size:11px;color:#f8fafc;font-weight:900;">📷 AI視点プレビュー（前方180°＋真上・真下）</span>
                <span style="font-size:9.5px;color:#94a3b8;font-weight:800;">将来用・送信なし</span>
              </div>
              <div style="position:relative;width:100%;overflow:hidden;border-radius:8px;border:1px solid #38bdf8;background:#020617;">
                <img id="mon-img" style="display:block;width:100%;height:auto;" alt="AI視点プレビュー">
              </div>
            </div>
          </div>

          <div id="mon-fixed-footer" style="flex-shrink:0;display:flex;flex-direction:column;gap:6px;padding-top:8px;border-top:1px solid #e2e8f0;background:#ffffff;">
            <button type="button" id="btn-copy-turn-report" class="btn-primary" style="padding:8px;font-size:11.5px;font-weight:900;background:#0ea5e9;">📋 1ターン答え合わせをコピペ</button>
            <button type="button" id="btn-close-vision-mon" class="btn-sub" style="font-size:11.5px;">閉じる</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);

      document.getElementById('btn-close-vision-mon').onclick = closeVisionMonitor;
      document.getElementById('btn-tab-before').onclick = () => renderUnifiedMonitor('before');
      document.getElementById('btn-tab-after').onclick = () => renderUnifiedMonitor('after');
      document.getElementById('btn-mon-rewind-turn').onclick = () => handleRewindClick(false);
      document.getElementById('btn-mon-replay-turn').onclick = () => handleReplayClick();
      document.getElementById('btn-mon-forward-turn').onclick = () => handleForwardClick(false);

      const copyBtn = document.getElementById('btn-copy-turn-report');
      if (copyBtn) {
        copyBtn.onclick = async () => {
          const ok = await copyTextToClipboard(buildTurnCopyText());
          if (ok) {
            const orig = copyBtn.innerText;
            copyBtn.innerText = '✅ コピーしました！';
            copyBtn.style.background = '#16a34a';
            if (typeof showToast === 'function') showToast('📋 1ターン答え合わせをコピーしました');
            setTimeout(() => { copyBtn.innerText = orig; copyBtn.style.background = '#0ea5e9'; }, 1800);
          }
        };
      }
    }
    enablePinchZoomOnAllModals();
    syncTimeMachineButtonsUI();
    syncDiaryNotebookPanel();
  }

  SYS.ui = {
    openVisionMonitor, closeVisionMonitor,
    enablePinchZoomOnAllModals, resetAllModalZooms,
    buildTurnCopyText, setAutoPlay, stopAutoPlay, isAutoPlay: () => !AUTO_PLAY_LOCKED && autoPlayEnabled,
    setTrueLoopState, syncTimeMachineButtonsUI, syncDiaryNotebookPanel,
    syncHumanControlModeUI, syncHumanControlButtonsLock, resolveHumanAutoDir,
    buildHumanCraftDecision, buildHumanBuildDecision, resolveHumanTapDecision, openHumanCraftModal,
    startHumanAutoSleep, stopHumanAutoSleep
  };

  injectVisionControlsUI();
  setTimeout(() => {
    enablePinchZoomOnAllModals();
    syncTimeMachineButtonsUI();
    syncDiaryNotebookPanel();
    syncHumanControlModeUI();
  }, 500);
  CORE.setEnabled(ST.commEnabled);
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
})();
