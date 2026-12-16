"use client";

import { useCallback, useEffect, useState } from "react";

import ConfirmDialog from "@/components/studio/ConfirmDialog";
import type { Lead, LeadStatus, LeadStatusCounts } from "@/lib/leads";
import { LEADS_CHANGED_EVENT } from "@/lib/leads-events";

// Admin list of agency-site contact-form leads (/dashboard/leads). Table on
// md and up, cards below that; every mutation goes through
// /api/dashboard/leads/*, which re-checks the admin role.

const STATUS_OPTIONS: { value: LeadStatus; label: string; badge: string }[] = [
  { value: "new", label: "ใหม่", badge: "bg-sky-100 text-sky-800" },
  { value: "contacted", label: "ติดต่อแล้ว", badge: "bg-amber-100 text-amber-800" },
  { value: "quoted", label: "เสนอราคาแล้ว", badge: "bg-violet-100 text-violet-800" },
  { value: "won", label: "ปิดการขายได้", badge: "bg-emerald-100 text-emerald-800" },
  { value: "lost", label: "ไม่สำเร็จ", badge: "bg-slate-200 text-slate-700" },
];


type ListResponse = {
  leads: Lead[];
  total: number;
  page: number;
  pageSize: number;
  counts: LeadStatusCounts;
};

const dateFormatter = new Intl.DateTimeFormat("th-TH", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Bangkok",
});

function formatDate(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateFormatter.format(date);
}

function telHref(phone: string) {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

function sourceSummary(lead: Lead): string {
  const utm = [lead.utmSource, lead.utmMedium, lead.utmCampaign].filter(Boolean).join(" / ");

  if (utm) {
    return utm;
  }

  if (lead.referrer) {
    try {
      return new URL(lead.referrer).hostname;
    } catch {
      return lead.referrer;
    }
  }

  return "เข้าเว็บโดยตรง";
}

function notifyLeadsChanged() {
  window.dispatchEvent(new Event(LEADS_CHANGED_EVENT));
}

// ---- Small pieces ----------------------------------------------------------

function PhoneActions({ phone }: { phone: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(phone);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-mono text-sm text-slate-900">{phone}</span>
      <a
        href={telHref(phone)}
        className="inline-flex min-h-8 items-center rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-700"
      >
        โทร
      </a>
      <button
        type="button"
        onClick={() => void copy()}
        className="inline-flex min-h-8 items-center rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
      >
        {copied ? "คัดลอกแล้ว" : "คัดลอกเบอร์"}
      </button>
      <span className="sr-only" role="status">
        {copied ? "คัดลอกเบอร์แล้ว" : ""}
      </span>
    </div>
  );
}

function StatusSelect({
  lead,
  onSaved,
  onError,
}: {
  lead: Lead;
  onSaved: (lead: Lead) => void;
  onError: (message: string) => void;
}) {
  const [isSaving, setIsSaving] = useState(false);

  async function change(status: LeadStatus) {
    setIsSaving(true);

    try {
      const response = await fetch(`/api/dashboard/leads/${lead.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const body = await response.json().catch(() => ({}));

      if (!response.ok) {
        onError(body.error ?? "เปลี่ยนสถานะไม่สำเร็จ");
        return;
      }

      onSaved(body.lead);
      notifyLeadsChanged();
    } catch {
      onError("เชื่อมต่อไม่ได้ กรุณาลองใหม่");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <label className="block">
      <span className="sr-only">สถานะของ {lead.name}</span>
      <select
        value={lead.status}
        disabled={isSaving}
        onChange={(event) => void change(event.target.value as LeadStatus)}
        className="min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900 disabled:opacity-60"
      >
        {STATUS_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function LeadDetails({
  lead,
  onSaved,
  onError,
  onDelete,
}: {
  lead: Lead;
  onSaved: (lead: Lead) => void;
  onError: (message: string) => void;
  onDelete: (lead: Lead) => void;
}) {
  const [notes, setNotes] = useState(lead.notes ?? "");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const isDirty = notes.trim() !== (lead.notes ?? "");

  async function saveNotes() {
    setSaveState("saving");

    try {
      const response = await fetch(`/api/dashboard/leads/${lead.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes }),
      });
      const body = await response.json().catch(() => ({}));

      if (!response.ok) {
        onError(body.error ?? "บันทึกโน้ตไม่สำเร็จ");
        setSaveState("idle");
        return;
      }

      onSaved(body.lead);
      setSaveState("saved");
    } catch {
      onError("เชื่อมต่อไม่ได้ กรุณาลองใหม่");
      setSaveState("idle");
    }
  }

  return (
    <div className="space-y-3 text-sm">
      <div>
        <p className="text-xs font-semibold text-slate-500">โจทย์</p>
        <p className="mt-1 whitespace-pre-wrap break-words text-slate-900">
          {lead.brief || <span className="text-slate-400">ไม่ได้กรอก</span>}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-2 text-xs text-slate-600 sm:grid-cols-2">
        <p className="break-all">
          <span className="font-semibold">หน้าที่เข้ามาครั้งแรก:</span> {lead.landingPage ?? "-"}
        </p>
        <p className="break-all">
          <span className="font-semibold">มาจาก:</span> {lead.referrer ?? "-"}
        </p>
        <p>
          <span className="font-semibold">ยินยอมให้ติดต่อกลับเมื่อ:</span> {formatDate(lead.consentAt)}
        </p>
        <p>
          <span className="font-semibold">แก้ไขล่าสุด:</span> {formatDate(lead.updatedAt)}
        </p>
      </div>

      <label className="block">
        <span className="text-xs font-semibold text-slate-500">โน้ต</span>
        <textarea
          value={notes}
          maxLength={5000}
          rows={3}
          onChange={(event) => {
            setNotes(event.target.value);
            setSaveState("idle");
          }}
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-950 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"
        />
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!isDirty || saveState === "saving"}
          onClick={() => void saveNotes()}
          className="min-h-9 rounded-lg bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300"
        >
          {saveState === "saving" ? "กำลังบันทึก..." : "บันทึกโน้ต"}
        </button>
        {saveState === "saved" && !isDirty ? (
          <span role="status" className="text-xs font-semibold text-emerald-700">
            บันทึกโน้ตแล้ว
          </span>
        ) : null}
        <button
          type="button"
          onClick={() => onDelete(lead)}
          className="ml-auto min-h-9 rounded-lg border border-red-300 bg-white px-4 text-xs font-bold text-red-700 hover:bg-red-50"
        >
          ลบ lead นี้
        </button>
      </div>
    </div>
  );
}

