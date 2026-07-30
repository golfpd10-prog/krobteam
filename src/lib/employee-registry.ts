// The full registry -- every key here is a valid marketing_workflow_steps
// .employee_key and has a profile below. Not every key is choosable by the
// Marketing Manager's execution plan though: see
// EXECUTION_PLAN_EMPLOYEE_KEYS for the subset the Manager's LLM call is
// actually allowed to assign. `publisher` stays registered (never
// deleted) purely so already-completed/in-flight workflow rows created
// before the ด่าน 1-2-3 QA pipeline still resolve a name/role when read
// back -- new plans can no longer be assigned to it.
export const MARKETING_EMPLOYEE_KEYS = [
  "marketing_manager",
  "content_strategist",
  "content_writer",
  "publisher",
  "image_creator",
  "video_creator",
  "voice_narrator",
  "nua_review",
  "ploy_review",
  "mali_review",
  "mali_content_review",
] as const;

export type MarketingEmployeeKey =
  (typeof MARKETING_EMPLOYEE_KEYS)[number];

// The Marketing Manager's execution-plan JSON schema enum is built from
// this narrower list (see marketing-manager.ts), not the full registry --
// the 3 QA gate steps (nua_review/ploy_review/mali_review) are always
// appended by the workflow engine itself after the Manager's plan
// finishes, never chosen by the Manager's LLM call. This guarantees every
// workflow goes through QA -- it can't be "planned out" by a bad LLM
// response.
//
// `voice_narrator` is deliberately NOT in this list yet -- its registry
// profile exists (see below) but there is no runVoiceNarrator() /
// ElevenLabs wiring and no dispatch branch in marketing-workflow.ts, so a
// step assigned to it would sit stuck at 'pending' forever. Add it back
// here (and to GATE_REVISABLE_EMPLOYEE_KEYS) only once that's built --
// until then, keeping it out is what keeps the "เสียงพากย์" dashboard card
// honestly reserved (owner-personas.ts, `reserved: true`) instead of
// claiming to be ready for work it can't do.
export const EXECUTION_PLAN_EMPLOYEE_KEYS = [
  "content_strategist",
  "content_writer",
  "image_creator",
  "video_creator",
] as const;

export type ExecutionPlanEmployeeKey =
  (typeof EXECUTION_PLAN_EMPLOYEE_KEYS)[number];

// The 3 QA gate steps, always run in this order after the Manager's
// execution plan finishes. Order here is the bounce-back contract: a
// gate's revision_required always re-enters that same gate once the
// targeted creative step is redone -- it never restarts from nua_review.
// STRICTLY the legacy pipeline's 3 keys -- this exact array is what
// shouldUseLegacyQaPipeline() (marketing-workflow.ts) checks persisted
// step rows against to decide "this workflow already started on the old
// pipeline, don't switch it". Do NOT add mali_content_review here even
// though it's also a review step -- see REVIEW_ESCALATION_EMPLOYEE_KEYS
// below for the broader set that includes it. (A 2026-07-30 bug: the new
// single-pass reviewer originally reused the "mali_review" key, which
// satisfied this check and silently bounced brand-new workflows back onto
// the retired legacy pipeline the moment they needed a 2nd review round.
// mali_content_review is a distinct key specifically so that can't
// happen again.)
export const QA_GATE_EMPLOYEE_KEYS = [
  "nua_review",
  "ploy_review",
  "mali_review",
] as const;

export type QaGateEmployeeKey =
  (typeof QA_GATE_EMPLOYEE_KEYS)[number];

// Broader than QA_GATE_EMPLOYEE_KEYS -- everything that behaves like a
// review gate for escalation/display purposes (Owner-facing "gate is
// running" status, "request revision" on an escalation), whether it's a
// legacy ด่าน 1-2-3 step or the new single-pass Mali review. Used by
// qa-pipeline.ts's isQaGateEmployeeKey()/GATE_REVIEW_LABELS. Deliberately
// NOT used by shouldUseLegacyQaPipeline() -- that one needs the strict
// legacy-only set above.
export const REVIEW_ESCALATION_EMPLOYEE_KEYS = [
  ...QA_GATE_EMPLOYEE_KEYS,
  "mali_content_review",
] as const;

