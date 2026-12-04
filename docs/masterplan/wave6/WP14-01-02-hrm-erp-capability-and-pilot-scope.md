<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->

# WP14-01 & WP14-02 — Kiểm kê Năng lực HRM/ERP, Phân lớp Hybrid & Ma trận Phạm vi Pilot (`Build / Integrate / Defer`) (PF-10, PF-33)

- **Trạng thái:** Đặc tả kiến trúc & phạm vi Wave 6 (`feat/w5-spec-data-tea`) hợp nhất kiểm kê `WP14-01` và ma trận quyết định `WP14-02` trình PO phê duyệt trước khi thực hiện `WP14-03` (`U11`).
- **Phạm vi PF:** `PF-10` (HRM và ERP mới ở phạm vi bước đầu), `PF-33` (Phân lớp kiến trúc ứng dụng Hybrid: Tương tác – Lõi – Tuân thủ).
- **Nguyên tắc PO áp dụng:**
  - **PO Quyết định 1 & 8 (2026-12-03):** Core là upstream, Workspace là downstream (ADR 0007); không mở rộng ngành dọc hoặc xây dựng phân hệ ngoài phạm vi đã duyệt.
  - **PO Mục 5 (2026-12-04):** Desktop password grant chỉ chấp nhận ở môi trường demo dữ liệu tổng hợp; không dùng trên pilot/production.
  - **Không tự tuyên bố tuân thủ pháp lý:** Hệ thống **tuyệt đối không** tự nhận đạt chuẩn kế toán thuế Việt Nam (TT200/TT133/TT71), hóa đơn điện tử, hay quyết toán BHXH/TNCN chính thức (`WP14.md:12,26`, `miniapps/coop-ledger/app.yaml:85`).

---

## 1. Kiểm kê Xác minh Mã nguồn HRM / ERP Thực tế trong Kho (`wt-spec-data-tea`)

> **Phát hiện kiến trúc trọng yếu:** Trong cây mã Core hiện tại (`wt-spec-data-tea`), **không tồn tại** hai thư mục `miniapps/org-hrm/` hay `miniapps/org-erp/`. Chúng mới chỉ có tài liệu thiết kế ở Core (`docs/specs/2026-12-02-enterprise-hrm-erp-plugins-design.md`) và đang nằm tạm thời tại repo downstream `OpenCoop-UI-Workspace` (theo ghi nhận kiểm toán tại `docs/adr/0007-core-upstream-workspace-downstream.md:34,83-99` và `docs/masterplan/wave0/WP01-01.md:110-117`). Ngược lại, trong Core đang tồn tại **4 cụm mã thực thi** liên quan đến nhân sự, chấm công/lương desktop và tài chính/sổ cái HTX.

### 1.1 Bảng Kiểm kê Bằng chứng Thực tế (`Manifest / Routes / API / SQL / Tests / Owner`)

