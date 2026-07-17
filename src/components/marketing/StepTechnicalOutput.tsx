"use client";

import { useState } from "react";

function formatOutput(value: unknown): string {
  if (value === null || value === undefined) {
    return "— ยังไม่มีผลลัพธ์ —";
  }

  return JSON.stringify(value, null, 2);
}

export default function StepTechnicalOutput({
  outputJson,
}: {
  outputJson: unknown;
}) {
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
        <div className="mt-3">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Agent Output (Raw)
          </p>

          <pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-slate-950 px-4 py-3 text-xs leading-5 text-emerald-300">
            {formatOutput(outputJson)}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
