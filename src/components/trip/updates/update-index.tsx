import type { ReactNode } from "react";
import { UPDATES } from "@/lib/updates-content";
import { updatesFor, type UpdatesScope } from "@/lib/updates";
import { UpdateIndexProvider } from "../notifications-bell";

// Серверный компонент. Отдаём только поля для подсчёта непрочитанных записей.
export function UpdateIndex({ scope, children }: { scope: UpdatesScope; children: ReactNode }) {
  const entries = updatesFor(scope, UPDATES).map(({ id, date }) => ({ id, date }));
  return <UpdateIndexProvider entries={entries}>{children}</UpdateIndexProvider>;
}
