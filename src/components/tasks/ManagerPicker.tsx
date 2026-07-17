"use client";

import type { ChangeEvent } from "react";
import { useState } from "react";

export type Manager = {
  id: number;
  name: string;
  role: string | null;
};

type ManagerPickerProps = {
  tenantId: number;
  managers: Manager[];
  value: number | null;
  onChange: (managerId: number | null) => void;
  onManagerCreated?: (manager: Manager) => void;
  disabled?: boolean;
  suggestedName?: string | null;
};

const NEW_MANAGER_VALUE = "__new__";
const UNASSIGNED_VALUE = "";

export default function ManagerPicker({
  tenantId,
  managers,
  value,
  onChange,
  onManagerCreated,
  disabled = false,
  suggestedName = null,
}: ManagerPickerProps) {
  const [managerList, setManagerList] = useState(managers);
  const [isAdding, setIsAdding] = useState(false);
  const [newName, setNewName] = useState(suggestedName ?? "");
  const [newRole, setNewRole] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleSelectChange(event: ChangeEvent<HTMLSelectElement>) {
    const selected = event.target.value;

    if (selected === NEW_MANAGER_VALUE) {
      setError(null);
      setIsAdding(true);
      return;
    }

    if (selected === UNASSIGNED_VALUE) {
      onChange(null);
      return;
    }

    onChange(Number(selected));
  }

  async function handleAddManager() {
    const trimmedName = newName.trim();

    if (!trimmedName) {
      setError("กรุณาระบุชื่อผู้จัดการ");
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const response = await fetch("/api/managers", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          tenantId,
          name: trimmedName,
          role: newRole.trim() || undefined,
        }),
      });

      const body = (await response.json()) as {
        manager?: Manager;
        error?: string;
        message?: string;
      };

      if (!response.ok || !body.manager) {
        throw new Error(
          body.message ||
            body.error ||
            "ไม่สามารถเพิ่มผู้จัดการได้",
        );
      }

      const manager = body.manager;

      setManagerList((current) => {
        const withoutDuplicate = current.filter(
          (existing) => existing.id !== manager.id,
        );

        return [...withoutDuplicate, manager].sort((a, b) =>
          a.name.localeCompare(b.name),
        );
      });

      onManagerCreated?.(manager);
      onChange(manager.id);
      setIsAdding(false);
      setNewName("");
      setNewRole("");
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างเพิ่มผู้จัดการ",
      );
    } finally {
      setIsSaving(false);
    }
  }

  if (isAdding) {
    return (
      <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4">
        <div>
          <label className="text-xs font-bold text-slate-700">
            Manager Name
          </label>

          <input
            type="text"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            disabled={isSaving}
            placeholder="เช่น คุณสมชาย"
            className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
          />
        </div>

        <div>
          <label className="text-xs font-bold text-slate-700">
            Role (optional)
          </label>

          <input
            type="text"
            value={newRole}
            onChange={(event) => setNewRole(event.target.value)}
            disabled={isSaving}
            placeholder="เช่น ผู้จัดการฝ่ายการตลาด"
            className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
          />
        </div>

        {error ? (
          <p className="text-xs font-semibold text-red-700">
            {error}
          </p>
        ) : null}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleAddManager}
            disabled={isSaving}
            className="min-h-9 rounded-lg bg-emerald-600 px-4 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
          >
            {isSaving ? "กำลังบันทึก..." : "Add Manager"}
          </button>

          <button
            type="button"
            onClick={() => {
              setIsAdding(false);
              setError(null);
            }}
            disabled={isSaving}
            className="min-h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <select
      value={value === null ? UNASSIGNED_VALUE : String(value)}
      onChange={handleSelectChange}
      disabled={disabled}
      className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
    >
      <option value={UNASSIGNED_VALUE}>Unassigned</option>

      {managerList.map((manager) => (
        <option key={manager.id} value={manager.id}>
          {manager.name}
          {manager.role ? ` — ${manager.role}` : ""}
        </option>
      ))}

      <option value={NEW_MANAGER_VALUE}>+ Add new manager</option>
    </select>
  );
}
