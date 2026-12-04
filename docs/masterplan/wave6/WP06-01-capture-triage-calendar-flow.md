<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->

# WP06-01 — Luồng làm việc cá nhân `Capture -> Triage -> Staff Task -> Calendar -> Done` & Quick Notes theo quyền (`PF-20`, `PF-22`)

**Trạng thái tài liệu:** Spec thiết kế Wave 6 (chỉ tài liệu, chưa sửa code runtime).  
**Phạm vi PF:** `PF-20` (capture, triage MoSCoW/waiting, nâng cấp thành việc không trùng), `PF-22` (cam kết lịch, xung đột thời gian, đồng bộ/bảo mật ghi chú cá nhân).  
**Căn cứ kiểm chứng tại workspace:** Nhánh `feat/w5-spec-ux-workflow` (`wt-spec-ux-workflow`), đối chiếu cùng [WP05-01.md](../wave2/WP05-01.md), [PO-answers-2026-12-03.md](../wave3/PO-answers-2026-12-03.md) (Câu trả lời 3), [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md) (Mục 6, Nguyên tắc 9), [01-Screen-Inventory.md](../uiux-v1.0/design/01-Screen-Inventory.md) và [04-User-Flows.md](../uiux-v1.0/design/04-User-Flows.md).

---

## 1. Kiểm kê hiện trạng tại Core (`file:line`)

| Thành phần | Hiện trạng kiểm chứng | Khoảng trống so với `PF-20` / `PF-22` |
|---|---|---|
| Công việc nhân sự (`StaffTaskService`) | `apps/web/src/application/agent/staff/StaffTaskService.ts:33-101`, `apps/web/src/infrastructure/db/agent/PostgresStaffTaskRepository.ts:54-180`, `platform/postgres/init/08-agent.sql:432-472`. Chỉ có tạo việc qua đề xuất `staff.task.create` (`staff-task-create.action.ts:50-114`) với `proposal_id uuid NOT NULL UNIQUE`. Trạng thái hiện có `open`, `in_progress`, `done`; `GET /api/staff-tasks` (`app/api/staff-tasks/route.ts:10-28`) hiện chặn theo `requireCareStaff` (`manager | officer`). | Chưa có độ ưu tiên `MoSCoW` hay trạng thái chờ (`waiting_*`); chưa hỗ trợ tạo/chuyển đổi trực tiếp từ Quick Note qua đường idempotent; `accountant` chưa được xem/nhận việc (cần mở theo thiết kế `WP05-01` D4). |
| Giao diện Việc của tôi (`StaffTaskPanel`) | `apps/web/src/components/features/staff-tasks/StaffTaskPanel.tsx:35-190`, `task-format.ts:6-28`, `app/manager/tasks/page.tsx:11-23`, `app/officer/tasks/page.tsx`. Hỗ trợ lọc `mine | all`, `active | done`, nút `Bắt đầu`, `Xong`, `Giao lại`. | Chưa có khung lọc ưu tiên `Must/Should/Could/Wont`, nhóm `Chờ (Waiting)`, liên kết SOP hiện hành, hay nút đẩy sang slot trên Lịch. |
| Lịch hiện có (`HarvestCalendar`) | `apps/web/src/components/features/schedule/HarvestCalendar.tsx:26-120`, `calendar-model.ts:7-86`, `app/api/schedule/harvest/route.ts:20-47`, `app/api/schedule/unscheduled/route.ts`, các trang `/manager/schedule`, `/officer/schedule`, `/farmer/schedule`. `SpanKind` gồm `'quarantine' | 'blocked' | 'ready' | 'harvested'` (`calendar-model.ts:7`), đọc lịch theo tháng/tuần local và kiểm tra ngày an toàn PHI. | Lịch hiện tại chuyên biệt cho chu kỳ thu hái chè (`tea-core`, khai báo `TEA` trong `role-menus.ts:26,54,73`); chưa hiển thị lớp thời gian cam kết của `staff_tasks` (`time-block`) cho tổ chức 0-plugin hoặc vai trò `accountant`. |
| Lưu trữ trình duyệt hiện tại (`localStorage`) | Kết quả grep toàn bộ `apps/web/src` cho thấy hiện chỉ dùng `localStorage` cho 2 khóa giao diện: `opentea-theme` (`components/ui/ThemeToggle/theme.ts:10-26`) và `opentea-menu-collapsed` (`components/layout/AppShell/AppShell.tsx:29,59-73`). Workspace v4 có ứng dụng tiện ích `notes` local (`01-Screen-Inventory.md:140`). | Chưa có kho lưu Quick Notes an toàn đa thiết bị hoặc có khóa phân tách theo tài khoản/HTX/vai trò. |
| Chuẩn xóa dữ liệu nhạy cảm khi đăng xuất | `Status-LIVE-EXPERIMENTAL-ROADMAP.md:21` ghi nhận `reauth-draft.ts` (`clearAllMoneyDrafts()`) xóa bản nháp tiền trong `sessionStorage` khi đăng xuất (`PO-decision-2026-12-04.md:109`). | Quick Notes cần tuân thủ tuyệt đối **PO Wave 3 Câu trả lời 3** (`PO-answers-2026-12-03.md:27-33,86`) để không rò rỉ dữ liệu nhạy cảm trên cùng trình duyệt. |

