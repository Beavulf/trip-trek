# TripTrek — runbook деплоя

Пешеходные пути подключаются отдельно. Настройте `VALHALLA_URL` для своего сервиса или
подготовьте региональный граф, задайте `WALK_GRAPH_DIR` и добавьте `compose.walking.yml`
по [инструкции для Valhalla](../docs/walking-route.md). Публичная демонстрация
разрешена приложением только на локальном стенде. Без настройки расчёт вернёт 503,
ссылки на внешние навигаторы останутся доступны. Новая служба подсчёта метров при
заблокированном экране требует отдельной сборки Android.


Для раздачи подписанного Android Preview с сайта подготовьте пакет по
[инструкции для Android](../mobile/README.md) и включите в одну ревизию
`mobile/release/TripTrek.apk` и `mobile/release/android.json`. При изменении
встроенной страницы или нативного кода пересоберите APK с новым номером. Обычные
веб-изменения могут использовать прежний пакет. Docker копирует оба файла, ключи
подписи на сервер не передаются. После выпуска проверьте `android` в `/api/app-status`,
версию в имени файла и SHA-256 скачанного `/api/android/download` по `android.json`.

### Выпуск Android Preview 20

В `mobile/release` лежат подписанный APK версии `0.4.0-preview.1` (код 20) и его
метаданные. Новая версия поддерживает запись прогулки с выключенным экраном.
Обновление с версии 19 не требует новых миграций БД. Для проверки включите
«Карта» → «Километраж» → «Считать при заблокированном экране» на Android.
Код версии встроенного клиента после обновления должен быть 20. Отдельно
проверьте ссылку на обновление с User-Agent предыдущего клиента.

На общем хосте собирайте образ приложения и граф маршрутов вне VPS. Сохраните
прежний образ и настройки, проверьте резервную копию БД. Перед переключением
проверьте `docker compose config -q` и `docker compose config --services` с
действующим дополнением. При уже подключённом через локальный
`docker-compose.override.yml` маршрутизаторе достаточно штатного набора файлов.
В этом случае не подключайте повторно `compose.walking.yml`. Обновляйте
только сервисы TripTrek `valhalla` и `app` по очереди через
`docker compose up -d --no-deps --no-build --wait <сервис>`. После замены
проверьте путь между реальными остановками и раздачу APK по HTTPS.

### Подготовка выпуска с Android Preview 19 (архив)

1. Сохраните вместе с кодом `package.json` и `bun.lock`. Для распознавания чеков
   добавлены `tesseract.js`, `@tesseract.js-data/rus` и `@tesseract.js-data/eng`.
   Движок `tesseract.js-core` приходит с библиотекой. Все эти пакеты нужны в
   конечном образе. Фотокнига использует уже имеющийся `pdf-lib`.
2. Сверьте схему Prisma и обе аддитивные миграции. `20261230143000_trip_ideas`
   создаёт `TripIdea` и `IdeaVote`. `20261230150000_place_schedule` добавляет
   к `Place` время начала, продолжительность, время в пути и фиксацию начала.
   На отдельной тестовой БД проверьте применение обеих миграций и чтение старых
   мест без расписания. При выпуске сохраните резервную копию БД. Миграции
   применяет штатный сценарий запуска контейнера до старта сервера.
3. В `mobile/android/AndroidManifest.xml` для этого выпуска уже указаны код 19 и
   версия `0.3.0-preview.3`. Соберите Preview с прежним ключом на Windows из корня
   проекта. Проверьте установку поверх предыдущей версии и подготовьте оба файла
   для сборки сайта.

   ```powershell
   .\mobile\android\build.ps1 -Sdk $env:ANDROID_HOME -OutDir .\download
   .\mobile\android\stage-release.ps1 -Sdk $env:ANDROID_HOME -Apk .\download\TripTrek-Preview.apk
   ```

4. В собранном образе на стенде сверьте код и версию в `mobile/release/android.json`
   с манифестом и `/api/app-status`. Проверьте скачивание APK и распознавание чека
   в чистом профиле браузера. Запросы к `/api/receipt-ocr/` за `worker.min.js`,
   выбранным вариантом движка LSTM и обеими моделями должны вернуть 200.
   Статус 503 для разрешённого файла означает, что нужно проверить содержимое
   `node_modules` в конечном образе и пути из обработчика OCR.

