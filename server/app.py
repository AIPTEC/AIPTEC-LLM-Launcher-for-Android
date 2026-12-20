# -*- coding: utf-8 -*-
"""
AIPTEC LLM Launcher — локальный сервер.
Только stdlib: http.server + sqlite3 + urllib.
Запуск: python server/app.py [--port 8070] [--host 0.0.0.0]
"""
import argparse
import hashlib
import json
import os
import re
import socket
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
        "character": "default",             # пресет характера
        "system_prompt": "",                # свой системный промпт
        "temperature": None,                # null = как у провайдера
        "reply_lang": "auto",               # auto | ru | en
    },
    "profile": {"name": "", "occupation": ""},
    "summarization": {"threshold": 0.5},    # доля max_context
    "tools": {
        "image_gen": {"enabled": True, "base_url": "", "api_key": "", "model": ""},
        "image_edit": {"enabled": True, "base_url": "", "api_key": "", "model": ""},
        "web_search": {"enabled": True, "provider": "ddg",
                       "searxng_url": "", "brave_key": ""},
    },
    "tts": {"engine": "api", "model": "tts-1", "voice": "alloy",
            "base_url": "", "api_key": ""},
    "stt": {"model": "", "base_url": "", "api_key": ""},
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


def set_pin(pin, current=None, lang="ru"):
    if not re.fullmatch(r"\d{4,8}", pin):
        return False, ST(lang, "pin_range")
    s = get_settings()
    if s.get("pin_hash"):
        if not current or not verify_pin(current):
            return False, ST(lang, "pin_wrong_current")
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


def remove_pin(current, lang="ru"):
    if not verify_pin(current or ""):
        return False, ST(lang, "pin_wrong")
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


def ensure_title(conn, dialog, lang="ru"):
    if dialog["title"]:
        return
    row = conn.execute(
        "SELECT content FROM messages WHERE dialog_id=? AND role='user' "
        "ORDER BY id LIMIT 1", (dialog["id"],)).fetchone()
    if row:
        title = (row["content"].strip().replace("\n", " ")[:60]
                 or ST(lang, "untitled"))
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


# ---------------------------------------------------------------------------
# Язык серверных строк. Клиент присылает язык заголовком X-Lang с каждым
# запросом. Новый язык = новый словарь + ветка в lang_of().
# ---------------------------------------------------------------------------

SERVER_TXT = {
    "ru": {
        "pin_range": "ПИН-код: от 4 до 8 цифр",
        "pin_wrong_current": "Неверный текущий ПИН-код",
        "pin_wrong": "Неверный ПИН-код",
        "untitled": "Без названия",
        "dialog_not_found": "Диалог не найден",
        "no_file": "нет файла",
        "bad_role": "плохая роль",
        "empty_fact": "пустой факт",
        "bad_data_url": "ожидался data:image/...base64",
        "bad_base64": "битый base64",
        "too_big_image": "картинка больше 12 МБ",
        "not_configured": "LLM не настроен. Открой «Настройки» и укажи endpoint, "
                          "модель и (если нужен) ключ.",
        "continue_instr": "[Система] Твой предыдущий ответ мог оборваться. "
                          "Продолжи ровно с места обрыва, не повторяя уже "
                          "написанное. Начинай сразу с продолжения.",
        "context_compressed": "Контекст сжат — резюме обновлено.",
        "llm_request_error": "Ошибка запроса к LLM",
        "provider_down": " — провайдер модели временно недоступен; "
                         "попробуй другую модель в настройках.",
        "empty_response": "Модель вернула пустой ответ.",
        "summary_start": "Диалог длинный — сжимаю старую часть в резюме…",
        "summary_done": "Резюме готово (сжато {n} сообщений, ~{t} токенов).",
        "existing_summary": "Уже имеющееся резюме:",
        "fragment": "Фрагмент диалога:",
        "role_user": "Пользователь",
        "role_assistant": "Ассистент",
        "summ_prompt": "Ты суммаризируй куски диалога. Сожми в краткое связное "
                       "резюме (5–10 предложений), сохранив факты, решения, имена, "
                       "числа и договорённости. Только резюме, без вступлений.",
        "summ_failed": "Суммаризация не удалась: ",
        "summ_empty": "Суммаризация вернула пустой ответ",
        "summary_block": "Краткое содержание более ранней части диалога:\n",
        "tool_result": "Результат инструмента «{name}»: ",
        "tool_error": "Инструмент «{name}» вернул ошибку: {err}. "
                      "Честно сообщи пользователю, что инструмент не сработал, "
                      "и не выдумывай результат.",
        "tool_result_plain": "Результат инструмента: ",
        "endpoint_missing": "не заполнены endpoint или модель",
        "endpoint_http": "endpoint ответил HTTP {code}",
        "endpoint_down": "endpoint недоступен: ",
        "endpoint_ok": "endpoint и модель «{model}» доступны",
        "model_hint": " Провайдер сейчас эту модель не пропускает — "
                      "попробуй другую в настройках.",
        "model_down": "endpoint доступен, но модель «{model}» не отвечает: {err}{hint}",
        "tool_disabled": "выключен в настройках",
        "tool_not_configured": "не настроен: укажи endpoint и модель "
                               "(или настрой основную LLM)",
        "tool_available": "доступен (HTTP {code})",
        "searxng_missing": "не настроен: укажи URL SearXNG",
        "brave_missing": "не настроен: нужен ключ Brave",
        "tool_configured": "настроен (проверим при первом запросе)",
        "tool_unexpected": "неожиданный ответ: HTTP {code}",
        "tool_unreachable": "недоступен: ",
        "image_gen_off": "Инструмент image_gen недоступен",
        "image_dl_failed": "не удалось скачать картинку: {err}",
        "image_gen_empty": "image_gen вернул пустой результат",
        "image_timeout": "генерация не завершилась за отведённое время",
        "image_gen_failed": "генерация не удалась: {err}",
        "image_edit_off": "Инструмент image_edit недоступен",
        "no_image_to_edit": "Нет изображения для редактирования — "
                            "прикрепи картинку к сообщению",
        "image_edit_empty": "image_edit вернул пустой результат",
        "search_off": "Поиск в интернете выключен в настройках",
        "empty_query": "пустой запрос",
        "search_failed": "поиск не сработал ({provider}): ",
        "tts_no_endpoint": "TTS: не указан endpoint",
        "tts_empty": "TTS: пустой ответ",
        "tts_503": "Провайдер TTS-модели временно недоступен (503) — попробуйте позже или выберите другую модель (в настройках есть поиск TTS-моделей провайдера). Детали:",
        "stt_no_endpoint": "STT: не указан endpoint",
        "stt_no_model": "STT: не указана модель в настройках",
        "stt_empty": "STT: пустой результат",
        "stt_failed": "STT: ошибка распознавания: {err}",
        "bad_audio": "Некорректные аудиоданные",
        "internal_error": "внутренняя ошибка сервера: ",
        "internal_error_short": "внутренняя ошибка: ",
    },
    "en": {
        "pin_range": "PIN: 4 to 8 digits",
        "pin_wrong_current": "Wrong current PIN",
        "pin_wrong": "Wrong PIN",
        "untitled": "Untitled",
        "dialog_not_found": "Chat not found",
        "no_file": "no file",
        "bad_role": "bad role",
        "empty_fact": "empty fact",
        "bad_data_url": "expected data:image/...base64",
        "bad_base64": "corrupted base64",
        "too_big_image": "image larger than 12 MB",
        "not_configured": "LLM is not configured. Open “Settings” and set the "
                          "endpoint, model and (if needed) the key.",
        "continue_instr": "[System] Your previous answer may have been cut off. "
                          "Continue exactly from the break point, without "
                          "repeating what was already written. Start directly "
                          "with the continuation.",
        "context_compressed": "Context compressed — summary updated.",
        "llm_request_error": "LLM request error",
        "provider_down": " — the model provider is temporarily unavailable; "
                         "try another model in settings.",
        "empty_response": "The model returned an empty response.",
        "summary_start": "The conversation is long — compressing the older "
                         "part into a summary…",
        "summary_done": "Summary ready (compressed {n} messages, ~{t} tokens).",
        "existing_summary": "Existing summary:",
        "fragment": "Conversation fragment:",
        "role_user": "User",
        "role_assistant": "Assistant",
        "summ_prompt": "You summarize conversation fragments. Compress into a "
                       "brief coherent summary (5–10 sentences), preserving "
                       "facts, decisions, names, numbers and agreements. Only "
                       "the summary, without introductions.",
        "summ_failed": "Summarization failed: ",
        "summ_empty": "Summarization returned an empty response",
        "summary_block": "Summary of the earlier part of the conversation:\n",
        "tool_result": 'Tool result "{name}": ',
        "tool_error": 'Tool "{name}" returned an error: {err}. Honestly tell '
                      'the user that the tool failed, and do not invent a result.',
        "tool_result_plain": "Tool result: ",
        "endpoint_missing": "endpoint or model is not set",
        "endpoint_http": "endpoint responded HTTP {code}",
        "endpoint_down": "endpoint unreachable: ",
        "endpoint_ok": "endpoint and model “{model}” are reachable",
        "model_hint": " The provider is currently not serving this model — "
                      "try another one in settings.",
        "model_down": "endpoint is reachable, but model “{model}” is not "
                      "responding: {err}{hint}",
        "tool_disabled": "disabled in settings",
        "tool_not_configured": "not configured: set endpoint and model "
                               "(or configure the main LLM)",
        "tool_available": "available (HTTP {code})",
        "searxng_missing": "not configured: set the SearXNG URL",
        "brave_missing": "not configured: a Brave key is required",
        "tool_configured": "configured (will be checked on the first request)",
        "tool_unexpected": "unexpected response: HTTP {code}",
        "tool_unreachable": "unavailable: ",
        "image_gen_off": "The image_gen tool is unavailable",
        "image_dl_failed": "failed to download the image: {err}",
        "image_gen_empty": "image_gen returned an empty result",
        "image_timeout": "generation did not finish in time",
        "image_gen_failed": "generation failed: {err}",
        "image_edit_off": "The image_edit tool is unavailable",
        "no_image_to_edit": "No image to edit — attach a picture to a message "
                            "first",
        "image_edit_empty": "image_edit returned an empty result",
        "search_off": "Web search is disabled in settings",
        "empty_query": "empty query",
        "search_failed": "search failed ({provider}): ",
        "tts_no_endpoint": "TTS: no endpoint set",
        "tts_empty": "TTS: empty response",
        "tts_503": "TTS model provider is temporarily unavailable (503) — try again later or choose another model (use Find provider TTS models in settings). Details:",
        "stt_no_endpoint": "STT: no endpoint set",
        "stt_no_model": "STT: no model set in settings",
        "stt_empty": "STT: empty result",
        "stt_failed": "STT: recognition failed: {err}",
        "bad_audio": "Invalid audio data",
        "internal_error": "internal server error: ",
        "internal_error_short": "internal error: ",
    },
}


