"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type LoginSession = {
  id: string;
  device: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
};

const endpoint = "/api/auth/sessions";
const changed = "Аккаунт или сеанс изменился. Обновите список устройств.";

export function parseSessions(body: { userId: string; sessions: LoginSession[] }, userId: string) {
  if (!userId || body?.userId !== userId) throw new Error(changed);
  const rows = body.sessions;
  if (!Array.isArray(rows) || !rows.every(row =>
    row && typeof row.id === "string" && row.id && typeof row.current === "boolean" &&
    typeof row.device === "string" && [row.createdAt, row.lastSeenAt, row.expiresAt].every(value =>
      typeof value === "string" && Number.isFinite(Date.parse(value))
    )) || new Set(rows.map(s => s.id)).size !== rows.length || rows.filter(s => s.current).length !== 1) {
    throw new Error("Не удалось определить текущий сеанс. Обновите список устройств.");
  }
  return { current: rows.find(s => s.current)!, others: rows.filter(s => !s.current) };
}

export type RevokeTarget = { currentId: string; other: LoginSession | "others" };

export function useSecuritySessions(userId: string) {
  const client = useQueryClient();
  const queryKey = ["security-sessions", userId];
  const refreshUser = () => void client.invalidateQueries({ queryKey: ["auth-session"] });
  const sessions = useQuery({
    queryKey,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const response = await fetch(endpoint, { signal, cache: "no-store" });
      if (response.status === 401) refreshUser();
      if (!response.ok) throw new Error("Не удалось загрузить список устройств.");
      const body = await response.json();
      if (body?.userId !== userId) refreshUser();
      return parseSessions(body, userId);
    },
  });
  const revoke = useMutation({
    retry: false,
    networkMode: "always",
    mutationFn: async ({ currentId, other }: RevokeTarget) => {
      // При смене cookie сервер сверит сеанс, в котором открыли подтверждение.
      if (!currentId || sessions.data?.current.id !== currentId ||
          (other !== "others" && !sessions.data.others.some(s => s.id === other.id))) {
        throw new Error(changed);
      }
      const body = other === "others" ? { currentId, others: true } : { currentId, id: other.id };
      const response = await fetch(endpoint, {
        method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      }).catch(() => null);
      if (response?.status === 401 || response?.status === 409) {
        refreshUser();
        throw new Error(changed);
      }
      if (response?.status === 404) throw new Error("Этот сеанс уже завершён. Проверьте обновлённый список.");
      const result = await response?.json().catch(() => null);
      if (result?.loggedOut) refreshUser();
      if (!response?.ok || result?.ok !== true || result.loggedOut !== false) {
        throw new Error("Не удалось подтвердить выход. Проверьте соединение и список устройств.");
      }
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
  return { sessions, revoke };
}
