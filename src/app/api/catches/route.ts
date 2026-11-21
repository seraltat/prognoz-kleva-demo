import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getUserIdFromRequest, isDemoMode } from "@/lib/server-user";
import { HPA_TO_MMHG, moonPhase, estimateWaterTemp, meanPast3DaysAirTemp } from "@/lib/forecast";

// Auto-fill weather snapshot from Forecast API when catch is recorded
// after the fact (no active session). Queries Open-Meteo past_days forecast
// for the catch's hour and fills airTemp, windSpeed, windDir, pressure, moonPhase.
async function autoFillWeatherSnapshot(
  lat: number,
  lon: number,
  caughtAt: Date,
  waterType: string,
): Promise<{
  waterTemp: number | null;
  airTemp: number | null;
  windSpeed: number | null;
  windDir: number | null;
  pressure: number | null;
  moonPhase: number | null;
} | null> {
  const now = new Date();
  const diffMs = now.getTime() - caughtAt.getTime();
  const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays > 92) {
    console.log("[autoFill] Catch older than 92 days, skipping");
    return null;
  }

  const pastDays = Math.min(92, diffDays + 1);
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&hourly=temperature_2m,wind_speed_10m,wind_direction_10m,pressure_msl` +
    `&daily=sunrise,sunset,moonrise,moonset,moon_phase` +
    `&past_days=${pastDays}&forecast_days=1&timezone=auto&wind_speed_unit=ms`;

  try {
    console.log(`[autoFill] Fetching weather for ${caughtAt.toISOString()}, pastDays=${pastDays}`);
    const resp = await fetch(url, { cache: "no-store" });
    if (!resp.ok) {
      console.log(`[autoFill] API returned ${resp.status}`);
      return null;
    }
    const data = await resp.json();

    const times: string[] = data.hourly?.time ?? [];
    const offsetSec: number = data.utc_offset_seconds ?? 0;

    if (times.length === 0) {
      console.log("[autoFill] No hourly data");
      return null;
    }

    // caughtAt (UTC) → "local as UTC" for comparison with times[]
    const caughtLocalMs = caughtAt.getTime() + offsetSec * 1000;
    let nearestIdx = 0;
    let nearestDiff = Infinity;
    for (let i = 0; i < times.length; i++) {
      const tMs = new Date(times[i] + ":00Z").getTime();
      const diff = Math.abs(tMs - caughtLocalMs);
      if (diff < nearestDiff) {
        nearestDiff = diff;
        nearestIdx = i;
      }
    }

    console.log(`[autoFill] Nearest hour: ${times[nearestIdx]}, diff=${Math.round(nearestDiff / 60000)}min`);

    if (nearestDiff > 2 * 60 * 60 * 1000) {
      console.log("[autoFill] Nearest hour too far (>2h), skipping");
      return null;
    }

    const airTemp = data.hourly?.temperature_2m?.[nearestIdx] ?? null;
    const windSpeed = data.hourly?.wind_speed_10m?.[nearestIdx] ?? null;
    const windDir = data.hourly?.wind_direction_10m?.[nearestIdx] ?? null;
    const pressurehPa = data.hourly?.pressure_msl?.[nearestIdx] ?? null;

    const caughtDateStr = times[nearestIdx]?.slice(0, 10) ?? "";
    const dailyTimes: string[] = data.daily?.time ?? [];
    const dayIdx = dailyTimes.findIndex((t) => t === caughtDateStr);
    const moonPhaseVal = dayIdx >= 0 ? data.daily?.moon_phase?.[dayIdx] : null;
    const moonPhaseCalc = moonPhase(caughtAt).phase;

    // Вычисляем температуру воды — оценка по средней температуре воздуха за 3 дня
    // Берём 72 часа до момента поимки
    const tempArr: number[] = data.hourly?.temperature_2m ?? [];
    const startIdx = Math.max(0, nearestIdx - 72);
    const past3Slice = tempArr.slice(startIdx, nearestIdx);
    const avg3 = past3Slice.length > 0
      ? past3Slice.reduce((s, v) => s + v, 0) / past3Slice.length
      : (airTemp ?? 15);
    const waterTypeNorm = waterType === "lake" ? "lake" : "river";
    const waterTempVal = estimateWaterTemp(avg3, waterTypeNorm);

    const result = {
      waterTemp: Math.round(waterTempVal * 10) / 10,
      airTemp: airTemp != null ? Math.round(airTemp * 10) / 10 : null,
      windSpeed: windSpeed != null ? Math.round(windSpeed * 10) / 10 : null,
      windDir: windDir != null ? Math.round(windDir) : null,
      pressure: pressurehPa != null ? Math.round(pressurehPa * HPA_TO_MMHG * 10) / 10 : null,
      moonPhase: moonPhaseVal != null ? moonPhaseVal : moonPhaseCalc,
    };

    console.log(`[autoFill] Result: temp=${result.airTemp}, wind=${result.windSpeed}, dir=${result.windDir}, pressure=${result.pressure}`);
    return result;
  } catch (e) {
    console.log(`[autoFill] Error: ${(e as Error).message}`);
    return null;
  }
}

export async function GET(req: Request) {
  const userId = getUserIdFromRequest(req);
  const url = new URL(req.url);
  const spotId = url.searchParams.get("spotId");
  const species = url.searchParams.get("species");

  const where: {
    userId: string;
    spotId?: string;
    species?: string;
  } = { userId };
  if (spotId) where.spotId = spotId;
  if (species) where.species = species;

  const catches = await db.catch.findMany({
    where,
    include: { spot: true, session: true },
    orderBy: { caughtAt: "desc" },
  });
  return NextResponse.json({ catches });
}

export async function POST(req: Request) {
  // DEMO MODE: блокировка write-endpoints. В режиме демо-сайта
  // посетители не могут ничего изменять — только просмотр.
  if (isDemoMode()) {
    return NextResponse.json({ error: "Демо-режим: только просмотр" }, { status: 403 });
  }
  const userId = getUserIdFromRequest(req);
  let body: {
    spotId?: string;
    species?: string;
    weightKg?: number;
    lengthCm?: number | null;
    caughtAt?: string;
    bait?: string | null;
    notes?: string | null;
    photo?: string | null;
    sessionId?: string | null;
    // snapshot
    waterTemp?: number | null;
    airTemp?: number | null;
    windSpeed?: number | null;
    windDir?: number | null;
    pressure?: number | null;
    moonPhase?: number | null;
    predictedScore?: number | null;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 });
  }
  if (!body.spotId || !body.species || typeof body.weightKg !== "number") {
    return NextResponse.json(
      { error: "Укажите место, вид рыбы и вес" },
      { status: 400 }
    );
  }
  const spot = await db.spot.findFirst({ where: { id: body.spotId, userId } });
  if (!spot) {
    return NextResponse.json({ error: "Место не найдено" }, { status: 404 });
  }

  // Determine caughtAt
  const caughtAt = body.caughtAt ? new Date(body.caughtAt) : new Date();

  // Auto-fill weather snapshot if not provided by client
  let waterTemp = body.waterTemp ?? null;
  let airTemp = body.airTemp ?? null;
  let windSpeed = body.windSpeed ?? null;
  let windDir = body.windDir ?? null;
  let pressure = body.pressure ?? null;
  let moonPhaseVal = body.moonPhase ?? null;

  if (airTemp == null && windSpeed == null && pressure == null) {
    // No snapshot from client — try to auto-fill from Forecast API
    const auto = await autoFillWeatherSnapshot(spot.latitude, spot.longitude, caughtAt, spot.waterType);
    if (auto) {
      airTemp = auto.airTemp;
      windSpeed = auto.windSpeed;
      windDir = auto.windDir;
      pressure = auto.pressure;
      moonPhaseVal = auto.moonPhase;
      if (body.waterTemp == null) {
        // Если клиент не передал waterTemp (ручной ввод) — используем auto-fill
        waterTemp = auto.waterTemp;
      }
    }
  }

  const caught = await db.catch.create({
    data: {
      userId,
      spotId: body.spotId,
      species: body.species,
      weightKg: body.weightKg,
      lengthCm: body.lengthCm ?? null,
      caughtAt,
      bait: body.bait ?? null,
      notes: body.notes ?? null,
      photo: body.photo ?? null,
      sessionId: body.sessionId ?? null,
      waterTemp: waterTemp,
      airTemp,
      windSpeed,
      windDir,
      pressure,
      moonPhase: moonPhaseVal,
      predictedScore: body.predictedScore ?? null,
    },
    include: { spot: true, session: true },
  });
  return NextResponse.json({ catch: caught });
}
