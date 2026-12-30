import { readFile } from "node:fs/promises";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { uploadKind } from "@/lib/upload-access";
import { uploadPath } from "@/lib/storage";
import { activeShareWhere, PUBLIC_PHOTO_WHERE } from "@/lib/public-share";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const missing = () => new Response(null, { status: 404, headers });

// Оригинал и миниатюра открываются только по живой ссылке. Редирект на /uploads
// раскрыл бы постоянный адрес и оставил снимок доступным после отзыва.
export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string; photoId: string }> }) {
  const { token, photoId } = await ctx.params;
  const photo = await db.photo.findFirst({
    where: { id: photoId, trip: activeShareWhere(token), ...PUBLIC_PHOTO_WHERE },
    select: { url: true, thumbUrl: true },
  });
  if (!photo) return missing();
  const url = req.nextUrl.searchParams.get("thumb") === "1" ? photo.thumbUrl || photo.url : photo.url;
  if (uploadKind(url) !== "photo") return missing();
  const ext = /^\/uploads\/[\w.-]+\.(jpe?g|png|webp|gif)$/i.exec(url)?.[1]?.toLowerCase();
  if (!ext) return missing();
  try {
    const bytes = await readFile(uploadPath(url));
    return new Response(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), {
      headers: { ...headers, "Content-Type": `image/${ext === "jpg" ? "jpeg" : ext}` },
    });
  } catch {
    return missing();
  }
}
