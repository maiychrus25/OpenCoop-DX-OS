<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->

# WP18-01 — Đặc tả KPI Bất thường, Chiều Phân rã (Drivers), Ngưỡng Mẫu Tối thiểu & So sánh Baseline (PF-38)

- **Trạng thái:** Đặc tả phân tích chẩn đoán Wave 6 (`feat/w5-spec-data-tea`) làm đầu vào cho `WP18-02` (drill-down UI/action có quyền) và `U08` (Manager Dashboard).
- **Phạm vi PF:** `PF-38` (Phân tích và truy vết nguyên nhân — **giữ tách biệt hoàn toàn giữa Tương quan chẩn đoán và Khẳng định nhân quả**). Lưu ý: `PF-44` (`WP18-03`, Data Fabric enterprise) tiếp tục ở trạng thái **DEFERRED** cho tới khi registry hiện có vượt ngưỡng.
- **Ràng buộc PO áp dụng:**
  - **PO Mục 8 (2026-12-04):** `K = 3 ngày`; chỉ đưa `period_closed_on_time_rate` vào AI goal sau khi có baseline.
  - **PO Mục 9 & 11 (2026-12-04):** Dùng `htx_profile_id`, giữ `Float` trên `lots.*`/`parcels.*` trong Registry v1, đủ 6 trường (`unit`, `window`, `source`, `owner`, `method_version`, `data_status`), và hoàn tất dual-run >= 1 kỳ quyết toán trước khi đổi số Dashboard chính hoặc kích hoạt A10 trên công thức mới.
  - **PO Nguyên tắc 9:** Phân biệt rõ `'real' | 'synthetic' | 'insufficient_evidence'` (`DataProvenance` tại `apps/web/src/domain/shared/data-provenance.ts:5-29`); **không mô phỏng forecast hay vẽ xu hướng giả khi không có dữ liệu**.

---

## 1. Danh mục KPI Bất thường Phạm vi Pilot (`DEC-02`)

Các KPI theo dõi bất thường được chọn trực tiếp từ `MetricRegistry` v1 (`WP16-02.md` §4), `DirectorBoardUseCase.ts` (`:47-115`), `cross_check.py` (`:78-180`), và `improvement.py` (`:31-40`), mỗi chỉ số đều gắn nguồn thật trong mã nguồn:

