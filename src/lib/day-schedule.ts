export type ScheduleRow = {
  id: string;
  startMinute: number | null;
  durationMin: number | null;
  travelMin: number | null;
  fixed: boolean;
  status: string;
};

const DAY = 24 * 60;

function minutes(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value >= 0;
}

// Местное время поездки. Не переводим его в часовой пояс устройства.
export function clockLabel(n: number): string {
  if (!minutes(n) || n >= DAY) return "—";
  return String(Math.floor(n / 60)).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0");
}

export function proposeSchedule<T extends ScheduleRow>(items: T[], delay: number): {
  rows: T[];
  issues: { id: string; text: string }[];
  incomplete: number;
  overflow: boolean;
} {
  const issues: { id: string; text: string }[] = [];
  const shift = minutes(delay) && delay <= 240 ? delay : 0;
  let pending = shift;
  let incomplete = 0;
  let overflow = false;
  let end: number | null = null;
  const rows = items.map((row, i) => {
    const { id, startMinute: start } = row;
    const duration = minutes(row.durationMin) && row.durationMin > 0 && row.durationMin <= DAY ? row.durationMin : null;
    // Время в пути записано у пункта назначения. До первой точки нет отрезка.
    const travel = i === 0 ? 0 : minutes(row.travelMin) && row.travelMin <= DAY ? row.travelMin : null;
    const timed = minutes(start) && start < DAY;
    if (!timed || duration === null || travel === null) incomplete++;

    // При неполных данных учитываем только известные минуты. Место без
    // старта не получает выдуманное время, но его длительность не теряется.
    const arrival: number | null = end === null ? null : end + (travel ?? 0);
    if (!timed) {
      if (arrival !== null) end = arrival + (duration ?? 0);
      if ((end !== null && end >= DAY) || (minutes(start) && start >= DAY)) {
        overflow = true;
        issues.push({ id, text: "Не укладывается в этот день." });
      }
      return row;
    }

    const visited = row.status === "visited";
    // Задержка прибавляется один раз. Следующие пункты сдвигаются лишь
    // на нехватку времени после отдыха или свободного промежутка.
    const earliest = Math.max(start + (visited ? 0 : pending), arrival ?? start);
    if (!visited) pending = 0;
    const proposed = shift && !visited && !row.fixed ? earliest : start;
    const finish = proposed + (duration ?? 0);
    end = Math.max(end ?? 0, finish);
    if (earliest >= DAY || finish >= DAY) {
      overflow = true;
      issues.push({ id, text: earliest >= DAY ? "Начало уже на следующий день." : "Окончание уже на следующий день." });
      return row;
    }
    if (earliest > proposed) {
      const gap = earliest - proposed;
      issues.push({ id, text: row.fixed
        ? `До закреплённого времени не хватает ${gap} мин.`
        : `Не хватает ${gap} мин. Ближайшее начало в ${clockLabel(earliest)}.` });
    }
    return proposed === start ? row : { ...row, startMinute: proposed };
  });
  return { rows, issues, incomplete, overflow };
}
