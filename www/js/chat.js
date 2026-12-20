/* Чат: рендер, стриминг, повтор/продолжение/стоп, инструменты */
"use strict";

const Chat = {
  currentId: null,
  dialog: null,
  controller: null,
  busy: false,

  /* ── Навигация ── */

  newChat() {
    this.currentId = null;
    this.dialog = null;
    App.showView("chat");
    document.getElementById("chat-title").textContent = t("new_chat");
    document.getElementById("messages").innerHTML =
      '<div class="msg-status">' + escapeHtml(t("chat.empty_new")) + "</div>";
    App.markActiveDialog(null);
    document.getElementById("input").focus();
  },

  async open(dialogId) {
    this.currentId = dialogId;
    App.showView("chat");
    App.markActiveDialog(dialogId);
    await this.reload();
    document.getElementById("input").focus();
  },

  async reload() {
    if (!this.currentId) return;
    let data;
    try {
      data = await API.get(`/api/dialogs/${this.currentId}/messages`);
    } catch (e) {
      toast(t("chat.load_fail", { err: e.message }));
      return;
    }
    this.dialog = data.dialog;
    document.getElementById("chat-title").textContent =
      data.dialog.title || t("new_chat");
    this.renderMessages(data.messages);
  },

  /* ── Рендер ── */

  renderMessages(messages) {
    const box = document.getElementById("messages");
    box.innerHTML = "";
    if (!messages.length) {
      box.innerHTML = '<div class="msg-status">' + escapeHtml(t("chat.empty")) + "</div>";
      return;
    }
    let lastAssistantIdx = -1;
    messages.forEach((m, i) => {
      if (m.role === "assistant") lastAssistantIdx = i;
    });
    messages.forEach((m, i) => this.renderMessage(m, i === lastAssistantIdx));
    this.scrollToBottom();
  },

  renderMessage(m, isLastAssistant) {
    const box = document.getElementById("messages");
    const empty = box.querySelector(".msg-status");
    if (empty) empty.remove();

    if (m.role === "tool") {
      box.appendChild(this.renderToolCard(m));
      return;
    }

    const wrap = document.createElement("div");
    wrap.className = "msg " + m.role;

    if (m.role === "assistant" && m.status === "error") {
      const card = document.createElement("div");
      card.className = "msg-error";
      card.innerHTML =
        '<div class="err-text">' + icon("alert-triangle", 15) + " " +
        escapeHtml(m.error_text || t("chat.gen_error")) + "</div>";
      const retry = document.createElement("button");
      retry.textContent = t("retry");
      retry.addEventListener("click", () => this.regenerate());
      card.appendChild(retry);
      wrap.appendChild(card);
      box.appendChild(wrap);
      return;
    }

    const bubble = document.createElement("div");
    bubble.className = "bubble";
    bubble.innerHTML = Render.markdown(m.content);
    Render.attachCopyButtons(bubble);
    wrap.appendChild(bubble);

    const meta = document.createElement("div");
    meta.className = "meta";
    let metaText = fmtDate(m.created_at);
    if (m.status === "stopped") metaText += t("chat.stopped");
    meta.textContent = metaText;
    wrap.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "msg-actions";

    const iconBtn = (name, title, onClick) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "icon-only";
      b.title = title;
      b.setAttribute("aria-label", title);
      b.innerHTML = icon(name, 15);
      b.addEventListener("click", onClick);
      return b;
    };

    const copyBtn = iconBtn("copy", t("copy"), async () => {
      try {
        await navigator.clipboard.writeText(m.content);
        copyBtn.innerHTML = icon("check", 15);
        copyBtn.title = t("copied");
        setTimeout(() => {
          copyBtn.innerHTML = icon("copy", 15);
          copyBtn.title = t("copy");
        }, 1200);
      } catch (e) { toast(t("copy.fail")); }
    });
    actions.appendChild(copyBtn);

    if (m.role === "assistant") {
      actions.appendChild(iconBtn("volume", t("speak"),
        () => Voice.speak(m.content)));

      if (isLastAssistant) {
        actions.appendChild(iconBtn("refresh", t("regenerate"),
          () => this.regenerate()));

        const contBtn = document.createElement("button");
        contBtn.type = "button";
        contBtn.className = "with-text";
        contBtn.innerHTML = icon("chevrons-right", 15) + " " +
          escapeHtml(t("continue_ans"));
        contBtn.addEventListener("click", () => this.continueLast());
        actions.appendChild(contBtn);
      }
    }
    wrap.appendChild(actions);
    box.appendChild(wrap);
  },

  renderToolCard(m) {
    const card = document.createElement("div");
    card.className = "tool-card";
    let data = null;
    try { data = JSON.parse(m.content); } catch (e) { /* старый формат */ }
    if (!data) {
      card.textContent = m.content;
      return card;
    }
    if (!data.ok) {
      card.innerHTML = icon("alert-triangle", 15) + " " + escapeHtml(t("tool.failed", {
        tool: data.tool, err: data.error || t("tool.unknown_error") })) +
        "<br><span class='hint'>" + escapeHtml(t("tool.honest")) + "</span>";
      return card;
    }
    if (data.image_url) {
      card.innerHTML = icon("image", 15) + " " + escapeHtml(data.tool) +
        (data.prompt ? ": " + escapeHtml(data.prompt) : "") +
      '<img src="' + escapeHtml(data.image_url) + '" alt="' + escapeHtml(t("tool.image_alt")) + '">';
      return card;
    }
    if (data.results) {
      let html = icon("search", 15) + " " + escapeHtml(t("tool.search_q", { q: data.query || "" }));
      if (!data.results.length) html += escapeHtml(t("tool.no_results"));
      for (const r of data.results.slice(0, 5)) {
        html += '<div class="search-hit"><a href="' + escapeHtml(r.url) +
          '" target="_blank" rel="noopener noreferrer">' + escapeHtml(r.title || r.url) +
          "</a>" + (r.snippet ? '<div class="snip">' + escapeHtml(r.snippet) + "</div>" : "") + "</div>";
      }
      card.innerHTML = html;
      return card;
    }
    card.textContent = t("tool.done", { tool: data.tool });
    return card;
  },

  scrollToBottom() {
    const box = document.getElementById("messages");
    box.scrollTop = box.scrollHeight;
  },

  /* ── Отправка и стриминг ── */

  async send() {
    if (this.busy) return;
    const input = document.getElementById("input");
    const text = input.value.trim();
    const atts = (App.attachments || []).slice();
    if (!text && !atts.length) return;
    // Картинки уходят в сообщение markdown-ссылками (data-URL): в поле ввода
    // их текст не попадает — только миниатюры над композером.
    const parts = [];
    if (text) parts.push(text);
    for (const url of atts) {
      parts.push("![" + t("attach.alt") + "](" + url + ")");
    }
    const content = parts.join("\n\n");
    try {
      if (!this.currentId) {
        const d = await API.post("/api/dialogs", {});
        this.currentId = d.id;
      }
      await API.post(`/api/dialogs/${this.currentId}/messages`,
        { role: "user", content });
      input.value = "";
      input.style.height = "";
      App.clearAttachments();
      App.growInput();
      await this.reload();
      const full = await this.stream("normal");
      if (full !== null) await this.afterStream(full);
      App.loadDialogs();
    } catch (e) {
      toast(t("err.prefix") + e.message);
    }
  },

  async stream(mode) {
    this.setBusy(true);
    this.controller = new AbortController();
    const box = document.getElementById("messages");
    const empty = box.querySelector(".msg-status");
    if (empty) empty.remove();

    const wrap = document.createElement("div");
    wrap.className = "msg assistant";
    const bubble = document.createElement("div");
    bubble.className = "bubble typing-cursor";
    bubble.innerHTML = "<p></p>";
    const statusEl = document.createElement("div");
    statusEl.className = "msg-status";
    wrap.appendChild(bubble);
    wrap.appendChild(statusEl);
    box.appendChild(wrap);

    // Блок «Размышление» для думающих моделей — свёрнут по умолчанию,
    // чтобы долгие внутренние монологи не мозолили глаза.
    let reasoningText = "";
    let reasoningBox = null;
    let reasoningEl = null;
    let rScheduled = false;
    let rLast = 0;
    const renderReasoning = () => {
      rScheduled = false;
      rLast = Date.now();
      if (!reasoningBox) {
        reasoningBox = document.createElement("div");
        reasoningBox.className = "reasoning-block";
        const tog = document.createElement("button");
        tog.type = "button";
        tog.className = "reasoning-toggle";
        reasoningEl = document.createElement("div");
        reasoningEl.className = "reasoning-text hidden";
        tog.addEventListener("click", () => reasoningEl.classList.toggle("hidden"));
        reasoningBox.appendChild(tog);
        reasoningBox.appendChild(reasoningEl);
        wrap.insertBefore(reasoningBox, bubble);
      }
      reasoningBox.firstChild.innerHTML =
        icon("zap", 14) + " " + escapeHtml(t("reasoning.label"));
      reasoningEl.textContent = reasoningText;
    };
    const scheduleReasoning = () => {
      if (rScheduled) return;
      rScheduled = true;
      setTimeout(renderReasoning, Math.max(0, 120 - (Date.now() - rLast)));
    };

    // Таймер «Думаю… N секунд» до первого токена — видно, что не зависли
    let firstDelta = false;
    let statusSet = false;
    statusEl.textContent = t("chat.connecting");
    const t0 = Date.now();
    const thinkTimer = setInterval(() => {
      if (firstDelta || statusSet) return;
      statusEl.textContent = t("chat.thinking", { sec: Math.round((Date.now() - t0) / 1000) });
    }, 1000);

    let raw = "";
    let renderScheduled = false;
    let lastRender = 0;
    const doRender = () => {
      renderScheduled = false;
      lastRender = Date.now();
      bubble.innerHTML = Render.markdown(raw) || "<p></p>";
      const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
      if (nearBottom) box.scrollTop = box.scrollHeight;
    };
    // Троттлинг перерендера: не чаще раза в 120 мс — бережём процессор
    // слабых телефонов на длинных ответах.
    const scheduleRender = () => {
      if (renderScheduled) return;
      const delay = Math.max(0, 120 - (Date.now() - lastRender));
      renderScheduled = true;
      setTimeout(() => requestAnimationFrame(doRender), delay);
    };

    try {
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Lang": Lang.cur },
        body: JSON.stringify({ dialog_id: this.currentId, mode }),
        signal: this.controller.signal,
      });
      if (!resp.ok || !resp.body) {
        let msg = "HTTP " + resp.status;
        try { const d = await resp.json(); msg = d.error || msg; } catch (e) {}
        throw new Error(msg);
      }
      const reader = resp.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let errorText = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          let ev;
          try { ev = JSON.parse(line); } catch (e) { continue; }
          if (ev.type === "delta") {
            firstDelta = true;
            statusEl.textContent = "";
            raw += ev.text;
            scheduleRender();
          } else if (ev.type === "reasoning") {
            reasoningText += ev.text;
            scheduleReasoning();
          } else if (ev.type === "status") {
            statusSet = true;
            statusEl.textContent = ev.text;
          } else if (ev.type === "error") {
            errorText = ev.text;
          }
        }
      }
      bubble.classList.remove("typing-cursor");
      wrap.remove();
      await this.reload();
      if (errorText) throw new Error(errorText);
      return raw;
    } catch (e) {
      if (e.name === "AbortError") {
        wrap.remove();
        await this.reload();
        return null;
      }
      wrap.remove();
      await this.reload();
      throw e;
    } finally {
      clearInterval(thinkTimer);
      this.setBusy(false);
      this.controller = null;
    }
  },

  async afterStream(fullText) {
    // Теги памяти
    const facts = Render.parseMemoryTags(fullText);
    for (const f of facts) {
      try {
        await API.post("/api/memories", { text: f, source_dialog_id: this.currentId });
      } catch (e) { /* не критично */ }
    }
    if (facts.length) toast(t("facts.saved", { n: facts.length }));

    // Цикл инструментов (максимум 3 раунда)
    let rounds = 0;
    let text = fullText;
    while (rounds < 3) {
      const calls = Render.parseToolTags(text);
      if (!calls.length) break;
      rounds++;
      for (const call of calls) {
        const res = await this.executeTool(call);
        try {
          await API.post(`/api/dialogs/${this.currentId}/messages`, {
            role: "tool", content: JSON.stringify(res),
          });
        } catch (e) { /* пропустим */ }
        await this.reload();
      }
      text = await this.stream("normal");
      if (text === null) break;
    }
  },

  async executeTool(call) {
    const { name, args } = call;
    const prompt = args.prompt || args._raw || "";
    try {
      if (name === "image_gen") {
        const r = await API.post("/api/tools/image_gen", { prompt });
        return { tool: name, ok: true, image_url: r.image_url, prompt };
      }
      if (name === "image_edit") {
        const r = await API.post("/api/tools/image_edit",
          { prompt, dialog_id: this.currentId });
        return { tool: name, ok: true, image_url: r.image_url, prompt };
      }
      if (name === "web_search") {
        const r = await API.post("/api/tools/web_search",
          { query: args.query || args._raw || "" });
        return { tool: name, ok: true, query: r.query, results: r.results };
      }
      return { tool: name, ok: false, error: t("tool.unknown", { name: name }) };
    } catch (e) {
      return { tool: name, ok: false, error: e.message };
    }
  },

  async regenerate() {
    if (this.busy || !this.currentId) return;
    try {
      const full = await this.stream("regenerate");
      if (full !== null) await this.afterStream(full);
      App.loadDialogs();
    } catch (e) {
      toast(t("err.prefix") + e.message);
    }
  },

  async continueLast() {
    if (this.busy || !this.currentId) return;
    try {
      const full = await this.stream("continue");
      if (full !== null) await this.afterStream(full);
      App.loadDialogs();
    } catch (e) {
      toast(t("err.prefix") + e.message);
    }
  },

  stop() {
    if (this.controller) this.controller.abort();
  },

  setBusy(b) {
    this.busy = b;
    const send = document.getElementById("btn-send");
    if (b) {
      send.innerHTML = icon("stop", 18);
      send.title = t("stop_gen");
    } else {
      send.innerHTML = icon("arrow-up", 18);
      send.title = t("send");
    }
  },
};
