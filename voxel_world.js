// ============================================================================
// 【新土台 1/6：voxel_world.js（#7 宝箱同高度周囲8方向化 反映版）】
// ・唯一の3D空間データ（分割座標 x:-10..14, y:-25..24, z:-10..14 の単一配列：計31,250個）
// ・[I13]空の水ボトルをカタログへ追加済み
// ・建物データへ canSleep / interiorType('room' | 'open_basket') / facingYaw を一元定義
// ・気球・乗り物の乗降共通フラグ化（同高度側面8方向のみ可・上下不可・到着後搭乗）
// ・未訪問建物用の仮番号([B1]〜[B3])と検索対応
// ・気球着陸の1分割ブロック間隔チェック(isBalloonLandingForbidden)を建物・宝箱で統一
// ・宝箱の操作範囲を同高度の周囲8方向(horiz8)へ拡張（既存4方向関数も互換維持）
// ============================================================================
(function initVoxelWorld() {
  const VW = window.VoxelWorld = {};

  const CONST = VW.CONST = {
    LEGACY_FACILITIES_ENABLED: false, // 自然環境テスト用：trueで既存建物・宝箱・看板・気球を一括復帰
    SUB_SIZE: 0.20,
    MIN_X: -10, MAX_X: 14, // 25分割（5×5大ブロック）
    MIN_Y: -25, MAX_Y: 24, // 50分割（地下第1層 -25..-1 / 地上第1層 0..24）
    MIN_Z: -10, MAX_Z: 14, // 25分割（5×5大ブロック）
    VOID_Y: -26,           // 底辺(-25)を突き抜けた先の底抜け空間
    SIZE_X: 25,
    SIZE_Y: 50,
    SIZE_Z: 25,
    SEA_MIN_X: -18, SEA_MAX_X: 22,
    SEA_MIN_Z: -18, SEA_MAX_Z: 22,
    SEA_SURFACE_Y: -2,
    MAX_ACTIVE_ENTITIES: 4, // 同時登場エンティティ上限（軽量3D・過密防止）
    BLOCK: {
      AIR:        0,
      GRASS_TOP:  1,  // 地下1段目(y=-1)
      GRASS_MID:  2,  // 地下1段目(y=-2)
      SOIL:       3,  // 地下1段目(y=-3..-5)
      WET_1:      4,  // 地下2段目(y=-6..-10)
      WET_2:      5,  // 地下3段目(y=-11..-15)
      WET_3:      6,  // 地下4段目(y=-16..-20)
      BEDROCK:    7,  // 互換予約（未使用）
      LOOSE_SOIL: 8,  // 掘って散らばった／積んだ土
      BUILDING:   9,  // 建物（家・施設・乗り物・1×1×1・入室型）
      GEM:        10, // 互換予約（宝石は宝箱配置へ統一）
      SPRING:     11, // 設置型1×1×1湧き水
      SIGN:       12, // チュートリアル看板（1×1×1・確認で消滅）
      CHEST:      13, // 宝箱グループ（1×1×1・よじ登り＆運搬対応・操作は同高度周囲8方向）
      WET_4:      14, // 地下5段目(y=-21..-25・掘削可能)
      NATURE:     15, // 自然オブジェクト（木・岩・1×1×1 または 高さ2の2×1×1・掘削不可）
      STRUCTURE:  16  // AI建築物（1×1×1・寝床/囲い/小屋/足場/目印・掘削不可）
    },
    BLOCK_COLOR: {
      1:  0xa7f3d0,
      2:  0x86efac,
      3:  0xd4a373,
      4:  0xb07d56,
      5:  0x9c6644,
      6:  0x7f5539,
      7:  0x603813,
      8:  0xc28b59,
      9:  0xd97706,
      10: 0xe879f9,
      11: 0x38bdf8,
      12: 0xf59e0b,
      13: 0xb45309,
      14: 0x603813,
      15: 0x22c55e,
      16: 0xb45309
    }
  };

  // アイテム番号・名称の一元カタログ（ai_input.js / action_engine.js 共通参照）
  const ITEM_CATALOG = VW.ITEM_CATALOG = [
    { id: 'onigiri',            code: 'I1',  name: 'おにぎり' },
    { id: 'water_bottle',       code: 'I2',  name: '水ボトル' },
    { id: 'soil',               code: 'I3',  name: '土' },
    { id: 'gem',                code: 'I4',  name: '宝石' },
    { id: 'spring_item',        code: 'I5',  name: '湧き水のもと' },
    { id: 'seed',               code: 'I6',  name: '種' },
    { id: 'apple',              code: 'I7',  name: 'リンゴ' },
    { id: 'flower',             code: 'I8',  name: '花' },
    { id: 'stone',              code: 'I9',  name: '石' },
    { id: 'wood',               code: 'I10', name: '木' },
    { id: 'oil',                code: 'I11', name: 'オイル' },
    { id: 'grass',              code: 'I12', name: '草' },
    { id: 'empty_water_bottle', code: 'I13', name: '空の水ボトル' },
    { id: 'coconut',            code: 'I14', name: 'ヤシの実' },
    { id: 'branch',             code: 'I15', name: '枝' },
    { id: 'fiber',              code: 'I16', name: '繊維' },
    { id: 'fishing_rod',        code: 'I17', name: '釣り竿' },
    { id: 'fish',               code: 'I18', name: '魚' },
    { id: 'large_leaf',         code: 'I19', name: '大きな葉' },
    { id: 'clay',               code: 'I20', name: '粘土' },
    { id: 'driftwood',          code: 'I21', name: '流木' }
  ];

  // 自然の湧き水（地上平地1か所・既存プール型湧き水コードはそのまま温存）
  const DEFAULT_NATURAL_SPRING_POS = VW.DEFAULT_NATURAL_SPRING_POS = { x: 6, y: 0, z: 0 };

  // 自然オブジェクト共通カタログ（後から木・果実・岩を1エントリで増やせるデータ駆動構造）
  const NATURE_CATALOG = VW.NATURE_CATALOG = {
    apple_tree: {
      typeId: 'apple_tree',
      name: 'りんごの木',
      icon: '🍎',
      category: '木',
      size: { w: 1, h: 1, d: 1 },
      accessMode: 'walk',
      aliases: ['りんごの木', 'リンゴの木', 'りんご', 'リンゴ', 'apple_tree'],
      harvest: {
        itemId: 'apple',
        normalIntervalDays: 5,
        normalQty: 1,
        boostMonths: [8, 9, 10, 11],
        boostQty: 10,
        requiredItemId: null,
        consumeRequiredItem: false,
        initialReady: true
      },
      searchAround: {
        radius: 1,
        itemId: 'branch',
        chance: 0.5,
        dailyLimit: 1,
        groundLabel: 'りんごの木の周囲の地面'
      },
      cutWood: {
        itemId: 'wood',
        dailyLimit: 1
      }
    },
    palm_tree: {
      typeId: 'palm_tree',
      name: 'ヤシの木',
      icon: '🌴',
      category: '木',
      size: { w: 1, h: 2, d: 1 },
      accessMode: 'walk',
      aliases: ['ヤシの木', 'やしの木', 'ヤシ', 'やし', 'palm_tree'],
      harvest: {
        itemId: 'coconut',
        normalIntervalDays: 5,
        normalQty: 1,
        boostMonths: [],
        boostQty: 1,
        requiredItemId: 'branch',
        requiredItemIds: ['branch', 'fishing_rod'],
        consumeRequiredItem: false,
        requiredFailText: '高いところに実があって手が届かなかった',
        initialReady: true
      },
      searchAround: {
        radius: 1,
        itemId: 'branch',
        dropPool: [
          { itemId: 'large_leaf', weight: 0.6 },
          { itemId: 'branch',     weight: 0.4 }
        ],
        chance: 0.5,
        dailyLimit: 1,
        groundLabel: 'ヤシの木の周囲の地面'
      },
      cutWood: {
        itemId: 'wood',
        dailyLimit: 1
      }
    },
    sakura_tree: {
      typeId: 'sakura_tree',
      name: '桜の木',
      icon: '🌸',
      category: '木',
      size: { w: 1, h: 1, d: 1 },
      accessMode: 'walk',
      aliases: ['桜の木', 'さくらの木', '桜', 'さくら', 'sakura_tree'],
      // 時間帯×月日の調査結果ルール（上から最初に一致した1件を採用・文言差のみで回復量/上限は不変）
      investigateRules: [
        {
          label: '夜桜',
          months: [3, 4, 5],
          times: ['夜', '深夜'],
          bloomResultText: '夜の静けさの中、ほのかに白く浮かぶ満開の桜をゆっくり眺めて心が弾んだ（元気・充実+{gain}）',
          bloomDoneText: '夜の暗がりにほのかに白く浮かぶ桜をもう一度静かに眺めた（今日はもう十分に楽しんだ）'
        }
      ],
      observe: {
        bloomMonths: [3, 4, 5],
        recovery: { energy: 50, fulfillment: 50 },
        bloomResultText: '満開の桜をゆっくり眺めて心が弾んだ（元気・充実+50）',
        nonBloomResultText: 'いまは花は咲いておらず、静かな木のようすを眺めた'
      },
      searchAround: {
        radius: 1,
        itemId: 'branch',
        chance: 0.5,
        dailyLimit: 1,
        groundLabel: '桜の木の周囲の地面'
      },
      cutWood: {
        itemId: 'wood',
        dailyLimit: 1
      }
    },
    cedar_tree: {
      typeId: 'cedar_tree',
      name: '杉の木',
      icon: '🌲',
      category: '木',
      size: { w: 1, h: 2, d: 1 },
      accessMode: 'walk',
      aliases: ['杉の木', 'すぎの木', '杉', 'すぎ', 'cedar_tree'],
      observe: {
        dropItemId: 'fiber',
        dailyLimit: 1,
        dropResultText: '杉の木の幹を観察して、丈夫な繊維を手に入れた',
        limitResultText: '杉の木の幹を観察したが、今日はもう取れそうな繊維がなかった'
      },
      searchAround: {
        radius: 1,
        itemId: 'branch',
        chance: 0.5,
        dailyLimit: 1,
        groundLabel: '杉の木の周囲の地面'
      },
      cutWood: {
        itemId: 'wood',
        dailyLimit: 1
      }
    },
    rock: {
      typeId: 'rock',
      name: '岩',
      icon: '🪨',
      category: '岩',
      size: { w: 1, h: 1, d: 1 },
      accessMode: 'walk',
      aliases: ['岩', 'いわ', '大きな岩', 'rock'],
      investigateRules: [
        {
          label: '夜',
          times: ['夜', '深夜'],
          searchFoundText: '暗がりの中、{ground}を手ざわりをたよりに探って、{item}を1個手に入れた',
          searchNotFoundText: '暗がりの中、{ground}を手ざわりをたよりに探ってみたが、いまは何も見つからなかった',
          searchLimitText: '暗がりの中、{ground}を手ざわりで確かめたが、今日はもうめぼしいものは見当たらなかった'
        }
      ],
      searchAround: {
        radius: 1,
        itemId: 'stone',
        chance: 0.5,
        dailyLimit: 1,
        groundLabel: '岩の周囲の地面'
      }
    },
    hot_spring: {
      typeId: 'hot_spring',
      name: '温泉の源泉',
      icon: '♨️',
      category: '温泉',
      size: { w: 1, h: 1, d: 1 },
      accessMode: 'walk',
      enterable: false,
      bathState: 'source',
      aliases: ['温泉の源泉', '温泉', '源泉', 'おんせん', 'げんせん', 'hot_spring'],
      investigateRules: [
        {
          label: '冷えた空気',
          times: ['朝', '夜', '深夜'],
          warmResultText: 'ひんやりした空気の中、白く濃く立ちのぼる湯気とあたたかいお湯にふれて、心も体もほっと温まった（元気・充実+{gain}）',
          warmDoneText: 'ひんやりした空気の中で白く立ちのぼる湯気のようすをもう一度確かめた（今日はもう十分に温まった）'
        },
        {
          label: 'やわらかな光',
          times: ['昼', '夕方'],
          warmResultText: 'やわらかな光の中、ゆらめく湯気とあたたかいお湯にふれて、心も体もほっと温まった（元気・充実+{gain}）',
          warmDoneText: 'やわらかな光の中でゆらめく湯気のようすをもう一度確かめた（今日はもう十分に温まった）'
        }
      ],
      hotSpring: {
        recovery: { energy: 50, fulfillment: 50 },
        dailyLimit: 1,
        warmResultText: 'あたたかいお湯と湯気にふれて心も体もほっと温まった（元気・充実+50）'
      }
    },
    // 空の高いところに浮かぶ岩（地上から見て発見・記憶はできる。調査は同じ高さの隣からのみ）
    floating_rock: {
      typeId: 'floating_rock',
      name: '浮かぶ岩',
      icon: '🪨',
      category: '岩',
      size: { w: 1, h: 1, d: 1 },
      accessMode: 'flight',
      aliases: ['浮かぶ岩', 'うかぶ岩', '浮かんでいる岩', '浮き岩', 'floating_rock'],
      investigateRules: [
        {
          label: '夜',
          times: ['夜', '深夜'],
          investigateText: '{label}は夜空の中で静かに浮かんでいた。ひんやりとした岩肌にそっとふれて確かめた'
        }
      ],
      investigate: {
        defaultText: '{label}は空の高いところで静かに浮かんでいた。ごつごつした岩肌にそっとふれて確かめた'
      }
    },
    // 野花のしげみ（南西の草地・3〜11月は花、冬12〜2月は草を採取・季節/天候/時間帯連動）
    wildflower_patch: {
      typeId: 'wildflower_patch',
      name: '野花のしげみ',
      icon: '🌼',
      category: '草花',
      size: { w: 1, h: 1, d: 1 },
      accessMode: 'walk',
      aliases: ['野花のしげみ', '野花', 'のばな', 'しげみ', 'wildflower_patch'],
      investigateRules: [
        {
          label: '冬',
          months: [12, 1, 2],
          searchFoundText: '冷たい空気の中、花のない{ground}をそっとかき分けて、{item}を1個手に入れた',
          searchNotFoundText: '冷たい空気の中、花のない{ground}をそっと探してみたが、いまは何も見つからなかった',
          searchLimitText: '冬の静かな{ground}を確かめたが、今日はもうめぼしいものは見当たらなかった'
        },
        {
          label: '雨',
          weathers: ['rain'],
          searchFoundText: '雨粒をはじくしっとりした{ground}をそっと探って、{item}を1個手に入れた',
          searchNotFoundText: '雨粒をはじくしっとりした{ground}を探ってみたが、いまは何も見つからなかった',
          searchLimitText: '雨に濡れた{ground}を確かめたが、今日はもうめぼしいものは見当たらなかった'
        },
        {
          label: '夜',
          times: ['夜', '深夜'],
          searchFoundText: '暗がりの中でほのかに香る{ground}をそっと探って、{item}を1個手に入れた',
          searchNotFoundText: '暗がりの中でほのかに香る{ground}を探ってみたが、いまは何も見つからなかった',
          searchLimitText: '夜の静かな{ground}を確かめたが、今日はもうめぼしいものは見当たらなかった'
        }
      ],
      searchAround: {
        radius: 1,
        itemId: 'flower',
        seasonalItemRules: [
          { months: [12, 1, 2], itemId: 'grass' }
        ],
        chance: 0.5,
        dailyLimit: 1,
        groundLabel: '野花のしげみの周囲'
      }
    },
    // 潮だまり（南東の海辺寄り・流木/石を採取・天候/時間帯連動）
    tide_pool: {
      typeId: 'tide_pool',
      name: '潮だまり',
      icon: '🐚',
      category: '水辺',
      size: { w: 1, h: 1, d: 1 },
      accessMode: 'walk',
      aliases: ['潮だまり', 'しおだまり', 'tide_pool'],
      investigateRules: [
        {
          label: '雨',
          weathers: ['rain'],
          searchFoundText: '雨の波紋が広がる{ground}の水ぎわを探って、{item}を1個手に入れた',
          searchNotFoundText: '雨の波紋が広がる{ground}の水ぎわを探ってみたが、いまは何も見つからなかった',
          searchLimitText: '雨の波紋が広がる{ground}を確かめたが、今日はもうめぼしいものは見当たらなかった'
        },
        {
          label: '夕方',
          times: ['夕方'],
          searchFoundText: '夕焼けを映してきらめく{ground}の水ぎわを探って、{item}を1個手に入れた',
          searchNotFoundText: '夕焼けを映してきらめく{ground}の水ぎわを探ってみたが、いまは何も見つからなかった',
          searchLimitText: '夕焼けを映す{ground}を確かめたが、今日はもうめぼしいものは見当たらなかった'
        },
        {
          label: '夜',
          times: ['夜', '深夜'],
          searchFoundText: '星空を映す静かな{ground}の水ぎわを探って、{item}を1個手に入れた',
          searchNotFoundText: '星空を映す静かな{ground}の水ぎわを探ってみたが、いまは何も見つからなかった',
          searchLimitText: '星空を映す{ground}を確かめたが、今日はもうめぼしいものは見当たらなかった'
        }
      ],
      searchAround: {
        radius: 1,
        itemId: 'driftwood',
        dropPool: [
          { itemId: 'driftwood', weight: 0.6 },
          { itemId: 'stone',     weight: 0.4 }
        ],
        chance: 0.5,
        dailyLimit: 1,
        groundLabel: '潮だまりの周囲'
      }
    },
    // 見晴らしの切り株（北側高台の上・枝/繊維を採取・天候/時間帯連動）
    hilltop_stump: {
      typeId: 'hilltop_stump',
      name: '見晴らしの切り株',
      icon: '🪵',
      category: '切り株',
      size: { w: 1, h: 1, d: 1 },
      accessMode: 'walk',
      aliases: ['見晴らしの切り株', '切り株', 'きりかぶ', 'hilltop_stump'],
      investigateRules: [
        {
          label: '雨',
          weathers: ['rain'],
          searchFoundText: '雨にしっとり湿った苔むす{ground}を探って、{item}を1個手に入れた',
          searchNotFoundText: '雨にしっとり湿った苔むす{ground}を探ってみたが、いまは何も見つからなかった',
          searchLimitText: '雨にしっとり湿った{ground}を確かめたが、今日はもうめぼしいものは見当たらなかった'
        },
        {
          label: '夜',
          times: ['夜', '深夜'],
          searchFoundText: '夜風と星空の下、静かな高台の{ground}を探って、{item}を1個手に入れた',
          searchNotFoundText: '夜風と星空の下、静かな高台の{ground}を探ってみたが、いまは何も見つからなかった',
          searchLimitText: '夜風と星空の下、静かな高台の{ground}を確かめたが、今日はもうめぼしいものは見当たらなかった'
        },
        {
          label: '朝夕',
          times: ['朝', '夕方'],
          searchFoundText: '見晴らしのよい高台に光が差し込む中、{ground}を探って、{item}を1個手に入れた',
          searchNotFoundText: '見晴らしのよい高台に光が差し込む中、{ground}を探ってみたが、いまは何も見つからなかった',
          searchLimitText: '光が差し込む高台の{ground}を確かめたが、今日はもうめぼしいものは見当たらなかった'
        }
      ],
      searchAround: {
        radius: 1,
        itemId: 'branch',
        dropPool: [
          { itemId: 'branch', weight: 0.6 },
          { itemId: 'fiber',  weight: 0.4 }
        ],
        chance: 0.5,
        dailyLimit: 1,
        groundLabel: '見晴らしの切り株の周囲'
      }
    }
  };

  // 移動条件（accessMode）の既定値。未指定の自然物はすべて歩いて近づける 'walk' として扱う
  //   'walk'   : 地上を歩いて近づける（既存6種＋追加3種）
  //   'flight' : 空の高いところにあり、歩いては近づけない
  //   'boat'   : 将来用（水の上など）
  const NATURE_ACCESS_MODES = VW.NATURE_ACCESS_MODES = ['walk', 'flight', 'boat'];
  Object.keys(NATURE_CATALOG).forEach(k => {
    const sp = NATURE_CATALOG[k];
    if (sp && !NATURE_ACCESS_MODES.includes(sp.accessMode)) sp.accessMode = 'walk';
  });

  function createDefaultNaturalSprings() {
    return [{ x: DEFAULT_NATURAL_SPRING_POS.x, y: DEFAULT_NATURAL_SPRING_POS.y, z: DEFAULT_NATURAL_SPRING_POS.z }];
  }

  // ============================================================================
  // 自然環境土台 Step A：固定マスター（セーブ非保存・コード側固定表）
  // ・PLANT_YEARS_PER_GAME_DAY：植物成長の換算レート唯一の定義（現実50年＝ゲーム内1ヶ月/30日）
  // ・MATERIAL_TABLE / NATURE_MATERIAL：材質（揺れ係数・足音種別）。将来の風・SE連動用
  // ・PLANT_MASTER：樹種ごとの将来用基準値（種・板になる年数／切り株再生）。現行挙動は変えない
  // ============================================================================
  const PLANT_YEARS_PER_GAME_DAY = VW.PLANT_YEARS_PER_GAME_DAY = 50 / 30;
  const MATERIAL_TABLE = VW.MATERIAL_TABLE = Object.freeze({
    soil:    Object.freeze({ key: 'soil',    swayWeight: 0,    footstepSe: 'step_soil' }),
    wood:    Object.freeze({ key: 'wood',    swayWeight: 0.35, footstepSe: 'step_wood' }),
    rock:    Object.freeze({ key: 'rock',    swayWeight: 0,    footstepSe: 'step_rock' }),
    water:   Object.freeze({ key: 'water',   swayWeight: 0,    footstepSe: 'step_water' }),
    foliage: Object.freeze({ key: 'foliage', swayWeight: 1,    footstepSe: 'step_grass' })
  });
  const NATURE_MATERIAL = VW.NATURE_MATERIAL = Object.freeze({
    apple_tree: 'wood', palm_tree: 'wood', sakura_tree: 'wood', cedar_tree: 'wood',
    rock: 'rock', hot_spring: 'water', floating_rock: 'rock',
    wildflower_patch: 'foliage', tide_pool: 'water', hilltop_stump: 'wood'
  });
  VW.getMaterialOfNature = function (typeId) {
    const k = NATURE_MATERIAL[String(typeId || '')] || 'soil';
    return MATERIAL_TABLE[k] || MATERIAL_TABLE.soil;
  };
  const PLANT_MASTER = VW.PLANT_MASTER = Object.freeze({
    cedar_tree:       Object.freeze({ kind: 'conifer',   seedYears: 20, lumberYears: 50,   stumpRegrow: false }),
    apple_tree:       Object.freeze({ kind: 'broadleaf', seedYears: null, lumberYears: null, stumpRegrow: true }),
    palm_tree:        Object.freeze({ kind: 'broadleaf', seedYears: null, lumberYears: null, stumpRegrow: true }),
    sakura_tree:      Object.freeze({ kind: 'broadleaf', seedYears: null, lumberYears: null, stumpRegrow: true }),
    wildflower_patch: Object.freeze({ kind: 'herb',      seedYears: null, lumberYears: null, stumpRegrow: true })
  });

  // 自然物の環境状態枠（moisture / mossStage / growthAge / occupiedBy）を既定補完する。
  // growthStage（1..5の段階）とは独立。growthAge は実年数相当（未設定 null）。
  function applyNatureEnvSlots(entry, src) {
    const o = (src && typeof src === 'object') ? src : {};
    entry.moisture = Math.max(0, Math.min(100, Number(o.moisture) || 0));
    entry.mossStage = Math.max(0, Math.min(3, Math.floor(Number(o.mossStage) || 0)));
    const ga = Number(o.growthAge);
    entry.growthAge = (o.growthAge !== undefined && o.growthAge !== null && o.growthAge !== '' && Number.isFinite(ga) && ga >= 0) ? ga : null;
    entry.occupiedBy = (o.occupiedBy !== undefined && o.occupiedBy !== null && o.occupiedBy !== '') ? String(o.occupiedBy) : null;
    return entry;
  }
  VW.applyNatureEnvSlots = applyNatureEnvSlots;

  function createDefaultNatureObjects() {
    const spots = [
      { id: 'nature_apple_1',         code: 'N1',  typeId: 'apple_tree',       x:  5, y: 0, z:  4 },
      { id: 'nature_palm_1',          code: 'N2',  typeId: 'palm_tree',        x:  8, y: 0, z:  5 },
      { id: 'nature_sakura_1',        code: 'N3',  typeId: 'sakura_tree',      x: -1, y: 0, z:  5 },
      { id: 'nature_cedar_1',         code: 'N4',  typeId: 'cedar_tree',       x: -5, y: 0, z:  3 },
      { id: 'nature_rock_1',          code: 'N5',  typeId: 'rock',             x: -4, y: 0, z: -3 },
      { id: 'nature_hot_spring_1',    code: 'N6',  typeId: 'hot_spring',       x: -6, y: 0, z: -6 },
      // 上空 y=5 の浮かぶ岩（地上 y=0 の平地通行・曲線歩行と干渉しない位置。旧セーブへは自動注入せず初期化時のみ出現）
      { id: 'nature_floating_rock_1', code: 'N7',  typeId: 'floating_rock',    x:  9, y: 5, z: -5 },
      // 環境づくり②：生態スポット3種（いずれも旧セーブへは自動注入せず初期化時のみ出現）
      { id: 'nature_wildflower_1',    code: 'N8',  typeId: 'wildflower_patch', x: -6, y: 0, z:  9 },
      { id: 'nature_tide_pool_1',     code: 'N9',  typeId: 'tide_pool',        x: 11, y: 0, z: 11 },
      { id: 'nature_hilltop_stump_1', code: 'N10', typeId: 'hilltop_stump',    x:  4, y: 5, z: -9 }
    ];
    return spots.map(sp => {
      const spec = NATURE_CATALOG[sp.typeId] || {};
      const harv = spec.harvest || null;
      const initStock = harv && harv.initialReady ? Math.max(1, Number(harv.normalQty) || 1) : 0;
      const entry = {
        id: sp.id,
        code: sp.code,
        typeId: sp.typeId,
        name: spec.name || sp.typeId,
        icon: spec.icon || '🌿',
        w: (spec.size && spec.size.w) || 1,
        h: (spec.size && spec.size.h) || 1,
        d: (spec.size && spec.size.d) || 1,
        x: sp.x,
        y: sp.y,
        z: sp.z,
        stockCount: initStock,
        lastRestockDay: 1,
        lastHarvestDay: 0,
        lastBoostMonthKey: '',
        lastSearchSuccessDay: 0,
        lastObserveDropDay: 0
      };
      if (sp.typeId === 'apple_tree' || sp.typeId === 'palm_tree') {
        entry.growthStage = initStock > 0 ? 5 : 2;
        entry.growthProgressDays = 0;
        entry.lastGrowthSyncDay = 1;
      } else if (sp.typeId === 'sakura_tree') {
        entry.growthStage = 5;
        entry.growthProgressDays = 0;
        entry.lastGrowthSyncDay = 1;
      } else if (sp.typeId === 'wildflower_patch') {
        entry.growthStage = 4;
        entry.growthProgressDays = 0;
        entry.lastGrowthSyncDay = 1;
      } else if (sp.typeId === 'cedar_tree') {
        entry.growthStage = 3;
        entry.growthProgressDays = 0;
        entry.lastGrowthSyncDay = 1;
      }
      if (spec.enterable !== undefined) entry.enterable = Boolean(spec.enterable);
      if (spec.bathState) entry.bathState = String(spec.bathState);
      applyNatureEnvSlots(entry, null);
      return entry;
    });
  }

  // 6面（東西南北・天地）の共通ベクトル定義
  const FACE_VECTORS = VW.FACE_VECTORS = {
    E: { dx:  1, dy:  0, dz:  0 },
    W: { dx: -1, dy:  0, dz:  0 },
    S: { dx:  0, dy:  0, dz:  1 },
    N: { dx:  0, dy:  0, dz: -1 },
    U: { dx:  0, dy:  1, dz:  0 },
    D: { dx:  0, dy: -1, dz:  0 }
  };

  const B = CONST.BLOCK;
  const TOTAL_CELLS = CONST.SIZE_X * CONST.SIZE_Y * CONST.SIZE_Z;
  const grid = new Uint8Array(TOTAL_CELLS);

  // 初期座標定義
  const DEFAULT_SIGN_POS = { x: 2, y: 5, z: -8 };
  const DEFAULT_BUILDING_POS = {
    exchange: { x: -8, y: 0, z: 2 },
    storage:  { x: -8, y: 0, z: 0 },
    home:     { x: -8, y: 0, z: -2 },
    balloon:  { x: -2, y: 0, z: 2 }
  };
  const DEFAULT_BALLOON_YAW = Math.PI / 2;

  const SIGN_SPOT = VW.SIGN_SPOT = { x: DEFAULT_SIGN_POS.x, y: DEFAULT_SIGN_POS.y, z: DEFAULT_SIGN_POS.z };

  // 建物定義（大分類：施設[F#] / 家[H#] / 乗り物[V#]・1×1×1統一）
  const EXCHANGE_SPOT = VW.EXCHANGE_SPOT = {
    id: 'exchange',
    code: 'F1',
    unvisitedCode: 'B1',
    category: '施設',
    group: 'building',
    accessType: 'enter',
    interiorType: 'room',
    isVehicle: false,
    noGravity: false,
    canSleep: false,
    boardFaces: 'entrance',
    exitFaces: 'entrance',
    allowVerticalBoard: false,
    allowVerticalExit: false,
    requireStopBeforeBoard: false,
    icon: '🏪',
    name: '交換所',
    aliases: ['交換所', 'お店', 'F1', 'B1'],
    x: DEFAULT_BUILDING_POS.exchange.x,
    y: DEFAULT_BUILDING_POS.exchange.y,
    z: DEFAULT_BUILDING_POS.exchange.z,
    wRank: 1,
    baseY: DEFAULT_BUILDING_POS.exchange.y,
    roofH: 1,
    entrances: ['E'],
    frontDir: 'E',
    needSoil: 5,
    fallenOut: false
  };

  const STORAGE_SPOT = VW.STORAGE_SPOT = {
    id: 'storage',
    code: 'F2',
    unvisitedCode: 'B2',
    category: '施設',
    group: 'building',
    accessType: 'enter',
    interiorType: 'room',
    isVehicle: false,
    noGravity: false,
    canSleep: false,
    boardFaces: 'entrance',
    exitFaces: 'entrance',
    allowVerticalBoard: false,
    allowVerticalExit: false,
    requireStopBeforeBoard: false,
    icon: '📦',
    name: '保管庫',
    aliases: ['保管庫', '倉庫', '貯蔵庫', 'F2', 'B2'],
    x: DEFAULT_BUILDING_POS.storage.x,
    y: DEFAULT_BUILDING_POS.storage.y,
    z: DEFAULT_BUILDING_POS.storage.z,
    wRank: 1,
    baseY: DEFAULT_BUILDING_POS.storage.y,
    roofH: 1,
    entrances: ['E'],
    frontDir: 'E',
    fallenOut: false
  };

  const HOME_SPOT = VW.HOME_SPOT = {
    id: 'home',
    code: 'H1',
    unvisitedCode: 'B3',
    category: '家',
    group: 'building',
    accessType: 'enter',
    interiorType: 'room',
    isVehicle: false,
    noGravity: false,
    canSleep: true,
    boardFaces: 'entrance',
    exitFaces: 'entrance',
    allowVerticalBoard: false,
    allowVerticalExit: false,
    requireStopBeforeBoard: false,
    icon: '🏠',
    name: '自分の家',
    aliases: ['自分の家', '家', '自宅', 'おうち', 'H1', 'B3'],
    x: DEFAULT_BUILDING_POS.home.x,
    y: DEFAULT_BUILDING_POS.home.y,
    z: DEFAULT_BUILDING_POS.home.z,
    wRank: 1,
    baseY: DEFAULT_BUILDING_POS.home.y,
    roofH: 1,
    entrances: ['E'],
    frontDir: 'E',
    fallenOut: false
  };

  // テスト用「気球」（1×1×1・同高度側面8方向乗降・上下不可・オープンゴンドラ視点）
  const BALLOON_SPOT = VW.BALLOON_SPOT = {
    id: 'balloon',
    code: 'V1',
    unvisitedCode: null,
    category: '乗り物',
    group: 'building',
    accessType: 'enter',
    interiorType: 'open_basket',
    isVehicle: true,
    noGravity: true,
    canSleep: false,
    boardFaces: 'horiz8',
    exitFaces: 'horiz8',
    allowVerticalBoard: false,
    allowVerticalExit: false,
    requireStopBeforeBoard: true,
    icon: '🎈',
    name: '気球',
    aliases: ['気球', 'バルーン', 'V1'],
    x: DEFAULT_BUILDING_POS.balloon.x,
    y: DEFAULT_BUILDING_POS.balloon.y,
    z: DEFAULT_BUILDING_POS.balloon.z,
    wRank: 1,
    baseY: DEFAULT_BUILDING_POS.balloon.y,
    roofH: 1,
    entrances: ['E'],
    frontDir: 'E',
    facingYaw: DEFAULT_BALLOON_YAW,
    fallenOut: false
  };

  const BUILDINGS = VW.BUILDINGS = [EXCHANGE_SPOT, STORAGE_SPOT, HOME_SPOT, BALLOON_SPOT];

  const DEFAULT_CHEST_CODES = {
    chest_ground_1: 'C1',
    chest_ug_1: 'C2',
    chest_ug_2: 'C3',
    chest_ug_3: 'C4',
    chest_ug_4: 'C5',
    chest_ug_5: 'C6'
  };

  // 宝箱グループ：地上テスト用1個([C1]) ＋ 地下1〜5段の中央各1個([C2]〜[C6])
  function createDefaultChests() {
    return [
      {
        id: 'chest_ground_1',
        code: 'C1',
        kind: 'chest',
        group: 'container',
        accessType: 'horiz8',
        icon: '🧰',
        name: '宝箱',
        layer: 0,
        x: 4,
        y: 0,
        z: 2,
        facing: 'W',
        opened: false,
        inspected: false,
        loot: [{ id: 'seed', count: 1, initial: true }]
      },
      {
        id: 'chest_ug_1',
        code: 'C2',
        kind: 'chest',
        group: 'container',
        accessType: 'horiz8',
        icon: '🧰',
        name: '宝箱',
        layer: 1,
        x: 2,
        y: -3,
        z: 2,
        facing: 'S',
        opened: false,
        inspected: false,
        loot: [{ id: 'gem', count: 1, points: 10, initial: true }]
      },
      {
        id: 'chest_ug_2',
        code: 'C3',
        kind: 'chest',
        group: 'container',
        accessType: 'horiz8',
        icon: '🧰',
        name: '宝箱',
        layer: 2,
        x: 2,
        y: -8,
        z: 2,
        facing: 'S',
        opened: false,
        inspected: false,
        loot: [{ id: 'gem', count: 1, points: 30, initial: true }]
      },
      {
        id: 'chest_ug_3',
        code: 'C4',
        kind: 'chest',
        group: 'container',
        accessType: 'horiz8',
        icon: '🧰',
        name: '宝箱',
        layer: 3,
        x: 2,
        y: -13,
        z: 2,
        facing: 'S',
        opened: false,
        inspected: false,
        loot: [{ id: 'gem', count: 1, points: 50, initial: true }]
      },
      {
        id: 'chest_ug_4',
        code: 'C5',
        kind: 'chest',
        group: 'container',
        accessType: 'horiz8',
        icon: '🧰',
        name: '宝箱',
        layer: 4,
        x: 2,
        y: -18,
        z: 2,
        facing: 'S',
        opened: false,
        inspected: false,
        loot: [{ id: 'gem', count: 1, points: 80, initial: true }]
      },
      {
        id: 'chest_ug_5',
        code: 'C6',
        kind: 'chest',
        group: 'container',
        accessType: 'horiz8',
        icon: '🧰',
        name: '宝箱',
        layer: 5,
        x: 2,
        y: -23,
        z: 2,
        facing: 'S',
        opened: false,
        inspected: false,
        loot: [{ id: 'gem', count: 1, points: 100, initial: true }]
      }
    ];
  }

  VW.items = [];
  VW.chests = createDefaultChests();
  VW.naturalSprings = createDefaultNaturalSprings();
  VW.natureObjects = createDefaultNatureObjects();
  VW.structures = [];
  VW.entities = [];

  const STRUCTURE_DEFAULT_NAMES = Object.freeze({
    bed: 'ねどこ',
    shelter: 'かこい',
    hut: 'こや',
    step: 'あしば',
    marker: 'めじるし'
  });

  const STRUCTURE_MAX_INVESTED_MATERIALS = 12;

  function sanitizeStructureEntry(raw, idx = 0) {
    if (!raw || typeof raw !== 'object') return null;
    const allowedTypes = ['bed', 'shelter', 'hut', 'step', 'marker'];
    const rawType = String(raw.structureType || (raw.design && raw.design.style) || 'marker').trim().toLowerCase();
    const structureType = allowedTypes.includes(rawType) ? rawType : 'marker';
    const rawPlanned = String(raw.plannedType || raw.structureType || (raw.design && raw.design.style) || structureType).trim().toLowerCase();
    const plannedType = allowedTypes.includes(rawPlanned) ? rawPlanned : structureType;
    const buildState = String(raw.buildState || '').trim().toLowerCase() === 'building' ? 'building' : 'built';
    const rawStyle = String((raw.design && raw.design.style) || structureType).trim().toLowerCase();
    const style = allowedTypes.includes(rawStyle) ? rawStyle : structureType;
    const rawColor = String((raw.design && raw.design.color) || '#8b5a2b').trim();
    const color = /^#[0-9a-f]{6}$/i.test(rawColor) ? rawColor.toLowerCase() : '#8b5a2b';
    const defaultName = STRUCTURE_DEFAULT_NAMES[structureType] || 'めじるし';
    const safeName = String(raw.name || '').replace(/\s+/g, ' ').trim().slice(0, 16) || defaultName;
    const safeIntent = String(raw.intent || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    const id = String(raw.id || `struct_${idx + 1}`).trim() || `struct_${idx + 1}`;
    const code = String(raw.code || `S${idx + 1}`).trim().toUpperCase() || `S${idx + 1}`;
    const x = Math.round(Number(raw.x) || 0);
    const y = Math.max(CONST.MIN_Y, Math.min(CONST.MAX_Y, Math.round(Number(raw.y) || 0)));
    const z = Math.round(Number(raw.z) || 0);
    const isBuilding = (buildState === 'building');
    const climbable = isBuilding
      ? false
      : ((raw.climbable !== undefined) ? Boolean(raw.climbable) : (structureType === 'step'));
    const rawSleepTier = Number(raw.sleepTier);
    const sleepTier = isBuilding
      ? 0
      : (Number.isFinite(rawSleepTier) && rawSleepTier >= 2 && rawSleepTier <= 4
        ? Math.floor(rawSleepTier)
        : (structureType === 'bed' ? 2 : (structureType === 'shelter' ? 3 : (structureType === 'hut' ? 4 : 0))));
    const rawInvested = Array.isArray(raw.investedMaterials)
      ? raw.investedMaterials
      : (Array.isArray(raw.materials) ? raw.materials : []);
    const investedMaterials = rawInvested
      .map(m => String(m || '').trim())
      .filter(Boolean)
      .slice(0, STRUCTURE_MAX_INVESTED_MATERIALS);
    const materials = investedMaterials.slice();
    const builtDay = Math.max(1, Math.floor(Number(raw.builtDay) || 1));
    const rawDurTier = Number(raw.durabilityTier);
    const durabilityTier = isBuilding
      ? 1
      : ((Number.isFinite(rawDurTier) && rawDurTier >= 1 && rawDurTier <= 5) ? Math.floor(rawDurTier) : 1);
    const rawMaxDur = Number(raw.maxDurability);
    const maxDurability = isBuilding
      ? 20
      : ((Number.isFinite(rawMaxDur) && rawMaxDur > 0) ? Math.floor(rawMaxDur) : (durabilityTier * 20));
    const rawDur = Number(raw.durability);
    const durability = isBuilding
      ? maxDurability
      : ((Number.isFinite(rawDur) && rawDur >= 0) ? Math.min(maxDurability, Math.floor(rawDur)) : maxDurability);
    return {
      id,
      code,
      name: safeName,
      intent: safeIntent,
      buildState,
      plannedType,
      structureType,
      materials,
      investedMaterials,
      design: { style, color },
      x,
      y,
      z,
      climbable,
      sleepTier,
      durabilityTier,
      maxDurability,
      durability,
      builtDay
    };
  }

  function getStructures() {
    return Array.isArray(VW.structures) ? VW.structures : [];
  }

  function getStructureAt(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    const list = getStructures();
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (s && Math.round(s.x) === ix && Math.round(s.y) === iy && Math.round(s.z) === iz) {
        return s;
      }
    }
    return null;
  }

  function formatStructureLabel(obj, withCode = true) {
    if (!obj) return 'めじるし';
    const name = obj.name || STRUCTURE_DEFAULT_NAMES[obj.structureType] || 'めじるし';
    const code = obj.code ? String(obj.code).toUpperCase() : '';
    return (withCode && code) ? `[${code}]${name}` : name;
  }

  function findStructureByTarget(rawTarget) {
    const raw = String(rawTarget || '').trim();
    if (!raw || raw === 'なし') return null;
    const upper = raw.toUpperCase();
    const lower = raw.toLowerCase();
    const list = getStructures();
    if (!list.length) return null;

    // 1. コード一致（[S1] / S1）
    const codeM = upper.match(/\[?(S\d+)\]?/);
    if (codeM) {
      const hitCode = list.find(s => s && String(s.code || '').toUpperCase() === codeM[1]);
      if (hitCode) return hitCode;
    }

    // 2. ID一致・名前完全一致
    const cleaned = raw.replace(/^\[S\d+\]\s*/i, '').trim();
    const cleanedLower = cleaned.toLowerCase();
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s) continue;
      if (String(s.id || '').toLowerCase() === lower) return s;
      const nm = String(s.name || '').trim();
      if (nm && (nm === raw || nm === cleaned || nm.toLowerCase() === cleanedLower)) return s;
    }

    // 3. 最長一致
    let best = null;
    let bestLen = 0;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s) continue;
      const nm = String(s.name || '').trim();
      if (nm && nm.length >= 2 && (raw.includes(nm) || cleaned.includes(nm))) {
        if (nm.length > bestLen) {
          best = s;
          bestLen = nm.length;
        }
      }
    }
    return best;
  }

  function findAdjacentStructures8(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    const list = getStructures();
    const hits = [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s) continue;
      if (Math.round(s.y) !== iy) continue;
      const dx = Math.abs(Math.round(s.x) - ix);
      const dz = Math.abs(Math.round(s.z) - iz);
      if (dx <= 1 && dz <= 1 && (dx !== 0 || dz !== 0)) {
        hits.push(s);
      }
    }
    return hits;
  }

  function addStructure(entry) {
    if (!Array.isArray(VW.structures)) VW.structures = [];
    const safe = sanitizeStructureEntry(entry, VW.structures.length);
    if (!safe || !inBounds(safe.x, safe.y, safe.z)) return null;
    if (get(safe.x, safe.y, safe.z) !== B.AIR) return null;
    VW.structures.push(safe);
    set(safe.x, safe.y, safe.z, B.STRUCTURE);
    return safe;
  }

  function updateStructure(idOrCode, patch) {
    if (!Array.isArray(VW.structures) || !patch || typeof patch !== 'object') return null;
    const key = String(idOrCode || '').trim();
    if (!key) return null;
    const upper = key.toUpperCase();
    const idx = VW.structures.findIndex(s => s && (s.id === key || String(s.code || '').toUpperCase() === upper));
    if (idx < 0) return null;
    const cur = VW.structures[idx];
    const merged = Object.assign({}, cur, patch, {
      id: cur.id,
      code: cur.code,
      x: cur.x,
      y: cur.y,
      z: cur.z,
      design: Object.assign({}, cur.design || {}, (patch.design && typeof patch.design === 'object') ? patch.design : {})
    });
    const safe = sanitizeStructureEntry(merged, idx);
    if (!safe) return null;
    VW.structures[idx] = safe;
    return safe;
  }

  function removeStructure(idOrCode) {
    if (!Array.isArray(VW.structures)) return null;
    const key = String(idOrCode || '').trim();
    if (!key) return null;
    const upper = key.toUpperCase();
    const idx = VW.structures.findIndex(s => s && (s.id === key || String(s.code || '').toUpperCase() === upper));
    if (idx < 0) return null;
    const removed = VW.structures.splice(idx, 1)[0];
    if (removed) {
      const sx = Math.round(Number(removed.x) || 0);
      const sy = Math.round(Number(removed.y) || 0);
      const sz = Math.round(Number(removed.z) || 0);
      if (inBounds(sx, sy, sz) && get(sx, sy, sz) === B.STRUCTURE) {
        set(sx, sy, sz, B.AIR);
      }
    }
    return removed || null;
  }

  // Step 11-1：動く住人・生き物・敵対キャラの共通レイヤー（地形 grid 非改変・最大4体・E1〜E4重複禁止）
  const ENTITY_ALLOWED_FACTIONS = Object.freeze(['friendly', 'neutral', 'hostile']);
  const ENTITY_ALLOWED_STATES = Object.freeze(['idle', 'wander', 'friendly', 'alert', 'flee']);
  const ENTITY_ALLOWED_STYLES = Object.freeze(['resident', 'critter', 'seabird', 'hostile', 'box']);

  function normalizeEntityHexColor(rawColor, fallback) {
    const s = String(rawColor || '').trim();
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : fallback;
  }

  function pickAvailableEntityCode(preferredCode, usedCodes) {
    const maxN = Math.max(1, Number(CONST.MAX_ACTIVE_ENTITIES) || 4);
    const pref = String(preferredCode || '').trim().toUpperCase();
    const prefMatch = pref.match(/^E([1-9]\d*)$/);
    if (prefMatch) {
      const n = Number(prefMatch[1]);
      if (n >= 1 && n <= maxN && (!usedCodes || !usedCodes.has(pref))) {
        return pref;
      }
    }
    for (let i = 1; i <= maxN; i++) {
      const cand = `E${i}`;
      if (!usedCodes || !usedCodes.has(cand)) return cand;
    }
    return null;
  }

  function sanitizeEntityEntry(raw, idx = 0, usedCodes = null, usedIds = null) {
    if (!raw || typeof raw !== 'object') return null;
    const rawFaction = String(raw.faction || 'neutral').trim().toLowerCase();
    const faction = ENTITY_ALLOWED_FACTIONS.includes(rawFaction) ? rawFaction : 'neutral';
    const rawState = String(raw.state || 'idle').trim().toLowerCase();
    const state = ENTITY_ALLOWED_STATES.includes(rawState) ? rawState : 'idle';
    const code = pickAvailableEntityCode(raw.code || `E${idx + 1}`, usedCodes);
    if (!code) return null;

    let id = String(raw.id || '').trim().slice(0, 48);
    if (!id) id = `ent_${code.toLowerCase()}_${idx + 1}`;
    if (usedIds && usedIds.has(id)) {
      let suffix = 2;
      while (usedIds.has(`${id}_${suffix}`)) suffix++;
      id = `${id}_${suffix}`;
    }

    const kind = String(raw.kind || 'unknown_entity').trim().slice(0, 32) || 'unknown_entity';
    const name = String(raw.name || 'いきもの').trim().slice(0, 16) || 'いきもの';
    const icon = String(raw.icon || (faction === 'friendly' ? '🧑' : (faction === 'hostile' ? '👻' : '🐾'))).trim().slice(0, 4) || '🐾';

    const x = Number.isFinite(Number(raw.x)) ? Math.round(Number(raw.x)) : 0;
    const y = Number.isFinite(Number(raw.y)) ? Math.round(Number(raw.y)) : 0;
    const z = Number.isFinite(Number(raw.z)) ? Math.round(Number(raw.z)) : 0;
    const rotY = Number.isFinite(Number(raw.rotY)) ? Number(raw.rotY) : 0;

    const maxHp = Math.max(1, Math.min(20, Math.floor(Number.isFinite(Number(raw.maxHp)) ? Number(raw.maxHp) : 3)));
    const hpRaw = Number.isFinite(Number(raw.hp)) ? Math.floor(Number(raw.hp)) : maxHp;
    const hp = Math.max(0, Math.min(maxHp, hpRaw));
    const affinityRaw = Number.isFinite(Number(raw.affinity)) ? Math.round(Number(raw.affinity)) : 0;
    const affinity = Math.max(-5, Math.min(5, affinityRaw));
    const cooldown = Math.max(0, Math.min(99, Math.floor(Number(raw.cooldown) || 0)));
    const discovered = Boolean(raw.discovered);
    const lastInteractDay = Math.max(0, Math.floor(Number(raw.lastInteractDay) || 0));
    const spawnDay = Math.max(1, Math.floor(Number(raw.spawnDay) || 1));

    const defaultStyle = faction === 'friendly' ? 'resident' : (faction === 'hostile' ? 'hostile' : 'critter');
    const defaultColor = faction === 'friendly' ? '#38bdf8' : (faction === 'hostile' ? '#7c3aed' : '#f59e0b');
    const defaultAccent = faction === 'friendly' ? '#fef08a' : (faction === 'hostile' ? '#ef4444' : '#fde68a');
    const rawDesign = (raw.design && typeof raw.design === 'object') ? raw.design : {};
    const rawStyle = String(rawDesign.style || defaultStyle).trim().toLowerCase();
    const style = ENTITY_ALLOWED_STYLES.includes(rawStyle) ? rawStyle : defaultStyle;
    const scaleRaw = Number(rawDesign.scale);
    const scale = Number.isFinite(scaleRaw) ? Math.max(0.55, Math.min(1.25, scaleRaw)) : (faction === 'neutral' ? 0.72 : 0.92);

    if (usedCodes) usedCodes.add(code);
    if (usedIds) usedIds.add(id);

    return {
      id,
      code,
      kind,
      faction,
      name,
      icon,
      x,
      y,
      z,
      rotY,
      hp,
      maxHp,
      affinity,
      state,
      cooldown,
      discovered,
      lastInteractDay,
      spawnDay,
      design: {
        style,
        color: normalizeEntityHexColor(rawDesign.color, defaultColor),
        accentColor: normalizeEntityHexColor(rawDesign.accentColor, defaultAccent),
        scale
      }
    };
  }

  function getEntities() {
    return Array.isArray(VW.entities) ? VW.entities : [];
  }

  function getEntityAt(x, y, z, ignoreId = null) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    const ignoreKey = ignoreId ? String(ignoreId).trim() : '';
    const list = getEntities();
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e) continue;
      if (ignoreKey && (e.id === ignoreKey || String(e.code || '').toUpperCase() === ignoreKey.toUpperCase())) continue;
      if (Math.round(e.x) === ix && Math.round(e.y) === iy && Math.round(e.z) === iz) return e;
    }
    return null;
  }

  function findAdjacentEntities8(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    const list = getEntities();
    const hits = [];
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e) continue;
      if (Math.round(e.y) !== iy) continue;
      const dx = Math.abs(Math.round(e.x) - ix);
      const dz = Math.abs(Math.round(e.z) - iz);
      if (dx <= 1 && dz <= 1 && (dx !== 0 || dz !== 0)) {
        hits.push(e);
      }
    }
    return hits;
  }

  function formatEntityLabel(obj, withCode = true) {
    if (!obj) return 'いきもの';
    const name = String(obj.name || 'いきもの').trim() || 'いきもの';
    const code = String(obj.code || '').trim().toUpperCase();
    return (withCode && code) ? `[${code}]${name}` : name;
  }

  function findEntityByTarget(rawTarget) {
    const s = String(rawTarget || '').trim();
    if (!s) return null;
    const list = getEntities();
    if (!list.length) return null;
    const upper = s.toUpperCase();
    const codeMatch = upper.match(/\[?(E[1-9]\d*)\]?/);
    if (codeMatch) {
      const hitByCode = list.find(e => e && String(e.code || '').toUpperCase() === codeMatch[1]);
      if (hitByCode) return hitByCode;
    }
    const low = s.toLowerCase();
    const exactHit = list.find(e => {
      if (!e) return false;
      const idLow = String(e.id || '').toLowerCase();
      const nameLow = String(e.name || '').toLowerCase();
      const lblLow = formatEntityLabel(e, true).toLowerCase();
      return low === idLow || low === nameLow || low === lblLow;
    });
    if (exactHit) return exactHit;

    let best = null;
    let bestLen = 0;
    list.forEach(e => {
      if (!e) return;
      const name = String(e.name || '').trim();
      if (!name) return;
      const nameLow = name.toLowerCase();
      if (low.includes(nameLow) && nameLow.length > bestLen) {
        best = e;
        bestLen = nameLow.length;
      }
    });
    return best;
  }

  function addEntity(entry) {
    if (!Array.isArray(VW.entities)) VW.entities = [];
    const maxN = Math.max(1, Number(CONST.MAX_ACTIVE_ENTITIES) || 4);
    if (VW.entities.length >= maxN) return null;
    const usedCodes = new Set(VW.entities.map(e => e && String(e.code || '').toUpperCase()).filter(Boolean));
    const usedIds = new Set(VW.entities.map(e => e && String(e.id || '')).filter(Boolean));
    const safe = sanitizeEntityEntry(entry, VW.entities.length, usedCodes, usedIds);
    if (!safe || !inBounds(safe.x, safe.y, safe.z)) return null;
    if (getEntityAt(safe.x, safe.y, safe.z)) return null;
    VW.entities.push(safe);
    return safe;
  }

  function updateEntity(idOrCode, patch) {
    if (!Array.isArray(VW.entities) || !patch || typeof patch !== 'object') return null;
    const key = String(idOrCode || '').trim();
    if (!key) return null;
    const upper = key.toUpperCase();
    const idx = VW.entities.findIndex(e => e && (e.id === key || String(e.code || '').toUpperCase() === upper));
    if (idx < 0) return null;
    const cur = VW.entities[idx];
    const nextX = Number.isFinite(Number(patch.x)) ? Math.round(Number(patch.x)) : cur.x;
    const nextY = Number.isFinite(Number(patch.y)) ? Math.round(Number(patch.y)) : cur.y;
    const nextZ = Number.isFinite(Number(patch.z)) ? Math.round(Number(patch.z)) : cur.z;
    if (!inBounds(nextX, nextY, nextZ)) return null;
    if ((nextX !== cur.x || nextY !== cur.y || nextZ !== cur.z) && getEntityAt(nextX, nextY, nextZ, cur.id)) {
      return null;
    }
    const merged = Object.assign({}, cur, patch, {
      id: cur.id,
      code: cur.code,
      x: nextX,
      y: nextY,
      z: nextZ,
      design: Object.assign({}, cur.design || {}, (patch.design && typeof patch.design === 'object') ? patch.design : {})
    });
    const safe = sanitizeEntityEntry(merged, idx);
    if (!safe) return null;
    VW.entities[idx] = safe;
    return safe;
  }

  function removeEntity(idOrCode) {
    if (!Array.isArray(VW.entities)) return null;
    const key = String(idOrCode || '').trim();
    if (!key) return null;
    const upper = key.toUpperCase();
    const idx = VW.entities.findIndex(e => e && (e.id === key || String(e.code || '').toUpperCase() === upper));
    if (idx < 0) return null;
    return VW.entities.splice(idx, 1)[0] || null;
  }

  function clearEntities() {
    const prevCount = Array.isArray(VW.entities) ? VW.entities.length : 0;
    VW.entities = [];
    return prevCount;
  }

  function isNaturalSpringAt(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    const list = Array.isArray(VW.naturalSprings) ? VW.naturalSprings : [];
    return list.some(sp => sp && Math.round(sp.x) === ix && Math.round(sp.y) === iy && Math.round(sp.z) === iz);
  }

  function getNatureSpec(typeIdOrObj) {
    if (!typeIdOrObj) return null;
    const key = (typeof typeIdOrObj === 'string') ? typeIdOrObj : typeIdOrObj.typeId;
    return (key && NATURE_CATALOG[key]) ? NATURE_CATALOG[key] : null;
  }

  function getNatureObjects() {
    return Array.isArray(VW.natureObjects) ? VW.natureObjects : [];
  }

  function getNatureObjectAt(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    const list = getNatureObjects();
    for (let i = 0; i < list.length; i++) {
      const obj = list[i];
      if (!obj) continue;
      const h = Math.max(1, Math.floor(Number(obj.h) || 1));
      if (ix === Math.round(obj.x) && iz === Math.round(obj.z) && iy >= Math.round(obj.y) && iy < Math.round(obj.y) + h) {
        return obj;
      }
    }
    return null;
  }

  function formatNatureLabel(obj, withCode = true) {
    if (!obj) return '自然物';
    const spec = getNatureSpec(obj);
    const name = obj.name || (spec && spec.name) || '自然物';
    const code = obj.code ? String(obj.code).toUpperCase() : '';
    return (withCode && code) ? `[${code}]${name}` : name;
  }

  function findNatureObjectByTarget(rawTarget) {
    const raw = String(rawTarget || '').trim();
    if (!raw || raw === 'なし') return null;
    const upper = raw.toUpperCase();
    const lower = raw.toLowerCase();
    const list = getNatureObjects();
    for (let i = 0; i < list.length; i++) {
      const obj = list[i];
      if (!obj) continue;
      const code = String(obj.code || '').toUpperCase();
      if (code && (upper === code || upper.includes(`[${code}]`) || new RegExp(`(^|[^A-Z0-9])${code}([^A-Z0-9]|$)`).test(upper))) {
        return obj;
      }
    }
    // 名前・別名の一致は「完全一致 → 最も長く一致した名前」の順で採用（例：「浮かぶ岩」が[N5]岩に横取りされない）
    let best = null;
    let bestLen = 0;
    for (let i = 0; i < list.length; i++) {
      const obj = list[i];
      if (!obj) continue;
      const spec = getNatureSpec(obj);
      const name = obj.name || (spec && spec.name) || '';
      const keys = [];
      if (name) keys.push(String(name));
      if (spec && Array.isArray(spec.aliases)) spec.aliases.forEach(a => { if (a) keys.push(String(a)); });
      for (let k = 0; k < keys.length; k++) {
        const keyLower = keys[k].toLowerCase();
        if (lower === keyLower) return obj;
        if (lower.includes(keyLower) && keyLower.length > bestLen) {
          best = obj;
          bestLen = keyLower.length;
        }
      }
    }
    return best;
  }

  // --- 自然物の調査結果ルール（時間帯5区分 × 月日）共通解決 ---
  // 時間帯キーの正規化：'夕' と '夕方'、英語キー（MORNING 等）を同じ区分へ揃える
  const NATURE_TIME_SLOT_ALIASES = {
    '朝': '朝', 'あさ': '朝', 'morning': '朝',
    '昼': '昼', 'ひる': '昼', 'day': '昼', 'noon': '昼', 'daytime': '昼',
    '夕': '夕方', '夕方': '夕方', 'ゆうがた': '夕方', 'evening': '夕方', 'dusk': '夕方',
    '夜': '夜', 'よる': '夜', 'night': '夜',
    '深夜': '深夜', 'しんや': '深夜', 'midnight': '深夜', 'late_night': '深夜', 'latenight': '深夜'
  };

  function normalizeNatureTimeSlot(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    return NATURE_TIME_SLOT_ALIASES[s] || NATURE_TIME_SLOT_ALIASES[s.toLowerCase()] || '';
  }

  // 現在の時間帯・月・日（月内の日）・天気を取得（brain.js の getTimePeriodInfo / getCalendarInfo / getWeatherKey を単一情報源として実行時に参照）
  function getNatureTimeContextNow() {
    const day = (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? Math.max(1, Math.floor(GAME_DAY)) : 1;
    const step = (typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? Math.max(0, Math.floor(TIME_STEP)) : 0;
    let time = '';
    let month = 0;
    let dayOfMonth = 0;
    let weather = 'sunny';
    try {
      if (typeof getTimePeriodInfo === 'function') {
        const tp = getTimePeriodInfo(step);
        time = normalizeNatureTimeSlot(tp && (tp.short || tp.label || tp.key));
      }
      if (typeof getCalendarInfo === 'function') {
        const cal = getCalendarInfo(day, step);
        month = Math.floor(Number(cal && cal.month) || 0);
        dayOfMonth = Math.floor(Number(cal && cal.dayOfMonth) || 0);
      }
      if (typeof window !== 'undefined' && typeof window.getWeatherKey === 'function') {
        weather = String(window.getWeatherKey() || 'sunny').trim().toLowerCase() || 'sunny';
      } else if (typeof getWeatherKey === 'function') {
        weather = String(getWeatherKey() || 'sunny').trim().toLowerCase() || 'sunny';
      }
    } catch (e) { /* 取得できない場合は条件なしルールのみ一致 */ }
    return { time, month, day: dayOfMonth, weather };
  }

  // investigateRules（配列）を上から順に見て、最初に一致したルールを返す（一致なしは null）
  //   条件キー：times（時間帯）/ months（月）/ days（月内の日）/ weathers（天気）。未指定・空配列は「制限なし」
  function resolveNatureInvestigateRule(specOrObj, timeCtx) {
    let spec = specOrObj;
    if (spec && !Array.isArray(spec.investigateRules) && spec.typeId) {
      const found = getNatureSpec(spec);
      if (found) spec = found;
    }
    if (typeof specOrObj === 'string') spec = getNatureSpec(specOrObj);
    const rules = (spec && Array.isArray(spec.investigateRules)) ? spec.investigateRules : [];
    if (!rules.length) return null;
    const ctxRaw = (timeCtx && typeof timeCtx === 'object') ? timeCtx : getNatureTimeContextNow();
    const ctxTime = normalizeNatureTimeSlot(ctxRaw.time);
    const ctxMonth = Math.floor(Number(ctxRaw.month) || 0);
    const ctxDay = Math.floor(Number(ctxRaw.day !== undefined ? ctxRaw.day : ctxRaw.dayOfMonth) || 0);
    const ctxWeather = String(ctxRaw.weather || '').trim().toLowerCase();
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      if (!r || typeof r !== 'object') continue;
      if (Array.isArray(r.times) && r.times.length > 0) {
        const slots = r.times.map(normalizeNatureTimeSlot).filter(Boolean);
        if (!ctxTime || !slots.includes(ctxTime)) continue;
      }
      if (Array.isArray(r.months) && r.months.length > 0) {
        if (!r.months.map(Number).includes(ctxMonth)) continue;
      }
      if (Array.isArray(r.days) && r.days.length > 0) {
        if (!r.days.map(Number).includes(ctxDay)) continue;
      }
      if (Array.isArray(r.weathers) && r.weathers.length > 0) {
        const ws = r.weathers.map(w => String(w || '').trim().toLowerCase()).filter(Boolean);
        if (!ctxWeather || !ws.includes(ctxWeather)) continue;
      }
      return r;
    }
    return null;
  }

  // 移動条件（accessMode）の取得。未登録・未指定は 'walk'
  function getNatureAccessMode(typeIdOrObj) {
    const spec = getNatureSpec(typeIdOrObj);
    const mode = spec && spec.accessMode;
    return NATURE_ACCESS_MODES.includes(mode) ? mode : 'walk';
  }

  function findAdjacentNatureObjects8(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    return getNatureObjects().filter(obj => {
      if (!obj) return false;
      if (Math.round(obj.y) !== iy) return false;
      const dx = Math.abs(ix - Math.round(obj.x));
      const dz = Math.abs(iz - Math.round(obj.z));
      return dx <= 1 && dz <= 1 && (dx !== 0 || dz !== 0);
    });
  }

  // --- 番号ID・名称の共通検索＆表記ヘルパー ---
  function normalizeCodeToken(raw) {
    return String(raw || '').trim().replace(/^\[|\]$/g, '').toUpperCase();
  }

  function getItemMeta(query) {
    const raw = String(query || '').trim();
    if (!raw) return null;
    const upper = normalizeCodeToken(raw);
    const codeMatch = upper.match(/\bI(\d+)\b/);
    const codeKey = codeMatch ? `I${codeMatch[1]}` : upper;
    for (let i = 0; i < ITEM_CATALOG.length; i++) {
      const it = ITEM_CATALOG[i];
      if (it.id === raw || it.code === codeKey || it.name === raw) return it;
    }
    const sorted = ITEM_CATALOG.slice().sort((a, b) => b.name.length - a.name.length);
    for (let i = 0; i < sorted.length; i++) {
      const it = sorted[i];
      if (raw.includes(it.name) || upper.includes(`[${it.code}]`)) return it;
    }
    return null;
  }

  function formatItemLabel(id, withCode = true) {
    const meta = getItemMeta(id);
    if (!meta) return String(id || '');
    return withCode ? `[${meta.code}]${meta.name}` : meta.name;
  }

  function isLegacyFacilitiesEnabled() {
    return Boolean(CONST.LEGACY_FACILITIES_ENABLED);
  }

  function getActiveBuildings() {
    if (!isLegacyFacilitiesEnabled()) return [];
    return BUILDINGS.filter(b => b && !b.fallenOut);
  }

  function getBuildingUnvisitedCode(b) {
    if (!b || b.isVehicle) return '';
    if (b.unvisitedCode) return String(b.unvisitedCode).toUpperCase();
    const nonVehicles = BUILDINGS.filter(x => x && !x.isVehicle);
    const idx = nonVehicles.findIndex(x => x.id === b.id);
    return `B${idx >= 0 ? (idx + 1) : 1}`;
  }

  function getBuildingById(id) {
    if (!id || !isLegacyFacilitiesEnabled()) return null;
    return BUILDINGS.find(b => b && b.id === id) || null;
  }

  function getBuildingByCode(code) {
    if (!isLegacyFacilitiesEnabled()) return null;
    const key = normalizeCodeToken(code);
    if (!key) return null;
    return BUILDINGS.find(b => {
      if (!b) return false;
      if (b.code && b.code.toUpperCase() === key) return true;
      const uCode = getBuildingUnvisitedCode(b);
      return Boolean(uCode && uCode === key);
    }) || null;
  }

  function findBuildingByTarget(rawTarget) {
    if (!isLegacyFacilitiesEnabled()) return null;
    const raw = String(rawTarget || '').trim();
    if (!raw || raw === 'なし') return null;
    const upper = raw.toUpperCase();
    for (let i = 0; i < BUILDINGS.length; i++) {
      const b = BUILDINGS[i];
      if (!b || b.fallenOut) continue;
      const codes = [String(b.code || '').toUpperCase(), getBuildingUnvisitedCode(b)].filter(Boolean);
      for (let c = 0; c < codes.length; c++) {
        const code = codes[c];
        if (upper === code || upper.includes(`[${code}]`) || new RegExp(`(^|[^A-Z0-9])${code}([^A-Z0-9]|$)`).test(upper)) {
          return b;
        }
      }
    }
    for (let i = 0; i < BUILDINGS.length; i++) {
      const b = BUILDINGS[i];
      if (!b || b.fallenOut) continue;
      if (raw.includes(b.name)) return b;
      if (Array.isArray(b.aliases) && b.aliases.some(a => a && raw.includes(a))) return b;
    }
    return null;
  }

  function formatBuildingLabel(b, withCode = true, withCategory = false) {
    if (!b) return '建物';
    const base = (withCode && b.code) ? `[${b.code}]${b.name}` : b.name;
    return (withCategory && b.category) ? `${b.category}${base}` : base;
  }

  function ensureChestCode(ch, idxFallback = 0) {
    if (!ch) return 'C1';
    if (ch.code && /^C\d+$/i.test(String(ch.code))) {
      ch.code = String(ch.code).toUpperCase();
      return ch.code;
    }
    if (ch.id && DEFAULT_CHEST_CODES[ch.id]) {
      ch.code = DEFAULT_CHEST_CODES[ch.id];
      return ch.code;
    }
    ch.code = `C${idxFallback + 1}`;
    return ch.code;
  }

  function getChestByCode(rawTarget) {
    const raw = String(rawTarget || '').trim().toUpperCase();
    if (!raw) return null;
    const m = raw.match(/\[?(C\d+)\]?/);
    if (!m) return null;
    const code = m[1];
    return getChests().find(c => c && String(c.code || '').toUpperCase() === code) || null;
  }

  function formatChestLabel(ch, withCode = true) {
    if (!ch) return '宝箱';
    const code = ensureChestCode(ch, 0);
    return withCode ? `[${code}]宝箱` : '宝箱';
  }

  function inBounds(x, y, z) {
    return x >= CONST.MIN_X && x <= CONST.MAX_X
      && y >= CONST.MIN_Y && y <= CONST.MAX_Y
      && z >= CONST.MIN_Z && z <= CONST.MAX_Z;
  }

  function idxOf(x, y, z) {
    return ((x - CONST.MIN_X) * CONST.SIZE_Y + (y - CONST.MIN_Y)) * CONST.SIZE_Z + (z - CONST.MIN_Z);
  }

  function isLandXZ(x, z) {
    return x >= CONST.MIN_X && x <= CONST.MAX_X && z >= CONST.MIN_Z && z <= CONST.MAX_Z;
  }

  function isSeaXZ(x, z) {
    return !isLandXZ(x, z)
      && x >= CONST.SEA_MIN_X && x <= CONST.SEA_MAX_X
      && z >= CONST.SEA_MIN_Z && z <= CONST.SEA_MAX_Z;
  }

  function isWaterfallXZ(x, z) {
    return x < CONST.SEA_MIN_X || x > CONST.SEA_MAX_X || z < CONST.SEA_MIN_Z || z > CONST.SEA_MAX_Z;
  }

  function voxelToWorldX(x) { return (x - 2) * CONST.SUB_SIZE; }
  function voxelToWorldY(y) { return y * CONST.SUB_SIZE; }
  function voxelToWorldZ(z) { return (z - 2) * CONST.SUB_SIZE; }

  function getFootprintBounds(wRank) {
    const w = Math.max(1, Math.min(5, Math.round(wRank || 1)));
    return { minOff: -Math.floor((w - 1) / 2), maxOff: Math.floor(w / 2) };
  }

  function getFootprintRect(x, z, wRank) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    const minX = Math.round(x) + minOff;
    const maxX = Math.round(x) + maxOff;
    const minZ = Math.round(z) + minOff;
    const maxZ = Math.round(z) + maxOff;
    return {
      minX, maxX, minZ, maxZ,
      centerWX: ((minX + maxX) * 0.5 - 2) * CONST.SUB_SIZE,
      centerWZ: ((minZ + maxZ) * 0.5 - 2) * CONST.SUB_SIZE
    };
  }

  function getEdgeDist(ax, az, wA, bx, bz, wB) {
    const rA = getFootprintRect(ax, az, wA);
    const rB = getFootprintRect(bx, bz, wB);
    const dx = Math.max(0, rB.minX - rA.maxX, rA.minX - rB.maxX);
    const dz = Math.max(0, rB.minZ - rA.maxZ, rA.minZ - rB.maxZ);
    return dx + dz;
  }

  function getChebyshevDist(ax, az, wA, bx, bz, wB) {
    const rA = getFootprintRect(ax, az, wA);
    const rB = getFootprintRect(bx, bz, wB);
    const dx = Math.max(0, rB.minX - rA.maxX, rA.minX - rB.maxX);
    const dz = Math.max(0, rB.minZ - rA.maxZ, rA.minZ - rB.maxZ);
    return Math.max(dx, dz);
  }

  function getChebyshevDistToCell(ax, az, wA, cx, cz) {
    const r = getFootprintRect(ax, az, wA);
    const dx = Math.max(0, cx - r.maxX, r.minX - cx);
    const dz = Math.max(0, cz - r.maxZ, r.minZ - cz);
    return Math.max(dx, dz);
  }

  function getAngleBetween(ax, az, wA, bx, bz, wB) {
    const rA = getFootprintRect(ax, az, wA);
    const rB = getFootprintRect(bx, bz, wB);
    return Math.atan2(rB.centerWX - rA.centerWX, rB.centerWZ - rA.centerWZ);
  }

  function getDirNameBetween(ax, az, wA, bx, bz, wB) {
    const rA = getFootprintRect(ax, az, wA);
    const rB = getFootprintRect(bx, bz, wB);
    const dx = rB.centerWX - rA.centerWX;
    const dz = rB.centerWZ - rA.centerWZ;
    if (Math.hypot(dx, dz) < 0.01) return '同位置';
    const ns = dz < -0.15 ? '北' : (dz > 0.15 ? '南' : '');
    const ew = dx > 0.15 ? '東' : (dx < -0.15 ? '西' : '');
    return (ns + ew) || '正面';
  }

  function getFrontEdgeOffset(dx, dz, wRank) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    return {
      ox: dx > 0 ? (maxOff + 1) : (dx < 0 ? (minOff - 1) : 0),
      oz: dz > 0 ? (maxOff + 1) : (dz < 0 ? (minOff - 1) : 0)
    };
  }

  // --- 隣接判定（6面 ／ 横4面 ／ 同高度周囲8面） ---
  function isFaceAdjacent6(ax, ay, az, bx, by, bz) {
    const d = Math.abs(Math.round(ax) - Math.round(bx))
      + Math.abs(Math.round(ay) - Math.round(by))
      + Math.abs(Math.round(az) - Math.round(bz));
    return d === 1;
  }

  function isHorizAdjacent4(ax, ay, az, bx, by, bz) {
    if (Math.round(ay) !== Math.round(by)) return false;
    const d = Math.abs(Math.round(ax) - Math.round(bx))
      + Math.abs(Math.round(az) - Math.round(bz));
    return d === 1;
  }

  function isHorizAdjacent8(ax, ay, az, bx, by, bz) {
    if (Math.round(ay) !== Math.round(by)) return false;
    const dx = Math.abs(Math.round(ax) - Math.round(bx));
    const dz = Math.abs(Math.round(az) - Math.round(bz));
    return dx <= 1 && dz <= 1 && (dx !== 0 || dz !== 0);
  }

  // --- 建物（家・施設・乗り物）の座標・乗降面判定＆移動ヘルパー ---
  function getBuildingAt(x, y, z) {
    if (!isLegacyFacilitiesEnabled()) return null;
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    for (let i = 0; i < BUILDINGS.length; i++) {
      const b = BUILDINGS[i];
      if (!b || b.fallenOut) continue;
      const by = Number.isFinite(b.y) ? b.y : (b.baseY || 0);
      if (ix === b.x && iy === by && iz === b.z) return b;
    }
    return null;
  }

  function isInsideBuilding(x, y, z, spot = null) {
    const b = getBuildingAt(x, y, z);
    if (!b) return false;
    return spot ? (b.id === spot.id) : true;
  }

  function moveBuildingTo(bld, nx, ny, nz) {
    if (!bld || bld.fallenOut) return false;
    const ix = Math.round(nx), iy = Math.round(ny), iz = Math.round(nz);
    if (!inBounds(ix, iy, iz)) return false;
    const ox = Math.round(bld.x);
    const oy = Math.round(Number.isFinite(bld.y) ? bld.y : (bld.baseY || 0));
    const oz = Math.round(bld.z);
    if (ix === ox && iy === oy && iz === oz) return true;
    if (isSolid(ix, iy, iz)) return false;
    if (get(ox, oy, oz) === B.BUILDING) set(ox, oy, oz, B.AIR);
    bld.x = ix;
    bld.y = iy;
    bld.baseY = iy;
    bld.z = iz;
    set(ix, iy, iz, B.BUILDING);
    return true;
  }

  function isAtBuildingEntrance(x, y, z, spot) {
    if (!spot || spot.fallenOut) return false;
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    const by = Number.isFinite(spot.y) ? spot.y : (spot.baseY || 0);

    if (spot.boardFaces === 'horiz8') {
      const dx = Math.abs(ix - spot.x);
      const dz = Math.abs(iz - spot.z);
      if (dx > 1 || dz > 1 || (dx === 0 && dz === 0)) return false;
      if (iy === by) return true;
      return Boolean(spot.allowVerticalBoard && Math.abs(iy - by) <= 1);
    }

    const faces = Array.isArray(spot.entrances) && spot.entrances.length ? spot.entrances : [spot.frontDir || 'E'];
    for (let i = 0; i < faces.length; i++) {
      const v = FACE_VECTORS[faces[i]];
      if (!v) continue;
      if (ix !== spot.x + v.dx || iz !== spot.z + v.dz) continue;
      if (iy === by + v.dy) return true;
      if (v.dy === 0 && iy === by - 1 && !isSolid(ix, by, iz)) return true;
    }
    return false;
  }

  function isAtBuildingDiagonalEntrance(x, y, z, spot) {
    if (!spot || spot.fallenOut) return false;
    if (spot.boardFaces === 'horiz8') return false;
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    const by = Number.isFinite(spot.y) ? spot.y : (spot.baseY || 0);
    if (iy !== by && iy !== by - 1) return false;
    const faces = Array.isArray(spot.entrances) && spot.entrances.length ? spot.entrances : [spot.frontDir || 'E'];
    for (let i = 0; i < faces.length; i++) {
      const v = FACE_VECTORS[faces[i]];
      if (!v || v.dy !== 0) continue;
      const ex = spot.x + v.dx;
      const ez = spot.z + v.dz;
      if (isSolid(ex, by, ez)) continue;
      const isDiagFront = (v.dx !== 0)
        ? (ix === ex && Math.abs(iz - spot.z) === 1)
        : (iz === ez && Math.abs(ix - spot.x) === 1);
      if (!isDiagFront) continue;
      if (iy === by - 1 && isSolid(ix, by, iz)) continue;
      return true;
    }
    return false;
  }

  function isAtFacilityFront(x, y, z, wRank, spot) {
    return isAtBuildingEntrance(x, y, z, spot);
  }

  function canEnterBuildingFrom(fromX, fromY, fromZ, toX, toY, toZ) {
    const ix = Math.round(toX), iy = Math.round(toY), iz = Math.round(toZ);
    const fx = Math.round(fromX), fy = Math.round(fromY), fz = Math.round(fromZ);
    let b = getBuildingAt(ix, iy, iz);
    if (!b && iy === fy && (ix !== fx || iz !== fz)) {
      const upperB = getBuildingAt(ix, iy + 1, iz);
      if (upperB && !(upperB.boardFaces === 'horiz8' && !upperB.allowVerticalBoard)) {
        b = upperB;
      }
    }
    if (!b || b.accessType !== 'enter') return null;
    if (isAtBuildingEntrance(fx, fy, fz, b)) return b;
    if (isAtBuildingDiagonalEntrance(fx, fy, fz, b)) return b;
    return null;
  }

  function canExitBuildingTo(fromX, fromY, fromZ, toX, toY, toZ) {
    const b = getBuildingAt(fromX, fromY, fromZ);
    if (!b || b.accessType !== 'enter') return true;
    const ix = Math.round(toX), iy = Math.round(toY), iz = Math.round(toZ);
    const by = Number.isFinite(b.y) ? b.y : (b.baseY || 0);

    if (b.exitFaces === 'horiz8') {
      const dx = Math.abs(ix - b.x);
      const dz = Math.abs(iz - b.z);
      if (dx > 1 || dz > 1 || (dx === 0 && dz === 0)) return false;
      if (iy === by) return true;
      return Boolean(b.allowVerticalExit && Math.abs(iy - by) <= 1);
    }

    return isAtBuildingEntrance(ix, iy, iz, b);
  }

  // 気球着陸禁止判定：建物・宝箱から1分割ブロック間（周囲8方向＋真上）を空けないと着陸不可
  function isBalloonLandingForbidden(x, y, z, ignoreBuildingId = 'balloon') {
    if (!isLegacyFacilitiesEnabled()) return false;
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);

    for (let i = 0; i < BUILDINGS.length; i++) {
      const b = BUILDINGS[i];
      if (!b || b.fallenOut || (ignoreBuildingId && b.id === ignoreBuildingId)) continue;
      const by = Number.isFinite(b.y) ? Math.round(b.y) : Math.round(b.baseY || 0);
      if (Math.abs(ix - b.x) <= 1 && Math.abs(iz - b.z) <= 1 && (iy === by || iy === by + 1)) {
        return true;
      }
    }

    const chests = getChests();
    for (let i = 0; i < chests.length; i++) {
      const c = chests[i];
      if (!c) continue;
      const cy = Math.round(Number(c.y) || 0);
      if (Math.abs(ix - c.x) <= 1 && Math.abs(iz - c.z) <= 1 && (iy === cy || iy === cy + 1)) {
        return true;
      }
    }

    return false;
  }

  // --- 宝箱グループ ---
  function getChests() {
    if (!isLegacyFacilitiesEnabled()) return [];
    return Array.isArray(VW.chests) ? VW.chests : [];
  }

  function getChestAt(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    return getChests().find(c => c && c.x === ix && c.y === iy && c.z === iz) || null;
  }

  function isChestExposed(ch) {
    if (!ch) return false;
    const x = Math.round(ch.x), y = Math.round(ch.y), z = Math.round(ch.z);
    return get(x + 1, y, z) === B.AIR || get(x - 1, y, z) === B.AIR
      || get(x, y + 1, z) === B.AIR || get(x, y - 1, z) === B.AIR
      || get(x, y, z + 1) === B.AIR || get(x, y, z - 1) === B.AIR;
  }

  function findAdjacentChests6(x, y, z) {
    return getChests().filter(c => c && isFaceAdjacent6(x, y, z, c.x, c.y, c.z));
  }

  function findAdjacentChests4(x, y, z) {
    return getChests().filter(c => c && isHorizAdjacent4(x, y, z, c.x, c.y, c.z));
  }

  function findAdjacentChests8(x, y, z) {
    return getChests().filter(c => c && isHorizAdjacent8(x, y, z, c.x, c.y, c.z));
  }

  function takeChestOut(chestId) {
    if (!chestId || !Array.isArray(VW.chests)) return null;
    const idx = VW.chests.findIndex(c => c && c.id === chestId);
    if (idx < 0) return null;
    const ch = VW.chests[idx];
    if (get(ch.x, ch.y, ch.z) === B.CHEST) {
      set(ch.x, ch.y, ch.z, B.AIR);
    }
    VW.chests.splice(idx, 1);
    return JSON.parse(JSON.stringify(ch));
  }

  function placeChestAt(chestData, x, y, z, facing = null) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    if (!inBounds(ix, iy, iz) || isSolid(ix, iy, iz)) return null;
    if (!Array.isArray(VW.chests)) VW.chests = [];
    const base = (chestData && typeof chestData === 'object') ? JSON.parse(JSON.stringify(chestData)) : {};
    const placed = {
      id: String(base.id || `chest_${Date.now()}`),
      code: base.code || DEFAULT_CHEST_CODES[base.id] || `C${VW.chests.length + 1}`,
      kind: String(base.kind || 'chest'),
      group: 'container',
      accessType: 'horiz8',
      icon: String(base.icon || '🧰'),
      name: '宝箱',
      layer: Number.isFinite(Number(base.layer)) ? Math.round(Number(base.layer)) : 0,
      x: ix,
      y: iy,
      z: iz,
      facing: String(facing || base.facing || 'W'),
      opened: false,
      inspected: Boolean(base.inspected || base.opened),
      loot: Array.isArray(base.loot) ? base.loot : []
    };
    ensureChestCode(placed, VW.chests.length);
    VW.chests.push(placed);
    set(ix, iy, iz, B.CHEST);
    return placed;
  }

  function get(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    if (!inBounds(ix, iy, iz)) return B.AIR;
    return grid[idxOf(ix, iy, iz)];
  }

  function set(x, y, z, blockId) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    if (!inBounds(ix, iy, iz)) return false;
    grid[idxOf(ix, iy, iz)] = blockId;
    return true;
  }

  function isSolid(x, y, z) { return get(x, y, z) !== B.AIR; }
  function isOpaqueTerrain(x, y, z) {
    const id = get(x, y, z);
    return id !== B.AIR && id !== B.BUILDING && id !== B.SPRING && id !== B.SIGN && id !== B.CHEST && id !== B.NATURE && id !== B.STRUCTURE;
  }
  function isLooseSoil(x, y, z) { return get(x, y, z) === B.LOOSE_SOIL; }
  function isBuilding(x, y, z) { return get(x, y, z) === B.BUILDING; }
  function isGem(x, y, z) { return get(x, y, z) === B.GEM; }
  function isSpringBlock(x, y, z) { return get(x, y, z) === B.SPRING; }
  function isSignBlock(x, y, z) { return get(x, y, z) === B.SIGN; }
  function isChestBlock(x, y, z) { return get(x, y, z) === B.CHEST; }
  function isNatureBlock(x, y, z) { return get(x, y, z) === B.NATURE; }
  function isStructureBlock(x, y, z) { return get(x, y, z) === B.STRUCTURE; }

  function getSignPos() {
    if (!isLegacyFacilitiesEnabled()) return null;
    if (inBounds(SIGN_SPOT.x, SIGN_SPOT.y, SIGN_SPOT.z) && get(SIGN_SPOT.x, SIGN_SPOT.y, SIGN_SPOT.z) === B.SIGN) {
      return { x: SIGN_SPOT.x, y: SIGN_SPOT.y, z: SIGN_SPOT.z };
    }
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let y = CONST.MIN_Y; y <= CONST.MAX_Y; y++) {
        for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
          if (grid[idxOf(x, y, z)] === B.SIGN) {
            SIGN_SPOT.x = x;
            SIGN_SPOT.y = y;
            SIGN_SPOT.z = z;
            return { x, y, z };
          }
        }
      }
    }
    return null;
  }

  function getBuildingNameAt(x, z, y = 0) {
    const b = getBuildingAt(x, y, z) || BUILDINGS.find(sp => sp && !sp.fallenOut && sp.x === Math.round(x) && sp.z === Math.round(z));
    return b ? b.name : '建物';
  }

  function isWaterProtected() {
    return false;
  }

  function isNatureSupportBlock(x, y, z) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    if (!inBounds(ix, iy + 1, iz)) return false;
    if (grid[idxOf(ix, iy + 1, iz)] !== B.NATURE) return false;
    const aboveObj = getNatureObjectAt(ix, iy + 1, iz);
    if (!aboveObj) return false;
    if (Math.round(Number(aboveObj.y) || 0) !== iy + 1) return false;
    if (aboveObj.typeId === 'floating_rock') return false;
    if (getNatureAccessMode(aboveObj) === 'flight') return false;
    return true;
  }

  function isDiggable(x, y, z) {
    const id = get(x, y, z);
    if (id === B.AIR || id === B.BEDROCK || id === B.BUILDING || id === B.SPRING || id === B.SIGN || id === B.CHEST || id === B.NATURE || id === B.STRUCTURE) return false;
    if (isNatureSupportBlock(x, y, z)) return false;
    return true;
  }

  function isExposed(x, y, z) {
    if (!isOpaqueTerrain(x, y, z)) return false;
    return !isOpaqueTerrain(x + 1, y, z) || !isOpaqueTerrain(x - 1, y, z)
      || !isOpaqueTerrain(x, y + 1, z) || !isOpaqueTerrain(x, y - 1, z)
      || !isOpaqueTerrain(x, y, z + 1) || !isOpaqueTerrain(x, y, z - 1);
  }

  function isDigExposed(x, y, z) {
    if (!isOpaqueTerrain(x, y, z)) return false;
    return get(x + 1, y, z) === B.AIR || get(x - 1, y, z) === B.AIR
      || get(x, y + 1, z) === B.AIR || get(x, y - 1, z) === B.AIR
      || get(x, y, z + 1) === B.AIR || get(x, y, z - 1) === B.AIR;
  }

  function getPlacedSprings() {
    const list = [];
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let y = CONST.MIN_Y; y <= CONST.MAX_Y; y++) {
        for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
          if (grid[idxOf(x, y, z)] === B.SPRING) {
            list.push({ x, y, z, style: isNaturalSpringAt(x, y, z) ? 'natural' : 'pool' });
          }
        }
      }
    }
    return list;
  }

  function checkAndCollapseSprings() {
    let collapsed = 0;
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let y = CONST.MIN_Y; y <= CONST.MAX_Y; y++) {
        for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
          if (grid[idxOf(x, y, z)] !== B.SPRING) continue;
          const below = get(x, y - 1, z);
          if (below === B.AIR || below === B.SPRING) {
            grid[idxOf(x, y, z)] = B.AIR;
            collapsed++;
          }
        }
      }
    }
    return collapsed;
  }

  function settleGravityStructures() {
    const result = {
      fellBuildings: [],
      fellOutBuildings: [],
      fellChests: [],
      fellOutChests: [],
      fellSigns: [],
      fellOutSigns: [],
      fellStructures: [],
      fellOutStructures: [],
      fellItems: 0,
      fellOutItems: 0
    };
    const bStartY = new Map();
    const cStartY = new Map();
    const sStartY = new Map();
    let signStart = null;

    if (isLegacyFacilitiesEnabled()) {
      let changed = true;
      let safety = 0;
      while (changed && safety < 80) {
        changed = false;
        safety++;

        for (let i = 0; i < BUILDINGS.length; i++) {
          const b = BUILDINGS[i];
          if (!b || b.fallenOut || b.noGravity) continue;
          const curY = Number.isFinite(b.y) ? Math.round(b.y) : Math.round(b.baseY || 0);
          if (curY >= CONST.MIN_Y && !isSolid(b.x, curY - 1, b.z)) {
            if (!bStartY.has(b.id)) bStartY.set(b.id, curY);
            if (get(b.x, curY, b.z) === B.BUILDING) set(b.x, curY, b.z, B.AIR);
            let ny = curY - 1;
            while (ny >= CONST.MIN_Y && !isSolid(b.x, ny - 1, b.z)) {
              ny--;
            }
            if (ny < CONST.MIN_Y) {
              b.y = CONST.VOID_Y;
              b.baseY = CONST.VOID_Y;
              b.fallenOut = true;
              result.fellOutBuildings.push({ id: b.id, code: b.code, category: b.category, name: b.name || '建物', x: b.x, fromY: bStartY.get(b.id), z: b.z });
            } else {
              b.y = ny;
              b.baseY = ny;
              set(b.x, ny, b.z, B.BUILDING);
            }
            changed = true;
          }
        }

        const chests = getChests();
        for (let i = chests.length - 1; i >= 0; i--) {
          const c = chests[i];
          if (!c) continue;
          const curY = Math.round(Number(c.y) || 0);
          if (curY >= CONST.MIN_Y && !isSolid(c.x, curY - 1, c.z)) {
            if (!cStartY.has(c.id)) cStartY.set(c.id, curY);
            if (get(c.x, curY, c.z) === B.CHEST) set(c.x, curY, c.z, B.AIR);
            let ny = curY - 1;
            while (ny >= CONST.MIN_Y && !isSolid(c.x, ny - 1, c.z)) {
              ny--;
            }
            if (ny < CONST.MIN_Y) {
              result.fellOutChests.push({ id: c.id, code: c.code || 'C1', name: '宝箱', x: c.x, fromY: cStartY.get(c.id), z: c.z });
              chests.splice(i, 1);
            } else {
              c.y = ny;
              set(c.x, ny, c.z, B.CHEST);
            }
            changed = true;
          }
        }

        const sp = getSignPos();
        if (sp && sp.y >= CONST.MIN_Y && !isSolid(sp.x, sp.y - 1, sp.z)) {
          if (!signStart) signStart = { x: sp.x, y: sp.y, z: sp.z };
          set(sp.x, sp.y, sp.z, B.AIR);
          let ny = sp.y - 1;
          while (ny >= CONST.MIN_Y && !isSolid(sp.x, ny - 1, sp.z)) {
            ny--;
          }
          if (ny < CONST.MIN_Y) {
            SIGN_SPOT.y = CONST.VOID_Y;
            result.fellOutSigns.push({ x: sp.x, fromY: signStart.y, z: sp.z });
          } else {
            set(sp.x, ny, sp.z, B.SIGN);
            SIGN_SPOT.x = sp.x;
            SIGN_SPOT.y = ny;
            SIGN_SPOT.z = sp.z;
          }
          changed = true;
        }
      }
    }

    // AI建築物（施設OFFでも稼働）：下の段（y昇順）から順に落とし、grid と s.y を完全同期する
    if (Array.isArray(VW.structures) && VW.structures.length > 0) {
      let structChanged = true;
      let structSafety = 0;
      while (structChanged && structSafety < 80) {
        structChanged = false;
        structSafety++;
        const ordered = VW.structures
          .map((s, idx) => ({ s, idx }))
          .filter(it => it && it.s)
          .sort((a, b) => (Math.round(Number(a.s.y) || 0) - Math.round(Number(b.s.y) || 0)));
        const removeIds = new Set();
        for (let k = 0; k < ordered.length; k++) {
          const st = ordered[k].s;
          const sx = Math.round(Number(st.x) || 0);
          const curY = Math.round(Number(st.y) || 0);
          const sz = Math.round(Number(st.z) || 0);
          if (curY >= CONST.MIN_Y && !isSolid(sx, curY - 1, sz)) {
            if (!sStartY.has(st.id)) sStartY.set(st.id, curY);
            if (get(sx, curY, sz) === B.STRUCTURE) set(sx, curY, sz, B.AIR);
            let ny = curY - 1;
            while (ny >= CONST.MIN_Y && !isSolid(sx, ny - 1, sz)) {
              ny--;
            }
            if (ny < CONST.MIN_Y) {
              removeIds.add(st.id);
              result.fellOutStructures.push({
                id: st.id,
                code: st.code || 'S1',
                name: st.name || 'めじるし',
                x: sx,
                fromY: sStartY.get(st.id),
                z: sz
              });
            } else {
              st.y = ny;
              set(sx, ny, sz, B.STRUCTURE);
            }
            structChanged = true;
          }
        }
        if (removeIds.size > 0) {
          VW.structures = VW.structures.filter(st => st && !removeIds.has(st.id));
        }
      }
    }

    for (let i = (VW.items || []).length - 1; i >= 0; i--) {
      const it = VW.items[i];
      if (!it || it.count <= 0) continue;
      if (isLandXZ(it.x, it.z)) {
        const ny = findFloorBelowCell(it.x, it.y + 1, it.z);
        if (ny < CONST.MIN_Y) {
          VW.items.splice(i, 1);
          result.fellOutItems++;
        } else if (ny < it.y) {
          it.y = ny;
          result.fellItems++;
        }
      }
    }

    bStartY.forEach((fromY, id) => {
      const b = BUILDINGS.find(x => x && x.id === id);
      if (b && !b.fallenOut && b.y < fromY) {
        result.fellBuildings.push({ id: b.id, code: b.code, category: b.category, name: b.name || '建物', x: b.x, fromY, toY: b.y, z: b.z });
      }
    });
    cStartY.forEach((fromY, id) => {
      const c = getChests().find(x => x && x.id === id);
      if (c && c.y < fromY) {
        result.fellChests.push({ id: c.id, code: c.code || 'C1', name: '宝箱', x: c.x, fromY, toY: c.y, z: c.z });
      }
    });
    sStartY.forEach((fromY, id) => {
      const st = getStructures().find(x => x && x.id === id);
      if (st && st.y < fromY) {
        result.fellStructures.push({ id: st.id, code: st.code || 'S1', name: st.name || 'めじるし', x: st.x, fromY, toY: st.y, z: st.z });
      }
    });
    if (signStart) {
      const spNow = getSignPos();
      if (spNow && spNow.y < signStart.y) {
        result.fellSigns.push({ x: spNow.x, fromY: signStart.y, toY: spNow.y, z: spNow.z });
      }
    }

    return result;
  }

  function isSpringOverlap() { return false; }

  function findFloorBelowCell(x, startY, z) {
    const ix = Math.round(x), iz = Math.round(z);
    const sy = Math.min(CONST.MAX_Y + 1, Math.floor(startY));
    for (let y = sy - 1; y >= CONST.MIN_Y; y--) {
      if (isSolid(ix, y, iz)) return y + 1;
    }
    return CONST.VOID_Y;
  }

  function findFootprintFloorBelow(x, startY, z, wRank = 1) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    const samples = [];
    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = Math.round(x) + ox;
        const cz = Math.round(z) + oz;
        if (!isLandXZ(cx, cz)) continue;
        samples.push(findFloorBelowCell(cx, startY, cz));
      }
    }
    if (!samples.length) return CONST.VOID_Y;
    samples.sort((a, b) => a - b);
    return samples[Math.floor((samples.length - 1) / 2)];
  }

  function getCeilingClearance(x, footY, z, wRank = 1) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    let minClear = 25;
    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = Math.round(x) + ox;
        const cz = Math.round(z) + oz;
        if (!isLandXZ(cx, cz)) continue;
        let clear = 0;
        for (let h = 0; h < 25; h++) {
          if (isSolid(cx, footY + h, cz)) break;
          clear++;
        }
        if (clear < minClear) minClear = clear;
      }
    }
    return minClear;
  }

  function hasCeilingAbove(x, footY, z, bodyH = 1, wRank = 1) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        const cx = Math.round(x) + ox;
        const cz = Math.round(z) + oz;
        if (!isLandXZ(cx, cz)) continue;
        for (let y = footY + bodyH; y <= CONST.MAX_Y; y++) {
          if (isSolid(cx, y, cz)) return true;
        }
      }
    }
    return false;
  }

  function isOnBuildingRoof(x, footY, z, wRank = 1) {
    const { minOff, maxOff } = getFootprintBounds(wRank);
    for (let ox = minOff; ox <= maxOff; ox++) {
      for (let oz = minOff; oz <= maxOff; oz++) {
        if (isBuilding(Math.round(x) + ox, footY - 1, Math.round(z) + oz)) return true;
      }
    }
    return false;
  }

  function hasLineOfSight(sx, sy, sz, tx, ty, tz, selfW = 1, targetW = 1, targetBaseY = null, targetH = 1) {
    const dx = tx - sx, dy = ty - sy, dz = tz - sz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= 1.05) return true;

    const rSelf = getFootprintRect(sx, sz, selfW);
    const rTgt = getFootprintRect(tx, tz, targetW);
    const selfCellY = Math.floor(sy);
    const tgtCellY = Math.floor(ty);
    const hasCustomH = Number.isFinite(Number(targetBaseY)) && Number(targetH) > 1;
    const tgtMinY = hasCustomH ? Math.floor(Number(targetBaseY)) : tgtCellY;
    const tgtMaxY = hasCustomH
      ? (tgtMinY + Math.max(1, Math.floor(Number(targetH))) - 1)
      : tgtCellY;
    const steps = Math.max(4, Math.ceil(dist * 3));

    for (let i = 1; i < steps; i++) {
      const u = i / steps;
      const px = Math.round(sx + dx * u);
      const py = Math.floor(sy + dy * u);
      const pz = Math.round(sz + dz * u);

      if (py === selfCellY && px >= rSelf.minX && px <= rSelf.maxX && pz >= rSelf.minZ && pz <= rSelf.maxZ) continue;
      if (py >= tgtMinY && py <= tgtMaxY && px >= rTgt.minX && px <= rTgt.maxX && pz >= rTgt.minZ && pz <= rTgt.maxZ) continue;
      if (!isLandXZ(px, pz)) continue;
      if (isSolid(px, py, pz)) return false;
    }
    return true;
  }

  function copyCraftedMetaInto(targetObj, src) {
    if (!targetObj || !src || !src.isCrafted) return targetObj;
    targetObj.isCrafted = true;
    const craftKind = (src.craftKind === 'food') ? 'food' : 'tool';
    targetObj.craftKind = craftKind;
    if (typeof src.name === 'string' && src.name.trim()) targetObj.name = src.name.trim().slice(0, 16);
    if (typeof src.intent === 'string' && src.intent.trim()) targetObj.intent = src.intent.trim().slice(0, 24);
    if (Array.isArray(src.materials)) {
      targetObj.materials = src.materials.map(m => String(m || '').trim()).filter(Boolean).slice(0, 3);
    }
    if (Array.isArray(src.toolTags)) {
      targetObj.toolTags = craftKind === 'food'
        ? []
        : src.toolTags.map(t => String(t || '').trim()).filter(Boolean);
    }
    if (src.design && typeof src.design === 'object') {
      targetObj.design = {
        shape: craftKind === 'food'
          ? 'food'
          : (String(src.design.shape || 'tool').trim().slice(0, 16) || 'tool'),
        color: String(src.design.color || '#8b5a2b').trim().slice(0, 16) || '#8b5a2b'
      };
    }
    if (Number.isFinite(Number(src.craftedDay))) {
      targetObj.craftedDay = Math.max(1, Math.floor(Number(src.craftedDay)));
    }
    if (craftKind === 'food') {
      const rawTier = Number(src.recoveryTier);
      targetObj.recoveryTier = (Number.isFinite(rawTier) && rawTier >= 1 && rawTier <= 5)
        ? Math.floor(rawTier)
        : 2;
      if (Number.isFinite(Number(src.obtainedDay))) {
        targetObj.obtainedDay = Math.max(1, Math.floor(Number(src.obtainedDay)));
      } else if (Number.isFinite(Number(targetObj.craftedDay))) {
        targetObj.obtainedDay = targetObj.craftedDay;
      }
    } else {
      const rawEqSlot = (typeof src.equipSlot === 'string') ? src.equipSlot.trim().toLowerCase() : '';
      if (rawEqSlot === 'mobility' || rawEqSlot === 'wear' || rawEqSlot === 'tool') {
        targetObj.equipSlot = rawEqSlot;
        if (src.moveTier !== undefined && src.moveTier !== null && src.moveTier !== '') {
          const mt = Number(src.moveTier);
          if (Number.isInteger(mt) && mt >= 1 && mt <= 5) {
            targetObj.moveTier = mt;
          }
        }
      }
      const rawDur = src.durability;
      targetObj.durability = (rawDur !== undefined && rawDur !== null && rawDur !== '' && Number.isFinite(Number(rawDur)))
        ? Math.max(1, Math.min(5, Math.floor(Number(rawDur))))
        : 5;
    }
    return targetObj;
  }

  function addItem(id, x, y, z, count = 1, meta = null) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    const isCrafted = Boolean(meta && meta.isCrafted);
    const obtainedDay = (meta && Number.isFinite(Number(meta.obtainedDay))) ? Math.max(1, Math.floor(Number(meta.obtainedDay))) : null;
    if (isCrafted) {
      const entry = { id, x: ix, y: iy, z: iz, count: 1 };
      if (obtainedDay !== null) entry.obtainedDay = obtainedDay;
      copyCraftedMetaInto(entry, meta);
      VW.items.push(entry);
      return;
    }
    const hit = VW.items.find(it =>
      it.id === id && !it.isCrafted && it.x === ix && it.y === iy && it.z === iz
      && ((obtainedDay === null && !it.obtainedDay) || (obtainedDay !== null && Number(it.obtainedDay) === obtainedDay))
    );
    if (hit) hit.count += count;
    else {
      const entry = { id, x: ix, y: iy, z: iz, count };
      if (obtainedDay !== null) entry.obtainedDay = obtainedDay;
      VW.items.push(entry);
    }
  }

  function removeItemAt(index, count = 1) {
    if (index < 0 || index >= VW.items.length) return false;
    VW.items[index].count -= count;
    if (VW.items[index].count <= 0) VW.items.splice(index, 1);
    return true;
  }

  function getVitalFacilities() {
    const list = isLegacyFacilitiesEnabled()
      ? BUILDINGS.filter(b => b && !b.fallenOut).map(b => {
          const by = Number.isFinite(b.y) ? b.y : (b.baseY || 0);
          return {
            id: b.id,
            code: b.code,
            unvisitedCode: getBuildingUnvisitedCode(b),
            category: b.category,
            group: b.group,
            accessType: b.accessType,
            interiorType: b.interiorType || 'room',
            isVehicle: Boolean(b.isVehicle),
            noGravity: Boolean(b.noGravity),
            canSleep: Boolean(b.canSleep),
            boardFaces: b.boardFaces || 'entrance',
            exitFaces: b.exitFaces || 'entrance',
            allowVerticalBoard: Boolean(b.allowVerticalBoard),
            allowVerticalExit: Boolean(b.allowVerticalExit),
            requireStopBeforeBoard: Boolean(b.requireStopBeforeBoard),
            facingYaw: Number.isFinite(b.facingYaw) ? b.facingYaw : null,
            icon: b.icon,
            name: b.name,
            x: b.x,
            y: by,
            z: b.z,
            wRank: b.wRank,
            entrances: b.entrances,
            frontDir: b.frontDir,
            needSoil: b.needSoil,
            floorY: by,
            eyeTargetY: by + 0.6
          };
        })
      : [];
    getPlacedSprings().forEach((sp, i) => {
      list.push({
        id: `spring_${sp.x}_${sp.y}_${sp.z}`,
        code: `W${i + 1}`,
        category: '設備',
        isPlacedSpring: true,
        icon: '💧',
        name: '湧き水',
        x: sp.x,
        y: sp.y,
        z: sp.z,
        wRank: 1,
        floorY: sp.y,
        eyeTargetY: sp.y + 0.6
      });
    });
    return list;
  }

  function getDefaultLayerBlock(y) {
    if (y === -1) return B.GRASS_TOP;
    if (y === -2) return B.GRASS_MID;
    if (y >= -5)  return B.SOIL;
    if (y >= -10) return B.WET_1;
    if (y >= -15) return B.WET_2;
    if (y >= -20) return B.WET_3;
    return B.WET_4;
  }

  function enforceStaticStructures() {
    const legacyOn = isLegacyFacilitiesEnabled();
    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let y = CONST.MIN_Y; y <= CONST.MAX_Y; y++) {
        for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
          const idx = idxOf(x, y, z);
          const blk = grid[idx];
          if (blk === B.BEDROCK) {
            grid[idx] = B.WET_4;
          } else if (blk === B.BUILDING && (!legacyOn || !getBuildingAt(x, y, z))) {
            grid[idx] = B.AIR;
          } else if (blk === B.CHEST && (!legacyOn || !getChestAt(x, y, z))) {
            grid[idx] = B.AIR;
          } else if (blk === B.SIGN && !legacyOn) {
            grid[idx] = B.AIR;
          } else if (blk === B.NATURE && !getNatureObjectAt(x, y, z)) {
            grid[idx] = B.AIR;
          } else if (blk === B.STRUCTURE && !getStructureAt(x, y, z)) {
            grid[idx] = B.AIR;
          }
        }
      }
    }

    if (!Array.isArray(VW.naturalSprings)) VW.naturalSprings = createDefaultNaturalSprings();
    VW.naturalSprings.forEach(sp => {
      if (!sp) return;
      const sx = Math.round(Number(sp.x) || 0);
      const sy = Math.max(CONST.MIN_Y, Math.min(CONST.MAX_Y, Math.round(Number(sp.y) || 0)));
      const sz = Math.round(Number(sp.z) || 0);
      sp.x = sx;
      sp.y = sy;
      sp.z = sz;
      if (inBounds(sx, sy, sz)) set(sx, sy, sz, B.SPRING);
    });

    if (!Array.isArray(VW.natureObjects)) VW.natureObjects = createDefaultNatureObjects();
    VW.natureObjects.forEach((obj, idx) => {
      if (!obj) return;
      const spec = getNatureSpec(obj) || {};
      obj.code = obj.code ? String(obj.code).toUpperCase() : `N${idx + 1}`;
      obj.name = obj.name || spec.name || '自然物';
      obj.icon = obj.icon || spec.icon || '🌿';
      obj.w = (spec.size && spec.size.w) || obj.w || 1;
      obj.h = (spec.size && spec.size.h) || obj.h || 1;
      obj.d = (spec.size && spec.size.d) || obj.d || 1;
      obj.x = Math.round(Number(obj.x) || 0);
      obj.y = Math.max(CONST.MIN_Y, Math.min(CONST.MAX_Y, Math.round(Number(obj.y) || 0)));
      obj.z = Math.round(Number(obj.z) || 0);
      const hCells = Math.max(1, Math.floor(Number(obj.h) || 1));
      for (let dy = 0; dy < hCells; dy++) {
        if (inBounds(obj.x, obj.y + dy, obj.z)) {
          set(obj.x, obj.y + dy, obj.z, B.NATURE);
        }
      }
    });

    if (!Array.isArray(VW.structures)) VW.structures = [];
    VW.structures = VW.structures
      .map((st, idx) => sanitizeStructureEntry(st, idx))
      .filter(Boolean);
    VW.structures.forEach(st => {
      if (inBounds(st.x, st.y, st.z)) {
        set(st.x, st.y, st.z, B.STRUCTURE);
      }
    });

    if (!legacyOn) return;

    BUILDINGS.forEach(b => {
      if (!b || b.fallenOut) return;
      const by = Math.max(CONST.MIN_Y, Math.min(CONST.MAX_Y, Math.round(Number.isFinite(b.y) ? b.y : (b.baseY || 0))));
      b.y = by;
      b.baseY = by;
      set(b.x, b.y, b.z, B.BUILDING);
    });

    if (!Array.isArray(VW.chests)) VW.chests = [];
    VW.chests.forEach((c, idx) => {
      if (!c) return;
      c.name = '宝箱';
      c.accessType = 'horiz8';
      ensureChestCode(c, idx);
      c.y = Math.max(CONST.MIN_Y, Math.min(CONST.MAX_Y, Math.round(Number(c.y) || 0)));
      set(c.x, c.y, c.z, B.CHEST);
    });
  }

  function resetBuildingAndSignPositions() {
    EXCHANGE_SPOT.x = DEFAULT_BUILDING_POS.exchange.x;
    EXCHANGE_SPOT.y = DEFAULT_BUILDING_POS.exchange.y;
    EXCHANGE_SPOT.baseY = DEFAULT_BUILDING_POS.exchange.y;
    EXCHANGE_SPOT.z = DEFAULT_BUILDING_POS.exchange.z;
    EXCHANGE_SPOT.fallenOut = false;

    STORAGE_SPOT.x = DEFAULT_BUILDING_POS.storage.x;
    STORAGE_SPOT.y = DEFAULT_BUILDING_POS.storage.y;
    STORAGE_SPOT.baseY = DEFAULT_BUILDING_POS.storage.y;
    STORAGE_SPOT.z = DEFAULT_BUILDING_POS.storage.z;
    STORAGE_SPOT.fallenOut = false;

    HOME_SPOT.x = DEFAULT_BUILDING_POS.home.x;
    HOME_SPOT.y = DEFAULT_BUILDING_POS.home.y;
    HOME_SPOT.baseY = DEFAULT_BUILDING_POS.home.y;
    HOME_SPOT.z = DEFAULT_BUILDING_POS.home.z;
    HOME_SPOT.fallenOut = false;

    BALLOON_SPOT.x = DEFAULT_BUILDING_POS.balloon.x;
    BALLOON_SPOT.y = DEFAULT_BUILDING_POS.balloon.y;
    BALLOON_SPOT.baseY = DEFAULT_BUILDING_POS.balloon.y;
    BALLOON_SPOT.z = DEFAULT_BUILDING_POS.balloon.z;
    BALLOON_SPOT.facingYaw = DEFAULT_BALLOON_YAW;
    BALLOON_SPOT.fallenOut = false;

    SIGN_SPOT.x = DEFAULT_SIGN_POS.x;
    SIGN_SPOT.y = DEFAULT_SIGN_POS.y;
    SIGN_SPOT.z = DEFAULT_SIGN_POS.z;
  }

  function resetToDefault() {
    grid.fill(B.AIR);
    resetBuildingAndSignPositions();

    for (let x = CONST.MIN_X; x <= CONST.MAX_X; x++) {
      for (let z = CONST.MIN_Z; z <= CONST.MAX_Z; z++) {
        for (let y = CONST.MIN_Y; y <= -1; y++) {
          set(x, y, z, getDefaultLayerBlock(y));
        }
      }
    }

    for (let x = 0; x <= 4; x++) {
      for (let z = -10; z <= -6; z++) {
        for (let y = 0; y <= 4; y++) {
          const blk = (y === 4) ? B.GRASS_TOP : (y === 3 ? B.GRASS_MID : B.SOIL);
          set(x, y, z, blk);
        }
      }
      for (let z = -5; z <= -1; z++) {
        const topH = -z;
        for (let y = 0; y < topH; y++) {
          const blk = (y === topH - 1) ? B.GRASS_TOP : (y === topH - 2 ? B.GRASS_MID : B.SOIL);
          set(x, y, z, blk);
        }
      }
    }

    VW.naturalSprings = createDefaultNaturalSprings();
    VW.natureObjects = createDefaultNatureObjects();
    VW.structures = [];
    VW.entities = [];

    if (isLegacyFacilitiesEnabled()) {
      set(SIGN_SPOT.x, SIGN_SPOT.y, SIGN_SPOT.z, B.SIGN);
      VW.chests = createDefaultChests();
    } else {
      VW.chests = [];
    }
    enforceStaticStructures();
    VW.items = [];
  }

  const OPAQUE_TERRAIN_LUT = (() => {
    const lut = new Uint8Array(256);
    for (let id = 1; id < 256; id++) {
      if (id !== B.BUILDING && id !== B.SPRING && id !== B.SIGN && id !== B.CHEST && id !== B.NATURE && id !== B.STRUCTURE) {
        lut[id] = 1;
      }
    }
    return lut;
  })();

  function forEachExposedVoxel(cb) {
    const minX = CONST.MIN_X, minY = CONST.MIN_Y, minZ = CONST.MIN_Z;
    const sizeX = CONST.SIZE_X, sizeY = CONST.SIZE_Y, sizeZ = CONST.SIZE_Z;
    const maxXi = sizeX - 1, maxYi = sizeY - 1, maxZi = sizeZ - 1;
    const strideY = sizeZ;
    const strideX = sizeY * sizeZ;
    const subSize = CONST.SUB_SIZE;
    const lut = OPAQUE_TERRAIN_LUT;
    const g = grid;

    for (let xi = 0; xi < sizeX; xi++) {
      const x = minX + xi;
      const wx = (x - 2) * subSize;
      const xBase = xi * strideX;
      const xAtEdge = (xi === 0 || xi === maxXi);

      for (let yi = 0; yi < sizeY; yi++) {
        const y = minY + yi;
        const wy = y * subSize + 0.10;
        const xyBase = xBase + yi * strideY;
        const forceRow = (y === -2) || xAtEdge || (yi === 0 || yi === maxYi);

        for (let zi = 0; zi < sizeZ; zi++) {
          const idx = xyBase + zi;
          const id = g[idx];
          if (!lut[id]) continue;
          if (!forceRow && zi !== 0 && zi !== maxZi) {
            if (lut[g[idx + strideX]] && lut[g[idx - strideX]]
              && lut[g[idx + strideY]] && lut[g[idx - strideY]]
              && lut[g[idx + 1]] && lut[g[idx - 1]]) {
              continue;
            }
          }
          const z = minZ + zi;
          cb(x, y, z, id, wx, wy, (z - 2) * subSize);
        }
      }
    }
  }

  function exportState() {
    const rle = [];
    let cur = grid[0], cnt = 1;
    for (let i = 1; i < TOTAL_CELLS; i++) {
      if (grid[i] === cur) {
        cnt++;
      } else {
        rle.push(cur, cnt);
        cur = grid[i];
        cnt = 1;
      }
    }
    rle.push(cur, cnt);
    return {
      v: 14,
      rle,
      buildings: BUILDINGS.map(b => {
        const out = {
          id: b.id,
          code: b.code,
          x: b.x,
          y: Number.isFinite(b.y) ? b.y : (b.baseY || 0),
          z: b.z,
          fallenOut: Boolean(b.fallenOut)
        };
        if (Number.isFinite(b.facingYaw)) out.facingYaw = b.facingYaw;
        return out;
      }),
      items: JSON.parse(JSON.stringify(VW.items || [])),
      chests: JSON.parse(JSON.stringify(VW.chests || [])),
      naturalSprings: JSON.parse(JSON.stringify(VW.naturalSprings || [])),
      natureObjects: JSON.parse(JSON.stringify(VW.natureObjects || [])),
      structures: JSON.parse(JSON.stringify(VW.structures || [])),
      entities: JSON.parse(JSON.stringify(VW.entities || []))
    };
  }

  function importState(saved) {
    if (!saved || !Array.isArray(saved.rle) || saved.rle.length < 2) {
      resetToDefault();
      return false;
    }
    grid.fill(B.AIR);
    resetBuildingAndSignPositions();

    let pos = 0;
    for (let i = 0; i < saved.rle.length; i += 2) {
      const rawVal = Number(saved.rle[i]) || 0;
      const val = (rawVal === B.BEDROCK) ? B.WET_4 : rawVal;
      const cnt = Number(saved.rle[i + 1]) || 0;
      const end = Math.min(TOTAL_CELLS, pos + cnt);
      for (let p = pos; p < end; p++) grid[p] = val;
      pos = end;
      if (pos >= TOTAL_CELLS) break;
    }

    if (Array.isArray(saved.buildings)) {
      saved.buildings.forEach(sb => {
        if (!sb || !sb.id) return;
        const target = BUILDINGS.find(b => b && b.id === sb.id);
        if (!target) return;
        if (Number.isFinite(Number(sb.x))) target.x = Math.round(Number(sb.x));
        if (Number.isFinite(Number(sb.y))) {
          target.y = Math.round(Number(sb.y));
          target.baseY = target.y;
        }
        if (Number.isFinite(Number(sb.z))) target.z = Math.round(Number(sb.z));
        if (Number.isFinite(Number(sb.facingYaw))) target.facingYaw = Number(sb.facingYaw);
        target.fallenOut = Boolean(sb.fallenOut);
      });
    }

    VW.items = Array.isArray(saved.items)
      ? saved.items.map(it => {
          const out = {
            id: String(it.id || 'onigiri'),
            x: Math.round(Number(it.x) || 0),
            y: Math.round(Number(it.y) || 0),
            z: Math.round(Number(it.z) || 0),
            count: it && it.isCrafted ? 1 : Math.max(1, Math.round(Number(it.count) || 1))
          };
          if (Number.isFinite(Number(it.obtainedDay))) {
            out.obtainedDay = Math.max(1, Math.floor(Number(it.obtainedDay)));
          }
          if (it && it.isCrafted) {
            copyCraftedMetaInto(out, it);
          }
          return out;
        })
      : [];

    if (Array.isArray(saved.chests)) {
      VW.chests = saved.chests.map((c, idx) => {
        const openedFlag = Boolean(c.opened);
        const inspectedFlag = (c.inspected !== undefined) ? Boolean(c.inspected) : openedFlag;
        const item = {
          id: String(c.id || 'chest_ground_1'),
          code: c.code || DEFAULT_CHEST_CODES[c.id] || `C${idx + 1}`,
          kind: String(c.kind || 'chest'),
          group: 'container',
          accessType: 'horiz8',
          icon: String(c.icon || '🧰'),
          name: '宝箱',
          layer: Number.isFinite(Number(c.layer)) ? Math.round(Number(c.layer)) : 0,
          x: Math.round(Number(c.x) || 4),
          y: Math.round(Number(c.y) || 0),
          z: Math.round(Number(c.z) || 2),
          facing: String(c.facing || 'W'),
          opened: openedFlag,
          inspected: inspectedFlag,
          loot: Array.isArray(c.loot)
            ? c.loot.filter(l => l && l.id && Number(l.count) > 0).map(l => {
                const out = {
                  id: String(l.id),
                  count: Math.floor(Number(l.count)),
                  initial: (l.initial !== undefined) ? Boolean(l.initial) : !inspectedFlag
                };
                if (Number.isFinite(Number(l.points)) && Number(l.points) > 0) {
                  out.points = Math.floor(Number(l.points));
                }
                return out;
              })
            : []
        };
        ensureChestCode(item, idx);
        return item;
      });
    } else {
      VW.chests = isLegacyFacilitiesEnabled() ? createDefaultChests() : [];
    }

    if (Array.isArray(saved.naturalSprings)) {
      VW.naturalSprings = saved.naturalSprings.filter(Boolean).map(sp => ({
        x: Math.round(Number(sp.x) || 0),
        y: Math.round(Number(sp.y) || 0),
        z: Math.round(Number(sp.z) || 0)
      }));
    } else {
      VW.naturalSprings = createDefaultNaturalSprings();
    }

    if (Array.isArray(saved.natureObjects) && saved.natureObjects.length > 0) {
      VW.natureObjects = saved.natureObjects.filter(Boolean).map((obj, idx) => {
        const spec = getNatureSpec(obj.typeId) || {};
        const entry = {
          id: String(obj.id || `nature_${idx + 1}`),
          code: String(obj.code || `N${idx + 1}`).toUpperCase(),
          typeId: String(obj.typeId || 'rock'),
          name: String(obj.name || spec.name || '自然物'),
          icon: String(obj.icon || spec.icon || '🌿'),
          w: (spec.size && spec.size.w) || Math.max(1, Math.floor(Number(obj.w) || 1)),
          h: (spec.size && spec.size.h) || Math.max(1, Math.floor(Number(obj.h) || 1)),
          d: (spec.size && spec.size.d) || Math.max(1, Math.floor(Number(obj.d) || 1)),
          x: Math.round(Number(obj.x) || 0),
          y: Math.round(Number(obj.y) || 0),
          z: Math.round(Number(obj.z) || 0),
          stockCount: Math.max(0, Math.floor(Number(obj.stockCount) || 0)),
          lastRestockDay: Math.max(1, Math.floor(Number(obj.lastRestockDay) || 1)),
          lastHarvestDay: Math.max(0, Math.floor(Number(obj.lastHarvestDay) || 0)),
          lastBoostMonthKey: String(obj.lastBoostMonthKey || ''),
          lastSearchSuccessDay: Math.max(0, Math.floor(Number(obj.lastSearchSuccessDay) || 0)),
          lastObserveDropDay: Math.max(0, Math.floor(Number(obj.lastObserveDropDay) || 0)),
          lastCutDay: Math.max(0, Math.floor(Number(obj.lastCutDay) || 0))
        };
        if (obj.enterable !== undefined || spec.enterable !== undefined) {
          entry.enterable = (obj.enterable !== undefined) ? Boolean(obj.enterable) : Boolean(spec.enterable);
        }
        if (obj.bathState || spec.bathState) {
          entry.bathState = String(obj.bathState || spec.bathState);
        }
        const isPlantType = (
          entry.typeId === 'apple_tree'
          || entry.typeId === 'palm_tree'
          || entry.typeId === 'sakura_tree'
          || entry.typeId === 'cedar_tree'
          || entry.typeId === 'wildflower_patch'
        );
        const rawStage = Number(obj.growthStage);
        const hasValidStage = (obj.growthStage !== undefined && obj.growthStage !== null && obj.growthStage !== '' && Number.isInteger(rawStage) && rawStage >= 1 && rawStage <= 5);
        if (hasValidStage) {
          entry.growthStage = rawStage;
          entry.growthProgressDays = Number.isFinite(Number(obj.growthProgressDays))
            ? Math.max(0, Math.floor(Number(obj.growthProgressDays)))
            : 0;
          entry.lastGrowthSyncDay = Number.isFinite(Number(obj.lastGrowthSyncDay))
            ? Math.max(0, Math.floor(Number(obj.lastGrowthSyncDay)))
            : 0;
          if (obj.seedlingTrack) entry.seedlingTrack = true;
        } else if (isPlantType) {
          let inferredStage = 3;
          if (typeof window !== 'undefined' && window.ActionEngine && typeof window.ActionEngine.getPlantGrowthState === 'function') {
            const gState = window.ActionEngine.getPlantGrowthState(entry);
            if (gState && Number.isInteger(gState.stage) && gState.stage >= 1 && gState.stage <= 5) {
              inferredStage = gState.stage;
            }
          } else if (spec.harvest) {
            inferredStage = entry.stockCount > 0 ? 5 : 2;
          } else if (entry.typeId === 'wildflower_patch') {
            inferredStage = 4;
          }
          entry.growthStage = inferredStage;
          entry.growthProgressDays = Number.isFinite(Number(obj.growthProgressDays))
            ? Math.max(0, Math.floor(Number(obj.growthProgressDays)))
            : 0;
          entry.lastGrowthSyncDay = Number.isFinite(Number(obj.lastGrowthSyncDay))
            ? Math.max(0, Math.floor(Number(obj.lastGrowthSyncDay)))
            : 0;
        }
        applyNatureEnvSlots(entry, obj);
        return entry;
      });
    } else {
      VW.natureObjects = createDefaultNatureObjects();
    }

    if (Array.isArray(saved.structures)) {
      VW.structures = saved.structures
        .map((st, idx) => sanitizeStructureEntry(st, idx))
        .filter(Boolean);
    } else {
      VW.structures = [];
    }

    if (Array.isArray(saved.entities)) {
      const maxEnt = Math.max(1, Number(CONST.MAX_ACTIVE_ENTITIES) || 4);
      const usedCodes = new Set();
      const usedIds = new Set();
      const usedCells = new Set();
      const restoredEntities = [];
      for (let i = 0; i < saved.entities.length && restoredEntities.length < maxEnt; i++) {
        const safe = sanitizeEntityEntry(saved.entities[i], i, usedCodes, usedIds);
        if (!safe || !inBounds(safe.x, safe.y, safe.z)) continue;
        const cellKey = `${safe.x},${safe.y},${safe.z}`;
        if (usedCells.has(cellKey)) continue;
        usedCells.add(cellKey);
        restoredEntities.push(safe);
      }
      VW.entities = restoredEntities;
    } else {
      VW.entities = [];
    }

    enforceStaticStructures();
    settleGravityStructures();
    checkAndCollapseSprings();
    return true;
  }

  resetToDefault();

  VW.isLegacyFacilitiesEnabled = isLegacyFacilitiesEnabled;
  VW.getActiveBuildings = getActiveBuildings;
  VW.isNaturalSpringAt = isNaturalSpringAt;
  VW.getNatureSpec = getNatureSpec;
  VW.getNatureObjects = getNatureObjects;
  VW.getNatureObjectAt = getNatureObjectAt;
  VW.formatNatureLabel = formatNatureLabel;
  VW.findNatureObjectByTarget = findNatureObjectByTarget;
  VW.normalizeNatureTimeSlot = normalizeNatureTimeSlot;
  VW.getNatureTimeContextNow = getNatureTimeContextNow;
  VW.resolveNatureInvestigateRule = resolveNatureInvestigateRule;
  VW.getNatureAccessMode = getNatureAccessMode;
  VW.findAdjacentNatureObjects8 = findAdjacentNatureObjects8;
  VW.isNatureBlock = isNatureBlock;
  VW.createDefaultNatureObjects = createDefaultNatureObjects;
  VW.STRUCTURE_DEFAULT_NAMES = STRUCTURE_DEFAULT_NAMES;
  VW.sanitizeStructureEntry = sanitizeStructureEntry;
  VW.getStructures = getStructures;
  VW.getStructureAt = getStructureAt;
  VW.formatStructureLabel = formatStructureLabel;
  VW.findStructureByTarget = findStructureByTarget;
  VW.findAdjacentStructures8 = findAdjacentStructures8;
  VW.addStructure = addStructure;
  VW.updateStructure = updateStructure;
  VW.removeStructure = removeStructure;
  VW.isStructureBlock = isStructureBlock;
  VW.sanitizeEntityEntry = sanitizeEntityEntry;
  VW.getEntities = getEntities;
  VW.getEntityAt = getEntityAt;
  VW.findAdjacentEntities8 = findAdjacentEntities8;
  VW.formatEntityLabel = formatEntityLabel;
  VW.findEntityByTarget = findEntityByTarget;
  VW.addEntity = addEntity;
  VW.updateEntity = updateEntity;
  VW.removeEntity = removeEntity;
  VW.clearEntities = clearEntities;
  VW.getItemMeta = getItemMeta;
  VW.formatItemLabel = formatItemLabel;
  VW.getBuildingUnvisitedCode = getBuildingUnvisitedCode;
  VW.getBuildingById = getBuildingById;
  VW.getBuildingByCode = getBuildingByCode;
  VW.findBuildingByTarget = findBuildingByTarget;
  VW.formatBuildingLabel = formatBuildingLabel;
  VW.getChestByCode = getChestByCode;
  VW.formatChestLabel = formatChestLabel;
  VW.inBounds = inBounds;
  VW.isLandXZ = isLandXZ;
  VW.isSeaXZ = isSeaXZ;
  VW.isWaterfallXZ = isWaterfallXZ;
  VW.voxelToWorldX = voxelToWorldX;
  VW.voxelToWorldY = voxelToWorldY;
  VW.voxelToWorldZ = voxelToWorldZ;
  VW.getFootprintBounds = getFootprintBounds;
  VW.getFootprintRect = getFootprintRect;
  VW.getEdgeDist = getEdgeDist;
  VW.getChebyshevDist = getChebyshevDist;
  VW.getChebyshevDistToCell = getChebyshevDistToCell;
  VW.getAngleBetween = getAngleBetween;
  VW.getDirNameBetween = getDirNameBetween;
  VW.getFrontEdgeOffset = getFrontEdgeOffset;
  VW.isFaceAdjacent6 = isFaceAdjacent6;
  VW.isHorizAdjacent4 = isHorizAdjacent4;
  VW.isHorizAdjacent8 = isHorizAdjacent8;
  VW.getBuildingAt = getBuildingAt;
  VW.isInsideBuilding = isInsideBuilding;
  VW.moveBuildingTo = moveBuildingTo;
  VW.isAtBuildingEntrance = isAtBuildingEntrance;
  VW.isAtBuildingDiagonalEntrance = isAtBuildingDiagonalEntrance;
  VW.isAtFacilityFront = isAtFacilityFront;
  VW.canEnterBuildingFrom = canEnterBuildingFrom;
  VW.canExitBuildingTo = canExitBuildingTo;
  VW.isBalloonLandingForbidden = isBalloonLandingForbidden;
  VW.getChests = getChests;
  VW.getChestAt = getChestAt;
  VW.isChestExposed = isChestExposed;
  VW.findAdjacentChests6 = findAdjacentChests6;
  VW.findAdjacentChests4 = findAdjacentChests4;
  VW.findAdjacentChests8 = findAdjacentChests8;
  VW.takeChestOut = takeChestOut;
  VW.placeChestAt = placeChestAt;
  VW.get = get;
  VW.set = set;
  VW.isSolid = isSolid;
  VW.isOpaqueTerrain = isOpaqueTerrain;
  VW.isLooseSoil = isLooseSoil;
  VW.isBuilding = isBuilding;
  VW.isGem = isGem;
  VW.isSpringBlock = isSpringBlock;
  VW.isSignBlock = isSignBlock;
  VW.isChestBlock = isChestBlock;
  VW.getSignPos = getSignPos;
  VW.getBuildingNameAt = getBuildingNameAt;
  VW.isSpringOverlap = isSpringOverlap;
  VW.isWaterProtected = isWaterProtected;
  VW.isNatureSupportBlock = isNatureSupportBlock;
  VW.isDiggable = isDiggable;
  VW.isExposed = isExposed;
  VW.isDigExposed = isDigExposed;
  VW.getPlacedSprings = getPlacedSprings;
  VW.checkAndCollapseSprings = checkAndCollapseSprings;
  VW.settleGravityStructures = settleGravityStructures;
  VW.findFloorBelowCell = findFloorBelowCell;
  VW.findFootprintFloorBelow = findFootprintFloorBelow;
  VW.getCeilingClearance = getCeilingClearance;
  VW.hasCeilingAbove = hasCeilingAbove;
  VW.isOnBuildingRoof = isOnBuildingRoof;
  VW.hasLineOfSight = hasLineOfSight;
  VW.addItem = addItem;
  VW.removeItemAt = removeItemAt;
  VW.getVitalFacilities = getVitalFacilities;
  VW.enforceStaticStructures = enforceStaticStructures;
  VW.resetToDefault = resetToDefault;
  VW.initWorld = resetToDefault;
  VW.forEachExposedVoxel = forEachExposedVoxel;
  VW.exportState = exportState;
  VW.importState = importState;
})();
