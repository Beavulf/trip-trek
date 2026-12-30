export const LANDSCAPES = ["sunset", "ocean", "forest", "night"] as const;
export type Landscape = (typeof LANDSCAPES)[number];
export type Look = { landscape: Landscape; calm: boolean; photo: string | null };
export const defaultLook: Look = { landscape: "sunset", calm: false, photo: null };
export const lookKey = (user: string, trip: string) => "tt_offline_look_" + JSON.stringify([user, trip]);

// Только локальный идентификатор. Не храним URL и не принимаем произвольные стили.
export function readLook(value: string | null): Look {
  if (!value) return defaultLook;
  try {
    const raw = JSON.parse(value);
    return {
      landscape: LANDSCAPES.find(key => key === raw?.landscape) ?? "sunset",
      calm: raw?.calm === true,
      photo: typeof raw?.photo === "string" && /^[\w-]{1,128}$/.test(raw.photo) ? raw.photo : null,
    };
  } catch { return defaultLook; }
}
