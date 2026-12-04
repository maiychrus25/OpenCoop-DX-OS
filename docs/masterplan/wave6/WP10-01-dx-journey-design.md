<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->

# WP10-01 — Thiết kế DX Journey theo mô hình Đánh lấn (`Assessment -> Pain -> Quick Win -> Review`) & Growth Gate (`PF-15`, `PF-28`)

**Trạng thái tài liệu:** Spec thiết kế Wave 6 (chỉ tài liệu, chưa sửa code runtime).  
**Phạm vi PF:** `PF-15` (hành trình chuyển đổi số bám Assessment / Goals / Tasks trong Workspace, không tự động bật AI/plugin khi thiếu bằng chứng), `PF-28` (Growth Gate nâng cấp theo pain, hiệu năng, chi phí và bằng chứng).  
**Căn cứ kiểm chứng tại workspace:** Nhánh `feat/w5-spec-ux-workflow` (`wt-spec-ux-workflow`), đối chiếu cùng [WP05-01.md](../wave2/WP05-01.md), [PO-decision-2026-12-03.md](../wave2/PO-decision-2026-12-03.md) (Quyết định 3), [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md) (Nguyên tắc 6, 9; Mục 6, 15), [02-Screen-Specifications.md](../uiux-v1.0/design/02-Screen-Specifications.md) (`S28 journey`) và [04-User-Flows.md](../uiux-v1.0/design/04-User-Flows.md) (Flow B, Flow C).

---

## 1. Kiểm kê nền tảng hiện có trong Core (`file:line`)

| Thành phần | Vị trí xác minh (`file:line`) | Vai trò & Ranh giới đối với DX Journey |
|---|---|---|
| Công thức & Tự đánh giá `hpdi-mini@1.0.0` | `apps/web/src/domain/hpdi/hpdi-mini.ts:6-448` | Đã khóa `HPDI_FORMULA_VERSION = 'hpdi-formula@1.0.0'` (`:6`), `HPDI_MINI_VERSION = 'hpdi-mini@1.0.0'` (`:7`), `HPDI_EVIDENCE_STALE_DAYS = 90` (`:12`). `computeHpdiMini` (`:412-448`) nhận `P/D/I` trong `[0, 10, 20, 30]`, luôn trả `isOfficialScore: false`, `assessmentLabelVi = 'Mức HPDI-Mini (tự đánh giá)'` (`:8`), `warningVi = 'Tự đánh giá nhanh — không phải DTI/HPDI thực chứng'` (`:9`). Khi thiếu `recordedAt` hoặc quá 90 ngày, `dataStatus` tự rơi về `'insufficient_evidence'` (`:422-424`). `computeHpdiFormula` (`:326-386`) trả `null` nếu `!formulaApproved || !catalogApproved` hoặc bất kỳ trục `P, D, I` nào chưa `'verified'`. |
| HPDI Maturity cũ | `apps/web/src/domain/hpdi/hpdi-maturity.ts:7-147` | Tính `computeHpdiMaturity` từ dữ liệu ngành chè (`phiPassed30d`, `batchesInBand30d`, `tickets30dWithCycle`, `sensorParcelsFresh24h`). **Lưu ý:** Không dùng module gắn chè này cho DX Journey lõi của tổ chức `0-plugin`; Journey phải dựa vào `hpdi-mini@1.0.0` trung lập + dữ liệu bằng chứng chuẩn hóa. |
| Hợp đồng `DataProvenance` | `apps/web/src/domain/shared/data-provenance.ts:5-30` | Phân loại `'real' | 'synthetic' | 'insufficient_evidence'`, kèm `isAuthoritativeRealData()` (`:20-22`). Bắt buộc gắn lên mọi trạng thái tiến độ và chỉ số của Journey theo PO Nguyên tắc 9. |
| Kế hoạch mục tiêu (`StrategyPlan`) | `apps/web/src/domain/agent/strategy.ts:20-84`, `platform/postgres/init/08-agent.sql:254-273` | `CORE_GOAL_DEFS` (`journal_on_time_rate`, `:20-22`), `TEA_GOAL_DEFS` (`:25-29`), `INITIATIVE_KINDS = ['miniapp', 'training', 'partner', 'expand', 'outside']` (`:49`), bảng `platform.strategy_plans` (`status IN ('draft', 'adopted', 'superseded')`). |
| Giao việc & Nghiệm thu | `apps/web/src/application/agent/staff/StaffTaskService.ts:33-101` | Hệ thống thực thi việc duy nhất. Theo PO Mục 6 và `WP05-01.md`, các bước cần kiểm soát dùng `core.step_owners`, RACI cố định và `needs_acceptance`. |

