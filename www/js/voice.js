/* Голос: STT (Web Speech API) и TTS (API или системный движок) */
"use strict";

const Voice = {
  rec: null,
  recording: false,
  _base: "",

  init() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const btn = document.getElementById("btn-mic");
    if (!SR) {
      btn.classList.add("hidden");
      return;
    }
    btn.classList.remove("hidden");
    btn.addEventListener("click", () => this.toggle());
  },

  toggle() {
    if (this.recording) this.stopRec();
    else this.startRec();
  },

  startRec() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const input = document.getElementById("input");
    this._base = input.value.trim();
    this.rec = new SR();
    this.rec.lang = "ru-RU";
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
      input.scrollTop = input.scrollHeight;
    };
    this.rec.onend = () => this.setRecUi(false);
    this.rec.onerror = (e) => {
      if (e.error === "not-allowed") toast("Нет доступа к микрофону");
      else if (e.error !== "aborted" && e.error !== "no-speech")
        toast("Микрофон: " + e.error);
      this.setRecUi(false);
    };
    try {
      this.rec.start();
      this.setRecUi(true);
    } catch (e) {
      toast("Микрофон не запускается: " + e.message);
    }
  },

  stopRec() {
    if (this.rec) {
      try { this.rec.stop(); } catch (e) {}
    }
    this.setRecUi(false);
  },

  setRecUi(on) {
    this.recording = on;
    const btn = document.getElementById("btn-mic");
    btn.classList.toggle("recording", on);
    btn.title = on ? "Остановить запись" : "Голосовой ввод";
  },

  /* Озвучить ответ модели */
  async speak(text) {
    // Чистим разметку для озвучки
    let t = Render.stripTags(text);
    t = t.replace(/```[\s\S]*?```/g, " [блок кода] ");
    t = t.replace(/[#>*_`|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 5000);
    if (!t) return;

    const engine = (Settings.data && Settings.data.tts.engine) || "api";
    if (engine === "local") {
      if (!("speechSynthesis" in window)) {
        toast("Системный голос не поддерживается браузером");
        return;
      }
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(t);
      u.lang = "ru-RU";
      u.rate = 1.05;
      window.speechSynthesis.speak(u);
      return;
    }
    try {
      const r = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: t }),
      });
      if (!r.ok) {
        let msg = "HTTP " + r.status;
        try { const d = await r.json(); msg = d.error || msg; } catch (e) {}
        throw new Error(msg);
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.play().catch((e) => toast("Аудио: " + e.message));
      audio.onended = () => URL.revokeObjectURL(url);
    } catch (e) {
      toast("Озвучка: " + e.message);
    }
  },
};
