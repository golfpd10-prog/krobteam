"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

import SlipUploadFlow from "@/components/billing/SlipUploadFlow";

// Palette matches credits-packages-mockup.jsx exactly (same values already
// used across src/components/studio/* -- see StudioEntityModal.tsx's
// palette note).

type BillingMode = "credits" | "packages";

type CreditBundle = {
  id: string;
  credits: number;
  price: number;
  note: string;
  popular?: boolean;
};

type PackagePlan = {
  id: "starter" | "growth" | "business";
  name: string;
  price: number;
  priceLabel: string;
  depts: string[];
  desc: string;
  popular?: boolean;
};

const CREDIT_BUNDLES: CreditBundle[] = [
  { id: "100", credits: 100, price: 190, note: "≈ ทำรูปได้ ~6-7 รูป" },
  {
    id: "300",
    credits: 300,
    price: 490,
    note: "≈ ทำรูปได้ ~20 รูป",
    popular: true,
  },
  { id: "700", credits: 700, price: 990, note: "≈ ทำรูปได้ ~46 รูป" },
];

const PACKAGES: PackagePlan[] = [
  {
    id: "starter",
    name: "Starter",
    price: 0,
    priceLabel: "ฟรี",
    depts: ["studio"],
    desc: "เริ่มต้นทดลองใช้ Studio ด้วยระบบเครดิต",
  },
  {
    id: "growth",
    name: "Growth",
    price: 1490,
    priceLabel: "1,490/เดือน",
    depts: ["studio", "marketing"],
    desc: "ปลดล็อกทีม Marketing วางแผนกลยุทธ์ + ปฏิทินคอนเทนต์",
    popular: true,
  },
  {
    id: "business",
    name: "Business",
    price: 3990,
    priceLabel: "3,990/เดือน",
    depts: ["studio", "marketing", "marketplace"],
    desc: "ครบทุกทีม รวม Marketplace เชื่อมออเดอร์/สต็อก + Flow เต็มรูปแบบ",
  },
];

const DEPT_LABEL: Record<string, string> = {
  studio: "Studio",
  marketing: "Marketing",
  marketplace: "Marketplace",
};
const ALL_DEPTS = ["studio", "marketing", "marketplace"];

