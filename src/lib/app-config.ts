import type { Prisma, User } from "@prisma/client";
import { db } from "@/lib/db";
import { isPremiumUser } from "@/lib/premium";
import { normalizeDonationUrl, normalizeWmzPurse, type SupportOptions } from "@/lib/support";

// Конфиг приложения, которым управляет админ из /admin → Настройки.
// Хранится в singleton-строке AppSettings(id="app"); до первой записи
// строка может отсутствовать — тогда действуют дефолты из кода.

export interface PlanLimits {
  maxTrips: number;
  maxMembers: number;
}

export interface AppConfig {
  registrationEnabled: boolean;
  /** Регистрация по инвайт-кодам приложения (бета-гейт). */
  inviteRequired: boolean;
  freeTripLimit: number;
  freeMemberLimit: number;
  /** Порог алерта трат ИИ на юзера в сутки (UTC). 0 = выключен. */
  aiAlertCallsPerDay: number;
  aiAlertTokensPerDay: number;
}

const DEFAULTS: AppConfig = {
  registrationEnabled: true,
  inviteRequired: false,
  freeTripLimit: 1,
  freeMemberLimit: 5,
  aiAlertCallsPerDay: 0,
  aiAlertTokensPerDay: 0,
};

/** Текущий конфиг приложения (с дефолтами, если строка настроек ещё не создана). */
export async function getAppConfig(client: Pick<Prisma.TransactionClient, "appSettings"> = db): Promise<AppConfig> {
  const row = await client.appSettings.findUnique({
    where: { id: "app" },
    select: {
      registrationEnabled: true,
      inviteRequired: true,
      freeTripLimit: true,
      freeMemberLimit: true,
      aiAlertCallsPerDay: true,
      aiAlertTokensPerDay: true,
    },
  });
  if (!row) return { ...DEFAULTS };
  return {
    registrationEnabled: row.registrationEnabled ?? DEFAULTS.registrationEnabled,
    inviteRequired: row.inviteRequired ?? DEFAULTS.inviteRequired,
    freeTripLimit: Math.max(0, row.freeTripLimit ?? DEFAULTS.freeTripLimit),
    freeMemberLimit: Math.max(1, row.freeMemberLimit ?? DEFAULTS.freeMemberLimit),
    aiAlertCallsPerDay: Math.max(0, row.aiAlertCallsPerDay ?? DEFAULTS.aiAlertCallsPerDay),
    aiAlertTokensPerDay: Math.max(0, row.aiAlertTokensPerDay ?? DEFAULTS.aiAlertTokensPerDay),
  };
}

/** Лимиты free-плана (для /api/limits и /api/trips/join). */
export async function getPlanLimits(client: Pick<Prisma.TransactionClient, "appSettings"> = db): Promise<PlanLimits> {
  const cfg = await getAppConfig(client);
  return { maxTrips: cfg.freeTripLimit, maxMembers: cfg.freeMemberLimit };
}

type TripOwner = Pick<User, "name" | "emoji" | "color" | "plan" | "planExpiry">;
type TripCreation<T> =
  | { ok: true; trip: T }
  | { ok: false; status: 404; body: { error: string } }
  | { ok: false; status: 403; body: { error: string; upgrade: true; current: number; max: number } };

/** Все способы создания, включая импорт, занимают место в лимите в одной транзакции. */
export async function tripCreateGate<T>(
  userId: string,
  create: (tx: Prisma.TransactionClient, owner: TripOwner) => Promise<T>,
  options?: { timeout?: number; maxWait?: number }
): Promise<TripCreation<T>> {
  return db.$transaction(async (tx): Promise<TripCreation<T>> => {
    // У первой поездки ещё нет TripMember для блокировки. Сериализуем записи одного владельца,
    // не мешая проверкам внешних ключей из других операций со ссылкой на User.
    const [owner] = await tx.$queryRaw<TripOwner[]>`
      SELECT "name", "emoji", "color", "plan", "planExpiry" FROM "User"
      WHERE "id" = ${userId} FOR NO KEY UPDATE
    `;
    if (!owner) return { ok: false, status: 404, body: { error: "User not found" } };
    if (!isPremiumUser(owner)) {
      // При READ COMMITTED отдельный запрос после ожидания видит запись предыдущей транзакции.
      const current = await tx.tripMember.count({ where: { userId, role: "owner" } });
      const { maxTrips } = await getPlanLimits(tx);
      if (current >= maxTrips) {
        return {
          ok: false,
          status: 403,
          body: { error: "Лимит поездок исчерпан", upgrade: true, current, max: maxTrips },
        };
      }
    }
    return { ok: true, trip: await create(tx, owner) };
  }, { ...options, isolationLevel: "ReadCommitted" });
}

/** Публичная витрина (лендинг, /login): что гостю можно знать о режиме приложения. */
export interface PublicShowcase {
  registrationEnabled: boolean;
  inviteRequired: boolean;
  demoTripToken: string | null;
  contactTelegram: string | null;
}

/** Реквизиты для блока «Поддержать» в профиле; значения проходят валидацию и при чтении (в БД мог лежать мусор). */
export async function getSupportOptions(): Promise<SupportOptions> {
  const row = await db.appSettings.findUnique({
    where: { id: "app" },
    select: {
      donationAlertsUrl: true,
      webmoneyPurse: true,
      webmoneyMerchantSecret: true,
      webmoneyMerchantSecretX20: true,
    },
  });
  const webmoneyPurse = normalizeWmzPurse(row?.webmoneyPurse);
  return {
    donationAlertsUrl: normalizeDonationUrl(row?.donationAlertsUrl),
    webmoneyPurse,
    webmoneyMerchantEnabled: Boolean(
      webmoneyPurse && row?.webmoneyMerchantSecret?.trim() && row.webmoneyMerchantSecretX20?.trim(),
    ),
  };
}

export async function getPublicShowcase(): Promise<PublicShowcase> {
  const cfg = await getAppConfig();
  // Витринные поля лежат рядом в AppSettings, но в AppConfig не нужны:
  // они про «что показать гостю», а не про правила приложения
  const row = await db.appSettings.findUnique({
    where: { id: "app" },
    select: { demoTripToken: true, contactTelegram: true },
  });
  return {
    registrationEnabled: cfg.registrationEnabled,
    inviteRequired: cfg.inviteRequired,
    demoTripToken: row?.demoTripToken?.trim() || null,
    contactTelegram: row?.contactTelegram?.trim() || null,
  };
}
