// Socket.io connection + event handlers
// Сокет — read-only канал: вход в комнату поездки, выход и индикатор набора
// текста в чате. Все мутации — через HTTP API; любые другие client→server
// события игнорируются. Аутентификация — JWT на handshake (server.ts).
import type { Server, Socket } from "socket.io";
import { db } from "../src/lib/db";
import { TripRooms } from "./rooms";
import { bindSessionLifetime } from "./ws-auth";

export function setupSocketHandlers(io: Server, rooms: TripRooms): void {
  io.of("/").adapter.on("leave-room", (room: string, id: string) => {
    if (room.startsWith("trip:")) rooms.leave(room.slice(5), id);
  });
  io.on("connection", (socket: Socket) => {
    if (!bindSessionLifetime(socket)) return;
    const userId = socket.data.userId as string;
    console.log(`[WS] Client connected: ${socket.id} (user ${userId})`);

    // Храним только незавершённые попытки, никакого кэша положительных ответов.
    // leave и принудительное исключение отменяют и вход, пока БД отвечает.
    const pending = new Set<string>();
    socket.data.pendingTripJoins = pending;
    socket.on("trip:join", async (tripId: unknown) => {
      if (typeof tripId !== "string" || !tripId || tripId.length > 128) return;
      if (pending.has(tripId)) return;
      pending.add(tripId);
      try {
        const membership = await db.tripMember.findUnique({
          where: { tripId_userId: { tripId, userId } }, select: { role: true },
        });
        if (!socket.connected || !pending.has(tripId)) return;
        if (!membership) {
          socket.leave(`trip:${tripId}`);
          socket.emit("trip:error", { tripId, error: "not a member" });
          return;
        }
        socket.join(`trip:${tripId}`);
        rooms.join(tripId, socket.id);
        socket.emit("trip:ready", { tripId, role: membership.role });
      } catch {
        if (pending.has(tripId)) socket.emit("trip:error", { tripId, error: "unavailable" });
      } finally {
        pending.delete(tripId);
      }
    });

    socket.on("trip:leave", (tripId: unknown) => {
      if (typeof tripId !== "string") return;
      pending.delete(tripId);
      socket.leave(`trip:${tripId}`);
    });

    // «Сочтёмся»: комнаты групп `group:<id>`. Хаб подписывается на все свои группы разом, экран группы — на одну.
    // Членство (только активный участник) проверяется КАЖДЫЙ раз и не кэшируется: исключённый не должен
    // вернуться в комнату повторным split:join по устаревшему положительному ответу.
    const isActiveSplitMember = (groupId: string): Promise<boolean> =>
      db.splitMember
        .findUnique({ where: { groupId_userId: { groupId, userId } }, select: { status: true } })
        .then((m) => m?.status === "active")
        .catch(() => false);

    socket.on("split:join", async (groupIds: unknown) => {
      const ids = (Array.isArray(groupIds) ? groupIds : [groupIds])
        .filter((id): id is string => typeof id === "string" && id.length > 0 && id.length < 64)
        .slice(0, 50);
      for (const id of ids) {
        if (await isActiveSplitMember(id)) socket.join(`group:${id}`);
      }
    });

    socket.on("split:leave", (groupIds: unknown) => {
      const ids = Array.isArray(groupIds) ? groupIds : [groupIds];
      for (const id of ids) if (typeof id === "string") socket.leave(`group:${id}`);
    });

    // Имя и право писать берём из текущего членства, а не из события клиента.
    let lastTyping = 0;
    socket.on("board:typing", async (data: unknown) => {
      const tripId = (data as { tripId?: unknown } | null)?.tripId;
      if (typeof tripId !== "string" || !socket.rooms.has(`trip:${tripId}`)) return;
      const now = Date.now();
      if (now - lastTyping < 1000) return;
      lastTyping = now;
      const author = await db.tripMember.findUnique({
        where: { tripId_userId: { tripId, userId } },
        select: { displayName: true, role: true },
      }).catch(() => null);
      if (!author || author.role === "viewer" || !socket.rooms.has(`trip:${tripId}`)) return;
      socket.to(`trip:${tripId}`).emit("board:typing", {
        tripId, userName: author.displayName.slice(0, 32) || "Кто-то",
      });
    });

    socket.on("disconnect", () => {
      rooms.removeSocket(socket.id);
    });
  });
}
