"use client";

export default function StudioAutoEditTab() {
  return (
    <div className="flex h-[600px] flex-col items-center justify-center gap-3 rounded-[14px] border border-owner-border bg-owner-surface px-6 text-center">
      <p className="text-[15px] font-semibold text-owner-ink">
        ตัดต่ออัตโนมัติ
      </p>

      <p className="max-w-[420px] text-[13px] text-owner-ink-2">
        อัปโหลดคลิปดิบ แล้วให้ AI ถอดเสียงพูดและตัดต่อให้อัตโนมัติ
        — ฟีเจอร์นี้ยังไม่เปิดใช้งาน เพราะยังไม่มีระบบแปลงเสียงเป็นข้อความ
        (speech-to-text) เชื่อมต่ออยู่
      </p>

      <button
        type="button"
        disabled
        title="เร็วๆ นี้"
        className="cursor-not-allowed rounded-[10px] bg-owner-brand px-5 py-2.5 text-[13.5px] font-semibold text-white opacity-50"
      >
        เริ่มตัดต่อ
      </button>
    </div>
  );
}
