"use client";

import { useEffect, useState } from "react";

import Skeleton from "@/components/ui/Skeleton";
import {
  DOC_TYPE_LABEL,
  DOC_TYPE_VALUES,
  isLazadaSupportedDocType,
  SHOP_PLATFORM_LABEL,
  type DocType,
  type Order,
} from "@/lib/commerce-types";
import type { CompanyInfo } from "@/lib/owner-tenant";

function formatBaht(amount: number): string {
  return `${amount.toLocaleString("th-TH")} บาท`;
}

const DOC_TYPE_DESCRIPTION: Record<DocType, string> = {
  label: "ที่อยู่ผู้ส่ง/ผู้รับ เลขคำสั่งซื้อ และช่องสำหรับบาร์โค้ด/QR ขนส่ง",
  picking: "รายการสินค้าและจำนวนที่ต้องจัดเตรียมก่อนแพ็ก",
  delivery: "ข้อมูลร้าน ผู้รับ และรายการสินค้าที่จัดส่ง",
  receipt: "ข้อมูลร้าน (รวมเลขผู้เสียภาษี) รายการสินค้า ราคา และยอดรวม",
};

// Round 6: Owner decided document settings starts as a settings/preview
// UI, not real PDF generation (same open question Round 5 left -- see
// commerce.ts's DocType comment). Renders against the tenant's real
// Company profile (companyInfo) and the tenant's most recent real order
// (sampleOrder) rather than fabricated placeholder data, so what the
// Owner sees here is honest about what a real document would actually
// contain -- but this is still visual-only, no PDF/print output exists
// (same "don't overclaim" discipline as the disabled buttons below).
function DocumentTemplatePreview({
  docType,
  companyInfo,
  order,
}: {
  docType: DocType;
  companyInfo: CompanyInfo | null;
  order: Order | null;
}) {
  const shopName = companyInfo?.tenantName ?? "ชื่อร้านของคุณ";
  const shopAddress = companyInfo?.address ?? "ที่อยู่ร้าน (ยังไม่ได้กรอกใน Company)";
  const shopPhone = companyInfo?.contactPhone;
  const taxId = companyInfo?.taxId;

  const orderLabel = order
    ? order.externalOrderId
      ? `#${order.externalOrderId}`
      : `#${order.id}`
    : "#ตัวอย่าง-001";
  const customerName = order?.customerName ?? "ชื่อลูกค้า (ตัวอย่าง)";
  const items = order?.items ?? [
    { name: "สินค้าตัวอย่าง", variantLabel: null, quantity: 1, unitPrice: 0 },
  ];

  return (
    <div className="rounded-xl border border-[#DFE5F3] bg-white p-4 text-xs text-[#101936]">
      {!order && (
        <p className="mb-3 rounded-lg bg-[#F3F6FF] px-2.5 py-1.5 text-[11px] text-[#687292]">
          ยังไม่มีออเดอร์จริงในระบบ — ตัวอย่างนี้ใช้ข้อมูลจำลอง
        </p>
      )}

      <div className="mb-2 flex items-center justify-between">
        <div className="font-bold">{shopName}</div>
        <div className="text-[11px] text-[#687292]">{orderLabel}</div>
      </div>
      <div className="mb-3 text-[11px] text-[#687292]">
        {shopAddress}
        {shopPhone && ` · โทร ${shopPhone}`}
        {docType === "receipt" && taxId && ` · เลขผู้เสียภาษี ${taxId}`}
      </div>

      {docType === "label" && (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[10px] font-bold text-[#687292]">
              ผู้ส่ง
            </div>
            <div>{shopName}</div>
          </div>
          <div>
            <div className="text-[10px] font-bold text-[#687292]">
              ผู้รับ
            </div>
            <div>{customerName}</div>
            <div className="text-[#687292]">
              (ที่อยู่จัดส่ง — ข้อมูลจากลูกค้า)
            </div>
          </div>
          <div className="col-span-2 mt-1 flex h-12 items-center justify-center rounded-lg border border-dashed border-[#CBD3E6] text-[10px] text-[#9AA5C7]">
            ▤▥▤ พื้นที่บาร์โค้ด/QR ขนส่ง (ยังไม่เปิดใช้งาน)
          </div>
        </div>
      )}

      {docType !== "label" && (
        <>
          {docType !== "picking" && (
            <div className="mb-2">
              <span className="text-[10px] font-bold text-[#687292]">
                ลูกค้า:{" "}
              </span>
              {customerName}
            </div>
          )}

          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="border-b border-[#DFE5F3] text-left text-[#687292]">
                <th className="pb-1 font-medium">รายการ</th>
                <th className="pb-1 text-right font-medium">จำนวน</th>
                {docType === "receipt" && (
                  <th className="pb-1 text-right font-medium">ราคา</th>
                )}
              </tr>
            </thead>
            <tbody>
              {items.map((item, index) => (
                <tr key={index} className="border-b border-[#F3F6FF]">
                  <td className="py-1">
                    {item.name}
                    {item.variantLabel && ` (${item.variantLabel})`}
                  </td>
                  <td className="py-1 text-right">{item.quantity}</td>
                  {docType === "receipt" && (
                    <td className="py-1 text-right" style={{ fontFamily: "monospace" }}>
                      {formatBaht(item.unitPrice * item.quantity)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>

          {docType === "receipt" && order && (
            <div className="mt-2 text-right font-bold">
              ยอดรวม: {formatBaht(order.totalAmount)}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// UI-only stub (2026-08-05): shows the real orders that need a shipping
// label, but "พิมพ์ใบจัดส่ง"/QR/barcode generation itself isn't built --
// @react-pdf/renderer, bwip-js, and qrcode were added as dependencies plus
// Thai fonts committed to src/lib/pdf/fonts/ (see 56287ee), but no route or
// lib ever calls them. Buttons here are disabled and labeled honestly
// rather than pretending the feature exists (see Owner's plan-based
// upgrade-required convention -- don't overclaim what's actually built).
const NEEDS_ACTION_STATUSES: Order["status"][] = ["to_print", "awaiting_pickup"];

export default function CommerceShippingTab({
  tenantId,
  companyInfo,
}: {
  tenantId: number;
  companyInfo: CompanyInfo | null;
}) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [sampleOrder, setSampleOrder] = useState<Order | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [expandedDocType, setExpandedDocType] = useState<DocType | null>(
    null,
  );
  // Same shape as CommerceOrdersTab.tsx's DocumentButtons wiring -- one
  // active fetch at a time, one error per order.
  const [fetchingOrderId, setFetchingOrderId] = useState<number | null>(
    null,
  );
  const [documentErrors, setDocumentErrors] = useState<
    Record<number, string>
  >({});

  useEffect(() => {
    let isCancelled = false;

    async function load() {
      setIsLoading(true);
      setLoadError(false);

      try {
        const response = await fetch(
          `/api/app/commerce/orders?tenantId=${tenantId}`,
          { cache: "no-store" },
        );

        if (isCancelled) {
          return;
        }

        if (!response.ok) {
          setLoadError(true);
          return;
        }

        const body = (await response.json()) as { orders: Order[] };

        if (!isCancelled) {
          setOrders(
            body.orders.filter((order) =>
              NEEDS_ACTION_STATUSES.includes(order.status),
            ),
          );
          // Document-template preview below needs *some* real order to
          // render against -- the most recent order overall (not filtered
          // to NEEDS_ACTION_STATUSES) so a preview is still available even
          // when nothing is currently awaiting shipping.
          setSampleOrder(body.orders[0] ?? null);
        }
      } catch {
        if (!isCancelled) {
          setLoadError(true);
        }
      } finally {
        if (!isCancelled) {
          setIsLoading(false);
        }
      }
    }

    void load();

    return () => {
      isCancelled = true;
    };
  }, [tenantId, reloadKey]);

  // "พิมพ์ใบจัดส่ง" specifically means the shipping label -- always
  // docType "label" here, not a generic any-document fetch (that's what
  // CommerceOrdersTab.tsx's DocumentButtons grid is for, receipt
  // included). Same fetch/open/error shape as that component's
  // handleFetchDocument -- duplicated rather than shared since these are
  // two different components with their own local order state.
  async function handleFetchLabel(order: Order) {
    setFetchingOrderId(order.id);
    setDocumentErrors((prev) => {
      const next = { ...prev };
      delete next[order.id];
      return next;
    });

    try {
      const response = await fetch(
        `/api/app/commerce/orders/${order.id}/documents`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ docType: "label" }),
        },
      );

      const body = (await response.json()) as {
        url?: string;
        error?: string;
      };

      if (!response.ok || !body.url) {
        setDocumentErrors((prev) => ({
          ...prev,
          [order.id]: body.error || "โหลดเอกสารไม่สำเร็จ",
        }));
        return;
      }

      const url = body.url;

      window.open(url, "_blank", "noopener,noreferrer");

      setOrders((prev) =>
        prev.map((existing) =>
          existing.id === order.id
            ? {
                ...existing,
                issuedDocuments: {
                  ...existing.issuedDocuments,
                  label: { url, issuedAt: new Date().toISOString() },
                },
              }
            : existing,
        ),
      );
    } catch {
      setDocumentErrors((prev) => ({
        ...prev,
        [order.id]: "เกิดข้อผิดพลาดในการเชื่อมต่อ",
      }));
    } finally {
      setFetchingOrderId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-dashed border-[#CBD3E6] bg-white p-4 text-xs text-[#687292]">
        ระบบพิมพ์ใบจัดส่ง/QR/บาร์โค้ดอัตโนมัติยังอยู่ระหว่างพัฒนา —
        รายการด้านล่างคือออเดอร์ที่รอดำเนินการจัดส่งจริงจากระบบ
        แต่ยังต้องพิมพ์เอกสารด้วยช่องทางอื่นไปก่อน
      </div>

      <div className="rounded-2xl border border-[#DFE5F3] bg-white">
        {isLoading && (
          <div className="space-y-2 p-4">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        )}

        {!isLoading && loadError && (
          <div className="flex flex-col items-center gap-2 p-4 text-center text-xs text-[#687292]">
            <p>โหลดออเดอร์ไม่สำเร็จ ลองใหม่อีกครั้ง</p>
            <button
              type="button"
              onClick={() => setReloadKey((key) => key + 1)}
              className="rounded-lg border border-[#DFE5F3] px-3 py-1.5 font-semibold text-[#146BFF]"
            >
              ลองอีกครั้ง
            </button>
          </div>
        )}

        {!isLoading && !loadError && orders.length === 0 && (
          <p className="p-4 text-xs text-[#687292]">
            ไม่มีออเดอร์ที่รอจัดส่ง
          </p>
        )}

        {!isLoading &&
          !loadError &&
          orders.map((order) => {
            const labelSupported =
              isLazadaSupportedDocType("label") &&
              order.shopPlatform === "lazada";
            const labelIssued = Boolean(order.issuedDocuments.label);
            const isFetching = fetchingOrderId === order.id;

            return (
              <div
                key={order.id}
                className="flex flex-wrap items-center gap-3 border-b border-[#DFE5F3] px-4 py-3 last:border-b-0"
              >
                <div className="min-w-[160px] flex-1">
                  <div className="text-sm font-medium text-[#101936]">
                    {order.customerName ?? "ลูกค้าไม่ระบุชื่อ"}
                  </div>
                  <div className="text-xs text-[#687292]">
                    {SHOP_PLATFORM_LABEL[order.shopPlatform]} · {order.shopName}
                    {order.externalOrderId && ` · #${order.externalOrderId}`}
                  </div>
                  {documentErrors[order.id] ? (
                    <div className="mt-0.5 text-[11px] font-medium text-owner-critical">
                      {documentErrors[order.id]}
                    </div>
                  ) : null}
                </div>

                <div className="min-w-[100px] text-xs text-[#687292]">
                  {order.courier ?? "ยังไม่ระบุขนส่ง"}
                </div>

                {/* color is inline -- see CommerceView.tsx's tab-button
                    comment: globals.css's unlayered `button { color: inherit }`
                    reset beats any Tailwind text-* class on a <button>. --
                    "พิมพ์ใบจัดส่ง" is real now (fetches Lazada's real
                    shippingLabel document), "สร้าง QR/บาร์โค้ด" stays a
                    stub -- Lazada has no standalone barcode-only endpoint,
                    the barcode is embedded inside the label document
                    itself, not a separate fetchable thing. */}
                <button
                  type="button"
                  disabled={!labelSupported || isFetching}
                  title={labelSupported ? undefined : "ฟีเจอร์นี้ยังไม่เปิดใช้งาน"}
                  onClick={
                    labelSupported ? () => void handleFetchLabel(order) : undefined
                  }
                  className={[
                    "rounded-full border px-2 py-1 text-[11px] font-medium",
                    labelSupported ? "" : "cursor-not-allowed opacity-60",
                    labelIssued
                      ? "border-[#0CA30C]/30 bg-[#E7F7E6]"
                      : "border-[#DFE5F3]",
                  ].join(" ")}
                  style={{ color: labelIssued ? "#0CA30C" : "#687292" }}
                >
                  {isFetching
                    ? "กำลังโหลด..."
                    : labelSupported
                      ? "พิมพ์ใบจัดส่ง"
                      : "พิมพ์ใบจัดส่ง (เร็วๆ นี้)"}
                </button>

                <button
                  type="button"
                  disabled
                  title="ฟีเจอร์นี้ยังไม่เปิดใช้งาน"
                  className="cursor-not-allowed rounded-full border border-[#DFE5F3] px-2 py-1 text-[11px] font-medium opacity-60"
                  style={{ color: "#687292" }}
                >
                  สร้าง QR/บาร์โค้ด (เร็วๆ นี้)
                </button>
              </div>
            );
          })}
      </div>

      <div>
        <div className="mb-1 text-sm font-semibold text-[#101936]">
          เทมเพลตเอกสาร
        </div>
        <div className="mb-3 text-xs text-[#687292]">
          ดูตัวอย่างหน้าตาเอกสารแต่ละประเภทก่อน — ยังไม่สามารถออกไฟล์จริงได้ในตอนนี้
        </div>

        <div className="space-y-2">
          {DOC_TYPE_VALUES.map((docType) => {
            const isExpanded = expandedDocType === docType;

            return (
              <div
                key={docType}
                className="rounded-2xl border border-[#DFE5F3] bg-white"
              >
                <button
                  type="button"
                  onClick={() =>
                    setExpandedDocType((current) =>
                      current === docType ? null : docType,
                    )
                  }
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
                >
                  <div>
                    <div className="text-sm font-medium text-[#101936]">
                      {DOC_TYPE_LABEL[docType]}
                    </div>
                    <div className="text-[11px] text-[#687292]">
                      {DOC_TYPE_DESCRIPTION[docType]}
                    </div>
                  </div>
                  <span aria-hidden className="text-[#687292]">
                    {isExpanded ? "▲" : "▼"}
                  </span>
                </button>

                {isExpanded && (
                  <div className="border-t border-[#DFE5F3] p-4">
                    <DocumentTemplatePreview
                      docType={docType}
                      companyInfo={companyInfo}
                      order={sampleOrder}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
