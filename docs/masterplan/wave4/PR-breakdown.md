<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Wave 4 — Phân rã công việc & Giao làn Dev (`integrate/wave4`)

- **Ngày khóa kế hoạch:** 2026-12-04 (căn cứ [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md))
- **Nhánh tích hợp Core:** `integrate/wave4` (mở từ `3cacb5f35` sau khi gộp closeout Wave 3 P0 `#283`)
- **Nhánh tích hợp UI:** `integrate/wave4-ui` trong repo `maiychrus25/OpenCoop-UI-Workspace` (mở từ `integrate/core-1.46.0` @ `eccefd9`)
- **Mốc migration Prisma đã chốt sẵn cho từng làn** nhằm tránh tuyệt đối xung đột giữa các Dev Claude song song.

---

## 0. Nguyên tắc PO bắt buộc (Áp dụng cho MỌI PR Wave 4)

1. **KHÔNG merge vào `main`** khi các cổng Wave 3 (`WG-INT`, `WG-DEMO-OFF`, `WG-MOB`, `WG-PROD`) chưa xanh. Mọi PR Core mở vào **`integrate/wave4`**; mọi PR UI mở vào **`integrate/wave4-ui`**.
2. **Nút đóng Modal >= 44 px** (đã vá ở closeout Wave 3, giữ nguyên không hồi quy).
3. **Mật khẩu phân biệt rõ:** Nông dân PIN 6 số; Nhân viên >= 10 ký tự + `temporary: true` + không suy từ username/SĐT + ký tự.
4. **Cấm tuyệt đối `self_approved` mặc định ở tiền thật:** Chỉ cho phép ở `sandbox`, `demo` hoặc cờ khẩn cấp riêng kèm giới hạn, lý do bắt buộc và audit đầy đủ.
5. **Dual-run tối thiểu 1 kỳ quyết toán ở chế độ `shadow`:** Chưa được đổi số chính trên Dashboard hoặc kích hoạt A10 mục tiêu mới trước khi PO duyệt báo cáo đối soát.
6. **File chưa phân loại mặc định là `CONFIDENTIAL`:** Tuyệt đối không vào RAG, không gửi LLM ngoài. Chuyển `A -> B -> C` bắt buộc có log chênh lệch và người duyệt. `para seed` chỉ tạo dữ liệu `synthetic`, `0` PII, trạng thái `PUBLISHED`/`INTERNAL`, chưa mở quyền đọc `INTERNAL` cho `accountant` và `farmer` trước pilot.
7. **Vitality không tự chấm điểm khi thiếu dữ liệu:** Bỏ `appBonus`/`enabledAppCount`, trả `no_data` thay vì `95`/`94`.
8. **RPO <= 24h / RTO <= 2h là mục tiêu tham chiếu pilot, chưa phải SLA sản phẩm:** Staging chỉ dùng dữ liệu tổng hợp và khóa kết nối ra ngoài.
9. **Mọi số liệu, AI proposal và trạng thái workflow phải phân biệt rõ:** `real` | `synthetic` | `insufficient_evidence` (dùng chung `DataProvenance` tại `apps/web/src/domain/shared/data-provenance.ts`).

---

## 1. Phần A — Làn Nhẹ & Nền Phụ Trợ (Antigravity đã thực hiện trên `integrate/wave4`)

Đặc điểm: **0 sửa đổi `apps/web/prisma/schema.prisma`, 0 Prisma migration, 0 đụng độ nhánh nghiệp vụ lõi**, tạo sẵn các kiểu dùng chung, công tắc cờ và kịch bản vận hành để 4 làn Dev Claude làm ngay các phần nặng.

