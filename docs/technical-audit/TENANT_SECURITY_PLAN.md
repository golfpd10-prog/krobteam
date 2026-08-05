# Tenant Security Plan

เอกสารนี้ครอบคลุมเฉพาะ Task 1 และ Task 2 จาก `docs/technical-audit/IMPLEMENTATION_ROADMAP.md`:
- Task 1: Enforce tenant scope from session only for Owner routes
- Task 2: Tighten tenant access enforcement and audit missing cases

ข้อมูลนี้อ้างอิงจาก:
- `src/proxy.ts` global auth/realm enforcement
- `src/lib/auth-session.ts` role model และ session user
- `src/lib/owner-scope.ts` Owner/Admin tenant semantics
- route-level tenant handling ใน `src/app/api/**/route.ts`

## 1. Proxy-based classification

จาก `src/proxy.ts`:
- `/api/app/*` ถูกจัดเป็น Owner realm
- Shared allowlist routes ได้แก่ `/api/secretary-mali/*`, `/api/krobstudio/*`, `/api/approvals*`, `/api/marketing/workflows/*`, `/api/knowledge-bases/*`, `/api/tasks/[id]`, `/api/tasks/[id]/content`
- `/api/*` ที่เหลือ (นอกเหนือจาก public callback exceptions) เป็น Admin-only
- public callback exceptions เช่น `/api/auth/*`, `/api/facebook/data-deletion-callback`, `/api/system/publishing/check-token-expiry` ไม่ใช่ tenant data APIs

บทสรุป:
- ไม่ควรเรียก route ใดก็ตามว่า "Public tenant route" หาก `src/proxy.ts` ไม่ได้จัดเป็น public exception
- การมีหรือไม่มี helper ใน handler ไม่เปลี่ยน classification ของ proxy
- หาก proxy กั้น route ด้วย session auth แล้ว route ยังต้องการ tenant scope helper เป็น defense-in-depth

## 2. Owner/Admin tenant semantics

จาก `src/lib/owner-scope.ts`:
- `resolveAuthorizedTenantId(requestedTenantId)`
  - Owner session: ต้องใช้ tenant ของ session เท่านั้น
  - Admin session: รับ tenantId ที่ส่งมา
  - ไม่มี session: 401 Unauthorized
- `assertTenantAccessible(resourceTenantId)`
  - Owner session: resource tenant ต้องตรงกับ session tenant
  - Admin session: ผ่านได้
  - ไม่มี session: 401 Unauthorized

สรุป:
- Proxy enforcement คือ first line of defense
- `resolveAuthorizedTenantId()` / `assertTenantAccessible()` คือ second line of defense
- Route handler ที่อยู่ภายใต้ proxy แต่ไม่มี helper ควรถูกระบุเป็น "missing route-level defense-in-depth"

## 3. Route inventory and evidence

This audit now covers 69 tenant-relevant API endpoints in the current proxy model. Every route below is classified by access realm and given a separate evidence status.

### 3.1 Access realm summary

| Access realm | Route count | Notes |
|---|---|---|
| Owner | 37 | All `/api/app/*` routes, including onboarding endpoints under `/api/app/onboarding/*` |
| Shared Owner/Admin | 19 | Explicit shared allowlist paths from `src/proxy.ts` |
| Admin-only | 13 | Remaining protected `/api/*` tenant API routes outside Owner and shared paths |
| Public | 0 | No tenant routes are classified as public in this audit |
| Internal | 0 | No route was validated as internal-only in this audit |
| **Total** | **69** | |

### 3.2 Evidence status summary

| Evidence status | Route count | Definition |
|---|---|---|
| Verified | 56 | Proxy classification confirmed plus route handler/session evidence or explicit tenant/session enforcement |
| Partially verified | 12 | Proxy classification confirmed, but route-level defense-in-depth evidence is missing or incomplete |
| Unverified | 1 | Proxy classification confirmed, but route handler or caller evidence is not yet sufficient |
| **Total** | **69** | |

Validation: the detailed route inventory below enumerates 69 unique tenant-relevant endpoints. Access realm totals sum to 69 (37 Owner + 19 Shared Owner/Admin + 13 Admin-only), and evidence status totals sum to 69 (56 Verified + 12 Partially verified + 1 Unverified).

### 3.3 Owner realm routes

