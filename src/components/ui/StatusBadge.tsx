type StatusBadgeProps = {
  status: string;
};

export default function StatusBadge({
  status,
}: StatusBadgeProps) {
  const normalizedStatus = status.toLowerCase();

  const isActive =
    normalizedStatus === "active" ||
    normalizedStatus === "completed" ||
    normalizedStatus === "ready";

  return (
    <span
      className={[
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold capitalize",
        isActive
          ? "bg-emerald-100 text-emerald-700"
          : "bg-slate-200 text-slate-700",
      ].join(" ")}
    >
      <span
        className={[
          "h-1.5 w-1.5 rounded-full",
          isActive
            ? "bg-emerald-500"
            : "bg-slate-500",
        ].join(" ")}
      />

      {status}
    </span>
  );
}