| ID | Gói | Phạm vi đã dựng | File chính | Trạng thái |
|---|---|---|---|---|
| `W4-L1` | PO NT-9, Mục 15 (`WP03-02`) | Hợp đồng `DataProvenance` dùng chung + module toán chuẩn `hpdi-formula@1.0.0` & `hpdi-mini@1.0.0` (số hữu tỷ `BigInt`, làm tròn half-up 1 chữ số, tổng `H+P+D+I === 100.0`, nhãn `"Mức HPDI-Mini (tự đánh giá)"`, hết hạn 90 ngày -> `insufficient_evidence`) | `apps/web/src/domain/shared/data-provenance.ts`, `apps/web/src/domain/hpdi/hpdi-mini.ts`, unit tests `data-provenance.test.ts`, `hpdi-mini.test.ts` | Xong trên `integrate/wave4` |
| `W4-L2` | `WP23-02`, PO Mục 16 | Script `backup-stack.sh` & `restore-stack.sh` (custom-format `pg_dump`, kiểm tra `SHA-256` trước `pg_restore`, chặn chạy nhầm production, hậu kiểm `audit.verify_chain()`, xuất báo cáo `pilot_reference_target_not_sla`), probe `GET /api/ready` + cho phép qua middleware/route-guards, tài liệu `WP23-02-recovery-validation.md` | `scripts/backup-stack.sh`, `scripts/restore-stack.sh`, `platform/tests/test_backup_restore.py`, `apps/web/src/app/api/ready/route.ts`, `apps/web/src/lib/api/readiness-probe.ts` | Xong trên `integrate/wave4` |
| `W4-L3` | PO Mục 13, `WP07-01 H-3`, `WP22-03` contract | Cổng CLI `./dxos para seed` (4 thư mục PARA, `synthetic`, `0` PII, `PUBLISHED`/`INTERNAL`, chỉ `platform_admin`/`manager`/`officer` — loại `accountant`/`farmer`), kiểm kiến trúc `no-direct-para-delete.test.ts`, cờ `DXOS_DATA_LIFECYCLE`, pure interface `LegalHoldPort` (`isHeld(scope)`), tài liệu `WP22-03-data-lifecycle-policy.md` | `platform/cli/dxos_cli/para_seed.py`, `platform/cli/tests/test_para_seed.py`, `apps/web/src/__tests__/architecture/no-direct-para-delete.test.ts`, `apps/web/src/domain/governance/legal-hold.ts`, `apps/web/src/lib/flags/data-lifecycle.ts`, `docs/masterplan/wave4/WP22-03-data-lifecycle-policy.md` | Xong trên `integrate/wave4` |
| `W4-L4` | `WP04-02` + Wave 4 plan | Đặc tả `WP04-02-honest-vitality-spec.md` & bảng phân công `PR-breakdown.md` | `docs/masterplan/wave4/WP04-02-honest-vitality-spec.md`, `docs/masterplan/wave4/PR-breakdown.md` | Xong trên `integrate/wave4` |

---

## 2. Phần B — Các Làn Nặng & Trọng Yếu Giao Cho Dev Claude

Chia thành **4 làn hoàn toàn độc lập** (3 làn Core từ `origin/integrate/wave4` + 1 làn UI từ `origin/integrate/core-1.46.0`), mỗi làn sở hữu thư mục mã nguồn và mốc timestamp migration riêng biệt:

