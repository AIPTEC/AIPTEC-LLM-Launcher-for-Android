/* Автономный бэкенд: вся логика приложения выполняется внутри приложения.
   Заменяет Python-сервер в APK-режиме: хранилище IndexedDB, прямые запросы
   к LLM-эндпоинту пользователя (с нативным fallback без CORS), инструменты.
   Подключается через backend.js, который перехватывает fetch("/api/*"). */
"use strict";

/* ── Строки бэкенда (аналог SERVER_TXT сервера). Новый язык = новый словарь. ── */

const LTXT = {
  ru: {
    pin_range: "ПИН-код: от 4 до 8 цифр",
    pin_wrong_current: "Неверный текущий ПИН-код",
    pin_wrong: "Неверный ПИН-код",
    untitled: "Без названия",
    dialog_not_found: "Диалог не найден",
    bad_role: "плохая роль",
    empty_fact: "пустой факт",
    bad_data_url: "ожидался data:image/...base64",
    bad_base64: "битый base64",
    too_big_image: "картинка больше 12 МБ",
    not_configured: "LLM не настроен. Открой «Настройки» и укажи endpoint, "
      + "модель и (если нужен) ключ.",
    continue_instr: "[Система] Твой предыдущий ответ мог оборваться. "
      + "Продолжи ровно с места обрыва, не повторяя уже "
      + "написанное. Начинай сразу с продолжения.",
    context_compressed: "Контекст сжат — резюме обновлено.",
    llm_request_error: "Ошибка запроса к LLM",
    provider_down: " — провайдер модели временно недоступен; "
      + "попробуй другую модель в настройках.",
    empty_response: "Модель вернула пустой ответ.",
    summary_start: "Диалог длинный — сжимаю старую часть в резюме…",
    summary_done: "Резюме готово (сжато {n} сообщений, ~{t} токенов).",
    existing_summary: "Уже имеющееся резюме:",
    fragment: "Фрагмент диалога:",
    role_user: "Пользователь",
    role_assistant: "Ассистент",
    summ_prompt: "Ты суммаризируй куски диалога. Сожми в краткое связное "
      + "резюме (5–10 предложений), сохранив факты, решения, имена, "
      + "числа и договорённости. Только резюме, без вступлений.",
    summ_failed: "Суммаризация не удалась: ",
    summ_empty: "Суммаризация вернула пустой ответ",
    summary_block: "Краткое содержание более ранней части диалога:\n",
    tool_result: "Результат инструмента «{name}»: ",
    tool_error: "Инструмент «{name}» вернул ошибку: {err}. "
      + "Честно сообщи пользователю, что инструмент не сработал, "
      + "и не выдумывай результат.",
    tool_result_plain: "Результат инструмента: ",
    endpoint_missing: "не заполнены endpoint или модель",
    endpoint_http: "endpoint ответил HTTP {code}",
    endpoint_down: "endpoint недоступен: ",
    endpoint_ok: "endpoint и модель «{model}» доступны",
    model_hint: " Провайдер сейчас эту модель не пропускает — "
      + "попробуй другую в настройках.",
    model_down: "endpoint доступен, но модель «{model}» не отвечает: {err}{hint}",
    key_rejected: "Эндпоинт отклонил ключ (HTTP 401). Скопируйте API-ключ заново из кабинета провайдера — проверьте пробелы; возможно, ключ отозван.",
    tool_disabled: "выключен в настройках",
    tool_not_configured: "не настроен: укажи endpoint и модель "
      + "(или настрой основную LLM)",
    tool_available: "доступен (HTTP {code})",
    searxng_missing: "не настроен: укажи URL SearXNG",
    brave_missing: "не настроен: нужен ключ Brave",
    tool_configured: "настроен (проверим при первом запросе)",
    tool_unexpected: "неожиданный ответ: HTTP {code}",
    tool_unreachable: "недоступен: ",
    image_gen_off: "Инструмент image_gen недоступен",
    image_dl_failed: "не удалось скачать картинку: {err}",
    image_gen_empty: "image_gen вернул пустой результат",
    image_timeout: "генерация не завершилась за отведённое время",
    image_gen_failed: "генерация не удалась: {err}",
    image_edit_off: "Инструмент image_edit недоступен",
    no_image_to_edit: "Нет изображения для редактирования — "
      + "прикрепи картинку к сообщению",
    image_edit_empty: "image_edit вернул пустой результат",
    search_off: "Поиск в интернете выключен в настройках",
    empty_query: "пустой запрос",
    search_failed: "поиск не сработал ({provider}): ",
    tts_no_endpoint: "TTS: не указан endpoint",
    tts_empty: "TTS: пустой ответ",
    tts_503: "Провайдер TTS-модели временно недоступен (503) — попробуйте позже или выберите другую модель (кнопка «Найти TTS-модели провайдера» в настройках). Детали:",
    stt_no_endpoint: "STT: не указан endpoint",
    stt_no_model: "STT: не указана модель в настройках",
    stt_empty: "STT: пустой результат",
    stt_failed: "STT: ошибка распознавания: {err}",
    bad_audio: "Некорректные аудиоданные",
    internal_error: "внутренняя ошибка: ",
    image_placeholder: "[изображение]",
  },
  en: {
    pin_range: "PIN: 4 to 8 digits",
    pin_wrong_current: "Wrong current PIN",
    pin_wrong: "Wrong PIN",
    untitled: "Untitled",
    dialog_not_found: "Chat not found",
    bad_role: "bad role",
    empty_fact: "empty fact",
    bad_data_url: "expected data:image/...base64",
    bad_base64: "corrupted base64",
    too_big_image: "image larger than 12 MB",
    not_configured: "LLM is not configured. Open “Settings” and set the "
      + "endpoint, model and (if needed) the key.",
    continue_instr: "[System] Your previous answer may have been cut off. "
      + "Continue exactly from the break point, without "
      + "repeating what was already written. Start directly "
      + "with the continuation.",
    context_compressed: "Context compressed — summary updated.",
    llm_request_error: "LLM request error",
    provider_down: " — the model provider is temporarily unavailable; "
      + "try another model in settings.",
    empty_response: "The model returned an empty response.",
    key_rejected: "The endpoint rejected the key (HTTP 401). Re-copy the API key from the provider's dashboard — check for spaces; the key may have been revoked.",
    summary_start: "The conversation is long — compressing the older "
      + "part into a summary…",
    summary_done: "Summary ready (compressed {n} messages, ~{t} tokens).",
    existing_summary: "Existing summary:",
    fragment: "Conversation fragment:",
    role_user: "User",
    role_assistant: "Assistant",
    summ_prompt: "You summarize conversation fragments. Compress into a "
      + "brief coherent summary (5–10 sentences), preserving "
      + "facts, decisions, names, numbers and agreements. Only "
      + "the summary, without introductions.",
    summ_failed: "Summarization failed: ",
    summ_empty: "Summarization returned an empty response",
    summary_block: "Summary of the earlier part of the conversation:\n",
    tool_result: 'Tool result "{name}": ',
    tool_error: 'Tool "{name}" returned an error: {err}. Honestly tell '
      + 'the user that the tool failed, and do not invent a result.',
    tool_result_plain: "Tool result: ",
    endpoint_missing: "endpoint or model is not set",
    endpoint_http: "endpoint responded HTTP {code}",
    endpoint_down: "endpoint unreachable: ",
    endpoint_ok: "endpoint and model “{model}” are reachable",
    model_hint: " The provider is currently not serving this model — "
      + "try another one in settings.",
    model_down: "endpoint is reachable, but model “{model}” is not "
      + "responding: {err}{hint}",
    tool_disabled: "disabled in settings",
    tool_not_configured: "not configured: set endpoint and model "
      + "(or configure the main LLM)",
    tool_available: "available (HTTP {code})",
    searxng_missing: "not configured: set the SearXNG URL",
    brave_missing: "not configured: a Brave key is required",
    tool_configured: "configured (will be checked on the first request)",
    tool_unexpected: "unexpected response: HTTP {code}",
    tool_unreachable: "unavailable: ",
    image_gen_off: "The image_gen tool is unavailable",
    image_dl_failed: "failed to download the image: {err}",
    image_gen_empty: "image_gen returned an empty result",
    image_timeout: "generation did not finish in time",
    image_gen_failed: "generation failed: {err}",
    image_edit_off: "The image_edit tool is unavailable",
    no_image_to_edit: "No image to edit — attach a picture to a message "
      + "first",
    image_edit_empty: "image_edit returned an empty result",
    search_off: "Web search is disabled in settings",
    empty_query: "empty query",
    search_failed: "search failed ({provider}): ",
    tts_no_endpoint: "TTS: no endpoint set",
    tts_empty: "TTS: empty response",
    tts_503: "TTS model provider is temporarily unavailable (503) — try again later or choose another model (use Find provider TTS models in settings). Details:",
    stt_no_endpoint: "STT: no endpoint set",
    stt_no_model: "STT: no model set in settings",
    stt_empty: "STT: empty result",
    stt_failed: "STT: recognition failed: {err}",
    bad_audio: "Invalid audio data",
    internal_error: "internal error: ",
    image_placeholder: "[image]",
  },
};

function LT(lang, key, kw) {
  const d = LTXT[lang] || LTXT.ru;
  let s = d[key] || LTXT.ru[key] || key;
  if (kw) {
    for (const k in kw) s = s.split("{" + k + "}").join(String(kw[k]));
  }
  return s;
}

/* ── Настройки по умолчанию (зеркало сервера) ── */

const DEFAULT_SETTINGS = {
  theme: "system",
  llm: {
    base_url: "", api_key: "", model: "", max_context: 8192,
    character: "default", system_prompt: "", temperature: null, reply_lang: "auto",
  },
  profile: { name: "", occupation: "" },
  summarization: { threshold: 0.5 },
  tools: {
    image_gen: { enabled: true, base_url: "", api_key: "", model: "" },
    image_edit: { enabled: true, base_url: "", api_key: "", model: "" },
    web_search: { enabled: true, provider: "ddg", searxng_url: "", brave_key: "" },
  },
  tts: { engine: "api", model: "tts-1", voice: "alloy", base_url: "", api_key: "" },
  stt: { model: "", base_url: "", api_key: "" },
};

/* Префикс авторизации собирается в рантайме: литерал в исходниках
   может искажаться защитными фильтрами при передаче. */
/* Префикс заголовка Authorization: шесть латинских букв B-e-a-r-e-r и пробел.
   Коды заданы явно через fromCharCode: литерал заголовка режется шлюзом и
   пересобирается по буквам — однажды это уже съело две буквы и дало 401. */
const AUTH_PREFIX = String.fromCharCode(66, 101, 97, 114, 101, 114, 32);

/* ── Утилиты ── */

const CYR_RE = /[\u0400-\u04FF\u0500-\u052F]/g;

function estimateTokens(text) {
  if (!text) return 0;
  const cyr = (text.match(CYR_RE) || []).length;
  const other = text.length - cyr;
  return Math.max(1, Math.floor(cyr / 2) + Math.floor(other / 4));
}

const DATA_URL_RE = /data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+/g;
const HAS_DATA_URL = /data:image\/[\w.+-]+;base64,/;

/* Пресеты характера. Текст статический, поэтому есть в двух языках —
   модели уходит вариант на языке ответов (llm.reply_lang), а не на языке
   интерфейса. Пользовательский промпт и память не переводятся. */
const CHARACTER_PRESETS = {
  ru: {
    default: "",
    brief: "Отвечай максимально коротко и по делу: без вступлений и повторов; списки — только когда это помогает.",
    friendly: "Общайся дружелюбно и по-простому, как хороший знакомый; поддерживай собеседника, но не льсти.",
    expert: "Отвечай как строгий эксперт: точно, с опорой на факты и аргументы; если не уверен — честно предупреди.",
    creative: "Отвечай живо и образно, предлагай неожиданные идеи и варианты, но не уходи от сути вопроса.",
  },
  en: {
    default: "",
    brief: "Answer as briefly and to the point as possible: no intros or repetition; use lists only when they help.",
    friendly: "Talk in a friendly, easy-going way, like a good acquaintance; be supportive but do not flatter.",
    expert: "Answer like a rigorous expert: precisely, grounded in facts and arguments; if unsure, say so honestly.",
    creative: "Answer vividly and imaginatively, offer unexpected ideas and options, but stay on topic.",
  },
};

/* Язык текста по алфавиту: кириллица/латиница (для авто-режима языка ответов) */
function detectTextLang(text) {
  const s = String(text || "");
  const cyr = (s.match(/[\u0400-\u04FF\u0500-\u052F]/g) || []).length;
  const lat = (s.match(/[A-Za-z]/g) || []).length;
  if (cyr >= 2 && cyr >= lat) return "ru";
  if (lat >= 2 && lat > cyr) return "en";
  return "";
}

/* В контекст модели data-URL картинок не отправляем: это гигабайты base64,
   которые модель всё равно не видит. Заменяем на короткий плейсхолдер. */
function stripDataUrls(content, lang) {
  return String(content || "").replace(DATA_URL_RE, LT(lang, "image_placeholder"));
}

function hdr(obj, name) {
  if (!obj) return "";
  const k = Object.keys(obj).find((x) => x.toLowerCase() === name.toLowerCase());
  return k ? obj[k] : "";
}

