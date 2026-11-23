// GET /api/krasnoperka
// Returns SST per bay (separately, no averaging) and migration readiness status.
// Краснопёрка migration: when SST in bay cools to 8-12°C, redfins migrate into
// rivers flowing into that bay. SST > 12°C → still in sea (too early).
// SST < 8°C → already in wintering holes.
import { NextResponse } from "next/server";
import https from "node:https";
import { getCached, setCached } from "@/lib/cache";
import { isIceCoverSeason } from "@/lib/forecast";

// Координаты заливов — обновлены 2026-10-29 на Tavrichanka (Амурский) и Shkotovo
// (Уссурийский). Раньше были 43.244764/131.849619 и 43.239640/132.277731 — точки
// в открытом заливе. Новые координаты — близко к берегу, рядом с устьями рек
// (Раздольная/Суйфун и Артемовка/Шкотовка), что:
//   1. Даёт лучшее совпадение данных приливов с tideschart.com (который использует
//      локальные модели для Tavrichanka и Shkotovo)
//   2. SST чуть ближе к берегу — актуальнее для краснопёрки (ход зависит от температуры
//      в устьях рек, не в открытом заливе)
// Разница в SST ~0.2-0.4°C — в пределах точности модели Copernicus Marine (9 км).
const BAYS = [
  { name: "Амурский залив",   lat: 43.2833, lon: 131.9584 },   // Tavrichanka
  { name: "Уссурийский залив", lat: 43.0833, lon: 132.3167 },   // Shkotovo
] as const;

const OM_MARINE_URL = (lat: number, lon: number) =>
  `https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}` +
  `&current=sea_surface_temperature,sea_level_height_msl` +
  `&hourly=sea_level_height_msl&forecast_days=2&past_days=1&timezone=auto`;

interface MarineResponse {
  current?: {
    sea_surface_temperature?: number | null;
    sea_level_height_msl?: number | null;
  };
  hourly?: {
    time: string[];
    sea_level_height_msl?: (number | null)[];
  };
  utc_offset_seconds?: number;
  reason?: string;
  error?: boolean;
}

interface TideExtreme {
  time: string;       // ISO-строка локального времени (Vladivostok)
  level: number;      // высота моря в м
  type: "high" | "low"; // максимум (прилив) или минимум (отлив)
}

interface MarineData {
  sst: number | null;
  seaLevel: number | null;
  minSeaLevel: number | null;
  maxSeaLevel: number | null;
  tidePhase: "rising" | "falling" | "high" | "low" | "unknown";
  // Почасовая высота моря за прошлые 24ч + будущие 48ч (3 дня total).
  // Используется для графика приливов в диалоге краснопёрки.
  seaLevelHourly: { time: string; level: number | null }[];
  // Экстремумы прилива/отлива (время, высота, тип) — для отображения
  // в виде меток "Прилив до 03:37, отлив до 11:22, ..."
  tideExtremes: TideExtreme[];
}

