// GET /api/archive/weather
// Query params:
//   lat, lon — координаты места
//   days — период в днях (по умолчанию 30, максимум 90)
// Возвращает исторические погодные данные за период (ERA5 reanalysis от ECMWF).
// Источник: Open-Meteo Historical Weather API (archive-api.open-meteo.com).
//
// Данные доступны с 1940 года, разрешение 1 час, обновление с задержкой 5 дней.
// Для нашей задачи (давление за последний месяц) — более чем достаточно.
//
// Возвращаются массивы: time, pressure_msl (преобразуется в mmHg), temperature_2m,
// wind_speed_10m, wind_direction_10m, precipitation, cloud_cover.
import { NextResponse } from "next/server";
import { getCached, setCached } from "@/lib/cache";
import { HPA_TO_MMHG } from "@/lib/forecast";

// Open-Meteo Historical Weather API — ERA5 reanalysis
// ВАЖНО: Archive API использует pressure_msl (как Forecast API), а НЕ sea_level_pressure.
// Имена параметров проверены 2026-10-25 — работает.
const OM_ARCHIVE_URL = (lat: number, lon: number, startDate: string, endDate: string) =>
  `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}` +
  `&start_date=${startDate}&end_date=${endDate}` +
  `&hourly=pressure_msl,temperature_2m,wind_speed_10m,wind_direction_10m,precipitation,cloud_cover` +
  `&timezone=auto&wind_speed_unit=ms`;

interface ArchiveWeatherResponse {
  latitude: number;
  longitude: number;
  timezone: string;
  utc_offset_seconds: number;
  hourly: {
    time: string[];
    pressure_msl: number[];         // hPa (то же что sea_level_pressure, но под именем как в Forecast API)
    temperature_2m: number[];        // °C
    wind_speed_10m: number[];        // m/s
    wind_direction_10m: number[];    // degrees
    precipitation: number[];         // mm
    cloud_cover: number[];           // %
  };
  hourly_units: Record<string, string>;
}

export interface ArchiveWeatherDTO {
  latitude: number;
  longitude: number;
  timezone: string;
  utcOffsetSeconds: number;
  startDate: string;
  endDate: string;
  hours: {
    time: string;
    pressureMmHg: number;     // преобразовано в mmHg
    pressureTrend: number;    // delta vs 3ч назад
    temperature: number;
    windSpeed: number;
    windDir: number;
    precipitation: number;
    cloudCover: number;
  }[];
}

