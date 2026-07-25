"use client";

import { useState } from "react";

import ApprovalActions from "@/components/approvals/ApprovalActions";
import {
  ContentPreview,
  ImagePlanPreview,
  VideoPlanPreview,
} from "@/components/marketing/ContentOutputPreview";
import ContentItemsPreview from "@/components/marketing/ContentItemsPreview";
import type { ContentWriterOutput } from "@/lib/content-writer";
import type { ImageCreatorOutput } from "@/lib/image-creator";
import type { VideoCreatorOutput } from "@/lib/video-creator";
import type { WorkflowApproval } from "@/lib/approvals";
import type { StoredContentItem } from "@/lib/content-items-store";
import type { OwnerContentCard } from "@/lib/marketing-content-preview";
import type { MarketingWorkflowStepResult } from "@/lib/marketing-workflow";

type ApprovalCardProps = {
  approval: WorkflowApproval;
  // Live, per-item-revisable rows (Phase 2) -- when present, these replace
  // the read-only step-snapshot preview so "ขอแก้ไข" is available wherever
  // this card renders (chat included), not just /marketing/workflows/{id}.
  contentItems?: StoredContentItem[];
  // Live image/video per item (see /api/tasks/[id]/route.ts) -- matched
  // to contentItems by sequence inside ContentItemsPreview. Independent of
  // imageOutput/videoOutput below (those come from approval.requestPayload,
  // which is null on every Owner session -- see that field's comment).
  contentCards?: OwnerContentCard[];
  skipRouterRefresh?: boolean;
  // Owner-facing surfaces (/app/*) must not show even the option to reveal
  // internal identifiers (Workflow/Approval IDs, raw payload JSON) -- unlike
  // the Admin view, there's no toggle to hide behind, the section doesn't
  // render at all.
  hideTechnicalDetails?: boolean;
  // Whether to show the "ส่งกลับให้แก้" button -- must be computed by the
  // caller from the *unredacted* approval.approvalType before calling
  // redactApprovalForOwner, not derived in here from `approval` above: Owner
  // surfaces pass an already-redacted approval (approvalType stripped to ""
  // so it never reaches the browser), so deriving it here would always
  // read false on exactly the page this button needs to appear on.
  allowRevisionRequest?: boolean;
  onDecisionPendingChange?: (pending: boolean) => void;
  onDecided?: () => void;
  onApproved?: () => void;
  onRevisionStart?: (item: StoredContentItem) => void;
  onRevised?: (item: StoredContentItem) => void;
};

type RequestPayload = {
  requestText?: string;
  completedSteps?: MarketingWorkflowStepResult[];
};

function isRequestPayload(value: unknown): value is RequestPayload {
  return typeof value === "object" && value !== null;
}

