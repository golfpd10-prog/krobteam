"use client";

export default function StudioAutoEditTab() {
  return (
    <div className="flex h-[600px] flex-col items-center justify-center gap-3 rounded-[18px] border border-[#DFE5F3] bg-white shadow-[0_10px_30px_rgba(16,25,54,0.04)] px-6 text-center">
      <p className="text-[15px] font-semibold text-[#101936]">
        ตัดต่ออัตโนมัติ
      </p>

      <p className="max-w-[420px] text-[13px] text-[#687292]">
        อัปโหลดคลิปดิบ แล้วให้ AI ถอดเสียงพูดและตัดต่อให้อัตโนมัติ
        — ฟีเจอร์นี้ยังไม่เปิดใช้งาน เพราะยังไม่มีระบบแปลงเสียงเป็นข้อความ
        (speech-to-text) เชื่อมต่ออยู่
      </p>

      <button
        type="button"
        disabled
        title="เร็วๆ นี้"
        className="cursor-not-allowed rounded-[14px] bg-[#146BFF] px-5 py-2.5 text-[13.5px] font-semibold text-white opacity-50"
      >
        เริ่มตัดต่อ
      </button>
    </div>
  );
}
