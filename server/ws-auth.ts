import type { Socket } from "socket.io";
import { getUserFromIncomingMessage } from "../src/lib/api-auth";
import { beginSessionCheck } from "../src/lib/ws-bus";

const pending = new WeakMap<Socket, ReturnType<typeof beginSessionCheck>>();

// Handshake-аутентификация socket.io: тот же JWT из cookie next-auth.session-token,
// что проверяют HTTP-маршруты (src/lib/api-auth.ts). Без валидного токена
// подключение отбивается сразу — анонимных сокетов не существует.
type HandshakeNext = (err?: Error) => void;

export async function wsHandshakeAuth(socket: Socket, next: HandshakeNext): Promise<void> {
  const finish = beginSessionCheck();
  try {
    const user = await getUserFromIncomingMessage(socket.request);
    if (!user || socket.conn.readyState !== "open") {
      finish();
      return next(new Error("unauthorized"));
    }
    socket.data.userId = user.id;
    socket.data.sessionId = user.sessionId;
    socket.data.sessionExpiresAt = user.sessionExpiresAt;
    pending.set(socket, finish);
    socket.conn.once("close", finish);
    next();
  } catch {
    finish();
    next(new Error("unavailable"));
  }
}

export function bindSessionLifetime(socket: Socket) {
  const expiresAt = socket.data.sessionExpiresAt;
  const finish = pending.get(socket);
  pending.delete(socket);
  if (finish) socket.conn.off("close", finish);
  if (!finish || finish().has(socket.data.sessionId) || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    socket.disconnect(true);
    return false;
  }
  // 30 дней больше максимального интервала таймера JS.
  let timer: ReturnType<typeof setTimeout>;
  function schedule() {
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) socket.disconnect(true);
    else timer = setTimeout(schedule, Math.min(remaining, 2_147_483_647));
  }
  schedule();
  socket.once("disconnect", () => clearTimeout(timer));
  return true;
}
