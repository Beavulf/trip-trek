import type { Socket } from "socket.io";
import { EventEmitter } from "node:events";
import { it, expect, vi } from "vitest";
import { bindSessionLifetime, wsHandshakeAuth } from "../../server/ws-auth";
import { disconnectDeviceSockets } from "./ws-bus";

const auth = vi.hoisted(() => vi.fn());
vi.mock("./api-auth", () => ({ getUserFromIncomingMessage: auth }));

async function connect() {
  const socket = Object.assign(new EventEmitter(), {
    data: {}, conn: Object.assign(new EventEmitter(), { readyState: "open" }),
    disconnect: vi.fn(),
  }) as unknown as Socket;
  auth.mockResolvedValueOnce({ id: "me", sessionId: "this", sessionExpiresAt: Date.now() + 3000 });
  const next = vi.fn();
  await wsHandshakeAuth(socket, next);
  expect(next).toHaveBeenCalledWith();
  return socket;
}

it("отзыв во время подключения не пропустит сокет, отзыв другого сеанса не помешает", async () => {
  const pending = await connect();
  disconnectDeviceSockets(["this"]);
  expect(bindSessionLifetime(pending)).toBe(false);
  expect(pending.disconnect).toHaveBeenCalledWith(true);
  vi.useFakeTimers();
  try {
    const current = await connect();
    disconnectDeviceSockets(["other"]);
    expect(bindSessionLifetime(current)).toBe(true);
    expect(current.disconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3000);
    expect(current.disconnect).toHaveBeenCalledWith(true);
  } finally { vi.useRealTimers(); }
});
