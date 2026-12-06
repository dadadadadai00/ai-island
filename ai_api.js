// ============================================================================
// 【分割AI通信モジュール 1/4：ai_api.js】
// ・Groq API実通信専用（ダミー行動・オフライン偽回復・自動モデル切替なし）
// ・モデル定義と出力上限（max_tokens / reasoning_effort）を MODEL_CONFIGS へ一元化
// ・gpt-oss系は1800（medium推論）、qwen3.8-27bは500（OTPM 1000上限内）で429を回避
// ・通信フォーマット仕様としてJSON内の自然文を必ず日本語のみへ固定
// ============================================================================
(function initAiApiModule() {
  const SYS = window.AI_SYS = window.AI_SYS || {};

  const MODEL_CONFIGS = {
    'openai/gpt-oss-120b': {
      id: 'openai/gpt-oss-120b',
      label: 'openai/gpt-oss-120b（主人公向き）',
      maxTokens: 1800,
      reasoningEffort: 'medium',
      temperature: 0.55
    },
    'openai/gpt-oss-20b': {
      id: 'openai/gpt-oss-20b',
      label: 'openai/gpt-oss-20b（シンプルキャラ・敵向き）',
      maxTokens: 1800,
      reasoningEffort: 'medium',
      temperature: 0.55
    },
    'qwen/qwen3.8-27b': {
      id: 'qwen/qwen3.8-27b',
      label: 'qwen/qwen3.8-27b（会話・住人・店員向き）',
      maxTokens: 500,
      reasoningEffort: null,
      temperature: 0.55
    }
  };

  const CONST = SYS.CONST = {
    GROQ_CHAT_URL:          'https://api.groq.com/openai/v1/chat/completions',
    GROQ_MODELS_URL:        'https://api.groq.com/openai/v1/models',
    FIXED_MODEL_ID:         'openai/gpt-oss-120b',
    TIMEOUT_MS:             28000,
    MANUAL_MODEL_KEY:       'groq_manual_model_v1',
    VISION_MODE_KEY:        'ai_vision_mode_v1',
    MAX_SHORT_MEMORY:       5,
    B_MODE_LOCKED:          true,
    PORTAL_TRAVEL_DISABLED: true,
    MODEL_CONFIGS
  };

  // 旧バージョンの自動キャッシュ残骸を消去
  if (typeof safeStorage !== 'undefined') {
    ['groq_text_model_cache_v6', 'groq_text_model_cache_v7', 'groq_vision_model_cache_v6', 'groq_vision_model_cache_v7']
      .forEach(k => safeStorage.removeItem(k));
  }

  const initComm = (typeof safeStorage !== 'undefined') && (safeStorage.getItem('ai_comm_enabled') === '1');
  const initVision = CONST.B_MODE_LOCKED
    ? 'map'
    : ((typeof safeStorage !== 'undefined' && safeStorage.getItem(CONST.VISION_MODE_KEY) === 'image') ? 'image' : 'map');

  SYS.state = {
    commEnabled: initComm,
    visionMode: initVision,
    lastTurnWasMoving: false,
    shortTermMemory: [],
    currentGoal: '',
    turnSequenceNo: 0,
    lastTurnAudit: {
      hasData: false, turnNo: 0, time: '未実行', day: 1, mode: 'map',
      isMovingBefore: false, isMovingAfter: false, modelId: '-',
      facingBefore: '-', facingAfter: '-',
      beforeImageUrl: null, afterImageUrl: null,
      promptText: '', rawResponse: '', parsedJson: null,
      actionId: '-', dirName: '-', subVal: '-', targetVal: '-', shapeVal: '-', faceVal: '-',
      itemName: '-', countVal: '-', goalText: '',
      emotionId: '-', motionLabel: '-', thoughtText: '',
      actionLabel: '-', physicalResult: '-', error: ''
    }
  };

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function getModelLabelMap() {
    const map = {};
    Object.keys(MODEL_CONFIGS).forEach(id => {
      map[id] = MODEL_CONFIGS[id].label;
    });
    return map;
  }

  function getModelConfig(modelId) {
    const key = String(modelId || '').trim();
    return MODEL_CONFIGS[key] || MODEL_CONFIGS[CONST.FIXED_MODEL_ID];
  }

  function getManualModelOverride() {
    if (typeof safeStorage === 'undefined') return '';
    const saved = (safeStorage.getItem(CONST.MANUAL_MODEL_KEY) || '').trim();
    return MODEL_CONFIGS[saved] ? saved : '';
  }

  function getTargetModelId() {
    return getManualModelOverride() || CONST.FIXED_MODEL_ID;
  }

  function clearModelCache() {
    // モデル手動固定一本化のためキャッシュ不使用（互換用空関数）
  }

  async function fetchAvailableModels() {
    return Object.keys(MODEL_CONFIGS);
  }

  function extractJsonFromText(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const cleaned = raw
      .replace(/<think>[\s\S]*?<\/think>/gi, '')
      .replace(/```json\s*/gi, '')
      .replace(/```\s*/g, '')
      .trim();
    try { return JSON.parse(cleaned); } catch (e) {}
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try { return JSON.parse(match[0]); } catch (e) { return null; }
  }

  async function callGroqApi(key, cfg, promptText, sendImageUrl, useJsonFormat, allowReasoning) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CONST.TIMEOUT_MS);
    try {
      const userContent = sendImageUrl
        ? [{ type: 'text', text: promptText }, { type: 'image_url', image_url: { url: sendImageUrl } }]
        : promptText;

      const formatSpecMsg = {
        role: 'system',
        content: 'JSON1個のみ出力。thought・talk_line・long_memory・residents内のsayは必ず自然な日本語のみ(英語禁止)。'
      };

      const body = {
        model: cfg.id,
        messages: [formatSpecMsg, { role: 'user', content: userContent }],
        max_tokens: cfg.maxTokens,
        temperature: cfg.temperature
      };
      if (allowReasoning && cfg.reasoningEffort) {
        body.reasoning_effort = cfg.reasoningEffort;
      }
      if (useJsonFormat && !sendImageUrl) {
        body.response_format = { type: 'json_object' };
      }

      const res = await fetch(CONST.GROQ_CHAT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      clearTimeout(timer);

      if (!res.ok) {
        let errDetail = '';
        try { const ej = await res.json(); errDetail = ej?.error?.message || ''; } catch (e) {}
        return { ok: false, status: res.status, detail: errDetail };
      }

      const data = await res.json();
      const choice = data.choices?.[0] || {};
      const raw = choice.message?.content || '';
      const finishReason = choice.finish_reason || '';
      const parsed = extractJsonFromText(raw);
      if (!parsed || typeof parsed !== 'object') {
        const detail = finishReason === 'length'
          ? `通信200成功・返答JSONが出力上限(${cfg.maxTokens})で途中切れ`
          : '通信200成功・JSON解析失敗';
        return { ok: false, status: 200, detail, raw };
      }
      return { ok: true, data: parsed, raw, modelId: cfg.id };
    } catch (e) {
      clearTimeout(timer);
      return { ok: false, status: 0, detail: e.name === 'AbortError' ? 'タイムアウト' : (e.message || '通信エラー') };
    }
  }

  async function requestDecision(payload) {
    const key = (typeof safeStorage !== 'undefined') ? (safeStorage.getItem('api_groq') || '').trim() : '';
    if (!key) return { ok: false, reason: 'Groq APIキー未設定' };

    const wantVision = (payload.mode === 'image');
    const cfg = getModelConfig(getTargetModelId());

    let res = await callGroqApi(key, cfg, payload.promptText, payload.sendImageUrl, !wantVision, true);
    if (!res.ok && res.status === 400 && !wantVision) {
      res = await callGroqApi(key, cfg, payload.promptText, null, false, false);
    }
    if (res.ok) return res;

    return {
      ok: false,
      reason: `[${cfg.id}] HTTP ${res.status}${res.detail ? ': ' + res.detail : ''}`,
      lastRaw: res.raw || '',
      lastModelId: cfg.id
    };
  }

  SYS.api = {
    escapeHtml,
    getModelLabelMap,
    getModelConfig,
    getManualModelOverride,
    getTargetModelId,
    clearModelCache,
    fetchAvailableModels,
    extractJsonFromText,
    requestDecision
  };

  if (typeof window.syncGroqModelSelectUI === 'function') {
    window.syncGroqModelSelectUI();
  }
  if (window.DebugGuard) window.DebugGuard.markLoaded('ai_api.js');
})();