| KPI / Tín hiệu Bất thường | Mã Registry / Nguồn Mã | Định nghĩa Tín hiệu Bất thường | Chiều phân rã (`Dimensions / Drivers`) | Bảo vệ Cỡ mẫu Tối thiểu (`min_sample`) |
|---|---|---|---|---|
| **1. Tỷ lệ hủy phiếu cân** (`ticket.void_rate@1`) | `fresh_leaf_tickets` (`status = 'VOIDED'` / `COUNT(*)`), `WP16-02.md:115` | Tỷ lệ hủy phiếu tăng đột biến so với baseline cùng pha mùa vụ hoặc vượt ngưỡng cảnh báo vận hành. | `created_by_id` (người cân), `void_reason`, `household_id` (ẩn danh/theo quyền), `grade_id`, khung giờ cân trong ngày VN (`Asia/Ho_Chi_Minh`). | **Bắt buộc `total_tickets >= 20`** trong cửa sổ kỳ/tuần; nếu `< 20` hoặc `= 0` → trả `state = 'missing'`, `data_status = 'insufficient_evidence'`, báo số tuyệt đối `(voided / total)` không kích hoạt cảnh báo tỷ lệ. |
| **2. Biến động Sản lượng Thu mua & Vượt định mức thửa** (`leaf.net_kg@1`, `cross_check` R2) | `fresh_leaf_tickets.net_kg` (`PrismaBoardSource.ts:26-33`); `cross_check.py:146-180` (`area_ha * 1800 * 1.35`) | Sản lượng ngày/kỳ sụt giảm bất thường so với baseline cùng pha, hoặc tổng `net_kg` 1 thửa/lứa vượt `area_ha * norm * 1.35` (`R2`). | `parcel_id`, `cycle_id`, `household_id`, `grade_id`, `area_ha`, ngày cân VN, tồn tại nhật ký phun/bệnh (`disease_reports`). | So sánh biến động ngày/tuần yêu cầu **baseline >= 2 kỳ cùng pha mùa vụ** (`WP24-01.md:111`) hoặc cửa sổ `>= 7` ngày có thu mua; cảnh báo `R2` yêu cầu `parcel.area_ha > 0` và `limit > 0` (`cross_check.py:178`). |
| **3. Sụt giảm FPY Dòng Quyết toán & Trễ Chốt/Trả** (`settlement.line_first_pass_rate@1`, `settlement.close_to_paid_hours@1`, `period_closed_on_time_rate`) | `member_settlements`, `settlement_periods`, `member_ledger_entries` (`WP16-02.md:119-120`, `WP24-01.md:55-59`, `DirectorBoardUseCase.ts:95-97`, PO Mục 8 `K = 3 ngày`) | FPY trong hệ giảm do tăng phiếu `VOIDED`, tăng `ADJUSTMENT` sau chốt kỳ, hoặc dòng `paid_at IS NULL` quá `7 ngày` (`UNPAID_LINES`), hoặc kỳ nháp chậm chốt `> 3 ngày` (`K = 3`). | `household_id`, mã nguyên nhân fail `(b)` PHI/void vs `(c)` `ADJUSTMENT` vs `(d)` chưa trả (`WP24-01.md:57-59`), `payment_method`, `has_bank_account`, `closed_by_id`. | Với FPY: **`lines_with_leaf_kg_gt_0 >= 10`** (`< 10` chỉ hiện số đếm `passed / total`, không gắn cờ tỷ lệ bất thường); với `close_to_paid_hours`: báo `n` đã trả **và** `quality.censored` (số dòng chưa trả, `WP16-02.md:133`); khi `n = 0` → `state = 'missing'`, không nội suy. |
| **4. Lệch Số Phải trả Xã viên trong Dual-run** (`payable.open_total_vnd@1` vs `payable.board_sum_legacy@1`) | `DirectorBoardUseCase.ts:64-72`, `settleHousehold` (`settlement.ts:22-28`), `WP16-02.md:117,141-142` | Chênh lệch hai chiều giữa công thức Board cũ và `payable.open_total_vnd@1` vượt kỳ vọng giải thích bởi 5 phần cấu thành. | Phân rã đúng 5 thành phần (`detail`): `closed_unpaid`, `open_leaf`, `open_advances`, `carried_balance` (`outstanding`), `floor_adjustment` (`max(-net_h, 0)`), theo từng `household_id`. | Theo PO Mục 11: chạy **chế độ shadow** tối thiểu 1 kỳ quyết toán; mọi sai lệch `parts_sum !== open_total_vnd` là lỗi công thức `P0_BLOCKER`, không hiển thị số mới thay Dashboard chính trước khi PO duyệt. |
| **5. Tỷ lệ Mẻ Sao Lệch Dải Chuẩn** (`processing_batches.out_of_band`) | `processing_batches.recovery_ratio`, `out_of_band` (`< 4.50` hoặc `> 5.00`), `DirectorBoardUseCase.ts:92`, `PrismaHpdiSource.ts:42-43` | Tỷ lệ mẻ `FINISHED` có `out_of_band = true` tăng cao trong 30 ngày gần nhất. | `shift` (ca sao), `master_name` (thợ sao), `processed_on`, `grade` (`DryTeaGrade`), `fresh_kg`, `dry_kg`, `deviation_note`. | **Bắt buộc `batches_finished_30d >= 5`**; nếu `< 5` → chỉ hiển thị danh sách mẻ lệch kèm `deviation_note`, không tính % xu hướng. |
| **6. Tỷ lệ Từ chối Đề xuất AI & Thiếu thông tin Nhật ký** (`ai.proposal_approval_rate@1`, `reject_rate:*`, `journal_missing_info_rate`) | `platform.agent_proposals` (`improvement.py:31-36`, `improvement-metrics.ts:14-26`, `PrismaImprovementStatsReader.ts:14-60`, `WP16-02.md:122`) | Tỷ lệ từ chối `>= 60%` (`REJECT_RATE_MIN = 0.6`), nhật ký trả lại thiếu thông tin `>= 40%` (`MISSING_RATE_MIN = 0.4`), hoặc `median_wait_hours >= 24h` (`SLOW_HOURS_MIN = 24`). | `agent`, `kind`, `payload->>'template'`, `decision_channel` (người duyệt vs `autopilot`), `reason_code` (`MISSING_INFO`). | Giữ đúng ngưỡng đã khóa trong `improvement.py:32,34,36`: `REJECT_MIN_DECIDED = 5`, `MISSING_MIN_REVIEWED = 10`, `SLOW_MIN_DECIDED = 10`. Dưới ngưỡng → không phát hiện bất thường (`insufficient_evidence`). Trong giai đoạn shadow (PO Mục 11), A10 giữ công thức cũ cho tới khi PO duyệt chuyển sang `ai.proposal_approval_rate@1`. |