---

## 2. Nguyên tắc bất biến: ZERO hệ thống Task thứ hai

1. **Một động cơ công việc duy nhất (`StaffTaskService`):** Toàn bộ bước thực thi từ `staff_task -> calendar -> done` phải tái sử dụng `StaffTaskService` và bảng `platform.staff_tasks` (`08-agent.sql:432-453`). **Cấm** tạo bảng `personal_tasks`, `calendar_todos`, hay service chuyển trạng thái thứ hai.
2. **Tái sử dụng vỏ Workspace & Calendar sẵn có:**
   - Giao diện lịch tái sử dụng route `/[role]/schedule` (hoặc view `S16 calendar` gắn với `S14 work` và `S15 notes` trong `01-Screen-Inventory.md` / `02-Screen-Specifications.md:101-103`) thông qua adapter hiển thị hợp nhất: tổ chức bật `tea-core` thấy cả lớp `HarvestCalendar` (lứa hái/cách ly) và lớp `TaskTimeBlocks`; tổ chức 0-plugin chỉ thấy `TaskTimeBlocks` + mốc hạn theo quyền.
3. **Phân biệt `needs_acceptance` & `core.step_owners` (PO Mục 6):**
   - Việc chuyển từ Note mang `step_code` thuộc RACI cố định (`WP05-01.md`) kế thừa `needs_acceptance` và cơ chế nghiệm thu `submit -> accept/reject` bởi Accountable (`A`) giải từ `core.step_owners`. Việc cá nhân tự tạo không thuộc bước RACI mặc định `needs_acceptance = false`.

---

## 3. Thiết kế luồng chuẩn `Capture -> Triage -> Staff Task -> Calendar -> Done`

### 3.1 Sơ đồ tuần tự tổng thể

```mermaid
sequenceDiagram
  autonumber
  actor U as Người dùng (Manager/Officer/Accountant)
  participant N as Quick Notes (Scoped API / Isolated Local)
  participant T as Triage & Dedupe Gate
  participant S as StaffTaskService (platform.staff_tasks)
  participant C as Calendar Adapter (/[role]/schedule)
  participant D as SOP / Evidence / Audit

  U->>N: 1. Capture ghi chú nhanh (tiêu đề/nội dung, gắn nhãn)
  N-->>U: Lưu noteId scoped theo (userId, htxCode, role)
  U->>T: 2. Triage: chọn MoSCoW (Must/Should/Could/Wont) hoặc Waiting + due_date + R/A + criteria
  U->>T: Bấm "Chuyển thành việc" (mang Idempotency-Key + source_id = note:<noteId>)
  T->>S: 3. Tạo hoặc trả về task hiện hữu (idempotent, không nhân đôi)
  S-->>N: Đánh dấu note.linked_task_id = task.id (không tự xóa lịch sử note)
  U->>C: 4. Kéo/chọn khung giờ cam kết (scheduled_start_at..end_at, UTC+7)
  C->>C: Kiểm tra xung đột lịch (trùng slot hoặc trùng ngày cách ly HarvestCalendar nếu liên quan thửa)
  C-->>S: Cập nhật lịch cam kết của task (audit trail giữ nguyên)
  U->>S: 5. Start (open -> in_progress) -> Thực thi theo SOP (WP07-02)
  U->>S: Nhập bằng chứng / outcome_vi -> Done (hoặc Submit -> A Accept nếu needs_acceptance=true)
  S->>D: Ghi receipt + audit.record_event + cập nhật trạng thái hoàn thành
```

