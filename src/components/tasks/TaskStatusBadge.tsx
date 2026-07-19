export type TaskStatus =
  | "open"
  | "in_progress"
  | "waiting_approval"
  | "done"
  | "cancelled";

const STATUS_STYLES: Record<TaskStatus, string> = {
  open: "bg-slate-200 text-slate-700",
  in_progress: "bg-amber-100 text-amber-800",
  waiting_approval: "bg-purple-100 text-purple-800",
  done: "bg-emerald-100 text-emerald-700",
  cancelled: "bg-red-100 text-red-700",
};

const STATUS_DOT_STYLES: Record<TaskStatus, string> = {
  open: "bg-slate-500",
  in_progress: "bg-amber-500",
  waiting_approval: "bg-purple-500",
  done: "bg-emerald-500",
  cancelled: "bg-red-500",
};

const STATUS_LABELS: Record<TaskStatus, string> = {
  open: "Open",
  in_progress: "In Progress",
  waiting_approval: "Waiting Approval",
  done: "Done",
  cancelled: "Cancelled",
};

// Admin keeps the English labels above (unchanged, matches the rest of the
// Admin UI) -- Owner-facing surfaces (/app/*) pass `thai` so the badge
// doesn't read as an untranslated fragment in an otherwise-Thai page.
const THAI_STATUS_LABELS: Record<TaskStatus, string> = {
  open: "ยังไม่เริ่ม",
  in_progress: "กำลังดำเนินการ",
  waiting_approval: "รออนุมัติ",
  done: "เสร็จแล้ว",
  cancelled: "ยกเลิกแล้ว",
};

export const TASK_STATUS_VALUES: TaskStatus[] = [
  "open",
  "in_progress",
  "waiting_approval",
  "done",
  "cancelled",
];

export const TASK_STATUS_LABELS = STATUS_LABELS;

type TaskStatusBadgeProps = {
  status: TaskStatus;
  thai?: boolean;
};

export default function TaskStatusBadge({
  status,
  thai,
}: TaskStatusBadgeProps) {
  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold",
        STATUS_STYLES[status],
      ].join(" ")}
    >
      <span
        className={[
          "h-1.5 w-1.5 rounded-full",
          STATUS_DOT_STYLES[status],
        ].join(" ")}
      />

      {thai ? THAI_STATUS_LABELS[status] : STATUS_LABELS[status]}
    </span>
  );
}
