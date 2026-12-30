import { EventEmitter } from "node:events";
import type { Socket } from "socket.io-client";
import type { QueryClient } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { watchSessionSocket } from "./session-socket";

afterEach(() => vi.useRealTimers());

function setup(next?: string) {
  vi.useFakeTimers();
  const socket = Object.assign(new EventEmitter(), { connect: vi.fn(), connected: false });
  let id: string | undefined = "alice";
  const client = {
    getQueryData: () => ({ user: id ? { id } : null }),
    refetchQueries: vi.fn(async () => { id = next; }),
  };
  const close = watchSessionSocket(socket as unknown as Socket, client as unknown as QueryClient);
  return { socket, client, close };
}

it.each(["alice", "bob", undefined])("после ротации соединяется снова только с прежним аккаунтом (%s)", async id => {
  const { socket, client, close } = setup(id);
  socket.emit("disconnect", "io server disconnect");
  await vi.advanceTimersByTimeAsync(1000);
  expect(client.refetchQueries).toHaveBeenCalledOnce();
  expect(socket.connect).toHaveBeenCalledTimes(id === "alice" ? 1 : 0);
  close();
});

it("не реагирует на обычный разрыв и не переподключается после ухода со страницы", async () => {
  const { socket, client, close } = setup("alice");
  socket.emit("disconnect", "transport close");
  await vi.advanceTimersByTimeAsync(1000);
  socket.emit("disconnect", "io server disconnect");
  close();
  await vi.advanceTimersByTimeAsync(1000);
  expect(client.refetchQueries).not.toHaveBeenCalled();
  expect(socket.connect).not.toHaveBeenCalled();
});
