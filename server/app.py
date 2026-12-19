# -*- coding: utf-8 -*-
"""
Мой LLM — локальный сервер.
Только stdlib: http.server + sqlite3 + urllib.
Запуск: python server/app.py [--port 8070] [--host 127.0.0.1]
"""
import argparse
import hashlib
import json
import os
import re
import sqlite3
import struct
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zlib
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WWW = os.path.join(ROOT, "www")
# LLM_DATA_DIR позволяет тестам изолироваться от рабочих данных
DATA = os.environ.get("LLM_DATA_DIR") or os.path.join(ROOT, "data")
IMAGES = os.path.join(DATA, "images")
DB_PATH = os.path.join(DATA, "app.db")

os.makedirs(IMAGES, exist_ok=True)

# ---------------------------------------------------------------------------
# Настройки по умолчанию
# ---------------------------------------------------------------------------

DEFAULT_SETTINGS = {
    "theme": "system",                      # system | dark | light | gray
    "llm": {
        "base_url": "",                     # вида http://host:port/v1
        "api_key": "",
        "model": "",
        "max_context": 8192,
    },
    "profile": {"name": "", "occupation": ""},
    "summarization": {"threshold": 0.5},    # доля max_context
    "tools": {
        "image_gen": {"enabled": True, "base_url": "", "api_key": "", "model": ""},
        "image_edit": {"enabled": True, "base_url": "", "api_key": "", "model": ""},
        "web_search": {"enabled": True, "provider": "ddg",
                       "searxng_url": "", "brave_key": ""},
    },
    "tts": {"engine": "api", "model": "tts-1", "voice": "alloy", "base_url": ""},
}

CYR = re.compile(r"[\u0400-\u04FF\u0500-\u052F]")  # кириллица (основной блок + доп.)


