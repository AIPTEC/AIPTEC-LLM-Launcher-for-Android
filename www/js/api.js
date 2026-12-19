/* API-обёртка: все запросы к локальному серверу */
"use strict";

const API = {
  async _req(method, path, body) {
    const opts = { method, headers: { "X-Lang": Lang.cur } };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    let r;
    try {
      r = await fetch(path, opts);
    } catch (e) {
      throw new Error(t("err.server_unreachable") + e.message);
    }
    let data = null;
    try { data = await r.json(); } catch (e) { /* пустое тело */ }
    if (!r.ok) {
      const msg = (data && (data.error || data.message)) || ("HTTP " + r.status);
      throw new Error(msg);
    }
    if (data === null) {
      // 200, но тело не JSON (например, HTML-заглушка) — лучше честная ошибка
      throw new Error(t("err.empty_response"));
    }
    return data;
  },
  get(path) { return this._req("GET", path); },
  post(path, body) { return this._req("POST", path, body || {}); },
  patch(path, body) { return this._req("PATCH", path, body || {}); },
  del(path) { return this._req("DELETE", path); },
};

/* Тост-уведомления */
let _toastTimer = null;
function toast(text, ms) {
  const el = document.getElementById("toast");
  el.textContent = text;
  el.classList.remove("hidden");
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.add("hidden"), ms || 3000);
}

/* Модальные окна */
function modalConfirm(text) {
  return new Promise((resolve) => {
    const modal = document.getElementById("modal");
    const box = modal.querySelector(".modal-box");
    document.getElementById("modal-text").textContent = text;
    document.getElementById("modal-input").classList.add("hidden");
    modal.classList.remove("hidden");
    const ok = document.getElementById("modal-ok");
    const cancel = document.getElementById("modal-cancel");
    const done = (val) => {
      modal.classList.add("hidden");
      ok.replaceWith(ok.cloneNode(true));
      cancel.replaceWith(cancel.cloneNode(true));
      resolve(val);
    };
    document.getElementById("modal-ok").addEventListener("click", () => done(true), { once: true });
    document.getElementById("modal-cancel").addEventListener("click", () => done(false), { once: true });
  });
}

function modalPrompt(text, defaultValue) {
  return new Promise((resolve) => {
    const modal = document.getElementById("modal");
    document.getElementById("modal-text").textContent = text;
    const input = document.getElementById("modal-input");
    input.classList.remove("hidden");
    input.value = defaultValue || "";
    modal.classList.remove("hidden");
    input.focus();
    const finish = (val) => {
      modal.classList.add("hidden");
      document.getElementById("modal-ok").replaceWith(
        document.getElementById("modal-ok").cloneNode(true));
      document.getElementById("modal-cancel").replaceWith(
        document.getElementById("modal-cancel").cloneNode(true));
      resolve(val);
    };
    document.getElementById("modal-ok").addEventListener("click",
      () => finish(input.value.trim()), { once: true });
    document.getElementById("modal-cancel").addEventListener("click",
      () => finish(null), { once: true });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish(input.value.trim());
      if (e.key === "Escape") finish(null);
    }, { once: true });
  });
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function fmtDate(ts) {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  const now = new Date();
  const opts = { hour: "2-digit", minute: "2-digit" };
  if (d.toDateString() !== now.toDateString()) {
    opts.day = "2-digit"; opts.month = "2-digit";
  }
  return d.toLocaleString(Lang.locale(), opts);
}
