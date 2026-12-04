// ============================================================================
// 【分割AI通信モジュール 3/4：ai_core.js（第1段階・自律生活コア）】
// ・実通信最優先（通信OFF・エラー時はダミー行動・回復を一切せず完全停止）
// ・基本6行動内蔵：eat / drink / rest / move / play / talk
// ・ハイブリッド3層記憶：キャラ願い(±) ＋ 一時記憶(海馬5P) ＋ 睡眠時長期記憶(追加通信ゼロ)
// ・自律住人（entities.js）との台本なし会話・印象更新・ターン後散歩を正規連携
// ============================================================================
(function initAiCoreModule() {
  const SYS = window.AI_SYS;
  if (!SYS || !SYS.state || !SYS.api || !SYS.camera) return;
  if (window.AICommCore) return;

  const CONST = SYS.CONST;
  const ST    = SYS.state;
  const API   = SYS.api;
  const CAM   = SYS.camera;

  const actionMap = new Map();
  const bodySensors = [];
  const postHooks = [];
  let visionProvider = null;

  function registerAction(spec) {
    if (!spec || !spec.id || typeof spec.run !== 'function') return false;
    actionMap.set(spec.id, { id: String(spec.id), desc: String(spec.desc || spec.id), run: spec.run });
    return true;
  }

  function clearActions() {
    actionMap.clear();
    registerPhase1BuiltinActions();
  }

  function registerBodySensor(fn) { if (typeof fn === 'function') bodySensors.push(fn); }
  function registerSensor(fn) { registerBodySensor(fn); }
  function registerVisionProvider(fn) { if (typeof fn === 'function') visionProvider = fn; }
  function registerPostTurnHook(fn) { if (typeof fn === 'function') postHooks.push(fn); }

  function setEnabled(isOn) {
    ST.commEnabled = Boolean(isOn);
    window.AI_COMM_ENABLED = ST.commEnabled;
    if (typeof safeStorage !== 'undefined') safeStorage.setItem('ai_comm_enabled', ST.commEnabled ? '1' : '0');
    const chk = document.getElementById('setting-ai-comm-toggle');
    if (chk) chk.checked = ST.commEnabled;
    const label = document.getElementById('comm-toggle-label');
    if (label) {
      label.innerText = ST.commEnabled
        ? '📡 通信 ON（第1段階・自律生活コア稼働中）'
        : '⏸️ 通信 OFF（停止中・ダミー行動なし）';
    }
    if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
      SYS.ui.setTrueLoopState(
        ST.commEnabled ? 'idle' : 'error',
        ST.commEnabled
          ? '待機中：「⚡ 今すぐ考える」または「▶ 自動」で1ターン進行します'
          : '⏸️ 通信OFFのため停止中です（ダミー行動・回復なし）'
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
      if (typeof createEmptyLongMemory === 'function') ROBOT.longMemory = createEmptyLongMemory();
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

  // --------------------------------------------------------------------------
  // 座標・距離・周囲アイテム／住人ヘルパー
  // --------------------------------------------------------------------------
  function chebyshevDist(ax, az, bx, bz) {
    return Math.max(Math.abs(ax - bx), Math.abs(az - bz));
  }

  function dirLabelBetween(fromX, fromZ, toX, toZ) {
    const dx = toX - fromX, dz = toZ - fromZ;
    if (dx === 0 && dz === 0) return '足元';
    const ns = dz < 0 ? '北' : (dz > 0 ? '南' : '');
    const ew = dx > 0 ? '東' : (dx < 0 ? '西' : '');
    return (ns + ew) || '近く';
  }

  function findNearbyWorldItem(itemType, maxDist = 1) {
    if (typeof WORLD_ITEMS === 'undefined' || !Array.isArray(WORLD_ITEMS)) return -1;
    let bestIdx = -1, bestDist = 99;
    for (let i = 0; i < WORLD_ITEMS.length; i++) {
      const it = WORLD_ITEMS[i];
      if (!it || it.type !== itemType) continue;
      const d = chebyshevDist(ROBOT.pos.x, ROBOT.pos.z, it.x, it.z);
      if (d <= maxDist && d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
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

  function normalizeActionId(rawAct) {
    const a = String(rawAct || '').trim().toLowerCase();
    if (a === 'eat' || a === 'eat_apple') return 'eat';
    if (a === 'drink' || a === 'drink_water') return 'drink';
    if (a === 'rest' || a === 'sleep') return 'rest';
    if (a === 'move' || a === 'walk') return 'move';
    if (a === 'play' || a === 'act') return 'play';
    if (a === 'talk' || a === 'chat' || a === 'interact') return 'talk';
    return actionMap.has(a) ? a : 'play';
  }

  // --------------------------------------------------------------------------
  // 第1段階・基本6行動の登録（失敗時は禁止せず物理的事実のみを返す）
  // --------------------------------------------------------------------------
  function registerPhase1BuiltinActions() {
    // 1. 食べる
    registerAction({
      id: 'eat',
      desc: '食べ物（持ち物のリンゴ、または足元・隣1マスにある島のリンゴ）を食べて空腹を回復する',
      run: () => {
        let ate = false;
        let source = '';
        const nearIdx = findNearbyWorldItem('apple', 1);
        if (nearIdx !== -1) {
          const it = WORLD_ITEMS[nearIdx];
          WORLD_ITEMS.splice(nearIdx, 1);
          ate = true;
          source = `島のリンゴ(${it.x},${it.z})`;
        } else if (typeof BAG !== 'undefined' && Array.isArray(BAG)) {
          const bIdx = BAG.indexOf('apple');
          if (bIdx !== -1) {
            BAG.splice(bIdx, 1);
            ate = true;
            source = '持ち物のリンゴ';
          }
        }
        if (!ate) {
          return {
            actionLabel: '🍎 食べようとしたが近くに食べ物がなかった',
            physicalResult: '食べようとしたが、持ち物にも周囲1マスにも食べ物がなく食べられなかった',
            moved: false,
            fallbackEmo: 'sad'
          };
        }
        life.hunger = Math.min(100, life.hunger + 45);
        life.fulfillment = Math.min(100, life.fulfillment + 8);
        life.health = Math.min(100, life.health + 4);
        life.clamp();
        if (typeof addExpPoint === 'function') addExpPoint('eco', 1);
        return {
          actionLabel: `🍎 ${source}を食べた（空腹+45・充実+8）`,
          physicalResult: `${source}を食べて空腹+45・生活充実+8回復した`,
          moved: false,
          fallbackEmo: 'joy'
        };
      }
    });

    // 2. 飲む
    registerAction({
      id: 'drink',
      desc: '水を飲む（足元・隣1マスの湧き水スポット、または持ち物の水ボトルで水分を回復する）',
      run: () => {
        let drank = false;
        let source = '';
        const nearWater = findNearbyWorldItem('water', 1);
        if (nearWater !== -1) {
          const w = WORLD_ITEMS[nearWater];
          const dx = w.x - ROBOT.pos.x, dz = w.z - ROBOT.pos.z;
          if (dx !== 0 || dz !== 0) ROBOT.rotY = Math.atan2(dx, dz);
          drank = true;
          source = `湧き水スポット(${w.x},${w.z})`;
        } else if (typeof BAG !== 'undefined' && Array.isArray(BAG)) {
          const bIdx = BAG.indexOf('water');
          if (bIdx !== -1) {
            BAG.splice(bIdx, 1);
            drank = true;
            source = '持ち物の水ボトル';
          }
        }
        if (!drank) {
          return {
            actionLabel: '💧 飲もうとしたが近くに水辺も水もなかった',
            physicalResult: '水を飲もうとしたが、周囲1マスに湧き水スポットがなく持ち物の水も空で飲めなかった',
            moved: false,
            fallbackEmo: 'sad'
          };
        }
        life.thirst = Math.min(100, life.thirst + 50);
        life.health = Math.min(100, life.health + 5);
        life.fulfillment = Math.min(100, life.fulfillment + 4);
        life.clamp();
        if (typeof addExpPoint === 'function') addExpPoint('eco', 1);
        return {
          actionLabel: `💧 ${source}の水を飲んだ（水分+50・健康+5）`,
          physicalResult: `${source}から水を飲んで水分+50・健康+5回復した`,
          moved: false,
          fallbackEmo: 'pickup'
        };
      }
    });

    // 3. 寝る・休む（エネルギー回復 ＋ 長期記憶定着の唯一のタイミング）
    registerAction({
      id: 'rest',
      desc: 'その場で寝る・休む（エネルギーと健康を回復し、一時記憶を振り返って長期記憶へ整理・定着させる）',
      run: ({ dec }) => {
        life.vitality = Math.min(100, life.vitality + 42);
        life.health = Math.min(100, life.health + 10);
        life.fulfillment = Math.min(100, life.fulfillment + 5);
        life.clamp();
        if (typeof addExpPoint === 'function') addExpPoint('eco', 1);

        let lmUpdated = false;
        let lmSummary = '変化なし';
        if (dec && dec.long_memory && typeof applyLongMemoryUpdate === 'function') {
          lmUpdated = applyLongMemoryUpdate(dec.long_memory);
          if (lmUpdated) {
            const parts = [];
            if (dec.long_memory.goal) parts.push(`目標:${String(dec.long_memory.goal).slice(0, 28)}`);
            if (dec.long_memory.personality) parts.push(`個性:${String(dec.long_memory.personality).slice(0, 28)}`);
            if (dec.long_memory.learning) parts.push(`学び:${String(dec.long_memory.learning).slice(0, 28)}`);
            if (dec.long_memory.impressions && Object.keys(dec.long_memory.impressions).length) {
              parts.push(`印象更新:${Object.keys(dec.long_memory.impressions).join('・')}`);
            }
            lmSummary = parts.length ? parts.join(' / ') : '長期記憶を整理した';
          }
        }

        const memTag = lmUpdated ? '・🧠長期記憶に定着' : '';
        return {
          actionLabel: `💤 寝て休んだ（元気+42・健康+10${memTag}）`,
          physicalResult: `その場でゆっくり休み、エネルギー+42・健康+10回復した${lmUpdated ? `（長期記憶を更新：${lmSummary}）` : ''}`,
          moved: false,
          longMemoryUpdated: lmUpdated,
          longMemoryNote: lmSummary,
          fallbackEmo: 'sleep'
        };
      }
    });

    // 4. 歩く・移動する
    registerAction({
      id: 'move',
      desc: '指定した方角(dir: 北/南/東/西/北西/北東/南西/南東)へ1マス歩く',
      run: ({ dir }) => {
        const curLv = (typeof getRobotHeightLevel === 'function') ? getRobotHeightLevel() : (ROBOT.pos.lv || 0);
        const dirShort = dir.name.replace('(斜め)', '');
        ROBOT.rotY = dir.rot;

        const nx = ROBOT.pos.x + dir.dx;
        const nz = ROBOT.pos.z + dir.dz;

        // 他の住人と完全重複しないかチェック
        if (window.ISLAND_ENTITIES) {
          const blocking = window.ISLAND_ENTITIES.getResidents().find(r => r.x === nx && r.z === nz);
          if (blocking) {
            return {
              actionLabel: `👟 ${dirShort}には${blocking.icon}${blocking.name}がいて進めなかった`,
              physicalResult: `${dirShort}(${nx},${nz})へ歩こうとしたが、そこに住人の${blocking.name}が立っていて進めなかった`,
              moved: false,
              fallbackEmo: 'surprise'
            };
          }
        }

        const chk = (typeof checkMoveAndPosture === 'function')
          ? checkMoveAndPosture(ROBOT.pos.x, ROBOT.pos.z, curLv, dir)
          : { canMove: (nx >= -2 && nx <= 2 && nz >= -2 && nz <= 2), posture: 'stand', targetLv: 0, reason: 'open' };

        if (!chk.canMove) {
          const reasonMap = {
            sea_edge: 'その先は海で行き止まりだった',
            too_high_step: '段差が高すぎて登れなかった',
            blocked_by_corner: '角が塞がっていて斜めに通れなかった'
          };
          const fact = reasonMap[chk.reason] || '障害物があって進めなかった';
          return {
            actionLabel: `🌊 ${dirShort}へ進めなかった（${chk.reason === 'sea_edge' ? '海際' : '行き止まり'}）`,
            physicalResult: `${dirShort}へ歩こうとしたが、${fact}（現在地(${ROBOT.pos.x},${ROBOT.pos.z})のまま）`,
            moved: false,
            fallbackEmo: 'think'
          };
        }

        ROBOT.pos.x = nx;
        ROBOT.pos.z = nz;
        ROBOT.pos.lv = chk.targetLv;
        ROBOT.pos.sx = 2;
        ROBOT.pos.sz = 2;
        ROBOT.posture = chk.posture || 'stand';

        life.vitality = Math.max(0, life.vitality - 3);
        life.fulfillment = Math.min(100, life.fulfillment + 3);
        life.clamp();
        if (typeof addExpPoint === 'function') addExpPoint('curiosity', 1);

        return {
          actionLabel: `👟 ${dirShort}へ歩いた (${nx},${nz})`,
          physicalResult: `${dirShort}へ1マス歩いて座標(${nx},${nz})へ移動した`,
          moved: true,
          fallbackEmo: 'fun'
        };
      }
    });

    // 5. 遊ぶ
    registerAction({
      id: 'play',
      desc: 'その場の風景・空・水音・思いつきを使って気ままに遊ぶ（生活充実が大きく回復）',
      run: ({ dec }) => {
        life.vitality = Math.max(0, life.vitality - 5);
        life.fulfillment = Math.min(100, life.fulfillment + 22);
        life.clamp();
        if (typeof addExpPoint === 'function') addExpPoint('cautionLimiter', 1);
        const idea = (dec && typeof dec.play_idea === 'string' && dec.play_idea.trim())
          ? dec.play_idea.trim().slice(0, 32)
          : '島でのびのび遊んだ';
        return {
          actionLabel: `🎵 遊んだ：${idea}（充実+22）`,
          physicalResult: `「${idea}」をして楽しく遊び、生活充実+22回復した`,
          moved: false,
          fallbackEmo: 'fun'
        };
      }
    });

    // 6. 他の住人と交流する
    registerAction({
      id: 'talk',
      desc: '周囲1マス以内にいる他の住人(target_resident)に話しかけて自由に会話する',
      run: ({ dec }) => {
        if (!window.ISLAND_ENTITIES) {
          return {
            actionLabel: '💬 周囲に話せる住人がいなかった',
            physicalResult: '誰かと話そうとしたが、この場に住人が見当たらなかった',
            moved: false,
            fallbackEmo: 'think'
          };
        }

        const nearby = window.ISLAND_ENTITIES.getNearbyResidents(1);
        if (!nearby.length) {
          const all = window.ISLAND_ENTITIES.getResidents();
          const hint = all.length
            ? all.map(r => `${r.name}(${dirLabelBetween(ROBOT.pos.x, ROBOT.pos.z, r.x, r.z)}へ${chebyshevDist(ROBOT.pos.x, ROBOT.pos.z, r.x, r.z)}マス)`).join('・')
            : '住人なし';
          return {
            actionLabel: '💬 近くに話しかけられる住人がいなかった',
            physicalResult: `住人と話そうとしたが周囲1マス以内に誰もいなかった（他の住人の位置：${hint}）`,
            moved: false,
            fallbackEmo: 'peek'
          };
        }

        const reqName = (dec && typeof dec.target_resident === 'string') ? dec.target_resident.trim() : '';
        const picked = (reqName && nearby.find(e => e.resident.name === reqName || reqName.includes(e.resident.name)))
          || nearby[0];
        const partner = picked.resident;

        // 相手の方を向く
        const dx = partner.x - ROBOT.pos.x, dz = partner.z - ROBOT.pos.z;
        if (dx !== 0 || dz !== 0) ROBOT.rotY = Math.atan2(dx, dz);

        const robotSaid = (dec && typeof dec.say === 'string' && dec.say.trim())
          ? dec.say.trim().slice(0, 65)
          : ((dec && typeof dec.thought === 'string' && dec.thought.trim()) ? dec.thought.trim().slice(0, 65) : 'やっほー、元気？');
        const resReply = (dec && typeof dec.resident_reply === 'string' && dec.resident_reply.trim())
          ? dec.resident_reply.trim().slice(0, 75)
          : 'うん、のんびり過ごしてるよ！';
        const resImp = (dec && typeof dec.resident_impression === 'string') ? dec.resident_impression.trim() : '';

        window.ISLAND_ENTITIES.recordResidentInteraction(partner.id, robotSaid, resReply, resImp);

        life.vitality = Math.max(0, life.vitality - 2);
        life.fulfillment = Math.min(100, life.fulfillment + 18);
        life.clamp();
        if (typeof addExpPoint === 'function') addExpPoint('logic', 1);

        return {
          actionLabel: `💬 ${partner.icon}${partner.name}と会話した（充実+18）`,
          physicalResult: `${partner.name}と会話した。自分「${robotSaid}」／${partner.name}「${resReply}」`,
          moved: false,
          interactedResidentId: partner.id,
          talkPartner: `${partner.icon}${partner.name}`,
          robotSpeech: robotSaid,
          residentReply: resReply,
          fallbackEmo: 'wave'
        };
      }
    });
  }

  // --------------------------------------------------------------------------
  // 第1段階・視界＆心と記憶の組み立て
  // --------------------------------------------------------------------------
  function buildPhase1WorldVision() {
    const areaName = window.ISLAND_ENTITIES ? window.ISLAND_ENTITIES.getCurrentArea().name : 'マイホーム';
    const timeEl = document.getElementById('ui-time');
    const timeLabel = timeEl ? timeEl.innerText.trim() : '☀️ 朝';
    const curLv = (typeof getRobotHeightLevel === 'function') ? getRobotHeightLevel() : 0;

    // 周囲8方向の歩行可否
    const moveSummary = (typeof ALL_DIRS !== 'undefined' ? ALL_DIRS : []).map(d => {
      const short = d.name.replace('(斜め)', '');
      const nx = ROBOT.pos.x + d.dx, nz = ROBOT.pos.z + d.dz;
      const blockedByRes = window.ISLAND_ENTITIES && window.ISLAND_ENTITIES.getResidents().find(r => r.x === nx && r.z === nz);
      if (blockedByRes) return `${short}:住人(${blockedByRes.name})`;
      const chk = (typeof checkMoveAndPosture === 'function')
        ? checkMoveAndPosture(ROBOT.pos.x, ROBOT.pos.z, curLv, d)
        : { canMove: true, reason: 'open' };
      return `${short}:${chk.canMove ? '歩ける' : (chk.reason === 'sea_edge' ? '海' : '不可')}`;
    }).join(' / ');

    // 島の上の食べ物・湧き水
    const apples = (WORLD_ITEMS || []).filter(it => it && it.type === 'apple').map(it => {
      const dist = chebyshevDist(ROBOT.pos.x, ROBOT.pos.z, it.x, it.z);
      const dir = dirLabelBetween(ROBOT.pos.x, ROBOT.pos.z, it.x, it.z);
      return `リンゴ(${dir}へ${dist}マス・座標${it.x},${it.z}${dist <= 1 ? '・今すぐ食べられる' : ''})`;
    });
    const waters = (WORLD_ITEMS || []).filter(it => it && it.type === 'water').map(it => {
      const dist = chebyshevDist(ROBOT.pos.x, ROBOT.pos.z, it.x, it.z);
      const dir = dirLabelBetween(ROBOT.pos.x, ROBOT.pos.z, it.x, it.z);
      return `湧き水スポット(${dir}へ${dist}マス・座標${it.x},${it.z}${dist <= 1 ? '・今すぐ飲める' : ''})`;
    });

    const bagApples = (typeof BAG !== 'undefined' && Array.isArray(BAG)) ? BAG.filter(x => x === 'apple').length : 0;
    const bagWaters = (typeof BAG !== 'undefined' && Array.isArray(BAG)) ? BAG.filter(x => x === 'water').length : 0;
    const residentsText = window.ISLAND_ENTITIES ? window.ISLAND_ENTITIES.formatResidentsForPrompt() : '他の住人はいない。';

    return [
      `・場所: ${areaName} / ${GAME_DAY}日目 ${timeLabel} / 現在座標(${ROBOT.pos.x},${ROBOT.pos.z})`,
      `・周囲8方向: ${moveSummary}`,
      `・島の食べ物: ${apples.length ? apples.join(', ') : '見当たらない'}`,
      `・島の水辺: ${waters.length ? waters.join(', ') : '見当たらない'}`,
      `・持ち物: リンゴ${bagApples}個, 水ボトル${bagWaters}個`,
      `・島にいる他の住人:\n${residentsText}`
    ].join('\n');
  }

  function collectBodyText() {
    const lines = [];
    if (typeof formatFiveGaugesText === 'function') {
      lines.push(`【現在の5ゲージ（判断材料）】${formatFiveGaugesText()}`);
    }
    if (typeof getEffectiveParams === 'function') {
      const eff = getEffectiveParams();
      const dream = (typeof getCurrentDreamTitle === 'function') ? getCurrentDreamTitle() : '探検家';
      lines.push(`【① キャラ願い（±・気質の傾き）】傾向:${dream} / ぼうけん:${eff.curiosity}, げいじゅつ:${eff.cautionLimiter}, ちから:${eff.power}, やさしさ:${eff.eco}, かしこさ:${eff.logic}`);
    }
    for (let i = 0; i < bodySensors.length; i++) {
      try {
        const res = bodySensors[i]();
        if (typeof res === 'string' && res.trim()) lines.push(res.trim());
      } catch (e) { console.warn('AICommCore bodySensor error:', e); }
    }
    return lines.join('\n');
  }

  function formatShortMemoryPages() {
    const pages = (typeof ROBOT !== 'undefined' && Array.isArray(ROBOT.diaryPages)) ? ROBOT.diaryPages : [];
    if (!pages.length) return '（まだ白紙です。起きた出来事が直近5件まで残ります）';
    return pages.map((p, idx) => `${idx + 1}P(${p.time || ''}): ${p.text}`).join('\n');
  }

  function buildPerceptionPayload(targetMode = ST.visionMode, isMoving = ST.lastTurnWasMoving, beforeVitalsNote = '') {
    const effectiveMode = CONST.B_MODE_LOCKED ? 'map' : targetMode;
    const actions = Array.from(actionMap.values());
    const actionIds = actions.map(a => a.id).join('/');
    const actionsText = actions.map(a => `- ${a.id}: ${a.desc}`).join('\n');
    const bodyText = collectBodyText();
    const shortMemText = formatShortMemoryPages();
    const longMemText = (typeof formatLongMemoryForPrompt === 'function')
      ? formatLongMemoryForPrompt()
      : '（まだない）';

    const fpvImageUrl = CAM.captureRobotFirstPersonImage(isMoving, true, true);
    let visionSection = '';
    let sendImageUrl = null;

    if (effectiveMode === 'image') {
      sendImageUrl = CAM.captureRobotFirstPersonImage(isMoving, true, false);
      visionSection = sendImageUrl ? '【1人称カメラ画像】今見えている視界です。' : buildPhase1WorldVision();
    } else {
      visionSection = (typeof visionProvider === 'function')
        ? String(visionProvider({ isMoving }) || buildPhase1WorldVision())
        : buildPhase1WorldVision();
    }

    const promptText = `あなたはパステル島で暮らす自律キャラクター（1号機）です。
毎ターン会話履歴はリセットされるため、以下の「3層の記憶・気質」「5ゲージ」「今の周囲状況」だけを手がかりに、自分の意思で1行動を選んでください。

【行動のルール】
- 5ゲージやキャラ願いは「強制命令」ではなく、自分で判断するための材料です。
- 食べ物・水・住人が離れているなら歩いて近づくなど、状況を考えて自由に選んでください。
- action が "talk" のときは、近くの住人へ話しかける言葉(say)と、その住人の性格・印象に沿った自然な返事(resident_reply)、住人から見たあなたの新しい印象(resident_impression)を台本なしで生成してください。
- action が "rest"（寝る・休む）のときだけ、一時記憶(5ページ)を振り返って long_memory（今の目標・育った個性・大事な学び1件・住人への印象）を更新してください。rest以外のターンでは long_memory は null にしてください。
- "thought" は画面に表示する心の声（やさしい日本語・70文字以内）。

【直前の体の変化】
${beforeVitalsNote || 'ターン経過'}

【今の周囲状況・住人】
${visionSection}

${bodyText}

【② 一時記憶（海馬・直近最大5ページ）】
${shortMemText}

【③ 長期記憶（大脳・寝る/休む時のみ定着・普段は読むだけ）】
${longMemText}

【選べる6行動（1つ選択）】
${actionsText}

以下のJSON形式のみで返答してください（前置き・解説禁止）:
{"action":"${actionIds}","dir":"北/南/東/西/北西/北東/南西/南東/none","play_idea":"遊ぶときの内容(play以外は空)","target_resident":"会話相手の名前(talk以外は空)","say":"相手へのひとこと(talk以外は空)","resident_reply":"相手の自然な返事(talk以外は空)","resident_impression":"相手から見た1号機の印象(talk以外は空)","long_memory":nullまたは{"goal":"今の目標1行","personality":"育った個性やこだわり","learning":"今回の大事な体験や学び1行","impressions":{"住人名":"その住人への印象1行"}},"emotion":"normal/joy/anger/sad/fun/fear/think/surprise/wave/sleep/pickup/run/peek/struggle","diary_summary":"一時記憶に残す短い一言(35文字以内)","thought":"画面に出す気持ち・つぶやき(70文字以内)"}`;

    return { promptText, sendImageUrl, fpvImageUrl, mode: effectiveMode, isMoving, actionsCount: actions.length };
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

  // --------------------------------------------------------------------------
  // メイン1ターン実行（実通信最優先・失敗時停止・追加API通信ゼロ）
  // --------------------------------------------------------------------------
  async function runTurn() {
    if (!ST.commEnabled) {
      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('error', '❌ 通信OFFのため停止中（ダミー行動・回復なし）');
      }
      showStopMessage('⏸️ 通信OFF（停止中）', '通信OFFのため思考を停止しています（ダミー行動は行いません）。⚙️設定の「📡 通信・AI」タブで通信ONにしてください。');
      return;
    }

    const key = (typeof safeStorage !== 'undefined') ? (safeStorage.getItem('api_groq') || '').trim() : '';
    if (!key) {
      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('error', '❌ Groq APIキー未設定のため停止中');
      }
      showStopMessage('⚠️ Groq APIキー未設定', 'Groq APIキーが未設定のため停止しました。⚙️設定の「📡 通信・AI」タブでキーを入力してください。');
      return;
    }

    const btn = document.getElementById('btn-action');
    const stEl = document.getElementById('ai-status');
    if (btn) btn.disabled = true;
    if (stEl) stEl.innerText = '🟪 Groq実通信中...';

    try {
      // 【輪っか①】ターン経過による裏5ゲージの自然変化
      const gaugesBeforeStr = (typeof formatFiveGaugesText === 'function') ? formatFiveGaugesText() : '-';
      let beforeVitalsNote = 'ターン経過';
      if (typeof applyTurnVitalsAndConditions === 'function') {
        const vRes = applyTurnVitalsAndConditions();
        beforeVitalsNote = vRes.summary;
      }
      if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();

      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('step1', `① 5ゲージ経過：${beforeVitalsNote}`);
      }

      // 【輪っか②】Groq実通信（1ターン1回）
      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        SYS.ui.setTrueLoopState('step2', '② Groq実通信中：3層記憶と周囲状況から自律判断中…');
      }

      const isMovingBefore = ST.lastTurnWasMoving;
      const facingBefore = CAM.rotToShortDirName(ROBOT.rotY || 0);
      const payload = buildPerceptionPayload(ST.visionMode, isMovingBefore, beforeVitalsNote);

      const res = await API.requestDecision(payload);
      if (!res.ok) {
        ST.lastTurnAudit = {
          hasData: true, turnNo: ST.turnSequenceNo + 1, time: new Date().toLocaleTimeString('ja-JP'),
          day: typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, mode: payload.mode,
          isMovingBefore, isMovingAfter: isMovingBefore, modelId: res.lastModelId || '-',
          facingBefore, facingAfter: facingBefore,
          beforeImageUrl: payload.fpvImageUrl, afterImageUrl: payload.fpvImageUrl,
          promptText: payload.promptText, rawResponse: res.lastRaw || '-', parsedJson: null,
          actionId: '-', dirName: '-',
          fiveGaugesBefore: gaugesBeforeStr,
          fiveGaugesAfter: (typeof formatFiveGaugesText === 'function') ? formatFiveGaugesText() : '-',
          talkPartner: '-', robotSpeech: '', residentReply: '',
          longMemoryUpdated: false, longMemoryNote: '-',
          subVal: '-', targetVal: '-', shapeVal: '-', faceVal: '-',
          itemName: '-', countVal: '-', goalText: '',
          emotionId: '-', motionLabel: '-',
          thoughtText: '', actionLabel: '❌ 通信エラーで停止（ダミー行動なし）',
          physicalResult: '通信失敗のため行動・回復ともに停止', error: res.reason
        };
        if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
          SYS.ui.setTrueLoopState('error', `❌ 通信エラーで停止しました：${res.reason}`);
        }
        if (typeof saveWorldState === 'function') saveWorldState();
        showStopMessage('❌ Groq通信エラー（停止）', `Groq APIと通信できなかったため停止しました（ダミー行動なし）。\n理由：${res.reason}`);
        return;
      }

      // 【輪っか③】通信成功 → 6行動実行・記憶更新・住人自律ステップ
      ST.turnSequenceNo++;
      if (++TIME_STEP >= 20) {
        TIME_STEP = 0;
        GAME_DAY++;
        DIARY_LOGS.push(`🌅 ${GAME_DAY}日目の朝を迎えた`);
      }

      const dec = res.data || {};
      const prevPos = {
        x: ROBOT.pos.x, z: ROBOT.pos.z, lv: ROBOT.pos.lv,
        sx: Number.isFinite(ROBOT.pos.sx) ? ROBOT.pos.sx : 2,
        sz: Number.isFinite(ROBOT.pos.sz) ? ROBOT.pos.sz : 2
      };

      const actId = normalizeActionId(dec.action);
      const chosenAction = actionMap.get(actId) || actionMap.get('play');
      const dir = findDirByShortName(dec.dir);
      const dirShort = dir.name.replace('(斜め)', '');

      let thoughtText = (typeof dec.thought === 'string' && dec.thought.trim())
        ? dec.thought.trim().slice(0, 90)
        : '今の気持ちで動いてみたよ。';
      const aiDiaryNote = (typeof dec.diary_summary === 'string' && dec.diary_summary.trim())
        ? dec.diary_summary.trim().slice(0, 45)
        : '';

      let actionLabel = `🔄 ${chosenAction.id}`;
      let physResult = `${chosenAction.id}を実行した`;
      let out = null;

      try {
        out = chosenAction.run({ dec, dir, prevPos });
        if (out && out.actionLabel) actionLabel = out.actionLabel;
        if (out && out.physicalResult) physResult = out.physicalResult;
      } catch (e) {
        console.warn('AICommCore action execution error:', e);
        physResult = '行動実行中にエラーが発生した';
      }

      // 会話時は画面メッセージ欄にやり取りも見えるように整形
      let displayMessage = thoughtText;
      if (chosenAction.id === 'talk' && out && out.talkPartner && out.residentReply) {
        displayMessage = `💬 自分「${out.robotSpeech}」\n${out.talkPartner}「${out.residentReply}」`;
      }

      const posChanged = (ROBOT.pos.x !== prevPos.x) || (ROBOT.pos.z !== prevPos.z) || (ROBOT.pos.lv !== prevPos.lv);
      ST.lastTurnWasMoving = Boolean(chosenAction.id === 'move' && ((out && out.moved === true) || posChanged));

      const reqEmo = typeof dec.emotion === 'string' ? dec.emotion.trim() : '';
      const fallbackEmo = (out && out.fallbackEmo) ? out.fallbackEmo : 'normal';
      ROBOT.emotion = (typeof POSE_TABLE !== 'undefined' && POSE_TABLE[reqEmo]) ? reqEmo : fallbackEmo;
      ROBOT.bulbEmotion = null;

      // 自律住人のターン後ステップ（会話相手以外は気ままに散歩／視線移動）
      if (window.ISLAND_ENTITIES && typeof window.ISLAND_ENTITIES.stepResidentsAfterTurn === 'function') {
        window.ISLAND_ENTITIES.stepResidentsAfterTurn((out && out.interactedResidentId) || '');
      }

      for (let i = 0; i < postHooks.length; i++) {
        try { postHooks[i]({ dec, dir, prevPos, out }); } catch (e) { console.warn('AICommCore postHook error:', e); }
      }

      // ② 一時記憶（海馬・5ページ）へその状況の記憶を記録
      const shortEntry = `${physResult}${aiDiaryNote ? `（${aiDiaryNote}）` : ''}`;
      if (typeof addShortMemoryPage === 'function') {
        addShortMemoryPage(ST.turnSequenceNo, shortEntry);
      }
      ST.shortTermMemory.push({ action: chosenAction.id, dir: dirShort, extra: '', thought: thoughtText, result: physResult });
      while (ST.shortTermMemory.length > CONST.MAX_SHORT_MEMORY) ST.shortTermMemory.shift();

      const lmGoal = (ROBOT.longMemory && ROBOT.longMemory.goal) ? ROBOT.longMemory.goal : '';
      ST.currentGoal = lmGoal;

      DIARY_LOGS.push(`📖 ${GAME_DAY}日目：${shortEntry}`);

      const actEl = document.getElementById('history-action');
      const msgEl = document.getElementById('message-box');
      if (actEl) actEl.innerText = actionLabel;
      if (msgEl) msgEl.innerText = displayMessage;

      if (SYS.ui && typeof SYS.ui.setTrueLoopState === 'function') {
        const lmBadge = (out && out.longMemoryUpdated) ? ' ＋ 🧠長期記憶定着' : '';
        SYS.ui.setTrueLoopState('step3', `③ 完了（一時記憶 ${(ROBOT.diaryPages || []).length}/5P${lmBadge}）`);
      }

      if (typeof manualCameraMode !== 'undefined' && manualCameraMode === 'robot' && typeof resetFpvToRobotFront === 'function') {
        resetFpvToRobotFront();
      }
      if (typeof rebuildTerrainAndItems === 'function') rebuildTerrainAndItems();
      if (typeof syncRobot3DPosition === 'function') syncRobot3DPosition();
      if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
      if (typeof cameraDirty !== 'undefined') cameraDirty = true;
      if (typeof updateEnvironmentAndUI === 'function') updateEnvironmentAndUI();
      if (typeof saveWorldState === 'function') saveWorldState();

      const afterImageUrl = CAM.captureRobotFirstPersonImage(ST.lastTurnWasMoving, true, true);
      const facingAfter = CAM.rotToShortDirName(ROBOT.rotY || 0);
      const finalEmotionId = ROBOT.emotion || 'normal';

      ST.lastTurnAudit = {
        hasData: true, turnNo: ST.turnSequenceNo, time: new Date().toLocaleTimeString('ja-JP'),
        day: typeof GAME_DAY !== 'undefined' ? GAME_DAY : 1, mode: payload.mode,
        isMovingBefore, isMovingAfter: ST.lastTurnWasMoving, modelId: res.modelId || '-',
        facingBefore, facingAfter, beforeImageUrl: payload.fpvImageUrl, afterImageUrl,
        promptText: payload.promptText, rawResponse: res.raw || '-', parsedJson: dec,
        actionId: chosenAction.id, dirName: chosenAction.id === 'move' ? dirShort : '-',
        fiveGaugesBefore: gaugesBeforeStr,
        fiveGaugesAfter: (typeof formatFiveGaugesText === 'function') ? formatFiveGaugesText() : '-',
        talkPartner: (out && out.talkPartner) ? out.talkPartner : '-',
        robotSpeech: (out && out.robotSpeech) ? out.robotSpeech : '',
        residentReply: (out && out.residentReply) ? out.residentReply : '',
        longMemoryUpdated: Boolean(out && out.longMemoryUpdated),
        longMemoryNote: (out && out.longMemoryNote) ? out.longMemoryNote : '-',
        subVal: '-', targetVal: (out && out.talkPartner) ? out.talkPartner : '-',
        shapeVal: '-', faceVal: '-', itemName: '-', countVal: '-',
        goalText: lmGoal || `一時記憶 ${(ROBOT.diaryPages || []).length}/5P`,
        emotionId: finalEmotionId, motionLabel: getMotionDisplayName(finalEmotionId),
        thoughtText: displayMessage, actionLabel, physicalResult: physResult, error: ''
      };
    } finally {
      setTimeout(() => {
        if (stEl && typeof getActiveBrainBadgeText === 'function') stEl.innerText = getActiveBrainBadgeText();
        if (typeof applyRobotBulbColor === 'function') applyRobotBulbColor();
        if (btn) btn.disabled = false;
      }, 220);
    }
  }

  // executeTurn を一本化
  window.executeTurn = runTurn;
  if (typeof executeTurn !== 'undefined') executeTurn = runTurn;
  const actionBtn = document.getElementById('btn-action');
  if (actionBtn) actionBtn.onclick = () => window.executeTurn();

  if (typeof getActiveBrainBadgeText === 'function') {
    getActiveBrainBadgeText = function() {
      if (ST.commEnabled && (safeStorage.getItem('api_groq') || '').trim()) return '🟪 Groq稼働(第1段階)';
      if (ST.commEnabled) return '⚠️ Groqキー未設定';
      return '⏸️ 通信OFF(停止中)';
    };
  }
  window.toggleAiCommSwitch = setEnabled;

  const coreApi = Object.freeze({
    version: '6.0-phase1-autonomous',
    portalTravelDisabled: CONST.PORTAL_TRAVEL_DISABLED,
    isEnabled, setEnabled, getVisionMode, setVisionMode, isMovingVision,
    registerAction, clearActions, registerSensor, registerBodySensor, registerVisionProvider, registerPostTurnHook,
    resetPhysicalHistory,
    getGoal: () => (ROBOT.longMemory && ROBOT.longMemory.goal) ? ROBOT.longMemory.goal : ST.currentGoal,
    setGoal: (g) => {
      const txt = String(g || '').slice(0, 80);
      ST.currentGoal = txt;
      if (ROBOT.longMemory) ROBOT.longMemory.goal = txt;
    },
    openVisionMonitor: (tab) => SYS.ui && SYS.ui.openVisionMonitor(tab),
    enablePinchZoomOnAllModals: () => SYS.ui && SYS.ui.enablePinchZoomOnAllModals(),
    resetAllModalZooms: () => SYS.ui && SYS.ui.resetAllModalZooms(),
    buildTurnCopyText: () => (SYS.ui && SYS.ui.buildTurnCopyText) ? SYS.ui.buildTurnCopyText() : '',
    getLastTurnAudit: () => ST.lastTurnAudit,
    getLastInspection: () => ST.lastTurnAudit,
    listActions: () => Array.from(actionMap.values()).map(a => ({ id: a.id, desc: a.desc }))
  });
  Object.defineProperty(window, 'AICommCore', { value: coreApi, writable: false, configurable: false });

  registerPhase1BuiltinActions();

  SYS.core = { buildPerceptionPayload, setEnabled, setVisionMode, resetPhysicalHistory, runTurn };
  if (window.DebugGuard) window.DebugGuard.markLoaded('ai_core.js');
})();
