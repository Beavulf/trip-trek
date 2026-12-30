import { validatePasswordPolicy } from "@/lib/password-policy";

// Привязываем ошибку к полю, чтобы не искать его выше по экрану на телефоне.

export interface AuthFormInput {
  mode: "login" | "register";
  name: string;
  email: string;
  password: string;
  invite: string;
  /** Нужен ли инвайт-код; null — режим неизвестен (БД не ответила), код тогда не требуем на клиенте */
  inviteRequired: boolean | null;
}

// Не строгая проверка адреса, а защита от опечаток вроде «имя@» — окончательно решает сервер
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface AuthIssue {
  field?: "name" | "email" | "password" | "invite";
  message: string;
}

/** Первая ошибка формы или null, если можно отправлять. */
export function validateAuthForm(f: AuthFormInput): AuthIssue | null {
  const email = f.email.trim();
  if (f.mode === "register" && !f.name.trim()) return { field: "name", message: "Введите имя" };
  if (f.mode === "register" && f.name.trim().length > 80) {
    return { field: "name", message: "Сократите имя до 80 символов" };
  }
  if (f.mode === "register" && f.inviteRequired === true && !f.invite.trim()) {
    return { field: "invite", message: "Введите код регистрации из приглашения в TripTrek" };
  }
  if (!email) return { field: "email", message: "Введите email" };
  if (!EMAIL_RE.test(email)) return { field: "email", message: "Проверьте адрес электронной почты" };
  if (!f.password) return { field: "password", message: "Введите пароль" };
  if (f.mode === "register" && validatePasswordPolicy(f.password)) {
    return { field: "password", message: "Нужно хотя бы 8 символов, включая латинскую букву и цифру" };
  }
  return null;
}

/** Ответ сервера → текст ошибки: тело не JSON (502 от прокси, обрыв) не должно ронять форму. */
export function serverErrorText(status: number, body: unknown): string {
  const msg = (body as { error?: unknown } | null)?.error;
  if (typeof msg === "string" && msg) return msg;
  if (status === 429) return "Слишком много попыток. Подождите немного и повторите.";
  if (status >= 500) return "Сервер временно недоступен. Повторите через минуту.";
  return `Не получилось (ошибка ${status}). Повторите попытку.`;
}

/** Сервер отказал из-за кода — значит, поле кода нужно показать, даже если режим не успел загрузиться. */
export function isInviteError(message: string): boolean {
  return /инвайт-код|код недействителен/i.test(message);
}
