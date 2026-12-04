<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->

# WP17-01 — Đặc tả Quy tắc Chất lượng Dữ liệu, Hàng đợi Cách ly, Truy vết Nguồn gốc & Snapshot Kỳ (PF-12, PF-39, PF-40, PF-43)

- **Trạng thái:** Đặc tả thiết kế Wave 5 (`feat/w5-spec-data-tea`) cho gói triển khai `WP17-02` / `WP17-03`.
- **Phạm vi PF:** `PF-12`, `PF-39`, `PF-40`, `PF-43`.
- **Ràng buộc PO & Kiến trúc áp dụng:**
  - **PO Mục 9 (2026-12-04):** Khóa tenant chuẩn của Registry là `htx_profile_id` (lớp ngoài đổi qua `htx_profiles.htx_code`), giữ nguyên kiểu `Float` hiện tại trên `lots.*` và `parcels.*` trong `MetricRegistry` v1; mỗi chỉ số bắt buộc đủ 6 trường: `unit`, `window`, `source`, `owner`, `method_version`, `data_status`.
  - **PO Mục 10 (2026-12-04):** Ràng buộc SĐT hộ chuyển từ unique toàn cục sang `UNIQUE(htx_profile_id, phone)`.
  - **PO Mục 11 (2026-12-04):** Dual-run chế độ shadow tối thiểu 1 kỳ quyết toán trước khi đổi số chính trên Dashboard hoặc kích hoạt A10.
  - **PO Mục 17 (2026-12-04):** Tham số thời hạn lưu trữ giữ nguyên dạng `[PENDING_LEGAL_SIGN_OFF]` và chịu ghi đè bởi `core.legal_holds` (`isHeld(scope)`).
  - **PO Nguyên tắc 9:** Mọi số liệu, đề xuất AI và trạng thái workflow bắt buộc phân biệt rõ `'real' | 'synthetic' | 'insufficient_evidence'` qua hợp đồng `DataProvenance` (`apps/web/src/domain/shared/data-provenance.ts:5-29`).

---

## 1. Hiện trạng đối chiếu từ mã nguồn

| Thành phần | Hiện trạng đã xác minh trong `wt-spec-data-tea` | Khoảng trống cần đóng ở `WP17-02` |
|---|---|---|
| Phân loại bằng chứng (`DataProvenance`) | `DataProvenance = 'real' \| 'synthetic' \| 'insufficient_evidence'`, kèm `isAuthoritativeRealData()` và `isDataProvenance()` tại `apps/web/src/domain/shared/data-provenance.ts:5-29`. | Chưa gắn vào bảng snapshot chỉ số định kỳ và kết quả bảng điều hành/báo cáo mùa. |
| Chất lượng Telemetry DataOps | `platform/dataops/dxos_dataops/quality.py:5-14` (`build_quality`) thống kê min/max/avg và đếm `rejects` theo phân vùng; `ingest.py:45-47,98-102` ghi bản ghi sai/ngoài ngưỡng vào `telemetry.ingest_rejects`; `lifecycle.py:130,147` lưu `quality::jsonb` vào `telemetry.lifecycle_runs`. | Chỉ bao phủ luồng cảm biến MQTT (`telemetry.*`), chưa có quy tắc DQ cho nghiệp vụ chè (`app_tea`, `core`) và hàng đợi xử lý có owner. |
| Ẩn lỗi thành 0 (HPDI) | `apps/web/src/infrastructure/db/hpdi/PrismaHpdiSource.ts:17-24` dùng `countsOrZero()` nuốt lỗi SQL thành `{ equipped: 0, fresh: 0 }` hoặc `{ decided: 0, approved: 0 }`; dòng `:46` ghi nhận phiếu cân bị từ chối không tạo phiếu và không tạo dòng `audit.events`. | Vi phạm `PF-12` / `PF-39`: lỗi truy vấn biến thành `0` (xanh giả) và không phân biệt `missing` với `zero`. |
| Khóa/cách ly tệp độc hại | `apps/web/src/app/api/agent/proposals/[id]/evidence-file/route.ts:47` trả `410 FILE_QUARANTINED`; `platform/tests/smoke-platform.sh:257` đẩy tệp nhiễm sang bucket `dxos-quarantine`. | Chỉ cách ly tệp nhị phân; chưa có hàng đợi cách ly bản ghi dữ liệu nghiệp vụ/chỉ số (`DQ Quarantine`). |
| Truy vết nguồn gốc (`PF-40`) | Có truy vết sản phẩm ngược dòng `lot -> batch -> ticket -> cycle -> entry` kèm `AuditProof` SHA-256 tại `apps/web/src/domain/lineage/backward-trace.ts:48-109` và `lineage-graph.ts:55-120`. | Mới là lineage sản phẩm/thu hồi, chưa có KPI lineage gắn `metric_id@version`, `source_ref`, `source_hash` và kiểm soát drill-down theo vai trò. |
| Snapshot & Chuỗi kiểm toán (`PF-43`) | `member_ledger_entries` có trigger `member_ledger_entries_append_only` (`apps/web/prisma/migrations/20261128150000_member_ledger/migration.sql:194-201`); `CloseSettlementPeriodUseCase` (`SettlementUseCases.ts:101,130`) chốt bất biến kỳ; có xuất CSV `leaf-tickets/export.csv/route.ts` và `reports/season.csv/route.ts`. | Chưa có bảng `core.metric_definitions` / `core.metric_observations` (`WP16-02.md:68-69`) trong cây mã hiện tại để lưu snapshot KPI bất biến theo kỳ. |

