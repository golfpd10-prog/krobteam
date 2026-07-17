"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useEffect, useState } from "react";

import ManagerPicker, { type Manager } from "./ManagerPicker";

type Tenant = {
  id: number;
  tenant_name: string;
};

type NewTaskFormProps = {
  tenants: Tenant[];
};

type TaskResponse = {
  task?: {
    id: number;
  };
  error?: string;
  message?: string;
};

export default function NewTaskForm({ tenants }: NewTaskFormProps) {
  const router = useRouter();

  const [tenantId, setTenantId] = useState(
    tenants[0] ? String(tenants[0].id) : "",
  );

  const [managers, setManagers] = useState<Manager[]>([]);
  const [managerId, setManagerId] = useState<number | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!tenantId) {
      return;
    }

    let isCancelled = false;

    fetch(`/api/managers?tenantId=${tenantId}`)
      .then((response) =>
        response.ok ? response.json() : [],
      )
      .then((rows: Array<{ id: number; name: string; role: string | null }>) => {
        if (!isCancelled) {
          setManagers(rows);
          setManagerId(null);
        }
      })
      .catch(() => {
        if (!isCancelled) {
          setManagers([]);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [tenantId]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const trimmedTitle = title.trim();

    if (!trimmedTitle) {
      setError("กรุณาระบุชื่องาน");
      return;
    }

    if (!tenantId) {
      setError("กรุณาเลือก Tenant");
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
          tenantId: Number(tenantId),
          title: trimmedTitle,
          description: description.trim() || undefined,
          managerId,
          source: "manual",
        }),
      });

      const body = (await response.json()) as TaskResponse;

      if (!response.ok || !body.task) {
        throw new Error(
          body.message || body.error || "ไม่สามารถสร้างงานได้",
        );
      }

      router.push(`/tasks/${body.task.id}`);
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "เกิดข้อผิดพลาดระหว่างสร้างงาน",
      );
      setIsSubmitting(false);
    }
  }

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="border-b border-slate-200 px-6 py-5">
        <h2 className="text-lg font-bold text-slate-950">
          New Task
        </h2>

        <p className="mt-1 text-sm text-slate-600">
          สร้างงานด้วยตนเอง หรือให้มะลิช่วยร่างจากการสนทนา
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6 p-6">
        <div>
          <label
            htmlFor="tenantId"
            className="block text-sm font-bold text-slate-800"
          >
            Tenant
          </label>

          <select
            id="tenantId"
            value={tenantId}
            onChange={(event) => setTenantId(event.target.value)}
            disabled={isSubmitting}
            className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
          >
            {tenants.map((tenant) => (
              <option key={tenant.id} value={tenant.id}>
                {tenant.tenant_name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="title"
            className="block text-sm font-bold text-slate-800"
          >
            Title
          </label>

          <input
            id="title"
            type="text"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            disabled={isSubmitting}
            placeholder="เช่น เตรียมรายงานยอดขายไตรมาส 3"
            className="mt-2 min-h-11 w-full rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
          />
        </div>

        <div>
          <label
            htmlFor="description"
            className="block text-sm font-bold text-slate-800"
          >
            Description
          </label>

          <textarea
            id="description"
            value={description}
            onChange={(event) =>
              setDescription(event.target.value)
            }
            disabled={isSubmitting}
            rows={4}
            placeholder="รายละเอียดเพิ่มเติม (ถ้ามี)"
            className="mt-2 w-full resize-y rounded-xl border border-slate-300 px-4 py-3 text-sm leading-6 text-slate-950 outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 disabled:bg-slate-100"
          />
        </div>

        <div>
          <label className="block text-sm font-bold text-slate-800">
            Assign Manager
          </label>

          <div className="mt-2">
            {tenantId ? (
              <ManagerPicker
                tenantId={Number(tenantId)}
                managers={managers}
                value={managerId}
                onChange={setManagerId}
                disabled={isSubmitting}
              />
            ) : null}
          </div>
        </div>

        {error ? (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
            <p className="text-sm font-semibold text-red-700">
              {error}
            </p>
          </div>
        ) : null}

        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => router.back()}
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Cancel
          </button>

          <button
            type="submit"
            disabled={isSubmitting || !title.trim() || !tenantId}
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-emerald-300"
          >
            {isSubmitting ? "กำลังสร้าง..." : "Create Task"}
          </button>
        </div>
      </form>
    </section>
  );
}
