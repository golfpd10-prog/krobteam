"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import ManagerPicker, { type Manager } from "./ManagerPicker";

type ManagerAssignControlProps = {
  taskId: number;
  tenantId: number;
  managers: Manager[];
  currentManagerId: number | null;
};

export default function ManagerAssignControl({
  taskId,
  tenantId,
  managers,
  currentManagerId,
}: ManagerAssignControlProps) {
  const router = useRouter();

  const [selectedManagerId, setSelectedManagerId] = useState(
    currentManagerId,
  );

  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasChanges = selectedManagerId !== currentManagerId;

  async function handleSave() {
    setIsSaving(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/tasks/${taskId}/assign`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            managerId: selectedManagerId,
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
            "ไม่สามารถมอบหมายผู้จัดการได้",
        );
      }

      router.refresh();
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างมอบหมายผู้จัดการ",
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <ManagerPicker
        tenantId={tenantId}
        managers={managers}
        value={selectedManagerId}
        onChange={setSelectedManagerId}
        disabled={isSaving}
      />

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
        {isSaving ? "Saving..." : "Save Assignment"}
      </button>
    </div>
  );
}
