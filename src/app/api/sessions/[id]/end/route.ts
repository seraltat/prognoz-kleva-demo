import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getUserIdFromRequest } from "@/lib/server-user";

interface Ctx {
  params: Promise<{ id: string }>;
}

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;
  const userId = getUserIdFromRequest(req);
  // Verify ownership before ending — prevents cross-user session termination.
  const existing = await db.session.findFirst({ where: { id, userId } });
  if (!existing) return NextResponse.json({ error: "Не найдено" }, { status: 404 });
  const session = await db.session.update({
    where: { id },
    data: { endedAt: new Date() },
    include: { spot: true },
  });
  return NextResponse.json({ session });
}
