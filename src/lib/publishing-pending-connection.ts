// Shared between facebook/callback/route.ts (writer), facebook/select/route.ts
// (reader/consumer), and connect/select/page.tsx (reader) -- see
// facebook_pending_connections' migration comment for what this cookie
// references.
export const PENDING_CONNECTION_COOKIE_NAME =
  "fb_pending_connection";

export const PENDING_CONNECTION_TTL_SECONDS = 10 * 60;
