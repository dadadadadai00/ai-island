// ============================================================================
// 【新土台：ai_input.js（#1満タン飲食非表示・#4番号補完・#5施設制限・#6睡眠2段階 反映版）】
// ・#1 水分100時はdrink、満腹度100時はeatを「使えるaction」から非表示
// ・#4 thought内の裸番号(F1/F2/H1/V1/C1等)を自動で番号＋建物名セットへ補完
// ・#5 [F1]交換所・[F2]保管庫の室内でeat/drink/play/restを「使えるaction」から除外
// ・#6 [H1]自分の家のsleepを5ターン(各+50)/10ターン(各+100)の2段階表記へ更新
// ============================================================================
(function initAiInputModule() {
  const SYS = window.AI_SYS = window.AI_SYS || {};

  const INPUT_CONFIG = {
    MAX_RECENT_EVENTS: 5,
    MAX_IMPORTANT_MEMORIES: 3,
    MAX_OUTCOME_MEMORIES: 2,

    GAUGE_LABELS: {
      health:      '体力',
      thirst:      '水分',
      hunger:      '満腹度',
      energy:      '元気',
      fulfillment: '充実'
    },

    REL_DIRS: [
      '前', '右前', '右', '右後', '後', '左後', '左', '左前',
      '上', '下',
      '前上', '右前上', '右上', '右後上', '後上', '左後上', '左上', '左前上',
      '前下', '右前下', '右下', '右後下', '後下', '左後下', '左下', '左前下',
      'なし'
    ],

    EMOTIONS: ['normal', 'joy', 'anger', 'sad', 'surprise'],

    ITEM_LABELS: {
      onigiri:            'おにぎり',
      water_bottle:       '水ボトル',
      soil:               '土',
      gem:                '宝石',
      spring_item:        '湧き水のもと',
      seed:               '種',
      apple:              'リンゴ',
      flower:             '花',
      stone:              '石',
      wood:               '木',
      oil:                'オイル',
      grass:              '草',
      empty_water_bottle: '空の水ボトル',
      coconut:            'ヤシの実',
      branch:             '枝',
      fiber:              '繊維',
      fishing_rod:        '釣り竿',
      fish:               '魚',
      large_leaf:         '大きな葉',
      clay:               '粘土',
      driftwood:          '流木'
    },

    ITEM_CODES: {
      onigiri:            'I1',
      water_bottle:       'I2',
      soil:               'I3',
      gem:                'I4',
      spring_item:        'I5',
      seed:               'I6',
      apple:              'I7',
      flower:             'I8',
      stone:              'I9',
      wood:               'I10',
      oil:                'I11',
      grass:              'I12',
      empty_water_bottle: 'I13',
      coconut:            'I14',
      branch:             'I15',
      fiber:              'I16',
      fishing_rod:        'I17',
      fish:               'I18',
      large_leaf:         'I19',
      clay:               'I20',
      driftwood:          'I21'
    },

    BUILDING_META: {
      exchange: { code: 'F1', unvisitedCode: 'B1', category: '施設',   name: '交換所' },
      storage:  { code: 'F2', unvisitedCode: 'B2', category: '施設',   name: '保管庫' },
      home:     { code: 'H1', unvisitedCode: 'B3', category: '家',     name: '自分の家' },
      balloon:  { code: 'V1', unvisitedCode: '',   category: '乗り物', name: '気球' }
    }
  };

  function getMoveLimits() {
    const AE = window.ActionEngine;
    if (AE && typeof AE.getMoveLimits === 'function') {
      const lim = AE.getMoveLimits();
      return {
        walkMaxStep: Math.max(1, Math.floor(Number(lim.walkMaxStep) || 5)),
        balloonMaxStep: Math.max(1, Math.floor(Number(lim.balloonMaxStep) || 15))
      };
    }
    const defWalk = (AE && AE.CONST && Number(AE.CONST.WALK_MAX_STEP)) || 5;
    const defBal  = (AE && AE.CONST && Number(AE.CONST.BALLOON_MAX_STEP)) || 15;
    return { walkMaxStep: defWalk, balloonMaxStep: defBal };
  }

  function getPhaseInfo() {
    const AE = window.ActionEngine;
    if (AE && typeof AE.getDiscoveryPhaseInfo === 'function') {
      return AE.getDiscoveryPhaseInfo();
    }
    return { phase: 2, hasUnknownKindInSight: false, hasActiveGoal: false, unknownWords: [] };
  }

  function getCurrentGaugeInt(key, defVal = 100) {
    const g = (typeof life !== 'undefined' && life) ? life : null;
    const raw = g ? Number(g[key]) : NaN;
    if (!Number.isFinite(raw)) return defVal;
    return Math.max(0, Math.min(100, Math.round(raw)));
  }

  function isLegacyFacilitiesEnabled() {
    const VW = window.VoxelWorld;
    if (VW && typeof VW.isLegacyFacilitiesEnabled === 'function') {
      return VW.isLegacyFacilitiesEnabled();
    }
    return !(VW && VW.CONST && VW.CONST.LEGACY_FACILITIES_ENABLED === false);
  }

  function getBaseTurnDrainAmount() {
    const AE = window.ActionEngine;
    if (AE && typeof AE.getBaseTurnDrainAmount === 'function') {
      const val = Number(AE.getBaseTurnDrainAmount());
      if (Number.isFinite(val) && val > 0) return val;
    }
    if (AE && typeof AE.getBodyStats === 'function') {
      const bs = AE.getBodyStats();
      const total = Number(bs.baseTurnDrain || 0) + Number(bs.baseActionDrain || 0);
      if (Number.isFinite(total) && total > 0) return total;
    }
    return 1;
  }

  function getPromptContextFlags(promptText = '') {
    const AE = window.ActionEngine;
    const aeSt = (AE && AE.state) ? AE.state : {};
    const legacyOn = isLegacyFacilitiesEnabled();
    const insideId = legacyOn
      ? (aeSt.insideBuildingId || (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.insideBuildingId) || null)
      : null;
    const isInsideBalloon = legacyOn && insideId === 'balloon';
    const isClosedIndoor = legacyOn && Boolean(insideId && insideId !== 'balloon');
    const isUtilityFacilityIndoor = legacyOn && Boolean(insideId === 'exchange' || insideId === 'storage');
    const isInWater = Boolean(aeSt.inWater);
    const carryingChest = legacyOn && Boolean(aeSt.carriedChest);
    const isRuleUnlearned = legacyOn && Boolean(insideId && !(aeSt.learnedFacilities && aeSt.learnedFacilities[insideId]));
    const hasChestContext = legacyOn && (carryingChest || promptText.includes('宝箱') || /\[C\d+\]/.test(promptText));
    const hasBalloonContext = legacyOn && (isInsideBalloon || promptText.includes('気球') || promptText.includes('[V1]'));
    const hasSpringContext = promptText.includes('湧き水');
    const hasThreats = Boolean(AE && typeof AE.getNearbyThreats === 'function' && AE.getNearbyThreats().length > 0);
    const isThirstFull = getCurrentGaugeInt('thirst', 100) >= 100;
    const isHungerFull = getCurrentGaugeInt('hunger', 100) >= 100;
    const isAnyGaugeBelow100 = ['health', 'thirst', 'hunger', 'energy', 'fulfillment'].some(k => getCurrentGaugeInt(k, 100) < 100);
    const canEatFruitNow = (() => {
      if (!isAnyGaugeBelow100 || carryingChest || isUtilityFacilityIndoor) return false;
      const isFullFood = (AE && typeof AE.isFullGaugeFoodItem === 'function')
        ? AE.isFullGaugeFoodItem
        : ((AE && typeof AE.isFruitItem === 'function') ? AE.isFruitItem : null);
      if (AE && typeof AE.findFirstConsumableEdibleInBag === 'function' && isFullFood) {
        const lifeNow = (typeof life !== 'undefined' && life) ? life : {};
        const bagEd = AE.findFirstConsumableEdibleInBag(lifeNow);
        if (bagEd && isFullFood(bagEd)) return true;
      }
      const VW = window.VoxelWorld;
      if (VW && Array.isArray(VW.items) && isFullFood) {
        if (VW.items.some(it => it && it.count > 0 && isFullFood(it))) return true;
      }
      return false;
    })();

    const canCraftNow = Boolean(AE && typeof AE.canCraftNow === 'function' && AE.canCraftNow());
    const canBuildNow = Boolean(AE && typeof AE.canBuildNow === 'function' && AE.canBuildNow());

    return {
      legacyOn,
      insideId,
      isInsideBalloon,
      isClosedIndoor,
      isUtilityFacilityIndoor,
      isInWater,
      carryingChest,
      isRuleUnlearned,
      hasChestContext,
      hasBalloonContext,
      hasSpringContext,
      hasThreats,
      isThirstFull,
      isHungerFull,
      canEatFruitNow,
      canCraftNow,
      canBuildNow
    };
  }

  function buildActionsList(lims, phaseInfo, ctx) {
    const wMax = lims.walkMaxStep;
    const bMax = lims.balloonMaxStep;
    const list = [];

    if (ctx.isInsideBalloon) {
      list.push(`move(操縦・降車/target番号で最大${bMax}マス圏の遠方上空へ飛行し空中待機/target:なしで26方向飛行・下や斜め下で着陸/降車は着陸中か足場ある側面dir+target:降りる)`);
    } else if (ctx.isClosedIndoor) {
      list.push('move(退室/出口ドアdirで外へ)');
    } else if (ctx.carryingChest) {
      list.push(`move(宝箱運搬/平地・下り・[F2]保管庫入室のみ最大${wMax}マス可/1段登り・海・気球・他建物不可)`);
    } else if (!ctx.legacyOn) {
      list.push(`move(移動/target指定で最大${wMax}マス最短移動/target:なし+dirとn:1〜${wMax}で障害物を避けて自由移動)`);
    } else {
      list.push(`move(移動・入室・搭乗/target指定で最大${wMax}マス最短移動/target:なし+dirとn:1〜${wMax}で障害物を避けて自由移動)`);
    }

    if (phaseInfo && phaseInfo.hasUnknownKindInSight && !ctx.isClosedIndoor && !ctx.carryingChest && !ctx.isInWater) {
      list.push('point(初見対象を確認/dir+target番号)');
    }

    if (ctx.isRuleUnlearned) {
      list.push('interact(初訪問の建物・気球を調べてルール習得)');
    } else if (ctx.insideId === 'storage') {
      list.push('interact(保管庫確認・取出/target:取り出す 土・水ボトル や 宝箱 や すべて)');
    } else if (ctx.insideId === 'exchange') {
      list.push('interact(交換/土×5→水・おにぎり、宝石×1→湧き水、預け入れ)');
    } else if (!ctx.carryingChest && !ctx.isInWater && (ctx.hasChestContext || ctx.hasSpringContext)) {
      list.push(ctx.legacyOn
        ? 'interact(調べる・使う/宝箱は同高度周囲8方向+宝箱dirで開閉/湧き水で空ボトル補充)'
        : 'interact(調べる・使う/手が届く対象や周囲を調べる)');
    } else if (!ctx.carryingChest && !ctx.isInWater) {
      list.push(ctx.legacyOn
        ? 'interact(調べる・使う/手が届く設備や板)'
        : 'interact(調べる・使う/手が届く対象や周囲を調べる)');
    }

    if (!ctx.isClosedIndoor && !ctx.isInsideBalloon && !ctx.carryingChest) {
      list.push('dig(掘る/周囲8マス・斜め上下の(土)可/真下dir:下のみ不可)');
    }

    if (ctx.insideId === 'storage' && ctx.carryingChest) {
      list.push('place(空箱を保管庫へ預ける/target:宝箱)');
    } else if (ctx.insideId === 'storage') {
      list.push('place(預ける/target:土・種 や すべて)');
    } else if (ctx.carryingChest) {
      list.push('place(空き地へ下ろす/dir+target:宝箱 ※別箱内不可)');
    } else if (!ctx.isClosedIndoor && !ctx.isInsideBalloon && !ctx.isInWater) {
      list.push(ctx.hasChestContext
        ? 'place(置く・しまう/空き地へ置く、開いた宝箱へは同高度周囲8方向dir+target:宝箱へ●●)'
        : 'place(置く・積む/周囲8マス空き地へ・真下不可)');
    }

    if (ctx.insideId === 'storage' && !ctx.carryingChest) {
      list.push('pickup(取出/target:水ボトル や 宝箱 や すべて等)');
    } else if (!ctx.isClosedIndoor && !ctx.isInsideBalloon && !ctx.carryingChest && !ctx.isInWater) {
      list.push(ctx.hasChestContext
        ? 'pickup(拾う・取出・抱える/開いた宝箱は同高度周囲8方向dir+target:すべて等、空箱はtarget:宝箱、周囲落ち物)'
        : 'pickup(拾う/周囲8マスの落ち物・崩れた土)');
    }

    // #1 満腹度100はeat非表示（果実は5ゲージいずれか100未満なら可）・水分100はdrink非表示 / #5 交換所・保管庫の室内は飲食不可
    if (!ctx.carryingChest && !ctx.isUtilityFacilityIndoor) {
      if (!ctx.isHungerFull || ctx.canEatFruitNow) {
        list.push('eat(食べる/回復・アイテム消費は0ターン)');
      }
      if (!ctx.isThirstFull && (!ctx.isInWater || ctx.legacyOn)) {
        list.push(ctx.legacyOn
          ? 'drink(飲む/水ボトルは0ターン＆空ボトル残存・同高度湧き水で水分+50)'
          : 'drink(飲む/同高度の湧き水で水分+50)');
      }
    }

    if (!ctx.isInWater) {
      list.push('posture(姿勢・観察/target:立ち・しゃがみ・座り・ジャンプ・観察)');
    }

    if (!ctx.isClosedIndoor && !ctx.isInsideBalloon && !ctx.carryingChest) {
      list.push('throw(投げる/dir方向へ)');
      if (!ctx.isInWater) {
        list.push('push(押す/隣1マスの積土)');
      }
    }

    // #5 交換所・保管庫の室内はplay・restも不可
    if (!ctx.carryingChest && !ctx.isUtilityFacilityIndoor) {
      list.push('play(遊ぶ/充実+1)');
      if (!ctx.isInWater) {
        list.push(
          ctx.legacyOn
            ? 'rest(休憩/各+1・水ボトル1本消費・同高度湧き水そばは水消費なし)'
            : 'rest(休憩/各+1・同高度の湧き水そばで可)'
        );
      }
    }

    // #6/#7 睡眠（SLEEP_TIER_TABLE / resolveSleepTier 統一：屋外Tier1・施設ON時の家Tier5）
    const aeMod = window.ActionEngine;
    const sleepTier = (aeMod && typeof aeMod.resolveSleepTier === 'function')
      ? aeMod.resolveSleepTier()
      : ((ctx.legacyOn && ctx.insideId === 'home' && !ctx.isRuleUnlearned && !ctx.carryingChest)
          ? { tier: 5, turns: 10, shortTurns: 5, gainPerTurn: 10 }
          : null);
    if (sleepTier) {
      if (sleepTier.tier === 5 && ctx.legacyOn && ctx.insideId === 'home') {
        const shortTotal = (sleepTier.shortTurns || 5) * sleepTier.gainPerTurn;
        const longTotal = sleepTier.turns * sleepTier.gainPerTurn;
        list.push(`sleep(眠る/n:${sleepTier.shortTurns || 5}で${sleepTier.shortTurns || 5}ターン各+${shortTotal}回復、n:${sleepTier.turns}で${sleepTier.turns}ターン各+${longTotal}回復・体力/元気/充実)`);
      } else {
        list.push(`sleep(眠る/${sleepTier.turns}ターン・体力/元気/充実が回復)`);
      }
    }

    if (ctx.canCraftNow) {
      list.push('craft(手持ちの素材を組み合わせて道具や食べ物を作る・傷んだ道具を修繕する)');
    }

    if (ctx.canBuildNow) {
      list.push('build(手持ちの素材で隣の空き地に建築を始める・隣の建築に素材を足す/修繕する)');
    }

    return list;
  }

  function getExposedActionIds(promptText = '') {
    const lims = getMoveLimits();
    const phaseInfo = getPhaseInfo();
    const pText = promptText || buildUserPrompt();
    const ctx = getPromptContextFlags(pText);
    const list = buildActionsList(lims, phaseInfo, ctx);
    return list.map(entry => {
      const m = String(entry || '').match(/^([a-z_]+)\(/i);
      return m ? m[1].toLowerCase() : '';
    }).filter(Boolean);
  }

  function buildSystemPrompt(promptText = '') {
    const lims = getMoveLimits();
    const phaseInfo = getPhaseInfo();
    const ctx = getPromptContextFlags(promptText);
    const unknownWords = (phaseInfo && Array.isArray(phaseInfo.unknownWords)) ? phaseInfo.unknownWords : [];
    const isPhase1 = Boolean(phaseInfo && phaseInfo.hasUnknownKindInSight && unknownWords.length > 0);
    const wMax = lims.walkMaxStep;
    const bMax = lims.balloonMaxStep;
    const topMax = ctx.legacyOn ? Math.max(wMax, bMax) : wMax;
    const baseDrain = getBaseTurnDrainAmount();

    const walkFatigue = wMax > 10
      ? `徒歩は基本各-${baseDrain}に加え6〜10マスで体力・元気-1、11〜${wMax}マスで-2。`
      : (wMax > 5
          ? `徒歩は基本各-${baseDrain}に加え6〜${wMax}マスで体力・元気-1。`
          : `徒歩も基本各-${baseDrain}。`);

    const rules = ctx.legacyOn
      ? [
          '探査ロボットとして状態・目標・周囲・選択肢・記憶から次の1行動を決め、JSONオブジェクト1個のみ出力する。',
          '生存最優先: 体力0で倒れてゲームオーバー。体力・水分・満腹度が30未満の(危険)時は、探索より回復(飲食・[F2]保管庫から水や食料を取出・[H1]自分の家でsleep)を最優先する。水ボトルとおにぎりは非常用に少し手元へ残す。',
          '目標(goal): 1つの目標(goal/goalTarget)を達成まで基本維持。別目標へ変える時は新goalTargetと短い理由をthoughtへ書く(切替ターンは向き直り1ターン消費)。気球から降りて目標へ歩く時はgoalTargetを維持しtargetのみ「降りる」にする。',
          '分類と記憶: 未訪問建物は[B1]建物等と見え、中に入りinteractでルール習得。[V1]気球・[C1]宝箱はそのまま認識。空間記憶は入室・開封・操作の瞬間に残る。',
          `移動と消費: 1マス=1m(目の前1/すぐ近く2〜3/近い4〜6/少し先7〜10/遠い11以上)。通常行動と気球は5ゲージ各-${baseDrain}。${walkFatigue}回復アイテム飲食成功は0ターン(時刻・他ゲージ消費なし)。30未満1項目ごとに体力追加-1。`
        ]
      : [
          '探査ロボットとして状態・目標・周囲・選択肢・記憶から次の1行動を決め、JSONオブジェクト1個のみ出力する。',
          '生存最優先: 体力0で倒れてゲームオーバー。体力・水分・満腹度が30未満の(危険)時は、探索より回復を最優先する。',
          '目標(goal): 1つの目標(goal/goalTarget)を達成まで基本維持。別目標へ変える時は新goalTargetと短い理由をthoughtへ書く(切替ターンは向き直り1ターン消費)。',
          '発見と記憶: 島の中を歩いて自分の目で確かめ、体験した事実だけを記憶に残す。',
          `移動と消費: 1マス=1m(目の前1/すぐ近く2〜3/近い4〜6/少し先7〜10/遠い11以上)。通常行動は5ゲージ各-${baseDrain}。${walkFatigue}回復アイテム飲食成功は0ターン(時刻・他ゲージ消費なし)。30未満1項目ごとに体力追加-1。`
        ];

    const physParts = [];
    if (ctx.isClosedIndoor) {
      physParts.push('室内は外が見えないため出口ドアdirへmoveで退室(内壁不可・出た直後の再入室不可)。');
      if (ctx.isUtilityFacilityIndoor) {
        physParts.push('[F1]交換所・[F2]保管庫の室内では食べる・飲む・遊ぶ・休憩はできない。');
      }
      if (ctx.isRuleUnlearned) {
        physParts.push('初訪問の建物はまずinteractでルール習得(緊急時は退室可)。');
      }
    } else if (ctx.isInsideBalloon) {
      if (ctx.isRuleUnlearned) {
        physParts.push('初搭乗の気球はまずinteractで操縦ルール習得(接地・足場側面はtarget:降りる可)。');
      } else {
        physParts.push(`気球は最大${bMax}マス飛行可。遠方(4マス以上)target指定で上空待機(近すぎる3マス以内は飛べず降車して歩く)。着陸は別ターンでdir:下や斜め下+target:なし。接地中は水平不可(上・斜め上・遠方target・降車のみ可)。建物・宝箱の周囲1マスと真上は着陸不可。空中飛び降り不可で着陸中か足場ある側面のみ空き側面dir+target:降りるで降車。搭乗中は外の建物や宝箱に触れられない。`);
      }
    } else if (!ctx.legacyOn) {
      physParts.push(`離れた対象は先にmoveで近づく(歩行最大${wMax}マス・1段登りと海着水でターン終了)。斜め上下は確認・dig用(徒歩move時は水平移動)。`);
    } else {
      physParts.push(`離れた対象は先にmoveで近づく(歩行最大${wMax}マス・1段登りと海着水でターン終了)。建物の壁は登れず入口から入る(屋根上利用不可)。斜め上下は確認・dig用(徒歩move時は水平移動)。`);
      if (ctx.hasBalloonContext) {
        physParts.push('[V1]気球の乗降は同高度側面8方向のみ可(遠方からは横到着で止まり次ターン搭乗・空箱抱え搭乗不可)。');
      }
    }

    if (ctx.hasChestContext) {
      physParts.push('宝箱の開閉・出し入れ・持上げは同高度周囲8方向+宝箱dir指定時のみ可(真上/真下不可・出し入れ後自動閉・箱in箱不可)。空箱運搬中は平地・下り・[F2]保管庫入室と預け・空き地place(target:宝箱)・観察のみ可。');
    }
    if (ctx.hasSpringContext) {
      physParts.push(ctx.legacyOn
        ? '湧き水の飲水・休憩は同高度周囲8方向+ブロック内のみ可。'
        : '湧き水の飲水・休憩は同高度周囲8方向のみ可。');
    }
    if (ctx.hasThreats) {
      physParts.push(ctx.legacyOn
        ? '[周囲の危険]時は未訪問の建物や気球でも避難できる。'
        : '[周囲の危険]時は安全な方向へ避難できる。');
    }
    physParts.push('同じ失敗や往復を繰り返さない。');
    rules.push('物理: ' + physParts.join(''));

    rules.push(ctx.isInsideBalloon
      ? 'dir: 前/右前/右/右後/後/左後/左/左前/上/下/前上〜左前上/前下〜左前下/なし'
      : 'dir: 前/右前/右/右後/後/左後/左/左前/上/下/前上/右上/後上/左上/前下/右下/後下/左下/なし');
    rules.push('使えるaction: ' + buildActionsList(lims, phaseInfo, ctx).join(' / '));
    rules.push('emotion: normal(通常)/joy(喜:初めての成功時のみ)/anger(怒)/sad(悲)/surprise(驚) ※普段や繰り返し行動はnormal');

    const phaseThought = isPhase1
      ? `初めて見る未知の対象をpointで確認する時だけ先頭に「${unknownWords.join('」「')}」を入れる(それ以外の既知種別には「発見!」禁止)。`
      : (ctx.legacyOn
          ? '既知の種類の建物・気球・宝箱には「〇〇発見!」と書かず落ち着いた独り言にする。'
          : '既知の対象には「〇〇発見!」と書かず落ち着いた独り言にする。');

    const thoughtRule = ctx.legacyOn
      ? `thought: 40文字以内の素朴な独り言(1人きり。「〜しよう」「〜してみる」「〜かな」「〜へ向かう」「〜へ戻る」「〜を調べる」等。「帰る・帰還」・完了形・〜ね/よ/だよ・〜て止め・数字/単位・カタカナ語・操作語は禁止)。入室・搭乗時は意図を書く。未訪問建物は「あの建物」、確定済み建物・[V1]気球・[C1]宝箱は必ず番号と名前セット([F1]交換所 等)で書く。目標変更時は理由を入れる。${phaseThought}`
      : `thought: 40文字以内の素朴な独り言(1人きり。「〜しよう」「〜してみる」「〜かな」「〜へ向かう」「〜へ戻る」「〜を調べる」等。「帰る・帰還」・完了形・〜ね/よ/だよ・〜て止め・数字/単位・カタカナ語・操作語は禁止)。目標変更時は理由を入れる。${phaseThought}`;
    rules.push(thoughtRule);

    const craftJsonHint = ctx.canCraftNow
      ? ' ※action:"craft"時のみ追加: "craft":{"materials":["素材1","素材2"],"name":"名前","intent":"ねらい","shape":"pole/rod/hammer/shovel/blade/scoop/tool/food","color":"色"}'
      : '';
    const buildJsonHint = ctx.canBuildNow
      ? ' ※action:"build"時のみ追加: "build":{"materials":["素材1"],"name":"建築名","intent":"ねらい","style":"bed/shelter/hut/step/marker","color":"色"} ※既存建築へ足す時はtargetに番号を指定'
      : '';
    const isLongTerm = getAiMemoryModeSafe() === 'long_term';
    const memoJsonField = isLongTerm ? ',"memo":["45字以内"(最大5行)]またはnull' : '';
    rules.push(
      `出力JSON: {"goal":"いまの目標(20字以内)","goalTarget":"対象番号・対象名またはなし","action":"行動ID","dir":"相対方向","n":整数(1〜${topMax}),"target":"対象番号・対象名またはなし","emotion":"normal","thought":"40字以内の独り言"${memoJsonField}}${craftJsonHint}${buildJsonHint}`
    );
    if (isLongTerm) {
      rules.push(
        '※【最近の記憶】はすぐ押し出される。すでに体験した事実・気づきを増やす時は、残したい既存行も並べた全行を"memo"(["45字以内",...])で返す(未実行の結果は書かない・変更なしはnull)'
      );
    }

    return rules.join('\n');
  }

  function resolveBuildingDisplayLabel(insideId) {
    const AE = window.ActionEngine;
    const vwBld = (window.VoxelWorld && Array.isArray(window.VoxelWorld.BUILDINGS))
      ? window.VoxelWorld.BUILDINGS.find(b => b && b.id === insideId)
      : null;
    if (vwBld && AE && typeof AE.formatBldLabel === 'function') {
      return AE.formatBldLabel(vwBld, true, true);
    }
    const fallback = INPUT_CONFIG.BUILDING_META[insideId] || { code: '', category: '建物', name: '建物' };
    const code = (vwBld && vwBld.code) ? vwBld.code : fallback.code;
    const category = (vwBld && vwBld.category) ? vwBld.category : fallback.category;
    const name = (vwBld && vwBld.name) ? vwBld.name : fallback.name;
    return code ? `${category}[${code}]${name}` : `${category}${name}`;
  }

  function getTimeAndPostureLine() {
    const day = (typeof GAME_DAY !== 'undefined' && Number.isFinite(GAME_DAY)) ? GAME_DAY : 1;
    const step = (typeof TIME_STEP !== 'undefined' && Number.isFinite(TIME_STEP)) ? TIME_STEP : 0;
    let slotName = '朝';
    if (typeof getTimePeriodInfo === 'function') {
      const tp = getTimePeriodInfo(step);
      if (tp && tp.short) slotName = tp.short;
    }
    const cal = (typeof getCalendarInfo === 'function') ? getCalendarInfo(day, step) : null;
    const datePart = cal ? `${cal.fullDateLabel}` : `${day}日目`;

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

    const legacyOn = isLegacyFacilitiesEnabled();
    const insideId = legacyOn
      ? ((aeSt && aeSt.insideBuildingId) || (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.insideBuildingId) || null)
      : null;
    let placeSuffix = '';
    if (insideId) {
      placeSuffix = ` / 場所:${resolveBuildingDisplayLabel(insideId)}の中`;
    }
    const wInf = (typeof window.getWeatherInfo === 'function') ? window.getWeatherInfo() : null;
    const weatherSuffix = (wInf && wInf.label) ? ` / 天気:${wInf.label}` : '';
    let envFeelSuffix = '';
    if (typeof window.getEnvironmentState === 'function') {
      const env = window.getEnvironmentState({ day, step });
      if (env) {
        const tempFeelMap = { 1: 'とても寒い', 2: '寒い', 4: '暑い', 5: 'とても暑い' };
        const windFeelMap = { 2: 'そよ風', 3: 'やや強い風', 4: '強い風', 5: '激しい風' };
        const tFeel = tempFeelMap[env.temperatureTier] || '';
        const wFeel = windFeelMap[env.windTier] || '';
        if (tFeel) envFeelSuffix += ` / 体感:${tFeel}`;
        if (wFeel) envFeelSuffix += ` / 風:${wFeel}`;
        const hz = env.hazard || null;
        if (hz && (hz.isOmen || hz.isActive)) {
          let hzFeel = '';
          if (hz.kind === 'quake') {
            hzFeel = hz.isOmen ? '足元がかすかに揺れた' : (hz.scale >= 4 ? '地面が大きく揺れている' : '地面が揺れている');
          } else if (hz.kind === 'tsunami') {
            hzFeel = hz.isOmen ? '海の潮がいつもより引いている' : '高い波が岸辺に押し寄せている';
          } else if (hz.kind === 'eruption') {
            hzFeel = hz.isOmen ? '遠くの空に灰色の煙が見える' : '空から灰が降っている';
          }
          if (hzFeel) envFeelSuffix += ` / 様子:${hzFeel}`;
        } else if (env.weathering && env.weathering.isToday) {
          envFeelSuffix += ' / 様子:まわりの土や地面が少し崩れている';
        }
      }
    }
    const carrySuffix = (legacyOn && aeSt && aeSt.carriedChest) ? ' / 両手:空の宝箱を抱えている' : '';
    return `[時間と姿勢] ${datePart} ${slotName}${weatherSuffix}${envFeelSuffix} / 姿勢:${posture}${placeSuffix}${carrySuffix}`;
  }

  function getCurrentGoalLine() {
    const aeSt = (window.ActionEngine && window.ActionEngine.state) ? window.ActionEngine.state : null;
    const gText = (aeSt && aeSt.currentGoal) ? String(aeSt.currentGoal).trim() : '';
    const gTarget = (aeSt && aeSt.currentGoalTarget) ? String(aeSt.currentGoalTarget).trim() : '';
    if (gTarget && gTarget !== 'なし') {
      const body = gText || `${gTarget}へ向かう`;
      return `[いまの目標] ${body}（対象:${gTarget} / 維持または理由付きで切替可）`;
    }
    return '[いまの目標] 未定（周囲と体調を見て自分で1つ決めよう）';
  }

  function getThreatLine() {
    const AE = window.ActionEngine;
    if (!AE || typeof AE.getNearbyThreats !== 'function') return '';
    const threats = AE.getNearbyThreats();
    if (!Array.isArray(threats) || !threats.length) return '';
    const parts = threats.slice(0, 3).map(th => {
      const dirTxt = th.rel ? `${th.rel}(${th.distLabel || '近く'})` : '近く';
      return `${dirTxt}:${th.name || '危険な存在'}`;
    });
    const hint = isLegacyFacilitiesEnabled()
      ? '危険を避けて建物や気球へ避難できる'
      : '危険を避けて安全な方向へ避難できる';
    return `[周囲の危険] ${parts.join(' / ')}（${hint}）`;
  }

  function getJustLearnedLine() {
    const aeSt = (window.ActionEngine && window.ActionEngine.state) ? window.ActionEngine.state : null;
    const phaseInfo = getPhaseInfo();
    const lines = [];
    if (phaseInfo && phaseInfo.hasUnknownKindInSight) {
      if (aeSt && aeSt.justDiscoveredBalloon && !(aeSt.recognizedKinds && aeSt.recognizedKinds.balloon)) {
        lines.push('[未知の視界] [V1]気球が見えた（確認(point)か接近を選べる）');
      }
      if (aeSt && aeSt.justDiscoveredChest && aeSt.justDiscoveredChest.id && !(aeSt.recognizedKinds && aeSt.recognizedKinds.chest)) {
        const cLbl = aeSt.justDiscoveredChest.label || (aeSt.justDiscoveredChest.code ? `[${aeSt.justDiscoveredChest.code}]宝箱` : '[C1]宝箱');
        lines.push(`[未知の視界] ${cLbl}が見えた（確認(point)か接近を選べる）`);
      }
    }
    if (aeSt && aeSt.lastMemoryChangeNotice) {
      lines.push(`[記憶と現実の変化] ${aeSt.lastMemoryChangeNotice}`);
    }
    const f = aeSt ? aeSt.justLearnedFacility : null;
    if (f && f.name) {
      const lbl = f.label || (f.code ? `[${f.code}]${f.name}` : f.name);
      lines.push(`[ルール習得済] さきほど${lbl}の使い方を覚えた（さっそく活用するか外へ出るか選べる）`);
    }
    return lines.join('\n');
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
    const tag = (n) => (n < 30 ? `${n}(危険)` : `${n}`);
    const lowCount = [thirst, hunger, energy, fulfillment].filter(x => x < 30).length;
    const drainNote = lowCount > 0 ? ` (※30未満×${lowCount}で毎ターン体力追加-${lowCount})` : '';
    const criticalNote = (health < 30 || thirst < 30 || hunger < 30)
      ? ' 【緊急:回復最優先】'
      : '';
    return [
      '[体の状態]',
      `${L.health}:${tag(health)}`,
      `${L.thirst}:${tag(thirst)}`,
      `${L.hunger}:${tag(hunger)}`,
      `${L.energy}:${tag(energy)}`,
      `${L.fulfillment}:${tag(fulfillment)}${drainNote}${criticalNote}`
    ].join(' ');
  }

  function getLearnedFacilitiesLine() {
    const AE = window.ActionEngine;
    if (!AE || typeof AE.getLearnedRulesList !== 'function') return '';
    const data = AE.getLearnedRulesList();
    if (!data || !Array.isArray(data.items) || !data.items.length) return '';
    const compactMap = {
      home:     '[H1]自分の家:sleep(n:5各+50/n:10各+100)',
      exchange: '[F1]交換所:土×5→水・おにぎり/宝石×1→湧き水',
      storage:  '[F2]保管庫:持ち物・空箱の預け/取出',
      balloon:  '[V1]気球:遠方飛行・降下着陸・側面降車'
    };
    const parts = data.items.map(it => compactMap[it.id] || `${it.label}:${it.summary}`);
    return `[覚えた設備] ${parts.join(' / ')}`;
  }

  function formatItemWearSuffix(item) {
    const AE = window.ActionEngine;
    if (!item || typeof item !== 'object' || !item.isCrafted || item.craftKind === 'food') return '';
    if (!AE || typeof AE.getItemDurabilityState !== 'function') return '';
    const dState = AE.getItemDurabilityState(item);
    if (dState.durability <= 1) return '(壊れかけ)';
    if (dState.durability === 2) return '(傷みあり)';
    return '';
  }

  function getBagLine() {
    const rawBag = (window.ActionEngine && window.ActionEngine.state && Array.isArray(window.ActionEngine.state.bag))
      ? window.ActionEngine.state.bag : [];
    const totals = {};
    const craftedEntries = [];
    rawBag.forEach(slot => {
      if (!slot) return;
      if (typeof slot === 'object' && slot.isCrafted && slot.id && Number(slot.count) > 0) {
        const cName = String(slot.name || slot.id).trim();
        craftedEntries.push(`${cName}${formatItemWearSuffix(slot)}×1`);
        return;
      }
      if (typeof slot === 'object' && slot.equipSlot && slot.id && Number(slot.count) > 0) {
        const eName = String(slot.name || slot.id).trim();
        craftedEntries.push(`${eName}${formatItemWearSuffix(slot)}×1`);
        return;
      }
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
    }).concat(craftedEntries);
    return `[持ち物] ${entries.length ? entries.join(', ') : 'なし'}`;
  }

  function getEquipmentLine() {
    const AE = window.ActionEngine;
    if (!AE || typeof AE.getEquipmentState !== 'function') return '';
    const eq = AE.getEquipmentState();
    if (!eq || typeof eq !== 'object') return '';
    const names = [];
    ['mobility', 'wear', 'tool'].forEach(slotKey => {
      const item = eq[slotKey];
      if (item && typeof item === 'object' && (item.name || item.id)) {
        names.push(`${String(item.name || item.id).trim()}${formatItemWearSuffix(item)}`);
      }
    });
    if (!names.length) return '';
    return `[装備] ${names.join(', ')}`;
  }

  function getSurroundingsLines() {
    const eng = window.ActionEngine;
    const aeSt = (eng && eng.state) ? eng.state : null;
    const insideId = (aeSt && aeSt.insideBuildingId) || (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.insideBuildingId) || null;
    const isClosedIndoor = Boolean(insideId && insideId !== 'balloon');
    const distantLabel = insideId === 'balloon'
      ? '周囲に見える場所(気球から360°見渡せる)'
      : (isClosedIndoor ? '外の様子' : '遠くに見える');
    const fallbackAdj = '前:平ら(土) / 右前:平ら(土) / 右:平ら(土) / 右後:平ら(土) / 後:平ら(土) / 左後:平ら(土) / 左:平ら(土) / 左前:平ら(土) / 上:空 / 下:地面 / 前上:空 / 右上:空 / 後上:空 / 左上:空 / 前下:土(掘れる) / 右下:土(掘れる) / 後下:土(掘れる) / 左下:土(掘れる)';

    if (eng && typeof eng.getRelativeSurroundings === 'function') {
      const s = eng.getRelativeSurroundings();
      const reachableList = Array.isArray(s.reachable) ? s.reachable : [];
      const distantList = Array.isArray(s.distant)
        ? s.distant
        : (Array.isArray(s.visible) ? s.visible : []);
      const memoryPlaces = Array.isArray(s.memoryPlaces) ? s.memoryPlaces : [];

      const distantText = isClosedIndoor
        ? '壁で見えない（出口ドアから外へ出る）'
        : (distantList.length ? distantList.join(' / ') : '特になし');

      const out = [
        '[周囲(自分基準)]',
        `手が届く: ${reachableList.length ? reachableList.join(' / ') : 'なし'}`,
        `${distantLabel}: ${distantText}`,
        `足元と隣: ${s.adjacentText || fallbackAdj}`
      ];
      if (memoryPlaces.length > 0) {
        const memTitle = isClosedIndoor
          ? '[空間記憶(外へ出てから向かえる)]'
          : '[空間記憶]';
        out.push(`${memTitle}: ${memoryPlaces.join(' / ')}`);
      }
      return out;
    }
    return [
      '[周囲(自分基準)]',
      '手が届く: なし',
      `${distantLabel}: ${isClosedIndoor ? '壁で見えない（出口ドアから外へ出る）' : '特になし'}`,
      `足元と隣: ${fallbackAdj}`
    ];
  }

  function getOptionSetsLines() {
    const eng = window.ActionEngine;
    if (!eng || typeof eng.getContextualOptionSets !== 'function') return [];
    const sets = eng.getContextualOptionSets();
    if (!Array.isArray(sets) || !sets.length) return [];

    const lines = ['[選択肢(5パターン)]'];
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
    else lines.push('・なし');

    lines.push('【重要な記憶】');
    const impItems = importantSrc.slice(-lim.IMPORTANT).map(formatMemoryEntry).filter(Boolean);
    if (impItems.length) impItems.forEach(t => lines.push(`・${t}`));
    else lines.push('・なし');

    lines.push('【失敗・成功】');
    const outItems = outcomesSrc.slice(-lim.OUTCOMES).map(formatMemoryEntry).filter(Boolean);
    if (outItems.length) outItems.forEach(t => lines.push(`・${t}`));
    else lines.push('・なし');

    return lines;
  }

  function getAiMemoryModeSafe() {
    if (typeof window.getAiMemoryMode === 'function') {
      return window.getAiMemoryMode() === 'long_term' ? 'long_term' : 'rolling';
    }
    return 'rolling';
  }

  function sanitizeLongTermMemoLines(raw) {
    if (typeof window.normalizeLongTermMemo === 'function') {
      return window.normalizeLongTermMemo(raw);
    }
    let rawLines = [];
    if (Array.isArray(raw)) rawLines = raw;
    else if (typeof raw === 'string') rawLines = raw.split(/\r\n|\r|\n/);
    else return [];
    const out = [];
    for (let i = 0; i < rawLines.length; i++) {
      const item = rawLines[i];
      if (item == null || typeof item === 'object') continue;
      const cleaned = String(item)
        .replace(/[\u0000-\u001f\u007f]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 45)
        .trim();
      if (!cleaned) continue;
      out.push(cleaned);
      if (out.length >= 5) break;
    }
    return out;
  }

  function normalizeLongTermMemoInput(raw) {
    if (Array.isArray(raw)) {
      return { provided: true, lines: sanitizeLongTermMemoLines(raw) };
    }
    return { provided: false, lines: null };
  }

  function getLongTermMemoLines() {
    if (getAiMemoryModeSafe() !== 'long_term') return [];
    const src = (typeof ROBOT !== 'undefined' && ROBOT && Array.isArray(ROBOT.longTermMemo))
      ? sanitizeLongTermMemoLines(ROBOT.longTermMemo)
      : [];
    const lines = ['【自分のメモ】(自動で消えない・書き換え自由・最大5行・各45文字以内)'];
    if (src.length) src.forEach(t => lines.push(`・${t}`));
    else lines.push('・（まだなし）');
    return lines;
  }

  function buildUserPrompt() {
    const surroundingsLines = getSurroundingsLines();
    const blocks = [
      getTimeAndPostureLine(),
      getCurrentGoalLine()
    ];
    const threatLine = getThreatLine();
    if (threatLine) blocks.push(threatLine);
    const learnedLine = getJustLearnedLine();
    if (learnedLine) blocks.push(learnedLine);
    blocks.push(getGaugesLine());
    const facilitiesLine = getLearnedFacilitiesLine();
    if (facilitiesLine) blocks.push(facilitiesLine);
    blocks.push(getBagLine());
    const equipLine = getEquipmentLine();
    if (equipLine) blocks.push(equipLine);
    blocks.push(
      ...surroundingsLines,
      ...getOptionSetsLines(),
      ...getMemoryReportLines(),
      ...getLongTermMemoLines()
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
    const promptText = buildUserPrompt();
    const systemText = buildSystemPrompt(promptText);
    return {
      mode: 'text',
      systemText,
      promptText,
      sendImageUrl: null,
      previewImageUrl,
      fpvImageUrl: previewImageUrl,
      isMoving
    };
  }

  function normalizeDir(rawDir) {
    const s = String(rawDir || '').trim();
    if (INPUT_CONFIG.REL_DIRS.includes(s)) return s;

    const horizValid = ['前', '右前', '右', '右後', '後', '左後', '左', '左前'];
    if (s.length >= 2 && (s.startsWith('上') || s.startsWith('下'))) {
      const vChar = s[0];
      const rest = s.slice(1);
      if (horizValid.includes(rest)) return `${rest}${vChar}`;
    }

    const low = s.toLowerCase().replace(/[\s\-]+/g, '_');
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
      front_up: '前上', forward_up: '前上', up_front: '前上',
      front_right_up: '右前上', right_up: '右上', back_right_up: '右後上',
      back_up: '後上', back_left_up: '左後上', left_up: '左上', front_left_up: '左前上',
      front_down: '前下', forward_down: '前下', down_front: '前下',
      front_right_down: '右前下', right_down: '右下', back_right_down: '右後下',
      back_down: '後下', back_left_down: '左後下', left_down: '左下', front_left_down: '左前下',
      none: 'なし', '': 'なし'
    };
    return map[low] || '前';
  }

  const VALID_ACTION_IDS = ['move', 'point', 'interact', 'dig', 'place', 'pickup', 'eat', 'drink', 'posture', 'throw', 'push', 'play', 'rest', 'sleep', 'craft', 'build'];

  function normalizeAction(rawAction, rawTarget = '') {
    const s = String(rawAction ?? '').trim().toLowerCase();
    const t = String(rawTarget || '').trim();
    if (s === 'posture' && (t.includes('確認') || t.includes('発見') || t.toLowerCase().includes('point'))) {
      return 'point';
    }
    if (VALID_ACTION_IDS.includes(s)) return s;
    if (s === 'discover' || s === 'recognize' || s === 'arm_point' || s === 'indicate' || s === 'confirm') return 'point';
    if (s === 'swim' || s === 'fly') return 'move';
    if (s === 'look' || s === 'observe' || s === 'watch') return 'posture';
    if (s === 'get' || s === 'loot' || s === 'grab') return 'pickup';
    if (s === 'read' || s === 'exchange' || s === 'store' || s === 'take' || s === 'use' || s === 'check' || s === 'open' || s === 'fill') return 'interact';
    return s;
  }

  function normalizeEmotion(rawEmotion) {
    const s = String(rawEmotion || '').trim().toLowerCase();
    if (INPUT_CONFIG.EMOTIONS.includes(s)) return s;
    const jpMap = { '通常': 'normal', '喜': 'joy', '怒': 'anger', '悲': 'sad', '驚': 'surprise' };
    return jpMap[String(rawEmotion || '').trim()] || 'normal';
  }

  function resolveFallbackChestCode(targetVal) {
    const VW = window.VoxelWorld;
    const AE = window.ActionEngine;
    if (!VW) return 'C1';
    if (typeof VW.getChestByCode === 'function' && targetVal) {
      const hit = VW.getChestByCode(targetVal);
      if (hit && hit.code) return String(hit.code).toUpperCase();
    }
    const aeSt = AE && AE.state ? AE.state : null;
    if (aeSt && aeSt.carriedChest && aeSt.carriedChest.code) {
      return String(aeSt.carriedChest.code).toUpperCase();
    }
    const chests = (typeof VW.getChests === 'function') ? VW.getChests() : [];
    const exposed = chests.filter(c => c && (typeof VW.isChestExposed !== 'function' || VW.isChestExposed(c)));
    const pool = exposed.length ? exposed : chests;
    if (!pool.length) return 'C1';
    const pos = (AE && typeof AE.getRobotPos === 'function')
      ? AE.getRobotPos()
      : ((typeof ROBOT !== 'undefined' && ROBOT && ROBOT.pos) ? ROBOT.pos : { x: 2, y: 0, z: 2 });
    let best = pool[0], bestD = Infinity;
    pool.forEach(c => {
      const d = Math.hypot((c.x || 0) - (pos.x || 0), (c.z || 0) - (pos.z || 0)) + Math.abs((c.y || 0) - (pos.y || 0)) * 2;
      if (d < bestD) { bestD = d; best = c; }
    });
    return (best && best.code) ? String(best.code).toUpperCase() : 'C1';
  }

  // #4 裸の番号(F1/F2/H1/V1/C1/N1等)を必ず「番号＋名称セット」へ自動補完
  function expandBareBuildingCodesToLabeledNames(text) {
    let out = String(text || '');
    out = out.replace(/(^|[^A-Za-z0-9])\[?F1\]?(?:\s*交換所)?(?![A-Za-z0-9])/gi, '$1[F1]交換所');
    out = out.replace(/(^|[^A-Za-z0-9])\[?F2\]?(?:\s*保管庫)?(?![A-Za-z0-9])/gi, '$1[F2]保管庫');
    out = out.replace(/(^|[^A-Za-z0-9])\[?H1\]?(?:\s*(?:自分の)?家)?(?![A-Za-z0-9])/gi, '$1[H1]自分の家');
    out = out.replace(/(^|[^A-Za-z0-9])\[?V1\]?(?:\s*気球)?(?![A-Za-z0-9])/gi, '$1[V1]気球');
    out = out.replace(/(^|[^A-Za-z0-9])\[?(C\d+)\]?(?:\s*宝箱)?(?![A-Za-z0-9])/gi, (m, pre, code) => {
      return `${pre}[${String(code).toUpperCase()}]宝箱`;
    });
    const VW = window.VoxelWorld;
    if (VW && typeof VW.getNatureObjects === 'function') {
      VW.getNatureObjects().forEach(obj => {
        if (!obj || !obj.code || !obj.name) return;
        const codeUp = String(obj.code).toUpperCase();
        const escapedName = String(obj.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(`(^|[^A-Za-z0-9])\\[?${codeUp}\\]?(?:\\s*${escapedName})?(?![A-Za-z0-9])`, 'gi');
        out = out.replace(re, `$1[${codeUp}]${obj.name}`);
      });
    }
    return out;
  }

  function applyVisitedBuildingLabelsAndSimpleTone(text) {
    const AE = window.ActionEngine;
    const aeSt = (AE && AE.state) ? AE.state : null;
    const visited = (aeSt && aeSt.visitedBuildings) ? aeSt.visitedBuildings : {};
    let out = String(text || '');

    const isVisitedId = (id) => Boolean(visited[id]);

    if (isVisitedId('home')) {
      const HOME_TOKEN = '__HOME_CODE_LABEL__';
      out = out.replace(/(\[H1\]\s*)?自分の家/gi, HOME_TOKEN);
      out = out.replace(/家(?![族具賃])/g, HOME_TOKEN);
      out = out.split(HOME_TOKEN).join('[H1]自分の家');
    }
    if (isVisitedId('exchange')) {
      out = out.replace(/(\[F1\]\s*)?交換所/gi, '[F1]交換所');
    }
    if (isVisitedId('storage')) {
      out = out.replace(/(\[F2\]\s*)?保管庫/gi, '[F2]保管庫');
    }

    out = out
      .replace(/帰還しよう/g, '戻ろう')
      .replace(/帰還する/g, '戻る')
      .replace(/帰還/g, '移動')
      .replace(/帰ってみよう/g, '戻ってみよう')
      .replace(/帰ってみる/g, '戻ってみる')
      .replace(/帰ろう/g, '向かおう')
      .replace(/帰る/g, '向かう');

    return out;
  }

  function sanitizeThoughtText(rawThought, targetVal = '') {
    let cleaned = String(rawThought || '')
      .replace(/\[(?:B|I)\d+\]\s*/gi, '')
      .replace(/(?:^|[^A-Za-z0-9\[])B\d+\s*建物/gi, (m) => m.replace(/B\d+\s*建物/i, 'あの建物'))
      .replace(/(?:^|[^A-Za-z0-9\[])B\d+(?![A-Za-z0-9\]])/gi, (m) => m.replace(/B\d+/i, 'あの建物'))
      .replace(/(?:^|[^A-Za-z0-9\[])I\d+(?![A-Za-z0-9\]])/gi, (m) => m.replace(/I\d+/i, ''))
      .replace(/あの建物建物/g, 'あの建物')
      .replace(/\s+/g, ' ')
      .trim();

    // #4 番号単体(F1/F2/H1/V1/C1等)を先に番号＋建物名セットへ統一
    cleaned = expandBareBuildingCodesToLabeledNames(cleaned);

    if (cleaned.includes('宝箱')) {
      const chestCode = resolveFallbackChestCode(targetVal);
      cleaned = cleaned.replace(/(\[C\d+\])?宝箱(発見)?/gi, (m, codePrefix, discSuffix) => {
        if (codePrefix || discSuffix) return m;
        return `[${chestCode}]宝箱`;
      });
    }

    if (cleaned.includes('気球')) {
      cleaned = cleaned.replace(/(\[V\d+\])?気球(発見)?/gi, (m, codePrefix, discSuffix) => {
        if (codePrefix || discSuffix) return m;
        return '[V1]気球';
      });
    }

    cleaned = applyVisitedBuildingLabelsAndSimpleTone(cleaned);
    cleaned = cleaned.slice(0, 60);
    return cleaned || '……';
  }

  function isAutoGoalTargetCandidate(rawTarget) {
    const s = String(rawTarget || '').trim();
    if (!s || s === 'なし' || s.toLowerCase() === 'none') return false;
    if (/降り|おり|外|出る|出口|観察|すべて|全部|取り出|預け|立ち|しゃが|座り|ジャンプ|周囲|地面|足元/.test(s)) return false;
    if (/\[?(?:B|F|H|V|C|N|S|E)\d+\]?/i.test(s)) return true;
    if (/建物|交換所|保管庫|自分の家|気球|宝箱|湧き水|木の板|看板|りんごの木|リンゴの木|ヤシの木|桜の木|杉の木|岩|温泉の源泉|温泉|源泉|おんせん|げんせん|hot_spring|野花のしげみ|野花|のばな|しげみ|wildflower_patch|潮だまり|しおだまり|tide_pool|見晴らしの切り株|切り株|きりかぶ|hilltop_stump|たびの住人|しまリス|うみどり|かげの生き物/i.test(s)) return true;
    return false;
  }

  function normalizeCraftPayload(rawCraft) {
    if (!rawCraft || typeof rawCraft !== 'object') return null;
    let materials = [];
    if (Array.isArray(rawCraft.materials)) {
      materials = rawCraft.materials.map(x => String(x || '').trim()).filter(Boolean).slice(0, 6);
    } else if (typeof rawCraft.materials === 'string' && rawCraft.materials.trim()) {
      materials = rawCraft.materials.split(/[、,・\/／\s　&＆＋+と]+/).map(x => x.trim()).filter(Boolean).slice(0, 6);
    }
    const rawDesign = (rawCraft.design && typeof rawCraft.design === 'object') ? rawCraft.design : {};
    return {
      materials,
      name: String(rawCraft.name || '').trim().slice(0, 24),
      intent: String(rawCraft.intent || '').trim().slice(0, 32),
      shape: String(rawCraft.shape ?? rawDesign.shape ?? '').trim().slice(0, 20),
      color: String(rawCraft.color ?? rawDesign.color ?? '').trim().slice(0, 20)
    };
  }

  function normalizeBuildPayload(rawBuild) {
    if (!rawBuild || typeof rawBuild !== 'object') return null;
    let materials = [];
    if (Array.isArray(rawBuild.materials)) {
      materials = rawBuild.materials.map(x => String(x || '').trim()).filter(Boolean).slice(0, 6);
    } else if (typeof rawBuild.materials === 'string' && rawBuild.materials.trim()) {
      materials = rawBuild.materials.split(/[、,・\/／\s　&＆＋+と]+/).map(x => x.trim()).filter(Boolean).slice(0, 6);
    }
    const rawDesign = (rawBuild.design && typeof rawBuild.design === 'object') ? rawBuild.design : {};
    const out = {
      materials,
      name: String(rawBuild.name || '').trim().slice(0, 24),
      intent: String(rawBuild.intent || '').trim().slice(0, 32),
      style: String(rawBuild.style ?? rawDesign.style ?? '').trim().slice(0, 20),
      color: String(rawBuild.color ?? rawDesign.color ?? '').trim().slice(0, 20)
    };
    const bTarget = String(rawBuild.target || '').trim().slice(0, 32);
    if (bTarget && bTarget !== 'なし' && bTarget.toLowerCase() !== 'none') {
      out.target = bTarget;
    }
    return out;
  }

  function normalizeDecision(raw) {
    const obj = (raw && typeof raw === 'object') ? raw : {};
    const lims = getMoveLimits();
    const target = String(obj.target || 'なし').trim() || 'なし';
    const action = normalizeAction(obj.action, target);
    const dir = normalizeDir(obj.dir);
    const rawN = Number(obj.n ?? obj.steps ?? obj.count ?? 1);
    const maxN = action === 'move'
      ? (isLegacyFacilitiesEnabled() ? Math.max(lims.walkMaxStep, lims.balloonMaxStep) : lims.walkMaxStep)
      : 99;
    const n = Number.isFinite(rawN) ? Math.max(1, Math.min(maxN, Math.round(rawN))) : 1;
    const emotion = normalizeEmotion(obj.emotion);
    let goal = String(obj.goal || '').replace(/\s+/g, ' ').trim().slice(0, 32);
    let goalTarget = String(obj.goalTarget ?? obj.goal_target ?? '').trim() || 'なし';

    if ((goalTarget === 'なし' || goalTarget.toLowerCase() === 'none')
        && ['move', 'point', 'interact'].includes(action)
        && isAutoGoalTargetCandidate(target)) {
      goalTarget = target;
      if (!goal) goal = `${target}へ向かう`.slice(0, 32);
    }

    const thought = sanitizeThoughtText(obj.thought, target !== 'なし' ? target : goalTarget);
    const craft = normalizeCraftPayload(obj.craft);
    const build = normalizeBuildPayload(obj.build);
    const memoParsed = normalizeLongTermMemoInput(obj.memo);

    const AE = window.ActionEngine;
    if (VALID_ACTION_IDS.includes(action) && AE && typeof AE.setPendingGoalDecision === 'function') {
      AE.setPendingGoalDecision({ goal, goalTarget, thought, action, dir, target });
    }

    const out = { goal, goalTarget, action, dir, n, target, emotion, thought };
    if (craft) out.craft = craft;
    if (build) out.build = build;
    if (memoParsed.provided) {
      out.memo = memoParsed.lines;
      out.hasMemoUpdate = true;
    }
    return out;
  }

  SYS.input = {
    CONFIG: INPUT_CONFIG,
    getMoveLimits,
    getPhaseInfo,
    getExposedActionIds,
    buildSystemPrompt,
    buildUserPrompt,
    buildPayload,
    normalizeDecision,
    normalizeDir,
    normalizeAction,
    normalizeEmotion
  };
})();
