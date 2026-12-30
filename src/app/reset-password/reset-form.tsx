"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import { ArrowLeft, KeyRound, Loader2, Mail } from "lucide-react";
import { PasswordField } from "@/components/auth/password-field";
import { validatePasswordPolicy } from "@/lib/password-policy";

const subscribe = () => () => {};
const ready = () => true;
const waiting = () => false;
const label = "mb-1.5 block text-sm font-medium";
const action = "flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-3 font-semibold text-primary-foreground hover:bg-primary/90 motion-safe:transition-colors disabled:cursor-wait disabled:opacity-70";
const hint = "От 8 символов, хотя бы одна латинская буква и цифра.";

type Issue = { field?: "email" | "password" | "repeat"; message: string; expired?: boolean };

export function ResetForm({ token, loginHref }: { token: string; loginHref: string }) {
  // Никакой отправки данных формы с паролем до подключения обработчиков.
  const hydrated = useSyncExternalStore(subscribe, ready, waiting);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [issue, setIssue] = useState<Issue | null>(null);
  const back = <a href={loginHref} className="mt-4 flex min-h-11 items-center justify-center gap-2 text-sm text-muted-foreground hover:text-foreground">
    <ArrowLeft aria-hidden className="size-4" /> Вернуться ко входу
  </a>;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!hydrated || pending || issue?.expired) return;
    const invalid = (field: Issue["field"], message: string) => {
      setIssue({ field, message });
      document.getElementById(`reset-${field}`)?.focus();
    };
    if (!token && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return invalid("email", "Проверьте адрес электронной почты.");
    if (token && validatePasswordPolicy(password)) return invalid("password", hint);
    if (token && password !== repeat) return invalid("repeat", "Пароли не совпадают. Повторите новый пароль.");
    setIssue(null);
    setPending(true);
    try {
      const response = await fetch(token ? "/api/auth/reset-password" : "/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(token ? { token, password } : { email: email.trim() }),
      });
      const result = await response.json().catch(() => null);
      if (response.ok && result?.ok === true) {
        setDone(true);
        setPassword("");
        setRepeat("");
      } else if (token && response.status === 400 && result?.error?.startsWith?.("Ссылка")) {
        setIssue({ expired: true, message: "Срок ссылки истёк или её уже использовали. Запросите новое письмо." });
      } else if (response.status === 429) {
        setIssue({ message: "Слишком много попыток. Подождите и попробуйте ещё раз." });
      } else {
        setIssue({ message: "Сервис временно недоступен. Попробуйте ещё раз через минуту." });
      }
    } catch {
      setIssue({ message: "Не удалось связаться с сервером. Проверьте подключение и повторите попытку." });
    } finally {
      setPending(false);
    }
  };

  if (done) return (
    <div role="status" className="space-y-4">
      <h1 className="text-2xl font-bold tracking-tight">{token ? "Пароль изменён" : "Проверьте почту"}</h1>
      {token ? (
        <>
          <p className="text-sm leading-relaxed text-muted-foreground">На всех устройствах нужно будет войти заново.</p>
          <a href={loginHref} className={action}>Войти с новым паролем</a>
        </>
      ) : (
        <>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Если аккаунт с адресом <strong className="break-all text-foreground">{email.trim()}</strong> существует, мы отправили на него ссылку. Она действует 60 минут.
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground">Если письма нет, проверьте папку «Спам» и адрес почты.</p>
          <button type="button" onClick={() => setDone(false)} className="min-h-11 w-full rounded-xl border text-sm font-medium hover:bg-accent">
            Изменить адрес или отправить ещё раз
          </button>
          {back}
        </>
      )}
    </div>
  );

  const fieldError = (field: Issue["field"]) => issue?.field === field && (
    <p id="reset-error" role="alert" className="mt-1.5 text-sm text-red-700 dark:text-red-400">{issue?.message}</p>
  );
  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">{token ? "Новый пароль" : "Забыли пароль?"}</h1>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        {token ? "Придумайте новый пароль для входа в TripTrek." : "Укажите почту, с которой вы регистрировались. Пришлём ссылку для смены пароля."}
      </p>
      {issue?.expired ? (
        <div className="mt-6 space-y-4">
          <p role="alert" className="text-sm">{issue.message}</p>
          <a href="/reset-password" className={action}>Запросить новую ссылку</a>
        </div>
      ) : (
        <form className="mt-6" method="post" onSubmit={submit} noValidate aria-busy={pending}>
          <noscript>Для восстановления доступа включите JavaScript в браузере.</noscript>
          <fieldset disabled={!hydrated || pending} className="min-w-0 space-y-4">
            {token ? (
              <>
                <div>
                  <label htmlFor="reset-password" className={label}>Новый пароль</label>
                  <PasswordField id="reset-password" name="password" autoComplete="new-password" value={password}
                    describedBy={issue?.field === "password" ? "reset-error" : "reset-hint"}
                    status={issue?.field === "password" ? false : password && !validatePasswordPolicy(password) ? true : undefined}
                    onChange={(v) => { setPassword(v); setIssue(null); }} />
                  {issue?.field === "password" ? fieldError("password") : <p id="reset-hint" className="mt-1.5 text-sm text-muted-foreground">{hint}</p>}
                </div>
                <div>
                  <label htmlFor="reset-repeat" className={label}>Повторите пароль</label>
                  <PasswordField id="reset-repeat" name="repeat" autoComplete="new-password" value={repeat}
                    describedBy={issue?.field === "repeat" ? "reset-error" : undefined}
                    status={issue?.field === "repeat" ? false : repeat && repeat === password ? true : undefined}
                    onChange={(v) => { setRepeat(v); setIssue(null); }} />
                  {fieldError("repeat")}
                </div>
              </>
            ) : (
              <div>
                <label htmlFor="reset-email" className={label}>Email аккаунта</label>
                <input id="reset-email" name="email" type="email" inputMode="email" autoComplete="username"
                  placeholder="name@example.com" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  value={email} onChange={(e) => { setEmail(e.target.value); setIssue(null); }}
                  aria-invalid={issue?.field === "email" || undefined}
                  aria-describedby={issue?.field === "email" ? "reset-error" : undefined}
                  className="w-full rounded-xl border border-input bg-background px-3 py-2.5 text-base input-mobile aria-invalid:border-destructive" />
                {fieldError("email")}
              </div>
            )}
            <button type="submit" disabled={!hydrated || pending} className={action}>
              {pending ? <Loader2 className="size-4 motion-safe:animate-spin" /> : token ? <KeyRound className="size-4" /> : <Mail className="size-4" />}
              {token ? pending ? "Сохраняем…" : "Сохранить пароль" : pending ? "Отправляем…" : "Отправить ссылку"}
            </button>
          </fieldset>
          {issue && !issue.field && fieldError(undefined)}
        </form>
      )}
      {back}
    </>
  );
}