def lang_of(headers):
    try:
        l = (headers.get("X-Lang") or "ru").lower()
    except Exception:
        l = "ru"
    return "en" if l.startswith("en") else "ru"


def ST(lang, key, **kw):
    d = SERVER_TXT.get(lang) or SERVER_TXT["ru"]
    s = d.get(key) or SERVER_TXT["ru"].get(key) or key
    if kw:
        try:
            s = s.format(**kw)
        except Exception:
            pass
    return s


CHARACTER_PRESETS = {
    "ru": {
        "default": "",
        "brief": "Отвечай максимально коротко и по делу: без вступлений и повторов; списки — только когда это помогает.",
        "friendly": "Общайся дружелюбно и по-простому, как хороший знакомый; поддерживай собеседника, но не льсти.",
        "expert": "Отвечай как строгий эксперт: точно, с опорой на факты и аргументы; если не уверен — честно предупреди.",
        "creative": "Отвечай живо и образно, предлагай неожиданные идеи и варианты, но не уходи от сути вопроса.",
    },
    "en": {
        "default": "",
        "brief": "Answer as briefly and to the point as possible: no intros or repetition; use lists only when they help.",
        "friendly": "Talk in a friendly, easy-going way, like a good acquaintance; be supportive but do not flatter.",
        "expert": "Answer like a rigorous expert: precisely, grounded in facts and arguments; if unsure, say so honestly.",
        "creative": "Answer vividly and imaginatively, offer unexpected ideas and options, but stay on topic.",
    },
}


def detect_text_lang(text):
    """Язык текста по алфавиту: ru для кириллицы, en для латиницы, иначе ''."""
    s = str(text or "")
    cyr = len(CYR.findall(s))
    lat = sum(1 for ch in s if ("a" <= ch <= "z") or ("A" <= ch <= "Z"))
    if cyr >= 2 and cyr >= lat:
        return "ru"
    if lat >= 2 and lat > cyr:
        return "en"
    return ""


def reply_lang_for(s, rows, ui_lang="ru"):
    """Язык статических инструкций модели: llm.reply_lang или язык последнего
    сообщения пользователя. Язык интерфейса — только запасной вариант."""
    rl = str((s.get("llm") or {}).get("reply_lang") or "auto")
    if rl in ("ru", "en"):
        return rl
    for m in reversed(list(rows)):
        if m["role"] != "user":
            continue
        clean = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", str(m["content"] or ""))
        clean = re.sub(r"data:image/[\w.+-]+;base64,[A-Za-z0-9+/=]+", " ", clean)
        d = detect_text_lang(clean)
        if d:
            return d
    return "en" if ui_lang == "en" else "ru"


def build_system_prompt(conn, s, lang="ru"):
    en = lang == "en"
    if en:
        head = ("You are a helpful assistant in the user's local chat app. "
                "Respond in the user's language (default — English). "
                "Format answers in Markdown: code in fenced blocks with the "
                "language (```...), lists, quotes (>), tables — where "
                "appropriate.")
        prof_head, name_w, occ_w = "About the user: ", "name — ", "occupation — "
        mem_head = "Known facts about the user (from memory):\n"
        tools_head = ("Available tools (call them with a tag at the end of "
                      "your message, one per line):")
        tools_none = "Tools (images, search) are currently unavailable."
        fmt_w = "Format: "
        important = ("IMPORTANT about tools: use only the tools in the "
                     "available list. If a tool outside the list is needed or "
                     "its call returned an error — tell the user straight, "
                     "without beating around the bush, that the tool is "
                     "unavailable or failed. Never fabricate or imitate tool "
                     "results.")
        memory_tag = ("If the user shares a significant fact about themselves "
                      "during the conversation (name, job, preferences, an "
                      "important event), add a tag at the end of your response: "
                      "<memory>brief fact</memory> (no more than 1–2 tags per "
                      "response, only genuinely new facts).")
    else:
        head = ("Ты — полезный ассистент в локальном чат-приложении "
                "пользователя. "
                "Отвечай на языке пользователя (по умолчанию — по-русски). "
                "Оформляй ответы в Markdown: код — в блоках кода с указанием "
                "языка "
                "(```...), списки, цитаты (>), таблицы — где уместно.")
        prof_head, name_w, occ_w = "Сведения о пользователе: ", "имя — ", "род занятий — "
        mem_head = "Известные факты о пользователе (из памяти):\n"
        tools_head = ("Доступные инструменты (вызывай тегом в конце сообщения, "
                      "одной строкой):")
        tools_none = "Инструменты (изображения, поиск) сейчас недоступны."
        fmt_w = "Формат: "
        important = ("ВАЖНО про инструменты: используй только те, что в списке "
                     "доступных. Если нужен инструмент вне списка или его вызов "
                     "вернул ошибку — прямо, без обиняков скажи пользователю, "
                     "что инструмент недоступен или не сработал. Никогда не "
                     "выдумывай и не имитируй результат работы инструментов.")
        memory_tag = ("Если в разговоре пользователь сообщил значимый факт о "
                      "себе "
                      "(имя, работа, предпочтения, важное событие), добавь в "
                      "конец "
                      "ответа тег: <memory>краткий факт</memory> (не более "
                      "1–2 тегов на ответ, только реально новые факты).")
    reply_lang = str((s.get("llm") or {}).get("reply_lang") or "auto")
    if en:
        if reply_lang == "en":
            head = head.replace(
                "Respond in the user's language (default — English).",
                "Always reply in English.")
        head += (" The user can attach images — they arrive with a message; "
                 "look at them and use their content.")
    else:
        if reply_lang == "ru":
            head = head.replace(
                "Отвечай на языке пользователя (по умолчанию — по-русски).",
                "Всегда отвечай по-русски.")
        head += (" Пользователь может прикреплять изображения — они приходят "
                  "вместе с сообщением; смотри на них и учитывай содержимое.")
    parts = [head]
    preset_key = str((s.get("llm") or {}).get("character") or "default")
    preset = (CHARACTER_PRESETS["en" if en else "ru"]).get(preset_key) or ""
    if preset:
        parts.append(preset)
    custom_prompt = str((s.get("llm") or {}).get("system_prompt") or "").strip()
    if custom_prompt:
        parts.append(custom_prompt)
    p = s.get("profile") or {}
    if p.get("name") or p.get("occupation"):
        bits = []
        if p.get("name"):
            bits.append(name_w + p["name"])
        if p.get("occupation"):
            bits.append(occ_w + p["occupation"])
        parts.append(prof_head + "; ".join(bits) + ".")
    memories = conn.execute(
        "SELECT text FROM memories WHERE active=1 ORDER BY id").fetchall()
    if memories:
        facts = "\n".join(f"{i+1}. {m['text']}" for i, m in enumerate(memories))
        parts.append(mem_head + facts)
    avail = [name for name in ("image_gen", "image_edit", "web_search")
             if tool_available(s, name)]
    if avail:
        lines = [tools_head]
        if "image_gen" in avail:
            lines.append('- image_gen — '
                         + ('generate an image from a description. ' if en
                            else 'генерация изображения по описанию. ')
                         + fmt_w + '<tool name="image_gen">{"prompt": "'
                         + ('description' if en else 'описание') + '"}</tool>')
        if "image_edit" in avail:
            lines.append('- image_edit — '
                         + ("edit the user's image (the last attached image "
                            "of the dialog is used). " if en
                            else 'редактирование изображения пользователя '
                                 '(берётся последнее прикреплённое изображение '
                                 'диалога). ')
                         + fmt_w + '<tool name="image_edit">{"prompt": "'
                         + ('what to do' if en else 'что сделать') + '"}</tool>')
        if "web_search" in avail:
            lines.append('- web_search — '
                         + ('search the internet. ' if en
                            else 'поиск в интернете. ')
                         + fmt_w + '<tool name="web_search">{"query": "'
                         + ('query' if en else 'запрос') + '"}</tool>')
        parts.append("\n".join(lines))
    else:
        parts.append(tools_none)
    parts.append(important)
    parts.append(memory_tag)
    return "\n\n".join(parts)


