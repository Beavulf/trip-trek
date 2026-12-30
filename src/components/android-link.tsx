"use client";

import { lazy, Suspense, useState, type ComponentType } from "react";
import { useSiteStatus } from "@/hooks/use-site-status";
import { Check, ChevronDown, Copy, Download, RefreshCw } from "lucide-react";
import { androidAction, androidSize, type AndroidClient, type AndroidRelease } from "@/lib/android-release";
import styles from "./android-link.module.css";

// При обрыве связи или замене чанков во время релиза оставляем форму и ссылку рабочими.
const QR = lazy<ComponentType<{ value: string; size: number; marginSize: number }>>(() => import("qrcode.react").then(m => ({ default: m.QRCodeSVG }))
  .catch(() => ({ default: () => null })));

function AndroidIcon() {
  return (
    <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
      <path d="M3 23a13 13 0 0 1 26 0H3Z" fill="currentColor" />
      <path d="m9.5 13-3-5m16 5 3-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="10.5" cy="18.5" r="1.45" fill="var(--android-bg)" />
      <circle cx="21.5" cy="18.5" r="1.45" fill="var(--android-bg)" />
    </svg>
  );
}

type Props = {
  initial: AndroidRelease | null;
  client: AndroidClient;
  placement: "login" | "landing" | "profile";
};

export function AndroidLink({ initial, client, placement }: Props) {
  // SiteStatusLayer уже получает статус при возврате в окно и каждую минуту.
  // Подписываемся на этот же результат без нового сетевого запроса.
  const { data, isFetchedAfterMount } = useSiteStatus();
  const live = data?.android;
  const release = live !== undefined && (isFetchedAfterMount || (live?.code ?? 0) > (initial?.code ?? 0))
    ? live : initial;
  const [qrOrigin, setQrOrigin] = useState("");
  const [copy, setCopy] = useState<"idle" | "copied" | "manual">("idle");
  if (!release) return <p className={styles.unavailable}>Скачивание для Android временно недоступно.</p>;
  const action = androidAction(client, release.code);
  const legacy = action === "legacy";
  const current = action === "current" || action === "newer";
  const update = action === "update";
  const path = "/api/android/download?version=" + release.code;
  const meta = `APK · ${release.version} · ${androidSize(release.bytes)}`;
  const label = current ? (action === "current" ? "Установлена последняя версия" : "Установлена более новая версия")
    : legacy ? "Скопировать ссылку на обновление"
    : update ? "Скачать обновление" : "Скачать для Android";

  const body = (
    <>
      <span className={styles.icon}><AndroidIcon /></span>
      <span className={styles.text}>
        <strong>{label}</strong>
        <span>{current ? "TripTrek для Android · " + (action === "current" ? release.version : "сборка " + client) : meta}</span>
      </span>
      <span className={styles.symbol} aria-hidden="true">
        {current ? <Check /> : legacy ? <Copy /> : update ? <RefreshCw /> : <Download />}
      </span>
    </>
  );

  async function copyUpdate() {
    try {
      await navigator.clipboard.writeText(window.location.origin + path);
      setCopy("copied");
    } catch { setCopy("manual"); }
  }

  return (
    <div data-android={placement} className={`${styles.box} ${styles[placement]}`}>
      {client === "ios" && placement !== "profile" && (
        <p className={styles.hint}>На iPhone откройте сайт в Safari и выберите «Поделиться» → «На экран Домой».</p>
      )}
      {current ? <div className={styles.row} role="status">{body}</div>
        : legacy ? <button className={styles.row} type="button" onClick={copyUpdate}>{body}</button>
        : <a className={styles.row} href={path} referrerPolicy="no-referrer">{body}</a>}
      {legacy && (
        <div className={styles.hint} role="status">
          {copy === "copied" ? "Ссылка скопирована. Вставьте её в браузер телефона." :
            "В этой версии скачивание работает через браузер. Скопируйте ссылку и откройте её в Chrome."}
          {copy === "manual" && (
            <input aria-label="Ссылка на APK" readOnly value={window.location.origin + path}
              onFocus={event => event.currentTarget.select()} />
          )}
        </div>
      )}
      <details className={styles.help} onToggle={event => {
        if (event.currentTarget.open && !current && !legacy && window.location.protocol === "https:" &&
          window.location.hostname !== "localhost" && window.matchMedia("(min-width: 768px)").matches) {
          setQrOrigin(window.location.origin);
        }
      }}>
        <summary>
          {current ? "Как получать обновления" : "Установка и обновление"}
          <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <div className={styles.guide}>
          {qrOrigin && !current && (
            <div className={styles.qr}>
              <Suspense fallback={<span />}><QR value={qrOrigin + path} size={132} marginSize={4} /></Suspense>
              Сканируйте камерой телефона
            </div>
          )}
          <div>
            {current ? <p>Когда выйдет новая версия, здесь появится кнопка «Скачать обновление».</p>
              : <p>На Android 8 или новее откройте скачанный APK и нажмите «Установить». Войти можно после установки.</p>}
            <p>Уже есть TripTrek? Откройте новый APK и выберите «Обновить». Удалять приложение не нужно.</p>
            {action === "current" && <a className={styles.again} href={path} referrerPolicy="no-referrer">Скачать APK ещё раз · {androidSize(release.bytes)}</a>}
          </div>
        </div>
      </details>
    </div>
  );
}
