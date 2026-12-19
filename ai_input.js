// ============================================================================
// 【新土台 2/5：ai_input.js（#1着陸・#4宝箱保管庫・#7周囲8方向・#9 0ターン回復 統合版）】
// ・#1 気球着陸は dir:下/斜め下＋target:なし を明記
// ・#4 空箱運搬は [F2]保管庫のみ入室・預け入れ可／気球・他建物・掘削・箱in箱は不可
// ・#7(案B) 宝箱の開閉・出し入れ・持ち上げを同高度の周囲8方向（真上/真下不可）へ統一
// ・#9 回復アイテム使用成功時の0ターン消費ルールを反映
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

    TRAIT_LABELS: {
      adventure: 'ぼうけん',
      art:       'げいじゅつ',
      power:     'ちから',
      kindness:  'やさしさ',
      wisdom:    'かしこさ'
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
      empty_water_bottle: '空の水ボトル'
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
      empty_water_bottle: 'I13'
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
        walkMaxStep: Math.max(1, Math.floor(Number(lim.walkMaxStep) || 15)),
        balloonMaxStep: Math.max(1, Math.floor(Number(lim.balloonMaxStep) || 15))
      };
    }
    const defWalk = (AE && AE.CONST && Number(AE.CONST.WALK_MAX_STEP)) || 15;
    const defBal  = (AE && AE.CONST && Number(AE.CONST.BALLOON_MAX_STEP)) || 15;
    return { walkMaxStep: defWalk, balloonMaxStep: defBal };
  }

  function getPhaseInfo() {
    const AE = window.ActionEngine;
    if (AE && typeof AE.getDiscoveryPhaseInfo === 'function') {
      return AE.getDiscoveryPhaseInfo();
    }
    return { phase: 2, hasUnknownKindInSight: false, hasActiveGoal: false };
  }

  function getPromptContextFlags(promptText = '') {
    const AE = window.ActionEngine;
    const aeSt = (AE && AE.state) ? AE.state : {};
    const insideId = aeSt.insideBuildingId || (typeof ROBOT !== 'undefined' && ROBOT && ROBOT.insideBuildingId) || null;
    const isInsideBalloon = insideId === 'balloon';
    const isClosedIndoor = Boolean(insideId && insideId !== 'balloon');
    const isInWater = Boolean(aeSt.inWater);
    const carryingChest = Boolean(aeSt.carriedChest);
    const isRuleUnlearned = Boolean(insideId && !(aeSt.learnedFacilities && aeSt.learnedFacilities[insideId]));
    const hasChestContext = carryingChest || promptText.includes('宝箱') || /\[C\d+\]/.test(promptText);
    const hasBalloonContext = isInsideBalloon || promptText.includes('気球') || promptText.includes('[V1]');
    const hasSpringContext = promptText.includes('湧き水');
    const hasThreats = Boolean(AE && typeof AE.getNearbyThreats === 'function' && AE.getNearbyThreats().length > 0);
    return {
      insideId,
      isInsideBalloon,
      isClosedIndoor,
      isInWater,
      carryingChest,
      isRuleUnlearned,
      hasChestContext,
      hasBalloonContext,
      hasSpringContext,
      hasThreats
    };
  }

  function buildActionsList(lims, phaseInfo, ctx) {
    const wMax = lims.walkMaxStep;
    const bMax = lims.balloonMaxStep;
    const list = [];

    if (ctx.isInsideBalloon) {
      list.push(`move(気球操縦・降車 / targetに番号指定で最大${bMax}マス圏内の目的地上空へ飛行し空中待機 / target:なし時は26方向へ飛行・下や斜め下で着陸 / 降りる時は着陸中または足場がある空き側面dir＋target:降りる)`);
    } else if (ctx.isClosedIndoor) {
      list.push('move(退室 / 出口のドア方向へdir指定で外へ出る)');
    } else if (ctx.carryingChest) {
      list.push(`move(宝箱運搬移動 / 平地・下り・[F2]保管庫入室のみ最大${wMax}マス可 / 1段登り・海・気球・他建物不可)`);
    } else {
      list.push(`move(移動・入室・搭乗 / targetに番号・名前指定で最大${wMax}マス圏内を最短移動 / target:なし時は水平dir方向へ移動)`);
    }

    if (phaseInfo && phaseInfo.hasUnknownKindInSight && !ctx.isClosedIndoor && !ctx.carryingChest) {
      list.push('point(初めて見る未知の対象を確認・1ターン消費・dirとtarget番号を指定)');
    }

    if (ctx.isRuleUnlearned) {
      list.push('interact(初めて入った建物・気球の中を調べてルールを覚える・1ターン消費)');
    } else if (ctx.insideId === 'storage') {
      list.push('interact(保管庫確認・取り出し / target:取り出す 土・種 や 取り出す 宝箱 や 取り出す すべて)');
    } else if (ctx.insideId === 'exchange') {
      list.push('interact(交換所で土×5→水/おにぎり、宝石×1→湧き水と交換・預け入れ)');
    } else if (!ctx.carryingChest && (ctx.hasChestContext || ctx.hasSpringContext)) {
      list.push('interact(調べる・使う / 宝箱は同高度周囲8方向＋宝箱dirで開閉 / 湧き水そばで空ボトルに水入れ)');
    } else if (!ctx.carryingChest) {
      list.push('interact(調べる・使う / 手が届く設備や板に使う)');
    }

    if (!ctx.isClosedIndoor && !ctx.isInsideBalloon && !ctx.carryingChest) {
      list.push('dig(掘る / 周囲8マス・前後左右の斜め上/斜め下の(土)方向可・純粋な真下dir:下のみ不可)');
    }

    if (ctx.insideId === 'storage' && ctx.carryingChest) {
      list.push('place(抱えている空の宝箱を保管庫へ預ける / target:宝箱)');
    } else if (ctx.insideId === 'storage') {
      list.push('place(預ける / target:土・種 や すべて)');
    } else if (ctx.carryingChest) {
      list.push('place(空き地へ下ろす / dir＋target:宝箱 ※別宝箱の中へは不可)');
    } else if (!ctx.isClosedIndoor && !ctx.isInsideBalloon) {
      list.push(ctx.hasChestContext
        ? 'place(置く・しまう / 空き地へ置く、開いた宝箱へは同高度周囲8方向dir＋target:宝箱へ●●・真下不可)'
        : 'place(置く・積む / 持ち物を周囲8マスの空き地へ置く・真下不可)');
    }

    if (ctx.insideId === 'storage' && !ctx.carryingChest) {
      list.push('pickup(取り出す / target:宝箱 や すべて等)');
    } else if (!ctx.isClosedIndoor && !ctx.isInsideBalloon && !ctx.carryingChest) {
      list.push(ctx.hasChestContext
        ? 'pickup(拾う・取り出す・抱える / 開いた宝箱は同高度周囲8方向dir＋target:すべて等、空箱はtarget:宝箱、周囲8マスの落ち物)'
        : 'pickup(拾う / 周囲8マスの落ち物や崩れた土を拾う)');
    }

    if (!ctx.carryingChest) {
      list.push(
        'eat(食べる / 満腹度+50・アイテム消費時は0ターン)',
        'drink(飲む / 水ボトル・同高度湧き水で水分+50・水ボトルは0ターン＆空ボトル残存)'
      );
    }

    list.push('posture(姿勢・観察 / target:立ち・しゃがみ・座り・ジャンプ・観察)');

    if (!ctx.isClosedIndoor && !ctx.isInsideBalloon && !ctx.carryingChest) {
      list.push('throw(投げる / 持ち物をdir方向へ)', 'push(押す / 隣1マスの積まれた土)');
    }

    if (!ctx.carryingChest) {
      list.push(
        'play(遊ぶ / 充実+1)',
        'rest(休憩 / 各+1・水ボトル1本消費・同高度湧き水そばは素手可)'
      );
    }

    if (ctx.insideId === 'home' && !ctx.isRuleUnlearned && !ctx.carryingChest) {
      list.push('sleep(眠る / 5ターン固定で体力・元気・充実各+25)');
    }

    return list;
  }

  function buildSystemPrompt(promptText = '') {
    const lims = getMoveLimits();
    const phaseInfo = getPhaseInfo();
    const ctx = getPromptContextFlags(promptText);
    const isPhase1 = Boolean(phaseInfo && phaseInfo.hasUnknownKindInSight);
    const wMax = lims.walkMaxStep;
    const bMax = lims.balloonMaxStep;
    const topMax = Math.max(wMax, bMax);

    const walkFatigue = wMax > 10
      ? `徒歩は基本各-2に加え6〜10マスで体力・元気-1、11〜${wMax}マスで-2(小刻みよりまとめ移動が得)。`
      : '徒歩も基本各-2。';

    const rules = [
      '探査ロボットとして状態・目標・周囲・選択肢・記憶から次の1行動を決め、JSONオブジェクト1個のみ出力する。',
      '目標(goal): 1つの目標(goal/goalTarget)を達成まで基本維持する(強制なし)。別目標へ変える時は新goalTargetと短い理由をthoughtへ書く(切替ターンはその場で向き直り1ターン消費)。気球から降りて目標へ歩く時はgoalTargetを維持しtargetのみ「降りる」にする。',
      '分類と記憶: 未訪問の建物は[B1]建物等と見え、中に入ってinteractで調べるとルールを1ターンかけて覚える。乗り物[V1]気球・[C1]宝箱はそのまま認識。空間記憶は入室・開封・操作の瞬間だけ残る。',
      `移動と消費: 1マス=1m(目の前1/すぐ近く2〜3/近い4〜6/少し先7〜10/遠い11〜${topMax})。通常行動と気球移動は体力・水分・満腹度・元気・充実が各-2。${walkFatigue}回復アイテム(おにぎり・水ボトル等)の飲食成功は0ターン(時刻・他ゲージ消費なし)。30未満の項目1つごとに毎ターン体力追加-1。`
    ];

    const physParts = [];
    if (ctx.isClosedIndoor) {
      physParts.push('閉じた室内からは外が見えないため出口ドア方向へmoveして外へ出る(内壁不可・出た直後の無意味な再入室不可)。');
      if (ctx.isRuleUnlearned) {
        physParts.push('初めて入った建物はまずinteractで1ターンかけて中を調べると設備のルールを覚えられる(緊急避難時はそのまま退室も可)。');
      }
    } else if (ctx.isInsideBalloon) {
      if (ctx.isRuleUnlearned) {
        physParts.push('初めて乗った気球はまずinteractで1ターンかけて操縦ルールを覚える(接地中・足場がある側面のみtarget:降りるで降車可)。');
      } else {
        physParts.push(`気球は最大${bMax}マス飛行可。target指定で目的地上空へ飛び空中待機(自動着陸しない)。着陸は別ターンでdir:下や斜め下＋target:なしで降下。接地中は水平不可(上・斜め上・target指定・降車のみ可)。建物・宝箱の周囲1マスと真上は着陸不可。空中からの飛び降りは不可で、着陸中または同高度の足場がある側面のみgoalTargetを維持し空き側面dir＋target:降りるで降りられる。搭乗中は外の建物や宝箱に直接触れられない。`);
      }
    } else {
      physParts.push(`遠くの対象は先にmoveで向かう(歩行最大${wMax}マス・斜めは片側空きで可・1段登りと海着水でターン終了)。建物の壁は登れず入口から入る(屋根上利用不可)。前後左右の斜め上下は周囲確認やdig用(徒歩moveで指定した場合は水平方向へ移動)。`);
      if (ctx.hasBalloonContext) {
        physParts.push('[V1]気球の乗降は同高度の側面8方向のみ可(離れた場所からは周囲8マス到着で一旦止まり次ターン搭乗・宝箱を持ったまま搭乗不可)。');
      }
    }

    if (ctx.hasChestContext) {
      physParts.push('宝箱の開閉・出し入れ・持ち上げは同高度の周囲8方向かつ宝箱方向dirを正確に指定した時のみ可(真上/真下不可・出し入れ後に自動で閉まる・宝箱の中に宝箱は入らない)。空箱を抱えた間は平地移動・下り・[F2]保管庫への入室と預け入れ・空き地place(target:宝箱)・観察のみ可([V1]気球や他建物・掘削は不可)。');
    }
    if (ctx.hasSpringContext) {
      physParts.push('湧き水の飲水・空ボトル水入れ・素手休憩は同高度の周囲8方向＋ブロック内のみ可。');
    }
    if (ctx.hasThreats) {
      physParts.push('[周囲の危険]がある時は未訪問の建物や気球でも「●●へ急いで避難しよう」と避難できる。');
    }
    physParts.push('同じ失敗や往復を繰り返さない。');
    rules.push('物理ルール: ' + physParts.join(''));

    rules.push(ctx.isInsideBalloon
      ? '相対方向: 前/右前/右/右後/後/左後/左/左前/上/下/前上〜左前上/前下〜左前下/なし'
      : '相対方向: 前/右前/右/右後/後/左後/左/左前/上/下/前上/右上/後上/左上/前下/右下/後下/左下/なし');
    rules.push('使えるaction: ' + buildActionsList(lims, phaseInfo, ctx).join(' / '));
    rules.push('emotion: normal(通常) / joy(喜) / anger(怒) / sad(悲) / surprise(驚)');

    const phaseThought = isPhase1
      ? '初めて見る未知の対象をpointで確認する時だけ先頭に「建物発見!」「気球発見!」「宝箱発見!」を入れる。'
      : '既知の種類の建物・気球・宝箱には「〇〇発見!」と書かず落ち着いた独り言にする。';

    rules.push(
      `thoughtの書き方: 探査ロボットとして40文字以内の素朴で簡潔な日本語の独り言(島に1人きり。「〜しよう」「〜してみる」「〜かな」「〜へ向かう」「〜へ戻る」「〜を調べる」等で書き、「帰る・帰還」・完了形・〜ね・〜よ・〜だよ・〜て止め・数字/単位・カタカナ語・操作語は禁止)。建物や気球に入る・乗るターンは「前へ進む」ではなく意図(中に入って調べる／乗って調べる／急いで避難する／利用する)を書く。未訪問建物は番号を書かず「あの建物」と呼び、訪問して名前が確定した建物・[V1]気球・[C1]宝箱は必ず番号と名前をセットで書く。目標変更時は短い理由を入れる。${phaseThought}`
    );

    rules.push(
      `出力JSON形式: {"goal":"いまの目標(20文字以内)","goalTarget":"対象番号・対象名またはなし","action":"行動ID","dir":"相対方向","n":整数(1〜${topMax}),"target":"対象番号・対象名またはなし","emotion":"normal","thought":"40文字以内の短い独り言のみ"}`
    );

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
    return `[周囲の危険] ${parts.join(' / ')}（危険を避けて建物や気球へ避難できる）`;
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
    const lowCount = [thirst, hunger, energy, fulfillment].filter(x => x < 30).length;
    const drainNote = lowCount > 0 ? ` (※30未満×${lowCount}で体力追加-${lowCount})` : '';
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
    const isClosedIndoor = Boolean(insideId && insideId !== 'balloon');
    const distantLabel = insideId === 'balloon'
      ? '周囲に見える場所(気球から360°見渡せる)'
      : (isClosedIndoor ? '外の様子' : '遠くに見える(移動が必要)');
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
    const traitsLine = getTraitsLine();
    if (traitsLine) blocks.push(traitsLine);
    blocks.push(
      getBagLine(),
      ...surroundingsLines,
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

  function normalizeAction(rawAction, rawTarget = '') {
    const s = String(rawAction || '').trim().toLowerCase();
    const t = String(rawTarget || '').trim();
    const valid = ['move', 'point', 'interact', 'dig', 'place', 'pickup', 'eat', 'drink', 'posture', 'throw', 'push', 'play', 'rest', 'sleep'];
    if (s === 'posture' && (t.includes('確認') || t.includes('発見') || t.toLowerCase().includes('point'))) {
      return 'point';
    }
    if (valid.includes(s)) return s;
    if (s === 'discover' || s === 'recognize' || s === 'arm_point' || s === 'indicate' || s === 'confirm') return 'point';
    if (s === 'swim' || s === 'fly') return 'move';
    if (s === 'look' || s === 'observe' || s === 'watch') return 'posture';
    if (s === 'get' || s === 'loot' || s === 'grab') return 'pickup';
    if (s === 'read' || s === 'exchange' || s === 'store' || s === 'take' || s === 'use' || s === 'check' || s === 'open' || s === 'fill') return 'interact';
    return 'move';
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

  function normalizeDecision(raw) {
    const obj = (raw && typeof raw === 'object') ? raw : {};
    const lims = getMoveLimits();
    const target = String(obj.target || 'なし').trim() || 'なし';
    const action = normalizeAction(obj.action, target);
    const dir = normalizeDir(obj.dir);
    const rawN = Number(obj.n ?? obj.steps ?? obj.count ?? 1);
    const maxN = action === 'move' ? Math.max(lims.walkMaxStep, lims.balloonMaxStep) : 99;
    const n = Number.isFinite(rawN) ? Math.max(1, Math.min(maxN, Math.round(rawN))) : 1;
    const emotion = normalizeEmotion(obj.emotion);
    const goal = String(obj.goal || '').replace(/\s+/g, ' ').trim().slice(0, 32);
    const goalTarget = String(obj.goalTarget ?? obj.goal_target ?? '').trim() || 'なし';
    const thought = sanitizeThoughtText(obj.thought, target !== 'なし' ? target : goalTarget);

    const AE = window.ActionEngine;
    if (AE && typeof AE.setPendingGoalDecision === 'function') {
      AE.setPendingGoalDecision({ goal, goalTarget, thought, action, dir, target });
    }

    return { goal, goalTarget, action, dir, n, target, emotion, thought };
  }

  SYS.input = {
    CONFIG: INPUT_CONFIG,
    getMoveLimits,
    getPhaseInfo,
    buildSystemPrompt,
    buildUserPrompt,
    buildPayload,
    normalizeDecision,
    normalizeDir,
    normalizeAction,
    normalizeEmotion
  };
})();