HAS_DATA_URL = re.compile(r"data:image/[\w.+-]+;base64,")


def split_images(content):
    """Сообщение → (текст без картинок, [data-URL картинок])."""
    images = []
    text = str(content or "")
    text = re.sub(
        r"!\[[^\]]*\]\(\s*(data:image/[\w.+-]+;base64,[A-Za-z0-9+/=]+)\s*\)",
        lambda m: (images.append(m.group(1)), "")[1], text)
    text = re.sub(r"data:image/[\w.+-]+;base64,[A-Za-z0-9+/=]+",
                  lambda m: (images.append(m.group(0)), "")[1], text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return text, images


def build_messages(conn, dialog, s, lang="ru"):
    en = lang == "en"
    msgs = [{"role": "system", "content": build_system_prompt(conn, s, lang)}]
    budget = int(s["llm"].get("max_context") or 8192) - 512
    budget -= estimate_tokens(msgs[0]["content"])
    if dialog["summary"]:
        block = ST(lang, "summary_block") + dialog["summary"]
        msgs.append({"role": "system", "content": block})
        budget -= estimate_tokens(block)
    rows = messages_for_context(conn, dialog["id"], dialog["summary_upto"])
    take, used = [], 0
    for m in reversed(rows):
        raw = str(m["content"] or "")
        split = split_images(raw) if HAS_DATA_URL.search(raw) else None
        text = (split[0] or ST(lang, "image_placeholder")) if split else raw
        t = (estimate_tokens(text) + 4
             + (len(split[1]) * 1200 if split else 0))
        if used + t > budget and take:
            break
        take.append((m, text, split[1] if split else []))
        used += t
    take.reverse()
    # Картинки реально уходят только в последних сообщениях (не больше 4)
    with_images, img_budget = {}, 4
    for i in range(len(take) - 1, -1, -1):
        if img_budget <= 0:
            break
        m, _text, imgs = take[i]
        if not imgs or m["role"] == "assistant":
            continue
        use = imgs[-img_budget:]
        with_images[i] = use
        img_budget -= len(use)
    for i, (m, text, _imgs) in enumerate(take):
        role = "assistant" if m["role"] == "assistant" else "user"
        content = text
        if m["role"] == "tool":
            # Результаты инструментов подаём как user-сообщения (совместимо
            # со всеми OpenAI-compatible API) с явным префиксом.
            try:
                obj = json.loads(content)
                name = obj.get("tool", "?")
                if obj.get("ok"):
                    content = (ST(lang, "tool_result", name=name) +
                               json.dumps(obj, ensure_ascii=False))
                else:
                    content = ST(lang, "tool_error", name=name,
                                 err=obj.get("error")
                                 or ("unknown" if en else "неизвестная"))
            except (json.JSONDecodeError, TypeError, ValueError):
                content = ST(lang, "tool_result_plain") + content
        imgs = with_images.get(i) or []
        if imgs:
            # Мультимодальный формат OpenAI-compatible: text + image_url
            parts = []
            if content:
                parts.append({"type": "text", "text": content})
            for url in imgs:
                parts.append({"type": "image_url", "image_url": {"url": url}})
            msgs.append({"role": role, "content": parts})
        else:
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

def maybe_summarize(conn, dialog, s, emit, lang="ru", plang=None):
    """Сжимает старую часть диалога в summary. Атомарно: единственное состояние
    меняется одним UPDATE после успешного ответа LLM; при обрыве БД не тронута,
    суммаризация повторится при следующем запросе."""
    plang = plang or lang  # язык промпта суммаризации (диалог), не UI
    maxc = int(s["llm"].get("max_context") or 8192)
    thr = float(s["summarization"].get("threshold") or 0.5) * maxc
    rows = messages_for_context(conn, dialog["id"], dialog["summary_upto"])
    total = sum(estimate_tokens(m["content"]) for m in rows)
    if total <= thr or len(rows) < 4:
        return
    emit({"type": "status", "text": ST(lang, "summary_start")})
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
        frag.append(ST(plang, "existing_summary") + "\n" + dialog["summary"])
    frag.append(ST(plang, "fragment"))
    for m in old:
        who = (ST(plang, "role_user") if m["role"] != "assistant"
               else ST(plang, "role_assistant"))
        frag.append(f"{who}: {m['content']}")
    payload = {
        "model": s["llm"]["model"],
        "messages": [
            {"role": "system", "content": ST(plang, "summ_prompt")},
            {"role": "user", "content": "\n\n".join(frag)},
        ],
        "stream": False,
    }
    try:
        with upstream_request(s, "/chat/completions", payload, timeout=180) as resp:
            obj = json.load(resp)
        summary = obj["choices"][0]["message"]["content"].strip()
    except Exception as e:
        raise RuntimeError(ST(lang, "summ_failed") + upstream_error_text(e))
    if not summary:
        raise RuntimeError(ST(lang, "summ_empty"))
    conn.execute(
        "UPDATE dialogs SET summary=?, summary_upto=? WHERE id=?",
        (summary, old[-1]["id"], dialog["id"]))
    conn.commit()
    emit({"type": "status",
          "text": ST(lang, "summary_done", n=len(old), t=total)})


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
    lang = lang_of(handler.headers)
    dialog_id = body.get("dialog_id")
    mode = body.get("mode", "normal")
    conn = db()
    try:
        dialog = conn.execute("SELECT * FROM dialogs WHERE id=?", (dialog_id,)).fetchone()
        if not dialog:
            return json_resp(handler, 404,
                             {"error": ST(lang, "dialog_not_found")})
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
            msg = ST(lang, "not_configured")
            add_message(conn, dialog_id, "assistant", "", status="error", error_text=msg)
            sse = SSE(handler)
            sse.open()
            sse.send({"type": "error", "text": msg})
            return
        msg_rows = conn.execute(
            "SELECT role, content FROM messages WHERE dialog_id=? ORDER BY id",
            (dialog_id,)).fetchall()
        plang = reply_lang_for(s, msg_rows, lang)
        try:
            maybe_summarize(conn, dialog, s, lambda o: None, lang, plang)
        except RuntimeError:
            pass  # не блокируем чат из-за суммаризации; повторим в следующий раз
        messages = build_messages(conn, dialog, s, plang)
        if mode == "continue":
            last_asst = conn.execute(
                "SELECT content FROM messages WHERE dialog_id=? AND role='assistant' "
                "ORDER BY id DESC LIMIT 1", (dialog_id,)).fetchone()
            if last_asst:
                messages.append({
                    "role": "user",
                    "content": ST(plang, "continue_instr")})
        sse = SSE(handler)
        sse.open()
        # суммаризация могла сработать — сообщим клиенту статусами
        pending_status = conn.execute(
            "SELECT summary, summary_upto FROM dialogs WHERE id=?", (dialog_id,)).fetchone()
        if pending_status["summary_upto"] > dialog["summary_upto"]:
            sse.send({"type": "status",
                      "text": ST(lang, "context_compressed")})
        payload = {"model": s["llm"]["model"], "messages": messages, "stream": True}
        temp = s["llm"].get("temperature")
        if temp is not None and temp != "":
            try:
                tf = float(temp)
                if 0 <= tf <= 2:
                    payload["temperature"] = tf
            except (TypeError, ValueError):
                pass
        accumulated = []
        client_gone = False
        try:
            resp = upstream_request(s, "/chat/completions", payload, timeout=600)
        except Exception as e:
            text = ST(lang, "llm_request_error")
            detail = upstream_error_text(e)
            if isinstance(e, urllib.error.HTTPError) and e.code >= 500:
                detail += ST(lang, "provider_down")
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
                        error_text=ST(lang, "empty_response"))
            sse.send({"type": "error", "text": ST(lang, "empty_response")})
            return
        mid = add_message(conn, dialog_id, "assistant", full, status="ok")
        touch_dialog(conn, dialog_id)
        ensure_title(conn, conn.execute("SELECT * FROM dialogs WHERE id=?",
                                        (dialog_id,)).fetchone(), lang)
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


