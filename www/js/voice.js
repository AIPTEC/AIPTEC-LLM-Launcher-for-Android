/* Голос: STT (API через /api/stt или Web Speech) и TTS (API или системный движок) */
"use strict";

const Voice = {
  rec: null,          // Web Speech Recognition
  recorder: null,     // MediaRecorder (режим API)
  stream: null,
  chunks: [],
  recording: false,
  _base: "",

  _apiStt() {
    const s = Settings.data && Settings.data.stt;
    return !!(s && String(s.model || "").trim());
  },

  _hasSpeech() {
    return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  },

  _hasRecorder() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia
      && window.MediaRecorder);
  },

  init() {
    const btn = document.getElementById("btn-mic");
    if (!btn) return;
    this.refresh();
    btn.addEventListener("click", () => this.toggle());
  },

  /* Перерисовать видимость кнопки (после сохранения настроек) */
  refresh() {
    const btn = document.getElementById("btn-mic");
    if (!btn) return;
    const api = this._apiStt() && this._hasRecorder();
    const sr = this._hasSpeech() && !this._apiStt();
    btn.classList.toggle("hidden", !(api || sr));
    if (!this.recording) btn.title = t("mic");
  },

  toggle() {
    if (this.recording) this.stopRec();
    else if (this._apiStt()) this.startRecApi();
    else if (this._hasSpeech()) this.startRec();
    else toast(t("mic.denied"));
  },

  /* ── Режим API: запись MediaRecorder → POST /api/stt ── */

  _pickMime() {
    const list = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
    for (const m of list) {
      try {
        if (MediaRecorder.isTypeSupported(m)) return m;
      } catch (e) {}
    }
    return "";
  },

  async startRecApi() {
    const input = document.getElementById("input");
    this._base = input.value.trim();
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      const name = String((e && e.name) || "");
      if (name === "NotAllowedError" || name === "SecurityError") toast(t("mic.denied"));
      else toast(t("mic.start_fail", { err: String((e && e.message) || e) }));
      return;
    }
    const mime = this._pickMime();
    let rec;
    try {
      rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch (e) {
      stream.getTracks().forEach((tr) => tr.stop());
      toast(t("mic.start_fail", { err: String((e && e.message) || e) }));
      return;
    }
    this.stream = stream;
    this.recorder = rec;
    this.chunks = [];
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size) this.chunks.push(e.data);
    };
    rec.onerror = (e) => {
      toast(t("mic.error", { err: String((e && e.error && e.error.name) || "error") }));
      this._releaseStream();
      this.setRecUi(false);
    };
    rec.onstop = async () => {
      const type = rec.mimeType || mime || "audio/webm";
      const blob = new Blob(this.chunks, { type });
      this.chunks = [];
      this._releaseStream();
      this.setRecUi(false);
      if (!blob.size) return;
      await this._transcribe(blob);
    };
    try {
      rec.start();
      this.setRecUi(true);
    } catch (e) {
      this._releaseStream();
      toast(t("mic.start_fail", { err: String((e && e.message) || e) }));
    }
  },

  _releaseStream() {
    if (this.stream) {
      try { this.stream.getTracks().forEach((tr) => tr.stop()); } catch (e) {}
    }
    this.stream = null;
    this.recorder = null;
  },

  _blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ""));
      fr.onerror = () => reject(new Error("read failed"));
      fr.readAsDataURL(blob);
    });
  },

  async _transcribe(blob) {
    const input = document.getElementById("input");
    const btn = document.getElementById("btn-mic");
    if (btn) btn.classList.add("busy");
    try {
      const dataUrl = await this._blobToDataUrl(blob);
      const r = await fetch("/api/stt", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Lang": Lang.cur },
        body: JSON.stringify({ audio: dataUrl, lang: Lang.cur }),
      });
      if (!r.ok) {
        let msg = "HTTP " + r.status;
        try { const d = await r.json(); msg = d.error || msg; } catch (e) {}
        throw new Error(msg);
      }
      const d = await r.json();
      const text = String((d && d.text) || "").trim();
      if (!text) return;
      const cur = input.value.trim();
      input.value = (cur ? cur + " " : "") + text;
      input.dispatchEvent(new Event("input"));
      input.scrollTop = input.scrollHeight;
    } catch (e) {
      toast(t("stt.fail", { err: String((e && e.message) || e) }));
    } finally {
      if (btn) btn.classList.remove("busy");
    }
  },

  /* ── Режим Web Speech (браузер) ── */

  startRec() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const input = document.getElementById("input");
    this._base = input.value.trim();
    this.rec = new SR();
    this.rec.lang = Lang.locale();
    this.rec.interimResults = true;
    this.rec.continuous = true;
    this.rec.onresult = (e) => {
      let interim = "";
      let final = "";
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) final += r[0].transcript;
        else interim += r[0].transcript;
      }
      const prefix = this._base ? this._base + " " : "";
      input.value = prefix + final + interim;
      input.dispatchEvent(new Event("input"));
      input.scrollTop = input.scrollHeight;
    };
    this.rec.onend = () => this.setRecUi(false);
    this.rec.onerror = (e) => {
      if (e.error === "not-allowed") toast(t("mic.denied"));
      else if (e.error !== "aborted" && e.error !== "no-speech")
        toast(t("mic.error", { err: e.error }));
      this.setRecUi(false);
    };
    try {
      this.rec.start();
      this.setRecUi(true);
    } catch (e) {
      toast(t("mic.start_fail", { err: e.message }));
    }
  },

  stopRec() {
    if (this.recorder && this.recorder.state !== "inactive") {
      try { this.recorder.stop(); } catch (e) {}
    }
    if (this.rec) {
      try { this.rec.stop(); } catch (e) {}
    }
    this.setRecUi(false);
  },

  setRecUi(on) {
    this.recording = on;
    const btn = document.getElementById("btn-mic");
    if (!btn) return;
    btn.classList.toggle("recording", on);
    btn.title = on ? t("mic.stop") : t("mic");
  },

  /* Озвучить ответ модели */
  async speak(text) {
    // Чистим разметку для озвучки (имя clean, а не t — t() это переводчик)
    let clean = Render.stripTags(text);
    clean = clean.replace(/```[\s\S]*?```/g, Lang.t("tts.code_block"));
    clean = clean.replace(/[#>*_`|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 5000);
    if (!clean) return;

    const engine = (Settings.data && Settings.data.tts.engine) || "api";
    if (engine === "local") {
      if (!("speechSynthesis" in window)) {
        toast(t("tts.unsupported"));
        return;
      }
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(clean);
      u.lang = Lang.locale();
      u.rate = 1.05;
      window.speechSynthesis.speak(u);
      return;
    }
    try {
      const r = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Lang": Lang.cur },
        body: JSON.stringify({ text: clean }),
      });
      if (!r.ok) {
        let msg = "HTTP " + r.status;
        try { const d = await r.json(); msg = d.error || msg; } catch (e) {}
        throw new Error(msg);
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.play().catch((e) => toast(t("tts.audio", { err: e.message })));
      audio.onended = () => URL.revokeObjectURL(url);
    } catch (e) {
      toast(t("tts.fail", { err: e.message }));
    }
  },
};
