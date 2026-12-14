"use client";

// Form sections for the agency site's optional content.js fields added
// 2026-12-11 (docs/website-editable-fields.json): texts, stats, results,
// process, serviceGroups, showreel -- plus the Phase 1 fields added
// 2026-12-14: why, about, team, testimonials, faq, tracking. Every one of
// them is optional on the
// site -- an empty value means "use the built-in default" -- so the draft
// <-> payload conversion below drops empty values/sections on save rather
// than writing placeholders into content.js.
import {
  AddButton,
  MediaThumb,
  MediaUploadButton,
  MoveButtons,
  RemoveButton,
  SectionCard,
  TextAreaField,
  TextField,
  moveItem,
  removeAt,
  updateAt,
} from "@/components/dashboard/WebsiteFormPrimitives";
import type {
  AboutContent,
  FaqItem,
  TeamMember,
  Testimonial,
  TrackingIds,
  WhyItem,
  ProcessStep,
  ResultCase,
  ServiceGroup,
  Showreel,
  StatItem,
  StudioContent,
} from "@/lib/website-content";
import {
  ABOUT_LIMITS,
  FAQ_LIMITS,
  FAQ_MAX_ITEMS,
  SITE_TEXT_FIELD_BY_KEY,
  TEAM_LIMITS,
  TEAM_MAX_ITEMS,
  TESTIMONIAL_LIMITS,
  TESTIMONIALS_MAX_ITEMS,
  TRACKING_FIELDS,
  type TrackingField,
  WHY_LIMITS,
  WHY_MAX_ITEMS,
  DEFAULT_PROCESS_TITLES,
  DEFAULT_SERVICE_GROUP_LABELS,
  LEGACY_RESULT_CASES,
  PROCESS_LIMITS,
  PROCESS_MAX_ITEMS,
  PROCESS_MIN_ITEMS,
  RESULT_TEXT_LIMITS,
  RESULTS_MAX_ITEMS,
  SERVICE_GROUP_LIMITS,
  SERVICE_GROUPS_MAX_ITEMS,
  SITE_TEXT_FIELDS,
  STAT_AUTO_LABELS,
  STAT_LIMITS,
  STATS_MAX_ITEMS,
  type SiteTextField,
} from "@/lib/website-editable-fields";

// ---- Draft model ----------------------------------------------------------

export type ExtraFieldsDraft = {
  texts: Record<string, string>;
  stats: StatItem[]; // always exactly STATS_MAX_ITEMS slots in the form
  results: ResultCase[];
  process: ProcessStep[];
  serviceGroups: ServiceGroup[];
  showreel: Showreel;
  why: WhyItem[];
  about: AboutContent;
  team: TeamMember[];
  testimonials: Testimonial[];
  faq: FaqItem[];
  tracking: Required<TrackingIds>;
  // Any studio key this admin form doesn't know about (e.g. added to
  // content.js by hand or by a newer site.js) -- carried through save
  // untouched so the form never silently deletes it.
  unknown: Record<string, unknown>;
};

const KNOWN_STUDIO_KEYS = new Set<string>([
  "brand",
  "email",
  "heroImage",
  "headline",
  "intro",
  "reels",
  "projects",
  "services",
  "customers",
  "contactPhone",
  "contactLine",
  "contactFacebook",
  "contactTikTok",
  "contactMap",
  "contactAddress",
  "contactInstagram",
  "texts",
  "stats",
  "results",
  "process",
  "serviceGroups",
  "showreel",
  "why",
  "about",
  "team",
  "testimonials",
  "faq",
  "tracking",
]);

const asString = (value: unknown) => (typeof value === "string" ? value : "");

function emptyResultCase(): ResultCase {
  return {
    label: "",
    highlight: "",
    highlightLabel: "",
    beforeTitle: "",
    beforeValue: "",
    beforeNote: "",
    afterTitle: "",
    afterValue: "",
    afterNote: "",
    beforeBar: 0,
    summary: "",
    proofImage: "",
  };
}

export function draftFromStudio(studio: StudioContent): ExtraFieldsDraft {
  const unknown: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(studio)) {
    if (!KNOWN_STUDIO_KEYS.has(key)) {
      unknown[key] = value;
    }
  }

  const stats = Array.from({ length: STATS_MAX_ITEMS }, (_, index) => ({
    value: asString(studio.stats?.[index]?.value),
    label: asString(studio.stats?.[index]?.label),
  }));

  return {
    texts: { ...(studio.texts ?? {}) },
    stats,
    results: (studio.results ?? []).map((item) => ({
      ...emptyResultCase(),
      ...item,
      beforeBar: typeof item.beforeBar === "number" ? item.beforeBar : 0,
    })),
    process: (studio.process ?? []).map((step) => ({
      title: asString(step.title),
      detail: asString(step.detail),
    })),
    serviceGroups: (studio.serviceGroups ?? []).map((group) => ({
      label: asString(group.label),
      keywords: asString(group.keywords),
    })),
    showreel: {
      video: asString(studio.showreel?.video),
      poster: asString(studio.showreel?.poster),
    },
    why: (studio.why ?? []).map((item) => ({
      title: asString(item.title),
      detail: asString(item.detail),
    })),
    about: {
      text: asString(studio.about?.text),
      image: asString(studio.about?.image),
      imageAlt: asString(studio.about?.imageAlt),
    },
    team: (studio.team ?? []).map((member) => ({
      name: asString(member.name),
      role: asString(member.role),
      photo: asString(member.photo),
    })),
    testimonials: (studio.testimonials ?? []).map((item) => ({
      quote: asString(item.quote),
      name: asString(item.name),
      role: asString(item.role),
      company: asString(item.company),
      photo: asString(item.photo),
    })),
    faq: (studio.faq ?? []).map((item) => ({
      question: asString(item.question),
      answer: asString(item.answer),
    })),
    tracking: {
      ga4: asString(studio.tracking?.ga4),
      metaPixel: asString(studio.tracking?.metaPixel),
      lineTag: asString(studio.tracking?.lineTag),
    },
    unknown,
  };
}