### 3.2 Đặc tả chi tiết 5 giai đoạn

#### Giai đoạn 1 — `Capture` (Ghi chú nhanh)
- **Mục tiêu:** Ghi lại việc phát sinh trong ≤ 10 giây trên cả Desktop (`1440px`) và Mobile (`390px`), không ép điền đủ 5 RÕ ngay lúc ghi.
- **Thuộc tính tối thiểu của Quick Note:**
  - `id` (UUID), `htx_code`, `owner_user_id`, `owner_role` (phạm vi vai trò đang thao tác).
  - `content` (tối đa 1000 ký tự, văn bản thuần), `tags` (`tối đa 5 nhãn`), `triage_state`: `'inbox' | 'triaged' | 'waiting' | 'converted' | 'archived'`.
  - `linked_task_id` (UUID nullable — trỏ tới `platform.staff_tasks.id` khi đã chuyển).
  - `provenance`: `DataProvenance` (`'real' | 'synthetic' | 'insufficient_evidence'` theo `apps/web/src/domain/shared/data-provenance.ts:5`).

#### Giai đoạn 2 — `Triage` (Phân loại ưu tiên & Trạng thái chờ)
- **Ưu tiên MoSCoW (bắt buộc khi triage sang việc):**
  - `must` (Bắt buộc hôm nay / chặn vận hành)
  - `should` (Quan trọng trong tuần)
  - `could` (Nên làm nếu còn thời gian)
  - `wont` (Hoãn lại / không làm trong chu kỳ này)
- **Trạng thái chờ (`waiting`) — tách biệt rõ với `in_progress`:**
  - `waiting_external`: Chờ phản hồi từ khách hàng / đối tác / ngân hàng bên ngoài.
  - `waiting_acceptance`: Đã `submit` và đang chờ `A` nghiệm thu (`needs_acceptance = true` và `submitted_at IS NOT NULL`, khớp `WP05-01.md` mục C — không thêm giá trị vào `CHECK status` của `platform.staff_tasks`).
  - `blocked`: Bị chặn bởi điều kiện nghiệp vụ (ví dụ: nương còn trong thời gian cách ly PHI `quarantine` trên `calendar-model.ts:7`).
- **Ngăn tạo việc mù:** Khi chuyển note từ `inbox` -> `staff_task`, người dùng phải xác nhận ít nhất: `title_vi` (1–120 ký tự), `priority` (`must|should|could|wont`), `due_date` (`YYYY-MM-DD`), `assignee_ref` (được kiểm qua `StaffAssigneeDirectory` theo vai trò hợp lệ), và `acceptance_criteria_vi` (chuẩn hoàn thành).

#### Giai đoạn 3 — `Staff Task` (Chuyển đổi Idempotent sang `StaffTaskService`)
- **Cơ chế tạo idempotent:**
  - Gửi kèm `source = { kind: 'workspace.note', source_id: 'note:<noteId>' }` (hoặc qua đường tạo việc thống nhất mở rộng từ `staff-task-create.action.ts` / `StaffTaskService`).
  - Ràng buộc duy nhất theo `(htx_code, source_kind, source_id)` khi `source_id IS NOT NULL` (hoặc tra trước theo `note.linked_task_id` + `Idempotency-Key`): nếu mạng lag hoặc người dùng bấm đúp khi convert, **server trả lại `task` đã tạo (`200`) và gắn lại `linked_task_id`**, tuyệt đối không tạo task thứ hai.
- **Giữ lại bối cảnh nguồn:** Note gốc chuyển sang `triage_state = 'converted'`, vẫn giữ liên kết 2 chiều tới `task.id` để người dùng truy ngược được lý do ban đầu.

