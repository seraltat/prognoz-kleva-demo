import type { NextConfig } from "next";

// Vercel автоматически распознаёт Next.js — никакой специальной конфигурации
// не нужно. standalone-сборка не нужна (она для Raspberry Pi, но мы тут не
// используем Pi в продакшене — только опционально как dev-сервер дома).
// ignoreBuildErrors: true отсутствует — TS-ошибки должны быть видны сразу.
const nextConfig: NextConfig = {
  reactStrictMode: false,
  devIndicators: false,
};

export default nextConfig;
