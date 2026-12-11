// Builds the agency site's schema.org JSON-LD block (index.html, between
// <!--ld:start--> and <!--ld:end-->) from content.js data, so contact
// details edited in /dashboard/website don't drift from what search engines
// see. Pure string/object work -- the file I/O lives in website-content.ts.
//
// Only the fields content.js actually owns are regenerated (name, email,
// telephone, address, sameAs). Everything else already in the block --
// @context, @type, alternateName, url, logo, image, description, hasMap,
// areaServed, and anything added later by hand -- is carried over as-is,
// in its original key order.

export const LD_START_MARKER = "<!--ld:start-->";
export const LD_END_MARKER = "<!--ld:end-->";

const LD_SCRIPT_PATTERN =
  /^\s*<script type="application\/ld\+json">([\s\S]*)<\/script>\s*$/;

export type JsonLdSource = {
  brand: { first: string; second: string };
  email: string;
  contactPhone: string;
  contactAddress: string;
  contactFacebook: string;
  contactInstagram: string;
  contactLine: string;
  contactTikTok: string;
};

export type PostalAddress = {
  "@type": "PostalAddress";
  streetAddress: string;
  addressLocality?: string;
  addressRegion?: string;
  postalCode?: string;
  addressCountry: string;
};

// "(66+)96-194-2419", "096-194-2419", "+66 96 194 2419" -> "+66961942419".
// Returns "" when there are no digits at all (field then gets dropped).
export function normalizeThaiPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");

  if (!digits) {
    return "";
  }

  if (digits.startsWith("66")) {
    return `+${digits}`;
  }

  if (digits.startsWith("0")) {
    return `+66${digits.slice(1)}`;
  }

  return `+${digits}`;
}

// Splits a one-line Thai address ("... แขวงคลองจั่น เขตบางกะปิ
// จังหวัดกรุงเทพมหานคร 10240") into schema.org PostalAddress parts, peeling
// from the end: 5-digit postcode, then province, then district. Whatever
// can't be recognized stays in streetAddress -- never dropped.
export function parseThaiAddress(
  raw: string,
  addressCountry = "TH",
): PostalAddress {
  let rest = raw.trim().replace(/\s+/g, " ");
  let postalCode: string | undefined;
  let addressRegion: string | undefined;
  let addressLocality: string | undefined;

  const postal = /(?:^|\s)(\d{5})$/.exec(rest);
  if (postal) {
    postalCode = postal[1];
    rest = rest.slice(0, postal.index).trim();
  }

  const bangkok = /(?:^|\s)(?:จังหวัด\s*|จ\.\s*)?(กรุงเทพมหานคร|กรุงเทพฯ|กรุงเทพ)$/.exec(rest);
  const province = bangkok ?? /(?:^|\s)(?:จังหวัด\s*|จ\.\s*)(\S+)$/.exec(rest);
  if (province) {
    addressRegion = bangkok ? "กรุงเทพมหานคร" : province[1];
    rest = rest.slice(0, province.index).trim();
  }

  const district = /(?:^|\s)((?:เขต|อำเภอ|อ\.)\s*\S+)$/.exec(rest);
  if (district && rest.slice(0, district.index).trim()) {
    addressLocality = district[1].replace(/\s+/g, "");
    rest = rest.slice(0, district.index).trim();
  }

  // Same key order as the hand-written block this replaces.
  return {
    "@type": "PostalAddress",
    streetAddress: rest,
    ...(addressLocality ? { addressLocality } : {}),
    ...(addressRegion ? { addressRegion } : {}),
    ...(postalCode ? { postalCode } : {}),
    addressCountry,
  };
}

export function buildJsonLd(
  existing: Record<string, unknown>,
  source: JsonLdSource,
): Record<string, unknown> {
  // Copy first so existing keys keep their position; assigning to an
  // existing key doesn't move it, new keys are appended.
  const next: Record<string, unknown> = { ...existing };

  const name = `${source.brand.first}${source.brand.second}`.trim();
  if (name) {
    next.name = name;
  }

  if (source.email.trim()) {
    next.email = source.email.trim();
  } else {
    delete next.email;
  }

  const telephone = normalizeThaiPhone(source.contactPhone);
  if (telephone) {
    next.telephone = telephone;
  } else {
    delete next.telephone;
  }

  if (source.contactAddress.trim()) {
    const previous = existing.address as { addressCountry?: unknown } | undefined;
    const country =
      typeof previous?.addressCountry === "string" && previous.addressCountry
        ? previous.addressCountry
        : "TH";
    next.address = parseThaiAddress(source.contactAddress, country);
  } else {
    delete next.address;
  }

  const sameAs = [
    source.contactFacebook,
    source.contactInstagram,
    source.contactLine,
    source.contactTikTok,
  ]
    .map((link) => link.trim())
    .filter(Boolean);
  if (sameAs.length > 0) {
    next.sameAs = sameAs;
  } else {
    delete next.sameAs;
  }

  return next;
}

// JSON inside a <script> must never contain a literal "<" (a value like
// "</script><script>..." would otherwise end the block and inject markup)
// -- escape it, and > / & for good measure. JSON.parse reads < back
// as "<", so the data is unchanged for any consumer.
export function serializeJsonLdScript(value: Record<string, unknown>): string {
  const json = JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

  return `<script type="application/ld+json">${json}</script>`;
}

export type JsonLdRewrite =
  | { status: "updated" | "unchanged"; html: string }
  | { status: "skipped"; reason: string };

// Returns the full new index.html, or "skipped" when the markers (or a
// parseable JSON-LD script between them) aren't there -- the caller then
// leaves index.html alone rather than guessing where to put one.
export function rewriteIndexJsonLd(
  html: string,
  source: JsonLdSource,
): JsonLdRewrite {
  const start = html.indexOf(LD_START_MARKER);
  const end = start === -1 ? -1 : html.indexOf(LD_END_MARKER, start);

  if (start === -1 || end === -1) {
    return { status: "skipped", reason: "ไม่พบ marker <!--ld:start--> / <!--ld:end--> ใน index.html" };
  }

  if (
    html.indexOf(LD_START_MARKER, start + LD_START_MARKER.length) !== -1 ||
    html.indexOf(LD_END_MARKER, end + LD_END_MARKER.length) !== -1
  ) {
    return { status: "skipped", reason: "พบ marker ของ JSON-LD มากกว่า 1 ชุดใน index.html" };
  }

  const inner = html.slice(start + LD_START_MARKER.length, end);
  const match = LD_SCRIPT_PATTERN.exec(inner);

  let existing: unknown;
  try {
    existing = match ? JSON.parse(match[1]) : null;
  } catch {
    existing = null;
  }

  if (typeof existing !== "object" || existing === null || Array.isArray(existing)) {
    return { status: "skipped", reason: "อ่าน JSON-LD เดิมใน index.html ไม่ได้" };
  }

  const script = serializeJsonLdScript(
    buildJsonLd(existing as Record<string, unknown>, source),
  );
  const nextHtml =
    html.slice(0, start + LD_START_MARKER.length) + script + html.slice(end);

  return { status: nextHtml === html ? "unchanged" : "updated", html: nextHtml };
}
