import { db } from "@/lib/db";
import { routeChatCompletion } from "@/lib/provider-router";

const DEFAULT_MODEL = "gpt-4.1-mini";
const CONFIDENCE_THRESHOLD = 0.6;

export type DepartmentCandidate = {
  managerId: number;
  managerName: string;
  department: string;
  role: string;
};

export type DepartmentRouterResult =
  | {
      status: "routed";
      managerId: number;
      managerName: string;
      department: string;
      confidence: number;
      reasoning: string;
    }
  | {
      status: "needs_clarification";
      confidence: number;
      candidates: DepartmentCandidate[];
      clarifyingQuestion: string;
    };

type ManagerRow = {
  id: string;
  name: string;
  role: string;
};

type ClassificationResponse = {
  department: string | null;
  confidence: number;
  reasoning: string;
};

function deriveDepartmentName(role: string): string {
  return role.replace(/\s*Manager$/i, "").trim() || role;
}

async function getActiveManagers(
  tenantId: number,
): Promise<ManagerRow[]> {
  const result = await db.query<ManagerRow>(
    `
      SELECT id, name, role
      FROM managers
      WHERE tenant_id = $1
        AND status = 'active'
      ORDER BY id;
    `,
    [tenantId],
  );

  return result.rows;
}

function buildClarifyingQuestion(
  candidates: DepartmentCandidate[],
): string {
  if (candidates.length === 0) {
    return "ขอโทษค่ะ ตอนนี้ยังไม่มี Department ที่รองรับงานนี้ รบกวน Owner ช่วยระบุเพิ่มเติมได้ไหมคะว่าต้องการให้ทีมไหนดำเนินการ";
  }

  const departmentList = candidates
    .map((candidate) => candidate.department)
    .join(", ");

  return `ขอโทษค่ะ มะลิไม่มั่นใจว่างานนี้ควรมอบให้ทีมไหนระหว่าง ${departmentList} รบกวน Owner ช่วยระบุให้ชัดเจนขึ้นได้ไหมคะ`;
}

function parseClassificationResponse(
  raw: string,
): ClassificationResponse {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      "Department Router received a non-JSON classification response",
    );
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new Error(
      "Department Router classification response was not an object",
    );
  }

  const candidate = parsed as Record<string, unknown>;

  const department =
    typeof candidate.department === "string" &&
    candidate.department.trim()
      ? candidate.department.trim()
      : null;

  const confidence =
    typeof candidate.confidence === "number" &&
    Number.isFinite(candidate.confidence)
      ? Math.min(Math.max(candidate.confidence, 0), 1)
      : 0;

  const reasoning =
    typeof candidate.reasoning === "string"
      ? candidate.reasoning.trim()
      : "";

  return { department, confidence, reasoning };
}

/**
 * Confidence-based Department Routing (docs/architecture/department-router.md).
 * Only ever returns "routed" when the classifier both matched an existing
 * Department AND cleared CONFIDENCE_THRESHOLD. Every other case -- no match,
 * low confidence, no Departments at all -- returns "needs_clarification" so
 * Secretary Mali asks the Owner instead of guessing.
 */
export async function routeDepartmentRequest(input: {
  tenantId: number;
  requestText: string;
}): Promise<DepartmentRouterResult> {
  const managers = await getActiveManagers(input.tenantId);

  const candidates: DepartmentCandidate[] = managers.map(
    (manager) => ({
      managerId: Number(manager.id),
      managerName: manager.name,
      department: deriveDepartmentName(manager.role),
      role: manager.role,
    }),
  );

  if (candidates.length === 0) {
    return {
      status: "needs_clarification",
      confidence: 0,
      candidates: [],
      clarifyingQuestion: buildClarifyingQuestion([]),
    };
  }

  const model =
    process.env.OPENAI_CHAT_MODEL?.trim() ||
    DEFAULT_MODEL;

  const completion = await routeChatCompletion({
    tenantId: input.tenantId,
    departmentKey: null,
    employeeKey: "department_router",
    model,
    temperature: 0,
    responseFormat: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: [
          "คุณคือ Department Router ของ Goblin AI",
          "หน้าที่ของคุณคือจัดหมวดหมู่คำขอของ Owner ให้ตรงกับ Department ที่มีอยู่จริงเท่านั้น",
          "ห้ามเลือก Department ที่ไม่อยู่ในรายการที่ให้มา",
          "ห้ามเดาโดยไม่มั่นใจ ให้ประเมิน confidence ตามความเป็นจริงเท่านั้น",
          'ตอบกลับเป็น JSON เท่านั้น รูปแบบ {"department": string หรือ null, "confidence": number ระหว่าง 0 ถึง 1, "reasoning": string สั้น ๆ}',
        ].join("\n"),
      },
      {
        role: "user",
        content: [
          "Departments ที่มีอยู่:",
          candidates
            .map(
              (candidate) =>
                `- ${candidate.department} (${candidate.role})`,
            )
            .join("\n"),
          "",
          "คำขอจาก Owner:",
          input.requestText,
        ].join("\n"),
      },
    ],
  });

  const rawResponse = completion.content?.trim();

  if (!rawResponse) {
    throw new Error(
      "Department Router did not receive a classification response",
    );
  }

  const classification =
    parseClassificationResponse(rawResponse);

  const matchedCandidate = classification.department
    ? candidates.find(
        (candidate) =>
          candidate.department.toLowerCase() ===
          classification.department?.toLowerCase(),
      )
    : undefined;

  if (
    matchedCandidate &&
    classification.confidence >= CONFIDENCE_THRESHOLD
  ) {
    return {
      status: "routed",
      managerId: matchedCandidate.managerId,
      managerName: matchedCandidate.managerName,
      department: matchedCandidate.department,
      confidence: classification.confidence,
      reasoning: classification.reasoning,
    };
  }

  return {
    status: "needs_clarification",
    confidence: classification.confidence,
    candidates,
    clarifyingQuestion: buildClarifyingQuestion(candidates),
  };
}
