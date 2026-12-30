import type { IncomingMessage, ServerResponse } from "node:http";
import { open, realpath } from "node:fs/promises";
import path from "node:path";
import { db } from "../src/lib/db";
import { getUserFromIncomingMessage } from "../src/lib/api-auth";
import { UPLOADS_ROOT } from "../src/lib/storage/root";
import { uploadKind } from "../src/lib/upload-access";

const MIME: Record<string, string> = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
  ".webp": "image/webp", ".gif": "image/gif", ".heic": "image/heic", ".heif": "image/heif",
};

async function allowed(req: IncomingMessage, url: string) {
  const kind = uploadKind(url);
  if (!kind) return false;
  const user = await getUserFromIncomingMessage(req);
  if (!user) return false;
  const userId = user.id;
  const select = { id: true };
  const trip = { members: { some: { userId } } };
  switch (kind) {
    case "photo":
      return db.photo.findFirst({ where: { trip, OR: [{ url }, { thumbUrl: url }] }, select });
    case "food":
      return db.foodItem.findFirst({ where: { trip, imageUrl: url }, select });
    case "avatar":
      // Фото профиля показывается также в группах «Сочтёмся» и в админке.
      return db.user.findFirst({ where: { avatarUrl: url }, select });
    case "feedback": {
      const admin = await db.user.findFirst({ where: { id: userId, role: "admin" }, select });
      return db.feedback.findFirst({ where: { screenshotUrl: url, ...(!admin && { userId }) }, select });
    }
  }
}

function end(res: ServerResponse, status: number) {
  if (res.headersSent) return res.destroy();
  res.statusCode = status;
  res.end();
}

async function serve(req: IncomingMessage, res: ServerResponse, url: string) {
  // Чужой, удалённый и несуществующий файл выглядят одинаково. До проверки прав не трогаем диск.
  if (!(await allowed(req, url))) return end(res, 404);
  try {
    const root = await realpath(UPLOADS_ROOT());
    const file = path.join(root, url.slice("/uploads/".length));
    if (await realpath(file) !== file) return end(res, 404);
    const handle = await open(file, "r");
    let streaming = false;
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) return end(res, 404);
      res.setHeader("Content-Type", MIME[path.extname(file).toLowerCase()]);
      res.setHeader("Content-Length", String(stat.size));
      if (req.method === "HEAD" || res.destroyed) return res.end();
      const stream = handle.createReadStream();
      streaming = true;
      stream.on("error", () => res.destroy());
      res.on("close", () => stream.destroy());
      stream.pipe(res);
    } finally {
      if (!streaming) await handle.close();
    }
  } catch {
    end(res, 404);
  }
}

/** До Next: доступ по текущей сессии, гостям — только отдельный маршрут /p/<token>/image/… */
export function handleUploadsRequest(req: IncomingMessage, res: ServerResponse): boolean {
  const url = (req.url || "").split("?", 1)[0];
  if (!url.startsWith("/uploads/")) return false;
  res.setHeader("Cache-Control", "private, no-store, max-age=0");
  res.setHeader("Vary", "Cookie");
  res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "GET" && req.method !== "HEAD") end(res, 405);
  else void serve(req, res, url).catch(() => end(res, 503));
  return true;
}
