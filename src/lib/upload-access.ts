import { isAvatarUploadUrl } from "./avatar-presets";

/** Только канонические адреса из хранилища. Разные типы файлов имеют разные правила доступа. */
export function uploadKind(url: unknown) {
  if (isAvatarUploadUrl(url)) return "avatar";
  if (typeof url !== "string" || url.length > 255) return null;
  if (/^\/uploads\/feedback\/feedback-[a-zA-Z0-9_-]+\.jpg$/.test(url)) return "feedback";
  if (/^\/uploads\/food-[a-zA-Z0-9_-]+\.jpg$/.test(url)) return "food";
  if (/^\/uploads\/(?!food-)[a-zA-Z0-9_-]+\.(?:jpe?g|png|webp|gif|heic|heif)$/i.test(url)) return "photo";
  return null;
}