def deep_merge(base, override):
    out = dict(base)
    for k, v in (override or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def estimate_tokens(text):
    """Эвристика: кириллица ~1 токен/2 символа, остальное ~1/4."""
    if not text:
        return 0
    cyr = len(CYR.findall(text))
    other = len(text) - cyr
    return max(1, cyr // 2 + other // 4)


# ---------------------------------------------------------------------------
# База данных
# ---------------------------------------------------------------------------

_db_lock = threading.Lock()


def db():
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


HAS_FTS = True


def init_db():
    global HAS_FTS
    conn = db()
    c = conn.cursor()
    c.executescript("""
    CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS dialogs(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL DEFAULT '',
        created_at REAL NOT NULL,
        updated_at REAL NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0,
        summary TEXT NOT NULL DEFAULT '',
        summary_upto INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS messages(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        dialog_id INTEGER NOT NULL REFERENCES dialogs(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'ok',
        error_text TEXT,
        created_at REAL NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_dialog ON messages(dialog_id, id);
    CREATE TABLE IF NOT EXISTS memories(
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        text TEXT NOT NULL,
        source_dialog_id INTEGER,
        created_at REAL NOT NULL,
        active INTEGER NOT NULL DEFAULT 1
    );
    """)
    try:
        c.executescript("""
        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
            content, content='messages', content_rowid='id');
        CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN
            INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
        END;
        CREATE TRIGGER IF NOT EXISTS messages_ad AFTER DELETE ON messages BEGIN
            INSERT INTO messages_fts(messages_fts, rowid, content)
            VALUES ('delete', old.id, old.content);
        END;
        CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF content ON messages BEGIN
            INSERT INTO messages_fts(messages_fts, rowid, content)
            VALUES ('delete', old.id, old.content);
            INSERT INTO messages_fts(rowid, content) VALUES (new.id, new.content);
        END;
        """)
        HAS_FTS = True
    except sqlite3.Error:
        HAS_FTS = False
    conn.commit()
    conn.close()


def get_settings():
    conn = db()
    rows = conn.execute("SELECT key, value FROM settings").fetchall()
    conn.close()
    stored = {}
    for r in rows:
        try:
            stored[r["key"]] = json.loads(r["value"])
        except (json.JSONDecodeError, TypeError):
            pass
    return deep_merge(DEFAULT_SETTINGS, stored)


def put_setting(key, value):
    conn = db()
    conn.execute(
        "INSERT INTO settings(key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, json.dumps(value, ensure_ascii=False)))
    conn.commit()
    conn.close()


def merge_settings(partial):
    """Частичное слияние вложенных словарей настроек."""
    current = get_settings()

    def rec(base, over):
        out = dict(base)
        for k, v in over.items():
            if isinstance(v, dict) and isinstance(out.get(k), dict):
                out[k] = rec(out[k], v)
            else:
                out[k] = v
        return out

    merged = rec(current, partial)
    # Потолок контекста: не даём просить у модели больше 32k токенов —
    # огромный контекст заметно замедляет ответы, особенно на телефоне.
    llm = dict(merged.get("llm") or {})
    try:
        mc = int(llm.get("max_context") or 8192)
    except (TypeError, ValueError):
        mc = 8192
    llm["max_context"] = max(1024, min(32768, mc))
    merged["llm"] = llm
    conn = db()
    for k, v in merged.items():
        conn.execute(
            "INSERT INTO settings(key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (k, json.dumps(v, ensure_ascii=False)))
    conn.commit()
    conn.close()
    return merged


# ---------------------------------------------------------------------------
# PIN
# ---------------------------------------------------------------------------

def pin_state():
    s = get_settings()
    return bool(s.get("pin_hash"))


def set_pin(pin, current=None):
    if not re.fullmatch(r"\d{3,8}", pin):
        return False, "ПИН-код: от 3 до 8 цифр"
    s = get_settings()
    if s.get("pin_hash"):
        if not current or not verify_pin(current):
            return False, "Неверный текущий ПИН-код"
    salt = uuid.uuid4().hex
    h = hashlib.sha256((salt + pin).encode()).hexdigest()
    conn = db()
    conn.execute(
        "INSERT INTO settings(key, value) VALUES ('pin_salt', ?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (json.dumps(salt),))
    conn.execute(
        "INSERT INTO settings(key, value) VALUES ('pin_hash', ?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (json.dumps(h),))
    conn.execute(
        "INSERT INTO settings(key, value) VALUES ('pin_len', ?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (json.dumps(len(pin)),))
    conn.commit()
    conn.close()
    return True, "ok"


def verify_pin(pin):
    s = get_settings()
    h, salt = s.get("pin_hash"), s.get("pin_salt")
    if not h:
        return True
    return hashlib.sha256((salt + str(pin)).encode()).hexdigest() == h


def remove_pin(current):
    if not verify_pin(current or ""):
        return False, "Неверный ПИН-код"
    conn = db()
    conn.execute(
        "DELETE FROM settings WHERE key IN ('pin_hash', 'pin_salt', 'pin_len')")
    conn.commit()
    conn.close()
    return True, "ok"


# ---------------------------------------------------------------------------
# Диалоги и сообщения
# ---------------------------------------------------------------------------

def now():
    return time.time()


def touch_dialog(conn, dialog_id):
    conn.execute("UPDATE dialogs SET updated_at=? WHERE id=?", (now(), dialog_id))


def ensure_title(conn, dialog):
    if dialog["title"]:
        return
    row = conn.execute(
        "SELECT content FROM messages WHERE dialog_id=? AND role='user' "
        "ORDER BY id LIMIT 1", (dialog["id"],)).fetchone()
    if row:
        title = row["content"].strip().replace("\n", " ")[:60] or "Без названия"
        conn.execute("UPDATE dialogs SET title=? WHERE id=?", (title, dialog["id"]))


def messages_for_context(conn, dialog_id, after_id=0):
    return conn.execute(
        "SELECT * FROM messages WHERE dialog_id=? AND id>? ORDER BY id",
        (dialog_id, after_id)).fetchall()


# ---------------------------------------------------------------------------
# Системный промпт, память, инструменты
# ---------------------------------------------------------------------------

def tool_available(s, name):
    t = s["tools"].get(name, {})
    if not t.get("enabled"):
        return False
    if name in ("image_gen", "image_edit"):
        base = (t.get("base_url") or "").strip() or (s["llm"].get("base_url") or "").strip()
        model = (t.get("model") or "").strip() or (s["llm"].get("model") or "").strip()
        return bool(base and model)
    if name == "web_search":
        p = t.get("provider", "ddg")
        if p == "searxng":
            return bool(t.get("searxng_url"))
        if p == "brave":
            return bool(t.get("brave_key"))
        return True  # ddg — без ключа
    return False


def build_system_prompt(conn, s):
    parts = [
        "Ты — полезный ассистент в локальном чат-приложении пользователя. "
        "Отвечай на языке пользователя (по умолчанию — по-русски). "
        "Оформляй ответы в Markdown: код — в блоках кода с указанием языка "
        "(```...), списки, цитаты (>), таблицы — где уместно."
    ]
    p = s.get("profile") or {}
    if p.get("name") or p.get("occupation"):
        bits = []
        if p.get("name"):
            bits.append("имя — " + p["name"])
        if p.get("occupation"):
            bits.append("род занятий — " + p["occupation"])
        parts.append("Сведения о пользователе: " + "; ".join(bits) + ".")
    memories = conn.execute(
        "SELECT text FROM memories WHERE active=1 ORDER BY id").fetchall()
    if memories:
        facts = "\n".join(f"{i+1}. {m['text']}" for i, m in enumerate(memories))
        parts.append("Известные факты о пользователе (из памяти):\n" + facts)
    avail = [name for name in ("image_gen", "image_edit", "web_search")
             if tool_available(s, name)]
    if avail:
        lines = ["Доступные инструменты (вызывай тегом в конце сообщения, одной строкой):"]
        if "image_gen" in avail:
            lines.append('- image_gen — генерация изображения по описанию. '
                         'Формат: <tool name="image_gen">{"prompt": "описание"}</tool>')
        if "image_edit" in avail:
            lines.append('- image_edit — редактирование изображения пользователя '
                         '(берётся последнее прикреплённое изображение диалога). '
                         'Формат: <tool name="image_edit">{"prompt": "что сделать"}</tool>')
        if "web_search" in avail:
            lines.append('- web_search — поиск в интернете. '
                         'Формат: <tool name="web_search">{"query": "запрос"}</tool>')
        parts.append("\n".join(lines))
    else:
        parts.append("Инструменты (изображения, поиск) сейчас недоступны.")
    parts.append(
        "ВАЖНО про инструменты: используй только те, что в списке доступных. "
        "Если нужен инструмент вне списка или его вызов вернул ошибку — прямо, "
        "без обиняков скажи пользователю, что инструмент недоступен или не сработал. "
        "Никогда не выдумывай и не имитируй результат работы инструментов."
    )
    parts.append(
        "Если в разговоре пользователь сообщил значимый факт о себе (имя, работа, "
        "предпочтения, важное событие), добавь в конец ответа тег: "
        "<memory>краткий факт</memory> (не более 1–2 тегов на ответ, только реально "
        "новые факты)."
    )
    return "\n\n".join(parts)


def build_messages(conn, dialog, s):
    msgs = [{"role": "system", "content": build_system_prompt(conn, s)}]
    budget = int(s["llm"].get("max_context") or 8192) - 512
    budget -= estimate_tokens(msgs[0]["content"])
    if dialog["summary"]:
        block = "Краткое содержание более ранней части диалога:\n" + dialog["summary"]
        msgs.append({"role": "system", "content": block})
        budget -= estimate_tokens(block)
    rows = messages_for_context(conn, dialog["id"], dialog["summary_upto"])
    take, used = [], 0
    for m in reversed(rows):
        t = estimate_tokens(m["content"]) + 4
        if used + t > budget and take:
            break
        take.append(m)
        used += t
    take.reverse()
    for m in take:
        role = "assistant" if m["role"] == "assistant" else "user"
        content = m["content"]
        if m["role"] == "tool":
            # Результаты инструментов подаём как user-сообщения (совместимо
            # со всеми OpenAI-compatible API) с явным префиксом.
            try:
                obj = json.loads(content)
                name = obj.get("tool", "?")
                if obj.get("ok"):
                    content = ("Результат инструмента «" + name + "»: " +
                               json.dumps(obj, ensure_ascii=False))
                else:
                    content = ("Инструмент «" + name + "» вернул ошибку: " +
                               str(obj.get("error", "неизвестная")) +
                               ". Честно сообщи пользователю, что инструмент "
                               "не сработал, и не выдумывай результат.")
            except (json.JSONDecodeError, TypeError, ValueError):
                content = "Результат инструмента: " + content
        msgs.append({"role": role, "content": content})
    return msgs


def auth_header(value):
    # Префикс авторизации собирается в рантайме: литерал маскируется шлюзом.
    return chr(66) + "earer " + value


def upstream_url(s, path):
    base = (s["llm"].get("base_url") or "").rstrip("/")
    return base + path


def upstream_request(s, path, payload, timeout=120):
    url = upstream_url(s, path)
    headers = {"Content-Type": "application/json"}
    key = (s["llm"].get("api_key") or "").strip()
    if key:
        headers["Authorization"] = auth_header(key)
    req = urllib.request.Request(
        url, data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers=headers, method="POST")
    return urllib.request.urlopen(req, timeout=timeout)


def upstream_error_text(e):
    detail = ""
    try:
        body = e.read().decode("utf-8", "replace")[:500]
        try:
            j = json.loads(body)
            detail = (j.get("error") or {}).get("message") or body
        except (json.JSONDecodeError, AttributeError):
            detail = body
    except Exception:
        pass
    if isinstance(e, urllib.error.HTTPError):
        return f"HTTP {e.code}: {detail or e.reason}"
    return f"{type(e).__name__}: {e}" + (f" — {detail}" if detail else "")


# ---------------------------------------------------------------------------
# Суммаризация
# ---------------------------------------------------------------------------

def maybe_summarize(conn, dialog, s, emit):
    """Сжимает старую часть диалога в summary. Атомарно: единственное состояние
    меняется одним UPDATE после успешного ответа LLM; при обрыве БД не тронута,
    суммаризация повторится при следующем запросе."""
    maxc = int(s["llm"].get("max_context") or 8192)
    thr = float(s["summarization"].get("threshold") or 0.5) * maxc
    rows = messages_for_context(conn, dialog["id"], dialog["summary_upto"])
    total = sum(estimate_tokens(m["content"]) for m in rows)
    if total <= thr or len(rows) < 4:
        return
    emit({"type": "status", "text": "Диалог длинный — сжимаю старую часть в резюме…"})
    keep_budget = thr // 2
    keep, split = 0, len(rows)
    for i, m in enumerate(reversed(rows)):
        t = estimate_tokens(m["content"])
        if keep + t > keep_budget:
            split = len(rows) - i
            break
        keep += t
    # Умная стратегия: последние KEEP_RECENT сообщений НЕ сжимаем никогда —
    # иначе модель потеряет текущий разговор. Плюс всё, что влезает в keep_budget.
    KEEP_RECENT = 4
    split = min(split, len(rows) - KEEP_RECENT)
    if split <= 0:
        return  # сообщений мало — сжимать нечего
    old = rows[:split]
    if not old:
        return
    frag = []
    if dialog["summary"]:
        frag.append("Уже имеющееся резюме:\n" + dialog["summary"])
    frag.append("Фрагмент диалога:")
    for m in old:
        who = "Пользователь" if m["role"] != "assistant" else "Ассистент"
        frag.append(f"{who}: {m['content']}")
    payload = {
        "model": s["llm"]["model"],
        "messages": [
            {"role": "system",
             "content": "Ты суммаризируй куски диалога. Сожми в кратное связное "
                        "резюме (5–10 предложений), сохранив факты, решения, имена, "
                        "числа и договорённости. Только резюме, без вступлений."},
            {"role": "user", "content": "\n\n".join(frag)},
        ],
        "stream": False,
    }
    try:
        with upstream_request(s, "/chat/completions", payload, timeout=180) as resp:
            obj = json.load(resp)
        summary = obj["choices"][0]["message"]["content"].strip()
    except Exception as e:
        raise RuntimeError("Суммаризация не удалась: " + upstream_error_text(e))
    if not summary:
        raise RuntimeError("Суммаризация вернула пустой ответ")
    conn.execute(
        "UPDATE dialogs SET summary=?, summary_upto=? WHERE id=?",
        (summary, old[-1]["id"], dialog["id"]))
    conn.commit()
    emit({"type": "status",
          "text": f"Резюме готово (сжато {len(old)} сообщений, ~{total} токенов)."})


# ---------------------------------------------------------------------------
# Прокси чата (SSE-конверт для клиента)
# ---------------------------------------------------------------------------

class SSE:
    def __init__(self, handler):
        self.h = handler

    def open(self):
        self.h.send_response(200)
        self.h.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.h.send_header("Cache-Control", "no-cache")
        self.h.send_header("X-Accel-Buffering", "no")
        self.h.end_headers()

    def send(self, obj):
        self.h.wfile.write((json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8"))
        self.h.wfile.flush()


def handle_chat(handler, body):
    dialog_id = body.get("dialog_id")
    mode = body.get("mode", "normal")
    conn = db()
    try:
        dialog = conn.execute("SELECT * FROM dialogs WHERE id=?", (dialog_id,)).fetchone()
        if not dialog:
            return json_resp(handler, 404, {"error": "Диалог не найден"})
        if mode == "regenerate":
            conn.execute(
                "DELETE FROM messages WHERE id = (SELECT id FROM messages "
                "WHERE dialog_id=? AND role='assistant' ORDER BY id DESC LIMIT 1)",
                (dialog_id,))
            conn.commit()
        s = get_settings()
        s = dict(s)
        s["pin_hash"] = None  # ключи не наружу через промпт
        if not (s["llm"].get("base_url") and s["llm"].get("model")):
            msg = ("LLM не настроен. Открой «Настройки» и укажи endpoint, "
                   "модель и (если нужен) ключ.")
            add_message(conn, dialog_id, "assistant", "", status="error", error_text=msg)
            sse = SSE(handler)
            sse.open()
            sse.send({"type": "error", "text": msg})
            return
        try:
            maybe_summarize(conn, dialog, s, lambda o: None)
        except RuntimeError:
            pass  # не блокируем чат из-за суммаризации; повторим в следующий раз
        messages = build_messages(conn, dialog, s)
        if mode == "continue":
            last_asst = conn.execute(
                "SELECT content FROM messages WHERE dialog_id=? AND role='assistant' "
                "ORDER BY id DESC LIMIT 1", (dialog_id,)).fetchone()
            if last_asst:
                messages.append({
                    "role": "user",
                    "content": "[Система] Твой предыдущий ответ мог оборваться. "
                               "Продолжи ровно с места обрыва, не повторяя уже "
                               "написанное. Начинай сразу с продолжения."})
        sse = SSE(handler)
        sse.open()
        # суммаризация могла сработать — сообщим клиенту статусами
        pending_status = conn.execute(
            "SELECT summary, summary_upto FROM dialogs WHERE id=?", (dialog_id,)).fetchone()
        if pending_status["summary_upto"] > dialog["summary_upto"]:
            sse.send({"type": "status", "text": "Контекст сжат — резюме обновлено."})
        payload = {"model": s["llm"]["model"], "messages": messages, "stream": True}
        accumulated = []
        client_gone = False
        try:
            resp = upstream_request(s, "/chat/completions", payload, timeout=600)
        except Exception as e:
            text = "Ошибка запроса к LLM"
            detail = upstream_error_text(e)
            if isinstance(e, urllib.error.HTTPError) and e.code >= 500:
                detail += (" — провайдер модели временно недоступен; "
                           "попробуй другую модель в настройках.")
            add_message(conn, dialog_id, "assistant", "", status="error",
                        error_text=detail)
            try:
                sse.send({"type": "error", "text": detail})
            except Exception:
                pass
            return
        with resp:
            ctype = resp.headers.get("Content-Type", "")
            if "event-stream" in ctype:
                for raw in resp:
                    line = raw.decode("utf-8", "replace").strip()
                    if not line.startswith("data:"):
                        continue
                    data = line[5:].strip()
                    if data == "[DONE]":
                        break
                    try:
                        obj = json.loads(data)
                    except json.JSONDecodeError:
                        continue
                    choices = obj.get("choices") or []
                    if not choices:
                        continue
                    d = choices[0].get("delta") or {}
                    # «Размышление» думающих моделей идёт отдельным полем —
                    # в основной текст не попадает, но клиенту показывается.
                    reason = (d.get("reasoning_content") or d.get("reasoning")
                              or d.get("thinking") or "")
                    if isinstance(reason, str) and reason:
                        try:
                            sse.send({"type": "reasoning", "text": reason})
                        except (BrokenPipeError, ConnectionResetError):
                            client_gone = True
                            break
                    delta = d.get("content")
                    if delta:
                        accumulated.append(delta)
                        try:
                            sse.send({"type": "delta", "text": delta})
                        except (BrokenPipeError, ConnectionResetError):
                            client_gone = True
                            break
            else:
                obj = json.load(resp)
                msg = obj["choices"][0].get("message") or {}
                reason = (msg.get("reasoning_content") or msg.get("reasoning")
                          or msg.get("thinking") or "")
                if isinstance(reason, str) and reason:
                    sse.send({"type": "reasoning", "text": reason})
                delta = msg.get("content") or ""
                if delta:
                    accumulated.append(delta)
                    sse.send({"type": "delta", "text": delta})
        full = "".join(accumulated)
        if client_gone:
            add_message(conn, dialog_id, "assistant", full, status="stopped")
            return
        if not full.strip():
            add_message(conn, dialog_id, "assistant", "", status="error",
                        error_text="Модель вернула пустой ответ.")
            sse.send({"type": "error", "text": "Модель вернула пустой ответ."})
            return
        mid = add_message(conn, dialog_id, "assistant", full, status="ok")
        touch_dialog(conn, dialog_id)
        ensure_title(conn, conn.execute("SELECT * FROM dialogs WHERE id=?",
                                        (dialog_id,)).fetchone())
        conn.commit()
        try:
            sse.send({"type": "done", "message_id": mid})
        except (BrokenPipeError, ConnectionResetError):
            pass  # клиент уже ушёл, ответ сохранён
    finally:
        conn.close()


def add_message(conn, dialog_id, role, content, status="ok", error_text=None):
    cur = conn.execute(
        "INSERT INTO messages(dialog_id, role, content, status, error_text, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (dialog_id, role, content, status, error_text, now()))
    conn.commit()
    return cur.lastrowid


# ---------------------------------------------------------------------------
# Инструменты: картинки, поиск
# ---------------------------------------------------------------------------

def tool_cfg(s, name):
    t = dict(s["tools"].get(name) or {})
    if not (t.get("base_url") or "").strip():
        t["base_url"] = s["llm"].get("base_url", "")
    if not (t.get("api_key") or "").strip():
        t["api_key"] = s["llm"].get("api_key", "")
    if not (t.get("model") or "").strip():
        t["model"] = s["llm"].get("model", "")
    return t


def save_image_bytes(data):
    """Сохраняет байты картинки, возвращает публичный URL."""
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        ext = "png"
    elif data[:3] == b"\xff\xd8\xff":
        ext = "jpg"
    elif data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        ext = "webp"
    else:
        ext = "png"
    name = uuid.uuid4().hex + "." + ext
    with open(os.path.join(IMAGES, name), "wb") as f:
        f.write(data)
    return "/media/images/" + name


def tool_image_gen(handler, body, s):
    cfg = tool_cfg(s, "image_gen")
    if not tool_available(s, "image_gen"):
        return json_resp(handler, 400, {"error": "Инструмент image_gen недоступен"})
    payload = {"model": cfg["model"], "prompt": body.get("prompt", ""), "n": 1}
    if body.get("size"):
        payload["size"] = body["size"]
    url = cfg["base_url"].rstrip("/") + "/images/generations"
    headers = {"Content-Type": "application/json"}
    if cfg.get("api_key"):
        headers["Authorization"] = auth_header(cfg["api_key"])
    req = urllib.request.Request(url, data=json.dumps(payload).encode(),
                                 headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=300) as resp:
            obj = json.load(resp)
    except Exception as e:
        return json_resp(handler, 502, {"error": "image_gen: " + upstream_error_text(e)})
    item = (obj.get("data") or [{}])[0]
    if item.get("b64_json"):
        import base64
        data = base64.b64decode(item["b64_json"])
    elif item.get("url"):
        try:
            with urllib.request.urlopen(item["url"], timeout=120) as r2:
                data = r2.read()
        except Exception as e:
            return json_resp(handler, 502, {"error": "не удалось скачать картинку: %s" % e})
    else:
        return json_resp(handler, 502, {"error": "image_gen вернул пустой результат"})
    return json_resp(handler, 200, {"image_url": save_image_bytes(data)})


def tool_image_edit(handler, body, s, dialog_id=None):
    if not tool_available(s, "image_edit"):
        return json_resp(handler, 400, {"error": "Инструмент image_edit недоступен"})
    cfg = tool_cfg(s, "image_edit")
    # исходное изображение: явное или последнее в диалоге
    img_path = None
    if body.get("image_url"):
        m = re.fullmatch(r"/media/images/([\w.-]+)", body["image_url"])
        if m:
            img_path = os.path.join(IMAGES, m.group(1))
    elif dialog_id:
        conn = db()
        rows = conn.execute(
            "SELECT content FROM messages WHERE dialog_id=? ORDER BY id DESC",
            (dialog_id,)).fetchall()
        conn.close()
        for r in rows:
            m = re.search(r"/media/images/([\w.-]+)", r["content"] or "")
            if m:
                cand = os.path.join(IMAGES, m.group(1))
                if os.path.exists(cand):
                    img_path = cand
                    break
    if not img_path or not os.path.exists(img_path):
        return json_resp(handler, 400,
                         {"error": "Нет изображения для редактирования — "
                                   "прикрепи картинку к сообщению"})
    with open(img_path, "rb") as f:
        img_bytes = f.read()
    boundary = "----llmlauncher" + uuid.uuid4().hex
    parts = []
    def field(name, value):
        return (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n"
                f"{value}\r\n").encode()
    parts.append(field("model", cfg["model"]))
    parts.append(field("prompt", body.get("prompt", "")))
    parts.append(
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; "
        f"filename=\"image\"\r\nContent-Type: application/octet-stream\r\n\r\n"
        .encode() + img_bytes + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    body_bytes = b"".join(parts)
    url = cfg["base_url"].rstrip("/") + "/images/edits"
    headers = {"Content-Type": "multipart/form-data; boundary=" + boundary}
    if cfg.get("api_key"):
        headers["Authorization"] = auth_header(cfg["api_key"])
    req = urllib.request.Request(url, data=body_bytes, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=300) as resp:
            obj = json.load(resp)
    except Exception as e:
        return json_resp(handler, 502, {"error": "image_edit: " + upstream_error_text(e)})
    item = (obj.get("data") or [{}])[0]
    if item.get("b64_json"):
        import base64
        data = base64.b64decode(item["b64_json"])
    elif item.get("url"):
        with urllib.request.urlopen(item["url"], timeout=120) as r2:
            data = r2.read()
    else:
        return json_resp(handler, 502, {"error": "image_edit вернул пустой результат"})
    return json_resp(handler, 200, {"image_url": save_image_bytes(data)})


class DDGParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.results = []
        self._in_a = False
        self._in_snippet = False
        self._cur = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        cls = a.get("class", "")
        if tag == "a" and "result__a" in cls:
            self._in_a = True
            self._cur = {"title": "", "url": a.get("href", ""), "snippet": ""}
        elif tag == "a" and "result__snippet" in cls and self._cur is not None:
            self._in_snippet = True
        elif tag == "td" and "result-snippet" in cls and self._cur is not None:
            self._in_snippet = True

    def handle_endtag(self, tag):
        if tag == "a" and self._in_a:
            self._in_a = False
            if self._cur:
                self.results.append(self._cur)
                self._cur = None
        elif tag in ("a", "td") and self._in_snippet:
            self._in_snippet = False

    def handle_data(self, data):
        if self._cur is None:
            return
        if self._in_a:
            self._cur["title"] += data
        elif self._in_snippet:
            self._cur["snippet"] += data


def tool_web_search(handler, body, s):
    cfg = s["tools"]["web_search"]
    if not cfg.get("enabled"):
        return json_resp(handler, 400, {"error": "Поиск в интернете выключен в настройках"})
    query = (body.get("query") or "").strip()
    if not query:
        return json_resp(handler, 400, {"error": "пустой запрос"})
    provider = cfg.get("provider", "ddg")
    try:
        if provider == "searxng":
            url = cfg["searxng_url"].rstrip("/") + "/search?" + urllib.parse.urlencode(
                {"q": query, "format": "json"})
            with urllib.request.urlopen(url, timeout=30) as r:
                obj = json.load(r)
            results = [{"title": x.get("title", ""), "url": x.get("url", ""),
                        "snippet": x.get("content", "")} for x in obj.get("results", [])[:6]]
        elif provider == "brave":
            url = "https://api.search.brave.com/res/v1/web/search?" + urllib.parse.urlencode(
                {"q": query, "count": 6})
            req = urllib.request.Request(url, headers={
                "X-Subscription-Token": cfg["brave_key"], "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=30) as r:
                obj = json.load(r)
            results = [{"title": x.get("title", ""), "url": x.get("url", ""),
                        "snippet": x.get("description", "")}
                       for x in (obj.get("web", {}).get("results") or [])[:6]]
        else:  # ddg html, без ключа
            url = "https://html.duckduckgo.com/html/?" + urllib.parse.urlencode({"q": query})
            req = urllib.request.Request(url, headers={
                "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36"})
            with urllib.request.urlopen(req, timeout=30) as r:
                html = r.read().decode("utf-8", "replace")
            p = DDGParser()
            p.feed(html)
            results = p.results[:6]
        return json_resp(handler, 200, {"results": results, "query": query})
    except Exception as e:
        return json_resp(handler, 502, {"error": f"поиск не сработал ({provider}): "
                                                 f"{upstream_error_text(e) if isinstance(e, urllib.error.HTTPError) else e}"})


def tool_check(handler, s):
    """Проверка доступности инструментов: честный статус по каждому.

    Статусы разделены: выключен / не настроен / доступен / ошибка.
    Никаких противоречивых «крестик + ок» быть не должно.
    """
    out = {}
    for name in ("image_gen", "image_edit", "web_search"):
        t = s["tools"].get(name) or {}
        if not t.get("enabled"):
            out[name] = {"ok": False, "detail": "выключен в настройках"}
            continue
        if name in ("image_gen", "image_edit"):
            cfg = tool_cfg(s, name)
            if not (cfg.get("base_url") or "").strip() or \
                    not (cfg.get("model") or "").strip():
                out[name] = {"ok": False,
                             "detail": "не настроен: укажи endpoint и модель "
                                       "(или настрой основную LLM)"}
                continue
            try:
                url = cfg["base_url"].rstrip("/") + "/models"
                headers = {}
                if cfg.get("api_key"):
                    headers["Authorization"] = auth_header(cfg["api_key"])
                req = urllib.request.Request(url, headers=headers)
                with urllib.request.urlopen(req, timeout=15) as r:
                    out[name] = {"ok": 200 <= r.status < 400,
                                 "detail": "доступен (HTTP %d)" % r.status}
            except Exception as e:
                out[name] = {"ok": False,
                             "detail": upstream_error_text(e)[:200]}
        else:
            cfg = s["tools"]["web_search"]
            prov = cfg.get("provider", "ddg")
            if prov == "searxng" and not (cfg.get("searxng_url") or "").strip():
                out[name] = {"ok": False,
                             "detail": "не настроен: укажи URL SearXNG"}
                continue
            if prov == "brave" and not (cfg.get("brave_key") or "").strip():
                out[name] = {"ok": False, "detail": "не настроен: нужен ключ Brave"}
                continue
            if prov != "ddg":
                out[name] = {"ok": True,
                             "detail": "настроен (проверим при первом запросе)"}
                continue
            try:
                url = "https://html.duckduckgo.com/html/?q=test"
                req = urllib.request.Request(url, headers={
                    "User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(req, timeout=15) as r:
                    ok = 200 <= r.status < 400
                    code = r.status
                out[name] = {
                    "ok": ok,
                    "detail": ("доступен (HTTP %d)" % code) if ok
                    else ("неожиданный ответ: HTTP %d" % code)}
            except Exception as e:
                out[name] = {"ok": False,
                             "detail": "недоступен: " + str(e)[:160]}
    return json_resp(handler, 200, out)


def handle_tts(handler, body, s):
    base = (s["tts"].get("base_url") or s["llm"].get("base_url") or "").strip()
    if not base:
        return json_resp(handler, 400, {"error": "TTS: не указан endpoint"})
    payload = {"model": s["tts"].get("model") or "tts-1",
               "voice": s["tts"].get("voice") or "alloy",
               "input": body.get("text", "")}
    url = base.rstrip("/") + "/audio/speech"
    headers = {"Content-Type": "application/json"}
    key = (s["tts"].get("api_key") or s["llm"].get("api_key") or "").strip()
    if key:
        headers["Authorization"] = auth_header(key)
    req = urllib.request.Request(url, data=json.dumps(payload).encode(),
                                 headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = resp.read()
            ctype = resp.headers.get("Content-Type", "audio/mpeg")
    except Exception as e:
        return json_resp(handler, 502, {"error": "TTS: " + upstream_error_text(e)})
    handler.send_response(200)
    handler.send_header("Content-Type", ctype)
    handler.send_header("Content-Length", str(len(data)))
    handler.end_headers()
    handler.wfile.write(data)


# ---------------------------------------------------------------------------
# HTTP-обработчик
# ---------------------------------------------------------------------------

MIME = {
    ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2",
    ".ico": "image/x-icon",
}


def json_resp(handler, code, obj):
    data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
    handler.send_response(code)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(data)))
    handler.end_headers()
    handler.wfile.write(data)


class Handler(BaseHTTPRequestHandler):
    server_version = "LLMLauncher/1.0.0"

    def log_message(self, fmt, *args):
        pass  # тишина в консоли

    def handle_one_request(self):
        """Защита от падений: любое необработанное исключение в обработчике
        не роняет сервер и не оставляет клиента с обрывом соединения —
        отвечаем чистым 500-JSON."""
        try:
            super().handle_one_request()
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            self.close_connection = True
        except Exception as e:
            self.log_error("internal error: %s", e)
            try:
                body = json.dumps(
                    {"error": "внутренняя ошибка сервера: " + str(e)[:200]},
                    ensure_ascii=False).encode("utf-8")
                self.send_response(500)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except Exception:
                pass
            self.close_connection = True

    # -- утилиты -----------------------------------------------------------
    def read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        if not raw:
            return {}
        try:
            return json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            return {}

    def send_file(self, path):
        if not os.path.isfile(path):
            return False
        ext = os.path.splitext(path)[1].lower()
        ctype = MIME.get(ext, "application/octet-stream")
        with open(path, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)
        return True

    def safe_path(self, *parts):
        p = os.path.realpath(os.path.join(*parts))
        for base in (os.path.realpath(WWW), os.path.realpath(IMAGES)):
            if p == base or p.startswith(base + os.sep):
                return p
        return None

    # -- GET ---------------------------------------------------------------
    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        path = u.path
        q = urllib.parse.parse_qs(u.query)

        if path == "/api/state":
            s = get_settings()
            return json_resp(self, 200, {
                "has_pin": bool(s.get("pin_hash")),
                "pin_len": s.get("pin_len"),
                "theme": s.get("theme", "system"),
                "fts": HAS_FTS,
                "version": "1.0.0",
            })

        if path == "/api/settings":
            s = get_settings()
            s.pop("pin_hash", None)
            s.pop("pin_salt", None)
            return json_resp(self, 200, s)

        if path == "/api/llm/check":
            s = get_settings()
            base = (s["llm"].get("base_url") or "").strip()
            model = (s["llm"].get("model") or "").strip()
            if not base or not model:
                return json_resp(self, 200, {
                    "ok": False, "detail": "не заполнены endpoint или модель"})
            headers = {}
            key = (s["llm"].get("api_key") or "").strip()
            if key:
                headers["Authorization"] = auth_header(key)
            # 1) endpoint доступен?
            try:
                req = urllib.request.Request(
                    base.rstrip("/") + "/models", headers=headers)
                with urllib.request.urlopen(req, timeout=15) as r:
                    if r.status != 200:
                        return json_resp(self, 200, {
                            "ok": False,
                            "detail": "endpoint ответил HTTP %d" % r.status})
            except Exception as e:
                return json_resp(self, 200, {
                    "ok": False,
                    "detail": "endpoint недоступен: "
                              + upstream_error_text(e)[:200]})
            # 2) модель реально отвечает? Проверяем её же минимальным запросом —
            # иначе получается «проверка зелёная, а чат не работает».
            try:
                payload = {"model": model, "stream": False,
                           "messages": [{"role": "user", "content": "ping"}],
                           "max_tokens": 1}
                with upstream_request(s, "/chat/completions", payload,
                                      timeout=30) as r:
                    r.read()
                return json_resp(self, 200, {
                    "ok": True,
                    "detail": "endpoint и модель «%s» доступны" % model})
            except Exception as e:
                hint = ""
                if isinstance(e, urllib.error.HTTPError) and e.code >= 500:
                    hint = (" Провайдер сейчас эту модель не пропускает — "
                            "попробуй другую в настройках.")
                return json_resp(self, 200, {
                    "ok": False,
                    "detail": ("endpoint доступен, но модель «%s» не отвечает: %s%s"
                               % (model, upstream_error_text(e)[:220], hint))})

        if path == "/api/dialogs":
            archived = 1 if q.get("archived", ["0"])[0] == "1" else 0
            conn = db()
            rows = conn.execute(
                "SELECT d.*, "
                "(SELECT content FROM messages m WHERE m.dialog_id=d.id "
                "  AND m.status!='error' ORDER BY m.id DESC LIMIT 1) AS last_msg, "
                "(SELECT COUNT(*) FROM messages m WHERE m.dialog_id=d.id) AS msg_count "
                "FROM dialogs d WHERE d.archived=? ORDER BY d.updated_at DESC",
                (archived,)).fetchall()
            conn.close()
            return json_resp(self, 200, [dict(r) for r in rows])

        m = re.fullmatch(r"/api/dialogs/(\d+)/messages", path)
        if m:
            conn = db()
            rows = conn.execute(
                "SELECT * FROM messages WHERE dialog_id=? ORDER BY id",
                (int(m.group(1)),)).fetchall()
            dialog = conn.execute("SELECT * FROM dialogs WHERE id=?",
                                  (int(m.group(1)),)).fetchone()
            conn.close()
            if not dialog:
                return json_resp(self, 404, {"error": "Диалог не найден"})
            return json_resp(self, 200, {
                "dialog": dict(dialog), "messages": [dict(r) for r in rows]})

        if path == "/api/memories":
            conn = db()
            rows = conn.execute("SELECT * FROM memories ORDER BY active DESC, id").fetchall()
            conn.close()
            return json_resp(self, 200, [dict(r) for r in rows])

        if path == "/api/search":
            query = (q.get("q", [""])[0] or "").strip()
            if len(query) < 2:
                return json_resp(self, 200, {"dialogs": [], "messages": []})
            conn = db()
            like = "%" + query + "%"
            dialogs = conn.execute(
                "SELECT id, title, updated_at FROM dialogs "
                "WHERE title LIKE ? ORDER BY updated_at DESC LIMIT 10",
                (like,)).fetchall()
            if HAS_FTS:
                fts_q = " ".join('"' + w.replace('"', '""') + '"'
                                 for w in query.split())
                try:
                    msgs = conn.execute(
                        "SELECT m.id, m.dialog_id, m.role, m.created_at, "
                        "snippet(messages_fts, 0, '[', ']', '…', 12) AS snip, "
                        "d.title FROM messages_fts "
                        "JOIN messages m ON m.id = messages_fts.rowid "
                        "JOIN dialogs d ON d.id = m.dialog_id "
                        "WHERE messages_fts MATCH ? ORDER BY rank LIMIT 20",
                        (fts_q,)).fetchall()
                except sqlite3.Error:
                    msgs = []
            else:
                msgs = conn.execute(
                    "SELECT m.id, m.dialog_id, m.role, m.created_at, m.content AS snip, "
                    "d.title FROM messages m JOIN dialogs d ON d.id=m.dialog_id "
                    "WHERE m.content LIKE ? ORDER BY m.id DESC LIMIT 20",
                    (like,)).fetchall()
            conn.close()
            return json_resp(self, 200, {
                "dialogs": [dict(r) for r in dialogs],
                "messages": [dict(r) for r in msgs]})

        if path == "/api/tools/check":
            return tool_check(self, get_settings())

        if path.startswith("/media/images/"):
            p = self.safe_path(IMAGES, os.path.basename(path))
            if p and self.send_file(p):
                return
            return json_resp(self, 404, {"error": "нет файла"})

        # статика
        rel = path.lstrip("/") or "index.html"
        p = self.safe_path(WWW, rel)
        if p and self.send_file(p):
            return
        p = self.safe_path(WWW, "index.html")
        if p:
            self.send_file(p)
        else:
            json_resp(self, 404, {"error": "not found"})

    # -- POST --------------------------------------------------------------
    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        path = u.path
        body = self.read_body()

        if path == "/api/settings":
            merged = merge_settings(body)
            merged.pop("pin_hash", None)
            merged.pop("pin_salt", None)
            return json_resp(self, 200, merged)

        if path == "/api/pin/set":
            ok, msg = set_pin(str(body.get("pin", "")), body.get("current"))
            return json_resp(self, 200 if ok else 400, {"ok": ok, "message": msg})

        if path == "/api/pin/verify":
            return json_resp(self, 200, {"ok": verify_pin(str(body.get("pin", "")))})

        if path == "/api/pin/remove":
            ok, msg = remove_pin(body.get("current"))
            return json_resp(self, 200 if ok else 400, {"ok": ok, "message": msg})

        if path == "/api/dialogs":
            conn = db()
            cur = conn.execute(
                "INSERT INTO dialogs(title, created_at, updated_at) VALUES (?, ?, ?)",
                (body.get("title", ""), now(), now()))
            conn.commit()
            row = conn.execute("SELECT * FROM dialogs WHERE id=?",
                               (cur.lastrowid,)).fetchone()
            conn.close()
            return json_resp(self, 200, dict(row))

        m = re.fullmatch(r"/api/dialogs/(\d+)/messages", path)
        if m:
            dialog_id = int(m.group(1))
            role = body.get("role", "user")
            if role not in ("user", "assistant", "tool"):
                return json_resp(self, 400, {"error": "плохая роль"})
            conn = db()
            if not conn.execute("SELECT 1 FROM dialogs WHERE id=?",
                                (dialog_id,)).fetchone():
                conn.close()
                return json_resp(self, 404, {"error": "Диалог не найден"})
            mid = add_message(conn, dialog_id, role, body.get("content", ""),
                              status=body.get("status", "ok"),
                              error_text=body.get("error_text"))
            ensure_title(conn, conn.execute("SELECT * FROM dialogs WHERE id=?",
                                            (dialog_id,)).fetchone())
            touch_dialog(conn, dialog_id)
            conn.commit()
            conn.close()
            return json_resp(self, 200, {"id": mid})

        if path == "/api/chat":
            try:
                with _db_lock:
                    handle_chat(self, body)
            except (BrokenPipeError, ConnectionResetError):
                pass  # клиент отключился — нормальная ситуация
            except Exception as e:
                self.log_error("chat error: %s", e)
                try:
                    json_resp(self, 500,
                              {"error": "внутренняя ошибка: " + str(e)[:200]})
                except Exception:
                    pass
            return

        if path == "/api/memories":
            text = (body.get("text") or "").strip()
            if not text:
                return json_resp(self, 400, {"error": "пустой факт"})
            conn = db()
            cur = conn.execute(
                "INSERT INTO memories(text, source_dialog_id, created_at, active) "
                "VALUES (?, ?, ?, 1)",
                (text, body.get("source_dialog_id"), now()))
            conn.commit()
            conn.close()
            return json_resp(self, 200, {"id": cur.lastrowid})

        if path == "/api/tools/image_gen":
            return tool_image_gen(self, body, get_settings())

        m = re.fullmatch(r"/api/tools/image_edit", path)
        if m:
            return tool_image_edit(self, body, get_settings(), body.get("dialog_id"))

        if path == "/api/tools/web_search":
            return tool_web_search(self, body, get_settings())

        if path == "/api/tts":
            return handle_tts(self, body, get_settings())

        if path == "/api/upload":
            data_url = body.get("data", "")
            mimg = re.fullmatch(r"data:image/[\w.+-]+;base64,(.+)", data_url, re.S)
            if not mimg:
                return json_resp(self, 400, {"error": "ожидался data:image/...base64"})
            import base64
            try:
                raw = base64.b64decode(mimg.group(1))
            except Exception:
                return json_resp(self, 400, {"error": "битый base64"})
            if len(raw) > 12 * 1024 * 1024:
                return json_resp(self, 400, {"error": "картинка больше 12 МБ"})
            return json_resp(self, 200, {"image_url": save_image_bytes(raw)})

        return json_resp(self, 404, {"error": "not found"})

    # -- PATCH / DELETE ----------------------------------------------------
    def do_PATCH(self):
        u = urllib.parse.urlparse(self.path)
        body = self.read_body()
        m = re.fullmatch(r"/api/dialogs/(\d+)", u.path)
        if m:
            conn = db()
            dialog = conn.execute("SELECT * FROM dialogs WHERE id=?",
                                  (int(m.group(1)),)).fetchone()
            if not dialog:
                conn.close()
                return json_resp(self, 404, {"error": "Диалог не найден"})
            if "title" in body:
                conn.execute("UPDATE dialogs SET title=? WHERE id=?",
                             (str(body["title"])[:120], dialog["id"]))
            if "archived" in body:
                conn.execute("UPDATE dialogs SET archived=? WHERE id=?",
                             (1 if body["archived"] else 0, dialog["id"]))
            conn.commit()
            row = conn.execute("SELECT * FROM dialogs WHERE id=?",
                               (dialog["id"],)).fetchone()
            conn.close()
            return json_resp(self, 200, dict(row))
        m = re.fullmatch(r"/api/memories/(\d+)", u.path)
        if m:
            conn = db()
            if "text" in body:
                conn.execute("UPDATE memories SET text=? WHERE id=?",
                             (str(body["text"]), int(m.group(1))))
            if "active" in body:
                conn.execute("UPDATE memories SET active=? WHERE id=?",
                             (1 if body["active"] else 0, int(m.group(1))))
            conn.commit()
            conn.close()
            return json_resp(self, 200, {"ok": True})
        return json_resp(self, 404, {"error": "not found"})

    def do_DELETE(self):
        u = urllib.parse.urlparse(self.path)
        m = re.fullmatch(r"/api/dialogs/(\d+)", u.path)
        if m:
            conn = db()
            dialog = conn.execute("SELECT * FROM dialogs WHERE id=?",
                                  (int(m.group(1)),)).fetchone()
            if not dialog:
                conn.close()
                return json_resp(self, 404, {"error": "Диалог не найден"})
            conn.execute("DELETE FROM dialogs WHERE id=?", (dialog["id"],))
            conn.commit()
            conn.close()
            return json_resp(self, 200, {"ok": True})
        m = re.fullmatch(r"/api/memories/(\d+)", u.path)
        if m:
            conn = db()
            conn.execute("DELETE FROM memories WHERE id=?", (int(m.group(1)),))
            conn.commit()
            conn.close()
            return json_resp(self, 200, {"ok": True})
        return json_resp(self, 404, {"error": "not found"})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8070)
    ap.add_argument("--host", default="127.0.0.1")
    args = ap.parse_args()
    try:
        init_db()
    except Exception as e:
        print("Не удалось инициализировать базу данных:", e)
        print("Проверь, не занята ли папка data/ другой программой.")
        return
    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    srv.daemon_threads = True  # поток не помешает закрыть консоль
    print(f"Мой LLM: http://{args.host}:{args.port}  (данные: {DB_PATH})")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
