import type { Metadata } from "next";

import PublicLegalShell from "@/components/layout/PublicLegalShell";

export const metadata: Metadata = {
  title: "นโยบายความเป็นส่วนตัว | KrobTeam",
  description:
    "นโยบายความเป็นส่วนตัวของ KrobTeam สำหรับผู้เข้าชมเว็บไซต์และลูกค้าบริการเอเจนซี และสำหรับผู้ใช้ระบบ KrobTeam: ข้อมูลที่จัดเก็บ วัตถุประสงค์ ระยะเวลาจัดเก็บ และการเปิดเผยข้อมูลให้บุคคลที่สาม",
};

// Two parts (2026-12-16): #agency for krobteam.com visitors and agency
// clients, #platform for KrobTeam system users. The #platform text is the
// pre-2026-12-15 policy verbatim (only its section numbers became 2.x) --
// /privacy is registered with Meta and TikTok App Review, so its URL and
// the meaning of that part must not change.
function PartHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="border-b border-slate-200 pb-2 text-lg font-bold text-slate-950">
      {children}
    </h2>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h3 className="text-base font-bold text-slate-950">{children}</h3>
  );
}

export default function PrivacyPolicyPage() {
  return (
    <PublicLegalShell
      title="นโยบายความเป็นส่วนตัว (Privacy Policy)"
      updatedAt="16 ธันวาคม 2569"
    >
      <p>
        บริษัท สุขศรีกิจ จำกัด (&quot;เรา&quot;) ดำเนินธุรกิจภายใต้แบรนด์ KrobTeam 2 ลักษณะ คือ
        (1) เอเจนซีการตลาดและสร้างแบรนด์ ผ่านเว็บไซต์ krobteam.com และ
        (2) ระบบ KrobTeam สำหรับร้านค้า (แพลตฟอร์ม)
        นโยบายนี้แบ่งเป็น 2 ส่วนตามบริการที่คุณใช้ อ่านเฉพาะส่วนที่เกี่ยวกับคุณได้
      </p>

      <nav aria-label="สารบัญ" className="rounded-xl bg-slate-50 px-5 py-4">
        <p className="font-semibold text-slate-950">สารบัญ</p>
        <ul className="mt-2 list-disc space-y-1.5 pl-5">
          <li>
            <a href="#agency" className="font-semibold text-emerald-700 hover:underline">
              ส่วนที่ 1: ผู้เข้าชมเว็บไซต์ krobteam.com และลูกค้าบริการเอเจนซี
            </a>
          </li>
          <li>
            <a href="#platform" className="font-semibold text-emerald-700 hover:underline">
              ส่วนที่ 2: ผู้ใช้ระบบ KrobTeam (แพลตฟอร์มสำหรับร้านค้า)
            </a>
          </li>
          <li>
            <a href="#contact" className="font-semibold text-emerald-700 hover:underline">
              ติดต่อเรา
            </a>
          </li>
        </ul>
      </nav>

      <section id="agency" className="scroll-mt-6 space-y-6">
        <PartHeading>ส่วนที่ 1: ผู้เข้าชมเว็บไซต์ krobteam.com และลูกค้าบริการเอเจนซี</PartHeading>
        <p>
          ส่วนนี้ใช้กับผู้เข้าชมเว็บไซต์ krobteam.com ผู้ที่ติดต่อเราเพื่อสอบถามหรือขอใบเสนอราคา
          และลูกค้าที่ใช้บริการด้านการตลาดและสร้างแบรนด์ของเรา
        </p>

        <section className="space-y-2">
          <SectionHeading>1.1 ข้อมูลที่เราจัดเก็บ</SectionHeading>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              <span className="font-semibold">ข้อมูลจากแบบฟอร์มติดต่อบนเว็บไซต์ krobteam.com:</span>{" "}
              ชื่อ เบอร์โทรศัพท์ ประเภทธุรกิจ บริการที่สนใจ รายละเอียดโจทย์ที่คุณกรอก
              รวมถึงแหล่งที่มาของการเข้าชม (เช่น พารามิเตอร์ UTM หน้าเว็บที่อ้างอิงมา
              และหน้าแรกที่คุณเข้าชม) และเวลาที่คุณให้ความยินยอมให้เราติดต่อกลับ
              IP Address ของคุณไม่ได้ถูกบันทึกไว้ในข้อมูลการติดต่อ
              แต่เซิร์ฟเวอร์อาจบันทึก log ทางเทคนิค (เช่น IP และเวลาที่เข้าใช้)
              ไว้ชั่วคราวเพื่อความปลอดภัยของระบบ
            </li>
            <li>
              <span className="font-semibold">การติดต่อทาง LINE Official Account อีเมล หรือโทรศัพท์:</span>{" "}
              ชื่อที่แสดง ช่องทางติดต่อ และข้อความหรือรายละเอียดที่คุณแจ้งเรา
            </li>
            <li>
              <span className="font-semibold">ข้อมูลและไฟล์สำหรับผลิตงาน:</span>{" "}
              เช่น โลโก้ รูปภาพ วิดีโอ ข้อมูลสินค้า และข้อมูลแบรนด์ที่ลูกค้าส่งให้เราเพื่อใช้ทำงาน
            </li>
            <li>
              <span className="font-semibold">สิทธิ์เข้าถึงบัญชีโฆษณาหรือบัญชีโซเชียลมีเดีย:</span>{" "}
              เมื่อลูกค้ามอบสิทธิ์ให้เรา (เช่น สิทธิ์ดูแลเพจหรือบัญชีโฆษณา)
              เราใช้สิทธิ์นั้นเฉพาะกับงานที่ตกลงกันเท่านั้น
              ลูกค้าถอนสิทธิ์ได้ทุกเมื่อในหน้าตั้งค่าของแพลตฟอร์มนั้น หรือแจ้งให้เรานำสิทธิ์ออก
            </li>
            <li>
              <span className="font-semibold">ข้อมูลสำหรับใบเสนอราคา สัญญา และใบแจ้งหนี้:</span>{" "}
              ชื่อบุคคลหรือชื่อนิติบุคคล ที่อยู่ เลขประจำตัวผู้เสียภาษี และชื่อผู้ติดต่อ
            </li>
          </ul>
        </section>

        <section className="space-y-2">
          <SectionHeading>1.2 เราเก็บข้อมูลไปเพื่ออะไร</SectionHeading>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              ติดต่อกลับ เสนอราคา และให้คำปรึกษาตามที่คุณร้องขอผ่านแบบฟอร์มติดต่อบนเว็บไซต์
              และวิเคราะห์ว่าผู้สนใจรู้จักเราผ่านช่องทางใด
            </li>
            <li>ตอบคำถามที่คุณส่งมาทาง LINE อีเมล หรือโทรศัพท์</li>
            <li>ผลิตงาน ดูแลบัญชีโฆษณาหรือโซเชียลมีเดีย และส่งมอบงานตามที่ตกลงกับลูกค้า</li>
            <li>จัดทำใบเสนอราคา สัญญา ใบแจ้งหนี้ และเอกสารบัญชีภาษีตามที่กฎหมายกำหนด</li>
            <li>วัดผลเว็บไซต์และโฆษณาของเรา เฉพาะเมื่อคุณยอมรับคุกกี้วัดผล (ข้อ 1.5)</li>
          </ul>
        </section>

        <section className="space-y-2">
          <SectionHeading>1.3 เราเก็บข้อมูลไว้นานแค่ไหน</SectionHeading>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              ข้อมูลจากแบบฟอร์มติดต่อบนเว็บไซต์จะเก็บไว้ไม่เกิน 2 ปี นับจากการติดต่อครั้งล่าสุด
              เว้นแต่คุณจะเป็นลูกค้าของเรา คุณถอนความยินยอมหรือขอให้ลบข้อมูลได้ทุกเมื่อทาง
              contact@krobteam.com
            </li>
            <li>
              ข้อมูลที่ติดต่อเราทาง LINE OA อีเมล หรือโทรศัพท์ เก็บไว้ไม่เกิน 2 ปีนับจากการติดต่อครั้งล่าสุด
              หากคุณเป็นลูกค้าของเรา จะเก็บตามระยะเวลาของสัญญาและที่กฎหมายกำหนด
            </li>
            <li>เอกสารบัญชีและภาษี (เช่น ใบแจ้งหนี้ ใบเสร็จ) เก็บตามระยะเวลาที่กฎหมายกำหนด</li>
            <li>ไฟล์งานและข้อมูลที่ลูกค้าส่งให้ เก็บตามที่ระบุในสัญญา หรือจนกว่าลูกค้าขอให้ลบ</li>
          </ul>
        </section>

        <section className="space-y-2">
          <SectionHeading>1.4 เราแชร์ข้อมูลให้ใครบ้าง</SectionHeading>
          <p>เราไม่ขายข้อมูลส่วนบุคคลของคุณ เราแชร์ข้อมูลเท่าที่จำเป็นกับ:</p>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>
              <span className="font-semibold">ผู้ให้บริการส่งอีเมล (Resend)</span> —
              ใช้ส่งอีเมลแจ้งเตือนภายในทีมเมื่อมีผู้ส่งแบบฟอร์มติดต่อ (ชื่อ บริการที่สนใจ
              และแหล่งที่มา ไม่รวมเบอร์โทรศัพท์)
            </li>
            <li>
              <span className="font-semibold">Google, Meta และ LINE</span> —
              เฉพาะเมื่อคุณยอมรับคุกกี้วัดผลบนเว็บไซต์ krobteam.com ตามข้อ 1.5
              ข้อมูลการใช้งานเว็บไซต์จะถูกส่งให้ผู้ให้บริการเหล่านี้ตามนโยบายความเป็นส่วนตัวของแต่ละราย
            </li>
            <li>
              <span className="font-semibold">ผู้ให้บริการ hosting และเซิร์ฟเวอร์</span>{" "}
              ที่เราใช้เก็บข้อมูลของเว็บไซต์และระบบ
            </li>
            <li>
              <span className="font-semibold">แพลตฟอร์มที่เราลงโฆษณาหรือโพสต์ให้ลูกค้า</span>{" "}
              (เช่น Facebook, Instagram, TikTok, LINE) — เฉพาะเนื้อหาและข้อมูลที่จำเป็นต่องานที่ตกลงกัน
            </li>
            <li>หน่วยงานที่มีอำนาจตามกฎหมาย เช่น กรมสรรพากร เมื่อกฎหมายกำหนดหรือได้รับคำร้องขอที่ชอบด้วยกฎหมาย</li>
          </ul>
        </section>

        <section className="space-y-2">
          <SectionHeading>1.5 คุกกี้วัดผลบนเว็บไซต์ krobteam.com</SectionHeading>
          <p>
            เมื่อเปิดใช้งาน เว็บไซต์อาจใช้ Google Analytics, Meta Pixel และ LINE Tag
            เพื่อวัดจำนวนผู้เข้าชม และวัดว่าโฆษณาใดนำมาสู่การติดต่อเรา
            เครื่องมือเหล่านี้จะโหลดก็ต่อเมื่อคุณกด &quot;ยอมรับ&quot; ในแถบแจ้งเรื่องคุกกี้เท่านั้น
            หากคุณกด &quot;ไม่ยอมรับ&quot; หรือยังไม่ได้เลือก เครื่องมือเหล่านี้จะไม่ถูกโหลด
            ตัวเลือกของคุณจะถูกจำไว้ในเบราว์เซอร์ของคุณเอง
          </p>
          <p>
            <span className="font-semibold">การถอนความยินยอมเรื่องคุกกี้:</span>{" "}
            คุณถอนความยินยอมได้ทุกเมื่อ โดยล้างข้อมูลเว็บไซต์ (คุกกี้และข้อมูลที่จัดเก็บในเว็บไซต์)
            ของ krobteam.com ในการตั้งค่าเบราว์เซอร์ เมื่อเข้าเว็บไซต์ครั้งถัดไป
            แถบแจ้งเรื่องคุกกี้จะแสดงอีกครั้งให้คุณเลือก &quot;ไม่ยอมรับ&quot; ได้
            และคุณยังตั้งค่าเบราว์เซอร์ให้บล็อกคุกกี้ของบุคคลที่สามได้ด้วย
            หรือแจ้งเราทางอีเมล contact@krobteam.com
            การถอนความยินยอมไม่มีผลต่อการประมวลผลที่เกิดขึ้นก่อนหน้านั้น
          </p>
        </section>

        <section className="space-y-2">
          <SectionHeading>1.6 สิทธิของเจ้าของข้อมูล</SectionHeading>
          <p>ผู้เข้าชมเว็บไซต์ ผู้ที่ติดต่อเรา และลูกค้าบริการเอเจนซี สามารถ:</p>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>ขอเข้าถึงหรือขอสำเนาข้อมูลส่วนบุคคลของตนเอง</li>
            <li>ขอแก้ไขข้อมูลที่ไม่ถูกต้อง</li>
            <li>ขอให้ลบข้อมูลส่วนบุคคลของตนเอง เว้นแต่เป็นข้อมูลที่กฎหมายกำหนดให้เราต้องเก็บไว้</li>
            <li>ถอนความยินยอมที่เคยให้ไว้</li>
            <li>คัดค้านการประมวลผลข้อมูลในบางกรณี</li>
            <li>ขอให้จำกัดการใช้ข้อมูลของตนเองในบางกรณี</li>
          </ul>
        </section>

        <section className="space-y-2">
          <SectionHeading>1.7 ช่องทางติดต่อเรื่องข้อมูลส่วนบุคคล</SectionHeading>
          <p>
            ใช้สิทธิหรือสอบถามเรื่องข้อมูลส่วนบุคคลได้ทางอีเมล{" "}
            <a href="mailto:contact@krobteam.com" className="font-semibold text-emerald-700 hover:underline">
              contact@krobteam.com
            </a>{" "}
            หรือช่องทางในหัวข้อ{" "}
            <a href="#contact" className="font-semibold text-emerald-700 hover:underline">
              ติดต่อเรา
            </a>{" "}
            ท้ายหน้านี้
          </p>
        </section>
      </section>

      <section id="platform" className="scroll-mt-6 space-y-6">
        <PartHeading>ส่วนที่ 2: ผู้ใช้ระบบ KrobTeam (แพลตฟอร์มสำหรับร้านค้า)</PartHeading>
        <p>
          KrobTeam (&quot;เรา&quot;) ให้บริการระบบผู้ช่วยร้านค้าที่ขับเคลื่อนด้วย AI
          สำหรับเจ้าของร้าน (&quot;Owner&quot;) ใช้บริหารจัดการลูกค้าและสร้างเนื้อหาการตลาด
          นโยบายนี้อธิบายว่าเราเก็บข้อมูลอะไร เก็บไปทำไม เก็บนานแค่ไหน และแชร์ให้ใครบ้าง
        </p>

        <section className="space-y-2">
          <SectionHeading>2.1 ข้อมูลที่เราจัดเก็บ</SectionHeading>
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
          <SectionHeading>2.2 Cookies</SectionHeading>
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
          <SectionHeading>2.3 เราเก็บข้อมูลไปเพื่ออะไร</SectionHeading>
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
          <SectionHeading>2.4 เราเก็บข้อมูลไว้นานแค่ไหน</SectionHeading>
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
          <SectionHeading>2.5 เราแชร์ข้อมูลให้ใครบ้าง</SectionHeading>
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
          <SectionHeading>2.6 สิทธิของเจ้าของข้อมูล</SectionHeading>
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
          <SectionHeading>2.7 Security</SectionHeading>
          <p>
            เราใช้มาตรการด้านความปลอดภัยที่เหมาะสม เช่น การเข้ารหัสข้อมูลที่เกี่ยวข้อง
            การควบคุมสิทธิ์การเข้าถึง การบันทึกเหตุการณ์ด้านความปลอดภัย และการตรวจสอบการใช้งาน
            เพื่อปกป้องข้อมูลส่วนบุคคล
          </p>
        </section>

        <section className="space-y-2">
          <SectionHeading>2.8 การเปลี่ยนแปลงนโยบายความเป็นส่วนตัว</SectionHeading>
          <p>
            เราอาจปรับปรุงนโยบายฉบับนี้เป็นครั้งคราวเพื่อให้สอดคล้องกับการพัฒนาระบบ
            กฎหมาย หรือข้อกำหนดของผู้ให้บริการภายนอก
            หากมีการเปลี่ยนแปลงที่มีสาระสำคัญ เราจะแจ้งให้ผู้ใช้งานทราบผ่านช่องทางที่เหมาะสม
          </p>
        </section>
      </section>

      <section id="contact" className="scroll-mt-6 space-y-2">
        <PartHeading>ติดต่อเรา</PartHeading>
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
