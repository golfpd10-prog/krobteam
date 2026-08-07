import Link from "next/link";

// Owner's decision (2026-08-08): Marketing gates by tab, not by the whole
// page/department -- Overview (real follower/post-stat data,
// MarketingOverviewTab.tsx) stays free on every plan; this teaser replaces
// Strategy/Calendar's real content for a tenant whose plan doesn't include
// "marketing" (src/lib/plan-access.ts). Matches the mockup's .marketing-gate
// hero card + 3-tile feature preview -- see MarketingView.tsx for how this
// is wired to the plan check.
const PROMO_TILES: { icon: string; title: string; body: string }[] = [
  {
    icon: "≡",
    title: "วางแผนแคมเปญ",
    body: "ให้มะลิช่วยวางเป้าหมาย งบประมาณ และคอนเทนต์ใน workflow เดียว",
  },
  {
    icon: "♙",
    title: "แบ่งกลุ่มลูกค้า",
    body: "สร้างกลุ่มเป้าหมายจากพฤติกรรมและประวัติการซื้อโดยอัตโนมัติ",
  },
  {
    icon: "↗",
    title: "วิเคราะห์ผลลัพธ์",
    body: "สรุปผลและคำแนะนำที่นำไปปรับแคมเปญรอบต่อไปได้ทันที",
  },
];

export default function MarketingGrowthTeaser({
  title,
}: {
  title: string;
}) {
  return (
    <div>
      <div
        className="relative mb-4 grid gap-6 overflow-hidden rounded-[18px] p-6 sm:grid-cols-[1.2fr_1fr] sm:p-8"
        style={{
          background:
            "radial-gradient(circle at 82% 20%, #6557e8 0%, transparent 34%), linear-gradient(135deg, #071c67 0%, #075bdc 55%, #3f3bcf 100%)",
        }}
      >
        <div className="relative z-10">
          <span
            className="mb-4 inline-block rounded-full px-2.5 py-1 text-[9.5px] font-bold uppercase tracking-[0.08em]"
            style={{
              border: "1px solid rgba(238,213,142,0.35)",
              background: "rgba(255,255,255,0.06)",
              color: "#f0d793",
            }}
          >
            Growth Feature
          </span>

          <h2
            className="mb-3 max-w-[420px] text-[22px] leading-[1.3] text-white sm:text-[26px]"
            style={{ fontWeight: 700 }}
          >
            {title}
          </h2>

          <p
            className="mb-5 max-w-[440px] text-[12.5px] leading-[1.7]"
            style={{ color: "#c8dbd7" }}
          >
            ให้มะลิช่วยวางแผน สร้างกลุ่มเป้าหมาย และติดตามผลลัพธ์
            โดยใช้ข้อมูลจากลูกค้า สินค้า และ Publishing ที่มีอยู่แล้ว
          </p>

          <Link
            href="/app/billing?tab=packages"
            className="inline-flex items-center gap-1.5 rounded-[10px] bg-white px-4 py-2.5 text-[13px] font-semibold"
            style={{ color: "#173a9f" }}
          >
            ดูแพ็กเกจ Growth <span aria-hidden>→</span>
          </Link>
        </div>

        {/* Decorative -- aria-hidden, purely visual. */}
        <div
          aria-hidden
          className="relative z-10 hidden items-center justify-center sm:flex"
        >
          <div
            className="flex h-[130px] w-[130px] items-center justify-center rounded-full"
            style={{ border: "1px solid rgba(255,255,255,0.15)" }}
          >
            <span className="text-[34px]" style={{ color: "#f2d58c" }}>
              ✦
            </span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {PROMO_TILES.map((tile) => (
          <div
            key={tile.title}
            className="rounded-[15px] border border-owner-border bg-owner-surface p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)]"
          >
            <span className="flex h-[38px] w-[38px] items-center justify-center rounded-[11px] bg-owner-brand-soft text-[15px] text-owner-brand-dark">
              {tile.icon}
            </span>
            <div className="mt-3 text-[13px] font-semibold text-owner-ink">
              {tile.title}
            </div>
            <p className="mt-1 text-[11.5px] leading-[1.6] text-owner-ink-2">
              {tile.body}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
