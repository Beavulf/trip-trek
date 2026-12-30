import { RefreshCw } from "lucide-react";

export function SessionError({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-sm space-y-3 px-4 py-8 text-center">
      <p className="font-semibold">Не удалось проверить вход</p>
      <p className="text-sm text-muted-foreground">Проверьте соединение и попробуйте ещё раз.</p>
      <button type="button" onClick={onRetry} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground">
        <RefreshCw className="size-4" aria-hidden /> Повторить
      </button>
    </div>
  );
}