// Only non-empty values/sections are written: an absent field and an empty
// one mean the same thing to the site (use the default), and leaving them
// out keeps a save with nothing filled in byte-for-byte free of new keys.
export function extraFieldsToPayload(
  draft: ExtraFieldsDraft,
): Record<string, unknown> {
  const payload: Record<string, unknown> = { ...draft.unknown };

  // Only keys the current manifest knows: a key the site no longer reads
  // (e.g. hero.ctaWork, dropped in Phase 1) would otherwise make the server
  // reject the whole save.
  const texts = Object.fromEntries(
    Object.entries(draft.texts).filter(
      ([key, value]) => SITE_TEXT_FIELD_BY_KEY.has(key) && value.trim() !== "",
    ),
  );
  if (Object.keys(texts).length > 0) {
    payload.texts = texts;
  }

  if (draft.stats.some((stat) => stat.value.trim() || stat.label.trim())) {
    payload.stats = draft.stats;
  }

  if (draft.results.length > 0) {
    payload.results = draft.results;
  }

  if (draft.process.length > 0) {
    payload.process = draft.process;
  }

  if (draft.serviceGroups.length > 0) {
    payload.serviceGroups = draft.serviceGroups;
  }

  if (draft.showreel.video || draft.showreel.poster) {
    payload.showreel = draft.showreel;
  }

  if (draft.why.length > 0) {
    payload.why = draft.why;
  }

  if (draft.about.text.trim() || draft.about.image || draft.about.imageAlt.trim()) {
    payload.about = draft.about;
  }

  if (draft.team.length > 0) {
    payload.team = draft.team;
  }

  if (draft.testimonials.length > 0) {
    payload.testimonials = draft.testimonials;
  }

  if (draft.faq.length > 0) {
    payload.faq = draft.faq;
  }

  const tracking = Object.fromEntries(
    Object.entries(draft.tracking).filter(([, value]) => value !== ""),
  );
  if (Object.keys(tracking).length > 0) {
    payload.tracking = tracking;
  }

  return payload;
}

type SectionProps = {
  draft: ExtraFieldsDraft;
  onChange: (patch: Partial<ExtraFieldsDraft>) => void;
};

function CountNote({
  count,
  min,
  max,
  emptyMeaning,
}: {
  count: number;
  min: number;
  max: number;
  emptyMeaning: string;
}) {
  if (count === 0) {
    return (
      <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
        ยังไม่มีรายการ — {emptyMeaning}
      </p>
    );
  }

  if (count < min) {
    return (
      <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
        ต้องมีอย่างน้อย {min} รายการ (ตอนนี้ {count}) หรือลบออกให้หมดเพื่อใช้ค่าเดิม
      </p>
    );
  }

  return (
    <p className="text-xs text-slate-500">
      {count} / {max} รายการ
    </p>
  );
}

function ItemHeader({
  title,
  index,
  count,
  onMove,
  onRemove,
}: {
  title: string;
  index: number;
  count: number;
  onMove: (from: number, to: number) => void;
  onRemove: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-bold text-slate-900">{title}</p>
      <div className="flex items-center gap-2">
        <MoveButtons index={index} count={count} onMove={onMove} />
        <RemoveButton onClick={onRemove} />
      </div>
    </div>
  );
}

// ---- Showreel -------------------------------------------------------------

export function ShowreelSection({
  draft,
  onChange,
  onUploadError,
}: SectionProps & { onUploadError: (message: string) => void }) {
  const { video, poster } = draft.showreel;

  return (
    <SectionCard
      id="section-showreel"
      title="Showreel"
      description="วิดีโอวนเล่นในส่วนหน้าแรก ถ้าไม่อัปโหลด เว็บใช้วิดีโอ showreel เดิม · ภาพปกสร้างอัตโนมัติจากวิดีโอที่อัปโหลด"
    >
      <div className="flex flex-wrap items-start gap-4">
        <div>
          <p className="text-xs font-semibold text-slate-600">วิดีโอ</p>
          <div className="mt-1 flex items-center gap-2">
            <MediaThumb path={video} kind="video" />
            <MediaUploadButton
              kind="video"
              label={video ? "เปลี่ยนวิดีโอ" : "อัปโหลดวิดีโอ (.mp4)"}
              accept="video/mp4"
              onUploaded={(result) =>
                onChange({
                  // A new video always takes its own auto-generated poster:
                  // keeping the previous video's poster would show a frame
                  // from the wrong clip before playback starts.
                  showreel: { video: result.url, poster: result.poster ?? "" },
                })
              }
              onError={onUploadError}
            />
          </div>
        </div>
        <div>
          <p className="text-xs font-semibold text-slate-600">ภาพปก (อัตโนมัติ)</p>
          <div className="mt-1">
            <MediaThumb path={poster} kind="image" />
          </div>
        </div>
      </div>
      {video && !poster ? (
        <p className="text-xs text-amber-700">
          สร้างภาพปกจากวิดีโอนี้ไม่สำเร็จ วิดีโอยังใช้ได้ แต่จะไม่มีภาพปกระหว่างโหลด
        </p>
      ) : null}
      {video || poster ? (
        <RemoveButton
          label="ลบ (กลับไปใช้วิดีโอเดิม)"
          onClick={() => onChange({ showreel: { video: "", poster: "" } })}
        />
      ) : null}
    </SectionCard>
  );
}

