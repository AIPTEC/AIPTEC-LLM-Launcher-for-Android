/* Рендер сообщений: markdown, теги инструментов/памяти, кнопки копирования */
"use strict";

const Render = {
  /* Убирает полные теги <tool>/<memory> и незакрытый хвост (во время стриминга) */
  stripTags(text) {
    let t = String(text ?? "");
    t = t.replace(/<tool\s+name="[^"]*"\s*>[\s\S]*?<\/tool>/g, "");
    t = t.replace(/<memory>[\s\S]*?<\/memory>/g, "");
    t = t.replace(/<tool[\s\S]*$/, "");
    t = t.replace(/<memory[\s\S]*$/, "");
    return t;
  },

  /* Разбирает теги инструментов из полного текста ответа */
  parseToolTags(text) {
    const out = [];
    const re = /<tool\s+name="(\w+)"\s*>([\s\S]*?)<\/tool>/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      let args = {};
      try { args = JSON.parse(m[2]); } catch (e) { args = { _raw: m[2] }; }
      out.push({ name: m[1], args });
    }
    return out;
  },

  parseMemoryTags(text) {
    const out = [];
    const re = /<memory>([\s\S]*?)<\/memory>/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const fact = m[1].trim();
      if (fact) out.push(fact);
    }
    return out;
  },

  /* Markdown → безопасный HTML */
  markdown(text) {
    const clean = this.stripTags(text);
    let html;
    try {
      html = marked.parse(clean, { gfm: true, breaks: true });
    } catch (e) {
      html = "<p>" + escapeHtml(clean) + "</p>";
    }
    return DOMPurify.sanitize(html, { ADD_ATTR: ["target"] });
  },

  /* Кнопки Copy на всех блоках кода */
  attachCopyButtons(container) {
    container.querySelectorAll("pre").forEach((pre) => {
      if (pre.querySelector(".code-copy")) return;
      const btn = document.createElement("button");
      btn.className = "code-copy";
      btn.textContent = t("code.copy");
      btn.addEventListener("click", async () => {
        const code = pre.querySelector("code");
        const text = code ? code.innerText : pre.innerText;
        try {
          await navigator.clipboard.writeText(text);
          btn.textContent = "✓";
          setTimeout(() => { btn.textContent = t("code.copy"); }, 1200);
        } catch (e) {
          btn.textContent = t("code.fail");
        }
      });
      pre.style.position = "relative";
      pre.appendChild(btn);
    });
  },
};
