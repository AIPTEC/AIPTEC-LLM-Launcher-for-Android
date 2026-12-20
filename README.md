# AIPTEC LLM Launcher

Локальный мобильный клиент для LLM через API: свои OpenAI-совместимые эндпоинты, диалоги в локальной базе,
память-профиль, суммаризация длинных диалогов, генерация и правка изображений, web-search, озвучка (TTS)
и голосовой ввод (STT), ПИН-код, темы оформления, два языка интерфейса (RU/EN). Без аккаунтов и облаков.

Android-приложение полностью автономно: WebView + локальный JavaScript API поверх IndexedDB,
запросы к модели идут напрямую с устройства (реальный стриминг; при недоступном CORS — нативный HTTP-транспорт).

## Возможности

- **Диалоги**: история, поиск, архивация, переименование, удаление; сворачивание длинной истории в резюме.
- **Настройки модели**: пресеты характера, свой системный промпт, температура, язык ответов (авто/русский/English).
- **Память**: профиль пользователя и факты, которые подмешиваются в системный промпт.
- **Вложения**: до 3 изображений в сообщении, миниатюры, сжатие перед отправкой; картинки уходят модели мультимодально.
- **Инструменты**: генерация и правка изображений (формат API определяется автоматически: OpenAI `/images/*`,
  Media API v1/v2 с опросом статуса, chat-модели с генерацией картинок), web-search (DuckDuckGo, SearXNG, Brave).
- **Голос**: TTS через `/audio/speech` (поддерживаются и бинарный ответ, и JSON + base64) либо голосами системы;
  STT через `/audio/transcriptions` (запись MediaRecorder) либо голосовой ввод браузера.
- **Безопасность**: ПИН-код 4–8 цифр (экранная клавиатура), ключи API шифруются ключом от ПИН-кода.
- **Интерфейс**: тёмная/светлая/системная тема, RU/EN, адаптация под клавиатуру Android.

Скриншоты и описание — на сайте автора: [aiptec.pro](https://aiptec.pro).

## Установка (Android)

1. Скачай APK из раздела [Releases](https://github.com/AIPTEC/AIPTEC-LLM-Launcher-for-Android/releases) (или собери сам — см. ниже).
2. Установи, при первом запуске открой «Настройки» и укажи:
   - **Endpoint** — адрес OpenAI-совместимого API (например `https://api.example.com/v1`),
   - **Модель** — точный ID модели у провайдера,
   - **Ключ** — свой API-ключ (хранится только на устройстве).
3. Сохрани и общайся.

## Запуск на компьютере

```bash
python server/app.py --port 8070
```

Открой http://localhost:8070 — браузерный режим (сервер хранит данные в `data/`, приложение работает через HTTP API).
Автономный режим, как в APK: http://localhost:8070/?local=1 — вся логика выполняется в браузере (IndexedDB).

## Сборка APK

Требуется: Node.js 20+, JDK 21, Android SDK (переменная `ANDROID_HOME`).

```bash
npm install
npx cap sync android
cd android && ./gradlew assembleDebug
# Windows: gradlew.bat assembleDebug
```

APK: `android/app/build/outputs/apk/debug/app-debug.apk`.
Готовая сборка также собирается в GitHub Actions (`.github/workflows/build-apk.yml`) и прикладывается к релизам.

## Тесты и проверки

```bash
python -m unittest discover -s server/tests     # 10 тестов API (мок-LLM в tools/mock_llm.py)
for f in www/js/*.js; do node --check "$f"; done  # синтаксис фронтенда
```

## Структура

```
www/                фронтенд (index.html, css/, js/, vendor/, иконки)
  js/local.js        автономное API в браузере/WebView (IndexedDB, инструменты, TTS/STT)
  js/backend.js      адаптер к серверу (браузерный режим)
  js/chat.js         чат, вложения, действия с сообщениями
  js/voice.js        микрофон (Web Speech / MediaRecorder + API) и озвучка
  js/settings.js     настройки
  js/i18n.js         локализация RU/EN
server/app.py        Python-сервер (stdlib): API, БД SQLite, прокси к LLM
server/tests/        тесты API
android/             проект Capacitor (MainActivity с обработкой клавиатуры/IME)
tools/mock_llm.py    тестовый OpenAI-совместимый эндпоинт
tools/make_icons.py  генерация иконок
```

## Приватность

Все диалоги, настройки, память и ключи хранятся только на устройстве пользователя (IndexedDB в APK,
SQLite в серверном режиме). Приложение не имеет своей серверной части и не собирает телеметрию.
Запросы уходят только на те эндпоинты, которые указал пользователь. API-ключи в репозиторий не входят.

## Лицензия

MIT — см. [LICENSE](LICENSE).

## Автор

- Сайт: [aiptec.pro](https://aiptec.pro)
- GitHub: [github.com/AIPTEC](https://github.com/AIPTEC)
- Репозиторий: [AIPTEC/AIPTEC-LLM-Launcher-for-Android](https://github.com/AIPTEC/AIPTEC-LLM-Launcher-for-Android)
- Telegram: [@freshoflash](https://t.me/freshoflash)
- Почта: [aiptec@proton.me](mailto:aiptec@proton.me)