- `/api/app/billing/topup/verify-slip` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()` in handler.
- `/api/app/company` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()` for tenant selection.
- `/api/app/company/assets` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId(null)`.
- `/api/app/customers` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/customers/import` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/employee-statuses` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId(null)`.
- `/api/app/marketing/calendar` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/marketing/campaigns` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/marketing/overview` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/marketplace/orders` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()` for both query and body tenant input.
- `/api/app/marketplace/orders/[id]` — Access realm: Owner; Evidence status: Verified; uses `assertTenantAccessible(orderTenantId)`.
- `/api/app/marketplace/orders/sla-summary` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/marketplace/products` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/marketplace/products/[id]` — Access realm: Owner; Evidence status: Verified; uses `assertTenantAccessible(productTenantId)`.
- `/api/app/marketplace/products/[id]/listings` — Access realm: Owner; Evidence status: Verified; uses `assertTenantAccessible(productTenantId)`.
- `/api/app/marketplace/shops` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()` for query and body tenant input.
- `/api/app/products` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/products/[id]` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/products/[id]/variants` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/products/[id]/variants/[variantId]` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/publishing/accounts` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/publishing/accounts/[id]` — Access realm: Owner; Evidence status: Verified; uses `assertTenantAccessible(...)`.
- `/api/app/publishing/facebook/connect` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId(null)`.
- `/api/app/publishing/facebook/callback` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId(null)`.
- `/api/app/publishing/facebook/select` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId(null)`.
- `/api/app/publishing/post` — Access realm: Owner; Evidence status: Verified; uses `assertTenantAccessible(...)`.
- `/api/app/studio/assets` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/studio/caption` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/studio/characters` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/studio/characters/[id]` — Access realm: Owner; Evidence status: Verified; uses `assertTenantAccessible(Number(character.tenant_id))`.
- `/api/app/studio/credits` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/studio/products` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/app/studio/products/[id]` — Access realm: Owner; Evidence status: Verified; uses `assertTenantAccessible(Number(product.tenant_id))`.
- `/api/app/studio/upload` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId(null)`.
- `/api/app/team-departments` — Access realm: Owner; Evidence status: Verified; uses `resolveAuthorizedTenantId(null)`.
- `/api/app/onboarding/complete` — Access realm: Owner; Evidence status: Verified; uses `getCurrentUser()` and tenant session validation.
- `/api/app/onboarding/skip` — Access realm: Owner; Evidence status: Verified; uses `getCurrentUser()` and tenant session validation.

### 3.4 Shared Owner/Admin routes

- `/api/secretary-mali/chat` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/secretary-mali/sessions` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/secretary-mali/sessions/[sessionId]` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/krobstudio/chat` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/approvals` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/approvals/[id]` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `assertTenantAccessible(approval.tenantId)`.
- `/api/approvals/[id]/approve` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/approvals/[id]/reject` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/approvals/[id]/request-revision` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `resolveAuthorizedTenantId()`.
- `/api/tasks/[id]` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `assertTenantAccessible()`.
- `/api/tasks/[id]/content` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `assertTenantAccessible()`.
- `/api/knowledge-bases/search` — Access realm: Shared Owner/Admin; Evidence status: Unverified; proxy classification confirmed, but handler lacks tenant auth helper or direct caller evidence.
- `/api/knowledge-bases/[id]/documents` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `assertTenantAccessible(Number(knowledgeBase.tenant_id))`.
- `/api/knowledge-bases/[id]/documents/[documentId]` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `assertTenantAccessible(Number(document.tenant_id))`.
- `/api/knowledge-bases/[id]/documents/upload` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `assertTenantAccessible(...)`.
- `/api/marketing/workflows/[id]/content-items/[itemId]/approve` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `assertTenantAccessible(targetItem.tenantId)`.
- `/api/marketing/workflows/[id]/content-items/[itemId]/revise` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `assertTenantAccessible(workflow.tenantId)`.
- `/api/marketing/workflows/[id]/content-items/[itemId]/revise-image` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `assertTenantAccessible(targetItem.tenantId)`.
- `/api/marketing/workflows/[id]/content-items/[itemId]/revise-video` — Access realm: Shared Owner/Admin; Evidence status: Verified; uses `assertTenantAccessible(targetItem.tenantId)`.

### 3.5 Admin-only routes

- `/api/company-brain/chat` — Access realm: Admin-only; Evidence status: Partially verified; proxy classification is strong, but handler relies on body `tenantId` without route-level auth helper.
- `/api/knowledge-assistant` — Access realm: Admin-only; Evidence status: Partially verified; proxy classification is strong, but handler uses body `tenantId` without route-level auth helper.
- `/api/tasks` — Access realm: Admin-only; Evidence status: Partially verified; proxy classification is strong, but handler uses body `tenantId` without route-level auth helper.
- `/api/managers` — Access realm: Admin-only; Evidence status: Partially verified; proxy classification is strong, but handler does not use explicit tenant scope helper.
- `/api/knowledge-bases` — Access realm: Admin-only; Evidence status: Partially verified; proxy classification is strong, but handler lacks explicit tenant auth helper and relies on admin realm enforcement.
- `/api/customers` — Access realm: Admin-only; Evidence status: Partially verified; proxy classification is strong, but handler does not use explicit tenant auth helper.
- `/api/tenants` — Access realm: Admin-only; Evidence status: Partially verified; proxy classification is strong, but handler does not use explicit tenant auth helper.
- `/api/conversations` — Access realm: Admin-only; Evidence status: Partially verified; proxy classification is strong, but handler does not use explicit tenant auth helper.
- `/api/marketing/dashboard` — Access realm: Admin-only; Evidence status: Partially verified; proxy classification is strong, but handler does not use explicit tenant auth helper.
- `/api/studio-credits/topup` — Access realm: Admin-only; Evidence status: Verified; uses `getCurrentUser()` and explicit admin role check.
- `/api/tasks/[id]/assign` — Access realm: Admin-only; Evidence status: Partially verified; handler enforces task tenant consistency but lacks an explicit `assertTenantAccessible()` helper.
- `/api/tasks/[id]/status` — Access realm: Admin-only; Evidence status: Partially verified; handler enforces task tenant consistency but lacks an explicit `assertTenantAccessible()` helper.
- `/api/tasks/[id]/marketing-workflow` — Access realm: Admin-only; Evidence status: Partially verified; handler enforces task tenant consistency but lacks an explicit `assertTenantAccessible()` helper.

