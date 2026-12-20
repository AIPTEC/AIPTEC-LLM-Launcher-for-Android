/* Настройки: форма, проверка соединения, ПИН, инструменты */
"use strict";

const Settings = {
  data: null,

  $(id) { return document.getElementById(id); },

  async load() {
    this.data = await API.get("/api/settings");
    const s = this.data;
    document.querySelectorAll('input[name="theme"]').forEach((r) => {
      r.checked = (r.value === (s.theme || "system"));
    });
    let langSaved = "auto";
    try { langSaved = localStorage.getItem("llm_lang") || "auto"; } catch (e) {}
    const langSel = document.getElementById("set-lang");
    if (langSel) langSel.value = langSaved;
    const showIntro = this.$("set-show-intro");
    if (showIntro) showIntro.checked = !s.hide_intro;
    this.$("set-base-url").value = s.llm.base_url || "";
    this.$("set-api-key").value = s.llm.api_key || "";
    this.$("set-model").value = s.llm.model || "";
    this.$("set-max-context").value = s.llm.max_context || 8192;
    this.$("set-character").value = s.llm.character || "default";
    this.$("set-system-prompt").value = s.llm.system_prompt || "";
    const temp = s.llm.temperature;
    this.$("set-temperature").value =
      (temp === null || temp === undefined || temp === "") ? "" : temp;
    this.$("set-reply-lang").value = s.llm.reply_lang || "auto";
    this.$("set-name").value = s.profile.name || "";
    this.$("set-occupation").value = s.profile.occupation || "";
    this.$("set-threshold").value = s.summarization.threshold ?? 0.5;

    this.$("set-igen-enabled").checked = s.tools.image_gen.enabled !== false;
    this.$("set-igen-base").value = s.tools.image_gen.base_url || "";
    this.$("set-igen-key").value = s.tools.image_gen.api_key || "";
    this.$("set-igen-model").value = s.tools.image_gen.model || "";

    this.$("set-iedit-enabled").checked = s.tools.image_edit.enabled !== false;
    this.$("set-iedit-base").value = s.tools.image_edit.base_url || "";
    this.$("set-iedit-key").value = s.tools.image_edit.api_key || "";
    this.$("set-iedit-model").value = s.tools.image_edit.model || "";

    this.$("set-search-enabled").checked = s.tools.web_search.enabled !== false;
    this.$("set-search-provider").value = s.tools.web_search.provider || "ddg";
    this.$("set-searxng-url").value = s.tools.web_search.searxng_url || "";
    this.$("set-brave-key").value = s.tools.web_search.brave_key || "";
    this.updateProviderFields();

    this.$("set-tts-engine").value = s.tts.engine || "api";
    this.$("set-tts-model").value = s.tts.model || "tts-1";
    this.$("set-tts-voice").value = s.tts.voice || "";
    this.$("set-tts-base").value = s.tts.base_url || "";
    this.$("set-tts-key").value = s.tts.api_key || "";
    const stt = s.stt || {};
    this.$("set-stt-model").value = stt.model || "";
    this.$("set-stt-base").value = stt.base_url || "";
    this.$("set-stt-key").value = stt.api_key || "";

    // ПИН-блок: экранная клавиатура, старт с текущего ПИН (если он задан)
    this.pinReset();
    if (typeof Voice !== "undefined") Voice.refresh();
  },

  updateProviderFields() {
    const p = this.$("set-search-provider").value;
    this.$("lbl-searxng").classList.toggle("hidden", p !== "searxng");
    this.$("lbl-brave").classList.toggle("hidden", p !== "brave");
  },

  collect() {
    return {
      theme: document.querySelector('input[name="theme"]:checked')?.value || "system",
      hide_intro: this.$("set-show-intro") ? !this.$("set-show-intro").checked : undefined,
      llm: {
        base_url: this.$("set-base-url").value.trim(),
        api_key: this.$("set-api-key").value.trim(),
        model: this.$("set-model").value.trim(),
        max_context: Math.min(32768, Math.max(1024,
          parseInt(this.$("set-max-context").value, 10) || 8192)),
        character: this.$("set-character").value || "default",
        system_prompt: this.$("set-system-prompt").value,
        temperature: (() => {
          const raw = this.$("set-temperature").value.trim();
          const f = parseFloat(raw);
          return (raw !== "" && isFinite(f)) ? Math.max(0, Math.min(2, f)) : null;
        })(),
        reply_lang: this.$("set-reply-lang").value || "auto",
      },
      profile: {
        name: this.$("set-name").value.trim(),
        occupation: this.$("set-occupation").value.trim(),
      },
      summarization: {
        threshold: parseFloat(this.$("set-threshold").value) || 0.5,
      },
      tools: {
        image_gen: {
          enabled: this.$("set-igen-enabled").checked,
          base_url: this.$("set-igen-base").value.trim(),
          api_key: this.$("set-igen-key").value.trim(),
          model: this.$("set-igen-model").value.trim(),
        },
        image_edit: {
          enabled: this.$("set-iedit-enabled").checked,
          base_url: this.$("set-iedit-base").value.trim(),
          api_key: this.$("set-iedit-key").value.trim(),
          model: this.$("set-iedit-model").value.trim(),
        },
        web_search: {
          enabled: this.$("set-search-enabled").checked,
          provider: this.$("set-search-provider").value,
          searxng_url: this.$("set-searxng-url").value.trim(),
          brave_key: this.$("set-brave-key").value.trim(),
        },
      },
      tts: {
        engine: this.$("set-tts-engine").value,
        model: this.$("set-tts-model").value.trim() || "tts-1",
        voice: this.$("set-tts-voice").value.trim(),
        base_url: this.$("set-tts-base").value.trim(),
        api_key: this.$("set-tts-key").value.trim(),
      },
      stt: {
        model: this.$("set-stt-model").value.trim(),
        base_url: this.$("set-stt-base").value.trim(),
        api_key: this.$("set-stt-key").value.trim(),
      },
    };
  },

  async save() {
    try {
      const merged = await API.post("/api/settings", this.collect());
      this.data = merged;
      App.state.theme = merged.theme;
      App.applyTheme(merged.theme);
      App.updateModelBadge();
      if (typeof Voice !== "undefined") Voice.refresh();
      const el = this.$("settings-saved");
      el.textContent = t("settings.saved");
      el.className = "check-result ok";
      setTimeout(() => { el.textContent = ""; }, 2500);
    } catch (e) {
      toast(t("settings.save_fail", { err: e.message }));
    }
  },

  async checkLlm() {
    const el = this.$("llm-check-result");
    el.textContent = t("settings.checking");
    el.className = "check-result";
    try {
      // сначала сохраняем, чтобы проверялись текущие поля
      await API.post("/api/settings", this.collect());
      const r = await API.get("/api/llm/check");
      el.textContent = r.ok ? "✓ " + r.detail : "✗ " + r.detail;
      el.className = "check-result " + (r.ok ? "ok" : "err");
    } catch (e) {
      el.textContent = "✗ " + e.message;
      el.className = "check-result err";
    }
  },

  /* Спрашиваем у провайдера /models и подставляем TTS-модели подсказками */
  async checkTtsModels() {
    const el = this.$("tts-models-result");
    const dl = this.$("tts-models-list");
    el.textContent = t("settings.checking");
    el.className = "check-result";
    try {
      await API.post("/api/settings", this.collect());
      const r = await API.get("/api/tts/models");
      if (r.models && r.models.length) {
        dl.innerHTML = r.models.map((m) => '<option value="' + escapeHtml(m) + '"></option>').join("");
        el.textContent = "✓ " + t("settings.tts_found", { n: r.models.length, all: r.total || r.models.length })
          + " " + r.models.slice(0, 8).join(", ") + (r.models.length > 8 ? "…" : "");
        el.className = "check-result ok";
        const cur = this.$("set-tts-model").value.trim();
        if (!cur || cur === "tts-1") this.$("set-tts-model").value = r.models[0];
      } else {
        dl.innerHTML = "";
        el.textContent = "✗ " + (r.error ? t("settings.tts_probe_fail", { err: r.error }) : t("settings.tts_not_found"));
        el.className = "check-result err";
      }
    } catch (e) {
      el.textContent = "✗ " + e.message;
      el.className = "check-result err";
    }
  },

  async checkTools() {
    const el = this.$("tools-check-result");
    el.textContent = t("settings.checking");
    el.className = "check-result";
    try {
      await API.post("/api/settings", this.collect());
      const r = await API.get("/api/tools/check");
      const names = { image_gen: t("tool.igen_short"),
        image_edit: t("tool.iedit_short"), web_search: t("tool.search_short") };
      el.innerHTML = Object.entries(r).map(([k, v]) =>
        '<div class="check-line ' + (v.ok ? "ok" : "err") + '">' +
        (v.ok ? "✓ " : "✗ ") + names[k] + " — " + escapeHtml(v.detail) + "</div>"
      ).join("");
      el.className = "check-result";
    } catch (e) {
      el.textContent = "✗ " + e.message;
      el.className = "check-result err";
    }
  },

  /* ── ПИН-код на экранной клавиатуре (как на экране входа) ──
     Шаги: текущий ПИН (если задан) → новый ПИН → повтор → сохранение.
     Длина 4–8 цифр, поэтому подтверждение — кнопка «Далее/Сохранить». */
  pinState: { step: "new", pin: "", draft: "", current: "" },

  initPinPad() {
    const pad = this.$("set-pin-keypad");
    if (!pad) return;
    pad.querySelectorAll("button[data-pin]").forEach((b) => {
      b.addEventListener("click", () => this.pinKey(b.dataset.pin));
    });
    this.$("btn-pin-save").addEventListener("click", () => this.pinNext());
    this.$("btn-pin-remove").addEventListener("click", () => this.pinRemoveSubmit());
    // Физическая клавиатура (ПК-браузер), пока открыты настройки
    document.addEventListener("keydown", (e) => {
      const view = this.$("view-settings");
      if (!view || view.classList.contains("hidden")) return;
      const a = document.activeElement;
      if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^[0-9]$/.test(e.key)) { this.pinKey(e.key); e.preventDefault(); }
      else if (e.key === "Backspace") { this.pinKey("back"); e.preventDefault(); }
      else if (e.key === "Enter") { this.pinNext(); e.preventDefault(); }
    });
  },

  pinReset() {
    const hasPin = !!(typeof App !== "undefined" && App.state && App.state.has_pin);
    this.pinState = { step: hasPin ? "current" : "new", pin: "", draft: "", current: "" };
    const err = this.$("set-pin-error");
    if (err) err.textContent = "";
    this.pinRender();
  },

  pinKey(k) {
    const st = this.pinState;
    if (k === "back") {
      st.pin = st.pin.slice(0, -1);
    } else if (/^[0-9]$/.test(k) && st.pin.length < 8) {
      st.pin += k;
      this.$("set-pin-error").textContent = "";
    } else {
      return;
    }
    this.pinRender();
  },

  pinRender() {
    const st = this.pinState;
    const hasPin = !!(typeof App !== "undefined" && App.state && App.state.has_pin);
    const hints = {
      current: t("pin.step_current"),
      new: t("pin.step_new"),
      confirm: t("pin.step_confirm"),
    };
    this.$("set-pin-hint").textContent = hints[st.step] || "";
    const save = this.$("btn-pin-save");
    save.textContent = st.step === "confirm" ? t("pin.save") : t("pin.next");
    save.disabled = st.pin.length < 4;
    const rm = this.$("btn-pin-remove");
    rm.classList.toggle("hidden", !(hasPin && st.step === "current"));
    rm.disabled = st.pin.length < 4;
    const box = this.$("set-pin-dots");
    box.innerHTML = "";
    const count = Math.max(4, st.pin.length);
    for (let i = 0; i < count; i++) {
      const d = document.createElement("div");
      d.className = "dot" + (i < st.pin.length ? " filled" : "");
      box.appendChild(d);
    }
  },

  async pinNext() {
    const st = this.pinState;
    const err = this.$("set-pin-error");
    if (st.pin.length < 4 || st.pin.length > 8) {
      err.textContent = t("pin.range");
      return;
    }
    if (st.step === "current") {
      try {
        const r = await API.post("/api/pin/verify", { pin: st.pin });
        if (!r.ok) {
          err.textContent = t("pin.wrong_current");
          st.pin = "";
          this.pinRender();
          return;
        }
      } catch (e) {
        err.textContent = e.message;
        return;
      }
      st.current = st.pin;
      st.pin = "";
      st.step = "new";
      err.textContent = "";
      this.pinRender();
      return;
    }
    if (st.step === "new") {
      st.draft = st.pin;
      st.pin = "";
      st.step = "confirm";
      err.textContent = "";
      this.pinRender();
      return;
    }
    if (st.pin !== st.draft) {
      err.textContent = t("pin.mismatch");
      st.pin = "";
      st.draft = "";
      st.step = "new";
      this.pinRender();
      return;
    }
    try {
      const r = await API.post("/api/pin/set", { pin: st.pin, current: st.current || null });
      if (r.ok) {
        App.state.has_pin = true;
        App.state.pin_len = st.pin.length;
        toast(t("pin.saved"));
        await this.load();
        this.pinReset();
      } else {
        err.textContent = r.message || t("pin.fail");
      }
    } catch (e) {
      err.textContent = e.message;
    }
  },

  async pinRemoveSubmit() {
    const st = this.pinState;
    const err = this.$("set-pin-error");
    if (st.step !== "current" || st.pin.length < 4) return;
    try {
      const r = await API.post("/api/pin/remove", { current: st.pin });
      if (r.ok) {
        App.state.has_pin = false;
        App.state.pin_len = null;
        toast(t("pin.removed"));
        await this.load();
        this.pinReset();
      } else {
        err.textContent = r.message || t("pin.fail");
      }
    } catch (e) {
      err.textContent = e.message;
    }
  },
};
