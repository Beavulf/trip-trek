"use client";

import { photoUrl, type MemoryChapter } from "@/lib/memories";
import { isSlowConnection } from "@/lib/net";
import { formatTripDate } from "@/lib/trip-days";

const PAGE_LIMIT = 24;
const WIDTH = 960, HEIGHT = 1200, MARGIN = 54;
const MAX_IMAGE = 4 * 1024 * 1024;
const paper = "#fffaf1", ink = "#242925", accent = "#bf4123";
const family = 'system-ui, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
type Pen = CanvasRenderingContext2D;

// Родной размер фотографий в хранилище ограничен 1600 × 1600. В PDF
// переносим только пиксели после отрисовки, без метаданных исходного файла.
async function loadPicture(path: string, signal: AbortSignal) {
  const response = await fetch(new URL(path, location.origin), {
    signal, mode: "same-origin", redirect: "error", referrerPolicy: "no-referrer",
  });
  if (!response.ok || !/^image\/(?:jpeg|png|webp)$/i.test(response.headers.get("content-type")?.split(";")[0] ?? "") ||
      Number(response.headers.get("content-length")) > MAX_IMAGE) {
    await response.body?.cancel();
    return null;
  }
  const blob = await response.blob();
  if (!blob.size || blob.size > MAX_IMAGE) return null;
  const source = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = source;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(source);
  }
}

async function dayPicture(photos: MemoryChapter["photos"]) {
  const paths = new Set<string>();
  const small = isSlowConnection();
  const favorite = photos.find(p => p.isFavorite && photoUrl(p.url));
  function collect(photo: MemoryChapter["photos"][number]) {
    if (!photoUrl(photo.url)) return;
    for (const path of small ? [photo.thumbUrl, photo.url] : [photo.url, photo.thumbUrl]) {
      if (photoUrl(path)) paths.add(path);
    }
  }
  if (favorite) collect(favorite);
  for (const photo of photos) {
    if (paths.size >= 4) break;
    collect(photo);
  }
  if (!paths.size) return null;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);
  try {
    for (const path of paths) {
      if (controller.signal.aborted) break;
      const image = await loadPicture(path, controller.signal).catch(() => null);
      if (image) return image;
    }
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

function line(ctx: Pen, value: string, width: number) {
  const text = value.replace(/\s+/gu, " ").trim();
  if (ctx.measureText(text).width <= width) return text;
  const chars = Array.from(text);
  let end = chars.length, start = 0;
  while (start < end) {
    const mid = Math.ceil((end + start) / 2);
    if (ctx.measureText(chars.slice(0, mid).join("") + "…").width <= width) start = mid;
    else end = mid - 1;
  }
  return chars.slice(0, start).join("").trimEnd() + "…";
}

// Иллюстрация на месте отсутствующего снимка. Текст дневника не нужен
// даже для страницы, на которой больше нет ни одной записи маршрута.
function landscape(ctx: Pen, w: number, h: number, day: number) {
  const [sky, sun, far, near, water] = [
    ["#ffe0b6", "#f06c38", "#d5986b", "#9d503b", "#314b47"],
    ["#d9ece7", "#ffae50", "#8db4ae", "#4a7774", "#193f48"],
    ["#ffdcc5", "#e86344", "#db9884", "#a05c69", "#514454"],
  ][day % 3];
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = sun;
  ctx.beginPath();
  ctx.arc(w * (day % 2 ? .72 : .28), h * .33, Math.min(w, h) * .145, 0, 2 * Math.PI);
  ctx.fill();
  for (const [layer, color] of [far, near, water].entries()) {
    const y = h * (.52 + layer * .17);
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, y);
    for (let x = 0; x <= w; x += 2) {
      ctx.lineTo(x, y + h * (.10 - layer * .032) * Math.sin(x / 133 + day + 3 * layer) +
        h * .026 * Math.cos(x / 67 + day));
    }
    ctx.lineTo(w, h);
    ctx.fillStyle = color;
    ctx.fill();
  }
}

