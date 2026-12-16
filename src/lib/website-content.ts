// Read/write/validate/backup logic for the "จัดการเว็บไซต์" admin feature
// (/dashboard/website, 2026-12-03) -- lets a platform admin edit the static
// agency site's content.js through a form instead of hand-editing the file
// on the server.
//
// Deliberately NO Next.js-specific imports (no next/headers, no "@/..."
// aliases) -- this file's logic is pure Node file I/O + JSON, so it can be
// exercised standalone (`node --experimental-strip-types`) against a
// scratch copy of content.js before ever being wired into a route. The
// admin-role check itself lives in src/lib/require-admin.ts instead, which
// *does* need next/headers through auth-session.ts. The one local import
// (./website-editable-fields, also pure) is extensionless for the Next
// bundler; scripts/tests/ts-resolve-hook.mjs lets plain Node resolve it.
import { randomBytes, createHash } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";

import {
  ABOUT_LIMITS,
  FAQ_LIMITS,
  FAQ_MAX_ITEMS,
  TEAM_LIMITS,
  TEAM_MAX_ITEMS,
  TESTIMONIAL_LIMITS,
  TESTIMONIALS_MAX_ITEMS,
  TRACKING_FIELDS,
  type TrackingField,
  WHY_LIMITS,
  WHY_MAX_ITEMS,
  PROCESS_LIMITS,
  PROCESS_MAX_ITEMS,
  PROCESS_MIN_ITEMS,
  RESULT_TEXT_LIMITS,
  RESULTS_MAX_ITEMS,
  SERVICE_GROUP_LIMITS,
  SERVICE_GROUPS_MAX_ITEMS,
  SERVICE_GROUPS_MIN_ITEMS,
  SITE_TEXT_FIELD_BY_KEY,
  STAT_LIMITS,
  STATS_MAX_ITEMS,
  type ResultTextField,
} from "./website-editable-fields";
import { rewriteIndexJsonLd } from "./website-jsonld";

// Mirrors MEDIA_STORAGE_DIR's env-var-with-default pattern in
// src/lib/media-storage.ts. Defaults match the real bind mounts added to
// docker-compose.yml (goblin-web-admin service) for this feature -- override
// via env for standalone testing against a scratch directory.
const SITE_DIR = path.resolve(
  process.env.WEBSITE_SITE_DIR?.trim() || "/var/www/krobteam/site",
);
const BACKUPS_DIR = path.resolve(
  process.env.WEBSITE_BACKUPS_DIR?.trim() ||
    "/var/www/krobteam/content-backups",
);
const CONTENT_FILE = path.join(SITE_DIR, "content.js");
const INDEX_FILE = path.join(SITE_DIR, "index.html");
const MAX_BACKUPS = 30;

// <date>-<time>-<4 hex chars>: the hex suffix guarantees uniqueness even if
// two writes land in the same second (backup(), then restoreBackup()'s own
// safety-snapshot of "what we're about to overwrite", can both fire within
// the same request).
const BACKUP_FILENAME_PATTERN =
  /^content\.js\.bak-(\d{8}-\d{6})-[0-9a-f]{4}$/;
// index.html backups (JSON-LD rewrites) share BACKUPS_DIR but are pruned
// separately and never offered by listBackups()/restoreBackup(), which
// only ever deal with content.js.
const INDEX_BACKUP_FILENAME_PATTERN =
  /^index\.html\.bak-(\d{8}-\d{6})-[0-9a-f]{4}$/;

const ARRAY_MARKER = "const featuredPortfolioBrands = ";
const STUDIO_MARKER = "const studio = ";

export class ContentParseError extends Error {}
export class VersionConflictError extends Error {}
export class BackupNotFoundError extends Error {}

export type Brand = {
  first: string;
  second: string;
  color: string;
};

export type Reel = {
  title: string;
  platform: string;
  video: string;
  poster: string;
  ticker: string;
  link: string;
  blankCover?: boolean;
};

export type Project = {
  name: string;
  cover: string;
  type: string;
  objective: string;
  action: string;
  result: string;
  video: string;
  coverFrameTime?: number | null;
};

export type Service = {
  category: string;
  title: string;
  detail: string;
  image: string;
  id?: string;
};

export type CustomerGroup = {
  title: string;
  names: string;
  logos: Record<string, string>;
  column?: number;
};

// ---- Optional fields added 2026-12-11 (docs/website-editable-fields.json).
// Every one may be absent: the static site falls back to its built-in
// defaults, so a content.js written before these existed still loads.

export type StatItem = {
  value: string;
  label: string;
};

export type ResultCase = {
  label: string;
  highlight: string;
  highlightLabel: string;
  beforeTitle: string;
  beforeValue: string;
  beforeNote: string;
  afterTitle: string;
  afterValue: string;
  afterNote: string;
  beforeBar: number;
  summary: string;
  proofImage: string;
};

export type ProcessStep = {
  title: string;
  detail: string;
};