---

## 2. Hợp đồng 4 Trạng thái Giá trị & Chính sách Không ép về 0

Mọi chỉ số trong `MetricRegistry` v1 và các báo cáo liên quan **bắt buộc** phân biệt rõ 4 trạng thái (`state`), tuân thủ `WP16-02.md:101-105,124-137` và `DataProvenance`:

| `state` | `value` | `data_status` (`DataProvenance`) | Điều kiện kích hoạt | Quy tắc hiển thị & AI (`PF-12`, PO NT-9) | Cấm tuyệt đối |
|---|---|---|---|---|---|
| `ok` | Số thực/nguyên hợp lệ (`0` là hợp lệ) | `'real'` hoặc `'synthetic'` | Nguồn đọc thành công, đủ mẫu số/mốc thời gian, không có lỗi DQ `P0_BLOCKER` chưa cách ly hoặc đã loại bản ghi cách ly hợp lệ | Hiển thị giá trị kèm `quality.rows`, `coverage`, `as_of`, badge nguồn (`Dữ liệu thực tế` / `Tổng hợp`). Giá trị `0` kèm `quality.rows = 0` nghĩa là **thật sự không có phát sinh**. | Không gộp lẫn `'synthetic'` với `'real'`. |
| `missing` | `null` | `'insufficient_evidence'` | Nguồn đọc được nhưng mẫu số `= 0`, thiếu mốc thời gian (vd. `paid_at` bị cắt hết), hoặc mẫu `< min_sample` / `< min_coverage` | Hiển thị `Chưa đủ dữ liệu` / `Chưa có mẫu`; AI chỉ được nêu thiếu dữ liệu đầu vào, không suy đoán mục tiêu. | **Cấm** ép `null` → `0` hoặc `0%` (như hành vi cũ của `improvement-metrics.ts` / HPDI). |
| `error` | `null` | `'insufficient_evidence'` | Lỗi truy vấn DB, timeout, hoặc hỏng cấu trúc payload nguồn (thay thế `countsOrZero` tại `PrismaHpdiSource.ts:17-24`) | Hiển thị cảnh báo đỏ/hổ phách `Lỗi đọc nguồn (<quality.error_code>)`; **cô lập theo từng khối/chỉ số** (như `DirectorBoardUseCase.ts:38-45`), không làm sập cả trang. | **Cấm** nuốt lỗi về `0`, **cấm** hiển thị badge xanh `ok` hoặc dùng số cache cũ làm số hiện hành. |
| `na` | `null` | `'insufficient_evidence'` (hoặc `'real'` có phạm vi `na`) | Chỉ số không áp dụng cho HTX/kỳ này (vd. thiếu sổ đối soát ngoài hệ `D_ext` cho `northstar.settlement_line_ok_rate`, hoặc HTX chưa bật module tương ứng) | Hiển thị `Không áp dụng / Chưa đánh giá` kèm `reason_code` (vd. `D_EXT_MISSING`, `MODULE_DISABLED`). | **Cấm** chấm điểm 0 hoặc tự điền 100%/95% thay cho `na`. |

