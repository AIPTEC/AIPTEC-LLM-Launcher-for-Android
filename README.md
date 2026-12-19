# AIPTEC LLM Launcher (llm-launcher)

Локальный чат-клиент для LLM: свои endpoint'ы (OpenAI-compatible), диалоги в SQLite,
память-профиль пользователя, суммаризация длинных диалогов, инструменты (изображения,
web-search), PIN-блокировка, темы + системная, два языка (RU/EN, наследование от
системы). Без аккаунтов, всё локально.

- SPEC.md — спецификация
- TODO.md — фазы и прогресс
- docs/HANDOFF.md — состояние проекта для следующей сессии

Стек: Python 3 (stdlib) сервер + vanilla JS фронтенд + Capacitor (Android).

## Запуск на компьютере

`run_server.bat` → http://localhost:8070 (сервер слушает 0.0.0.0, в логе печатается
адрес для телефона, например `http://192.168.11.214:8070`).

## Запуск на телефоне (APK)

1. На компьютере запустить `run_server.bat` (он же открывает браузер).
2. Установить APK (`dist/AIPTEC-LLM-Launcher-*.apk`, или собрать: `npm run build:android`).
3. В приложении указать адрес сервера: `http://IP-компьютера:8070` (экран подключения
   появляется при первом запуске). Телефон и компьютер должны быть в одной сети.

Приложение — тонкий клиент: весь интерфейс и данные отдаёт сервер на компьютере,
в APK только веб-оболочка. Ключи и диалоги хранятся на компьютере.

## Сборка APK

```bash
npm install
npx cap sync android
cd android && ./gradlew assembleDebug   # либо npm run build:android
```

Иконки: `python tools/make_icons.py` (источник — assets/icon-source.png и
assets/icon-foreground.png; для Android после правок: `npx capacitor-assets generate --android`).