// Fetch SST + sea level via node:https with family:4 (IPv4 only). Needed because
// marine-api.open-meteo.com has AAAA records and Node's undici fetch can hang
// on IPv6 in some environments (Docker, IPv6-broken networks).
function fetchMarineAt(lat: number, lon: number): Promise<MarineData> {
  const url = OM_MARINE_URL(lat, lon);
  // Empty result — для всех error paths, чтобы не дублировать код
  const EMPTY: MarineData = {
    sst: null, seaLevel: null, minSeaLevel: null, maxSeaLevel: null,
    tidePhase: "unknown",
    seaLevelHourly: [],
    tideExtremes: [],
  };
  return new Promise<MarineData>((resolve) => {
    const req = https.get(url, { family: 4, timeout: 8000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        resolve(EMPTY);
        return;
      }
      let data = "";
      res.on("data", (chunk: Buffer) => { data += chunk.toString(); });
      res.on("end", () => {
        try {
          const d = JSON.parse(data) as MarineResponse;
          if (d.error) {
            resolve(EMPTY);
            return;
          }
          const sst = d.current?.sea_surface_temperature;
          const seaLevel = d.current?.sea_level_height_msl;

          // Statistic по уровню моря за период (прошлые 24ч + будущие 48ч)
          const times = d.hourly?.time ?? [];
          const levelArr = d.hourly?.sea_level_height_msl ?? [];
          const validLevel = levelArr.filter((v): v is number => v != null && !Number.isNaN(v));
          const minSeaLevel = validLevel.length > 0 ? Math.min(...validLevel) : null;
          const maxSeaLevel = validLevel.length > 0 ? Math.max(...validLevel) : null;

          // Определение фазы прилива
          let tidePhase: "rising" | "falling" | "high" | "low" | "unknown" = "unknown";
          if (seaLevel != null && validLevel.length >= 2) {
            const range = (maxSeaLevel ?? 0) - (minSeaLevel ?? 0);
            if (range < 0.05) {
              tidePhase = "unknown";
            } else if (seaLevel >= (maxSeaLevel ?? 0) - range * 0.1) {
              tidePhase = "high";
            } else if (seaLevel <= (minSeaLevel ?? 0) + range * 0.1) {
              tidePhase = "low";
            } else {
              // Находим ближайший час и сравниваем с предыдущим
              // times уже объявлено выше — используем его
              const offsetSec = d.utc_offset_seconds ?? 0;
              const nowLocalMs = Date.now() + offsetSec * 1000;
              let nearestIdx = 0;
              let nearestDiff = Infinity;
              for (let i = 0; i < times.length; i++) {
                // tMs — локальное время, интерпретированное как UTC (как и nowLocalMs).
              // НЕ прибавляем offset — иначе двойное смещение!
              const tMs = new Date(times[i] + ":00Z").getTime();
                const diff = Math.abs(tMs - nowLocalMs);
                if (diff < nearestDiff) {
                  nearestDiff = diff;
                  nearestIdx = i;
                }
              }
              const curLevel = levelArr[nearestIdx];
              const prevLevel = nearestIdx > 0 ? levelArr[nearestIdx - 1] : null;
              if (curLevel != null && prevLevel != null) {
                if (curLevel > prevLevel) tidePhase = "rising";
                else if (curLevel < prevLevel) tidePhase = "falling";
              }
            }
          }

          resolve({
            sst: sst != null && !Number.isNaN(sst) ? sst : null,
            seaLevel: seaLevel != null && !Number.isNaN(seaLevel) ? Math.round(seaLevel * 100) / 100 : null,
            minSeaLevel: minSeaLevel != null ? Math.round(minSeaLevel * 100) / 100 : null,
            maxSeaLevel: maxSeaLevel != null ? Math.round(maxSeaLevel * 100) / 100 : null,
            tidePhase,
            // Почасовая высота моря — для графика в диалоге краснопёрки
            seaLevelHourly: times.map((t, i) => {
              const v = levelArr[i];
              return {
                time: t,
                level: v != null && !Number.isNaN(v) ? Math.round(v * 100) / 100 : null,
              };
            }),
            // Экстремумы прилива/отлива — локальные максимумы и минимумы
            // Без фильтра — оставляем все экстремумы (раньше был фильтр > 0.03 м,
            // но он отсекал половину событий, сравнивая с tideschart.com).
            // ВНИМАНИЕ: Open-Meteo (Copernicus Marine) даёт сглаженные данные
            // с разрешением ~9 км и часовым шагом — времена экстремумов приближённые
            // (округлены до часа), а абсолютные значения могут отличаться от
            // tideschart.com (который использует локальные модели). В UI есть
            // предупреждение об этом + ссылка на tideschart для точных данных.
            tideExtremes: (() => {
              const extremes: TideExtreme[] = [];
              for (let i = 1; i < levelArr.length - 1; i++) {
                const prev = levelArr[i - 1];
                const curr = levelArr[i];
                const next = levelArr[i + 1];
                if (prev == null || curr == null || next == null) continue;
                if (Number.isNaN(prev) || Number.isNaN(curr) || Number.isNaN(next)) continue;
                // Строгое возрастание/убывание (чтобы не ловить плато)
                if (curr > prev && curr >= next) {
                  extremes.push({
                    time: times[i],
                    level: Math.round(curr * 100) / 100,
                    type: "high" as const,
                  });
                } else if (curr < prev && curr <= next) {
                  extremes.push({
                    time: times[i],
                    level: Math.round(curr * 100) / 100,
                    type: "low" as const,
                  });
                }
              }
              return extremes;
            })(),
          });
        } catch {
          resolve(EMPTY);
        }
      });
      res.on("error", () => resolve({
        sst: null, seaLevel: null, minSeaLevel: null, maxSeaLevel: null,
        tidePhase: "unknown",
        seaLevelHourly: [],
        tideExtremes: [],
      }));
    });
    req.on("error", () => resolve({
      sst: null, seaLevel: null, minSeaLevel: null, maxSeaLevel: null,
      tidePhase: "unknown",
      seaLevelHourly: [],
      tideExtremes: [],
    }));
    req.on("timeout", () => {
      req.destroy();
      resolve(EMPTY);
    });
  });
}