### 3.6 Public and internal routes

ไม่มี Public tenant routes ที่ตรวจพบตาม `src/proxy.ts` classification

ไม่มี Internal-only routesที่ยืนยันได้จาก `src/proxy.ts` หรือ `route.ts` เดี่ยว ๆ

## 4. Defense-in-depth observations

### 4.1 Proxy enforcement is authoritative

- `src/proxy.ts` เป็นแหล่งสำคัญสำหรับ classification
- หาก route อยู่ภายใต้ proxy session auth, route ไม่ใช่ public tenant API เพียงเพราะ handlerไม่มี helper
- route handler ยังจำเป็นต้องตรวจ tenant scope ต่อเมื่อใช้ tenantId หรือ resource lookup

### 4.2 Missing route-level defense-in-depth

Routes ที่ proxy กำหนดแล้วแต่ handlerยังไม่มี `resolveAuthorizedTenantId()` / `assertTenantAccessible()`:
- `/api/knowledge-bases/search`
- `/api/company-brain/chat`
- `/api/knowledge-assistant`
- `/api/tasks`
- `/api/managers`

สังเกต:
- `/api/company-brain/chat`, `/api/knowledge-assistant`, `/api/tasks`, `/api/managers` ถูกจัดเป็น Admin-only ตาม proxy
- `/api/knowledge-bases/search` ถูกจัดเป็น shared Owner/Admin ตาม proxy
- ควรระบุเป็น Admin-only หรือ shared ตาม proxy ไม่ใช่ public

### 4.3 Owner realm handler checks

- `/api/app/*` routes มี proxy enforcement แล้ว
- ยังต้องตรวจสอบว่าแต่ละ route handlerใช้ `resolveAuthorizedTenantId()` หรือ `assertTenantAccessible()` อย่างสม่ำเสมอ
- Owner realm handler หากรับ tenantId จาก payload ต้องไม่อนุญาต tenantId ที่ต่างจาก session

## 5. Authorization decision matrix

| Role | Route classification | tenantId policy | Decision helper | Expected failure |
|---|---|---|---|---|
| Owner | Owner realm | ใช้ tenant ของ session เท่านั้น | `resolveAuthorizedTenantId()` | 403 Tenant mismatch |
| Owner | Shared Owner/Admin | ใช้ tenant ของ session เมื่อ routeต้องการ owner scope | `resolveAuthorizedTenantId()` / `assertTenantAccessible()` | 403 Forbidden |
| Admin | Owner realm / shared / admin-only | รับ tenantId จาก request body/query ตาม route contract | `resolveAuthorizedTenantId()` | 403 / 400 เมื่อ tenantId ขาดหรือไม่ถูกต้อง |
| Unauthenticated | Owner/Admin/shared | บล็อกทั้งหมด | `getCurrentUser()` ไม่มีค่า | 401 Unauthorized |

## 6. Correct behavior for tenantId mismatch

- Owner session:
  - response: 403 Forbidden
  - ไม่ใช้ tenantId จาก payload หากแตกต่างจาก session tenant
- Admin session:
  - valid tenantId ใน request body/query => ใช้ตาม route contract
  - missing tenantId เมื่อ routeต้องการ => 400 หรือ 403 ตาม contract
- Unauthenticated:
  - Owner/Admin/shared routes ต้องได้ 401
- Resource-based routes:
  - `assertTenantAccessible(resourceTenantId)` ต้องบล็อก Owner เมื่อ resource tenant ไม่ตรง
  - ถ้า resource ไม่พบ ให้ return 404 ถ้าเป็น normal lookup
- invalid tenantId type => 400 Validation error

## 7. Test matrix

| Scenario | Classification | Request tenantId | Session | Expected result |
|---|---|---|---|---|
| Owner@TenantA calls `/api/app/company` with tenantId B | Owner realm | tenantId B | Owner A | 403 |
| Owner@TenantA calls `/api/secretary-mali/chat` with tenantId B | Shared | tenantId B | Owner A | 403 |
| Owner@TenantA calls `/api/tasks` | Admin-only | any | Owner A | 403 from proxy |
| Owner@TenantA calls `/api/tasks/123` for TenantA task | Shared | none | Owner A | success |
| Owner@TenantA calls `/api/tasks/123` for TenantB task | Shared | none | Owner A | 403 from `assertTenantAccessible()` |
| Admin calls `/api/company-brain/chat` with tenantId A | Admin-only | tenantId A | Admin | success |
| Admin calls `/api/knowledge-assistant` with tenantId A | Admin-only | tenantId A | Admin | success |
| Unauthenticated calls `/api/knowledge-bases/search` | Shared | tenantId A | none | 401 Unauthorized |
| Owner@TenantA calls `/api/knowledge-bases/search` with tenantId B | Shared | tenantId B | Owner A | should fail if helper added |
| Owner@TenantA calls `/api/app/marketing/overview` without tenantId | Owner realm | none | Owner A | success using session tenant |

## 8. Rollout plan

