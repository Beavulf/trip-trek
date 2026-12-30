# TripTrek — путеводитель для ИИ-агента

Last verified: 2026-12-30 (статическая сверка с кодом и локальная проверка основных сценариев, без проверки прода и расписаний. `bun run docs:check` падает, если дата старше 14 дней — бампай только после реальной сверки, не для галочки)

TripTrek — веб-приложение для совместного планирования путешествий: маршрут по дням,
карта, бюджет с расчётом долгов, галерея, дневник, чат, гастрогид, разговорник (PWA,
realtime) + отдельный раздел «Сочтёмся» (`/split`) — повседневные траты друзей. Один пользователь-владелец кода, прод на одном VPS.

**Этот файл — точка входа.** Он даёт карту проекта; детали — в связанных документах.
Иерархия источников, если слова расходятся: **код > техдоки (`docs/`) > ADR > этот
файл > история (worklog, архивы)**. Рабочий процесс продуктовой команды и роли агентов:
[team/README.md](team/README.md) (источник истины — папка `team/`; платформенные копии
ролей генерируются из неё, см. раздел «Система-команда» ниже). Прежняя версия —
`docs/archive/ai-team-v1/`. Не перечитывай весь репозиторий с нуля: начни отсюда и иди по ссылкам.

## Красные линии (без явной просьбы владельца)

- **Прод — только чтение**: ни деплоя, ни миграций, ни правок данных на VPS
  (ADR-0014, `team/policies/prod-readonly.md`). Деплой делает владелец.
- **Наружу — ничего**: посты, письма, ответы пользователям, публикации — только
  черновики файлами; отправляет владелец.
- **Секреты не трогаем**: не читать/не копировать значения из `.env` с секретами,
  не класть ключи в git, доки и логи.
- **Деструктив — только по явной команде**: `db:reset` (стирает dev-базу),
  удаление файлов/данных, `git push --force` — не предлагать и не выполнять сам.
- **Коммиты — только когда просят**; правки кода вне задачи не делать.

## Стек

- **Next.js 16** (App Router, SPA на `/`) + React 19 + TypeScript, Tailwind 4 + shadcn/ui,
  TanStack Query 5, Zustand, leaflet (карты); UI по-русски, i18n-библиотеки нет.
- **Кастомный сервер `server.ts` под Bun**: в ОДНОМ процессе живут Next.js HTTP,
  socket.io (WS) и раздача `/uploads`. API-роуты Next и WS-шина — один процесс,
  поэтому realtime-события публикуются прямым вызовом `publish()`, без HTTP-моста.
- **Prisma 6 + PostgreSQL** (схема: `prisma/schema.prisma`).
- Аутентификация — свой JWT в cookie `next-auth.session-token` (имя осталось от
  удалённого NextAuth; см. «Авторизация» ниже). Почта — nodemailer, пуш — web-push (VAPID).
- Рантайм — **Bun** (не Node): `bun server.ts`. Turbopack отключён
  (`webpack: true` в `next({ dev, webpack: true })` — воркараунд резолва @prisma/client).

## Команды

```bash
bun server.ts            # dev-сервер целиком (Next + WS + uploads) на :3000
bun run lint             # ESLint всего проекта
bun run test / test:watch   # vitest — юнит-тесты чистых функций (src/**/*.test.ts, node-env)
bun run test:tz          # тесты дат ещё и в поясах Нью-Йорка, Шанхая и Окленда: обязательны при правках дат
SPLIT_TEST_DATABASE_URL=postgresql://… bunx vitest run src/app/api/split src/app/api/feedback src/app/api/trips  # интеграция API «Сочтёмся», обратной связи и поездок на пустой Postgres с миграциями (без переменной набор пропускается; как поднять — шапка split-api.integration.test.ts)
bun run db:up / db:down  # Postgres в docker (docker-compose.dev.yml)
bun run db:migrate       # prisma migrate dev
bun run db:deploy        # prisma migrate deploy — прод-миграции без dev-цикла (так же стартует контейнер)
bun run db:reset         # prisma migrate reset — СТИРАЕТ dev-базу и накатывает заново
bun run db:generate      # prisma generate (после правок schema.prisma)
bun run db:seed          # сид (Китай), db:admin — сделать юзера админом
bun run db:backfill-photos  # размеры + миниатюры старых фото (сухой прогон; --apply пишет), см. DEPLOY.md §3
bun run build            # next build --webpack, для собственного server.ts
bunx playwright install chromium  # один раз перед локальной браузерной проверкой
TRIPTREK_SMOKE_URL=http://localhost:3339 bun run test:browser  # стенд с отдельной БД, создаёт аккаунты и поездку
node scripts/measure-browser.mjs 3339 3352 390 5  # два локальных порта, ширина экрана, число пар, условия в docker-deploy/DEPLOY.md
bun --no-env-file mobile/bundle.mjs mobile/ios/TripTrek/index.html  # локальный экран iOS и браузерной проверки
node scripts/mobile-smoke.mjs  # Chromium и WebKit, синтетические данные без сервера
# Android Preview, PowerShell с JDK и SDK. Перед выпуском увеличить versionCode и versionName
.\mobile\android\build.ps1 -Sdk $env:ANDROID_HOME -OutDir .\download
.\mobile\android\stage-release.ps1 -Sdk $env:ANDROID_HOME -Apk .\download\TripTrek-Preview.apk
bun run docs:check       # сверка доков с кодом: пути, ссылки, гейт свежести, символы из git-диффа
bun team/sync.mjs --check          # целостность ролей team/ (18 сгенерированных файлов)
bun team/jobs/fetch-feedback.mjs   # дайджест отзывов с прода (READ ONLY, SSH-алиас triptrek)
```

Тестовые аккаунты (dev, сид): `you@` / `leha@` / `den@triptrek.com`, пароль `1234`.

## Карта репозитория

