// Deep-redacts credential-shaped fields (access_token, refresh_token,
// client_secret, sign, ...) out of an arbitrary JSON-ish value before it's
// attached to an Error object meant for console.error()/logging.
//
// Exists because of a real incident (2026-08-11): LazadaApiError attached
// a Lazada token-exchange response verbatim to itself so a validation
// failure could be debugged, and a real seller's access_token/
// refresh_token ended up in plaintext in `docker compose logs` as a
// result -- the response was a genuine success (Lazada's own `code: "0"`),
// our own field-shape assumption was just wrong, so the "error" case still
// carried live credentials. Applied at error-construction time (not at
// each console.error call site) so every current and future caller is
// covered by construction, not by remembering to redact -- see
// lazada-open-platform.ts's LazadaApiError and facebook-graph.ts's
// FacebookGraphError.
const SENSITIVE_KEY_PATTERN =
  /token|secret|password|passwd|authorization|api[-_]?key|^sign$/i;

function maskValue(value: string): string {
  if (value.length <= 8) {
    return "***REDACTED***";
  }

  return `${value.slice(0, 4)}...${value.slice(-4)} (REDACTED, ${value.length} chars)`;
}

export function redactSensitiveFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactSensitiveFields);
  }

  if (value !== null && typeof value === "object") {
    const result: Record<string, unknown> = {};

    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (SENSITIVE_KEY_PATTERN.test(key) && typeof entry === "string") {
        result[key] = maskValue(entry);
      } else {
        result[key] = redactSensitiveFields(entry);
      }
    }

    return result;
  }

  return value;
}
