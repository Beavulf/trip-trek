"use client";

import { useEffect, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { ChevronDown, Loader2, LogIn, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { PasswordField } from "@/components/auth/password-field";
import { GuestContactSheet } from "@/components/auth/guest-contact-sheet";
import { contactLink } from "@/app/landing/showcase";
import { AVATAR_COLORS, AVATAR_EMOJIS } from "@/lib/avatar-presets";
import { validateAuthForm, type AuthFormInput, type AuthIssue } from "@/lib/auth-form";
import { reachGoal } from "@/lib/metrika";
import { validatePasswordPolicy } from "@/lib/password-policy";
import { cn } from "@/lib/utils";
import { submitAuth } from "./submit-auth";

// Даже при медленной загрузке JS браузер не должен отправить пароль
// обычной GET-формой. Доступ к полям открываем вместе с обработчиком submit.
const subscribe = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

// Поля не мельче 16px, иначе Safari увеличивает страницу при фокусе.
const inputCls = "w-full rounded-xl border border-input bg-background px-3 py-2.5 text-base input-mobile aria-invalid:border-destructive";
const labelCls = "mb-1.5 block text-sm font-medium";
const errorCls = "mt-1.5 text-sm text-red-700 dark:text-red-400";

export interface LoginFormProps {
  android?: ReactNode;
  registrationEnabled: boolean;
  /** null — режим прочитать не удалось (БД не ответила), код можно ввести по желанию. */
  inviteRequired: boolean | null;
  contactTelegram: string | null;
  initialMode: AuthFormInput["mode"];
  inviteCode: string;
  callbackUrl: string;
}

// При сворачивании поля сразу исключаются из навигации и автозаполнения.
function Disclosure({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div inert={!open} className={cn(
      "grid motion-safe:transition-[grid-template-rows] motion-safe:duration-200 motion-safe:ease-out",
      open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
    )}>
      <div className="min-h-0 overflow-clip">
        <fieldset disabled={!open} className="min-w-0 px-1 -mx-1">
          {children}
        </fieldset>
      </div>
    </div>
  );
}

export function LoginForm({ registrationEnabled, inviteRequired, contactTelegram, initialMode, inviteCode, callbackUrl, android }: LoginFormProps) {
  const ready = useSyncExternalStore(subscribe, clientReady, serverReady);
  const [mode, setMode] = useState(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [totpCode, setTotpCode] = useState("");
  const [name, setName] = useState("");
  const [invite, setInvite] = useState(inviteCode);
  const [emoji, setEmoji] = useState<string | null>(null);
  const [color, setColor] = useState<string | null>(null);
  const [avatarOpen, setAvatarOpen] = useState(false);
  const [serverWantsInvite, setServerWantsInvite] = useState(false);
  const [error, setError] = useState<AuthIssue | null>(null);
  const [loading, setLoading] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const registering = mode === "register";
  const closed = registering && !registrationEnabled;
  const codeRequired = serverWantsInvite || inviteRequired;
  const contact = contactLink(contactTelegram);
  const passwordProblem = password ? validatePasswordPolicy(password) : null;
  const joiningTrip = callbackUrl.startsWith("/join?");
  const joiningGroup = callbackUrl.startsWith("/split/join?");

  // Если администратор потребовал код уже после открытия страницы, поле появится после рендера.
  useEffect(() => {
    if (error?.field) document.getElementById(`auth-${error.field}`)?.focus();
    else if (challenge) document.getElementById("auth-totp")?.focus();
  }, [error, challenge, recovery]);

  const edit = (field: AuthIssue["field"], set: (v: string) => void) => (v: string) => {
    set(v);
    if (!error?.field || error.field === field) setError(null);
  };
  const fieldError = (field: AuthIssue["field"]) => error?.field === field && (
    <p id="auth-error" role="alert" className={errorCls}>{error?.message}</p>
  );
  const fieldAttrs = (field: AuthIssue["field"]) => ({
    "aria-invalid": error?.field === field || undefined,
    "aria-describedby": error?.field === field ? "auth-error" : undefined,
  });

  const switchMode = (next: AuthFormInput["mode"]) => {
    setChallenge(false);
    setTotpCode("");
    setRecovery(false);
    setError(null);
    if (mode === next) return;
    setMode(next);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || loading || closed) return;
    const input = { mode, name, email, password, invite, inviteRequired: codeRequired, emoji, color };
    const problem = validateAuthForm(input);
    setError(problem);
    if (problem) return;

    setLoading(true);
    const failure = await submitAuth({ ...input, totpCode: challenge ? totpCode.trim() : undefined });
    if (failure) {
      if (failure.issue.field === "invite") setServerWantsInvite(true);
      setMode(failure.mode);
      if (failure.requiresTotp) {
        setChallenge(true);
        setTotpCode("");
      }
      setError(failure.requiresTotp && !challenge ? null : failure.issue);
      setLoading(false);
      return;
    }

    // До ухода со страницы форма остаётся заблокированной, в том числе пока отвечает Метрика.
    toast.success(registering ? "Добро пожаловать!" : "С возвращением!");
    const proceed = () => window.location.replace(callbackUrl);
    if (registering) reachGoal("signup", proceed);
    else proceed();
  };

  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">
        {joiningTrip ? "Приглашение в поездку" : joiningGroup ? "Приглашение в группу" : "Ваш аккаунт"}
      </h1>
      {(joiningTrip || joiningGroup) && (
        <p className="mt-2 text-sm text-muted-foreground">
          {joiningTrip
            ? "После входа вы присоединитесь к поездке. Вводить код поездки ещё раз не нужно."
            : "После входа мы вернём вас к приглашению в «Сочтёмся»."}
        </p>
      )}

      <div role="group" aria-label="Действие с аккаунтом" className="relative my-4 grid grid-cols-2 rounded-2xl bg-muted p-1">
        <div aria-hidden className={cn(
          "absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-xl bg-card shadow-sm motion-safe:transition-transform motion-safe:duration-200",
          registering && "translate-x-full"
        )} />
        {(["login", "register"] as const).map((next) => (
          <button
            key={next}
            type="button"
            aria-pressed={mode === next}
            disabled={!ready || loading}
            onClick={() => switchMode(next)}
            className="relative min-h-11 rounded-xl text-sm font-medium text-muted-foreground aria-pressed:text-foreground motion-safe:transition-colors"
          >
            {next === "login" ? "Вход" : "Регистрация"}
          </button>
        ))}
      </div>

      {closed ? (
        <div role="status" className="space-y-2 py-2">
          <p className="font-medium">Регистрация сейчас закрыта</p>
          <p className="text-sm text-muted-foreground">Если у вас уже есть аккаунт, войдите в него.</p>
          <button type="button" onClick={() => switchMode("login")} className="min-h-11 text-sm font-medium text-primary hover:underline">
            Перейти ко входу
          </button>
        </div>
      ) : (
        <form method="post" onSubmit={submit} noValidate aria-busy={!ready || loading}>
          <noscript>Для входа и регистрации включите JavaScript в браузере.</noscript>
          <fieldset disabled={!ready || loading} className="min-w-0">
            <Disclosure open={registering}>
              <div className="mb-4">
                <label htmlFor="auth-name" className={labelCls}>Имя</label>
                <input
                  id="auth-name" name="name" type="text" value={name}
                  onChange={(e) => edit("name", setName)(e.target.value)}
                  placeholder="Как вас увидят друзья" autoComplete="name" autoCapitalize="words"
                  className={inputCls} {...fieldAttrs("name")}
                />
                {fieldError("name")}
              </div>

              {codeRequired !== false && (
                <div className="mb-4">
                  <label htmlFor="auth-invite" className={labelCls}>
                    Код регистрации{codeRequired === null && " (если есть)"}
                  </label>
                  <input
                    id="auth-invite" name="invite" type="text" value={invite}
                    onChange={(e) => edit("invite", setInvite)(e.target.value)}
                    placeholder="Из приглашения в TripTrek" autoComplete="off"
                    autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                    className={`${inputCls} uppercase`}
                    aria-invalid={error?.field === "invite" || undefined}
                    aria-describedby={error?.field === "invite" ? "auth-error auth-invite-hint" : "auth-invite-hint"}
                  />
                  {fieldError("invite")}
                  <p id="auth-invite-hint" className="mt-1.5 text-xs text-muted-foreground">
                    {joiningTrip || joiningGroup
                      ? "Для регистрации нужен отдельный код доступа к TripTrek. Его можно попросить у того, кто вас пригласил."
                      : "Код можно найти в описании видео или получить у того, кто вас пригласил."}
                  </p>
                </div>
              )}
            </Disclosure>

            <Disclosure open={!challenge}>
            <div className="mb-4">
              <label htmlFor="auth-email" className={labelCls}>Email</label>
              <input
                id="auth-email" name="email" type="email" value={email}
                onChange={(e) => edit("email", setEmail)(e.target.value)}
                placeholder="name@example.com" autoComplete="username" inputMode="email"
                autoCapitalize="none" autoCorrect="off" spellCheck={false}
                className={inputCls} {...fieldAttrs("email")}
              />
              {fieldError("email")}
            </div>

            <div className="mb-4 relative">
              <label htmlFor="auth-password" className="block text-sm font-medium mb-1.5">Пароль</label>
              <PasswordField
                id="auth-password" name="password" value={password}
                onChange={edit("password", setPassword)}
                autoComplete={registering ? "new-password" : "current-password"}
                status={error?.field === "password" ? false : registering && password ? !passwordProblem : undefined}
                describedBy={error?.field === "password" ? "auth-error" : registering ? "auth-password-hint" : undefined}
              />
              {!registering && (
                <a href={callbackUrl === "/" ? "/reset-password" : `/reset-password?callbackUrl=${encodeURIComponent(callbackUrl)}`} className="absolute right-0 -top-3 pt-3 pb-1.5 text-sm text-primary hover:underline">Забыли пароль?</a>
              )}
              {fieldError("password")}
              {registering && error?.field !== "password" && (
                <p id="auth-password-hint" className="mt-1.5 text-xs text-muted-foreground">
                  От 8 символов, латинская буква и цифра
                  {password && !passwordProblem && <span className="sr-only">. Пароль подходит.</span>}
                </p>
              )}
            </div>

            </Disclosure>
            {challenge && (
              <div className="mb-4">
                <h2 className="font-semibold">Подтвердите вход</h2>
                <p className="mt-1 mb-3 break-words text-sm text-muted-foreground">{email}</p>
                <label htmlFor="auth-totp" className={labelCls}>
                  {recovery ? "Резервный код" : "Шесть цифр из приложения-аутентификатора"}
                </label>
                <input id="auth-totp" value={totpCode} className={inputCls}
                  type={recovery ? "password" : "text"} inputMode={recovery ? "text" : "numeric"}
                  autoComplete="one-time-code" maxLength={40} autoCapitalize="none" spellCheck={false}
                  onChange={e => { setTotpCode(e.target.value); setError(null); }} />
                <p className="mt-2 text-xs text-muted-foreground">
                  {recovery ? "Каждый резервный код можно использовать один раз." : "Если только что использовали код, дождитесь следующего."}
                </p>
                <div className="flex flex-wrap justify-between gap-x-3 text-sm">
                  <button type="button" className="min-h-11 text-primary" onClick={() => {
                    setRecovery(!recovery); setTotpCode(""); setError(null);
                  }}>{recovery ? "Код из приложения" : "Ввести резервный код"}</button>
                  <button type="button" className="min-h-11" onClick={() => switchMode("login")}>Изменить логин</button>
                </div>
              </div>
            )}
            {registering && (
              <div className="mb-4">
                <button
                  type="button" aria-expanded={avatarOpen}
                  onClick={() => setAvatarOpen((v) => !v)}
                  className="flex min-h-11 w-full items-center gap-3 rounded-xl text-left"
                >
                  <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl text-xl" style={{ background: color ?? "#94a3b8" }}>
                    {emoji ?? "🎲"}
                  </span>
                  <span className="flex-1 text-sm font-medium">
                    Значок профиля
                    <span className="block text-xs font-normal text-muted-foreground">
                      {emoji || color ? "Можно изменить позже" : "Случайный, можно выбрать свой"}
                    </span>
                  </span>
                  <ChevronDown aria-hidden className={cn("size-4 motion-safe:transition-transform", avatarOpen && "rotate-180")} />
                </button>
                <Disclosure open={avatarOpen}>
                  <div className="grid grid-cols-6 gap-1 py-3">
                    {AVATAR_EMOJIS.map((e) => (
                      <button
                        key={e} type="button" aria-label={`Значок ${e}`} aria-pressed={emoji === e}
                        onClick={() => setEmoji(e)}
                        className="min-h-10 rounded-xl text-xl hover:bg-muted aria-pressed:bg-primary/15 aria-pressed:ring-inset aria-pressed:ring-2 aria-pressed:ring-primary"
                      >
                        {e}
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-8 pb-1">
                    {AVATAR_COLORS.map((c, i) => (
                      <button
                        key={c} type="button" aria-label={`Цвет ${i + 1}`} aria-pressed={color === c}
                        onClick={() => setColor(c)}
                        className="grid min-h-10 place-items-center rounded-lg hover:bg-muted"
                      >
                        <span className={cn("size-6 rounded-full", color === c && "ring-2 ring-offset-2 ring-foreground")} style={{ background: c }} />
                      </button>
                    ))}
                  </div>
                </Disclosure>
              </div>
            )}

            <button type="submit" disabled={!ready || loading || (challenge && !totpCode.trim())} className="disabled:cursor-wait disabled:opacity-70 flex w-full min-h-12 items-center justify-center gap-2 rounded-xl bg-primary px-3 py-3 font-semibold text-primary-foreground hover:bg-primary/90 motion-safe:transition-colors">
              {loading ? <Loader2 className="size-4 motion-safe:animate-spin" /> : registering ? <UserPlus className="size-4" /> : <LogIn className="size-4" />}
              {loading ? (registering ? "Создаём аккаунт…" : "Входим…") : registering ? "Создать аккаунт" : "Войти"}
            </button>
          </fieldset>

          {error && !error.field && <p role="alert" className={errorCls}>{error.message}</p>}
          {registering && (
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              Создавая аккаунт, вы принимаете{" "}
              <a href="/privacy" target="_blank" rel="noreferrer" className="text-primary hover:underline">
                условия и политику конфиденциальности
              </a>
            </p>
          )}
        </form>
      )}

      {android}
      <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 border-t border-border pt-1 text-sm text-muted-foreground">
        <button type="button" onClick={() => setHelpOpen(true)} className="min-h-11 text-primary hover:underline">Написать в поддержку</button>
        {contact && (
          <a href={contact.href} target="_blank" rel="noreferrer" className="break-all py-3 hover:underline">
            Telegram · {contact.label}
          </a>
        )}
      </div>
      {helpOpen && <GuestContactSheet open onOpenChange={setHelpOpen} initialEmail={email} />}

      {process.env.NODE_ENV !== "production" && (
        <div className="mt-3 border-t border-border pt-3">
          <p className="text-xs text-muted-foreground text-center mb-2">Демо-аккаунты</p>
          <div className="grid grid-cols-3 gap-1.5">
            {[
              { name: "Ты", email: "you@triptrek.com", emoji: "🦊" },
              { name: "Лёха", email: "leha@triptrek.com", emoji: "🐻" },
              { name: "Дэн", email: "den@triptrek.com", emoji: "🐼" },
            ].map((acc) => (
              <button
                key={acc.email} type="button" disabled={loading}
                onClick={() => {
                  setEmail(acc.email);
                  setPassword("1234");
                  switchMode("login");
                  setError(null);
                }}
                className="min-h-11 rounded-xl bg-muted p-2 text-sm hover:bg-accent"
              >
                <span aria-hidden>{acc.emoji}</span> {acc.name}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
