import { routeChatCompletion } from "@/lib/provider-router";

// Dedicated vision-capable model for this check -- QA_GATE_MODEL (used by
// the 3 text-only ด่าน gates, see qa-gate-reviewer.ts) defaults to a "mini"
// model chosen for cheap/fast text review, with no guarantee of strong
// vision quality. This is the one call in the whole pipeline that actually
// looks at the picture, so it gets its own, deliberately vision-capable
// default rather than inheriting that one.
const IMAGE_QA_MODEL = "gpt-4o";

export type ImageQaSeverity = "factual" | "aesthetic";

export type ImageQaOutput = {
  // false only for "factual" issues (wrong price/date/product, missing
  // required text/logo, wrong image type vs brief, visibly corrupted) --
  // "aesthetic" issues (color, spacing, mood not quite right) always pass,
  // by design (see the Owner's explicit rule this encodes): those are a
  // judgment call for the Owner at approval time, not something worth
  // burning another generation on.
  passed: boolean;
  severity: ImageQaSeverity | null;
  issues: string[];
  // Only set when passed === false -- folded into the next generation
  // attempt's prompt by the caller (image-creator.ts).
  fixInstructions: string | null;
  // Short enough to hand to เหนือ/พลอย(text pass)/มะลิ as "already checked,
  // don't re-analyze the image yourself" context, instead of re-sending the
  // full image + a long prompt to every later gate.
  summary: string;
};

export type ImageQaResult = {
  output: ImageQaOutput;
  generation: {
    model: string;
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
  };
};

const IMAGE_QA_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    passed: { type: "boolean" },
    severity: {
      type: ["string", "null"],
      enum: ["factual", "aesthetic", null],
    },
    issues: {
      type: "array",
      items: { type: "string" },
    },
    fixInstructions: { type: ["string", "null"] },
    summary: { type: "string" },
  },
  required: [
    "passed",
    "severity",
    "issues",
    "fixInstructions",
    "summary",
  ],
  additionalProperties: false,
} as const;

function parseImageQaResponse(raw: string): ImageQaOutput {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Image QA did not return valid JSON");
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Image QA response was not an object");
  }

  const candidate = parsed as Record<string, unknown>;

  if (typeof candidate.passed !== "boolean") {
    throw new Error("Image QA response field passed was invalid");
  }

  const severity =
    candidate.severity === "factual" || candidate.severity === "aesthetic"
      ? candidate.severity
      : null;

  if (!candidate.passed && severity !== "factual") {
    // A failed check that isn't "factual" makes no actionable sense --
    // aesthetic issues never fail the check (see ImageQaOutput.passed
    // comment), and "no severity at all" gives the caller nothing to act
    // on. Treat as a malformed response rather than silently trusting it.
    throw new Error(
      "Image QA response was not passed but severity was not factual",
    );
  }

  if (
    typeof candidate.issues !== "object" ||
    !Array.isArray(candidate.issues)
  ) {
    throw new Error("Image QA response field issues was invalid");
  }

  const fixInstructions =
    typeof candidate.fixInstructions === "string" &&
    candidate.fixInstructions.trim().length > 0
      ? candidate.fixInstructions.trim()
      : null;

  if (!candidate.passed && !fixInstructions) {
    throw new Error(
      "Image QA response failed but gave no fixInstructions",
    );
  }

  if (
    typeof candidate.summary !== "string" ||
    !candidate.summary.trim()
  ) {
    throw new Error("Image QA response field summary was invalid");
  }

  return {
    passed: candidate.passed,
    severity,
    issues: candidate.issues.map((item) => String(item)),
    fixInstructions,
    summary: candidate.summary.trim(),
  };
}

export type ReviewGeneratedImageInput = {
  tenantId?: number | null;
  imageBase64: string;
  // gpt-image-1/2 always return PNG (see image-creator.ts) -- kept as an
  // explicit param rather than hardcoded so a future format change doesn't
  // silently mislabel the data: URI.
  mimeType: string;
  title: string;
  visualConcept: string;
  textOverlay: string | null;
  // Ground truth for price/date/product claims -- whatever text the image
  // was supposed to render (textOverlay) is checked against this, not
  // invented or assumed.
  requestText: string;
  contentCaption: string;
  aspectRatio: string;
  // True on the retry after a failed first attempt -- lets the prompt
  // acknowledge this is a re-check, and to weigh the same factual bar (not
  // a fresh, potentially stricter read) since there's no second retry after
  // this one.
  isRetry: boolean;
  previousIssues: string[];
};

/**
 * The one vision-capable check in the whole pipeline (see
 * AUTOMATED_GATE_REVISABLE_EMPLOYEE_KEYS in employee-registry.ts for why
 * the 3 text-only ด่าน gates no longer independently judge image quality).
 * Runs once right after generation; image-creator.ts allows at most one
 * retry off the back of a "factual" failure here, never more.
 */
