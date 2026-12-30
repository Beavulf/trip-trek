// Эти разделы безусловно читают маршрут при первом показе.
export const routeTabs = ["dashboard", "itinerary", "map", "timeline", "lodging", "rest", "weather"];

// Только статический код, без подстановки переменных сервера. Скрипт выполняется
// при разборе HTML до загрузки React. При переходе внутри SPA работают обычные хуки.
// У каждого URL не более одного потребителя, последующие запросы идут в сеть.
export const launchScript = `(() => {
  if (!navigator.onLine || location.pathname !== "/" || window.__tripLaunch) return;
  const pending = window.__tripLaunch = new Map();
  const release = () => {
    pending.clear();
    if (window.__tripLaunch === pending) delete window.__tripLaunch;
  };
  addEventListener("pagehide", release, { once: true });
  setTimeout(release, 10000);
  const start = url => {
    const task = fetch(url, { cache: "no-store" }).catch(() => null);
    pending.set(url, task);
    return task;
  };
  start("/api/auth/custom-session");
  const list = start("/api/trips");
  list.then(async response => {
    if (!response?.ok || !pending.has("/api/trips")) return;
    const trips = await response.clone().json();
    if (!trips.length || window.__tripLaunch !== pending || !pending.has("/api/trips")) return;
    const stored = JSON.parse(localStorage.getItem("triptrek-store") || "null")?.state;
    const selected = stored?.currentTripId || localStorage.getItem("triptrek-current-trip");
    // У старого выбора могли отозвать доступ. Греем только подтверждённую поездку.
    const trip = trips.find(item => item.id === selected) || trips[0];
    const query = "?tripId=" + encodeURIComponent(trip.id);
    start("/api/trip" + query);
    const tab = location.search === "?tab=info" ? "info" : location.search === "?tab=itinerary" ? "itinerary"
      : location.search === "?tab=map" ? "map" : stored?.activeTab;
    if (!tab || ${JSON.stringify(routeTabs)}.includes(tab)) {
      start("/api/route" + query);
    }
  }).catch(() => {});
})();`;
