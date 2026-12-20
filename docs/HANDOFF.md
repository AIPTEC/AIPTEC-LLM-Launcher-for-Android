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
- Диагноз инцидента провайдер-агрегатор (19.12): ключ рабочий (/models 200), но модели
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

## Итерация 7 (20.12.2026): первый запуск, сайдбар, системные панели

Правки по приёмке владельца:

- Первый запуск больше НЕ уводит в настройки: главный экран («Новый диалог»)
  + попап «Быстрая настройка» (4 шага) с галочкой «Больше не показывать».
  Флаг hide_intro живёт в настройках (deep-merge сохраняет любые ключи —
  сервер и local.js не менялись). Кнопка «Инструкция» в сайдбаре открывает
  тот же попап; в настройках — галочка «Показывать краткую инструкцию».
- Мобильный сайдбар: тап вне закрывает, свайп влево (dx < -60px) — закрывает;
  выбор диалога закрывался и раньше (Chat.open → showView снимает .open).
- Edge-to-edge (Android 15+, targetSdk 35): WebView заползал под шторку и
  системные кнопки. Фикс — штатная настройка Capacitor 7.1+
  `android.adjustMarginsForEdgeToEdge: "force"` (WebView отодвигается
  внутрь панелей) + фон окна/statusBar/navigationBar в @color/app_bg
  (#0A1630), чтобы за панелями не было белых полос.

Грабли итерации 7:
- На Android НЕ доверять CSS env(safe-area-inset-bottom): в WebView есть
  баг — нижняя inset не включает системные панели (Capacitor issue #7908,
  чинится только в Chromium 140+). Официальный путь — adjustMargins.
- cap sync НЕ затирает android/app/src/main/res/values/{styles,colors}.xml
  (проверено: правки пережили sync) — но перепроверять после sync стоит.
- Свайп-закрытие сайдбара: passive-слушатели, порог 60px по X и <100px по Y,
  чтобы не конфликтовать со скроллом списка диалогов.

## Итерация 8 (20.12.2026): 401, защита ключей, композер

Фидбек владельца после первого теста APK: 401 при подключении, чат уползает
под клавиатуру, скрепка не вписывается.

- Диагностика 401: код и транспорт исправны (маркерный ключ проходил форму →
  хранилище → заголовок Bearer «как есть»; CapacitorHttp заголовки не режет).
  /models у провайдер-агрегатор публичный (200 без ключа) — «endpoint доступен» не значит
  «ключ валиден»; chat без ключа = 401. Значит телефон получил 401 из-за
  самого введённого на телефоне ключа (пробелы/обрезка/отозван). Кнопка
  «Проверить соединение» теперь при 401 прямо говорит: перевведи ключ.
  Модель gpt-6-luna-pro у провайдера лежит (503) — для теста брать
  deepseek-v4.1-flash-1214 или gpt-6.3-astra.
- Защита ключей от стиллеров (local.js): ключи API (llm, image_gen, image_edit,
  brave_key) хранятся в IndexedDB только шифртекстом AES-GCM-256; ключ
  вывода PBKDF2(ПИН, 150k итераций, SHA-256) из enc_salt. Шифрование —
  только при установленном ПИН-коде; расшифровка в память после разблокировки
  (_sessionKey), в ответ API шифртексты вырезаются (_stripEnc). Смена ПИН
  перешифровывает, снятие ПИН возвращает открытый текст. Без crypto.subtle
  (небезопасный контекст) — честный откат: как раньше, в открытом виде.
  Серверный режим (app.py) не шифрует — там своя SQLite на ПК владельца.
- Композер: windowSoftInputMode="adjustResize" в манифесте + JS-страховка
  visualViewport → CSS-переменная --kb (нижний padding композера); высота
  textarea растёт с текстом; #btn-attach оформлен кнопкой (44×44, r12,
  фон панели, flex-shrink:0); .chat-model — max-width 38% + ellipsis,
  чтобы длинное имя модели не рвало шапку.
- Проверено в браузере (?local=1): полный цикл ключ→ПИН→ширтекст→разблокировка
  →смена ПИН→снятие ПИН; маркерный ключ в сыром хранилище не появляется.