function ServiceChips({ services }: { services: string[] }) {
  if (services.length === 0) {
    return <span className="text-xs text-slate-400">-</span>;
  }

  return (
    <div className="flex flex-wrap gap-1">
      {services.map((service) => (
        <span key={service} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">
          {service}
        </span>
      ))}
    </div>
  );
}

function StatusBadge({ status }: { status: LeadStatus }) {
  const option = STATUS_OPTIONS.find((item) => item.value === status);
  return (
    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${option?.badge ?? ""}`}>
      {option?.label ?? status}
    </span>
  );
}

// ---- Main component --------------------------------------------------------

export default function LeadsManager() {
  const [statusFilter, setStatusFilter] = useState<LeadStatus | "all">("all");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListResponse | null>(null);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [actionError, setActionError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Lead | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadState("loading");

    const params = new URLSearchParams({ page: String(page) });
    if (statusFilter !== "all") {
      params.set("status", statusFilter);
    }

    try {
      const response = await fetch(`/api/dashboard/leads?${params}`, { cache: "no-store" });

      if (!response.ok) {
        setLoadState("error");
        return;
      }

      setData(await response.json());
      setLoadState("ready");
    } catch {
      setLoadState("error");
    }
  }, [page, statusFilter]);

  useEffect(() => {
    // Fetch-on-filter-change: the state updates inside load() are the
    // intended effect of this sync with the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  function replaceLead(updated: Lead) {
    setActionError(null);
    setData((current) => {
      if (!current) {
        return current;
      }

      const previous = current.leads.find((lead) => lead.id === updated.id);
      const counts = { ...current.counts };

      if (previous && previous.status !== updated.status) {
        counts[previous.status] = Math.max(0, counts[previous.status] - 1);
        counts[updated.status] += 1;
      }

      return {
        ...current,
        counts,
        leads: current.leads.map((lead) => (lead.id === updated.id ? updated : lead)),
      };
    });
  }

  async function confirmDelete() {
    if (!deleteTarget) {
      return;
    }

    setIsDeleting(true);

    try {
      const response = await fetch(`/api/dashboard/leads/${deleteTarget.id}`, { method: "DELETE" });

      if (!response.ok && response.status !== 404) {
        const body = await response.json().catch(() => ({}));
        setActionError(body.error ?? "ลบไม่สำเร็จ");
        return;
      }

      setNotice(`ลบ lead ของ “${deleteTarget.name}” แล้ว`);
      setExpandedId(null);
      notifyLeadsChanged();
      await load();
    } catch {
      setActionError("เชื่อมต่อไม่ได้ กรุณาลองใหม่");
    } finally {
      setIsDeleting(false);
      setDeleteTarget(null);
    }
  }

  const counts = data?.counts;
  const totalAll = counts ? Object.values(counts).reduce((sum, value) => sum + value, 0) : 0;
  const pageCount = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  const filterTabs: { value: LeadStatus | "all"; label: string; count: number | undefined }[] = [
    { value: "all", label: "ทั้งหมด", count: counts ? totalAll : undefined },
    ...STATUS_OPTIONS.map((option) => ({
      value: option.value,
      label: option.label,
      count: counts?.[option.value],
    })),
  ];

  const detailsFor = (lead: Lead) => (
    <LeadDetails
      key={`${lead.id}-${lead.updatedAt}`}
      lead={lead}
      onSaved={replaceLead}
      onError={setActionError}
      onDelete={setDeleteTarget}
    />
  );

  return (
    <div className="space-y-4">
      <nav aria-label="กรองตามสถานะ" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible">
        {filterTabs.map((tab) => {
          const isActive = statusFilter === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              aria-pressed={isActive}
              onClick={() => {
                setStatusFilter(tab.value);
                setPage(1);
                setExpandedId(null);
              }}
              className={[
                "shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold",
                isActive
                  ? "border-emerald-600 bg-emerald-600 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50",
              ].join(" ")}
            >
              {tab.label}
              {tab.count !== undefined ? ` (${tab.count})` : ""}
            </button>
          );
        })}
      </nav>

      {actionError ? (
        <div role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
          {actionError}
          <button type="button" onClick={() => setActionError(null)} className="ml-3 text-xs font-bold underline">
            ปิด
          </button>
        </div>
      ) : null}

      {notice ? (
        <div role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">
          {notice}
          <button type="button" onClick={() => setNotice(null)} className="ml-3 text-xs font-bold underline">
            ปิด
          </button>
        </div>
      ) : null}

      {loadState === "loading" && !data ? (
        <div role="status" className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
          กำลังโหลด...
        </div>
      ) : null}

      {loadState === "error" ? (
        <div role="alert" className="rounded-2xl bg-white p-8 text-center shadow-sm">
          <p className="text-sm font-semibold text-red-700">โหลดรายการผู้สนใจไม่สำเร็จ</p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-3 min-h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            ลองใหม่
          </button>
        </div>
      ) : null}

      {loadState !== "error" && data && data.leads.length === 0 ? (
        <div className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
          {statusFilter === "all"
            ? "ยังไม่มีผู้สนใจส่งฟอร์มเข้ามา"
            : `ไม่มีผู้สนใจในสถานะ “${STATUS_OPTIONS.find((option) => option.value === statusFilter)?.label}”`}
        </div>
      ) : null}

      {loadState !== "error" && data && data.leads.length > 0 ? (
        <div className={loadState === "loading" ? "opacity-60" : undefined} aria-busy={loadState === "loading"}>
          {/* lg and up: table */}
          <div className="hidden overflow-hidden rounded-2xl bg-white shadow-sm lg:block">
            <table className="w-full table-fixed text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
                <tr>
                  <th className="w-36 px-4 py-3">วันที่</th>
                  <th className="px-4 py-3">ชื่อ / ธุรกิจ</th>
                  <th className="w-72 px-4 py-3">เบอร์</th>
                  <th className="px-4 py-3">บริการที่สนใจ</th>
                  <th className="w-36 px-4 py-3">แหล่งที่มา</th>
                  <th className="w-40 px-4 py-3">สถานะ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.leads.map((lead) => {
                  const isExpanded = expandedId === lead.id;
                  return [
                    <tr key={lead.id} className="align-top">
                      <td className="px-4 py-3 text-xs text-slate-600">{formatDate(lead.createdAt)}</td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => setExpandedId(isExpanded ? null : lead.id)}
                          className="text-left font-semibold text-slate-900 hover:text-emerald-700"
                        >
                          <span className="break-words">{lead.name}</span>
                          <span className="ml-1 text-xs text-slate-400">{isExpanded ? "▲" : "▼"}</span>
                        </button>
                        {lead.businessType ? (
                          <p className="break-words text-xs text-slate-500">{lead.businessType}</p>
                        ) : null}
                        {lead.notes ? <p className="mt-1 text-[11px] text-slate-400">มีโน้ต</p> : null}
                      </td>
                      <td className="px-4 py-3">
                        <PhoneActions phone={lead.phone} />
                      </td>
                      <td className="px-4 py-3">
                        <ServiceChips services={lead.services} />
                      </td>
                      <td className="break-words px-4 py-3 text-xs text-slate-600">{sourceSummary(lead)}</td>
                      <td className="px-4 py-3">
                        <StatusSelect lead={lead} onSaved={replaceLead} onError={setActionError} />
                      </td>
                    </tr>,
                    isExpanded ? (
                      <tr key={`${lead.id}-details`} className="bg-slate-50/60">
                        <td colSpan={6} className="px-4 py-4">
                          {detailsFor(lead)}
                        </td>
                      </tr>
                    ) : null,
                  ];
                })}
              </tbody>
            </table>
          </div>

          {/* below lg (sidebar + table need >= 1024px): cards */}
          <ul className="space-y-3 lg:hidden">
            {data.leads.map((lead) => {
              const isExpanded = expandedId === lead.id;
              return (
                <li key={lead.id} className="rounded-2xl bg-white p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-words font-semibold text-slate-900">{lead.name}</p>
                      {lead.businessType ? (
                        <p className="break-words text-xs text-slate-500">{lead.businessType}</p>
                      ) : null}
                      <p className="mt-0.5 text-[11px] text-slate-500">{formatDate(lead.createdAt)}</p>
                    </div>
                    <StatusBadge status={lead.status} />
                  </div>
                  <div className="mt-3 space-y-3">
                    <PhoneActions phone={lead.phone} />
                    <ServiceChips services={lead.services} />
                    <p className="text-xs text-slate-600">
                      <span className="font-semibold">แหล่งที่มา:</span> {sourceSummary(lead)}
                    </p>
                    <StatusSelect lead={lead} onSaved={replaceLead} onError={setActionError} />
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedId(isExpanded ? null : lead.id)}
                      className="text-xs font-bold text-emerald-700"
                    >
                      {isExpanded ? "ซ่อนรายละเอียด ▲" : "ดูโจทย์ / โน้ต ▼"}
                    </button>
                    {isExpanded ? detailsFor(lead) : null}
                  </div>
                </li>
              );
            })}
          </ul>

          {pageCount > 1 ? (
            <div className="mt-4 flex items-center justify-center gap-3 text-sm">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((current) => current - 1)}
                className="min-h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 disabled:opacity-40"
              >
                ก่อนหน้า
              </button>
              <span className="text-xs text-slate-600">
                หน้า {data.page} / {pageCount}
              </span>
              <button
                type="button"
                disabled={page >= pageCount}
                onClick={() => setPage((current) => current + 1)}
                className="min-h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 disabled:opacity-40"
              >
                ถัดไป
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {deleteTarget ? (
        <ConfirmDialog
          title="ลบ lead นี้ถาวร?"
          description={`ข้อมูลของ “${deleteTarget.name}” (${deleteTarget.phone}) จะถูกลบออกจากระบบทันทีและกู้คืนไม่ได้`}
          confirmLabel={isDeleting ? "กำลังลบ..." : "ลบถาวร"}
          cancelLabel="ยกเลิก"
          isConfirming={isDeleting}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleteTarget(null)}
        />
      ) : null}
    </div>
  );
}