| Путь | Что там |
|---|---|
| `server.ts` | entry: Next + socket.io + `/uploads`, graceful shutdown |
| `mobile/` | Отдельный клиент «В дорогу», Android Preview и проект iOS. [Сборка и выпуск](mobile/README.md). Ключ хранится вне репозитория. При изменении `mobile/client` пересобрать HTML для iOS и APK. Для сайта `mobile/android/stage-release.ps1` готовит пару файлов в `mobile/release/`. Раздача через `/api/android/download`, проверка в `src/lib/android-package.ts`, выбор действия в `src/lib/android-release.ts`. |
| `server/` | `ws-auth.ts` (JWT handshake), `maintenance-gate.ts`, `socket-handlers.ts`, `rooms.ts` (trip-комнаты), `notification-map.ts`, `static-uploads.ts` |
| `src/app/` | страницы: `/` (весь SPA поездки; клиентский корень — `app-client.tsx`, серверный `page.tsx` монтирует Метрику ради целей онбординга), `/login` (серверная `page.tsx` читает `getPublicShowcase` и отдаёт режим регистрации клиентской `login-form.tsx` пропсами; серверный `layout.tsx` монтирует Метрику; код приложения из ссылки `?code=`), `/privacy` (условия и политика, контакт из `getPublicShowcase`; блок «Поддержать» внизу профиля — `profile/SupportCard.tsx`, реквизиты из админки через `GET /api/support`, `lib/support.ts`), `/landing` (открытая презентация приложения для ссылки из TikTok: `landing-view.tsx` без хуков + `landing.css` со всеми стилями под `.lp`, картинки в `public/landing/`; `page.tsx` берёт режим регистрации, живой пример и контакт из `getPublicShowcase()` (разбор в `showcase.ts`) и подключает Метрику; `?code=` из ссылки едет в регистрацию (`sanitizeInviteParam`/`registerHrefFor` в `showcase.ts`), во встроенном браузере TikTok/Instagram показывается подсказка «открыть в Chrome/Safari» (`isInAppBrowser` по User-Agent); `proxy` её не трогает, корень гостя по-прежнему ведёт на `/login`); **временный** редирект «первый визит → лендинг»: при `LANDING_REDIRECT` в `.env` (рантайм, `docker compose up -d app`; значение `1` — на `/landing`, либо готовая ссылка `/landing?code=…&utm_*` — гость попадает именно на неё, код подставляется сам, а параметры из его собственной ссылки перекрывают заданные) серверная `login/page.tsx` отправляет гостя без сессии и без метки `tt_seen` с голого `/login` на `/landing` с теми же `code`/`utm_*` (логика — `landingRedirectTarget` в `showcase.ts`; формы с `mode=`/`callbackUrl` не трогает — иначе петля; метку ставят `landing-seen.tsx` и выход из аккаунта); выключить — убрать переменную, `/join/[code]` → `/join?code=…` (превью и вступление после входа, `join-form.tsx`), `/p/[token]` (гостевая поездка, `/photos`, `/photos.zip`, `/heart`), `/profile`, `/reset-password`, `/admin/*`, **`/split` (хаб; без `?all=1` `proxy` ведёт в последнюю группу), `/split/[groupId]` (`?add=1` — сразу форма траты), `/split/add` (быстрая трата без редиректа), `/split/join`** («Сочтёмся», свой layout с изумрудной темой); `api/` — все бэкенд-роуты (карта: `docs/api.md`) |
| `src/components/trip/` | фичи главного экрана: itinerary, budget/, info/, map/, gallery, board (чат), journal, food/, phrases/, timeline, dashboard/, rest-chill/, profile/, quick-add/, onboarding/…, celebration-overlay/trip-finale/recap-sheet (моменты-праздники: оверлей-фейерверк, финал поездки, «Итоги»), empty-state.tsx (пустые состояния списков: эмодзи+тёплая строка+CTA) |
| `src/components/split/`, `src/hooks/split/` | «Сочтёмся»: экраны (хаб, группа: Траты/Баланс/Итоги/Ещё, форма траты, расчёт, приглашение) и слой данных (TanStack Query, оптимистичные траты/переводы, свой сокет `use-split-socket`, `use-group-model` — баланс на клиенте). Акцент темы — `<style>` в `app/split/layout.tsx`, не `bg-orange-*` |
| `src/components/admin/`, `auth/`, `ui/` | админка, логин/регистрация, shadcn-кит |
| `src/hooks/trip/` | `use-*.ts` — слой данных клиента (TanStack Query) над API |
| `src/lib/` | серверная логика: `api-auth.ts`, `trip-members.ts` (поиск участника и блокировка состава поездки), `map-location.ts` (адреса, координаты и выбор дня), `map-discovery.ts` (видимая область, номера меток, идеи и голоса), `map-distance.ts` (метры плана и прогулок), `walking-plan.ts`, `walking-route.ts`, `walking-route-valhalla.ts` (пешеходные переходы, время, проверка ответа Valhalla), `offline-walk.ts`, `offline-streets.ts` (схема пути и улиц в дорожной копии), `native-walk.ts` (связь со счётчиком Android), `nearby-places.ts`, `nearby-osm.ts`, `nearby-search.ts`, `nearby-tiles.ts` (контракт, разбор OSM, поиск, резерв OpenFreeMap), `rate-limit.ts`, `ws-bus.ts`, `ai.ts` (оркестратор ИИ: runAi, учёт AiUsage, алерты трат, aiFailResponse), `ai-usage.ts` (реестр ИИ-фич AI_FEATURES + чистая математика учёта), `ai-key.ts` (BYOK-резолв: pickAiConfig, маски, https-гвард), `planner.ts` (контракты/валидация планера + sanitizeUserText/extractJsonLoose), `poi.ts` (OSM POI через Overpass: парсер, матчинг выбора ИИ), `geocode-place.ts` (Nominatim для черновиков, троттлинг + бюджет времени), `premium.ts`, `notify.ts`, `push-retry.ts` (чистое правило ретрая web-push) и `push-send.ts` (доставка web-push: ретрай, TTL, логи fanout), `logger.ts` (логи), `admin-log.ts` (журнал админ-действий AdminLog), `trip-join.ts` (вступление по инвайт-коду), `invite-code.ts` (инвайт-коды приложения: генерация/нормализация/статус; занятие слота — атомарный updateMany в register), `disk-space.ts` + `photo-limits.ts` (защита диска: свободное место, `critical` → загрузка фото 507; лимит фото на поездку → 413; пороги — env `PHOTO_MIN_FREE_MB`/`PHOTO_LIMIT_PER_TRIP`; `disk-space-format.ts` — клиентобезопасное форматирование для админки), `ai-no-key.ts` (единый текст «нет ключа» для всех ИИ-роутов), `safe-callback.ts` (куда вернуть после входа: адрес из `?callbackUrl` проверяется разбором по origin, а не по префиксу «/» — иначе работают обходы `/\evil.com`, `/<TAB>/evil.com`, `/.//evil.com`), `auth-form.ts` (чистая проверка формы входа/регистрации + разбор ответов сервера, тесты рядом), `password-policy.ts` (политика пароля без bcrypt/БД — её читают и формы; `password.ts` реэкспортирует), `feedback.ts` (обратная связь без БД: типы/статусы, разбор входа, `statusAfterMessage` — юзер дописал → очередь админа, `describeUserAgent`, быстрые ответы; тесты рядом) и `feedback-server.ts` (уведомления админам, сборка переписки), `donations.ts` (донаты DonationAlerts, ADR-0011: чистый разбор payload сокета и сшивка «донат → юзер» по email из сообщения — имя не матчим, неуникально; тесты рядом) и `donations-server.ts` (постоянный WS-клиент Centrifugo в процессе server.ts, идемпотентность по `externalId`, колокольчик админам; токен — секрет AppSettings, управляется из админки), `avatar-presets.ts` (значки профиля: register принимает только значения из списков; PATCH /api/user — форма значения: `isProfileEmoji`, а путь фото профиля — только `isAvatarUploadUrl` (строго `/uploads/avatars/avatar-<имя>.jpg`; проверки «начинается с…» мало — обходится через `..`)), `metrika.ts` (цели Яндекс.Метрики из клиента: `reachGoal` ждёт ответа счётчика перед уходом со страницы; номер счётчика кладёт в `window.ymCounterId` серверный `YandexMetrika`), `mail/`, `storage/`, `budget/` (split/balances/settle + money/personal/planned + `format.ts` — единый формат денег вкладки «Бюджет» (`moneyWhole`/`moneyExact`/`moneyDelta`), `overview.ts` — шкала «потрачено против лимита» `budgetMeter`, строки категорий, личные долги; + `history.ts` — группировка истории трат по дням («Сегодня · $45»), + `people.ts` — «участники денег»: активные не-зрители + все из трат, в т.ч. вышедшие; расчёт долгов обязан идти по `moneyParticipants`, а не по голому `trip.participants`), `outbound.ts`, `db.ts` (Prisma-клиент), `trip-days.ts`, `trip-calendar.ts` (блокировка поездки при изменении календаря), `trip-export.ts`, `trip-activation.ts` (серверный claim целей активации «первый шаг» — ровно один раз на поездку, только `creationSource:"blank"`: атомарный updateMany в транзакции мутации), `trip-analytics.ts` (цели Метрики воронки активации: trip_created / first_user_place_added / invite_accepted / first_day_added), `pdf/route-pdf.ts` (генерация PDF маршрута: DejaVu + запасные шрифты письменностей из `pdf/fonts/` (откуда они и почему CJK собран особо — `fonts/README.md`), строки рисуются кусками `runsOf`, переносы, колонтитулы), `photo-exif.ts` (EXIF фото на клиенте: GPS + дата съёмки одним проходом exifr, до загрузки — сервер EXIF выпиливает), `trip-templates.ts`, `app-config.ts`, `zip.ts` (потоковый ZIP STORE без зависимостей + crc32 + zip64, тесты рядом — архив фото публичной страницы `/p/<token>/photos.zip` без потолка на число кадров); доменные модули маршрута: `time-of-day.ts`, `place-fields.ts` (контракт записи Place), `lodging.ts` (жильё: календарные даты-ключи, «сегодня ночуем здесь», ночи без жилья, нормализатор входа `/api/lodgings`), `lodging-import.ts` (предложение проживаний из мест-отелей маршрута, тесты на шаблоне настоящей поездки), `place-draft.ts`, `route.ts`, `route-threads.ts`, `map-filters.ts`, `map-bus.ts`, `map-layers.ts`, `query-keys.ts`, `place-links.ts` (ссылки на карты; Amap или Google решает сама точка через `mainland-china.ts`, а не название поездки), `info-page.ts` (вкладка «Инфо»: группы чек-листа и справки, раздел по фазе поездки, номера из текста `findCallTargets`), `offline-copy.ts` (чек-лист, справка и пользователь на устройстве для работы без сети. Сбои сервера сохраняют копию, подтверждённый выход и смена аккаунта её очищают), `language-detect.ts` (язык фразы: код набора важнее текста; голос и `guessPackLanguage`), `currencies.ts` (все валюты, запасные курсы, разделы списка; UI выбора — `components/trip/currency-select.tsx`), `onboarding.ts` (выбор тура для подсказки «Показать» `pickAutoTour`, запись закрытия `exitPatch`, статусы Центра), `onboarding-content.ts` (содержимое 19 туров: шаги, роли, мини-макеты, `labels` — подписи интерфейса, сверяемые тестом с исходниками), `onboarding-scene.ts` (формат мини-макета `MockScene` + `validateScene`), `onboarding-state.ts` (состояние обучения на аккаунте: формат, патч, слияние с копией устройства, `updatesRead` — прочитанные обновления), `onboarding-checklist.ts` («Первые шаги» на Обзоре), `tour-store.ts` (запрос «открой тур» из «?»/Центра), `updates-content.ts` + `updates.ts` (лента «Обновления» во второй вкладке окна колокольчика: записи с демо-макетами `MockScene`, `labels`-сверка тестом; чистая логика «не прочитано» — новичку история не показывается; хук `use-updates.ts`, UI `components/trip/updates/`; новая фича = новая запись СВЕРХУ списка), `public-share.ts` (правила публичной ссылки: `activeShareWhere` — включена и не истекла, `PUBLIC_PHOTO_WHERE` — без скрытых владельцем кадров; эндпоинты `/p/<token>/*` ходят по ним, страница проверяет `shareEnabled` и `isShareExpired`, тесты рядом), `public-photos.ts` (порядок и keyset-курсор фото публичной страницы: день ↑ → время ↑ → id; страница и `/p/<token>/photos` обязаны использовать его оба) и `public-viewer.ts` (индекс дней в списке фото, прыжки «к началу дня/следующий день», сохранение места просмотра в `localStorage`; тесты рядом), `photo-pins.ts` (кластеризация фото-меток карты по экранной сетке: чистые функции, тесты рядом), `net.ts` (слабая связь / экономия трафика — для предзагрузки в лайтбоксе), `upload-queue/` (фоновая очередь загрузки фото: `engine.ts` — чистая машина состояний с тестами, `idb-store.ts` — IndexedDB, `browser.ts` — запуск и жизненный цикл страницы (сворачивание, сеть, Wake Lock), `prepare.ts` — сжатие+превью+EXIF+sha256; новые загрузки ведите через `getUploadQueue()`. `itinerary/PlaceDialog.tsx` тоже использует очередь), `form-draft.ts` (черновики форм FAB в localStorage; хук `use-form-draft`), `key-lock.ts` (последовательное выполнение по ключу в процессе), `back-stack.ts` (кнопка «назад» на телефоне закрывает оверлей, а не сворачивает PWA: история-стек, поверх Next-роутера), `net-guard.ts` (SSRF-гард для адресов от юзера: `checkPublicHostname` без DNS, `checkResolvesToPublic` с резолвом — закрытые сети, IPv6, внутренние зоны; тесты рядом), **`split/`** («Сочтёмся», ADR-0009; чистое ядро с тестами: `split.ts` — деление в центах (`computeShares`), `balances.ts` — баланс и попарные долги, `recurrence.ts`, `stats.ts`, `expense-form.ts`/`expense-view.ts`/`expense-settle.ts` — логика формы, списка и закрытия долей переводами (доля, перекрытая нетто пары, — кнопка «отдельно» + предупреждение `nettedShareMark`), `input.ts` — нормализация входа API, `activity.ts`/`activity-text.ts` — журнал, `categories.ts`, `money.ts`, `dates.ts`, `fx.ts` — пересчёт валют (чистый; курсы — как у `/api/currency`); серверное: `access.ts` — гарды `requireGroupMember/Owner` + `SPLIT_LIMITS`, `server.ts` — помощники роутов и `deleteSplitGroup`, `serialize.ts`, `notify.ts` — realtime/пуши, `recurring-run.ts`, `fx-server.ts` (живые курсы для шаблонов в иностранной валюте), `reminders.ts` (напоминания о долгах: чистые правила `dueAutoReminders`/кулдаун/тексты, тесты рядом) и `reminders-server.ts` (отправка, часовой обход `startSplitReminderJob`; ADR-0010), `last-group.ts` (cookie «последняя группа»: читает и `proxy`, и клиент), `invite-server.ts` (node:crypto — НЕ импортировать из клиента; клиентская часть — `invite.ts`)), `celebrations.ts` (чистые правила моментов-праздников: seen-ключи, пороги, подача наград; тесты рядом), `budget/expense-undo.ts` (undo трат: DTO→POST payload для «Вернуть»; тесты рядом), `place-undo.ts` (undo мест: PLACE_PATCHABLE→POST; тесты рядом), `pull-refresh.ts` (машина pull-to-refresh: порог/гистерезис/сопротивление; тесты рядом; touch-хук `src/hooks/use-pull-to-refresh.ts` цепляет non-passive touchmove только на жест, чтобы не душить потоковый скролл) |
| `prisma/` | `schema.prisma`, миграции, seed, скрипты переноса |
| `docker-deploy/` | прод: Dockerfile, compose, Caddy, `DEPLOY.md` (runbook), бэкапы |
| `docs/` | `architecture.md`, `api.md`, `glossary.md`, `adr/0001–0015`; всё историческое — в `docs/archive/` |
| `docs/archive/` | исторический архив: релизные аудиты, выполненные планы, `PRODUCTION_PLAN.md`, `PATCHNOTES.md`/`SUMMARY-OF-FIXES.md`, `ai-team-v1/` (прежняя версия системы-команды со свежими разборами воронки активации) — актуальное описание в `glossary.md` |
| `team/` | система-команда: роли, регламент (`lifecycle.md`), шаблоны, политики, джобы; источник истины, из которого генерируются `.claude/agents/`, `.github/agents/`, `.agents/skills/` (`bun team/sync.mjs`) |
| `worklog.md` | журнал сессий разработки (что и зачем менялось) — ищи историю там |