---

## 3. Danh mục Quy tắc Chất lượng Dữ liệu (DQ Rule Catalog)

Ký hiệu mức độ (`severity`):
- **`P0_BLOCKER`**: Chặn ghi hoặc **bắt buộc đưa vào hàng đợi cách ly (`quarantine`)**, loại khỏi tử số/mẫu số KPI chính thức cho tới khi được xử lý.
- **`P1_WARN`**: Cho phép ghi nhận nghiệp vụ (nếu đã qua chốt chặn domain), nhưng tạo bản ghi cảnh báo DQ để kiểm tra và gắn cờ chất lượng trên KPI.
- **`P2_INFO`**: Ghi nhận thông tin quan sát / độ phủ vận hành.

### 3.1 Nhóm Completeness (`DQ-COMP-*`)

| Rule ID | Đối tượng / Bảng.cột | Điều kiện đạt / Bị vi phạm | `severity` | Owner xử lý | Hành động (`Quarantine` / KPI) |
|---|---|---|---|---|---|
| `DQ-COMP-01` | `core.households` (`htx_profile_id`, `phone`) | `htx_profile_id IS NULL` hoặc trùng `(htx_profile_id, phone)` sau migration PO Mục 10 (`schema.prisma:177,195`). | `P0_BLOCKER` | `manager` / `accountant` | Cách ly hộ thiếu tenant khỏi tổng hợp liên HTX; chặn tạo hộ trùng SĐT trong cùng HTX. |
| `DQ-COMP-02` | `app_tea.fresh_leaf_tickets.cycle_id` | Phiếu `VALID` có `cycle_id IS NULL` (`schema.prisma:684`, `PrismaFreshLeafTicketRepository.ts:87-94`). | `P1_WARN` | `officer` | Không đưa vào tử số `forecast` theo lứa (`PrismaForecastSource.ts:34`); nhóm theo cửa sổ 30 ngày trong `cross_check.py:21,167`. |
| `DQ-COMP-03` | `app_tea.daily_leaf_prices` | Sau `07:00 VN` (`DirectorBoardUseCase.ts:11,101`) chưa công bố giá ngày cho các `leaf_grades` đang `active = true`. | `P0_BLOCKER` (chặn cân) | `manager` | Chặn `CreateFreshLeafTicketUseCase.ts:87` với `409 NO_PRICE_TODAY`; hiện cảnh báo `PRICE_NOT_PUBLISHED`. |
| `DQ-COMP-04` | `app_tea.lots.htx_profile_id` | `htx_profile_id IS NULL` (`schema.prisma:388`) hoặc lô tạo từ mẻ nhưng không có `lot_batch_sources` (ngoài chế độ `DXOS_LABS`, `ExportQrUseCase.ts:39-42`). | `P0_BLOCKER` (chặn QR) | `officer` | Chặn xuất QR (`422 LOT_WITHOUT_BATCH`); loại khỏi báo cáo theo HTX. |
| `DQ-COMP-05` | `core.metric_observations` (`D_ext`) | Thiếu dữ liệu đối soát ngoài hệ `D_ext` cho `northstar.settlement_line_ok_rate` (`WP24-01.md:50,64`). | `P2_INFO` | `po` / `accountant` | Đặt `state = 'na'`, `data_status = 'insufficient_evidence'`; tuyệt đối không nội suy từ hệ thống. |
| `DQ-COMP-06` | `core.households` (`bank_bin`, `bank_account`) | Dòng `member_settlements` có `payable_vnd > 0` nhưng hộ thiếu tài khoản ngân hàng khi chi chuyển khoản (`SettlementUseCases.ts:230-232`). | `P1_WARN` | `accountant` | Không sinh mã VietQR (`qr = null`), chỉ cho phép chi `CASH` hoặc bổ sung ngân hàng trước khi chi `TRANSFER`. |
| `DQ-COMP-07` | `app_tea.journal_entries` (mục `SPRAYING`) | Nhật ký phun thuốc thiếu `pesticide_product_id` hoặc `dosage` khi có `withdrawal_days` (`PrismaImprovementStatsReader.ts:54-55`, `improvement.py:235`). | `P1_WARN` | `officer` | Dùng sàn `CUSTOM_PRODUCT_FLOOR_DAYS = 14` (`withdrawal-floor.ts:5`); tăng bộ đếm `journal_missing_info_rate`. |

