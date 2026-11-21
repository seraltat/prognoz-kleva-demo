// Server-side helper for extracting the per-browser anonymous user ID from
// the `x-user-id` request header. Routes that touch Spot/Catch/Session data
// call this to scope queries to the current user.
//
// The header is sent by the `apiFetch` wrapper in src/lib/user-id.ts.
// If the header is missing (e.g. server-side fetch during SSR, or a stale
// client that hasn't reloaded), we fall back to "default" — the legacy
// bucket that contains pre-isolation data.
//
// === DEMO MODE ===
// When process.env.DEMO_MODE === "true", all requests are scoped to a
// single hardcoded DEMO_USER_ID (set in Vercel env vars). This way all
// visitors of the demo site see the same data — the demo author's spots,
// catches, etc. Write endpoints (POST/PATCH/DELETE) are blocked separately
// via isDemoMode() guard in each handler.

const DEFAULT_USER_ID = "default";

export function getUserIdFromRequest(req: Request): string {
  // Demo mode — return hardcoded demo author's userId, ignore the header.
  // All visitors see the same data (the demo author's).
  if (process.env.DEMO_MODE === "true") {
    const demoUserId = process.env.DEMO_USER_ID;
    if (demoUserId && demoUserId.trim()) {
      return demoUserId.trim();
    }
    // DEMO_MODE=true but DEMO_USER_ID not set — fall through to default
    // (legacy bucket). Should not happen if env vars configured correctly.
  }

  const id = req.headers.get("x-user-id");
  if (!id) return DEFAULT_USER_ID;
  // Basic sanity check — UUID v4 is 36 chars, but we accept anything
  // non-empty and reasonably short. Reject obviously bad values to avoid
  // accidental cross-user leakage via crafted headers.
  const trimmed = id.trim();
  if (!trimmed || trimmed.length > 128) return DEFAULT_USER_ID;
  return trimmed;
}

// Returns true when the server runs in demo (read-only) mode.
// Write endpoints check this and return 403 Forbidden immediately.
export function isDemoMode(): boolean {
  return process.env.DEMO_MODE === "true";
}