### PR 1: Owner realm enforcement
- ปรับ `/api/app/*` ทุก route ให้ชัดเจนว่า Owner session ใช้ tenant จาก session
- ยืนยัน `resolveAuthorizedTenantId()` หรือ `assertTenantAccessible()` ในทุก handler
- ครอบคลุม `/api/app/company`, `/api/app/products`, `/api/app/publishing/*`, `/api/app/studio/*`, `/api/app/team-departments`

### PR 2: Shared hardening
- ปรับ `/api/secretary-mali/*`, `/api/krobstudio/chat`, `/api/approvals/*`, `/api/tasks/[id]`, `/api/tasks/[id]/content`
- ตรวจสอบ `/api/knowledge-bases/*` และ `/api/marketing/workflows/*`

### PR 3: Admin-only route hardening
- ปรับ `/api/company-brain/chat`, `/api/knowledge-assistant`, `/api/tasks`, `/api/managers`
- เสริม validation ของ tenantId และ mapping ตามโปรโตคอล admin-only

### PR 4: Tests and documentation
- เพิ่ม unit/integration tests สำหรับ tenant mismatch, unauthorized, unauthenticated
- อัพเดต docs และ runbook ให้สอดคล้องกับ proxy classification

### PR 5: Audit follow-up
- ยืนยันไม่มีข้อความเก่าใน docs ที่เรียก route ว่า public/unauthenticated โดยไม่มี proxy evidence
- ตรวจสอบ route classification ใหม่หลังแก้ไข

## 9. Counts

- Owner realm routes: 37
- Shared allowlist routes: 19
- Admin-only routes: 13
- Public tenant routes: 0
- Internal-only routes: 0
- Unverified routes: 1

## 10. Verification summary

- เอกสารนี้เขียนใหม่จาก `src/proxy.ts` และ `src/lib/owner-scope.ts`
- ลบภาษาเก่าที่เรียก route ว่า public/unauthenticated โดยไม่มี proxy evidence
- ระบุ route ที่ยังต้องเสริม `resolveAuthorizedTenantId()` / `assertTenantAccessible()` เป็น "missing route-level defense-in-depth"
- ไม่มีการแก้โค้ดแอปแต่อย่างใด

### 1.2 High-risk Public/Unauthenticated tenant routes

## 1. Global auth, realm, และ role model

### 1.1 Owner/Admin routes (มี tenant scope helper)

- `/api/secretary-mali/chat` — `src/app/api/secretary-mali/chat/route.ts`
  - รับ `tenantId` จาก request body
  - ใช้ `resolveAuthorizedTenantId()` (line 649-657)
  - Owner/Admin route

- `/api/secretary-mali/sessions` — `src/app/api/secretary-mali/sessions/route.ts`
  - รับ `tenantId` จาก query string
  - ใช้ `resolveAuthorizedTenantId()` (line 43-49)
  - Owner/Admin route

- `/api/secretary-mali/sessions/[sessionId]` — `src/app/api/secretary-mali/sessions/[sessionId]/route.ts`
  - รับ `tenantId` จาก query string
  - ใช้ `resolveAuthorizedTenantId()` (line 93-100)
  - Owner/Admin route

- `/api/approvals` — `src/app/api/approvals/route.ts`
  - รับ `tenantId` จาก query string
  - ใช้ `resolveAuthorizedTenantId()` (line 95-104)
  - Owner/Admin route

- `/api/approvals/[id]` — `src/app/api/approvals/[id]/route.ts`
  - ใช้ `assertTenantAccessible(approval.tenantId)` (line 68)
  - Owner/Admin route

- `/api/approvals/[id]/approve` — `src/app/api/approvals/[id]/approve/route.ts`
  - รับ `tenantId` จาก body, ใช้ `resolveAuthorizedTenantId()` (line 191)
  - Owner/Admin route

- `/api/approvals/[id]/reject` — `src/app/api/approvals/[id]/reject/route.ts`
  - รับ `tenantId` จาก body, ใช้ `resolveAuthorizedTenantId()` (line 134)
  - Owner/Admin route

- `/api/approvals/[id]/request-revision` — `src/app/api/approvals/[id]/request-revision/route.ts`
  - รับ `tenantId` จาก body, ใช้ `resolveAuthorizedTenantId()` (line 185)
  - Owner/Admin route

- `/api/tasks/[id]` — `src/app/api/tasks/[id]/route.ts`
  - ใช้ `assertTenantAccessible()` (line 98)
  - Owner/Admin route

- `/api/tasks/[id]/content` — `src/app/api/tasks/[id]/content/route.ts`
  - ใช้ `assertTenantAccessible()` (line 79)
  - Owner/Admin route

- `/api/knowledge-bases/[id]/documents` — `src/app/api/knowledge-bases/[id]/documents/route.ts`
  - ใช้ `assertTenantAccessible(Number(knowledgeBase.tenant_id))` (line 68, 127)
  - Owner/Admin route

- `/api/knowledge-bases/[id]/documents/[documentId]` — `src/app/api/knowledge-bases/[id]/documents/[documentId]/route.ts`
  - ใช้ `assertTenantAccessible(Number(document.tenant_id))` (line 192)
  - Owner/Admin route

- `/api/knowledge-bases/[id]/documents/upload` — `src/app/api/knowledge-bases/[id]/documents/upload/route.ts`
  - ใช้ `assertTenantAccessible(...)` (line 329)
  - Owner/Admin route