// Fetch среднюю температуру воздуха за прошлые 3 дня (avg3) в заданной точке.
// Используется для вычисления iceCoverSeason — флага «реки во льду, сезон
// жидкой воды закрыт». Берём regular forecast API (не marine), т.к. marine
// endpoint не отдаёт temperature_2m над сушей для прибрежных точек.
//
// Логика avg3 — та же, что в meanPast3DaysAirTemp (lib/forecast.ts):
// берём past_days=3 + forecast_days=1, исключаем будущие часы, среднее
// арифметическое за 72 часа до текущего момента.
function fetchAvg3AirTemp(lat: number, lon: number): Promise<number | null> {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&hourly=temperature_2m&past_days=4&forecast_days=1&timezone=auto`;
  return new Promise<number | null>((resolve) => {
    const req = https.get(url, { family: 4, timeout: 8000 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        resolve(null);
        return;
      }
      let data = "";
      res.on("data", (chunk: Buffer) => { data += chunk.toString(); });
      res.on("end", () => {
        try {
          const d = JSON.parse(data) as {
            hourly?: { time: string[]; temperature_2m?: (number | null)[] };
            utc_offset_seconds?: number;
          };
          const times = d.hourly?.time ?? [];
          const temps = d.hourly?.temperature_2m ?? [];
          if (times.length === 0 || temps.length === 0) { resolve(null); return; }
          const offsetSec = d.utc_offset_seconds ?? 0;
          const nowLocalMs = Date.now() + offsetSec * 1000;
          // Берём 72 часа до текущего момента (включая текущий час)
          let nowIdx = times.length - 1;
          for (let i = 0; i < times.length; i++) {
            const tMs = new Date(times[i] + ":00Z").getTime();
            if (tMs > nowLocalMs) { nowIdx = i - 1; break; }
          }
          const startIdx = Math.max(0, nowIdx - 71);
          const slice = temps.slice(startIdx, nowIdx + 1).filter(
            (v): v is number => v != null && !Number.isNaN(v)
          );
          if (slice.length === 0) { resolve(null); return; }
          const avg3 = slice.reduce((s, v) => s + v, 0) / slice.length;
          resolve(Math.round(avg3 * 10) / 10);
        } catch {
          resolve(null);
        }
      });
      res.on("error", () => resolve(null));
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => { req.destroy(); resolve(null); });
  });
}

// Migration readiness based on SST + month. SST is in °C.
//
// ВЕСЕННИЙ СЕЗОН (март-май) — краснопёрка просыпается после зимовки:
//   По наблюдениям 2026: лёд сошёл ~1 апреля (SST 0-0.3°C), краснопёрка
//   начала ловиться. Крупняк ушёл в море ~19-23 апреля (SST 5-7°C).
//   После — только мелочь в речках.
//
//   Март-апрель, SST ≥ 0°C → "ready"     — «Весенний жор!» — проснулась, кормится
//   Апрель, SST 5-7°C      → "fading"    — «Крупняк уходит в море»
//   Май, SST > 7°C          → "early"    — «Мелочь в речках» — крупная в море
//
// ОСЕННИЙ СЕЗОН (сентябрь-ноябрь) — ход краснопёрки в реки на зимовку:
//
// ПОРОГИ ПО РЕАЛЬНЫМ НАБЛЮДЕНИЯМ РЫБАКА:
//
// Амурский залив (Tavrichanka):
//   > 16°C → "early"      — ещё в море, хода нет
//   16°C  → "starting"    — возможно появление крупной краснопёрки в Смеринке,
//                           некоторых местах Раздольной
//   9-15°C → "ready"      — крупная краснопёрка ловится в Смеринке,
//                           некоторых местах Раздольной, в прилове карась
//   4-9°C  → "fading"     — спад активности
//   < 4°C  → "winter"     — на ямах
//
// Уссурийский залив (Shkotovo):
//   > 6°C  → "early"      — пока хода нет
//   ≤ 6°C  → "starting"   — начинается заход в Артемовку/Шкотовку
//   4-6°C  → "ready"      — краснопёрка ловится
//   2-4°C  → "fading"     — спад активности
//   < 2°C  → "winter"     — на ямах
function migrationStatus(sst: number | null, bayName: string, month: number): {
  status: "early" | "starting" | "ready" | "fading" | "winter" | "unknown";
  label: string;
  description: string;
} {
  if (sst == null) {
    return {
      status: "unknown",
      label: "Нет данных",
      description: "Не удалось получить SST — проверьте интернет на сервере",
    };
  }

  // === ВЕСЕННИЙ СЕЗОН (март-май) ===
  // Краснопёрка уже в реках (зашла осенью), зимовала на ямах.
  // Весной — просыпается, кормится, нерестится, крупняк уходит в море.
  // Пороги по наблюдениям 2026: ловили с 1 апреля (SST 0°C) до 19-23 апреля (SST 5-7°C).
  if (month >= 3 && month <= 5) {
    // Май — крупняк уже в море, только мелочь
    if (month === 5 && sst > 7) {
      return {
        status: "early",
        label: "Мелочь в речках",
        description: `Морская вода ${sst}°C — крупная краснопёрка в море, в речках только мелочь`,
      };
    }
    // Апрель, SST > 7°C — крупняк ушёл, мелочь остаётся
    if (month === 4 && sst > 7) {
      return {
        status: "early",
        label: "Мелочь в речках",
        description: `Морская вода ${sst}°C — крупная краснопёрка ушла в море, в речках мелочь`,
      };
    }
    // Апрель, SST 5-7°C — крупняк уходит
    if ((month === 3 || month === 4) && sst >= 5 && sst <= 7) {
      return {
        status: "fading",
        label: "Крупняк уходит в море",
        description: `Морская вода ${sst}°C — крупная краснопёрка скатывается в море, мелочь остаётся в речках`,
      };
    }
    // Март-апрель, SST ≥ 0°C (лёд сошёл) — весенний жор
    if ((month === 3 || month === 4) && sst >= 0) {
      return {
        status: "ready",
        label: "Весенний жор!",
        description: `Морская вода ${sst}°C — лёд сошёл, краснопёрка проснулась и активно кормится перед нерестом`,
      };
    }
    // SST < 0°C — ещё подо льдом
    return {
      status: "winter",
      label: "Подо льдом",
      description: `Морская вода ${sst}°C — залив ещё подо льдом, краснопёрка на зимовальных ямах`,
    };
  }

  // === ОСЕННИЙ СЕЗОН (сентябрь-ноябрь) и зима (декабрь-февраль) ===
  // Осенний ход в реки на зимовку — пороги по наблюдениям рыбака.
  const isUssur = bayName.toLowerCase().includes("уссурийск");

  if (isUssur) {
    // УССУРИЙСКИЙ ЗАЛИВ — пока хода нет при SST > 6
    if (sst > 6) {
      return {
        status: "early",
        label: "Пока хода нет",
        description: `Морская вода ${sst}°C — в Артемовке/Шкотовке краснопёрки пока нет. Ход при SST ≤ 6°C`,
      };
    }
    if (sst >= 4) {
      return {
        status: "starting",
        label: "Начинается заход!",
        description: `Морская вода ${sst}°C — краснопёрка начинает заход в Артемовку/Шкотовку`,
      };
    }
    if (sst >= 2) {
      return {
        status: "fading",
        label: "Спад активности",
        description: `Морская вода ${sst}°C — краснопёрка на ямах в реках`,
      };
    }
    return {
      status: "winter",
      label: "На ямах",
      description: `Морская вода ${sst}°C — краснопёрка залегла на ямах`,
    };
  }

  // АМУРСКИЙ ЗАЛИВ
  if (sst > 16) {
    return {
      status: "early",
      label: "Рано",
      description: `Морская вода ${sst}°C — краснопёрка ещё в море, хода нет`,
    };
  }
  if (sst > 15) {
    // 16°C — возможно появление
    return {
      status: "starting",
      label: "Начинается заход!",
      description: `Морская вода ${sst}°C — возможно появление крупной краснопёрки в Смеринке, некоторых местах Раздольной`,
    };
  }
  if (sst >= 9) {
    // 9-15°C — ловится
    return {
      status: "ready",
      label: "Пробуй — должна ловиться!",
      description: `Морская вода ${sst}°C — крупная краснопёрка ловится в Смеринке, некоторых местах Раздольной, в прилове карась`,
    };
  }
  if (sst >= 4) {
    // 4-9°C — спад активности
    return {
      status: "fading",
      label: "Спад активности",
      description: `Морская вода ${sst}°C — спад активности, краснопёрка скатывается на ямы`,
    };
  }
  return {
    status: "winter",
    label: "На ямах",
    description: `Морская вода ${sst}°C — краснопёрка залегла на ямах`,
  };
}

export async function GET() {
  // Cache per-bay (separately, since each is fetched independently).
  const bays = await Promise.all(
    BAYS.map(async (bay) => {
      const cacheKey = `krasnoperka-${bay.name}`;
      // Кешируем весь MarineData (sst + seaLevel + tide phase), не только sst
      const cached = getCached<MarineData>(cacheKey);
      const data = cached ?? await fetchMarineAt(bay.lat, bay.lon);
      if (cached == null && (data.sst != null || data.seaLevel != null)) {
        setCached(cacheKey, data);
      }
      const status = migrationStatus(data.sst, bay.name, new Date().getMonth() + 1);
      return {
        name: bay.name,
        latitude: bay.lat,
        longitude: bay.lon,
        sst: data.sst,
        status: status.status,
        label: status.label,
        description: status.description,
        // Приливы/отливы — текущий уровень моря и фаза
        seaLevel: data.seaLevel,
        minSeaLevel: data.minSeaLevel,
        maxSeaLevel: data.maxSeaLevel,
        tidePhase: data.tidePhase,
        // Почасовая высота моря за 3 дня (вчера + сегодня + завтра) — для графика
        seaLevelHourly: data.seaLevelHourly,
        // Экстремумы приливов/отливов — время, высота, тип
        tideExtremes: data.tideExtremes,
      };
    })
  );

  // Overall status precedence: ready > starting > fading > winter > early > unknown
  // (если любой залив в "ready" — глобально "ready", даже если другой залив "early")
  const STATUS_PRIORITY: Record<string, number> = {
    ready: 4, starting: 3, fading: 2, winter: 1, early: 0, unknown: -1,
  };
  const statuses = bays.map((b) => b.status);
  let overall: "early" | "starting" | "ready" | "fading" | "winter" | "unknown";
  if (statuses.every((s) => s === "unknown")) overall = "unknown";
  else {
    overall = statuses.reduce((max, s) =>
      (STATUS_PRIORITY[s] ?? -1) > (STATUS_PRIORITY[max] ?? -1) ? s : max,
    statuses[0] as typeof overall);
  }

  const overallLabels: Record<typeof overall, string> = {
    early: "Рано — краснопёрка ещё в море",
    starting: "Начинается заход в реки",
    ready: "Заход идёт, краснопёрка ловится",
    fading: "Скаты на зимовальные ямы",
    winter: "На зимовальных ямах",
    unknown: "Нет данных о SST",
  };

  // Compute iceCoverSeason — флаг «реки во льду». Берём avg3 воздуха
  // в одной точке (Амурский залив — представительная для региона). Если
  // avg3 ≤ -2 °C, считаем что реки Приморья подо льдом и ловля краснопёрки
  // с берега невозможна, независимо от SST залива (SST может быть 5-7 °C
  // когда реки уже промёрзли — море остывает медленнее из-за солёности
  // и тепловой инерции).
  // Кешируем avg3 на 30 минут, чтобы не плодить запросы при повторных
  // открытиях диалога.
  const avg3CacheKey = "krasnoperka-avg3";
  let avg3 = getCached<number>(avg3CacheKey);
  if (avg3 == null) {
    // Берём координаты Амурского залива (Tavrichanka) как представительные
    avg3 = await fetchAvg3AirTemp(BAYS[0].lat, BAYS[0].lon);
    if (avg3 != null) setCached(avg3CacheKey, avg3);
  }
  const iceCoverSeason = avg3 != null ? isIceCoverSeason(avg3) : false;

  return NextResponse.json({
    bays,
    overall,
    overallLabel: overallLabels[overall],
    // avg3 воздуха за 3 дня в точке Амурского залива — для отладки/информации
    avg3,
    // true когда реки Приморья подо льдом — покажем отдельный баннер
    // в диалоге краснопёрки о закрытии лова с берега
    iceCoverSeason,
    fetchedAt: new Date().toISOString(),
  });
}
