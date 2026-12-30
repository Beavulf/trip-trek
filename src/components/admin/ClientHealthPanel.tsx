import type { AdminStats } from "@/hooks/use-admin-stats";
import type { HealthTiming, HealthTotals } from "@/lib/client-health";
import type { TripTab } from "@/lib/trip-store";

const labels: Record<TripTab, string> = {
  dashboard: "Обзор", itinerary: "Маршрут", lodging: "Жильё", map: "Карта", timeline: "Лента",
  gallery: "Галерея", budget: "Бюджет", rest: "Отдых", journal: "Дневник", ai: "ИИ-помощник",
  food: "Еда", phrases: "Фразы", weather: "Погода", transport: "Транспорт", board: "Чат",
  achievements: "Награды", info: "Инфо",
};
const devices = { mobile: "Узкий экран", desktop: "Широкий экран", android: "Android APK" };
const duration = (ms: number | null) => ms === null ? "—" : ms < 1000 ? ms + " мс" : (ms/1000).toFixed(2).replace(".", ",") + " с";
function Time({ label, item }: { label: string; item: HealthTiming }) {
  return <div className="rounded-xl bg-muted/60 p-3 tabular-nums">
    <p className="text-xs text-muted-foreground">{label} · {item.count}</p>
    <p className="mt-1 text-lg font-semibold">{duration(item.median)}</p>
    <p className="text-xs text-muted-foreground">p95 · {duration(item.p95)}</p>
  </div>;
}

function Line({ name, data }: {name:string; data:HealthTotals}) {
  return <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-1 border-t py-2 text-right text-xs tabular-nums">
    <div className="text-left [overflow-wrap:anywhere]"><p className="font-medium">{name}</p>
      <span className="text-muted-foreground">Сбоев {data.error+data.reject}</span></div>
    {[data.ready,data.tab].map((t,i) => <div key={i}>{duration(t.median)}
      <p className="text-muted-foreground">{t.count} зам.</p></div>)}
  </div>;
}

export function ClientHealthPanel({ stats }: { stats:AdminStats }) {
  const { clientHealth: health, activation, health:server } = stats;
  if (!health || !activation) return null;
  const { total } = health;
  const count = total.ready.count + total.tab.count + total.error + total.reject;
  const steps = [
    ["Добавили день",activation.day], ["Добавили место",activation.place],
    ["Есть попутчик",activation.company],
  ] as const;
  return <section className="grid min-w-0 items-start gap-4 lg:grid-cols-[1.4fr_1fr]">
    <div className="min-w-0 rounded-2xl border bg-card p-4">
      <h2 className="text-sm font-semibold">Скорость приложения</h2>
      <p className="mt-1 text-xs text-muted-foreground">За последние 24 часа или с перезапуска сервера · {count} событий</p>
      {health.truncated && <p className="text-xs">Показаны только последние события из памяти сервера.</p>}
      <div className="my-3 grid grid-cols-2 gap-2">
        <Time label="Запуск" item={total.ready} /><Time label="Переход" item={total.tab} />
      </div>
      <p className="text-xs">Ошибки страницы · {total.error} &nbsp; Сбои операций · {total.reject}</p>
      {!count && <p className="my-3 text-sm text-muted-foreground">Первые замеры появятся после открытия поездки.</p>}
      {count > 0 && <>
        <div className="mt-3 grid grid-cols-[1.3fr_1fr_1fr] gap-1 pb-1 text-right text-xs text-muted-foreground">
          <span className="text-left">Клиент</span><span>Запуск</span><span>Переход</span>
        </div>
        {health.devices.map(row => <Line key={row.device} name={devices[row.device]} data={row} />)}
        {health.versions.map(row => <Line key={row.version} name={"APK "+row.version} data={row} />)}
        <details><summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">По разделам · {health.sections.length}</summary>
          {health.sections.map(row => <Line key={row.section} name={labels[row.section]} data={row} />)}
        </details>
      </>}
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        Медиана до первого кадра раздела, включая заглушку, без ожидания всех данных. 95% замеров укладываются в p95.
        Ширина до 760 пикселей считается узкой. Это события, а не число людей.
      </p>
    </div>
    <div className="space-y-3 rounded-2xl border bg-card p-4">
      <h2 className="text-sm font-semibold">Первые шаги за 14 дней</h2>
      <p className="text-xs text-muted-foreground">Поездок с нуля · {activation.created}. Шаблоны и демо исключены.</p>
      {steps.map(([label,n]) => <div key={label}>
        <div className="mb-1.5 flex flex-wrap justify-between gap-2 text-sm"><span>{label}</span>
          <strong>{n} {activation.created > 0 && "· "+Math.round(100*n/activation.created)+"%"}</strong>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary" style={{width: (activation.created ? 100*n/activation.created : 0)+"%"}} />
        </div>
      </div>)}
      <p className="text-xs leading-relaxed text-muted-foreground">Каждый показатель рассчитан отдельно. Один маршрут может попасть во все три строки. Попутчиков считаем по текущему составу.</p>
      {server.residentBytes !== undefined && <p className="border-t pt-3 text-xs">Память приложения · {Math.round(server.residentBytes / 1048576)} МБ</p>}
    </div>
  </section>;
}