---

## 2. Cấu trúc DX Journey 4 Giai đoạn ("Đánh lấn" / Wedge Model)

DX Journey tích hợp vào Workspace thông qua **bộ ba có sẵn: Assessment (`hpdi-mini@1.0.0`) + Goals (`strategy_plans`) + Tasks (`StaffTaskService`)**, không xây dựng thêm động cơ quy trình tách rời.

### 2.1 Sơ đồ vòng đời & Growth Gate

```mermaid
stateDiagram-v2
  [*] --> Stage1_Assessment: Mở Journey (0-plugin hoặc đã bật app)
  Stage1_Assessment --> Stage2_Pain: Có bản tự đánh giá hpdi-mini@1.0.0 fresh (<= 90 ngày)
  Stage2_Pain --> Stage3_QuickWin: Sponsor xác nhận Pain + Baseline + 1 Owner + 1 Goal + 1 Metric + 1 Next Action
  Stage3_QuickWin --> Stage4_Review: Hoàn thành chuỗi staff_tasks (needs_acceptance đã accept) + có outcome thật
  Stage4_Review --> GrowthGate: Đánh giá đạt mục tiêu + kiểm tra bằng chứng P & D + TCO

  GrowthGate --> Stage2_Pain: HOLD / Tiếp tục tối ưu nội tại (chưa mở rộng plugin)
  GrowthGate --> Stage3_QuickWin: INTEGRATE / Bật 1 plugin qua App Store (Manager duyệt thủ công)
  GrowthGate --> Archived_Hold: STOP / Defer theo điều kiện dừng
```

### 2.2 Quy tắc "Một trọng tâm duy nhất" tại mỗi giai đoạn

Để tránh dàn trải làm HTX bỏ cuộc, **tại một thời điểm, mỗi Quick Win chỉ được phép có**:

| Thuộc tính bắt buộc | Ràng buộc thiết kế | Nguồn sự thật (`SSOT`) |
|---|---|---|
| **1 Owner duy nhất** | Đúng 1 `accountable_user_id` (+ `backup_user_id` dự phòng nếu HTX có >= 2 quản lý) | `core.step_owners` / `pilot-raci.ts` (PO Mục 6) |
| **1 Goal duy nhất** | Đúng 1 `goal_key` trong `platform.strategy_plans` (`status = 'adopted'`) hoặc bảng mục tiêu pilot | `platform.strategy_plans` |
| **1 Primary Metric duy nhất** | 1 chỉ số đo hiệu quả chính có đủ `unit`, `window`, `source`, `owner`, `method_version`, `dataStatus` (`PO-decision-2026-12-04.md` Mục 9) | `MetricRegistry` (WP16) |
| **1 Next Action duy nhất** | 1 đầu việc đang mở/ưu tiên cao nhất trong `platform.staff_tasks` gắn `goal_key` | `StaffTaskService` / `platform.staff_tasks` |

### 2.3 Chi tiết từng giai đoạn

1. **Giai đoạn 1 — `Assessment` (Tự đánh giá `hpdi-mini@1.0.0`):**
   - Dùng cho cả HTX `0-plugin` và HTX đã có plugin (`04-User-Flows.md:9-15`).
   - Người dùng (thường là `manager`) trả lời 3 trục `P / D / I` với thang `[0, 10, 20, 30]`. Hệ thống gọi `computeHpdiMini` (`hpdi-mini.ts:412-448`) để tính `H = 100 - P - D - I` và mức `1..5`.
   - **Ranh giới hiển thị bắt buộc:** Luôn hiển thị nguyên văn `HPDI_MINI_SELF_ASSESSMENT_LABEL_VI` (`"Mức HPDI-Mini (tự đánh giá)"`) và `HPDI_MINI_WARNING_VI` (`"Tự đánh giá nhanh — không phải DTI/HPDI thực chứng"`), `isOfficialScore: false`. Bản tự đánh giá **không bao giờ** tự động nâng thành Full DTI hay mở khóa `autopilot`.
