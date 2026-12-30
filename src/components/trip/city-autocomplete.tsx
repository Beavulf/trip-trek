"use client";

import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Search, Loader2, MapPin, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface CityResult {
  id: number;
  name: string;
  country: string;
  countryCode: string;
  region: string;
  lat: number;
  lng: number;
  timezone: string;
  language: string;
  flag: string;
  label: string;
}

interface CityAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  onSelect: (city: CityResult) => void;
  placeholder?: string;
  className?: string;
  /** Для связи <label for> с инпутом */
  id?: string;
}

export function CityAutocomplete({
  value,
  onChange,
  onSelect,
  placeholder = "Начни вводить город…",
  className,
  id,
}: CityAutocompleteProps) {
  const [query, setQuery] = useState(value);
  const [results, setResults] = useState<CityResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [selected, setSelected] = useState<CityResult | null>(null);
  const [notice, setNotice] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  // Пока человек печатает, медленный ответ по прошлому городу может прийти последним.
  useEffect(() => {
    if (query.trim().length < 2 || (selected && query === selected.name)) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/city-search?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal });
        if (!r.ok) throw new Error();
        const data = await r.json();
        if (controller.signal.aborted) return;
        const cities = Array.isArray(data.results) ? data.results : [];
        setResults(cities);
        setNotice(cities.length ? "" : "Город не найден. Попробуйте другое название.");
      } catch {
        if (!controller.signal.aborted) setNotice("Не удалось найти город. Проверьте соединение и повторите поиск.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, selected]);

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setShowResults(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  const handleSelect = (city: CityResult) => {
    setSelected(city);
    setQuery(city.name);
    setShowResults(false);
    onChange(city.name);
    onSelect(city);
  };

  const handleClear = () => {
    setSelected(null);
    setQuery("");
    onChange("");
    setResults([]);
    setLoading(false);
    setNotice("");
  };

  return (
    <div ref={containerRef} className={cn("relative", className)}>
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground pointer-events-none" />
        <input
          id={id}
          type="text"
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setNotice("");
            setResults([]);
            setLoading(e.target.value.trim().length >= 2);
            setShowResults(true);
            onChange(e.target.value);
            setSelected(null);
          }}
          onFocus={() => results.length > 0 && setShowResults(true)}
          placeholder={placeholder}
          className="w-full rounded-xl border border-input bg-background pl-10 pr-10 py-2.5 text-base"
        />
        {loading && (
          <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 size-4 animate-spin text-muted-foreground" />
        )}
        {!loading && query && (
          <button
            type="button"
            onClick={handleClear}
            aria-label="Очистить"
            className="absolute right-3 top-1/2 -translate-y-1/2 size-6 grid place-items-center text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      {notice && <p role="status" className="mt-2 text-sm text-muted-foreground">{notice}</p>}
      <AnimatePresence>
        {showResults && results.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.15 }}
            className="absolute z-50 mt-1 w-full bg-card border border-border rounded-xl shadow-lg overflow-hidden max-h-72 overflow-y-auto"
          >
            {results.map((city) => (
              <button
                type="button" key={city.id}
                onClick={() => handleSelect(city)}
                className="w-full flex items-center gap-3 p-2.5 hover:bg-accent transition-colors text-left border-b border-border last:border-0"
              >
                <span className="text-2xl shrink-0">{city.flag}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium truncate">{city.name}</div>
                  <div className="text-[11px] text-muted-foreground flex items-center gap-1">
                    <MapPin className="size-2.5" />
                    {city.region && `${city.region}, `}{city.country}
                  </div>
                </div>
                <span className="text-[10px] text-muted-foreground uppercase shrink-0">
                  {city.language}
                </span>
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {selected && (
        <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground bg-muted/50 rounded-lg px-2.5 py-1.5">
          <span className="text-base">{selected.flag}</span>
          <span>Выбран: <b className="text-foreground">{selected.label}</b></span>
          <span className="ml-auto">Язык: <b className="text-foreground uppercase">{selected.language}</b></span>
        </div>
      )}
    </div>
  );
}
