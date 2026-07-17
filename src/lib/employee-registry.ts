export const MARKETING_EMPLOYEE_KEYS = [
  "marketing_manager",
  "content_strategist",
  "content_writer",
  "publisher",
  "image_creator",
  "video_creator",
] as const;

export type MarketingEmployeeKey =
  (typeof MARKETING_EMPLOYEE_KEYS)[number];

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
  | "video_review";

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
