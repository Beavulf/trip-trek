"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { canPush, disableDevicePush, enableDevicePush, pushOptions } from "@/lib/device-push";
import { useAuth } from "./use-auth";

export function usePushNotifications() {
  const { data } = useAuth();
  const user = data?.user?.id || "";
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const supported = canPush();
  const permission = supported ? Notification.permission : "default";
  const options = pushOptions(user);
  const allowed = !!user && permission === "granted";
  const status = useQuery({ ...options, enabled: allowed && !busy });
  const loading = busy || status.isFetching;

  const change = async (enable: boolean) => {
    if (!user) return { success: false, error: "Войдите, чтобы управлять уведомлениями" };
    if (!supported) return { success: false, error: "Этот браузер не поддерживает push-уведомления" };
    if (loading) return { success: false, error: "Дождитесь предыдущей операции" };
    setBusy(true);
    try {
      if (enable) {
        const perm = await Notification.requestPermission();
        if (perm !== "granted") return { success: false, error: "Разрешите уведомления в настройках браузера" };
        await enableDevicePush();
      } else {
        await disableDevicePush();
      }
      client.setQueryData(options.queryKey, enable);
      return { success: true };
    } catch (error) {
      void client.invalidateQueries({ queryKey: options.queryKey });
      return { success: false, error: error instanceof Error ? error.message : "Попробуйте ещё раз" };
    } finally {
      setBusy(false);
    }
  };
  return {
    permission, subscribed: allowed && !!status.data, loading, supported,
    subscribe: () => change(true), unsubscribe: () => change(false),
  };
}