Стек: один VPS, `docker compose` (app + Postgres + Caddy), хранилище локальное
(фото на томе `triptrek-uploads`), TLS от Let's Encrypt через Caddy.
Рассчитано на 100–200 пользователей. ADR: `docs/adr/0001`, `0002`, `0003` (с
поправкой на локальный диск), `0006`, `0008`.

Команда `bun run build` из корня проекта собирает `.next` через webpack для
`bun server.ts`. Собственный сервер обслуживает HTTP, сокеты и файлы.
Режим standalone отключён. Dockerfile выполняет ту же команду сборки.

### Проверка перед выпуском

Использовать отдельную пустую БД с открытой регистрацией на локальной машине.
Указать тестовые DATABASE_URL, NEXTAUTH_SECRET и NEXTAUTH_URL. После установки
зависимостей выполнить `bun run db:generate`, `bun run db:deploy`, `bun run build`.
Запустить `NODE_ENV=production PORT=3339 bun server.ts`. Во втором терминале выполнить
`bunx playwright install chromium` и
`TRIPTREK_SMOKE_URL=http://localhost:3339 bun run test:browser`.
На Windows переменные задаются через `$env:TRIPTREK_SMOKE_URL="http://localhost:3339"`.
Сценарий `scripts/browser-smoke.mjs` создаёт два тестовых аккаунта, поездку и место,
проверяет восстановление черновика, обновление второго окна, возврат к списку,
перезапуск без сети на выбранном дне и отправку траты при потере ответа.
Для проверки офлайн-режима нужен локальный production build с сервис-воркером.
Запускать только
на собственном тестовом стенде. Проверка адреса ограничивает хост, но не выбирает БД.
CI использует одноразовый PostgreSQL. `SPLIT_TEST_DATABASE_URL` включает также
интеграцию участников, ролей и публичной ссылки.

### Сравнение скорости на локальных сборках

В двух каталогах собрать исходную и новую версии и запустить их на разных портах
с одинаковой тестовой БД. Нужен демонстрационный аккаунт разработки и активная поездка
из сида «Китай», на обзоре которой виден Canton Tower. Для сравнения использовать
одну машину, по возможности без параллельной нагрузки. Тест использует Chromium
из Playwright, входит только через localhost и не выводит данные сессии.

```bash
node scripts/measure-browser.mjs 3339 3352 390 5
node scripts/measure-browser.mjs 3339 3352 1366 5
```

Аргументы — исходный порт, новый порт, ширина, количество пар после прогрева.
Для узкого экрана добавлены задержка 80 мс на запросы JS и API и замедление CPU
втрое. Оба режима блокируют внешние запросы и service worker. Проверяется первое
открытие, повторная загрузка документа с сохранённой поездкой и повторные переходы.
В конце печатаются медианы и признак однократного обращения к каждому из четырёх API.

### Откат приложения владельцем

1. До обновления записать текущий SHA, идентификатор образа запущенного app,
   сохранить локальную метку этого образа и проверить свежесть бэкапа БД и uploads.
   Сохранить используемый вариант compose, настройки и версию схемы.
2. Если не работают вход, создание, совместное обновление или гостевой доступ,
   остановить выпуск. Для правок 5–9 миграций нет. При совместимой схеме
   указать прежний помеченный образ через локальный compose override для сервиса
   app и пересоздать только app с `--no-build --no-deps`. БД и тома остаются на месте.
   Если с предыдущего рабочего выпуска менялась схема, сначала проверить
   совместимость на отдельной восстановленной копии.
3. Проверить `/api/health`, вход, обновление двух окон, видимость скрытых кадров
   и работу старого клиента. В открытой PWA дождаться предложения обновления,
   проверить версию SW и очередь фото. Не очищать данные сайта при незавершённых
   загрузках. Старый сервер может не поддерживать HEAD очереди и новые адреса фото.
   Откат возвращает и прежнее поведение гостевых ссылок.

## 0. Предусловия (один раз)