// ---- Stats ----------------------------------------------------------------

export function StatsSection({
  draft,
  onChange,
  autoValues,
}: SectionProps & { autoValues: string[] }) {
  return (
    <SectionCard
      id="section-stats"
      title="ตัวเลขเด่น"
      description="แถบตัวเลข 4 ช่องใต้หน้าแรก · เว้นว่างไว้ = เว็บนับให้อัตโนมัติจากข้อมูลในฟอร์มนี้ (ค่าในช่องสีเทาคือค่าที่นับได้ตอนนี้) · ต้องกรอกทั้งตัวเลขและคำอธิบาย ช่องนั้นถึงจะแทนค่าอัตโนมัติ"
    >
      <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2">
        {draft.stats.map((stat, index) => {
          const partial =
            Boolean(stat.value.trim()) !== Boolean(stat.label.trim());

          return (
            <div
              key={index}
              className="rounded-xl border border-slate-200 p-3"
            >
              <p className="text-xs font-bold text-slate-700">
                ช่องที่ {index + 1}
              </p>
              <div className="mt-2 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-2">
                <TextField
                  label="ตัวเลข"
                  value={stat.value}
                  maxLength={STAT_LIMITS.value}
                  placeholder={autoValues[index]}
                  onChange={(value) =>
                    onChange({ stats: updateAt(draft.stats, index, { value }) })
                  }
                />
                <TextField
                  label="คำอธิบาย"
                  value={stat.label}
                  maxLength={STAT_LIMITS.label}
                  placeholder={STAT_AUTO_LABELS[index]}
                  onChange={(label) =>
                    onChange({ stats: updateAt(draft.stats, index, { label }) })
                  }
                />
              </div>
              {partial ? (
                <p className="mt-2 text-[11px] font-semibold text-amber-700">
                  กรอกไม่ครบ 2 ช่อง — เว็บจะยังใช้ค่าอัตโนมัติ
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </SectionCard>
  );
}

// ---- Results --------------------------------------------------------------

export function ResultsSection({
  draft,
  onChange,
  onUploadError,
}: SectionProps & { onUploadError: (message: string) => void }) {
  const { results } = draft;
  const setResults = (next: ResultCase[]) => onChange({ results: next });

  function field(
    index: number,
    name: keyof typeof RESULT_TEXT_LIMITS,
    label: string,
    options: { required?: boolean; placeholder?: string } = {},
  ) {
    return (
      <TextField
        label={label}
        value={results[index][name]}
        maxLength={RESULT_TEXT_LIMITS[name]}
        required={options.required}
        placeholder={options.placeholder}
        onChange={(value) =>
          setResults(updateAt(results, index, { [name]: value }))
        }
      />
    );
  }

  return (
    <SectionCard
      id="section-results"
      title="เคสผลลัพธ์"
      description="การ์ดเปรียบเทียบยอดขายก่อน/หลัง · ถ้าไม่มีเคสในรายการ เว็บแสดง 2 เคสเดิมที่อยู่บนเว็บตอนนี้"
    >
      <CountNote
        count={results.length}
        min={0}
        max={RESULTS_MAX_ITEMS}
        emptyMeaning="เว็บแสดง 2 เคสเดิม กด “เพิ่มเคส” เพื่อดึง 2 เคสเดิมมาแก้ไขต่อ"
      />

      {results.map((result, index) => (
        <div key={index} className="rounded-xl border border-slate-200 p-3 sm:p-4">
          <ItemHeader
            title={`เคสที่ ${index + 1}`}
            index={index}
            count={results.length}
            onMove={(from, to) => setResults(moveItem(results, from, to))}
            onRemove={() => setResults(removeAt(results, index))}
          />

          <div className="mt-3 grid grid-cols-1 gap-3 @2xl:grid-cols-3">
            {field(index, "label", "ป้ายเคส", { placeholder: "เช่น เคสลูกค้า 1" })}
            {field(index, "highlight", "ตัวเลขเด่น", { required: true, placeholder: "เช่น 3.8 เท่า" })}
            {field(index, "highlightLabel", "คำอธิบายตัวเลขเด่น", { placeholder: "เช่น ยอดขายเฉลี่ยต่อเดือน" })}
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 @xl:grid-cols-2">
            <div className="space-y-2 rounded-lg bg-slate-50 p-3">
              <p className="text-xs font-bold text-slate-700">ก่อน</p>
              {field(index, "beforeTitle", "หัวข้อ", { placeholder: "เช่น ก่อน · ปี 2025 ทั้งปี" })}
              {field(index, "beforeValue", "ยอด")}
              {field(index, "beforeNote", "รายละเอียด")}
            </div>
            <div className="space-y-2 rounded-lg bg-emerald-50/60 p-3">
              <p className="text-xs font-bold text-slate-700">หลัง</p>
              {field(index, "afterTitle", "หัวข้อ", { placeholder: "เช่น หลัง · ม.ค.–พ.ค. 2026" })}
              {field(index, "afterValue", "ยอด")}
              {field(index, "afterNote", "รายละเอียด")}
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 @lg:grid-cols-[12rem_minmax(0,1fr)]">
            <TextField
              label="ความยาวแถบ “ก่อน” (0–100)"
              type="number"
              value={String(result.beforeBar)}
              hint="เทียบกับแถบ “หลัง” = 100 · 0 = ไม่แสดงแถบ"
              onChange={(value) => {
                const parsed = Number(value);
                setResults(
                  updateAt(results, index, {
                    beforeBar: Number.isFinite(parsed)
                      ? Math.max(0, Math.min(100, Math.round(parsed)))
                      : 0,
                  }),
                );
              }}
            />
            <TextAreaField
              label="สรุปใต้การ์ด"
              value={result.summary}
              maxLength={RESULT_TEXT_LIMITS.summary}
              rows={2}
              onChange={(value) =>
                setResults(updateAt(results, index, { summary: value }))
              }
            />
          </div>

          <div className="mt-3">
            <p className="text-xs font-semibold text-slate-600">
              ภาพหน้าจอหลักฐาน (ไม่ใส่ = ไม่มีปุ่ม “ดูภาพหน้าจอจริง”)
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <MediaThumb path={result.proofImage} kind="image" />
              <MediaUploadButton
                kind="image"
                label={result.proofImage ? "เปลี่ยนภาพ" : "อัปโหลดภาพ"}
                accept="image/png,image/jpeg,image/webp"
                onUploaded={(upload) =>
                  setResults(updateAt(results, index, { proofImage: upload.url }))
                }
                onError={onUploadError}
              />
              {result.proofImage ? (
                <RemoveButton
                  label="เอาภาพออก"
                  onClick={() =>
                    setResults(updateAt(results, index, { proofImage: "" }))
                  }
                />
              ) : null}
            </div>
          </div>
        </div>
      ))}

      <AddButton
        disabled={results.length >= RESULTS_MAX_ITEMS}
        onClick={() =>
          setResults(
            results.length === 0
              ? LEGACY_RESULT_CASES.map((item) => ({ ...item }))
              : [...results, emptyResultCase()],
          )
        }
      >
        {results.length === 0
          ? "+ เพิ่มเคส (เริ่มจาก 2 เคสเดิมบนเว็บ)"
          : results.length >= RESULTS_MAX_ITEMS
            ? `ครบ ${RESULTS_MAX_ITEMS} เคสแล้ว`
            : "+ เพิ่มเคส"}
      </AddButton>
    </SectionCard>
  );
}

// ---- Process --------------------------------------------------------------

export function ProcessSection({ draft, onChange }: SectionProps) {
  const steps = draft.process;
  const setSteps = (next: ProcessStep[]) => onChange({ process: next });

  return (
    <SectionCard
      id="section-process"
      title="ขั้นตอนการทำงาน"
      description={`ส่วน “ทำงานกับเราอย่างไร” · ใส่ได้ ${PROCESS_MIN_ITEMS}–${PROCESS_MAX_ITEMS} ขั้น · ถ้าไม่มีรายการ เว็บใช้ 4 ขั้นเดิม: ${DEFAULT_PROCESS_TITLES.join(" → ")}`}
    >
      <CountNote
        count={steps.length}
        min={PROCESS_MIN_ITEMS}
        max={PROCESS_MAX_ITEMS}
        emptyMeaning="เว็บใช้ 4 ขั้นเดิม"
      />

      {steps.map((step, index) => (
        <div key={index} className="rounded-xl border border-slate-200 p-3 sm:p-4">
          <ItemHeader
            title={`ขั้นที่ ${index + 1}`}
            index={index}
            count={steps.length}
            onMove={(from, to) => setSteps(moveItem(steps, from, to))}
            onRemove={() => setSteps(removeAt(steps, index))}
          />
          <div className="mt-3 grid grid-cols-1 gap-3 @lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <TextField
              label="ชื่อขั้น"
              required
              value={step.title}
              maxLength={PROCESS_LIMITS.title}
              onChange={(value) =>
                setSteps(updateAt(steps, index, { title: value }))
              }
            />
            <TextField
              label="รายละเอียด"
              value={step.detail}
              maxLength={PROCESS_LIMITS.detail}
              onChange={(value) =>
                setSteps(updateAt(steps, index, { detail: value }))
              }
            />
          </div>
        </div>
      ))}

      <AddButton
        disabled={steps.length >= PROCESS_MAX_ITEMS}
        onClick={() => setSteps([...steps, { title: "", detail: "" }])}
      >
        {steps.length >= PROCESS_MAX_ITEMS
          ? `ครบ ${PROCESS_MAX_ITEMS} ขั้นแล้ว`
          : "+ เพิ่มขั้น"}
      </AddButton>
    </SectionCard>
  );
}

// ---- Service groups -------------------------------------------------------

export function ServiceGroupsSection({ draft, onChange }: SectionProps) {
  const groups = draft.serviceGroups;
  const setGroups = (next: ServiceGroup[]) => onChange({ serviceGroups: next });

  return (
    <SectionCard
      id="section-service-groups"
      title="กลุ่มบริการ"
      description={`ใช้เป็นปุ่มกรองในส่วนบริการ และตัวเลือก “บริการที่สนใจ” ในฟอร์มติดต่อ · บริการจะเข้ากลุ่มไหน ดูจากคำค้นที่ตรงกับหมวด (category) หรือชื่อบริการ · ถ้าไม่มีรายการ เว็บใช้ 4 กลุ่มเดิม: ${DEFAULT_SERVICE_GROUP_LABELS.join(", ")}`}
    >
      <CountNote
        count={groups.length}
        min={1}
        max={SERVICE_GROUPS_MAX_ITEMS}
        emptyMeaning="เว็บใช้ 4 กลุ่มเดิม"
      />

      {groups.map((group, index) => (
        <div key={index} className="rounded-xl border border-slate-200 p-3 sm:p-4">
          <ItemHeader
            title={`กลุ่มที่ ${index + 1}`}
            index={index}
            count={groups.length}
            onMove={(from, to) => setGroups(moveItem(groups, from, to))}
            onRemove={() => setGroups(removeAt(groups, index))}
          />
          <div className="mt-3 grid grid-cols-1 gap-3 @lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <TextField
              label="ชื่อกลุ่ม"
              required
              value={group.label}
              maxLength={SERVICE_GROUP_LIMITS.label}
              onChange={(value) =>
                setGroups(updateAt(groups, index, { label: value }))
              }
            />
            <TextAreaField
              label="คำค้น (คั่นด้วย , )"
              value={group.keywords}
              maxLength={SERVICE_GROUP_LIMITS.keywords}
              rows={2}
              placeholder="เช่น กลยุทธ์, ปรึกษา, อบรม, strategy"
              onChange={(value) =>
                setGroups(updateAt(groups, index, { keywords: value }))
              }
            />
          </div>
        </div>
      ))}

      <AddButton
        disabled={groups.length >= SERVICE_GROUPS_MAX_ITEMS}
        onClick={() => setGroups([...groups, { label: "", keywords: "" }])}
      >
        {groups.length >= SERVICE_GROUPS_MAX_ITEMS
          ? `ครบ ${SERVICE_GROUPS_MAX_ITEMS} กลุ่มแล้ว`
          : "+ เพิ่มกลุ่ม"}
      </AddButton>
    </SectionCard>
  );
}

// ---- Texts ----------------------------------------------------------------

// Grouped by the manifest's own label prefix ("เมนูบน: ...", "ฟอร์ม: ...")
// so related keys sit together; order within a group follows the manifest.
function groupTextFields(fields: readonly SiteTextField[]) {
  const groups = new Map<string, SiteTextField[]>();

  for (const field of fields) {
    const [prefix] = field.label.split(":");
    const name = field.label.includes(":") ? prefix.trim() : "อื่น ๆ";
    groups.set(name, [...(groups.get(name) ?? []), field]);
  }

  return [...groups.entries()];
}

const TEXT_FIELD_GROUPS = groupTextFields(SITE_TEXT_FIELDS);

function shortLabel(label: string) {
  const index = label.indexOf(":");
  return index === -1 ? label : label.slice(index + 1).trim();
}

export function TextsSection({ draft, onChange }: SectionProps) {
  const filledCount = SITE_TEXT_FIELDS.filter(
    (field) => (draft.texts[field.key] ?? "").trim() !== "",
  ).length;

  return (
    <SectionCard
      id="section-texts"
      title="ข้อความบนเว็บ"
      description={
        <>
          หัวข้อ ปุ่ม และป้ายต่าง ๆ บนเว็บ · <b>ช่องว่าง = ใช้ข้อความเดิม</b>{" "}
          (ข้อความสีเทาในช่อง) · แก้แล้ว {filledCount} / {SITE_TEXT_FIELDS.length} ช่อง
        </>
      }
    >
      {TEXT_FIELD_GROUPS.map(([groupName, fields]) => (
        <fieldset
          key={groupName}
          className="rounded-xl border border-slate-200 p-3 sm:p-4"
        >
          <legend className="px-1 text-sm font-bold text-slate-900">
            {groupName}
          </legend>
          <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2">
            {fields.map((field) => {
              const value = draft.texts[field.key] ?? "";
              const setValue = (next: string) =>
                onChange({ texts: { ...draft.texts, [field.key]: next } });

              return field.maxLength > 80 ? (
                <div key={field.key} className="@lg:col-span-2">
                  <TextAreaField
                    label={shortLabel(field.label)}
                    value={value}
                    placeholder={field.default}
                    maxLength={field.maxLength}
                    rows={2}
                    onChange={setValue}
                  />
                </div>
              ) : (
                <TextField
                  key={field.key}
                  label={shortLabel(field.label)}
                  value={value}
                  placeholder={field.default}
                  maxLength={field.maxLength}
                  onChange={setValue}
                />
              );
            })}
          </div>
        </fieldset>
      ))}
    </SectionCard>
  );
}

// ---- Phase 1 sections (manifest 2026-12-14) -------------------------------
// The site keeps each of these sections hidden until it has content, so an
// empty list here means "section not shown", not "use a default".

type UploadSectionProps = SectionProps & {
  onUploadError: (message: string) => void;
};

const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";

function PhotoField({
  label,
  path,
  onChange,
  onUploadError,
}: {
  label: string;
  path: string;
  onChange: (path: string) => void;
  onUploadError: (message: string) => void;
}) {
  return (
    <div>
      <p className="text-xs font-semibold text-slate-600">{label}</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <MediaThumb path={path} kind="image" />
        <MediaUploadButton
          kind="image"
          label={path ? "เปลี่ยนรูป" : "อัปโหลดรูป"}
          accept={IMAGE_ACCEPT}
          onUploaded={(upload) => onChange(upload.url)}
          onError={onUploadError}
        />
        {path ? <RemoveButton label="เอารูปออก" onClick={() => onChange("")} /> : null}
      </div>
    </div>
  );
}

// ---- Why us ---------------------------------------------------------------

export function WhySection({ draft, onChange }: SectionProps) {
  const items = draft.why;
  const setItems = (next: WhyItem[]) => onChange({ why: next });

  return (
    <SectionCard
      id="section-why"
      title="ทำไมต้องเรา"
      description={`ส่วน “ทำไมต้อง KrobTeam” ต่อจากเคสผลลัพธ์ · ใส่ได้ไม่เกิน ${WHY_MAX_ITEMS} ข้อ · หัวข้อของส่วนนี้แก้ได้ใน “ข้อความบนเว็บ”`}
    >
      <CountNote
        count={items.length}
        min={0}
        max={WHY_MAX_ITEMS}
        emptyMeaning="ส่วนนี้ยังซ่อนอยู่บนเว็บ จะแสดงเมื่อมีอย่างน้อย 1 ข้อ"
      />

      {items.map((item, index) => (
        <div key={index} className="rounded-xl border border-slate-200 p-3 sm:p-4">
          <ItemHeader
            title={`ข้อที่ ${index + 1}`}
            index={index}
            count={items.length}
            onMove={(from, to) => setItems(moveItem(items, from, to))}
            onRemove={() => setItems(removeAt(items, index))}
          />
          <div className="mt-3 grid grid-cols-1 gap-3 @lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <TextField
              label="หัวข้อ"
              required
              value={item.title}
              maxLength={WHY_LIMITS.title}
              onChange={(value) => setItems(updateAt(items, index, { title: value }))}
            />
            <TextAreaField
              label="รายละเอียด"
              value={item.detail}
              maxLength={WHY_LIMITS.detail}
              rows={2}
              onChange={(value) => setItems(updateAt(items, index, { detail: value }))}
            />
          </div>
        </div>
      ))}

      <AddButton
        disabled={items.length >= WHY_MAX_ITEMS}
        onClick={() => setItems([...items, { title: "", detail: "" }])}
      >
        {items.length >= WHY_MAX_ITEMS ? `ครบ ${WHY_MAX_ITEMS} ข้อแล้ว` : "+ เพิ่มข้อ"}
      </AddButton>
    </SectionCard>
  );
}

// ---- About & team ---------------------------------------------------------

export function AboutTeamSection({ draft, onChange, onUploadError }: UploadSectionProps) {
  const { about, team } = draft;
  const setAbout = (patch: Partial<AboutContent>) =>
    onChange({ about: { ...about, ...patch } });
  const setTeam = (next: TeamMember[]) => onChange({ team: next });
  const isHidden = !about.text.trim() && team.length === 0;

  return (
    <SectionCard
      id="section-about"
      title="เกี่ยวกับเรา & ทีม"
      description="ส่วนเกี่ยวกับเรา ต่อจากขั้นตอนการทำงาน · หัวข้อของส่วนนี้แก้ได้ใน “ข้อความบนเว็บ”"
    >
      {isHidden ? (
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
          ส่วนนี้ยังซ่อนอยู่บนเว็บ จะแสดงเมื่อมีข้อความเกี่ยวกับเรา หรือมีสมาชิกทีมอย่างน้อย 1 คน
        </p>
      ) : null}

      <TextAreaField
        label="ข้อความเกี่ยวกับเรา"
        value={about.text}
        maxLength={ABOUT_LIMITS.text}
        rows={6}
        hint="เว้นบรรทัดว่าง 1 บรรทัดเพื่อขึ้นย่อหน้าใหม่"
        onChange={(text) => setAbout({ text })}
      />

      <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2">
        <PhotoField
          label="รูปประกอบ (ไม่ใส่ก็ได้)"
          path={about.image}
          onChange={(image) => setAbout({ image })}
          onUploadError={onUploadError}
        />
        <TextField
          label="คำอธิบายรูป (สำหรับผู้พิการทางสายตาและ Google)"
          value={about.imageAlt}
          maxLength={ABOUT_LIMITS.imageAlt}
          placeholder="เช่น ทีมงาน KrobTeam ในออฟฟิศ"
          onChange={(imageAlt) => setAbout({ imageAlt })}
        />
      </div>

      <div className="border-t border-slate-200 pt-4">
        <p className="text-sm font-bold text-slate-900">ทีมงาน</p>
        <div className="mt-2 space-y-3">
          <CountNote
            count={team.length}
            min={0}
            max={TEAM_MAX_ITEMS}
            emptyMeaning="ไม่แสดงการ์ดทีมงาน"
          />

          {team.map((member, index) => (
            <div key={index} className="rounded-xl border border-slate-200 p-3 sm:p-4">
              <ItemHeader
                title={`คนที่ ${index + 1}`}
                index={index}
                count={team.length}
                onMove={(from, to) => setTeam(moveItem(team, from, to))}
                onRemove={() => setTeam(removeAt(team, index))}
              />
              <div className="mt-3 grid grid-cols-1 gap-3 @lg:grid-cols-2">
                <TextField
                  label="ชื่อ"
                  required
                  value={member.name}
                  maxLength={TEAM_LIMITS.name}
                  onChange={(name) => setTeam(updateAt(team, index, { name }))}
                />
                <TextField
                  label="ตำแหน่ง"
                  value={member.role}
                  maxLength={TEAM_LIMITS.role}
                  onChange={(role) => setTeam(updateAt(team, index, { role }))}
                />
              </div>
              <div className="mt-3">
                <PhotoField
                  label="รูป (ไม่ใส่ = แสดงตัวอักษรแรกของชื่อ)"
                  path={member.photo}
                  onChange={(photo) => setTeam(updateAt(team, index, { photo }))}
                  onUploadError={onUploadError}
                />
              </div>
            </div>
          ))}

          <AddButton
            disabled={team.length >= TEAM_MAX_ITEMS}
            onClick={() => setTeam([...team, { name: "", role: "", photo: "" }])}
          >
            {team.length >= TEAM_MAX_ITEMS ? `ครบ ${TEAM_MAX_ITEMS} คนแล้ว` : "+ เพิ่มสมาชิกทีม"}
          </AddButton>
        </div>
      </div>
    </SectionCard>
  );
}

// ---- Testimonials ---------------------------------------------------------

export function TestimonialsSection({ draft, onChange, onUploadError }: UploadSectionProps) {
  const items = draft.testimonials;
  const setItems = (next: Testimonial[]) => onChange({ testimonials: next });

  return (
    <SectionCard
      id="section-testimonials"
      title="รีวิวลูกค้า"
      description={`คำพูดจากลูกค้า ใส่ได้ไม่เกิน ${TESTIMONIALS_MAX_ITEMS} รีวิว · หัวข้อของส่วนนี้แก้ได้ใน “ข้อความบนเว็บ”`}
    >
      <p
        role="note"
        className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900"
      >
        ⚠ ใส่ได้เฉพาะคำพูดจริงของลูกค้าที่ยินยอมให้เผยแพร่
      </p>

      <CountNote
        count={items.length}
        min={0}
        max={TESTIMONIALS_MAX_ITEMS}
        emptyMeaning="ส่วนนี้ยังซ่อนอยู่บนเว็บ จะแสดงเมื่อมีอย่างน้อย 1 รีวิว"
      />

      {items.map((item, index) => (
        <div key={index} className="rounded-xl border border-slate-200 p-3 sm:p-4">
          <ItemHeader
            title={`รีวิวที่ ${index + 1}`}
            index={index}
            count={items.length}
            onMove={(from, to) => setItems(moveItem(items, from, to))}
            onRemove={() => setItems(removeAt(items, index))}
          />
          <div className="mt-3 space-y-3">
            <TextAreaField
              label="คำพูดของลูกค้า (จำเป็น)"
              value={item.quote}
              maxLength={TESTIMONIAL_LIMITS.quote}
              rows={3}
              onChange={(quote) => setItems(updateAt(items, index, { quote }))}
            />
            <div className="grid grid-cols-1 gap-3 @lg:grid-cols-3">
              <TextField
                label="ชื่อ"
                required
                value={item.name}
                maxLength={TESTIMONIAL_LIMITS.name}
                onChange={(name) => setItems(updateAt(items, index, { name }))}
              />
              <TextField
                label="ตำแหน่ง"
                value={item.role}
                maxLength={TESTIMONIAL_LIMITS.role}
                onChange={(role) => setItems(updateAt(items, index, { role }))}
              />
              <TextField
                label="บริษัท/ร้าน"
                value={item.company}
                maxLength={TESTIMONIAL_LIMITS.company}
                onChange={(company) => setItems(updateAt(items, index, { company }))}
              />
            </div>
            <PhotoField
              label="รูปลูกค้า (ไม่ใส่ก็ได้)"
              path={item.photo}
              onChange={(photo) => setItems(updateAt(items, index, { photo }))}
              onUploadError={onUploadError}
            />
          </div>
        </div>
      ))}

      <AddButton
        disabled={items.length >= TESTIMONIALS_MAX_ITEMS}
        onClick={() =>
          setItems([...items, { quote: "", name: "", role: "", company: "", photo: "" }])
        }
      >
        {items.length >= TESTIMONIALS_MAX_ITEMS
          ? `ครบ ${TESTIMONIALS_MAX_ITEMS} รีวิวแล้ว`
          : "+ เพิ่มรีวิว"}
      </AddButton>
    </SectionCard>
  );
}

// ---- FAQ ------------------------------------------------------------------

export function FaqSection({ draft, onChange }: SectionProps) {
  const items = draft.faq;
  const setItems = (next: FaqItem[]) => onChange({ faq: next });

  return (
    <SectionCard
      id="section-faq"
      title="FAQ"
      description={`คำถามที่พบบ่อย ใส่ได้ไม่เกิน ${FAQ_MAX_ITEMS} ข้อ · ต้องกรอกทั้งคำถามและคำตอบ · เว็บส่งข้อมูลนี้ให้ Google แสดงในผลค้นหาให้อัตโนมัติ`}
    >
      <CountNote
        count={items.length}
        min={0}
        max={FAQ_MAX_ITEMS}
        emptyMeaning="ส่วนนี้ยังซ่อนอยู่บนเว็บ จะแสดงเมื่อมีอย่างน้อย 1 ข้อ"
      />

      {items.map((item, index) => (
        <div key={index} className="rounded-xl border border-slate-200 p-3 sm:p-4">
          <ItemHeader
            title={`ข้อที่ ${index + 1}`}
            index={index}
            count={items.length}
            onMove={(from, to) => setItems(moveItem(items, from, to))}
            onRemove={() => setItems(removeAt(items, index))}
          />
          <div className="mt-3 space-y-3">
            <TextField
              label="คำถาม"
              required
              value={item.question}
              maxLength={FAQ_LIMITS.question}
              onChange={(question) => setItems(updateAt(items, index, { question }))}
            />
            <TextAreaField
              label="คำตอบ (จำเป็น)"
              value={item.answer}
              maxLength={FAQ_LIMITS.answer}
              rows={3}
              hint="ขึ้นบรรทัดใหม่ได้"
              onChange={(answer) => setItems(updateAt(items, index, { answer }))}
            />
          </div>
        </div>
      ))}

      <AddButton
        disabled={items.length >= FAQ_MAX_ITEMS}
        onClick={() => setItems([...items, { question: "", answer: "" }])}
      >
        {items.length >= FAQ_MAX_ITEMS ? `ครบ ${FAQ_MAX_ITEMS} ข้อแล้ว` : "+ เพิ่มคำถาม"}
      </AddButton>
    </SectionCard>
  );
}

// ---- Tracking -------------------------------------------------------------

const TRACKING_UI: Record<
  TrackingField,
  { label: string; where: string; normalize: (value: string) => string }
> = {
  ga4: {
    label: "Google Analytics 4 — Measurement ID",
    where:
      "Google Analytics → ผู้ดูแลระบบ (Admin) → สตรีมข้อมูล (Data streams) → เลือกสตรีมของเว็บ → “รหัสการวัด” (ขึ้นต้นด้วย G-)",
    normalize: (value) => value.trim().toUpperCase(),
  },
  metaPixel: {
    label: "Meta Pixel ID",
    where:
      "Meta Events Manager → แหล่งข้อมูล (Data sources) → เลือก Pixel ของเว็บ → เลข ID ใต้ชื่อ Pixel (ตัวเลขล้วน)",
    normalize: (value) => value.replace(/\s+/g, ""),
  },
  lineTag: {
    label: "LINE Tag ID",
    where:
      "LINE Ads Manager → ไลบรารีที่ใช้ร่วมกัน (Shared library) → LINE Tag → “Tag ID” (ตัวเลขและตัวอักษร a-f คั่นด้วย -)",
    normalize: (value) => value.trim().toLowerCase(),
  },
};

export function TrackingSection({ draft, onChange }: SectionProps) {
  const { tracking } = draft;

  return (
    <SectionCard
      id="section-tracking"
      title="การวัดผล (GA4 / Meta Pixel / LINE Tag)"
      description="ใส่ ID เพื่อวัดผลผู้เข้าชมและยอดติดต่อจากโฆษณา · สคริปต์จะโหลดเฉพาะเมื่อผู้เข้าชมกด “ยอมรับ” คุกกี้ (ตาม PDPA) · เว้นว่าง = ไม่โหลด · ID เหล่านี้ไม่ใช่ข้อมูลลับ"
    >
      <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-3">
        {(Object.keys(TRACKING_FIELDS) as TrackingField[]).map((key) => {
          const spec = TRACKING_FIELDS[key];
          const ui = TRACKING_UI[key];
          const value = tracking[key];
          const invalid = value !== "" && !spec.pattern.test(value);

          return (
            <div key={key} className="space-y-1">
              <TextField
                label={ui.label}
                value={value}
                placeholder={spec.example}
                hint={`หาได้ที่: ${ui.where}`}
                onChange={(next) =>
                  onChange({ tracking: { ...tracking, [key]: ui.normalize(next) } })
                }
              />
              {invalid ? (
                <p className="text-xs font-semibold text-red-700">
                  รูปแบบไม่ถูกต้อง: ต้องเป็น {spec.format} เช่น {spec.example}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </SectionCard>
  );
}
