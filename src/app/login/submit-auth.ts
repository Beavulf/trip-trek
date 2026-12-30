import { isInviteError, serverErrorText, type AuthFormInput, type AuthIssue } from "@/lib/auth-form";
import { AVATAR_COLORS, AVATAR_EMOJIS, pickRandom } from "@/lib/avatar-presets";

type Submission = AuthFormInput & { color: string | null; emoji: string | null; totpCode?: string };
type Failure = { mode: AuthFormInput["mode"]; issue: AuthIssue; requiresTotp?: boolean };

async function post(path: string, body: object) {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return null;
    const data = await res.json().catch(() => null);
    return { message: serverErrorText(res.status, data), requiresTotp: res.status === 401 && data?.requiresTotp === true };
  } catch {
    return { message: "Нет связи с сервером. Проверьте подключение к интернету.", requiresTotp: false };
  }
}

// После успешной регистрации повторяем только вход, даже если сеть пропала между запросами.
export async function submitAuth(input: Submission): Promise<Failure | null> {
  const credentials = { email: input.email.trim(), password: input.password };
  if (input.mode === "register") {
    const failure = await post("/api/auth/register", {
      ...credentials,
      name: input.name.trim(),
      emoji: input.emoji ?? pickRandom(AVATAR_EMOJIS),
      color: input.color ?? pickRandom(AVATAR_COLORS),
      inviteCode: input.invite.trim() || undefined,
    });
    if (failure) {
      const { message } = failure;
      return { mode: "register", issue: { message, field: isInviteError(message) ? "invite" : undefined } };
    }
  }
  const failure = await post("/api/auth/custom-login", {
    ...credentials, totpCode: input.mode === "login" ? input.totpCode : undefined,
  });
  if (!failure) return null;
  const { message, requiresTotp } = failure;
  return {
    mode: "login",
    requiresTotp,
    issue: {
      message: input.mode === "register"
        ? `Аккаунт создан. ${message} Для продолжения нажмите «Войти».`
        : message,
    },
  };
}
