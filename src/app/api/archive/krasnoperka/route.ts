// GET /api/archive/krasnoperka
// Query params:
//   days — период в днях (по умолчанию 60, максимум 365)
// Возвращает историческую SST (температуру моря) по обоим заливам за период.
// Источник: Open-Meteo Marine API (marine-api.open-meteo.com).
//
// SST доступна с февраля 2025 (через Copernicus Marine).
// Поддерживает start_date/end_date для исторических данных.
//
// Возвращается массив объектов: { name, latitude, longitude, sst[]: { time, sst } }
// и текущее значение SST (для сравнения).
import { NextResponse } from "next/server";
import { getCached, setCached } from "@/lib/cache";

// Те же координаты заливов, что в /api/krasnoperka (обновлены на Tavrichanka/Shkotovo)
const BAYS = [
  { name: "Амурский залив",   lat: 43.2833, lon: 131.9584 },   // Tavrichanka
  { name: "Уссурийский залив", lat: 43.0833, lon: 132.3167 },   // Shkotovo
] as const;

const OM_MARINE_URL = (lat: number, lon: number, startDate: string, endDate: string) =>
  `https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}` +
  `&start_date=${startDate}&end_date=${endDate}` +
  `&hourly=sea_surface_temperature,sea_level_height_msl` +
  `&current=sea_surface_temperature,sea_level_height_msl` +  // текущая SST + текущий уровень моря
  `&timezone=auto`;

interface MarineResponse {
  latitude: number;
  longitude: number;
  hourly?: {
    time: string[];
    sea_surface_temperature?: (number | null)[];
    sea_level_height_msl?: (number | null)[];
  };
  current?: {
    sea_surface_temperature?: number | null;
    sea_level_height_msl?: number | null;
  };
  reason?: string;
  error?: boolean;
}

export interface ArchiveKrasnoperkaBay {
  name: string;
  latitude: number;
  longitude: number;
  // SST — температура моря
  sst: { time: string; sst: number | null }[];
  currentSst: number | null;
  minSst: number | null;
  maxSst: number | null;
  avgSst: number | null;
  // Sea level — высота морской поверхности (приливы/отливы), в метрах
  // Отрицательные значения — ниже среднего уровня моря (отлив)
  // Положительные — выше (прилив)
  seaLevel: { time: string; level: number | null }[];
  currentSeaLevel: number | null;
  minSeaLevel: number | null;
  maxSeaLevel: number | null;
  // Текущая фаза прилива: "rising" (растёт — к приливу), "falling" (падает — к отливу),
  // "high" (высокий прилив), "low" (низкий отлив), "unknown"
  tidePhase: "rising" | "falling" | "high" | "low" | "unknown";
}

export interface ArchiveKrasnoperkaDTO {
  startDate: string;
  endDate: string;
  bays: ArchiveKrasnoperkaBay[];
}

// Returns YYYY-MM-DD for date N days ago from today.
// Локальная дата пользователя, не UTC. По умолчанию tz=10 (Vladivostok).
// ОГРАНИЧЕНИЕ: если локальная дата в «будущем» относительно UTC (например,
// Vladivostok уже завтра, а UTC ещё сегодня), ограничиваем сегодняшней UTC-датой.
function dateNDaysAgo(n: number, tzOffsetHours = 10): string {
  const now = new Date();
  const localNow = new Date(now.getTime() + tzOffsetHours * 60 * 60 * 1000);
  localNow.setDate(localNow.getDate() - n);
  const localDateStr = localNow.toISOString().slice(0, 10);
  const todayUTC = now.toISOString().slice(0, 10);
  if (localDateStr > todayUTC) {
    return todayUTC;
  }
  return localDateStr;
}

