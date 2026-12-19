# Мой LLM (llm-launcher)

Локальный чат-клиент для LLM: свои endpoint'ы (OpenAI-compatible), диалоги в SQLite,
память-профиль пользователя, суммаризация длинных диалогов, инструменты (изображения,
web-search), PIN-блокировка, три темы + системная. Без аккаунтов, всё локально.

- SPEC.md — спецификация
- TODO.md — фазы и прогресс
- docs/HANDOFF.md — состояние проекта для следующей сессии

Стек: Python 3 (stdlib) сервер + vanilla JS фронтенд. Запуск: `run_server.bat`
→ http://localhost:8070. Этап 2 — Android APK через Capacitor (как tarot-offline).
