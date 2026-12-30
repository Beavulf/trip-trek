import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/api-auth";
import { rateLimitMiddleware } from "@/lib/rate-limit";
import { checkResolvesToPublic } from "@/lib/net-guard";

// Идентификатор устройства не помещаем в URL и не раскрываем другие подписки аккаунта.
export async function GET(req: NextRequest) {
  const { user, response } = await requireUser(req);
  if (response) return response;
  const endpoint = req.headers.get("X-Push-Endpoint");
  if (!endpoint) return NextResponse.json({ error: "endpoint required" }, { status: 400 });
  try {
    const own = await db.pushSubscription.findFirst({
      where: { userId: user.id, endpoint },
      select: { id: true },
    });
    return NextResponse.json({ subscribed: !!own }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Не удалось проверить подписку" }, { status: 503 });
  }
}

// POST /api/push/subscribe — сохранить push подписку текущего пользователя
export async function POST(req: NextRequest) {
  try {
    // P0: rate limiting — 30 subscriptions per hour per IP
    const rateLimit = rateLimitMiddleware(req, "push-subscribe", 30, 60 * 60_000);
    if (rateLimit) return rateLimit;

    const { user: authUser, response } = await requireUser(req);
    if (response) return response;
    const userId = authUser!.id;

    const body = await req.json();
    const { subscription } = body;

    if (!subscription || !subscription.endpoint || !subscription.keys?.p256dh || !subscription.keys?.auth) {
      return NextResponse.json(
        { error: "subscription (endpoint + keys) required" },
        { status: 400 }
      );
    }

    // Валидация endpoint: сервер сам ходит по этому адресу (VAPID-запрос),
    // произвольная строка делала из пуша SSRF-примитив (аудит 2026-09-12)
    let endpointHost: string;
    try {
      const u = new URL(subscription.endpoint);
      if (u.protocol !== "https:") {
        return NextResponse.json({ error: "endpoint: только https" }, { status: 400 });
      }
      endpointHost = u.hostname;
    } catch {
      return NextResponse.json({ error: "endpoint: некорректный URL" }, { status: 400 });
    }
    // Общий SSRF-гард: IP-литералы (в т.ч. IPv6), внутренние зоны, одно-лейблные имена
    // и домены, чьи DNS-записи ведут на закрытые адреса (127.0.0.1.nip.io). Список
    // известных push-сервисов не фиксируем: у браузеров и UnifiedPush-дистрибьюторов
    // он открытый, и белый список молча отрезал бы часть юзеров.
    const hostCheck = await checkResolvesToPublic(endpointHost);
    if (!hostCheck.ok) {
      return NextResponse.json({ error: "endpoint: недопустимый хост" }, { status: 400 });
    }

    const existing = await db.pushSubscription.findUnique({
      where: { endpoint: subscription.endpoint },
    });

    if (existing) {
      // Чужую подписку не перехватываем (аудит 2026-09-12): переassignment
      // отсылал пуш юзера на устройство атакующего / глушил его пуши
      if (existing.userId !== userId) {
        return NextResponse.json({ error: "Эта подписка принадлежит другому пользователю" }, { status: 409 });
      }
      return NextResponse.json({ ok: true, existed: true });
    }

    await db.pushSubscription.create({
      data: {
        userId,
        endpoint: subscription.endpoint,
        p256dh: subscription.keys?.p256dh || "",
        auth: subscription.keys?.auth || "",
      },
    });

    return NextResponse.json({ ok: true, created: true });
  } catch {
    // Ошибка Prisma при вставке может содержать endpoint и ключи.
    return NextResponse.json({ error: "Subscribe failed" }, { status: 500 });
  }
}

// DELETE /api/push/subscribe — удалить свою подписку
export async function DELETE(req: NextRequest) {
  const { user: authUser, response } = await requireUser(req);
  if (response) return response;
  const userId = authUser!.id;

  const { searchParams } = new URL(req.url);
  const endpoint = req.headers.get("X-Push-Endpoint") ?? searchParams.get("endpoint");
  const all = searchParams.get("all");

  if (!endpoint && (all === "1" || all === "true")) {
    try {
      await db.pushSubscription.deleteMany({ where: { userId } });
      return NextResponse.json({ ok: true });
    } catch {
      return NextResponse.json({ error: "Не удалось отключить уведомления" }, { status: 503 });
    }
  }

  if (!endpoint) {
    return NextResponse.json({ error: "endpoint or all=1 required" }, { status: 400 });
  }

  try {
    // Условие владельца проверяем в самом запросе удаления.
    const removed = await db.pushSubscription.deleteMany({ where: { endpoint, userId } });
    if (removed.count) return NextResponse.json({ ok: true });
    const sub = await db.pushSubscription.findUnique({ where: { endpoint }, select: { userId: true } });
    if (sub && sub.userId !== userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    return NextResponse.json({ ok: true, notFound: true });
  } catch {
    return NextResponse.json({ error: "Не удалось отключить уведомления" }, { status: 503 });
  }
}