- VPS: 2 vCPU / 4 GB RAM / 40+ GB диска (Ubuntu 22.04+), root-доступ по SSH-ключу.
- Домен с A-записью → IP сервера (пока DNS-only / серое облако, если Cloudflare).
- На хосте: `docker`, `docker compose`, `rclone` (для бэкапов), `curl`.
- (Опционально, для писем сброса пароля): постфикс-релей на хосте, слушает :25 —
  compose добавляет `host.docker.internal` через `extra_hosts`. Без него приложение
  работает, но сброс пароля письмом (§1/§6) не отправится.
- Клон репозитория: `git clone https://github.com/Beavulf/trip-trek.git && cd trip-trek`.

Firewall (только 22/80/443 наружу; app и db не светим):

```bash
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw enable
```

rclone — внешний bucket для бэкапов (любой S3-совместимый: R2, Selectel, Яндекс…):

```bash
rclone config   # создать remote с именем triptrek-backup
```

## 1. Первый деплой

```bash
cd docker-deploy
cp .env.example .env
# заполнить: NEXTAUTH_SECRET (openssl rand -base64 32), POSTGRES_PASSWORD (openssl rand -hex 16),
#            DOMAIN, ACME_EMAIL, NEXTAUTH_URL=https://<домен>, WS_ALLOWED_ORIGINS=https://<домен>,
#            SMTP_* (для сброса пароля письмом — см. §0 и .env.example), LANDING_REDIRECT (опц.),
#            (опц.) VAPID_* (npx web-push generate-vapid-keys), OPENAI_API_KEY,
#            NEXT_PUBLIC_YANDEX_METRIKA_ID (номер счётчика Метрики; без переменной
#            метрика не подключается). Читается в рантайме серверными компонентами
#            (/landing и layout /login, оба dynamic), поэтому пересборка образа не
#            нужна: достаточно прописать в .env и перезапустить контейнер
#            (docker compose up -d). Цель регистрации — JS-событие `signup`
#            (в интерфейсе Метрики: Цели → JavaScript-событие → идентификатор signup)
docker compose up -d --build
```

**Два варианта TLS — определитесь ДО первого деплоя, не смешивайте:**

- **Встроенный `caddy` из этого compose** — путь по умолчанию: сам получает сертификат
  Let's Encrypt и слушает 80/443. `DOMAIN` и `ACME_EMAIL` обязательны именно для него.
- **Общий Caddy `guild-ledger`** (`/root/guild-ledger/Caddyfile`, upstream `triptrek-app:3000`)
  — как устроен боевой хост этого проекта (см. §3): TLS обслуживает общий прокси, app обязан
  сидеть в сети `supabase-network` (закреплено в compose). Встроенный caddy при этом лишний:
  порт 80/443 занят общим Caddy, и caddy-контейнер будет падать в restart-loop на биндинге —
  это ожидаемо, его можно игнорировать, пока TLS держит общий Caddy. Если ставите с нуля и
  хотите именно общий Caddy — поднимайте `app` и `db` без ожидания `caddy`
  (`docker compose up -d --build app db`) либо добавьте в свой compose `profiles` для сервиса
  caddy (в прод-файл не коммитим — это локальная поправка хоста).

Что происходит: поднимается Postgres → app ждёт БД, применяет миграции
(`prisma migrate deploy`), стартует bun-сервер → Caddy получает сертификат и
пускает трафик `https://<домен>` → app:3000.

Проверка (чеклист после деплоя):

```bash
curl -fsS https://<домен>/api/health        # {"status":"ok","db":"up"}
docker compose ps                           # все Up (healthy)
docker compose logs app --tail=50           # нет ошибок, есть "[triptrek] applying migrations…"
```

Затем в браузере: регистрация → создание поездки → загрузка фото → (с второго
устройства) вход по инвайт-коду и живое обновление галереи. Проверить сброс
пароля письмом (SMTP). При обновлении раздачи поднимать `CACHE_VERSION` в
`public/sw.js` — иначе клиенты останутся на старой версии PWA.

## 2. Перенос данных владельца (SQLite → Postgres, один раз)

Переносит аккаунт и поездку «Китай» со старой dev-базы (файл `prisma/db/dev.db`
на машине разработки) вместе с файлами фото:

