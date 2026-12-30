"use client";

import { useQuery } from "@tanstack/react-query";
import { createPortal } from "react-dom";
import { motion, AnimatePresence, useIsPresent, useReducedMotion } from "framer-motion";
import { Search, X, Loader2, CornerDownLeft, Clock, Trash2 } from "lucide-react";
import { useState, useEffect, useMemo, useRef } from "react";
import { useTripStore } from "@/lib/trip-store";
import { useDialogA11y } from "@/hooks/use-dialog-a11y";
import { useAuth } from "@/hooks/use-auth";
import { closeThenNavigate } from "@/lib/back-stack";
import { cn, plural } from "@/lib/utils";
import { useBackDismiss } from "@/hooks/use-back-dismiss";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { useCurrentTripId } from "@/hooks/use-trip";

interface SearchResult {
  id: string;
  type: "city" | "place" | "phrase" | "food" | "expense" | "journal" | "lodging";
  title: string;
  subtitle: string;
  meta?: string;
  icon: string;
  dayNumber?: number | null;
  cityKey?: string | null;
}

const TYPE_LABELS: Record<string, string> = {
  city: "Город",
  place: "Место",
  phrase: "Фраза",
  food: "Блюдо",
  expense: "Трата",
  journal: "Дневник",
  lodging: "Жильё",
};

const TYPE_COLORS: Record<string, string> = {
  city: "#0ea5e9",
  place: "#f97316",
  phrase: "#06b6d4",
  food: "#ef4444",
  expense: "#10b981",
  journal: "#8b5cf6",
  lodging: "#6366f1",
};

const RECENTS_KEY = "triptrek:search-recents";

function loadRecents(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    const parsed: unknown = raw && JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((term): term is string => typeof term === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
}

function saveRecent(key: string, q: string) {
  try {
    const next = [q, ...loadRecents(key).filter((x) => x !== q)].slice(0, 5);
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // приватный режим — просто не сохраняем
  }
}

/** Подсветка совпавших слов в тексте результата */
function Highlight({ text, words }: { text: string; words: string[] }) {
  if (!words.length || !text) return <>{text}</>;
  const esc = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).filter(Boolean);
  if (!esc.length) return <>{text}</>;
  const re = new RegExp(`(${esc.join("|")})`, "gi");
  const parts = text.split(re);
  const lower = new Set(words.map((w) => w.toLowerCase()));
  return (
    <>
      {parts.map((p, i) =>
        lower.has(p.toLowerCase()) ? (
          <mark key={i} className="bg-primary/20 text-foreground rounded-sm px-0.5">
            {p}
          </mark>
        ) : (
          p
        ),
      )}
    </>
  );
}

export function GlobalSearch({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  useBodyScrollLock(open);
  // «назад» на телефоне закрывает поиск, а не сворачивает приложение
  useBackDismiss(open, () => onOpenChange(false));
  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      {open && <SearchPanel close={() => onOpenChange(false)} />}
    </AnimatePresence>,
    document.body,
  );
}

