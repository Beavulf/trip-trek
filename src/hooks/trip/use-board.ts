"use client";

import { queryOptions, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCurrentTripId } from "./trip-id";

// === Board (чат поездки) ===
export interface BoardMessageUser {
  id: string;
  name: string;
  color: string;
  emoji: string;
}

export interface BoardMessage {
  id: string;
  content: string;
  userId: string | null;
  user: BoardMessageUser | null;
  pinned: boolean;
  reactions: Record<string, string[]>; // emoji → userIds (распарсено из JSON-строки)
  editedAt: string | null;
  replyToId: string | null;
  replyTo: {
    id: string;
    content: string;
    user: BoardMessageUser | null;
  } | null;
  createdAt: string;
  /** Клиентский флаг оптимистичной вставки (сообщение ещё на сервере) */
  pending?: boolean;
}

const MAX_LEN = 4000;

function parseReactions(raw: unknown): Record<string, string[]> {
  // API может отдать уже распарсенный объект или JSON-строку — принимаем оба вида
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === "string");
    }
    return out;
  }
  if (typeof raw !== "string" || !raw) return {};
  try {
    const obj = JSON.parse(raw);
    if (obj && typeof obj === "object" && !Array.isArray(obj)) {
      const out: Record<string, string[]> = {};
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        if (Array.isArray(v)) out[k] = v.filter((x): x is string => typeof x === "string");
      }
      return out;
    }
  } catch {
    /* ignore */
  }
  return {};
}

function normalize(msg: Record<string, unknown>): BoardMessage {
  const replyTo = msg.replyTo as Record<string, unknown> | null | undefined;
  return {
    ...(msg as unknown as BoardMessage),
    reactions: parseReactions(msg.reactions),
    replyTo: replyTo
      ? {
          id: String(replyTo.id),
          content: String(replyTo.content ?? ""),
          user: (replyTo.user as BoardMessageUser | null) ?? null,
        }
      : null,
  };
}

// Чат-поток: по возрастанию времени. enabled !!tripId.
export function boardOptions(tripId: string) {
  return queryOptions<BoardMessage[]>({
    queryKey: ["board", tripId],
    queryFn: async () => {
      if (!tripId) return [];
      const r = await fetch(`/api/board?tripId=${tripId}`);
      if (!r.ok) throw Object.assign(new Error("fetch board failed"), { status: r.status });
      const data = await r.json();
      if (!Array.isArray(data)) throw new Error("Некорректный ответ чата");
      return data.map(normalize);
    },
    enabled: !!tripId,
  });
}

export function useBoard() {
  const tripId = useCurrentTripId();
  return useQuery(boardOptions(tripId));
}

export interface SendBoardArgs {
  content: string;
  replyToId?: string | null;
  /** Автор для оптимистичной вставки (из сессии + участники поездки) */
  author?: BoardMessageUser | null;
}

// Отправка с оптимистичной вставкой: пузырь появляется мгновенно,
// при ошибке — откат + тост в компоненте.
export function useAddBoardMessage() {
  const qc = useQueryClient();
  const tripId = useCurrentTripId();
  return useMutation({
    mutationFn: async ({ content, replyToId }: SendBoardArgs) => {
      const r = await fetch("/api/board", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content, replyToId: replyToId || undefined, tripId }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body?.error || `Ошибка ${r.status}`);
      if (!body?.id || body.tripId !== tripId) throw new Error("Сервер не подтвердил отправку сообщения");
      return normalize(body);
    },
    onMutate: async ({ content, replyToId, author }) => {
      if (!tripId) return;
      await qc.cancelQueries({ queryKey: ["board", tripId] });
      const prev = qc.getQueryData<BoardMessage[]>(["board", tripId]);
      const temp: BoardMessage = {
        id: `temp-${crypto.randomUUID()}`,
        content,
        userId: author?.id ?? null,
        user: author ?? null,
        pinned: false,
        reactions: {},
        editedAt: null,
        replyToId: replyToId ?? null,
        replyTo: null,
        createdAt: new Date().toISOString(),
        pending: true,
      };
      // Цитату для оптимистичного пузыря подтягиваем из кэша
      if (replyToId && prev) {
        const parent = prev.find((m) => m.id === replyToId);
        if (parent) temp.replyTo = { id: parent.id, content: parent.content, user: parent.user };
      }
      qc.setQueryData<BoardMessage[]>(["board", tripId], (old) => [...(old || []), temp]);
      return { tempId: temp.id, tripId };
    },
    onSuccess: (saved, _vars, ctx) => {
      if (!ctx) return;
      // Полный ответ уже есть у отправителя. Если WebSocket успел принести
      // более новую версию с реакциями, убираем только временную строку.
      qc.setQueryData<BoardMessage[]>(["board", ctx.tripId], (old) => {
        if (!old) return old;
        if (old.some(item => item.id === saved.id)) return old.filter(item => item.id !== ctx.tempId);
        if (!old.some(item => item.id === ctx.tempId)) return [...old, saved];
        return old.map(item => item.id === ctx.tempId ? saved : item);
      });
    },
    onError: (_err, _vars, ctx) => {
      if (!ctx) return;
      qc.setQueryData<BoardMessage[]>(["board", ctx.tripId], (old) => old?.filter(m => m.id !== ctx.tempId));
      void qc.invalidateQueries({ queryKey: ["board", ctx.tripId] });
    },
  });
}

// Редактирование своего сообщения
export function useEditBoardMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, content }: { id: string; content: string }) => {
      const r = await fetch("/api/board", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, content }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body?.error || `Ошибка ${r.status}`);
      return body;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["board"] }),
  });
}

// Тогл своей реакции
export function useToggleBoardReaction() {
  const tripId = useCurrentTripId();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, reaction }: { id: string; reaction: string }) => {
      const r = await fetch("/api/board", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, reaction }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body?.error || `Ошибка ${r.status}`);
      return body;
    },
    onMutate: async ({ id, reaction }) => {
      if (!tripId) return;
      await qc.cancelQueries({ queryKey: ["board", tripId] });
      const prev = qc.getQueryData<BoardMessage[]>(["board", tripId]);
      // userId берём из localStorage (use-auth его кладёт) — оптимистичный тогл
      const myId = typeof window !== "undefined" ? localStorage.getItem("triptrek-current-user-id") : null;
      if (!myId || !prev) return { prev: undefined };
      qc.setQueryData<BoardMessage[]>(["board", tripId], (old) =>
        (old || []).map((m) => {
          if (m.id !== id) return m;
          const set = new Set(m.reactions[reaction] || []);
          if (set.has(myId)) set.delete(myId);
          else set.add(myId);
          const next = { ...m.reactions };
          if (set.size > 0) next[reaction] = [...set];
          else delete next[reaction];
          return { ...m, reactions: next };
        })
      );
      return { tripId, prev };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(["board", ctx.tripId], ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["board"] }),
  });
}

export function useTogglePinBoard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, pinned }: { id: string; pinned: boolean }) => {
      const r = await fetch("/api/board", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, pinned }),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) {
        throw new Error(body?.error || `Ошибка ${r.status}`);
      }
      return body;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["board"] }),
  });
}

export function useDeleteBoardMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const r = await fetch(`/api/board?id=${id}`, { method: "DELETE" });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) {
        throw new Error(body?.error || `Ошибка ${r.status}`);
      }
      return body;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["board"] }),
  });
}

export { MAX_LEN as BOARD_MAX_LEN };
