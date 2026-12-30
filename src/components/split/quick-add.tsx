"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { readLastGroup } from "@/lib/split/last-group";
import { useSplitGroups } from "@/hooks/split/use-split";
import { GroupScreen } from "./group-screen";
import { SplitShell } from "./split-shell";
import { EmptyState, SecondaryButton } from "./ui";

/**
 * /split/add — группа с уже открытой формой траты. Какую группу показать:
 *  1) запомненная (cookie) — сразу, не дожидаясь списка групп: загрузка группы и списка идут параллельно;
 *  2) если её нет в списке (вышли/удалили) или нет доступа — самая недавняя по активности;
 *  3) групп нет — хаб с приглашением создать первую.
 */
export function QuickAdd() {
  const router = useRouter();
  const groupsQ = useSplitGroups();
  const groups = groupsQ.data;
  const [last, setLast] = useState<string | null>(() => readLastGroup());

  const lastKnown = !groups || groups.some((g) => g.id === last);
  const target = last && lastKnown ? last : (groups?.[0]?.id ?? null);
  const empty = groupsQ.isSuccess && groupsQ.data.length === 0;

  useEffect(() => {
    if (empty) router.replace("/split?all=1");
  }, [empty, router]);

  const dropLast = useCallback(() => setLast(null), []);

  if (!target) {
    return (
      <SplitShell title="Новая трата" backHref="/split?all=1">
        {groupsQ.isError || groupsQ.isPaused ? (
          <EmptyState emoji="🧾" title="Не удалось загрузить группы" text="Проверь подключение к интернету и попробуй ещё раз.">
            <SecondaryButton onClick={() => void groupsQ.refetch()}>Обновить</SecondaryButton>
          </EmptyState>
        ) : (
          <div className="space-y-3" aria-busy="true" aria-label="Загрузка">
            <div className="h-24 rounded-3xl bg-muted animate-pulse" />
            <div className="h-16 rounded-2xl bg-muted animate-pulse" />
          </div>
        )}
      </SplitShell>
    );
  }
  return <GroupScreen key={target} groupId={target} quickAdd onNoAccess={dropLast} />;
}
