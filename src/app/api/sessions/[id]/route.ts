import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getUserIdFromRequest, isDemoMode } from "@/lib/server-user";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;
  const userId = getUserIdFromRequest(req);
  const session = await db.session.findFirst({
    where: { id, userId },
    include: { spot: true, catches: true },
  });
  if (!session) return NextResponse.json({ error: "Не найдено" }, { status: 404 });
  return NextResponse.json({ session });
}

export async function PATCH(req: Request, { params }: Ctx) {
  // DEMO MODE: блокировка write-endpoints. В режиме демо-сайта
  // посетители не могут ничего изменять — только просмотр.
  if (isDemoMode()) {
    return NextResponse.json({ error: "Демо-режим: только просмотр" }, { status: 403 });
  }
  const { id } = await params;
  const userId = getUserIdFromRequest(req);
  // Verify ownership before mutating.
  const existing = await db.session.findFirst({ where: { id, userId } });
  if (!existing) return NextResponse.json({ error: "Не найдено" }, { status: 404 });

  let body: {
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
  const session = await db.session.update({
    where: { id },
    data: {
      ...(body.waterTemp !== undefined ? { waterTemp: body.waterTemp } : {}),
      ...(body.windDirOverride !== undefined ? { windDirOverride: body.windDirOverride } : {}),
      ...(body.windSpeedOverride !== undefined ? { windSpeedOverride: body.windSpeedOverride } : {}),
      ...(body.pressureOverride !== undefined ? { pressureOverride: body.pressureOverride } : {}),
      ...(body.notes !== undefined ? { notes: body.notes } : {}),
    },
    include: { spot: true },
  });
  return NextResponse.json({ session });
}