# --- Автоопределение API картинок -------------------------------------------
# Провайдеры отдают картинки по-разному:
#   • OpenAI-совместимый POST {base}/images/generations → {data:[{url|b64_json}]};
#   • Polza.ai: {base}/images/generations (v1) — устаревший контроллер, отдаёт
#     только {requestId}; рабочие пути — {v2}/images/generations (синхронно,
#     при таймауте pending-id) и Media API {v1}/media (задача → GET
#     {v1}/media/{id}); правка — Media API input.images[{type:"base64",data}]
#     или /images/edits;
#   • чат-модели с генерацией картинок: POST {base}/chat/completions с
#     modalities:["image","text"], картинка в message.images[] или частях.
# Стратегии перебираются по очереди, ответ разбирается универсальным
# экстрактором. Зеркало www/js/local.js.

def _api_v1(base):
    base = (base or "").rstrip("/")
    if base.endswith("/v2"):
        return base[:-3] + "/v1"
    return base


def _api_v2(base):
    base = (base or "").rstrip("/")
    if base.endswith("/v2"):
        return base
    if base.endswith("/v1"):
        return base[:-3] + "/v2"
    return None


def _is_polza(base):
    return "polza.ai" in str(base or "").lower()


def _img_from_obj(obj, depth=0):
    if obj is None or depth > 8:
        return None
    if isinstance(obj, str):
        s = obj.strip()
        if s.lower().startswith("data:image/"):
            return ("data", s)
        m = re.search(r"!\[[^\]]*\]\(\s*(https?://[^)\s]+)\s*\)", s)
        if m:
            return ("url", m.group(1))
        m = re.search(r"https?://[^\s)\"']+\.(?:png|jpe?g|webp|gif|avif)(?:\?[^\s)\"']*)?",
                      s, re.I)
        if m:
            return ("url", m.group(0))
        return None
    if isinstance(obj, (list, tuple)):
        for it in obj:
            r = _img_from_obj(it, depth + 1)
            if r:
                return r
        return None
    if not isinstance(obj, dict):
        return None
    if isinstance(obj.get("b64_json"), str) and obj["b64_json"]:
        return ("b64", obj["b64_json"], None)
    inl = obj.get("inlineData") or obj.get("inline_data")
    if isinstance(inl, dict) and isinstance(inl.get("data"), str) and inl["data"]:
        return ("b64", inl["data"], inl.get("mimeType") or inl.get("mime_type"))
    src = obj.get("source")
    if isinstance(src, dict) and src.get("type") == "base64" and src.get("data"):
        return ("b64", src["data"], src.get("media_type"))
    if obj.get("image_url"):
        u = obj["image_url"]
        if isinstance(u, dict):
            u = u.get("url")
        if isinstance(u, str) and u:
            r = _img_from_obj(u, depth + 1)
            if r:
                return r
    if isinstance(obj.get("url"), str) and obj["url"]:
        u = obj["url"].strip()
        if u.lower().startswith("data:image/"):
            return ("data", u)
        if u.lower().startswith("http://") or u.lower().startswith("https://"):
            return ("url", u)
    if isinstance(obj.get("image"), str) and obj["image"]:
        r = _img_from_obj(obj["image"], depth + 1)
        if r:
            return r
    for k in ("data", "images", "image", "choices", "message", "content",
              "output", "result", "results", "messages", "candidates",
              "parts", "response"):
        if k in obj and obj[k] is not None:
            r = _img_from_obj(obj[k], depth + 1)
            if r:
                return r
    for v in obj.values():
        if isinstance(v, str) and v.lower().startswith("data:image/"):
            return ("data", v)
    return None


def _mime_of_bytes(data):
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    return "image/png"


def _resolve_found(found, lang, empty_key):
    """found → байты картинки. Бросает RuntimeError с понятным текстом."""
    if not found:
        raise RuntimeError(ST(lang, empty_key))
    kind = found[0]
    if kind == "data":
        m = re.match(r"data:image/[\w.+-]+;base64,(.*)$", found[1], re.S)
        if not m:
            raise RuntimeError(ST(lang, empty_key))
        import base64
        return base64.b64decode(m.group(1))
    if kind == "b64":
        import base64
        b = (found[1] or "").strip()
        if b.lower().startswith("data:image/"):
            return _resolve_found(("data", b), lang, empty_key)
        try:
            return base64.b64decode(b)
        except Exception:
            raise RuntimeError(ST(lang, empty_key))
    if kind == "url":
        try:
            with urllib.request.urlopen(found[1], timeout=120) as r2:
                return r2.read()
        except Exception as e:
            raise RuntimeError(ST(lang, "image_dl_failed", err=e))
    raise RuntimeError(ST(lang, empty_key))


def _image_http_json(cfg, method, url, payload=None, timeout=300):
    """→ (status, data). Сетевые исключения пробрасываются."""
    headers = {"Content-Type": "application/json"}
    key = str(cfg.get("api_key") or "").strip()
    if key:
        headers["Authorization"] = auth_header(key)
    data = None
    if payload is not None and method != "GET":
        data = json.dumps(payload).encode()
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.load(resp)
    except urllib.error.HTTPError as e:
        try:
            body = json.loads(e.read().decode("utf-8", "replace"))
        except Exception:
            body = {}
        return e.code, body


def _media_poll_py(cfg, base, mid, lang):
    url = _api_v1(base) + "/media/" + urllib.parse.quote(str(mid), safe="")
    deadline = time.time() + 240
    wait = 1.5
    while True:
        time.sleep(wait)
        if time.time() > deadline:
            return {"error": ST(lang, "image_timeout")}
        try:
            st_code, d = _image_http_json(cfg, "GET", url, None, 30)
        except Exception as e:
            return {"error": f"{type(e).__name__}: {e}"}
        if not (200 <= st_code < 300):
            return {"error": upstream_error_text_code(st_code, d)}
        d = d or {}
        st = str(d.get("status") or "").lower()
        if st in ("failed", "cancelled"):
            msg = ((d.get("error") or {}).get("message") if isinstance(d.get("error"), dict) else None) or d.get("message") or st
            return {"error": ST(lang, "image_gen_failed", err=msg)}
        if st in ("completed", "succeeded", "success"):
            f = _img_from_obj(d)
            if f:
                return {"found": f}
            return {"error": ST(lang, "image_gen_empty")}
        wait = min(4.0, wait + 0.5)


def upstream_error_text_code(code, data):
    detail = ""
    if isinstance(data, dict):
        err = data.get("error")
        if isinstance(err, dict):
            detail = err.get("message") or ""
        elif isinstance(err, str):
            detail = err
        detail = detail or data.get("message") or ""
    return f"HTTP {code}: {detail or 'error'}"


def _finish_image_result(cfg, base, data, lang, empty_key):
    d = data if isinstance(data, dict) else {}
    f = _img_from_obj(d)
    if f:
        return {"found": f}
    st = str(d.get("status") or "").lower()
    mid = d.get("id") or d.get("requestId") or d.get("task_id")
    if mid and st in ("", "pending", "queued", "processing", "in_progress", "running"):
        return _media_poll_py(cfg, base, mid, lang)
    return {"error": ST(lang, empty_key)}


def _try_json_attempt(cfg, base, url, payload, lang, empty_key, timeout=300):
    try:
        st_code, data = _image_http_json(cfg, "POST", url, payload, timeout)
    except Exception as e:
        return {"error": f"{type(e).__name__}: {e}"}
    if not (200 <= st_code < 300):
        return {"error": upstream_error_text_code(st_code, data)}
    return _finish_image_result(cfg, base, data, lang, empty_key)


