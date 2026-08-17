import { saveMediaFile } from "@/lib/media-storage";
import { getOpenAIClient, routeChatCompletion } from "@/lib/provider-router";

const STORYBOARD_MODEL = "gpt-4.1-mini";
// Same model image-creator.ts uses for real product photos -- this is
// the one place Story mode calls it for something else entirely (a
// multi-panel character turnaround, not a single photo), but it's the
// same billing/quality tier, no separate provider setup needed.
const CHARACTER_SHEET_MODEL = "gpt-image-2";

export type StoryCharacter = {
  // Position in this array determines @Element1/@Element2 mapping sent to
  // Kling -- index 0 is always @Element1, index 1 is always @Element2.
  // Capped at 2 for v1 (see MAX_STORY_CHARACTERS) -- only that many
  // elements have been tested for real against the live API, even though
  // Kling's own docs claim up to 3.
  name: string;
  description: string;
};

// Matches kling-video-creator.ts's MAX_ELEMENTS at the API layer, but
// deliberately tighter here: capped to 2 for the whole Story mode feature
// (not just the outer API limit) since only 2-character stories have
// actually been generated and visually checked this session. Raising this
// to 3 should happen only after a real 3-character test, same
// "don't ship what wasn't verified" rule as everything else in this
// feature.
export const MAX_STORY_CHARACTERS = 2;

const STORYBOARD_BEAT_SCHEMA = {
  type: "object",
  properties: {
    startTime: { type: "string" },
    endTime: { type: "string" },
    action: { type: "string" },
    audioDirection: { type: "string" },
  },
  required: ["startTime", "endTime", "action", "audioDirection"],
  additionalProperties: false,
} as const;

const STORYBOARD_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    moodNote: { type: "string" },
    beats: { type: "array", items: STORYBOARD_BEAT_SCHEMA },
    narrationTextThai: { type: "string" },
  },
  required: ["moodNote", "beats", "narrationTextThai"],
  additionalProperties: false,
} as const;

export type StoryboardBeat = {
  startTime: string;
  endTime: string;
  action: string;
  audioDirection: string;
};

export type StoryboardOutput = {
  moodNote: string;
  beats: StoryboardBeat[];
  narrationTextThai: string;
};

// Shared by generateStoryboard (as planning context for the LLM) and
// buildStoryPrompt (as part of the actual Kling prompt) -- these must
// stay identical. A prior version only sent this to the planning LLM and
// not to Kling itself, so Kling never learned what @Element1 actually
// was (species, appearance, etc) and silently fell back to generating a
// generic person -- confirmed live, 2026-08-16, via a real end-to-end
// test showing zero resemblance to the reference character despite a
// successful task_status.
function formatElementDefinitions(characters: StoryCharacter[]): string {
  return characters
    .map(
      (character, index) =>
        `@Element${index + 1} = "${character.name}": ${character.description}`,
    )
    .join("\n");
}

