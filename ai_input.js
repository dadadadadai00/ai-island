// ============================================================================
// 【新土台 6/6：ai_input.js（#3〜#7反映：空振り防止・target最短移動/入室・3方向退室）】
// ・AI(API)へ渡す「システム指示文・感覚テキスト・行動定義・JSON正規化」を一元管理
// ・thoughtは1人きりの独り言として「〜しよう」「〜してみる」「〜かな」「〜へ向かう」で統一
//   （語りかけ語尾「〜ね/〜よ/〜だよ」・歩数表記・完了形・硬い語/カタカナ語・名称言い換えを禁止）
// ・周囲8方向(前/右前/右/右後/後/左後/左/左前)の掘削・配置・拾得を案内（(土)なし方向へのdig空振り防止を明記）
// ・moveは「target:なし時の直線移動(1〜15歩)」と「target指定時の15歩圏内最短ルート移動＆余り歩数入室」を両立
// ・建物退室は正面出口＋障害物のないドア側斜め2方向の計3方向に対応
// ・周囲情報を「手が届く(隣・足元・室内)」と「遠くに見える/外にある場所(移動が必要)」の2段へ分離
// ・対象ごとの「5パターン選択肢」＋日記帳レポート10件（最近5 / 重要3 / 失敗・成功2）を送信
// ・ネタバレゼロ（未発見要素・UNAVAILABLE・計算式・東西南北・絶対座標・過去thoughtなし）
// ============================================================================
(function initAiInputModule() {
  const SYS = window.AI_SYS = window.AI_SYS || {};

  const INPUT_CONFIG = {
    MAX_RECENT_EVENTS: 5,
    MAX_IMPORTANT_MEMORIES: 3,
    MAX_OUTCOME_MEMORIES: 2,

    GAUGE_LABELS: {
      health:      '体力',
      thirst:      '水分(潤い)',
      hunger:      '満腹度',
      energy:      '元気(スタミナ)',
      fulfillment: '心の充実(気分)'
    },

    TRAIT_LABELS: {
      adventure: 'ぼうけん',
      art:       'げいじゅつ',
      power:     'ちから',
      kindness:  'やさしさ',
      wisdom:    'かしこさ'
    },

    REL_DIRS: ['前', '右前', '右', '右後', '後', '左後', '左', '左前', '上', '下', 'なし'],

    // 全行動を「行動ID(効果 / 使える条件)」で統一
    ACTIONS: [
      'move(移動・ドア入室・退室 / target:なし時はdir方向へ最大n=15歩の直線移動 / 遠くに見える対象や外にある施設名をtarget指定すると15歩圏内の最短ルートで向かい、建物の入口到達後に歩数が余っていればそのまま入室可 / 建物からは正面出口または障害物のないドア側斜め2方向の計3方向へ退室可)',
      'interact(調べる・使う / 手が届く対象のみ・宝箱は蓋を開けて中身確認・保管庫内はtarget:取り出す 土・種 や 取り出す すべて で複数まとめて取り出し可)',
      'dig(掘る / 周囲8マス隣1マスの(土)と表示された方向のみ・斜めも可・(土)がない方向(低い(-1)等)や真下dir:下は空振り・持ち物に空きがあれば回収)',
      'place(置く・積む / 持ち物を周囲8マスの空き地や凹み・開いた箱へ・真下は不可・保管庫や開いた箱へはtarget:土・種 や すべて で複数まとめて収納可)',
      'pickup(拾う・取り出す / 開いた宝箱の中身はtarget:すべて等でまとめて取り出し可・足元や周囲8マスの落ち物はtargetに対象名を指定して拾う)',
      'eat(食べる / 満腹度80未満かつ持ち物か周囲8マスに食べ物がある時)',
      'drink(飲む / 水分100未満かつ水ボトルか周囲8マスの湧き水がある時)',
      'posture(姿勢変更・観察 / targetに立ち・しゃがみ・座り・ジャンプ・観察のいずれか)',
      'throw(投げる / 持ち物をdir方向や凹み・穴空間へ投げ捨てる)',
      'push(押す / 隣1マスの積まれた土や箱など)',
      'play(遊ぶ / いつでも可・気分回復)',
      'rest(休憩 / 元気80未満・陸地のみ・リラックスして元気と気分を回復)',
      'sleep(眠る / 元気50未満・陸地のみ・nでターン数)'
    ],

    EMOTIONS: ['normal', 'joy', 'anger', 'sad', 'surprise'],

    ITEM_LABELS: {
      onigiri:      'おにぎり',
      water_bottle: '水ボトル',
      soil:         '土',
      gem:          '宝石',
      spring_item:  '湧き水のもと',
      seed:         '種',
      apple:        'リンゴ',
      flower:       '花',
      stone:        '石',
      wood:         '木',
      oil:          'オイル',
      grass:        '草'
    }
  };

  function buildSystemPrompt() {
    return [
      '今の状態・周囲の状況・対象ごとの選択肢(5パターン)・記憶レポートを分析して次の1行動を決め、JSONオブジェクト1個のみ出力する。',
      '物理ルール: 「遠くに見える」対象や室内から知っている外の施設にはinteractやpickupが届かないため先にmoveで向かう。moveでtargetに対象名(交換所・保管庫・宝箱など)を指定すると15歩圏内の最短ルートで移動し、建物は入口到達後に歩数が余っていればそのまま入室できる（好きな方向へ指定歩数だけ直線移動したい時や、1歩だけ外へ出て考えたい時はtarget:なしでdirとnを指定する）。宝箱はinteractで蓋を開けて中身確認し、次ターンでpickupするとまとめて取り出せる。建物は正面入口やドア側斜め手前から建物方向へmoveすると中に入れ（入口前が1段低くてもよじ登って入室可）、室内からは正面出口または障害物のないドア側斜め2方向の計3方向へ退室できる。土は周囲8マス(前/右前/右/右後/後/左後/左/左前)で(土)が付いている地面や段差のみdigで掘れる。(土)が付いていない方向(低い(-1)や空の箱など)をdigしても空振りになる。自分の真下はdigもplaceも不可。1段掘った穴(低い(-1))へmoveで降りて周囲8マスの(土)を掘れば、2段目以降も階段状に掘り進めて戻れる（1ターン内で降りた後にそのまま上り段差へ登ることはできず、穴の底で止まる）。保管庫や開いた宝箱ではtargetに複数名(例:土・種)や「すべて」を指定して枠に入る分を1回でまとめて出し入れできる。同じ失敗や、同じ行動・物の出し入れ・往復を繰り返さない。',
      '方角はすべて自分から見た相対方向（前/右前/右/右後/後/左後/左/左前/上/下/なし）で選ぶ。',
      '使えるaction: ' + INPUT_CONFIG.ACTIONS.join(' / '),
      'emotionは5種から選ぶ: normal(通常) / joy(喜) / anger(怒) / sad(悲) / surprise(驚)',
      'thoughtの書き方: 40文字以内のシンプルな日本語で、島に1人きりの自分の独り言（心のつぶやき）として書く。行動前のつぶやきなので「〜しよう」「〜してみる」「〜かな」「〜へ向かう」で書き、完了形（「〜した」）は使わない。誰かに話しかけたり誘ったりする語尾（「〜ね」「〜よ」「〜だよ」「〜しようね」「〜入ろうよ」）は禁止。歩数（「1歩」「2歩」「11歩」など）は書かない。建物名や持ち物の名前（交換所・保管庫・宝箱・おにぎり・水ボトル・種・土など）は別の言葉（「貯蔵庫」など）に言い換えず、そのまま使う。「リソース」「アイテム」「収集」「効率」などの硬い言葉やカタカナ語も使わない。良い例：「右前の種を拾ってみる」「左へ進んで保管庫へ向かう」「保管庫に入ろうかな」「右前の土を掘ってみよう」。[いま覚えたこと]がある時は先頭に「●●のルールを覚えた！」や「●●の商品を覚えた！」を短く繋げる。体力100の時に「体力回復」「体力が低い」と書かず、休憩は「ひと休みして元気をととのえよう」、食事は「お腹をみたそう」、飲水は「のどをうるおそう」、交換は「集めた土を交換所へ持って行こう」と書く。',
      '出力JSON形式: {"action":"行動ID","dir":"相対方向","n":1,"target":"対象名またはなし","emotion":"normal","thought":"40文字以内の短い独り言のみ"}'
    ].join('\n');
  }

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

    const insideId = (aeSt && aeSt.insideBuildingId) || (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.insideBuildingId) || null;
    let placeSuffix = '';
    if (insideId) {
      const vwBld = (window.VoxelWorld && Array.isArray(window.VoxelWorld.BUILDINGS))
        ? window.VoxelWorld.BUILDINGS.find(b => b && b.id === insideId)
        : null;
      const bName = (vwBld && vwBld.name)
        ? vwBld.name
        : (insideId === 'exchange' ? '交換所' : (insideId === 'storage' ? '保管庫' : '建物'));
      placeSuffix = ` / 場所:${bName}の中`;
    }
    return `[時間と姿勢] ${day}日目 ${slotName} / 姿勢:${posture}${placeSuffix}`;
  }

  function getJustLearnedLine() {
    const f = (window.ActionEngine && window.ActionEngine.state)
      ? window.ActionEngine.state.justLearnedFacility
      : null;
    if (!f || !f.name) return '';
    if (f.kind === 'item') {
      return `[いま覚えたこと] ${f.name}の商品を初めて知った（thoughtの先頭に「${f.name}の商品を覚えた！」と短く入れて次の行動を繋げる）`;
    }
    return `[いま覚えたこと] ${f.name}のルールを初めて知った（thoughtの先頭に「${f.name}のルールを覚えた！」と短く入れて次の行動を繋げる）`;
  }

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

  function getTraitsLine() {
    if (window.TRAITS_SYSTEM_LOCKED) return '';
    const base = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.traits) ? ROBOT.traits : {};
    const hidden = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.hiddenParams) ? ROBOT.hiddenParams : {};
    const parts = Object.keys(INPUT_CONFIG.TRAIT_LABELS).map(key => {
      const label = INPUT_CONFIG.TRAIT_LABELS[key];
      const total = Math.round((Number(base[key]) || 0) + (Number(hidden[key]) || 0));
      return `${label}:${total}`;
    });
    return `[特徴] ${parts.join(' ')}`;
  }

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

  function getSurroundingsLines() {
    const eng = window.ActionEngine;
    const aeSt = (eng && eng.state) ? eng.state : null;
    const insideId = (aeSt && aeSt.insideBuildingId) || (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.insideBuildingId) || null;
    const distantLabel = insideId
      ? '外にある場所(moveのtarget指定で向かえる)'
      : '遠くに見える(移動が必要)';
    const fallbackAdj = '前:平ら(土) / 右前:平ら(土) / 右:平ら(土) / 右後:平ら(土) / 後:平ら(土) / 左後:平ら(土) / 左:平ら(土) / 左前:平ら(土) / 上:空 / 下:地面';

    if (eng && typeof eng.getRelativeSurroundings === 'function') {
      const s = eng.getRelativeSurroundings();
      const reachableList = Array.isArray(s.reachable) ? s.reachable : [];
      const distantList = Array.isArray(s.distant)
        ? s.distant
        : (Array.isArray(s.visible) ? s.visible : []);

      return [
        '[周囲(自分基準)]',
        `手が届く(隣・足元・室内): ${reachableList.length ? reachableList.join(' / ') : 'なし'}`,
        `${distantLabel}: ${distantList.length ? distantList.join(' / ') : '特になし'}`,
        `足元と隣: ${s.adjacentText || fallbackAdj}`
      ];
    }
    return [
      '[周囲(自分基準)]',
      '手が届く(隣・足元・室内): なし',
      `${distantLabel}: 特になし`,
      `足元と隣: ${fallbackAdj}`
    ];
  }

  // 対象ごとの5パターン選択肢をAIへ送信
  function getOptionSetsLines() {
    const eng = window.ActionEngine;
    if (!eng || typeof eng.getContextualOptionSets !== 'function') return [];
    const sets = eng.getContextualOptionSets();
    if (!Array.isArray(sets) || !sets.length) return [];

    const lines = ['[対象ごとの選択肢(5パターン)]'];
    sets.forEach(s => {
      if (!s || !s.subject || !Array.isArray(s.options) || !s.options.length) return;
      lines.push(`・${s.subject}: ${s.options.join(' / ')}`);
    });
    return lines.length > 1 ? lines : [];
  }

  function formatMemoryEntry(item) {
    if (!item) return '';
    if (typeof item === 'string') return item.trim();
    const act = String(item.actionText || item.action || '').trim();
    const res = String(item.resultText || item.result || item.text || '').trim();
    const base = act ? `${act} → ${res}` : res;
    if (!base) return '';
    const rep = Math.max(1, Math.floor(Number(item.repeatCount) || 1));
    return rep > 1 ? `${base}（${rep}回連続）` : base;
  }

  // 日記帳レポートの記憶10件（最近5・重要3・失敗/成功2）を物理結果ベースで送信
  function getMemoryReportLines() {
    const lim = window.MEMORY_LIMITS || {
      RECENT: INPUT_CONFIG.MAX_RECENT_EVENTS,
      IMPORTANT: INPUT_CONFIG.MAX_IMPORTANT_MEMORIES,
      OUTCOMES: INPUT_CONFIG.MAX_OUTCOME_MEMORIES
    };

    const rep = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.memoryReport && typeof ROBOT.memoryReport === 'object')
      ? ROBOT.memoryReport : null;

    const recentSrc = (rep && Array.isArray(rep.recent) && rep.recent.length)
      ? rep.recent
      : ((typeof ROBOT !== 'undefined' && ROBOT && Array.isArray(ROBOT.diaryPages) && ROBOT.diaryPages.length)
          ? ROBOT.diaryPages
          : ((SYS.state && Array.isArray(SYS.state.shortTermMemory)) ? SYS.state.shortTermMemory : []));
    const importantSrc = (rep && Array.isArray(rep.important)) ? rep.important : [];
    const outcomesSrc  = (rep && Array.isArray(rep.outcomes))  ? rep.outcomes  : [];

    const lines = [];

    lines.push('【最近の記憶】');
    const recentItems = recentSrc.slice(-lim.RECENT).map(formatMemoryEntry).filter(Boolean);
    if (recentItems.length) recentItems.forEach(t => lines.push(`・${t}`));
    else lines.push('・まだ何もない');

    lines.push('【重要な記憶】');
    const impItems = importantSrc.slice(-lim.IMPORTANT).map(formatMemoryEntry).filter(Boolean);
    if (impItems.length) impItems.forEach(t => lines.push(`・${t}`));
    else lines.push('・まだ何もない');

    lines.push('【失敗・成功の経験】');
    const outItems = outcomesSrc.slice(-lim.OUTCOMES).map(formatMemoryEntry).filter(Boolean);
    if (outItems.length) outItems.forEach(t => lines.push(`・${t}`));
    else lines.push('・まだ何もない');

    return lines;
  }

  function buildUserPrompt() {
    const blocks = [
      getTimeAndPostureLine()
    ];
    const learnedLine = getJustLearnedLine();
    if (learnedLine) blocks.push(learnedLine);
    blocks.push(getGaugesLine());
    const traitsLine = getTraitsLine();
    if (traitsLine) blocks.push(traitsLine);
    blocks.push(
      getBagLine(),
      ...getSurroundingsLines(),
      ...getOptionSetsLines(),
      ...getMemoryReportLines()
    );
    return blocks.join('\n');
  }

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
    if (s === 'look' || s === 'observe' || s === 'watch') return 'posture';
    if (s === 'get' || s === 'loot' || s === 'grab') return 'pickup';
    if (s === 'read' || s === 'exchange' || s === 'store' || s === 'take' || s === 'use' || s === 'check' || s === 'open') return 'interact';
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
    const maxN = action === 'move' ? 15 : 99;
    const n = Number.isFinite(rawN) ? Math.max(1, Math.min(maxN, Math.round(rawN))) : 1;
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