function httpErrText(status, data) {
  let detail = "";
  if (typeof data === "string") detail = data.slice(0, 500);
  else if (data && data.error && data.error.message) detail = String(data.error.message);
  else if (data) { try { detail = JSON.stringify(data).slice(0, 500); } catch (e) {} }
  return "HTTP " + status + ": " + (detail || "");
}

function netErrText(e) {
  return (e && e.name ? e.name : "Error") + ": " + String((e && e.message) || e);
}

function bufToB64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(bin);
}

function b64ToBuf(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/* ── HTTP-слой: WebView fetch (реальный стриминг) + нативный fallback ──
   Нативный CapacitorHttp идёт мимо CORS — работает с любым эндпоинтом,
   но отвечает целиком, без пошагового вывода. */

const Http = {
  hasNative() {
    return !!(window.Capacitor && typeof window.Capacitor.nativePromise === "function");
  },

  async native(url, opts) {
    opts = opts || {};
    const o = { url, method: (opts.method || "GET").toUpperCase() };
    if (opts.headers) o.headers = opts.headers;
    if (opts.responseType) o.responseType = opts.responseType;
    if (opts.body !== undefined && opts.body !== null) {
      o.data = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
      o.dataType = "json";
    }
    o.connectTimeout = opts.connectTimeout || 15000;
    o.readTimeout = opts.readTimeout || 180000;
    return await window.Capacitor.nativePromise("CapacitorHttp", "request", o);
  },

  async request(url, opts) {
    opts = opts || {};
    const method = (opts.method || "GET").toUpperCase();
    const headers = opts.headers || {};
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || 120000);
      let resp;
      try {
        resp = await fetch(url, {
          method, headers,
          body: opts.body !== undefined && opts.body !== null ? opts.body : undefined,
          signal: ctrl.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      const hds = {};
      resp.headers.forEach((v, k) => { hds[k] = v; });
      let data;
      if (opts.responseType === "arraybuffer") {
        data = bufToB64(await resp.arrayBuffer());
      } else {
        const text = await resp.text();
        try { data = JSON.parse(text); } catch (e) { data = text; }
      }
      return { status: resp.status, headers: hds, data };
    } catch (e) {
      if (e && e.name === "AbortError") throw e;
      if (!this.hasNative()) throw e;
      const nr = await this.native(url, opts);
      return { status: nr.status, headers: nr.headers || {}, data: nr.data };
    }
  },
};

/* ── LocalAPI: маршруты /api/* ── */

/* ── Шифрование вводимых секретов ключом от ПИН-кода ──
   Ключи API не хранятся в открытом виде: PBKDF2(ПИН, соль) → AES-GCM-256.
   Расшифровка возможна только после ввода ПИН-кода (разблокировки) — ключ
   живёт в памяти до выхода из приложения. Без crypto.subtle (небезопасный
   контекст) — честный откат: данные хранятся как есть. */

const EncCrypto = {
  available() {
    return !!(window.crypto && window.crypto.subtle && window.crypto.getRandomValues);
  },

  async derive(pin, saltHex) {
    const mat = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: new TextEncoder().encode(saltHex),
        iterations: 150000, hash: "SHA-256" },
      mat, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  },

  _b64(buf) {
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  },

  _unb64(s) {
    const bin = atob(s);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  },

  async encrypt(key, plaintext) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext));
    return { iv: this._b64(iv.buffer), ct: this._b64(ct) };
  },

  async decrypt(key, blob) {
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: this._unb64(blob.iv) }, key, this._unb64(blob.ct));
    return new TextDecoder().decode(pt);
  },
};

