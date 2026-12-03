<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Bộ Công cụ Thực địa Pilot: Baseline, AI Shadow, Đối soát 2 Mùa vụ, TCO & Cổng Nâng cấp (`WP24-02`, `WP21-03`, `WP24-03`, `WP25-03`, `WP10-03`)

- **Trạng thái thực thi:** `PENDING_FIELD_EXECUTION`
- **Data Status:** `insufficient_evidence`
- **Nhiệm vụ bao phủ:** `WP24-02` (`PF-69..72`), `WP21-03` (`PF-45`, `PF-14`), `WP24-03` (`PF-69..72`), `WP25-03` (`PF-75`, `PF-76`), `WP10-03` (`PF-28`)
- **Tài liệu gốc:** [WP24-01.md](../wave0/WP24-01.md), [WP25-01.md](../wave0/WP25-01.md), [WP-21.md](../v0.9/07-Functional-Requirements/WP-21.md), [WP-10.md](../v0.9/07-Functional-Requirements/WP-10.md)

> **Quy tắc bất biến (`WP24-01` & PO Nguyên tắc 8, 9):**
> 1. Thiếu mẫu số ngoài hệ (`D_ext`) hoặc thiếu đối soát 3 nguồn → ghi `insufficient_evidence` / `"chưa đánh giá"`, tuyệt đối không thay bằng số đếm từ riêng hệ thống.
> 2. **Tách biệt bắt buộc `time_saved_hours` và `cash_saved_vnd`:** Giờ công giải phóng là năng lực giải phóng, **không phải** tiền mặt tiết kiệm; chỉ ghi `cash_saved_vnd` khi có chứng từ giảm chi/tăng thu thực tế và giả định đơn giá giờ được Sponsor ký xác nhận riêng.
> 3. Chi phí LLM trong TCO dùng **hóa đơn nhà cung cấp** làm nguồn chính (`SUM(agent_runs.cost_estimate)` chỉ là cận dưới đối chiếu vì `pricing.py` trả `0.0` cho model ngoài bảng giá).

---

## Phần 1 — `WP24-02`: Thu Baseline Trước Thay Đổi & Đối soát Ngoài Hệ thống

### 1.1 Phiếu Baseline (`metric_definition_version: v1`)

| Trường | Giá trị ghi nhận | Trạng thái | `dataStatus` |
|---|---|---|---|
| `tenant_code` (ẩn danh) | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `scope` (luồng pilot & vai trò) | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `period` & `season_phase` (từ–đến, lứa/mùa vụ) | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `source_refs` (mã sổ/phiếu gốc + bảng/cột DB) | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `denominator` (`D_ext` = tổng hộ có chè bán theo sổ gốc) | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `sample_size` (`n`) & phương pháp chọn mẫu | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `lead_time_baseline` (`median` & `p90`, đơn vị phút/giờ) | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `first_pass_yield_baseline` & `rework_rate_baseline` | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `copq_baseline_vnd` (chỉ khoản lỗi có chứng từ) | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `manual_workaround` & `adverse_events` | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `owner` / `reviewer` / `measured_at` | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

### 1.2 Sổ Đối soát 3 Nguồn (`WP24-01` & `WP02-01` Mục G3)

| Mã hồ sơ tạm (ẩn PII) | Nguồn A: Sổ cân / Phiếu giấy | Nguồn B: Excel / Sổ kế toán | Nguồn C: Xác nhận xã viên | Bản ghi hệ thống (`fresh_leaf_tickets` / `member_settlements`) | Kết quả (`match` / `qty_diff` / `money_diff` / `missing_doc` / `duplicate`) | Phân loại chênh lệch | Người kiểm 1 & 2 | Trạng thái | `dataStatus` |
|---|---|---|---|---|---|---|---|---|---|
| `REC-01` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `REC-02` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

---

## Phần 2 — `WP21-03`: Đánh giá Shadow 1 Agent Low-Risk (`PF-45`, `PF-14`)

> Quy tắc `WP21-03`: `DXOS_EXTERNAL_LLM` giữ `false` trong pilot; tỷ lệ duyệt (`approved`) **không** phải kết quả kinh doanh (`outcome`); các lượt chạy `failed` hoặc `stale` không tính lợi ích nhưng tính đủ vào chi phí; mọi quyết định mở quyền tự hành (`autopilot`) ngoài cổng probation `10/90%` đều phải qua đánh giá policy/data/human sign-off riêng.

