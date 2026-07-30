import { redirect } from "next/navigation";

import OnboardingWizard from "@/components/onboarding/OnboardingWizard";
import { db } from "@/lib/db";
import { requireOwnerUser } from "@/lib/owner-auth";

export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const user = await requireOwnerUser();

  if (user.tenantId === null) {
    redirect("/app");
  }

  const result = await db.query<{ onboarding_completed_at: string | null }>(
    `SELECT onboarding_completed_at FROM tenants WHERE id = $1;`,
    [user.tenantId],
  );

  if (result.rows[0]?.onboarding_completed_at) {
    redirect("/app");
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-owner-plane px-4 py-10">
      <OnboardingWizard />
    </div>
  );
}
