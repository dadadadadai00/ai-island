// ============================================================================
// 【分割AI通信モジュール 3/4：ai_core.js】
// ・非プロンプト方針（データ駆動・AI要約循環・表現の増幅）
// ・毎ターン会話履歴ゼロリセット＋3層記憶（特徴＆裏ゲージ・一時5P・睡眠時AI要約長期記憶）
// ・共通動作エンジン（ActionEngine）全12アクション実行＋新6ゲージ＋滝落下/体力0ゲームオーバー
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
  function isMovingVision() { return ST.lastTurnWasMoving; }

  function resetPhysicalHistory() {
    ST.shortTermMemory = [];
    ST.currentGoal = '';
    ST.lastTurnWasMoving = false;
    ST.turnSequenceNo = 0;
    ST.lastTurnAudit.hasData = false;
    if (typeof ROBOT !== 'undefined') {
      ROBOT.diaryPages = [];
    }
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

  // アクションに対応する裏ゲージ分野マッピング
  function getHiddenFieldForAction(actionId) {
    if (actionId === 'move' || actionId === 'swim' || actionId === 'dive') return 'adventure';
    if (actionId === 'play' || actionId === 'posture') return 'art';
    if (actionId === 'dig' || actionId === 'place' || actionId === 'throw' || actionId === 'push') return 'power';
    if (actionId === 'give' || actionId === 'talk') return 'kindness';
    return 'wisdom';
  }

  // 非プロンプト・データ駆動プロンプト生成（事実データ＋3層記憶＋通信仕様のみ）
  function buildPerceptionPayload(targetMode = ST.visionMode, isMoving = ST.lastTurnWasMoving) {
    const effectiveMode = CONST.B_MODE_LOCKED ? 'map' : targetMode;
    const st = (typeof life !== 'undefined' && life) ? life.getState() : { health: 100, thirst: 100, hunger: 100, energy: 100, fulfillment: 60, totalExp: 0, isZone: false };
    const AE = window.ActionEngine;
    const bodyStats = AE ? AE.getBodyStats() : { hRank: 1, wRank: 1, moveStep: 5, digQuota: 1, digReachH: 2 };
    const surr = AE ? AE.getSurroundingsSummary() : { inWater: false, diveDepth: 0, bag: [], surroundingsText: '', nearbyItemsText: '' };
    const entText = (typeof getSurroundingsEntitiesSummary === 'function') ? getSurroundingsEntitiesSummary() : '';

    const traits = (typeof ROBOT !== 'undefined' && ROBOT.traits) ? ROBOT.traits : { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
    const hidden = (typeof ROBOT !== 'undefined' && ROBOT.hiddenParams) ? ROBOT.hiddenParams : { adventure: 0, art: 0, power: 0, kindness: 0, wisdom: 0 };
    const ltm = (typeof ROBOT !== 'undefined' && ROBOT.longTermMemory) ? ROBOT.longTermMemory : { goal: '', personality: '', learnings: '', residents: {} };
    const pages = (typeof ROBOT !== 'undefined' && Array.isArray(ROBOT.diaryPages)) ? ROBOT.diaryPages : [];

    const sSpec = (typeof SIZE_SPECS !== 'undefined' && SIZE_SPECS[ROBOT.sizeLevel]) ? SIZE_SPECS[ROBOT.sizeLevel] : { label: '極小' };
    const bSpec = (typeof BODY_SPECS !== 'undefined' && BODY_SPECS[ROBOT.bodyType]) ? BODY_SPECS[ROBOT.bodyType] : { label: 'やせっちょ' };
    const facing = CAM.rotToShortDirName(ROBOT.rotY || 0);

    const resImpKeys = Object.keys(ltm.residents || {});
    const resImpText = resImpKeys.length ? resImpKeys.map(k => `${k}:${ltm.residents[k]}`).join(' / ') : 'なし';

    const shortMemText = pages.length
      ? pages.map((p, i) => `${i + 1}P(${p.time || ''}): ${p.text}`).join('\n')
      : '（まだ白紙）';

    const fpvImageUrl = CAM.captureRobotFirstPersonImage(isMoving, true, true);

    const promptText = `【現在の6ゲージ（0〜100）】
体力:${st.health} / 水分:${st.thirst} / 空腹:${st.hunger} / 元気:${st.energy} / 充実:${st.fulfillment}${st.isZone ? '【現在ゾーン突入中・絶好調】' : ''} / 経験:${st.totalExp}

【キャラの特徴（0〜100）＋ 裏ゲージ（体験蓄積）】
ぼうけん:特徴${traits.adventure}+裏${hidden.adventure}(計${traits.adventure + hidden.adventure}/200)
げいじゅつ:特徴${traits.art}+裏${hidden.art}
ちから:特徴${traits.power}+裏${hidden.power}
やさしさ:特徴${traits.kindness}+裏${hidden.kindness}
かしこさ:特徴${traits.wisdom}+裏${hidden.wisdom}

【身体・現在地】
体格:${sSpec.label}(高${bodyStats.hRank})×${bSpec.label}(幅${bodyStats.wRank}) / 歩数上限:${bodyStats.moveStep} / 素手掘削量:${bodyStats.digQuota}個(到達${bodyStats.digReachH}段)
向き:${facing} / 状態:${surr.inWater ? `海の中(深さ${surr.diveDepth})` : `陸上(${ROBOT.posture || 'stand'})`}
素手で抱えている持ち物:${surr.bag.length ? surr.bag.join('、') : 'なし（手ぶら）'}

【周囲の環境・性質タグ】
地形・海:${surr.surroundingsText}
落ちている物:${surr.nearbyItemsText}
湧き水・住人:${entText}

【長期記憶（あなたが過去の睡眠時に要約した記憶）】
今の目標:${ltm.goal || 'なし'}
育った個性・こだわり:${ltm.personality || 'なし'}
大事な体験と学び:${ltm.learnings || 'なし'}
他の住人への印象:${resImpText}

【一時記憶（直近最大5ページ）】
${shortMemText}

【使える基本動作ID（1つ選択）】
- move: 歩く・登る・降りる（dirで方角指定）
- posture: 姿勢を変える（targetに stand / crawl / jump / sit / look）
- swim: 海へ入って泳ぐ・岸へ上がる（dirで方角指定）
- dive: 海中で深く潜る／浮上する（targetに down / up）
- dig: 素手で目の前・足元の土を掘る（dirで方角、targetに front / down）
- place: 持っている土やアイテムを目の前に置く・積む（dirで方角）
- pickup: 近くの土やアイテムを素手で拾う
- give: 隣の住人に持っている物を渡す
- throw: 持っている物を指定方向へ投げる（dirで方角）
- push: 目の前の散らばり土を押す・蹴り飛ばす（dirで方角）
- eat: 持っている／近くの食べ物を食べる
- drink: 近くの湧き水（淡水）を飲む
- rest: その場で寝る・休む（元気と体力を回復し、このターンのみ長期記憶を要約更新する）
- play: 気ままに遊ぶ
- talk: 近くの住人と台本なしで自由に会話する

【出力JSON仕様（このJSONのみ出力・説明文禁止）】
{"action":"move/posture/swim/dive/dig/place/pickup/give/throw/push/eat/drink/rest/play/talk","dir":"北/南/東/西/北西/北東/南西/南東","target":"front/down/stand/crawl/jump/sit/look/up/none","emotion":"normal/joy/anger/sad/fun/fear/shiver/hot/think/surprise/wave/sleep/swing_v/swing_h/pickup/carry/push/run/peek/struggle","thought":"子どもにも分かるやさしい言葉のセリフ・心の声(65文字以内)","talk_line":"住人に話しかける一言(talk時のみ、他は空文字)","long_memory":{"goal":"今の目標(1行)","personality":"体験から育った個性やこだわり(1〜2行)","learnings":"大事な体験と学び(最大4行)","resident_note":"話した住人への印象1行(なければ空文字)"}}`;

    return { promptText, sendImageUrl: null, fpvImageUrl, mode: effectiveMode, isMoving, actionsCount: 15 };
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

  async function runTurn() {
    if (!ST.commEnabled) {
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
      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('step1', '① 現在の6ゲージ・周囲・3層記憶を整理中…');
      }

      const isMovingBefore = ST.lastTurnWasMoving;
      const facingBefore = CAM.rotToShortDirName(ROBOT.rotY || 0);
      const payload = buildPerceptionPayload(ST.visionMode, isMovingBefore);

      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('step2', '② Groq APIへ実通信中（履歴リセット・AI要約循環）…');
      }

      const res = await API.requestDecision(payload);
      if (!res.ok) {
        ST.lastTurnAudit = {
          hasData: true, turnNo: ST.turnSequenceNo + 1, time: new Date().toLocaleTimeString('ja-JP'),
          day: typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, mode: payload.mode,
          isMovingBefore, isMovingAfter: isMovingBefore, modelId: res.lastModelId || '-',
          facingBefore, facingAfter: facingBefore,
          beforeImageUrl: payload.fpvImageUrl, afterImageUrl: payload.fpvImageUrl,
          promptText: payload.promptText, rawResponse: res.lastRaw || '-', parsedJson: null,
          actionId: '-', dirName: '-', subVal: '-', targetVal: '-', shapeVal: '-', faceVal: '-',
          itemName: '-', countVal: '-', goalText: '',
          emotionId: '-', motionLabel: '-',
          thoughtText: '', actionLabel: '❌ 通信エラーで輪っか停止（回復なし）',
          physicalResult: '通信失敗のため行動・回復ともに停止', error: res.reason
        };
        if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
          SYS.ui.setTrueLoopState('error', `❌ 通信エラーで停止：${res.reason}`);
        }
        showStopMessage('❌ Ai通信エラー（輪っか停止）', `Groq APIと通信できなかったため停止しました。\n理由：${res.reason}`);
        return;
      }

      // 通信成功：時間経過と共通動作エンジン実行
      ST.turnSequenceNo++;
      if (++TIME_STEP >= 20) {
        TIME_STEP = 0;
        GAME_DAY++;
        if (typeof life !== 'undefined' && life && typeof life.commitTodayExpToConfirmed === 'function') {
          life.commitTodayExpToConfirmed();
        }
        DIARY_LOGS.push(`🌅 ${GAME_DAY}日目の朝を迎えた（前日までの経験ポイントを確定）`);
      }

      const dec = res.data || {};
      const prevPos = {
        x: ROBOT.pos.x, z: ROBOT.pos.z, lv: ROBOT.pos.lv,
        sx: Number.isFinite(ROBOT.pos.sx) ? ROBOT.pos.sx : 2,
        sz: Number.isFinite(ROBOT.pos.sz) ? ROBOT.pos.sz : 2
      };
      const dir = findDirByShortName(dec.dir);
      const dirShort = dir.name.replace('(斜め)', '');
      const actionId = String(dec.action || 'rest').trim().toLowerCase();
      const targetStr = String(dec.target || '').trim().toLowerCase();
      const talkLine = (typeof dec.talk_line === 'string') ? dec.talk_line.trim() : '';

      const hooks = Object.assign({}, window.ENTITY_HOOKS || {});
      if (talkLine && hooks.onTalkWithResident) {
        const origTalk = hooks.onTalkWithResident;
        hooks.onTalkWithResident = () => origTalk(talkLine);
      }

      const AE = window.ActionEngine;
      const actionRes = AE
        ? AE.executeAction({ action: actionId, dir, target: targetStr }, hooks)
        : { ok: true, actionLabel: `🔄 ${actionId}`, physicalResult: `${actionId}を実行した` };

      // 6ゲージ・経験・ゾーン・裏ゲージ更新
      if (AE) {
        AE.updateSixGaugesAndExp(life, actionRes);
        const hiddenField = getHiddenFieldForAction(actionId);
        AE.updateHiddenParamWithStreak(ROBOT, hiddenField, Boolean(actionRes.ok));
      }

      // 睡眠・休憩（rest）時のみ、AI自身の要約で長期記憶を更新（追加通信ゼロ）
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
        if (typeof dec.long_memory.resident_note === 'string' && dec.long_memory.resident_note.trim()) {
          const nearRes = (typeof findNearestResident === 'function') ? findNearestResident(2) : null;
          const rName = nearRes ? nearRes.name : '島の住人';
          ROBOT.longTermMemory.residents = ROBOT.longTermMemory.residents || {};
          ROBOT.longTermMemory.residents[rName] = dec.long_memory.resident_note.trim().slice(0, 80);
        }
      }

      const reqEmo = typeof dec.emotion === 'string' ? dec.emotion.trim() : 'normal';
      ROBOT.emotion = (typeof POSE_TABLE !== 'undefined' && POSE_TABLE[reqEmo]) ? reqEmo : 'normal';
      ROBOT.bulbEmotion = null;

      let thoughtText = (typeof dec.thought === 'string' && dec.thought.trim())
        ? dec.thought.trim()
        : 'まわりを見ながら、自分のペースで動いてみたよ！';
      if (talkLine && actionId === 'talk') {
        thoughtText = `「${talkLine}」${thoughtText}`;
      }

      const nowTimeStr = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
      if (!Array.isArray(ROBOT.diaryPages)) ROBOT.diaryPages = [];
      ROBOT.diaryPages.push({
        turn: ST.turnSequenceNo,
        time: nowTimeStr,
        text: `${actionRes.physicalResult}（気持ち:${thoughtText}）`
      });
      while (ROBOT.diaryPages.length > CONST.MAX_SHORT_MEMORY) {
        ROBOT.diaryPages.shift();
      }

      ST.lastTurnWasMoving = Boolean(actionRes.moved);
      DIARY_LOGS.push(`📖 ${GAME_DAY}日目：${actionRes.physicalResult}`);

      const actEl = document.getElementById('history-action');
      const msgEl = document.getElementById('message-box');
      if (actEl) actEl.innerText = actionRes.actionLabel || `🔄 ${actionId}`;
      if (msgEl) msgEl.innerText = thoughtText;

      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        const zoneNote = (life && life.isZone) ? '🔥ゾーン突入中！' : '';
        SYS.ui.setTrueLoopState('step3', `③ 輪っか成功！${zoneNote}一時記憶(${ROBOT.diaryPages.length}/5P)更新`);
      }

      if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
      if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
      if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
      if (typeof cameraDirty !== 'undefined') cameraDirty = true;
      if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
      if (typeof saveWorldState === 'function') saveWorldState();

      const afterImageUrl = CAM.captureRobotFirstPersonImage(ST.lastTurnWasMoving, true, true);
      const facingAfter = CAM.rotToShortDirName(ROBOT.rotY || 0);

      ST.lastTurnAudit = {
        hasData: true, turnNo: ST.turnSequenceNo, time: new Date().toLocaleTimeString('ja-JP'),
        day: typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, mode: payload.mode,
        isMovingBefore, isMovingAfter: ST.lastTurnWasMoving, modelId: res.modelId || '-',
        facingBefore, facingAfter, beforeImageUrl: payload.fpvImageUrl, afterImageUrl,
        promptText: payload.promptText, rawResponse: res.raw || '-', parsedJson: dec,
        actionId, dirName: dirShort,
        subVal: '-', targetVal: targetStr || '-', shapeVal: '-', faceVal: '-',
        itemName: '-', countVal: '-',
        goalText: ROBOT.longTermMemory?.goal || `一時記憶 ${ROBOT.diaryPages.length}/5P`,
        emotionId: ROBOT.emotion, motionLabel: getMotionDisplayName(ROBOT.emotion),
        thoughtText, actionLabel: actionRes.actionLabel, physicalResult: actionRes.physicalResult, error: ''
      };

      // ゲームオーバー処理（体力0 または 冒険合計200滝落下）
      if (actionRes.gameOver) {
        const reasonLabel = actionRes.gameOverReason === 'waterfall_adventure_200'
          ? '🌊 冒険MAX（合計200）で外洋の大滝から落下しゲームオーバーになりました！'
          : '💀 体力が0になりゲームオーバーになりました！';
        ROBOT.emotion = 'sad';
        if (msgEl) msgEl.innerText = `${reasonLabel}（当日経験と裏ゲージが0にリセットされ、マイホームへ戻ります）`;
        DIARY_LOGS.push(`💀 ${GAME_DAY}日目：${reasonLabel}`);
        if (typeof showToast === 'function') showToast(reasonLabel);

        setTimeout(() => {
          if (AE && typeof AE.handleGameOverReset === 'function') {
            AE.handleGameOverReset(ROBOT, life);
          }
          if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
          if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition(true);
          if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
          if (typeof saveWorldState === 'function') saveWorldState();
        }, 2000);
      }
    } finally {
      setTimeout(() => {
        if (stEl && typeof getActiveBrainBadgeText === 'function') stEl.innerText = getActiveBrainBadgeText();
        if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
        if (btn) btn.disabled = false;
      }, 220);
    }
  }

  window.executeTurn = runTurn;
  if (typeof executeTurn !== 'undefined') executeTurn = runTurn;
  const actionBtn = document.getElementById('btn-action');
  if (actionBtn) actionBtn.onclick = () => window.executeTurn();

  if (typeof getActiveBrainBadgeText === 'function') {
    getActiveBrainBadgeText = function() {
      if (ST.commEnabled && (safeStorage.getItem('api_groq') || '').trim()) return '🔄 輪っか稼働(実通信)';
      if (ST.commEnabled) return '⚠️ Groqキー未設定';
      return '⏸️ 通信OFF(輪っか停止)';
    };
  }
  window.toggleAiCommSwitch = setEnabled;

  const coreApi = Object.freeze({
    version: '6.0-naked-action-core',
    portalTravelDisabled: CONST.PORTAL_TRAVEL_DISABLED,
    isEnabled, setEnabled, getVisionMode, setVisionMode, isMovingVision,
    resetPhysicalHistory,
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

  SYS.core = { buildPerceptionPayload, setEnabled, setVisionMode, resetPhysicalHistory, runTurn };
  if (window.DebugGuard) window.DebugGuard.markLoaded('ai_core.js');
})();
