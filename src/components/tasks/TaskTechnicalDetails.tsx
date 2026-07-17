"use client";

import { useState } from "react";

import type { TaskTechnicalDetail } from "@/lib/task-description";

type TaskTechnicalDetailsProps = {
  details: TaskTechnicalDetail[];
};

export default function TaskTechnicalDetails({
  details,
}: TaskTechnicalDetailsProps) {
  const [showTechnical, setShowTechnical] = useState(false);

  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={() => setShowTechnical((current) => !current)}
        className="text-xs font-bold text-slate-500 underline decoration-dotted underline-offset-4 hover:text-slate-700"
      >
        {showTechnical
          ? "ซ่อนรายละเอียดทางเทคนิค"
          : "ดูรายละเอียดทางเทคนิค"}
      </button>

      {showTechnical ? (
        <dl className="mt-3 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          {details.map((detail) => (
            <div key={detail.label}>
              <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                {detail.label}
              </dt>

              <dd className="mt-1 whitespace-pre-wrap text-sm text-slate-800">
                {detail.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
