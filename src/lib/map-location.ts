/** Точка, указанная человеком, и подсказки для выбора. Адрес не подменяем координатами. */
export interface MapLocation {
  lat: number;
  lng: number;
}

export interface AddressMatch extends MapLocation {
  address: string;
}

export function validLocation(p: MapLocation): boolean {
  return Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 && Number.isFinite(p.lng) && Math.abs(p.lng) <= 180;
}

/** Пара с точками как десятичными разделителями, в том числе из ссылки/буфера карт. */
export function typedLocation(text: string): MapLocation | null {
  const match = /^([+-]?\d+(?:\.\d+)?)\s*[,;]\s*([+-]?\d+(?:\.\d+)?)$/.exec(text.trim());
  if (!match) return null;
  const point = { lat: Number(match[1]), lng: Number(match[2]) };
  return validLocation(point) ? point : null;
}

/** Приоритет области, а не жёсткая граница. За городом тоже есть нужные места. */
export function addressSearchUrl(query: string, around?: MapLocation) {
  const params = new URLSearchParams({ q: query.trim(), format: "json", limit: "6", "accept-language": "ru" });
  if (around && validLocation(around)) {
    const { lat, lng } = around;
    params.set("viewbox", [Math.max(-180, lng - 0.4), Math.min(90, lat + 0.3),
      Math.min(180, lng + 0.4), Math.max(-90, lat - 0.3)].map((n) => n.toFixed(2)).join(","));
  }
  return "https://nominatim.openstreetmap.org/search?" + params;
}

export function addressMatches(hits: unknown[]): AddressMatch[] {
  const result: AddressMatch[] = [];
  for (const raw of hits) {
    if (!raw || typeof raw !== "object") continue;
    const { lat, lon, display_name } = raw as Record<string, unknown>;
    if (typeof display_name !== "string" || !display_name.trim() ||
        typeof lat !== "string" || !lat.trim() || typeof lon !== "string" || !lon.trim()) continue;
    const point = { lat: Number(lat), lng: Number(lon) };
    if (!validLocation(point) || result.some((p) => p.lat === point.lat && p.lng === point.lng)) continue;
    result.push({ ...point, address: display_name.trim().slice(0, 300) });
    if (result.length >= 6) break;
  }
  return result;
}

/** У нескольких дней бывает один и тот же город. Если нет активного дня, не угадываем между ними. */
export function dayForMap<T extends { id: string; dayNumber: number; cityKey: string }>(
  days: T[], selected: number | null, cityKey: string | null,
) {
  const options = cityKey ? days.filter((d) => d.cityKey === cityKey) : days;
  return options.find((d) => d.dayNumber === selected) ?? (options.length === 1 ? options[0] : undefined);
}

export function usableAddress(result?: { address: string; fallback?: boolean }): string {
  return result && !result.fallback && typeof result.address === "string" ? result.address.trim().slice(0, 300) : "";
}
