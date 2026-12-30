import { isInviteError, serverErrorText, type AuthFormInput, type AuthIssue } from "@/lib/auth-form";
import { AVATAR_COLORS, AVATAR_EMOJIS, pickRandom } from "@/lib/avatar-presets";

type Submission = AuthFormInput & { color: string | null; emoji: string | null };
type Failure = { mode: AuthFormInput["mode"]; issue: AuthIssue };

async function post(path: string, body: object): Promise<string | null> {
  try {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return null;
    return serverErrorText(res.status, await res.json().catch(() => null));
  } catch {
    return "Нет связи с сервером. Проверьте подключение к интернету.";
  }
}

// После успешной регистрации повторяем только вход, даже если сеть пропала между запросами.
export async function submitAuth(input: Submission): Promise<Failure | null> {
  const credentials = { email: input.email.trim(), password: input.password };
  if (input.mode === "register") {
    const message = await post("/api/auth/register", {
      ...credentials,
      name: input.name.trim(),
      emoji: input.emoji ?? pickRandom(AVATAR_EMOJIS),
      color: input.color ?? pickRandom(AVATAR_COLORS),
      inviteCode: input.invite.trim() || undefined,
    });
    if (message) {
      return { mode: "register", issue: { message, field: isInviteError(message) ? "invite" : undefined } };
    }
  }
  const message = await post("/api/auth/custom-login", credentials);
  if (!message) return null;
  return {
    mode: "login",
    issue: {
      message: input.mode === "register"
        ? `Аккаунт создан. ${message} Для продолжения нажмите «Войти».`
        : message,
    },
  };
}