### 3.2 Nhóm Freshness (`DQ-FRESH-*`)

| Rule ID | Nguồn / Cửa sổ chuẩn | Ngưỡng cũ / quá hạn (`stale`) | `severity` | Owner xử lý | Hành động (`Quarantine` / KPI) |
|---|---|---|---|---|---|
| `DQ-FRESH-01` | `telemetry.sensor_readings` (`ts`) | Quá `24 giờ` không có số đo mới (`PrismaHpdiSource.ts:32,55`: `dayAgo = now - 24h`) theo từng `parcel_code`. | `P1_WARN` | `officer` | Giảm tử số `sensorParcelsFresh24h`; không suy diễn độ ẩm/nhiệt độ bằng giá trị cũ. |
| `DQ-FRESH-02` | `app_tea.processing_batches` (`status = 'OPEN'`) | Mẻ sao mở `>= 3 ngày` chưa chốt (`DirectorBoardUseCase.ts:93,105`: `shiftDay(today, -3)`). | `P1_WARN` | `officer` | Bật cảnh báo `BATCH_OPEN_TOO_LONG`; **không** tính vào `dryStock` (`LEFT_PER_OUTPUT` chỉ lấy `FINISHED`, `PrismaBoardSource.ts:21`). |
| `DQ-FRESH-03` | `app_tea.processing_batch_outputs` (`left_kg > 0`) | Tồn chè khô lưu kho `> 60 ngày` (`DirectorBoardUseCase.ts:94,106`: `shiftDay(today, -61)`). | `P1_WARN` | `manager` / `officer` | Bật cảnh báo `OLD_DRY_STOCK`; giữ trong tồn kho kèm tuổi tồn. |
| `DQ-FRESH-04` | `app_tea.settlement_periods` (`status = 'DRAFT'`) | Kỳ quyết toán nháp chưa chốt quá `K = 3 ngày` sau `date_to` (PO Mục 8, 2026-12-04; `DirectorBoardUseCase.ts:95,109`). | `P1_WARN` | `manager` | Bật `SETTLEMENT_DRAFT`; gắn cờ `period_closed_on_time_rate` (chỉ đưa vào AI goal khi có baseline). |
| `DQ-FRESH-05` | `app_tea.member_settlements` (`paid_at IS NULL`) | Dòng `payable_vnd > 0` của kỳ `CLOSED` quá `7 ngày` chưa ghi trả (`DirectorBoardUseCase.ts:97,110`: `shiftDay(today, -7)`). | `P1_WARN` | `accountant` | Bật `UNPAID_LINES`; giữ nguyên trạng thái `censored` trong `settlement.close_to_paid_hours` (`WP16-02.md:133`). |
| `DQ-FRESH-06` | `core.metric_observations` (snapshot định kỳ) | Snapshot mới nhất của chỉ số hằng ngày trễ quá `26 giờ` so với `00:00 VN` ngày kế tiếp (`WP16-02.md:91`). | `P1_WARN` | `data_steward` | Đánh dấu badge `stale` trên snapshot; phép đọc trực tiếp trả `published = false` (`WP16-02.md:95`). |
| `DQ-FRESH-07` | `apps/web/src/domain/hpdi/hpdi-mini.ts:423-424` | Bằng chứng đánh giá `hpdi-mini@1.0.0` quá `90 ngày` (`freshness !== 'fresh'`). | `P0_BLOCKER` (hết hạn tự đánh giá) | `manager` | Tự động hạ `dataStatus` về `'insufficient_evidence'` (`hpdi-mini.ts:424`). |