| Run ID | Agent ID & Phiên bản prompt | Proposal ID | Quyết định của người (`approved` / `rejected` / `expired`) | Kết quả nghiệp vụ xác thực (`verified_outcome`: `success` / `failed` / `reverted`) | Thời gian con người review & sửa lại (`human_rework_minutes`) | `agent_runs.cost_estimate` (cận dưới) | Chi phí hóa đơn thực tế phân bổ | Ghi nhận vi phạm policy/budget? | Trạng thái | `dataStatus` |
|---|---|---|---|---|---|---|---|---|---|---|
| `SHD-01` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `SHD-02` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

- **Human Sign-Off bật/giữ chế độ Shadow/Autopilot:** `PENDING_FIELD_EXECUTION` (`dataStatus: insufficient_evidence`)

---

## Phần 3 — `WP24-03`: Sổ Theo dõi Pilot 2 Kỳ Mùa vụ (Tách riêng `time_saved_hours` vs `cash_saved_vnd`)

### 3.1 Nhật ký biến nhiễu giữa hai kỳ (Confounders)

| Kỳ | Mùa vụ / Sản lượng (kg) | Biến động giá thu mua | Thay đổi nhân sự / Bàn cân | Thay đổi quy trình ngoài phần mềm | Sự cố hệ thống (`adverse_events`) | Trạng thái |
|---|---|---|---|---|---|---|
| Baseline | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` |
| Pilot Kỳ 1 | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` |
| Pilot Kỳ 2 | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` |

### 3.2 Bảng so sánh Trước / Sau (bắt buộc tách `time_saved_hours` và `cash_saved_vnd`)

| Nhóm chỉ số | Chỉ số | Baseline (`n`, `median` / `p90`) | Pilot Kỳ 1 (`n`, `median` / `p90`) | Pilot Kỳ 2 (`n`, `median` / `p90`) | Nguồn đối soát | Ghi chú giới hạn & sai số | Trạng thái | `dataStatus` |
|---|---|---|---|---|---|---|---|---|
| North Star | `north_star_ratio` (Tử số cuối / `D_ext`) | `PENDING` | `PENDING` | `PENDING` | Sổ gốc + `member_settlements` | Thiếu `D_ext` = `insufficient_evidence` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `H` | `h_adoption` & `h_onboarding_hours` | `PENDING` | `PENDING` | `PENDING` | Roster vai trò + log hệ | Không dùng số tài khoản tạo sẵn | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `P` | `p_lead_time_hours` & `p_first_pass_yield` | `PENDING` | `PENDING` | `PENDING` | Phiếu cân + kỳ quyết toán + sổ | Không suy diễn đoạn cân thật → nhập máy | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `D` | `d_decision_lead_time_hours` & `d_coverage` | `PENDING` | `PENDING` | `PENDING` | Decision log + `agent_proposals` | Ghi rõ nếu thiếu mốc sự kiện gốc | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `I` | `i_execution_success` & `i_cost_per_outcome` | `PENDING` | `PENDING` | `PENDING` | `WP21-03` + hóa đơn LLM | `cost_estimate=0.0` không cộng vào chi phí | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| **Năng lực giải phóng (KHÔNG PHẢI TIỀN)** | **`time_saved_hours`** (giờ trước − giờ sau − giờ review/rework) | `PENDING` | `PENDING` | `PENDING` | Time log + quan sát | Chỉ là giờ giải phóng; **không tự nhân tiền** | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| **Lợi ích tiền mặt xác thực (CÓ CHỨNG TỪ)** | **`cash_saved_vnd`** (giảm chi / tăng thu thực tế có chứng từ) | `PENDING` | `PENDING` | `PENDING` | Chứng từ kế toán + Sponsor xác nhận | Để `insufficient_evidence` nếu chưa có chứng từ tài chính | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

### 3.3 Quyết định Pilot Go / Iterate / Stop-Defer

- **Kết luận (`GO` / `ITERATE` / `STOP_DEFER`):** `PENDING_FIELD_EXECUTION` (`dataStatus: insufficient_evidence`)
- **Hạn chế & độ tin cậy:** `PENDING_FIELD_EXECUTION`
- **Chữ ký PO + Sponsor HTX:** `PENDING_FIELD_EXECUTION` · **Ngày:** `PENDING_FIELD_EXECUTION`

---

## Phần 4 — `WP25-03`: Review TCO Thực tế & Capacity (`PF-75`, `PF-76`)

### 4.1 Sổ Chi phí TCO Thực tế (`WP24-01` + `WP25-01` Mục 4)

| Khoản mục chi phí | Loại (`one_time` / `recurring`) | Giá trị tiền mặt (`VND`) | Chi phí cơ hội giờ công HTX (`hours`, tách riêng) | Nguồn chứng từ (Hóa đơn / Time log) | Tỷ lệ phân bổ & Lý do (nếu dùng chung hạ tầng) | Owner | Trạng thái | `dataStatus` |
|---|---|---|---|---|---|---|---|---|
| Triển khai, cấu hình, migration dữ liệu | `one_time` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| Tích hợp (Keycloak, kênh nhắn tin, thiết bị cân nếu có) | `one_time + recurring` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| Đào tạo (giờ người dạy + giờ người học HTX) | `one_time` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | Tách giờ HTX khỏi tiền mặt | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| Hosting / VPS / Backup / Domain / Storage (`core.outbox`, `audit.events`, `para/{htx}/`) | `recurring` | `PENDING` | `N/A` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| Chi phí LLM (**nguồn chính: hóa đơn nhà cung cấp**; đối chiếu `agent_runs.cost_estimate`) | `recurring` | `PENDING` | `N/A` | `PENDING_FIELD_EXECUTION` | Không lấy `SUM(cost_estimate)=0` thay hóa đơn | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| Hỗ trợ vận hành, bảo trì, nâng cấp & review đầu ra AI | `recurring` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| Giấy phép / License | `recurring` | `PENDING` | `N/A` | `PENDING_FIELD_EXECUTION` | Chỉ ghi `0` khi xác nhận không phát sinh | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

### 4.2 Tham chiếu Capacity & Benchmark (`targetClassification: pilot_reference_target_not_sla`)

- **Báo cáo benchmark đính kèm (`scripts/benchmark-staging.py`):** `PENDING_FIELD_EXECUTION` (`targetClassification: pilot_reference_target_not_sla`)
- **Cấu hình host Staging/Pilot (vCPU, RAM, Postgres `shared_buffers` / `max_connections`):** `PENDING_FIELD_EXECUTION`
- **Dung lượng tăng trưởng thực tế (`pg_total_relation_size` của `core.outbox`, `audit.events`, prefix `para/{htx}/`):** `PENDING_FIELD_EXECUTION`

---

## Phần 5 — `WP10-03`: Cổng Đánh giá Nâng cấp & ADR (`build` / `integrate` / `hold`) (`PF-28`)

| Cổng bắt buộc (`WP25-01` Mục 5) | Bằng chứng yêu cầu | Trạng thái | `dataStatus` |
|---|---|---|---|
| `G1` Bằng chứng điểm nghẽn | Chỉ số `p95Ms` / `errorRate` / `outboxLagSeconds` / DB CPU vượt ngưỡng tại thao tác cụ thể, kèm `gitSha` & cấu hình host | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `G2` Load & TCO thực | Dữ liệu từ `WP24-03` + `WP25-03` và chi phí tăng thêm dự kiến | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `G3` So sánh phương án | Đối chiếu đủ 4 phương án: `hold` / tối ưu tại chỗ / `integrate` / `build` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `G4` Diễn tập Rollback | Đã test rollback trên staging (`scripts/restore-stack.sh` / `schema-move-rollback-*.sql`) + `audit.verify_chain()` sạch | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `G5` Tương thích dữ liệu | Không phá rào chắn retention/Legal Hold (`isHeld(scope)`) và namespace `para/{htx}/` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `G6` Nâng cấp thử trên staging | Chạy profile L0/L1 không xấu đi so với baseline | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `G7` Quyết định ADR có chữ ký | ADR ghi rõ `build` / `integrate` / `hold`, tiêu chí dừng, và chữ ký PO + Architect + Sponsor | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

- **Quyết định cuối cùng (`build` / `integrate` / `hold`):** `PENDING_FIELD_EXECUTION` (`dataStatus: insufficient_evidence`)
- **Chữ ký PO & Architect:** `PENDING_FIELD_EXECUTION` · **Ngày:** `PENDING_FIELD_EXECUTION`
