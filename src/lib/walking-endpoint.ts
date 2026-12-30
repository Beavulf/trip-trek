// Единственный адрес задаёт оператор. Для HTTP допускается только локальный
// Valhalla. Публичный демонстрационный сервер предназначен для стенда.
export function walkingEndpoint() {
  const configured = process.env.VALHALLA_URL?.trim();
  if (!configured) return null;
  try {
    const url = new URL(configured);
    if (url.username || url.password || url.search || url.hash || !url.pathname.endsWith("/route")) return null;
    const local = ["localhost", "127.0.0.1", "[::1]"];
    if (url.protocol !== "https:" &&
      !(url.protocol === "http:" && url.port === "8002" && (url.hostname === "valhalla" || local.includes(url.hostname)))) return null;
    const host = url.hostname.replace(/\.$/, "");
    const demo = host === "valhalla1.openstreetmap.de";
    if (demo) {
      if (!local.includes(new URL(process.env.NEXTAUTH_URL || "").hostname)) return null;
    } else if (host === "openstreetmap.de" || host.endsWith(".openstreetmap.de")) return null;
    return { url: url.href, demo, internal: url.protocol === "http:" };
  } catch {
    return null;
  }
}