#### Giai đoạn 4 — `Calendar` (Cam kết thời gian trên Lịch hiện có)
- **Khảo sát & Chọn tích hợp thay vì xây mới:**
  - Hệ thống hiện đã có `/[role]/schedule` và `HarvestCalendar` (`apps/web/src/components/features/schedule/HarvestCalendar.tsx`) với lưới tuần/tháng tại `calendar-model.ts:56-86` (`weeksOf`, `weekBars`) theo giờ địa phương.
  - **Quyết định thiết kế:** Không tích hợp lịch ngoài (Google/Outlook Calendar) trong giai đoạn pilot vì làm tăng bề mặt rò rỉ dữ liệu & OAuth bên thứ 3; **tái sử dụng** module lịch nội bộ `/[role]/schedule` qua `CalendarAdapter` đọc 2 nguồn:
    1. `GET /api/staff-tasks?scope=mine&status=open,in_progress` (các việc có `due_date` và/hoặc khung giờ cam kết `scheduled_start_at`..`scheduled_end_at`).
    2. `GET /api/schedule/harvest` (chỉ gọi khi HTX có pack `tea-core`, giữ 0-plugin sạch hoàn toàn).
- **Quy tắc kiểm tra xung đột (`Conflict Check`) & Múi giờ:**
  - Múi giờ hiển thị và tính ranh giới ngày thống nhất là `Asia/Ho_Chi_Minh` (`UTC+7`, khắc phục phụ thuộc giờ trình duyệt của `new Date()` trong `HarvestCalendar.tsx:83-85` và `StaffTaskPanel.tsx:24-27`).
  - Khi gán khung giờ `scheduled_start_at .. scheduled_end_at`:
    - Cảnh báo **trùng slot** nếu `assignee_ref` đã có `staff_task` khác giao thời gian (cho phép xác nhận đè có chủ đích hoặc chọn slot trống khác).
    - Cảnh báo **xung đột nghiệp vụ** nếu task gắn `parcel_id` và ngày cam kết rơi vào khoảng `quarantine` của thửa đó (`blocked` trong `calendar-model.ts:49`).
  - Nếu người dùng từ chối cấp quyền/đồng bộ lịch mở rộng (khi có adapter ngoài sau này), luồng `staff_task` vẫn hoạt động bình thường dựa trên `due_date`.

#### Giai đoạn 5 — `Done` (Hoàn thành có bằng chứng & Liên kết SOP)
- Chuyển trạng thái qua `POST /api/staff-tasks/[id]/start` (`open -> in_progress`) và `done` hoặc `submit` -> `accept` (khi `needs_acceptance = true`).
- Task hỗ trợ trường tham chiếu `sop_doc_id` / `sop_version` (trỏ vào con trỏ SOP hiệu lực của WP07-02 theo quyền đọc của vai trò) để người thực hiện mở đúng bản hướng dẫn hiện hành ngay trong chi tiết task.
- Khi đóng (`closed_reason = 'done'`), hiển thị **biên nhận hoàn thành (completion receipt)** gồm: `task_id`, người thực hiện, thời điểm `done_at`, `outcome_vi`, và liên kết lịch sử audit (không xóa lịch sử khi đổi người nhận hoặc đổi phiên bản).

---

## 4. Quy tắc bảo mật & đồng bộ Quick Notes (PO Wave 3 Câu trả lời 3)

Căn cứ quyết định bắt buộc tại [PO-answers-2026-12-03.md](../wave3/PO-answers-2026-12-03.md) (Câu hỏi 3 & §2 W3-21):

1. **Cấm tuyệt đối lưu dữ liệu vận hành nhạy cảm ở `localStorage` không khóa:**
   - Mọi thông tin nhạy cảm (PII hộ dân, SĐT, số tài khoản ngân hàng, số tiền quyết toán, chứng từ Mật/Confidential) **không bao giờ** được lưu vào `localStorage` dù có khóa hay không. Nháp giao dịch tiền bắt buộc dùng cơ chế bộ nhớ phiên và phải bị xóa sạch bởi `clearAllMoneyDrafts()` khi đăng xuất (`Status-LIVE-EXPERIMENTAL-ROADMAP.md:21`).