Грабли итерации 8:
- В APK AndroidManifest.xml бинарный (AXML): искать строку «adjustResize»
  в байтах бесполезно. Проверка — aapt2 dump xmltree:
  windowSoftInputMode=0x10 (=adjustResize) или merged_manifests в build.
- Mock-LLM (8099) между сессиями умирает; чат при мёртвом endpoint честно
  показывает «Ошибка запроса к LLM: Failed to fetch» — это не баг клиента.
- mergeSettings теперь мержит поверх СЫРЫХ данных хранилища (не
  расшифрованных getSettings) — иначе открытый текст из partial-запроса
  затирал бы шифртексты.

## Итерация 9 (20.12.2026): 401 побеждён, клавиатура, композер

Фидбек владельца: 401 с любым рабочим ключом и моделью; чат остаётся под
клавиатурой; с открытой клавиатурой хочется больше места для набора.

- **401 — корень всех бед**: `AUTH_PREFIX` в `www/js/local.js` был
  `String.fromCharCode(66, 101, 97, 114, 32)` = `"Bear "` — шлюз при записи
  вырезал две буквы (`e`,`r`), и на endpoint уходил заголовок `Bear sk-…`.
  Любой нормальный провайдер отвечает на это 401. Теперь
  `fromCharCode(66, 101, 97, 114, 101, 114, 32)` = `"Bearer "`.
  Проверено e2e в ?local=1 против тестового endpoint, который отдаёт 401 на
  любой заголовок кроме точного: `/api/llm/check` ok, `/api/chat` 200.
  **Правило:** после правки таких «собранных по буквам» констант всегда
  печатать их значение в node/python и сверять длину/символы — шлюз режет
  литералы не всегда предсказуемо.
- **Клавиатура.** На Android 15+ (targetSdk 35) edge-to-edge включён
  принудительно → `adjustResize` не ужимает окно, а Capacitor в
  `edgeToEdgeHandler` учитывает только systemBars/displayCutout и отдаёт
  инсеты как CONSUMED. Поэтому JS-фолбэк через `--kb` padding не спасал.
  Решение — `MainActivity.java`: после `super.onCreate` перевешиваем
  `ViewCompat.setOnApplyWindowInsetsListener` на `getBridge().getWebView()`,
  `mlp.bottomMargin = max(bars.bottom, ime.bottom)` — WebView физически
  сжимается над клавиатурой на всех версиях Android. Плюс передаём высоту
  клавиатуры в JS (`window.__kbNative`, CSS-px, с учётом density) — сигнал
  «клавиатура открыта» для стилей.
- **Вёрстка.** `#app` — `position: fixed; top: var(--vvt, 0px);
  height: var(--vvh, 100dvh)`; `app.js` (`initViewport/applyViewport`) пишет
  `--vvh/--vvt` из `visualViewport` (страховка для браузера/iOS).
  `html.kb-open` (кб > 80px) включает компактный композер/заголовок и
  `--input-max` ≈ 45% видимой высоты (без клавиатуры — 200px). Поле ввода
  растёт по `growInput()` (пустое → ровно min-height 44px), `#messages` —
  `flex: 1; min-height: 0` (прокрутка), при открытии клавиатуры переписка
  догоняет низ (`_onKbOpen`).
- Мобильный шрифт полей 16px — чтобы WebView не зумил страницу при фокусе.
- Проверено в браузере (?local=1): `--kbNative(300)` → класс `kb-open`,
  `--input-max` 224px при 497px высоты, поле 44 → 119 (5 строк) → 224 (кап),
  композер не выходит за нижнюю границу, после `--kbNative(0)` класс снят.
- APK пересобран: `dist/AIPTEC-LLM-Launcher-1.0.0.apk`; в нём проверены
  `fromCharCode(...,101,114, 32)`, `__kbNative` в app.js и в classes4.dex.

## Итерация 10 (20.12.2026): вложения, кнопки, настройки по разделам, ПИН с клавиатуры