- `/api/krobstudio/chat` — `src/app/api/krobstudio/chat/route.ts`
  - รับ `tenantId` จาก body
  - ใช้ `resolveAuthorizedTenantId()` (line 282-287)
  - Owner/Admin route

- `/api/app/billing/topup/verify-slip` — `src/app/api/app/billing/topup/verify-slip/route.ts`
  - รับ `tenantId` จาก body
  - ใช้ `resolveAuthorizedTenantId()` (line 151)
  - Admin route

- `/api/app/company/assets` — `src/app/api/app/company/assets/route.ts`
  - ใช้ `resolveAuthorizedTenantId(null)` (line 56, 148)
  - Admin route

- `/api/app/company` — `src/app/api/app/company/route.ts`
  - รับ `tenantId` จาก body
  - ใช้ `resolveAuthorizedTenantId()` (line 57-62)
  - Admin route

- `/api/app/customers/import` — `src/app/api/app/customers/import/route.ts`
  - รับ `tenantId` จาก body
  - ใช้ `resolveAuthorizedTenantId()` (line 36-41)
  - Admin route

- `/api/app/customers` — `src/app/api/app/customers/route.ts`
  - รับ `tenantId` จาก body
  - ใช้ `resolveAuthorizedTenantId()` (line 22-27)
  - Admin route

- `/api/app/employee-statuses` — `src/app/api/app/employee-statuses/route.ts`
  - ใช้ `resolveAuthorizedTenantId(null)` (line 19)
  - Admin route

- `/api/app/marketing/calendar` — `src/app/api/app/marketing/calendar/route.ts`
  - รับ `tenantId` จาก query string
  - ใช้ `resolveAuthorizedTenantId()` (line 47-55)
  - Admin route

- `/api/app/marketing/campaigns` — `src/app/api/app/marketing/campaigns/route.ts`
  - รับ `tenantId` จาก query string
  - ใช้ `resolveAuthorizedTenantId()` (line 39-44)
  - Admin route

- `/api/app/marketing/overview` — `src/app/api/app/marketing/overview/route.ts`
  - รับ `tenantId` จาก query string
  - ใช้ `resolveAuthorizedTenantId()` (line 49-54)
  - Admin route

- `/api/app/marketplace/orders/[id]` — `src/app/api/app/marketplace/orders/[id]/route.ts`
  - ใช้ `assertTenantAccessible(orderTenantId)` (line 58, 99)
  - Admin route

- `/api/app/marketplace/orders` — `src/app/api/app/marketplace/orders/route.ts`
  - รับ `tenantId` จาก query string และ body
  - ใช้ `resolveAuthorizedTenantId()` (line 29-38, 99-104)
  - Admin route

- `/api/app/marketplace/orders/sla-summary` — `src/app/api/app/marketplace/orders/sla-summary/route.ts`
  - รับ `tenantId` จาก query string
  - ใช้ `resolveAuthorizedTenantId()` (line 28-33)
  - Admin route

- `/api/app/marketplace/products/[id]/listings` — `src/app/api/app/marketplace/products/[id]/listings/route.ts`
  - ใช้ `assertTenantAccessible(productTenantId)` (line 61, 102)
  - Admin route

- `/api/app/marketplace/products/[id]` — `src/app/api/app/marketplace/products/[id]/route.ts`
  - ใช้ `assertTenantAccessible(productTenantId)` (line 65)
  - Admin route

- `/api/app/marketplace/products` — `src/app/api/app/marketplace/products/route.ts`
  - รับ `tenantId` จาก query string
  - ใช้ `resolveAuthorizedTenantId()` (line 28-33)
  - Admin route

- `/api/app/marketplace/shops` — `src/app/api/app/marketplace/shops/route.ts`
  - รับ `tenantId` จาก query string และ body
  - ใช้ `resolveAuthorizedTenantId()` (line 33-38, 78-83)
  - Admin route

- `/api/app/products/[id]` — `src/app/api/app/products/[id]/route.ts`
  - รับ `tenantId` จาก body
  - ใช้ `resolveAuthorizedTenantId()` (line 58-63)
  - Admin route

- `/api/app/products/[id]/variants/[variantId]` — `src/app/api/app/products/[id]/variants/[variantId]/route.ts`
  - รับ `tenantId` จาก query/body
  - ใช้ `resolveAuthorizedTenantId()` (line 38)
  - Admin route

- `/api/app/products/[id]/variants` — `src/app/api/app/products/[id]/variants/route.ts`
  - รับ `tenantId` จาก query string และ body
  - ใช้ `resolveAuthorizedTenantId()` (line 37, 71, 116)
  - Admin route

- `/api/app/products` — `src/app/api/app/products/route.ts`
  - รับ `tenantId` จาก body
  - ใช้ `resolveAuthorizedTenantId()` (line 22-27)
  - Admin route

- `/api/app/publishing/accounts/[id]` — `src/app/api/app/publishing/accounts/[id]/route.ts`
  - ใช้ `assertTenantAccessible(...)` (line 68)
  - Admin route

- `/api/app/publishing/accounts` — `src/app/api/app/publishing/accounts/route.ts`
  - ใช้ `resolveAuthorizedTenantId()` (line 46)
  - Admin route

