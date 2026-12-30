"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { Bell } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { useNotifications } from "@/hooks/use-notifications";
import { useOnboarding } from "@/hooks/use-onboarding";
import { isUpdateUnread, type UpdatesScope } from "@/lib/updates";
import { cn } from "@/lib/utils";
import { deferredSheet } from "./deferred-sheet";

type SheetTab = "notifications" | "updates";
type Headline = { id: string; date: string };
const UpdateIndex = createContext<Headline[]>([]);

export function UpdateIndexProvider({ entries, children }: { entries: Headline[]; children: ReactNode }) {
  return <UpdateIndex.Provider value={entries}>{children}</UpdateIndex.Provider>;
}

// Счётчик опирается на тот же список, что и лента. Тяжёлые макеты нужны
// только при открытии колокольчика. На мыши и клавиатуре начинаем чуть раньше.
const loadSheet = () => import("./notifications-sheet").then(m => m.NotificationsPanel);
const Panel = deferredSheet("notifications", loadSheet);
function prepare() {
  void loadSheet().catch(() => undefined);
}

export function NotificationsBell({ authed, large, scope = "trip" }: { authed: boolean; large?: boolean; scope?: UpdatesScope }) {
  const [open, setOpen] = useState(false);
  // Какая вкладка откроется: та, где есть непрочитанное (уведомления в приоритете)
  const [initialTab, setInitialTab] = useState<SheetTab>("notifications");
  useBodyScrollLock(open);
  const { data } = useNotifications(authed);
  const entries = useContext(UpdateIndex);
  const { data: session } = useAuth();
  const { state } = useOnboarding();
  const joined = session?.user?.createdAt;
  const fresh = useMemo(() => authed
    ? entries.filter(entry => isUpdateUnread(entry, state, joined)).length
    : 0, [authed, entries, state, joined]);
  const notifUnread = data?.unread ?? 0;
  const unread = notifUnread + fresh;

  return (
    <>
      <div className="relative">
        <button
          type="button"
          onPointerEnter={prepare}
          onPointerDown={prepare}
          onFocus={prepare}
          onClick={() => {
            setInitialTab(notifUnread === 0 && fresh > 0 ? "updates" : "notifications");
            setOpen(true);
          }}
          aria-label={unread > 0 ? `Уведомления и обновления: ${unread} новых` : "Уведомления и обновления"}
          title="Уведомления и обновления"
          aria-haspopup="dialog"
          aria-expanded={open}
          className={cn(
            "rounded-full grid place-items-center bg-secondary border border-border hover:bg-accent transition-colors shrink-0 relative",
            large ? "size-11" : "size-9 sm:size-8"
          )}
        >
          <Bell className={cn(large ? "size-5" : "size-4")} />
          {unread > 0 && (
            <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold grid place-items-center ring-2 ring-background pointer-events-none">
              {unread > 9 ? "9+" : unread}
            </span>
          )}
        </button>
        <Panel
          open={open}
          onOpenChange={setOpen}
          items={data?.items ?? []}
          notifUnread={notifUnread}
          scope={scope}
          initialTab={initialTab}
        />
      </div>
    </>
  );
}
