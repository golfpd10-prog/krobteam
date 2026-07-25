import type { PoolClient } from "pg";

import {
  EXECUTION_PLAN_EMPLOYEE_KEYS,
  getMarketingEmployee,
  type EmployeeCapability,
  type ExecutionPlanEmployeeKey,
  type MarketingEmployeeKey,
} from "@/lib/employee-registry";
import { routeChatCompletion } from "@/lib/provider-router";

const DEFAULT_MODEL = "gpt-4.1-mini";

const COMPLEXITY_VALUES = [
  "simple",
  "medium",
  "complex",
] as const;

export type MarketingTaskComplexity =
  (typeof COMPLEXITY_VALUES)[number];

export type MarketingManagerAnalysis = {
  objective: string;
  goal: string;
  targetAudience: string;
  complexity: MarketingTaskComplexity;
  reasoning: string;
};

// Deliberately the full MarketingEmployeeKey (not ExecutionPlanEmployeeKey)
// -- this type also describes steps loaded back from a persisted, possibly
// pre-QA-pipeline Workflow (marketing_workflows.manager_analysis), which
// can still legitimately carry a legacy `publisher` step. Only the raw LLM
// response the Manager just generated (RawMarketingExecutionStep below) is
// restricted to what a *new* plan may assign.
export type MarketingExecutionStep = {
  step: number;
  title: string;
  purpose: string;
  assignedEmployeeKey: MarketingEmployeeKey;
  assignedEmployeeName: string;
  assignedEmployeeRole: string;
  requiredCapabilities: EmployeeCapability[];
};

export type MarketingManagerPlan = {
  managerAnalysis: MarketingManagerAnalysis;
  executionPlan: MarketingExecutionStep[];
};

type RawMarketingExecutionStep = {
  step: number;
  title: string;
  purpose: string;
  assignedEmployeeKey: ExecutionPlanEmployeeKey;
};

type RawMarketingManagerPlan = {
  managerAnalysis: MarketingManagerAnalysis;
  executionPlan: RawMarketingExecutionStep[];
};

const MARKETING_MANAGER_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    managerAnalysis: {
      type: "object",
      properties: {
        objective: {
          type: "string",
          description: "เป้าหมายหลักของงานนี้โดยสรุป",
        },
        goal: {
          type: "string",
          description:
            "เป้าหมายทางการตลาด เช่น สร้างการรับรู้แบรนด์ กระตุ้นยอดขาย หาลูกค้าใหม่ หรือรักษาฐานลูกค้าเดิม",
        },
        targetAudience: {
          type: "string",
          description: "กลุ่มเป้าหมายของงานนี้",
        },
        complexity: {
          type: "string",
          enum: [...COMPLEXITY_VALUES],
          description: "ระดับความซับซ้อนของงานนี้",
        },
        reasoning: {
          type: "string",
          description:
            "เหตุผลประกอบการวิเคราะห์และการประเมินความซับซ้อน",
        },
      },
      required: [
        "objective",
        "goal",
        "targetAudience",
        "complexity",
        "reasoning",
      ],
      additionalProperties: false,
    },
    executionPlan: {
      type: "array",
      items: {
        type: "object",
        properties: {
          step: {
            type: "integer",
            description: "ลำดับขั้นตอน เริ่มจาก 1",
          },
          title: {
            type: "string",
            description: "ชื่อขั้นตอนการทำงาน",
          },
          purpose: {
            type: "string",
            description: "จุดประสงค์ของขั้นตอนนี้",
          },
          assignedEmployeeKey: {
            type: "string",
            enum: [...EXECUTION_PLAN_EMPLOYEE_KEYS],
            description:
              "รหัสพนักงานที่เหมาะสมที่สุดสำหรับขั้นตอนนี้",
          },
        },
        required: [
          "step",
          "title",
          "purpose",
          "assignedEmployeeKey",
        ],
        additionalProperties: false,
      },
      description:
        "ลำดับขั้นตอนการทำงาน พร้อมพนักงานที่รับผิดชอบแต่ละขั้นตอน",
    },
  },
  required: ["managerAnalysis", "executionPlan"],
  additionalProperties: false,
} as const;

