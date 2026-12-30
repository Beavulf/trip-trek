"use client";

import { useEffect } from "react";
import { Share2 } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useTrip } from "@/hooks/trip/use-trip";
import { MobileBottomSheet } from "./mobile-bottom-sheet";
import { PublicShareSettings } from "./trip-public-share";

// Быстрый шеринг публичной страницы (/p/<token>) из hero «Маршрута» и «Галереи».
// Копия — главный сценарий, «Поделиться…» открывает системное меню телефона
// (где Web Share API нет, сама кнопка деградирует в копирование).
// Ссылку копируют все участники кроме зрителей; настройки — карточка владельца
// (canManage), тем же компонентом, что в «О поездке».

export function ShareTripSheet({
  open,
  onOpenChange,
  tripId,
  tripTitle,
  canManage = false,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  tripId: string;
  tripTitle: string;
  canManage?: boolean;
}) {
  const { data: session } = useAuth();
  const { data: trip } = useTrip();
  const role = trip?.settings.tripId === tripId
    ? trip.participants.find((p) => p.id === session?.user?.id)?.role
    : undefined;
  const allowed = role === "owner" || role === "member";
  useEffect(() => {
    // Сбросить и открытое состояние родителя, чтобы после возврата роли
    // прежнее окно с адресом не открылось само.
    if (open && !allowed) onOpenChange(false);
  }, [open, allowed, onOpenChange]);
  if (!allowed) return null;
  return (
    <MobileBottomSheet open={open} onOpenChange={onOpenChange} title="Поделиться поездкой" titleIcon={<Share2 className="size-4 text-primary" />}>
      {open && <PublicShareSettings tripId={tripId} canManage={canManage && role === "owner"} tripTitle={tripTitle} />}
    </MobileBottomSheet>
  );
}
