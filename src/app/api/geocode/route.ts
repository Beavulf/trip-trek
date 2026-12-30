import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { fetchJson } from "@/lib/outbound";
import { userRateLimit } from "@/lib/rate-limit";
import { addressMatches, addressSearchUrl, validLocation } from "@/lib/map-location";
import { reserveGeocodeSlot } from "@/lib/geocode-place";

// GET /api/geocode?lat=..&lng=.. — reverse geocoding (requires auth)
export async function GET(req: NextRequest) {
  const { user, response } = await requireUser(req);
  if (response) return response;

  // Лимит: запросы идут на nominatim с общего IP сервера (~1 req/s по их
  // политике) — один аккаунт без лимита выбивал геокодинг всем (аудит 2026-09-12)
  const limited = userRateLimit(req, user!.id, "geocode", 60, 3600_000);
  if (limited) return limited;

  const { searchParams } = new URL(req.url);
  const lat = searchParams.get("lat");
  const lng = searchParams.get("lng");
  const query = searchParams.get("q")?.trim();
  const point = lat?.trim() && lng?.trim() ? { lat: Number(lat), lng: Number(lng) } : undefined;
  if ((point && !validLocation(point)) || (!point && (lat !== null || lng !== null || query === undefined))) {
    return NextResponse.json({ error: "Невалидные координаты" }, { status: 400 });
  }

  // Только явная отправка формы. Подсказки на каждый символ здесь не запрашиваем.
  if (query !== undefined) {
    if (query.length < 2 || query.length > 300) return NextResponse.json({ error: "Проверьте адрес." }, { status: 400 });
    if (!await reserveGeocodeSlot()) return NextResponse.json({ error: "Поиск занят." }, { status: 503 });
    const hits = await fetchJson<unknown[]>(addressSearchUrl(query, point), { cacheSec: 86400, timeoutMs: 8000, retries: 0 });
    if (!Array.isArray(hits)) return NextResponse.json({ error: "Поиск недоступен." }, { status: 503 });
    return NextResponse.json({ results: addressMatches(hits) });
  }
  if (!point) return NextResponse.json({ error: "Нужны координаты." }, { status: 400 });
  const { lat: latNum, lng: lngNum } = point;
  try {
    if (!await reserveGeocodeSlot()) throw new Error("geocode busy");
    // Интерполируем именно провалидированные числа: сырые lat/lng позволяли
    // инъекцию лишних параметров в URL к Nominatim (аудит 2026-10-02)
    const url = `https://nominatim.openstreetmap.org/reverse?lat=${latNum}&lon=${lngNum}&format=json&accept-language=ru&zoom=18`;
    // Точку по координатам спрашивают часто и повторно — кэш на сутки
    const data = await fetchJson<{
      display_name?: string;
      address?: Record<string, string>;
    }>(url, { cacheSec: 86400, timeoutMs: 8000, retries: 0 });
    if (!data) throw new Error("geocode failed");

    // Формируем читаемый адрес
    const a = data.address || {};
    const parts = [
      a.road || a.pedestrian || a.footway || a.neighbourhood,
      a.house_number,
      a.suburb || a.district,
      a.city || a.town || a.village || a.county,
      a.state,
      a.country,
    ].filter(Boolean);

    const displayName = data.display_name || parts.join(", ");
    if (!displayName) throw new Error("no address");

    return NextResponse.json({
      address: displayName,
      short: [a.road, a.house_number, a.city || a.town || a.village].filter(Boolean).join(", ") || displayName,
      raw: data.address,
    });
  } catch {
    return NextResponse.json({
      address: `${lat}, ${lng}`,
      short: `${lat}, ${lng}`,
      fallback: true,
    });
  }
}
