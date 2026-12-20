/* Экран блокировки: ПИН-код с экранного числового ключа.
   Если длина ПИН-кода известна (pin_len из /api/state), рисуем ровно
   столько кружков и отправляем код сразу после последней цифры —
   как в банковских приложениях. Иначе — фоновый режим: автоотправка
   после паузы (минимум 4 цифры). */
"use strict";

const Lock = {
  pin: "",
  target: 0,       // ожидаемая длина ПИН-кода (0 = неизвестна)
  maxLen: 8,
  _timer: null,

  show() {
    this.pin = "";
    this.target = (typeof App !== "undefined" && App.state && App.state.pin_len) || 0;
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
    const count = Math.max(this.target, this.pin.length, 1);
    for (let i = 0; i < count; i++) {
      const d = document.createElement("div");
      d.className = "dot" + (i < this.pin.length ? " filled" : "");
      box.appendChild(d);
    }
  },

  key(k) {
    const err = document.getElementById("lock-error");
    if (k === "back") {
      this.pin = this.pin.slice(0, -1);
    } else if (/^[0-9]$/.test(k) && this.pin.length < this.maxLen) {
      this.pin += k;
      err.textContent = "";
    } else {
      return;
    }
    this.renderDots();
    clearTimeout(this._timer);
    if (this.target && this.pin.length >= this.target) {
      // длина известна — отправляем сразу после последней цифры
      this.submit();
    } else if (!this.target && this.pin.length >= 4) {
      // длина неизвестна — автоотправка после паузы
      this._timer = setTimeout(() => this.submit(), 700);
    }
  },

  async submit() {
    if (!this.pin || this.pin.length < 4) return;
    try {
      const r = await API.post("/api/pin/verify", { pin: this.pin });
      if (r.ok) {
        this.hide();
        if (typeof App !== "undefined" && App.onUnlock) App.onUnlock();
      } else {
        this.pin = "";
        this.renderDots();
        document.getElementById("lock-error").textContent = t("lock.wrong");
      }
    } catch (e) {
      document.getElementById("lock-error").textContent = e.message;
    }
  },
};

(function initLockKeypad() {
  document.querySelectorAll("#lock-screen .keypad button").forEach((btn) => {
    btn.addEventListener("click", () => Lock.key(btn.dataset.key));
  });
  // Физическая клавиатура (браузерная версия на ПК)
  document.addEventListener("keydown", (e) => {
    const lock = document.getElementById("lock-screen");
    if (!lock || lock.classList.contains("hidden")) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[0-9]$/.test(e.key)) {
      Lock.key(e.key);
      e.preventDefault();
    } else if (e.key === "Backspace") {
      Lock.key("back");
      e.preventDefault();
    } else if (e.key === "Enter" && Lock.pin.length >= 4) {
      Lock.submit();
      e.preventDefault();
    }
  });
})();
