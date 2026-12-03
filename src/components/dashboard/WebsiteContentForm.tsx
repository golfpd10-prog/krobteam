"use client";

import { useCallback, useState } from "react";

import ConfirmDialog from "@/components/studio/ConfirmDialog";
import {
  customerNamesToRows,
  customerRowsToFields,
  type CustomerRow,
} from "@/lib/website-customers";
import type {
  BackupInfo,
  Brand,
  Project,
  Reel,
  Service,
  StudioContent,
} from "@/lib/website-content";

type UploadKind = "image" | "logo" | "video";

type UploadResult = {
  url: string;
  poster?: string;
};

type CustomerGroupDraft = {
  title: string;
  column: number | null;
  rows: CustomerRow[];
};

type SaveState = "idle" | "saving" | "success" | "error" | "conflict";

function updateAt<T>(list: T[], index: number, patch: Partial<T>): T[] {
  return list.map((item, i) => (i === index ? { ...item, ...patch } : item));
}

function removeAt<T>(list: T[], index: number): T[] {
  return list.filter((_, i) => i !== index);
}

async function uploadFile(
  kind: UploadKind,
  file: File,
): Promise<UploadResult> {
  const formData = new FormData();
  formData.append("kind", kind);
  formData.append("file", file);

  const response = await fetch("/api/dashboard/website/upload", {
    method: "POST",
    body: formData,
  });

  const body = (await response.json()) as UploadResult & {
    error?: string;
    message?: string;
  };

  if (!response.ok) {
    throw new Error(body.message || body.error || "อัปโหลดไม่สำเร็จ");
  }

  return body;
}

function MediaThumb({
  path,
  kind,
}: {
  path: string;
  kind: "image" | "video";
}) {
  if (!path) {
    return (
      <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-300 text-center text-[10px] text-slate-400">
        ไม่มีไฟล์
      </div>
    );
  }

  if (kind === "video") {
    // A silent thumbnail preview, not real video playback -- no caption
    // track needed.
    return (
      <video
        src={path}
        muted
        className="h-16 w-16 shrink-0 rounded-lg border border-slate-200 object-cover"
      />
    );
  }

  return (
    // Admin-only content form, same convention as ProductForm.tsx
    // elsewhere in this codebase (arbitrary uploaded-at-runtime paths, not
    // a next/image loader candidate).
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={path}
      alt=""
      className="h-16 w-16 shrink-0 rounded-lg border border-slate-200 object-cover"
    />
  );
}

function MediaUploadButton({
  kind,
  label,
  accept,
  disabled,
  onUploaded,
  onError,
}: {
  kind: UploadKind;
  label: string;
  accept: string;
  disabled?: boolean;
  onUploaded: (result: UploadResult) => void;
  onError: (message: string) => void;
}) {
  const [isUploading, setIsUploading] = useState(false);

  async function handleChange(files: FileList | null) {
    const file = files?.[0];

    if (!file) {
      return;
    }

    setIsUploading(true);

    try {
      const result = await uploadFile(kind, file);
      onUploaded(result);
    } catch (error) {
      onError(error instanceof Error ? error.message : "อัปโหลดไม่สำเร็จ");
    } finally {
      setIsUploading(false);
    }
  }

  return (
    <label className="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
      {isUploading ? "กำลังอัปโหลด..." : label}
      <input
        type="file"
        accept={accept}
        disabled={disabled || isUploading}
        onChange={(event) => {
          void handleChange(event.target.files);
          event.target.value = "";
        }}
        className="sr-only"
      />
    </label>
  );
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: string;
}) {
  return (
    <div>
      <label className="text-xs font-semibold text-slate-600">
        {label}
      </label>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 min-h-9 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-950 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
      />
    </div>
  );
}

function TextAreaField({
  label,
  value,
  onChange,
  rows = 3,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
}) {
  return (
    <div>
      <label className="text-xs font-semibold text-slate-600">
        {label}
      </label>
      <textarea
        value={value}
        rows={rows}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-950 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
      />
    </div>
  );
}

function SectionCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="text-base font-bold text-slate-950">{title}</h2>
      {description ? (
        <p className="mt-1 text-xs text-slate-500">{description}</p>
      ) : null}
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  );
}

function RemoveButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-xs font-semibold text-red-600 hover:underline"
    >
      ลบ
    </button>
  );
}