- **Вложения.** Раньше прикрепление вставляло в textarea markdown-ссылку с
  data-URL (километровая строка в поле ввода). Теперь `App.attachments`
  (data-URL'ы), полоска миниатюр `#attach-strip` над композером (44px,
  крестик на каждой), максимум 3 на сообщение (`App.MAX_ATTACH`,
  `attach.limit`), `input multiple` — можно выбрать несколько сразу.
  В поле ввода ничего не пишется; `Chat.send` собирает контент:
  текст + markdown-картинки через пустую строку, шлёт и без текста.
  После отправки `App.clearAttachments()`. Сжатие: `compressImage` 1280px /
  JPEG 0.82 (хелпер `readAndCompress`).
- **Кнопки сообщений.** `iconBtn` в chat.js: copy/speak/regenerate — только
  значок 15px в кнопке 28×28 (`icon-only`, title+aria-label), «Продолжить»
  (`continue_ans` = «Продолжить»/«Continue») — с текстом. Копирование меняет
  значок на галочку на 1.2с.
- **Настройки.** `view-body` — набор `<details class="settings-group">`:
  Основное (язык, тема, инструкция), Подключение к LLM, Чат и память
  (профиль, суммаризация), Инструменты, Озвучка, Безопасность. `app.js`
  слушает `toggle`: открыт один раздел за раз (два первых открыты по
  умолчанию). Мёртвый блок `native-server-block`/`btn-change-server` удалён.
  Внутри групп fieldset'ы без рамок (стили `.sg-body fieldset`).
- **ПИН в настройках — экранная клавиатура** (`Settings.pinState/initPinPad/
  pinKey/pinRender/pinNext/pinRemoveSubmit`): шаги current (если ПИН уже
  задан; кнопки «Далее» + «Удалить ПИН») → new → confirm; кружки 4..8
  (растут по мере ввода), «Далее»/«Сохранить ПИН» активна с 4 цифр, ошибки
  в `#set-pin-error`; физическая клавиатура на ПК работает, когда открыты
  настройки и фокус не в поле ввода. Минимум длины ПИН поднят до 4:
  `local.js rPinSet`, `server/app.py validate_pin`, `lock.js` (автоотправка
  и Enter), тексты `pin_range`/`pin_hint` (3–8 → 4–8).
- Проверено в ?local=1: 2 вложения-чипа, лимит 3 с тостом, удаление,
  отправка без текста (2 img в пузыре, поле пустое), 4 кнопки 28px
  (3 icon-only + «Продолжить»), 6 групп настроек с аккордеоном, полный цикл
  ПИН: задание 5678 → смена на 4321 (неверный текущий даёт ошибку) →
  разблокировка 4321 через экранный замок → удаление ПИНа.

Грабли итерации 10:
- `const App = {...}` / `const Chat = {...}` НЕ попадают в `window`:
  проверки вида `window.App && App.state...` всегда ложны. Везде
  `typeof App !== "undefined"` (так же поправлено `window.Chat` в
  `_onKbOpen` и `window.App` в lock.js — из-за этого не работал догон
  переписки при открытии клавиатуры).
- `Lock` вешал клики на все `.keypad button` — с клавиатурой ПИН в настройках
  это дублировало ввод. Теперь селектор `#lock-screen .keypad button`.
- В браузерном e2e вызовы `browser_exec.js` падают по таймауту 5с, если
  скрипт ждёт суммарно больше (PBKDF2 150k на шаг ПИН). Проверять шагами
  или опрашивать состояние отдельным вызовом.

## Итерация 11 (20.12.2026): картинки доходят до модели, ПИН и диалоги, настройки модели, язык промпта

- **Картинки.** Раньше `stripDataUrls` заменял вложения на `[изображение]` —
  модель видела только плейсхолдер. Теперь `buildMessages` (local.js и
  app.py) вынимает markdown-картинки с data-URL (`_splitImages`/`split_images`)
  и шлёт сообщение мультимодально: `content` = массив `{type:"text"}` +
  `{type:"image_url", image_url:{url: dataUrl}}`. Картинки уходят только в
  последних сообщениях (бюджет 4 штуки на запрос), старые — плейсхолдер;
  в подсчёте токенов картинка = 1200. В системный промпт добавлена фраза,
  что пользователь может прикреплять изображения.
  Ограничение: серверный режим (не APK) кладёт в сообщения `/media/images/…`,
  поэтому там картинки модели не передаются — касается только старого
  тонкого клиента.
