// ============================================================================
// 【新土台 2/3：action_engine.js（#1〜#3・#5・#6 統合完全版）】
// ・#1 水分100時はdrink、満腹度100時はeatを物理不可＆選択肢・監査から非表示（緊急回復空き枠も90以上は飲食除外）
// ・#2 コマンド監査のpoint判定で、目標維持中は別対象のpoint欠落を🟡にしない
// ・#3 コマンド監査の交換所interact判定で、ルール習得済かつ土・宝石0時は🟡にしない
// ・#5 [F1]交換所・[F2]保管庫の室内でeat/drink/play/restを物理不可＆選択肢・監査から非表示
// ・#6 [H1]自分の家の睡眠を2段階化（5ターン各+50回復／10ターン各+100回復・毎ターン+10）
// ============================================================================
(function initActionEngine() {
  const AE = window.ActionEngine = window.ActionEngine || {};

  // 回復アイテム5段階共通表（Tier 1〜5：+10 / +20 / +30 / +40 / +50・0ターン・5ゲージ回復）
  // 生果実（リンゴ・ヤシの実）・生魚は Tier 2（+20）基準、動的クラフト回復アイテムは Tier 1〜5 を自動決定
  const RECOVERY_TIER_TABLE = Object.freeze({
    1: Object.freeze({ tier: 1, key: 'tier1', amount: 10 }),
    2: Object.freeze({ tier: 2, key: 'tier2', amount: 20 }),
    3: Object.freeze({ tier: 3, key: 'tier3', amount: 30 }),
    4: Object.freeze({ tier: 4, key: 'tier4', amount: 40 }),
    5: Object.freeze({ tier: 5, key: 'tier5', amount: 50 })
  });

  // Step 5：1ターン基本消費5段階共通表（Tier 1〜5：合計 -1 / -2 / -3 / -4 / -5）
  // 現行の本番正式仕様は Tier 1（合計 -1）。将来の体格差・難易度調整時は BASE_DRAIN_TIER で段階切替可能
  const BASE_DRAIN_TIER_TABLE = Object.freeze({
    1: Object.freeze({ tier: 1, key: 'minimal',  label: '省エネ',   turnDrain: 1, actionDrain: 0, totalDrain: 1 }),
    2: Object.freeze({ tier: 2, key: 'standard', label: '標準',     turnDrain: 1, actionDrain: 1, totalDrain: 2 }),
    3: Object.freeze({ tier: 3, key: 'heavy',    label: 'やや重め', turnDrain: 2, actionDrain: 1, totalDrain: 3 }),
    4: Object.freeze({ tier: 4, key: 'intense',  label: '重め',     turnDrain: 2, actionDrain: 2, totalDrain: 4 }),
    5: Object.freeze({ tier: 5, key: 'extreme',  label: '極限',     turnDrain: 3, actionDrain: 2, totalDrain: 5 })
  });
  const DEFAULT_BASE_DRAIN_TIER = 1;

  const CONST = AE.CONST = {
    STORAGE_KEY: 'ais_island_action_state_v7',
    WALK_MAX_STEP: 5,       // 素の徒歩1ターン最大歩数（将来装備で 5/10/15/20/25 へ段階拡張予定）
    CLIMB_STEP_COST: 1,     // 1段よじ登りの歩数コスト（1歩消費・登った時点でターン終了）
    BALLOON_MAX_STEP: 15,   // 気球の1ターン最大移動マス数
    FIXED_MOVE_STEP: 5,     // 互換予約
    CHEST_MAX_SLOTS: 5,
    MAX_DIVE_TURNS: 3,
    SLEEP_FIXED_TURNS: 5,
    SLEEP_LONG_TURNS: 10,
    WATER_BOTTLE_RECOVERY: 50,
    ONIGIRI_RECOVERY: 50,
    FRUIT_RECOVERY: RECOVERY_TIER_TABLE[2].amount, // Tier 2基準：果実（リンゴ・ヤシの実）は5ゲージ各+20回復（経験除く）
    FISH_RECOVERY: RECOVERY_TIER_TABLE[2].amount,  // Tier 2基準：魚（生食）は5ゲージ各+20回復（経験除く）
    FISHING_SUCCESS_CHANCE: 0.5,     // 海辺での魚釣り成功率（50%）
    FISHING_DAILY_CATCH_LIMIT: 1,    // 1日に釣れる魚の上限（1匹）
    FISHING_DAILY_ATTEMPT_LIMIT: 4,  // 外れ続け防止の1日試行上限（4回）
    FISHING_ROD_DURABILITY: 0,       // 0=土台テスト中は壊れず何度でも使用可
    AUTO_CRAFT_FISHING_ROD_ENABLED: false, // 釣り竿自動合成フラグ（false=既定OFFで自由craft/build優先・trueで旧自動合成復帰可）
    STRUCTURE_DECAY_ENABLED: true,         // 建築劣化スイッチ（Step 4-2で修繕・リサイクル導線・3D暗転と同時にON）
    TOOL_DURABILITY_ENABLED: true,         // 道具・移動装備の耐久消耗スイッチ（Step 4-2で修繕導線と同時にON）
    SPRING_RECOVERY: 50,
    PLAY_FULFILLMENT_RECOVERY: 1,
    REST_RECOVERY: 1,
    SLEEP_TURN_RECOVERY: 10, // #6 5ターン×10=+50 / 10ターン×10=+100
    // Step 5 確定：1ターン基本消費は Tier 1（合計 -1）を正式仕様とし、BASE_DRAIN_TIER_TABLE（1〜5）から単一参照
    BASE_DRAIN_TIER: DEFAULT_BASE_DRAIN_TIER,
    BASE_TURN_DRAIN: BASE_DRAIN_TIER_TABLE[DEFAULT_BASE_DRAIN_TIER].turnDrain,
    BASE_ACTION_DRAIN: BASE_DRAIN_TIER_TABLE[DEFAULT_BASE_DRAIN_TIER].actionDrain,
    // アイテム消滅ルール（裏側定義・温存）：おにぎり＝1日、魚＝1日、水ボトル＝1年（60日）
    ITEM_EXPIRY_DAYS: {
      onigiri: 1,
      fish: 1,
      water_bottle: 60
    },
    DAMAGE_ENABLED: true,
    EXP_AND_SCORE_ENABLED: false,
    FUMBLE_ENABLED: false,
    GEM_POINTS_BY_LAYER: { 1: 10, 2: 30, 3: 50, 4: 80, 5: 100 },

    // 各ゲージが30%未満(29以下)になった時の追加消費テーブル（6×6マトリクス）
    LOW_GAUGE_THRESHOLD: 30,
    LOW_GAUGE_DRAIN_TABLE: {
      health:      { health: 0, thirst: -1, hunger: -1, energy: -1, fulfillment: -1, exp: 0 },
      thirst:      { health: 0, thirst:  0, hunger:  0, energy:  0, fulfillment:  0, exp: 0 },
      hunger:      { health: 0, thirst:  0, hunger:  0, energy:  0, fulfillment:  0, exp: 0 },
      energy:      { health: 0, thirst:  0, hunger:  0, energy:  0, fulfillment:  0, exp: 0 },
      fulfillment: { health: 0, thirst:  0, hunger:  0, energy:  0, fulfillment:  0, exp: 0 },
      exp:         { health: 0, thirst:  0, hunger:  0, energy:  0, fulfillment:  0, exp: 0 }
    }
  };

  // 睡眠グレード共通表（Tier 1〜5）。環境・アイテムの判定は resolveSleepTier 1本に統一する（個別ifを増やさない）
  // gainPerTurn＝1ターンごとの体力/元気/充実の回復量。turns＝標準ターン数、shortTurns＝短縮版（あれば）
  // Tier1＝屋外でそのまま（5T×+5=+25） / Tier2〜4＝将来のアイテム用の予約枠 / Tier5＝自分の家（施設ON時のみ・短縮5T=+50 / 10T=+100）
  const SLEEP_TIER_TABLE = Object.freeze({
    1: Object.freeze({ tier: 1, key: 'outdoor', turns: 5, gainPerTurn: 5 }),
    2: Object.freeze({ tier: 2, key: 'reserved2', turns: 5, gainPerTurn: 8 }),
    3: Object.freeze({ tier: 3, key: 'reserved3', turns: 6, gainPerTurn: 10 }),
    4: Object.freeze({ tier: 4, key: 'reserved4', turns: 8, gainPerTurn: 10 }),
    5: Object.freeze({ tier: 5, key: 'home', turns: CONST.SLEEP_LONG_TURNS, shortTurns: CONST.SLEEP_FIXED_TURNS, gainPerTurn: CONST.SLEEP_TURN_RECOVERY })
  });

  // 道具の性質タグ一覧（現行稼働：reach/fish、将来予約枠：cut/smash/dig/scoop）
  const TOOL_TAGS = Object.freeze({
    REACH: 'reach', // 高い所に届く・つつける（現行：枝・釣り竿）
    FISH:  'fish',  // 魚を釣れる（現行：釣り竿）
    CUT:   'cut',   // 将来予約：切る・伐採する
    SMASH: 'smash', // 将来予約：砕く・割る
    DIG:   'dig',   // 将来予約：掘る
    SCOOP: 'scoop'  // 将来予約：すくう・汲む
  });

  // 道具タグ×対象物の採取・効果ルール共通表（SLEEP_TIER_TABLEと同じデータ駆動の受け皿）
  // ・requiredTags: いずれか1つ所持で実行可（空配列＝素手OK）
  // ・bonusRules: 将来用ボーナス枠（複数道具を所持しても合算せず各効果の最大値のみ採用）
  // ・sea_fishingの確率・上限はCONST.FISHING_*を単一情報源として参照する
  const GATHER_RULE_TABLE = Object.freeze({
    palm_tree: Object.freeze({
      key: 'palm_tree',
      requiredTags: Object.freeze([TOOL_TAGS.REACH]),
      baseQty: 1,
      bonusRules: Object.freeze([])
    }),
    apple_tree: Object.freeze({
      key: 'apple_tree',
      requiredTags: Object.freeze([]),
      baseQty: 1,
      bonusRules: Object.freeze([])
    }),
    sea_fishing: Object.freeze({
      key: 'sea_fishing',
      requiredTags: Object.freeze([TOOL_TAGS.FISH]),
      baseQty: 1,
      baseChance: CONST.FISHING_SUCCESS_CHANCE,
      dailyLimit: CONST.FISHING_DAILY_CATCH_LIMIT,
      dailyAttemptLimit: CONST.FISHING_DAILY_ATTEMPT_LIMIT,
      bonusRules: Object.freeze([])
    }),
    sakura_search: Object.freeze({
      key: 'sakura_search',
      requiredTags: Object.freeze([]),
      baseQty: 1,
      baseChance: 0.5,
      dailyLimit: 1,
      bonusRules: Object.freeze([])
    }),
    cedar_observe: Object.freeze({
      key: 'cedar_observe',
      requiredTags: Object.freeze([]),
      baseQty: 1,
      dailyLimit: 1,
      bonusRules: Object.freeze([])
    }),
    rock_search: Object.freeze({
      key: 'rock_search',
      requiredTags: Object.freeze([]),
      baseQty: 1,
      baseChance: 0.5,
      dailyLimit: 1,
      bonusRules: Object.freeze([])
    }),
    dig_soil: Object.freeze({
      key: 'dig_soil',
      requiredTags: Object.freeze([]),
      baseQty: 1,
      bonusRules: Object.freeze([])
    }),
    tree_search: Object.freeze({
      key: 'tree_search',
      requiredTags: Object.freeze([]),
      baseQty: 1,
      baseChance: 0.5,
      dailyLimit: 1,
      bonusRules: Object.freeze([])
    }),
    tree_cut: Object.freeze({
      key: 'tree_cut',
      requiredTags: Object.freeze([TOOL_TAGS.CUT]),
      baseQty: 1,
      dailyLimit: 1,
      bonusRules: Object.freeze([])
    }),
    grass_gather: Object.freeze({
      key: 'grass_gather',
      requiredTags: Object.freeze([]),
      baseQty: 1,
      baseChance: 1.0,
      dailyLimit: 3,
      bonusRules: Object.freeze([])
    }),
    clay_dig: Object.freeze({
      key: 'clay_dig',
      requiredTags: Object.freeze([]),
      baseQty: 1,
      baseChance: 0.5,
      dailyLimit: 2,
      bonusRules: Object.freeze([])
    }),
    beach_search: Object.freeze({
      key: 'beach_search',
      requiredTags: Object.freeze([]),
      baseQty: 1,
      baseChance: 0.5,
      dailyLimit: 1,
      bonusRules: Object.freeze([])
    }),
    wildflower_patch_search: Object.freeze({
      key: 'wildflower_patch_search',
      requiredTags: Object.freeze([]),
      baseQty: 1,
      baseChance: 0.5,
      dailyLimit: 1,
      bonusRules: Object.freeze([])
    }),
    tide_pool_search: Object.freeze({
      key: 'tide_pool_search',
      requiredTags: Object.freeze([]),
      baseQty: 1,
      baseChance: 0.5,
      dailyLimit: 1,
      bonusRules: Object.freeze([])
    }),
    hilltop_stump_search: Object.freeze({
      key: 'hilltop_stump_search',
      requiredTags: Object.freeze([]),
      baseQty: 1,
      baseChance: 0.5,
      dailyLimit: 1,
      bonusRules: Object.freeze([])
    })
  });

  // 2-B 自由クラフト用：既存素材の物理性質テーブル（道具・建築用の非食料13種）
  const CRAFT_MATERIAL_PROPS = Object.freeze({
    branch:     Object.freeze(['long']),
    wood:       Object.freeze(['long']),
    driftwood:  Object.freeze(['long', 'float']),
    fiber:      Object.freeze(['cord']),
    grass:      Object.freeze(['cord']),
    large_leaf: Object.freeze(['cover']),
    stone:      Object.freeze(['hard']),
    gem:        Object.freeze(['hard']),
    soil:       Object.freeze(['soft']),
    clay:       Object.freeze(['mold']),
    flower:     Object.freeze(['decor']),
    oil:        Object.freeze(['slick']),
    seed:       Object.freeze(['small'])
  });

  // Step B：回復アイテムクラフト用の基本食料3種（クラフト済みアイテム・おにぎり・水ボトルは除外）
  const CRAFT_FOOD_MATERIAL_PROPS = Object.freeze({
    apple:   Object.freeze(['food', 'fruit', 'sweet']),
    coconut: Object.freeze(['food', 'fruit', 'rich']),
    fish:    Object.freeze(['food', 'protein', 'rich'])
  });

  const CRAFT_MATERIAL_DEFAULT_COLORS = Object.freeze({
    branch:     '#8b5a2b',
    wood:       '#a16207',
    driftwood:  '#b45309',
    fiber:      '#d6d3d1',
    grass:      '#4ade80',
    large_leaf: '#16a34a',
    stone:      '#94a3b8',
    gem:        '#e879f9',
    soil:       '#92400e',
    clay:       '#a8a29e',
    flower:     '#f472b6',
    oil:        '#f59e0b',
    seed:       '#854d0e',
    apple:      '#ef4444',
    coconut:    '#92400e',
    fish:       '#38bdf8'
  });

  const CRAFT_ALLOWED_SHAPES = Object.freeze(['pole', 'rod', 'hammer', 'shovel', 'blade', 'scoop', 'tool', 'food']);

  const CRAFT_COLOR_NAME_MAP = Object.freeze({
    brown: '#8b5a2b', '茶': '#8b5a2b', '茶色': '#8b5a2b', '木': '#a16207',
    red: '#ef4444',   '赤': '#ef4444', '赤色': '#ef4444',
    blue: '#3b82f6',  '青': '#3b82f6', '青色': '#3b82f6', '水色': '#38bdf8',
    green: '#22c55e', '緑': '#22c55e', '緑色': '#22c55e', '草': '#4ade80',
    gray: '#94a3b8',  grey: '#94a3b8', '灰': '#94a3b8', '灰色': '#94a3b8', '石': '#94a3b8', '銀': '#cbd5e1',
    yellow: '#eab308','黄': '#eab308', '黄色': '#eab308', '金': '#f59e0b',
    orange: '#f97316','橙': '#f97316', 'オレンジ': '#f97316',
    purple: '#a855f7','紫': '#a855f7', '紫色': '#a855f7',
    pink: '#f472b6',  '桃': '#f472b6', 'ピンク': '#f472b6',
    white: '#f8fafc', '白': '#f8fafc', '白色': '#f8fafc',
    black: '#334155', '黒': '#334155', '黒色': '#334155'
  });

  // 素材性質＋ねらい（用途）・形状から toolTags を決定するアプリ側ルール表
  const CRAFT_TOOL_TAG_RULES = Object.freeze([
    Object.freeze({
      tag: TOOL_TAGS.REACH,
      requireAllProps: Object.freeze(['long']),
      requireAnyProps: Object.freeze([]),
      shapes: Object.freeze([]),
      intentRegex: null
    }),
    Object.freeze({
      tag: TOOL_TAGS.FISH,
      requireAllProps: Object.freeze(['long', 'cord']),
      requireAnyProps: Object.freeze([]),
      shapes: Object.freeze(['rod']),
      intentRegex: /釣|つり|魚|さかな|海|うみ|fish|rod/i
    }),
    Object.freeze({
      tag: TOOL_TAGS.SMASH,
      requireAllProps: Object.freeze(['hard']),
      requireAnyProps: Object.freeze([]),
      shapes: Object.freeze(['hammer']),
      intentRegex: /砕|くだ|割|わ|叩|たた|壊|こわ|つぶ|打|う|smash|crush|hammer/i
    }),
    Object.freeze({
      tag: TOOL_TAGS.DIG,
      requireAllProps: Object.freeze([]),
      requireAnyProps: Object.freeze(['hard', 'long', 'mold']),
      shapes: Object.freeze(['shovel']),
      intentRegex: /掘|ほ|穴|あな|土|つち|dig|shovel/i
    }),
    Object.freeze({
      tag: TOOL_TAGS.CUT,
      requireAllProps: Object.freeze(['hard']),
      requireAnyProps: Object.freeze([]),
      shapes: Object.freeze(['blade']),
      intentRegex: /切|き|削|けず|刈|か|伐|ばつ|cut|blade|slice/i
    }),
    Object.freeze({
      tag: TOOL_TAGS.SCOOP,
      requireAllProps: Object.freeze(['long', 'cord']),
      requireAnyProps: Object.freeze([]),
      shapes: Object.freeze(['scoop']),
      intentRegex: /すく|汲|く|あみ|網|scoop|net/i
    }),
    Object.freeze({
      tag: TOOL_TAGS.SCOOP,
      requireAllProps: Object.freeze(['cover']),
      requireAnyProps: Object.freeze([]),
      shapes: Object.freeze(['scoop']),
      intentRegex: /すく|汲|く|受|うけ|あみ|網|scoop|net/i
    })
  ]);

  // Step 3-2：移動装備クラフト判定用定数（非食料2〜3個・cord必須・既存道具非衝突）
  const CRAFT_MOBILITY_EXCLUDE_SHAPES = Object.freeze(['rod', 'hammer', 'shovel', 'blade', 'scoop']);
  const CRAFT_MOBILITY_EXCLUDE_TOOL_INTENT_REGEX = /釣|つり|魚|さかな|砕|くだく|くだい|割る|たた|叩|壊|こわす|つぶす|掘|ほる|穴|あな|切|削|けず|刈|かる|伐|すくう|すくい|汲|くむ|あみ|網|fish|rod|smash|crush|hammer|dig|shovel|cut|blade|slice|scoop|net/i;
  const CRAFT_MOBILITY_INTENT_REGEX = /靴|くつ|わらじ|草鞋|サンダル|ブーツ|履|はき|足|あし|歩|ある|走|はし|速|はや|移動|いどう|駆|か|そり|ソリ|shoe|boot|sandal|walk|run|dash|move|speed|mobility/i;
  const CRAFT_MOBILITY_REINFORCE_PROPS = Object.freeze(['cover', 'long', 'hard', 'mold']);

  // Step 8-1：防具・衣服（wear）装備クラフト判定用定数（非食料2〜3個・cover/cord必須・既存道具非衝突）
  const WEAR_PROTECTION_KEYS = Object.freeze(['rain', 'cold', 'heat', 'wind']);
  const WEAR_USES_PER_DURABILITY = 5;
  const CRAFT_WEAR_INTENT_REGEX = /服|ふく|マント|ケープ|コート|外套|上着|羽織|まとい|衣|ころも|みの|蓑|合羽|かっぱ|カッパ|傘|かさ|帽|ぼうし|頭巾|ずきん|防寒|暖|あったか|雨よけ|雨具|あまぐ|日よけ|日除け|日差し|風よけ|防風|防具|wear|coat|cloak|cape|hat|hood|umbrella|raincoat|poncho|jacket|scarf|muffler/i;
  const CRAFT_WEAR_RAIN_REGEX = /雨|あめ|傘|かさ|合羽|かっぱ|カッパ|みの|蓑|濡|ぬれ|rain|umbrella|poncho|waterproof/i;
  const CRAFT_WEAR_COLD_REGEX = /寒|さむ|冷|ひえ|防寒|暖|あたた|あったか|冬|ふゆ|コート|マント|外套|マフラー|cold|warm|winter|coat|cloak|scarf/i;
  const CRAFT_WEAR_HEAT_REGEX = /暑|あつ|日よけ|日除け|日差し|夏|なつ|涼|すず|帽|ぼうし|傘|かさ|heat|sun|shade|hat|summer/i;
  const CRAFT_WEAR_WIND_REGEX = /風|かぜ|防風|マント|ケープ|コート|外套|wind|cloak|cape|coat/i;

  const CRAFTED_TOOL_BASE_TAGS = Object.freeze(['持てる', '置ける', '保管できる', '道具']);
  const CRAFTED_FOOD_BASE_TAGS = Object.freeze(['持てる', '置ける', '保管できる', '食べられる']);

  // 2-C / Step C-1 AI建築＆段階建築用定数（非食料13種の CRAFT_MATERIAL_PROPS のみ使用）
  const BUILD_MAX_STRUCTURES = 20;
  const BUILD_MAX_IN_PROGRESS = 2;
  const BUILD_COMPLETE_MIN_MATERIALS = 3;
  const BUILD_MAX_INVESTED_MATERIALS = 12;
  const BUILD_ALLOWED_STYLES = Object.freeze(['bed', 'shelter', 'hut', 'step', 'marker']);
  const BUILD_STYLE_DEFAULT_NAMES = Object.freeze({
    bed: 'ねどこ',
    shelter: 'かこい',
    hut: 'こや',
    step: 'あしば',
    marker: 'めじるし'
  });

  // Step B：建築耐久5段階共通表（Lv1〜Lv5。Step Cの段階建築・強化へ接続する受け皿）
  const STRUCTURE_DURABILITY_TABLE = Object.freeze({
    1: Object.freeze({ tier: 1, key: 'lv1', maxDurability: 20 }),
    2: Object.freeze({ tier: 2, key: 'lv2', maxDurability: 40 }),
    3: Object.freeze({ tier: 3, key: 'lv3', maxDurability: 60 }),
    4: Object.freeze({ tier: 4, key: 'lv4', maxDurability: 80 }),
    5: Object.freeze({ tier: 5, key: 'lv5', maxDurability: 100 })
  });

  // Step 4-1：道具・移動装備の耐久5段階テーブル（5=新品 → 1=壊れかけ、0=破損）
  const ITEM_DURABILITY_MAX = 5;
  const ITEM_DURABILITY_TABLE = Object.freeze({
    5: Object.freeze({ tier: 5, key: 'pristine', label: '新品' }),
    4: Object.freeze({ tier: 4, key: 'good',     label: '良好' }),
    3: Object.freeze({ tier: 3, key: 'worn',     label: 'やや傷み' }),
    2: Object.freeze({ tier: 2, key: 'damaged',  label: '傷み目立つ' }),
    1: Object.freeze({ tier: 1, key: 'critical', label: '壊れかけ' }),
    0: Object.freeze({ tier: 0, key: 'broken',   label: '破損' })
  });

  // Step 4-1：建築の状態5段階テーブル（5=頑丈 → 1=崩れかけ、0=機能停止・要修繕）
  const STRUCTURE_CONDITION_TABLE = Object.freeze({
    5: Object.freeze({ tier: 5, key: 'sturdy',   label: '頑丈' }),
    4: Object.freeze({ tier: 4, key: 'good',     label: '良好' }),
    3: Object.freeze({ tier: 3, key: 'worn',     label: 'やや傷み' }),
    2: Object.freeze({ tier: 2, key: 'damaged',  label: '傷み目立つ' }),
    1: Object.freeze({ tier: 1, key: 'critical', label: '崩れかけ' }),
    0: Object.freeze({ tier: 0, key: 'disabled', label: '機能停止' })
  });

  const RECYCLE_LEGACY_STRUCTURE_FALLBACK_MATS = Object.freeze(['branch', 'stone', 'fiber', 'large_leaf', 'wood']);

  function getItemDurabilityState(itemOrSlot) {
    const maxDurability = ITEM_DURABILITY_MAX;
    if (!itemOrSlot || typeof itemOrSlot !== 'object') {
      const entry = ITEM_DURABILITY_TABLE[maxDurability];
      return {
        durability: maxDurability,
        maxDurability,
        conditionTier: entry.tier,
        key: entry.key,
        label: entry.label,
        isBroken: false
      };
    }
    const rawDur = itemOrSlot.durability;
    const durability = (rawDur !== undefined && rawDur !== null && rawDur !== '' && Number.isFinite(Number(rawDur)))
      ? Math.max(0, Math.min(maxDurability, Math.floor(Number(rawDur))))
      : maxDurability;
    const entry = ITEM_DURABILITY_TABLE[durability] || ITEM_DURABILITY_TABLE[maxDurability];
    return {
      durability,
      maxDurability,
      conditionTier: entry.tier,
      key: entry.key,
      label: entry.label,
      isBroken: durability <= 0
    };
  }

  function getStructureConditionState(st) {
    if (!st || typeof st !== 'object') {
      const zero = STRUCTURE_CONDITION_TABLE[0];
      return {
        durability: 0,
        maxDurability: 20,
        conditionTier: 0,
        key: zero.key,
        label: zero.label,
        isFunctional: false,
        isDarkened: true
      };
    }
    const isBuilding = (st.buildState === 'building');
    const rawTier = Number(st.durabilityTier);
    const durTier = (Number.isFinite(rawTier) && rawTier >= 1 && rawTier <= 5) ? Math.floor(rawTier) : 1;
    const rawMax = Number(st.maxDurability);
    const maxDurability = (Number.isFinite(rawMax) && rawMax > 0)
      ? Math.floor(rawMax)
      : ((STRUCTURE_DURABILITY_TABLE[durTier] && STRUCTURE_DURABILITY_TABLE[durTier].maxDurability) || 20);
    const rawDur = st.durability;
    const durability = isBuilding
      ? maxDurability
      : ((rawDur !== undefined && rawDur !== null && rawDur !== '' && Number.isFinite(Number(rawDur)))
        ? Math.max(0, Math.min(maxDurability, Math.floor(Number(rawDur))))
        : maxDurability);
    let conditionTier = 0;
    if (durability > 0) {
      const ratio = durability / maxDurability;
      if (ratio > 0.8) conditionTier = 5;
      else if (ratio > 0.6) conditionTier = 4;
      else if (ratio > 0.4) conditionTier = 3;
      else if (ratio > 0.2) conditionTier = 2;
      else conditionTier = 1;
    }
    const entry = STRUCTURE_CONDITION_TABLE[conditionTier] || STRUCTURE_CONDITION_TABLE[0];
    return {
      durability,
      maxDurability,
      conditionTier,
      key: entry.key,
      label: entry.label,
      isFunctional: !isBuilding && durability > 0,
      isDarkened: !isBuilding && durability <= 0
    };
  }

  function isStructureFunctional(st) {
    if (!st || typeof st !== 'object') return false;
    if (st.buildState !== 'built') return false;
    return getStructureConditionState(st).isFunctional;
  }

  // Step 4-1：建築・クラフト道具／移動装備の半分リサイクル算出単一窓口（決定的・偏り抑制・旧セーブ互換）
  function getRecycleYield(target, ratio = 0.5) {
    const safeRatio = (ratio !== undefined && ratio !== null && ratio !== '' && Number.isFinite(Number(ratio)))
      ? Math.max(0, Math.min(1, Number(ratio)))
      : 0.5;
    if (!target || typeof target !== 'object') {
      return { totalInvested: 0, yieldCount: 0, ratio: safeRatio, materials: [], counts: {}, usedFallback: false };
    }
    const isStructure = Boolean(
      target.structureType
      || target.plannedType
      || target.buildState
      || Array.isArray(target.investedMaterials)
    );
    let sourceMats = [];
    if (isStructure) {
      const raw = (Array.isArray(target.investedMaterials) && target.investedMaterials.length > 0)
        ? target.investedMaterials
        : (Array.isArray(target.materials) ? target.materials : []);
      sourceMats = raw.map(m => String(m || '').trim()).filter(m => Boolean(m && CRAFT_MATERIAL_PROPS[m]));
    } else {
      const raw = Array.isArray(target.materials) ? target.materials : [];
      sourceMats = raw.map(m => String(m || '').trim()).filter(m => Boolean(m && (CRAFT_MATERIAL_PROPS[m] || CRAFT_FOOD_MATERIAL_PROPS[m])));
    }

    let usedFallback = false;
    if (isStructure && sourceMats.length === 0 && target.buildState !== 'building') {
      const rawTier = Number(target.durabilityTier);
      const durTier = (Number.isFinite(rawTier) && rawTier >= 1 && rawTier <= 5) ? Math.floor(rawTier) : 1;
      const fallbackTotal = Math.max(2, durTier * 2);
      for (let i = 0; i < fallbackTotal; i++) {
        sourceMats.push(RECYCLE_LEGACY_STRUCTURE_FALLBACK_MATS[i % RECYCLE_LEGACY_STRUCTURE_FALLBACK_MATS.length]);
      }
      usedFallback = true;
    }

    const totalInvested = sourceMats.length;
    const yieldCount = Math.floor(totalInvested * safeRatio);
    if (yieldCount <= 0) {
      return { totalInvested, yieldCount: 0, ratio: safeRatio, materials: [], counts: {}, usedFallback };
    }

    const order = [];
    const remMap = {};
    for (let i = 0; i < sourceMats.length; i++) {
      const mid = sourceMats[i];
      if (!Object.prototype.hasOwnProperty.call(remMap, mid)) {
        order.push(mid);
        remMap[mid] = 0;
      }
      remMap[mid] += 1;
    }

    const picked = [];
    const counts = {};
    while (picked.length < yieldCount) {
      let progressed = false;
      for (let i = 0; i < order.length && picked.length < yieldCount; i++) {
        const mid = order[i];
        if (remMap[mid] > 0) {
          remMap[mid] -= 1;
          picked.push(mid);
          counts[mid] = (counts[mid] || 0) + 1;
          progressed = true;
        }
      }
      if (!progressed) break;
    }

    return {
      totalInvested,
      yieldCount: picked.length,
      ratio: safeRatio,
      materials: picked,
      counts,
      usedFallback
    };
  }

  // 視界距離の共通テーブル（カテゴリ別・XZ歩数基準）。
  // getRelativeSurroundings / findUnrecognizedVisibleTargets / describeVisibleDistantHint の3箇所で共通参照する
  const VISION_RANGE = Object.freeze({
    building:  25,
    nature:    25,
    structure: 25,
    chest:     25,
    spring:    25,
    sign:      25,
    item:      18,
    entity:    18,
    sea:       14,
    distantLimit: 12
  });

  // 夜・深夜の視界距離（暗さ連動：朝昼夕は VISION_RANGE、夜・深夜は暗がりで見通しが落ちる）
  const NIGHT_VISION_RANGE = Object.freeze({
    building:  14,
    nature:    14,
    structure: 14,
    chest:     14,
    spring:    14,
    sign:      14,
    item:      10,
    entity:    10,
    sea:       10
  });
  const LATE_NIGHT_VISION_RANGE = Object.freeze({
    building:  9,
    nature:    9,
    structure: 9,
    chest:     9,
    spring:    9,
    sign:      9,
    item:      6,
    entity:    6,
    sea:       7
  });

  // 時間帯を加味した視界距離の単一取得関数（isTargetInVision・海/岸ループで共通参照）
  function getEffectiveVisionRange(kind, stepOverride = null) {
    const step = Number.isFinite(stepOverride)
      ? Math.max(0, Math.floor(stepOverride))
      : ((typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? Math.max(0, Math.floor(TIME_STEP)) : 0);
    const phaseIdx = (typeof getTimePeriodInfo === 'function')
      ? Number(getTimePeriodInfo(step).phaseIdx)
      : (step < 5 ? 0 : (step < 10 ? 1 : (step < 13 ? 2 : (step < 18 ? 3 : 4))));
    const table = phaseIdx >= 4 ? LATE_NIGHT_VISION_RANGE : (phaseIdx === 3 ? NIGHT_VISION_RANGE : VISION_RANGE);
    let baseRange = VISION_RANGE.nature;
    if (Number.isFinite(table[kind])) baseRange = table[kind];
    else if (Number.isFinite(table.nature)) baseRange = table.nature;
    else if (Number.isFinite(VISION_RANGE[kind])) baseRange = VISION_RANGE[kind];

    // Step 9-2：噴火（eruption）発生中のみ視界を軽く狭める（最低視界は必ず保証し3色監査を維持）
    const hz = (typeof window !== 'undefined' && typeof window.getHazardState === 'function')
      ? window.getHazardState()
      : null;
    if (hz && hz.kind === 'eruption' && hz.phase === 'active') {
      const ashPenalty = hz.scale >= 4 ? 4 : (hz.scale >= 3 ? 3 : 2);
      const minSafe = (kind === 'item' || kind === 'entity' || kind === 'sea') ? 4 : 5;
      return Math.max(minSafe, baseRange - ashPenalty);
    }
    return baseRange;
  }

  function isLegacyFacilitiesEnabled() {
    const VW = window.VoxelWorld;
    if (VW && typeof VW.isLegacyFacilitiesEnabled === 'function') {
      return VW.isLegacyFacilitiesEnabled();
    }
    return !(VW && VW.CONST && VW.CONST.LEGACY_FACILITIES_ENABLED === false);
  }

  // Step 6：経験値・宝石スコアの単一窓口（Phase 1 は false で温存確定）
  function isExpAndScoreEnabled() {
    return Boolean(CONST.EXP_AND_SCORE_ENABLED);
  }

  function getActiveBuildingsList() {
    if (!isLegacyFacilitiesEnabled()) return [];
    const VW = window.VoxelWorld;
    if (VW && typeof VW.getActiveBuildings === 'function') return VW.getActiveBuildings();
    return (VW && Array.isArray(VW.BUILDINGS)) ? VW.BUILDINGS.filter(b => b && !b.fallenOut) : [];
  }

  // 移動5段階テーブル（Step 3-1 土台：1=5歩 / 2=10歩 / 3=15歩 / 4=20歩 / 5=25歩）
  const MOVE_TIER_TABLE = Object.freeze({
    1: Object.freeze({ tier: 1, maxStep: 5,  key: 'walk',  label: '素の徒歩' }),
    2: Object.freeze({ tier: 2, maxStep: 10, key: 'tier2', label: '移動装備2' }),
    3: Object.freeze({ tier: 3, maxStep: 15, key: 'tier3', label: '移動装備3' }),
    4: Object.freeze({ tier: 4, maxStep: 20, key: 'tier4', label: '移動装備4' }),
    5: Object.freeze({ tier: 5, maxStep: 25, key: 'tier5', label: '移動装備5' })
  });
  // 装備スロット定義（mobility=Step 3-1稼働、wear=Step 8-1稼働、tool=将来予約枠）
  const EQUIPMENT_SLOTS = Object.freeze({
    mobility: Object.freeze({ key: 'mobility', label: '移動',       icon: '👟', active: true }),
    wear:     Object.freeze({ key: 'wear',     label: '防具・衣服', icon: '🧥', active: true }),
    tool:     Object.freeze({ key: 'tool',     label: '道具',       icon: '🛠️', active: false })
  });
  const EQUIPMENT_SLOT_KEYS = Object.freeze(['mobility', 'wear', 'tool']);

  function getEquipSlotIcon(slotKey) {
    const k = (typeof slotKey === 'string') ? slotKey.trim().toLowerCase() : '';
    return (EQUIPMENT_SLOTS[k] && EQUIPMENT_SLOTS[k].icon) ? EQUIPMENT_SLOTS[k].icon : '🛠️';
  }

  function normalizeWearProtections(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    raw.forEach(p => {
      const k = (typeof p === 'string') ? p.trim().toLowerCase() : '';
      if (WEAR_PROTECTION_KEYS.includes(k) && !seen.has(k)) {
        seen.add(k);
        out.push(k);
      }
    });
    return WEAR_PROTECTION_KEYS.filter(k => out.includes(k));
  }

  function ensureWearUseCountsMap() {
    if (!AE.state || typeof AE.state !== 'object') return {};
    if (!AE.state.wearUseCounts || typeof AE.state.wearUseCounts !== 'object' || Array.isArray(AE.state.wearUseCounts)) {
      AE.state.wearUseCounts = {};
    }
    return AE.state.wearUseCounts;
  }

  function getRecordedWearUseCount(itemId, rawCount = undefined) {
    if (rawCount !== undefined && rawCount !== null && rawCount !== '' && Number.isFinite(Number(rawCount))) {
      return Math.max(0, Math.min(WEAR_USES_PER_DURABILITY - 1, Math.floor(Number(rawCount))));
    }
    const id = String(itemId || '').trim();
    if (!id) return 0;
    const map = ensureWearUseCountsMap();
    const saved = map[id];
    if (saved !== undefined && saved !== null && Number.isFinite(Number(saved))) {
      return Math.max(0, Math.min(WEAR_USES_PER_DURABILITY - 1, Math.floor(Number(saved))));
    }
    return 0;
  }

  function setRecordedWearUseCount(itemId, count) {
    const id = String(itemId || '').trim();
    if (!id) return 0;
    const map = ensureWearUseCountsMap();
    const safe = Math.max(0, Math.min(WEAR_USES_PER_DURABILITY - 1, Math.floor(Number(count) || 0)));
    if (safe <= 0) {
      delete map[id];
    } else {
      map[id] = safe;
    }
    return safe;
  }

  function getItemDurabilityPolicy(itemOrId) {
    if (itemOrId && typeof itemOrId === 'object') {
      const hasEqSlot = isEquipmentBagEntry(itemOrId);
      const isCraftedTool = Boolean(itemOrId.isCrafted && itemOrId.craftKind !== 'food');
      if (isCraftedTool || hasEqSlot) {
        return {
          hasDurability: true,
          maxDurability: ITEM_DURABILITY_MAX,
          infinite: false,
          source: 'crafted_or_equip'
        };
      }
      if (String(itemOrId.id || '').trim() === 'fishing_rod') {
        const rodDur = Number.isFinite(Number(CONST.FISHING_ROD_DURABILITY)) ? Math.max(0, Math.floor(Number(CONST.FISHING_ROD_DURABILITY))) : 0;
        return {
          hasDurability: rodDur > 0,
          maxDurability: rodDur,
          infinite: rodDur <= 0,
          source: 'fixed_item_const'
        };
      }
      return { hasDurability: false, maxDurability: 0, infinite: true, source: 'fixed_item' };
    }
    const id = String(itemOrId || '').trim();
    if (id === 'fishing_rod') {
      const rodDur = Number.isFinite(Number(CONST.FISHING_ROD_DURABILITY)) ? Math.max(0, Math.floor(Number(CONST.FISHING_ROD_DURABILITY))) : 0;
      return {
        hasDurability: rodDur > 0,
        maxDurability: rodDur,
        infinite: rodDur <= 0,
        source: 'fixed_item_const'
      };
    }
    if (id && /^craft_\d+$/i.test(id)) {
      const rec = findCraftedItemRecord(id);
      if (rec && rec.craftKind === 'food') {
        return { hasDurability: false, maxDurability: 0, infinite: true, source: 'crafted_food' };
      }
      return {
        hasDurability: true,
        maxDurability: ITEM_DURABILITY_MAX,
        infinite: false,
        source: 'crafted_or_equip'
      };
    }
    return { hasDurability: false, maxDurability: 0, infinite: true, source: 'fixed_item' };
  }

  function isEquipmentBagEntry(entry) {
    if (!entry || typeof entry !== 'object') return false;
    const slotKey = (typeof entry.equipSlot === 'string') ? entry.equipSlot.trim().toLowerCase() : '';
    return EQUIPMENT_SLOT_KEYS.includes(slotKey);
  }

  function sanitizeEquipmentItem(raw, expectedSlot = null) {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || '').trim();
    if (!id) return null;
    const rawSlot = (typeof raw.equipSlot === 'string') ? raw.equipSlot.trim().toLowerCase() : '';
    const fallbackSlot = (typeof expectedSlot === 'string') ? expectedSlot.trim().toLowerCase() : '';
    const equipSlot = EQUIPMENT_SLOT_KEYS.includes(rawSlot)
      ? rawSlot
      : (EQUIPMENT_SLOT_KEYS.includes(fallbackSlot) ? fallbackSlot : '');
    if (!equipSlot) return null;
    const name = String(raw.name || id).trim().slice(0, 24) || id;
    const out = {
      id,
      name,
      equipSlot,
      count: 1
    };
    if (raw.moveTier !== undefined && raw.moveTier !== null && raw.moveTier !== '') {
      const mt = Number(raw.moveTier);
      if (Number.isInteger(mt) && mt >= 1 && mt <= 5) {
        out.moveTier = mt;
      }
    }
    if (raw.isCrafted) {
      out.isCrafted = true;
      out.craftKind = (raw.craftKind === 'food') ? 'food' : 'tool';
      if (typeof raw.intent === 'string') out.intent = raw.intent;
      if (Array.isArray(raw.materials)) out.materials = raw.materials.slice(0, 4);
      if (Array.isArray(raw.toolTags)) out.toolTags = raw.toolTags.slice();
      if (raw.design && typeof raw.design === 'object') out.design = Object.assign({}, raw.design);
      if (Number.isFinite(Number(raw.craftedDay))) out.craftedDay = Math.max(1, Math.floor(Number(raw.craftedDay)));
    }
    if (equipSlot === 'wear') {
      let wt = (raw.wearTier !== undefined && raw.wearTier !== null && raw.wearTier !== '' && Number.isInteger(Number(raw.wearTier)))
        ? Math.max(1, Math.min(5, Math.floor(Number(raw.wearTier))))
        : 0;
      let wp = normalizeWearProtections(raw.wearProtections);
      if ((!wt || !wp.length) && out.isCrafted && Array.isArray(out.materials) && out.materials.length >= 2) {
        const inferred = resolveCraftWearSpec(out.materials, out.intent || '', out.name || '', (out.design && out.design.shape) || 'tool');
        if (inferred) {
          if (!wt) wt = inferred.wearTier;
          if (!wp.length) wp = inferred.wearProtections.slice();
        }
      }
      out.wearTier = wt || 2;
      out.wearProtections = wp.length ? wp : ['cold', 'rain'];
      out.wearUseCount = getRecordedWearUseCount(id, raw.wearUseCount);
    }
    const rawDur = raw.durability;
    out.durability = (rawDur !== undefined && rawDur !== null && rawDur !== '' && Number.isFinite(Number(rawDur)))
      ? Math.max(1, Math.min(ITEM_DURABILITY_MAX, Math.floor(Number(rawDur))))
      : ITEM_DURABILITY_MAX;
    if (Number.isFinite(Number(raw.obtainedDay))) {
      out.obtainedDay = Math.max(1, Math.floor(Number(raw.obtainedDay)));
    }
    return out;
  }

  function createEmptyEquipmentState() {
    return { mobility: null, wear: null, tool: null };
  }

  function normalizeEquipmentState(raw) {
    const out = createEmptyEquipmentState();
    if (!raw || typeof raw !== 'object') return out;
    EQUIPMENT_SLOT_KEYS.forEach(slotKey => {
      if (raw[slotKey] && typeof raw[slotKey] === 'object') {
        out[slotKey] = sanitizeEquipmentItem(raw[slotKey], slotKey);
      }
    });
    return out;
  }

  function getEquippedWearProtection(kind = null) {
    const eq = (AE.state && AE.state.equipment && typeof AE.state.equipment === 'object')
      ? AE.state.equipment
      : null;
    const wear = eq && eq.wear;
    if (!wear || typeof wear !== 'object') {
      return { protected: false, item: null, name: '', wearTier: 0, protections: [] };
    }
    const protections = normalizeWearProtections(wear.wearProtections);
    const wearTier = (Number.isInteger(Number(wear.wearTier)) && Number(wear.wearTier) >= 1 && Number(wear.wearTier) <= 5)
      ? Number(wear.wearTier)
      : 2;
    const req = (typeof kind === 'string' && kind.trim()) ? kind.trim().toLowerCase() : '';
    const isProtected = req ? protections.includes(req) : protections.length > 0;
    return {
      protected: isProtected,
      item: wear,
      name: String(wear.name || wear.id || '衣服').trim(),
      wearTier,
      protections
    };
  }

  function resolveCurrentMoveTier() {
    const mob = (AE.state && AE.state.equipment && typeof AE.state.equipment === 'object')
      ? AE.state.equipment.mobility
      : null;
    if (!mob || typeof mob !== 'object') return 1;
    const mt = Number(mob.moveTier);
    return (Number.isInteger(mt) && mt >= 1 && mt <= 5 && MOVE_TIER_TABLE[mt]) ? mt : 1;
  }

  function getMoveLimits() {
    const moveTier = resolveCurrentMoveTier();
    const baseWalk = Math.max(1, Math.floor(Number(CONST.WALK_MAX_STEP) || 5));
    const tierSpec = MOVE_TIER_TABLE[moveTier] || MOVE_TIER_TABLE[1];
    const walkMaxStep = (moveTier === 1) ? baseWalk : tierSpec.maxStep;
    const balloonMaxStep = Math.max(1, Math.floor(Number(CONST.BALLOON_MAX_STEP) || 15));
    return { walkMaxStep, balloonMaxStep, moveTier };
  }

  // #5 [F1]交換所・[F2]保管庫（室内で飲食・遊び・休憩不可の施設）判定
  function isUtilityFacilityId(bldOrId) {
    const id = (typeof bldOrId === 'string') ? bldOrId : (bldOrId && bldOrId.id ? bldOrId.id : '');
    return id === 'exchange' || id === 'storage';
  }

  const BAG_RULES = AE.BAG_RULES = {
    defaultBagSlots: 10,
    defaultMaxStack: 125,
    itemMaxStackOverrides: {},
    bodySlotOverrides: {}
  };

  const EXCHANGE_TRADES = AE.EXCHANGE_TRADES = [
    { id: 'water',   giveId: 'soil', giveIcon: '🟫', giveName: '土',   giveQty: 5, getId: 'water_bottle', getIcon: '💧', getName: '水',       getQty: 1, desc: '水分 +50 回復' },
    { id: 'onigiri', giveId: 'soil', giveIcon: '🟫', giveName: '土',   giveQty: 5, getId: 'onigiri',      getIcon: '🍙', getName: 'おにぎり', getQty: 1, desc: '空腹 +50 回復' },
    { id: 'spring',  giveId: 'gem',  giveIcon: '💎', giveName: '宝石', giveQty: 1, getId: 'spring_item',  getIcon: '⛲', getName: '湧き水',   getQty: 1, desc: '1×1×1設置・水分+50(何度でも可)' }
  ];

  const ITEM_TAGS = AE.ITEM_TAGS = {
    onigiri:            { id: 'onigiri',            code: 'I1',  name: 'おにぎり',     tags: ['持てる', '置ける', '投げられる', '食べられる', '保管できる'] },
    water_bottle:       { id: 'water_bottle',       code: 'I2',  name: '水ボトル',     tags: ['持てる', '置ける', '投げられる', '飲める', '保管できる'] },
    soil:               { id: 'soil',               code: 'I3',  name: '土',           tags: ['持てる', '置ける', '積める', '投げられる', '交換できる', '保管できる', '自然'] },
    gem:                { id: 'gem',                code: 'I4',  name: '宝石',         tags: ['持てる', '置ける', '投げられる', '交換できる', '保管できる', '貴重'] },
    spring_item:        { id: 'spring_item',        code: 'I5',  name: '湧き水のもと', tags: ['持てる', '置ける', '設置できる', '保管できる'] },
    seed:               { id: 'seed',               code: 'I6',  name: '種',           tags: ['持てる', '置ける', '投げられる', '保管できる', '自然'] },
    apple:              { id: 'apple',              code: 'I7',  name: 'リンゴ',       tags: ['持てる', '置ける', '投げられる', '食べられる', '果実', '保管できる', '自然'] },
    flower:             { id: 'flower',             code: 'I8',  name: '花',           tags: ['持てる', '置ける', '投げられる', '保管できる', 'きれい'] },
    stone:              { id: 'stone',              code: 'I9',  name: '石',           tags: ['持てる', '置ける', '投げられる', '保管できる', '硬い', '自然'] },
    wood:               { id: 'wood',               code: 'I10', name: '木',           tags: ['持てる', '置ける', '投げられる', '保管できる', '浮かぶ'] },
    oil:                { id: 'oil',                code: 'I11', name: 'オイル',       tags: ['持てる', '置ける', '投げられる', '保管できる', 'すべる'] },
    grass:              { id: 'grass',              code: 'I12', name: '草',           tags: ['持てる', '置ける', '投げられる', '保管できる', '自然'] },
    empty_water_bottle: { id: 'empty_water_bottle', code: 'I13', name: '空の水ボトル', tags: ['持てる', '置ける', '投げられる', '保管できる'] },
    coconut:            { id: 'coconut',            code: 'I14', name: 'ヤシの実',     tags: ['持てる', '置ける', '投げられる', '食べられる', '果実', '保管できる', '自然'] },
    branch:             { id: 'branch',             code: 'I15', name: '枝',           tags: ['持てる', '置ける', '投げられる', '保管できる', '自然'], toolTags: [TOOL_TAGS.REACH] },
    fiber:              { id: 'fiber',              code: 'I16', name: '繊維',         tags: ['持てる', '置ける', '投げられる', '保管できる', '自然'] },
    fishing_rod:        { id: 'fishing_rod',        code: 'I17', name: '釣り竿',       tags: ['持てる', '置ける', '保管できる', '道具'], toolTags: [TOOL_TAGS.REACH, TOOL_TAGS.FISH] },
    fish:               { id: 'fish',               code: 'I18', name: '魚',           tags: ['持てる', '置ける', '投げられる', '食べられる', '保管できる', '自然'] },
    large_leaf:         { id: 'large_leaf',         code: 'I19', name: '大きな葉',     tags: ['持てる', '置ける', '投げられる', '保管できる', '自然'] },
    clay:               { id: 'clay',               code: 'I20', name: '粘土',         tags: ['持てる', '置ける', '投げられる', '保管できる', '自然'] },
    driftwood:          { id: 'driftwood',          code: 'I21', name: '流木',         tags: ['持てる', '置ける', '投げられる', '保管できる', '自然', '浮かぶ'], toolTags: [TOOL_TAGS.REACH] }
  };

  // --- 日記帳「今の状態」タブ向け：AIが実際に習得しているルール一覧（記憶削除に完全連動） ---
  const LEARNED_RULE_CATALOG = [
    { id: 'home',     label: '[H1]自分の家', summary: '5ターン眠って各+50回復、または10ターン眠って各+100回復（体力・元気・充実）' },
    { id: 'exchange', label: '[F1]交換所',   summary: '土×5で水・おにぎり、宝石×1で湧き水と交換' },
    { id: 'storage',  label: '[F2]保管庫',   summary: '持ち物や空の宝箱をまとめて預け入れ・取り出し' },
    { id: 'balloon',  label: '[V1]気球',     summary: '目的地上空へ飛行・降下着陸・足場のある側面から降車' }
  ];

  function getLearnedRulesList() {
    if (!isLegacyFacilitiesEnabled()) {
      return { items: [], total: 0 };
    }
    const learned = (AE.state && AE.state.learnedFacilities && typeof AE.state.learnedFacilities === 'object')
      ? AE.state.learnedFacilities
      : {};
    const VW = window.VoxelWorld;
    const items = [];
    LEARNED_RULE_CATALOG.forEach(entry => {
      if (!learned[entry.id]) return;
      let summary = entry.summary;
      if (entry.id === 'exchange' && VW && Array.isArray(VW.BUILDINGS)) {
        const ex = VW.BUILDINGS.find(b => b && b.id === 'exchange');
        const need = (ex && ex.needSoil) ? ex.needSoil : 5;
        summary = `土×${need}で水・おにぎり、宝石×1で湧き水と交換`;
      }
      items.push({ id: entry.id, label: entry.label, summary });
    });
    return { items, total: LEARNED_RULE_CATALOG.length };
  }

  // --- 未訪問建物の大分類化・訪問後昇格＆ルール習得判定ヘルパー ---
  function isBuildingVisited(b) {
    if (!b) return false;
    if (b.isVehicle || b.id === 'balloon') return true;
    const vis = (AE.state && AE.state.visitedBuildings) ? AE.state.visitedBuildings : {};
    return Boolean(vis[b.id]);
  }

  function isFacilityRuleLearned(bldOrId) {
    const id = (typeof bldOrId === 'string') ? bldOrId : (bldOrId && bldOrId.id ? bldOrId.id : '');
    if (!id) return true;
    const map = (AE.state && AE.state.learnedFacilities) ? AE.state.learnedFacilities : {};
    return Boolean(map[id]);
  }

  function getBuildingDisplayInfo(b) {
    if (!b) return { code: 'B1', category: '建物', name: '建物', visited: false, isVehicle: false };
    const VW = window.VoxelWorld;
    const visited = isBuildingVisited(b);
    if (!b.isVehicle && !visited) {
      const uCode = (b.unvisitedCode)
        || (VW && typeof VW.getBuildingUnvisitedCode === 'function' ? VW.getBuildingUnvisitedCode(b) : 'B1');
      return { code: uCode || 'B1', category: '建物', name: '建物', visited: false, isVehicle: false };
    }
    return {
      code: b.code || '',
      category: b.category || '建物',
      name: b.name || '建物',
      visited: true,
      isVehicle: Boolean(b.isVehicle)
    };
  }

  function formatBldLabel(b, withCode = true, withCategory = false) {
    if (!b) return '建物';
    const info = getBuildingDisplayInfo(b);
    const base = (withCode && info.code) ? `[${info.code}]${info.name}` : info.name;
    if (!withCategory) return base;
    if (!info.visited && !info.isVehicle) return base;
    return info.category ? `${info.category}${base}` : base;
  }

  function isCraftedSlot(slot) {
    return Boolean(slot && typeof slot === 'object' && slot.isCrafted && slot.id);
  }

  function resolveCraftedKind(rawSlot) {
    return (rawSlot && typeof rawSlot === 'object' && rawSlot.craftKind === 'food') ? 'food' : 'tool';
  }

  function isBuildMaterialItem(itemOrSlot) {
    if (!itemOrSlot) return false;
    if (typeof itemOrSlot === 'object') {
      if (itemOrSlot.isCrafted) return false;
      const id = itemOrSlot.id ? String(itemOrSlot.id) : '';
      return Boolean(id && CRAFT_MATERIAL_PROPS[id]);
    }
    const id = String(itemOrSlot || '').trim();
    return Boolean(id && CRAFT_MATERIAL_PROPS[id]);
  }

  function isCraftFoodMaterialItem(itemOrSlot) {
    if (!itemOrSlot) return false;
    if (typeof itemOrSlot === 'object') {
      if (itemOrSlot.isCrafted) return false;
      const id = itemOrSlot.id ? String(itemOrSlot.id) : '';
      return Boolean(id && CRAFT_FOOD_MATERIAL_PROPS[id]);
    }
    const id = String(itemOrSlot || '').trim();
    return Boolean(id && CRAFT_FOOD_MATERIAL_PROPS[id]);
  }

  function isCraftMaterialItem(itemOrSlot) {
    return isBuildMaterialItem(itemOrSlot) || isCraftFoodMaterialItem(itemOrSlot);
  }

  function isValidCraftMaterialCombination(materialIds) {
    if (!Array.isArray(materialIds) || materialIds.length < 2 || materialIds.length > 3) return false;
    for (let i = 0; i < materialIds.length; i++) {
      if (!isCraftMaterialItem(materialIds[i])) return false;
    }
    const hasFood = materialIds.some(m => isCraftFoodMaterialItem(m));
    if (hasFood) {
      const distinct = new Set(materialIds);
      if (distinct.size < 2) return false;
    }
    return true;
  }

  function resolveCraftRecoveryTier(materialIds) {
    const mats = Array.isArray(materialIds) ? materialIds.filter(m => isCraftMaterialItem(m)) : [];
    const foodMats = mats.filter(m => isCraftFoodMaterialItem(m));
    if (!foodMats.length) return 2;
    const nonFoodMats = mats.filter(m => isBuildMaterialItem(m));
    const distinctFoods = new Set(foodMats);
    const distinctAll = new Set(mats);
    const hasPoorMat = nonFoodMats.some(m => m === 'soil' || m === 'oil');
    if (hasPoorMat) return 1;
    const hasPrepMat = nonFoodMats.some(m =>
      ['large_leaf', 'clay', 'stone', 'branch', 'wood', 'driftwood', 'grass', 'flower', 'seed'].includes(m)
    );
    const hasWrapOrVessel = nonFoodMats.some(m => m === 'large_leaf' || m === 'clay');
    const hasRichFood = foodMats.some(m => m === 'fish' || m === 'coconut');
    if (mats.length >= 3 && distinctAll.size >= 3 && distinctFoods.size >= 2 && hasRichFood && hasPrepMat) {
      return 5;
    }
    if (mats.length >= 3 && (
      (distinctFoods.size >= 2 && nonFoodMats.length >= 1)
      || (hasRichFood && hasWrapOrVessel && nonFoodMats.length >= 2)
      || distinctFoods.size >= 3
    )) {
      return 4;
    }
    if (distinctFoods.size >= 2 || hasPrepMat) {
      return 3;
    }
    return 2;
  }

  function sanitizeCraftText(raw, maxLen = 16, fallback = '') {
    const cleaned = String(raw ?? '')
      .replace(/[\x00-\x1f\x7f<>&"']/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen);
    return cleaned || fallback;
  }

  function sanitizeCraftShape(rawShape, fallbackShape = 'tool') {
    const s = String(rawShape || '').trim().toLowerCase();
    if (CRAFT_ALLOWED_SHAPES.includes(s)) return s;
    if (/食|料理|包|椀|皿|串|弁当|meal|food|dish/.test(s)) return 'food';
    if (/竿|さお|つり|釣/.test(s)) return 'rod';
    if (/棒|ぼう|柄|長/.test(s)) return 'pole';
    if (/槌|つち|ハンマー|石/.test(s)) return 'hammer';
    if (/シャベル|スコップ|へら|掘/.test(s)) return 'shovel';
    if (/刃|ナイフ|おの|斧|切/.test(s)) return 'blade';
    if (/あみ|網|すくい|すく/.test(s)) return 'scoop';
    return CRAFT_ALLOWED_SHAPES.includes(fallbackShape) ? fallbackShape : 'tool';
  }

  function sanitizeCraftColor(rawColor, materialIds = []) {
    const s = String(rawColor || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    const low = s.toLowerCase();
    if (CRAFT_COLOR_NAME_MAP[low]) return CRAFT_COLOR_NAME_MAP[low];
    if (CRAFT_COLOR_NAME_MAP[s]) return CRAFT_COLOR_NAME_MAP[s];
    if (Array.isArray(materialIds)) {
      for (let i = 0; i < materialIds.length; i++) {
        const defCol = CRAFT_MATERIAL_DEFAULT_COLORS[materialIds[i]];
        if (defCol) return defCol;
      }
    }
    return '#8b5a2b';
  }

  function resolveCraftToolTags(materialIds, intent = '', shape = 'tool') {
    const mats = Array.isArray(materialIds) ? materialIds.filter(m => Boolean(CRAFT_MATERIAL_PROPS[m])) : [];
    const propSet = new Set();
    mats.forEach(m => {
      (CRAFT_MATERIAL_PROPS[m] || []).forEach(p => propSet.add(p));
    });
    const safeShape = sanitizeCraftShape(shape);
    const safeIntent = String(intent || '');
    const tags = [];
    CRAFT_TOOL_TAG_RULES.forEach(rule => {
      if (!rule || !rule.tag) return;
      const allOk = !rule.requireAllProps.length || rule.requireAllProps.every(p => propSet.has(p));
      const anyOk = !rule.requireAnyProps.length || rule.requireAnyProps.some(p => propSet.has(p));
      if (!allOk || !anyOk) return;
      const hasIntentConstraint = Boolean((rule.shapes && rule.shapes.length) || rule.intentRegex);
      if (hasIntentConstraint) {
        const shapeOk = Boolean(rule.shapes && rule.shapes.includes(safeShape));
        const intentOk = Boolean(rule.intentRegex && rule.intentRegex.test(safeIntent));
        if (!shapeOk && !intentOk) return;
      }
      if (!tags.includes(rule.tag)) tags.push(rule.tag);
    });
    return tags;
  }

  function resolveCraftMobilitySpec(materialIds, intent = '', name = '', shape = 'tool') {
    const rawMats = Array.isArray(materialIds) ? materialIds : [];
    if (rawMats.length < 2 || rawMats.length > 3) return null;
    if (rawMats.some(m => isCraftFoodMaterialItem(m))) return null;
    const mats = rawMats.filter(m => Boolean(CRAFT_MATERIAL_PROPS[m]));
    if (mats.length !== rawMats.length) return null;

    const safeShape = sanitizeCraftShape(shape, 'tool');
    if (CRAFT_MOBILITY_EXCLUDE_SHAPES.includes(safeShape)) return null;

    const safeIntent = String(intent || '').trim();
    const safeName = String(name || '').trim();
    if (safeIntent && CRAFT_MOBILITY_EXCLUDE_TOOL_INTENT_REGEX.test(safeIntent)) return null;
    if (safeName && CRAFT_MOBILITY_EXCLUDE_TOOL_INTENT_REGEX.test(safeName)) return null;

    const combinedText = `${safeIntent} ${safeName}`.trim();
    if (!combinedText || !CRAFT_MOBILITY_INTENT_REGEX.test(combinedText)) return null;

    const propSet = new Set();
    mats.forEach(m => {
      (CRAFT_MATERIAL_PROPS[m] || []).forEach(p => propSet.add(p));
    });
    if (!propSet.has('cord')) return null;

    const distinctCount = new Set(mats).size;
    const hasReinforce = CRAFT_MOBILITY_REINFORCE_PROPS.some(p => propSet.has(p));
    const moveTier = (mats.length >= 3 && distinctCount >= 2 && hasReinforce) ? 3 : 2;
    return { equipSlot: 'mobility', moveTier };
  }

  function resolveCraftWearSpec(materialIds, intent = '', name = '', shape = 'tool') {
    const rawMats = Array.isArray(materialIds) ? materialIds : [];
    if (rawMats.length < 2 || rawMats.length > 3) return null;
    if (rawMats.some(m => isCraftFoodMaterialItem(m))) return null;
    const mats = rawMats.filter(m => Boolean(CRAFT_MATERIAL_PROPS[m]));
    if (mats.length !== rawMats.length) return null;

    const safeShape = sanitizeCraftShape(shape, 'tool');
    if (CRAFT_MOBILITY_EXCLUDE_SHAPES.includes(safeShape)) return null;

    const safeIntent = String(intent || '').trim();
    const safeName = String(name || '').trim();
    if (safeIntent && CRAFT_MOBILITY_EXCLUDE_TOOL_INTENT_REGEX.test(safeIntent)) return null;
    if (safeName && CRAFT_MOBILITY_EXCLUDE_TOOL_INTENT_REGEX.test(safeName)) return null;

    const combinedText = `${safeIntent} ${safeName}`.trim();
    if (!combinedText || !CRAFT_WEAR_INTENT_REGEX.test(combinedText)) return null;

    const propSet = new Set();
    mats.forEach(m => {
      (CRAFT_MATERIAL_PROPS[m] || []).forEach(p => propSet.add(p));
    });
    const hasCover = propSet.has('cover');
    const hasCord = propSet.has('cord');
    if (!hasCover && !hasCord) return null;

    const protSet = new Set();
    if (hasCover) {
      protSet.add('rain');
      protSet.add('heat');
    }
    if (hasCord) {
      protSet.add('cold');
      protSet.add('wind');
    }
    if (CRAFT_WEAR_RAIN_REGEX.test(combinedText)) protSet.add('rain');
    if (CRAFT_WEAR_COLD_REGEX.test(combinedText)) protSet.add('cold');
    if (CRAFT_WEAR_HEAT_REGEX.test(combinedText)) protSet.add('heat');
    if (CRAFT_WEAR_WIND_REGEX.test(combinedText)) protSet.add('wind');

    const wearProtections = WEAR_PROTECTION_KEYS.filter(k => protSet.has(k));
    const distinctCount = new Set(mats).size;
    const wearTier = (mats.length >= 3 && distinctCount >= 2 && hasCover && hasCord) ? 3 : 2;
    return {
      equipSlot: 'wear',
      wearTier,
      wearProtections: wearProtections.length ? wearProtections : ['cold', 'rain']
    };
  }

  function sanitizeCraftedItemSlot(rawSlot) {
    if (!rawSlot || typeof rawSlot !== 'object' || !rawSlot.isCrafted) return null;
    const id = sanitizeCraftText(rawSlot.id, 32, '');
    if (!id) return null;
    const craftKind = resolveCraftedKind(rawSlot);
    const materials = Array.isArray(rawSlot.materials)
      ? rawSlot.materials.map(m => String(m || '').trim()).filter(m => isCraftMaterialItem(m)).slice(0, 3)
      : [];
    const defaultName = craftKind === 'food' ? '手作り料理' : '手作り道具';
    const name = sanitizeCraftText(rawSlot.name, 16, defaultName);
    const intent = sanitizeCraftText(rawSlot.intent, 24, '');
    const rawDesign = (rawSlot.design && typeof rawSlot.design === 'object') ? rawSlot.design : {};
    const shape = craftKind === 'food' ? 'food' : sanitizeCraftShape(rawDesign.shape, 'tool');
    const color = sanitizeCraftColor(rawDesign.color, materials);
    const craftedDay = Number.isFinite(Number(rawSlot.craftedDay))
      ? Math.max(1, Math.floor(Number(rawSlot.craftedDay)))
      : getCurrentGameDaySafe();
    if (craftKind === 'food') {
      const rawTier = Number(rawSlot.recoveryTier);
      const recoveryTier = (Number.isFinite(rawTier) && rawTier >= 1 && rawTier <= 5)
        ? Math.floor(rawTier)
        : resolveCraftRecoveryTier(materials);
      const obtainedDay = Number.isFinite(Number(rawSlot.obtainedDay))
        ? Math.max(1, Math.floor(Number(rawSlot.obtainedDay)))
        : craftedDay;
      return {
        id,
        count: 1,
        isCrafted: true,
        craftKind: 'food',
        recoveryTier,
        obtainedDay,
        name,
        intent,
        materials,
        toolTags: [],
        design: { shape, color },
        craftedDay
      };
    }
    const validTagSet = new Set(Object.values(TOOL_TAGS));
    const toolTags = Array.isArray(rawSlot.toolTags)
      ? Array.from(new Set(rawSlot.toolTags.map(t => String(t || '').trim()).filter(t => validTagSet.has(t))))
      : resolveCraftToolTags(materials, intent, shape);
    const rawDur = rawSlot.durability;
    const durability = (rawDur !== undefined && rawDur !== null && rawDur !== '' && Number.isFinite(Number(rawDur)))
      ? Math.max(1, Math.min(ITEM_DURABILITY_MAX, Math.floor(Number(rawDur))))
      : ITEM_DURABILITY_MAX;
    const out = {
      id,
      count: 1,
      isCrafted: true,
      craftKind: 'tool',
      name,
      intent,
      materials,
      toolTags,
      design: { shape, color },
      durability,
      craftedDay
    };
    const rawEqSlot = (typeof rawSlot.equipSlot === 'string') ? rawSlot.equipSlot.trim().toLowerCase() : '';
    if (EQUIPMENT_SLOT_KEYS.includes(rawEqSlot)) {
      out.equipSlot = rawEqSlot;
      if (rawSlot.moveTier !== undefined && rawSlot.moveTier !== null && rawSlot.moveTier !== '') {
        const mt = Number(rawSlot.moveTier);
        if (Number.isInteger(mt) && mt >= 1 && mt <= 5) {
          out.moveTier = mt;
        }
      }
      if (rawEqSlot === 'wear') {
        let wt = (rawSlot.wearTier !== undefined && rawSlot.wearTier !== null && rawSlot.wearTier !== '' && Number.isInteger(Number(rawSlot.wearTier)))
          ? Math.max(1, Math.min(5, Math.floor(Number(rawSlot.wearTier))))
          : 0;
        let wp = normalizeWearProtections(rawSlot.wearProtections);
        if ((!wt || !wp.length) && materials.length >= 2) {
          const inferred = resolveCraftWearSpec(materials, intent, name, shape);
          if (inferred) {
            if (!wt) wt = inferred.wearTier;
            if (!wp.length) wp = inferred.wearProtections.slice();
          }
        }
        out.wearTier = wt || 2;
        out.wearProtections = wp.length ? wp : ['cold', 'rain'];
        out.wearUseCount = getRecordedWearUseCount(id, rawSlot.wearUseCount);
      }
    }
    return out;
  }

  function findCraftedItemRecord(itemId) {
    const id = String(itemId || '').trim();
    if (!id) return null;
    if (AE.state && Array.isArray(AE.state.bag)) {
      for (let i = 0; i < AE.state.bag.length; i++) {
        const s = AE.state.bag[i];
        if (s && s.isCrafted && s.id === id) return s;
      }
    }
    const VW = window.VoxelWorld;
    if (VW && Array.isArray(VW.items)) {
      for (let i = 0; i < VW.items.length; i++) {
        const it = VW.items[i];
        if (it && it.isCrafted && it.id === id) return it;
      }
    }
    return null;
  }

  function resolveCraftedRecord(itemIdOrSlot) {
    if (!itemIdOrSlot) return null;
    if (typeof itemIdOrSlot === 'object') {
      return itemIdOrSlot.isCrafted ? itemIdOrSlot : null;
    }
    return findCraftedItemRecord(itemIdOrSlot);
  }

  function findCraftedItemIdByText(rawText) {
    const str = String(rawText || '').trim();
    const low = str.toLowerCase();
    if (!low) return '';
    const candidates = [];
    if (AE.state && Array.isArray(AE.state.bag)) {
      AE.state.bag.forEach(s => { if (s && s.isCrafted && s.id) candidates.push(s); });
    }
    const VW = window.VoxelWorld;
    if (VW && Array.isArray(VW.items)) {
      VW.items.forEach(it => { if (it && it.isCrafted && it.id) candidates.push(it); });
    }
    if (!candidates.length) return '';
    for (let i = 0; i < candidates.length; i++) {
      if (String(candidates[i].id).toLowerCase() === low) return candidates[i].id;
    }
    for (let i = 0; i < candidates.length; i++) {
      const nm = String(candidates[i].name || '').trim().toLowerCase();
      if (nm && nm === low) return candidates[i].id;
    }
    let bestId = '';
    let bestLen = 0;
    for (let i = 0; i < candidates.length; i++) {
      const nm = String(candidates[i].name || '').trim().toLowerCase();
      if (nm && low.includes(nm) && nm.length > bestLen) {
        bestLen = nm.length;
        bestId = candidates[i].id;
      }
    }
    return bestId;
  }

  function formatItemName(itemIdOrSlot, withCode = false) {
    if (itemIdOrSlot && typeof itemIdOrSlot === 'object') {
      if (itemIdOrSlot.isCrafted && itemIdOrSlot.name) return String(itemIdOrSlot.name);
      return formatItemName(itemIdOrSlot.id || '', withCode);
    }
    const itemId = String(itemIdOrSlot || '');
    const meta = ITEM_TAGS[itemId];
    if (meta) return (withCode && meta.code) ? `[${meta.code}]${meta.name}` : meta.name;
    const crafted = findCraftedItemRecord(itemId);
    if (crafted && crafted.name) return String(crafted.name);
    return itemId;
  }

  function formatChestCodeTag(ch, withCode = true) {
    if (!ch) return '宝箱';
    const VW = window.VoxelWorld;
    if (VW && typeof VW.formatChestLabel === 'function') {
      return VW.formatChestLabel(ch, withCode);
    }
    return (withCode && ch.code) ? `[${ch.code}]宝箱` : '宝箱';
  }

  // --- 将来の敵・お化け等の緊急脅威検知土台（平時は空配列＝トークン消費ゼロ） ---
  function getNearbyThreats(posOverride = null, rotYOverride = null) {
    const VW = window.VoxelWorld;
    const rawList = [];
    if (VW && typeof VW.getThreats === 'function') {
      const vwThreats = VW.getThreats();
      if (Array.isArray(vwThreats)) rawList.push(...vwThreats);
    } else if (VW && Array.isArray(VW.THREATS)) {
      rawList.push(...VW.THREATS);
    }
    if (AE.state && Array.isArray(AE.state.activeThreats)) {
      rawList.push(...AE.state.activeThreats);
    }
    if (!rawList.length) return [];

    const pos = posOverride || getRobotPos();
    const rotY = Number.isFinite(rotYOverride)
      ? snapRotTo8Dir(rotYOverride)
      : snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const stats = getBodyStats();
    const selfRect = VW ? VW.getFootprintRect(pos.x, pos.z, stats.wRank) : { centerWX: 0, centerWZ: 0 };

    const out = [];
    rawList.forEach(th => {
      if (!th || th.active === false) return;
      const tx = Number.isFinite(th.x) ? Math.round(th.x) : pos.x;
      const ty = Number.isFinite(th.y) ? Math.round(th.y) : pos.y;
      const tz = Number.isFinite(th.z) ? Math.round(th.z) : pos.z;
      const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, tx, tz, 1);
      const maxRange = Number.isFinite(th.alertRange) ? th.alertRange : 12;
      if (dist > maxRange || Math.abs(ty - pos.y) > 4) return;
      const tRect = VW ? VW.getFootprintRect(tx, tz, 1) : { centerWX: 0, centerWZ: 0 };
      const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      out.push({
        id: String(th.id || 'threat'),
        name: String(th.name || '危険な存在'),
        x: tx, y: ty, z: tz,
        dist,
        distLabel: formatStepDistance(dist),
        rel
      });
    });
    out.sort((a, b) => a.dist - b.dist);
    return out;
  }

  // --- 相対方向 ⇄ 世界方向 変換（水平8＋上下＋斜め上下16＝26方向） ---
  const REL_ANGLE_OFFSETS = {
    '前':   0,
    '右前': Math.PI / 4,
    '右':   Math.PI / 2,
    '右後': Math.PI * 0.75,
    '後':   Math.PI,
    '左後': -Math.PI * 0.75,
    '左':   -Math.PI / 2,
    '左前': -Math.PI / 4
  };

  const HORIZ_REL_DIRS_8 = ['前', '右前', '右', '右後', '後', '左後', '左', '左前'];
  const CARDINAL_REL_DIRS_4 = ['前', '右', '後', '左'];
  const HORIZ_WORLD_DIRS_8 = [
    { key: 'N',  dx:  0, dz: -1 },
    { key: 'NE', dx:  1, dz: -1 },
    { key: 'E',  dx:  1, dz:  0 },
    { key: 'SE', dx:  1, dz:  1 },
    { key: 'S',  dx:  0, dz:  1 },
    { key: 'SW', dx: -1, dz:  1 },
    { key: 'W',  dx: -1, dz:  0 },
    { key: 'NW', dx: -1, dz: -1 }
  ];

  const BALLOON_WORLD_DIRS_26 = [
    ...HORIZ_WORLD_DIRS_8.map(d => ({ key: d.key, dx: d.dx, dy: 0, dz: d.dz })),
    ...HORIZ_WORLD_DIRS_8.map(d => ({ key: `${d.key}_UP`, dx: d.dx, dy: 1, dz: d.dz })),
    ...HORIZ_WORLD_DIRS_8.map(d => ({ key: `${d.key}_DN`, dx: d.dx, dy: -1, dz: d.dz })),
    { key: 'UP',   dx: 0, dy:  1, dz: 0 },
    { key: 'DOWN', dx: 0, dy: -1, dz: 0 }
  ];

  const ENTRANCE_FACE_OFFSETS = {
    N: { dx: 0, dz: -1 },
    S: { dx: 0, dz: 1 },
    E: { dx: 1, dz: 0 },
    W: { dx: -1, dz: 0 }
  };

  // ==========================================================================
  // 【目標維持システム（一時目標居座り防止・観察目標自動クリア対応）】
  // ==========================================================================
  let pendingGoalDecision = null;

  function setPendingGoalDecision(info) {
    if (!info || typeof info !== 'object') {
      pendingGoalDecision = null;
      return;
    }
    pendingGoalDecision = {
      goal: String(info.goal || '').trim().slice(0, 32),
      goalTarget: String(info.goalTarget || 'なし').trim() || 'なし',
      thought: String(info.thought || '').trim(),
      action: String(info.action || '').trim().toLowerCase(),
      dir: String(info.dir || '').trim(),
      target: String(info.target || 'なし').trim() || 'なし',
      ts: Date.now()
    };
  }

  function consumePendingGoalDecision() {
    const cur = pendingGoalDecision;
    pendingGoalDecision = null;
    if (!cur || (Date.now() - cur.ts) > 15000) return null;
    return cur;
  }

  function hasExplicitNatureName(rawText) {
    const s = String(rawText || '').trim();
    if (!s) return false;
    return /りんご|リンゴ|ヤシ|桜|さくら|杉|すぎ|岩|温泉|源泉|おんせん|げんせん|浮か|floating|hot_spring|野花|のばな|しげみ|wildflower_patch|潮だまり|しおだまり|tide_pool|切り株|きりかぶ|hilltop_stump/i.test(s);
  }

  function sanitizeGoalTargetText(rawTarget) {
    let s = String(rawTarget || '').trim();
    if (!s || s === 'なし' || s.toLowerCase() === 'none') return '';
    if ((s.includes('湧き水') || s.toLowerCase().includes('spring')) && !hasExplicitNatureName(s)) {
      s = s.replace(/\[?[A-Za-z]\d+\]?\s*/g, '').trim();
      if (!s || s.toLowerCase() === 'spring') return '湧き水';
    }
    return s;
  }

  function normalizeGoalKey(rawTarget) {
    const s = sanitizeGoalTargetText(rawTarget);
    if (!s) return '';
    const VW = window.VoxelWorld;
    const low = s.toLowerCase();

    if ((s.includes('湧き水') || low.includes('spring')) && !hasExplicitNatureName(s)) return 'spring';

    if (VW && typeof VW.findBuildingByTarget === 'function') {
      const b = VW.findBuildingByTarget(s);
      if (b && b.id) return `bld:${b.id}`;
    }
    if (VW && typeof VW.getChestByCode === 'function') {
      const ch = VW.getChestByCode(s);
      if (ch && ch.id) return `chest:${ch.id}`;
    }
    if (VW && typeof VW.findNatureObjectByTarget === 'function') {
      const nat = VW.findNatureObjectByTarget(s);
      if (nat && nat.id) return `nature:${nat.id}`;
    }
    if (VW && typeof VW.findStructureByTarget === 'function') {
      const st = VW.findStructureByTarget(s);
      if (st && st.id) return `structure:${st.id}`;
    }
    if (s.includes('気球') || /\[?v1\]?/i.test(s)) return 'bld:balloon';
    if (s.includes('交換所') || /\[?(f1|b1)\]?/i.test(s)) return 'bld:exchange';
    if (s.includes('保管庫') || /\[?(f2|b2)\]?/i.test(s)) return 'bld:storage';
    if (s.includes('自分の家') || s.includes('家') || /\[?(h1|b3)\]?/i.test(s)) return 'bld:home';
    if (s.includes('宝箱') || /\[?c\d+\]?/i.test(s)) {
      const cm = s.toUpperCase().match(/C\d+/);
      return cm ? `chest:${cm[0]}` : 'chest:any';
    }
    if ((s.includes('湧き水') || low.includes('spring')) && !hasExplicitNatureName(s)) return 'spring';
    if (s.includes('水') || s.includes('飲') || low.includes('water') || low.includes('drink')) return 'drink';
    if (s.includes('おにぎり') || s.includes('食') || low.includes('food') || low.includes('eat')) return 'eat';
    if (s.includes('眠') || s.includes('睡眠') || low.includes('sleep')) return 'sleep';
    if (s.includes('休') || s.includes('回復') || low.includes('rest')) return 'rest';
    if (s.includes('掘') || s.includes('土') || low.includes('dig') || low.includes('soil')) return 'dig';
    if (s.includes('観察') || s.includes('見渡') || s.includes('見わた') || s.includes('周囲') || low.includes('look') || low.includes('observe')) return 'observe';
    if (s.includes('探索') || low.includes('explore')) return 'explore';
    return `raw:${low.replace(/[\[\]\s　]/g, '')}`;
  }

  function clearCurrentGoal() {
    if (!AE.state) return;
    AE.state.currentGoal = '';
    AE.state.currentGoalTarget = '';
    AE.state.goalFailStreak = 0;
  }

  function setCurrentGoal(goalText, goalTarget) {
    if (!AE.state) return;
    const prevKey = normalizeGoalKey(AE.state.currentGoalTarget);
    const gTgt = sanitizeGoalTargetText(goalTarget);
    const gTxt = String(goalText || '').trim().slice(0, 32);
    if (!gTgt) {
      clearCurrentGoal();
      return;
    }
    const nextKey = normalizeGoalKey(gTgt);
    const isStaleExitText = gTxt && (gTxt.includes('外へ出') || gTxt.includes('外に出'));
    const nextTxt = (!gTxt || isStaleExitText) ? `${gTgt}へ向かう` : gTxt;
    AE.state.currentGoalTarget = gTgt;
    AE.state.currentGoal = nextTxt.slice(0, 32);
    if (prevKey !== nextKey) AE.state.goalFailStreak = 0;
  }

  function isConcreteGoalKey(goalKey) {
    return Boolean(goalKey && goalKey !== 'observe' && goalKey !== 'explore');
  }

  function isSpecificObjectGoalKey(goalKey) {
    if (!goalKey) return false;
    return goalKey.startsWith('nature:')
      || goalKey.startsWith('bld:')
      || goalKey.startsWith('chest:')
      || goalKey === 'spring';
  }

  function formatGoalTargetBrief(rawTarget) {
    const s = sanitizeGoalTargetText(rawTarget);
    if (!s) return '';
    const VW = window.VoxelWorld;
    if (VW) {
      if (typeof VW.findNatureObjectByTarget === 'function') {
        const nat = VW.findNatureObjectByTarget(s);
        if (nat) return VW.formatNatureLabel(nat, true);
      }
      if (typeof VW.findBuildingByTarget === 'function') {
        const b = VW.findBuildingByTarget(s);
        if (b) return formatBldLabel(b, true, false);
      }
      if (typeof VW.getChestByCode === 'function') {
        const ch = VW.getChestByCode(s);
        if (ch) return VW.formatChestLabel(ch, true);
      }
    }
    return s;
  }

  function resolveAlignedGoalTextForTarget(rawGoalText, targetKey, fallbackLabel) {
    const gTxt = String(rawGoalText || '').trim();
    const fallback = `${fallbackLabel}を調べる`;
    if (!gTxt) return fallback;
    if (gTxt.includes('外へ出') || gTxt.includes('外に出')) return fallback;
    if (targetKey) {
      const textKey = normalizeGoalKey(gTxt);
      if (isSpecificObjectGoalKey(textKey) && textKey !== targetKey) {
        return fallback;
      }
    }
    return gTxt.slice(0, 32);
  }

  function applyPointGoalPolicy(incomingGoal, incomingGoalTarget, pointToken, pointLabel) {
    const prevGoalKey = normalizeGoalKey(AE.state && AE.state.currentGoalTarget);
    const incomingGoalKey = normalizeGoalKey(incomingGoalTarget);
    const pointKey = normalizeGoalKey(pointToken) || normalizeGoalKey(pointLabel);

    const hasPrevConcrete = isConcreteGoalKey(prevGoalKey);
    const wantsSwitchToPoint = Boolean(pointKey && incomingGoalKey && incomingGoalKey === pointKey);
    const isSameAsPrev = Boolean(hasPrevConcrete && pointKey && prevGoalKey === pointKey);

    if (hasPrevConcrete && !isSameAsPrev && !wantsSwitchToPoint) {
      return { keptPrevGoal: true };
    }

    const alignedText = resolveAlignedGoalTextForTarget(incomingGoal, pointKey, pointLabel);
    setCurrentGoal(alignedText, pointToken);
    return { keptPrevGoal: false };
  }

  // ==========================================================================
  // 【31,250マス空間記憶マップ＆所定アクション座標記録・現地照合システム】
  // ==========================================================================
  function getSpatialBounds() {
    const VW = window.VoxelWorld;
    const minX = (VW && VW.CONST && Number.isFinite(VW.CONST.MIN_X)) ? VW.CONST.MIN_X : -10;
    const maxX = (VW && VW.CONST && Number.isFinite(VW.CONST.MAX_X)) ? VW.CONST.MAX_X : 14;
    const minY = (VW && VW.CONST && Number.isFinite(VW.CONST.MIN_Y)) ? VW.CONST.MIN_Y : -25;
    const maxY = (VW && VW.CONST && Number.isFinite(VW.CONST.MAX_Y)) ? VW.CONST.MAX_Y : 24;
    const minZ = (VW && VW.CONST && Number.isFinite(VW.CONST.MIN_Z)) ? VW.CONST.MIN_Z : -10;
    const maxZ = (VW && VW.CONST && Number.isFinite(VW.CONST.MAX_Z)) ? VW.CONST.MAX_Z : 14;
    const sx = Math.max(1, maxX - minX + 1);
    const sy = Math.max(1, maxY - minY + 1);
    const sz = Math.max(1, maxZ - minZ + 1);
    return { minX, maxX, minY, maxY, minZ, maxZ, sx, sy, sz, total: sx * sy * sz };
  }

  let seenVoxelBitset = null;
  let seenVoxelBitsetTotal = 0;
  let seenVoxelCountCache = 0;

  function ensureSeenBitset() {
    const b = getSpatialBounds();
    const byteLen = Math.ceil(b.total / 8);
    if (!seenVoxelBitset || seenVoxelBitset.length !== byteLen || seenVoxelBitsetTotal !== b.total) {
      seenVoxelBitset = new Uint8Array(byteLen);
      seenVoxelBitsetTotal = b.total;
      seenVoxelCountCache = 0;
    }
    return { bits: seenVoxelBitset, bounds: b };
  }

  function resetSeenBitset() {
    const { bits } = ensureSeenBitset();
    bits.fill(0);
    seenVoxelCountCache = 0;
  }

  function voxelCoordToBitIdx(x, y, z, b) {
    const ix = Math.round(x) - b.minX;
    const iy = Math.round(y) - b.minY;
    const iz = Math.round(z) - b.minZ;
    if (ix < 0 || ix >= b.sx || iy < 0 || iy >= b.sy || iz < 0 || iz >= b.sz) return -1;
    return (iy * b.sz + iz) * b.sx + ix;
  }

  function markVoxelSeen(x, y, z) {
    const { bits, bounds } = ensureSeenBitset();
    const idx = voxelCoordToBitIdx(x, y, z, bounds);
    if (idx < 0) return false;
    const byteIdx = idx >> 3;
    const mask = 1 << (idx & 7);
    if ((bits[byteIdx] & mask) === 0) {
      bits[byteIdx] |= mask;
      seenVoxelCountCache++;
      return true;
    }
    return false;
  }

  function isVoxelSeen(x, y, z) {
    const { bits, bounds } = ensureSeenBitset();
    const idx = voxelCoordToBitIdx(x, y, z, bounds);
    if (idx < 0) return false;
    return (bits[idx >> 3] & (1 << (idx & 7))) !== 0;
  }

  function encodeSeenBitsetToBase64() {
    const { bits } = ensureSeenBitset();
    try {
      let bin = '';
      for (let i = 0; i < bits.length; i++) bin += String.fromCharCode(bits[i]);
      return (typeof btoa === 'function') ? btoa(bin) : '';
    } catch (e) {
      return '';
    }
  }

  function decodeSeenBitsetFromBase64(b64) {
    resetSeenBitset();
    if (!b64 || typeof b64 !== 'string' || typeof atob !== 'function') return;
    try {
      const bin = atob(b64);
      const { bits } = ensureSeenBitset();
      const len = Math.min(bits.length, bin.length);
      let cnt = 0;
      for (let i = 0; i < len; i++) {
        const v = bin.charCodeAt(i) & 0xff;
        bits[i] = v;
        if (v) {
          let t = v;
          while (t) { cnt += (t & 1); t >>= 1; }
        }
      }
      seenVoxelCountCache = cnt;
    } catch (e) {
      resetSeenBitset();
    }
  }

  function scanVisibleVoxelsToMemory(pos, stats) {
    const VW = window.VoxelWorld;
    if (!VW || !pos) return;
    const insideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    const isClosedIndoor = Boolean(insideBld && insideBld.id !== 'balloon');

    markVoxelSeen(pos.x, pos.y, pos.z);
    markVoxelSeen(pos.x, pos.y - 1, pos.z);
    if (isClosedIndoor) return;

    const eyeY = pos.y + Math.max(0.9, (stats ? stats.bodyHeight : 1) * 0.78);
    const wRank = stats ? stats.wRank : 1;
    const { bits, bounds } = ensureSeenBitset();

    if (typeof VW.forEachExposedVoxel === 'function') {
      VW.forEachExposedVoxel((vx, vy, vz) => {
        const idx = voxelCoordToBitIdx(vx, vy, vz, bounds);
        if (idx < 0) return;
        const byteIdx = idx >> 3;
        const mask = 1 << (idx & 7);
        if ((bits[byteIdx] & mask) !== 0) return;

        const distXZ = Math.max(Math.abs(vx - pos.x), Math.abs(vz - pos.z));
        const distY = Math.abs(vy - pos.y);
        if (distXZ <= 1 && distY <= 2) {
          bits[byteIdx] |= mask;
          seenVoxelCountCache++;
          return;
        }
        if (distXZ > 25 || distY > 18) return;
        if (VW.hasLineOfSight(pos.x, eyeY, pos.z, vx, vy + 0.5, vz, wRank, 1)) {
          bits[byteIdx] |= mask;
          seenVoxelCountCache++;
        }
      });
    }
  }

  function recordSpatialPlace(entry) {
    if (!entry || !entry.key) return null;
    if (!AE.state.spatialPlaces || typeof AE.state.spatialPlaces !== 'object') {
      AE.state.spatialPlaces = {};
    }
    const ix = Math.round(Number(entry.x) || 0);
    const iy = Math.round(Number(entry.y) || 0);
    const iz = Math.round(Number(entry.z) || 0);
    const rec = {
      key: String(entry.key),
      kind: String(entry.kind || 'object'),
      id: String(entry.id || entry.key),
      code: String(entry.code || ''),
      name: String(entry.name || '場所'),
      label: String(entry.label || (entry.code ? `[${entry.code}]${entry.name || '場所'}` : (entry.name || '場所'))),
      x: ix,
      y: iy,
      z: iz,
      anchorX: Number.isFinite(entry.anchorX) ? Math.round(entry.anchorX) : ix,
      anchorY: Number.isFinite(entry.anchorY) ? Math.round(entry.anchorY) : iy,
      anchorZ: Number.isFinite(entry.anchorZ) ? Math.round(entry.anchorZ) : iz,
      actionType: String(entry.actionType || ''),
      recordedAt: Date.now()
    };
    AE.state.spatialPlaces[rec.key] = rec;
    markVoxelSeen(ix, iy, iz);
    return rec;
  }

  function removeSpatialPlace(key) {
    if (!AE.state.spatialPlaces || !key) return;
    delete AE.state.spatialPlaces[key];
  }

  function updateBalloonSpatialMemory(balloonObj, anchorPos = null, actionType = 'fly') {
    if (!balloonObj || !balloonObj.id) return;
    const by = Number.isFinite(balloonObj.y) ? balloonObj.y : (balloonObj.baseY || 0);
    const entCell = anchorPos || getBuildingEntranceCell(balloonObj, null) || { x: balloonObj.x, z: balloonObj.z };
    recordSpatialPlace({
      key: `bld:${balloonObj.id}`,
      kind: 'building',
      id: balloonObj.id,
      code: balloonObj.code || 'V1',
      name: balloonObj.name || '気球',
      label: formatBldLabel(balloonObj, true, false),
      x: balloonObj.x,
      y: by,
      z: balloonObj.z,
      anchorX: Number.isFinite(entCell.x) ? entCell.x : balloonObj.x,
      anchorY: by,
      anchorZ: Number.isFinite(entCell.z) ? entCell.z : balloonObj.z,
      actionType
    });
  }

  function inspectRealWorldAtCoord(x, y, z) {
    const VW = window.VoxelWorld;
    if (!VW) return { kind: 'empty', id: '', label: '空き地' };
    const bld = (typeof VW.getBuildingAt === 'function') ? VW.getBuildingAt(x, y, z) : null;
    if (bld && !bld.fallenOut) {
      return { kind: 'building', id: bld.id, label: formatBldLabel(bld, true, false), obj: bld };
    }
    const ch = (typeof VW.getChestAt === 'function') ? VW.getChestAt(x, y, z) : null;
    if (ch && isChestVisibleExposed(ch)) {
      return { kind: 'chest', id: ch.id, label: formatChestCodeTag(ch, true), obj: ch };
    }
    if (VW.isSpringBlock && VW.isSpringBlock(x, y, z)) {
      return { kind: 'spring', id: `spring_${x}_${y}_${z}`, label: '湧き水' };
    }
    if (VW.isNatureBlock && VW.isNatureBlock(x, y, z) && typeof VW.getNatureObjectAt === 'function') {
      const nat = VW.getNatureObjectAt(x, y, z);
      if (nat) {
        return { kind: 'nature', id: nat.id, label: VW.formatNatureLabel(nat, true), obj: nat };
      }
    }
    if (VW.isStructureBlock && VW.isStructureBlock(x, y, z) && typeof VW.getStructureAt === 'function') {
      const st = VW.getStructureAt(x, y, z);
      if (st) {
        return { kind: 'structure', id: st.id, label: VW.formatStructureLabel(st, true), obj: st };
      }
    }
    if (VW.isSignBlock && VW.isSignBlock(x, y, z)) {
      return { kind: 'sign', id: 'sign', label: '木の板' };
    }
    const drop = (VW.items || []).find(it => it && it.count > 0 && it.x === x && it.y === y && it.z === z);
    if (drop) {
      return { kind: 'item', id: drop.id, label: formatItemName(drop.id, true), obj: drop };
    }
    return { kind: 'empty', id: '', label: '空き地' };
  }

  function reconcileSpatialMemoryInSight(pos, stats) {
    const VW = window.VoxelWorld;
    const places = AE.state.spatialPlaces;
    if (!VW || !pos || !places || typeof places !== 'object') return [];
    const insideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld && insideBld.id !== 'balloon') return [];

    if (insideBld && insideBld.id === 'balloon') {
      updateBalloonSpatialMemory(insideBld, null, 'ride_sync');
    }

    const eyeY = pos.y + Math.max(0.9, (stats ? stats.bodyHeight : 1) * 0.78);
    const wRank = stats ? stats.wRank : 1;
    const notices = [];
    const keys = Object.keys(places);

    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const rec = places[k];
      if (!rec) continue;
      if (insideBld && rec.kind === 'building' && rec.id === insideBld.id) continue;

      const distXZ = Math.max(Math.abs(rec.x - pos.x), Math.abs(rec.z - pos.z));
      const distY = Math.abs(rec.y - pos.y);
      const inSight = (distXZ <= 1 && distY <= 2)
        || (distXZ <= 20 && VW.hasLineOfSight(pos.x, eyeY, pos.z, rec.x, rec.y + 0.5, rec.z, wRank, 1));
      if (!inSight) continue;

      const real = inspectRealWorldAtCoord(rec.x, rec.y, rec.z);
      let stillMatches = false;
      if (rec.kind === 'building' && real.kind === 'building' && real.id === rec.id) stillMatches = true;
      else if (rec.kind === 'chest' && real.kind === 'chest' && real.id === rec.id) stillMatches = true;
      else if (rec.kind === 'spring' && real.kind === 'spring') stillMatches = true;
      else if (rec.kind === 'nature' && real.kind === 'nature' && real.id === rec.id) stillMatches = true;
      else if (rec.kind === 'structure' && real.kind === 'structure' && real.id === rec.id) stillMatches = true;
      else if (rec.kind === 'sign' && real.kind === 'sign') stillMatches = true;
      else if (rec.kind === 'item' && real.kind === 'item' && real.id === rec.id) stillMatches = true;

      if (!stillMatches) {
        delete places[k];
        if (real.kind === 'empty') {
          notices.push(`記憶していた場所にあった${rec.label}は無くなっていた`);
        } else {
          notices.push(`記憶していた場所の${rec.label}は${real.label}に変わっていた`);
        }
      }
    }

    if (notices.length > 0) {
      AE.state.lastMemoryChangeNotice = notices[0];
    }
    return notices;
  }

  function isTargetRecognized(targetKey) {
    if (!targetKey) return false;
    const rec = AE.state.recognizedTargets;
    return Boolean(rec && rec[targetKey]);
  }

  function markTargetRecognized(targetKey, kindKey = '') {
    if (targetKey) {
      if (!AE.state.recognizedTargets || typeof AE.state.recognizedTargets !== 'object') {
        AE.state.recognizedTargets = {};
      }
      AE.state.recognizedTargets[targetKey] = true;
    }
    if (kindKey) {
      markKindRecognized(kindKey);
    }
  }

  function isKindRecognized(kindKey) {
    if (!kindKey) return true;
    const map = AE.state && AE.state.recognizedKinds;
    return Boolean(map && map[kindKey]);
  }

  function markKindRecognized(kindKey) {
    if (!kindKey) return;
    if (!AE.state.recognizedKinds || typeof AE.state.recognizedKinds !== 'object') {
      AE.state.recognizedKinds = {};
    }
    AE.state.recognizedKinds[kindKey] = true;
  }

  function getSpatialMemoryDebugData() {
    const { bounds } = ensureSeenBitset();
    const placesMap = (AE.state && AE.state.spatialPlaces) ? AE.state.spatialPlaces : {};
    const places = Object.keys(placesMap).map(k => placesMap[k]).filter(Boolean);
    return {
      isVoxelSeen,
      seenCount: seenVoxelCountCache,
      totalCount: bounds.total,
      places
    };
  }

  function getStepDistXZ(ax, az, wA, bx, bz, wB) {
    const VW = window.VoxelWorld;
    if (VW && typeof VW.getChebyshevDist === 'function') {
      return VW.getChebyshevDist(ax, az, wA, bx, bz, wB);
    }
    return Math.max(Math.abs(Math.round(ax) - Math.round(bx)), Math.abs(Math.round(az) - Math.round(bz)));
  }

  function getBuildingEntranceCell(bld, pos) {
    if (!bld) return null;
    if (bld.boardFaces === 'horiz8') {
      const VW = window.VoxelWorld;
      let best = null;
      let bestDist = 9999;
      for (let i = 0; i < HORIZ_WORLD_DIRS_8.length; i++) {
        const d = HORIZ_WORLD_DIRS_8[i];
        const ex = bld.x + d.dx;
        const ez = bld.z + d.dz;
        if (VW && (!VW.isLandXZ(ex, ez) || VW.isSolid(ex, bld.y || 0, ez))) continue;
        const dist = pos ? Math.hypot(ex - pos.x, ez - pos.z) : 0;
        if (dist < bestDist) {
          bestDist = dist;
          best = { x: ex, z: ez };
        }
      }
      return best || { x: bld.x + 1, z: bld.z };
    }
    const faces = (Array.isArray(bld.entrances) && bld.entrances.length) ? bld.entrances : ['E'];
    let best = null;
    let bestDist = 9999;
    for (let i = 0; i < faces.length; i++) {
      const off = ENTRANCE_FACE_OFFSETS[faces[i]];
      if (!off) continue;
      const ex = bld.x + off.dx;
      const ez = bld.z + off.dz;
      const d = pos ? Math.max(Math.abs(ex - pos.x), Math.abs(ez - pos.z)) : 0;
      if (d < bestDist) {
        bestDist = d;
        best = { x: ex, z: ez };
      }
    }
    return best || { x: bld.x, z: bld.z };
  }

  function getBuildingExitRotY(bld) {
    if (!bld) return Math.PI / 2;
    if (bld.isVehicle && Number.isFinite(bld.facingYaw)) {
      return snapRotTo8Dir(bld.facingYaw);
    }
    const faces = (Array.isArray(bld.entrances) && bld.entrances.length) ? bld.entrances : [bld.frontDir || 'E'];
    for (let i = 0; i < faces.length; i++) {
      const off = ENTRANCE_FACE_OFFSETS[faces[i]];
      if (off) return snapRotTo8Dir(Math.atan2(off.dx, off.dz));
    }
    return Math.PI / 2;
  }

  function worldVecToFacing4(dx, dz) {
    if (Math.abs(dx) >= Math.abs(dz)) return dx >= 0 ? 'E' : 'W';
    return dz >= 0 ? 'S' : 'N';
  }

  function isChestVisibleExposed(ch) {
    const VW = window.VoxelWorld;
    if (!ch || !VW) return false;
    if (typeof VW.isChestExposed === 'function') return VW.isChestExposed(ch);
    return true;
  }

  function isChestHorizAdjacent8(ax, ay, az, bx, by, bz) {
    const VW = window.VoxelWorld;
    if (VW && typeof VW.isHorizAdjacent8 === 'function') {
      return VW.isHorizAdjacent8(ax, ay, az, bx, by, bz);
    }
    if (Math.round(ay) !== Math.round(by)) return false;
    const dx = Math.abs(Math.round(ax) - Math.round(bx));
    const dz = Math.abs(Math.round(az) - Math.round(bz));
    return dx <= 1 && dz <= 1 && (dx !== 0 || dz !== 0);
  }

  function findOperableChests8(x, y, z) {
    const VW = window.VoxelWorld;
    if (!VW) return [];
    if (typeof VW.findAdjacentChests8 === 'function') {
      return VW.findAdjacentChests8(x, y, z).filter(isChestVisibleExposed);
    }
    return (VW.getChests ? VW.getChests() : []).filter(c =>
      c && isChestVisibleExposed(c) && isChestHorizAdjacent8(x, y, z, c.x, c.y, c.z)
    );
  }

  function findExactDirChest8(pos, dir, targetRaw = '') {
    const adjChests8 = findOperableChests8(pos.x, pos.y, pos.z);
    if (!adjChests8.length) {
      return { adjChests8, adjChests4: adjChests8, matched: null, dirMismatch: false, dirMissing: false };
    }
    if (!dir || dir.dy !== 0 || dir.rel === 'なし' || (dir.dx === 0 && dir.dz === 0)) {
      return { adjChests8, adjChests4: adjChests8, matched: null, dirMismatch: true, dirMissing: true };
    }
    if (Math.abs(dir.dx) > 1 || Math.abs(dir.dz) > 1) {
      return { adjChests8, adjChests4: adjChests8, matched: null, dirMismatch: true, dirMissing: false };
    }
    const tx = pos.x + dir.dx;
    const tz = pos.z + dir.dz;
    const hit = adjChests8.find(c => c.x === tx && c.z === tz) || null;
    if (!hit) {
      return { adjChests8, adjChests4: adjChests8, matched: null, dirMismatch: true, dirMissing: false };
    }
    const VW = window.VoxelWorld;
    const codeTarget = (VW && typeof VW.getChestByCode === 'function') ? VW.getChestByCode(targetRaw) : null;
    if (codeTarget && codeTarget.id !== hit.id) {
      return { adjChests8, adjChests4: adjChests8, matched: null, dirMismatch: true, dirMissing: false };
    }
    return { adjChests8, adjChests4: adjChests8, matched: hit, dirMismatch: false, dirMissing: false };
  }

  function getStandingOnChest(pos) {
    const VW = window.VoxelWorld;
    if (!VW || !pos || AE.state.inWater || typeof VW.getChestAt !== 'function') return null;
    const ch = VW.getChestAt(pos.x, pos.y - 1, pos.z);
    return (ch && isChestVisibleExposed(ch)) ? ch : null;
  }

  function getOverheadChest(pos) {
    const VW = window.VoxelWorld;
    if (!VW || !pos || AE.state.inWater || typeof VW.getChestAt !== 'function') return null;
    const ch = VW.getChestAt(pos.x, pos.y + 1, pos.z);
    return (ch && isChestVisibleExposed(ch)) ? ch : null;
  }

  function markFacilityLearnedOnEnter(bld) {
    if (!bld || !bld.id) return;
    if (!AE.state.confirmedFacilities) AE.state.confirmedFacilities = {};
    if (!AE.state.learnedFacilities) AE.state.learnedFacilities = {};
    if (!AE.state.visitedBuildings) AE.state.visitedBuildings = {};
    AE.state.confirmedFacilities[bld.id] = true;
    AE.state.visitedBuildings[bld.id] = true;
    markTargetRecognized(`bld:${bld.id}`, bld.isVehicle ? 'balloon' : 'building');
    if (bld.id === 'balloon') AE.state.discoveredBalloon = true;

    const entCell = getBuildingEntranceCell(bld, null) || { x: bld.x, z: bld.z };
    const by = Number.isFinite(bld.y) ? bld.y : (bld.baseY || 0);
    recordSpatialPlace({
      key: `bld:${bld.id}`,
      kind: 'building',
      id: bld.id,
      code: bld.code || '',
      name: bld.name || '建物',
      label: formatBldLabel(bld, true, false),
      x: bld.x,
      y: by,
      z: bld.z,
      anchorX: entCell.x,
      anchorY: by,
      anchorZ: entCell.z,
      actionType: 'enter'
    });
  }

  function learnFacilityRuleByInteract(bld) {
    if (!bld || !bld.id) return null;
    if (!AE.state.learnedFacilities) AE.state.learnedFacilities = {};
    AE.state.learnedFacilities[bld.id] = true;
    const idStr = String(bld.id).toLowerCase();
    const nameStr = String(bld.name || '');
    const isShop = Boolean(bld.isShop || bld.type === 'shop' || idStr.includes('shop') || idStr.includes('store') || nameStr.includes('店') || nameStr.includes('屋'));
    const lbl = formatBldLabel(bld, true, false);
    AE.state.justLearnedFacility = {
      id: bld.id,
      code: bld.code || '',
      name: bld.name || '建物',
      label: lbl,
      kind: isShop ? 'item' : 'rule'
    };

    let memo = `${lbl}の使い方を覚えた`;
    let desc = `${lbl}の中を調べてルールを覚えた！`;
    if (bld.id === 'balloon') {
      memo = '気球はtarget指定で目的地上空へ飛んで空中待機し、下や斜め下で安全に着陸、足場のある側面8方向から降りられる';
      desc = `${lbl}の操縦の仕組みを調べてルールを覚えた！（遠方target指定で目的地上空へ飛行・下や斜め下で着陸・着陸後に空き側面へtarget:降りるで降車）`;
    } else if (bld.canSleep) {
      memo = `${lbl}の中ではsleep(n:5)で5ターン各+50回復、sleep(n:10)で10ターン各+100回復できる（体力・元気・充実）`;
      desc = `${lbl}の中を調べてルールを覚えた！（ここではsleepで5ターン各+50回復、または10ターン各+100回復できる）`;
    } else if (bld.id === 'exchange') {
      const need = bld.needSoil || 5;
      memo = `外の地面を掘って集めた土×${need}を${lbl}へ持ち込むと水かおにぎり、宝石×1で湧き水と交換できる`;
      desc = `${lbl}の張り紙を読んでルールを覚えた！（土×${need}で水かおにぎり、宝石×1で湧き水と交換できる）`;
    } else if (bld.id === 'storage') {
      memo = `${lbl}の中では複数種類や「すべて」、抱えた空の宝箱を預けたり取り出したりできる`;
      desc = `${lbl}の中を調べてルールを覚えた！（placeで持ち物や空の宝箱を預け入れ、interact/target:取り出すで取り出せる）`;
    }
    const firstRule = consumeFirstSuccessReaction('rule', `bld:${bld.id}`);
    return {
      ok: true,
      fulfillmentGain: 0,
      firstSuccessReaction: firstRule,
      motionHint: firstRule ? 'joy' : 'look',
      learnedFacilityRule: AE.state.justLearnedFacility,
      importantMemo: memo,
      outcomeMemo: `成功：${lbl}のルールを覚えた`,
      actionLabel: `📖 ${lbl}のルールを覚えた！`,
      physicalResult: desc
    };
  }

  function snapRotTo8Dir(rotY) {
    const base = Number.isFinite(rotY) ? rotY : Math.PI;
    const step = Math.PI / 4;
    return Math.round(base / step) * step;
  }

  function relativeDirToWorldDir(relDir, baseRotY) {
    const clean = String(relDir || '前').trim();
    const rotBase = snapRotTo8Dir(baseRotY);
    if (clean === '上') return { rel: '上', dx: 0, dz: 0, dy: 1, rot: rotBase };
    if (clean === '下') return { rel: '下', dx: 0, dz: 0, dy: -1, rot: rotBase };
    if (clean === 'なし') return { rel: 'なし', dx: 0, dz: 0, dy: 0, rot: rotBase };

    let horizKey = clean;
    let dy = 0;
    if (clean.length >= 2 && clean.endsWith('上') && REL_ANGLE_OFFSETS[clean.slice(0, -1)] !== undefined) {
      horizKey = clean.slice(0, -1);
      dy = 1;
    } else if (clean.length >= 2 && clean.endsWith('下') && REL_ANGLE_OFFSETS[clean.slice(0, -1)] !== undefined) {
      horizKey = clean.slice(0, -1);
      dy = -1;
    } else if (clean.length >= 2 && clean.startsWith('上') && REL_ANGLE_OFFSETS[clean.slice(1)] !== undefined) {
      horizKey = clean.slice(1);
      dy = 1;
    } else if (clean.length >= 2 && clean.startsWith('下') && REL_ANGLE_OFFSETS[clean.slice(1)] !== undefined) {
      horizKey = clean.slice(1);
      dy = -1;
    }

    const validHoriz = REL_ANGLE_OFFSETS[horizKey] !== undefined;
    const useHoriz = validHoriz ? horizKey : '前';
    const off = REL_ANGLE_OFFSETS[useHoriz] ?? 0;
    const worldRot = rotBase - off;
    const s = Math.sin(worldRot);
    const c = Math.cos(worldRot);
    const dx = Math.abs(s) < 0.35 ? 0 : Math.sign(s);
    const dz = Math.abs(c) < 0.35 ? 0 : Math.sign(c);
    const exactRot = (dx !== 0 || dz !== 0) ? snapRotTo8Dir(Math.atan2(dx, dz)) : rotBase;
    const relLabel = dy > 0 ? `${useHoriz}上` : (dy < 0 ? `${useHoriz}下` : useHoriz);
    return { rel: relLabel, dx, dz, dy, rot: exactRot };
  }

  function worldVecToRelativeDir(vx, vz, baseRotY) {
    if (Math.hypot(vx, vz) < 0.05) return '足元';
    const rot = snapRotTo8Dir(baseRotY);
    const fwdX = Math.sin(rot), fwdZ = Math.cos(rot);
    const rightX = -fwdZ, rightZ = fwdX;
    const fDot = vx * fwdX + vz * fwdZ;
    const rDot = vx * rightX + vz * rightZ;
    const ang = Math.atan2(rDot, fDot);
    const deg = ang * 180 / Math.PI;
    if (deg >= -22.5 && deg < 22.5) return '前';
    if (deg >= 22.5 && deg < 67.5) return '右前';
    if (deg >= 67.5 && deg < 112.5) return '右';
    if (deg >= 112.5 && deg < 157.5) return '右後';
    if (deg >= -67.5 && deg < -22.5) return '左前';
    if (deg >= -112.5 && deg < -67.5) return '左';
    if (deg >= -157.5 && deg < -112.5) return '左後';
    return '後';
  }

  function formatStepDistance(dist) {
    const d = Math.max(0, Math.round(Number(dist) || 0));
    if (d <= 1) return '目の前';
    if (d <= 3) return 'すぐ近く';
    if (d <= 6) return '近い';
    if (d <= 10) return '少し先';
    return '遠い';
  }

  function formatDistantStepDistance(dist) {
    const d = Math.max(2, Math.round(Number(dist) || 2));
    return formatStepDistance(d);
  }

  function hasTag(itemIdOrSlot, tag) {
    const crafted = resolveCraftedRecord(itemIdOrSlot);
    if (crafted) {
      const kind = resolveCraftedKind(crafted);
      return (kind === 'food' ? CRAFTED_FOOD_BASE_TAGS : CRAFTED_TOOL_BASE_TAGS).includes(tag);
    }
    if (itemIdOrSlot && typeof itemIdOrSlot === 'object') {
      return hasTag(itemIdOrSlot.id || '', tag);
    }
    const itemId = String(itemIdOrSlot || '');
    const meta = ITEM_TAGS[itemId];
    if (meta) return Boolean(Array.isArray(meta.tags) && meta.tags.includes(tag));
    return false;
  }

  function isChestTargetText(raw) {
    const s = String(raw || '').trim().toLowerCase();
    return s.includes('宝箱') || s.includes('箱') || s.includes('chest') || /\[?c\d+\]?/.test(s);
  }

  function isChestStoreIntent(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return false;
    return s.includes('宝箱') || s.includes('箱へ') || s.includes('箱に') || s.includes('箱の')
      || s.includes('しまう') || s.includes('入れ') || s.includes('収納') || s.includes('預')
      || s.includes('store') || s.includes('chest') || /\[?c\d+\]?/.test(s);
  }

  function isExitVehicleIntent(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return false;
    return s.includes('降り') || s.includes('おり') || s.includes('外へ') || s.includes('外に')
      || s === '外' || s.includes('出る') || s.includes('出口') || s === 'exit' || s === 'leave' || s === 'dismount';
  }

  function resolveItemAlias(raw) {
    const str = String(raw || '').trim();
    const t = str.toLowerCase();
    if (!t || t === 'none' || t === 'なし' || t === 'all' || t === 'すべて' || t === '全部' || t === 'まとめて') return '';
    if (ITEM_TAGS[t]) return t;

    const craftedHit = findCraftedItemIdByText(str);
    if (craftedHit) return craftedHit;

    const codeMatch = str.toUpperCase().match(/\[?(I\d+)\]?/);
    if (codeMatch) {
      const code = codeMatch[1];
      const hit = Object.keys(ITEM_TAGS).find(k => ITEM_TAGS[k].code === code);
      if (hit) return hit;
    }

    if (t.includes('空の水ボトル') || t.includes('空ボトル') || t.includes('空きボトル') || t === 'empty_water_bottle' || t === 'empty_bottle') return 'empty_water_bottle';
    if (t.includes('水ボトル') || t.includes('ペットボトル') || t === 'water' || t === 'bottle' || t === '水') return 'water_bottle';
    if (t.includes('おにぎり') || t === 'food' || t === 'rice' || t === 'riceball') return 'onigiri';
    if (t.includes('湧き水') || t === 'spring' || t === 'well') return 'spring_item';
    if (t.includes('釣り竿') || t.includes('つりざお') || t.includes('釣竿') || t === 'fishing_rod' || t === 'rod' || t === 'さお') return 'fishing_rod';
    if ((t.includes('魚') || t.includes('さかな') || t === 'fish') && !t.includes('魚釣り') && !t.includes('釣り')) return 'fish';
    if (t.includes('ヤシの実') || t.includes('やしの実') || t === 'coconut') return 'coconut';
    if (t.includes('繊維') || t.includes('せんい') || t === 'fiber') return 'fiber';
    if (t.includes('枝') || t.includes('えだ') || t === 'branch' || t === 'stick') return 'branch';
    if (t.includes('大きな葉') || t.includes('おおきな葉') || t.includes('葉っぱ') || t === 'large_leaf' || t === 'leaf' || t === '葉') return 'large_leaf';
    if (t.includes('粘土') || t.includes('ねんど') || t === 'clay') return 'clay';
    if (t.includes('流木') || t.includes('りゅうぼく') || t === 'driftwood') return 'driftwood';
    if (t.includes('種') || t.includes('たね') || t === 'seed') return 'seed';
    if (t.includes('土') || t === 'dirt' || t === 'earth') return 'soil';
    if (t.includes('宝石') || t === 'jewel' || t === 'crystal') return 'gem';
    if ((t.includes('リンゴ') || t.includes('りんご') || t === 'apple') && !t.includes('の木')) return 'apple';
    if (t.includes('花') || t === 'flower') return 'flower';
    if (t.includes('石') || t === 'stone') return 'stone';
    if ((t.includes('木') || t === 'wood') && !t.includes('の木')) return 'wood';
    if (t.includes('オイル') || t === 'oil') return 'oil';
    if (t.includes('草') || t === 'grass') return 'grass';
    return '';
  }

  function isFruitItem(itemId) {
    return hasTag(itemId, '果実');
  }

  function isFullGaugeFoodItem(itemIdOrSlot) {
    const crafted = resolveCraftedRecord(itemIdOrSlot);
    if (crafted) {
      return resolveCraftedKind(crafted) === 'food';
    }
    const id = (itemIdOrSlot && typeof itemIdOrSlot === 'object')
      ? String(itemIdOrSlot.id || '')
      : String(itemIdOrSlot || '');
    return isFruitItem(id) || id === 'fish';
  }

  function resolveFoodRecoverySpec(itemIdOrSlot) {
    const crafted = resolveCraftedRecord(itemIdOrSlot);
    if (crafted) {
      if (resolveCraftedKind(crafted) !== 'food') return null;
      const rawTier = Number(crafted.recoveryTier);
      const tier = (Number.isFinite(rawTier) && rawTier >= 1 && rawTier <= 5)
        ? Math.floor(rawTier)
        : 2;
      const entry = RECOVERY_TIER_TABLE[tier] || RECOVERY_TIER_TABLE[2];
      return { fullGauge: true, tier: entry.tier, amount: entry.amount };
    }
    const id = (itemIdOrSlot && typeof itemIdOrSlot === 'object')
      ? String(itemIdOrSlot.id || '')
      : String(itemIdOrSlot || '');
    if (isFruitItem(id)) {
      return { fullGauge: true, tier: 2, amount: CONST.FRUIT_RECOVERY };
    }
    if (id === 'fish') {
      return { fullGauge: true, tier: 2, amount: CONST.FISH_RECOVERY };
    }
    if (id === 'onigiri') {
      return { fullGauge: false, tier: 0, amount: CONST.ONIGIRI_RECOVERY };
    }
    return null;
  }

  function hasAnyGaugeBelow100(lifeObj) {
    const g = lifeObj || (typeof life !== 'undefined' ? life : null);
    if (!g) return false;
    return ['health', 'thirst', 'hunger', 'energy', 'fulfillment'].some(k => Math.round(Number(g[k] ?? 100)) < 100);
  }

  function canEatItemWithGauges(itemId, lifeObj) {
    if (!itemId || !hasTag(itemId, '食べられる')) return false;
    const g = lifeObj || (typeof life !== 'undefined' ? life : null);
    if (isFullGaugeFoodItem(itemId)) {
      return hasAnyGaugeBelow100(g);
    }
    const curH = (g && Number.isFinite(Number(g.hunger))) ? Math.round(Number(g.hunger)) : 100;
    return curH < 100;
  }

  function findFirstConsumableEdibleInBag(lifeObj) {
    const slots = AE.state.bag || [];
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (s && s.count > 0 && canEatItemWithGauges(s.id, lifeObj)) return s.id;
    }
    return '';
  }

  // --- 自然オブジェクト共通ロジック（季節・収穫補充・1日1個上限・桜観察vs周囲探索の分離） ---
  function getCurrentCalendarSafe() {
    const day = (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? Math.max(1, Math.floor(GAME_DAY)) : 1;
    const step = (typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? Math.max(0, Math.floor(TIME_STEP)) : 0;
    if (typeof getCalendarInfo === 'function') return getCalendarInfo(day, step);
    return { day, step, year: 1, month: 3, dayOfMonth: 1, seasonKey: 'spring', seasonLabel: '春', age: 0 };
  }

  // 調査結果ルール用の現在時間帯・月日（単一情報源は VoxelWorld 側の共通関数）
  function getCurrentTimeContextSafe() {
    const VW = window.VoxelWorld;
    if (VW && typeof VW.getNatureTimeContextNow === 'function') return VW.getNatureTimeContextNow();
    return { time: '', month: 0, day: 0 };
  }

  // 自然物の調査ルールを現在時刻で解決（一致なしは null）。文言の {gain}{label}{ground}{item} を置換する
  function resolveNatureRuleNow(obj) {
    const VW = window.VoxelWorld;
    if (!VW || typeof VW.resolveNatureInvestigateRule !== 'function' || !obj) return null;
    return VW.resolveNatureInvestigateRule(obj, getCurrentTimeContextSafe());
  }

  function fillRuleText(text, vars) {
    return String(text || '').replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] !== undefined) ? String(vars[k]) : m);
  }

  // 移動目標への到達可否（accessMode）。walk=OK / flight=気球の中のみ / boat=将来用で不可。自然物以外は常にOK
  function getMoveGoalAccessStatus(goal) {
    const VW = window.VoxelWorld;
    if (!goal || goal.kind !== 'nature' || !goal.nature || !VW || typeof VW.getNatureAccessMode !== 'function') {
      return { ok: true, mode: 'walk' };
    }
    const mode = VW.getNatureAccessMode(goal.nature);
    if (mode === 'walk') return { ok: true, mode };
    if (mode === 'flight' && AE.state && AE.state.insideBuildingId === 'balloon') return { ok: true, mode };
    return { ok: false, mode };
  }

  function isNatureWalkUnreachable(obj) {
    const VW = window.VoxelWorld;
    if (!VW || !obj || typeof VW.getNatureAccessMode !== 'function') return false;
    return !getMoveGoalAccessStatus({ kind: 'nature', nature: obj }).ok;
  }

  function isSakuraBloomingNow(obj) {
    const VW = window.VoxelWorld;
    const spec = (VW && typeof VW.getNatureSpec === 'function') ? VW.getNatureSpec(obj) : null;
    if (!spec || !spec.observe || !Array.isArray(spec.observe.bloomMonths)) return false;
    const cal = getCurrentCalendarSafe();
    return spec.observe.bloomMonths.includes(cal.month);
  }

  function normalizeSakuraBloomRecoverDays(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    Object.keys(raw).forEach(k => {
      const d = Math.floor(Number(raw[k]) || 0);
      if (d > 0) out[String(k)] = d;
    });
    return out;
  }

  function isSakuraBloomRecoveredToday(obj, today = getCurrentGameDaySafe()) {
    if (!obj || !AE.state) return false;
    const map = (AE.state.sakuraBloomRecoverDays && typeof AE.state.sakuraBloomRecoverDays === 'object')
      ? AE.state.sakuraBloomRecoverDays
      : {};
    const key = String(obj.id || obj.typeId || 'sakura_tree');
    return Number(map[key]) === Math.max(1, Math.floor(Number(today) || 1));
  }

  function markSakuraBloomRecoveredToday(obj, today = getCurrentGameDaySafe()) {
    if (!obj || !AE.state) return;
    if (!AE.state.sakuraBloomRecoverDays || typeof AE.state.sakuraBloomRecoverDays !== 'object') {
      AE.state.sakuraBloomRecoverDays = {};
    }
    const key = String(obj.id || obj.typeId || 'sakura_tree');
    AE.state.sakuraBloomRecoverDays[key] = Math.max(1, Math.floor(Number(today) || 1));
  }

  function normalizeHotSpringUseDays(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    Object.keys(raw).forEach(k => {
      const d = Math.floor(Number(raw[k]) || 0);
      if (d > 0) out[String(k)] = d;
    });
    return out;
  }

  function isHotSpringUsedToday(obj, today = getCurrentGameDaySafe()) {
    if (!obj || !AE.state) return false;
    const map = (AE.state.hotSpringUseDays && typeof AE.state.hotSpringUseDays === 'object')
      ? AE.state.hotSpringUseDays
      : {};
    const key = String(obj.id || obj.typeId || 'hot_spring');
    return Number(map[key]) === Math.max(1, Math.floor(Number(today) || 1));
  }

  function markHotSpringUsedToday(obj, today = getCurrentGameDaySafe()) {
    if (!obj || !AE.state) return;
    if (!AE.state.hotSpringUseDays || typeof AE.state.hotSpringUseDays !== 'object') {
      AE.state.hotSpringUseDays = {};
    }
    const key = String(obj.id || obj.typeId || 'hot_spring');
    AE.state.hotSpringUseDays[key] = Math.max(1, Math.floor(Number(today) || 1));
  }

  function normalizeNatureReachFailed(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    Object.keys(raw).forEach(k => {
      if (raw[k]) out[String(k)] = true;
    });
    return out;
  }

  function isNatureReachFailed(obj) {
    if (!obj || !AE.state) return false;
    const map = (AE.state.natureReachFailed && typeof AE.state.natureReachFailed === 'object')
      ? AE.state.natureReachFailed
      : {};
    const key = String(obj.id || obj.typeId || '');
    return Boolean(key && map[key]);
  }

  function markNatureReachFailed(obj) {
    if (!obj || !AE.state) return;
    if (!AE.state.natureReachFailed || typeof AE.state.natureReachFailed !== 'object') {
      AE.state.natureReachFailed = {};
    }
    const key = String(obj.id || obj.typeId || '');
    if (key) AE.state.natureReachFailed[key] = true;
  }

  function getHarvestRequiredToolIds(harv) {
    if (!harv || typeof harv !== 'object') return [];
    if (Array.isArray(harv.requiredItemIds) && harv.requiredItemIds.length > 0) {
      return harv.requiredItemIds;
    }
    return harv.requiredItemId ? [harv.requiredItemId] : [];
  }

  // 持ち物枠オブジェクトまたはアイテムIDから道具の性質タグ一覧を取得する
  // 優先順：オブジェクト側に Array.isArray(slot.toolTags) があればそれを優先（空配列 [] も有効値）
  //         未指定のときのみ ITEM_TAGS[id].toolTags から補完する
  function getItemToolTags(itemOrSlot) {
    if (!itemOrSlot) return [];
    if (typeof itemOrSlot === 'object' && Array.isArray(itemOrSlot.toolTags)) {
      return itemOrSlot.toolTags.filter(t => typeof t === 'string' && t.length > 0);
    }
    const id = (typeof itemOrSlot === 'string')
      ? itemOrSlot
      : (itemOrSlot && itemOrSlot.id ? String(itemOrSlot.id) : '');
    const meta = id ? ITEM_TAGS[id] : null;
    if (meta && Array.isArray(meta.toolTags)) return meta.toolTags.slice();
    const crafted = id ? findCraftedItemRecord(id) : null;
    if (crafted && Array.isArray(crafted.toolTags)) {
      return crafted.toolTags.filter(t => typeof t === 'string' && t.length > 0);
    }
    return [];
  }

  // 道具タグ×対象物の採取・効果ルールを1か所で解決する共通関数
  // ctx は省略可（テストや将来の動的道具評価時に { bag, spec, baseQty, baseChance, bonusRulesOverride, ruleOverride } を渡せる）
  function resolveGatherRule(targetKey, ctx) {
    const key = String(targetKey || '');
    const c = (ctx && typeof ctx === 'object') ? ctx : {};
    const rawBag = Array.isArray(c.bag)
      ? c.bag
      : (Array.isArray(c.bagSlots)
        ? c.bagSlots
        : (Array.isArray(AE.state && AE.state.bag) ? AE.state.bag : []));
    const activeSlots = rawBag.filter(s => {
      if (!s) return false;
      if (typeof s === 'string') return s.length > 0;
      return s.count === undefined || Number(s.count) > 0;
    });

    const rule = (c.ruleOverride && typeof c.ruleOverride === 'object')
      ? c.ruleOverride
      : (GATHER_RULE_TABLE[key] || null);
    const spec = (c.spec && typeof c.spec === 'object') ? c.spec : null;

    // 1. 必要道具の解決（GATHER_RULE_TABLE を最優先、未登録時のみ spec.harvest.requiredItemIds へフォールバック）
    const hasTableReqTags = Boolean(rule && Array.isArray(rule.requiredTags));
    const requiredTags = hasTableReqTags ? rule.requiredTags.slice() : [];
    const fallbackReqIds = (!hasTableReqTags && spec && spec.harvest)
      ? getHarvestRequiredToolIds(spec.harvest)
      : [];
    const requiresTool = requiredTags.length > 0 || fallbackReqIds.length > 0;

    let canRun = true;
    let matchedTool = null;

    if (requiredTags.length > 0) {
      matchedTool = activeSlots.find(slot => {
        const tags = getItemToolTags(slot);
        return requiredTags.some(req => tags.includes(req));
      }) || null;
      canRun = Boolean(matchedTool);
    } else if (fallbackReqIds.length > 0) {
      matchedTool = activeSlots.find(slot => {
        const sid = (typeof slot === 'string') ? slot : (slot && slot.id ? String(slot.id) : '');
        return fallbackReqIds.includes(sid);
      }) || null;
      canRun = Boolean(matchedTool);
    }

    const matchedToolId = matchedTool
      ? ((typeof matchedTool === 'string') ? matchedTool : (matchedTool.id ? String(matchedTool.id) : ''))
      : '';
    const matchedToolName = matchedTool
      ? ((typeof matchedTool === 'object' && matchedTool.name)
        ? String(matchedTool.name)
        : (matchedToolId ? formatItemName(matchedToolId, false) : ''))
      : '';

    // 2. ボーナス評価（複数道具や複数ルールが該当しても合算せず、各効果で最良の1本＝Math.max のみ採用）
    const ownedTagSet = new Set();
    activeSlots.forEach(slot => {
      getItemToolTags(slot).forEach(t => ownedTagSet.add(t));
    });
    const bonusRules = Array.isArray(c.bonusRulesOverride)
      ? c.bonusRulesOverride
      : (rule && Array.isArray(rule.bonusRules) ? rule.bonusRules : []);
    let bestQtyAdd = 0;
    let bestQtyMul = 1;
    let bestChanceAdd = 0;
    bonusRules.forEach(br => {
      if (!br || !br.tag || !ownedTagSet.has(br.tag)) return;
      if (Number.isFinite(Number(br.qtyAdd))) {
        bestQtyAdd = Math.max(bestQtyAdd, Number(br.qtyAdd));
      }
      if (Number.isFinite(Number(br.qtyMultiplier))) {
        bestQtyMul = Math.max(bestQtyMul, Number(br.qtyMultiplier));
      }
      if (Number.isFinite(Number(br.chanceAdd))) {
        bestChanceAdd = Math.max(bestChanceAdd, Number(br.chanceAdd));
      }
    });

    // 3. 基本採取量・確率・上限の解決（sea_fishing は CONST.FISHING_* を単一情報源として参照）
    const baseQtyRaw = Number.isFinite(Number(c.baseQty))
      ? Number(c.baseQty)
      : (rule && Number.isFinite(Number(rule.baseQty)) ? Number(rule.baseQty) : 1);
    const qty = baseQtyRaw <= 0
      ? 0
      : Math.max(1, Math.floor((baseQtyRaw + bestQtyAdd) * bestQtyMul));

    let baseChance = null;
    if (Number.isFinite(Number(c.baseChance))) {
      baseChance = Number(c.baseChance);
    } else if (key === 'sea_fishing') {
      baseChance = Number.isFinite(Number(CONST.FISHING_SUCCESS_CHANCE)) ? Number(CONST.FISHING_SUCCESS_CHANCE) : 0.5;
    } else if (rule && Number.isFinite(Number(rule.baseChance))) {
      baseChance = Number(rule.baseChance);
    } else if (spec && spec.searchAround && Number.isFinite(Number(spec.searchAround.chance))) {
      baseChance = Number(spec.searchAround.chance);
    }
    const forageAbility = (typeof window !== 'undefined' && typeof window.getEffectiveAbility === 'function')
      ? Math.max(0, Math.min(200, Number(window.getEffectiveAbility('forage')) || 0))
      : 0;
    const forageBonus = (baseChance !== null && baseChance > 0 && baseChance < 1)
      ? Math.min(0.30, forageAbility * 0.0015)
      : 0;
    const chance = (baseChance === null)
      ? null
      : (baseChance <= 0
        ? 0
        : (baseChance >= 1
          ? 1
          : Math.max(0, Math.min(0.95, baseChance + bestChanceAdd + forageBonus))));

    let dailyLimit = null;
    if (key === 'sea_fishing') {
      dailyLimit = Number.isFinite(Number(CONST.FISHING_DAILY_CATCH_LIMIT)) ? Number(CONST.FISHING_DAILY_CATCH_LIMIT) : 1;
    } else if (rule && Number.isFinite(Number(rule.dailyLimit))) {
      dailyLimit = Number(rule.dailyLimit);
    } else if (spec && spec.searchAround && Number.isFinite(Number(spec.searchAround.dailyLimit))) {
      dailyLimit = Number(spec.searchAround.dailyLimit);
    } else if (spec && spec.observe && Number.isFinite(Number(spec.observe.dailyLimit))) {
      dailyLimit = Number(spec.observe.dailyLimit);
    }

    let dailyAttemptLimit = null;
    if (key === 'sea_fishing') {
      dailyAttemptLimit = Number.isFinite(Number(CONST.FISHING_DAILY_ATTEMPT_LIMIT)) ? Number(CONST.FISHING_DAILY_ATTEMPT_LIMIT) : 4;
    } else if (rule && Number.isFinite(Number(rule.dailyAttemptLimit))) {
      dailyAttemptLimit = Number(rule.dailyAttemptLimit);
    }

    return {
      targetKey: key,
      canRun,
      requiresTool,
      requiredTags,
      matchedTool,
      matchedToolId,
      matchedToolName,
      qty,
      chance,
      dailyLimit,
      dailyAttemptLimit
    };
  }

  function hasHarvestRequiredTool(spec) {
    if (!spec || !spec.harvest) return true;
    const key = String(spec.typeId || '');
    return Boolean(resolveGatherRule(key, { spec }).canRun);
  }

  function isNatureReachFailedKnownWithoutTool(obj, spec) {
    if (!obj || !spec || !spec.harvest) return false;
    const stk = Math.max(0, Math.floor(Number(obj.stockCount) || 0));
    if (stk <= 0) return false;
    const key = String(spec.typeId || obj.typeId || '');
    const gather = resolveGatherRule(key, { spec });
    if (!gather.requiresTool) return false;
    return isNatureReachFailed(obj) && !gather.canRun;
  }

  // 自然物向けの共通視線判定（高さ2以上の木は対象自身の幹を自己遮蔽せず、上段も見上げられる）
  function hasLineOfSightToNature(pos, eyeY, obj, stats) {
    const VW = window.VoxelWorld;
    if (!VW || !pos || !obj) return false;
    const h = Math.max(1, Math.floor(Number(obj.h) || 1));
    const wRank = stats ? stats.wRank : 1;
    if (VW.hasLineOfSight(pos.x, eyeY, pos.z, obj.x, obj.y + 0.5, obj.z, wRank, 1, obj.y, h)) return true;
    if (h >= 2 && VW.hasLineOfSight(pos.x, eyeY, pos.z, obj.x, obj.y + h - 0.5, obj.z, wRank, 1, obj.y, h)) return true;
    return false;
  }

  // カテゴリ共通の視界判定（距離上限は VISION_RANGE のXZ歩数基準、遮蔽は3D視線判定へ統一）
  function isTargetInVision(pos, eyeY, target, stats, kind) {
    const VW = window.VoxelWorld;
    if (!VW || !pos || !target) return false;
    const wRank = stats ? stats.wRank : 1;
    const hRank = stats ? stats.hRank : 1;
    const maxRange = getEffectiveVisionRange(kind);

    if (kind === 'building' || kind === 'spring') {
      const targetW = target.wRank || 1;
      const dist = getStepDistXZ(pos.x, pos.z, wRank, target.x, target.z, targetW);
      if (dist > maxRange) return false;
      const ty = Number.isFinite(target.floorY) ? target.floorY : (Number.isFinite(target.y) ? target.y : (target.baseY || 0));
      if (dist <= 1 && Math.abs(pos.y - ty) <= hRank + 2) return true;
      const eyeTargetY = Number.isFinite(target.eyeTargetY) ? target.eyeTargetY : (ty + 0.6);
      return VW.hasLineOfSight(pos.x, eyeY, pos.z, target.x, eyeTargetY, target.z, wRank, targetW);
    }

    if (kind === 'chest') {
      const dist = getStepDistXZ(pos.x, pos.z, wRank, target.x, target.z, 1);
      if (dist > maxRange) return false;
      if (isWithinChestOneCell(pos.x, pos.y, pos.z, target)) return true;
      return VW.hasLineOfSight(pos.x, eyeY, pos.z, target.x, target.y + 0.5, target.z, wRank, 1);
    }

    if (kind === 'sign') {
      const dist = getStepDistXZ(pos.x, pos.z, wRank, target.x, target.z, 1);
      if (dist > maxRange) return false;
      if (dist <= 1 && Math.abs(target.y - pos.y) <= hRank) return true;
      return VW.hasLineOfSight(pos.x, eyeY, pos.z, target.x, target.y + 0.6, target.z, wRank, 1);
    }

    if (kind === 'nature') {
      const dist = getStepDistXZ(pos.x, pos.z, wRank, target.x, target.z, 1);
      if (dist > maxRange) return false;
      if (dist <= 1 && Math.round(target.y) === Math.round(pos.y)) return true;
      return hasLineOfSightToNature(pos, eyeY, target, stats);
    }

    if (kind === 'structure') {
      const dist = getStepDistXZ(pos.x, pos.z, wRank, target.x, target.z, 1);
      if (dist > maxRange) return false;
      if (dist <= 1 && Math.round(target.y) === Math.round(pos.y)) return true;
      return VW.hasLineOfSight(pos.x, eyeY, pos.z, target.x, target.y + 0.5, target.z, wRank, 1);
    }

    if (kind === 'item' || kind === 'entity') {
      const dist = getStepDistXZ(pos.x, pos.z, wRank, target.x, target.z, 1);
      if (dist > maxRange) return false;
      if (dist <= 1 && Math.abs(target.y - pos.y) <= hRank + 1) return true;
      return VW.hasLineOfSight(pos.x, eyeY, pos.z, target.x, target.y + 0.8, target.z, wRank, 1);
    }

    if (kind === 'sea') {
      const dist = getStepDistXZ(pos.x, pos.z, wRank, target.x, target.z, 1);
      if (dist > maxRange) return false;
      const sy = Number.isFinite(target.y) ? target.y : (VW.CONST.SEA_SURFACE_Y + 1);
      return VW.hasLineOfSight(pos.x, eyeY, pos.z, target.x, sy, target.z, wRank, 1);
    }

    return false;
  }

  function syncPlantGrowthForDay(obj, ctx = null) {
    const VW = window.VoxelWorld;
    if (!VW || !obj || typeof obj !== 'object') return obj;
    const typeId = String(obj.typeId || '').trim().toLowerCase();
    const spec = (typeof VW.getNatureSpec === 'function') ? VW.getNatureSpec(obj) : null;
    const hasExplicitStage = (obj.growthStage !== undefined && obj.growthStage !== null && obj.growthStage !== '' && Number.isFinite(Number(obj.growthStage)));
    const isPlant = PLANT_NATURE_TYPE_IDS.includes(typeId) || Boolean(spec && spec.harvest) || hasExplicitStage;
    if (!isPlant) return obj;

    const o = (ctx && typeof ctx === 'object') ? ctx : {};
    const calNow = getCurrentCalendarSafe();
    const today = (o.day !== undefined && o.day !== null && Number.isFinite(Number(o.day)))
      ? Math.max(1, Math.floor(Number(o.day)))
      : calNow.day;
    let month = calNow.month;
    let year = calNow.year;
    if (o.month !== undefined && o.month !== null && Number.isFinite(Number(o.month))) {
      month = Math.max(1, Math.min(12, Math.floor(Number(o.month))));
    } else if (o.day !== undefined && o.day !== null && Number.isFinite(Number(o.day)) && typeof getCalendarInfo === 'function') {
      const c = getCalendarInfo(today, 0);
      if (c && Number.isFinite(c.month)) month = c.month;
      if (c && Number.isFinite(c.year)) year = c.year;
    }
    const deltaDays = (o.deltaDays !== undefined && o.deltaDays !== null && Number.isFinite(Number(o.deltaDays)))
      ? Math.max(1, Math.floor(Number(o.deltaDays)))
      : 1;
    const isDailyUpdate = Boolean(o.isDailyUpdate);
    const weatherKey = (typeof o.weatherKey === 'string' && o.weatherKey.trim())
      ? o.weatherKey.trim().toLowerCase()
      : ((typeof window !== 'undefined' && typeof window.getWeatherKey === 'function') ? window.getWeatherKey() : 'sunny');

    // 冪等性ガード：同日に複数回の日跨ぎ更新が呼ばれても成長・雨ボーナスを二重発火させない
    const alreadySyncedToday = isDailyUpdate && Number.isFinite(Number(obj.lastGrowthSyncDay)) && Number(obj.lastGrowthSyncDay) >= today;
    const canAdvanceDaily = isDailyUpdate && !alreadySyncedToday;
    // 天気連動（プラス方向のみ）：雨の日の日跨ぎは成長進行が +1日 ぶん早まる
    const rainBonusDays = (canAdvanceDaily && weatherKey === 'rain') ? 1 : 0;
    const effectiveDelta = canAdvanceDaily ? (deltaDays + rainBonusDays) : 0;

    let curStage = hasExplicitStage
      ? Math.max(1, Math.min(5, Math.floor(Number(obj.growthStage))))
      : 0;
    if (curStage === 1) {
      obj.seedlingTrack = true;
    }

    // 1. 段階1（種・芽）起点の統一成長レール（1 → 2 → 3 → 4 → 5）
    if (obj.seedlingTrack && curStage >= 1 && curStage < 5) {
      let prog = Math.max(0, Math.floor(Number(obj.growthProgressDays) || 0)) + effectiveDelta;
      while (prog >= 1 && curStage < 5) {
        curStage += 1;
        prog -= 1;
      }
      obj.growthStage = curStage;
      obj.growthProgressDays = (curStage >= 5) ? 0 : prog;
      if (spec && spec.harvest) {
        const normalQty = Math.max(1, Math.floor(Number(spec.harvest.normalQty) || 1));
        if (curStage >= 5) {
          obj.stockCount = Math.max(normalQty, Math.floor(Number(obj.stockCount) || 0));
          obj.lastRestockDay = today;
          delete obj.seedlingTrack;
        } else if (curStage === 4) {
          obj.stockCount = Math.max(1, Math.floor(Number(obj.stockCount) || 0));
        } else {
          obj.stockCount = 0;
        }
      } else if (curStage >= 5) {
        delete obj.seedlingTrack;
      }
      if (canAdvanceDaily) obj.lastGrowthSyncDay = today;
      return obj;
    }

    // 2. 既存果樹（りんご・ヤシ）：stockCount と growthStage を単一窓口で完全同期
    if (spec && spec.harvest) {
      const harv = spec.harvest;
      const boostMonths = Array.isArray(harv.boostMonths) ? harv.boostMonths : [];
      const inBoost = boostMonths.includes(month);
      const normalQty = Math.max(1, Math.floor(Number(harv.normalQty) || 1));
      const boostQty = Math.max(normalQty, Math.floor(Number(harv.boostQty) || normalQty));
      const interval = Math.max(1, Math.floor(Number(harv.normalIntervalDays) || 5));

      if (inBoost) {
        const monthKey = `${year}-${month}`;
        if (obj.lastBoostMonthKey !== monthKey) {
          obj.stockCount = boostQty;
          obj.lastBoostMonthKey = monthKey;
          obj.lastRestockDay = today;
          obj.growthStage = 5;
          obj.growthProgressDays = 0;
          if (canAdvanceDaily) obj.lastGrowthSyncDay = today;
          return obj;
        }
      } else if (obj.lastBoostMonthKey) {
        obj.lastBoostMonthKey = '';
        if (obj.stockCount > normalQty) obj.stockCount = normalQty;
      }

      const maxStock = inBoost ? boostQty : normalQty;
      const stockNow = Math.max(0, Math.floor(Number(obj.stockCount) || 0));
      if (stockNow > 0) {
        obj.stockCount = stockNow;
        obj.growthStage = (stockNow >= maxStock) ? 5 : 4;
        obj.growthProgressDays = 0;
        if (canAdvanceDaily) obj.lastGrowthSyncDay = today;
        return obj;
      }

      // 実が0のとき：2(若葉) → 3(成長) → 5(完熟・実復活) へ進行
      const prevProg = Math.max(0, Math.floor(Number(obj.growthProgressDays) || 0));
      const refDay = Math.max(Number(obj.lastRestockDay) || 1, Number(obj.lastHarvestDay) || 0);
      const calendarElapsed = Math.max(0, today - refDay);
      const nextProg = canAdvanceDaily
        ? Math.max(calendarElapsed, prevProg + effectiveDelta)
        : Math.max(calendarElapsed, prevProg);

      if (nextProg >= interval) {
        obj.stockCount = normalQty;
        obj.lastRestockDay = today;
        obj.growthStage = 5;
        obj.growthProgressDays = 0;
      } else {
        obj.stockCount = 0;
        obj.growthProgressDays = nextProg;
        obj.growthStage = (nextProg / interval >= 0.5) ? 3 : 2;
      }
      if (canAdvanceDaily) obj.lastGrowthSyncDay = today;
      return obj;
    }

    // 3. 既存非果樹植物（桜・野花・杉）の季節同期
    if (typeId === 'sakura_tree') {
      obj.growthStage = (month >= 3 && month <= 5) ? 5 : 3;
      obj.growthProgressDays = 0;
    } else if (typeId === 'wildflower_patch') {
      obj.growthStage = (month >= 3 && month <= 11) ? 4 : 2;
      obj.growthProgressDays = 0;
    } else if (typeId === 'cedar_tree') {
      obj.growthStage = 3;
      obj.growthProgressDays = 0;
    }
    if (canAdvanceDaily) obj.lastGrowthSyncDay = today;
    return obj;
  }

  // 互換ラッパー：既存呼び出しを単一窓口 syncPlantGrowthForDay へ集約
  function syncNatureObjectStock(obj, ctx = null) {
    return syncPlantGrowthForDay(obj, ctx);
  }

  function syncAllNatureObjects(ctx = null) {
    const VW = window.VoxelWorld;
    if (!VW || typeof VW.getNatureObjects !== 'function') return [];
    const list = VW.getNatureObjects();
    list.forEach(obj => syncPlantGrowthForDay(obj, ctx));
    return list;
  }

  function isGroundSearchIntent(rawTarget) {
    const raw = String(rawTarget || '').trim();
    if (!raw || raw === 'なし') return false;
    const low = raw.toLowerCase();
    return raw.includes('周囲') || raw.includes('周り') || raw.includes('まわり')
      || raw.includes('地面') || raw.includes('足元') || raw.includes('下')
      || raw.includes('枝') || raw.includes('石') || raw.includes('探')
      || low.includes('ground') || low.includes('around') || low.includes('search')
      || low.includes('branch') || low.includes('stone');
  }

  function isDirectTreeObserveIntent(rawTarget, obj) {
    const raw = String(rawTarget || '').trim();
    if (!raw || raw === 'なし') return false;
    if (isGroundSearchIntent(raw)) return false;
    const low = raw.toLowerCase();
    const code = (obj && obj.code) ? String(obj.code).toUpperCase() : '';
    if (code && raw.toUpperCase().includes(code)) return true;
    return raw.includes('観察') || raw.includes('見る') || raw.includes('眺め')
      || raw.includes('桜') || raw.includes('さくら') || raw.includes('花')
      || raw.includes('杉') || raw.includes('すぎ') || raw.includes('木') || raw.includes('幹')
      || low.includes('observe') || low.includes('watch') || low.includes('sakura') || low.includes('cedar');
  }

  function recordNatureSpatialMemory(obj, actionType = 'interact') {
    const VW = window.VoxelWorld;
    if (!VW || !obj) return;
    recordSpatialPlace({
      key: `nature:${obj.id}`,
      kind: 'nature',
      id: obj.id,
      code: obj.code || '',
      name: obj.name || '自然物',
      label: VW.formatNatureLabel(obj, true),
      x: obj.x,
      y: obj.y,
      z: obj.z,
      anchorX: obj.x,
      anchorY: obj.y,
      anchorZ: obj.z,
      actionType
    });
  }

  function grantNatureItemToRobot(itemId, pos, qty = 1) {
    const VW = window.VoxelWorld;
    const added = addBagItem(itemId, qty);
    if (added >= qty) return { bagged: added, dropped: 0 };
    const rem = qty - added;
    if (VW && pos && !AE.state.inWater && VW.isLandXZ(pos.x, pos.z)) {
      const meta = getItemExpiryDays(itemId) > 0 ? { obtainedDay: getCurrentGameDaySafe() } : null;
      VW.addItem(itemId, pos.x, pos.y, pos.z, rem, meta);
      return { bagged: added, dropped: rem };
    }
    return { bagged: added, dropped: 0 };
  }

  // --- 釣り竿の自動合成（枝・繊維・石が1つずつ揃い、釣り竿未所持のとき消費して1本作成） ---
  function canAutoCraftFishingRod() {
    if (countBagItem('fishing_rod') > 0) return false;
    return countBagItem('branch') >= 1 && countBagItem('fiber') >= 1 && countBagItem('stone') >= 1;
  }

  function tryAutoCraftFishingRod() {
    if (CONST.AUTO_CRAFT_FISHING_ROD_ENABLED === false) return { crafted: false, firstCraft: false };
    if (!canAutoCraftFishingRod()) return { crafted: false, firstCraft: false };
    removeBagItem('branch', 1);
    removeBagItem('fiber', 1);
    removeBagItem('stone', 1);
    const added = addBagItem('fishing_rod', 1);
    if (added <= 0) {
      // 万一持ち物枠が満杯で入らない場合は素材を戻して安全中止
      addBagItem('branch', 1);
      addBagItem('fiber', 1);
      addBagItem('stone', 1);
      return { crafted: false, firstCraft: false };
    }
    markKindRecognized('item:fishing_rod');
    const firstCraft = consumeFirstSuccessReaction('rule', 'craft:fishing_rod');
    return {
      crafted: true,
      firstCraft,
      itemId: 'fishing_rod',
      itemLabel: formatItemName('fishing_rod', true),
      itemShort: formatItemName('fishing_rod', false)
    };
  }

  function applyAutoCraftNoteToResult(res, craftInfo) {
    if (!res || !craftInfo || !craftInfo.crafted) return res;
    const craftLabel = craftInfo.itemLabel || '[I17]釣り竿';
    res.craftedItemId = craftInfo.itemId || 'fishing_rod';
    if (craftInfo.firstCraft) {
      res.firstSuccessReaction = true;
      res.motionHint = 'joy';
    }
    res.actionLabel = `${res.actionLabel || ''} → 🎣${craftLabel}完成！`;
    res.physicalResult = `${res.physicalResult || ''}。持ち物の枝・繊維・石が揃って、${craftLabel}ができた！`;
    res.importantMemo = '枝・繊維・石が1つずつ揃うと釣り竿ができる';
    res.outcomeMemo = `成功：枝・繊維・石から${craftLabel}を作った`;
    return res;
  }

  // --- 海辺での魚釣り（既存interactで完結・ネタバレゼロ・1日1匹＆最大4回試行） ---
  function normalizeFishingDaily(raw, fallbackDay = 1) {
    const defDay = Math.max(1, Math.floor(Number(fallbackDay) || 1));
    if (!raw || typeof raw !== 'object') return { day: defDay, caught: 0, attempts: 0 };
    return {
      day: Math.max(1, Math.floor(Number(raw.day) || defDay)),
      caught: Math.max(0, Math.floor(Number(raw.caught) || 0)),
      attempts: Math.max(0, Math.floor(Number(raw.attempts) || 0))
    };
  }

  function getFishingDailyState(today = getCurrentGameDaySafe()) {
    const dayNow = Math.max(1, Math.floor(Number(today) || 1));
    if (!AE.state.fishingDaily || typeof AE.state.fishingDaily !== 'object') {
      AE.state.fishingDaily = { day: dayNow, caught: 0, attempts: 0 };
    } else {
      AE.state.fishingDaily = normalizeFishingDaily(AE.state.fishingDaily, dayNow);
    }
    if (AE.state.fishingDaily.day !== dayNow) {
      AE.state.fishingDaily = { day: dayNow, caught: 0, attempts: 0 };
    }
    return AE.state.fishingDaily;
  }

  function findAdjacentSeaDirs(pos, baseRotY = null) {
    const VW = window.VoxelWorld;
    if (!VW || !pos || AE.state.inWater || AE.state.carriedChest) return [];
    const insideBld = VW.getBuildingAt(pos.x, pos.y, pos.z);
    if (insideBld) return [];
    if (pos.y < VW.CONST.SEA_SURFACE_Y || pos.y > 2) return [];
    const rotUse = Number.isFinite(baseRotY)
      ? snapRotTo8Dir(baseRotY)
      : snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const list = [];
    for (let i = 0; i < HORIZ_WORLD_DIRS_8.length; i++) {
      const d = HORIZ_WORLD_DIRS_8[i];
      const tx = pos.x + d.dx;
      const tz = pos.z + d.dz;
      if (VW.isSeaXZ(tx, tz)) {
        const rel = worldVecToRelativeDir(d.dx, d.dz, rotUse);
        list.push({ dx: d.dx, dz: d.dz, tx, tz, rel, rot: snapRotTo8Dir(Math.atan2(d.dx, d.dz)) });
      }
    }
    return list;
  }

  function canFishAtPos(pos, today = getCurrentGameDaySafe()) {
    const fishRule = resolveGatherRule('sea_fishing');
    if (!fishRule.canRun) return false;
    const seaDirs = findAdjacentSeaDirs(pos);
    if (!seaDirs.length) return false;
    const daily = getFishingDailyState(today);
    const maxCatch = Number.isFinite(Number(fishRule.dailyLimit)) ? Number(fishRule.dailyLimit) : CONST.FISHING_DAILY_CATCH_LIMIT;
    const maxAttempt = Number.isFinite(Number(fishRule.dailyAttemptLimit)) ? Number(fishRule.dailyAttemptLimit) : CONST.FISHING_DAILY_ATTEMPT_LIMIT;
    return daily.caught < maxCatch && daily.attempts < maxAttempt;
  }

  function isFishingIntent(rawTarget) {
    const raw = String(rawTarget || '').trim();
    if (!raw || raw === 'なし') return false;
    const low = raw.toLowerCase();
    return raw.includes('釣り') || raw.includes('つり') || raw.includes('釣竿') || raw.includes('さお')
      || raw.includes('魚') || raw.includes('さかな') || raw.includes('海')
      || raw.toUpperCase().includes('I17') || low.includes('fish') || low.includes('rod') || low.includes('sea');
  }

  function getDailyGatherCount(kind, today = getCurrentGameDaySafe()) {
    const key = String(kind || '').trim();
    if (!key || !AE.state) return 0;
    if (!AE.state.dailyGatherCounts || typeof AE.state.dailyGatherCounts !== 'object') {
      AE.state.dailyGatherCounts = {};
    }
    const rec = AE.state.dailyGatherCounts[key];
    if (!rec || Number(rec.day) !== Number(today)) return 0;
    return Math.max(0, Math.floor(Number(rec.count) || 0));
  }

  function incrementDailyGatherCount(kind, today = getCurrentGameDaySafe(), delta = 1) {
    const key = String(kind || '').trim();
    if (!key || !AE.state) return 0;
    if (!AE.state.dailyGatherCounts || typeof AE.state.dailyGatherCounts !== 'object') {
      AE.state.dailyGatherCounts = {};
    }
    const cur = getDailyGatherCount(key, today);
    const next = Math.max(0, cur + Math.max(1, Math.floor(Number(delta) || 1)));
    AE.state.dailyGatherCounts[key] = { day: Number(today), count: next };
    return next;
  }

  function canGatherGrassHere(pos = getRobotPos(), today = getCurrentGameDaySafe()) {
    const VW = window.VoxelWorld;
    if (!VW || !AE.state || !pos) return false;
    if (AE.state.inWater || AE.state.carriedChest) return false;
    if (Number(AE.state.sleepTurnsLeft) > 0) return false;
    const insideBld = (typeof VW.getBuildingAt === 'function') ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld) return false;
    if (!VW.isLandXZ(pos.x, pos.z)) return false;
    if (!VW.inBounds(pos.x, pos.y - 1, pos.z)) return false;
    if (VW.get(pos.x, pos.y - 1, pos.z) !== VW.CONST.BLOCK.GRASS_TOP) return false;
    const rule = resolveGatherRule('grass_gather');
    const limit = Number.isFinite(Number(rule.dailyLimit)) ? Number(rule.dailyLimit) : 3;
    return getDailyGatherCount('grass_gather', today) < limit;
  }

  function canSearchBeachHere(pos = getRobotPos(), today = getCurrentGameDaySafe()) {
    const VW = window.VoxelWorld;
    if (!VW || !AE.state || !pos) return false;
    if (AE.state.inWater || AE.state.carriedChest) return false;
    if (Number(AE.state.sleepTurnsLeft) > 0) return false;
    const insideBld = (typeof VW.getBuildingAt === 'function') ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld) return false;
    const seaDirs = findAdjacentSeaDirs(pos);
    if (!seaDirs.length) return false;
    const rule = resolveGatherRule('beach_search');
    const limit = Number.isFinite(Number(rule.dailyLimit)) ? Number(rule.dailyLimit) : 1;
    return getDailyGatherCount('beach_search', today) < limit;
  }

  function isNearWaterForClay(pos = getRobotPos()) {
    const VW = window.VoxelWorld;
    if (!VW || !pos) return false;
    const px = Math.round(pos.x), pz = Math.round(pos.z);
    // 湧き水から2マス以内
    if (typeof VW.getPlacedSprings === 'function') {
      const springs = VW.getPlacedSprings();
      for (let i = 0; i < springs.length; i++) {
        const sp = springs[i];
        if (!sp) continue;
        if (Math.max(Math.abs(px - Math.round(sp.x)), Math.abs(pz - Math.round(sp.z))) <= 2) {
          return true;
        }
      }
    }
    // 海から2マス以内
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        if (dx === 0 && dz === 0) continue;
        if (VW.isSeaXZ(px + dx, pz + dz)) return true;
      }
    }
    return false;
  }

  function canCutTreeWithTool(obj, spec, today = getCurrentGameDaySafe()) {
    if (!obj || !spec || !spec.cutWood) return false;
    if (Number(obj.lastCutDay) === Number(today)) return false;
    const cutRule = resolveGatherRule('tree_cut', { spec });
    return Boolean(cutRule && cutRule.canRun);
  }

  function isTreeCutIntent(rawTarget) {
    const raw = String(rawTarget || '').trim();
    if (!raw || raw === 'なし') return false;
    const low = raw.toLowerCase();
    return /切|き|削|けず|伐|ばつ|丸太|まるた|cut|chop|wood/i.test(raw)
      && !raw.includes('流木') && !low.includes('driftwood');
  }

  function isBeachSearchIntent(rawTarget, dir) {
    const raw = String(rawTarget || '').trim();
    const low = raw.toLowerCase();
    const hasFishingWord = raw.includes('釣り') || raw.includes('つり') || raw.includes('釣竿') || raw.includes('さお')
      || raw.includes('魚') || raw.includes('さかな') || low.includes('fish') || low.includes('rod');
    if (hasFishingWord) return false;
    if (dir && dir.rel === '下') return true;
    return /波打ち際|砂浜|周囲|地面|足元|流木|beach|driftwood/i.test(raw);
  }

  function runBeachSearchInteract(pos, today = getCurrentGameDaySafe()) {
    const rule = resolveGatherRule('beach_search');
    const limit = Number.isFinite(Number(rule.dailyLimit)) ? Number(rule.dailyLimit) : 1;
    if (getDailyGatherCount('beach_search', today) >= limit) {
      saveState();
      return {
        ok: true,
        motionHint: 'look',
        actionLabel: '🏖️ 海辺の波打ち際を調べた（本日分取得済）',
        physicalResult: '海辺の波打ち際をよく調べたが、今日はもうめぼしいものは見当たらなかった'
      };
    }
    const randVal = (typeof AE._debugRandomOverride === 'function')
      ? Number(AE._debugRandomOverride())
      : Math.random();
    const chance = (rule.chance !== null && Number.isFinite(Number(rule.chance))) ? Number(rule.chance) : 0.5;
    if (randVal < chance) {
      incrementDailyGatherCount('beach_search', today, 1);
      const qty = Math.max(1, rule.qty || 1);
      const grant = grantNatureItemToRobot('driftwood', pos, qty);
      markKindRecognized('item:driftwood');
      const itemLabel = formatItemName('driftwood', true);
      const itemShort = formatItemName('driftwood', false);
      const dropNote = grant.dropped > 0 ? '（持ち物がいっぱいで足元に置かれた）' : '';
      const firstRule = consumeFirstSuccessReaction('rule', 'beach_search');
      const craftInfo = tryAutoCraftFishingRod();
      saveState();
      return applyAutoCraftNoteToResult({
        ok: true,
        firstSuccessReaction: firstRule,
        motionHint: firstRule ? 'joy' : 'pickup',
        importantMemo: `海辺の波打ち際を調べると${itemShort}が見つかることがある`,
        outcomeMemo: `成功：海辺の波打ち際で${itemLabel}を見つけた`,
        actionLabel: `✨ 海辺の波打ち際で${itemLabel}を見つけた！`,
        physicalResult: `海辺の波打ち際を調べて、${itemLabel}を${qty}個手に入れた${dropNote}`
      }, craftInfo);
    }
    saveState();
    return {
      ok: true,
      motionHint: 'look',
      actionLabel: '🔍 海辺の波打ち際を調べたが見つからなかった',
      physicalResult: '海辺の波打ち際を探ってみたが、いまは何も見つからなかった'
    };
  }

  function runGrassGatherInteract(pos, today = getCurrentGameDaySafe()) {
    if (!canGatherGrassHere(pos, today)) return null;
    const rule = resolveGatherRule('grass_gather');
    incrementDailyGatherCount('grass_gather', today, 1);
    const qty = Math.max(1, rule.qty || 1);
    const grant = grantNatureItemToRobot('grass', pos, qty);
    markKindRecognized('item:grass');
    const itemLabel = formatItemName('grass', true);
    const itemShort = formatItemName('grass', false);
    const dropNote = grant.dropped > 0 ? '（持ち物がいっぱいで足元に置かれた）' : '';
    const firstRule = consumeFirstSuccessReaction('rule', 'grass_gather');
    saveState();
    return {
      ok: true,
      firstSuccessReaction: firstRule,
      motionHint: firstRule ? 'joy' : 'pickup',
      importantMemo: `草地の足元を調べると${itemShort}を摘める`,
      outcomeMemo: `成功：足元の地面から${itemLabel}を摘んだ`,
      actionLabel: `🌿 足元の地面から${itemLabel}を摘んだ！`,
      physicalResult: `足元の草地を調べて、${itemLabel}を${qty}個手に入れた${dropNote}`
    };
  }

  function runSeaFishingInteract(pos, stats, targetRaw, dir, baseRotY) {
    const seaDirs = findAdjacentSeaDirs(pos, baseRotY);
    if (!seaDirs.length) return null;

    const raw = String(targetRaw || '').trim();
    const today = getCurrentGameDaySafe();

    // 波打ち際探索（dir:下 または 波打ち際/砂浜/周囲/地面/足元/流木）は海釣りと分離して実行
    if (isBeachSearchIntent(raw, dir)) {
      return runBeachSearchInteract(pos, today);
    }

    const hasDirSea = Boolean(dir && dir.rel !== 'なし' && dir.dy === 0 && (dir.dx !== 0 || dir.dz !== 0)
      && seaDirs.some(s => s.dx === Math.sign(dir.dx) && s.dz === Math.sign(dir.dz)));
    const matchedSea = hasDirSea
      ? seaDirs.find(s => s.dx === Math.sign(dir.dx) && s.dz === Math.sign(dir.dz))
      : seaDirs[0];
    const fishRule = resolveGatherRule('sea_fishing');
    const hasRod = Boolean(fishRule.canRun);
    const explicitFishing = isFishingIntent(raw);

    if (!hasRod) {
      if (!hasDirSea && !explicitFishing) return null;
      if (typeof ROBOT !== 'undefined' && ROBOT && matchedSea) {
        ROBOT.rotY = matchedSea.rot;
      }
      saveState();
      return {
        ok: false,
        motionHint: 'look',
        actionLabel: '🌊 手だけでは何も捕まえられなかった',
        physicalResult: '海の水面をのぞき込んだが、手だけでは何も捕まえられなかった'
      };
    }

    if (typeof ROBOT !== 'undefined' && ROBOT && matchedSea) {
      ROBOT.rotY = matchedSea.rot;
    }

    const rodName = fishRule.matchedToolName || '釣り竿';
    const maxCatch = Number.isFinite(Number(fishRule.dailyLimit)) ? Number(fishRule.dailyLimit) : CONST.FISHING_DAILY_CATCH_LIMIT;
    const maxAttempt = Number.isFinite(Number(fishRule.dailyAttemptLimit)) ? Number(fishRule.dailyAttemptLimit) : CONST.FISHING_DAILY_ATTEMPT_LIMIT;
    const daily = getFishingDailyState(today);
    if (daily.caught >= maxCatch || daily.attempts >= maxAttempt) {
      saveState();
      return {
        ok: true,
        motionHint: 'look_far',
        actionLabel: '🎣 今日はもう魚がかかりそうになかった',
        physicalResult: `海辺で${rodName}を垂らしたが、今日はもう魚がかかりそうになかった`
      };
    }

    daily.attempts += 1;
    const randVal = (typeof AE._debugRandomOverride === 'function')
      ? Number(AE._debugRandomOverride())
      : Math.random();
    const chance = (fishRule.chance !== null && Number.isFinite(Number(fishRule.chance)))
      ? Number(fishRule.chance)
      : 0.5;

    if (randVal < chance) {
      const catchQty = Math.max(1, fishRule.qty || 1);
      daily.caught += catchQty;
      const grant = grantNatureItemToRobot('fish', pos, catchQty);
      markKindRecognized('item:fish');
      const fishLabel = formatItemName('fish', true);
      const dropNote = grant.dropped > 0 ? '（持ち物がいっぱいで足元に置かれた）' : '';
      const firstToolUse = consumeFirstSuccessReaction('itemUse', fishRule.matchedToolId || 'fishing_rod');
      const firstFishRule = consumeFirstSuccessReaction('rule', 'sea_fishing');
      const firstJoy = firstToolUse || firstFishRule;
      const wearRes = consumeCraftedToolDurability(fishRule.matchedToolId);
      const wearNote = wearRes.note ? `（${wearRes.note}）` : '';
      saveState();
      return {
        ok: true,
        firstSuccessReaction: firstJoy,
        motionHint: firstJoy ? 'joy' : 'fishing',
        toolWear: wearRes.consumed ? wearRes : null,
        importantMemo: `${rodName}を持って海辺で調べると魚が釣れることがある`,
        outcomeMemo: `成功：海辺で${fishLabel}を${catchQty}匹釣った`,
        actionLabel: `🎣 海辺で${fishLabel}を釣った！`,
        physicalResult: `海辺で${rodName}を使って、${fishLabel}を${catchQty}匹釣った${dropNote}${wearNote}`
      };
    }

    const missWearRes = consumeCraftedToolDurability(fishRule.matchedToolId);
    const missWearNote = missWearRes.note ? `（${missWearRes.note}）` : '';
    saveState();
    return {
      ok: true,
      firstSuccessReaction: false,
      motionHint: 'fishing',
      toolWear: missWearRes.consumed ? missWearRes : null,
      actionLabel: '🎣 海辺で釣り糸を垂らしたが釣れなかった',
      physicalResult: `海辺で${rodName}を垂らしてみたが、いまは魚がかからなかった${missWearNote}`
    };
  }

  function runNatureSearchAround(obj, spec, pos, today) {
    const VW = window.VoxelWorld;
    const sa = spec && spec.searchAround;
    if (!sa) return null;
    const lbl = VW.formatNatureLabel(obj, true);
    const groundLabel = sa.groundLabel || `${obj.name}の周囲の地面`;
    markTargetRecognized(`nature:${obj.id}`, `nature:${obj.typeId}`);
    recordNatureSpatialMemory(obj, 'search_around');
    const investRule = resolveNatureRuleNow(obj);

    if (Number(obj.lastSearchSuccessDay) === today) {
      saveState();
      return {
        ok: true,
        motionHint: 'look',
        actionLabel: `🔍 ${groundLabel}を調べた（本日分取得済）`,
        physicalResult: (investRule && investRule.searchLimitText)
          ? fillRuleText(investRule.searchLimitText, { ground: groundLabel })
          : `${groundLabel}をよく調べたが、今日はもうめぼしいものは見当たらなかった`
      };
    }

    const searchRuleKey = obj.typeId === 'sakura_tree'
      ? 'sakura_search'
      : (obj.typeId === 'rock'
        ? 'rock_search'
        : ((spec && spec.category === '木') ? 'tree_search' : `${obj.typeId}_search`));
    const searchRule = resolveGatherRule(searchRuleKey, { spec });
    const randVal = (typeof AE._debugRandomOverride === 'function')
      ? Number(AE._debugRandomOverride())
      : Math.random();
    const chance = (searchRule.chance !== null && Number.isFinite(Number(searchRule.chance)))
      ? Number(searchRule.chance)
      : (Number.isFinite(Number(sa.chance)) ? Number(sa.chance) : 0.5);
    if (randVal < chance) {
      obj.lastSearchSuccessDay = today;
      let pickedItemId = sa.itemId;
      let activeDropPool = Array.isArray(sa.dropPool) ? sa.dropPool : null;
      if (Array.isArray(sa.seasonalItemRules) && sa.seasonalItemRules.length > 0) {
        const curMonth = getCurrentCalendarSafe().month;
        for (let i = 0; i < sa.seasonalItemRules.length; i++) {
          const sr = sa.seasonalItemRules[i];
          if (sr && Array.isArray(sr.months) && sr.months.map(Number).includes(curMonth)) {
            if (sr.itemId) pickedItemId = sr.itemId;
            activeDropPool = Array.isArray(sr.dropPool) ? sr.dropPool : null;
            break;
          }
        }
      }
      if (Array.isArray(activeDropPool) && activeDropPool.length > 0) {
        const poolRand = (typeof AE._debugRandomPoolOverride === 'function')
          ? Number(AE._debugRandomPoolOverride())
          : Math.random();
        let acc = 0;
        const totalWeight = activeDropPool.reduce((sum, e) => sum + Math.max(0, Number(e && e.weight) || 0), 0) || 1;
        const targetW = Math.max(0, Math.min(0.999999, poolRand)) * totalWeight;
        for (let i = 0; i < activeDropPool.length; i++) {
          const entry = activeDropPool[i];
          acc += Math.max(0, Number(entry && entry.weight) || 0);
          if (targetW < acc && entry && entry.itemId) {
            pickedItemId = entry.itemId;
            break;
          }
        }
      }
      const grantQty = Math.max(1, searchRule.qty || 1);
      const grant = grantNatureItemToRobot(pickedItemId, pos, grantQty);
      markKindRecognized(`item:${pickedItemId}`);
      const itemLabel = formatItemName(pickedItemId, true);
      const itemShort = formatItemName(pickedItemId, false);
      const dropNote = grant.dropped > 0 ? '（持ち物がいっぱいで足元に置かれた）' : '';
      const firstRule = consumeFirstSuccessReaction('rule', `nature_search:${obj.typeId}:${pickedItemId}`);
      const craftInfo = tryAutoCraftFishingRod();
      saveState();
      return applyAutoCraftNoteToResult({
        ok: true,
        firstSuccessReaction: firstRule,
        motionHint: firstRule ? 'joy' : 'pickup',
        importantMemo: `${lbl}の周囲の地面を調べると${itemShort}が見つかることがある`,
        outcomeMemo: `成功：${groundLabel}で${itemLabel}を見つけた`,
        actionLabel: `✨ ${groundLabel}で${itemLabel}を見つけた！`,
        physicalResult: ((investRule && investRule.searchFoundText)
          ? fillRuleText(investRule.searchFoundText, { ground: groundLabel, item: itemLabel })
          : `${groundLabel}を調べて、${itemLabel}を${grantQty}個手に入れた`) + dropNote
      }, craftInfo);
    }

    saveState();
    return {
      ok: true,
      motionHint: 'look',
      actionLabel: `🔍 ${groundLabel}を調べたが見つからなかった`,
      physicalResult: (investRule && investRule.searchNotFoundText)
        ? fillRuleText(investRule.searchNotFoundText, { ground: groundLabel })
        : `${groundLabel}を探してみたが、いまは何も見つからなかった`
    };
  }

  function runNatureInteract(pos, stats, targetRaw, dir, baseRotY, lifeObj) {
    const VW = window.VoxelWorld;
    if (!VW || AE.state.inWater || typeof VW.findAdjacentNatureObjects8 !== 'function') return null;
    syncAllNatureObjects();
    const adjList = VW.findAdjacentNatureObjects8(pos.x, pos.y, pos.z);
    if (!adjList.length) return null;

    const raw = String(targetRaw || '').trim();
    const cal = getCurrentCalendarSafe();
    const today = cal.day;

    // 1. 方向指定されているセルに自然オブジェクトがあるか確認
    let dirObj = null;
    if (dir && dir.rel !== 'なし' && dir.dy === 0 && (dir.dx !== 0 || dir.dz !== 0)) {
      const tx = pos.x + dir.dx;
      const tz = pos.z + dir.dz;
      dirObj = adjList.find(o => o.x === tx && o.z === tz) || null;
    }

    // 2. target指定で一致する隣接自然オブジェクトを確認
    const targetObjAll = (typeof VW.findNatureObjectByTarget === 'function') ? VW.findNatureObjectByTarget(raw) : null;
    const targetAdjObj = targetObjAll ? (adjList.find(o => o.id === targetObjAll.id) || null) : null;

    // 2-B. 木の切り出し（tree_cut：TOOL_TAGS.CUT 必須・木本体は消滅させない・1日1個上限）
    if (isTreeCutIntent(raw)) {
      const cutTarget = targetAdjObj || dirObj || adjList.find(o => {
        const sp = VW.getNatureSpec(o);
        return Boolean(sp && sp.cutWood);
      }) || null;
      if (cutTarget) {
        const cutSpec = VW.getNatureSpec(cutTarget);
        if (cutSpec && cutSpec.cutWood) {
          if (typeof ROBOT !== 'undefined' && ROBOT) {
            ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, cutTarget.x, cutTarget.z, 1));
          }
          const cutLbl = VW.formatNatureLabel(cutTarget, true);
          const cutRule = resolveGatherRule('tree_cut', { spec: cutSpec });
          if (!cutRule.canRun) {
            saveState();
            return {
              ok: false,
              motionHint: 'look',
              actionLabel: `🌲 ${cutLbl}からは素手で切り出せなかった`,
              physicalResult: `${cutLbl}は硬くてそのままでは切り出せなかった`
            };
          }
          if (Number(cutTarget.lastCutDay) === today) {
            saveState();
            return {
              ok: true,
              motionHint: 'look',
              actionLabel: `🌲 ${cutLbl}を確かめた（本日切り出し済）`,
              physicalResult: `${cutLbl}を確かめたが、今日はもう切り出せそうな部分がなかった`
            };
          }
          cutTarget.lastCutDay = today;
          const cutItemId = cutSpec.cutWood.itemId || 'wood';
          const cutQty = Math.max(1, cutRule.qty || 1);
          const grant = grantNatureItemToRobot(cutItemId, pos, cutQty);
          markKindRecognized(`item:${cutItemId}`);
          const itemLabel = formatItemName(cutItemId, true);
          const itemShort = formatItemName(cutItemId, false);
          const toolName = cutRule.matchedToolName || '道具';
          const dropNote = grant.dropped > 0 ? '（持ち物がいっぱいで足元に置かれた）' : '';
          const firstToolUse = cutRule.matchedToolId ? consumeFirstSuccessReaction('itemUse', cutRule.matchedToolId) : false;
          const firstCutRule = consumeFirstSuccessReaction('rule', 'nature_tree_cut');
          const firstJoy = firstToolUse || firstCutRule;
          const cutWearRes = consumeCraftedToolDurability(cutRule.matchedToolId);
          const cutWearNote = cutWearRes.note ? `（${cutWearRes.note}）` : '';
          saveState();
          return {
            ok: true,
            firstSuccessReaction: firstJoy,
            motionHint: firstJoy ? 'joy' : 'interact',
            toolWear: cutWearRes.consumed ? cutWearRes : null,
            importantMemo: `${toolName}を使って${cutLbl}から${itemShort}を切り出せる`,
            outcomeMemo: `成功：${cutLbl}から${itemLabel}を切り出した`,
            actionLabel: `🪵 ${cutLbl}から${itemLabel}を切り出した！`,
            physicalResult: `${toolName}を使って${cutLbl}から${itemLabel}を${cutQty}個切り出した${dropNote}${cutWearNote}`
          };
        }
      }
    }

    // 3. 周囲1マス探索（全4種の木・岩）の明示判定
    //    ・targetに「周囲/地面/足元/枝/石/葉/探す」等が含まれる
    //    ・または木/岩の隣で dir:下 を指定し、木そのものへの観察ワードが無い
    //    ・または木/岩の隣で、対象以外の空き地面方向を指定し target が空/なし
    const searchEligibleAdj = adjList.filter(o => {
      const sp = VW.getNatureSpec(o);
      return Boolean(sp && sp.searchAround);
    });
    const explicitGroundSearch = isGroundSearchIntent(raw)
      || Boolean(dir && dir.rel === '下' && !isDirectTreeObserveIntent(raw, targetAdjObj || dirObj || adjList[0]));
    const emptyDirGroundSearch = Boolean(
      !raw || raw === 'なし'
    ) && Boolean(dir && dir.rel !== 'なし' && dir.dy === 0 && (dir.dx !== 0 || dir.dz !== 0) && !dirObj);

    if ((explicitGroundSearch || emptyDirGroundSearch) && searchEligibleAdj.length > 0) {
      let chosenSearchObj = null;
      if (targetAdjObj && searchEligibleAdj.some(o => o.id === targetAdjObj.id)) {
        chosenSearchObj = targetAdjObj;
      } else if (raw.includes('石') || raw.includes('岩') || raw.toUpperCase().includes('N5')) {
        chosenSearchObj = searchEligibleAdj.find(o => o.typeId === 'rock') || null;
      } else if (raw.includes('葉') || raw.includes('ヤシ') || raw.toUpperCase().includes('N2')) {
        chosenSearchObj = searchEligibleAdj.find(o => o.typeId === 'palm_tree') || null;
      } else if (raw.includes('枝')) {
        chosenSearchObj = searchEligibleAdj.find(o => {
          const sp = VW.getNatureSpec(o);
          return sp && sp.category === '木';
        }) || null;
      }
      if (!chosenSearchObj) chosenSearchObj = searchEligibleAdj[0];
      const sp = VW.getNatureSpec(chosenSearchObj);
      return runNatureSearchAround(chosenSearchObj, sp, pos, today);
    }

    // 4. オブジェクト本体へのinteract（観察・収穫・岩の探索）
    const chosenObj = targetAdjObj || dirObj || adjList[0];
    if (!chosenObj) return null;
    const spec = VW.getNatureSpec(chosenObj);
    if (!spec) return null;

    if (typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, chosenObj.x, chosenObj.z, 1));
    }
    const lbl = VW.formatNatureLabel(chosenObj, true);
    markTargetRecognized(`nature:${chosenObj.id}`, `nature:${chosenObj.typeId}`);
    recordNatureSpatialMemory(chosenObj, 'interact');
    if (normalizeGoalKey(AE.state.currentGoalTarget) === `nature:${chosenObj.id}`) {
      clearCurrentGoal();
    }

    // 4-A. 岩のように searchAround のみを持つオブジェクトは本体interactでも周囲探索を実行
    if (!spec.harvest && !spec.observe && !spec.hotSpring && spec.searchAround) {
      return runNatureSearchAround(chosenObj, spec, pos, today);
    }

    // 4-A2. 温泉の源泉（年中利用可・1日1回上限・元気+50/充実+50・初回のみjoy/翌日以降はlook_far）
    if (spec.hotSpring) {
      const hsRule = resolveNatureRuleNow(chosenObj);
      if (isHotSpringUsedToday(chosenObj, today)) {
        saveState();
        return {
          ok: true,
          energyGain: 0,
          fulfillmentGain: 0,
          firstSuccessReaction: false,
          motionHint: 'look_far',
          actionLabel: `♨️ ${lbl}の湯気を眺めた（本日温まり済）`,
          physicalResult: (hsRule && hsRule.warmDoneText) || '立ちのぼる湯気とあたたかいお湯のようすをもう一度確かめた（今日はもう十分に温まった）'
        };
      }
      const rec = spec.hotSpring.recovery || { energy: 50, fulfillment: 50 };
      const gainE = Number(rec.energy) || 50;
      const gainF = Number(rec.fulfillment) || 50;
      markHotSpringUsedToday(chosenObj, today);
      const firstRule = consumeFirstSuccessReaction('rule', 'nature_hot_spring');
      saveState();
      return {
        ok: true,
        energyGain: gainE,
        fulfillmentGain: gainF,
        firstSuccessReaction: firstRule,
        motionHint: firstRule ? 'joy' : 'look_far',
        importantMemo: `${lbl}のそばで調べると湯気とお湯のぬくもりで元気と充実が大きく回復する`,
        outcomeMemo: `成功：${lbl}のぬくもりで温まった`,
        actionLabel: `♨️ ${lbl}のぬくもりで温まった（元気・充実+${gainE}）`,
        physicalResult: (hsRule && hsRule.warmResultText)
          ? fillRuleText(hsRule.warmResultText, { gain: gainE })
          : (spec.hotSpring.warmResultText || `あたたかいお湯と湯気にふれて心も体もほっと温まった（元気・充実+${gainE}）`)
      };
    }

    // 4-B. 桜の木（本体へのinteract＝必ず「観察」のみ。枝探しとは完全に分離・満開回復は1日1回上限）
    if (spec.observe && Array.isArray(spec.observe.bloomMonths)) {
      const blooming = spec.observe.bloomMonths.includes(cal.month);
      const skRule = blooming ? resolveNatureRuleNow(chosenObj) : null;
      if (blooming) {
        if (isSakuraBloomRecoveredToday(chosenObj, today)) {
          saveState();
          return {
            ok: true,
            energyGain: 0,
            fulfillmentGain: 0,
            firstSuccessReaction: false,
            motionHint: 'look_far',
            actionLabel: `🌸 ${lbl}を静かに眺めた（本日回復済）`,
            physicalResult: (skRule && skRule.bloomDoneText) || '満開の桜をもう一度静かに眺めた（今日はもう十分に楽しんだ）'
          };
        }
        const rec = spec.observe.recovery || { energy: 50, fulfillment: 50 };
        markSakuraBloomRecoveredToday(chosenObj, today);
        const firstRule = consumeFirstSuccessReaction('rule', 'nature_sakura_bloom');
        saveState();
        return {
          ok: true,
          energyGain: Number(rec.energy) || 50,
          fulfillmentGain: Number(rec.fulfillment) || 50,
          firstSuccessReaction: firstRule,
          motionHint: firstRule ? 'joy' : 'look_far',
          importantMemo: `春の${lbl}のそばで調べて眺めると元気と充実が大きく回復する`,
          outcomeMemo: `成功：満開の${lbl}を観察した`,
          actionLabel: `🌸 ${lbl}を観察した（元気・充実+${Number(rec.energy) || 50}）`,
          physicalResult: (skRule && skRule.bloomResultText)
            ? fillRuleText(skRule.bloomResultText, { gain: Number(rec.energy) || 50 })
            : (spec.observe.bloomResultText || '満開の桜をゆっくり眺めて心が弾んだ（元気・充実+50）')
        };
      }
      saveState();
      return {
        ok: true,
        motionHint: 'look_far',
        actionLabel: `🌳 ${lbl}を観察した（花なし）`,
        physicalResult: spec.observe.nonBloomResultText || 'いまは花は咲いておらず、静かな木のようすを眺めた'
      };
    }

    // 4-C. 杉の木（本体観察で繊維を1日1個まで取得）
    if (spec.observe && spec.observe.dropItemId) {
      const dropId = spec.observe.dropItemId;
      const itemLabel = formatItemName(dropId, true);
      const itemShort = formatItemName(dropId, false);
      if (Number(chosenObj.lastObserveDropDay) === today) {
        saveState();
        return {
          ok: true,
          motionHint: 'look_far',
          actionLabel: `🌲 ${lbl}を観察した（本日分取得済）`,
          physicalResult: spec.observe.limitResultText || `${lbl}を観察したが、今日はもう取れそうな${itemShort}がなかった`
        };
      }
      chosenObj.lastObserveDropDay = today;
      const observeRuleKey = chosenObj.typeId === 'cedar_tree' ? 'cedar_observe' : `${chosenObj.typeId}_observe`;
      const observeRule = resolveGatherRule(observeRuleKey, { spec });
      const observeQty = Math.max(1, observeRule.qty || 1);
      const grant = grantNatureItemToRobot(dropId, pos, observeQty);
      const dropNote = grant.dropped > 0 ? '（持ち物がいっぱいで足元に置かれた）' : '';
      const firstRule = consumeFirstSuccessReaction('rule', `nature_observe:${chosenObj.typeId}`);
      const craftInfo = tryAutoCraftFishingRod();
      saveState();
      return applyAutoCraftNoteToResult({
        ok: true,
        firstSuccessReaction: firstRule,
        motionHint: firstRule ? 'joy' : 'pickup',
        importantMemo: `${lbl}のそばで幹を調べると${itemShort}が手に入る`,
        outcomeMemo: `成功：${lbl}から${itemLabel}を得た`,
        actionLabel: `🌲 ${lbl}から${itemLabel}を手に入れた！`,
        physicalResult: `${spec.observe.dropResultText || `${lbl}を観察して${itemLabel}を手に入れた`}${dropNote}`
      }, craftInfo);
    }

    // 4-D. 収穫系（りんごの木・ヤシの木・将来の果樹）
    if (spec.harvest) {
      const harv = spec.harvest;
      const stockNow = Math.max(0, Math.floor(Number(chosenObj.stockCount) || 0));
      if (stockNow <= 0) {
        saveState();
        return {
          ok: false,
          motionHint: 'look_far',
          actionLabel: `${chosenObj.icon || '🌳'} ${lbl}にはまだ実がなかった`,
          physicalResult: `${lbl}を見上げて確かめたが、まだ実がなっていなかった`
        };
      }
      const harvRule = resolveGatherRule(chosenObj.typeId || '', { spec });
      const usedToolId = harvRule.matchedToolId || '';
      const usedToolName = harvRule.matchedToolName || (usedToolId ? formatItemName(usedToolId, false) : '');
      if (!harvRule.canRun) {
        markNatureReachFailed(chosenObj);
        saveState();
        return {
          ok: false,
          motionHint: 'look_far',
          actionLabel: `${chosenObj.icon || '🌴'} ${lbl}は高くて手が届かなかった`,
          physicalResult: harv.requiredFailText || '高いところに実があって手が届かなかった'
        };
      }
      const harvestQty = Math.min(stockNow, Math.max(1, harvRule.qty || 1));
      chosenObj.stockCount = Math.max(0, stockNow - harvestQty);
      chosenObj.lastHarvestDay = today;
      chosenObj.growthStage = chosenObj.stockCount > 0 ? 4 : 2;
      chosenObj.growthProgressDays = 0;
      const grant = grantNatureItemToRobot(harv.itemId, pos, harvestQty);
      const itemLabel = formatItemName(harv.itemId, true);
      const itemShort = formatItemName(harv.itemId, false);
      const dropNote = grant.dropped > 0 ? '（持ち物がいっぱいで足元に置かれた）' : '';
      const toolNote = usedToolName ? `${usedToolName}を使って` : '';
      const remNote = chosenObj.stockCount > 0 ? `（木に残り${chosenObj.stockCount}個）` : '';
      const firstToolUse = usedToolId ? consumeFirstSuccessReaction('itemUse', usedToolId) : false;
      const firstHarvestRule = consumeFirstSuccessReaction('rule', `nature_harvest:${chosenObj.typeId}`);
      const firstJoy = firstToolUse || firstHarvestRule;
      const harvWearRes = usedToolId ? consumeCraftedToolDurability(usedToolId) : { consumed: false, note: '' };
      const harvWearNote = harvWearRes.note ? `（${harvWearRes.note}）` : '';
      const craftInfo = tryAutoCraftFishingRod();
      saveState();
      return applyAutoCraftNoteToResult({
        ok: true,
        firstSuccessReaction: firstJoy,
        motionHint: firstJoy ? 'joy' : 'pickup',
        toolWear: harvWearRes.consumed ? harvWearRes : null,
        importantMemo: usedToolName
          ? `${usedToolName}を持って${lbl}を調べると${itemShort}を採れる`
          : `${lbl}を調べると${itemShort}を収穫できる`,
        outcomeMemo: `成功：${lbl}から${itemLabel}を${harvestQty}個収穫した`,
        actionLabel: `${chosenObj.icon || '🍎'} ${lbl}から${itemLabel}を収穫した！${remNote}`,
        physicalResult: `${toolNote}${lbl}から${itemLabel}を${harvestQty}個収穫した${remNote}${dropNote}${harvWearNote}`
      }, craftInfo);
    }

    // 4-E. 汎用の調査（浮かぶ岩など：回復や入手なし・安全弁として必ず自然な結果文を返す）
    if (spec.investigate || Array.isArray(spec.investigateRules)) {
      const gRule = resolveNatureRuleNow(chosenObj);
      const tpl = (gRule && gRule.investigateText)
        || (spec.investigate && spec.investigate.defaultText)
        || '{label}をじっくり調べた';
      saveState();
      return {
        ok: true,
        motionHint: 'look_far',
        actionLabel: `${chosenObj.icon || '🪨'} ${lbl}を調べた`,
        physicalResult: fillRuleText(tpl, { label: lbl })
      };
    }

    return null;
  }

  function resolveItemAliases(raw) {
    const s = String(raw || '').trim();
    if (!s) return [];
    const cleaned = s
      .replace(/\[?C\d+\]?/gi, ' ')
      .replace(/宝箱の中へ|宝箱の中に|宝箱へ|宝箱に|宝箱|箱の中へ|箱の中に|箱へ|箱に|取り出す|取り出し|預ける|預け入れ|しまう|入れる|収納|すべて|全部|まとめて|take|store|chest|all/gi, ' ')
      .trim();
    if (!cleaned) return [];

    const out = [];
    const addId = (id) => {
      if (id && !out.includes(id)) out.push(id);
    };

    const codeMatches = cleaned.toUpperCase().match(/I\d+/g);
    if (codeMatches) {
      codeMatches.forEach(c => {
        const hit = Object.keys(ITEM_TAGS).find(k => ITEM_TAGS[k].code === c);
        if (hit) addId(hit);
      });
    }

    const parts = cleaned.split(/[、,・\/／\s　&＆＋+と]+/).filter(Boolean);
    parts.forEach(p => addId(resolveItemAlias(p)));

    let workLower = cleaned.toLowerCase();
    const wholeCraftHit = findCraftedItemIdByText(cleaned);
    if (wholeCraftHit) {
      addId(wholeCraftHit);
      const cRec = findCraftedItemRecord(wholeCraftHit);
      if (cRec && cRec.name) {
        workLower = workLower.split(String(cRec.name).trim().toLowerCase()).join(' ');
      }
      workLower = workLower.split(String(wholeCraftHit).toLowerCase()).join(' ');
    }
    const skipSpringItemAlias = hasExplicitNatureName(cleaned) && !workLower.includes('spring_item') && !cleaned.includes('湧き水');
    const scanTable = [
      ['empty_water_bottle', ['空の水ボトル', '空ボトル', '空きボトル', 'empty_water_bottle', 'empty_bottle']],
      ['water_bottle',       ['水ボトル', 'ペットボトル', 'water_bottle', 'water']],
      ['spring_item',        skipSpringItemAlias ? ['湧き水のもと', '湧き水', 'spring_item'] : ['湧き水のもと', '湧き水', 'spring_item', 'spring']],
      ['onigiri',            ['おにぎり', 'onigiri']],
      ['coconut',            ['ヤシの実', 'やしの実', 'coconut']],
      ['fiber',              ['繊維', 'せんい', 'fiber']],
      ['branch',             ['枝', 'えだ', 'branch']],
      ['gem',                ['宝石', 'gem']],
      ['seed',               ['種', 'たね', 'seed']],
      ['soil',               ['土', 'soil']],
      ['apple',              ['リンゴ', 'りんご', 'apple']],
      ['oil',                ['オイル', 'oil']],
      ['flower',             ['花', 'flower']],
      ['stone',              ['石', 'stone']],
      ['wood',               ['木', 'wood']],
      ['grass',              ['草', 'grass']]
    ];
    scanTable.forEach(([id, keys]) => {
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (workLower.includes(k)) {
          addId(id);
          workLower = workLower.split(k).join(' ');
          break;
        }
      }
    });
    if (!out.includes('water_bottle') && !out.includes('spring_item') && workLower.includes('水')) {
      addId('water_bottle');
    }

    return out;
  }

  function isWantAllText(raw) {
    const s = String(raw || '').trim().toLowerCase();
    return s.includes('すべて') || s.includes('全部') || s.includes('まとめて') || s.includes('一括') || s === 'all' || s.includes(' all');
  }

  function getMaxStackForItem(itemId) {
    if (typeof itemId === 'object' && itemId && itemId.isCrafted) return 1;
    if (typeof itemId === 'string' && (/^craft_\d+$/i.test(itemId) || findCraftedItemRecord(itemId))) return 1;
    const ov = BAG_RULES.itemMaxStackOverrides && BAG_RULES.itemMaxStackOverrides[itemId];
    if (Number.isFinite(ov) && ov > 0) return Math.floor(ov);
    return Math.max(1, Math.floor(Number(BAG_RULES.defaultMaxStack) || 125));
  }

  function getBagSlotCap() {
    return Math.max(1, Math.floor(Number(BAG_RULES.defaultBagSlots) || 10));
  }

  function getItemExpiryDays(itemIdOrSlot) {
    if (!itemIdOrSlot) return 0;
    const crafted = resolveCraftedRecord(itemIdOrSlot);
    if (crafted) {
      return resolveCraftedKind(crafted) === 'food' ? 1 : 0;
    }
    const id = (typeof itemIdOrSlot === 'object') ? String(itemIdOrSlot.id || '') : String(itemIdOrSlot || '');
    const tbl = CONST.ITEM_EXPIRY_DAYS;
    if (!tbl || !id) return 0;
    const d = Number(tbl[id]);
    return (Number.isFinite(d) && d > 0) ? Math.floor(d) : 0;
  }

  function getCurrentGameDaySafe() {
    return (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? Math.max(1, Math.floor(GAME_DAY)) : 1;
  }

  function normalizeBagArray(rawBag) {
    const out = [];
    if (!Array.isArray(rawBag)) return out;
    const fallbackDay = getCurrentGameDaySafe();
    rawBag.forEach(entry => {
      if (!entry) return;
      if (typeof entry === 'object' && entry.isCrafted) {
        if (entry.count !== undefined && Number(entry.count) <= 0) return;
        const safeCrafted = sanitizeCraftedItemSlot(entry);
        if (safeCrafted) out.push(safeCrafted);
        return;
      }
      if (isEquipmentBagEntry(entry)) {
        if (entry.count !== undefined && Number(entry.count) <= 0) return;
        const safeEq = sanitizeEquipmentItem(entry);
        if (safeEq) out.push(safeEq);
        return;
      }
      let id = '', qty = 0, obtainedDay = null;
      if (typeof entry === 'string') { id = entry; qty = 1; }
      else if (entry.id && Number(entry.count) > 0) {
        id = String(entry.id);
        qty = Math.floor(Number(entry.count));
        if (Number.isFinite(Number(entry.obtainedDay))) {
          obtainedDay = Math.max(1, Math.floor(Number(entry.obtainedDay)));
        }
      }
      if (!id || qty <= 0) return;
      const hasExpiry = getItemExpiryDays(id) > 0;
      const effDay = hasExpiry ? (obtainedDay || fallbackDay) : null;
      const maxSt = getMaxStackForItem(id);
      let rem = qty;
      for (let i = 0; i < out.length && rem > 0; i++) {
        if (out[i].isCrafted) continue;
        const sameDay = !hasExpiry || (Number(out[i].obtainedDay) === effDay);
        if (out[i].id === id && sameDay && out[i].count < maxSt) {
          const add = Math.min(rem, maxSt - out[i].count);
          out[i].count += add;
          rem -= add;
        }
      }
      while (rem > 0) {
        const add = Math.min(rem, maxSt);
        const slot = { id, count: add };
        if (hasExpiry) slot.obtainedDay = effDay;
        out.push(slot);
        rem -= add;
      }
    });
    return out;
  }

  function normalizeStorageObj(rawStorage) {
    const out = {};
    if (rawStorage && typeof rawStorage === 'object') {
      Object.keys(rawStorage).forEach(k => {
        const qty = Math.max(0, Math.floor(Number(rawStorage[k]) || 0));
        if (qty > 0) out[k] = qty;
      });
    }
    return out;
  }

  function getStoredChestsList() {
    if (!AE.state || !Array.isArray(AE.state.storedChests)) return [];
    return AE.state.storedChests.filter(c => c && typeof c === 'object');
  }

  function getBagCountsMap() {
    const map = {};
    (AE.state.bag || []).forEach(slot => {
      if (!slot || !slot.id || slot.count <= 0) return;
      map[slot.id] = (map[slot.id] || 0) + slot.count;
    });
    return map;
  }

  function getTotalCountOfMap(m) {
    if (!m || typeof m !== 'object') return 0;
    return Object.keys(m).reduce((acc, k) => acc + Math.max(0, Math.floor(Number(m[k]) || 0)), 0);
  }

  function getChestCountsMap(ch) {
    const map = {};
    if (!ch || !Array.isArray(ch.loot)) return map;
    ch.loot.forEach(e => {
      if (e && e.id && Number(e.count) > 0) {
        map[e.id] = (map[e.id] || 0) + Math.floor(Number(e.count));
      }
    });
    return map;
  }

  function countBagItem(itemId) {
    let sum = 0;
    (AE.state.bag || []).forEach(slot => {
      if (slot && slot.id === itemId && slot.count > 0) sum += slot.count;
    });
    return sum;
  }

  function getMaxAddableQty(itemId) {
    const slots = AE.state.bag || [];
    const cap = getBagSlotCap();
    const maxSt = getMaxStackForItem(itemId);
    const hasExpiry = getItemExpiryDays(itemId) > 0;
    const today = getCurrentGameDaySafe();
    let room = 0;
    slots.forEach(s => {
      const sameDay = !hasExpiry || (Number(s.obtainedDay || today) === today);
      if (s && s.id === itemId && sameDay && s.count < maxSt) room += (maxSt - s.count);
    });
    room += Math.max(0, cap - slots.length) * maxSt;
    return room;
  }

  function canAddBagItem(itemId, qty = 1) {
    return getMaxAddableQty(itemId) >= Math.max(1, Math.floor(qty));
  }

  function getBagAddableQtyAfterRemove(removeItemId, removeQty, addItemId) {
    const slots = (AE.state.bag || []).map(s => (s ? Object.assign({ id: s.id, count: Math.max(0, Math.floor(Number(s.count) || 0)) }, s.obtainedDay ? { obtainedDay: s.obtainedDay } : {}) : null)).filter(Boolean);
    let rem = Math.max(0, Math.floor(Number(removeQty) || 0));
    if (removeItemId && rem > 0) {
      for (let i = slots.length - 1; i >= 0 && rem > 0; i--) {
        if (slots[i].id !== removeItemId) continue;
        const take = Math.min(rem, slots[i].count);
        slots[i].count -= take;
        rem -= take;
        if (slots[i].count <= 0) slots.splice(i, 1);
      }
    }
    const cap = getBagSlotCap();
    const maxSt = getMaxStackForItem(addItemId);
    const hasExpiry = getItemExpiryDays(addItemId) > 0;
    const today = getCurrentGameDaySafe();
    let room = 0;
    slots.forEach(s => {
      const sameDay = !hasExpiry || (Number(s.obtainedDay || today) === today);
      if (s && s.id === addItemId && sameDay && s.count < maxSt) room += (maxSt - s.count);
    });
    room += Math.max(0, cap - slots.length) * maxSt;
    return room;
  }

  function addBagItem(itemId, qty = 1, obtainedDayOverride = null) {
    if (!Array.isArray(AE.state.bag)) AE.state.bag = [];
    const cap = getBagSlotCap();
    if (itemId && typeof itemId === 'object' && itemId.isCrafted) {
      if (AE.state.bag.length >= cap) return 0;
      const safeCrafted = sanitizeCraftedItemSlot(itemId);
      if (!safeCrafted) return 0;
      AE.state.bag.push(safeCrafted);
      return 1;
    }
    if (isEquipmentBagEntry(itemId)) {
      if (AE.state.bag.length >= cap) return 0;
      const safeEq = sanitizeEquipmentItem(itemId);
      if (!safeEq) return 0;
      AE.state.bag.push(safeEq);
      return 1;
    }
    const want = Math.max(0, Math.floor(Number(qty) || 0));
    if (!itemId || want <= 0) return 0;
    const maxSt = getMaxStackForItem(itemId);
    const hasExpiry = getItemExpiryDays(itemId) > 0;
    const effDay = hasExpiry
      ? (Number.isFinite(Number(obtainedDayOverride)) ? Math.max(1, Math.floor(Number(obtainedDayOverride))) : getCurrentGameDaySafe())
      : null;
    let rem = want;
    for (let i = 0; i < AE.state.bag.length && rem > 0; i++) {
      const s = AE.state.bag[i];
      if (!s || s.isCrafted || isEquipmentBagEntry(s)) continue;
      const sameDay = !hasExpiry || (Number(s.obtainedDay || effDay) === effDay);
      if (s.id === itemId && sameDay && s.count < maxSt) {
        const put = Math.min(rem, maxSt - s.count);
        s.count += put;
        rem -= put;
      }
    }
    while (rem > 0 && AE.state.bag.length < cap) {
      const put = Math.min(rem, maxSt);
      const slot = { id: itemId, count: put };
      if (hasExpiry) slot.obtainedDay = effDay;
      AE.state.bag.push(slot);
      rem -= put;
    }
    return want - rem;
  }

  // 装備スロット単一API（Step 3-1：所有権一貫・増殖/消失ゼロ・ネタバレゼロ）
  function ensureEquipmentState() {
    if (!AE.state) return createEmptyEquipmentState();
    if (!AE.state.equipment || typeof AE.state.equipment !== 'object') {
      AE.state.equipment = createEmptyEquipmentState();
    } else {
      EQUIPMENT_SLOT_KEYS.forEach(k => {
        if (!Object.prototype.hasOwnProperty.call(AE.state.equipment, k)) {
          AE.state.equipment[k] = null;
        }
      });
    }
    return AE.state.equipment;
  }

  function getEquipmentState() {
    const eq = ensureEquipmentState();
    const out = createEmptyEquipmentState();
    EQUIPMENT_SLOT_KEYS.forEach(k => {
      out[k] = eq[k] ? JSON.parse(JSON.stringify(eq[k])) : null;
    });
    out.moveTier = resolveCurrentMoveTier();
    return out;
  }

  function findEquippableBagIndex(targetOrItem) {
    const bag = (AE.state && Array.isArray(AE.state.bag)) ? AE.state.bag : [];
    if (!targetOrItem) return -1;
    if (typeof targetOrItem === 'object') {
      const refIdx = bag.indexOf(targetOrItem);
      if (refIdx >= 0 && isEquipmentBagEntry(bag[refIdx])) return refIdx;
      const tid = String(targetOrItem.id || '').trim();
      if (tid) {
        for (let i = 0; i < bag.length; i++) {
          if (isEquipmentBagEntry(bag[i]) && String(bag[i].id || '') === tid) return i;
        }
      }
      return -1;
    }
    const q = String(targetOrItem || '').trim();
    if (!q) return -1;
    const qLow = q.toLowerCase();
    for (let i = 0; i < bag.length; i++) {
      const s = bag[i];
      if (!isEquipmentBagEntry(s)) continue;
      if (String(s.id || '').toLowerCase() === qLow || String(s.name || '').trim() === q) return i;
    }
    for (let i = 0; i < bag.length; i++) {
      const s = bag[i];
      if (!isEquipmentBagEntry(s)) continue;
      const nm = String(s.name || '').trim();
      if (nm && q.includes(nm)) return i;
    }
    return -1;
  }

  function findEquippedSlotByTarget(targetRaw) {
    const q = String(targetRaw || '').trim();
    if (!q) return null;
    const qLow = q.toLowerCase();
    const eq = ensureEquipmentState();
    for (let i = 0; i < EQUIPMENT_SLOT_KEYS.length; i++) {
      const k = EQUIPMENT_SLOT_KEYS[i];
      const item = eq[k];
      if (!item) continue;
      if (String(item.id || '').toLowerCase() === qLow || String(item.name || '').trim() === q) {
        return { slotKey: k, item };
      }
    }
    for (let i = 0; i < EQUIPMENT_SLOT_KEYS.length; i++) {
      const k = EQUIPMENT_SLOT_KEYS[i];
      const item = eq[k];
      if (!item) continue;
      const nm = String(item.name || '').trim();
      if (nm && q.includes(nm)) {
        return { slotKey: k, item };
      }
    }
    return null;
  }

  function equipItem(itemOrId, slotOverride = null) {
    const eq = ensureEquipmentState();
    if (!Array.isArray(AE.state.bag)) AE.state.bag = [];
    const bagIdx = findEquippableBagIndex(itemOrId);
    const sourceObj = (bagIdx >= 0) ? AE.state.bag[bagIdx] : ((itemOrId && typeof itemOrId === 'object') ? itemOrId : null);
    if (!sourceObj) {
      return { ok: false, reason: 'not_found', moveTier: resolveCurrentMoveTier() };
    }
    const nextItem = sanitizeEquipmentItem(sourceObj, slotOverride);
    if (!nextItem) {
      return { ok: false, reason: 'invalid_equipment', moveTier: resolveCurrentMoveTier() };
    }
    const slotKey = nextItem.equipSlot;
    const prevItem = eq[slotKey] || null;
    const cap = getBagSlotCap();

    // 入れ替え時に旧装備を持ち物へ戻せるか事前確認（増殖・消失防止）
    if (prevItem) {
      const bagWillShrink = (bagIdx >= 0 && Math.floor(Number(AE.state.bag[bagIdx].count) || 1) <= 1);
      const projectedSlots = AE.state.bag.length - (bagWillShrink ? 1 : 0);
      if (projectedSlots >= cap) {
        return {
          ok: false,
          reason: 'bag_full',
          slot: slotKey,
          previous: JSON.parse(JSON.stringify(prevItem)),
          moveTier: resolveCurrentMoveTier()
        };
      }
    }

    // 持ち物から1個取り除く
    let removedSlotBackup = null;
    if (bagIdx >= 0) {
      const curSlot = AE.state.bag[bagIdx];
      removedSlotBackup = JSON.parse(JSON.stringify(curSlot));
      if (Math.floor(Number(curSlot.count) || 1) > 1) {
        curSlot.count -= 1;
      } else {
        AE.state.bag.splice(bagIdx, 1);
      }
    }

    // 旧装備を持ち物へ戻す（万一失敗したら完全ロールバック）
    if (prevItem) {
      const returned = addBagItem(prevItem, 1);
      if (returned <= 0) {
        if (bagIdx >= 0 && removedSlotBackup) {
          if (Math.floor(Number(removedSlotBackup.count) || 1) > 1 && AE.state.bag[bagIdx]) {
            AE.state.bag[bagIdx].count += 1;
          } else {
            AE.state.bag.splice(bagIdx, 0, removedSlotBackup);
          }
        }
        return {
          ok: false,
          reason: 'bag_full',
          slot: slotKey,
          previous: JSON.parse(JSON.stringify(prevItem)),
          moveTier: resolveCurrentMoveTier()
        };
      }
    }

    eq[slotKey] = nextItem;
    saveState();
    if (typeof window !== 'undefined' && typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    return {
      ok: true,
      slot: slotKey,
      equipped: JSON.parse(JSON.stringify(nextItem)),
      previous: prevItem ? JSON.parse(JSON.stringify(prevItem)) : null,
      moveTier: resolveCurrentMoveTier()
    };
  }

  function unequipSlot(slotKey) {
    const key = (typeof slotKey === 'string') ? slotKey.trim().toLowerCase() : '';
    if (!EQUIPMENT_SLOT_KEYS.includes(key)) {
      return { ok: false, reason: 'invalid_slot', moveTier: resolveCurrentMoveTier() };
    }
    const eq = ensureEquipmentState();
    const curItem = eq[key];
    if (!curItem) {
      return { ok: false, reason: 'empty_slot', slot: key, moveTier: resolveCurrentMoveTier() };
    }
    if (!Array.isArray(AE.state.bag)) AE.state.bag = [];
    if (AE.state.bag.length >= getBagSlotCap()) {
      return {
        ok: false,
        reason: 'bag_full',
        slot: key,
        item: JSON.parse(JSON.stringify(curItem)),
        moveTier: resolveCurrentMoveTier()
      };
    }
    const added = addBagItem(curItem, 1);
    if (added <= 0) {
      return {
        ok: false,
        reason: 'bag_full',
        slot: key,
        item: JSON.parse(JSON.stringify(curItem)),
        moveTier: resolveCurrentMoveTier()
      };
    }
    eq[key] = null;
    saveState();
    if (typeof window !== 'undefined' && typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    return {
      ok: true,
      slot: key,
      unequipped: JSON.parse(JSON.stringify(curItem)),
      moveTier: resolveCurrentMoveTier()
    };
  }

  function tryHandleEquipInteract(targetRaw) {
    const q = String(targetRaw || '').trim();
    if (!q || q === 'なし') return null;
    const bagIdx = findEquippableBagIndex(q);
    if (bagIdx >= 0) {
      const targetItem = AE.state.bag[bagIdx];
      const eqRes = equipItem(targetItem);
      if (eqRes.ok) {
        const name = eqRes.equipped.name || eqRes.equipped.id;
        const prevName = (eqRes.previous && eqRes.previous.name) ? eqRes.previous.name : '';
        const text = prevName ? `${prevName}を外して${name}を身につけた` : `${name}を身につけた`;
        const eqIcon = getEquipSlotIcon(eqRes.slot);
        return {
          ok: true,
          motionHint: 'interact',
          actionLabel: `${eqIcon} ${text}`,
          physicalResult: text
        };
      }
      const failName = (targetItem && targetItem.name) ? targetItem.name : q;
      return {
        ok: false,
        motionHint: 'idle',
        actionLabel: `🎒 持ち物がいっぱいで${failName}を身につけられなかった`,
        physicalResult: `持ち物がいっぱいで${failName}を身につけられなかった`
      };
    }
    const equippedHit = findEquippedSlotByTarget(q);
    if (equippedHit) {
      const unRes = unequipSlot(equippedHit.slotKey);
      const name = (equippedHit.item && equippedHit.item.name) ? equippedHit.item.name : q;
      const eqIcon = getEquipSlotIcon(equippedHit.slotKey);
      if (unRes.ok) {
        return {
          ok: true,
          motionHint: 'interact',
          actionLabel: `${eqIcon} ${name}を外した`,
          physicalResult: `${name}を外した`
        };
      }
      return {
        ok: false,
        motionHint: 'idle',
        actionLabel: `🎒 持ち物がいっぱいで${name}を外せなかった`,
        physicalResult: `持ち物がいっぱいで${name}を外せなかった`
      };
    }
    return null;
  }

  function countBuildMaterialsInBag() {
    const slots = (AE.state && Array.isArray(AE.state.bag)) ? AE.state.bag : [];
    let total = 0;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (!s || s.count <= 0 || !isBuildMaterialItem(s)) continue;
      total += Math.floor(Number(s.count) || 0);
    }
    return total;
  }

  function countCraftMaterialsInBag() {
    const slots = (AE.state && Array.isArray(AE.state.bag)) ? AE.state.bag : [];
    let total = 0;
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (!s || s.count <= 0 || !isCraftMaterialItem(s)) continue;
      total += Math.floor(Number(s.count) || 0);
    }
    return total;
  }

  function hasValidCraftCombinationInBag() {
    const slots = (AE.state && Array.isArray(AE.state.bag)) ? AE.state.bag : [];
    let nonFoodTotal = 0;
    const foodKinds = new Set();
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (!s || s.count <= 0 || s.isCrafted) continue;
      const cnt = Math.floor(Number(s.count) || 0);
      if (cnt <= 0) continue;
      if (isBuildMaterialItem(s)) {
        nonFoodTotal += cnt;
      } else if (isCraftFoodMaterialItem(s)) {
        foodKinds.add(String(s.id));
      }
    }
    if (nonFoodTotal >= 2) return true;
    if (foodKinds.size >= 2) return true;
    if (foodKinds.size >= 1 && nonFoodTotal >= 1) return true;
    return false;
  }

  function canCraftInCurrentPlace() {
    if (!AE.state) return false;
    if (AE.state.inWater || AE.state.carriedChest) return false;
    if (Number(AE.state.sleepTurnsLeft) > 0) return false;
    const VW = window.VoxelWorld;
    const pos = getRobotPos();
    const insideBld = (VW && typeof VW.getBuildingAt === 'function') ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld && (insideBld.id === 'balloon' || isUtilityFacilityId(insideBld))) return false;
    return true;
  }

  function isRepairableCraftedItem(item) {
    if (!item || typeof item !== 'object') return false;
    if (!item.isCrafted || item.craftKind === 'food') return false;
    const st = getItemDurabilityState(item);
    return st.durability < st.maxDurability;
  }

  function findAllCraftedToolOrEquipTargets() {
    const out = [];
    const eq = ensureEquipmentState();
    for (let i = 0; i < EQUIPMENT_SLOT_KEYS.length; i++) {
      const slotKey = EQUIPMENT_SLOT_KEYS[i];
      const eqItem = eq && eq[slotKey];
      if (eqItem && typeof eqItem === 'object' && eqItem.isCrafted && eqItem.craftKind !== 'food') {
        out.push({ source: 'equipment', slotKey, bagIdx: -1, item: eqItem });
      }
    }
    const slots = (AE.state && Array.isArray(AE.state.bag)) ? AE.state.bag : [];
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (!s || Number(s.count) <= 0 || !s.isCrafted || s.craftKind === 'food') continue;
      out.push({ source: 'bag', slotKey: '', bagIdx: i, item: s });
    }
    return out;
  }

  function findRepairableCraftedTargets() {
    return findAllCraftedToolOrEquipTargets().filter(entry => isRepairableCraftedItem(entry.item));
  }

  function findCraftedToolOrEquipByText(rawText, onlyRepairable = false) {
    const q = String(rawText || '').trim();
    if (!q) return null;
    const qLow = q.toLowerCase();
    const list = onlyRepairable ? findRepairableCraftedTargets() : findAllCraftedToolOrEquipTargets();
    let best = null;
    let bestScore = -1;
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      const it = entry.item;
      const id = String(it.id || '').trim();
      const name = String(it.name || '').trim();
      const idLow = id.toLowerCase();
      const nameLow = name.toLowerCase();
      let score = -1;
      if (idLow && qLow === idLow) score = 10000 + idLow.length;
      else if (nameLow && qLow === nameLow) score = 9000 + nameLow.length;
      else if (nameLow && (qLow.includes(nameLow) || nameLow.includes(qLow))) score = 5000 + Math.min(qLow.length, nameLow.length);
      if (score > bestScore) {
        bestScore = score;
        best = entry;
      }
    }
    return best;
  }

  function hasRepairableCraftPairInBag() {
    if (countBuildMaterialsInBag() < 1) return false;
    return findRepairableCraftedTargets().length > 0;
  }

  function canCraftNow() {
    return canCraftInCurrentPlace() && (hasValidCraftCombinationInBag() || hasRepairableCraftPairInBag());
  }

  function canFitCraftedItemAfterConsuming(materialIds) {
    const cap = getBagSlotCap();
    const simSlots = (Array.isArray(AE.state && AE.state.bag) ? AE.state.bag : [])
      .filter(s => s && s.id && Number(s.count) > 0)
      .map(s => ({ id: s.id, count: Math.floor(Number(s.count)), isCrafted: Boolean(s.isCrafted) }));
    const mats = Array.isArray(materialIds) ? materialIds : [];
    for (let m = 0; m < mats.length; m++) {
      const mid = mats[m];
      let taken = false;
      for (let i = simSlots.length - 1; i >= 0; i--) {
        if (simSlots[i].isCrafted || simSlots[i].id !== mid) continue;
        simSlots[i].count -= 1;
        if (simSlots[i].count <= 0) simSlots.splice(i, 1);
        taken = true;
        break;
      }
      if (!taken) return { ok: false, reason: 'material_shortage', slotsAfter: simSlots.length };
    }
    return { ok: (simSlots.length + 1) <= cap, reason: (simSlots.length + 1) <= cap ? 'ok' : 'bag_full', slotsAfter: simSlots.length };
  }

  // --- 2-C AI建築＆デザインの受け皿ヘルパー ---
  function sanitizeBuildStyle(rawStyle, intentText = '') {
    const s = String(rawStyle || '').trim().toLowerCase();
    if (BUILD_ALLOWED_STYLES.includes(s)) return s;
    const intent = String(intentText || '').trim();
    if (/足場|あしば|段差|だんさ|登|のぼ|高|たか|階段|ステップ|step|stair/i.test(intent)) return 'step';
    if (/小屋|こや|屋根|やね|hut|roof/i.test(intent)) return 'hut';
    if (/囲|かこ|風よけ|かぜよけ|shelter/i.test(intent)) return 'shelter';
    if (/ねどこ|寝床|眠|ねむ|寝|ね|休|やす|bed|sleep/i.test(intent)) return 'bed';
    return 'marker';
  }

  function resolveBuildDurabilitySpec(materialIds, isBuilt = true) {
    const mats = Array.isArray(materialIds)
      ? materialIds.filter(m => isBuildMaterialItem(m)).slice(0, BUILD_MAX_INVESTED_MATERIALS)
      : [];
    const total = mats.length;
    if (!isBuilt || total < BUILD_COMPLETE_MIN_MATERIALS) {
      const baseEntry = STRUCTURE_DURABILITY_TABLE[1];
      return {
        durabilityTier: baseEntry.tier,
        maxDurability: baseEntry.maxDurability,
        durability: baseEntry.maxDurability
      };
    }
    let pts = 0;
    mats.forEach(mid => {
      const props = CRAFT_MATERIAL_PROPS[mid] || [];
      if (props.includes('hard')) pts += 3;
      else if (props.includes('mold') || props.includes('long')) pts += 2;
      else if (props.includes('cord') || props.includes('cover') || props.includes('soft')) pts += 1;
    });
    if (new Set(mats).size >= 3) pts += 1;
    let tier = 1;
    if ((total >= 10 && pts >= 22) || total >= BUILD_MAX_INVESTED_MATERIALS) tier = 5;
    else if (total >= 8 && pts >= 17) tier = 4;
    else if (total >= 6 && pts >= 12) tier = 3;
    else if (total >= 4 && pts >= 7) tier = 2;
    const entry = STRUCTURE_DURABILITY_TABLE[tier] || STRUCTURE_DURABILITY_TABLE[1];
    return {
      durabilityTier: entry.tier,
      maxDurability: entry.maxDurability,
      durability: entry.maxDurability
    };
  }

  function resolveBuildStructureSpec(materialIds, safeIntent = '', safeStyle = 'marker', prevStruct = null) {
    const mats = Array.isArray(materialIds)
      ? materialIds.filter(m => isBuildMaterialItem(m)).slice(0, BUILD_MAX_INVESTED_MATERIALS)
      : [];
    const propCounts = { long: 0, cord: 0, hard: 0, soft: 0, cover: 0, mold: 0, float: 0, decor: 0, slick: 0, small: 0 };
    mats.forEach(mid => {
      const props = CRAFT_MATERIAL_PROPS[mid] || [];
      props.forEach(p => { propCounts[p] = (propCounts[p] || 0) + 1; });
    });
    const total = mats.length;
    const isBuilt = total >= BUILD_COMPLETE_MIN_MATERIALS;
    const buildState = isBuilt ? 'built' : 'building';
    const intent = String(safeIntent || '');
    const style = BUILD_ALLOWED_STYLES.includes(safeStyle) ? safeStyle : 'marker';

    const wantStep = (style === 'step') || /足場|あしば|段差|だんさ|登|のぼ|高|たか|階段|ステップ|step|stair/i.test(intent);
    const wantHut = (style === 'hut') || /小屋|こや|屋根|やね|hut|roof/i.test(intent);
    const wantShelter = (style === 'shelter') || /囲|かこ|風よけ|かぜよけ|shelter/i.test(intent);
    const wantBed = (style === 'bed') || /ねどこ|寝床|眠|ねむ|寝|ね|休|やす|bed|sleep/i.test(intent);

    let plannedType = (prevStruct && BUILD_ALLOWED_STYLES.includes(prevStruct.plannedType))
      ? prevStruct.plannedType
      : '';
    if (!plannedType) {
      if (wantStep) plannedType = 'step';
      else if (wantHut) plannedType = 'hut';
      else if (wantShelter) plannedType = 'shelter';
      else if (wantBed) plannedType = 'bed';
      else plannedType = 'marker';
    }

    const canHut = (total >= 7 && propCounts.long >= 2 && (propCounts.cover + propCounts.hard + propCounts.mold + propCounts.cord) >= 2);
    const canShelter = (total >= 5 && propCounts.long >= 1 && (propCounts.cord + propCounts.hard + propCounts.soft + propCounts.cover + propCounts.mold) >= 2);
    const canStep = (total >= BUILD_COMPLETE_MIN_MATERIALS && (propCounts.hard + propCounts.soft + propCounts.long + propCounts.mold) >= 2);

    const prevBuilt = Boolean(prevStruct && prevStruct.buildState === 'built');
    const prevType = (prevStruct && BUILD_ALLOWED_STYLES.includes(prevStruct.structureType)) ? prevStruct.structureType : '';

    let structureType = plannedType;
    if (isBuilt) {
      const isSleepFamily = (plannedType === 'bed' || plannedType === 'shelter' || plannedType === 'hut');
      if (isSleepFamily) {
        if (canHut) structureType = 'hut';
        else if (canShelter) structureType = 'shelter';
        else structureType = 'bed';
        // 降格なし保証（bed < shelter < hut）
        const rankMap = { bed: 1, shelter: 2, hut: 3 };
        if (prevBuilt && rankMap[prevType] && rankMap[prevType] > (rankMap[structureType] || 0)) {
          structureType = prevType;
        }
      } else if (plannedType === 'step') {
        if (prevBuilt && prevType === 'step') {
          structureType = 'step';
        } else {
          structureType = canStep ? 'step' : 'marker';
        }
      } else {
        structureType = 'marker';
      }
    }

    const climbable = isBuilt && (structureType === 'step');
    const sleepTier = isBuilt
      ? (structureType === 'bed' ? 2 : (structureType === 'shelter' ? 3 : (structureType === 'hut' ? 4 : 0)))
      : 0;
    const finalStyle = structureType;
    const durSpec = resolveBuildDurabilitySpec(mats, isBuilt);
    let durabilityTier = durSpec.durabilityTier;
    if (prevBuilt && Number.isFinite(Number(prevStruct.durabilityTier))) {
      durabilityTier = Math.max(Math.min(5, Math.floor(Number(prevStruct.durabilityTier))), durabilityTier);
    }
    const durEntry = STRUCTURE_DURABILITY_TABLE[durabilityTier] || STRUCTURE_DURABILITY_TABLE[1];
    return {
      buildState,
      plannedType,
      structureType,
      style: finalStyle,
      climbable,
      sleepTier,
      durabilityTier: isBuilt ? durEntry.tier : 1,
      maxDurability: isBuilt ? durEntry.maxDurability : 20,
      durability: isBuilt ? durEntry.maxDurability : 20
    };
  }

  function hasMaterialsInBagForBuild(materialIds) {
    const counts = {};
    (Array.isArray(AE.state && AE.state.bag) ? AE.state.bag : []).forEach(s => {
      if (!s || !s.id || s.isCrafted || Number(s.count) <= 0) return;
      counts[s.id] = (counts[s.id] || 0) + Math.floor(Number(s.count));
    });
    const mats = Array.isArray(materialIds) ? materialIds : [];
    for (let i = 0; i < mats.length; i++) {
      const mid = mats[i];
      if (!counts[mid] || counts[mid] <= 0) return false;
      counts[mid]--;
    }
    return true;
  }

  function canPlaceStructureAt(tx, ty, tz, pos, isStepType = false) {
    const VW = window.VoxelWorld;
    if (!VW || !pos) return false;
    const ix = Math.round(tx), iy = Math.round(ty), iz = Math.round(tz);
    const B = VW.CONST.BLOCK;
    if (!VW.isLandXZ(ix, iz)) return false;
    if (!VW.inBounds(ix, iy, iz)) return false;
    // 上空上限ガード（MAX_Y付近への設置を禁止）
    if (iy >= VW.CONST.MAX_Y) return false;
    // 現在位置（足元）には設置不可
    if (ix === Math.round(pos.x) && iz === Math.round(pos.z)) return false;
    // 設置先が完全な空気マスであること（自然物・湧き水・既存施設・宝箱・看板・他建築・土と重複しない）
    if (VW.get(ix, iy, iz) !== B.AIR) return false;
    // 足元が安定した固体であること
    const belowY = iy - 1;
    if (!VW.inBounds(ix, belowY, iz)) return false;
    const belowBlk = VW.get(ix, belowY, iz);
    if (belowBlk === B.AIR || belowBlk === B.NATURE || belowBlk === B.SPRING || belowBlk === B.BUILDING || belowBlk === B.CHEST || belowBlk === B.SIGN) {
      return false;
    }
    if (belowBlk === B.STRUCTURE) {
      if (!isStepType) return false;
      const belowSt = (typeof VW.getStructureAt === 'function') ? VW.getStructureAt(ix, belowY, iz) : null;
      if (!isStructureFunctional(belowSt) || !belowSt.climbable) return false;
    }
    // 既存施設ON時は建物の入口正面1マスを塞がない
    if (isLegacyFacilitiesEnabled() && typeof VW.getActiveBuildings === 'function' && typeof VW.isAtBuildingEntrance === 'function') {
      const activeBlds = VW.getActiveBuildings();
      for (let i = 0; i < activeBlds.length; i++) {
        const b = activeBlds[i];
        if (b && !b.fallenOut && VW.isAtBuildingEntrance(ix, iy, iz, b)) return false;
      }
    }
    return true;
  }

  function findBuildPlacementCell(pos, dir, rotY, isStepType = false) {
    if (!pos) return null;
    const hasExplicitDir = Boolean(
      dir && dir.rel && dir.rel !== 'なし'
      && (Math.sign(dir.dx || 0) !== 0 || Math.sign(dir.dz || 0) !== 0)
    );
    if (hasExplicitDir) {
      const dx = Math.sign(dir.dx || 0);
      const dz = Math.sign(dir.dz || 0);
      const tx = Math.round(pos.x) + dx;
      const ty = Math.round(pos.y);
      const tz = Math.round(pos.z) + dz;
      if (canPlaceStructureAt(tx, ty, tz, pos, isStepType)) {
        return { x: tx, y: ty, z: tz, rel: dir.rel, rot: dir.rot };
      }
      return null;
    }
    // dir 省略／なし：正面方向を優先し、不可なら周囲8方向（同高度）の最初に条件を満たす空きマスを採用
    const orderedRels = ['前', '右前', '左前', '右', '左', '右後', '左後', '後'];
    for (let i = 0; i < orderedRels.length; i++) {
      const rel = orderedRels[i];
      const wd = relativeDirToWorldDir(rel, rotY);
      const tx = Math.round(pos.x) + wd.dx;
      const ty = Math.round(pos.y);
      const tz = Math.round(pos.z) + wd.dz;
      if (canPlaceStructureAt(tx, ty, tz, pos, isStepType)) {
        return { x: tx, y: ty, z: tz, rel, rot: wd.rot };
      }
    }
    return null;
  }

  function countInProgressStructures() {
    const VW = window.VoxelWorld;
    if (!VW || typeof VW.getStructures !== 'function') return 0;
    return VW.getStructures().filter(s => s && s.buildState === 'building').length;
  }

  function isStructureUpgradeable(st) {
    if (!st) return false;
    if (st.buildState === 'building') return true;
    return Number(st.durabilityTier || 1) < 5;
  }

  function isStructureRepairable(st) {
    if (!st || st.buildState !== 'built') return false;
    const cond = getStructureConditionState(st);
    return cond.durability < cond.maxDurability;
  }

  function isStructureActionableByBuild(st) {
    return isStructureUpgradeable(st) || isStructureRepairable(st);
  }

  function findAdjacentUpgradeableStructures(pos = getRobotPos()) {
    const VW = window.VoxelWorld;
    if (!VW || !pos || typeof VW.findAdjacentStructures8 !== 'function') return [];
    const rankOf = (s) => {
      if (isStructureRepairable(s)) {
        const cond = getStructureConditionState(s);
        return cond.conditionTier === 0 ? 0 : 1;
      }
      return s.buildState === 'building' ? 2 : 3;
    };
    return VW.findAdjacentStructures8(pos.x, pos.y, pos.z)
      .filter(isStructureActionableByBuild)
      .sort((a, b) => {
        const ra = rankOf(a);
        const rb = rankOf(b);
        if (ra !== rb) return ra - rb;
        return String(a.code || '').localeCompare(String(b.code || ''));
      });
  }

  function formatStructureDisplayLabel(st, withCode = true) {
    const VW = window.VoxelWorld;
    if (!st) return 'めじるし';
    const base = (VW && typeof VW.formatStructureLabel === 'function')
      ? VW.formatStructureLabel(st, withCode)
      : (withCode && st.code ? `[${st.code}]${st.name || 'めじるし'}` : (st.name || 'めじるし'));
    if (st.buildState === 'building') return `${base}(建設中)`;
    const cond = getStructureConditionState(st);
    if (cond.conditionTier === 0) return `${base}(傷んで使えない)`;
    if (cond.conditionTier === 1) return `${base}(崩れかけ)`;
    if (cond.conditionTier === 2) return `${base}(傷みあり)`;
    return base;
  }

  // Step 4-2：分解・半分リサイクル共通ヘルパー（建築5〜0・道具5〜1全段階対応・安全ガード・消失ゼロ）
  function isDeconstructIntentText(rawText) {
    const q = String(rawText || '').trim();
    if (!q || q === 'なし') return false;
    return /分解|解体|撤去|ばら|壊す|こわす|片付け|かたづけ|recycle|dismantle|deconstruct/i.test(q);
  }

  function stripDeconstructIntentText(rawText) {
    return String(rawText || '')
      .replace(/を?(?:分解|解体|撤去|ばらす|ばら|壊す|こわす|片付ける|片付け|かたづける|かたづけ)(?:する|してみる)?/gi, '')
      .replace(/(?:recycle|dismantle|deconstruct)/gi, '')
      .replace(/^[の・:\s　]+|[をのに・:\s　]+$/g, '')
      .trim();
  }

  function canDeconstructStructureNow(st, pos = getRobotPos()) {
    const VW = window.VoxelWorld;
    if (!VW || !st || !pos) return { ok: false, reason: 'not_found' };
    if (AE.state && (AE.state.inWater || AE.state.carriedChest || Number(AE.state.sleepTurnsLeft) > 0)) {
      return { ok: false, reason: 'invalid_state' };
    }
    const sx = Math.round(Number(st.x) || 0);
    const sy = Math.round(Number(st.y) || 0);
    const sz = Math.round(Number(st.z) || 0);
    const rx = Math.round(Number(pos.x) || 0);
    const ry = Math.round(Number(pos.y) || 0);
    const rz = Math.round(Number(pos.z) || 0);
    if (rx === sx && rz === sz && ry === sy + 1) {
      return { ok: false, reason: 'robot_on_top' };
    }
    const adjAll = (typeof VW.findAdjacentStructures8 === 'function')
      ? VW.findAdjacentStructures8(rx, ry, rz)
      : [];
    if (!adjAll.some(s => s && s.id === st.id)) {
      return { ok: false, reason: 'not_adjacent' };
    }
    const aboveStruct = (typeof VW.getStructureAt === 'function') ? VW.getStructureAt(sx, sy + 1, sz) : null;
    if (aboveStruct && aboveStruct.id !== st.id) {
      return { ok: false, reason: 'structure_above' };
    }
    return { ok: true, reason: 'ok' };
  }

  function findDeconstructableAdjacentStructures(pos = getRobotPos(), onlyDisabled = false) {
    const VW = window.VoxelWorld;
    if (!VW || !pos || typeof VW.findAdjacentStructures8 !== 'function') return [];
    return VW.findAdjacentStructures8(pos.x, pos.y, pos.z)
      .filter(st => {
        if (!st) return false;
        if (onlyDisabled && !getStructureConditionState(st).isDarkened) return false;
        return canDeconstructStructureNow(st, pos).ok;
      })
      .sort((a, b) => String(a.code || '').localeCompare(String(b.code || '')));
  }

  function findDeconstructableBagTools(onlyCritical = false) {
    const slots = (AE.state && Array.isArray(AE.state.bag)) ? AE.state.bag : [];
    const out = [];
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (!s || Number(s.count) <= 0 || !s.isCrafted || s.craftKind === 'food') continue;
      const dState = getItemDurabilityState(s);
      if (onlyCritical && dState.durability > 1) continue;
      const yRes = getRecycleYield(s, 0.5);
      if (yRes.yieldCount <= 0) continue;
      out.push({ bagIdx: i, item: s, durabilityState: dState, yieldRes: yRes });
    }
    return out;
  }

  function deliverRecycleMaterials(yieldRes, pos = getRobotPos()) {
    const VW = window.VoxelWorld;
    const mats = (yieldRes && Array.isArray(yieldRes.materials)) ? yieldRes.materials : [];
    const baggedCounts = {};
    const droppedCounts = {};
    let baggedTotal = 0;
    let droppedTotal = 0;
    const rx = pos ? Math.round(Number(pos.x) || 0) : 0;
    const ry = pos ? Math.round(Number(pos.y) || 0) : 0;
    const rz = pos ? Math.round(Number(pos.z) || 0) : 0;
    for (let i = 0; i < mats.length; i++) {
      const mid = mats[i];
      if (!mid) continue;
      const added = addBagItem(mid, 1);
      if (added > 0) {
        baggedCounts[mid] = (baggedCounts[mid] || 0) + added;
        baggedTotal += added;
      } else if (VW && typeof VW.addItem === 'function') {
        VW.addItem(mid, rx, ry, rz, 1);
        droppedCounts[mid] = (droppedCounts[mid] || 0) + 1;
        droppedTotal += 1;
      }
    }
    const formatCountsText = (map) => Object.keys(map)
      .map(id => `${formatItemName(id, false)}×${map[id]}`)
      .join('・');
    return {
      total: baggedTotal + droppedTotal,
      baggedTotal,
      droppedTotal,
      baggedCounts,
      droppedCounts,
      baggedText: formatCountsText(baggedCounts),
      droppedText: formatCountsText(droppedCounts)
    };
  }

  function tryHandleDeconstructInteract(pos, targetRaw, dir) {
    if (!isDeconstructIntentText(targetRaw)) return null;
    if (AE.state && (AE.state.inWater || AE.state.carriedChest || Number(AE.state.sleepTurnsLeft) > 0)) {
      saveState();
      return {
        ok: false, motionHint: 'idle',
        actionLabel: '🔧 いまの状態では分解できなかった',
        physicalResult: 'いまの状態では分解できなかった'
      };
    }
    const VW = window.VoxelWorld;
    const cleanTarget = stripDeconstructIntentText(targetRaw);

    // 1. 建築物の分解（5〜0・建設中すべて対象、2段目・上乗りガードあり、1個仮置きは0個でも撤去可）
    let targetSt = null;
    if (VW && typeof VW.findStructureByTarget === 'function' && cleanTarget) {
      targetSt = VW.findStructureByTarget(cleanTarget);
    }
    if (!targetSt && VW && dir && dir.rel && dir.rel !== 'なし' && (dir.dx || dir.dz) && typeof VW.getStructureAt === 'function') {
      targetSt = VW.getStructureAt(Math.round(pos.x) + Math.sign(dir.dx || 0), Math.round(pos.y), Math.round(pos.z) + Math.sign(dir.dz || 0));
    }
    if (targetSt) {
      const check = canDeconstructStructureNow(targetSt, pos);
      if (!check.ok) {
        saveState();
        if (check.reason === 'robot_on_top') {
          return {
            ok: false, motionHint: 'idle',
            actionLabel: '🔧 上に乗っているため分解できなかった',
            physicalResult: '建築物の上に乗っているため分解できなかった（降りてから分解する必要がある）'
          };
        }
        if (check.reason === 'structure_above') {
          return {
            ok: false, motionHint: 'idle',
            actionLabel: '🔧 上に別の建築物があり分解できなかった',
            physicalResult: '上に別の建築物が載っているため先に上から分解する必要がある'
          };
        }
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🔧 指定した建築物が近くになかった',
          physicalResult: '指定した建築物が周囲にないため分解できなかった'
        };
      }
      const stLbl = (typeof VW.formatStructureLabel === 'function')
        ? VW.formatStructureLabel(targetSt, true)
        : `[${targetSt.code || 'S1'}]${targetSt.name || '建築物'}`;
      const yieldRes = getRecycleYield(targetSt, 0.5);
      const removed = (typeof VW.removeStructure === 'function') ? VW.removeStructure(targetSt.id) : null;
      if (!removed) {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🔧 建築物を分解できなかった',
          physicalResult: '建築物の分解に失敗した'
        };
      }
      const dxSt = removed.x - Math.round(pos.x);
      const dzSt = removed.z - Math.round(pos.z);
      if (typeof ROBOT !== 'undefined' && ROBOT && (dxSt !== 0 || dzSt !== 0)) {
        ROBOT.rotY = snapRotTo8Dir(Math.atan2(dxSt, dzSt));
      }
      removeSpatialPlace(`structure:${removed.id}`);
      if (AE.state && AE.state.currentGoalTarget) {
        const gKey = normalizeGoalKey(AE.state.currentGoalTarget);
        if (gKey === `struct:${removed.id}` || gKey === `struct:${String(removed.code || '').toUpperCase()}`) {
          clearCurrentGoal();
        }
      }
      const delivered = deliverRecycleMaterials(yieldRes, pos);
      let detailText = '';
      if (delivered.total <= 0) {
        detailText = `${stLbl}を分解して片付けた（戻せる素材はなかった）`;
      } else if (delivered.baggedTotal > 0 && delivered.droppedTotal > 0) {
        detailText = `${stLbl}を分解し、${delivered.baggedText}を回収した（持ち物がいっぱいのため${delivered.droppedText}を足元へ置いた）`;
      } else if (delivered.baggedTotal > 0) {
        detailText = `${stLbl}を分解し、${delivered.baggedText}を回収した`;
      } else {
        detailText = `${stLbl}を分解し、持ち物がいっぱいのため${delivered.droppedText}を足元へ置いた`;
      }
      saveState();
      if (typeof window !== 'undefined' && typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
      return {
        ok: true,
        motionHint: 'interact',
        deconstructedStructureId: removed.id,
        deconstructedStructureCode: removed.code || '',
        recycleYield: yieldRes,
        recycleDelivered: delivered,
        actionLabel: `🔧 ${stLbl}を分解した`,
        physicalResult: detailText,
        outcomeMemo: `成功：${detailText}`
      };
    }

    // 2. 道具・移動装備の分解（装着中ガードあり・持ち物内の5〜1すべて対象・返却1個以上）
    if (cleanTarget) {
      const equippedHit = findEquippedSlotByTarget(cleanTarget);
      if (equippedHit) {
        const eqName = (equippedHit.item && equippedHit.item.name) ? equippedHit.item.name : cleanTarget;
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: `🔧 ${eqName}は身につけていて分解できなかった`,
          physicalResult: `${eqName}は身につけているためそのまま分解できなかった（先に外してから分解する必要がある）`
        };
      }
      const bagSlots = (AE.state && Array.isArray(AE.state.bag)) ? AE.state.bag : [];
      const qLow = cleanTarget.toLowerCase();
      let bestIdx = -1;
      let bestScore = -1;
      for (let i = 0; i < bagSlots.length; i++) {
        const s = bagSlots[i];
        if (!s || Number(s.count) <= 0 || !s.isCrafted || s.craftKind === 'food') continue;
        const idLow = String(s.id || '').trim().toLowerCase();
        const nameLow = String(s.name || '').trim().toLowerCase();
        let score = -1;
        if (idLow && qLow === idLow) score = 10000 + idLow.length;
        else if (nameLow && qLow === nameLow) score = 9000 + nameLow.length;
        else if (nameLow && (qLow.includes(nameLow) || nameLow.includes(qLow))) score = 5000 + Math.min(qLow.length, nameLow.length);
        if (score > bestScore) {
          bestScore = score;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        const slot = bagSlots[bestIdx];
        const itemName = String(slot.name || slot.id || '道具').trim();
        const yieldRes = getRecycleYield(slot, 0.5);
        if (yieldRes.yieldCount <= 0) {
          saveState();
          return {
            ok: false, motionHint: 'idle',
            actionLabel: `🔧 ${itemName}からは素材を戻せなかった`,
            physicalResult: `${itemName}は戻せる素材がないため分解しなかった`
          };
        }
        bagSlots.splice(bestIdx, 1);
        const delivered = deliverRecycleMaterials(yieldRes, pos);
        let detailText = '';
        if (delivered.baggedTotal > 0 && delivered.droppedTotal > 0) {
          detailText = `${itemName}を分解し、${delivered.baggedText}を回収した（持ち物がいっぱいのため${delivered.droppedText}を足元へ置いた）`;
        } else if (delivered.baggedTotal > 0) {
          detailText = `${itemName}を分解し、${delivered.baggedText}を回収した`;
        } else {
          detailText = `${itemName}を分解し、持ち物がいっぱいのため${delivered.droppedText}を足元へ置いた`;
        }
        saveState();
        if (typeof window !== 'undefined' && typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
        return {
          ok: true,
          motionHint: 'interact',
          deconstructedItemId: slot.id,
          deconstructedItemName: itemName,
          recycleYield: yieldRes,
          recycleDelivered: delivered,
          actionLabel: `🔧 ${itemName}を分解した`,
          physicalResult: detailText,
          outcomeMemo: `成功：${detailText}`
        };
      }
    }

    saveState();
    return {
      ok: false, motionHint: 'idle',
      actionLabel: '🔧 分解できる対象が見つからなかった',
      physicalResult: '指定した分解対象が手元や周囲に見つからなかった'
    };
  }

  function canBuildInCurrentPlace() {
    if (!AE.state) return false;
    if (AE.state.inWater || AE.state.carriedChest) return false;
    if (Number(AE.state.sleepTurnsLeft) > 0) return false;
    const VW = window.VoxelWorld;
    if (!VW) return false;
    const pos = getRobotPos();
    const insideBld = (typeof VW.getBuildingAt === 'function') ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld) return false;
    return true;
  }

  function canStartNewBuildNow() {
    if (!canBuildInCurrentPlace()) return false;
    if (countBuildMaterialsInBag() < 1) return false;
    const VW = window.VoxelWorld;
    const curCount = (VW && typeof VW.getStructures === 'function') ? VW.getStructures().length : 0;
    if (curCount >= BUILD_MAX_STRUCTURES) return false;
    if (countInProgressStructures() >= BUILD_MAX_IN_PROGRESS) return false;
    const pos = getRobotPos();
    const rotY = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const allowStackStep = countBuildMaterialsInBag() >= BUILD_COMPLETE_MIN_MATERIALS;
    return Boolean(findBuildPlacementCell(pos, null, rotY, allowStackStep));
  }

  function canUpgradeNearbyBuildNow() {
    if (!canBuildInCurrentPlace()) return false;
    if (countBuildMaterialsInBag() < 1) return false;
    const pos = getRobotPos();
    return findAdjacentUpgradeableStructures(pos).length > 0;
  }

  function canBuildNow() {
    return canStartNewBuildNow() || canUpgradeNearbyBuildNow();
  }

  function recordStructureSpatialMemory(st, actionType = 'build') {
    const VW = window.VoxelWorld;
    if (!VW || !st) return;
    recordSpatialPlace({
      key: `structure:${st.id}`,
      kind: 'structure',
      id: st.id,
      code: st.code || '',
      buildState: st.buildState || 'built',
      label: formatStructureDisplayLabel(st, true),
      x: st.x,
      y: st.y,
      z: st.z,
      anchorX: st.x,
      anchorY: st.y,
      anchorZ: st.z,
      actionType
    });
  }

  function expireTimedItemsOnNewDay(currentDay = getCurrentGameDaySafe()) {
    const dayNow = Math.max(1, Math.floor(Number(currentDay) || 1));
    const expiredMap = {};
    const expiredNameMap = {};
    const recordExpired = (id, count, displayName = '') => {
      if (!id || count <= 0) return;
      expiredMap[id] = (expiredMap[id] || 0) + count;
      if (displayName && !expiredNameMap[id]) expiredNameMap[id] = String(displayName);
    };

    if (Array.isArray(AE.state && AE.state.bag)) {
      for (let i = AE.state.bag.length - 1; i >= 0; i--) {
        const s = AE.state.bag[i];
        if (!s || !s.id || s.count <= 0) continue;
        const maxDays = getItemExpiryDays(s);
        if (maxDays <= 0) continue;
        const rawBorn = Number.isFinite(Number(s.obtainedDay))
          ? Number(s.obtainedDay)
          : (s.isCrafted && Number.isFinite(Number(s.craftedDay)) ? Number(s.craftedDay) : 1);
        const bornDay = Math.max(1, Math.floor(rawBorn));
        if ((dayNow - bornDay) >= maxDays) {
          const dispName = formatItemName(s, false);
          recordExpired(s.id, s.count, dispName);
          AE.state.bag.splice(i, 1);
        }
      }
    }

    const VW = window.VoxelWorld;
    if (VW && Array.isArray(VW.items)) {
      for (let i = VW.items.length - 1; i >= 0; i--) {
        const it = VW.items[i];
        if (!it || !it.id || it.count <= 0) continue;
        const maxDays = getItemExpiryDays(it);
        if (maxDays <= 0) continue;
        const rawBorn = Number.isFinite(Number(it.obtainedDay))
          ? Number(it.obtainedDay)
          : (it.isCrafted && Number.isFinite(Number(it.craftedDay)) ? Number(it.craftedDay) : 1);
        const bornDay = Math.max(1, Math.floor(rawBorn));
        if ((dayNow - bornDay) >= maxDays) {
          const dispName = formatItemName(it, false);
          recordExpired(it.id, it.count, dispName);
          VW.items.splice(i, 1);
        }
      }
    }

    const expiredNotes = Object.keys(expiredMap).map(id => {
      const name = expiredNameMap[id] || formatItemName(id, false);
      return `${name}×${expiredMap[id]}は日数が経って消滅した`;
    });
    if (expiredNotes.length > 0) {
      saveState();
      if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    }
    return { expiredMap, expiredNotes };
  }

  // 植物育成5段階テーブル（Step 8-2：1=種・芽〜5=完熟を全段階稼働し、既存果樹と単一窓口で統合管理）
  const PLANT_GROWTH_STAGE_TABLE = Object.freeze({
    1: Object.freeze({ stage: 1, key: 'sprout',  label: '種・芽', active: true }),
    2: Object.freeze({ stage: 2, key: 'leaf',    label: '若葉',   active: true }),
    3: Object.freeze({ stage: 3, key: 'growing', label: '成長',   active: true }),
    4: Object.freeze({ stage: 4, key: 'bearing', label: '実り',   active: true }),
    5: Object.freeze({ stage: 5, key: 'ripe',    label: '完熟',   active: true })
  });
  const PLANT_NATURE_TYPE_IDS = Object.freeze([
    'apple_tree', 'palm_tree', 'sakura_tree', 'cedar_tree', 'wildflower_patch'
  ]);

  function getPlantGrowthState(obj, opts = null) {
    if (!obj || typeof obj !== 'object') return null;
    const typeId = String(obj.typeId || '').trim().toLowerCase();
    const hasNum = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
    const o = (opts && typeof opts === 'object') ? opts : null;
    const hasMonthOverride = hasNum(o && o.month);

    // Step 8-2：オブジェクト側に有効な growthStage (1〜5) があれば優先参照
    // （季節植物への月指定シミュレート照会時は季節算出を優先し、種・芽からの育成中は明示段階を優先）
    if (hasNum(obj.growthStage)) {
      const explicitStage = Math.max(1, Math.min(5, Math.floor(Number(obj.growthStage))));
      const isSeasonalSim = hasMonthOverride && !obj.seedlingTrack && explicitStage >= 2
        && (typeId === 'sakura_tree' || typeId === 'wildflower_patch');
      if (!isSeasonalSim) {
        const info = PLANT_GROWTH_STAGE_TABLE[explicitStage] || PLANT_GROWTH_STAGE_TABLE[3];
        return {
          stage: info.stage,
          key: info.key,
          label: info.label,
          active: info.active,
          typeId,
          isExplicit: true
        };
      }
    }

    if (!PLANT_NATURE_TYPE_IDS.includes(typeId)) return null;

    const calNow = getCurrentCalendarSafe();
    const today = hasNum(o && o.day) ? Math.max(1, Math.floor(Number(o.day))) : calNow.day;
    let month = calNow.month;
    if (hasNum(o && o.month)) {
      month = Math.max(1, Math.min(12, Math.floor(Number(o.month))));
    } else if (hasNum(o && o.day) && typeof getCalendarInfo === 'function') {
      const c = getCalendarInfo(today, 0);
      if (c && Number.isFinite(c.month)) month = c.month;
    }

    const VW = window.VoxelWorld;
    const spec = (VW && typeof VW.getNatureSpec === 'function') ? VW.getNatureSpec(obj) : null;
    let stage = 3;
    if (spec && spec.harvest) {
      const harv = spec.harvest;
      const stock = Math.max(0, Math.floor(Number(obj.stockCount) || 0));
      const boostMonths = Array.isArray(harv.boostMonths) ? harv.boostMonths : [];
      const inBoost = boostMonths.includes(month);
      const normalQty = Math.max(1, Math.floor(Number(harv.normalQty) || 1));
      const boostQty = Math.max(normalQty, Math.floor(Number(harv.boostQty) || normalQty));
      const maxStock = inBoost ? boostQty : normalQty;
      if (stock > 0) {
        stage = (stock >= maxStock) ? 5 : 4;
      } else {
        const interval = Math.max(1, Math.floor(Number(harv.normalIntervalDays) || 5));
        const refDay = Math.max(Number(obj.lastRestockDay) || 1, Number(obj.lastHarvestDay) || 0);
        const elapsed = Math.max(0, today - refDay);
        const ratio = elapsed / interval;
        stage = (ratio >= 0.5) ? 3 : 2;
      }
    } else if (typeId === 'sakura_tree') {
      stage = (month >= 3 && month <= 5) ? 5 : 3;
    } else if (typeId === 'wildflower_patch') {
      stage = (month >= 3 && month <= 11) ? 4 : 2;
    } else if (typeId === 'cedar_tree') {
      stage = 3;
    }

    const info = PLANT_GROWTH_STAGE_TABLE[stage] || PLANT_GROWTH_STAGE_TABLE[3];
    return {
      stage: info.stage,
      key: info.key,
      label: info.label,
      active: info.active,
      typeId,
      isExplicit: false
    };
  }

  // 日跨ぎワールド更新フックの単一窓口（Step 2：将来の建築劣化 Step 4・植物育成 Step 8・風化 Step 9 の差し込み口）
  const dailyWorldUpdateHooks = [];

  function registerDailyWorldUpdateHook(fn, name = '') {
    if (typeof fn !== 'function') return null;
    const existing = dailyWorldUpdateHooks.find(h => h && h.fn === fn);
    if (!existing) {
      dailyWorldUpdateHooks.push({
        name: String(name || fn.name || `daily_hook_${dailyWorldUpdateHooks.length + 1}`),
        fn
      });
    }
    return function unregisterDailyWorldUpdateHook() {
      const idx = dailyWorldUpdateHooks.findIndex(h => h && h.fn === fn);
      if (idx >= 0) dailyWorldUpdateHooks.splice(idx, 1);
    };
  }

  // Step 4-1：道具・移動装備の耐久消耗ヘルパー（TOOL_DURABILITY_ENABLED=false 時は不変・ネタバレゼロ事実ログ）
  function buildItemWearFactNote(name, nextDurability) {
    const safeName = String(name || '道具').trim() || '道具';
    if (nextDurability <= 0) return `${safeName}が壊れてしまった`;
    if (nextDurability === 1) return `${safeName}がいまにも壊れそうだ`;
    if (nextDurability === 2) return `${safeName}の傷みが目立ってきた`;
    if (nextDurability === 3) return `${safeName}が少し傷んだ`;
    return '';
  }

  function consumeCraftedToolDurability(toolIdOrSlot, opts = null) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    const enabled = Boolean(o.forceEnable || CONST.TOOL_DURABILITY_ENABLED);
    if (!enabled) {
      return { consumed: false, broken: false, durability: null, note: '' };
    }
    const policy = getItemDurabilityPolicy(toolIdOrSlot);
    if (!policy || !policy.hasDurability) {
      return { consumed: false, broken: false, durability: null, note: '' };
    }
    const amount = Number.isFinite(Number(o.amount)) ? Math.max(1, Math.floor(Number(o.amount))) : 1;
    const bag = (AE.state && Array.isArray(AE.state.bag)) ? AE.state.bag : [];
    let idx = -1;
    if (toolIdOrSlot && typeof toolIdOrSlot === 'object') {
      idx = bag.indexOf(toolIdOrSlot);
      if (idx < 0 && toolIdOrSlot.id) {
        idx = bag.findIndex(s => s && s.isCrafted && s.craftKind !== 'food' && s.id === toolIdOrSlot.id);
      }
    } else {
      const tid = String(toolIdOrSlot || '').trim();
      if (tid) {
        idx = bag.findIndex(s => s && s.isCrafted && s.craftKind !== 'food' && s.id === tid);
      }
    }
    if (idx < 0) {
      return { consumed: false, broken: false, durability: null, note: '' };
    }
    const slot = bag[idx];
    const prevState = getItemDurabilityState(slot);
    const nextDur = Math.max(0, prevState.durability - amount);
    const itemName = String(slot.name || slot.id || '道具').trim();
    const note = (nextDur < prevState.durability) ? buildItemWearFactNote(itemName, nextDur) : '';
    if (nextDur <= 0) {
      bag.splice(idx, 1);
      setRecordedWearUseCount(slot.id, 0);
      if (typeof window !== 'undefined' && typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
      return { consumed: true, broken: true, itemId: slot.id, itemName, prevDurability: prevState.durability, durability: 0, note };
    }
    slot.durability = nextDur;
    if (typeof window !== 'undefined' && typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    return { consumed: true, broken: false, itemId: slot.id, itemName, prevDurability: prevState.durability, durability: nextDur, note };
  }

  function consumeEquippedSlotDurability(slotKey, opts = null) {
    const key = (typeof slotKey === 'string') ? slotKey.trim().toLowerCase() : '';
    if (!EQUIPMENT_SLOT_KEYS.includes(key)) {
      return { consumed: false, broken: false, slot: key, durability: null, note: '' };
    }
    const o = (opts && typeof opts === 'object') ? opts : {};
    const enabled = Boolean(o.forceEnable || CONST.TOOL_DURABILITY_ENABLED);
    if (!enabled) {
      return { consumed: false, broken: false, slot: key, durability: null, note: '' };
    }
    const eq = ensureEquipmentState();
    const item = eq && eq[key];
    if (!item || typeof item !== 'object') {
      return { consumed: false, broken: false, slot: key, durability: null, note: '' };
    }
    const policy = getItemDurabilityPolicy(item);
    if (!policy || !policy.hasDurability) {
      return { consumed: false, broken: false, slot: key, durability: null, note: '' };
    }
    const amount = Number.isFinite(Number(o.amount)) ? Math.max(1, Math.floor(Number(o.amount))) : 1;
    const prevState = getItemDurabilityState(item);
    const nextDur = Math.max(0, prevState.durability - amount);
    const fallbackLabel = (EQUIPMENT_SLOTS[key] && EQUIPMENT_SLOTS[key].label) ? EQUIPMENT_SLOTS[key].label : '装備';
    const itemName = String(item.name || item.id || fallbackLabel).trim();
    const note = (nextDur < prevState.durability) ? buildItemWearFactNote(itemName, nextDur) : '';
    if (nextDur <= 0) {
      eq[key] = null;
      if (key === 'wear') setRecordedWearUseCount(item.id, 0);
      if (typeof window !== 'undefined' && typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
      return { consumed: true, broken: true, slot: key, itemId: item.id, itemName, prevDurability: prevState.durability, durability: 0, note };
    }
    item.durability = nextDur;
    if (typeof window !== 'undefined' && typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    return { consumed: true, broken: false, slot: key, itemId: item.id, itemName, prevDurability: prevState.durability, durability: nextDur, note };
  }

  function recordEquippedWearUse(opts = null) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    const enabled = Boolean(o.forceEnable || CONST.TOOL_DURABILITY_ENABLED);
    const eq = ensureEquipmentState();
    const wear = eq && eq.wear;
    if (!wear || typeof wear !== 'object') {
      return { recorded: false, consumed: false, broken: false, useCount: 0, durability: null, note: '' };
    }
    if (!enabled) {
      return {
        recorded: false,
        consumed: false,
        broken: false,
        useCount: getRecordedWearUseCount(wear.id, wear.wearUseCount),
        durability: getItemDurabilityState(wear).durability,
        note: ''
      };
    }
    const uses = Number.isFinite(Number(o.uses)) ? Math.max(1, Math.floor(Number(o.uses))) : 1;
    const prevCount = getRecordedWearUseCount(wear.id, wear.wearUseCount);
    const total = prevCount + uses;
    const durDrops = Math.floor(total / WEAR_USES_PER_DURABILITY);
    const remCount = total % WEAR_USES_PER_DURABILITY;
    if (durDrops <= 0) {
      wear.wearUseCount = setRecordedWearUseCount(wear.id, remCount);
      return {
        recorded: true,
        consumed: false,
        broken: false,
        itemId: wear.id,
        itemName: String(wear.name || wear.id || '衣服').trim(),
        useCount: wear.wearUseCount,
        durability: getItemDurabilityState(wear).durability,
        note: ''
      };
    }
    const res = consumeEquippedSlotDurability('wear', { amount: durDrops, forceEnable: Boolean(o.forceEnable) });
    if (!res.broken && eq.wear && eq.wear.id === wear.id) {
      eq.wear.wearUseCount = setRecordedWearUseCount(wear.id, remCount);
    } else {
      setRecordedWearUseCount(wear.id, 0);
    }
    return Object.assign({}, res, {
      recorded: true,
      useCount: res.broken ? 0 : remCount
    });
  }

  function consumeEquippedMobilityDurability(stepsMoved = 1, opts = null) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    const enabled = Boolean(o.forceEnable || CONST.TOOL_DURABILITY_ENABLED);
    if (!enabled) {
      return { consumed: false, broken: false, durability: null, note: '' };
    }
    const steps = Number.isFinite(Number(stepsMoved)) ? Math.max(0, Math.floor(Number(stepsMoved))) : 0;
    const baseWalkLimit = Number.isFinite(Number(CONST.WALK_MAX_STEP)) ? Math.max(1, Math.floor(Number(CONST.WALK_MAX_STEP))) : 5;
    if (steps <= 0 || (!o.forceSteps && steps <= baseWalkLimit)) {
      return { consumed: false, broken: false, durability: null, note: '' };
    }
    return consumeEquippedSlotDurability('mobility', o);
  }

  // Step 4-1：日跨ぎ建築劣化処理（STRUCTURE_DECAY_ENABLED=false 時は不変・0で消滅させず機能停止）
  function applyDailyStructureDecay(opts = null) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    const enabled = Boolean(o.forceDecay || CONST.STRUCTURE_DECAY_ENABLED);
    if (!enabled) {
      return { ran: false, decayedCount: 0, disabledCount: 0, decayNotes: [] };
    }
    const VW = window.VoxelWorld;
    if (!VW || typeof VW.getStructures !== 'function' || typeof VW.updateStructure !== 'function') {
      return { ran: false, decayedCount: 0, disabledCount: 0, decayNotes: [] };
    }
    const deltaDays = Number.isFinite(Number(o.deltaDays)) ? Math.max(1, Math.floor(Number(o.deltaDays))) : 1;
    const weatherKey = (typeof o.weatherKey === 'string' && o.weatherKey.trim())
      ? o.weatherKey.trim().toLowerCase()
      : ((typeof window !== 'undefined' && typeof window.getWeatherKey === 'function') ? window.getWeatherKey() : 'sunny');
    const dailyLoss = Number.isFinite(Number(o.dailyLoss))
      ? Math.max(1, Math.floor(Number(o.dailyLoss)))
      : (weatherKey === 'rain' ? 2 : 1);
    const totalLoss = dailyLoss * deltaDays;

    const list = VW.getStructures().slice();
    let decayedCount = 0;
    let disabledCount = 0;
    const decayNotes = [];

    for (let i = 0; i < list.length; i++) {
      const st = list[i];
      if (!st || st.buildState !== 'built') continue;
      const prevCond = getStructureConditionState(st);
      if (prevCond.durability <= 0) continue;
      const nextDur = Math.max(0, prevCond.durability - totalLoss);
      if (nextDur === prevCond.durability) continue;
      const updated = VW.updateStructure(st.id, { durability: nextDur });
      if (!updated) continue;
      decayedCount += 1;
      const nextCond = getStructureConditionState(updated);
      const lbl = (typeof VW.formatStructureLabel === 'function')
        ? VW.formatStructureLabel(updated, true)
        : `[${updated.code || 'S1'}]${updated.name || '建築物'}`;
      if (nextCond.conditionTier === 0 && prevCond.conditionTier > 0) {
        disabledCount += 1;
        decayNotes.push(`${lbl}が傷んで使えなくなった`);
      } else if (nextCond.conditionTier < prevCond.conditionTier) {
        if (nextCond.conditionTier === 1) {
          decayNotes.push(`${lbl}がいまにも崩れそうだ`);
        } else if (nextCond.conditionTier === 2) {
          decayNotes.push(`${lbl}の傷みが目立ってきた`);
        } else if (nextCond.conditionTier === 3) {
          decayNotes.push(weatherKey === 'rain' ? `${lbl}が雨風で少し傷んだ` : `${lbl}が少し傷んだ`);
        }
      }
    }

    return {
      ran: true,
      decayedCount,
      disabledCount,
      decayNotes
    };
  }

  // ============================================================================
  // Step 9-1：保護領域ガード・地面アイテム保護・日跨ぎ風化（activeHazard と完全分離）
  // ============================================================================
  const HAZARD_PROTECTED_GROUND_ITEM_IDS = Object.freeze([
    'apple', 'coconut', 'fish', 'onigiri', 'water_bottle', 'empty_water_bottle',
    'spring_item', 'gem', 'fishing_rod', 'seed'
  ]);

  function isProtectedHazardCell(x, y, z) {
    const ix = Math.round(Number(x));
    const iy = Math.round(Number(y));
    const iz = Math.round(Number(z));
    if (!Number.isFinite(ix) || !Number.isFinite(iy) || !Number.isFinite(iz)) return true;

    // 地下2段目以下（y <= -2）は島地盤として完全保護
    if (iy <= -2) return true;

    // 初期スポーン座標 (2, 0, 2) 周辺の足場を保護
    if (Math.abs(ix - 2) <= 1 && Math.abs(iz - 2) <= 1 && (iy === 0 || iy === -1)) return true;

    // キャラ現在位置および真下地面を保護（落下死防止）
    const rPos = getRobotPos();
    if (rPos && ix === Math.round(rPos.x) && iz === Math.round(rPos.z) && (iy === Math.round(rPos.y) || iy === Math.round(rPos.y) - 1)) {
      return true;
    }

    const VW = window.VoxelWorld;
    if (!VW) return true;
    const B = VW.CONST && VW.CONST.BLOCK;
    if (B && typeof VW.get === 'function' && typeof VW.inBounds === 'function' && VW.inBounds(ix, iy, iz)) {
      const blk = VW.get(ix, iy, iz);
      if (blk === B.SPRING || blk === B.NATURE || blk === B.BUILDING || blk === B.CHEST || blk === B.SIGN || blk === B.STRUCTURE) {
        return true;
      }
    }

    // 自然の湧き水（既定 (6,0,0) 含む）とその直下＆周囲8マス足場を完全保護
    const springs = (Array.isArray(VW.naturalSprings) && VW.naturalSprings.length > 0)
      ? VW.naturalSprings
      : [VW.DEFAULT_NATURAL_SPRING_POS || { x: 6, y: 0, z: 0 }];
    for (let i = 0; i < springs.length; i++) {
      const sp = springs[i];
      if (!sp) continue;
      const sx = Math.round(Number(sp.x) || 0);
      const sy = Math.round(Number(sp.y) || 0);
      const sz = Math.round(Number(sp.z) || 0);
      if (Math.abs(ix - sx) <= 1 && Math.abs(iz - sz) <= 1 && (iy === sy || iy === sy - 1)) {
        return true;
      }
    }

    // 自然物10種（N1〜N10）の本体および直下地面を完全保護
    const natures = Array.isArray(VW.natureObjects) ? VW.natureObjects : [];
    for (let i = 0; i < natures.length; i++) {
      const obj = natures[i];
      if (!obj) continue;
      const nx = Math.round(Number(obj.x) || 0);
      const ny = Math.round(Number(obj.y) || 0);
      const nz = Math.round(Number(obj.z) || 0);
      const nh = Math.max(1, Math.floor(Number(obj.h) || 1));
      if (ix === nx && iz === nz && iy >= ny - 1 && iy <= ny + nh - 1) {
        return true;
      }
    }

    // AI建築物の本体および直下地面を保護
    const structs = (typeof VW.getStructures === 'function') ? VW.getStructures() : (Array.isArray(VW.structures) ? VW.structures : []);
    for (let i = 0; i < structs.length; i++) {
      const st = structs[i];
      if (!st) continue;
      const sx = Math.round(Number(st.x) || 0);
      const sy = Math.round(Number(st.y) || 0);
      const sz = Math.round(Number(st.z) || 0);
      if (ix === sx && iz === sz && (iy === sy || iy === sy - 1)) {
        return true;
      }
    }

    // 既存施設ON時の建物・宝箱・看板の直下地面も保護
    if (isLegacyFacilitiesEnabled()) {
      const buildings = Array.isArray(VW.BUILDINGS) ? VW.BUILDINGS : [];
      for (let i = 0; i < buildings.length; i++) {
        const b = buildings[i];
        if (!b || b.fallenOut) continue;
        const bx = Math.round(Number(b.x) || 0);
        const by = Math.round(Number.isFinite(b.y) ? b.y : (b.baseY || 0));
        const bz = Math.round(Number(b.z) || 0);
        if (ix === bx && iz === bz && (iy === by || iy === by - 1)) return true;
      }
      const chests = Array.isArray(VW.chests) ? VW.chests : [];
      for (let i = 0; i < chests.length; i++) {
        const c = chests[i];
        if (!c) continue;
        const cx = Math.round(Number(c.x) || 0);
        const cy = Math.round(Number(c.y) || 0);
        const cz = Math.round(Number(c.z) || 0);
        if (ix === cx && iz === cz && (iy === cy || iy === cy - 1)) return true;
      }
    }

    return false;
  }

  function isProtectedGroundItem(item) {
    if (!item || typeof item !== 'object') return true;
    if (item.isCrafted) return true;
    if (item.equipSlot) return true;
    const id = String(item.id || item.itemId || '').trim().toLowerCase();
    if (!id) return true;
    if (HAZARD_PROTECTED_GROUND_ITEM_IDS.includes(id)) return true;
    if (typeof isFullGaugeFoodItem === 'function' && isFullGaugeFoodItem(item)) return true;
    if (isProtectedHazardCell(item.x, item.y, item.z)) return true;
    return false;
  }

  function resolveWeatheringScale(envOrOpts = null) {
    const o = (envOrOpts && typeof envOrOpts === 'object') ? envOrOpts : {};
    if (Number.isFinite(Number(o.weatheringScale)) && Number(o.weatheringScale) >= 1) {
      return Math.max(1, Math.min(5, Math.floor(Number(o.weatheringScale))));
    }
    const env = (typeof window !== 'undefined' && typeof window.getEnvironmentState === 'function')
      ? window.getEnvironmentState({
        weatherKey: (typeof o.weatherKey === 'string' && o.weatherKey) ? o.weatherKey : undefined,
        windTier: Number.isFinite(Number(o.windTier)) ? Number(o.windTier) : undefined
      })
      : null;
    const wKey = (env && env.weatherKey) ? env.weatherKey : (o.weatherKey || 'sunny');
    const windTier = (env && Number.isFinite(env.windTier)) ? env.windTier : (Number(o.windTier) || 1);
    let scale = 1;
    if (wKey === 'cloudy') scale += 1;
    else if (wKey === 'rain') scale += 2;
    if (windTier >= 5) scale += 2;
    else if (windTier >= 3) scale += 1;
    return Math.max(1, Math.min(5, scale));
  }

  function applyDailyWeathering(opts = null) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    const day = Number.isFinite(Number(o.day)) ? Math.max(1, Math.floor(Number(o.day))) : getCurrentGameDaySafe();
    const forceWeathering = Boolean(o.forceWeathering);

    // 同日冪等性ガード：同じ日に二重実行しない
    const prevW = (typeof window !== 'undefined' && typeof window.getLastWeatheringState === 'function')
      ? window.getLastWeatheringState()
      : null;
    if (!forceWeathering && prevW && prevW.day === day) {
      return {
        ran: false,
        skippedIdempotent: true,
        day,
        scale: prevW.scale,
        collapsedCount: 0,
        decayedItemCount: 0,
        weatheringNotes: []
      };
    }

    const scale = resolveWeatheringScale(o);
    const table = (typeof window !== 'undefined' && window.WEATHERING_SCALE_TABLE) ? window.WEATHERING_SCALE_TABLE : null;
    const spec = (table && table[scale]) ? table[scale] : { scale, maxSoilCollapse: 1, maxItemDecay: 0 };
    const maxSoilCollapse = Math.max(0, Math.floor(Number(spec.maxSoilCollapse) || 0));
    const maxItemDecay = Math.max(0, Math.floor(Number(spec.maxItemDecay) || 0));

    const VW = window.VoxelWorld;
    let collapsedCount = 0;
    let decayedItemCount = 0;
    const weatheringNotes = [];

    // 1. 保護領域外の表層 LOOSE_SOIL を規模に応じ 1〜3マス崩して平らに戻す
    if (VW && VW.CONST && VW.CONST.BLOCK && typeof VW.get === 'function' && typeof VW.set === 'function' && maxSoilCollapse > 0) {
      const B = VW.CONST.BLOCK;
      const minX = Number.isFinite(VW.CONST.MIN_X) ? VW.CONST.MIN_X : -10;
      const maxX = Number.isFinite(VW.CONST.MAX_X) ? VW.CONST.MAX_X : 14;
      const minZ = Number.isFinite(VW.CONST.MIN_Z) ? VW.CONST.MIN_Z : -10;
      const maxZ = Number.isFinite(VW.CONST.MAX_Z) ? VW.CONST.MAX_Z : 14;
      const maxY = Number.isFinite(VW.CONST.MAX_Y) ? VW.CONST.MAX_Y : 24;

      outerSoil:
      for (let y = maxY; y >= 0; y--) {
        for (let x = minX; x <= maxX; x++) {
          for (let z = minZ; z <= maxZ; z++) {
            if (collapsedCount >= maxSoilCollapse) break outerSoil;
            if (VW.get(x, y, z) !== B.LOOSE_SOIL) continue;
            // 表層のみ対象（上にブロックが積まれている場合は崩さない）
            if (y < maxY && VW.get(x, y + 1, z) !== B.AIR) continue;
            if (isProtectedHazardCell(x, y, z)) continue;
            VW.set(x, y, z, B.AIR);
            collapsedCount += 1;
          }
        }
      }
      if (collapsedCount > 0 && typeof VW.settleGravityStructures === 'function') {
        VW.settleGravityStructures();
      }
    }

    // 2. 保護除外外の地面基本素材を最小限（0〜2個）だけ風化減少させる
    if (VW && Array.isArray(VW.items) && maxItemDecay > 0) {
      for (let i = VW.items.length - 1; i >= 0 && decayedItemCount < maxItemDecay; i--) {
        const it = VW.items[i];
        if (isProtectedGroundItem(it)) continue;
        const cnt = Math.max(1, Math.floor(Number(it.count) || 1));
        if (cnt > 1) {
          it.count = cnt - 1;
        } else {
          VW.items.splice(i, 1);
        }
        decayedItemCount += 1;
      }
    }

    if (typeof window !== 'undefined' && typeof window.setLastWeatheringState === 'function') {
      window.setLastWeatheringState({
        day,
        scale,
        collapsedCount,
        decayedItemCount
      });
    }

    if (collapsedCount > 0) {
      weatheringNotes.push('積まれていた土が少し崩れて平らになった');
    }
    if (decayedItemCount > 0) {
      weatheringNotes.push('地面に置かれたままの素材が少し風化した');
    }

    return {
      ran: true,
      skippedIdempotent: false,
      day,
      scale,
      collapsedCount,
      decayedItemCount,
      weatheringNotes
    };
  }

  // ============================================================================
  // Step 9-2：地震・津波・噴火（規模 1〜5）の1回衝撃・収束恵み（多重発火ゼロ・保護厳守）
  // ============================================================================
  function isTsunamiCoastalLowlandCell(x, y, z) {
    const ix = Math.round(Number(x));
    const iy = Math.round(Number(y));
    const iz = Math.round(Number(z));
    if (!Number.isFinite(ix) || !Number.isFinite(iy) || !Number.isFinite(iz)) return false;
    // 高台（y >= 1）は安全
    if (iy >= 1) return false;
    const VW = window.VoxelWorld;
    const minX = (VW && VW.CONST && Number.isFinite(VW.CONST.MIN_X)) ? VW.CONST.MIN_X : -10;
    const maxX = (VW && VW.CONST && Number.isFinite(VW.CONST.MAX_X)) ? VW.CONST.MAX_X : 14;
    const minZ = (VW && VW.CONST && Number.isFinite(VW.CONST.MIN_Z)) ? VW.CONST.MIN_Z : -10;
    const maxZ = (VW && VW.CONST && Number.isFinite(VW.CONST.MAX_Z)) ? VW.CONST.MAX_Z : 14;
    const distFromEdge = Math.min(ix - minX, maxX - ix, iz - minZ, maxZ - iz);
    // 外周3マス幅（distFromEdge <= 2）のみ海際対象（島中央は安全）
    return distFromEdge <= 2;
  }

  function findSafeHazardDropSpot(opts = null) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    const coastalOnly = Boolean(o.coastalOnly);
    const excludeKeys = o.excludeKeys || new Set();
    const VW = window.VoxelWorld;
    if (!VW || !VW.CONST || !VW.CONST.BLOCK || typeof VW.get !== 'function') return null;
    const B = VW.CONST.BLOCK;
    const minX = Number.isFinite(VW.CONST.MIN_X) ? VW.CONST.MIN_X : -10;
    const maxX = Number.isFinite(VW.CONST.MAX_X) ? VW.CONST.MAX_X : 14;
    const minZ = Number.isFinite(VW.CONST.MIN_Z) ? VW.CONST.MIN_Z : -10;
    const maxZ = Number.isFinite(VW.CONST.MAX_Z) ? VW.CONST.MAX_Z : 14;
    const occupiedItem = new Set();
    if (Array.isArray(VW.items)) {
      for (let i = 0; i < VW.items.length; i++) {
        const it = VW.items[i];
        if (it) occupiedItem.add(`${Math.round(it.x)},${Math.round(it.y)},${Math.round(it.z)}`);
      }
    }
    for (let x = minX; x <= maxX; x++) {
      for (let z = minZ; z <= maxZ; z++) {
        const y = 0;
        const key = `${x},${y},${z}`;
        if (excludeKeys.has(key) || occupiedItem.has(key)) continue;
        if (coastalOnly && !isTsunamiCoastalLowlandCell(x, y, z)) continue;
        if (isProtectedHazardCell(x, y, z)) continue;
        if (VW.get(x, y, z) !== B.AIR) continue;
        const below = VW.get(x, y - 1, z);
        if (below === B.AIR || below === B.SPRING) continue;
        return { x, y, z };
      }
    }
    return null;
  }

  function applySafeStructureHazardDamage(st, rawLoss) {
    const VW = window.VoxelWorld;
    if (!st || st.buildState !== 'built' || !VW || typeof VW.updateStructure !== 'function') return null;
    const cond = getStructureConditionState(st);
    if (cond.durability <= 0) return null;
    const maxDur = Math.max(1, Number(cond.maxDurability) || 20);
    // 一撃全壊しない上限キャップ（最大耐久の45%まで、最低1）
    const singleHitCap = Math.max(1, Math.floor(maxDur * 0.45));
    const loss = Math.max(1, Math.min(Math.floor(Number(rawLoss) || 1), singleHitCap));
    const nextDur = Math.max(0, cond.durability - loss);
    if (nextDur === cond.durability) return null;
    const updated = VW.updateStructure(st.id, { durability: nextDur });
    if (!updated) return null;
    const nextCond = getStructureConditionState(updated);
    const lbl = (typeof VW.formatStructureLabel === 'function')
      ? VW.formatStructureLabel(updated, true)
      : `[${updated.code || 'S1'}]${updated.name || '建築物'}`;
    return {
      structure: updated,
      loss: cond.durability - nextDur,
      becameDisabled: (nextCond.conditionTier === 0 && cond.conditionTier > 0),
      label: lbl
    };
  }

  function applyHazardImpactOnce(hazardOverride = null) {
    const cur = (hazardOverride && typeof hazardOverride === 'object')
      ? hazardOverride
      : ((typeof window !== 'undefined' && typeof window.getHazardState === 'function') ? window.getHazardState() : null);
    if (!cur || !cur.kind || cur.phase !== 'active' || cur.impactApplied) {
      return { applied: false, kind: cur ? cur.kind : null, scale: cur ? cur.scale : 0, affectedStructures: 0, collapsedSoil: 0, droppedItems: [], notes: [] };
    }

    const VW = window.VoxelWorld;
    const B = VW && VW.CONST && VW.CONST.BLOCK;
    const scale = Math.max(1, Math.min(5, Math.floor(Number(cur.scale) || 1)));
    let affectedStructures = 0;
    let collapsedSoil = 0;
    const droppedItems = [];
    const notes = [];

    if (cur.kind === 'quake') {
      const loss = scale >= 4 ? (5 + scale) : (2 + scale);
      const structs = (VW && typeof VW.getStructures === 'function') ? VW.getStructures().slice() : [];
      for (let i = 0; i < structs.length; i++) {
        const res = applySafeStructureHazardDamage(structs[i], loss);
        if (res) {
          affectedStructures += 1;
          if (res.becameDisabled) notes.push(`${res.label}が揺れで傷んで使えなくなった`);
        }
      }
      // 規模4〜5のみ保護外表層の LOOSE_SOIL を最大数マス崩す
      if (scale >= 4 && VW && B && typeof VW.get === 'function' && typeof VW.set === 'function') {
        const maxCollapse = scale >= 5 ? 4 : 2;
        const minX = Number.isFinite(VW.CONST.MIN_X) ? VW.CONST.MIN_X : -10;
        const maxX = Number.isFinite(VW.CONST.MAX_X) ? VW.CONST.MAX_X : 14;
        const minZ = Number.isFinite(VW.CONST.MIN_Z) ? VW.CONST.MIN_Z : -10;
        const maxZ = Number.isFinite(VW.CONST.MAX_Z) ? VW.CONST.MAX_Z : 14;
        const maxY = Number.isFinite(VW.CONST.MAX_Y) ? VW.CONST.MAX_Y : 24;
        outerQuakeSoil:
        for (let y = maxY; y >= 0; y--) {
          for (let x = minX; x <= maxX; x++) {
            for (let z = minZ; z <= maxZ; z++) {
              if (collapsedSoil >= maxCollapse) break outerQuakeSoil;
              if (VW.get(x, y, z) !== B.LOOSE_SOIL) continue;
              if (y < maxY && VW.get(x, y + 1, z) !== B.AIR) continue;
              if (isProtectedHazardCell(x, y, z)) continue;
              VW.set(x, y, z, B.AIR);
              collapsedSoil += 1;
            }
          }
        }
        if (collapsedSoil > 0 && typeof VW.settleGravityStructures === 'function') {
          VW.settleGravityStructures();
        }
      }
      notes.unshift(scale >= 4 ? '地面が大きく揺れた' : '地面が揺れた');
    } else if (cur.kind === 'tsunami') {
      const loss = scale >= 4 ? (6 + scale) : (3 + scale);
      const structs = (VW && typeof VW.getStructures === 'function') ? VW.getStructures().slice() : [];
      for (let i = 0; i < structs.length; i++) {
        const st = structs[i];
        if (!st || !isTsunamiCoastalLowlandCell(st.x, st.y, st.z)) continue;
        const res = applySafeStructureHazardDamage(st, loss);
        if (res) {
          affectedStructures += 1;
          if (res.becameDisabled) notes.push(`${res.label}が波で傷んで使えなくなった`);
        }
      }
      notes.unshift('高い波が岸辺へ押し寄せた');
    } else if (cur.kind === 'eruption') {
      if (scale >= 4 && VW && Array.isArray(VW.items)) {
        const spot = findSafeHazardDropSpot({ coastalOnly: false });
        if (spot) {
          VW.items.push({
            id: 'stone',
            name: '石',
            x: spot.x,
            y: spot.y,
            z: spot.z,
            count: 1,
            obtainedDay: getCurrentGameDaySafe()
          });
          droppedItems.push({ id: 'stone', name: '石', x: spot.x, y: spot.y, z: spot.z });
          notes.push('空から小さな石が地面へ落ちた');
        }
      }
      notes.unshift('空から灰が降り始めた');
    }

    if (typeof window !== 'undefined' && typeof window.setHazardState === 'function') {
      const latest = (typeof window.getHazardState === 'function') ? window.getHazardState() : cur;
      if (latest && latest.kind === cur.kind && latest.phase === 'active') {
        window.setHazardState(Object.assign({}, latest, { impactApplied: true }));
      }
    }

    return {
      applied: true,
      kind: cur.kind,
      scale,
      affectedStructures,
      collapsedSoil,
      droppedItems,
      notes
    };
  }

  function applyHazardAftermathOnce(endedHazard = null) {
    if (!endedHazard || typeof endedHazard !== 'object' || !endedHazard.kind || endedHazard.aftermathApplied) {
      return { applied: false, kind: endedHazard ? endedHazard.kind : null, scale: endedHazard ? endedHazard.scale : 0, droppedItems: [], notes: [] };
    }
    const kind = endedHazard.kind;
    const scale = Math.max(1, Math.min(5, Math.floor(Number(endedHazard.scale) || 1)));
    const droppedItems = [];
    const notes = [];
    const VW = window.VoxelWorld;

    if (kind === 'tsunami' && VW && Array.isArray(VW.items)) {
      const dropCount = scale >= 3 ? 2 : 1;
      const excludeKeys = new Set();
      for (let i = 0; i < dropCount; i++) {
        const spot = findSafeHazardDropSpot({ coastalOnly: true, excludeKeys });
        if (!spot) break;
        excludeKeys.add(`${spot.x},${spot.y},${spot.z}`);
        const isDriftwood = (i === 0);
        const itemDef = isDriftwood ? { id: 'driftwood', name: '流木' } : { id: 'stone', name: '石' };
        VW.items.push({
          id: itemDef.id,
          name: itemDef.name,
          x: spot.x,
          y: spot.y,
          z: spot.z,
          count: 1,
          obtainedDay: getCurrentGameDaySafe()
        });
        droppedItems.push({ id: itemDef.id, name: itemDef.name, x: spot.x, y: spot.y, z: spot.z });
      }
      if (droppedItems.length > 0) {
        notes.push('波が引いたあとの岸辺に流れ着いたものがある');
      } else {
        notes.push('高い波が静まった');
      }
    } else if (kind === 'quake') {
      notes.push('地面の揺れがおさまった');
    } else if (kind === 'eruption') {
      notes.push('空の灰が少しずつ晴れてきた');
    }

    endedHazard.aftermathApplied = true;
    return {
      applied: true,
      kind,
      scale,
      droppedItems,
      notes
    };
  }

  // Step 11-1 / 11-2：動く住人・生き物・敵対キャラ共通土台＋住人1種・生き物2種実稼働（残り1枠は Step 11-3 敵対用に温存）
  const ENTITY_CATALOG = Object.freeze({
    resident_traveler: Object.freeze({
      kind: 'resident_traveler',
      faction: 'friendly',
      name: 'たびの住人',
      icon: '🧑',
      categoryLabel: '住人',
      habitatLabel: '島の平地',
      summaryText: '島をのんびり散歩している旅の住人。',
      behaviorHint: '話しかけたり、持ち物を渡したり、一緒に遊ぶと仲良くなれる',
      visionIdleText: 'のんびり辺りを見ている',
      visionWanderText: 'のんびり歩いている',
      visionFriendlyText: 'うれしそうに手をふっている',
      giftItemIds: Object.freeze(['branch', 'stone', 'apple']),
      preferredFoodBonus: true,
      maxHp: 3,
      spawnCandidates: Object.freeze([
        { x: 7, y: 0, z: -3 },
        { x: 8, y: 0, z: -3 },
        { x: 7, y: 0, z: -2 },
        { x: 9, y: 0, z: -2 }
      ]),
      design: Object.freeze({ style: 'resident', color: '#38bdf8', accentColor: '#fef08a', scale: 0.94 })
    }),
    critter_squirrel: Object.freeze({
      kind: 'critter_squirrel',
      faction: 'neutral',
      name: 'しまリス',
      icon: '🐿️',
      categoryLabel: '生き物',
      habitatLabel: '木や草地のそば',
      summaryText: '大きな尻尾をふりながら島をきょろきょろ歩く小さなリス。',
      behaviorHint: 'そっとなでたり、木の実や食べ物を渡したり、一緒に遊ぶと懐いてくれる',
      visionIdleText: 'きょろきょろしている',
      visionWanderText: 'ちょこちょこ歩いている',
      visionFriendlyText: 'しっぽをふって近づいてくる',
      giftItemIds: Object.freeze(['branch', 'grass', 'apple']),
      preferredFoodBonus: true,
      maxHp: 2,
      spawnCandidates: Object.freeze([
        { x: -8, y: 0, z: 4 },
        { x: -8, y: 0, z: 5 },
        { x: -7, y: 0, z: 4 },
        { x: -7, y: 0, z: 5 }
      ]),
      design: Object.freeze({ style: 'critter', color: '#b45309', accentColor: '#fde68a', scale: 0.72 })
    }),
    critter_seabird: Object.freeze({
      kind: 'critter_seabird',
      faction: 'neutral',
      name: 'うみどり',
      icon: '🕊️',
      categoryLabel: '生き物',
      habitatLabel: '海辺ちかくの平地',
      summaryText: '潮風のふく海際を歩く白い海鳥。',
      behaviorHint: 'そっとなでたり、魚や食べ物を渡したり、一緒に遊ぶと懐いてくれる',
      visionIdleText: '羽をやすめている',
      visionWanderText: '海辺のほうを歩いている',
      visionFriendlyText: '羽をひらいてうれしそうにしている',
      giftItemIds: Object.freeze(['stone', 'driftwood', 'grass']),
      preferredFoodBonus: true,
      maxHp: 2,
      spawnCandidates: Object.freeze([
        { x: 12, y: 0, z: 7 },
        { x: 12, y: 0, z: 8 },
        { x: 11, y: 0, z: 7 },
        { x: 12, y: 0, z: 6 }
      ]),
      design: Object.freeze({ style: 'seabird', color: '#f8fafc', accentColor: '#f59e0b', scale: 0.78 })
    }),
    hostile_shadow: Object.freeze({
      kind: 'hostile_shadow',
      faction: 'hostile',
      name: 'かげの生き物',
      icon: '👾',
      categoryLabel: '夜の生き物',
      habitatLabel: '夜の島の平地',
      summaryText: '暗くなった島に現れる、黒紫色の影のような生き物。',
      behaviorHint: '近づきすぎると危ない。石などを投げたり、近くで追い払うと退去する',
      visionIdleText: 'じっとこちらを見ている',
      visionWanderText: 'こちらへ近づいてくる',
      visionAlertText: '低くうなって身構えている',
      visionFleeText: 'ひるんで後ずさっている',
      giftItemIds: Object.freeze([]),
      maxHp: 2,
      spawnCandidates: Object.freeze([
        { x: -7, y: 0, z: -3 },
        { x: 9, y: 0, z: -6 },
        { x: -8, y: 0, z: -7 },
        { x: 10, y: 0, z: 3 }
      ]),
      design: Object.freeze({ style: 'hostile', color: '#3b0764', accentColor: '#dc2626', scale: 0.96 })
    })
  });

  const ENTITY_AUTO_SPAWN_KINDS = Object.freeze([
    'resident_traveler',
    'critter_squirrel',
    'critter_seabird'
  ]);
  const ENTITY_PEACEFUL_MAX_COUNT = 3; // 最大4体枠のうち3体を住人・生き物に使用
  const HOSTILE_SAFE_START_DAYS = 5;   // 1〜5日目は序盤保護で敵対不発
  const HOSTILE_MAX_COUNT = 1;         // 敵対は同時最大1体まで
  const HOSTILE_ATTACK_COOLDOWN_TURNS = 3;

  const ENTITY_STEP_DIRS_4 = Object.freeze([
    { dx: 1, dz: 0 },
    { dx: -1, dz: 0 },
    { dx: 0, dz: 1 },
    { dx: 0, dz: -1 }
  ]);

  function getEntitySpec(kindOrObj) {
    if (!kindOrObj) return null;
    const key = (typeof kindOrObj === 'string') ? kindOrObj.trim() : String(kindOrObj.kind || '').trim();
    return (key && ENTITY_CATALOG[key]) ? ENTITY_CATALOG[key] : null;
  }

  function markEntityDiscovered(ent) {
    if (!ent || !ent.id) return false;
    const VW = window.VoxelWorld;
    let changed = false;
    if (!ent.discovered) {
      if (VW && typeof VW.updateEntity === 'function') {
        VW.updateEntity(ent.id, { discovered: true });
      } else {
        ent.discovered = true;
      }
      changed = true;
    }
    if (AE.state) {
      if (!AE.state.recognizedKinds || typeof AE.state.recognizedKinds !== 'object') {
        AE.state.recognizedKinds = {};
      }
      if (ent.kind && !AE.state.recognizedKinds[`entity:${ent.kind}`]) {
        AE.state.recognizedKinds[`entity:${ent.kind}`] = true;
        changed = true;
      }
    }
    if (ent.kind && typeof window !== 'undefined' && typeof window.recordEntityDiscoveredToDex === 'function') {
      try { window.recordEntityDiscoveredToDex(ent.kind); } catch (e) {}
    }
    return changed;
  }

  function describeEntityStateForVision(ent) {
    if (!ent) return 'そこにいる';
    const spec = getEntitySpec(ent);
    const st = String(ent.state || 'idle');
    if (spec) {
      if (st === 'alert') return spec.visionAlertText || '身構えている';
      if (st === 'flee') return spec.visionFleeText || 'ひるんで後ずさっている';
      if (st === 'friendly') return spec.visionFriendlyText || 'うれしそうにしている';
      if (st === 'wander') return spec.visionWanderText || '歩いている';
      return spec.visionIdleText || 'そこにいる';
    }
    if (st === 'alert') return '身構えている';
    if (st === 'flee') return 'ひるんで後ずさっている';
    if (st === 'friendly') return 'うれしそうにしている';
    if (st === 'wander') return '歩いている';
    return 'そこにいる';
  }

  function canEntityOccupyCell(x, y, z, ignoreEntityId = null) {
    const VW = window.VoxelWorld;
    if (!VW) return false;
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    if (!VW.inBounds || !VW.inBounds(ix, iy, iz)) return false;
    if (!VW.isLandXZ || !VW.isLandXZ(ix, iz)) return false;
    if (VW.isSeaXZ && VW.isSeaXZ(ix, iz)) return false;
    if (VW.isWaterfallXZ && VW.isWaterfallXZ(ix, iz)) return false;

    // 主人公現在座標との重複禁止
    const pPos = (typeof getRobotPos === 'function')
      ? getRobotPos()
      : ((typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : null);
    if (pPos && Math.round(pPos.x) === ix && Math.round(pPos.y) === iy && Math.round(pPos.z) === iz) {
      return false;
    }

    // 他の他キャラとの重複禁止
    if (typeof VW.getEntityAt === 'function' && VW.getEntityAt(ix, iy, iz, ignoreEntityId)) {
      return false;
    }

    // 固体ブロック・自然物・建築物・湧き水・建物・宝箱の占有マス禁止
    if (VW.isSolid && VW.isSolid(ix, iy, iz)) return false;
    if (isNaturalSpringBlockAt(ix, iy, iz)) return false;
    if (VW.getNatureObjectAt && VW.getNatureObjectAt(ix, iy, iz)) return false;
    if (VW.getStructureAt && VW.getStructureAt(ix, iy, iz)) return false;
    if (VW.isBuilding && VW.isBuilding(ix, iy, iz)) return false;
    if (VW.isChestBlock && VW.isChestBlock(ix, iy, iz)) return false;

    // 足元の床確認（空中・底抜け・自然物/湧き水/登れない建築/建物/宝箱の上を禁止）
    const belowY = iy - 1;
    if (!VW.inBounds(ix, belowY, iz)) return false;
    if (!VW.isSolid || !VW.isSolid(ix, belowY, iz)) return false;
    if (isNaturalSpringBlockAt(ix, belowY, iz)) return false;
    if (VW.isNatureBlock && VW.isNatureBlock(ix, belowY, iz)) return false;
    if (VW.isBuilding && VW.isBuilding(ix, belowY, iz)) return false;
    if (VW.isChestBlock && VW.isChestBlock(ix, belowY, iz)) return false;
    if (VW.isSignBlock && VW.isSignBlock(ix, belowY, iz)) return false;
    if (VW.isStructureBlock && VW.isStructureBlock(ix, belowY, iz)) {
      const stBelow = VW.getStructureAt ? VW.getStructureAt(ix, belowY, iz) : null;
      if (!isStructureFunctional(stBelow) || !stBelow.climbable) return false;
    }
    return true;
  }

  function findSafeEntitySpawnCell(spec) {
    if (!spec) return null;
    const isProtectedStartOrSpring = (x, y, z) => {
      if (Math.abs(x - 2) <= 1 && Math.abs(z - 2) <= 1 && y === 0) return true; // 主人公初期座標周辺
      if (Math.abs(x - 6) <= 1 && Math.abs(z - 0) <= 1 && y === 0) return true; // 湧き水周辺
      return false;
    };
    const cands = Array.isArray(spec.spawnCandidates) ? spec.spawnCandidates : [];
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i];
      if (!c) continue;
      if (!isProtectedStartOrSpring(c.x, c.y, c.z) && canEntityOccupyCell(c.x, c.y, c.z)) {
        return { x: c.x, y: c.y, z: c.z };
      }
    }
    // フォールバック：島の平地から安全な空きマスを1か所探索
    for (let x = -9; x <= 13; x += 2) {
      for (let z = -9; z <= 13; z += 2) {
        if (!isProtectedStartOrSpring(x, 0, z) && canEntityOccupyCell(x, 0, z)) {
          return { x, y: 0, z };
        }
      }
    }
    return null;
  }

  function spawnMissingPeacefulEntities(day = 1) {
    const VW = window.VoxelWorld;
    if (!VW || typeof VW.getEntities !== 'function' || typeof VW.addEntity !== 'function') {
      return { spawnedCount: 0, spawned: [] };
    }
    const safeDay = Math.max(1, Math.floor(Number(day) || 1));
    const spawned = [];
    for (let i = 0; i < ENTITY_AUTO_SPAWN_KINDS.length; i++) {
      const curList = VW.getEntities();
      const peacefulCount = curList.filter(e => e && (e.faction === 'friendly' || e.faction === 'neutral')).length;
      if (peacefulCount >= ENTITY_PEACEFUL_MAX_COUNT) break;
      const kind = ENTITY_AUTO_SPAWN_KINDS[i];
      if (curList.some(e => e && e.kind === kind)) continue;
      const spec = ENTITY_CATALOG[kind];
      if (!spec) continue;
      const cell = findSafeEntitySpawnCell(spec);
      if (!cell) continue;
      const added = VW.addEntity({
        id: `ent_${kind}`,
        kind: spec.kind,
        faction: spec.faction,
        name: spec.name,
        icon: spec.icon,
        x: cell.x,
        y: cell.y,
        z: cell.z,
        rotY: 0,
        hp: spec.maxHp || 3,
        maxHp: spec.maxHp || 3,
        affinity: 0,
        state: 'idle',
        cooldown: 0,
        discovered: false,
        lastInteractDay: 0,
        spawnDay: safeDay,
        design: Object.assign({}, spec.design)
      });
      if (added) spawned.push(added);
    }
    return { spawnedCount: spawned.length, spawned };
  }

  function ensureInitialEntities(opts = null) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    const day = Number.isFinite(Number(o.day)) ? Math.max(1, Math.floor(Number(o.day))) : getCurrentGameDaySafe();
    const res = spawnMissingPeacefulEntities(day);
    if (AE.state && !Number(AE.state.lastEntityDailySyncDay)) {
      AE.state.lastEntityDailySyncDay = day;
    }
    return res;
  }

  function findNearbyInteractableEntities(posOverride = null) {
    const VW = window.VoxelWorld;
    if (!VW || typeof VW.findAdjacentEntities8 !== 'function') return [];
    if (AE.state && (AE.state.inWater || AE.state.carriedChest)) return [];
    const pos = posOverride || getRobotPos();
    if (!pos) return [];
    const insideBld = VW.getBuildingAt ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld) return [];
    return VW.findAdjacentEntities8(pos.x, pos.y, pos.z)
      .filter(e => e && (e.faction === 'friendly' || e.faction === 'neutral'));
  }

  function canInteractWithNearbyEntity(posOverride = null) {
    return findNearbyInteractableEntities(posOverride).length > 0;
  }

  function hasExplicitEntityName(rawTarget) {
    const s = String(rawTarget || '').trim();
    if (!s) return false;
    const VW = window.VoxelWorld;
    if (VW && typeof VW.findEntityByTarget === 'function' && VW.findEntityByTarget(s)) return true;
    const low = s.toLowerCase();
    return Object.keys(ENTITY_CATALOG).some(k => {
      const sp = ENTITY_CATALOG[k];
      return sp && sp.name && low.includes(String(sp.name).toLowerCase());
    });
  }

  function runEntityInteract(ent, pos, stats, dir, baseRotY) {
    const VW = window.VoxelWorld;
    if (!ent || !VW) return null;
    const curDay = getCurrentGameDaySafe();
    if (typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, ent.x, ent.z, 1));
    }
    const rotToPlayer = Math.atan2(pos.x - ent.x, pos.z - ent.z);
    const prevAffinity = Number(ent.affinity) || 0;
    const canGainAffinity = Number(ent.lastTalkDay || 0) !== curDay;
    const nextAffinity = canGainAffinity ? Math.min(5, prevAffinity + 1) : prevAffinity;
    const firstMeet = !ent.discovered;
    markEntityDiscovered(ent);
    const updated = VW.updateEntity(ent.id, {
      rotY: rotToPlayer,
      affinity: nextAffinity,
      state: 'friendly',
      discovered: true
    }) || ent;
    updated.lastTalkDay = curDay;

    const eLbl = (typeof VW.formatEntityLabel === 'function') ? VW.formatEntityLabel(updated, true) : updated.name;
    const isResident = updated.faction === 'friendly';
    let physText = '';
    if (isResident) {
      physText = firstMeet
        ? `${eLbl}に話しかけると、にこやかにあいさつを返してくれた`
        : `${eLbl}と穏やかに言葉を交わした`;
    } else if (updated.kind === 'critter_squirrel') {
      physText = firstMeet
        ? `${eLbl}にそっと手をのばしてなでると、しっぽを小さくふってくれた`
        : `${eLbl}をそっとなでると、うれしそうにすり寄ってきた`;
    } else {
      physText = firstMeet
        ? `${eLbl}にそっと近づいてなでると、おだやかに羽をたたんでくれた`
        : `${eLbl}をそっとなでると、気持ちよさそうに目を細めた`;
    }
    if (normalizeGoalKey(AE.state.currentGoalTarget) === normalizeGoalKey(updated.code || updated.name)) {
      clearCurrentGoal();
    }
    saveState();
    return {
      ok: true,
      fulfillmentGain: 0,
      motionHint: firstMeet ? 'joy' : 'wave',
      interactedEntityId: updated.id,
      actionLabel: `${updated.icon || '🐾'} ${eLbl}${isResident ? 'と話した' : 'をなでた'}`,
      physicalResult: physText
    };
  }

  function runEntityGiftPlace(ent, itemId, pos, stats, baseRotY) {
    const VW = window.VoxelWorld;
    if (!ent || !itemId || !VW) return null;
    const curDay = getCurrentGameDaySafe();
    if (typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, ent.x, ent.z, 1));
    }
    const rotToPlayer = Math.atan2(pos.x - ent.x, pos.z - ent.z);
    const itemName = formatItemName(itemId, false);
    const removed = removeBagItem(itemId, 1);
    if (removed <= 0) {
      saveState();
      return {
        ok: false,
        motionHint: 'idle',
        actionLabel: `🎁 ${itemName}を持っていなかった`,
        physicalResult: `持ち物に${itemName}がないため渡せなかった`
      };
    }

    const prevAffinity = Number(ent.affinity) || 0;
    const nextAffinity = Math.min(5, prevAffinity + 1);
    const canGiveThanksGift = (Number(ent.lastInteractDay || 0) !== curDay);
    markEntityDiscovered(ent);
    const updated = VW.updateEntity(ent.id, {
      rotY: rotToPlayer,
      affinity: nextAffinity,
      state: 'friendly',
      discovered: true,
      lastInteractDay: canGiveThanksGift ? curDay : (Number(ent.lastInteractDay) || 0)
    }) || ent;

    const eLbl = (typeof VW.formatEntityLabel === 'function') ? VW.formatEntityLabel(updated, true) : updated.name;
    let giftNote = '';
    let thanksGiftId = null;
    if (canGiveThanksGift) {
      const spec = getEntitySpec(updated);
      const pool = (spec && Array.isArray(spec.giftItemIds) && spec.giftItemIds.length)
        ? spec.giftItemIds
        : ['branch', 'stone'];
      thanksGiftId = pool[(curDay + Math.abs(updated.x + updated.z)) % pool.length];
      const giftName = formatItemName(thanksGiftId, false);
      const added = addBagItem(thanksGiftId, 1, curDay);
      if (added > 0) {
        giftNote = `。お礼に${giftName}を1個くれた`;
      } else {
        // リュック満杯時は主人公の足元へ安全ドロップ
        VW.addItem(thanksGiftId, pos.x, pos.y, pos.z, 1, { obtainedDay: curDay });
        giftNote = `。お礼に${giftName}を1個足元へ置いてくれた`;
      }
    }

    saveState();
    return {
      ok: true,
      fulfillmentGain: 1,
      motionHint: 'joy',
      giftedEntityId: updated.id,
      thanksGiftId,
      actionLabel: `🎁 ${eLbl}に${itemName}を渡した`,
      physicalResult: `${eLbl}に${itemName}をそっと手渡すと、とてもうれしそうにしてくれた${giftNote}`
    };
  }

  // Step 11-3：敵対キャラ（hostile_shadow）出現/退去・詰み防止4重ガード・追い払い/投げ撃退ヘルパー
  function isHostileEntitiesEnabledSafe() {
    if (typeof window !== 'undefined' && typeof window.getHostileEntitiesEnabled === 'function') {
      return Boolean(window.getHostileEntitiesEnabled());
    }
    return true;
  }

  function isHazardPresentNow() {
    const hz = (typeof window !== 'undefined' && typeof window.getHazardState === 'function')
      ? window.getHazardState()
      : null;
    return Boolean(hz && (hz.phase === 'omen' || hz.phase === 'active'));
  }

  function getEntityTimePhaseIdxSafe(stepOverride = null) {
    const step = Number.isFinite(Number(stepOverride))
      ? Math.max(0, Math.floor(Number(stepOverride)))
      : ((typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? Math.max(0, Math.floor(TIME_STEP)) : 0);
    if (typeof getTimePeriodInfo === 'function') {
      return Number(getTimePeriodInfo(step).phaseIdx);
    }
    return step < 5 ? 0 : (step < 10 ? 1 : (step < 13 ? 2 : (step < 18 ? 3 : 4)));
  }

  function isPlayerSafeFromHostile(isSleeping = false, posOverride = null) {
    if (isSleeping) return true;
    if (isHazardPresentNow()) return true;
    const VW = window.VoxelWorld;
    const pos = posOverride || getRobotPos();
    if (!VW || !pos) return true;
    // 室内は安全
    const insideBld = (!AE.state || !AE.state.inWater) && VW.getBuildingAt ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld) return true;
    // 完成済み shelter / hut そばは安全（雨よけ判定と同じ基準）
    if (typeof getRainShelterContext === 'function') {
      const sh = getRainShelterContext(pos);
      if (sh && sh.sheltered) return true;
    }
    return false;
  }

  function findNearbyHostileEntities(posOverride = null) {
    const VW = window.VoxelWorld;
    if (!VW || typeof VW.findAdjacentEntities8 !== 'function') return [];
    if (AE.state && (AE.state.inWater || AE.state.carriedChest)) return [];
    const pos = posOverride || getRobotPos();
    if (!pos) return [];
    const insideBld = VW.getBuildingAt ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld) return [];
    return VW.findAdjacentEntities8(pos.x, pos.y, pos.z)
      .filter(e => e && e.faction === 'hostile');
  }

  function canRepelNearbyHostile(posOverride = null) {
    return findNearbyHostileEntities(posOverride).length > 0;
  }

  function removeAllHostileEntitiesInternal() {
    const VW = window.VoxelWorld;
    if (!VW || typeof VW.getEntities !== 'function' || typeof VW.removeEntity !== 'function') return 0;
    const hostiles = VW.getEntities().filter(e => e && e.faction === 'hostile');
    let removed = 0;
    for (let i = 0; i < hostiles.length; i++) {
      if (VW.removeEntity(hostiles[i].id)) removed++;
    }
    return removed;
  }

  function spawnHostileEntityNow(opts = null) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    const VW = window.VoxelWorld;
    if (!VW || typeof VW.getEntities !== 'function' || typeof VW.addEntity !== 'function') return null;
    const force = Boolean(o.force);
    const day = Number.isFinite(Number(o.day)) ? Math.max(1, Math.floor(Number(o.day))) : getCurrentGameDaySafe();
    if (!force) {
      if (day <= HOSTILE_SAFE_START_DAYS) return null;
      if (!isHostileEntitiesEnabledSafe()) return null;
      if (isHazardPresentNow()) return null;
      const phaseIdx = getEntityTimePhaseIdxSafe(o.timeStep);
      if (phaseIdx < 3) return null;
      const defeatedDay = Number(AE.state && AE.state.hostileDefeatedDay) || 0;
      if (defeatedDay === day) return null;
    }
    const list = VW.getEntities();
    const maxTotal = Math.max(1, Number(VW.CONST && VW.CONST.MAX_ACTIVE_ENTITIES) || 4);
    if (list.length >= maxTotal) return null;
    if (list.filter(e => e && e.faction === 'hostile').length >= HOSTILE_MAX_COUNT) return null;

    const spec = ENTITY_CATALOG.hostile_shadow;
    if (!spec) return null;
    const pPos = getRobotPos();
    const isFarEnoughFromPlayer = (x, z) => {
      if (!pPos) return true;
      return Math.max(Math.abs(x - pPos.x), Math.abs(z - pPos.z)) >= (force ? 2 : 3);
    };

    let cell = null;
    if (Number.isFinite(Number(o.x)) && Number.isFinite(Number(o.z))) {
      const cx = Math.round(Number(o.x));
      const cy = Number.isFinite(Number(o.y)) ? Math.round(Number(o.y)) : 0;
      const cz = Math.round(Number(o.z));
      if (canEntityOccupyCell(cx, cy, cz)) cell = { x: cx, y: cy, z: cz };
    }
    if (!cell) {
      const cands = Array.isArray(spec.spawnCandidates) ? spec.spawnCandidates : [];
      for (let i = 0; i < cands.length; i++) {
        const c = cands[i];
        if (!c) continue;
        if (isFarEnoughFromPlayer(c.x, c.z) && canEntityOccupyCell(c.x, c.y, c.z)) {
          cell = { x: c.x, y: c.y, z: c.z };
          break;
        }
      }
    }
    if (!cell) {
      for (let x = -9; x <= 13; x += 2) {
        for (let z = -9; z <= 13; z += 2) {
          if (isFarEnoughFromPlayer(x, z) && canEntityOccupyCell(x, 0, z)) {
            cell = { x, y: 0, z };
            break;
          }
        }
        if (cell) break;
      }
    }
    if (!cell) return null;

    return VW.addEntity({
      id: 'ent_hostile_shadow',
      kind: spec.kind,
      faction: 'hostile',
      name: spec.name,
      icon: spec.icon,
      x: cell.x,
      y: cell.y,
      z: cell.z,
      rotY: 0,
      hp: spec.maxHp || 2,
      maxHp: spec.maxHp || 2,
      affinity: -2,
      state: 'idle',
      cooldown: 1, // 出現直後の即攻撃を防ぐ安全猶予
      discovered: false,
      lastInteractDay: 0,
      spawnDay: day,
      design: Object.assign({}, spec.design)
    });
  }

  function findStepAwayCell(ent, fromX, fromZ) {
    if (!ent) return null;
    const curDist = Math.abs(ent.x - fromX) + Math.abs(ent.z - fromZ);
    let best = null;
    let bestDist = curDist;
    for (let d = 0; d < ENTITY_STEP_DIRS_4.length; d++) {
      const dir = ENTITY_STEP_DIRS_4[d];
      const nx = Math.round(ent.x) + dir.dx;
      const ny = Math.round(ent.y);
      const nz = Math.round(ent.z) + dir.dz;
      if (!canEntityOccupyCell(nx, ny, nz, ent.id)) continue;
      const dist = Math.abs(nx - fromX) + Math.abs(nz - fromZ);
      if (dist > bestDist) {
        bestDist = dist;
        best = { x: nx, y: ny, z: nz, dx: dir.dx, dz: dir.dz };
      }
    }
    return best;
  }

  function runHostileRepelInteract(ent, pos, stats) {
    const VW = window.VoxelWorld;
    if (!ent || !VW) return null;
    const curDay = getCurrentGameDaySafe();
    if (typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, ent.x, ent.z, 1));
    }
    markEntityDiscovered(ent);
    const eLbl = (typeof VW.formatEntityLabel === 'function') ? VW.formatEntityLabel(ent, true) : (ent.name || 'かげの生き物');
    const nextHp = Math.max(0, (Number(ent.hp) || 1) - 1);
    if (nextHp <= 0) {
      VW.removeEntity(ent.id);
      if (AE.state) AE.state.hostileDefeatedDay = curDay;
      if (normalizeGoalKey(AE.state.currentGoalTarget) === normalizeGoalKey(ent.code || ent.name)) {
        clearCurrentGoal();
      }
      saveState();
      return {
        ok: true,
        fulfillmentGain: 1,
        motionHint: 'wave',
        repelledEntityId: ent.id,
        defeatedHostile: true,
        actionLabel: `✨ ${eLbl}を追い払った`,
        physicalResult: `${eLbl}を力強く追い払うと、すっと暗がりへ去っていった`
      };
    }

    const retreat = findStepAwayCell(ent, pos.x, pos.z);
    const patch = {
      hp: nextHp,
      state: 'flee',
      cooldown: Math.max(2, Number(ent.cooldown) || 0),
      discovered: true
    };
    if (retreat) {
      patch.x = retreat.x;
      patch.y = retreat.y;
      patch.z = retreat.z;
      patch.rotY = Math.atan2(retreat.dx, retreat.dz);
    }
    VW.updateEntity(ent.id, patch);
    saveState();
    return {
      ok: true,
      fulfillmentGain: 0,
      motionHint: 'wave',
      repelledEntityId: ent.id,
      defeatedHostile: false,
      actionLabel: `✋ ${eLbl}を追い払おうとした`,
      physicalResult: retreat
        ? `${eLbl}に向かって身ぶりで追い払うと、ひるんで1歩うしろへ下がった`
        : `${eLbl}に向かって身ぶりで追い払うと、少しひるんだ様子を見せた`
    };
  }

  function runEntityThrowHit(ent, itemId, pos, stats, useDir, thrownObtainedDay) {
    const VW = window.VoxelWorld;
    if (!ent || !itemId || !VW) return null;
    const curDay = getCurrentGameDaySafe();
    const itemName = formatItemName(itemId, false);
    const eLbl = (typeof VW.formatEntityLabel === 'function') ? VW.formatEntityLabel(ent, true) : (ent.name || 'いきもの');
    removeBagItem(itemId, 1);
    markEntityDiscovered(ent);

    // 敵対キャラへの命中：ダメージ→0以下で撃退＆同日再出現防止
    if (ent.faction === 'hostile') {
      const isHeavyThrow = (itemId === 'stone' || itemId === 'coconut' || itemId === 'driftwood' || hasTag(itemId, '硬い'));
      const dmg = isHeavyThrow ? 2 : 1;
      const nextHp = Math.max(0, (Number(ent.hp) || 1) - dmg);
      if (nextHp <= 0) {
        const dropX = ent.x, dropY = ent.y, dropZ = ent.z;
        VW.removeEntity(ent.id);
        if (AE.state) AE.state.hostileDefeatedDay = curDay;
        if (itemId !== 'soil' && VW.inBounds(dropX, dropY, dropZ) && !VW.isSolid(dropX, dropY, dropZ)) {
          VW.addItem(itemId, dropX, dropY, dropZ, 1, thrownObtainedDay !== null ? { obtainedDay: thrownObtainedDay } : null);
        }
        saveState();
        return {
          ok: true,
          fulfillmentGain: 1,
          motionHint: 'throw',
          hitEntityId: ent.id,
          defeatedHostile: true,
          actionLabel: `🎯 ${itemName}を投げて${eLbl}を追い払った`,
          physicalResult: `${useDir.rel}へ${itemName}を投げると${eLbl}に当たり、驚いて暗がりへ去っていった`
        };
      }
      const retreat = findStepAwayCell(ent, pos.x, pos.z);
      const patch = {
        hp: nextHp,
        state: 'flee',
        cooldown: Math.max(2, Number(ent.cooldown) || 0),
        discovered: true
      };
      if (retreat) {
        patch.x = retreat.x;
        patch.y = retreat.y;
        patch.z = retreat.z;
        patch.rotY = Math.atan2(retreat.dx, retreat.dz);
      }
      VW.updateEntity(ent.id, patch);
      if (itemId !== 'soil' && VW.inBounds(pos.x, pos.y, pos.z)) {
        VW.addItem(itemId, pos.x, pos.y, pos.z, 1, thrownObtainedDay !== null ? { obtainedDay: thrownObtainedDay } : null);
      }
      saveState();
      return {
        ok: true,
        fulfillmentGain: 0,
        motionHint: 'throw',
        hitEntityId: ent.id,
        defeatedHostile: false,
        actionLabel: `🎯 ${itemName}が${eLbl}に当たった`,
        physicalResult: `${useDir.rel}へ${itemName}を投げると${eLbl}に当たり、大きくひるんだ`
      };
    }

    // 友好/中立キャラへの誤爆：消滅・ダメージ扱いにせず驚いて1歩距離を取るのみ
    const retreat = findStepAwayCell(ent, pos.x, pos.z);
    const patch = {
      affinity: Math.max(-5, (Number(ent.affinity) || 0) - 1),
      state: 'flee',
      discovered: true
    };
    if (retreat) {
      patch.x = retreat.x;
      patch.y = retreat.y;
      patch.z = retreat.z;
      patch.rotY = Math.atan2(retreat.dx, retreat.dz);
    }
    VW.updateEntity(ent.id, patch);
    if (itemId !== 'soil' && VW.inBounds(pos.x, pos.y, pos.z)) {
      VW.addItem(itemId, pos.x, pos.y, pos.z, 1, thrownObtainedDay !== null ? { obtainedDay: thrownObtainedDay } : null);
    }
    saveState();
    return {
      ok: true,
      fulfillmentGain: 0,
      motionHint: 'throw',
      hitEntityId: ent.id,
      defeatedHostile: false,
      actionLabel: `🎯 ${itemName}が${eLbl}の近くへ飛んだ`,
      physicalResult: `${useDir.rel}へ投げた${itemName}に${eLbl}がびっくりして少し距離を取った`
    };
  }

  function stepEntitiesTurn(ctx = null) {
    const o = (ctx && typeof ctx === 'object') ? ctx : {};
    const VW = window.VoxelWorld;
    const isSleeping = Boolean(o.isSleeping);
    const isZeroTurn = Boolean(o.isZeroTurn);
    if (isZeroTurn) {
      const curList = (VW && typeof VW.getEntities === 'function') ? VW.getEntities() : [];
      return {
        ran: false,
        skippedZeroTurn: true,
        isSleeping,
        movedCount: 0,
        hostileSpawned: false,
        hostileDespawnedCount: 0,
        hostileAttackCount: 0,
        total: curList.length,
        events: []
      };
    }

    const day = Number.isFinite(Number(o.day)) ? Math.max(1, Math.floor(Number(o.day))) : getCurrentGameDaySafe();
    const phaseIdx = getEntityTimePhaseIdxSafe(o.timeStep);
    let hostileDespawnedCount = 0;
    let hostileSpawned = false;

    // Step 11-3：敵対キャラ退去条件（設定OFF・災害発生/予兆中・朝時間帯）
    if (!isHostileEntitiesEnabledSafe() || isHazardPresentNow() || phaseIdx === 0) {
      hostileDespawnedCount = removeAllHostileEntitiesInternal();
    } else if (phaseIdx >= 3 && !Boolean(o.skipHostileAutoSpawn)) {
      const spawned = spawnHostileEntityNow({ day, timeStep: o.timeStep, force: false });
      if (spawned) hostileSpawned = true;
    }

    const list = (VW && typeof VW.getEntities === 'function') ? VW.getEntities().slice() : [];
    const randFn = (typeof o.randFn === 'function') ? o.randFn : Math.random;
    let movedCount = 0;
    let hostileAttackCount = 0;
    const events = [];
    const pPos = (typeof getRobotPos === 'function')
      ? getRobotPos()
      : ((typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : null);
    const pStats = (typeof getBodyStats === 'function') ? getBodyStats() : null;
    const pEyeY = pPos ? (pPos.y + (pStats ? pStats.eyeOffset : 0.7)) : 0.7;
    const playerSafeFromHostile = isPlayerSafeFromHostile(isSleeping, pPos);

    for (let i = 0; i < list.length; i++) {
      const ent = list[i];
      if (!ent || !ent.id) continue;
      const curCooldown = Math.max(0, Number(ent.cooldown) || 0);
      const nextCooldown = Math.max(0, curCooldown - 1);

      // 敵対キャラの行動（詰み防止4重ガード厳守）
      if (ent.faction === 'hostile') {
        let curEnt = ent;
        if (playerSafeFromHostile || !pPos) {
          // 睡眠中・災害中・完成済みshelter/hutそば・室内では一切攻撃せず安全待機
          const updated = VW.updateEntity(ent.id, {
            state: 'idle',
            cooldown: nextCooldown
          });
          if (updated) curEnt = updated;
          events.push({ id: curEnt.id, code: curEnt.code, action: 'safe_wait', x: curEnt.x, y: curEnt.y, z: curEnt.z });
        } else {
          const cheb = Math.max(Math.abs(ent.x - pPos.x), Math.abs(ent.z - pPos.z));
          const sameY = Math.abs(ent.y - pPos.y) <= 1;
          if (cheb <= 1 && sameY && curCooldown <= 0) {
            // 隣接＆クールダウン0：妨害攻撃（元気-1 ＋ 体力15安全フロア経由ダメージ）
            let healthLoss = 0;
            let energyLoss = 0;
            if (typeof life !== 'undefined' && life) {
              if (Number.isFinite(Number(life.energy)) && life.energy > 0) {
                life.energy = Math.max(0, Math.round(life.energy - 1));
                energyLoss = 1;
              }
              if (Number.isFinite(Number(life.health))) {
                healthLoss = computeHazardSafeHealthDamage(life.health, 5, 4);
                if (healthLoss > 0) {
                  life.health = Math.max(15, Math.round(life.health - healthLoss));
                }
              }
            }
            const rotToPlayer = Math.atan2(pPos.x - ent.x, pPos.z - ent.z);
            const updated = VW.updateEntity(ent.id, {
              rotY: rotToPlayer,
              state: 'alert',
              cooldown: HOSTILE_ATTACK_COOLDOWN_TURNS
            });
            if (updated) curEnt = updated;
            hostileAttackCount++;
            events.push({
              id: curEnt.id, code: curEnt.code, action: 'hostile_attack',
              healthLoss, energyLoss, x: curEnt.x, y: curEnt.y, z: curEnt.z
            });
            if (typeof DIARY_LOGS !== 'undefined' && Array.isArray(DIARY_LOGS)) {
              const eLbl = (typeof VW.formatEntityLabel === 'function') ? VW.formatEntityLabel(curEnt, true) : curEnt.name;
              DIARY_LOGS.push(`⚠️ ${day}日目：${eLbl}にぶつかられて少し体力を消耗した`);
            }
          } else if (cheb > 1 && cheb <= 8) {
            // 主人公へ近づく1歩を探索
            let bestStep = null;
            let bestDist = Math.abs(ent.x - pPos.x) + Math.abs(ent.z - pPos.z);
            for (let d = 0; d < ENTITY_STEP_DIRS_4.length; d++) {
              const dir = ENTITY_STEP_DIRS_4[d];
              const nx = Math.round(ent.x) + dir.dx;
              const ny = Math.round(ent.y);
              const nz = Math.round(ent.z) + dir.dz;
              if (!canEntityOccupyCell(nx, ny, nz, ent.id)) continue;
              const dist = Math.abs(nx - pPos.x) + Math.abs(nz - pPos.z);
              if (dist < bestDist) {
                bestDist = dist;
                bestStep = { x: nx, y: ny, z: nz, dx: dir.dx, dz: dir.dz };
              }
            }
            if (bestStep) {
              const updated = VW.updateEntity(ent.id, {
                x: bestStep.x, y: bestStep.y, z: bestStep.z,
                rotY: Math.atan2(bestStep.dx, bestStep.dz),
                state: 'wander',
                cooldown: nextCooldown
              });
              if (updated) {
                curEnt = updated;
                movedCount++;
                events.push({ id: updated.id, code: updated.code, action: 'approach', x: updated.x, y: updated.y, z: updated.z });
              }
            } else {
              const updated = VW.updateEntity(ent.id, { state: 'alert', cooldown: nextCooldown });
              if (updated) curEnt = updated;
              events.push({ id: curEnt.id, code: curEnt.code, action: 'idle', x: curEnt.x, y: curEnt.y, z: curEnt.z });
            }
          } else {
            const updated = VW.updateEntity(ent.id, { state: 'idle', cooldown: nextCooldown });
            if (updated) curEnt = updated;
            events.push({ id: curEnt.id, code: curEnt.code, action: 'idle', x: curEnt.x, y: curEnt.y, z: curEnt.z });
          }
        }
        if (pPos && curEnt && !curEnt.discovered) {
          const cheb = Math.max(Math.abs(curEnt.x - pPos.x), Math.abs(curEnt.z - pPos.z));
          const sameY = Math.abs(curEnt.y - pPos.y) <= 1;
          const inVis = (cheb <= 1 && sameY)
            || (pStats && isTargetInVision(pPos, pEyeY, { x: curEnt.x, y: curEnt.y, z: curEnt.z }, pStats, 'entity'));
          if (inVis) markEntityDiscovered(curEnt);
        }
        continue;
      }

      // 住人・生き物の通常自律行動
      const candidates = [];
      for (let d = 0; d < ENTITY_STEP_DIRS_4.length; d++) {
        const dir = ENTITY_STEP_DIRS_4[d];
        const nx = Math.round(ent.x) + dir.dx;
        const ny = Math.round(ent.y);
        const nz = Math.round(ent.z) + dir.dz;
        if (canEntityOccupyCell(nx, ny, nz, ent.id)) {
          candidates.push({ x: nx, y: ny, z: nz, dx: dir.dx, dz: dir.dz });
        }
      }

      const roll = Number(randFn());
      const shouldMove = candidates.length > 0 && (Boolean(o.forceMove) || (Number.isFinite(roll) ? roll < 0.65 : true));
      let curEnt = ent;
      if (shouldMove) {
        const pickRoll = Number(randFn());
        const pickIdx = Number.isFinite(pickRoll)
          ? Math.max(0, Math.min(candidates.length - 1, Math.floor(Math.abs(pickRoll) * candidates.length) % candidates.length))
          : 0;
        const dest = candidates[pickIdx];
        const rotY = Math.atan2(dest.dx, dest.dz);
        const updated = VW.updateEntity(ent.id, {
          x: dest.x,
          y: dest.y,
          z: dest.z,
          rotY,
          state: 'wander',
          cooldown: nextCooldown
        });
        if (updated) {
          curEnt = updated;
          movedCount++;
          events.push({ id: updated.id, code: updated.code, action: 'move', x: updated.x, y: updated.y, z: updated.z });
        }
      } else {
        const updated = VW.updateEntity(ent.id, {
          state: ent.state === 'friendly' ? 'friendly' : 'idle',
          cooldown: nextCooldown
        });
        if (updated) curEnt = updated;
        events.push({ id: curEnt.id, code: curEnt.code, action: 'idle', x: curEnt.x, y: curEnt.y, z: curEnt.z });
      }

      // 主人公の視界内または隣接に入ったら自動で discovered = true へマーク
      if (pPos && curEnt && !curEnt.discovered) {
        const cheb = Math.max(Math.abs(curEnt.x - pPos.x), Math.abs(curEnt.z - pPos.z));
        const sameY = Math.abs(curEnt.y - pPos.y) <= 1;
        const inVis = (cheb <= 1 && sameY)
          || (pStats && isTargetInVision(pPos, pEyeY, { x: curEnt.x, y: curEnt.y, z: curEnt.z }, pStats, 'entity'));
        if (inVis) markEntityDiscovered(curEnt);
      }
    }

    return {
      ran: true,
      skippedZeroTurn: false,
      isSleeping,
      movedCount,
      hostileSpawned,
      hostileDespawnedCount,
      hostileAttackCount,
      total: (VW && typeof VW.getEntities === 'function') ? VW.getEntities().length : 0,
      events
    };
  }

  function syncEntitiesOnNewDay(ctx = null) {
    const o = (ctx && typeof ctx === 'object') ? ctx : {};
    const day = Number.isFinite(Number(o.day)) ? Math.max(1, Math.floor(Number(o.day))) : getCurrentGameDaySafe();
    const forceSync = Boolean(o.forceSync);
    const lastDay = (AE.state && Number.isFinite(Number(AE.state.lastEntityDailySyncDay)))
      ? Math.max(0, Math.floor(Number(AE.state.lastEntityDailySyncDay)))
      : 0;

    if (!forceSync && lastDay === day) {
      return {
        ran: false,
        skippedIdempotent: true,
        day,
        spawnedCount: 0,
        removedCount: 0,
        notes: []
      };
    }

    if (AE.state) AE.state.lastEntityDailySyncDay = day;
    const spawnRes = spawnMissingPeacefulEntities(day);
    return {
      ran: true,
      skippedIdempotent: false,
      day,
      spawnedCount: spawnRes.spawnedCount,
      removedCount: 0,
      notes: []
    };
  }

  function runDailyWorldUpdate(opts = null) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    const hasNum = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
    const day = hasNum(o.day) ? Math.max(1, Math.floor(Number(o.day))) : getCurrentGameDaySafe();
    const deltaDays = hasNum(o.deltaDays) ? Math.max(1, Math.floor(Number(o.deltaDays))) : 1;
    const prevDay = hasNum(o.prevDay) ? Math.max(1, Math.floor(Number(o.prevDay))) : Math.max(1, day - deltaDays);
    const source = (typeof o.source === 'string' && o.source.trim()) ? o.source.trim() : 'turn';
    const skipWeatherRoll = Boolean(o.skipWeatherRoll);
    const skipExpCommit = Boolean(o.skipExpCommit);
    const skipNatureSync = Boolean(o.skipNatureSync);
    const skipWeathering = Boolean(o.skipWeathering);
    const skipHazardRoll = Boolean(o.skipHazardRoll);

    if (!skipWeatherRoll && typeof window !== 'undefined' && typeof window.rollWeatherForNewDay === 'function') {
      window.rollWeatherForNewDay(day);
    }
    const weatherKey = (typeof window !== 'undefined' && typeof window.getWeatherKey === 'function')
      ? window.getWeatherKey()
      : 'sunny';
    if (!skipWeatherRoll && typeof window !== 'undefined' && typeof window.rollWindForNewDay === 'function') {
      window.rollWindForNewDay(day, weatherKey);
    }
    const windNow = (typeof window !== 'undefined' && typeof window.getWindState === 'function')
      ? window.getWindState()
      : { tier: 1, dir: null };

    let expCommitted = false;
    if (!skipExpCommit && typeof life !== 'undefined' && life && typeof life.commitTodayExpToConfirmed === 'function') {
      life.commitTodayExpToConfirmed();
      expCommitted = true;
    }

    const expired = expireTimedItemsOnNewDay(day);
    const expiredNotes = (expired && Array.isArray(expired.expiredNotes)) ? expired.expiredNotes : [];

    let natureSynced = false;
    if (!skipNatureSync) {
      syncAllNatureObjects({ day, deltaDays, weatherKey, isDailyUpdate: true });
      natureSynced = true;
    }

    // 建築劣化（Step 4-1 接続済み）・風化（Step 9-1 実稼働：建築耐久は二重削りしない）
    const decayRes = applyDailyStructureDecay({
      deltaDays,
      weatherKey,
      forceDecay: Boolean(o.forceDecay),
      dailyLoss: o.dailyLoss
    });
    const decayRan = Boolean(decayRes && decayRes.ran);
    const decayNotes = (decayRes && Array.isArray(decayRes.decayNotes)) ? decayRes.decayNotes : [];

    const weatheringRes = skipWeathering
      ? { ran: false, skippedIdempotent: false, day, scale: 0, collapsedCount: 0, decayedItemCount: 0, weatheringNotes: [] }
      : applyDailyWeathering({
        day,
        deltaDays,
        weatherKey,
        windTier: windNow.tier,
        forceWeathering: Boolean(o.forceWeathering),
        weatheringScale: o.weatheringScale
      });
    const weatheringRan = Boolean(weatheringRes && weatheringRes.ran);
    const weatheringNotes = (weatheringRes && Array.isArray(weatheringRes.weatheringNotes)) ? weatheringRes.weatheringNotes : [];

    // Step 9-2：日跨ぎ自然災害抽選（6日目以降・クールダウン＆同日冪等・ON時のみ）
    let hazardRollRes = null;
    const hazardNotes = [];
    if (!skipHazardRoll && typeof window !== 'undefined' && typeof window.rollDailyHazard === 'function') {
      hazardRollRes = window.rollDailyHazard(day, {
        randFn: o.hazardRandFn,
        forceTrigger: Boolean(o.forceHazardTrigger),
        forceKind: o.forceHazardKind,
        forceScale: o.forceHazardScale,
        ignoreCooldown: Boolean(o.ignoreHazardCooldown)
      });
      if (hazardRollRes && hazardRollRes.triggered && hazardRollRes.hazard) {
        const hk = hazardRollRes.hazard.kind;
        if (hk === 'quake') hazardNotes.push('足元がかすかに揺れた気がする');
        else if (hk === 'tsunami') hazardNotes.push('海の潮がいつもより引いている');
        else if (hk === 'eruption') hazardNotes.push('遠くの空に灰色の煙が見える');
      }
    }

    // Step 11-1：日跨ぎエンティティ同期（同日冪等・Step 11-1 は自動スポーン0体）
    const entitySyncRes = syncEntitiesOnNewDay({
      day,
      prevDay,
      deltaDays,
      weatherKey,
      source,
      forceSync: Boolean(o.forceEntitySync)
    });
    const entitiesSynced = Boolean(entitySyncRes && entitySyncRes.ran);

    const hookCtx = {
      day,
      prevDay,
      deltaDays,
      source,
      weatherKey,
      windTier: windNow.tier,
      windDir: windNow.dir,
      expCommitted,
      expired,
      expiredNotes,
      natureSynced,
      decayRan,
      decayRes,
      decayNotes,
      weatheringRan,
      weatheringRes,
      weatheringNotes,
      hazardRollRes,
      hazardNotes,
      entitiesSynced,
      entitySyncRes
    };
    const hookResults = [];
    for (let i = 0; i < dailyWorldUpdateHooks.length; i++) {
      const entry = dailyWorldUpdateHooks[i];
      if (!entry || typeof entry.fn !== 'function') continue;
      try {
        const res = entry.fn(hookCtx);
        hookResults.push({ name: entry.name, ok: true, result: res });
      } catch (err) {
        hookResults.push({ name: entry.name, ok: false, error: String(err && err.message ? err.message : err) });
      }
    }

    return {
      day,
      prevDay,
      deltaDays,
      source,
      weatherKey,
      windTier: windNow.tier,
      windDir: windNow.dir,
      expCommitted,
      expired,
      expiredNotes,
      natureSynced,
      decayRan,
      decayRes,
      decayNotes,
      weatheringRan,
      weatheringRes,
      weatheringNotes,
      hazardRollRes,
      hazardNotes,
      entitiesSynced,
      entitySyncRes,
      hookResults
    };
  }

  function removeBagItem(itemId, qty = 1) {
    const want = Math.max(0, Math.floor(Number(qty) || 0));
    if (!itemId || want <= 0 || !Array.isArray(AE.state.bag)) return 0;
    let rem = want;
    for (let i = AE.state.bag.length - 1; i >= 0 && rem > 0; i--) {
      const s = AE.state.bag[i];
      if (s.id !== itemId) continue;
      const take = Math.min(rem, s.count);
      s.count -= take;
      rem -= take;
      if (s.count <= 0) AE.state.bag.splice(i, 1);
    }
    return want - rem;
  }

  function giveEmptyWaterBottle(pos) {
    const added = addBagItem('empty_water_bottle', 1);
    if (added > 0) return { bagged: true };
    const VW = window.VoxelWorld;
    if (VW && pos && !AE.state.inWater && VW.isLandXZ(pos.x, pos.z)) {
      VW.addItem('empty_water_bottle', pos.x, pos.y, pos.z, 1);
      return { bagged: false, dropped: true };
    }
    return { bagged: false, dropped: false };
  }

  function findFirstBagItemByTag(tag) {
    const slots = AE.state.bag || [];
    for (let i = 0; i < slots.length; i++) {
      if (slots[i] && slots[i].count > 0 && hasTag(slots[i].id, tag)) return slots[i].id;
    }
    return '';
  }

  function getStorageSummaryJa(withCode = false) {
    const st = AE.state.storage || {};
    const parts = Object.keys(st)
      .filter(k => (st[k] || 0) > 0)
      .map(k => `${formatItemName(k, withCode)}×${st[k]}`);
    const chests = getStoredChestsList();
    if (chests.length > 0) {
      const chLabels = chests.map(c => formatChestCodeTag(c, withCode));
      parts.push(`空の${chLabels.join('・')}`);
    }
    return parts.length ? parts.join('、') : '空っぽ';
  }

  function getStorageTotalCount() {
    const st = AE.state.storage || {};
    const itemSum = Object.keys(st).reduce((acc, k) => acc + Math.max(0, Math.floor(Number(st[k]) || 0)), 0);
    return itemSum + getStoredChestsList().length;
  }

  function getChestLootList(ch) {
    if (!ch || !Array.isArray(ch.loot)) return [];
    return ch.loot.filter(e => e && e.id && Number(e.count) > 0);
  }

  function isKnownEmptyChest(ch) {
    return Boolean(ch && (ch.inspected || ch.opened) && getChestLootList(ch).length === 0);
  }

  function getChestLootSummaryJa(ch, withCode = false) {
    const list = getChestLootList(ch);
    if (!list.length) return '空っぽ';
    return list.map(e => {
      const base = `${formatItemName(e.id, withCode)}×${Math.floor(Number(e.count))}`;
      return (isExpAndScoreEnabled() && Number.isFinite(Number(e.points)) && Number(e.points) > 0)
        ? `${base}(${Math.floor(Number(e.points))}点)`
        : base;
    }).join('・');
  }

  function addItemToChest(ch, itemId, qty = 1) {
    const want = Math.max(0, Math.floor(Number(qty) || 0));
    if (!ch || !itemId || want <= 0) return 0;
    if (String(itemId).toLowerCase() === 'chest' || isChestTargetText(itemId)) return 0;
    if (!Array.isArray(ch.loot)) ch.loot = [];
    const maxSt = getMaxStackForItem(itemId);
    let rem = want;
    for (let i = 0; i < ch.loot.length && rem > 0; i++) {
      const slot = ch.loot[i];
      if (slot && slot.id === itemId && !slot.points && !slot.initial && slot.count < maxSt) {
        const put = Math.min(rem, maxSt - slot.count);
        slot.count += put;
        rem -= put;
      }
    }
    while (rem > 0 && ch.loot.length < CONST.CHEST_MAX_SLOTS) {
      const put = Math.min(rem, maxSt);
      ch.loot.push({ id: itemId, count: put, initial: false });
      rem -= put;
    }
    return want - rem;
  }

  // ==========================================================================
  // 【土台ベース共通入出庫検算フック（毎ターンリセット＆想定外増減🔴検知）】
  // ==========================================================================
  function verifyApiTextSync(containerType, containerObj) {
    try {
      const bagCounts = getBagCountsMap();
      const bagText = (window.AI_SYS && window.AI_SYS.input && typeof window.AI_SYS.input.buildUserPrompt === 'function')
        ? window.AI_SYS.input.buildUserPrompt()
        : '';
      if (!bagText) return true;

      const bagLine = (bagText.split('\n').find(l => l.startsWith('[持ち物]')) || '');
      const bagKeys = Object.keys(bagCounts).filter(k => bagCounts[k] > 0);
      if (!bagKeys.length) {
        if (!bagLine.includes('なし')) return false;
      } else {
        for (let i = 0; i < bagKeys.length; i++) {
          const id = bagKeys[i];
          const expected = `${formatItemName(id, true)}×${bagCounts[id]}`;
          if (!bagLine.includes(expected)) return false;
        }
      }

      if (containerType === 'storage') {
        const stObj = AE.state.storage || {};
        const stKeys = Object.keys(stObj).filter(k => stObj[k] > 0);
        const stChests = getStoredChestsList();
        if (AE.state.insideBuildingId === 'storage' && isFacilityRuleLearned('storage')) {
          if (!stKeys.length && !stChests.length) {
            if (!bagText.includes('中身:空っぽ')) return false;
          } else {
            for (let i = 0; i < stKeys.length; i++) {
              const id = stKeys[i];
              if (!bagText.includes(`${formatItemName(id, true)}×${stObj[id]}`)) return false;
            }
          }
        }
      } else if (containerType === 'exchange') {
        if (AE.state.insideBuildingId === 'exchange' && isFacilityRuleLearned('exchange')) {
          const dep = AE.state.exchangeSoilDeposited || 0;
          if (!bagText.includes(`預け土:${dep}/`)) return false;
        }
      } else if (containerType === 'chest' && containerObj && containerObj.inspected) {
        const cMap = getChestCountsMap(containerObj);
        const cKeys = Object.keys(cMap);
        if (cKeys.length > 0 && bagText.includes(formatChestCodeTag(containerObj, true))) {
          for (let i = 0; i < cKeys.length; i++) {
            const id = cKeys[i];
            if (!bagText.includes(`${formatItemName(id, true)}×${cMap[id]}`)) return false;
          }
        }
      }
      return true;
    } catch (e) {
      return true;
    }
  }

  function recordTransferAudit(opts) {
    if (!opts) return null;
    const bagAfter = getBagCountsMap();
    const containerAfter = opts.containerAfterMap || {};
    const bagBefore = opts.bagBeforeMap || {};
    const containerBefore = opts.containerBeforeMap || {};

    const totalBefore = getTotalCountOfMap(bagBefore) + getTotalCountOfMap(containerBefore);
    const totalAfter = getTotalCountOfMap(bagAfter) + getTotalCountOfMap(containerAfter);
    const isExchange = (opts.containerType === 'exchange');
    const totalMatch = isExchange ? Boolean(opts.exchangeTotalOk !== false) : (totalBefore === totalAfter);

    const apiTextMatch = verifyApiTextSync(opts.containerType, opts.containerObj || null);

    const movedItems = [];
    const allIds = Array.from(new Set([
      ...Object.keys(bagBefore), ...Object.keys(bagAfter),
      ...Object.keys(containerBefore), ...Object.keys(containerAfter)
    ]));
    allIds.forEach(id => {
      const dBag = (bagAfter[id] || 0) - (bagBefore[id] || 0);
      const dCon = (containerAfter[id] || 0) - (containerBefore[id] || 0);
      if (dBag !== 0 || dCon !== 0) {
        movedItems.push({
          id,
          name: formatItemName(id, false),
          deltaBag: dBag,
          deltaContainer: dCon,
          bagAfter: bagAfter[id] || 0,
          containerAfter: containerAfter[id] || 0
        });
      }
    });

    const posOk = (opts.posCheckOk !== false);
    const dirOk = (opts.dirCheckOk !== false);
    const executed = Boolean(opts.executed);
    const partial = Boolean(opts.partial);
    const blockedLegally = Boolean(opts.blockedLegally);

    let status = 'green';
    let badge = '🟢 一致';
    if ((executed && (!posOk || !dirOk)) || !totalMatch || !apiTextMatch || opts.forceRed) {
      status = 'red';
      badge = '🔴 異常';
    } else if (blockedLegally || partial || !executed) {
      status = 'yellow';
      badge = blockedLegally ? '🟡 正規ブロック' : '🟡 部分/制限';
    }

    const moveText = movedItems.length
      ? movedItems.map(m => `${m.name}${m.deltaContainer >= 0 ? '+' : ''}${m.deltaContainer}`).join('・')
      : '増減0';
    const dirTag = opts.aiDir ? `AI:${opts.aiDir}${opts.actualDir ? '→実:' + opts.actualDir : ''}` : '室内';
    const totalTag = isExchange ? '交換照合' : `総数:${totalBefore}→${totalAfter}`;
    const apiTag = apiTextMatch ? 'API:一致' : 'API:ズレ!';
    const reasonSuffix = opts.reason ? ` (${opts.reason})` : '';
    const barText = `${badge}｜${dirTag}(距${opts.distXZ ?? 0},差${opts.dy ?? 0})｜${moveText}｜${totalTag}｜${apiTag}${reasonSuffix}`;

    const audit = {
      timestamp: Date.now(),
      status,
      containerType: opts.containerType || 'storage',
      containerId: opts.containerId || 'storage',
      containerName: opts.containerName || '保管庫',
      action: opts.action || '',
      aiDir: opts.aiDir || 'なし',
      actualDir: opts.actualDir || '',
      distXZ: Number.isFinite(opts.distXZ) ? opts.distXZ : 0,
      dy: Number.isFinite(opts.dy) ? opts.dy : 0,
      posCheckOk: posOk,
      dirCheckOk: dirOk,
      executed,
      partial,
      blockedLegally,
      totalBefore,
      totalAfter,
      totalMatch,
      apiTextMatch,
      movedItems,
      reason: opts.reason || '',
      barText,
      fromPos: opts.fromPos ? { x: opts.fromPos.x, y: opts.fromPos.y, z: opts.fromPos.z } : null,
      toPos: opts.toPos ? { x: opts.toPos.x, y: opts.toPos.y, z: opts.toPos.z } : null
    };

    AE.state.lastTransferAudit = audit;
    return audit;
  }

  const VALID_ACTION_IDS = ['move', 'point', 'interact', 'dig', 'place', 'pickup', 'eat', 'drink', 'posture', 'throw', 'push', 'play', 'rest', 'sleep', 'craft', 'build'];

  function normalizeEngineActionName(rawAction) {
    const actionRaw = String(rawAction ?? '').trim().toLowerCase();
    if (!actionRaw) return { actionRaw: '', action: '' };
    const action = (actionRaw === 'swim' || actionRaw === 'fly') ? 'move'
      : (['read', 'exchange', 'store', 'take', 'use', 'check', 'open', 'fill'].includes(actionRaw) ? 'interact' : actionRaw);
    return { actionRaw, action };
  }

  function auditUnexpectedInventoryDelta(actionName, bagBefore, storageBefore, posNow) {
    if (AE.state.lastTransferAudit) return;
    const nonInventoryActions = ['move', 'point', 'posture', 'push', 'play', 'sleep'];
    const isInvalidAction = !actionName || !VALID_ACTION_IDS.includes(actionName);
    if (!isInvalidAction && !nonInventoryActions.includes(actionName)) return;

    const bagAfter = getBagCountsMap();
    const stAfter = normalizeStorageObj(AE.state.storage);
    const allIds = Array.from(new Set([
      ...Object.keys(bagBefore || {}), ...Object.keys(bagAfter),
      ...Object.keys(storageBefore || {}), ...Object.keys(stAfter)
    ]));

    let changed = false;
    for (let i = 0; i < allIds.length; i++) {
      const id = allIds[i];
      if ((bagBefore[id] || 0) !== (bagAfter[id] || 0) || (storageBefore[id] || 0) !== (stAfter[id] || 0)) {
        changed = true;
        break;
      }
    }
    if (!changed) return;

    recordTransferAudit({
      containerType: 'unexpected',
      containerId: actionName,
      containerName: `想定外増減(${actionName})`,
      action: actionName,
      aiDir: actionName,
      distXZ: 0,
      dy: 0,
      posCheckOk: false,
      dirCheckOk: false,
      executed: true,
      forceRed: true,
      reason: `${actionName}ターンで持ち物/保管庫が想定外に増減`,
      bagBeforeMap: bagBefore,
      containerBeforeMap: storageBefore,
      containerAfterMap: stAfter,
      fromPos: posNow,
      toPos: posNow
    });
  }

  function getLastTransferAudit() {
    return (AE.state && AE.state.lastTransferAudit) ? AE.state.lastTransferAudit : null;
  }

  function createDefaultActionState() {
    resetSeenBitset();
    pendingGoalDecision = null;
    const legacyOn = isLegacyFacilitiesEnabled();
    return {
      stage: 1,
      gemScore: 0,
      bag: legacyOn
        ? [
            { id: 'onigiri', count: 5, obtainedDay: 1 },
            { id: 'water_bottle', count: 5, obtainedDay: 1 }
          ]
        : [],
      storage: {},
      storedChests: [],
      carriedChest: null,
      confirmedFacilities: {},
      learnedFacilities: {},
      visitedBuildings: {},
      recognizedTargets: {},
      recognizedKinds: {},
      activeThreats: [],
      currentGoal: '',
      currentGoalTarget: '',
      spatialPlaces: {},
      seenVoxelBits: '',
      lastMemoryChangeNotice: '',
      discoveredBalloon: false,
      justDiscoveredBalloon: false,
      justDiscoveredChest: null,
      justLearnedFacility: null,
      justExitedBuilding: null,
      justBoardedBalloon: false,
      justPlacedChestId: null,
      discoveredChests: {},
      signRead: false,
      inWater: false,
      inSpring: false,
      onBuilding: false,
      insideBuildingId: null,
      diveDepth: 0,
      diveTurns: 0,
      sleepTurnsLeft: 0,
      isResting: false,
      exchangeSoilDeposited: 0,
      lastAiMovePlan: null,
      lastTransferAudit: null,
      firstSuccessReactions: {
        climb: false,
        discovery: {},
        rule: {},
        itemUse: {}
      },
      fishingDaily: {
        day: 1,
        caught: 0,
        attempts: 0
      },
      sakuraBloomRecoverDays: {},
      hotSpringUseDays: {},
      natureReachFailed: {},
      goalFailStreak: 0,
      nextCraftSeq: 1,
      nextBuildSeq: 1,
      dailyGatherCounts: {},
      equipment: createEmptyEquipmentState(),
      wearUseCounts: {}
    };
  }

  function normalizeFirstSuccessReactions(raw) {
    const out = { climb: false, discovery: {}, rule: {}, itemUse: {} };
    if (!raw || typeof raw !== 'object') return out;
    out.climb = Boolean(raw.climb);
    ['discovery', 'rule', 'itemUse'].forEach(cat => {
      if (raw[cat] && typeof raw[cat] === 'object') {
        Object.keys(raw[cat]).forEach(k => {
          if (raw[cat][k]) out[cat][String(k)] = true;
        });
      }
    });
    return out;
  }

  function ensureFirstSuccessReactions() {
    if (!AE.state) return normalizeFirstSuccessReactions(null);
    if (!AE.state.firstSuccessReactions || typeof AE.state.firstSuccessReactions !== 'object') {
      AE.state.firstSuccessReactions = normalizeFirstSuccessReactions(null);
    } else {
      AE.state.firstSuccessReactions = normalizeFirstSuccessReactions(AE.state.firstSuccessReactions);
    }
    return AE.state.firstSuccessReactions;
  }

  function hasFirstSuccessReaction(category, key = '') {
    const rec = ensureFirstSuccessReactions();
    if (category === 'climb') return Boolean(rec.climb);
    if (!['discovery', 'rule', 'itemUse'].includes(category)) return false;
    const normKey = String(key || '').trim();
    if (!normKey) return false;
    return Boolean(rec[category] && rec[category][normKey]);
  }

  function consumeFirstSuccessReaction(category, key = '') {
    const rec = ensureFirstSuccessReactions();
    if (category === 'climb') {
      if (rec.climb) return false;
      rec.climb = true;
      return true;
    }
    if (!['discovery', 'rule', 'itemUse'].includes(category)) return false;
    const normKey = String(key || '').trim();
    if (!normKey) return false;
    if (!rec[category] || typeof rec[category] !== 'object') rec[category] = {};
    if (rec[category][normKey]) return false;
    rec[category][normKey] = true;
    return true;
  }

  AE.state = createDefaultActionState();

  function standUpFromSitIfPossible(pos = null, stats = null) {
    if (typeof ROBOT === 'undefined' || !ROBOT) return false;
    if (ROBOT.posture !== 'sit') return false;
    if (AE.state && AE.state.inWater) return false;
    const VW = window.VoxelWorld;
    const p = pos || getRobotPos();
    const st = stats || getBodyStats();
    const insideBld = (VW && typeof VW.getBuildingAt === 'function')
      ? VW.getBuildingAt(p.x, p.y, p.z)
      : null;
    const canStandHere = Boolean(insideBld) || !VW || VW.getCeilingClearance(p.x, p.y, p.z, st.wRank) >= st.standH;
    if (canStandHere) {
      ROBOT.posture = 'stand';
      return true;
    }
    return false;
  }

  function syncRobotFlags() {
    const VW = window.VoxelWorld;
    if (typeof ROBOT !== 'undefined' && ROBOT) {
      if (!isLegacyFacilitiesEnabled() && AE.state.isResting
          && VW && typeof VW.getPlacedSprings === 'function' && ROBOT.pos) {
        const posNow = getRobotPos();
        const statsNow = getBodyStats();
        if (!findReachablePlacedSpring(posNow, statsNow)) {
          AE.state.isResting = false;
          standUpFromSitIfPossible(posNow, statsNow);
        }
      }
      ROBOT.sleepTurnsLeft = Math.max(0, Math.floor(Number(AE.state.sleepTurnsLeft) || 0));
      ROBOT.isResting = Boolean(AE.state.isResting);
      ROBOT.carriedChest = AE.state.carriedChest || null;
      if (VW && typeof VW.getBuildingAt === 'function' && ROBOT.pos && !AE.state.inWater) {
        const b = VW.getBuildingAt(ROBOT.pos.x, ROBOT.pos.y, ROBOT.pos.z);
        AE.state.insideBuildingId = b ? b.id : null;
      } else {
        AE.state.insideBuildingId = null;
      }
      ROBOT.insideBuildingId = AE.state.insideBuildingId;
    }
  }

  function exportState() {
    syncRobotFlags();
    AE.state.seenVoxelBits = encodeSeenBitsetToBase64();
    return JSON.parse(JSON.stringify(AE.state));
  }

  function importState(saved) {
    const base = createDefaultActionState();
    if (saved && typeof saved === 'object') {
      AE.state = Object.assign(base, JSON.parse(JSON.stringify(saved)));
      AE.state.stage = Math.max(1, Math.floor(Number(saved.stage) || 1));
      AE.state.gemScore = isExpAndScoreEnabled() ? Math.max(0, Math.floor(Number(saved.gemScore) || 0)) : 0;
      AE.state.bag = normalizeBagArray(saved.bag);
      AE.state.storage = normalizeStorageObj(saved.storage);
      AE.state.storedChests = Array.isArray(saved.storedChests)
        ? saved.storedChests.filter(c => c && typeof c === 'object').map(c => JSON.parse(JSON.stringify(c)))
        : [];
      AE.state.carriedChest = (saved.carriedChest && typeof saved.carriedChest === 'object')
        ? JSON.parse(JSON.stringify(saved.carriedChest))
        : null;
      if (!AE.state.confirmedFacilities || typeof AE.state.confirmedFacilities !== 'object') AE.state.confirmedFacilities = {};
      if (!AE.state.learnedFacilities || typeof AE.state.learnedFacilities !== 'object') AE.state.learnedFacilities = {};
      if (!AE.state.visitedBuildings || typeof AE.state.visitedBuildings !== 'object') {
        AE.state.visitedBuildings = Object.assign({}, AE.state.learnedFacilities || {});
      }
      if (!AE.state.recognizedTargets || typeof AE.state.recognizedTargets !== 'object') AE.state.recognizedTargets = {};
      if (!AE.state.recognizedKinds || typeof AE.state.recognizedKinds !== 'object') AE.state.recognizedKinds = {};
      if (!Array.isArray(AE.state.activeThreats)) AE.state.activeThreats = [];
      AE.state.currentGoal = String(saved.currentGoal || '').trim().slice(0, 32);
      AE.state.currentGoalTarget = sanitizeGoalTargetText(saved.currentGoalTarget);
      if (!AE.state.currentGoalTarget) {
        AE.state.currentGoal = '';
        AE.state.currentGoalTarget = '';
      }
      if (!AE.state.spatialPlaces || typeof AE.state.spatialPlaces !== 'object') AE.state.spatialPlaces = {};
      AE.state.lastMemoryChangeNotice = String(saved.lastMemoryChangeNotice || '');
      decodeSeenBitsetFromBase64(saved.seenVoxelBits || '');
      AE.state.discoveredBalloon = Boolean(saved.discoveredBalloon);
      AE.state.justDiscoveredBalloon = Boolean(saved.justDiscoveredBalloon);
      AE.state.justDiscoveredChest = (saved.justDiscoveredChest && typeof saved.justDiscoveredChest === 'object' && saved.justDiscoveredChest.id)
        ? saved.justDiscoveredChest
        : null;
      AE.state.justLearnedFacility = (saved.justLearnedFacility && typeof saved.justLearnedFacility === 'object' && saved.justLearnedFacility.name)
        ? saved.justLearnedFacility
        : null;
      AE.state.justExitedBuilding = (saved.justExitedBuilding && typeof saved.justExitedBuilding === 'object' && saved.justExitedBuilding.id)
        ? saved.justExitedBuilding
        : null;
      AE.state.justBoardedBalloon = Boolean(saved.justBoardedBalloon);
      AE.state.justPlacedChestId = saved.justPlacedChestId ? String(saved.justPlacedChestId) : null;
      if (!AE.state.discoveredChests || typeof AE.state.discoveredChests !== 'object') AE.state.discoveredChests = {};
      if (!Number.isFinite(AE.state.exchangeSoilDeposited)) AE.state.exchangeSoilDeposited = 0;
      AE.state.signRead = Boolean(saved.signRead);
      AE.state.inWater = Boolean(saved.inWater);
      AE.state.inSpring = false;
      AE.state.onBuilding = Boolean(saved.onBuilding);
      AE.state.insideBuildingId = saved.insideBuildingId ? String(saved.insideBuildingId) : null;
      AE.state.sleepTurnsLeft = Math.max(0, Math.floor(Number(saved.sleepTurnsLeft) || 0));
      AE.state.isResting = Boolean(saved.isResting);
      AE.state.lastAiMovePlan = null;
      AE.state.lastTransferAudit = null;
      AE.state.firstSuccessReactions = normalizeFirstSuccessReactions(saved.firstSuccessReactions);
      AE.state.fishingDaily = normalizeFishingDaily(saved.fishingDaily, getCurrentGameDaySafe());
      AE.state.sakuraBloomRecoverDays = normalizeSakuraBloomRecoverDays(saved.sakuraBloomRecoverDays);
      AE.state.hotSpringUseDays = normalizeHotSpringUseDays(saved.hotSpringUseDays);
      AE.state.natureReachFailed = normalizeNatureReachFailed(saved.natureReachFailed);
      const nextWearCounts = {};
      if (saved.wearUseCounts && typeof saved.wearUseCounts === 'object' && !Array.isArray(saved.wearUseCounts)) {
        Object.keys(saved.wearUseCounts).forEach(k => {
          const idKey = String(k || '').trim();
          const v = Number(saved.wearUseCounts[k]);
          if (idKey && Number.isFinite(v) && v > 0) {
            nextWearCounts[idKey] = Math.max(0, Math.min(WEAR_USES_PER_DURABILITY - 1, Math.floor(v)));
          }
        });
      }
      AE.state.wearUseCounts = nextWearCounts;
      AE.state.equipment = normalizeEquipmentState(saved.equipment);
      AE.state.goalFailStreak = AE.state.currentGoalTarget
        ? Math.max(0, Math.floor(Number(saved.goalFailStreak) || 0))
        : 0;
      let maxCraftSeq = Math.max(1, Math.floor(Number(saved.nextCraftSeq) || 1));
      (AE.state.bag || []).forEach(s => {
        const m = s && s.isCrafted && String(s.id || '').match(/^craft_(\d+)$/i);
        if (m) maxCraftSeq = Math.max(maxCraftSeq, Math.floor(Number(m[1])) + 1);
      });
      EQUIPMENT_SLOT_KEYS.forEach(slotKey => {
        const eqItem = AE.state.equipment && AE.state.equipment[slotKey];
        const m = eqItem && eqItem.isCrafted && String(eqItem.id || '').match(/^craft_(\d+)$/i);
        if (m) maxCraftSeq = Math.max(maxCraftSeq, Math.floor(Number(m[1])) + 1);
      });
      const VWSeq = window.VoxelWorld;
      if (VWSeq && Array.isArray(VWSeq.items)) {
        VWSeq.items.forEach(it => {
          const m = it && it.isCrafted && String(it.id || '').match(/^craft_(\d+)$/i);
          if (m) maxCraftSeq = Math.max(maxCraftSeq, Math.floor(Number(m[1])) + 1);
        });
      }
      AE.state.nextCraftSeq = maxCraftSeq;
      let maxBuildSeq = Math.max(1, Math.floor(Number(saved.nextBuildSeq) || 1));
      if (VWSeq && Array.isArray(VWSeq.structures)) {
        VWSeq.structures.forEach(st => {
          const m = st && String(st.id || '').match(/^struct_(\d+)$/i);
          if (m) maxBuildSeq = Math.max(maxBuildSeq, Math.floor(Number(m[1])) + 1);
        });
      }
      AE.state.nextBuildSeq = maxBuildSeq;
      const rawDailyGather = (saved.dailyGatherCounts && typeof saved.dailyGatherCounts === 'object') ? saved.dailyGatherCounts : {};
      const cleanDailyGather = {};
      Object.keys(rawDailyGather).forEach(k => {
        const rec = rawDailyGather[k];
        if (!rec || typeof rec !== 'object') return;
        cleanDailyGather[k] = {
          day: Math.max(1, Math.floor(Number(rec.day) || 1)),
          count: Math.max(0, Math.floor(Number(rec.count) || 0))
        };
      });
      AE.state.dailyGatherCounts = cleanDailyGather;
    } else {
      AE.state = base;
    }
    if (!isLegacyFacilitiesEnabled()) {
      AE.state.carriedChest = null;
      AE.state.insideBuildingId = null;
      AE.state.onBuilding = false;
      AE.state.justDiscoveredBalloon = false;
      AE.state.justDiscoveredChest = null;
      AE.state.justLearnedFacility = null;
      AE.state.justExitedBuilding = null;
      AE.state.justBoardedBalloon = false;
      AE.state.justPlacedChestId = null;
    }
    if (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) {
      ROBOT.rotY = snapRotTo8Dir(ROBOT.rotY);
    }
    syncRobotFlags();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    if (typeof window.renderLearnedRulesList === 'function') window.renderLearnedRulesList();
  }

  function saveState() {
    // Phase 1.5 優先度2：永続化は WORLD_SAVE_KEY (saveWorldState) へ一本化し、
    // ここではフラグ・視界ビット列・UIの同期のみを行う（二重保存解消）
    syncRobotFlags();
    AE.state.seenVoxelBits = encodeSeenBitsetToBase64();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    if (typeof window.renderLearnedRulesList === 'function') window.renderLearnedRulesList();
  }

  function loadState() {
    try {
      if (window._PENDING_LOADED_WORLD_DATA && window._PENDING_LOADED_WORLD_DATA.actionState) {
        importState(window._PENDING_LOADED_WORLD_DATA.actionState);
        saveState();
        return;
      }
      // 旧セーブ互換：WORLD_SAVE_KEY に actionState がなく旧別キーのみに残っている場合は救出して本体へ統合
      const raw = (typeof safeStorage !== 'undefined')
        ? safeStorage.getItem(CONST.STORAGE_KEY)
        : (typeof localStorage !== 'undefined' ? localStorage.getItem(CONST.STORAGE_KEY) : null);
      if (raw) {
        importState(JSON.parse(raw));
        if (typeof saveWorldState === 'function') {
          saveWorldState();
        }
      } else {
        AE.state = createDefaultActionState();
      }
    } catch (e) {
      AE.state = createDefaultActionState();
    }
    syncRobotFlags();
    if (typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
    if (typeof window.renderLearnedRulesList === 'function') window.renderLearnedRulesList();
  }

  function resetState() {
    AE.state = createDefaultActionState();
    ensureInitialEntities({ day: 1 });
    saveState();
  }

  // Step 5：1ターン基本消費の単一窓口（範囲外・null・undefined・非数値は既定Tierへ安全フォールバック）
  function getBaseDrainSpec(tierOverride) {
    const parseValidTier = (v) => {
      if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
      const n = Number(v);
      if (!Number.isFinite(n)) return null;
      const t = Math.floor(n);
      if (t !== n || t < 1 || t > 5) return null;
      return BASE_DRAIN_TIER_TABLE[t] ? t : null;
    };
    const defaultTier = parseValidTier(CONST.BASE_DRAIN_TIER) || DEFAULT_BASE_DRAIN_TIER;
    const resolvedTier = (tierOverride !== undefined)
      ? (parseValidTier(tierOverride) || defaultTier)
      : defaultTier;
    const entry = BASE_DRAIN_TIER_TABLE[resolvedTier] || BASE_DRAIN_TIER_TABLE[DEFAULT_BASE_DRAIN_TIER];
    return {
      tier: entry.tier,
      key: entry.key,
      label: entry.label,
      turnDrain: entry.turnDrain,
      actionDrain: entry.actionDrain,
      totalDrain: entry.totalDrain
    };
  }

  function getBaseTurnDrainAmount(tierOverride) {
    return getBaseDrainSpec(tierOverride).totalDrain;
  }

  function computeMetabolismBySizeAvg() {
    const drainSpec = getBaseDrainSpec();
    const baseTurnDrain = drainSpec.turnDrain;
    const baseActionDrain = drainSpec.actionDrain;
    return {
      baseDrainTier: drainSpec.tier,
      baseTurnDrain,
      baseActionDrain,
      baseTotalDrain: drainSpec.totalDrain,
      walkStepDrain: 0,
      baseHealthDrain: baseTurnDrain,
      baseThirstDrain: baseTurnDrain,
      baseHungerDrain: baseTurnDrain,
      baseEnergyDrain: baseTurnDrain,
      baseFulfillmentDrain: baseTurnDrain,
      starveHealthDrain: CONST.DAMAGE_ENABLED ? 4 : 0,
      sleepHealthGain: CONST.SLEEP_TURN_RECOVERY,
      sleepEnergyGain: CONST.SLEEP_TURN_RECOVERY,
      sleepFulfillmentGain: CONST.SLEEP_TURN_RECOVERY,
      restHealthGain: CONST.REST_RECOVERY,
      restEnergyGain: CONST.REST_RECOVERY,
      restFulfillmentGain: CONST.REST_RECOVERY,
      sleepThirstDrain: 0,
      sleepHungerDrain: 0,
      eatHungerGain: CONST.ONIGIRI_RECOVERY,
      drinkThirstGain: CONST.WATER_BOTTLE_RECOVERY
    };
  }

  function getBodyStats() {
    const lims = getMoveLimits();
    const moveStep = lims.walkMaxStep;
    const balloonStep = lims.balloonMaxStep;
    const bagSlots = getBagSlotCap();
    const maxStack = Math.max(1, Math.floor(Number(BAG_RULES.defaultMaxStack) || 125));
    const phys = (typeof window !== 'undefined' && typeof window.getBodyPhysiqueState === 'function')
      ? window.getBodyPhysiqueState()
      : null;
    const hRank = (phys && Number.isFinite(phys.hRank)) ? phys.hRank : 1;
    const wRank = (phys && Number.isFinite(phys.wRank)) ? phys.wRank : 1;
    const slimRank = (phys && Number.isFinite(phys.slimRank)) ? phys.slimRank : 5;
    const sizeAvg = (phys && Number.isFinite(phys.sizeAvg)) ? phys.sizeAvg : 1;
    const stairMax = (phys && Number.isFinite(phys.stairMax)) ? phys.stairMax : 0;
    const standH = (phys && Number.isFinite(phys.standH)) ? phys.standH : 1;
    const crawlH = (phys && Number.isFinite(phys.crawlH)) ? phys.crawlH : 1;

    return Object.assign({
      hRank, wRank, slimRank, sizeAvg,
      stairMax,
      climbMax: 1,
      jumpClimbMax: 2,
      standH,
      crawlH,
      bodyHeight: standH,
      digReach: 1,
      digQuota: 1,
      moveMasses: Math.ceil(moveStep / 5),
      moveStep,
      balloonStep,
      safeDropH: 1,
      maxStackHeight: 50,
      bagSlots, maxStack,
      carryCap: bagSlots,
      throwMaxDist: 2
    }, computeMetabolismBySizeAvg());
  }

  function computeArcHorizontalDist(dropSubY, stats) {
    const drop = Math.max(0, Math.round(dropSubY));
    if (drop <= 4) return 1;
    if (drop <= 12) return 2;
    return 3;
  }

  function computeFallDamageRaw(dropSubY, stats) {
    const excess = Math.max(0, Math.round(dropSubY) - (stats ? stats.safeDropH : 1));
    if (excess <= 0) return 0;
    return excess * (10 + ((stats ? stats.wRank : 1) * 2));
  }

  function computeWaterFallDamageRaw(dropSubY, stats) {
    const drop = Math.max(0, Math.round(dropSubY));
    if (drop <= 0) return 0;
    const landDmg = computeFallDamageRaw(drop, stats);
    if (landDmg > 0) return Math.max(3, Math.round(landDmg * 0.5));
    if (drop >= 2) return 1;
    return 0;
  }

  function computeFallDamage(dropSubY, stats) {
    if (!CONST.DAMAGE_ENABLED) return 0;
    return computeFallDamageRaw(dropSubY, stats);
  }

  function computeUnderDigFallDamage(dropSubY, stats) {
    if (!CONST.DAMAGE_ENABLED) return 0;
    const drop = Math.max(0, Math.round(dropSubY));
    if (drop < stats.hRank) return 0;
    return (drop - stats.hRank + 1) * (8 + stats.wRank * 2);
  }

  function computeOverheadDigDamage(overheadDugCount) {
    if (!CONST.DAMAGE_ENABLED) return 0;
    const cnt = Math.max(0, Math.round(overheadDugCount));
    if (cnt <= 0) return 0;
    return Math.max(1, Math.round(cnt * 3.0));
  }

  function computeWaterFallDamage(dropSubY, stats) {
    if (!CONST.DAMAGE_ENABLED) return 0;
    return computeWaterFallDamageRaw(dropSubY, stats);
  }

  function isAdventureMax200() {
    return false;
  }

  function getRobotPos() {
    const p = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : { x: 2, y: 0, z: 2 };
    const x = Number.isFinite(p.x) ? Math.round(p.x) : 2;
    const z = Number.isFinite(p.z) ? Math.round(p.z) : 2;
    const VW = window.VoxelWorld;
    const y = AE.state.inWater
      ? ((VW ? VW.CONST.SEA_SURFACE_Y : -2) - (AE.state.diveDepth || 0))
      : (Number.isFinite(p.y) ? Math.round(p.y) : 0);
    return { x, y, z, absX: x, absZ: z };
  }

  function getRobotAbsPos() {
    const p = getRobotPos();
    return { absX: p.x, absZ: p.z, x: p.x, y: p.y, z: p.z };
  }

  function getRobotBaseSubY() {
    return getRobotPos().y;
  }

  function applyPosToRobot(x, y, z, posture) {
    if (typeof ROBOT === 'undefined' || !ROBOT) return;
    ROBOT.pos = { x: Math.round(x), y: Math.round(y), z: Math.round(z) };
    ROBOT.posture = posture;
    syncRobotFlags();
  }

  function findReachablePlacedSpring(pos, stats) {
    const VW = window.VoxelWorld;
    if (!VW || !pos || AE.state.inWater) return null;
    const insideBld = VW.getBuildingAt(pos.x, pos.y, pos.z);
    if (insideBld) return null;
    const springs = VW.getPlacedSprings();
    let best = null, bestDist = 9999;
    springs.forEach(sp => {
      if (Math.round(pos.y) !== Math.round(sp.y)) return;
      const dist = Math.max(Math.abs(pos.x - sp.x), Math.abs(pos.z - sp.z));
      if (dist <= 1 && dist < bestDist) {
        bestDist = dist;
        best = sp;
      }
    });
    return best;
  }

  function findReachableSign(pos, stats) {
    const VW = window.VoxelWorld;
    if (!VW || typeof VW.getSignPos !== 'function' || AE.state.inWater) return null;
    const sp = VW.getSignPos();
    if (!sp) return null;
    const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, sp.x, sp.z, 1);
    const dy = Math.abs(pos.y - sp.y);
    if (dist <= 1 && dy <= Math.max(1, stats.hRank)) return sp;
    return null;
  }

  function hasDroppedItemAt(x, y, z) {
    const VW = window.VoxelWorld;
    if (!VW || !Array.isArray(VW.items) || !VW.items.length) return false;
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    return VW.items.some(it => it && it.count > 0 && it.x === ix && it.y === iy && it.z === iz);
  }

  function measureWallHeightAbove(x, fromY, z) {
    const VW = window.VoxelWorld;
    let y = fromY;
    while (y <= VW.CONST.MAX_Y && VW.isSolid(x, y, z)) y++;
    return Math.max(0, y - fromY);
  }

  function findPlaceTargetFloorY(tx, curY, tz, allowStepUp = true) {
    const VW = window.VoxelWorld;
    if (!VW || !VW.isLandXZ(tx, tz)) return { ok: false, reason: 'sea', floorY: VW ? VW.CONST.VOID_Y : -26 };
    const ix = Math.round(tx), iy = Math.round(curY), iz = Math.round(tz);
    if (VW.inBounds(ix, iy, iz) && !VW.isSolid(ix, iy, iz)) {
      const fy = VW.findFloorBelowCell(ix, iy, iz);
      if (fy < VW.CONST.MIN_Y) return { ok: false, reason: 'void', floorY: fy };
      if (!VW.inBounds(ix, fy, iz) || VW.isSolid(ix, fy, iz)) return { ok: false, reason: 'blocked', floorY: fy };
      return { ok: true, floorY: fy, steppedUp: false };
    }
    if (allowStepUp && VW.inBounds(ix, iy + 1, iz) && !VW.isSolid(ix, iy + 1, iz)) {
      return { ok: true, floorY: iy + 1, steppedUp: true };
    }
    return { ok: false, reason: 'blocked', floorY: iy };
  }

  function isCellExposedForDig(x, y, z) {
    const VW = window.VoxelWorld;
    if (!VW) return false;
    if (typeof VW.isDigExposed === 'function') return VW.isDigExposed(x, y, z);
    return VW.isExposed(x, y, z);
  }

  function isDiggableSoilCell(x, y, z) {
    const VW = window.VoxelWorld;
    if (!VW || !VW.inBounds(x, y, z)) return false;
    const B = VW.CONST.BLOCK;
    const blk = VW.get(x, y, z);
    if (blk === B.AIR || blk === B.BUILDING || blk === B.CHEST || blk === B.SIGN || blk === B.SPRING || blk === B.GEM || blk === B.NATURE) return false;
    return Boolean(VW.isDiggable(x, y, z) && isCellExposedForDig(x, y, z));
  }

  function canDigSoilInDirection(pos, dx, dz, dy) {
    const VW = window.VoxelWorld;
    if (!VW) return false;
    if (dy < 0 && dx === 0 && dz === 0) return false;
    if (dy > 0 && dx === 0 && dz === 0) return isDiggableSoilCell(pos.x, pos.y + 1, pos.z);
    if (dx === 0 && dz === 0) return false;
    const tx = pos.x + dx;
    const tz = pos.z + dz;
    if (!VW.isLandXZ(tx, tz)) return false;
    if (dy < 0) return isDiggableSoilCell(tx, pos.y - 1, tz);
    if (dy > 0) return isDiggableSoilCell(tx, pos.y + 1, tz);
    if (AE.state.inWater) {
      return isDiggableSoilCell(tx, pos.y + 1, tz) || isDiggableSoilCell(tx, pos.y, tz);
    }
    return isDiggableSoilCell(tx, pos.y, tz) || isDiggableSoilCell(tx, pos.y - 1, tz);
  }

  function findFirstDiggableSoilRelDir(pos, rotY, preferFlatFloor = false) {
    const VW = window.VoxelWorld;
    if (!VW || AE.state.inWater) return '';
    if (preferFlatFloor) {
      for (let i = 0; i < HORIZ_REL_DIRS_8.length; i++) {
        const wd = relativeDirToWorldDir(HORIZ_REL_DIRS_8[i], rotY);
        const tx = pos.x + wd.dx, tz = pos.z + wd.dz;
        if (VW.isLandXZ(tx, tz) && !VW.isSolid(tx, pos.y, tz) && isDiggableSoilCell(tx, pos.y - 1, tz)) {
          return HORIZ_REL_DIRS_8[i];
        }
      }
    }
    for (let i = 0; i < HORIZ_REL_DIRS_8.length; i++) {
      const wd = relativeDirToWorldDir(HORIZ_REL_DIRS_8[i], rotY);
      if (canDigSoilInDirection(pos, wd.dx, wd.dz, 0)) return HORIZ_REL_DIRS_8[i];
    }
    return '';
  }

  function findFirstEmptyGroundRelDir(pos, rotY, stats) {
    const VW = window.VoxelWorld;
    if (!VW || AE.state.inWater) return '';
    const B = VW.CONST.BLOCK;
    for (let i = 0; i < HORIZ_REL_DIRS_8.length; i++) {
      const rel = HORIZ_REL_DIRS_8[i];
      const wd = relativeDirToWorldDir(rel, rotY);
      const tx = pos.x + wd.dx;
      const tz = pos.z + wd.dz;
      if (!VW.isLandXZ(tx, tz)) continue;
      if (VW.isBuilding(tx, pos.y, tz)) continue;
      if (VW.isChestBlock && VW.isChestBlock(tx, pos.y, tz)) continue;
      if (VW.isSignBlock && VW.isSignBlock(tx, pos.y, tz)) continue;
      if (VW.isNatureBlock && VW.isNatureBlock(tx, pos.y, tz)) continue;
      const pf = findPlaceTargetFloorY(tx, pos.y, tz, true);
      if (!pf.ok) continue;
      const belowBlk = VW.get(tx, pf.floorY - 1, tz);
      if (belowBlk === B.BUILDING || belowBlk === B.CHEST || belowBlk === B.SIGN || belowBlk === B.SPRING || belowBlk === B.NATURE) continue;
      return rel;
    }
    return '';
  }

  function findFirstFlatMoveRelDir(pos, rotY, stats) {
    const VW = window.VoxelWorld;
    if (!VW || AE.state.inWater) return '';
    for (let i = 0; i < HORIZ_REL_DIRS_8.length; i++) {
      const rel = HORIZ_REL_DIRS_8[i];
      const wd = relativeDirToWorldDir(rel, rotY);
      const tx = pos.x + wd.dx;
      const tz = pos.z + wd.dz;
      if (!VW.isLandXZ(tx, tz) || VW.isSeaXZ(tx, tz) || VW.isWaterfallXZ(tx, tz)) continue;
      if (VW.isSolid(tx, pos.y, tz)) continue;
      const floorY = VW.findFloorBelowCell(tx, pos.y, tz);
      if (floorY !== pos.y) continue;
      if (wd.dx !== 0 && wd.dz !== 0 && isDiagonalCornerBlocked(pos.x, pos.z, tx, tz, pos.y, floorY)) continue;
      return rel;
    }
    return '';
  }

  function findFirstLowerStepRelDir(pos, rotY) {
    const VW = window.VoxelWorld;
    if (!VW || AE.state.inWater) return '';
    const B = VW.CONST.BLOCK;
    for (let i = 0; i < HORIZ_REL_DIRS_8.length; i++) {
      const wd = relativeDirToWorldDir(HORIZ_REL_DIRS_8[i], rotY);
      const tx = pos.x + wd.dx;
      const tz = pos.z + wd.dz;
      if (!VW.isLandXZ(tx, tz) || VW.isSeaXZ(tx, tz) || VW.isWaterfallXZ(tx, tz)) continue;
      if (VW.isSolid(tx, pos.y, tz)) continue;
      const floorY = VW.findFloorBelowCell(tx, pos.y, tz);
      if (floorY < VW.CONST.MIN_Y) continue;
      if (floorY - pos.y !== -1) continue;
      if (wd.dx !== 0 && wd.dz !== 0 && isDiagonalCornerBlocked(pos.x, pos.z, tx, tz, pos.y, floorY)) continue;
      const belowBlk = VW.get(tx, floorY - 1, tz);
      if (belowBlk === B.BUILDING || belowBlk === B.CHEST || belowBlk === B.SIGN || belowBlk === B.SPRING || belowBlk === B.NATURE) continue;
      return HORIZ_REL_DIRS_8[i];
    }
    return '';
  }

  function formatChestLabel(ch, withCode = true) {
    const base = formatChestCodeTag(ch, withCode);
    if (!ch) return `${base}(閉)`;
    const loot = getChestLootList(ch);
    if (ch.opened) {
      if (loot.length > 0) return `${base}(開・中に${getChestLootSummaryJa(ch, withCode)})`;
      return `空の${base}(開)`;
    }
    if (ch.inspected) {
      if (loot.length > 0) return `${base}(閉・中に${getChestLootSummaryJa(ch, withCode)})`;
      return `空の${base}(閉)`;
    }
    return `${base}(閉)`;
  }

  function isWithinChestOneCell(x, y, z, ch) {
    if (!ch) return false;
    return Math.abs(ch.x - x) <= 1 && Math.abs(ch.z - z) <= 1 && Math.abs(ch.y - y) <= 1;
  }

  function checkChestDiscoveryInSight(pos, stats) {
    const VW = window.VoxelWorld;
    if (!VW || AE.state.inWater) return null;
    if (!AE.state.discoveredChests) AE.state.discoveredChests = {};
    const chests = (typeof VW.getChests === 'function') ? VW.getChests() : [];
    const eyeY = pos.y + Math.max(0.9, (stats ? stats.bodyHeight : 1) * 0.78);
    const wRank = stats ? stats.wRank : 1;

    for (let i = 0; i < chests.length; i++) {
      const ch = chests[i];
      if (!ch || !ch.id || !isChestVisibleExposed(ch)) continue;
      if (AE.state.discoveredChests[ch.id]) continue;
      const inSight = isWithinChestOneCell(pos.x, pos.y, pos.z, ch)
        || VW.hasLineOfSight(pos.x, eyeY, pos.z, ch.x, ch.y + 0.5, ch.z, wRank, 1);
      if (inSight) {
        AE.state.discoveredChests[ch.id] = true;
        const info = {
          id: ch.id,
          code: ch.code || 'C1',
          name: '宝箱',
          label: formatChestCodeTag(ch, true)
        };
        AE.state.justDiscoveredChest = info;
        return info;
      }
    }
    return null;
  }

  function checkChestDiscoveryAt(pos) {
    return checkChestDiscoveryInSight(pos, getBodyStats());
  }

  function checkBalloonDiscoveryInSight(pos, stats) {
    const VW = window.VoxelWorld;
    if (!isLegacyFacilitiesEnabled() || !VW || !VW.BALLOON_SPOT || VW.BALLOON_SPOT.fallenOut || AE.state.inWater) return false;
    if (AE.state.discoveredBalloon) return false;
    const bl = VW.BALLOON_SPOT;
    const eyeY = pos.y + Math.max(0.9, (stats ? stats.bodyHeight : 1) * 0.78);
    const dist = getStepDistXZ(pos.x, pos.z, stats ? stats.wRank : 1, bl.x, bl.z, 1);
    const inSight = (dist <= 1 && Math.abs(pos.y - (bl.y || 0)) <= 3)
      || VW.hasLineOfSight(pos.x, eyeY, pos.z, bl.x, (bl.y || 0) + 0.6, bl.z, stats ? stats.wRank : 1, 1);
    if (inSight) {
      AE.state.discoveredBalloon = true;
      AE.state.justDiscoveredBalloon = true;
      return true;
    }
    return false;
  }

  function canExitBuildingStep(curX, curY, curZ, nextX, nextZ) {
    const VW = window.VoxelWorld;
    if (!VW) return { ok: false, isDiagonal: false, blockedOuter: false, midAirExitBlocked: false };
    const dx = nextX - curX;
    const dz = nextZ - curZ;
    if (Math.abs(dx) > 1 || Math.abs(dz) > 1 || (dx === 0 && dz === 0)) {
      return { ok: false, isDiagonal: false, blockedOuter: false, midAirExitBlocked: false };
    }
    const bld = VW.getBuildingAt(curX, curY, curZ);
    const isHoriz8Exit = Boolean(bld && bld.exitFaces === 'horiz8');
    const isDiag = (dx !== 0 && dz !== 0);

    if (!isHoriz8Exit && isDiag) {
      return { ok: false, isDiagonal: true, blockedOuter: false, midAirExitBlocked: false };
    }
    if (!VW.canExitBuildingTo(curX, curY, curZ, nextX, curY, nextZ)) {
      return { ok: false, isDiagonal: isDiag, blockedOuter: false, midAirExitBlocked: false };
    }
    if (VW.isWaterfallXZ(nextX, nextZ)) return { ok: false, isDiagonal: isDiag, blockedOuter: true, midAirExitBlocked: false };
    if (!VW.isSeaXZ(nextX, nextZ) && VW.isSolid(nextX, curY, nextZ)) {
      return { ok: false, isDiagonal: isDiag, blockedOuter: true, midAirExitBlocked: false };
    }
    if (isDiag && isHoriz8Exit) {
      const b1 = !VW.isSeaXZ(nextX, curZ) && VW.isSolid(nextX, curY, curZ);
      const b2 = !VW.isSeaXZ(curX, nextZ) && VW.isSolid(curX, curY, nextZ);
      if (b1 && b2) return { ok: false, isDiagonal: true, blockedOuter: true, midAirExitBlocked: false };
    }
    if (bld && bld.id === 'balloon') {
      const isGrounded = !VW.inBounds(curX, curY - 1, curZ) || VW.isSolid(curX, curY - 1, curZ);
      const nextHasSameHeightFloor = !VW.isSeaXZ(nextX, nextZ)
        && VW.inBounds(nextX, curY - 1, nextZ)
        && VW.isSolid(nextX, curY - 1, nextZ);
      if (!isGrounded && !nextHasSameHeightFloor) {
        return { ok: false, isDiagonal: isDiag, blockedOuter: false, midAirExitBlocked: true };
      }
    }
    return { ok: true, isDiagonal: isDiag, blockedOuter: false, midAirExitBlocked: false };
  }

  function getAvailableBuildingExitRels(pos, rotY) {
    const frontExits = [];
    const diagExits = [];
    const orderedAll = [];
    HORIZ_REL_DIRS_8.forEach(rel => {
      const wd = relativeDirToWorldDir(rel, rotY);
      const res = canExitBuildingStep(pos.x, pos.y, pos.z, pos.x + wd.dx, pos.z + wd.dz);
      if (res.ok) {
        orderedAll.push(rel);
        if (res.isDiagonal) diagExits.push(rel);
        else frontExits.push(rel);
      }
    });
    return { frontExits, diagExits, allExits: orderedAll };
  }

  function settleWorldGravity() {
    const VW = window.VoxelWorld;
    if (!VW || typeof VW.settleGravityStructures !== 'function') {
      return {
        fellBuildings: [], fellOutBuildings: [],
        fellChests: [], fellOutChests: [],
        fellSigns: [], fellOutSigns: [],
        fellStructures: [], fellOutStructures: [],
        fellItems: 0, fellOutItems: 0
      };
    }
    const res = VW.settleGravityStructures();
    if (res && Array.isArray(res.fellStructures) && res.fellStructures.length > 0 && typeof VW.getStructures === 'function') {
      const list = VW.getStructures();
      res.fellStructures.forEach(fs => {
        if (!fs || !fs.id) return;
        const st = list.find(s => s && s.id === fs.id);
        if (st) recordStructureSpatialMemory(st, 'gravity_fall');
      });
    }
    if (res && Array.isArray(res.fellOutStructures) && res.fellOutStructures.length > 0 && AE.state && AE.state.spatialPlaces) {
      res.fellOutStructures.forEach(fs => {
        if (fs && fs.id) delete AE.state.spatialPlaces[`structure:${fs.id}`];
      });
    }
    return res;
  }

  function formatGravityFallNotes(gravRes) {
    const notes = [];
    if (!gravRes) return notes;
    (gravRes.fellBuildings || []).forEach(b => notes.push(`${formatBldLabel(b, false, false)}の下の土が抜けて下へ落ちた`));
    (gravRes.fellOutBuildings || []).forEach(b => notes.push(`${formatBldLabel(b, false, false)}が底の穴から下へ落ちた`));
    (gravRes.fellChests || []).forEach(() => notes.push('宝箱の下の土が抜けて下へ落ちた'));
    (gravRes.fellOutChests || []).forEach(() => notes.push('宝箱が底の穴から下へ落ちた'));
    (gravRes.fellStructures || []).forEach(s => notes.push(`${s.name || 'めじるし'}の下の土が抜けて下へ落ちた`));
    (gravRes.fellOutStructures || []).forEach(s => notes.push(`${s.name || 'めじるし'}が底の穴から下へ落ちた`));
    if ((gravRes.fellSigns || []).length > 0) notes.push('木の板が下へ落ちた');
    if ((gravRes.fellOutSigns || []).length > 0) notes.push('木の板が底の穴から下へ落ちた');
    if ((gravRes.fellItems || 0) > 0) notes.push('上の落ち物が下へ落ちた');
    if ((gravRes.fellOutItems || 0) > 0) notes.push('落ち物が底の穴から下へ落ちた');
    return notes;
  }

  function isGravityLandingBlockedAt(x, y, z) {
    const VW = window.VoxelWorld;
    if (!VW) return false;
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    if (!VW.inBounds(ix, iy, iz) || VW.isSolid(ix, iy, iz)) return true;
    if (VW.isNatureBlock && VW.isNatureBlock(ix, iy - 1, iz)) return true;
    if (VW.isStructureBlock && VW.isStructureBlock(ix, iy - 1, iz)) {
      const stLand = VW.getStructureAt ? VW.getStructureAt(ix, iy - 1, iz) : null;
      if (!isStructureFunctional(stLand) || !stLand.climbable) return true;
    }
    if (isNaturalSpringBlockAt(ix, iy - 1, iz)) return true;
    if (typeof VW.getEntityAt === 'function' && (VW.getEntityAt(ix, iy, iz) || VW.getEntityAt(ix, iy - 1, iz))) return true;
    return false;
  }

  function findSafeGravityLandingFallback(posX, startY, posZ, stats) {
    const VW = window.VoxelWorld;
    if (!VW) return null;
    const wRank = stats ? stats.wRank : 1;
    const minClear = stats ? (stats.crawlH || 1) : 1;
    let bestLand = null;
    let bestSea = null;

    for (let radius = 1; radius <= 2; radius++) {
      for (let ox = -radius; ox <= radius; ox++) {
        for (let oz = -radius; oz <= radius; oz++) {
          if (Math.max(Math.abs(ox), Math.abs(oz)) !== radius) continue;
          const tx = posX + ox;
          const tz = posZ + oz;
          if (VW.isWaterfallXZ && VW.isWaterfallXZ(tx, tz)) continue;
          if (VW.isSeaXZ && VW.isSeaXZ(tx, tz)) {
            if (!AE.state.carriedChest && !bestSea) {
              const seaY = VW.CONST.SEA_SURFACE_Y;
              bestSea = { x: tx, y: seaY, z: tz, inWater: true };
            }
            continue;
          }
          if (!VW.isLandXZ || !VW.isLandXZ(tx, tz)) continue;
          const fy = VW.findFootprintFloorBelow(tx, startY, tz, wRank);
          if (fy < VW.CONST.MIN_Y || fy > startY) continue;
          if (isGravityLandingBlockedAt(tx, fy, tz)) continue;
          const clear = VW.getCeilingClearance(tx, fy, tz, wRank);
          if (clear < minClear) continue;
          const score = radius * 100 + Math.abs(startY - fy);
          if (!bestLand || score < bestLand.score) {
            bestLand = { x: tx, y: fy, z: tz, inWater: false, score };
          }
        }
      }
      if (bestLand) return bestLand;
    }
    return bestSea;
  }

  function isGroundedForRest(pos, insideBld = null) {
    if (insideBld) return true;
    const VW = window.VoxelWorld;
    if (!VW || !pos || typeof VW.inBounds !== 'function' || typeof VW.isSolid !== 'function') return true;
    const ix = Math.round(pos.x), iy = Math.round(pos.y), iz = Math.round(pos.z);
    if (!VW.inBounds(ix, iy - 1, iz)) return true;
    return VW.isSolid(ix, iy - 1, iz);
  }

  function resolveRobotAfterGravity(pos, stats, stepPath) {
    const VW = window.VoxelWorld;
    const out = { curX: pos.x, curY: pos.y, curZ: pos.z, digDropSub: 0, underFallDmg: 0, poppedUp: false, voidClearFall: false, landedInWater: false };
    if (!VW || AE.state.inWater) return out;
    if (AE.state.insideBuildingId === 'balloon') return out;

    const curPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
    const rotNow = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : 0);

    if (VW.isSolid(pos.x, pos.y, pos.z) && !AE.state.insideBuildingId) {
      let safeY = pos.y + 1;
      while (safeY <= VW.CONST.MAX_Y && VW.isSolid(pos.x, safeY, pos.z)) safeY++;
      if (safeY <= VW.CONST.MAX_Y) {
        out.curY = safeY;
        out.poppedUp = true;
        AE.state.onBuilding = VW.isOnBuildingRoof(pos.x, safeY, pos.z, stats.wRank);
        applyPosToRobot(pos.x, safeY, pos.z, curPosture === 'sit' ? 'stand' : curPosture);
        return out;
      }
    }

    const newFloorY = VW.findFootprintFloorBelow(pos.x, pos.y, pos.z, stats.wRank);
    if (newFloorY < VW.CONST.MIN_Y) {
      const clearTargetY = (VW.CONST.VOID_Y || -26) - 6;
      out.voidClearFall = true;
      out.digDropSub = pos.y - clearTargetY;
      out.curY = clearTargetY;
      out.underFallDmg = 0;
      AE.state.onBuilding = false;
      applyPosToRobot(pos.x, clearTargetY, pos.z, 'fall');
      if (Array.isArray(stepPath)) {
        stepPath.push({
          x: pos.x, y: clearTargetY, z: pos.z, absX: pos.x, absZ: pos.z, subY: clearTargetY,
          posture: 'fall', inWater: false, inSpring: false,
          rotY: rotNow, stepKind: 'void_clear_fall',
          diffSub: clearTargetY - pos.y, horizSteps: 0, splash: false
        });
      }
      return out;
    }

    if (newFloorY < pos.y) {
      let landX = pos.x;
      let landY = newFloorY;
      let landZ = pos.z;
      let landInWater = false;

      if (isGravityLandingBlockedAt(pos.x, newFloorY, pos.z)) {
        const fallback = findSafeGravityLandingFallback(pos.x, pos.y, pos.z, stats);
        if (fallback) {
          landX = fallback.x;
          landY = fallback.y;
          landZ = fallback.z;
          landInWater = Boolean(fallback.inWater);
        }
      }

      out.curX = landX;
      out.curY = landY;
      out.curZ = landZ;
      out.landedInWater = landInWater;
      out.digDropSub = Math.max(0, pos.y - landY);
      out.underFallDmg = landInWater
        ? computeWaterFallDamage(out.digDropSub, stats)
        : computeUnderDigFallDamage(out.digDropSub, stats);

      let nextPosture = landInWater ? 'swim' : ((curPosture === 'sit') ? 'stand' : curPosture);
      if (!landInWater) {
        const clear = VW.getCeilingClearance(landX, landY, landZ, stats.wRank);
        if (nextPosture === 'stand' && clear < stats.standH && clear >= stats.crawlH) nextPosture = 'crawl';
        AE.state.inWater = false;
        AE.state.onBuilding = VW.isOnBuildingRoof(landX, landY, landZ, stats.wRank);
      } else {
        AE.state.inWater = true;
        AE.state.onBuilding = false;
      }
      applyPosToRobot(landX, landY, landZ, nextPosture);
      if (Array.isArray(stepPath)) {
        stepPath.push({
          x: landX, y: landY, z: landZ, absX: landX, absZ: landZ, subY: landY,
          posture: nextPosture, inWater: landInWater, inSpring: false,
          rotY: rotNow,
          stepKind: landInWater ? 'enter_water' : (out.underFallDmg > 0 ? 'high_drop' : 'safe_drop'),
          diffSub: -out.digDropSub, horizSteps: (landX !== pos.x || landZ !== pos.z) ? 1 : 0, splash: landInWater && out.digDropSub > 0
        });
      }
    }
    return out;
  }

  function describeVisibleDistantHint(pos, stats, baseRotY, wantCategory = 'any') {
    const VW = window.VoxelWorld;
    if (!VW || AE.state.inWater) return '';
    const rot8 = snapRotTo8Dir(baseRotY);
    const eyeY = pos.y + Math.max(0.9, stats.bodyHeight * 0.78);
    const selfRect = VW.getFootprintRect(pos.x, pos.z, stats.wRank);
    const found = [];

    if (wantCategory === 'any' || wantCategory === 'interact') {
      (VW.getChests ? VW.getChests() : []).forEach(ch => {
        if (!ch || !isChestVisibleExposed(ch) || isKnownEmptyChest(ch)) return;
        if (isChestHorizAdjacent8(pos.x, pos.y, pos.z, ch.x, ch.y, ch.z)) return;
        if (!isTargetInVision(pos, eyeY, ch, stats, 'chest')) return;
        const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, ch.x, ch.z, 1);
        const tRect = VW.getFootprintRect(ch.x, ch.z, 1);
        const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rot8);
        found.push({ dist, text: `${rel}(${formatDistantStepDistance(dist)})に${formatChestLabel(ch, true)}` });
      });

      const sp = (typeof VW.getSignPos === 'function') ? VW.getSignPos() : null;
      if (sp) {
        const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, sp.x, sp.z, 1);
        if (dist > 1 && isTargetInVision(pos, eyeY, sp, stats, 'sign')) {
          const tRect = VW.getFootprintRect(sp.x, sp.z, 1);
          const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rot8);
          found.push({ dist, text: `${rel}(${formatDistantStepDistance(dist)})に木の板` });
        }
      }

      VW.getVitalFacilities().forEach(f => {
        const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, f.x, f.z, f.wRank);
        if (dist <= 1) return;
        if (!isTargetInVision(pos, eyeY, f, stats, f.isPlacedSpring ? 'spring' : 'building')) return;
        const tRect = VW.getFootprintRect(f.x, f.z, 1);
        const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rot8);
        const label = f.isPlacedSpring ? '湧き水' : (f.isVehicle ? formatBldLabel(f, true, false) : `${formatBldLabel(f, true, false)}の入口`);
        found.push({ dist, text: `${rel}(${formatDistantStepDistance(dist)})に${label}` });
      });

      (typeof VW.getNatureObjects === 'function' ? VW.getNatureObjects() : []).forEach(obj => {
        if (!obj) return;
        const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, obj.x, obj.z, 1);
        if (dist <= 1) return;
        if (isNatureWalkUnreachable(obj)) return;
        if (!isTargetInVision(pos, eyeY, obj, stats, 'nature')) return;
        const tRect = VW.getFootprintRect(obj.x, obj.z, 1);
        const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rot8);
        const label = VW.formatNatureLabel(obj, true);
        found.push({ dist, text: `${rel}(${formatDistantStepDistance(dist)})に${label}` });
      });
    }

    if (wantCategory === 'any' || wantCategory === 'pickup') {
      (VW.items || []).forEach(it => {
        if (!it || it.count <= 0) return;
        const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1);
        if (dist <= 1) return;
        if (!isTargetInVision(pos, eyeY, it, stats, 'item')) return;
        const tRect = VW.getFootprintRect(it.x, it.z, 1);
        const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rot8);
        found.push({ dist, text: `${rel}(${formatDistantStepDistance(dist)})に${formatItemName(it.id, true)}` });
      });
    }

    if (!found.length) return '';
    found.sort((a, b) => a.dist - b.dist);
    return `（${found[0].text}がある。近づくにはmoveが必要）`;
  }

  // ==========================================================================
  // 【未知種別の視界スキャン＆フェーズ1⇄2自動判定】
  // ==========================================================================
  function findUnrecognizedVisibleTargets(pos, stats, rotY) {
    const VW = window.VoxelWorld;
    if (!VW || !pos || AE.state.inWater) return [];
    const insideBld = VW.getBuildingAt(pos.x, pos.y, pos.z);
    if (insideBld && insideBld.id !== 'balloon') return [];

    const eyeY = pos.y + Math.max(0.9, stats.bodyHeight * 0.78);
    const selfRect = VW.getFootprintRect(pos.x, pos.z, stats.wRank);
    const list = [];

    getActiveBuildingsList().forEach(b => {
      if (!b || b.fallenOut) return;
      if (insideBld && insideBld.id === b.id) return;
      const kindKey = b.isVehicle ? 'balloon' : 'building';
      if (isKindRecognized(kindKey)) return;
      const key = `bld:${b.id}`;
      if (isTargetRecognized(key)) return;
      if (!isTargetInVision(pos, eyeY, b, stats, 'building')) return;
      const by = Number.isFinite(b.y) ? b.y : (b.baseY || 0);
      const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, b.x, b.z, b.wRank || 1);
      const tRect = VW.getFootprintRect(b.x, b.z, 1);
      const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      const disp = getBuildingDisplayInfo(b);
      list.push({
        key,
        kindKey,
        kind: b.isVehicle ? 'balloon' : 'building',
        id: b.id,
        code: disp.code || b.code || '',
        name: disp.name,
        label: formatBldLabel(b, true, false),
        discoverWord: b.isVehicle ? '気球発見!' : '建物発見!',
        x: b.x, y: by, z: b.z,
        rel,
        dist
      });
    });

    (VW.getChests ? VW.getChests() : []).forEach(ch => {
      if (!ch || !ch.id || !isChestVisibleExposed(ch)) return;
      const kindKey = 'chest';
      if (isKindRecognized(kindKey)) return;
      const key = `chest:${ch.id}`;
      if (isTargetRecognized(key)) return;
      if (!isTargetInVision(pos, eyeY, ch, stats, 'chest')) return;
      const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, ch.x, ch.z, 1);
      const tRect = VW.getFootprintRect(ch.x, ch.z, 1);
      const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      list.push({
        key,
        kindKey,
        kind: 'chest',
        id: ch.id,
        code: ch.code || 'C1',
        name: '宝箱',
        label: formatChestCodeTag(ch, true),
        discoverWord: '宝箱発見!',
        x: ch.x, y: ch.y, z: ch.z,
        rel,
        dist
      });
    });

    (VW.items || []).forEach(it => {
      if (!it || it.count <= 0 || !it.id) return;
      const kindKey = `item:${it.id}`;
      if (isKindRecognized(kindKey)) return;
      if (!isTargetInVision(pos, eyeY, it, stats, 'item')) return;
      const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1);
      const tRect = VW.getFootprintRect(it.x, it.z, 1);
      const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      const itemName = formatItemName(it.id, false);
      list.push({
        key: `item:${it.id}:${it.x},${it.y},${it.z}`,
        kindKey,
        kind: 'item',
        id: it.id,
        code: (ITEM_TAGS[it.id] && ITEM_TAGS[it.id].code) || '',
        name: itemName,
        label: formatItemName(it.id, true),
        discoverWord: `${itemName}発見!`,
        x: it.x, y: it.y, z: it.z,
        rel,
        dist
      });
    });

    (typeof VW.getNatureObjects === 'function' ? VW.getNatureObjects() : []).forEach(obj => {
      if (!obj) return;
      const kindKey = `nature:${obj.typeId}`;
      const key = `nature:${obj.id}`;
      if (isKindRecognized(kindKey) || isTargetRecognized(key)) return;
      if (!isTargetInVision(pos, eyeY, obj, stats, 'nature')) return;
      const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, obj.x, obj.z, 1);
      const tRect = VW.getFootprintRect(obj.x, obj.z, 1);
      const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      const lbl = VW.formatNatureLabel(obj, true);
      list.push({
        key,
        kindKey,
        kind: 'nature',
        id: obj.id,
        typeId: obj.typeId,
        code: obj.code || '',
        name: obj.name,
        label: lbl,
        discoverWord: `${obj.name}発見!`,
        x: obj.x, y: obj.y, z: obj.z,
        rel,
        dist,
        walkUnreachable: isNatureWalkUnreachable(obj)
      });
    });

    list.sort((a, b) => a.dist - b.dist);
    return list;
  }

  function getDiscoveryPhaseInfo() {
    const VW = window.VoxelWorld;
    const pos = getRobotPos();
    const stats = getBodyStats();
    const rotY = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const hasActiveGoal = Boolean(AE.state && normalizeGoalKey(AE.state.currentGoalTarget));
    if (!VW) {
      return { phase: 2, hasUnknownKindInSight: false, hasActiveGoal, unknownCount: 0, unknownWords: [] };
    }
    const unrec = findUnrecognizedVisibleTargets(pos, stats, rotY);
    const hasUnknownKindInSight = unrec.length > 0;
    const unknownWords = Array.from(new Set(unrec.map(u => u.discoverWord).filter(Boolean)));
    return {
      phase: hasUnknownKindInSight ? 1 : 2,
      hasUnknownKindInSight,
      hasActiveGoal,
      unknownCount: unrec.length,
      unknownWords
    };
  }

  // 稼働中の発見対象と発見済み数の共通サマリー（内部・検証用。AIプロンプトへは渡さない）
  // 施設OFF時は稼働中の自然物のみ、施設ON時は建物・気球・宝箱も合算し、総数と発見済み数の対象集合を厳密に一致させる
  function getDiscoverySummary() {
    const VW = window.VoxelWorld;
    const legacyEnabled = isLegacyFacilitiesEnabled();
    const natureStat = { total: 0, discovered: 0, undiscovered: 0, walkableTotal: 0, walkableDiscovered: 0, aerialTotal: 0, aerialDiscovered: 0 };
    const buildingStat = { total: 0, discovered: 0, undiscovered: 0 };
    const balloonStat = { total: 0, discovered: 0, undiscovered: 0 };
    const chestStat = { total: 0, discovered: 0, undiscovered: 0 };

    if (VW) {
      const natureObjs = (typeof VW.getNatureObjects === 'function') ? VW.getNatureObjects().filter(Boolean) : [];
      natureObjs.forEach(obj => {
        const key = `nature:${obj.id}`;
        const kindKey = `nature:${obj.typeId}`;
        const isDisc = Boolean(isTargetRecognized(key) || isKindRecognized(kindKey));
        const mode = (typeof VW.getNatureAccessMode === 'function') ? VW.getNatureAccessMode(obj) : 'walk';
        natureStat.total++;
        if (isDisc) natureStat.discovered++;
        if (mode === 'walk') {
          natureStat.walkableTotal++;
          if (isDisc) natureStat.walkableDiscovered++;
        } else {
          natureStat.aerialTotal++;
          if (isDisc) natureStat.aerialDiscovered++;
        }
      });
      natureStat.undiscovered = natureStat.total - natureStat.discovered;

      if (legacyEnabled) {
        getActiveBuildingsList().forEach(b => {
          if (!b || b.fallenOut) return;
          const key = `bld:${b.id}`;
          if (b.isVehicle) {
            const isDisc = Boolean(isTargetRecognized(key) || isKindRecognized('balloon') || (AE.state && AE.state.discoveredBalloon));
            balloonStat.total++;
            if (isDisc) balloonStat.discovered++;
          } else {
            const isDisc = Boolean(isTargetRecognized(key) || isKindRecognized('building') || isBuildingVisited(b));
            buildingStat.total++;
            if (isDisc) buildingStat.discovered++;
          }
        });
        buildingStat.undiscovered = buildingStat.total - buildingStat.discovered;
        balloonStat.undiscovered = balloonStat.total - balloonStat.discovered;

        const chests = (typeof VW.getChests === 'function') ? VW.getChests().filter(ch => ch && ch.id) : [];
        chests.forEach(ch => {
          const key = `chest:${ch.id}`;
          const isDisc = Boolean(
            isTargetRecognized(key)
            || isKindRecognized('chest')
            || (AE.state && AE.state.discoveredChests && AE.state.discoveredChests[ch.id])
          );
          chestStat.total++;
          if (isDisc) chestStat.discovered++;
        });
        chestStat.undiscovered = chestStat.total - chestStat.discovered;
      }
    }

    const total = natureStat.total + buildingStat.total + balloonStat.total + chestStat.total;
    const discovered = natureStat.discovered + buildingStat.discovered + balloonStat.discovered + chestStat.discovered;
    return {
      legacyEnabled,
      total,
      discovered,
      undiscovered: total - discovered,
      byCategory: {
        nature: natureStat,
        building: buildingStat,
        balloon: balloonStat,
        chest: chestStat
      }
    };
  }

  // ==========================================================================
  // 【気球内の最適降車側面＆安全着陸方向ヘルパー ＋ 3Dターゲット矢印データ】
  // ==========================================================================
  function getGoalBodyCoord(goalObj) {
    if (!goalObj) return null;
    if (goalObj.kind === 'building' && goalObj.building) {
      return {
        x: goalObj.building.x,
        y: Number.isFinite(goalObj.building.y) ? goalObj.building.y : (goalObj.building.baseY || 0),
        z: goalObj.building.z
      };
    }
    if (goalObj.kind === 'chest' && goalObj.chest) {
      return { x: goalObj.chest.x, y: goalObj.chest.y, z: goalObj.chest.z };
    }
    if (goalObj.kind === 'nature' && goalObj.nature) {
      return { x: goalObj.nature.x, y: goalObj.nature.y, z: goalObj.nature.z };
    }
    if (Number.isFinite(goalObj.memX) && Number.isFinite(goalObj.memY) && Number.isFinite(goalObj.memZ)) {
      return { x: goalObj.memX, y: goalObj.memY, z: goalObj.memZ };
    }
    if (Number.isFinite(goalObj.anchorX) && Number.isFinite(goalObj.anchorY) && Number.isFinite(goalObj.anchorZ)) {
      return { x: goalObj.anchorX, y: goalObj.anchorY, z: goalObj.anchorZ };
    }
    return null;
  }

  function findBestBalloonExitRel(pos, rotY, targetX = null, targetZ = null) {
    const exits = getAvailableBuildingExitRels(pos, rotY).allExits;
    if (!exits.length) return '';
    if (!Number.isFinite(targetX) || !Number.isFinite(targetZ)) return exits[0];
    let bestRel = exits[0];
    let bestD = Infinity;
    exits.forEach(rel => {
      const wd = relativeDirToWorldDir(rel, rotY);
      const d = Math.hypot((pos.x + wd.dx) - targetX, (pos.z + wd.dz) - targetZ);
      if (d < bestD) { bestD = d; bestRel = rel; }
    });
    return bestRel;
  }

  function findBestBalloonLandAction(pos, rotY, targetX = null, targetZ = null) {
    const bMax = getMoveLimits().balloonMaxStep;
    const maxCheck = Math.min(25, Math.max(8, bMax));
    let cx = pos.x, cy = pos.y, cz = pos.z, steps = 0;
    for (let s = 1; s <= maxCheck; s++) {
      const chk = canBalloonMoveStep(cx, cy, cz, 0, -1, 0);
      if (!chk.ok) break;
      cx = chk.nx; cy = chk.ny; cz = chk.nz; steps = s;
      if (chk.willLand) {
        return {
          rel: '下', n: Math.min(bMax, steps),
          willLand: true, needSlide: false,
          landX: cx, landY: cy, landZ: cz
        };
      }
    }

    let bestDiagLand = null;
    let bestDiagDist = Infinity;
    HORIZ_REL_DIRS_8.forEach(rel => {
      const wd = relativeDirToWorldDir(rel, rotY);
      let dxC = pos.x, dyC = pos.y, dzC = pos.z, st = 0;
      for (let s = 1; s <= maxCheck; s++) {
        const chk = canBalloonMoveStep(dxC, dyC, dzC, wd.dx, -1, wd.dz);
        if (!chk.ok) break;
        dxC = chk.nx; dyC = chk.ny; dzC = chk.nz; st = s;
        if (chk.willLand) {
          const dist = (Number.isFinite(targetX) && Number.isFinite(targetZ))
            ? Math.hypot(dxC - targetX, dzC - targetZ) : st;
          if (dist < bestDiagDist) {
            bestDiagDist = dist;
            bestDiagLand = {
              rel: `${rel}下`, n: Math.min(bMax, st),
              willLand: true, needSlide: false,
              landX: dxC, landY: dyC, landZ: dzC
            };
          }
          break;
        }
      }
    });
    if (bestDiagLand) return bestDiagLand;

    if (steps >= 1) {
      return {
        rel: '下', n: Math.min(bMax, steps),
        willLand: false, needSlide: false,
        landX: cx, landY: cy, landZ: cz
      };
    }

    let bestSlide = null;
    let bestSlideScore = Infinity;
    HORIZ_REL_DIRS_8.forEach(rel => {
      const wd = relativeDirToWorldDir(rel, rotY);
      const step1 = canBalloonMoveStep(pos.x, pos.y, pos.z, wd.dx, 0, wd.dz);
      if (!step1.ok) return;
      const canLandAfter = canBalloonMoveStep(step1.nx, step1.ny, step1.nz, 0, -1, 0).ok;
      const dist = (Number.isFinite(targetX) && Number.isFinite(targetZ))
        ? Math.hypot(step1.nx - targetX, step1.nz - targetZ) : 2;
      const score = (canLandAfter ? 0 : 10) + dist;
      if (score < bestSlideScore) {
        bestSlideScore = score;
        bestSlide = {
          rel, n: 1,
          willLand: false, needSlide: true,
          landX: step1.nx, landY: step1.ny, landZ: step1.nz
        };
      }
    });
    return bestSlide;
  }

  function findFarFlyableBalloonCandidate(pos, stats, bMax) {
    const VW = window.VoxelWorld;
    if (!VW || !pos) return null;
    const eyeY = pos.y + Math.max(0.9, stats.bodyHeight * 0.78);
    const spatialPlaces = (AE.state && AE.state.spatialPlaces) ? AE.state.spatialPlaces : {};
    const cands = [];
    const seenKeys = new Set();

    const tryPush = (key, code, label, x, y, z, goalObj) => {
      if (!code || seenKeys.has(key)) return;
      const distXZ = Math.max(Math.abs(x - pos.x), Math.abs(z - pos.z));
      if (distXZ < 4) return;
      const inSight = VW.hasLineOfSight(pos.x, eyeY, pos.z, x, y + 0.6, z, stats.wRank, 1);
      const inMem = Boolean(spatialPlaces[key]);
      if (!inSight && !inMem) return;
      seenKeys.add(key);
      cands.push({ key, code, label, distXZ, goalObj });
    };

    getActiveBuildingsList().forEach(b => {
      if (!b || b.fallenOut || b.id === 'balloon') return;
      const by = Number.isFinite(b.y) ? b.y : (b.baseY || 0);
      const code = getBuildingDisplayInfo(b).code || b.code || '';
      const label = formatBldLabel(b, true, false);
      tryPush(`bld:${b.id}`, code, label, b.x, by, b.z, {
        kind: 'building', building: b, label, anchorX: b.x, anchorY: by, anchorZ: b.z
      });
    });

    (VW.getChests ? VW.getChests() : []).forEach(ch => {
      if (!ch || !isChestVisibleExposed(ch) || isKnownEmptyChest(ch)) return;
      const code = ch.code || 'C1';
      const label = formatChestCodeTag(ch, true);
      tryPush(`chest:${ch.id}`, code, label, ch.x, ch.y, ch.z, {
        kind: 'chest', chest: ch, label, anchorX: ch.x, anchorY: ch.y, anchorZ: ch.z
      });
    });

    Object.keys(spatialPlaces).forEach(k => {
      const rec = spatialPlaces[k];
      if (!rec || (rec.kind === 'building' && rec.id === 'balloon')) return;
      if (!rec.code) return;
      tryPush(k, rec.code, rec.label || rec.name, rec.x, rec.y, rec.z, {
        kind: 'memory_coord', memKey: k, memKind: rec.kind, code: rec.code, label: rec.label,
        anchorX: rec.anchorX, anchorY: rec.anchorY, anchorZ: rec.anchorZ,
        memX: rec.x, memY: rec.y, memZ: rec.z
      });
    });

    cands.sort((a, b) => a.distXZ - b.distXZ);
    for (let i = 0; i < cands.length; i++) {
      const c = cands[i];
      const path = findBalloonTargetMovePath(pos, c.goalObj, bMax);
      if (path && Array.isArray(path.steps) && path.steps.length > 0) {
        return { code: c.code, label: c.label, distXZ: c.distXZ };
      }
    }
    return null;
  }

  // 3Dターゲット矢印用データ取得（目標＝青矢印 / 気球の着陸予定地＝緑矢印＋リング）
  function getTargetIndicatorData() {
    const VW = window.VoxelWorld;
    if (!VW || !AE.state) return { goal: null, landing: null };

    const pos = getRobotPos();
    const stats = getBodyStats();
    const rotY = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const insideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    const isInsideBalloon = Boolean(insideBld && insideBld.id === 'balloon');

    let goalInfo = null;
    const rawGoal = String(AE.state.currentGoalTarget || '').trim();
    if (rawGoal && rawGoal !== 'なし' && rawGoal.toLowerCase() !== 'none') {
      const resolved = resolveMoveTargetGoal(rawGoal, pos, stats);
      let coord = getGoalBodyCoord(resolved);
      let isTall = Boolean(resolved && resolved.building && resolved.building.id === 'balloon');
      let label = resolved ? (resolved.label || resolved.name || rawGoal) : rawGoal;
      let kind = resolved ? resolved.kind : '';

      if (!coord) {
        const bFallback = (typeof VW.findBuildingByTarget === 'function') ? VW.findBuildingByTarget(rawGoal) : null;
        if (bFallback && !bFallback.fallenOut && (!insideBld || insideBld.id !== bFallback.id)) {
          coord = { x: bFallback.x, y: Number.isFinite(bFallback.y) ? bFallback.y : (bFallback.baseY || 0), z: bFallback.z };
          isTall = (bFallback.id === 'balloon');
          label = formatBldLabel(bFallback, true, false);
          kind = 'building';
        }
      }
      if (!coord && isChestTargetText(rawGoal)) {
        const cFallback = (typeof VW.getChestByCode === 'function') ? VW.getChestByCode(rawGoal) : null;
        if (cFallback && isChestVisibleExposed(cFallback)) {
          coord = { x: cFallback.x, y: cFallback.y, z: cFallback.z };
          label = formatChestCodeTag(cFallback, true);
          kind = 'chest';
        }
      }

      if (coord && !(insideBld && kind === 'building' && resolved && resolved.building && resolved.building.id === insideBld.id)) {
        goalInfo = {
          x: Math.round(coord.x),
          y: Math.round(coord.y),
          z: Math.round(coord.z),
          label,
          kind,
          isTall
        };
      }
    }

    let landingInfo = null;
    const plan = AE.state.lastAiMovePlan;
    if (plan && plan.isAirRoute && plan.landingSpot) {
      landingInfo = {
        x: Math.round(plan.landingSpot.x),
        y: Math.round(plan.landingSpot.y),
        z: Math.round(plan.landingSpot.z),
        canLand: true
      };
    } else if (isInsideBalloon) {
      const isGrounded = !VW.inBounds(pos.x, pos.y - 1, pos.z) || VW.isSolid(pos.x, pos.y - 1, pos.z);
      if (!isGrounded) {
        const landAct = findBestBalloonLandAction(pos, rotY, goalInfo ? goalInfo.x : null, goalInfo ? goalInfo.z : null);
        if (landAct && landAct.willLand && Number.isFinite(landAct.landX) && Number.isFinite(landAct.landY) && Number.isFinite(landAct.landZ)) {
          landingInfo = {
            x: Math.round(landAct.landX),
            y: Math.round(landAct.landY),
            z: Math.round(landAct.landZ),
            canLand: true
          };
        }
      }
    }

    return { goal: goalInfo, landing: landingInfo };
  }

  // ==========================================================================
  // 【対象ごとの5パターン選択肢生成（#1満タン非表示・#5施設制限・#6睡眠2段階）】
  // ==========================================================================
  function findPickableNearbyDrop(pos, stats) {
    const VW = window.VoxelWorld;
    if (!VW || !pos || !stats || AE.state.inWater || AE.state.carriedChest) return null;
    if (VW.getBuildingAt && VW.getBuildingAt(pos.x, pos.y, pos.z)) return null;
    const items = Array.isArray(VW.items) ? VW.items : [];
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (!it || it.count <= 0 || !hasTag(it.id, '持てる')) continue;
      if (getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1
          && Math.abs(it.y - pos.y) <= stats.hRank + 1
          && canAddBagItem(it.id, 1)) {
        return it;
      }
    }
    return null;
  }

  function findFirstDiggableAnyRelDir(pos, rotY) {
    const VW = window.VoxelWorld;
    if (!VW || !pos) return '';
    const baseRel = findFirstDiggableSoilRelDir(pos, rotY, pos.y < 0);
    if (baseRel) return baseRel;
    for (let i = 0; i < HORIZ_REL_DIRS_8.length; i++) {
      const rel = HORIZ_REL_DIRS_8[i];
      const wd = relativeDirToWorldDir(rel, rotY);
      if (canDigSoilInDirection(pos, wd.dx, wd.dz, 0)) return rel;
      if (canDigSoilInDirection(pos, wd.dx, wd.dz, 1)) return `${rel}上`;
      if (canDigSoilInDirection(pos, wd.dx, wd.dz, -1)) return `${rel}下`;
    }
    if (!AE.state.inWater && canDigSoilInDirection(pos, 0, 0, 1)) return '上';
    return '';
  }

  function getContextualOptionSets() {
    const VW = window.VoxelWorld;
    const stats = getBodyStats();
    const lims = getMoveLimits();
    const bMax = lims.balloonMaxStep;
    const pos = getRobotPos();
    const rotY = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const curPostureNow = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
    const selfRect = VW ? VW.getFootprintRect(pos.x, pos.z, stats.wRank) : { centerWX: 0, centerWZ: 0 };
    const knowExchange = isFacilityRuleLearned('exchange');
    const knowStorage  = isFacilityRuleLearned('storage');
    const knowHome     = isFacilityRuleLearned('home');
    const diggableRel = findFirstDiggableSoilRelDir(pos, rotY, pos.y < 0);
    const diggableAnyRel = findFirstDiggableAnyRelDir(pos, rotY);
    const lowerStepRel = findFirstLowerStepRelDir(pos, rotY);
    const emptyGroundRel = findFirstEmptyGroundRelDir(pos, rotY, stats);
    const flatMoveRel = findFirstFlatMoveRelDir(pos, rotY, stats);
    const nearSpring = findReachablePlacedSpring(pos, stats);
    const nearbyThreats = getNearbyThreats(pos, rotY);
    const hasThreats = nearbyThreats.length > 0;
    const hasWaterBottle = countBagItem('water_bottle') > 0;
    const hasEmptyBottle = countBagItem('empty_water_bottle') > 0;
    const firstEdibleId = findFirstBagItemByTag('食べられる');
    const hasEdible = Boolean(firstEdibleId);
    const hasDrinkable = hasWaterBottle || Boolean(nearSpring);
    const curGoalTargetRaw = (AE.state && AE.state.currentGoalTarget) ? String(AE.state.currentGoalTarget).trim() : '';
    const hasActiveGoal = Boolean(normalizeGoalKey(curGoalTargetRaw));
    const insideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    const isInsideBalloon = Boolean(insideBld && insideBld.id === 'balloon');
    const isUtilityIndoor = Boolean(insideBld && isUtilityFacilityId(insideBld));
    const isInsideBalloonGrounded = Boolean(
      isInsideBalloon && (!VW.inBounds(pos.x, pos.y - 1, pos.z) || VW.isSolid(pos.x, pos.y - 1, pos.z))
    );
    const sets = [];

    if (!VW) return sets;

    const inWaterNow = Boolean(AE.state.inWater);
    const canWalkOrSwimAny = (() => {
      if (insideBld) return true;
      const canStep8 = HORIZ_WORLD_DIRS_8.some(d =>
        evaluateSingleMoveStep(pos.x, pos.y, pos.z, d.dx, d.dz, curPostureNow, inWaterNow, false, stats).ok
      );
      if (canStep8) return true;
      return inWaterNow && ((AE.state.diveDepth || 0) > 0 || (AE.state.diveTurns || 0) < CONST.MAX_DIVE_TURNS);
    })();
    const canThrowAny = !insideBld && !AE.state.carriedChest && HORIZ_WORLD_DIRS_8.some(d => {
      const tx = pos.x + d.dx, tz = pos.z + d.dz;
      return VW.isSeaXZ(tx, tz) || (VW.isLandXZ(tx, tz) && !VW.isSolid(tx, pos.y, tz));
    });

    const lifeNow = (typeof life !== 'undefined' && life) ? life : {};
    const curHealth = Number.isFinite(Number(lifeNow.health)) ? Math.round(Number(lifeNow.health)) : 100;
    const curThirst = Number.isFinite(Number(lifeNow.thirst)) ? Math.round(Number(lifeNow.thirst)) : 100;
    const curHunger = Number.isFinite(Number(lifeNow.hunger)) ? Math.round(Number(lifeNow.hunger)) : 100;
    const curEnergy = Number.isFinite(Number(lifeNow.energy)) ? Math.round(Number(lifeNow.energy)) : 100;
    const isThirstFull = curThirst >= 100;
    const isHungerFull = curHunger >= 100;
    const isRestGaugesHealthy = (curHealth >= 70 && curEnergy >= 70);
    const isDangerHealth = curHealth < 30;
    const isDangerThirst = curThirst < 30;
    const isDangerHunger = curHunger < 30;
    const isEmergency = isDangerHealth || isDangerThirst || isDangerHunger;
    const legacyOnNow = isLegacyFacilitiesEnabled();
    const hasRestInSets = () => sets.some(s => s && Array.isArray(s.options) && s.options.some(o => String(o).includes('(rest')));

    // #1 満タン時は飲食不可（果実は5ゲージいずれか100未満なら可） / #5 交換所・保管庫の室内は飲食・遊び・休憩不可
    const consumableEdibleId = findFirstConsumableEdibleInBag(lifeNow);
    const canEatNow = Boolean(consumableEdibleId && !isUtilityIndoor);
    const canDrinkNow = hasDrinkable && !isThirstFull && !isUtilityIndoor;

    const canRestGroundedNow = isGroundedForRest(pos, insideBld);
    const makeRestOrAlt = (avoidPlay = false, isInside = false, suppressRest = false) => {
      if (inWaterNow) return avoidPlay ? '別の方向へ泳いで移動する(move / dir:前 / n:2 / target:なし)' : '水辺で気ままに遊ぶ(play)';
      if (isUtilityIndoor) return '室内のようすを静かにみる(posture / target:観察)';
      if (!suppressRest && canRestGroundedNow) {
        if (nearSpring) {
          return legacyOnNow
            ? 'ひと休みする(rest / 湧き水そばのため水消費なし)'
            : 'ひと休みする(rest / 湧き水そば・各+1回復)';
        }
        if (hasWaterBottle) return isInside && !isInsideBalloon ? '室内でひと休みする(rest / 水ボトル1本消費)' : 'ひと休みする(rest / 水ボトル1本消費)';
      }
      if (!avoidPlay) return isInside && !isInsideBalloon ? '室内で気ままに遊ぶ(play)' : '気ままに遊ぶ(play)';
      if (isInsideBalloon) return '気球から島のまわりを見わたす(posture / target:観察)';
      if (isInside) return '室内のようすを静かにみる(posture / target:観察)';
      return canWalkOrSwimAny ? '別の場所へ移動する(move)' : 'その場に座ってくつろぐ(posture / target:座り)';
    };

    const makeDietOrAlt = (avoidPlay = false, fallbackWhenNone = '') => {
      if (isUtilityIndoor) {
        return fallbackWhenNone || 'その場に座って考える(posture / target:座り)';
      }
      if (canEatNow && canDrinkNow) return '持ち物を食べる・飲む(eat/drink)';
      if (canEatNow) {
        const eatTargetId = consumableEdibleId || firstEdibleId;
        return `${formatItemName(eatTargetId, false)}を食べる(eat / target:${formatItemName(eatTargetId, false)})`;
      }
      if (canDrinkNow) return '水を飲む(drink)';
      if (fallbackWhenNone) return fallbackWhenNone;
      if (inWaterNow) return '水辺で気ままに遊ぶ(play)';
      return avoidPlay ? 'その場に座ってくつろぐ(posture / target:座り)' : '気ままに遊ぶ(play)';
    };

    // 宝箱を抱えている時：保管庫内なら預け入れ、屋外なら平地具体dir・保管庫運搬・空き地下ろし
    if (AE.state.carriedChest) {
      if (insideBld && insideBld.id === 'storage') {
        const exitsSt = getAvailableBuildingExitRels(pos, rotY);
        const exitRelSt = exitsSt.allExits[0] || '前';
        if (!isFacilityRuleLearned(insideBld)) {
          sets.push({
            subject: `${formatBldLabel(insideBld, true, true)}の中（空の宝箱を抱えている・ルール未確認）`,
            options: [
              '①保管庫の使い方のルールを調べる(interact / 1ターン消費)',
              `②抱えたまま${exitRelSt}の出口から外へ出る(move / dir:${exitRelSt} / n:1)`,
              '③室内のようすをみる(posture / target:観察)',
              '④立ち姿勢のまま落ち着く(posture / target:立ち)',
              `⑤別の場所へ運ぶため${exitRelSt}へ出る(move / dir:${exitRelSt} / n:1)`
            ]
          });
        } else {
          sets.push({
            subject: `${formatBldLabel(insideBld, true, true)}の中（空の宝箱を抱えている）`,
            options: [
              '①抱えている空の宝箱を保管庫へ預ける(place / target:宝箱)',
              '②保管庫の中身を確認する(interact)',
              `③抱えたまま${exitRelSt}の出口から外へ出る(move / dir:${exitRelSt} / n:1)`,
              '④室内のようすをみる(posture / target:観察)',
              '⑤立ち姿勢のまま考える(posture / target:立ち)'
            ]
          });
        }
        return sets;
      }

      const dropHint = emptyGroundRel
        ? `${emptyGroundRel}の空き地へ宝箱を下ろす(place / dir:${emptyGroundRel} / target:宝箱)`
        : '宝箱を下ろせる空き地へ移動する(move)';
      const walkHint = flatMoveRel
        ? `${flatMoveRel}の平らな道を進んで別の場所へ運ぶ(move / dir:${flatMoveRel} / n:3 / target:なし)`
        : '別の平らな方向へ運ぶ(move)';
      const storageCarryOpt = knowStorage
        ? '[F2]保管庫へ運んで中に入り預ける(move / target:F2)'
        : (lowerStepRel
          ? `${lowerStepRel}の1段低い段差へ抱えたまま下りる(move / dir:${lowerStepRel} / n:1 / target:なし)`
          : 'まわりを見わたして運び先を探す(posture / target:観察)');
      const stepDownHint = (knowStorage && lowerStepRel)
        ? `${lowerStepRel}の1段低い段差へ抱えたまま下りる(move / dir:${lowerStepRel} / n:1 / target:なし)`
        : '別の平らな方向へ運んでみる(move)';

      sets.push({
        subject: '両手で抱えている空の宝箱（平地・下り・[F2]保管庫のみ移動可）',
        options: [
          `①${walkHint}`,
          `②${storageCarryOpt}`,
          `③${dropHint}`,
          `④${stepDownHint}`,
          '⑤その場でまわりを見わたす(posture / target:観察)'
        ]
      });
      return sets;
    }

    // 体力・水分・満腹度が30未満の危険時（#1 空き枠は90以上飲食除外 / #5 交換所・保管庫では外へ出る案内 / #6 睡眠2段階）
    if (isEmergency) {
      const emergOpts = [];
      const pushEmerg = (txt) => {
        if (txt && !emergOpts.includes(txt)) emergOpts.push(txt);
      };
      const stObjEm = AE.state.storage || {};
      const stHasWater = (stObjEm.water_bottle || 0) > 0;
      const stHasFood  = (stObjEm.onigiri || 0) > 0;
      const exitsEm = insideBld ? getAvailableBuildingExitRels(pos, rotY) : null;
      const exitRelEm = (exitsEm && exitsEm.allExits[0]) || '前';
      const hasExitEm = Boolean(exitsEm && exitsEm.allExits.length > 0);
      const heldSoilEm = countBagItem('soil');
      const depSoilEm = AE.state.exchangeSoilDeposited || 0;
      const canTradeFoodOrWater = knowExchange && (heldSoilEm + depSoilEm >= 5);

      const pushBalloonRecoveryMove = (purposeText) => {
        if (!isInsideBalloon) return;
        if (!isInsideBalloonGrounded) {
          const landEm = findBestBalloonLandAction(pos, rotY, null, null);
          if (landEm) {
            pushEmerg(`${purposeText}ため安全に着陸する(move / dir:${landEm.rel} / n:${landEm.n} / target:なし)`);
          } else {
            pushEmerg(`${purposeText}ため着陸できる空き地の上空へ動く(move / 水平の空きdir / n:1〜3 / target:なし)`);
          }
        } else if (hasExitEm) {
          pushEmerg(`${purposeText}ため${exitRelEm}の側面から気球を降りる(move / dir:${exitRelEm} / target:降りる)`);
        } else {
          pushEmerg('周囲が塞がっているため上へ浮上してから降りる(move / dir:上 / n:1 / target:なし)');
        }
      };

      if (isDangerThirst && canDrinkNow) {
        pushEmerg(hasWaterBottle ? '水ボトルを飲んで水分を回復する(drink / target:水ボトル ※0ターン)' : '湧き水を飲んで水分を回復する(drink)');
      } else if (isDangerThirst && isUtilityIndoor && hasWaterBottle) {
        pushEmerg(`水を飲むため${exitRelEm}の出口から外へ出る(move / dir:${exitRelEm} / n:1)`);
      }

      if ((isDangerHunger || (consumableEdibleId && isFullGaugeFoodItem(consumableEdibleId) && (isDangerHealth || isDangerThirst))) && canEatNow) {
        const eatTargetId = consumableEdibleId || firstEdibleId;
        const fName = formatItemName(eatTargetId, false);
        pushEmerg(isFullGaugeFoodItem(eatTargetId)
          ? `${fName}を食べて回復する(eat / target:${fName} ※0ターン)`
          : `${fName}を食べて満腹度を回復する(eat / target:${fName} ※0ターン)`);
      } else if (isDangerHunger && isUtilityIndoor && hasEdible) {
        pushEmerg(`食べるため${exitRelEm}の出口から外へ出る(move / dir:${exitRelEm} / n:1)`);
      }

      if (insideBld && insideBld.canSleep && isFacilityRuleLearned(insideBld) && isDangerHealth) {
        pushEmerg('自分の家の中で10ターン眠って体力・元気・充実を全回復する(sleep / n:10 で各+100)');
        pushEmerg('自分の家の中で5ターン眠って体力・元気・充実を回復する(sleep / n:5 で各+50)');
      }
      // 屋外・建築物そばの体力危険時は、眠る案を確実に提示（睡眠Tier1〜4・飲食の次に優先）
      if (isDangerHealth) {
        const slEmCtx = getSleepContext();
        const slEmTier = resolveSleepTier(slEmCtx);
        if (slEmTier && slEmTier.tier >= 1 && slEmTier.tier <= 4) {
          const stSleep = slEmCtx && slEmCtx.nearbySleepStructure;
          const sleepLabel = stSleep
            ? `${stSleep.name}のそばで眠り体力・元気・充実を回復する(sleep / ${slEmTier.turns}ターン)`
            : `その場で横になって眠り体力・元気・充実を回復する(sleep / ${slEmTier.turns}ターン)`;
          pushEmerg(sleepLabel);
        }
      }
      if (insideBld && insideBld.id === 'storage' && isFacilityRuleLearned(insideBld)) {
        if (isDangerThirst && stHasWater && isDangerHunger && stHasFood) {
          pushEmerg('保管庫から水ボトルとおにぎりを取り出す(interact / target:取り出す 水ボトル・おにぎり)');
        } else if (isDangerThirst && stHasWater) {
          pushEmerg('保管庫から水ボトルを取り出す(interact / target:取り出す 水ボトル)');
        } else if (isDangerHunger && stHasFood) {
          pushEmerg('保管庫からおにぎりを取り出す(interact / target:取り出す おにぎり)');
        }
      }
      if (isDangerHealth && knowHome && (!insideBld || !insideBld.canSleep)) {
        if (isInsideBalloon) {
          pushBalloonRecoveryMove('[H1]自分の家で眠る');
        } else if (insideBld) {
          pushEmerg(`[H1]自分の家で眠るため${exitRelEm}の出口から外へ出る(move / dir:${exitRelEm} / n:1)`);
        } else if (canWalkOrSwimAny) {
          pushEmerg('[H1]自分の家へ向かって眠り体力を回復する(move / target:H1)');
        }
      }
      if (((isDangerThirst && !hasDrinkable && stHasWater) || (isDangerHunger && !hasEdible && stHasFood)) && (!insideBld || insideBld.id !== 'storage')) {
        if (isInsideBalloon) {
          pushBalloonRecoveryMove('[F2]保管庫へ水や食料を取りに行く');
        } else if (insideBld) {
          pushEmerg(`[F2]保管庫へ水や食料を取りに行くため${exitRelEm}の出口から外へ出る(move / dir:${exitRelEm} / n:1)`);
        } else if (canWalkOrSwimAny) {
          pushEmerg('[F2]保管庫へ水や食料を取りに行く(move / target:F2)');
        }
      }
      if (((isDangerThirst && !hasDrinkable && !stHasWater) || (isDangerHunger && !hasEdible && !stHasFood)) && canTradeFoodOrWater) {
        if (insideBld && insideBld.id === 'exchange') {
          pushEmerg(`交換所で土を${isDangerThirst ? '水' : 'おにぎり'}と交換する(interact / target:${isDangerThirst ? '水' : 'おにぎり'})`);
        } else if (isInsideBalloon) {
          pushBalloonRecoveryMove('[F1]交換所で水や食料と交換する');
        } else if (insideBld) {
          pushEmerg(`[F1]交換所へ向かうため${exitRelEm}の出口から外へ出る(move / dir:${exitRelEm} / n:1)`);
        } else if (canWalkOrSwimAny) {
          pushEmerg('[F1]交換所へ向かって水やおにぎりと交換する(move / target:F1)');
        }
      }

      if (emergOpts.length > 0) {
        // #1 緊急回復の空き枠では、90以上ある水分・満腹度に対して飲食を勧めない
        if (emergOpts.length < 5 && canDrinkNow && !isDangerThirst && curThirst < 90) {
          pushEmerg('水を飲んで水分を補給する(drink)');
        }
        if (emergOpts.length < 5 && canEatNow && !isDangerHunger && curHunger < 90) {
          pushEmerg(`${formatItemName(firstEdibleId, false)}を食べて満腹度を補給する(eat)`);
        }
        if (emergOpts.length < 5 && !inWaterNow && !isUtilityIndoor && (nearSpring || hasWaterBottle)) {
          pushEmerg(makeRestOrAlt(true, Boolean(insideBld)));
        }
        if (emergOpts.length < 5 && insideBld && !isInsideBalloon) {
          pushEmerg(`${exitRelEm}の出口から外へ出る(move / dir:${exitRelEm} / n:1)`);
        }
        if (emergOpts.length < 5 && isInsideBalloon) {
          pushBalloonRecoveryMove('回復先へ向かう');
        }
        if (inWaterNow) {
          if (emergOpts.length < 5 && diggableAnyRel) pushEmerg(`${diggableAnyRel}の岸の土を削って上がりやすくする(dig / dir:${diggableAnyRel})`);
          if (emergOpts.length < 5 && canWalkOrSwimAny) pushEmerg('岸の方へ泳いで移動する(move / dir:前 / n:2 / target:なし)');
          if (emergOpts.length < 5 && (AE.state.diveDepth || 0) > 0) pushEmerg('水面へ浮上する(move / dir:上 / n:1 / target:なし)');
          if (emergOpts.length < 5) pushEmerg('水辺で少し気ままに遊ぶ(play)');
        } else {
          if (emergOpts.length < 5) pushEmerg('周囲の回復手段を探す(posture / target:観察)');
          if (emergOpts.length < 5 && !insideBld && canWalkOrSwimAny) pushEmerg('安全な場所へ移動する(move)');
          if (emergOpts.length < 5 && !insideBld && !canWalkOrSwimAny && diggableAnyRel) pushEmerg(`周囲の土を掘って道を作る(dig / dir:${diggableAnyRel})`);
          if (emergOpts.length < 5) pushEmerg('その場に座って落ち着く(posture / target:座り)');
          if (emergOpts.length < 5 && !isUtilityIndoor) pushEmerg('気ままに遊ぶ(play)');
        }
        const numbered = emergOpts.slice(0, 5).map((t, idx) => `${['①', '②', '③', '④', '⑤'][idx]}${t}`);
        sets.push({
          subject: '【緊急回復】体力・水分・満腹度の危険（回復最優先）',
          options: numbered
        });
      }
    }

    if (!hasActiveGoal && sets.length < 2) {
      const unrecTargets = findUnrecognizedVisibleTargets(pos, stats, rotY);
      if (unrecTargets.length > 0) {
        const ut = unrecTargets[0];
        const utDir = (ut.rel && ut.rel !== '足元') ? ut.rel : '前';
        const utTarget = ut.code ? `[${ut.code}]` : ut.name;
        const opt5 = `⑤${makeRestOrAlt(false, false, Boolean(!insideBld && !inWaterNow && nearSpring) || hasRestInSets())}`;
        let unrecOpts;
        if (ut.walkUnreachable) {
          const opt2 = canWalkOrSwimAny
            ? '②別の方向へ移動して探索する(move)'
            : (diggableAnyRel ? `②周囲の土を掘って道を作る(dig / dir:${diggableAnyRel})` : '②その場に座ってようすをみる(posture / target:座り)');
          const opt4 = (canWalkOrSwimAny || diggableAnyRel)
            ? '④その場に座って考える(posture / target:座り)'
            : '④その場でジャンプして周りを見る(posture / target:ジャンプ)';
          unrecOpts = [
            `①${utDir}の${ut.label}に狙いを定めて確認する(point / dir:${utDir} / target:${utTarget})`,
            opt2,
            '③まわりを見わたす(posture / target:観察)',
            opt4,
            opt5
          ];
        } else {
          const moveOpt2 = canWalkOrSwimAny
            ? `②そのまま${ut.label}へ近づく(move / target:${utTarget})`
            : (diggableAnyRel ? `②周囲の土を掘って道を作る(dig / dir:${diggableAnyRel})` : '②その場に座ってようすをみる(posture / target:座り)');
          const moveOpt3 = canWalkOrSwimAny
            ? '③別の方向へ移動して探索する(move)'
            : '③その場でジャンプして周りを見る(posture / target:ジャンプ)';
          unrecOpts = [
            `①${utDir}の${ut.label}に狙いを定めて確認する(point / dir:${utDir} / target:${utTarget})`,
            moveOpt2,
            moveOpt3,
            '④まわりを見わたす(posture / target:観察)',
            opt5
          ];
        }
        sets.push({
          subject: `初めて見る${utDir}の${ut.label}`,
          options: unrecOpts
        });
      }
    }

    const buildGroundSet = () => {
      const isUnder = pos.y < 0;
      const digRelUse = diggableRel || diggableAnyRel;
      if (!canWalkOrSwimAny) {
        const blockedOpts = [];
        const addBlocked = (txt) => { if (txt && !blockedOpts.includes(txt)) blockedOpts.push(txt); };
        if (digRelUse) {
          addBlocked(isUnder
            ? `周囲や斜め上の土を掘って足場・階段を作る(dig / 例:dir:${digRelUse})`
            : `周囲の壁の土を掘って道を作る(dig / 例:dir:${digRelUse})`);
        }
        addBlocked('まわりを見わたして出口を確かめる(posture / target:観察)');
        addBlocked('その場でジャンプして周囲を確かめる(posture / target:ジャンプ)');
        addBlocked('気ままに遊ぶ(play)');
        addBlocked(makeRestOrAlt(true, false, hasRestInSets()));
        addBlocked('その場に座って落ち着く(posture / target:座り)');
        return {
          subject: isUnder ? '穴の中の地面と壁（周囲が塞がっている）' : '周囲の地面と壁（周囲が塞がっている）',
          options: blockedOpts.slice(0, 5).map((t, idx) => `${['①', '②', '③', '④', '⑤'][idx]}${t}`)
        };
      }
      const digChoice = digRelUse
        ? (isUnder
          ? `①周囲8マス・斜め下の(土)を掘ってさらに深く・広くする(dig / 例:dir:${digRelUse})`
          : `①周囲8マス・斜め下の(土)から好きな方向を掘る(dig / 例:dir:${digRelUse})`)
        : '①掘れる土を探して別の場所へ移動する(move)';
      const secondOpt = lowerStepRel
        ? `②${lowerStepRel}の1段低い穴へ降りて下層を掘る(move / dir:${lowerStepRel} / n:1)`
        : '②まだ見ていない方向へ移動して探索する(move)';
      const thirdOpt = lowerStepRel
        ? '③別の方向へ移動して探索する(move)'
        : '③まわりを見わたす(posture / target:観察)';
      return {
        subject: isUnder ? '穴の中の地面と壁' : '周囲の地面と穴',
        options: [
          digChoice,
          secondOpt,
          thirdOpt,
          '④気ままに遊ぶ(play)',
          `⑤${makeRestOrAlt(true, false, hasRestInSets())}`
        ]
      };
    };

    const justBoarded = Boolean(AE.state && AE.state.justBoardedBalloon);

    if (insideBld && sets.length < 2) {
      const exits = getAvailableBuildingExitRels(pos, rotY);
      const exitRel = exits.allExits[0] || '前';
      const exitDirHint = `${exitRel}の出口から外へ出る(move / dir:${exitRel} / n:1)`;
      const bldLbl = formatBldLabel(insideBld, true, true);
      const ruleLearned = isFacilityRuleLearned(insideBld);

      if (!ruleLearned) {
        if (isInsideBalloon) {
          const exitListUn = exits.allExits;
          const exitDirUn = exitListUn[0] || '前';
          const exitOptUn = exitListUn.length > 0
            ? `②いったん${exitDirUn}の側面から気球を降りる(move / dir:${exitDirUn} / target:降りる)`
            : '②しばらく様子を見て落ち着く(posture / target:座り)';
          sets.push({
            subject: `${bldLbl}の中（初搭乗・操縦ルール未確認）`,
            options: [
              '①気球の操縦の仕組みを調べてルールを覚える(interact / 1ターン消費)',
              exitOptUn,
              `③${makeDietOrAlt(true, 'その場に座って考える(posture / target:座り)')}`,
              `④${makeRestOrAlt(true, true)}`,
              '⑤気球の中で気ままに遊ぶ(play)'
            ]
          });
        } else if (isUtilityIndoor) {
          // #5 交換所・保管庫の初訪問時も飲食・遊び・休憩を出さない
          sets.push({
            subject: `${bldLbl}の中（初訪問・ルール未確認）`,
            options: [
              `①${bldLbl}の中を調べて使い方のルールを覚える(interact / 1ターン消費)`,
              `②まだ調べず${exitDirHint}`,
              '③室内のようすを静かにみる(posture / target:観察)',
              '④その場に座って様子を見る(posture / target:座り)',
              '⑤立ち姿勢のまま考える(posture / target:立ち)'
            ]
          });
        } else {
          sets.push({
            subject: `${bldLbl}の中（初訪問・ルール未確認）`,
            options: [
              `①${bldLbl}の中を調べて使い方のルールを覚える(interact / 1ターン消費)`,
              `②まだ調べず${exitDirHint}`,
              `③${makeRestOrAlt(true, true)}`,
              `④${makeDietOrAlt(true, 'その場に座って様子を見る(posture / target:座り)')}`,
              '⑤室内のようすを静かにみる(posture / target:観察)'
            ]
          });
        }
      } else if (isInsideBalloon) {
        const grounded = isInsideBalloonGrounded;
        const validHorizRels = [];
        const validDiagUpRels = [];
        const validDiagDownRels = [];
        HORIZ_REL_DIRS_8.forEach(rel => {
          const wd = relativeDirToWorldDir(rel, rotY);
          if (canBalloonMoveStep(pos.x, pos.y, pos.z, wd.dx, 0, wd.dz).ok) validHorizRels.push(rel);
          if (canBalloonMoveStep(pos.x, pos.y, pos.z, wd.dx, 1, wd.dz).ok) validDiagUpRels.push(`${rel}上`);
          if (canBalloonMoveStep(pos.x, pos.y, pos.z, wd.dx, -1, wd.dz).ok) validDiagDownRels.push(`${rel}下`);
        });
        const canUp = canBalloonMoveStep(pos.x, pos.y, pos.z, 0, 1, 0).ok;
        const canDn = canBalloonMoveStep(pos.x, pos.y, pos.z, 0, -1, 0).ok;

        const activeGoalObj = hasActiveGoal ? resolveMoveTargetGoal(curGoalTargetRaw, pos, stats) : null;
        const goalCoord = getGoalBodyCoord(activeGoalObj);
        const goalDisp = activeGoalObj ? (activeGoalObj.label || activeGoalObj.name) : curGoalTargetRaw;
        const goalChebXZ = goalCoord ? Math.max(Math.abs(pos.x - goalCoord.x), Math.abs(pos.z - goalCoord.z)) : 999;
        const goalDy = goalCoord ? (pos.y - goalCoord.y) : 0;

        const exitList = exits.allExits;
        const bestExitRel = findBestBalloonExitRel(pos, rotY, goalCoord ? goalCoord.x : null, goalCoord ? goalCoord.z : null) || exitList[0] || '';
        const exitDesc = exitList.length === 8 ? '側面8方向すべて' : exitList.join('・');
        const keepGoalMemo = hasActiveGoal ? ` ※goalTargetは${curGoalTargetRaw}のまま維持` : '';
        const farFlyCand = findFarFlyableBalloonCandidate(pos, stats, bMax);

        if (grounded && activeGoalObj && goalCoord && goalChebXZ <= 3 && Math.abs(goalDy) <= 1 && exitList.length > 0) {
          sets.push({
            subject: `${bldLbl}の中(接地中・${goalDisp}は気球の限界位置／飛行不可・降りて歩く)`,
            options: [
              `①${goalDisp}へ歩いて向かうため、${bestExitRel}の側面から気球を降りる(move / dir:${bestExitRel} / target:降りる${keepGoalMemo})`,
              farFlyCand
                ? `②遠くの${farFlyCand.label}の上空へ離陸して飛ぶ(move / target:${farFlyCand.code})`
                : '②上へ浮上して空から島を見わたす(move / dir:上 / n:3 / target:なし)',
              '③上へ浮上して空から島を見わたす(move / dir:上 / n:3 / target:なし)',
              `④${makeDietOrAlt(true, '気球の中で気ままに遊ぶ(play)')}`,
              `⑤${makeRestOrAlt(true, true)}`
            ]
          });
        } else if (!grounded && activeGoalObj && goalCoord && goalChebXZ <= 3 && goalDy >= 1) {
          const landAct = findBestBalloonLandAction(pos, rotY, goalCoord.x, goalCoord.z);
          let landOpt1;
          if (landAct && landAct.needSlide) {
            landOpt1 = `①真下は着陸禁止のため${landAct.rel}へずれて着陸場所を確保する(move / dir:${landAct.rel} / n:${landAct.n} / target:なし${keepGoalMemo})`;
          } else if (landAct) {
            landOpt1 = `①${goalDisp}の近くへ安全に着陸するため${landAct.rel}へ降下する(move / dir:${landAct.rel} / n:${landAct.n} / target:なし${keepGoalMemo})`;
          } else {
            landOpt1 = '①着陸できる空き地の上空へ水平移動する(move / 水平の空きdir / n:1〜3 / target:なし)';
          }
          const opt3Air = exitList.length > 0
            ? `③同じ高さの足場がある側面(${exitDesc})へ気球から降りる(move / dir:${bestExitRel} / target:降りる${keepGoalMemo})`
            : (farFlyCand
              ? `③遠くの${farFlyCand.label}の上空へ飛ぶ(move / target:${farFlyCand.code})`
              : '③上へ浮上して空から島を見わたす(move / dir:上 / n:3 / target:なし)');
          sets.push({
            subject: `${bldLbl}の中(空中待機中・${goalDisp}の上空付近／着陸してから降りる)`,
            options: [
              landOpt1,
              `②このまま別の場所へ空を飛ぶ(move / 水平・上下・斜め上下のdirとn:1〜${bMax} / target:なし)`,
              opt3Air,
              '④空の上から島のまわりを見わたす(posture / target:観察)',
              `⑤${makeDietOrAlt(false)}`
            ]
          });
        } else {
          let opt3General;
          if (exitList.length > 0) {
            opt3General = `空いている側面(${exitDesc})へ気球から降りる(move / dir:${bestExitRel} / target:降りる${keepGoalMemo})`;
          } else if (grounded) {
            opt3General = '周囲が塞がっているため上へ浮上してから降りる(move / dir:上 / n:1 / target:なし)';
          } else {
            const safeLandGen = findBestBalloonLandAction(pos, rotY, null, null);
            opt3General = safeLandGen
              ? `安全に着陸するため${safeLandGen.rel}へ降下する(move / dir:${safeLandGen.rel} / n:${safeLandGen.n} / target:なし)`
              : '着陸できる空き地の上空へ水平移動する(move / 水平の空きdir / n:1〜3 / target:なし)';
          }

          let flyOpt1;
          if (grounded) {
            flyOpt1 = farFlyCand
              ? `遠くの${farFlyCand.label}の上空へ離陸して飛ぶ(move / target:${farFlyCand.code}) または 上へ浮上して空から見わたす(move / dir:上 / n:3 / target:なし)`
              : '上へ浮上して空から島を見わたす(move / dir:上 / n:3 / target:なし)';
          } else if (validHorizRels.length > 0) {
            const horizDesc = validHorizRels.length === 8 ? '水平8方向すべて' : validHorizRels.join('・');
            flyOpt1 = farFlyCand
              ? `気球で遠くの${farFlyCand.label}の上空へ飛ぶ(move / target:${farFlyCand.code}) または 水平の空き方向(${horizDesc})へ飛ぶ(move / dirとn:1〜${bMax} / target:なし)`
              : `水平の空き方向(${horizDesc})へ空を飛ぶ(move / dirとn:1〜${bMax} / target:なし)`;
          } else {
            flyOpt1 = `上・斜め上へ浮上する(move / dir:上 等 / n:1〜${bMax} / target:なし)`;
          }

          const flyOpt2 = (validDiagUpRels.length > 0 || validDiagDownRels.length > 0 || canUp || canDn)
            ? (grounded
              ? `気球で上・斜め上へ浮上して空へ上がる(move / 上・斜め上のdirとn:1〜${bMax} / target:なし)`
              : `気球で下・斜め下へ降下して着陸する、または上下へ飛ぶ(move / 下・斜め下・上等のdirとn:1〜${bMax} / target:なし)`)
            : '気ままに遊ぶ(play)';

          const opt4 = grounded
            ? makeDietOrAlt(true, '気球の中で気ままに遊ぶ(play)')
            : '空の上から島のまわりを見わたす(posture / target:観察)';
          const opt5 = grounded
            ? makeRestOrAlt(true, true)
            : makeDietOrAlt(false);

          if (grounded && justBoarded) {
            sets.push({
              subject: `${bldLbl}の中(いま搭乗したばかり・まず浮上か遠方へ離陸)`,
              options: [
                `①${flyOpt1}`,
                `②${flyOpt2}`,
                `③${opt4}`,
                `④${opt5}`,
                `⑤すぐ近くの場所へ歩く場合のみ${opt3General}`
              ]
            });
          } else {
            sets.push({
              subject: `${bldLbl}の中(${grounded ? '接地中・水平移動不可／まず浮上か降車' : '空中浮遊中・着陸してから降りる'})`,
              options: [
                `①${flyOpt1}`,
                `②${flyOpt2}`,
                `③${opt3General}`,
                `④${opt4}`,
                `⑤${opt5}`
              ]
            });
          }
        }
      } else if (insideBld.canSleep) {
        // #6 自分の家の中：5ターン(+50)と10ターン(+100)の2段階睡眠を提示
        sets.push({
          subject: `${bldLbl}の中`,
          options: [
            '①自分の家の中で5ターン眠る(sleep / n:5 で体力・元気・充実を各+50回復)',
            '②自分の家の中で10ターンぐっすり眠る(sleep / n:10 で体力・元気・充実を各+100回復)',
            `③${exitDirHint}`,
            `④${makeRestOrAlt(false, true)}`,
            `⑤${makeDietOrAlt(true, '室内のようすをみる(posture / target:観察)')}`
          ]
        });
      } else if (insideBld.id === 'exchange') {
        // #5 交換所の中は飲食・遊び・休憩を出さない
        const depSoil = AE.state.exchangeSoilDeposited || 0;
        const heldSoil = countBagItem('soil');
        const heldGem = countBagItem('gem');
        const needSoil = insideBld.needSoil || 5;
        const canExchangeNow = (heldSoil + depSoil >= needSoil) || (heldGem >= 1);
        const canDepositSoil = !canExchangeNow && heldSoil > 0;

        let exchangeOpts;
        if (canExchangeNow) {
          exchangeOpts = [
            '①持ち込んだ土や宝石を水・おにぎり・湧き水と交換する(interact)',
            `②${exitDirHint}`,
            '③室内のようすをみる(posture / target:観察)',
            '④その場に座って考える(posture / target:座り)',
            '⑤立ち姿勢で待つ(posture / target:立ち)'
          ];
        } else if (canDepositSoil) {
          exchangeOpts = [
            '①持っている土を交換所へ預ける(interact)',
            `②${exitDirHint}`,
            '③室内のようすをみる(posture / target:観察)',
            '④その場に座って考える(posture / target:座り)',
            '⑤立ち姿勢で待つ(posture / target:立ち)'
          ];
        } else {
          exchangeOpts = [
            `①${exitDirHint}`,
            '②交換所の張り紙を確かめる(interact)',
            '③室内のようすをみる(posture / target:観察)',
            '④その場に座って考える(posture / target:座り)',
            '⑤立ち姿勢で待つ(posture / target:立ち)'
          ];
        }
        sets.push({ subject: `${bldLbl}の中（飲食・遊び・休憩不可）`, options: exchangeOpts });
      } else if (insideBld.id === 'storage') {
        // #5 保管庫の中も飲食・遊び・休憩を出さない
        const bagMapInSt = getBagCountsMap();
        const storableOrder = ['soil', 'seed', 'gem', 'empty_water_bottle', 'flower', 'stone', 'wood', 'oil', 'grass', 'onigiri', 'water_bottle'];
        const heldStorable = storableOrder.filter(id => (bagMapInSt[id] || 0) > 0 && hasTag(id, '保管できる'));
        const heldMaterials = heldStorable.filter(id => id !== 'onigiri' && id !== 'water_bottle');
        const surplusConsumables = ['onigiri', 'water_bottle'].filter(id => (bagMapInSt[id] || 0) >= 3);
        const stObj = AE.state.storage || {};
        const stKeys = Object.keys(stObj).filter(k => (stObj[k] || 0) > 0);
        const storedChests = getStoredChestsList();

        let takeOpt = '';
        if (storedChests.length > 0 && stKeys.length === 0) {
          takeOpt = '預けた空の宝箱を両手で抱えて取り出す(interact / target:取り出す 宝箱)';
        } else if (stKeys.length >= 2) {
          const sampleTake = stKeys.slice(0, 3).map(k => formatItemName(k, false)).join('・');
          const chSuffix = storedChests.length > 0 ? '・宝箱' : '';
          takeOpt = `預けた物を複数まとめて取り出す(interact / target:取り出す ${sampleTake}${chSuffix} または すべて)`;
        } else if (stKeys.length === 1) {
          const k = stKeys[0];
          const chSuffix = storedChests.length > 0 ? ' または 宝箱' : '';
          takeOpt = `預けた${formatItemName(k, true)}を取り出す(interact / target:取り出す ${formatItemName(k, false)}${chSuffix})`;
        }

        const storageOpts = [];
        if (heldMaterials.length >= 2) {
          const sampleNames = heldMaterials.slice(0, 3).map(id => formatItemName(id, false)).join('・');
          storageOpts.push(`資材をまとめて預ける(place / target:${sampleNames} ※水・おにぎりは手元へ残す)`);
        } else if (heldMaterials.length === 1) {
          const id = heldMaterials[0];
          storageOpts.push(`持ち物の${formatItemName(id, true)}を預ける(place / target:${formatItemName(id, false)} / n:${Math.min(99, bagMapInSt[id])})`);
        } else if (surplusConsumables.length > 0) {
          const id = surplusConsumables[0];
          const putN = Math.max(1, (bagMapInSt[id] || 3) - 2);
          storageOpts.push(`余分な${formatItemName(id, true)}を預ける(place / target:${formatItemName(id, false)} / n:${putN} ※非常用2個は残す)`);
        }

        if (takeOpt) storageOpts.push(takeOpt);
        storageOpts.push(exitDirHint);
        storageOpts.push('保管庫の中身を確認する(interact)');
        storageOpts.push('室内のようすをみる(posture / target:観察)');
        if (storageOpts.length < 5) storageOpts.push('その場に座って考える(posture / target:座り)');
        if (storageOpts.length < 5) storageOpts.push('立ち姿勢で待つ(posture / target:立ち)');

        sets.push({
          subject: `${bldLbl}の中（飲食・遊び・休憩不可）`,
          options: storageOpts.slice(0, 5).map((t, idx) => `${['①', '②', '③', '④', '⑤'][idx]}${t}`)
        });
      }
    } else if (!insideBld && !AE.state.inWater) {
      if (nearSpring && sets.length < 2) {
        const spRect = VW.getFootprintRect(nearSpring.x, nearSpring.z, 1);
        const spRel = worldVecToRelativeDir(spRect.centerWX - selfRect.centerWX, spRect.centerWZ - selfRect.centerWZ, rotY);
        const springOpts = [];
        const springRestOpt = legacyOnNow
          ? '湧き水のそばでひと休みする(rest / 水消費なし・各+1回復)'
          : '湧き水のそばでひと休みする(rest / 各+1回復)';
        if (!isThirstFull) {
          springOpts.push('湧き水を飲む(drink / 水分+50)');
        }
        if (hasEmptyBottle) {
          springOpts.push(`空の水ボトルに水を入れる(interact / dir:${spRel} / target:空の水ボトル)`);
        }
        if (isRestGaugesHealthy) {
          springOpts.push('別の場所へ移動する(move)');
          springOpts.push('まわりを見わたす(posture / target:観察)');
          if (canRestGroundedNow) springOpts.push(springRestOpt);
        } else {
          if (canRestGroundedNow) springOpts.push(springRestOpt);
          springOpts.push('別の場所へ移動する(move)');
          springOpts.push('まわりを見わたす(posture / target:観察)');
        }
        if (springOpts.length < 5) springOpts.push('気ままに遊ぶ(play)');
        sets.push({
          subject: `${spRel}の湧き水`,
          options: springOpts.slice(0, 5).map((t, idx) => `${['①', '②', '③', '④', '⑤'][idx]}${t}`)
        });
      }

      const standingChest = getStandingOnChest(pos);
      if (standingChest && sets.length < 2) {
        if (!canWalkOrSwimAny) {
          const chestDigRel = diggableRel || diggableAnyRel;
          const scOpts = [];
          const pushSc = (t) => { if (t && !scOpts.includes(t)) scOpts.push(t); };
          if (chestDigRel) pushSc(`周囲の土を掘って宝箱の横へ降りる道を作る(dig / 例:dir:${chestDigRel})`);
          pushSc('高い位置からまわりを見わたす(posture / target:観察)');
          pushSc('その場でジャンプして周囲を確かめる(posture / target:ジャンプ)');
          pushSc('気ままに遊ぶ(play)');
          pushSc(makeRestOrAlt(true, false, hasRestInSets()));
          pushSc('その場に座って落ち着く(posture / target:座り)');
          sets.push({
            subject: `足元の${formatChestCodeTag(standingChest, true)}の上（周囲が塞がり降りられない）`,
            options: scOpts.slice(0, 5).map((t, idx) => `${['①', '②', '③', '④', '⑤'][idx]}${t}`)
          });
        } else {
          const dropDir = lowerStepRel || '前';
          sets.push({
            subject: `足元の${formatChestCodeTag(standingChest, true)}の上（上からは開閉・出し入れ不可）`,
            options: [
              `①${dropDir}へ降りて宝箱の周囲8方向へ回る(move / dir:${dropDir} / n:1)`,
              '②別の方向へ降りて周囲を探索する(move)',
              '③高い位置からまわりを見わたす(posture / target:観察)',
              '④気ままに遊ぶ(play)',
              `⑤${makeRestOrAlt(true, false, hasRestInSets())}`
            ]
          });
        }
      }

      const adjChests = findOperableChests8(pos.x, pos.y, pos.z);
      if (adjChests.length > 0 && sets.length < 2) {
        const ch = adjChests[0];
        const tRect = VW.getFootprintRect(ch.x, ch.z, 1);
        const chDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
        const loot = getChestLootList(ch);
        const bagMapChest = getBagCountsMap();
        const samplePutId = ['seed', 'soil', 'gem', 'empty_water_bottle', 'onigiri', 'water_bottle'].find(id => (bagMapChest[id] || 0) > 0);
        const samplePutName = samplePutId ? formatItemName(samplePutId, false) : '';
        const wasJustPlaced = Boolean(AE.state.justPlacedChestId && AE.state.justPlacedChestId === ch.id);

        if (!ch.opened && !ch.inspected) {
          sets.push({
            subject: `${chDir}の${formatChestCodeTag(ch, true)}(閉)`,
            options: [
              `①開けて中身を見る(interact / dir:${chDir})`,
              `②宝箱の上へよじ登る(move / dir:${chDir} / n:1)`,
              `③ようすをみる(posture / dir:${chDir} / target:観察)`,
              '④今は開けず別の場所へ移動する(move)',
              '⑤近くで気ままに遊ぶ(play)'
            ]
          });
        } else if (ch.opened && loot.length > 0) {
          const takeTarget = loot.length >= 2 ? 'すべて' : formatItemName(loot[0].id, false);
          const putInOpt = samplePutName
            ? `②宝箱の中に${samplePutName}を入れる(place / dir:${chDir} / target:宝箱へ${samplePutName})`
            : '②そのままにして別の場所へ移動する(move)';
          sets.push({
            subject: `${chDir}の${formatChestCodeTag(ch, true)}(開・中に${getChestLootSummaryJa(ch, true)})`,
            options: [
              `①中の${loot.length >= 2 ? '持ち物を一気に' : takeTarget + 'を'}取り出す(pickup / dir:${chDir} / target:${takeTarget})`,
              putInOpt,
              `③もう一度中身を見る(interact / dir:${chDir})`,
              '④別の場所へ移動する(move)',
              `⑤${makeRestOrAlt(false, false)}`
            ]
          });
        } else if (ch.opened && loot.length === 0) {
          const putInOpt = samplePutName
            ? `宝箱の中に${samplePutName}を入れる(place / dir:${chDir} / target:宝箱へ${samplePutName})`
            : '別の場所へ移動して探索する(move)';
          const digOpt = diggableRel
            ? `周囲8マス・斜め下の(土)を掘る(dig / 例:dir:${diggableRel})`
            : 'まわりを見わたす(posture / target:観察)';
          sets.push({
            subject: `${chDir}の空の${formatChestCodeTag(ch, true)}(開)`,
            options: [
              `①${putInOpt}`,
              `②空の宝箱を両手で抱えて持ち上げる(pickup / dir:${chDir} / target:宝箱)`,
              '③別の場所へ移動して探索する(move)',
              `④${digOpt}`,
              `⑤${makeRestOrAlt(false, false)}`
            ]
          });
        } else if (!ch.opened && ch.inspected && loot.length === 0) {
          const digOpt = diggableRel
            ? `周囲8マス・斜め下の(土)を掘る(dig / 例:dir:${diggableRel})`
            : 'まわりを見わたす(posture / target:観察)';
          if (wasJustPlaced) {
            sets.push({
              subject: `${chDir}の空の${formatChestCodeTag(ch, true)}(閉・いま下ろしたばかり)`,
              options: [
                '①別の場所や建物へ移動して探索する(move)',
                `②蓋を開けて中に物をしまう準備をする(interact / dir:${chDir})`,
                `③${digOpt}`,
                '④まわりを見わたす(posture / target:観察)',
                `⑤移動させたい場合のみ再び抱え上げる(pickup / dir:${chDir} / target:宝箱)`
              ]
            });
          } else {
            sets.push({
              subject: `${chDir}の空の${formatChestCodeTag(ch, true)}(閉)`,
              options: [
                `①空の宝箱を両手で抱えて持ち上げる(pickup / dir:${chDir} / target:宝箱)`,
                `②蓋を開けて中に物をしまう準備をする(interact / dir:${chDir})`,
                '③別の場所へ移動して探索する(move)',
                `④${digOpt}`,
                `⑤宝箱の上へよじ登る(move / dir:${chDir} / n:1)`
              ]
            });
          }
        } else {
          sets.push({
            subject: `${chDir}の${formatChestLabel(ch, true)}`,
            options: [
              `①蓋を開けて中身を見る(interact / dir:${chDir})`,
              `②宝箱の上へよじ登る(move / dir:${chDir} / n:1)`,
              '③別の場所へ移動して探索する(move)',
              diggableRel ? `④周囲8マス・斜め下の(土)を掘る(dig / 例:dir:${diggableRel})` : '④まわりを見わたす(posture / target:観察)',
              `⑤${makeRestOrAlt(false, false)}`
            ]
          });
        }
      }

      if (isLegacyFacilitiesEnabled() && Array.isArray(VW.BUILDINGS) && sets.length < 2) {
        const doorBld = VW.BUILDINGS.find(b => b && !b.fallenOut && (
          VW.isAtBuildingEntrance(pos.x, pos.y, pos.z, b)
          || (typeof VW.isAtBuildingDiagonalEntrance === 'function' && VW.isAtBuildingDiagonalEntrance(pos.x, pos.y, pos.z, b))
        ));
        if (doorBld) {
          const tRect = VW.getFootprintRect(doorBld.x, doorBld.z, 1);
          const dRel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
          const isVehicle = Boolean(doorBld.isVehicle);
          const isLearned = isFacilityRuleLearned(doorBld);
          const isDiagEntry = !isVehicle && !VW.isAtBuildingEntrance(pos.x, pos.y, pos.z, doorBld);
          const climbTxt = (!isVehicle && doorBld.y > pos.y) ? '入口をよじ登って' : (isDiagEntry ? '斜めから' : '');
          const bldLbl = formatBldLabel(doorBld, true, true);
          const shortName = getBuildingDisplayInfo(doorBld).name;
          const digOrStepOpt = diggableRel
            ? `周囲8マス・斜め下の(土)を掘る(dig / 例:dir:${diggableRel})`
            : (lowerStepRel
              ? `${lowerStepRel}の1段低い穴へ降りて下層を掘る(move / dir:${lowerStepRel} / n:1)`
              : `外から${shortName}のようすをみる(posture / dir:${dRel} / target:観察)`);

          const exitedInfo = AE.state.justExitedBuilding;
          if (exitedInfo && exitedInfo.id === doorBld.id && !hasThreats) {
            const nextMoveOpt = exitedInfo.intendedTarget
              ? `①さきほど向かおうとしていた${exitedInfo.intendedTarget}へ移動する(move / target:${exitedInfo.intendedTarget})`
              : '①別の建物や外へ向かって移動する(move)';
            sets.push({
              subject: `${dRel}の${bldLbl}の外（いま出たばかり）`,
              options: [
                nextMoveOpt,
                `②${digOrStepOpt}`,
                '③別の方向へ進んで島を探索する(move)',
                `④近くで${makeRestOrAlt(false, false)}`,
                `⑤用事が残っている場合のみ${shortName}へ戻る(move / dir:${dRel} / n:1)`
              ]
            });
          } else {
            let enterOpt;
            if (hasThreats) {
              enterOpt = isVehicle
                ? `①危険から急いで${bldLbl}へ避難する(move / dir:${dRel} / n:1 ※thoughtへ避難する意図を書く)`
                : `①危険から急いで${climbTxt}${bldLbl}の中へ避難する(move / dir:${dRel} / n:1 ※thoughtへ避難する意図を書く)`;
            } else if (!isLearned) {
              enterOpt = isVehicle
                ? `①${bldLbl}に乗って中を調べてみる(move / dir:${dRel} / n:1 ※浮上せず搭乗・thoughtは「乗って調べてみよう」等)`
                : `①${climbTxt}${bldLbl}の中に入って調べてみる(move / dir:${dRel} / n:1 ※thoughtは「中に入って調べてみよう」等)`;
            } else {
              enterOpt = isVehicle
                ? `①${bldLbl}に乗って移動・飛行する(move / dir:${dRel} / n:1 ※thoughtは「乗ってみよう」等)`
                : `①${climbTxt}${bldLbl}の中に入って利用する(move / dir:${dRel} / n:1)`;
            }

            const cautiousOpt = isVehicle
              ? `②乗る前に外から慎重にようすを確かめる(posture / dir:${dRel} / target:観察)`
              : `②入る前に外から慎重にようすを確かめる(posture / dir:${dRel} / target:観察)`;

            sets.push({
              subject: isVehicle
                ? `${dRel}の${bldLbl}（同高度の側面・${isLearned ? 'ルール既知' : '初見・まだ乗っていない'}）`
                : `${dRel}の${bldLbl}の入口（${isLearned ? 'ルール既知' : '未調査'}）`,
              options: [
                enterOpt,
                cautiousOpt,
                `③${digOrStepOpt}`,
                '④今は入らず別の場所へ移動して探索する(move)',
                '⑤近くで遊ぶ(play)'
              ]
            });
          }
        }
      }

      const adjNatures = (!AE.state.inWater && typeof VW.findAdjacentNatureObjects8 === 'function')
        ? VW.findAdjacentNatureObjects8(pos.x, pos.y, pos.z)
        : [];
      if (adjNatures.length > 0 && sets.length < 2) {
        const nat = adjNatures[0];
        const nSpec = VW.getNatureSpec(nat) || {};
        const nRect = VW.getFootprintRect(nat.x, nat.z, 1);
        const nRel = worldVecToRelativeDir(nRect.centerWX - selfRect.centerWX, nRect.centerWZ - selfRect.centerWZ, rotY);
        const nLbl = VW.formatNatureLabel(nat, true);
        if (nat.typeId === 'sakura_tree') {
          const sakuraRecoveredToday = isSakuraBloomingNow(nat) && isSakuraBloomRecoveredToday(nat);
          if (sakuraRecoveredToday) {
            sets.push({
              subject: `${nRel}の${nLbl}（本日は眺め済）`,
              options: [
                '①別の場所へ移動する(move)',
                `②${nLbl}の周囲の地面を調べる(interact / dir:下 / target:周囲の地面)`,
                `③${nLbl}をもう一度静かに眺める(interact / dir:${nRel} / target:${nLbl})`,
                '④まわりを見わたす(posture / target:観察)',
                `⑤${makeRestOrAlt(false, false, hasRestInSets())}`
              ]
            });
          } else {
            sets.push({
              subject: `${nRel}の${nLbl}`,
              options: [
                `①${nLbl}そのものを近くで眺める(interact / dir:${nRel} / target:${nLbl})`,
                `②${nLbl}の周囲の地面を調べる(interact / dir:下 / target:周囲の地面)`,
                '③別の場所へ移動する(move)',
                '④まわりを見わたす(posture / target:観察)',
                `⑤${makeRestOrAlt(false, false, hasRestInSets())}`
              ]
            });
          }
        } else if (!nSpec.harvest && !nSpec.observe && !nSpec.hotSpring && nSpec.searchAround) {
          sets.push({
            subject: `${nRel}の${nLbl}`,
            options: [
              `①${nLbl}の周囲の地面を調べる(interact / dir:下 / target:周囲の地面)`,
              `②${nLbl}のようすをみる(posture / dir:${nRel} / target:観察)`,
              '③別の場所へ移動する(move)',
              diggableRel ? `④周囲の土を掘る(dig / 例:dir:${diggableRel})` : '④まわりを見わたす(posture / target:観察)',
              `⑤${makeRestOrAlt(false, false, hasRestInSets())}`
            ]
          });
        } else if (nat.typeId === 'hot_spring') {
          if (isHotSpringUsedToday(nat)) {
            sets.push({
              subject: `${nRel}の${nLbl}（本日は温まり済）`,
              options: [
                '①別の場所へ移動する(move)',
                '②まわりを見わたす(posture / target:観察)',
                diggableRel ? `③周囲の土を掘る(dig / 例:dir:${diggableRel})` : '③その場に座ってくつろぐ(posture / target:座り)',
                `④${nLbl}のようすをもう一度確かめる(interact / dir:${nRel} / target:${nLbl})`,
                `⑤${makeRestOrAlt(false, false, hasRestInSets())}`
              ]
            });
          } else {
            sets.push({
              subject: `${nRel}の${nLbl}`,
              options: [
                `①${nLbl}を調べる(interact / dir:${nRel} / target:${nLbl})`,
                `②${nLbl}のようすをみる(posture / dir:${nRel} / target:観察)`,
                '③別の場所へ移動する(move)',
                diggableRel ? `④周囲の土を掘る(dig / 例:dir:${diggableRel})` : '④その場に座ってくつろぐ(posture / target:座り)',
                `⑤${makeRestOrAlt(false, false, hasRestInSets())}`
              ]
            });
          }
        } else if (nSpec.harvest && Math.max(0, Math.floor(Number(nat.stockCount) || 0)) <= 0) {
          sets.push({
            subject: `${nRel}の${nLbl}（いまは実なし）`,
            options: [
              '①別の場所へ移動する(move)',
              nSpec.searchAround
                ? `②${nLbl}の周囲の地面を調べる(interact / dir:下 / target:周囲の地面)`
                : '②まわりを見わたす(posture / target:観察)',
              diggableRel ? `③周囲の土を掘る(dig / 例:dir:${diggableRel})` : '③気ままに遊ぶ(play)',
              `④${nLbl}をもう一度確かめる(interact / dir:${nRel} / target:${nLbl})`,
              `⑤${makeRestOrAlt(!diggableRel, false, hasRestInSets())}`
            ]
          });
        } else if (isNatureReachFailedKnownWithoutTool(nat, nSpec)) {
          sets.push({
            subject: `${nRel}の${nLbl}（そのままでは手が届かなかった）`,
            options: [
              '①別の場所へ移動する(move)',
              nSpec.searchAround
                ? `②${nLbl}の周囲の地面を調べる(interact / dir:下 / target:周囲の地面)`
                : '②まわりを見わたす(posture / target:観察)',
              diggableRel ? `③周囲の土を掘る(dig / 例:dir:${diggableRel})` : '③その場に座ってくつろぐ(posture / target:座り)',
              `④${nLbl}にもう一度手を伸ばしてみる(interact / dir:${nRel} / target:${nLbl})`,
              `⑤${makeRestOrAlt(false, false, hasRestInSets())}`
            ]
          });
        } else {
          const actLabel = (nSpec.observe && nSpec.observe.dropItemId)
            ? `①${nLbl}の幹を調べる(interact / dir:${nRel} / target:${nLbl})`
            : `①${nLbl}を調べる(interact / dir:${nRel} / target:${nLbl})`;
          sets.push({
            subject: `${nRel}の${nLbl}`,
            options: [
              actLabel,
              nSpec.searchAround
                ? `②${nLbl}の周囲の地面を調べる(interact / dir:下 / target:周囲の地面)`
                : `②${nLbl}のようすをみる(posture / dir:${nRel} / target:観察)`,
              '③別の場所へ移動する(move)',
              diggableRel ? `④周囲の土を掘る(dig / 例:dir:${diggableRel})` : '④まわりを見わたす(posture / target:観察)',
              `⑤${makeRestOrAlt(false, false, hasRestInSets())}`
            ]
          });
        }

        // cut系道具を所持しているときのみ、木からの切り出し選択肢を低優先枠へ提示（素手・未所持時は完全非露出）
        if (canCutTreeWithTool(nat, nSpec) && sets.length > 0) {
          const lastSet = sets[sets.length - 1];
          if (lastSet && Array.isArray(lastSet.options) && lastSet.options.length >= 5) {
            const cutOpt = `⑤道具を使って${nLbl}から切り出す(interact / dir:${nRel} / target:木を切る)`;
            if (!lastSet.options.some(o => String(o).includes('target:木を切る'))) {
              lastSet.options[4] = cutOpt;
            }
          }
        }
      }

      const seaDirsNear = (!AE.state.inWater && !AE.state.carriedChest) ? findAdjacentSeaDirs(pos, rotY) : [];
      if (seaDirsNear.length > 0 && canFishAtPos(pos) && sets.length < 2) {
        const sRel = seaDirsNear[0].rel || '前';
        const fishRuleOpt = resolveGatherRule('sea_fishing');
        const rodOptName = fishRuleOpt.matchedToolName || '釣り竿';
        sets.push({
          subject: `${sRel}の海辺（持ち物に${rodOptName}あり）`,
          options: [
            `①海辺で${rodOptName}を使ってみる(interact / dir:${sRel} / target:${rodOptName})`,
            '②別の場所へ移動する(move)',
            '③まわりを見わたす(posture / target:観察)',
            canSearchBeachHere(pos)
              ? '④海辺の波打ち際を調べる(interact / dir:下 / target:波打ち際)'
              : (diggableRel ? `④周囲の土を掘る(dig / 例:dir:${diggableRel})` : '④気ままに遊ぶ(play)'),
            `⑤${makeRestOrAlt(!diggableRel && !canSearchBeachHere(pos), false, hasRestInSets())}`
          ]
        });
      } else if (seaDirsNear.length > 0 && canSearchBeachHere(pos) && sets.length < 2) {
        const sRel = seaDirsNear[0].rel || '前';
        sets.push({
          subject: `${sRel}の海辺`,
          options: [
            '①別の場所へ移動する(move)',
            '②海辺の波打ち際を調べる(interact / dir:下 / target:波打ち際)',
            '③まわりを見わたす(posture / target:観察)',
            diggableRel ? `④周囲の土を掘る(dig / 例:dir:${diggableRel})` : '④気ままに遊ぶ(play)',
            `⑤${makeRestOrAlt(!diggableRel, false, hasRestInSets())}`
          ]
        });
      }

      const signPos = findReachableSign(pos, stats);
      if (signPos && sets.length < 2) {
        const tRect = VW.getFootprintRect(signPos.x, signPos.z, 1);
        const sRel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
        sets.push({
          subject: `${sRel}の木の本(文字の板)`,
          options: [
            `①書かれた文字を読む(interact / dir:${sRel})`,
            `②板のようすをみる(posture / dir:${sRel} / target:観察)`,
            '③読まずに別の場所へ移動する(move)',
            diggableRel ? `④周囲8マス・斜め下の(土)を掘る(dig / 例:dir:${diggableRel})` : '④別の方向へ移動する(move)',
            '⑤近くで遊ぶ(play)'
          ]
        });
      }

      if (hasActiveGoal && sets.length < 2) {
        const distGoalObj = resolveMoveTargetGoal(curGoalTargetRaw, pos, stats);
        const goalCoord = getGoalBodyCoord(distGoalObj);
        // 二重防御：歩行で届かない空中対象（気球未使用時）は目標選択肢セット自体を出さない
        const goalWalkBlocked = Boolean(distGoalObj && !getMoveGoalAccessStatus(distGoalObj).ok);
        if (!goalWalkBlocked && distGoalObj && goalCoord && !isGoalReachedAt(pos.x, pos.y, pos.z, null, distGoalObj, stats)) {
          const gDisp = distGoalObj.label || distGoalObj.name || curGoalTargetRaw;
          const gCode = (distGoalObj.building ? (getBuildingDisplayInfo(distGoalObj.building).code || distGoalObj.building.code)
            : (distGoalObj.chest ? distGoalObj.chest.code
              : (distGoalObj.nature ? distGoalObj.nature.code
                : (distGoalObj.code || '')))) || curGoalTargetRaw;
          const gRect = VW.getFootprintRect(goalCoord.x, goalCoord.z, 1);
          const gRel = worldVecToRelativeDir(gRect.centerWX - selfRect.centerWX, gRect.centerWZ - selfRect.centerWZ, rotY);
          const gDist = getStepDistXZ(pos.x, pos.z, stats.wRank, goalCoord.x, goalCoord.z, 1);
          const digGoalRel = diggableRel || diggableAnyRel;
          const goalOpts = [];
          const pushGoalOpt = (t) => { if (t && !goalOpts.includes(t)) goalOpts.push(t); };
          // 実際に1歩でも近づける経路があるときだけ move / target:X を出す（実行側 findTargetMovePath と同一判定）
          let goalApproachable = false;
          if (canWalkOrSwimAny) {
            const approachMax = AE.state.inWater ? Math.min(3, lims.walkMaxStep) : lims.walkMaxStep;
            const approachPath = findTargetMovePath(pos, curPostureNow, inWaterNow, distGoalObj, approachMax, stats);
            goalApproachable = Boolean(approachPath && approachPath.steps.length > 0);
          }
          if (goalApproachable) {
            pushGoalOpt(`${gDisp}へ歩いて近づく(move / target:${gCode})`);
            if (digGoalRel) {
              pushGoalOpt(`周囲8マス・斜め下の(土)を掘る(dig / 例:dir:${digGoalRel})`);
            } else {
              pushGoalOpt('別の方向へ移動して探索する(move)');
            }
          } else if (canWalkOrSwimAny) {
            // 近づけないときは、掘って近づくような誤誘導を避けるため通常の移動を先頭にし、digは後ろへ下げる
            pushGoalOpt('別の場所へ移動する(move)');
          }
          pushGoalOpt('まわりを見わたす(posture / target:観察)');
          pushGoalOpt('気ままに遊ぶ(play)');
          pushGoalOpt(makeRestOrAlt(true, false, hasRestInSets()));
          if (!goalApproachable && digGoalRel) {
            pushGoalOpt(`周囲の土を掘る(dig / 例:dir:${digGoalRel})`);
          }
          pushGoalOpt('その場に座って落ち着く(posture / target:座り)');
          pushGoalOpt('その場でジャンプして周囲を確かめる(posture / target:ジャンプ)');
          sets.push({
            subject: `目標の${gDisp}（${gRel}・${formatDistantStepDistance(gDist)}／まだ手が届かない）`,
            options: goalOpts.slice(0, 5).map((t, idx) => `${['①', '②', '③', '④', '⑤'][idx]}${t}`)
          });
        }
      }

      const nearDropItem = findPickableNearbyDrop(pos, stats);
      if (nearDropItem && sets.length < 2) {
        const dropName = formatItemName(nearDropItem.id, false);
        const dropLbl = formatItemName(nearDropItem.id, true);
        const dropOpts = [];
        const pushDropOpt = (t) => { if (t && !dropOpts.includes(t)) dropOpts.push(t); };
        pushDropOpt(`近くの${dropName}を拾う(pickup / target:${dropName})`);
        if (hasTag(nearDropItem.id, '食べられる') && canEatItemWithGauges(nearDropItem.id, lifeNow)) {
          pushDropOpt(`近くの${dropName}をそのまま食べる(eat / target:${dropName} ※0ターン)`);
        }
        if (canWalkOrSwimAny) {
          pushDropOpt('別の場所へ移動して探索する(move)');
        }
        if (diggableRel || diggableAnyRel) {
          pushDropOpt(`周囲の土を掘る(dig / 例:dir:${diggableRel || diggableAnyRel})`);
        }
        pushDropOpt('まわりを見わたす(posture / target:観察)');
        pushDropOpt('気ままに遊ぶ(play)');
        pushDropOpt(makeRestOrAlt(true, false, hasRestInSets()));
        pushDropOpt('その場に座って落ち着く(posture / target:座り)');
        sets.push({
          subject: `足元・周囲に落ちている${dropLbl}`,
          options: dropOpts.slice(0, 5).map((t, idx) => `${['①', '②', '③', '④', '⑤'][idx]}${t}`)
        });
      }

      if (sets.length === 0) {
        sets.push(buildGroundSet());
      } else if (sets.length === 1 && !standingChest && (pos.y < 0 || lowerStepRel)) {
        sets.push(buildGroundSet());
      }
    } else if (!insideBld && inWaterNow && sets.length < 2) {
      let climbableShoreRel = '';
      let diggableShoreRel = '';
      let swimMoveRel = '';
      let swimAltRel = '';
      for (let i = 0; i < HORIZ_REL_DIRS_8.length; i++) {
        const rel = HORIZ_REL_DIRS_8[i];
        const wd = relativeDirToWorldDir(rel, rotY);
        const nx = pos.x + wd.dx;
        const nz = pos.z + wd.dz;
        const stepCheck = evaluateSingleMoveStep(pos.x, pos.y, pos.z, wd.dx, wd.dz, curPostureNow, true, false, stats);
        if (stepCheck.ok) {
          if (VW.isLandXZ(nx, nz) && !climbableShoreRel) {
            climbableShoreRel = rel;
          } else if (!swimMoveRel) {
            swimMoveRel = rel;
          } else if (!swimAltRel && rel !== swimMoveRel) {
            swimAltRel = rel;
          }
        }
        if (!diggableShoreRel && VW.isLandXZ(nx, nz) && canDigSoilInDirection(pos, wd.dx, wd.dz, 0)) {
          diggableShoreRel = rel;
        }
      }
      const landCenterDX = 2 - pos.x;
      const landCenterDZ = 2 - pos.z;
      const towardsLandRel = (landCenterDX !== 0 || landCenterDZ !== 0)
        ? worldVecToRelativeDir(landCenterDX, landCenterDZ, rotY)
        : (swimMoveRel || '前');
      const towardsLandWd = relativeDirToWorldDir(towardsLandRel, rotY);
      const canSwimTowardsLand = evaluateSingleMoveStep(pos.x, pos.y, pos.z, towardsLandWd.dx, towardsLandWd.dz, curPostureNow, true, false, stats).ok;

      const waterOpts = [];
      const pushWaterOpt = (t) => { if (t && !waterOpts.includes(t)) waterOpts.push(t); };
      if (climbableShoreRel) {
        pushWaterOpt(`${climbableShoreRel}の岸へ上がる(move / dir:${climbableShoreRel} / n:1)`);
      } else if (diggableShoreRel) {
        pushWaterOpt(`${diggableShoreRel}の岸の土を削って上がりやすくする(dig / dir:${diggableShoreRel})`);
      } else if (canSwimTowardsLand) {
        pushWaterOpt(`${towardsLandRel}の陸の方へ泳いで近づく(move / dir:${towardsLandRel} / n:3 / target:なし)`);
      }

      if (climbableShoreRel && diggableShoreRel && diggableShoreRel !== climbableShoreRel) {
        pushWaterOpt(`${diggableShoreRel}の岸の土を削る(dig / dir:${diggableShoreRel})`);
      }
      if (canSwimTowardsLand && (climbableShoreRel || diggableShoreRel)) {
        pushWaterOpt(`${towardsLandRel}の陸沿いへ泳いで移動する(move / dir:${towardsLandRel} / n:2 / target:なし)`);
      }
      if (swimMoveRel) {
        pushWaterOpt(`${swimMoveRel}の方へ泳いで移動する(move / dir:${swimMoveRel} / n:2 / target:なし)`);
      }
      if ((AE.state.diveDepth || 0) > 0) {
        pushWaterOpt('水面へ浮上する(move / dir:上 / n:1 / target:なし)');
      } else if ((AE.state.diveTurns || 0) < CONST.MAX_DIVE_TURNS) {
        pushWaterOpt('少し海の中へ潜ってみる(move / dir:下 / n:1 / target:なし)');
      }
      if (swimAltRel) {
        pushWaterOpt(`${swimAltRel}の海へ泳いで様子を見る(move / dir:${swimAltRel} / n:2 / target:なし)`);
      }
      if (canEatNow) {
        const eatNameW = formatItemName(consumableEdibleId, false);
        pushWaterOpt(`${eatNameW}を食べて回復する(eat / target:${eatNameW} ※0ターン)`);
      }
      if (canDrinkNow && hasWaterBottle) {
        pushWaterOpt('水ボトルを飲んで水分を回復する(drink / target:水ボトル ※0ターン)');
      }
      const throwableWaterId = canThrowAny ? findFirstBagItemByTag('投げられる') : '';
      if (throwableWaterId) {
        const twName = formatItemName(throwableWaterId, false);
        pushWaterOpt(`持ち物の${twName}を海へ投げる(throw / target:${twName})`);
      }
      pushWaterOpt('水辺で気ままに遊ぶ(play)');

      sets.push({
        subject: diggableShoreRel || climbableShoreRel ? '海の中（岸のそば）' : '海の中（泳ぎ）',
        options: waterOpts.slice(0, 5).map((t, idx) => `${['①', '②', '③', '④', '⑤'][idx]}${t}`)
      });
    }

    const remainSlots = Math.max(0, 2 - sets.length);
    if (remainSlots > 0) {
      const bagMap = getBagCountsMap();
      const itemPriority = ['fishing_rod', 'fish', 'apple', 'coconut', 'branch', 'fiber', 'stone', 'empty_water_bottle', 'seed', 'spring_item', 'gem', 'soil', 'onigiri', 'water_bottle', 'flower', 'wood', 'oil', 'grass'];
      const equipIds = (AE.state && Array.isArray(AE.state.bag))
        ? AE.state.bag.filter(s => isEquipmentBagEntry(s) && Number(s.count) > 0 && s.id).map(s => String(s.id))
        : [];
      const heldIds = equipIds.concat(itemPriority.filter(id => (bagMap[id] || 0) > 0 && !equipIds.includes(id)));
      const exitsIn = insideBld ? getAvailableBuildingExitRels(pos, rotY) : null;
      const canExitInside = Boolean(exitsIn && exitsIn.allExits.length > 0);
      const exitRelIn = (canExitInside ? exitsIn.allExits[0] : '前');
      const insideRuleLearned = insideBld ? isFacilityRuleLearned(insideBld) : true;

      let balloonExitOrLandCmd = '';
      if (isInsideBalloon) {
        if (!insideRuleLearned) {
          balloonExitOrLandCmd = '気球の操縦ルールを調べる(interact)';
        } else if (justBoarded) {
          balloonExitOrLandCmd = '上へ浮上して空から見わたす(move / dir:上 / n:3 / target:なし)';
        } else if (canExitInside) {
          balloonExitOrLandCmd = `気球の外へ降りる(move / dir:${exitRelIn} / target:降りる)`;
        } else {
          const landActItem = findBestBalloonLandAction(pos, rotY, null, null);
          balloonExitOrLandCmd = landActItem
            ? `安全に着陸するため${landActItem.rel}へ降下する(move / dir:${landActItem.rel} / n:${landActItem.n} / target:なし)`
            : '着陸できる空き地の上空へ水平移動する(move / 水平の空きdir / n:1〜3 / target:なし)';
        }
      }

      const insideLookOrLiftOpt = (isInsideBalloon && isInsideBalloonGrounded)
        ? (insideRuleLearned ? '上へ浮上して空から見わたす(move / dir:上 / n:3 / target:なし)' : '気球の操縦ルールを調べる(interact)')
        : 'まわりを見わたす(posture / target:観察)';

      if (insideBld) {
        heldIds.slice(0, remainSlots).forEach(id => {
          const name = formatItemName(id, false);
          const lbl = formatItemName(id, true);
          const leaveOpt = isInsideBalloon
            ? balloonExitOrLandCmd
            : `外へ出てから使う(move / dir:${exitRelIn} / n:1)`;
          const canStoreConsumable = Boolean(insideBld.id === 'storage' && insideRuleLearned && (bagMap[id] || 0) >= 3);

          // #5 交換所・保管庫の室内持ち物セットでは飲食・遊び・休憩を出さない
          if (isUtilityIndoor) {
            const utilOpts = [];
            if (insideBld.id === 'storage' && insideRuleLearned) {
              if (id === 'onigiri' || id === 'water_bottle') {
                if (canStoreConsumable) utilOpts.push(`余分な${name}を保管庫へ預ける(place / target:${name} / n:1)`);
              } else {
                utilOpts.push(`保管庫へ預ける(place / target:${name})`);
              }
            } else if (insideBld.id === 'exchange' && insideRuleLearned && (id === 'soil' || id === 'gem')) {
              utilOpts.push(`交換所で${name}を使って交換・預け入れする(interact)`);
            }
            utilOpts.push(`持ったまま${leaveOpt}`);
            utilOpts.push(`${getBuildingDisplayInfo(insideBld).name}の中を確認する(interact)`);
            utilOpts.push('室内のようすをみる(posture / target:観察)');
            utilOpts.push('その場に座って考える(posture / target:座り)');
            if (utilOpts.length < 5) utilOpts.push('立ち姿勢で待つ(posture / target:立ち)');
            sets.push({
              subject: id === 'empty_water_bottle' ? `持ち物の${lbl}（中身は空・飲めない）` : `持ち物の${lbl}`,
              options: utilOpts.slice(0, 5).map((t, idx) => `${['①', '②', '③', '④', '⑤'][idx]}${t}`)
            });
            return;
          }

          if (id === 'onigiri') {
            const opt1 = !isHungerFull
              ? `室内で食べて満腹度を回復する(eat / target:${name} ※0ターン)`
              : `持ったまま${leaveOpt}`;
            const opt2 = !isHungerFull
              ? leaveOpt
              : ((insideBld.canSleep && insideRuleLearned) ? '自分の家で5ターン眠る(sleep / n:5)' : 'その場に座ってくつろぐ(posture / target:座り)');
            sets.push({
              subject: `持ち物の${lbl}`,
              options: [
                `①${opt1}`,
                `②${opt2}`,
                `③${makeRestOrAlt(true, true)}`,
                `④${insideLookOrLiftOpt}`,
                (insideBld.canSleep && insideRuleLearned) ? '⑤自分の家で眠る(sleep / n:5 または n:10)' : '⑤気ままに遊ぶ(play)'
              ]
            });
          } else if (isFullGaugeFoodItem(id)) {
            const canEatFruit = canEatItemWithGauges(id, lifeNow);
            const opt1 = canEatFruit
              ? `室内で食べる(eat / target:${name} ※0ターン)`
              : `持ったまま${leaveOpt}`;
            const opt2 = canEatFruit
              ? leaveOpt
              : ((insideBld.canSleep && insideRuleLearned) ? '自分の家で5ターン眠る(sleep / n:5)' : 'その場に座ってくつろぐ(posture / target:座り)');
            sets.push({
              subject: `持ち物の${lbl}`,
              options: [
                `①${opt1}`,
                `②${opt2}`,
                `③${makeRestOrAlt(true, true)}`,
                `④${insideLookOrLiftOpt}`,
                (insideBld.canSleep && insideRuleLearned) ? '⑤自分の家で眠る(sleep / n:5 または n:10)' : '⑤気ままに遊ぶ(play)'
              ]
            });
          } else if (id === 'water_bottle') {
            const opt1 = !isThirstFull
              ? `室内で飲んで水分を回復する(drink / target:${name} ※0ターン・空ボトル残存)`
              : `持ったまま${leaveOpt}`;
            const opt2 = !isThirstFull
              ? leaveOpt
              : ((insideBld.canSleep && insideRuleLearned) ? '自分の家で5ターン眠る(sleep / n:5)' : 'その場に座ってくつろぐ(posture / target:座り)');
            sets.push({
              subject: `持ち物の${lbl}`,
              options: [
                `①${opt1}`,
                `②${opt2}`,
                `③${makeRestOrAlt(true, true)}`,
                `④${insideLookOrLiftOpt}`,
                (insideBld.canSleep && insideRuleLearned) ? '⑤自分の家で眠る(sleep / n:5 または n:10)' : '⑤気ままに遊ぶ(play)'
              ]
            });
          } else if (id === 'empty_water_bottle') {
            const opt2 = (insideBld.canSleep && insideRuleLearned)
              ? '②自分の家でぐっすり眠る(sleep / n:5 または n:10)'
              : ((isInsideBalloon && insideRuleLearned)
                ? `②気球で別の場所の上空へ移動して湧き水を探す(move / target指定またはdirとn:1〜${bMax})`
                : `②${makeDietOrAlt(true, 'その場に座って考える(posture / target:座り)')}`);
            const opt3 = (hasWaterBottle || nearSpring)
              ? `③${makeRestOrAlt(true, true)}`
              : ((isInsideBalloon && insideRuleLearned)
                ? `③気球で上下・斜め上下へ移動する(move / 上・下・斜め上下のdirとn:1〜${bMax} / target:なし)`
                : '③室内を調べる(interact)');
            sets.push({
              subject: `持ち物の${lbl}（中身は空・飲めない）`,
              options: [
                `①持ったまま${leaveOpt}`,
                opt2,
                opt3,
                '④気ままに遊ぶ(play)',
                `⑤${insideLookOrLiftOpt}`
              ]
            });
          } else {
            const altOpt2 = (insideBld.canSleep && insideRuleLearned)
              ? '②自分の家でぐっすり眠る(sleep / n:5 または n:10)'
              : ((hasWaterBottle || nearSpring)
                ? `②${makeRestOrAlt(true, true)}`
                : ((isInsideBalloon && insideRuleLearned)
                  ? `②気球で別の場所の上空へ移動する(move / target指定またはdirとn:1〜${bMax})`
                  : '②室内を調べる(interact)'));
            sets.push({
              subject: `持ち物の${lbl}`,
              options: [
                `①持ったまま${leaveOpt}`,
                altOpt2,
                `③${insideLookOrLiftOpt}`,
                '④気ままに遊ぶ(play)',
                `⑤${makeDietOrAlt(true, 'その場に座ってくつろぐ(posture / target:座り)')}`
              ]
            });
          }
        });
      } else if (inWaterNow) {
        heldIds.slice(0, remainSlots).forEach(id => {
          const name = formatItemName(id, false);
          const lbl = formatItemName(id, true);
          const wItemOpts = [];
          const pushWItem = (t) => { if (t && !wItemOpts.includes(t)) wItemOpts.push(t); };
          if (id === 'onigiri' && !isHungerFull) {
            pushWItem(`食べて満腹度を回復する(eat / target:${name} ※0ターン)`);
          } else if (isFullGaugeFoodItem(id) && canEatItemWithGauges(id, lifeNow)) {
            pushWItem(`食べて回復する(eat / target:${name} ※0ターン)`);
          } else if (id === 'water_bottle' && !isThirstFull) {
            pushWItem(`飲んで水分を回復する(drink / target:${name} ※0ターン・空ボトル残存)`);
          }
          if (canWalkOrSwimAny) {
            pushWItem('持ったまま岸の方へ泳いで移動する(move / dir:前 / n:2 / target:なし)');
          }
          if (diggableAnyRel) {
            pushWItem(`${diggableAnyRel}の岸の土を削って上がりやすくする(dig / dir:${diggableAnyRel})`);
          }
          if (canThrowAny && hasTag(id, '投げられる')) {
            pushWItem(`海へ投げる(throw / target:${name})`);
          }
          if ((AE.state.diveDepth || 0) > 0) {
            pushWItem('水面へ浮上する(move / dir:上 / n:1 / target:なし)');
          } else if ((AE.state.diveTurns || 0) < CONST.MAX_DIVE_TURNS) {
            pushWItem('少し潜って様子を見る(move / dir:下 / n:1 / target:なし)');
          }
          if (canWalkOrSwimAny) {
            pushWItem('別の方向へ泳いで移動する(move / dir:左 / n:2 / target:なし)');
          }
          pushWItem('水辺で気ままに遊ぶ(play)');
          sets.push({
            subject: id === 'empty_water_bottle' ? `持ち物の${lbl}（中身は空・飲めない）` : `持ち物の${lbl}`,
            options: wItemOpts.slice(0, 5).map((t, idx) => `${['①', '②', '③', '④', '⑤'][idx]}${t}`)
          });
        });
      } else {
        const altStoreOrExplore = knowStorage
          ? '[F2]保管庫へ資材をしまう(place ※保管庫内)'
          : makeRestOrAlt(false, false, hasRestInSets());
        const moveOrFallback = (moveLabel, digFallback = '') => {
          if (canWalkOrSwimAny) return moveLabel;
          if (digFallback) return digFallback;
          if (diggableRel || diggableAnyRel) return `周囲の土を掘って道を作る(dig / 例:dir:${diggableRel || diggableAnyRel})`;
          return 'まわりを見わたす(posture / target:観察)';
        };
        const throwOrFallback = (throwLabel) => {
          if (canThrowAny) return throwLabel;
          if (diggableRel || diggableAnyRel) return `周囲の土を掘る(dig / 例:dir:${diggableRel || diggableAnyRel})`;
          return 'その場に座って落ち着く(posture / target:座り)';
        };
        const groundPlaceLabel = (name) => emptyGroundRel
          ? `${emptyGroundRel}の空き地へ置く(place / dir:${emptyGroundRel} / target:${name})`
          : moveOrFallback('別の空き地を探して移動する(move)');
        const soilPlaceLabel = (name) => emptyGroundRel
          ? `${emptyGroundRel}の空き地や凹みへ積む(place / dir:${emptyGroundRel} / target:${name})`
          : moveOrFallback('別の空き地を探して移動する(move)');
        const finalizeItemOptions5 = (rawList) => {
          const out = [];
          const pushUniq = (t) => { if (t && !out.includes(t)) out.push(t); };
          rawList.forEach(pushUniq);
          pushUniq('まわりを見わたす(posture / target:観察)');
          pushUniq('気ままに遊ぶ(play)');
          pushUniq('その場に座ってくつろぐ(posture / target:座り)');
          pushUniq('その場でジャンプして周囲を確かめる(posture / target:ジャンプ)');
          if (diggableRel || diggableAnyRel) pushUniq(`周囲の土を掘る(dig / 例:dir:${diggableRel || diggableAnyRel})`);
          return out.slice(0, 5).map((t, idx) => `${['①', '②', '③', '④', '⑤'][idx]}${t}`);
        };

        heldIds.slice(0, remainSlots).forEach(id => {
          const name = formatItemName(id, false);
          const lbl = formatItemName(id, true);
          if (id === 'empty_water_bottle') {
            sets.push({
              subject: `持ち物の${lbl}（中身は空・飲めない）`,
              options: finalizeItemOptions5([
                nearSpring ? '湧き水で空の水ボトルに水を入れる(interact / target:空の水ボトル)' : moveOrFallback('湧き水を探して移動する(move)'),
                moveOrFallback('持ったまま別の場所へ移動する(move)'),
                groundPlaceLabel(name),
                throwOrFallback(`遠くや凹みへ投げる(throw / target:${name})`),
                altStoreOrExplore
              ])
            });
          } else if (id === 'seed') {
            const opt4 = !isHungerFull
              ? `食べられるか試す(eat / target:${name})`
              : 'まわりを見わたす(posture / target:観察)';
            sets.push({
              subject: `持ち物の${lbl}`,
              options: finalizeItemOptions5([
                groundPlaceLabel(name),
                moveOrFallback('持ったまま別の場所へ運ぶ(move)'),
                throwOrFallback(`遠くや凹みへ投げる(throw / target:${name})`),
                opt4,
                altStoreOrExplore
              ])
            });
          } else if (id === 'onigiri') {
            const onigiriOpts = [];
            if (!isHungerFull) onigiriOpts.push(`食べて満腹度を回復する(eat / target:${name} ※0ターン)`);
            onigiriOpts.push(moveOrFallback('持ったまま別の場所へ移動する(move)'));
            onigiriOpts.push(groundPlaceLabel(name));
            onigiriOpts.push(throwOrFallback(`遠くや凹みへ投げる(throw / target:${name})`));
            onigiriOpts.push(altStoreOrExplore);
            sets.push({
              subject: `持ち物の${lbl}`,
              options: finalizeItemOptions5(onigiriOpts)
            });
          } else if (isFullGaugeFoodItem(id)) {
            const fruitOpts = [];
            if (canEatItemWithGauges(id, lifeNow)) fruitOpts.push(`食べてみる(eat / target:${name} ※0ターン)`);
            fruitOpts.push(moveOrFallback('持ったまま別の場所へ移動する(move)'));
            fruitOpts.push(groundPlaceLabel(name));
            if (hasTag(id, '投げられる')) {
              fruitOpts.push(throwOrFallback(`遠くや凹みへ投げる(throw / target:${name})`));
            }
            fruitOpts.push(altStoreOrExplore);
            sets.push({
              subject: `持ち物の${lbl}`,
              options: finalizeItemOptions5(fruitOpts)
            });
          } else if (getItemToolTags(id).includes(TOOL_TAGS.FISH)) {
            const rodSeaDirs = findAdjacentSeaDirs(pos, rotY);
            const rodOpts = [];
            if (rodSeaDirs.length > 0 && canFishAtPos(pos)) {
              rodOpts.push(`海辺で${name}を使ってみる(interact / dir:${rodSeaDirs[0].rel || '前'} / target:${name})`);
            } else {
              rodOpts.push(moveOrFallback('持ったまま海辺など別の場所へ移動する(move)'));
            }
            rodOpts.push(moveOrFallback('持ったまま別の場所へ運ぶ(move)'));
            rodOpts.push(groundPlaceLabel(name));
            rodOpts.push(knowStorage ? altStoreOrExplore : 'まわりを見わたす(posture / target:観察)');
            rodOpts.push(makeRestOrAlt(false, false, hasRestInSets()));
            sets.push({
              subject: `持ち物の${lbl}`,
              options: finalizeItemOptions5(rodOpts)
            });
          } else if (id === 'water_bottle') {
            const waterOpts = [];
            if (!isThirstFull) waterOpts.push(`飲んで水分を回復する(drink / target:${name} ※0ターン・空ボトル残存)`);
            if (canRestGroundedNow && !hasRestInSets()) waterOpts.push('水ボトルを使ってひと休みする(rest / 水ボトル1本消費)');
            waterOpts.push(moveOrFallback('持ったまま別の場所へ移動する(move)'));
            waterOpts.push(groundPlaceLabel(name));
            waterOpts.push(knowStorage ? altStoreOrExplore : 'まわりを見わたす(posture / target:観察)');
            sets.push({
              subject: `持ち物の${lbl}`,
              options: finalizeItemOptions5(waterOpts)
            });
          } else if (id === 'soil') {
            sets.push({
              subject: `持ち物の${lbl}`,
              options: finalizeItemOptions5([
                soilPlaceLabel(name),
                knowExchange ? '[F1]交換所へ持ち込んで水やおにぎりと交換する(interact ※交換所内)' : moveOrFallback('使い道を探して移動する(move)'),
                moveOrFallback('持ったまま別の場所へ運ぶ(move)'),
                throwOrFallback(`遠くや凹みへ投げ捨てる(throw / target:${name})`),
                altStoreOrExplore
              ])
            });
          } else if (id === 'gem') {
            sets.push({
              subject: `持ち物の${lbl}`,
              options: finalizeItemOptions5([
                knowExchange ? '[F1]交換所へ持ち込んで湧き水のもとと交換する(interact ※交換所内)' : moveOrFallback('使い道を探して移動する(move)'),
                moveOrFallback('大切に持ったまま移動する(move)'),
                groundPlaceLabel(name),
                throwOrFallback(`遠くへ投げる(throw / target:${name})`),
                altStoreOrExplore
              ])
            });
          } else if (id === 'spring_item') {
            sets.push({
              subject: `持ち物の${lbl}`,
              options: finalizeItemOptions5([
                emptyGroundRel ? `${emptyGroundRel}の平らな地面に設置する(place / dir:${emptyGroundRel} / target:${name})` : moveOrFallback('設置できる平らな地面へ移動する(move)'),
                moveOrFallback('設置場所を探して移動する(move)'),
                'まわりを見わたす(posture / target:観察)',
                knowStorage ? altStoreOrExplore : makeRestOrAlt(false, false, hasRestInSets()),
                knowStorage ? makeRestOrAlt(false, false, hasRestInSets()) : 'その場に座ってくつろぐ(posture / target:座り)'
              ])
            });
          } else if (findEquippableBagIndex(id) >= 0) {
            sets.push({
              subject: `持ち物の${lbl}`,
              options: finalizeItemOptions5([
                `${name}を身につけてみる(interact / target:${name})`,
                moveOrFallback('持ったまま別の場所へ運ぶ(move)'),
                groundPlaceLabel(name),
                'まわりを見わたす(posture / target:観察)',
                altStoreOrExplore
              ])
            });
          } else {
            const miscOpts = [
              groundPlaceLabel(name),
              moveOrFallback('持ったまま別の場所へ運ぶ(move)')
            ];
            if (hasTag(id, '投げられる')) {
              miscOpts.push(throwOrFallback(`遠くや凹みへ投げる(throw / target:${name})`));
            }
            miscOpts.push('まわりを見わたす(posture / target:観察)');
            miscOpts.push(altStoreOrExplore);
            sets.push({
              subject: `持ち物の${lbl}`,
              options: finalizeItemOptions5(miscOpts)
            });
          }
        });
      }
    }

    // 自由クラフト（craft）の提示：有効な素材組み合わせまたは修繕可能な道具・装備があるときのみ、ネタバレゼロで1枠提示
    if (canCraftNow()) {
      const top2Craft = sets.slice(0, 2);
      const repTargets = hasRepairableCraftPairInBag() ? findRepairableCraftedTargets() : [];
      const criticalRep = repTargets.find(e => e && getItemDurabilityState(e.item).durability <= 1) || null;
      const useRepairTxt = Boolean(repTargets.length > 0 && (!hasValidCraftCombinationInBag() || criticalRep));
      const repItem = criticalRep ? criticalRep.item : (repTargets[0] ? repTargets[0].item : null);
      const repName = repItem ? String(repItem.name || repItem.id || '道具').trim() : '';
      const craftTxt = (useRepairTxt && repName)
        ? `${repName}に素材を足して修繕する(craft)`
        : '手持ちの素材を組み合わせて道具や食べ物を作ってみる(craft)';
      const hasCraftOpt = top2Craft.some(st => st && Array.isArray(st.options) && st.options.some(o => String(o).includes('(craft')));
      if (!hasCraftOpt && top2Craft.length > 0) {
        let craftPlaced = false;
        const tryPutCraft = (matcher) => {
          for (let si = top2Craft.length - 1; si >= 0 && !craftPlaced; si--) {
            const st = top2Craft[si];
            if (!st || !Array.isArray(st.options)) continue;
            if (String(st.subject || '').includes('緊急')) continue;
            for (let oi = st.options.length - 1; oi >= 0; oi--) {
              const o = String(st.options[oi]);
              if (!matcher(o)) continue;
              const mark = (o.match(/^[①-⑤]/) || [''])[0];
              st.options[oi] = `${mark}${craftTxt}`;
              craftPlaced = true;
              break;
            }
          }
        };
        tryPutCraft(o => o.includes('(play'));
        if (!craftPlaced) tryPutCraft(o => o.includes('ジャンプ') || o.includes('座って'));
        if (!craftPlaced) tryPutCraft(o => o.includes('(posture'));
      }
    }

    // 自由建築（build）の提示：canBuildNow() が真のときのみ、ネタバレゼロで1枠提示
    if (canBuildNow()) {
      const top2Build = sets.slice(0, 2);
      const adjUpBuilds = findAdjacentUpgradeableStructures(pos);
      const buildTxt = (adjUpBuilds.length > 0)
        ? (() => {
            const topUp = adjUpBuilds[0];
            const upLbl = (VW && typeof VW.formatStructureLabel === 'function')
              ? VW.formatStructureLabel(topUp, true)
              : `[${topUp.code}]${topUp.name || 'めじるし'}`;
            if (isStructureRepairable(topUp)) {
              return `${upLbl}に素材を足して修繕する(build / target:${upLbl})`;
            }
            return topUp.buildState === 'building'
              ? `${upLbl}に素材を足して建築を進める(build / target:${upLbl})`
              : `${upLbl}に素材を足して丈夫にする(build / target:${upLbl})`;
          })()
        : '手持ちの素材で隣の空き地に建築を始める(build)';
      const hasBuildOpt = top2Build.some(st => st && Array.isArray(st.options) && st.options.some(o => String(o).includes('(build')));
      if (!hasBuildOpt && top2Build.length > 0) {
        let buildPlaced = false;
        const tryPutBuild = (matcher) => {
          for (let si = top2Build.length - 1; si >= 0 && !buildPlaced; si--) {
            const st = top2Build[si];
            if (!st || !Array.isArray(st.options)) continue;
            if (String(st.subject || '').includes('緊急')) continue;
            for (let oi = st.options.length - 1; oi >= 0; oi--) {
              const o = String(st.options[oi]);
              if (o.includes('(craft') || o.includes('(sleep')) continue;
              if (!matcher(o)) continue;
              const mark = (o.match(/^[①-⑤]/) || [''])[0];
              st.options[oi] = `${mark}${buildTxt}`;
              buildPlaced = true;
              break;
            }
          }
        };
        tryPutBuild(o => o.includes('(play'));
        if (!buildPlaced) tryPutBuild(o => o.includes('ジャンプ') || o.includes('座って'));
        if (!buildPlaced) tryPutBuild(o => o.includes('(posture'));
      }
    }

    // 分解の低優先提示：機能停止した隣接建築または壊れかけの持ち物道具があるときのみ1枠提示（ネタバレゼロ）
    if (!AE.state.inWater && !AE.state.carriedChest && Number(AE.state.sleepTurnsLeft) <= 0) {
      const disabledAdjStructs = findDeconstructableAdjacentStructures(pos, true);
      const criticalBagTools = findDeconstructableBagTools(true);
      let deconstructTxt = '';
      if (disabledAdjStructs.length > 0) {
        const st0 = disabledAdjStructs[0];
        const stLbl = (VW && typeof VW.formatStructureLabel === 'function')
          ? VW.formatStructureLabel(st0, true)
          : `[${st0.code || 'S1'}]${st0.name || '建築物'}`;
        deconstructTxt = `使えなくなった${stLbl}を分解する(interact / target:${stLbl}を分解)`;
      } else if (criticalBagTools.length > 0) {
        const itemName = String(criticalBagTools[0].item.name || criticalBagTools[0].item.id || '道具').trim();
        deconstructTxt = `壊れかけの${itemName}を分解する(interact / target:${itemName}を分解)`;
      }
      if (deconstructTxt) {
        const top2Dec = sets.slice(0, 2);
        const hasDecOpt = top2Dec.some(st => st && Array.isArray(st.options) && st.options.some(o => String(o).includes('を分解')));
        if (!hasDecOpt && top2Dec.length > 0) {
          let decPlaced = false;
          const tryPutDec = (matcher) => {
            for (let si = top2Dec.length - 1; si >= 0 && !decPlaced; si--) {
              const st = top2Dec[si];
              if (!st || !Array.isArray(st.options)) continue;
              if (String(st.subject || '').includes('緊急')) continue;
              for (let oi = st.options.length - 1; oi >= 0; oi--) {
                const o = String(st.options[oi]);
                if (o.includes('(craft') || o.includes('(build') || o.includes('(sleep')) continue;
                if (!matcher(o)) continue;
                const mark = (o.match(/^[①-⑤]/) || [''])[0];
                st.options[oi] = `${mark}${deconstructTxt}`;
                decPlaced = true;
                break;
              }
            }
          };
          tryPutDec(o => o.includes('(play'));
          if (!decPlaced) tryPutDec(o => o.includes('ジャンプ') || o.includes('座って'));
          if (!decPlaced) tryPutDec(o => o.includes('(posture'));
        }
      }
    }

    // 草地採取（grass_gather）の低優先提示：canGatherGrassHere() が真かつ上位2セットに interact が無いときのみ1枠提示（ネタバレゼロ）
    if (canGatherGrassHere(pos)) {
      const top2Grass = sets.slice(0, 2);
      const hasAnyInteract = top2Grass.some(st => st && Array.isArray(st.options) && st.options.some(o => String(o).includes('(interact')));
      if (!hasAnyInteract && top2Grass.length > 0) {
        const grassTxt = '足元の地面を調べる(interact / dir:下 / target:足元の地面)';
        let grassPlaced = false;
        const tryPutGrass = (matcher) => {
          for (let si = top2Grass.length - 1; si >= 0 && !grassPlaced; si--) {
            const st = top2Grass[si];
            if (!st || !Array.isArray(st.options)) continue;
            if (String(st.subject || '').includes('緊急')) continue;
            for (let oi = st.options.length - 1; oi >= 0; oi--) {
              const o = String(st.options[oi]);
              if (o.includes('(craft') || o.includes('(build') || o.includes('(sleep')) continue;
              if (!matcher(o)) continue;
              const mark = (o.match(/^[①-⑤]/) || [''])[0];
              st.options[oi] = `${mark}${grassTxt}`;
              grassPlaced = true;
              break;
            }
          }
        };
        tryPutGrass(o => o.includes('(play'));
        if (!grassPlaced) tryPutGrass(o => o.includes('ジャンプ') || o.includes('座って'));
        if (!grassPlaced) tryPutGrass(o => o.includes('(posture'));
      }
    }

    // 屋外・建築物そば睡眠（Tier1〜4）の提示：夜・深夜で疲れあり／体力か元気が低下したときだけ、上位2セットの低優先の選択肢と入れ替える
    {
      const slOptCtx = getSleepContext();
      const slOptTier = resolveSleepTier(slOptCtx);
      if (slOptTier && slOptTier.tier >= 1 && slOptTier.tier <= 4 && shouldOfferOutdoorSleep(lifeNow)) {
        const top2 = sets.slice(0, 2);
        const stSleep = slOptCtx && slOptCtx.nearbySleepStructure;
        const sleepTxt = stSleep
          ? `${stSleep.name}のそばで眠る(sleep / ${slOptTier.turns}ターン・体力/元気/充実が回復)`
          : `その場で横になって眠る(sleep / ${slOptTier.turns}ターン・体力/元気/充実が回復)`;
        const hasSleepOpt = top2.some(st => st && Array.isArray(st.options) && st.options.some(o => String(o).includes('(sleep')));
        if (!hasSleepOpt) {
          let done = false;
          const tryReplace = (matcher, allowEmergencySet) => {
            for (let si = top2.length - 1; si >= 0 && !done; si--) {
              const st = top2[si];
              if (!st || !Array.isArray(st.options)) continue;
              if (!allowEmergencySet && String(st.subject || '').includes('緊急')) continue;
              for (let oi = st.options.length - 1; oi >= 0; oi--) {
                const o = String(st.options[oi]);
                if (!matcher(o)) continue;
                const mark = (o.match(/^[①-⑤]/) || [''])[0];
                st.options[oi] = `${mark}${sleepTxt}`;
                done = true;
                break;
              }
            }
          };
          tryReplace(o => o.includes('(play'), true);
          if (!done) tryReplace(o => o.includes('target:座り'), false);
          if (!done) tryReplace(o => o.includes('(rest'), false);
          if (!done) tryReplace(o => o.includes('(posture'), false);
          if (!done && top2.length === 0) {
            sets.push({
              subject: '疲れと夜の過ごし方',
              options: [
                `①${sleepTxt}`,
                '②別の場所へ移動する(move)',
                '③まわりを見わたす(posture / target:観察)',
                '④その場に座ってくつろぐ(posture / target:座り)',
                '⑤気ままに遊ぶ(play)'
              ]
            });
          }
        }
      }
    }

    // Step 11-2：周囲8マスに友好/中立の住人・生き物がいるときの既存コマンド相乗り選択肢（ネタバレゼロ・3色監査整合）
    if (!isEmergency) {
      const nearbyEnts = findNearbyInteractableEntities(pos);
      if (nearbyEnts.length > 0) {
        const ent0 = nearbyEnts[0];
        const eLbl = (typeof VW.formatEntityLabel === 'function') ? VW.formatEntityLabel(ent0, true) : ent0.name;
        const eRect = VW.getFootprintRect(ent0.x, ent0.z, 1);
        const eRel = worldVecToRelativeDir(eRect.centerWX - selfRect.centerWX, eRect.centerWZ - selfRect.centerWZ, rotY);
        const isRes = ent0.faction === 'friendly';
        const firstGiftItemId = (AE.state && Array.isArray(AE.state.bag))
          ? ((AE.state.bag.find(s => s && s.id && Number(s.count) > 0) || {}).id || '')
          : '';
        const entOpts = [
          `①${eLbl}${isRes ? 'に話しかける' : 'をそっとなでる'}(interact / dir:${eRel} / target:${eLbl})`
        ];
        if (firstGiftItemId && !isUtilityIndoor) {
          const gName = formatItemName(firstGiftItemId, false);
          entOpts.push(`②${eLbl}に${gName}を手渡す(place / dir:${eRel} / target:${gName})`);
        }
        if (!isUtilityIndoor) {
          entOpts.push(`${entOpts.length === 1 ? '②' : '③'}${eLbl}と一緒に遊ぶ(play)`);
        }
        if (canWalkOrSwimAny) {
          entOpts.push(`④別の場所へ移動する(move)`);
        }
        entOpts.push('⑤まわりを見わたす(posture / target:観察)');
        const hasEntOpt = sets.some(s => s && s.subject && String(s.subject).includes(ent0.name));
        if (!hasEntOpt) {
          sets.unshift({
            subject: `${eLbl}がすぐそばにいる`,
            options: entOpts.slice(0, 5)
          });
        }
      }
    }

    // Step 11-3：周囲8マスに敵対キャラがいるときの既存コマンド相乗り選択肢（ネタバレゼロ・3色監査整合）
    if (!isEmergency) {
      const nearbyHostiles = findNearbyHostileEntities(pos);
      if (nearbyHostiles.length > 0) {
        const hEnt = nearbyHostiles[0];
        const hLbl = (typeof VW.formatEntityLabel === 'function') ? VW.formatEntityLabel(hEnt, true) : hEnt.name;
        const hRect = VW.getFootprintRect(hEnt.x, hEnt.z, 1);
        const hRel = worldVecToRelativeDir(hRect.centerWX - selfRect.centerWX, hRect.centerWZ - selfRect.centerWZ, rotY);
        const throwableId = findFirstBagItemByTag('投げられる');
        const hOpts = [
          `①${hLbl}を追い払う(interact / dir:${hRel} / target:${hLbl})`
        ];
        if (canWalkOrSwimAny) {
          hOpts.push('②距離を取って移動する(move)');
        }
        if (throwableId && canThrowAny) {
          const tName = formatItemName(throwableId, false);
          hOpts.push(`③${hRel}へ${tName}を投げる(throw / dir:${hRel} / target:${tName})`);
        }
        hOpts.push('④まわりを見わたす(posture / target:観察)');
        sets.unshift({
          subject: `${hLbl}がすぐそばにいる`,
          options: hOpts.slice(0, 5)
        });
      }
    }

    return sets.slice(0, 2);
  }

  // ==========================================================================
  // 【360°相対視界＆接触感覚】
  // ==========================================================================
  function getSpatialPlacePriority(rec) {
    if (!rec) return 99;
    if (rec.kind === 'building') return 1;
    if (rec.kind === 'structure' && rec.buildState === 'building') return 2;
    if (rec.kind === 'spring' || rec.kind === 'chest') return 2;
    return 3;
  }

  function buildMemoryPlacesSummary(pos, stats, rotY, isClosedIndoor, insideId, visibleKeysSet) {
    const VW = window.VoxelWorld;
    const places = (AE.state && AE.state.spatialPlaces) ? AE.state.spatialPlaces : {};
    const keys = Object.keys(places);
    if (!keys.length) return [];
    const selfRect = VW ? VW.getFootprintRect(pos.x, pos.z, stats.wRank) : { centerWX: 0, centerWZ: 0 };
    const candidates = [];

    keys.forEach(k => {
      const rec = places[k];
      if (!rec) return;
      if (insideId && rec.kind === 'building' && rec.id === insideId) return;
      if (!isClosedIndoor && visibleKeysSet && visibleKeysSet.has(k)) return;
      candidates.push(rec);
    });

    candidates.sort((a, b) => {
      const pa = getSpatialPlacePriority(a);
      const pb = getSpatialPlacePriority(b);
      if (pa !== pb) return pa - pb;
      return (Number(b.recordedAt) || 0) - (Number(a.recordedAt) || 0);
    });

    const out = [];
    candidates.slice(0, 6).forEach(rec => {
      if (isClosedIndoor) {
        out.push(rec.label);
      } else {
        const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, rec.x, rec.z, 1);
        const tRect = VW ? VW.getFootprintRect(rec.x, rec.z, 1) : { centerWX: 0, centerWZ: 0 };
        const rel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
        const dy = rec.y - pos.y;
        const hTag = dy >= 3 ? '(上の方)' : (dy <= -3 ? '(下の方)' : '');
        out.push(`${rel}(${formatDistantStepDistance(dist)})${hTag}:${rec.label}`);
      }
    });
    return out;
  }

  function describeOutdoorSlantAdjCell(pos, wd, dy) {
    const VW = window.VoxelWorld;
    const tx = pos.x + wd.dx;
    const ty = pos.y + dy;
    const tz = pos.z + wd.dz;

    if (VW.isWaterfallXZ(tx, tz)) return '滝';
    if (VW.isSeaXZ(tx, tz)) {
      if (ty <= VW.CONST.SEA_SURFACE_Y) return AE.state.inWater ? '水中' : '海';
      return '空';
    }
    if (!VW.inBounds(tx, ty, tz)) return dy > 0 ? '上限' : '下限';

    if (VW.isSolid(tx, ty, tz)) {
      if (VW.isSignBlock && VW.isSignBlock(tx, ty, tz)) return '文字の板';
      if (VW.isNatureBlock && VW.isNatureBlock(tx, ty, tz)) {
        const nObj = VW.getNatureObjectAt ? VW.getNatureObjectAt(tx, ty, tz) : null;
        return nObj ? VW.formatNatureLabel(nObj, true) : '自然物';
      }
      if (VW.isChestBlock && VW.isChestBlock(tx, ty, tz)) {
        const ch = VW.getChestAt(tx, ty, tz);
        if (ch && isChestVisibleExposed(ch)) return formatChestLabel(ch, true);
      }
      if (VW.isBuilding(tx, ty, tz)) {
        const bld = VW.getBuildingAt(tx, ty, tz);
        return `${bld ? formatBldLabel(bld, true, false) : '建物'}の壁`;
      }
      if (VW.isSpringBlock(tx, ty, tz)) return '湧き水';
      if (isDiggableSoilCell(tx, ty, tz)) return '土(掘れる)';
      return dy < 0 ? '地中' : '壁';
    }

    return dy > 0 ? '空' : '空(穴)';
  }

  function getRelativeSurroundings() {
    const VW = window.VoxelWorld;
    if (VW) syncAllNatureObjects();
    const stats = getBodyStats();
    const pos = getRobotPos();
    const rotY = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const eyeY = pos.y + Math.max(0.9, stats.bodyHeight * 0.78);
    const selfRect = VW ? VW.getFootprintRect(pos.x, pos.z, stats.wRank) : { centerWX: 0, centerWZ: 0 };

    if (!VW) {
      return {
        reachable: [],
        distant: [],
        visible: [],
        memoryPlaces: [],
        adjacentText: '前:平ら(土) / 右前:平ら(土) / 右:平ら(土) / 右後:平ら(土) / 後:平ら(土) / 左後:平ら(土) / 左:平ら(土) / 左前:平ら(土) / 上:空 / 下:地面 / 前上:空 / 右上:空 / 後上:空 / 左上:空 / 前下:土(掘れる) / 右下:土(掘れる) / 後下:土(掘れる) / 左下:土(掘れる)',
        drops: []
      };
    }

    scanVisibleVoxelsToMemory(pos, stats);
    reconcileSpatialMemoryInSight(pos, stats);

    const visibleKeysSet = new Set();
    const insideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld) {
      if (!AE.state.confirmedFacilities) AE.state.confirmedFacilities = {};
      if (!AE.state.visitedBuildings) AE.state.visitedBuildings = {};
      AE.state.confirmedFacilities[insideBld.id] = true;
      AE.state.visitedBuildings[insideBld.id] = true;

      const reachable = [];
      const bldLbl = formatBldLabel(insideBld, true, true);
      const ruleLearned = isFacilityRuleLearned(insideBld);
      const isBalloonGrounded = (insideBld.id === 'balloon')
        ? (!VW.inBounds(pos.x, pos.y - 1, pos.z) || VW.isSolid(pos.x, pos.y - 1, pos.z))
        : false;
      const balloonExitsNow = (insideBld.id === 'balloon') ? getAvailableBuildingExitRels(pos, rotY).allExits : [];

      if (AE.state.carriedChest) {
        reachable.push('両手:空の宝箱を抱えている(保管庫内でplace/target:宝箱で預け入れ可)');
      }

      if (!ruleLearned) {
        if (insideBld.id === 'balloon') {
          reachable.push(`室内:${bldLbl}(初搭乗・まだ操縦の仕組みが分からない。interactで1ターン調べてルールを覚えられる)`);
        } else {
          reachable.push(`室内:${bldLbl}(初訪問・まだ中の仕組みが分からない。interactで1ターン調べてルールを覚えられる)`);
        }
      } else if (insideBld.id === 'balloon') {
        const floorNow = VW.findFloorBelowCell(pos.x, pos.y, pos.z);
        const altDiff = (floorNow < VW.CONST.MIN_Y) ? pos.y - VW.CONST.MIN_Y : Math.max(0, pos.y - floorNow);
        const moveHint = isBalloonGrounded
          ? '接地中のため水平移動不可・4マス以上先のtarget指定で離陸、または上・斜め上で浮上、または側面8方向へ降りる(target:降りる)可'
          : (balloonExitsNow.length > 0
            ? '空中浮遊中・空の上から観察可・target指定で遠方上空へ飛行、または下・斜め下(target:なし)へ降下して着陸、同高度の足場がある側面へ降りる可'
            : '空中浮遊中・空の上から観察可・target指定で遠方上空へ飛行、または下・斜め下(target:なし)へ降下して着陸後に側面から降りる(空中飛び降り不可)');
        reachable.push(`室内:${bldLbl}(地上からの高さ:${altDiff}・${moveHint})`);
      } else if (insideBld.canSleep) {
        reachable.push(`室内:${bldLbl}(ここではsleep/n:5で5ターン各+50回復、sleep/n:10で10ターン各+100回復できる)`);
      } else if (insideBld.id === 'exchange') {
        const dep = AE.state.exchangeSoilDeposited || 0;
        const need = insideBld.needSoil || 5;
        reachable.push(`室内:${bldLbl}(預け土:${dep}/${need}・外で集めた土×${need}を持ち込みinteractで水かおにぎり、宝石×1で湧き水と交換・室内飲食/休憩/遊び不可)`);
      } else if (insideBld.id === 'storage') {
        reachable.push(`室内:${bldLbl}(中身:${getStorageSummaryJa(true)}・placeで持ち物や抱えた空の宝箱を預け入れ、interact/target:取り出すで取り出し可・室内飲食/休憩/遊び不可)`);
      } else {
        reachable.push(`室内:${bldLbl}`);
      }

      const distantFromInside = [];
      const isOpenBalloon = Boolean(insideBld.interiorType === 'open_basket' || insideBld.id === 'balloon');

      if (isOpenBalloon) {
        VW.getVitalFacilities().forEach(f => {
          if (!f || f.id === insideBld.id || f.fallenOut) return;
          if (!VW.hasLineOfSight(pos.x, eyeY, pos.z, f.x, f.eyeTargetY, f.z, stats.wRank, f.wRank)) return;
          const tRect = VW.getFootprintRect(f.x, f.z, 1);
          const entRel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
          const bodyDist = getStepDistXZ(pos.x, pos.z, stats.wRank, f.x, f.z, f.wRank);
          const objY = Number.isFinite(f.floorY) ? f.floorY : (Number.isFinite(f.y) ? f.y : 0);
          const label = f.isPlacedSpring ? '湧き水' : formatBldLabel(f, true, true);
          const recKey = f.isPlacedSpring ? `spring:${f.x},${f.y},${f.z}` : `bld:${f.id}`;
          const kindKey = f.isPlacedSpring ? 'spring' : (f.isVehicle ? 'balloon' : 'building');
          visibleKeysSet.add(recKey);
          const unrecTag = (!f.isPlacedSpring && !isKindRecognized(kindKey) && !isTargetRecognized(recKey)) ? '(初見)' : '';
          let limitTag = '';
          if (ruleLearned && isBalloonGrounded && bodyDist <= 3 && Math.abs(pos.y - objY) <= 1) {
            limitTag = '(気球の限界位置・飛行不可/降りて歩く)';
          } else if (ruleLearned && !isBalloonGrounded && bodyDist <= 3 && (pos.y - objY) >= 1) {
            limitTag = '(真下付近・降下して着陸可)';
          }
          distantFromInside.push(`${entRel}(${formatDistantStepDistance(bodyDist)}):${label}${limitTag}${unrecTag}`);
        });

        checkChestDiscoveryInSight(pos, stats);
        (VW.getChests ? VW.getChests() : []).forEach(ch => {
          if (!ch || !isChestVisibleExposed(ch) || isKnownEmptyChest(ch)) return;
          if (!VW.hasLineOfSight(pos.x, eyeY, pos.z, ch.x, ch.y + 0.5, ch.z, stats.wRank, 1)) return;
          const tRect = VW.getFootprintRect(ch.x, ch.z, 1);
          const chRel = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
          const chDist = getStepDistXZ(pos.x, pos.z, stats.wRank, ch.x, ch.z, 1);
          const dy = ch.y - pos.y;
          const heightTag = dy <= -2 ? '(下の方)' : (dy >= 2 ? '(上の方)' : '');
          const cKey = `chest:${ch.id}`;
          visibleKeysSet.add(cKey);
          const unrecTag = (!isKindRecognized('chest') && !isTargetRecognized(cKey)) ? '(初見)' : '';
          let limitTag = '';
          if (ruleLearned && isBalloonGrounded && chDist <= 3 && Math.abs(dy) <= 1) {
            limitTag = '(気球の限界位置・飛行不可/降りて歩く)';
          } else if (ruleLearned && !isBalloonGrounded && chDist <= 3 && (pos.y - ch.y) >= 1) {
            limitTag = '(真下付近・降下して着陸可)';
          }
          distantFromInside.push(`${chRel}(${formatDistantStepDistance(chDist)})${heightTag}:${formatChestLabel(ch, true)}${limitTag}${unrecTag}`);
        });
      }

      const adjLabels = [];
      if (insideBld.id === 'balloon') {
        HORIZ_REL_DIRS_8.forEach(rel => {
          const wd = relativeDirToWorldDir(rel, rotY);
          const nx = pos.x + wd.dx, nz = pos.z + wd.dz;
          const canExit = canExitBuildingStep(pos.x, pos.y, pos.z, nx, nz).ok;
          if (!ruleLearned) {
            adjLabels.push(`${rel}:${canExit ? '空(降りる可)' : '空または壁'}`);
            return;
          }
          const flyH = canBalloonMoveStep(pos.x, pos.y, pos.z, wd.dx, 0, wd.dz).ok;
          const flyU = canBalloonMoveStep(pos.x, pos.y, pos.z, wd.dx, 1, wd.dz).ok;
          if (flyH && canExit) adjLabels.push(`${rel}:空(飛行可・降りる可)`);
          else if (flyH) adjLabels.push(`${rel}:空(飛行可)`);
          else if (flyU && canExit) adjLabels.push(`${rel}:空(${rel}上へ上昇可・降りる可)`);
          else if (canExit) adjLabels.push(`${rel}:空(降りる可・飛行は底面下空き不足)`);
          else if (flyU) adjLabels.push(`${rel}:壁(${rel}上へ上昇可)`);
          else adjLabels.push(`${rel}:壁・障害物(不可)`);
        });
        const upCheck = canBalloonMoveStep(pos.x, pos.y, pos.z, 0, 1, 0);
        const dnCheck = canBalloonMoveStep(pos.x, pos.y, pos.z, 0, -1, 0);
        adjLabels.push(`上:${!ruleLearned ? '空' : (upCheck.ok ? '空(上昇可)' : '天井・上限')}`);
        adjLabels.push(`下:${!ruleLearned ? '地面' : (dnCheck.ok ? (dnCheck.willLand ? '着陸可(下降で着陸)' : '空(下降可)') : (dnCheck.landingBlocked ? '着陸禁止(建物/宝箱の隣)' : '地面・下限'))}`);

        CARDINAL_REL_DIRS_4.forEach(rel => {
          const wd = relativeDirToWorldDir(rel, rotY);
          const upChk = canBalloonMoveStep(pos.x, pos.y, pos.z, wd.dx, 1, wd.dz);
          adjLabels.push(`${rel}上:${!ruleLearned ? '空' : (upChk.ok ? '空(上昇可)' : '障害物・不可')}`);
        });
        CARDINAL_REL_DIRS_4.forEach(rel => {
          const wd = relativeDirToWorldDir(rel, rotY);
          const dnChk = canBalloonMoveStep(pos.x, pos.y, pos.z, wd.dx, -1, wd.dz);
          if (!ruleLearned) {
            adjLabels.push(`${rel}下:地面・下`);
          } else if (dnChk.ok) {
            adjLabels.push(`${rel}下:${dnChk.willLand ? '着陸可(降下で着陸)' : '空(降下可)'}`);
          } else if (dnChk.landingBlocked) {
            adjLabels.push(`${rel}下:着陸禁止(建物/宝箱の隣)`);
          } else {
            adjLabels.push(`${rel}下:地面・障害物`);
          }
        });
      } else {
        const bName = getBuildingDisplayInfo(insideBld).name;
        HORIZ_REL_DIRS_8.forEach(rel => {
          const wd = relativeDirToWorldDir(rel, rotY);
          const exRes = canExitBuildingStep(pos.x, pos.y, pos.z, pos.x + wd.dx, pos.z + wd.dz);
          if (exRes.ok) {
            adjLabels.push(`${rel}:出口のドア(moveで外へ出る)`);
          } else {
            adjLabels.push(`${rel}:${bName}の内壁`);
          }
        });
        ['上', '下'].forEach(rel => {
          const wd = relativeDirToWorldDir(rel, rotY);
          const nx = pos.x + wd.dx, ny = pos.y + wd.dy, nz = pos.z + wd.dz;
          if (VW.canExitBuildingTo(pos.x, pos.y, pos.z, nx, ny, nz) && !VW.isSolid(nx, ny, nz)) {
            adjLabels.push(`${rel}:出口(moveで外へ)`);
          } else {
            adjLabels.push(`${rel}:${bName}の${rel === '上' ? '天井' : '床'}`);
          }
        });
        CARDINAL_REL_DIRS_4.forEach(rel => adjLabels.push(`${rel}上:内壁`));
        CARDINAL_REL_DIRS_4.forEach(rel => adjLabels.push(`${rel}下:内壁`));
      }

      const memoryPlaces = buildMemoryPlacesSummary(pos, stats, rotY, !isOpenBalloon, insideBld.id, visibleKeysSet);
      return {
        reachable,
        distant: distantFromInside.slice(0, 8),
        visible: [...reachable, ...distantFromInside].slice(0, 8),
        memoryPlaces,
        adjacentText: adjLabels.join(' / '),
        drops: []
      };
    }

    checkBalloonDiscoveryInSight(pos, stats);
    checkChestDiscoveryInSight(pos, stats);

    const reachable = [];
    // 優先度: 0=未発見の大物 / 1=既知の大物・ランドマーク / 2=未発見の落ち物 / 3=海・岸 / 4=既知の落ち物
    const distantEntries = [];
    const pushDistant = (text, dist, priority) => {
      distantEntries.push({
        text,
        dist: Number.isFinite(dist) ? dist : 999,
        priority: Number.isFinite(priority) ? priority : 4,
        seq: distantEntries.length
      });
    };

    if (AE.state.carriedChest) {
      reachable.push('両手:空の宝箱を抱えている(平らな移動・下り・[F2]保管庫への入室と預け入れ・place/target:宝箱で下ろすのみ可)');
    }

    const exitedInfo = AE.state.justExitedBuilding;
    const isThirstFullNow = (typeof life !== 'undefined' && life && Math.round(Number(life.thirst ?? 100)) >= 100);
    VW.getVitalFacilities().forEach(f => {
      const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, f.x, f.z, f.wRank);
      const dy = f.floorY - pos.y;
      const heightTag = dy >= 3 ? '(高い所)' : (dy <= -3 ? '(低い所)' : '');

      const visKind = f.isPlacedSpring ? 'spring' : 'building';
      if (!isTargetInVision(pos, eyeY, f, stats, visKind)) return;

      if (f.isPlacedSpring) {
        visibleKeysSet.add(`spring:${f.x},${f.y},${f.z}`);
        const tRect = VW.getFootprintRect(f.x, f.z, f.wRank);
        const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
        if (!AE.state.inWater && dist <= 1 && dy === 0) {
          const drinkPart = isThirstFullNow ? '' : 'drinkで水分+50・';
          const bottleHint = countBagItem('empty_water_bottle') > 0 ? '・interactで空の水ボトルに水入れ可' : '';
          reachable.push(`${relDir}:湧き水(${drinkPart}restで休憩可${bottleHint})`);
        } else {
          const sameHNote = (dist <= 1 && dy !== 0) ? '(高さ違い・同高度へ移動が必要)' : '';
          pushDistant(`${relDir}(${formatDistantStepDistance(dist)})${heightTag}${sameHNote}:湧き水`, dist, 1);
        }
        return;
      }

      const bKey = `bld:${f.id}`;
      const bKindKey = f.isVehicle ? 'balloon' : 'building';
      visibleKeysSet.add(bKey);
      const isUnrecBld = (!isKindRecognized(bKindKey) && !isTargetRecognized(bKey));
      const unrecTag = isUnrecBld ? '(初見)' : '';
      const bldLbl = formatBldLabel(f, true, true);
      const atFrontDoor = !AE.state.inWater && VW.isAtBuildingEntrance(pos.x, pos.y, pos.z, f);
      const atDiagDoor = !AE.state.inWater && !atFrontDoor
        && typeof VW.isAtBuildingDiagonalEntrance === 'function'
        && VW.isAtBuildingDiagonalEntrance(pos.x, pos.y, pos.z, f);

      if (atFrontDoor || atDiagDoor) {
        const tRect = VW.getFootprintRect(f.x, f.z, f.wRank);
        const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
        if (exitedInfo && exitedInfo.id === f.id) {
          reachable.push(`${relDir}:${bldLbl}${f.isVehicle ? '' : 'のドア'}(いま外へ出たばかり)`);
        } else if (f.isVehicle) {
          reachable.push(`${relDir}:${bldLbl}(同高度側面・moveで乗れる)${unrecTag}`);
        } else {
          const climbNote = (f.floorY > pos.y)
            ? 'moveでよじ登って中に入れる'
            : (atDiagDoor ? '斜めへmoveですぐ中に入れる' : 'moveで中に入れる');
          reachable.push(`${relDir}:${bldLbl}のドア(${climbNote})${unrecTag}`);
        }
      } else {
        const bodyRect = VW.getFootprintRect(f.x, f.z, 1);
        const bodyRel = worldVecToRelativeDir(bodyRect.centerWX - selfRect.centerWX, bodyRect.centerWZ - selfRect.centerWZ, rotY);
        const entCell = getBuildingEntranceCell(f, pos);
        const entRect = VW.getFootprintRect(entCell.x, entCell.z, 1);
        const entRel = worldVecToRelativeDir(entRect.centerWX - selfRect.centerWX, entRect.centerWZ - selfRect.centerWZ, rotY);
        const bldPrio = isUnrecBld ? 0 : 1;
        if (f.isVehicle && dist <= 1 && dy !== 0) {
          pushDistant(`${bodyRel}(高さ違い・同高度側面からのみ搭乗可):${bldLbl}${unrecTag}`, dist, bldPrio);
        } else if (!f.isVehicle && dist <= 1) {
          pushDistant(`${entRel}(すぐ近く)${heightTag}:${bldLbl}の入口前(いまは壁側)${unrecTag}`, dist, bldPrio);
        } else {
          pushDistant(`${bodyRel}(${formatDistantStepDistance(dist)})${heightTag}:${bldLbl}${unrecTag}`, dist, bldPrio);
        }
      }
    });

    (VW.getChests ? VW.getChests() : []).forEach(ch => {
      if (!ch || !isChestVisibleExposed(ch)) return;
      const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, ch.x, ch.z, 1);
      const tRect = VW.getFootprintRect(ch.x, ch.z, 1);
      const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      const dy = ch.y - pos.y;
      const heightTag = dy >= 3 ? '(高い所)' : (dy <= -3 ? '(低い所)' : '');
      const cKey = `chest:${ch.id}`;
      const isUnrecChest = (!isKindRecognized('chest') && !isTargetRecognized(cKey));
      const unrecTag = isUnrecChest ? '(初見)' : '';
      const adj8 = !AE.state.inWater && isChestHorizAdjacent8(pos.x, pos.y, pos.z, ch.x, ch.y, ch.z);

      if (adj8) {
        visibleKeysSet.add(cKey);
        const loot = getChestLootList(ch);
        const justPlacedTag = (AE.state.justPlacedChestId && AE.state.justPlacedChestId === ch.id) ? '・いま下ろしたばかり' : '';
        let hint;
        if (!ch.opened && !ch.inspected) hint = `dir:${relDir}でinteractし開ける・moveで上へよじ登れる`;
        else if (ch.opened && loot.length > 0) hint = `dir:${relDir}でpickupし取り出せる・出し入れ後に自動で閉まる`;
        else if (ch.opened && loot.length === 0) hint = `空っぽ・dir:${relDir}でplace/target:宝箱へ●●で収納可・pickup/target:宝箱で運べる`;
        else if (!ch.opened && ch.inspected && loot.length === 0) hint = `空っぽ${justPlacedTag}・dir:${relDir}でpickup/target:宝箱で抱えて運べる・interactで開け直せる`;
        else hint = `dir:${relDir}でinteractし開けて中身を見る`;
        reachable.push(`${relDir}:${formatChestLabel(ch, true)}(${hint})${unrecTag}`);
        return;
      }

      if (ch.x === pos.x && ch.z === pos.z && dy === -1) return;
      if (isKnownEmptyChest(ch)) return;
      if (!isTargetInVision(pos, eyeY, ch, stats, 'chest')) return;

      visibleKeysSet.add(cKey);
      const sameHNote = (dist <= 1 && dy !== 0) ? '高さ違い・同高度へ移動が必要' : formatDistantStepDistance(dist);
      pushDistant(`${relDir}(${sameHNote})${heightTag}:${formatChestLabel(ch, true)}${unrecTag}`, dist, isUnrecChest ? 0 : 1);
    });

    const signPos = (typeof VW.getSignPos === 'function') ? VW.getSignPos() : null;
    if (signPos) {
      const sDist = getStepDistXZ(pos.x, pos.z, stats.wRank, signPos.x, signPos.z, 1);
      const tRect = VW.getFootprintRect(signPos.x, signPos.z, 1);
      const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      const dy = signPos.y - pos.y;
      const heightTag = dy >= 3 ? '(高い所)' : (dy <= -3 ? '(低い所)' : '');
      if (!AE.state.inWater && sDist <= 1 && Math.abs(dy) <= stats.hRank) {
        visibleKeysSet.add('sign:tutorial');
        reachable.push(`${relDir}:文字が書かれた木の板(interactで読める)`);
      } else if (isTargetInVision(pos, eyeY, signPos, stats, 'sign')) {
        visibleKeysSet.add('sign:tutorial');
        pushDistant(`${relDir}(${formatDistantStepDistance(sDist)})${heightTag}:木の板`, sDist, 1);
      }
    }

    (typeof VW.getNatureObjects === 'function' ? VW.getNatureObjects() : []).forEach(obj => {
      if (!obj) return;
      const spec = VW.getNatureSpec ? VW.getNatureSpec(obj) : null;
      const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, obj.x, obj.z, 1);
      const tRect = VW.getFootprintRect(obj.x, obj.z, 1);
      const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      const dy = obj.y - pos.y;
      const heightTag = dy >= 3 ? '(高い所)' : (dy <= -3 ? '(低い所)' : '');
      const nKey = `nature:${obj.id}`;
      const isUnrecNat = (!isKindRecognized(`nature:${obj.typeId}`) && !isTargetRecognized(nKey));
      const unrecTag = isUnrecNat ? '(初見)' : '';
      const lbl = VW.formatNatureLabel(obj, true);
      const adj8 = !AE.state.inWater && Math.round(obj.y) === Math.round(pos.y)
        && Math.max(Math.abs(obj.x - pos.x), Math.abs(obj.z - pos.z)) === 1;

      if (adj8) {
        visibleKeysSet.add(nKey);
        let hint = 'interactで調べられる';
        if (obj.typeId === 'sakura_tree') {
          const bloomTag = isSakuraBloomingNow(obj)
            ? (isSakuraBloomRecoveredToday(obj) ? '満開の花(本日眺め済)・' : '満開の花・')
            : '';
          hint = `${bloomTag}interact/target:${lbl}で木を近くで眺める・target:周囲の地面で周囲1マスを調べる`;
        } else if (obj.typeId === 'hot_spring') {
          hint = isHotSpringUsedToday(obj)
            ? '湯気が立っている(本日温まり済)・interactでようすを確かめられる'
            : '湯気が立っている・interactで調べられる';
        } else if (spec && spec.harvest) {
          const stk = Math.max(0, Math.floor(Number(obj.stockCount) || 0));
          const hTag = (obj.h || 1) >= 2 ? `高さ${obj.h}・` : '';
          const fruitTag = stk > 0 ? `実が${stk}個見える・` : '実なし・';
          const tailTag = isNatureReachFailedKnownWithoutTool(obj, spec)
            ? 'そのままでは手が届かなかった'
            : 'interactで調べられる';
          hint = `${hTag}${fruitTag}${tailTag}`;
        } else if (spec && spec.observe) {
          const hTag = (obj.h || 1) >= 2 ? `高さ${obj.h}・` : '';
          hint = `${hTag}interactで幹を調べられる`;
        } else if (spec && spec.searchAround) {
          hint = 'interactで周囲1マスの地面を調べられる';
        }
        reachable.push(`${relDir}:${lbl}(${hint})${unrecTag}`);
        return;
      }

      if (!isTargetInVision(pos, eyeY, obj, stats, 'nature')) return;
      visibleKeysSet.add(nKey);
      const natPrio = isUnrecNat ? 0 : 1;
      if (isNatureWalkUnreachable(obj)) {
        // 事実のみ伝える（移動手段などのメタ情報は渡さない）
        pushDistant(`${relDir}(${formatDistantStepDistance(dist)})(空の高いところに浮かんでいる):${lbl}${unrecTag}`, dist, natPrio);
        return;
      }
      const sameHNote = (dist <= 1 && dy !== 0) ? '高さ違い・同高度へ移動が必要' : formatDistantStepDistance(dist);
      pushDistant(`${relDir}(${sameHNote})${heightTag}:${lbl}${unrecTag}`, dist, natPrio);
    });

    // AI建築物（自分で建てた建築物は最初から認識済み扱いのため(初見)は付けない）
    (typeof VW.getStructures === 'function' ? VW.getStructures() : []).forEach(st => {
      if (!st) return;
      const sKey = `structure:${st.id}`;
      const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, st.x, st.z, 1);
      const dy = st.y - pos.y;
      const tRect = VW.getFootprintRect(st.x, st.z, 1);
      const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      const lbl = formatStructureDisplayLabel(st, true);
      const heightTag = dy <= -2 ? '(下の方)' : (dy >= 2 ? '(上の方)' : '');

      if (!AE.state.inWater && dist <= 1 && dy === 0) {
        visibleKeysSet.add(sKey);
        if (st.buildState === 'building') {
          reachable.push(`${relDir}:${lbl}`);
        } else if (isStructureFunctional(st) && st.sleepTier >= 2) {
          reachable.push(`${relDir}:${lbl}(そばでsleep可)`);
        } else if (isStructureFunctional(st) && st.climbable) {
          const climbNote = (!AE.state.carriedChest && !VW.isSolid(st.x, st.y + 1, st.z)) ? '(よじ登り可)' : '';
          reachable.push(`${relDir}:${lbl}${climbNote}`);
        } else {
          reachable.push(`${relDir}:${lbl}`);
        }
        return;
      }

      if (!isTargetInVision(pos, eyeY, st, stats, 'structure')) return;
      visibleKeysSet.add(sKey);
      const sameHNote = (dist <= 1 && dy !== 0) ? '高さ違い・同高度へ移動が必要' : formatDistantStepDistance(dist);
      pushDistant(`${relDir}(${sameHNote})${heightTag}:${lbl}`, dist, 1);
    });

    const drops = [];
    const seenDrop = new Set();
    (VW.items || []).forEach(it => {
      if (!it || it.count <= 0) return;
      if (!isTargetInVision(pos, eyeY, it, stats, 'item')) return;
      const dist = getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1);
      const key = `${it.id}|${it.x},${it.y},${it.z}`;
      if (seenDrop.has(key)) return;
      seenDrop.add(key);
      visibleKeysSet.add(`item:${it.id}:${it.x},${it.y},${it.z}`);
      const tRect = VW.getFootprintRect(it.x, it.z, 1);
      const relDir = worldVecToRelativeDir(tRect.centerWX - selfRect.centerWX, tRect.centerWZ - selfRect.centerWZ, rotY);
      const lbl = formatItemName(it.id, true);
      const qtyTxt = it.count > 1 ? `×${it.count}` : '';
      const isUnrecItem = !isKindRecognized(`item:${it.id}`);
      const unrecTag = isUnrecItem ? '(初見)' : '';
      if (!AE.state.inWater && dist <= 1 && Math.abs(it.y - pos.y) <= stats.hRank + 1) {
        reachable.push(`${relDir}:${lbl}${qtyTxt}(pickupで拾える)${unrecTag}`);
      } else {
        pushDistant(`${relDir}(${formatDistantStepDistance(dist)}):落ちている${lbl}${qtyTxt}${unrecTag}`, dist, isUnrecItem ? 2 : 4);
      }
      drops.push(`${relDir}(${formatStepDistance(dist)}):${lbl}${qtyTxt}`);
    });

    const { minOff, maxOff } = VW.getFootprintBounds(stats.wRank);
    let looseNear = 0;
    for (let ox = minOff - 1; ox <= maxOff + 1; ox++) {
      for (let oz = minOff - 1; oz <= maxOff + 1; oz++) {
        const cx = pos.x + ox, cz = pos.z + oz;
        if (!VW.isLandXZ(cx, cz)) continue;
        for (let dy = -1; dy <= Math.max(1, stats.digReach); dy++) {
          if (VW.isLooseSoil(cx, pos.y + dy, cz)) looseNear++;
        }
      }
    }
    if (!AE.state.inWater && looseNear > 0) {
      reachable.push(`足元:崩れた[I3]土×${looseNear}(pickupで拾える)`);
      drops.unshift(`足元(目の前):崩れた[I3]土×${looseNear}`);
    }

    const adjLabels = [];
    HORIZ_REL_DIRS_8.forEach(rel => {
      const wd = relativeDirToWorldDir(rel, rotY);
      const tx = pos.x + wd.dx, tz = pos.z + wd.dz;
      const digSoilTag = canDigSoilInDirection(pos, wd.dx, wd.dz, 0) ? '(土)' : '';

      if (VW.isWaterfallXZ(tx, tz)) { adjLabels.push(`${rel}:滝`); return; }
      if (VW.isSeaXZ(tx, tz)) { adjLabels.push(`${rel}:海`); return; }

      const enterableBld = !AE.state.inWater ? VW.canEnterBuildingFrom(pos.x, pos.y, pos.z, tx, pos.y, tz) : null;
      if (enterableBld) {
        const bLbl = formatBldLabel(enterableBld, true, false);
        if (enterableBld.isVehicle) {
          adjLabels.push(`${rel}:${bLbl}(搭乗可)`);
        } else if (enterableBld.y > pos.y) {
          adjLabels.push(`${rel}:${bLbl}のドア(1段上・よじ登り可)${digSoilTag}`);
        } else {
          adjLabels.push(`${rel}:${bLbl}のドア`);
        }
        return;
      }

      if (VW.isSolid(tx, pos.y, tz)) {
        if (VW.isSignBlock && VW.isSignBlock(tx, pos.y, tz)) { adjLabels.push(`${rel}:文字の板`); return; }
        if (VW.isNatureBlock && VW.isNatureBlock(tx, pos.y, tz)) {
          const nObj = VW.getNatureObjectAt ? VW.getNatureObjectAt(tx, pos.y, tz) : null;
          adjLabels.push(`${rel}:${nObj ? VW.formatNatureLabel(nObj, true) : '自然物'}`);
          return;
        }
        if (VW.isStructureBlock && VW.isStructureBlock(tx, pos.y, tz)) {
          const stObj = VW.getStructureAt ? VW.getStructureAt(tx, pos.y, tz) : null;
          const stLbl = stObj ? formatStructureDisplayLabel(stObj, true) : 'めじるし';
          const climbTag = (isStructureFunctional(stObj) && stObj.climbable && !AE.state.carriedChest && !VW.isSolid(tx, pos.y + 1, tz)) ? '(よじ登り可)' : '';
          adjLabels.push(`${rel}:${stLbl}${climbTag}`);
          return;
        }
        if (VW.isChestBlock && VW.isChestBlock(tx, pos.y, tz)) {
          const ch = VW.getChestAt(tx, pos.y, tz);
          if (ch && isChestVisibleExposed(ch)) {
            const climbTag = (!AE.state.carriedChest && !VW.isSolid(tx, pos.y + 1, tz)) ? '(よじ登り可)' : '';
            adjLabels.push(`${rel}:${formatChestLabel(ch, true)}${climbTag}`);
            return;
          }
        }
        if (VW.isBuilding(tx, pos.y, tz)) {
          const bld = VW.getBuildingAt(tx, pos.y, tz);
          adjLabels.push(`${rel}:${bld ? formatBldLabel(bld, true, false) : '建物'}の壁`);
          return;
        }
        if (VW.isSpringBlock(tx, pos.y, tz)) { adjLabels.push(`${rel}:湧き水`); return; }
        const hDiff = measureWallHeightAbove(tx, pos.y, tz);
        adjLabels.push(`${rel}:段差+${hDiff}${digSoilTag}`);
        return;
      }

      const floorY = VW.findFloorBelowCell(tx, pos.y, tz);
      if (floorY < VW.CONST.MIN_Y) {
        adjLabels.push(`${rel}:底の見えない穴`);
        return;
      }
      const diff = floorY - pos.y;
      if (VW.isBuilding(tx, floorY - 1, tz)) {
        const bld = VW.getBuildingAt(tx, floorY - 1, tz);
        adjLabels.push(`${rel}:${bld ? formatBldLabel(bld, true, false) : '建物'}の屋根(${diff})`);
        return;
      }
      if (VW.isChestBlock && VW.isChestBlock(tx, floorY - 1, tz)) {
        const ch = VW.getChestAt(tx, floorY - 1, tz);
        if (ch && isChestVisibleExposed(ch)) {
          adjLabels.push(`${rel}:${formatChestLabel(ch, true)}の上(${diff})`);
          return;
        }
      }
      if (VW.isSpringBlock(tx, floorY - 1, tz)) { adjLabels.push(`${rel}:湧き水(段差${diff})`); return; }
      if (diff === 0) adjLabels.push(`${rel}:平ら${digSoilTag}`);
      else if (diff > 0) adjLabels.push(`${rel}:段差+${diff}${digSoilTag}`);
      else adjLabels.push(`${rel}:低い(${diff})`);
    });

    if (AE.state.inWater) {
      const upTxt = (AE.state.diveDepth || 0) > 0 ? '水中(上に水面)' : '空';
      adjLabels.push(`上:${upTxt}`, '下:海の中');
    } else {
      const upChest = getOverheadChest(pos);
      const downChest = getStandingOnChest(pos);
      const underBld = VW.getBuildingAt ? VW.getBuildingAt(pos.x, pos.y - 1, pos.z) : null;
      const clear = VW.getCeilingClearance(pos.x, pos.y, pos.z, stats.wRank);
      const upTxt = upChest
        ? `${formatChestLabel(upChest, true)}(真下からは操作不可)`
        : (clear >= 8 ? '空' : (clear <= stats.bodyHeight ? 'すぐ上に天井' : `上に天井(${clear})`));
      const underTxt = downChest
        ? `${formatChestLabel(downChest, true)}の上(開閉や出し入れは周囲8方向へ降りてから)`
        : (underBld ? `${formatBldLabel(underBld, true, false)}の屋根(上からは使えない)` : '地面');
      adjLabels.push(`上:${upTxt}`, `下:${underTxt}`);
    }

    CARDINAL_REL_DIRS_4.forEach(rel => {
      const wd = relativeDirToWorldDir(rel, rotY);
      adjLabels.push(`${rel}上:${describeOutdoorSlantAdjCell(pos, wd, 1)}`);
    });
    CARDINAL_REL_DIRS_4.forEach(rel => {
      const wd = relativeDirToWorldDir(rel, rotY);
      adjLabels.push(`${rel}下:${describeOutdoorSlantAdjCell(pos, wd, -1)}`);
    });

    const seaVisionRange = getEffectiveVisionRange('sea');
    if (!AE.state.inWater) {
      const seaDirs = [];
      let seaMinDist = seaVisionRange;
      ['前', '右', '左', '後'].forEach(rel => {
        const wd = relativeDirToWorldDir(rel, rotY);
        for (let d = 2; d <= seaVisionRange; d += 2) {
          const sx = pos.x + wd.dx * d, sz = pos.z + wd.dz * d;
          if (VW.isSeaXZ(sx, sz)) {
            if (isTargetInVision(pos, eyeY, { x: sx, y: VW.CONST.SEA_SURFACE_Y + 1, z: sz }, stats, 'sea')) {
              seaDirs.push(rel);
              if (d < seaMinDist) seaMinDist = d;
            }
            break;
          }
          if (!VW.isLandXZ(sx, sz)) break;
        }
      });
      if (seaDirs.length) pushDistant(`${seaDirs.join('・')}の先:海`, seaMinDist, 3);
    } else {
      const landDirs = [];
      HORIZ_REL_DIRS_8.forEach(rel => {
        const wd = relativeDirToWorldDir(rel, rotY);
        for (let d = 1; d <= seaVisionRange; d++) {
          const sx = pos.x + wd.dx * d, sz = pos.z + wd.dz * d;
          if (VW.isLandXZ(sx, sz)) {
            landDirs.push({ text: d <= 1 ? `${rel}(目の前):島の岸` : `${rel}の先:島の岸`, dist: d });
            break;
          }
        }
      });
      landDirs.slice(0, 3).forEach(ld => pushDistant(ld.text, ld.dist, 3));
    }

    // Step 11-2：動く住人・生き物の視界描写（ネタバレゼロ：見た目と行動の自然な日本語のみ）
    if (VW && typeof VW.getEntities === 'function') {
      const entList = VW.getEntities();
      for (let ei = 0; ei < entList.length; ei++) {
        const ent = entList[ei];
        if (!ent) continue;
        const dXZ = Math.max(Math.abs(ent.x - pos.x), Math.abs(ent.z - pos.z));
        const dyEnt = ent.y - pos.y;
        const eRect = VW.getFootprintRect(ent.x, ent.z, 1);
        const relEnt = worldVecToRelativeDir(eRect.centerWX - selfRect.centerWX, eRect.centerWZ - selfRect.centerWZ, rotY);
        const eLbl = (typeof VW.formatEntityLabel === 'function') ? VW.formatEntityLabel(ent, true) : (ent.name || 'いきもの');
        const stateDesc = describeEntityStateForVision(ent);
        if (dXZ <= 1 && Math.abs(dyEnt) <= 1) {
          markEntityDiscovered(ent);
          const heightNote = dyEnt === 0 ? '' : (dyEnt > 0 ? '・少し上' : '・少し下');
          reachable.push(`${relEnt}(隣${heightNote}):${eLbl}（${stateDesc}）`);
        } else if (isTargetInVision(pos, eyeY, { x: ent.x, y: ent.y, z: ent.z }, stats, 'entity')) {
          const wasDiscovered = Boolean(ent.discovered);
          markEntityDiscovered(ent);
          const distLabel = dXZ <= 4 ? '近く' : `${dXZ}歩ほど先`;
          pushDistant(`${relEnt}(${distLabel}):${eLbl}（${stateDesc}）`, dXZ, wasDiscovered ? 2 : 1);
        }
      }
    }

    distantEntries.sort((a, b) => (a.priority - b.priority) || (a.dist - b.dist) || (a.seq - b.seq));
    const rSlice = reachable.slice(0, 6);
    const dSlice = distantEntries.slice(0, VISION_RANGE.distantLimit).map(e => e.text);
    const memoryPlaces = buildMemoryPlacesSummary(pos, stats, rotY, false, null, visibleKeysSet);
    return {
      reachable: rSlice,
      distant: dSlice,
      visible: [...rSlice, ...dSlice].slice(0, VISION_RANGE.distantLimit),
      memoryPlaces,
      adjacentText: adjLabels.join(' / '),
      drops: drops.slice(0, 6)
    };
  }

  // ==========================================================================
  // 【移動ロジック共通コア（歩行・気球26方向・ルート探索・可視化すべて1本化）】
  // ==========================================================================
  function checkMidAirBlockAt(tx, tz, probeY) {
    const VW = window.VoxelWorld;
    const yCheck = Math.floor(probeY);
    if (!VW.isLandXZ(tx, tz)) return false;
    return VW.isSolid(tx, yCheck, tz);
  }

  function isNaturalSpringBlockAt(x, y, z) {
    const VW = window.VoxelWorld;
    if (!VW) return false;
    return Boolean(
      typeof VW.isSpringBlock === 'function' && VW.isSpringBlock(x, y, z)
      && typeof VW.isNaturalSpringAt === 'function' && VW.isNaturalSpringAt(x, y, z)
    );
  }

  function isSingleCornerCellBlocked(cx, cz, curY, destY) {
    const VW = window.VoxelWorld;
    if (VW.isWaterfallXZ(cx, cz)) return true;
    if (!VW.isLandXZ(cx, cz)) return false;
    const topY = Math.max(curY, destY);

    if (VW.isBuilding(cx, curY, cz) || VW.isBuilding(cx, destY, cz)) return true;
    if (VW.isChestBlock && (VW.isChestBlock(cx, curY, cz) || VW.isChestBlock(cx, destY, cz))) return true;
    if (VW.isSignBlock && (VW.isSignBlock(cx, curY, cz) || VW.isSignBlock(cx, destY, cz))) return true;
    if (VW.isNatureBlock && (VW.isNatureBlock(cx, curY, cz) || VW.isNatureBlock(cx, destY, cz))) return true;
    if (isNaturalSpringBlockAt(cx, curY, cz) || isNaturalSpringBlockAt(cx, destY, cz)) return true;

    if (destY <= curY) return VW.isSolid(cx, curY, cz);
    return VW.isSolid(cx, topY, cz);
  }

  function analyzeDiagonalCorners(curX, curZ, nextX, nextZ, curY, destY) {
    if (curX === nextX || curZ === nextZ) {
      return { blocked: false, dodgeCell: null };
    }
    const c1 = { x: nextX, z: curZ };
    const c2 = { x: curX,  z: nextZ };
    const b1 = isSingleCornerCellBlocked(c1.x, c1.z, curY, destY);
    const b2 = isSingleCornerCellBlocked(c2.x, c2.z, curY, destY);

    if (b1 && b2) return { blocked: true, dodgeCell: null };
    if (b1 && !b2) return { blocked: false, dodgeCell: c2 };
    if (!b1 && b2) return { blocked: false, dodgeCell: c1 };
    return { blocked: false, dodgeCell: null };
  }

  function isDiagonalCornerBlocked(curX, curZ, nextX, nextZ, curY, destY) {
    return analyzeDiagonalCorners(curX, curZ, nextX, nextZ, curY, destY).blocked;
  }

  function isTurnEndingStep(ev, arcUsed = false) {
    if (!ev) return true;
    if (arcUsed || ev.enterBuilding || ev.exitBuilding || ev.voidClearFall || ev.waterfallGameOver) return true;
    return ['scramble_climb', 'enter_building', 'exit_building', 'enter_water', 'high_drop', 'arc_fall', 'land_from_water'].includes(ev.stepKind);
  }

  function resolveStepBudget(curSteps, maxSteps, stepRes, allowArcOverflow = false) {
    const remaining = maxSteps - curSteps;
    if (remaining <= 0 || !stepRes || !stepRes.ok) {
      return { ok: false, cost: 0, turnEnds: true };
    }
    const baseHoriz = Math.max(1, Number(stepRes.horizSteps) || 1);
    if (allowArcOverflow && stepRes.arcUsed) {
      return { ok: true, cost: baseHoriz, turnEnds: true };
    }
    if (baseHoriz > remaining) {
      return { ok: false, cost: 0, turnEnds: true };
    }
    return { ok: true, cost: baseHoriz, turnEnds: Boolean(stepRes.turnEnds) };
  }

  function computeStepRawDamage(ev, stats) {
    if (!ev) return 0;
    if (ev.splash) return computeWaterFallDamageRaw(-(ev.diffSub || 0), stats);
    if (ev.stepKind === 'high_drop' || ev.stepKind === 'arc_fall') {
      return computeFallDamageRaw(-(ev.diffSub || 0), stats);
    }
    return 0;
  }

  function classifyFallTierByRawDamage(rawDamage) {
    const dmg = Math.max(0, Math.round(Number(rawDamage) || 0));
    if (dmg === 0) return 'green';
    if (dmg <= 80) return 'yellow';
    return 'red';
  }

  function isBalloonCellFreeWithBottom(x, y, z) {
    const VW = window.VoxelWorld;
    if (!VW) return false;
    if (!VW.inBounds(x, y, z) || VW.isSolid(x, y, z)) return false;
    if (!VW.inBounds(x, y - 1, z) || VW.isSolid(x, y - 1, z)) return false;
    if (hasDroppedItemAt(x, y - 1, z)) return false;
    return true;
  }

  function canBalloonMoveStep(cx, cy, cz, dx, dy, dz) {
    const VW = window.VoxelWorld;
    if (!VW) return { ok: false, reason: '空間データなし' };
    const nx = cx + dx, ny = cy + dy, nz = cz + dz;
    if (!VW.inBounds(nx, ny, nz)) {
      return { ok: false, reason: '第1層エリアの端のためこれ以上進めなかった' };
    }
    if (VW.isSolid(nx, ny, nz)) {
      return { ok: false, reason: '先に壁や障害物があって進めなかった' };
    }

    if (dy === 0 && (dx !== 0 || dz !== 0)) {
      const curBottomFree = VW.inBounds(cx, cy - 1, cz) && !VW.isSolid(cx, cy - 1, cz) && !hasDroppedItemAt(cx, cy - 1, cz);
      if (!curBottomFree) {
        return { ok: false, grounded: true, reason: '地面に接地しているため水平移動できなかった（先に上や斜め上へ浮上するか、側面から降りる必要がある）' };
      }
      if (!isBalloonCellFreeWithBottom(nx, ny, nz)) {
        return { ok: false, lowClearance: true, reason: '移動先の底面下に空き空間が1マス分なく進めなかった' };
      }
      if (dx !== 0 && dz !== 0) {
        const s1Ok = isBalloonCellFreeWithBottom(nx, ny, cz);
        const s2Ok = isBalloonCellFreeWithBottom(cx, ny, nz);
        if (!s1Ok && !s2Ok) {
          return { ok: false, reason: '両わきまたは底面下の空き空間が足りず斜めには進めなかった' };
        }
      }
      return { ok: true, nx, ny, nz, willLand: false };
    }

    if (dy > 0 && (dx !== 0 || dz !== 0)) {
      if (!VW.inBounds(cx, cy + 1, cz) || VW.isSolid(cx, cy + 1, cz)) {
        return { ok: false, reason: '頭上が塞がっていて斜め上へ浮上できなかった' };
      }
      if (!isBalloonCellFreeWithBottom(nx, ny, nz)) {
        return { ok: false, lowClearance: true, reason: '斜め上の移動先または底面下の空き空間が1マス分なく進めなかった' };
      }
      if (dx !== 0 && dz !== 0) {
        const s1Ok = isBalloonCellFreeWithBottom(nx, ny, cz);
        const s2Ok = isBalloonCellFreeWithBottom(cx, ny, nz);
        if (!s1Ok && !s2Ok) {
          return { ok: false, reason: '両わきまたは底面下の空き空間が足りず斜め上へ進めなかった' };
        }
      }
      return { ok: true, nx, ny, nz, willLand: false };
    }

    if (dy < 0 && (dx !== 0 || dz !== 0)) {
      const curBottomFree = VW.inBounds(cx, cy - 1, cz) && !VW.isSolid(cx, cy - 1, cz);
      if (!curBottomFree) {
        return { ok: false, grounded: true, reason: 'すでに接地しているため斜め下へは進めなかった' };
      }
      if (!VW.inBounds(nx, cy, nz) || VW.isSolid(nx, cy, nz)) {
        return { ok: false, reason: '前方に障害物があって斜め下へ降下できなかった' };
      }
      if (dx !== 0 && dz !== 0) {
        const s1Ok = VW.inBounds(nx, cy, cz) && !VW.isSolid(nx, cy, cz);
        const s2Ok = VW.inBounds(cx, cy, nz) && !VW.isSolid(cx, cy, nz);
        if (!s1Ok && !s2Ok) {
          return { ok: false, reason: '両わきが塞がっていて斜め下へ降下できなかった' };
        }
      }
      if (hasDroppedItemAt(nx, ny, nz)) {
        return { ok: false, landingBlocked: true, reason: '落ち物の上には着陸できなかった' };
      }
      const willLand = !VW.inBounds(nx, ny - 1, nz) || VW.isSolid(nx, ny - 1, nz);
      if (willLand) {
        if (typeof VW.isBalloonLandingForbidden === 'function' && VW.isBalloonLandingForbidden(nx, ny, nz, 'balloon')) {
          return {
            ok: false,
            landingBlocked: true,
            reason: '建物や宝箱の周囲1マスには着陸できなかった（1マス以上間を空けて着陸する必要がある）'
          };
        }
        return { ok: true, nx, ny, nz, willLand: true };
      }
      if (hasDroppedItemAt(nx, ny - 1, nz)) {
        return { ok: false, lowClearance: true, reason: '下に落ち物があり底面下の空き空間が足りず進めなかった' };
      }
      return { ok: true, nx, ny, nz, willLand: false };
    }

    if (dy < 0) {
      if (hasDroppedItemAt(nx, ny, nz)) {
        return { ok: false, landingBlocked: true, reason: '落ち物の上には着陸できなかった' };
      }
      const willLand = !VW.inBounds(nx, ny - 1, nz) || VW.isSolid(nx, ny - 1, nz);
      if (willLand && typeof VW.isBalloonLandingForbidden === 'function' && VW.isBalloonLandingForbidden(nx, ny, nz, 'balloon')) {
        return {
          ok: false,
          landingBlocked: true,
          reason: '建物や宝箱の周囲1マスには着陸できなかった（1マス以上間を空けて着陸する必要がある）'
        };
      }
      return { ok: true, nx, ny, nz, willLand };
    }

    return { ok: true, nx, ny, nz, willLand: false };
  }

  function evaluateStepTarget(curX, curZ, nextX, nextZ, curY, curPosture, stats, extraClimb = 0, simInWater = null) {
    const VW = window.VoxelWorld;
    const inWaterNow = (simInWater !== null) ? Boolean(simInWater) : Boolean(AE.state.inWater);
    const carryingChest = Boolean(AE.state.carriedChest);
    const isDiagonal = (curX !== nextX && curZ !== nextZ);

    const curInsideBld = !inWaterNow ? VW.getBuildingAt(curX, curY, curZ) : null;
    if (curInsideBld) {
      const exitCheck = canExitBuildingStep(curX, curY, curZ, nextX, nextZ);
      if (!exitCheck.ok) {
        const bName = getBuildingDisplayInfo(curInsideBld).name;
        if (exitCheck.midAirExitBlocked) {
          return {
            ok: false,
            reason: '空中からは気球を降りられなかった（着陸するか同じ高さの足場がある側面から降りる必要がある）'
          };
        }
        return {
          ok: false,
          reason: exitCheck.blockedOuter
            ? '出口の外側に障害物があって出られなかった'
            : `${bName}の壁にぶつかって外へ出られなかった（正面の出口方向へ出る必要がある）`
        };
      }
      if (VW.isSeaXZ(nextX, nextZ)) {
        if (carryingChest) {
          return { ok: false, reason: '宝箱を抱えたまま海には出られなかった' };
        }
        const seaY = VW.CONST.SEA_SURFACE_Y;
        const diffSub = seaY - curY;
        return {
          ok: true, enterWater: true, enterSpring: false, onBuilding: false,
          enterBuilding: null, exitBuilding: curInsideBld, dodgeCell: null,
          destY: seaY, nextPosture: 'swim', diffSub,
          stepKind: 'enter_water', splash: diffSub < 0
        };
      }
      const exitFloorY = VW.findFloorBelowCell(nextX, curY, nextZ);
      if (exitFloorY < VW.CONST.MIN_Y) {
        const clearY = (VW.CONST.VOID_Y || -26) - 6;
        return {
          ok: true, voidClearFall: true, enterWater: false, enterSpring: false, onBuilding: false,
          enterBuilding: null, exitBuilding: curInsideBld, dodgeCell: null,
          destY: clearY, nextPosture: 'fall', diffSub: clearY - curY,
          stepKind: 'void_clear_fall', splash: false
        };
      }
      const diffSub = exitFloorY - curY;
      const stepKind = (diffSub < -stats.safeDropH) ? 'high_drop' : (diffSub < 0 ? 'safe_drop' : 'exit_building');
      return {
        ok: true, enterWater: false, enterSpring: false, onBuilding: VW.isOnBuildingRoof(nextX, exitFloorY, nextZ, stats.wRank),
        enterBuilding: null, exitBuilding: curInsideBld, dodgeCell: null,
        destY: exitFloorY, nextPosture: 'stand', diffSub,
        stepKind, splash: false
      };
    }

    if (VW.isWaterfallXZ(nextX, nextZ)) {
      return { ok: false, reason: '強い水流に押し戻されて進めなかった' };
    }

    if (VW.isSeaXZ(nextX, nextZ)) {
      if (carryingChest) {
        return { ok: false, reason: '宝箱を抱えたまま海には入れなかった（先に地面へ下ろす必要がある）' };
      }
      const seaY = VW.CONST.SEA_SURFACE_Y - (inWaterNow ? (AE.state.diveDepth || 0) : 0);
      const diagInfo = isDiagonal ? analyzeDiagonalCorners(curX, curZ, nextX, nextZ, curY, seaY) : { blocked: false, dodgeCell: null };
      if (diagInfo.blocked) {
        return { ok: false, reason: '両わきが塞がっていて斜めには進めなかった' };
      }
      const diffSub = seaY - curY;
      const enteringSea = !inWaterNow;
      return {
        ok: true, enterWater: true, enterSpring: false, onBuilding: false,
        enterBuilding: null, exitBuilding: null, dodgeCell: diagInfo.dodgeCell,
        destY: seaY,
        nextPosture: (inWaterNow && (AE.state.diveDepth || 0) > 0) ? 'dive' : 'swim',
        diffSub,
        stepKind: enteringSea ? 'enter_water' : 'swim',
        splash: enteringSea && (diffSub < 0)
      };
    }

    const enterBld = !inWaterNow ? VW.canEnterBuildingFrom(curX, curY, curZ, nextX, curY, nextZ) : null;
    if (enterBld) {
      const bName = getBuildingDisplayInfo(enterBld).name;
      const bldY = Number.isFinite(enterBld.y) ? enterBld.y : (enterBld.baseY || 0);
      if (carryingChest) {
        if (enterBld.id !== 'storage') {
          return { ok: false, reason: `宝箱を抱えたまま${bName}には入れなかった（抱えて入れるのは[F2]保管庫のみ）` };
        }
        if (bldY > curY) {
          return { ok: false, reason: '宝箱を抱えているため1段上の保管庫入口へ登れなかった' };
        }
      }
      if (isDiagonal && enterBld.boardFaces === 'horiz8') {
        const b1 = VW.isSolid(nextX, curY, curZ);
        const b2 = VW.isSolid(curX, curY, nextZ);
        if (b1 && b2) {
          return { ok: false, reason: '両わきが塞がっていて斜めから気球に乗れなかった' };
        }
      }
      return {
        ok: true, enterWater: false, enterSpring: false, onBuilding: false,
        enterBuilding: enterBld, exitBuilding: null, dodgeCell: null,
        destY: bldY, nextPosture: 'stand', diffSub: bldY - curY,
        stepKind: 'enter_building', splash: false
      };
    }

    const maxClimbUp = carryingChest ? 0 : (((curPosture === 'crawl') ? 1 : stats.climbMax) + extraClimb);

    if (VW.isSignBlock && VW.isSignBlock(nextX, curY, nextZ)) return { ok: false, reason: '目の前に木の板が立っていて進めなかった（interactで読める）' };
    if (VW.isNatureBlock && VW.isNatureBlock(nextX, curY, nextZ)) {
      const nObj = VW.getNatureObjectAt ? VW.getNatureObjectAt(nextX, curY, nextZ) : null;
      const nLbl = nObj ? VW.formatNatureLabel(nObj, true) : '自然物';
      return { ok: false, reason: `目の前に${nLbl}があって進めなかった（interactで調べられる）` };
    }
    if (VW.isStructureBlock && VW.isStructureBlock(nextX, curY, nextZ)) {
      const stObj = VW.getStructureAt ? VW.getStructureAt(nextX, curY, nextZ) : null;
      const stLbl = stObj ? VW.formatStructureLabel(stObj, true) : 'めじるし';
      if (!isStructureFunctional(stObj) || !stObj.climbable) {
        return { ok: false, reason: `目の前に${stLbl}があって進めなかった` };
      }
      if (carryingChest) {
        return { ok: false, reason: `宝箱を抱えたまま${stLbl}には登れなかった` };
      }
      if (maxClimbUp < 1 || VW.isSolid(nextX, curY + 1, nextZ)) {
        return { ok: false, reason: `目の前に${stLbl}があって登れなかった` };
      }
    }
    if (isNaturalSpringBlockAt(nextX, curY, nextZ)) {
      return { ok: false, reason: '目の前に湧き水があって進めなかった' };
    }
    if (typeof VW.getEntityAt === 'function') {
      const entFront = VW.getEntityAt(nextX, curY, nextZ);
      if (entFront) {
        const eLbl = (typeof VW.formatEntityLabel === 'function') ? VW.formatEntityLabel(entFront, true) : (entFront.name || 'いきもの');
        return { ok: false, reason: `目の前に${eLbl}がいて進めなかった` };
      }
    }
    if (VW.isBuilding(nextX, curY, nextZ)) {
      const bld = VW.getBuildingAt(nextX, curY, nextZ);
      const bName = bld ? getBuildingDisplayInfo(bld).name : '建物';
      return {
        ok: false,
        reason: (bld && bld.isVehicle)
          ? `${bName}は同じ高さの側面8方向からのみ搭乗できる`
          : `${bName}の壁にぶつかって進めなかった（ドアのある面からなら入れる）`
      };
    }

    if (VW.isChestBlock && VW.isChestBlock(nextX, curY, nextZ)) {
      if (carryingChest) {
        return { ok: false, reason: '宝箱を抱えたまま目の前の宝箱には登れなかった' };
      }
      if (maxClimbUp < 1 || VW.isSolid(nextX, curY + 1, nextZ)) {
        const ch = VW.getChestAt(nextX, curY, nextZ);
        const loot = getChestLootList(ch);
        if (ch && ch.opened) {
          return { ok: false, reason: loot.length > 0 ? '目の前に開いた宝箱があって進めなかった（中身はpickupで取れる）' : '目の前に空の宝箱があって進めなかった' };
        }
        return { ok: false, reason: '目の前に宝箱があって進めなかった（interactで開けて中身を見られる）' };
      }
    }

    let openY = null;
    for (let up = 0; up <= maxClimbUp; up++) {
      const yTest = curY + up;
      if (!VW.isSolid(nextX, yTest, nextZ)) { openY = yTest; break; }
    }
    if (openY === null) {
      return {
        ok: false,
        reason: carryingChest
          ? '宝箱を抱えているため段差を登れなかった（平らな道か下り段差のみ進める）'
          : (inWaterNow
            ? '岸の段差が高くて上がれなかった（土をdigで削って低くすると上がれる）'
            : (curPosture === 'crawl' ? 'しゃがみ姿勢では高くて登れなかった' : '段差が高くて登れなかった'))
      };
    }

    if (openY > curY && VW.isBuilding(nextX, openY - 1, nextZ)) {
      const bld = VW.getBuildingAt(nextX, openY - 1, nextZ);
      const bName = bld ? getBuildingDisplayInfo(bld).name : '建物';
      return { ok: false, reason: `${bName}の壁にぶつかって登れなかった` };
    }
    if (openY > curY && VW.isSignBlock && VW.isSignBlock(nextX, openY - 1, nextZ)) return { ok: false, reason: '目の前に木の板があって登れなかった' };
    if (openY > curY && VW.isNatureBlock && VW.isNatureBlock(nextX, openY - 1, nextZ)) {
      const nObj = VW.getNatureObjectAt ? VW.getNatureObjectAt(nextX, openY - 1, nextZ) : null;
      const nLbl = nObj ? VW.formatNatureLabel(nObj, true) : '自然物';
      return { ok: false, reason: `目の前に${nLbl}があって登れなかった` };
    }
    if (openY > curY && VW.isStructureBlock && VW.isStructureBlock(nextX, openY - 1, nextZ)) {
      const stObj = VW.getStructureAt ? VW.getStructureAt(nextX, openY - 1, nextZ) : null;
      if (!isStructureFunctional(stObj) || !stObj.climbable) {
        const stLbl = stObj ? VW.formatStructureLabel(stObj, true) : 'めじるし';
        return { ok: false, reason: `目の前に${stLbl}があって登れなかった` };
      }
    }
    if (openY > curY && isNaturalSpringBlockAt(nextX, openY - 1, nextZ)) {
      return { ok: false, reason: '目の前に湧き水があって登れなかった' };
    }

    const destY = (openY === curY) ? VW.findFloorBelowCell(nextX, curY, nextZ) : openY;

    if (destY < VW.CONST.MIN_Y) {
      const diagVoid = isDiagonal ? analyzeDiagonalCorners(curX, curZ, nextX, nextZ, curY, curY) : { blocked: false, dodgeCell: null };
      if (diagVoid.blocked) {
        return { ok: false, reason: '両わきが塞がっていて斜めには進めなかった' };
      }
      const clearY = (VW.CONST.VOID_Y || -26) - 6;
      return {
        ok: true, voidClearFall: true, enterWater: false, enterSpring: false, onBuilding: false,
        enterBuilding: null, exitBuilding: null, dodgeCell: diagVoid.dodgeCell,
        destY: clearY, nextPosture: 'fall', diffSub: clearY - curY,
        stepKind: 'void_clear_fall', splash: false
      };
    }
    if (VW.isNatureBlock && VW.isNatureBlock(nextX, destY - 1, nextZ)) {
      const nObj = VW.getNatureObjectAt ? VW.getNatureObjectAt(nextX, destY - 1, nextZ) : null;
      const nLbl = nObj ? VW.formatNatureLabel(nObj, true) : '自然物';
      return { ok: false, reason: `${nLbl}の上には乗れなかった` };
    }
    if (VW.isStructureBlock && VW.isStructureBlock(nextX, destY - 1, nextZ)) {
      const stObj = VW.getStructureAt ? VW.getStructureAt(nextX, destY - 1, nextZ) : null;
      if (!isStructureFunctional(stObj) || !stObj.climbable) {
        const stLbl = stObj ? VW.formatStructureLabel(stObj, true) : 'めじるし';
        return { ok: false, reason: `${stLbl}の上には乗れなかった` };
      }
    }
    if (isNaturalSpringBlockAt(nextX, destY - 1, nextZ)) {
      return { ok: false, reason: '湧き水の上には乗れなかった' };
    }
    if (typeof VW.getEntityAt === 'function') {
      const entLand = VW.getEntityAt(nextX, destY, nextZ) || VW.getEntityAt(nextX, destY - 1, nextZ);
      if (entLand) {
        const eLbl = (typeof VW.formatEntityLabel === 'function') ? VW.formatEntityLabel(entLand, true) : (entLand.name || 'いきもの');
        return { ok: false, reason: `${eLbl}がいる場所には乗れなかった` };
      }
    }

    const diffSub = destY - curY;
    if (diffSub > maxClimbUp) {
      return {
        ok: false,
        reason: carryingChest ? '宝箱を抱えているため段差を登れなかった' : '段差が急すぎて登れなかった'
      };
    }

    const diagInfo = isDiagonal ? analyzeDiagonalCorners(curX, curZ, nextX, nextZ, curY, destY) : { blocked: false, dodgeCell: null };
    if (diagInfo.blocked) {
      return { ok: false, reason: '両わきが塞がっていて斜めには進めなかった' };
    }

    const clearance = VW.getCeilingClearance(nextX, destY, nextZ, stats.wRank);
    let nextPosture = (curPosture === 'swim' || curPosture === 'dive' || curPosture === 'sit') ? 'stand' : curPosture;
    if (nextPosture === 'stand' && clearance < stats.standH) {
      if (!carryingChest && clearance >= stats.crawlH) nextPosture = 'crawl';
      else return { ok: false, reason: carryingChest ? '宝箱を抱えたままでは狭い隙間に入れなかった' : '隙間が狭すぎて入れなかった' };
    } else if (nextPosture === 'crawl' && clearance < stats.crawlH) {
      return { ok: false, reason: '隙間が狭すぎて入れなかった' };
    }

    const onBuilding = VW.isOnBuildingRoof(nextX, destY, nextZ, stats.wRank);
    let stepKind = 'flat';
    if (inWaterNow) stepKind = 'land_from_water';
    else if (diffSub > 0) stepKind = (diffSub <= stats.stairMax) ? 'stairs_up' : 'scramble_climb';
    else if (diffSub < 0) stepKind = ((-diffSub) <= stats.safeDropH) ? 'safe_drop' : 'high_drop';

    return {
      ok: true, enterWater: false, enterSpring: false, onBuilding,
      enterBuilding: null, exitBuilding: null, dodgeCell: diagInfo.dodgeCell,
      destY, nextPosture, diffSub, stepKind, splash: false
    };
  }

  function resolveArcFallLanding(startX, startZ, startY, dx, dz, firstEv, curPosture, stats) {
    const VW = window.VoxelWorld;
    const firstDrop = Math.max(3, startY - firstEv.destY);
    const maxHoriz = computeArcHorizontalDist(firstDrop, stats);
    const rotY = snapRotTo8Dir(Math.atan2(dx, dz));

    let best = {
      x: startX + dx, z: startZ + dz, destY: firstEv.destY,
      enterWater: Boolean(firstEv.enterWater), enterSpring: false, onBuilding: Boolean(firstEv.onBuilding),
      nextPosture: firstEv.nextPosture, diffSub: firstEv.destY - startY,
      horizSteps: 1, waterfallGameOver: false,
      voidClearFall: Boolean(firstEv.voidClearFall)
    };

    if (best.voidClearFall || maxHoriz <= 1) return finalizeArcResult(best, startY, stats, rotY);

    for (let step = 2; step <= maxHoriz; step++) {
      const tx = startX + dx * step, tz = startZ + dz * step;
      const tPrev = (step - 1) / maxHoriz, tCur = step / maxHoriz;
      const prevArcY = startY - firstDrop * (tPrev * tPrev);
      const curArcY = startY - firstDrop * (tCur * tCur);

      if (VW.isWaterfallXZ(tx, tz)) break;
      if (VW.isSeaXZ(tx, tz)) {
        if (AE.state.carriedChest) break;
        const seaY = VW.CONST.SEA_SURFACE_Y;
        best = { x: tx, z: tz, destY: seaY, enterWater: true, enterSpring: false, onBuilding: false, nextPosture: 'swim', diffSub: seaY - startY, horizSteps: step, waterfallGameOver: false, voidClearFall: false };
        if (curArcY <= seaY) break;
        continue;
      }
      if (checkMidAirBlockAt(tx, tz, prevArcY)) break;

      const landY = VW.findFootprintFloorBelow(tx, Math.ceil(prevArcY) + 1, tz, stats.wRank);
      if (landY < VW.CONST.MIN_Y) {
        const clearY = (VW.CONST.VOID_Y || -26) - 6;
        best = { x: tx, z: tz, destY: clearY, enterWater: false, enterSpring: false, onBuilding: false, nextPosture: 'fall', diffSub: clearY - startY, horizSteps: step, waterfallGameOver: false, voidClearFall: true };
        break;
      }
      if (VW.isNatureBlock && VW.isNatureBlock(tx, landY - 1, tz)) break;
      if (VW.isStructureBlock && VW.isStructureBlock(tx, landY - 1, tz)) {
        const stLand = VW.getStructureAt ? VW.getStructureAt(tx, landY - 1, tz) : null;
        if (!isStructureFunctional(stLand) || !stLand.climbable) break;
      }
      if (isNaturalSpringBlockAt(tx, landY - 1, tz)) break;
      if (typeof VW.getEntityAt === 'function' && (VW.getEntityAt(tx, landY, tz) || VW.getEntityAt(tx, landY - 1, tz))) break;

      const clear = VW.getCeilingClearance(tx, landY, tz, stats.wRank);
      let nextPosture = (curPosture === 'swim' || curPosture === 'dive' || curPosture === 'sit') ? 'stand' : curPosture;
      if (nextPosture === 'stand' && clear < stats.standH) {
        if (!AE.state.carriedChest && clear >= stats.crawlH) nextPosture = 'crawl';
        else break;
      } else if (nextPosture === 'crawl' && clear < stats.crawlH) break;

      best = {
        x: tx, z: tz, destY: landY, enterWater: false, enterSpring: false,
        onBuilding: VW.isOnBuildingRoof(tx, landY, tz, stats.wRank),
        nextPosture, diffSub: landY - startY, horizSteps: step, waterfallGameOver: false, voidClearFall: false
      };
      if (curArcY <= landY) break;
    }
    return finalizeArcResult(best, startY, stats, rotY);
  }

  function finalizeArcResult(best, startY, stats, rotY) {
    const drop = Math.max(0, startY - best.destY);
    if (best.voidClearFall) return Object.assign(best, { stepKind: 'void_clear_fall', splash: false, rotY });
    if (best.enterWater) return Object.assign(best, { stepKind: 'enter_water', splash: drop > 0, rotY });
    const stepKind = (best.horizSteps >= 2) ? 'arc_fall' : ((drop <= stats.safeDropH) ? 'safe_drop' : 'high_drop');
    return Object.assign(best, { stepKind, splash: false, rotY });
  }

  function evaluateSingleMoveStep(curX, curY, curZ, dx, dz, curPosture, simInWater, hasDescended, stats) {
    let nx = curX + dx, nz = curZ + dz;
    let ev = evaluateStepTarget(curX, curZ, nx, nz, curY, curPosture, stats, 0, simInWater);
    if (!ev.ok) return { ok: false, reason: ev.reason };
    if (hasDescended && (ev.diffSub || 0) > 0) {
      return { ok: false, reason: '穴の底から登る段差の手前で立ち止まった' };
    }

    let arcUsed = false, horizSteps = 1;
    if (!simInWater && !ev.voidClearFall && !ev.enterBuilding && (ev.diffSub <= -3)) {
      const arcRes = resolveArcFallLanding(curX, curZ, curY, dx, dz, ev, curPosture, stats);
      nx = arcRes.x; nz = arcRes.z;
      horizSteps = arcRes.horizSteps || 1;
      arcUsed = horizSteps >= 2;
      ev = {
        ok: true,
        waterfallGameOver: false,
        voidClearFall: Boolean(arcRes.voidClearFall),
        enterWater: Boolean(arcRes.enterWater),
        enterSpring: false,
        onBuilding: Boolean(arcRes.onBuilding),
        enterBuilding: null,
        exitBuilding: ev.exitBuilding || null,
        dodgeCell: null,
        destY: arcRes.destY,
        nextPosture: arcRes.nextPosture,
        diffSub: arcRes.diffSub,
        stepKind: arcRes.stepKind,
        splash: Boolean(arcRes.splash)
      };
    }

    const rawDamage = computeStepRawDamage(ev, stats);
    const actualDamage = CONST.DAMAGE_ENABLED ? rawDamage : 0;
    return {
      ok: true,
      nx, nz,
      ev,
      arcUsed,
      horizSteps,
      rawDamage,
      actualDamage,
      turnEnds: isTurnEndingStep(ev, arcUsed)
    };
  }

  // ==========================================================================
  // 【目的地targetの解決（視界内優先＋視界外は空間記憶座標のみ参照）】
  // ==========================================================================
  function matchSpatialPlaceByTarget(raw, excludeBuildingId = null) {
    const places = (AE.state && AE.state.spatialPlaces) ? AE.state.spatialPlaces : {};
    const keys = Object.keys(places);
    if (!keys.length) return null;
    const str = String(raw || '').trim();
    const low = str.toLowerCase();
    const codeMatch = str.toUpperCase().match(/\[?([A-Z]\d+)\]?/);
    const wantCode = codeMatch ? codeMatch[1] : '';

    // コード一致 → 名前・ラベルの完全一致 → 最も長く一致した名前（「浮かぶ岩」が「岩」に横取りされない）
    let best = null;
    let bestLen = 0;
    for (let i = 0; i < keys.length; i++) {
      const rec = places[keys[i]];
      if (!rec) continue;
      if (excludeBuildingId && rec.kind === 'building' && rec.id === excludeBuildingId) continue;
      if (wantCode && rec.code && rec.code.toUpperCase() === wantCode) return rec;
    }
    for (let i = 0; i < keys.length; i++) {
      const rec = places[keys[i]];
      if (!rec) continue;
      if (excludeBuildingId && rec.kind === 'building' && rec.id === excludeBuildingId) continue;
      if (rec.label && rec.label === str) return rec;
      if (rec.name && rec.name.toLowerCase() === low) return rec;
      if (rec.label && str && (str.includes(rec.label) || rec.label.includes(str))) {
        if (rec.label.length > bestLen) { best = rec; bestLen = rec.label.length; }
      }
      if (rec.name && low.includes(rec.name.toLowerCase())) {
        if (rec.name.length > bestLen) { best = rec; bestLen = rec.name.length; }
      }
    }
    return best;
  }

  function resolveMoveTargetGoal(targetRaw, pos, stats) {
    const VW = window.VoxelWorld;
    if (!VW) return null;
    const raw = String(targetRaw || '').trim();
    const low = raw.toLowerCase();
    if (!raw || raw === 'なし' || low === 'none') return null;

    const curInsideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    const isClosedIndoor = Boolean(curInsideBld && curInsideBld.id !== 'balloon');
    const eyeY = pos.y + Math.max(0.9, stats.bodyHeight * 0.78);

    const canSeeCoord = (tx, ty, tz, wB = 1) => {
      if (isClosedIndoor) return false;
      const d = getStepDistXZ(pos.x, pos.z, stats.wRank, tx, tz, wB);
      if (d <= 1 && Math.abs(pos.y - ty) <= 3) return true;
      return VW.hasLineOfSight(pos.x, eyeY, pos.z, tx, ty + 0.6, tz, stats.wRank, wB);
    };

    if (!isClosedIndoor) {
      let bestBld = (typeof VW.findBuildingByTarget === 'function') ? VW.findBuildingByTarget(raw) : null;
      if (bestBld && (bestBld.fallenOut || (curInsideBld && curInsideBld.id === bestBld.id))) bestBld = null;
      if (bestBld && !canSeeCoord(bestBld.x, Number.isFinite(bestBld.y) ? bestBld.y : (bestBld.baseY || 0), bestBld.z, 1)) {
        bestBld = null;
      }
      if (!bestBld && raw.includes('建物')) {
        const candidates = getActiveBuildingsList().filter(b => b && !b.fallenOut && !b.isVehicle && (!curInsideBld || curInsideBld.id !== b.id) && canSeeCoord(b.x, b.y || 0, b.z, 1));
        let minD = 9999;
        candidates.forEach(b => {
          const d = getStepDistXZ(pos.x, pos.z, stats.wRank, b.x, b.z, 1) + Math.abs((b.y || 0) - pos.y);
          if (d < minD) { minD = d; bestBld = b; }
        });
      }
      if (bestBld) {
        const entCell = getBuildingEntranceCell(bestBld, pos);
        const disp = getBuildingDisplayInfo(bestBld);
        const alreadyAtVehicleSide = Boolean(
          bestBld.requireStopBeforeBoard && !AE.state.inWater && VW.isAtBuildingEntrance(pos.x, pos.y, pos.z, bestBld)
        );
        return {
          kind: 'building',
          code: disp.code || bestBld.code || '',
          name: disp.name,
          label: formatBldLabel(bestBld, true, false),
          building: bestBld,
          stopBeforeBoard: Boolean(bestBld.requireStopBeforeBoard && !alreadyAtVehicleSide),
          anchorX: entCell.x,
          anchorY: bestBld.y || 0,
          anchorZ: entCell.z
        };
      }

      if (isChestTargetText(raw)) {
        const byCode = (typeof VW.getChestByCode === 'function') ? VW.getChestByCode(raw) : null;
        if (byCode && isChestVisibleExposed(byCode) && canSeeCoord(byCode.x, byCode.y, byCode.z, 1)) {
          return {
            kind: 'chest',
            code: byCode.code || 'C1',
            name: '宝箱',
            label: formatChestCodeTag(byCode, true),
            chest: byCode,
            anchorX: byCode.x,
            anchorY: byCode.y,
            anchorZ: byCode.z
          };
        }
        const chests = (typeof VW.getChests === 'function')
          ? VW.getChests().filter(c => c && isChestVisibleExposed(c) && canSeeCoord(c.x, c.y, c.z, 1))
          : [];
        const nonEmpty = chests.filter(c => !isKnownEmptyChest(c));
        const pool = nonEmpty.length ? nonEmpty : chests;
        let bestCh = null, bestDist = 9999;
        pool.forEach(ch => {
          const d = getStepDistXZ(pos.x, pos.z, stats.wRank, ch.x, ch.z, 1) + Math.abs(ch.y - pos.y);
          if (d < bestDist) { bestDist = d; bestCh = ch; }
        });
        if (bestCh) {
          return {
            kind: 'chest',
            code: bestCh.code || 'C1',
            name: '宝箱',
            label: formatChestCodeTag(bestCh, true),
            chest: bestCh,
            anchorX: bestCh.x,
            anchorY: bestCh.y,
            anchorZ: bestCh.z
          };
        }
      }

      if (raw.includes('板') || raw.includes('看板') || raw.includes('木の本') || low.includes('sign')) {
        const sp = (typeof VW.getSignPos === 'function') ? VW.getSignPos() : null;
        if (sp && canSeeCoord(sp.x, sp.y, sp.z, 1)) {
          return { kind: 'sign', code: '', name: '木の板', label: '木の板', signPos: sp, anchorX: sp.x, anchorY: sp.y, anchorZ: sp.z };
        }
      }

      if ((raw.includes('湧き水') || low.includes('spring')) && !hasExplicitNatureName(raw)) {
        const springs = (typeof VW.getPlacedSprings === 'function') ? VW.getPlacedSprings() : [];
        let bestSp = null, bestDist = 9999;
        springs.forEach(sp => {
          if (!canSeeCoord(sp.x, sp.y, sp.z, 1)) return;
          const d = getStepDistXZ(pos.x, pos.z, stats.wRank, sp.x, sp.z, 1) + Math.abs(sp.y - pos.y);
          if (d < bestDist) { bestDist = d; bestSp = sp; }
        });
        if (bestSp) {
          return { kind: 'spring', code: '', name: '湧き水', label: '湧き水', spring: bestSp, anchorX: bestSp.x, anchorY: bestSp.y, anchorZ: bestSp.z };
        }
      }

      const natureObj = (typeof VW.findNatureObjectByTarget === 'function') ? VW.findNatureObjectByTarget(raw) : null;
      const canSeeNatureObj = Boolean(
        natureObj && !isClosedIndoor && (
          (getStepDistXZ(pos.x, pos.z, stats.wRank, natureObj.x, natureObj.z, 1) <= 1 && Math.abs(pos.y - natureObj.y) <= 3)
          || hasLineOfSightToNature(pos, eyeY, natureObj, stats)
        )
      );
      if (canSeeNatureObj) {
        return {
          kind: 'nature',
          code: natureObj.code || '',
          name: natureObj.name,
          label: VW.formatNatureLabel(natureObj, true),
          nature: natureObj,
          anchorX: natureObj.x,
          anchorY: natureObj.y,
          anchorZ: natureObj.z
        };
      }

      const structObj = (typeof VW.findStructureByTarget === 'function') ? VW.findStructureByTarget(raw) : null;
      const canSeeStructObj = Boolean(
        structObj && !isClosedIndoor && (
          (getStepDistXZ(pos.x, pos.z, stats.wRank, structObj.x, structObj.z, 1) <= 1 && Math.abs(pos.y - structObj.y) <= 3)
          || canSeeCoord(structObj.x, structObj.y, structObj.z, 1)
        )
      );
      if (canSeeStructObj) {
        return {
          kind: 'structure',
          code: structObj.code || '',
          name: structObj.name,
          label: VW.formatStructureLabel(structObj, true),
          structure: structObj,
          anchorX: structObj.x,
          anchorY: structObj.y,
          anchorZ: structObj.z
        };
      }

      const itemId = resolveItemAlias(raw);
      if (itemId && Array.isArray(VW.items)) {
        let bestIt = null, bestDist = 9999;
        VW.items.forEach(it => {
          if (!it || it.count <= 0 || it.id !== itemId) return;
          if (!canSeeCoord(it.x, it.y, it.z, 1)) return;
          const d = getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1) + Math.abs(it.y - pos.y);
          if (d < bestDist) { bestDist = d; bestIt = it; }
        });
        if (bestIt) {
          return {
            kind: 'item',
            code: (ITEM_TAGS[itemId] && ITEM_TAGS[itemId].code) || '',
            name: formatItemName(itemId, false),
            label: formatItemName(itemId, true),
            item: bestIt,
            anchorX: bestIt.x,
            anchorY: bestIt.y,
            anchorZ: bestIt.z
          };
        }
      }
    }

    const memRec = matchSpatialPlaceByTarget(raw, curInsideBld ? curInsideBld.id : null);
    if (memRec) {
      return {
        kind: 'memory_coord',
        memKey: memRec.key,
        memKind: memRec.kind,
        code: memRec.code || '',
        name: memRec.name,
        label: memRec.label,
        fromMemory: true,
        anchorX: memRec.anchorX,
        anchorY: memRec.anchorY,
        anchorZ: memRec.anchorZ,
        memX: memRec.x,
        memY: memRec.y,
        memZ: memRec.z
      };
    }

    return null;
  }

  function isGoalReachedAt(x, y, z, enteredBld, goal, stats) {
    const VW = window.VoxelWorld;
    if (!goal || !VW) return false;
    if (goal.kind === 'memory_coord') {
      if (goal.memKind === 'chest') {
        return isChestHorizAdjacent8(x, y, z, goal.memX, goal.memY, goal.memZ);
      }
      if (goal.memKind === 'nature' || goal.memKind === 'structure') {
        return Math.max(Math.abs(x - goal.memX), Math.abs(z - goal.memZ)) <= 1 && Math.round(y) === Math.round(goal.memY);
      }
      return Math.max(Math.abs(x - goal.anchorX), Math.abs(z - goal.anchorZ)) <= 1 && Math.abs(y - goal.anchorY) <= 1;
    }
    if (goal.kind === 'building') {
      if (goal.stopBeforeBoard && goal.building) {
        return !enteredBld && VW.isAtBuildingEntrance(x, y, z, goal.building);
      }
      return Boolean(enteredBld && goal.building && enteredBld.id === goal.building.id);
    }
    if (goal.kind === 'chest') {
      const c = goal.chest;
      if (!c) return false;
      return isChestHorizAdjacent8(x, y, z, c.x, c.y, c.z);
    }
    if (goal.kind === 'nature') {
      const n = goal.nature;
      if (!n) return false;
      return Math.max(Math.abs(x - n.x), Math.abs(z - n.z)) <= 1 && Math.round(y) === Math.round(n.y);
    }
    if (goal.kind === 'structure') {
      const st = goal.structure;
      if (!st) return false;
      return Math.max(Math.abs(x - st.x), Math.abs(z - st.z)) <= 1 && Math.round(y) === Math.round(st.y);
    }
    if (goal.kind === 'sign') return Boolean(goal.signPos && getStepDistXZ(x, z, stats.wRank, goal.signPos.x, goal.signPos.z, 1) <= 1 && Math.abs(y - goal.signPos.y) <= stats.hRank);
    if (goal.kind === 'spring') return Boolean(goal.spring && Math.max(Math.abs(x - goal.spring.x), Math.abs(z - goal.spring.z)) <= 1 && Math.round(y) === Math.round(goal.spring.y));
    if (goal.kind === 'item') return Boolean(goal.item && getStepDistXZ(x, z, stats.wRank, goal.item.x, goal.item.z, 1) <= 1 && Math.abs(y - goal.item.y) <= stats.hRank + 1);
    if (goal.kind === 'free_point') return Boolean(x === goal.anchorX && z === goal.anchorZ && Math.round(y) === Math.round(goal.anchorY));
    return false;
  }

  function isNodeBetterForRoute(cand, curBest) {
    if (!curBest) return true;
    if (cand.damage !== curBest.damage) return cand.damage < curBest.damage;
    if (cand.steps !== curBest.steps) return cand.steps < curBest.steps;
    if (cand.euclid !== curBest.euclid) return cand.euclid < curBest.euclid;
    return cand.turns < curBest.turns;
  }

  function createMinHeap(isBetterFn) {
    const arr = [];
    return {
      get size() { return arr.length; },
      push(item) {
        arr.push(item);
        let i = arr.length - 1;
        while (i > 0) {
          const p = (i - 1) >> 1;
          if (!isBetterFn(arr[i], arr[p])) break;
          const tmp = arr[p]; arr[p] = arr[i]; arr[i] = tmp;
          i = p;
        }
      },
      pop() {
        if (!arr.length) return null;
        const top = arr[0];
        const last = arr.pop();
        if (arr.length > 0) {
          arr[0] = last;
          let i = 0;
          const len = arr.length;
          while (true) {
            const l = i * 2 + 1;
            const r = l + 1;
            let best = i;
            if (l < len && isBetterFn(arr[l], arr[best])) best = l;
            if (r < len && isBetterFn(arr[r], arr[best])) best = r;
            if (best === i) break;
            const tmp = arr[best]; arr[best] = arr[i]; arr[i] = tmp;
            i = best;
          }
        }
        return top;
      }
    };
  }

  function findTargetMovePath(startPos, startPosture, inWaterStart, goal, maxSteps, stats) {
    const VW = window.VoxelWorld;
    if (!VW || !goal || maxSteps <= 0) return null;

    const startNode = {
      x: startPos.x, y: startPos.y, z: startPos.z,
      posture: startPosture, inWater: Boolean(inWaterStart),
      hasDescended: false, steps: 0, damage: 0, euclid: 0, turns: 0,
      lastDx: 0, lastDz: 0, stopped: false, enteredBld: null, parent: null, edge: null
    };

    if (isGoalReachedAt(startNode.x, startNode.y, startNode.z, null, goal, stats)) {
      return { reachedGoal: true, steps: [] };
    }

    const heightWeight = (goal.anchorY > startPos.y) ? 650 : 45;
    const distToAnchor = (n) => Math.hypot(n.x - goal.anchorX, n.z - goal.anchorZ) * 100 + Math.abs(n.y - goal.anchorY) * heightWeight;
    const startAnchorDist = distToAnchor(startNode);
    let bestGoalNode = null;
    let bestPartialNode = null;
    let bestPartialScore = Infinity;

    const visited = new Map();
    const makeKey = (n) => `${n.x},${n.y},${n.z},${n.posture},${n.inWater ? 1 : 0},${n.hasDescended ? 1 : 0},${n.stopped ? 1 : 0}`;
    visited.set(makeKey(startNode), { damage: 0, steps: 0, euclid: 0, turns: 0 });

    const heap = createMinHeap(isNodeBetterForRoute);
    heap.push(startNode);

    while (heap.size > 0) {
      const cur = heap.pop();
      if (!cur || cur.stopped || cur.steps >= maxSteps) continue;

      const curBestRec = visited.get(makeKey(cur));
      if (curBestRec && !isNodeBetterForRoute(cur, curBestRec)
          && (cur.damage !== curBestRec.damage || cur.steps !== curBestRec.steps || cur.euclid !== curBestRec.euclid || cur.turns !== curBestRec.turns)) {
        continue;
      }

      for (let i = 0; i < HORIZ_WORLD_DIRS_8.length; i++) {
        const d = HORIZ_WORLD_DIRS_8[i];
        const stepRes = evaluateSingleMoveStep(cur.x, cur.y, cur.z, d.dx, d.dz, cur.posture, cur.inWater, cur.hasDescended, stats);
        if (!stepRes.ok) continue;
        const ev = stepRes.ev;
        if (ev.voidClearFall || ev.waterfallGameOver) continue;
        if (ev.enterBuilding) {
          if (goal.kind !== 'building' || !goal.building || ev.enterBuilding.id !== goal.building.id) continue;
          if (goal.stopBeforeBoard) continue;
        }
        if (!cur.inWater && ev.enterWater) continue;

        const budget = resolveStepBudget(cur.steps, maxSteps, stepRes, false);
        if (!budget.ok) continue;

        const nextDamage = cur.damage + stepRes.rawDamage;
        if (nextDamage >= 100) continue;

        const isDiagStep = (d.dx !== 0 && d.dz !== 0);
        const stepEuclid = isDiagStep ? 141 : 100;
        const isTurn = (cur.steps > 0 && (cur.lastDx !== d.dx || cur.lastDz !== d.dz)) ? 1 : 0;

        const nextNode = {
          x: stepRes.nx, y: ev.destY, z: stepRes.nz,
          posture: ev.nextPosture, inWater: Boolean(ev.enterWater),
          hasDescended: cur.hasDescended || ((ev.diffSub || 0) < 0),
          steps: cur.steps + budget.cost,
          damage: nextDamage,
          euclid: cur.euclid + stepEuclid,
          turns: cur.turns + isTurn,
          lastDx: d.dx, lastDz: d.dz,
          stopped: budget.turnEnds,
          enteredBld: ev.enterBuilding || null,
          parent: cur,
          edge: { dx: d.dx, dz: d.dz, nx: stepRes.nx, nz: stepRes.nz, ev, horizSteps: stepRes.horizSteps, stepCost: budget.cost }
        };
        if (nextNode.steps > maxSteps) continue;

        if (isGoalReachedAt(nextNode.x, nextNode.y, nextNode.z, nextNode.enteredBld, goal, stats)) {
          if (isNodeBetterForRoute(nextNode, bestGoalNode)) bestGoalNode = nextNode;
          continue;
        }

        const pDist = distToAnchor(nextNode);
        const pScore = nextNode.damage * 100000 + pDist * 10 + nextNode.euclid * 0.25 + nextNode.turns * 8;
        if ((pDist < startAnchorDist - 1 || ev.exitBuilding) && pScore < bestPartialScore) {
          bestPartialScore = pScore;
          bestPartialNode = nextNode;
        }

        const key = makeKey(nextNode);
        const prev = visited.get(key);
        if (prev && !isNodeBetterForRoute(nextNode, prev)) continue;
        visited.set(key, { damage: nextNode.damage, steps: nextNode.steps, euclid: nextNode.euclid, turns: nextNode.turns });
        heap.push(nextNode);
      }
    }

    const chosen = bestGoalNode || bestPartialNode;
    if (!chosen) return null;

    const steps = [];
    let cur = chosen;
    while (cur && cur.parent) {
      steps.push(cur.edge);
      cur = cur.parent;
    }
    steps.reverse();
    return { reachedGoal: Boolean(bestGoalNode), steps };
  }

  function findBalloonTargetMovePath(startPos, goal, maxSteps) {
    const VW = window.VoxelWorld;
    if (!VW || !goal || maxSteps <= 0) return null;

    const bodyCoord = getGoalBodyCoord(goal) || { x: goal.anchorX, y: goal.anchorY, z: goal.anchorZ };
    const targetObjX = bodyCoord.x;
    const targetObjY = bodyCoord.y;
    const targetObjZ = bodyCoord.z;
    const preferAltY = Math.min(VW.CONST.MAX_Y - 1, targetObjY + 2);
    const minHoverDy = (VW.CONST.MAX_Y <= targetObjY + 1) ? 1 : 2;
    const maxHoverDy = Math.max(minHoverDy, Math.min(3, VW.CONST.MAX_Y - targetObjY));

    const startGrounded = !VW.inBounds(startPos.x, startPos.y - 1, startPos.z) || VW.isSolid(startPos.x, startPos.y - 1, startPos.z);
    const startChebXZ = Math.max(Math.abs(startPos.x - targetObjX), Math.abs(startPos.z - targetObjZ));
    const startDy = startPos.y - targetObjY;

    if (startGrounded && startChebXZ <= 3 && Math.abs(startDy) <= 1) {
      return { reachedGoal: true, alreadyGroundedNear: true, alreadyHoveringNear: false, steps: [], landed: true };
    }

    const canSafeLandBelow = (x, z) => {
      const fy = VW.findFloorBelowCell(x, Math.min(VW.CONST.MAX_Y, targetObjY + 4), z);
      if (fy < VW.CONST.MIN_Y || Math.abs(fy - targetObjY) > 1) return false;
      if (hasDroppedItemAt(x, fy, z)) return false;
      if (typeof VW.isBalloonLandingForbidden === 'function' && VW.isBalloonLandingForbidden(x, fy, z, 'balloon')) return false;
      return true;
    };

    const isBalloonHoverGoal = (x, y, z) => {
      const chebXZ = Math.max(Math.abs(x - targetObjX), Math.abs(z - targetObjZ));
      const dy = y - targetObjY;
      const bottomFree = VW.inBounds(x, y - 1, z) && !VW.isSolid(x, y - 1, z);
      return bottomFree && chebXZ <= 3 && chebXZ >= 2 && dy >= minHoverDy && dy <= maxHoverDy && canSafeLandBelow(x, z);
    };

    const isBalloonHoverFallback = (x, y, z) => {
      const chebXZ = Math.max(Math.abs(x - targetObjX), Math.abs(z - targetObjZ));
      const dy = y - targetObjY;
      const bottomFree = VW.inBounds(x, y - 1, z) && !VW.isSolid(x, y - 1, z);
      return bottomFree && chebXZ <= 2 && dy >= minHoverDy && dy <= maxHoverDy;
    };

    if (!startGrounded && (isBalloonHoverGoal(startPos.x, startPos.y, startPos.z) || isBalloonHoverFallback(startPos.x, startPos.y, startPos.z))) {
      return { reachedGoal: true, alreadyGroundedNear: false, alreadyHoveringNear: true, steps: [], landed: false };
    }

    const evalGoalScore = (x, y, z) => {
      const distXZ = Math.hypot(x - targetObjX, z - targetObjZ);
      const distGap = Math.abs(distXZ - 2.1) + (distXZ > 2.8 ? (distXZ - 2.8) * 1.5 : 0);
      const altGap = Math.abs(y - preferAltY) * 1.15;
      const safeLandBonus = (distXZ >= 1.8 && distXZ <= 3.2 && canSafeLandBelow(x, z)) ? -0.65 : 0;
      return distGap + altGap + safeLandBonus;
    };

    const startScore = evalGoalScore(startPos.x, startPos.y, startPos.z);
    const maxYSearch = Math.min(VW.CONST.MAX_Y, Math.max(startPos.y, targetObjY) + 6);
    const minYSearch = Math.max(VW.CONST.MIN_Y, Math.min(startPos.y, targetObjY) - 1);

    const startNode = {
      x: startPos.x, y: startPos.y, z: startPos.z,
      steps: 0, cost: 0, turns: 0,
      lastDx: 0, lastDy: 0, lastDz: 0,
      parent: null, edge: null,
      f: startScore
    };

    const open = [startNode];
    const bestCostMap = new Map();
    const keyOf = (x, y, z) => `${x},${y},${z}`;
    bestCostMap.set(keyOf(startNode.x, startNode.y, startNode.z), 0);

    let bestGoalNode = null;
    let bestFallbackGoalNode = null;
    let bestPartialNode = null;
    let bestPartialScore = Infinity;
    let expanded = 0;
    const MAX_EXPAND = 2400;

    while (open.length > 0 && expanded < MAX_EXPAND) {
      let bestIdx = 0;
      for (let i = 1; i < open.length; i++) {
        if (open[i].f < open[bestIdx].f) bestIdx = i;
      }
      const cur = open.splice(bestIdx, 1)[0];
      const curKey = keyOf(cur.x, cur.y, cur.z);
      if (cur.cost > (bestCostMap.get(curKey) ?? Infinity) + 1e-6) continue;
      expanded++;

      if (cur.steps >= maxSteps) continue;

      for (let i = 0; i < BALLOON_WORLD_DIRS_26.length; i++) {
        const d = BALLOON_WORLD_DIRS_26[i];
        const ny = cur.y + d.dy;
        if (ny < minYSearch || ny > maxYSearch) continue;
        const stepCheck = canBalloonMoveStep(cur.x, cur.y, cur.z, d.dx, d.dy, d.dz);
        if (!stepCheck.ok) continue;
        if (stepCheck.willLand) continue;

        const nextSteps = cur.steps + 1;
        const isTurn = (cur.steps > 0 && (cur.lastDx !== d.dx || cur.lastDy !== d.dy || cur.lastDz !== d.dz)) ? 1 : 0;
        const stepLen = Math.hypot(d.dx, d.dy, d.dz);
        const altPenalty = (ny > preferAltY + 3) ? 0.28 : 0;
        const nextCost = cur.cost + stepLen + isTurn * 0.16 + altPenalty;
        const nKey = keyOf(stepCheck.nx, stepCheck.ny, stepCheck.nz);

        if (nextCost >= (bestCostMap.get(nKey) ?? Infinity) - 1e-6) continue;
        bestCostMap.set(nKey, nextCost);

        const gScore = evalGoalScore(stepCheck.nx, stepCheck.ny, stepCheck.nz);
        const nextNode = {
          x: stepCheck.nx, y: stepCheck.ny, z: stepCheck.nz,
          steps: nextSteps, cost: nextCost, turns: cur.turns + isTurn,
          lastDx: d.dx, lastDy: d.dy, lastDz: d.dz,
          parent: cur,
          edge: { dx: d.dx, dy: d.dy, dz: d.dz, nx: stepCheck.nx, ny: stepCheck.ny, nz: stepCheck.nz, willLand: false },
          f: nextCost + gScore * 1.25
        };

        if (isBalloonHoverGoal(nextNode.x, nextNode.y, nextNode.z)) {
          if (!bestGoalNode || nextNode.cost < bestGoalNode.cost) {
            bestGoalNode = nextNode;
          }
          continue;
        }
        if (isBalloonHoverFallback(nextNode.x, nextNode.y, nextNode.z)) {
          if (!bestFallbackGoalNode || nextNode.cost < bestFallbackGoalNode.cost) {
            bestFallbackGoalNode = nextNode;
          }
        }

        const pScore = gScore * 10 + nextNode.cost * 0.25;
        if (gScore < startScore - 0.12 && pScore < bestPartialScore) {
          bestPartialScore = pScore;
          bestPartialNode = nextNode;
        }

        if (nextSteps < maxSteps) {
          open.push(nextNode);
        }
      }
    }

    const chosenGoal = bestGoalNode || bestFallbackGoalNode;
    const chosen = chosenGoal || bestPartialNode;
    if (!chosen) return null;

    const steps = [];
    let cur = chosen;
    while (cur && cur.parent) {
      steps.push(cur.edge);
      cur = cur.parent;
    }
    steps.reverse();
    return {
      reachedGoal: Boolean(chosenGoal),
      alreadyGroundedNear: false,
      alreadyHoveringNear: false,
      landed: false,
      steps
    };
  }

  // ==========================================================================
  // 【制作用カメラ向け「AI認識・1ターン到達・本番アクセス可否」独立3色バグ検証】
  // ==========================================================================
  function getProductionCameraAuditData(cameraScope = 'ground') {
    const VW = window.VoxelWorld;
    const entries = [];
    if (!VW) return { entries };

    const stats = getBodyStats();
    const lims = getMoveLimits();
    const pos = getRobotPos();
    const startPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
    const inWaterNow = Boolean(AE.state.inWater);
    const curInsideBld = !inWaterNow ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    const isClosedIndoor = Boolean(curInsideBld && curInsideBld.id !== 'balloon');
    const isInsideBalloon = Boolean(curInsideBld && curInsideBld.id === 'balloon');
    const eyeY = pos.y + Math.max(0.9, stats.bodyHeight * 0.78);
    const maxWalk = inWaterNow ? Math.min(3, lims.walkMaxStep) : lims.walkMaxStep;
    const spatialPlaces = (AE.state && AE.state.spatialPlaces) ? AE.state.spatialPlaces : {};

    const inScope = (y) => (cameraScope === 'underground') ? (y < 0) : (y >= 0);

    const checkVisibleNow = (tx, ty, tz, wB = 1) => {
      if (isClosedIndoor) return false;
      const d = getStepDistXZ(pos.x, pos.z, stats.wRank, tx, tz, wB);
      if (d <= 1 && Math.abs(pos.y - ty) <= 3) return true;
      return VW.hasLineOfSight(pos.x, eyeY, pos.z, tx, ty + 0.6, tz, stats.wRank, wB);
    };

    const verifyTargetAccessIndependent = (item) => {
      const visibleNow = item.exposed ? checkVisibleNow(item.x, item.y, item.z, 1) : false;
      const inSpatialMem = Boolean(spatialPlaces[item.memKey]);
      const recognizedFlag = Boolean(
        isTargetRecognized(item.memKey)
        || (item.kind === 'building' && isBuildingVisited(item.obj))
        || (item.kind === 'chest' && AE.state.discoveredChests && AE.state.discoveredChests[item.id])
        || (item.id === 'balloon' && AE.state.discoveredBalloon)
      );

      if (!item.exposed && (recognizedFlag || inSpatialMem)) {
        return { blink: true, status: 'red', reason: '非露出なのに認識済み(透視バグ)' };
      }

      const aiRecognized = Boolean(visibleNow || inSpatialMem || recognizedFlag);
      if (!aiRecognized) {
        return { blink: false, status: 'none', reason: '未認識' };
      }

      if (isInsideBalloon) {
        return { blink: true, status: 'yellow', reason: '気球搭乗中(降車後にアクセス可)' };
      }

      const pathRes = findTargetMovePath(pos, startPosture, inWaterNow, item.goalObj, maxWalk, stats);
      if (!pathRes || !pathRes.reachedGoal) {
        return { blink: true, status: 'yellow', reason: isClosedIndoor ? '室内から1ターン未達' : '1ターン移動圏外/障害物' };
      }

      let ax = pos.x, ay = pos.y, az = pos.z, enteredBld = null;
      if (pathRes.steps.length > 0) {
        const last = pathRes.steps[pathRes.steps.length - 1];
        ax = last.nx;
        ay = last.ev.destY;
        az = last.nz;
        enteredBld = last.ev.enterBuilding || null;
      }

      let accessOk = false;
      if (item.kind === 'building') {
        if (item.obj && item.obj.requireStopBeforeBoard) {
          accessOk = Boolean(VW.isAtBuildingEntrance(ax, ay, az, item.obj) || (enteredBld && enteredBld.id === item.obj.id));
        } else {
          accessOk = Boolean(
            (enteredBld && item.obj && enteredBld.id === item.obj.id)
            || (item.obj && VW.isAtBuildingEntrance(ax, ay, az, item.obj))
          );
        }
      } else if (item.kind === 'chest') {
        accessOk = Boolean(isChestHorizAdjacent8(ax, ay, az, item.x, item.y, item.z) && item.exposed);
      } else if (item.kind === 'spring') {
        accessOk = Boolean(Math.round(ay) === Math.round(item.y) && Math.max(Math.abs(ax - item.x), Math.abs(az - item.z)) <= 1);
      } else if (item.kind === 'item') {
        accessOk = Boolean(getStepDistXZ(ax, az, stats.wRank, item.x, item.z, 1) <= 1 && Math.abs(ay - item.y) <= stats.hRank + 1);
      } else if (item.kind === 'sign') {
        accessOk = Boolean(getStepDistXZ(ax, az, stats.wRank, item.x, item.z, 1) <= 1 && Math.abs(ay - item.y) <= stats.hRank);
      }

      if (!accessOk) {
        return { blink: true, status: 'red', reason: '到達したが本番アクセス不可(ズレ異常)' };
      }
      return { blink: true, status: 'green', reason: '認識済・1ターン到達＆アクセス可' };
    };

    getActiveBuildingsList().forEach(b => {
      if (!b || b.fallenOut) return;
      const by = Number.isFinite(b.y) ? b.y : (b.baseY || 0);
      if (!inScope(by)) return;
      if (curInsideBld && curInsideBld.id === b.id) return;
      const entCell = getBuildingEntranceCell(b, pos);
      const alreadyAtSide = Boolean(b.requireStopBeforeBoard && !inWaterNow && VW.isAtBuildingEntrance(pos.x, pos.y, pos.z, b));
      const item = {
        kind: 'building',
        id: b.id,
        memKey: `bld:${b.id}`,
        label: formatBldLabel(b, true, false),
        x: b.x, y: by, z: b.z,
        exposed: true,
        obj: b,
        goalObj: {
          kind: 'building',
          building: b,
          stopBeforeBoard: Boolean(b.requireStopBeforeBoard && !alreadyAtSide),
          anchorX: entCell.x, anchorY: by, anchorZ: entCell.z
        }
      };
      const audit = verifyTargetAccessIndependent(item);
      if (audit.blink) {
        entries.push({ kind: item.kind, id: item.id, label: item.label, x: item.x, y: item.y, z: item.z, status: audit.status, reason: audit.reason });
      }
    });

    (VW.getChests ? VW.getChests() : []).forEach(ch => {
      if (!ch || !inScope(ch.y)) return;
      const item = {
        kind: 'chest',
        id: ch.id,
        memKey: `chest:${ch.id}`,
        label: formatChestCodeTag(ch, true),
        x: ch.x, y: ch.y, z: ch.z,
        exposed: isChestVisibleExposed(ch),
        obj: ch,
        goalObj: { kind: 'chest', chest: ch, anchorX: ch.x, anchorY: ch.y, anchorZ: ch.z }
      };
      const audit = verifyTargetAccessIndependent(item);
      if (audit.blink) {
        entries.push({ kind: item.kind, id: item.id, label: item.label, x: item.x, y: item.y, z: item.z, status: audit.status, reason: audit.reason });
      }
    });

    (VW.getPlacedSprings ? VW.getPlacedSprings() : []).forEach(sp => {
      if (!sp || !inScope(sp.y)) return;
      const item = {
        kind: 'spring',
        id: `spring_${sp.x}_${sp.y}_${sp.z}`,
        memKey: `spring:${sp.x},${sp.y},${sp.z}`,
        label: '湧き水',
        x: sp.x, y: sp.y, z: sp.z,
        exposed: true,
        obj: sp,
        goalObj: { kind: 'spring', spring: sp, anchorX: sp.x, anchorY: sp.y, anchorZ: sp.z }
      };
      const audit = verifyTargetAccessIndependent(item);
      if (audit.blink) {
        entries.push({ kind: item.kind, id: item.id, label: item.label, x: item.x, y: item.y, z: item.z, status: audit.status, reason: audit.reason });
      }
    });

    (VW.items || []).forEach(it => {
      if (!it || it.count <= 0 || !inScope(it.y)) return;
      const item = {
        kind: 'item',
        id: it.id,
        memKey: `item:${it.id}:${it.x},${it.y},${it.z}`,
        label: formatItemName(it.id, true),
        x: it.x, y: it.y, z: it.z,
        exposed: true,
        obj: it,
        goalObj: { kind: 'item', item: it, anchorX: it.x, anchorY: it.y, anchorZ: it.z }
      };
      const audit = verifyTargetAccessIndependent(item);
      if (audit.blink) {
        entries.push({ kind: item.kind, id: item.id, label: item.label, x: item.x, y: item.y, z: item.z, status: audit.status, reason: audit.reason });
      }
    });

    return { entries };
  }

  // ==========================================================================
  // 【可視化ライン＆バグ発見デバッグ（歩行・全範囲・採掘3色・空中26方向・落下弧）】
  // ==========================================================================
  function simulateDirectionRay(startPos, startPosture, inWaterStart, dx, dz, maxSteps, stats) {
    const VW = window.VoxelWorld;
    const pts = [];
    if (!VW) return pts;

    let curX = startPos.x, curY = startPos.y, curZ = startPos.z;
    let curPosture = startPosture;
    let simInWater = Boolean(inWaterStart);
    let cumRawDamage = 0;
    let hasDescended = false;
    let usedSteps = 0;

    while (usedSteps < maxSteps) {
      const stepRes = evaluateSingleMoveStep(curX, curY, curZ, dx, dz, curPosture, simInWater, hasDescended, stats);
      if (!stepRes.ok) break;
      const ev = stepRes.ev;
      if (ev.voidClearFall || ev.waterfallGameOver) break;
      if (ev.enterBuilding && ev.enterBuilding.requireStopBeforeBoard && usedSteps > 0) break;
      const budget = resolveStepBudget(usedSteps, maxSteps, stepRes, false);
      if (!budget.ok) break;

      cumRawDamage += stepRes.rawDamage;
      const tier = classifyFallTierByRawDamage(cumRawDamage);

      if ((ev.diffSub || 0) < 0) hasDescended = true;
      simInWater = Boolean(ev.enterWater);
      curX = stepRes.nx; curY = ev.destY; curZ = stepRes.nz; curPosture = ev.nextPosture;
      usedSteps += budget.cost;

      pts.push({
        x: curX, y: curY, z: curZ,
        tier,
        inWater: simInWater,
        isBuilding: Boolean(ev.enterBuilding)
      });

      if (budget.turnEnds) break;
    }

    return pts;
  }

  function simulateVerticalLines(startPos, inWaterStart) {
    const VW = window.VoxelWorld;
    const vLines = [];
    if (!VW) return vLines;

    if (inWaterStart) {
      if ((AE.state.diveDepth || 0) > 0) {
        vLines.push({
          dirKey: 'UP',
          points: [
            { x: startPos.x, y: startPos.y, z: startPos.z, tier: 'green', inWater: true },
            { x: startPos.x, y: VW.CONST.SEA_SURFACE_Y, z: startPos.z, tier: 'green', inWater: true }
          ]
        });
      }
      if ((AE.state.diveTurns || 0) < CONST.MAX_DIVE_TURNS && (AE.state.diveDepth || 0) < 2) {
        const nextDepth = Math.min(2, (AE.state.diveDepth || 0) + 1);
        vLines.push({
          dirKey: 'DOWN',
          points: [
            { x: startPos.x, y: startPos.y, z: startPos.z, tier: 'green', inWater: true },
            { x: startPos.x, y: VW.CONST.SEA_SURFACE_Y - nextDepth, z: startPos.z, tier: 'green', inWater: true }
          ]
        });
      }
      return vLines;
    }

    if (AE.state.carriedChest) return vLines;

    const upY = startPos.y + 1;
    const canGoUp = Boolean(
      VW.canEnterBuildingFrom(startPos.x, startPos.y, startPos.z, startPos.x, upY, startPos.z)
      || (VW.getBuildingAt(startPos.x, startPos.y, startPos.z)
          && VW.canExitBuildingTo(startPos.x, startPos.y, startPos.z, startPos.x, upY, startPos.z)
          && !VW.isSolid(startPos.x, upY, startPos.z))
    );
    if (canGoUp) {
      vLines.push({
        dirKey: 'UP',
        points: [
          { x: startPos.x, y: startPos.y, z: startPos.z, tier: 'green', inWater: false },
          { x: startPos.x, y: upY, z: startPos.z, tier: 'green', inWater: false }
        ]
      });
    }

    const downY = startPos.y - 1;
    const canGoDown = Boolean(
      VW.canEnterBuildingFrom(startPos.x, startPos.y, startPos.z, startPos.x, downY, startPos.z)
      || (VW.getBuildingAt(startPos.x, startPos.y, startPos.z)
          && VW.canExitBuildingTo(startPos.x, startPos.y, startPos.z, startPos.x, downY, startPos.z)
          && !VW.isSolid(startPos.x, downY, startPos.z))
    );
    if (canGoDown) {
      vLines.push({
        dirKey: 'DOWN',
        points: [
          { x: startPos.x, y: startPos.y, z: startPos.z, tier: 'green', inWater: false },
          { x: startPos.x, y: downY, z: startPos.z, tier: 'green', inWater: false }
        ]
      });
    }

    return vLines;
  }

  function getReachableCellsForOverlay() {
    const VW = window.VoxelWorld;
    const stats = getBodyStats();
    const pos = getRobotPos();
    const cellsMap = new Map();
    const xzReachableSet = new Set();
    const lines = [];

    const registerCell = (x, y, z, meta = {}) => {
      const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
      const key = `${ix},${iy},${iz}`;
      if (!cellsMap.has(key)) {
        cellsMap.set(key, Object.assign({ x: ix, y: iy, z: iz }, meta));
      }
      xzReachableSet.add(`${ix},${iz}`);
    };

    if (!VW) {
      return { cells: [], cellKeySet: new Set(), xzReachableSet, lines: [], aiLine: null };
    }

    const originPt = { x: pos.x, y: pos.y, z: pos.z, tier: 'green', isOrigin: true, inWater: Boolean(AE.state.inWater) };
    registerCell(pos.x, pos.y, pos.z, originPt);

    const startPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
    const maxStepAllowed = AE.state.inWater ? Math.min(3, stats.moveStep) : stats.moveStep;

    const insideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld && insideBld.id === 'balloon') {
      const airData = getAirRangeDebugData();
      (airData.lines || []).forEach(ln => {
        ln.points.forEach(pt => registerCell(pt.x, pt.y, pt.z, pt));
        lines.push(ln);
      });
    } else {
      HORIZ_WORLD_DIRS_8.forEach(({ key, dx, dz }) => {
        const rayPts = simulateDirectionRay(pos, startPosture, Boolean(AE.state.inWater), dx, dz, maxStepAllowed, stats);
        if (rayPts.length > 0) {
          rayPts.forEach(pt => registerCell(pt.x, pt.y, pt.z, pt));
          lines.push({ dirKey: key, points: [originPt, ...rayPts] });
        }
      });

      const vertLines = simulateVerticalLines(pos, Boolean(AE.state.inWater));
      vertLines.forEach(vl => {
        vl.points.forEach(pt => registerCell(pt.x, pt.y, pt.z, pt));
        lines.push(vl);
      });
    }

    let aiLine = null;
    const plan = AE.state.lastAiMovePlan;
    if (plan && Array.isArray(plan.points) && plan.points.length >= 2) {
      aiLine = {
        points: plan.points.slice(),
        isTargetRoute: Boolean(plan.isTargetRoute),
        isAirRoute: Boolean(plan.isAirRoute),
        targetName: plan.targetName || ''
      };
    }

    return {
      cells: Array.from(cellsMap.values()),
      cellKeySet: new Set(cellsMap.keys()),
      xzReachableSet,
      lines,
      aiLine
    };
  }

  function getFullTurnRangeDebugData() {
    const VW = window.VoxelWorld;
    const reachableKeySet = new Set();
    const blockedKeySet = new Set();
    const waterReachMap = new Map();
    const blockedMarkers = [];
    if (!VW) return { reachableKeySet, blockedKeySet, waterReachMarkers: [], blockedMarkers };

    const stats = getBodyStats();
    const pos = getRobotPos();
    const startPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
    const inWaterStart = Boolean(AE.state.inWater);
    const maxSteps = inWaterStart ? Math.min(3, stats.moveStep) : stats.moveStep;

    const startNode = {
      x: pos.x, y: pos.y, z: pos.z,
      posture: startPosture, inWater: inWaterStart,
      hasDescended: false, steps: 0, stopped: false
    };
    const stateMinSteps = new Map();
    const sKey = (n) => `${n.x},${n.y},${n.z},${n.posture},${n.inWater ? 1 : 0},${n.hasDescended ? 1 : 0},${n.stopped ? 1 : 0}`;
    stateMinSteps.set(sKey(startNode), 0);

    const markReach = (x, y, z, inW) => {
      const k = `${x},${y},${z}`;
      reachableKeySet.add(k);
      if (inW && !waterReachMap.has(k)) {
        waterReachMap.set(k, { x, y, z, inWater: true });
      }
    };
    markReach(pos.x, pos.y, pos.z, inWaterStart);

    simulateVerticalLines(pos, inWaterStart).forEach(vl => {
      vl.points.forEach(pt => markReach(pt.x, pt.y, pt.z, Boolean(pt.inWater)));
    });

    const heap = createMinHeap((a, b) => a.steps < b.steps);
    heap.push(startNode);
    while (heap.size > 0) {
      const cur = heap.pop();
      if (!cur || cur.stopped || cur.steps >= maxSteps) continue;
      const curBest = stateMinSteps.get(sKey(cur));
      if (curBest !== undefined && cur.steps > curBest) continue;

      for (let i = 0; i < HORIZ_WORLD_DIRS_8.length; i++) {
        const d = HORIZ_WORLD_DIRS_8[i];
        const stepRes = evaluateSingleMoveStep(cur.x, cur.y, cur.z, d.dx, d.dz, cur.posture, cur.inWater, cur.hasDescended, stats);
        if (!stepRes.ok) continue;
        const ev = stepRes.ev;
        if (ev.voidClearFall || ev.waterfallGameOver) continue;
        if (ev.enterBuilding && ev.enterBuilding.requireStopBeforeBoard && cur.steps > 0) continue;
        const budget = resolveStepBudget(cur.steps, maxSteps, stepRes, false);
        if (!budget.ok) continue;
        const nextSteps = cur.steps + budget.cost;
        if (nextSteps > maxSteps) continue;

        const nextNode = {
          x: stepRes.nx, y: ev.destY, z: stepRes.nz,
          posture: ev.nextPosture, inWater: Boolean(ev.enterWater),
          hasDescended: cur.hasDescended || ((ev.diffSub || 0) < 0),
          steps: nextSteps,
          stopped: budget.turnEnds
        };
        markReach(nextNode.x, nextNode.y, nextNode.z, nextNode.inWater);

        const k = sKey(nextNode);
        const prevSteps = stateMinSteps.get(k);
        if (prevSteps !== undefined && prevSteps <= nextNode.steps) continue;
        stateMinSteps.set(k, nextNode.steps);
        heap.push(nextNode);
      }
    }

    const minX = Math.max(VW.CONST.MIN_X, pos.x - maxSteps);
    const maxX = Math.min(VW.CONST.MAX_X, pos.x + maxSteps);
    const minZ = Math.max(VW.CONST.MIN_Z, pos.z - maxSteps);
    const maxZ = Math.min(VW.CONST.MAX_Z, pos.z + maxSteps);
    const minY = Math.max(VW.CONST.MIN_Y + 1, pos.y - maxSteps);
    const maxY = Math.min(VW.CONST.MAX_Y, pos.y + maxSteps);

    for (let x = minX; x <= maxX; x++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let y = minY; y <= maxY; y++) {
          if (!VW.isSolid(x, y - 1, z)) continue;
          if (VW.isSolid(x, y, z)) continue;
          const k = `${x},${y},${z}`;
          if (!reachableKeySet.has(k)) {
            blockedKeySet.add(k);
          }
        }
      }
    }

    const sMinX = Math.max(VW.CONST.SEA_MIN_X, pos.x - maxSteps);
    const sMaxX = Math.min(VW.CONST.SEA_MAX_X, pos.x + maxSteps);
    const sMinZ = Math.max(VW.CONST.SEA_MIN_Z, pos.z - maxSteps);
    const sMaxZ = Math.min(VW.CONST.SEA_MAX_Z, pos.z + maxSteps);
    const seaY = VW.CONST.SEA_SURFACE_Y;
    for (let x = sMinX; x <= sMaxX; x++) {
      for (let z = sMinZ; z <= sMaxZ; z++) {
        if (!VW.isSeaXZ(x, z)) continue;
        const nearShore = (x >= VW.CONST.MIN_X - 1 && x <= VW.CONST.MAX_X + 1 && z >= VW.CONST.MIN_Z - 1 && z <= VW.CONST.MAX_Z + 1);
        if (!nearShore) continue;
        const k = `${x},${seaY},${z}`;
        if (!waterReachMap.has(k)) {
          blockedMarkers.push({ x, y: seaY, z, inWater: true });
        }
      }
    }

    return {
      reachableKeySet,
      blockedKeySet,
      waterReachMarkers: Array.from(waterReachMap.values()),
      blockedMarkers
    };
  }

  function getDigRangeDebugData() {
    const VW = window.VoxelWorld;
    const cells = [];
    if (!VW) return { cells };

    const pos = getRobotPos();
    const insideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    const blockedByState = Boolean(insideBld || AE.state.carriedChest);

    const aiReachableDigSet = new Set();
    if (!blockedByState) {
      if (isDiggableSoilCell(pos.x, pos.y + 1, pos.z)) {
        aiReachableDigSet.add(`${pos.x},${pos.y + 1},${pos.z}`);
      }
      HORIZ_WORLD_DIRS_8.forEach(({ dx, dz }) => {
        const tx = pos.x + dx, tz = pos.z + dz;
        if (!VW.isLandXZ(tx, tz)) return;
        if (isDiggableSoilCell(tx, pos.y + 1, tz)) aiReachableDigSet.add(`${tx},${pos.y + 1},${tz}`);
        if (isDiggableSoilCell(tx, pos.y, tz)) aiReachableDigSet.add(`${tx},${pos.y},${tz}`);
        if (isDiggableSoilCell(tx, pos.y - 1, tz)) aiReachableDigSet.add(`${tx},${pos.y - 1},${tz}`);
      });
    }

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          if (dx === 0 && dy === 0 && dz === 0) continue;
          const x = pos.x + dx, y = pos.y + dy, z = pos.z + dz;
          if (!VW.inBounds(x, y, z) || !VW.isSolid(x, y, z)) continue;

          const k = `${x},${y},${z}`;
          const isUnderSelf = (dx === 0 && dz === 0 && dy === -1);
          const physDiggable = !blockedByState && !isUnderSelf && isDiggableSoilCell(x, y, z);

          let tier = 'red';
          if (physDiggable && aiReachableDigSet.has(k)) {
            tier = 'green';
          } else if (physDiggable) {
            tier = 'yellow';
          }
          cells.push({ x, y, z, tier });
        }
      }
    }

    return { cells };
  }

  function buildBalloonArcLinePoints(sx, sy, sz, ex, ey, ez, dySign) {
    const pts = [];
    const span = Math.max(Math.abs(ex - sx), Math.abs(ey - sy), Math.abs(ez - sz));
    const segs = Math.max(4, Math.min(14, span * 2));
    const bowY = dySign > 0 ? Math.min(0.45, 0.16 + span * 0.04) : (dySign < 0 ? Math.min(0.35, 0.12 + span * 0.03) : 0);
    for (let i = 0; i <= segs; i++) {
      const p = i / segs;
      const py = sy + (ey - sy) * p + Math.sin(p * Math.PI) * bowY;
      pts.push({
        x: sx + (ex - sx) * p,
        y: py,
        z: sz + (ez - sz) * p,
        tier: 'green',
        inWater: false
      });
    }
    return pts;
  }

  function getAirRangeDebugData() {
    const VW = window.VoxelWorld;
    const lines = [];
    const yellowMarkers = [];
    const redMarkers = [];
    let aiAirLine = null;
    if (!VW || !isLegacyFacilitiesEnabled()) return { lines, yellowMarkers, redMarkers, aiAirLine };

    const pos = getRobotPos();
    const insideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    const origin = (insideBld && insideBld.id === 'balloon')
      ? { x: pos.x, y: pos.y, z: pos.z }
      : (VW.BALLOON_SPOT && !VW.BALLOON_SPOT.fallenOut
          ? { x: VW.BALLOON_SPOT.x, y: VW.BALLOON_SPOT.y, z: VW.BALLOON_SPOT.z }
          : { x: pos.x, y: pos.y, z: pos.z });

    const maxSteps = getMoveLimits().balloonMaxStep;
    const redSeen = new Set();
    const pushRed = (rx, ry, rz) => {
      const rk = `${rx},${ry},${rz}`;
      if (!redSeen.has(rk)) {
        redSeen.add(rk);
        redMarkers.push({ x: rx, y: ry, z: rz });
      }
    };

    BALLOON_WORLD_DIRS_26.forEach(d => {
      let cx = origin.x, cy = origin.y, cz = origin.z;
      let steps = 0;
      for (let s = 0; s < maxSteps; s++) {
        const res = canBalloonMoveStep(cx, cy, cz, d.dx, d.dy, d.dz);
        if (!res.ok) {
          if (d.dy === 0 || (d.dx === 0 && d.dz === 0)) {
            pushRed(cx + d.dx, cy + d.dy, cz + d.dz);
          }
          break;
        }
        cx = res.nx; cy = res.ny; cz = res.nz;
        steps++;
        if (res.willLand) break;
      }
      if (steps >= 1) {
        const isDiagVert = (d.dy !== 0 && (d.dx !== 0 || d.dz !== 0));
        const pts = isDiagVert
          ? buildBalloonArcLinePoints(origin.x, origin.y, origin.z, cx, cy, cz, d.dy)
          : [
              { x: origin.x, y: origin.y, z: origin.z, tier: 'green', inWater: false },
              { x: cx, y: cy, z: cz, tier: 'green', inWater: false }
            ];
        lines.push({ dirKey: d.key, isArc: isDiagVert, points: pts });
      }
    });

    if (typeof VW.isBalloonLandingForbidden === 'function') {
      const scanObjs = [
        ...(VW.BUILDINGS || []).filter(b => b && !b.fallenOut && b.id !== 'balloon'),
        ...(VW.getChests ? VW.getChests() : [])
      ];
      scanObjs.forEach(obj => {
        const oy = Number.isFinite(obj.y) ? Math.round(obj.y) : Math.round(obj.baseY || 0);
        for (let ox = -1; ox <= 1; ox++) {
          for (let oz = -1; oz <= 1; oz++) {
            const tx = obj.x + ox, tz = obj.z + oz;
            if (!VW.inBounds(tx, oy, tz)) continue;
            if (!VW.isSolid(tx, oy, tz) && VW.isSolid(tx, oy - 1, tz)) {
              pushRed(tx, oy, tz);
            }
          }
        }
      });
    }

    const plan = AE.state.lastAiMovePlan;
    if (plan && plan.isAirRoute && Array.isArray(plan.points) && plan.points.length >= 2) {
      aiAirLine = {
        points: plan.points.slice(),
        isTargetRoute: Boolean(plan.isTargetRoute),
        targetName: plan.targetName || ''
      };
    }

    return { lines, yellowMarkers, redMarkers, aiAirLine };
  }

  function buildSmoothArcPoints(sx, sy, sz, ex, ey, ez, isArc, inWaterLand) {
    const pts = [];
    const steps = isArc ? 12 : 8;
    const dx = ex - sx, dy = ey - sy, dz = ez - sz;
    const launchLift = isArc ? 0.35 : 0.12;
    for (let i = 0; i <= steps; i++) {
      const p = i / steps;
      const px = sx + dx * p;
      const pz = sz + dz * p;
      const py = sy + dy * (p * p) + Math.sin(p * Math.PI) * launchLift;
      pts.push({ x: px, y: py, z: pz, inWater: (i === steps && inWaterLand) });
    }
    return pts;
  }

  function getFallArcDebugData() {
    const VW = window.VoxelWorld;
    const arcs = [];
    if (!VW) return { arcs };

    const stats = getBodyStats();
    const pos = getRobotPos();
    const startPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
    const inWaterNow = Boolean(AE.state.inWater);
    if (inWaterNow) return { arcs };

    const insideBld = VW.getBuildingAt(pos.x, pos.y, pos.z);
    if (insideBld) {
      const exitOffsets = (insideBld.exitFaces === 'horiz8')
        ? HORIZ_WORLD_DIRS_8.map(d => ({ key: `EXIT_${d.key}`, dx: d.dx, dz: d.dz }))
        : ((Array.isArray(insideBld.entrances) && insideBld.entrances.length) ? insideBld.entrances : ['E'])
            .map(fKey => ENTRANCE_FACE_OFFSETS[fKey] ? { key: `EXIT_${fKey}`, dx: ENTRANCE_FACE_OFFSETS[fKey].dx, dz: ENTRANCE_FACE_OFFSETS[fKey].dz } : null)
            .filter(Boolean);

      exitOffsets.forEach(off => {
        const stepRes = evaluateSingleMoveStep(pos.x, pos.y, pos.z, off.dx, off.dz, startPosture, false, false, stats);
        if (!stepRes.ok) return;
        const ev = stepRes.ev;
        if ((ev.diffSub || 0) >= 0 && !ev.voidClearFall) return;
        const tier = ev.voidClearFall ? 'red' : classifyFallTierByRawDamage(stepRes.rawDamage);
        const landY = ev.voidClearFall ? VW.CONST.MIN_Y : ev.destY;
        arcs.push({
          dirKey: off.key,
          tier,
          rawDamage: stepRes.rawDamage,
          points: buildSmoothArcPoints(pos.x, pos.y, pos.z, stepRes.nx, landY, stepRes.nz, stepRes.arcUsed, Boolean(ev.enterWater)),
          landing: { x: stepRes.nx, y: landY, z: stepRes.nz, inWater: Boolean(ev.enterWater) }
        });
      });
      return { arcs };
    }

    HORIZ_WORLD_DIRS_8.forEach(({ key, dx, dz }) => {
      const stepRes = evaluateSingleMoveStep(pos.x, pos.y, pos.z, dx, dz, startPosture, false, false, stats);
      if (!stepRes.ok) return;
      const ev = stepRes.ev;
      if ((ev.diffSub || 0) >= 0 && !ev.voidClearFall) return;
      const tier = ev.voidClearFall ? 'red' : classifyFallTierByRawDamage(stepRes.rawDamage);
      const landY = ev.voidClearFall ? VW.CONST.MIN_Y : ev.destY;
      arcs.push({
        dirKey: key,
        tier,
        rawDamage: stepRes.rawDamage,
        points: buildSmoothArcPoints(pos.x, pos.y, pos.z, stepRes.nx, landY, stepRes.nz, stepRes.arcUsed, Boolean(ev.enterWater)),
        landing: { x: stepRes.nx, y: landY, z: stepRes.nz, inWater: Boolean(ev.enterWater) }
      });
    });

    return { arcs };
  }

  function buildDigCandidates(mode, px, py, pz, dx, dz, stats) {
    const VW = window.VoxelWorld;
    const list = [];
    const seen = new Set();

    const addCell = (cx, cy, cz, priority, isOverhead = false) => {
      const k = `${cx},${cy},${cz}`;
      if (seen.has(k) || !VW.inBounds(cx, cy, cz)) return;
      seen.add(k);
      list.push({ x: cx, y: cy, z: cz, priority, isOverhead });
    };

    if (mode === 'up') {
      addCell(px, py + stats.bodyHeight, pz, 100, true);
    } else if (dx !== 0 || dz !== 0) {
      if (mode === 'slant_up') {
        addCell(px + dx, py + 1, pz + dz, 100, false);
      } else if (mode === 'front') {
        if (AE.state.inWater) {
          addCell(px + dx, py + 1, pz + dz, 90, false);
          addCell(px + dx, py, pz + dz, 100, false);
        } else {
          addCell(px + dx, py, pz + dz, 100, false);
        }
      } else if (mode === 'down') {
        addCell(px + dx, py - 1, pz + dz, 100, false);
      }
    }

    list.sort((a, b) => a.priority - b.priority);
    return list;
  }

  function findFullBagSoilStackSpot(px, py, pz, baseRotY, stats) {
    const VW = window.VoxelWorld;
    const B = VW.CONST.BLOCK;
    const order = ['左', '右', '後'];
    for (let i = 0; i < order.length; i++) {
      const wd = relativeDirToWorldDir(order[i], baseRotY);
      const cx = px + wd.dx;
      const cz = pz + wd.dz;
      if (cx === px && cz === pz) continue;
      if (!VW.isLandXZ(cx, cz)) continue;
      if (VW.isBuilding(cx, py, cz)
          || (VW.isChestBlock && VW.isChestBlock(cx, py, cz))
          || (VW.isSignBlock && VW.isSignBlock(cx, py, cz))
          || (VW.isNatureBlock && VW.isNatureBlock(cx, py, cz))
          || isNaturalSpringBlockAt(cx, py, cz)) continue;
      const pf = findPlaceTargetFloorY(cx, py, cz, true);
      if (!pf.ok) continue;
      const fy = pf.floorY;
      if ((VW.isNatureBlock && VW.isNatureBlock(cx, fy, cz)) || isNaturalSpringBlockAt(cx, fy, cz)) continue;
      const belowBlk = VW.get(cx, fy - 1, cz);
      if (belowBlk === B.BUILDING || belowBlk === B.CHEST || belowBlk === B.SIGN || belowBlk === B.SPRING || belowBlk === B.NATURE
          || isNaturalSpringBlockAt(cx, fy - 1, cz)) continue;
      return { x: cx, y: fy, z: cz, rel: order[i] };
    }
    return null;
  }

  function recordSpringSpatialMemory(sp, actionType = 'use') {
    if (!sp) return;
    markKindRecognized('spring');
    recordSpatialPlace({
      key: `spring:${sp.x},${sp.y},${sp.z}`,
      kind: 'spring',
      id: `spring_${sp.x}_${sp.y}_${sp.z}`,
      code: '',
      name: '湧き水',
      label: '湧き水',
      x: sp.x, y: sp.y, z: sp.z,
      anchorX: sp.x, anchorY: sp.y, anchorZ: sp.z,
      actionType
    });
  }

  function recordChestSpatialMemory(chest, actionType = 'open') {
    if (!chest || !chest.id) return;
    markKindRecognized('chest');
    recordSpatialPlace({
      key: `chest:${chest.id}`,
      kind: 'chest',
      id: chest.id,
      code: chest.code || 'C1',
      name: '宝箱',
      label: formatChestCodeTag(chest, true),
      x: chest.x, y: chest.y, z: chest.z,
      anchorX: chest.x, anchorY: chest.y, anchorZ: chest.z,
      actionType
    });
  }

  // --- 目標切替ターン：新目標の方向へ向き直り理由を伝える（立ったままキョロキョロ look_far） ---
  function runGoalSwitchTurn(pos, stats, prevGoalText, newGoalText, newGoalTarget, reasonThought, dir, baseRotY, prevGoalTarget = '') {
    const VW = window.VoxelWorld;
    const insideBld = (!AE.state.inWater && VW) ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    const isClosedIndoor = Boolean(insideBld && insideBld.id !== 'balloon');

    if (!isClosedIndoor && VW) {
      const resolved = resolveMoveTargetGoal(newGoalTarget, pos, stats);
      let nextRot = null;
      if (resolved && Number.isFinite(resolved.anchorX) && Number.isFinite(resolved.anchorZ)
          && (resolved.anchorX !== pos.x || resolved.anchorZ !== pos.z)) {
        nextRot = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, resolved.anchorX, resolved.anchorZ, 1));
      } else if (dir && (dir.dx !== 0 || dir.dz !== 0)) {
        nextRot = snapRotTo8Dir(dir.rot);
      }
      if (nextRot !== null && typeof ROBOT !== 'undefined' && ROBOT) {
        ROBOT.rotY = nextRot;
        if (insideBld && insideBld.id === 'balloon') insideBld.facingYaw = nextRot;
      }
    }

    AE.state.isResting = false;
    standUpFromSitIfPossible(pos, stats);
    setCurrentGoal(newGoalText, newGoalTarget);
    scanVisibleVoxelsToMemory(pos, stats);
    saveState();

    const prevText = String(prevGoalText || '').trim();
    const showGoal = String(AE.state.currentGoal || newGoalTarget || '').trim();
    const reasonNote = reasonThought ? `（${reasonThought}）` : '';
    let prevNote = prevText ? `「${prevText}」から` : '';
    let nextLabel = showGoal;

    if (prevText && showGoal && prevText === showGoal) {
      const prevTgtDisp = formatGoalTargetBrief(prevGoalTarget);
      const nextTgtDisp = formatGoalTargetBrief(AE.state.currentGoalTarget || newGoalTarget);
      if (prevTgtDisp && nextTgtDisp && prevTgtDisp !== nextTgtDisp) {
        prevNote = `「${prevTgtDisp}」から`;
        nextLabel = showGoal.includes(nextTgtDisp) ? showGoal : `${nextTgtDisp}（${showGoal}）`;
      } else {
        prevNote = '';
      }
    }

    return {
      ok: true,
      isGoalSwitchTurn: true,
      fulfillmentGain: 0,
      motionHint: 'look_far',
      actionLabel: `💭 目標を「${nextLabel}」へ切り替えた`,
      physicalResult: `${prevNote}目標を「${nextLabel}」へ切り替えて向き直った${reasonNote}`
    };
  }

  // --- 未知種別の初回発見確認アクション（既知対象point時も向き直り＆目標・青矢印セット） ---
  function runPointAction(pos, stats, targetRaw, dir, baseRotY, incomingGoal = '', incomingGoalTarget = '') {
    const VW = window.VoxelWorld;
    const insideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld && insideBld.id !== 'balloon') {
      saveState();
      return {
        ok: false, motionHint: 'look',
        actionLabel: '👀 室内からは外の様子が見えなかった',
        physicalResult: `${getBuildingDisplayInfo(insideBld).name}の室内は壁に囲まれて外が見えないため、外へ出てから確認する必要がある`
      };
    }

    const candidates = findUnrecognizedVisibleTargets(pos, stats, baseRotY);
    const raw = String(targetRaw || '').trim();
    const hasExplicitTarget = Boolean(raw && raw !== 'なし' && raw.toLowerCase() !== 'none');
    const rawUpper = raw.toUpperCase();
    const codeMatch = rawUpper.match(/\[?([A-Z]\d+)\]?/);
    const wantCode = codeMatch ? codeMatch[1] : '';

    let picked = null;
    if (candidates.length > 0) {
      if (wantCode) {
        picked = candidates.find(c => c.code && c.code.toUpperCase() === wantCode) || null;
      }
      if (!picked && hasExplicitTarget) {
        const isPureSpringAlias = (raw.includes('湧き水') || raw.toLowerCase().includes('spring')) && !hasExplicitNatureName(raw);
        const natHintObj = (!isPureSpringAlias && typeof VW.findNatureObjectByTarget === 'function')
          ? VW.findNatureObjectByTarget(raw)
          : null;
        picked = candidates.find(c =>
          (c.label && raw.includes(c.label))
          || (c.kind === 'balloon' && raw.includes('気球'))
          || (c.kind === 'chest' && (raw.includes('宝箱') || raw.includes('箱')))
          || (c.kind === 'building' && (raw.includes('建物') || raw.includes(c.name)))
          || (c.kind === 'nature' && (
            raw.includes(c.name)
            || Boolean(natHintObj && (
              (natHintObj.id && c.id === natHintObj.id)
              || (natHintObj.code && c.code && String(c.code).toUpperCase() === String(natHintObj.code).toUpperCase())
            ))
          ))
          || (c.kind === 'item' && raw.includes(c.name))
        ) || null;
      }
      if (!picked && !hasExplicitTarget) {
        if (dir && dir.rel && dir.rel !== 'なし') {
          picked = candidates.find(c => c.rel === dir.rel) || null;
        }
        if (!picked) picked = candidates[0];
      }
    }

    if (picked) {
      const lookYaw = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, picked.x, picked.z, 1));
      if (typeof ROBOT !== 'undefined' && ROBOT) {
        ROBOT.rotY = lookYaw;
        if (insideBld && insideBld.id === 'balloon') insideBld.facingYaw = lookYaw;
      }
      markTargetRecognized(picked.key, picked.kindKey);
      if (picked.kind === 'balloon') AE.state.discoveredBalloon = true;
      if (picked.kind === 'chest') {
        if (!AE.state.discoveredChests) AE.state.discoveredChests = {};
        AE.state.discoveredChests[picked.id] = true;
      }
      if (picked.kind === 'nature' && typeof VW.getNatureObjects === 'function') {
        const foundNature = VW.getNatureObjects().find(o => o && o.id === picked.id);
        if (foundNature) recordNatureSpatialMemory(foundNature, 'point');
      }

      const pickedTargetCode = picked.code ? `[${picked.code}]` : picked.label;
      // 歩行で届かない空中対象は目標に設定しない（近づけない対象への誤誘導防止）
      const goalPolicy = picked.walkUnreachable
        ? { keptPrevGoal: false }
        : applyPointGoalPolicy(incomingGoal, incomingGoalTarget, pickedTargetCode, picked.label);

      const firstDiscovery = consumeFirstSuccessReaction('discovery', picked.key || picked.kindKey || picked.id);
      scanVisibleVoxelsToMemory(pos, stats);
      saveState();

      return {
        ok: true, fulfillmentGain: 0, motionHint: 'point',
        firstSuccessReaction: firstDiscovery,
        pointDiscovery: {
          key: picked.key,
          kind: picked.kind,
          label: picked.label,
          discoverWord: picked.discoverWord,
          x: picked.x, y: picked.y, z: picked.z
        },
        actionLabel: `✨ ${picked.discoverWord} ${picked.label}を確認した`,
        physicalResult: goalPolicy.keptPrevGoal
          ? `${picked.rel}に見える${picked.label}を確認して覚えた`
          : (picked.walkUnreachable
            ? `${picked.rel}の空の高いところに浮かぶ${picked.label}を確認して覚えた`
            : `${picked.rel}に見える${picked.label}に狙いを定めて確認した（次はそこへ向かって詳しく調べられる）`)
      };
    }

    if (hasExplicitTarget) {
      const knownGoal = resolveMoveTargetGoal(raw, pos, stats);
      const knownLabel = knownGoal ? (knownGoal.label || knownGoal.name) : raw;
      const knownCoord = getGoalBodyCoord(knownGoal);
      if (knownCoord && (knownCoord.x !== pos.x || knownCoord.z !== pos.z) && typeof ROBOT !== 'undefined' && ROBOT) {
        const yawK = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, knownCoord.x, knownCoord.z, 1));
        ROBOT.rotY = yawK;
        if (insideBld && insideBld.id === 'balloon') insideBld.facingYaw = yawK;
      }
      let keptPrevGoalKnown = false;
      const knownGoalWalkBlocked = Boolean(knownGoal && !getMoveGoalAccessStatus(knownGoal).ok);
      if (knownGoal) {
        const gCode = (knownGoal.building ? (getBuildingDisplayInfo(knownGoal.building).code || knownGoal.building.code)
          : (knownGoal.chest ? knownGoal.chest.code : (knownGoal.code || ''))) || raw;
        const gToken = gCode.startsWith('[') ? gCode : (/^[A-Z]\d+$/i.test(gCode) ? `[${gCode}]` : gCode);
        if (knownGoalWalkBlocked) {
          keptPrevGoalKnown = false;
        } else {
          const goalPolicyK = applyPointGoalPolicy(incomingGoal, incomingGoalTarget, gToken, knownLabel);
          keptPrevGoalKnown = Boolean(goalPolicyK.keptPrevGoal);
        }
      }
      scanVisibleVoxelsToMemory(pos, stats);
      saveState();
      if (insideBld && insideBld.id === 'balloon') {
        const bestExit = findBestBalloonExitRel(pos, baseRotY, knownGoal ? knownGoal.anchorX : null, knownGoal ? knownGoal.anchorZ : null);
        const balloonHint = bestExit
          ? `すぐ近くにいるならdir:${bestExit}・target:降りるで気球から降りて歩いて調べられる`
          : '先に下や斜め下へ降下して着陸してから気球を降りて調べられる';
        return {
          ok: false, fulfillmentGain: 0, motionHint: 'look_far',
          actionLabel: `👀 ${knownLabel}を見定めた（着陸して降りて調べる）`,
          physicalResult: keptPrevGoalKnown
            ? `${knownLabel}の方を向いて確認した（${balloonHint}）`
            : `${knownLabel}の方を向いて目標に定めた（${balloonHint}）`
        };
      }
      if (knownGoalWalkBlocked) {
        return {
          ok: true, fulfillmentGain: 0, motionHint: 'look_far',
          actionLabel: `👀 ${knownLabel}の方を確認した`,
          physicalResult: `${knownLabel}は空の高いところに浮かんでいて、歩いては届かなさそうだと確認した`
        };
      }
      return {
        ok: true, fulfillmentGain: 0, motionHint: 'look_far',
        actionLabel: keptPrevGoalKnown ? `👀 ${knownLabel}の方を確認した` : `👀 ${knownLabel}の方を向いて目標に定めた`,
        physicalResult: keptPrevGoalKnown
          ? `${knownLabel}の方を向いて様子を確認した`
          : `${knownLabel}の方を向いて目標に定めた（次はmoveで近づいて調べられる）`
      };
    }

    if (dir && (dir.dx !== 0 || dir.dz !== 0) && typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = snapRotTo8Dir(dir.rot);
      if (insideBld && insideBld.id === 'balloon') insideBld.facingYaw = ROBOT.rotY;
    }
    scanVisibleVoxelsToMemory(pos, stats);
    saveState();
    const dirTxt = (dir && dir.rel && dir.rel !== 'なし') ? dir.rel : '前';
    return {
      ok: true, fulfillmentGain: 0, motionHint: 'look_far',
      actionLabel: `👀 ${dirTxt}の周囲を落ち着いて確認した`,
      physicalResult: `${dirTxt}の方向を見わたして周囲の様子を確かめた`
    };
  }

  // --- 湧き水で空の水ボトルへ水を入れる処理（1ターン消費・所定アクション記憶登録） ---
  function runFillEmptyWaterBottle(nearSpring, pos, stats, reqN = 1) {
    const VW = window.VoxelWorld;
    const emptyHave = countBagItem('empty_water_bottle');
    if (emptyHave <= 0) return null;
    if (typeof ROBOT !== 'undefined' && ROBOT && (nearSpring.x !== pos.x || nearSpring.z !== pos.z)) {
      ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, nearSpring.x, nearSpring.z, 1));
    }
    const wantCnt = Math.max(1, Math.min(emptyHave, reqN));
    let filled = 0;
    for (let i = 0; i < wantCnt; i++) {
      if (removeBagItem('empty_water_bottle', 1) <= 0) break;
      const added = addBagItem('water_bottle', 1);
      if (added <= 0) {
        addBagItem('empty_water_bottle', 1);
        break;
      }
      filled++;
    }
    if (filled <= 0) {
      saveState();
      return {
        ok: false, motionHint: 'idle',
        actionLabel: '💧 持ち物がいっぱいで水を汲めなかった',
        physicalResult: '持ち物の空き枠がなく、空の水ボトルに水を入れられなかった'
      };
    }
    recordSpringSpatialMemory(nearSpring, 'fill');
    if (['spring', 'drink'].includes(normalizeGoalKey(AE.state.currentGoalTarget))) clearCurrentGoal();
    const firstItemUse = consumeFirstSuccessReaction('itemUse', 'empty_water_bottle');
    saveState();
    const qtyNote = filled > 1 ? `×${filled}` : '';
    return {
      ok: true, fulfillmentGain: 0,
      firstSuccessReaction: firstItemUse,
      motionHint: firstItemUse ? 'joy' : 'pickup',
      importantMemo: '湧き水で空の水ボトルに水を入れて水ボトルへ戻せる',
      outcomeMemo: `成功：空の水ボトルに水を入れた${qtyNote}`,
      actionLabel: `💧 空の水ボトルに水を入れた${qtyNote}`,
      physicalResult: `湧き水で空の水ボトルに水を入れた（水ボトル+${filled}）`
    };
  }

  // --- 施設：保管庫の室内預け入れ・取り出し処理 ---
  function runInsideStorage(pos, stats, targetRaw, reqN, forceStoreOnly = false, bldObj = null) {
    AE.state.storage = normalizeStorageObj(AE.state.storage);
    if (!Array.isArray(AE.state.storedChests)) AE.state.storedChests = [];
    const storageBld = bldObj || (window.VoxelWorld && window.VoxelWorld.STORAGE_SPOT) || { id: 'storage', name: '保管庫', x: pos.x, y: pos.y, z: pos.z };
    const bagBeforeMap = getBagCountsMap();
    const storageBeforeMap = Object.assign({}, AE.state.storage);
    const distXZ = Math.max(Math.abs(pos.x - storageBld.x), Math.abs(pos.z - storageBld.z));
    const dy = pos.y - (Number.isFinite(storageBld.y) ? storageBld.y : (storageBld.baseY || 0));
    const posCheckOk = (distXZ === 0 && dy === 0 && AE.state.insideBuildingId === storageBld.id);

    const tgtStr = String(targetRaw || '').trim();
    const wantTake = !forceStoreOnly && (tgtStr.includes('取') || tgtStr.includes('出') || tgtStr.toLowerCase().includes('take'));
    const wantAll = isWantAllText(tgtStr);
    const wantChest = isChestTargetText(tgtStr);
    const requestedIds = resolveItemAliases(tgtStr);

    if (AE.state.carriedChest) {
      const shouldStoreChest = forceStoreOnly || wantChest || wantAll
        || tgtStr.includes('預') || tgtStr.includes('入') || tgtStr.includes('しま')
        || !tgtStr || tgtStr === 'なし';
      if (shouldStoreChest && !wantTake) {
        const ch = JSON.parse(JSON.stringify(AE.state.carriedChest));
        ch.opened = false;
        ch.inspected = true;
        AE.state.storedChests.push(ch);
        AE.state.carriedChest = null;
        const gKeySt = normalizeGoalKey(AE.state.currentGoalTarget);
        if (gKeySt === 'bld:storage' || gKeySt.startsWith('chest:')) clearCurrentGoal();
        saveState();
        recordTransferAudit({
          containerType: 'storage', containerId: storageBld.id, containerName: storageBld.name || '保管庫',
          action: 'store', aiDir: '室内', distXZ, dy, posCheckOk, dirCheckOk: true,
          executed: true,
          bagBeforeMap, containerBeforeMap: storageBeforeMap, containerAfterMap: Object.assign({}, AE.state.storage),
          fromPos: pos, toPos: { x: storageBld.x, y: storageBld.y || 0, z: storageBld.z }
        });
        const chTag = formatChestCodeTag(ch, true);
        return {
          ok: true, fulfillmentGain: 0, motionHint: 'carry',
          flashStorageItemId: '__all__',
          importantMemo: '[F2]保管庫の中では複数種類や「すべて」、抱えた空の宝箱を預けたり取り出したりできる',
          outcomeMemo: `成功：保管庫へ空の${chTag}を預けた`,
          actionLabel: `📦 保管庫へ空の${chTag}を預けた`,
          physicalResult: `抱えていた空の${chTag}を保管庫へ預けた（いまの中身:${getStorageSummaryJa(false)}）`
        };
      }
      saveState();
      return {
        ok: true, fulfillmentGain: 0, motionHint: 'carry',
        actionLabel: '📦 保管庫の中を確認した（両手に空の宝箱）',
        physicalResult: `空の宝箱を抱えたまま保管庫の中にいる。place / target:宝箱 で保管庫へ預けられる（いまの中身:${getStorageSummaryJa(false)}）`
      };
    }

    const bagCounts = getBagCountsMap();
    const bagTotal = Object.keys(bagCounts).reduce((a, k) => a + bagCounts[k], 0);
    const stTotal = getStorageTotalCount();

    if (wantTake && wantChest && requestedIds.length === 0) {
      if (AE.state.storedChests.length <= 0) {
        saveState();
        recordTransferAudit({
          containerType: 'storage', containerId: storageBld.id, containerName: storageBld.name || '保管庫',
          action: 'take', aiDir: '室内', distXZ, dy, posCheckOk, dirCheckOk: true,
          executed: false, blockedLegally: true, reason: '預けた宝箱なし',
          bagBeforeMap, containerBeforeMap: storageBeforeMap, containerAfterMap: Object.assign({}, AE.state.storage),
          fromPos: pos, toPos: { x: storageBld.x, y: storageBld.y || 0, z: storageBld.z }
        });
        return {
          ok: false, motionHint: 'look',
          actionLabel: '📦 保管庫に預けた宝箱がなかった',
          physicalResult: `保管庫に空の宝箱は預けられていなかった（中身:${getStorageSummaryJa(false)}）`
        };
      }
      const codeMatch = tgtStr.toUpperCase().match(/C\d+/);
      let pickIdx = 0;
      if (codeMatch) {
        const idxByCode = AE.state.storedChests.findIndex(c => c && String(c.code || '').toUpperCase() === codeMatch[0]);
        if (idxByCode >= 0) pickIdx = idxByCode;
      }
      const takenCh = AE.state.storedChests.splice(pickIdx, 1)[0];
      takenCh.opened = false;
      takenCh.inspected = true;
      AE.state.carriedChest = takenCh;
      if (normalizeGoalKey(AE.state.currentGoalTarget) === 'bld:storage') clearCurrentGoal();
      saveState();
      recordTransferAudit({
        containerType: 'storage', containerId: storageBld.id, containerName: storageBld.name || '保管庫',
        action: 'take', aiDir: '室内', distXZ, dy, posCheckOk, dirCheckOk: true,
        executed: true,
        bagBeforeMap, containerBeforeMap: storageBeforeMap, containerAfterMap: Object.assign({}, AE.state.storage),
        fromPos: pos, toPos: { x: storageBld.x, y: storageBld.y || 0, z: storageBld.z }
      });
      const chTag = formatChestCodeTag(takenCh, true);
      return {
        ok: true, fulfillmentGain: 0, motionHint: 'carry',
        flashStorageItemId: '__all__',
        importantMemo: '[F2]保管庫に預けた空の宝箱は両手が空いている時に1個抱えて取り出せる',
        outcomeMemo: `成功：保管庫から空の${chTag}を抱えて取り出した`,
        actionLabel: `🧰 保管庫から空の${chTag}を抱えて取り出した`,
        physicalResult: `保管庫から空の${chTag}を1個取り出して両手で抱えた（残り中身:${getStorageSummaryJa(false)}）`
      };
    }

    if (wantTake || (!forceStoreOnly && bagTotal === 0 && stTotal > 0)) {
      const availKeys = Object.keys(AE.state.storage).filter(k => (AE.state.storage[k] || 0) > 0);
      if (!availKeys.length) {
        if (AE.state.storedChests.length > 0 && (wantTake || wantAll)) {
          const takenCh = AE.state.storedChests.shift();
          takenCh.opened = false;
          takenCh.inspected = true;
          AE.state.carriedChest = takenCh;
          if (normalizeGoalKey(AE.state.currentGoalTarget) === 'bld:storage') clearCurrentGoal();
          saveState();
          recordTransferAudit({
            containerType: 'storage', containerId: storageBld.id, containerName: storageBld.name || '保管庫',
            action: 'take', aiDir: '室内', distXZ, dy, posCheckOk, dirCheckOk: true,
            executed: true,
            bagBeforeMap, containerBeforeMap: storageBeforeMap, containerAfterMap: Object.assign({}, AE.state.storage),
            fromPos: pos, toPos: { x: storageBld.x, y: storageBld.y || 0, z: storageBld.z }
          });
          const chTag = formatChestCodeTag(takenCh, true);
          return {
            ok: true, fulfillmentGain: 0, motionHint: 'carry',
            flashStorageItemId: '__all__',
            actionLabel: `🧰 保管庫から空の${chTag}を抱えて取り出した`,
            physicalResult: `保管庫から空の${chTag}を1個取り出して両手で抱えた（残り中身:${getStorageSummaryJa(false)}）`
          };
        }
        saveState();
        recordTransferAudit({
          containerType: 'storage', containerId: storageBld.id, containerName: storageBld.name || '保管庫',
          action: 'take', aiDir: '室内', distXZ, dy, posCheckOk, dirCheckOk: true,
          executed: false, blockedLegally: true, reason: '保管庫が空',
          bagBeforeMap, containerBeforeMap: storageBeforeMap, containerAfterMap: Object.assign({}, AE.state.storage),
          fromPos: pos, toPos: { x: storageBld.x, y: storageBld.y || 0, z: storageBld.z }
        });
        return { ok: false, motionHint: 'look', actionLabel: '📦 保管庫は空っぽだった', physicalResult: '保管庫の中を見たが空っぽだった' };
      }

      const targetKeys = wantAll
        ? availKeys
        : (requestedIds.length > 0 ? requestedIds : availKeys);
      const isBatchMode = wantAll || requestedIds.length !== 1;
      const takenList = [];
      let blockedByFull = false;
      let partialByShortage = false;

      targetKeys.forEach(itemKey => {
        const avail = AE.state.storage[itemKey] || 0;
        if (avail <= 0) { partialByShortage = true; return; }
        const addable = getMaxAddableQty(itemKey);
        if (addable <= 0) { blockedByFull = true; return; }
        const wantQty = isBatchMode ? (reqN > 1 ? Math.min(avail, reqN) : avail) : Math.min(avail, reqN);
        if (!isBatchMode && reqN > avail) partialByShortage = true;
        if (addable < wantQty) blockedByFull = true;
        const takeCnt = Math.max(1, Math.min(avail, addable, wantQty));
        AE.state.storage[itemKey] -= takeCnt;
        if (AE.state.storage[itemKey] <= 0) delete AE.state.storage[itemKey];
        addBagItem(itemKey, takeCnt);
        takenList.push({ id: itemKey, name: formatItemName(itemKey, false), count: takeCnt });
      });

      if (!takenList.length) {
        saveState();
        const reasonStr = blockedByFull ? '持ち物満杯' : '対象在庫なし';
        recordTransferAudit({
          containerType: 'storage', containerId: storageBld.id, containerName: storageBld.name || '保管庫',
          action: 'take', aiDir: '室内', distXZ, dy, posCheckOk, dirCheckOk: true,
          executed: false, blockedLegally: true, reason: reasonStr,
          bagBeforeMap, containerBeforeMap: storageBeforeMap, containerAfterMap: Object.assign({}, AE.state.storage),
          fromPos: pos, toPos: { x: storageBld.x, y: storageBld.y || 0, z: storageBld.z }
        });
        if (blockedByFull) {
          return { ok: false, motionHint: 'idle', actionLabel: '📦 持ち物がいっぱいで取り出せなかった', physicalResult: '持ち物がいっぱいで保管庫から取り出せなかった' };
        }
        const wantName = requestedIds.length ? requestedIds.map(id => formatItemName(id, false)).join('・') : '取り出せるもの';
        return { ok: false, motionHint: 'look', actionLabel: `📦 保管庫に${wantName}がなかった`, physicalResult: `保管庫の中を見たが、${wantName}がなかった（中身:${getStorageSummaryJa(false)}）` };
      }

      if (normalizeGoalKey(AE.state.currentGoalTarget) === 'bld:storage') clearCurrentGoal();
      saveState();
      recordTransferAudit({
        containerType: 'storage', containerId: storageBld.id, containerName: storageBld.name || '保管庫',
        action: 'take', aiDir: '室内', distXZ, dy, posCheckOk, dirCheckOk: true,
        executed: true, partial: blockedByFull || partialByShortage,
        reason: blockedByFull ? '満杯で一部' : (partialByShortage ? '在庫上限まで' : ''),
        bagBeforeMap, containerBeforeMap: storageBeforeMap, containerAfterMap: Object.assign({}, AE.state.storage),
        fromPos: pos, toPos: { x: storageBld.x, y: storageBld.y || 0, z: storageBld.z }
      });
      const summaryTxt = takenList.map(t => `${t.name}×${t.count}`).join('・');
      const fullNote = blockedByFull ? '（持ち物がいっぱいになり残りは保管庫に置いた）' : '';
      const craftInfo = tryAutoCraftFishingRod();
      if (craftInfo.crafted) saveState();
      return applyAutoCraftNoteToResult({
        ok: true, fulfillmentGain: 0, motionHint: 'pickup',
        flashStorageItemId: takenList.length === 1 ? takenList[0].id : '__all__',
        importantMemo: '[F2]保管庫の中では複数種類や「すべて」、抱えた空の宝箱を預けたり取り出したりできる',
        outcomeMemo: `成功：保管庫から${summaryTxt}を取り出した`,
        actionLabel: `📦 保管庫から${summaryTxt}を取り出した`,
        physicalResult: `保管庫から${summaryTxt}を一気に取り出した${fullNote}（残り中身:${getStorageSummaryJa(false)}）`
      }, craftInfo);
    }

    const storableIds = Object.keys(bagCounts).filter(id => hasTag(id, '保管できる') && bagCounts[id] > 0);
    const shouldStore = forceStoreOnly
      || wantAll
      || requestedIds.length > 0
      || tgtStr.includes('預')
      || tgtStr.includes('入')
      || tgtStr.includes('整理')
      || tgtStr.toLowerCase().includes('store');

    if (shouldStore) {
      let targetIds;
      if (wantAll) {
        targetIds = storableIds;
      } else if (requestedIds.length > 0) {
        targetIds = requestedIds;
      } else {
        const nonConsumable = storableIds.filter(id => id !== 'onigiri' && id !== 'water_bottle');
        targetIds = nonConsumable.length > 0 ? nonConsumable : storableIds;
      }

      const isBatchMode = wantAll || requestedIds.length !== 1;
      const putList = [];
      let partialShort = false;
      targetIds.forEach(itemId => {
        if (!hasTag(itemId, '保管できる')) return;
        const have = countBagItem(itemId);
        if (have <= 0) { partialShort = true; return; }
        if (!isBatchMode && reqN > have) partialShort = true;
        const wantQty = isBatchMode ? (reqN > 1 ? Math.min(have, reqN) : have) : Math.min(have, reqN);
        const putCnt = Math.max(1, Math.min(have, wantQty));
        const removed = removeBagItem(itemId, putCnt);
        if (removed > 0) {
          AE.state.storage[itemId] = (AE.state.storage[itemId] || 0) + removed;
          putList.push({ id: itemId, name: formatItemName(itemId, false), count: removed });
        }
      });

      if (!putList.length) {
        saveState();
        recordTransferAudit({
          containerType: 'storage', containerId: storageBld.id, containerName: storageBld.name || '保管庫',
          action: 'store', aiDir: '室内', distXZ, dy, posCheckOk, dirCheckOk: true,
          executed: false, blockedLegally: true, reason: '預け対象なし',
          bagBeforeMap, containerBeforeMap: storageBeforeMap, containerAfterMap: Object.assign({}, AE.state.storage),
          fromPos: pos, toPos: { x: storageBld.x, y: storageBld.y || 0, z: storageBld.z }
        });
        const missName = requestedIds.length ? requestedIds.map(id => formatItemName(id, false)).join('・') : '預けられる持ち物';
        return {
          ok: false, motionHint: 'idle',
          actionLabel: `📦 ${missName}を持っていない`,
          physicalResult: `持ち物に${missName}がないため保管庫へ預けられなかった`
        };
      }

      if (normalizeGoalKey(AE.state.currentGoalTarget) === 'bld:storage') clearCurrentGoal();
      saveState();
      recordTransferAudit({
        containerType: 'storage', containerId: storageBld.id, containerName: storageBld.name || '保管庫',
        action: 'store', aiDir: '室内', distXZ, dy, posCheckOk, dirCheckOk: true,
        executed: true, partial: partialShort,
        reason: partialShort ? '所持数まで' : '',
        bagBeforeMap, containerBeforeMap: storageBeforeMap, containerAfterMap: Object.assign({}, AE.state.storage),
        fromPos: pos, toPos: { x: storageBld.x, y: storageBld.y || 0, z: storageBld.z }
      });
      const summaryTxt = putList.map(p => `${p.name}×${p.count}`).join('・');
      return {
        ok: true, fulfillmentGain: 0, motionHint: 'carry',
        flashStorageItemId: putList.length === 1 ? putList[0].id : '__all__',
        importantMemo: '[F2]保管庫の中では複数種類や「すべて」、抱えた空の宝箱を預けたり取り出したりできる',
        outcomeMemo: `成功：保管庫へ${summaryTxt}を預けた`,
        actionLabel: `📦 保管庫へ${summaryTxt}を預けた`,
        physicalResult: `保管庫へ${summaryTxt}をまとめて預けた（いまの中身:${getStorageSummaryJa(false)}）`
      };
    }

    saveState();
    return {
      ok: true, fulfillmentGain: 0, motionHint: 'look',
      importantMemo: '[F2]保管庫の中では複数種類や「すべて」、抱えた空の宝箱を預けたり取り出したりできる',
      actionLabel: '📦 保管庫の中を確認した',
      physicalResult: `保管庫の中にいる。いまの中身は「${getStorageSummaryJa(false)}」`
    };
  }

  // --- 施設：交換所のあふれアイテム落下先（周囲8マス安全探索） ---
  function findExchangeDropSpot(pos, ex, dropItemId) {
    const VW = window.VoxelWorld;
    if (!VW || !pos) return null;
    const B = VW.CONST.BLOCK;

    const dirMap = {
      E: { dx: 1, dz: 0 },
      W: { dx: -1, dz: 0 },
      S: { dx: 0, dz: 1 },
      N: { dx: 0, dz: -1 }
    };
    const ordered = [];
    const pushUnique = (dx, dz) => {
      if (!ordered.some(o => o.dx === dx && o.dz === dz)) ordered.push({ dx, dz });
    };

    const frontKey = (ex && typeof ex.frontDir === 'string' && dirMap[ex.frontDir.toUpperCase()])
      ? ex.frontDir.toUpperCase()
      : ((ex && Array.isArray(ex.entrances) && ex.entrances[0] && dirMap[String(ex.entrances[0]).toUpperCase()])
        ? String(ex.entrances[0]).toUpperCase()
        : 'E');
    if (dirMap[frontKey]) pushUnique(dirMap[frontKey].dx, dirMap[frontKey].dz);
    ['E', 'S', 'N', 'W'].forEach(k => pushUnique(dirMap[k].dx, dirMap[k].dz));
    [
      { dx: 1, dz: 1 }, { dx: 1, dz: -1 },
      { dx: -1, dz: 1 }, { dx: -1, dz: -1 }
    ].forEach(o => pushUnique(o.dx, o.dz));

    let best = null;
    for (let i = 0; i < ordered.length; i++) {
      const tx = pos.x + ordered[i].dx;
      const tz = pos.z + ordered[i].dz;
      if (!VW.isLandXZ(tx, tz)) continue;
      if (VW.isBuilding(tx, pos.y, tz)) continue;
      if (VW.isChestBlock && VW.isChestBlock(tx, pos.y, tz)) continue;
      if (VW.isSignBlock && VW.isSignBlock(tx, pos.y, tz)) continue;

      const pf = findPlaceTargetFloorY(tx, pos.y, tz, true);
      if (!pf.ok) continue;
      const fy = pf.floorY;
      const belowBlk = VW.get(tx, fy - 1, tz);
      if (belowBlk === B.BUILDING || belowBlk === B.CHEST || belowBlk === B.SIGN || belowBlk === B.SPRING || belowBlk === B.AIR) {
        continue;
      }

      const itemsAtCell = (VW.items || []).filter(it => it && it.count > 0 && it.x === tx && it.y === fy && it.z === tz);
      const hasOtherItem = itemsAtCell.some(it => it.id !== dropItemId);
      const sameHeight = (fy === pos.y);
      const tier = (hasOtherItem ? 2 : 0) + (sameHeight ? 0 : 1);
      if (!best || tier < best.tier) {
        best = { x: tx, y: fy, z: tz, tier, sameHeight, hasOtherItem };
        if (tier === 0) break;
      }
    }
    return best;
  }

  // --- 施設：交換所の室内取引処理 ---
  function runInsideExchange(pos, stats, ex, targetRaw, lifeObj) {
    const VW = window.VoxelWorld;
    const bagBeforeMap = getBagCountsMap();
    const depBefore = AE.state.exchangeSoilDeposited || 0;
    const distXZ = Math.max(Math.abs(pos.x - ex.x), Math.abs(pos.z - ex.z));
    const dy = pos.y - (Number.isFinite(ex.y) ? ex.y : (ex.baseY || 0));
    const posCheckOk = (distXZ === 0 && dy === 0 && AE.state.insideBuildingId === ex.id);

    const tgt = String(targetRaw || '').toLowerCase();
    const wantSpring = tgt.includes('湧き水') || tgt.includes('spring') || tgt.includes('宝石') || tgt.includes('gem') || tgt.includes('i4') || tgt.includes('i5');
    const wantWater  = tgt.includes('水') || tgt.includes('water') || tgt.includes('i2');
    const wantFood   = tgt.includes('おにぎり') || tgt.includes('onigiri') || tgt.includes('食') || tgt.includes('i1');

    const heldGems = countBagItem('gem');
    const heldSoils = countBagItem('soil');
    const curDep = AE.state.exchangeSoilDeposited || 0;
    const needTotal = ex.needSoil || 5;
    const exLbl = formatBldLabel(ex, true, false);
    const exchangeMemo = `外の地面を掘って集めた土×${needTotal}を${exLbl}へ持ち込むと水かおにぎり、宝石×1で湧き水と交換できる`;

    if ((wantSpring && heldGems > 0) || (!wantWater && !wantFood && heldGems > 0 && (heldSoils + curDep < needTotal))) {
      const addableSpring = getBagAddableQtyAfterRemove('gem', 1, 'spring_item');
      const dropSpot = (addableSpring >= 1) ? null : findExchangeDropSpot(pos, ex, 'spring_item');
      if (addableSpring < 1 && !dropSpot) {
        saveState();
        recordTransferAudit({
          containerType: 'exchange', containerId: ex.id, containerName: ex.name || '交換所',
          action: 'exchange', aiDir: '室内', distXZ, dy, posCheckOk, dirCheckOk: true,
          executed: false, blockedLegally: true, exchangeTotalOk: true,
          reason: '持ち物満杯かつ周囲8マスに空きなし',
          bagBeforeMap, containerBeforeMap: { soil: depBefore }, containerAfterMap: { soil: depBefore },
          fromPos: pos, toPos: { x: ex.x, y: ex.y || 0, z: ex.z }
        });
        return {
          ok: false, fulfillmentGain: 0, motionHint: 'idle',
          importantMemo: exchangeMemo,
          actionLabel: '🏪 持ち物も周囲もいっぱいで交換できなかった',
          physicalResult: '持ち物がいっぱいで交換所の周囲にも物を置ける空きマスがないため、宝石を使わず交換を中止した'
        };
      }
      removeBagItem('gem', 1);
      const added = addBagItem('spring_item', 1);
      const dropped = 1 - added;
      if (dropped > 0 && dropSpot) {
        VW.addItem('spring_item', dropSpot.x, dropSpot.y, dropSpot.z, dropped);
        markKindRecognized('item:spring_item');
        recordSpatialPlace({
          key: `item:spring_item:${dropSpot.x},${dropSpot.y},${dropSpot.z}`,
          kind: 'item',
          id: 'spring_item',
          code: (ITEM_TAGS.spring_item && ITEM_TAGS.spring_item.code) || '',
          name: formatItemName('spring_item', false),
          label: formatItemName('spring_item', true),
          x: dropSpot.x, y: dropSpot.y, z: dropSpot.z,
          anchorX: dropSpot.x, anchorY: dropSpot.y, anchorZ: dropSpot.z,
          actionType: 'exchange_drop'
        });
      }
      if (normalizeGoalKey(AE.state.currentGoalTarget) === 'bld:exchange') clearCurrentGoal();
      const firstExchange = consumeFirstSuccessReaction('rule', 'exchange:spring_item');
      saveState();
      recordTransferAudit({
        containerType: 'exchange', containerId: ex.id, containerName: ex.name || '交換所',
        action: 'exchange', aiDir: '室内', distXZ, dy, posCheckOk, dirCheckOk: true,
        executed: true, partial: dropped > 0, exchangeTotalOk: true,
        bagBeforeMap, containerBeforeMap: { soil: depBefore }, containerAfterMap: { soil: AE.state.exchangeSoilDeposited || 0 },
        fromPos: pos, toPos: { x: ex.x, y: ex.y || 0, z: ex.z }
      });
      const dropNote = dropped > 0 ? '（持ち物がいっぱいのため交換所の外に置いた）' : '';
      return {
        ok: true, fulfillmentGain: 0,
        firstSuccessReaction: firstExchange,
        motionHint: firstExchange ? 'joy' : 'pickup',
        flashExchangeKey: 'spring',
        importantMemo: exchangeMemo,
        outcomeMemo: '成功：交換所で宝石を湧き水と交換した',
        actionLabel: '⛲ 交換所で宝石を湧き水と交換した',
        physicalResult: `交換所で宝石1個を「湧き水のもと」1個と交換した${dropNote}`
      };
    }

    if (heldSoils > 0 || curDep >= needTotal) {
      const potentialTotal = curDep + heldSoils;
      if (potentialTotal >= needTotal) {
        let chosenId = 'onigiri';
        if (wantWater) chosenId = 'water_bottle';
        else if (wantFood) chosenId = 'onigiri';
        else {
          const th = lifeObj ? (lifeObj.thirst ?? 100) : 100;
          const hu = lifeObj ? (lifeObj.hunger ?? 100) : 100;
          chosenId = (th <= hu) ? 'water_bottle' : 'onigiri';
        }
        const itemCount = Math.floor(potentialTotal / needTotal);
        const addableAfter = getBagAddableQtyAfterRemove('soil', heldSoils, chosenId);
        const expectedDropped = Math.max(0, itemCount - addableAfter);
        const dropSpot = (expectedDropped > 0) ? findExchangeDropSpot(pos, ex, chosenId) : null;

        if (expectedDropped > 0 && !dropSpot) {
          saveState();
          recordTransferAudit({
            containerType: 'exchange', containerId: ex.id, containerName: ex.name || '交換所',
            action: 'exchange', aiDir: '室内', distXZ, dy, posCheckOk, dirCheckOk: true,
            executed: false, blockedLegally: true, exchangeTotalOk: true,
            reason: '持ち物満杯かつ周囲8マスに空きなし',
            bagBeforeMap, containerBeforeMap: { soil: depBefore }, containerAfterMap: { soil: depBefore },
            fromPos: pos, toPos: { x: ex.x, y: ex.y || 0, z: ex.z }
          });
          return {
            ok: false, fulfillmentGain: 0, motionHint: 'idle',
            importantMemo: exchangeMemo,
            actionLabel: '🏪 持ち物も周囲もいっぱいで交換できなかった',
            physicalResult: '持ち物がいっぱいで交換所の周囲にも物を置ける空きマスがないため、土を使わず交換を中止した'
          };
        }

        const removed = removeBagItem('soil', heldSoils);
        const totalNow = curDep + removed;
        const actualItemCount = Math.floor(totalNow / needTotal);
        AE.state.exchangeSoilDeposited = totalNow % needTotal;
        const added = addBagItem(chosenId, actualItemCount);
        const dropped = actualItemCount - added;
        if (dropped > 0 && dropSpot) {
          VW.addItem(chosenId, dropSpot.x, dropSpot.y, dropSpot.z, dropped);
          markKindRecognized(`item:${chosenId}`);
          recordSpatialPlace({
            key: `item:${chosenId}:${dropSpot.x},${dropSpot.y},${dropSpot.z}`,
            kind: 'item',
            id: chosenId,
            code: (ITEM_TAGS[chosenId] && ITEM_TAGS[chosenId].code) || '',
            name: formatItemName(chosenId, false),
            label: formatItemName(chosenId, true),
            x: dropSpot.x, y: dropSpot.y, z: dropSpot.z,
            anchorX: dropSpot.x, anchorY: dropSpot.y, anchorZ: dropSpot.z,
            actionType: 'exchange_drop'
          });
        }
        if (normalizeGoalKey(AE.state.currentGoalTarget) === 'bld:exchange') clearCurrentGoal();
        const firstExchange = consumeFirstSuccessReaction('rule', `exchange:${chosenId}`);
        saveState();
        recordTransferAudit({
          containerType: 'exchange', containerId: ex.id, containerName: ex.name || '交換所',
          action: 'exchange', aiDir: '室内', distXZ, dy, posCheckOk, dirCheckOk: true,
          executed: true, partial: dropped > 0, exchangeTotalOk: true,
          bagBeforeMap, containerBeforeMap: { soil: depBefore }, containerAfterMap: { soil: AE.state.exchangeSoilDeposited || 0 },
          fromPos: pos, toPos: { x: ex.x, y: ex.y || 0, z: ex.z }
        });
        const itemName = formatItemName(chosenId, false);
        const dropNote = dropped > 0 ? `（持ち物に入りきらない${dropped}個は交換所の外に置いた）` : '';
        return {
          ok: true, fulfillmentGain: 0,
          firstSuccessReaction: firstExchange,
          motionHint: firstExchange ? 'joy' : 'pickup',
          flashExchangeKey: chosenId === 'water_bottle' ? 'water' : 'onigiri',
          importantMemo: exchangeMemo,
          outcomeMemo: `成功：交換所で土を使って${itemName}×${actualItemCount}を手に入れた`,
          actionLabel: `🏪 交換所で${itemName}×${actualItemCount}を手に入れた`,
          physicalResult: `交換所で持ち込んだ土を使って${itemName}を${actualItemCount}個手に入れた${dropNote}`
        };
      }
      const removed = removeBagItem('soil', heldSoils);
      const totalNow = curDep + removed;
      AE.state.exchangeSoilDeposited = totalNow;
      saveState();
      recordTransferAudit({
        containerType: 'exchange', containerId: ex.id, containerName: ex.name || '交換所',
        action: 'deposit', aiDir: '室内', distXZ, dy, posCheckOk, dirCheckOk: true,
        executed: true, exchangeTotalOk: (depBefore + removed === totalNow),
        bagBeforeMap, containerBeforeMap: { soil: depBefore }, containerAfterMap: { soil: totalNow },
        fromPos: pos, toPos: { x: ex.x, y: ex.y || 0, z: ex.z }
      });
      return {
        ok: true, fulfillmentGain: 0, motionHint: 'carry',
        flashExchangeKey: 'deposit',
        importantMemo: exchangeMemo,
        actionLabel: `🟫 交換所へ土${removed}個を預けた（計${totalNow}個）`,
        physicalResult: `交換所へ持ち込んだ土を${removed}個預けた（いま預けている土は${totalNow}/${needTotal}個。残りは外で掘って集める）`
      };
    }

    saveState();
    return {
      ok: true, fulfillmentGain: 0, motionHint: 'look',
      importantMemo: exchangeMemo,
      actionLabel: '🏪 交換所の案内を見た',
      physicalResult: `交換所の中にいる。張り紙には「外で集めた土×${needTotal}を持ち込むと水かおにぎり1個、宝石×1で湧き水1個と交換」と書かれている（預け土:${curDep}個）`
    };
  }

  // 宝箱開封・確認（近距離なのでかがんでのぞき込む look）
  function runInspectChest(chest, pos, stats, aiDirRel = '前') {
    const VW = window.VoxelWorld;
    if (typeof ROBOT !== 'undefined' && ROBOT && (chest.x !== pos.x || chest.z !== pos.z)) {
      ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, chest.x, chest.z, 1));
    }
    if (!AE.state.discoveredChests) AE.state.discoveredChests = {};
    if (chest.id) {
      AE.state.discoveredChests[chest.id] = true;
      markTargetRecognized(`chest:${chest.id}`, 'chest');
    }

    const loot = getChestLootList(chest);
    const summary = getChestLootSummaryJa(chest, false);
    const wasOpened = Boolean(chest.opened);
    const wasInspected = Boolean(chest.inspected);
    chest.opened = true;
    chest.inspected = true;
    recordChestSpatialMemory(chest, 'open');

    if (loot.length === 0) {
      const gKey = normalizeGoalKey(AE.state.currentGoalTarget);
      if (gKey === `chest:${chest.id}` || gKey === `chest:${String(chest.code || 'C1').toUpperCase()}` || gKey === 'chest:any') {
        clearCurrentGoal();
      }
    }
    saveState();

    const distXZ = Math.max(Math.abs(chest.x - pos.x), Math.abs(chest.z - pos.z));
    const dy = chest.y - pos.y;
    const posCheckOk = isChestHorizAdjacent8(pos.x, pos.y, pos.z, chest.x, chest.y, chest.z);
    const bagMapNow = getBagCountsMap();
    const chestMapNow = getChestCountsMap(chest);
    recordTransferAudit({
      containerType: 'chest', containerId: chest.id || 'chest_ground_1', containerName: formatChestCodeTag(chest, true),
      containerObj: chest, action: 'open', aiDir: aiDirRel, actualDir: aiDirRel,
      distXZ, dy, posCheckOk, dirCheckOk: true,
      executed: true, bagBeforeMap: bagMapNow, containerBeforeMap: chestMapNow, containerAfterMap: chestMapNow,
      fromPos: pos, toPos: { x: chest.x, y: chest.y, z: chest.z }
    });

    if (!wasOpened) {
      if (loot.length > 0) {
        return {
          ok: true, fulfillmentGain: 0, noExpGain: true, motionHint: 'look',
          openChestAutoModal: chest.id || 'chest_ground_1',
          importantMemo: wasInspected ? '' : `宝箱を開けると中に${summary}が入っていた（同じ高さの周囲8方向からdir指定でpickupして取り出せる）`,
          actionLabel: `🧰 宝箱を開けて中身を確認した（${summary}）`,
          physicalResult: `宝箱の蓋がパカッと開いた！中をのぞくと${summary}が入っている（取り出すにはpickupと宝箱方向のdirが必要）`
        };
      }
      return {
        ok: true, fulfillmentGain: 0, noExpGain: true, motionHint: 'look',
        openChestAutoModal: chest.id || 'chest_ground_1',
        actionLabel: '🧰 宝箱を開けた（中は空っぽ）',
        physicalResult: '宝箱の蓋を開けて中を見たが、空っぽだった（place/target:宝箱へ●●で収納、またはpickup/target:宝箱で抱えて運べる）'
      };
    }

    if (loot.length > 0) {
      return {
        ok: true, fulfillmentGain: 0, motionHint: 'look',
        openChestAutoModal: chest.id || 'chest_ground_1',
        actionLabel: `🧰 宝箱の中を確認した（${summary}）`,
        physicalResult: `開いた宝箱の中をのぞいた。${summary}がまだ入っている（取り出すにはpickupと宝箱方向のdirが必要）`
      };
    }

    return {
      ok: false, fulfillmentGain: 0, motionHint: 'look',
      openChestAutoModal: chest.id || 'chest_ground_1',
      actionLabel: '🧰 空の宝箱で何も入っていなかった',
      physicalResult: '宝箱はすでに蓋が開いていて空っぽだった（pickup/target:宝箱で抱えて運べる）'
    };
  }

  function runPickupFromOpenChest(chest, pos, stats, targetRaw, reqN, aiDirRel = '前') {
    const VW = window.VoxelWorld;
    const bagBeforeMap = getBagCountsMap();
    const chestBeforeMap = getChestCountsMap(chest);
    const distXZ = Math.max(Math.abs(chest.x - pos.x), Math.abs(chest.z - pos.z));
    const dy = chest.y - pos.y;
    const posCheckOk = isChestHorizAdjacent8(pos.x, pos.y, pos.z, chest.x, chest.y, chest.z);

    if (typeof ROBOT !== 'undefined' && ROBOT && (chest.x !== pos.x || chest.z !== pos.z)) {
      ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, chest.x, chest.z, 1));
    }
    const loot = getChestLootList(chest);
    if (!loot.length) return null;

    const wantAll = isWantAllText(targetRaw);
    const requestedIds = resolveItemAliases(targetRaw);
    const takeAllSlots = wantAll || requestedIds.length === 0;

    const takenSummaryMap = {};
    let totalGemPoints = 0;
    let tookInitialTreasure = false;
    let blockedByFull = false;

    for (let i = 0; i < chest.loot.length; i++) {
      const slot = chest.loot[i];
      if (!slot || !slot.id || slot.count <= 0) continue;
      if (!takeAllSlots && !requestedIds.includes(slot.id)) continue;

      const itemId = slot.id;
      const avail = Math.floor(Number(slot.count) || 0);
      const addable = getMaxAddableQty(itemId);
      if (addable <= 0) { blockedByFull = true; continue; }

      const wantCnt = (!takeAllSlots && requestedIds.length === 1 && reqN > 1)
        ? Math.min(avail, reqN)
        : avail;
      if (addable < wantCnt) blockedByFull = true;
      const takeCnt = Math.max(1, Math.min(avail, addable, wantCnt));
      const added = addBagItem(itemId, takeCnt);
      if (added <= 0) { blockedByFull = true; continue; }

      slot.count = Math.max(0, avail - added);
      takenSummaryMap[itemId] = (takenSummaryMap[itemId] || 0) + added;
      markKindRecognized(`item:${itemId}`);
      if (slot.initial) tookInitialTreasure = true;

      if (isExpAndScoreEnabled() && itemId === 'gem' && slot.initial) {
        let unitPoints = 0;
        if (Number.isFinite(Number(slot.points)) && Number(slot.points) > 0) {
          unitPoints = Math.floor(Number(slot.points));
        } else if (Number.isFinite(Number(chest.layer)) && CONST.GEM_POINTS_BY_LAYER[chest.layer]) {
          unitPoints = CONST.GEM_POINTS_BY_LAYER[chest.layer];
        }
        totalGemPoints += unitPoints * added;
      }
    }

    chest.loot = chest.loot.filter(e => e && e.id && Number(e.count) > 0);
    const takenIds = Object.keys(takenSummaryMap);

    if (!takenIds.length) {
      if (blockedByFull) {
        saveState();
        recordTransferAudit({
          containerType: 'chest', containerId: chest.id || 'chest_ground_1', containerName: formatChestCodeTag(chest, true),
          containerObj: chest, action: 'take', aiDir: aiDirRel, actualDir: aiDirRel,
          distXZ, dy, posCheckOk, dirCheckOk: true, executed: false, blockedLegally: true, reason: '持ち物満杯',
          bagBeforeMap, containerBeforeMap: chestBeforeMap, containerAfterMap: getChestCountsMap(chest),
          fromPos: pos, toPos: { x: chest.x, y: chest.y, z: chest.z }
        });
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🤲 持ち物がいっぱいで宝箱から取り出せなかった',
          physicalResult: '持ち物がいっぱいで宝箱の中身を取り出せなかった'
        };
      }
      return null;
    }

    chest.opened = false;
    chest.inspected = true;
    recordChestSpatialMemory(chest, 'take');

    const gKey = normalizeGoalKey(AE.state.currentGoalTarget);
    if (gKey === `chest:${chest.id}` || gKey === `chest:${String(chest.code || 'C1').toUpperCase()}` || gKey === 'chest:any') {
      clearCurrentGoal();
    }

    if (isExpAndScoreEnabled() && totalGemPoints > 0) {
      AE.state.gemScore = (AE.state.gemScore || 0) + totalGemPoints;
    }
    saveState();
    recordTransferAudit({
      containerType: 'chest', containerId: chest.id || 'chest_ground_1', containerName: formatChestCodeTag(chest, true),
      containerObj: chest, action: 'take', aiDir: aiDirRel, actualDir: aiDirRel,
      distXZ, dy, posCheckOk, dirCheckOk: true, executed: true, partial: blockedByFull,
      reason: blockedByFull ? '満杯で一部' : '',
      bagBeforeMap, containerBeforeMap: chestBeforeMap, containerAfterMap: getChestCountsMap(chest),
      fromPos: pos, toPos: { x: chest.x, y: chest.y, z: chest.z }
    });

    const summaryTxt = takenIds.map(id => `${formatItemName(id, false)}×${takenSummaryMap[id]}`).join('・');
    const restLoot = getChestLootList(chest);
    const restNote = restLoot.length > 0 ? `（蓋は閉じた・箱の残り:${getChestLootSummaryJa(chest, false)}）` : '（宝箱は空になり蓋が閉じた）';
    const ptNote = (isExpAndScoreEnabled() && totalGemPoints > 0) ? `（宝石価値 +${totalGemPoints}点 / 合計${AE.state.gemScore}点）` : '';

    const firstChestLoot = tookInitialTreasure
      ? consumeFirstSuccessReaction('rule', `chest_loot:${chest.id || 'default'}`)
      : false;
    const craftInfo = tryAutoCraftFishingRod();
    if (firstChestLoot || craftInfo.crafted) saveState();

    return applyAutoCraftNoteToResult({
      ok: true,
      fulfillmentGain: 0,
      noExpGain: true,
      gemPointsGain: isExpAndScoreEnabled() ? totalGemPoints : 0,
      firstSuccessReaction: firstChestLoot,
      motionHint: firstChestLoot ? 'joy' : 'pickup',
      openChestAutoModal: chest.id || 'chest_ground_1',
      importantMemo: tookInitialTreasure ? `宝箱から${summaryTxt}を取り出して持ち物に入れた${ptNote}` : '',
      outcomeMemo: tookInitialTreasure ? `成功：宝箱から${summaryTxt}を取り出した${ptNote}` : '',
      actionLabel: `🤲 宝箱から${summaryTxt}を取り出した${tookInitialTreasure ? '！' : ''}${ptNote}`,
      physicalResult: `開いた宝箱から${summaryTxt}を取り出して持ち物に入れた${ptNote}${restNote}`
    }, craftInfo);
  }

  // 調べる・使う：近距離（室内・宝箱・木の板）は look、離れた空振りは look_far
  function runInteractAction(pos, stats, targetRaw, reqN, lifeObj, dir, baseRotY) {
    const VW = window.VoxelWorld;
    const B = VW.CONST.BLOCK;

    const deconstructRes = tryHandleDeconstructInteract(pos, targetRaw, dir);
    if (deconstructRes) return deconstructRes;

    const equipInteractRes = tryHandleEquipInteract(targetRaw);
    if (equipInteractRes) return equipInteractRes;

    const insideBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBld) {
      if (!AE.state.confirmedFacilities) AE.state.confirmedFacilities = {};
      if (!AE.state.visitedBuildings) AE.state.visitedBuildings = {};
      AE.state.confirmedFacilities[insideBld.id] = true;
      AE.state.visitedBuildings[insideBld.id] = true;

      if (!isFacilityRuleLearned(insideBld)) {
        const learnedRes = learnFacilityRuleByInteract(insideBld);
        if (normalizeGoalKey(AE.state.currentGoalTarget) === `bld:${insideBld.id}`) {
          clearCurrentGoal();
        }
        saveState();
        return learnedRes;
      }

      if (insideBld.id === 'balloon') {
        saveState();
        return {
          ok: true, fulfillmentGain: 0, motionHint: 'look',
          importantMemo: '気球に乗ったまま外の建物や宝箱には触れられない（着陸して降りてから利用する）',
          actionLabel: '🎈 気球の中を確認した',
          physicalResult: '気球の中にいる。外の建物や宝箱へアクセスするには着陸後にtarget:降りるで外へ出る必要がある'
        };
      }
      if (insideBld.canSleep) {
        saveState();
        return {
          ok: true, fulfillmentGain: 0, motionHint: 'look',
          importantMemo: `${formatBldLabel(insideBld, true, false)}の中ではsleep(n:5)で5ターン各+50回復、sleep(n:10)で10ターン各+100回復できる（体力・元気・充実）`,
          actionLabel: '🏠 自分の家の中を確認した',
          physicalResult: '自分の家の中にいる。ここではsleep/n:5で5ターン各+50回復、sleep/n:10で10ターン各+100回復できる（体力・元気・充実）'
        };
      }
      if (insideBld.id === 'exchange') return runInsideExchange(pos, stats, insideBld, targetRaw, lifeObj);
      if (insideBld.id === 'storage') return runInsideStorage(pos, stats, targetRaw, reqN, false, insideBld);
    }

    const nearSpring = !AE.state.inWater ? findReachablePlacedSpring(pos, stats) : null;
    if (nearSpring) {
      const wantFill = targetRaw.includes('空') || targetRaw.includes('ボトル') || targetRaw.includes('水')
        || targetRaw.toUpperCase().includes('I13') || targetRaw.includes('湧き水') || !targetRaw || targetRaw === 'なし';
      if (wantFill && countBagItem('empty_water_bottle') > 0) {
        const fillRes = runFillEmptyWaterBottle(nearSpring, pos, stats, reqN);
        if (fillRes) return fillRes;
      }
    }

    if (!AE.state.inWater) {
      const chestDirRes = findExactDirChest8(pos, dir, targetRaw);
      if (chestDirRes.matched) {
        return runInspectChest(chestDirRes.matched, pos, stats, dir.rel);
      }
      if (chestDirRes.dirMismatch && chestDirRes.adjChests8.length > 0) {
        const chRef = chestDirRes.adjChests8[0];
        const selfRect = VW.getFootprintRect(pos.x, pos.z, stats.wRank);
        const cRect = VW.getFootprintRect(chRef.x, chRef.z, 1);
        const actualRel = worldVecToRelativeDir(cRect.centerWX - selfRect.centerWX, cRect.centerWZ - selfRect.centerWZ, baseRotY);
        const bagNow = getBagCountsMap();
        const chNow = getChestCountsMap(chRef);
        recordTransferAudit({
          containerType: 'chest', containerId: chRef.id || 'chest_ground_1', containerName: formatChestCodeTag(chRef, true),
          containerObj: chRef, action: 'open', aiDir: dir.rel || 'なし', actualDir: actualRel,
          distXZ: 1, dy: 0, posCheckOk: true, dirCheckOk: false, executed: false, blockedLegally: true,
          reason: `向き不一致(${actualRel}を指定必須)`,
          bagBeforeMap: bagNow, containerBeforeMap: chNow, containerAfterMap: chNow,
          fromPos: pos, toPos: { x: chRef.x, y: chRef.y, z: chRef.z }
        });
        saveState();
        return {
          ok: false, motionHint: 'look',
          actionLabel: `🧰 宝箱の方向(${actualRel})を向いておらず開けられなかった`,
          physicalResult: `宝箱は${actualRel}にあるため、dir:${dir.rel || 'なし'}では開けられなかった（同じ高さの周囲8方向でdir:${actualRel}を指定する必要がある）`
        };
      }

      const standingChest = getStandingOnChest(pos);
      if (standingChest && (dir.dy < 0 || isChestTargetText(targetRaw) || chestDirRes.adjChests8.length === 0)) {
        const bagNow = getBagCountsMap();
        const chNow = getChestCountsMap(standingChest);
        recordTransferAudit({
          containerType: 'chest', containerId: standingChest.id || 'chest_ground_1', containerName: formatChestCodeTag(standingChest, true),
          containerObj: standingChest, action: 'open', aiDir: dir.rel || 'なし', actualDir: '下',
          distXZ: 0, dy: -1, posCheckOk: false, dirCheckOk: false, executed: false, blockedLegally: true,
          reason: '真上からは不可',
          bagBeforeMap: bagNow, containerBeforeMap: chNow, containerAfterMap: chNow,
          fromPos: pos, toPos: { x: standingChest.x, y: standingChest.y, z: standingChest.z }
        });
        saveState();
        return {
          ok: false, motionHint: 'look',
          actionLabel: '🧰 宝箱の上からは開けられなかった',
          physicalResult: '宝箱の上に乗っているため蓋を開けられなかった（同じ高さの周囲8方向へmoveで降りてから操作する必要がある）'
        };
      }

      const overheadChest = getOverheadChest(pos);
      if (overheadChest && (dir.dy > 0 || isChestTargetText(targetRaw))) {
        const bagNow = getBagCountsMap();
        const chNow = getChestCountsMap(overheadChest);
        recordTransferAudit({
          containerType: 'chest', containerId: overheadChest.id || 'chest_ground_1', containerName: formatChestCodeTag(overheadChest, true),
          containerObj: overheadChest, action: 'open', aiDir: dir.rel || 'なし', actualDir: '上',
          distXZ: 0, dy: 1, posCheckOk: false, dirCheckOk: false, executed: false, blockedLegally: true,
          reason: '真下からは不可',
          bagBeforeMap: bagNow, containerBeforeMap: chNow, containerAfterMap: chNow,
          fromPos: pos, toPos: { x: overheadChest.x, y: overheadChest.y, z: overheadChest.z }
        });
        saveState();
        return {
          ok: false, motionHint: 'look',
          actionLabel: '🧰 宝箱の真下からは開けられなかった',
          physicalResult: '宝箱の真下からは蓋を開けられなかった（同じ高さの周囲8方向から操作する必要がある）'
        };
      }

      const diffHeightChest = (VW.getChests ? VW.getChests() : []).find(c =>
        c && isChestVisibleExposed(c)
        && !isChestHorizAdjacent8(pos.x, pos.y, pos.z, c.x, c.y, c.z)
        && Math.abs(c.x - pos.x) <= 1 && Math.abs(c.y - pos.y) === 1 && Math.abs(c.z - pos.z) <= 1
      );
      if (diffHeightChest) {
        const bagNow = getBagCountsMap();
        const chNow = getChestCountsMap(diffHeightChest);
        recordTransferAudit({
          containerType: 'chest', containerId: diffHeightChest.id || 'chest_ground_1', containerName: formatChestCodeTag(diffHeightChest, true),
          containerObj: diffHeightChest, action: 'open', aiDir: dir.rel || 'なし', actualDir: '段差違い',
          distXZ: Math.max(Math.abs(diffHeightChest.x - pos.x), Math.abs(diffHeightChest.z - pos.z)), dy: diffHeightChest.y - pos.y,
          posCheckOk: false, dirCheckOk: false, executed: false, blockedLegally: true,
          reason: '高さ違いは不可',
          bagBeforeMap: bagNow, containerBeforeMap: chNow, containerAfterMap: chNow,
          fromPos: pos, toPos: { x: diffHeightChest.x, y: diffHeightChest.y, z: diffHeightChest.z }
        });
        saveState();
        return {
          ok: false, motionHint: 'look',
          actionLabel: '🧰 高さが違って宝箱に手が届かなかった',
          physicalResult: '宝箱とは高さが違っていて手が届かなかった（同じ高さの周囲8方向へmoveで移動が必要）'
        };
      }
    }

    const signPos = findReachableSign(pos, stats);
    if (signPos) {
      if (typeof ROBOT !== 'undefined' && ROBOT) {
        ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, signPos.x, signPos.z, 1));
      }
      VW.set(signPos.x, signPos.y, signPos.z, B.AIR);
      AE.state.signRead = true;
      removeSpatialPlace('sign:tutorial');
      const firstSign = consumeFirstSuccessReaction('rule', 'sign:tutorial');
      saveState();
      return {
        ok: true, fulfillmentGain: 0,
        firstSuccessReaction: firstSign,
        motionHint: firstSign ? 'joy' : 'look',
        importantMemo: '木の板の内容：外で掘った土を交換所へ持ち込むとおにぎりや水と交換でき、持ち物は保管庫に預けられる',
        outcomeMemo: '成功：木の板の文字を読んで島の仕組みを知った',
        actionLabel: '🪧 木の板の文字を読んだ（板は消えた）',
        physicalResult: '木の板の文字を読んだら板が消えた。書かれていた内容：「①外で掘った土を交換所へ持ち込むとおにぎりや水と交換できる ②持ち物は保管庫に預けられる ③毎朝、持ち物と保管庫を確認しよう」'
      };
    }

    if (!AE.state.inWater && isLegacyFacilitiesEnabled() && Array.isArray(VW.BUILDINGS)) {
      const roofBld = VW.getBuildingAt(pos.x, pos.y - 1, pos.z);
      if (roofBld && !roofBld.fallenOut) {
        const bName = getBuildingDisplayInfo(roofBld).name;
        saveState();
        return {
          ok: false, motionHint: 'look_far',
          actionLabel: `🏠 ${bName}の屋根の上からは使えなかった`,
          physicalResult: `${bName}の屋根の上からは中に入れず利用もできなかった（降りて入口のある面へ回る必要がある）`
        };
      }

      const doorBld = VW.BUILDINGS.find(b => b && !b.fallenOut && (
        VW.isAtBuildingEntrance(pos.x, pos.y, pos.z, b)
        || (typeof VW.isAtBuildingDiagonalEntrance === 'function' && VW.isAtBuildingDiagonalEntrance(pos.x, pos.y, pos.z, b))
      ));
      if (doorBld) {
        const bName = getBuildingDisplayInfo(doorBld).name;
        saveState();
        const climbHint = (!doorBld.isVehicle && doorBld.y > pos.y)
          ? '入口をよじ登って中へ入るには入口方向へmoveが必要'
          : (doorBld.isVehicle ? '乗るには気球の方向へmoveが必要' : '中へ入るには入口方向へmoveが必要');
        return {
          ok: false, motionHint: 'look',
          actionLabel: `🚪 ${bName}の外側からは使えなかった（moveで入る）`,
          physicalResult: `${bName}の外側からは使えなかった（${climbHint}）`
        };
      }

      const wallBld = VW.BUILDINGS.find(b => b && !b.fallenOut && getStepDistXZ(pos.x, pos.z, 1, b.x, b.z, 1) <= 1 && Math.abs(pos.y - b.y) <= 1);
      if (wallBld) {
        const bName = getBuildingDisplayInfo(wallBld).name;
        return {
          ok: false, motionHint: 'look',
          actionLabel: `🧱 ${bName}の壁側で入口がなかった`,
          physicalResult: `${bName}の壁側には入口がなく何もできなかった（入口がある面へ回る必要がある）`
        };
      }
    }

    const targetRawStr = String(targetRaw || '').trim();
    const explicitSpringTarget = Boolean(
      targetRawStr
      && (targetRawStr.includes('湧き水') || targetRawStr.includes('水ボトル') || targetRawStr.toLowerCase().includes('spring'))
      && !hasExplicitNatureName(targetRawStr)
    );
    const explicitFishingTarget = isFishingIntent(targetRawStr);
    if (!AE.state.inWater && explicitFishingTarget) {
      const fishResDirect = runSeaFishingInteract(pos, stats, targetRaw, dir, baseRotY);
      if (fishResDirect) return fishResDirect;
    }

    // Step 11-2 / 11-3：動く住人・生き物・敵対キャラへの interact（話す・なでる・追い払う）。自然物名/湧き水名の明示指定時は自然物を優先する
    if (!AE.state.inWater && !explicitSpringTarget && !hasExplicitNatureName(targetRawStr)) {
      const adjHostiles = findNearbyHostileEntities(pos);
      if (adjHostiles.length > 0) {
        let matchedHostile = null;
        if (targetRawStr && targetRawStr !== 'なし') {
          const byTarget = (typeof VW.findEntityByTarget === 'function') ? VW.findEntityByTarget(targetRawStr) : null;
          if (byTarget && adjHostiles.some(e => e.id === byTarget.id)) matchedHostile = byTarget;
        }
        if (!matchedHostile && dir && (dir.dx !== 0 || dir.dz !== 0)) {
          const atDir = (typeof VW.getEntityAt === 'function')
            ? VW.getEntityAt(pos.x + Math.sign(dir.dx), pos.y, pos.z + Math.sign(dir.dz))
            : null;
          if (atDir && adjHostiles.some(e => e.id === atDir.id)) matchedHostile = atDir;
        }
        if (!matchedHostile && (!targetRawStr || targetRawStr === 'なし' || hasExplicitEntityName(targetRawStr))) {
          matchedHostile = adjHostiles[0];
        }
        if (matchedHostile) {
          return runHostileRepelInteract(matchedHostile, pos, stats);
        }
      }

      const adjEnts = findNearbyInteractableEntities(pos);
      if (adjEnts.length > 0) {
        let matchedEnt = null;
        if (targetRawStr && targetRawStr !== 'なし') {
          const byTarget = (typeof VW.findEntityByTarget === 'function') ? VW.findEntityByTarget(targetRawStr) : null;
          if (byTarget && adjEnts.some(e => e.id === byTarget.id)) {
            matchedEnt = byTarget;
          }
        }
        if (!matchedEnt && dir && (dir.dx !== 0 || dir.dz !== 0)) {
          const atDir = (typeof VW.getEntityAt === 'function')
            ? VW.getEntityAt(pos.x + Math.sign(dir.dx), pos.y, pos.z + Math.sign(dir.dz))
            : null;
          if (atDir && adjEnts.some(e => e.id === atDir.id)) {
            matchedEnt = atDir;
          }
        }
        if (!matchedEnt && (!targetRawStr || targetRawStr === 'なし' || hasExplicitEntityName(targetRawStr))) {
          matchedEnt = adjEnts[0];
        }
        if (matchedEnt) {
          return runEntityInteract(matchedEnt, pos, stats, dir, baseRotY);
        }
      }
    }

    if (!AE.state.inWater && !(nearSpring && explicitSpringTarget)) {
      const natureRes = runNatureInteract(pos, stats, targetRaw, dir, baseRotY, lifeObj);
      if (natureRes) return natureRes;
    }

    if (nearSpring) {
      // 湧き水へのフォールバックは「target が空/水系/湧き水明示」かつ「dir が空/湧き水の向きと一致」のときだけ許可
      const sprTargetOk = Boolean(
        !targetRawStr || targetRawStr === 'なし' || explicitSpringTarget
        || /水|water/i.test(targetRawStr)
      );
      let sprDirOk = true;
      if (dir && dir.rel && dir.rel !== 'なし' && (dir.dx !== 0 || dir.dz !== 0 || dir.dy !== 0)) {
        const sRect = VW.getFootprintRect(nearSpring.x, nearSpring.z, 1);
        const mRect = VW.getFootprintRect(pos.x, pos.z, stats.wRank);
        const sprRel = worldVecToRelativeDir(sRect.centerWX - mRect.centerWX, sRect.centerWZ - mRect.centerWZ, baseRotY);
        sprDirOk = (dir.rel === sprRel) || (nearSpring.x === pos.x && nearSpring.z === pos.z);
      }
      if (!sprTargetOk || !sprDirOk) {
        saveState();
        const askName = (targetRawStr && targetRawStr !== 'なし') ? targetRawStr : '';
        return {
          ok: false, motionHint: 'look',
          actionLabel: '🔍 指定した方向には調べられるものがなかった',
          physicalResult: askName
            ? `${askName}は手が届く距離になかった。目の前には調べられるものがなかった`
            : '指定した方向には調べられるものがなかった'
        };
      }
      return executeActionCore({ action: 'drink', dir: '前', n: 1, target: '湧き水', lifeObj, skipGoalSwitch: true });
    }

    if (!AE.state.inWater) {
      const fishRes = runSeaFishingInteract(pos, stats, targetRaw, dir, baseRotY);
      if (fishRes) return fishRes;
    }

    if (AE.state.inWater) {
      return { ok: false, motionHint: 'swim', actionLabel: '🔍 水中で探ったが何も触れなかった', physicalResult: '水の中を探ってみたが、手の届くものに何も触れなかった' };
    }

    const explicitGrassGround = Boolean(
      (dir && dir.rel === '下')
      || /草|くさ|足元|地面|周囲|grass|ground/i.test(targetRawStr)
      || !targetRawStr || targetRawStr === 'なし'
    );
    if (explicitGrassGround && canGatherGrassHere(pos)) {
      const grassRes = runGrassGatherInteract(pos);
      if (grassRes) return grassRes;
    }

    const useDir = (dir && (dir.dx !== 0 || dir.dz !== 0)) ? dir : relativeDirToWorldDir('前', baseRotY);
    const fx = pos.x + useDir.dx, fz = pos.z + useDir.dz;
    const frontBlocked = VW.isLandXZ(fx, fz) && VW.isSolid(fx, pos.y, fz);

    if (frontBlocked) {
      return { ok: false, motionHint: 'look', actionLabel: '🔍 目の前の土や壁に触れたが何も起きなかった', physicalResult: '目の前の土や壁に触れてみたが、特に何も起きなかった' };
    }

    const distHint = describeVisibleDistantHint(pos, stats, baseRotY, 'interact');
    return {
      ok: false, motionHint: 'look_far',
      actionLabel: '🔍 目の前1マスは空き地で届かなかった',
      physicalResult: `目の前1マスは空き地で、手の届くものに何も触れなかった${distHint}`
    };
  }

  // 将来のアイテム由来の睡眠Tier（今回は未実装の空枠。追加時はここへTier番号を返す）
  function getSleepItemTiers(ctx) {
    if (ctx && Array.isArray(ctx.itemTiers)) return ctx.itemTiers;
    return [];
  }

  // 睡眠判定用の現在の状況（水中・運搬中・接地・いる建物・ルール習得・隣接睡眠建築）。施設OFF時は建物なし扱い
  function getSleepContext() {
    const VW = window.VoxelWorld;
    const pos = getRobotPos();
    const inWater = Boolean(AE.state.inWater);
    const legacyOn = isLegacyFacilitiesEnabled();
    const building = (!inWater && legacyOn && VW && typeof VW.getBuildingAt === 'function')
      ? (VW.getBuildingAt(pos.x, pos.y, pos.z) || null)
      : null;
    let nearbySleepStructure = null;
    if (!inWater && !building && VW && typeof VW.findAdjacentStructures8 === 'function') {
      const adjStructs = VW.findAdjacentStructures8(pos.x, pos.y, pos.z);
      for (let i = 0; i < adjStructs.length; i++) {
        const st = adjStructs[i];
        if (!isStructureFunctional(st) || !Number.isFinite(Number(st.sleepTier)) || st.sleepTier < 2) continue;
        if (!nearbySleepStructure || st.sleepTier > nearbySleepStructure.sleepTier) {
          nearbySleepStructure = st;
        }
      }
    }
    const grounded = Boolean(
      building
      || !VW
      || typeof VW.inBounds !== 'function'
      || typeof VW.isSolid !== 'function'
      || !VW.inBounds(pos.x, pos.y - 1, pos.z)
      || VW.isSolid(pos.x, pos.y - 1, pos.z)
    );
    return {
      inWater,
      carrying: legacyOn && Boolean(AE.state.carriedChest),
      legacyOn,
      building,
      nearbySleepStructure,
      grounded,
      ruleLearned: building ? isFacilityRuleLearned(building) : true
    };
  }

  // 雨よけ判定専用関数：施設ON時の室内、または同高度周囲8マスの完成済み shelter/hut のみ雨をしのげる
  // （未完成 building・bed・step・marker・水中は対象外）
  function getRainShelterContext(posOverride = null) {
    const VW = window.VoxelWorld;
    const pos = posOverride || getRobotPos();
    const inWater = Boolean(AE.state.inWater);
    const legacyOn = isLegacyFacilitiesEnabled();
    const building = (!inWater && legacyOn && VW && typeof VW.getBuildingAt === 'function')
      ? (VW.getBuildingAt(pos.x, pos.y, pos.z) || null)
      : null;
    if (building) {
      return {
        sheltered: true,
        shelterType: 'building',
        shelterName: building.name ? String(building.name) : '建物',
        structure: null,
        building
      };
    }
    if (!inWater && VW && typeof VW.findAdjacentStructures8 === 'function') {
      const adjStructs = VW.findAdjacentStructures8(pos.x, pos.y, pos.z);
      let best = null;
      for (let i = 0; i < adjStructs.length; i++) {
        const st = adjStructs[i];
        const stType = st ? (st.structureType || st.type) : '';
        if (!isStructureFunctional(st)) continue;
        if (stType !== 'shelter' && stType !== 'hut') continue;
        const bestType = best ? (best.structureType || best.type) : '';
        if (!best || (stType === 'hut' && bestType !== 'hut')) {
          best = st;
        }
      }
      if (best) {
        const bestType = best.structureType || best.type;
        return {
          sheltered: true,
          shelterType: bestType,
          shelterName: best.name ? String(best.name) : (bestType === 'hut' ? 'こや' : 'かこい'),
          structure: best,
          building: null
        };
      }
    }
    if (!inWater) {
      const wearProt = getEquippedWearProtection('rain');
      if (wearProt.protected && wearProt.item) {
        return {
          sheltered: true,
          shelterType: 'wear',
          shelterName: wearProt.name,
          structure: null,
          wearItem: wearProt.item,
          building: null
        };
      }
    }
    return {
      sheltered: false,
      shelterType: null,
      shelterName: '',
      structure: null,
      building: null
    };
  }

  // 夜の冷え判定（温度5段階の単一窓口 getEnvironmentState 経由：temperatureTier <= 2、未定義時は既存フォールバック）
  function isNightColdTurn(stepOverride = null, seasonKeyOverride = null) {
    const step = Number.isFinite(stepOverride)
      ? Math.max(0, Math.floor(stepOverride))
      : ((typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? Math.max(0, Math.floor(TIME_STEP)) : 0);
    const hasSeasonOverride = (typeof seasonKeyOverride === 'string' && seasonKeyOverride.trim().length > 0);
    if (typeof window !== 'undefined' && typeof window.getEnvironmentState === 'function') {
      const envOpts = { step };
      if (hasSeasonOverride) envOpts.seasonKey = seasonKeyOverride;
      const env = window.getEnvironmentState(envOpts);
      if (env && typeof env.isCold === 'boolean') return env.isCold;
    }
    const phaseIdx = (typeof getTimePeriodInfo === 'function')
      ? Number(getTimePeriodInfo(step).phaseIdx)
      : (step < 5 ? 0 : (step < 10 ? 1 : (step < 13 ? 2 : (step < 18 ? 3 : 4))));
    if (phaseIdx >= 4) return true;
    if (phaseIdx === 3) {
      const seasonKey = hasSeasonOverride
        ? seasonKeyOverride
        : getCurrentCalendarSafe().seasonKey;
      return seasonKey === 'winter';
    }
    return false;
  }

  // 防寒判定専用関数（雨よけ getRainShelterContext とは独立）：
  // 施設ON時の室内、同高度周囲8マスの完成済み shelter/hut、または N6 温泉の源泉（hot_spring）のみ冷えをしのげる
  // （水中・未完成 building・bed・step・marker は対象外）
  function getColdShelterContext(posOverride = null) {
    const VW = window.VoxelWorld;
    const pos = posOverride || getRobotPos();
    const inWater = Boolean(AE.state.inWater);
    const legacyOn = isLegacyFacilitiesEnabled();
    const building = (!inWater && legacyOn && VW && typeof VW.getBuildingAt === 'function')
      ? (VW.getBuildingAt(pos.x, pos.y, pos.z) || null)
      : null;
    if (building) {
      return {
        sheltered: true,
        shelterType: 'building',
        shelterName: building.name ? String(building.name) : '建物',
        structure: null,
        nature: null,
        building
      };
    }
    if (!inWater && VW && typeof VW.findAdjacentStructures8 === 'function') {
      const adjStructs = VW.findAdjacentStructures8(pos.x, pos.y, pos.z);
      let best = null;
      for (let i = 0; i < adjStructs.length; i++) {
        const st = adjStructs[i];
        const stType = st ? (st.structureType || st.type) : '';
        if (!isStructureFunctional(st)) continue;
        if (stType !== 'shelter' && stType !== 'hut') continue;
        const bestType = best ? (best.structureType || best.type) : '';
        if (!best || (stType === 'hut' && bestType !== 'hut')) {
          best = st;
        }
      }
      if (best) {
        const bestType = best.structureType || best.type;
        return {
          sheltered: true,
          shelterType: bestType,
          shelterName: best.name ? String(best.name) : (bestType === 'hut' ? 'こや' : 'かこい'),
          structure: best,
          nature: null,
          building: null
        };
      }
    }
    if (!inWater && VW && typeof VW.findAdjacentNatureObjects8 === 'function') {
      const adjNatures = VW.findAdjacentNatureObjects8(pos.x, pos.y, pos.z);
      for (let i = 0; i < adjNatures.length; i++) {
        const obj = adjNatures[i];
        if (obj && obj.typeId === 'hot_spring') {
          return {
            sheltered: true,
            shelterType: 'hot_spring',
            shelterName: obj.name ? String(obj.name) : '温泉の源泉',
            structure: null,
            nature: obj,
            building: null
          };
        }
      }
    }
    if (!inWater) {
      const wearProt = getEquippedWearProtection('cold');
      if (wearProt.protected && wearProt.item) {
        return {
          sheltered: true,
          shelterType: 'wear',
          shelterName: wearProt.name,
          structure: null,
          nature: null,
          wearItem: wearProt.item,
          building: null
        };
      }
    }
    return {
      sheltered: false,
      shelterType: null,
      shelterName: '',
      structure: null,
      nature: null,
      building: null
    };
  }

  // 防暑（日よけ）判定専用関数：施設ON時の室内、同高度周囲8マスの完成済み shelter/hut、または heat 防御付き wear 装備
  function getHeatShelterContext(posOverride = null) {
    const VW = window.VoxelWorld;
    const pos = posOverride || getRobotPos();
    const inWater = Boolean(AE.state.inWater);
    const legacyOn = isLegacyFacilitiesEnabled();
    const building = (!inWater && legacyOn && VW && typeof VW.getBuildingAt === 'function')
      ? (VW.getBuildingAt(pos.x, pos.y, pos.z) || null)
      : null;
    if (building) {
      return {
        sheltered: true,
        shelterType: 'building',
        shelterName: building.name ? String(building.name) : '建物',
        structure: null,
        building
      };
    }
    if (!inWater && VW && typeof VW.findAdjacentStructures8 === 'function') {
      const adjStructs = VW.findAdjacentStructures8(pos.x, pos.y, pos.z);
      let best = null;
      for (let i = 0; i < adjStructs.length; i++) {
        const st = adjStructs[i];
        const stType = st ? (st.structureType || st.type) : '';
        if (!isStructureFunctional(st)) continue;
        if (stType !== 'shelter' && stType !== 'hut') continue;
        const bestType = best ? (best.structureType || best.type) : '';
        if (!best || (stType === 'hut' && bestType !== 'hut')) {
          best = st;
        }
      }
      if (best) {
        const bestType = best.structureType || best.type;
        return {
          sheltered: true,
          shelterType: bestType,
          shelterName: best.name ? String(best.name) : (bestType === 'hut' ? 'こや' : 'かこい'),
          structure: best,
          building: null
        };
      }
    }
    if (!inWater) {
      const wearProt = getEquippedWearProtection('heat');
      if (wearProt.protected && wearProt.item) {
        return {
          sheltered: true,
          shelterType: 'wear',
          shelterName: wearProt.name,
          structure: null,
          wearItem: wearProt.item,
          building: null
        };
      }
    }
    return {
      sheltered: false,
      shelterType: null,
      shelterName: '',
      structure: null,
      building: null
    };
  }

  // 防風（風よけ）判定専用関数：施設ON時の室内、同高度周囲8マスの完成済み shelter/hut、または wind 防御付き wear 装備
  function getWindShelterContext(posOverride = null) {
    const VW = window.VoxelWorld;
    const pos = posOverride || getRobotPos();
    const inWater = Boolean(AE.state.inWater);
    const legacyOn = isLegacyFacilitiesEnabled();
    const building = (!inWater && legacyOn && VW && typeof VW.getBuildingAt === 'function')
      ? (VW.getBuildingAt(pos.x, pos.y, pos.z) || null)
      : null;
    if (building) {
      return {
        sheltered: true,
        shelterType: 'building',
        shelterName: building.name ? String(building.name) : '建物',
        structure: null,
        building
      };
    }
    if (!inWater && VW && typeof VW.findAdjacentStructures8 === 'function') {
      const adjStructs = VW.findAdjacentStructures8(pos.x, pos.y, pos.z);
      let best = null;
      for (let i = 0; i < adjStructs.length; i++) {
        const st = adjStructs[i];
        const stType = st ? (st.structureType || st.type) : '';
        if (!isStructureFunctional(st)) continue;
        if (stType !== 'shelter' && stType !== 'hut') continue;
        const bestType = best ? (best.structureType || best.type) : '';
        if (!best || (stType === 'hut' && bestType !== 'hut')) {
          best = st;
        }
      }
      if (best) {
        const bestType = best.structureType || best.type;
        return {
          sheltered: true,
          shelterType: bestType,
          shelterName: best.name ? String(best.name) : (bestType === 'hut' ? 'こや' : 'かこい'),
          structure: best,
          building: null
        };
      }
    }
    if (!inWater) {
      const wearProt = getEquippedWearProtection('wind');
      if (wearProt.protected && wearProt.item) {
        return {
          sheltered: true,
          shelterType: 'wear',
          shelterName: wearProt.name,
          structure: null,
          wearItem: wearProt.item,
          building: null
        };
      }
    }
    return {
      sheltered: false,
      shelterType: null,
      shelterName: '',
      structure: null,
      building: null
    };
  }

  // Step 9-1：Step 9-2 用の共通器（災害軽減コンテキスト＆体力即死絶対防止フロア）
  const HAZARD_HEALTH_SAFETY_FLOOR = 15;

  function computeHazardSafeHealthDamage(currentHealth, rawDamage, scale = 0) {
    const s = Math.floor(Number(scale) || 0);
    const dmg = Math.floor(Number(rawDamage) || 0);
    // 規模 1〜3 は体力直接ダメージなし
    if (s <= 3 || dmg <= 0) return 0;
    const cur = Number.isFinite(Number(currentHealth))
      ? Math.max(0, Math.min(100, Math.floor(Number(currentHealth))))
      : 0;
    // すでに安全フロア（15）以下なら 0 ダメージ（即死絶対防止）
    if (cur <= HAZARD_HEALTH_SAFETY_FLOOR) return 0;
    const scaleCap = (s >= 5) ? 10 : 5;
    const capped = Math.min(dmg, scaleCap);
    return Math.max(0, Math.min(capped, cur - HAZARD_HEALTH_SAFETY_FLOOR));
  }

  function getHazardShelterContext(kind = null, posOverride = null) {
    const k = (typeof kind === 'string') ? kind.trim().toLowerCase() : '';
    const VW = window.VoxelWorld;
    const pos = posOverride || getRobotPos();
    const inWater = Boolean(AE.state.inWater);
    const legacyOn = isLegacyFacilitiesEnabled();
    const building = (!inWater && legacyOn && VW && typeof VW.getBuildingAt === 'function')
      ? (VW.getBuildingAt(pos.x, pos.y, pos.z) || null)
      : null;
    if (building) {
      return {
        sheltered: true,
        shelterType: 'building',
        shelterName: building.name ? String(building.name) : '建物',
        mitigationLevel: 2,
        structure: null,
        wearItem: null,
        building
      };
    }
    if (!inWater && VW && typeof VW.findAdjacentStructures8 === 'function') {
      const adjStructs = VW.findAdjacentStructures8(pos.x, pos.y, pos.z);
      let best = null;
      for (let i = 0; i < adjStructs.length; i++) {
        const st = adjStructs[i];
        const stType = st ? (st.structureType || st.type) : '';
        if (!isStructureFunctional(st)) continue;
        if (stType !== 'shelter' && stType !== 'hut') continue;
        const bestType = best ? (best.structureType || best.type) : '';
        if (!best || (stType === 'hut' && bestType !== 'hut')) {
          best = st;
        }
      }
      if (best) {
        const bestType = best.structureType || best.type;
        return {
          sheltered: true,
          shelterType: bestType,
          shelterName: best.name ? String(best.name) : (bestType === 'hut' ? 'こや' : 'かこい'),
          mitigationLevel: bestType === 'hut' ? 2 : 1,
          structure: best,
          wearItem: null,
          building: null
        };
      }
    }
    if (!inWater) {
      // 衣服（wear）は降灰（eruption）や波しぶき・風の軽減に連動
      const wearKind = (k === 'tsunami') ? 'rain' : (k === 'eruption' ? 'wind' : null);
      const wearProt = getEquippedWearProtection(wearKind);
      if (wearProt && wearProt.protected && wearProt.item) {
        return {
          sheltered: true,
          shelterType: 'wear',
          shelterName: wearProt.name,
          mitigationLevel: 1,
          structure: null,
          wearItem: wearProt.item,
          building: null
        };
      }
    }
    return {
      sheltered: false,
      shelterType: null,
      shelterName: '',
      mitigationLevel: 0,
      structure: null,
      wearItem: null,
      building: null
    };
  }

  // 睡眠Tierの共通解決関数：使えるもののうち最大Tierの行を返す（眠れないときは null）
  function resolveSleepTier(ctx) {
    const c = ctx || getSleepContext();
    if (c.inWater || c.carrying) return null;
    if (!c.building && c.grounded === false) return null;
    const cands = [];
    if (!c.building) {
      cands.push(1);
      if (c.nearbySleepStructure && c.nearbySleepStructure.sleepTier && SLEEP_TIER_TABLE[c.nearbySleepStructure.sleepTier]) {
        cands.push(c.nearbySleepStructure.sleepTier);
      }
    } else if (c.building.canSleep && c.ruleLearned) {
      cands.push(5);
    }
    getSleepItemTiers(c).forEach(t => { if (SLEEP_TIER_TABLE[t]) cands.push(t); });
    if (cands.length === 0) return null;
    return SLEEP_TIER_TABLE[Math.max.apply(null, cands)];
  }

  // 起床時フック（将来の長期記憶整理などを差し込む空枠）。失敗しても起床処理は止めない
  const sleepWakeHooks = [];
  function runSleepWakeHooks(info) {
    sleepWakeHooks.forEach(fn => {
      try { fn(info); } catch (e) { /* フック側の失敗は無視 */ }
    });
  }

  // 睡眠を続けられるか（ai_core の睡眠継続判定用）
  function canContinueSleeping() {
    return Boolean(resolveSleepTier(getSleepContext()));
  }

  // 屋外睡眠を選択肢へ出すか（夜・深夜で疲れあり／体力か元気が低下／体力危険）
  function shouldOfferOutdoorSleep(lifeObj) {
    const g = (k) => (lifeObj && Number.isFinite(Number(lifeObj[k]))) ? Math.round(Number(lifeObj[k])) : 100;
    const health = g('health'), energy = g('energy');
    if (health < 30) return true;
    if (health < 50 || energy < 50) return true;
    let isNight = false;
    if (typeof getTimePeriodInfo === 'function' && typeof TIME_STEP !== 'undefined') {
      const ph = getTimePeriodInfo(TIME_STEP);
      isNight = Boolean(ph && (ph.phaseIdx === 3 || ph.phaseIdx === 4));
    }
    return isNight && (health < 70 || energy < 70);
  }

  function stepSleepTurn() {
    const stats = getBodyStats();
    const pos = getRobotPos();
    const slCtx = getSleepContext();
    const tierInfo = resolveSleepTier(slCtx);
    if ((AE.state.sleepTurnsLeft || 0) <= 0 || !tierInfo) {
      AE.state.sleepTurnsLeft = 0;
      saveState();
      return null;
    }
    AE.state.sleepTurnsLeft = Math.max(0, AE.state.sleepTurnsLeft - 1);
    AE.state.isResting = false;
    AE.state.justLearnedFacility = null;
    AE.state.justExitedBuilding = null;
    AE.state.justBoardedBalloon = false;
    AE.state.justPlacedChestId = null;
    AE.state.justDiscoveredBalloon = false;
    AE.state.justDiscoveredChest = null;
    AE.state.lastMemoryChangeNotice = '';
    AE.state.lastAiMovePlan = null;
    AE.state.lastTransferAudit = null;
    const woke = AE.state.sleepTurnsLeft === 0;
    if (woke) {
      standUpFromSitIfPossible(pos, stats);
      const gKey = normalizeGoalKey(AE.state.currentGoalTarget);
      if (gKey === 'sleep' || gKey === 'bld:home' || gKey.startsWith('structure:')) clearCurrentGoal();
    }
    saveState();
    if (woke) {
      // 起床フック（将来：1日の出来事の要約→長期記憶整理）。今回は空枠
      runSleepWakeHooks({ tier: tierInfo.tier, gainPerTurn: tierInfo.gainPerTurn, outdoor: !slCtx.building, stats });
    }
    const wakeNote = woke ? '（目が覚めた）' : `（あと${AE.state.sleepTurnsLeft}ターン）`;
    const where = slCtx.building
      ? '自分の家の中で'
      : (slCtx.nearbySleepStructure ? `${slCtx.nearbySleepStructure.name}のそばで` : 'その場で');
    return {
      ok: true, isSleepingTurn: true, skippedApi: true,
      sleepTier: tierInfo.tier,
      healthGain: tierInfo.gainPerTurn,
      energyGain: tierInfo.gainPerTurn,
      fulfillmentGain: tierInfo.gainPerTurn,
      motionHint: 'sleep',
      actionLabel: `💤 ${where}ぐっすり眠っている${wakeNote}`,
      physicalResult: `${where}ぐっすり眠って休んだ${wakeNote}`
    };
  }

  function formatEnteredBuildingFeedback(enteredBuilding, enteredBuildingClimb) {
    const climbWord = enteredBuildingClimb ? '入口をよじ登って' : '入口から';
    const bldFull = formatBldLabel(enteredBuilding, true, false);
    const learned = isFacilityRuleLearned(enteredBuilding);

    if (!learned) {
      if (enteredBuilding.id === 'balloon') {
        return {
          labelText: `🎈 ${bldFull}に乗った（まだ操縦ルール未確認）`,
          resultText: `側面から${bldFull}に乗った（次のターンにinteractで操縦の仕組みを調べてルールを覚えられる）`,
          importantMemo: ''
        };
      }
      return {
        labelText: `🚪 ${bldFull}の中に入った（まだルール未確認）`,
        resultText: `${climbWord}${bldFull}の中に入った（次のターンにinteractで中を調べてルールを覚えられる）`,
        importantMemo: ''
      };
    }

    if (enteredBuilding.id === 'balloon') {
      return {
        labelText: `🎈 ${bldFull}に乗った`,
        resultText: `側面から${bldFull}に乗った（遠方target指定で目的地上空へ飛んで空中待機、下や斜め下で着陸、着陸後に空き側面へtarget:降りるで降車）`,
        importantMemo: '気球はtarget指定で目的地上空へ飛んで空中待機し、下や斜め下で安全に着陸、足場のある側面8方向から降りられる'
      };
    }
    if (enteredBuilding.canSleep) {
      return {
        labelText: `🚪 ${bldFull}の中に入った`,
        resultText: `${climbWord}${bldFull}の中に入った（ここではsleep/n:5で5ターン各+50、sleep/n:10で10ターン各+100回復できる）`,
        importantMemo: `${bldFull}の中ではsleep(n:5)で5ターン各+50回復、sleep(n:10)で10ターン各+100回復できる（体力・元気・充実）`
      };
    }
    if (enteredBuilding.id === 'exchange') {
      return {
        labelText: `🚪 ${bldFull}の中に入った`,
        resultText: `${climbWord}${bldFull}の中に入った（預け土:${AE.state.exchangeSoilDeposited || 0}/${enteredBuilding.needSoil || 5}）`,
        importantMemo: `外の地面を掘って集めた土×${enteredBuilding.needSoil || 5}を${bldFull}へ持ち込むと水かおにぎり、宝石×1で湧き水と交換できる`
      };
    }
    if (enteredBuilding.id === 'storage') {
      return {
        labelText: `🚪 ${bldFull}の中に入った`,
        resultText: `${climbWord}${bldFull}の中に入った（中身:${getStorageSummaryJa(false)}）`,
        importantMemo: `${bldFull}の中では複数種類や「すべて」、抱えた空の宝箱を預けたり取り出したりできる`
      };
    }
    return {
      labelText: `🚪 ${bldFull}の中に入った`,
      resultText: `${climbWord}${bldFull}の中に入った`,
      importantMemo: ''
    };
  }

  function buildInvalidActionResult(actionRaw) {
    const shownName = actionRaw || '(未指定)';
    return {
      ok: false,
      invalidAction: true,
      invalidActionName: shownName,
      moved: false,
      fulfillmentGain: 0,
      motionHint: 'idle',
      outcomeMemo: `失敗：未対応の行動「${shownName}」は実行できなかった`,
      actionLabel: `⚠️ 未対応の行動「${shownName}」のため実行できなかった`,
      physicalResult: `「${shownName}」という動きはできなかった`
    };
  }

  // --- 基本アクション実行コア ---
  function executeActionCore(cmd = {}) {
    const VW = window.VoxelWorld;
    const B = VW.CONST.BLOCK;
    const { actionRaw, action } = normalizeEngineActionName(cmd.action);

    if (!action || !VALID_ACTION_IDS.includes(action)) {
      if (!cmd.skipGoalSwitch) consumePendingGoalDecision();
      AE.state.isResting = false;
      standUpFromSitIfPossible();
      AE.state.justLearnedFacility = null;
      AE.state.justExitedBuilding = null;
      AE.state.justBoardedBalloon = false;
      AE.state.justPlacedChestId = null;
      AE.state.justDiscoveredBalloon = false;
      AE.state.justDiscoveredChest = null;
      AE.state.lastMemoryChangeNotice = '';
      AE.state.lastAiMovePlan = null;
      saveState();
      return buildInvalidActionResult(actionRaw);
    }

    const baseRotY = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const relDirStr = (typeof cmd.dir === 'string') ? cmd.dir : (cmd.dir?.rel || '前');
    const dir = relativeDirToWorldDir(relDirStr, baseRotY);
    const target = String(cmd.target || '').trim();
    const reqN = Math.max(1, Math.floor(Number(cmd.n ?? cmd.steps ?? cmd.count ?? 1) || 1));
    const lifeObj = cmd.lifeObj || (typeof life !== 'undefined' ? life : null);
    const stats = getBodyStats();
    const lims = getMoveLimits();
    const pos = getRobotPos();

    const pendingGoal = cmd.skipGoalSwitch ? null : consumePendingGoalDecision();
    const incomingGoal = String(cmd.goal || (pendingGoal && pendingGoal.goal) || '').trim();
    const incomingGoalTarget = String(cmd.goalTarget || cmd.goal_target || (pendingGoal && pendingGoal.goalTarget) || '').trim();
    const incomingThought = String(cmd.thought || (pendingGoal && pendingGoal.thought) || '').trim();

    AE.state.justLearnedFacility = null;
    AE.state.justExitedBuilding = null;
    AE.state.justBoardedBalloon = false;
    AE.state.justPlacedChestId = null;
    AE.state.justDiscoveredBalloon = false;
    AE.state.justDiscoveredChest = null;
    AE.state.lastMemoryChangeNotice = '';
    AE.state.inSpring = false;
    AE.state.lastAiMovePlan = null;
    if (action !== 'sleep') AE.state.sleepTurnsLeft = 0;
    AE.state.isResting = false;
    const isExplicitSitIntent = (action === 'posture') && (target.toLowerCase().includes('座') || target.toLowerCase() === 'sit');
    if (action !== 'rest' && !isExplicitSitIntent) {
      standUpFromSitIfPossible(pos, stats);
    }
    syncRobotFlags();

    if (!cmd.skipGoalSwitch && !cmd.isManualDebug && action !== 'point') {
      const prevGoalText = AE.state.currentGoal || '';
      const prevGoalTarget = AE.state.currentGoalTarget || '';
      const prevGoalKey = normalizeGoalKey(prevGoalTarget);
      const nextGoalKey = normalizeGoalKey(incomingGoalTarget);

      if (prevGoalKey && nextGoalKey && prevGoalKey !== nextGoalKey) {
        return runGoalSwitchTurn(pos, stats, prevGoalText, incomingGoal, incomingGoalTarget, incomingThought, dir, baseRotY, prevGoalTarget);
      }
      if (!prevGoalKey && nextGoalKey) {
        setCurrentGoal(incomingGoal, incomingGoalTarget);
      } else if (prevGoalKey && nextGoalKey && prevGoalKey === nextGoalKey && incomingGoal) {
        const isStaleExit = incomingGoal.includes('外へ出') || incomingGoal.includes('外に出');
        if (!isStaleExit) AE.state.currentGoal = incomingGoal.slice(0, 32);
      }
    }

    const preRotateActions = ['throw', 'push', 'posture'];
    if (preRotateActions.includes(action) && (dir.dx !== 0 || dir.dz !== 0) && typeof ROBOT !== 'undefined' && ROBOT) {
      ROBOT.rotY = snapRotTo8Dir(dir.rot);
      const curInBld = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
      if (curInBld && curInBld.id === 'balloon') {
        curInBld.facingYaw = ROBOT.rotY;
      }
    }

    const curInsideForCarry = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (AE.state.carriedChest) {
      const tLowCarry = target.toLowerCase();
      const allowPosture = (action === 'posture') && (
        !tLowCarry || tLowCarry === 'なし' || tLowCarry === 'none'
        || tLowCarry.includes('観察') || tLowCarry.includes('見') || tLowCarry === 'look'
        || tLowCarry.includes('立') || tLowCarry === 'stand'
      );
      const allowStorageInteract = (action === 'interact') && Boolean(curInsideForCarry && curInsideForCarry.id === 'storage');
      if (action !== 'move' && action !== 'place' && !allowPosture && !allowStorageInteract) {
        saveState();
        return {
          ok: false, motionHint: 'carry',
          actionLabel: '🧰 宝箱を抱えていてできなかった',
          physicalResult: '両手で宝箱を抱えているためその行動はできなかった（平地移動・下り・[F2]保管庫へ預ける・空き地へplace/target:宝箱で下ろすのみ可）'
        };
      }
    }

    if (action === 'point') {
      return runPointAction(pos, stats, target, dir, baseRotY, incomingGoal, incomingGoalTarget);
    }

    if (action === 'interact') {
      return runInteractAction(pos, stats, target, reqN, lifeObj, dir, baseRotY);
    }

    // 1. move
    if (action === 'move') {
      const maxStepAllowed = AE.state.inWater ? Math.min(3, lims.walkMaxStep) : lims.walkMaxStep;
      const maxBalloonAllowed = lims.balloonMaxStep;

      // 1-0. 気球([V1])搭乗中の 側面降車 / 空中待機target飛行 / 26方向自由飛行
      const insideBalloon = (!AE.state.inWater && VW.getBuildingAt(pos.x, pos.y, pos.z)?.id === 'balloon')
        ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
      if (insideBalloon) {
        const isBalloonGroundedNow = !VW.inBounds(pos.x, pos.y - 1, pos.z) || VW.isSolid(pos.x, pos.y - 1, pos.z);
        const isBalloonLearnedNow = isFacilityRuleLearned(insideBalloon);
        const forceBalloonDescent = Boolean(!isBalloonGroundedNow && isBalloonLearnedNow && dir.dy < 0);

        if (!forceBalloonDescent && isExitVehicleIntent(target)) {
          if (dir.dy !== 0 && !insideBalloon.allowVerticalExit) {
            saveState();
            return {
              ok: false, moved: false, moveSteps: 0, isBalloonMove: true, motionHint: 'blocked',
              actionLabel: '🎈 上下方向へは気球から降りられなかった',
              physicalResult: '気球から上下方向へは降りられなかった（着陸後または同高度の足場がある側面8方向のみ降りられる）'
            };
          }

          let chosenStep = null;
          let chosenOff = null;
          let blockReason = '';

          if (dir.rel !== 'なし' && (dir.dx !== 0 || dir.dz !== 0)) {
            const sr = evaluateSingleMoveStep(pos.x, pos.y, pos.z, dir.dx, dir.dz, 'stand', false, false, stats);
            if (sr.ok) {
              chosenStep = sr;
              chosenOff = { dx: dir.dx, dz: dir.dz, rel: dir.rel };
            } else {
              blockReason = sr.reason;
            }
          } else {
            const curGoalObj = AE.state.currentGoalTarget ? resolveMoveTargetGoal(AE.state.currentGoalTarget, pos, stats) : null;
            const gCoord = getGoalBodyCoord(curGoalObj);
            const preferRel = findBestBalloonExitRel(pos, baseRotY, gCoord ? gCoord.x : null, gCoord ? gCoord.z : null);
            const tryRels = preferRel ? [preferRel, ...HORIZ_REL_DIRS_8.filter(r => r !== preferRel)] : HORIZ_REL_DIRS_8;
            for (let i = 0; i < tryRels.length; i++) {
              const rel = tryRels[i];
              const wd = relativeDirToWorldDir(rel, baseRotY);
              const sr = evaluateSingleMoveStep(pos.x, pos.y, pos.z, wd.dx, wd.dz, 'stand', false, false, stats);
              if (sr.ok) {
                chosenStep = sr;
                chosenOff = { dx: wd.dx, dz: wd.dz, rel };
                break;
              } else if (!blockReason) {
                blockReason = sr.reason;
              }
            }
          }

          if (!chosenStep) {
            const isMidAirNow = !isBalloonGroundedNow;
            saveState();
            return {
              ok: false, moved: false, moveSteps: 0, isBalloonMove: true, motionHint: 'blocked',
              actionLabel: isMidAirNow ? '🎈 空中からは気球を降りられなかった（先に着陸）' : '🎈 気球からその側面へは降りられなかった',
              physicalResult: isMidAirNow
                ? '空中で足場がないため気球から降りられなかった（先にdir:下や斜め下・target:なしへ降下して着陸してから降りる必要がある）'
                : `気球から外へ降りようとしたが、${blockReason || '側面が塞がっていて降りられなかった（空いている側面方向を選ぶ必要がある）'}`
            };
          }

          const ev = chosenStep.ev;
          const nx = chosenStep.nx, nz = chosenStep.nz;
          const hSteps = chosenStep.horizSteps || 1;
          const stepRotY = snapRotTo8Dir(Math.atan2(chosenOff.dx, chosenOff.dz));
          const stepPath = [{
            x: nx, y: ev.destY, z: nz, absX: nx, absZ: nz, subY: ev.destY,
            posture: ev.nextPosture, inWater: Boolean(ev.enterWater), inSpring: false,
            rotY: stepRotY, stepKind: ev.stepKind, diffSub: ev.diffSub, horizSteps: hSteps,
            splash: Boolean(ev.splash), dodgeCell: ev.dodgeCell || null
          }];

          if (ev.voidClearFall) {
            AE.state.inWater = false;
            AE.state.onBuilding = false;
            applyPosToRobot(nx, ev.destY, nz, 'fall');
            saveState();
            return {
              ok: true, moved: true, moveSteps: hSteps, isBalloonMove: true, stepPath, fallDamage: 0, rawFallDamage: 0,
              stageClear: true, gameClear: true, clearedStage: AE.state.stage || 1,
              motionHint: 'joy',
              actionLabel: `🎉 ステージ${AE.state.stage || 1}クリア！底を突き抜けた！`,
              physicalResult: `気球から降りて地下の底を突き抜け、ステージ${AE.state.stage || 1}をクリアした！`
            };
          }

          if (ev.enterWater) {
            AE.state.inWater = true; AE.state.onBuilding = false; AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          } else {
            AE.state.inWater = false; AE.state.diveDepth = 0; AE.state.diveTurns = 0;
            AE.state.onBuilding = Boolean(ev.onBuilding);
          }

          updateBalloonSpatialMemory(insideBalloon, { x: nx, z: nz }, 'exit');

          if (normalizeGoalKey(AE.state.currentGoalTarget) === 'bld:balloon') clearCurrentGoal();
          const keepGoalName = AE.state.currentGoalTarget ? String(AE.state.currentGoalTarget) : '';
          AE.state.justExitedBuilding = { id: insideBalloon.id, name: insideBalloon.name, intendedTarget: keepGoalName };
          AE.state.lastAiMovePlan = {
            points: [
              { x: pos.x, y: pos.y, z: pos.z, inWater: false },
              { x: nx, y: ev.destY, z: nz, inWater: Boolean(ev.enterWater) }
            ],
            isTargetRoute: false,
            isAirRoute: false,
            targetName: ''
          };
          if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = stepRotY;
          applyPosToRobot(nx, ev.destY, nz, ev.nextPosture);
          scanVisibleVoxelsToMemory({ x: nx, y: ev.destY, z: nz }, stats);
          const chestDiscovered = checkChestDiscoveryAt({ x: nx, y: ev.destY, z: nz });
          saveState();

          const dropH = Math.max(0, pos.y - ev.destY);
          const lbl = ev.enterWater
            ? `💦 気球から${chosenOff.rel}へ降りて海へ着水した（落差${dropH}）`
            : (dropH >= 2 ? `☄️ 気球から${chosenOff.rel}へ降りて着地した（落差${dropH}）` : `🎈 気球から${chosenOff.rel}へ降りた`);
          const resTxt = ev.enterWater
            ? `気球の側面(${chosenOff.rel})から外へ降り、落差${dropH}で海へ着水した`
            : (dropH >= 2 ? `気球の側面(${chosenOff.rel})から外へ降り、落差${dropH}で地面へ着地した` : `気球の側面(${chosenOff.rel})から外へ降りた`);

          return {
            ok: true, moved: true, moveSteps: hSteps, isBalloonMove: true, stepPath,
            fallDamage: chosenStep.actualDamage,
            rawFallDamage: chosenStep.rawDamage,
            fulfillmentGain: 0,
            motionHint: ev.enterWater ? 'swim' : (dropH >= 2 ? 'high_drop' : 'normal'),
            chestDiscovered,
            actionLabel: lbl,
            physicalResult: resTxt
          };
        }

        if (!isBalloonLearnedNow) {
          saveState();
          return {
            ok: false, moved: false, moveSteps: 0, isBalloonMove: true, motionHint: 'look',
            actionLabel: '🎈 まだ気球の操縦方法が分からなかった',
            physicalResult: '初めて乗った気球のため操縦方法がまだ分からない（先にinteractで1ターン調べて操縦ルールを覚えるか、target:降りるで降りられる）'
          };
        }

        const balloonGoal = forceBalloonDescent ? null : resolveMoveTargetGoal(target, pos, stats);
        if (balloonGoal) {
          const balloonStepLimit = (reqN <= 1) ? maxBalloonAllowed : Math.min(maxBalloonAllowed, reqN);
          const bPathRes = findBalloonTargetMovePath(pos, balloonGoal, balloonStepLimit);
          const goalDisp = balloonGoal.label || balloonGoal.name;
          const bCoord = getGoalBodyCoord(balloonGoal);

          if (bPathRes && bPathRes.reachedGoal && bPathRes.steps.length === 0) {
            saveState();
            if (bPathRes.alreadyHoveringNear) {
              const landAct = findBestBalloonLandAction(pos, baseRotY, bCoord ? bCoord.x : null, bCoord ? bCoord.z : null);
              const landHint = landAct
                ? `dir:${landAct.rel} / n:${landAct.n} / target:なし で降下して着陸できる`
                : 'dir:下 / target:なし または斜め下へ降下して着陸できる';
              return {
                ok: false, moved: false, moveSteps: 0, isBalloonMove: true, motionHint: 'look_far',
                actionLabel: `🎈 ${goalDisp}の上空で待機中（降下して着陸）`,
                physicalResult: `${goalDisp}の上空で空中待機している（${landHint}）`
              };
            }
            const bestExit = findBestBalloonExitRel(pos, baseRotY, bCoord ? bCoord.x : null, bCoord ? bCoord.z : null) || '前';
            return {
              ok: false, moved: false, moveSteps: 0, isBalloonMove: true, motionHint: 'look_far',
              actionLabel: `🎈 ${goalDisp}は気球の限界位置（${bestExit}へ降りて歩く）`,
              physicalResult: `${goalDisp}のすぐ近くに接地しており、これ以上気球では近づけない（goalTargetを維持したまま dir:${bestExit}・target:降りる で気球から降りて歩いて向かう必要がある）`
            };
          }

          if (bPathRes && bPathRes.steps.length > 0) {
            let curX = pos.x, curY = pos.y, curZ = pos.z;
            let moved = 0;
            const routeWaypoints = [{ x: pos.x, y: pos.y, z: pos.z, inWater: false }];
            let lastHorizRot = baseRotY;

            for (let i = 0; i < bPathRes.steps.length; i++) {
              const st = bPathRes.steps[i];
              const check = canBalloonMoveStep(curX, curY, curZ, st.dx, st.dy, st.dz);
              if (!check.ok || check.willLand) break;
              if (!VW.moveBuildingTo(insideBalloon, check.nx, check.ny, check.nz)) break;
              if (st.dx !== 0 || st.dz !== 0) {
                lastHorizRot = snapRotTo8Dir(Math.atan2(st.dx, st.dz));
              }
              curX = check.nx; curY = check.ny; curZ = check.nz;
              moved++;
              routeWaypoints.push({ x: curX, y: curY, z: curZ, inWater: false });
            }

            if (moved > 0) {
              const lookTargetX = bCoord ? bCoord.x : balloonGoal.anchorX;
              const lookTargetZ = bCoord ? bCoord.z : balloonGoal.anchorZ;
              let finalRotY = lastHorizRot;
              if (bPathRes.reachedGoal && (lookTargetX !== curX || lookTargetZ !== curZ)) {
                finalRotY = snapRotTo8Dir(VW.getAngleBetween(curX, curZ, stats.wRank, lookTargetX, lookTargetZ, 1));
              }
              insideBalloon.facingYaw = finalRotY;
              if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = finalRotY;
              applyPosToRobot(curX, curY, curZ, 'stand');
              updateBalloonSpatialMemory(insideBalloon, null, 'fly');
              scanVisibleVoxelsToMemory({ x: curX, y: curY, z: curZ }, stats);
              const changeNotices = reconcileSpatialMemoryInSight({ x: curX, y: curY, z: curZ }, stats);

              const hasVertChange = routeWaypoints.some(pt => pt.y !== pos.y);
              const stepPath = [{
                x: curX, y: curY, z: curZ, absX: curX, absZ: curZ, subY: curY,
                posture: 'stand', inWater: false, inSpring: false,
                rotY: finalRotY, stepKind: 'balloon_move',
                diffSub: curY - pos.y, horizSteps: moved,
                isArcFlight: hasVertChange, dySign: Math.sign(curY - pos.y),
                waypoints: routeWaypoints,
                splash: false, dodgeCell: null
              }];

              AE.state.lastAiMovePlan = {
                points: routeWaypoints,
                isTargetRoute: true,
                isAirRoute: true,
                targetName: goalDisp,
                landingSpot: null
              };

              const chestDiscovered = checkChestDiscoveryInSight({ x: curX, y: curY, z: curZ }, stats);
              saveState();
              const nearTxt = bPathRes.reachedGoal ? 'の上空まで飛んだ' : 'の方向へ空を飛んだ';
              const hoverNote = bPathRes.reachedGoal ? '（空中待機中・次ターンに下や斜め下・target:なしで降下して着陸可）' : '（空中浮遊中）';
              const chgTxt = changeNotices.length ? `。${changeNotices[0]}` : '';
              return {
                ok: true, moved: true, moveSteps: moved, isBalloonMove: true, stepPath,
                fallDamage: 0, rawFallDamage: 0, fulfillmentGain: 0,
                motionHint: 'normal',
                chestDiscovered,
                actionLabel: `🎈 気球で${goalDisp}${nearTxt}（高さy:${curY}）`,
                physicalResult: `気球に乗って${goalDisp}${nearTxt}（高さy:${curY}）${hoverNote}${chgTxt}`
              };
            }
          }

          if (Math.sign(dir.dx || 0) === 0 && Math.sign(dir.dy || 0) === 0 && Math.sign(dir.dz || 0) === 0) {
            saveState();
            return {
              ok: false, moved: false, moveSteps: 0, isBalloonMove: true, motionHint: 'blocked',
              actionLabel: `🎈 気球で${goalDisp}へ向かう経路が見つからなかった`,
              physicalResult: `気球で${goalDisp}へ向かおうとしたが、障害物や空き不足のため進めなかった`
            };
          }
        }

        const dxB = Math.sign(dir.dx || 0), dyB = Math.sign(dir.dy || 0), dzB = Math.sign(dir.dz || 0);
        if (dxB === 0 && dyB === 0 && dzB === 0) {
          saveState();
          return {
            ok: false, moved: false, moveSteps: 0, isBalloonMove: true, motionHint: 'idle',
            actionLabel: '🎈 気球の移動方向が指定されなかった',
            physicalResult: '気球を動かす方向（水平8方向・斜め上8方向・斜め下8方向・上・下）または target（目的地・降りる）を指定する必要がある'
          };
        }

        const reqFly = Math.max(1, Math.min(maxBalloonAllowed, reqN));
        let curX = pos.x, curY = pos.y, curZ = pos.z;
        let moved = 0;
        let stopReason = '';
        let landed = false;
        const moveRotY = (dxB !== 0 || dzB !== 0) ? snapRotTo8Dir(Math.atan2(dxB, dzB)) : baseRotY;

        for (let s = 0; s < reqFly; s++) {
          const check = canBalloonMoveStep(curX, curY, curZ, dxB, dyB, dzB);
          if (!check.ok) { stopReason = check.reason; break; }
          if (!VW.moveBuildingTo(insideBalloon, check.nx, check.ny, check.nz)) {
            stopReason = '気球を動かせなかった';
            break;
          }
          curX = check.nx; curY = check.ny; curZ = check.nz;
          moved++;
          if (check.willLand) {
            landed = true;
            break;
          }
        }

        if (moved > 0) {
          if (dxB !== 0 || dzB !== 0) {
            insideBalloon.facingYaw = moveRotY;
            if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = moveRotY;
          }
          applyPosToRobot(curX, curY, curZ, 'stand');
          updateBalloonSpatialMemory(insideBalloon, null, landed ? 'land' : 'fly');
          scanVisibleVoxelsToMemory({ x: curX, y: curY, z: curZ }, stats);
          const changeNotices = reconcileSpatialMemoryInSight({ x: curX, y: curY, z: curZ }, stats);
          const isArcFlight = (dyB !== 0 && (dxB !== 0 || dzB !== 0));
          const planPts = isArcFlight
            ? buildBalloonArcLinePoints(pos.x, pos.y, pos.z, curX, curY, curZ, dyB)
            : [
                { x: pos.x, y: pos.y, z: pos.z, inWater: false },
                { x: curX, y: curY, z: curZ, inWater: false }
              ];
          const stepPath = [{
            x: curX, y: curY, z: curZ, absX: curX, absZ: curZ, subY: curY,
            posture: 'stand', inWater: false, inSpring: false,
            rotY: moveRotY, stepKind: 'balloon_move',
            diffSub: curY - pos.y, horizSteps: moved,
            isArcFlight, dySign: dyB,
            waypoints: null,
            splash: false, dodgeCell: null
          }];
          AE.state.lastAiMovePlan = {
            points: planPts,
            isTargetRoute: false,
            isAirRoute: true,
            targetName: '',
            landingSpot: landed ? { x: curX, y: curY, z: curZ } : null
          };
          const chestDiscovered = checkChestDiscoveryInSight({ x: curX, y: curY, z: curZ }, stats);
          saveState();
          const landTxt = landed ? '（安全に着陸した）' : '';
          const stopTxt = stopReason ? `。途中で${stopReason}` : '';
          const chgTxt = changeNotices.length ? `。${changeNotices[0]}` : '';
          return {
            ok: true, moved: true, moveSteps: moved, isBalloonMove: true, stepPath,
            fallDamage: 0, rawFallDamage: 0, fulfillmentGain: 0,
            motionHint: 'normal',
            chestDiscovered,
            actionLabel: `🎈 気球で${dir.rel}へ移動した（高さy:${curY}）${landTxt}`,
            physicalResult: `気球に乗って${dir.rel}へ移動した（高さy:${curY}）${landTxt}${stopTxt}${chgTxt}`
          };
        }

        saveState();
        return {
          ok: false, moved: false, moveSteps: 0, isBalloonMove: true, motionHint: 'blocked',
          actionLabel: `🎈 気球は${dir.rel}へ進めなかった`,
          physicalResult: `気球で${dir.rel}へ進もうとしたが、${stopReason || '塞がっていて進めなかった'}`
        };
      }

      // 1-A. 水中・陸上の垂直移動（上・下）
      if (AE.state.inWater && dir.dy !== 0 && dir.dx === 0 && dir.dz === 0) {
        if (dir.dy > 0) {
          AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          AE.state.lastAiMovePlan = {
            points: [
              { x: pos.x, y: pos.y, z: pos.z, inWater: true },
              { x: pos.x, y: VW.CONST.SEA_SURFACE_Y, z: pos.z, inWater: true }
            ],
            isTargetRoute: false,
            isAirRoute: false,
            targetName: ''
          };
          applyPosToRobot(pos.x, VW.CONST.SEA_SURFACE_Y, pos.z, 'swim');
          saveState();
          return { ok: true, moved: true, moveSteps: 1, motionHint: 'swim', actionLabel: '🏊 水面へ浮上した', physicalResult: '水面へ浮上した' };
        }
        AE.state.diveTurns = (AE.state.diveTurns || 0) + 1;
        if (AE.state.diveTurns > CONST.MAX_DIVE_TURNS) {
          AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          applyPosToRobot(pos.x, VW.CONST.SEA_SURFACE_Y, pos.z, 'swim');
          saveState();
          return { ok: true, moved: true, moveSteps: 1, motionHint: 'swim', actionLabel: '😮‍💨 息が苦しくなって水面へ浮上した', physicalResult: '息が苦しくなって自動で水面へ浮上した' };
        }
        AE.state.diveDepth = Math.min(2, (AE.state.diveDepth || 0) + 1);
        const nextDiveY = VW.CONST.SEA_SURFACE_Y - AE.state.diveDepth;
        AE.state.lastAiMovePlan = {
          points: [
            { x: pos.x, y: pos.y, z: pos.z, inWater: true },
            { x: pos.x, y: nextDiveY, z: pos.z, inWater: true }
          ],
          isTargetRoute: false,
          isAirRoute: false,
          targetName: ''
        };
        applyPosToRobot(pos.x, nextDiveY, pos.z, 'dive');
        saveState();
        return { ok: true, moved: true, moveSteps: 1, motionHint: 'dive', actionLabel: '🤿 海の中へ潜った', physicalResult: '海の中へ潜った' };
      }

      if (!AE.state.inWater && dir.dy !== 0 && dir.dx === 0 && dir.dz === 0) {
        const ny = pos.y + dir.dy;
        const vertBld = VW.getBuildingAt(pos.x, ny, pos.z);
        if (vertBld && vertBld.boardFaces === 'horiz8' && !vertBld.allowVerticalBoard) {
          saveState();
          return {
            ok: false, moved: false, moveSteps: 0, motionHint: 'blocked',
            actionLabel: `🎈 上下からは${getBuildingDisplayInfo(vertBld).name}に乗れなかった`,
            physicalResult: `${getBuildingDisplayInfo(vertBld).name}は真上や真下からは搭乗できない（同じ高さの側面8方向からのみ乗れる）`
          };
        }
        const enterVert = !AE.state.carriedChest ? VW.canEnterBuildingFrom(pos.x, pos.y, pos.z, pos.x, ny, pos.z) : null;
        if (enterVert) {
          markFacilityLearnedOnEnter(enterVert);
          if (enterVert.id === 'balloon') AE.state.justBoardedBalloon = true;
          if (normalizeGoalKey(AE.state.currentGoalTarget) === `bld:${enterVert.id}`) clearCurrentGoal();
          if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = getBuildingExitRotY(enterVert);
          AE.state.lastAiMovePlan = {
            points: [
              { x: pos.x, y: pos.y, z: pos.z, inWater: false },
              { x: pos.x, y: ny, z: pos.z, inWater: false }
            ],
            isTargetRoute: false,
            isAirRoute: false,
            targetName: ''
          };
          applyPosToRobot(pos.x, ny, pos.z, 'stand');
          saveState();
          const fbVert = formatEnteredBuildingFeedback(enterVert, false);
          return { ok: true, moved: true, moveSteps: 1, motionHint: 'normal', importantMemo: fbVert.importantMemo, actionLabel: fbVert.labelText, physicalResult: fbVert.resultText };
        }
        const curBld = VW.getBuildingAt(pos.x, pos.y, pos.z);
        if (curBld && VW.canExitBuildingTo(pos.x, pos.y, pos.z, pos.x, ny, pos.z) && !VW.isSolid(pos.x, ny, pos.z)) {
          AE.state.justExitedBuilding = { id: curBld.id, name: curBld.name, intendedTarget: '' };
          if (!normalizeGoalKey(AE.state.currentGoalTarget)) clearCurrentGoal();
          AE.state.lastAiMovePlan = {
            points: [
              { x: pos.x, y: pos.y, z: pos.z, inWater: false },
              { x: pos.x, y: ny, z: pos.z, inWater: false }
            ],
            isTargetRoute: false,
            isAirRoute: false,
            targetName: ''
          };
          applyPosToRobot(pos.x, ny, pos.z, 'stand');
          scanVisibleVoxelsToMemory({ x: pos.x, y: ny, z: pos.z }, stats);
          saveState();
          return { ok: true, moved: true, moveSteps: 1, motionHint: 'normal', actionLabel: `🚪 ${formatBldLabel(curBld, true, false)}から外へ出た`, physicalResult: `${formatBldLabel(curBld, true, false)}から外へ出た` };
        }
      }

      // 1-B. target指定による歩行上限圏内・最短折れ線ルート移動
      const moveGoal = resolveMoveTargetGoal(target, pos, stats);
      if (moveGoal) {
        const accessSt = getMoveGoalAccessStatus(moveGoal);
        if (!accessSt.ok) {
          const nObj = moveGoal.nature;
          const nLbl = VW.formatNatureLabel(nObj, true);
          if (typeof ROBOT !== 'undefined' && ROBOT) {
            ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, nObj.x, nObj.z, 1));
          }
          markTargetRecognized(`nature:${nObj.id}`, `nature:${nObj.typeId}`);
          if (normalizeGoalKey(AE.state.currentGoalTarget) === `nature:${nObj.id}`) clearCurrentGoal();
          saveState();
          return {
            ok: false, moved: false, moveSteps: 0, motionHint: 'look_far',
            actionLabel: `👀 ${nLbl}は空の高いところにあった`,
            physicalResult: `${nLbl}は空の高いところに浮かんでいて、手が届かなかった`
          };
        }
        const startPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
        const targetStepLimit = (reqN <= 1) ? maxStepAllowed : Math.min(maxStepAllowed, reqN);
        const pathRes = findTargetMovePath(pos, startPosture, Boolean(AE.state.inWater), moveGoal, targetStepLimit, stats);

        if (pathRes && pathRes.reachedGoal && pathRes.steps.length === 0) {
          const chg = reconcileSpatialMemoryInSight(pos, stats);
          if (chg.length > 0) clearCurrentGoal();
          saveState();
          if (chg.length > 0) {
            return {
              ok: false, moved: false, moveSteps: 0, motionHint: 'look_far',
              actionLabel: `🔍 ${chg[0]}`,
              physicalResult: chg[0]
            };
          }
          return {
            ok: false, moved: false, moveSteps: 0, motionHint: 'look',
            actionLabel: `👣 ${moveGoal.label || moveGoal.name}はすでに目の前にある`,
            physicalResult: `${moveGoal.label || moveGoal.name}はすでに手が届く距離にある`
          };
        }

        if (pathRes && pathRes.steps.length > 0) {
          const planPts = [{ x: pos.x, y: pos.y, z: pos.z, inWater: Boolean(AE.state.inWater) }];
          let curX = pos.x, curY = pos.y, curZ = pos.z;
          let curPosture = startPosture;
          let moved = 0, fallDamageTotal = 0, rawFallDamageTotal = 0, lastKind = 'walk';
          let didSplashDive = false, didEnterSea = false, didLandFromWater = false, landedRoof = false, didScrambleClimb = false;
          let enteredBuilding = null, enteredBuildingClimb = false, exitedBuilding = null;
          const stepPath = [];

          for (let i = 0; i < pathRes.steps.length; i++) {
            const st = pathRes.steps[i];
            const ev = st.ev;
            const nx = st.nx, nz = st.nz;
            const hSteps = Math.max(1, Number(st.horizSteps) || 1);
            const stepRotY = snapRotTo8Dir(Math.atan2(nx - curX, nz - curZ));

            if (ev.enterBuilding) {
              enteredBuilding = ev.enterBuilding;
              enteredBuildingClimb = (ev.diffSub || 0) > 0;
              markFacilityLearnedOnEnter(enteredBuilding);
              if (enteredBuilding.id === 'balloon') AE.state.justBoardedBalloon = true;
            }
            if (ev.exitBuilding) exitedBuilding = ev.exitBuilding;

            if (ev.enterWater) {
              AE.state.inWater = true; AE.state.onBuilding = false; AE.state.diveDepth = 0; AE.state.diveTurns = 0;
              if (ev.stepKind === 'enter_water') didEnterSea = true;
            } else {
              if (AE.state.inWater) { AE.state.inWater = false; AE.state.diveDepth = 0; AE.state.diveTurns = 0; didLandFromWater = true; }
              AE.state.onBuilding = Boolean(ev.onBuilding);
              if (ev.onBuilding && (ev.diffSub || 0) < 0) landedRoof = true;
            }

            const isSplashHere = Boolean(ev.splash);
            if (isSplashHere) {
              didSplashDive = true;
              rawFallDamageTotal += computeWaterFallDamageRaw(-(ev.diffSub || 0), stats);
              fallDamageTotal += computeWaterFallDamage(-(ev.diffSub || 0), stats);
            } else if (ev.stepKind === 'high_drop' || ev.stepKind === 'arc_fall') {
              rawFallDamageTotal += computeFallDamageRaw(-(ev.diffSub || 0), stats);
              fallDamageTotal += computeFallDamage(-(ev.diffSub || 0), stats);
            }
            if (ev.stepKind === 'scramble_climb') didScrambleClimb = true;

            curX = nx; curY = ev.destY; curZ = nz; curPosture = ev.nextPosture;
            lastKind = ev.stepKind;
            moved += Math.max(1, Number(st.stepCost) || hSteps);

            planPts.push({ x: curX, y: curY, z: curZ, inWater: Boolean(AE.state.inWater) });
            stepPath.push({
              x: curX, y: curY, z: curZ, absX: curX, absZ: curZ, subY: curY,
              posture: curPosture, inWater: Boolean(AE.state.inWater), inSpring: false,
              rotY: stepRotY, stepKind: ev.stepKind, diffSub: ev.diffSub, horizSteps: hSteps,
              splash: isSplashHere, dodgeCell: ev.dodgeCell || null
            });
          }

          if (enteredBuilding && normalizeGoalKey(AE.state.currentGoalTarget) === `bld:${enteredBuilding.id}`) {
            clearCurrentGoal();
          }

          if (exitedBuilding && !enteredBuilding) {
            AE.state.justExitedBuilding = {
              id: exitedBuilding.id,
              name: exitedBuilding.name,
              intendedTarget: moveGoal.label || moveGoal.name
            };
          }

          AE.state.lastAiMovePlan = {
            points: planPts,
            isTargetRoute: true,
            isAirRoute: false,
            targetName: moveGoal.label || moveGoal.name
          };

          if (typeof ROBOT !== 'undefined' && ROBOT && stepPath.length > 0) {
            if (enteredBuilding) {
              ROBOT.rotY = getBuildingExitRotY(enteredBuilding);
            } else {
              let finalRot = snapRotTo8Dir(stepPath[stepPath.length - 1].rotY);
              const lookTargetX = (moveGoal.kind === 'building' && moveGoal.building) ? moveGoal.building.x : moveGoal.anchorX;
              const lookTargetZ = (moveGoal.kind === 'building' && moveGoal.building) ? moveGoal.building.z : moveGoal.anchorZ;
              if (pathRes.reachedGoal && (lookTargetX !== curX || lookTargetZ !== curZ)) {
                finalRot = snapRotTo8Dir(VW.getAngleBetween(curX, curZ, stats.wRank, lookTargetX, lookTargetZ, 1));
              }
              ROBOT.rotY = finalRot;
              stepPath[stepPath.length - 1].rotY = finalRot;
            }
          }

          applyPosToRobot(curX, curY, curZ, curPosture);
          scanVisibleVoxelsToMemory({ x: curX, y: curY, z: curZ }, stats);
          const changeNotices = reconcileSpatialMemoryInSight({ x: curX, y: curY, z: curZ }, stats);
          if (changeNotices.length > 0 && moveGoal.fromMemory) clearCurrentGoal();
          const chestDiscovered = checkChestDiscoveryAt({ x: curX, y: curY, z: curZ });
          const balloonDiscovered = checkBalloonDiscoveryInSight({ x: curX, y: curY, z: curZ }, stats);
          const firstClimb = (!AE.state.inWater && !AE.state.carriedChest && !enteredBuilding && didScrambleClimb)
            ? consumeFirstSuccessReaction('climb')
            : false;
          saveState();

          const dmgText = fallDamageTotal > 0 ? '（衝撃で少し痛かった）' : '';
          const discText = chestDiscovered ? '。宝箱が視界に入った' : '';
          const chgText = changeNotices.length ? `。${changeNotices[0]}` : '';
          const goalDisp = moveGoal.label || moveGoal.name;
          let labelText = chestDiscovered ? '🧰 宝箱が視界に入った' : `👣 ${goalDisp}へ向かって進んだ${dmgText}`;
          let resultText = `${goalDisp}へ向かって進んだ${dmgText}${discText}${chgText}`;
          let importantMemo = '';

          if (enteredBuilding) {
            const fb = formatEnteredBuildingFeedback(enteredBuilding, enteredBuildingClimb);
            labelText = fb.labelText;
            resultText = fb.resultText;
            importantMemo = fb.importantMemo;
          } else if (exitedBuilding) {
            labelText = `🚪 ${goalDisp}へ向かうため${formatBldLabel(exitedBuilding, true, false)}から外へ出た`;
            resultText = `${goalDisp}へ向かうため${formatBldLabel(exitedBuilding, true, false)}の入口から外へ出た`;
          } else if (pathRes.reachedGoal && moveGoal.stopBeforeBoard && moveGoal.building) {
            labelText = `🎈 ${goalDisp}の横に到着した（次ターン搭乗可）`;
            resultText = `${goalDisp}の同高度側面へ到着した（次のターンに気球方向へmoveすると搭乗できる）`;
          } else if (pathRes.reachedGoal) {
            labelText = changeNotices.length ? `🔍 ${changeNotices[0]}` : `👣 ${goalDisp}の近くへ着いた${dmgText}`;
            resultText = `${goalDisp}へ向かって進み、近くへ着いた${dmgText}${discText}${chgText}`;
          } else if (didEnterSea && didSplashDive) {
            labelText = `💦 ${goalDisp}へ向かい海へ飛び込んだ${dmgText}`;
            resultText = `${goalDisp}へ向かって海へ飛び込んだ${dmgText}`;
          } else if (didLandFromWater) {
            labelText = `🏖️ 海から岸へ上がって${goalDisp}へ向かった`;
            resultText = `海から岸へ上がり、${goalDisp}へ向かって進んだ`;
          } else if (landedRoof) {
            const roofBld = VW.getBuildingAt(curX, curY - 1, curZ);
            const roofName = roofBld ? formatBldLabel(roofBld, true, false) : '建物';
            labelText = `🏠 ${roofName}の屋根へ着地した${dmgText}`;
            resultText = `${roofName}の屋根の上へ着地した${dmgText}`;
          }

          return {
            ok: true, moved: true, moveSteps: moved, stepPath,
            fallDamage: fallDamageTotal, rawFallDamage: rawFallDamageTotal, fulfillmentGain: 0,
            firstSuccessReaction: firstClimb,
            motionHint: AE.state.inWater ? 'swim' : (AE.state.carriedChest ? 'carry' : (enteredBuilding ? 'normal' : (firstClimb ? 'joy' : (lastKind === 'scramble_climb' ? 'normal' : lastKind)))),
            chestDiscovered,
            balloonDiscovered,
            importantMemo,
            actionLabel: labelText,
            physicalResult: resultText
          };
        }

        if (Math.sign(dir.dx || 0) === 0 && Math.sign(dir.dz || 0) === 0) {
          saveState();
          return {
            ok: false, moved: false, moveSteps: 0, motionHint: 'blocked',
            actionLabel: `🚫 ${moveGoal.label || moveGoal.name}へ進めなかった`,
            physicalResult: `${moveGoal.label || moveGoal.name}へ向かう道が塞がっていて進めなかった`
          };
        }
      }

      // 1-C. 通常の自由移動・直線移動（徒歩時に斜め上下dirが来ても水平成分へ安全フォールバック）
      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      if (dx === 0 && dz === 0) {
        saveState();
        return { ok: false, moved: false, moveSteps: 0, motionHint: 'idle', actionLabel: '👣 移動方向が指定されなかった', physicalResult: '移動する向き（前・右前・右・後など）が決まらずその場に留まった' };
      }

      const walkRelLabel = (dir.rel && dir.rel.length >= 2 && (dir.rel.endsWith('上') || dir.rel.endsWith('下')))
        ? dir.rel.slice(0, -1)
        : dir.rel;

      const reqSteps = Math.max(1, Math.min(maxStepAllowed, reqN));
      const startPostureC = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
      const curInsideBldForMove = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;

      // 1-C-1. 地上(屋外)・AIの自由移動(target:なし & n>=2)：相対方向×n歩先を仮ゴールに自動迂回
      if (!cmd.isManualDebug && !AE.state.inWater && !curInsideBldForMove && reqSteps >= 2) {
        const firstStepCheck = evaluateSingleMoveStep(pos.x, pos.y, pos.z, dx, dz, startPostureC, false, false, stats);
        const wantsDirectBuildingEntry = Boolean(firstStepCheck && firstStepCheck.ok && firstStepCheck.ev && firstStepCheck.ev.enterBuilding);
        let maxLandK = 0;
        if (!wantsDirectBuildingEntry) {
          for (let k = 1; k <= reqSteps; k++) {
            const tx = pos.x + dx * k;
            const tz = pos.z + dz * k;
            if (!VW.isLandXZ(tx, tz)) break;
            maxLandK = k;
          }
        }
        if (maxLandK >= 1) {
          const gx = pos.x + dx * maxLandK;
          const gz = pos.z + dz * maxLandK;
          let anchorY = pos.y;
          const topFloorY = VW.findFloorBelowCell(gx, VW.CONST.MAX_Y, gz);
          if (topFloorY >= VW.CONST.MIN_Y
              && !(VW.isNatureBlock && VW.isNatureBlock(gx, topFloorY - 1, gz))
              && !isNaturalSpringBlockAt(gx, topFloorY - 1, gz)
              && !VW.isBuilding(gx, topFloorY - 1, gz)) {
            anchorY = topFloorY;
          }
          const freeGoal = {
            kind: 'free_point',
            code: '',
            name: `${walkRelLabel}方向`,
            label: `${walkRelLabel}方向`,
            anchorX: gx,
            anchorY,
            anchorZ: gz
          };
          const freePathRes = findTargetMovePath(pos, startPostureC, false, freeGoal, reqSteps, stats);
          if (freePathRes && freePathRes.steps.length > 0) {
            const planPts = [{ x: pos.x, y: pos.y, z: pos.z, inWater: false }];
            let curX = pos.x, curY = pos.y, curZ = pos.z;
            let curPosture = startPostureC;
            let movedFree = 0, fallDamageTotal = 0, rawFallDamageTotal = 0, lastKind = 'walk';
            let landedRoof = false, didScrambleClimb = false, didDetour = false;
            const stepPath = [];

            for (let i = 0; i < freePathRes.steps.length; i++) {
              const st = freePathRes.steps[i];
              const ev = st.ev;
              const nx = st.nx, nz = st.nz;
              const hSteps = Math.max(1, Number(st.horizSteps) || 1);
              const stepCost = Math.max(1, Number(st.stepCost) || hSteps);
              const stepRotY = snapRotTo8Dir(Math.atan2(nx - curX, nz - curZ));
              if (st.dx !== dx || st.dz !== dz) didDetour = true;

              AE.state.onBuilding = Boolean(ev.onBuilding);
              if (ev.onBuilding && (ev.diffSub || 0) < 0) landedRoof = true;

              if (ev.stepKind === 'high_drop' || ev.stepKind === 'arc_fall') {
                rawFallDamageTotal += computeFallDamageRaw(-(ev.diffSub || 0), stats);
                fallDamageTotal += computeFallDamage(-(ev.diffSub || 0), stats);
              }
              if (ev.stepKind === 'scramble_climb') didScrambleClimb = true;

              curX = nx; curY = ev.destY; curZ = nz; curPosture = ev.nextPosture;
              lastKind = ev.stepKind;
              movedFree += stepCost;

              planPts.push({ x: curX, y: curY, z: curZ, inWater: false });
              stepPath.push({
                x: curX, y: curY, z: curZ, absX: curX, absZ: curZ, subY: curY,
                posture: curPosture, inWater: false, inSpring: false,
                rotY: stepRotY, stepKind: ev.stepKind, diffSub: ev.diffSub, horizSteps: hSteps,
                splash: false, dodgeCell: ev.dodgeCell || null
              });
            }

            AE.state.lastAiMovePlan = {
              points: planPts,
              isTargetRoute: false,
              isAirRoute: false,
              targetName: ''
            };
            if (typeof ROBOT !== 'undefined' && ROBOT && stepPath.length > 0) {
              const finalRot = snapRotTo8Dir(stepPath[stepPath.length - 1].rotY);
              ROBOT.rotY = finalRot;
              stepPath[stepPath.length - 1].rotY = finalRot;
            }
            applyPosToRobot(curX, curY, curZ, curPosture);
            scanVisibleVoxelsToMemory({ x: curX, y: curY, z: curZ }, stats);
            const changeNotices = reconcileSpatialMemoryInSight({ x: curX, y: curY, z: curZ }, stats);
            const chestDiscovered = checkChestDiscoveryAt({ x: curX, y: curY, z: curZ });
            const balloonDiscovered = checkBalloonDiscoveryInSight({ x: curX, y: curY, z: curZ }, stats);
            const firstClimb = (!AE.state.inWater && !AE.state.carriedChest && didScrambleClimb)
              ? consumeFirstSuccessReaction('climb')
              : false;
            saveState();

            const dmgText = fallDamageTotal > 0 ? '（衝撃で少し痛かった）' : '';
            const discText = chestDiscovered ? '。宝箱が視界に入った' : '';
            const chgText = changeNotices.length ? `。${changeNotices[0]}` : '';
            const detourNote = didDetour ? '障害物を避けながら' : '';
            let labelText = chestDiscovered
              ? '🧰 宝箱が視界に入った'
              : (AE.state.carriedChest
                ? `🧰 宝箱を抱えて${walkRelLabel}へ運んだ${dmgText}`
                : `👣 ${walkRelLabel}へ${detourNote}進んだ${dmgText}`);
            let resultText = AE.state.carriedChest
              ? `空の宝箱を抱えて${walkRelLabel}へ${detourNote}運んだ${dmgText}${discText}${chgText}`
              : `${walkRelLabel}へ${detourNote}進んだ${dmgText}${discText}${chgText}`;
            if (landedRoof) {
              const roofBld = VW.getBuildingAt(curX, curY - 1, curZ);
              const roofName = roofBld ? formatBldLabel(roofBld, true, false) : '建物';
              labelText = `🏠 ${roofName}の屋根へ着地した${dmgText}`;
              resultText = `${roofName}の屋根の上へ着地した${dmgText}`;
            }

            return {
              ok: true, moved: true, moveSteps: movedFree, stepPath,
              fallDamage: fallDamageTotal, rawFallDamage: rawFallDamageTotal, fulfillmentGain: 0,
              firstSuccessReaction: firstClimb,
              motionHint: AE.state.carriedChest ? 'carry' : (firstClimb ? 'joy' : (lastKind === 'scramble_climb' ? 'normal' : lastKind)),
              chestDiscovered,
              balloonDiscovered,
              importantMemo: '',
              actionLabel: labelText,
              physicalResult: resultText
            };
          }

          if (!(firstStepCheck && firstStepCheck.ok && firstStepCheck.ev && firstStepCheck.ev.voidClearFall)) {
            const blkReason = (firstStepCheck && !firstStepCheck.ok && firstStepCheck.reason)
              ? firstStepCheck.reason
              : '安全な道が塞がっていて進めなかった';
            saveState();
            return {
              ok: false, moved: false, moveSteps: 0, motionHint: 'blocked',
              actionLabel: `🚫 ${walkRelLabel}へ進めなかった`,
              physicalResult: `${walkRelLabel}へ進もうとしたが、${blkReason}`
            };
          }
        }
      }

      // 1-C-2. 直線移動（手動テストパッド・n=1・水中・建物入退室・海方向など）
      let curX = pos.x, curY = pos.y, curZ = pos.z;
      let curPosture = startPostureC;
      let moved = 0, fallDamageTotal = 0, rawFallDamageTotal = 0, stopReason = '', lastKind = 'walk';
      let didSplashDive = false, didEnterSea = false, didLandFromWater = false, landedRoof = false, didScrambleClimb = false;
      let enteredBuilding = null, enteredBuildingClimb = false, exitedBuilding = null;
      let stoppedBeforeBalloon = false;
      let hasDescended = false;
      const stepPath = [];
      const linePts = [{ x: pos.x, y: pos.y, z: pos.z, inWater: Boolean(AE.state.inWater) }];

      while (moved < reqSteps) {
        const stepRes = evaluateSingleMoveStep(curX, curY, curZ, dx, dz, curPosture, Boolean(AE.state.inWater), hasDescended, stats);
        if (!stepRes.ok) { stopReason = stepRes.reason; break; }

        const ev = stepRes.ev;
        if (ev.enterBuilding && ev.enterBuilding.requireStopBeforeBoard && moved > 0) {
          stoppedBeforeBalloon = true;
          stopReason = '気球の横へ到着した（搭乗は次のターンで行う）';
          break;
        }

        const budget = resolveStepBudget(moved, reqSteps, stepRes, true);
        if (!budget.ok) break;

        const nx = stepRes.nx, nz = stepRes.nz;
        const horizSteps = stepRes.horizSteps || 1;
        const stepRotY = snapRotTo8Dir(Math.atan2(nx - curX, nz - curZ));

        if (ev.voidClearFall) {
          stepPath.push({
            x: nx, y: ev.destY, z: nz, absX: nx, absZ: nz, subY: ev.destY,
            posture: 'fall', inWater: false, inSpring: false,
            rotY: stepRotY, stepKind: 'void_clear_fall', diffSub: ev.diffSub, horizSteps, splash: false,
            dodgeCell: ev.dodgeCell || null
          });
          AE.state.onBuilding = false;
          applyPosToRobot(nx, ev.destY, nz, 'fall');
          saveState();
          return {
            ok: true, moved: true, moveSteps: moved + budget.cost, stepPath, fallDamage: 0, rawFallDamage: 0,
            stageClear: true, gameClear: true, clearedStage: AE.state.stage || 1,
            motionHint: 'joy',
            actionLabel: `🎉 ステージ${AE.state.stage || 1}クリア！底を突き抜けた！`,
            physicalResult: `地下の底辺を突き抜けて下へ落下し、ステージ${AE.state.stage || 1}をクリアした！`
          };
        }

        if (ev.enterBuilding) {
          enteredBuilding = ev.enterBuilding;
          enteredBuildingClimb = (ev.diffSub || 0) > 0;
          markFacilityLearnedOnEnter(enteredBuilding);
          if (enteredBuilding.id === 'balloon') AE.state.justBoardedBalloon = true;
        }
        if (ev.exitBuilding) exitedBuilding = ev.exitBuilding;

        if (ev.enterWater) {
          AE.state.inWater = true; AE.state.onBuilding = false; AE.state.diveDepth = 0; AE.state.diveTurns = 0;
          if (ev.stepKind === 'enter_water') didEnterSea = true;
        } else {
          if (AE.state.inWater) { AE.state.inWater = false; AE.state.diveDepth = 0; AE.state.diveTurns = 0; didLandFromWater = true; }
          AE.state.onBuilding = Boolean(ev.onBuilding);
          if (ev.onBuilding && (ev.diffSub || 0) < 0) landedRoof = true;
        }

        const isSplashHere = Boolean(ev.splash);
        if (isSplashHere) didSplashDive = true;
        rawFallDamageTotal += stepRes.rawDamage;
        fallDamageTotal += stepRes.actualDamage;

        if ((ev.diffSub || 0) < 0) hasDescended = true;
        if (ev.stepKind === 'scramble_climb') didScrambleClimb = true;

        curX = nx; curY = ev.destY; curZ = nz; curPosture = ev.nextPosture;
        lastKind = ev.stepKind;
        moved += budget.cost;

        linePts.push({ x: curX, y: curY, z: curZ, inWater: Boolean(AE.state.inWater) });
        stepPath.push({
          x: curX, y: curY, z: curZ, absX: curX, absZ: curZ, subY: curY,
          posture: curPosture, inWater: Boolean(AE.state.inWater), inSpring: false,
          rotY: stepRotY, stepKind: ev.stepKind, diffSub: ev.diffSub, horizSteps, splash: isSplashHere,
          dodgeCell: ev.dodgeCell || null
        });

        if (budget.turnEnds) break;
      }

      if (moved > 0) {
        if (enteredBuilding && normalizeGoalKey(AE.state.currentGoalTarget) === `bld:${enteredBuilding.id}`) {
          clearCurrentGoal();
        }
        if (exitedBuilding && !enteredBuilding) {
          AE.state.justExitedBuilding = {
            id: exitedBuilding.id,
            name: exitedBuilding.name,
            intendedTarget: ''
          };
          if (!normalizeGoalKey(AE.state.currentGoalTarget)
              || (AE.state.currentGoal && (AE.state.currentGoal.includes('外へ出') || AE.state.currentGoal.includes('外に出')))) {
            clearCurrentGoal();
          }
        }
        if (linePts.length >= 2) {
          AE.state.lastAiMovePlan = {
            points: linePts,
            isTargetRoute: false,
            isAirRoute: false,
            targetName: ''
          };
        }
        if (typeof ROBOT !== 'undefined' && ROBOT && stepPath.length > 0) {
          if (enteredBuilding) {
            ROBOT.rotY = getBuildingExitRotY(enteredBuilding);
          } else {
            const finalRot = snapRotTo8Dir(stepPath[stepPath.length - 1].rotY);
            ROBOT.rotY = finalRot;
            stepPath[stepPath.length - 1].rotY = finalRot;
          }
        }
        applyPosToRobot(curX, curY, curZ, curPosture);
        scanVisibleVoxelsToMemory({ x: curX, y: curY, z: curZ }, stats);
        const changeNotices = reconcileSpatialMemoryInSight({ x: curX, y: curY, z: curZ }, stats);
        const chestDiscovered = checkChestDiscoveryAt({ x: curX, y: curY, z: curZ });
        const balloonDiscovered = checkBalloonDiscoveryInSight({ x: curX, y: curY, z: curZ }, stats);
        const firstClimb = (!AE.state.inWater && !AE.state.carriedChest && !enteredBuilding && didScrambleClimb)
          ? consumeFirstSuccessReaction('climb')
          : false;
        saveState();

        const dmgText = fallDamageTotal > 0 ? '（衝撃で少し痛かった）' : '';
        const stopText = stopReason ? `。途中で${stopReason}` : '';
        const discText = chestDiscovered ? '。宝箱が視界に入った' : '';
        const chgText = changeNotices.length ? `。${changeNotices[0]}` : '';
        let labelText = chestDiscovered
          ? '🧰 宝箱が視界に入った'
          : (stoppedBeforeBalloon ? '🎈 気球の横に到着した（次ターン搭乗可）'
            : (AE.state.carriedChest ? `🧰 宝箱を抱えて${walkRelLabel}へ運んだ${dmgText}` : `👣 ${walkRelLabel}へ進んだ${dmgText}`));
        let resultText = AE.state.carriedChest
          ? `空の宝箱を抱えて${walkRelLabel}へ運んだ${dmgText}${stopText}${discText}${chgText}`
          : `${walkRelLabel}へ進んだ${dmgText}${stopText}${discText}${chgText}`;
        let importantMemo = '';

        if (enteredBuilding) {
          const fb = formatEnteredBuildingFeedback(enteredBuilding, enteredBuildingClimb);
          labelText = fb.labelText;
          resultText = fb.resultText;
          importantMemo = fb.importantMemo;
        } else if (exitedBuilding) {
          labelText = `🚪 ${formatBldLabel(exitedBuilding, true, false)}から外へ出た`;
          resultText = `${formatBldLabel(exitedBuilding, true, false)}の入口から${walkRelLabel}へ外へ出た`;
        } else if (didEnterSea && didSplashDive) {
          labelText = `💦 ${walkRelLabel}の海へ飛び込んだ${dmgText}`;
          resultText = `${walkRelLabel}の海へ飛び込んで着水した${dmgText}`;
        } else if (didEnterSea) {
          labelText = `🌊 ${walkRelLabel}の海へ入った`;
          resultText = `${walkRelLabel}の海へ入って着水した`;
        } else if (didLandFromWater) {
          labelText = `🏖️ 海から${walkRelLabel}の岸へ上がった`;
          resultText = `海から${walkRelLabel}の岸へ上がった`;
        } else if (AE.state.inWater) {
          labelText = `🏊 ${walkRelLabel}へ泳いだ`;
          resultText = `海を${walkRelLabel}へ泳いだ${stopText}`;
        } else if (landedRoof) {
          const roofBld = VW.getBuildingAt(curX, curY - 1, curZ);
          const roofName = roofBld ? formatBldLabel(roofBld, true, false) : '建物';
          labelText = `🏠 ${roofName}の屋根へ着地した${dmgText}`;
          resultText = `${roofName}の屋根の上へ着地した${dmgText}`;
        }

        return {
          ok: true, moved: true, moveSteps: moved, stepPath,
          fallDamage: fallDamageTotal, rawFallDamage: rawFallDamageTotal, fulfillmentGain: 0,
          firstSuccessReaction: firstClimb,
          motionHint: AE.state.inWater ? 'swim' : (AE.state.carriedChest ? 'carry' : (enteredBuilding ? 'normal' : (firstClimb ? 'joy' : (lastKind === 'scramble_climb' ? 'normal' : lastKind)))),
          chestDiscovered,
          balloonDiscovered,
          importantMemo,
          actionLabel: labelText,
          physicalResult: resultText
        };
      }
      saveState();
      return {
        ok: false, moved: false, moveSteps: 0, motionHint: 'blocked',
        actionLabel: `🚫 ${walkRelLabel}へ進めなかった`,
        physicalResult: `${walkRelLabel}へ進もうとしたが、${stopReason || '塞がっていて進めなかった'}`
      };
    }

    const insideBldNow = !AE.state.inWater ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    if (insideBldNow && ['dig', 'throw', 'push'].includes(action)) {
      saveState();
      return { ok: false, motionHint: 'idle', actionLabel: `🚫 ${getBuildingDisplayInfo(insideBldNow).name}の中ではできなかった`, physicalResult: `${getBuildingDisplayInfo(insideBldNow).name}の室内ではその行動はできなかった` };
    }

    // #5 [F1]交換所・[F2]保管庫の室内では食べる・飲む・遊ぶ・休憩を物理側でも禁止
    if (insideBldNow && isUtilityFacilityId(insideBldNow) && ['eat', 'drink', 'play', 'rest'].includes(action)) {
      const bLblU = formatBldLabel(insideBldNow, true, false);
      saveState();
      return {
        ok: false, motionHint: 'idle',
        actionLabel: `🚫 ${bLblU}の中ではできなかった`,
        physicalResult: `${bLblU}の室内では食べる・飲む・遊ぶ・休憩はできなかった（外へ出てから行う必要がある）`
      };
    }

    // 2. posture（観察・見わたす＝立ったままキョロキョロ look_far）
    if (action === 'posture') {
      if (AE.state.inWater) {
        saveState();
        return { ok: false, motionHint: 'swim', actionLabel: '🏊 水中では姿勢を変えられなかった', physicalResult: '水の中では姿勢を変えられなかった' };
      }
      const tLow = target.toLowerCase();
      if (tLow.includes('しゃが') || tLow === 'crouch' || tLow === 'crawl') {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'crawl';
        saveState();
        return { ok: true, motionHint: 'crawl', actionLabel: '🧎 しゃがんだ', physicalResult: 'しゃがみ姿勢になった' };
      }
      if (tLow.includes('立') || tLow === 'stand') {
        if (!insideBldNow) {
          const clear = VW.getCeilingClearance(pos.x, pos.y, pos.z, stats.wRank);
          if (clear < stats.standH) {
            saveState();
            return { ok: false, motionHint: 'crawl', actionLabel: '🚫 天井がつかえて立てなかった', physicalResult: '頭上の天井が低くて立ち上がれなかった' };
          }
        }
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'stand';
        saveState();
        return { ok: true, motionHint: AE.state.carriedChest ? 'carry' : 'stand', actionLabel: '🧍 立ち上がった', physicalResult: '立ち上がった' };
      }
      if (tLow.includes('座') || tLow === 'sit') {
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'sit';
        saveState();
        return { ok: true, motionHint: 'sit', actionLabel: '🪑 その場に座った', physicalResult: 'その場に座った' };
      }
      if (tLow.includes('ジャンプ') || tLow === 'jump') {
        if (insideBldNow) {
          saveState();
          return { ok: false, motionHint: 'idle', actionLabel: '🚫 室内では跳べなかった', physicalResult: `${getBuildingDisplayInfo(insideBldNow).name}の中ではジャンプできなかった` };
        }
        const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
        const clear = VW.getCeilingClearance(pos.x, pos.y, pos.z, stats.wRank);
        if (clear <= stats.bodyHeight) {
          saveState();
          return { ok: false, motionHint: 'idle', actionLabel: '🚫 頭上がつかえて跳べなかった', physicalResult: '頭上に余裕がなくジャンプできなかった' };
        }
        if (dx !== 0 || dz !== 0) {
          const ev = evaluateStepTarget(pos.x, pos.z, pos.x + dx, pos.z + dz, pos.y, 'stand', stats, 1);
          if (ev.ok && !ev.waterfallGameOver && !ev.enterBuilding) {
            const jRot = snapRotTo8Dir(Math.atan2(dx, dz));
            if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = jRot;
            if (ev.voidClearFall) {
              AE.state.inWater = false;
              AE.state.onBuilding = false;
              applyPosToRobot(pos.x + dx, ev.destY, pos.z + dz, 'fall');
              saveState();
              return {
                ok: true, moved: true, moveSteps: 1, fallDamage: 0, rawFallDamage: 0,
                stageClear: true, gameClear: true, clearedStage: AE.state.stage || 1,
                stepPath: [{ x: pos.x + dx, y: ev.destY, z: pos.z + dz, absX: pos.x + dx, absZ: pos.z + dz, subY: ev.destY, posture: 'fall', inWater: false, inSpring: false, rotY: jRot, stepKind: 'void_clear_fall', diffSub: ev.destY - pos.y, horizSteps: 1, splash: false, dodgeCell: ev.dodgeCell || null }],
                motionHint: 'joy',
                actionLabel: `🎉 ステージ${AE.state.stage || 1}クリア！底を突き抜けた！`,
                physicalResult: `地下の底辺へ飛び降り、ステージ${AE.state.stage || 1}をクリアした！`
              };
            }
            AE.state.inWater = Boolean(ev.enterWater);
            AE.state.onBuilding = Boolean(ev.onBuilding);
            const jDiff = ev.destY - pos.y;
            const jSplash = ev.enterWater && (jDiff < 0);
            const jRawDmg = jSplash ? computeWaterFallDamageRaw(-jDiff, stats) : computeFallDamageRaw(-jDiff, stats);
            const jDmg = jSplash ? computeWaterFallDamage(-jDiff, stats) : computeFallDamage(-jDiff, stats);
            applyPosToRobot(pos.x + dx, ev.destY, pos.z + dz, ev.nextPosture);
            scanVisibleVoxelsToMemory({ x: pos.x + dx, y: ev.destY, z: pos.z + dz }, stats);
            saveState();
            const jDmgText = jDmg > 0 ? '（衝撃で少し痛かった）' : '';
            return {
              ok: true, moved: true, moveSteps: 1, fallDamage: jDmg, rawFallDamage: jRawDmg, fulfillmentGain: 0,
              stepPath: [{ x: pos.x + dx, y: ev.destY, z: pos.z + dz, absX: pos.x + dx, absZ: pos.z + dz, subY: ev.destY, posture: ev.nextPosture, inWater: Boolean(ev.enterWater), inSpring: false, rotY: jRot, stepKind: ev.enterWater ? 'enter_water' : 'jump_step', diffSub: jDiff, horizSteps: 1, splash: jSplash, dodgeCell: ev.dodgeCell || null }],
              motionHint: 'jump',
              actionLabel: jSplash ? `💦 ${dir.rel}の海へ跳び込んだ` : `🦘 ${dir.rel}へジャンプした`,
              physicalResult: (jSplash ? `${dir.rel}の海へジャンプして飛び込んだ` : `${dir.rel}へジャンプした`) + jDmgText
            };
          }
        }
        saveState();
        return { ok: true, motionHint: 'jump', actionLabel: '🦘 その場でジャンプした', physicalResult: 'その場でぴょんとジャンプした' };
      }

      const curGKey = normalizeGoalKey(AE.state.currentGoalTarget);
      if (curGKey === 'observe' || curGKey === 'explore'
          || (!curGKey && AE.state.currentGoal && (AE.state.currentGoal.includes('見渡') || AE.state.currentGoal.includes('見わた') || AE.state.currentGoal.includes('観察')))) {
        clearCurrentGoal();
      }
      if (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture === 'sit') {
        const canStandHere = Boolean(insideBldNow) || VW.getCeilingClearance(pos.x, pos.y, pos.z, stats.wRank) >= stats.standH;
        if (canStandHere) ROBOT.posture = 'stand';
      }
      scanVisibleVoxelsToMemory(pos, stats);
      saveState();

      if (insideBldNow && insideBldNow.id === 'balloon') {
        const groundedNow = !VW.inBounds(pos.x, pos.y - 1, pos.z) || VW.isSolid(pos.x, pos.y - 1, pos.z);
        if (!groundedNow) {
          return {
            ok: true,
            motionHint: 'look_far',
            actionLabel: '🎈 上空から島のまわりを見わたした',
            physicalResult: '気球で浮かんだ上空から、島のまわりをじっくり見わたした'
          };
        }
        return {
          ok: true,
          motionHint: 'look_far',
          actionLabel: '👀 接地した気球から周囲を見た（浮上すると広く見える）',
          physicalResult: '地面に着いたままの気球から周囲を見た（上へ浮上すると空の上から広く見わたせる）'
        };
      }

      const isNoDir = (!dir.rel || dir.rel === 'なし');
      return {
        ok: true,
        motionHint: AE.state.carriedChest ? 'carry' : 'look_far',
        actionLabel: isNoDir ? '👀 まわりを見わたした' : `👀 ${dir.rel}を見わたした`,
        physicalResult: isNoDir ? 'まわりをじっくり見わたした' : `${dir.rel}のあたりをじっくり見わたした`
      };
    }

    // 3. dig
    if (action === 'dig') {
      const isPureDown = (dir.dy < 0 && dir.dx === 0 && dir.dz === 0)
        || target.includes('真下')
        || (dir.dx === 0 && dir.dz === 0 && target.includes('下'))
        || target.toLowerCase() === 'under';
      if (isPureDown) {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🚫 真下は掘れなかった',
          physicalResult: '自分の真下の地面は掘れなかった（周囲8マスや前下・右下・後下・左下の土を掘る必要がある）'
        };
      }

      const digDir = (dir.rel === 'なし' || (dir.dx === 0 && dir.dz === 0 && dir.dy === 0))
        ? relativeDirToWorldDir('前', baseRotY)
        : dir;
      const dx = Math.sign(digDir.dx || 0), dz = Math.sign(digDir.dz || 0), dyDig = Math.sign(digDir.dy || 0);
      const digRule = resolveGatherRule('dig_soil', { baseQty: stats.digQuota });
      const maxDig = Math.max(1, Math.min(digRule.qty, reqN));

      let primaryMode = 'front';
      let modeOrder = ['front', 'down'];
      if ((dyDig > 0 && dx === 0 && dz === 0) || (dx === 0 && dz === 0 && (target.includes('上') || target.toLowerCase() === 'up'))) {
        primaryMode = 'up';
        modeOrder = ['up'];
      } else if (dyDig > 0 && (dx !== 0 || dz !== 0)) {
        primaryMode = 'slant_up';
        modeOrder = ['slant_up'];
      } else if (dyDig < 0 && (dx !== 0 || dz !== 0)) {
        primaryMode = 'down';
        modeOrder = ['down'];
      }

      let hitProtected = false, hitBuilding = false, hitSpring = false, hitSign = false, hitChest = false;
      let dugCount = 0, overheadDugCount = 0;
      let baggedCount = 0, stackedCount = 0, returnedCount = 0;
      let gemsBagged = 0, gemsDropped = 0;
      let usedMode = primaryMode;
      const dugSoils = [];

      const runDigPass = (modeName) => {
        const candidates = buildDigCandidates(modeName, pos.x, pos.y, pos.z, dx, dz, stats);
        let dugInPass = 0;
        while (dugCount < maxDig) {
          let picked = null;
          for (let i = 0; i < candidates.length; i++) {
            const c = candidates[i];
            if (c.done) continue;
            const blk = VW.get(c.x, c.y, c.z);
            if (blk === B.AIR) { c.done = true; continue; }
            if (blk === B.SIGN) { hitSign = true; c.done = true; continue; }
            if (blk === B.CHEST) { hitChest = true; c.done = true; continue; }
            if (blk === B.BUILDING) { hitBuilding = true; c.done = true; continue; }
            if (blk === B.SPRING) { hitSpring = true; c.done = true; continue; }
            if (!VW.isDiggable(c.x, c.y, c.z)) { hitProtected = true; c.done = true; continue; }
            if (!isCellExposedForDig(c.x, c.y, c.z)) continue;
            picked = c;
            break;
          }
          if (!picked) break;
          picked.done = true;
          const prevBlk = VW.get(picked.x, picked.y, picked.z);
          VW.set(picked.x, picked.y, picked.z, B.AIR);
          markVoxelSeen(picked.x, picked.y, picked.z);
          if (picked.isOverhead) overheadDugCount++;

          if (prevBlk === B.GEM) {
            markKindRecognized('item:gem');
            if (addBagItem('gem', 1) > 0) gemsBagged++;
            else {
              const fy = VW.findFloorBelowCell(picked.x, picked.y, picked.z);
              if (fy >= VW.CONST.MIN_Y && VW.inBounds(picked.x, fy, picked.z)) VW.addItem('gem', picked.x, fy, picked.z, 1);
              gemsDropped++;
            }
          } else {
            markKindRecognized('item:soil');
            dugSoils.push({ x: picked.x, y: picked.y, z: picked.z });
          }
          dugCount++;
          dugInPass++;
        }
        return dugInPass;
      };

      for (let m = 0; m < modeOrder.length && dugCount === 0; m++) {
        if (runDigPass(modeOrder[m]) > 0) usedMode = modeOrder[m];
      }

      if (dugCount === 0) {
        const modeJa = primaryMode === 'up' ? '頭上' : digDir.rel;
        let reason = '';
        if (hitSign) reason = '硬い木の板があって掘れなかった';
        else if (hitChest) reason = '硬い宝箱があって掘れなかった（周囲を掘って下の土が見えれば掘り落とせる）';
        else if (hitBuilding) reason = '硬い建物の壁で掘れなかった（周囲を掘って下の土が見えれば掘り落とせる）';
        else if (hitSpring) reason = '湧き水は掘れなかった';
        else if (hitProtected) reason = '硬すぎて素手では掘れなかった';
        else if (primaryMode === 'front') {
          const tx = pos.x + dx, tz = pos.z + dz;
          if (!VW.isLandXZ(tx, tz)) {
            reason = `${modeJa}は海のため掘れる土がなかった`;
          } else {
            const floorY = VW.findFloorBelowCell(tx, pos.y, tz);
            if (floorY < VW.CONST.MIN_Y) {
              reason = `${modeJa}は底の見えない穴で掘れる土がなかった`;
            } else if (floorY < pos.y) {
              const depthGap = pos.y - floorY;
              reason = `${modeJa}は${depthGap}段低くて手が届かなかった（moveで穴へ降りてから掘る必要がある）`;
            } else {
              reason = `${modeJa}の1マス先に露出して掘れる土がなかった`;
            }
          }
        } else {
          reason = `${modeJa}に露出して掘れる土がなかった`;
        }
        saveState();
        return { ok: false, motionHint: 'dig', actionLabel: `✋ ${modeJa}は掘れなかった`, physicalResult: reason };
      }

      if ((dx !== 0 || dz !== 0) && typeof ROBOT !== 'undefined' && ROBOT) {
        ROBOT.rotY = snapRotTo8Dir(digDir.rot);
      }

      const collapsedSprings = VW.checkAndCollapseSprings();
      const gravRes = settleWorldGravity();
      const stepPath = [];
      const robGrav = resolveRobotAfterGravity(pos, stats, stepPath);
      const curX = Number.isFinite(robGrav.curX) ? robGrav.curX : pos.x;
      const curY = robGrav.curY;
      const curZ = Number.isFinite(robGrav.curZ) ? robGrav.curZ : pos.z;
      const digDropSub = robGrav.digDropSub;
      const underFallDmg = robGrav.underFallDmg;

      const rotAfterDig = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : baseRotY);
      dugSoils.forEach(t => {
        if (addBagItem('soil', 1) > 0) {
          baggedCount++;
          return;
        }
        if (robGrav.voidClearFall) return;
        const stackSpot = findFullBagSoilStackSpot(curX, curY, curZ, rotAfterDig, stats);
        if (stackSpot) {
          VW.set(stackSpot.x, stackSpot.y, stackSpot.z, B.LOOSE_SOIL);
          stackedCount++;
          return;
        }
        if (t.x !== curX || t.z !== curZ) {
          const fy = VW.findFloorBelowCell(t.x, Math.max(t.y, curY), t.z);
          if (fy >= VW.CONST.MIN_Y && VW.inBounds(t.x, fy, t.z) && !VW.isSolid(t.x, fy, t.z)) {
            VW.set(t.x, fy, t.z, B.LOOSE_SOIL);
            returnedCount++;
          }
        }
      });

      // 水辺（湧き水または海から2マス以内）の掘削時、確率50%・1日2個上限で粘土を追加取得（満杯時は土取得を妨げず粘土のみ足元ドロップ）
      let clayBagged = 0, clayDropped = 0;
      if (!robGrav.voidClearFall && dugSoils.length > 0 && isNearWaterForClay(pos)) {
        const clayToday = getCurrentGameDaySafe();
        const clayRule = resolveGatherRule('clay_dig');
        const clayLimit = Number.isFinite(Number(clayRule.dailyLimit)) ? Number(clayRule.dailyLimit) : 2;
        if (getDailyGatherCount('clay_dig', clayToday) < clayLimit) {
          const randClay = (typeof AE._debugRandomOverride === 'function')
            ? Number(AE._debugRandomOverride())
            : Math.random();
          const clayChance = (clayRule.chance !== null && Number.isFinite(Number(clayRule.chance))) ? Number(clayRule.chance) : 0.5;
          if (randClay < clayChance) {
            incrementDailyGatherCount('clay_dig', clayToday, 1);
            const clayQty = Math.max(1, clayRule.qty || 1);
            const clayGrant = grantNatureItemToRobot('clay', { x: curX, y: curY, z: curZ }, clayQty);
            markKindRecognized('item:clay');
            clayBagged = clayGrant.added;
            clayDropped = clayGrant.dropped;
          }
        }
      }

      if (robGrav.voidClearFall) {
        saveState();
        return {
          ok: true, moved: true, stepPath, fallDamage: 0, rawFallDamage: 0,
          stageClear: true, gameClear: true, clearedStage: AE.state.stage || 1,
          motionHint: 'joy',
          actionLabel: `🎉 ステージ${AE.state.stage || 1}クリア！最下層を掘り抜いた！`,
          physicalResult: `地下の最下層を掘り抜いて下へ落下し、ステージ${AE.state.stage || 1}をクリアした！`
        };
      }

      scanVisibleVoxelsToMemory({ x: curX, y: curY, z: curZ }, stats);
      const overheadDmg = computeOverheadDigDamage(overheadDugCount, stats);
      const totalDigDamage = underFallDmg + overheadDmg;
      saveState();

      const modeLabel = usedMode === 'up' ? '頭上' : digDir.rel;
      const notes = [];
      if (gemsBagged > 0) notes.push(`宝石を${gemsBagged}個掘り出した`);
      if (gemsDropped > 0) notes.push(`宝石を${gemsDropped}個掘り出したが持ちきれず落ちた`);
      if (baggedCount > 0) notes.push(`土を${baggedCount}個持ち物に入れた`);
      if (stackedCount > 0) notes.push(`持ち物がいっぱいで土を周囲へ${stackedCount}個積んだ`);
      if (returnedCount > 0) notes.push(`持ち物がいっぱいで土を削った穴へ${returnedCount}個戻した`);
      if (clayBagged > 0) notes.push(`${formatItemName('clay', true)}も${clayBagged}個見つかった`);
      if (clayDropped > 0) notes.push(`${formatItemName('clay', true)}も${clayDropped}個見つかったが持ちきれず足元に置かれた`);
      if (collapsedSprings > 0) notes.push('足場が崩れて湧き水が消えてしまった');
      formatGravityFallNotes(gravRes).forEach(n => notes.push(n));
      if (digDropSub > 0) notes.push(underFallDmg > 0 ? '足場が抜けて落ちて少し痛かった' : '足場が抜けて下へ降りた');
      if (overheadDmg > 0) notes.push('上から土をかぶって痛かった');

      const totalGems = gemsBagged + gemsDropped;
      const firstGemDig = (totalDigDamage <= 0 && totalGems > 0)
        ? consumeFirstSuccessReaction('rule', 'dig_gem')
        : false;
      let digToolId = (digRule && digRule.matchedToolId) ? digRule.matchedToolId : '';
      if (!digToolId && Array.isArray(AE.state && AE.state.bag)) {
        const digSlot = AE.state.bag.find(s => s && s.isCrafted && s.craftKind !== 'food' && getItemToolTags(s).includes(TOOL_TAGS.DIG));
        if (digSlot) digToolId = digSlot.id;
      }
      const digWearRes = (dugCount > 0 && digToolId) ? consumeCraftedToolDurability(digToolId) : { consumed: false, note: '' };
      if (digWearRes.note) notes.push(digWearRes.note);
      if (firstGemDig || digWearRes.consumed) saveState();
      return {
        ok: true, moved: digDropSub > 0, stepPath, fallDamage: totalDigDamage, fulfillmentGain: 0,
        firstSuccessReaction: firstGemDig,
        toolWear: digWearRes.consumed ? digWearRes : null,
        motionHint: totalDigDamage > 0 ? 'struggle' : (firstGemDig ? 'joy' : 'dig'),
        actionLabel: `${totalGems > 0 ? '💎' : '✋'} ${modeLabel}を掘った`,
        physicalResult: `${modeLabel}を素手で掘った。${notes.join('、') || '少し削れた'}`
      };
    }

    // 4. place
    if (action === 'place') {
      if (AE.state.carriedChest) {
        if (insideBldNow && insideBldNow.id === 'storage') {
          if (!isFacilityRuleLearned(insideBldNow)) {
            saveState();
            return {
              ok: false, motionHint: 'look',
              actionLabel: '📦 まだ保管庫の使い方が分からなかった',
              physicalResult: '初めて入った保管庫のため使い方がまだ分からない（先にinteractで1ターン調べてルールを覚える必要がある）'
            };
          }
          return runInsideStorage(pos, stats, target || '宝箱', reqN, true, insideBldNow);
        }

        const otherItemReq = resolveItemAlias(target);
        if (otherItemReq && !isChestTargetText(target)) {
          saveState();
          return {
            ok: false, motionHint: 'carry',
            actionLabel: '🧰 宝箱を抱えていて他の物は置けなかった',
            physicalResult: '両手で宝箱を抱えているため他の物は置けなかった（先に空き地へplace / target:宝箱で宝箱を下ろすか、[F2]保管庫へ預ける必要がある）'
          };
        }
        if (insideBldNow || AE.state.inWater) {
          saveState();
          return {
            ok: false, motionHint: 'carry',
            actionLabel: '🧰 ここには宝箱を下ろせなかった',
            physicalResult: 'この室内や水中では宝箱を下ろせなかった（外の空き地へ下ろすか、[F2]保管庫の中へ預ける必要がある）'
          };
        }
        const dxC = Math.sign(dir.dx || 0), dzC = Math.sign(dir.dz || 0);
        const useDirC = (dxC === 0 && dzC === 0 && dir.dy === 0) ? relativeDirToWorldDir('前', baseRotY) : dir;
        const txC = pos.x + useDirC.dx, tzC = pos.z + useDirC.dz;
        if (txC === pos.x && tzC === pos.z) {
          saveState();
          return { ok: false, motionHint: 'carry', actionLabel: '🚫 自分の足元には下ろせなかった', physicalResult: '自分の足元や真下には宝箱を下ろせなかった（周囲8マスの空き地へ下ろす必要がある）' };
        }
        if (!VW.isLandXZ(txC, tzC)) {
          saveState();
          return { ok: false, motionHint: 'carry', actionLabel: `🧰 ${useDirC.rel}は海の上で下ろせなかった`, physicalResult: `${useDirC.rel}は海の上なので宝箱を下ろせなかった` };
        }
        if (VW.isChestBlock && VW.isChestBlock(txC, pos.y, tzC)) {
          saveState();
          return {
            ok: false, motionHint: 'carry',
            actionLabel: '🧰 宝箱の中に宝箱は入れられなかった',
            physicalResult: `${useDirC.rel}には別の宝箱があり、宝箱の中や上には宝箱を入れられなかった`
          };
        }
        if (VW.isBuilding(txC, pos.y, tzC) || (VW.isSignBlock && VW.isSignBlock(txC, pos.y, tzC))) {
          saveState();
          return { ok: false, motionHint: 'carry', actionLabel: `🧰 ${useDirC.rel}は塞がっていて下ろせなかった`, physicalResult: `${useDirC.rel}には障害物があり宝箱を下ろせなかった` };
        }
        const pfC = findPlaceTargetFloorY(txC, pos.y, tzC, true);
        if (!pfC.ok) {
          saveState();
          return {
            ok: false, motionHint: 'carry',
            actionLabel: `🧰 ${useDirC.rel}には宝箱を下ろせなかった`,
            physicalResult: pfC.reason === 'void'
              ? `${useDirC.rel}は底が抜けていて床がないため宝箱を下ろせなかった`
              : `${useDirC.rel}は塞がっていて宝箱を下ろせなかった`
          };
        }
        const floorYC = pfC.floorY;
        const belowBlkC = VW.get(txC, floorYC - 1, tzC);
        if (belowBlkC === B.CHEST) {
          saveState();
          return { ok: false, motionHint: 'carry', actionLabel: '🧰 宝箱の中に宝箱は入れられなかった', physicalResult: '別の宝箱の中や上には宝箱を下ろせなかった' };
        }
        if (belowBlkC === B.BUILDING || belowBlkC === B.SIGN || belowBlkC === B.SPRING) {
          saveState();
          return { ok: false, motionHint: 'carry', actionLabel: '🧰 建物や板・湧き水の上には下ろせなかった', physicalResult: '建物や板・湧き水の上には宝箱を下ろせなかった' };
        }
        const faceStr = worldVecToFacing4(-useDirC.dx, -useDirC.dz);
        const placedCh = (typeof VW.placeChestAt === 'function')
          ? VW.placeChestAt(AE.state.carriedChest, txC, floorYC, tzC, faceStr)
          : null;
        if (!placedCh) {
          saveState();
          return { ok: false, motionHint: 'carry', actionLabel: '🧰 宝箱を下ろせなかった', physicalResult: '宝箱を地面へ下ろせなかった' };
        }
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = snapRotTo8Dir(useDirC.rot);
        AE.state.carriedChest = null;
        AE.state.justPlacedChestId = placedCh.id || null;
        settleWorldGravity();
        recordChestSpatialMemory(placedCh, 'place');
        const gKeyDrop = normalizeGoalKey(AE.state.currentGoalTarget);
        if (gKeyDrop.startsWith('chest:')) clearCurrentGoal();
        saveState();
        return {
          ok: true, motionHint: 'place',
          actionLabel: `🧰 ${useDirC.rel}の地面へ宝箱を下ろした`,
          physicalResult: `抱えていた空の宝箱を${useDirC.rel}の地面へ下ろした`
        };
      }

      if (insideBldNow) {
        if (insideBldNow.id === 'storage') {
          if (!isFacilityRuleLearned(insideBldNow)) {
            saveState();
            return {
              ok: false, motionHint: 'look',
              actionLabel: '📦 まだ保管庫の使い方が分からなかった',
              physicalResult: '初めて入った保管庫のため使い方がまだ分からない（先にinteractで1ターン調べてルールを覚える必要がある）'
            };
          }
          return runInsideStorage(pos, stats, target, reqN, true, insideBldNow);
        }
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: `🚫 ${getBuildingDisplayInfo(insideBldNow).name}の中では置けなかった`, physicalResult: `${getBuildingDisplayInfo(insideBldNow).name}の中では床や外へ物を置けなかった` };
      }

      if (!AE.state.inWater && VW.getChestAt && isChestStoreIntent(target)) {
        const chestDirRes = findExactDirChest8(pos, dir, target);
        if (chestDirRes.dirMismatch && chestDirRes.adjChests8.length > 0) {
          const chRef = chestDirRes.adjChests8[0];
          const selfRect = VW.getFootprintRect(pos.x, pos.z, stats.wRank);
          const cRect = VW.getFootprintRect(chRef.x, chRef.z, 1);
          const actualRel = worldVecToRelativeDir(cRect.centerWX - selfRect.centerWX, cRect.centerWZ - selfRect.centerWZ, baseRotY);
          const bagNow = getBagCountsMap();
          const chNow = getChestCountsMap(chRef);
          recordTransferAudit({
            containerType: 'chest', containerId: chRef.id || 'chest_ground_1', containerName: formatChestCodeTag(chRef, true),
            containerObj: chRef, action: 'store', aiDir: dir.rel || 'なし', actualDir: actualRel,
            distXZ: 1, dy: 0, posCheckOk: true, dirCheckOk: false, executed: false, blockedLegally: true,
            reason: `向き不一致(${actualRel}を指定必須)`,
            bagBeforeMap: bagNow, containerBeforeMap: chNow, containerAfterMap: chNow,
            fromPos: pos, toPos: { x: chRef.x, y: chRef.y, z: chRef.z }
          });
          saveState();
          return {
            ok: false, motionHint: 'idle',
            actionLabel: `🧰 宝箱の方向(${actualRel})を指定しておらず入れられなかった`,
            physicalResult: `宝箱は${actualRel}にあるため、dir:${dir.rel || 'なし'}では入れられなかった（dir:${actualRel}を指定する必要がある）`
          };
        }
      }

      const dx = Math.sign(dir.dx || 0), dz = Math.sign(dir.dz || 0);
      const useDir = (dx === 0 && dz === 0 && dir.dy === 0) ? relativeDirToWorldDir('前', baseRotY) : dir;
      const tx = pos.x + useDir.dx, ty = pos.y + (useDir.dy || 0), tz = pos.z + useDir.dz;

      // Step 11-2：指定方向の隣に友好/中立キャラがいる場合は地面に置かず「手渡し」として処理する
      if (!AE.state.inWater && !insideBldNow && ty === pos.y && typeof VW.getEntityAt === 'function') {
        const targetEnt = VW.getEntityAt(tx, ty, tz);
        if (targetEnt) {
          if (targetEnt.faction === 'friendly' || targetEnt.faction === 'neutral') {
            let giftItemId = resolveItemAlias(target);
            if (!giftItemId && AE.state && Array.isArray(AE.state.bag)) {
              const firstSlot = AE.state.bag.find(s => s && s.id && Number(s.count) > 0);
              if (firstSlot) giftItemId = firstSlot.id;
            }
            if (!giftItemId || countBagItem(giftItemId) <= 0) {
              saveState();
              return {
                ok: false, motionHint: 'idle',
                actionLabel: '🎁 渡せる持ち物がなかった',
                physicalResult: '渡せる持ち物を持っていなかった'
              };
            }
            return runEntityGiftPlace(targetEnt, giftItemId, pos, stats, baseRotY);
          }
          const eLbl = (typeof VW.formatEntityLabel === 'function') ? VW.formatEntityLabel(targetEnt, true) : (targetEnt.name || 'いきもの');
          saveState();
          return {
            ok: false, motionHint: 'idle',
            actionLabel: `🚫 ${eLbl}には渡せなかった`,
            physicalResult: `${eLbl}は警戒していて受け取らなかった`
          };
        }
      }

      if (!AE.state.inWater && VW.getChestAt) {
        const standingChestP = getStandingOnChest(pos);
        const overheadChestP = getOverheadChest(pos);
        const targetChest = VW.getChestAt(tx, ty, tz);
        const isHoriz8ToTarget = Boolean(
          targetChest && dir.rel !== 'なし' && ty === pos.y
          && Math.abs(useDir.dx) <= 1 && Math.abs(useDir.dz) <= 1 && (useDir.dx !== 0 || useDir.dz !== 0)
        );

        if (standingChestP && !isHoriz8ToTarget && (useDir.dy < 0 || isChestStoreIntent(target))) {
          const bagNow = getBagCountsMap();
          const chNow = getChestCountsMap(standingChestP);
          recordTransferAudit({
            containerType: 'chest', containerId: standingChestP.id || 'chest_ground_1', containerName: formatChestCodeTag(standingChestP, true),
            containerObj: standingChestP, action: 'store', aiDir: dir.rel || 'なし', actualDir: '下',
            distXZ: 0, dy: -1, posCheckOk: false, dirCheckOk: false, executed: false, blockedLegally: true,
            reason: '真上からは不可',
            bagBeforeMap: bagNow, containerBeforeMap: chNow, containerAfterMap: chNow,
            fromPos: pos, toPos: { x: standingChestP.x, y: standingChestP.y, z: standingChestP.z }
          });
          saveState();
          return {
            ok: false, motionHint: 'idle',
            actionLabel: '🧰 宝箱の上からは入れられなかった',
            physicalResult: '宝箱の上に乗っているため物を入れられなかった（同じ高さの周囲8方向へ降りてから操作する必要がある）'
          };
        }
        if (overheadChestP && !isHoriz8ToTarget && (useDir.dy > 0 || isChestStoreIntent(target))) {
          const bagNow = getBagCountsMap();
          const chNow = getChestCountsMap(overheadChestP);
          recordTransferAudit({
            containerType: 'chest', containerId: overheadChestP.id || 'chest_ground_1', containerName: formatChestCodeTag(overheadChestP, true),
            containerObj: overheadChestP, action: 'store', aiDir: dir.rel || 'なし', actualDir: '上',
            distXZ: 0, dy: 1, posCheckOk: false, dirCheckOk: false, executed: false, blockedLegally: true,
            reason: '真下からは不可',
            bagBeforeMap: bagNow, containerBeforeMap: chNow, containerAfterMap: chNow,
            fromPos: pos, toPos: { x: overheadChestP.x, y: overheadChestP.y, z: overheadChestP.z }
          });
          saveState();
          return {
            ok: false, motionHint: 'idle',
            actionLabel: '🧰 宝箱の真下からは入れられなかった',
            physicalResult: '宝箱の真下からは物を入れられなかった（同じ高さの周囲8方向から操作する必要がある）'
          };
        }

        if (targetChest && isHoriz8ToTarget && isChestVisibleExposed(targetChest)) {
          const storeIntent = isChestStoreIntent(target);
          const bagBeforeMap = getBagCountsMap();
          const chBeforeMap = getChestCountsMap(targetChest);
          if (!targetChest.opened) {
            saveState();
            recordTransferAudit({
              containerType: 'chest', containerId: targetChest.id || 'chest_ground_1', containerName: formatChestCodeTag(targetChest, true),
              containerObj: targetChest, action: 'store', aiDir: useDir.rel, actualDir: useDir.rel,
              distXZ: 1, dy: 0, posCheckOk: true, dirCheckOk: true, executed: false, blockedLegally: true,
              reason: '蓋が閉まっている',
              bagBeforeMap, containerBeforeMap: chBeforeMap, containerAfterMap: chBeforeMap,
              fromPos: pos, toPos: { x: targetChest.x, y: targetChest.y, z: targetChest.z }
            });
            return {
              ok: false, motionHint: 'idle',
              actionLabel: storeIntent ? '🧰 閉じた宝箱には入れられなかった' : `🚫 ${useDir.rel}は宝箱があり地面に置けなかった`,
              physicalResult: storeIntent
                ? '宝箱は蓋が閉じていて入れられなかった（先にinteractで開ける必要がある）'
                : `${useDir.rel}には宝箱があるため地面には置けなかった（別の空き地方向へ置くか、宝箱へ入れる時は先にinteractで開けてからtarget:宝箱へ●●で指定する）`
            };
          }
          if (!storeIntent) {
            saveState();
            return {
              ok: false, motionHint: 'idle',
              actionLabel: `🚫 ${useDir.rel}は宝箱があり地面に置けなかった`,
              physicalResult: `${useDir.rel}には宝箱があるため地面の土には置けなかった（隣の空き地方向へ置くか、宝箱の中へ入れるならtarget:宝箱へ●●と指定する必要がある）`
            };
          }
          const wantAllChest = isWantAllText(target);
          const reqIdsChest = resolveItemAliases(target);
          const bagCountsNow = getBagCountsMap();
          const storableBagIds = Object.keys(bagCountsNow).filter(id => bagCountsNow[id] > 0 && hasTag(id, '保管できる'));
          const chestPutTargets = wantAllChest
            ? storableBagIds
            : (reqIdsChest.length > 0 ? reqIdsChest : storableBagIds.slice(0, 1));
          const isBatchChest = wantAllChest || reqIdsChest.length !== 1;
          const putChestList = [];
          let chestFull = false;

          chestPutTargets.forEach(itemId => {
            const have = countBagItem(itemId);
            if (have <= 0) return;
            const wantCnt = isBatchChest ? (reqN > 1 ? Math.min(have, reqN) : have) : Math.min(have, reqN);
            const added = addItemToChest(targetChest, itemId, wantCnt);
            if (added < wantCnt) chestFull = true;
            if (added > 0) {
              removeBagItem(itemId, added);
              putChestList.push({ name: formatItemName(itemId, false), count: added });
            } else {
              chestFull = true;
            }
          });

          if (!putChestList.length) {
            saveState();
            recordTransferAudit({
              containerType: 'chest', containerId: targetChest.id || 'chest_ground_1', containerName: formatChestCodeTag(targetChest, true),
              containerObj: targetChest, action: 'store', aiDir: useDir.rel, actualDir: useDir.rel,
              distXZ: 1, dy: 0, posCheckOk: true, dirCheckOk: true, executed: false, blockedLegally: true,
              reason: chestFull ? '宝箱満杯' : '対象持ち物なし',
              bagBeforeMap, containerBeforeMap: chBeforeMap, containerAfterMap: getChestCountsMap(targetChest),
              fromPos: pos, toPos: { x: targetChest.x, y: targetChest.y, z: targetChest.z }
            });
            if (chestFull) {
              return { ok: false, motionHint: 'idle', actionLabel: '🧰 宝箱がいっぱいで入れられなかった', physicalResult: '宝箱の5枠がいっぱいで入れられなかった' };
            }
            return { ok: false, motionHint: 'idle', actionLabel: '🧰 宝箱に入れられる持ち物がなかった', physicalResult: '宝箱に入れられる持ち物がなかった' };
          }

          if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = snapRotTo8Dir(useDir.rot);
          targetChest.opened = false;
          targetChest.inspected = true;
          recordChestSpatialMemory(targetChest, 'store');
          saveState();
          recordTransferAudit({
            containerType: 'chest', containerId: targetChest.id || 'chest_ground_1', containerName: formatChestCodeTag(targetChest, true),
            containerObj: targetChest, action: 'store', aiDir: useDir.rel, actualDir: useDir.rel,
            distXZ: 1, dy: 0, posCheckOk: true, dirCheckOk: true, executed: true, partial: chestFull,
            reason: chestFull ? '満杯で一部' : '',
            bagBeforeMap, containerBeforeMap: chBeforeMap, containerAfterMap: getChestCountsMap(targetChest),
            fromPos: pos, toPos: { x: targetChest.x, y: targetChest.y, z: targetChest.z }
          });
          const sumTxt = putChestList.map(p => `${p.name}×${p.count}`).join('・');
          return {
            ok: true, fulfillmentGain: 0, noExpGain: true, motionHint: 'place',
            openChestAutoModal: targetChest.id || 'chest_ground_1',
            actionLabel: `🧰 宝箱の中へ${sumTxt}を入れて蓋を閉めた`,
            physicalResult: `宝箱の中へ${sumTxt}を入れ、蓋が閉じた（中身:${getChestLootSummaryJa(targetChest, false)}）`
          };
        }
      }

      const requestedItemId = resolveItemAlias(target);
      if (requestedItemId) {
        const reqName = formatItemName(requestedItemId, false);
        if (countBagItem(requestedItemId) <= 0) {
          saveState();
          return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${reqName}を持っていない`, physicalResult: `持ち物に${reqName}がないため置けなかった` };
        }
        if (!hasTag(requestedItemId, '置ける')) {
          saveState();
          return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${reqName}は置けなかった`, physicalResult: `${reqName}はその場へ置けなかった` };
        }
      }

      let itemId = requestedItemId;
      if (!itemId) itemId = findFirstBagItemByTag('積める');
      if (!itemId) itemId = findFirstBagItemByTag('置ける');
      if (!itemId) {
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: '🟫 置けるものを持っていない', physicalResult: '持ち物に置けるものがなかった' };
      }

      const itemName = formatItemName(itemId, false);

      if (tx === pos.x && tz === pos.z) {
        saveState();
        const isDown = (useDir.dy || 0) < 0;
        return {
          ok: false, motionHint: 'idle',
          actionLabel: isDown ? '🚫 真下には積めなかった' : '🚫 自分の足元・真上には置けなかった',
          physicalResult: isDown
            ? '自分の真下には物を置いたり積んだりできなかった（周囲8マスの空き地や凹みへ置く必要がある）'
            : '自分の足元や真上には物を置けなかった（周囲8マスへ置く必要がある）'
        };
      }

      if (!VW.isLandXZ(tx, tz)) {
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${useDir.rel}は海の上で置けなかった`, physicalResult: `${useDir.rel}は海の上なので置けなかった` };
      }

      if (VW.isBuilding(tx, pos.y, tz) || (VW.isChestBlock && VW.isChestBlock(tx, pos.y, tz)) || (VW.isSignBlock && VW.isSignBlock(tx, pos.y, tz)) || (VW.isNatureBlock && VW.isNatureBlock(tx, pos.y, tz))) {
        saveState();
        const obsLabel = isLegacyFacilitiesEnabled() ? '木や岩・建物など' : '木や岩など';
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${useDir.rel}には置けなかった`, physicalResult: `${useDir.rel}の1マス先には${obsLabel}があり、物を置けなかった` };
      }

      const pf = findPlaceTargetFloorY(tx, pos.y, tz, true);
      if (!pf.ok) {
        saveState();
        if (pf.reason === 'void') {
          return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${useDir.rel}は底なし穴で置けなかった`, physicalResult: `${useDir.rel}は底が抜けていて床がないため置けなかった` };
        }
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${useDir.rel}は塞がっていて置けなかった`, physicalResult: `${useDir.rel}は塞がっていて置けなかった` };
      }
      const floorY = pf.floorY;

      const belowBlk = VW.get(tx, floorY - 1, tz);
      if (belowBlk === B.BUILDING || belowBlk === B.CHEST || belowBlk === B.SIGN || belowBlk === B.NATURE) {
        saveState();
        const topLabel = isLegacyFacilitiesEnabled() ? '木や岩・建物' : '木や岩';
        return { ok: false, motionHint: 'idle', actionLabel: `🟫 ${topLabel}の上には置けなかった`, physicalResult: `${topLabel}などの上には物を置けなかった` };
      }
      if (belowBlk === B.SPRING) {
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: '🟫 湧き水の上には置けなかった', physicalResult: '湧き水の上には物を置いたり積んだりできなかった' };
      }

      if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.rotY = snapRotTo8Dir(useDir.rot);

      if (itemId === 'spring_item') {
        if (belowBlk === B.AIR) {
          saveState();
          return { ok: false, motionHint: 'idle', actionLabel: '⛲ 足場がなく湧き水を置けなかった', physicalResult: '足場が不安定で湧き水のもとを置けなかった' };
        }
        removeBagItem('spring_item', 1);
        VW.set(tx, floorY, tz, B.SPRING);
        recordSpringSpatialMemory({ x: tx, y: floorY, z: tz }, 'place');
        const firstItemUse = consumeFirstSuccessReaction('itemUse', 'spring_item');
        saveState();
        return {
          ok: true, fulfillmentGain: 0,
          firstSuccessReaction: firstItemUse,
          motionHint: firstItemUse ? 'joy' : 'place',
          importantMemo: '湧き水のもとを置くと同じ高さの周囲8方向から水分+50回復・空の水ボトル補充・休憩ができる',
          outcomeMemo: '成功：湧き水を設置した',
          actionLabel: `⛲ ${useDir.rel}に湧き水を設置した`,
          physicalResult: `${useDir.rel}に湧き水のもとを置いたら、きれいな水が湧き出した`
        };
      }

      if (itemId === 'soil') {
        removeBagItem('soil', 1);
        VW.set(tx, floorY, tz, B.LOOSE_SOIL);
        markVoxelSeen(tx, floorY, tz);
        saveState();
        const inHollow = floorY < pos.y;
        return {
          ok: true, motionHint: 'place',
          actionLabel: inHollow ? `🟫 ${useDir.rel}の凹みへ土を入れた` : `🟫 ${useDir.rel}へ土を積んだ`,
          physicalResult: inHollow ? `${useDir.rel}の凹みに土を1つ入れた` : `${useDir.rel}へ土を1つ積んだ`
        };
      }

      let placedObtainedDay = null;
      let placedCraftedSlot = null;
      if (Array.isArray(AE.state.bag)) {
        for (let bi = AE.state.bag.length - 1; bi >= 0; bi--) {
          const bSlot = AE.state.bag[bi];
          if (bSlot && bSlot.id === itemId && bSlot.count > 0) {
            if (bSlot.isCrafted) {
              placedCraftedSlot = sanitizeCraftedItemSlot(bSlot);
            } else if (getItemExpiryDays(itemId) > 0) {
              placedObtainedDay = Number.isFinite(Number(bSlot.obtainedDay))
                ? Number(bSlot.obtainedDay)
                : getCurrentGameDaySafe();
            }
            break;
          }
        }
      }
      removeBagItem(itemId, 1);
      const placeMeta = placedCraftedSlot
        ? placedCraftedSlot
        : (placedObtainedDay !== null ? { obtainedDay: placedObtainedDay } : null);
      VW.addItem(itemId, tx, floorY, tz, 1, placeMeta);
      if (placedCraftedSlot && placedCraftedSlot.equipSlot === 'wear' && Array.isArray(VW.items) && VW.items.length > 0) {
        const lastItem = VW.items[VW.items.length - 1];
        if (lastItem && lastItem.id === itemId && lastItem.isCrafted) {
          lastItem.wearTier = placedCraftedSlot.wearTier || 2;
          lastItem.wearProtections = Array.isArray(placedCraftedSlot.wearProtections)
            ? placedCraftedSlot.wearProtections.slice()
            : ['cold', 'rain'];
          lastItem.wearUseCount = setRecordedWearUseCount(itemId, placedCraftedSlot.wearUseCount);
        }
      }
      markKindRecognized(`item:${itemId}`);
      recordSpatialPlace({
        key: `item:${itemId}:${tx},${floorY},${tz}`,
        kind: 'item',
        id: itemId,
        code: (ITEM_TAGS[itemId] && ITEM_TAGS[itemId].code) || '',
        name: itemName,
        label: formatItemName(itemId, true),
        x: tx, y: floorY, z: tz,
        anchorX: tx, anchorY: floorY, anchorZ: tz,
        actionType: 'place'
      });
      saveState();
      return {
        ok: true, motionHint: 'place',
        actionLabel: `🟫 ${useDir.rel}へ${itemName}を置いた`,
        physicalResult: `${useDir.rel}へ${itemName}を置いた`
      };
    }

    // 5. pickup
    if (action === 'pickup') {
      if (AE.state.inWater) {
        saveState();
        return { ok: false, motionHint: 'swim', actionLabel: '🤲 水中では拾えなかった', physicalResult: '泳ぎながらでは何も拾えなかった' };
      }
      if (insideBldNow) {
        if (insideBldNow.id === 'storage') {
          if (!isFacilityRuleLearned(insideBldNow)) {
            saveState();
            return {
              ok: false, motionHint: 'look',
              actionLabel: '📦 まだ保管庫の使い方が分からなかった',
              physicalResult: '初めて入った保管庫のため使い方がまだ分からない（先にinteractで1ターン調べてルールを覚える必要がある）'
            };
          }
          return runInsideStorage(pos, stats, `取り出す ${target}`, reqN, false, insideBldNow);
        }
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: '🤲 室内には拾えるものがなかった', physicalResult: '室内（または気球内）からは外や床の物を拾えなかった' };
      }

      const chestDirRes = findExactDirChest8(pos, dir, target);
      const adjChests8 = chestDirRes.adjChests8;
      const standingChest = getStandingOnChest(pos);
      const overheadChest = getOverheadChest(pos);
      const wantLiftChest = isChestTargetText(target) && resolveItemAliases(target).length === 0 && !isWantAllText(target);

      if (chestDirRes.matched) {
        const targetCh = chestDirRes.matched;
        if (wantLiftChest) {
          const lootNow = getChestLootList(targetCh);
          if (lootNow.length > 0) {
            saveState();
            return {
              ok: false, motionHint: 'struggle',
              actionLabel: '🧰 中身が入っていて宝箱を持ち上げられなかった',
              physicalResult: '宝箱は中身が入っていて重く、持ち上げられなかった（空っぽの宝箱だけ抱えて運べる）'
            };
          }
          const lifted = (typeof VW.takeChestOut === 'function') ? VW.takeChestOut(targetCh.id) : null;
          if (!lifted) {
            saveState();
            return { ok: false, motionHint: 'idle', actionLabel: '🧰 宝箱を持ち上げられなかった', physicalResult: '宝箱を持ち上げられなかった' };
          }
          lifted.opened = false;
          lifted.inspected = true;
          AE.state.carriedChest = lifted;
          removeSpatialPlace(`chest:${targetCh.id}`);
          if (typeof ROBOT !== 'undefined' && ROBOT && (targetCh.x !== pos.x || targetCh.z !== pos.z)) {
            ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, targetCh.x, targetCh.z, 1));
          }
          VW.checkAndCollapseSprings();
          const gravRes = settleWorldGravity();
          const stepPath = [];
          const robGrav = resolveRobotAfterGravity(pos, stats, stepPath);
          const fallNotes = formatGravityFallNotes(gravRes);
          if (robGrav.underFallDmg > 0) fallNotes.push('足場が抜けて落ちて少し痛かった');
          saveState();
          return {
            ok: true, moved: robGrav.digDropSub > 0, stepPath, fallDamage: robGrav.underFallDmg,
            motionHint: 'carry',
            importantMemo: '空の宝箱は同じ高さの周囲8方向からdir指定でpickup(target:宝箱)し両手で抱えて運べる',
            actionLabel: '🧰 空の宝箱を両手で抱え上げた',
            physicalResult: `空の宝箱を両手で抱えて持ち上げた（平地移動・下り・[F2]保管庫へ預ける・空き地へplace/target:宝箱で下ろせる）${fallNotes.length ? '。' + fallNotes.join('、') : ''}`
          };
        }

        if (targetCh.opened && getChestLootList(targetCh).length > 0) {
          const takeRes = runPickupFromOpenChest(targetCh, pos, stats, target, reqN, dir.rel);
          if (takeRes) return takeRes;
        }
      } else if (chestDirRes.dirMismatch && adjChests8.length > 0) {
        const openChest = adjChests8.find(c => c && c.opened && getChestLootList(c).length > 0);
        if (wantLiftChest || openChest) {
          const chRef = openChest || adjChests8[0];
          const selfRect = VW.getFootprintRect(pos.x, pos.z, stats.wRank);
          const cRect = VW.getFootprintRect(chRef.x, chRef.z, 1);
          const actualRel = worldVecToRelativeDir(cRect.centerWX - selfRect.centerWX, cRect.centerWZ - selfRect.centerWZ, baseRotY);
          const bagNow = getBagCountsMap();
          const chNow = getChestCountsMap(chRef);
          recordTransferAudit({
            containerType: 'chest', containerId: chRef.id || 'chest_ground_1', containerName: formatChestCodeTag(chRef, true),
            containerObj: chRef, action: wantLiftChest ? 'lift' : 'take', aiDir: dir.rel || 'なし', actualDir: actualRel,
            distXZ: 1, dy: 0, posCheckOk: true, dirCheckOk: false, executed: false, blockedLegally: true,
            reason: `向き不一致(${actualRel}を指定必須)`,
            bagBeforeMap: bagNow, containerBeforeMap: chNow, containerAfterMap: chNow,
            fromPos: pos, toPos: { x: chRef.x, y: chRef.y, z: chRef.z }
          });
          saveState();
          return {
            ok: false, motionHint: 'look',
            actionLabel: `🧰 宝箱の方向(${actualRel})を指定しておらず操作できなかった`,
            physicalResult: `宝箱は${actualRel}にあるため、dir:${dir.rel || 'なし'}では操作できなかった（dir:${actualRel}を指定する必要がある）`
          };
        }
      } else if (wantLiftChest) {
        if (standingChest) {
          saveState();
          return {
            ok: false, motionHint: 'idle',
            actionLabel: '🧰 宝箱の上からは持ち上げられなかった',
            physicalResult: '宝箱の上に乗っているため持ち上げられなかった（同じ高さの周囲8方向へ降りてから操作する必要がある）'
          };
        }
        if (overheadChest) {
          saveState();
          return {
            ok: false, motionHint: 'idle',
            actionLabel: '🧰 宝箱の真下からは持ち上げられなかった',
            physicalResult: '宝箱の真下からは持ち上げられなかった（同じ高さの周囲8方向から操作する必要がある）'
          };
        }
      }

      const wantAllPickup = isWantAllText(target);
      const requestedPickupIds = wantAllPickup ? [] : resolveItemAliases(target);

      const pickGroundItem = (matchIdsOnly) => {
        for (let i = VW.items.length - 1; i >= 0; i--) {
          const it = VW.items[i];
          if (!it || it.count <= 0 || !hasTag(it.id, '持てる')) continue;
          if (matchIdsOnly && !requestedPickupIds.includes(it.id)) continue;
          if (getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1 && Math.abs(it.y - pos.y) <= stats.hRank + 1) {
            if (!canAddBagItem(it.id, 1)) {
              saveState();
              return { ok: false, motionHint: 'idle', actionLabel: '🤲 持ち物がいっぱいで拾えなかった', physicalResult: '持ち物がいっぱいで拾えなかった' };
            }
            if (typeof ROBOT !== 'undefined' && ROBOT && (it.x !== pos.x || it.z !== pos.z)) {
              ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, it.x, it.z, 1));
            }
            const itemId = it.id;
            const pickedCraftedSlot = it.isCrafted ? sanitizeCraftedItemSlot(it) : null;
            const itemObtainedDay = Number.isFinite(Number(it.obtainedDay)) ? Number(it.obtainedDay) : null;
            const ix = it.x, iy = it.y, iz = it.z;
            const remainAfter = (it.count || 1) - 1;
            VW.removeItemAt(i, 1);
            if (pickedCraftedSlot) {
              addBagItem(pickedCraftedSlot, 1);
            } else {
              addBagItem(itemId, 1, itemObtainedDay);
            }
            markKindRecognized(`item:${itemId}`);
            if (remainAfter <= 0) removeSpatialPlace(`item:${itemId}:${ix},${iy},${iz}`);
            const craftInfo = tryAutoCraftFishingRod();
            saveState();
            const itemName = pickedCraftedSlot ? pickedCraftedSlot.name : formatItemName(itemId, false);
            return applyAutoCraftNoteToResult({
              ok: true, motionHint: 'pickup',
              actionLabel: `🤲 ${itemName}を拾った`,
              physicalResult: `近くの${itemName}を拾った`
            }, craftInfo);
          }
        }
        return null;
      };

      const itemRes = pickGroundItem(requestedPickupIds.length > 0);
      if (itemRes) return itemRes;

      const allowLooseSoil = (requestedPickupIds.length === 0) || requestedPickupIds.includes('soil');
      if (allowLooseSoil && canAddBagItem('soil', 1)) {
        for (let ox = -1; ox <= 1; ox++) {
          for (let oz = -1; oz <= 1; oz++) {
            const tx = pos.x + ox, tz = pos.z + oz;
            if (!VW.isLandXZ(tx, tz)) continue;
            for (let y = pos.y + 2; y >= pos.y - 1; y--) {
              if (VW.isLooseSoil(tx, y, tz) && !VW.isSolid(tx, y + 1, tz)) {
                if (typeof ROBOT !== 'undefined' && ROBOT && (tx !== pos.x || tz !== pos.z)) {
                  ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, tx, tz, 1));
                }
                VW.set(tx, y, tz, B.AIR);
                addBagItem('soil', 1);
                markKindRecognized('item:soil');
                VW.checkAndCollapseSprings();
                const gravRes = settleWorldGravity();
                const stepPath = [];
                const robGrav = resolveRobotAfterGravity(pos, stats, stepPath);
                if (robGrav.voidClearFall) {
                  saveState();
                  return {
                    ok: true, moved: true, stepPath, fallDamage: 0, rawFallDamage: 0,
                    stageClear: true, gameClear: true, clearedStage: AE.state.stage || 1,
                    motionHint: 'joy',
                    actionLabel: `🎉 ステージ${AE.state.stage || 1}クリア！底を突き抜けた！`,
                    physicalResult: `足元の土を拾って底へ落下し、ステージ${AE.state.stage || 1}をクリアした！`
                  };
                }
                const fallNotes = formatGravityFallNotes(gravRes);
                if (robGrav.underFallDmg > 0) fallNotes.push('足場が抜けて落ちて少し痛かった');
                saveState();
                return {
                  ok: true, moved: robGrav.digDropSub > 0, stepPath, fallDamage: robGrav.underFallDmg,
                  motionHint: 'pickup',
                  actionLabel: '🤲 崩れた土を拾った',
                  physicalResult: `足元付近の崩れた土を1個拾った${fallNotes.length ? '。' + fallNotes.join('、') : ''}`
                };
              }
            }
          }
        }
      }

      if (standingChest && (dir.dy < 0 || isChestTargetText(target) || requestedPickupIds.length > 0 || isWantAllText(target))) {
        const bagNow = getBagCountsMap();
        const chNow = getChestCountsMap(standingChest);
        recordTransferAudit({
          containerType: 'chest', containerId: standingChest.id || 'chest_ground_1', containerName: formatChestCodeTag(standingChest, true),
          containerObj: standingChest, action: 'take', aiDir: dir.rel || 'なし', actualDir: '下',
          distXZ: 0, dy: -1, posCheckOk: false, dirCheckOk: false, executed: false, blockedLegally: true,
          reason: '真上からは不可',
          bagBeforeMap: bagNow, containerBeforeMap: chNow, containerAfterMap: chNow,
          fromPos: pos, toPos: { x: standingChest.x, y: standingChest.y, z: standingChest.z }
        });
        saveState();
        return {
          ok: false, motionHint: 'look',
          actionLabel: '🧰 宝箱の上からは取り出せなかった',
          physicalResult: '宝箱の上に乗っているため中身を取り出せなかった（同じ高さの周囲8方向へ降りてから操作する必要がある）'
        };
      }
      if (overheadChest && (dir.dy > 0 || isChestTargetText(target) || requestedPickupIds.length > 0 || isWantAllText(target))) {
        const bagNow = getBagCountsMap();
        const chNow = getChestCountsMap(overheadChest);
        recordTransferAudit({
          containerType: 'chest', containerId: overheadChest.id || 'chest_ground_1', containerName: formatChestCodeTag(overheadChest, true),
          containerObj: overheadChest, action: 'take', aiDir: dir.rel || 'なし', actualDir: '上',
          distXZ: 0, dy: 1, posCheckOk: false, dirCheckOk: false, executed: false, blockedLegally: true,
          reason: '真下からは不可',
          bagBeforeMap: bagNow, containerBeforeMap: chNow, containerAfterMap: chNow,
          fromPos: pos, toPos: { x: overheadChest.x, y: overheadChest.y, z: overheadChest.z }
        });
        saveState();
        return {
          ok: false, motionHint: 'look',
          actionLabel: '🧰 宝箱の真下からは取り出せなかった',
          physicalResult: '宝箱の真下からは中身を取り出せなかった（同じ高さの周囲8方向から操作する必要がある）'
        };
      }

      if (adjChests8.length > 0) {
        const closedWithPotentialLoot = adjChests8.find(c => c && !c.opened && !isKnownEmptyChest(c));
        if (closedWithPotentialLoot && (isChestTargetText(target) || requestedPickupIds.length > 0 || isWantAllText(target))) {
          saveState();
          return {
            ok: false, motionHint: 'look',
            actionLabel: '🧰 宝箱は閉じていて取り出せなかった',
            physicalResult: '宝箱はまだ蓋が閉じていて中身を取り出せなかった（先にinteractで開ける必要がある）'
          };
        }
      }

      const distHint = describeVisibleDistantHint(pos, stats, baseRotY, 'pickup');
      const missTargetName = requestedPickupIds.length
        ? requestedPickupIds.map(id => formatItemName(id, false)).join('・')
        : '拾えるもの';
      saveState();
      return {
        ok: false, motionHint: 'idle',
        actionLabel: `🤲 足元と周囲8マスに${missTargetName}がなかった`,
        physicalResult: `足元と周囲8マスに${missTargetName}がなかった${distHint}`
      };
    }

    // 6. throw / push
    if (action === 'throw' || action === 'push') {
      const useDir = (dir.dx === 0 && dir.dz === 0) ? relativeDirToWorldDir('前', baseRotY) : dir;
      if (action === 'throw') {
        const requestedItemId = resolveItemAlias(target);
        if (requestedItemId) {
          const reqName = formatItemName(requestedItemId, false);
          if (countBagItem(requestedItemId) <= 0) {
            saveState();
            return { ok: false, motionHint: 'idle', actionLabel: `🎯 ${reqName}を持っていない`, physicalResult: `持ち物に${reqName}がないため投げられなかった` };
          }
          if (!hasTag(requestedItemId, '投げられる')) {
            saveState();
            return { ok: false, motionHint: 'idle', actionLabel: `🎯 ${reqName}は投げられなかった`, physicalResult: `${reqName}は投げられなかった` };
          }
        }
        let itemId = requestedItemId;
        if (!itemId) itemId = findFirstBagItemByTag('投げられる');
        if (!itemId) {
          saveState();
          return { ok: false, motionHint: 'idle', actionLabel: '🎯 投げられるものを持っていない', physicalResult: '持ち物に投げられるものがなかった' };
        }
        const itemName = formatItemName(itemId, false);
        let lx = pos.x, lz = pos.z;
        const landedCandidates = [];
        for (let step = 1; step <= stats.throwMaxDist; step++) {
          const tx = pos.x + useDir.dx * step, tz = pos.z + useDir.dz * step;
          if (!VW.isLandXZ(tx, tz) && !VW.isSeaXZ(tx, tz)) break;
          if (VW.isLandXZ(tx, tz) && VW.isSolid(tx, pos.y, tz)) break;
          // Step 11-3：飛距離ループ上で他キャラへ命中したら着地処理を止めてヒット処理を行う
          if (VW.isLandXZ(tx, tz) && typeof VW.getEntityAt === 'function') {
            const hitEnt = VW.getEntityAt(tx, pos.y, tz);
            if (hitEnt) {
              let hitObtainedDay = null;
              if (getItemExpiryDays(itemId) > 0 && Array.isArray(AE.state.bag)) {
                for (let bi = AE.state.bag.length - 1; bi >= 0; bi--) {
                  if (AE.state.bag[bi] && AE.state.bag[bi].id === itemId && AE.state.bag[bi].count > 0) {
                    hitObtainedDay = Number.isFinite(Number(AE.state.bag[bi].obtainedDay))
                      ? Number(AE.state.bag[bi].obtainedDay)
                      : getCurrentGameDaySafe();
                    break;
                  }
                }
              }
              return runEntityThrowHit(hitEnt, itemId, pos, stats, useDir, hitObtainedDay);
            }
          }
          lx = tx; lz = tz;
          landedCandidates.push({ x: tx, z: tz });
        }
        if (lx === pos.x && lz === pos.z) {
          saveState();
          return {
            ok: false, motionHint: 'throw',
            actionLabel: `🎯 ${useDir.rel}は塞がっていて投げられなかった`,
            physicalResult: `${useDir.rel}の目の前が塞がっていて${itemName}を投げられなかった`
          };
        }

        let droppedInHollow = false;
        let droppedIntoVoid = false;
        let placedOnLand = false;

        if (VW.isSeaXZ(lx, lz)) {
          removeBagItem(itemId, 1);
        } else {
          let chosenLand = null;
          for (let i = landedCandidates.length - 1; i >= 0; i--) {
            const cand = landedCandidates[i];
            if (!VW.isLandXZ(cand.x, cand.z)) continue;
            const fy = VW.findFloorBelowCell(cand.x, pos.y, cand.z);
            if (fy < VW.CONST.MIN_Y) {
              chosenLand = { x: cand.x, y: fy, z: cand.z, isVoid: true };
              break;
            }
            const bl = VW.get(cand.x, fy - 1, cand.z);
            if (VW.inBounds(cand.x, fy, cand.z) && !VW.isSolid(cand.x, fy, cand.z)
                && bl !== B.SPRING && bl !== B.BUILDING && bl !== B.CHEST && bl !== B.SIGN && bl !== B.NATURE) {
              chosenLand = { x: cand.x, y: fy, z: cand.z, isVoid: false };
              break;
            }
          }

          if (!chosenLand) {
            saveState();
            const throwObsLabel = isLegacyFacilitiesEnabled() ? '建物や箱・湧き水' : '木や岩・湧き水';
            return {
              ok: false, motionHint: 'throw',
              actionLabel: `🎯 ${useDir.rel}の先へは投げられなかった`,
              physicalResult: `${useDir.rel}の先には${throwObsLabel}があり${itemName}を投げ落とせなかった`
            };
          }

          let thrownObtainedDay = null;
          if (getItemExpiryDays(itemId) > 0 && Array.isArray(AE.state.bag)) {
            for (let bi = AE.state.bag.length - 1; bi >= 0; bi--) {
              if (AE.state.bag[bi] && AE.state.bag[bi].id === itemId && AE.state.bag[bi].count > 0) {
                thrownObtainedDay = Number.isFinite(Number(AE.state.bag[bi].obtainedDay))
                  ? Number(AE.state.bag[bi].obtainedDay)
                  : getCurrentGameDaySafe();
                break;
              }
            }
          }
          removeBagItem(itemId, 1);
          if (chosenLand.isVoid) {
            droppedIntoVoid = true;
          } else {
            if (itemId === 'soil') {
              VW.set(chosenLand.x, chosenLand.y, chosenLand.z, B.LOOSE_SOIL);
              markVoxelSeen(chosenLand.x, chosenLand.y, chosenLand.z);
            } else {
              VW.addItem(itemId, chosenLand.x, chosenLand.y, chosenLand.z, 1, thrownObtainedDay !== null ? { obtainedDay: thrownObtainedDay } : null);
            }
            placedOnLand = true;
            if (chosenLand.y < pos.y) droppedInHollow = true;
          }
        }
        saveState();
        return {
          ok: true, motionHint: 'throw',
          actionLabel: droppedIntoVoid ? `🎯 ${useDir.rel}の底の穴へ${itemName}を投げ落とした` : (droppedInHollow ? `🎯 ${useDir.rel}の凹みへ${itemName}を投げ捨てた` : `🎯 ${useDir.rel}へ${itemName}を投げた`),
          physicalResult: droppedIntoVoid ? `${itemName}を${useDir.rel}の底の穴へ投げ落とした` : (droppedInHollow ? `${itemName}を${useDir.rel}の凹み（下の空間）へ投げ捨てた` : (placedOnLand ? `${itemName}を${useDir.rel}へ投げた` : `${itemName}を${useDir.rel}の海へ投げた`))
        };
      }

      const px = pos.x + useDir.dx, pz = pos.z + useDir.dz;
      if (VW.isChestBlock && VW.isChestBlock(px, pos.y, pz)) {
        saveState();
        return {
          ok: false, motionHint: 'push',
          actionLabel: '🦵 宝箱を押したが重くて動かなかった',
          physicalResult: '宝箱を押してみたが重くてビクともしなかった（空の宝箱なら周囲8方向からpickup/target:宝箱で抱えて運べる）'
        };
      }
      let targetY = null;
      for (let y = pos.y + 1; y >= pos.y; y--) {
        if (VW.isLooseSoil(px, y, pz)) { targetY = y; break; }
      }
      if (targetY !== null) {
        const nx = px + useDir.dx, nz = pz + useDir.dz;
        VW.set(px, targetY, pz, B.AIR);
        VW.checkAndCollapseSprings();
        let movedSoil = false;
        if (VW.isLandXZ(nx, nz) && !VW.isSolid(nx, targetY, nz)) {
          const fy = VW.findFloorBelowCell(nx, targetY, nz);
          if (fy >= VW.CONST.MIN_Y) {
            const bl = VW.get(nx, fy - 1, nz);
            if (VW.inBounds(nx, fy, nz) && !VW.isSolid(nx, fy, nz) && bl !== B.SPRING && bl !== B.BUILDING && bl !== B.CHEST && bl !== B.SIGN && bl !== B.NATURE) {
              VW.set(nx, fy, nz, B.LOOSE_SOIL);
              movedSoil = true;
            }
          }
        }
        const gravRes = settleWorldGravity();
        const stepPath = [];
        const robGrav = resolveRobotAfterGravity(pos, stats, stepPath);
        if (robGrav.voidClearFall) {
          saveState();
          return {
            ok: true, moved: true, stepPath, fallDamage: 0, rawFallDamage: 0,
            stageClear: true, gameClear: true, clearedStage: AE.state.stage || 1,
            motionHint: 'joy',
            actionLabel: `🎉 ステージ${AE.state.stage || 1}クリア！底を突き抜けた！`,
            physicalResult: `土を押して底へ落下し、ステージ${AE.state.stage || 1}をクリアした！`
          };
        }
        const fallNotes = formatGravityFallNotes(gravRes);
        if (robGrav.underFallDmg > 0) fallNotes.push('足場が抜けて落ちて少し痛かった');
        saveState();
        if (movedSoil) {
          return {
            ok: true, moved: robGrav.digDropSub > 0, stepPath, fallDamage: robGrav.underFallDmg,
            motionHint: 'push',
            actionLabel: `🦵 ${useDir.rel}の土を押した`,
            physicalResult: `${useDir.rel}の土を押して動かした${fallNotes.length ? '。' + fallNotes.join('、') : ''}`
          };
        }
        return {
          ok: true, moved: robGrav.digDropSub > 0, stepPath, fallDamage: robGrav.underFallDmg,
          motionHint: 'push',
          actionLabel: `🦵 ${useDir.rel}の土を崩した`,
          physicalResult: `${useDir.rel}に積まれていた土を蹴り崩した${fallNotes.length ? '。' + fallNotes.join('、') : ''}`
        };
      }
      saveState();
      return { ok: false, motionHint: 'push', actionLabel: `🦵 ${useDir.rel}に押せるものがなかった`, physicalResult: `${useDir.rel}の隣1マスに押して動かせるものがなかった` };
    }

    // 7. eat（#1 満タン時は消費せずブロック／5段階回復テーブル連動：生果実・生魚はTier2(+20)、動的回復品はTier1〜5(+10〜+50)）
    if (action === 'eat') {
      const wantEatId = resolveItemAlias(target);
      if (wantEatId && !hasTag(wantEatId, '食べられる')) {
        const badName = formatItemName(wantEatId, false);
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: `🍽️ ${badName}は食べられなかった`, physicalResult: `${badName}をかじってみたが、硬くて食べ物ではなかった` };
      }

      const buildEatSuccessResult = (id, fromDrop = false, eatenRecord = null) => {
        const ref = eatenRecord || id;
        const itemName = formatItemName(ref, false);
        const fullFood = isFullGaugeFoodItem(ref);
        const recSpec = resolveFoodRecoverySpec(ref);
        const isCraftedFood = Boolean(eatenRecord && eatenRecord.isCrafted && resolveCraftedKind(eatenRecord) === 'food');
        const icon = isCraftedFood ? '🍱' : (id === 'apple' ? '🍎' : (id === 'coconut' ? '🥥' : (id === 'fish' ? '🐟' : '🍙')));
        const firstItemUse = consumeFirstSuccessReaction('itemUse', id);
        if (firstItemUse) saveState();
        if (fullFood) {
          const rec = (recSpec && Number.isFinite(recSpec.amount)) ? recSpec.amount : CONST.FRUIT_RECOVERY;
          return {
            ok: true, isZeroTurnRecovery: true,
            recoveryTier: recSpec ? recSpec.tier : 2,
            healthGain: rec, thirstGain: rec, hungerGain: rec, energyGain: rec, fulfillmentGain: rec,
            firstSuccessReaction: firstItemUse,
            motionHint: firstItemUse ? 'joy' : 'eat',
            importantMemo: `${itemName}を食べると体力・水分・満腹度・元気・充実が回復する`,
            actionLabel: fromDrop
              ? `${icon} 足元の${itemName}を食べた（0ターン・5ゲージ+${rec}）`
              : `${icon} ${itemName}を食べた（0ターン・5ゲージ+${rec}）`,
            physicalResult: fromDrop
              ? `近くの${itemName}を食べて、体力・水分・満腹度・元気・充実が回復した`
              : `${itemName}を食べて、体力・水分・満腹度・元気・充実が回復した`
          };
        }
        return {
          ok: true, isZeroTurnRecovery: true,
          hungerGain: CONST.ONIGIRI_RECOVERY, healthGain: 0, fulfillmentGain: 0,
          firstSuccessReaction: firstItemUse,
          motionHint: firstItemUse ? 'joy' : 'eat',
          importantMemo: `${itemName}を食べると満腹度が回復する`,
          actionLabel: fromDrop ? `🍙 足元の${itemName}を食べた（0ターン）` : `🍙 ${itemName}を食べた（0ターン）`,
          physicalResult: fromDrop ? `近くの${itemName}を食べてお腹が満たされた` : `${itemName}を食べてお腹が満たされた`
        };
      };

      let blockedByFullId = '';
      let eatId = '';
      if (wantEatId) {
        if (countBagItem(wantEatId) > 0) {
          if (canEatItemWithGauges(wantEatId, lifeObj)) eatId = wantEatId;
          else blockedByFullId = wantEatId;
        }
      } else {
        eatId = findFirstConsumableEdibleInBag(lifeObj);
        if (!eatId) {
          const anyBagEdible = findFirstBagItemByTag('食べられる');
          if (anyBagEdible) blockedByFullId = anyBagEdible;
        }
      }

      if (eatId) {
        let eatenBagRecord = null;
        if (Array.isArray(AE.state.bag)) {
          for (let bi = AE.state.bag.length - 1; bi >= 0; bi--) {
            const bSlot = AE.state.bag[bi];
            if (bSlot && bSlot.id === eatId && bSlot.count > 0) {
              eatenBagRecord = Object.assign({}, bSlot);
              break;
            }
          }
        }
        removeBagItem(eatId, 1);
        if (normalizeGoalKey(AE.state.currentGoalTarget) === 'eat') clearCurrentGoal();
        saveState();
        return buildEatSuccessResult(eatId, false, eatenBagRecord);
      }

      if (!insideBldNow && !AE.state.inWater) {
        for (let i = VW.items.length - 1; i >= 0; i--) {
          const it = VW.items[i];
          if (!it || it.count <= 0 || !hasTag(it, '食べられる')) continue;
          if (wantEatId && it.id !== wantEatId) continue;
          if (getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1 && Math.abs(it.y - pos.y) <= stats.hRank + 1) {
            if (!canEatItemWithGauges(it, lifeObj)) {
              if (!blockedByFullId) blockedByFullId = it.id;
              continue;
            }
            const ix = it.x, iy = it.y, iz = it.z;
            const remAfter = (it.count || 1) - 1;
            const eatenId = it.id;
            const eatenDropRecord = Object.assign({}, it);
            VW.removeItemAt(i, 1);
            markKindRecognized(`item:${eatenId}`);
            if (remAfter <= 0) removeSpatialPlace(`item:${eatenId}:${ix},${iy},${iz}`);
            if (normalizeGoalKey(AE.state.currentGoalTarget) === 'eat') clearCurrentGoal();
            saveState();
            return buildEatSuccessResult(eatenId, true, eatenDropRecord);
          }
        }
      }

      if (blockedByFullId) {
        const fullFoodBlocked = isFullGaugeFoodItem(blockedByFullId);
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: fullFoodBlocked ? '🍽️ すべて満タンで食べなかった' : '🍽️ お腹がいっぱいで食べなかった',
          physicalResult: fullFoodBlocked
            ? '5ゲージすべてがすでに100のため食べられなかった（無駄消費防止）'
            : '満腹度がすでに100のため食べられなかった（無駄消費防止）'
        };
      }

      saveState();
      return { ok: false, motionHint: 'idle', actionLabel: '🍽️ 食べられるものがなかった', physicalResult: '持ち物にも足元にも食べられるものがなかった' };
    }

    // 8. drink（#1 水分100の時は消費せずブロック）
    if (action === 'drink') {
      const wantDrinkId = resolveItemAlias(target);
      const wantEmptyFill = (wantDrinkId === 'empty_water_bottle')
        || target.includes('空の水ボトル') || target.includes('空ボトル') || target.toUpperCase().includes('I13');
      const wantBottle = !wantEmptyFill && (wantDrinkId === 'water_bottle' || target.includes('ボトル') || target.toLowerCase().includes('bottle') || target.toUpperCase().includes('I2'));
      const nearSpring = (!AE.state.inWater && !insideBldNow) ? findReachablePlacedSpring(pos, stats) : null;
      const bottleCount = countBagItem('water_bottle');

      if (wantEmptyFill) {
        if (nearSpring && countBagItem('empty_water_bottle') > 0) {
          const fillRes = runFillEmptyWaterBottle(nearSpring, pos, stats, reqN);
          if (fillRes) return fillRes;
        }
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🧴 空の水ボトルは中身が空で飲めなかった',
          physicalResult: '空の水ボトルは中身が空で飲めなかった（湧き水で水を入れると飲める）'
        };
      }

      const curThirstNow = (lifeObj && Number.isFinite(Number(lifeObj.thirst))) ? Math.round(Number(lifeObj.thirst)) : 100;
      if (curThirstNow >= 100) {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '💧 喉が潤っていて飲まなかった',
          physicalResult: '水分がすでに100のため飲めなかった（無駄消費防止）'
        };
      }

      if (wantDrinkId && !hasTag(wantDrinkId, '飲める') && wantDrinkId !== 'spring_item') {
        const badName = formatItemName(wantDrinkId, false);
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: `💧 ${badName}は飲めなかった`,
          physicalResult: `${badName}は飲み物ではないため飲めなかった`
        };
      }

      if (nearSpring && !(wantBottle && bottleCount > 0)) {
        if (typeof ROBOT !== 'undefined' && ROBOT && (nearSpring.x !== pos.x || nearSpring.z !== pos.z)) {
          ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, nearSpring.x, nearSpring.z, 1));
        }
        recordSpringSpatialMemory(nearSpring, 'drink');
        if (['spring', 'drink'].includes(normalizeGoalKey(AE.state.currentGoalTarget))) clearCurrentGoal();
        const firstSpringDrink = consumeFirstSuccessReaction('rule', 'spring_drink');
        saveState();
        return {
          ok: true, thirstGain: CONST.SPRING_RECOVERY, healthGain: 0, fulfillmentGain: 0,
          firstSuccessReaction: firstSpringDrink,
          motionHint: firstSpringDrink ? 'joy' : 'drink',
          importantMemo: '湧き水を同じ高さの周囲8方向から飲むと水分が+50回復する',
          actionLabel: '⛲ 湧き水を飲んだ（水分+50）',
          physicalResult: '湧き水を飲んで喉が潤った（水分+50）'
        };
      }

      if (bottleCount > 0) {
        removeBagItem('water_bottle', 1);
        const emptyRes = giveEmptyWaterBottle(pos);
        if (normalizeGoalKey(AE.state.currentGoalTarget) === 'drink') clearCurrentGoal();
        const firstItemUse = consumeFirstSuccessReaction('itemUse', 'water_bottle');
        saveState();
        const emptyNote = emptyRes.bagged ? '（空の水ボトルが残った）' : (emptyRes.dropped ? '（空の水ボトルが足元に落ちた）' : '');
        return {
          ok: true, isZeroTurnRecovery: true,
          thirstGain: CONST.WATER_BOTTLE_RECOVERY, healthGain: 0, fulfillmentGain: 0,
          firstSuccessReaction: firstItemUse,
          motionHint: firstItemUse ? 'joy' : 'drink',
          importantMemo: '水ボトルを飲むと水分+50回復し、空の水ボトルが残る',
          actionLabel: '💧 水ボトルを飲んだ（0ターン・水分+50）',
          physicalResult: `水ボトルの水を飲んで喉が潤った${emptyNote}`
        };
      }

      if (!AE.state.inWater && !insideBldNow) {
        for (let i = VW.items.length - 1; i >= 0; i--) {
          const it = VW.items[i];
          if (!it || it.count <= 0 || it.id !== 'water_bottle') continue;
          if (getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1 && Math.abs(it.y - pos.y) <= stats.hRank + 1) {
            const ix = it.x, iy = it.y, iz = it.z;
            const remAfter = (it.count || 1) - 1;
            VW.removeItemAt(i, 1);
            if (remAfter <= 0) removeSpatialPlace(`item:water_bottle:${ix},${iy},${iz}`);
            const emptyRes = giveEmptyWaterBottle(pos);
            if (normalizeGoalKey(AE.state.currentGoalTarget) === 'drink') clearCurrentGoal();
            const firstItemUse = consumeFirstSuccessReaction('itemUse', 'water_bottle');
            saveState();
            const emptyNote = emptyRes.bagged ? '（空の水ボトルが残った）' : (emptyRes.dropped ? '（空の水ボトルが足元に落ちた）' : '');
            return {
              ok: true, isZeroTurnRecovery: true,
              thirstGain: CONST.WATER_BOTTLE_RECOVERY, healthGain: 0, fulfillmentGain: 0,
              firstSuccessReaction: firstItemUse,
              motionHint: firstItemUse ? 'joy' : 'drink',
              importantMemo: '水ボトルを飲むと水分+50回復し、空の水ボトルが残る',
              actionLabel: '💧 近くの水ボトルを飲んだ（0ターン・水分+50）',
              physicalResult: `近くにあった水ボトルの水を飲んで喉が潤った${emptyNote}`
            };
          }
        }
      }

      saveState();
      if (AE.state.inWater) {
        return { ok: false, motionHint: 'swim', actionLabel: '🧂 しょっぱくて飲めなかった', physicalResult: '海の水はしょっぱくて飲めなかった' };
      }
      if (countBagItem('empty_water_bottle') > 0) {
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🧴 水ボトルがなく空の水ボトルしかなかった',
          physicalResult: '水ボトルを持っていないため飲めなかった（空の水ボトルは中身が空で飲めない。湧き水で水を入れる必要がある）'
        };
      }
      return { ok: false, motionHint: 'idle', actionLabel: '💧 飲める水がなかった', physicalResult: '持ち物にも同じ高さの隣1マスにも飲める水がなかった' };
    }

    // 9. sleep（睡眠Tier共通表：屋外=Tier1(5T×+5) / 施設ON時の家=Tier5(5T×+10 または 10T×+10)）
    if (action === 'sleep') {
      const slCtx = getSleepContext();
      if (slCtx.inWater) {
        saveState();
        return {
          ok: false, motionHint: 'swim', actionLabel: '🏊 水の中では眠れなかった',
          physicalResult: slCtx.legacyOn ? '水の中では眠れなかった（眠れるのは地上の屋外か自分の家の室内）' : '水の中では眠れなかった'
        };
      }
      if (slCtx.carrying) {
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: '💤 抱えたままでは眠れなかった', physicalResult: '空箱を抱えたままでは眠れなかった' };
      }
      if (slCtx.building && !slCtx.building.canSleep) {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🏠 ここでは眠れなかった',
          physicalResult: '指定のない他の建物の中では眠れなかった（眠れるのは地上の屋外か[H1]自分の家の室内）'
        };
      }
      if (slCtx.building && !slCtx.ruleLearned) {
        saveState();
        return {
          ok: false, motionHint: 'look',
          actionLabel: '🏠 まだこの家の使い方が分からなかった',
          physicalResult: '初めて入った家のため使い方がまだ分からない（先にinteractで1ターン調べてルールを覚える必要がある）'
        };
      }
      if (!slCtx.building && slCtx.grounded === false) {
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: '💤 空中では眠れなかった', physicalResult: '足場のない空中では眠れなかった' };
      }
      const tierInfo = resolveSleepTier(slCtx);
      if (!tierInfo) {
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: '💤 ここでは眠れなかった', physicalResult: 'ここでは眠れなかった' };
      }
      const wantLongSleep = (reqN >= 8)
        || /10|100|全回復|ぐっすり|長め|長時間/.test(target);
      const planTurns = (wantLongSleep || !tierInfo.shortTurns) ? tierInfo.turns : tierInfo.shortTurns;
      const gainEach = tierInfo.gainPerTurn;
      const totalGain = planTurns * gainEach;
      AE.state.sleepTurnsLeft = Math.max(0, planTurns - 1);
      AE.state.isResting = false;
      saveState();
      const homeSleep = Boolean(slCtx.building);
      const structSleep = !homeSleep ? slCtx.nearbySleepStructure : null;
      return {
        ok: true, isSleepingTurn: true,
        sleepTier: tierInfo.tier,
        healthGain: gainEach,
        energyGain: gainEach,
        fulfillmentGain: gainEach,
        motionHint: 'sleep',
        actionLabel: homeSleep
          ? `💤 自分の家の中で眠りについた（${planTurns}ターン・各+${totalGain}）`
          : (structSleep
            ? `💤 ${structSleep.name}のそばで眠りについた（${planTurns}ターン）`
            : `💤 その場で横になって眠りについた（${planTurns}ターン）`),
        physicalResult: homeSleep
          ? `自分の家の中でぐっすり眠りについた（${planTurns}ターン消費・毎ターン体力/元気/充実+${gainEach}で計+${totalGain}回復）`
          : (structSleep
            ? `${structSleep.name}のそばでぐっすり眠りについた（${planTurns}ターン）`
            : `その場で横になって眠りについた（${planTurns}ターン）`)
      };
    }

    // 10. rest
    if (action === 'rest') {
      if (AE.state.inWater) {
        saveState();
        return { ok: false, motionHint: 'swim', actionLabel: '🏊 水の中では休めなかった', physicalResult: '水の中では落ち着いて休めなかった' };
      }
      if (!isGroundedForRest(pos, insideBldNow)) {
        saveState();
        return { ok: false, motionHint: 'idle', actionLabel: '🍵 空中では休憩できなかった', physicalResult: '足場のない空中では落ち着いて休めなかった' };
      }
      const legacyOnRest = isLegacyFacilitiesEnabled();
      const nearSpringRest = !insideBldNow ? findReachablePlacedSpring(pos, stats) : null;
      if (nearSpringRest) {
        if (typeof ROBOT !== 'undefined' && ROBOT && (nearSpringRest.x !== pos.x || nearSpringRest.z !== pos.z)) {
          ROBOT.rotY = snapRotTo8Dir(VW.getAngleBetween(pos.x, pos.z, stats.wRank, nearSpringRest.x, nearSpringRest.z, 1));
        }
        AE.state.isResting = true;
        AE.state.sleepTurnsLeft = 0;
        if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'sit';
        recordSpringSpatialMemory(nearSpringRest, 'rest');
        const curThirstRest = (lifeObj && Number.isFinite(Number(lifeObj.thirst))) ? Math.round(Number(lifeObj.thirst)) : 100;
        const restGoalKey = normalizeGoalKey(AE.state.currentGoalTarget);
        if (restGoalKey === 'rest' || restGoalKey === 'spring' || (restGoalKey === 'drink' && curThirstRest >= 100)) {
          clearCurrentGoal();
        }
        saveState();
        return {
          ok: true, isRestingTurn: true,
          healthGain: stats.restHealthGain,
          energyGain: stats.restEnergyGain,
          fulfillmentGain: stats.restFulfillmentGain,
          motionHint: 'rest',
          actionLabel: legacyOnRest ? '🍵 湧き水のそばでひと休みした（水消費なし）' : '🍵 湧き水のそばでひと休みした',
          physicalResult: '湧き水のそばでひと休みして、体力・元気・充実が各+1回復した'
        };
      }

      if (countBagItem('water_bottle') <= 0) {
        if (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture === 'sit') {
          const canStandHere = Boolean(insideBldNow) || VW.getCeilingClearance(pos.x, pos.y, pos.z, stats.wRank) >= stats.standH;
          if (canStandHere) ROBOT.posture = 'stand';
        }
        saveState();
        if (!legacyOnRest) {
          return {
            ok: false, motionHint: 'idle',
            actionLabel: '🍵 ここでは休憩できなかった',
            physicalResult: 'ここでは落ち着いて休めなかった'
          };
        }
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '💧 水ボトルがなく休憩できなかった',
          physicalResult: '水ボトルを持っていないため休憩できなかった（通常の休憩には水ボトル1本が必要。湧き水のそばなら休憩できる）'
        };
      }

      removeBagItem('water_bottle', 1);
      const emptyRes = giveEmptyWaterBottle(pos);
      AE.state.isResting = true;
      AE.state.sleepTurnsLeft = 0;
      if (typeof ROBOT !== 'undefined' && ROBOT) ROBOT.posture = 'sit';
      if (normalizeGoalKey(AE.state.currentGoalTarget) === 'rest') clearCurrentGoal();
      saveState();
      const emptyNote = emptyRes.bagged ? '（空の水ボトルが残った）' : (emptyRes.dropped ? '（空の水ボトルが足元に落ちた）' : '');
      return {
        ok: true, isRestingTurn: true,
        healthGain: stats.restHealthGain,
        energyGain: stats.restEnergyGain,
        fulfillmentGain: stats.restFulfillmentGain,
        motionHint: 'rest',
        actionLabel: '🍵 水ボトルを1本使ってひと休みした',
        physicalResult: `水ボトルを1本消費して座って休み、体力・元気・充実が各+1回復した${emptyNote}`
      };
    }

    // 11. play
    if (action === 'play') {
      const nearbyEnts = findNearbyInteractableEntities(pos);
      if (nearbyEnts.length > 0) {
        const ent = nearbyEnts[0];
        const curDay = getCurrentGameDaySafe();
        const canGainAff = Number(ent.lastPlayDay || 0) !== curDay;
        const nextAff = canGainAff ? Math.min(5, (Number(ent.affinity) || 0) + 1) : (Number(ent.affinity) || 0);
        markEntityDiscovered(ent);
        const updated = VW.updateEntity(ent.id, {
          rotY: Math.atan2(pos.x - ent.x, pos.z - ent.z),
          affinity: nextAff,
          state: 'friendly',
          discovered: true
        }) || ent;
        updated.lastPlayDay = curDay;
        const eLbl = (typeof VW.formatEntityLabel === 'function') ? VW.formatEntityLabel(updated, true) : updated.name;
        saveState();
        return {
          ok: true, fulfillmentGain: CONST.PLAY_FULFILLMENT_RECOVERY, motionHint: 'play',
          playedEntityId: updated.id,
          actionLabel: `🎵 ${eLbl}と一緒に遊んだ`,
          physicalResult: `${eLbl}と一緒に遊んで、お互いに楽しい時間を過ごした`
        };
      }
      saveState();
      return {
        ok: true, fulfillmentGain: CONST.PLAY_FULFILLMENT_RECOVERY, motionHint: 'play',
        actionLabel: '🎵 気ままに遊んだ',
        physicalResult: 'その場で気ままに遊んで気分が少し弾んだ'
      };
    }

    // 12. craft（2-B/Step B 自由クラフト：道具＆回復アイテム両対応・所持素材検証・消費前枠チェック・ネタバレゼロ）
    if (action === 'craft') {
      if (!canCraftInCurrentPlace()) {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🛠️ ここでは工作できなかった',
          physicalResult: 'いまの場所や状態では作れなかった'
        };
      }
      const rawCraft = (cmd.craft && typeof cmd.craft === 'object') ? cmd.craft : {};
      let rawMats = [];
      if (Array.isArray(rawCraft.materials)) {
        rawMats = rawCraft.materials.map(x => String(x || '').trim()).filter(Boolean);
      } else if (typeof rawCraft.materials === 'string' && rawCraft.materials.trim()) {
        rawMats = rawCraft.materials.split(/[、,・\/／\s　&＆＋+と]+/).map(x => x.trim()).filter(Boolean);
      } else if (target && target !== 'なし' && target.toLowerCase() !== 'none') {
        rawMats = target.split(/[、,・\/／\s　&＆＋+と]+/).map(x => x.trim()).filter(Boolean);
      }

      if (rawMats.length < 2 || rawMats.length > 3) {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🛠️ 素材の数が合わず作れなかった',
          physicalResult: '素材は2〜3個を組み合わせる必要があり作れなかった'
        };
      }

      // Step 4-2：道具・移動装備の修繕分岐（傷んだ非食料クラフト品1個＋非食料素材1個・通常クラフトを奪わない）
      if (rawMats.length === 2) {
        const findExactCrafted = (txt) => {
          const qLow = String(txt || '').trim().toLowerCase();
          if (!qLow) return null;
          return findAllCraftedToolOrEquipTargets().find(e => {
            if (!e || !e.item) return false;
            const idLow = String(e.item.id || '').trim().toLowerCase();
            const nameLow = String(e.item.name || '').trim().toLowerCase();
            return (idLow && qLow === idLow) || (nameLow && qLow === nameLow);
          }) || null;
        };
        const m0 = resolveItemAlias(rawMats[0]);
        const m1 = resolveItemAlias(rawMats[1]);
        const isMat0 = Boolean(m0 && isCraftMaterialItem(m0));
        const isMat1 = Boolean(m1 && isCraftMaterialItem(m1));
        const exact0 = findExactCrafted(rawMats[0]);
        const exact1 = findExactCrafted(rawMats[1]);
        let repairEntry = null;
        let repairMatId = '';
        if (exact0 && !exact1 && isMat1 && isBuildMaterialItem(m1)) {
          repairEntry = exact0;
          repairMatId = m1;
        } else if (exact1 && !exact0 && isMat0 && isBuildMaterialItem(m0)) {
          repairEntry = exact1;
          repairMatId = m0;
        } else if (!(isMat0 && isMat1)) {
          if (isMat0 && isBuildMaterialItem(m0)) {
            repairEntry = findCraftedToolOrEquipByText(rawMats[1], false);
            repairMatId = m0;
          } else if (isMat1 && isBuildMaterialItem(m1)) {
            repairEntry = findCraftedToolOrEquipByText(rawMats[0], false);
            repairMatId = m1;
          }
        }
        if (repairEntry && repairMatId) {
            const targetItem = repairEntry.item;
            const itemName = String(targetItem.name || targetItem.id || '道具').trim();
            if (!isRepairableCraftedItem(targetItem)) {
              saveState();
              return {
                ok: false, motionHint: 'idle',
                actionLabel: `🛠️ ${itemName}はまだ修繕の必要がなかった`,
                physicalResult: `${itemName}は傷んでいないため修繕の必要がなかった`
              };
            }
            if (countBagItem(repairMatId) < 1) {
              saveState();
              return {
                ok: false, motionHint: 'idle',
                actionLabel: '🛠️ 修繕に必要な素材が足りなかった',
                physicalResult: '指定した素材が持ち物に足りず修繕できなかった'
              };
            }
            removeBagItem(repairMatId, 1);
            targetItem.durability = ITEM_DURABILITY_MAX;
            if (targetItem.equipSlot === 'wear') {
              targetItem.wearUseCount = 0;
              setRecordedWearUseCount(targetItem.id, 0);
            }
            const matName = formatItemName(repairMatId, false);
            saveState();
            if (typeof window !== 'undefined' && typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
            const repairIcon = targetItem.equipSlot ? getEquipSlotIcon(targetItem.equipSlot) : '🛠️';
            return {
              ok: true,
              motionHint: 'interact',
              craftActionKind: 'repair',
              repairedItemId: targetItem.id,
              repairedItemName: itemName,
              repairedSource: repairEntry.source,
              actionLabel: `${repairIcon} ${itemName}を修繕した`,
              physicalResult: `${matName}を使って「${itemName}」を修繕した`,
              outcomeMemo: `成功：${matName}で「${itemName}」を修繕した`
            };
        }
      }

      const resolvedMaterials = [];
      for (let i = 0; i < rawMats.length; i++) {
        const mid = resolveItemAlias(rawMats[i]);
        if (!mid || !isCraftMaterialItem(mid)) {
          saveState();
          return {
            ok: false, motionHint: 'idle',
            actionLabel: '🛠️ その組み合わせでは作れなかった',
            physicalResult: '素材に使えないものが含まれていて作れなかった'
          };
        }
        resolvedMaterials.push(mid);
      }

      if (!isValidCraftMaterialCombination(resolvedMaterials)) {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🛠️ 同じ食べ物同士では作れなかった',
          physicalResult: '同じ食べ物同士では新しく組み合わせられなかった'
        };
      }

      const fitCheck = canFitCraftedItemAfterConsuming(resolvedMaterials);
      if (!fitCheck.ok) {
        saveState();
        if (fitCheck.reason === 'bag_full') {
          return {
            ok: false, motionHint: 'idle',
            actionLabel: '🛠️ 持ち物がいっぱいで作れなかった',
            physicalResult: '持ち物枠がいっぱいで作ったものを入れられないため中止した'
          };
        }
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🛠️ 必要な素材が足りなかった',
          physicalResult: '指定した素材が持ち物に足りず作れなかった'
        };
      }

      const isFoodCraft = resolvedMaterials.some(mid => isCraftFoodMaterialItem(mid));
      const craftKind = isFoodCraft ? 'food' : 'tool';
      const rawDesign = (rawCraft.design && typeof rawCraft.design === 'object') ? rawCraft.design : {};
      const safeName = sanitizeCraftText(rawCraft.name, 16, isFoodCraft ? '手作り料理' : '手作り道具');
      const safeIntent = sanitizeCraftText(rawCraft.intent, 24, '');
      const safeShape = isFoodCraft ? 'food' : sanitizeCraftShape(rawCraft.shape ?? rawDesign.shape, 'tool');
      const safeColor = sanitizeCraftColor(rawCraft.color ?? rawDesign.color, resolvedMaterials);
      const mobilitySpec = isFoodCraft ? null : resolveCraftMobilitySpec(resolvedMaterials, safeIntent, safeName, safeShape);
      const wearSpec = (isFoodCraft || mobilitySpec) ? null : resolveCraftWearSpec(resolvedMaterials, safeIntent, safeName, safeShape);
      const equipSpec = mobilitySpec || wearSpec || null;
      const toolTags = (isFoodCraft || equipSpec) ? [] : resolveCraftToolTags(resolvedMaterials, safeIntent, safeShape);
      const recoveryTier = isFoodCraft ? resolveCraftRecoveryTier(resolvedMaterials) : 0;
      const todayNow = getCurrentGameDaySafe();

      resolvedMaterials.forEach(mid => removeBagItem(mid, 1));

      const seq = Math.max(1, Math.floor(Number(AE.state.nextCraftSeq) || 1));
      AE.state.nextCraftSeq = seq + 1;
      const craftedId = `craft_${seq}`;
      const craftedRaw = isFoodCraft
        ? {
            id: craftedId,
            count: 1,
            isCrafted: true,
            craftKind: 'food',
            recoveryTier,
            obtainedDay: todayNow,
            name: safeName,
            intent: safeIntent,
            materials: resolvedMaterials,
            toolTags: [],
            design: { shape: safeShape, color: safeColor },
            craftedDay: todayNow
          }
        : Object.assign({
            id: craftedId,
            count: 1,
            isCrafted: true,
            craftKind: 'tool',
            name: safeName,
            intent: safeIntent,
            materials: resolvedMaterials,
            toolTags,
            design: { shape: safeShape, color: safeColor },
            craftedDay: todayNow
          }, mobilitySpec
            ? { equipSlot: mobilitySpec.equipSlot, moveTier: mobilitySpec.moveTier }
            : (wearSpec
              ? {
                  equipSlot: wearSpec.equipSlot,
                  wearTier: wearSpec.wearTier,
                  wearProtections: wearSpec.wearProtections.slice(),
                  wearUseCount: 0
                }
              : {}));
      const craftedSlot = sanitizeCraftedItemSlot(craftedRaw);

      const added = addBagItem(craftedSlot, 1);
      if (added <= 0) {
        // 念のための安全ロールバック
        resolvedMaterials.forEach(mid => addBagItem(mid, 1));
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🛠️ 持ち物がいっぱいで作れなかった',
          physicalResult: '持ち物枠がいっぱいで作ったものを入れられないため中止した'
        };
      }

      markKindRecognized(`item:${craftedId}`);
      const firstCraft = consumeFirstSuccessReaction('rule', 'craft:free');
      const matNames = resolvedMaterials.map(mid => formatItemName(mid, false)).join('と');
      saveState();
      const craftIcon = equipSpec ? getEquipSlotIcon(equipSpec.equipSlot) : (isFoodCraft ? '🍱' : '🛠️');
      return {
        ok: true,
        motionHint: firstCraft ? 'joy' : 'interact',
        firstSuccessReaction: firstCraft,
        craftedItemId: craftedId,
        craftedItemName: craftedSlot.name,
        craftedKind: craftKind,
        craftedRecoveryTier: isFoodCraft ? craftedSlot.recoveryTier : 0,
        craftedToolTags: toolTags.slice(),
        craftedEquipSlot: equipSpec ? craftedSlot.equipSlot : '',
        craftedMoveTier: mobilitySpec ? (craftedSlot.moveTier || 0) : 0,
        craftedWearTier: wearSpec ? (craftedSlot.wearTier || 0) : 0,
        craftedWearProtections: wearSpec && Array.isArray(craftedSlot.wearProtections) ? craftedSlot.wearProtections.slice() : [],
        craftedRecord: Object.assign({}, craftedSlot, {
          materials: resolvedMaterials.slice(),
          toolTags: toolTags.slice(),
          design: Object.assign({}, craftedSlot.design || {})
        }),
        actionLabel: `${craftIcon} ${craftedSlot.name}を作った`,
        physicalResult: `${matNames}を組み合わせて「${craftedSlot.name}」を作った`,
        outcomeMemo: `成功：${matNames}から「${craftedSlot.name}」を作った`
      };
    }

    // 16. build（Step C-1 段階建築＆Lv1〜5バージョンアップ：非食料素材1〜4個で新規開始または隣接建築へ追加投入）
    if (action === 'build') {
      if (!canBuildInCurrentPlace()) {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🏗️ ここでは建てられなかった',
          physicalResult: 'いまの場所や状態では建築できなかった'
        };
      }

      const rawBuild = (cmd.build && typeof cmd.build === 'object') ? cmd.build : {};
      const rawBuildTarget = String(rawBuild.target || '').trim();
      const cmdTarget = (target && target !== 'なし' && target.toLowerCase() !== 'none') ? String(target).trim() : '';
      let rawMats = [];
      let explicitStructTarget = '';

      if (Array.isArray(rawBuild.materials) && rawBuild.materials.length > 0) {
        rawMats = rawBuild.materials.map(x => String(x || '').trim()).filter(Boolean);
        explicitStructTarget = (rawBuildTarget && rawBuildTarget !== 'なし' && rawBuildTarget.toLowerCase() !== 'none')
          ? rawBuildTarget
          : cmdTarget;
      } else if (typeof rawBuild.materials === 'string' && rawBuild.materials.trim()) {
        rawMats = rawBuild.materials.split(/[、,・\/／\s　&＆＋+と]+/).map(x => x.trim()).filter(Boolean);
        explicitStructTarget = (rawBuildTarget && rawBuildTarget !== 'なし' && rawBuildTarget.toLowerCase() !== 'none')
          ? rawBuildTarget
          : cmdTarget;
      } else if (cmdTarget) {
        const matchedSt = (VW && typeof VW.findStructureByTarget === 'function') ? VW.findStructureByTarget(cmdTarget) : null;
        if (matchedSt || /^\[?S\d+\]?/i.test(cmdTarget)) {
          explicitStructTarget = cmdTarget;
        } else {
          rawMats = cmdTarget.split(/[、,・\/／\s　&＆＋+と]+/).map(x => x.trim()).filter(Boolean);
        }
      }

      if (rawMats.length < 1 || rawMats.length > 4) {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🏗️ 素材の数が合わず進められなかった',
          physicalResult: '素材の数が合わず建築を進められなかった'
        };
      }

      const resolvedMaterials = [];
      for (let i = 0; i < rawMats.length; i++) {
        const mid = resolveItemAlias(rawMats[i]);
        if (!mid || !isBuildMaterialItem(mid)) {
          saveState();
          return {
            ok: false, motionHint: 'idle',
            actionLabel: '🏗️ その組み合わせでは進められなかった',
            physicalResult: '建築に使えないものが含まれていて進められなかった'
          };
        }
        resolvedMaterials.push(mid);
      }

      if (!hasMaterialsInBagForBuild(resolvedMaterials)) {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🏗️ 必要な素材が足りなかった',
          physicalResult: '指定した素材が持ち物に足りず進められなかった'
        };
      }

      const hasExplicitDir = Boolean(
        dir && dir.rel && dir.rel !== 'なし'
        && (Math.sign(dir.dx || 0) !== 0 || Math.sign(dir.dz || 0) !== 0)
      );

      let upgradeTarget = null;
      let startNewMode = false;

      if (explicitStructTarget) {
        const foundSt = (VW && typeof VW.findStructureByTarget === 'function')
          ? VW.findStructureByTarget(explicitStructTarget)
          : null;
        const adjAll = (VW && typeof VW.findAdjacentStructures8 === 'function')
          ? VW.findAdjacentStructures8(pos.x, pos.y, pos.z)
          : [];
        const isAdj = Boolean(foundSt && adjAll.some(s => s && s.id === foundSt.id));
        if (!foundSt || !isAdj) {
          saveState();
          return {
            ok: false, motionHint: 'idle',
            actionLabel: '🏗️ 指定した建築物が近くになかった',
            physicalResult: '指定した建築物が周囲にないため素材を足せなかった'
          };
        }
        if (!isStructureActionableByBuild(foundSt)) {
          saveState();
          return {
            ok: false, motionHint: 'idle',
            actionLabel: '🏗️ これ以上は丈夫にできなかった',
            physicalResult: 'すでに十分に丈夫なためこれ以上は素材を足せなかった'
          };
        }
        upgradeTarget = foundSt;
      } else if (hasExplicitDir) {
        const tx = Math.round(pos.x) + Math.sign(dir.dx || 0);
        const ty = Math.round(pos.y);
        const tz = Math.round(pos.z) + Math.sign(dir.dz || 0);
        const cellStruct = (VW && typeof VW.getStructureAt === 'function') ? VW.getStructureAt(tx, ty, tz) : null;
        if (cellStruct) {
          if (!isStructureActionableByBuild(cellStruct)) {
            saveState();
            return {
              ok: false, motionHint: 'idle',
              actionLabel: '🏗️ これ以上は丈夫にできなかった',
              physicalResult: 'すでに十分に丈夫なためこれ以上は素材を足せなかった'
            };
          }
          upgradeTarget = cellStruct;
        } else {
          startNewMode = true;
        }
      } else {
        const adjUp = findAdjacentUpgradeableStructures(pos);
        const hasNewIntent = Boolean(
          rawBuild.name
          || rawBuild.style
          || (rawBuild.design && rawBuild.design.style)
          || rawBuild.intent
        );
        if (canStartNewBuildNow() && (hasNewIntent || adjUp.length === 0)) {
          startNewMode = true;
        } else if (adjUp.length > 0) {
          upgradeTarget = adjUp[0];
        } else {
          startNewMode = true;
        }
      }

      const matNames = resolvedMaterials.map(mid => formatItemName(mid, false)).join('と');

      // --- 既存建築物への素材追加投入（傷んでいれば修繕優先／無傷なら建築を進める・Lv2〜5強化） ---
      if (upgradeTarget) {
        if (isStructureRepairable(upgradeTarget)) {
          const condBefore = getStructureConditionState(upgradeTarget);
          const gainPerMat = Math.max(10, Math.ceil(condBefore.maxDurability * 0.5));
          let curDur = condBefore.durability;
          const usedMaterials = [];
          for (let i = 0; i < resolvedMaterials.length; i++) {
            if (curDur >= condBefore.maxDurability) break;
            usedMaterials.push(resolvedMaterials[i]);
            curDur = Math.min(condBefore.maxDurability, curDur + gainPerMat);
          }
          usedMaterials.forEach(mid => removeBagItem(mid, 1));
          const repairedStruct = (VW && typeof VW.updateStructure === 'function')
            ? VW.updateStructure(upgradeTarget.id, { durability: curDur })
            : null;
          if (!repairedStruct) {
            usedMaterials.forEach(mid => addBagItem(mid, 1));
            saveState();
            return {
              ok: false, motionHint: 'idle',
              actionLabel: '🏗️ 修繕できなかった',
              physicalResult: '建築の修繕ができず中止した'
            };
          }
          const dxSt = repairedStruct.x - Math.round(pos.x);
          const dzSt = repairedStruct.z - Math.round(pos.z);
          if (typeof ROBOT !== 'undefined' && ROBOT && (dxSt !== 0 || dzSt !== 0)) {
            ROBOT.rotY = snapRotTo8Dir(Math.atan2(dxSt, dzSt));
          }
          recordStructureSpatialMemory(repairedStruct, 'build');
          const stLbl = (VW && typeof VW.formatStructureLabel === 'function')
            ? VW.formatStructureLabel(repairedStruct, true)
            : `[${repairedStruct.code}]${repairedStruct.name}`;
          const usedMatNames = usedMaterials.map(mid => formatItemName(mid, false)).join('と');
          const recoveredFromDisabled = (condBefore.durability <= 0 && curDur > 0);
          const actionLabel = recoveredFromDisabled
            ? `🛠️ ${stLbl}を修繕してまた使えるようにした`
            : `🛠️ ${stLbl}を修繕した`;
          const physicalResult = recoveredFromDisabled
            ? `${usedMatNames}を使って${stLbl}を修繕し、また使えるようになった`
            : `${usedMatNames}を使って${stLbl}を修繕した`;
          const outcomeMemo = `成功：${usedMatNames}で${stLbl}を修繕した`;
          saveState();
          if (typeof window !== 'undefined' && typeof window.syncRobotBagUI === 'function') window.syncRobotBagUI();
          return {
            ok: true,
            motionHint: 'place',
            buildActionKind: 'repair',
            repairedStructureId: repairedStruct.id,
            repairedStructureCode: repairedStruct.code,
            repairedFromDisabled: recoveredFromDisabled,
            repairedMaterialsUsed: usedMaterials.length,
            repairedDurabilityBefore: condBefore.durability,
            repairedDurabilityAfter: curDur,
            builtStructureId: repairedStruct.id,
            builtStructureCode: repairedStruct.code,
            builtStructureName: repairedStruct.name,
            builtStructureType: repairedStruct.structureType,
            builtBuildState: repairedStruct.buildState,
            builtSleepTier: repairedStruct.sleepTier,
            builtClimbable: repairedStruct.climbable,
            builtDurabilityTier: repairedStruct.durabilityTier,
            actionLabel,
            physicalResult,
            outcomeMemo
          };
        }

        const prevBuildState = upgradeTarget.buildState || 'built';
        const prevType = upgradeTarget.structureType || 'marker';
        const prevInvested = Array.isArray(upgradeTarget.investedMaterials)
          ? upgradeTarget.investedMaterials.slice()
          : (Array.isArray(upgradeTarget.materials) ? upgradeTarget.materials.slice() : []);
        const nextInvested = prevInvested.concat(resolvedMaterials).slice(0, BUILD_MAX_INVESTED_MATERIALS);
        const spec = resolveBuildStructureSpec(
          nextInvested,
          upgradeTarget.intent || '',
          upgradeTarget.plannedType || upgradeTarget.structureType || 'marker',
          upgradeTarget
        );

        resolvedMaterials.forEach(mid => removeBagItem(mid, 1));
        const updatedStruct = (VW && typeof VW.updateStructure === 'function')
          ? VW.updateStructure(upgradeTarget.id, {
              buildState: spec.buildState,
              plannedType: spec.plannedType,
              structureType: spec.structureType,
              materials: nextInvested.slice(),
              investedMaterials: nextInvested.slice(),
              design: {
                style: spec.style,
                color: (upgradeTarget.design && upgradeTarget.design.color) || sanitizeCraftColor('', nextInvested)
              },
              climbable: spec.climbable,
              sleepTier: spec.sleepTier,
              durabilityTier: spec.durabilityTier,
              maxDurability: spec.maxDurability,
              durability: spec.durability
            })
          : null;

        if (!updatedStruct) {
          resolvedMaterials.forEach(mid => addBagItem(mid, 1));
          saveState();
          return {
            ok: false, motionHint: 'idle',
            actionLabel: '🏗️ 建築を進められなかった',
            physicalResult: '建築の更新ができず中止した'
          };
        }

        const dxSt = updatedStruct.x - Math.round(pos.x);
        const dzSt = updatedStruct.z - Math.round(pos.z);
        if (typeof ROBOT !== 'undefined' && ROBOT && (dxSt !== 0 || dzSt !== 0)) {
          ROBOT.rotY = snapRotTo8Dir(Math.atan2(dxSt, dzSt));
        }

        // Lv1完成時は (建設中) を外して空間記憶を上書き同期
        recordStructureSpatialMemory(updatedStruct, 'build');
        const stLbl = (VW && typeof VW.formatStructureLabel === 'function')
          ? VW.formatStructureLabel(updatedStruct, true)
          : `[${updatedStruct.code}]${updatedStruct.name}`;

        let firstBuild = false;
        let actionLabel = '';
        let physicalResult = '';
        let outcomeMemo = '';

        if (prevBuildState === 'building' && updatedStruct.buildState === 'building') {
          actionLabel = `🏗️ ${stLbl}の土台と柱を組み上げた`;
          physicalResult = `${matNames}を加えて${stLbl}の土台と柱を組み上げた`;
          outcomeMemo = `成功：${matNames}を加えて${stLbl}の土台と柱を組み上げた`;
        } else if (prevBuildState === 'building' && updatedStruct.buildState === 'built') {
          firstBuild = consumeFirstSuccessReaction('rule', 'build:complete');
          actionLabel = `🏗️ ${stLbl}が完成した`;
          physicalResult = `${matNames}を加えて${stLbl}が完成した`;
          outcomeMemo = `成功：${matNames}を加えて${stLbl}が完成した`;
        } else {
          const promoted = prevType !== updatedStruct.structureType;
          if (promoted && updatedStruct.structureType === 'shelter') {
            actionLabel = `🏗️ 囲いができて${stLbl}がさらに丈夫になった`;
            physicalResult = `${matNames}を加えて囲いができ、${stLbl}がさらに丈夫になった`;
            outcomeMemo = `成功：${matNames}で${stLbl}に囲いをつけた`;
          } else if (promoted && updatedStruct.structureType === 'hut') {
            actionLabel = `🏗️ 屋根がついて${stLbl}がさらに丈夫になった`;
            physicalResult = `${matNames}を加えて屋根がつき、${stLbl}がさらに丈夫になった`;
            outcomeMemo = `成功：${matNames}で${stLbl}に屋根をつけた`;
          } else if (promoted && updatedStruct.structureType === 'step') {
            actionLabel = `🏗️ 登れる足場として${stLbl}が仕上がった`;
            physicalResult = `${matNames}を加えて登れる足場として${stLbl}が仕上がった`;
            outcomeMemo = `成功：${matNames}で${stLbl}を登れる足場に仕上げた`;
          } else {
            actionLabel = `🏗️ ${stLbl}をさらに丈夫にした`;
            physicalResult = `${matNames}を加えて${stLbl}をさらに丈夫にした`;
            outcomeMemo = `成功：${matNames}で${stLbl}をさらに丈夫にした`;
          }
        }

        saveState();
        return {
          ok: true,
          motionHint: firstBuild ? 'joy' : 'place',
          firstSuccessReaction: firstBuild,
          buildActionKind: prevBuildState === 'building' && updatedStruct.buildState === 'built' ? 'complete' : (updatedStruct.buildState === 'building' ? 'progress' : 'upgrade'),
          builtStructureId: updatedStruct.id,
          builtStructureCode: updatedStruct.code,
          builtStructureName: updatedStruct.name,
          builtStructureType: updatedStruct.structureType,
          builtBuildState: updatedStruct.buildState,
          builtSleepTier: updatedStruct.sleepTier,
          builtClimbable: updatedStruct.climbable,
          builtDurabilityTier: updatedStruct.durabilityTier,
          builtStructure: Object.assign({}, updatedStruct, {
            materials: Array.isArray(updatedStruct.materials) ? updatedStruct.materials.slice() : [],
            investedMaterials: Array.isArray(updatedStruct.investedMaterials) ? updatedStruct.investedMaterials.slice() : [],
            design: Object.assign({}, updatedStruct.design || {})
          }),
          actionLabel,
          physicalResult,
          outcomeMemo
        };
      }

      // --- 新規建築開始（仮置き〜一括Lv1完成） ---
      const curStructs = (VW && typeof VW.getStructures === 'function') ? VW.getStructures().length : 0;
      if (curStructs >= BUILD_MAX_STRUCTURES) {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🏗️ これ以上は新しく建てられなかった',
          physicalResult: '島に建てられる数が上限に達していて新しく建てられなかった'
        };
      }
      if (countInProgressStructures() >= BUILD_MAX_IN_PROGRESS) {
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🏗️ 作りかけが多くて新しく始められなかった',
          physicalResult: '建設中の場所がいくつもあるため新しく始められなかった'
        };
      }

      const rawDesign = (rawBuild.design && typeof rawBuild.design === 'object') ? rawBuild.design : {};
      const safeIntent = sanitizeCraftText(rawBuild.intent, 24, '');
      const safeStyle = sanitizeBuildStyle(rawBuild.style ?? rawDesign.style, safeIntent);
      const spec = resolveBuildStructureSpec(resolvedMaterials, safeIntent, safeStyle, null);
      const defaultName = BUILD_STYLE_DEFAULT_NAMES[spec.plannedType] || BUILD_STYLE_DEFAULT_NAMES[spec.structureType] || 'めじるし';
      const safeName = sanitizeCraftText(rawBuild.name, 16, defaultName);
      const safeColor = sanitizeCraftColor(rawBuild.color ?? rawDesign.color, resolvedMaterials);

      const placement = findBuildPlacementCell(pos, dir, baseRotY, spec.climbable);
      if (!placement) {
        saveState();
        const dirWord = hasExplicitDir ? `${dir.rel}には` : 'まわりに';
        return {
          ok: false, motionHint: 'idle',
          actionLabel: `🏗️ ${dirWord}建てられる空き地がなかった`,
          physicalResult: `${dirWord}建てられる空き地がなく中止した`
        };
      }

      resolvedMaterials.forEach(mid => removeBagItem(mid, 1));

      const seq = Math.max(1, Math.floor(Number(AE.state.nextBuildSeq) || 1));
      const structEntry = {
        id: `struct_${seq}`,
        code: `S${seq}`,
        name: safeName,
        intent: safeIntent,
        buildState: spec.buildState,
        plannedType: spec.plannedType,
        structureType: spec.structureType,
        materials: resolvedMaterials.slice(),
        investedMaterials: resolvedMaterials.slice(),
        design: { style: spec.style, color: safeColor },
        x: placement.x,
        y: placement.y,
        z: placement.z,
        climbable: spec.climbable,
        sleepTier: spec.sleepTier,
        durabilityTier: spec.durabilityTier,
        maxDurability: spec.maxDurability,
        durability: spec.durability,
        builtDay: getCurrentGameDaySafe()
      };

      const addedStruct = (VW && typeof VW.addStructure === 'function') ? VW.addStructure(structEntry) : null;
      if (!addedStruct) {
        // 念のための安全ロールバック
        resolvedMaterials.forEach(mid => addBagItem(mid, 1));
        saveState();
        return {
          ok: false, motionHint: 'idle',
          actionLabel: '🏗️ そこには建てられなかった',
          physicalResult: '指定した場所には建てられなかったため中止した'
        };
      }

      AE.state.nextBuildSeq = seq + 1;
      if (typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(placement.rot)) {
        ROBOT.rotY = snapRotTo8Dir(placement.rot);
      }
      recordStructureSpatialMemory(addedStruct, 'build');
      const firstBuild = consumeFirstSuccessReaction('rule', addedStruct.buildState === 'built' ? 'build:complete' : 'build:free');
      const stLbl = (VW && typeof VW.formatStructureLabel === 'function')
        ? VW.formatStructureLabel(addedStruct, true)
        : `[${addedStruct.code}]${addedStruct.name}`;

      let actionLabel = '';
      let physicalResult = '';
      let outcomeMemo = '';
      if (addedStruct.buildState === 'built') {
        actionLabel = `🏗️ ${placement.rel}に${stLbl}が完成した`;
        physicalResult = `${matNames}を使って${placement.rel}に「${addedStruct.name}」が完成した`;
        outcomeMemo = `成功：${matNames}で${stLbl}が完成した`;
      } else if (addedStruct.investedMaterials.length >= 2) {
        actionLabel = `🏗️ ${placement.rel}に${stLbl}の土台と柱を組み上げた`;
        physicalResult = `${matNames}を使って${placement.rel}に「${addedStruct.name}」の土台と柱を組み上げた`;
        outcomeMemo = `成功：${matNames}で${stLbl}の土台と柱を組み上げた`;
      } else {
        actionLabel = `🏗️ ${placement.rel}に杭とロープ枠で${stLbl}の場所を決めた`;
        physicalResult = `${matNames}を使って${placement.rel}に杭とロープ枠で「${addedStruct.name}」の場所を決めた`;
        outcomeMemo = `成功：${matNames}で${stLbl}の建設を始めた`;
      }

      saveState();
      return {
        ok: true,
        motionHint: firstBuild ? 'joy' : 'place',
        firstSuccessReaction: firstBuild,
        buildActionKind: addedStruct.buildState === 'built' ? 'complete' : 'start',
        builtStructureId: addedStruct.id,
        builtStructureCode: addedStruct.code,
        builtStructureName: addedStruct.name,
        builtStructureType: addedStruct.structureType,
        builtBuildState: addedStruct.buildState,
        builtSleepTier: addedStruct.sleepTier,
        builtClimbable: addedStruct.climbable,
        builtDurabilityTier: addedStruct.durabilityTier,
        builtStructure: Object.assign({}, addedStruct, {
          materials: Array.isArray(addedStruct.materials) ? addedStruct.materials.slice() : [],
          investedMaterials: Array.isArray(addedStruct.investedMaterials) ? addedStruct.investedMaterials.slice() : [],
          design: Object.assign({}, addedStruct.design || {})
        }),
        actionLabel,
        physicalResult,
        outcomeMemo
      };
    }

    saveState();
    return buildInvalidActionResult(actionRaw);
  }

  // --- 毎ターン入出庫検算リセット＋想定外アイテム増減検知ラッパー ---
  function executeAction(cmd = {}) {
    const { action: normalizedAct } = normalizeEngineActionName(cmd.action);

    const bagBeforeTurn = getBagCountsMap();
    const storageBeforeTurn = normalizeStorageObj(AE.state.storage);
    const goalKeyBefore = normalizeGoalKey(AE.state.currentGoalTarget);
    AE.state.lastTransferAudit = null;

    const result = executeActionCore(cmd);

    // Step 4-1：徒歩移動成功時の移動装備耐久消耗（TOOL_DURABILITY_ENABLED=false 時は不変）
    if (normalizedAct === 'move' && result && result.ok && result.moved && !AE.state.inWater && AE.state.insideBuildingId !== 'balloon') {
      const movedStepCount = Array.isArray(result.stepPath) && result.stepPath.length > 0 ? result.stepPath.length : 1;
      const mobWear = consumeEquippedMobilityDurability(movedStepCount);
      if (mobWear.consumed) {
        result.equipmentWear = mobWear;
        if (mobWear.note) {
          const baseRes = String(result.physicalResult || '').trim();
          result.physicalResult = baseRes ? `${baseRes}（${mobWear.note}）` : mobWear.note;
        }
      }
    }

    const goalKeyAfter = normalizeGoalKey(AE.state.currentGoalTarget);
    if (!goalKeyAfter || !isConcreteGoalKey(goalKeyAfter)) {
      AE.state.goalFailStreak = 0;
    } else if (result && result.ok) {
      AE.state.goalFailStreak = 0;
    } else if (!cmd.isManualDebug && normalizedAct !== 'point') {
      const baseStreak = (goalKeyAfter === goalKeyBefore)
        ? Math.max(0, Math.floor(Number(AE.state.goalFailStreak) || 0))
        : 0;
      const nextStreak = baseStreak + 1;
      if (nextStreak >= 2) {
        const droppedLabel = formatGoalTargetBrief(AE.state.currentGoalTarget) || AE.state.currentGoalTarget;
        clearCurrentGoal();
        if (result && typeof result === 'object') {
          const baseRes = String(result.physicalResult || '').trim();
          const dropNote = `${droppedLabel}への目標は続けてうまくいかなかったためいったん手放した`;
          result.physicalResult = baseRes ? `${baseRes}（${dropNote}）` : dropNote;
          result.goalAutoCleared = true;
        }
      } else {
        AE.state.goalFailStreak = nextStreak;
      }
    }

    auditUnexpectedInventoryDelta(normalizedAct, bagBeforeTurn, storageBeforeTurn, getRobotPos());
    saveState();
    return result;
  }

  function applyLowGaugeLinkedDrain(lifeObj, actionRes) {
    const threshold = Number.isFinite(CONST.LOW_GAUGE_THRESHOLD) ? CONST.LOW_GAUGE_THRESHOLD : 30;
    const table = CONST.LOW_GAUGE_DRAIN_TABLE;
    if (!lifeObj || !table) return;

    const snapshot = {
      health:      lifeObj.health,
      thirst:      lifeObj.thirst,
      hunger:      lifeObj.hunger,
      energy:      lifeObj.energy,
      fulfillment: lifeObj.fulfillment,
      exp:         (lifeObj.expConfirmed || 0) + (lifeObj.expToday || 0)
    };

    const lowKeys = Object.keys(snapshot).filter(k => snapshot[k] < threshold);
    if (!lowKeys.length) return;

    const targetKeys = ['health', 'thirst', 'hunger', 'energy', 'fulfillment'];
    let healthExtraDelta = 0;

    targetKeys.forEach(tKey => {
      const row = table[tKey];
      if (!row) return;
      let delta = 0;
      lowKeys.forEach(srcKey => {
        delta += Number(row[srcKey]) || 0;
      });
      if (delta !== 0) {
        lifeObj[tKey] = Math.min(100, Math.max(0, lifeObj[tKey] + delta));
        if (tKey === 'health') healthExtraDelta = delta;
      }
    });

    if (actionRes && healthExtraDelta < 0) {
      actionRes.lowGaugeHealthDrain = -healthExtraDelta;
    }
  }

  function updateSixGaugesAndExp(lifeObj, actionRes) {
    if (!lifeObj) return;
    const stats = getBodyStats();
    if (!Number.isFinite(lifeObj.health))       lifeObj.health = 100;
    if (!Number.isFinite(lifeObj.thirst))       lifeObj.thirst = 100;
    if (!Number.isFinite(lifeObj.hunger))       lifeObj.hunger = 100;
    if (!Number.isFinite(lifeObj.energy))       lifeObj.energy = 100;
    if (!Number.isFinite(lifeObj.fulfillment))  lifeObj.fulfillment = 60;
    if (!Number.isFinite(lifeObj.expConfirmed)) lifeObj.expConfirmed = 0;
    if (!Number.isFinite(lifeObj.expToday))     lifeObj.expToday = 0;

    if (!isExpAndScoreEnabled()) {
      lifeObj.expConfirmed = 0;
      lifeObj.expToday = 0;
      AE.state.gemScore = 0;
    }

    if (actionRes && actionRes.stageClear) return;

    if (actionRes && actionRes.isZeroTurnRecovery) {
      lifeObj.health      = Math.min(100, Math.max(0, lifeObj.health + (actionRes.healthGain || 0)));
      lifeObj.thirst      = Math.min(100, Math.max(0, lifeObj.thirst + (actionRes.thirstGain || 0)));
      lifeObj.hunger      = Math.min(100, Math.max(0, lifeObj.hunger + (actionRes.hungerGain || 0)));
      lifeObj.energy      = Math.min(100, Math.max(0, lifeObj.energy + (actionRes.energyGain || 0)));
      lifeObj.fulfillment = Math.min(100, Math.max(0, lifeObj.fulfillment + (actionRes.fulfillmentGain || 0)));
      lifeObj.isZone = false;
      return;
    }

    const envOpts = {};
    if (actionRes && typeof actionRes.turnWeather === 'string' && actionRes.turnWeather) {
      envOpts.weatherKey = actionRes.turnWeather;
    }
    if (actionRes && Number.isFinite(actionRes.turnTimeStep)) {
      envOpts.step = Math.max(0, Math.floor(actionRes.turnTimeStep));
    }
    if (actionRes && typeof actionRes.turnSeasonKey === 'string' && actionRes.turnSeasonKey) {
      envOpts.seasonKey = actionRes.turnSeasonKey;
    }
    if (actionRes && Number.isFinite(actionRes.turnWindTier)) {
      envOpts.windTier = Math.max(1, Math.min(5, Math.floor(actionRes.turnWindTier)));
    }
    if (actionRes && typeof actionRes.turnWindDir === 'string' && actionRes.turnWindDir) {
      envOpts.windDir = actionRes.turnWindDir;
    }
    if (actionRes && actionRes.turnHazard && typeof actionRes.turnHazard === 'object') {
      envOpts.hazard = actionRes.turnHazard;
    }
    const envState = (typeof window !== 'undefined' && typeof window.getEnvironmentState === 'function')
      ? window.getEnvironmentState(envOpts)
      : null;
    const turnWeatherKey = envState
      ? envState.weatherKey
      : (envOpts.weatherKey || (typeof window !== 'undefined' && typeof window.getWeatherKey === 'function' ? window.getWeatherKey() : 'sunny'));
    const turnTimeStep = envState
      ? envState.step
      : (Number.isFinite(envOpts.step) ? envOpts.step : ((typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? Math.max(0, Math.floor(TIME_STEP)) : 0));
    const turnSeasonKey = envState
      ? envState.seasonKey
      : (envOpts.seasonKey || getCurrentCalendarSafe().seasonKey);
    const isRainTurn = envState ? Boolean(envState.isRain) : (turnWeatherKey === 'rain');
    const isColdTurn = envState ? Boolean(envState.isCold) : isNightColdTurn(turnTimeStep, turnSeasonKey);
    const isHotTurn = envState ? Boolean(envState.isHot) : false;
    const isWindyTurn = envState ? Boolean(envState.isWindy) : false;
    const turnHazardState = (envState && envState.hazard) ? envState.hazard : null;
    const rPosNow = getRobotPos();
    const isHazardActiveTurn = Boolean(turnHazardState && turnHazardState.kind && turnHazardState.phase === 'active');
    const isHazardInZone = isHazardActiveTurn && (
      turnHazardState.kind === 'tsunami'
        ? (Boolean(AE.state && AE.state.inWater) || (rPosNow && isTsunamiCoastalLowlandCell(rPosNow.x, rPosNow.y, rPosNow.z)))
        : true
    );
    const rainShelterCtx = isRainTurn ? getRainShelterContext() : { sheltered: false, shelterType: null, shelterName: '' };
    const coldShelterCtx = isColdTurn ? getColdShelterContext() : { sheltered: false, shelterType: null, shelterName: '' };
    const heatShelterCtx = isHotTurn ? getHeatShelterContext() : { sheltered: false, shelterType: null, shelterName: '' };
    const windShelterCtx = isWindyTurn ? getWindShelterContext() : { sheltered: false, shelterType: null, shelterName: '' };
    const hazardShelterCtx = isHazardInZone
      ? getHazardShelterContext(turnHazardState.kind)
      : { sheltered: false, shelterType: null, shelterName: '', mitigationLevel: 0 };
    const isInvalidTurn = Boolean(actionRes && actionRes.invalidAction);
    let rainExposed = false;
    let rainShelteredName = '';
    let coldExposed = false;
    let coldShelteredName = '';
    let heatExposed = false;
    let heatShelteredName = '';
    let windExposed = false;
    let windShelteredName = '';
    let hazardExposed = false;
    let hazardExposedKind = null;
    let hazardShelteredName = '';
    let hazardHealthDamageApplied = 0;
    let usedWearProtection = false;
    let wearUseRes = null;
    let starveDamageApplied = 0;

    if (actionRes && (actionRes.isSleepingTurn || actionRes.isRestingTurn)) {
      const effRecovery = (actionRes.isSleepingTurn && typeof window !== 'undefined' && typeof window.getEffectiveAbility === 'function')
        ? Math.max(0, Math.min(200, Number(window.getEffectiveAbility('recovery')) || 0))
        : 0;
      const sleepRecoveryBonus = effRecovery >= 100 ? 2 : (effRecovery >= 50 ? 1 : 0);

      let effEnergyGain = (actionRes.energyGain || 0) + sleepRecoveryBonus;
      let effFulfillmentGain = (actionRes.fulfillmentGain || 0);

      if (isRainTurn) {
        if (rainShelterCtx.sheltered) {
          if (rainShelterCtx.shelterType === 'shelter' || rainShelterCtx.shelterType === 'hut' || rainShelterCtx.shelterType === 'wear') {
            rainShelteredName = rainShelterCtx.shelterName;
          }
          if (rainShelterCtx.shelterType === 'wear') usedWearProtection = true;
        } else {
          rainExposed = true;
        }
      }

      if (isColdTurn) {
        if (coldShelterCtx.sheltered) {
          if (coldShelterCtx.shelterType === 'shelter' || coldShelterCtx.shelterType === 'hut' || coldShelterCtx.shelterType === 'hot_spring' || coldShelterCtx.shelterType === 'wear') {
            coldShelteredName = coldShelterCtx.shelterName;
          }
          if (coldShelterCtx.shelterType === 'wear') usedWearProtection = true;
        } else {
          coldExposed = true;
        }
      }

      if (isHotTurn) {
        if (heatShelterCtx.sheltered) {
          if (heatShelterCtx.shelterType === 'shelter' || heatShelterCtx.shelterType === 'hut' || heatShelterCtx.shelterType === 'wear') {
            heatShelteredName = heatShelterCtx.shelterName;
          }
          if (heatShelterCtx.shelterType === 'wear') usedWearProtection = true;
        } else {
          heatExposed = true;
        }
      }

      if (isWindyTurn) {
        if (windShelterCtx.sheltered) {
          if (windShelterCtx.shelterType === 'shelter' || windShelterCtx.shelterType === 'hut' || windShelterCtx.shelterType === 'wear') {
            windShelteredName = windShelterCtx.shelterName;
          }
          if (windShelterCtx.shelterType === 'wear') usedWearProtection = true;
        } else {
          windExposed = true;
        }
      }

      if (isHazardInZone) {
        if (hazardShelterCtx.sheltered) {
          hazardShelteredName = hazardShelterCtx.shelterName || '';
          if (hazardShelterCtx.shelterType === 'wear') usedWearProtection = true;
        } else {
          hazardExposed = true;
          hazardExposedKind = turnHazardState.kind;
        }
      }

      if (actionRes.isSleepingTurn) {
        // 環境（雨・寒・風）と災害を合算しても最大 -2 かつ最低 +1 回復を保証
        const envSleepPenalty = Math.min(2, (rainExposed ? 1 : 0) + (coldExposed ? 1 : 0) + (windExposed ? 1 : 0) + (hazardExposed ? 1 : 0));
        if (envSleepPenalty > 0) {
          if (effEnergyGain > 0) effEnergyGain = Math.max(1, effEnergyGain - envSleepPenalty);
          if (effFulfillmentGain > 0) effFulfillmentGain = Math.max(1, effFulfillmentGain - envSleepPenalty);
        }
      }

      const sleepAshThirstDrain = (actionRes.isSleepingTurn && hazardExposed && hazardExposedKind === 'eruption') ? 1 : 0;
      const sleepHeatThirstDrain = Math.min(1, ((actionRes.isSleepingTurn && heatExposed) ? 1 : 0) + sleepAshThirstDrain);
      if (usedWearProtection && !isInvalidTurn) {
        wearUseRes = recordEquippedWearUse();
      }

      lifeObj.health      = Math.min(100, Math.max(0, lifeObj.health + (actionRes.healthGain || 0) + sleepRecoveryBonus));
      lifeObj.thirst      = Math.min(100, Math.max(0, lifeObj.thirst - sleepHeatThirstDrain + (actionRes.thirstGain || 0)));
      lifeObj.hunger      = Math.min(100, Math.max(0, lifeObj.hunger + (actionRes.hungerGain || 0)));
      lifeObj.energy      = Math.min(100, Math.max(0, lifeObj.energy + effEnergyGain));
      lifeObj.fulfillment = Math.min(100, Math.max(0, lifeObj.fulfillment + effFulfillmentGain));
    } else {
      const baseDrain = stats.baseTurnDrain + stats.baseActionDrain;
      const steps = Math.max(0, Math.floor(Number(actionRes && actionRes.moveSteps) || 0));
      const isBalloon = Boolean(actionRes && actionRes.isBalloonMove);
      let walkFatigue = (!isBalloon && steps >= 11) ? 2 : ((!isBalloon && steps >= 6) ? 1 : 0);
      if (walkFatigue > 0 && typeof window !== 'undefined' && typeof window.getEffectiveAbility === 'function') {
        const effStamina = Math.max(0, Math.min(200, Number(window.getEffectiveAbility('stamina')) || 0));
        if (steps >= 11 && effStamina >= 80) walkFatigue = 1;
        else if (steps >= 6 && steps <= 10 && effStamina >= 40) walkFatigue = 0;
      }

      const rainEnergyDrain = (isRainTurn && !rainShelterCtx.sheltered && !isInvalidTurn) ? 1 : 0;
      const coldEnergyDrain = (isColdTurn && !coldShelterCtx.sheltered && !isInvalidTurn) ? 1 : 0;
      const windEnergyDrain = (isWindyTurn && !windShelterCtx.sheltered && !isInvalidTurn) ? 1 : 0;
      const heatThirstDrain = (isHotTurn && !heatShelterCtx.sheltered && !isInvalidTurn) ? 1 : 0;
      const hazardEnergyDrain = (isHazardInZone && !hazardShelterCtx.sheltered && !isInvalidTurn) ? 1 : 0;
      const hazardThirstDrain = (isHazardInZone && turnHazardState.kind === 'eruption' && !hazardShelterCtx.sheltered && !isInvalidTurn) ? 1 : 0;
      if (rainEnergyDrain > 0) rainExposed = true;
      if (coldEnergyDrain > 0) coldExposed = true;
      if (windEnergyDrain > 0) windExposed = true;
      if (heatThirstDrain > 0) heatExposed = true;
      if (hazardEnergyDrain > 0) {
        hazardExposed = true;
        hazardExposedKind = turnHazardState.kind;
      }
      if (!isInvalidTurn) {
        if (isRainTurn && rainShelterCtx.sheltered && rainShelterCtx.shelterType === 'wear') {
          rainShelteredName = rainShelterCtx.shelterName;
          usedWearProtection = true;
        }
        if (isColdTurn && coldShelterCtx.sheltered && coldShelterCtx.shelterType === 'wear') {
          coldShelteredName = coldShelterCtx.shelterName;
          usedWearProtection = true;
        }
        if (isHotTurn && heatShelterCtx.sheltered && heatShelterCtx.shelterType === 'wear') {
          heatShelteredName = heatShelterCtx.shelterName;
          usedWearProtection = true;
        }
        if (isWindyTurn && windShelterCtx.sheltered && windShelterCtx.shelterType === 'wear') {
          windShelteredName = windShelterCtx.shelterName;
          usedWearProtection = true;
        }
        if (isHazardInZone && hazardShelterCtx.sheltered) {
          hazardShelteredName = hazardShelterCtx.shelterName || '';
          if (hazardShelterCtx.shelterType === 'wear') usedWearProtection = true;
        }
        if (usedWearProtection) {
          wearUseRes = recordEquippedWearUse();
        }
      }
      // Step 8-1 環境（雨・寒・風）と災害を合算しても元気減少は最大 -2、水分追加減少は最大 -1
      const envEnergyDrain = Math.min(2, rainEnergyDrain + coldEnergyDrain + windEnergyDrain + hazardEnergyDrain);
      const envThirstDrain = Math.min(1, heatThirstDrain + hazardThirstDrain);

      // craft（手先・工作）能力の物理接続：craft / build 成功ターンのみ単一参照
      // 実能力50以上で元気の基本消費ぶんのみ1軽減（環境ペナルティは打ち消さずプラス反転もしない）、100以上で充実+1
      const isCraftOrBuildSuccess = Boolean(
        actionRes && actionRes.ok && !isInvalidTurn && (actionRes.craftedItemId || actionRes.builtStructureId)
      );
      let craftEnergyRelief = 0;
      let craftFulfillmentBonus = 0;
      if (isCraftOrBuildSuccess && typeof window !== 'undefined' && typeof window.getEffectiveAbility === 'function') {
        const effCraft = Math.max(0, Math.min(200, Number(window.getEffectiveAbility('craft')) || 0));
        if (effCraft >= 50) craftEnergyRelief = Math.min(1, baseDrain);
        if (effCraft >= 100) craftFulfillmentBonus = 1;
      }

      const healthAfterBase = Math.min(100, Math.max(0, lifeObj.health - baseDrain - walkFatigue - (actionRes.fallDamage || 0) + (actionRes.healthGain || 0)));
      if (hazardExposed && turnHazardState && turnHazardState.scale >= 4) {
        const rawHazardHealthDmg = turnHazardState.scale >= 5 ? 6 : 3;
        hazardHealthDamageApplied = computeHazardSafeHealthDamage(healthAfterBase, rawHazardHealthDmg, turnHazardState.scale);
      }

      lifeObj.health      = Math.min(100, Math.max(0, healthAfterBase - hazardHealthDamageApplied));
      lifeObj.thirst      = Math.min(100, Math.max(0, lifeObj.thirst - baseDrain - envThirstDrain + (actionRes.thirstGain || 0)));
      lifeObj.hunger      = Math.min(100, Math.max(0, lifeObj.hunger - baseDrain + (actionRes.hungerGain || 0)));
      lifeObj.energy      = Math.min(100, Math.max(0, lifeObj.energy - (baseDrain - craftEnergyRelief) - walkFatigue - envEnergyDrain + (actionRes.energyGain || 0)));
      lifeObj.fulfillment = Math.min(100, Math.max(0, lifeObj.fulfillment - baseDrain + (actionRes.fulfillmentGain || 0) + craftFulfillmentBonus));

      applyLowGaugeLinkedDrain(lifeObj, actionRes);

      if (lifeObj.thirst <= 0 || lifeObj.hunger <= 0 || lifeObj.energy <= 0) {
        const starveDrain = stats.starveHealthDrain || 0;
        if (starveDrain > 0) {
          lifeObj.health = Math.max(0, lifeObj.health - starveDrain);
          starveDamageApplied = starveDrain;
        }
      }
    }

    if (actionRes && typeof actionRes === 'object') {
      actionRes.rainExposed = rainExposed;
      actionRes.rainShelteredBy = rainShelteredName;
      actionRes.coldExposed = coldExposed;
      actionRes.coldShelteredBy = coldShelteredName;
      actionRes.heatExposed = heatExposed;
      actionRes.heatShelteredBy = heatShelteredName;
      actionRes.windExposed = windExposed;
      actionRes.windShelteredBy = windShelteredName;
      actionRes.hazardExposed = hazardExposed;
      actionRes.hazardExposedKind = hazardExposedKind;
      actionRes.hazardShelteredBy = hazardShelteredName;
      if (hazardHealthDamageApplied > 0) actionRes.hazardHealthDamage = hazardHealthDamageApplied;
      if (wearUseRes && wearUseRes.recorded) actionRes.wearUseResult = wearUseRes;
      if (starveDamageApplied > 0) actionRes.starveDamage = starveDamageApplied;
      if (typeof actionRes.physicalResult === 'string' && actionRes.physicalResult && !isInvalidTurn) {
        const isRestOrSleep = Boolean(actionRes.isSleepingTurn || actionRes.isRestingTurn);
        const noteParts = [];
        if (rainExposed && coldExposed) {
          noteParts.push('雨と夜の冷えがこたえた');
        } else if (rainExposed) {
          noteParts.push('雨に濡れた');
        } else if (coldExposed) {
          noteParts.push('夜の冷えがこたえた');
        }
        if (heatExposed) {
          noteParts.push('暑さで喉が渇いた');
        }
        if (windExposed) {
          noteParts.push('強い風がこたえた');
        }
        if (hazardExposed) {
          if (hazardExposedKind === 'quake') noteParts.push('地面の揺れがこたえた');
          else if (hazardExposedKind === 'tsunami') noteParts.push('高い波にさらされた');
          else if (hazardExposedKind === 'eruption') noteParts.push('降る灰がこたえた');
        }
        if (starveDamageApplied > 0) {
          noteParts.push('限界の消耗で体がこたえた');
        }
        if (isRestOrSleep) {
          if (rainShelteredName && coldShelteredName) {
            if (rainShelteredName === coldShelteredName) {
              noteParts.push(`${rainShelteredName}で雨と冷えをしのいだ`);
            } else {
              noteParts.push(`${rainShelteredName}で雨を、${coldShelteredName}で冷えをしのいだ`);
            }
          } else if (rainShelteredName) {
            noteParts.push(`${rainShelteredName}で雨をしのいだ`);
          } else if (coldShelteredName) {
            noteParts.push(`${coldShelteredName}で冷えをしのいだ`);
          }
          if (heatShelteredName && heatShelteredName !== rainShelteredName && heatShelteredName !== coldShelteredName) {
            noteParts.push(`${heatShelteredName}で暑さをしのいだ`);
          }
          if (windShelteredName && windShelteredName !== rainShelteredName && windShelteredName !== coldShelteredName && windShelteredName !== heatShelteredName) {
            noteParts.push(`${windShelteredName}で風をしのいだ`);
          }
        }
        if (wearUseRes && wearUseRes.note) {
          noteParts.push(wearUseRes.note);
        }
        if (noteParts.length > 0) {
          const note = `（${noteParts.join('・')}）`;
          if (!actionRes.physicalResult.includes(note)) {
            actionRes.physicalResult += note;
          }
        }
      }
    }
    if (((actionRes.fallDamage || 0) > 0 || starveDamageApplied > 0) && typeof window.triggerHealthDamageFlash === 'function') {
      window.triggerHealthDamageFlash();
    }

    lifeObj.isZone = false;
    if (lifeObj.health <= 0 && !actionRes.gameOver) {
      actionRes.gameOver = true;
      actionRes.gameOverReason = 'health_zero';
    }
  }

  function resolveAbilityKeyForAction(actionId, actionRes) {
    const act = String(actionId || '').trim().toLowerCase();
    if (!act) return null;
    if (act === 'point' || act === 'pickup') return 'forage';
    if (act === 'interact') {
      if (actionRes && ((Number(actionRes.energyGain) || 0) > 0 || (Number(actionRes.fulfillmentGain) || 0) > 0)) {
        return 'recovery';
      }
      return 'forage';
    }
    if (act === 'move' || act === 'dig' || act === 'push' || act === 'throw') return 'stamina';
    if (act === 'craft' || act === 'build' || act === 'place') return 'craft';
    if (act === 'sleep' || act === 'rest' || act === 'eat' || act === 'drink' || act === 'play' || act === 'posture') return 'recovery';
    return null;
  }

  function accumulateHiddenAbilityForAction(robotObj, actionId, actionRes) {
    if (!robotObj || typeof robotObj !== 'object') return null;
    if (!actionRes || actionRes.ok !== true || actionRes.invalidAction || actionRes.skippedApi) return null;
    const key = resolveAbilityKeyForAction(actionId, actionRes);
    if (!key) return null;
    const ab = (typeof window !== 'undefined' && typeof window.ensureRobotAbilities === 'function')
      ? window.ensureRobotAbilities(robotObj)
      : (robotObj.abilities = (robotObj.abilities && typeof robotObj.abilities === 'object')
        ? robotObj.abilities
        : { hidden: { forage: 0, stamina: 0, craft: 0, recovery: 0 }, wish: { forage: 0, stamina: 0, craft: 0, recovery: 0 } });
    const prev = Number(ab.hidden[key]) || 0;
    const next = Math.max(0, Math.min(100, prev + 1));
    ab.hidden[key] = next;
    return { key, prev, next };
  }

  function handleStageClearAdvance(robotObj, lifeObj) {
    const VW = window.VoxelWorld;
    AE.state.stage = Math.max(1, Math.floor(Number(AE.state.stage) || 1)) + 1;

    if (VW && typeof VW.resetToDefault === 'function') VW.resetToDefault();

    if (lifeObj) {
      lifeObj.expConfirmed = 0;
      lifeObj.expToday = 0;
      lifeObj.health = 100;
      lifeObj.thirst = 100;
      lifeObj.hunger = 100;
      lifeObj.energy = 100;
      lifeObj.fulfillment = Math.max(60, Math.min(100, Number(lifeObj.fulfillment) || 60));
    }

    if (robotObj) {
      robotObj.posture = 'stand';
      robotObj.rotY = Math.PI;
      robotObj.sleepTurnsLeft = 0;
      robotObj.isResting = false;
      robotObj.insideBuildingId = null;
      robotObj.carriedChest = null;
      robotObj.pos = { x: 2, y: 0, z: 2 };
    }

    resetSeenBitset();
    pendingGoalDecision = null;
    AE.state.carriedChest = null;
    AE.state.inWater = false;
    AE.state.inSpring = false;
    AE.state.onBuilding = false;
    AE.state.insideBuildingId = null;
    AE.state.recognizedTargets = {};
    AE.state.currentGoal = '';
    AE.state.currentGoalTarget = '';
    AE.state.goalFailStreak = 0;
    AE.state.spatialPlaces = {};
    AE.state.seenVoxelBits = '';
    AE.state.lastMemoryChangeNotice = '';
    AE.state.justLearnedFacility = null;
    AE.state.justExitedBuilding = null;
    AE.state.justBoardedBalloon = false;
    AE.state.justPlacedChestId = null;
    AE.state.justDiscoveredBalloon = false;
    AE.state.justDiscoveredChest = null;
    AE.state.discoveredChests = {};
    AE.state.diveDepth = 0;
    AE.state.diveTurns = 0;
    AE.state.sleepTurnsLeft = 0;
    AE.state.isResting = false;
    AE.state.lastAiMovePlan = null;
    AE.state.lastTransferAudit = null;
    AE.state.hotSpringUseDays = {};
    AE.state.natureReachFailed = {};
    saveState();
    return AE.state.stage;
  }

  function handleGameOverReset(robotObj, lifeObj) {
    if (lifeObj) {
      lifeObj.expToday = 0;
      lifeObj.expConfirmed = 0;
      lifeObj.health = 100; lifeObj.thirst = 100; lifeObj.hunger = 100;
      lifeObj.energy = 100; lifeObj.fulfillment = 60; lifeObj.isZone = false;
    }
    if (robotObj) {
      robotObj.posture = 'stand';
      robotObj.sleepTurnsLeft = 0;
      robotObj.isResting = false;
      robotObj.insideBuildingId = null;
      robotObj.carriedChest = null;
      const VW = window.VoxelWorld;
      let spawnY = VW ? VW.findFloorBelowCell(2, 24, 2) : 0;
      if (VW && spawnY < VW.CONST.MIN_Y) spawnY = 0;
      robotObj.pos = { x: 2, y: spawnY, z: 2 };
    }
    pendingGoalDecision = null;
    AE.state.carriedChest = null;
    AE.state.inWater = false; AE.state.inSpring = false; AE.state.onBuilding = false;
    AE.state.insideBuildingId = null;
    AE.state.currentGoal = '';
    AE.state.currentGoalTarget = '';
    AE.state.goalFailStreak = 0;
    AE.state.justLearnedFacility = null;
    AE.state.justExitedBuilding = null;
    AE.state.justBoardedBalloon = false;
    AE.state.justPlacedChestId = null;
    AE.state.justDiscoveredBalloon = false;
    AE.state.justDiscoveredChest = null;
    AE.state.lastMemoryChangeNotice = '';
    AE.state.diveDepth = 0; AE.state.diveTurns = 0;
    AE.state.sleepTurnsLeft = 0; AE.state.isResting = false;
    AE.state.lastAiMovePlan = null;
    AE.state.lastTransferAudit = null;
    saveState();
  }

  // ==========================================================================
  // 【1ターン実行可能コマンド3色監査＆原因追求コピペ生成（#1〜#3・#5・#6反映）】
  // ==========================================================================
  const COMMAND_AUDIT_META = [
    { id: 'move',     label: 'move（移動・乗降）' },
    { id: 'point',    label: 'point（初見確認）' },
    { id: 'interact', label: 'interact（調べる・使う）' },
    { id: 'dig',      label: 'dig（掘る）' },
    { id: 'place',    label: 'place（置く・預ける）' },
    { id: 'pickup',   label: 'pickup（拾う・取出）' },
    { id: 'eat',      label: 'eat（食べる・0T）' },
    { id: 'drink',    label: 'drink（飲む・0T）' },
    { id: 'posture',  label: 'posture（姿勢・観察）' },
    { id: 'throw',    label: 'throw（投げる）' },
    { id: 'push',     label: 'push（土を押す）' },
    { id: 'play',     label: 'play（遊ぶ）' },
    { id: 'rest',     label: 'rest（休憩）' },
    { id: 'sleep',    label: 'sleep（眠る・5T/10T）' },
    { id: 'craft',    label: 'craft（道具を作る）' },
    { id: 'build',    label: 'build（建築する）' }
  ];

  function evaluatePhysicalActionAvailability() {
    const VW = window.VoxelWorld;
    const stats = getBodyStats();
    const pos = getRobotPos();
    const rotY = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const curPosture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
    const inWater = Boolean(AE.state.inWater);
    const carrying = Boolean(AE.state.carriedChest);
    const insideBld = (!inWater && VW) ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    const isBalloon = Boolean(insideBld && insideBld.id === 'balloon');
    const isClosedIndoor = Boolean(insideBld && !isBalloon);
    const isUtilityIndoor = Boolean(insideBld && isUtilityFacilityId(insideBld));
    const ruleLearned = insideBld ? isFacilityRuleLearned(insideBld) : true;
    const hasActiveGoal = Boolean(AE.state && normalizeGoalKey(AE.state.currentGoalTarget));
    const nearSpring = (!inWater && !insideBld) ? findReachablePlacedSpring(pos, stats) : null;
    const adjChests8 = (!inWater && !insideBld) ? findOperableChests8(pos.x, pos.y, pos.z) : [];
    const nearSign = (!inWater && !insideBld) ? findReachableSign(pos, stats) : null;
    const bagMap = getBagCountsMap();
    const stTotal = getStorageTotalCount();
    const lifeNow = (typeof life !== 'undefined' && life) ? life : {};
    const curHealth = Number.isFinite(Number(lifeNow.health)) ? Math.round(Number(lifeNow.health)) : 100;
    const curThirst = Number.isFinite(Number(lifeNow.thirst)) ? Math.round(Number(lifeNow.thirst)) : 100;
    const curHunger = Number.isFinite(Number(lifeNow.hunger)) ? Math.round(Number(lifeNow.hunger)) : 100;
    const res = {};

    if (!VW) return res;

    // 1. move
    let canMove = false;
    let moveDetail = '';
    if (isBalloon) {
      const exitsB = getAvailableBuildingExitRels(pos, rotY).allExits;
      const canFlyAny = ruleLearned && BALLOON_WORLD_DIRS_26.some(d => canBalloonMoveStep(pos.x, pos.y, pos.z, d.dx, d.dy, d.dz).ok);
      canMove = Boolean(canFlyAny || exitsB.length > 0);
      moveDetail = canFlyAny && exitsB.length > 0 ? '気球飛行・側面降車可' : (canFlyAny ? '気球飛行可' : (exitsB.length > 0 ? '側面降車可' : '飛行・降車とも不可'));
    } else if (isClosedIndoor) {
      const exitsR = getAvailableBuildingExitRels(pos, rotY).allExits;
      canMove = exitsR.length > 0;
      moveDetail = canMove ? `出口(${exitsR.join('・')})へ退室可` : '出口塞がり';
    } else {
      const canWalk = HORIZ_WORLD_DIRS_8.some(d => evaluateSingleMoveStep(pos.x, pos.y, pos.z, d.dx, d.dz, curPosture, inWater, false, stats).ok);
      const canDiveUpDown = inWater && ((AE.state.diveDepth || 0) > 0 || (AE.state.diveTurns || 0) < CONST.MAX_DIVE_TURNS);
      canMove = Boolean(canWalk || canDiveUpDown);
      moveDetail = canMove ? (carrying ? '宝箱運搬移動可' : (inWater ? '水中移動可' : '歩行・入室可')) : '全方向塞がり';
    }
    res.move = { canRun: canMove, detail: moveDetail, important: true };

    // 2. point（#2 目標維持中は別対象のpoint欠落を🟡にしない）
    const unrec = (!inWater && !isClosedIndoor && !carrying) ? findUnrecognizedVisibleTargets(pos, stats, rotY) : [];
    res.point = {
      canRun: unrec.length > 0,
      detail: unrec.length > 0 ? `初見:${unrec[0].label}` : '初見対象なし',
      important: unrec.length > 0 && !hasActiveGoal
    };

    // 3. interact（#3 ルール習得済かつ土・宝石0の交換所は🟡にしない）
    let canInteract = false;
    let interactDetail = '対象なし';
    let interactImp = false;
    if (carrying) {
      canInteract = Boolean(insideBld && insideBld.id === 'storage');
      interactDetail = canInteract ? '保管庫確認・ルール調査可' : '空箱運搬中は不可';
      interactImp = Boolean(canInteract && !ruleLearned);
    } else if (insideBld) {
      canInteract = true;
      interactDetail = !ruleLearned ? `${formatBldLabel(insideBld, true, false)}ルール習得可` : `${formatBldLabel(insideBld, true, false)}室内操作可`;
      if (!ruleLearned) {
        interactImp = true;
      } else if (insideBld.id === 'exchange') {
        const hasTradeMat = countBagItem('soil') > 0
          || countBagItem('gem') > 0
          || (AE.state.exchangeSoilDeposited || 0) >= (insideBld.needSoil || 5);
        interactImp = hasTradeMat;
      } else if (insideBld.id === 'storage') {
        interactImp = stTotal > 0;
      }
    } else if (!inWater) {
      const adjNature8 = (typeof VW.findAdjacentNatureObjects8 === 'function')
        ? VW.findAdjacentNatureObjects8(pos.x, pos.y, pos.z)
        : [];
      if (adjChests8.length > 0) {
        canInteract = true;
        interactDetail = `${formatChestCodeTag(adjChests8[0], true)}開閉・確認可`;
        interactImp = !adjChests8[0].opened;
      } else if (adjNature8.length > 0) {
        const nat0 = adjNature8[0];
        const nat0Spec = (typeof VW.getNatureSpec === 'function') ? (VW.getNatureSpec(nat0) || {}) : {};
        const isEmptyFruitTree = Boolean(nat0Spec.harvest && Math.max(0, Math.floor(Number(nat0.stockCount) || 0)) <= 0);
        const isReachFailedNoTool = isNatureReachFailedKnownWithoutTool(nat0, nat0Spec);
        const isHotSpringObj = Boolean(nat0.typeId === 'hot_spring' || nat0Spec.hotSpring);
        const isHotSpringDoneToday = isHotSpringObj && isHotSpringUsedToday(nat0);
        const isSurvivalDanger = (curHealth < 30 || curThirst < 30 || curHunger < 30);
        canInteract = true;
        interactDetail = isEmptyFruitTree
          ? `${VW.formatNatureLabel(nat0, true)}の確認可（いまは実なし）`
          : (isReachFailedNoTool
            ? `${VW.formatNatureLabel(nat0, true)}の確認可（そのままでは届かなかった）`
            : (isHotSpringObj
              ? (isHotSpringDoneToday
                ? `${VW.formatNatureLabel(nat0, true)}の確認可（本日は温まり済）`
                : `${VW.formatNatureLabel(nat0, true)}を調べられる`)
              : `${VW.formatNatureLabel(nat0, true)}の観察・採取可`));
        interactImp = !isEmptyFruitTree && !isReachFailedNoTool && !isHotSpringDoneToday && !(isHotSpringObj && isSurvivalDanger);
      } else if (canFishAtPos(pos)) {
        canInteract = true;
        interactDetail = '海辺で魚釣り可';
        interactImp = true;
      } else if (nearSpring) {
        canInteract = true;
        interactDetail = countBagItem('empty_water_bottle') > 0 ? '湧き水で空ボトル補充可' : '湧き水利用可';
        interactImp = countBagItem('empty_water_bottle') > 0;
      } else if (nearSign) {
        canInteract = true;
        interactDetail = '木の板を読む可';
        interactImp = true;
      } else if (canRepelNearbyHostile(pos)) {
        const hEnt0 = findNearbyHostileEntities(pos)[0];
        const hLbl = (hEnt0 && typeof VW.formatEntityLabel === 'function') ? VW.formatEntityLabel(hEnt0, true) : 'かげの生き物';
        canInteract = true;
        interactDetail = `${hLbl}を追い払える`;
        interactImp = false;
      } else if (canInteractWithNearbyEntity(pos)) {
        const ent0 = findNearbyInteractableEntities(pos)[0];
        const eLbl = (ent0 && typeof VW.formatEntityLabel === 'function') ? VW.formatEntityLabel(ent0, true) : 'いきもの';
        canInteract = true;
        interactDetail = `${eLbl}と話せる・なでられる`;
        interactImp = false;
      } else if (canSearchBeachHere(pos)) {
        canInteract = true;
        interactDetail = '海辺の波打ち際を調べられる';
        interactImp = false;
      } else if (canGatherGrassHere(pos)) {
        canInteract = true;
        interactDetail = '足元の地面を調べられる';
        interactImp = false;
      } else {
        const hasEquipInBag = (AE.state && Array.isArray(AE.state.bag))
          ? AE.state.bag.some(s => isEquipmentBagEntry(s) && Number(s.count) > 0)
          : false;
        const eqNow = ensureEquipmentState();
        const hasEquippedAny = EQUIPMENT_SLOT_KEYS.some(k => Boolean(eqNow && eqNow[k]));
        const hasDeconstructStruct = findDeconstructableAdjacentStructures(pos, false).length > 0;
        const hasDeconstructTool = findDeconstructableBagTools(false).length > 0;
        if (hasEquipInBag || hasEquippedAny) {
          canInteract = true;
          interactDetail = hasEquipInBag ? '持ち物の装備を身につけられる' : '身につけている装備を外せる';
          interactImp = false;
        } else if (hasDeconstructStruct || hasDeconstructTool) {
          canInteract = true;
          interactDetail = hasDeconstructStruct ? '隣接建築の分解可' : '持ち物道具の分解可';
          interactImp = false;
        }
      }
    }
    res.interact = { canRun: canInteract, detail: interactDetail, important: interactImp };

    // 4. dig
    let canDig = false;
    if (!insideBld && !carrying) {
      if (canDigSoilInDirection(pos, 0, 0, 1)) {
        canDig = true;
      } else {
        for (let i = 0; i < HORIZ_WORLD_DIRS_8.length; i++) {
          const d = HORIZ_WORLD_DIRS_8[i];
          if (canDigSoilInDirection(pos, d.dx, d.dz, 0)
              || canDigSoilInDirection(pos, d.dx, d.dz, 1)
              || canDigSoilInDirection(pos, d.dx, d.dz, -1)) {
            canDig = true;
            break;
          }
        }
      }
    }
    res.dig = { canRun: canDig, detail: canDig ? '周囲・斜め上下に掘れる土あり' : '掘れる土なし/不可', important: false };

    // 5. place
    let canPlace = false;
    let placeDetail = '不可';
    let placeImp = false;
    const emptyGroundRel = (!inWater && !insideBld) ? findFirstEmptyGroundRelDir(pos, rotY, stats) : '';
    const storableCount = Object.keys(bagMap).filter(id => bagMap[id] > 0 && hasTag(id, '保管できる')).length;
    const placeableId = findFirstBagItemByTag('積める') || findFirstBagItemByTag('置ける');
    if (carrying) {
      if (insideBld && insideBld.id === 'storage' && ruleLearned) {
        canPlace = true;
        placeDetail = '空の宝箱を保管庫へ預け可';
        placeImp = true;
      } else if (!insideBld && !inWater && emptyGroundRel) {
        canPlace = true;
        placeDetail = `${emptyGroundRel}の空き地へ下ろす可`;
        placeImp = true;
      }
    } else if (insideBld && insideBld.id === 'storage' && ruleLearned) {
      canPlace = storableCount > 0;
      placeDetail = canPlace ? '持ち物を保管庫へ預け可' : '預ける持ち物なし';
    } else if (!insideBld && !inWater) {
      const hasOpenChest = adjChests8.some(c => c && c.opened);
      if (hasOpenChest && storableCount > 0) {
        canPlace = true;
        placeDetail = '開いた宝箱へ収納または空き地設置可';
      } else if (placeableId && emptyGroundRel) {
        canPlace = true;
        placeDetail = `${emptyGroundRel}の空き地へ設置可`;
      }
    }
    res.place = { canRun: canPlace, detail: placeDetail, important: placeImp };

    // 6. pickup
    let canPickup = false;
    let pickupDetail = '対象なし';
    let pickupImp = false;
    if (!inWater && !carrying) {
      if (insideBld && insideBld.id === 'storage' && ruleLearned) {
        canPickup = stTotal > 0;
        pickupDetail = canPickup ? `保管庫から取出可(${getStorageSummaryJa(false)})` : '保管庫が空';
      } else if (!insideBld) {
        const hasOpenLootChest = adjChests8.some(c => c && c.opened && getChestLootList(c).length > 0);
        const hasEmptyChest = adjChests8.some(c => c && getChestLootList(c).length === 0);
        const hasNearDrop = (VW.items || []).some(it =>
          it && it.count > 0 && hasTag(it.id, '持てる')
          && getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1
          && Math.abs(it.y - pos.y) <= stats.hRank + 1
          && canAddBagItem(it.id, 1)
        );
        let hasLooseSoil = false;
        if (canAddBagItem('soil', 1)) {
          for (let ox = -1; ox <= 1 && !hasLooseSoil; ox++) {
            for (let oz = -1; oz <= 1 && !hasLooseSoil; oz++) {
              const tx = pos.x + ox, tz = pos.z + oz;
              if (!VW.isLandXZ(tx, tz)) continue;
              for (let y = pos.y + 2; y >= pos.y - 1; y--) {
                if (VW.isLooseSoil(tx, y, tz) && !VW.isSolid(tx, y + 1, tz)) { hasLooseSoil = true; break; }
              }
            }
          }
        }
        if (hasOpenLootChest) { canPickup = true; pickupDetail = '開いた宝箱から取出可'; pickupImp = true; }
        else if (hasNearDrop) { canPickup = true; pickupDetail = '周囲の落ち物を拾う可'; pickupImp = true; }
        else if (hasEmptyChest) { canPickup = true; pickupDetail = '空の宝箱を抱える可'; }
        else if (hasLooseSoil) { canPickup = true; pickupDetail = '崩れた土を拾う可'; }
      }
    }
    res.pickup = { canRun: canPickup, detail: pickupDetail, important: pickupImp };

    // 7. eat（#1 満タン時は非表示／果実・魚は5ゲージいずれか100未満なら可 / #5 交換所・保管庫は不可）
    const bagEdible = (!carrying && !isUtilityIndoor) ? findFirstConsumableEdibleInBag(lifeNow) : '';
    const dropEdible = (!carrying && !insideBld && !inWater)
      ? (VW.items || []).find(it => it && it.count > 0 && hasTag(it.id, '食べられる')
          && canEatItemWithGauges(it.id, lifeNow)
          && getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1
          && Math.abs(it.y - pos.y) <= stats.hRank + 1)
      : null;
    const canEat = Boolean(!isUtilityIndoor && (bagEdible || dropEdible));
    const eatItemId = bagEdible || (dropEdible ? dropEdible.id : '');
    const eatFullFood = eatItemId && isFullGaugeFoodItem(eatItemId);
    res.eat = {
      canRun: canEat,
      detail: canEat
        ? `${formatItemName(eatItemId, false)}を食べる(0T)`
        : (isUtilityIndoor ? '施設内不可' : (findFirstBagItemByTag('食べられる') ? 'ゲージ満タンのため非表示' : '食べ物なし')),
      important: canEat && (curHunger < 30 || (eatFullFood && (curHealth < 30 || curThirst < 30)))
    };

    // 8. drink（#1 水分100は非表示 / #5 交換所・保管庫は不可）
    const hasWaterBag = (!carrying && !isUtilityIndoor) && countBagItem('water_bottle') > 0;
    const dropWater = (!carrying && !insideBld && !inWater)
      ? (VW.items || []).find(it => it && it.count > 0 && it.id === 'water_bottle'
          && getStepDistXZ(pos.x, pos.z, stats.wRank, it.x, it.z, 1) <= 1
          && Math.abs(it.y - pos.y) <= stats.hRank + 1)
      : null;
    const canDrink = Boolean(!carrying && !isUtilityIndoor && curThirst < 100 && (hasWaterBag || nearSpring || dropWater));
    res.drink = {
      canRun: canDrink,
      detail: canDrink
        ? (nearSpring && !hasWaterBag ? '湧き水を飲む' : '水ボトルを飲む(0T)')
        : (isUtilityIndoor ? '施設内不可' : (curThirst >= 100 ? '水分100のため非表示' : '飲める水なし')),
      important: canDrink && curThirst < 30
    };

    // 9. posture
    res.posture = {
      canRun: !inWater,
      detail: !inWater ? '観察・姿勢変更可' : '水中は不可',
      important: false
    };

    // 10. throw
    const throwableId = (!insideBld && !carrying) ? findFirstBagItemByTag('投げられる') : '';
    let canThrow = false;
    if (throwableId) {
      canThrow = HORIZ_WORLD_DIRS_8.some(d => {
        const tx = pos.x + d.dx, tz = pos.z + d.dz;
        return (VW.isSeaXZ(tx, tz)) || (VW.isLandXZ(tx, tz) && !VW.isSolid(tx, pos.y, tz));
      });
    }
    res.throw = { canRun: canThrow, detail: canThrow ? `${formatItemName(throwableId, false)}等を投げる可` : '不可/対象なし', important: false };

    // 11. push
    let canPush = false;
    if (!insideBld && !carrying && !inWater) {
      canPush = HORIZ_WORLD_DIRS_8.some(d => {
        const px = pos.x + d.dx, pz = pos.z + d.dz;
        return VW.isLooseSoil(px, pos.y, pz) || VW.isLooseSoil(px, pos.y + 1, pz);
      });
    }
    res.push = { canRun: canPush, detail: canPush ? '隣の積土を押す可' : '押せる積土なし', important: false };

    // 12. play（#5 交換所・保管庫は不可）
    const canPlay = Boolean(!carrying && !isUtilityIndoor);
    res.play = {
      canRun: canPlay,
      detail: canPlay ? '遊ぶ可(充実+1)' : (isUtilityIndoor ? '施設内不可' : '空箱運搬中は不可'),
      important: false
    };

    // 13. rest（#5 交換所・保管庫は不可・空中不可）
    const canRestGrounded = isGroundedForRest(pos, insideBld);
    const canRest = Boolean(!inWater && !carrying && !isUtilityIndoor && canRestGrounded && (nearSpring || countBagItem('water_bottle') > 0));
    res.rest = {
      canRun: canRest,
      detail: canRest
        ? (nearSpring ? '湧き水そばで休憩可' : '水ボトル1本で休憩可')
        : (!canRestGrounded ? '空中は不可' : (isUtilityIndoor ? '施設内不可' : (isLegacyFacilitiesEnabled() ? '水ボトル/湧き水なし' : '湧き水なし'))),
      important: false
    };

    // 14. sleep（睡眠Tier共通表：屋外Tier1 / 建築物そばTier2〜4 / 施設ON時の家Tier5）
    const slAuditCtx = getSleepContext();
    const slAuditTier = resolveSleepTier(slAuditCtx);
    const canSleepNow = Boolean(slAuditTier);
    const stAuditSleep = slAuditCtx && slAuditCtx.nearbySleepStructure;
    res.sleep = {
      canRun: canSleepNow,
      detail: canSleepNow
        ? (slAuditTier.tier === 5
          ? '自分の家で5T(+50)/10T(+100)睡眠可'
          : (stAuditSleep ? `${stAuditSleep.name}のそばで${slAuditTier.turns}T睡眠可` : `その場で${slAuditTier.turns}T睡眠可`))
        : (isLegacyFacilitiesEnabled() ? '水中・空中・運搬中・家以外の建物内は不可' : (slAuditCtx.inWater ? '水中では不可' : '足場がないため不可')),
      important: canSleepNow && curHealth < 30
    };

    // 15. craft（単一関数 canCraftNow で露出・選択肢・監査・実行を一致させる）
    const craftReady = canCraftNow();
    const craftMatCount = countCraftMaterialsInBag();
    const craftRepairReady = hasRepairableCraftPairInBag();
    res.craft = {
      canRun: craftReady,
      detail: craftReady
        ? (hasValidCraftCombinationInBag()
          ? `素材${craftMatCount}個で工作可`
          : (craftRepairReady ? '傷んだ道具・装備の修繕可' : `素材${craftMatCount}個で工作可`))
        : (!canCraftInCurrentPlace() ? '現在の場所・状態では不可' : '有効な素材組み合わせなし'),
      important: false
    };

    // 16. build（単一関数 canBuildNow で露出・選択肢・監査・実行を一致させる）
    const buildReady = canBuildNow();
    const buildMatCount = countBuildMaterialsInBag();
    const buildCanStart = canStartNewBuildNow();
    const buildCanUpgrade = canUpgradeNearbyBuildNow();
    const curStructCount = (VW && typeof VW.getStructures === 'function') ? VW.getStructures().length : 0;
    const inProgCount = countInProgressStructures();
    res.build = {
      canRun: buildReady,
      detail: buildReady
        ? (buildCanUpgrade && buildCanStart
          ? `素材${buildMatCount}個で新規建築・修繕/追加投入可`
          : (buildCanUpgrade ? `素材${buildMatCount}個で隣接建築の修繕/追加投入可` : `素材${buildMatCount}個で新規建築可`))
        : (!canBuildInCurrentPlace()
          ? '現在の場所・状態では不可'
          : (buildMatCount < 1
            ? '建築用素材なし(0/1個)'
            : (curStructCount >= BUILD_MAX_STRUCTURES
              ? '総数上限到達・隣に修繕/強化対象なし'
              : (inProgCount >= BUILD_MAX_IN_PROGRESS
                ? '未完成上限到達・隣に修繕/強化対象なし'
                : '隣に空き地や修繕/強化対象なし')))),
      important: false
    };

    return res;
  }

  function extractOptionCommands(optionSets) {
    const out = [];
    const validIds = new Set(COMMAND_AUDIT_META.map(m => m.id));
    (optionSets || []).forEach(set => {
      if (!set || !Array.isArray(set.options)) return;
      set.options.forEach(optText => {
        const txt = String(optText || '');
        const isDeferredNote = txt.includes('※保管庫内') || txt.includes('※交換所内');
        const m = txt.match(/\(([a-z_]+)(?:\/([a-z_]+))?(?:\s|\/|\)|$)/i);
        if (!m) return;
        [m[1], m[2]].filter(Boolean).forEach(rawAct => {
          const act = String(rawAct).toLowerCase();
          if (!validIds.has(act)) return;
          const tMatch = txt.match(/target:([^\/\)\s※]+)/);
          out.push({
            action: act,
            targetHint: tMatch ? tMatch[1].trim() : '',
            isDeferredNote,
            text: txt,
            subject: set.subject || ''
          });
        });
      });
    });
    return out;
  }

  function getCommandAuditData() {
    const SYS = window.AI_SYS;
    const VW = window.VoxelWorld;
    const pos = getRobotPos();
    const stats = getBodyStats();
    const insideBld = (!AE.state.inWater && VW) ? VW.getBuildingAt(pos.x, pos.y, pos.z) : null;
    const promptText = (SYS && SYS.input && typeof SYS.input.buildUserPrompt === 'function')
      ? SYS.input.buildUserPrompt() : '';
    const exposedIds = (SYS && SYS.input && typeof SYS.input.getExposedActionIds === 'function')
      ? SYS.input.getExposedActionIds(promptText) : [];
    const exposedSet = new Set(exposedIds);
    const physMap = evaluatePhysicalActionAvailability();
    const optionSets = getContextualOptionSets();
    const optionCmds = extractOptionCommands(optionSets);
    const optionActSet = new Set(optionCmds.filter(o => !o.isDeferredNote).map(o => o.action));

    const conflictByAction = {};
    optionCmds.forEach(oc => {
      if (oc.isDeferredNote) return;
      const phys = physMap[oc.action];
      if (phys && !phys.canRun) {
        if (!conflictByAction[oc.action]) conflictByAction[oc.action] = [];
        conflictByAction[oc.action].push(`選択肢にあるが物理不可(${phys.detail}): ${oc.text.slice(0, 42)}`);
      } else if (!exposedSet.has(oc.action)) {
        if (!conflictByAction[oc.action]) conflictByAction[oc.action] = [];
        conflictByAction[oc.action].push(`選択肢にあるが使えるactionから欠落: ${oc.text.slice(0, 42)}`);
      }
      if (oc.action === 'move' && insideBld && insideBld.id === 'balloon' && oc.targetHint
          && oc.targetHint !== 'なし' && !isExitVehicleIntent(oc.targetHint)) {
        const isGrounded = !VW.inBounds(pos.x, pos.y - 1, pos.z) || VW.isSolid(pos.x, pos.y - 1, pos.z);
        const gObj = resolveMoveTargetGoal(oc.targetHint, pos, stats);
        const gCoord = getGoalBodyCoord(gObj);
        if (isGrounded && gCoord) {
          const dXZ = Math.max(Math.abs(gCoord.x - pos.x), Math.abs(gCoord.z - pos.z));
          if (dXZ <= 3 && Math.abs(pos.y - gCoord.y) <= 1) {
            if (!conflictByAction.move) conflictByAction.move = [];
            conflictByAction.move.push(`気球限界位置(距${dXZ})の${oc.targetHint}へ飛行案内あり`);
          }
        }
      }
    });

    const items = [];
    let greenCount = 0, yellowCount = 0, redCount = 0;

    COMMAND_AUDIT_META.forEach(meta => {
      const phys = physMap[meta.id] || { canRun: false, detail: '', important: false };
      const inApi = exposedSet.has(meta.id);
      const inOpts = optionActSet.has(meta.id);
      const conflicts = conflictByAction[meta.id] || [];

      if (phys.canRun) {
        let status = 'green';
        let reason = `正常（物理OK・API露出済 / ${phys.detail}）`;
        if (!inApi) {
          status = 'red';
          reason = `🔴 物理実行可(${phys.detail})だが ai_input.js の使えるactionに未露出でAPIが使えない`;
        } else if (conflicts.length > 0) {
          status = 'red';
          reason = `🔴 選択肢との矛盾あり：${conflicts[0]}`;
        } else if (phys.important && !inOpts) {
          status = 'yellow';
          reason = `🟡 実行可(${phys.detail})だが現在の[選択肢]に出ておらずAIが見落としやすい`;
        }
        if (status === 'green') greenCount++;
        else if (status === 'yellow') yellowCount++;
        else redCount++;

        items.push({
          id: meta.id,
          label: meta.label,
          status,
          physCanRun: true,
          inApi,
          inOpts,
          detail: phys.detail,
          reason
        });
      } else if (conflicts.length > 0) {
        redCount++;
        items.push({
          id: meta.id,
          label: meta.label,
          status: 'red',
          physCanRun: false,
          inApi,
          inOpts: true,
          detail: phys.detail,
          reason: `🔴 ${conflicts[0]}`
        });
      }
    });

    const order = { red: 0, yellow: 1, green: 2 };
    items.sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9));

    return {
      timestamp: Date.now(),
      counts: { green: greenCount, yellow: yellowCount, red: redCount, total: items.length },
      items,
      exposedIds,
      optionSets
    };
  }

  function buildCommandAuditCopyText() {
    const SYS = window.AI_SYS;
    const audit = getCommandAuditData();
    const pos = getRobotPos();
    const rotY = snapRotTo8Dir((typeof ROBOT !== 'undefined' && ROBOT && Number.isFinite(ROBOT.rotY)) ? ROBOT.rotY : Math.PI);
    const posture = (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.posture) || 'stand';
    const insideId = AE.state.insideBuildingId || '屋外';
    const carrying = AE.state.carriedChest ? formatChestCodeTag(AE.state.carriedChest, true) : 'なし';
    const goalTxt = AE.state.currentGoalTarget
      ? `${AE.state.currentGoal || ''} (target:${AE.state.currentGoalTarget})`
      : '未定';
    const lifeNow = (typeof life !== 'undefined' && life) ? life : {};
    const gaugesStr = `体力:${lifeNow.health ?? '-'} 水分:${lifeNow.thirst ?? '-'} 満腹度:${lifeNow.hunger ?? '-'} 元気:${lifeNow.energy ?? '-'} 充実:${lifeNow.fulfillment ?? '-'}`;
    const bagMap = getBagCountsMap();
    const bagStr = Object.keys(bagMap).length
      ? Object.keys(bagMap).map(k => `${formatItemName(k, true)}×${bagMap[k]}`).join(', ')
      : 'なし';
    const learnedList = getLearnedRulesList().items.map(x => x.label).join(' / ') || 'なし';

    const promptText = (SYS && SYS.input && typeof SYS.input.buildUserPrompt === 'function')
      ? SYS.input.buildUserPrompt() : '';
    const systemText = (SYS && SYS.input && typeof SYS.input.buildSystemPrompt === 'function')
      ? SYS.input.buildSystemPrompt(promptText) : '';
    const usableLine = (systemText.split('\n').find(l => l.startsWith('使えるaction:')) || '(未取得)');

    const iconMap = { green: '🟢', yellow: '🟡', red: '🔴' };
    const itemLines = audit.items.map(it =>
      `${iconMap[it.status] || '⚪'} ${it.id} | 物理:${it.physCanRun ? '可' : '不可'} / API:${it.inApi ? 'あり' : '欠落'} / 選択肢:${it.inOpts ? 'あり' : 'なし'} | ${it.reason}`
    );

    const optLines = [];
    (audit.optionSets || []).forEach(s => {
      if (!s || !s.subject) return;
      optLines.push(`・${s.subject}: ${(s.options || []).join(' / ')}`);
    });

    const out = [
      '=== 【1ターン実行可能コマンド監査レポート】 ===',
      `集計: 🟢正常:${audit.counts.green} / 🟡注意:${audit.counts.yellow} / 🔴バグ:${audit.counts.red} (表示計:${audit.counts.total})`,
      `座標/状態: (${pos.x}, y:${pos.y}, ${pos.z}) / rotY:${rotY.toFixed(2)} / 姿勢:${posture} / 場所:${insideId} / 水中:${AE.state.inWater ? 'はい' : 'いいえ'} / 空箱運搬:${carrying}`,
      `目標: ${goalTxt}`,
      `ゲージ: ${gaugesStr}`,
      `持ち物: ${bagStr} / 保管庫:${getStorageSummaryJa(false)}`,
      `習得済設備: ${learnedList}`,
      '',
      '--- [コマンド別 3色判定] ---',
      ...(itemLines.length ? itemLines : ['(実行可能コマンドなし)']),
      '',
      '--- [API送信: 使えるaction] ---',
      usableLine,
      '',
      '--- [API送信: 選択肢(5パターン)] ---',
      ...(optLines.length ? optLines : ['(選択肢なし)']),
      '============================================'
    ];
    return out.join('\n');
  }

  // ==========================================================================
  // 【Step 10-C1：人間UI専用・単一窓口詳細ViewModel（ネタバレゼロ・読み取り専用）】
  // ※ ai_input.js からは一切参照しない。回復量・耐久・歩数上限・成長段階等は
  //    既存テーブル／単一窓口から動的参照し、生数値の手書きハードコードを防ぐ。
  // ==========================================================================
  const DETAIL_TOOL_TAG_LABELS = Object.freeze({
    [TOOL_TAGS.REACH]: '高所採取',
    [TOOL_TAGS.FISH]:  '海釣り',
    [TOOL_TAGS.CUT]:   '切断',
    [TOOL_TAGS.SMASH]: '粉砕',
    [TOOL_TAGS.DIG]:   '掘削',
    [TOOL_TAGS.SCOOP]: 'すくう'
  });
  const DETAIL_WEAR_PROTECTION_LABELS = Object.freeze({
    rain: '雨よけ',
    cold: '防寒',
    heat: '日よけ',
    wind: '風よけ'
  });
  const DETAIL_STRUCTURE_TYPE_LABELS = Object.freeze({
    bed: '寝床',
    shelter: '囲い',
    hut: '小屋',
    step: '足場',
    marker: '目印'
  });
  const DETAIL_ACCESS_MODE_LABELS = Object.freeze({
    walk: '歩いて行ける',
    flight: '空を飛んで行く',
    boat: '船で行く'
  });

  function getItemDetailViewModel(itemOrId) {
    if (!itemOrId) return null;
    const isObj = (typeof itemOrId === 'object');
    // 図鑑エントリ（sourceId 持ち）と持ち物スロット・文字列IDを統一正規化
    const rawId = isObj
      ? String(itemOrId.id || itemOrId.sourceId || '').trim()
      : String(itemOrId || '').trim();
    if (!rawId) return null;

    const craftedRec = resolveCraftedRecord(isObj ? itemOrId : rawId)
      || findCraftedItemRecord(rawId)
      || null;
    const merged = isObj ? Object.assign({}, craftedRec || {}, itemOrId, { id: rawId }) : (craftedRec ? Object.assign({}, craftedRec, { id: rawId }) : null);

    const isDexEntry = Boolean(isObj && !itemOrId.id && itemOrId.sourceId && itemOrId.category);
    const isCrafted = Boolean(
      (merged && (merged.isCrafted || merged.crafted || merged.craftKind))
      || craftedRec
      || /^craft_\d+$/i.test(rawId)
      || (isDexEntry && (itemOrId.category === 'tool' || itemOrId.category === 'food'))
    );
    let craftKind = null;
    if (isCrafted) {
      if ((merged && merged.craftKind === 'food') || (isDexEntry && itemOrId.category === 'food')) {
        craftKind = 'food';
      } else {
        craftKind = 'tool';
      }
    }

    const rawEquipSlot = merged && typeof merged.equipSlot === 'string'
      ? merged.equipSlot.trim().toLowerCase()
      : '';
    const equipSlot = (rawEquipSlot && EQUIPMENT_SLOTS[rawEquipSlot]) ? rawEquipSlot : null;
    const equipSlotLabel = equipSlot ? EQUIPMENT_SLOTS[equipSlot].label : '';

    // 名前解決（動的クラフト名 → 固定アイテム名）
    const name = (merged && merged.name && String(merged.name).trim())
      ? String(merged.name).trim()
      : formatItemName(rawId, merged || undefined);

    // 回復スペック（単一窓口 resolveFoodRecoverySpec / CONST.WATER_BOTTLE_RECOVERY から動的取得）
    let recovery = null;
    const foodSpec = resolveFoodRecoverySpec(merged || rawId);
    if (foodSpec && Number.isFinite(foodSpec.amount) && foodSpec.amount > 0) {
      recovery = {
        fullGauge: Boolean(foodSpec.fullGauge),
        tier: Number.isFinite(foodSpec.tier) ? foodSpec.tier : 0,
        amount: foodSpec.amount,
        targetLabel: foodSpec.fullGauge ? '5ゲージ各' : '空腹'
      };
    } else if (rawId === 'water_bottle') {
      recovery = {
        fullGauge: false,
        tier: 0,
        amount: CONST.WATER_BOTTLE_RECOVERY,
        targetLabel: '水分'
      };
    }

    // 移動装備スペック（MOVE_TIER_TABLE 単一参照）
    let mobility = null;
    if (equipSlot === 'mobility') {
      const rawMt = Number(merged && merged.moveTier);
      const tier = (Number.isInteger(rawMt) && MOVE_TIER_TABLE[rawMt]) ? rawMt : 2;
      const spec = MOVE_TIER_TABLE[tier] || MOVE_TIER_TABLE[2];
      mobility = {
        tier: spec.tier,
        maxStep: spec.maxStep,
        label: spec.label
      };
    }

    // 防具・衣服（wear）スペック（WEAR_PROTECTION_KEYS / WEAR_USES_PER_DURABILITY 単一参照）
    let wear = null;
    if (equipSlot === 'wear') {
      const rawWt = Number(merged && merged.wearTier);
      const tier = (Number.isInteger(rawWt) && rawWt >= 1 && rawWt <= 5) ? rawWt : 2;
      const protections = normalizeWearProtections(merged && merged.wearProtections);
      const effectiveProtections = protections.length ? protections : ['cold', 'rain'];
      const useCount = getRecordedWearUseCount(rawId, merged && merged.wearUseCount);
      wear = {
        tier,
        protections: effectiveProtections,
        protectionLabels: effectiveProtections.map(k => DETAIL_WEAR_PROTECTION_LABELS[k] || k),
        usesPerDurability: WEAR_USES_PER_DURABILITY,
        useCount
      };
    }

    // 道具タグ（getItemToolTags 単一参照）
    const toolTags = (craftKind === 'food' || equipSlot)
      ? []
      : getItemToolTags(merged || rawId).slice();
    const toolTagLabels = toolTags.map(t => DETAIL_TOOL_TAG_LABELS[t] || t);

    // 耐久ポリシー＆現在状態（getItemDurabilityPolicy / getItemDurabilityState 単一参照）
    const policyTarget = merged
      ? Object.assign({}, merged, { isCrafted, craftKind, equipSlot })
      : rawId;
    const policy = getItemDurabilityPolicy(policyTarget);
    let durability = {
      hasDurability: Boolean(policy && policy.hasDurability),
      infinite: Boolean(!policy || policy.infinite),
      current: null,
      max: null,
      conditionTier: null,
      conditionLabel: (!policy || policy.infinite) ? '壊れない' : null,
      isBroken: false,
      usesPerDurability: equipSlot === 'wear' ? WEAR_USES_PER_DURABILITY : null
    };
    if (policy && policy.hasDurability) {
      const dState = getItemDurabilityState(merged || { durability: policy.maxDurability });
      durability = {
        hasDurability: true,
        infinite: false,
        current: dState.durability,
        max: policy.maxDurability,
        conditionTier: dState.conditionTier,
        conditionLabel: dState.label,
        isBroken: Boolean(dState.isBroken),
        usesPerDurability: equipSlot === 'wear' ? WEAR_USES_PER_DURABILITY : null
      };
    }

    // 消費期限日数（getItemExpiryDays 単一参照）
    const rawExpiry = getItemExpiryDays(merged || rawId);
    const expiryDays = (Number.isFinite(rawExpiry) && rawExpiry > 0) ? Math.floor(rawExpiry) : null;

    // 分類決定
    let category = 'item';
    let categoryLabel = 'アイテム';
    if (equipSlot === 'mobility') {
      category = 'mobility';
      categoryLabel = '移動装備';
    } else if (equipSlot === 'wear') {
      category = 'wear';
      categoryLabel = '防具・衣服';
    } else if (craftKind === 'food' || (recovery && recovery.targetLabel !== '水分')) {
      category = 'food';
      categoryLabel = isCrafted ? '手作り料理' : '食料';
    } else if (rawId === 'water_bottle') {
      category = 'drink';
      categoryLabel = '飲み物';
    } else if (craftKind === 'tool' || toolTags.length > 0 || rawId === 'fishing_rod') {
      category = 'tool';
      categoryLabel = isCrafted ? '手作り道具' : '道具';
    } else if (CRAFT_MATERIAL_PROPS[rawId]) {
      category = 'material';
      categoryLabel = '素材';
    }

    const materials = Array.isArray(merged && merged.materials) ? merged.materials.slice() : [];
    const baseTags = isCrafted
      ? (craftKind === 'food' ? CRAFTED_FOOD_BASE_TAGS.slice() : CRAFTED_TOOL_BASE_TAGS.slice())
      : (Array.isArray(ITEM_TAGS[rawId]) ? ITEM_TAGS[rawId].slice() : []);
    const materialProps = Array.isArray(CRAFT_MATERIAL_PROPS[rawId]) ? CRAFT_MATERIAL_PROPS[rawId].slice() : [];

    return {
      kind: 'item',
      id: rawId,
      name,
      category,
      categoryLabel,
      isCrafted,
      craftKind,
      equipSlot,
      equipSlotLabel,
      icon: equipSlot ? getEquipSlotIcon(equipSlot) : null,
      intent: (merged && typeof merged.intent === 'string') ? merged.intent : '',
      color: (merged && merged.design && merged.design.color) || (merged && merged.color) || null,
      shape: (merged && merged.design && merged.design.shape) || (merged && merged.shape) || null,
      toolTags,
      toolTagLabels,
      durability,
      mobility,
      wear,
      recovery,
      expiryDays,
      materials,
      tags: baseTags,
      materialProps,
      count: (isObj && Number.isFinite(Number(itemOrId.count))) ? Math.max(0, Math.floor(Number(itemOrId.count))) : null
    };
  }

  function getStructureDetailViewModel(structOrDexEntry) {
    if (!structOrDexEntry) return null;
    const VW = window.VoxelWorld;
    let src = null;
    let isFromDexOnly = false;

    if (typeof structOrDexEntry === 'string') {
      if (VW && typeof VW.findStructureByTarget === 'function') {
        src = VW.findStructureByTarget(structOrDexEntry);
      }
      if (!src) return null;
    } else if (typeof structOrDexEntry === 'object') {
      src = structOrDexEntry;
      // 図鑑エントリ（sourceId あり・x/z 座標なし）の場合は、同周回の現物があれば現物の最新耐久を参照
      if (src.category === 'build' && src.sourceId && src.x === undefined) {
        const live = (VW && typeof VW.findStructureByTarget === 'function')
          ? VW.findStructureByTarget(src.sourceId)
          : null;
        if (live) {
          src = Object.assign({}, src, live);
        } else {
          isFromDexOnly = true;
        }
      }
    } else {
      return null;
    }

    const rawType = String(src.structureType || src.type || 'marker').trim().toLowerCase();
    const structureType = BUILD_ALLOWED_STYLES.includes(rawType) ? rawType : 'marker';
    const rawPlanned = String(src.plannedType || structureType).trim().toLowerCase();
    const plannedType = BUILD_ALLOWED_STYLES.includes(rawPlanned) ? rawPlanned : structureType;
    const buildState = (String(src.buildState || '').trim().toLowerCase() === 'building') ? 'building' : 'built';
    const isBuilding = (buildState === 'building');

    const name = (src.name && String(src.name).trim())
      ? String(src.name).trim()
      : (BUILD_STYLE_DEFAULT_NAMES[structureType] || '建築物');

    const rawDurTier = Math.floor(Number(src.durabilityTier) || 1);
    const durabilityTier = isBuilding ? 0 : Math.max(1, Math.min(5, rawDurTier));
    const durSpec = (!isBuilding && STRUCTURE_DURABILITY_TABLE[durabilityTier])
      ? STRUCTURE_DURABILITY_TABLE[durabilityTier]
      : null;

    // 現物・図鑑共通で getStructureConditionState から状態・耐久を動的取得
    const cond = isBuilding
      ? { durability: 0, maxDurability: 0, conditionTier: 0, label: '建設中', isFunctional: false, isDarkened: false }
      : getStructureConditionState(Object.assign({}, src, {
          buildState: 'built',
          durabilityTier,
          maxDurability: Number.isFinite(Number(src.maxDurability)) && Number(src.maxDurability) > 0
            ? Math.floor(Number(src.maxDurability))
            : (durSpec ? durSpec.maxDurability : STRUCTURE_DURABILITY_TABLE[1].maxDurability)
        }));

    // 睡眠スペック（SLEEP_TIER_TABLE 単一参照）
    const rawSleepTier = Math.floor(Number(src.sleepTier) || 0);
    let sleep = null;
    if (!isBuilding && rawSleepTier >= 2 && SLEEP_TIER_TABLE[rawSleepTier]) {
      const sp = SLEEP_TIER_TABLE[rawSleepTier];
      sleep = {
        tier: sp.tier,
        turns: sp.turns,
        gainPerTurn: sp.gainPerTurn,
        totalGain: sp.turns * sp.gainPerTurn
      };
    }

    // 保護効果（getRain/Cold/Heat/WindShelterContext と同一条件：完成済み＆機能中＆shelter/hut）
    const hasShelterCover = Boolean(!isBuilding && cond.isFunctional && (structureType === 'shelter' || structureType === 'hut'));
    const protKeys = hasShelterCover ? ['rain', 'cold', 'heat', 'wind'] : [];
    const protections = {
      rain: hasShelterCover,
      cold: hasShelterCover,
      heat: hasShelterCover,
      wind: hasShelterCover,
      keys: protKeys,
      labels: protKeys.map(k => DETAIL_WEAR_PROTECTION_LABELS[k] || k)
    };

    const materials = Array.isArray(src.investedMaterials) && src.investedMaterials.length
      ? src.investedMaterials.slice()
      : (Array.isArray(src.materials) ? src.materials.slice() : []);

    return {
      kind: 'structure',
      id: String(src.id || src.sourceId || ''),
      code: String(src.code || ''),
      name,
      structureType,
      structureTypeLabel: DETAIL_STRUCTURE_TYPE_LABELS[structureType] || '目印',
      plannedType,
      plannedTypeLabel: DETAIL_STRUCTURE_TYPE_LABELS[plannedType] || '目印',
      buildState,
      buildStateLabel: isBuilding ? '建設中' : '完成',
      isFromDexOnly,
      durabilityTier,
      durability: {
        current: isBuilding ? 0 : cond.durability,
        max: isBuilding ? 0 : cond.maxDurability,
        conditionTier: cond.conditionTier,
        conditionLabel: cond.label,
        isFunctional: Boolean(cond.isFunctional),
        isDarkened: Boolean(cond.isDarkened)
      },
      sleep,
      protections,
      climbable: Boolean(!isBuilding && cond.isFunctional && (src.climbable || structureType === 'step')),
      materials,
      investedCount: materials.length,
      completeMinMaterials: BUILD_COMPLETE_MIN_MATERIALS,
      maxInvestedMaterials: BUILD_MAX_INVESTED_MATERIALS,
      intent: typeof src.intent === 'string' ? src.intent : '',
      color: (src.design && src.design.color) || src.color || null
    };
  }

  function getNatureDetailViewModel(natureObjOrTypeId, opts = null) {
    if (!natureObjOrTypeId) return null;
    const VW = window.VoxelWorld;
    if (!VW) return null;

    const allObjs = (typeof VW.getNatureObjects === 'function') ? VW.getNatureObjects().filter(Boolean) : [];
    let obj = null;
    let spec = null;

    if (typeof natureObjOrTypeId === 'object') {
      obj = natureObjOrTypeId;
      spec = (typeof VW.getNatureSpec === 'function') ? VW.getNatureSpec(obj) : null;
    } else {
      const q = String(natureObjOrTypeId || '').trim();
      const qLow = q.toLowerCase();
      const qUp = q.toUpperCase();
      obj = allObjs.find(o => o && (
        String(o.id || '').toLowerCase() === qLow
        || String(o.typeId || '').toLowerCase() === qLow
        || String(o.code || '').toUpperCase() === qUp
      )) || null;
      spec = (typeof VW.getNatureSpec === 'function')
        ? (VW.getNatureSpec(obj || qLow) || null)
        : null;
    }
    if (!spec) return null;

    const typeId = String((obj && obj.typeId) || spec.typeId || '').trim().toLowerCase();
    const id = String((obj && obj.id) || typeId);
    const code = String((obj && obj.code) || '');

    // getDiscoverySummary() と完全同一の発見判定
    const discovered = Boolean(
      (obj && isTargetRecognized(`nature:${obj.id}`))
      || isKindRecognized(`nature:${typeId}`)
    );

    // 未発見時はネタバレゼロで名前・効果・残実・周期を伏せた安全モデルを返却
    if (!discovered) {
      return {
        kind: 'nature',
        id,
        code,
        typeId,
        discovered: false,
        masked: true,
        name: '？？？',
        icon: '❓',
        category: '未発見',
        summaryText: 'まだ見つけていません',
        accessMode: null,
        accessModeLabel: '？？？',
        growth: null,
        harvest: null,
        effects: [],
        searchDrops: []
      };
    }

    const accessMode = (typeof VW.getNatureAccessMode === 'function')
      ? VW.getNatureAccessMode(obj || spec)
      : (spec.accessMode || 'walk');
    const accessModeLabel = DETAIL_ACCESS_MODE_LABELS[accessMode] || accessMode;

    // 植物育成段階（getPlantGrowthState 単一参照）
    const growthRaw = getPlantGrowthState(obj || { typeId }, opts);
    const growth = growthRaw ? {
      stage: growthRaw.stage,
      maxStage: 5,
      key: growthRaw.key,
      label: growthRaw.label
    } : null;

    // 果樹収穫スペック（NATURE_CATALOG.harvest ＋ GATHER_RULE_TABLE 単一参照）
    let harvest = null;
    if (spec.harvest) {
      const cal = getCurrentCalendarSafe();
      const month = (opts && Number.isFinite(Number(opts.month)))
        ? Math.max(1, Math.min(12, Math.floor(Number(opts.month))))
        : cal.month;
      const harv = spec.harvest;
      const boostMonths = Array.isArray(harv.boostMonths) ? harv.boostMonths.slice() : [];
      const inBoost = boostMonths.includes(month);
      const normalQty = Math.max(1, Math.floor(Number(harv.normalQty) || 1));
      const boostQty = Math.max(normalQty, Math.floor(Number(harv.boostQty) || normalQty));
      const maxStock = inBoost ? boostQty : normalQty;
      const stockCount = obj ? Math.max(0, Math.floor(Number(obj.stockCount) || 0)) : maxStock;
      const gatherRule = GATHER_RULE_TABLE[typeId] || null;
      const requiredTags = (gatherRule && Array.isArray(gatherRule.requiredTags))
        ? gatherRule.requiredTags.slice()
        : [];
      harvest = {
        itemId: harv.itemId,
        itemName: formatItemName(harv.itemId),
        stockCount,
        maxStock,
        normalQty,
        boostQty,
        boostMonths,
        inBoost,
        intervalDays: Math.max(1, Math.floor(Number(harv.normalIntervalDays) || 5)),
        requiredTags,
        requiredTagLabels: requiredTags.map(t => DETAIL_TOOL_TAG_LABELS[t] || t)
      };
    }

    // 周囲探索ドロップ一覧（NATURE_CATALOG.searchAround 単一参照）
    const searchDrops = [];
    if (spec.searchAround) {
      const sa = spec.searchAround;
      if (Array.isArray(sa.dropPool) && sa.dropPool.length) {
        sa.dropPool.forEach(d => {
          if (d && d.itemId) {
            searchDrops.push({ itemId: d.itemId, itemName: formatItemName(d.itemId) });
          }
        });
      } else if (sa.itemId) {
        searchDrops.push({ itemId: sa.itemId, itemName: formatItemName(sa.itemId) });
      }
      if (Array.isArray(sa.seasonalItemRules)) {
        sa.seasonalItemRules.forEach(sr => {
          if (sr && sr.itemId && !searchDrops.some(x => x.itemId === sr.itemId)) {
            searchDrops.push({ itemId: sr.itemId, itemName: formatItemName(sr.itemId), seasonal: true });
          }
        });
      }
    }

    // 効果一覧をカタログ定義から動的生成
    const effects = [];
    if (harvest) {
      const reqTxt = harvest.requiredTagLabels.length
        ? `（要：${harvest.requiredTagLabels.join('・')}道具）`
        : '（素手OK）';
      effects.push(`${harvest.itemName}を収穫できる${reqTxt}`);
    }
    if (spec.observe && spec.observe.recovery) {
      const eGain = Number(spec.observe.recovery.energy) || 0;
      const fGain = Number(spec.observe.recovery.fulfillment) || 0;
      const monthsTxt = Array.isArray(spec.observe.bloomMonths) && spec.observe.bloomMonths.length
        ? `${spec.observe.bloomMonths[0]}〜${spec.observe.bloomMonths[spec.observe.bloomMonths.length - 1]}月満開時：`
        : '';
      effects.push(`${monthsTxt}近くで眺めると元気+${eGain}・充実+${fGain}（1日1回）`);
    }
    if (spec.observe && spec.observe.dropItemId) {
      effects.push(`幹を調べると${formatItemName(spec.observe.dropItemId)}を取得（1日${spec.observe.dailyLimit || 1}回）`);
    }
    if (spec.hotSpring && spec.hotSpring.recovery) {
      const eGain = Number(spec.hotSpring.recovery.energy) || 0;
      const fGain = Number(spec.hotSpring.recovery.fulfillment) || 0;
      effects.push(`温まると元気+${eGain}・充実+${fGain}（1日${spec.hotSpring.dailyLimit || 1}回）／周囲8マスで防寒効果`);
    }
    if (searchDrops.length) {
      const dropNames = searchDrops.map(d => d.itemName).join('・');
      effects.push(`周囲を調べると${dropNames}が見つかることがある（1日${(spec.searchAround && spec.searchAround.dailyLimit) || 1}回）`);
    }
    if (spec.cutWood && spec.cutWood.itemId) {
      effects.push(`切断道具で${formatItemName(spec.cutWood.itemId)}を切り出せる（1日${spec.cutWood.dailyLimit || 1}回）`);
    }
    if (!effects.length && accessMode === 'flight') {
      effects.push('上空に浮かぶため、地上から見つけて観察できる');
    }

    return {
      kind: 'nature',
      id,
      code,
      typeId,
      discovered: true,
      masked: false,
      name: spec.name,
      icon: spec.icon || '🌿',
      category: spec.category || '自然',
      summaryText: effects[0] || `${spec.name}（${accessModeLabel}）`,
      accessMode,
      accessModeLabel,
      growth,
      harvest,
      effects,
      searchDrops
    };
  }

  // Step 11-2：人間UI専用 住人・生き物詳細ViewModel（未発見時は完全伏せ表示・ai_input.js非参照）
  function getEntityDetailViewModel(entityOrKind, opts = null) {
    if (!entityOrKind) return null;
    const VW = window.VoxelWorld;
    const allEnts = (VW && typeof VW.getEntities === 'function') ? VW.getEntities().filter(Boolean) : [];
    let ent = null;
    let spec = null;

    if (typeof entityOrKind === 'object') {
      ent = entityOrKind;
      spec = getEntitySpec(ent);
    } else {
      const q = String(entityOrKind || '').trim();
      const qLow = q.toLowerCase();
      const qUp = q.toUpperCase();
      ent = allEnts.find(e => e && (
        String(e.id || '').toLowerCase() === qLow
        || String(e.kind || '').toLowerCase() === qLow
        || String(e.code || '').toUpperCase() === qUp
      )) || null;
      spec = getEntitySpec(ent || qLow);
    }
    if (!spec && !ent) return null;

    const entityKind = String((ent && ent.kind) || (spec && spec.kind) || '').trim();
    const id = String((ent && ent.id) || `ent_${entityKind}`);
    const code = String((ent && ent.code) || '');
    const dexDiscovered = (typeof window !== 'undefined' && typeof window.isEntityKindDiscoveredInDex === 'function')
      ? Boolean(window.isEntityKindDiscoveredInDex(entityKind))
      : false;
    const discovered = Boolean(
      (ent && ent.discovered)
      || (entityKind && isKindRecognized(`entity:${entityKind}`))
      || dexDiscovered
    );

    if (!discovered) {
      return {
        kind: 'entity',
        id,
        code,
        entityKind,
        discovered: false,
        masked: true,
        name: '？？？',
        icon: '❓',
        category: '未発見',
        habitatLabel: '',
        summaryText: 'まだ出会っていません',
        behaviorHint: '',
        stateText: '',
        giftItemNames: [],
        color: '#94a3b8'
      };
    }

    const giftItemNames = (spec && Array.isArray(spec.giftItemIds))
      ? spec.giftItemIds.map(iid => formatItemName(iid, false))
      : [];
    const color = (ent && ent.design && ent.design.color) || (spec && spec.design && spec.design.color) || '#38bdf8';

    return {
      kind: 'entity',
      id,
      code,
      entityKind,
      discovered: true,
      masked: false,
      name: (spec && spec.name) || (ent && ent.name) || 'いきもの',
      icon: (spec && spec.icon) || (ent && ent.icon) || '🐾',
      category: (spec && spec.categoryLabel) || '生き物',
      habitatLabel: (spec && spec.habitatLabel) || '島の平地',
      summaryText: (spec && spec.summaryText) || '島で暮らしている。',
      behaviorHint: (spec && spec.behaviorHint) || '近くで関わってみよう',
      stateText: ent ? describeEntityStateForVision(ent) : ((spec && spec.visionIdleText) || '島のどこかにいる'),
      giftItemNames,
      color
    };
  }

  AE.getItemDetailViewModel = getItemDetailViewModel;
  AE.getStructureDetailViewModel = getStructureDetailViewModel;
  AE.getNatureDetailViewModel = getNatureDetailViewModel;
  AE.getEntityDetailViewModel = getEntityDetailViewModel;
  AE.getEntitySpec = getEntitySpec;
  AE.ensureInitialEntities = ensureInitialEntities;
  AE.findNearbyInteractableEntities = findNearbyInteractableEntities;
  AE.canInteractWithNearbyEntity = canInteractWithNearbyEntity;
  AE.spawnHostileEntityNow = spawnHostileEntityNow;
  AE.findNearbyHostileEntities = findNearbyHostileEntities;
  AE.canRepelNearbyHostile = canRepelNearbyHostile;
  AE.isPlayerSafeFromHostile = isPlayerSafeFromHostile;

  AE.getMoveLimits = getMoveLimits;
  AE.MOVE_TIER_TABLE = MOVE_TIER_TABLE;
  AE.EQUIPMENT_SLOTS = EQUIPMENT_SLOTS;
  AE.getEquipmentState = getEquipmentState;
  AE.equipItem = equipItem;
  AE.unequipSlot = unequipSlot;
  AE.hasTag = hasTag;
  AE.isBuildingVisited = isBuildingVisited;
  AE.isFacilityRuleLearned = isFacilityRuleLearned;
  AE.getLearnedRulesList = getLearnedRulesList;
  AE.getBuildingDisplayInfo = getBuildingDisplayInfo;
  AE.formatBldLabel = formatBldLabel;
  AE.getNearbyThreats = getNearbyThreats;
  AE.getLastTransferAudit = getLastTransferAudit;
  AE.verifyApiTextSync = verifyApiTextSync;
  AE.getSpatialMemoryDebugData = getSpatialMemoryDebugData;
  AE.getProductionCameraAuditData = getProductionCameraAuditData;
  AE.getTargetIndicatorData = getTargetIndicatorData;
  AE.getCommandAuditData = getCommandAuditData;
  AE.buildCommandAuditCopyText = buildCommandAuditCopyText;
  AE.getStoredChestsList = getStoredChestsList;
  AE.getDiscoveryPhaseInfo = getDiscoveryPhaseInfo;
  AE.getDiscoverySummary = getDiscoverySummary;
  AE.VISION_RANGE = VISION_RANGE;
  AE.getEffectiveVisionRange = getEffectiveVisionRange;
  AE.isTargetInVision = isTargetInVision;
  AE.setPendingGoalDecision = setPendingGoalDecision;
  AE.recordSpatialPlace = recordSpatialPlace;
  AE.isVoxelSeen = isVoxelSeen;
  AE.canBalloonMoveStep = canBalloonMoveStep;
  AE.findBalloonTargetMovePath = findBalloonTargetMovePath;
  AE.findReachablePlacedSpring = findReachablePlacedSpring;
  AE.relativeDirToWorldDir = relativeDirToWorldDir;
  AE.worldVecToRelativeDir = worldVecToRelativeDir;
  AE.getRelativeSurroundings = getRelativeSurroundings;
  AE.getContextualOptionSets = getContextualOptionSets;
  AE.getReachableCellsForOverlay = getReachableCellsForOverlay;
  AE.getFullTurnRangeDebugData = getFullTurnRangeDebugData;
  AE.getDigRangeDebugData = getDigRangeDebugData;
  AE.getAirRangeDebugData = getAirRangeDebugData;
  AE.getFallArcDebugData = getFallArcDebugData;
  AE.getMaxStackForItem = getMaxStackForItem;
  AE.getBagSlotCap = getBagSlotCap;
  AE.getItemExpiryDays = getItemExpiryDays;
  AE.expireTimedItemsOnNewDay = expireTimedItemsOnNewDay;
  AE.PLANT_GROWTH_STAGE_TABLE = PLANT_GROWTH_STAGE_TABLE;
  AE.getPlantGrowthState = getPlantGrowthState;
  AE.dailyWorldUpdateHooks = dailyWorldUpdateHooks;
  AE.registerDailyWorldUpdateHook = registerDailyWorldUpdateHook;
  AE.runDailyWorldUpdate = runDailyWorldUpdate;
  AE.isLegacyFacilitiesEnabled = isLegacyFacilitiesEnabled;
  AE.isExpAndScoreEnabled = isExpAndScoreEnabled;
  AE.syncPlantGrowthForDay = syncPlantGrowthForDay;
  AE.syncNatureObjectStock = syncNatureObjectStock;
  AE.syncAllNatureObjects = syncAllNatureObjects;
  AE.isFruitItem = isFruitItem;
  AE.isFullGaugeFoodItem = isFullGaugeFoodItem;
  AE.canEatItemWithGauges = canEatItemWithGauges;
  AE.findFirstConsumableEdibleInBag = findFirstConsumableEdibleInBag;
  AE.isSakuraBloomingNow = isSakuraBloomingNow;
  AE.isSakuraBloomRecoveredToday = isSakuraBloomRecoveredToday;
  AE.isHotSpringUsedToday = isHotSpringUsedToday;
  AE.hasLineOfSightToNature = hasLineOfSightToNature;
  AE.tryAutoCraftFishingRod = tryAutoCraftFishingRod;
  AE.canFishAtPos = canFishAtPos;
  AE.findAdjacentSeaDirs = findAdjacentSeaDirs;
  AE.countBagItem = countBagItem;
  AE.addBagItem = addBagItem;
  AE.removeBagItem = removeBagItem;
  AE.canAddBagItem = canAddBagItem;
  AE.getStorageTotalCount = getStorageTotalCount;
  AE.exportState = exportState;
  AE.importState = importState;
  AE.saveState = saveState;
  AE.loadState = loadState;
  AE.resetState = resetState;
  AE.hasFirstSuccessReaction = hasFirstSuccessReaction;
  AE.consumeFirstSuccessReaction = consumeFirstSuccessReaction;
  AE.computeMetabolismBySizeAvg = computeMetabolismBySizeAvg;
  AE.getBodyStats = getBodyStats;
  AE.computeArcHorizontalDist = computeArcHorizontalDist;
  AE.computeFallDamage = computeFallDamage;
  AE.computeFallDamageRaw = computeFallDamageRaw;
  AE.computeUnderDigFallDamage = computeUnderDigFallDamage;
  AE.computeOverheadDigDamage = computeOverheadDigDamage;
  AE.computeWaterFallDamage = computeWaterFallDamage;
  AE.computeWaterFallDamageRaw = computeWaterFallDamageRaw;
  AE.isAdventureMax200 = isAdventureMax200;
  AE.getRobotPos = getRobotPos;
  AE.getRobotAbsPos = getRobotAbsPos;
  AE.getRobotBaseSubY = getRobotBaseSubY;
  AE.getFootprintRect = (x, z, w) => window.VoxelWorld.getFootprintRect(x, z, w);
  AE.stepSleepTurn = stepSleepTurn;
  AE.RECOVERY_TIER_TABLE = RECOVERY_TIER_TABLE;
  AE.BASE_DRAIN_TIER_TABLE = BASE_DRAIN_TIER_TABLE;
  AE.getBaseDrainSpec = getBaseDrainSpec;
  AE.getBaseTurnDrainAmount = getBaseTurnDrainAmount;
  AE.resolveFoodRecoverySpec = resolveFoodRecoverySpec;
  AE.SLEEP_TIER_TABLE = SLEEP_TIER_TABLE;
  AE.resolveSleepTier = resolveSleepTier;
  AE.getSleepContext = getSleepContext;
  AE.getRainShelterContext = getRainShelterContext;
  AE.isNightColdTurn = isNightColdTurn;
  AE.getColdShelterContext = getColdShelterContext;
  AE.getHeatShelterContext = getHeatShelterContext;
  AE.getWindShelterContext = getWindShelterContext;
  AE.HAZARD_HEALTH_SAFETY_FLOOR = HAZARD_HEALTH_SAFETY_FLOOR;
  AE.computeHazardSafeHealthDamage = computeHazardSafeHealthDamage;
  AE.getHazardShelterContext = getHazardShelterContext;
  AE.isProtectedHazardCell = isProtectedHazardCell;
  AE.isProtectedGroundItem = isProtectedGroundItem;
  AE.resolveWeatheringScale = resolveWeatheringScale;
  AE.applyDailyWeathering = applyDailyWeathering;
  AE.isTsunamiCoastalLowlandCell = isTsunamiCoastalLowlandCell;
  AE.applyHazardImpactOnce = applyHazardImpactOnce;
  AE.applyHazardAftermathOnce = applyHazardAftermathOnce;
  AE.WEAR_PROTECTION_KEYS = WEAR_PROTECTION_KEYS;
  AE.WEAR_USES_PER_DURABILITY = WEAR_USES_PER_DURABILITY;
  AE.getEquipSlotIcon = getEquipSlotIcon;
  AE.getItemDurabilityPolicy = getItemDurabilityPolicy;
  AE.getEquippedWearProtection = getEquippedWearProtection;
  AE.consumeEquippedSlotDurability = consumeEquippedSlotDurability;
  AE.recordEquippedWearUse = recordEquippedWearUse;
  AE.resolveCraftWearSpec = resolveCraftWearSpec;
  AE.canContinueSleeping = canContinueSleeping;
  AE.sleepWakeHooks = sleepWakeHooks;
  AE.TOOL_TAGS = TOOL_TAGS;
  AE.GATHER_RULE_TABLE = GATHER_RULE_TABLE;
  AE.getItemToolTags = getItemToolTags;
  AE.resolveGatherRule = resolveGatherRule;
  AE.canGatherGrassHere = canGatherGrassHere;
  AE.canSearchBeachHere = canSearchBeachHere;
  AE.isNearWaterForClay = isNearWaterForClay;
  AE.canCutTreeWithTool = canCutTreeWithTool;
  AE.getDailyGatherCount = getDailyGatherCount;
  AE.CRAFT_MATERIAL_PROPS = CRAFT_MATERIAL_PROPS;
  AE.CRAFT_FOOD_MATERIAL_PROPS = CRAFT_FOOD_MATERIAL_PROPS;
  AE.CRAFT_ALLOWED_SHAPES = CRAFT_ALLOWED_SHAPES;
  AE.CRAFT_TOOL_TAG_RULES = CRAFT_TOOL_TAG_RULES;
  AE.isBuildMaterialItem = isBuildMaterialItem;
  AE.isCraftFoodMaterialItem = isCraftFoodMaterialItem;
  AE.isCraftMaterialItem = isCraftMaterialItem;
  AE.isValidCraftMaterialCombination = isValidCraftMaterialCombination;
  AE.countBuildMaterialsInBag = countBuildMaterialsInBag;
  AE.countCraftMaterialsInBag = countCraftMaterialsInBag;
  AE.canCraftNow = canCraftNow;
  AE.resolveCraftToolTags = resolveCraftToolTags;
  AE.resolveCraftMobilitySpec = resolveCraftMobilitySpec;
  AE.resolveCraftRecoveryTier = resolveCraftRecoveryTier;
  AE.sanitizeCraftedItemSlot = sanitizeCraftedItemSlot;
  AE.BUILD_MAX_STRUCTURES = BUILD_MAX_STRUCTURES;
  AE.BUILD_MAX_IN_PROGRESS = BUILD_MAX_IN_PROGRESS;
  AE.BUILD_COMPLETE_MIN_MATERIALS = BUILD_COMPLETE_MIN_MATERIALS;
  AE.BUILD_MAX_INVESTED_MATERIALS = BUILD_MAX_INVESTED_MATERIALS;
  AE.BUILD_ALLOWED_STYLES = BUILD_ALLOWED_STYLES;
  AE.STRUCTURE_DURABILITY_TABLE = STRUCTURE_DURABILITY_TABLE;
  AE.ITEM_DURABILITY_TABLE = ITEM_DURABILITY_TABLE;
  AE.STRUCTURE_CONDITION_TABLE = STRUCTURE_CONDITION_TABLE;
  AE.getItemDurabilityState = getItemDurabilityState;
  AE.getStructureConditionState = getStructureConditionState;
  AE.isStructureFunctional = isStructureFunctional;
  AE.isStructureRepairable = isStructureRepairable;
  AE.canDeconstructStructureNow = canDeconstructStructureNow;
  AE.formatStructureDisplayLabel = formatStructureDisplayLabel;
  AE.getRecycleYield = getRecycleYield;
  AE.consumeCraftedToolDurability = consumeCraftedToolDurability;
  AE.consumeEquippedMobilityDurability = consumeEquippedMobilityDurability;
  AE.applyDailyStructureDecay = applyDailyStructureDecay;
  AE.resolveBuildDurabilitySpec = resolveBuildDurabilitySpec;
  AE.canStartNewBuildNow = canStartNewBuildNow;
  AE.canUpgradeNearbyBuildNow = canUpgradeNearbyBuildNow;
  AE.canBuildNow = canBuildNow;
  AE.resolveBuildStructureSpec = resolveBuildStructureSpec;
  AE.canPlaceStructureAt = canPlaceStructureAt;
  AE.formatItemName = formatItemName;
  AE.executeAction = executeAction;
  AE.updateSixGaugesAndExp = updateSixGaugesAndExp;
  AE.resolveAbilityKeyForAction = resolveAbilityKeyForAction;
  AE.accumulateHiddenAbilityForAction = accumulateHiddenAbilityForAction;
  AE.handleStageClearAdvance = handleStageClearAdvance;
  AE.handleGameOverReset = handleGameOverReset;
  AE.ENTITY_CATALOG = ENTITY_CATALOG;
  AE.canEntityOccupyCell = canEntityOccupyCell;
  AE.stepEntitiesTurn = stepEntitiesTurn;
  AE.syncEntitiesOnNewDay = syncEntitiesOnNewDay;
  AE.resolveRobotAfterGravity = resolveRobotAfterGravity;
  AE.isGroundedForRest = isGroundedForRest;
})();