export default function WebsiteContentForm({
  initialFeaturedPortfolioBrands,
  initialStudio,
  initialVersion,
}: {
  initialFeaturedPortfolioBrands: string[];
  initialStudio: StudioContent;
  initialVersion: string;
}) {
  const [version, setVersion] = useState(initialVersion);
  const [featuredPortfolioBrands, setFeaturedPortfolioBrands] = useState(
    initialFeaturedPortfolioBrands,
  );
  const [brand, setBrand] = useState<Brand>(initialStudio.brand);
  const [email, setEmail] = useState(initialStudio.email);
  const [heroImage, setHeroImage] = useState(initialStudio.heroImage);
  const [headline, setHeadline] = useState<string[]>(
    initialStudio.headline,
  );
  const [intro, setIntro] = useState(initialStudio.intro);
  const [reels, setReels] = useState<Reel[]>(initialStudio.reels);
  const [projects, setProjects] = useState<Project[]>(
    initialStudio.projects,
  );
  const [services, setServices] = useState<Service[]>(
    initialStudio.services,
  );
  const [customerGroups, setCustomerGroups] = useState<CustomerGroupDraft[]>(
    initialStudio.customers.map((group) => ({
      title: group.title,
      column: group.column ?? null,
      rows: customerNamesToRows(group.names, group.logos),
    })),
  );
  const [contactPhone, setContactPhone] = useState(
    initialStudio.contactPhone,
  );
  const [contactLine, setContactLine] = useState(initialStudio.contactLine);
  const [contactFacebook, setContactFacebook] = useState(
    initialStudio.contactFacebook,
  );
  const [contactTikTok, setContactTikTok] = useState(
    initialStudio.contactTikTok,
  );
  const [contactMap, setContactMap] = useState(initialStudio.contactMap);
  const [contactAddress, setContactAddress] = useState(
    initialStudio.contactAddress,
  );
  const [contactInstagram, setContactInstagram] = useState(
    initialStudio.contactInstagram,
  );

  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const [backups, setBackups] = useState<BackupInfo[] | null>(null);
  const [isLoadingBackups, setIsLoadingBackups] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);

  const resetFromServer = useCallback((data: {
    featuredPortfolioBrands: string[];
    studio: StudioContent;
    version: string;
  }) => {
    setVersion(data.version);
    setFeaturedPortfolioBrands(data.featuredPortfolioBrands);
    setBrand(data.studio.brand);
    setEmail(data.studio.email);
    setHeroImage(data.studio.heroImage);
    setHeadline(data.studio.headline);
    setIntro(data.studio.intro);
    setReels(data.studio.reels);
    setProjects(data.studio.projects);
    setServices(data.studio.services);
    setCustomerGroups(
      data.studio.customers.map((group) => ({
        title: group.title,
        column: group.column ?? null,
        rows: customerNamesToRows(group.names, group.logos),
      })),
    );
    setContactPhone(data.studio.contactPhone);
    setContactLine(data.studio.contactLine);
    setContactFacebook(data.studio.contactFacebook);
    setContactTikTok(data.studio.contactTikTok);
    setContactMap(data.studio.contactMap);
    setContactAddress(data.studio.contactAddress);
    setContactInstagram(data.studio.contactInstagram);
  }, []);

  async function handleReload() {
    const response = await fetch("/api/dashboard/website", {
      cache: "no-store",
    });

    if (!response.ok) {
      return;
    }

    const data = await response.json();
    resetFromServer(data);
    setSaveState("idle");
    setValidationErrors([]);
  }

  async function handleSave() {
    setSaveState("saving");
    setValidationErrors([]);

    const customers = customerGroups.map((group) => {
      const { names, logos } = customerRowsToFields(group.rows);
      const record: Record<string, unknown> = {
        title: group.title,
        names,
        logos,
      };

      if (group.column !== null) {
        record.column = group.column;
      }

      return record;
    });

    const payload = {
      version,
      featuredPortfolioBrands,
      studio: {
        brand,
        email,
        heroImage,
        headline,
        intro,
        reels,
        projects,
        services,
        customers,
        contactPhone,
        contactLine,
        contactFacebook,
        contactTikTok,
        contactMap,
        contactAddress,
        contactInstagram,
      },
    };

    try {
      const response = await fetch("/api/dashboard/website", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (response.status === 409) {
        setSaveState("conflict");
        return;
      }

      const body = await response.json();

      if (!response.ok) {
        setValidationErrors(
          Array.isArray(body.errors) ? body.errors : [body.message ?? "บันทึกไม่สำเร็จ"],
        );
        setSaveState("error");
        return;
      }

      setVersion(body.version);
      setSaveState("success");
    } catch {
      setValidationErrors(["เกิดข้อผิดพลาดในการเชื่อมต่อ กรุณาลองใหม่"]);
      setSaveState("error");
    }
  }

  async function handleLoadBackups() {
    setIsLoadingBackups(true);

    try {
      const response = await fetch("/api/dashboard/website/backups", {
        cache: "no-store",
      });
      const body = await response.json();
      setBackups(body.backups ?? []);
    } finally {
      setIsLoadingBackups(false);
    }
  }

  async function handleConfirmRestore() {
    if (!restoreTarget) {
      return;
    }

    setIsRestoring(true);

    try {
      const response = await fetch("/api/dashboard/website/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: restoreTarget }),
      });

      if (response.ok) {
        await handleReload();
        await handleLoadBackups();
      }
    } finally {
      setIsRestoring(false);
      setRestoreTarget(null);
    }
  }

  return (
    <div className="space-y-6">
      {saveState === "conflict" ? (
        <div className="rounded-xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
          มีคนแก้ไขเนื้อหาเว็บไซต์ไปก่อนหน้านี้แล้ว กรุณาโหลดใหม่
          <button
            type="button"
            onClick={() => void handleReload()}
            className="ml-3 rounded-lg border border-amber-300 bg-white px-3 py-1 text-xs font-bold text-amber-800 hover:bg-amber-100"
          >
            โหลดใหม่
          </button>
        </div>
      ) : null}

      {saveState === "error" && validationErrors.length > 0 ? (
        <div className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">
          <p className="font-semibold">บันทึกไม่สำเร็จ</p>
          <ul className="mt-1 list-inside list-disc space-y-0.5">
            {validationErrors.map((error, index) => (
              <li key={index}>{error}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {saveState === "success" ? (
        <div className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          บันทึกสำเร็จ
        </div>
      ) : null}

      {uploadError ? (
        <div className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
          {uploadError}
          <button
            type="button"
            onClick={() => setUploadError(null)}
            className="ml-3 text-xs font-bold underline"
          >
            ปิด
          </button>
        </div>
      ) : null}

      <SectionCard title="แบรนด์และหัวข้อหลัก">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <TextField
            label="ชื่อแบรนด์ (ส่วนที่ 1)"
            value={brand.first}
            onChange={(value) => setBrand({ ...brand, first: value })}
          />
          <TextField
            label="ชื่อแบรนด์ (ส่วนที่ 2)"
            value={brand.second}
            onChange={(value) => setBrand({ ...brand, second: value })}
          />
          <div>
            <label className="text-xs font-semibold text-slate-600">
              สีธีม
            </label>
            <div className="mt-1 flex items-center gap-2">
              <input
                type="color"
                value={brand.color}
                onChange={(event) =>
                  setBrand({ ...brand, color: event.target.value })
                }
                className="h-9 w-9 shrink-0 rounded-lg border border-slate-300"
              />
              <input
                type="text"
                value={brand.color}
                onChange={(event) =>
                  setBrand({ ...brand, color: event.target.value })
                }
                className="min-h-9 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
              />
            </div>
          </div>
        </div>

        <TextField label="อีเมล" type="email" value={email} onChange={setEmail} />

        <div>
          <label className="text-xs font-semibold text-slate-600">
            รูป Hero
          </label>
          <div className="mt-1 flex items-center gap-3">
            <MediaThumb path={heroImage} kind="image" />
            <MediaUploadButton
              kind="image"
              label="อัปโหลดรูป Hero"
              accept="image/png,image/jpeg,image/webp"
              onUploaded={(result) => setHeroImage(result.url)}
              onError={setUploadError}
            />
          </div>
        </div>

        <div>
          <label className="text-xs font-semibold text-slate-600">
            หัวข้อหลัก (แสดงทีละบรรทัด)
          </label>
          <div className="mt-1 space-y-2">
            {headline.map((line, index) => (
              <div key={index} className="flex items-center gap-2">
                <input
                  type="text"
                  value={line}
                  onChange={(event) =>
                    setHeadline(
                      headline.map((line, i) =>
                        i === index ? event.target.value : line,
                      ),
                    )
                  }
                  className="min-h-9 w-full rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                />
                <RemoveButton
                  onClick={() =>
                    setHeadline(headline.filter((_, i) => i !== index))
                  }
                />
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setHeadline([...headline, ""])}
            className="mt-2 text-xs font-semibold text-emerald-700 hover:underline"
          >
            + เพิ่มบรรทัด
          </button>
        </div>

        <TextAreaField label="คำโปรย (Intro)" value={intro} onChange={setIntro} />
      </SectionCard>

      <SectionCard
        title="แบรนด์เด่น"
        description="รายชื่อแบรนด์ที่แสดงเป็น featured portfolio"
      >
        <div className="flex flex-wrap gap-2">
          {featuredPortfolioBrands.map((name, index) => (
            <div
              key={index}
              className="flex items-center gap-1 rounded-full border border-slate-300 bg-slate-50 px-3 py-1"
            >
              <input
                type="text"
                value={name}
                onChange={(event) =>
                  setFeaturedPortfolioBrands(
                    featuredPortfolioBrands.map((n, i) =>
                      i === index ? event.target.value : n,
                    ),
                  )
                }
                className="w-28 border-none bg-transparent text-sm outline-none"
              />
              <button
                type="button"
                onClick={() =>
                  setFeaturedPortfolioBrands(
                    featuredPortfolioBrands.filter((_, i) => i !== index),
                  )
                }
                className="text-xs text-red-600"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={() =>
            setFeaturedPortfolioBrands([...featuredPortfolioBrands, ""])
          }
          className="text-xs font-semibold text-emerald-700 hover:underline"
        >
          + เพิ่มแบรนด์
        </button>
      </SectionCard>

      <SectionCard
        title="การ์ดคนดัง (Reels)"
        description="การ์ดรีวิว/testimonial แต่ละใบ"
      >
        {reels.map((reel, index) => (
          <div
            key={index}
            className="rounded-xl border border-slate-200 p-4"
          >
            <div className="flex items-start justify-between">
              <p className="text-sm font-bold text-slate-900">
                รายการที่ {index + 1}
              </p>
              <RemoveButton
                onClick={() => setReels(removeAt(reels, index))}
              />
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField
                label="ชื่อ"
                value={reel.title}
                onChange={(value) =>
                  setReels(updateAt(reels, index, { title: value }))
                }
              />
              <TextField
                label="แพลตฟอร์ม/แบรนด์"
                value={reel.platform}
                onChange={(value) =>
                  setReels(updateAt(reels, index, { platform: value }))
                }
              />
              <TextField
                label="ข้อความวิ่ง (ticker)"
                value={reel.ticker}
                onChange={(value) =>
                  setReels(updateAt(reels, index, { ticker: value }))
                }
              />
              <TextField
                label="ลิงก์ (ถ้ามี)"
                value={reel.link}
                onChange={(value) =>
                  setReels(updateAt(reels, index, { link: value }))
                }
                placeholder="https://..."
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-4">
              <div>
                <p className="text-xs font-semibold text-slate-600">ปก</p>
                <div className="mt-1 flex items-center gap-2">
                  <MediaThumb path={reel.poster} kind="image" />
                  <MediaUploadButton
                    kind="image"
                    label="อัปโหลดปก"
                    accept="image/png,image/jpeg,image/webp"
                    onUploaded={(result) =>
                      setReels(updateAt(reels, index, { poster: result.url }))
                    }
                    onError={setUploadError}
                  />
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-600">วิดีโอ</p>
                <div className="mt-1 flex items-center gap-2">
                  <MediaThumb path={reel.video} kind="video" />
                  <MediaUploadButton
                    kind="video"
                    label="อัปโหลดวิดีโอ"
                    accept="video/mp4"
                    onUploaded={(result) =>
                      setReels(
                        updateAt(reels, index, {
                          video: result.url,
                          // Only auto-fill when poster is still empty --
                          // never clobber a poster the admin already set.
                          poster:
                            reel.poster || !result.poster
                              ? reel.poster
                              : result.poster,
                        }),
                      )
                    }
                    onError={setUploadError}
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                <input
                  type="checkbox"
                  checked={reel.blankCover ?? false}
                  onChange={(event) =>
                    setReels(
                      updateAt(reels, index, {
                        blankCover: event.target.checked,
                      }),
                    )
                  }
                />
                ไม่มีปก (blank cover)
              </label>
            </div>
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            setReels([
              ...reels,
              {
                title: "",
                platform: "",
                video: "",
                poster: "",
                ticker: "",
                link: "",
              },
            ])
          }
          className="text-xs font-semibold text-emerald-700 hover:underline"
        >
          + เพิ่มการ์ด
        </button>
      </SectionCard>

      <SectionCard title="ผลงาน (Projects)">
        {projects.map((project, index) => (
          <div
            key={index}
            className="rounded-xl border border-slate-200 p-4"
          >
            <div className="flex items-start justify-between">
              <p className="text-sm font-bold text-slate-900">
                ผลงานที่ {index + 1}
              </p>
              <RemoveButton
                onClick={() => setProjects(removeAt(projects, index))}
              />
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField
                label="ชื่อผลงาน"
                value={project.name}
                onChange={(value) =>
                  setProjects(updateAt(projects, index, { name: value }))
                }
              />
              <TextField
                label="ประเภท"
                value={project.type}
                onChange={(value) =>
                  setProjects(updateAt(projects, index, { type: value }))
                }
              />
              <TextField
                label="เป้าหมาย (objective)"
                value={project.objective}
                onChange={(value) =>
                  setProjects(updateAt(projects, index, { objective: value }))
                }
              />
              <TextField
                label="สิ่งที่ทำ (action)"
                value={project.action}
                onChange={(value) =>
                  setProjects(updateAt(projects, index, { action: value }))
                }
              />
              <TextField
                label="ผลลัพธ์ (result)"
                value={project.result}
                onChange={(value) =>
                  setProjects(updateAt(projects, index, { result: value }))
                }
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-4">
              <div>
                <p className="text-xs font-semibold text-slate-600">ปก</p>
                <div className="mt-1 flex items-center gap-2">
                  <MediaThumb path={project.cover} kind="image" />
                  <MediaUploadButton
                    kind="image"
                    label="อัปโหลดปก"
                    accept="image/png,image/jpeg,image/webp"
                    onUploaded={(result) =>
                      setProjects(
                        updateAt(projects, index, { cover: result.url }),
                      )
                    }
                    onError={setUploadError}
                  />
                </div>
              </div>
              <div>
                <p className="text-xs font-semibold text-slate-600">วิดีโอ</p>
                <div className="mt-1 flex items-center gap-2">
                  <MediaThumb path={project.video} kind="video" />
                  <MediaUploadButton
                    kind="video"
                    label="อัปโหลดวิดีโอ"
                    accept="video/mp4"
                    onUploaded={(result) =>
                      setProjects(
                        updateAt(projects, index, {
                          video: result.url,
                          cover:
                            project.cover || !result.poster
                              ? project.cover
                              : result.poster,
                        }),
                      )
                    }
                    onError={setUploadError}
                  />
                </div>
              </div>
            </div>
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            setProjects([
              ...projects,
              {
                name: "",
                cover: "",
                type: "",
                objective: "",
                action: "",
                result: "",
                video: "",
              },
            ])
          }
          className="text-xs font-semibold text-emerald-700 hover:underline"
        >
          + เพิ่มผลงาน
        </button>
      </SectionCard>

      <SectionCard title="บริการ (Services)">
        {services.map((service, index) => (
          <div
            key={index}
            className="rounded-xl border border-slate-200 p-4"
          >
            <div className="flex items-start justify-between">
              <p className="text-sm font-bold text-slate-900">
                บริการที่ {index + 1}
              </p>
              <RemoveButton
                onClick={() => setServices(removeAt(services, index))}
              />
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <TextField
                label="หมวด (category)"
                value={service.category}
                onChange={(value) =>
                  setServices(updateAt(services, index, { category: value }))
                }
              />
              <TextField
                label="ชื่อบริการ"
                value={service.title}
                onChange={(value) =>
                  setServices(updateAt(services, index, { title: value }))
                }
              />
            </div>
            <TextAreaField
              label="รายละเอียด"
              value={service.detail}
              onChange={(value) =>
                setServices(updateAt(services, index, { detail: value }))
              }
              rows={2}
            />
            <div className="flex items-center gap-2">
              <MediaThumb path={service.image} kind="image" />
              <MediaUploadButton
                kind="image"
                label="อัปโหลดรูป"
                accept="image/png,image/jpeg,image/webp"
                onUploaded={(result) =>
                  setServices(
                    updateAt(services, index, { image: result.url }),
                  )
                }
                onError={setUploadError}
              />
            </div>
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            setServices([
              ...services,
              { category: "", title: "", detail: "", image: "" },
            ])
          }
          className="text-xs font-semibold text-emerald-700 hover:underline"
        >
          + เพิ่มบริการ
        </button>
      </SectionCard>

      <SectionCard
        title="ลูกค้า (Customers)"
        description="แต่ละหมวดมีรายชื่อแบรนด์ + โลโก้คู่กันเป็นแถว"
      >
        {customerGroups.map((group, groupIndex) => (
          <div
            key={groupIndex}
            className="rounded-xl border border-slate-200 p-4"
          >
            <div className="flex items-start justify-between">
              <TextField
                label="ชื่อหมวด"
                value={group.title}
                onChange={(value) =>
                  setCustomerGroups(
                    updateAt(customerGroups, groupIndex, { title: value }),
                  )
                }
              />
              <RemoveButton
                onClick={() =>
                  setCustomerGroups(removeAt(customerGroups, groupIndex))
                }
              />
            </div>

            <div className="mt-3 space-y-2">
              {group.rows.map((row, rowIndex) => (
                <div key={rowIndex} className="flex items-center gap-2">
                  <MediaThumb path={row.logo} kind="image" />
                  <input
                    type="text"
                    value={row.name}
                    placeholder="ชื่อแบรนด์"
                    onChange={(event) =>
                      setCustomerGroups(
                        updateAt(customerGroups, groupIndex, {
                          rows: updateAt(group.rows, rowIndex, {
                            name: event.target.value,
                          }),
                        }),
                      )
                    }
                    className="min-h-9 w-40 rounded-lg border border-slate-300 px-3 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
                  />
                  <MediaUploadButton
                    kind="logo"
                    label="อัปโหลดโลโก้"
                    accept="image/png,image/jpeg,image/webp"
                    onUploaded={(result) =>
                      setCustomerGroups(
                        updateAt(customerGroups, groupIndex, {
                          rows: updateAt(group.rows, rowIndex, {
                            logo: result.url,
                          }),
                        }),
                      )
                    }
                    onError={setUploadError}
                  />
                  <RemoveButton
                    onClick={() =>
                      setCustomerGroups(
                        updateAt(customerGroups, groupIndex, {
                          rows: removeAt(group.rows, rowIndex),
                        }),
                      )
                    }
                  />
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() =>
                setCustomerGroups(
                  updateAt(customerGroups, groupIndex, {
                    rows: [...group.rows, { name: "", logo: "" }],
                  }),
                )
              }
              className="mt-2 text-xs font-semibold text-emerald-700 hover:underline"
            >
              + เพิ่มแบรนด์ในหมวดนี้
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() =>
            setCustomerGroups([
              ...customerGroups,
              { title: "", column: null, rows: [] },
            ])
          }
          className="text-xs font-semibold text-emerald-700 hover:underline"
        >
          + เพิ่มหมวดลูกค้า
        </button>
      </SectionCard>

      <SectionCard title="ช่องทางติดต่อ">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <TextField label="เบอร์โทร" value={contactPhone} onChange={setContactPhone} />
          <TextField
            label="LINE"
            value={contactLine}
            onChange={setContactLine}
            placeholder="https://lin.ee/..."
          />
          <TextField
            label="Facebook"
            value={contactFacebook}
            onChange={setContactFacebook}
            placeholder="https://facebook.com/..."
          />
          <TextField
            label="TikTok"
            value={contactTikTok}
            onChange={setContactTikTok}
            placeholder="https://tiktok.com/..."
          />
          <TextField
            label="Google Maps"
            value={contactMap}
            onChange={setContactMap}
            placeholder="https://maps.app.goo.gl/..."
          />
          <TextField
            label="Instagram"
            value={contactInstagram}
            onChange={setContactInstagram}
            placeholder="https://instagram.com/..."
          />
        </div>
        <TextAreaField
          label="ที่อยู่"
          value={contactAddress}
          onChange={setContactAddress}
          rows={2}
        />
      </SectionCard>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={saveState === "saving"}
          onClick={() => void handleSave()}
          className="min-h-10 rounded-xl bg-emerald-600 px-5 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
        >
          {saveState === "saving" ? "กำลังบันทึก..." : "บันทึก"}
        </button>

        <button
          type="button"
          onClick={() => setIsPreviewOpen((open) => !open)}
          className="min-h-10 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          {isPreviewOpen ? "ปิดตัวอย่าง" : "ดูตัวอย่าง"}
        </button>

        <button
          type="button"
          onClick={() => void handleLoadBackups()}
          className="min-h-10 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
        >
          {isLoadingBackups ? "กำลังโหลด..." : "ดูเวอร์ชันก่อนหน้า"}
        </button>
      </div>

      {isPreviewOpen ? (
        <SectionCard
          title="ตัวอย่าง (จากข้อมูลในฟอร์ม ยังไม่ได้บันทึก)"
          description="แสดงแบบย่อ ไม่ใช่หน้าเว็บจริง 100%"
        >
          <div
            className="rounded-xl p-6 text-white"
            style={{ backgroundColor: brand.color || "#111827" }}
          >
            <p className="text-xs font-semibold uppercase tracking-wide opacity-80">
              {brand.first}
              {brand.second}
            </p>
            {headline.map((line, index) => (
              <p key={index} className="text-xl font-bold leading-tight">
                {line}
              </p>
            ))}
            <p className="mt-3 max-w-xl text-sm opacity-90">{intro}</p>
          </div>

          <div>
            <p className="text-xs font-semibold text-slate-600">
              การ์ดคนดัง
            </p>
            <div className="mt-2 flex flex-wrap gap-3">
              {reels.map((reel, index) => (
                <div
                  key={index}
                  className="w-28 rounded-lg border border-slate-200 p-2 text-center"
                >
                  <MediaThumb path={reel.poster} kind="image" />
                  <p className="mt-1 truncate text-[11px] font-semibold">
                    {reel.title || "(ไม่มีชื่อ)"}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold text-slate-600">ผลงาน</p>
            <div className="mt-2 flex flex-wrap gap-3">
              {projects.map((project, index) => (
                <div
                  key={index}
                  className="w-28 rounded-lg border border-slate-200 p-2 text-center"
                >
                  <MediaThumb
                    path={project.cover || project.video}
                    kind={project.cover ? "image" : "video"}
                  />
                  <p className="mt-1 truncate text-[11px] font-semibold">
                    {project.name || "(ไม่มีชื่อ)"}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold text-slate-600">บริการ</p>
            <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {services.map((service, index) => (
                <div
                  key={index}
                  className="rounded-lg border border-slate-200 p-2"
                >
                  <MediaThumb path={service.image} kind="image" />
                  <p className="mt-1 truncate text-[11px] font-semibold">
                    {service.title || "(ไม่มีชื่อ)"}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div>
            <p className="text-xs font-semibold text-slate-600">ลูกค้า</p>
            <div className="mt-2 space-y-3">
              {customerGroups.map((group, groupIndex) => (
                <div key={groupIndex}>
                  <p className="text-[11px] font-bold text-slate-700">
                    {group.title || "(ไม่มีชื่อหมวด)"}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {group.rows.map((row, rowIndex) => (
                      <div key={rowIndex} className="w-12 text-center">
                        <MediaThumb path={row.logo} kind="image" />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </SectionCard>
      ) : null}

      {backups ? (
        <SectionCard
          title="เวอร์ชันก่อนหน้า"
          description="เก็บล่าสุด 30 เวอร์ชัน"
        >
          {backups.length === 0 ? (
            <p className="text-sm text-slate-500">ยังไม่มี backup</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {backups.map((backup) => (
                <div
                  key={backup.filename}
                  className="flex items-center justify-between py-2"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-800">
                      {backup.timestamp}
                    </p>
                    <p className="text-xs text-slate-500">
                      {Math.round(backup.sizeBytes / 1024)} KB
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setRestoreTarget(backup.filename)}
                    className="text-xs font-semibold text-emerald-700 hover:underline"
                  >
                    ย้อนกลับไปใช้เวอร์ชันนี้
                  </button>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      ) : null}

      {restoreTarget ? (
        <ConfirmDialog
          title="ย้อนกลับไปใช้เวอร์ชันก่อนหน้า"
          description="เนื้อหาปัจจุบันจะถูกสำรองไว้ก่อนเสมอ แต่การแก้ไขที่ยังไม่บันทึกในฟอร์มนี้จะหายไป"
          confirmLabel={isRestoring ? "กำลังย้อนกลับ..." : "ย้อนกลับ"}
          isConfirming={isRestoring}
          confirmDisabled={isRestoring}
          onConfirm={() => void handleConfirmRestore()}
          onCancel={() => setRestoreTarget(null)}
        />
      ) : null}
    </div>
  );
}