function SearchPanel({ close }: { close: () => void }) {
  const present = useIsPresent();
  const reduce = useReducedMotion();
  const panel = useDialogA11y(present, close);
  const tripId = useCurrentTripId();
  const { data: session } = useAuth();
  const recentKey = [RECENTS_KEY, session?.user?.id, tripId].join(":");
  useEffect(() => {
    const viewport = window.visualViewport;
    const overlay = panel.current?.parentElement;
    if (!viewport || !overlay) return;
    // На телефоне клавиатура может перекрывать результаты, не меняя 100dvh.
    const fit = () => {
      if (viewport.scale !== 1) return;
      overlay.style.height = `${viewport.height}px`;
      overlay.style.top = `${viewport.offsetTop}px`;
    };
    fit();
    viewport.addEventListener("resize", fit);
    viewport.addEventListener("scroll", fit);
    return () => {
      viewport.removeEventListener("resize", fit);
      viewport.removeEventListener("scroll", fit);
    };
  }, [panel]);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [recents, setRecents] = useState(() => loadRecents(recentKey));
  const inputRef = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { setActiveTab, openBudget, setSelectedDay, setTripSwitcherOpen, setMapCityFilter } = useTripStore();

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 180);
    return () => clearTimeout(t);
  }, [query]);

  const term = query.trim();
  const waiting = term !== debounced;
  const { data, isLoading, isError, refetch, isPaused } = useQuery<{ results: SearchResult[] }>({
    queryKey: ["search", debounced, tripId, session?.user?.id],
    queryFn: async ({ signal }) => {
      if (!tripId) throw new Error("no trip");
      const url = `/api/search?q=${encodeURIComponent(debounced)}&tripId=${encodeURIComponent(tripId)}`;
      const r = await fetch(url, { signal });
      if (!r.ok) throw new Error("search failed");
      return r.json();
    },
    enabled: present && !!tripId && !waiting && debounced.length >= 2,
    retry: false,
  });

  // Пока пользователь печатает, Enter не должен открывать старое совпадение.
  const results = !waiting && term.length >= 2 ? data?.results ?? [] : [];

  const grouped = useMemo(() => {
    const map = new Map<string, SearchResult[]>();
    results.forEach((r) => {
      const arr = map.get(r.type) ?? [];
      arr.push(r);
      map.set(r.type, arr);
    });
    return Array.from(map.entries());
  }, [results]);

  const flatResults = grouped.flatMap(([, items]) => items);
  const queryWords = useMemo(() => debounced.toLowerCase().split(/\s+/).filter(Boolean), [debounced]);

  const changeQuery = (value: string) => {
    setSelectedIdx(0);
    setQuery(value);
    if (list.current) list.current.scrollTop = 0;
  };

  const onResultClick = (r: SearchResult) => {
    if (!present || waiting) return;
    if (term) saveRecent(recentKey, term);
    closeThenNavigate(true, close, () => navigateToResult(r));
  };

  const navigateToResult = (r: SearchResult) => {
    window.scrollTo({ top: 0, behavior: "instant" });
    if (r.type === "city" && r.cityKey) {
      setSelectedDay(null);
      setMapCityFilter(r.cityKey);
      setActiveTab("map");
    } else {
      if (r.dayNumber != null) setSelectedDay(r.dayNumber);
      else setSelectedDay(null);
      switch (r.type) {
        case "place": {
          // Иначе прежний ?day переопределит выбор из поиска при монтировании маршрута.
          const url = new URL(window.location.href);
          if (r.dayNumber != null) url.searchParams.set("day", String(r.dayNumber));
          else url.searchParams.delete("day");
          window.history.replaceState(window.history.state, "", url);
          setActiveTab("itinerary");
          break;
        }
        case "phrase":
          setActiveTab("phrases");
          break;
        case "food":
          setActiveTab("food");
          break;
        case "expense":
          openBudget("expenses");
          break;
        case "journal":
          setActiveTab("journal");
          break;
        case "lodging":
          setActiveTab("lodging");
          break;
      }
    }
  };

  const activeIndex = Math.min(selectedIdx, flatResults.length - 1);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || !flatResults.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const delta = e.key === "ArrowDown" ? 1 : -1;
      const next = Math.max(0, Math.min(activeIndex + delta, flatResults.length - 1));
      setSelectedIdx(next);
      list.current?.querySelectorAll("button")[next]?.scrollIntoView({ block: "nearest", behavior: "instant" });
    } else if (e.key === "Enter" && flatResults[activeIndex]) {
      e.preventDefault();
      onResultClick(flatResults[activeIndex]);
    }
  };

  let runningIdx = -1;
  const busy = !!tripId && term.length >= 2 && (waiting || isLoading);
  const delay = reduce ? 0 : 0.14;

  return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: delay }}
        onClick={close}
        className="fixed inset-0 z-[200] bg-black/60 flex items-start justify-center pt-[env(safe-area-inset-top)] sm:pt-[8dvh] sm:px-4"
      >
        <div
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label="Поиск по поездке"
          onClick={(e) => e.stopPropagation()}
          className="bg-card w-full sm:max-w-xl rounded-b-2xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden flex flex-col max-h-[min(100%,85dvh)]"
        >
          <div className="flex shrink-0 items-center gap-2 pl-4 pr-2 py-2 border-b border-border">
            {busy ? (
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            ) : (
              <Search className="size-5 text-muted-foreground" />
            )}
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => changeQuery(e.target.value)}
              onKeyDown={onKeyDown}
              aria-label="Поиск по поездке"
              placeholder="Поиск по поездке"
              enterKeyHint="search"
              className="min-w-0 flex-1 bg-transparent outline-none text-base input-mobile placeholder:text-muted-foreground"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  changeQuery("");
                  inputRef.current?.focus();
                }}
                aria-label="Очистить"
                className="size-11 rounded-md hover:bg-accent grid place-items-center text-muted-foreground"
              >
                <X className="size-4" />
              </button>
            )}
            <button type="button" onClick={close} aria-label="Закрыть"
              className="min-h-11 shrink-0 px-2 text-sm font-medium hover:bg-accent rounded-lg">Закрыть</button>
          </div>

          <div ref={list} className="min-h-0 max-h-[60dvh] overscroll-contain overflow-y-auto" aria-busy={busy}>
            {!tripId ? (
              <div className="px-4 py-8 text-center space-y-3">
                <p className="text-sm font-medium">Нет активной поездки</p>
                <p className="text-xs text-muted-foreground">Поиск работает внутри выбранной поездки</p>
                <button
                  type="button"
                  onClick={() => {
                    closeThenNavigate(true, close, () => setTripSwitcherOpen(true));
                  }}
                  className="inline-flex min-h-11 items-center rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground"
                >
                  Мои поездки →
                </button>
              </div>
            ) : query.trim().length < 2 ? (
              <div className="px-4 py-6">
                {recents.length > 0 ? (
                  <>
                    <div className="flex items-center justify-between mb-2.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        <Clock className="size-3" /> Недавние запросы
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          try { localStorage.removeItem(recentKey); } catch { /* Хранилище недоступно */ }
                          setRecents([]);
                        }}
                        className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground min-h-8 px-1.5"
                        aria-label="Очистить историю поиска"
                      >
                        <Trash2 className="size-3" /> Очистить
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {recents.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => { changeQuery(r); inputRef.current?.focus(); }}
                          className="min-h-11 max-w-full truncate px-3 rounded-full bg-muted hover:bg-accent text-sm font-medium transition-colors"
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="text-center text-sm text-muted-foreground py-2">
                    <p>Введите хотя бы два символа</p>
                    <p className="text-xs mt-1 text-muted-foreground/80">
                      Города, места, жильё, траты, записи, блюда и фразы
                    </p>
                  </div>
                )}
              </div>
            ) : busy ? (
              <div role="status" className="py-8 text-center text-sm text-muted-foreground">Ищем в поездке…</div>
            ) : isPaused && !data ? (
              <div role="status" className="px-4 py-8 text-center text-sm text-muted-foreground">Поиск продолжится, когда появится интернет.</div>
            ) : isError ? (
              <div className="px-4 py-8 text-center space-y-3">
                <p className="text-sm font-medium">Не удалось выполнить поиск</p>
                <button
                  type="button"
                  onClick={() => refetch()}
                  className="inline-flex min-h-11 items-center rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground"
                >
                  Повторить
                </button>
              </div>
            ) : results.length === 0 && !busy ? (
              <div className="px-4 py-8 text-center text-sm text-muted-foreground [overflow-wrap:anywhere]">
                Ничего не найдено по запросу «{query}»
              </div>
            ) : (
              <div className="py-2">
                {grouped.map(([type, items]) => (
                  <div key={type} className="mb-1">
                    <div className="px-4 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground/80 flex items-center gap-1.5">
                      <span className="size-1.5 rounded-full" style={{ background: TYPE_COLORS[type] }} />
                      {TYPE_LABELS[type]} ({items.length})
                    </div>
                    {items.map((r) => {
                      runningIdx++;
                      const idx = runningIdx;
                      const selected = idx === activeIndex;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => onResultClick(r)}
                          data-search-active={selected}
                          onPointerMove={(event) => { if (event.pointerType === "mouse" && !selected) setSelectedIdx(idx); }}
                          className={cn(
                            "w-full flex items-center gap-3 px-4 py-3 text-left transition-colors min-h-11",
                            selected ? "bg-accent" : "hover:bg-accent/50"
                          )}
                        >
                          <div
                            className="size-9 rounded-lg grid place-items-center text-lg shrink-0"
                            style={{ background: `${TYPE_COLORS[type]}22` }}
                          >
                            {r.icon}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium line-clamp-2 [overflow-wrap:anywhere]">
                              <Highlight text={r.title} words={queryWords} />
                            </div>
                            {r.subtitle && (
                              <div className="text-xs text-muted-foreground truncate">
                                <Highlight text={r.subtitle} words={queryWords} />
                              </div>
                            )}
                          </div>
                          {r.meta && r.meta !== TYPE_LABELS[r.type] && (
                            <div className="max-w-[28%] text-right text-xs text-muted-foreground [overflow-wrap:anywhere]">{r.meta}</div>
                          )}
                          {selected && (
                            <CornerDownLeft className="size-3.5 text-muted-foreground shrink-0 hidden sm:block" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className={cn("px-4 py-2 border-t border-border items-center justify-between text-xs text-muted-foreground", results.length ? "flex" : "hidden sm:flex")}>
            <div className="hidden sm:flex items-center gap-3">
              <span className="flex items-center gap-1">
                <kbd className="px-1.5 py-0.5 rounded bg-muted text-[10px]">↑↓</kbd> навигация
              </span>
              <span className="flex items-center gap-1">
                <kbd className="px-1.5 py-0.5 rounded bg-muted text-[10px]">↵</kbd> выбрать
              </span>
              <span className="flex items-center gap-1">
                <kbd className="px-1.5 py-0.5 rounded bg-muted text-[10px]">esc</kbd> закрыть
              </span>
            </div>
            <span className="sm:ml-auto">
              {results.length > 0 && `${results.length} ${plural(results.length, "результат", "результата", "результатов")}`}
            </span>
          </div>
        </div>
      </motion.div>
  );
}
