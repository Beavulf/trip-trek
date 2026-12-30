"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Calendar, Loader2, LogIn, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { SessionError } from "@/components/auth/session-error";
import { useAuth } from "@/hooks/use-auth";
import { useTripStore } from "@/lib/trip-store";
import { setTripId } from "@/hooks/use-trip";
import { formatTripDate } from "@/lib/trip-days";
import { trackInviteAccepted } from "@/lib/trip-analytics";
import { joinError, lookupTrip, validCodeLength } from "./invitation";

function memberLabel(n: number) {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} участник`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} участника`;
  return `${n} участников`;
}

const primary = "inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-primary px-3 py-3 font-semibold text-primary-foreground hover:bg-primary/90 motion-safe:transition-colors disabled:opacity-70";
const secondary = "inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-border px-3 py-2.5 text-sm font-medium hover:bg-muted motion-safe:transition-colors";

export function JoinForm({ initialCode, autoJoin }: { initialCode: string; autoJoin: boolean }) {
  const router = useRouter();
  const qc = useQueryClient();
  const { data: session, status, sessionError, retrySession } = useAuth();
  const [code, setCode] = useState(initialCode);
  const [submitted, setSubmitted] = useState(validCodeLength(initialCode) ? initialCode : "");
  const [needAuth, setNeedAuth] = useState(false);
  const [error, setError] = useState<string | null>(initialCode && !submitted ? joinError(400) : null);
  const canAutoJoin = useRef(autoJoin);

  // Смена текста снимает подписку на старый ключ. Даже если HTTP-запрос не успел
  // отмениться, его ответ не превратится в приглашение для нового кода.
  const lookup = useQuery({
    queryKey: ["trip-invitation", submitted],
    queryFn: ({ signal }) => lookupTrip(submitted, signal),
    enabled: !!submitted,
    retry: false,
    gcTime: 0,
    networkMode: "always",
    refetchOnWindowFocus: false,
  });
  const invitation = lookup.data;
  const preview = invitation?.trip;
  const user = session?.user;

  const { mutate: joinTrip, isPending, isSuccess } = useMutation({
    networkMode: "always",
    mutationFn: async (url: string) => {
      if (!user) return null;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName: user.name || "Я",
          emoji: user.emoji || "👤",
          color: user.color || "#94a3b8",
        }),
      }).catch(() => null);
      if (!res) throw new Error(joinError(0));
      if (res.status === 401) return null;
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.tripId) throw new Error(joinError(res.status, data?.error));
      return data;
    },
    onMutate: () => setError(null),
    onError: (reason) => setError(reason.message),
    onSuccess: (data) => {
      if (!data) {
        setNeedAuth(true);
        return;
      }
      if (!data.alreadyMember) trackInviteAccepted();
      // При клиентском возврате в SPA в кэше ещё может оставаться старый список.
      const store = useTripStore.getState();
      store.setTripSwitcherOpen(false);
      store.setPendingTripId(data.tripId);
      setTripId(data.tripId);
      store.setActiveTab("dashboard");
      void qc.invalidateQueries({ queryKey: ["trips"] });
      void qc.invalidateQueries({ queryKey: ["trip"] });
      toast.success(data.alreadyMember ? "Вы уже участвуете в этой поездке" : "Вы присоединились к поездке!");
      router.replace("/");
    },
  });
  const joining = isPending || (isSuccess && !needAuth);

  const search = (event: FormEvent) => {
    event.preventDefault();
    if (joining || lookup.isFetching || invitation) return;
    const value = code.trim();
    if (!validCodeLength(value)) {
      setError(joinError(400));
      return;
    }
    setError(null);
    if (submitted === value) void lookup.refetch();
    else setSubmitted(value);
  };

  useEffect(() => {
    if (!canAutoJoin.current || !user || status !== "authenticated" || sessionError) return;
    if (!invitation || invitation.code !== initialCode) return;
    canAutoJoin.current = false;
    joinTrip(invitation.joinUrl);
  }, [initialCode, status, sessionError, invitation, user, joinTrip]);

  const searchError = !preview && (error || (lookup.isError && lookup.error.message));
  return (
    <>
      <h1 className="text-2xl font-bold tracking-tight">Приглашение в поездку</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {preview ? "Проверьте название и даты поездки." : "Введите код из приглашения, чтобы посмотреть поездку и её участников."}
      </p>
      <form className="mt-6" onSubmit={search}>
        <label htmlFor="trip-code" className="mb-1.5 block text-sm font-medium">Код поездки</label>
        <input
          id="trip-code" name="code" type="text" value={code}
          onChange={(e) => {
            canAutoJoin.current = false;
            setCode(e.target.value);
            setSubmitted("");
            setError(null);
          }}
          disabled={joining}
          aria-invalid={!!searchError || undefined}
          aria-describedby={searchError ? "trip-code-error" : undefined}
          autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false}
          placeholder="Например, ABCD1234"
          className="w-full rounded-xl border border-input bg-background px-3 py-3 text-base tracking-wider font-mono input-mobile aria-invalid:border-destructive"
        />
        {searchError && <p id="trip-code-error" role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{searchError}</p>}
        {!preview && (
          <button type="submit" className={`${primary} mt-4`} disabled={lookup.isFetching || !code.trim()}>
            {lookup.isFetching && <Loader2 className="size-4 motion-safe:animate-spin" />}
            {lookup.isFetching ? "Ищем поездку…" : lookup.isError ? "Повторить поиск" : "Найти поездку"}
          </button>
        )}
      </form>

      {preview && invitation && (
        <div className="mt-5 space-y-4 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200">
          <div className="space-y-3 rounded-2xl bg-muted/60 p-4">
            <div className="flex items-center gap-3">
              <div aria-hidden className="grid size-12 shrink-0 place-items-center rounded-xl text-2xl" style={{ background: preview.coverColor }}>
                {preview.coverEmoji}
              </div>
              <div className="min-w-0 wrap-anywhere">
                <h2 className="font-semibold">{preview.title}</h2>
                <p className="text-sm text-muted-foreground">{preview.destination}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <Calendar className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              {formatTripDate(preview.startDate, { day: "numeric", month: "long", year: "numeric" })}
              {" · "}{preview.totalDays} дн.
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="flex -space-x-2">
                {preview.members.slice(0, 5).map((m, i) => (
                  <span key={i} className="grid size-7 place-items-center rounded-full border-2 border-background text-xs" style={{ background: m.color }} title={m.displayName}>
                    {m.emoji}
                  </span>
                ))}
              </span>
              {memberLabel(preview.members.length)}
            </div>
          </div>
          {sessionError ? (
            <SessionError onRetry={retrySession} />
          ) : status === "loading" ? (
            <p role="status" className="flex min-h-12 items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 motion-safe:animate-spin" /> Проверяем вход…
            </p>
          ) : !user || needAuth ? (
            <div className="space-y-2">
              <a href={invitation.loginUrl} className={primary}>
                <LogIn className="size-4" /> Войти и присоединиться
              </a>
              <a href={invitation.registerUrl} className={secondary}>
                <UserPlus className="size-4" /> Создать аккаунт
              </a>
              <p className="pt-1 text-center text-sm text-muted-foreground">
                После входа или регистрации вы автоматически присоединитесь к поездке.
              </p>
            </div>
          ) : (
            <button type="button" onClick={() => joinTrip(invitation.joinUrl)} disabled={joining} className={primary}>
              {joining ? <Loader2 className="size-4 motion-safe:animate-spin" /> : <ArrowRight className="size-4" />}
              {joining ? "Присоединяемся…" : "Присоединиться"}
            </button>
          )}
          {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
        </div>
      )}
      <a href="/" className="mt-4 flex min-h-11 items-center justify-center text-sm text-muted-foreground hover:text-foreground">
        На главную
      </a>
    </>
  );
}