### Навигация и работа в дороге

- `src/components/trip/tab-memory.tsx` восстанавливает прокрутку и фильтры при возврате через вкладки. Смена поездки или пользователя сбрасывает память.
- `src/components/trip/dashboard/plan-changes.ts` сравнивает маршрут с последним подтверждённым на устройстве. Это отдельная запись от копии «В дорогу». В `TravelPackCard` сравнивайте копию только с более свежими данными той же поездки, без запроса ради проверки.
- `src/lib/trip-ideas.ts` проверяет ввод общего списка «Идеи поездки». При переносе идеи в план не переносите ссылку или комментарий в публичные данные места. Права и повторный запрос проверяются под блокировкой поездки.
- `src/lib/day-schedule.ts` рассчитывает накладки и сдвиг по местному времени. Порядок задаёт `daySections`. Изменение и отмена расписания проходят через `PATCH /api/places/schedule` с исходным состоянием всего дня. Поля места и заметка сохраняются отдельно через `PATCH /api/places/[id]` с `expected` только для изменённых полей.
- `src/lib/travel-pack.ts` собирает локальный план с адресами, жильём и фразами. `src/lib/budget/offline-expenses.ts` отправляет отложенные траты активной поездки. Повтор использует тот же `offlineId`. Подтверждённый выход очищает копии и очередь, до выхода в профиле показывается число записей без подтверждения.
- `src/lib/day-walk.ts` оценивает путь по прямой. Советы не меняют места. `src/lib/device-push.ts` управляет подпиской конкретного браузера. `public/sw.js` сохраняет предыдущую оболочку на случай обновления без сети, API и страницы с параметрами не кэшируются.
- Проверки этапов 10–16 и план проверки на устройствах — [отчёт](team/inbox/audit/2026-12-30-journey.md).
- На входе, лендинге и в профиле используйте общий `src/components/android-download.tsx`. Версию и размер даёт сервер, обновления приходят через общий `useSiteStatus` без отдельного таймера. Браузер показывает доступный APK, установленный номер известен только клиенту от сборки 18.
- `src/lib/local-tickets.ts` хранит личные документы в IndexedDB по пользователю, поездке и допуску из `offline-copy.ts`. Не включайте билеты в маршрут, публичную ссылку, галерею или экспорт. `src/lib/ticket-reminder.ts` создаёт календарное событие без реквизитов. PDF билета и календарь доступны в браузере.
- Начиная с Android Preview 19 системное «Поделиться» передаёт текст в форму `src/components/trip/shared-idea.tsx`. Для записи нужны подтверждение и права редактора. В форме одиночного фото GPS запрашивайте только по нажатию. Отказ не блокирует загрузку.
- `src/lib/budget/receipt.ts` разбирает чек и рассчитывает доли. `POST /api/expenses/receipt` создаёт по одной обычной трате на позицию в одной транзакции. `ReceiptScan.tsx` распознаёт фото на устройстве, ресурсы Tesseract получает с этого же сайта. `src/lib/budget/forecast.ts` считает ориентир по всей поездке без переводов.
- `src/lib/memories.ts` собирает главы «Воспоминаний» для ленты. `src/components/trip/memory-book.ts` формирует фотокнигу в браузере. В PDF не добавляйте скрытые кадры, дневник, исходные координаты или EXIF.
- Для выпуска нужны обе миграции `20261230143000_trip_ideas` и `20261230150000_place_schedule`, зависимости OCR из `bun.lock` и согласованная пара APK и описания. [Подготовка выпуска](docker-deploy/DEPLOY.md).

