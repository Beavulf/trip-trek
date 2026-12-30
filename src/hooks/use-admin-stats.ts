"use client";

import { useQuery } from "@tanstack/react-query";
import type { HealthSnapshot } from "@/lib/client-health";

export interface AdminStats {
  clientHealth?: HealthSnapshot;
  activation?: { created: number; place: number; day: number; company: number };
  users: number;
  usersNew7d: number;
  premium: number;
  admins: number;
  trips: number;
  tripsActive: number;
  tripsCompleted: number;
  places: number;
  photos: number;
  expenses: number;
  journals: number;
  messages: number;
  feedback: { new: number; inProgress: number; resolved: number };
  registrations14d: { date: string; count: number }[];
  activity14d: { date: string; photos: number; expenses: number; journals: number }[];
  storage: {
    total: number;
    files: number;
    byKind: Record<string, { bytes: number; files: number }>;
  };
  health: {
    residentBytes?: number;
    dbLatencyMs: number;
    ai: { source: "user" | "admin" | "env" | "none"; baseUrl: string | null; model: string | null };
    /** Диск с фото и базой; null — прочитать не удалось */
    disk: { freeBytes: number; totalBytes: number; level: "ok" | "low" | "critical" } | null;
    vapid: boolean;
    nodeEnv: string;
    nodeVersion: string;
    uptimeSec: number;
    version: string;
  };
  recent: {
    users: { id: string; name: string; email: string; emoji: string; color: string; avatarUrl: string | null; createdAt: string }[];
    trips: {
      id: string;
      title: string;
      status: string;
      coverEmoji: string;
      coverColor: string;
      createdAt: string;
      _count: { members: number };
    }[];
  };
}

// Обе версии обновляются после действий администратора через общий префикс admin-stats.
const statsPolicy = {
  staleTime: 60_000,
  refetchInterval: 120_000,
  refetchOnWindowFocus: true,
};

export function useAdminFeedbackCount(enabled: boolean) {
  return useQuery<number>({
    queryKey: ["admin-stats", "feedback-count"],
    queryFn: async () => {
      const r = await fetch("/api/admin/stats?summary=feedback");
      if (!r.ok) throw new Error("fetch feedback count failed");
      return (await r.json()).feedback.new;
    },
    enabled,
    ...statsPolicy,
  });
}

/** Полная сводка для админки. */
export function useAdminStats(enabled: boolean) {
  return useQuery<AdminStats>({
    queryKey: ["admin-stats"],
    queryFn: async () => {
      const r = await fetch("/api/admin/stats");
      if (!r.ok) throw new Error("fetch admin stats failed");
      return r.json();
    },
    enabled,
    ...statsPolicy,
  });
}