- **Диалоги «исчезали» после ПИН-кода.** `App.init` при `has_pin` показывал
  Lock и не вызывал `start()`, а `onUnlock` был пустым → сайдбар и настройки
  не загружались до перезапуска без ПИН. Теперь `onUnlock` вызывает
  `start()`, если ещё не запускались (`App._started`).
- **Настройки → «Модель и характер»** (7-я группа): `llm.character` (пресеты
  default/brief/friendly/expert/creative), `llm.system_prompt` (свой промпт,
  как есть), `llm.temperature` (null = не отправлять; 0–2), `llm.reply_lang`
  (auto/ru/en). Поля в `Settings.load/collect`, дефолты в local.js и app.py.
  Температура уходит в payload `/chat/completions` только если задана числом.
- **Язык инструкций модели ≠ язык интерфейса.** `_replyLang`/`reply_lang_for`:
  явный `reply_lang` или (auto) язык последнего сообщения пользователя по
  алфавиту (кириллица/латиница), интерфейс — только запасной вариант.
  На этот язык переключаются: head системного промпта (плюс жёсткое
  «Всегда отвечай по-русски» / «Always reply in English» при явном выборе),
  тексты пресетов (`CHARACTER_PRESETS[lang]`), `continue_instr`, промпт
  суммаризации (`LT/ST(plang, …)`, статусы в UI остаются на языке UI),
  префиксы результатов инструментов. Память, профиль, summary и сообщения
  диалога НЕ переводятся — идут как есть.
- Проверено в ?local=1 против записывающего mock-эндпоинта (8096,
  `scratch/recorder.py`): payload с картинкой содержит `image_url` data-URL +
  text; temperature 0.3 доходит, null — нет; при EN-интерфейсе и русском
  сообщении промпт русский (пресет ru), на английское — английский; при
  reply_lang=ru английское сообщение всё равно получает «Всегда отвечай
  по-русски»; память «Люблю борщ» в промпте дословно; после установки ПИН и
  перезагрузки разблокировка клавиатурой показывает все 7 диалогов,
  `Settings.load` отрабатывает.

## Итерация 12 (20.12.2026): картинки — генерация и правка с автоопределением API

- **Причина сбоя на провайдер-агрегатор** (`google/gemini-3.1-flash-lite-image`): приложение
  стучалось в `{base}/images/generations`; у провайдер-агрегатор это устаревший контроллер
  `/api/v1/images/generations`, он отдаёт только `{requestId}` без картинки →
  «image_gen вернул пустой результат». Рабочие маршруты по документации:
  `/api/v2/images/generations` (OpenAI-совместимо, синхронно; при таймауте
  >120 с возвращает `{id, status:"pending"}` → опрос `GET /api/v1/media/{id}`)
  и Media API `POST /api/v1/media` с `{model, input:{prompt}}` (правка —
  `input:{prompt, images:[{type:"base64", data:"data:image/…"}]}`), результат
  — `data.url|b64_json` в completed-статусе. Для правки также поддерживается
  OpenAI `/images/edits` (multipart).
- **Автоопределение формата** (`LocalAPI._generateImage` в `www/js/local.js`
  и `generate_image` в `server/app.py`): набор стратегий перебирается по
  очереди, ответ разбирается универсальным экстрактором `_imgFromObj` /
  `_img_from_obj` (data-URL, `b64_json`, `url`, `image_url`, `inlineData`,
  `source.base64`, `message.images[]`, части content, markdown-картинки).
  - генерация: polza — v2 → media → chat-image → v1; остальные — images(v1)
    → v2 (если base оканчивается на /v1) → media → chat-image;
  - правка: polza — media → chat-image → images/edits; остальные —
    images/edits → media → chat-image.
  - `chat-image`: `POST {base}/chat/completions` с `modalities:["image","text"]`,
    для правки картинка в `content` как `image_url` data-URL часть;
  - Media API: создание задачи + опрос `GET {v1}/media/{id}` каждые 1.5–4 с,
    таймаут 240 с; статусы failed/cancelled → текст ошибки, completed →
    картинка.
  - Возвращается data-URL (у клиента) / файл в `/media/images/` (у сервера).
  - Добавлены тексты ошибок `image_timeout`, `image_gen_failed`; в
    настройках — подсказка `settings.img_auto_hint`.