function picture(ctx: Pen, image: HTMLImageElement | null, height: number, day: number) {
  const width = WIDTH - 2 * MARGIN;
  ctx.save();
  ctx.translate(MARGIN, 246);
  if (image) {
    // У вертикального снимка оставляем поля. Обрезка по центру теряет лица.
    const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
    const w = Math.round(image.naturalWidth * scale), h = Math.round(image.naturalHeight * scale);
    ctx.fillStyle = "#eee7da";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, Math.round((width - w) / 2), Math.round((height - h) / 2), w, h);
  } else {
    landscape(ctx, width, height, day);
  }
  ctx.restore();
}

function drawDay(ctx: Pen, title: string, chapter: MemoryChapter, image: HTMLImageElement | null, page: number, total: number) {
  const right = WIDTH - MARGIN;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = accent;
  ctx.font = "800 27px " + family;
  ctx.fillText("TripTrek", MARGIN, 70);
  ctx.fillStyle = ink;
  ctx.font = "500 24px " + family;
  ctx.fillText(line(ctx, title, 570), 200, 70);
  ctx.textAlign = "right";
  ctx.fillText(String(page).padStart(2, "0") + " / " + total, right, 70);
  ctx.textAlign = "left";
  ctx.fillStyle = "#e2d9cb";
  ctx.fillRect(MARGIN, 99, right - MARGIN, 2);
  ctx.fillStyle = accent;
  ctx.font = "700 24px " + family;
  ctx.fillText("ДЕНЬ " + chapter.dayNumber, MARGIN, 145);
  ctx.textAlign = "right";
  ctx.font = "500 24px " + family;
  ctx.fillText(formatTripDate(chapter.date, { day: "numeric", month: "long", year: "numeric" }), right, 145);
  ctx.textAlign = "left";
  ctx.font = "750 58px " + family;
  ctx.fillStyle = ink;
  ctx.fillText(line(ctx, chapter.city, right - MARGIN), MARGIN, 213);

  const stops = chapter.places.slice(0, 4);
  const height = 900 - (stops.length ? 76 + 52 * stops.length : 0);
  picture(ctx, image, height, chapter.dayNumber);
  if (!stops.length) return;
  const y = 246 + height + 58;
  ctx.fillStyle = accent;
  ctx.font = "700 24px " + family;
  ctx.fillText("ПОСЕТИЛИ", MARGIN, y);
  const extra = chapter.places.length - stops.length;
  if (extra) {
    ctx.textAlign = "right";
    ctx.fillText("Ещё " + extra, right, y);
    ctx.textAlign = "left";
  }
  stops.forEach((place, index) => {
    const baseline = y + 52 * (index + 1);
    ctx.fillStyle = accent;
    ctx.font = "600 21px " + family;
    ctx.fillText(String(index + 1).padStart(2, "0"), MARGIN, baseline);
    ctx.fillStyle = ink;
    ctx.font = "600 31px " + family;
    ctx.fillText(line(ctx, place.name, right - MARGIN - 55), MARGIN + 55, baseline);
  });
}

export async function downloadMemoryBook(title: string, chapters: MemoryChapter[]): Promise<void> {
  const days = chapters.slice(0, PAGE_LIMIT);
  if (!days.length) throw new Error("Пока нет дней для фотокниги.");
  const { PDFDocument } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Браузер не смог подготовить страницы фотокниги.");
  try {
    // Только один холст и один декодированный кадр в работе. Кириллицу и
    // иероглифы рисуем системными шрифтами без загрузки внешних ресурсов.
    for (const [index, chapter] of days.entries()) {
      const image = await dayPicture(chapter.photos);
      drawDay(ctx, title, chapter, image, index + 1, days.length);
      image?.removeAttribute("src");
      const jpg = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", .91));
      if (!jpg) throw new Error("Не хватило памяти. Выберите меньше дней для фотокниги.");
      const frame = await pdf.embedJpg(await jpg.arrayBuffer());
      const page = pdf.addPage([WIDTH / 2, HEIGHT / 2]);
      page.drawImage(frame, { width: page.getWidth(), height: page.getHeight() });
    }
  } finally {
    canvas.width = canvas.height = 0;
  }
  const bytes = await pdf.save();
  const file = new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = "TripTrek-" + days[0].date + ".pdf";
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Safari читает содержимое с задержкой после нажатия.
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }
}
