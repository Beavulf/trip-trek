import { z } from "zod";
import type { AndroidClient } from "./android-release";
import type { TripTab } from "./trip-store";

const DAY = 24 * 60 * 60 * 1000;
const LIMIT = 32_768;
const TOP_VERSIONS = 12;
const sections = [
  "dashboard", "timeline", "itinerary", "lodging", "map", "gallery", "budget", "rest", "journal",
  "ai", "food", "phrases", "weather", "transport", "board", "achievements", "info",
] as const satisfies readonly TripTab[];
const devices = ["android", "mobile", "desktop"] as const;
type Device = (typeof devices)[number];
const common = { section: z.enum(sections), mobile: z.boolean() };
const input = z.union([
  z.strictObject({ ...common, event: z.enum(["ready", "tab"]), ms: z.number().min(0).max(120_000) }),
  z.strictObject({ ...common, event: z.enum(["error", "reject"]) }),
]);

export type HealthEvent = z.infer<typeof input>;
export type HealthTiming = { count: number; median: number | null; p95: number | null };
export type HealthTotals = { ready: HealthTiming; tab: HealthTiming; error: number; reject: number };
export type HealthSnapshot = {
  since: number;
  truncated: boolean;
  total: HealthTotals;
  sections: (HealthTotals & { section: TripTab })[];
  devices: (HealthTotals & { device: Device })[];
  versions: (HealthTotals & { version: number })[];
};

type Sample = {
  at: number; event: HealthEvent["event"]; section: TripTab;
  device: Device; version: number | null; ms: number;
};

function timing(values: number[]): HealthTiming {
  const count = values.length;
  if (!count) return { count, median: null, p95: null };
  values.sort((a, b) => a - b);
  const median = (values[Math.floor((count - 1) / 2)] + values[Math.floor(count / 2)]) / 2;
  return { count, median, p95: values[Math.ceil(count * .95) - 1] };
}

function group() {
  return { ready: [] as number[], tab: [] as number[], error: 0, reject: 0 };
}
type Group = ReturnType<typeof group>;
function add(target: Group, row: Sample) {
  const key = row.event;
  if (key === "ready" || key === "tab") target[key].push(row.ms);
  else target[key]++;
}
function totals({ ready, tab, error, reject }: Group): HealthTotals {
  return { ready: timing(ready), tab: timing(tab), error, reject };
}

// Кольцевой буфер на один процесс. Сортируем только при открытии статистики.
export class HealthWindow {
  private readonly started = Date.now();
  private readonly rows: (Sample | undefined)[];
  private first = 0;
  private size = 0;
  private droppedAt = -Infinity;

  constructor(capacity = LIMIT) {
    this.rows = new Array(capacity);
  }

  private expire(now: number) {
    while (this.size && this.rows[this.first]!.at <= now - DAY) {
      this.rows[this.first] = undefined;
      this.first = (this.first + 1) % this.rows.length;
      this.size--;
    }
  }

  record(body: unknown, client: AndroidClient): boolean {
    const parsed = input.safeParse(body);
    if (!parsed.success) return false;
    const data = parsed.data;
    const version = typeof client === "number" && Number.isInteger(client) && client >= 1 && client <= 9999
      ? client : null;
    const at = Date.now();
    this.expire(at);
    if (this.size === this.rows.length) {
      this.droppedAt = this.rows[this.first]!.at;
      this.first = (this.first + 1) % this.rows.length;
      this.size--;
    }
    // Собираем запись явно. В память не попадают запрос, заголовки и идентификаторы.
    this.rows[(this.first + this.size) % this.rows.length] = {
      at, version, device: version ? "android" : data.mobile ? "mobile" : "desktop",
      event: data.event, section: data.section, ms: "ms" in data ? Math.round(data.ms) : 0,
    };
    this.size++;
    return true;
  }

  snapshot(): HealthSnapshot {
    const now = Date.now();
    this.expire(now);
    const truncated = this.droppedAt > now - DAY;
    const since = truncated ? this.rows[this.first]!.at : Math.max(this.started, now - DAY);
    const total = group();
    const bySection = new Map<TripTab, Group>();
    const byDevice = new Map<Device, Group>();
    const counts = new Map<number, number>();
    for (let i = 0; i < this.size; i++) {
      const row = this.rows[(this.first + i) % this.rows.length]!;
      add(total, row);
      if (!bySection.has(row.section)) bySection.set(row.section, group());
      if (!byDevice.has(row.device)) byDevice.set(row.device, group());
      add(bySection.get(row.section)!, row);
      add(byDevice.get(row.device)!, row);
      if (row.version) counts.set(row.version, (counts.get(row.version) ?? 0) + 1);
    }
    // Версию из заголовка можно подменить. Даже для тысяч разных номеров
    // храним детальные распределения и отдаём админке только самые частые.
    const top = [...counts].sort(([a, x], [b, y]) => y - x || b - a).slice(0, TOP_VERSIONS);
    const byVersion = new Map(top.map(([version]) => [version, group()]));
    for (let i = 0; i < this.size && top.length; i++) {
      const row = this.rows[(this.first + i) % this.rows.length]!;
      const bucket = row.version && byVersion.get(row.version);
      if (bucket) add(bucket, row);
    }
    return {
      since, truncated, total: totals(total),
      sections: sections.flatMap(section => bySection.has(section) ? [{ section, ...totals(bySection.get(section)!) }] : []),
      devices: devices.flatMap(device => byDevice.has(device) ? [{ device, ...totals(byDevice.get(device)!) }] : []),
      versions: [...byVersion].map(([version, values]) => ({ version, ...totals(values) })),
    };
  }
}

// App Router может собрать приём событий и admin/stats в разные модули.
const processState = globalThis as typeof globalThis & { __tripClientHealth?: HealthWindow };
const current = processState.__tripClientHealth ??= new HealthWindow();
export const recordHealth = (body: unknown, client: AndroidClient) => current.record(body, client);
export const healthSnapshot = (): HealthSnapshot => current.snapshot();