export type ServiceGroup = {
  label: string;
  keywords: string;
};

export type Showreel = {
  video: string;
  poster: string;
};

// ---- Phase 1 optional fields (manifest 2026-12-14): sections the site keeps
// hidden until they have content.

export type WhyItem = {
  title: string;
  detail: string;
};

export type AboutContent = {
  text: string;
  image: string;
  imageAlt: string;
};

export type TeamMember = {
  name: string;
  role: string;
  photo: string;
};

export type Testimonial = {
  quote: string;
  name: string;
  role: string;
  company: string;
  photo: string;
};

export type FaqItem = {
  question: string;
  answer: string;
};

export type TrackingIds = {
  ga4?: string;
  metaPixel?: string;
  lineTag?: string;
};

export type StudioContent = {
  why?: WhyItem[];
  about?: AboutContent;
  team?: TeamMember[];
  testimonials?: Testimonial[];
  faq?: FaqItem[];
  tracking?: TrackingIds;
  texts?: Record<string, string>;
  stats?: StatItem[];
  results?: ResultCase[];
  process?: ProcessStep[];
  serviceGroups?: ServiceGroup[];
  showreel?: Showreel;
  brand: Brand;
  email: string;
  heroImage: string;
  headline: string[];
  intro: string;
  reels: Reel[];
  projects: Project[];
  services: Service[];
  customers: CustomerGroup[];
  contactPhone: string;
  contactLine: string;
  contactFacebook: string;
  contactTikTok: string;
  contactMap: string;
  contactAddress: string;
  contactInstagram: string;
};

export type WebsiteContentPayload = {
  featuredPortfolioBrands: string[];
  studio: StudioContent;
};

export type BackupInfo = {
  filename: string;
  timestamp: string;
  sizeBytes: number;
  // sha256 of the backup's bytes -- the same "version" a save/restore of
  // that content produced, used to look up who saved it in admin_audit_log.
  version: string;
};

function computeVersion(raw: Buffer): string {
  return createHash("sha256").update(raw).digest("hex");
}

// Deliberately NOT eval()/vm.Script() -- content.js is always written by
// writeStudioContent() below in exactly this two-statement shape, so a plain
// substring-then-JSON.parse extraction is both sufficient and safer than
// running the file as code (defense in depth even though only an admin can
// reach this).
function parseContentJs(source: string): WebsiteContentPayload {
  const arrayStart = source.indexOf(ARRAY_MARKER);

  if (arrayStart === -1) {
    throw new ContentParseError(
      "ไม่พบ featuredPortfolioBrands ในไฟล์ content.js",
    );
  }

  const afterArrayMarker = arrayStart + ARRAY_MARKER.length;
  const studioMarkerIndex = source.indexOf(
    STUDIO_MARKER,
    afterArrayMarker,
  );

  if (studioMarkerIndex === -1) {
    throw new ContentParseError("ไม่พบ studio ในไฟล์ content.js");
  }

  const arrayJsonText = source
    .slice(afterArrayMarker, studioMarkerIndex)
    .replace(/;\s*$/, "");
  const studioJsonText = source
    .slice(studioMarkerIndex + STUDIO_MARKER.length)
    .replace(/;\s*$/, "");

  let featuredPortfolioBrands: unknown;
  let studio: unknown;

  try {
    featuredPortfolioBrands = JSON.parse(arrayJsonText);
  } catch (error) {
    throw new ContentParseError(
      `แปลง featuredPortfolioBrands เป็น JSON ไม่สำเร็จ: ${(error as Error).message}`,
    );
  }

  try {
    studio = JSON.parse(studioJsonText);
  } catch (error) {
    throw new ContentParseError(
      `แปลง studio เป็น JSON ไม่สำเร็จ: ${(error as Error).message}`,
    );
  }

  // Caller (validateWebsitePayload) is responsible for checking this
  // actually has the right shape -- this function only guarantees it
  // parsed as JSON at all.
  return { featuredPortfolioBrands, studio } as WebsiteContentPayload;
}

function serializeContentJs(payload: WebsiteContentPayload): string {
  const arrayJson = JSON.stringify(
    payload.featuredPortfolioBrands,
    null,
    2,
  );
  const studioJson = JSON.stringify(payload.studio, null, 2);

  return `${ARRAY_MARKER}${arrayJson};\n${STUDIO_MARKER}${studioJson};\n`;
}

function formatTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");

  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

// Writes a new temp file in SITE_DIR (same filesystem as CONTENT_FILE, so
// the follow-up rename() is atomic) and renames it over CONTENT_FILE.
// Dot-prefixed so a request landing mid-write (the brief window between
// writeFile and rename) hits Caddy's `handle @hiddenfiles` 404 instead of
// ever being served as a real file.
async function atomicWriteContentFile(data: Buffer | string): Promise<void> {
  await atomicWriteSiteFile(CONTENT_FILE, data);
}

