<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->

# WP08-01 — Kiến trúc thông tin Action Hub theo vai trò & Đặc tả Wireframe 1440px / 390px (`PF-13`, `PF-24`, `PF-36`, `PF-37`)

**Trạng thái tài liệu:** Spec thiết kế Wave 6 (chỉ tài liệu, chưa sửa code runtime).  
**Phạm vi PF:** `PF-13` (Action Hub theo vai trò, ≤ 60 giây tìm top-3 việc gắn mục tiêu), `PF-24` (tách mục tiêu `goal` khỏi kết quả `outcome`, KPI dẫn dắt vs kết quả), `PF-36` (trung lập 0-plugin, tách riêng HPDI/Vitality), `PF-37` (desktop 1440px / mobile 390px, dark/light nhất quán, 6+ trạng thái biên, không tràn ngang).  
**Căn cứ kiểm chứng tại workspace:** Nhánh `feat/w5-spec-ux-workflow` (`wt-spec-ux-workflow`), đối chiếu cùng [01-Screen-Inventory.md](../uiux-v1.0/design/01-Screen-Inventory.md), [02-Screen-Specifications.md](../uiux-v1.0/design/02-Screen-Specifications.md), [03-Design-System.md](../uiux-v1.0/design/03-Design-System.md), [04-User-Flows.md](../uiux-v1.0/design/04-User-Flows.md), [WP04-02-honest-vitality-spec.md](../wave4/WP04-02-honest-vitality-spec.md) và [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md).

---

## 1. Kiểm kê hiện trạng Dashboard & Shell (`file:line`)

| Vai trò | File hiện hành | Hiện trạng & Điểm cần nâng cấp |
|---|---|---|
| `manager` | `apps/web/src/app/manager/dashboard/page.tsx:61-198`, `apps/web/src/components/features/board/DirectorBoardView.tsx:27-40` | Khi `!isTeaOrUnknown(enabledPacks)` trả về `CoreDashboard` (`:95-97`). Khi có `tea-core`, hiển thị `DirectorBoardView` (6 khối: `leaf`, `prices`, `payable`, `dry_stock`, `receivables`, `alerts`), `PendingJournals`, `HpdiMaturityCard`, `AppCards`. **Thiếu:** chưa có khối "Top 3 việc ưu tiên gắn mục tiêu" (`staff_tasks` + `agent_proposals` chờ duyệt) đặt trên đầu trước KPI; chưa tách rành mạch `goal` vs `outcome` và thiếu nhãn `DataProvenance`. |
| `accountant` | `apps/web/src/app/accountant/dashboard/page.tsx:21-62` | Dùng lại `DirectorBoardView` với `role="accountant"` (chỉ 3 khối tiền + `MONEY_ALERTS`: `SETTLEMENT_DRAFT`, `UNPAID_LINES`, `PRICE_NOT_PUBLISHED`, `ORDERS_OVERDUE` theo `domain/board/views.ts:72`). **Thiếu:** chưa có hàng đợi kiểm soát 2 người (`ticket.void`, `settlement.payout`, `ledger.adjust` chờ quản lý duyệt) và việc S4/S6/S7/S9/S10 từ `StaffTaskService`. |
| `officer` | `apps/web/src/app/officer/dashboard/page.tsx:34-170` | Có `WeatherHero` kèm 3 CTA nhanh (`Duyệt nhật ký`, `Xem ca bệnh`, `Tạo nhật ký`), lưới 4 `MetricCard` + `OverviewSparkline`, khối `Cần xử lý ngay` (`unsafe` PHI + `pendingDiseases`), bảng `Nông hộ` cuộn ngang nội bộ (`:157`). **Thiếu:** chưa hợp nhất việc từ `StaffTaskService` (`harvest.approve`, `disease.inspection`, `care.*`) và ghi chú lịch vào top-3 hành động ưu tiên. |
| `farmer` | `apps/web/src/app/farmer/dashboard/page.tsx:102-150`, `components/layout/BottomNav/BottomNav.tsx:23-44` | Có `WeatherHero`, `LeafPriceCard`, cảnh báo `activeWithdrawals`, phím tắt cẩm nang; `AppShell.tsx:127` gắn `BottomNav` 4 mục cho `farmer`. **Thiếu:** cần nhấn mạnh phân biệt `Tiền dự kiến (chưa chốt)` vs `Tiền đã chi trả`, trạng thái offline/pending nhật ký, và font tối thiểu `17px` (`--font-size-body-large`, `globals.css:200`). |
| Trung lập 0-plugin | `apps/web/src/components/features/core-dashboard/CoreDashboard.tsx:21-47` | Khi tổ chức chưa cài pack ngành (`!isTeaOrUnknown`), cả 4 vai đều rơi về `CoreDashboard`: lời chào, `AppCards`, `EmptyState` dẫn tới `/manager/app-store` (với manager), `NoticesAndWeather`. **Thiếu:** hiện tại 0-plugin chưa hiển thị hàng đợi `Việc của tôi` (`staff_tasks`), `HPDI-Mini`, `Quick Notes / Calendar`, hay `DX Journey`, khiến tổ chức 0-plugin trông gần như trống rỗng. |

