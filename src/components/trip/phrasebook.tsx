"use client";

import { useTabState } from "./tab-memory";

import { useIsOnline } from "@/hooks/use-is-online";

import { useAuth } from "@/hooks/use-auth";
import { SectionCover, coverAction, coverSecondary } from "./section-cover";

// «Фразы» — карманный разговорник поездки.
// Тап по фразе → крупный экран «покажи местному», 🔊 — голос телефона,
// ⋯ — копировать/перевести/править. Плюс флешкарт-тренажёр и свои фразы.

import { memo, useMemo, useState } from "react";
import { usePhrases, useTogglePhraseFavorite, useGeneratePhrases, useAiGenerate, useDeletePhraseGroup, useTrip, useCurrentTripId, type Phrase } from "@/hooks/use-trip";
import { GroupedList } from "./grouped-list";
import { phraseList } from "./phrases/phrase-list";
import {
  Languages,
  Search,
  Star,
  Volume2,
  Loader2,
  Download,
  Plus,
  GraduationCap,
  MoreHorizontal,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { cn, plural } from "@/lib/utils";
import { detectLanguage, guessPackLanguage, phraseLanguages } from "@/lib/language-detect";
import { useTripStore } from "@/lib/trip-store";
import { MobileBottomSheet } from "./mobile-bottom-sheet";
import { ShowCard } from "./phrases/ShowCard";
import { TrainerSheet } from "./phrases/TrainerSheet";
import { PhraseActionsSheet } from "./phrases/PhraseActionsSheet";
import { AddPhraseSheet } from "./phrases/AddPhraseSheet";
import { CATEGORIES, LANGUAGES, categoryMeta, codeFromLangName, langBadge, pronunciationLabel } from "./phrases/constants";
import { speakPhrase } from "./phrases/shared";

export function Phrasebook() {
  const online = useIsOnline();
  const { data: trip, isPaused: tripPaused, error: tripError, refetch: refetchTrip } = useTrip();
  const tripId = useCurrentTripId();
  const { data: session } = useAuth();
  const role = trip?.participants.find((p) => p.id === session?.user?.id)?.role;
  const canEdit = online && (role === "member" || role === "owner");
  const setTripSwitcherOpen = useTripStore((s) => s.setTripSwitcherOpen);
  const { data: phrases, isLoading, isPaused, error: phrasesError, refetch: refetchPhrases } = usePhrases();
  const generate = useGeneratePhrases();
  const ai = useAiGenerate();
  const { mutate: toggle, isPending: toggling } = useTogglePhraseFavorite();

  const [category, setCategory] = useTabState("category", "all");
  const [query, setQuery] = useTabState("query", "");
  const [favOnly, setFavOnly] = useTabState("favOnly", false);
  const [showId, setShowId] = useState<string | null>(null);
  const [trainerOpen, setTrainerOpen] = useState(false);
  const [actionsId, setActionsId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [selectedLang, setSelectedLang] = useState("en");
  // Какой язык показывать: "all" — все языки вперемешку
  const [langFilter, setLangFilter] = useTabState("langFilter", "all");

  const totalCount = phrases?.length ?? 0;
  const favCount = useMemo(() => phrases?.filter((p) => p.favorite).length ?? 0, [phrases]);

  // Язык пакета — по первой фразе (для обложки и подписей)
  const coverPhrase = useMemo(
    () => phrases?.find((p) => p.category === "basics") ?? phrases?.[0],
    [phrases]
  );
  const lang = coverPhrase ? detectLanguage(coverPhrase.cn, coverPhrase.language) : null;
  const langName = lang ? lang.langName.charAt(0).toUpperCase() + lang.langName.slice(1) : null;

  // Угадываем язык набора по направлению поездки — стартовый выбор в шторке загрузки
  const guessLang = useMemo(() => guessPackLanguage(trip?.trip?.destination || ""), [trip]);

  // Язык пакета для ИИ-действий: по фразам, фолбэк — направление поездки
  const packLanguage = langFilter !== "all" && langFilter ? langFilter : lang?.langPrefix ?? guessLang;
  const packLangName = phraseLanguages.find((l) => l.code === packLanguage)?.label;
  const multiLang = useMemo(
    () => new Set((phrases ?? []).map((p) => p.language).filter(Boolean)).size >= 2,
    [phrases]
  );

  // «Ещё фразы раздела» — ИИ дописывает разговорник в поездке
  const handleMorePhrases = async () => {
    if (!tripId) return;
    try {
      const r = await ai.mutateAsync({ tripId, mode: "more", language: packLanguage, languageName: packLangName, category, count: 8 });
      toast.success(`ИИ добавил ${r.created} ${plural(r.created, "фразу", "фразы", "фраз")}`);
    } catch (err) {
      toast.error("ИИ не смог добавить фразы", { description: err instanceof Error ? err.message : undefined });
    }
  };

  const searching = query.trim() !== "";
  const { filtered, groups, grouped, counts } = useMemo(
    () => phraseList(phrases ?? [], { langFilter, favOnly, query, category }),
    [phrases, langFilter, favOnly, query, category]
  );
  // При удалении или вставке фразы другим участником сохраняем именно открытую карточку.
  const showIndex = showId === null ? -1 : filtered.findIndex((p) => p.id === showId);
  if (showId && !isLoading && showIndex < 0) setShowId(null);

  // Языки в разговорнике с количеством фраз: это и фильтр «какой язык показать»,
  // и список «Уже загружены» в шторке «Загрузить набор»
  const langOptions = useMemo(() => {
    const counts = new Map<string, number>();
    (phrases ?? []).forEach((p) => {
      const code = p.language || "";
      counts.set(code, (counts.get(code) ?? 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => b.count - a.count);
  }, [phrases]);
  const packs = langOptions;
  const showLangRail = langOptions.length >= 2;
  const langLabel = (code: string) =>
    code === "" ? "Без языка" : phraseLanguages.find((l) => l.code === code)?.label ?? code;
  const activeLangName = langFilter === "all" ? null : langLabel(langFilter);

  const hasFilters = searching || favOnly || category !== "all" || langFilter !== "all";
  const actionsPhrase = actionsId ? phrases?.find((p) => p.id === actionsId) ?? null : null;
  if (actionsId && !isLoading && !actionsPhrase) setActionsId(null);

  const handleGenerate = async () => {
    if (!tripId) return;
    try {
      const result = await generate.mutateAsync({ tripId, language: selectedLang });
      if (result.created === 0) {
        toast.info(result.message || "Фразы уже существуют", { description: `Всего: ${result.total}` });
      } else {
        toast.success(`Создано ${result.created} ${plural(result.created, "фраза", "фразы", "фраз")}`, {
          description: LANGUAGES.find((l) => l.code === selectedLang)?.label,
        });
      }
      setGenerateOpen(false);
    } catch (err) {
      toast.error("Не удалось загрузить фразы", {
        description: err instanceof Error ? err.message : "Попробуйте ещё раз",
      });
    }
  };

  if (!tripId) {
    return (
      <div className="space-y-4 animate-fade-up pb-20">
        <div className="rounded-3xl bg-gradient-to-br from-indigo-600 to-sky-500 p-5 text-center text-white shadow-xl">
          <div className="mb-3 text-5xl">💬</div>
          <h1 className="text-xl font-bold">Нет активной поездки</h1>
          <p className="mt-1 text-sm text-white/80">Создай или выбери поездку</p>
          <button
            type="button"
            onClick={() => setTripSwitcherOpen(true)}
            className="mt-4 min-h-11 rounded-xl bg-white/20 px-4 py-3 text-sm font-medium backdrop-blur active:scale-95"
          >
            Мои поездки →
          </button>
        </div>
      </div>
    );
  }

  if ((!trip && tripPaused) || (!phrases && isPaused)) {
    return <p role="status" className="mx-auto max-w-sm py-12 text-center text-sm text-muted-foreground">Для загрузки разговорника нужен интернет. Данные появятся, когда связь восстановится.</p>;
  }
  if (tripError) {
    return (
      <div className="space-y-2 py-16 text-center text-muted-foreground">
        <div className="text-3xl">🤔</div>
        <p className="text-sm font-medium">Не удалось загрузить поездку</p>
        <button
          type="button"
          onClick={() => refetchTrip()}
          className="mt-2 min-h-11 rounded-lg bg-primary px-3 py-2 text-xs text-primary-foreground"
        >
          Обновить
        </button>
      </div>
    );
  }

  if (phrasesError) {
    return (
      <div className="space-y-2 py-16 text-center text-muted-foreground">
        <div className="text-3xl">💬</div>
        <p className="text-sm font-medium">Не удалось загрузить фразы</p>
        <button
          type="button"
          onClick={() => refetchPhrases()}
          className="mt-2 min-h-11 rounded-lg bg-primary px-3 py-2 text-xs text-primary-foreground"
        >
          Обновить
        </button>
      </div>
    );
  }

  if (!trip || (isLoading && !phrases)) {
    return <PhraseSkeleton />;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4 pb-20 [overflow-wrap:anywhere]">
      <SectionCover scene="phrases"
        label={multiLang ? `Разговорник · ${langOptions.length} ${plural(langOptions.length, "язык", "языка", "языков")}` : "Разговорник"}
        title={totalCount ? `${activeLangName || (!multiLang && langName) || "Фразы"} в дорогу` : "Фразы в дорогу"}
        caption={totalCount ? `${totalCount} ${plural(totalCount, "фраза", "фразы", "фраз")} · в избранном ${favCount}` :
          canEdit ? "Выберите язык для всей группы или добавьте свой перевод." : "Здесь появятся фразы, которые добавят участники."}>
        {canEdit && <>
          <button type="button" className={coverAction} aria-label={totalCount ? "Ещё язык" : "Загрузить набор"}
            onClick={() => { setSelectedLang(guessLang); setGenerateOpen(true); }}>
            <Download className="size-4" /> {totalCount ? "Ещё язык" : <span><span className="sm:hidden">Набор</span><span className="hidden sm:inline">Загрузить набор</span></span>}
          </button>
          <button type="button" className={coverSecondary} onClick={() => setAddOpen(true)}>
            <Plus className="size-4" /> Своя фраза
          </button>
        </>}
        {totalCount > 0 && <button type="button" className={coverSecondary} onClick={() => {
          if (!filtered.length) return toast.info("Сбросьте фильтры, чтобы начать тренировку.");
          setTrainerOpen(true);
        }}>
          <GraduationCap className="size-4" /> Тренажёр
        </button>}
      </SectionCover>

      {totalCount > 0 && (
        <>
          {/* Поиск + только избранные */}
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Поиск по всем разделам…"
                className="w-full rounded-xl border border-input bg-card py-2.5 pl-9 pr-3 text-base sm:text-sm"
              />
            </div>
            <button
              type="button"
              onClick={() => setFavOnly((v) => !v)}
              aria-label={favOnly ? "Показать все фразы" : "Только избранные"}
              aria-pressed={favOnly}
              className={cn(
                "relative grid size-11 shrink-0 place-items-center rounded-xl border transition-colors",
                favOnly
                  ? "border-amber-500 bg-amber-400 text-amber-950"
                  : "border-border bg-card text-muted-foreground hover:bg-accent"
              )}
              title="Только избранные"
            >
              <Star className={cn("size-5", favOnly && "fill-current")} />
              {favCount > 0 && (
                <span className="absolute -right-1 -top-1 grid min-h-5 min-w-5 place-items-center rounded-full bg-amber-400 px-1 text-[11px] font-bold text-amber-950">
                  {favCount}
                </span>
              )}
            </button>
          </div>

          {/* Языки: выбор «что показывать сейчас» — появляется, когда язык не один */}
          {showLangRail && (
            <>
              <div className="chip-rail no-scrollbar">
                <button
                  type="button"
                  onClick={() => setLangFilter("all")}
                  aria-label="Показать все языки"
                  aria-pressed={langFilter === "all"}
                  className={cn(
                    "flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent px-3 py-1.5 text-xs font-medium transition-colors",
                    langFilter === "all" ? "bg-primary text-primary-foreground" : "border border-border bg-card hover:bg-accent"
                  )}
                >
                  Все языки
                  <span className={cn("tabular-nums", langFilter === "all" ? "text-primary-foreground" : "text-muted-foreground")}>
                    {phrases?.length ?? 0}
                  </span>
                </button>
                {langOptions.map(({ code, count }) => {
                  const active = langFilter === code;
                  return (
                    <button
                      key={code || "none"}
                      type="button"
                      onClick={() => setLangFilter(code)}
                      aria-label={`Показать только: ${langLabel(code)}`}
                      aria-pressed={active}
                      className={cn(
                        "flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent px-3 py-1.5 text-xs font-medium transition-colors",
                        active ? "bg-primary text-primary-foreground" : "border border-border bg-card hover:bg-accent"
                      )}
                    >
                      <span aria-hidden>{langBadge(code) ?? "💬"}</span> {langLabel(code)}
                      <span className={cn("tabular-nums", active ? "text-primary-foreground" : "text-muted-foreground")}>{count}</span>
                    </button>
                  );
                })}
              </div>
              <p className="-mt-2 px-1 text-[11px] text-muted-foreground">
                Выберите язык, чтобы оставить только его фразы.
              </p>
            </>
          )}

          {/* Разделы — скрываем в режиме поиска */}
          {!searching && (
            <div className="chip-rail no-scrollbar">
              {CATEGORIES.map((c) => {
                const active = category === c.key;
                const count = counts.get(c.key) ?? 0;
                return (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setCategory(c.key)}
                    aria-label={`Раздел: ${c.label}`}
                    aria-pressed={active}
                    className={cn(
                      "flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent px-3 py-1.5 text-xs font-medium transition-colors",
                      active ? "bg-primary text-primary-foreground" : "border-border bg-card hover:bg-accent"
                    )}
                  >
                    <span>{c.emoji}</span> {c.label}
                    <span className={cn("tabular-nums", active ? "text-primary-foreground" : "text-muted-foreground")}>{count}</span>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Список */}
      {totalCount === 0 ? (
        <div className="space-y-2 px-2 py-2">
          <h2 className="font-semibold">Как пользоваться</h2>
          <p className="text-sm leading-6 text-muted-foreground">Нажмите на фразу, чтобы показать перевод крупно. «Слушать» произнесёт её вслух, если на телефоне установлен голос для этого языка.</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border-2 border-dashed border-border py-12 text-center">
          <div className="text-3xl">{favOnly && !searching ? "⭐" : "🔍"}</div>
          <p className="mt-2 text-sm text-muted-foreground">
            {searching
              ? "Ничего не найдено"
              : favOnly
                ? "В избранном пока нет фраз"
                : "В этом разделе пусто"}
          </p>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setFavOnly(false);
                setCategory("all");
                setLangFilter("all");
              }}
              className="mt-3 min-h-11 rounded-lg bg-primary px-3 py-2 text-xs text-primary-foreground"
            >
              Сбросить фильтры
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {searching && (
            <p className="text-[11px] text-muted-foreground px-1">
              Ищем по всем разделам · найдено {filtered.length} {plural(filtered.length, "фраза", "фразы", "фраз")}
            </p>
          )}
          <GroupedList groups={groups} filterKey={JSON.stringify([tripId, query, langFilter, favOnly, category])}>
            {({ key, items, count }) => {
              const meta = categoryMeta(key);
              return (
                <div key={key}>
                  {grouped && (
                    <div className="mb-2 flex items-center gap-2">
                      <span className="text-sm font-semibold" style={{ color: meta?.color }}>
                        {meta?.emoji ?? "💬"} {meta?.label ?? "Другие фразы"}
                      </span>
                      <span className="text-[11px] text-muted-foreground tabular-nums">{count}</span>
                      <div className="h-px flex-1 bg-border" />
                    </div>
                  )}
                  <div className="space-y-2">
                    {items.map((p) => (
                      <PhraseCard
                        key={p.id}
                        phrase={p}
                        onShow={setShowId}
                        onActions={setActionsId}
                        toggle={toggle}
                        toggling={toggling}
                        canEdit={canEdit}
                        showLang={multiLang && langFilter === "all"}
                      />
                    ))}
                  </div>
                </div>
              );
            }}
          </GroupedList>
          {/* Дописать раздел через ИИ — сценарий «уже в стране, нужны ещё фразы» */}
          {canEdit && !searching && category !== "all" && (
            <button
              type="button"
              onClick={handleMorePhrases}
              disabled={ai.isPending}
              className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border text-xs font-medium text-muted-foreground transition-colors active:scale-[0.98] disabled:opacity-50"
            >
              {ai.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5 text-indigo-500" />}
              {ai.isPending ? "ИИ сочиняет…" : `Ещё фразы раздела через ИИ${packLangName ? ` · ${packLangName.toLowerCase()}` : ""}`}
            </button>
          )}
        </div>
      )}

      {totalCount > 0 && <p className="px-2 text-sm text-muted-foreground">
        Нажмите на фразу, чтобы показать перевод крупно. Избранное общее для всей группы.
      </p>}

      {/* Оверлеи */}
      {showIndex >= 0 && (
        <ShowCard
          phrases={filtered}
          index={showIndex}
          onIndexChange={(next) => setShowId(filtered[next]?.id ?? null)}
          onClose={() => setShowId(null)}
        />
      )}
      <TrainerSheet open={trainerOpen} onOpenChange={setTrainerOpen} pool={filtered} />
      <PhraseActionsSheet key={actionsPhrase?.id ?? ""} canEdit={canEdit} phrase={actionsPhrase} onOpenChange={(v) => !v && setActionsId(null)} onShowBig={(p) => setShowId(p.id)} />
      <AddPhraseSheet
        open={canEdit && addOpen}
        onOpenChange={setAddOpen}
        tripId={tripId}
        defaultCategory={category !== "all" ? category : "basics"}
        language={packLanguage}
        languageName={packLangName}
      />
      <GenerateSheet
        open={canEdit && generateOpen}
        onOpenChange={setGenerateOpen}
        tripId={tripId}
        selectedLang={selectedLang}
        setSelectedLang={setSelectedLang}
        onGenerate={handleGenerate}
        isGenerating={generate.isPending}
        packs={packs}
      />
    </div>
  );
}

/* Шторка загрузки набора: 9 языков офлайн-паками + любой язык через ИИ + удаление паков */
function GenerateSheet({
  open,
  onOpenChange,
  tripId,
  selectedLang,
  setSelectedLang,
  onGenerate,
  isGenerating,
  packs,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  tripId: string;
  selectedLang: string;
  setSelectedLang: (v: string) => void;
  onGenerate: () => void;
  isGenerating: boolean;
  packs: { code: string; count: number }[];
}) {
  const ai = useAiGenerate();
  const deleteGroup = useDeletePhraseGroup();
  const [aiLang, setAiLang] = useState("");
  const [confirmLang, setConfirmLang] = useState<string | null>(null);

  const packLabel = (code: string) => {
    if (!code) return "Без языка (старые наборы)";
    return LANGUAGES.find((l) => l.code === code)?.label ?? code;
  };

  const handleDeleteGroup = async (code: string) => {
    try {
      const r = await deleteGroup.mutateAsync({ tripId, language: code });
      toast.success(`Удалено ${r.deleted} ${plural(r.deleted, "фраза", "фразы", "фраз")}`, {
        description: packLabel(code),
      });
      setConfirmLang(null);
    } catch (err) {
      toast.error("Не удалось удалить набор", { description: err instanceof Error ? err.message : undefined });
    }
  };

  const handleAiPack = async () => {
    const name = aiLang.trim();
    if (!name || !tripId) return;
    const { code } = codeFromLangName(name);
    try {
      const r = await ai.mutateAsync({ tripId, mode: "pack", language: code, languageName: name, count: 24 });
      toast.success(`ИИ собрал ${r.created} ${plural(r.created, "фразу", "фразы", "фраз")} — «${name}»`);
      onOpenChange(false);
    } catch (err) {
      toast.error("ИИ не смог собрать набор", { description: err instanceof Error ? err.message : undefined });
    }
  };

  return (
    <MobileBottomSheet
      open={open}
      onOpenChange={(v) => {
        if (!v) setConfirmLang(null);
        onOpenChange(v);
      }}
      title="Загрузить набор"
      titleIcon={<Download className="size-5 text-primary" />}
    >
      <div className="space-y-3">
        {/* Загруженные паки — можно удалить группой целиком */}
        {packs.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Уже загружены:</p>
            {packs.map(({ code, count }) => (
              <div key={code || "none"} className="flex items-center gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2">
                <span className="flex-1 min-w-0 text-sm truncate">
                  {packLabel(code)} <span className="text-xs text-muted-foreground tabular-nums">· {count} {plural(count, "фраза", "фразы", "фраз")}</span>
                </span>
                {confirmLang === code ? (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleDeleteGroup(code)}
                      disabled={deleteGroup.isPending}
                      className="min-h-9 rounded-lg bg-red-500 px-3 text-xs font-medium text-white active:scale-95 disabled:opacity-50"
                    >
                      {deleteGroup.isPending ? "…" : "Удалить"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmLang(null)}
                      className="min-h-9 rounded-lg bg-secondary px-3 text-xs"
                    >
                      Нет
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmLang(code)}
                    aria-label={`Удалить набор: ${packLabel(code)}`}
                    title="Удалить набор целиком"
                    className="grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-red-500/10 hover:text-red-500 active:scale-90"
                  >
                    <Trash2 className="size-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        <p className="text-sm text-muted-foreground">
          Готовые наборы — мгновенно и работают офлайн: приветствия, еда, транспорт, покупки, экстренные.
        </p>
        <div className="grid grid-cols-3 gap-2">
          {LANGUAGES.map((l) => (
            <button
              key={l.code}
              type="button"
              onClick={() => setSelectedLang(l.code)}
              aria-label={`Язык: ${l.label}`}
              aria-pressed={selectedLang === l.code}
              className={cn(
                "flex min-h-[56px] flex-col items-center justify-center gap-0.5 rounded-xl border-2 p-2 transition-all active:scale-95",
                selectedLang === l.code ? "border-primary bg-primary/5" : "border-border hover:border-primary/30"
              )}
            >
              <span className="text-xl">{l.emoji}</span>
              <span className="text-[10px] font-medium">{l.label}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={onGenerate}
          disabled={isGenerating}
          className="flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-primary text-sm font-medium text-primary-foreground active:scale-[0.98] transition-transform disabled:opacity-50"
        >
          {isGenerating ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
          {isGenerating ? "Загружаем…" : `Загрузить ${LANGUAGES.find((l) => l.code === selectedLang)?.label ?? ""}`}
        </button>

        {/* Любой язык, которого нет в паках, — собирает ИИ */}
        <div className="space-y-2 border-t border-border pt-3">
          <label className="text-xs font-medium text-muted-foreground" htmlFor="ai-lang">
            Нет в списке? Любой язык соберёт ИИ ✨
          </label>
          <div className="flex gap-2">
            <input
              id="ai-lang"
              value={aiLang}
              onChange={(e) => setAiLang(e.target.value)}
              maxLength={30}
              placeholder="Например: грузинский"
              className="min-w-0 flex-1 rounded-xl border border-input bg-card px-3 py-2.5 text-base"
            />
            <button
              type="button"
              onClick={handleAiPack}
              disabled={!aiLang.trim() || ai.isPending}
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-4 text-sm font-medium text-white active:scale-95 transition-transform disabled:opacity-40"
            >
              {ai.isPending ? <Loader2 className="size-4 animate-spin" /> : <Sparkles className="size-4" />}
              {ai.isPending ? "Сочиняем…" : "Собрать"}
            </button>
          </div>
          <p className="text-[10px] text-muted-foreground">
            ~24 фразы по всем разделам. Нужен интернет — потом фразы работают офлайн.
          </p>
        </div>
      </div>
    </MobileBottomSheet>
  );
}

/* Карточка фразы: тап по контенту — показать крупно, снизу — быстрые действия */
const PhraseCard = memo(function PhraseCard({
  phrase,
  toggling,
  onShow,
  onActions,
  toggle,
  canEdit,
  showLang,
}: {
  phrase: Phrase;
  toggling: boolean;
  onShow: (id: string) => void;
  onActions: (id: string) => void;
  canEdit: boolean;
  toggle: ReturnType<typeof useTogglePhraseFavorite>["mutate"];
  showLang?: boolean;
}) {
  const [speaking, setSpeaking] = useState(false);
  const meta = categoryMeta(phrase.category);
  const lang = detectLanguage(phrase.cn, phrase.language);
  const langFlag = showLang ? langBadge(phrase.language) : null;

  return (
    <div
      className="relative overflow-hidden rounded-2xl border border-border bg-card transition-shadow"
    >
      <div className="absolute bottom-0 left-0 top-0 w-1" style={{ background: meta?.color ?? "#94a3b8" }} />

      {/* Тап — показать крупно */}
      <button
        type="button"
        onClick={() => onShow(phrase.id)}
        aria-label={`Показать крупно: ${phrase.ru}`}
        className="block w-full pb-2.5 pl-4 pr-3 pt-3 text-left active:bg-accent/50 transition-colors"
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className="inline-block rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide"
            style={{ background: `${meta?.color}18`, color: meta?.color }}
          >
            {meta?.emoji} {meta?.label}
          </span>
          {langFlag && <span className="text-xs shrink-0" title="Язык фразы">{langFlag}</span>}
          {phrase.favorite && <Star className="size-3.5 shrink-0 fill-current text-amber-500" />}
        </div>
        <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2">
          <span className="text-2xl font-bold leading-tight break-words">{phrase.cn}</span>
          {phrase.pinyin && <span className="text-sm italic text-muted-foreground">{phrase.pinyin}</span>}
        </div>
        <p className="mt-1 text-sm text-foreground/80">{phrase.ru}</p>
        <p className="mt-0.5 text-[10px] text-muted-foreground/80">{pronunciationLabel(lang.langPrefix)}</p>
      </button>

      {/* Действия */}
      <div className="flex items-center gap-2 border-t border-border py-2 pl-4 pr-2">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (speaking) return;
            speakPhrase(phrase.cn, { language: phrase.language, onStart: () => setSpeaking(true), onEnd: () => setSpeaking(false) });
          }}
          disabled={speaking}
          aria-label={speaking ? "Произносим…" : "Произнести фразу"}
          className={cn(
            "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-3 transition-all active:scale-95 disabled:opacity-60",
            speaking ? "animate-pulse bg-primary text-primary-foreground" : "bg-primary/10 text-primary"
          )}
        >
          <Volume2 className="size-4 shrink-0" />
          <span className="text-xs font-medium">{speaking ? "Играет…" : "Слушать"}</span>
        </button>
        {canEdit && <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggle(
              { id: phrase.id, favorite: !phrase.favorite },
              { onError: (err) => toast.error("Не удалось обновить избранное", { description: err instanceof Error ? err.message : undefined }) }
            );
          }}
          disabled={toggling}
          aria-label={phrase.favorite ? "Убрать из избранного" : "Добавить в избранное"}
          aria-pressed={phrase.favorite}
          className={cn(
            "grid size-11 shrink-0 place-items-center rounded-xl transition-all active:scale-90 disabled:opacity-50",
            phrase.favorite ? "bg-amber-500 text-white" : "bg-muted text-muted-foreground"
          )}
        >
          <Star className={cn("size-5", phrase.favorite && "fill-current")} />
        </button>}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onActions(phrase.id);
          }}
          aria-label={canEdit ? "Ещё действия: копировать, перевести, изменить" : "Ещё действия: копировать, перевести"}
          className="grid size-11 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground transition-all active:scale-90"
        >
          <MoreHorizontal className="size-5" />
        </button>
      </div>
    </div>
  );
});

/* Скелет загрузки */
function PhraseSkeleton() {
  return (
    <div className="space-y-4 animate-fade-up pb-20">
      <div className="h-44 animate-pulse rounded-3xl bg-muted" />
      <div className="h-11 animate-pulse rounded-xl bg-muted" />
      <div className="flex gap-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-9 w-20 animate-pulse rounded-full bg-muted" />
        ))}
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-2 rounded-2xl border border-border p-4">
          <div className="h-3 w-16 animate-pulse rounded bg-muted" />
          <div className="h-7 w-32 animate-pulse rounded bg-muted" />
          <div className="h-4 w-40 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}