```bash
# на машине разработки: упаковать базу и фото
tar czf triptrek-data.tgz prisma/db/dev.db public/uploads

# на VPS (в корне клона репозитория)
scp triptrek-data.tgz user@vps:~/     # с машины разработки

cd ~/trip-trek && tar xzf ~/triptrek-data.tgz
docker compose -f docker-deploy/docker-compose.yml cp ~/triptrek/prisma/db/dev.db app:/app/dev.db 2>/dev/null || \
  docker cp prisma/db/dev.db triptrek-app:/app/dev.db
docker cp public/uploads/. triptrek-app:/app/var/uploads/

# залить данные в Postgres (id сохраняются; скрипт откажется, если БД не пуста)
docker exec -e SQLITE_PATH=/app/dev.db \
  -e DATABASE_URL="postgresql://triptrek:${POSTGRES_PASSWORD}@db:5432/triptrek?schema=public" \
  triptrek-app bun prisma/migrate-data.mjs

docker exec triptrek-app rm /app/dev.db   # чистим за собой
```

Вход: `worldofpolotsk@gmail.com` (пароль у владельца). Поездка «TripTrek: China
2024» появится в списке сразу.

## 3. Обновление (релиз новой версии)

```bash
cd ~/trip-trek && git pull
docker compose -f docker-deploy/docker-compose.yml up -d --build
```

В сборке с защитой вложений существующий именованный том `triptrek-uploads` монтируется
в `/app/var/uploads` вне статических ресурсов Next.js. Обновляйте compose, образ приложения
и скрипт резервного копирования вместе. Содержимое тома копировать не требуется.
Старый скрипт резервирования ищет каталог по прежнему адресу. Новый скрипт требует Bash,
понимает оба адреса, проверяет gzip и чтение архива до ротации.
После выката проверьте старое фото участником и отказ без входа, а также следующий бэкап.
При нестандартном монтировании сверьте том до пересоздания контейнера.
Для запуска без Docker в production нужен `var/uploads` относительно рабочей папки
или отдельный каталог `UPLOADS_DIR` за пределами public. При переходе со старого
запуска без Docker заранее перенесите в него архив прежних загрузок и проверьте доступ.
При внешнем Caddy отдельно сверьте лимит тела HTTP-запроса, встроенный ограничен 22 МиБ.
Сохраните существующий NEXTAUTH_SECRET. Он нужен также для расшифровки TOTP,
его замена требует отдельного плана восстановления второго фактора.

Миграции применяются entrypoint'ом автоматически. Данные и фото на именованных
томах — `down/up` их не трогает (проверено критерием Phase 3/5).

**Один раз после релиза, добавившего размеры фото** (`Photo.width/height`): у уже
загруженных снимков их нет, и галерея с публичной страницей строят плитки без
`aspect-ratio` (колонки прыгают, лишние картинки тянутся заранее). Скрипт дописывает
размеры и недостающие миниатюры у старых снимков; ничего не удаляет, оригиналы не
трогает, повторный запуск безопасен:

```bash
docker exec triptrek-app bun prisma/backfill-photos.ts          # сухой прогон: только отчёт
docker exec triptrek-app bun prisma/backfill-photos.ts --apply  # записать
# порциями, если снимков тысячи: --apply --limit=200
```

TLS и 80/443 обслуживает ОБЩИЙ Caddy guild-ledger (`/root/guild-ledger/Caddyfile`,
upstream `triptrek-app:3000` по имени). Поэтому app обязан быть прикреплён к сети
`supabase-network` — это закреплено в compose (`networks: caddy-shared` для app).
Признак того, что связь потерялась: приложение healthy, `/api/health` внутри
контейнера 200, а снаружи 502 и в логах Caddy `lookup triptrek-app: i/o timeout`.
Лечение разово: `docker network connect supabase-network triptrek-app`.

### Гигиена диска: кэш сборок Docker

Каждый `up -d --build` дописывает записи в build cache; на этом хосте Docker работает
через containerd-хранилище, поэтому кэш лежит в `/var/lib/containerd`, а не в
`/var/lib/docker`. Авточистки у Docker на Linux-сервере нет — раз в неделю её делает
крон на хосте (инцидент 2026-11-11: кэш дорос до 46 GB из 66 занятых, почистили до 25):