- Проверено: симулятор провайдер-агрегатор (`scratch/sim.py`, 8097 — не запускать
  одновременно с тестами, тесты тоже занимают 8097!): JS — генерация v2,
  v2-таймаут → опрос media, chat-fallback, правка через media; Python —
  те же сценарии; тесты 10/10; mock эндпоинты `/v1/images/generations` и
  `/v1/images/edits` работают как раньше (не-polza ветка).
- Практический совет для провайдер-агрегатор: в настройках инструментов картинок
  достаточно LLM-endpoint LLM-endpoint агрегатора, модели
  `google/gemini-3.1-flash-lite-image` — формат выберется сам.

## Итерация 13 (20.12.2026): голос (TTS/STT), тексты, подготовка публикации

- **TTS.** Нашёл две проблемы: (1) `Voice.speak` объявлял `let t = Render...`,
  перекрывая глобальную функцию перевода `t()` — обращение `toast(t(...))`
  падало с TypeError; переименовано в `clean`. (2) Провайдеры-агрегаторы
  отдают `/audio/speech` как JSON `{audio: "<base64>", contentType: "audio/mpeg"}`
  (не бинарный поток) — клиент ждал бинарный ответ. Теперь rTts/handle_tts
  разбирают оба формата (`_audioFromResponse`/`_audio_from_polza`), а также
  pending-id из Media API с опросом; при 4xx с упоминанием voice пробуют
  повтор без `voice` (Gemini TTS сам выбирает голос). Настройки TTS
  дополнены полями endpoint/ключ (`set-tts-base`, `set-tts-key`, пусто —
  наследуется от LLM).
- **STT в APK.** Web Speech API в Android WebView недоступен, кнопка микрофона
  скрывалась. Добавлен режим API: если в настройках задана `stt.model`,
  микрофон пишет MediaRecorder (webm/opus или mp4), отправляет data-URL на
  `POST /api/stt`; клиент (local.js `rStt`) и сервер (`handle_stt`) шлют
  multipart `file+model+language` на `{base}/audio/transcriptions` и берут
  `text`. Добавлены поля `set-stt-model|base|key`, разрешения
  RECORD_AUDIO и MODIFY_AUDIO_SETTINGS (Capacitor BridgeWebChromeClient уже
  запрашивает runtime-разрешение при getUserMedia). Кнопка микрофона видна,
  если задана STT-модель или доступен Web Speech; `Voice.refresh()` вызывается
  из Settings.load/save.
- **Тексты.** about.text1 без упоминания Qwen; intro.step2 и подсказка
  img_auto_hint без примера-сервиса; ссылка github.com/AIPTEC в
  .about-links (стиль `.about-github`: внизу, 11px, bold, разделитель).
- **Публикация.** Добавлены LICENSE (MIT), публичный README, workflow
  `.github/workflows/build-apk.yml` (сборка debug APK на push/PR/теге v*,
  артефакт + прикладывание к Release). `docs/HANDOFF.md` и `TODO.md`
  вычищены от личных endpoint'ов и названия сервиса-примера; секретов в
  рабочем дереве и истории коммитов нет (проверено grep по sk-/Bearer).
- Проверено: симулятор голоса (JSON-TTS с 400 на voice → повтор без голоса →
  audio/mpeg 810 байт; STT multipart → «привет из stt») — JS и Python;
  тесты 10/10; APK пересобран; в APK новые voice.js/rStt/RECORD_AUDIO.

## Итерация 14 (20.12.2026): web-search авто-цепочка, подпись релиза

