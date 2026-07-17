"use client";

import { useEffect, useState } from "react";

import ManagerPicker, { type Manager } from "./ManagerPicker";

type TaskDraftPanelProps = {
  tenantId: number;
  tenantName: string;
  initialTitle: string;
  initialDescription: string;
  suggestedManagerName: string | null;
  onCreated: (task: { id: number; title: string }) => void;
  onCancel: () => void;
};

type TaskResponse = {
  task?: {
    id: number;
    title: string;
  };
  error?: string;
  message?: string;
};

export default function TaskDraftPanel({
  tenantId,
  tenantName,
  initialTitle,
  initialDescription,
  suggestedManagerName,
  onCreated,
  onCancel,
}: TaskDraftPanelProps) {
  const [title, setTitle] = useState(initialTitle);
  const [description, setDescription] = useState(
    initialDescription,
  );

  const [managers, setManagers] = useState<Manager[]>([]);
  const [managerId, setManagerId] = useState<number | null>(null);
  const [isLoadingManagers, setIsLoadingManagers] =
    useState(true);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;

    fetch(`/api/managers?tenantId=${tenantId}`)
      .then((response) =>
        response.ok ? response.json() : [],
      )
      .then((rows: Manager[]) => {
        if (isCancelled) {
          return;
        }

        setManagers(rows);

        if (suggestedManagerName) {
          const normalizedSuggestion =
            suggestedManagerName.toLowerCase();

          const match = rows.find(
            (manager) =>
              manager.name
                .toLowerCase()
                .includes(normalizedSuggestion) ||
              normalizedSuggestion.includes(
                manager.name.toLowerCase(),
              ),
          );

          if (match) {
            setManagerId(match.id);
          }
        }
      })
      .catch(() => {
        if (!isCancelled) {
          setManagers([]);
        }
      })
      .finally(() => {
        if (!isCancelled) {
          setIsLoadingManagers(false);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [tenantId, suggestedManagerName]);

  async function handleConfirm() {
    const trimmedTitle = title.trim();

    if (!trimmedTitle) {
      setError("กรุณาระบุชื่องาน");
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const response = await fetch("/api/tasks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          tenantId,
          title: trimmedTitle,
          description: description.trim() || undefined,
          managerId,
          source: "secretary_mali",
        }),
      });

      const body = (await response.json()) as TaskResponse;

      if (!response.ok || !body.task) {
        throw new Error(
          body.message || body.error || "ไม่สามารถสร้างงานได้",
        );
      }

      onCreated({
        id: body.task.id,
        title: body.task.title,
      });
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างสร้างงาน",
      );
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="mt-4 space-y-4 rounded-xl border border-emerald-300 bg-white p-4 shadow-sm">
      <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
        ร่างงานสำหรับ {tenantName}
      </p>

      <div>
        <label className="text-xs font-bold text-slate-700">
          Title
        </label>

        <input
          type="text"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          disabled={isSubmitting}
          className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
        />
      </div>

      <div>
        <label className="text-xs font-bold text-slate-700">
          Description
        </label>

        <textarea
          value={description}
          onChange={(event) =>
            setDescription(event.target.value)
          }
          disabled={isSubmitting}
          rows={3}
          className="mt-1 w-full resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm leading-6 text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
        />
      </div>

      <div>
        <label className="text-xs font-bold text-slate-700">
          Assign Manager
        </label>

        <div className="mt-1">
          {isLoadingManagers ? (
            <p className="text-xs text-slate-500">
              กำลังโหลดรายชื่อผู้จัดการ...
            </p>
          ) : (
            <ManagerPicker
              tenantId={tenantId}
              managers={managers}
              value={managerId}
              onChange={setManagerId}
              disabled={isSubmitting}
              suggestedName={suggestedManagerName}
            />
          )}
        </div>

        {suggestedManagerName && managerId === null ? (
          <p className="mt-1 text-xs text-slate-500">
            มะลิแนะนำ: {suggestedManagerName}
          </p>
        ) : null}
      </div>

      {error ? (
        <p className="text-xs font-semibold text-red-700">
          {error}
        </p>
      ) : null}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={handleConfirm}
          disabled={isSubmitting || !title.trim()}
          className="min-h-9 rounded-lg bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
        >
          {isSubmitting ? "กำลังสร้าง..." : "Confirm & Create Task"}
        </button>

        <button
          type="button"
          onClick={onCancel}
          disabled={isSubmitting}
          className="min-h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
