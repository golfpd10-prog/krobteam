"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export type PendingPageSummary = {
  pageId: string;
  pageName: string;
};

export default function SelectPagesForm({
  pages,
}: {
  pages: PendingPageSummary[];
}) {
  const router = useRouter();

  const [selectedIds, setSelectedIds] = useState<
    Set<string>
  >(new Set());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(
    null,
  );

  function toggle(pageId: string) {
    setSelectedIds((previous) => {
      const next = new Set(previous);

      if (next.has(pageId)) {
        next.delete(pageId);
      } else {
        next.add(pageId);
      }

      return next;
    });
  }

  async function handleConfirm() {
    if (selectedIds.size === 0) {
      setError("Please select at least 1 Page");
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      const response = await fetch(
        "/api/app/publishing/facebook/select",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            pageIds: Array.from(selectedIds),
          }),
        },
      );

      const body = (await response.json()) as {
        connectedCount?: number;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(
          body.error || "Failed to connect",
        );
      }

      router.push(
        `/app/company?tab=connections&fb_connected=${
          body.connectedCount ?? selectedIds.size
        }`,
      );
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : "An error occurred while connecting",
      );
      setIsSubmitting(false);
    }
  }

  async function handleCancel() {
    setIsSubmitting(true);

    try {
      await fetch(
        "/api/app/publishing/facebook/select",
        { method: "DELETE" },
      );
    } finally {
      router.push("/app/company?tab=connections");
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
        <div className="text-[15px] font-bold text-owner-ink">
          Select the Page(s) to connect
        </div>
        <div className="text-[12.5px] text-owner-ink-2">
          You can select multiple Pages -- any Page you don&apos;t select won&apos;t be stored at all
        </div>
      </div>

      {error ? (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-[12.5px] font-semibold text-red-700">
          {error}
        </p>
      ) : null}

      <div className="rounded-[14px] border border-owner-border bg-owner-surface px-5 py-4.5">
        <ul className="divide-y divide-owner-border">
          {pages.map((page) => (
            <li
              key={page.pageId}
              className="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
            >
              <input
                type="checkbox"
                checked={selectedIds.has(page.pageId)}
                onChange={() => toggle(page.pageId)}
                disabled={isSubmitting}
                className="h-4 w-4 accent-owner-brand"
              />
              <span className="text-[13.5px] font-semibold text-owner-ink">
                {page.pageName}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={isSubmitting}
          className="rounded-lg bg-owner-brand px-4 py-2 text-[13px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
        >
          {isSubmitting
            ? "Connecting..."
            : "Confirm connection"}
        </button>

        <button
          type="button"
          onClick={() => void handleCancel()}
          disabled={isSubmitting}
          className="rounded-lg border border-owner-border px-4 py-2 text-[13px] font-semibold text-owner-ink hover:bg-owner-plane disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
