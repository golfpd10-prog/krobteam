"use client";

import { useEffect, useState } from "react";

import GoblinCompanyBuilding from "@/components/dashboard/GoblinCompanyBuilding";
import type { OwnerEmployeeStatuses } from "@/lib/owner-dashboard";
import type { OwnerPersonaKey } from "@/lib/owner-personas";

const POLL_INTERVAL_MS = 4000;

function toBusyKeys(
  statuses: OwnerEmployeeStatuses,
): Set<OwnerPersonaKey> {
  return new Set(
    (
      Object.entries(statuses) as [OwnerPersonaKey, boolean][]
    )
      .filter(([, isBusy]) => isBusy)
      .map(([key]) => key),
  );
}

/**
 * Polls real busy/idle status instead of trusting the one-time
 * server-rendered snapshot the dashboard page computes on load. Marketing
 * Workflow generation triggered from Mali chat currently runs
 * synchronously inside that single chat request, so a step's "running"
 * row is often already back to "completed"/"waiting_approval" by the time
 * anything would re-render from a fresh page load -- the Owner never got
 * to see idle -> working happen. Polling closes that window without
 * needing the chat request itself to become async.
 */
export default function LiveGoblinCompanyBuilding({
  initialStatuses,
}: {
  initialStatuses: OwnerEmployeeStatuses;
}) {
  const [busyKeys, setBusyKeys] = useState(() =>
    toBusyKeys(initialStatuses),
  );

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const response = await fetch(
          "/api/app/employee-statuses",
          { cache: "no-store" },
        );

        if (!response.ok) {
          return;
        }

        const body = (await response.json()) as {
          statuses: OwnerEmployeeStatuses;
        };

        if (!cancelled) {
          setBusyKeys(toBusyKeys(body.statuses));
        }
      } catch {
        // Transient network hiccup -- keep the last known state and try
        // again on the next tick rather than flashing back to idle.
      }
    }

    const interval = setInterval(poll, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  return <GoblinCompanyBuilding busyKeys={busyKeys} />;
}