| Phân hệ / Gói | Vị trí & Manifest (`wt-spec-data-tea`) | Routes & API hiện có | Schema / SQL / RLS | Kiểm thử hiện có | Owner đề xuất | Tình trạng & Ghi chú |
|---|---|---|---|---|---|---|
| **1. Core Nhân sự & Giao việc (`platform.staff_*` + `htx_memberships`)** | Core web (`apps/web`), không phải plugin rời. | Internal sync (`requireStaffCaller`): `PUT /api/internal/staff/roster` (`roster/route.ts:11-18`), `PUT /api/internal/staff/attendance` (`attendance/route.ts:11-18`), `GET /api/internal/staff/tasks` (`tasks/route.ts:12-21`). Web UI (`requireCareStaff`): `/api/staff-tasks/**` (`StaffTaskService.ts:33-101`). | `core.htx_memberships` (`schema.prisma:610-624`); `platform.staff_roster` & `platform.staff_attendance` (`08-agent.sql:282-305`, `20261127170000_staff_sync/migration.sql:14-37` có `dxos_audit_row`); `platform.staff_tasks` (`08-agent.sql:432-470`, `20261202150000_staff_tasks/migration.sql`, trigger `staff_tasks_guard`). Cách ly tenant bằng lọc `htx_code` tại tầng ứng dụng (**không có RLS PostgreSQL**). | `platform/tests/smoke-staff.sh`; các test API nội bộ trong `apps/web/src/__tests__/app/api/` (chưa chạy runtime trong đợt đặc tả này). | `manager` / `officer` | **Đang chạy (LIVE trong Core)**. Roster không chứa SĐT/lương (`core-integration.md:64`). |
| **2. `apps/staff-desktop` (Tea Staff Manager .NET/WPF)** | `apps/staff-desktop/AppManageStaff.sln`, `docs/core-integration.md:1-73`. | Giao tiếp lên Core qua `PUT /api/internal/staff/roster`, `attendance`, `GET /tasks`, `POST /tasks/{id}/ack`; dùng Keycloak password grant `staff-desktop` (`core-integration.md:24-31,58-68`). | Schema riêng `app_staff_work` (`001_init.sql:14-288`): `departments`, `employees`, `attendance_records`, `leave_requests`, `payslips`, `recurring_tasks`, `work_tasks`, `automation_suggestions`. Mọi bảng có `htx_code varchar(20) NOT NULL` (lọc ứng dụng, không RLS). | `apps/staff-desktop/tests/TeaStaff.Core.Tests/` (`PayrollCalculatorTests.cs`, `AssignmentAdvisorTests.cs`), `TeaStaff.Infrastructure.Tests/` (`CoreSyncServiceTests.cs`, `CoreSecretStoreTests.cs`). | `manager` | **Giới hạn PO Mục 5:** Password grant chỉ dùng ở **demo synthetic**; tính lương `PayrollCalculator.cs:17-49` là công thức nội bộ đơn giản (không thuế TNCN 7 bậc, không BHXH theo bảng cấu hình pháp lý đầy đủ). |
| **3. `miniapps/coop-ledger` (Sổ cái & Quyết toán HTX Go)** | `miniapps/coop-ledger/app.yaml` (`v0.3.0`, `requires.core: ">=1.45.0"`, `services: [audit, events]`). | Protected UI/Go: `/postings`, `/settlements`, `/supervisors`, `/distributions`, `/seasons`, `/unassigned`, `/mine`, `/agent` (`app.yaml:19-27`). Reads: `settlement-offset`, `seasons`, `quarter-figures` (`:55-58`). Events receive: `dragon-fruit`, `coop-finance` (`:50-53`). | `miniapps/coop-ledger/migrations/001_init.sql:12-106` (`002`, `003`): `postings`, `settlements`, `supervisors`, `distributions`, `distribution_lines`. Mọi bảng có `htx_code NOT NULL` + FK kép + `CHECK` (`checked_by_sub <> prepared_by_sub`, `:94`). | `ledger_test.go`, `figures_test.go`, `receive_test.go`, `store_test.go`, `store_pg_test.go`, `agent_test.go`, `pages_test.go`. | `accountant` / `manager` | **Độc lập với luồng chè pilot** (`WP16-01` G9): không nhận sự kiện `fresh_leaf_tickets` của `app_tea`. `app.yaml:85` tự ghi rõ: *"theo cách đặc tả đọc, chưa được xác nhận"*. |
| **4. `miniapps/coop-finance` (Mua chung & Vay nội bộ Go)** | `miniapps/coop-finance/app.yaml` (`v0.2.0`, `requires.core: ">=1.44.0"`). | `/pool`, `/contracts`, `/repayments`, `/purchases`, `/deliveries`, `/advances`, `/mine`, `/agent` (`app.yaml:19-27`). Reads: `loan-balance`, `disbursement`, `repayment`. | `miniapps/coop-finance/migrations/001_init.sql:9-94` (`002`–`004`): `pool_configs` (trần 5% `CHECK <= 500` bps), `loan_contracts`, `purchases`, `supplier_quotes`, `deliveries`, `repayments`. Có `htx_code` + FK kép. | `finance_test.go`, `gates_test.go`, `interest_test.go`, `loan_events_test.go`, `store_pg_test.go`, `store_pg_loans_test.go`. | `accountant` / `manager` | Không phải ERP doanh nghiệp; dành cho quỹ tín dụng nội bộ HTX (Nghị định 113/2024 theo cách hiểu đặc tả, chưa thẩm định pháp lý). |
| **5. `miniapps/custom-books` (Sổ tự tạo Python) & `farm-supply` (đóng băng)** | `custom-books/app.yaml` (`v0.3.0`), `farm-supply/app.yaml` (`v0.2.0`, đóng băng). | `custom-books`: `/`, `/books`, `/agent/actions/book-create`. | `custom-books/migrations/0001_init.sql` (sổ thu chi/họp/bàn giao tự định nghĩa). | `custom-books/tests/` (`test_books.py`, `test_designer.py`, `test_fields.py`, `test_gateway_guard.py`, `test_agent.py`). | `manager` / `officer` | `custom-books` phù hợp thay thế sổ ghi tay nhỏ trong pilot mà không overbuild ERP. |
| **6. `org-hrm` & `org-erp` (Thiết kế Core + Bản v0.1.0 ở Repo UI)** | **Trong Core:** chỉ có `docs/specs/2026-12-02-enterprise-hrm-erp-plugins-design.md` (`app_org_hrm`, `app_org_erp`). **Ở repo UI downstream:** `miniapps/org-hrm/app.yaml`, `miniapps/org-erp/app.yaml` (theo `WP01-01.md:110-117`, `ADR 0007:34`). | Theo `WP01-01.md:115-117`: `requires.core: ">=1.38.0"`, chưa qua validator `STRATEGY_CORE` (`1.45.0`); `Vitality` v4 đọc `app_org_hrm.employees` (`WP04-02.md:29`). | Theo `WP01-01.md:110`: `001_directory.sql` (`org-hrm`), `001_init.sql` (`org-erp`) nằm ở repo UI; chưa có trong `wt-spec-data-tea`. | Theo `WP01-01.md:60`: `go vet/test` cấu hình ở CI repo UI, chưa có trong Core. | `Architect` / `PO` | **Chưa tích hợp vào Core (Issue #196)**; chờ quyết định `WP14-02` dưới đây (`Build / Integrate / Defer`). |

---

## 2. Kiến trúc Phân lớp Hybrid 3 Tầng (`PF-33`)

Để không biến Core hoặc plugin thành "hệ thống kế toán/nhân sự pháp lý tự phong" và bảo toàn nguyên tắc cắm/rút an toàn (`U11`), mọi năng lực HRM/ERP phải tuân thủ 3 lớp rạch ròi:

```mermaid
flowchart TB
  L1["Lớp 1 · Tương tác (Interaction Layer)\nWeb Shell / Mobile 390px / Telegram A7 / Zalo / Staff Desktop (demo-only)"]
  L2["Lớp 2 · Vận hành Lõi (Core Operations Layer)\nTenant htx_profile_id/htx_code · Keycloak OIDC+OTP · audit.events SHA-256\ncore.outbox · Core Files+ClamAV · Sổ thu mua & quyết toán chè (app_tea)"]
  L3["Lớp 3 · Tuân thủ & Chuyên biệt Ngoài (Compliance & External Systems)\nKhai thuế TT133/TT71/TT200 · Hóa đơn điện tử · BHXH/TNCN chính thức\n(Chỉ tích hợp xuất/đối soát, KHÔNG tự tuyên bố tuân thủ)"]

  L1 -->|"Session / Step-up Auth / RBAC"| L2
  L2 -->|"CSV / JSON / Signed Export / Outbox ID-only"| L3
```

1. **Lớp 1 (Tương tác):** Không giữ logic tính lương, thuế, hoặc tồn kho. Chỉ thu thập biểu mẫu, hiển thị trạng thái, thực hiện re-auth/OTP.
2. **Lớp 2 (Vận hành Lõi & Plugin Pilot):** Quản lý dữ liệu chủ (`core.households`, `core.htx_memberships`), quy trình vận hành hằng ngày (thu mua búp, ứng vật tư, quyết toán xã viên `app_tea`, phân công việc cán bộ `platform.staff_tasks`, sổ ghi chép phụ `custom-books`). Toàn bộ ghi nhận tài chính đều `append-only` và đi qua `audit.events`.
3. **Lớp 3 (Tuân thủ Pháp lý Chuyên biệt):** Toàn bộ nghĩa vụ khai thuế GTGT/TNDN/TNCN, trích nộp BHXH/BHYT/BHTN, bảng lương nộp cơ quan bảo hiểm, báo cáo tài chính chuẩn chế độ kế toán Việt Nam và xuất hóa đơn điện tử thuộc phần mềm chuyên ngành bên ngoài. Core/plugin chỉ cung cấp **dữ liệu đầu vào có truy vết (`export.csv` / `tenant-export` / `outbox`)**.

---

## 3. Ma trận Quyết định `Build / Integrate / Defer` cho Phạm vi Pilot (`WP14-02`)

Cơ sở đánh giá: nhu cầu thực tế của HTX chè pilot (`DEC-02`: thu mua → cân → chế biến → lô/QR → quyết toán xã viên), TCO vận hành đội ngũ nhỏ (`WP24-01`), rủi ro pháp lý, và ranh giới Core/UI (`ADR 0007`).

| Capability | Phân nhóm | Quyết định (`WP14-02`) | Lý do kỹ thuật, TCO & Pháp lý | Hợp đồng API / Dữ liệu & Migration / Rollback |
|---|---|---|---|---|
| **Hồ sơ xã viên & Phân vai HTX** (`core.households`, `core.htx_memberships`) | Core Identity | **KEEP (Đã có ở Core)** | Là SSOT duy nhất cho xã viên và phân quyền 4 vai (`WP16-02` §1). Sau PO Mục 10 dùng `UNIQUE(htx_profile_id, phone)`. | Prisma Core (`schema.prisma:174-202,610-624`). Không cần plugin HRM để chạy pilot chè. |
| **Quyết toán Xã viên & Ứng vật tư Chè** (`app_tea`: `input_advances`, `settlement_periods`, `member_settlements`, `member_ledger_entries`) | Pilot Core Finance | **BUILD / HARDEN (Chỉ vá gap `WP13-02`)** | Đáp ứng 100% luồng tiền xã viên pilot; có `BigInt`, trigger `append-only`, VietQR. Không thay bằng `coop-ledger` trong pilot (`WP16-01` G9). | Route `/api/settlements/**`, `/api/ledger/**`, `/api/input-advances/**`. Sửa gap ở `WP13-02`. |
| **Giao việc cán bộ & Điểm danh tổng hợp** (`platform.staff_tasks`, `staff_roster`, `staff_attendance`) | Operations Sync | **KEEP (Phạm vi nhẹ, không PII)** | Đủ điều phối việc A8/CS cho cán bộ trong HTX mà không cần lưu HĐLĐ/lương. Giữ giới hạn: `staff-desktop` password grant **chỉ ở demo** (PO Mục 5). | `/api/staff-tasks/**`, `/api/internal/staff/{roster,attendance,tasks}`. Gỡ đồng bộ chỉ cần tắt tích hợp HTX, không đụng `app_tea`. |
| **Sổ ghi chép phụ trợ HTX** (`miniapps/custom-books`) | Lightweight Ops | **USE AS-IS (Optional Plugin)** | Cho phép trưởng HTX ghi thu chi vặt/biên bản họp/giao nhận đơn giản không cần code ERP phức tạp; hoàn toàn tách biệt schema, không đụng tiền xã viên. | Cài/gỡ qua `./dxos install` / `app_enablements`; xóa plugin không ảnh hưởng Core (`U11`). |
| **Danh bạ nhân sự & Chấm công/Phép cơ bản (`org-hrm` bản gọn — chỉ phần danh bạ & công, KHÔNG tính lương/thuế)** | Enterprise HRM | **DEFER (Ngoài pilot chè; nếu đưa vào Core ở Wave sau thì chỉ nhận phần `directory + attendance` qua Issue #196)** | Pilot HTX chè không cần quản lý hợp đồng thử việc/OT 200h ngay trong G3–G5; `org-hrm` trong Core mới là spec (`2026-12-02`), còn bản v0.1.0 đang nằm ở repo UI cần đưa về Core sạch (`ADR 0007` #2a). | Nếu phê duyệt sau pilot: tách schema `app_org_hrm`, mọi bảng `htx_code NOT NULL`, **bỏ hoặc khóa cờ** module tính BHXH/TNCN tự động cho tới khi có tích hợp đối tác kế toán. |
| **Bảng lương, Thuế TNCN lũy tiến 7 bậc, BHXH/BHYT/BHTN** (`org-hrm` Payroll / `PayrollCalculator.cs`) | Statutory Payroll | **DEFER + INTEGRATE EXTERNAL** | Rủi ro pháp lý cao khi luật/mức lương tối thiểu vùng/biểu thuế TNCN/tỷ lệ BHXH thay đổi; **tuyệt đối không tự tuyên bố tuân thủ pháp luật lao động/thuế**. | Xuất bảng công tổng hợp (`CSV`/`JSON` theo `htx_code`, ẩn số tài khoản/CCCD trừ người có quyền) cho phần mềm nhân sự/kế toán chuyên dụng. |
| **Mua sắm 3-Way Match, Ngân sách phòng ban, Kho giá vốn BQGQ, Tài sản cố định (`org-erp`)** | Enterprise ERP | **DEFER (Post-Pilot)** | Vượt quá nhu cầu HTX chè quy mô nhỏ ở pilot (`DEC-02`); tăng gấp đôi bề mặt bảo trì Go + migration + UI (`TCO`). | Đóng ngoại lệ `ADR 0007` #2a bằng quyết định **Defer** khỏi pilot; `WP04-03` (`Honest Vitality`) đã bỏ phụ thuộc giả vào `app_org_hrm` (`WP04-02.md:29`). |
| **Sổ cái tổng hợp & Vay nội bộ đa ngành (`coop-ledger`, `coop-finance`)** | Cooperative Finance | **DEFER khỏi Pilot Chè (Chờ ADR cầu nối & thẩm định Luật HTX 2023 / NĐ 113/2024)** | Trùng khái niệm sổ cái với `member_ledger_entries` của `app_tea` (`WP16-01` G9); chưa có cầu nối sự kiện từ `fresh_leaf_tickets` và chính manifest tự ghi *"chưa được xác nhận"* về mặt pháp lý (`coop-ledger/app.yaml:85`). | Cần ADR riêng nếu HTX mở rộng sang cho vay nội bộ/đa ngành sau pilot. |
| **Kế toán thuế (TT133 / TT71 / TT200) & Hóa đơn điện tử** | Statutory Accounting | **INTEGRATE EXTERNAL (Không bao giờ tự xây)** | Luật kế toán & chuẩn kết nối Tổng cục Thuế/e-Invoice đòi hỏi chứng nhận & cập nhật thông tư liên tục; tự xây sẽ tạo rủi ro pháp lý nghiêm trọng. | Xuất chứng từ chuẩn (`season.csv`, `leaf-tickets/export.csv`, hoặc adapter webhook từ `core.outbox` đã lọc PII). |

---

## 4. Hợp đồng An toàn Plugin, Nâng cấp & Rollback (`WP14-03` & `U11`)

Trước khi `WP14-03` được phép triển khai hoặc bật bất kỳ plugin HRM/ERP/tài chính nào sau khi PO chốt phạm vi:

1. **Cách ly Schema & Tenant:** Plugin chạy trong schema riêng (`app_<id>`), **tuyệt đối không** ghi trực tiếp vào `core.*` hoặc `app_tea.*`. Mọi bảng có `htx_code NOT NULL` và khóa ngoại kép `(id, htx_code)`.
2. **Đọc/Ghi qua Hợp đồng Core:** Đọc danh bạ hộ/thành viên chỉ qua Core Read API / Hasura với token người dùng; phát sự kiện sang `core.outbox` **chỉ chứa ID và phân loại (`Id-only`)**, không đẩy số tài khoản ngân hàng, CCCD hay lương vào `core.outbox` (`2026-12-02-enterprise-hrm-erp-plugins-design.md:127,223`).
3. **Cài đặt, Gỡ bỏ & Rollback (`QA-PF-10`, `QA-PF-33`, `U11`):**
   - Tắt hoặc gỡ plugin (`platform.app_enablements`) không làm lỗi các trang Core (`/manager/dashboard`, `/accountant/weighing`, `/accountant/settlements`).
   - Gỡ plugin mặc định giữ schema/dữ liệu ở trạng thái archived (không tự `DROP SCHEMA` nếu chưa qua cổng retention & `isHeld(scope)` của `WP22-03`).
   - Mọi migration plugin phải có kiểm thử nâng cấp từ phiên bản trước và kịch bản rollback không mất dữ liệu Core.
4. **Hành động Bắt buộc với `ADR 0007` #2a:** Nếu PO đồng ý ma trận **Defer** `org-hrm` và `org-erp` khỏi pilot, cập nhật trạng thái ngoại lệ #2a trong `ADR 0007` và đóng lộ trình mang mã Go từ repo UI sang Core trong kỳ pilot.
