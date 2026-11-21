import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getUserIdFromRequest, isDemoMode } from "@/lib/server-user";

export async function GET(req: Request) {
  const userId = getUserIdFromRequest(req);
  const url = new URL(req.url);
  const activeOnly = url.searchParams.get("active") === "1";
  const where = activeOnly ? { userId, endedAt: null } : { userId };
  const sessions = await db.session.findMany({
    where,
    include: { spot: true },
    orderBy: { startedAt: "desc" },
  });
  return NextResponse.json({ sessions });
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
    waterTemp?: number | null;
    windDirOverride?: number | null;
    windSpeedOverride?: number | null;
    pressureOverride?: number | null;
    notes?: string | null;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 });
  }
  if (!body.spotId) {
    return NextResponse.json({ error: "Укажите spotId" }, { status: 400 });
  }
  // Verify spot ownership.
  const spot = await db.spot.findFirst({ where: { id: body.spotId, userId } });
  if (!spot) {
    return NextResponse.json({ error: "Место не найдено" }, { status: 404 });
  }
  const session = await db.session.create({
    data: {
      userId,
      spotId: body.spotId,
      waterTemp: body.waterTemp ?? null,
      windDirOverride: body.windDirOverride ?? null,
      windSpeedOverride: body.windSpeedOverride ?? null,
      pressureOverride: body.pressureOverride ?? null,
      notes: body.notes ?? null,
    },
    include: { spot: true },
  });
  return NextResponse.json({ session });
}