---

## 2. Quy tắc Trung thực Cho Dự báo 14 ngày (`forecast_dry_kg_14d`)

Kiểm tra trực tiếp từ `apps/web/src/domain/forecast/forecast.ts:29-49` và `apps/web/src/infrastructure/db/forecast/PrismaForecastSource.ts:22-53`:
1. `PrismaForecastSource.windowParcels` chỉ lấy các lứa chưa thu hoạch (`harvested_at: null`) có `estimated_harvest_date` nằm trong 14 ngày tới, và lấy lịch sử từ tối đa `3` lứa đã đóng gần nhất có phiếu cân `VALID` (`HISTORY_FLUSHES = 3`).
2. Nếu thửa chưa có lứa đóng nào có phiếu cân, `forecastParcel` (`forecast.ts:31-33`) dùng định mức `area_ha * norm` và gắn nhãn `source: 'NORM'` (`Theo định mức`); nếu có lịch sử dùng median và gắn `source: 'HISTORY'` (`Theo lịch sử`).
3. **Quy tắc cấm bịa forecast trên dữ liệu rỗng (`WP18-01` & PO Nguyên tắc 9):**
   - Khi `forecast.parcels.length === 0` (không có lứa dự kiến thu hoạch) hoặc HTX mới chưa có dữ liệu thửa/lứa: UI/AI **chỉ** được thông báo *"Không có lứa nào dự kiến hái trong 14 ngày tới"* (`ForecastBlock.tsx:35`), **tuyệt đối không** nội suy, không sinh đường cong dự báo giả, không gọi `NORM` là dự báo từ dữ liệu thực tế.
   - Khi trả kết quả cho AI/Report, `forecast` phải mang `dataStatus`: `'insufficient_evidence'` nếu toàn bộ chỉ là `NORM` hoặc `parcels.length === 0` (chưa có `HISTORY` thực tế).

---

## 3. Quy tắc So sánh Baseline (`Baseline Comparison Rules`)

Áp dụng đồng nhất quy tắc từ `WP24-01.md:109-116` và `WP16-02.md` §5, §7:

1. **Khớp `metric_id` và `method_version` (Khóa cứng phiên bản):**
   - Mọi so sánh baseline ↔ hiện tại **chỉ hợp lệ** khi cùng `metric_id`, cùng `version` (`metric_version`), cùng `scope_key` và cùng `htx_profile_id` (`WP16-02.md:161,198`).
   - Nếu công thức chuyển từ bản cũ (vd. `reject_rate:*` hoặc `payable.board_sum_legacy@1`) sang bản v1 → **từ chối so sánh chéo**, bắt buộc lập baseline lại theo version mới (`rebaseline`).
2. **Cùng pha mùa vụ & Khối lượng nền (Volume Context):**
   - Chè có tính mùa vụ rõ rệt (xuân/hè khác nhau — kiểm chứng ngay trong `platform/cli/tests/test_demo_data_tea.py:136-138` với giá vụ xuân > vụ hè).
   - Mọi bảng so sánh bất thường phải đi kèm bộ ngữ cảnh tối thiểu: `volume` (`ticket_count`, `households_count`, `total_net_kg`), cửa sổ `Asia/Ho_Chi_Minh` (`UTC+7`), và loại dữ liệu `DataProvenance` (`real` chỉ so với `real`; `synthetic` chỉ để kiểm chứng công thức trên staging, không dùng làm baseline pilot thật).
3. **Thống kê mô tả chuẩn:** Báo cáo `median` và `p90` kèm cỡ mẫu `n` (và số dòng bị cắt `censored` nếu có), không báo trung bình đơn độc khi phân phối lệch (`WP24-01.md:112`).

---

## 4. Tách biệt Tương quan Chẩn đoán (`Diagnostic Correlation`) và Khẳng định Nhân quả (`Causal Claim`)

Theo tiêu chí nghiệm thu `PF-38` (`WP-18.md:20,39`: *"không khẳng định nguyên nhân nếu chỉ có tương quan"*):

1. **Ngôn ngữ & Nhãn Bắt buộc:**
   - Hệ thống phân tích (`WP18-02` và AI trợ lý) **CHỈ** được xuất ra **Giả thuyết chẩn đoán (Diagnostic Hypothesis)** dựa trên tương quan dữ liệu quan sát và quy tắc đối soát, **KHÔNG** được kết luận nguyên nhân gốc chắc chắn (cấm câu *"A gây ra B"* trừ khi có bằng chứng xác nhận từ quy trình kiểm chứng thực địa hoặc chứng từ).
   - Mọi bản ghi chẩn đoán bắt buộc mang trường `claim_level: "diagnostic_correlation_only"`.