```bash
crontab -e
0 5 * * 1 docker builder prune -a -f --reserved-space 5G >> /var/log/triptrek-docker-prune.log 2>&1
0 5 * * 1 docker image prune -f >> /var/log/triptrek-docker-prune.log 2>&1
```

`--reserved-space 5G` оставляет кэш последней сборки, остальное сносит; образы,
контейнеры и тома prune не трогает — единственный эффект, следующий деплой собирается
с нуля (дольше). Проверить вручную, сколько занято и сколько можно освободить:
`docker builder du` (строки Reclaimable/Total).

### Техработы: предупредить, закрыть вход, выкатить

Всё из админки (Админка → Настройки → «Техработы и объявление»), без правок на сервере:

1. **За 15–30 минут** — «Объявление для всех» → «Опубликовать»: баннер появится у всех открытых
   вкладок в течение минуты (закрывается крестиком до конца сессии).
2. **Перед выкатом** — включить «Режим техработ». Не-админы сразу получают 503 + заглушку
   (страницы и `/api/*`), вход закрыт (`custom-login` пускает только админа; пароль проверяется
   до отказа, чтобы не светить, чей email есть в базе). Админ продолжает работать — можно
   проверить релиз на живых данных до того, как открыть его всем.
3. Выкат: `git pull && docker compose -f docker-deploy/docker-compose.yml up -d --build`.
   Пока контейнер пересоздаётся, заглушку показывает уже Caddy (см. ниже), открытые вкладки
   опрашивают `/api/app-status` раз в 15 секунд и **сами перезагружаются**, когда режим выключен.
4. Проверка: `curl -fsS https://<домен>/api/health`, зайти админом → выключить режим → убрать объявление.

Механика: `server/maintenance-gate.ts` стоит в `server.ts` перед Next; состояние кэшируется на 3 с
(`src/lib/maintenance-state.ts`), сохранение в админке сбрасывает кэш сразу. Всегда открыты:
`/api/health`, `/api/app-status`, `/api/android/download`, `/login`, `custom-login`/`custom-signout`, `/_next`, файлы с расширением
(sw.js, иконки), `/landing`, `/privacy` (список — `isMaintenanceExempt`, покрыт тестом). Если сам
сервер не поднялся, а режим забыт включённым — выключить без админки:

```bash
docker exec triptrek-db psql -U triptrek -d triptrek -c "UPDATE \"AppSettings\" SET \"maintenanceMode\" = false WHERE id = 'app'"
```

(через ≤3 секунды гейт это подхватит). WebSocket-соединения уже вошедших не рвутся — канал read-only,
данных они не получают без HTTP-запросов, которые закрыты.

**Заглушка на время рестарта контейнера (Caddy).** Пока `app` недоступен, Caddy отдаёт голый 502.
Добавь в блок сайта TripTrek в Caddyfile (в проде — общий `/root/guild-ledger/Caddyfile`; правка на
сервере, `docker exec <caddy> caddy reload --config /etc/caddy/Caddyfile`). 503 самого приложения
(режим техработ) этот блок не затрагивает — только ошибки соединения с upstream:

```caddy
	handle_errors {
		@down expression {err.status_code} in [502, 503, 504]
		handle @down {
			header Content-Type "text/html; charset=utf-8"
			header Retry-After "30"
			header Cache-Control "no-store"
			respond `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="15"><title>Технические работы — TripTrek</title><style>body{margin:0;min-height:100dvh;display:grid;place-items:center;background:#0b1220;color:#e8edf7;font-family:system-ui,sans-serif;text-align:center;padding:24px}p{color:#a9b4c9;max-width:420px;line-height:1.55}</style></head><body><main><div style="font-size:48px">🛠️</div><h1>Технические работы</h1><p>Обновляем TripTrek — вернёмся через пару минут. Страница обновится сама.</p></main></body></html>` 503
		}
	}
