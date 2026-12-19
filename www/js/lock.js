/* Экран блокировки: ПИН-код с экранного числового ключа */
"use strict";

const Lock = {
  pin: "",
  maxLen: 8,
  _timer: null,

  show() {
    this.pin = "";
    clearTimeout(this._timer);
    document.getElementById("lock-screen").classList.remove("hidden");
    document.getElementById("app").classList.add("hidden");
    document.getElementById("lock-error").textContent = "";
    this.renderDots();
  },

  hide() {
    clearTimeout(this._timer);
    document.getElementById("lock-screen").classList.add("hidden");
    document.getElementById("app").classList.remove("hidden");
  },

  renderDots() {
    const box = document.getElementById("lock-dots");
    box.innerHTML = "";
    const count = Math.max(this.pin.length, 1);
    for (let i = 0; i < count; i++) {
      const d = document.createElement("div");
      d.className = "dot" + (i < this.pin.length ? " filled" : "");
      box.appendChild(d);
    }
  },

  key(k) {
    const err = document.getElementById("lock-error");
    if (k === "clear") {
      this.pin = "";
    } else if (k === "back") {
      this.pin = this.pin.slice(0, -1);
    } else if (this.pin.length < this.maxLen) {
      this.pin += k;
      err.textContent = "";
    }
    this.renderDots();
    clearTimeout(this._timer);
    // Автоотправка: минимум 3 цифры, пауза 600 мс после последнего нажатия
    if (this.pin.length >= 3) {
      this._timer = setTimeout(() => this.submit(), 600);
    }
  },

  async submit() {
    if (!this.pin || this.pin.length < 3) return;
    try {
      const r = await API.post("/api/pin/verify", { pin: this.pin });
      if (r.ok) {
        this.hide();
        if (window.App && App.onUnlock) App.onUnlock();
      } else {
        this.pin = "";
        this.renderDots();
        document.getElementById("lock-error").textContent = "Неверный ПИН-код";
      }
    } catch (e) {
      document.getElementById("lock-error").textContent = e.message;
    }
  },
};

(function initLockKeypad() {
  document.querySelectorAll(".keypad button").forEach((btn) => {
    btn.addEventListener("click", () => Lock.key(btn.dataset.key));
  });
})();
