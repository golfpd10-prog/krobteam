import { NextRequest, NextResponse } from "next/server";

import { addCredits } from "@/lib/credits";
import { db } from "@/lib/db";
import { saveMediaFile } from "@/lib/media-storage";
import {
  resolveAuthorizedTenantId,
  TenantScopeError,
} from "@/lib/owner-scope";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp"]);

// Server-side source of truth for prices -- matches
// credits-packages-mockup.jsx's CREDIT_BUNDLES/PACKAGES exactly. The
// frontend's amountBaht is never trusted blindly: it must equal this
// table's price for the given creditsOrPackageId, or the request is
// rejected before ever calling SlipOK. 'starter' isn't purchasable (it's
// the free default every tenant already starts on).
const CREDIT_BUNDLE_PRICES_BAHT: Record<string, number> = {
  "100": 190,
  "300": 490,
  "700": 990,
};

const PACKAGE_PRICES_BAHT: Record<string, number> = {
  growth: 1490,
  business: 3990,
};

type SlipOkReceiverAccount = {
  type: string | null;
  value: string | null;
};

type SlipOkResponse = {
  success: boolean;
  data?: {
    success: boolean;
    message: string;
    transRef: string;
    receivingBank: string;
    amount: number;
    receiver: {
      displayName: string | null;
      name: string | null;
      account: SlipOkReceiverAccount;
    };
  };
  message?: string;
};

function getFileExtension(fileName: string): string {
  const parts = fileName.toLowerCase().split(".");
  return parts.length < 2 ? "" : (parts.at(-1) ?? "");
}

