// ============================================================================
// 【新土台 1/2：ai_input.js（#1〜#5 気球空中待機・降車目標維持・B1補正 統合版）】
// ・#2(案A) 気球target移動は目的地上空(y+2〜3)で空中待機、着陸は別ターン降下へルール更新
// ・#3 気球降車時は goalTarget を維持したまま target:降りる を選ぶルールを明記
// ・#5 気持ち枠に角括弧なしの未訪問コード(B1等)が出た場合も「あの建物」へ自動補正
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

  function buildActionsList(lims, phaseInfo) {
    const wMax = lims.walkMaxStep;
    const bMax = lims.balloonMaxStep;
    const list = [
      `move(移動・入退室・気球操縦 / targetに番号や名前指定で歩行は最大${wMax}マス圏内・気球は最大${bMax}マス圏内の目的地の上空へ飛行し空中待機 / target:なし時はdir方向へ移動・気球搭乗中は水平8・斜め上8(前上等)・斜め下8(前下等)・上下の26方向へ飛行＆着陸可、降りる時は空き側面dir＋target:降りる)`
    ];
    if (phaseInfo && phaseInfo.hasUnknownKindInSight) {
      list.push('point(初めて見る未知の対象に狙いを定めて確認する・1ターン消費・dirに対象方向とtargetに対象番号を指定)');
    }
    list.push(
      'interact(調べる・使う / 手が届く対象のみ・宝箱は横4方向＋宝箱方向dir指定で開閉・湧き水そばで空の水ボトルに水入れ・保管庫内はtarget:取り出す 土・種 や 取り出す すべて)',
      'dig(掘る / 周囲8マス隣1マスの(土)表示方向のみ・斜め可・真下dir:下は不可)',
      'place(置く・積む・しまう / 持ち物のみ可・地面置きは空き地方向へtarget指定・開いた宝箱へ入れる時は横4方向＋宝箱方向dir＋target:宝箱へ●●・保管庫内はtarget:土・種 や すべて・抱えた空の宝箱は空き地へtarget:宝箱・真下不可)',
      'pickup(拾う・取り出す・持ち上げる / 開いた宝箱の中身は横4方向＋宝箱方向dir指定でtarget:すべて等・空の宝箱を抱える時は横4方向＋宝箱方向dir＋target:宝箱・周囲8マスの落ち物をtarget指定で拾う)',
      'eat(食べる / 持ち物か周囲8マスの食べ物・満腹度+50)',
      'drink(飲む / 水ボトルまたは同高度の湧き水・どちらも水分のみ+50回復・水ボトル消費時は空の水ボトルが1本残る・空の水ボトルは飲めない)',
      'posture(姿勢変更・観察 / targetに立ち・しゃがみ・座り・ジャンプ・観察)',
      'throw(投げる / 持ち物をdir方向や凹み・穴へ投げる)',
      'push(押す / 隣1マスの積まれた土など)',
      'play(遊ぶ / いつでも可・充実+1)',
      'rest(休憩 / 1ターン消費で体力・元気・充実各+1・通常は水ボトル1本消費必須→空の水ボトル残存・同高度の湧き水そばのみ素手で水消費なし可)',
      'sleep(眠る / [H1]自分の家の室内のみ可・5ターン固定消費で体力・元気・充実各+25・他建物内や屋外は不可)'
    );
    return list;
  }

  function buildSystemPrompt() {
    const lims = getMoveLimits();
    const phaseInfo = getPhaseInfo();
    const isPhase1 = Boolean(phaseInfo && phaseInfo.hasUnknownKindInSight);
    const wMax = lims.walkMaxStep;
    const bMax = lims.balloonMaxStep;
    const topMax = Math.max(wMax, bMax);

    const walkFatigueRule = wMax > 10
      ? `徒歩移動は基本各-2に加え、6〜10マスで体力・元気のみ追加-1、11〜${wMax}マスで追加-2（1〜2マスずつ刻むと毎ターン-2がかさんで損なため、目的地まではまとめて進んだ方がお得）`
      : (wMax > 5
        ? `徒歩移動は基本各-2に加え、6〜${wMax}マスで体力・元気のみ追加-1（小刻みに分けるよりまとめて進んだ方がお得）`
        : '徒歩移動も基本各-2');

    const distScaleRule = topMax >= 11
      ? `距離の基準と移動数n: 1マス＝1m（小学生が普通に歩いて10〜15秒で15mほど）。目の前(1m)=1 / すぐ近く(2〜3m)=2〜3 / 近い(4〜6m)=4〜6 / 少し先(7〜10m)=7〜10 / 遠い(11〜${topMax}m)=11〜${topMax} を目安にn(徒歩最大${wMax}・気球最大${bMax})を自分で決める。目的地へ向かう時はtargetに番号や名前を指定すると最短ルートで一気に近づけ、自由移動の時は[周囲]に書かれた相対方向をdirへ指定する。`
      : `距離の基準と移動数n: 1マス＝1m（小学生の歩行基準）。目の前(1m)=1 / すぐ近く(2〜3m)=2〜3 / 近い(4〜${topMax}m)=4〜${topMax} を目安にn(徒歩最大${wMax}・気球最大${bMax})を自分で決める。目的地へ向かう時はtargetに番号や名前を指定すると最短ルートで一気に近づける。`;

    const visionAndPhaseRule = isPhase1
      ? '視界・発見・空間記憶のルール: 閉じた建物(家・交換所・保管庫)の中では壁に囲まれて外の様子は見えないため、外へ行く時はまず出口のドア方向へmoveして外へ出てから周囲を確認する（気球の中は壁がなく360°外が見える）。初めて見る未知の種類の建物・気球・宝箱が視界に入ったら、狙いを定めて確認する(point)こともそのまま近づくことも自分で選べる。場所の位置(空間記憶)は「建物に入った瞬間」「宝箱を開けた瞬間」「アイテムや設備をその場で操作した瞬間」だけ記憶に残り、その後に移動したり別の物に変わっている場合もある。'
      : '視界・空間記憶のルール: 閉じた建物(家・交換所・保管庫)の中では壁に囲まれて外の様子は見えないため、外へ行く時はまず出口のドア方向へmoveして外へ出てから周囲を確認する（気球の中は壁がなく360°外が見える）。すでに見慣れた種類の建物・気球・宝箱には大げさに驚かず、今の目標や体調を見て冷静に行動を選ぶ。場所の位置(空間記憶)は「建物に入った瞬間」「宝箱を開けた瞬間」「アイテムや設備をその場で操作した瞬間」だけ記憶に残り、その後に移動したり別の物に変わっている場合もある。';

    const goalRule = '目標(goal)のルール: 自分で決めた目標(goal)と対象(goalTarget)を1つ持ち、達成するまで基本はその目標に沿って進める（強制ではない）。途中で体調や周囲の状況を見て別の目標へ変えたい時は、goalTargetを新しい対象へ変え、なぜ切り替えるのか短い理由をthoughtへ書く（目標を切り替えたターンはその場で新方向へ向き直って切り替えを行い1ターン・通常消費する。同じ目標を続ける時はgoalTargetを同じまま維持する。気球から降りて目標へ歩いて向かう時も、goalTargetは変えずtargetだけを「降りる」にする）。';

    const discoveryThoughtHint = isPhase1
      ? '初めて見る未知の対象を確認(point)する時だけ、先頭に「建物発見!」「気球発見!」「宝箱発見!」を入れて自然に続ける（例：「宝箱発見! 近くで見てみよう」「気球発見! どんな乗り物だろう」）。'
      : 'すでに知っている種類の建物・気球・宝箱に対して「〇〇発見!」とは書かず、落ち着いた自然な独り言にする。';

    return [
      '今の状態・いまの目標・いま見えている周囲・空間記憶・選択肢・記憶レポートから次の1行動を決め、JSONオブジェクト1個のみ出力する。',
      goalRule,
      visionAndPhaseRule,
      '建物・乗り物・宝箱の分類と番号: 一度も入っていない建物は正体不明の大分類「建物([B1]建物 等)」として見え、中に入ると固有の分類と名前（家:[H1]自分の家 / 施設:[F1]交換所・[F2]保管庫）が確定する。乗り物([V1]気球)と宝箱([C1]宝箱 等)は最初からそのまま認識する。持ち物([I1]〜[I13])にも番号が付き、targetは番号でも正確な名前でも指定できる。',
      distScaleRule,
      `消費・回復: 通常行動と気球移動は距離に関わらず体力・水分・満腹度・元気・充実が各-2（長距離移動は気球が楽）。${walkFatigueRule}。水分・満腹度・元気・充実のうち30未満(29以下)の項目1つごとに毎ターン体力が追加で-1。休憩(rest)は通常水ボトル1本消費必須(空の水ボトルが残る)・同高度の湧き水そばのみ素手可で各+1回復。睡眠(sleep)は[H1]自分の家の室内のみ可で5ターン各+25回復（休憩・睡眠中の基本消費なし・30未満連動の体力-1は発生）。`,
      `物理ルール: 遠くの対象は先にmoveで向かう。斜め移動はわき2マスのうち片側空きで歩行最大${wMax}マス可。1段よじ登りと海着水はその場でターン終了。建物の壁からは登れず入口から入り、室内からは正面出口のドア方向へmoveして外へ出て1ターン消費（内壁方向へは出られない・出た直後に理由なく同じ室内へ戻らない）。屋根上からは利用不可。湧き水の飲水(水分+50)・空の水ボトル水入れ・素手休憩は同じ高さの周囲8方向＋ブロック内のみ可。宝箱は上へ乗れるが、開閉・出し入れ・持ち上げはすべて同じ高さの横4方向かつ宝箱がある方向をdirへ正確に指定した時のみ可（向きズレ・真上・真下は不可／出し入れ後に自動で閉まる）。空の宝箱を抱えている間は平らな移動・下り・空き地へplace(target:宝箱)・観察のみ可。土は周囲8マスの(土)方向のみdig可、真下はdig/place不可、1段下の穴へ降りたターンにそのまま登り返し不可。[V1]気球の乗降は同じ高さの側面8方向のみ可（上下8方向・真上真下は不可）。離れた場所から気球へ向かう時は周囲8マス到着でターン終了し、次ターンに搭乗する。気球搭乗中は最大${bMax}マス移動可で、targetに[C1]や[B1]等を指定すると自動着陸せず目的地の上空へ飛んで空中待機する。着陸したい時は別ターンでdir:下や斜め下(前下等)へ降下して着陸し、建物や宝箱の近くへ着陸したらgoalTargetを維持したまま空き側面dir＋target:降りるで気球を降りて歩いて向かう。気球の水平移動は底面下に最低1マス空き必須（接地中は水平不可・上や斜め上へ浮上かtarget指定または側面へ降車）。斜め飛行はわき片側＋底面下空きで通過可。建物・宝箱の周囲1マスと真上には着陸不可。気球に乗ったまま外の建物や宝箱にはアクセス不可（降りてから利用）。同じ失敗や往復を繰り返さない。`,
      '相対方向: 前/右前/右/右後/後/左後/左/左前/上/下/なし（気球搭乗中は前上・右上・前下・右下などの斜め上下16方向も可）',
      '使えるaction: ' + buildActionsList(lims, phaseInfo).join(' / '),
      'emotion: normal(通常) / joy(喜) / anger(怒) / sad(悲) / surprise(驚)',
      `thoughtの書き方: 40文字以内の短い独り言（島に1人きり。「〜しよう」「〜してみる」「〜かな」「〜へ向かう」で書き、完了形や「〜ね」「〜よ」「〜だよ」「〜て」止め禁止）。英語の直訳のような不自然な言い回しや大げさな比喩、操作説明の言葉は使わず、普段話す素朴で自然な日本語で書く。距離や移動量の数字・単位（メートル・m・マス等）、カタカナ語、硬い語は一切書かない。未訪問の建物は「B1」などの番号を書かず「あの建物に近づこう」のように「建物」と呼ぶ。テスト用のため、訪問して名前が確定した建物・気球・宝箱は必ず番号と名前をセットで書く（宝箱は必ず「[C1]宝箱」、気球は必ず「[V1]気球」と書く）。目標を切り替える時は理由を短く入れる（例：「喉が渇いたから先に水を飲もう」「気になる建物があるから先に見よう」）。良い例：「まわりを見わたしてみよう」「あの建物に近づこう」「[F1]交換所へ近づこう」「[H1]自分の家でぐっすり眠ろう」「[V1]気球に乗ってみよう」「[V1]気球から降りて歩こう」「[C1]宝箱を開けてみよう」「外へ出てみよう」「ひと休みしよう」「水を飲もう」「おにぎりを食べよう」。${discoveryThoughtHint}[いま覚えたこと]がある時は先頭に「[F1]交換所のルールを覚えた！」のように短く繋げる。`,
      `出力JSON形式: {"goal":"いまの目標(20文字以内)","goalTarget":"目標の対象番号・対象名(例:[C1]/[V1]/[B1]/水分補給/なし)","action":"行動ID","dir":"相対方向","n":整数(1〜${topMax}),"target":"対象番号・対象名またはなし","emotion":"normal","thought":"40文字以内の短い独り言のみ"}`
    ].join('\n');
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
    if (gText || (gTarget && gTarget !== 'なし')) {
      const body = gText || `${gTarget}へ向かう`;
      const tgtNote = (gTarget && gTarget !== 'なし') ? `対象:${gTarget} / ` : '';
      return `[いまの目標] ${body}（${tgtNote}進行中。続けるならgoalTargetをそのまま維持、理由があって別目標へ変える時は新goalTargetと理由をthoughtへ書く）`;
    }
    return '[いまの目標] まだ決まっていない（周囲と体の状態を見て自分で1つ決めて動こう）';
  }

  function getJustLearnedLine() {
    const aeSt = (window.ActionEngine && window.ActionEngine.state) ? window.ActionEngine.state : null;
    const phaseInfo = getPhaseInfo();
    const lines = [];
    if (phaseInfo && phaseInfo.hasUnknownKindInSight) {
      if (aeSt && aeSt.justDiscoveredBalloon && !(aeSt.recognizedKinds && aeSt.recognizedKinds.balloon)) {
        lines.push('[いま見つけた未知のもの] [V1]気球が視界に入った（確認する(point)かそのまま近づくか選べる）');
      }
      if (aeSt && aeSt.justDiscoveredChest && aeSt.justDiscoveredChest.id && !(aeSt.recognizedKinds && aeSt.recognizedKinds.chest)) {
        const cLbl = aeSt.justDiscoveredChest.label || (aeSt.justDiscoveredChest.code ? `[${aeSt.justDiscoveredChest.code}]宝箱` : '[C1]宝箱');
        lines.push(`[いま見つけた未知のもの] ${cLbl}が視界に入った（確認する(point)かそのまま近づくか選べる）`);
      }
    }
    if (aeSt && aeSt.lastMemoryChangeNotice) {
      lines.push(`[記憶と現実の変化] ${aeSt.lastMemoryChangeNotice}`);
    }
    const f = aeSt ? aeSt.justLearnedFacility : null;
    if (f && f.name) {
      const lbl = f.label || (f.code ? `[${f.code}]${f.name}` : f.name);
      if (f.kind === 'item') {
        lines.push(`[いま覚えたこと] ${lbl}の商品を初めて知った（thoughtの先頭に「${lbl}の商品を覚えた！」と短く入れて次の行動を繋げる）`);
      } else {
        lines.push(`[いま覚えたこと] ${lbl}のルールを初めて知った（thoughtの先頭に「${lbl}のルールを覚えた！」と短く入れて次の行動を繋げる）`);
      }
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
    const isClosedIndoor = Boolean(insideId && insideId !== 'balloon');
    const distantLabel = insideId === 'balloon'
      ? '周囲に見える場所(気球から360°見渡せる)'
      : (isClosedIndoor ? '外の様子' : '遠くに見える(移動が必要)');
    const fallbackAdj = '前:平ら(土) / 右前:平ら(土) / 右:平ら(土) / 右後:平ら(土) / 後:平ら(土) / 左後:平ら(土) / 左:平ら(土) / 左前:平ら(土) / 上:空 / 下:地面';

    if (eng && typeof eng.getRelativeSurroundings === 'function') {
      const s = eng.getRelativeSurroundings();
      const reachableList = Array.isArray(s.reachable) ? s.reachable : [];
      const distantList = Array.isArray(s.distant)
        ? s.distant
        : (Array.isArray(s.visible) ? s.visible : []);
      const memoryPlaces = Array.isArray(s.memoryPlaces) ? s.memoryPlaces : [];

      const distantText = isClosedIndoor
        ? '壁に囲まれて見えない（出口のドアから外へ出て確認する）'
        : (distantList.length ? distantList.join(' / ') : '特になし');

      const out = [
        '[周囲(いま見えている範囲・自分基準)]',
        `手が届く(隣・足元・室内): ${reachableList.length ? reachableList.join(' / ') : 'なし'}`,
        `${distantLabel}: ${distantText}`,
        `足元と隣: ${s.adjacentText || fallbackAdj}`
      ];
      if (memoryPlaces.length > 0) {
        const memTitle = isClosedIndoor
          ? '[空間記憶(過去に入って・操作して覚えた場所 ※外へ出てから向かえる・変化している可能性あり)]'
          : '[空間記憶(過去に入って・操作して覚えた場所 ※変化している可能性あり)]';
        out.push(`${memTitle}: ${memoryPlaces.join(' / ')}`);
      }
      return out;
    }
    return [
      '[周囲(いま見えている範囲・自分基準)]',
      '手が届く(隣・足元・室内): なし',
      `${distantLabel}: ${isClosedIndoor ? '壁に囲まれて見えない（出口のドアから外へ出て確認する）' : '特になし'}`,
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
    const surroundingsLines = getSurroundingsLines();
    const blocks = [
      getTimeAndPostureLine(),
      getCurrentGoalLine()
    ];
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
    const systemText = buildSystemPrompt();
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

  // #5 角括弧あり/なし両方の未訪問建物コード(B1等)・持ち物コード(I1等)を自然な日本語へ自動補正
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
