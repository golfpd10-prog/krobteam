import type { ReactNode } from "react";
import { Suspense } from "react";

import { MobileSidebarProvider } from "@/components/layout/MobileSidebarProvider";
import MobileSidebarScrim from "@/components/layout/MobileSidebarScrim";
import OwnerSidebar from "@/components/layout/OwnerSidebar";
import OwnerTopbar from "@/components/layout/OwnerTopbar";
import UpgradeRequiredModal from "@/components/layout/UpgradeRequiredModal";
import { ChatWidgetProvider } from "@/components/secretary-mali/ChatWidgetProvider";
import OwnerChatWidget from "@/components/secretary-mali/OwnerChatWidget";
import { getOwnKnowledgeBases } from "@/lib/owner-knowledge-bases";
import { requireOwnerUser } from "@/lib/owner-auth";
import { getCompanyInfo } from "@/lib/owner-tenant";

export default async function OwnerLayout({
  children,
}: {
  children: ReactNode;
}) {
  // Defense in depth -- proxy.ts already gates /app/*, but each Server
  // Component surface re-checks per Next's own guidance (a matcher change
  // could silently remove Proxy coverage).
  const user = await requireOwnerUser();

  const companyInfo =
    user.tenantId !== null
      ? await getCompanyInfo(user.tenantId)
      : null;

  const tenantName = companyInfo?.tenantName ?? null;
  const enabledModules = companyInfo?.enabledModules ?? null;
  // Admin preview mode (companyInfo null, no real tenant) defaults to
  // "business" here rather than "starter" -- proxy.ts's own plan gate
  // already bypasses entirely for tenantId === null (nothing to gate
  // against without a real tenant), so the sidebar must show the same
  // "sees everything" view, not get accidentally restricted to Starter's
  // 3-item nav.
  const plan = companyInfo?.plan ?? "business";

  const knowledgeBases =
    user.tenantId !== null
      ? await getOwnKnowledgeBases(user.tenantId)
      : [];

  return (
    <ChatWidgetProvider tenantId={user.tenantId}>
      <MobileSidebarProvider>
        <div className="flex min-h-screen bg-owner-plane text-owner-ink">
          <OwnerSidebar
            tenantName={tenantName}
            enabledModules={enabledModules}
            plan={plan}
          />
          <MobileSidebarScrim />

          <div className="flex min-w-0 flex-1 flex-col">
            <OwnerTopbar
              tenantName={tenantName}
              email={user.email}
              logoKey={companyInfo?.logoKey ?? null}
              logoUrl={companyInfo?.logoUrl ?? null}
              tenantId={user.tenantId}
            />

            <main className="min-w-0 flex-1 overflow-x-hidden">
              {children}
            </main>
          </div>

          <OwnerChatWidget knowledgeBases={knowledgeBases} />

          <Suspense fallback={null}>
            <UpgradeRequiredModal />
          </Suspense>
        </div>
      </MobileSidebarProvider>
    </ChatWidgetProvider>
  );
}
