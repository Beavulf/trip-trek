import { NextResponse, type NextRequest } from "next/server";
import { sanitizeInviteParam } from "@/app/landing/showcase";
import { LAST_GROUP_COOKIE, isGroupId } from "@/lib/split/last-group";

// Гость, открывший корень, раньше получал полный SPA-бандл (~700 KiB) и редирект
// на /login уже на клиенте после гидратации. Теперь корень отдаёт 307 сразу,
// а клиентский useEffect в src/app/app-client.tsx остаётся запасным путём.
// «Сочтёмся» (/split/*) — то же, но с возвратом на тот же адрес после входа; страница приглашения
// /split/join открыта и гостю: превью группы он должен увидеть ДО регистрации.
export function proxy(req: NextRequest) {
  // Штатные пути уже обслужены server/static-uploads.ts с проверкой прав.
  // Next не должен отдавать вторую копию из старого public/uploads на локальном стенде.
  if (req.nextUrl.pathname.startsWith("/uploads/")) {
    return new NextResponse(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const hasSession =
    req.cookies.has("next-auth.session-token") ||
    req.cookies.has("__Secure-next-auth.session-token");
  if (hasSession) {
    // «Сочтёмся» открывается сразу в последней группе: частое действие — добавить трату, хаб для него лишний шаг.
    // Хаб остаётся по адресу /split?all=1 (кнопка «назад» в группе). Id в cookie проверяем шаблоном; права на
    // группу проверит сама страница (нет доступа → cookie стирается, остаётся обычный хаб)
    const { pathname, searchParams } = req.nextUrl;
    if (pathname === "/split" && !searchParams.has("all")) {
      const last = req.cookies.get(LAST_GROUP_COOKIE)?.value;
      if (isGroupId(last)) return NextResponse.redirect(new URL(`/split/${last}`, req.url));
    }
    return NextResponse.next();
  }

  const { pathname, search } = req.nextUrl;
  if (pathname === "/split/join") return NextResponse.next();

  const login = new URL("/login", req.url);
  if (pathname.startsWith("/split")) {
    login.searchParams.set("callbackUrl", `${pathname}${search}`);
  } else {
    // У короткой ссылки на главную те же код регистрации и метки, что у /landing.
    // Параметры управления формой (mode, callbackUrl) из неё не берём.
    const code = sanitizeInviteParam(req.nextUrl.searchParams.get("code"));
    if (code) login.searchParams.set("code", code);
    for (const [key, value] of req.nextUrl.searchParams) {
      if (key.startsWith("utm_")) login.searchParams.append(key, value);
    }
  }
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/", "/uploads/:path*", "/split", "/split/:path*"],
};
