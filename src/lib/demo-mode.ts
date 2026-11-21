// Client-side helper for demo (read-only) mode.
// Reads NEXT_PUBLIC_DEMO_MODE env var (exposed to client via NEXT_PUBLIC_ prefix).
//
// When true, the UI hides all write buttons (Добавить улов, Добавить место,
// Удалить, Я на месте, Экспорт/Импорт, и т.д.) — visitors can only VIEW
// the demo author's data, not modify it. Server-side writes are blocked
// separately via isDemoMode() in src/lib/server-user.ts.

export function isReadOnlyMode(): boolean {
  return process.env.NEXT_PUBLIC_DEMO_MODE === "true";
}