### 3.3 Nhóm Validity (`DQ-VAL-*`)

| Rule ID | Nguồn & Ràng buộc thực tế | Điều kiện không hợp lệ | `severity` | Owner xử lý | Hành động (`Quarantine` / KPI) |
|---|---|---|---|---|---|
| `DQ-VAL-01` | `app_tea.fresh_leaf_tickets` (`ticket-math.ts:16-18`, `20261128140000_weighing_station/migration.sql:115-117`) | `gross_kg <= 0` hoặc `> 5000`; `deduction_pct < 0` hoặc `> 30`; `price_vnd_per_kg` ngoài `[1, 10_000_000]`; hoặc vi phạm PHI (`PARCEL_IN_WITHDRAWAL`). | `P0_BLOCKER` | `accountant` / `officer` | Chặn tại API & DB `CHECK`; bản ghi replay/sai logic vào hàng đợi DQ nếu phát hiện ở tầng đồng bộ/đối soát. |
| `DQ-VAL-02` | `app_tea.processing_batches.recovery_ratio` (`grades.ts:18`, `batch-math.ts:9-15`) | `recovery_ratio < 4.50` hoặc `> 5.00` (`out_of_band = true`) khi thiếu giải trình `>= 10` ký tự (`BatchUseCases.ts:137-138`), hoặc `fresh_kg <= 0` / `dry_kg <= 0`. | `P1_WARN` (`P0_BLOCKER` nếu thiếu giải trình khi chốt) | `officer` | Chặn chốt mẻ (`422 DEVIATION_NOTE_REQUIRED`) nếu thiếu giải trình; mẻ đã chốt vẫn đưa vào `BATCH_OUT_OF_BAND` để điều tra. |
| `DQ-VAL-03` | `cross_check.py:146-180` (`R2`: sản lượng theo thửa) | Tổng `net_kg` phiếu `VALID` trong lứa (hoặc 30 ngày) vượt `area_ha * 1800 * 1.35` (`fresh_norm_kg_per_ha_flush * norm_tolerance`). | `P1_WARN` | `officer` / `manager` | Tạo đề xuất cảnh báo `cross-check`; **không tự động chặn** thanh toán nhưng gắn cờ kiểm tra gian lận/nhầm thửa. |
| `DQ-VAL-04` | `telemetry.ingest_rejects` (`ingest.py:50-63,98-102`) | Cảm biến ngoài dải `[min, max]`, sai JSON/timestamp, `unknown_parcel` / `unknown_batch` / `unknown_asset`, hoặc `event_failed`. | `P0_BLOCKER` (cách ly dòng telemetry) | `officer` / `devops` | Lưu vào `telemetry.ingest_rejects` (không vào `sensor_readings`), báo cáo tổng số reject vào `quality.rejects` (`quality.py:13`). |
| `DQ-VAL-05` | `app_tea.journal_activities` (`withdrawal-floor.ts:15-19`) | `withdrawal_days < floorDays` (`HtxPesticideLabel.label_phi_days ?? PesticideProduct.default_phi_days` hoặc `14`). | `P0_BLOCKER` | `officer` | Từ chối ghi (`422 WITHDRAWAL_BELOW_FLOOR`); nếu sửa nhãn dưới chuẩn mặc định bắt buộc `label_note` (`pesticides/[id]/label/route.ts:36-38`). |
| `DQ-VAL-06` | `apps/web/src/domain/shared/data-provenance.ts:25-29` | Trường `dataStatus` không thuộc `'real' \| 'synthetic' \| 'insufficient_evidence'`, hoặc nguồn lỗi SQL (`countsOrZero` cũ). | `P0_BLOCKER` | `data_steward` | Ép `state = 'error'` / `'insufficient_evidence'`, từ chối ghi snapshot hoặc gán `ok`. |
| `DQ-VAL-07` | `app_tea.member_settlements` & `sales_orders` (`migration.sql:191`, `20261128170000_sales/migration.sql:106-115`) | `payable_vnd < 0`, `debt_out_vnd < 0`, `net_g <= 0`, `due_on < ordered_on`, hoặc tổng thành phần `payable.open_total_vnd` không khớp 5 phần (`WP16-02.md:142`). | `P0_BLOCKER` | `accountant` / `data_steward` | Chặn bởi DB `CHECK`; job đối soát snapshot phát hiện lệch công thức → mở sự cố `P0_BLOCKER`, giữ số cũ dual-run. |