export async function reviewGeneratedImage(
  input: ReviewGeneratedImageInput,
): Promise<ImageQaResult> {
  const model =
    process.env.IMAGE_QA_MODEL?.trim() || IMAGE_QA_MODEL;

  const completion = await routeChatCompletion({
    tenantId: input.tenantId,
    departmentKey: "marketing",
    employeeKey: "ploy_review",
    model,
    temperature: 0.1,
    responseFormat: {
      type: "json_schema",
      jsonSchema: {
        name: "image_qa_output",
        strict: true,
        schema: IMAGE_QA_RESPONSE_SCHEMA,
      },
    },
    messages: [
      {
        role: "system",
        content: [
          "คุณคือพลอย ผู้ตรวจสอบคุณภาพ (QA) ของ Marketing Department ใน Goblin AI",
          "หน้าที่ของคุณตอนนี้คือตรวจภาพที่ทีมสร้างภาพส่งมา โดยดูภาพจริงประกอบ ไม่ใช่แค่อ่านคำอธิบาย",
          "",
          "ตรวจเฉพาะประเด็นต่อไปนี้:",
          "- สินค้า/สิ่งที่อยู่ในภาพตรงกับที่ควรจะเป็นหรือไม่",
          "- ถ้าภาพมีตัวเลขราคา/วันที่/โปรโมชั่น ต้องตรงกับข้อมูลจริงที่ให้มา (Original Owner Request, Caption) เท่านั้น ห้ามมีตัวเลขที่ไม่มีที่มา หรือขัดแย้งกับข้อมูลจริง",
          "- ข้อความในภาพ (ถ้ามี) สะกดผิดเพี้ยน อ่านไม่ออก หรือถูกตัดขาดที่ขอบภาพหรือไม่",
          "- ภาพเสีย รูปร่างผิดธรรมชาติ (เช่น มือ/นิ้วผิดรูป), หรือองค์ประกอบสำคัญที่ควรมีตามคำอธิบายหายไปหรือไม่",
          "- ภาพตรงตามประเภท/แนวคิดที่วางแผนไว้เป็นอย่างน้อยหรือไม่ (ไม่ต้องสมบูรณ์แบบ แค่ตรงตามโจทย์ขั้นต่ำ)",
          "",
          "การจำแนกความรุนแรง -- สำคัญมาก:",
          '- "factual" (ทำให้ passed = false ได้): ราคา/วันที่/โปรโมชั่นในภาพผิดหรือไม่ตรงกับข้อมูลจริง, สินค้า/หัวข้อผิดจากที่ควรเป็น, ข้อความ/โลโก้สำคัญหายไปหรืออ่านไม่ออกจนสื่อความผิด, ภาพผิดประเภทจากโจทย์ชัดเจน, ภาพเสีย/รูปร่างผิดธรรมชาติชัดเจน',
          '- "aesthetic" (ต้อง passed = true เสมอ ห้ามทำให้ไม่ผ่านเพราะเหตุผลนี้): สีไม่เด่นพอ, ระยะห่างองค์ประกอบยังไม่สมบูรณ์แบบ, อารมณ์ภาพยังไม่ดีที่สุด, หรือความสวยงามอื่นๆ ที่ไม่ถึงขั้นผิดข้อเท็จจริง -- ระบุใน issues ให้ Owner เห็นตอนอนุมัติ แต่ต้อง passed = true',
          "- ถ้าไม่พบปัญหาเลย: passed = true, severity = null, issues = []",
          "- ห้ามใช้ passed = false เว้นแต่จะเป็นปัญหาระดับ factual เท่านั้น",
          "- fixInstructions ต้องระบุเฉพาะตอน passed = false เท่านั้น เขียนเป็นคำสั่งสั้นๆ ตรงประเด็นสำหรับให้ทีมสร้างภาพแก้ไขเฉพาะจุดที่ผิด ไม่ต้องสร้างใหม่ทั้งหมด",
          "- summary ต้องสั้น (1-2 ประโยค) พอให้ทีมอื่นอ่านแล้วเข้าใจโดยไม่ต้องดูภาพเอง",
          "- ห้ามเปิดเผยชื่อ AI Model หรือ Provider",
          "- ตอบเป็นภาษาไทย",
        ].join("\n"),
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: [
              "Original Owner Request:",
              input.requestText,
              "",
              "Caption ที่ภาพนี้ประกอบอยู่:",
              input.contentCaption,
              "",
              "หัวข้อภาพที่วางแผนไว้:",
              input.title,
              "",
              "แนวคิดภาพที่วางแผนไว้:",
              input.visualConcept,
              "",
              "ข้อความที่ควรปรากฏในภาพ (ถ้ามี):",
              input.textOverlay ?? "(ไม่มีข้อความที่ต้องปรากฏในภาพ)",
              "",
              `อัตราส่วนภาพที่วางแผนไว้: ${input.aspectRatio}`,
              ...(input.isRetry
                ? [
                    "",
                    "นี่คือภาพที่แก้ไขแล้วจากรอบก่อน (โอกาสสุดท้าย ไม่มีการแก้รอบต่อไปอีก) ปัญหาที่พบรอบก่อน:",
                    JSON.stringify(input.previousIssues, null, 2),
                  ]
                : []),
            ].join("\n"),
          },
          {
            type: "image",
            imageBase64: input.imageBase64,
            mimeType: input.mimeType,
            detail: "high",
          },
        ],
      },
    ],
  });

  const rawContent = completion.content?.trim();

  if (!rawContent) {
    throw new Error("Image QA did not return a response");
  }

  const output = parseImageQaResponse(rawContent);

  return {
    output,
    generation: {
      model: completion.model,
      promptTokens: completion.usage.promptTokens,
      completionTokens: completion.usage.completionTokens,
      totalTokens: completion.usage.totalTokens,
    },
  };
}