export type ReviewEscalationEmployeeKey =
  (typeof REVIEW_ESCALATION_EMPLOYEE_KEYS)[number];

// The subset of EXECUTION_PLAN_EMPLOYEE_KEYS a QA gate is allowed to bounce
// a revision back to. Deliberately excludes content_strategist -- asking a
// gate reviewer to redo the campaign strategy is a much bigger change than
// fixing a specific asset, and none of the run*() functions for it accept
// revision feedback today. Same voice_narrator exclusion as
// EXECUTION_PLAN_EMPLOYEE_KEYS above, for the same reason.
export const GATE_REVISABLE_EMPLOYEE_KEYS = [
  "content_writer",
  "image_creator",
  "video_creator",
] as const;

export type GateRevisableEmployeeKey =
  (typeof GATE_REVISABLE_EMPLOYEE_KEYS)[number];

// The automated ด่านที่ 1-2-3 gates (nua_review/ploy_review/mali_review) may
// no longer independently bounce a revision back to image_creator -- each
// gate reasoning about the image from its own text-only description (none
// of the 3 gates can actually see the picture) let all three trigger a
// regeneration on the same image, with no combined cap across them (each
// gate has its own independent MAX_GATE_ATTEMPTS budget). Image
// correctness/quality is now decided exactly once, right after generation,
// by the dedicated vision-based check in qa-image-reviewer.ts, which has
// its own hard single-retry cap. GATE_REVISABLE_EMPLOYEE_KEYS above still
// includes image_creator because it's also used for the Owner's own manual
// "ส่งกลับให้แก้" guidance when resolving a QA escalation by hand -- that's
// a human decision, not an automated loop, and stays unrestricted.
export const AUTOMATED_GATE_REVISABLE_EMPLOYEE_KEYS = [
  "content_writer",
  "video_creator",
] as const;

export type AutomatedGateRevisableEmployeeKey =
  (typeof AUTOMATED_GATE_REVISABLE_EMPLOYEE_KEYS)[number];

export type EmployeeCapability =
  | "marketing_analysis"
  | "marketing_strategy"
  | "content_planning"
  | "copywriting"
  | "content_review"
  | "publishing_review"
  | "image_brief"
  | "image_prompt"
  | "image_review"
  | "storyboard"
  | "shot_list"
  | "video_prompt"
  | "video_review"
  | "voice_narration"
  | "voice_review"
  | "creative_review"
  | "accuracy_review"
  | "completeness_review";

export type EmployeeProfile = {
  key: MarketingEmployeeKey;
  name: string;
  role: string;
  department: "Marketing";
  reportsTo: MarketingEmployeeKey | "secretary_mali";
  capabilities: EmployeeCapability[];
  responsibilities: string[];
  inputContract: string[];
  outputContract: string[];
  active: boolean;
};

const MARKETING_EMPLOYEE_REGISTRY: Record<
  MarketingEmployeeKey,
  EmployeeProfile