---

## 2. Nguyên tắc Kiến trúc thông tin (IA) cho Action Hub

1. **Giữ nguyên Shell hiện hành (PO Wave 2 Quyết định 8 & Wave 3 Vòng 4/5):**
   - Trong Workspace v4: giữ System Bar, Launcher, Dock, Spotlight, Control Center; không khôi phục Sidebar/BottomNav cũ chỉ để pass test (`PO-answers-2026-12-03.md:130-152`).
   - Trong Core `AppShell` (`AppShell.tsx:45-132`): giữ `Sidebar` + `TopBar` cho desktop và `BottomNav` cho `farmer` mobile; mọi route giữ cấu trúc phân quyền tại `role-menus.ts:23-110` và server guard.
2. **Thứ tự ưu tiên thông tin trên mọi Role Home ("Action First, Score After"):**
   - **Tầng 1 — Action Queue (Top 3 việc/ngoại lệ gắn mục tiêu):** Đặt ngay trên đầu màn hình, giúp người dùng tìm đúng 3 việc ưu tiên trong **≤ 60 giây** mà không phải đọc hàng loạt biểu đồ trước. Mỗi mục bắt buộc có: `tiêu đề`, `mức ưu tiên / tác động`, `hạn (due_date)`, `người chịu trách nhiệm (owner / RACI)`, `nguồn (sourceRef -> drill-down)`, `mục tiêu liên kết (goal_key)`, và **1 CTA trực tiếp** (`Bắt đầu`, `Gửi nghiệm thu`, `Nghiệm thu`, hoặc `Xem hồ sơ`).
   - **Tầng 2 — KPI Dẫn dắt & Kết quả (4 thẻ KPI trọng tâm theo vai trò):** Phân tách rạch ròi **Leading** vs **Lagging** và **Mục tiêu (`goal`)** vs **Kết quả thực tế (`outcome`)**.
   - **Tầng 3 — Bối cảnh chuyên sâu / Đánh giá độc lập:** Với `manager`, khối `HPDI-Mini` và `Vitality` nằm ở khu vực riêng, **tách khỏi** khối hành động vận hành và **không** gộp với chỉ số chè hay điểm giả. Với tổ chức `0-plugin`, tầng này hiển thị công cụ Core (`Việc`, `Ghi chú & Lịch`, `Tri thức P.A.R.A.`, `HPDI-Mini`, `DX Journey`).
3. **Thừa hưởng RACI & `needs_acceptance` (PO Mục 6):**
   - Với các bước cần nghiệm thu (`needs_acceptance = true`, ví dụ S7 đối chiếu nháp trước chốt), vai trò `R` thấy nút `"Gửi nghiệm thu"` (`submit`), trong khi vai trò `A` (giải từ `core.step_owners`) thấy hàng đợi riêng `"Chờ tôi nghiệm thu"` với hành động `Nghiệm thu (Accept)` / `Từ chối (Reject)`.

---

## 3. IA chi tiết theo 4 vai trò