## Оформление и наблюдаемость

- `src/lib/trip-look.ts` и `src/hooks/trip/use-trip-look.ts` сохраняют выбор цвета, уровня движения и идентификатора фото для пары пользователь и поездка. Для обложки разрешены доступные нескрытые снимки поездки. Отзыв доступа и выход сбрасывают выбор.
- `src/hooks/trip/use-client-health.ts` отправляет обезличенные сигналы после показа вкладок. `src/lib/client-health.ts` хранит в памяти до 32 768 событий за 24 часа. Сводка видна администратору в «Обзоре». Не передавайте тексты ошибок, адреса, названия поездок или идентификаторы.

## Система-команда (team/)

Продуктовая работа (идея → разбор → спека → план → реализация → ревью →
релиз → измерение) ведётся системой-командой в `team/`: регламент —
`team/lifecycle.md`, роли — `team/roles/` (6 ролей: Стратег, Архитектор,
Инженер, Ревьюер, Рост, Поддержка + Координатор — основной агент диалога).
Правила: прод — только чтение (ADR-0014, `team/policies/prod-readonly.md`),
наружу — только черновики файлами, публикует владелец.

- Роли правятся только в `team/roles/`; платформенные копии
  (`.claude/agents/`, `.github/agents/`, `.agents/skills/`) генерируются и
  руками не правятся. После любой правки ролей: `bun team/sync.mjs`.
