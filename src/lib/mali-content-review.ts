import type {
  ContentStrategistStrategyBrief,
} from "@/lib/content-strategist";
import type {
  ContentWriterOutput,
} from "@/lib/content-writer";
import {
  AUTOMATED_GATE_REVISABLE_EMPLOYEE_KEYS,
  getMarketingEmployee,
  type AutomatedGateRevisableEmployeeKey,
} from "@/lib/employee-registry";
import type {
  ImageCreatorOutput,
} from "@/lib/image-creator";
import type {
  MarketingManagerAnalysis,
} from "@/lib/marketing-manager";
import { routeChatCompletion } from "@/lib/provider-router";
import type {
  VideoCreatorOutput,
} from "@/lib/video-creator";

// Single-pass replacement for the old ด่านที่ 1-2-3 QA gate chain
// (qa-gate-reviewer.ts) -- Secretary Mali now does everything เหนือ, พลอย,
// and the old มะลิ ด่านที่ 3 used to check, in one review call instead of
// three sequential ones. See qa-gate-reviewer.ts for the prompt this was
// consolidated from (kept intact, still usable via MARKETING_QA_MODE=
// legacy_3_gate -- see marketing-workflow.ts).
//
// Deliberately NOT touching image quality: qa-image-reviewer.ts's
// dedicated vision-based check (run by "พลอย" immediately after Image
// Creator generates an asset) is a separate, still-active system -- this
// review only ever reads its summary text, never re-judges the image
// itself, exactly like the old 3 gates did.

const DEFAULT_MODEL = "gpt-4.1-mini";

export type MaliReviewDecision =
  | "approved"
  | "revision_required"
  | "blocked";

export type MaliReviewRevisionTarget = {
  employeeKey: AutomatedGateRevisableEmployeeKey;
  instructions: string;
};

export type MaliReviewOutput = {
  decision: MaliReviewDecision;
  summary: string;
  notes: string[];
  revisionTargets: MaliReviewRevisionTarget[];
  blockingIssues: string[];
};

export type MaliReviewResult = {
  employee: {
    key: "mali_content_review";
    name: string;
    role: string;
  };
  output: MaliReviewOutput;
  generation: {
    model: string;
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
  };
};

export type MaliReviewInput = {
  tenantId?: number | null;
  requestText: string;
  managerAnalysis: MarketingManagerAnalysis;
  strategyBrief: ContentStrategistStrategyBrief | null;
  contentWriterOutput: ContentWriterOutput | null;
  imageCreatorOutput: ImageCreatorOutput | null;
  videoCreatorOutput: VideoCreatorOutput | null;
  voiceNarratorOutput: unknown | null;
  // Set when this is a retry after a bounce-back revision -- lets the
  // prompt acknowledge it's re-checking, not starting fresh.
  previousDecisionNotes: string[];
  // Result of the dedicated vision-based check that already ran right
  // after Image Creator (qa-image-reviewer.ts) -- null only when there was
  // no image asset this round. Mali can't see the image herself (her
  // revisionTargets schema doesn't accept "image_creator"), so this is the
  // only image-quality signal she gets, same as the old 3 gates.
  imageQaSummary: string | null;
};

const MALI_REVIEW_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    decision: {
      type: "string",
      enum: ["approved", "revision_required", "blocked"],
    },
    summary: { type: "string" },
    notes: {
      type: "array",
      items: { type: "string" },
    },
    revisionTargets: {
      type: "array",
      items: {
        type: "object",
        properties: {
          employeeKey: {
            type: "string",
            enum: [...AUTOMATED_GATE_REVISABLE_EMPLOYEE_KEYS],
          },
          instructions: { type: "string" },
        },
        required: ["employeeKey", "instructions"],
        additionalProperties: false,
      },
    },
    blockingIssues: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: [
    "decision",
    "summary",
    "notes",
    "revisionTargets",
    "blockingIssues",
  ],
  additionalProperties: false,
} as const;

