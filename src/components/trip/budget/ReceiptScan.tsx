"use client";

import { useEffect, useRef, useState } from "react";
import { ScanLine, LoaderCircle } from "lucide-react";
import type { Worker } from "tesseract.js";

async function resizeReceipt(file: File) {
  const img = new Image();
  const url = URL.createObjectURL(file);
  try {
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 2600 / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx || !canvas.width || !canvas.height) throw new Error();
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function ReceiptScan({ onText }: { onText: (text: string) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => () => pending.current?.abort(), []);

  async function scan(input: File) {
    if (pending.current) return;
    if (input.size > 15 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(input.type)) {
      setMessage("Выбери фото в JPG, PNG или WebP до 15 МБ.");
      return;
    }
    const job = pending.current = new AbortController();
    const { signal } = job;
    let worker: Worker | undefined;
    const finish = () => {
      if (worker) void worker.terminate();
      worker = undefined;
    };
    signal.addEventListener("abort", finish, { once: true });
    const timer = setTimeout(() => {
      job.abort();
      pending.current = null;
      setMessage("Не успели прочитать чек. Попробуй ещё раз или вставь текст.");
      setBusy("");
    }, 75000);
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    setBusy("Готовлю распознавание…");
    setMessage("");
    try {
      const canvas = await resizeReceipt(input);
      if (signal.aborted) return;
      const { createWorker, OEM, PSM } = await import("tesseract.js");
      if (signal.aborted) return;
      const path = location.origin + "/api/receipt-ocr";
      worker = await createWorker(["rus", "eng"], OEM.LSTM_ONLY, {
        workerPath: path + "/worker.min.js", corePath: path, langPath: path,
        workerBlobURL: false, errorHandler: () => undefined,
        logger: (event) => {
          if (!signal.aborted && event.status === "recognizing text") {
            setBusy("Читаю чек · " + Math.round(100 * event.progress) + "%");
          }
        },
      });
      if (signal.aborted) return;
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, user_defined_dpi: "300" });
      const { data } = await worker.recognize(canvas);
      if (signal.aborted) return;
      if (!data.text.trim()) throw new Error();
      onText(data.text.trim());
      setMessage("Сверь цены и итог с чеком. Удали строки с адресом, картой и другой лишней информацией.");
    } catch {
      if (!signal.aborted) setMessage("Не получилось прочитать фото. Попробуй снять чек сверху при хорошем свете или вставь текст.");
    } finally {
      clearTimeout(timer);
      finish();
      if (pending.current === job) {
        pending.current = null;
        setBusy("");
      }
    }
  }

  return (
    <div className="space-y-1">
      <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="hidden"
        onChange={(event) => {
          const image = event.target.files?.[0];
          event.target.value = "";
          if (image) void scan(image);
        }} />
      <button type="button" className="flex items-center justify-center gap-2 min-h-11 w-full rounded-xl bg-primary/10 text-sm font-medium text-primary"
        onClick={() => {
          if (pending.current) {
            pending.current.abort();
            pending.current = null;
            setBusy("");
          } else file.current?.click();
        }}>
        {busy ? <><LoaderCircle className="size-4 motion-safe:animate-spin" />{busy} · Отмена</> :
          <><ScanLine className="size-4" />Прочитать фото чека</>}
      </button>
      <p className="text-xs leading-relaxed text-muted-foreground" role="status">{message || "Фото остаётся на устройстве. Для первого раза нужно около 10 МБ интернета. Русский и английский."}</p>
    </div>
  );
}
