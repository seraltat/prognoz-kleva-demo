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
//
// === ЛЕНИВАЯ ИНИЦИАЛИЗАЦИЯ ===
// PrismaClient создаётся при первом обращении к методу db (через Proxy),
// НЕ при импорте модуля. Это критично для `next build` — Vercel на этапе
// сборки пытается собрать метаданные API-маршрутов и импортирует db.ts.
// Если в этот момент DATABASE_URL не задан (например, env vars ещё не
// подгружены), раннее создание клиента бросит ошибку и билд упадёт.
// С ленивым Proxy — модуль загружается без ошибок, а реальная ошибка
// возникнет только при runtime-вызове, когда env vars уже на месте.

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

// Внутренний геттер — создаёт клиент один раз (или берёт из кеша), на
// последующих вызовах возвращает тот же экземпляр.
function getDb(): PrismaClient {
  const cached =
    globalForPrisma.prisma && globalForPrisma.prismaSchemaVersion === SCHEMA_VERSION
  if (cached) return globalForPrisma.prisma!

  const client = createPrismaClient()
  if (process.env.NODE_ENV !== 'production') {
    globalForPrisma.prisma = client
    globalForPrisma.prismaSchemaVersion = SCHEMA_VERSION
  }
  return client
}

// Proxy делает `db` похожим на обычный PrismaClient — любой доступ к
// свойствам/методам проксируется к реальному клиенту, который создаётся
// лениво при первом обращении. Импорт модуля НЕ создаёт клиент → нет
// ошибки на билде, даже если DATABASE_URL ещё не задан.
export const db = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    const client = getDb()
    const value = Reflect.get(client, prop, receiver)
    if (typeof value === 'function') {
      // Привязываем контекст — иначе методы Prisma теряют `this`
      return value.bind(client)
    }
    return value
  },
}) as PrismaClient
