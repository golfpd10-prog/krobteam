"use client";

import { useRef, useState } from "react";

// Real bank account for manual transfer -- confirmed directly by the
// Owner in chat (matches the masked account (...4332...) already
// confirmed against a real verified transfer via SlipOK during testing).
// No QR code image is shown -- generating a real scannable PromptPay QR
// needs the correct PromptPay payload spec, which wasn't available; a
// wrong/fabricated QR could send an Owner's real money to the wrong place,
// so this shows only the account number for manual transfer instead.
const BANK_NAME = "กสิกรไทย";
const ACCOUNT_NUMBER = "215-8-74332-1";
const ACCOUNT_NAME = "บริษัท สุขศรีกิจ จำกัด";

type FlowStep = "pay" | "checking" | "success" | "error";

export default function SlipUploadFlow({
  tenantId,
  requestType,
  creditsOrPackageId,
  amountBaht,
  label,
  onClose,
  onSuccess,
}: {
  tenantId: number;
  requestType: "credit" | "package";
  creditsOrPackageId: string;
  amountBaht: number;
  label: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [step, setStep] = useState<FlowStep>("pay");
  const [copied, setCopied] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function handleFileSelected(file: File | null) {
    if (!file) {
      return;
    }

    setStep("checking");

    try {
      const formData = new FormData();
      formData.append("tenantId", String(tenantId));
      formData.append("requestType", requestType);
      formData.append("creditsOrPackageId", creditsOrPackageId);
      formData.append("amountBaht", String(amountBaht));
      formData.append("file", file);

      const response = await fetch(
        "/api/app/billing/topup/verify-slip",
        { method: "POST", body: formData },
      );

      const body = (await response.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
        creditsAdded?: number;
        balance?: number;
        plan?: string;
      };

      if (response.ok && body.ok) {
        setSuccessMessage(
          requestType === "credit"
            ? `เติมเครดิต ${body.creditsAdded?.toLocaleString("th-TH")} เข้าบัญชีแล้ว (คงเหลือ ${body.balance?.toLocaleString("th-TH")})`
            : `อัพเกรดเป็นแพ็กเกจ ${body.plan} สำเร็จแล้ว`,
        );
        setStep("success");
        onSuccess();
      } else {
        setErrorMessage(
          body.message ?? body.error ?? "ตรวจสอบสลิปไม่สำเร็จ",
        );
        setStep("error");
      }
    } catch {
      setErrorMessage("เชื่อมต่อไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
      setStep("error");
    }
  }

  if (step === "checking") {
    return (
      <div className="rounded-[18px] p-6 text-center border border-[#DFE5F3] bg-white shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
        <div className="mb-3 flex justify-center gap-1.5">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="h-2 w-2 animate-bounce rounded-full bg-[#C98500]"
              style={{ animationDelay: `${i * 0.15}s` }}
            />
          ))}
        </div>
        <div className="mb-1 text-sm font-medium text-[#101936]">
          กำลังตรวจสอบสลิปกับธนาคาร...
        </div>
        <div className="text-xs text-[#687292]">
          ปกติใช้เวลาไม่เกิน 5 วินาที
        </div>
      </div>
    );
  }

  if (step === "success") {
    return (
      <div className="rounded-[18px] border border-owner-good bg-owner-good-bg p-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white text-[22px] text-owner-good">
          ✓
        </div>
        <div className="mb-1 text-sm font-medium text-owner-good">
          ยืนยันสำเร็จ — เติมให้ทันทีแล้ว
        </div>
        <div className="mb-4 text-xs text-[#687292]">{successMessage}</div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg bg-[#0CA30C] px-4 py-2 text-xs font-medium text-white"
        >
          เสร็จสิ้น
        </button>
      </div>
    );
  }

  if (step === "error") {
    return (
      <div className="rounded-[18px] border border-owner-critical bg-owner-critical-bg p-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white text-[22px] text-owner-critical">
          ✕
        </div>
        <div className="mb-1 text-sm font-medium text-owner-critical">
          ตรวจสอบสลิปไม่ผ่าน
        </div>
        <div className="mb-4 text-xs text-[#687292]">{errorMessage}</div>
        <div className="flex justify-center gap-2">
          <button
            type="button"
            onClick={() => setStep("pay")}
            className="rounded-lg bg-[#101936] px-4 py-2 text-xs font-medium text-white"
          >
            ลองใหม่อีกครั้ง
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#DFE5F3] px-4 py-2 text-xs font-medium text-[#687292]"
          >
            ยกเลิก
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-[18px] border border-[#DFE5F3] bg-white p-5 shadow-[0_10px_30px_rgba(16,25,54,0.04)]">
      <div className="mb-1 text-sm font-medium text-[#101936]">
        ชำระเงิน
      </div>
      <div className="mb-4 text-xs text-[#687292]">
        {label} — ยอดชำระ{" "}
        <span className="font-semibold text-[#101936]">
          ฿{amountBaht.toLocaleString("th-TH")}
        </span>
      </div>

      <div className="mb-4 rounded-xl bg-[#F3F6FF] p-4">
        <div className="mb-1 text-xs text-[#687292]">โอนเข้าบัญชี</div>
        <div className="flex items-center gap-1.5">
          <span
            className="text-sm font-medium"
            style={{ fontFamily: "monospace" }}
          >
            {ACCOUNT_NUMBER}
          </span>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(
                ACCOUNT_NUMBER.replace(/-/g, ""),
              );
              setCopied(true);
            }}
            className="text-[11px] font-semibold text-[#0CA30C]"
          >
            {copied ? "คัดลอกแล้ว" : "คัดลอก"}
          </button>
        </div>
        <div className="text-[11px] text-[#687292]">
          ธ.{BANK_NAME} · {ACCOUNT_NAME}
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(event) =>
          void handleFileSelected(event.target.files?.[0] ?? null)
        }
      />

      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-[#CBD3E6] bg-[#E8EDFA] py-2.5 text-sm font-medium text-[#101936]"
      >
        ⬆ แนบสลิปการโอนเงิน
      </button>

      <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-[#687292]">
        <span className="text-[#C98500]">✦</span> ระบบตรวจสอบกับธนาคารจริงอัตโนมัติ
        เติมให้ทันที ไม่ต้องรอแอดมิน
      </div>
    </div>
  );
}