- Проверка целостности: `bun team/sync.mjs --check` — сейчас зелёно
  (18 сгенерированных файлов); в аудит слабых мест входит этот прогон.
- Джобы по расписанию (runbook — `team/jobs/README.md`): дайджест отзывов
  ежедневно 21:17, аудит слабых мест среда 21:41, контент-план понедельник
  21:23 (время по Минску, минуты намеренно некруглые). Результаты — файлами
  в `team/inbox/<джоба>/`.
- Отзывы с прода: `bun team/jobs/fetch-feedback.mjs [--since YYYY-MM-DD]` —
  READ ONLY через SSH-алиас `triptrek` (настройка — `team/policies/prod-readonly.md`);
  новых отзывов нет → exit 0 без файла, сбой SSH/SQL → exit 1 без ретраев.

На Windows проверьте `Get-Command bun` в PowerShell. Локальная сборка проверена на Bun 1.3.14.

## Авторизация (главный паттерн бэкенда)

Сеансы устройств (`src/lib/device-sessions.ts`) проверяются в HTTP, WS и при чтении загрузок.
Рядом находятся `session-cookie.ts` (выпуск cookie), `session-socket.ts` (реакция клиента на отзыв),
`totp.ts` и `totp-login.ts` (второй фактор и одноразовые коды). Вложения проверяются через
`upload-access.ts` (тип файла), `limited-body.ts` (байты до разбора формы или импорта) и
`food-restore.ts` (ограниченное разрешение на возврат фото блюда).
Прежние JWT без sid регистрируются при первом обращении после проверки пароля по версии.
Настройка TOTP и восстановление доступа описаны в [docs/account-security.md](docs/account-security.md).
Регрессии на отдельном локальном стенде с открытой регистрацией проверяют
`scripts/security-mfa-smoke.mjs` и `scripts/security-media-smoke.mjs` (TRIPTREK_SMOKE_URL).

JWT в cookie `next-auth.session-token`, подпись `NEXTAUTH_SECRET`, 30 дней.
У формы входа и регистрации сохраняйте `method="post"` и недоступность полей до
подключения React. Иначе при медленной загрузке браузер может отправить пароль в URL.
Защищённые API-роуты используют гарды **`src/lib/api-auth.ts`**. Для групп есть также `src/lib/split/access.ts`.

- `requireUser(req)` → 401, если нет валидного JWT, 503 при недоступности БД во время проверки.
- `requireTripMember(req, tripId)` → 403, если юзер не в TripMember этой поездки (зрителя пускает — он читает);
- `requireTripEditor(req, tripId)` → 403 и для зрителя (role "viewer"). Изменения содержимого требуют прав редактора.
  Для профиля участника, приглашений и выхода используются отдельные проверки.
- `requireTripOwner(req, tripId)` → 403, если не owner;
- `requireAdmin(req)` → 403 (роль **всегда читается из БД**, не из токена).

После смены пароля новый JWT содержит `passwordVersion` из `User.passwordChangedAt`
в миллисекундах (до первой смены null). HTTP, `custom-session` и подключение WS
используют `sessionIsCurrent`. Прежний формат без версии проверяется по `iat`.
Сбой проверки входа отображает `SessionError` с повтором.

## Realtime