| Vai trò | Tầng 1: Top-3 Action Queue (≤ 60s) | Tầng 2: KPI Dẫn dắt (Leading) & Kết quả (Lagging) | Tầng 3: Bối cảnh / Drill-down | Quyền & Rào chắn bắt buộc |
|---|---|---|---|---|
| **Manager** (`/manager/dashboard`) | 1. Đề xuất chờ duyệt (`agent_proposals`: tiền 2 người `ticket.void`/`settlement.payout`/`ledger.adjust`, duyệt thu hoạch).<br>2. Việc chờ tôi nghiệm thu (`needs_acceptance = true` giải theo `core.step_owners`).<br>3. Ngoại lệ vận hành quá hạn / khiếu nại CSKH (`BoardAlert` + `staff_tasks`). | - **Leading:** Tỷ lệ giá thu mua công bố trước giờ cân (`PRICE_NOT_PUBLISHED`), tỷ lệ hồ sơ nhật ký chờ duyệt ≤ 48h, số việc quá hạn.<br>- **Lagging:** Tổng sản lượng thu mua kỳ, tổng phải trả xã viên (`MemberPayable`), công nợ quá hạn (`BoardReceivables`), `period_closed_on_time_rate` (chỉ hiển thị sau dual-run). | - `HPDI-Mini` tự đánh giá (`hpdi-mini@1.0.0`, luôn có nhãn cảnh báo).<br>- `Vitality` trung thực (`coverage X/5`, `no_data` nếu thiếu bằng chứng, theo `WP04-02`).<br>- `DX Journey` + `Apps đã bật`. | Không duyệt thay RACI ở bước cấm; không công bố điểm tổng khi thiếu bằng chứng (`insufficient_evidence`). |
| **Accountant** (`/accountant/dashboard`) | 1. Kỳ nháp chờ đối chiếu & gửi nghiệm thu (`S6`/`S7` `SETTLEMENT_DRAFT`).<br>2. Đề xuất tiền đang chờ quản lý duyệt (`pending_approval` từ `ticket.void`, `settlement.payout`, `ledger.adjust`) + dòng chưa chi trả quá hạn (`UNPAID_LINES`).<br>3. Chênh lệch / phiếu cân cần kiểm tra (`S4`/`S5`). | - **Leading:** Số phiếu cân trong ngày chưa lập kỳ, số đề nghị tiền đang chờ người thứ 2 duyệt, chênh lệch đối soát chưa giải trình.<br>- **Lagging:** Tổng tiền phải trả xã viên (`unpaid_lines_vnd + unsettled_leaf_vnd - unsettled_advances_vnd`), `settlement.close_to_paid_hours` (median/p90). | - Lối tắt nhanh: `Bàn cân`, `Phiếu cân`, `Quyết toán`, `Việc của tôi` (sau khi mở `WP05-02`). | Không tự chốt kỳ (`S8`) hoặc tự chi trả khi cờ kiểm soát 2 người bật; hiển thị rõ trạng thái `"Chờ quản lý xác nhận"`. |
| **Officer** (`/officer/dashboard`) | 1. Thửa có lịch hái trùng thời gian cách ly PHI (`unsafe` cycles).<br>2. Ca bệnh `PENDING` cần xác nhận thực địa.<br>3. Việc được giao hôm nay (`staff_tasks`: `disease.inspection`, `harvest.approve`, `care.*` + nhật ký chờ duyệt). | - **Leading:** Số thửa sắp thu hoạch 7 ngày tới, % thửa có nhật ký trong 7 ngày (`householdProgress`), tỷ lệ duyệt nhật ký ≤ 48h.<br>- **Lagging:** Số thửa đang cách ly / có ca bệnh xác nhận, tổng diện tích đang canh tác (`ha`). | - Bản đồ trạng thái vùng chè (`farm-zones`), danh sách nông hộ (bảng cuộn nội bộ), lịch thu hái 7 ngày. | Không duyệt thu hoạch khi thửa còn cách ly PHI; không thấy màn hình chốt tiền/chi trả. |
| **Farmer** (`/farmer/dashboard`) | 1. Cảnh báo thửa đang trong thời gian cách ly (`activeWithdrawals` + ngày an toàn).<br>2. Giá thu mua hôm nay (đơn vị `đồng/kg` theo phẩm cấp) & Lịch thu hái sắp tới.<br>3. Ghi nhật ký nhanh (hoặc báo bệnh kèm ảnh) + trạng thái đồng bộ offline/pending. | - **Leading:** Ngày an toàn còn lại của thửa đang cách ly, lịch hái dự kiến.<br>- **Lagging:** Tổng khối lượng đã cân trong kỳ, **Tiền dự kiến (chưa chốt)** tách riêng với **Tiền đã nhận** (từ phiếu quyết toán). | - Cẩm nang canh tác, Bản tin, Thông báo, Trợ giúp CSKH. | Chỉ thấy hồ sơ/sổ tiền cá nhân của hộ mình; **không bao giờ** hiển thị `Tiền dự kiến` như `Đã thanh toán`; offline pending ≠ đã duyệt. |

