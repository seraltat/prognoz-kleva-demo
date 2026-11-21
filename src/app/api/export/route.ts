import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getUserIdFromRequest } from "@/lib/server-user";

// GET /api/export — выгружает все данные текущего пользователя в JSON.
// Включает: места (spots), уловы (catches), сессии (sessions), конфиги рыб (fishConfig).
// userId используется для фильтрации Spot/Catch/Session. FishConfig — общий для всех.
export async function GET(req: Request) {
  const userId = getUserIdFromRequest(req);
  const spots = await db.spot.findMany({ where: { userId } });
  const catches = await db.catch.findMany({ where: { userId } });
  const sessions = await db.session.findMany({ where: { userId } });
  // FishConfig — shared (algorithm weights), not personal data. Exported for everyone.
  const fishConfig = await db.fishConfig.findMany();

  const data = {
    version: 2,
    exportedAt: new Date().toISOString(),
    spots: spots.map(s => ({
      id: s.id,
      name: s.name,
      latitude: s.latitude,
      longitude: s.longitude,
      description: s.description,
      waterType: s.waterType,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
    })),
    catches: catches.map(c => ({
      id: c.id,
      spotId: c.spotId,
      species: c.species,
      weightKg: c.weightKg,
      lengthCm: c.lengthCm,
      caughtAt: c.caughtAt,
      bait: c.bait,
      notes: c.notes,
      photo: c.photo,
      sessionId: c.sessionId,
      waterTemp: c.waterTemp,
      airTemp: c.airTemp,
      windSpeed: c.windSpeed,
      windDir: c.windDir,
      pressure: c.pressure,
      moonPhase: c.moonPhase,
      predictedScore: c.predictedScore,
    })),
    sessions: sessions.map(s => ({
      id: s.id,
      spotId: s.spotId,
      startedAt: s.startedAt,
      waterTemp: s.waterTemp,
      windDirOverride: s.windDirOverride,
      windSpeedOverride: s.windSpeedOverride,
      pressureOverride: s.pressureOverride,
      notes: s.notes,
      endedAt: s.endedAt,
    })),
    fishConfig: fishConfig.map(f => ({
      id: f.id,
      species: f.species,
      weightsJson: f.weightsJson,
      enabled: f.enabled,
    })),
  };

  return NextResponse.json(data, {
    headers: {
      "Content-Disposition": `attachment; filename="fish-forecast-export-${new Date().toISOString().slice(0, 10)}.json"`,
    },
  });
}