2. **Giai đoạn 2 — `Pain` (Chốt điểm nghẽn & Baseline):**
   - Chọn **1** nỗi đau đo được (ví dụ: sai lệch phiếu cân, chậm chốt kỳ quyết toán, mất phản hồi CSKH).
   - Ghi nhận **Baseline** trước thay đổi: phân biệt rõ `dataStatus = 'real'` (đo từ sổ sách/dữ liệu vận hành thật), `'synthetic'` (diễn tập staging), hoặc `'insufficient_evidence'` (chưa có số đo — hiển thị `"Chưa đo baseline"`, **cấm bịa số hoặc tính ROI** theo `02-Screen-Specifications.md:115`).
   - Xác định điều kiện dừng (`stop_criteria`) và người bảo trợ (`sponsor`).
3. **Giai đoạn 3 — `Quick Win` (Thực thi có kiểm soát qua Goals & Tasks):**
   - Chuyển Quick Win thành mục tiêu trong `strategy_plans` và các bước công việc trong `StaffTaskService` (`staff_tasks`).
   - Các bước trọng yếu có `R != A` sử dụng `needs_acceptance = true` (`submit` kèm `outcome_vi` -> `accept` bởi A giải từ `core.step_owners`).
   - Tiến độ Quick Win được tính dựa trên **bằng chứng thực tế** (`staff_tasks` đóng với `closed_reason = 'done'` và metric đầu ra đã cập nhật), **không** tính các task đóng thụ động (`source_closed`) hay số đề xuất được tạo.
4. **Giai đoạn 4 — `Review` & `Growth Gate` (Cổng kiểm tra nâng cấp):**
   - So sánh `before` vs `after` trên cùng mẫu/kỳ đo, kiểm tra độ phủ bằng chứng trục `P` (Quy trình) và `D` (Dữ liệu), hiệu năng/lỗi phát sinh và chi phí (`TCO`).
   - Xuất **Decision Record** (`ADR build / integrate / hold`) với 3 kết quả khả dĩ:
     - `Hold`: Giữ nguyên quy trình lõi, tiếp tục ổn định dữ liệu `P`/`D`.
     - `Integrate / Enable Plugin`: Đạt điều kiện mở rộng sang 1 plugin phù hợp (hoặc chuyển sang Quick Win tiếp theo).
     - `Defer / Stop`: Đóng Quick Win khi không đạt ROI hoặc chi phí vượt ngưỡng.

---

## 3. Ranh giới an toàn bắt buộc (`Guardrails`)

### 3.1 Không tự động cài đặt hoặc bật Plugin
- Dù người dùng đạt mức `HPDI-Mini` nào hoặc hoàn thành Quick Win nào, hệ thống **tuyệt đối không tự động cài (`install`) hay tự bật (`enable`) bất kỳ mini-app nào** trong `platform.app_enablements` (`PO-answers-2026-12-03.md` / `04-User-Flows.md:11`).
- Khuyến nghị `miniapp` (tương ứng `INITIATIVE_KINDS` `'miniapp'` trong `strategy.ts:49`) chỉ được phép hiển thị thẻ gợi ý kèm điều kiện tiên quyết và đường dẫn tới `/manager/app-store`; việc cài/bật chỉ thực hiện khi người có thẩm quyền (`manager`) chủ động thao tác và đáp ứng cổng tương thích (`WP14`).