> = {
  marketing_manager: {
    key: "marketing_manager",
    name: "Khaohom",
    role: "Marketing Manager",
    department: "Marketing",
    reportsTo: "secretary_mali",
    capabilities: [
      "marketing_analysis",
      "marketing_strategy",
      "content_planning",
      "content_review",
    ],
    responsibilities: [
      "วิเคราะห์คำขอด้านการตลาดจาก Secretary Mali",
      "กำหนดเป้าหมาย กลุ่มเป้าหมาย และความซับซ้อนของงาน",
      "แตกงานเป็นขั้นตอน",
      "มอบหมายงานให้พนักงานที่เหมาะสม",
      "ตรวจความครบถ้วนก่อนส่งกลับ Secretary Mali",
    ],
    inputContract: [
      "คำขอต้นฉบับจาก Owner",
      "ข้อมูลบริษัทและแบรนด์",
      "Marketing Knowledge",
    ],
    outputContract: [
      "Manager Analysis",
      "Execution Plan",
      "Employee Assignment Plan",
      "Final Manager Review",
    ],
    active: true,
  },

  content_strategist: {
    key: "content_strategist",
    name: "Content Strategist",
    role: "Content Strategist",
    department: "Marketing",
    reportsTo: "marketing_manager",
    capabilities: [
      "marketing_strategy",
      "content_planning",
    ],
    responsibilities: [
      "วิเคราะห์เป้าหมายของแคมเปญ",
      "วิเคราะห์ Persona และ Funnel",
      "กำหนด Content Pillars",
      "กำหนดช่องทางและทิศทางเนื้อหา",
      "สร้าง Strategy Brief ให้ทีม",
    ],
    inputContract: [
      "Manager Analysis",
      "คำขอต้นฉบับจาก Owner",
      "Brand Information",
      "Customer Persona",
      "Marketing Knowledge",
    ],
    outputContract: [
      "Strategy Brief",
      "Content Direction",
      "Channel Plan",
      "Content Requirements",
      "Image Requirements",
      "Video Requirements",
    ],
    active: true,
  },

  content_writer: {
    key: "content_writer",
    name: "Content Writer",
    role: "Content Writer",
    department: "Marketing",
    reportsTo: "marketing_manager",
    capabilities: ["copywriting"],
    responsibilities: [
      "เขียนเนื้อหาตาม Strategy Brief",
      "สร้าง Hook",
      "สร้าง CTA",
      "ปรับเนื้อหาให้ตรง Brand Voice",
      "สร้างเนื้อหาให้เหมาะกับแต่ละช่องทาง",
    ],
    inputContract: [
      "Strategy Brief",
      "Content Requirements",
      "Brand Voice",
      "Marketing Knowledge",
    ],
    outputContract: [
      "Content Draft",
      "Hooks",
      "Calls To Action",
      "Channel Variations",
    ],
    active: true,
  },

  publisher: {
    key: "publisher",
    name: "Publisher",
    role: "Publisher",
    department: "Marketing",
    reportsTo: "marketing_manager",
    capabilities: [
      "content_review",
      "publishing_review",
    ],
    responsibilities: [
      "ตรวจความครบถ้วนของ Content Package",
      "ตรวจ Brand Voice",
      "ตรวจความเหมาะสมกับช่องทาง",
      "ตรวจ Hook และ CTA",
      "อนุมัติหรือส่งงานกลับแก้ไข",
    ],
    inputContract: [
      "Strategy Brief",
      "Content Draft",
      "Image Deliverables",
      "Video Deliverables",
    ],
    outputContract: [
      "Review Decision",
      "Review Notes",
      "Approved Content Package",
    ],
    active: true,
  },

  image_creator: {
    key: "image_creator",
    name: "Image Creator",
    role: "Image Creator",
    department: "Marketing",
    reportsTo: "marketing_manager",
    capabilities: [
      "image_brief",
      "image_prompt",
      "image_review",
    ],
    responsibilities: [
      "วิเคราะห์ความต้องการด้านภาพ",
      "สร้าง Image Brief",
      "สร้าง Image Prompt",
      "ส่งคำขอไปยัง Image Capability",
      "ตรวจคุณภาพภาพและปรับ Prompt",
    ],
    inputContract: [
      "Strategy Brief",
      "Content Draft",
      "Brand Information",
      "Image Requirements",
    ],
    outputContract: [
      "Image Brief",
      "Image Prompt",
      "Image Asset References",
      "Image Review",
    ],
    active: true,
  },

  video_creator: {
    key: "video_creator",
    name: "Video Creator",
    role: "Video Creator",
    department: "Marketing",
    reportsTo: "marketing_manager",
    capabilities: [
      "storyboard",
      "shot_list",
      "video_prompt",
      "video_review",
    ],
    responsibilities: [
      "สร้างแนวคิดวิดีโอ",
      "สร้าง Storyboard",
      "สร้าง Shot List",
      "กำหนด Motion และ Camera Direction",
      "สร้าง Video Prompt",
      "ตรวจคุณภาพวิดีโอ",
    ],
    inputContract: [
      "Strategy Brief",
      "Content Draft",
      "Brand Information",
      "Video Requirements",
    ],
    outputContract: [
      "Video Concept",
      "Storyboard",
      "Shot List",
      "Video Prompt",
      "Video Asset References",
      "Video Review",
    ],
    active: true,
  },

  voice_narrator: {
    key: "voice_narrator",
    name: "Voice Narrator",
    role: "Voice Narrator",
    department: "Marketing",
    reportsTo: "marketing_manager",
    capabilities: [
      "voice_narration",
      "voice_review",
    ],
    responsibilities: [
      "เขียนบทพากย์ตาม Strategy Brief และ Content Draft",
      "กำหนดโทนเสียงและจังหวะการพากย์ให้ตรง Brand Voice",
      "ส่งคำขอไปยัง Voice Capability เพื่อสังเคราะห์เสียง",
      "ตรวจคุณภาพเสียงพากย์ก่อนส่งต่อ",
    ],
    inputContract: [
      "Strategy Brief",
      "Content Draft",
      "Brand Voice",
      "Narration Requirements",
    ],
    outputContract: [
      "Narration Script",
      "Voice Direction",
      "Audio Asset Reference",
      "Audio Review",
    ],
    active: true,
  },

  nua_review: {
    key: "nua_review",
    name: "เหนือ",
    role: "หัวหน้าฝ่ายการตลาด",
    department: "Marketing",
    reportsTo: "marketing_manager",
    capabilities: [
      "creative_review",
      "image_review",
      "video_review",
      "voice_review",
    ],
    responsibilities: [
      "ตรวจงานที่ทีมภาพ ทีมวิดีโอ และเสียงพากย์ส่งมา (ด่านที่ 1)",
      "ตรวจว่างานสร้างตรงกับ Strategy Brief และ Content Draft",
      "ตรวจคุณภาพภาพ วิดีโอ และเสียงพากย์ในเชิงงานสร้าง/UI",
      "อนุมัติ ส่งกลับแก้ไข หรือ Block งานก่อนส่งต่อด่านที่ 2",
    ],
    inputContract: [
      "Content Draft",
      "Image Deliverables",
      "Video Deliverables",
      "Audio Deliverables",
    ],
    outputContract: [
      "ด่านที่ 1 Review Decision",
      "Review Notes",
    ],
    active: true,
  },

  ploy_review: {
    key: "ploy_review",
    name: "พลอย",
    role: "ตรวจสอบคุณภาพ (QA)",
    department: "Marketing",
    reportsTo: "nua_review",
    capabilities: [
      "accuracy_review",
      "content_review",
    ],
    responsibilities: [
      "ตรวจความถูกต้องของเนื้อหาทั้งหมด (ด่านที่ 2)",
      "ตรวจโลโก้แบรนด์ ราคา และข้อมูลข้อเท็จจริงอื่นๆ",
      "พิจารณาจากเนื้อหาจริงทั้งหมดที่ผ่านด่านที่ 1 มาแล้ว",
      "อนุมัติ ส่งกลับแก้ไข หรือ Block งานก่อนส่งต่อด่านที่ 3",
    ],
    inputContract: [
      "Content Draft",
      "Image Deliverables",
      "Video Deliverables",
      "Audio Deliverables",
      "Brand Information",
    ],
    outputContract: [
      "ด่านที่ 2 Review Decision",
      "Review Notes",
    ],
    active: true,
  },

  // Legacy ด่านที่ 3 profile -- kept only so pre-2026-07-30 / still-legacy
  // (MARKETING_QA_MODE=legacy_3_gate, or already-in-flight) workflow rows
  // resolve a name/role. Its actual scope was completeness-only (see
  // qa-gate-reviewer.ts's mali_review prompt config); the broader
  // consolidated review now lives under mali_content_review below. New
  // plans never target this key directly -- it's appended by
  // runQaGatePipeline() only when shouldUseLegacyQaPipeline() is true.
  mali_review: {
    key: "mali_review",
    name: "มะลิ",
    role: "เลขานุการ AI -- ด่านที่ 3",
    department: "Marketing",
    reportsTo: "ploy_review",
    capabilities: [
      "completeness_review",
    ],
    responsibilities: [
      "ตรวจความครบถ้วนของงานทั้งหมดก่อนส่งถึง Owner (ด่านที่ 3)",
      "ตรวจว่าทุกชิ้นงานที่ Strategy Brief กำหนดไว้มีครบ ไม่มีข้อมูลขาดหรือว่างเปล่า",
      "อนุมัติ ส่งกลับแก้ไข หรือ Block งานก่อนส่งให้ Owner ตัดสินใจ",
    ],
    inputContract: [
      "Strategy Brief",
      "Content Draft",
      "Image Deliverables",
      "Video Deliverables",
      "Audio Deliverables",
    ],
    outputContract: [
      "ด่านที่ 3 Review Decision",
      "Review Notes",
    ],
    active: true,
  },

  mali_content_review: {
    key: "mali_content_review",
    name: "มะลิ",
    role: "เลขานุการ AI",
    department: "Marketing",
    // QA Department dissolved 2026-07-30 -- mali_content_review absorbed
    // the checks that used to belong to nua_review (creative-vs-brief
    // match) and ploy_review (text/price accuracy), on top of the
    // original ด่านที่ 3 completeness check, into one single-pass review.
    // See src/lib/mali-content-review.ts for the actual review call and
    // marketing-workflow.ts's runContentReviewPipeline() for how this is
    // wired in (legacy 3-gate pipeline kept intact, re-enable via
    // MARKETING_QA_MODE=legacy_3_gate). Deliberately a DISTINCT key from
    // the legacy mali_review above -- shouldUseLegacyQaPipeline() detects
    // "already on the old pipeline" by employee_key membership, so this
    // step must never share a key with any legacy gate (2026-07-30 bug:
    // it originally did, which silently bounced new workflows back onto
    // the retired pipeline after their first review round). nua_review/
    // ploy_review profiles below are kept unchanged -- still needed to
    // resolve names for historical workflow rows and for
    // qa-image-reviewer.ts's separate, still-active image QA (also
    // "พลอย", but a different check entirely).
    reportsTo: "marketing_manager",
    capabilities: [
      "completeness_review",
      "creative_review",
      "accuracy_review",
    ],
    responsibilities: [
      "ตรวจงานการตลาดทั้งชุดก่อนส่งถึง Owner ในการตรวจครั้งเดียว (เดิมแบ่งเป็น 3 ด่าน)",
      "ตรวจว่างานสร้าง (วิดีโอ/เสียงพากย์) ตรงกับ Strategy Brief และ Content Draft",
      "ตรวจความถูกต้องของข้อความ ราคา และโปรโมชั่นในแคปชั่น",
      "ตรวจความครบถ้วนของงานตามที่ Strategy Brief กำหนดไว้",
      "อนุมัติ ส่งกลับแก้ไข หรือ Block งานก่อนส่งให้ Owner ตัดสินใจ",
    ],
    inputContract: [
      "Strategy Brief",
      "Content Draft",
      "Image Deliverables",
      "Video Deliverables",
      "Audio Deliverables",
    ],
    outputContract: [
      "Review Decision",
      "Review Notes",
      "Approved Content Package",
    ],
    active: true,
  },
};

export function getMarketingEmployee(
  key: MarketingEmployeeKey,
): EmployeeProfile {
  return MARKETING_EMPLOYEE_REGISTRY[key];
}

export function listMarketingEmployees(): EmployeeProfile[] {
  return MARKETING_EMPLOYEE_KEYS.map(
    (key) => MARKETING_EMPLOYEE_REGISTRY[key],
  );
}

export function findEmployeesByCapability(
  capability: EmployeeCapability,
): EmployeeProfile[] {
  return listMarketingEmployees().filter(
    (employee) =>
      employee.active &&
      employee.capabilities.includes(capability),
  );
}

export function isMarketingEmployeeKey(
  value: string,
): value is MarketingEmployeeKey {
  return (
    MARKETING_EMPLOYEE_KEYS as readonly string[]
  ).includes(value);
}
