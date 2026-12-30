import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addTicket, listTickets, ticketBlob, ticketFile, ticketScope } from "./local-tickets";
import { clearOfflineData, fetchSession, forgetOfflineTrip, saveOfflineUser, syncTicketTrips } from "./offline-copy";

const pdf = "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n";
const input = () => ({ title: "Билет", day: "", kind: "Поезд", file: new File([pdf], "secret.pdf", {type:"application/pdf"}) });
const rows = (userId = "me") => ["one", "two"].map(id => ({ id, members: [{ userId }] }));

describe("Билеты на устройстве", () => {
  beforeEach(() => {
    const storage: Record<string, unknown> = {};
    vi.stubGlobal("localStorage", Object.assign(storage, {
      getItem: (key: string) => storage[key] ?? null,
      setItem: (key: string, value: string) => { storage[key] = value; },
      removeItem: (key: string) => { delete storage[key]; },
    }));
    saveOfflineUser({ id: "me" });
    syncTicketTrips("me", rows());
  });
  afterEach(() => vi.unstubAllGlobals());

  it("доступ только владельцу и только к подтверждённым поездкам", async () => {
    expect(ticketScope("me","one")).toBeTruthy();
    expect(ticketScope("me","other")).toBeNull();
    expect(ticketScope("other","one")).toBeNull();
    expect(await listTickets("other","one")).toEqual([]);
    await expect(ticketBlob("other","one","id")).rejects.toThrow("недоступен");
    await expect(addTicket("me","other",input())).rejects.toThrow("недоступен");
  });

  it("при отзыве и повторном вступлении старый допуск не возвращается", async () => {
    const first = ticketScope("me","one");
    const second = ticketScope("me","two");
    const pending = addTicket("me","one",input());
    forgetOfflineTrip("one");
    expect(ticketScope("me","one")).toBeNull();
    syncTicketTrips("me", rows());
    await expect(pending).rejects.toThrow("недоступен");
    expect(ticketScope("me","one")).not.toBe(first);
    expect(ticketScope("me","two")).toBe(second);
    await clearOfflineData();
    expect(ticketScope("me","two")).toBeNull();
  });

  it("при сетевом сбое и чужом ответе оставляет копию, обновляет права по полному списку", async () => {
    const first = ticketScope("me","one");
    await fetchSession(async () => { throw new Error("нет сети"); });
    syncTicketTrips("me", rows("other"));
    syncTicketTrips("other", []);
    expect(ticketScope("me","one")).toBe(first);
    syncTicketTrips("me", rows().slice(1));
    expect(ticketScope("me","one")).toBeNull();
    expect(ticketScope("me","two")).toBeTruthy();
    await fetchSession(async () => Response.json({ user: { id: "other" } }));
    expect(ticketScope("me","two")).toBeNull();
    expect(ticketScope("other","two")).toBeNull();
    expect(JSON.stringify(localStorage)).not.toContain("tt_offline_tickets_");
  });

  it("вместо исходного имени сохраняет Blob с проверенным типом", async () => {
    const result = await ticketFile(input().file);
    expect(result.type).toBe("application/pdf");
    expect(result).not.toHaveProperty("name");
    expect(await result.text()).toBe(pdf);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    expect((await ticketFile(new Blob([png]))).type).toBe("image/png");
  });

  it("не доверяет расширению, ложному MIME и обрезанным файлам", async () => {
    for (const bad of [new Blob(["<svg>not a ticket</svg>"], { type: "image/png" }),
      new Blob([pdf], { type: "image/jpeg" }), new Blob([pdf.slice(0,-6)]),
      new Blob([new Uint8Array(10 * 1024 * 1024 + 1)])]) {
      await expect(ticketFile(bad)).rejects.toThrow("10 МБ");
    }
  });

  it("проверяет введённые данные до чтения файла", async () => {
    for (const patch of [{title:" "}, {title:"x".repeat(101)}, {kind:"x".repeat(41)}, {day:"2029-02-29"}]) {
      await expect(addTicket("me","one",{ ...input(), ...patch })).rejects.toThrow(/название|Вид документа|дату/);
    }
  });
});