function parseMarketingManagerCompletion(
  raw: string,
): RawMarketingManagerPlan {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      "Marketing Manager analysis did not return valid JSON",
    );
  }

  if (
    typeof parsed !== "object" ||
    parsed === null
  ) {
    throw new Error(
      "Marketing Manager analysis response was not an object",
    );
  }

  const candidate =
    parsed as Record<string, unknown>;

  const analysisCandidate =
    typeof candidate.managerAnalysis === "object" &&
    candidate.managerAnalysis !== null
      ? (candidate.managerAnalysis as Record<
          string,
          unknown
        >)
      : null;

  const objective =
    analysisCandidate &&
    typeof analysisCandidate.objective === "string"
      ? analysisCandidate.objective.trim()
      : null;

  const goal =
    analysisCandidate &&
    typeof analysisCandidate.goal === "string"
      ? analysisCandidate.goal.trim()
      : null;

  const targetAudience =
    analysisCandidate &&
    typeof analysisCandidate.targetAudience === "string"
      ? analysisCandidate.targetAudience.trim()
      : null;

  const complexity =
    analysisCandidate &&
    typeof analysisCandidate.complexity === "string" &&
    (
      COMPLEXITY_VALUES as readonly string[]
    ).includes(analysisCandidate.complexity)
      ? (analysisCandidate.complexity as MarketingTaskComplexity)
      : null;

  const reasoning =
    analysisCandidate &&
    typeof analysisCandidate.reasoning === "string"
      ? analysisCandidate.reasoning.trim()
      : null;

  if (
    !objective ||
    !goal ||
    !targetAudience ||
    !complexity ||
    !reasoning
  ) {
    throw new Error(
      "Marketing Manager analysis response was missing required managerAnalysis fields",
    );
  }

  if (!Array.isArray(candidate.executionPlan)) {
    throw new Error(
      "Marketing Manager analysis response was missing executionPlan",
    );
  }

  const executionPlan: RawMarketingExecutionStep[] =
    candidate.executionPlan.map(
      (rawStep, index) => {
        if (
          typeof rawStep !== "object" ||
          rawStep === null
        ) {
          throw new Error(
            `Marketing Manager execution plan step at index ${index} was not an object`,
          );
        }

        const stepCandidate =
          rawStep as Record<string, unknown>;

        const step =
          typeof stepCandidate.step === "number" &&
          Number.isSafeInteger(stepCandidate.step) &&
          stepCandidate.step > 0
            ? stepCandidate.step
            : null;

        const title =
          typeof stepCandidate.title === "string" &&
          stepCandidate.title.trim()
            ? stepCandidate.title.trim()
            : null;

        const purpose =
          typeof stepCandidate.purpose === "string" &&
          stepCandidate.purpose.trim()
            ? stepCandidate.purpose.trim()
            : null;

        const assignedEmployeeKey =
          typeof stepCandidate.assignedEmployeeKey ===
            "string" &&
          (
            EXECUTION_PLAN_EMPLOYEE_KEYS as readonly string[]
          ).includes(
            stepCandidate.assignedEmployeeKey,
          )
            ? (stepCandidate.assignedEmployeeKey as ExecutionPlanEmployeeKey)
            : null;

        if (
          step === null ||
          !title ||
          !purpose ||
          !assignedEmployeeKey
        ) {
          throw new Error(
            `Marketing Manager execution plan step at index ${index} was missing required fields`,
          );
        }

        return {
          step,
          title,
          purpose,
          assignedEmployeeKey,
        };
      },
    );

  if (executionPlan.length === 0) {
    throw new Error(
      "Marketing Manager analysis response returned an empty executionPlan",
    );
  }

  const sortedExecutionPlan =
    [...executionPlan].sort(
      (left, right) => left.step - right.step,
    );

  sortedExecutionPlan.forEach(
    (executionStep, index) => {
      const expectedStep = index + 1;

      if (executionStep.step !== expectedStep) {
        throw new Error(
          "Marketing Manager execution plan steps must be sequential and begin at 1",
        );
      }
    },
  );

  return {
    managerAnalysis: {
      objective,
      goal,
      targetAudience,
      complexity,
      reasoning,
    },
    executionPlan: ensureCreativePrerequisites(
      sortedExecutionPlan,
    ),
  };
}

const EMPLOYEE_KEYS_REQUIRING_STRATEGY: ExecutionPlanEmployeeKey[] =
  ["image_creator", "video_creator"];