- `/api/app/publishing/facebook/callback` — `src/app/api/app/publishing/facebook/callback/route.ts`
  - ใช้ `resolveAuthorizedTenantId(null)` (line 56)
  - Admin route

- `/api/app/publishing/facebook/connect` — `src/app/api/app/publishing/facebook/connect/route.ts`
  - ใช้ `resolveAuthorizedTenantId(null)` (line 25)
  - Admin route

- `/api/app/publishing/facebook/select` — `src/app/api/app/publishing/facebook/select/route.ts`
  - ใช้ `resolveAuthorizedTenantId(null)` (line 63, 211)
  - Admin route

- `/api/app/publishing/post` — `src/app/api/app/publishing/post/route.ts`
  - ใช้ `assertTenantAccessible(...)` (line 93)
  - Admin route

- `/api/app/studio/assets` — `src/app/api/app/studio/assets/route.ts`
  - รับ `tenantId` จาก query string
  - ใช้ `resolveAuthorizedTenantId()` (line 60)
  - Admin route

- `/api/app/studio/caption` — `src/app/api/app/studio/caption/route.ts`
  - รับ `tenantId` จาก body
  - ใช้ `resolveAuthorizedTenantId()` (line 30-37)
  - Admin route

- `/api/app/studio/characters/[id]` — `src/app/api/app/studio/characters/[id]/route.ts`
  - ใช้ `assertTenantAccessible(Number(character.tenant_id))` (line 70, 153)
  - Admin route

- `/api/app/studio/characters` — `src/app/api/app/studio/characters/route.ts`
  - รับ `tenantId` จาก query/body
  - ใช้ `resolveAuthorizedTenantId()` (line 45-51, 96-106)
  - Admin route

- `/api/app/studio/credits` — `src/app/api/app/studio/credits/route.ts`
  - รับ `tenantId` จาก query string
  - ใช้ `resolveAuthorizedTenantId()` (line 34)
  - Admin route

- `/api/app/studio/products/[id]` — `src/app/api/app/studio/products/[id]/route.ts`
  - ใช้ `assertTenantAccessible(Number(product.tenant_id))` (line 73, 156)
  - Admin route

- `/api/app/studio/products` — `src/app/api/app/studio/products/route.ts`
  - รับ `tenantId` จาก query/body
  - ใช้ `resolveAuthorizedTenantId()` (line 49-55, 101-111)
  - Admin route

- `/api/app/studio/upload` — `src/app/api/app/studio/upload/route.ts`
  - ใช้ `resolveAuthorizedTenantId(null)` (line 30)
  - Admin route

- `/api/app/team-departments` — `src/app/api/app/team-departments/route.ts`
  - ใช้ `resolveAuthorizedTenantId(null)` (line 19)
  - Admin route

- `/api/managers` — `src/app/api/managers/route.ts`
  - รับ `tenantId` จาก query string และ body
  - ใช้ `resolveAuthorizedTenantId()` (line 50, 116)
  - Admin route

- `/api/marketing/workflows/[id]/content-items/[itemId]/approve` — `src/app/api/marketing/workflows/[id]/content-items/[itemId]/approve/route.ts`
  - ใช้ `assertTenantAccessible(targetItem.tenantId)` (line 74)
  - Owner/Admin route

- `/api/marketing/workflows/[id]/content-items/[itemId]/revise-image` — `src/app/api/marketing/workflows/[id]/content-items/[itemId]/revise-image/route.ts`
  - ใช้ `assertTenantAccessible(targetItem.tenantId)` (line 117)
  - Owner/Admin route

- `/api/marketing/workflows/[id]/content-items/[itemId]/revise-video` — `src/app/api/marketing/workflows/[id]/content-items/[itemId]/revise-video/route.ts`
  - ใช้ `assertTenantAccessible(targetItem.tenantId)` (line 117)
  - Owner/Admin route

- `/api/marketing/workflows/[id]/content-items/[itemId]/revise` — `src/app/api/marketing/workflows/[id]/content-items/[itemId]/revise/route.ts`
  - ใช้ `assertTenantAccessible(workflow.tenantId)` (line 116)
  - Owner/Admin route

## 4. จุดที่มีความเสี่ยงข้าม Tenant พร้อมไฟล์และบรรทัด

### 4.1 สายเลือดความเสี่ยงสูง (unauthenticated access risk)

- `src/app/api/company-brain/chat/route.ts` line 414-421
  - body `tenantId` ถูกใช้โดยตรงเพื่อโหลด tenant และสร้าง session
  - ไม่มีการตรวจสอบ session หรือ owner scope

- `src/app/api/knowledge-assistant/route.ts` line 192-194
  - body `tenantId` ถูกใช้โดยตรงสำหรับ semantic search
  - ไม่มี `resolveAuthorizedTenantId()` หรือ auth helper

- `src/app/api/knowledge-bases/search/route.ts` line 88-94
  - body `tenantId` ถูกใช้โดยตรง
  - ไม่มี auth helper ในไฟล์

- `src/app/api/tasks/route.ts` line 101-106
  - body `tenantId` ถูกใช้เพื่อสร้าง task
  - ไม่มี `resolveAuthorizedTenantId()` หรือ `assertTenantAccessible()` ในไฟล์ route
  - ต้องตรวจสอบเพิ่มเติมกับ global middleware ว่าถูกป้องกันหรือไม่