function parsePositiveInteger(value: unknown): number | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();

  if (!/^\d+$/.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);

  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parsePositiveAmount(value: unknown): number | null {
  if (typeof value !== "string") {
    return null;
  }

  const parsed = Number(value.trim());

  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

// SlipOK's own API only confirms a slip is an authentic real-bank
// transaction (see the raw responses recorded during manual testing --
// verifying the same slip twice, or a slip paid to a completely different
// company's account, both came back `success: true`). Everything else --
// does the amount match what we expect, did it land in *our* account, has
// this exact slip already been used -- is this application's job.
async function callSlipOk(
  fileBuffer: Buffer,
  fileName: string,
  expectedAmountBaht: number,
): Promise<{ ok: boolean; status: number; body: SlipOkResponse | null }> {
  const apiUrl = process.env.SLIPOK_API;
  const apiKey = process.env.SLIPOK_API_KEY;

  if (!apiUrl || !apiKey) {
    throw new Error("SlipOK is not configured (SLIPOK_API/SLIPOK_API_KEY)");
  }

  const formData = new FormData();
  formData.append(
    "files",
    new Blob([new Uint8Array(fileBuffer)]),
    fileName,
  );
  formData.append("amount", String(expectedAmountBaht));

  const response = await fetch(apiUrl, {
    method: "POST",
    headers: { "x-authorization": apiKey },
    body: formData,
  });

  let body: SlipOkResponse | null = null;

  try {
    body = (await response.json()) as SlipOkResponse;
  } catch {
    body = null;
  }

  return { ok: response.ok, status: response.status, body };
}

function digitsOnly(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

export async function POST(request: NextRequest) {
  let formData: FormData;

  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Validation error", message: "Invalid form data" },
      { status: 400 },
    );
  }

  const requestedTenantId = parsePositiveInteger(formData.get("tenantId"));

  let tenantId: number;

  try {
    const resolved = await resolveAuthorizedTenantId(requestedTenantId);
    tenantId = resolved.tenantId;
  } catch (scopeError) {
    if (scopeError instanceof TenantScopeError) {
      return NextResponse.json(
        { error: scopeError.message },
        { status: scopeError.status },
      );
    }
    throw scopeError;
  }

  const requestType = formData.get("requestType");

  if (requestType !== "credit" && requestType !== "package") {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "requestType must be 'credit' or 'package'",
      },
      { status: 400 },
    );
  }

  const creditsOrPackageIdEntry = formData.get("creditsOrPackageId");

  const creditsOrPackageId =
    typeof creditsOrPackageIdEntry === "string" &&
    creditsOrPackageIdEntry.trim()
      ? creditsOrPackageIdEntry.trim()
      : null;

  if (!creditsOrPackageId) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "creditsOrPackageId is required",
      },
      { status: 400 },
    );
  }

  const amountBaht = parsePositiveAmount(formData.get("amountBaht"));

  if (!amountBaht) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "amountBaht must be a positive number",
      },
      { status: 400 },
    );
  }

  // The submitted amountBaht is never trusted on its own -- it must match
  // this server's own price for the given bundle/package exactly, so a
  // tampered request (e.g. claiming a 990-baht bundle costs 1 baht)
  // fails here before SlipOK is ever called, regardless of what the slip
  // itself later turns out to show.
  const expectedPriceTable =
    requestType === "credit" ? CREDIT_BUNDLE_PRICES_BAHT : PACKAGE_PRICES_BAHT;
  const expectedPrice = expectedPriceTable[creditsOrPackageId];

  if (expectedPrice === undefined) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: `ไม่รู้จัก ${requestType === "credit" ? "bundle เครดิต" : "แพ็กเกจ"} นี้`,
      },
      { status: 400 },
    );
  }

  if (Math.abs(expectedPrice - amountBaht) >= 0.01) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: `ยอดที่ส่งมา (${amountBaht.toLocaleString("th-TH")} บาท) ไม่ตรงกับราคาจริงของ${requestType === "credit" ? "bundle" : "แพ็กเกจ"}นี้ (${expectedPrice.toLocaleString("th-TH")} บาท)`,
      },
      { status: 400 },
    );
  }

  const fileEntry = formData.get("file");

  if (!(fileEntry instanceof File)) {
    return NextResponse.json(
      { error: "Validation error", message: "กรุณาแนบไฟล์สลิป" },
      { status: 400 },
    );
  }

  if (fileEntry.size === 0) {
    return NextResponse.json(
      { error: "Validation error", message: "ไฟล์ไม่มีข้อมูล" },
      { status: 400 },
    );
  }

  if (fileEntry.size > MAX_FILE_SIZE) {
    return NextResponse.json(
      { error: "Validation error", message: "ขนาดไฟล์ต้องไม่เกิน 10 MB" },
      { status: 400 },
    );
  }

  const extension = getFileExtension(fileEntry.name);

  if (!ALLOWED_EXTENSIONS.has(extension)) {
    return NextResponse.json(
      {
        error: "Validation error",
        message: "รองรับเฉพาะไฟล์ PNG, JPG หรือ WEBP",
      },
      { status: 400 },
    );
  }

  const fileBuffer = Buffer.from(await fileEntry.arrayBuffer());

  // Saved before calling SlipOK -- slip_image_url is part of the audit
  // trail regardless of whether verification ends up passing or failing.
  const savedSlip = await saveMediaFile({
    subdirectory: `billing/${tenantId}/slips`,
    filename: fileEntry.name,
    data: fileBuffer,
  });

  async function recordAttempt(
    status: "verified" | "failed",
    slipokResponse: unknown,
  ): Promise<void> {
    await db.query(
      `
        INSERT INTO topup_requests (
          tenant_id, request_type, amount_baht, credits_or_package_id,
          slip_image_url, verification_status, slipok_response, verified_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW());
      `,
      [
        tenantId,
        requestType,
        amountBaht,
        creditsOrPackageId,
        savedSlip.url,
        status,
        JSON.stringify(slipokResponse),
      ],
    );
  }

  let slipOkResult: { ok: boolean; status: number; body: SlipOkResponse | null };

  try {
    slipOkResult = await callSlipOk(
      fileBuffer,
      fileEntry.name,
      amountBaht,
    );
  } catch (error) {
    console.error("SlipOK call failed:", error);

    await recordAttempt("failed", {
      error: error instanceof Error ? error.message : "Unknown error",
    });

    return NextResponse.json(
      {
        error: "ตรวจสอบสลิปไม่สำเร็จ",
        message: "เชื่อมต่อระบบตรวจสอบสลิปไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
      },
      { status: 502 },
    );
  }

  const data = slipOkResult.body?.data;
  const slipAuthentic =
    slipOkResult.ok &&
    slipOkResult.body?.success === true &&
    data?.success === true;

  if (!slipAuthentic) {
    await recordAttempt("failed", slipOkResult.body);

    return NextResponse.json(
      {
        error: "สลิปไม่ผ่านการตรวจสอบ",
        message:
          slipOkResult.body?.message ??
          slipOkResult.body?.data?.message ??
          "ระบบตรวจสอบสลิปไม่ยืนยันว่าสลิปนี้เป็นรายการโอนเงินจริง",
      },
      { status: 400 },
    );
  }

  const amountMatches =
    Math.abs(data.amount - amountBaht) < 0.01;

  if (!amountMatches) {
    await recordAttempt("failed", slipOkResult.body);

    return NextResponse.json(
      {
        error: "ยอดเงินไม่ตรง",
        message: `ยอดเงินในสลิป (${data.amount.toLocaleString("th-TH")} บาท) ไม่ตรงกับยอดที่คาดไว้ (${amountBaht.toLocaleString("th-TH")} บาท)`,
      },
      { status: 400 },
    );
  }

  const expectedBank = process.env.SLIPOK_EXPECTED_RECEIVING_BANK ?? "";
  const expectedAccountSuffix =
    process.env.SLIPOK_EXPECTED_ACCOUNT_SUFFIX ?? "";

  const receiverBankMatches =
    !expectedBank || data.receivingBank === expectedBank;

  const receiverAccountMatches =
    !expectedAccountSuffix ||
    digitsOnly(data.receiver.account.value).includes(expectedAccountSuffix);

  if (!receiverBankMatches || !receiverAccountMatches) {
    await recordAttempt("failed", slipOkResult.body);

    return NextResponse.json(
      {
        error: "บัญชีผู้รับไม่ถูกต้อง",
        message:
          "สลิปนี้โอนไปยังบัญชีอื่น ไม่ใช่บัญชีของบริษัท กรุณาตรวจสอบบัญชีปลายทางอีกครั้ง",
      },
      { status: 400 },
    );
  }

  // Application-level duplicate check, ahead of the DB's own partial
  // unique index (topup_requests_verified_transref_idx) -- gives a clean
  // error message instead of surfacing a raw constraint-violation error if
  // this exact slip was already verified before. The unique index is what
  // actually closes the race window if two requests for the same slip land
  // at nearly the same time; this check alone would not.
  const duplicateCheck = await db.query<{ id: string }>(
    `
      SELECT id FROM topup_requests
      WHERE verification_status = 'verified'
        AND slipok_response -> 'data' ->> 'transRef' = $1
      LIMIT 1;
    `,
    [data.transRef],
  );

  if (duplicateCheck.rows.length > 0) {
    await recordAttempt("failed", slipOkResult.body);

    return NextResponse.json(
      {
        error: "สลิปซ้ำ",
        message: "สลิปนี้เคยถูกใช้เติมเครดิต/แพ็กเกจไปแล้ว ไม่สามารถใช้ซ้ำได้",
      },
      { status: 409 },
    );
  }

  try {
    await recordAttempt("verified", slipOkResult.body);
  } catch (error) {
    // Race: another request verified the same transRef between the SELECT
    // above and this INSERT -- the partial unique index rejects it here.
    // Postgres unique_violation is error code 23505.
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code: unknown }).code === "23505"
    ) {
      return NextResponse.json(
        {
          error: "สลิปซ้ำ",
          message:
            "สลิปนี้เคยถูกใช้เติมเครดิต/แพ็กเกจไปแล้ว ไม่สามารถใช้ซ้ำได้",
        },
        { status: 409 },
      );
    }

    throw error;
  }

  if (requestType === "credit") {
    const creditAmount = parsePositiveInteger(creditsOrPackageId);

    if (!creditAmount) {
      return NextResponse.json(
        {
          error: "Validation error",
          message: "creditsOrPackageId must be a positive integer for credit top-ups",
        },
        { status: 400 },
      );
    }

    const balance = await addCredits(tenantId, creditAmount, "topup");

    return NextResponse.json({
      ok: true,
      requestType: "credit",
      creditsAdded: creditAmount,
      balance,
    });
  }

  // 'package' request_type: updates tenants.plan directly -- there is no
  // enforcement anywhere yet that actually restricts Marketing/Marketplace
  // access based on this column (see the migration's own comment), so this
  // is the billing/tracking half only. Wiring real department gating to
  // this value is a separate, larger change than a billing route should
  // make on its own.
  const updatedTenant = await db.query<{ plan: string }>(
    `
      UPDATE tenants
      SET plan = $2
      WHERE id = $1
      RETURNING plan;
    `,
    [tenantId, creditsOrPackageId],
  );

  return NextResponse.json({
    ok: true,
    requestType: "package",
    packageId: creditsOrPackageId,
    packageApplied: true,
    plan: updatedTenant.rows[0]?.plan ?? creditsOrPackageId,
  });
}
