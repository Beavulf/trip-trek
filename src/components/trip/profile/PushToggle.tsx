"use client";

import { usePushNotifications } from "@/hooks/use-push";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";

export function PushToggle() {
  const { subscribed, subscribe, unsubscribe, loading } = usePushNotifications();
  const toggle = async (enabled: boolean) => {
    const result = await (enabled ? subscribe() : unsubscribe());
    if (result.success) {
      toast.success(enabled ? "Уведомления включены на этом устройстве" : "Уведомления отключены на этом устройстве");
    } else {
      toast.error("Не удалось изменить уведомления", { description: result.error });
    }
  };
  return (
    <div className="min-h-11 min-w-11 grid place-items-center px-1 shrink-0">
      <Switch
        checked={subscribed}
        onCheckedChange={toggle}
        disabled={loading}
        aria-label={subscribed ? "Отключить уведомления" : "Включить уведомления"}
      />
    </div>
  );
}