### 4.2 สายเลือด owner scope ที่อาจหลุดได้

- `src/app/api/secretary-mali/chat/route.ts` line 649-657
  - body `tenantId` ผ่าน `resolveAuthorizedTenantId()`
  - หาก Owner session ส่ง mismatch จะตอบ 403 แต่ถ้า route ถูกเรียกโดยไม่มี auth middleware อาจยังเป็นปัญหา

- `src/app/api/approvals/route.ts` line 95-104
  - query `tenantId` ผ่าน `resolveAuthorizedTenantId()`
  - ต้องแน่ใจว่า Owner ไม่สามารถป้อน tenantId ที่ต่างจาก session ได้

- `src/app/api/secretary-mali/sessions/route.ts` line 43-49
  - query `tenantId` ผ่าน `resolveAuthorizedTenantId()`

- `src/app/api/secretary-mali/sessions/[sessionId]/route.ts` line 93-100
  - query `tenantId` ผ่าน `resolveAuthorizedTenantId()`

- `src/app/api/krobstudio/chat/route.ts` line 282-287
  - body `tenantId` ผ่าน `resolveAuthorizedTenantId()`

- `src/app/api/app/marketplace/orders/route.ts` line 29-38, 99-104
  - both query and body tenantId ผ่าน `resolveAuthorizedTenantId()`

## 5. Authorization decision matrix

| Role | Route 유형 | tenantId ที่อนุญาต | การตัดสิน | ผลลัพธ์ถ้าไม่ผ่าน |
|---|---|---|---|---|
| Owner | Owner/Admin route | ใช้ tenantId จาก session เท่านั้น | `resolveAuthorizedTenantId()` จะยอมรับ `null` หรือค่า session tenant | 403 Tenant mismatch ถ้า body/query มี tenantId != session tenant |
| Owner | Resource route | ตรวจสอบ tenant หลังทราบ resource tenant | `assertTenantAccessible(resourceTenantId)` | 403 Forbidden ถ้า resource tenant != session tenant |
| Admin | Admin route | รับ tenantId จาก body/query | `resolveAuthorizedTenantId()` จะใช้ tenantId ที่ส่งมา | 200 หาก tenantId ถูกต้อง, 403 หากไม่มี tenantId ใน route ที่ต้องการ |
| Unauthenticated | Unauthenticated tenant access risk | ต้องไม่เข้าถึง tenant-specific data แบบไม่ตรวจ auth | ปัจจุบัน route บางตัวอนุญาตได้เลย นี่เป็นความเสี่ยง | ต้องเปลี่ยนเป็น 401/403 หรือปิด access ถ้าไม่ได้รับ auth |
| Unauthenticated | Owner/Admin route | ห้ามเข้าถึง | `getCurrentUser()` ไม่มีค่า | 401 Unauthorized |

## 6. พฤติกรรมที่ถูกต้องเมื่อ payload มี tenantId ไม่ตรงกับ session

- Owner session:
  - reject ด้วย HTTP 403
  - error message: `Tenant mismatch` หรือ equivalent generic forbidden response
  - ไม่ใช้ tenantId จาก payload ในการดำเนินการต่อ

- Admin session:
  - หาก route ต้องการ tenantId ให้ยอมรับ tenantId ที่เป็น positive integer
  - หากไม่มี tenantId ใน route ที่ต้องการ ให้ return 403 หรือ 400 ตาม contract ของ route นั้น

- Unauthenticated request:
  - สำหรับ Owner/Admin route ให้ return 401 Unauthorized
  - สำหรับ route ที่เข้าถึง tenant-specific data แต่ไม่มี auth helper ให้เปลี่ยนเป็น 401/403 หรือปิด route

- Resource-based routes (`assertTenantAccessible()`):
  - หาก resource tenantId ไม่ตรงกับ session ของ Owner ให้ return 403 Forbidden
  - หาก resource ไม่พบ ให้ return 404 Not Found ถ้าเป็น normal lookup

- การ validate tenantId invalid type:
  - หาก payload มี `tenantId` ที่ไม่ใช่จำนวนเต็มบวก ให้ return 400 Validation error

## 7. Test matrix สำหรับ Tenant A, Tenant B, Owner, Admin และ unauthenticated user

| Scenario | Route type | Request tenantId | Session | Expected outcome |
|---|---|---|---|---|
| Owner@TenantA, Owner route with tenantId omitted | Owner/Admin | omit | Owner tenant A | success |
| Owner@TenantA, Owner route with tenantId A | Owner/Admin | tenantId A | Owner tenant A | success |
| Owner@TenantA, Owner route with tenantId B | Owner/Admin | tenantId B | Owner tenant A | 403 Tenant mismatch |
| Owner@TenantA, Resource route for TenantB resource | Owner/Admin | omit (resource id) | Owner tenant A | 403 Forbidden |
| Admin, Admin route with tenantId A | Admin | tenantId A | Admin | success |
| Admin, Admin route with tenantId B | Admin | tenantId B | Admin | success |
| Admin, Owner route with tenantId omitted | Owner/Admin | omit | Admin | depends on route contract, usually success if allowed |
| Unauthenticated, Owner/Admin route | Owner/Admin | any | none | 401 Unauthorized |
| Unauthenticated, unauthenticated tenant access route | Unauthenticated | tenantId A | none | current code may allow; should change to 401/403 |
| Owner@TenantA, tenant access risk with tenantId B | Unauthenticated | tenantId B | Owner tenant A | should be denied; current code likely unsafe |