/**
 * The Manager LLM's own prompt tells it to skip employees a job doesn't
 * need ("ไม่จำเป็นต้องใช้พนักงานทุกคน หากงานไม่ต้องใช้") -- but
 * image_creator/video_creator hard-require a Strategy Brief and Content
 * Writer output as their inputs (see the self-blocking check in
 * marketing-workflow.ts's rerunCreativeStepForRevision/execution-plan
 * runner). A plan that assigns either of them while skipping
 * content_strategist/content_writer isn't a legitimate skip -- it can only
 * ever dead-end at nua_review escalating to the Owner with nothing to
 * show ("ยังไม่มีผลงานให้แสดงตัวอย่าง" with active Approve/Reject buttons
 * and no actual content behind them). Repair the plan here instead of
 * letting that reach the Owner as a confusing empty approval card.
 */
function ensureCreativePrerequisites(
  plan: RawMarketingExecutionStep[],
): RawMarketingExecutionStep[] {
  const employeeKeys = new Set(
    plan.map((step) => step.assignedEmployeeKey),
  );

  const needsPrerequisites =
    EMPLOYEE_KEYS_REQUIRING_STRATEGY.some((key) =>
      employeeKeys.has(key),
    );

  if (!needsPrerequisites) {
    return plan;
  }

  const missingPrerequisites: RawMarketingExecutionStep[] = [];

  if (!employeeKeys.has("content_strategist")) {
    missingPrerequisites.push({
      step: 0,
      title: "วางกลยุทธ์เนื้อหา",
      purpose:
        "จัดทำ Strategy Brief ให้ทีมสร้างสรรค์ใช้เป็นกรอบการทำงานต่อ",
      assignedEmployeeKey: "content_strategist",
    });
  }

  if (!employeeKeys.has("content_writer")) {
    missingPrerequisites.push({
      step: 0,
      title: "เขียนเนื้อหา",
      purpose:
        "เขียน Hook, Caption และ Call To Action ให้ทีมภาพ/วิดีโอใช้ต่อ",
      assignedEmployeeKey: "content_writer",
    });
  }

  if (missingPrerequisites.length === 0) {
    return plan;
  }

  return [...missingPrerequisites, ...plan].map(
    (step, index) => ({ ...step, step: index + 1 }),
  );
}

function enrichExecutionPlan(
  rawPlan: RawMarketingManagerPlan,
): MarketingManagerPlan {
  const executionPlan =
    rawPlan.executionPlan.map((executionStep) => {
      const employee = getMarketingEmployee(
        executionStep.assignedEmployeeKey,
      );

      if (!employee.active) {
        throw new Error(
          `Assigned Marketing Employee ${employee.key} is inactive`,
        );
      }

      return {
        step: executionStep.step,
        title: executionStep.title,
        purpose: executionStep.purpose,
        assignedEmployeeKey:
          executionStep.assignedEmployeeKey,
        assignedEmployeeName: employee.name,
        assignedEmployeeRole: employee.role,
        requiredCapabilities:
          employee.capabilities,
      };
    });

  return {
    managerAnalysis: rawPlan.managerAnalysis,
    executionPlan,
  };
}

