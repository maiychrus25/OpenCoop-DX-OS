<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->

<!-- REUSE-IgnoreStart -->

# Wave 6 — Phân rã công việc & Giao làn Dev (`integrate/wave6`)

- **Ngày khóa kế hoạch:** 2026-12-04
- **Nhánh tích hợp Core:** `integrate/wave6` (mở từ `integrate/wave5` — **TUYỆT ĐỐI KHÔNG mở PR vào `main`**!)
- **Nhánh tích hợp UI:** `integrate/wave6-ui` trong repo `maiychrus25/OpenCoop-UI-Workspace` (mở từ `integrate/wave5-ui`)
- **Mốc migration Prisma Wave 6 (`081000..084000`):** Nối tiếp tuyệt đối sau Wave 4 (`061000..063500`) và Wave 5 (`071000..074000`) để 4 làn Dev Claude **không bao giờ xung đột migration**.

---

## 0. Nguyên tắc Bắt buộc (Áp dụng cho MỌI PR Wave 6)

1. **Không chạm `main`:** Core PR mở vào `integrate/wave6`; UI PR mở vào `integrate/wave6-ui`.
2. **Feature flags mặc định TẮT:** `DXOS_ACTION_HUB`, `DXOS_DX_JOURNEY`, `DXOS_DATA_LIFECYCLE`, `DXOS_DOC_CLASSIFICATION`, `DXOS_HPDI_ASSESSMENT`, `DXOS_EXTERNAL_LLM`, `DXOS_MONEY_STEP_UP` đều giữ mặc định tắt cho tới khi qua cổng kiểm thử & PO ký duyệt.
3. **Bảo toàn 9 nguyên tắc PO ([PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md)):**
   - Thiếu bằng chứng -> `insufficient_evidence` / `no_data` / `abstain`; không bao giờ lấy số giả hoặc điểm mục tiêu làm kết quả.
   - Bất biến tiền & PHI (`app_tea`): từ chối trước khi ghi tiền; không tự ý tính thuế/tỷ giá hay kê thuốc bằng LLM.
   - Mobile `390px` + Desktop `1280px/1440px`, cả Sáng/Tối, nút đóng modal >= `44px`, không tràn ngang, keyboard focus & contrast đạt chuẩn.
