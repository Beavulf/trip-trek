import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { userRateLimit } from "@/lib/rate-limit";
import { nearbyParams } from "@/lib/nearby-osm";
import { searchNearby } from "@/lib/nearby-search";

const headers = { "Cache-Control": "private, no-store" };

// GET /api/nearby?scope=map&lat=…&lng=…&radius=800&category=all
// Без scope остаётся выбор заведений из «Рядом». GPS не обязателен.
export async function GET(req: NextRequest) {
  const { user, response } = await requireUser(req);
  if (response) return response;
  const limited = userRateLimit(req, user.id, "nearby", 60, 60 * 60_000);
  if (limited) return limited;

  const query = nearbyParams(req.nextUrl.searchParams);
  if (!query) {
    return NextResponse.json({ places: [], error: "Проверьте точку и параметры поиска." }, { status: 400, headers });
  }
  const result = await searchNearby(query, req.signal, req.nextUrl.searchParams.get("scope") === "map");
  if (!result) {
    return NextResponse.json({
      places: [], error: "Сервис поиска мест временно недоступен. Попробуйте ещё раз.",
    }, { status: 503, headers });
  }
  return NextResponse.json(result, { headers });
}