```

Откат: `git checkout <предыдущий тег> && docker compose ... up -d --build`.
Миграции назад не откатываются автоматически — пишем только совместимые
миграции (additive-first).

Если `up --build` поднял контейнер, но он циклится с `P3009` в логах — упавшая
миграция записана в `_prisma_migrations` и блокирует остальные. Лечение: прочитать
ошибку миграции в логах, довести схему до её конечного состояния руками
(`docker exec triptrek-db psql -U triptrek -d triptrek ...`) и пометить применённой:
`docker exec triptrek-app bunx prisma migrate resolve --applied <имя>`, затем
перезапустить контейнер. Реальный случай: `20260912140000_expense_settlementkey_composite`
падала, потому что init-миграция создаёт уник как голый INDEX, а не CONSTRAINT
(починено в самой миграции, commit 162c706).

## 4. Бэкапы

`backup.sh` сохраняет дамп Postgres + архив uploads и отправляет наружу через
rclone; копии (локальные и в bucket) живут 7 дней — размер подобран под free-тариф
Supabase Storage (1 GB, ~150 МБ/день). Читает env `BACKUP_DIR`
(дефолт `/var/backups/triptrek`) и `RCLONE_REMOTE` (дефолт `triptrek-backup`) —
задаются на хосте при необходимости другого пути/remote.

Remote `triptrek-backup` — облачный Supabase Storage, S3-совместимый endpoint (выбран
2026-11; self-hosted MinIO на том же VPS не годится — тот же диск и та же точка отказа).
В rclone `remote:путь` первая часть пути — имя bucket'а, поэтому `backup.sh` ждёт
ДВА приватных bucket'а с точными именами `postgres` и `uploads` (а не один общий):

```bash
# В Supabase: Storage → New bucket → `postgres` (Private) и `uploads` (Private);
# Storage → Settings → S3 access keys → создать пару ключей. Затем на хосте:
rclone config create triptrek-backup s3 \
  provider=Other \
  endpoint=https://<PROJECT_REF>.supabase.co/storage/v1/s3 \
  region=<РЕГИОН_ПРОЕКТА> \
  access_key_id=<KEY> secret_access_key=<SECRET> \
  force_path_style=true no_check_bucket=true acl=private
chmod 600 /root/.config/rclone/rclone.conf
```

Регион — регион проекта из Project Settings → General (у этого проекта он оказался
неочевидный `eu-north-1`, Стокгольм): с неверным регионом шлюз отвечает
`403 Forbidden`. Отдельный грабль: `NoSuchBucket` — нет bucket'а с таким именем;
проверка bucket'а идёт ДО проверки подписи, поэтому NoSuchBucket не означает,
что ключи или регион правильные. Bucket'ы можно создавать и без дашборда,
REST'ом с ключом `sb_secret_…`: `POST /storage/v1/bucket` с `{"name":…,"public":false}`.

Cron на хосте (ночь, 04:00):

```bash
crontab -e
0 4 * * * /root/trip-trek/docker-deploy/backup.sh >> /var/log/triptrek-backup.log 2>&1
```

Путь к клону на боевом хосте другой: `/opt/trip-trek` (проверка: `docker inspect
triptrek-app --format '{{index .Config.Labels "com.docker.compose.project.working_dir"}}'`)
— в cron подставляйте фактический путь. 2026-11-11: на боевом хосте крон бэкапа не был
установлен вовсе (backup.sh на месте, лога `/var/log/triptrek-backup.log` нет) — после
настройки rclone-remote не забудьте добавить строку в crontab.

### Учения по восстановлению (провести один раз и после любых крупных изменений схемы)

```bash
# 1. свежая БД в отдельном контейнере
docker run -d --name restore-drill -e POSTGRES_PASSWORD=dev -p 5433:5432 postgres:16-alpine

# 2. развернуть последний дамп
docker exec -i restore-drill psql -U postgres -c "CREATE DATABASE triptrek"
gunzip -c /var/backups/triptrek/db-<СТАМП>.sql.gz | docker exec -i restore-drill psql -U postgres -d triptrek

# 3. проверить счётчики
docker exec restore-drill psql -U postgres -d triptrek -c "SELECT (SELECT count(*) FROM \"User\") users, (SELECT count(*) FROM \"Trip\") trips, (SELECT count(*) FROM \"Photo\") photos"

# 4. распаковать uploads-архив (лежит частями .part-aa, .part-ab, … — лимит файла
#    на free-тарифе Supabase) и убедиться, что имена файлов совпадают с url в БД
cat /var/backups/triptrek/uploads-<СТАМП>.tar.gz.part-* | tar tzf - | head

