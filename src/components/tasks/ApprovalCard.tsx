"use client";

import { useState } from "react";

import ApprovalActions from "@/components/approvals/ApprovalActions";
import type { ContentWriterOutput } from "@/lib/content-writer";
import type { ImageCreatorOutput } from "@/lib/image-creator";
import type { VideoCreatorOutput } from "@/lib/video-creator";
import type { WorkflowApproval } from "@/lib/approvals";
import type { MarketingWorkflowStepResult } from "@/lib/marketing-workflow";

type ApprovalCardProps = {
  approval: WorkflowApproval;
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

function ContentPreview({
  employeeName,
  output,
}: {
  employeeName: string;
  output: ContentWriterOutput;
}) {
  return (
    <div className="space-y-3">
      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
        {employeeName} · เนื้อหา/แคปชั่น
      </p>

      {output.contentItems.map((item) => (
        <div
          key={item.sequence}
          className="rounded-xl border border-slate-200 bg-slate-50 p-4"
        >
          <p className="text-sm font-bold text-slate-950">
            {item.sequence}. {item.title}
          </p>
          <p className="mt-1 text-xs font-semibold uppercase text-slate-500">
            {item.format} · {item.funnelStage}
          </p>
          <p className="mt-2 text-sm font-semibold text-slate-800">
            {item.hook}
          </p>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-700">
            {item.caption}
          </p>
          <p className="mt-2 text-sm font-semibold text-emerald-700">
            CTA: {item.callToAction}
          </p>
        </div>
      ))}
    </div>
  );
}

function ImagePlanPreview({
  employeeName,
  output,
}: {
  employeeName: string;
  output: ImageCreatorOutput;
}) {
  return (
    <div className="space-y-3">
      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
        {employeeName} · แผนสร้างภาพ
        <span className="ml-2 font-normal normal-case text-slate-400">
          (ยังไม่มีไฟล์รูปจริงให้แสดง — แสดงเป็นแผนงานที่ AI จะใช้สร้างภาพ)
        </span>
      </p>

      {output.assets.map((asset) => (
        <div
          key={asset.sequence}
          className="rounded-xl border border-slate-200 bg-slate-50 p-4"
        >
          <p className="text-sm font-bold text-slate-950">{asset.title}</p>
          <p className="mt-1 text-sm text-slate-700">
            {asset.visualConcept}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {asset.aspectRatio} · {asset.mood}
          </p>
        </div>
      ))}
    </div>
  );
}

function VideoPlanPreview({
  employeeName,
  output,
}: {
  employeeName: string;
  output: VideoCreatorOutput;
}) {
  return (
    <div className="space-y-3">
      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
        {employeeName} · แผนสร้างวิดีโอ
        <span className="ml-2 font-normal normal-case text-slate-400">
          (ยังไม่มีไฟล์วิดีโอจริงให้แสดง — แสดงเป็นแผนงานที่ AI จะใช้สร้างวิดีโอ)
        </span>
      </p>

      {output.assets.map((asset) => (
        <div
          key={asset.sequence}
          className="rounded-xl border border-slate-200 bg-slate-50 p-4"
        >
          <p className="text-sm font-bold text-slate-950">{asset.title}</p>
          <p className="mt-1 text-sm text-slate-700">
            {asset.videoConcept}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {asset.aspectRatio} · {asset.durationSeconds}s
          </p>
        </div>
      ))}
    </div>
  );
}

export default function ApprovalCard({ approval }: ApprovalCardProps) {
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

  const hasPreview = contentOutput || imageOutput || videoOutput;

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
            {contentOutput && contentStep ? (
              <ContentPreview
                employeeName={contentStep.assignedEmployeeName}
                output={contentOutput}
              />
            ) : null}

            {imageOutput && imageStep ? (
              <ImagePlanPreview
                employeeName={imageStep.assignedEmployeeName}
                output={imageOutput}
              />
            ) : null}

            {videoOutput && videoStep ? (
              <VideoPlanPreview
                employeeName={videoStep.assignedEmployeeName}
                output={videoOutput}
              />
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-slate-600">
            ยังไม่มีผลงานให้แสดงตัวอย่าง
          </p>
        )}

        <ApprovalActions
          approvalId={approval.id}
          tenantId={approval.tenantId}
        />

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
      </div>
    </section>
  );
}