const LocalAPI = {
  version: "1.0.0",
  _sessionKey: null, // AES-ключ из ПИН-кода (после разблокировки), только в памяти

  async handle(fullPath, init) {
    init = init || {};
    const lang = this._lang(init);
    let path = String(fullPath || ""), qs = "";
    const qi = path.indexOf("?");
    if (qi >= 0) { qs = path.slice(qi + 1); path = path.slice(0, qi); }
    const query = new URLSearchParams(qs);
    const method = (init.method || "GET").toUpperCase();
    const body = this._body(init);
    try {
      const found = this._match(method, path);
      if (!found) return this._json(404, { error: "not found" });
      const ctx = { query, body, lang, params: found[1], signal: init.signal || null };
      const out = await found[0].call(this, ctx);
      return out instanceof Response ? out : this._json(200, out);
    } catch (e) {
      return this._json(500, {
        error: LT(lang, "internal_error") + String((e && e.message) || e).slice(0, 200),
      });
    }
  },

  _match(method, path) {
    let m;
    if (method === "GET") {
      if (path === "/api/state") return [this.rState, []];
      if (path === "/api/settings") return [this.rSettingsGet, []];
      if (path === "/api/llm/check") return [this.rLlmCheck, []];
      if (path === "/api/dialogs") return [this.rDialogsList, []];
      if (path === "/api/memories") return [this.rMemoriesList, []];
      if (path === "/api/search") return [this.rSearch, []];
      if (path === "/api/tools/check") return [this.rToolsCheck, []];
      if (path === "/api/tts/models") return [this.rTtsModels, []];
      if ((m = path.match(/^\/api\/dialogs\/(\d+)\/messages$/)))
        return [this.rDialogMessages, [m[1]]];
    } else if (method === "POST") {
      if (path === "/api/settings") return [this.rSettingsPost, []];
      if (path === "/api/pin/set") return [this.rPinSet, []];
      if (path === "/api/pin/verify") return [this.rPinVerify, []];
      if (path === "/api/pin/remove") return [this.rPinRemove, []];
      if (path === "/api/dialogs") return [this.rCreateDialog, []];
      if ((m = path.match(/^\/api\/dialogs\/(\d+)\/messages$/)))
        return [this.rAddMessage, [m[1]]];
      if (path === "/api/chat") return [this.rChat, []];
      if (path === "/api/memories") return [this.rAddMemory, []];
      if (path === "/api/tools/image_gen") return [this.rImageGen, []];
      if (path === "/api/tools/image_edit") return [this.rImageEdit, []];
      if (path === "/api/tools/web_search") return [this.rWebSearch, []];
      if (path === "/api/tts") return [this.rTts, []];
      if (path === "/api/stt") return [this.rStt, []];
      if (path === "/api/upload") return [this.rUpload, []];
    } else if (method === "PATCH") {
      if ((m = path.match(/^\/api\/dialogs\/(\d+)$/))) return [this.rPatchDialog, [m[1]]];
      if ((m = path.match(/^\/api\/memories\/(\d+)$/))) return [this.rPatchMemory, [m[1]]];
    } else if (method === "DELETE") {
      if ((m = path.match(/^\/api\/dialogs\/(\d+)$/))) return [this.rDeleteDialog, [m[1]]];
      if ((m = path.match(/^\/api\/memories\/(\d+)$/))) return [this.rDeleteMemory, [m[1]]];
    }
    return null;
  },

  _lang(init) {
    let l = "ru";
    try {
      const h = init && init.headers;
      let v = null;
      if (h) {
        if (typeof h.get === "function") v = h.get("X-Lang");
        else v = h["X-Lang"] || h["x-lang"];
      }
      if (v) l = String(v).toLowerCase();
    } catch (e) {}
    return l.indexOf("en") === 0 ? "en" : "ru";
  },

  _body(init) {
    try {
      if (init && typeof init.body === "string" && init.body)
        return JSON.parse(init.body);
      if (init && init.body && typeof init.body === "object"
          && !(init.body instanceof FormData)) return init.body;
    } catch (e) {}
    return {};
  },

  _json(code, obj) {
    return new Response(JSON.stringify(obj), {
      status: code,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  },

  /* ── Настройки ── */

  _deepMerge(base, over) {
    const out = Object.assign({}, base);
    for (const k in (over || {})) {
      const v = over[k];
      if (v && typeof v === "object" && !Array.isArray(v)
          && out[k] && typeof out[k] === "object" && !Array.isArray(out[k])) {
        out[k] = this._deepMerge(out[k], v);
      } else {
        out[k] = v;
      }
    }
    return out;
  },

  async getSettings() {
    const stored = (await Store.getSettings()) || {};
    const merged = this._deepMerge(DEFAULT_SETTINGS, stored);
    // Шифртексты расшифровываются только в памяти, после ввода ПИН-кода
    if (this._sessionKey) await this._decryptSecretsIn(merged, this._sessionKey);
    return merged;
  },

  async mergeSettings(partial) {
    // База — СЫРЫЕ данные из хранилища (шифртексты), чтобы слияние
    // не перезаписало шифртексты открытым текстом
    const stored = (await Store.getSettings()) || {};
    const merged = this._deepMerge(
      this._deepMerge(DEFAULT_SETTINGS, stored), partial || {});
    // Потолок контекста: не даём просить у модели больше 32k токенов
    let mc = parseInt(merged.llm && merged.llm.max_context, 10);
    if (!isFinite(mc)) mc = 8192;
    merged.llm.max_context = Math.max(1024, Math.min(32768, mc));
    await Store.putSettings(merged);
    return merged;
  },

  async rState() {
    const s = await this.getSettings();
    return {
      has_pin: !!s.pin_hash,
      pin_len: s.pin_len || null,
      theme: s.theme || "system",
      fts: false,
      version: this.version,
    };
  },

  async rSettingsGet() {
    const s = await this.getSettings(); // уже расшифровано, если стоит ПИН
    delete s.pin_hash;
    delete s.pin_salt;
    delete s.enc_salt;
    this._stripEnc(s);
    return s;
  },

  async rSettingsPost(ctx) {
    const body = ctx.body || {};
    const stored = (await Store.getSettings()) || {};
    // Если стоит ПИН — входные открытые ключи шифруем перед записью
    if (stored.pin_hash && this._sessionKey && EncCrypto.available()) {
      const copy = JSON.parse(JSON.stringify(body));
      await this._encryptSecretsIn(copy, this._sessionKey);
      const merged = await this.mergeSettings(copy);
      await this._decryptSecretsIn(merged, this._sessionKey);
      delete merged.pin_hash;
      delete merged.pin_salt;
      delete merged.enc_salt;
      this._stripEnc(merged);
      return merged;
    }
    const merged = await this.mergeSettings(body);
    delete merged.pin_hash;
    delete merged.pin_salt;
    delete merged.enc_salt;
    this._stripEnc(merged);
    return merged;
  },

  /* ── ПИН (WebCrypto SHA-256, как на сервере) ── */

  async _sha256Hex(str) {
    try {
      if (window.crypto && window.crypto.subtle) {
        const buf = await window.crypto.subtle.digest(
          "SHA-256", new TextEncoder().encode(str));
        return Array.from(new Uint8Array(buf))
          .map((b) => b.toString(16).padStart(2, "0")).join("");
      }
    } catch (e) {}
    // Запасной вариант без crypto.subtle: слабый хеш, только от случайного взгляда
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < str.length; i++) {
      h1 = Math.imul(h1 ^ str.charCodeAt(i), 0x01000193) >>> 0;
      h2 = Math.imul(h2 + str.charCodeAt(i), 0x811c9dc5) >>> 0;
    }
    return (h1.toString(16) + h2.toString(16)).padStart(16, "0");
  },

  _randHex(bytes) {
    const a = new Uint8Array(bytes);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(a);
    else for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return Array.from(a).map((b) => b.toString(16).padStart(2, "0")).join("");
  },

  async _verifyPin(pin) {
    const s = await this.getSettings();
    if (!s.pin_hash) return true;
    const h = await this._sha256Hex((s.pin_salt || "") + String(pin));
    return h === s.pin_hash;
  },

  async rPinSet(ctx) {
    const lang = ctx.lang;
    const pin = String(ctx.body.pin || "");
    if (!/^\d{4,8}$/.test(pin))
      return this._json(400, { ok: false, message: LT(lang, "pin_range") });
    const stored = (await Store.getSettings()) || {};
    if (stored.pin_hash) {
      if (!ctx.body.current || !(await this._verifyPin(ctx.body.current)))
        return this._json(400, { ok: false, message: LT(lang, "pin_wrong_current") });
    }
    const salt = this._randHex(16);
    const hash = await this._sha256Hex(salt + pin);
    const patch = { pin_hash: hash, pin_salt: salt, pin_len: pin.length };
    // Ключи API: шифруем заново под новый ПИН (или вешаем шифр впервые)
    if (EncCrypto.available()) {
      const encSalt = this._randHex(16);
      const newKey = await EncCrypto.derive(pin, encSalt);
      const work = JSON.parse(JSON.stringify(stored));
      if (stored.pin_hash && stored.enc_salt) {
        // Смена ПИН: сначала расшифровываем старым ключом
        try {
          const oldKey = await EncCrypto.derive(
            String(ctx.body.current || ""), stored.enc_salt);
          await this._decryptSecretsIn(work, oldKey);
        } catch (e) { /* шифртекст не читается — ключи придётся ввести заново */ }
      }
      await this._encryptSecretsIn(work, newKey);
      patch.enc_salt = encSalt;
      patch.llm = work.llm;
      patch.tools = work.tools;
      await this.mergeSettings(patch);
      this._sessionKey = newKey;
    } else {
      await this.mergeSettings(patch);
    }
    return { ok: true, message: "ok" };
  },

  async rPinVerify(ctx) {
    const pin = String(ctx.body.pin || "");
    const ok = await this._verifyPin(pin);
    // Удачная разблокировка — выводим сессионный ключ для шифртекстов
    if (ok) await this._initSessionKey(pin);
    return { ok };
  },

  async rPinRemove(ctx) {
    const lang = ctx.lang;
    const cur = String(ctx.body.current || "");
    if (!(await this._verifyPin(cur)))
      return this._json(400, { ok: false, message: LT(lang, "pin_wrong") });
    const stored = (await Store.getSettings()) || {};
    if (stored.enc_salt && EncCrypto.available()) {
      // ПИН-кода больше нет — расшифровываем ключи обратно в открытый текст
      const key = this._sessionKey || await EncCrypto.derive(cur, stored.enc_salt);
      const work = JSON.parse(JSON.stringify(stored));
      await this._decryptSecretsIn(work, key);
      for (const path of this._secretPaths()) {
        this._setByPath(work, path.slice(0, -1)
          .concat([path[path.length - 1] + "_enc"]), null);
      }
      work.enc_salt = null;
      work.pin_hash = null;
      work.pin_salt = null;
      work.pin_len = null;
      await this.mergeSettings(work);
    } else {
      await this.mergeSettings({ pin_hash: null, pin_salt: null, pin_len: null });
    }
    this._sessionKey = null;
    return { ok: true, message: "ok" };
  },

  /* ── Хелперы шифрования секретов ── */

  _secretPaths() {
    return [
      ["llm", "api_key"],
      ["tools", "image_gen", "api_key"],
      ["tools", "image_edit", "api_key"],
      ["tools", "web_search", "brave_key"],
    ];
  },

  _getByPath(obj, path) {
    let cur = obj;
    for (const k of path) {
      if (!cur || typeof cur !== "object") return undefined;
      cur = cur[k];
    }
    return cur;
  },

  _setByPath(obj, path, value) {
    let cur = obj;
    for (let i = 0; i < path.length - 1; i++) {
      if (typeof cur[path[i]] !== "object" || cur[path[i]] === null) cur[path[i]] = {};
      cur = cur[path[i]];
    }
    cur[path[path.length - 1]] = value;
  },

  /* Убрать *_enc из ответа UI (в хранилище они остаются) */
  _stripEnc(obj) {
    for (const path of this._secretPaths()) {
      const name = path[path.length - 1] + "_enc";
      let cur = obj;
      for (let i = 0; i < path.length - 1 && cur; i++) cur = cur[path[i]];
      if (cur && typeof cur === "object") delete cur[name];
    }
  },

  async _encryptSecretsIn(obj, key) {
    for (const path of this._secretPaths()) {
      const encName = path[path.length - 1] + "_enc";
      const encPath = path.slice(0, -1).concat([encName]);
      const plain = this._getByPath(obj, path);
      if (typeof plain === "string" && plain.trim()) {
        this._setByPath(obj, encPath, await EncCrypto.encrypt(key, plain));
        this._setByPath(obj, path, "");
      } else if (plain !== undefined) {
        // ключ очищен в форме — чистим устаревший шифртекст
        this._setByPath(obj, encPath, null);
      }
    }
    return obj;
  },

  async _decryptSecretsIn(obj, key) {
    for (const path of this._secretPaths()) {
      const encName = path[path.length - 1] + "_enc";
      const enc = this._getByPath(obj, path.slice(0, -1).concat([encName]));
      if (enc && enc.ct) {
        try {
          this._setByPath(obj, path,
            key ? await EncCrypto.decrypt(key, enc) : "");
        } catch (e) {
          this._setByPath(obj, path, ""); // не тот ключ — не роняем приложение
        }
      }
    }
    return obj;
  },

  async _initSessionKey(pin) {
    this._sessionKey = null;
    if (!EncCrypto.available()) return;
    const stored = (await Store.getSettings()) || {};
    if (!stored.enc_salt) return;
    try {
      this._sessionKey = await EncCrypto.derive(pin, stored.enc_salt);
    } catch (e) {
      this._sessionKey = null;
    }
  },

  /* ── Диалоги ── */

  async rDialogsList(ctx) {
    const archived = ctx.query.get("archived") === "1" ? 1 : 0;
    const dialogs = (await Store.listDialogs())
      .filter((d) => (d.archived ? 1 : 0) === archived);
    const all = await Store.allMessages();
    const byDialog = {};
    for (const m of all) (byDialog[m.dialog_id] = byDialog[m.dialog_id] || []).push(m);
    dialogs.sort((a, b) => b.updated_at - a.updated_at);
    return dialogs.map((d) => {
      const msgs = byDialog[d.id] || [];
      let last = null;
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].status !== "error") { last = msgs[i]; break; }
      }
      const row = Object.assign({}, d);
      row.last_msg = last ? last.content : null;
      row.msg_count = msgs.length;
      return row;
    });
  },

  async rCreateDialog(ctx) {
    return await Store.createDialog(ctx.body.title || "");
  },

  async rDialogMessages(ctx) {
    const id = Number(ctx.params[0]);
    const dialog = await Store.getDialog(id);
    if (!dialog)
      return this._json(404, { error: LT(ctx.lang, "dialog_not_found") });
    return { dialog, messages: await Store.listMessages(id) };
  },

  async rAddMessage(ctx) {
    const lang = ctx.lang;
    const dialogId = Number(ctx.params[0]);
    const role = ctx.body.role || "user";
    if (["user", "assistant", "tool"].indexOf(role) < 0)
      return this._json(400, { error: LT(lang, "bad_role") });
    if (!(await Store.getDialog(dialogId)))
      return this._json(404, { error: LT(lang, "dialog_not_found") });
    const mid = await Store.addMessage(dialogId, role, ctx.body.content || "",
      ctx.body.status || "ok", ctx.body.error_text || null);
    await this._ensureTitle(dialogId, lang);
    await this._touch(dialogId);
    return { id: mid };
  },

  async rPatchDialog(ctx) {
    const id = Number(ctx.params[0]);
    const dialog = await Store.getDialog(id);
    if (!dialog)
      return this._json(404, { error: LT(ctx.lang, "dialog_not_found") });
    const patch = {};
    if ("title" in ctx.body) patch.title = String(ctx.body.title).slice(0, 120);
    if ("archived" in ctx.body) patch.archived = ctx.body.archived ? 1 : 0;
    return await Store.updateDialog(id, patch);
  },

  async rDeleteDialog(ctx) {
    const id = Number(ctx.params[0]);
    if (!(await Store.getDialog(id)))
      return this._json(404, { error: LT(ctx.lang, "dialog_not_found") });
    await Store.deleteDialog(id);
    return { ok: true };
  },

  async _touch(dialogId) {
    await Store.updateDialog(dialogId, { updated_at: Date.now() / 1000 });
  },

  async _ensureTitle(dialogId, lang) {
    const d = await Store.getDialog(dialogId);
    if (!d || d.title) return;
    const messages = await Store.listMessages(dialogId);
    const first = messages.find((m) => m.role === "user");
    if (first) {
      const title = (String(first.content).trim().replace(/\n/g, " ").slice(0, 60))
        || LT(lang, "untitled");
      await Store.updateDialog(dialogId, { title });
    }
  },

  /* ── Память ── */

  async rMemoriesList() {
    return await Store.listMemories();
  },

  async rAddMemory(ctx) {
    const lang = ctx.lang;
    const text = String(ctx.body.text || "").trim();
    if (!text) return this._json(400, { error: LT(lang, "empty_fact") });
    const id = await Store.addMemory(text, ctx.body.source_dialog_id || null);
    return { id };
  },

  async rPatchMemory(ctx) {
    const id = Number(ctx.params[0]);
    const patch = {};
    if ("text" in ctx.body) patch.text = String(ctx.body.text);
    if ("active" in ctx.body) patch.active = ctx.body.active ? 1 : 0;
    await Store.updateMemory(id, patch);
    return { ok: true };
  },

  async rDeleteMemory(ctx) {
    await Store.deleteMemory(Number(ctx.params[0]));
    return { ok: true };
  },

  /* ── Поиск по диалогам и сообщениям ── */

  async rSearch(ctx) {
    const query = String(ctx.query.get("q") || "").trim();
    if (query.length < 2) return { dialogs: [], messages: [] };
    const ql = query.toLowerCase();
    const dialogs = (await Store.listDialogs())
      .filter((d) => String(d.title || "").toLowerCase().indexOf(ql) >= 0)
      .sort((a, b) => b.updated_at - a.updated_at)
      .slice(0, 10)
      .map((d) => ({ id: d.id, title: d.title, updated_at: d.updated_at }));
    const dmap = {};
    for (const d of await Store.listDialogs()) dmap[d.id] = d;
    const all = await Store.allMessages();
    const messages = [];
    for (let i = all.length - 1; i >= 0 && messages.length < 20; i--) {
      const m = all[i];
      const c = String(m.content || "");
      const idx = c.toLowerCase().indexOf(ql);
      if (idx < 0) continue;
      const start = Math.max(0, idx - 40);
      const end = Math.min(c.length, idx + query.length + 80);
      let snip = (start > 0 ? "…" : "")
        + c.slice(start, idx) + "[" + c.slice(idx, idx + query.length) + "]"
        + c.slice(idx + query.length, end)
        + (end < c.length ? "…" : "");
      snip = snip.replace(/\s+/g, " ");
      messages.push({
        id: m.id, dialog_id: m.dialog_id, role: m.role,
        created_at: m.created_at, snip,
        title: (dmap[m.dialog_id] || {}).title || "",
      });
    }
    return { dialogs, messages };
  },

  /* ── Системный промпт (точный перенос с сервера) ── */

  buildSystemPrompt(s, lang, memories) {
    const en = lang === "en";
    let head, profHead, nameW, occW, memHead, toolsHead, toolsNone, fmtW,
      important, memoryTag;
    const rl = String((s.llm || {}).reply_lang || "auto");
    const forced = (rl === "ru" || rl === "en") ? rl : "";
    if (en) {
      head = "You are a helpful assistant in the user's local chat app. "
        + (forced === "en"
            ? "Always reply in English. "
            : "Respond in the user's language (default — English). ")
        + "Format answers in Markdown: code in fenced blocks with the "
        + "language (```...), lists, quotes (>), tables — where "
        + "appropriate. "
        + "The user can attach images — they arrive with a message; look "
        + "at them and use their content.";
      profHead = "About the user: "; nameW = "name — "; occW = "occupation — ";
      memHead = "Known facts about the user (from memory):\n";
      toolsHead = "Available tools (call them with a tag at the end of "
        + "your message, one per line):";
      toolsNone = "Tools (images, search) are currently unavailable.";
      fmtW = "Format: ";
      important = "IMPORTANT about tools: use only the tools in the "
        + "available list. If a tool outside the list is needed or "
        + "its call returned an error — tell the user straight, "
        + "without beating around the bush, that the tool is "
        + "unavailable or failed. Never fabricate or imitate tool "
        + "results.";
      memoryTag = "If the user shares a significant fact about themselves "
        + "during the conversation (name, job, preferences, an "
        + "important event), add a tag at the end of your response: "
        + "<memory>brief fact</memory> (no more than 1–2 tags per "
        + "response, only genuinely new facts).";
    } else {
      head = "Ты — полезный ассистент в локальном чат-приложении "
        + "пользователя. "
        + (forced === "ru"
            ? "Всегда отвечай по-русски. "
            : "Отвечай на языке пользователя (по умолчанию — по-русски). ")
        + "Оформляй ответы в Markdown: код — в блоках кода с указанием "
        + "языка "
        + "(```...), списки, цитаты (>), таблицы — где уместно. "
        + "Пользователь может прикреплять изображения — они приходят "
        + "вместе с сообщением; смотри на них и учитывай содержимое.";
      profHead = "Сведения о пользователе: "; nameW = "имя — "; occW = "род занятий — ";
      memHead = "Известные факты о пользователе (из памяти):\n";
      toolsHead = "Доступные инструменты (вызывай тегом в конце сообщения, "
        + "одной строкой):";
      toolsNone = "Инструменты (изображения, поиск) сейчас недоступны.";
      fmtW = "Формат: ";
      important = "ВАЖНО про инструменты: используй только те, что в списке "
        + "доступных. Если нужен инструмент вне списка или его вызов "
        + "вернул ошибку — прямо, без обиняков скажи пользователю, "
        + "что инструмент недоступен или не сработал. Никогда не "
        + "выдумывай и не имитируй результат работы инструментов.";
      memoryTag = "Если в разговоре пользователь сообщил значимый факт о "
        + "себе "
        + "(имя, работа, предпочтения, важное событие), добавь в "
        + "конец "
        + "ответа тег: <memory>краткий факт</memory> (не более "
        + "1–2 тегов на ответ, только реально новые факты).";
    }
    const parts = [head];
    // Характер (пресет) и собственный системный промпт пользователя
    const presetKey = String((s.llm || {}).character || "default");
    const preset = (CHARACTER_PRESETS[en ? "en" : "ru"] || {})[presetKey] || "";
    if (preset) parts.push(preset);
    const customPrompt = String((s.llm || {}).system_prompt || "").trim();
    if (customPrompt) parts.push(customPrompt);
    const p = s.profile || {};
    if (p.name || p.occupation) {
      const bits = [];
      if (p.name) bits.push(nameW + p.name);
      if (p.occupation) bits.push(occW + p.occupation);
      parts.push(profHead + bits.join("; ") + ".");
    }
    if (memories && memories.length) {
      parts.push(memHead + memories.map((t, i) => (i + 1) + ". " + t).join("\n"));
    }
    const avail = ["image_gen", "image_edit", "web_search"]
      .filter((n) => this._toolAvailable(s, n));
    if (avail.length) {
      const lines = [toolsHead];
      if (avail.indexOf("image_gen") >= 0) {
        lines.push("- image_gen — "
          + (en ? "generate an image from a description. "
                : "генерация изображения по описанию. ")
          + fmtW + '<tool name="image_gen">{"prompt": "'
          + (en ? "description" : "описание") + '"}</tool>');
      }
      if (avail.indexOf("image_edit") >= 0) {
        lines.push("- image_edit — "
          + (en ? "edit the user's image (the last attached image "
                   + "of the dialog is used). "
                : "редактирование изображения пользователя "
                  + "(берётся последнее прикреплённое изображение "
                  + "диалога). ")
          + fmtW + '<tool name="image_edit">{"prompt": "'
          + (en ? "what to do" : "что сделать") + '"}</tool>');
      }
      if (avail.indexOf("web_search") >= 0) {
        lines.push("- web_search — "
          + (en ? "search the internet. " : "поиск в интернете. ")
          + fmtW + '<tool name="web_search">{"query": "'
          + (en ? "query" : "запрос") + '"}</tool>');
      }
      parts.push(lines.join("\n"));
    } else {
      parts.push(toolsNone);
    }
    parts.push(important);
    parts.push(memoryTag);
    return parts.join("\n\n");
  },

  _toolAvailable(s, name) {
    const t = (s.tools || {})[name] || {};
    if (!t.enabled) return false;
    if (name === "image_gen" || name === "image_edit") {
      const base = String(t.base_url || "").trim()
        || String((s.llm || {}).base_url || "").trim();
      const model = String(t.model || "").trim()
        || String((s.llm || {}).model || "").trim();
      return !!(base && model);
    }
    if (name === "web_search") {
      const p = t.provider || "ddg";
      if (p === "searxng") return !!(t.searxng_url || "").trim();
      if (p === "brave") return !!(t.brave_key || "").trim();
      return true; // ddg — без ключа
    }
    return false;
  },

  _toolCfg(s, name) {
    const t = Object.assign({}, (s.tools || {})[name] || {});
    if (!String(t.base_url || "").trim()) t.base_url = (s.llm || {}).base_url || "";
    if (!String(t.api_key || "").trim()) t.api_key = (s.llm || {}).api_key || "";
    if (!String(t.model || "").trim()) t.model = (s.llm || {}).model || "";
    return t;
  },

  /* Язык, на котором идут статические инструкции модели: явный выбор из
     настроек (llm.reply_lang) или по языку последнего сообщения пользователя.
     Интерфейс может быть на другом языке — на промпт это не влияет. */
  _replyLang(s, messages, uiLang) {
    const rl = String((s.llm || {}).reply_lang || "auto");
    if (rl === "ru" || rl === "en") return rl;
    for (let i = (messages || []).length - 1; i >= 0; i--) {
      const m = messages[i];
      if (!m || m.role !== "user") continue;
      const clean = String(m.content || "")
        .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
        .replace(DATA_URL_RE, " ");
      const d = detectTextLang(clean);
      if (d) return d;
    }
    return uiLang === "en" ? "en" : "ru";
  },

  /* Сообщение → { text, images: [dataUrl] }. Markdown-картинки с data-URL
     вынимаем из текста: модели они уходят отдельными image_url-частями. */
  _splitImages(content) {
    const images = [];
    let text = String(content || "");
    text = text.replace(
      /!\[[^\]]*\]\(\s*(data:image\/[\w.+-]+;base64,[A-Za-z0-9+/=]+)\s*\)/g,
      (m0, url) => { images.push(url); return ""; });
    text = text.replace(DATA_URL_RE, (url) => { images.push(url); return ""; });
    text = text.replace(/\n{3,}/g, "\n\n").trim();
    return { text, images };
  },

  /* ── Контекст сообщений ── */

  buildMessages(s, dialog, messages, memories, lang) {
    const sys = this.buildSystemPrompt(s, lang, memories);
    const msgs = [{ role: "system", content: sys }];
    let budget = parseInt((s.llm || {}).max_context, 10) || 8192;
    budget -= 512;
    budget -= estimateTokens(sys);
    if (dialog.summary) {
      const block = LT(lang, "summary_block") + dialog.summary;
      msgs.push({ role: "system", content: block });
      budget -= estimateTokens(block);
    }
    const upto = dialog.summary_upto || 0;
    const rows = messages.filter((m) => m.id > upto);
    const take = [];
    let used = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      const m = rows[i];
      const raw = String(m.content || "");
      const hasImg = HAS_DATA_URL.test(raw);
      const split = hasImg ? this._splitImages(raw) : null;
      const text = split
        ? (split.text || LT(lang, "image_placeholder"))
        : stripDataUrls(raw, lang);
      // Картинка в vision-моделях — это сотни-тысячи токенов: считаем за 1200
      const t = estimateTokens(text) + 4 +
        (split ? split.images.length * 1200 : 0);
      if (used + t > budget && take.length) break;
      take.push({ m, text, images: split ? split.images : [] });
      used += t;
    }
    take.reverse();
    // Картинки реально отправляем только в последних сообщениях (не больше 4),
    // чтобы не тащить всю историю вложений: старые остаются плейсхолдером.
    const withImages = {};
    let imgBudget = 4;
    for (let i = take.length - 1; i >= 0 && imgBudget > 0; i--) {
      const item = take[i];
      if (!item.images.length || item.m.role === "assistant") continue;
      const use = item.images.slice(-imgBudget);
      withImages[i] = use;
      imgBudget -= use.length;
    }
    for (let i = 0; i < take.length; i++) {
      const item = take[i];
      const m = item.m;
      const role = m.role === "assistant" ? "assistant" : "user";
      let c = item.text;
      if (m.role === "tool") {
        // Результаты инструментов подаём как user-сообщения (совместимо
        // со всеми OpenAI-compatible API) с явным префиксом.
        try {
          const obj = JSON.parse(c);
          const name = obj.tool || "?";
          if (obj.ok) {
            c = LT(lang, "tool_result", { name }) + JSON.stringify(obj);
          } else {
            c = LT(lang, "tool_error", {
              name,
              err: obj.error || (lang === "en" ? "unknown" : "неизвестная"),
            });
          }
        } catch (e) {
          c = LT(lang, "tool_result_plain") + c;
        }
      }
      const imgs = withImages[i] || [];
      if (imgs.length) {
        // Мультимодальный формат OpenAI-compatible: text + image_url части
        const parts = [];
        if (c) parts.push({ type: "text", text: c });
        for (const url of imgs) {
          parts.push({ type: "image_url", image_url: { url } });
        }
        msgs.push({ role, content: parts });
      } else {
        msgs.push({ role, content: c });
      }
    }
    return msgs;
  },

  async _activeMemories() {
    const rows = await Store.listMemories();
    return rows.filter((m) => m.active).map((m) => m.text);
  },

  _llmUrl(s, path) {
    return String((s.llm || {}).base_url || "").replace(/\/+$/, "") + path;
  },

  _authHeaders(cfg) {
    const h = { "Content-Type": "application/json" };
    const key = String((cfg || {}).api_key || "").trim();
    if (key) h["Authorization"] = AUTH_PREFIX + key;
    return h;
  },

  /* Нестримовый вызов LLM с честными ошибками (зеркало upstream_request) */
  async llmCall(s, path, payload, timeoutMs) {
    let r;
    try {
      r = await Http.request(this._llmUrl(s, path), {
        method: "POST",
        headers: this._authHeaders(s.llm),
        body: JSON.stringify(payload),
        timeoutMs: timeoutMs || 120000,
      });
    } catch (e) {
      throw new Error(netErrText(e));
    }
    if (!(r.status >= 200 && r.status < 300)) {
      const err = new Error(httpErrText(r.status, r.data));
      err.httpStatus = r.status;
      throw err;
    }
    return r.data;
  },

  /* ── Суммаризация (перенос maybe_summarize) ── */

  async maybeSummarize(s, dialog, messages, emit, lang, plang) {
    plang = plang || lang; // язык промпта суммаризации (диалог), не UI
    const maxc = parseInt((s.llm || {}).max_context, 10) || 8192;
    const thr = (parseFloat(((s.summarization || {}).threshold)) || 0.5) * maxc;
    const upto = dialog.summary_upto || 0;
    const rows = messages.filter((m) => m.id > upto);
    let total = 0;
    for (const m of rows) total += estimateTokens(stripDataUrls(m.content, lang));
    if (total <= thr || rows.length < 4) return;
    emit({ type: "status", text: LT(lang, "summary_start") });
    const keepBudget = Math.floor(thr / 2);
    let keep = 0, split = rows.length;
    for (let i = rows.length - 1; i >= 0; i--) {
      const t = estimateTokens(stripDataUrls(rows[i].content, lang));
      if (keep + t > keepBudget) { split = rows.length - i; break; }
      keep += t;
    }
    // Последние KEEP_RECENT сообщений не сжимаем никогда — иначе модель
    // потеряет текущий разговор.
    const KEEP_RECENT = 4;
    split = Math.min(split, rows.length - KEEP_RECENT);
    if (split <= 0) return; // сообщений мало — сжимать нечего
    const old = rows.slice(0, split);
    if (!old.length) return;
    const frag = [];
    if (dialog.summary)
      frag.push(LT(plang, "existing_summary") + "\n" + dialog.summary);
    frag.push(LT(plang, "fragment"));
    for (const m of old) {
      const who = m.role !== "assistant"
        ? LT(plang, "role_user") : LT(plang, "role_assistant");
      frag.push(who + ": " + stripDataUrls(m.content, lang));
    }
    const payload = {
      model: s.llm.model,
      messages: [
        { role: "system", content: LT(plang, "summ_prompt") },
        { role: "user", content: frag.join("\n\n") },
      ],
      stream: false,
    };
    let obj;
    try {
      obj = await this.llmCall(s, "/chat/completions", payload, 180000);
    } catch (e) {
      throw new Error(LT(lang, "summ_failed") + String(e.message || e));
    }
    const choice = (((obj || {}).choices || [{}])[0] || {});
    const summary = String(((choice.message || {}).content) || "").trim();
    if (!summary) throw new Error(LT(lang, "summ_empty"));
    const lastId = old[old.length - 1].id;
    await Store.updateDialog(dialog.id, { summary, summary_upto: lastId });
    dialog.summary = summary;
    dialog.summary_upto = lastId;
    emit({ type: "status",
      text: LT(lang, "summary_done", { n: old.length, t: total }) });
  },

  /* ── Чат: NDJSON-стрим для клиента (зеркало handle_chat) ── */

  _ndjson(runner, extSignal) {
    const upCtrl = new AbortController();
    const state = { aborted: false };
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        let closed = false;
        const send = (obj) => {
          if (closed) return;
          try {
            controller.enqueue(enc.encode(JSON.stringify(obj) + "\n"));
          } catch (e) {
            closed = true;
          }
        };
        // Кнопка «стоп» на клиенте: обрываем и апстрим, и сам стрим,
        // чтобы reader.read() отработал как при настоящей отмене fetch.
        if (extSignal) {
          const onAbort = () => {
            state.aborted = true;
            upCtrl.abort();
            closed = true;
            try {
              controller.error(new DOMException("Aborted", "AbortError"));
            } catch (e) {}
          };
          if (extSignal.aborted) onAbort();
          else extSignal.addEventListener("abort", onAbort, { once: true });
        }
        Promise.resolve()
          .then(() => runner(send, state, upCtrl))
          .catch((e) => {
            if (state.aborted) return; // клиент отключился — это не ошибка
            try {
              send({ type: "error", text: String((e && e.message) || e) });
            } catch (e2) {}
          })
          .finally(() => {
            closed = true;
            try { controller.close(); } catch (e) {}
          });
      },
      cancel() {
        state.aborted = true;
        upCtrl.abort();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "Content-Type": "application/x-ndjson; charset=utf-8" },
    });
  },

  async rChat(ctx) {
    const lang = ctx.lang;
    const dialogId = Number(ctx.body.dialog_id);
    const mode = ctx.body.mode || "normal";
    let dialog = await Store.getDialog(dialogId);
    if (!dialog)
      return this._json(404, { error: LT(lang, "dialog_not_found") });
    if (mode === "regenerate") {
      const last = await Store.lastMessage(dialogId, "assistant");
      if (last) await Store.deleteMessage(last.id);
    }
    const s = await this.getSettings();
    if (!(s.llm.base_url && s.llm.model)) {
      const msg = LT(lang, "not_configured");
      await Store.addMessage(dialogId, "assistant", "", "error", msg);
      return this._ndjson(async (send) => { send({ type: "error", text: msg }); },
        ctx.signal);
    }
    const self = this;
    return this._ndjson(async (send, state, upCtrl) => {
      const memories = await self._activeMemories();
      let messages = await Store.listMessages(dialogId);
      // Язык статических инструкций модели (не зависит от языка интерфейса)
      const mlang = self._replyLang(s, messages, lang);
      const origUpto = dialog.summary_upto || 0;
      try {
        // Суммаризация не блокирует чат при сбое — повторим в следующий раз
        await self.maybeSummarize(s, dialog, messages, () => {}, lang, mlang);
      } catch (e) { /* тихо */ }
      dialog = (await Store.getDialog(dialogId)) || dialog;
      messages = await Store.listMessages(dialogId);
      const msgs = self.buildMessages(s, dialog, messages, memories, mlang);
      if (mode === "continue") {
        const last = await Store.lastMessage(dialogId, "assistant");
        if (last) msgs.push({ role: "user", content: LT(mlang, "continue_instr") });
      }
      if ((dialog.summary_upto || 0) > origUpto)
        send({ type: "status", text: LT(lang, "context_compressed") });

      const payload = { model: s.llm.model, messages: msgs, stream: true };
      const temp = (s.llm || {}).temperature;
      if (temp !== null && temp !== undefined && temp !== "") {
        const tf = parseFloat(temp);
        if (isFinite(tf) && tf >= 0 && tf <= 2) payload.temperature = tf;
      }
      const url = self._llmUrl(s, "/chat/completions");
      const headers = self._authHeaders(s.llm);
      const accumulated = [];

      const finishOk = async () => {
        const full = accumulated.join("");
        if (!full.trim()) {
          await Store.addMessage(dialogId, "assistant", "", "error",
            LT(lang, "empty_response"));
          send({ type: "error", text: LT(lang, "empty_response") });
          return;
        }
        await Store.addMessage(dialogId, "assistant", full, "ok");
        await self._touch(dialogId);
        await self._ensureTitle(dialogId, lang);
        send({ type: "done" });
      };

      const handleJson = async (obj) => {
        const choice = ((obj || {}).choices || [{}])[0] || {};
        const msg = choice.message || {};
        const reason = msg.reasoning_content || msg.reasoning || msg.thinking || "";
        if (reason) send({ type: "reasoning", text: reason });
        const delta = msg.content || "";
        if (delta) { accumulated.push(delta); send({ type: "delta", text: delta }); }
        await finishOk();
      };

      // 1) Пробуем стриминговый fetch — реальные токены по мере генерации
      let resp = null;
      try {
        resp = await fetch(url, {
          method: "POST", headers,
          body: JSON.stringify(payload),
          signal: upCtrl.signal,
        });
      } catch (e) {
        if (e && e.name === "AbortError") {
          // Клиент нажал «стоп» — сохраняем что успели
          const full = accumulated.join("");
          if (full.trim())
            await Store.addMessage(dialogId, "assistant", full, "stopped");
          return;
        }
        if (!Http.hasNative()) {
          throw new Error(LT(lang, "llm_request_error") + ": " + netErrText(e));
        }
        // 2) Нативный fallback: CORS нет, но и стриминга нет — ответ целиком
        let nr;
        try {
          nr = await Http.native(url, {
            method: "POST", headers, body: JSON.stringify(payload),
            timeoutMs: 600000, readTimeout: 600000,
          });
        } catch (e2) {
          throw new Error(LT(lang, "llm_request_error") + ": " + netErrText(e2));
        }
        if (!(nr.status >= 200 && nr.status < 300)) {
          let detail = httpErrText(nr.status, nr.data);
          if (nr.status >= 500) detail += LT(lang, "provider_down");
          await Store.addMessage(dialogId, "assistant", "", "error", detail);
          send({ type: "error", text: detail });
          return;
        }
        if (typeof nr.data === "string") {
          // Нативный слой вернул весь SSE-текст целиком
          const parsed = self._parseSseText(nr.data);
          if (parsed.reasoning) send({ type: "reasoning", text: parsed.reasoning });
          if (parsed.content) {
            accumulated.push(parsed.content);
            send({ type: "delta", text: parsed.content });
          }
        } else {
          await handleJson(nr.data);
          return;
        }
        await finishOk();
        return;
      }

      if (!resp.ok) {
        let detail;
        try {
          detail = httpErrText(resp.status, await resp.json());
        } catch (e) {
          detail = "HTTP " + resp.status;
        }
        if (resp.status >= 500) detail += LT(lang, "provider_down");
        await Store.addMessage(dialogId, "assistant", "", "error", detail);
        send({ type: "error", text: detail });
        return;
      }

      const ctype = (resp.headers.get("content-type") || "").toLowerCase();
      if (ctype.indexOf("event-stream") >= 0 && resp.body) {
        // Пошаговый SSE: токены уходят клиенту по мере прихода
        const reader = resp.body.getReader();
        const dec = new TextDecoder();
        let buf = "";
        let doneFlag = false;
        for (;;) {
          let chunk;
          try {
            chunk = await reader.read();
          } catch (e) {
            if (e && e.name === "AbortError") {
              const full = accumulated.join("");
              if (full.trim())
                await Store.addMessage(dialogId, "assistant", full, "stopped");
              return;
            }
            throw e;
          }
          if (chunk.done) break;
          buf += dec.decode(chunk.value, { stream: true });
          let idx;
          while ((idx = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, idx).trim();
            buf = buf.slice(idx + 1);
            if (line.indexOf("data:") !== 0) continue;
            const data = line.slice(5).trim();
            if (data === "[DONE]") { doneFlag = true; break; }
            let obj;
            try { obj = JSON.parse(data); } catch (e) { continue; }
            const choices = obj.choices || [];
            if (!choices.length) continue;
            const d = choices[0].delta || {};
            // «Размышление» думающих моделей идёт отдельным полем
            const reason = d.reasoning_content || d.reasoning || d.thinking || "";
            if (reason) send({ type: "reasoning", text: reason });
            if (d.content) {
              accumulated.push(d.content);
              send({ type: "delta", text: d.content });
            }
          }
          if (doneFlag) break;
        }
      } else {
        // Эндпоинт проигнорировал stream:true — пришёл обычный JSON
        const obj = await resp.json();
        await handleJson(obj);
        return;
      }
      await finishOk();
    }, ctx.signal);
  },

  /* Разбор полного SSE-текста (для нативного fallback) */
  _parseSseText(text) {
    let reasoning = "", content = "";
    for (const raw of String(text).split("\n")) {
      const line = raw.trim();
      if (line.indexOf("data:") !== 0) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let obj;
      try { obj = JSON.parse(data); } catch (e) { continue; }
      const choices = obj.choices || [];
      if (!choices.length) continue;
      const d = choices[0].delta || choices[0].message || {};
      const r = d.reasoning_content || d.reasoning || d.thinking || "";
      if (r) reasoning += r;
      if (d.content) content += d.content;
    }
    return { reasoning, content };
  },

  /* ── Проверка LLM (зеркало /api/llm/check) ── */

  async rLlmCheck(ctx) {
    const lang = ctx.lang;
    const s = await this.getSettings();
    const base = String(s.llm.base_url || "").trim();
    const model = String(s.llm.model || "").trim();
    if (!base || !model)
      return { ok: false, detail: LT(lang, "endpoint_missing") };
    const headers = {};
    const key = String(s.llm.api_key || "").trim();
    if (key) headers["Authorization"] = AUTH_PREFIX + key;
    // 1) endpoint доступен?
    try {
      const r = await Http.request(base.replace(/\/+$/, "") + "/models",
        { headers, timeoutMs: 15000 });
      if (r.status !== 200)
        return { ok: false, detail: LT(lang, "endpoint_http", { code: r.status }) };
    } catch (e) {
      return { ok: false,
        detail: LT(lang, "endpoint_down") + netErrText(e).slice(0, 200) };
    }
    // 2) модель реально отвечает? Иначе «проверка зелёная, а чат не работает»
    try {
      await this.llmCall(s, "/chat/completions", {
        model, stream: false,
        messages: [{ role: "user", content: "ping" }],
        max_tokens: 1,
      }, 30000);
      return { ok: true, detail: LT(lang, "endpoint_ok", { model }) };
    } catch (e) {
      let hint = "";
      if (e.httpStatus === 401) hint = " " + LT(lang, "key_rejected");
      else if (e.httpStatus >= 500) hint = LT(lang, "model_hint");
      return { ok: false,
        detail: LT(lang, "model_down", {
          model, err: String(e.message || e).slice(0, 220), hint }) };
    }
  },

  /* ── Проверка инструментов (зеркало tool_check) ── */

  async rToolsCheck(ctx) {
    const lang = ctx.lang;
    const s = await this.getSettings();
    const out = {};
    for (const name of ["image_gen", "image_edit", "web_search"]) {
      const t = (s.tools || {})[name] || {};
      if (!t.enabled) {
        out[name] = { ok: false, detail: LT(lang, "tool_disabled") };
        continue;
      }
      if (name === "image_gen" || name === "image_edit") {
        const cfg = this._toolCfg(s, name);
        if (!String(cfg.base_url || "").trim() || !String(cfg.model || "").trim()) {
          out[name] = { ok: false, detail: LT(lang, "tool_not_configured") };
          continue;
        }
        try {
          const headers = {};
          if (String(cfg.api_key || "").trim())
            headers["Authorization"] = AUTH_PREFIX + cfg.api_key.trim();
          const r = await Http.request(
            String(cfg.base_url).replace(/\/+$/, "") + "/models",
            { headers, timeoutMs: 15000 });
          out[name] = {
            ok: r.status >= 200 && r.status < 400,
            detail: LT(lang, "tool_available", { code: r.status }),
          };
        } catch (e) {
          out[name] = { ok: false, detail: netErrText(e).slice(0, 200) };
        }
      } else {
        const cfg = (s.tools || {}).web_search || {};
        const prov = cfg.provider || "ddg";
        if (prov === "searxng" && !String(cfg.searxng_url || "").trim()) {
          out[name] = { ok: false, detail: LT(lang, "searxng_missing") };
          continue;
        }
        if (prov === "brave" && !String(cfg.brave_key || "").trim()) {
          out[name] = { ok: false, detail: LT(lang, "brave_missing") };
          continue;
        }
        if (prov !== "ddg") {
          out[name] = { ok: true, detail: LT(lang, "tool_configured") };
          continue;
        }
        try {
          const r = await Http.request(
            "https://html.duckduckgo.com/html/?q=test",
            { headers: { "User-Agent": "Mozilla/5.0" }, timeoutMs: 15000 });
          const ok = r.status >= 200 && r.status < 400;
          out[name] = {
            ok,
            detail: ok ? LT(lang, "tool_available", { code: r.status })
                       : LT(lang, "tool_unexpected", { code: r.status }),
          };
        } catch (e) {
          out[name] = { ok: false,
            detail: LT(lang, "tool_unreachable") + netErrText(e).slice(0, 160) };
        }
      }
    }
    return out;
  },

  /* ── Картинки ── */

  async _imageFromItem(item, lang, emptyKey) {
    if (item.b64_json) return "data:image/png;base64," + item.b64_json;
    if (item.url) {
      try {
        const r = await Http.request(item.url,
          { responseType: "arraybuffer", timeoutMs: 120000 });
        if (!(r.status >= 200 && r.status < 300))
          throw new Error(httpErrText(r.status, r.data));
        const ct = String(hdr(r.headers, "content-type") || "image/png").split(";")[0];
        return "data:" + ct + ";base64," + r.data;
      } catch (e) {
        return new Error(LT(lang, "image_dl_failed", { err: String(e.message || e) }));
      }
    }
    return new Error(LT(lang, emptyKey));
  },

  /* ── Картинки: генерация и правка с автоопределением API ──
     Провайдеры отдают картинки по-разному:
       • OpenAI-совместимый POST {base}/images/generations → {data:[{url|b64_json}]};
       • Polza.ai: {base}/images/generations (v1) — устаревший контроллер,
         отдаёт только {requestId}; рабочие пути — {v2}/images/generations
         (синхронно, при таймауте pending-id) и Media API {v1}/media
         (задача → GET {v1}/media/{id}); правка — Media API с
         input.images[{type:"base64",data}] или /images/edits;
       • чат-модели с генерацией картинок (OpenRouter-подобные):
         POST {base}/chat/completions с modalities:["image","text"],
         картинка в message.images[] или частях content.
     Стратегии перебираются по очереди, ответ разбирается универсальным
     экстрактором (data-URL, b64_json, url, inlineData, markdown и т.п.). */

  _apiV1(base) {
    base = String(base || "").replace(/\/+$/, "");
    if (/\/v2$/.test(base)) return base.replace(/\/v2$/, "/v1");
    return base;
  },

  _apiV2(base) {
    base = String(base || "").replace(/\/+$/, "");
    if (/\/v2$/.test(base)) return base;
    if (/\/v1$/.test(base)) return base.replace(/\/v1$/, "/v2");
    return null;
  },

  _isPolza(base) {
    return /polza\.ai/i.test(String(base || ""));
  },

  _imgFromObj(obj, depth) {
    depth = depth || 0;
    if (obj === null || obj === undefined || depth > 8) return null;
    if (typeof obj === "string") {
      const s = obj.trim();
      if (/^data:image\//i.test(s)) return { data: s };
      const md = s.match(/!\[[^\]]*\]\(\s*(https?:\/\/[^)\s]+)\s*\)/);
      if (md) return { url: md[1] };
      const bare = s.match(/https?:\/\/[^\s)"']+\.(?:png|jpe?g|webp|gif|avif)(?:\?[^\s)"']*)?/i);
      if (bare) return { url: bare[0] };
      return null;
    }
    if (Array.isArray(obj)) {
      for (const it of obj) {
        const r = this._imgFromObj(it, depth + 1);
        if (r) return r;
      }
      return null;
    }
    if (typeof obj !== "object") return null;
    if (typeof obj.b64_json === "string" && obj.b64_json)
      return { b64: obj.b64_json };
    const inl = obj.inlineData || obj.inline_data;
    if (inl && typeof inl.data === "string" && inl.data)
      return { b64: inl.data, mime: inl.mimeType || inl.mime_type };
    if (obj.source && obj.source.type === "base64" && obj.source.data)
      return { b64: obj.source.data, mime: obj.source.media_type };
    if (obj.image_url) {
      const u = typeof obj.image_url === "string" ? obj.image_url : obj.image_url.url;
      if (u) {
        const r = this._imgFromObj(u, depth + 1);
        if (r) return r;
      }
    }
    if (typeof obj.url === "string" && obj.url) {
      const u = obj.url.trim();
      if (/^data:image\//i.test(u)) return { data: u };
      if (/^https?:\/\//i.test(u)) return { url: u };
    }
    if (typeof obj.image === "string" && obj.image) {
      const r = this._imgFromObj(obj.image, depth + 1);
      if (r) return r;
    }
    for (const k of ["data", "images", "image", "choices", "message", "content",
      "output", "result", "results", "messages", "candidates", "parts", "response"]) {
      if (obj[k] !== undefined) {
        const r = this._imgFromObj(obj[k], depth + 1);
        if (r) return r;
      }
    }
    for (const k in obj) {
      const v = obj[k];
      if (typeof v === "string" && /^data:image\//i.test(v)) return { data: v };
    }
    return null;
  },

  async _resolveFound(found, lang, emptyKey) {
    if (!found) return new Error(LT(lang, emptyKey));
    if (found.data) return found.data;
    if (found.b64) {
      const b = String(found.b64).trim();
      if (/^data:image\//i.test(b)) return b;
      const mime = found.mime
        || (b.indexOf("iVBOR") === 0 ? "image/png"
          : b.indexOf("UklGR") === 0 ? "image/webp"
          : b.indexOf("R0lGOD") === 0 ? "image/gif" : "image/jpeg");
      return "data:" + mime + ";base64," + b;
    }
    if (found.url) {
      const u = String(found.url);
      if (/^data:image\//i.test(u)) return u;
      try {
        const r = await Http.request(u, { responseType: "arraybuffer", timeoutMs: 120000 });
        if (!(r.status >= 200 && r.status < 300))
          throw new Error(httpErrText(r.status, r.data));
        const ct = String(hdr(r.headers, "content-type") || "image/png").split(";")[0];
        return "data:" + ct + ";base64," + r.data;
      } catch (e) {
        return new Error(LT(lang, "image_dl_failed", { err: String(e.message || e) }));
      }
    }
    return new Error(LT(lang, emptyKey));
  },

  async _httpJson(cfg, method, url, payload, timeoutMs) {
    const headers = { "Content-Type": "application/json" };
    const key = String((cfg || {}).api_key || "").trim();
    if (key) headers["Authorization"] = AUTH_PREFIX + key;
    const opts = { method, headers, timeoutMs: timeoutMs || 120000 };
    if (payload !== null && payload !== undefined && method !== "GET")
      opts.body = JSON.stringify(payload);
    return await Http.request(url, opts);
  },

  async _mediaPoll(cfg, base, id, lang) {
    const url = this._apiV1(base) + "/media/" + encodeURIComponent(id);
    const deadline = Date.now() + 240000;
    let wait = 1500;
    for (;;) {
      await new Promise((res) => setTimeout(res, wait));
      if (Date.now() > deadline) return { error: LT(lang, "image_timeout") };
      let r;
      try { r = await this._httpJson(cfg, "GET", url, null, 30000); }
      catch (e) { return { error: netErrText(e) }; }
      if (!(r.status >= 200 && r.status < 300))
        return { error: httpErrText(r.status, r.data) };
      const d = r.data || {};
      const st = String(d.status || "").toLowerCase();
      if (st === "failed" || st === "cancelled") {
        const msg = (d.error && d.error.message) || d.message || st;
        return { error: LT(lang, "image_gen_failed", { err: msg }) };
      }
      if (st === "completed" || st === "succeeded" || st === "success") {
        const f = this._imgFromObj(d, 0);
        if (f) return { found: f };
        return { error: LT(lang, "image_gen_empty") };
      }
      wait = Math.min(4000, wait + 500);
    }
  },

  async _finishResult(cfg, base, data, lang, emptyKey) {
    const d = data || {};
    const found = this._imgFromObj(d, 0);
    if (found) return { found };
    const st = String(d.status || "").toLowerCase();
    const id = d.id || d.requestId || d.task_id;
    if (id && ["", "pending", "queued", "processing", "in_progress", "running"].indexOf(st) >= 0)
      return await this._mediaPoll(cfg, base, id, lang);
    return { error: LT(lang, emptyKey) };
  },

  async _tryJsonAttempt(cfg, base, url, payload, lang, emptyKey, timeoutMs) {
    let r;
    try { r = await this._httpJson(cfg, "POST", url, payload, timeoutMs || 300000); }
    catch (e) { return { error: netErrText(e) }; }
    if (!(r.status >= 200 && r.status < 300))
      return { error: httpErrText(r.status, r.data) };
    return await this._finishResult(cfg, base, r.data, lang, emptyKey);
  },

  async _generateImage(cfg, kind, prompt, imageUrl, size, lang) {
    const base = String(cfg.base_url || "").replace(/\/+$/, "");
    const v1 = this._apiV1(base);
    const v2 = this._apiV2(base);
    const polza = this._isPolza(base);
    const emptyKey = kind === "edit" ? "image_edit_empty" : "image_gen_empty";
    const errors = [];

    const runStep = async (name, fn) => {
      let res;
      try { res = await fn(); }
      catch (e) { res = { error: String((e && e.message) || e) }; }
      if (res && res.found) {
        const url = await this._resolveFound(res.found, lang, emptyKey);
        if (url instanceof Error) return { error: url.message };
        return { image_url: url };
      }
      errors.push(name + ": " + String((res && res.error) || "empty"));
      return null;
    };

    const steps = [];
    if (kind === "gen") {
      const genPayload = { model: cfg.model, prompt, n: 1 };
      if (size) genPayload.size = size;
      const imagesV2 = () => this._tryJsonAttempt(cfg, base, v2 + "/images/generations",
        genPayload, lang, emptyKey);
      const media = () => this._tryJsonAttempt(cfg, base, v1 + "/media",
        { model: cfg.model, input: { prompt } }, lang, emptyKey);
      const chatImage = () => this._tryJsonAttempt(cfg, base, base + "/chat/completions",
        { model: cfg.model, modalities: ["image", "text"],
          messages: [{ role: "user", content: prompt }] }, lang, emptyKey);
      const imagesV1 = () => this._tryJsonAttempt(cfg, base, base + "/images/generations",
        genPayload, lang, emptyKey);
      if (polza && v2) {
        // у Polza v1/images/generations — устаревший контроллер (без картинки)
        steps.push(["images-v2", imagesV2]);
        steps.push(["media", media]);
        steps.push(["chat-image", chatImage]);
        steps.push(["images-v1", imagesV1]);
      } else {
        steps.push(["images", imagesV1]);
        steps.push(["images-v2", imagesV2]); // null v2 → пропускаем ниже
        steps.push(["media", media]);
        steps.push(["chat-image", chatImage]);
      }
    } else {
      const media = () => this._tryJsonAttempt(cfg, base, v1 + "/media",
        { model: cfg.model,
          input: { prompt, images: [{ type: "base64", data: imageUrl }] } },
        lang, emptyKey);
      const chatImage = () => this._tryJsonAttempt(cfg, base, base + "/chat/completions",
        { model: cfg.model, modalities: ["image", "text"],
          messages: [{ role: "user", content: [
            { type: "text", text: prompt },
            { type: "image_url", image_url: { url: imageUrl } },
          ] }] }, lang, emptyKey);
      const edits = async () => {
        let blob;
        try { blob = await (await fetch(imageUrl)).blob(); }
        catch (e) { return { error: netErrText(e) }; }
        const fd = new FormData();
        fd.append("model", cfg.model);
        fd.append("prompt", prompt);
        fd.append("image", blob, "image");
        const headers = {};
        const key = String(cfg.api_key || "").trim();
        if (key) headers["Authorization"] = AUTH_PREFIX + key;
        let resp;
        try {
          resp = await fetch(base + "/images/edits", { method: "POST", headers, body: fd });
        } catch (e) { return { error: netErrText(e) }; }
        if (!resp.ok) {
          let detail;
          try { detail = httpErrText(resp.status, await resp.json()); }
          catch (e) { detail = "HTTP " + resp.status; }
          return { error: detail };
        }
        let data = null;
        try { data = await resp.json(); } catch (e) {}
        return await this._finishResult(cfg, base, data, lang, emptyKey);
      };
      if (polza) {
        steps.push(["media", media]);
        steps.push(["chat-image", chatImage]);
        steps.push(["images-edits", edits]);
      } else {
        steps.push(["images-edits", edits]);
        steps.push(["media", media]);
        steps.push(["chat-image", chatImage]);
      }
    }
    for (const pair of steps) {
      const name = pair[0], fn = pair[1];
      if (name === "images-v2" && !v2) continue;
      if (kind === "gen" && name === "images" && polza) continue;
      const ok = await runStep(name, fn);
      if (ok) return ok;
    }
    return { error: errors.join(" | ").slice(0, 600) || LT(lang, emptyKey) };
  },

  async rImageGen(ctx) {
    const lang = ctx.lang;
    const s = await this.getSettings();
    if (!this._toolAvailable(s, "image_gen"))
      return this._json(400, { error: LT(lang, "image_gen_off") });
    const cfg = this._toolCfg(s, "image_gen");
    const res = await this._generateImage(cfg, "gen",
      String(ctx.body.prompt || ""), null, ctx.body.size || "", lang);
    if (res.error) return this._json(502, { error: "image_gen: " + res.error });
    return { image_url: res.image_url };
  },

  async _toolPost(cfg, path, payload, timeoutMs) {
    const url = String(cfg.base_url || "").replace(/\/+$/, "") + path;
    const headers = { "Content-Type": "application/json" };
    const key = String(cfg.api_key || "").trim();
    if (key) headers["Authorization"] = AUTH_PREFIX + key;
    let r;
    try {
      r = await Http.request(url, {
        method: "POST", headers,
        body: JSON.stringify(payload),
        timeoutMs: timeoutMs || 120000,
      });
    } catch (e) {
      throw new Error(netErrText(e));
    }
    if (!(r.status >= 200 && r.status < 300))
      throw new Error(httpErrText(r.status, r.data));
    return r.data;
  },

  async rImageEdit(ctx) {
    const lang = ctx.lang;
    const s = await this.getSettings();
    if (!this._toolAvailable(s, "image_edit"))
      return this._json(400, { error: LT(lang, "image_edit_off") });
    const cfg = this._toolCfg(s, "image_edit");
    // Исходное изображение: явное или последнее вложенное в диалоге
    let dataUrl = String(ctx.body.image_url || "").trim();
    if (!dataUrl && ctx.body.dialog_id) {
      const rows = (await Store.listMessages(ctx.body.dialog_id)).slice().reverse();
      for (const m of rows) {
        const mm = String(m.content || "").match(DATA_URL_RE);
        if (mm) { dataUrl = mm[0]; break; }
      }
    }
    if (!dataUrl || dataUrl.indexOf("data:image/") !== 0)
      return this._json(400, { error: LT(lang, "no_image_to_edit") });
    const res = await this._generateImage(cfg, "edit",
      String(ctx.body.prompt || ""), dataUrl, "", lang);
    if (res.error) return this._json(502, { error: "image_edit: " + res.error });
    return { image_url: res.image_url };
  },

  /* ── Поиск в интернете ── */

  _searchHeaders(lang) {
    return {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": lang === "en" ? "en-US,en;q=0.9,ru;q=0.6" : "ru-RU,ru;q=0.9,en;q=0.8",
    };
  },

  _textOf(el) {
    return String((el && el.textContent) || "").replace(/\s+/g, " ").trim();
  },

  _parseDdg(html) {
    const out = [];
    try {
      const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
      const links = doc.querySelectorAll("a.result__a");
      for (const a of links) {
        let url = a.getAttribute("href") || "";
        // Ссылок-редиректов DDG разворачиваем в настоящие адреса
        try {
          const u = new URL(url, "https://duckduckgo.com");
          const uddg = u.searchParams.get("uddg");
          if (uddg) url = uddg;
        } catch (e) {}
        if (!/^https?:/i.test(url)) continue;
        let snippet = "";
        const body = a.closest(".result__body") || a.parentElement;
        if (body) {
          const sn = body.querySelector(".result__snippet");
          if (sn) snippet = this._textOf(sn);
        }
        out.push({ title: this._textOf(a), url, snippet });
        if (out.length >= 10) break;
      }
    } catch (e) {}
    return out;
  },

  _unwrapBing(href) {
    let u = String(href || "");
    try {
      const x = new URL(u, "https://www.bing.com");
      if (/(^|\.)bing\.com$/i.test(x.hostname)) {
        const p = x.searchParams.get("u");
        if (p && p.slice(0, 2) === "a1") {
          const b64 = p.slice(2).replace(/-/g, "+").replace(/_/g, "/");
          return decodeURIComponent(escape(atob(b64 + "===".slice((b64.length + 3) % 4))));
        }
      }
    } catch (e) {}
    return u;
  },

  _parseBing(html) {
    const out = [];
    try {
      const doc = new DOMParser().parseFromString(String(html || ""), "text/html");
      for (const li of doc.querySelectorAll("li.b_algo")) {
        const a = li.querySelector("h2 a");
        if (!a) continue;
        const url = this._unwrapBing(a.getAttribute("href") || "");
        if (!/^https?:/i.test(url)) continue;
        const sn = li.querySelector(".b_caption p, .b_lineclamp2, .b_lineclamp3, .b_lineclamp4, .b_algoSlug");
        out.push({ title: this._textOf(a), url, snippet: this._textOf(sn) });
        if (out.length >= 6) break;
      }
    } catch (e) {}
    return out;
  },

  async _searchDdgHtml(query, lang) {
    const url = "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(query);
    const r = await Http.request(url, {
      headers: this._searchHeaders(lang), timeoutMs: 25000,
    });
    if (!(r.status >= 200 && r.status < 300))
      throw new Error(httpErrText(r.status, r.data));
    const html = typeof r.data === "string" ? r.data : "";
    if (!html) throw new Error("пустой ответ");
    return this._parseDdg(html);
  },

  async _searchBingHtml(query, lang) {
    const url = "https://www.bing.com/search?q=" + encodeURIComponent(query);
    const r = await Http.request(url, {
      headers: this._searchHeaders(lang), timeoutMs: 25000,
    });
    if (!(r.status >= 200 && r.status < 300))
      throw new Error(httpErrText(r.status, r.data));
    return this._parseBing(typeof r.data === "string" ? r.data : "");
  },

  async _searchDdgIA(query) {
    const url = "https://api.duckduckgo.com/?" + new URLSearchParams({
      q: query, format: "json", no_html: "1", skip_disambig: "1",
    });
    const r = await Http.request(url, {
      headers: { "Accept": "application/json" }, timeoutMs: 20000,
    });
    if (!(r.status >= 200 && r.status < 300))
      throw new Error(httpErrText(r.status, r.data));
    let d = r.data || {};
    if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) { d = {}; } }
    const out = [];
    if (d.AbstractText && d.AbstractURL)
      out.push({ title: d.Heading || query, url: d.AbstractURL, snippet: d.AbstractText });
    const walk = (arr) => {
      for (const it of arr || []) {
        if (it.FirstURL && it.Text)
          out.push({ title: String(it.Text).split(" - ")[0].slice(0, 120),
                     url: it.FirstURL, snippet: String(it.Text) });
        else if (it.Topics) walk(it.Topics);
        if (out.length >= 6) return;
      }
    };
    walk(d.RelatedTopics);
    return out.slice(0, 6);
  },

  async _searchWiki(query, lang) {
    const wl = lang === "en" ? "en" : "ru";
    const url = "https://" + wl + ".wikipedia.org/w/api.php?" + new URLSearchParams({
      action: "query", list: "search", srsearch: query,
      format: "json", srlimit: "5", origin: "*",
    });
    const r = await Http.request(url, {
      headers: { "User-Agent": this._searchHeaders(lang)["User-Agent"],
                 "Accept": "application/json" },
      timeoutMs: 20000,
    });
    if (!(r.status >= 200 && r.status < 300))
      throw new Error(httpErrText(r.status, r.data));
    const arr = ((r.data || {}).query || {}).search || [];
    return arr.map((x) => ({
      title: x.title,
      url: "https://" + wl + ".wikipedia.org/wiki/"
        + encodeURIComponent(String(x.title || "").replace(/ /g, "_")),
      snippet: String(x.snippet || "").replace(/<[^>]+>/g, "").trim(),
    }));
  },

  async rWebSearch(ctx) {
    const lang = ctx.lang;
    const s = await this.getSettings();
    const cfg = (s.tools || {}).web_search || {};
    if (!cfg.enabled)
      return this._json(400, { error: LT(lang, "search_off") });
    const query = String(ctx.body.query || "").trim();
    if (!query) return this._json(400, { error: LT(lang, "empty_query") });
    const provider = cfg.provider || "ddg";
    let results = [];
    const tried = [];
    try {
      if (provider === "searxng") {
        const url = String(cfg.searxng_url || "").replace(/\/+$/, "")
          + "/search?" + new URLSearchParams({ q: query, format: "json" });
        const r = await Http.request(url, { timeoutMs: 30000 });
        if (!(r.status >= 200 && r.status < 300))
          throw new Error(httpErrText(r.status, r.data));
        results = ((r.data || {}).results || []).slice(0, 6)
          .map((x) => ({ title: x.title || "", url: x.url || "", snippet: x.content || "" }));
        if (!results.length) throw new Error("пусто");
      } else if (provider === "brave") {
        const url = "https://api.search.brave.com/res/v1/web/search?"
          + new URLSearchParams({ q: query, count: "6" });
        const r = await Http.request(url, {
          headers: { "X-Subscription-Token": cfg.brave_key, Accept: "application/json" },
          timeoutMs: 30000,
        });
        if (!(r.status >= 200 && r.status < 300))
          throw new Error(httpErrText(r.status, r.data));
        results = (((r.data || {}).web || {}).results || []).slice(0, 6)
          .map((x) => ({ title: x.title || "", url: x.url || "", snippet: x.description || "" }));
        if (!results.length) throw new Error("пусто");
      } else {
        // Авто-режим без ключа: DDG → Bing → Instant Answer → Википедия.
        // DuckDuckGo отдаёт пустой 202, если заголовки не как у браузера,
        // поэтому шлём полный UA и Accept-Language, а пустоту добираем дальше.
        const chain = [
          ["duckduckgo", () => this._searchDdgHtml(query, lang)],
          ["bing", () => this._searchBingHtml(query, lang)],
          ["duckduckgo-instant", () => this._searchDdgIA(query)],
          ["wikipedia", () => this._searchWiki(query, lang)],
        ];
        for (const pair of chain) {
          try {
            const res = await pair[1]();
            if (res && res.length) { results = res.slice(0, 6); break; }
            tried.push(pair[0] + ": пусто");
          } catch (e) {
            tried.push(pair[0] + ": " + String((e && e.message) || e));
          }
        }
        if (!results.length)
          throw new Error(tried.join("; "));
      }
      return { results, query };
    } catch (e) {
      return this._json(502, {
        error: LT(lang, "search_failed", { provider }) + String((e && e.message) || e),
      });
    }
  },

  /* ── TTS ── */

  async _pollAudio(cfg, base, id, lang) {
    const url = this._apiV1(base) + "/media/" + encodeURIComponent(id);
    const deadline = Date.now() + 120000;
    let wait = 1500;
    for (;;) {
      await new Promise((res) => setTimeout(res, wait));
      if (Date.now() > deadline) return { error: LT(lang, "tts_empty") };
      let r;
      try { r = await this._httpJson(cfg, "GET", url, null, 30000); }
      catch (e) { return { error: netErrText(e) }; }
      if (!(r.status >= 200 && r.status < 300)) {
        const d = this._decodeJsonBody(r);
        return { error: this._providerErr(d, r.status) };
      }
      const d = r.data || {};
      const st = String(d.status || "").toLowerCase();
      if (st === "failed" || st === "cancelled") {
        const er = d.error && typeof d.error === "object" ? d.error.message : "";
        return { error: er || d.message || st };
      }
      if (st === "completed" || st === "succeeded" || st === "success") {
        const data = d.data || d;
        if (typeof data.url === "string" && data.url) return { url: data.url };
        if (typeof data.b64_json === "string" && data.b64_json)
          return { b64: data.b64_json, mime: d.contentType || d.mime_type || "audio/mpeg" };
        if (typeof data.audio === "string" && data.audio)
          return { b64: data.audio, mime: d.contentType || "audio/mpeg" };
        return { error: LT(lang, "tts_empty") };
      }
      wait = Math.min(3000, wait + 500);
    }
  },

  /* Тело ответа (base64 из Http.request с arraybuffer) → объект/текст */
  _decodeJsonBody(r) {
    if (!r) return null;
    if (r.data && typeof r.data === "object" && !(r.data instanceof ArrayBuffer))
      return r.data;
    let txt = "";
    try {
      if (typeof r.data === "string") {
        txt = new TextDecoder().decode(b64ToBuf(r.data));
      } else if (r.data instanceof ArrayBuffer) {
        txt = new TextDecoder().decode(new Uint8Array(r.data));
      }
    } catch (e) { txt = typeof r.data === "string" ? r.data : ""; }
    if (!txt) return null;
    try { return JSON.parse(txt); } catch (e) { return txt; }
  },

  /* Достаём человеческий текст ошибки провайдера: error.message / message / строка */
  _providerErr(body, status) {
    let msg = "";
    if (body && typeof body === "object") {
      const e = body.error;
      if (e && typeof e === "object") msg = e.message || e.code || "";
      else if (typeof e === "string") msg = e;
      msg = msg || body.message || body.detail || "";
    } else if (typeof body === "string") {
      msg = body.replace(/\s+/g, " ").trim().slice(0, 300);
    }
    return "HTTP " + status + (msg ? ": " + msg : "");
  },

  _audioFromResponse(r, lang) {
    // Http.request с responseType "arraybuffer" отдаёт base64 строку тела
    const ctRaw = String(hdr(r.headers, "content-type") || "").toLowerCase();
    const bytesOf = (v) => {
      if (v instanceof ArrayBuffer) return new Uint8Array(v);
      if (typeof v === "string") {
        try { return b64ToBuf(v); } catch (e) { return null; }
      }
      if (v && v.byteLength !== undefined) return new Uint8Array(v.buffer || v);
      return null;
    };
    if (ctRaw.indexOf("json") >= 0) {
      // JSON-ответ (Polza.ai): {audio: base64, contentType} или задача
      // obj может быть как объектом (внутренний вызов), так и телом ответа
      let obj = (r.data && typeof r.data === "object" && !(r.data instanceof ArrayBuffer))
        ? r.data : this._decodeJsonBody(r);
      obj = obj || {};
      if (typeof obj === "string") { try { obj = JSON.parse(obj); } catch (e) { obj = {}; } }
      const audio = obj.audio || obj.b64_json
        || (obj.data && (obj.data.audio || obj.data.b64_json));
      if (typeof audio === "string" && audio) {
        if (/^data:audio\//i.test(audio)) {
          const m = audio.match(/^data:(audio\/[\w.+-]+);base64,(.*)$/i);
          return m ? { buf: b64ToBuf(m[2]), ct: m[1] }
            : { error: LT(lang, "tts_empty") };
        }
        const mime = obj.contentType || obj.content_type
          || (obj.data && obj.data.contentType) || "audio/mpeg";
        return { buf: b64ToBuf(audio), ct: mime };
      }
      if (obj.id && ["", "pending", "processing", "queued"].indexOf(
        String(obj.status || "").toLowerCase()) >= 0)
        return { pendingId: obj.id };
      return { error: this._providerErr(obj, r.status || 200) };
    }
    // Бинарный ответ (OpenAI/другие) — отдаём как есть
    const bytes = bytesOf(r.data);
    if (!bytes || !bytes.byteLength) return { error: LT(lang, "tts_empty") };
    return { buf: bytes, ct: ctRaw || "audio/mpeg" };
  },

  /* Кандидаты имени модели: как ввели + если без префикса у Polza-подобных,
     добавляем «google/» для gemini, «openai/» для tts/gpt/whisper. */
  _ttsModelCandidates(model, polza) {
    const list = [model];
    const m = String(model || "");
    if (!m.includes("/")) {
      if (/^(gemini|veo|lyria)/i.test(m)) list.push("google/" + m);
      if (/^(tts|gpt|whisper|dall)/i.test(m)) list.push("openai/" + m);
      if (/^(elevenlabs|text-to-speech)/i.test(m)) list.push("elevenlabs/" + m);
    }
    return Array.from(new Set(list)).filter(Boolean);
  },

  /* Аудио-результат из JSON (media API/data-url/url) → {buf, ct} | {error} */
  async _audioFromAny(data, lang) {
    const d = data || {};
    let audio = d.audio || d.b64_json;
    if (!audio && d.data) audio = d.data.audio || d.data.b64_json || d.data.b64;
    if (typeof audio === "string" && audio) {
      if (/^data:audio\//i.test(audio)) {
        const m = audio.match(/^data:(audio\/[\w.+-]+);base64,(.*)$/i);
        return m ? { buf: b64ToBuf(m[2]), ct: m[1] } : { error: LT(lang, "tts_empty") };
      }
      const mime = d.contentType || d.content_type
        || (d.data && d.data.contentType) || "audio/mpeg";
      return { buf: b64ToBuf(audio), ct: mime };
    }
    const url = d.url || (d.data && d.data.url)
      || (Array.isArray(d.data) && d.data[0] && d.data[0].url);
    if (typeof url === "string" && url) {
      try {
        const dl = await Http.request(url, { responseType: "arraybuffer", timeoutMs: 120000 });
        if (!(dl.status >= 200 && dl.status < 300))
          return { error: "HTTP " + dl.status };
        const ct = String(hdr(dl.headers, "content-type") || "audio/mpeg").split(";")[0];
        const bytes = typeof dl.data === "string" ? b64ToBuf(dl.data) : new Uint8Array(dl.data);
        return { buf: bytes, ct: ct.startsWith("application/") ? "audio/mpeg" : ct };
      } catch (e) { return { error: String((e && e.message) || e) }; }
    }
    return { error: LT(lang, "tts_empty") };
  },

  /* Кандидаты URL для /audio/speech: база может быть с /v1, с /api,
     без версии (тогда сперва /v1, потом /api/v1, потом как есть). */
  _speechUrls(base) {
    const b = String(base || "").replace(/\/+$/, "");
    const urls = [];
    const add = (u) => { if (u && urls.indexOf(u) < 0) urls.push(u); };
    if (/\/v\d+$/i.test(b)) {
      add(b + "/audio/speech");
    } else if (/\/api$/i.test(b)) {
      add(b + "/v1/audio/speech");
      add(b + "/audio/speech");
    } else {
      add(b + "/v1/audio/speech");
      add(b + "/api/v1/audio/speech");
      add(b + "/audio/speech");
    }
    return urls;
  },

  /* Голоса: голос пользователя → дефолт семейства → без голоса (если провайдер
     позволяет). OpenAI-семейство: alloy, ElevenLabs: Rachel, Gemini: alloy
     (Polza сам приводит голос к дефолту семейства), остальные — alloy. */
  _ttsVoiceCandidates(userVoice, model) {
    const m = String(model || "").toLowerCase();
    let fam = "alloy";
    if (/eleven/i.test(m)) fam = "Rachel";
    else if (/minimax|speech-2/i.test(m)) fam = "Wise_Woman";
    else if (/deepgram|aura/i.test(m)) fam = "aura-asteria-en";
    const out = [];
    const uv = String(userVoice || "").trim();
    for (const v of [uv, fam, ""]) if (out.indexOf(v) < 0) out.push(v);
    return out;
  },

  /* Список TTS-моделей провайдера: GET {base}/models → фильтр по имени.
     Помогает выбрать модель у любого OpenAI-совместимого провайдера. */
  async rTtsModels(ctx) {
    const lang = ctx.lang;
    const s = await this.getSettings();
    const base = String((s.tts.base_url || s.llm.base_url) || "").trim();
    if (!base) return this._json(400, { error: LT(lang, "tts_no_endpoint") });
    const key = String((s.tts.api_key || s.llm.api_key) || "").trim();
    const headers = {};
    if (key) headers["Authorization"] = AUTH_PREFIX + key;
    const b = base.replace(/\/+$/, "");
    const urls = [];
    if (/\/v\d+$/i.test(b)) urls.push(b + "/models", b.replace(/\/v\d+$/i, "") + "/models");
    else if (/\/api$/i.test(b)) urls.push(b + "/v1/models", b + "/models");
    else urls.push(b + "/v1/models", b + "/api/v1/models", b + "/models");
    const isTts = (id) => /(tts|text-to-speech|speech|voice|audio|eleven|minimax|aura|mai-voice|kokoro)/i.test(id)
      && !/(whisper|transcrib|stt|realtime|image|embed|rerank|moderation|video)/i.test(id);
    let lastErr = "";
    let total = 0;
    for (const url of Array.from(new Set(urls))) {
      let r;
      try { r = await Http.request(url, { headers, timeoutMs: 15000 }); }
      catch (e) { lastErr = netErrText(e); continue; }
      if (!(r.status >= 200 && r.status < 300)) {
        lastErr = this._providerErr(r.data, r.status);
        continue;
      }
      const d = r.data || {};
      const arr = Array.isArray(d) ? d
        : Array.isArray(d.data) ? d.data
        : Array.isArray(d.models) ? d.models : [];
      const ids = [];
      for (const it of arr) {
        const id = typeof it === "string" ? it : (it && (it.id || it.name || it.model)) || "";
        if (id) ids.push(String(id));
      }
      total = ids.length;
      const score = (id) => {
        let s = 0;
        if (/flash-lite/i.test(id)) s += 5;
        if (/(^|\/)tts-1($|-)/i.test(id)) s += 4;
        if (/turbo|mini|flash/i.test(id)) s += 3;
        if (/hd|eleven-v4|multilingual|speech-2\.8-hd/i.test(id)) s -= 2;
        return s;
      };
      const tts = Array.from(new Set(ids.filter(isTts)))
        .sort((a, b) => score(b) - score(a) || a.localeCompare(b));
      if (tts.length) return { models: tts, total, endpoint: url };
      lastErr = lastErr || "в списке моделей нет TTS (" + total + ")";
    }
    return { models: [], total, error: lastErr || LT(lang, "tts_empty") };
  },

  /* TTS с автоопределением эндпоинта, модели, голоса и формата ответа:
       1) /audio/speech по кандидатам URL (база с/без /v1) × модели (с авто-
          префиксом google/… для gemini, openai/… для tts/gpt/whisper,
          elevenlabs/…) × голоса (заданный → дефолт семейства → без голоса);
          503/429/502 — одна короткая повторная попытка, затем модель считается
          недоступной и её media-вариант пропускается (не тормозим UI);
          ответ: бинарное аудио, JSON {audio}, {b64_json}, url, data-URL,
          pending-id → опрос статуса;
       2) Media API {v1}/media {model,input:{text,voice}} → опрос → аудио;
       3) если всё упало — 502 с реальными текстами ошибок и подсказкой. */
  async rTts(ctx) {
    const lang = ctx.lang;
    const s = await this.getSettings();
    const base = String((s.tts.base_url || s.llm.base_url) || "").trim();
    if (!base) return this._json(400, { error: LT(lang, "tts_no_endpoint") });
    const key = String((s.tts.api_key || s.llm.api_key) || "").trim();
    const headers = { "Content-Type": "application/json" };
    if (key) headers["Authorization"] = AUTH_PREFIX + key;
    const text = ctx.body.text || "";
    const v1 = this._apiV1(base);
    const models = this._ttsModelCandidates(String(s.tts.model || "tts-1").trim());
    const speechUrls = this._speechUrls(base);
    const cfg = { api_key: key, base_url: base };
    const errors = [];
    const down = new Set();
    const deadline = Date.now() + 45000;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

    const postRaw = async (url, payload) => {
      try {
        return await Http.request(url, {
          method: "POST", headers,
          body: JSON.stringify(payload),
          responseType: "arraybuffer",
          timeoutMs: 25000,
        });
      } catch (e) {
        return { error: netErrText(e) };
      }
    };

    /* Одна попытка POST: при 503/502/429/504 повторяем один раз чуть позже */
    const post = async (url, payload) => {
      let r = await postRaw(url, payload);
      if (r.error === undefined && [429, 502, 503, 504].includes(r.status)
          && Date.now() + 3500 < deadline) {
        await sleep(1800);
        r = await postRaw(url, payload);
      }
      return r;
    };

    for (const speechUrl of speechUrls) {
      let endpointDead = false;
      for (const model of models) {
        if (down.has(model) || Date.now() > deadline) continue;
        for (const voice of this._ttsVoiceCandidates(s.tts.voice, model)) {
          if (Date.now() > deadline) break;
          const payload = { model, input: text };
          if (voice) payload.voice = voice;
          const label = "audio/speech[" + model + (voice ? "/" + voice : "") + "]";
          const r = await post(speechUrl, payload);
          if (r.error !== undefined) { errors.push(label + ": " + r.error); continue; }
          if (!(r.status >= 200 && r.status < 300)) {
            const errText = this._providerErr(this._decodeJsonBody(r), r.status);
            errors.push(label + ": " + errText);
            const low = errText.toLowerCase();
            if (r.status === 404 || r.status === 405) {
              // эндпоинта нет на этом URL — пробуем следующий кандидат
              endpointDead = true; break;
            }
            if (r.status === 503) { down.add(model); break; }
            if (voice && /voice|голос/.test(low)) continue; // пробуем другой голос
            if (/model|not found|unknown|invalid|модел/.test(low)) break; // другая модель
            continue;
          }
          let a = this._audioFromResponse(r, lang);
          if (a.pendingId) {
            const p = await this._pollAudio(cfg, base, a.pendingId, lang);
            if (p.error) { errors.push(label + " poll: " + p.error); a = { error: p.error }; }
            else a = await this._audioFromAny(
              { b64_json: p.b64, url: p.url, contentType: p.mime }, lang);
          }
          if (a.error) { errors.push(label + ": " + a.error); continue; }
          return new Response(a.buf, {
            status: 200, headers: { "Content-Type": a.ct || "audio/mpeg" },
          });
        }
        if (endpointDead) break;
      }
      if (!endpointDead) break; // рабочий эндпоинт найден — дальше не ищем
    }

    // Media API: только для моделей, которые не отвалились с 503
    for (const model of models) {
      if (down.has(model) || Date.now() > deadline) continue;
      for (const voice of this._ttsVoiceCandidates(s.tts.voice, model)) {
        if (Date.now() > deadline) break;
        const input = { text };
        if (voice) input.voice = voice;
        const label = "media[" + model + (voice ? "/" + voice : "") + "]";
        let r;
        try {
          r = await Http.request(v1 + "/media", {
            method: "POST", headers,
            body: JSON.stringify({ model, input }),
            timeoutMs: 25000,
          });
        } catch (e) { errors.push(label + ": " + netErrText(e)); continue; }
        if (!(r.status >= 200 && r.status < 300)) {
          const errText = this._providerErr(r.data, r.status);
          errors.push(label + ": " + errText);
          const low = errText.toLowerCase();
          if (voice && /voice|голос/.test(low)) continue;
          if (/model|not found|unknown|invalid|модел/.test(low)) break;
          continue;
        }
        const d = r.data || {};
        const st = String(d.status || "").toLowerCase();
        let audioData = null;
        if (st === "completed" || st === "succeeded" || st === "success"
            || typeof d.audio === "string" || typeof d.b64_json === "string"
            || typeof d.url === "string") {
          audioData = d;
        } else if (d.id) {
          const p = await this._pollAudio(cfg, base, d.id, lang);
          if (p.error) { errors.push(label + " poll: " + p.error); continue; }
          audioData = { b64_json: p.b64, url: p.url, contentType: p.mime };
        }
        if (!audioData) continue;
        const a = await this._audioFromAny(audioData, lang);
        if (a.error) { errors.push(label + ": " + a.error); continue; }
        return new Response(a.buf, {
          status: 200, headers: { "Content-Type": a.ct || "audio/mpeg" },
        });
      }
    }

    let msg = errors.slice(0, 4).join(" | ") || LT(lang, "tts_empty");
    if (errors.length && errors.every((e) => /HTTP 503|недоступен|unavailable/i.test(e)))
      msg = LT(lang, "tts_503") + " " + msg;
    return this._json(502, { error: "TTS: " + msg });
  },

  async rStt(ctx) {
    const lang = ctx.lang;
    const s = await this.getSettings();
    const base = String((s.stt.base_url || s.llm.base_url) || "").trim();
    if (!base) return this._json(400, { error: LT(lang, "stt_no_endpoint") });
    const model = String((s.stt.model || "")).trim();
    if (!model) return this._json(400, { error: LT(lang, "stt_no_model") });
    const audioUrl = String(ctx.body.audio || "");
    const m = audioUrl.match(/^data:(audio\/[\w.+-]+)?(?:;[^,]*)?;base64,(.+)$/);
    if (!m) return this._json(400, { error: LT(lang, "bad_audio") });
    let bytes;
    try { bytes = b64ToBuf(m[2]); }
    catch (e) { return this._json(400, { error: LT(lang, "bad_audio") }); }
    const mime = m[1] || "audio/webm";
    const ext = mime.indexOf("wav") >= 0 ? "wav" : mime.indexOf("mp4") >= 0 || mime.indexOf("m4a") >= 0
      ? "m4a" : mime.indexOf("ogg") >= 0 ? "ogg" : mime.indexOf("mpeg") >= 0 ? "mp3" : "webm";
    const fd = new FormData();
    fd.append("model", model);
    fd.append("file", new Blob([bytes], { type: mime }), "audio." + ext);
    const uiLang = String(ctx.body.lang || Lang.cur || "ru");
    if (uiLang === "ru" || uiLang === "en") fd.append("language", uiLang);
    const headers = {};
    const key = String((s.stt.api_key || s.llm.api_key) || "").trim();
    if (key) headers["Authorization"] = AUTH_PREFIX + key;
    let resp;
    try {
      resp = await fetch(base.replace(/\/+$/, "") + "/audio/transcriptions", {
        method: "POST", headers, body: fd,
      });
    } catch (e) {
      return this._json(502, { error: "STT: " + netErrText(e) });
    }
    if (!resp.ok) {
      let detail;
      try { detail = httpErrText(resp.status, await resp.json()); }
      catch (e) { detail = "HTTP " + resp.status; }
      return this._json(502, { error: LT(lang, "stt_failed", { err: detail }) });
    }
    let data = {};
    try { data = await resp.json(); } catch (e) {}
    const text = String(data.text || data.transcription || data.result || "").trim();
    if (!text) return this._json(502, { error: LT(lang, "stt_empty") });
    return { text };
  },

  /* ── Загрузка картинки: в автономном режиме храним data-URL прямо в
     сообщении, поэтому валидируем и возвращаем как есть ── */

  async rUpload(ctx) {
    const lang = ctx.lang;
    const dataUrl = String(ctx.body.data || "");
    const m = dataUrl.match(/^data:image\/[\w.+-]+;base64,(.+)$/);
    if (!m) return this._json(400, { error: LT(lang, "bad_data_url") });
    try { atob(m[1].slice(0, 64)); }
    catch (e) { return this._json(400, { error: LT(lang, "bad_base64") }); }
    if (m[1].length * 0.75 > 12 * 1024 * 1024)
      return this._json(400, { error: LT(lang, "too_big_image") });
    return { image_url: dataUrl };
  },
};