import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getPublicShowcase } from "@/lib/app-config";
import { LANDING_SEEN_COOKIE, landingRedirectTarget, sanitizeInviteParam } from "@/app/landing/showcase";
import { safeCallback } from "@/lib/safe-callback";
import { EntryShell } from "./entry-shell";
import { AndroidDownload } from "@/components/android-download";
import { LoginForm, type LoginFormProps } from "./login-form";

// Режим регистрации (закрыта ли, нужен ли инвайт-код) и контакт читаем на сервере и отдаём форме
// пропсами: раньше форма ходила за ними отдельным запросом, и при слабой связи поля кода не было вовсе.
// Сегмент динамический (см. layout.tsx), так что настройки из админки действуют без пересборки.
export const dynamic = "force-dynamic";

async function loadOptions(): Promise<Pick<LoginFormProps, "registrationEnabled" | "inviteRequired" | "contactTelegram">> {
  try {
    const s = await getPublicShowcase();
    return { registrationEnabled: s.registrationEnabled, inviteRequired: s.inviteRequired, contactTelegram: s.contactTelegram };
  } catch {
    // БД не ответила: форму всё равно показываем. Поле кода — как необязательное,
    // а если сервер на регистрации потребует код, форма покажет его сама
    return { registrationEnabled: true, inviteRequired: null, contactTelegram: null };
  }
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // Временный режим «первый визит → лендинг» (LANDING_REDIRECT в .env: 1 или ссылка /landing?code=…; убрали — форма входа как раньше).
  // redirect() кидает исключение, поэтому стоит вне try/catch, до любой работы с БД
  const [jar, params] = await Promise.all([cookies(), searchParams]);
  const target = landingRedirectTarget({
    setting: process.env.LANDING_REDIRECT,
    hasSession: jar.has("next-auth.session-token") || jar.has("__Secure-next-auth.session-token"),
    seen: jar.has(LANDING_SEEN_COOKIE),
    params,
  });
  if (target) redirect(target);

  const options = await loadOptions();
  const inviteCode = sanitizeInviteParam(params.code) ?? "";
  const mode = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const callbackUrl = safeCallback(Array.isArray(params.callbackUrl) ? params.callbackUrl[0] : params.callbackUrl);
  const initialMode = mode === "register" || (mode !== "login" && inviteCode) ? "register" : "login";
  return (
    <EntryShell>
      {params.push === "check" && (
        <p role="status" className="mb-3 rounded-xl border border-border p-3 text-sm">
          Вы вышли из аккаунта. Не удалось подтвердить отключение уведомлений. На общем устройстве запретите их для TripTrek в настройках браузера.
        </p>
      )}
      <LoginForm
        key={JSON.stringify([initialMode, inviteCode, callbackUrl])}
        {...options}
        android={<AndroidDownload placement="login" />}
        initialMode={initialMode}
        inviteCode={inviteCode}
        callbackUrl={callbackUrl}
      />
    </EntryShell>
  );
}
