"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type StepKey = "businessDescription" | "shippingPolicy" | "faq";

const STEPS: {
  key: StepKey;
  title: string;
  description: string;
  placeholder: string;
}[] = [
  {
    key: "businessDescription",
    title: "ร้านของคุณขายอะไร",
    description: "เล่าคร่าวๆ ว่าร้านของคุณขายสินค้าหรือให้บริการอะไรบ้าง",
    placeholder: "เช่น ร้านกาแฟและเบเกอรี่ เปิดทุกวัน 8:00-18:00 น. ...",
  },
  {
    key: "shippingPolicy",
    title: "นโยบายจัดส่ง-คืนสินค้า",
    description: "ถ้ามีนโยบายจัดส่งหรือคืนสินค้า สามารถใส่ไว้ได้ (ข้ามได้ถ้ายังไม่มี)",
    placeholder: "เช่น จัดส่งฟรีเมื่อสั่งซื้อครบ 500 บาท รับคืนสินค้าภายใน 7 วัน ...",
  },
  {
    key: "faq",
    title: "คำถามที่ลูกค้าถามบ่อย",
    description: "คำถามที่ลูกค้ามักถามบ่อยๆ และคำตอบ (ถ้ามี)",
    placeholder: "เช่น ถาม: มีที่จอดรถไหม? ตอบ: มีค่ะ จอดได้ 10 คัน ...",
  },
];

export default function OnboardingWizard() {
  const router = useRouter();
  const [stepIndex, setStepIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<StepKey, string>>({
    businessDescription: "",
    shippingPolicy: "",
    faq: "",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const step = STEPS[stepIndex];
  const isLastStep = stepIndex === STEPS.length - 1;

  async function handleSkip() {
    setIsSubmitting(true);
    setError(null);

    try {
      await fetch("/api/app/onboarding/skip", { method: "POST" });
      router.push("/app");
      router.refresh();
    } catch {
      setError("เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง");
      setIsSubmitting(false);
    }
  }

  async function handleNext() {
    if (!isLastStep) {
      setStepIndex((current) => current + 1);
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      const response = await fetch("/api/app/onboarding/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(answers),
      });

      if (!response.ok) {
        throw new Error("บันทึกข้อมูลไม่สำเร็จ");
      }

      router.push("/app");
      router.refresh();
    } catch {
      setError("เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง");
      setIsSubmitting(false);
    }
  }

  if (!step) {
    return null;
  }

  return (
    <div className="w-full max-w-lg rounded-[16px] border border-owner-border bg-owner-surface p-7 shadow-sm">
      <div className="mb-5 flex items-center gap-1.5">
        {STEPS.map((s, index) => (
          <div
            key={s.key}
            className={`h-1.5 flex-1 rounded-full ${
              index <= stepIndex ? "bg-owner-brand" : "bg-owner-border"
            }`}
          />
        ))}
      </div>

      <p className="text-[12px] font-semibold text-owner-ink-2">
        ขั้นตอนที่ {stepIndex + 1} จาก {STEPS.length}
      </p>

      <h1 className="mt-1 text-[18px] font-bold text-owner-ink">{step.title}</h1>

      <p className="mt-1.5 text-[13px] leading-6 text-owner-ink-2">
        {step.description}
      </p>

      <textarea
        rows={6}
        value={answers[step.key]}
        onChange={(event) =>
          setAnswers((current) => ({ ...current, [step.key]: event.target.value }))
        }
        placeholder={step.placeholder}
        disabled={isSubmitting}
        className="mt-4 w-full rounded-lg border border-owner-border px-3 py-2.5 text-[13.5px] outline-none focus:border-owner-brand"
      />

      {error ? (
        <p className="mt-3 text-[13px] font-semibold text-red-700">{error}</p>
      ) : null}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-y-2">
        <button
          type="button"
          onClick={() => void handleSkip()}
          disabled={isSubmitting}
          className="text-[13px] font-semibold text-owner-ink-2 hover:text-owner-ink disabled:opacity-50"
        >
          ข้ามขั้นตอนนี้
        </button>

        <div className="flex gap-2">
          {stepIndex > 0 ? (
            <button
              type="button"
              onClick={() => setStepIndex((current) => current - 1)}
              disabled={isSubmitting}
              className="rounded-lg border border-owner-border px-4 py-2 text-[13px] font-semibold text-owner-ink hover:bg-owner-plane disabled:opacity-50"
            >
              ย้อนกลับ
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => void handleNext()}
            disabled={isSubmitting}
            className="rounded-lg bg-owner-brand px-4 py-2 text-[13px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {isSubmitting
              ? "กำลังบันทึก..."
              : isLastStep
                ? "เสร็จสิ้น"
                : "ถัดไป"}
          </button>
        </div>
      </div>
    </div>
  );
}
