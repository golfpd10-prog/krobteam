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
  type QaGateEmployeeKey,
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

const DEFAULT_MODEL = "gpt-4.1-mini";

export type QaGateDecision =
  | "approved"
  | "revision_required"
  | "blocked";

export type QaGateRevisionTarget = {
  employeeKey: AutomatedGateRevisableEmployeeKey;
  instructions: string;
};

export type QaGateOutput = {
  decision: QaGateDecision;
  summary: string;
  notes: string[];
  revisionTargets: QaGateRevisionTarget[];
  blockingIssues: string[];
};

export type QaGateResult = {
  employee: {
    key: QaGateEmployeeKey;
    name: string;
    role: string;
  };
  output: QaGateOutput;
  generation: {
    model: string;
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
  };
};

export type QaGateReviewInput = {
  tenantId?: number | null;
  gateKey: QaGateEmployeeKey;
  requestText: string;
  managerAnalysis: MarketingManagerAnalysis;
  strategyBrief: ContentStrategistStrategyBrief | null;
  contentWriterOutput: ContentWriterOutput | null;
  imageCreatorOutput: ImageCreatorOutput | null;
  videoCreatorOutput: VideoCreatorOutput | null;
  // Typed loosely until the Voice Narrator step lands (Phase 2, pending an
  // ElevenLabs API key) -- callers pass whatever shape runVoiceNarrator()
  // ends up returning; this module only ever JSON.stringifies it for the
  // gate's prompt context, never inspects its fields.
  voiceNarratorOutput: unknown | null;
  // Notes from earlier gates in this chain (e.g. ploy_review sees what
  // nua_review already flagged/approved), so a later gate isn't reviewing
  // blind to what already happened this round.
  priorGateNotes: string[];
  // Set when this is a retry of the same gate after a bounce-back revision
  // -- lets the gate's prompt acknowledge it's re-checking, not starting
  // fresh.
  previousDecisionNotes: string[];
  // Result of the dedicated vision-based check that already ran right
  // after Image Creator (see qa-image-reviewer.ts) -- null only when there
  // was no image asset at all this round. None of these 3 gates can see
  // the image themselves (their revisionTargets schema no longer even
  // accepts "image_creator", see AUTOMATED_GATE_REVISABLE_EMPLOYEE_KEYS),
  // so this is the only image-quality signal they get.
  imageQaSummary: string | null;
};

const GATE_FOCUS: Record<
  QaGateEmployeeKey,
  { name: string; role: string; focusLines: string[] }
