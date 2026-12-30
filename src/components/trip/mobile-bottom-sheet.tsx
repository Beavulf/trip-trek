"use client";

// Sheet — глубокий примитив нижней панели: portal, backdrop, spring-анимация,
// drag-handle на мобильных, sticky-шапка с заголовком, scroll-lock, safe-area.
// Вся зона карты/маршрута (filters/layers/add-place/DaySheet/PlaceDialog) раньше
// держала свои ручные копии этой оболочки; теперь сводится к контенту.
// Фаза 6 углубления карты. Расширенные пропы (header/panelRef/ariaLabel/…)
// обратно совместимы — остальные вкладки пользуются дефолтами.
import { useDialogA11y } from "@/hooks/use-dialog-a11y";
import { useBackDismiss } from "@/hooks/use-back-dismiss";
import { useBodyScrollLock } from "@/hooks/use-body-scroll-lock";
import { X } from "lucide-react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence, useReducedMotion, usePresence } from "framer-motion";
import { useEffect, useId, useRef, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/utils";

interface MobileBottomSheetProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Заголовок шапки (можно с бейджем). Игнорируется, если задан header */
  title?: ReactNode;
  titleIcon?: ReactNode;
  /** Полностью своя шапка (PlaceDialog: плитка категории, адрес, чип) */
  header?: ReactNode;
  /** ref на панель — фокус-трап (useDialogA11y) */
  panelRef?: Ref<HTMLDivElement>;
  /** a11y-атрибуты панели при кастомной шапке */
  role?: string;
  ariaLabel?: string;
  children: ReactNode;
  zIndexClass?: string;
  /** Класс ширины панели на десктопе */
  maxWidthClass?: string;
  maxHeightClass?: string;
  /** Класс обёртки контента (паддинги/спейсинг списка) */
  contentClassName?: string;
}

/** Shared mobile bottom sheet — same pattern as AddPlaceSheet. */
export function MobileBottomSheet({
  open,
  onOpenChange,
  title,
  titleIcon,
  header,
  panelRef,
  role,
  ariaLabel,
  children,
  zIndexClass = "z-[100]",
  maxWidthClass = "sm:max-w-md",
  // dvh, не vh: на мобильных динамический вьюпорт учитывает панель браузера
  maxHeightClass = "max-h-[92dvh]",
  contentClassName,
}: MobileBottomSheetProps) {
  // Когда ленивый родитель уже закрывается, не удерживаем клавиатуру
  // и историю, но даём его панели закончить короткую анимацию.
  const [present, finishExit] = usePresence(open);
  const active = present && open;
  const reduce = useReducedMotion();
  const titleId = useId();
  // Свайп только за ручку. Прокрутка списка, выделение и работа с полями
  // остаются браузеру. translate не конфликтует с transform анимации показа.
  const drag = useRef<{ id: number; top: number } | null>(null);
  const release = (event: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const start = drag.current;
    const panel = event.currentTarget.parentElement;
    if (!start || start.id !== event.pointerId || !panel) return;
    drag.current = null;
    const dismiss = !cancelled && event.clientY - start.top >= 80;
    panel.style.transition = reduce ? "" : "translate 140ms ease-out";
    // Сохраняющаяся форма вправе отклонить закрытие. В таком случае
    // возвращаем ручку на место, при закрытии движение завершит exit.
    panel.style.translate = "";
    if (dismiss) onOpenChange(false);
  };
  const defaultPanelRef = useDialogA11y<HTMLDivElement>(active && !panelRef, () => onOpenChange(false));
  const overlay = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    const element = overlay.current;
    if (!open || !viewport || !element) return;
    // При появлении клавиатуры только visualViewport описывает видимую часть страницы.
    const resize = () => {
      if (viewport.scale !== 1) return;
      const panel = element.firstElementChild as HTMLElement | null;
      if (panel) panel.style.maxHeight = viewport.height < window.innerHeight - 80 ? "100%" : "";
      element.style.height = `${viewport.height}px`;
      element.style.top = `${viewport.offsetTop}px`;
    };
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
    };
  }, [open]);
  useBodyScrollLock(active);
  // «назад» на телефоне закрывает шит, а не сворачивает приложение
  useBackDismiss(active, () => onOpenChange(false));
  if (typeof document === "undefined") return null;

  // Ранний return при !open убивал AnimatePresence вместе с exit-анимацией:
  // все шиты приложения закрывались мгновенным срезом. Условие переехало
  // внутрь — закрытый шит больше не рисуется, но успевает уехать вниз (аудит 2026-10-06)
  return createPortal(
    <AnimatePresence onExitComplete={finishExit ?? undefined}>
      {active && (
      <motion.div
        key="sheet-overlay"
        ref={overlay}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: reduce ? 0 : 0.14 }}
        onClick={() => onOpenChange(false)}
        className={cn("fixed inset-0 bg-black/60 flex items-end sm:items-center justify-center sm:p-4", zIndexClass)}
      >
        <motion.div
          ref={panelRef ?? defaultPanelRef}
          role={role ?? "dialog"}
          aria-modal="true"
          aria-labelledby={!ariaLabel && header === undefined && title ? titleId : undefined}
          aria-label={ariaLabel}
          initial={{ y: reduce ? 0 : 16 }}
          animate={{ y: 0 }}
          exit={{ y: reduce ? 0 : 16 }}
          transition={{ duration: reduce ? 0 : 0.16, ease: [0.2, 0.8, 0.2, 1] }}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "bg-card w-full min-h-0 scroll-pt-20 scroll-pb-20 rounded-t-3xl sm:rounded-3xl overflow-y-auto overscroll-contain flex flex-col pb-[env(safe-area-inset-bottom)]",
            maxWidthClass,
            maxHeightClass
          )}
        >
          <div
            className="sm:hidden flex h-6 shrink-0 touch-none select-none items-center justify-center"
            aria-hidden="true"
            data-sheet-handle
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = { id: event.pointerId, top: event.clientY };
            }}
            onPointerMove={(event) => {
              const start = drag.current;
              const panel = event.currentTarget.parentElement;
              if (!start || start.id !== event.pointerId || !panel || reduce) return;
              panel.style.transition = "none";
              panel.style.translate = `0 ${Math.max(0, Math.min(120, event.clientY - start.top))}px`;
            }}
            onPointerUp={event => release(event)}
            onPointerCancel={event => release(event, true)}
            onLostPointerCapture={event => release(event, true)}
          >
            <div className="w-10 h-1 rounded-full bg-muted-foreground/30" />
          </div>

          {header !== undefined ? (
            header
          ) : (
            <div className="sticky top-0 z-20 bg-card/95 backdrop-blur px-4 sm:px-5 py-3 border-b border-border flex items-center justify-between shrink-0">
              <h2 id={titleId} className="min-w-0 [overflow-wrap:anywhere] font-bold text-base sm:text-lg flex items-center gap-2">
                {titleIcon}
                {title}
              </h2>
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="size-11 shrink-0 rounded-full hover:bg-accent grid place-items-center"
                aria-label="Закрыть"
              >
                <X className="size-4" />
              </button>
            </div>
          )}

          <div className={cn("px-4 sm:px-5 py-4 shrink-0 min-w-0 [overflow-wrap:anywhere]", contentClassName)}>{children}</div>
        </motion.div>
      </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
