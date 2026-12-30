import type { QueryClient } from "@tanstack/react-query";
import type { Socket } from "socket.io-client";

// При disconnect от сервера socket.io не переподключается автоматически.
// После ротации cookie в соседней вкладке можно вернуться в те же комнаты
// без перезагрузки страницы и потери ввода. Проверку и очистку локальных
// копий выполняет тот же useAuth, что и при первом открытии.
export function watchSessionSocket(socket: Socket, client: QueryClient) {
  let closed = false;
  let timer: ReturnType<typeof setTimeout>;
  const key = ["auth-session"];
  const user = () => client.getQueryData<{ user: { id: string } | null }>(key)?.user?.id;
  const verify = (reconnect: boolean, delay = reconnect ? 900 : 500) => {
    const previous = user();
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (closed || socket.connected) return;
      try {
        await client.refetchQueries({ queryKey: key, exact: true }, { throwOnError: true });
        if (!closed && reconnect && previous && previous === user() && !socket.connected) socket.connect();
      } catch {
        // Недоступность сервера не равнозначна выходу.
        if (!closed) verify(reconnect, 10_000);
      }
    }, delay);
  };
  const disconnect = (reason: string) => {
    if (reason === "io server disconnect") verify(true);
    else clearTimeout(timer);
  };
  const failed = (error: Error) => {
    if (error.message === "unauthorized") verify(false);
    if (error.message === "unavailable") {
      clearTimeout(timer);
      timer = setTimeout(() => { if (!closed && !socket.connected) socket.connect(); }, 10_000);
    }
  };
  socket.on("disconnect", disconnect);
  socket.on("connect_error", failed);
  return () => {
    closed = true;
    clearTimeout(timer);
    socket.off("disconnect", disconnect);
    socket.off("connect_error", failed);
  };
}
