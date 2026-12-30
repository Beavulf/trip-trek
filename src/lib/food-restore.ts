import { createHmac } from "node:crypto";
import jwt from "jsonwebtoken";
import { uploadKind } from "./upload-access";

// Удаление и «Вернуть» — разные запросы. Разрешение только на удалённое изображение,
// в той же поездке и для того же редактора. Ключ отделён от ключа входа.
const key = (secret: string) => createHmac("sha256", secret).update("triptrek/food-restore/v1").digest();

export function foodRestoreToken(secret: string, userId: string, tripId: string, imageUrl: string | null) {
  if (uploadKind(imageUrl) !== "food") return undefined;
  return jwt.sign({ imageUrl }, key(secret), { subject: userId, audience: tripId, expiresIn: 60 });
}

export function readFoodRestore(secret: string, userId: string, tripId: string, token: unknown) {
  if (typeof token !== "string" || token.length > 1024) return null;
  try {
    const data = jwt.verify(token, key(secret), { algorithms: ["HS256"], subject: userId, audience: tripId });
    if (typeof data === "object" && uploadKind(data.imageUrl) === "food") return data.imageUrl as string;
  } catch {
    // Просроченное или чужое разрешение.
  }
  return null;
}