> = {
  nua_review: {
    name: "เหนือ",
    role: "หัวหน้าฝ่ายการตลาด -- ด่านที่ 1",
    focusLines: [
      "คุณคือเหนือ หัวหน้าฝ่ายการตลาด ตรวจงาน ด่านที่ 1",
      "โฟกัสของด่านนี้: ตรวจงานสร้างที่ทีมวิดีโอและเสียงพากย์ส่งมา และภาพรวมงานตรงกับ Strategy Brief และ Content Draft หรือไม่",
      "- วิดีโอและเสียงพากย์ (ถ้ามี) ตรงกับ Strategy Brief และ Content Draft หรือไม่ คุณภาพงานสร้างในเชิง UI/สื่อเหมาะสมหรือไม่",
      "- ภาพ: มีทีมตรวจภาพเฉพาะทาง (พลอย) ตรวจด้วยการดูภาพจริงมาแล้วก่อนถึงด่านนี้ (ดู Image QA Report ด้านล่าง) ห้ามวิเคราะห์คุณภาพภาพเองซ้ำ และห้ามระบุ image_creator ใน revisionTargets เด็ดขาด ไม่ว่าจะเห็นด้วยกับผลตรวจหรือไม่",
      "- ถ้าไม่เห็นด้วยกับผลตรวจภาพ (Image QA Report) ให้ใช้ blocked พร้อมระบุเหตุผลใน blockingIssues เพื่อส่งให้ Owner ตัดสินใจเองแทน ห้ามพยายามสั่งแก้ภาพเองผ่านทางอื่น",
      "- ยังไม่ต้องตรวจความถูกต้องของข้อมูลเชิงลึกของข้อความ (ราคา โลโก้ ข้อเท็จจริงในแคปชั่น) นั่นเป็นหน้าที่ด่านที่ 2",
    ],
  },
  ploy_review: {
    name: "พลอย",
    role: "ตรวจสอบคุณภาพ (QA) -- ด่านที่ 2",
    focusLines: [
      "คุณคือพลอย ผู้ตรวจสอบคุณภาพ ตรวจงาน ด่านที่ 2 ต่อจากเหนือ",
      "โฟกัสของด่านนี้: ตรวจความถูกต้องของ 'ข้อความ' ทั้งหมดที่ผ่านด่านที่ 1 มาแล้ว (แคปชั่น, การอ้างอิงราคา/โปรโมชั่นในข้อความ)",
      "- ราคา โปรโมชั่น และข้อมูลข้อเท็จจริงอื่นที่พูดถึงในแคปชั่น/ข้อความตรงกับข้อมูลที่มีจริงหรือไม่ (ห้ามมีการแต่งข้อมูล)",
      "- ภาพ: คุณ (พลอย) เป็นคนตรวจภาพจริงไปแล้วก่อนถึงด่านนี้ (ดู Image QA Report ด้านล่าง เป็นผลตรวจของคุณเอง) ห้ามวิเคราะห์ภาพซ้ำในด่านนี้ และห้ามระบุ image_creator ใน revisionTargets อีก เพราะได้ให้โอกาสแก้ไปแล้วในขั้นตอนก่อนหน้า",
      "- พิจารณาจากเนื้อหาข้อความจริงทั้งหมด ไม่ใช่แค่เช็คว่ามีครบ",
    ],
  },
  mali_review: {
    name: "มะลิ",
    role: "เลขานุการ AI -- ด่านที่ 3",
    focusLines: [
      "คุณคือมะลิ เลขานุการ AI ตรวจงาน ด่านที่ 3 เป็นด่านสุดท้ายก่อนถึง Owner",
      "โฟกัสของด่านนี้: ตรวจความครบถ้วนของงานทั้งหมด (ไม่ใช่ตรวจคุณภาพซ้ำ)",
      "- ทุกชิ้นงานที่ Strategy Brief กำหนดไว้มีครบหรือไม่ (เนื้อหา ภาพ วิดีโอ เสียงพากย์ ตามที่ควรมี)",
      "- ไม่มีข้อมูลใดที่ยังขาดหรือเป็นค่าว่างที่ไม่ควรว่าง",
      "- ภาพผ่านการตรวจจากพลอยมาแล้ว (ดู Image QA Report) ห้ามวิเคราะห์คุณภาพภาพเอง และห้ามระบุ image_creator ใน revisionTargets",
      "- นี่คือด่านสุดท้ายก่อนส่งให้ Owner ตัดสินใจ ต้องมั่นใจว่าพร้อมจริง",
    ],
  },
};

const QA_GATE_RESPONSE_SCHEMA = {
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
    throw new Error(
      `QA Gate response field ${fieldName} was invalid`,
    );
  }

  return value.trim();
}

function parseStringArray(
  value: unknown,
  fieldName: string,
): string[] {
  if (!Array.isArray(value)) {
    throw new Error(
      `QA Gate response field ${fieldName} was not an array`,
    );
  }

  return value.map((item, index) =>
    parseString(item, `${fieldName}[${index}]`),
  );
}

function parseDecision(
  value: unknown,
  fieldName: string,
): QaGateDecision {
  if (
    value !== "approved" &&
    value !== "revision_required" &&
    value !== "blocked"
  ) {
    throw new Error(
      `QA Gate response field ${fieldName} was invalid`,
    );
  }

  return value;
}