async function atomicWriteSiteFile(
  targetPath: string,
  data: Buffer | string,
): Promise<void> {
  const tempPath = path.join(
    SITE_DIR,
    `.${path.basename(targetPath)}.tmp-${randomBytes(8).toString("hex")}`,
  );

  try {
    await writeFile(tempPath, data, { mode: 0o644 });
    await rename(tempPath, targetPath);
  } catch (error) {
    await unlink(tempPath).catch(() => {
      // Best-effort cleanup -- the write/rename already failed, a stray
      // temp file is a cosmetic problem Caddy's hiddenfiles 404 already
      // covers, not something worth masking the real error for.
    });
    throw error;
  }
}

async function backupCurrentContent(raw: Buffer): Promise<string> {
  return backupSiteFile("content.js", raw, BACKUP_FILENAME_PATTERN);
}

async function backupSiteFile(
  basename: string,
  raw: Buffer,
  pattern: RegExp,
): Promise<string> {
  await mkdir(BACKUPS_DIR, { recursive: true, mode: 0o700 });

  const filename =
    `${basename}.bak-${formatTimestamp(new Date())}` +
    `-${randomBytes(2).toString("hex")}`;

  await writeFile(path.join(BACKUPS_DIR, filename), raw, {
    mode: 0o600,
  });

  await pruneOldBackups(pattern);

  return filename;
}

async function pruneOldBackups(pattern: RegExp): Promise<void> {
  const entries = await readdir(BACKUPS_DIR);
  const backups = entries
    .filter((name) => pattern.test(name))
    .sort(); // filename starts with the timestamp, so lexical sort == chronological

  const excess = backups.length - MAX_BACKUPS;

  if (excess <= 0) {
    return;
  }

  const oldest = backups.slice(0, excess);

  await Promise.all(
    oldest.map((filename) =>
      unlink(path.join(BACKUPS_DIR, filename)).catch(() => {
        // A backup that's already gone (race with another prune) isn't
        // worth failing the whole save over.
      }),
    ),
  );
}

export async function readStudioContentRaw(): Promise<{
  raw: Buffer;
  version: string;
}> {
  const raw = await readFile(CONTENT_FILE);
  return { raw, version: computeVersion(raw) };
}

export async function readStudioContent(): Promise<{
  payload: WebsiteContentPayload;
  version: string;
}> {
  const { raw, version } = await readStudioContentRaw();
  const payload = parseContentJs(raw.toString("utf8"));

  return { payload, version };
}

export type JsonLdUpdateResult =
  | { status: "updated" | "unchanged" }
  | { status: "skipped" | "failed"; reason: string };

