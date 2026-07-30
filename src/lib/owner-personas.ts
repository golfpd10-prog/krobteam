// Owner-facing AI "employee" personas for /app/* (Owner Mode redesign,
// docs/owner-mode-mockup-v3.html). Renamed by function rather than reusing
// the existing `managers` table codenames (North/Tiger/Khaohom/May) --
// those stay an Admin-only concept. Per-user decision:
//   - ขนมหวาน (kw)         = content team -> content_strategist +
//                             content_writer steps
//   - แต้ม (imageTeam)      = graphic/image team -> image_creator step
//   - จอ (videoTeam)        = video team -> video_creator step
//   - เพลง (voiceTeam)      = voice narration team -- reserved dashboard
//                             card only for now, `reserved: true` below,
//                             same treatment as ตุ๊กตา. voice_narrator has
//                             a registry profile (employee-registry.ts) but
//                             no run function/ElevenLabs wiring and is kept
//                             out of EXECUTION_PLAN_EMPLOYEE_KEYS, so no
//                             workflow step can ever be assigned to it yet
//                             -- flip reserved back off once that lands.
//   - เหนือ (nua)           = marketing dept lead; no longer owns a creative
//                             step -- ด่านที่ 1 QA gate (nua_review) over
//                             what ทีมภาพ/ทีมวิดีโอ/เพลง hand off. Also
//                             still maps `publisher`, kept only so
//                             already-completed/in-flight workflow rows
//                             from before this QA pipeline still resolve a
//                             team for the activity list/dashboard.
//   - มะลิ (mali)           = the secretary/orchestrator; also the fallback
//                             when a task hasn't reached a specific
//                             downstream team yet. Now also ด่านที่ 3
//                             completeness gate (mali_review).
//   - พลอย (ploy)           = ด่านที่ 2 accuracy QA gate (ploy_review) --
//                             brand/price/fact-checking over everything ด่าน
//                             1 passed. Dashboard card busy/idle now driven
//                             by real ploy_review step data (see
//                             getOwnerEmployeeStatuses); no longer always
//                             idle.
//   - ตุ๊กตา (animationTeam) = animation team -- reserved dashboard card
//                             only, `reserved: true` below (no backing
//                             employee_key at all). No real step or logic
//                             yet; wired up in a later phase.

export type OwnerPersonaKey =
  | "mali"
  | "kw"
  | "imageTeam"
  | "videoTeam"
  | "voiceTeam"
  | "nua"
  | "ploy"
  | "animationTeam";

export type OwnerPersona = {
  key: OwnerPersonaKey;
  name: string;
  role: string;
  color: string;
  // Static, non-factual flavor text (docs/owner-mode-mockup-v3.html's
  // per-employee greeting) -- never a substitute for real status/data.
  greet: string;
  // True only for a dashboard-card placeholder that hasn't launched yet
  // (e.g. animationTeam) -- distinct from a persona like "ploy" that's a
  // real, active role just without a backing workflow step. Reserved cards
  // must never show the "พร้อมทำงาน" (idle-but-available) badge, since that
  // reads as "you can use this today" when you can't; OwnerEmployeeGrid
  // renders a "เร็วๆ นี้" badge instead. Omit/false for every real persona.
  reserved?: boolean;
};

export const OWNER_PERSONAS: OwnerPersona[] = [
  {
    key: "mali",
    name: "มะลิ",
    role: "เลขานุการ AI",
    color: "#1f9d6b",
    greet: "สวัสดีค่ะบอส วันนี้มีอะไรให้มะลิช่วยไหมคะ 🌿",
  },
  {
    key: "kw",
    name: "ขนมหวาน",
    role: "ทีมคอนเทนต์",
    color: "#e0812f",
    greet: "หวัดดีค่า บอส! วันนี้จะให้ขนมหวานปั้นคอนเทนต์อะไรดีคะ 🍰",
  },
  {
    key: "imageTeam",
    name: "แต้ม",
    role: "ทีมภาพ",
    color: "#d6407a",
    greet: "หวัดดีค่ะบอส แต้มพร้อมปั้นภาพสวยๆ ให้แบรนด์เลยค่ะ 🎨",
  },
  {
    key: "videoTeam",
    name: "จอ",
    role: "ทีมวิดีโอ",
    color: "#16a394",
    greet: "ว่าไงบอส จอพร้อมตัดต่อวิดีโอเจ๋งๆ ให้แล้วครับ 🎬",
  },
  {
    key: "voiceTeam",
    name: "เพลง",
    role: "เสียงพากย์",
    color: "#c98a1f",
    greet:
      "เพลงกำลังเตรียมตัวอยู่ค่ะ เดี๋ยวจะมาช่วยพากย์เสียงให้คลิปเร็วๆ นี้นะคะ 🎙️",
    reserved: true,
  },
  {
    key: "nua",
    name: "เหนือ",
    role: "หัวหน้าฝ่ายการตลาด",
    color: "#2a78d6",
    greet: "ว่าไงบอส พร้อมลุยแคมเปญการตลาดเลยครับ 💪",
  },
  {
    key: "ploy",
    name: "พลอย",
    role: "ตรวจสอบคุณภาพ (QA)",
    color: "#9085e9",
    greet:
      "สวัสดีค่ะ พลอยพร้อมตรวจสอบความเรียบร้อยของทุกงานก่อนส่งถึงคุณค่ะ ✅",
  },
  {
    key: "animationTeam",
    name: "ตุ๊กตา",
    role: "ทีมอนิเมชั่น",
    color: "#7a8fa6",
    greet:
      "ตุ๊กตากำลังเตรียมตัวอยู่ค่ะ เดี๋ยวจะมาช่วยงานอนิเมชั่นเร็วๆ นี้นะคะ 🎞️",
    reserved: true,
  },
];

export function getOwnerPersona(
  key: OwnerPersonaKey,
): OwnerPersona {
  const persona = OWNER_PERSONAS.find((p) => p.key === key);

  if (!persona) {
    throw new Error(`Unknown Owner persona key: ${key}`);
  }

  return persona;
}

const EMPLOYEE_KEY_TO_PERSONA: Record<
  string,
  OwnerPersonaKey
> = {
  content_strategist: "kw",
  content_writer: "kw",
  image_creator: "imageTeam",
  video_creator: "videoTeam",
  // Dead mapping for now -- no step can carry employee_key
  // 'voice_narrator' until it's back in EXECUTION_PLAN_EMPLOYEE_KEYS
  // (employee-registry.ts). Kept so this "just works" the moment that
  // lands, instead of needing this file touched again too.
  voice_narrator: "voiceTeam",
  nua_review: "nua",
  ploy_review: "ploy",
  mali_review: "mali",
  mali_content_review: "mali",
  // Legacy -- no new plan can produce a `publisher` step (see
  // employee-registry.ts), but rows from before the ด่าน 1-2-3 QA
  // pipeline still need to resolve a team for old activity/dashboard reads.
  publisher: "nua",
};

/**
 * Maps a marketing_workflow_steps.employee_key to the Owner-facing persona
 * responsible for it. Returns null for steps with no Owner-facing persona
 * (e.g. marketing_manager's internal routing/analysis) -- callers should
 * fall back to "mali" (the task hasn't reached a specific team yet).
 */
export function personaForEmployeeKey(
  employeeKey: string,
): OwnerPersonaKey | null {
  return EMPLOYEE_KEY_TO_PERSONA[employeeKey] ?? null;
}
