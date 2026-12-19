/* Автономный режим: запросы /api/* обслуживаются внутри приложения (LocalAPI),
   а не по сети. Устанавливается до остального клиентского кода (index.html).
   В браузерном режиме (сервер на ПК) файл ничего не меняет. */
"use strict";

(function () {
  if (!window.__STANDALONE__) return;
  const realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    try {
      let url = "";
      if (typeof input === "string") url = input;
      else if (input && input.url) url = input.url;
      let path = url;
      const origin = location.origin;
      if (origin && path.indexOf(origin) === 0) path = path.slice(origin.length);
      if (path.indexOf("/api/") === 0) {
        return LocalAPI.handle(path, init || {});
      }
    } catch (e) { /* нестандартный вход — пропускаем как есть */ }
    return realFetch(input, init);
  };
})();