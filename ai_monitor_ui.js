// ============================================================================
// 【分割AI通信モジュール 4/4：ai_monitor_ui.js】
// ・1ターン答え合わせ2タブモーダル（文字重なり解消・送信データ・AI要約・実行結果のコピペ確認）
// ・カメラ視界（歩く＝クリア／将来走る用暗部UI温存）＋到着済み手帳地図＆AI自由メモ表示
// ・既存の📖日記帳モーダル上部へも「📍手帳の地図＆📝AI自由メモ」を自動表示
// ・①自動タイムマシン（直前5ターン巻き戻し）＆②直前の実AI判断再テスト（API消費ゼロ）UI
// ・設定画面の「📡 通信・AI」タブ内コントロール配置（自動間隔6段階・巻き戻し操作）
// ・「本当の輪っか」可視化インジケーター（ゾーン🔥バッジ連動）
// ============================================================================
(function initAiMonitorUiModule() {
  const SYS = window.AI_SYS;
  if (!SYS || !SYS.state || !SYS.api || !SYS.core) return;

  const ST = SYS.state;
  const API = SYS.api;
  const CORE = SYS.core;
  const CAM = SYS.camera || {
    rotToShortDirName: (rot) => (typeof getDirNameFromRot === 'function' ? getDirNameFromRot(rot).replace('(斜め)', '') : '北')
  };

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
  let currentDimMoving = false;
  const modalResetFns = [];

  let autoPlayEnabled = false;
  let autoTimerId = null;
  let autoBusy = false;

  function getAutoIntervalMs() {
    const raw = (typeof safeStorage !== 'undefined') ? Number(safeStorage.getItem(AUTO_INTERVAL_KEY)) : 60000;
    const hit = AUTO_INTERVAL_OPTIONS.find(o => o.ms === raw);
    return hit ? hit.ms : 60000;
  }

  function isAnyModalOpen() {
    return Array.from(document.querySelectorAll('.modal-overlay')).some(
      el => el.classList.contains('active') || (el.style.display && el.style.display !== 'none')
    );
  }

  // --- 手帳の地図（到着済み生命施設）＆AI自由メモ HTML生成 ---
  function buildNotebookHtml() {
    const AE = window.ActionEngine;
    const data = (AE && typeof AE.getNotebookSummaryData === 'function')
      ? AE.getNotebookSummaryData()
      : { locations: [], memos: [] };

    const locHtml = data.locations.length
      ? data.locations.map(l =>
          `<span style="display:inline-block;background:#e0f2fe;border:1px solid #38bdf8;color:#075985;border-radius:6px;padding:1px 6px;margin:1px 3px 1px 0;font-weight:800;">${API.escapeHtml(l.icon || '📍')}${API.escapeHtml(l.name)}(${l.absX},${l.absZ})</span>`
        ).join('')
      : '<span style="color:#64748b;">まだ未到着（湧き水・交換所へ到着すると自動記録）</span>';

    const memoHtml = data.memos.length
      ? data.memos.slice().reverse().map(m =>
          `<div style="margin-top:2px;color:#334155;">・${API.escapeHtml(m.text)} <span style="color:#64748b;font-size:9px;">(${m.day}日目)</span></div>`
        ).join('')
      : '<div style="color:#64748b;">まだ自由メモなし（見つけたリンゴや宝箱などをAIの個性で記録）</div>';

    return `
      <div style="font-size:10px;line-height:1.45;">
        <div><strong>📍 到着済み地図：</strong>${locHtml}</div>
        <div style="margin-top:3px;"><strong>📝 AIの自由メモ：</strong>${memoHtml}</div>
      </div>
    `;
  }

  // 既存の📖日記帳モーダル（#modal-diary）上部へ手帳地図＆自由メモを同期表示
  function syncDiaryNotebookPanel() {
    const diaryModal = document.getElementById('modal-diary');
    if (!diaryModal) return;
    const content = diaryModal.querySelector('.modal-content');
    if (!content) return;

    let box = document.getElementById('diary-notebook-summary-box');
    if (!box) {
      box = document.createElement('div');
      box.id = 'diary-notebook-summary-box';
      box.style.cssText = 'flex-shrink:0;background:#f0f9ff;border:1.5px solid #38bdf8;border-radius:10px;padding:7px 9px;margin-bottom:4px;';
      const titleEl = content.querySelector('.modal-title');
      if (titleEl && titleEl.nextSibling) content.insertBefore(box, titleEl.nextSibling);
      else content.insertBefore(box, content.firstChild);
    }
    box.innerHTML = buildNotebookHtml();
  }

  // --- ①自動タイムマシン＆②再テストボタンの表示同期 ---
  function syncTimeMachineButtonsUI() {
    const st = (typeof CORE.getTimeMachineStatus === 'function')
      ? CORE.getTimeMachineStatus()
      : { historyCount: 0, maxHistory: 5, hasReplay: false, latestLabel: '', replayLabel: '' };

    const canRewind = st.historyCount > 0;
    const canReplay = Boolean(st.hasReplay);

    const monRewindBtn = document.getElementById('btn-mon-rewind-turn');
    if (monRewindBtn) {
      monRewindBtn.disabled = !canRewind;
      monRewindBtn.style.opacity = canRewind ? '1' : '0.45';
      monRewindBtn.style.cursor = canRewind ? 'pointer' : 'not-allowed';
      monRewindBtn.innerText = canRewind
        ? `⏪ 1ターン戻す (${st.historyCount}/${st.maxHistory})`
        : `⏪ 戻せる控えなし (0/${st.maxHistory})`;
    }

    const monReplayBtn = document.getElementById('btn-mon-replay-turn');
    if (monReplayBtn) {
      monReplayBtn.disabled = !canReplay;
      monReplayBtn.style.opacity = canReplay ? '1' : '0.45';
      monReplayBtn.style.cursor = canReplay ? 'pointer' : 'not-allowed';
      monReplayBtn.innerText = canReplay
        ? `🔁 再テスト: ${st.replayLabel || '直前ターン'}`
        : '🔁 再テスト対象なし';
    }

    const monHint = document.getElementById('mon-tm-hint');
    if (monHint) {
      if (canReplay) {
        monHint.innerText = `タイムマシン控え ${st.historyCount}/${st.maxHistory}件 ／ 🔁押下で画面を閉じて「${st.replayLabel}」をAPI消費なしで物理再実行`;
      } else {
        monHint.innerText = `タイムマシン控え 0/${st.maxHistory}件（1ターン実行するごとに直前状態を自動保存します）`;
      }
    }

    const setRewindBtn = document.getElementById('btn-settings-rewind-turn');
    if (setRewindBtn) {
      setRewindBtn.disabled = !canRewind;
      setRewindBtn.style.opacity = canRewind ? '1' : '0.45';
      setRewindBtn.style.cursor = canRewind ? 'pointer' : 'not-allowed';
      setRewindBtn.innerText = canRewind
        ? `⏪ 1ターン前へ戻す（控え ${st.historyCount}/${st.maxHistory}件・${st.latestLabel}）`
        : `⏪ 1ターン前へ戻す（控え 0/${st.maxHistory}件）`;
    }
  }

  function handleRewindClick(fromSettings = false) {
    if (autoPlayEnabled) stopAutoPlay('⏪ 巻き戻しのため自動思考を停止しました');
    if (typeof CORE.rewindOneTurn !== 'function') return;
    const res = CORE.rewindOneTurn();
    if (typeof showToast === 'function' && res && res.message) showToast(res.message);
    syncTimeMachineButtonsUI();
    syncDiaryNotebookPanel();
    if (fromSettings) {
      if (res && res.ok && typeof closeModal === 'function') closeModal('modal-settings');
    } else {
      renderUnifiedMonitor('after');
    }
  }

  function handleReplayClick() {
    if (autoPlayEnabled) stopAutoPlay('🔁 再テストのため自動思考を停止しました');
    if (typeof CORE.replayLastDecision !== 'function') return;
    closeVisionMonitor();
    const res = CORE.replayLastDecision();
    syncTimeMachineButtonsUI();
    syncDiaryNotebookPanel();
    if (typeof showToast === 'function' && res && res.message) showToast(res.message);
  }

  function injectTrueLoopVisualizer() {
    const bottomPanel = document.getElementById('bottom-panel');
    const msgBox = document.getElementById('message-box');
    if (!bottomPanel || !msgBox || document.getElementById('true-loop-visualizer')) return;

    const wrap = document.createElement('div');
    wrap.id = 'true-loop-visualizer';
    wrap.style.cssText = 'background:#f0f9ff;border:1.5px solid #38bdf8;border-radius:10px;padding:5px 8px;display:flex;flex-direction:column;gap:4px;transition:all 0.25s;';
    wrap.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:3px;font-size:10px;font-weight:900;text-align:center;">
        <span id="loop-node-1" style="flex:1;background:#fff;border:1px solid #cbd5e1;border-radius:6px;padding:2px 3px;color:#334155;">① 視界・手帳</span>
        <span style="color:#64748b;">➡</span>
        <span id="loop-node-2" style="flex:1;background:#fff;border:1px solid #cbd5e1;border-radius:6px;padding:2px 3px;color:#334155;">② Ai判断</span>
        <span style="color:#64748b;">➡</span>
        <span id="loop-node-3" style="flex:1;background:#fff;border:1px solid #cbd5e1;border-radius:6px;padding:2px 3px;color:#334155;">③ 物理実行</span>
        <span id="loop-diary-pill" style="background:#fef9c3;border:1px solid #facc15;color:#854d0e;border-radius:999px;padding:2px 6px;white-space:nowrap;">📖 0/5P</span>
      </div>
      <div id="loop-detail-line" style="font-size:10px;font-weight:800;color:#0369a1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
        待機中：輪っかが1周すると行動・記憶が更新されます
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
    } else if (mode === 'error') {
      wrap.style.background = '#fef2f2';
      wrap.style.borderColor = '#ef4444';
      setNodeOk(n1); setNodeErr(n2);
      if (line) line.style.color = '#dc2626';
    }

    if (pill && typeof ROBOT !== 'undefined') {
      const cnt = Array.isArray(ROBOT.diaryPages) ? ROBOT.diaryPages.length : 0;
      const zoneIcon = (typeof life !== 'undefined' && life && life.isZone) ? '🔥' : '';
      pill.innerText = `${zoneIcon}📖 ${cnt}/5P`;
    }
    if (line && detailText) line.innerText = detailText;
    syncTimeMachineButtonsUI();
    syncDiaryNotebookPanel();
  }

  function updateAutoPlayButtonUI() {
    const btn = document.getElementById('btn-auto-play');
    if (!btn) return;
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
    if (!autoPlayEnabled) return;
    if (autoTimerId) clearTimeout(autoTimerId);
    autoTimerId = setTimeout(runAutoTick, delayMs);
  }

  async function runAutoTick() {
    autoTimerId = null;
    if (!autoPlayEnabled) return;
    if (!ST.commEnabled) {
      stopAutoPlay('⏸️ 通信OFFのため自動思考を停止しました');
      return;
    }
    if (isAnyModalOpen()) {
      stopAutoPlay('⏹ モニター/設定画面を開いたため自動思考を停止しました');
      return;
    }
    if (autoBusy) {
      scheduleNextAutoTick(500);
      return;
    }
    const actBtn = document.getElementById('btn-action');
    if (actBtn && actBtn.disabled) {
      scheduleNextAutoTick(500);
      return;
    }

    autoBusy = true;
    try {
      await CORE.runTurn();
    } catch (e) {
      stopAutoPlay('⚠️ 実行エラーのため自動思考を停止しました');
      autoBusy = false;
      return;
    }
    autoBusy = false;

    if (!autoPlayEnabled) return;
    if (isAnyModalOpen()) {
      stopAutoPlay('⏹ モニター/設定画面を開いたため自動思考を停止しました');
      return;
    }
    if (ST.lastTurnAudit && ST.lastTurnAudit.error) {
      const is429 = String(ST.lastTurnAudit.error).includes('429');
      stopAutoPlay(is429
        ? '⚠️ レート制限(429)で停止：⚙️設定で間隔を⑥60秒へ広げるか別モデルを選んでください'
        : '❌ 通信エラーのため輪っかと自動思考を停止しました');
      return;
    }
    scheduleNextAutoTick(getAutoIntervalMs());
  }

  function setAutoPlay(isOn) {
    if (!isOn) {
      stopAutoPlay('⏹ 自動思考を停止しました');
      return;
    }
    if (!ST.commEnabled) {
      if (typeof showToast === 'function') showToast('⚠️ 先に⚙️設定で通信ONにしてください');
      updateAutoPlayButtonUI();
      return;
    }
    if (isAnyModalOpen()) {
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

  function buildTurnCopyText() {
    const a = ST.lastTurnAudit;
    if (!a.hasData) {
      const p = CORE.buildPerceptionPayload('map', Boolean(ST.lastTurnWasMoving));
      return [
        '=== 【通信前プレビュー（まだ1ターン未実行）】 ===',
        `向いている方角: ${CAM.rotToShortDirName(ROBOT.rotY || 0)}`,
        '', '【送信予定のデータ文】', p.promptText
      ].join('\n');
    }

    const lines = [
      `=== 【1ターン答え合わせレポート】第${a.turnNo}ターン（${a.day}日目 / ${a.time}）===`,
      `使用モデル: ${a.modelId} / 向き: ${a.facingBefore} → ${a.facingAfter}`,
      '', '--- [1] AIへ送信した事実データ・視界・手帳・3層記憶 ---', a.promptText || '(なし)',
      '', '--- [2] AIからの返答（判断・表現・記憶要約） ---'
    ];
    if (a.error) {
      lines.push(`エラー: ${a.error}`, `生データ: ${a.rawResponse || '-'}`);
    } else {
      lines.push(`気持ち枠: ${a.thoughtText}`);
      lines.push(`選んだ行動 / 方角: ${a.actionId} / ${a.dirName} (対象:${a.targetVal})`);
      if (a.diaryMemo) lines.push(`手帳メモ: ${a.diaryMemo}`);
      lines.push(`モーション: ${a.motionLabel}`, `生返答JSON: ${a.rawResponse}`);
    }
    lines.push('', '--- [3] 実行後の物理結果 ---', `表示ログ: ${a.actionLabel}`, `物理結果: ${a.physicalResult}`, '================================================');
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
          if (autoPlayEnabled) stopAutoPlay('⏹ 画面を開いたため自動思考を停止しました');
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

  // 歩く＝基本クリア、走行（将来追加）時の暗部オーバーレイを温存
  function applyDimOverlayState(isRunningDim) {
    currentDimMoving = Boolean(isRunningDim);
    const lM = document.getElementById('mon-dim-left'), rM = document.getElementById('mon-dim-right');
    const cBtn = document.getElementById('btn-dim-clear'), mBtn = document.getElementById('btn-dim-move');
    if (lM) lM.style.opacity = currentDimMoving ? '1' : '0';
    if (rM) rM.style.opacity = currentDimMoving ? '1' : '0';
    if (cBtn && mBtn) {
      cBtn.style.background = !currentDimMoving ? '#38bdf8' : 'transparent';
      cBtn.style.color = !currentDimMoving ? '#0f172a' : '#94a3b8';
      mBtn.style.background = currentDimMoving ? '#f59e0b' : 'transparent';
      mBtn.style.color = currentDimMoving ? '#0f172a' : '#94a3b8';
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
    const nbBox = document.getElementById('mon-notebook-box');
    if (nbBox) nbBox.innerHTML = buildNotebookHtml();

    const metaEl = document.getElementById('mon-meta'), imgEl = document.getElementById('mon-img');
    const pLblEl = document.getElementById('mon-prompt-label'), pEl = document.getElementById('mon-prompt');
    const rLblEl = document.getElementById('mon-reply-label'), rSumEl = document.getElementById('mon-reply-summary');
    const rawEl = document.getElementById('mon-raw-json'), resEl = document.getElementById('mon-phys-result');
    const a = ST.lastTurnAudit;

    function fillReply(headerText) {
      if (rLblEl) rLblEl.innerText = headerText;
      if (!a.hasData) {
        if (rSumEl) rSumEl.innerHTML = '<div style="color:#64748b;">まだ「⚡ 今すぐ考える」が実行されていません</div>';
        if (rawEl) rawEl.textContent = '-';
        if (resEl) resEl.innerHTML = '<div style="color:#78350f;">物理結果：未実行</div>';
        return;
      }
      if (a.error) {
        if (rSumEl) rSumEl.innerHTML = `<div style="color:#dc2626;font-weight:900;">❌ 通信エラー（輪っか停止）：${API.escapeHtml(a.error).replace(/\n/g, '<br>')}</div>`;
      } else {
        const goalLine = a.goalText ? `<div><strong>🧠 目標・記憶状態：</strong>${API.escapeHtml(a.goalText)}</div>` : '';
        const memoLine = a.diaryMemo ? `<div><strong>📝 手帳メモ記録：</strong>${API.escapeHtml(a.diaryMemo)}</div>` : '';
        if (rSumEl) {
          rSumEl.innerHTML = [
            goalLine,
            `<div><strong>💬 気持ち枠：</strong>${API.escapeHtml(a.thoughtText)}</div>`,
            memoLine,
            `<div><strong>🧭 行動 / 方角：</strong><code>${API.escapeHtml(a.actionId)}</code> ／ <strong>${API.escapeHtml(a.dirName)}</strong>　<strong>🤖 動き：</strong>${API.escapeHtml(a.motionLabel)}</div>`
          ].filter(Boolean).join('');
        }
      }
      if (rawEl) { rawEl.textContent = a.rawResponse || '-'; rawEl.scrollTop = 0; }
      if (resEl) resEl.innerHTML = `<div><strong>🧱 結果：</strong>${API.escapeHtml(a.actionLabel)} ／ ${API.escapeHtml(a.physicalResult)}</div>`;
    }

    if (isBefore) {
      if (!a.hasData) {
        const live = CORE.buildPerceptionPayload('map', Boolean(ST.lastTurnWasMoving));
        if (metaEl) metaEl.innerText = `未実行（通信前） ／ 向き:${CAM.rotToShortDirName(ROBOT.rotY || 0)}`;
        if (imgEl && live.fpvImageUrl) imgEl.src = live.fpvImageUrl;
        applyDimOverlayState(Boolean(live.isMoving));
        if (pLblEl) pLblEl.innerText = '📤 AIへ送る予定の視界・手帳・事実データ（送信前）';
        if (pEl) { pEl.textContent = live.promptText || ''; pEl.scrollTop = 0; }
        fillReply('📥 AIからの返答（判断・表現・記憶要約）');
        return;
      }
      if (metaEl) metaEl.innerText = `第${a.turnNo}ターン(${a.day}日目 ${a.time}) ／ 行動前 ／ 向き:${a.facingBefore}`;
      if (imgEl) {
        if (a.beforeImageUrl) {
          imgEl.src = a.beforeImageUrl;
        } else {
          const fallbackLive = CORE.buildPerceptionPayload('map', Boolean(ST.lastTurnWasMoving));
          if (fallbackLive.fpvImageUrl) imgEl.src = fallbackLive.fpvImageUrl;
        }
      }
      applyDimOverlayState(Boolean(a.isMovingBefore));
      if (pLblEl) pLblEl.innerText = '📤 AIへ送信した視界・手帳・3層記憶';
      if (pEl) { pEl.textContent = a.promptText || ''; pEl.scrollTop = 0; }
      fillReply('📥 AIからの返答（判断・表現・記憶要約）');
    } else {
      const live = CORE.buildPerceptionPayload('map', Boolean(ST.lastTurnWasMoving));
      if (metaEl) metaEl.innerText = `${a.hasData ? `第${a.turnNo}ターン後(${a.day}日目 ${a.time})` : '現在状態（未実行）'} ／ 向き:${CAM.rotToShortDirName(ROBOT.rotY || 0)}`;
      if (imgEl && live.fpvImageUrl) imgEl.src = live.fpvImageUrl;
      applyDimOverlayState(Boolean(live.isMoving));
      if (pLblEl) pLblEl.innerText = '📤 現在の視界・手帳・状態データ（次に送る情報）';
      if (pEl) { pEl.textContent = live.promptText || ''; pEl.scrollTop = 0; }
      fillReply('📥 直前ターンのAI返答');
    }
  }

  function openVisionMonitor(initialTab = null) {
    if (autoPlayEnabled) stopAutoPlay('👁️ モニターを開いたため自動思考を停止しました');
    const modal = document.getElementById('modal-ai-vision');
    if (!modal) return;
    resetAllModalZooms();
    renderUnifiedMonitor(initialTab || (ST.lastTurnAudit.hasData ? 'before' : 'after'));
    modal.style.display = 'flex';
    modal.classList.add('active');
    const mc = modal.querySelector('.modal-content');
    if (mc) mc.scrollTop = 0;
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
    autoBtn.style.cssText = 'flex:0 0 88px;border-radius:12px;border:2px solid #38bdf8;font-size:12px;font-weight:900;cursor:pointer;padding:0 6px;box-shadow:0 3px 10px rgba(15,23,42,0.22);transition:background 0.15s ease;';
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
      group.innerHTML = `
        <label class="setting-label" style="color:#0369a1;">▶ 自動思考の実行間隔（6段階）</label>
        <select id="setting-auto-interval" class="setting-input">${intervalOptsHtml}</select>
        <button type="button" id="btn-settings-rewind-turn" class="btn-sub" style="padding:7px;font-size:11px;font-weight:900;background:#fffbeb;border:1.5px solid #f59e0b;color:#92400e;">⏪ 1ターン前へ戻す</button>
        <button type="button" id="btn-open-vision-mon-from-settings" class="btn-sub" style="padding:6px;font-size:11px;">👁️ 1ターン答え合わせ・再テストを開く</button>
      `;
      if (commCard && commCard.parentNode) commCard.parentNode.insertBefore(group, commCard.nextSibling);
      else commPanel.appendChild(group);

      const intSel = document.getElementById('setting-auto-interval');
      if (intSel) {
        intSel.value = String(getAutoIntervalMs());
        intSel.addEventListener('change', () => {
          if (typeof safeStorage !== 'undefined') safeStorage.setItem(AUTO_INTERVAL_KEY, intSel.value);
        });
      }
      const setRewindBtn = document.getElementById('btn-settings-rewind-turn');
      if (setRewindBtn) setRewindBtn.addEventListener('click', () => handleRewindClick(true));

      const openBtn = document.getElementById('btn-open-vision-mon-from-settings');
      if (openBtn) openBtn.addEventListener('click', () => { if (typeof closeModal === 'function') closeModal('modal-settings'); openVisionMonitor(); });
    }

    const sideCol = document.getElementById('side-icon-column');
    if (sideCol && !document.getElementById('ai-vision-btn')) {
      const btn = document.createElement('div');
      btn.id = 'ai-vision-btn'; btn.className = 'side-circle-btn';
      btn.title = '👁️ 1ターン答え合わせ'; btn.innerText = '👁️';
      btn.addEventListener('click', () => openVisionMonitor());
      sideCol.appendChild(btn);
    }

    if (!document.getElementById('modal-ai-vision')) {
      const overlay = document.createElement('div');
      overlay.id = 'modal-ai-vision';
      overlay.className = 'modal-overlay';
      overlay.style.cssText = 'display:none;z-index:2000;padding:12px 10px;box-sizing:border-box;';
      overlay.innerHTML = `
        <div class="modal-content" style="max-height:88vh;overflow-y:auto;-webkit-overflow-scrolling:touch;display:flex;flex-direction:column;gap:8px;box-sizing:border-box;padding:14px 12px;">
          <div style="flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <div class="modal-title" style="font-size:13.5px;margin:0;padding:0;text-align:left;">👁️ 1ターン答え合わせ（視界・手帳・記憶）</div>
            <button type="button" id="btn-close-vision-mon-x" style="border:none;background:#e2e8f0;color:#334155;width:28px;height:28px;border-radius:999px;font-size:13px;font-weight:900;cursor:pointer;flex-shrink:0;">✕</button>
          </div>
          <div style="flex-shrink:0;display:grid;grid-template-columns:1fr 1fr;gap:6px;">
            <button type="button" id="btn-tab-before" style="padding:7px 6px;border:none;border-radius:8px;font-size:11px;font-weight:900;cursor:pointer;">⏪ 今すぐ考える前</button>
            <button type="button" id="btn-tab-after"  style="padding:7px 6px;border:none;border-radius:8px;font-size:11px;font-weight:900;cursor:pointer;">⏩ 考えた結果</button>
          </div>
          <div id="mon-tm-box" style="flex-shrink:0;background:#fffbeb;border:1.5px solid #f59e0b;border-radius:9px;padding:6px 7px;display:flex;flex-direction:column;gap:5px;">
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
              <button type="button" id="btn-mon-rewind-turn" style="padding:7px 5px;border:1.5px solid #d97706;border-radius:8px;background:#fef3c7;color:#92400e;font-size:10.5px;font-weight:900;cursor:pointer;">⏪ 1ターン戻す</button>
              <button type="button" id="btn-mon-replay-turn" style="padding:7px 5px;border:1.5px solid #0284c7;border-radius:8px;background:#e0f2fe;color:#075985;font-size:10.5px;font-weight:900;cursor:pointer;">🔁 再テスト</button>
            </div>
            <div id="mon-tm-hint" style="font-size:9.5px;font-weight:800;color:#92400e;line-height:1.35;"></div>
          </div>
          <div id="mon-meta" style="flex-shrink:0;font-size:10px;font-weight:800;color:#0369a1;background:#f0f9ff;padding:5px 8px;border-radius:8px;border:1px solid #bae6fd;"></div>
          <div id="mon-notebook-box" style="flex-shrink:0;background:#f8fafc;border:1.5px solid #94a3b8;border-radius:9px;padding:6px 8px;"></div>
          <div id="mon-img-wrap" style="flex-shrink:0;background:#0f172a;padding:6px;border-radius:10px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:5px;">
              <span style="font-size:11px;color:#f8fafc;font-weight:900;">📷 キャラの視点3D</span>
              <div style="display:inline-flex;background:#1e293b;border:1px solid #334155;border-radius:999px;padding:2px;gap:2px;">
                <button type="button" id="btn-dim-clear" style="border:none;border-radius:999px;padding:2px 8px;font-size:10px;font-weight:900;cursor:pointer;">クリア(歩行)</button>
                <button type="button" id="btn-dim-move"  style="border:none;border-radius:999px;padding:2px 8px;font-size:10px;font-weight:900;cursor:pointer;">走行視点</button>
              </div>
            </div>
            <div style="position:relative;width:100%;overflow:hidden;border-radius:8px;border:1px solid #38bdf8;background:#020617;">
              <img id="mon-img" style="display:block;width:100%;height:auto;" alt="キャラの視点3D">
              <div id="mon-dim-left"  style="position:absolute;top:0;left:0;width:33.333%;height:100%;background:rgba(15,23,42,0.55);pointer-events:none;opacity:0;transition:opacity 0.16s ease;"></div>
              <div id="mon-dim-right" style="position:absolute;top:0;right:0;width:33.333%;height:100%;background:rgba(15,23,42,0.55);pointer-events:none;opacity:0;transition:opacity 0.16s ease;"></div>
            </div>
          </div>
          <div id="mon-prompt-label" style="flex-shrink:0;font-size:11px;font-weight:900;color:#334155;"></div>
          <pre id="mon-prompt" data-allow-inner-scroll="1" style="flex-shrink:0;background:#0f172a;color:#e2e8f0;padding:8px;border-radius:10px;font-size:10px;line-height:1.38;overflow-y:auto;-webkit-overflow-scrolling:touch;touch-action:pan-y;overscroll-behavior:contain;height:140px;white-space:pre-wrap;word-break:break-word;margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;"></pre>
          <div id="mon-reply-label" style="flex-shrink:0;font-size:11px;font-weight:900;color:#334155;"></div>
          <div id="mon-reply-summary" style="flex-shrink:0;background:#f0fdf4;border:1.5px solid #86efac;color:#14532d;padding:7px 8px;border-radius:9px;font-size:10.5px;line-height:1.5;word-break:break-word;"></div>
          <pre id="mon-raw-json" data-allow-inner-scroll="1" style="flex-shrink:0;background:#f8fafc;color:#1e293b;border:1px solid #cbd5e1;padding:6px 7px;border-radius:8px;font-size:9.5px;line-height:1.35;overflow-y:auto;-webkit-overflow-scrolling:touch;touch-action:pan-y;overscroll-behavior:contain;height:68px;white-space:pre-wrap;word-break:break-word;margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;"></pre>
          <div id="mon-phys-result" style="flex-shrink:0;background:#fffbeb;border:1.5px solid #fcd34d;color:#78350f;padding:6px 8px;border-radius:8px;font-size:10.5px;line-height:1.4;word-break:break-word;"></div>
          <button type="button" id="btn-copy-turn-report" class="btn-primary" style="flex-shrink:0;padding:8px;font-size:11.5px;font-weight:900;background:#0ea5e9;margin-top:2px;">📋 1ターン答え合わせをコピペ</button>
          <button type="button" id="btn-close-vision-mon" class="btn-sub" style="flex-shrink:0;font-size:11.5px;">閉じる</button>
        </div>
      `;
      document.body.appendChild(overlay);

      document.getElementById('btn-close-vision-mon-x').onclick = closeVisionMonitor;
      document.getElementById('btn-close-vision-mon').onclick = closeVisionMonitor;
      document.getElementById('btn-tab-before').onclick = () => renderUnifiedMonitor('before');
      document.getElementById('btn-tab-after').onclick = () => renderUnifiedMonitor('after');
      document.getElementById('btn-dim-clear').onclick = () => applyDimOverlayState(false);
      document.getElementById('btn-dim-move').onclick = () => applyDimOverlayState(true);
      document.getElementById('btn-mon-rewind-turn').onclick = () => handleRewindClick(false);
      document.getElementById('btn-mon-replay-turn').onclick = () => handleReplayClick();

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
    buildTurnCopyText, setAutoPlay, stopAutoPlay, isAutoPlay: () => autoPlayEnabled,
    setTrueLoopState, syncTimeMachineButtonsUI, syncDiaryNotebookPanel
  };

  injectVisionControlsUI();
  setTimeout(() => {
    enablePinchZoomOnAllModals();
    syncTimeMachineButtonsUI();
    syncDiaryNotebookPanel();
  }, 500);
  CORE.setEnabled(ST.commEnabled);
  CORE.setVisionMode(ST.visionMode);
  if (typeof cameraDirty !== 'undefined') cameraDirty = true;

  if (window.DebugGuard) window.DebugGuard.markLoaded('ai_monitor_ui.js');
})();