---

## 4. Hợp đồng KPI (Leading vs Lagging & Target vs Outcome)

Mỗi thẻ KPI trên Action Hub bắt buộc tuân thủ cấu trúc hợp đồng dữ liệu sau:

1. **Tách biệt Leading vs Lagging:** Gắn badge ngữ nghĩa (kèm text + icon, không chỉ dựa vào màu):
   - `Dẫn dắt (Leading)`: Chỉ báo sớm giúp hành động trước khi kỳ kết thúc (ví dụ: *Tỷ lệ nhật ký chờ duyệt quá 48h*, *Số dòng quyết toán chưa chi trả*, *Số thửa sắp hái còn cách ly*).
   - `Kết quả (Lagging)`: Chỉ báo đo sau khi sự kiện/kỳ đã đóng (ví dụ: *Sản lượng thu mua thực tế*, *Tỷ lệ chốt kỳ đúng hạn*, *Tổng chi trả đã đối soát*).
2. **Tách biệt Mục tiêu (`goal`) vs Kết quả thực tế (`outcome`):**
   - Thẻ KPI hiển thị `outcome` (`actual_value` + `unit`) làm số chính; nếu có chỉ tiêu từ `platform.strategy_plans` (`status = 'adopted'`), hiển thị dòng phụ tách biệt: `"Mục tiêu quý YYYY-Qn: <target> <unit> (chỉ tiêu tham chiếu)"`.
   - Tuyệt đối không tô xanh hay hiển thị tiến độ đạt mục tiêu khi `outcome === null` hoặc `dataStatus !== 'real'`.
3. **Bắt buộc truy xuất được 5 thuộc tính quyết định trên mọi thẻ KPI:**
   - `decisionVi`: Câu hỏi quyết định mà KPI trả lời (ví dụ: *"Hôm nay có bị tắc cân do chưa công bố giá hay không?"*).
   - `owner`: Vai trò / người chịu trách nhiệm chỉ số (từ `core.step_owners` hoặc `metric_owner`).
   - `sourceRef` & `drillDownHref`: Đường dẫn tới bản ghi gốc theo quyền.
   - `asOf`: Thời điểm cập nhật theo `Asia/Ho_Chi_Minh`.
   - `dataStatus`: `DataProvenance` (`'real' | 'synthetic' | 'insufficient_evidence'` từ `apps/web/src/domain/shared/data-provenance.ts:5`).

---

## 5. Trạng thái Trung lập `0-plugin` (`PF-36`)

Khi HTX mới khởi tạo hoặc chưa bật bất kỳ industry pack nào (`!isTeaOrUnknown(enabledPacks)` trong `CoreDashboard.tsx` & `manager/dashboard/page.tsx:95`):