function parseString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Mali review response field ${fieldName} was invalid`);
  }

  return value.trim();
}

function parseStringArray(value: unknown, fieldName: string): string[] {
  if (!Array.isArray(value)) {
    throw new Error(`Mali review response field ${fieldName} was not an array`);
  }

  return value.map((item, index) => parseString(item, `${fieldName}[${index}]`));
}

function parseDecision(value: unknown, fieldName: string): MaliReviewDecision {
  if (
    value !== "approved" &&
    value !== "revision_required" &&
    value !== "blocked"
  ) {
    throw new Error(`Mali review response field ${fieldName} was invalid`);
  }

  return value;
}

function parseRevisionTargets(value: unknown): MaliReviewRevisionTarget[] {
  if (!Array.isArray(value)) {
    throw new Error(
      "Mali review response field revisionTargets was not an array",
    );
  }

  return value.map((rawTarget, index) => {
    if (typeof rawTarget !== "object" || rawTarget === null) {
      throw new Error(`Mali review revisionTargets[${index}] was invalid`);
    }

    const target = rawTarget as Record<string, unknown>;

    const employeeKey =
      typeof target.employeeKey === "string" &&
      (
        AUTOMATED_GATE_REVISABLE_EMPLOYEE_KEYS as readonly string[]
      ).includes(target.employeeKey)
        ? (target.employeeKey as AutomatedGateRevisableEmployeeKey)
        : null;

    if (!employeeKey) {
      throw new Error(
        `Mali review revisionTargets[${index}].employeeKey was invalid`,
      );
    }

    return {
      employeeKey,
      instructions: parseString(
        target.instructions,
        `revisionTargets[${index}].instructions`,
      ),
    };
  });
}

function parseMaliReviewResponse(raw: string): MaliReviewOutput {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Mali review did not return valid JSON");
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Mali review response was not an object");
  }

  const candidate = parsed as Record<string, unknown>;

  const decision = parseDecision(candidate.decision, "decision");
  const revisionTargets = parseRevisionTargets(candidate.revisionTargets);

  if (decision === "revision_required" && revisionTargets.length === 0) {
    throw new Error(
      "Mali review returned revision_required with no revisionTargets",
    );
  }

  return {
    decision,
    summary: parseString(candidate.summary, "summary"),
    notes: parseStringArray(candidate.notes, "notes"),
    revisionTargets,
    blockingIssues: parseStringArray(candidate.blockingIssues, "blockingIssues"),
  };
}

export async function runMaliContentReview(
  input: MaliReviewInput,
): Promise<MaliReviewResult> {
  const employee = getMarketingEmployee("mali_content_review");

  if (!employee.active) {
    throw new Error("mali_content_review is inactive");
  }

  const model =
    process.env.QA_GATE_MODEL?.trim() ||
    process.env.OPENAI_CHAT_MODEL?.trim() ||
    DEFAULT_MODEL;

  const completion = await routeChatCompletion({
    tenantId: input.tenantId,
    departmentKey: "marketing",
    employeeKey: "mali_content_review",
    model,
    temperature: 0.1,
    responseFormat: {
      type: "json_schema",
      jsonSchema: {
        name: "mali_review_output",
        strict: true,
        schema: MALI_REVIEW_RESPONSE_SCHEMA,
      },
    },
    messages: [
      {
        role: "system",
        content: [
          "คุณคือมะลิ เลขานุการ AI ตรวจงานการตลาดทั้งชุดรวดเดียวก่อนส่งถึง Owner",
          "โฟกัสของการตรวจนี้ครอบคลุม 3 ด้าน (เดิมแบ่งเป็น 3 ด่านแยกกัน ตอนนี้คุณตรวจเองทั้งหมดในครั้งเดียว):",
          "1. งานสร้าง (วิดีโอและเสียงพากย์ ถ้ามี) ตรงกับ Strategy Brief และ Content Draft หรือไม่ คุณภาพงานสร้างในเชิง UI/สื่อเหมาะสมหรือไม่",
          "2. ความถูกต้องของ 'ข้อความ' ทั้งหมด (แคปชั่น การอ้างอิงราคา/โปรโมชั่น) ตรงกับข้อมูลที่มีจริงหรือไม่ (ห้ามมีการแต่งข้อมูล)",
          "3. ความครบถ้วน: ทุกชิ้นงานที่ Strategy Brief กำหนดไว้มีครบหรือไม่ ไม่มีข้อมูลใดที่ยังขาดหรือเป็นค่าว่างที่ไม่ควรว่าง",
          "",
          "ภาพ: มีทีมตรวจภาพเฉพาะทาง (พลอย) ตรวจด้วยการดูภาพจริงมาแล้วก่อนถึงขั้นตอนนี้ (ดู Image QA Report ด้านล่าง) ห้ามวิเคราะห์คุณภาพภาพเอง และห้ามระบุ image_creator ใน revisionTargets เด็ดขาด ไม่ว่าจะเห็นด้วยกับผลตรวจหรือไม่ -- ถ้าไม่เห็นด้วยกับผลตรวจภาพ ให้ใช้ blocked พร้อมระบุเหตุผลใน blockingIssues เพื่อส่งให้ Owner ตัดสินใจเองแทน",
          "",
          "กฎการตัดสินใจ:",
          "- approved: งานพร้อมส่งให้ Owner อนุมัติ",
          "- revision_required: มีจุดที่ต้องแก้ไข ระบุ revisionTargets ว่าใครต้องแก้อะไรบ้าง (employeeKey ต้องเป็นทีมที่สร้างเนื้อหานั้นจริง เช่น video_creator สำหรับวิดีโอ, content_writer สำหรับข้อความ)",
          "- ถ้าขาดรายละเอียดย่อยที่ไม่กระทบโครงสร้างงาน (เช่น ไม่ระบุวันที่/ระยะเวลาโปรโมชั่นที่ชัดเจน) ให้ใช้ revision_required สั่งให้ content_writer เขียนใหม่แบบไม่ระบุตัวเลขที่ไม่มีข้อมูลจริงรองรับ (เช่น ใช้ 'ระยะเวลาจำกัด' แทนวันที่เจาะจง) ไม่ใช่ blocked -- ทีมแก้ไขได้เองด้วยการเลี่ยงพูดถึงสิ่งที่ไม่รู้ ไม่ใช่การแต่งข้อมูลขึ้นมา",
          "- blocked: ขาดข้อมูลเชิงโครงสร้างที่ทำให้งานไปต่อไม่ได้เลยจนกว่าจะได้จาก Owner (เช่น ไม่รู้ว่ากำลังโปรโมตสินค้า/บริการอะไร, Strategy Brief ไม่มา) ห้ามใช้ blocked เพียงเพราะยังไม่พอใจในคุณภาพ หรือขาดรายละเอียดย่อยที่เลี่ยงพูดถึงได้",
          "- ห้ามสร้างเนื้อหาใหม่แทนทีมที่รับผิดชอบ มีหน้าที่ตรวจและให้ข้อเสนอแนะเท่านั้น",
          "- ห้ามเปิดเผย AI Model หรือ Provider",
          "- ตอบเป็นภาษาไทย",
        ].join("\n"),
      },
      {
        role: "user",
        content: [
          "Original Owner Request:",
          input.requestText,
          "",
          "Manager Analysis:",
          JSON.stringify(input.managerAnalysis, null, 2),
          "",
          "Strategy Brief:",
          JSON.stringify(input.strategyBrief, null, 2),
          "",
          "Content Writer Output:",
          JSON.stringify(input.contentWriterOutput, null, 2),
          "",
          "Image Creator Output:",
          JSON.stringify(input.imageCreatorOutput, null, 2),
          "",
          "Image QA Report (พลอยตรวจภาพจริงมาแล้ว ห้ามวิเคราะห์ภาพเองซ้ำ ห้ามระบุ image_creator ใน revisionTargets):",
          input.imageQaSummary ?? "(ไม่มีภาพในรอบนี้)",
          "",
          "Video Creator Output:",
          JSON.stringify(input.videoCreatorOutput, null, 2),
          "",
          "Voice Narrator Output:",
          JSON.stringify(input.voiceNarratorOutput, null, 2),
          ...(input.previousDecisionNotes.length > 0
            ? [
                "",
                "นี่คือการตรวจซ้ำหลังตีกลับไปแก้ไข -- ผลตรวจครั้งก่อนของคุณ:",
                JSON.stringify(input.previousDecisionNotes, null, 2),
              ]
            : []),
        ].join("\n"),
      },
    ],
  });

  const rawContent = completion.content?.trim();

  if (!rawContent) {
    throw new Error("Mali review did not return a response");
  }

  const output = parseMaliReviewResponse(rawContent);

  return {
    employee: {
      key: "mali_content_review",
      name: employee.name,
      role: employee.role,
    },
    output,
    generation: {
      model: completion.model,
      promptTokens: completion.usage.promptTokens,
      completionTokens: completion.usage.completionTokens,
      totalTokens: completion.usage.totalTokens,
    },
  };
}
