import Link from "next/link";

const LEGAL_LINKS = [
  { href: "/privacy", label: "นโยบายความเป็นส่วนตัว" },
  { href: "/terms", label: "ข้อกำหนดการใช้งาน" },
  { href: "/data-deletion", label: "การลบข้อมูล" },
  { href: "/contact", label: "ติดต่อเรา" },
];

export default function LegalFooterLinks({
  className,
}: {
  className?: string;
}) {
  return (
    <nav
      className={
        "flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs font-semibold text-slate-500" +
        (className ? ` ${className}` : "")
      }
    >
      {LEGAL_LINKS.map((link) => (
        <Link key={link.href} href={link.href} className="hover:text-emerald-700">
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