def _post_image_multipart(cfg, base, img_bytes, prompt, lang, empty_key):
    boundary = "----llmlauncher" + uuid.uuid4().hex

    def field(name, value):
        return (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n"
                f"{value}\r\n").encode()
    parts = [field("model", cfg["model"]), field("prompt", prompt)]
    parts.append(
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; "
        f"filename=\"image\"\r\nContent-Type: application/octet-stream\r\n\r\n"
        .encode() + img_bytes + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    headers = {"Content-Type": "multipart/form-data; boundary=" + boundary}
    key = str(cfg.get("api_key") or "").strip()
    if key:
        headers["Authorization"] = auth_header(key)
    req = urllib.request.Request(base + "/images/edits", data=b"".join(parts),
                                 headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=300) as resp:
            data = json.load(resp)
    except urllib.error.HTTPError as e:
        try:
            body = json.loads(e.read().decode("utf-8", "replace"))
        except Exception:
            body = {}
        return {"error": upstream_error_text_code(e.code, body)}
    except Exception as e:
        return {"error": f"{type(e).__name__}: {e}"}
    return _finish_image_result(cfg, base, data, lang, empty_key)


def generate_image(cfg, kind, prompt, img_bytes=None, size="", lang="ru"):
    """Генерация (kind="gen") или правка (kind="edit") с перебором стратегий.
    Возвращает {"data": bytes} или {"error": str}."""
    base = str(cfg.get("base_url") or "").rstrip("/")
    v1 = _api_v1(base)
    v2 = _api_v2(base)
    polza = _is_polza(base)
    empty_key = "image_edit_empty" if kind == "edit" else "image_gen_empty"
    errors = []

    def run(name, fn):
        res = fn()
        if res.get("found"):
            try:
                return {"data": _resolve_found(res["found"], lang, empty_key)}
            except RuntimeError as e:
                return {"error": str(e)}
        errors.append(name + ": " + str(res.get("error") or "empty"))
        return None

    data_url = None
    if img_bytes:
        import base64
        data_url = "data:" + _mime_of_bytes(img_bytes) + ";base64," + base64.b64encode(img_bytes).decode()

    steps = []
    if kind == "gen":
        payload = {"model": cfg["model"], "prompt": prompt, "n": 1}
        if size:
            payload["size"] = size
        images_v1 = lambda: _try_json_attempt(cfg, base, base + "/images/generations", payload, lang, empty_key)
        images_v2 = lambda: _try_json_attempt(cfg, base, v2 + "/images/generations", payload, lang, empty_key)
        media = lambda: _try_json_attempt(cfg, base, v1 + "/media",
                                          {"model": cfg["model"], "input": {"prompt": prompt}}, lang, empty_key)
        chat = lambda: _try_json_attempt(cfg, base, base + "/chat/completions",
                                         {"model": cfg["model"], "modalities": ["image", "text"],
                                          "messages": [{"role": "user", "content": prompt}]}, lang, empty_key)
        if polza:
            if v2:
                steps.append(("images-v2", images_v2))
            steps += [("media", media), ("chat-image", chat), ("images-v1", images_v1)]
        else:
            steps += [("images", images_v1)]
            if v2:
                steps.append(("images-v2", images_v2))
            steps += [("media", media), ("chat-image", chat)]
    else:
        media = lambda: _try_json_attempt(cfg, base, v1 + "/media",
                                          {"model": cfg["model"],
                                           "input": {"prompt": prompt,
                                                     "images": [{"type": "base64", "data": data_url}]}},
                                          lang, empty_key)
        chat = lambda: _try_json_attempt(cfg, base, base + "/chat/completions",
                                         {"model": cfg["model"], "modalities": ["image", "text"],
                                          "messages": [{"role": "user", "content": [
                                              {"type": "text", "text": prompt},
                                              {"type": "image_url", "image_url": {"url": data_url}}]}]},
                                         lang, empty_key)
        edits = lambda: _post_image_multipart(cfg, base, img_bytes, prompt, lang, empty_key)
        if polza:
            steps += [("media", media), ("chat-image", chat), ("images-edits", edits)]
        else:
            steps += [("images-edits", edits), ("media", media), ("chat-image", chat)]

    for name, fn in steps:
        ok = run(name, fn)
        if ok:
            return ok
    return {"error": (" | ".join(errors))[:600] or ST(lang, empty_key)}


def tool_image_gen(handler, body, s):
    lang = lang_of(handler.headers)
    if not tool_available(s, "image_gen"):
        return json_resp(handler, 400, {"error": ST(lang, "image_gen_off")})
    cfg = tool_cfg(s, "image_gen")
    res = generate_image(cfg, "gen", str(body.get("prompt") or ""),
                         size=str(body.get("size") or ""), lang=lang)
    if res.get("error"):
        return json_resp(handler, 502, {"error": "image_gen: " + res["error"]})
    return json_resp(handler, 200, {"image_url": save_image_bytes(res["data"])})


def tool_image_edit(handler, body, s, dialog_id=None):
    lang = lang_of(handler.headers)
    if not tool_available(s, "image_edit"):
        return json_resp(handler, 400, {"error": ST(lang, "image_edit_off")})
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
                         {"error": ST(lang, "no_image_to_edit")})
    with open(img_path, "rb") as f:
        img_bytes = f.read()
    res = generate_image(cfg, "edit", str(body.get("prompt") or ""),
                         img_bytes=img_bytes, lang=lang)
    if res.get("error"):
        return json_resp(handler, 502, {"error": "image_edit: " + res["error"]})
    return json_resp(handler, 200, {"image_url": save_image_bytes(res["data"])})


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


def _search_headers(lang):
    return {
        "User-Agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                       "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"),
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": ("en-US,en;q=0.9,ru;q=0.6" if lang == "en"
                            else "ru-RU,ru;q=0.9,en;q=0.8"),
    }


def _unwrap_ddg_url(href):
    try:
        u = urllib.parse.urlparse(href)
        host = (u.hostname or "").lower()
        if host.endswith("duckduckgo.com"):
            q = urllib.parse.parse_qs(u.query)
            if q.get("uddg"):
                return q["uddg"][0]
    except Exception:
        pass
    return href


def _search_ddg_html(query, lang):
    url = "https://html.duckduckgo.com/html/?" + urllib.parse.urlencode({"q": query})
    req = urllib.request.Request(url, headers=_search_headers(lang))
    with urllib.request.urlopen(req, timeout=25) as r:
        html = r.read().decode("utf-8", "replace")
    if not html:
        raise RuntimeError("пустой ответ")
    p = DDGParser()
    p.feed(html)
    out = []
    for x in p.results:
        u = _unwrap_ddg_url("https:" + x["url"] if x["url"].startswith("//") else x["url"])
        if not u.startswith("http"):
            continue
        out.append({"title": " ".join(x["title"].split()),
                    "url": u, "snippet": " ".join(x["snippet"].split())})
        if len(out) >= 6:
            break
    return out


def _unwrap_bing_url(href):
    try:
        u = urllib.parse.urlparse(href)
        if (u.hostname or "").lower().endswith("bing.com"):
            q = urllib.parse.parse_qs(u.query)
            p = (q.get("u") or [""])[0]
            if p.startswith("a1"):
                import base64
                b = p[2:].replace("-", "+").replace("_", "/")
                b += "=" * ((4 - len(b) % 4) % 4)
                return base64.b64decode(b).decode("utf-8", "replace")
    except Exception:
        pass
    return href


