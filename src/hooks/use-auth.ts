"use client";

import { type QueryClient, useQuery } from "@tanstack/react-query";
import { launchFetch } from "@/lib/launch-fetch";
import type { OnboardingState } from "@/lib/onboarding-state";
import { fetchSession } from "@/lib/offline-copy";

interface AuthUser {
  id: string;
  name: string;
  email: string;
  emoji?: string;
  color?: string;
  avatarUrl?: string | null;
  plan?: string;
  planExpiry?: string | null;
  isPremium?: boolean;
  isAdmin?: boolean;
  // null = обучение (welcome-tour) ещё не показывали этому аккаунту
  onboardingCompletedAt?: string | null;
  // Подробный прогресс обучения (туры, пауза, подсказки): src/lib/onboarding-state.ts
  onboardingState?: OnboardingState;
  // Дата регистрации (ISO)
  createdAt?: string;
}

interface AuthSession {
  user: AuthUser | null;
}

// Кастомный хук для сессии (заменяет useSession из next-auth/react)
// Работает с нашим кастомным JWT в cookie
export function useAuth(onVerified?: (client: QueryClient, userId: string) => Promise<void> | void): {
  data: AuthSession | null;
  status: "loading" | "authenticated" | "unauthenticated";
  sessionError: boolean;
  retrySession: () => void;
} {
  const { data, isError, isFetching, refetch } = useQuery<AuthSession>({
    queryKey: ["auth-session"],
    queryFn: async ({ client }) => {
      let verified = false;
      const session = await fetchSession<AuthUser>(async () => {
        const response = await launchFetch("/api/auth/custom-session");
        verified = response.ok;
        return response;
      });
      if (verified && session.user && onVerified) await onVerified(client, session.user.id);
      if (verified && session.user && typeof Notification !== "undefined" && Notification.permission === "granted") {
        // Сессия могла смениться без явного выхода. Старая подписка не должна остаться у нового пользователя.
        const id = session.user.id;
        void import("@/lib/device-push").then(m => client.prefetchQuery(m.pushOptions(id))).catch(() => undefined);
      }
      // Сокету нужен id для подавления собственных уведомлений. Одной записи
      // на ответ достаточно, даже если на экране десяток подписчиков сессии.
      try {
        if (session.user) localStorage.setItem("triptrek-current-user-id", session.user.id);
        else localStorage.removeItem("triptrek-current-user-id");
      } catch {
        // Хранилище может быть отключено.
      }
      return session;
    },
    // Даже при navigator.onLine=false нужен первый вызов, чтобы прочесть локальную копию.
    networkMode: "always",
    refetchOnReconnect: "always",
    staleTime: 5 * 60 * 1000, // 5 минут — кэш свежий
    gcTime: 30 * 60 * 1000, // 30 минут в памяти
    retry: 1, // 1 попытка повтора при ошибке
    refetchOnWindowFocus: true, // обновлять при фокусе окна
    refetchOnMount: true,
  });

  return {
    data: data ?? null,
    status: !data ? "loading" : data.user ? "authenticated" : "unauthenticated",
    sessionError: !data && isError && !isFetching,
    retrySession: () => void refetch(),
  };
}

// Совместимость с useSession API
export function useSessionCompat() {
  const { data, status } = useAuth();
  return { data, status };
}
