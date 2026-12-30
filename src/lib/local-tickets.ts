import { keyToStoredDate } from "./lodging";
import { notifyOfflineChange, ticketChangeKey, ticketGrant } from "./offline-copy";

export type Ticket = {
  id: string; title: string; day: string; kind: string; mime: string; bytes: number; created: number;
};
type Input = { title: string; day: string; kind: string; file: File };
type Scope = [string, string, string];
const MAX_FILE = 10 * 1024 * 1024;
const MAX_COUNT = 20;
const META = "tickets";
const FILES = "files";
const denied = "Документ недоступен. Проверьте доступ к поездке.";
const unavailable = "Не удалось открыть хранилище билетов в этом браузере.";
const format = "Выберите PDF, PNG, JPEG или WebP размером до 10 МБ.";
const randomId = () => crypto.getRandomValues(new Uint32Array(4)).join("-");

// Версия списка отделена от допуска: завершение запоздалой записи никогда
// не вернёт отозванный доступ, даже когда в другой вкладке сменился аккаунт.
export function ticketScope(userId: string, tripId: string): string | null {
  const grant = ticketGrant(userId, tripId);
  if (!grant) return null;
  try { return grant + ":" + (localStorage.getItem(ticketChangeKey(userId, tripId)) ?? ""); }
  catch { return null; }
}

function scope(userId: string, tripId: string): Scope {
  const token = ticketGrant(userId, tripId);
  if (!token) throw new Error(denied);
  return [userId, tripId, token];
}

function check([user, trip, token]: Scope) {
  if (ticketGrant(user, trip) !== token) throw new Error(denied);
}

function changed(key: Scope) {
  check(key);
  try { localStorage.setItem(ticketChangeKey(key[0], key[1]), randomId()); }
  catch { /* Даже если localStorage заполнено, транзакция IndexedDB уже завершена. */ }
  notifyOfflineChange();
}

// Не сохраняем File с его исходным именем. Печатный MIME из диалога
// ненадёжен: проверяем начало и структуру файла перед созданием Blob.
export async function ticketFile(file: Blob): Promise<Blob> {
  if (!(file instanceof Blob) || file.size < 12 || file.size > MAX_FILE) throw new Error(format);
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const head = String.fromCharCode(...bytes);
  const tail = String.fromCharCode(...new Uint8Array(await file.slice(-1024).arrayBuffer()));
  let mime = "";
  if (head.startsWith("\x89PNG\r\n\x1a\n") && head.slice(12) === "IHDR" && tail.slice(-8, -4) === "IEND") mime = "image/png";
  else if (head.startsWith("\xff\xd8\xff") && tail.endsWith("\xff\xd9")) mime = "image/jpeg";
  else if (head.startsWith("RIFF") && /^WEBPVP8[ LX]/.test(head.slice(8)) &&
    new DataView(bytes.buffer).getUint32(4, true) + 8 === file.size) mime = "image/webp";
  else if (/^%PDF-\d\.\d/.test(head) && /%%EOF\s*$/.test(tail)) mime = "application/pdf";
  if (!mime || (file.type && file.type !== mime && file.type !== "application/octet-stream" &&
      !(file.type === "image/jpg" && mime === "image/jpeg"))) throw new Error(format);
  return file.slice(0, file.size, mime);
}

let opening: Promise<IDBDatabase> | undefined;
function open() {
  if (opening) return opening;
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("triptrek-local-tickets", 1);
    req.onupgradeneeded = () => {
      const meta = req.result.createObjectStore(META);
      meta.createIndex("scope", "scope");
      req.result.createObjectStore(FILES);
    };
    req.onerror = req.onblocked = () => reject(new Error(unavailable));
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = db.onclose = () => { opening = undefined; db.close(); };
      resolve(db);
      void purgeClosedTickets().catch(() => undefined);
    };
  }).catch(() => { opening = undefined; throw new Error(unavailable); });
  return opening;
}

