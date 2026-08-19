import { VIDEO_GENERATION_CREDIT_COST, type VideoDuration } from "@/lib/studio-generation-costs";

// Provider-neutral capability config for Studio's video generation duration
// picker -- item #8 of the Owner's 2026-08-19 Studio fix pass. Previously
// user-facing UI copy named the provider directly ("สร้างวิดีโอจริงด้วย AI
// (Veo) ได้แล้วค่ะ") and "8 วินาทีเท่านั้น" was a hardcoded literal string in
// three separate places (StudioCreateWizard.tsx and the disabled-duration
// title attribute), with no single place recording WHY 8s is the only
// enabled tier. All of that now reads from this one list instead.
//
// The actual provider is still Veo under the hood (unchanged -- see
// veo-video-creator.ts) and its 8s-per-call cap is still the real reason
// "15"/"30" are disabled (Veo 3.1 rejects durationSeconds > 8, confirmed
// live 2026-08-15). That fact is internal metadata now (the `provider`/
// `disabledReason` fields below), not baked into user-facing copy or
// identifier names -- an admin/debug view can still show `provider`;
// customer-facing UI never reads it. Swapping or adding a provider (Kling,
// Seedance) later means adding/editing an entry here, not hunting down
// hardcoded duration/provider strings across components and routes again.
export type VideoDurationCapability = {
  key: VideoDuration;
  label: string;
  creditCost: number;
  enabled: boolean;
  // Internal only -- never rendered in customer-facing copy.
  provider: "veo";
  disabledReason: string | null;
};

export const VIDEO_DURATION_CAPABILITIES: VideoDurationCapability[] = [
  {
    key: "8",
    label: "8 วินาที",
    creditCost: VIDEO_GENERATION_CREDIT_COST["8"],
    enabled: true,
    provider: "veo",
    disabledReason: null,
  },
  {
    key: "15",
    label: "15 วินาที (เร็วๆ นี้)",
    creditCost: VIDEO_GENERATION_CREDIT_COST["15"],
    enabled: false,
    provider: "veo",
    disabledReason: "Veo 3.1 caps a single generation call at 8s (confirmed live, 2026-08-15) -- needs video-extend chaining, not built/verified yet.",
  },
  {
    key: "30",
    label: "30 วินาที (เร็วๆ นี้)",
    creditCost: VIDEO_GENERATION_CREDIT_COST["30"],
    enabled: false,
    provider: "veo",
    disabledReason: "Same cap as the 15s tier -- see its own disabledReason.",
  },
];

export const ENABLED_VIDEO_DURATIONS: VideoDuration[] =
  VIDEO_DURATION_CAPABILITIES.filter((c) => c.enabled).map((c) => c.key);

// Provider-neutral copy, derived from the config above rather than a
// hardcoded "8 วินาทีเท่านั้น" literal -- if a second duration tier is ever
// enabled, this sentence (and every other place that used to hardcode "8")
// updates itself instead of needing another manual find-and-replace pass.
export function describeEnabledVideoDurations(): string {
  const labels = VIDEO_DURATION_CAPABILITIES.filter((c) => c.enabled).map(
    (c) => c.label,
  );

  return labels.length > 0 ? labels.join(", ") : "ยังไม่มี";
}
