/* Приложение: состояние, навигация, диалоги, поиск, архив, память */
"use strict";

const App = {
  state: { has_pin: false, theme: "system", fts: true },
  dialogs: [],
  _searchTimer: null,

  $(id) { return document.getElementById(id); },

  /* ── Видимая область и экранная клавиатура ──
     Высота #app следует за visualViewport (--vvh/--vvt): когда видимая область
     сжимается, приложение сжимается вместе с ней, а не уезжает под клавиатуру.
     В APK клавиатуру дополнительно сообщает нативный слой (window.__kbNative,
     высота в CSS-px) и сам ужимает WebView — берём максимум из двух сигналов. */
  vpState: { nativeKb: 0 },

  initViewport() {
    window.__kbNative = (px) => {
      this.vpState.nativeKb = Math.max(0, Number(px) || 0);
      this.applyViewport();
    };
    const onVV = () => this.applyViewport();
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", onVV);
      window.visualViewport.addEventListener("scroll", onVV);
    }
    window.addEventListener("resize", onVV);
    window.addEventListener("orientationchange", () => setTimeout(onVV, 150));
    this.applyViewport();
  },

  applyViewport() {
    const root = document.documentElement;
    const vv = window.visualViewport;
    const ih = window.innerHeight;
    const vh = vv ? vv.height : ih;
    const vtop = vv ? Math.max(0, vv.offsetTop) : 0;
    root.style.setProperty("--vvh", Math.round(vh) + "px");
    root.style.setProperty("--vvt", Math.round(vtop) + "px");
    const shrink = Math.max(0, Math.round(ih - vh));
    const kb = Math.max(this.vpState.nativeKb, shrink);
    const open = kb > 80;
    const wasOpen = root.classList.contains("kb-open");
    if (open !== wasOpen) {
      root.classList.toggle("kb-open", open);
      if (open) this._onKbOpen();
    }
    // С открытой клавиатурой полю ввода можно расти до ~45% видимой высоты
    const maxH = open ? Math.max(130, Math.round(vh * 0.45)) : 200;
    root.style.setProperty("--input-max", maxH + "px");
    this.growInput();
  },

  growInput() {
    const input = this.$("input");
    if (!input || !input.offsetParent) return; // скрыто (лок-экран, другой вид)
    if (!input.value) { input.style.height = ""; return; } // пустое — ровно min-height
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue("--input-max");
    const maxH = parseInt(raw, 10) || 200;
    input.style.height = "auto";
    input.style.height = Math.min(input.scrollHeight + 2, maxH) + "px";
  },

  /* ── Вложения сообщения ── */
  attachments: [],
  MAX_ATTACH: 3,

  renderAttachments() {
    const strip = this.$("attach-strip");
    if (!strip) return;
    strip.innerHTML = "";
    if (!this.attachments.length) {
      strip.classList.add("hidden");
      return;
    }
    strip.classList.remove("hidden");
    this.attachments.forEach((url, idx) => {
      const chip = document.createElement("div");
      chip.className = "attach-chip";
      const img = document.createElement("img");
      img.src = url;
      img.alt = t("attach.alt");
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "attach-remove";
      rm.title = t("attach.remove");
      rm.setAttribute("aria-label", t("attach.remove"));
      rm.innerHTML = icon("x", 12);
      rm.addEventListener("click", () => {
        this.attachments.splice(idx, 1);
        this.renderAttachments();
      });
      chip.appendChild(img);
      chip.appendChild(rm);
      strip.appendChild(chip);
    });
  },

  clearAttachments() {
    this.attachments = [];
    this.renderAttachments();
  },

  _onKbOpen() {
    // Переписка не улетает под клавиатуру: догоняем низ после ресайза
    const go = () => {
      if (typeof Chat !== "undefined" && typeof Chat.scrollToBottom === "function")
        Chat.scrollToBottom();
    };
    setTimeout(() => requestAnimationFrame(go), 60);
    setTimeout(go, 280);
  },

  async init() {
    fillIconSlots();
    this.bindEvents();
    Voice.init();
    if (window.__LLM_SETUP__) {
      this.showSetup();
      return;
    }
    // В автономном режиме (APK) сервер не нужен — native-server-block скрыт.
    let st;
    try {
      st = await API.get("/api/state");
    } catch (e) {
      document.body.innerHTML =
        '<p style="padding:30px;font-family:sans-serif">' +
        escapeHtml(t("err.server_down")) + "</p>";
      return;
    }
    if (!st || typeof st !== "object") {
      // сервер ответил чем-то не-JSON — не падаем, показываем понятную ошибку
      document.body.innerHTML =
        '<p style="padding:30px;font-family:sans-serif">' +
        escapeHtml(t("err.server_down")) + "</p>";
      return;
    }
    this.state = st;
    this.applyTheme(st.theme);
    this.$("btn-lock").classList.toggle("hidden", !st.has_pin);
    if (st.has_pin) {
      Lock.show();
    } else {
      await this.start();
    }
  },

  /* После разблокировки ПИН-кодом приложение надо запустить: App.init при
     установленном ПИН-коде останавливается на экране блокировки и start()
     не вызывает. Без этого не грузились диалоги и настройки — казалось,
     что «старые диалоги исчезли» (возвращались после снятия ПИН-кода). */
  _started: false,

  async onUnlock() {
    if (!this._started) await this.start();
  },

  /* Версия приложения из нативной сборки (BuildConfig.VERSION_NAME через
     JS-мост AiptecApp). В браузере/без моста остаётся значение из вёрстки. */
  applyVersion() {
    let v = "";
    try {
      if (window.AiptecApp && typeof window.AiptecApp.version === "function") {
        v = String(window.AiptecApp.version() || "").trim();
      }
    } catch (e) { v = ""; }
    if (!v) return;
    document.querySelectorAll(".app-version, .app-version-inline")
      .forEach((el) => { el.textContent = v; });
  },

  async start() {
    this.applyVersion();
    this._started = true;
    Lock.hide();
    await Promise.all([this.loadDialogs(), Settings.load().catch(() => {})]);
    this.showView("chat");
    this.updateModelBadge();
    // Первый запуск: остаёмся на главном экране и показываем краткую
    // инструкцию (пока пользователь её не скрыл галочкой).
    if (!Settings.data || !Settings.data.hide_intro) this.showIntro();
  },

  /* ── APK: подключение к серверу на компьютере ── */

  showSetup() {
    document.getElementById("setup-screen").classList.remove("hidden");
    const inp = this.$("setup-url");
    let saved = "";
    try { saved = localStorage.getItem("llm_server_url") || ""; } catch (e) {}
    inp.value = saved;
    inp.focus();
  },

  async connectServer() {
    const inp = this.$("setup-url");
    const err = this.$("setup-error");
    err.textContent = "";
    let raw = inp.value.trim();
    if (!raw) { err.textContent = t("setup.bad_url"); return; }
    if (!/^https?:\/\//i.test(raw)) raw = "http://" + raw;
    let origin;
    try { origin = new URL(raw).origin; } catch (e) {
      err.textContent = t("setup.bad_url"); return;
    }
    const btn = this.$("setup-connect");
    btn.disabled = true;
    btn.textContent = t("setup.checking");
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const r = await fetch(origin + "/api/state", { signal: ctrl.signal });
      clearTimeout(timer);
      if (!r.ok) throw new Error("HTTP " + r.status);
      try { localStorage.setItem("llm_server_url", origin); } catch (e) {}
      location.replace(origin + "/?native=1");
    } catch (e) {
      btn.disabled = false;
      btn.textContent = t("setup.connect");
      err.textContent = t("setup.fail", { err: e.message });
    }
  },

  /* ── Тема ── */

  applyTheme(theme) {
    const root = document.documentElement;
    const set = (t) => { root.dataset.theme = t; };
    if (theme === "system") {
      const mql = window.matchMedia("(prefers-color-scheme: dark)");
      set(mql.matches ? "dark" : "light");
      mql.addEventListener("change", (e) => {
        const cur = (this.state && this.state.theme) || "system";
        if (cur === "system") set(e.matches ? "dark" : "light");
      });
    } else {
      set(theme);
    }
  },

  updateModelBadge() {
    const el = this.$("chat-model");
    const model = Settings.data && Settings.data.llm.model;
    const base = Settings.data && Settings.data.llm.base_url;
    el.textContent = model ? model : t("badge.not_configured");
    el.title = base || "";
  },

  /* ── Виды ── */

  showView(name) {
    ["chat", "settings", "memory", "archive", "search", "about"].forEach((v) => {
      this.$("view-" + v).classList.toggle("hidden", v !== name);
    });
    this.$("sidebar").classList.remove("open");
    if (name === "settings") Settings.load().catch((e) => toast(e.message));
    if (name === "memory") Memory.load();
    if (name === "archive") this.loadArchive();
    if (name === "chat" && Chat.currentId) Chat.reload();
  },

  /* ── Краткая инструкция (первый запуск / кнопка в меню) ── */

  showIntro() {
    const cb = this.$("intro-hide-cb");
    if (cb) cb.checked = false;
    this.$("intro-modal").classList.remove("hidden");
  },

  closeIntro() {
    this.$("intro-modal").classList.add("hidden");
    const cb = this.$("intro-hide-cb");
    if (cb && cb.checked) {
      // Галочка «больше не показывать» — сохраняем отдельно в настройки
      API.post("/api/settings", { hide_intro: true }).then((m) => {
        if (m && Settings.data) Settings.data.hide_intro = true;
      }).catch(() => {});
    }
  },

  /* ── Сайдбар: список диалогов ── */

  async loadDialogs() {
    try {
      this.dialogs = await API.get("/api/dialogs");
    } catch (e) {
      return;
    }
    const list = this.$("dialog-list");
    list.innerHTML = "";
    if (!this.dialogs.length) {
      list.innerHTML = '<div class="msg-status" style="padding:12px">' +
        escapeHtml(t("dialogs.empty")) + "</div>";
      return;
    }
    for (const d of this.dialogs) {
      const item = document.createElement("div");
      item.className = "dialog-item";
      item.dataset.id = d.id;
      const title = d.title || t("new_chat");
      const preview = (d.last_msg || "").replace(/[#>*`]/g, "").slice(0, 60);
      item.innerHTML =
        '<div class="d-title">' + escapeHtml(title) + "</div>" +
        '<div class="d-preview">' + escapeHtml(preview) + "</div>" +
        '<div class="d-actions">' +
        '<button data-act="rename" title="' + escapeHtml(t("rename")) + '">' + icon("pencil", 14) + "</button>" +
        '<button data-act="archive" title="' + escapeHtml(t("archive")) + '">' + icon("archive", 14) + "</button>" +
        '<button data-act="delete" title="' + escapeHtml(t("delete")) + '">' + icon("trash", 14) + "</button>" +
        "</div>";
      item.addEventListener("click", (e) => {
        const btn = e.target.closest("button");
        if (btn) {
          e.stopPropagation();
          this.dialogAction(btn.dataset.act, d);
          return;
        }
        Chat.open(d.id);
      });
      list.appendChild(item);
    }
    this.markActiveDialog(Chat.currentId);
  },

  markActiveDialog(id) {
    document.querySelectorAll(".dialog-item").forEach((el) => {
      el.classList.toggle("active", String(el.dataset.id) === String(id));
    });
  },

  async dialogAction(act, d) {
    if (act === "rename") {
      const title = await modalPrompt(t("rename_prompt"), d.title);
      if (title === null) return;
      await API.patch(`/api/dialogs/${d.id}`, { title });
      if (Chat.currentId === d.id)
        this.$("chat-title").textContent = title || t("new_chat");
      this.loadDialogs();
    } else if (act === "archive") {
      await API.patch(`/api/dialogs/${d.id}`, { archived: true });
      toast(t("toast.archived"));
      if (Chat.currentId === d.id) Chat.newChat();
      this.loadDialogs();
    } else if (act === "delete") {
      const ok = await modalConfirm(t("confirm.delete_dialog", {
        title: d.title || t("new_chat"), count: d.msg_count || 0 }));
      if (!ok) return;
      await API.del(`/api/dialogs/${d.id}`);
      toast(t("toast.deleted"));
      if (Chat.currentId === d.id) Chat.newChat();
      this.loadDialogs();
    }
  },

  async loadArchive() {
    const list = await API.get("/api/dialogs?archived=1");
    const box = this.$("archive-list");
    box.innerHTML = "";
    if (!list.length) {
      box.innerHTML = '<div class="msg-status">' + escapeHtml(t("archive.empty")) + "</div>";
      return;
    }
    for (const d of list) {
      const item = document.createElement("div");
      item.className = "dialog-item";
      item.innerHTML =
        '<div class="d-title">' + escapeHtml(d.title || t("new_chat")) + "</div>" +
        '<div class="d-preview">' + fmtDate(d.updated_at) + " · " +
        (d.msg_count || 0) + " " + escapeHtml(t("count.msgs")) + "</div>" +
        '<div class="d-actions" style="display:flex">' +
        '<button data-act="unarchive" title="' + escapeHtml(t("unarchive")) + '">' + icon("corner-up-left", 14) + "</button>" +
        '<button data-act="delete" title="' + escapeHtml(t("delete")) + '">' + icon("trash", 14) + "</button>" +
        "</div>";
      item.addEventListener("click", async (e) => {
        const btn = e.target.closest("button");
        if (btn) {
          e.stopPropagation();
          if (btn.dataset.act === "unarchive") {
            await API.patch(`/api/dialogs/${d.id}`, { archived: false });
            toast(t("toast.unarchived"));
            this.loadArchive();
            this.loadDialogs();
          } else {
            const ok = await modalConfirm(t("confirm.delete_permanent"));
            if (!ok) return;
            await API.del(`/api/dialogs/${d.id}`);
            this.loadArchive();
            this.loadDialogs();
          }
          return;
        }
        Chat.open(d.id);
      });
      box.appendChild(item);
    }
  },

  /* ── Поиск ── */

  runSearch(q) {
    clearTimeout(this._searchTimer);
    if (!q || q.length < 2) {
      if (this.$("view-search").classList.contains("hidden") === false)
        this.showView("chat");
      return;
    }
    this._searchTimer = setTimeout(async () => {
      try {
        const r = await API.get("/api/search?q=" + encodeURIComponent(q));
        this.renderSearch(q, r);
        this.showView("search");
      } catch (e) {
        toast(t("search.error", { err: e.message }));
      }
    }, 350);
  },

  renderSearch(q, r) {
    const box = this.$("search-results");
    box.innerHTML = "";
    const mark = (s) => escapeHtml(s)
      .replace(/\[/g, "<b>").replace(/\]/g, "</b>");
    if (!r.dialogs.length && !r.messages.length) {
      box.innerHTML = '<div class="msg-status">' + escapeHtml(t("search.empty")) + "</div>";
      return;
    }
    if (r.dialogs.length) {
      const h = document.createElement("div");
      h.className = "msg-status";
      h.textContent = t("search.dialogs");
      box.appendChild(h);
      for (const d of r.dialogs) {
        const item = document.createElement("div");
        item.className = "search-hit-item";
        item.innerHTML = '<div class="s-title">' + escapeHtml(d.title || t("new_chat")) + "</div>";
        item.addEventListener("click", () => Chat.open(d.id));
        box.appendChild(item);
      }
    }
    if (r.messages.length) {
      const h = document.createElement("div");
      h.className = "msg-status";
      h.textContent = t("search.messages");
      box.appendChild(h);
      for (const m of r.messages) {
        const item = document.createElement("div");
        item.className = "search-hit-item";
        item.innerHTML =
          '<div class="s-title">' + escapeHtml(m.title || "") +
          " · " + (m.role === "user" ? t("role.you") : t("role.assistant")) +
          " · " + fmtDate(m.created_at) + "</div>" +
          '<div class="s-snip">' + mark(m.snip || "") + "</div>";
        item.addEventListener("click", () => Chat.open(m.dialog_id));
        box.appendChild(item);
      }
    }
  },

  /* ── События ── */

  bindEvents() {
    this.$("btn-new-chat").addEventListener("click", () => Chat.newChat());
    this.$("dialog-search").addEventListener("input",
      (e) => this.runSearch(e.target.value.trim()));

    document.querySelectorAll(".sidebar-footer [data-view]").forEach((b) => {
      b.addEventListener("click", () => this.showView(b.dataset.view));
    });
    this.$("btn-lock").addEventListener("click", () => Lock.show());
    this.$("btn-voice-call").addEventListener("click", () => {
      toast(t("call.soon"));
    });

    document.querySelectorAll(".btn-back").forEach((b) => {
      b.addEventListener("click", () => this.showView("chat"));
    });

    this.$("btn-sidebar").addEventListener("click", () => {
      this.$("sidebar").classList.toggle("open");
    });

    // Мобильный сайдбар: тап вне сайдбара закрывает его, свайп влево — тоже.
    const sidebarEl = this.$("sidebar");
    let swX = null, swY = null;
    sidebarEl.addEventListener("touchstart", (e) => {
      if (!sidebarEl.classList.contains("open") || e.touches.length !== 1) return;
      swX = e.touches[0].clientX;
      swY = e.touches[0].clientY;
    }, { passive: true });
    sidebarEl.addEventListener("touchend", (e) => {
      if (swX === null) return;
      const dx = e.changedTouches[0].clientX - swX;
      const dy = e.changedTouches[0].clientY - swY;
      if (dx < -60 && Math.abs(dy) < 100) sidebarEl.classList.remove("open");
      swX = swY = null;
    }, { passive: true });
    document.addEventListener("click", (e) => {
      if (!sidebarEl.classList.contains("open")) return;
      if (sidebarEl.contains(e.target)) return;
      const tg = this.$("btn-sidebar");
      if (tg && tg.contains(e.target)) return;
      sidebarEl.classList.remove("open");
    });

    // Инструкция: кнопка в меню + первый запуск
    this.$("btn-instructions").addEventListener("click", () => this.showIntro());
    this.$("intro-close").addEventListener("click", () => this.closeIntro());
    this.$("intro-setup").addEventListener("click", () => {
      this.closeIntro();
      this.showView("settings");
    });

    // Чат: шапка
    this.$("btn-rename").addEventListener("click", async () => {
      if (!Chat.currentId) return;
      const title = await modalPrompt(t("rename_prompt"),
        this.$("chat-title").textContent);
      if (title === null) return;
      await API.patch(`/api/dialogs/${Chat.currentId}`, { title });
      this.$("chat-title").textContent = title || t("new_chat");
      this.loadDialogs();
    });
    this.$("btn-archive").addEventListener("click", async () => {
      if (!Chat.currentId) return;
      const archived = Chat.dialog && Chat.dialog.archived;
      await API.patch(`/api/dialogs/${Chat.currentId}`, { archived: !archived });
      toast(archived ? t("toast.restored") : t("toast.archived"));
      Chat.newChat();
      this.loadDialogs();
    });
    this.$("btn-delete").addEventListener("click", async () => {
      if (!Chat.currentId) return;
      const d = this.dialogs.find((x) => x.id === Chat.currentId) || {};
      const ok = await modalConfirm(t("confirm.delete_named", {
        title: this.$("chat-title").textContent }));
      if (!ok) return;
      await API.del(`/api/dialogs/${Chat.currentId}`);
      toast(t("toast.deleted"));
      Chat.newChat();
      this.loadDialogs();
    });

    // Композер
    const input = this.$("input");
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (Chat.busy) Chat.stop();
        else Chat.send();
      }
    });
    input.addEventListener("input", () => this.growInput());
    this.$("btn-send").addEventListener("click", () => {
      if (Chat.busy) Chat.stop();
      else Chat.send();
    });

    // Клавиатура и видимая область
    this.initViewport();

    // Прикрепление изображений (до 3 к сообщению): миниатюры над композером,
    // в поле ввода ничего не вставляем — ссылки на картинки добавит Chat.send.
    const file = this.$("attach-file");
    this.$("btn-attach").addEventListener("click", () => file.click());
    file.addEventListener("change", async () => {
      const files = Array.from(file.files || []);
      file.value = "";
      for (const f of files) {
        if (this.attachments.length >= this.MAX_ATTACH) {
          toast(t("attach.limit", { n: this.MAX_ATTACH }));
          break;
        }
        if (f.size > 12 * 1024 * 1024) {
          toast(t("attach.too_big"));
          continue;
        }
        try {
          const dataUrl = await readAndCompress(f);
          const r = await API.post("/api/upload", { data: dataUrl });
          this.attachments.push(r.image_url);
          this.renderAttachments();
          toast(t("attach.ok"));
        } catch (e) {
          toast(t("attach.fail", { err: e.message }));
        }
      }
    });

    // Настройки: разделы-аккордеон (открыт один за раз)
    document.querySelectorAll(".settings-group").forEach((d) => {
      d.addEventListener("toggle", () => {
        if (!d.open) return;
        document.querySelectorAll(".settings-group").forEach((o) => {
          if (o !== d) o.open = false;
        });
      });
    });
    this.$("btn-save-settings").addEventListener("click", () => Settings.save());
    this.$("btn-check-llm").addEventListener("click", () => Settings.checkLlm());
    this.$("btn-check-tools").addEventListener("click", () => Settings.checkTools());
    const btnTts = this.$("btn-tts-models");
    if (btnTts) btnTts.addEventListener("click", () => Settings.checkTtsModels());
    this.$("set-search-provider").addEventListener("change",
      () => Settings.updateProviderFields());
    Settings.initPinPad();
    document.querySelectorAll('input[name="theme"]').forEach((r) => {
      r.addEventListener("change", () => {
        if (r.checked) {
          App.state.theme = r.value;
          App.applyTheme(r.value);
        }
      });
    });

    // Язык интерфейса: выбор применяется сразу (перезагрузка страницы)
    this.$("set-lang").addEventListener("change", (e) => Lang.set(e.target.value));

    // APK: экран подключения и смена адреса сервера
    this.$("setup-connect").addEventListener("click", () => this.connectServer());
    this.$("setup-url").addEventListener("keydown", (e) => {
      if (e.key === "Enter") this.connectServer();
    });

    // Память: добавление
    this.$("memory-add").addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = this.$("memory-new-text");
      const text = input.value.trim();
      if (!text) return;
      try {
        await API.post("/api/memories", { text });
        input.value = "";
        Memory.load();
      } catch (err) {
        toast(err.message);
      }
    });
  },
};