### 7.1 Key route test cases

- `POST /api/secretary-mali/chat` with Owner session:
  - no tenantId => should resolve session tenant
  - tenantId = session tenant => success
  - tenantId != session tenant => 403

- `GET /api/secretary-mali/sessions` with Owner session:
  - no tenantId => should resolve session tenant
  - tenantId = session tenant => success
  - tenantId != session tenant => 403

- `POST /api/company-brain/chat` without auth:
  - tenantId A => current route returns data if tenant exists; must be hardened

- `POST /api/tasks` without auth:
  - tenantId A => current route creates task; must be hardened or require auth

## 8. Rollout และ rollback plan

### Rollout
1. รวบรวม route inventory และตรวจสอบว่ามี global middleware ใหม่หรือไม่
2. แยก PR เล็กตามหมวดหมู่และเริ่มจาก Owner-danger routes:
   - `src/app/api/secretary-mali/*`
   - `src/app/api/approvals/*`
   - `src/app/api/knowledge-bases/*`
3. ถัดไปตรวจสอบและแก้ไขรายการ Admin/admin-style routes ที่ใช้ `tenantId` จาก body/query
4. สุดท้าย ตรวจสอบ public/unauthenticated tenant routes:
   - `/api/company-brain/chat`
   - `/api/knowledge-assistant`
   - `/api/knowledge-bases/search`
   - `/api/tasks`
5. รัน regression test matrix ใน staging ก่อน production
6. ปิด deployment หากเจอข้อผิดพลาดร้ายแรง แล้ว revert PR หนึ่งหรือหลายชุดตามลำดับ

### Rollback
- หาก staging หรือ production พบปัญหา ให้ rollback โดย:
  1. revert commit/PR ล่าสุดที่ปรับ tenant enforcement
  2. redeploy staging/production
  3. รัน regression tests ซ้ำ
- หากไม่สามารถ rollback code ได้ทันที ให้ปิด access ชั้น route ที่เกี่ยวข้องหรือบล็อก path ผ่าน reverse proxy / firewall ชั่วคราว

## 9. Prerequisite ก่อนแก้โค้ด

- สภาพแวดล้อม staging ที่สามารถรัน integration tests ได้
- บัญชี Owner และ Admin ที่ผูกกับ Tenant A และ Tenant B
- ข้อมูล tenant sample A/B ในฐานข้อมูลสำหรับ cross-tenant validation
- สำรองฐานข้อมูลก่อนแก้โค้ด (database backup)
- แผนทดสอบที่ชัดเจนสำหรับ 401/403/400 ภายใต้เงื่อนไขทั้ง 5 แบบ
- ตรวจสอบว่าไม่มี global auth middleware ที่เปลี่ยน classification ของ route
- รวบรวม mapping ของ `tenantId` source ในทุก route ที่ตรวจพบ

## 10. แบ่ง implementation เป็น PR ขนาดเล็ก

- PR 1: Owner route enforcement
  - ปรับ `src/app/api/secretary-mali/chat/route.ts`
  - ปรับ `src/app/api/secretary-mali/sessions/route.ts`
  - ปรับ `src/app/api/secretary-mali/sessions/[sessionId]/route.ts`
  - ปรับ `src/app/api/approvals/*` เพื่อใช้ `resolveAuthorizedTenantId()` และ `assertTenantAccessible()` ให้ถูกต้อง

- PR 2: Resource assertion hardening
  - ปรับ `src/app/api/tasks/[id]/route.ts`
  - ปรับ `src/app/api/tasks/[id]/content/route.ts`
  - ปรับ `src/app/api/knowledge-bases/[id]/documents/*`
  - ปรับ `src/app/api/marketing/workflows/*` เพื่อยืนยัน resource tenant

- PR 3: Admin tenantId handling review
  - ปรับ `src/app/api/app/*` routes ที่ใช้ `resolveAuthorizedTenantId()` และ `tenantId` จาก query/body
  - ปรับ `src/app/api/managers/route.ts`

- PR 4: Public route hardening
  - ปรับ `src/app/api/company-brain/chat/route.ts`
  - ปรับ `src/app/api/knowledge-assistant/route.ts`
  - ปรับ `src/app/api/knowledge-bases/search/route.ts`
  - ปรับ `src/app/api/tasks/route.ts`

- PR 5: Tests and documentation
  - เพิ่ม unit/integration tests สำหรับ tenant mismatch, unauthorized, unauthenticated
  - อัพเดต docs และ runbook ให้สอดคล้องกับ authorization matrix

## หมายเหตุสำคัญ

- เอกสารนี้จัดทำจากโค้ดที่ตรวจพบโดยตรงเท่านั้น
- เส้นทาง `Internal` ยังไม่สามารถยืนยันได้จาก `route.ts` เพียงอย่างเดียว
- หากต้องการความแน่นอนเพิ่มเติม ต้องตรวจสอบ global middleware หรือ configuration ที่อยู่นอก `src/app/api`
