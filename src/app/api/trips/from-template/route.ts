import { NextRequest, NextResponse } from "next/server";
import { TRIP_TEMPLATES } from "@/lib/trip-templates";
import { requireUser } from "@/lib/api-auth";
import { tripCreateGate } from "@/lib/app-config";
import { dayDateFor, dayEndFor } from "@/lib/trip-days";

// POST /api/trips/from-template — создать поездку из шаблона (owner = session)
export async function POST(req: NextRequest) {
  try {
    const { user: sessionUser, response } = await requireUser(req);
    if (response) return response;

    const body = await req.json();
    const { templateId, displayName, emoji, color, customTitle, startDate: startDateRaw } = body;
    const userId = sessionUser!.id;

    if (!templateId) {
      return NextResponse.json({ error: "templateId required" }, { status: 400 });
    }

    const template = TRIP_TEMPLATES.find((t) => t.id === templateId);
    if (!template) {
      return NextResponse.json({ error: "template not found" }, { status: 404 });
    }

    // дата старта от клиента (YYYY-MM-DD), иначе — сегодня
    // Те же формулы, что у поездки «с нуля»: раньше конец считался как старт + N суток и уходил
    // на день за последний день маршрута, поэтому поездка длилась на сутки дольше своих дней
    const parsed = startDateRaw ? new Date(startDateRaw) : null;
    const startDate = dayDateFor(parsed && !isNaN(parsed.getTime()) ? parsed : new Date(), 1);
    const endDate = dayEndFor(startDate, template.totalDays);

    const result = await tripCreateGate(userId, async (tx, user) => {
      const trip = await tx.trip.create({
      data: {
      title: customTitle || template.title,
      creationSource: "template",
      destination: template.destination,
      startDate,
      endDate,
      totalDays: template.totalDays,
      totalBudget: template.totalBudget,
      coverEmoji: template.coverEmoji,
      coverColor: template.coverColor,
      status: "planning",
      members: {
          create: {
            userId,
            role: "owner",
            displayName: displayName || user.name,
            emoji: emoji || user.emoji,
            color: color || user.color,
          },
        },
        days: {
          // В шаблоне расписаны только первые дни: остальные создаём пустыми в том же городе,
          // иначе поездка на 12 дней открывалась с двумя днями маршрута
          create: Array.from({ length: template.totalDays }, (_, i) => {
            const dayNumber = i + 1;
            const planned = template.days.find((d) => d.dayNumber === dayNumber);
            const base = planned ?? template.days[template.days.length - 1];
            return {
              dayNumber,
              date: dayDateFor(startDate, dayNumber),
              city: base.city,
              cityKey: base.cityKey,
              title: planned?.title ?? `День ${dayNumber}`,
              summary: planned?.summary ?? "",
              accentColor: base.accentColor,
            };
          }),
        },
      },
      include: { days: true, members: true },
    });

      // Places for each day
      for (const templateDay of template.days) {
        const dbDay = trip.days.find((d) => d.dayNumber === templateDay.dayNumber);
        if (!dbDay) continue;
        for (const place of templateDay.places) {
          await tx.place.create({
            data: {
              tripId: trip.id,
              dayId: dbDay.id,
              name: place.name,
              description: place.description,
              category: place.category,
              lat: place.lat,
              lng: place.lng,
              timeOfDay: place.timeOfDay,
              budget: place.budget,
              address: place.address,
              status: "planned",
              order: 0,
            },
          });
        }
      }

      // Foods
      for (const food of template.foods) {
        await tx.foodItem.create({
          data: {
            tripId: trip.id,
            name: food.name,
            nameCn: food.nameCn,
            description: food.description,
            city: food.city,
            price: food.price,
            emoji: food.emoji,
            order: 0,
          },
        });
      }

      // Phrases
      for (const phrase of template.phrases) {
        await tx.phrase.create({
          data: {
            tripId: trip.id,
            category: phrase.category,
            ru: phrase.ru,
            cn: phrase.cn,
            pinyin: phrase.pinyin,
            order: 0,
          },
        });
      }

      return trip;
    });

    if (!result.ok) {
      if (result.status === 403) {
        return NextResponse.json({ error: "Лимит поездок исчерпан. Перейдите на Premium.", upgrade: true }, { status: 403 });
      }
      return NextResponse.json(result.body, { status: result.status });
    }

    const { trip } = result;
    return NextResponse.json({
      id: trip.id,
      title: trip.title,
      coverEmoji: trip.coverEmoji,
      coverColor: trip.coverColor,
      message: `Поездка "${trip.title}" создана из шаблона!`,
    });
  } catch (e) {
    console.error("Create from template error:", e);
    return NextResponse.json({ error: "Failed to create trip from template" }, { status: 500 });
  }
}
