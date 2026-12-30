import { NextRequest, NextResponse } from "next/server";
import jwt from "jsonwebtoken";
import { getJwtSecret, sessionIsCurrent, type SessionStamp } from "@/lib/api-auth";
import { db } from "@/lib/db";
import { isPremiumUser } from "@/lib/premium";
import { sanitizeState } from "@/lib/onboarding-state";

// GET /api/auth/custom-session — кастомная сессия (читает наш JWT).
// Роль и план сверяются с БД: JWT живёт 30 дней, а premium/admin должны
// применяться (и сниматься) без пере-логина. Удалённый из БД пользователь
// получает user:null — то есть автоматический разлогин.
export async function GET(req: NextRequest) {
  const token = req.cookies.get("next-auth.session-token")?.value;

  if (!token) {
    return NextResponse.json({ user: null });
  }

  let decoded: SessionStamp & { id: string };
  try {
    const secret = getJwtSecret();
    // algorithms задан жёстко — как в api-auth (только тот формат, каким выдаём)
    decoded = jwt.verify(token, secret, { algorithms: ["HS256"] }) as SessionStamp & { id: string };
  } catch {
    // Invalid token
    return NextResponse.json({ user: null });
  }

  if (!decoded?.id) return NextResponse.json({ user: null });

  try {
    const row = await db.user.findUnique({
      where: { id: decoded.id },
      select: { id: true, name: true, email: true, emoji: true, color: true, avatarUrl: true, plan: true, planExpiry: true, role: true, passwordChangedAt: true, onboardingCompletedAt: true, onboardingState: true, createdAt: true },
    });

    if (!row) return NextResponse.json({ user: null });

    if (!sessionIsCurrent(decoded, row.passwordChangedAt)) {
      return NextResponse.json({ user: null });
    }

    return NextResponse.json({
      user: {
        id: row.id,
        name: row.name,
        email: row.email,
        emoji: row.emoji || "👤",
        color: row.color || "#94a3b8",
        avatarUrl: row.avatarUrl,
        plan: row.plan,
        planExpiry: row.planExpiry,
        isPremium: isPremiumUser(row),
        isAdmin: row.role === "admin",
        // null = обучение ещё не показывали (welcome-tour сам решит, открываться ли)
        onboardingCompletedAt: row.onboardingCompletedAt,
        // Подробный прогресс обучения (туры, пауза, подсказки) — src/lib/onboarding-state.ts
        onboardingState: sanitizeState(row.onboardingState),
        // Дата регистрации: новичку не показываем историю обновлений как непрочитанную (lib/updates.ts)
        createdAt: row.createdAt,
      },
    });
  } catch {
    // user:null означает подтверждённый выход и стирает офлайн-справку на устройстве.
    console.error("[custom-session] DB lookup failed");
    return NextResponse.json({ error: "Не удалось проверить сессию" }, { status: 503 });
  }
}
