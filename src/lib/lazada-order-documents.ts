import {
  getLazadaShopSyncContext,
  getOrder,
  updateShopCredentials,
} from "@/lib/commerce";
import { isLazadaSupportedDocType, type DocType } from "@/lib/commerce-types";
import { db } from "@/lib/db";
import {
  extractLazadaCountry,
  fetchLazadaOrderDocument,
  fetchLazadaOrderItems,
  refreshAccessToken,
  type LazadaOrderDocumentType,
  type LazadaTokenResponse,
} from "@/lib/lazada-open-platform";
import { saveMediaFile } from "@/lib/media-storage";

// Only the 2 clean matches out of Lazada's 3 doc types against our 4
// button concepts -- see this project's 2026-08-14 research + this
// feature's own report for the reasoning. carrierManifest is a
// carrier-facing pickup/handoff summary (small, ~1-2KB in the sample
// checked), not the customer-facing itemized note our own DOC_TYPE_
// DESCRIPTION already promises for "delivery" (ใบส่งของ -- "shop info,
// recipient, AND items shipped"), so it's deliberately left unmapped
// rather than forced onto a button whose established meaning it doesn't
// match. "picking" (ใบจัดเตรียมสินค้า) has no Lazada equivalent at all --
// it's a warehouse-internal document, not something a marketplace's
// order API would ever generate.
const DOC_TYPE_TO_LAZADA: Partial<Record<DocType, LazadaOrderDocumentType>> = {
  label: "shippingLabel",
  receipt: "invoice",
};

// Re-exported so callers only need one import for both the client-safe
// check and the server-only fetch below -- kept in lockstep with
// DOC_TYPE_TO_LAZADA above by construction (both are keyed off the same
// 2 doc types; see commerce-types.ts's own comment on this list).
export const isSupportedDocType = isLazadaSupportedDocType;

export type FetchOrderDocumentResult =
  | { ok: true; url: string; cached: boolean }
  | { ok: false; error: string };

/**
 * Reactive refresh, same shape as commerce-sync.ts's/lazada-product-
 * import.ts's callWithRefresh -- duplicated rather than shared since each
 * lives in its own on-demand-vs-sync domain and the wrapper is small.
 */
function makeCallWithRefresh(
  shopId: number,
  initialAccessToken: string,
  initialRefreshToken: string,
  country: string | undefined,
) {
  let accessToken = initialAccessToken;
  let refreshToken = initialRefreshToken;
  let hasRefreshed = false;

  return async function callWithRefresh<
    T extends { code?: string; message?: string },
  >(attempt: (token: string) => Promise<T>): Promise<T> {
    let result = await attempt(accessToken);

    if (result.code && result.code !== "0" && !hasRefreshed) {
      const refreshed = await refreshAccessToken({ refreshToken, country });

      accessToken = refreshed.accessToken;
      refreshToken = refreshed.refreshToken;
      hasRefreshed = true;

      await updateShopCredentials(shopId, JSON.stringify(refreshed.raw));

      result = await attempt(accessToken);
    }

    return result;
  };
}

/**
 * Fetches (or returns the already-cached copy of) one of the 2 supported
 * documents for an order. Cached in orders.issued_documents once fetched
 * -- Lazada's document content is static per order once shipped, so a
 * second click re-opens the saved file instead of re-calling Lazada.
 * Every failure path (unsupported doc type, non-Lazada order, Lazada
 * itself returning a non-"0" code -- including the untested SOF/seller-
 * fleet case) returns a normal `{ok: false, error}` result, never throws
 * -- this is expected to fail for some orders, not a bug when it does.
 */
