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
    this.$("set-tts-voice").value = s.tts.voice || "alloy";

    // ПИН-блок
    const hasPin = App.state.has_pin;
    this.$("pin-current-block").classList.toggle("hidden", !hasPin);
    this.$("btn-pin-remove").classList.toggle("hidden", !hasPin);
    this.$("set-pin-new").value = "";
    this.$("set-pin-confirm").value = "";
    this.$("set-pin-current").value = "";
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
        voice: this.$("set-tts-voice").value.trim() || "alloy",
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

  async savePin() {
    const cur = this.$("set-pin-current").value;
    const np = this.$("set-pin-new").value;
    const cf = this.$("set-pin-confirm").value;
    if (!/^\d{3,8}$/.test(np)) {
      toast(t("pin.range"));
      return;
    }
    if (np !== cf) {
      toast(t("pin.mismatch"));
      return;
    }
    try {
      const r = await API.post("/api/pin/set", { pin: np, current: cur || null });
      if (r.ok) {
        App.state.has_pin = true;
        App.state.pin_len = np.length;
        toast(t("pin.saved"));
        this.load();
      } else {
        toast(r.message || t("pin.fail"));
      }
    } catch (e) {
      toast(e.message);
    }
  },

  async removePin() {
    const cur = this.$("set-pin-current").value;
    if (!cur) {
      toast(t("pin.need_current"));
      return;
    }
    try {
      const r = await API.post("/api/pin/remove", { current: cur });
      if (r.ok) {
        App.state.has_pin = false;
        App.state.pin_len = null;
        toast(t("pin.removed"));
        this.load();
      } else {
        toast(r.message || t("pin.fail"));
      }
    } catch (e) {
      toast(e.message);
    }
  },
};
