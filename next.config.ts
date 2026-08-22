import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // proxy.ts gates nearly every route in this app, and Next.js
    // auto-buffers each proxied request's body in memory (so both proxy
    // and the route handler can read it) -- capped at a 10MB default.
    // Anything larger is silently truncated mid-body (NOT rejected), which
    // corrupts multipart/form-data uploads at the boundary and surfaces as
    // an opaque 500 ("TypeError: Failed to parse body as FormData") deep
    // in whichever route handler tries to parse it -- not a clean 4xx from
    // that route's own file-size check, since the check never gets a
    // chance to run. Root-caused 2026-09-03 against a real TikTok post
    // failure (and a since-connected earlier Facebook failure, same
    // cause) via this exact log line at the default:
    // "Request body exceeded 10MB for /api/app/publishing/post..."
    //
    // 220MB clears publishing/post/route.ts's own MAX_FILE_SIZE (200MB)
    // with headroom for the rest of that multipart request (caption,
    // other form fields, boundary strings -- a few KB at most, but no
    // reason to cut it exactly at the file-size line). Any other route
    // that accepts a request body larger than 10MB is covered by this
    // same global setting -- it is not scoped to the publishing route.
    proxyClientMaxBodySize: "220mb",
  },
};

export default nextConfig;