export async function fetchOrderDocument(
  tenantId: number,
  orderId: number,
  docType: DocType,
): Promise<FetchOrderDocumentResult> {
  const lazadaDocType = DOC_TYPE_TO_LAZADA[docType];

  if (!lazadaDocType) {
    return {
      ok: false,
      error: `เอกสารประเภทนี้ยังไม่รองรับ (${docType})`,
    };
  }

  const order = await getOrder(tenantId, orderId);

  if (!order) {
    return { ok: false, error: "ไม่พบออเดอร์นี้" };
  }

  const cached = order.issuedDocuments[docType];

  if (cached) {
    return { ok: true, url: cached.url, cached: true };
  }

  if (order.shopPlatform !== "lazada" || !order.externalOrderId) {
    return {
      ok: false,
      error: "รองรับเฉพาะออเดอร์จาก Lazada ในตอนนี้",
    };
  }

  const context = await getLazadaShopSyncContext(order.shopId);

  if (!context || context.tenantId !== tenantId || !context.credentials) {
    return { ok: false, error: "ไม่พบข้อมูลการเชื่อมต่อ Lazada ของร้านนี้" };
  }

  const raw = JSON.parse(context.credentials) as LazadaTokenResponse;

  if (!raw.access_token || !raw.refresh_token) {
    return { ok: false, error: "ข้อมูลเชื่อมต่อ Lazada ไม่สมบูรณ์" };
  }

  const country = extractLazadaCountry(raw);
  const callWithRefresh = makeCallWithRefresh(
    order.shopId,
    raw.access_token,
    raw.refresh_token,
    country,
  );

  // order_item_ids aren't in our stored items JSONB snapshot (never
  // captured -- see commerce-sync.ts's buildOrderItems), so they're
  // fetched fresh here rather than needing a backfill of every existing
  // order just to add one field.
  const itemsResponse = await callWithRefresh((accessToken) =>
    fetchLazadaOrderItems({
      accessToken,
      country,
      orderIds: [Number(order.externalOrderId)],
    }),
  );

  if (itemsResponse.code && itemsResponse.code !== "0") {
    return {
      ok: false,
      error: `ดึงข้อมูลรายการสินค้าจาก Lazada ไม่สำเร็จ (${itemsResponse.code}: ${itemsResponse.message ?? "ไม่ทราบสาเหตุ"})`,
    };
  }

  const orderItemIds = (itemsResponse.data?.[0]?.order_items ?? []).map(
    (item) => item.order_item_id,
  );

  if (orderItemIds.length === 0) {
    return { ok: false, error: "ไม่พบรายการสินค้าของออเดอร์นี้บน Lazada" };
  }

  const documentResponse = await callWithRefresh((accessToken) =>
    fetchLazadaOrderDocument({
      accessToken,
      country,
      docType: lazadaDocType,
      orderItemIds,
    }),
  );

  if (documentResponse.code && documentResponse.code !== "0") {
    // Covers InsufficientPermission, the untested SOF/seller-fleet case,
    // and anything else Lazada might return -- surfaced verbatim rather
    // than guessed at, per-order/per-doc-type, not a page-level failure.
    return {
      ok: false,
      error: `Lazada ไม่สามารถออกเอกสารนี้ได้ (${documentResponse.code}: ${documentResponse.message ?? "ไม่ทราบสาเหตุ"})`,
    };
  }

  const file = documentResponse.data?.document?.file;

  if (!file) {
    return { ok: false, error: "Lazada ไม่ส่งไฟล์เอกสารกลับมา" };
  }

  const buffer = Buffer.from(file, "base64");

  const saved = await saveMediaFile({
    subdirectory: `orders/${tenantId}/documents`,
    filename: `${orderId}-${docType}.html`,
    data: buffer,
  });

  const issuedAt = new Date().toISOString();

  await db.query(
    `
      UPDATE orders
      SET issued_documents = issued_documents || jsonb_build_object($3::text, jsonb_build_object('url', $4::text, 'issuedAt', $5::text)),
          updated_at = NOW()
      WHERE id = $1 AND tenant_id = $2;
    `,
    [orderId, tenantId, docType, saved.url, issuedAt],
  );

  return { ok: true, url: saved.url, cached: false };
}
