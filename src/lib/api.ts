// Client-side API helpers using relative URLs.
// All requests go through `apiFetch`, which attaches the per-browser
// `x-user-id` header so the server can scope Spot/Catch/Session data
// to the current anonymous user.
import type { ForecastResponse, WeatherResponse } from "./types";
import type { Species } from "./species";
import type { ArchiveWeatherDTO } from "@/app/api/archive/weather/route";
import type { ArchiveKrasnoperkaDTO } from "@/app/api/archive/krasnoperka/route";
import { apiFetch } from "./user-id";

const API = "/api";

export async function apiGet<T>(path: string): Promise<T> {
  const resp = await apiFetch(`${API}${path}`, {
    headers: { "Content-Type": "application/json" },
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: resp.statusText }));
    throw new Error(err.error || "Ошибка запроса");
  }
  return resp.json() as Promise<T>;
}

export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  const resp = await apiFetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: resp.statusText }));
    throw new Error(err.error || "Ошибка запроса");
  }
  return resp.json() as Promise<T>;
}

export async function apiPatch<T>(path: string, body: unknown): Promise<T> {
  const resp = await apiFetch(`${API}${path}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: resp.statusText }));
    throw new Error(err.error || "Ошибка запроса");
  }
  return resp.json() as Promise<T>;
}

export async function apiDelete<T>(path: string): Promise<T> {
  const resp = await apiFetch(`${API}${path}`, { method: "DELETE" });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: resp.statusText }));
    throw new Error(err.error || "Ошибка запроса");
  }
  return resp.json() as Promise<T>;
}

// ---- typed helpers ----

export interface SpotDTO {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  description: string | null;
  waterType: string;
  createdAt: string;
  updatedAt: string;
}

export interface CatchDTO {
  id: string;
  spotId: string;
  species: string; // Species key or разнорыбица sub-type name (arbitrary string)
  weightKg: number;
  lengthCm: number | null;
  caughtAt: string;
  bait: string | null;
  notes: string | null;
  photo: string | null;
  sessionId: string | null;
  waterTemp: number | null;
  airTemp: number | null;
  windSpeed: number | null;
  windDir: number | null;
  pressure: number | null;
  moonPhase: number | null;
  predictedScore: number | null;
  createdAt: string;
  spot?: SpotDTO;
  session?: { id: string; startedAt: string; endedAt: string | null } | null;
}

export interface SessionDTO {
  id: string;
  spotId: string;
  startedAt: string;
  waterTemp: number | null;
  windDirOverride: number | null;
  windSpeedOverride: number | null;
  pressureOverride: number | null;
  notes: string | null;
  endedAt: string | null;
  createdAt: string;
  spot?: SpotDTO;
}

export const api = {
  spots: {
    list: () => apiGet<{ spots: SpotDTO[] }>("/spots"),
    create: (b: { name: string; latitude: number; longitude: number; description?: string; waterType: string }) =>
      apiPost<{ spot: SpotDTO }>("/spots", b),
    update: (id: string, b: Partial<{ name: string; latitude: number; longitude: number; description: string | null; waterType: string }>) =>
      apiPatch<{ spot: SpotDTO }>(`/spots/${id}`, b),
    remove: (id: string) => apiDelete<{ ok: boolean }>(`/spots/${id}`),
  },
  // Краснопёрка — отдельный прогноз (не привязан к месту). Возвращает SST по заливам
  // и статус миграции ("early" / "starting" / "ready" / "fading" / "winter" / "unknown").
  // Также возвращает текущий уровень моря (приливы/отливы) для каждого залива +
  // почасовую высоту моря за 3 дня (вчера + сегодня + завтра) и экстремумы
  // приливов/отливов — для графика в диалоге краснопёрки.
  krasnoperka: () => apiGet<{
    bays: {
      name: string;
      latitude: number;
      longitude: number;
      sst: number | null;
      status: "early" | "starting" | "ready" | "fading" | "winter" | "unknown";
      label: string;
      description: string;
      // Приливы/отливы — текущий уровень моря в метрах
      // (отрицательный = ниже среднего = отлив, положительный = выше = прилив)
      seaLevel: number | null;
      minSeaLevel: number | null;
      maxSeaLevel: number | null;
      tidePhase: "rising" | "falling" | "high" | "low" | "unknown";
      // Почасовая высота моря за 3 дня (вчера + сегодня + завтра)
      seaLevelHourly: { time: string; level: number | null }[];
      // Экстремумы приливов/отливов — локальные max/min с временем
      tideExtremes: { time: string; level: number; type: "high" | "low" }[];
    }[];
    overall: "early" | "starting" | "ready" | "fading" | "winter" | "unknown";
    overallLabel: string;
    // avg3 воздуха за 3 дня в точке Амурского залива — для отладки/информации.
    // null если не удалось получить. Используется для iceCoverSeason.
    avg3?: number | null;
    // true когда реки Приморья подо льдом (avg3 ≤ -2 °C) — сезон жидкой
    // воды закрыт, ловля краснопёрки с берега невозможна независимо от SST.
    iceCoverSeason?: boolean;
    fetchedAt: string;
  }>("/krasnoperka"),
  weather: (lat: number, lon: number, days = 7) =>
    apiGet<WeatherResponse>(`/weather?lat=${lat}&lon=${lon}&days=${days}`),
  // Архив погоды (ERA5) — давление, температура, ветер за период.
  // days по умолчанию 30, максимум 90.
  // tz — смещение локального часового пояса пользователя в часах (например, 10 для Vladivostok GMT+10).
  // Передаётся, чтобы даты «сегодня/вчера» считались по времени пользователя, а не UTC сервера.
  archiveWeather: (lat: number, lon: number, days = 30, tz?: number) => {
    const tzParam = tz != null ? `&tz=${tz}` : "";
    return apiGet<ArchiveWeatherDTO>(`/archive/weather?lat=${lat}&lon=${lon}&days=${days}${tzParam}`);
  },
  // Архив SST заливов за период — для краснопёрки.
  // days по умолчанию 60, максимум 365.
  archiveKrasnoperka: (days = 60, tz?: number) => {
    const tzParam = tz != null ? `&tz=${tz}` : "";
    return apiGet<ArchiveKrasnoperkaDTO>(`/archive/krasnoperka?days=${days}${tzParam}`);
  },
  forecast: (b: {
    spotId: string;
    waterTempOverride?: number | null;
    windDirOverride?: number | null;
    windSpeedOverride?: number | null;
    pressureOverride?: number | null;
    targetSpecies?: Species | null;
  }) => apiPost<ForecastResponse>("/forecast", b),
  sessions: {
    list: (activeOnly = false) => apiGet<{ sessions: SessionDTO[] }>(`/sessions${activeOnly ? "?active=1" : ""}`),
    create: (b: {
      spotId: string;
      waterTemp?: number | null;
      windDirOverride?: number | null;
      windSpeedOverride?: number | null;
      pressureOverride?: number | null;
      notes?: string | null;
    }) => apiPost<{ session: SessionDTO }>("/sessions", b),
    update: (id: string, b: Partial<{ waterTemp: number | null; windDirOverride: number | null; windSpeedOverride: number | null; pressureOverride: number | null; notes: string | null }>) =>
      apiPatch<{ session: SessionDTO }>(`/sessions/${id}`, b),
    end: (id: string) => apiPost<{ session: SessionDTO }>(`/sessions/${id}/end`),
  },
  catches: {
    list: (filter?: { spotId?: string; species?: string }) => {
      const q = new URLSearchParams();
      if (filter?.spotId) q.set("spotId", filter.spotId);
      if (filter?.species) q.set("species", filter.species);
      const s = q.toString();
      return apiGet<{ catches: CatchDTO[] }>(`/catches${s ? "?" + s : ""}`);
    },
    create: (b: {
      spotId: string;
      species: string; // accepts Species key OR разнорыбица sub-type name
      weightKg: number;
      lengthCm?: number | null;
      caughtAt?: string;
      bait?: string | null;
      notes?: string | null;
      photo?: string | null;
      sessionId?: string | null;
      waterTemp?: number | null;
      airTemp?: number | null;
      windSpeed?: number | null;
      windDir?: number | null;
      pressure?: number | null;
      moonPhase?: number | null;
      predictedScore?: number | null;
    }) => apiPost<{ catch: CatchDTO }>("/catches", b),
    batch: (b: {
      count: number;
      spotId: string;
      species: string; // accepts Species key OR разнорыбица sub-type name
      weightKg: number;
      lengthCm?: number | null;
      caughtAt?: string;
      bait?: string | null;
      notes?: string | null;
      photo?: string | null;
      sessionId?: string | null;
      waterTemp?: number | null;
      airTemp?: number | null;
      windSpeed?: number | null;
      windDir?: number | null;
      pressure?: number | null;
      moonPhase?: number | null;
      predictedScore?: number | null;
    }) => apiPost<{ count: number; catches: CatchDTO[] }>("/catches/batch", b),
    remove: (id: string) => apiDelete<{ ok: boolean }>(`/catches/${id}`),
  },
  analytics: (spotId?: string) =>
    apiGet<unknown>(spotId ? `/analytics?spotId=${spotId}` : "/analytics"),
  seed: () => apiPost<{ created: number; updated: number; total: number }>("/seed"),
  reset: () => apiPost<{ ok: boolean }>("/reset", { confirm: "DELETE" }),
  // One-time claim of legacy pre-isolation data. Idempotent — no-op after
  // first call returns nonzero. See src/app/api/migrate/route.ts.
  migrate: () =>
    apiPost<{ claimed: { spots: number; catches: number; sessions: number }; userId: string }>("/migrate"),
};
