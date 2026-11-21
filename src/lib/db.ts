// Prisma client — работает и с локальным SQLite (для разработки), и с
// Turso (serverless SQLite для продакшена на Vercel).
//
// Что важно:
//  - На Turso используем @prisma/adapter-libsql (driverAdapters preview feature).
//    Это нужно потому что Turso говорит по HTTP/HTTPS, а не по файлу.
//  - На локальном SQLite (file:./prisma/dev.db) адаптер не нужен —
//    Prisma использует стандартный SQLite драйвер.
//  - Определяем по виду DATABASE_URL: начинается с "libsql:" или "https:"
//    → Turso, иначе — локальный файл.
//
// На Vercel env vars DATABASE_URL и DATABASE_AUTH_TOKEN задаются в настройках
// проекта (Settings → Environment Variables). Локально — в .env (см. .env.example).
//
// SCHEMA_VERSION — bump'аем при значимых изменениях в prisma/schema.prisma,
// чтобы hot-reload в dev подхватил новый клиент (иначе застревает старый).

import { PrismaClient } from '@prisma/client'
import { PrismaLibSQL } from '@prisma/adapter-libsql'

const SCHEMA_VERSION = 'v3-turso-2026-10'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  prismaSchemaVersion?: string
}

function isTursoUrl(url: string): boolean {
  return url.startsWith('libsql:') || url.startsWith('https://') || url.startsWith('http://')
}

function createPrismaClient(): PrismaClient {
  const dbUrl = process.env.DATABASE_URL
  if (!dbUrl) {
    throw new Error(
      'DATABASE_URL не задан. Для локальной разработки создайте .env ' +
      'с DATABASE_URL="file:./prisma/dev.db". Для продакшена на Vercel — ' +
      'задайте DATABASE_URL и DATABASE_AUTH_TOKEN в Settings → Environment Variables ' +
      '(значения из Turso dashboard). См. README.md.'
    )
  }

  // Turso → используем libSQL adapter.
  // PrismaLibSQL принимает Config напрямую: { url, authToken }.
  if (isTursoUrl(dbUrl)) {
    const authToken = process.env.DATABASE_AUTH_TOKEN
    const adapter = new PrismaLibSQL({ url: dbUrl, authToken })
    return new PrismaClient({ adapter })
  }

  // Локальный SQLite — стандартный драйвер, без адаптера
  return new PrismaClient({ log: ['warn', 'error'] })
}

const cached =
  globalForPrisma.prisma && globalForPrisma.prismaSchemaVersion === SCHEMA_VERSION

export const db = cached ? globalForPrisma.prisma! : createPrismaClient()

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = db
  globalForPrisma.prismaSchemaVersion = SCHEMA_VERSION
}