// Regenerates the JSON-LD block in index.html from the just-saved studio
// content. Never throws: content.js is already committed by the time this
// runs, so a problem here is reported back as a status for the UI to show,
// not turned into a failed save.
async function updateIndexJsonLd(
  studio: StudioContent,
): Promise<JsonLdUpdateResult> {
  try {
    let raw: Buffer;

    try {
      raw = await readFile(INDEX_FILE);
    } catch {
      return { status: "skipped", reason: "ไม่พบไฟล์ index.html" };
    }

    const result = rewriteIndexJsonLd(raw.toString("utf8"), studio);

    if (result.status === "skipped" || result.status === "unchanged") {
      return result.status === "skipped"
        ? { status: "skipped", reason: result.reason }
        : { status: "unchanged" };
    }

    await backupSiteFile("index.html", raw, INDEX_BACKUP_FILENAME_PATTERN);
    await atomicWriteSiteFile(INDEX_FILE, result.html);

    return { status: "updated" };
  } catch (error) {
    console.error("[website-content] JSON-LD update failed", error);
    return {
      status: "failed",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function writeStudioContent(
  payload: WebsiteContentPayload,
  expectedVersion: string,
): Promise<{
  version: string;
  previousVersion: string;
  backup: string;
  jsonLd: JsonLdUpdateResult;
}> {
  const { raw: currentRaw, version: currentVersion } =
    await readStudioContentRaw();

  if (currentVersion !== expectedVersion) {
    throw new VersionConflictError(
      "มีคนแก้ไขเนื้อหาเว็บไซต์ไปก่อนหน้านี้แล้ว กรุณาโหลดใหม่",
    );
  }

  const backup = await backupCurrentContent(currentRaw);

  const serialized = serializeContentJs(payload);
  await atomicWriteContentFile(serialized);

  const jsonLd = await updateIndexJsonLd(payload.studio);

  return {
    version: computeVersion(Buffer.from(serialized, "utf8")),
    previousVersion: currentVersion,
    backup,
    jsonLd,
  };
}

export async function listBackups(): Promise<BackupInfo[]> {
  await mkdir(BACKUPS_DIR, { recursive: true, mode: 0o700 });

  const entries = await readdir(BACKUPS_DIR);

  const infos = await Promise.all(
    entries
      .filter((name) => BACKUP_FILENAME_PATTERN.test(name))
      .map(async (filename) => {
        const match = BACKUP_FILENAME_PATTERN.exec(filename);
        const raw = await readFile(path.join(BACKUPS_DIR, filename));

        return {
          filename,
          timestamp: match?.[1] ?? "",
          sizeBytes: raw.length,
          version: computeVersion(raw),
        };
      }),
  );

  return infos.sort((a, b) => (a.filename < b.filename ? 1 : -1));
}

// Validates the backup filename against BACKUP_FILENAME_PATTERN before
// touching the filesystem at all -- the pattern itself can't contain "/" or
// "..", so this is already a complete path-traversal guard, not just a
// courtesy check.
export async function restoreBackup(
  filename: string,
): Promise<{ version: string; previousVersion: string; backup: string }> {
  if (!BACKUP_FILENAME_PATTERN.test(filename)) {
    throw new ContentParseError("ชื่อไฟล์ backup ไม่ถูกต้อง");
  }

  const backupPath = path.join(BACKUPS_DIR, filename);
  let backupRaw: Buffer;

  try {
    backupRaw = await readFile(backupPath);
  } catch {
    throw new BackupNotFoundError(`ไม่พบไฟล์ backup: ${filename}`);
  }

  // Never commit to a backup that doesn't even parse -- a corrupt/foreign
  // file in BACKUPS_DIR should fail loudly here, not brick the live site.
  parseContentJs(backupRaw.toString("utf8"));

  const { raw: currentRaw, version: previousVersion } =
    await readStudioContentRaw();

  // Safety snapshot of what restore is about to overwrite, so restoring
  // the wrong backup is itself recoverable the same way.
  const backup = await backupCurrentContent(currentRaw);

  await atomicWriteContentFile(backupRaw);

  return { version: computeVersion(backupRaw), previousVersion, backup };
}

// ---- Validation --------------------------------------------------------
//
// Manual field-by-field validation, matching this codebase's existing
// convention (no zod/yup dependency anywhere in package.json). Two rules
// here are security-load-bearing, not just data hygiene:
//
// - Any field site.js assigns straight to `.href`/`location.href`
//   (contactLine/Facebook/TikTok/Map/Instagram, reels[].link) must be
//   restricted to http(s) -- `new URL(value)` alone does NOT reject
//   "javascript:alert(1)", it parses it fine and returns it unchanged via
//   .href, which site.js would then hand to a real anchor tag.
// - Any field used as a media src (heroImage, poster/video/cover/image,
//   logos values) must stay inside /site/assets/, /site/media/, or
//   /site/uploads/ -- never an arbitrary external URL.

const MEDIA_PATH_PATTERN = /^\/site\/(assets|media|uploads)\/[^/]+$/;
const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SERVICE_ID_PATTERN = /^[a-z0-9-]+$/;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isRequiredMediaPath(value: unknown): value is string {
  return typeof value === "string" && MEDIA_PATH_PATTERN.test(value);
}

function isOptionalMediaPath(value: unknown): value is string {
  return value === "" || isRequiredMediaPath(value);
}

function isOptionalSafeLink(value: unknown): value is string {
  if (value === "") {
    return true;
  }

  if (typeof value !== "string") {
    return false;
  }

  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

const VIDEO_PATH_PATTERN = /\.mp4$/i;
const IMAGE_PATH_PATTERN = /\.(jpe?g|png|webp)$/i;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// undefined = "field not present" (allowed for every sub-field of the
// optional sections, so a hand-trimmed content.js still validates); any
// other non-string -- number, null, object -- is rejected outright.
function checkOptionalText(
  value: unknown,
  maxLength: number,
  fieldPath: string,
  errors: string[],
): void {
  if (value === undefined) {
    return;
  }

  if (typeof value !== "string") {
    errors.push(`${fieldPath} ต้องเป็นข้อความ`);
    return;
  }

  if (value.length > maxLength) {
    errors.push(`${fieldPath} ยาวเกิน ${maxLength} ตัวอักษร`);
  }
}

function checkRequiredText(
  value: unknown,
  maxLength: number,
  fieldPath: string,
  errors: string[],
): void {
  if (!isNonEmptyString(value)) {
    errors.push(`${fieldPath} ต้องไม่ว่าง`);
    return;
  }

  checkOptionalText(value, maxLength, fieldPath, errors);
}

function checkObjectArray(
  value: unknown,
  fieldPath: string,
  limits: { min: number; max: number },
  errors: string[],
): Record<string, unknown>[] | null {
  if (!Array.isArray(value)) {
    errors.push(`${fieldPath} ต้องเป็น array`);
    return null;
  }

  // Empty is always allowed for these sections: it means "use the site's
  // built-in default", which is the documented fallback for each of them.
  if (value.length > 0 && value.length < limits.min) {
    errors.push(`${fieldPath} ต้องมีอย่างน้อย ${limits.min} รายการ (หรือเว้นว่างทั้งหมด)`);
  }

  if (value.length > limits.max) {
    errors.push(`${fieldPath} มีได้ไม่เกิน ${limits.max} รายการ`);
  }

  const items: Record<string, unknown>[] = [];

  value.forEach((item, index) => {
    if (!isPlainObject(item)) {
      errors.push(`${fieldPath}[${index}] ต้องเป็น object`);
      return;
    }

    items.push(item);
  });

  return items.length === value.length ? items : null;
}

function validateOptionalStudioFields(
  studio: Record<string, unknown>,
  errors: string[],
): void {
  if (studio.texts !== undefined) {
    if (!isPlainObject(studio.texts)) {
      errors.push("studio.texts ต้องเป็น object");
    } else {
      for (const [key, value] of Object.entries(studio.texts)) {
        const field = SITE_TEXT_FIELD_BY_KEY.get(key);

        if (!field) {
          errors.push(`studio.texts["${key}"] ไม่ใช่ช่องข้อความที่รองรับ`);
          continue;
        }

        if (typeof value !== "string") {
          errors.push(`studio.texts["${key}"] ต้องเป็นข้อความ`);
          continue;
        }

        if (value.length > field.maxLength) {
          errors.push(
            `studio.texts["${key}"] (${field.label}) ยาวเกิน ${field.maxLength} ตัวอักษร`,
          );
        }
      }
    }
  }

  if (studio.stats !== undefined) {
    const stats = checkObjectArray(
      studio.stats,
      "studio.stats",
      { min: 0, max: STATS_MAX_ITEMS },
      errors,
    );

    stats?.forEach((stat, index) => {
      checkOptionalText(stat.value, STAT_LIMITS.value, `studio.stats[${index}].value`, errors);
      checkOptionalText(stat.label, STAT_LIMITS.label, `studio.stats[${index}].label`, errors);
    });
  }

  if (studio.results !== undefined) {
    const results = checkObjectArray(
      studio.results,
      "studio.results",
      { min: 0, max: RESULTS_MAX_ITEMS },
      errors,
    );

    results?.forEach((result, index) => {
      const base = `studio.results[${index}]`;

      for (const [field, maxLength] of Object.entries(RESULT_TEXT_LIMITS) as [
        ResultTextField,
        number,
      ][]) {
        if (field === "highlight") {
          // The site silently drops a card with an empty highlight -- reject
          // it here instead so the admin sees why, not a vanished card.
          checkRequiredText(result.highlight, maxLength, `${base}.highlight`, errors);
        } else {
          checkOptionalText(result[field], maxLength, `${base}.${field}`, errors);
        }
      }

      if (
        result.beforeBar !== undefined &&
        (typeof result.beforeBar !== "number" ||
          !Number.isFinite(result.beforeBar) ||
          result.beforeBar < 0 ||
          result.beforeBar > 100)
      ) {
        errors.push(`${base}.beforeBar ต้องเป็นตัวเลข 0-100`);
      }

      if (result.proofImage !== undefined && !isOptionalMediaPath(result.proofImage)) {
        errors.push(`${base}.proofImage ต้องว่างหรือเป็น path ของไฟล์มีเดีย`);
      }
    });
  }

  if (studio.process !== undefined) {
    const steps = checkObjectArray(
      studio.process,
      "studio.process",
      { min: PROCESS_MIN_ITEMS, max: PROCESS_MAX_ITEMS },
      errors,
    );

    steps?.forEach((step, index) => {
      checkRequiredText(step.title, PROCESS_LIMITS.title, `studio.process[${index}].title`, errors);
      checkOptionalText(step.detail, PROCESS_LIMITS.detail, `studio.process[${index}].detail`, errors);
    });
  }

  if (studio.serviceGroups !== undefined) {
    const groups = checkObjectArray(
      studio.serviceGroups,
      "studio.serviceGroups",
      { min: SERVICE_GROUPS_MIN_ITEMS, max: SERVICE_GROUPS_MAX_ITEMS },
      errors,
    );

    groups?.forEach((group, index) => {
      checkRequiredText(group.label, SERVICE_GROUP_LIMITS.label, `studio.serviceGroups[${index}].label`, errors);
      checkOptionalText(group.keywords, SERVICE_GROUP_LIMITS.keywords, `studio.serviceGroups[${index}].keywords`, errors);
    });
  }

  if (studio.showreel !== undefined) {
    if (!isPlainObject(studio.showreel)) {
      errors.push("studio.showreel ต้องเป็น object");
    } else {
      const { video, poster } = studio.showreel;

      if (
        video !== undefined &&
        !(video === "" || (isRequiredMediaPath(video) && VIDEO_PATH_PATTERN.test(video)))
      ) {
        errors.push("studio.showreel.video ต้องว่างหรือเป็น path ของไฟล์ .mp4");
      }

      if (
        poster !== undefined &&
        !(poster === "" || (isRequiredMediaPath(poster) && IMAGE_PATH_PATTERN.test(poster)))
      ) {
        errors.push("studio.showreel.poster ต้องว่างหรือเป็น path ของไฟล์รูป (.jpg/.png/.webp)");
      }
    }
  }

  validatePhase1Fields(studio, errors);
}

// Photo fields added in Phase 1 use a stricter filename rule than the
// legacy MEDIA_PATH_PATTERN: the upload API only ever produces
// <uuid>.<ext>, and every file already under /site/assets|media fits
// [A-Za-z0-9._-], so there's no reason to let quotes/angle brackets/spaces
// through on fields that end up as an <img src>.
const SAFE_IMAGE_PATH_PATTERN =
  /^\/site\/(assets|media|uploads)\/[A-Za-z0-9._-]+\.(jpe?g|png|webp)$/i;

function checkOptionalImagePath(
  value: unknown,
  fieldPath: string,
  errors: string[],
): void {
  if (value === undefined || value === "") {
    return;
  }

  if (typeof value !== "string" || !SAFE_IMAGE_PATH_PATTERN.test(value)) {
    errors.push(
      `${fieldPath} ต้องว่างหรือเป็นรูป (.jpg/.png/.webp) ที่อัปโหลดไว้ใน /site/assets/, /site/media/ หรือ /site/uploads/`,
    );
  }
}

function validatePhase1Fields(
  studio: Record<string, unknown>,
  errors: string[],
): void {
  if (studio.why !== undefined) {
    const items = checkObjectArray(
      studio.why,
      "studio.why",
      { min: 0, max: WHY_MAX_ITEMS },
      errors,
    );

    items?.forEach((item, index) => {
      const base = `studio.why[${index}]`;
      checkRequiredText(item.title, WHY_LIMITS.title, `${base}.title`, errors);
      checkOptionalText(item.detail, WHY_LIMITS.detail, `${base}.detail`, errors);
    });
  }

  if (studio.about !== undefined) {
    if (!isPlainObject(studio.about)) {
      errors.push("studio.about ต้องเป็น object");
    } else {
      const { text, image, imageAlt } = studio.about;
      checkOptionalText(text, ABOUT_LIMITS.text, "studio.about.text", errors);
      checkOptionalImagePath(image, "studio.about.image", errors);
      checkOptionalText(imageAlt, ABOUT_LIMITS.imageAlt, "studio.about.imageAlt", errors);
    }
  }

  if (studio.team !== undefined) {
    const members = checkObjectArray(
      studio.team,
      "studio.team",
      { min: 0, max: TEAM_MAX_ITEMS },
      errors,
    );

    members?.forEach((member, index) => {
      const base = `studio.team[${index}]`;
      checkRequiredText(member.name, TEAM_LIMITS.name, `${base}.name`, errors);
      checkOptionalText(member.role, TEAM_LIMITS.role, `${base}.role`, errors);
      checkOptionalImagePath(member.photo, `${base}.photo`, errors);
    });
  }

  if (studio.testimonials !== undefined) {
    const items = checkObjectArray(
      studio.testimonials,
      "studio.testimonials",
      { min: 0, max: TESTIMONIALS_MAX_ITEMS },
      errors,
    );

    items?.forEach((item, index) => {
      const base = `studio.testimonials[${index}]`;
      checkRequiredText(item.quote, TESTIMONIAL_LIMITS.quote, `${base}.quote`, errors);
      checkRequiredText(item.name, TESTIMONIAL_LIMITS.name, `${base}.name`, errors);
      checkOptionalText(item.role, TESTIMONIAL_LIMITS.role, `${base}.role`, errors);
      checkOptionalText(item.company, TESTIMONIAL_LIMITS.company, `${base}.company`, errors);
      checkOptionalImagePath(item.photo, `${base}.photo`, errors);
    });
  }

  if (studio.faq !== undefined) {
    const items = checkObjectArray(
      studio.faq,
      "studio.faq",
      { min: 0, max: FAQ_MAX_ITEMS },
      errors,
    );

    items?.forEach((item, index) => {
      const base = `studio.faq[${index}]`;
      checkRequiredText(item.question, FAQ_LIMITS.question, `${base}.question`, errors);
      checkRequiredText(item.answer, FAQ_LIMITS.answer, `${base}.answer`, errors);
    });
  }

  if (studio.tracking !== undefined) {
    if (!isPlainObject(studio.tracking)) {
      errors.push("studio.tracking ต้องเป็น object");
    } else {
      for (const key of Object.keys(studio.tracking)) {
        if (!(key in TRACKING_FIELDS)) {
          errors.push(`studio.tracking["${key}"] ไม่ใช่ช่องที่รองรับ (ga4, metaPixel, lineTag)`);
        }
      }

      for (const [key, spec] of Object.entries(TRACKING_FIELDS) as [
        TrackingField,
        (typeof TRACKING_FIELDS)[TrackingField],
      ][]) {
        const value = studio.tracking[key];

        if (value === undefined || value === "") {
          continue;
        }

        if (typeof value !== "string" || !spec.pattern.test(value)) {
          errors.push(
            `studio.tracking.${key} รูปแบบไม่ถูกต้อง: ต้องเป็น ${spec.format} เช่น ${spec.example}`,
          );
        }
      }
    }
  }
}

export type ValidationResult =
  | { ok: true; value: WebsiteContentPayload }
  | { ok: false; errors: string[] };

export function validateWebsitePayload(
  input: unknown,
): ValidationResult {
  const errors: string[] = [];

  if (typeof input !== "object" || input === null) {
    return { ok: false, errors: ["ข้อมูลที่ส่งมาไม่ถูกต้อง"] };
  }

  const root = input as Record<string, unknown>;

  const featuredPortfolioBrands = Array.isArray(
    root.featuredPortfolioBrands,
  )
    ? root.featuredPortfolioBrands
    : null;

  if (!featuredPortfolioBrands) {
    errors.push("featuredPortfolioBrands ต้องเป็น array");
  } else {
    featuredPortfolioBrands.forEach((item, index) => {
      if (!isNonEmptyString(item)) {
        errors.push(`featuredPortfolioBrands[${index}] ต้องเป็นข้อความที่ไม่ว่าง`);
      }
    });
  }

  const studioRaw =
    typeof root.studio === "object" && root.studio !== null
      ? (root.studio as Record<string, unknown>)
      : null;

  if (!studioRaw) {
    errors.push("studio ต้องเป็น object");
    return { ok: false, errors };
  }

  const brandRaw =
    typeof studioRaw.brand === "object" && studioRaw.brand !== null
      ? (studioRaw.brand as Record<string, unknown>)
      : null;

  if (!brandRaw) {
    errors.push("studio.brand ต้องเป็น object");
  } else {
    if (!isNonEmptyString(brandRaw.first)) {
      errors.push("studio.brand.first ต้องไม่ว่าง");
    }
    if (!isNonEmptyString(brandRaw.second)) {
      errors.push("studio.brand.second ต้องไม่ว่าง");
    }
    if (
      typeof brandRaw.color !== "string" ||
      !HEX_COLOR_PATTERN.test(brandRaw.color)
    ) {
      errors.push("studio.brand.color ต้องเป็นรหัสสีแบบ #rrggbb");
    }
  }

  if (
    typeof studioRaw.email !== "string" ||
    !EMAIL_PATTERN.test(studioRaw.email)
  ) {
    errors.push("studio.email ต้องเป็นอีเมลที่ถูกต้อง");
  }

  if (!isRequiredMediaPath(studioRaw.heroImage)) {
    errors.push(
      "studio.heroImage ต้องเป็น path ที่ขึ้นต้นด้วย /site/assets/, /site/media/ หรือ /site/uploads/",
    );
  }

  const headline = Array.isArray(studioRaw.headline)
    ? studioRaw.headline
    : null;

  if (!headline || headline.length === 0) {
    errors.push("studio.headline ต้องมีอย่างน้อย 1 บรรทัด");
  } else {
    headline.forEach((line, index) => {
      if (!isNonEmptyString(line)) {
        errors.push(`studio.headline[${index}] ต้องไม่ว่าง`);
      }
    });
  }

  if (!isNonEmptyString(studioRaw.intro)) {
    errors.push("studio.intro ต้องไม่ว่าง");
  }

  const reels = Array.isArray(studioRaw.reels) ? studioRaw.reels : null;

  if (!reels) {
    errors.push("studio.reels ต้องเป็น array");
  } else {
    reels.forEach((item, index) => {
      if (typeof item !== "object" || item === null) {
        errors.push(`studio.reels[${index}] ต้องเป็น object`);
        return;
      }

      const reel = item as Record<string, unknown>;

      if (!isNonEmptyString(reel.title)) {
        errors.push(`studio.reels[${index}].title ต้องไม่ว่าง`);
      }
      if (!isNonEmptyString(reel.platform)) {
        errors.push(`studio.reels[${index}].platform ต้องไม่ว่าง`);
      }
      if (!isOptionalMediaPath(reel.video)) {
        errors.push(`studio.reels[${index}].video ต้องว่างหรือเป็น path ของไฟล์มีเดีย`);
      }
      if (!isOptionalMediaPath(reel.poster)) {
        errors.push(`studio.reels[${index}].poster ต้องว่างหรือเป็น path ของไฟล์มีเดีย`);
      }
      if (!isString(reel.ticker)) {
        errors.push(`studio.reels[${index}].ticker ต้องเป็นข้อความ`);
      }
      if (!isOptionalSafeLink(reel.link)) {
        errors.push(`studio.reels[${index}].link ต้องว่างหรือเป็นลิงก์ http/https`);
      }
      if (
        reel.blankCover !== undefined &&
        typeof reel.blankCover !== "boolean"
      ) {
        errors.push(`studio.reels[${index}].blankCover ต้องเป็น boolean`);
      }
    });
  }

  const projects = Array.isArray(studioRaw.projects)
    ? studioRaw.projects
    : null;

  if (!projects) {
    errors.push("studio.projects ต้องเป็น array");
  } else {
    projects.forEach((item, index) => {
      if (typeof item !== "object" || item === null) {
        errors.push(`studio.projects[${index}] ต้องเป็น object`);
        return;
      }

      const project = item as Record<string, unknown>;

      if (!isNonEmptyString(project.name)) {
        errors.push(`studio.projects[${index}].name ต้องไม่ว่าง`);
      }
      if (!isOptionalMediaPath(project.cover)) {
        errors.push(`studio.projects[${index}].cover ต้องว่างหรือเป็น path ของไฟล์มีเดีย`);
      }
      if (!isRequiredMediaPath(project.video)) {
        errors.push(`studio.projects[${index}].video ต้องเป็น path ของไฟล์วิดีโอ`);
      }
      for (const field of ["type", "objective", "action", "result"] as const) {
        if (!isString(project[field])) {
          errors.push(`studio.projects[${index}].${field} ต้องเป็นข้อความ`);
        }
      }
      if (
        project.coverFrameTime !== undefined &&
        project.coverFrameTime !== null &&
        typeof project.coverFrameTime !== "number"
      ) {
        errors.push(`studio.projects[${index}].coverFrameTime ต้องเป็นตัวเลขหรือ null`);
      }
    });
  }

  const services = Array.isArray(studioRaw.services)
    ? studioRaw.services
    : null;

  if (!services) {
    errors.push("studio.services ต้องเป็น array");
  } else {
    services.forEach((item, index) => {
      if (typeof item !== "object" || item === null) {
        errors.push(`studio.services[${index}] ต้องเป็น object`);
        return;
      }

      const service = item as Record<string, unknown>;

      if (!isNonEmptyString(service.category)) {
        errors.push(`studio.services[${index}].category ต้องไม่ว่าง`);
      }
      if (!isNonEmptyString(service.title)) {
        errors.push(`studio.services[${index}].title ต้องไม่ว่าง`);
      }
      if (!isNonEmptyString(service.detail)) {
        errors.push(`studio.services[${index}].detail ต้องไม่ว่าง`);
      }
      if (!isRequiredMediaPath(service.image)) {
        errors.push(`studio.services[${index}].image ต้องเป็น path ของไฟล์มีเดีย`);
      }
      if (
        service.id !== undefined &&
        (typeof service.id !== "string" ||
          !SERVICE_ID_PATTERN.test(service.id))
      ) {
        errors.push(
          `studio.services[${index}].id ต้องเป็นตัวพิมพ์เล็ก a-z 0-9 และ - เท่านั้น`,
        );
      }
    });
  }

  const customers = Array.isArray(studioRaw.customers)
    ? studioRaw.customers
    : null;

  if (!customers) {
    errors.push("studio.customers ต้องเป็น array");
  } else {
    customers.forEach((item, index) => {
      if (typeof item !== "object" || item === null) {
        errors.push(`studio.customers[${index}] ต้องเป็น object`);
        return;
      }

      const group = item as Record<string, unknown>;

      if (!isNonEmptyString(group.title)) {
        errors.push(`studio.customers[${index}].title ต้องไม่ว่าง`);
      }
      if (!isString(group.names)) {
        errors.push(`studio.customers[${index}].names ต้องเป็นข้อความ`);
      }

      const logos =
        typeof group.logos === "object" && group.logos !== null
          ? (group.logos as Record<string, unknown>)
          : null;

      if (!logos) {
        errors.push(`studio.customers[${index}].logos ต้องเป็น object`);
      } else {
        for (const [key, value] of Object.entries(logos)) {
          if (!isOptionalMediaPath(value)) {
            errors.push(
              `studio.customers[${index}].logos["${key}"] ต้องว่างหรือเป็น path ของไฟล์มีเดีย`,
            );
          }
        }
      }

      if (
        group.column !== undefined &&
        typeof group.column !== "number"
      ) {
        errors.push(`studio.customers[${index}].column ต้องเป็นตัวเลข`);
      }
    });
  }

  for (const field of [
    "contactPhone",
    "contactAddress",
  ] as const) {
    if (!isNonEmptyString(studioRaw[field])) {
      errors.push(`studio.${field} ต้องไม่ว่าง`);
    }
  }

  for (const field of [
    "contactLine",
    "contactFacebook",
    "contactTikTok",
    "contactMap",
    "contactInstagram",
  ] as const) {
    if (!isOptionalSafeLink(studioRaw[field])) {
      errors.push(`studio.${field} ต้องว่างหรือเป็นลิงก์ http/https`);
    }
  }

  validateOptionalStudioFields(studioRaw, errors);

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, value: root as unknown as WebsiteContentPayload };
}
