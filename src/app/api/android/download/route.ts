import type { NextRequest } from "next/server";
import { getAndroidPackage } from "@/lib/android-package";
import { rateLimitMiddleware } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

// Общедоступно до входа. Параметр version обновляет адрес в кэшах.
// Даже старая закладка получает последнюю сборку, путь к файлу всегда фиксированный.
async function download(request: NextRequest, head: boolean) {
  const limited = rateLimitMiddleware(request, "android-download", 30, 60_000);
  if (limited) return limited;
  const apk = await getAndroidPackage();
  if (!apk) return new Response(head ? null : "Скачивание пока недоступно. Попробуйте позже.", {
    status: 503, headers: { "Cache-Control": "no-store" },
  });
  return new Response(head ? null : apk.data, {
    headers: {
      "Content-Type": "application/vnd.android.package-archive",
      "Content-Disposition": `attachment; filename="TripTrek-${apk.release.version}.apk"`,
      "Content-Length": String(apk.release.bytes),
      "Cache-Control": "no-store, no-transform",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export const GET = (request: NextRequest) => download(request, false);
export const HEAD = (request: NextRequest) => download(request, true);