async function fetchSSTArchive(lat: number, lon: number, startDate: string, endDate: string): Promise<MarineResponse> {
  // Marine API имеет AAAA records (IPv6), что в некоторых средах приводит к hang.
  // На Vercel serverless — обычно работает. Если будут таймауты — нужно
  // переключиться на node:https с family:4 (как в /api/krasnoperka).
  const url = OM_MARINE_URL(lat, lon, startDate, endDate);
  const resp = await fetch(url, { cache: "no-store" });
  if (!resp.ok) {
    return { latitude: lat, longitude: lon, reason: `HTTP ${resp.status}` };
  }
  return (await resp.json()) as MarineResponse;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const days = Math.min(365, Math.max(7, parseInt(url.searchParams.get("days") || "60", 10)));
  // tz offset в часах (по умолчанию 10 — Vladivostok)
  const tzParam = url.searchParams.get("tz");
  const tzOffsetHours = tzParam ? parseInt(tzParam, 10) : 10;

  // Проверено 2026-10-25: Marine API отдаёт данные за сегодня (lag ~24-36ч,
  // но за прошлые часы сегодня данные уже есть).
  // dateNDaysAgo(0, tz) уже ограничен сегодняшней UTC-датой, чтобы не запросить
  // "будущий" день.
  const endDate = dateNDaysAgo(0, tzOffsetHours);
  const startDate = dateNDaysAgo(days, tzOffsetHours);

  // Fallback dates — если запрос с endDate=сегодня упадёт с 400
  const fallbackEnd = dateNDaysAgo(1, tzOffsetHours);
  const fallbackStart = dateNDaysAgo(days, tzOffsetHours);

  const cacheKey = `archive-krasnoperka-${startDate},${endDate},${tzOffsetHours}`;
  const cached = getCached<ArchiveKrasnoperkaDTO>(cacheKey);
  if (cached) {
    return NextResponse.json({ ...cached, cached: true });
  }

  const bays = await Promise.all(
    BAYS.map(async (bay) => {
      let data = await fetchSSTArchive(bay.lat, bay.lon, startDate, endDate);
      // Если данные пустые или 400 — пробуем fallback с endDate=вчера
      const reason = data.reason;
      if (reason?.includes("400") || !data.hourly?.time?.length) {
        data = await fetchSSTArchive(bay.lat, bay.lon, fallbackStart, fallbackEnd);
      }
      const sstArr = data.hourly?.sea_surface_temperature ?? [];
      const times = data.hourly?.time ?? [];

      const sst: { time: string; sst: number | null }[] = [];
      for (let i = 0; i < times.length; i++) {
        const v = sstArr[i];
        sst.push({
          time: times[i],
          sst: v != null && !Number.isNaN(v) ? Math.round(v * 10) / 10 : null,
        });
      }

      // Уровень моря (приливы/отливы) — высота морской поверхности
      const levelArr = data.hourly?.sea_level_height_msl ?? [];
      const seaLevel: { time: string; level: number | null }[] = [];
      for (let i = 0; i < times.length; i++) {
        const v = levelArr[i];
        seaLevel.push({
          time: times[i],
          level: v != null && !Number.isNaN(v) ? Math.round(v * 100) / 100 : null,
        });
      }

      // Текущая SST — из параметра `current` Marine API (то же, что в /api/krasnoperka).
      // Раньше брали последний не-null элемент из `hourly` — но это значение для
      // конкретного часа в прошлом (на 1-3 часа отстает), поэтому расходилось с
      // /api/krasnoperka на 0.1-0.2°C. Теперь берём из current — совпадает точно.
      const currentRaw = data.current?.sea_surface_temperature;
      const currentSst = currentRaw != null && !Number.isNaN(currentRaw)
        ? Math.round(currentRaw * 10) / 10
        : null;

      // Текущий уровень моря — из current Marine API (то же, что в /api/krasnoperka)
      const currentLevelRaw = data.current?.sea_level_height_msl;
      const currentSeaLevel = currentLevelRaw != null && !Number.isNaN(currentLevelRaw)
        ? Math.round(currentLevelRaw * 100) / 100
        : null;

      // Статистика SST — игнорируем null
      const valid = sst.map(s => s.sst).filter((v): v is number => v != null);
      const minSst = valid.length > 0 ? Math.min(...valid) : null;
      const maxSst = valid.length > 0 ? Math.max(...valid) : null;
      const avgSst = valid.length > 0
        ? Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * 10) / 10
        : null;

      // Статистика уровня моря
      const validLevel = seaLevel.map(s => s.level).filter((v): v is number => v != null);
      const minSeaLevel = validLevel.length > 0
        ? Math.round(Math.min(...validLevel) * 100) / 100
        : null;
      const maxSeaLevel = validLevel.length > 0
        ? Math.round(Math.max(...validLevel) * 100) / 100
        : null;

      // Определение фазы прилива:
      // Сравниваем текущий уровень с предыдущим и следующим значениями из hourly.
      // Берём ближайший час из массива hourly к текущему времени.
      // Если level растёт → "rising", падает → "falling",
      // близко к max → "high", близко к min → "low".
      let tidePhase: "rising" | "falling" | "high" | "low" | "unknown" = "unknown";
      if (currentSeaLevel != null && validLevel.length >= 2) {
        const range = (maxSeaLevel ?? 0) - (minSeaLevel ?? 0);
        const cur = currentSeaLevel;
        // Если диапазон маленький (<5 см) — приливов почти нет, показываем unknown
        if (range < 0.05) {
          tidePhase = "unknown";
        } else if (cur >= (maxSeaLevel ?? 0) - range * 0.1) {
          tidePhase = "high";
        } else if (cur <= (minSeaLevel ?? 0) + range * 0.1) {
          tidePhase = "low";
        } else {
          // Ищем ближайший час в массиве — определяем направление
          const now = Date.now();
          // Берём смещение tz из ответа, если есть
          const offsetSec = (data as { utc_offset_seconds?: number }).utc_offset_seconds ?? 0;
          const nowLocalMs = now + offsetSec * 1000;
          // Находим индекс ближайшего часа
          let nearestIdx = 0;
          let nearestDiff = Infinity;
          for (let i = 0; i < times.length; i++) {
            const tMs = new Date(times[i] + ":00Z").getTime();
            const diff = Math.abs(tMs - nowLocalMs);
            if (diff < nearestDiff) {
              nearestDiff = diff;
              nearestIdx = i;
            }
          }
          // Сравниваем с предыдущим значением — используем seaLevel (не validLevel,
          // потому что индексы в validLevel могут быть смещены из-за null).
          const curLevel = seaLevel[nearestIdx]?.level;
          const prevLevel = seaLevel[nearestIdx - 1]?.level;
          if (curLevel != null && prevLevel != null) {
            if (curLevel > prevLevel) tidePhase = "rising";
            else if (curLevel < prevLevel) tidePhase = "falling";
            else tidePhase = "unknown";
          }
        }
      }

      return {
        name: bay.name,
        latitude: bay.lat,
        longitude: bay.lon,
        sst,
        currentSst,
        minSst,
        maxSst,
        avgSst,
        seaLevel,
        currentSeaLevel,
        minSeaLevel,
        maxSeaLevel,
        tidePhase,
      } satisfies ArchiveKrasnoperkaBay;
    })
  );

  const result: ArchiveKrasnoperkaDTO = {
    startDate,
    endDate,
    bays,
  };

  setCached(cacheKey, result);
  return NextResponse.json({ ...result, cached: false });
}