1. **Không gọi truy vấn ngành chè:** Không query `fresh_leaf_tickets`, `parcels`, `journal_entries`, hay `DirectorBoard` ngành chè; không hiển thị bất kỳ thuật ngữ/đơn vị nào của chè, tôm, hay thanh long.
2. **Hiển thị Action Hub Lõi trung tính:**
   - **Tầng 1:** Top-3 việc trong `Việc của tôi` (`StaffTaskService`) + Quick Notes đang chờ triage.
   - **Tầng 2:** 3 khối công cụ lõi sẵn dùng ngay (`Quản lý công việc & Lịch`, `Kho tri thức P.A.R.A. / SOP`, `Thành viên & Phân quyền RACI`) + thẻ `HPDI-Mini` tự đánh giá (`hpdi-mini@1.0.0`) + thẻ `DX Journey` (bước hiện tại: Assessment / Chọn Quick Win).
   - **Tầng 3:** `AppCards` của các mini-app đã bật (nếu có) hoặc thẻ `Kho ứng dụng` (`/manager/app-store`, chỉ cho `manager`, **không tự cài**).
   - **Vitality trên 0-plugin:** Nếu tổ chức chưa có dữ liệu HRM/tài chính/vận hành thật, Vitality hiển thị `Chưa có dữ liệu` (`no_data`, `0/5 trụ cột`), **tuyệt đối không** chấm điểm `95/100` (theo `WP04-02-honest-vitality-spec.md:15-17`).

---

## 6. Wireframe chuẩn cho Desktop `1440px` & Mobile `390px` (`PF-37`)

### 6.1 Desktop `1440 × 900` (Manager / Accountant / Officer Action Hub)

```text
+----------------------------------------------------------------------------------+
| TOP BAR (64px) / SYSTEM BAR: [HTX Logo & Tên] [Tìm Ctrl/⌘+K] [Thông báo] [Vai trò] |
+------------+---------------------------------------------------------------------+
| SIDEBAR    |  GREETING + SCOPE: Chào buổi sáng, <Tên> · <Vai trò> · <Ngày VN>    |
| (264px     |  (nếu Demo: dải cảnh báo "Chế độ trình diễn — dữ liệu tổng hợp")    |
|  hoặc rail |---------------------------------------------------------------------|
|  thu gọn)  |  TẦNG 1: TOP 3 VIỆC CẦN CAN THIỆP HÔM NAY (<= 60s)                  |
|            |  +---------------------------------+ +----------------------------+ |
|  Vận hành  |  | [1] <Tiêu đề> · [Must/Tác động] | | Chờ tôi quyết định /       | |
|  Quản trị  |  |     Owner: <Tên/Vai> · Hạn: dd/mm| | Nghiệm thu (S7 / Tiền)     | |
|  Ứng dụng  |  |     Goal: <goal_key> · Nguồn -> | | [Bằng chứng] [Duyệt/Mở]    | |
|            |  |     [CTA hành động chính]       | |                            | |
|  [Collapse]|  +---------------------------------+ +----------------------------+ |
|            |---------------------------------------------------------------------|
|            |  TẦNG 2: 4 KPI THEO VAI TRÒ (Leading vs Lagging)                    |
|            |  +---------------+ +---------------+ +--------------+ +-----------+ |
|            |  | [Dẫn dắt]     | | [Dẫn dắt]     | | [Kết quả]    | | [Kết quả] | |
|            |  | Giá trị thực  | | Giá trị thực  | | Giá trị thực | | Giá trị   | |
|            |  | Mục tiêu: ... | | Mục tiêu: ... | | Mục tiêu: .. | | Nguồn/... | |
|            |  | real · as-of  | | real · as-of  | | real · as-of | | drill ->  | |
|            |  +---------------+ +---------------+ +--------------+ +-----------+ |
|            |---------------------------------------------------------------------|
|            |  TẦNG 3: BỐI CẢNH THEO VAI / 0-PLUGIN                               |
|            |  [Với Manager: HPDI-Mini (tự đánh giá) | Vitality (X/5) | DX Journey]|
|            |  [Với Officer/Accountant: Hồ sơ thực địa / Kỳ quyết toán | AppCards]|
+------------+---------------------------------------------------------------------+
```

### 6.2 Mobile `390 × 844` (Xã viên / Nhân viên hiện trường)