function getStepOutput<T>(
  step: MarketingWorkflowStepResult | undefined,
): T | null {
  if (!step || step.status !== "completed" || step.output === null) {
    return null;
  }

  const wrapped = step.output as { output?: T };
  return wrapped.output ?? null;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

export default function ApprovalCard({
  approval,
  contentItems,
  contentCards,
  skipRouterRefresh,
  hideTechnicalDetails,
  allowRevisionRequest,
  onDecisionPendingChange,
  onDecided,
  onApproved,
  onRevisionStart,
  onRevised,
}: ApprovalCardProps) {
  const [showTechnical, setShowTechnical] = useState(false);

  const payload = isRequestPayload(approval.requestPayload)
    ? approval.requestPayload
    : null;

  const steps = payload?.completedSteps ?? [];

  const contentStep = steps.find(
    (step) => step.assignedEmployeeKey === "content_writer",
  );
  const imageStep = steps.find(
    (step) => step.assignedEmployeeKey === "image_creator",
  );
  const videoStep = steps.find(
    (step) => step.assignedEmployeeKey === "video_creator",
  );

  const contentOutput = getStepOutput<ContentWriterOutput>(contentStep);
  const imageOutput = getStepOutput<ImageCreatorOutput>(imageStep);
  const videoOutput = getStepOutput<VideoCreatorOutput>(videoStep);

  const hasLiveContentItems = Boolean(contentItems && contentItems.length > 0);
  const hasPreview =
    hasLiveContentItems || contentOutput || imageOutput || videoOutput;

  return (
    <section className="overflow-hidden rounded-2xl border border-purple-200 bg-white shadow-sm">
      <div className="border-b border-purple-100 bg-purple-50 px-6 py-5">
        <p className="text-xs font-bold uppercase tracking-wider text-purple-700">
          รออนุมัติ
        </p>
        <h2 className="mt-1 text-lg font-bold text-slate-950">
          {approval.title}
        </h2>
        {approval.description ? (
          <p className="mt-2 text-sm text-slate-700">
            {approval.description}
          </p>
        ) : null}
      </div>

      <div className="space-y-6 px-6 py-5">
        {hasPreview ? (
          <div className="space-y-5">
            {hasLiveContentItems && contentItems ? (
              <ContentItemsPreview
                workflowId={approval.workflowId}
                employeeName={
                  contentStep?.assignedEmployeeName ?? "Content Writer"
                }
                items={contentItems}
                contentCards={contentCards}
                skipRouterRefresh={skipRouterRefresh}
                onRevisionStart={onRevisionStart}
                onRevised={onRevised}
                hideTechnicalDetails={hideTechnicalDetails}
              />
            ) : contentOutput && contentStep ? (
              <ContentPreview
                employeeName={contentStep.assignedEmployeeName}
                output={contentOutput}
                hideTechnicalDetails={hideTechnicalDetails}
              />
            ) : null}

            {/* Once contentCards exists, each item's image already renders
                inline above (see ContentItemsPreview) -- showing this
                snapshot-based section too would either duplicate it (Admin,
                where requestPayload is intact) or show a stale image if the
                item was revised since the approval was requested. Only
                falls back to this section when there's no live content
                item for this to attach to (contentCards empty/not
                provided). */}
            {imageOutput &&
            imageStep &&
            (!contentCards || contentCards.length === 0) ? (
              <ImagePlanPreview
                employeeName={imageStep.assignedEmployeeName}
                output={imageOutput}
                hideTechnicalDetails={hideTechnicalDetails}
              />
            ) : null}

            {videoOutput && videoStep ? (
              <VideoPlanPreview
                employeeName={videoStep.assignedEmployeeName}
                output={videoOutput}
                hideTechnicalDetails={hideTechnicalDetails}
              />
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-slate-600">
            ทีมยังไม่ได้ส่งเนื้อหามาให้ตรวจ — รอทีมส่งงานเข้ามาก่อนนะคะ
          </p>
        )}

        <ApprovalActions
          approvalId={approval.id}
          tenantId={approval.tenantId}
          onDecisionPendingChange={onDecisionPendingChange}
          onDecided={onDecided}
          onApproved={onApproved}
          skipRouterRefresh={skipRouterRefresh}
          thai={hideTechnicalDetails}
          allowRevisionRequest={allowRevisionRequest}
          hideApprove={!hasPreview}
        />

        {hideTechnicalDetails ? null : (
          <div>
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
              <dl className="mt-3 grid gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Approval Type
                  </dt>
                  <dd className="mt-1 text-sm font-semibold text-slate-800">
                    {approval.approvalType}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Workflow
                  </dt>
                  <dd className="mt-1 text-sm font-semibold text-slate-800">
                    {approval.workflowType} #{approval.workflowId}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Requested By
                  </dt>
                  <dd className="mt-1 text-sm font-semibold text-slate-800">
                    {approval.requestedByName ??
                      approval.requestedByKey ??
                      approval.requestedByType}
                  </dd>
                </div>

                <div>
                  <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Requested At
                  </dt>
                  <dd className="mt-1 text-sm font-semibold text-slate-800">
                    {formatDate(approval.requestedAt)}
                  </dd>
                </div>

                {payload?.requestText ? (
                  <div className="sm:col-span-2">
                    <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Request Text
                    </dt>
                    <dd className="mt-1 whitespace-pre-wrap text-sm text-slate-800">
                      {payload.requestText}
                    </dd>
                  </div>
                ) : null}

                <div className="sm:col-span-2">
                  <dt className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Raw Payload
                  </dt>
                  <pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-slate-950 px-3 py-2 text-xs leading-5 text-emerald-300">
                    {JSON.stringify(approval.requestPayload, null, 2)}
                  </pre>
                </div>
              </dl>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