/* ── Панель памяти ── */

const Memory = {
  async load() {
    let items;
    try {
      items = await API.get("/api/memories");
    } catch (e) {
      toast(e.message);
      return;
    }
    const box = document.getElementById("memory-list");
    box.innerHTML = "";
    if (!items.length) {
      box.innerHTML = '<div class="msg-status">' + escapeHtml(t("memory.empty")) + "</div>";
      return;
    }
    for (const m of items) {
      const item = document.createElement("div");
      item.className = "memory-item" + (m.active ? "" : " inactive");
      const text = document.createElement("div");
      text.className = "m-text";
      text.textContent = m.text;
      item.appendChild(text);

      const toggle = document.createElement("button");
      toggle.innerHTML = m.active
        ? icon("eye", 14) + " " + escapeHtml(t("memory.in_prompt"))
        : icon("eye-off", 14) + " " + escapeHtml(t("memory.disabled"));
      toggle.title = m.active ? t("memory.disable") : t("memory.enable");
      toggle.addEventListener("click", async () => {
        await API.patch(`/api/memories/${m.id}`, { active: !m.active });
        this.load();
      });
      item.appendChild(toggle);

      const edit = document.createElement("button");
      edit.innerHTML = icon("pencil", 14);
      edit.title = t("edit");
      edit.addEventListener("click", async () => {
        const factText = await modalPrompt(t("memory.edit_prompt"), m.text);
        if (factText === null) return;
        await API.patch(`/api/memories/${m.id}`, { text: factText });
        this.load();
      });
      item.appendChild(edit);

      const del = document.createElement("button");
      del.innerHTML = icon("trash", 14);
      del.title = t("delete");
      del.addEventListener("click", async () => {
        const ok = await modalConfirm(t("confirm.delete_fact"));
        if (!ok) return;
        await API.del(`/api/memories/${m.id}`);
        this.load();
      });
      item.appendChild(del);

      box.appendChild(item);
    }
  },
};