```text
+------------------------------------------+
| TOP BAR: [☰] [HTX · Vai trò]   [🔔] [👤] |  <- touch targets >= 44x44px
+------------------------------------------+
| Chào buổi sáng, <Tên>                    |  <- font body >= 16-17px cho Farmer
| [Cảnh báo cách ly / Việc khẩn nếu có]    |
|------------------------------------------|
| TẦNG 1: VIỆC / HÀNH ĐỘNG CHÍNH HÔM NAY   |
| +--------------------------------------+ |
| | [1] Việc / Lịch hái / Ghi nhật ký    | |
| |     Hạn · Chủ thể · Trạng thái       | |
| |     [ Nút hành động >= 44px chiều cao]| |
| +--------------------------------------+ |
|------------------------------------------|
| TẦNG 2: THÔNG TIN / KPI CÁ NHÂN          |
| +--------------------------------------+ |
| | Giá thu mua hôm nay (đồng/kg)        | |
| +--------------------------------------+ |
| | Tiền dự kiến (chưa chốt) != Đã trả   | |
| +--------------------------------------+ |
| | Trạng thái đồng bộ: Offline/Pending  | |
| +--------------------------------------+ |
|------------------------------------------|
| BOTTOM NAV (4 mục, mỗi ô >= 48px):       |
| [Hôm nay] [Sổ tiền/Việc] [Nhật ký] [Thêm]|  <- padding-bottom chừa Dock/Nav
+------------------------------------------+
```

### 6.3 Ràng buộc Token Dark/Light, Responsive & Accessibility

1. **Nhất quán Light/Dark Tokens (`apps/web/src/styles/globals.css:59-320` & `03-Design-System.md:9-20`):**
   - Light Emerald (`:root`): `--background: #f5f7f3`, `--foreground: #19231e`, `--card: #ffffff`, `--primary: #176c4b`, `--border: #dde6e0`.
   - Dark Emerald (`@media (prefers-color-scheme: dark)` & `:root[data-theme="dark"]`): `--background: #0b1712`, `--foreground: #e3ece6`, `--card: #112219`, `--primary: #4cc38a`, `--border: #2a4034`.
   - Mọi thẻ/badge trạng thái bắt buộc dùng semantic variables (`--color-success*`, `--color-warning*`, `--color-danger*`, `--color-info*`) để chuyển theme tự động không bị chữ chìm hoặc nền trắng chói ở Dark mode.
2. **Không tràn ngang & không che khuất (`PO-decision-2026-12-04.md` Nguyên tắc 2 & `PO-answers-2026-12-03.md:161-162`):**
   - Cả `1440px` và `390px` phải đạt `document.documentElement.scrollWidth <= window.innerWidth` (không horizontal overflow cấp trang; bảng nhiều cột cuộn ngang bên trong container `overflow-x: auto` với `tabIndex={0}` như `officer/dashboard/page.tsx:157`).
   - Vùng nội dung chính phải có `padding-bottom` đủ lớn trên mobile khi có `BottomNav` / Dock để không che nút hành động chính (bài học `tea-a3` trong `PO-answers-2026-12-03.md:162`).
   - Mọi nút bấm, link hàng động chính và nút đóng modal (`Modal.module.css`) đạt kích thước chạm tối thiểu **44 × 44 px**.
   - Độ tương phản đạt chuẩn AA (≥ 4.5:1 chữ thường, ≥ 3:1 chữ lớn/viền tương tác) và luôn kèm nhãn chữ/icon (không dùng màu sắc làm tín hiệu duy nhất).

---

## 7. Ma trận 6+ Trạng thái bắt buộc trên Action Hub

