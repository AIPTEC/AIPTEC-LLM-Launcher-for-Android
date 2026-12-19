# -*- coding: utf-8 -*-
"""
Mock OpenAI-совместимого сервера для разработки и автотестов «Моего LLM».
Только stdlib. Запуск: python tools/mock_llm.py [--port 8099]

Поведение зависит от текста последнего сообщения пользователя:
  содержит «тест-картинк» -> ответ с тегом <tool name="image_gen">
  содержит «тест-поиск»   -> ответ с тегом <tool name="web_search">
  содержит «тест-факт»    -> ответ с тегом <memory>
  иначе                    -> обычный ответ (поддерживает стриминг)
Эндпоинты: /v1/models, /v1/chat/completions (stream+нет), /v1/images/generations,
/v1/audio/speech.
"""
import argparse
import base64
import json
import struct
import time
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODEL = "mock-model"


def make_png(w, h, rgb):
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))

    def chunk(tag, data):
        return (struct.pack(">I", len(data)) + tag + data
                + struct.pack(">I", zlib.crc32(tag + data)))

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def reply_text(last_user):
    t = (last_user or "").lower()
    if "тест-картинк" in t:
        return ('Конечно, сейчас сгенерирую изображение по твоему описанию.\n'
                '<tool name="image_gen">{"prompt": '
                '"тестовая картинка из мока"}</tool>')
    if "тест-поиск" in t:
        return ('Давай найду это в интернете.\n'
                '<tool name="web_search">{"query": '
                '"тестовый запрос мока"}</tool>')
    if "тест-факт" in t:
        return ('Понял, запомню.\n<memory>Пользователь любит тестовый факт</memory>')
    return ('Это mock-ответ. Endpoint, ключ и модель подхватили правильно — '
            'значит, подключение работает.\n\n```python\nprint("привет, мой LLM")\n```\n\n'
            '> Цитата для проверки форматирования.\n\n'
            '| № | Проверка |\n|---|---|\n| 1 | ок |')


class Handler(BaseHTTPRequestHandler):
    server_version = "MockLLM/0.1"

    def log_message(self, fmt, *args):
        pass

    def _cors(self):
        # Для отладки в браузере (?local=1): WebView-страница ходит на mock
        # с другого порта. В APK CORS обходится нативным CapacitorHttp.
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

    def _json(self, code, obj):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self._cors()
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n) if n else b"{}"
        try:
            return json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            return {}

    def do_GET(self):
        if self.path.rstrip("/") == "/v1/models":
            return self._json(200, {"data": [{"id": MODEL, "object": "model"}]})
        self._json(404, {"error": {"message": "not found"}})

    def do_POST(self):
        path = self.path.rstrip("/")
        body = self._body()

        if path == "/v1/chat/completions":
            msgs = body.get("messages") or []
            last_user = ""
            for m in reversed(msgs):
                if m.get("role") == "user":
                    last_user = m.get("content", "")
                    break
            system = next((m.get("content", "") for m in msgs
                           if m.get("role") == "system"), "")
            text = reply_text(last_user)
            if "Инструменты" in system and "недоступны" in system:
                # системный промпт говорит, что инструментов нет — mock честнеет:
                text = ("Инструмент сейчас недоступен — я не могу его вызвать, "
                        "поэтому не буду делать вид, что сделал.\n\n" + text)
            if body.get("stream"):
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Cache-Control", "no-cache")
                self._cors()
                self.end_headers()
                words = text.split(" ")
                for i in range(0, len(words), 3):
                    chunk = " ".join(words[i:i + 3]) + (" " if i + 3 < len(words) else "")
                    payload = {"choices": [{"delta": {"content": chunk}}]}
                    self.wfile.write(
                        ("data: " + json.dumps(payload, ensure_ascii=False)
                         + "\n\n").encode("utf-8"))
                    self.wfile.flush()
                    time.sleep(0.02)
                self.wfile.write(b"data: [DONE]\n\n")
                self.wfile.flush()
            else:
                self._json(200, {
                    "choices": [{"message": {"role": "assistant", "content": text}}],
                })
            return

        if path == "/v1/images/generations":
            png = make_png(96, 96, (70, 130, 180))
            item = {"b64_json": base64.b64encode(png).decode("ascii")}
            return self._json(200, {"data": [item]})

        if path == "/v1/images/edits":
            png = make_png(96, 96, (180, 130, 70))
            item = {"b64_json": base64.b64encode(png).decode("ascii")}
            return self._json(200, {"data": [item]})

        if path == "/v1/audio/speech":
            self.send_response(200)
            self.send_header("Content-Type", "audio/mpeg")
            self._cors()
            self.end_headers()
            self.wfile.write(b"ID3 mock audio")
            return

        self._json(404, {"error": {"message": "not found"}})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8099)
    args = ap.parse_args()
    srv = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"MockLLM: http://127.0.0.1:{args.port}/v1")
    srv.serve_forever()


if __name__ == "__main__":
    main()
