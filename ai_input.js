// ============================================================================
// 【新土台 6/6：ai_input.js（#1/#3反映：宝箱横4面限定・気球[V1]中立定義）】
// ・AI(API)へ渡す「システム指示文・感覚テキスト・行動定義・JSON正規化」を一元管理
// ・家([H1]自分の家)・施設([F1]交換所/[F2]保管庫)・乗り物([V1]気球)・宝箱([C1]〜)・持ち物([I1]〜)へ番号ID付与
// ・宝箱の操作は同じ高さの横4方向(前後左右)のみ可、真上からは不可(#1)
// ・気球([V1])はAIへの誘導・強制ゼロで物理事実のみ中立に定義(#3)
// ・6ゲージ30%未満の連動消費(水分/満腹/元気/充実が30未満ごとに体力-1)を維持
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
      'move(移動・ドア入室・退室・気球操縦 / target:なし時はdir方向へ最大n=15歩の直線移動・斜めわき片側が空いていれば斜め15歩可 / 遠くに見える対象をtargetに番号または名前で指定すると15歩圏内の最短ルートで向かい、家・施設・気球は入口到達後に歩数が余っていればそのまま入室可 / 家・施設の室内からは正面の出口方向へ1歩外へ出て1ターン消費 / [V1]気球の中からはdir方向(水平8方向・上・下)へ最大n=15歩の空中移動、外へ出る時はtarget:降りる で出口から1歩外へ出る / 海への着水や段差よじ登りはそこで1ターン終了)',
      'interact(調べる・使う / 手が届く対象のみ・宝箱は同じ高さの横4方向から蓋を開けて中身確認・保管庫内はtarget:取り出す 土・種 や 取り出す すべて で複数まとめて取り出し可)',
      'dig(掘る / 周囲8マス隣1マスの(土)と表示された方向のみ・斜めも可・(土)がない方向(低い(-1)等)や真下dir:下は空振り・持ち物に空きがあれば回収)',
      'place(置く・積む・しまう / 持ち物にある物のみ可・地面置きは箱や建物のない空き地方向へtarget:番号または名前で置く・開いた宝箱の中へ入れる時は同じ高さの横4方向からtarget:宝箱へ●●を指定・保管庫内はtarget:土・種 や すべて で収納可・抱えている空の宝箱は空き地方向へtarget:宝箱で下ろす・真下は不可)',
      'pickup(拾う・取り出す・持ち上げる / 同じ高さの横4方向にある開いた宝箱の中身はtarget:すべて等でまとめて取り出し可・空の宝箱を両手で抱えて運ぶ時は横4方向からtarget:宝箱を指定・足元や周囲8マスの落ち物はtargetに番号または名前を指定して拾う)',
      'eat(食べる / 持ち物か周囲8マスに食べ物がある時・満腹度+50)',
      'drink(飲む / 水ボトルか周囲8マスの湧き水がある時・水ボトル水分+50・湧き水水分+100)',
      'posture(姿勢変更・観察 / targetに立ち・しゃがみ・座り・ジャンプ・観察のいずれか)',
      'throw(投げる / 持ち物をdir方向や凹み・穴空間へ投げ捨てる)',
      'push(押す / 隣1マスの積まれた土や箱など)',
      'play(遊ぶ / いつでも可・充実+1)',
      'rest(休憩 / 陸地のみ・1ターン消費で体力・元気・充実を各+1回復・基本消費なし)',
      'sleep(眠る / [H1]自分の家の中でのみ可・5ターン固定消費で体力・元気・充実を各+25回復・基本消費なし)'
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
    },

    ITEM_CODES: {
      onigiri:      'I1',
      water_bottle: 'I2',
      soil:         'I3',
      gem:          'I4',
      spring_item:  'I5',
      seed:         'I6',
      apple:        'I7',
      flower:       'I8',
      stone:        'I9',
      wood:         'I10',
      oil:          'I11',
      grass:        'I12'
    },

    BUILDING_META: {
      exchange: { code: 'F1', category: '施設',   name: '交換所' },
      storage:  { code: 'F2', category: '施設',   name: '保管庫' },
      home:     { code: 'H1', category: '家',     name: '自分の家' },
      balloon:  { code: 'V1', category: '乗り物', name: '気球' }
    }
  };

  function buildSystemPrompt() {
    return [
      '今の状態・周囲の状況・対象ごとの選択肢(5パターン)・記憶レポートを分析して次の1行動を決め、JSONオブジェクト1個のみ出力する。',
      '建物の分類と番号: 建物は「家（住む・眠る場所：[H1]自分の家）」「施設（お店や利用する場所：[F1]交換所・[F2]保管庫）」「乗り物（中に入って移動できる：[V1]気球）」に分かれる。家・施設・乗り物・宝箱([C1]等)・持ち物([I1]等)には番号が付く。targetには番号(例:H1・F2・V1・I1)でも正確な名前(例:自分の家・保管庫・気球・おにぎり)でも指定できる。',
      '消費・回復ルール: 通常行動は体力・水分・満腹度・元気・充実が各-2、移動（歩行・気球とも）は基本-1＋1歩ごとに-1。さらに水分・満腹度・元気・充実のうち30未満(29以下)の項目が1つあるごとに毎ターン体力が追加で-1（最大-4）減る。休憩は1ターンで体力・元気・充実が各+1、睡眠は[H1]自分の家の中限定で5ターン固定消費し体力・元気・充実が各+25（休憩・睡眠中の基本消費はなし。30未満連動の体力-1は発生する）。',
      '物理ルール: 「遠くに見える」対象にはinteractやpickupが届かないため先にmoveで向かう。moveでtargetに対象の番号や名前([F1]交換所・[F2]保管庫・[H1]自分の家・[V1]気球・[C1]宝箱など)を指定すると15歩圏内の最短ルートで移動し、家・施設・気球は入口到達後に歩数が余っていればそのまま中に入れる（好きな方向へ指定歩数だけ移動したい時はtarget:なしでdirとnを指定する）。斜め移動はわき2マスのうち片側が空いていれば土・建物・宝箱すべて統一で斜め15歩まで進める。通常の1段の段差(土・宝箱)はすべてよじ登りとなり1段登った時点で1ターン終了する。海への着水もそこで1ターン終了する。家・施設・気球の壁側からは素手でよじ登れず、正面入口やドア側斜め手前から入口方向へmoveすると中に入れる（入室時は自動で出口側を向く）。家・施設の屋根の上からは中に入れず利用もできない。家・施設の室内から外へ出る時は正面の出口方向へmoveで1歩出て1ターン消費する（外へ出てから次のターンで目的地へ移動する。出た直後に理由なく同じ室内へ戻らない）。[V1]気球の中にいる時は、move(dir, n)で水平8方向や上・下へ第1層全域を最大15歩まで気球ごと移動でき、move(target:降りる)で出口から外へ1歩出られる（空中で外へ出ると落下する）。宝箱は上へよじ登って乗ることはできるが、開閉(interact)・出し入れ(pickup/place)・持ち上げは同じ高さの横4方向(前後左右)からのみ可能で、真上に乗った状態や真下からは操作できない。宝箱は中身を出し入れすると自動で蓋が閉じる。空っぽの宝箱だけは横4方向からpickup(target:宝箱)で両手で抱えて運べ、抱えている間は平らな歩行・下り・空き地へplace(target:宝箱)で下ろす・観察のみできる。placeは持ち物にある物のみ可（落ちている物は先にpickupで拾う）。宝箱がある方向へ通常の地面置きはできないため、地面に置く時は箱のない空き地方向を選ぶ（開いた宝箱の中へしまう時だけ同じ高さの横4方向からtarget:宝箱へ●●を指定する）。土は周囲8マスで(土)が付いている地面や段差のみdigで掘れる。(土)が付いていない方向(低い(-1)や空の箱など)をdigしても空振りになる。自分の真下はdigもplaceも不可。1段掘った穴(低い(-1))へmoveで降りて周囲8マスの(土)を掘れば、2段目以降も階段状に掘り進めて戻れる（1ターン内で降りた後にそのまま上り段差へ登ることはできず、穴の底で止まる）。[F2]保管庫の中ではtargetに複数名(例:土・種)や「すべて」を指定して1回でまとめて出し入れできる。同じ失敗や、同じ行動・物の出し入れ・往復を繰り返さない。',
      '方角はすべて自分から見た相対方向（前/右前/右/右後/後/左後/左/左前/上/下/なし）で選ぶ。',
      '使えるaction: ' + INPUT_CONFIG.ACTIONS.join(' / '),
      'emotionは5種から選ぶ: normal(通常) / joy(喜) / anger(怒) / sad(悲) / surprise(驚)',
      'thoughtの書き方: 40文字以内のシンプルな日本語で、島に1人きりの自分の独り言（心のつぶやき）として書く。行動前のつぶやきなので「〜しよう」「〜してみる」「〜かな」「〜へ向かう」で書き、完了形（「〜した」）は使わない。誰かに話しかけたり誘ったりする語尾（「〜ね」「〜よ」「〜だよ」「〜しようね」「〜入ろうよ」）は禁止。歩数（「1歩」「2歩」「11歩」など）や番号（「[H1]」「[F2]」「[V1]」「[I1]」など）は書かない。家・施設・乗り物・持ち物の名前（自分の家・交換所・保管庫・気球・宝箱・おにぎり・水ボトル・種・土など）は別の言葉（「貯蔵庫」など）に言い換えず、正確な名前をそのまま使う。「リソース」「アイテム」「収集」「効率」などの硬い言葉やカタカナ語も使わない。宝箱の中へ物を入れる時は「宝箱の中に●●を入れてみる」のように書く（宝箱がある方向を「前の土に置く」と書かない）。良い例：「右前の種を拾ってみる」「左へ進んで保管庫へ向かう」「自分の家に入って眠ろうかな」「右前の土を掘ってみよう」「宝箱の中におにぎりを入れてみる」。[いま覚えたこと]がある時は先頭に「●●のルールを覚えた！」や「●●の商品を覚えた！」を短く繋げる。休憩は「ひと休みして元気をととのえよう」、睡眠は「自分の家でぐっすり眠ろう」、食事は「お腹をみたそう」、飲水は「のどをうるおそう」、交換は「集めた土を交換所へ持って行こう」と書く。',
      '出力JSON形式: {"action":"行動ID","dir":"相対方向","n":1,"target":"対象番号・対象名またはなし","emotion":"normal","thought":"40文字以内の短い独り言のみ"}'
    ].join('\n');
  }

  function resolveBuildingDisplayLabel(insideId) {
    const fallback = INPUT_CONFIG.BUILDING_META[insideId] || { code: '', category: '建物', name: '建物' };
    const vwBld = (window.VoxelWorld && Array.isArray(window.VoxelWorld.BUILDINGS))
      ? window.VoxelWorld.BUILDINGS.find(b => b && b.id === insideId)
      : null;
    const code = (vwBld && vwBld.code) ? vwBld.code : fallback.code;
    const category = (vwBld && vwBld.category) ? vwBld.category : fallback.category;
    const name = (vwBld && vwBld.name) ? vwBld.name : fallback.name;
    return code ? `${category}[${code}]${name}` : `${category}${name}`;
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
      placeSuffix = ` / 場所:${resolveBuildingDisplayLabel(insideId)}の中`;
    }
    const carrySuffix = (aeSt && aeSt.carriedChest) ? ' / 両手:空の宝箱を抱えている' : '';
    return `[時間と姿勢] ${day}日目 ${slotName} / 姿勢:${posture}${placeSuffix}${carrySuffix}`;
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
    const health = v(g.health, 100);
    const thirst = v(g.thirst, 100);
    const hunger = v(g.hunger, 100);
    const energy = v(g.energy, 100);
    const fulfillment = v(g.fulfillment, 60);
    const lowCount = [thirst, hunger, energy, fulfillment].filter(x => x < 30).length;
    const drainNote = lowCount > 0 ? ` (※30未満×${lowCount}で毎ターン体力追加-${lowCount})` : '';
    return [
      '[体の状態]',
      `${L.health}:${health}`,
      `${L.thirst}:${thirst}`,
      `${L.hunger}:${hunger}`,
      `${L.energy}:${energy}`,
      `${L.fulfillment}:${fulfillment}${drainNote}`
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
      const code = INPUT_CONFIG.ITEM_CODES[id];
      return code ? `[${code}]${name}×${totals[id]}` : `${name}×${totals[id]}`;
    });
    return `[持ち物] ${entries.length ? entries.join(', ') : 'なし'}`;
  }

  function getSurroundingsLines() {
    const eng = window.ActionEngine;
    const aeSt = (eng && eng.state) ? eng.state : null;
    const insideId = (aeSt && aeSt.insideBuildingId) || (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.insideBuildingId) || null;
    const distantLabel = insideId
      ? '外にある場所(外へ1歩出てから向かえる)'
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
    if (s === 'swim' || s === 'fly') return 'move';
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

  function sanitizeThoughtText(rawThought) {
    const cleaned = String(rawThought || '')
      .replace(/\[[A-Za-z]\d+\]\s*/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);
    return cleaned || '……';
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
    const thought = sanitizeThoughtText(obj.thought);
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