API-роут после мутации вызывает `publish(tripId, "place:updated", payload)` из
`src/lib/ws-bus.ts` → socket.io room `trip:<id>` → клиенты инвалидтируют TanStack Query.
События: `trip:updated, ideas:updated, place:created/updated/deleted, photo:added/deleted/updated,
expense:added/deleted, budget:updated, board:added/pinned/updated/deleted,
journal:added/updated/deleted, checklist:updated, info:updated, food:updated,
phrase:updated, lodging:added/updated, member:joined, share:updated`. Клиент подписывается на комнаты, выходит из них и передаёт typing. Данные меняет через HTTP.
После минуты в фоне `src/lib/trip-resume.ts` и `src/hooks/use-websocket.ts` проверяют комнату. Без ответа через четыре секунды клиент переподключается.
Полный список и механика тостов/пушей — `docs/api.md` («Realtime-события»).
События из NOTIFICATION_MAP без `opts.silent` дополнительно шлют web-push участникам, кроме автора
мутации — `publish(tripId, event, payload, actorId)`; детали доставки — §9
`docs/architecture.md`.
При входе в комнату сервер подтверждает роль через `trip:ready`, при временном сбое
`trip:error` клиент повторяет вход. При исключении участника `trip:access-revoked`
закрывает поездку и удаляет её справку и чек-лист с устройства. Состояние публичной
ссылки обновляется через `share:updated`, без передачи токена в комнату.
WS-handshake требует валидный JWT (`server/ws-auth.ts`), анонимов отбиваем.

## Лимиты, премиум, ИИ

- **Rate limit** — in-memory (`src/lib/rate-limit.ts`, ADR-0005): login 20/15мин/IP
  + 8 НЕУДАЧ/15мин на email (`rateLimitBlocked/Record/Reset` — лимит «только неудач»),
  register 20/ч/IP, forgot-password 5/ч/IP и 3/ч/email. Лимиты ИИ в `AI_FEATURES` на user+trip
  за час — 3 для planner, 6 для restaurants и walk, 10 для ai-summary, foods-suggest и phrases-ai. Сброс при
  рестарте контейнера. Шов под Redis оставлен (`limit()`).
- **Бета-гейт**: `inviteRequired` в AppSettings — регистрация по кодам из
  `/api/admin/invites`; витрина лендинга — `getPublicShowcase`.
- **Премиум**: `isPremiumUser()` (`src/lib/premium.ts`) = `plan === "premium"` и
  не истёк `planExpiry`. Лимиты free (`freeTripLimit`, `freeMemberLimit`) — в
  singleton `AppSettings` через `src/lib/app-config.ts`.
- **ИИ (BYOK)**: все LLM-вызовы — только через `runAi()` (`src/lib/ai.ts`):
  резолв ключа → блок и доступ → лимит фичи → наличие ключа → провайдер → учёт `AiUsage` →
  алерт трат. Ошибки переводит `aiFailResponse`, у `phrases/ai` свой разбор ошибок и ответа.
  Проверка пользовательского ключа в `user/ai-key-check` обращается к провайдеру отдельно.
  Новая ИИ-фича = запись в `AI_FEATURES` (`src/lib/ai-usage.ts`)
  + промпты в роуте; свой fetch/chat-completions в роуте не писать.
  Ключ резолвится по цепочке юзер (свой ключ, опц. свой Base URL/модель) →
  админский из `AppSettings` → `env OPENAI_API_KEY` (`src/lib/ai-key.ts`);
  наружу API отдаёт только маску. OpenAI-совместимый `aiBaseUrl` + `aiModel`.
  Юзерский `aiBaseUrl` — SSRF-поверхность: при сохранении `validateAiBaseUrl` режет
  закрытые хосты, перед вызовом (`runAi`, `ai-key-check`) `checkProviderHost` резолвит
  DNS (`cfg.userBaseUrl`); админский/env адрес доверенный. Любой новый адрес от юзера,
  по которому ходит сервер, — через `net-guard.ts`.
  Задел на будущее: поле `access` в `AI_FEATURES` (премиум-гейт) и сериализация
  сообщений в одном месте (vision). Не через `outbound.ts` — ретраи платных
  вызовов не нужны, нужны HTTP-статус и `redirect:"error"`.
- **Генерация с реальными данными**: прогулки и рестораны используют
  `src/lib/poi.ts` (Overpass: ИИ выбирает из списка, `matchPicksToPois`
  отбрасывает выдумки), черновики планера — `geocodeDrafts` в `src/lib/geocode-place.ts` (Nominatim по `nameEn`,
  троттлинг 1.1с + бюджет времени). Имена/города участников — в промпт только
  через `sanitizeUserText` (`planner.ts`); свободный JSON LLM — только через
  `extractJsonLoose`. В поездку черновики попадают батчем
  (`POST /api/places/batch`) и только после явного подтверждения юзера.
- **Внешние HTTP** (Nominatim, Open-Meteo, курсы валют) — только через
  `src/lib/outbound.ts` (таймаут + ретрай + TTL-кэш, null при неудаче).

## Рецепты (как тут принято делать)

- **Новый API-роут**: `src/app/api/<name>/route.ts`; первым делом гард из api-auth;
  zod для входа; мутации пишут в Prisma и зовут `publish()`; `src/lib/logger.ts` для логов.
  Примеры-образцы: `api/places/route.ts`, `api/checklist/route.ts`.
- **Новая фича на клиенте**: компонент в `src/components/trip/` + хук
  `src/hooks/trip/use-*.ts` (TanStack Query, queryKey включает tripId) + таб в
  `trip-store.ts`. Не ходи в fetch напрямую из компонентов. Новый модальный
  оверлей — сразу `useBackDismiss` (`src/hooks/use-back-dismiss.ts`): «назад»
  на телефоне должен закрывать его, а не сворачивать приложение; общие шиты
  (`MobileBottomSheet`, ui-кит Dialog/Sheet/AlertDialog) уже подключены.
- **Смена схемы**: правка `prisma/schema.prisma` → `bun run db:migrate`.
- **Фото с клиента**: выбор из галереи/камеры → `getUploadQueue()` (`stage`/`addPrepared`/`commit`),
  не `fetch("/api/photos")` из компонента: очередь переживает закрытие шита и приложения, ретраит,
  дедупит и вставляет принятые кадры в кэш галереи. Подробности — `docs/architecture.md` §6.
  Мутации «быстрого добавления» (трата, заметка) — оптимистичные + черновик (`useFormDraft`).
- **Файлы** (аватары, фото, скриншоты): только через `src/lib/storage/` — sharp,
  лимиты, `UPLOADS_ROOT`; `/uploads` в проде отдаётся мимо Next
  (`server/static-uploads.ts`), после проверки сессии и прав на файл. Том монтируется
  в `/app/var/uploads`. Для гостей используйте только адреса из `publicPhotoUrls`.
- Комментарии в коде пишутся **по-русски** и объясняют «почему», а не «что».
  Соблюдай стиль существующих файлов.