function parseString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Story Creator response field ${field} was invalid`);
  }

  return value.trim();
}

function parseStoryboard(raw: string): StoryboardOutput {
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Story Creator did not return valid JSON");
  }

  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Story Creator response was not an object");
  }

  const candidate = parsed as Record<string, unknown>;

  if (!Array.isArray(candidate.beats) || candidate.beats.length === 0) {
    throw new Error("Story Creator response field beats was invalid");
  }

  const beats = candidate.beats.map((rawBeat, index): StoryboardBeat => {
    if (typeof rawBeat !== "object" || rawBeat === null) {
      throw new Error(`Story Creator beats[${index}] was invalid`);
    }

    const beat = rawBeat as Record<string, unknown>;

    return {
      startTime: parseString(beat.startTime, `beats[${index}].startTime`),
      endTime: parseString(beat.endTime, `beats[${index}].endTime`),
      action: parseString(beat.action, `beats[${index}].action`),
      audioDirection: parseString(
        beat.audioDirection,
        `beats[${index}].audioDirection`,
      ),
    };
  });

  return {
    moodNote: parseString(candidate.moodNote, "moodNote"),
    beats,
    narrationTextThai: parseString(
      candidate.narrationTextThai,
      "narrationTextThai",
    ),
  };
}

export type GenerateStoryboardInput = {
  tenantId: number;
  storyPrompt: string;
  characters: StoryCharacter[];
  durationSeconds: number;
  previousStoryboard?: StoryboardOutput | null;
  revisionFeedback?: string | null;
};

/**
 * Structured, timestamped storyboard generation for Story mode -- unlike
 * the single-subject video path's generateVideoStoryboard (free-form Thai
 * text), this returns real structured beats so the review UI can render
 * them legibly and the Kling prompt can be assembled deterministically
 * (see buildStoryPrompt below) rather than hoping an LLM formats
 * "0:00-0:02 ..." text correctly on its own -- confirmed live 2026-08-16
 * that hand-formatted timestamped prompts work well with Kling's Smart
 * Storyboard, this generates that same shape as structured data instead
 * of free text.
 *
 * The no-readable-text rule is a hard instruction here, not something a
 * seller has to know to ask for -- gibberish signage/banner text was a
 * real, repeatedly-confirmed AI-video failure mode in testing (see the
 * finish-line-banner fix, 2026-08-16/17).
 */
export async function generateStoryboard(
  input: GenerateStoryboardInput,
): Promise<StoryboardOutput> {
  const isRevision = Boolean(
    input.previousStoryboard && input.revisionFeedback,
  );

  const characterList = formatElementDefinitions(input.characters);

  const completion = await routeChatCompletion({
    tenantId: input.tenantId,
    departmentKey: "krobstudio",
    employeeKey: "krobstudio_story_plan",
    model: STORYBOARD_MODEL,
    temperature: 0.6,
    responseFormat: {
      type: "json_schema",
      jsonSchema: {
        name: "story_creator_output",
        strict: true,
        schema: STORYBOARD_RESPONSE_SCHEMA,
      },
    },
    messages: [
      {
        role: "system",
        content: [
          "คุณคือ Story Creator ของ KrobStudio -- วางแผน storyboard วิดีโอสั้นหลายตัวละครสำหรับโซเชียลมีเดีย",
          `แบ่งเป็นช็อตแบบมีเวลากำกับ (startTime/endTime รูปแบบ \"0:00\", \"0:02\" เป็นวินาที) รวมความยาวทั้งหมดต้องเท่ากับ ${input.durationSeconds} วินาทีพอดี`,
          "แต่ละช็อต (beat) ต้องมี action (คำอธิบายภาพเป็นภาษาอังกฤษ ใช้ @Element1/@Element2 อ้างอิงตัวละครตามที่กำหนดด้านล่าง ไม่ใช่ชื่อตัวละครตรงๆ) และ audioDirection (เสียงประกอบ/ดนตรีของช็อตนั้น เป็นภาษาอังกฤษ)",
          "",
          "กฎสำคัญที่ต้องทำตามเสมอ ไม่มีข้อยกเว้น:",
          "- ห้ามอธิบายป้าย ข้อความ ตัวอักษร หรือสิ่งที่ต้องมีการเขียนคำใดๆ ปรากฏในภาพเด็ดขาด (เช่น ป้าย FINISH, ป้ายชื่อ, ข้อความบนกำแพง) -- โมเดลสร้างวิดีโอ render ตัวอักษรออกมาไม่ถูกต้อง ให้สื่อความหมายด้วยภาพแทน เช่น เส้นชัยใช้ริบบิ้นหรือธงลายตาราง ไม่ใช่ป้ายข้อความ",
          "- ห้ามแต่งรายละเอียดสินค้า ราคา หรือคุณสมบัติที่ไม่มีในคำอธิบาย",
          "- ทุก action ต้องอ้างอิงตัวละครด้วย @Element1/@Element2 เท่านั้น (ไม่ใช้ชื่อตัวละครตรงๆ ในข้อความ action)",
          "- moodNote เป็นบรรยากาศ/อารมณ์โดยรวม 1 ประโยคสั้นๆ ภาษาไทย",
          "- narrationTextThai เป็นบทบรรยาย/เสียงพากย์ภาษาไทยสั้นกระชับ 1 ย่อหน้า สรุปเรื่องราวทั้งหมดให้ฟังเข้าใจได้โดยไม่ต้องดูภาพ เหมาะจะพากย์ทับคลิปความยาวเท่ากับวิดีโอ",
          ...(isRevision
            ? [
                "",
                "นี่คือการแก้ไข storyboard เดิมตามคำแนะนำของเจ้าของร้าน -- แก้เฉพาะจุดที่ขอ คงโครงสร้างที่เหลือไว้ตามเดิมถ้าเป็นไปได้ และยังต้องทำตามกฎสำคัญด้านบนทุกข้อเหมือนเดิม",
              ]
            : []),
        ].join("\n"),
      },
      {
        role: "user",
        content: isRevision
          ? [
              `เรื่องราวที่ต้องการ: ${input.storyPrompt}`,
              "",
              "ตัวละคร:",
              characterList,
              "",
              "Storyboard เดิม:",
              JSON.stringify(input.previousStoryboard, null, 2),
              "",
              "คำแนะนำแก้ไขจากเจ้าของร้าน:",
              input.revisionFeedback,
            ].join("\n")
          : [
              `เรื่องราวที่ต้องการ: ${input.storyPrompt}`,
              "",
              "ตัวละคร:",
              characterList,
            ].join("\n"),
      },
    ],
  });

  const rawContent = completion.content?.trim();

  if (!rawContent) {
    throw new Error("Story Creator did not return a response");
  }

  return parseStoryboard(rawContent);
}

