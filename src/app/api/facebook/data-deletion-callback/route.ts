import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type SignedRequestPayload = {
  algorithm?: unknown;
  issued_at?: unknown;
  user_id?: unknown;
};

function base64UrlDecode(segment: string): Buffer {
  return Buffer.from(segment, "base64url");
}

// Facebook's Deletion Request Callback signed_request format:
// https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback
function parseSignedRequest(
  signedRequest: string,
  appSecret: string,
): SignedRequestPayload | null {
  const parts = signedRequest.split(".");

  if (parts.length !== 2) {
    return null;
  }

  const [encodedSig, encodedPayload] = parts;

  let payload: SignedRequestPayload;

  try {
    payload = JSON.parse(
      base64UrlDecode(encodedPayload).toString("utf8"),
    ) as SignedRequestPayload;
  } catch {
    return null;
  }

  if (
    typeof payload.algorithm !== "string" ||
    payload.algorithm.toUpperCase() !== "HMAC-SHA256"
  ) {
    return null;
  }

  const expectedSig = createHmac("sha256", appSecret)
    .update(encodedPayload)
    .digest();

  const providedSig = base64UrlDecode(encodedSig);

  if (
    expectedSig.length !== providedSig.length ||
    !timingSafeEqual(expectedSig, providedSig)
  ) {
    return null;
  }

  return payload;
}

export async function POST(request: NextRequest) {
  const appSecret = process.env.FACEBOOK_APP_SECRET;

  if (!appSecret) {
    // Not wired up to a real Facebook App yet -- see AGENTS-facing setup
    // notes. Fail loudly rather than pretending to verify a signature we
    // have no secret to check.
    return NextResponse.json(
      { error: "Facebook app secret is not configured" },
      { status: 500 },
    );
  }

  const contentType = request.headers.get("content-type") ?? "";
  let signedRequest: string | null = null;

  if (contentType.includes("application/x-www-form-urlencoded")) {
    const form = await request.formData();
    const value = form.get("signed_request");
    signedRequest = typeof value === "string" ? value : null;
  } else {
    try {
      const body = (await request.json()) as {
        signed_request?: unknown;
      };
      signedRequest =
        typeof body.signed_request === "string"
          ? body.signed_request
          : null;
    } catch {
      signedRequest = null;
    }
  }

  if (!signedRequest) {
    return NextResponse.json(
      { error: "Missing signed_request" },
      { status: 400 },
    );
  }

  const payload = parseSignedRequest(signedRequest, appSecret);

  if (!payload) {
    return NextResponse.json(
      { error: "Invalid signed_request" },
      { status: 400 },
    );
  }

  // TODO: once real Facebook login is wired up, look up the tenant/customer
  // linked to payload.user_id and queue the actual data deletion here,
  // persisting the confirmation code so /data-deletion?id=... can report a
  // real status instead of a generic "in progress" message.
  const confirmationCode = randomBytes(8).toString("hex");

  // `request.url` resolves to the server's internal bind address (e.g.
  // localhost:3001) in production, not the address Facebook actually used
  // to reach us -- this app runs with no domain/HTTPS/reverse proxy yet, so
  // reconstruct the external URL from the Host header instead. Once a real
  // reverse proxy is in front of this app, forward x-forwarded-proto too.
  const host =
    request.headers.get("x-forwarded-host") ??
    request.headers.get("host") ??
    request.nextUrl.host;
  const protocol = request.headers.get("x-forwarded-proto") ?? "http";
  const statusUrl = `${protocol}://${host}/data-deletion?id=${confirmationCode}`;

  return NextResponse.json({
    url: statusUrl,
    confirmation_code: confirmationCode,
  });
}
