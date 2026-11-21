import { NextResponse } from "next/server";
import { getUserIdFromRequest, isDemoMode } from "@/lib/server-user";
import { db } from "@/lib/db";

export async function GET() {
  const configs = await db.fishConfig.findMany();
  return NextResponse.json({ configs });
}

// Re-seed missing defaults (idempotent)
export async function POST() {
  // DEMO MODE: блокировка write-endpoints. В режиме демо-сайта
  // посетители не могут ничего изменять — только просмотр.
  if (isDemoMode()) {
    return NextResponse.json({ error: "Демо-режим: только просмотр" }, { status: 403 });
  }
  const existing = await db.fishConfig.findMany();
  return NextResponse.json({ configs: existing });
}
