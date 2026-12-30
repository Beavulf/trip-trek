import { z } from "zod";
import { validLocation } from "./map-location";

const field = (length: number) => z.string().trim().max(length).refine(v => !v.includes("\0"));
const id = field(128).refine(Boolean);
const target = { tripId: id, id };
const create = z.strictObject({
  tripId: id,
  text: field(2000).optional(),
  url: field(2000).nullish(),
  comment: field(1000).nullish(),
});
const vote = z.strictObject({ ...target, voted: z.boolean() });
const plan = z.strictObject({
  ...target, dayId: id, lat: z.number(), lng: z.number(), address: field(300).nullish(),
}).refine(point => validLocation(point) && (point.lat !== 0 || point.lng !== 0));
const remove = z.strictObject(target);

// Ссылка остаётся у участников: не загружаем страницы и не переносим
// параметры ссылки в название места, доступное в публичной поездке.
function ideaUrl(value: string) {
  if (!/^https:\/\//i.test(value) || /[\s\\]/u.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.href.length > 2000) return null;
    return url;
  } catch { return null; }
}

export function newIdea(input: unknown) {
  const parsed = create.safeParse(input);
  if (!parsed.success) return { error: "Название — до 200 знаков, комментарий — до 1000, ссылка — до 2000." } as const;
  const { tripId, comment } = parsed.data;
  let text = parsed.data.text ?? "";
  let link = parsed.data.url || "";
  if (/^https:\/\//i.test(text) && (!link || link === text)) {
    link = text;
    text = "";
  }
  const url = link ? ideaUrl(link) : null;
  if (link && !url) return { error: "Укажите полную ссылку https:// без логина и пароля." } as const;
  if (/\w+:\/\//i.test(text) || /^(javascript|data|mailto|file):/i.test(text)) {
    return { error: "Укажите ссылку в отдельном поле, а в названии оставьте только текст." } as const;
  }
  text = text.normalize("NFC").replace(/\s+/gu, " ") || url?.hostname || "";
  if (!text || text.length > 200) return { error: "Добавьте название до 200 знаков или ссылку." } as const;
  const key = url ? "url:" + url.href : "text:" + text.toLowerCase();
  return { kind: "add", tripId, text, url: url?.href ?? null, comment: comment || null, key } as const;
}

export function changeIdea(input: unknown) {
  const result = vote.safeParse(input);
  if (result.success) return { kind: "vote", ...result.data } as const;
  const point = plan.safeParse(input);
  if (point.success) return { kind: "plan", ...point.data } as const;
  return { error: "Укажите голос или выберите день и точку на карте." } as const;
}

export function deleteIdea(input: unknown) {
  const result = remove.safeParse(input);
  return result.success
    ? { kind: "remove", ...result.data } as const
    : { error: "Выберите идею для удаления." } as const;
}

export function canDeleteIdea(role: string, userId: string, authorId: string | null) {
  return role === "owner" || (role === "member" && userId === authorId);
}
