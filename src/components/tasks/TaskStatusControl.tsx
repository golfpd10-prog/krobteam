"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import {
  TASK_STATUS_LABELS,
  TASK_STATUS_VALUES,
  type TaskStatus,
} from "./TaskStatusBadge";

type TaskStatusControlProps = {
  taskId: number;
  currentStatus: TaskStatus;
};

export default function TaskStatusControl({
  taskId,
  currentStatus,
}: TaskStatusControlProps) {
  const router = useRouter();

  const [selectedStatus, setSelectedStatus] =
    useState<TaskStatus>(currentStatus);

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasChanges = selectedStatus !== currentStatus;

  async function handleSave() {
    setIsSaving(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/tasks/${taskId}/status`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            status: selectedStatus,
          }),
        },
      );

      const body = (await response.json()) as {
        error?: string;
        message?: string;
      };

      if (!response.ok) {
        throw new Error(
          body.message ||
            body.error ||
            "ไม่สามารถอัปเดตสถานะได้",
        );
      }

      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างอัปเดตสถานะ",
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <select
        value={selectedStatus}
        onChange={(event) =>
          setSelectedStatus(event.target.value as TaskStatus)
        }
        disabled={isSaving}
        className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
      >
        {TASK_STATUS_VALUES.map((status) => (
          <option key={status} value={status}>
            {TASK_STATUS_LABELS[status]}
          </option>
        ))}
      </select>

      {error ? (
        <p className="text-xs font-semibold text-red-700">
          {error}
        </p>
      ) : null}

      <button
        type="button"
        onClick={handleSave}
        disabled={isSaving || !hasChanges}
        className="min-h-10 w-full rounded-xl bg-emerald-600 px-4 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
      >
        {isSaving ? "Saving..." : "Update Status"}
      </button>
    </div>
  );
}
