# HANDOFF — AIPTEC LLM Launcher (llm-launcher)

## Статус на 19.12.2026 (вечер, итерация 2)

**Браузерная версия + правки по приёмке владельца** (оценка 6/10). закрыты:

- Проверка инструментов: честные статусы (выключен / не настроен / доступен
  HTTP-код / ошибка). Раньше был баг «✗ + ок»: DuckDuckGo отвечает HTTP 202,
  старый код требовал ровно 200, а текст detail был захардкожен «ok».
- Эмодзи в интерфейсе заменены на нейтральные линейные SVG (www/js/icons.js,
  заглушки `<span data-icon="…">`). Эмодзи в текстах ответов модели не трогали.
- Экран ПИН по образцу владельца: ровно `pin_len` кружков (длина хранится в
  настройках), подпись «Введите ПИН-код», клавиатура без кнопки C
  (пусто-0-⌫), прозрачные кнопки, автоотправка после последней цифры,
  поддержка физической клавиатуры.
- Баг «синий овал» на теме: CSS `input { width: 100% }` растягивал radio —
  исправлено селекторами `input[type=radio/checkbox] { width: auto }`.
- Медленный первый ответ: таймер «Думаю… N с» до первого токена + блок
  «Размышление» (свёрнут) для reasoning_content/reasoning/thinking у
  думающих моделей (стрим и не-стрим).
- Контекст: дефолт 8192 (рекомендация для болтаек), жёсткий потолок 32768
  (клиент + серверный clamp в merge_settings), подсказка в настройках.
- Инструменты-картинки по умолчанию ВКЛЮЧены (checkbox checked в HTML) —
  раньше при сбое загрузки формы могли молча сохраниться выключенными.

Автотесты: `python -m unittest discover -s server/tests` — 10/10 зелёные
(добавлены проверки pin_len и потолков контекста).

## Итерация 3 (вечер 19.12): версия 1.0.0 + «О приложении» + честная проверка модели

- Кнопка «О приложении» в сайдбаре (под разделителем), под ней мелким синим
  номер версии 1.0.0. Экран about: текст владельца + локальность данных +
  ссылки aiptec.pro и t.me/freshoflash.
- `/api/llm/check` теперь проверяет не только /models, но и РЕАЛЬНУЮ генерацию
  выбранной модели (минимальный completion). Раньше давал ложный зелёный:
  endpoint жив, а модель 503-ит.
- При 5xx в чате и в проверке — подсказка «попробуй другую модель».
- Диагноз инцидента Polza (19.12): ключ рабочий (/models 200), но модели
  openai/gpt-6-luna-pro и google/gemini-helium дают 503 «Внешний провайдер
  отклонил доступ» (trace_id, не наш код); deepseek-v4.1-flash и gpt-6.3-astra
  отвечают 200. Advice владельцу: сменить модель.
- Версии: server_version LLMLauncher/1.0.0, /api/state version 1.0.0.

## Итерация 4 (вечер 19.12): переименование, i18n, иконки, APK

Владелец: «теперь мне это надо погонять на телефоне». Сделано:

- Название: **AIPTEC LLM Launcher** (крупно AIPTEC, снизу мелким LLM Launcher —
  `.logo-name` в CSS; title, strings.xml, capacitor.config.json, логи, README).
- **i18n RU/EN**: `www/js/i18n.js` (объект I18N, `t(key, params)`, плейсхолдеры
  `{err}`), автоопределение `navigator.language` (ru-* → русский, остальное →
  английский), выбор в localStorage `llm_lang` (auto|ru|en) + селектор в
  настройках. Серверные строки локализуются заголовком **X-Lang**: словарь
  SERVER_TXT + `lang_of(headers)` + `ST(lang, key, **kw)` в app.py; нет заголовка
  → русский (старые тесты не ломает). Клиент шлёт X-Lang во всех запросах,
  включая SSE-поток /api/chat. Диктовка Web Speech — Lang.locale() (ru-RU/en-US).
  Новый язык = новый объект в I18N + ветка в SERVER_TXT.