docker rm -f restore-drill
```

Восстановление в бой: поднять стек со свежим томом, применить дамп шагом 2
в сервис `db`, вернуть uploads-архив в том `triptrek-uploads`, перезапустить app.

## 5. Наблюдаемость и действия при инцидентах

```bash
docker compose -f docker-deploy/docker-compose.yml logs -f app    # логи приложения (JSON в проде)
docker compose ... logs -f caddy                                  # доступ + TLS
docker compose ... ps                                             # healthchecks
curl -s https://<домен>/api/health                                # db up/down
```

- БД упала → app отвечает 503 на /api/health, Caddy отдаёт 502/503 — чинить
  `docker compose -f docker-deploy/docker-compose.yml logs db`, поднять `docker compose -f docker-deploy/docker-compose.yml up -d db`.
- Забыли NEXTAUTH_SECRET → app не стартует с явным FATAL в логах.
- Миграция не применяется → `docker compose -f docker-deploy/docker-compose.yml logs app | grep prisma`, чинить
  migration, повторный `up -d` перезапустит entrypoint.
- `bun install` в билде падает `Fail extracting tarball for "next"` →
  прямой registry.npmjs.org с VPS рвётся в bun на длинных загрузках (curl
  при этом проходит; аудит деплоя 2026-10-06). В Dockerfile установки уже
  идут через зеркало `registry.npmmirror.com` (целостность гарантируют
  чек-суммы из bun.lock) с общим BuildKit-кэшем и сериализованы между
  стадиями. Если проблема вернётся — сменить зеркало (`--registry
  https://registry.yarnpkg.com`) и/или добавить retry-цикл вокруг install.
- Назначить админа (доступ к `/admin`): зарегистрироваться в приложении, затем
  `docker compose exec app bun prisma/set-admin.mjs <email>` (локально:
  `npm run db:admin -- <email>`). Роль проверяется на сервере при каждом запросе —
  повторный вход не нужен.

## 6. Известные ограничения (осознанные решения)

- Сброс пароля — самосервис по письму: `/api/auth/forgot-password` (sha256-хеш в БД, TTL 60 мин), отправка через nodemailer → постфикс-релей на хосте (compose прокидывает `host.docker.internal`). ADR-0007 с поправкой 2026-10-22. Ручной SQL-сброс (`UPDATE "User"` в psql) — только когда почта не настроена.
- Push без VAPID-ключей молча отключён.
- Один инстанс: in-memory rate-limit и WS-комнат достаточно до ~500 юзеров;
  горизонтальное масштабирование потребует Redis (швы оставлены).
- Фото живут на диске VPS: следить за `df -h`; лимиты загрузок (500 фото / ч / user
  в `src/app/api/photos/route.ts`, плюс потолок `PHOTO_LIMIT_PER_TRIP` = 1500 и
  20MB на файл) сдерживают рост.

## 7. Гарантии безопасности деплоя (hardening 2026-09-12)

- **`:3000` наружу не публикуется никогда.** IP-лимитеры доверяют первому
  `X-Forwarded-For`, который перезаписывает только Caddy; прямой доступ к app
  делает IP-лимиты (логин 20/15мин) обходными. compose.smoke публикует порт только
  на `127.0.0.1`. Firewall: только 22/80/443 (ufw).
- **NEXTAUTH_SECRET** — `openssl rand -base64 32` или `openssl rand -hex 32` (оба 256 бит;
  start.sh падает без openssl, фолбэков нет); entrypoint не стартует с префиксами
  `change-this-*`/`change-me-*` и `fallback-dev-secret`.
- **WS_ALLOWED_ORIGINS=https://<домен>** рекомендуется (с 2026-10-02 дефолт в
  коде — origin из NEXTAUTH_URL, явный `*` остался ручным выбором; реальную
  защиту несёт JWT-handshake, но явный origin лишним не бывает).
- **Railway/альтернативный деплой** (railway.toml): обязательно прикрепить
  volume к `/app/var/uploads` (или задать `UPLOADS_DIR`) — без volume
  redeploy теряет все загруженные файлы при живых записях в БД; также помнить,
  что Caddy там отсутствует — см. первый пункт про XFF.
- Docker-образ не содержит локальных артефактов: `.dockerignore` исключает
  `.env`/`.env.local`/`.env*.local` и корневой `db/`.