// Запросы двух хранилищ запускаются в одной транзакции без await между
// ними. В частности, параллельное добавление не позволяет обойти лимит.
async function transaction<T>(key: Scope | null, mode: IDBTransactionMode, run: (
  meta: IDBObjectStore, files: IDBObjectStore, result: (value: T) => void, fail: (message: string) => void,
) => void): Promise<T> {
  const db = await open();
  if (key) check(key);
  const result = await new Promise<T>((resolve, reject) => {
    const tx = db.transaction([META, FILES], mode);
    let value: T;
    let error = "";
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(new Error(error || (tx.error?.name === "QuotaExceededError"
      ? "На устройстве недостаточно места для билета." : unavailable)));
    run(tx.objectStore(META), tx.objectStore(FILES), v => { value = v; }, msg => { error = msg; tx.abort(); });
  });
  if (key) check(key);
  return result;
}

/** Удаление по действующим допускам не заденет файлы новой сессии даже
 * при запоздалой очистке из старой вкладки. Сами файлы в память не читаем. */
export async function purgeClosedTickets() {
  if (typeof indexedDB === "undefined") return;
  await transaction<void>(null, "readwrite", (meta, files) => {
    const keys = meta.getAllKeys();
    keys.onsuccess = () => {
      for (const key of keys.result) {
        const [user, trip, grant] = key as string[];
        if (ticketGrant(user, trip) === grant) continue;
        meta.delete(key);
        files.delete(key);
      }
    };
  });
}

export async function listTickets(userId: string, tripId: string): Promise<Ticket[]> {
  if (!ticketGrant(userId, tripId)) return [];
  const key = scope(userId, tripId);
  return transaction<Ticket[]>(key, "readonly", (meta, _, done) => {
    const query = meta.index("scope").getAll(key);
    query.onsuccess = () => done(query.result.map(row => row.ticket as Ticket).sort((a,b) => b.created - a.created));
  });
}

export async function addTicket(userId: string, tripId: string, input: Input): Promise<Ticket> {
  const key = scope(userId, tripId);
  const title = input.title.trim();
  const kind = input.kind.trim();
  const day = input.day;
  if (!title || title.length > 100) throw new Error("Укажите название до 100 знаков.");
  if (kind.length > 40) throw new Error("Вид документа — до 40 знаков.");
  if (day !== "" && !keyToStoredDate(day)) throw new Error("Проверьте дату билета.");
  const blob = await ticketFile(input.file);
  check(key);
  // В WebKit запись Blob может зависнуть без onabort. Копируем байты до
  // открытия транзакции, чтобы не зависеть и от временного файла галереи.
  const data = await blob.arrayBuffer();
  check(key);
  const ticket = { id: randomId(), title, day, kind, mime: blob.type, bytes: blob.size, created: Date.now() };
  await transaction<void>(key, "readwrite", (meta, files, _, fail) => {
    const count = meta.index("scope").count(key);
    count.onsuccess = () => {
      if (ticketGrant(userId, tripId) !== key[2]) return fail(denied);
      if (count.result >= MAX_COUNT) return fail("На одну поездку можно сохранить до 20 билетов.");
      const id = [...key, ticket.id];
      meta.add({ scope: key, ticket }, id);
      files.add({ data, mime: blob.type }, id);
    };
  });
  changed(key);
  return ticket;
}

export async function ticketBlob(userId: string, tripId: string, id: string): Promise<Blob> {
  const key = scope(userId, tripId);
  const blob = await transaction<Blob>(key, "readonly", (_, files, done, fail) => {
    const query = files.get([...key, id]);
    query.onsuccess = () => {
      const file = query.result;
      if (!(file?.data instanceof ArrayBuffer) || typeof file.mime !== "string") return fail(denied);
      done(new Blob([file.data], { type: file.mime }));
    };
  });
  const verified = await ticketFile(blob);
  check(key);
  return verified;
}

export async function removeTicket(userId: string, tripId: string, id: string): Promise<void> {
  const key = scope(userId, tripId);
  await transaction<void>(key, "readwrite", (meta, files) => {
    meta.delete([...key, id]);
    files.delete([...key, id]);
  });
  changed(key);
}
