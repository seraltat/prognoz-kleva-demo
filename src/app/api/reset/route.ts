import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getUserIdFromRequest, isDemoMode } from "@/lib/server-user";

// POST /api/reset — удаляет только данные текущего пользователя.
// Spot/Catch/Session фильтруются по userId. FishConfig — общий, не трогается.
export async function POST(req: Request) {
  // DEMO MODE: блокировка write-endpoints. В режиме демо-сайта
  // посетители не могут ничего изменять — только просмотр.
  if (isDemoMode()) {
    return NextResponse.json({ error: "Демо-режим: только просмотр" }, { status: 403 });
  }
  const userId = getUserIdFromRequest(req);
  let body: { confirm?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    body = {};
  }
  if (body.confirm !== "DELETE") {
    return NextResponse.json(
      { error: "Требуется confirm='DELETE' в теле запроса" },
      { status: 400 }
    );
  }
  // Delete in order to respect FKs.
  // Catch → Session → Spot, all scoped by userId.
  await db.catch.deleteMany({ where: { userId } });
  await db.session.deleteMany({ where: { userId } });
  await db.spot.deleteMany({ where: { userId } });
  // FishConfig stays shared — not deleted here.
  return NextResponse.json({ ok: true });
}