| Trạng thái | Điều kiện kích hoạt | Hiển thị bắt buộc trên UI | Hành vi bị chặn |
|---|---|---|---|
| **Empty / `no_data`** | Không có bản ghi nguồn hoặc `measuredPillars === 0` | Hiện `EmptyState` mô tả rõ `"Chưa có dữ liệu"` + CTA tạo dữ liệu đầu vào (nếu có quyền). **Không bao giờ** hiển thị `0` giả hoặc `95/100`. | Không cho chốt quyết định dựa trên số mặc định. |
| **Loading** | Đang fetch/stream dữ liệu từ server | Skeleton giữ nguyên chiều cao card (tránh CLS), `role="status"` `"Đang tải..."`. | Vô hiệu hóa các nút hành động phụ thuộc dữ liệu đang tải. |
| **Error** | API / DB query lỗi hoặc timeout | Khung lỗi có `role="alert"`, thông điệp tiếng Việt dễ hiểu + nút `"Thử lại"` (`StaffTaskPanel.tsx:142-146`), không lộ stack trace. **Cấm** ẩn im lặng cả panel như lỗi cũ của `Vitality` (`WP04-01.md` F8). | Không ghi trạng thái thành công; giữ nguyên tính cô lập theo từng khối (`DirectorBoard` block-level fallback). |
| **Permission / Disabled** | Thiếu vai trò server hoặc chưa bật app/tính năng | Thông báo rõ lý do thiếu quyền/chưa bật + liên hệ chủ HTX; không rò rỉ dữ liệu bản ghi qua tooltip/DOM ẩn. | Ẩn hoặc khóa hành động kèm giải thích; backend vẫn kiểm tra quyền độc lập. |
| **Stale** | Dữ liệu cũ quá ngưỡng (`asOf` vượt ngưỡng, hoặc evidence HPDI > 90 ngày `HPDI_EVIDENCE_STALE_DAYS`), hoặc xung đột version `409` | Badge `"Dữ liệu cũ · cập nhật lúc <asOf>"` + nút `"Làm mới / Đối soát"`. Với `409`, tự reload danh sách và báo `"Vừa được cập nhật ở nơi khác"` (`StaffTaskPanel.tsx:18,88-92`). | Chặn phê duyệt tự động / công bố điểm chính thức / chốt tiền trên dữ liệu stale. |
| **Offline / Pending** | Mất mạng hoặc bản ghi đang chờ đồng bộ (`local queue` / `proposed`) | Badge `"Chờ đồng bộ (Offline)"` hoặc `"Chờ duyệt"`; tách biệt rõ với `"Đã duyệt / Đã ghi nhận trên máy chủ"`. | Tuyệt đối không phát thông báo `"Thành công"` trước khi có server receipt. |
| **Synthetic / Demo** | `dataStatus === 'synthetic'` hoặc `DXOS_WORKSPACE_DEMO` bật (chỉ môi trường demo) | Dải cảnh báo `"Chế độ trình diễn"` + nhãn `"Dữ liệu tổng hợp (mô phỏng)"` (`DATA_PROVENANCE_LABELS_VI.synthetic`). | Bị chặn hoàn toàn trên production (`PO-answers-2026-12-03.md:17`). |

---

## 8. Tiêu chí nghiệm thu kiểm thử giao diện & Tác vụ ≤ 60 giây (`PF-13`, `U08`, `U13`)

1. **Bài test đo thời gian với Key User (không hướng dẫn):**
   - Người dùng vai trò `manager` mở `/manager/dashboard` và xác định **đúng Top 3 việc ưu tiên gắn mục tiêu** trong thời gian **≤ 60 giây** (tỷ lệ mở nhầm trang ≤ 1 lần).
   - Người dùng phân biệt được **Mục tiêu (`goal`)** với **Kết quả thực tế (`outcome`)**, **Phê duyệt (`approval`)** với **Thực thi (`execution`)**, và **Dữ liệu thật (`real`)** với **Mô phỏng (`synthetic`) / Chưa đủ bằng chứng (`insufficient_evidence`)**.
2. **Kiểm tra ma trận Viewport & Theme (`WP08-02` / `WP08-03`):**
   - Chạy kiểm thử tự động và kiểm tra bằng mắt trên **Desktop `1440 × 900`** và **Mobile `390 × 844`**, ở cả **Light mode** và **Dark mode** (`data-theme="light"` và `data-theme="dark"`).
   - `0` lỗi tràn ngang cấp trang, `0` chữ chồng lấn, nút đóng/hành động chính `>= 44 px`, `0` gọi query chè khi tenant là `0-plugin`.
