# -*- coding: utf-8 -*-
"""
Автотесты API «Моего LLM». Поднимают mock-сервер и приложение на свободных
портах с изолированной БД (LLM_DATA_DIR во временной папке).

Запуск: python -m unittest discover -s server/tests -v
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
APP_PY = os.path.join(ROOT, "server", "app.py")
MOCK_PY = os.path.join(ROOT, "tools", "mock_llm.py")
APP_PORT = 8097
MOCK_PORT = 8098
BASE = f"http://127.0.0.1:{APP_PORT}"
MOCK_BASE = f"http://127.0.0.1:{MOCK_PORT}/v1"


def req(method, path, body=None, timeout=60):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if data else {}
    r = urllib.request.Request(BASE + path, data=data, headers=headers,
                               method=method)
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def jreq(method, path, body=None):
    code, raw = req(method, path, body)
    try:
        return code, json.loads(raw)
    except Exception:
        return code, {"_raw": raw[:300].decode("utf-8", "replace")}


def wait_ready(port, path="/api/state", timeout=20):
    end = time.time() + timeout
    while time.time() < end:
        try:
            with urllib.request.urlopen(
                    f"http://127.0.0.1:{port}{path}", timeout=2) as r:
                if r.status == 200:
                    return True
        except Exception:
            time.sleep(0.2)
    return False


def chat_stream(dialog_id, mode="normal"):
    """Возвращает список событий /api/chat до done/error."""
    body = json.dumps({"dialog_id": dialog_id, "mode": mode}).encode()
    r = urllib.request.Request(BASE + "/api/chat", data=body, method="POST",
                               headers={"Content-Type": "application/json"})
    events = []
    with urllib.request.urlopen(r, timeout=120) as resp:
        for line in resp:
            line = line.decode("utf-8", "replace").strip()
            if not line:
                continue
            ev = json.loads(line)
            events.append(ev)
            if ev.get("type") in ("done", "error"):
                break
    return events


LONG_TEXT = "абракадабра " * 120  # ~1320 символов кириллицы ≈ 660 токенов


class TestAPI(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix="llm-test-")
        env = dict(os.environ, LLM_DATA_DIR=cls.tmp)
        # DEVNULL: дочерние серверы не должны держать наш stdout-пайп
        # (иначе пайплайн с tail/pipe зависает даже после выхода тестов)
        cls.mock = subprocess.Popen(
            [sys.executable, MOCK_PY, "--port", str(MOCK_PORT)], env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.app = subprocess.Popen(
            [sys.executable, APP_PY, "--port", str(APP_PORT)], env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if not (wait_ready(MOCK_PORT, "/v1/models") and wait_ready(APP_PORT)):
            cls._kill_all()
            raise RuntimeError("серверы не поднялись (см. вывод запуска вручную)")

    @classmethod
    def _kill_all(cls):
        for p in (getattr(cls, "app", None), getattr(cls, "mock", None)):
            if p is None:
                continue
            p.terminate()
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()

    @classmethod
    def tearDownClass(cls):
        cls._kill_all()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    # ── 01. Настройки ──

    def test_01_settings(self):
        code, s = jreq("GET", "/api/settings")
        self.assertEqual(code, 200)
        self.assertIn("llm", s)
        self.assertNotIn("pin_hash", s)

        code, merged = jreq("POST", "/api/settings", {"llm": {
            "base_url": MOCK_BASE, "api_key": "", "model": "mock-model",
            "max_context": 8192}})
        self.assertEqual(code, 200)
        self.assertEqual(merged["llm"]["base_url"], MOCK_BASE)
        self.assertEqual(merged["llm"]["model"], "mock-model")

        code, r = jreq("GET", "/api/llm/check")
        self.assertEqual(code, 200)
        self.assertTrue(r["ok"], r)

    # ── 02. Чат: стриминг, история ──

    def test_02_chat_stream(self):
        code, d = jreq("POST", "/api/dialogs", {})
        self.assertEqual(code, 200)
        did = d["id"]

        code, _ = jreq("POST", f"/api/dialogs/{did}/messages",
                       {"role": "user", "content": "привет, mock"})
        self.assertEqual(code, 200)

        events = chat_stream(did)
        types = [e["type"] for e in events]
        self.assertIn("delta", types)
        self.assertEqual(types[-1], "done")
        text = "".join(e.get("text", "") for e in events if e["type"] == "delta")
        self.assertIn("mock-ответ", text)

        code, data = jreq("GET", f"/api/dialogs/{did}/messages")
        self.assertEqual(code, 200)
        roles = [m["role"] for m in data["messages"]]
        self.assertEqual(roles, ["user", "assistant"])
        self.assertEqual(data["messages"][-1]["status"], "ok")
        # заголовок подставился из первого сообщения
        self.assertIn("привет", data["dialog"]["title"])

    # ── 03. Повтор и продолжение ──

    def test_03_regenerate_continue(self):
        code, d = jreq("POST", "/api/dialogs", {})
        did = d["id"]
        jreq("POST", f"/api/dialogs/{did}/messages",
             {"role": "user", "content": "вопрос для повтора"})
        chat_stream(did)
        code, data = jreq("GET", f"/api/dialogs/{did}/messages")
        n_before = len(data["messages"])

        events = chat_stream(did, mode="regenerate")
        self.assertEqual([e["type"] for e in events][-1], "done")
        code, data = jreq("GET", f"/api/dialogs/{did}/messages")
        # старый ответ удалён, новый добавлен — количество то же
        self.assertEqual(len(data["messages"]), n_before)

        events = chat_stream(did, mode="continue")
        self.assertEqual([e["type"] for e in events][-1], "done")
        code, data = jreq("GET", f"/api/dialogs/{did}/messages")
        self.assertEqual(len(data["messages"]), n_before + 1)

    # ── 04. Ошибка: модель не настроена ──

    def test_04_chat_error_unconfigured(self):
        jreq("POST", "/api/settings", {"llm": {"model": ""}})
        code, d = jreq("POST", "/api/dialogs", {})
        did = d["id"]
        jreq("POST", f"/api/dialogs/{did}/messages",
             {"role": "user", "content": "проверка ошибки"})
        events = chat_stream(did)
        self.assertEqual(events[-1]["type"], "error")
        self.assertIn("не настроен", events[-1]["text"])
        code, data = jreq("GET", f"/api/dialogs/{did}/messages")
        last = data["messages"][-1]
        self.assertEqual(last["role"], "assistant")
        self.assertEqual(last["status"], "error")
        # возвращаем модель обратно
        jreq("POST", "/api/settings",
             {"llm": {"model": "mock-model", "base_url": MOCK_BASE}})

    # ── 05. Суммаризация ──

    def test_05_summarization(self):
        jreq("POST", "/api/settings", {"llm": {"max_context": 1024}})
        code, d = jreq("POST", "/api/dialogs", {})
        did = d["id"]
        # 8 длинных сообщений: порог 0.5*1024=512 токенов, при этом последние
        # 4 сообщения не должны сжиматься (KEEP_RECENT).
        for i in range(8):
            role = "user" if i % 2 == 0 else "assistant"
            jreq("POST", f"/api/dialogs/{did}/messages",
                 {"role": role, "content": f"Сообщение {i}. " + LONG_TEXT})
        events = chat_stream(did)
        self.assertEqual([e["type"] for e in events][-1], "done")
        code, data = jreq("GET", f"/api/dialogs/{did}/messages")
        summary = data["dialog"]["summary"]
        self.assertTrue(summary, "резюме не появилось")
        self.assertGreater(data["dialog"]["summary_upto"], 0)
        # самое свежее сообщение не должно было попасть в резюме
        self.assertLess(data["dialog"]["summary_upto"],
                        data["messages"][-1]["id"])
        jreq("POST", "/api/settings", {"llm": {"max_context": 8192}})

    # ── 06. Память ──

    def test_06_memories(self):
        code, m = jreq("POST", "/api/memories", {"text": "тестовый факт"})
        self.assertEqual(code, 200)
        mid = m["id"]
        code, items = jreq("GET", "/api/memories")
        self.assertTrue(any(x["id"] == mid for x in items))
        code, _ = jreq("PATCH", f"/api/memories/{mid}", {"active": False})
        self.assertEqual(code, 200)
        code, items = jreq("GET", "/api/memories")
        fact = next(x for x in items if x["id"] == mid)
        self.assertEqual(fact["active"], 0)
        code, _ = jreq("DELETE", f"/api/memories/{mid}")
        self.assertEqual(code, 200)

    # ── 07. ПИН-код ──

    def test_07_pin(self):
        code, r = jreq("POST", "/api/pin/set", {"pin": "12"})
        self.assertEqual(code, 400)  # слишком короткий
        code, r = jreq("POST", "/api/pin/set", {"pin": "1234"})
        self.assertTrue(r["ok"], r)
        code, r = jreq("POST", "/api/pin/verify", {"pin": "9999"})
        self.assertFalse(r["ok"])
        code, r = jreq("POST", "/api/pin/verify", {"pin": "1234"})
        self.assertTrue(r["ok"])
        code, r = jreq("POST", "/api/pin/set", {"pin": "5678"})
        self.assertEqual(code, 400)  # без текущего ПИН — отказ
        code, r = jreq("POST", "/api/pin/set",
                       {"pin": "5678", "current": "1234"})
        self.assertTrue(r["ok"], r)
        code, st = jreq("GET", "/api/state")
        self.assertEqual(st.get("pin_len"), 4)
        code, r = jreq("POST", "/api/pin/remove", {"current": "5678"})
        self.assertTrue(r["ok"], r)
        code, st = jreq("GET", "/api/state")
        self.assertFalse(st["has_pin"])

    # ── 08. Поиск, архив, удаление ──

    def test_08_search_archive_delete(self):
        code, d = jreq("POST", "/api/dialogs", {})
        did = d["id"]
        jreq("POST", f"/api/dialogs/{did}/messages",
             {"role": "user", "content": "уникальное-слово-хреник"})
        code, r = jreq("GET", "/api/search?q=" + urllib.request.quote("хреник"))
        self.assertEqual(code, 200)
        # FTS-сниппет оборачивает совпадение в скобки [хреник], поэтому
        # ищем само слово, а не цельную строку.
        found = any("хреник" in (m.get("snip") or "")
                    for m in r["messages"])
        self.assertTrue(found, "поиск не нашёл сообщение: %r" % r)

        jreq("PATCH", f"/api/dialogs/{did}", {"archived": True})
        code, active = jreq("GET", "/api/dialogs")
        self.assertNotIn(did, [x["id"] for x in active])
        code, archived = jreq("GET", "/api/dialogs?archived=1")
        self.assertIn(did, [x["id"] for x in archived])
        jreq("PATCH", f"/api/dialogs/{did}", {"archived": False})

        jreq("PATCH", f"/api/dialogs/{did}", {"title": "Переименованный"})
        code, data = jreq("GET", f"/api/dialogs/{did}/messages")
        self.assertEqual(data["dialog"]["title"], "Переименованный")

        jreq("DELETE", f"/api/dialogs/{did}")
        code, _ = jreq("GET", f"/api/dialogs/{did}/messages")
        self.assertEqual(code, 404)

    # ── 09. Инструменты ──

    def test_09_tools(self):
        code, r = jreq("POST", "/api/tools/image_gen", {"prompt": "тест"})
        self.assertEqual(code, 200, r)
        self.assertIn("image_url", r)
        img = os.path.join(self.tmp, "images",
                           os.path.basename(r["image_url"]))
        self.assertTrue(os.path.exists(img), "файл картинки не сохранён")

        # поиск выключен — должен честно отказать
        jreq("POST", "/api/settings",
             {"tools": {"web_search": {"enabled": False}}})
        code, r = jreq("POST", "/api/tools/web_search", {"query": "тест"})
        self.assertEqual(code, 400)
        self.assertIn("выключен", r["error"])
        jreq("POST", "/api/settings",
             {"tools": {"web_search": {"enabled": True}}})

        # загрузка картинки
        png = (b"\x89PNG\r\n\x1a\n" + b"\x00" * 40)
        import base64
        code, r = jreq("POST", "/api/upload",
                       {"data": "data:image/png;base64," +
                        base64.b64encode(png).decode()})
        self.assertEqual(code, 200, r)
        self.assertIn("image_url", r)

    # ── 10. Доступность инструментов ──

    def test_10_tools_check(self):
        code, r = jreq("GET", "/api/tools/check")
        self.assertEqual(code, 200)
        self.assertIn("image_gen", r)
        self.assertIn("web_search", r)
        # Честный статус: выключенный инструмент — «выключен»,
        # без противоречивого «ок».
        jreq("POST", "/api/settings",
             {"tools": {"web_search": {"enabled": False}}})
        code, r = jreq("GET", "/api/tools/check")
        self.assertFalse(r["web_search"]["ok"])
        self.assertIn("выключен", r["web_search"]["detail"])
        jreq("POST", "/api/settings",
             {"tools": {"web_search": {"enabled": True}}})
        # Контекст ограничен потолком 32k
        code, s = jreq("POST", "/api/settings",
                       {"llm": {"max_context": 999999}})
        self.assertEqual(s["llm"]["max_context"], 32768)
        jreq("POST", "/api/settings", {"llm": {"max_context": 8192}})


if __name__ == "__main__":
    unittest.main(verbosity=2)
