/* Локальное хранилище (автономный режим): IndexedDB.
   Повторяет схему SQLite сервера: settings / dialogs / messages / memories.
   Используется только когда window.__STANDALONE__ (APK или ?local=1). */
"use strict";

const Store = {
  _db: null,

  open() {
    if (this._db) return this._db;
    this._db = new Promise((resolve, reject) => {
      const req = indexedDB.open("aiptec-llm-launcher", 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("settings"))
          db.createObjectStore("settings");
        if (!db.objectStoreNames.contains("dialogs"))
          db.createObjectStore("dialogs", { keyPath: "id", autoIncrement: true });
        if (!db.objectStoreNames.contains("messages")) {
          const s = db.createObjectStore("messages",
            { keyPath: "id", autoIncrement: true });
          s.createIndex("dialog_id", "dialog_id", { unique: false });
        }
        if (!db.objectStoreNames.contains("memories"))
          db.createObjectStore("memories", { keyPath: "id", autoIncrement: true });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IndexedDB error"));
      req.onblocked = () => reject(new Error("IndexedDB blocked"));
    });
    return this._db;
  },

  _req(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  },

  async _store(name, mode) {
    const db = await this.open();
    return db.transaction(name, mode).objectStore(name);
  },

  /* ── Настройки (один объект целиком) ── */

  async getSettings() {
    const st = await this._store("settings", "readonly");
    return (await this._req(st.get("settings"))) || null;
  },

  async putSettings(obj) {
    const st = await this._store("settings", "readwrite");
    await this._req(st.put(obj, "settings"));
  },

  /* ── Диалоги ── */

  async listDialogs() {
    const st = await this._store("dialogs", "readonly");
    const rows = await this._req(st.getAll());
    rows.sort((a, b) => a.id - b.id);
    return rows;
  },

  async getDialog(id) {
    const st = await this._store("dialogs", "readonly");
    return (await this._req(st.get(Number(id)))) || null;
  },

  async createDialog(title) {
    const now = Date.now() / 1000;
    const row = {
      title: title || "", created_at: now, updated_at: now,
      archived: 0, summary: "", summary_upto: 0,
    };
    const st = await this._store("dialogs", "readwrite");
    row.id = await this._req(st.add(row));
    return row;
  },

  async updateDialog(id, patch) {
    const st = await this._store("dialogs", "readwrite");
    const row = await this._req(st.get(Number(id)));
    if (!row) return null;
    Object.assign(row, patch);
    await this._req(st.put(row));
    return row;
  },

  async deleteDialog(id) {
    id = Number(id);
    const st = await this._store("dialogs", "readwrite");
    await this._req(st.delete(id));
    // каскадно, как ON DELETE CASCADE в SQLite
    const mst = await this._store("messages", "readwrite");
    const keys = await this._req(mst.index("dialog_id").getAllKeys(id));
    for (const k of keys) await this._req(mst.delete(k));
  },

  /* ── Сообщения ── */

  async listMessages(dialogId) {
    const st = await this._store("messages", "readonly");
    const rows = await this._req(st.index("dialog_id").getAll(Number(dialogId)));
    rows.sort((a, b) => a.id - b.id);
    return rows;
  },

  async allMessages() {
    const st = await this._store("messages", "readonly");
    const rows = await this._req(st.getAll());
    rows.sort((a, b) => a.id - b.id);
    return rows;
  },

  async addMessage(dialogId, role, content, status, errorText) {
    const st = await this._store("messages", "readwrite");
    const row = {
      dialog_id: Number(dialogId), role, content: content || "",
      status: status || "ok", error_text: errorText || null,
      created_at: Date.now() / 1000,
    };
    row.id = await this._req(st.add(row));
    return row.id;
  },

  async deleteMessage(id) {
    const st = await this._store("messages", "readwrite");
    await this._req(st.delete(Number(id)));
  },

  async lastMessage(dialogId, role) {
    const rows = await this.listMessages(dialogId);
    for (let i = rows.length - 1; i >= 0; i--) {
      if (!role || rows[i].role === role) return rows[i];
    }
    return null;
  },

  /* ── Память (факты о пользователе) ── */

  async listMemories() {
    const st = await this._store("memories", "readonly");
    const rows = await this._req(st.getAll());
    rows.sort((a, b) => ((b.active ? 1 : 0) - (a.active ? 1 : 0)) || (a.id - b.id));
    return rows;
  },

  async addMemory(text, sourceDialogId) {
    const st = await this._store("memories", "readwrite");
    const row = {
      text, source_dialog_id: sourceDialogId || null,
      created_at: Date.now() / 1000, active: 1,
    };
    row.id = await this._req(st.add(row));
    return row.id;
  },

  async updateMemory(id, patch) {
    const st = await this._store("memories", "readwrite");
    const row = await this._req(st.get(Number(id)));
    if (!row) return null;
    Object.assign(row, patch);
    await this._req(st.put(row));
    return row;
  },

  async deleteMemory(id) {
    const st = await this._store("memories", "readwrite");
    await this._req(st.delete(Number(id)));
  },
};