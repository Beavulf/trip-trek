import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadPhoto } from "./http-upload";
import type { UploadRequest } from "./types";

function request(): UploadRequest {
  return {
    job: {
      userId: "alice", tripId: "rome", dayId: "d1", placeId: "garden",
      id: "job", batchId: "batch", batchSize: 1, name: "garden.jpg", committed: true,
      hash: "a".repeat(64), coords: null, takenAt: null, address: null, caption: null,
      status: "ready", permanent: false, error: null, createdAt: 0,
    },
    file: new Blob(["image"]), signal: new AbortController().signal, count: null, silent: false,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("проверка доступа перед передачей фото", () => {
  it.each([[401, "auth"], [403, "permanent"], [404, "permanent"], [503, "retry"], [200, "retry"]] as const)(
    "проверка вернула %i — файл не отправляется", async (status, kind) => {
      const fetch = vi.fn().mockResolvedValue(new Response(null, { status }));
      vi.stubGlobal("fetch", fetch);
      expect((await uploadPhoto(request())).kind).toBe(kind);
      expect(fetch).toHaveBeenCalledOnce();
      expect(fetch).toHaveBeenCalledWith("/api/photos?tripId=rome", expect.objectContaining({
        method: "HEAD", headers: { "X-Upload-User": "alice" },
      }));
    }
  );

  it("день, место и автор передаются вместе, каждая новая попытка проверяет доступ", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", fetch);
    expect((await uploadPhoto(request())).kind).toBe("retry");
    const post = fetch.mock.calls[1][1] as RequestInit;
    expect(post.headers).toEqual({ "X-Upload-User": "alice" });
    expect(post.method).toBe("POST");
    expect(Object.fromEntries((post.body as FormData).entries())).toMatchObject({
      tripId: "rome", placeId: "garden", dayId: "d1", contentHash: "a".repeat(64),
    });
    expect((await uploadPhoto(request())).kind).toBe("permanent");
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("параллельные загрузки делят только текущую проверку, отменённый кадр не уходит", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ id: "photo" }));
    vi.stubGlobal("fetch", fetch);
    const cancel = new AbortController();
    const first = uploadPhoto({ ...request(), signal: cancel.signal });
    const second = uploadPhoto(request());
    cancel.abort();
    expect((await first).kind).toBe("aborted");
    expect((await second).kind).toBe("ok");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