| Làn Dev | Repo & Nhánh PR | Gói & PO Item | Mốc Migration Dự Phòng (không trùng) | Phạm vi nặng & trọng yếu | Nhãn & Cổng bắt buộc |
|---|---|---|---|---|---|
| **Claude Dev 1** | Core (`origin/integrate/wave4` -> `feat/w4-wp05-workflow-and-two-person-money`) | `WP05-03` (`#208`, `#209`, `K=3`) + `WP05-02` (PO Mục 6, 7, 8) | `20261204061000_step_owners_and_task_acceptance` | 1. Fix **#209** (A11 `skipped` không khóa quý ở `platform/agent/dxos_agent/__main__.py`) & **#208** (A10 đọc goal plugin `<app_id>.<key>` ở `improvement.py` / `goal-sources.ts`) bằng TDD.<br>2. Chốt `K = 3 ngày` (`period_closed_on_time_rate`, chưa đưa vào `TEA_GOAL_DEFS` trước baseline).<br>3. Bảng `core.step_owners`, mở rộng `staff_tasks` (`needs_acceptance`, `source_ref`, `outcome_summary`, `data_status`), `pilot-raci.ts`, API `submit`/`accept`/`reject`.<br>4. **Two-Person Money (`DXOS_TWO_PERSON_MONEY`):** kiểm soát 2 người cho `ticket.void`, `settlement.payout`, `ledger.adjust`; gắn `humanRequest: true` (loại khỏi AI stats); **CẤM TUYỆT ĐỐI `self_approved` tiền thật** (chỉ cho phép ở `sandbox`/`demo` hoặc cờ `DXOS_EMERGENCY_SELF_APPROVAL` có lý do bắt buộc + trần số tiền + audit đầy đủ). | **MONEY, SECURITY, AGENT** + Stack thật |
| **Claude Dev 2** | Core (`origin/integrate/wave4` -> `feat/w4-wp16-household-phone-and-metric-shadow`) | PO Mục 9, 10, 11 + `WP16-03` | `20261204062000_household_phone_per_htx_unique`<br>`20261204062500_metric_registry_shadow` | 1. **Migration phá vỡ `core.households` (`PO Mục 10`):** gỡ unique toàn cục trên `phone`, tạo `UNIQUE(htx_profile_id, phone)`, giữ nguyên dữ liệu cũ & hộ `phone NULL`, cập nhật toàn bộ `PrismaHouseholdRepository` / route / use-case liên quan + test 2 HTX trùng SĐT được phép, cùng HTX từ chối.<br>2. **Metric Registry v1 & Shadow Dual-Run (`WP16-03`):** bảng `core.metric_snapshots`, `MetricRegistry` giữ `Float`, **bắt buộc 6 trường** (`unit`, `window`, `source`, `owner`, `methodVersion`, `dataStatus`), khóa phiên bản (`QA-PF-41`), cô lập `htx_profile_id` (`QA-PF-35`), khớp 100% `docs/masterplan/wave0/evidence/WP16-02/golden-fixture.json` (`QA-PF-11`), chạy dual-run sau `DXOS_METRIC_SHADOW` **tuyệt đối không đổi số Dashboard chính hay A10** trước khi PO duyệt đối soát. | **METRIC, PII, MULTI-TENANT** + `golden-fixture.json` |
| **Claude Dev 3** | Core (`origin/integrate/wave4` -> `feat/w4-wp07-legal-hold-and-document-lifecycle`) | `WP22-03 DB` (PO Mục 17) + `WP07-02` (PO Mục 12) | `20261204063000_legal_holds`<br>`20261204063500_document_lifecycle` | 1. **Hiện thực `LegalHoldPort` đã đặt sẵn ở `domain/governance/legal-hold.ts`:** migration `core.legal_holds` + `PrismaLegalHoldRepository` (chỉ kiểm soát `isHeld(scope)` sau `DXOS_DATA_LIFECYCLE`, chưa bật xóa tự động trên dữ liệu thật).<br>2. **Vòng đời tài liệu bất biến (`WP07-02`):** tạo `core.document_spaces`, `core.documents`, `core.document_versions`, `core.document_publications`; rào cứng prefix `_store/` trên route `documents/*` & Telegram tool (chặn bypass URL/traversal); route/use-case publish bắt buộc `Idempotency-Key` + `expected_current_version_id` (409 Conflict khi cũ); cổng RAG sau `DXOS_DOC_LIFECYCLE`: **chưa phân loại mặc định là `CONFIDENTIAL`, cấm vào RAG & cấm gửi LLM ngoài**; `accountant`/`farmer` không được đọc `INTERNAL` trước pilot; chuyển `A -> B -> C` bắt buộc log chênh lệch + `approved_by` (`QA-PF-23`). | **SECURITY, PII, RAG** + DB Integration |
| **Claude Dev 4 (UI)** | UI Workspace (`origin/integrate/core-1.46.0` -> `integrate/wave4-ui`) | `WP04-03` (PO Mục 14) + `PO Mục 3` (tồn Wave 3 chuyển sang Wave 4) | N/A (repo UI) | 1. **Honest Vitality (`WP04-03`) theo [WP04-02-honest-vitality-spec.md](./WP04-02-honest-vitality-spec.md):** xóa sạch `appBonus`/`enabledAppCount` khỏi `organization-vitality.ts` & `PostgresOrganizationVitalityReader.ts`; bỏ mọi fallback `95`/`94`/`80`/`65` trên cả 5 trụ cột -> `no_data`/`null`; tách truy vấn từng trụ cột chống lỗi lan truyền (`source_error`); thêm `coverage` (`X/5`), `reasonVi`, `dataStatus` (`DataProvenance`); cập nhật `VitalityStrategyPanel.tsx` & `GenerateVitalityStrategyUseCase.ts`/`VitalityLlmAdapter.ts`; đảo 18 ca test trong `WP04-01/vitality-current-behavior.test.ts` (`QA-PF-03`).<br>2. **Mục UI chuyển Wave 4 (PO Mục 3):** Tìm kiếm thực thể (Entity search) & trạng thái trống `"Chưa có việc cần xử lý"`, kiểm tra Mobile 390px + Sáng/Tối. | **METRIC, UIUX** + Mobile 390 Sáng/Tối |

---

## 3. Quy tắc đồng bộ File Dùng Chung khi các Làn Core Claude mở PR về `integrate/wave4`

Khi từng làn Claude Core (1, 2, 3) hoàn tất hoặc khi Tech Lead/Coordinator hợp nhất 3 PR vào `integrate/wave4`, cần kiểm tra đồng thời 5 tệp ratchet toàn repo:

1. `apps/web/prisma/schema.prisma` — khai báo model mới với `@@schema("core")`.
2. `docs/database-schema.md` — bổ sung tài liệu bảng/cột mới để `python3 scripts/check-schema-doc.py` xanh (`exit 0`).
3. `apps/web/src/__tests__/architecture/core-model-access.test.ts` — thêm tên model camelCase mới vào danh sách `coreModels().sort()`, và **đặt toàn bộ gọi `prisma.<coreModel>` trong `src/infrastructure/**`** để `RECORDED_CALL_SITES` (`27`) không tăng!
4. `platform/tests/test_workflow_schema_names.py` — cập nhật `len(moved_tables())` đúng với tổng số bảng `core`/`tea` mới thêm.
5. `apps/web/src/__tests__/architecture/route-guards.test.ts` — mọi API route mới phải gọi `requireTenant` / `requireCareStaff` / `requireManagerSession` / `requirePlatformAdmin` trực tiếp (hoặc qua helper 1 cấp trong cùng file).
6. Chạy đầy đủ trước khi gửi review:
   - `bash scripts/validate-structure.sh`
   - `bash scripts/check-domain-purity.sh`
   - `python3 scripts/check-schema-doc.py`
   - `uv run --with pytest --with pyyaml --with jsonschema pytest platform/tests platform/agent/tests -q`
   - `cd apps/web && ./node_modules/.bin/tsc --noEmit -p . && npx jest --runInBand`
