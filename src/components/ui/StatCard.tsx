type StatCardProps = {
  label: string;
  value: string | number;
  tone?: "default" | "success";
};

export default function StatCard({
  label,
  value,
  tone = "default",
}: StatCardProps) {
  return (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-slate-600">
        {label}
      </p>

      <p
        className={[
          "mt-2 text-3xl font-bold",
          tone === "success"
            ? "text-emerald-600"
            : "text-slate-950",
        ].join(" ")}
      >
        {typeof value === "number"
          ? value.toLocaleString()
          : value}
      </p>
    </article>
  );
}