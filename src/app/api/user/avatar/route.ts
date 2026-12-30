import { limitedForm } from "@/lib/limited-body";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/api-auth";
import { MAX_BYTES, put as storagePut, remove as storageRemove, StorageError } from "@/lib/storage";
import { userRateLimit } from "@/lib/rate-limit";
import { isAvatarUploadUrl } from "@/lib/avatar-presets";

// POST /api/user/avatar — загрузить фото профиля (только себе)
export async function POST(req: NextRequest) {
  try {
    const { user: authUser, response } = await requireUser(req);
    if (response) return response;
    const userId = authUser!.id;

    const limited = userRateLimit(req, userId, "avatar", 10, 60 * 60_000);
    if (limited) return limited;

    const { formData, error } = await limitedForm(req, MAX_BYTES.avatar);
    if (error) return error;
    const file = formData.get("file");

    if (!file || typeof file === "string") {
      return NextResponse.json({ error: "file required" }, { status: 400 });
    }

    // Размер известен из multipart до чтения в память — не буферизуем зря
    if (file.size > 5 * 1024 * 1024) {
      return NextResponse.json({ error: "Файл слишком большой (макс 5MB)" }, { status: 413 });
    }

    // Единая политика хранилища: magic bytes, лимит 5MB, sharp-обработка
    // (EXIF/GPS выпиливаются, 512×512 jpeg)
    let url: string;
    try {
      const res = await storagePut({ data: Buffer.from(await file.arrayBuffer()), kind: "avatar" });
      url = res.url;
    } catch (e) {
      if (e instanceof StorageError) {
        return NextResponse.json({ error: e.message }, { status: e.status });
      }
      throw e;
    }

    const prev = await db.user.findUnique({ where: { id: userId }, select: { avatarUrl: true } });
    await db.user.update({
      where: { id: userId },
      data: { avatarUrl: url },
    });

    // Старый файл аватара больше не нужен — но только если на него больше
    // НИКТО не ссылается: URL аватарки виден соучастникам по поездке, и «забрать»
    // чужой URL себе через PATCH /api/user с последующей загрузкой новой
    // аватарки удаляло бы чужой файл (аудит 2026-09-12)
    // isAvatarUploadUrl — второй рубеж: даже если в БД уже лежит «кривой» путь, удаляем только
    // файлы вида /uploads/avatars/avatar-<имя>.jpg, а не произвольный путь внутри /uploads
    if (prev?.avatarUrl && isAvatarUploadUrl(prev.avatarUrl)) {
      const [otherUser, otherPhoto] = await Promise.all([
        db.user.findFirst({ where: { avatarUrl: prev.avatarUrl, id: { not: userId } }, select: { id: true } }),
        db.photo.findFirst({ where: { url: prev.avatarUrl }, select: { id: true } }),
      ]);
      if (!otherUser && !otherPhoto) {
        try {
          await storageRemove(prev.avatarUrl);
        } catch {
          // не критично
        }
      }
    }

    return NextResponse.json({ url, message: "Аватар обновлён" });
  } catch (e) {
    console.error("Avatar upload error:", e);
    return NextResponse.json({ error: "Upload failed" }, { status: 500 });
  }
}