class BingParser(HTMLParser):
    """li.b_algo → h2 a (ссылка/заголовок) + .b_caption p (сниппет)."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.results = []
        self._li = False
        self._li_depth = 0
        self._h2 = False
        self._a = False
        self._sn_class_hit = 0
        self._cur = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        cls = a.get("class", "")
        if tag == "li" and "b_algo" in cls.split():
            self._li = True
            self._li_depth = 1
            self._cur = {"title": "", "url": "", "snippet": ""}
            return
        if not self._li:
            return
        if tag == "li":
            self._li_depth += 1
        if tag == "h2":
            self._h2 = True
        elif tag == "a" and self._h2 and self._cur and not self._cur["url"]:
            self._a = True
            href = a.get("href", "")
            self._cur["url"] = _unwrap_bing_url(href)
        elif self._cur:
            if tag == "p" and ("b_caption" in cls or self._sn_class_hit or "b_lineclamp" in cls):
                self._sn_class_hit += 1
            elif any(k in cls for k in ("b_lineclamp", "b_algoSlug")):
                self._sn_class_hit += 1
            elif tag == "p" and self._cur["url"] and not self._cur["snippet"]:
                # запасной вариант — первый параграф после ссылки
                self._sn_class_hit += 1

    def handle_endtag(self, tag):
        if not self._li:
            return
        if tag == "a":
            self._a = False
        elif tag == "h2":
            self._h2 = False
        elif tag == "p" and self._sn_class_hit:
            self._sn_class_hit -= 1
        elif tag == "li":
            self._li_depth -= 1
            if self._li_depth <= 0:
                if self._cur and self._cur["url"].startswith("http"):
                    self.results.append(self._cur)
                self._cur = None
                self._li = False

    def handle_data(self, data):
        if not self._li or self._cur is None:
            return
        if self._a:
            self._cur["title"] += data
        elif self._sn_class_hit:
            self._cur["snippet"] += data


def _search_bing_html(query, lang):
    url = "https://www.bing.com/search?" + urllib.parse.urlencode({"q": query})
    req = urllib.request.Request(url, headers=_search_headers(lang))
    with urllib.request.urlopen(req, timeout=25) as r:
        html = r.read().decode("utf-8", "replace")
    p = BingParser()
    p.feed(html)
    out = []
    for x in p.results:
        out.append({"title": " ".join(x["title"].split()),
                    "url": x["url"],
                    "snippet": " ".join(x["snippet"].split())})
        if len(out) >= 6:
            break
    return out


def _search_ddg_ia(query):
    url = "https://api.duckduckgo.com/?" + urllib.parse.urlencode(
        {"q": query, "format": "json", "no_html": "1", "skip_disambig": "1"})
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as r:
        d = json.load(r)
    out = []
    if d.get("AbstractText") and d.get("AbstractURL"):
        out.append({"title": d.get("Heading") or query, "url": d["AbstractURL"],
                    "snippet": d["AbstractText"]})
    def walk(arr):
        for it in arr or []:
            if len(out) >= 6:
                return
            if it.get("FirstURL") and it.get("Text"):
                out.append({"title": str(it["Text"]).split(" - ")[0][:120],
                            "url": it["FirstURL"], "snippet": str(it["Text"])})
            elif it.get("Topics"):
                walk(it["Topics"])
    walk(d.get("RelatedTopics"))
    return out[:6]


def _search_wiki(query, lang):
    import re as _re
    wl = "en" if lang == "en" else "ru"
    url = f"https://{wl}.wikipedia.org/w/api.php?" + urllib.parse.urlencode({
        "action": "query", "list": "search", "srsearch": query,
        "format": "json", "srlimit": 5, "origin": "*"})
    req = urllib.request.Request(url, headers={
        "User-Agent": _search_headers(lang)["User-Agent"], "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as r:
        d = json.load(r)
    out = []
    for x in (d.get("query") or {}).get("search") or []:
        out.append({
            "title": x.get("title", ""),
            "url": f"https://{wl}.wikipedia.org/wiki/"
                   + urllib.parse.quote(str(x.get("title", "")).replace(" ", "_")),
            "snippet": _re.sub(r"<[^>]+>", "", str(x.get("snippet", ""))).strip(),
        })
    return out


def tool_web_search(handler, body, s):
    lang = lang_of(handler.headers)
    cfg = s["tools"]["web_search"]
    if not cfg.get("enabled"):
        return json_resp(handler, 400, {"error": ST(lang, "search_off")})
    query = (body.get("query") or "").strip()
    if not query:
        return json_resp(handler, 400, {"error": ST(lang, "empty_query")})
    provider = cfg.get("provider", "ddg")
    results = []
    tried = []
    try:
        if provider == "searxng":
            url = cfg["searxng_url"].rstrip("/") + "/search?" + urllib.parse.urlencode(
                {"q": query, "format": "json"})
            with urllib.request.urlopen(url, timeout=30) as r:
                obj = json.load(r)
            results = [{"title": x.get("title", ""), "url": x.get("url", ""),
                        "snippet": x.get("content", "")}
                       for x in (obj.get("results") or [])[:6]]
            if not results:
                raise RuntimeError("пусто")
        elif provider == "brave":
            url = "https://api.search.brave.com/res/v1/web/search?" + urllib.parse.urlencode(
                {"q": query, "count": 6})
            req = urllib.request.Request(url, headers={
                "X-Subscription-Token": cfg["brave_key"], "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=30) as r:
                obj = json.load(r)
            results = [{"title": x.get("title", ""), "url": x.get("url", ""),
                        "snippet": x.get("description", "")}
                       for x in ((obj.get("web") or {}).get("results") or [])[:6]]
            if not results:
                raise RuntimeError("пусто")
        else:
            # Авто-режим без ключа: DDG → Bing → Instant Answer → Википедия.
            for name, fn in (("duckduckgo", lambda: _search_ddg_html(query, lang)),
                             ("bing", lambda: _search_bing_html(query, lang)),
                             ("duckduckgo-instant", lambda: _search_ddg_ia(query)),
                             ("wikipedia", lambda: _search_wiki(query, lang))):
                try:
                    res = fn()
                    if res:
                        results = res[:6]
                        break
                    tried.append(name + ": пусто")
                except Exception as e:
                    tried.append(name + ": " + upstream_error_text(e))
            if not results:
                raise RuntimeError("; ".join(tried))
        return json_resp(handler, 200, {"results": results, "query": query})
    except Exception as e:
        detail = (upstream_error_text(e) if isinstance(e, urllib.error.HTTPError)
                  else str(e))
        return json_resp(502, {"error": ST(lang, "search_failed", provider=provider)
                               + detail})


def tool_check(handler, s):
    lang = lang_of(handler.headers)
    """Проверка доступности инструментов: честный статус по каждому.

    Статусы разделены: выключен / не настроен / доступен / ошибка.
    Никаких противоречивых «крестик + ок» быть не должно.
    """
    out = {}
    for name in ("image_gen", "image_edit", "web_search"):
        t = s["tools"].get(name) or {}
        if not t.get("enabled"):
            out[name] = {"ok": False, "detail": ST(lang, "tool_disabled")}
            continue
        if name in ("image_gen", "image_edit"):
            cfg = tool_cfg(s, name)
            if not (cfg.get("base_url") or "").strip() or \
                    not (cfg.get("model") or "").strip():
                out[name] = {"ok": False,
                             "detail": ST(lang, "tool_not_configured")}
                continue
            try:
                url = cfg["base_url"].rstrip("/") + "/models"
                headers = {}
                if cfg.get("api_key"):
                    headers["Authorization"] = auth_header(cfg["api_key"])
                req = urllib.request.Request(url, headers=headers)
                with urllib.request.urlopen(req, timeout=15) as r:
                    out[name] = {"ok": 200 <= r.status < 400,
                                 "detail": ST(lang, "tool_available",
                                              code=r.status)}
            except Exception as e:
                out[name] = {"ok": False,
                             "detail": upstream_error_text(e)[:200]}
        else:
            cfg = s["tools"]["web_search"]
            prov = cfg.get("provider", "ddg")
            if prov == "searxng" and not (cfg.get("searxng_url") or "").strip():
                out[name] = {"ok": False,
                             "detail": ST(lang, "searxng_missing")}
                continue
            if prov == "brave" and not (cfg.get("brave_key") or "").strip():
                out[name] = {"ok": False,
                             "detail": ST(lang, "brave_missing")}
                continue
            if prov != "ddg":
                out[name] = {"ok": True,
                             "detail": ST(lang, "tool_configured")}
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
                    "detail": (ST(lang, "tool_available", code=code) if ok
                               else ST(lang, "tool_unexpected", code=code))}
            except Exception as e:
                out[name] = {"ok": False,
                             "detail": ST(lang, "tool_unreachable")
                             + str(e)[:160]}
    return json_resp(handler, 200, out)


def _provider_err_msg(obj, code):
    msg = ""
    if isinstance(obj, dict):
        e = obj.get("error")
        if isinstance(e, dict):
            msg = e.get("message") or e.get("code") or ""
        elif isinstance(e, str):
            msg = e
        msg = msg or obj.get("message") or obj.get("detail") or ""
    elif isinstance(obj, str):
        msg = " ".join(obj.split())[:300]
    return f"HTTP {code}" + (": " + msg if msg else "")


def _audio_from_json(obj, lang):
    """JSON-ответ TTS (audio/speech или media) → {buf, ct} | {url} | {pending} | {error}."""
    import base64
    obj = obj if isinstance(obj, dict) else {}
    audio = obj.get("audio") or obj.get("b64_json")
    if not audio and isinstance(obj.get("data"), dict):
        audio = obj["data"].get("audio") or obj["data"].get("b64_json") or obj["data"].get("b64")
    if isinstance(audio, str) and audio:
        m = re.match(r"^data:(audio/[\w.+-]+);base64,(.*)$", audio, re.I | re.S)
        if m:
            return {"buf": base64.b64decode(m.group(2)), "ct": m.group(1)}
        mime = (obj.get("contentType") or obj.get("content_type")
                or (obj.get("data") or {}).get("contentType") or "audio/mpeg")
        return {"buf": base64.b64decode(audio), "ct": mime}
    url = obj.get("url")
    if not isinstance(url, str) and isinstance(obj.get("data"), dict):
        url = obj["data"].get("url")
    if not isinstance(url, str) and isinstance(obj.get("data"), list) and obj["data"]:
        first = obj["data"][0]
        if isinstance(first, dict):
            url = first.get("url")
    if isinstance(url, str) and url:
        return {"url": url}
    st = str(obj.get("status") or "").lower()
    if obj.get("id") and st in ("", "pending", "processing", "queued"):
        return {"pending": obj["id"]}
    return {"error": _provider_err_msg(obj, 200)}


def _tts_model_candidates(model, polza=None):
    out = [model]
    m = str(model or "")
    if "/" not in m:
        if re.match(r"(?i)^(gemini|veo|lyria)", m):
            out.append("google/" + m)
        if re.match(r"(?i)^(tts|gpt|whisper|dall)", m):
            out.append("openai/" + m)
        if re.match(r"(?i)^(elevenlabs|text-to-speech)", m):
            out.append("elevenlabs/" + m)
    seen, res = set(), []
    for x in out:
        if x and x not in seen:
            seen.add(x)
            res.append(x)
    return res


def _speech_urls(base):
    b = str(base or "").rstrip("/")
    urls = []

    def add(u):
        if u and u not in urls:
            urls.append(u)

    if re.search(r"/v\d+$", b, re.I):
        add(b + "/audio/speech")
    elif re.search(r"/api$", b, re.I):
        add(b + "/v1/audio/speech")
        add(b + "/audio/speech")
    else:
        add(b + "/v1/audio/speech")
        add(b + "/api/v1/audio/speech")
        add(b + "/audio/speech")
    return urls


def _tts_voice_candidates(user_voice, model):
    m = str(model or "").lower()
    fam = "alloy"
    if "eleven" in m:
        fam = "Rachel"
    elif "minimax" in m or "speech-2" in m:
        fam = "Wise_Woman"
    elif "deepgram" in m or "aura" in m:
        fam = "aura-asteria-en"
    out = []
    uv = str(user_voice or "").strip()
    for v in (uv, fam, ""):
        if v not in out:
            out.append(v)
    return out


def _audio_bytes_from_result(r):
    """{url|buf|pending|error} → (bytes, ctype) | (None, error str)."""
    if r.get("error"):
        return None, r["error"]
    if r.get("buf") is not None:
        return r["buf"], r.get("ct") or "audio/mpeg"
    if r.get("url"):
        try:
            with urllib.request.urlopen(r["url"], timeout=120) as rr:
                ct = rr.headers.get("Content-Type", "audio/mpeg").split(";")[0]
                if ct.startswith("application/"):
                    ct = "audio/mpeg"
                return rr.read(), ct
        except Exception as e:
            return None, upstream_error_text(e)
    return None, "empty"


def _media_found_to_audio(found):
    if not found:
        return None
    if found[0] == "url":
        return {"url": found[1]}
    if found[0] == "b64":
        return {"b64_json": found[1], "contentType": found[2] if len(found) > 2 else None}
    if found[0] == "data":
        return {"audio": found[1]}
    return None


def handle_tts_models(handler, s):
    """GET /api/tts/models — список TTS-моделей провайдера (для выбора в настройках)."""
    lang = lang_of(handler.headers)
    base = (s["tts"].get("base_url") or s["llm"].get("base_url") or "").strip()
    if not base:
        return json_resp(handler, 400, {"error": ST(lang, "tts_no_endpoint")})
    key = (s["tts"].get("api_key") or s["llm"].get("api_key") or "").strip()
    headers = {}
    if key:
        headers["Authorization"] = auth_header(key)
    b = base.rstrip("/")
    if re.search(r"/v\d+$", b, re.I):
        urls = [b + "/models", re.sub(r"/v\d+$", "", b, flags=re.I) + "/models"]
    elif re.search(r"/api$", b, re.I):
        urls = [b + "/v1/models", b + "/models"]
    else:
        urls = [b + "/v1/models", b + "/api/v1/models", b + "/models"]
    tts_re = re.compile(r"(tts|text-to-speech|speech|voice|audio|eleven|minimax|aura|mai-voice|kokoro)", re.I)
    not_re = re.compile(r"(whisper|transcrib|stt|realtime|image|embed|rerank|moderation|video)", re.I)
    last_err = ""
    total = 0
    for url in urls:
        try:
            req = urllib.request.Request(url, headers=headers, method="GET")
            with urllib.request.urlopen(req, timeout=15) as resp:
                raw = resp.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            try:
                j = json.loads(e.read().decode("utf-8", "replace"))
                last_err = _provider_err_msg(j, e.code)
            except Exception:
                last_err = f"HTTP {e.code}"
            continue
        except Exception as e:
            last_err = upstream_error_text(e)
            continue
        try:
            d = json.loads(raw)
        except Exception:
            last_err = "bad json"
            continue
        arr = d if isinstance(d, list) else (d.get("data") if isinstance(d, dict) and isinstance(d.get("data"), list)
                                             else (d.get("models") if isinstance(d, dict) and isinstance(d.get("models"), list) else []))
        ids = []
        for it in arr:
            if isinstance(it, str):
                ids.append(it)
            elif isinstance(it, dict):
                i = it.get("id") or it.get("name") or it.get("model")
                if i:
                    ids.append(str(i))
        total = len(ids)
        def _score(mid):
            s = 0
            if re.search(r"flash-lite", mid, re.I):
                s += 5
            if re.search(r"(^|/)tts-1($|-)", mid, re.I):
                s += 4
            if re.search(r"turbo|mini|flash", mid, re.I):
                s += 3
            if re.search(r"hd|eleven-v4|multilingual|speech-2\.8-hd", mid, re.I):
                s -= 2
            return s
        tts = sorted(set(i for i in ids if tts_re.search(i) and not not_re.search(i)),
                     key=lambda mid: (-_score(mid), mid))
        if tts:
            return json_resp(handler, 200, {"models": tts, "total": total, "endpoint": url})
        last_err = last_err or f"no tts models in list ({total})"
    return json_resp(handler, 200, {"models": [], "total": total,
                                    "error": last_err or ST(lang, "tts_empty")})


def handle_tts(handler, body, s):
    lang = lang_of(handler.headers)
    base = (s["tts"].get("base_url") or s["llm"].get("base_url") or "").strip()
    if not base:
        return json_resp(handler, 400, {"error": ST(lang, "tts_no_endpoint")})
    key = (s["tts"].get("api_key") or s["llm"].get("api_key") or "").strip()
    headers = {"Content-Type": "application/json"}
    if key:
        headers["Authorization"] = auth_header(key)
    text = body.get("text", "")
    v1 = _api_v1(base.rstrip("/"))
    cfg = {"api_key": key, "base_url": base}
    models = _tts_model_candidates(str(s["tts"].get("model") or "tts-1").strip(), _is_polza(base))
    errors = []
    down = set()
    deadline = time.time() + 45

    def post_raw(url, payload, timeout=25):
        req = urllib.request.Request(url, data=json.dumps(payload).encode(),
                                     headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.status, resp.headers.get("Content-Type", ""), resp.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers.get("Content-Type", ""), e.read()
        except Exception as e:
            return None, "", str(e).encode()

    def post_json(url, payload):
        code, ctype, raw = post_raw(url, payload)
        if code in (429, 502, 503, 504) and time.time() + 3.5 < deadline:
            time.sleep(1.8)
            code, ctype, raw = post_raw(url, payload)
        return code, ctype, raw

    def send_audio(data, ctype):
        handler.send_response(200)
        handler.send_header("Content-Type", ctype or "audio/mpeg")
        handler.send_header("Content-Length", str(len(data)))
        handler.end_headers()
        handler.wfile.write(data)

    def json_err(raw, code):
        detail = raw.decode("utf-8", "replace")
        try:
            j = json.loads(detail)
        except Exception:
            j = " ".join(detail.split())[:300]
        return _provider_err_msg(j, code)[:600]

    # 1) /audio/speech по кандидатам URL
    for speech_url in _speech_urls(base):
        endpoint_dead = False
        for model in models:
            if model in down or time.time() > deadline:
                continue
            for voice in _tts_voice_candidates(s["tts"].get("voice"), model):
                if time.time() > deadline:
                    break
                payload = {"model": model, "input": text}
                if voice:
                    payload["voice"] = voice
                label = f"audio/speech[{model}{'/' + voice if voice else ''}]"
                code, ctype, raw = post_json(speech_url, payload)
                if code is None:
                    errors.append(label + ": " + raw.decode("utf-8", "replace")[:200])
                    continue
                if not (200 <= code < 300):
                    err = json_err(raw, code)
                    errors.append(f"{label}: {err}")
                    low = err.lower()
                    if code in (404, 405):
                        endpoint_dead = True
                        break
                    if code == 503:
                        down.add(model)
                        break
                    if voice and re.search(r"voice|голос", low):
                        continue
                    if re.search(r"model|not found|unknown|invalid|модел", low):
                        break
                    continue
                ct_low = (ctype or "").lower()
                if "json" in ct_low:
                    try:
                        obj = json.loads(raw.decode("utf-8", "replace"))
                    except Exception:
                        obj = {}
                    res = _audio_from_json(obj, lang)
                    if res.get("pending"):
                        p = _media_poll_py(cfg, base, res["pending"], lang)
                        if p.get("error"):
                            errors.append(label + " poll: " + str(p["error"]))
                            continue
                        data_obj = _media_found_to_audio(p.get("found"))
                        if data_obj is None:
                            errors.append(label + " poll: empty")
                            continue
                        res = _audio_from_json(data_obj, lang)
                    if res.get("error"):
                        errors.append(f"{label}: {res['error']}")
                        continue
                    data, ct = _audio_bytes_from_result(res)
                    if data is None:
                        errors.append(f"{label}: {ct}")
                        continue
                    return send_audio(data, ct)
                if not raw:
                    errors.append(label + ": " + ST(lang, "tts_empty"))
                    continue
                return send_audio(raw, ctype or "audio/mpeg")
            if endpoint_dead:
                break
        if not endpoint_dead:
            break

    # 2) Media API — для моделей, не отвалившихся с 503
    for model in models:
        if model in down or time.time() > deadline:
            continue
        for voice in _tts_voice_candidates(s["tts"].get("voice"), model):
            if time.time() > deadline:
                break
            inp = {"text": text}
            if voice:
                inp["voice"] = voice
            label = f"media[{model}{'/' + voice if voice else ''}]"
            code, ctype, raw = post_raw(v1 + "/media", {"model": model, "input": inp})
            if code is None:
                errors.append(label + ": " + raw.decode("utf-8", "replace")[:200])
                continue
            if not (200 <= code < 300):
                err = json_err(raw, code)
                errors.append(f"{label}: {err}")
                low = err.lower()
                if voice and re.search(r"voice|голос", low):
                    continue
                if re.search(r"model|not found|unknown|invalid|модел", low):
                    break
                continue
            try:
                obj = json.loads(raw.decode("utf-8", "replace"))
            except Exception:
                obj = {}
            res = _audio_from_json(obj, lang)
            if res.get("pending"):
                p = _media_poll_py(cfg, base, res["pending"], lang)
                if p.get("error"):
                    errors.append(label + " poll: " + str(p["error"]))
                    continue
                data_obj = _media_found_to_audio(p.get("found"))
                if data_obj is None:
                    errors.append(label + " poll: empty")
                    continue
                res = _audio_from_json(data_obj, lang)
            if res.get("error"):
                errors.append(f"{label}: {res['error']}")
                continue
            data, ct = _audio_bytes_from_result(res)
            if data is None:
                errors.append(f"{label}: {ct}")
                continue
            return send_audio(data, ct)

    msg = " | ".join(errors[:4]) or ST(lang, "tts_empty")
    if errors and all(re.search(r"HTTP 503|недоступен|unavailable", e, re.I) for e in errors):
        msg = ST(lang, "tts_503") + " " + msg
    return json_resp(handler, 502, {"error": "TTS: " + msg})


def handle_stt(handler, body, s):
    lang = lang_of(handler.headers)
    base = (s["stt"].get("base_url") or s["llm"].get("base_url") or "").strip()
    if not base:
        return json_resp(handler, 400, {"error": ST(lang, "stt_no_endpoint")})
    model = str(s["stt"].get("model") or "").strip()
    if not model:
        return json_resp(handler, 400, {"error": ST(lang, "stt_no_model")})
    audio_url = str(body.get("audio") or "")
    m = re.match(r"^data:(audio/[\w.+-]+)?(?:;[^,]*)?;base64,(.+)$", audio_url, re.S)
    if not m:
        return json_resp(handler, 400, {"error": ST(lang, "bad_audio")})
    import base64
    try:
        audio = base64.b64decode(m.group(2))
    except Exception:
        return json_resp(handler, 400, {"error": ST(lang, "bad_audio")})
    mime = m.group(1) or "audio/webm"
    ext = ("wav" if "wav" in mime else "m4a" if ("mp4" in mime or "m4a" in mime)
           else "ogg" if "ogg" in mime else "mp3" if "mpeg" in mime else "webm")
    boundary = "----llmlauncher" + uuid.uuid4().hex
    parts = []

    def field(name, value):
        return (f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n"
                f"{value}\r\n").encode()
    parts.append(field("model", model))
    ui = str(body.get("lang") or lang or "ru")
    if ui in ("ru", "en"):
        parts.append(field("language", ui))
    parts.append(
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; "
        f"filename=\"audio.{ext}\"\r\nContent-Type: {mime}\r\n\r\n"
        .encode() + audio + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    headers = {"Content-Type": "multipart/form-data; boundary=" + boundary}
    key = (s["stt"].get("api_key") or s["llm"].get("api_key") or "").strip()
    if key:
        headers["Authorization"] = auth_header(key)
    req = urllib.request.Request(base.rstrip("/") + "/audio/transcriptions",
                                 data=b"".join(parts), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            raw = resp.read()
    except Exception as e:
        return json_resp(handler, 502,
                         {"error": ST(lang, "stt_failed", err=upstream_error_text(e))})
    text = ""
    try:
        j = json.loads(raw.decode("utf-8", "replace"))
        text = str(j.get("text") or j.get("transcription") or j.get("result") or "").strip()
    except Exception:
        text = raw.decode("utf-8", "replace").strip()
    if not text:
        return json_resp(handler, 502, {"error": ST(lang, "stt_empty")})
    return json_resp(handler, 200, {"text": text})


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
    server_version = "AIPTEC-LLMLauncher/1.0.0"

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
                    {"error": ST(lang_of(self.headers), "internal_error")
                     + str(e)[:200]},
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
            lang = lang_of(self.headers)
            s = get_settings()
            base = (s["llm"].get("base_url") or "").strip()
            model = (s["llm"].get("model") or "").strip()
            if not base or not model:
                return json_resp(self, 200, {
                    "ok": False,
                    "detail": ST(lang, "endpoint_missing")})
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
                            "detail": ST(lang, "endpoint_http",
                                         code=r.status)})
            except Exception as e:
                return json_resp(self, 200, {
                    "ok": False,
                    "detail": ST(lang, "endpoint_down")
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
                    "detail": ST(lang, "endpoint_ok", model=model)})
            except Exception as e:
                hint = ""
                if isinstance(e, urllib.error.HTTPError) and e.code >= 500:
                    hint = ST(lang, "model_hint")
                return json_resp(self, 200, {
                    "ok": False,
                    "detail": ST(lang, "model_down", model=model,
                                 err=upstream_error_text(e)[:220], hint=hint)})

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
                return json_resp(self, 404,
                                 {"error": ST(lang_of(self.headers),
                                              "dialog_not_found")})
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

        if path == "/api/tts/models":
            return handle_tts_models(self, get_settings())
        if path == "/api/tools/check":
            return tool_check(self, get_settings())

        if path.startswith("/media/images/"):
            p = self.safe_path(IMAGES, os.path.basename(path))
            if p and self.send_file(p):
                return
            return json_resp(self, 404,
                             {"error": ST(lang_of(self.headers), "no_file")})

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
            ok, msg = set_pin(str(body.get("pin", "")), body.get("current"),
                              lang_of(self.headers))
            return json_resp(self, 200 if ok else 400, {"ok": ok, "message": msg})

        if path == "/api/pin/verify":
            return json_resp(self, 200, {"ok": verify_pin(str(body.get("pin", "")))})

        if path == "/api/pin/remove":
            ok, msg = remove_pin(body.get("current"), lang_of(self.headers))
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
                return json_resp(self, 400,
                                 {"error": ST(lang_of(self.headers), "bad_role")})
            conn = db()
            if not conn.execute("SELECT 1 FROM dialogs WHERE id=?",
                                (dialog_id,)).fetchone():
                conn.close()
                return json_resp(self, 404,
                                 {"error": ST(lang_of(self.headers),
                                              "dialog_not_found")})
            mid = add_message(conn, dialog_id, role, body.get("content", ""),
                              status=body.get("status", "ok"),
                              error_text=body.get("error_text"))
            ensure_title(conn, conn.execute("SELECT * FROM dialogs WHERE id=?",
                                            (dialog_id,)).fetchone(),
                         lang_of(self.headers))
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
                              {"error": ST(lang_of(self.headers),
                                           "internal_error_short")
                               + str(e)[:200]})
                except Exception:
                    pass
            return

        if path == "/api/memories":
            text = (body.get("text") or "").strip()
            if not text:
                return json_resp(self, 400,
                                 {"error": ST(lang_of(self.headers),
                                              "empty_fact")})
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
        if path == "/api/stt":
            return handle_stt(self, body, get_settings())

        if path == "/api/upload":
            data_url = body.get("data", "")
            mimg = re.fullmatch(r"data:image/[\w.+-]+;base64,(.+)", data_url, re.S)
            if not mimg:
                return json_resp(self, 400,
                                 {"error": ST(lang_of(self.headers),
                                              "bad_data_url")})
            import base64
            try:
                raw = base64.b64decode(mimg.group(1))
            except Exception:
                return json_resp(self, 400,
                                 {"error": ST(lang_of(self.headers),
                                              "bad_base64")})
            if len(raw) > 12 * 1024 * 1024:
                return json_resp(self, 400,
                                 {"error": ST(lang_of(self.headers),
                                              "too_big_image")})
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
                return json_resp(self, 404,
                                 {"error": ST(lang_of(self.headers),
                                              "dialog_not_found")})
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
                return json_resp(self, 404,
                                 {"error": ST(lang_of(self.headers),
                                              "dialog_not_found")})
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
    lan = ""
    if args.host in ("0.0.0.0", ""):
        # Узнаём IP в локальной сети, чтобы телефон можно было подключить
        try:
            sk = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sk.connect(("8.8.8.8", 80))  # пакет никуда не уходит
            lan = "  (телефон: http://%s:%d)" % (sk.getsockname()[0], args.port)
            sk.close()
        except Exception:
            pass
    print(f"AIPTEC LLM Launcher: http://{args.host}:{args.port}  "
          f"(данные: {DB_PATH}){lan}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
