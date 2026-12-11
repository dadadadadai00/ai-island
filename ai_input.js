// ============================================================================
// 【新土台 1/9 最終版：ai_input.js】
// ・AI(API)へ渡す「システム指示文・感覚テキスト・行動定義・JSON正規化」を一元管理
// ・ネタバレゼロ（未発見要素・UNAVAILABLE・計算式・東西南北・絶対座標・過去thoughtなし）
// ・略さない明確な日本語統一（アプリ表示→AI解釈ズレ防止の裏変換をここで完結）
// ============================================================================
(function initAiInputModule() {
  const SYS = window.AI_SYS = window.AI_SYS || {};

  // --- スマホ編集しやすい設定ブロック（表記・コマンド・感情の一元管理） ---
  const INPUT_CONFIG = {
    MAX_RECENT_EVENTS: 3,

    // アプリ表示とAIの解釈ズレを防ぐ裏変換表（1文字省略禁止）
    GAUGE_LABELS: {
      health:      '体力',
      thirst:      '水分(潤い)',
      hunger:      '満腹度',
      energy:      '元気(スタミナ)',
      fulfillment: '心の充実(気分)'
    },

    // 特徴・裏ゲージ（現在値のみ送信・上限/200は隠す）
    TRAIT_LABELS: {
      adventure: 'ぼうけん',
      art:       'げいじゅつ',
      power:     'ちから',
      kindness:  'やさしさ',
      wisdom:    'かしこさ'
    },

    // 自分基準の相対方向（東西南北なし）
    REL_DIRS: ['前', '右前', '右', '右後', '後', '左後', '左', '左前', '上', '下', 'なし'],

    // 行動ID一覧（move=水中自動泳ぎ / interact=調べる・使う1本化）
    ACTIONS: [
      'move(移動)',
      'interact(調べる・使う)',
      'dig(掘る)',
      'place(置く)',
      'pickup(拾う)',
      'eat(食べる)',
      'drink(飲む)',
      'posture(姿勢:立ち/しゃがみ/座り/ジャンプ)',
      'throw(投げる)',
      'push(押す)',
      'play(遊ぶ)',
      'rest(休憩)',
      'sleep(眠る:nでターン数)'
    ],

    // AIが選ぶ感情5種（既存20種モーションは物理連動側で維持）
    EMOTIONS: ['normal', 'joy', 'anger', 'sad', 'surprise'],

    // 持ち物ID→日本語名（所持中のものだけ変換）
    ITEM_LABELS: {
      onigiri:      'おにぎり',
      water_bottle: '水ボトル',
      soil:         '土',
      gem:          '宝石',
      spring_item:  '湧き水のもと',
      apple:        'リンゴ',
      flower:       '花',
      stone:        '石',
      wood:         '木',
      oil:          'オイル',
      grass:        '草'
    }
  };

  // --- システム指示文（最小限・人格強制なし・ネタバレなし） ---
  function buildSystemPrompt() {
    return [
      '返答はJSONオブジェクト1個のみ出力する。',
      '方角はすべて自分から見た相対方向（前/右前/右/右後/後/左後/左/左前/上/下/なし）で選ぶ。',
      '使えるaction: ' + INPUT_CONFIG.ACTIONS.join(' / '),
      'emotionは5種から選ぶ: normal(通常) / joy(喜) / anger(怒) / sad(悲) / surprise(驚)',
      '出力JSON形式: {"action":"行動ID","dir":"相対方向","n":1,"target":"対象名またはなし","emotion":"normal","thought":"50文字以内の自然な日本語のみ"}'
    ].join('\n');
  }

  // --- 時間帯・姿勢の日本語取得（1日25T表記や経験値は含めない） ---
  function getTimeAndPostureLine() {
    const day = (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? GAME_DAY : 1;
    let slotName = '朝';
    if (typeof getTimePeriodInfo === 'function') {
      const tp = getTimePeriodInfo(typeof TIME_STEP !== 'undefined' ? TIME_STEP : 0);
      if (tp && tp.short) slotName = tp.short;
    }

    const aeSt = (window.ActionEngine && window.ActionEngine.state) ? window.ActionEngine.state : null;
    let posture = '立ち';
    if ((aeSt && aeSt.sleepTurnsLeft > 0) || (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.sleepTurnsLeft > 0)) {
      posture = '睡眠';
    } else if ((aeSt && aeSt.isResting) || (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.isResting)) {
      posture = '休憩';
    } else if (aeSt && aeSt.inWater) {
      posture = (aeSt.diveDepth > 0) ? '潜水' : '泳ぎ';
    } else if (typeof ROBOT !== 'undefined' && ROBOT) {
      const pMap = { stand: '立ち', crawl: 'しゃがみ', crouch: 'しゃがみ', sit: '座り', swim: '泳ぎ', dive: '潜水' };
      posture = pMap[ROBOT.posture] || '立ち';
    }
    return `[時間と姿勢] ${day}日目 ${slotName} / 姿勢:${posture}`;
  }

  // --- 6ゲージ現在値（0〜100数値のみ・裏変換適用・警告や予測なし） ---
  function getGaugesLine() {
    const g = (typeof life !== 'undefined' && life) ? life : {};
    const L = INPUT_CONFIG.GAUGE_LABELS;
    const v = (val, defVal) => Math.max(0, Math.min(100, Math.round(Number.isFinite(Number(val)) ? Number(val) : defVal)));
    return [
      '[体の状態]',
      `${L.health}:${v(g.health, 100)}`,
      `${L.thirst}:${v(g.thirst, 100)}`,
      `${L.hunger}:${v(g.hunger, 100)}`,
      `${L.energy}:${v(g.energy, 100)}`,
      `${L.fulfillment}:${v(g.fulfillment, 60)}`
    ].join(' ');
  }

  // --- 特徴・裏ゲージ現在値（上限/200は隠す） ---
  function getTraitsLine() {
    const base = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.traits) ? ROBOT.traits : {};
    const hidden = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.hiddenParams) ? ROBOT.hiddenParams : {};
    const parts = Object.keys(INPUT_CONFIG.TRAIT_LABELS).map(key => {
      const label = INPUT_CONFIG.TRAIT_LABELS[key];
      const total = Math.round((Number(base[key]) || 0) + (Number(hidden[key]) || 0));
      return `${label}:${total}`;
    });
    return `[特徴] ${parts.join(' ')}`;
  }

  // --- 持ち物（所持しているアイテム名と個数のみ・空き枠や未所持品なし） ---
  function getBagLine() {
    const rawBag = (window.ActionEngine && window.ActionEngine.state && Array.isArray(window.ActionEngine.state.bag))
      ? window.ActionEngine.state.bag : [];
    const totals = {};
    rawBag.forEach(slot => {
      if (!slot) return;
      if (typeof slot === 'string') {
        totals[slot] = (totals[slot] || 0) + 1;
      } else if (slot.id && Number(slot.count) > 0) {
        totals[slot.id] = (totals[slot.id] || 0) + Math.floor(Number(slot.count));
      }
    });
    const entries = Object.keys(totals).map(id => {
      const name = INPUT_CONFIG.ITEM_LABELS[id] || id;
      return `${name}×${totals[id]}`;
    });
    return `[持ち物] ${entries.length ? entries.join(', ') : 'なし'}`;
  }

  // --- 360°周囲・視界（相対方向・障害物裏不可視・未確認は見た目のみ） ---
  function getSurroundingsLines() {
    const eng = window.ActionEngine;
    if (eng && typeof eng.getRelativeSurroundings === 'function') {
      const s = eng.getRelativeSurroundings();
      const lines = ['[周囲(自分基準)]'];
      lines.push(`見えるもの: ${(s.visible && s.visible.length) ? s.visible.join(' / ') : '特になし'}`);
      lines.push(`足元と隣: ${s.adjacentText || '前:平ら / 右:平ら / 左:平ら / 後:平ら / 上:空 / 下:地面'}`);
      if (s.drops && s.drops.length) {
        lines.push(`近くの落ち物: ${s.drops.join(' / ')}`);
      }
      return lines;
    }
    return [
      '[周囲(自分基準)]',
      '見えるもの: 特になし',
      '足元と隣: 前:平ら / 右:平ら / 左:平ら / 後:平ら / 上:空 / 下:地面'
    ];
  }

  // --- 直近の体験（最大3ターン・物理結果のみ・過去thoughtは絶対に渡さない） ---
  function getRecentEventsLines() {
    const src = (typeof ROBOT !== 'undefined' && ROBOT && Array.isArray(ROBOT.diaryPages) && ROBOT.diaryPages.length)
      ? ROBOT.diaryPages
      : ((SYS.state && Array.isArray(SYS.state.shortTermMemory)) ? SYS.state.shortTermMemory : []);
    const sliced = src.slice(-INPUT_CONFIG.MAX_RECENT_EVENTS);
    const lines = ['[直近の出来事]'];
    if (!sliced.length) {
      lines.push('まだ何もない');
      return lines;
    }

    const compact = [];
    sliced.forEach(item => {
      const act = String(item.actionText || item.action || '').trim();
      const res = String(item.resultText || item.result || item.text || '').trim();
      const text = act ? `${act} → ${res}` : res;
      if (!text) return;
      const rep = Math.max(1, Math.floor(Number(item.repeatCount) || 1));
      const prev = compact[compact.length - 1];
      if (prev && prev.text === text) {
        prev.count += rep;
      } else {
        compact.push({ text, count: rep });
      }
    });

    if (!compact.length) {
      lines.push('まだ何もない');
      return lines;
    }
    compact.forEach(c => {
      lines.push(c.count > 1 ? `・${c.text}（${c.count}回連続）` : `・${c.text}`);
    });
    return lines;
  }

  // --- 送信テキスト本体の組み立て ---
  function buildUserPrompt() {
    return [
      getTimeAndPostureLine(),
      getGaugesLine(),
      getTraitsLine(),
      getBagLine(),
      ...getSurroundingsLines(),
      ...getRecentEventsLines()
    ].join('\n');
  }

  // --- API送信・レポート共通ペイロード生成（土台段階はテキストのみ送信） ---
  function buildPayload(options = {}) {
    const isMoving = Boolean(options.isMoving);
    const capturePreview = options.capturePreview !== false;
    let previewImageUrl = null;
    if (capturePreview && SYS.camera && typeof SYS.camera.capturePanorama === 'function') {
      try {
        previewImageUrl = SYS.camera.capturePanorama({
          useLogicalPos: options.useLogicalPos !== false,
          hideHumanLabels: true,
          includeTopBottom: true,
          showLabels: true
        });
      } catch (e) {
        previewImageUrl = null;
      }
    }
    return {
      mode: 'text',
      systemText: buildSystemPrompt(),
      promptText: buildUserPrompt(),
      sendImageUrl: null,
      previewImageUrl,
      fpvImageUrl: previewImageUrl,
      isMoving
    };
  }

  // --- AI返答JSONの正規化 ---
  function normalizeDir(rawDir) {
    const s = String(rawDir || '').trim();
    if (INPUT_CONFIG.REL_DIRS.includes(s)) return s;
    const map = {
      front: '前', forward: '前', f: '前',
      front_right: '右前', fr: '右前',
      right: '右', r: '右',
      back_right: '右後', br: '右後',
      back: '後', backward: '後', b: '後',
      back_left: '左後', bl: '左後',
      left: '左', l: '左',
      front_left: '左前', fl: '左前',
      up: '上', u: '上',
      down: '下', d: '下',
      none: 'なし', '': 'なし'
    };
    return map[s.toLowerCase()] || '前';
  }

  function normalizeAction(rawAction) {
    const s = String(rawAction || '').trim().toLowerCase();
    const valid = ['move', 'interact', 'dig', 'place', 'pickup', 'eat', 'drink', 'posture', 'throw', 'push', 'play', 'rest', 'sleep'];
    if (valid.includes(s)) return s;
    if (s === 'swim') return 'move';
    if (s === 'read' || s === 'exchange' || s === 'store' || s === 'take' || s === 'use' || s === 'check') return 'interact';
    return 'move';
  }

  function normalizeEmotion(rawEmotion) {
    const s = String(rawEmotion || '').trim().toLowerCase();
    if (INPUT_CONFIG.EMOTIONS.includes(s)) return s;
    const jpMap = { '通常': 'normal', '喜': 'joy', '怒': 'anger', '悲': 'sad', '驚': 'surprise' };
    return jpMap[String(rawEmotion || '').trim()] || 'normal';
  }

  function normalizeDecision(raw) {
    const obj = (raw && typeof raw === 'object') ? raw : {};
    const action = normalizeAction(obj.action);
    const dir = normalizeDir(obj.dir);
    const rawN = Number(obj.n ?? obj.steps ?? obj.count ?? 1);
    const n = Number.isFinite(rawN) ? Math.max(1, Math.min(25, Math.round(rawN))) : 1;
    const target = String(obj.target || 'なし').trim() || 'なし';
    const emotion = normalizeEmotion(obj.emotion);
    const thought = String(obj.thought || '').replace(/\s+/g, ' ').trim().slice(0, 60) || '……';
    return { action, dir, n, target, emotion, thought };
  }

  SYS.input = {
    CONFIG: INPUT_CONFIG,
    buildSystemPrompt,
    buildUserPrompt,
    buildPayload,
    normalizeDecision,
    normalizeDir,
    normalizeAction,
    normalizeEmotion
  };
})();
