// Owner-facing AI "employee" personas for /app/* (Owner Mode redesign,
// docs/owner-mode-mockup-v3.html). Renamed by function rather than reusing
// the existing `managers` table codenames (North/Tiger/Khaohom/May) --
// those stay an Admin-only concept. Per-user decision:
//   - ขนมหวาน (kw)  = content team  -> content_strategist + content_writer steps
//   - เหนือ (nua)    = marketing/visual execution team -> image_creator +
//                       video_creator + publisher steps
//   - มะลิ (mali)    = the secretary/orchestrator; also the fallback when a
//                       task hasn't reached a specific downstream team yet
//   - พลอย (ploy)    = QA -- no backing workflow step exists today. Her
//                       dashboard card always shows a generic "พร้อมทำงาน"
//                       state (see getOwnerEmployeeStatuses); never wired to
//                       real task data, and no employee_key maps to her.

export type OwnerPersonaKey = "mali" | "kw" | "nua" | "ploy";

export type OwnerPersona = {
  key: OwnerPersonaKey;
  name: string;
  role: string;
  color: string;
  // Static, non-factual flavor text (docs/owner-mode-mockup-v3.html's
  // per-employee greeting) -- never a substitute for real status/data.
  greet: string;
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
    key: "nua",
    name: "เหนือ",
    role: "ทีมการตลาด",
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
  image_creator: "nua",
  video_creator: "nua",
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
