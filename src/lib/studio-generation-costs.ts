// Single source of truth for every KrobStudio generation credit cost.
// Previously hardcoded independently in each client wizard component AND
// its corresponding server route (e.g. krobstudio/chat/route.ts's own
// comment used to read "duplicated rather than imported... keep both in
// sync by hand") -- a plain constants-only module like this one has no
// server-only imports (no db, no fs, no "use client"/"use server"
// directive), so it's safe to import from both a "use client" component
// bundle and a server-only API route in Next.js. Changing a price here
// changes it everywhere at once; nothing needs to be kept in sync by hand
// anymore.

export const IMAGE_GENERATION_CREDIT_COST = 15;

export type VideoDuration = "8" | "15" | "30";

export const VIDEO_GENERATION_CREDIT_COST: Record<VideoDuration, number> = {
  "8": 35,
  "15": 60,
  "30": 105,
};

// One-time charge when a character sheet is auto-generated (either at
// character-creation time or added later to an existing character) --
// a conceptually distinct product (a character sheet, not a post asset)
// with its own price, not derived from IMAGE_GENERATION_CREDIT_COST.
export const CHARACTER_SHEET_CREDIT_COST = 18;

export const STORY_GENERATION_CREDIT_COST = 80;
