import { KNOWN_CITIES } from "./city-coords";

export interface Participant {
  id: string;
  name: string;
  color: string;
  emoji: string;
  role: string | null;
  budget: number | null;
  /** Email участника: отдаётся только владельцу поездки (PII, аудит 2026-09-13) */
  email?: string | null;
  /** Фото профиля — рисуется вместо эмодзи там, где показываем участника */
  avatarUrl?: string | null;
  /** Когда вошёл в поездку — событие «присоединился» в ленте */
  joinedAt?: string;
  /** Реквизиты для возврата долгов («куда переводить») — экран расчёта бюджета */
  paymentDetails?: string | null;
  /** Вышел/исключён, но фигурирует в тратах: остаётся в расчёте долгов (см. lib/budget/people.ts) */
  former?: boolean;
}

export interface Place {
  id: string;
  name: string;
  description: string | null;
  category: string;
  lat: number;
  lng: number;
  dayId: string;
  timeOfDay: string | null;
  /** Старые копии маршрута могут не содержать расписание. */
  startMinute?: number | null;
  durationMin?: number | null;
  travelMin?: number | null;
  fixed?: boolean;
  status: "planned" | "visited" | "current";
  budget: number | null;
  address: string | null;
  notes: string | null;
  rating: number | null;
  visitedAt: string | null;
  order: number;
  /** Отель перенесён в «Жильё»: его сумма считается там (см. lib/lodging-import) */
  lodgingId?: string | null;
}

export interface Day {
  id: string;
  dayNumber: number;
  date: string;
  city: string;
  cityKey: string;
  title: string;
  summary: string | null;
  accentColor: string | null;
  places: Place[];
  photos: Photo[];
  _count?: { places: number; photos: number; expenses: number };
}

export interface Photo {
  id: string;
  url: string;
  thumbUrl: string | null;
  /** sha256 оригинала — дедуп повторных загрузок (батч помечает дубли) */
  contentHash?: string | null;
  caption: string | null;
  isFavorite: boolean;
  /** Скрыто от гостей публичной страницы /p/<token> (в самой поездке видно как обычно) */
  hiddenFromPublic?: boolean;
  placeId: string | null;
  dayId: string;
  userId: string | null;
  user: { id: string; name: string; emoji: string; color: string; avatarUrl?: string | null } | null;
  place: { name: string; lat: number | null; lng: number | null } | null;
  day: { dayNumber: number; city: string; cityKey: string } | null;
  lat: number | null;
  lng: number | null;
  address: string | null;
  takenAt: string;
  /** Метаданные размеров — для aspect-ratio плиток галереи (могут отсутствовать) */
  width?: number | null;
  height?: number | null;
}

export interface Expense {
  id: string;
  amount: number;
  category: string;
  description: string;
  paidById: string;
  paidBy: Participant;
  dayId: string | null;
  day: { dayNumber: number; city: string } | null;
  splitWith?: string;
  excludeSelf?: boolean;
  originalAmount?: number | null;
  originalCurrency?: string | null;
  createdAt: string;
}

export interface JournalEntry {
  id: string;
  dayId: string;
  userId: string | null;
  user: { id: string; name: string; emoji: string; color: string; avatarUrl?: string | null } | null;
  day: { dayNumber: number; city: string } | null;
  mood: string | null;
  content: string;
  createdAt: string;
  updatedAt?: string;
}

/**
 * Слим-день из GET /api/trip: мета дня + счётчики, БЕЗ массива мест.
 * Дни с местами — это модель чтения GET /api/route (см. Day + useRouteDays).
 */
export interface TripDay {
  id: string;
  dayNumber: number;
  date: string;
  city: string;
  cityKey: string;
  title: string;
  summary: string | null;
  accentColor: string | null;
  placesCount: number;
  visitedCount: number;
}

export interface TripSummary {
  settings: {
    id: string;
    title: string;
    startDate: string;
    endDate: string | null;
    totalDays: number;
    totalBudget: number;
    currency: string;
    currentUserId: string | null;
    inviteCode?: string | null;
    /** Кто может приглашать: false — только владелец (код не-владельцам не отдаётся) */
    allowMemberInvites?: boolean;
    /** Откуда totalBudget: "members" — сумма личных бюджетов (у всех не-зрителей задан), "trip" — общее поле поездки */
    budgetSource?: "members" | "trip";
    tripId?: string;
  };
  trip?: {
    id: string;
    title: string;
    destination: string;
    inviteCode: string | null;
    coverColor: string;
    coverEmoji: string;
    status: string;
  };
  participants: Participant[];
  /** Бывшие участники, чьи id остались в тратах (вышли/исключены/забанены): нужны расчёту долгов */
  formerParticipants?: Participant[];
  currentDayNumber: number;
  dayProgress: number;
  placeProgress: number;
  visitedPlaces: number;
  totalPlaces: number;
  totalSpent: number;
  remainingBudget: number;
  totalPhotos: number;
  totalJournals: number;
  days: TripDay[];
}

