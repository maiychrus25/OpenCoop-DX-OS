<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# WP21-01 — Đặc tả Taxonomy Outcome/Error, Chi phí trên Outcome & Chính sách Ngân sách Preflight (`PF-14`, `PF-45`, `PF-51`, `PF-52`)

- **Ngày lập:** 2026-12-04
- **Nhánh baseline kiểm tra:** `feat/w5-spec-ai-waves` (commit `12443e738` trên `integrate/wave4`)
- **Phạm vi PF / QA:** `PF-14`, `PF-45`, `PF-51`, `PF-52` (`QA-PF-14`, `QA-PF-45`, `QA-PF-51`, `QA-PF-52`)
- **Căn cứ bắt buộc:** [WP19-01.md](../wave0/WP19-01.md) (F2, F3, F4, F7), [WP24-01.md](../wave0/WP24-01.md) (F4, F5, I-metrics), [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md) (Nguyên tắc 4, 5, 9; Mục 7)

---

## 1. Nguyên tắc Tách biệt Cốt lõi: `Approval` ≠ `Real-World Outcome`

Từ audit [WP19-01.md](../wave0/WP19-01.md) và [WP24-01.md](../wave0/WP24-01.md), hệ thống hiện mới theo dõi trạng thái đề xuất (`proposed`, `approved`, `executed`, `failed`, `rejected`, `expired`, `stale`, `sent_to_staff_app`) tại [proposal.ts:6-15](../../../apps/web/src/domain/agent/proposal.ts#L6-L15) và mới có cơ chế ghi hiệu quả cho riêng A10 tại [RecordImprovementEffectUseCase.ts](../../../apps/web/src/application/agent/improvement/RecordImprovementEffectUseCase.ts). Điều này gây 3 sai lệch cần chấm dứt ở Wave 5 (`WP21-02`):

1. **Duyệt (`approval`) KHÔNG phải là kết quả thực tế (`real-world outcome`):** Một đề xuất được `approved` và `executed` (ví dụ gửi nhắc nhở, mở task, duyệt nhật ký) chỉ chứng minh hệ thống đã thực thi lệnh kỹ thuật; nó **không** chứng minh việc đồng ruộng đã làm xong, khách hàng không còn khiếu nại, hoặc lỗi cân/quyết toán đã hết.
2. **Yêu cầu do con người khởi tạo (`origin === 'user'` / `humanRequest: true`) KHÔNG bao giờ được tính vào tỷ lệ chấp nhận AI (`AI acceptance`):**
   - Trong [CreateUserDraftUseCase.ts:31-38](../../../apps/web/src/application/agent/intake/CreateUserDraftUseCase.ts#L31-L38), bản nháp do nông dân/cán bộ gửi qua Telegram/Zalo vẫn tạo bản ghi `agent_proposals` với `agent: 'assistant'` và `origin: 'user'`.
   - Trong Wave 4 Dev 1 (`WP05-02`, [PR-breakdown.md:47](../wave4/PR-breakdown.md#L47)), các yêu cầu kiểm soát tiền 2 người cũng mang cờ `humanRequest: true`.
   - **Quy tắc bắt buộc (`PF-14`):** Mọi thống kê `AI proposal acceptance`, `shadow match rate`, `autopilot probation` và `A10 improvement` **bắt buộc lọc `origin === 'agent' AND humanRequest === false`**. Các đề xuất có `origin === 'user'` hoặc `humanRequest === true` được tính vào nhóm `human_initiated` riêng biệt.
3. **Lần chạy lỗi / hết hạn / bị từ chối / `stale` không bao giờ tính là `success` kỹ thuật hay nghiệp vụ**, nhưng **vẫn phải cộng đủ 100% chi phí model + hạ tầng + thời gian xử lý** ([WP24-01.md:115](../wave0/WP24-01.md#L115)).

---

## 2. Taxonomy Chuẩn cho `Execution` & `Real-World Outcome` (`PF-14`, `PF-51`)

### 2.1 Hai lớp trạng thái tách biệt (không gộp chung)

| Lớp đo | Trường chuẩn trên `agent_runs` / `agent_outcomes` | Tập giá trị hợp lệ | Ý nghĩa & Quy tắc ghi nhận |
|---|---|---|---|
| **Lớp A: Execution Status** (Kỹ thuật thực thi) | `execution_status` | `running`, `executed_ok`, `exec_failed`, `rejected_by_human`, `policy_blocked`, `stale`, `expired`, `skipped_budget`, `skipped_no_data`, `handoff_to_human` | Phản ánh đúng bước thực thi. Vá lỗi [DecideProposalUseCase.ts:303-308](../../../apps/web/src/application/agent/DecideProposalUseCase.ts#L303-L308): khi action đã commit mà `markExecuted` lỗi DB, không để treo `approved` rồi `failInterrupted` thành `failed` sai chiều; phải retry idempotent hoặc gắn `bookkeeping_pending` để đối soát. |
| **Lớp B: Real-World Outcome** (Kết quả nghiệp vụ ngoài đời) | `outcome_status` | `pending_observation`, `verified_achieved`, `verified_partial`, `verified_no_effect`, `rework_required`, `adverse_event`, `unmeasured` | Mặc định `pending_observation` (không tự điền `verified_achieved` lúc `executed`!). Chỉ chuyển `verified_*` / `rework_required` / `adverse_event` khi có bằng chứng hậu kiểm từ bảng nghiệp vụ hoặc xác nhận người dùng. Quá cửa sổ quan sát mà không có bằng chứng -> `unmeasured` (không tính thành công). |

### 2.2 Bản đồ Outcome Nghiệp vụ theo từng nhóm Hành động / Agent

| Nhóm Agent / Kind | `execution_status` thành công kỹ thuật | Nguồn bằng chứng cho `outcome_status` thực tế | Điều kiện `verified_achieved` vs `rework_required` |
|---|---|---|---|
| `A1 journal-review` (`journal.approve`, `journal.reject`) | `executed_ok` | `journal_entries` + `fresh_leaf_tickets` / kiểm tra chéo cán bộ | `verified_achieved`: nhật ký duyệt không bị mở lại/sửa và không vi phạm PHI lúc cân; `rework_required`: phải sửa/hủy sau duyệt |
| `A2`/`A3`/`A4`/`cross-check` (`notification.*`, `disease.inspection`, `staff.task.create`) | `executed_ok` / `sent_to_staff_app` | `staff_tasks.outcome_summary` (WP05-02), `disease_reports.confirmed_at`, ack từ app nhân viên | `verified_achieved`: task/inspection đóng kèm evidence hợp lệ đúng hạn; `unmeasured`: chỉ gửi thông báo nhưng không có ack/hành động |
| `A13 customer_care` | `executed_ok` (pass `guard.ts`) hoặc `handoff_to_human` | Phiên chat tiếp theo, ticket chăm sóc (`WP09-02`), CSAT sau đóng | `verified_achieved`: khách không hỏi lại cùng vấn đề trong 24h & không chuyển khiếu nại; `handoff_to_human` tính riêng (không tính `AI success`) |
| `A10 improvement` (`improvement.adopt`) | `executed_ok` | [RecordImprovementEffectUseCase.ts](../../../apps/web/src/application/agent/improvement/RecordImprovementEffectUseCase.ts) (`after: '2w'|'4w'`, `verdict`) | `helped` -> `verified_achieved`; `no_effect` -> `verified_no_effect`; `drop` -> `rework_required` / `adverse_event` |
| `A11 strategy`, `A5 bulletin`, `A12 app-builder` | `executed_ok` | Review của manager / lượt đọc & sử dụng thực tế | Có hành động tiếp theo hoặc xác nhận áp dụng từ manager; `origin: 'user'` (`A7` draft) tách khỏi AI acceptance |

### 2.3 Error Taxonomy Chuẩn (`error_category`)
Mọi run hoặc execution thất bại bắt buộc phân loại vào 1 trong 7 mã chuẩn (không dùng chuỗi tự do làm khóa thống kê):
1. `budget_exhausted_or_unpriced`: hết ngân sách tháng hoặc model chưa có giá khi có hạn mức.
2. `external_llm_disabled`: `DXOS_EXTERNAL_LLM` tắt nhưng bị ép gọi provider ngoài.
3. `provider_unavailable_or_timeout`: Ollama/provider ngoài timeout, HTTP 429/5xx, hoặc JSON sai schema.
4. `policy_or_rbac_blocked`: chặn bởi `evaluateProposalPolicy` (`money`, `foodSafety`, `bounds`, `self_approval`, allowlist).
5. `evidence_stale_or_invalid`: hash bằng chứng lệch, dữ liệu đã thay đổi, hoặc plugin `checksPath` từ chối.
6. `execution_domain_error`: lỗi nghiệp vụ khi thực thi action (ví dụ kỳ đã chốt, phiếu đã hủy).
7. `bookkeeping_or_infra_error`: lỗi DB/outbox sau khi thực thi hoặc crash giữa chừng.

---

## 3. Bộ Chỉ số Đánh giá & Cost-per-Outcome (`PF-51`, `PF-52`)

Mọi công thức phải đọc qua **Metric Registry** dùng chung (xây ở Wave 4 Dev 2) kèm đủ `unit`, `window`, `source`, `owner`, `methodVersion`, `dataStatus` (`DataProvenance`):

| Chỉ số | Công thức chuẩn | Quy tắc chống ảo giác số liệu |
|---|---|---|
| **AI Acceptance Rate (Tỷ lệ duyệt đề xuất AI)** | `approved_ai / decided_ai` với `origin = 'agent' AND humanRequest = false` | Loại bỏ 100% bản nháp của người (`origin = 'user'`) và yêu cầu `humanRequest = true`. Nếu `decided_ai < 10` -> `dataStatus: 'insufficient_evidence'`. |
| **Technical Execution Success** | `executed_ok / total_runs_in_scope` | `failed`, `stale`, `expired`, `skipped_budget` nằm ở mẫu số, không cộng tử số. Tách riêng `handoff_to_human`. |
| **Real-World Outcome Success** | `verified_achieved / (verified_achieved + verified_partial + verified_no_effect + rework_required + adverse_event)` | Bỏ `pending_observation` khỏi mẫu số khi chưa hết cửa sổ, nhưng phải báo tỷ lệ `unmeasured_rate = unmeasured / executed_ok`. Nếu `unmeasured_rate > 0.50` -> gắn cảnh báo `insufficient_evidence`. |
| **Cost per Run & Cost per Outcome (`PF-51`)** | `(sum_external_cost_usd + sum_infra_allocated_usd) / count(verified_achieved)` | **Quy tắc model chưa có giá ([WP24-01.md:83,97](../wave0/WP24-01.md#L83)):** Nếu tồn tại run dùng provider ngoài với model ngoài `PRICES_PER_MTOK` ([pricing.py:11-18](../../../platform/agent/dxos_agent/providers/pricing.py#L11-L18)) hoặc `cost_estimate` lỗi/NULL -> `cost_status = 'unknown'`, **cấm điền `$0` giả**! Khi `verified_achieved === 0` -> trả `null` (`N/A`), kèm tổng chi phí đã đốt (`wasted_spend_usd`). |
| **Rework & Adverse Event Rate** | `(rework_required + adverse_event) / executed_ok` | Đo độc lập theo từng `agent` và `kind`; không gộp vào `execution_success`. |

---

## 4. Chính sách Ngân sách Preflight Fail-Safe & Cảnh báo (`PF-52`, kế thừa `W3-09`/`W3-10`)

### 4.1 Hiện trạng đã kiểm chứng (từ `WP19-01.md` F3 & `settings.py`)
- Phía agent (`dxos-agent`): `fetch_settings()` tại [settings.py:106-112](../../../platform/agent/dxos_agent/settings.py#L106-L112) mặc định `budget_exhausted=True, budget_has_limit=True`, và `choose_providers()` ([settings.py:115-135](../../../platform/agent/dxos_agent/settings.py#L115-L135)) chặn model ngoài chưa định giá khi có `budget_has_limit`, ép về Ollama nội bộ (`W3-09` đã có probe).
- **4 lỗ hổng còn lại cần vá trong `WP21-02`:**
  1. `cooperativeBudgetLevel()` ([agent-budget.ts:46-52](../../../apps/web/src/application/agent/agent-budget.ts#L46-L52)) trả `'none'` khi DB lỗi — trùng với nghĩa `"chưa đặt hạn mức"` ([budget.ts:26-27](../../../apps/web/src/domain/agent/budget.ts#L26-L27)).
  2. `readMonthlyBudget()` ([agent-budget.ts:18-24](../../../apps/web/src/application/agent/agent-budget.ts#L18-L24)) chỉ cộng run đã ghi khi `finish_run` (`runs/[id]/route.ts:41-50`), nên các run đang chạy (`running`) hoặc song song chưa được tính -> có thể vượt hạn mức.
  3. Chưa có **preflight reservation / check** ngay trước mỗi lượt gọi provider ngoài ở `dxos-agent` (hiện chỉ đọc `fetch_settings` 1 lần đầu chu kỳ tại `__main__.py`), và khi HTX **không đặt `monthly_limit_usd`** (`limit === null`), model ngoài chưa định giá vẫn có thể chạy nếu `DXOS_EXTERNAL_LLM=true`.
  4. Chưa tách rõ chi phí tính phía server (từ `tokens_in/out` + bảng giá server-side) với số do agent tự báo, và chưa có cờ idempotency chống double-count khi retry `PATCH /runs/[id]`.

### 4.2 Quy định Preflight Fail-Safe & Alert Bắt buộc (`WP21-02`)
1. **Tách kiểu `BudgetLevel`:** Mở rộng thành `'unconfigured' | 'ok' | 'warn' | 'exhausted' | 'unknown_error'`. **Cấm dùng `'none'` cho cả lỗi đọc lẫn chưa cấu hình!** Khi DB lỗi -> `'unknown_error'`; mọi nhánh thực thi phải coi `'unknown_error'` là **exhausted / fail-closed** (chặn toàn bộ paid/external LLM, chỉ hiển thị cảnh báo lỗi kiểm tra ngân sách trên UI).
2. **Preflight Check & In-Flight Reservation:**
   - Tổng chi phí tính trần = `spent_finished_usd + reserved_running_usd` (cấp phát theo ước lượng tối đa mỗi run `max_run_reserve_usd`, giải phóng/quyết toán khi `finish_run`).
   - Nếu `budget_level ∈ {'exhausted', 'unknown_error'}` hoặc (`model` chưa có trong bảng giá và `provider !== 'ollama'`) -> **chặn preflight trước khi phát request**, ghi run `status = 'skipped'`, `error_category = 'budget_exhausted_or_unpriced'`, không tiêu tốn phí ngoài.
3. **Chống Double-Count Chi phí (`PATCH /api/internal/agent/runs/[id]`):**
   - `PrismaAgentRunRepository.finish` phải kiểm tra điều kiện nguyên tử (`WHERE id = $id AND htx_code = $htx AND status = 'running'` hoặc `cost_recorded_at IS NULL`); mọi lần gọi lặp lại trả kết quả hiện có (`200 idempotent`), **tuyệt đối không cộng dồn chi phí lần 2** và không gửi alert trùng.
   - Server kiểm tra/tính lại `cost_estimate` từ `(model, tokens_in, tokens_out)` bằng bảng giá chuẩn; nếu không khớp bảng giá trên provider ngoài, gắn `cost_status = 'unpriced'` thay vì `0.0`.
4. **Ngưỡng Cảnh báo Đa tầng (`alertBudgetThresholds`):**
   - `80%` (`warn`), `100%` (`exhausted`), và **anomaly spike alert** (chi phí 24h > 3× trung bình 7 ngày hoặc >= `3` run liên tiếp `provider_unavailable` / `exec_failed` trong 1h). Mỗi ngưỡng gửi tối đa 1 cảnh báo/kỳ/HTX (idempotent key theo `(htx_code, month, threshold)`).

---

## 5. Chính sách Shadow Evaluation, Autopilot Gate & Tiêu chí Rollback (`PF-45`, `WP21-03`)

1. **Giữ nguyên các rào chắn hiện hành ở code (không nới lỏng):**
   - Ngưỡng probation `MIN_PROBATION_DECISIONS = 10` và `MIN_PROBATION_MATCH_RATE = 0.90` trong `30` ngày ([autopilot.ts:61-65](../../../apps/web/src/domain/agent/autopilot.ts#L61-L65)).
   - Phanh tự động trong [RunAutopilotTickUseCase.ts:22-24,130-140](../../../apps/web/src/application/agent/autopilot/RunAutopilotTickUseCase.ts#L22-L24): `FAILURE_BRAKE = 3` lỗi/giờ, `BLOCK_SHARE_BRAKE = 0.30` (khi >= `5` ca), `MAX_DAILY_CAP = 50`, `HOUSEHOLD_DAILY_MESSAGE_CAP = 2`, `INACTIVITY_LIMIT_MS = 7` ngày.
   - `money` và `foodSafety` luôn `autonomy = 'never'` ([eligibility.ts:71-73](../../../apps/web/src/application/agent/autopilot/eligibility.ts#L71-L73)).
2. **Bổ sung bắt buộc trước khi mở Shadow/Autopilot (`WP21-02` -> `WP21-03 EXTERNAL`):**
   - `probationPassed` ở code hiện tại mới kiểm tỷ lệ khớp `shadow_auto` với quyết định duyệt (`approved/executed/failed`), **chưa kiểm Real-World Outcome và Policy/Data review**.
   - **Cổng lên Autopilot cho 1 agent low-risk (`WP21-03`):**
     1. Tối thiểu `10` ca shadow trong 30 ngày (`match_rate >= 90%`) trên **chỉ** `origin = 'agent' AND humanRequest = false`.
     2. Tỷ lệ `adverse_event = 0%` và `rework_required <= 5%` trên tập mẫu đã hậu kiểm (`unmeasured_rate <= 20%`).
     3. Không có vi phạm bảo mật (`WP19-03` negative suite pass 100%) và có **human sign-off của PO + Trưởng HTX** trong [EXTERNAL-WP21-03 kit](../external-kits/EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md).
3. **Tiêu chí Rollback Tự động / Khẩn cấp (Kill Switch):**
   - **Tự động dừng (`autopilot.stop`):** Kích hoạt ngay khi chạm `brake_failures` (>= 3 lỗi/1h), `brake_blocks` (> 30%), `brake_volume`, `enabler_lost`, `inactive`, hoặc `budget_level === 'unknown_error'`.
   - **Rollback về HITL 100% (`offboard` / tắt flag):** Khi phát hiện `>= 1` `adverse_event` liên quan tiền/ATTP/PII, hoặc tỷ lệ `rework_required > 10%` trong 7 ngày, hoặc `cost_per_outcome` vượt ngưỡng TCO PO duyệt. Thực hiện bằng tắt `autopilot.enabled = false` + khóa `DXOS_EXTERNAL_LLM=0` (không xóa dữ liệu audit).
