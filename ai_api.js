// ============================================================================
// 【分割AI通信モジュール 1/4：ai_api.js】
// ・Groq API実通信専用（ダミー行動・オフライン偽回復なし）
// ・モデルを openai/gpt-oss-120b に完全固定（自動切替・別モデルキャッシュ居座りを廃止）
// ・推論精度とJSON安定出力の両立（reasoning_effort: medium / max_tokens: 1800）
// ・通信フォーマット仕様としてJSON内の自然文を必ず日本語のみへ固定
// ============================================================================
(function initAiApiModule() {
  const SYS = window.AI_SYS = window.AI_SYS || {};

  const CONST = SYS.CONST = {
    GROQ_CHAT_URL:          'https://api.groq.com/openai/v1/chat/completions',
    GROQ_MODELS_URL:        'https://api.groq.com/openai/v1/models',
    FIXED_MODEL_ID:         'openai/gpt-oss-120b',
    TIMEOUT_MS:             28000,
    TEXT_MODEL_CACHE_KEY:   'groq_text_model_cache_v7',
    VISION_MODEL_CACHE_KEY: 'groq_vision_model_cache_v7',
    MANUAL_MODEL_KEY:       'groq_manual_model_v1',
    VISION_MODE_KEY:        'ai_vision_mode_v1',
    MAX_SHORT_MEMORY:       5,
    B_MODE_LOCKED:          true,
    PORTAL_TRAVEL_DISABLED: true
  };

  // 旧バージョンの別モデルキャッシュ（qwen居座り等）を自動消去
  if (typeof safeStorage !== 'undefined') {
    safeStorage.removeItem('groq_text_model_cache_v6');
    safeStorage.removeItem('groq_text_model_cache_v7');
    safeStorage.removeItem('groq_vision_model_cache_v6');
    safeStorage.removeItem('groq_vision_model_cache_v7');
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

  function getManualModelOverride() {
    if (typeof safeStorage === 'undefined') return '';
    return (safeStorage.getItem(CONST.MANUAL_MODEL_KEY) || '').trim();
  }

  function getTargetModelId() {
    return getManualModelOverride() || CONST.FIXED_MODEL_ID;
  }

  function clearModelCache() {
    if (typeof safeStorage !== 'undefined') {
      safeStorage.removeItem(CONST.TEXT_MODEL_CACHE_KEY);
      safeStorage.removeItem(CONST.VISION_MODEL_CACHE_KEY);
    }
  }

  async function fetchAvailableModels() {
    return [getTargetModelId()];
  }

  function extractJsonFromText(raw) {
    if (!raw || typeof raw !== 'string') return null;
    try { return JSON.parse(raw); } catch (e) {}
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try { return JSON.parse(match[0]); } catch (e) { return null; }
  }

  async function callGroqApi(key, modelId, promptText, sendImageUrl, useJsonFormat, reasoningEffort) {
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
        model: modelId,
        messages: [formatSpecMsg, { role: 'user', content: userContent }],
        max_tokens: 1800,
        temperature: 0.55
      };
      if (reasoningEffort && String(modelId || '').toLowerCase().includes('gpt-oss')) {
        body.reasoning_effort = reasoningEffort;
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
          ? '通信200成功・返答JSONが出力上限で途中切れ'
          : '通信200成功・JSON解析失敗';
        return { ok: false, status: 200, detail, raw };
      }
      return { ok: true, data: parsed, raw, modelId };
    } catch (e) {
      clearTimeout(timer);
      return { ok: false, status: 0, detail: e.name === 'AbortError' ? 'タイムアウト' : (e.message || '通信エラー') };
    }
  }

  async function requestDecision(payload) {
    const key = (typeof safeStorage !== 'undefined') ? (safeStorage.getItem('api_groq') || '').trim() : '';
    if (!key) return { ok: false, reason: 'Groq APIキー未設定' };

    const wantVision = (payload.mode === 'image');
    const modelId = getTargetModelId();

    let res = await callGroqApi(key, modelId, payload.promptText, payload.sendImageUrl, !wantVision, 'medium');
    if (!res.ok && res.status === 400 && !wantVision) {
      res = await callGroqApi(key, modelId, payload.promptText, null, false, null);
    }
    if (res.ok) return res;

    return {
      ok: false,
      reason: `[${modelId}] HTTP ${res.status}${res.detail ? ': ' + res.detail : ''}`,
      lastRaw: res.raw || '',
      lastModelId: modelId
    };
  }

  SYS.api = { escapeHtml, getManualModelOverride, getTargetModelId, clearModelCache, fetchAvailableModels, extractJsonFromText, requestDecision };
  if (window.DebugGuard) window.DebugGuard.markLoaded('ai_api.js');
})();
