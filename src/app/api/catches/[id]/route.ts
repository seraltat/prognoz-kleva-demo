import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getUserIdFromRequest, isDemoMode } from "@/lib/server-user";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function DELETE(req: Request, { params }: Ctx) {
  // DEMO MODE: блокировка write-endpoints. В режиме демо-сайта
  // посетители не могут ничего изменять — только просмотр.
  if (isDemoMode()) {
    return NextResponse.json({ error: "Демо-режим: только просмотр" }, { status: 403 });
  }
  const { id } = await params;
  const userId = getUserIdFromRequest(req);
  // Verify ownership before deleting — prevents cross-user deletes.
  const existing = await db.catch.findFirst({ where: { id, userId } });
  if (!existing) return NextResponse.json({ error: "Не найдено" }, { status: 404 });
  await db.catch.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
