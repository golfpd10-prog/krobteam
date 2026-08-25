export default function AdminPreviewNotice() {
  return (
    <div className="mx-auto max-w-2xl px-6 py-16 text-center">
      <div className="rounded-2xl border border-amber-200 bg-amber-50 px-6 py-8">
        <h2 className="text-lg font-bold text-amber-950">
          โหมดพรีวิวสำหรับแอดมิน
        </h2>

        <p className="mt-2 text-sm leading-6 text-amber-800">
          บัญชีแอดมินไม่ได้ผูกกับร้านค้าใดร้านหนึ่ง
          จึงไม่มีข้อมูลให้แสดงในหน้านี้ — เข้าสู่ระบบด้วยบัญชี Owner
          เพื่อดูข้อมูลจริงของร้านค้า
        </p>
      </div>
    </div>
  );
}