## Грабли (проверено болью)

- **«Сочтёмся» (`src/lib/split`, `/split`)**: суммы — только целые центы (`parseAmountToCents` на границе ввода, `formatCents` на выводе), доли — только через `computeShares`;
  ссылки в тратах — на `SplitMember.id`, не на `User.id`; группу удаляет только `deleteSplitGroup` (каскад Postgres падает об FK на участников — поймано интеграционным тестом);
  клиентский код не должен импортировать модули с `node:*` (`invite-server.ts`, `server.ts`) — webpack не собирает их для браузера; новая правка денег = тест в `src/lib/split/*.test.ts`.

- `server.ts` подставляет `AsyncLocalStorage` в globalThis **до** импорта next — под
  bun без этого Next 16 падает на первом unhandled-rejection. Не «упрощай» этот код.
- Turbopack под кастомным сервером не резолвит `@prisma/client` — потому
  `webpack: true`. Не включай turbopack.
- Rate limiter in-memory: после рестарта контейнера счётчики обнуляются.
- `src/proxy.ts` направляет гостей на `/login` с корня (переносит `code` и `utm_*`) и из `/split`
  (сохраняет `callbackUrl`, исключение — `/split/join`). У API свои проверки.
- Все четыре способа создания поездки проходят через `tripCreateGate` в `app-config.ts`.
  Лимит проверяется в транзакции с блокировкой владельца. При добавлении, удалении дня
  и смене дат сначала вызывайте `lockTripCalendar`. При сокращении нельзя терять данные
  за границей нового периода. В отложенные мутации передавайте `tripId` из формы.
- Валидация премиума — только через `isPremiumUser`, не пиши инлайн `plan === "premium"`.
- `calculateCurrentDayNumber` (`src/lib/trip-days.ts`) — единая формула текущего дня,
  не дублируй математику с датами (уже расходились floor/ceil). «Сегодня» — по часам устройства,
  поэтому на сервере (UTC) номер дня неточен: клиент пересчитывает его в `useTrip`/`useRoute`.
  Дата поездки или дня — это календарный день в UTC: читай её через `tripDateKey`/`tripRangeKeys`,
  показывай через `formatTripDate`, а не `new Date(...)` с локальными геттерами или `toLocaleDateString`
  без `timeZone`: конец поездки (23:59 UTC) уже в Минске становится следующим числом, а старт в Америке
  предыдущим. По часам устройства читаются только моменты: снимок, трата, сообщение. Живой «сегодня»
  в компонентах — `useTodayKey`. Серверу «сегодня» присылает клиент (`trustedTodayKey`).
- В экспенсе `amount` всегда в базовой валюте поездки — на практике всегда USD
  (`BASE_CURRENCY` форсит USD); введённая пользователем валюта — в
  `originalAmount/originalCurrency`. Долги гасятся через `settlementKey` (идемпотентность).
- Маршрут на клиенте читается только через `useRoute()`/`useRouteDays()` (GET `/api/route`);
  не ходи в `/api/days`+`/api/trip` параллельно и не resurrectь ключ `["days"]` — он выведен из
  обращения. Инвалидации дней — через `invalidateRouteData` (`src/lib/query-keys.ts`).
- Порядок и подписи слотов времени задаёт `src/lib/time-of-day.ts`. Обычные поля места
  проходят через `PLACE_PATCHABLE`/`pickPatchablePlace`, расписание при создании
  и правке проверяет `src/app/api/places/schedule/input.ts`. Фокус «показать место на карте» — через
  `focusOnMap` (`src/lib/map-bus.ts`), не через стор.
- Императивный Leaflet (`L.*`, тайминги полётов) живёт только в `src/components/trip/map/`
  (`canvas.tsx`, `icons.ts`, `route-threads.tsx`, `photo-pins.tsx`, `explore-layer.tsx`) и `map-picker-client.tsx`. Компонентам карты
  нужен полёт — проси у `MapCanvasHandle` (focusOn/fitPoints/flyToPoints/zoomBy/getCenter).
- Пешеходный путь выбранного дня строит `use-day-road.ts`. При просмотре карты автоматический
  запрос разрешён только своему маршрутизатору (`meta.localWalking`, заголовок
  `X-TripTrek-Walk: internal`). Внешний расчёт запускает открытие прогулки по улицам
  или кнопка «Построить». В `day-road.ts` план делится на участки по 2–15 точек
  для `POST /api/walking-route`. Ключ для всего дня и его подсказок общий (`walkingQuery`).
  Настройка `VALHALLA_URL` и `WALK_GRAPH_DIR` для локального графа описана в [docs/walking-route.md](docs/walking-route.md).
  При отказе расчёта не заменяйте путь отрезком по прямой. Для офлайна можно сохранять
  построенный маршрут дня, без GPS. Счётчик Android с уведомлением — только по выбору
  человека (`WalkService`, [инструкция по Android](mobile/README.md)).
- Пакет Android Preview 20 (`0.4.0-preview.1`) поддерживает счётчик прогулки при блокировке
  экрана. По умолчанию он выключен. Для новой версии на сайте публикуйте APK и
  `mobile/release/android.json` вместе, через штатный `stage-release.ps1`.
- Для мест рядом используйте `use-explore.ts`. Касание ставит метку, поиск запускается
  по кнопке. Не запрашивайте GPS при открытии карты. Счётчик `use-map-distance.ts`
  сохраняет на устройстве только метры по дням. Вкладки, аккаунты и поездки разделены.
- При загрузке корня `src/app/launch-script.ts` начинает запросы параллельно с JS.
  Общий список `routeTabs` определяет, каким разделам сразу нужен маршрут.
  Во время проверки сессии `warmTab` подгружает только код выбранного раздела.
  Только статический скрипт без персональных данных в HTML. `src/lib/launch-fetch.ts`
  однократно передаёт ответы в обычные запросы TanStack Query. После первого экрана
  и при уходе из документа остатки очищаются. Приватные API не кэшируются в SW.
- Навигация в `app-client.tsx` загружает код через `tabOptions`. Данные запрашиваются
  через те же параметры запросов, что и у хуков в `src/hooks/trip/`. Запросы данных
  привязаны к поездке. Одна лишь подсветка вкладки не должна читать личные данные.