### 3.2 Cấm khuyến nghị tự hành (Autopilot) khi thiếu bằng chứng `P` hoặc `D`
Căn cứ yêu cầu của `WP10-02` và hợp đồng `hpdi-mini.ts:253-279`:
- Kiểm tra trạng thái bằng chứng 2 trục nền tảng:
  - **Trục `P` (Process / Quy trình):** Tỷ lệ tuân thủ bước quy trình và nghiệm thu `needs_acceptance` đạt chuẩn (`status === 'verified'`, không `missing`/`error`/`stale`).
  - **Trục `D` (Data / Dữ liệu):** Độ phủ và độ tươi dữ liệu (`freshness === 'fresh'`, tức <= `90` ngày theo `HPDI_EVIDENCE_STALE_DAYS` tại `hpdi-mini.ts:12`, `dataStatus === 'real'`).
- **Quy tắc khóa cứng:** Nếu bằng chứng của trục `P` **hoặc** trục `D` bị thiếu (`missing`), lỗi (`error`), cũ (`stale` > 90 ngày), hoặc mang `dataStatus !== 'real'`:
  1. DX Journey **chặn mọi khuyến nghị bật AI tự hành (`autopilot`)** hoặc nâng cấp sang quy trình tự động hóa không có người duyệt (`HITL`).
  2. Next Action duy nhất được gợi ý là **hành động củng cố quy trình (`P`) hoặc thu thập/làm sạch dữ liệu (`D`)** (giao thành `staff_task` có người chịu trách nhiệm).
  3. Mọi đề xuất AI liên quan vẫn bị khóa sau `evaluate-policy` và `HITL` cho tiền/an toàn thực phẩm (PO Nguyên tắc 4 & `08-agent.sql:307-313`).

### 3.3 Bảo toàn lịch sử & Trình bày trung thực
- Mọi bản lưu `hpdi-mini@1.0.0` và cột mốc Review của Journey là **bản ghi có lịch sử thời gian (append-only / versioned)**, ghi rõ `recorded_at`, `recorded_by`, `formula_version`, `mini_version`, `data_status`.
- Thay đổi mục tiêu hoặc chuyển sang chu kỳ Quick Win mới **không** ghi đè kết quả lịch sử của chu kỳ trước (tương tự `strategy_plans` chuyển bản cũ sang `'superseded'`).

---

## 4. Rủi ro & Điểm cần chốt tiếp ở WP10-02 / WP10-03

| Rủi ro | Kiểm soát |
|---|---|
| HTX hiểu nhầm điểm `HPDI-Mini` tự khai là chứng nhận chuyển đổi số chính thức (`DTI`) | Khóa cứng nhãn `HPDI_MINI_SELF_ASSESSMENT_LABEL_VI` và cảnh báo `HPDI_MINI_WARNING_VI` ngay cạnh điểm và radar; không cho chuyển thẳng bản Mini thành Full DTI. |
| Người dùng đánh dấu hoàn thành Quick Win bằng tay khi chưa có số liệu thật | Bắt buộc Growth Gate kiểm tra `dataStatus === 'real'` và bằng chứng `P`/`D` ở server; thiếu dữ liệu giữ ở `insufficient_evidence`. |
| Bật mở rộng đa ngành quá sớm trước khi giải quyết xong Quick Win pilot | Growth Gate yêu cầu `Decision Record` có chữ ký duyệt của `PO/Manager` và tiêu chí dừng rõ ràng (`WP10-03` là `EXTERNAL`). |

## 5. Tiêu chí nghiệm thu tiếp nối (cho WP10-02 & WP10-03)

1. Ở trạng thái `0-plugin`, Workspace hiển thị được DX Journey dùng `hpdi-mini@1.0.0` + `strategy_plans` + `StaffTaskService` mà không gọi truy vấn chè và không tự động cài bất kỳ plugin nào.
2. Tại mỗi giai đoạn của Journey, UI và model dữ liệu ép đúng **1 Owner, 1 Goal, 1 Metric, 1 Next Action**.
3. Khi thiếu bằng chứng `P` hoặc `D` (hoặc `recordedAt` quá 90 ngày / `dataStatus !== 'real'`), hệ thống từ chối đề xuất chuyển sang `autopilot` / tự hành và chỉ hiển thị bước khắc phục `P`/`D`.
4. Lưu giữ đầy đủ lịch sử `Assessment -> Pain -> Quick Win -> Review` theo thời gian kèm `DataProvenance` và `Decision Record` trước khi mở cổng nâng cấp.
