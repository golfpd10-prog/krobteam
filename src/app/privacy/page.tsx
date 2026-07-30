import type { Metadata } from "next";

import PublicLegalShell from "@/components/layout/PublicLegalShell";

export const metadata: Metadata = {
  title: "นโยบายความเป็นส่วนตัว | KrobTeam",
  description:
    "นโยบายความเป็นส่วนตัวของ KrobTeam: ข้อมูลที่จัดเก็บ วัตถุประสงค์ ระยะเวลาจัดเก็บ และการเปิดเผยข้อมูลให้บุคคลที่สาม",
};

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-base font-bold text-slate-950">{children}</h2>
  );
}

export default function PrivacyPolicyPage() {
  return (
    <PublicLegalShell
      title="นโยบายความเป็นส่วนตัว (Privacy Policy)"
      updatedAt="27 กรกฎาคม 2569"
    >
      <p>
        KrobTeam (&quot;เรา&quot;) ให้บริการระบบผู้ช่วยร้านค้าที่ขับเคลื่อนด้วย AI
        สำหรับเจ้าของร้าน (&quot;Owner&quot;) ใช้บริหารจัดการลูกค้าและสร้างเนื้อหาการตลาด
        นโยบายนี้อธิบายว่าเราเก็บข้อมูลอะไร เก็บไปทำไม เก็บนานแค่ไหน และแชร์ให้ใครบ้าง
      </p>

      <section className="space-y-2">
        <SectionHeading>1. ข้อมูลที่เราจัดเก็บ</SectionHeading>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <span className="font-semibold">ข้อมูลบัญชีและร้านค้า:</span>{" "}
            อีเมลสำหรับเข้าสู่ระบบ ข้อมูลการยืนยันตัวตน (เช่น รหัสผ่านที่จัดเก็บในรูปแบบเข้ารหัส
            หรือข้อมูลที่ใช้ยืนยันตัวตนตามระบบ) ชื่อร้าน โลโก้ และข้อมูลบริษัทที่ Owner กรอกไว้ในระบบ
          </li>
          <li>
            <span className="font-semibold">ข้อมูลลูกค้าของร้าน:</span>{" "}
            ชื่อ ช่องทางติดต่อ (เช่น เบอร์โทร, Facebook, LINE) และประวัติการสนทนา
            ที่ Owner กรอกหรือนำเข้าสู่ระบบเอง เพื่อใช้ในการติดตามงานและตอบลูกค้า
          </li>
          <li>
            <span className="font-semibold">เนื้อหาที่สร้างผ่าน AI:</span>{" "}
            ข้อความ รูปภาพ วิดีโอ เสียง และคำตอบแชทที่ระบบสร้างขึ้นให้ Owner
            ใช้ในการตลาดหรือตอบลูกค้า รวมถึงคำสั่ง/ข้อมูลที่ Owner ป้อนเพื่อให้ AI ประมวลผล
          </li>
          <li>
            <span className="font-semibold">
              ข้อมูลจากแพลตฟอร์มภายนอกที่เชื่อมต่อ (เมื่อ Owner เปิดใช้งาน):
            </span>{" "}
            เมื่อ Owner เชื่อมต่อ Facebook Page (และแพลตฟอร์มอื่นในอนาคต) เข้ากับระบบ
            เราจะเก็บข้อมูลเท่าที่จำเป็นต่อการทำงาน เช่น ข้อความ/คอมเมนต์จากลูกค้าที่ส่งเข้ามาทาง
            Page นั้น เพื่อให้ระบบช่วยตอบและติดตามงานแทน Owner
          </li>
          <li>
            <span className="font-semibold">ข้อมูลที่เก็บอัตโนมัติ:</span>{" "}
            เราอาจจัดเก็บข้อมูลทางเทคนิค เช่น IP Address ประเภทอุปกรณ์ Browser Cookies
            Session และ Log การใช้งาน เพื่อความปลอดภัยของระบบ การวิเคราะห์ปัญหา
            และการปรับปรุงคุณภาพการให้บริการ
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <SectionHeading>2. Cookies</SectionHeading>
        <p>เราใช้ Cookies และเทคโนโลยีที่คล้ายกันเพื่อวัตถุประสงค์ดังนี้:</p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <span className="font-semibold">Session และ Login:</span>{" "}
            จดจำสถานะการเข้าสู่ระบบของ Owner ระหว่างการใช้งาน
          </li>
          <li>
            <span className="font-semibold">Security:</span>{" "}
            ป้องกันการเข้าถึงบัญชีโดยไม่ได้รับอนุญาตและตรวจจับการใช้งานผิดปกติ
          </li>
          <li>
            <span className="font-semibold">การวิเคราะห์การใช้งาน (หากมีการเปิดใช้งาน):</span>{" "}
            เพื่อช่วยให้เราเข้าใจการใช้งานระบบและปรับปรุงคุณภาพการให้บริการ
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <SectionHeading>3. เราเก็บข้อมูลไปเพื่ออะไร</SectionHeading>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>ให้ Owner เข้าสู่ระบบและบริหารจัดการร้านของตนเองได้</li>
          <li>
            ให้ผู้ช่วย AI ของระบบ (&quot;เลขาส่วนตัว มะลิ&quot;) ตอบและติดตามลูกค้าแทน Owner
          </li>
          <li>สร้างเนื้อหาการตลาด (ข้อความ รูปภาพ วิดีโอ และเสียง) ตามที่ Owner ร้องขอ</li>
          <li>แสดงผลรายงานและติดตามงานภายในระบบให้ Owner</li>
          <li>พัฒนา ปรับปรุง และดูแลความปลอดภัยของระบบ</li>
        </ul>
      </section>

      <section className="space-y-2">
        <SectionHeading>4. เราเก็บข้อมูลไว้นานแค่ไหน</SectionHeading>
        <p>
          ข้อมูลจะถูกเก็บไว้ตราบเท่าที่บัญชีของ Owner ยังใช้งานระบบอยู่ หาก Owner ปิดบัญชี
          หรือร้องขอให้ลบข้อมูล เราจะลบหรือทำให้ข้อมูลนั้นไม่สามารถระบุตัวตนได้ภายใน 30 วัน
          เว้นแต่จำเป็นต้องเก็บข้อมูลบางส่วนตามกฎหมายหรือเพื่อการใช้สิทธิเรียกร้องตามกฎหมาย
          ตามขั้นตอนที่แจ้งไว้ในหน้า &quot;
          <a
            href="/data-deletion"
            className="font-semibold text-emerald-700 hover:underline"
          >
            การลบข้อมูล
          </a>
          &quot;
        </p>
      </section>

      <section className="space-y-2">
        <SectionHeading>5. เราแชร์ข้อมูลให้ใครบ้าง</SectionHeading>
        <p>เราไม่ขายข้อมูลของ Owner หรือลูกค้าของ Owner ให้บุคคลที่สาม เราแชร์ข้อมูลเท่าที่จำเป็นกับ:</p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>
            <span className="font-semibold">ผู้ให้บริการ AI (AI Service Providers)</span> —
            ระบบอาจส่งข้อมูลที่ Owner เลือกให้ผู้ให้บริการ AI เช่น OpenAI
            หรือผู้ให้บริการรายอื่นที่ระบบรองรับ เพื่อประมวลผลคำขอ
            ทั้งนี้จะส่งเฉพาะข้อมูลที่จำเป็นต่อการประมวลผลคำขอของ Owner เท่านั้น
          </li>
          <li>
            <span className="font-semibold">ผู้ให้บริการโครงสร้างพื้นฐาน (hosting/ฐานข้อมูล)</span>{" "}
            ที่เราใช้จัดเก็บข้อมูลของระบบ
          </li>
          <li>
            <span className="font-semibold">Meta/Facebook</span> — เฉพาะเมื่อ Owner เลือกเชื่อมต่อ
            Facebook Page ของตนเองเข้ากับระบบ
            ข้อมูลจะถูกแลกเปลี่ยนกับ Facebook เท่าที่จำเป็นต่อการทำงานของฟีเจอร์นั้น KrobTeam
            จะเข้าถึงเฉพาะข้อมูลที่ Owner อนุญาตผ่าน Facebook Login และ Facebook Page ที่ Owner
            เชื่อมต่อเท่านั้น และจะไม่เข้าถึงข้อมูลนอกเหนือจากสิทธิ์ที่ได้รับอนุญาต
          </li>
          <li>หน่วยงานที่มีอำนาจตามกฎหมาย เมื่อได้รับคำร้องขอที่ชอบด้วยกฎหมาย</li>
        </ul>
        <p>
          KrobTeam ไม่มีนโยบายนำข้อมูลของ Owner หรือลูกค้าของ Owner ไปใช้ฝึกโมเดล AI ของตนเอง
        </p>
      </section>

      <section className="space-y-2">
        <SectionHeading>6. สิทธิของเจ้าของข้อมูล</SectionHeading>
        <p>Owner หรือลูกค้าของ Owner สามารถ:</p>
        <ul className="list-disc space-y-1.5 pl-5">
          <li>ขอเข้าถึงหรือขอสำเนาข้อมูลส่วนบุคคลของตนเอง</li>
          <li>ขอแก้ไขข้อมูลที่ไม่ถูกต้อง</li>
          <li>ขอให้ลบข้อมูลส่วนบุคคลของตนเอง</li>
          <li>ถอนความยินยอมที่เคยให้ไว้</li>
          <li>คัดค้านการประมวลผลข้อมูลในบางกรณี</li>
          <li>ขอให้จำกัดการใช้ข้อมูลของตนเองในบางกรณี</li>
        </ul>
        <p>
          ใช้สิทธิดังกล่าวได้ตามขั้นตอนในหน้า &quot;
          <a
            href="/data-deletion"
            className="font-semibold text-emerald-700 hover:underline"
          >
            การลบข้อมูล
          </a>
          &quot;
        </p>
      </section>

      <section className="space-y-2">
        <SectionHeading>7. Security</SectionHeading>
        <p>
          เราใช้มาตรการด้านความปลอดภัยที่เหมาะสม เช่น การเข้ารหัสข้อมูลที่เกี่ยวข้อง
          การควบคุมสิทธิ์การเข้าถึง การบันทึกเหตุการณ์ด้านความปลอดภัย และการตรวจสอบการใช้งาน
          เพื่อปกป้องข้อมูลส่วนบุคคล
        </p>
      </section>

      <section className="space-y-2">
        <SectionHeading>8. การเปลี่ยนแปลงนโยบายความเป็นส่วนตัว</SectionHeading>
        <p>
          เราอาจปรับปรุงนโยบายฉบับนี้เป็นครั้งคราวเพื่อให้สอดคล้องกับการพัฒนาระบบ
          กฎหมาย หรือข้อกำหนดของผู้ให้บริการภายนอก
          หากมีการเปลี่ยนแปลงที่มีสาระสำคัญ เราจะแจ้งให้ผู้ใช้งานทราบผ่านช่องทางที่เหมาะสม
        </p>
      </section>

      <section className="space-y-2">
        <SectionHeading>9. ติดต่อเรา</SectionHeading>
        <p>
          หากมีคำถามเกี่ยวกับนโยบายความเป็นส่วนตัวนี้ หรือต้องการใช้สิทธิเกี่ยวกับข้อมูลส่วนบุคคล
          ติดต่อเราได้ที่
        </p>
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
      </section>
    </PublicLegalShell>
  );
}