export interface Weather {
  city: string;
  cityKey: string;
  temperature: number;
  apparent: number;
  humidity: number;
  wind: number;
  code: number;
  label: string;
  emoji: string;
  max: number;
  min: number;
  /** День (1) или ночь (0) в городе сейчас */
  isDay?: boolean;
  /** UV-индекс сегодня (максимальный за день), 0…11+ */
  uv?: number | null;
  /** Восход/закат сегодня, локальное время города: "2026-09-12T06:12" */
  sunrise?: string | null;
  sunset?: string | null;
  /** Часовой пояс города (IANA), например "Asia/Shanghai" */
  timezone?: string | null;
  /** Почасовой прогноз на 24 часа от текущего часа (время города) */
  hours?: WeatherHour[];
  forecast?: WeatherDay[];
  fallback?: boolean;
}

export interface WeatherHour {
  /** Локальное время города: "2026-09-12T14:00" */
  time: string;
  temp: number;
  code: number;
  label: string;
  emoji: string;
  precip: number;
  isDay: boolean;
}

export interface WeatherDay {
  date: string;
  max: number;
  min: number;
  code: number;
  label: string;
  emoji: string;
  precip: number;
}

export const CATEGORY_META: Record<string, { label: string; emoji: string; color: string }> = {
  sight: { label: "Достопримечательность", emoji: "🏛️", color: "#f97316" },
  temple: { label: "Храм", emoji: "⛩️", color: "#dc2626" },
  viewpoint: { label: "Смотровая", emoji: "🔭", color: "#7c3aed" },
  beach: { label: "Пляж", emoji: "🏖️", color: "#0891b2" },
  market: { label: "Улица/рынок", emoji: "🛍️", color: "#ea580c" },
  casino: { label: "Казино", emoji: "🎰", color: "#be185d" },
  restaurant: { label: "Ресторан", emoji: "🍽️", color: "#16a34a" },
  cafe: { label: "Кафе", emoji: "☕", color: "#a16207" },
  bar: { label: "Бар", emoji: "🍸", color: "#db2777" },
  hotel: { label: "Отель", emoji: "🏨", color: "#475569" },
  transport: { label: "Транспорт", emoji: "🚄", color: "#0ea5e9" },
  park: { label: "Парк", emoji: "🌳", color: "#15803d" },
};

/** Короткие подписи категорий для тесных чипов (полные — в CATEGORY_META.label и подсказке) */
export const CATEGORY_SHORT: Record<string, string> = {
  sight: "Место",
  temple: "Храм",
  viewpoint: "Смотровая",
  beach: "Пляж",
  market: "Рынок",
  casino: "Казино",
  restaurant: "Еда",
  cafe: "Кофе",
  bar: "Бар",
  hotel: "Отель",
  transport: "Транспорт",
  park: "Парк",
};


export const EXPENSE_CATEGORIES: Record<string, { label: string; emoji: string; color: string }> = {
  accommodation: { label: "Проживание", emoji: "🏨", color: "#8b5cf6" },
  food: { label: "Питание", emoji: "🍜", color: "#f97316" },
  transport: { label: "Транспорт", emoji: "🚄", color: "#06b6d4" },
  attractions: { label: "Достопримечательности", emoji: "🎟️", color: "#ec4899" },
  casino: { label: "Казино", emoji: "🎰", color: "#be185d" },
  shopping: { label: "Шопинг", emoji: "🛍️", color: "#84cc16" },
  other: { label: "Прочее", emoji: "💸", color: "#64748b" },
};

/** All known cities (not China-only). Source: city-coords.KNOWN_CITIES */
export const CITIES = Object.values(KNOWN_CITIES).map((c) => ({
  key: c.key,
  name: c.name,
  color: c.color ?? "#0ea5e9",
  lat: c.lat,
  lng: c.lng,
}));