---

## 4. Hợp đồng Hàng đợi Cách ly & Xử lý (Quarantine & Remediation Queue)

### 4.1 Nguyên tắc hoạt động
1. **Cách ly tự động (Quarantine-first):** Mọi bản ghi hoặc lô dữ liệu vi phạm quy tắc `P0_BLOCKER` trong quá trình nhập/đồng bộ/đối soát **không được tính vào tử số/mẫu số của KPI chính thức** (`core.metric_observations` chỉ đọc bản ghi sạch hoặc gắn cờ loại trừ).
2. **Định danh & Cô lập Tenant (`htx_profile_id`):** Hàng đợi cách ly lưu tại schema `core` (đề xuất cho `WP17-02`: `core.dq_quarantine_items`) bắt buộc có `htx_profile_id NOT NULL`, không bao giờ trộn bản ghi cross-tenant.
3. **Không sửa đè dữ liệu gốc đã khóa:** Với bảng bất biến (`fresh_leaf_tickets`, `input_advances`, `member_ledger_entries`, `metric_observations`), xử lý cách ly thực hiện qua luồng nghiệp vụ chuẩn (`VOIDED` + lập lại, `ADJUSTMENT`, hoặc tạo observation mới với `supersedes_id`), không chạy `UPDATE`/`DELETE` trực tiếp.

### 4.2 Cấu trúc bản ghi Hàng đợi Cách ly (Contract cho `WP17-02`)

```text
core.dq_quarantine_items (additive, tenant-scoped by htx_profile_id):
- id: uuid PK
- htx_profile_id: text NOT NULL FK -> core.htx_profiles(id)
- rule_id: text NOT NULL                 -- vd: 'DQ-VAL-04', 'DQ-COMP-02'
- severity: text NOT NULL                -- 'P0_BLOCKER' | 'P1_WARN' | 'P2_INFO'
- source_table: text NOT NULL            -- vd: 'app_tea.fresh_leaf_tickets', 'telemetry.ingest_rejects'
- source_record_id: text NOT NULL        -- id bản ghi nguồn (hoặc khóa tự nhiên)
- data_status: text NOT NULL             -- 'real' | 'synthetic' | 'insufficient_evidence'
- status: text NOT NULL                  -- 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED' | 'DISMISSED'
- owner_role: text NOT NULL              -- 'manager' | 'accountant' | 'officer' | 'data_steward'
- exclude_from_kpi: boolean NOT NULL     -- true với mọi P0_BLOCKER đang OPEN/ACKNOWLEDGED
- detected_at: timestamptz NOT NULL
- resolved_at: timestamptz NULL
- resolved_by_id: text NULL              -- Keycloak sub
- resolution_note: text NULL             -- Bắt buộc >= 10 ký tự khi RESOLVED/DISMISSED
- resolution_ref: text NULL              -- id bản ghi thay thế / ADJUSTMENT / void ticket
- UNIQUE (htx_profile_id, rule_id, source_table, source_record_id) WHERE status IN ('OPEN', 'ACKNOWLEDGED')
```