4. **Tuân thủ 5 file ratchet toàn repo** (xem §3 [wave4/PR-breakdown.md:54-68](../wave4/PR-breakdown.md#L54-L68)) và gắn header `SPDX-License-Identifier: MIT` cho mọi tệp mới.

---

## 1. Phần A — Hạng mục `em` (Antigravity) ĐÃ Hoàn thành cho Wave 6

| Task ID | Hạng mục đã hoàn tất | Bằng chứng trong repo (`integrate/wave4` @ `12443e738`) |
|---|---|---|
| `WP11-03` | Digital Playbook v1.0.0 theo 4 vai trò (`manager`, `accountant`, `officer`, `farmer`), ánh xạ `workflowStepCode -> sopId` ghim phiên bản, FAQ & feedback payload | [digital-playbook.ts](../../../apps/web/src/domain/playbook/digital-playbook.ts), [digital-playbook.test.ts](../../../apps/web/src/__tests__/domain/playbook/digital-playbook.test.ts), [docs/masterplan/playbook/README.md](../playbook/README.md) |
| `WP25-02` | Công cụ kiểm toán 5S số chỉ đọc (`readOnly = true`, `deletedItemsCount = 0`, Legal Hold guard) & trình benchmark staging (`pilot_reference_target_not_sla`) | [audit-5s-dryrun.py](../../../scripts/audit-5s-dryrun.py), [benchmark-staging.py](../../../scripts/benchmark-staging.py), [test_5s_and_benchmark.py](../../../platform/tests/test_5s_and_benchmark.py), [WP25-02-5s-audit-and-benchmark.md](./WP25-02-5s-audit-and-benchmark.md) |
| **9 Bộ công cụ `EXTERNAL` + `W3-17`** | Biểu mẫu thực địa, phiếu consent Nghị định 13/2023, UAT sheet 390×844, baseline 3 nguồn, shadow sign-off & sổ TCO cho `WP02-02/03`, `WP15-01`, `WP11-04`, `W3-17`, `WP24-02/03`, `WP21-03`, `WP25-03`, `WP10-03` | [docs/masterplan/external-kits/README.md](../external-kits/README.md) và 3 kit chi tiết trong `docs/masterplan/external-kits/` |
| `WP06-01`, `WP08-01`, `WP10-01`, `WP13-01`, `WP14-01/02`, `WP18-01` *(specs)* | Bộ 7 đặc tả kiến trúc & nghiệm thu Wave 6 chuẩn bị song song cho 4 làn Dev | Triển khai trên nhánh spec song song; hợp nhất vào `integrate/wave5`/`integrate/wave6` làm đầu vào bắt buộc cho Dev 1–4 trước khi code |

---

## 2. Phần B — Phân chia 15 Hạng mục Nặng cho 4 Làn Claude Dev (`integrate/wave6`)

> **Kiểm đếm nhiệm vụ Wave 6:** Gồm **13 Task ID độc quyền** (`WP05-04`, `WP06-02`, `WP06-03`, `WP09-03`, `WP13-02`, `WP13-03`, `WP14-03`, `WP18-02`, `WP20-02`, `WP22-04`, `WP08-02`, `WP08-03`, `WP10-02`) cộng **2 phần tích hợp giao diện chéo repo trên `integrate/wave6-ui`** (khung My Work/Care Queue `WP05-04`/`WP09-03` và Anomaly Drill-down `WP18-02` ghép vào Action Hub `WP08-02`) -> tổng cộng **15 hạng mục thực thi trên 4 làn**.

| Làn Dev | Repo & Nhánh PR | Nhiệm vụ (`Task ID`) | Mốc Migration Dự Phòng (không trùng) | Phạm vi Trọng tâm & Tiêu chí Chấp nhận | Cổng / Nhãn |
|---|---|---|---|---|---|
| **Claude Dev 1** | Core (`integrate/wave6` -> `feat/w6-mywork-notes-care-queue`) | `WP05-04`, `WP06-02`, `WP06-03`, `WP09-03` | `20261204081000_quick_notes_calendar_and_care_queue` | 1. **Hàng đợi My Work theo Role (`WP05-04`):** Hiển thị việc theo vai trò, link nguồn (`source_ref`), deadline, `reassign`/`complete` kèm evidence bắt buộc, test RACI không để tác vụ mồ côi khi bàn giao.<br>2. **Quick Notes & Calendar Idempotent (`WP06-02`, `WP06-03`):** Đồng bộ quick notes cá nhân theo quyền (không lưu dữ liệu nhạy cảm vào `localStorage`), chuyển `note -> task` idempotent qua `StaffTaskService` (không tạo hệ task thứ hai), priority & calendar adapter có consent; test mobile/desktop + offline/error + link SOP đúng version (`WP11-03`).<br>3. **Hàng đợi Care theo Topic/Status (`WP09-03`):** SLA warning, tách response time vs resolution time, CSAT missing không tính `0` sao, **Zalo inbound chỉ nhận khi đã verified** (`U07` pass). | **WORKFLOW, PII, UIUX** (`QA-PF-08`, `18`, `19`, `20`, `21`, `22`, `25`, `30`, `31`) |
| **Claude Dev 2** | Core (`integrate/wave6` -> `feat/w6-tea-hrm-erp-anomaly`) | `WP13-02`, `WP13-03`, `WP14-03`, `WP18-02` | `20261204082000_tea_invariants_hrm_erp_and_anomaly` | 1. **Bất biến Chè Core & Offline Retry (`WP13-02`, `WP13-03`):** Chỉ vá đúng các gap đã tái hiện ở `WP13-01`; ghi rejection audit tối thiểu, safe offline retry không mất/nhân đôi giao dịch, PHI không thể bypass, tồn kho không âm, không ghi tiền khi từ chối, không double payment; chạy regression `U03–U06` đối soát lượng/tiền E2E.<br>2. **HRM/ERP Approved Capabilities (`WP14-03`):** Chỉ build/tích hợp các capability đã được PO duyệt ở `WP14-01/02`; viết contract tests, chứng minh cài/gỡ không gãy Core & không mất dữ liệu (`U11` pass).<br>3. **KPI Anomaly Drill-Down (`WP18-02`):** Drill-down nguyên nhân/giả thuyết từ `WP18-01` theo luồng pilot, mở action/owner có kiểm quyền, nêu rõ `uncertainty`; **không mô phỏng forecast nếu thiếu data**. | **MONEY, PHI, METRIC** (`QA-PF-10`, `29`, `33`, `38`) |
| **Claude Dev 3** | Core (`integrate/wave6` -> `feat/w6-grounded-ai-and-rights`) | `WP20-02`, `WP22-04` | `20261204083000_data_subject_rights_and_retention` | 1. **Benchmark & Grounded AI Pipeline (`WP20-02`):** Benchmark chất lượng/latency/cost theo evaluation set của [WP20-01](../wave5/WP20-01-deterministic-ml-llm-inventory.md); vá `ChatbotUseCase` ép `abstain` khi `ragContextStr === ''` (bỏ fallback `'Dữ liệu hệ thống'` giả), mọi tính toán đơn vị/tiền/kg dùng deterministic snapshot, chặn tư vấn thuốc/ATTP không an toàn; bổ sung SHA-256 pin & ngưỡng `uncertain` cho model `general` hoặc đánh dấu unverified; **không deploy model chưa pass gate**.<br>2. **Data Subject Rights, Export Restrictions & Retention (`WP22-04`):** Thực thi request tracking (`access/export/rectify/delete`), tôn trọng `LegalHoldPort` (`isHeld(scope)` chặn xóa trái nghĩa vụ pháp lý), xuất khẩu có masking/watermark theo phân loại, kết hợp negative P0 security suite (0 cross-tenant leak). | **SECURITY, PII, AI** (`QA-PF-48`, `60`, `63`, `68`) |
| **Claude Dev 4** | UI Workspace (`OpenCoop-UI-Workspace: integrate/wave6-ui`, phối hợp Core route nếu cần) | `WP08-02`, `WP08-03`, `WP10-02` (+ UI shell cho `WP05-04`/`WP09-03`/`WP18-02`) | N/A (hoặc `20261204084000_*` nếu cần bảng `core.dx_journeys` trên Core) | 1. **Action Hub Role Home (`WP08-02`):** Dựng Role Home, Action Queue, KPI card status + drill-down, role switch, chế độ 0-plugin trung tính sau cờ **`DXOS_ACTION_HUB`** (mặc định TẮT); **0 dữ liệu hardcoded**, đầy đủ 5 trạng thái `empty / loading / error / permission / stale`.<br>2. **Tích hợp HPDI-Mini & Vitality Tách biệt (`WP08-03`):** Đặt cạnh nhau nhưng **không trộn** card Vitality (Wave 4 `WP04-03`) và card HPDI-Mini (Wave 5 `WP03-04`); tối ưu giao diện xã viên 390px, keyboard focus & contrast; kiểm `U08/U13` (tìm 3 việc ưu tiên `<= 60s`, không nhầm mục tiêu là kết quả).<br>3. **DX Journey ("Đánh lấn") (`WP10-02`):** Tích hợp luồng `assessment -> pain -> quick win -> review` nối assessment/goals/tasks sau cờ **`DXOS_DX_JOURNEY`** (mặc định TẮT); lưu lịch sử theo evidence, **thiếu P/D tuyệt đối không khuyến nghị tự hành**; không tự cài plugin. | **UIUX, A11Y, METRIC** + Mobile 390 Sáng/Tối (`QA-PF-13`, `15`, `24`, `36`, `37`) |

---

## 3. Prompt Copy-Paste Sẵn sàng Giao cho 4 Làn Claude Dev (Wave 6)

### Prompt 1 — Giao cho Claude Dev 1 (`feat/w6-mywork-notes-care-queue`)
```text
Bạn là Claude Dev 1 phụ trách làn My Work, Quick Notes & Care Queue (Wave 6) trên repo Core.
BRANCHING:
- Checkout từ `origin/integrate/wave6`, tạo nhánh `feat/w6-mywork-notes-care-queue`.
- Mọi PR mở vào `integrate/wave6` — TUYỆT ĐỐI KHÔNG mở PR vào `main`.
- Mốc migration Prisma DÀNH RIÊNG cho bạn: `20261204081000_quick_notes_calendar_and_care_queue`.

PHẠM VI NHIỆM VỤ (`WP05-04`, `WP06-02`, `WP06-03`, `WP09-03`):
1. Đọc trước: `docs/masterplan/wave6/PR-breakdown.md`, spec `WP06-01`, `docs/masterplan/playbook/README.md`, và kết quả `WP05-02` + `WP09-01/02` trên `integrate/wave5`.
2. `WP05-04` (My Work Queue theo Role): Hoàn thiện hàng đợi công việc theo vai trò, liên kết `source_ref`, deadline, `reassign`/`complete` bắt buộc evidence và test RACI chống task mồ côi.
3. `WP06-02` & `WP06-03` (Quick Notes & Calendar):
   - Đồng bộ ghi chú cá nhân theo quyền (KHÔNG lưu nội dung nhạy cảm vào `localStorage`); chuyển `note -> task` idempotent dùng lại `StaffTaskService` (tuyệt đối không tạo hệ thống task thứ hai).
   - Adapter lịch có kiểm soát quyền/consent; hỗ trợ retry khi offline/error không sinh task trùng; mở được SOP đúng phiên bản ghim từ `WP11-03`; kiểm tra desktop + mobile 390px.
4. `WP09-03` (Care Queue & CSAT):
   - Hàng đợi yêu cầu theo topic/status, SLA warning, tách rõ `first_response_time` vs `resolution_time`, missing CSAT không tính `0` sao.
   - Zalo inbound chỉ nhận khi đã verified chữ ký/liên kết; đạt kịch bản `U07`.

RÀO CHẮN REPO & VERIFY:
- Tuân thủ 5 file ratchet (`docs/database-schema.md`, `core-model-access.test.ts`, `test_workflow_schema_names.py`, `route-guards.test.ts`).
- Chạy sạch structure, domain purity, schema-doc, pytest và Jest (gồm desktop + 390px) trước khi báo xong.
```

### Prompt 2 — Giao cho Claude Dev 2 (`feat/w6-tea-hrm-erp-anomaly`)
```text
Bạn là Claude Dev 2 phụ trách làn Tea Core Invariants, HRM/ERP Capabilities & Anomaly Drill-Down (Wave 6) trên repo Core.
BRANCHING:
- Checkout từ `origin/integrate/wave6`, tạo nhánh `feat/w6-tea-hrm-erp-anomaly`.
- Mọi PR mở vào `integrate/wave6` — TUYỆT ĐỐI KHÔNG mở PR vào `main`.
- Mốc migration Prisma DÀNH RIÊNG cho bạn: `20261204082000_tea_invariants_hrm_erp_and_anomaly`.

PHẠM VI NHIỆM VỤ (`WP13-02`, `WP13-03`, `WP14-03`, `WP18-02`):
1. Đọc trước: `docs/masterplan/wave6/PR-breakdown.md`, các spec `WP13-01`, `WP14-01`, `WP14-02`, `WP18-01` (trên `integrate/wave6`), `apps/web/src/application/weighing/withdrawal-gate.ts`, và `apps/web/src/domain/ledger/settlement.ts`.
2. `WP13-02` & `WP13-03` (Tea Core Invariants & U03–U06):
   - Chỉ sửa đúng các gap đã tái hiện ở `WP13-01`; ghi rejection audit tối thiểu, safe offline retry, đối soát sổ cái.
   - Đảm bảo PHI không bao giờ bị bypass, inventory không âm, không ghi tiền khi từ chối, không double payment. Chạy regression `U03–U06` theo role và fixture.
3. `WP14-03` (HRM/ERP Approved Capabilities):
   - Chỉ hoàn thiện/tích hợp các capability đã được PO phê duyệt ở `WP14-02` (không giả lập full payroll/ERP).
   - Viết contract tests, kiểm tra cài/gỡ nâng cấp/rollback không làm gãy Core hay mất dữ liệu, quyền đúng; `U11` pass.
4. `WP18-02` (KPI Anomaly Drill-Down):
   - Xây drill-down nguyên nhân/giả thuyết theo luồng pilot, mở action/owner có kiểm quyền, hiển thị rõ mức bất định (`uncertainty`) và phân biệt diagnostic vs causal claim.
   - Tuyệt đối không chạy mô phỏng forecast nếu thiếu dữ liệu đầu vào.

RÀO CHẮN REPO & VERIFY:
- Tuân thủ 5 file ratchet (`docs/database-schema.md`, `core-model-access.test.ts`, `test_workflow_schema_names.py`, `route-guards.test.ts`).
- Chạy sạch structure, domain purity, schema-doc, pytest và Jest trước khi báo xong.
```

### Prompt 3 — Giao cho Claude Dev 3 (`feat/w6-grounded-ai-and-rights`)
```text
Bạn là Claude Dev 3 phụ trách làn Grounded AI Benchmark & Data Subject Rights (Wave 6) trên repo Core.
BRANCHING:
- Checkout từ `origin/integrate/wave6`, tạo nhánh `feat/w6-grounded-ai-and-rights`.
- Mọi PR mở vào `integrate/wave6` — TUYỆT ĐỐI KHÔNG mở PR vào `main`.
- Mốc migration Prisma DÀNH RIÊNG cho bạn: `20261204083000_data_subject_rights_and_retention`.

PHẠM VI NHIỆM VỤ (`WP20-02`, `WP22-04`):
1. Đọc trước: `docs/masterplan/wave5/WP20-01-deterministic-ml-llm-inventory.md`, `docs/masterplan/wave4/WP22-03-data-lifecycle-policy.md`, `apps/web/src/domain/governance/legal-hold.ts`, `apps/web/src/application/chatbot/ChatbotUseCase.ts`, và `apps/disease-api/app/main.py`.
2. `WP20-02` (Grounded AI & Benchmark):
   - Chạy benchmark trên evaluation set chuẩn (30+ case `ChatbotUseCase` + bộ test `apps/disease-api`), xuất báo cáo chất lượng / độ trễ p50-p95 / chi phí.
   - Vá `ChatbotUseCase`: khi `ragContextStr === ''` ở `technical`/`market`, ép short-circuit `abstain` tất định (không gọi LLM, bỏ fallback `'Dữ liệu hệ thống'` giả). Mọi phép tính đơn vị/kg/tiền thực hiện tất định từ snapshot.
   - Chặn tư vấn thuốc BVTV/ATTP chưa xác nhận; bổ sung checksum pin hoặc đánh dấu `experimental/unverified` cho `general` model ở `disease-api`; không deploy model chưa qua release gate.
3. `WP22-04` (Data Subject Rights, Export Restrictions & Retention):
   - Hiện thực workflow theo dõi yêu cầu quyền dữ liệu (`access / export / rectify / delete`), kiểm tra `LegalHoldPort.isHeld(scope)` trước mọi thao tác lưu trữ/xóa (giữ sau cờ `DXOS_DATA_LIFECYCLE`), áp đặt hạn chế export theo phân loại dữ liệu.
   - Viết negative P0 security suite: chứng minh không xóa trái nghĩa vụ Legal Hold, không rò rỉ chéo tenant, không export dữ liệu vượt phân loại.

RÀO CHẮN REPO & VERIFY:
- Tuân thủ 5 file ratchet (`docs/database-schema.md`, `core-model-access.test.ts`, `test_workflow_schema_names.py`, `route-guards.test.ts`).
- Chạy sạch structure, domain purity, schema-doc, pytest và Jest trước khi báo xong.
```

### Prompt 4 — Giao cho Claude Dev 4 (`OpenCoop-UI-Workspace: integrate/wave6-ui`)
```text
Bạn là Claude Dev 4 phụ trách làn Action Hub, HPDI/Vitality Integration & DX Journey UI (Wave 6) trên `OpenCoop-UI-Workspace`.
BRANCHING:
- Checkout từ `origin/integrate/wave5-ui` trong repo `maiychrus25/OpenCoop-UI-Workspace` -> tạo nhánh `integrate/wave6-ui`.
- TUYỆT ĐỐI KHÔNG mở PR vào `main`. (Nếu cần bảng `core.dx_journeys` ở Core, phối hợp mở PR Core vào `integrate/wave6` với mốc migration DÀNH RIÊNG `20261204084000_dx_journeys_and_action_hub_prefs`).

PHẠM VI NHIỆM VỤ (`WP08-02`, `WP08-03`, `WP10-02` + UI shell phối hợp):
1. Đọc trước: `docs/masterplan/wave6/PR-breakdown.md`, spec `WP08-01` & `WP10-01` (nếu đã merge), `docs/masterplan/wave4/WP04-02-honest-vitality-spec.md`, và kết quả `WP03-04` trên `integrate/wave5-ui`.
2. `WP08-02` (Action Hub Role Home):
   - Dựng Role Home, Action Queue, KPI card có trạng thái + drill-down, role switch, và chế độ 0-plugin trung tính sau cờ `DXOS_ACTION_HUB` (mặc định **TẮT**).
   - Cấm tuyệt đối hardcoded data; bắt buộc có đủ 5 trạng thái UI: `empty / loading / error / permission / stale`; action hiển thị đúng RBAC.
3. `WP08-03` (Tích hợp HPDI/Vitality Tách biệt & Accessibility):
   - Hiển thị tách biệt rõ card HPDI-Mini (`"Mức HPDI-Mini (tự đánh giá)"`) và card Honest Vitality (`no_data` khi thiếu dữ liệu), không gộp điểm.
   - Tối ưu responsive xã viên (Mobile `390px` + Desktop `1280px/1440px`, Sáng/Tối), keyboard focus ring & contrast WCAG, đạt `U08/U13` (tìm 3 việc ưu tiên `<= 60s`, không nhầm mục tiêu là kết quả).
4. `WP10-02` (DX Journey "Đánh lấn"):
   - Tích hợp flow `assessment -> pain -> quick win -> review` nối assessment/goals/tasks sau cờ `DXOS_DX_JOURNEY` (mặc định **TẮT**).
   - Lưu lịch sử tiến độ theo evidence, không tự động cài plugin; khi thiếu dữ liệu P/D tuyệt đối không hiển thị khuyến nghị tự hành.

RÀO CHẮN UI & VERIFY:
- Kiểm tra `expectNoOverflow` ở 390px và 1280px (Sáng & Tối), nút đóng modal >= 44px, không đè chữ, chạy Jest + Playwright UI specs trước khi báo xong.
```

<!-- REUSE-IgnoreEnd -->