// Returns YYYY-MM-DD for date N days ago from today.
// ВАЖНО: используем локальную дату пользователя, а не UTC, чтобы график
// показывал «сегодня» по времени пользователя, а не сервера (UTC).
// На Vercel Date.now() возвращает UTC — мы прибавляем смещение локального часового пояса
// из query-параметра tz (часы), если он задан. По умолчанию — Vladivostok GMT+10.
//
// ОГРАНИЧЕНИЕ: если локальная дата в «будущем» относительно UTC (например, на сервере
// UTC = 26.10 00:30, а Vladivostok уже 26.10 10:30 — локальная дата 26.10, но UTC ещё 25.10),
// то Archive API не имеет данных за «будущий» день → 400. Поэтому ограничиваем endDate
// сегодняшней UTC-датой.
function dateNDaysAgo(n: number, tzOffsetHours = 10): string {
  const now = new Date();
  const localNow = new Date(now.getTime() + tzOffsetHours * 60 * 60 * 1000);
  localNow.setDate(localNow.getDate() - n);
  const localDateStr = localNow.toISOString().slice(0, 10);
  // Сегодня UTC — гарантированно не «в будущем» для Archive API
  const todayUTC = now.toISOString().slice(0, 10);
  if (localDateStr > todayUTC) {
    return todayUTC;
  }
  return localDateStr;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const lat = parseFloat(url.searchParams.get("lat") || "");
  const lon = parseFloat(url.searchParams.get("lon") || "");
  const days = Math.min(90, Math.max(1, parseInt(url.searchParams.get("days") || "30", 10)));
  // tz offset в часах (по умолчанию 10 — Vladivostok). Клиент передаёт своё смещение,
  // чтобы даты «сегодня/вчера» считались по времени пользователя, а не UTC.
  const tzParam = url.searchParams.get("tz");
  const tzOffsetHours = tzParam ? parseInt(tzParam, 10) : 10;

  if (Number.isNaN(lat) || Number.isNaN(lon)) {
    return NextResponse.json({ error: "Не указаны координаты" }, { status: 400 });
  }

  // Проверено 2026-10-25: Archive API отдаёт данные вплоть до сегодняшнего дня
  // (использует ECMWF IFS с lag ~2 дня для данных после 2017, не ERA5 с lag 5).
  // Поэтому endDate = сегодня, startDate = N дней назад.
  // Функция dateNDaysAgo уже ограничивает endDate сегодняшней UTC-датой, чтобы
  // не запросить "будущий" день, которого у Archive API ещё нет.
  const endDate = dateNDaysAgo(0, tzOffsetHours);
  const startDate = dateNDaysAgo(days, tzOffsetHours);

  // Cache key includes lat/lon + dates + tz (cache survives 30min via existing TTL)
  const key = `archive-weather-${lat.toFixed(3)},${lon.toFixed(3)},${startDate},${endDate},${tzOffsetHours}`;
  const cached = getCached<ArchiveWeatherDTO>(key);
  if (cached) {
    return NextResponse.json({ ...cached, cached: true });
  }

  const apiUrl = OM_ARCHIVE_URL(lat, lon, startDate, endDate);

  // Двойной запрос с fallback: если запрос с endDate=сегодня падает (например,
  // Archive API ещё не имеет данных за этот день), пробуем endDate=вчера.
  // Это защита от edge-case, когда локальное время пользователя "уже завтра"
  // относительно UTC.
  const doFetch = async (url: string): Promise<Response> => {
    const r = await fetch(url, { cache: "no-store" });
    if (r.status === 429) {
      await new Promise(res => setTimeout(res, 2000));
      return fetch(url, { cache: "no-store" });
    }
    return r;
  };

  let resp: Response;
  try {
    resp = await doFetch(apiUrl);
  } catch (e) {
    return NextResponse.json(
      { error: "Сеть недоступна: " + (e as Error).message },
      { status: 503 }
    );
  }
  // Если 400 (Bad Request) — может быть, endDate "в будущем" для Archive API.
  // Пробуем endDate=вчера (dateNDaysAgo(1, tz)).
  if (resp.status === 400) {
    const fallbackEnd = dateNDaysAgo(1, tzOffsetHours);
    if (fallbackEnd !== endDate) {
      const fallbackStart = dateNDaysAgo(days, tzOffsetHours);
      const fallbackUrl = OM_ARCHIVE_URL(lat, lon, fallbackStart, fallbackEnd);
      try {
        resp = await doFetch(fallbackUrl);
      } catch (e) {
        return NextResponse.json(
          { error: "Сеть недоступна: " + (e as Error).message },
          { status: 503 }
        );
      }
    }
  }

  if (!resp.ok) {
    // Archive API часто возвращает JSON с описанием ошибки в body — выводим для отладки
    let detail = "";
    try {
      const errBody = await resp.json();
      detail = errBody?.reason || errBody?.error || JSON.stringify(errBody);
    } catch {
      try {
        detail = await resp.text();
      } catch {
        detail = "";
      }
    }
    return NextResponse.json(
      {
        error: `Open-Meteo Archive API: ${resp.status}`,
        detail,
        url: apiUrl,
        startDate,
        endDate,
      },
      { status: 502 }
    );
  }

  const data = (await resp.json()) as ArchiveWeatherResponse;
  if (!data.hourly || !data.hourly.time) {
    return NextResponse.json(
      { error: "Нет данных в ответе Open-Meteo" },
      { status: 502 }
    );
  }

  // Преобразование в DTO с mmHg и pressure trend (delta vs 3ч назад)
  // Archive API отдаёт данные за весь текущий день (до 23:00) — часы после
  // текущего времени это прогнозные/предварительные данные ECMWF IFS, не reanalysis.
  // Не обрезаем — пусть график рисует до конца суток, а вертикальная линия
  // на фронте отделит архив от прогноза.
  const pressureMmHgArr = data.hourly.pressure_msl.map(p => p * HPA_TO_MMHG);
  const hours: ArchiveWeatherDTO["hours"] = [];
  for (let i = 0; i < data.hourly.time.length; i++) {
    const pNow = pressureMmHgArr[i];
    const p3ago = i >= 3 ? pressureMmHgArr[i - 3] : pNow;
    hours.push({
      time: data.hourly.time[i],
      pressureMmHg: Math.round(pNow * 10) / 10,
      pressureTrend: Math.round((pNow - p3ago) * 10) / 10,
      temperature: Math.round(data.hourly.temperature_2m[i] * 10) / 10,
      windSpeed: Math.round(data.hourly.wind_speed_10m[i] * 10) / 10,
      windDir: data.hourly.wind_direction_10m[i],
      precipitation: Math.round(data.hourly.precipitation[i] * 10) / 10,
      cloudCover: data.hourly.cloud_cover[i],
    });
  }

  const result: ArchiveWeatherDTO = {
    latitude: data.latitude,
    longitude: data.longitude,
    timezone: data.timezone,
    utcOffsetSeconds: (data as { utc_offset_seconds?: number }).utc_offset_seconds ?? 0,
    startDate,
    endDate,
    hours,
  };

  setCached(key, result);
  return NextResponse.json({ ...result, cached: false });
}