### 4.3 Phân quyền truy cập & Xử lý (RBAC)
- **`officer`**: Xem & xử lý nhóm nhật ký canh tác, PHI, thửa đất, mẻ sao, telemetry (`DQ-COMP-02/04/07`, `DQ-FRESH-01/02/03`, `DQ-VAL-02/03/04/05`). **Không** xem số tiền VND hoặc tài khoản ngân hàng xã viên (`cooperative-snapshot.ts:14`).
- **`accountant`**: Xem & xử lý nhóm phiếu cân, vật tư ứng, hóa đơn/chi trả chưa gắn ngân hàng, chênh lệch đối soát kỳ (`DQ-COMP-01/06`, `DQ-FRESH-05`, `DQ-VAL-01/07`).
- **`manager`**: Toàn quyền xem trong `htx_profile_id` của mình; bắt buộc duyệt các trường hợp `DISMISSED` cho quy tắc `P0_BLOCKER` (kèm `resolution_note` và sự kiện `audit.record_event`).
- **`farmer`**: Chỉ thấy trạng thái lỗi/từ chối của chính hộ mình (`household.keycloak_user_id = userId`), không thấy hàng đợi của hộ khác.

---

## 5. Truy vết Nguồn gốc KPI (KPI Lineage) & Phân quyền Drill-through (`PF-40`)

1. **Siêu dữ liệu bắt buộc trên mọi chỉ số (`PO Item 9` + `MetricRegistry` v1):**
   - Mỗi lần đọc qua `MetricReader` (`WP16-02.md:72-86`) hoặc snapshot trong `core.metric_observations` (`WP16-02.md:69`) phải trả đủ:
     - `metric_id`, `method_version` (`version` int), `unit`, `window` (`period_from`, `period_to`, `as_of`, múi giờ `Asia/Ho_Chi_Minh` UTC+7), `source` (`table.column` + `source_ref`), `owner` (`owner_role`), `data_status` (`DataProvenance`), `state` (`ok | missing | error | na`), `quality` (`rows`, `excluded_quarantine_count`, `censored`, `error_code`), và `source_hash` (SHA-256 trên danh sách ID + giá trị nguồn).
2. **Liên kết hai tầng Lineage:**
   - **Tầng Chỉ số (KPI Lineage):** `metric_observations.source_ref` lưu danh sách định danh bản ghi/kỳ đóng góp (hoặc truy vấn cố định theo `formula_ref@version` khi số lượng dòng lớn).
   - **Tầng Sản phẩm (Product Lineage):** Kết nối trực tiếp tới `buildBackwardTrace()` (`apps/web/src/domain/lineage/backward-trace.ts:52-109`) và `buildRecallDrill()` (`lineage-graph.ts:55-120`) với `AuditProof` (`audit.events` SHA-256).
3. **Quy tắc Che dấu & Redaction khi Drill-through (`QA-PF-40`):**
   - `officer` mở drill-through chỉ số sản lượng/mẻ/cách ly **chỉ thấy** `parcel_code`, `net_kg`, `batch_code`, `lot_code`, không bao giờ thấy `amount_vnd`, `payable_vnd`, `bank_account` (`WP16-02.md:78-85`).
   - `/api/internal/agent/metrics` chỉ được đọc nhóm `ai.*` (`WP16-02.md:85`) và không được nhận PII nguyên văn hộ/ngân hàng (`PO Decision 2026-12-04` Nguyên tắc 7).
   - Truy cập cross-tenant trả `404 NOT_FOUND` (`TenantGuard`, `WP16-02.md:190`).

---

## 6. Snapshot Kỳ Bất biến, Chỉnh sửa Bổ sung (Append-Only Correction) & Retention (`PF-43`)

1. **Snapshot bất biến (`core.metric_observations`):**
   - Bảng `core.metric_observations` (`WP16-02.md:69`) được bảo vệ bằng trigger DB `BEFORE UPDATE OR DELETE` từ chối mọi sửa/xóa (cùng mẫu `member_ledger_entries_append_only` tại `20261128150000_member_ledger/migration.sql:194-201`).
   - Thời điểm ghi (`WP16-02.md:89-95`): sự kiện chốt kỳ (`CloseSettlementPeriodUseCase`), ghi trả dòng (`RecordPayoutUseCase`), snapshot hằng ngày (`00:00 VN`), và chạy A10 tuần (`improvements`). Lượt `GET` đọc chỉ số **không bao giờ ghi snapshot**.
   - Xuất báo cáo CSV (`apps/web/src/app/api/reports/season.csv/route.ts`, `leaf-tickets/export.csv/route.ts`) ở `WP17-02/03` phải đính kèm header/dòng metadata phiên bản công thức, `as_of`, `data_status`, `source_hash` để tái kiểm chứng.
