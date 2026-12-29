// ============================================================================
// 【新土台 2/9：ai_api.js（#8反映：推論上限3000・reasoning_effort:low・思考消費ログ）】
// ・Groq API実通信専用（ダミー行動・オフライン偽回復・自動モデル切替なし）
// ・システム指示文は ai_input.js から受け取り、通信とJSON解析のみを担当
// ・MODEL_CONFIGS で3モデルの上限・推論設定・temperature(0.80)を一元管理
// ・HTTP 200 途中切れ時に思考消費文字数・トークン数を詳細出力
// ============================================================================
(function initAiApiModule() {
  const SYS = window.AI_SYS = window.AI_SYS || {};

  const MODEL_CONFIGS = {
    'openai/gpt-oss-120b': {
      id: 'openai/gpt-oss-120b',
      label: 'openai/gpt-oss-120b（主人公向き）',
      maxTokens: 3000,
      reasoningEffort: 'low',
      temperature: 0.80
    },
    'openai/gpt-oss-20b': {
      id: 'openai/gpt-oss-20b',
      label: 'openai/gpt-oss-20b（シンプルキャラ・敵向き）',
      maxTokens: 3000,
      reasoningEffort: 'low',
      temperature: 0.80
    },
    'qwen/qwen3.8-27b': {
      id: 'qwen/qwen3.8-27b',
      label: 'qwen/qwen3.8-27b（会話・住人・店員向き）',
      maxTokens: 800,
      reasoningEffort: null,
      temperature: 0.80
    }
  };

  const CONST = SYS.CONST = {
    GROQ_CHAT_URL:    'https://api.groq.com/openai/v1/chat/completions',
    FIXED_MODEL_ID:   'openai/gpt-oss-120b',
    TIMEOUT_MS:       28000,
    MANUAL_MODEL_KEY: 'groq_manual_model_v1',
    MODEL_CONFIGS
  };

  const initComm = (typeof safeStorage !== 'undefined') && (safeStorage.getItem('ai_comm_enabled') === '1');

  SYS.state = {
    commEnabled: initComm,
    visionMode: 'text',
    lastTurnWasMoving: false,
    shortTermMemory: [],
    turnSequenceNo: 0,
    lastTurnAudit: {
      hasData: false, turnNo: 0, time: '未実行', day: 1, mode: 'text',
      skippedSleep: false,
      isMovingBefore: false, isMovingAfter: false, modelId: '-',
      facingBefore: '-', facingAfter: '-',
      beforeImageUrl: null, afterImageUrl: null,
      systemText: '', promptText: '', rawResponse: '', parsedJson: null,
      actionId: '-', dirName: '-', nVal: 1, targetVal: '-',
      emotionId: '-', motionLabel: '-', thoughtText: '',
      actionLabel: '-', physicalResult: '-', error: '',
      usageSummary: ''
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

  function buildUsageSummary(choice, usage, cfg) {
    const msg = (choice && choice.message) ? choice.message : {};
    const reasoningText = String(msg.reasoning || msg.reasoning_content || '');
    const contentText = String(msg.content || '');
    const parts = [];
    if (usage && typeof usage === 'object') {
      if (Number.isFinite(usage.prompt_tokens)) parts.push(`入力:${usage.prompt_tokens}tok`);
      if (Number.isFinite(usage.completion_tokens)) {
        parts.push(`出力:${usage.completion_tokens}/${cfg.maxTokens}tok`);
      }
      const rTok = usage.completion_tokens_details && usage.completion_tokens_details.reasoning_tokens;
      if (Number.isFinite(rTok)) parts.push(`思考:${rTok}tok`);
    }
    if (reasoningText.length > 0) parts.push(`思考文字:${reasoningText.length}字`);
    parts.push(`返答文字:${contentText.length}字`);
    if (choice && choice.finish_reason) parts.push(`終了:${choice.finish_reason}`);
    return parts.join(' / ');
  }

  let activeRequest = null;

  function abortActiveRequest(reason = '外部中断') {
    if (!activeRequest) return false;
    const req = activeRequest;
    activeRequest = null;
    if (req.abortedBy === 'external') return false;
    req.abortedBy = 'external';
    req.abortReason = String(reason || '外部中断');
    if (req.activeController) {
      try { req.activeController.abort(); } catch (e) {}
    }
    return true;
  }

  function isRequestActive() {
    return Boolean(activeRequest && activeRequest.abortedBy !== 'external');
  }

  async function callGroqApi(key, cfg, systemText, promptText, sendImageUrl, useJsonFormat, allowReasoning, reqCtx) {
    if (reqCtx && reqCtx.abortedBy === 'external') {
      return { ok: false, aborted: true, status: 0, detail: reqCtx.abortReason || '外部中断', usageSummary: '' };
    }
    const controller = new AbortController();
    if (reqCtx) reqCtx.activeController = controller;
    let timedOut = false;
    const timer = setTimeout(() => {
      if (reqCtx && reqCtx.abortedBy === 'external') return;
      timedOut = true;
      try { controller.abort(); } catch (e) {}
    }, CONST.TIMEOUT_MS);
    try {
      const userContent = sendImageUrl
        ? [{ type: 'text', text: promptText }, { type: 'image_url', image_url: { url: sendImageUrl } }]
        : promptText;

      const sysContent = String(
        systemText ||
        (SYS.input && typeof SYS.input.buildSystemPrompt === 'function' ? SYS.input.buildSystemPrompt() : '') ||
        '返答はJSONオブジェクト1個のみ出力する。thoughtは自然な日本語のみ。'
      ).trim();

      const body = {
        model: cfg.id,
        messages: [
          { role: 'system', content: sysContent },
          { role: 'user', content: userContent }
        ],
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

      if (reqCtx && reqCtx.abortedBy === 'external') {
        return { ok: false, aborted: true, status: 0, detail: reqCtx.abortReason || '外部中断', usageSummary: '' };
      }

      if (!res.ok) {
        let errDetail = '';
        try { const ej = await res.json(); errDetail = ej?.error?.message || ''; } catch (e) {}
        if (reqCtx && reqCtx.abortedBy === 'external') {
          return { ok: false, aborted: true, status: 0, detail: reqCtx.abortReason || '外部中断', usageSummary: '' };
        }
        return { ok: false, aborted: false, status: res.status, detail: errDetail, usageSummary: '' };
      }

      const data = await res.json();
      if (reqCtx && reqCtx.abortedBy === 'external') {
        return { ok: false, aborted: true, status: 0, detail: reqCtx.abortReason || '外部中断', usageSummary: '' };
      }
      const choice = data.choices?.[0] || {};
      const raw = choice.message?.content || '';
      const finishReason = choice.finish_reason || '';
      const usageSummary = buildUsageSummary(choice, data.usage, cfg);
      const parsed = extractJsonFromText(raw);
      if (!parsed || typeof parsed !== 'object') {
        const baseDetail = finishReason === 'length'
          ? `通信200成功・返答JSONが出力上限(${cfg.maxTokens})で途中切れ`
          : '通信200成功・JSON解析失敗';
        const detail = usageSummary ? `${baseDetail} [${usageSummary}]` : baseDetail;
        return { ok: false, aborted: false, status: 200, detail, raw, usageSummary };
      }
      const actualModelId = (data && typeof data.model === 'string' && data.model.trim()) ? data.model.trim() : cfg.id;
      return { ok: true, aborted: false, data: parsed, raw, modelId: actualModelId, usageSummary };
    } catch (e) {
      clearTimeout(timer);
      if (reqCtx && reqCtx.abortedBy === 'external') {
        return { ok: false, aborted: true, status: 0, detail: reqCtx.abortReason || '外部中断', usageSummary: '' };
      }
      const isTimeout = timedOut || (e && e.name === 'AbortError');
      return { ok: false, aborted: false, status: 0, detail: isTimeout ? 'タイムアウト' : ((e && e.message) || '通信エラー'), usageSummary: '' };
    } finally {
      clearTimeout(timer);
      if (reqCtx && reqCtx.activeController === controller) {
        reqCtx.activeController = null;
      }
    }
  }

  async function requestDecision(payload) {
    const key = (typeof safeStorage !== 'undefined') ? (safeStorage.getItem('api_groq') || '').trim() : '';
    if (!key) return { ok: false, aborted: false, reason: 'Groq APIキー未設定', usageSummary: '' };

    if (activeRequest) {
      abortActiveRequest('新規リクエスト開始');
    }
    const reqCtx = { activeController: null, abortedBy: null, abortReason: '' };
    activeRequest = reqCtx;

    try {
      const wantVision = Boolean(payload && payload.mode === 'image' && payload.sendImageUrl);
      const cfg = getModelConfig(getTargetModelId());
      const sysText = payload ? payload.systemText : '';
      const usrText = payload ? payload.promptText : '';
      const imgUrl = wantVision ? payload.sendImageUrl : null;

      let res = await callGroqApi(key, cfg, sysText, usrText, imgUrl, !wantVision, true, reqCtx);
      if (reqCtx.abortedBy === 'external' || res.aborted) {
        return { ok: false, aborted: true, reason: reqCtx.abortReason || res.detail || '外部中断', usageSummary: '' };
      }
      if (!res.ok && res.status === 400 && !wantVision) {
        if (reqCtx.abortedBy === 'external') {
          return { ok: false, aborted: true, reason: reqCtx.abortReason || '外部中断', usageSummary: '' };
        }
        res = await callGroqApi(key, cfg, sysText, usrText, null, false, false, reqCtx);
        if (reqCtx.abortedBy === 'external' || res.aborted) {
          return { ok: false, aborted: true, reason: reqCtx.abortReason || res.detail || '外部中断', usageSummary: '' };
        }
      }
      if (res.ok) return res;

      return {
        ok: false,
        aborted: false,
        reason: `[${cfg.id}] HTTP ${res.status}${res.detail ? ': ' + res.detail : ''}`,
        lastRaw: res.raw || '',
        lastModelId: cfg.id,
        usageSummary: res.usageSummary || ''
      };
    } finally {
      if (activeRequest === reqCtx) {
        activeRequest = null;
      }
    }
  }

  SYS.api = {
    escapeHtml,
    getModelLabelMap,
    getModelConfig,
    getManualModelOverride,
    getTargetModelId,
    extractJsonFromText,
    requestDecision,
    abortActiveRequest,
    isRequestActive
  };

  if (typeof window.syncGroqModelSelectUI === 'function') {
    window.syncGroqModelSelectUI();
  }
})();