- После первого показа карты `TripContent` в `app-client.tsx` оставляет `TripMap`
  смонтированным и скрывает его через `display:none`. Это действует и при восстановлении
  вкладки после перезагрузки. Смена аккаунта или поездки сбрасывает локальное состояние карты.
  При скрытой вкладке полёты копятся в очереди `MapCanvas`
  (проп `active`), на возврат — `invalidateSize` + сброс очереди. Не «упрощай» обратно до
  условного рендеринга.

- Очередь фото общая для галереи и места. Перед отправкой выполняет HEAD /api/photos
  с `X-Upload-User`, сохраняет `placeId` и `dayId` в задании. 409 без `duplicateOf`
  не подтверждает приём. Гостям выдавать только адреса `/p/[token]/image/[photoId]`.
- `public/sw.js` сохраняет основной HTML без параметров и статику. Приватные API и
  публичные ссылки исключены. Офлайн-данные справки живут в `offline-copy.ts`.
  Браузерный сценарий CI — `scripts/browser-smoke.mjs`, инструкции в `docker-deploy/DEPLOY.md`.

## Поддержание документации (обязательное правило)

Документация — часть кода: задача считается выполненной, только если доки
обновлены вместе с изменениями, тем же коммитом. Меняешь поведение — обнови док;
«обновлю потом» = оставил следующих агентов с ложной картой проекта.

| Что изменил | Что обновить |
|---|---|
| API-роут (новый, методы, гард, лимит) | таблицу в `docs/api.md`; если менялись лимиты — ещё и сводку «Rate limits» там же |
| WS-событие (новое/удалённое) | список событий в `docs/api.md` и §4 `docs/architecture.md` |
| Схему Prisma или соглашения данных | §5 «Модель данных» в `docs/architecture.md`; новый термин — в `docs/glossary.md` |
| Фичу, таб, крупный компонент | «Фичи главного экрана» в `docs/glossary.md`; новую подсистему — ещё и в `docs/architecture.md` |
| Новый `src/lib/*`-модуль или общий паттерн | карту репозитория и раздел паттернов здесь, в `AGENTS.md` |
| Команды, скрипты, env-переменные | «Команды» в `AGENTS.md` и `docker-deploy/DEPLOY.md` |
| Инфраструктуру, деплой, бэкапы | `docker-deploy/DEPLOY.md` и §10 `docs/architecture.md`; значимое архитектурное решение — новый ADR `docs/adr/NNNN-slug.md` (сначала ADR, потом код) |

Правила обновления: правь только затронутые строки, не переписывай док целиком;
не копируй код в доки — ссылка на файл плюс «почему так» вместо пересказа «что
написано»; заметил, что док разошёлся с кодом (устаревший комментарий,
отсутствующий роут), — исправь сразу, не откладывай в отдельную задачу.
Волатильные числа (кол-во файлов/роутов/туров, лимиты) в доках — только рядом с
указанием источника; сомневаешься — проверь `bun run docs:check`.

## Перед «готово» (чеклист)

1. `bun run lint` — проверить ошибки и предупреждения.
2. `bun run test` — зелёные; трогал даты — ещё и `bun run test:tz`.
3. `bun run docs:check` — зелёный: доки не разошлись с правками (пути, ссылки,
   свежесть, символы из диффа). Последний блок вывода напоминает, что ещё нужно.
4. Таблица «Поддержание документации» пройдена по своим правкам.
5. Правил `team/roles/` — выполнен `bun team/sync.mjs` (и `--check` после).
6. Коммит — только если просят; заголовок «что», тело «почему».

## Прод

Один VPS, docker compose (app + Postgres; TLS — Caddy: встроенный в compose или
общий `guild-ledger` — два варианта, не смешивать, см. `docker-deploy/DEPLOY.md` §1),
фото на локальном томе. Полный runbook: `docker-deploy/DEPLOY.md`. Решения и почему так:
`docs/adr/0001` (один VPS), `0002` (Postgres/миграции), `0003` (storage), `0004`
(realtime auth), `0005` (rate limit), `0006` (бэкапы), `0007` (auth scope), `0008`
(деплой/наблюдаемость), `0009` («Сочтёмся»: отдельные модели, центы, участник = SplitMember), `0010` (напоминания о долгах: ручные + часовой таймер в процессе), `0011` (донаты DonationAlerts: WS-клиент в процессе, идемпотентность, сшивка по email), `0012` (WebMoney Merchant: платёж с подтверждением от платёжной системы, отложенное включение — нужна настройка Merchant), `0013` (система-команда `team/`), `0014` (прод — только чтение), `0015` (мобильный клиент и встроенный план).

## Правка без автопилота

Мелкий баг или доводка после сборки — обычная сессия, без прогона.

Сначала прочитай:
1. `.autopilot/` — `dashboard.html` и `state.js` (прогресс и состояние сборок),
   `README.md` (как устроена папка).
2. Что правили после последней сборки — первая строка таблицы в «История git».
3. Только если правка их касается: почему сделано так — `docs/adr/`; что именно
   просили — `manifest.md` в папке сборки внутри `.autopilot/`.

После правки:
- коммит — по правилам из «История git»;
- договорились с владельцем о том, что следующая сборка не должна
  пересматривать, — зафиксируй его словами в заметках сборки (`.autopilot/`).

## История git

Целиком не читай — бери срез под вопрос:

| Вопрос | Команда |
|---|---|
| что правили после последней сборки | `git log --oneline "$(git log -1 --format=%h --grep='^Autopilot: сборка сдана')"..HEAD -- . ':(exclude).autopilot'` |
| всё, что делали ради требования | `git log --oneline --grep="R02"` |
| история файла | `git log --oneline -10 -- <файл>` |
| когда появился или исчез код | `git log --oneline -S "<фрагмент>"` |
| почему строка такая | `git blame -L <с>,<по> <файл>`, затем `git show <sha>` |
| что внутри коммита | `git show --stat <sha>` |

Срез длиннее ~30 коммитов — отдай его субагенту и возьми выжимку в десять строк.

Коммит: заголовок — что (`fix: даты в одном формате`), тело — почему, трейлер
`--trailer "Requirements: R02"`, если правка касается требования из `manifest.md`.
Заголовок `Autopilot: сборка сдана` пишет только автопилот — по нему находят
последнюю сборку (если такого коммита ещё нет, первая команда таблицы вернёт
пустой срез — это нормально).
