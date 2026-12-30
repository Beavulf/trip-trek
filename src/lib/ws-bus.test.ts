import type { Server, Socket } from "socket.io";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TripRooms } from "../../server/rooms";
import { setupSocketHandlers } from "../../server/socket-handlers";
import { evictUserFromTrip, setIo } from "./ws-bus";

// Здесь проверяем комнаты уже аутентифицированного сокета. Для handshake есть отдельный тест.
vi.mock("../../server/ws-auth", () => ({ bindSessionLifetime: () => true }));
const check = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db: { tripMember: { findUnique: check } } }));

function fixture() {
  const rooms = new TripRooms();
  const handlers = new Map<string, (payload: unknown) => Promise<void>>();
  const joined = new Set<string>();
  const emit = vi.fn();
  const broadcast = vi.fn();
  const socket = {
    id: "s1",
    data: { userId: "user" },
    connected: true,
    rooms: joined,
    join: (id: string) => joined.add(id),
    leave: (id: string) => joined.delete(id),
    emit,
    on: (event: string, handler: (data: unknown) => Promise<void>) => handlers.set(event, handler),
    to: () => ({ emit: broadcast }),
  };
  const io = {
    on: (_: string, handler: (s: Socket) => void) => handler(socket as unknown as Socket),
    of: () => ({ adapter: { on: vi.fn() } }),
    sockets: { sockets: new Map([[socket.id, socket]]) },
  } as unknown as Server;
  setupSocketHandlers(io, rooms);
  setIo(io);
  return {
    join: () => handlers.get("trip:join")!("trip"),
    type: () => handlers.get("board:typing")!({ tripId: "trip", userName: "Чужая подпись" }),
    joined, emit, broadcast,
  };
}

afterEach(() => {
  check.mockReset();
  delete (globalThis as { __tripIo?: Server }).__tripIo;
});

describe("Права на комнату поездки", () => {
  it("исключение выталкивает из комнаты, повторный вход читает актуальное членство", async () => {
    check.mockResolvedValueOnce({ role: "member" }).mockResolvedValueOnce(null);
    const socket = fixture();
    await socket.join();
    expect(socket.joined.has("trip:trip")).toBe(true);
    await evictUserFromTrip("trip", "user");
    expect(socket.emit).toHaveBeenCalledWith("trip:access-revoked", { tripId: "trip" });
    await socket.join();
    expect(socket.joined.has("trip:trip")).toBe(false);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("исключение отменяет даже вход, на который база ещё не ответила", async () => {
    let resolve!: (m: { role: string }) => void;
    check.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const socket = fixture();
    const pending = socket.join();
    await evictUserFromTrip("trip", "user");
    resolve({ role: "member" });
    await pending;
    expect(socket.joined.size).toBe(0);
  });

  it("временная ошибка проверки не выдаётся за отказ в доступе, повторная попытка успешна", async () => {
    check.mockRejectedValueOnce(new Error("БД недоступна")).mockResolvedValueOnce({ role: "viewer" });
    const socket = fixture();
    await socket.join();
    expect(socket.emit).toHaveBeenCalledWith("trip:error", { tripId: "trip", error: "unavailable" });
    await socket.join();
    expect(socket.emit).toHaveBeenCalledWith("trip:ready", { tripId: "trip", role: "viewer" });
  });

  it("индикатор набора подписан именем участника из поездки", async () => {
    check.mockResolvedValue({ role: "member", displayName: "Анна" });
    const socket = fixture();
    await socket.join();
    await socket.type();
    expect(socket.broadcast).toHaveBeenCalledWith("board:typing", { tripId: "trip", userName: "Анна" });
  });

  it("после перевода в зрители нельзя отправлять индикатор набора", async () => {
    check.mockResolvedValueOnce({ role: "member" }).mockResolvedValueOnce({ role: "viewer", displayName: "Анна" });
    const socket = fixture();
    await socket.join();
    await socket.type();
    expect(socket.broadcast).not.toHaveBeenCalled();
  });
});