export default function BillingView({ tenantId }: { tenantId: number }) {
  const searchParams = useSearchParams();
  const initialMode: BillingMode =
    searchParams.get("tab") === "packages" ? "packages" : "credits";
  const [mode, setMode] = useState<BillingMode>(initialMode);
  const [balance, setBalance] = useState<number | null>(null);
  const [plan, setPlan] = useState<string>("starter");
  const [selectedBundle, setSelectedBundle] = useState<CreditBundle | null>(
    null,
  );
  const [selectedPackage, setSelectedPackage] =
    useState<PackagePlan | null>(null);

  async function refreshBalanceAndPlan() {
    try {
      const response = await fetch(
        `/api/app/studio/credits?tenantId=${tenantId}`,
        { cache: "no-store" },
      );

      if (!response.ok) {
        return;
      }

      const body = (await response.json()) as {
        balance: number;
        plan: string;
      };

      setBalance(body.balance);
      setPlan(body.plan);
    } catch {
      // Convenience display only.
    }
  }

  useEffect(() => {
    let isCancelled = false;

    async function loadInitial() {
      try {
        const response = await fetch(
          `/api/app/studio/credits?tenantId=${tenantId}`,
          { cache: "no-store" },
        );

        if (!response.ok || isCancelled) {
          return;
        }

        const body = (await response.json()) as {
          balance: number;
          plan: string;
        };

        if (!isCancelled) {
          setBalance(body.balance);
          setPlan(body.plan);
        }
      } catch {
        // Convenience display only.
      }
    }

    void loadInitial();

    return () => {
      isCancelled = true;
    };
  }, [tenantId]);

  const planLabel =
    PACKAGES.find((p) => p.id === plan)?.name ?? "Starter";

  return (
    <div className="min-h-[calc(100vh-64px)] bg-[#F3F6FF] md:min-h-[calc(100vh-74px)]">
      <div className="flex flex-wrap items-center justify-between gap-y-2 border-b border-[#DFE5F3] bg-white px-4 py-4 md:px-[clamp(20px,4vw,54px)]">
        <div>
          <div className="text-[17px] font-semibold text-[#101936]">
            เติมเครดิต / แพ็กเกจ
          </div>
          <div className="text-xs text-[#687292]">
            ตอนนี้คุณมี{" "}
            <span
              className="font-semibold text-[#101936]"
              style={{ fontFamily: "monospace" }}
            >
              {balance === null ? "…" : balance.toLocaleString("th-TH")}
            </span>{" "}
            เครดิต บนแพ็กเกจ{" "}
            <span className="font-semibold text-[#101936]">
              {planLabel}
            </span>
          </div>
        </div>

        {/* color is inline, not a Tailwind text-* class -- see
            StudioEntityModal.tsx's palette note: globals.css's unlayered
            `button { color: inherit }` beats any @layer-utilities class on
            a <button> regardless of specificity. */}
        <div className="flex flex-wrap rounded-full bg-[#E8EDFA] p-1">
          <button
            type="button"
            onClick={() => setMode("credits")}
            className={[
              "rounded-full px-4 py-1.5 text-xs font-medium transition-colors",
              mode === "credits" ? "bg-[#146BFF]" : "",
            ].join(" ")}
            style={{ color: mode === "credits" ? "#FFFFFF" : "#687292" }}
          >
            ● เติมเครดิต
          </button>
          <button
            type="button"
            onClick={() => setMode("packages")}
            className={[
              "rounded-full px-4 py-1.5 text-xs font-medium transition-colors",
              mode === "packages" ? "bg-[#146BFF]" : "",
            ].join(" ")}
            style={{ color: mode === "packages" ? "#FFFFFF" : "#687292" }}
          >
            ▦ แพ็กเกจ
          </button>
        </div>
      </div>

      <div className="px-4 py-5 md:px-[clamp(20px,4vw,54px)] md:py-6">
        {mode === "credits" ? (
          <div className="max-w-3xl">
            {/* Hero card -- same navy/blue/purple gradient family as the
                Dashboard's Mali hero card (src/app/app/page.tsx) and the
                sidebar/primary-button gradients, for one consistent
                "gradient hero" look app-wide. Decorative ring echoes the
                mockup's .credit-orbit (concentric circles around the same
                balance number), aria-hidden since it's purely visual. */}
            <div
              className="relative mb-4 flex items-center justify-between overflow-hidden rounded-[18px] px-6 py-6"
              style={{
                background:
                  "radial-gradient(circle at 85% 15%, #6557e8 0%, transparent 34%), linear-gradient(120deg, #071c67 0%, #075bdc 58%, #3f3bcf 100%)",
              }}
            >
              <div>
                <div
                  className="mb-1.5 text-[10.5px] font-bold uppercase tracking-[0.06em]"
                  style={{ color: "#b9d9d2" }}
                >
                  เครดิตของคุณ
                </div>
                <div
                  className="text-[36px] leading-none text-white"
                  style={{ fontFamily: "monospace", fontWeight: 700 }}
                >
                  {balance === null ? "…" : balance.toLocaleString("th-TH")}{" "}
                  <span className="text-[15px] font-normal" style={{ color: "#d9e7e4" }}>
                    เครดิต
                  </span>
                </div>
                <p className="mt-2 text-[12px]" style={{ color: "#d9e7e4" }}>
                  เติมครั้งเดียว ใช้ได้จนกว่าจะหมด ไม่มีวันหมดอายุ
                </p>
              </div>

              <div
                aria-hidden
                className="relative hidden shrink-0 items-center justify-center rounded-full sm:flex"
                style={{
                  width: 110,
                  height: 110,
                  border: "1px solid rgba(255,255,255,0.18)",
                }}
              >
                <div
                  className="absolute rounded-full"
                  style={{
                    inset: -16,
                    border: "1px solid rgba(255,255,255,0.1)",
                  }}
                />
                <span
                  className="text-[24px] font-bold text-white"
                  style={{ fontFamily: "monospace" }}
                >
                  {balance === null ? "…" : balance.toLocaleString("th-TH")}
                </span>
              </div>
            </div>

            <div className="mb-4 rounded-[11px] border border-owner-border bg-owner-plane px-3.5 py-2.5 text-xs text-[#687292]">
              เครดิตใช้ได้กับ Studio (สร้างรูปภาพ) ไม่มีวันหมดอายุ
              ซื้อเพิ่มได้ตลอดเวลา
            </div>

            <div className="mb-5 grid grid-cols-3 gap-3">
              {CREDIT_BUNDLES.map((bundle) => (
                <button
                  key={bundle.id}
                  type="button"
                  onClick={() => setSelectedBundle(bundle)}
                  className="relative rounded-[18px] bg-white p-4 text-left shadow-[0_10px_30px_rgba(16,25,54,0.04)]"
                  style={{
                    border:
                      selectedBundle?.id === bundle.id
                        ? "2px solid #C98500"
                        : "1px solid #DFE5F3",
                  }}
                >
                  {bundle.popular && (
                    <span className="absolute -top-2.5 left-4 rounded-full bg-[#C98500] px-2 py-0.5 text-[10px] font-medium text-white">
                      ยอดนิยม
                    </span>
                  )}
                  <div className="mb-1 flex items-center gap-1.5">
                    <span className="text-[#C98500]">●</span>
                    <span
                      className="text-lg font-semibold"
                      style={{ fontFamily: "monospace" }}
                    >
                      {bundle.credits.toLocaleString("th-TH")}
                    </span>
                  </div>
                  <div className="mb-2 text-xs text-[#687292]">
                    {bundle.note}
                  </div>
                  <div className="text-base font-medium text-[#101936]">
                    ฿{bundle.price.toLocaleString("th-TH")}
                  </div>
                </button>
              ))}
            </div>

            {selectedBundle && (
              <SlipUploadFlow
                tenantId={tenantId}
                requestType="credit"
                creditsOrPackageId={selectedBundle.id}
                amountBaht={selectedBundle.price}
                label={`เครดิต ${selectedBundle.credits.toLocaleString("th-TH")}`}
                onClose={() => setSelectedBundle(null)}
                onSuccess={() => void refreshBalanceAndPlan()}
              />
            )}
          </div>
        ) : (
          <div className="max-w-4xl">
            <div className="mb-4 text-xs text-[#687292]">
              แพ็กเกจปลดล็อกทีมงาน AI ตามแผนก — ยกเลิก/เปลี่ยนแพ็กเกจได้ทุกเดือน
            </div>

            <div className="mb-5 grid grid-cols-3 gap-3">
              {PACKAGES.map((pkg) => {
                const isCurrent = pkg.id === plan;

                return (
                  <div
                    key={pkg.id}
                    className="flex flex-col rounded-[18px] bg-white p-4 shadow-[0_10px_30px_rgba(16,25,54,0.04)]"
                    style={{
                      border: pkg.popular
                        ? "2px solid #0CA30C"
                        : "1px solid #DFE5F3",
                    }}
                  >
                    {pkg.popular && (
                      <span className="absolute -mt-6 ml-0 w-fit rounded-full bg-[#0CA30C] px-2 py-0.5 text-[10px] font-medium text-white">
                        ✦ แนะนำ
                      </span>
                    )}
                    <div className="mb-0.5 text-sm font-semibold text-[#101936]">
                      {pkg.name}
                    </div>
                    <div
                      className="mb-2 text-lg font-medium text-[#101936]"
                      style={{ fontFamily: "monospace" }}
                    >
                      {pkg.price === 0 ? "ฟรี" : `฿${pkg.priceLabel}`}
                    </div>
                    <div className="mb-3 flex-1 text-xs text-[#687292]">
                      {pkg.desc}
                    </div>

                    <div className="mb-4 space-y-1.5">
                      {ALL_DEPTS.map((dept) => {
                        const has = pkg.depts.includes(dept);
                        return (
                          <div
                            key={dept}
                            className="flex items-center gap-1.5 text-xs"
                          >
                            <span
                              style={{
                                color: has ? "#0CA30C" : "#CBD3E6",
                              }}
                            >
                              {has ? "✓" : "🔒"}
                            </span>
                            <span
                              style={{
                                color: has ? "#101936" : "#CBD3E6",
                              }}
                            >
                              {DEPT_LABEL[dept]}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    <button
                      type="button"
                      onClick={() => !isCurrent && setSelectedPackage(pkg)}
                      disabled={isCurrent}
                      className="w-full rounded-xl py-2 text-xs font-medium"
                      style={{
                        background: isCurrent ? "#E8EDFA" : "#101936",
                        color: isCurrent ? "#687292" : "#F3F6FF",
                      }}
                    >
                      {isCurrent ? "แพ็กเกจปัจจุบัน" : "อัพเกรด →"}
                    </button>
                  </div>
                );
              })}
            </div>

            {selectedPackage && (
              <SlipUploadFlow
                tenantId={tenantId}
                requestType="package"
                creditsOrPackageId={selectedPackage.id}
                amountBaht={selectedPackage.price}
                label={`แพ็กเกจ ${selectedPackage.name}`}
                onClose={() => setSelectedPackage(null)}
                onSuccess={() => void refreshBalanceAndPlan()}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
