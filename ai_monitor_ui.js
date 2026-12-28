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
    if (autoTimerId) clearTimeout(autoTimerId);
    autoTimerId = setTimeout(runAutoTick, delayMs);
  }

  async function runAutoTick() {
    autoTimerId = null;
    if (AUTO_PLAY_LOCKED || !autoPlayEnabled) { stopAutoPlay(); return; }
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

    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.id = 'btn-auto-play';
    autoBtn.style.cssText = 'flex:0 0 88px;border-radius:12px;border:2px solid #334155;font-size:12px;font-weight:900;padding:0 6px;transition:background 0.15s ease;';
    autoBtn.onclick = () => setAutoPlay(!autoPlayEnabled);
    row.appendChild(autoBtn);
    updateAutoPlayButtonUI();
  }

  function injectVisionControlsUI() {
    injectTrueLoopVisualizer();
    injectAutoPlayButton();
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
    setTrueLoopState, syncTimeMachineButtonsUI, syncDiaryNotebookPanel
  };

  injectVisionControlsUI();
  setTimeout(() => {
    enablePinchZoomOnAllModals();
    syncTimeMachineButtonsUI();
    syncDiaryNotebookPanel();
  }, 500);
  CORE.setEnabled(ST.commEnabled);
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;
})();