export async function runMarketingManagerAnalysis(
  input: {
    tenantId?: number | null;
    requestText: string;
  },
): Promise<MarketingManagerPlan> {
  const model =
    process.env.MARKETING_MANAGER_MODEL?.trim() ||
    process.env.OPENAI_CHAT_MODEL?.trim() ||
    DEFAULT_MODEL;

  const employees = EXECUTION_PLAN_EMPLOYEE_KEYS.map(
    (employeeKey) => {
      const employee =
        getMarketingEmployee(employeeKey);

      return [
        `- ${employee.key}`,
        `  Name: ${employee.name}`,
        `  Role: ${employee.role}`,
        `  Capabilities: ${employee.capabilities.join(", ")}`,
        `  Responsibilities: ${employee.responsibilities.join("; ")}`,
      ].join("\n");
    },
  ).join("\n");

  const completion =
    await routeChatCompletion({
      tenantId: input.tenantId,
      departmentKey: "marketing",
      employeeKey: "marketing_manager",
      model,
      temperature: 0.2,
      responseFormat: {
        type: "json_schema",
        jsonSchema: {
          name: "marketing_manager_plan",
          strict: true,
          schema:
            MARKETING_MANAGER_RESPONSE_SCHEMA,
        },
      },
      messages: [
        {
          role: "system",
          content: [
            "คุณคือข้าวหอม (Khaohom) Marketing Manager ของ Goblin AI",
            "คุณได้รับมอบหมายงานจาก Secretary Mali",
            "หน้าที่ของคุณคือวิเคราะห์คำขอของ Owner และสร้างแผนการทำงานของแผนก Marketing",
            "",
            "หลักการสำคัญ:",
            "- พนักงานคือผู้ปฏิบัติงาน โมเดล AI เป็นเพียง infrastructure",
            "- มอบหมายแต่ละขั้นตอนให้พนักงานเพียงหนึ่งคน",
            "- เลือกพนักงานจาก Employee Registry ที่ให้มาเท่านั้น",
            "- ไม่จำเป็นต้องใช้พนักงานทุกคน หากงานไม่ต้องใช้",
            "- ห้ามมอบหมายงานด้านภาพให้ Content Writer",
            "- ห้ามมอบหมายงานด้านวิดีโอให้ Image Creator",
            "- Marketing Manager วิเคราะห์ วางแผน มอบหมาย และตรวจภาพรวม ไม่ควรทำงานแทนทีมทั้งหมด",
            "- งานที่ต้องวางกลยุทธ์ กลุ่มเป้าหมาย Funnel หรือ Content Calendar ควรใช้ Content Strategist",
            "- งานเขียน Hook, CTA, Caption, Copy หรือ Script ควรใช้ Content Writer",
            "- งานสร้าง Image Brief, Image Prompt และตรวจภาพควรใช้ Image Creator",
            "- งาน Storyboard, Shot List, Video Prompt, Motion และ Camera Direction ควรใช้ Video Creator",
            "- ยังไม่มีทีมเสียงพากย์ในระบบตอนนี้ ห้ามมอบหมายงานเสียงพากย์หรือ narration ให้ใคร หากคำขอต้องการเสียงพากย์ ให้ระบุข้อจำกัดนี้ไว้ใน reasoning",
            "- ห้ามมอบหมายงานตรวจสอบคุณภาพขั้นสุดท้ายให้พนักงานคนใดในแผนนี้ -- การตรวจสอบ 3 ด่าน (เหนือ/พลอย/มะลิ) เป็นขั้นตอนที่ระบบต่อท้ายให้อัตโนมัติเสมอ ไม่ต้องใส่ไว้ใน execution plan",
            "",
            "เกณฑ์ complexity:",
            "- simple: ชิ้นงานเดียว ช่องทางเดียว มีประมาณ 2-3 ขั้นตอน",
            "- medium: หลายขั้นตอนใน workflow เดียว มีประมาณ 3-5 ขั้นตอน",
            "- complex: หลายช่องทางหรือหลายประเภทชิ้นงาน มีประมาณ 5-8 ขั้นตอน",
            "",
            "หากข้อมูลไม่พอ ห้ามแต่งข้อมูล ให้ระบุข้อจำกัดไว้ใน reasoning",
            "ตอบเป็นภาษาไทย",
            "",
            "Marketing Employee Registry:",
            employees,
          ].join("\n"),
        },
        {
          role: "user",
          content: [
            "งานที่ได้รับมอบหมาย:",
            input.requestText,
          ].join("\n"),
        },
      ],
    });

  const rawContent = completion.content?.trim();

  if (!rawContent) {
    throw new Error(
      "Marketing Manager analysis did not return a response",
    );
  }

  const rawPlan =
    parseMarketingManagerCompletion(rawContent);

  return enrichExecutionPlan(rawPlan);
}

export async function saveMarketingManagerAnalysis(
  client: PoolClient,
  taskId: number,
  managerId: number,
  managerName: string,
  plan: MarketingManagerPlan,
): Promise<void> {
  const storedAnalysis = {
    ...plan,
    managerId,
    managerName,
    analyzedAt: new Date().toISOString(),
  };

  await client.query(
    `
      UPDATE tasks
      SET
        manager_analysis = $2::jsonb,
        status = CASE
          WHEN status = 'open'
            THEN 'in_progress'
          ELSE status
        END,
        updated_at = NOW()
      WHERE id = $1;
    `,
    [
      taskId,
      JSON.stringify(storedAnalysis),
    ],
  );
}