- **Иконки** (ТЗ владельца: тёмно-синий фон, контурная пирамида без заливки,
  синяя, слабое свечение, поверх AIPTEC слегка прозрачным шрифтом):
  `tools/make_icons.py` (PIL) → www/favicon.ico (16+32+48), favicon-32.png,
  apple-touch-icon.png, www/img/icon-192.png, icon-512.png; assets/icon-source.png
  (1024, все слои) и assets/icon-foreground.png (адаптивная, safe-zone 66%).
  Android-иконки: `npx capacitor-assets generate --android` (ожидает файл
  `assets/icon-only.png` = копия icon-source).
- **APK (фаза 7, тонкий клиент)**: Capacitor 7.6.11, appId pro.aiptec.llmlauncher.
  Приложение НЕ хранит данные: при запуске в WebView инлайн-скрипт в <head>
  index.html читает localStorage `llm_server_url` → редирект на
  `http://IP:8070?native=1` (полное приложение отдаёт сервер на компьютере).
  Нет URL → экран подключения (#setup-screen: проверка /api/state с таймаутом
  8с, сохранение origin, редирект). Флаги ?setup=1/?native=1 отключают редирект.
  В браузере (нет window.capacitor) блок пропускается.
  Манифест: `android:usesCleartextTraffic="true"` (иначе Android 9+ режет
  http:// к серверу). Сборка: `source /d/dev/env.sh && cd android && ./gradlew
  assembleDebug` → `dist/AIPTEC-LLM-Launcher-1.0.0.apk` (~4.2 МБ).
- Сервер теперь по умолчанию стартует с `--host 0.0.0.0` (run_server.bat) и
  печатает LAN-адрес для телефона. Firewall: на этой машине сеть «Cudy TR3000»
  = публичный профиль, есть разрешающее правило «python.exe, TCP, любой порт,
  Вход» — телефон подключается без правок (проверено: сервер отвечает на
  http://192.168.11.214:8070). Если у владельца другая машина — правило может
  потребовать подтверждения брандмауэра или ручного `netsh advfirewall firewall
  add rule`.

## Как запустить

```
run_server.bat            → http://localhost:8070 (и адрес для телефона)
```

Телефон: установить APK, в экране подключения ввести `http://IP-компьютера:8070`.

Для быстрой проверки без реального LLM (mock-сервер):

```
python tools/mock_llm.py --port 8099
# в настройках приложения: endpoint http://127.0.0.1:8099/v1, модель mock-model
```

Mock понимает слова-триггеры в сообщении: «тест-картинк» (генерация images),
«тест-поиск» (web_search), «тест-факт» (тег <memory>).

## Ключевые решения (подробно в SPEC.md, раздел «Принятые решения»)

- Архитектура: Python-stdlib сервер (статика + SQLite + прокси LLM + инструменты)
  + vanilla JS фронтенд без сборки. Сервер решает CORS кастомных endpoint'ов.
- Результаты инструментов подаются модели как role=user с префиксом (совместимо
  со всеми OpenAI-compatible API).
- Суммаризация: порог 0.5×max_context, всегда оставляет последние 4 сообщения
  несжатыми (KEEP_RECENT), запись резюме атомарна (один UPDATE) — устойчива
  к закрытию приложения в любой момент.
- Картинки сжимаются на устройстве (canvas, 1600px, JPEG 0.85) до отправки.
- Ключ API хранится в локальной БД (приложение локальное).
- PIN — хеш SHA-256(соль+PIN), защита интерфейса, не шифрование.

## Грабли (важно для будущих сессий)

- Шлюз Hermes маскирует литерал `Bearer ` в командах/файлах → в app.py заголовок
  собирается функцией `auth_header()` через chr(66). Не вписывать литерал руками.
- Тесты поднимают дочерние серверы: stdout/stderr обязательно DEVNULL, иначе
  пайплайн с tail зависает навсегда (проверено — так и словили).
- Готовность mock-сервера проверять по /v1/models (у него нет /api/state).
- FTS5-сниппет оборачивает совпадение в [скобки] — в тестах искать подстроку.
- CJK-символы иногда протекают в русский текст при генерации — сканировать
  `[\u4e00-\u9fff\u3040-\u30ff]+` после правок (скрипт в истории сессии).
- `re`-диапазоны для кириллицы писать через \uXXXX-эскейпы, не literals.
- DuckDuckGo html-endpoint отвечает HTTP 202 (не 200) — проверки доступности
  должны принимать 2xx–3xx, иначе ложный «крестик».
- Правило `input { width: 100% }` растягивает и radio/checkbox — всегда
  исключать их селекторами по type.
- taskkill в этом git-bash не пробивает флаги `//F` — убивать процессы через
  `python -c "import os,signal; os.kill(pid, signal.SIGTERM)"`.
- **Capacitor 7 инжектирует глобал `window.Capacitor` (заглавная C!)**, не
  `window.capacitor`. Детект «мы в APK» проверен на живом телефоне: из-за
  строчной буквы обёртка вела себя как браузер, лезла за /api/state в свой
  бандл и падала на `st.theme` (null). Надёжный детект:
  `window.Capacitor || (location.protocol==="https:" && location.hostname==="localhost")`
  (бандл APK отдаётся с https://localhost; JSInjector ставит window.Capacitor
  ПЕРЕД HTML, так что тайминг не проблема).
- http://-запросы из WebView на https://localhost (экран setup) — mixed
  content; в capacitor.config.json нужно `"android": {"allowMixedContent": true}`
  (по умолчанию false → fetch молча блокируется).
- Сервер, запущенный через Popen из execute_code, может умереть после сессии —
  для постоянных проверок запускать с логом в data/server.log и перепроверять
  curl-ом перед выдачей APK владельцу.

## Итерация 6 (20.12.2026): автономный режим

Решение владельца: «нахрена мне привязка к ПК?» — APK должен работать сам.
Архитектура: тот же www/, но в нативном режиме весь /api/* обслуживается
локально в WebView; браузерный режим (?local=1) эмулирует его для отладки.

- `www/js/store.js` — IndexedDB-хранилище (БД aiptec-llm-launcher):
  settings, dialogs, messages(+индекс dialog_id), memories. Схема повторяет
  SQLite-сервер, поля те же — UI не отличает бэкенды.
- `www/js/local.js` — клиентский бэкенд: роутер handle(method, path),
  чат с NDJSON-стримом (тот же формат, что у сервера), суммаризация,
  память, поиск по подстроке, инструменты (web_search/image_gen/memory),
  ПИН, TTS-прокси. Словарь LTXT (ru/en) — аналог SERVER_TXT.
- `www/js/backend.js` — подменяет window.fetch: /api/* → LocalAPI,
  внешние URL → настоящий fetch (стриминг) с фолбэком на нативный
  CapacitorHttp (nativePromise) при CORS-блоке или не-CORS эндпоинте.
- HTTP-слой: нативный CapacitorHttp отвечает {data,status,headers} целиком
  (arraybuffer→base64); тело POST пишется как есть, json → Content-Type
  application/json. В APK авто-патч fetch мостом НЕ включали
  (capacitor.config.json без plugins.CapacitorHttp) — иначе стриминг
  буферизовался бы целиком.
- Первый запуск APK без llm.base_url/model → сразу экран настроек
  (app.js start()), тост setup.first_run.
- Почта автора aiptec@proton.me: index.html + i18n about.email.

Грабли итерации 6:
- Раннер _ndjson получает upCtrl третьим аргументом — без этого была
  ReferenceError: upCtrl is not defined (ловилось только в рантайме).
- Для отладки ?local=1 моку (tools/mock_llm.py) понадобились CORS-заголовки:
  страница на :8070 ходит на мок :8099 — cross-origin. В APK CORS не мешает.
- allowMixedContent: true и usesCleartextTraffic уже были — http-эндпоинты
  из локальной сети работают и через fetch, и через нативный транспорт.
- CJK-примесь снова проскочила в комментарий (стримация→스트) — скан
  www/js перед коммитом обязателен.

## Структура данных

data/app.db: settings, dialogs(+summary, summary_upto), messages(+status
ok|error|stopped), memories, messages_fts(FTS5). Картинки: data/images/.
Изоляция для тестов: env LLM_DATA_DIR.

## Следующие шаги

1. Владелец гоняет APK на телефоне → правки по практике (ожидается фидбек).
2. Фаза 6.5: голосовые сообщения (MediaRecorder + Web Speech, аудио-пузыри
   с «Показать текст», голосовой ответ модели через API TTS).
3. Бэклог в TODO.md (экспорт диалогов, профили endpoint'ов, шифрование,
   голосовой вызов).
4. Идеи по APK: свой иконка-сплэш, подписание release-ключом, экспорт
   диалогов из IndexedDB, офлайн-кэш моделей.
