"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ShieldCheck } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useQueryClient } from "@tanstack/react-query";
import { PasswordField } from "@/components/auth/password-field";
import { useAuth } from "@/hooks/use-auth";

type Status = { enabled: boolean; remaining: number; admin: boolean; recovery: boolean };
type Setup = { secret: string; uri: string; setupId: string };
type Action = "start" | "confirm" | "regenerate" | "disable";
const labels = {
  start: "Настроить защиту", confirm: "Включить защиту",
  regenerate: "Получить новые коды", disable: "Отключить защиту",
};
const primary = "min-h-11 rounded-xl bg-primary px-4 font-medium text-primary-foreground disabled:opacity-50";
const secondary = "min-h-11 rounded-xl border px-3 font-medium";

export function TwoFactorSettings() {
  const { data } = useAuth();
  return data?.user?.id ? <Settings key={data.user.id} /> : null;
}

function Settings() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>();
  const [reload, retry] = useState(0);
  const [action, setAction] = useState<Action>();
  const [setup, setSetup] = useState<Setup>();
  const [codes, setCodes] = useState<string[]>();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const request = new AbortController();
    void fetch("/api/auth/totp", { cache: "no-store", signal: request.signal })
      .then(async r => {
        if (!r.ok) throw new Error();
        const info: Status = await r.json();
        if (!request.signal.aborted) setStatus(info);
      })
      .catch(() => { if (!request.signal.aborted) setError("Не удалось проверить защиту."); });
    return () => request.abort();
  }, [reload]);

  function reset(next?: Action) {
    setPassword(""); setCode(""); setSetup(undefined); setCodes(undefined);
    setAction(next); setError(""); setNotice("");
  }

  useEffect(() => {
    if (!setup) return;
    const timeout = window.setTimeout(() => {
      reset("start");
      setError("Срок настройки истёк. Введите пароль ещё раз.");
    }, 10 * 60_000);
    return () => window.clearTimeout(timeout);
  }, [setup]);

  const recovering = status?.recovery && (action === "disable" || action === "regenerate");
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !action || !status) return;
    setBusy(true);
    setError("");
    try {
      const body = action === "start" ? { action, password }
        : recovering ? { action, password, recovery: true }
        : { action, password, code: code.trim(), setupId: setup?.setupId };
      // Пароль, QR и одноразовые коды не передаём в общий кэш запросов.
      const res = await fetch("/api/auth/totp", {
        method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409 || (res.status === 400 && recovering)) {
          reset();
          retry(value => value + 1);
        }
        setError(data.error || "Проверьте пароль и код.");
        return;
      }
      if (action === "start") {
        setSetup(data);
        setAction("confirm");
        return;
      }
      reset();
      setStatus({ ...status, enabled: data.enabled, remaining: data.codes.length, recovery: false });
      void queryClient.invalidateQueries({ queryKey: ["security-sessions"] });
      if (data.enabled) setCodes(data.codes);
      else setNotice("Двухэтапный вход отключён. Резервные коды больше не работают.");
    } catch {
      setError("Не удалось получить ответ. Проверьте подключение и откройте раздел заново.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="space-y-3 rounded-2xl border bg-card p-4 text-sm">
    <h3 className="flex items-center gap-2 text-base font-semibold">
      <ShieldCheck className="size-5 shrink-0 text-primary" aria-hidden /> Двухэтапный вход
    </h3>
    {!status ? (error
      ? <button className={secondary} onClick={() => { setError(""); retry(x => x + 1); }} type="button">Повторить</button>
      : <p role="status">Проверяем настройки…</p>)
      : codes ? <div className="space-y-3">
        <p role="status" className="font-medium">Защита включена. Сохраните резервные коды сейчас.</p>
        <p>Они появятся только один раз. Храните их отдельно от телефона, например в менеджере паролей. Каждым можно войти один раз.</p>
        <div className="select-all rounded-xl bg-muted p-3 text-center font-mono leading-7">
          {codes.map((item, index) => <div key={index}>{item}</div>)}
        </div>
        <button type="button" className={primary} onClick={() => reset()}>Я сохранил коды</button>
      </div> : action ? <form method="post" onSubmit={submit}>
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          {setup ? <>
            <p>Добавьте TripTrek в приложение-аутентификатор. Отсканируйте QR-код или введите ключ вручную на этом телефоне.</p>
            <QRCodeSVG value={setup.uri} size={188} marginSize={4} className="mx-auto max-w-full" title="QR-код для настройки входа" />
            <details>
              <summary className="cursor-pointer py-3 font-medium text-primary">Показать ключ для ручного ввода</summary>
              <code className="block select-all break-all rounded-lg bg-muted p-3">{setup.secret}</code>
            </details>
            <p className="text-xs text-muted-foreground">На настройку есть 10 минут. Никому не передавайте QR-код или ключ.</p>
          </> : <>
            {action === "disable" && <p className="font-medium">Для входа останется только пароль. Прежние резервные коды перестанут работать.</p>}
            {action === "regenerate" && <p>Новые коды заменят все прежние. Сохраните их перед закрытием окна.</p>}
            {recovering && <p>Вы недавно вошли по резервному коду. Для этого действия ещё раз введите пароль.</p>}
            <label htmlFor="totp-password" className="block font-medium">Текущий пароль</label>
            <PasswordField id="totp-password" autoComplete="current-password" value={password} onChange={setPassword} />
          </>}
          {action !== "start" && !recovering && <label className="block">
            {setup ? "Шесть цифр из приложения" : "Новый код из приложения или резервный код"}
            <input autoComplete="one-time-code" inputMode={setup ? "numeric" : "text"} maxLength={40}
              className="mt-1 min-h-11 w-full rounded-xl border bg-background px-3 text-base" value={code}
              spellCheck={false} onChange={e => setCode(e.target.value)} />
          </label>}
          <p className="text-xs text-muted-foreground">После подтверждения на остальных устройствах потребуется войти заново.</p>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primary}
              disabled={!password || (action !== "start" && !recovering && !code.trim())}>
              {busy ? "Проверяем…" : labels[action]}
            </button>
            <button type="button" className={secondary} onClick={() => reset()}>Отмена</button>
          </div>
        </fieldset>
      </form> : status.enabled ? <>
        <p>Включён. Осталось резервных кодов — {status.remaining}.</p>
        {status.recovery && <p className="rounded-xl bg-muted p-3">Вход по резервному коду. Если телефон потерян, в течение пяти минут отключите защиту и настройте её на новом устройстве.</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondary} onClick={() => reset("regenerate")}>{labels.regenerate}</button>
          <button type="button" className="min-h-11 px-2 text-destructive" onClick={() => reset("disable")}>{labels.disable}</button>
        </div>
      </> : <>
        {status.admin && <p className="rounded-xl bg-primary/10 p-3 font-medium">Рекомендуем включить защиту для аккаунта администратора.</p>}
        <p>После пароля понадобится одноразовый код из приложения-аутентификатора. Оно работает и без интернета.</p>
        <button type="button" className={primary} onClick={() => reset("start")}>{labels.start}</button>
      </>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}
