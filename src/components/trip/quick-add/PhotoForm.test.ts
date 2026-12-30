import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareForUpload } from "@/lib/upload-queue/prepare";
import type { Prepared } from "@/lib/upload-queue/types";
import { photoPayload, photoTasks } from "./PhotoForm";

vi.mock("@/lib/upload-queue/prepare", () => ({ prepareForUpload: vi.fn() }));
const gps = vi.fn();
const geocode = vi.fn();
const coords = { lat: 41, lng: 12 };
const position = { coords: { latitude: 41, longitude: 12 } };
const exif: Prepared = { file: new Blob(), thumb: null, coords, takenAt: 123, hash: "first" };
const plain: Prepared = { file: new Blob(), thumb: null, coords: null, takenAt: null, hash: "second" };
const file = new File([], "photo.jpg");

beforeEach(() => {
  vi.stubGlobal("navigator", { geolocation: { getCurrentPosition: gps.mockReset() } });
  vi.stubGlobal("fetch", geocode.mockReset());
  vi.mocked(prepareForUpload).mockReset();
});
afterEach(() => vi.unstubAllGlobals());

describe("Быстрое добавление фото", () => {
  it("подготовка и отправка без GPS не запрашивают разрешения, удалённая EXIF-метка не возвращается", async () => {
    const tasks = photoTasks();
    vi.mocked(prepareForUpload).mockResolvedValueOnce(exif);
    const show = vi.fn();
    await tasks.prepare(file, show, vi.fn());
    expect(show).toHaveBeenCalledWith(exif);
    for (const kind of ["idle", "requesting", "denied", "unavailable", "timeout"] as const) {
      expect(photoPayload(exif, { kind })).toEqual({ prepared: { ...exif, coords: null }, address: null });
    }
    expect(photoPayload(exif, { kind: "ready", source: "exif", coords }).prepared).toEqual(exif);
    expect(gps).not.toHaveBeenCalled();
    expect(geocode).not.toHaveBeenCalled();
  });

  it.each([false, true])("поздняя подготовка предыдущего кадра не возвращает EXIF и не сбрасывает новый кадр (ошибка %s)", async failed => {
    let finish!: () => void;
    vi.mocked(prepareForUpload).mockImplementationOnce(() => new Promise<Prepared>((resolve, reject) => {
      finish = () => failed ? reject(new Error("first")) : resolve(exif);
    })).mockResolvedValueOnce(plain);
    const tasks = photoTasks();
    const show = vi.fn(), fail = vi.fn();
    const first = tasks.prepare(file, show, fail);
    await tasks.prepare(file, show, fail);
    finish();
    await first;
    expect(show).toHaveBeenCalledExactlyOnceWith(plain);
    expect(fail).not.toHaveBeenCalled();
  });

  it("новый снимок или закрытие блокируют запоздалый GPS и адрес", async () => {
    const tasks = photoTasks(), update = vi.fn();
    tasks.locate(update);
    tasks.cancel();
    await gps.mock.calls[0][0](position);
    expect(geocode).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledExactlyOnceWith({ kind: "requesting" });

    tasks.locate(update);
    let resolve!: (response: Response) => void;
    geocode.mockReturnValueOnce(new Promise<Response>(done => { resolve = done; }));
    const pending = gps.mock.calls[1][0](position);
    const point = { kind: "ready", source: "device", coords };
    expect(update).toHaveBeenLastCalledWith(point);
    vi.mocked(prepareForUpload).mockResolvedValueOnce(plain);
    await tasks.prepare(file, vi.fn(), vi.fn());
    expect(geocode.mock.calls[0][1].signal.aborted).toBe(true);
    resolve(Response.json({ address: "Предыдущий кадр" }));
    await pending;
    expect(update).toHaveBeenLastCalledWith(point);
    expect(photoPayload(plain, { kind: "idle" })).toEqual({ prepared: plain, address: null });
  });

  it.each([[1, "denied"], [2, "unavailable"], [3, "timeout"]])("после ошибки GPS %s можно повторить", async (code, kind) => {
    const tasks = photoTasks(), update = vi.fn();
    tasks.locate(update);
    gps.mock.calls[0][1]({ code });
    expect(update).toHaveBeenLastCalledWith({ kind });
    tasks.locate(update);
    geocode.mockResolvedValueOnce(Response.json({ address: "Новый адрес" }));
    await gps.mock.calls[1][0](position);
    expect(update).toHaveBeenLastCalledWith({ kind: "ready", source: "device", coords, address: "Новый адрес" });
    expect(photoPayload(plain, update.mock.calls.at(-1)![0])).toEqual({ prepared: { ...plain, coords }, address: "Новый адрес" });
  });

  it("не блокирует форму без поддержки GPS или при запрете со стороны WebView", () => {
    const tasks = photoTasks(), update = vi.fn();
    gps.mockImplementationOnce(() => { throw new Error("blocked"); });
    tasks.locate(update);
    expect(update).toHaveBeenLastCalledWith({ kind: "unavailable" });
    vi.stubGlobal("navigator", {});
    tasks.locate(update);
    expect(update).toHaveBeenLastCalledWith({ kind: "unavailable" });
    expect(geocode).not.toHaveBeenCalled();
  });
});