/* Сжатие картинки на устройстве: макс. сторона 1600px, JPEG.
   При любой проблеме возвращаем исходник — загрузка не должна ломаться. */
function readAndCompress(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(compressImage(reader.result));
    reader.onerror = () => reject(new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

/* Сжатие картинки на устройстве: 1280px по длинной стороне, JPEG 82%.
   Так три вложения на сообщение весят сотни КБ, а не десятки МБ. */
function compressImage(dataUrl, maxSide, quality) {
  maxSide = maxSide || 1280;
  quality = quality || 0.82;
  return new Promise((resolve) => {
    try {
      const img = new Image();
      img.onload = () => {
        try {
          let w = img.width, h = img.height;
          if (!w || !h) return resolve(dataUrl);
          const scale = Math.min(1, maxSide / Math.max(w, h));
          w = Math.round(w * scale);
          h = Math.round(h * scale);
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) return resolve(dataUrl);
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL("image/jpeg", quality));
        } catch (e) { resolve(dataUrl); }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    } catch (e) { resolve(dataUrl); }
  });
}

/* Страховка: любые необработанные ошибки/промисы показываем тостом,
   чтобы приложение не «умирало молча». */
window.addEventListener("error", (e) => {
  if (e && e.message) toast(t("err.unexpected") + e.message);
});
window.addEventListener("unhandledrejection", (e) => {
  const m = e && e.reason && e.reason.message ? e.reason.message : e.reason;
  if (m) toast(t("err.prefix") + m);
});

document.addEventListener("DOMContentLoaded", () => App.init());