function parseRevisionTargets(
  value: unknown,
): QaGateRevisionTarget[] {
  if (!Array.isArray(value)) {
    throw new Error(
      "QA Gate response field revisionTargets was not an array",
    );
  }

  return value.map((rawTarget, index) => {
    if (typeof rawTarget !== "object" || rawTarget === null) {
      throw new Error(
        `QA Gate revisionTargets[${index}] was invalid`,
      );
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
        `QA Gate revisionTargets[${index}].employeeKey was invalid`,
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

function parseQaGateResponse(raw: string): QaGateOutput {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("QA Gate did not return valid JSON");
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("QA Gate response was not an object");
  }

  const candidate = parsed as Record<string, unknown>;

  const decision = parseDecision(candidate.decision, "decision");

  const revisionTargets = parseRevisionTargets(
    candidate.revisionTargets,
  );

  if (decision === "revision_required" && revisionTargets.length === 0) {
    throw new Error(
      "QA Gate returned revision_required with no revisionTargets",
    );
  }

  return {
    decision,
    summary: parseString(candidate.summary, "summary"),
    notes: parseStringArray(candidate.notes, "notes"),
    revisionTargets,
    blockingIssues: parseStringArray(
      candidate.blockingIssues,
      "blockingIssues",
    ),
  };
}

export async function runQaGateReview(
  input: QaGateReviewInput,
): Promise<QaGateResult> {
  const employee = getMarketingEmployee(input.gateKey);

  if (!employee.active) {
    throw new Error(`QA Gate ${input.gateKey} is inactive`);
  }

  const focus = GATE_FOCUS[input.gateKey];

  const model =
    process.env.QA_GATE_MODEL?.trim() ||
    process.env.OPENAI_CHAT_MODEL?.trim() ||
    DEFAULT_MODEL;

  const completion = await routeChatCompletion({
    tenantId: input.tenantId,
    departmentKey: "marketing",
    employeeKey: input.gateKey,
    model,
    temperature: 0.1,
    responseFormat: {
      type: "json_schema",
      jsonSchema: {
        name: "qa_gate_output",
        strict: true,
        schema: QA_GATE_RESPONSE_SCHEMA,
      },
    },
    messages: [
      {
        role: "system",
        content: [
          ...focus.focusLines,
          "",
          "กฎการตัดสินใจ:",
          "- approved: งานพร้อมส่งต่อด่านถัดไป (หรือส่ง Owner ถ้าเป็นด่านสุดท้าย)",
          "- revision_required: มีจุดที่ต้องแก้ไข ระบุ revisionTargets ว่าใครต้องแก้อะไรบ้าง (employeeKey ต้องเป็นทีมที่สร้างเนื้อหานั้นจริง เช่น image_creator สำหรับภาพ, video_creator สำหรับวิดีโอ, voice_narrator สำหรับเสียงพากย์, content_writer สำหรับข้อความ)",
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
          ...(input.priorGateNotes.length > 0
            ? [
                "",
                "หมายเหตุจากด่านก่อนหน้าในรอบนี้:",
                JSON.stringify(input.priorGateNotes, null, 2),
              ]
            : []),
          ...(input.previousDecisionNotes.length > 0
            ? [
                "",
                "นี่คือการตรวจซ้ำหลังตีกลับไปแก้ไข -- ผลตรวจครั้งก่อนของด่านนี้:",
                JSON.stringify(
                  input.previousDecisionNotes,
                  null,
                  2,
                ),
              ]
            : []),
        ].join("\n"),
      },
    ],
  });

  const rawContent = completion.content?.trim();

  if (!rawContent) {
    throw new Error("QA Gate did not return a response");
  }

  const output = parseQaGateResponse(rawContent);

  return {
    employee: {
      key: input.gateKey,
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
