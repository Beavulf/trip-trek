"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { InstallAppRow } from "./InstallApp";
import { useRouter } from "next/navigation";
import { MotionConfig } from "framer-motion";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth as useSession } from "@/hooks/use-auth";
import { SessionError } from "@/components/auth/session-error";
import { ChevronLeft, ChevronRight, Loader2, LogOut, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { PremiumModal } from "@/components/trip/premium-modal";
import { setTripId } from "@/hooks/use-trip";
import { useTripStore } from "@/lib/trip-store";
import type { UserProfile } from "./types";
import { ProfileHeader, PremiumActiveCard, PremiumCTA } from "./ProfileHeader";
import { ProfileSkeleton } from "./ProfileSkeleton";
import { ProfileStats } from "./ProfileStats";
import { AchievementsGrid } from "./AchievementsGrid";
import { TripsList } from "./TripsList";
import { ProfileSettings } from "./ProfileSettings";
import { SupportCard } from "./SupportCard";
import { EditProfileSheet } from "./EditProfileSheet";
import { FeedbackSheet } from "@/components/trip/feedback/feedback-sheet";
import { useAdminStats } from "@/hooks/use-admin-stats";
import { clearOfflineData } from "@/lib/offline-copy";
import { detachPushForSignOut } from "@/lib/device-push";
import { pendingExpenseCount } from "@/lib/budget/offline-expenses";
import { deferredSheet } from "../deferred-sheet";

const SecuritySheet = deferredSheet("profile-security", () =>
  import("./SecuritySheet").then(m => m.SecuritySheet));

// Предел размера фото профиля — как на сервере (api/user/avatar)
const AVATAR_MAX_BYTES = 5 * 1024 * 1024;

// reducedMotion="user": при «уменьшить движение» в системе блоки профиля появляются без сдвига и масштаба
// (раньше каждая карточка выезжала снизу независимо от настройки)
export function ProfilePage({ android }: { android: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <ProfileScreen android={android} />
    </MotionConfig>
  );
}

function ProfileScreen({ android }: { android: ReactNode }) {
  const router = useRouter();
  const { data: session, status, sessionError, retrySession } = useSession();
  const qc = useQueryClient();
  const [premiumOpen, setPremiumOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [bugOpen, setBugOpen] = useState(false);
  const [signOut, setSignOut] = useState<{ user: string; pending: number } | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [securityUser, setSecurityUser] = useState("");
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  const userId = (session?.user as { id?: string } | undefined)?.id || "";
  const isAdmin = session?.user?.isAdmin === true;
  const { data: adminStats } = useAdminStats(status === "authenticated" && isAdmin);

  const { data: profile, isLoading, isError, isPaused, refetch } = useQuery<UserProfile>({
    queryKey: ["user-profile", userId],
    queryFn: async () => {
      const r = await fetch("/api/user");
      if (!r.ok) throw new Error("fetch profile");
      const current: UserProfile = await r.json();
      if (current.id !== userId) {
        void qc.invalidateQueries({ queryKey: ["auth-session"] });
        throw new Error("Сменился аккаунт");
      }
      return current;
    },
    enabled: !!userId,
  });

  useEffect(() => {
    if (status === "unauthenticated") router.push("/login");
  }, [status, router]);

  const uploadAvatar = async (file: File) => {
    if (!userId) return;
    // Те же пределы, что на сервере (5 МБ, только картинка): отказываем сразу, не гоняя файл по сети
    if (!file.type.startsWith("image/")) {
      toast.error("Нужна картинка", { description: "Выберите фото в формате JPG, PNG или WebP" });
      return;
    }
    if (file.size > AVATAR_MAX_BYTES) {
      toast.error("Фото слишком большое", { description: "Максимум 5 МБ — выберите файл поменьше" });
      return;
    }
    setUploadingAvatar(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const r = await fetch("/api/user/avatar", { method: "POST", body: fd });
      if (!r.ok) {
        // Причину (формат, размер, лимит загрузок) отдаёт сервер — покажем её, а не общее «не удалось»
        const b = await r.json().catch(() => ({}));
        throw new Error(typeof b?.error === "string" ? b.error : "");
      }
      toast.success("Фото обновлено 📸");
      qc.invalidateQueries({ queryKey: ["user-profile"] });
      qc.invalidateQueries({ queryKey: ["auth-session"] });
      qc.invalidateQueries({ queryKey: ["trip"] });
    } catch (e) {
      toast.error("Не удалось загрузить фото", {
        description: e instanceof Error && e.message ? e.message : "Проверьте соединение и попробуйте ещё раз",
      });
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleAvatarFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void uploadAvatar(file);
    e.target.value = "";
  };

  const removeAvatar = async () => {
    try {
      const r = await fetch("/api/user", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ avatarUrl: null }),
      });
      if (!r.ok) throw new Error("remove failed");
      toast.success("Фото убрано — снова эмодзи");
      qc.invalidateQueries({ queryKey: ["user-profile"] });
      qc.invalidateQueries({ queryKey: ["auth-session"] });
      qc.invalidateQueries({ queryKey: ["trip"] });
    } catch {
      toast.error("Не удалось убрать фото");
    }
  };

  const handleSignOut = async () => {
    if (signingOut || signOut?.user !== userId) return;
    // В другом окне за это время могла появиться новая трата.
    const pending = pendingExpenseCount(userId);
    if (pending > signOut.pending) {
      setSignOut({ user: userId, pending });
      return;
    }
    setSigningOut(true);
    try {
      // Сервер узнаёт владельца по cookie до её удаления. Ошибка PushManager не блокирует выход.
      const pushFailed = !(await detachPushForSignOut());
      const r = await fetch("/api/auth/custom-signout", { method: "POST" });
      if (!r.ok) throw new Error("signout failed");
      await clearOfflineData();
      // Уходим со страницы целиком: signingOut не сбрасываем, чтобы кнопка не «ожила» до перехода
      window.location.replace(new URL(pushFailed ? "/login?push=check" : "/login", window.location.origin));
    } catch {
      // Раньше при ошибке всё равно уводило на /login, хотя сессия оставалась — и вход тут же возвращал назад
      toast.error("Не удалось выйти", { description: "Проверьте соединение и попробуйте ещё раз" });
      setSigningOut(false);
    }
  };

  const askSignOut = () => setSignOut({ user: userId, pending: pendingExpenseCount(userId) });

  const openTrip = (tripId: string) => {
    setTripId(tripId);
    ["trip", "days", "expenses", "photos", "journal", "board", "checklist", "info", "phrases", "foods", "budget-plan"]
      .forEach((key) => qc.invalidateQueries({ queryKey: [key] }));
    router.push("/");
  };

  // Сессия ещё грузится (или идёт редирект на /login) — та же оболочка со скелетоном, без отдельного
  // полноэкранного спиннера: иначе на входе были два «мигания» подряд (спиннер → шапка → контент)
  if (sessionError) return <SessionError onRetry={retrySession} />;
  const waiting = status === "loading" || status === "unauthenticated" || !userId;

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-40 bg-card border-b border-border/80 pt-[env(safe-area-inset-top)]">
        <div className="mx-auto max-w-2xl px-4 h-14 flex items-center justify-between">
          <button
            type="button"
            onClick={() => router.push("/")}
            aria-label="Назад"
            className="size-11 rounded-full grid place-items-center bg-secondary border border-border hover:bg-accent transition-colors"
          >
            <ChevronLeft className="size-5" />
          </button>
          <h1 className="font-bold text-base">Профиль</h1>
          <div className="w-11" />
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-4 pb-24 space-y-4">
        {(isError || (isPaused && !profile)) && !waiting ? (
          <div role="alert" className="py-16 text-center space-y-3">
            <div className="text-4xl">🤔</div>
            <p className="text-sm font-medium">{isPaused ? "Для загрузки профиля нужен интернет" : "Не удалось загрузить профиль"}</p>
            <button
              type="button"
              onClick={() => refetch()}
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground"
            >
              Повторить
            </button>
          </div>
        ) : waiting || isLoading || !profile ? (
          <ProfileSkeleton />
        ) : (
          <>
            <ProfileHeader profile={profile} onEdit={() => setEditOpen(true)} />

            <button type="button" className="flex w-full items-center gap-3 rounded-2xl border bg-card p-3.5 text-left transition-colors hover:bg-accent/50"
              onClick={() => setSecurityUser(userId)} aria-haspopup="dialog" aria-label="Безопасность">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                <ShieldCheck className="size-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">Безопасность</span>
                <span className="block text-xs text-muted-foreground">Пароль, вход по коду, устройства и копии</span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </button>
            <SecuritySheet key={userId} profile={profile} open={securityUser === userId}
              onOpenChange={open => setSecurityUser(open ? userId : "")} onSignOut={askSignOut} />

            {profile.isPremium ? (
              <PremiumActiveCard profile={profile} />
            ) : (
              <PremiumCTA profile={profile} onOpen={() => setPremiumOpen(true)} />
            )}

            <ProfileStats profile={profile} />

            <section aria-label="Приложение TripTrek" className="overflow-hidden rounded-2xl border border-border bg-card divide-y divide-border">
              {android}
              <InstallAppRow />
            </section>

            <AchievementsGrid
              profile={profile}
              onOpenPremium={() => setPremiumOpen(true)}
              onOpenSupport={() => document.getElementById("tt-support-card")?.scrollIntoView({ behavior: "smooth", block: "center" })}
            />

            <TripsList
              profile={profile}
              onOpenTrip={openTrip}
              onCreateTrip={() => {
                router.push("/");
                useTripStore.getState().setTripSwitcherOpen(true);
              }}
            />

            <ProfileSettings
              profile={profile}
              setPremiumOpen={setPremiumOpen}
              onReportBug={() => setBugOpen(true)}
              isAdmin={isAdmin}
              feedbackNew={adminStats?.feedback.new ?? 0}
            />

            {/* «Поддержать TripTrek»: появляется, только если админ задал реквизиты */}
            <SupportCard onReportBug={() => setBugOpen(true)} userEmail={profile.email} />

            <button
              type="button"
              onClick={askSignOut}
              className="w-full min-h-12 rounded-2xl bg-destructive/10 text-destructive border border-destructive/20 font-medium flex items-center justify-center gap-2 hover:bg-destructive/20 transition-colors active:scale-[0.98]"
            >
              <LogOut className="size-4" />
              Выйти из аккаунта
            </button>

            <p className="text-center font-mono text-[10px] uppercase tracking-widest text-muted-foreground/80 pt-1">
              TripTrek · travel passport
            </p>
          </>
        )}
      </main>

      {/* Редактирование профиля */}
      {profile && (
        <EditProfileSheet
          open={editOpen}
          onOpenChange={setEditOpen}
          profile={profile}
          uploadingAvatar={uploadingAvatar}
          onAvatarFile={handleAvatarFile}
          onRemoveAvatar={removeAvatar}
        />
      )}

      {/* Обратная связь: монтируем по клику, чтобы окно каждый раз открывалось с чистого состояния */}
      {bugOpen && <FeedbackSheet open onOpenChange={setBugOpen} />}

      {/* Подтверждение выхода */}
      {/* Пока идёт выход, окно не закрывается: иначе «ничего не происходит» до перехода, и кнопку жмут повторно */}
      <AlertDialog open={signOut?.user === userId} onOpenChange={(v) => { if (!v && !signingOut) setSignOut(null); }}>
        <AlertDialogContent className="max-w-sm rounded-3xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Выйти из аккаунта?</AlertDialogTitle>
            <AlertDialogDescription>
              {profile?.email ? `Вы сможете снова войти с адресом ${profile.email}. ` : "Вы сможете войти снова. "}
              Уведомления отключатся только на этом устройстве.
              {signOut?.user === userId && signOut.pending > 0 && (
                <span role="alert" className="mt-3 block font-medium text-destructive">
                  Трат без подтверждения сервера во всех поездках — {signOut.pending}.
                  При выходе очередь удалится с устройства. Выберите «Остаться» и проверьте очередь в «Справке» каждой поездки.
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel disabled={signingOut} className="mt-0 rounded-xl">Остаться</AlertDialogCancel>
            <AlertDialogAction
              disabled={signingOut}
              onClick={(e) => {
                e.preventDefault();
                void handleSignOut();
              }}
              className="rounded-xl bg-destructive text-white hover:bg-destructive/90"
            >
              {signingOut ? <Loader2 className="size-4 animate-spin" /> : <LogOut className="size-4" />}
              {signingOut ? "Выходим…" : signOut?.pending ? "Выйти и удалить очередь" : "Выйти"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <PremiumModal open={premiumOpen} onOpenChange={setPremiumOpen} />
    </div>
  );
}
