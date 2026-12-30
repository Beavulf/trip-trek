export interface TripPreview {
  title: string;
  destination: string;
  coverColor: string;
  coverEmoji: string;
  startDate: string;
  totalDays: number;
  members: { displayName: string; emoji: string; color: string }[];
}

export function validCodeLength(code: string): boolean {
  return code.length >= 3 && code.length <= 64;
}

// И ссылка, и вступление работают с кодом из ответа поиска, не с редактируемым полем.
export function invitationFor(code: string, trip: TripPreview) {
  const query = `code=${encodeURIComponent(code)}`;
  const callback = encodeURIComponent(`/join?${query}&join=1`);
  return {
    code,
    trip,
    joinUrl: `/api/trips/join?${query}`,
    loginUrl: `/login?callbackUrl=${callback}&mode=login`,
    registerUrl: `/login?callbackUrl=${callback}&mode=register`,
  };
}

export function joinError(status: number, message?: unknown): string {
  if (status === 404) return "Поездка не найдена. Проверьте код или попросите новую ссылку.";
  if (status === 400) return "Проверьте код поездки в приглашении.";
  if (status === 429) return "Слишком много попыток. Попробуйте через минуту.";
  if (status === 403 && typeof message === "string" && message) return message;
  return "Не удалось связаться с сервером. Проверьте интернет и повторите попытку.";
}

export async function lookupTrip(code: string, signal: AbortSignal) {
  const res = await fetch(`/api/trips/join?code=${encodeURIComponent(code)}`, { signal }).catch(() => null);
  if (!res) throw new Error(joinError(0));
  if (!res.ok) throw new Error(joinError(res.status));
  const trip = await res.json().catch(() => null) as TripPreview | null;
  if (!trip?.title || !Array.isArray(trip.members)) throw new Error(joinError(500));
  return invitationFor(code, trip);
}
