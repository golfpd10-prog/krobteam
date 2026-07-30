import type { Metadata } from "next";

import PublicLegalShell from "@/components/layout/PublicLegalShell";

export const metadata: Metadata = {
  title: "ติดต่อเรา | KrobTeam",
  description: "ช่องทางติดต่อ KrobTeam สำหรับผู้ใช้งานทั่วไปและผู้ตรวจสอบแอปพลิเคชัน",
};

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-base font-bold text-slate-950">{children}</h2>
  );
}

export default function ContactPage() {
  return (
    <PublicLegalShell title="ติดต่อเรา (Contact Us)" updatedAt="27 กรกฎาคม 2569">
      <p>
        KrobTeam ยินดีรับคำถาม ข้อเสนอแนะ
        และคำร้องขอที่เกี่ยวข้องกับการใช้งานระบบและข้อมูลส่วนบุคคล
      </p>

      <section className="space-y-2">
        <SectionHeading>1. สำหรับผู้ใช้งานทั่วไป</SectionHeading>
        <p>หากมีคำถามหรือพบปัญหาเกี่ยวกับ:</p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>การสมัครหรือเข้าสู่ระบบ</li>
          <li>การใช้งาน KrobTeam</li>
          <li>การเชื่อมต่อแพลตฟอร์มภายนอก</li>
          <li>แพ็กเกจหรือฟังก์ชันของระบบ</li>
          <li>นโยบายความเป็นส่วนตัว</li>
          <li>ข้อกำหนดการใช้งาน</li>
          <li>การเข้าถึง แก้ไข หรือลบข้อมูลส่วนบุคคล</li>
        </ul>
        <p>ติดต่อเราได้ที่:</p>
        <p>
          บริษัท สุขศรีกิจ จำกัด (Suksrikit Co., Ltd.)
          <br />
          42/14 หมู่บ้านบ้านกลางเมือง ลาดพร้าว101 สเตชั่น ถนนลาดพร้าว101 ซอย42 แขวงคลองจั่น
          เขตบางกะปิ กรุงเทพมหานคร 10240
          <br />
          เลขประจำตัวผู้เสียภาษี: 0745568009337
          <br />
          โทร.: 096-194-2419
          <br />
          อีเมล:{" "}
          <a
            href="mailto:contact@krobteam.com"
            className="font-semibold text-emerald-700 hover:underline"
          >
            contact@krobteam.com
          </a>
          <br />
          ประเทศ: ไทย
        </p>
        <p>
          เพื่อให้เราตรวจสอบคำขอได้รวดเร็วขึ้น โปรดระบุหัวข้ออีเมลให้ตรงกับเรื่องที่ต้องการติดต่อ
          เช่น:
        </p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>&quot;แจ้งปัญหาการใช้งาน&quot;</li>
          <li>&quot;คำถามเกี่ยวกับข้อมูลส่วนบุคคล&quot;</li>
          <li>&quot;ขอให้ลบข้อมูลส่วนบุคคล&quot;</li>
          <li>&quot;คำถามเกี่ยวกับบัญชีผู้ใช้งาน&quot;</li>
        </ul>
        <p>
          โปรดอย่าส่งรหัสผ่าน รหัสยืนยัน ข้อมูลบัตรเครดิต หรือข้อมูลสำคัญที่ไม่จำเป็นผ่านอีเมล
        </p>
      </section>

      <section className="space-y-2">
        <SectionHeading>2. สำหรับผู้ตรวจสอบแอปพลิเคชัน</SectionHeading>
        <p>
          หากติดต่อมาในฐานะผู้ตรวจสอบแอปพลิเคชันของ Meta, Facebook, Instagram, TikTok
          หรือแพลตฟอร์มอื่น และต้องการข้อมูลเพิ่มเติมเกี่ยวกับ:
        </p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>การใช้งานสิทธิ์หรือขอบเขตการเข้าถึงข้อมูล (Permissions/Scopes) ที่แอปขอ</li>
          <li>ขั้นตอนการทดสอบฟังก์ชัน</li>
          <li>บัญชีทดสอบ</li>
          <li>การจัดการข้อมูลผู้ใช้</li>
          <li>การลบข้อมูล</li>
          <li>การเชื่อมต่อหรือยกเลิกการเชื่อมต่อบัญชี</li>
          <li>วิดีโอหรือหลักฐานประกอบการตรวจสอบ</li>
        </ul>
        <p>
          โปรดส่งอีเมลมาที่:{" "}
          <a
            href="mailto:contact@krobteam.com"
            className="font-semibold text-emerald-700 hover:underline"
          >
            contact@krobteam.com
          </a>
        </p>
        <p>โดยระบุหัวข้อว่า: &quot;App Review Inquiry&quot;</p>
        <p>
          โปรดแจ้งชื่อแพลตฟอร์ม ชื่อแอป App ID หรือหมายเลขคำขอตรวจสอบ หากมี
          เพื่อให้เราตรวจสอบและตอบกลับได้ถูกต้อง
        </p>
      </section>

      <section className="space-y-2">
        <SectionHeading>3. ระยะเวลาตอบกลับ</SectionHeading>
        <p>
          โดยทั่วไปเราจะตอบกลับภายใน 2 วันทำการ หลังจากได้รับข้อมูลที่เพียงพอต่อการตรวจสอบคำขอ
        </p>
        <p>
          คำขอเกี่ยวกับข้อมูลส่วนบุคคลหรือการลบข้อมูลอาจต้องผ่านขั้นตอนยืนยันตัวตนก่อนดำเนินการ
          และจะเป็นไปตามระยะเวลาที่ระบุไว้ในหน้า{" "}
          <a
            href="/data-deletion"
            className="font-semibold text-emerald-700 hover:underline"
          >
            การลบข้อมูล
          </a>
        </p>
      </section>

      <section className="space-y-2">
        <SectionHeading>4. เอกสารที่เกี่ยวข้อง</SectionHeading>
        <p>โปรดดูข้อมูลเพิ่มเติมได้ที่:</p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <a
              href="/privacy"
              className="font-semibold text-emerald-700 hover:underline"
            >
              นโยบายความเป็นส่วนตัว
            </a>
          </li>
          <li>
            <a
              href="/terms"
              className="font-semibold text-emerald-700 hover:underline"
            >
              ข้อกำหนดการใช้งาน
            </a>
          </li>
          <li>
            <a
              href="/data-deletion"
              className="font-semibold text-emerald-700 hover:underline"
            >
              การลบข้อมูล
            </a>
          </li>
        </ul>
      </section>
    </PublicLegalShell>
  );
}