2. **Cấu trúc Chuẩn của một Giả thuyết Chẩn đoán (Input cho `WP18-02`):**

```json
{
  "hypothesis_id": "HYP-VOID-SPIKE-01",
  "kpi_id": "ticket.void_rate",
  "method_version": 1,
  "htx_profile_id": "<cuid>",
  "data_status": "real | synthetic | insufficient_evidence",
  "claim_level": "diagnostic_correlation_only",
  "observed": {
    "current_value": 0.12,
    "numerator": 6,
    "denominator": 50,
    "baseline_value": 0.03,
    "baseline_n": 120,
    "window": "2026-11-01..2026-11-15 (Asia/Ho_Chi_Minh)"
  },
  "correlated_drivers": [
    { "dimension": "created_by_id", "value": "u-acc-2", "share_of_delta": 0.83 },
    { "dimension": "void_reason", "value": "Nhập nhầm phẩm cấp", "count": 5 }
  ],
  "confounders": [
    "Thay đổi nhân sự cân mới hoặc nhập lại phiếu sau mất mạng",
    "Đổi biểu giá ngày làm phiếu cũ cần hủy cân lại"
  ],
  "evidence_refs": [
    { "table": "app_tea.fresh_leaf_tickets", "ids": ["..."], "redacted_for_roles": ["officer"] }
  ],
  "verification_action": {
    "title_vi": "Đối chiếu 6 phiếu hủy với sổ cân tay và xác nhận thao tác người cân",
    "owner_role": "accountant"
  }
}
```

3. **Bảng Khung Giả thuyết Chẩn đoán Pilot & Biến nhiễu Cần kiểm:**

| Bất thường quan sát | Driver tương quan gợi ý (trong hệ) | Biến nhiễu ngoài hệ bắt buộc liệt kê (`WP24-01.md:113`) | Hành động xác minh & Owner |
|---|---|---|---|
| `ticket.void_rate` tăng | Tập trung theo `created_by_id`, `void_reason`, khung giờ | Đổi nhân viên cân mới, lỗi mạng gây bấm lại, cân điện tử chập chờn | Kế toán/Trưởng HTX rà phiếu `VOIDED` đối chiếu sổ cân (`accountant`/`manager`). |
| `leaf.net_kg` thửa vượt `R2` | `parcel_id`, `cycle_id`, `household_id` | Gom sản lượng nhiều thửa hộ vào 1 mã thửa, diện tích `area_ha` khai sai từ đầu, giống chè/thời tiết thuận lợi | Cán bộ đi thực địa kiểm tra thửa và `area_ha` (`officer`). |
| `out_of_band` mẻ sao tăng | `shift`, `master_name`, `deviation_note`, độ ẩm thời tiết | Mưa ẩm đầu vào làm tăng hao hụt tươi/khô, chưa hiệu chuẩn cân mẻ | Cán bộ xưởng kiểm tra quy trình sao & `deviation_note` (`officer`). |
| `close_to_paid_hours` tăng / `UNPAID_LINES` | `has_bank_account = false`, `payment_method = CASH`, kỳ gần lễ/cuối tháng | Chậm giải ngân tiền mặt/ngân hàng ngoài hệ thống, hộ chưa cung cấp STK | Kế toán kiểm danh sách dòng chưa trả & bổ sung STK (`accountant`). |
| `ai.proposal_approval_rate` giảm | `agent`, `template`, `journal_missing_info_rate` | Ngưỡng cảnh báo quá nhạy (`field-watch`/`disease-watch`), cán bộ bận mùa vụ không duyệt kịp | `AI Lead` / `manager` xem xét đề xuất nới ngưỡng A10 (khi đủ `min_sample`). |

4. **Kiểm soát Quyền Drill-down (`WP18-02` & `U08`):**
   - Drill-through từ bất kỳ KPI bất thường nào sang `evidence_refs` phải qua kiểm tra tenant (`htx_profile_id`) và vai trò (`officer` bị ẩn hoặc không được mở drill-down có VND/bank; `accountant` xem tiền & phiếu; `manager` xem toàn bộ HTX mình).
   - Mục tiêu `U08`: trên Manager Dashboard, từ tín hiệu bất thường đến 3 hành động ưu tiên có nguồn đối soát rõ ràng, không tạo cảnh báo khi mẫu dưới `min_sample`.