// Hard-coded, not LLM-decided -- belt-and-suspenders alongside the
// system-prompt rule above. Confirmed live (2026-08-17) this combination
// (explicit prompt rewrite + this negative_prompt) fully eliminated the
// gibberish-banner failure mode that a plain "finish line" description
// produced on its own.
const STORY_NEGATIVE_PROMPT =
  "blurry, distorted, inconsistent character design, text, writing, signage, banner, letters, words, subtitles, captions";

/**
 * Assembles the storyboard's beats into the exact timestamped prompt
 * shape confirmed live to work well with Kling's Smart Storyboard
 * (explicit "0:00-0:02 <action>, <audio>." per beat, not a single
 * free-flowing paragraph) -- deterministic string join, not another LLM
 * call, so the beats the seller reviewed and approved are exactly what
 * gets sent, word for word. Leads with the same @Element definitions the
 * planning LLM was given (see formatElementDefinitions) -- Kling's own
 * Elements/frontal_image_url mechanism is a soft reference, not a hard
 * identity lock, so the text description is what actually tells it
 * @Element1 is e.g. "a fox mascot" rather than defaulting to a generic
 * person.
 */
export function buildStoryPrompt(
  storyboard: StoryboardOutput,
  characters: StoryCharacter[],
): string {
  const characterList = formatElementDefinitions(characters);

  const beats = storyboard.beats
    .map(
      (beat) =>
        `${beat.startTime}-${beat.endTime} ${beat.action}, ${beat.audioDirection}.`,
    )
    .join(" ");

  return `${characterList}\n\n${beats}`;
}

export function getStoryNegativePrompt(): string {
  return STORY_NEGATIVE_PROMPT;
}

export type GenerateCharacterSheetInput = {
  tenantId: number;
  name: string;
  description: string;
};

export type GenerateCharacterSheetResult = {
  url: string;
};

/**
 * Generates a multi-pose/multi-expression turnaround sheet for one
 * character (gpt-image-2) -- the format that tested meaningfully better
 * as Kling's Elements input than a single-portrait reference (see this
 * project's exploratory testing, 2026-08-16/17: a single portrait
 * produced a generic style match, this format produced correctly-posed
 * actions the model had never been shown before, like a sleeping pose).
 * Called once at character-creation time (see the characters route), not
 * per story generation -- the resulting URL is persisted and reused for
 * every future story that includes this character.
 */
export async function generateCharacterSheet(
  input: GenerateCharacterSheetInput,
): Promise<GenerateCharacterSheetResult> {
  const client = getOpenAIClient();

  const prompt = [
    "Character reference sheet / turnaround sheet for a 3D animated storybook character:",
    input.description,
    "One single organized reference sheet image containing: a full-body front view, plus 3-4 additional turnaround angles (side view, back view, 3/4 views), plus 4-5 small facial expression close-up panels showing a range of emotions fitting this character's personality, plus 4-5 small full-body pose panels showing a range of actions/poses this character would realistically be shown doing in a short story (including at least one calm/resting pose, not only active ones).",
    "3D animated storybook character rendering style, clean plain white background, clearly separated grid layout with labeled sections for turnaround/expressions/poses, consistent character design across every panel.",
  ].join(" ");

  // Same "high" quality / explicit timeout convention as
  // image-creator.ts's generateImageAssetFile -- a character sheet is a
  // denser, multi-panel image than a normal product photo, so if
  // anything it needs the same generous timeout, not a shorter one.
  const response = await client.images.generate(
    {
      model: CHARACTER_SHEET_MODEL,
      prompt,
      size: "1536x1024",
      quality: "high",
      n: 1,
    },
    { maxRetries: 1, timeout: 240000 },
  );

  const base64 = response.data?.[0]?.b64_json;

  if (!base64) {
    throw new Error("Character sheet generation did not return image data");
  }

  const saved = await saveMediaFile({
    subdirectory: `krobstudio/${input.tenantId}/characters`,
    filename: `${input.name.replace(/[^a-zA-Z0-9ก-๙]/g, "-") || "character"}-sheet.png`,
    data: Buffer.from(base64, "base64"),
  });

  return { url: saved.url };
}