2. **Giao thức Chỉnh sửa Thủ công có Kiểm toán (Append-Only Correction):**
   - Khi phát hiện sai sót sau khi kỳ quyết toán đã `CLOSED` hoặc snapshot đã công bố:
     - **Về tiền xã viên:** Tạo bút toán `ADJUSTMENT` qua `POST /api/ledger/adjustments` (`SettlementUseCases.ts:183-199`, `PrismaSettlementRepository.ts:209-220`) — ghi rõ `reason`, `created_by_id`, lưu vết `audit.events`. **Lưu ý bảo mật (đưa sang `WP13-02`):** bổ sung `await requireRecentAuth()` vào route `adjustments/route.ts`.
     - **Về snapshot chỉ số:** Tuyệt đối không sửa dòng snapshot cũ; thực hiện `INSERT` dòng `core.metric_observations` mới trỏ `supersedes_id` về snapshot cũ, tăng hoặc giữ `version` đúng theo quy tắc phiên bản (`WP16-02.md:194-199`), kèm `change_note` và `actor`, và ghi `audit.record_event('web', 'metric.observation.corrected', ...)`.
     - **Về phiếu cân / vật tư ứng chưa chốt kỳ:** Bắt buộc `VOIDED` kèm `void_reason` (`>= 3` ký tự) và tạo phiếu mới; không cho `UPDATE` khối lượng/tiền.
3. **Chính sách Lưu trữ & Legal Hold (`WP22-03`):**
   - Áp dụng đồng bộ bảng phân loại `CONFIDENTIAL` / `INTERNAL` / `PUBLIC` / `SECRET` và tham số retention `[PENDING_LEGAL_SIGN_OFF]` tại `docs/masterplan/wave4/WP22-03-data-lifecycle-policy.md:27-46`.
   - Mọi tác vụ xóa/lưu trữ lạnh (`lifecycle.py`, retention tương lai trên `dq_quarantine_items` / `metric_observations`) phải gọi `assertNotHeld(port, scope)` (`core.legal_holds`, `WP22-03` §4); khi `isHeld(scope) === true` (vd. đang tranh chấp kỳ quyết toán `settlement_period` hoặc `htx`), trả `409 LEGAL_HOLD_ACTIVE` và bảo toàn nguyên vẹn cả bản ghi gốc lẫn snapshot + hàng đợi cách ly.

---

## 7. Kế hoạch Kiểm thử Chấp nhận (`QA-PF-12`, `QA-PF-39`, `QA-PF-40`, `QA-PF-43`)

1. **Test 4 trạng thái & Không nuốt lỗi (`QA-PF-12`):** Mô phỏng lỗi DB/timeout trên nguồn `PrismaHpdiSource` / `MetricReader` → xác nhận trả `state: 'error'`, `value: null`, `data_status: 'insufficient_evidence'`, **không** trả `0` và không làm sập các khối còn lại.
2. **Test Cách ly DQ (`QA-PF-39`):** Đưa bản ghi vi phạm `P0_BLOCKER` (vd. phiếu thiếu `htx_profile_id` hoặc `recovery_ratio` lỗi / telemetry reject) → xác nhận xuất hiện trong `core.dq_quarantine_items` với `exclude_from_kpi = true`, và tổng KPI bỏ qua bản ghi bị cách ly.
3. **Test Lineage & Redaction (`QA-PF-40`):** `officer` truy xuất lineage/KPI chỉ thấy dữ liệu nông học/khối lượng, bị chặn `403` với KPI tiền; user HTX khác nhận `404`.
4. **Test Snapshot bất biến & Correction (`QA-PF-43`):** Thử `UPDATE`/`DELETE` trên `core.metric_observations` hoặc `member_ledger_entries` → DB từ chối (`restrict_violation`); thực hiện `ADJUSTMENT` / correction → snapshot cũ giữ nguyên giá trị & `source_hash`, bản ghi mới có `supersedes_id` + dòng `audit.events`.