2. **Đồng bộ server-side là nguồn chính cho Quick Notes đa thiết bị (`PF-22`):**
   - Quick Notes cá nhân được lưu tại bảng `platform.user_quick_notes` (hoặc tương đương ở Core DB) có ràng buộc cột `(htx_code, user_id, role)` và kiểm tra tenant/user ở mọi endpoint API (`GET/POST/PATCH/DELETE /api/workspace/notes`). Reload trang hoặc đổi giữa Desktop và Mobile giữ nguyên ghi chú của đúng `(userId, htxCode, role)`.
3. **Cache/Draft giao diện trình duyệt phải khóa theo `userId + htxCode + role`:**
   - Nếu có bộ đệm cục bộ (chỉ dùng cho tùy chỉnh giao diện hoặc bản nháp text chưa gửi lúc mất mạng), khóa lưu trữ **bắt buộc** tính từ hash hoặc tiền tố chứa đầy đủ `userId`, `htxCode`, và `role` (ví dụ: `dxos:notes-draft:v1:<sha256(userId|htxCode|role)>`, không dùng tên hiển thị và không bao giờ dùng khóa trần như `opentea-notes`).
4. **Quy tắc khi đăng xuất / đổi vai trò / đổi tài khoản:**
   - Thu hồi phiên đăng nhập ngay lập tức.
   - Xóa toàn bộ dữ liệu Demo và bản nháp nhạy cảm trên trình duyệt.
   - Giữ lại ghi chú cá nhân ở server cho đúng chủ thể `(userId, htxCode, role)` khi người đó đăng nhập lại; **đảm bảo tài khoản khác đăng nhập trên cùng trình duyệt/máy tính không bao giờ đọc được ghi chú của người dùng trước** (bắt buộc có test Playwright kiểm chứng 2 tài khoản trên cùng browser profile theo PO W3-21).
5. **Trạng thái Offline / Error trung thực:**
   - Khi thiết bị mất mạng (`offline`), chỉ giữ bản ghi nháp ở hàng đợi cục bộ đã khóa đúng `(userId, htxCode, role)` với nhãn rõ `"Chưa đồng bộ — đang chờ mạng"`, tuyệt đối **không** báo đã chuyển thành `staff_task` cho tới khi nhận được response thành công từ server.

---

## 5. Rủi ro & Biện pháp kiểm soát

| Rủi ro | Tác động | Kiểm soát thiết kế |
|---|---|---|
| Tạo task trùng khi người dùng bấm convert note nhiều lần lúc mạng chậm | Rác danh sách việc, sai số KPI | Khóa idempotent `source_id = note:<noteId>` ở backend + disable nút trong lúc request đang chạy (`busy` state như `StaffTaskPanel.tsx:41`). |
| Người dùng gõ nhầm SĐT/PII hộ dân vào Quick Notes rồi đồng bộ lên cache trình duyệt | Lộ PII trên máy dùng chung | Cảnh báo tại input không nhập PII/số tài khoản; không lưu cache text đã đồng bộ xuống `localStorage`; dữ liệu lưu server theo `userId+htxCode+role`. |
| Múi giờ trình duyệt khác `UTC+7` làm lệch `due_date` trên lịch | Nhầm ngày cam kết thu hái / thanh toán | Chuẩn hóa mọi tính toán ngày sang `Asia/Ho_Chi_Minh` (`UTC+7`) trước khi gửi/vẽ lên `CalendarAdapter`. |

## 6. Tiêu chí nghiệm thu tiếp nối (cho WP06-02 & WP06-03)

1. Reload trang hoặc mở trên 2 thiết bị (Desktop + Mobile) cùng tài khoản `(userId, htxCode, role)` thấy cùng danh sách Quick Notes; đổi sang tài khoản khác trên cùng trình duyệt không thấy note của tài khoản trước.
2. Thử nghiệm retry / double-click khi chuyển `note -> staff_task` tạo đúng 1 bản ghi trong `platform.staff_tasks` qua `StaffTaskService`, không tồn tại bảng/API task thứ hai.
3. Gán khung giờ trên `/[role]/schedule` phát hiện được xung đột slot và xung đột ngày cách ly (`quarantine` nếu có `tea-core`).
4. Ở trạng thái offline/error, UI hiển thị rõ trạng thái chờ/lỗi và cho phép thử lại an toàn; không lưu dữ liệu nhạy cảm ở `localStorage` không khóa.