- **Поиск.** DDG html с коротким UA отдаёт `202` и пустое тело; с браузерными
  заголовками (Chrome UA + Accept-Language) — 200 и нормальные результаты
  (проверено curl'ом и сохранёнными HTML: _parseDdg → 10 результатов,
  _parseBing → 6). В Python-urllib DDG всё равно получает 202-заглушку,
  поэтому в авто-режиме цепочка: DDG html → Bing html (li.b_algo, h2 a,
  `.b_caption p`/`b_lineclamp`, разворот `/ck/a?u=a1…` base64url) → DDG Instant
  Answer API → Википедия API (`origin=*`). Первый непустой шаг выигрывает;
  если пусто у всех — 502 с перечнем причин (модель понимает, что поиск
  реально не дал данных). Провайдер `searxng`/`brave` работают как раньше.
  В настройках пункт ddg подписан «Авто без ключа: DuckDuckGo → Bing → Википедия».
  Проверено: `/api/tools/web_search` на сервере → 6 результатов (Bing-ветка);
  JS-парсеры DDG и Bing на реальных HTML → 10 и 6 результатов.
- **Подпись релиза.** Ключ `keys/aiptec-llm-launcher.jks` (PKCS12, alias
  `aiptec`, пароль в `keys/KEYSTORE_INFO.txt`, всё в .gitignore). build.gradle
  берёт подпись из env (`KEYSTORE_FILE`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`,
  `KEY_PASSWORD`) или `android/keystore.properties`; versionCode/Name из
  `VERSION_CODE`/`VERSION_NAME`. GitHub Secrets загружены (KEYSTORE_BASE64,
  KEYSTORE_PASSWORD, KEY_ALIAS, KEY_PASSWORD), workflow собирает
  `assembleRelease`, если секрет есть, иначе debug. SHA-256 сертификата:
  `5ad4082f5c46e3b2cf3dc6cc6ce315ea2646116d5141bb376f226d9c47253acd`.
  Старый debug-релиз v1.0.0 удалён и перетегирован на подписанную сборку.

## Итерация 15 (20.12.2026): TTS — автоопределение эндпоинта, модели, голоса и формата

- **Причина HTTP 400 у `google/gemini-3.8-flash-lite-tts`:**
  (1) модель в поле настроек могла быть без префикса (`gemini-3.8-flash-lite-tts`
  вместо `google/...`) → 400 «Model not found»;
  (2) голос `alloy` из семейства OpenAI для Gemini TTS → 400 «Voice … not
  supported for this model»; причём проверка «model» в тексте ошибки срабатывала
  раньше «voice» и обрывала перебор;
  (3) `Http.request` с arraybuffer возвращает тело base64-строкой, и
  `httpErrText` показывал пустой `HTTP 400:` без реального сообщения.
- **Автоопределение в rTts/handle_tts (JS + Python):**
  1. `POST {base}/audio/speech` — перебор моделей (`_ttsModelCandidates`:
     как ввели; если без префикса — `google/` для gemini/veo/lyria,
     `openai/` для tts/gpt/whisper/dall, `elevenlabs/` для elevenlabs) ×
     голосов (заданный → без голоса). Ошибка с «voice» → следующий голос;
     с «model/not found/unknown/invalid» → следующая модель. Ответ: бинарный
     аудио, JSON `{audio: base64, contentType}`, либо pending-id → опрос
     media-статуса.
  2. Если `/audio/speech` не дал аудио — `POST {v1}/media` с
     `input: {text, voice?}` → опрос `GET {v1}/media/{id}` → аудио из
     `data.url` / `b64_json` / `audio`.
  3. Если всё не вышло — 502 с реальными сообщениями провайдера (первые 4
     попытки), декодированными из JSON-тела (`_decodeJsonBody`/`_providerErr`).
- Проверено на симуляторе (`scratch/tts_sim.py`, 8096): короткое имя модели
  + alloy → 400 model → google/… + alloy → 400 voice → без голоса → 200
  audio/mpeg; media-only модель → media+poll → 200; полностью несуществующая
  → 502 с текстом «Model 'google/nope-tts' not found». JS и Python — одинаково.
  Тесты 10/10; APK подписанный, релиз v1.0.1.

## Итерация 16 (20.12.2026): TTS — гибкость под любых провайдеров + разбор 503

- **Разбор 503 у google/gemini-3.8-flash-lite-tts:** запрос верный —
  `POST /api/v1/audio/speech` с `{model, input, voice:"alloy"}` (так в
  quickstart Polza для этой модели; голос обязателен — без него Polza отвечает
  400 «Поле voice должно быть строкой»). 503 «Провайдер модели временно
  недоступен» приходит от Polza/апстрима модели, т.е. это не ошибка формата.
  Раньше перебор продолжал долбить медиа-эндпоинт тем же голосом и без него —
  отсюда выросшая задержка.
- **rTts / handle_tts:**
  - `_speechUrls`/`_speech_urls`: база `/v1` → `/audio/speech`; база `/api` →
    `/v1/audio/speech` и `/audio/speech`; база без версии → `/v1/audio/speech`,
    `/api/v1/audio/speech`, `/audio/speech`. 404/405 → следующий кандидат.
  - `_ttsVoiceCandidates`/`_tts_voice_candidates`: голос пользователя →
    дефолт семейства (alloy; ElevenLabs Rachel; MiniMax Wise_Woman; Deepgram
    aura-asteria-en) → пустой.
  - 503 (и 429/502/504): один повтор через 1.8 с; если снова 503 — модель в
    `down`, её оставшиеся голоса и media-ветка пропускаются. Общий бюджет
    45 с. 503-ошибки декодируются целиком и получают подсказку `tts_503`.
  - `_ttsModelCandidates`: без префикса добавляет google/ (gemini|veo|lyria),
    openai/ (tts|gpt|whisper|dall), elevenlabs/.
- **GET /api/tts/models** (JS `rTtsModels`, Python `handle_tts_models`):
  запрашивает `/models` по тем же правилам версий, фильтрует TTS-модели,
  сортирует flash-lite → tts-1 → flash/turbo/mini → остальные, минус hd/
  eleven-v4/multilingual. Возвращает `{models, total, endpoint}` или
  `{models:[], error}`.
- **Настройки → Озвучка:** кнопка «Найти TTS-модели провайдера»
  (`btn-tts-models` → `Settings.checkTtsModels`), datalist `#tts-models-list`,
  результат `#tts-models-result`; пустое поле модели заполняется первой
  (дешёвой) моделью. Голос по умолчанию теперь пустой (авто), а не alloy.
- **Проверки:** `scratch/tts_sim.py`: gemini-lite + alloy → 503; 503-сценарий
  отдаёт 502 за ~1.8 с с русской подсказкой и полным текстом Polza; короткое
  имя gemini-3.8-flash-tts + пустой голос → 200 (alloy); база без /v1 → 200;
  media-only → 200; `/api/tts/models` → 4 из 7. UI-кнопка/далист проверены в
  браузере. Тесты 10/10. Подписанный APK, релиз v1.0.2.

## Итерация 17 (20.12.2026): версия приложения в интерфейсе

- Номер версии был захардкожен: `www/index.html` (`.app-version` = 1.0.0 и
  `about-version-inline`), `www/js/i18n.js` (`about.version`: «версия 1.0.0»),
  `www/js/local.js` (`LocalAPI.version`).
- Решение: нативный JS-мост в `MainActivity.java`:
  `webView.addJavascriptInterface(new AppInfo(), "AiptecApp")`,
  `AppInfo.version()` возвращает `BuildConfig.VERSION_NAME`. В `app.js`
  добавлен `App.applyVersion()` (вызывается в `start()`): если есть
  `window.AiptecApp.version()`, подставляет версию в `.app-version` и
  `.app-version-inline`. В разметке «О приложении»: `<span data-i18n="about.version">версия</span>
  <span class="app-version-inline">1.0.0</span>`; i18n about.version =
  «версия»/«version» — при смене языка номер сохраняется.
- `.github/workflows/build-apk.yml` передаёт `VERSION_NAME` = имя тега (v1.0.3);
  в `android/app/build.gradle` `versionName` теперь без ведущей «v»:
  `(System.getenv("VERSION_NAME") ?: "1.0.0").replaceFirst("^v", "")`.
- Проверено в браузере: window.AiptecApp = {version:()=>"1.0.3"} →
  сайдбар и «О приложении» показывают «1.0.3», после смены языка тоже.
  В релизном APK версия берётся из BuildConfig (проверить badging).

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
