<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->

# WP09-01 — Audit hệ thống Care, Ticket, Staff-Task & Thiết kế Vòng đời Thống nhất (`PF-25`, `PF-30`, `PF-31`)

**Trạng thái tài liệu:** Spec thiết kế Wave 5 (chỉ tài liệu, chưa sửa code runtime).  
**Phạm vi PF:** `PF-25` (vòng đời CSKH & SLA), `PF-30` (quyền/chuyển giao/đóng có bằng chứng), `PF-31` (opt-out, Zalo gated, chống trùng `source_id`, CSAT trung thực).  
**Căn cứ kiểm chứng tại workspace:** Nhánh `feat/w5-spec-ux-workflow` (`wt-spec-ux-workflow`), đối chiếu cùng [WP12-01.md](../wave0/WP12-01.md), [WP05-01.md](../wave2/WP05-01.md), [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md) (Nguyên tắc 9, Mục 6) và [01-Screen-Inventory.md](../uiux-v1.0/design/01-Screen-Inventory.md).

---

## 1. Kết quả Audit hiện trạng trong Core (`file:line`)

### 1.1 Không tồn tại hệ thống `support_ticket` riêng — hiện chỉ có `chat_sessions` + `staff_tasks`

Qua kiểm tra toàn bộ schema Prisma (`apps/web/prisma/schema.prisma`) và SQL khởi tạo agent/care (`platform/postgres/init/08-agent.sql`):

- **Không có** bảng `support_tickets` hay `care_tickets` hoặc service `TicketService`. Model `FreshLeafTicket` (`apps/web/prisma/schema.prisma:675-712`) là **phiếu cân búp chè tươi**, không phải ticket CSKH.
- Hiện trạng luồng CSKH được chia làm **2 lớp có sẵn**:
  1. **Lớp hội thoại khách hàng (`platform.chat_sessions`, `platform.chat_messages`, `platform.care_requests`)**: xử lý phiên hỏi đáp AI (A13) và bàn giao cho cán bộ/quản lý tiếp nhận.
  2. **Lớp công việc nhân sự (`platform.staff_tasks` qua `StaffTaskService`)**: tiếp nhận đầu việc phát sinh từ khiếu nại (`care.complaint`) hoặc phiên chờ chưa phản hồi (`care.handoff`).

### 1.2 Bảng kiểm kê thành phần Care / Conversation / Workflow / Task

| Thành phần | Vị trí xác minh (`file:line`) | Cơ chế hiện hành & giới hạn phát hiện |
|---|---|---|
| Bảng `platform.chat_sessions` | `platform/postgres/init/08-agent.sql:317-427` | `workflow_kind IN ('intake','sales','cs','general')`; `status IN ('open','handed_off','closed')`; `care_opt_out boolean NOT NULL DEFAULT false` (`:422`); `handoff_reason` 7 giá trị (`complaint`, `health`, `needs_human`, `timeout`, `guard_refused`, `send_failed`, `staff_takeover`, `:427`). Index `chat_sessions_one_live_care` (`:380-382`) đảm bảo mỗi `(htx_code, channel, external_user_id, workflow_kind)` chỉ có tối đa 1 phiên `sales`/`cs` đang `open`/`handed_off`. |
| Bảng `platform.care_requests` | `platform/postgres/init/08-agent.sql:391-407` | Hàng đợi cho agent A13 (`status IN ('pending','claimed','done','failed','expired')`, `attempts`, `text <= 1000`). |
| Tiếp nhận đầu vào & Opt-out (`CareEntry`) | `apps/web/src/application/care/CareEntry.ts:10-83` | Hỗ trợ deep link Telegram `/start shop_<HTX>` (`CARE_START_RE`, `:10`) và Zalo `mua <HTX>` (`CARE_ZALO_RE`, `:11`). Lệnh dừng `OPT_OUT_WORD` (`:28`): `/dung` trên Telegram, `dừng` trên Zalo. Khi dừng, gọi `optOutCustomer` (`:75`) đóng phiên đang mở và đặt `care_opt_out = true`. |
| Xử lý AI & Chuyển người (`CareService`) | `apps/web/src/application/care/CareService.ts:14-170` | `CARE_REQUEST_TIMEOUT_MS = 60 * 1000` (`:14`). Câu hỏi sức khỏe (`isHealthQuestion`, `:62-67`) bỏ qua LLM và `handOff` ngay (`reason = 'health'`). `applyResult` (`:107-149`) chuyển người với lý do `complaint`, `needs_human`, `guard_refused`, hoặc `send_failed`; `expire` (`:152-160`) chuyển người với lý do `timeout`. |
| Phiên & Lưu trữ (`ChatSessionService` / `PostgresChatSessionRepository`) | `apps/web/src/application/agent/session/ChatSessionService.ts:27-227`, `apps/web/src/infrastructure/db/agent/PostgresChatSessionRepository.ts:153-582` | `SESSION_IDLE_MS = 24h` (`:27`), `CHAT_MESSAGE_RETENTION_DAYS = 90` (`:29`), `HANDED_OFF_RETENTION_MS = 7 ngày` (`:31`), `CARE_IDLE_WAIT_MS = 4h` (`chat-session.ts:66`). `notifyIdleSessions` (`PostgresChatSessionRepository.ts:558-581`) phát sự kiện `chat.session.idle` một lần mỗi lượt khách chờ. Khi `closeCareSession` (`:526-538`), `closeStaleHandedOff` (`:208-220`), hoặc `optOutCustomer` (`:540-556`) chạy, đều gọi `closeTasksForSessions` để đóng luôn task chưa xong với `closed_reason = 'source_closed'`. |
| Thao tác nhân viên (`ConversationService` / `PostgresCareReplyWriter`) | `apps/web/src/application/care/ConversationService.ts:38-85`, `apps/web/src/infrastructure/db/care/PostgresCareReplyWriter.ts:15-161` | `takeOver` (`:63-76`), `release` (`:79-93`), `close` (`:95-106`), `sendStaff` (`:39-60`). Ghi tin nhắn và outbox (`telegram_outbox` hoặc `zalo_cs_outbox`) + `audit.record_event` trong **cùng 1 transaction** (`:109-127`, `:145-161`). |
| Routes API Conversations | `apps/web/src/app/api/agent/conversations/route.ts:12-27`, `[id]/route.ts:11-24`, `[id]/takeover/route.ts:10-16`, `[id]/close/route.ts:10-16`, `[id]/messages/route.ts:14-23`, `apps/web/src/app/api/agent/settings/care/route.ts:14-30` | Tất cả khóa theo `requireCareStaff()` (`apps/web/src/lib/api/care-staff.ts:11-15`: chỉ `manager` và `officer`). UI tại `ConversationListPanel.tsx` và `ConversationDetailPanel.tsx` (ghi chú tại `ConversationDetailPanel.tsx:274-276`: `"Kênh Zalo đang chờ kiểm API — tin sẽ gửi khi bật"`). |
| Bộ sinh việc từ Care (A8) | `platform/agent/dxos_agent/agents/staff_tasks.py:128-177`, `apps/web/src/infrastructure/db/agent/PostgresChatSessionRepository.ts:222-249` | `care_task_proposals` (`staff_tasks.py:128-171`) tạo đề xuất `staff.task.create` với `source.kind = 'care.complaint'` ngay lập tức hoặc `'care.handoff'` sau `CARE_WAIT = 30 phút` chưa ai trả lời. `careTaskCandidates` (`PostgresChatSessionRepository.ts:236-241`) chặn sinh trùng khi phiên đang có task chưa `done` hoặc proposal `staff.task.create` đang mở. |
| Máy trạng thái việc (`StaffTaskService` & `platform.staff_tasks`) | `platform/postgres/init/08-agent.sql:432-472`, `apps/web/src/application/agent/staff/StaffTaskService.ts:33-101`, `apps/web/src/infrastructure/db/agent/PostgresStaffTaskRepository.ts:43-180`, `apps/web/src/application/agent/actions/staff-task-create.action.ts:50-114` | `status IN ('open','in_progress','done')`, `closed_reason IN ('done','source_closed','handed_to_staff_app')`. Trigger `staff_tasks_guard` (`08-agent.sql:458-468`) cấm đổi trạng thái/người nhận sau `done`, cấm quay lại `open` từ `in_progress`. Tạo việc **chỉ qua** đề xuất `staff.task.create` được duyệt (`proposal_id NOT NULL UNIQUE`). |
| Workflow Core & Feedback (`WorkflowCoreService`) | `apps/web/src/application/workflow-core/WorkflowCoreService.ts:30-163`, `apps/web/src/infrastructure/db/workflow-core/PostgresWorkflowCoreStore.ts:14-106` | `care.feedback_request` (`:134-162`) gửi `FEEDBACK_TEXT` (`:32-33`) **chỉ trên Telegram** (`:138`), `session.status === 'open'` (`:140`), `!customerOptedOut` (`:141`), `!wasAsked` (`:142`), trong cửa sổ 30 ngày (`:21,136`), khóa chống gửi lại bằng `FEEDBACK_ASKED_OP = 'care.feedback_asked'` (`:146-147`). |
| Đồng ý kênh Zalo (`zalo_consents` & `ZaloCsOutbox`) | `platform/postgres/init/10-zalo.sql:49-67,134-170`, `apps/web/src/application/zalo/ZaloCsOutbox.ts:26-77`, `apps/web/src/app/api/zalo/settings/route.ts:13-53` | `platform.zalo_consents` là bảng append-only (`OPTED_IN`/`OPTED_OUT`, trigger cấm `UPDATE`/`DELETE`). `ZaloCsOutbox` gửi tin CS theo cửa sổ Zalo (tối đa 6 lần thử, `OUT_OF_WINDOW` chuyển sang `skipped`). |

### 1.3 Các khoảng trống (Gaps) xác minh được từ code

1. **Chưa có khái niệm Ticket vòng đời đầy đủ trên `chat_sessions`**: Khi phiên đã đóng (`closed`) do hết 7 ngày hoặc do nhân viên bấm Đóng phiên (`close`), `closeTasksForSessions` đóng mọi task mở bằng `closed_reason = 'source_closed'` mà **không đòi bằng chứng xử lý** (`resolution_proof_vi`).
2. **Thiếu phân tách SLA phản hồi vs SLA xử lý (PF-25)**: Hiện chỉ có `idle_notified_at` (quét 4 giờ không phản hồi), chưa lưu `first_response_at` (thời điểm cán bộ/AI phản hồi đầu tiên) tách biệt với `resolved_at` (thời điểm hoàn thành xử lý có bằng chứng).
3. **Thiếu quy trình Mở lại (Reopen) có kiểm soát**: `chat_sessions` không có lý do đóng hay `reopen_count`; `staff_tasks_guard` khóa `done` vĩnh viễn nên mở lại yêu cầu phải sinh/gắn một chu kỳ ticket mới hoặc task nối tiếp có dấu vết rõ ràng.
4. **Thiếu CSAT cấu trúc & mẫu số trung thực (PF-31)**: `care.feedback_request` mới chỉ gửi tin nhắn văn bản cố định qua Telegram (và bị bỏ qua khi `status !== 'open'`), chưa ghi nhận điểm CSAT (`1..5 | null`), chưa phân biệt `chưa phản hồi` (`null`) với `0` sao, và chưa hỗ trợ hậu kiểm sau khi ticket/task đóng.
5. **Chưa có `source_id` chuẩn cho kênh nhập tay / web / đa nguồn**: `chat_sessions` định danh theo `(htx_code, channel, external_user_id, workflow_kind)` khi đang mở, nhưng khi tạo ticket từ các nguồn sự kiện/khiếu nại bên ngoài cần khóa `source_id` chống trùng lặp theo `(htx_code, source_channel, source_id)`.

---

## 2. Nguyên tắc kiến trúc bắt buộc: KHÔNG tạo hệ thống Ticket/Task thứ hai

1. **Tái sử dụng `StaffTaskService` làm động cơ thực thi công việc duy nhất (`SSOT`):** Mọi đầu việc cần cán bộ hoặc quản lý hành động (tiếp nhận khiếu nại, kiểm tra thực địa, đối soát hóa đơn, gọi lại khách) **bắt buộc** đi qua `StaffTaskService` (`apps/web/src/application/agent/staff/StaffTaskService.ts`) và `platform.staff_tasks`. Tuyệt đối **không** tạo thêm bảng `ticket_tasks`, `support_assignees` hay route chuyển trạng thái việc song song.
2. **Mở rộng mỏng cho lớp Ticket gắn 1:1 với yêu cầu CSKH (`chat_sessions` hoặc `care_tickets` tối giản):**
   - Lớp Ticket chỉ giữ ngữ cảnh yêu cầu khách hàng: `topic`, `channel`, `source_id`, `owner_role` / `step_owners` (theo PO Mục 6), các mốc SLA (`first_response_at`, `response_sla_due_at`, `resolved_at`, `resolution_sla_due_at`), `resolution_proof_vi`, `reopen_count`, `reopen_reason`, và `csat_score` (`smallint NULL CHECK (csat_score BETWEEN 1 AND 5)`).
   - Mọi thao tác **làm việc** vẫn chạy qua `StaffTaskService` (bổ sung `needs_acceptance`, `submitted_at`, `outcome_vi`, `core.step_owners` theo quyết định PO Mục 6 và thiết kế [WP05-01.md](../wave2/WP05-01.md)).

---

## 3. Máy trạng thái thống nhất (`conversation -> ticket -> staff_task -> close with evidence -> CSAT feedback`)

### 3.1 Sơ đồ trạng thái

```mermaid
stateDiagram-v2
  [*] --> ConversationOpen: Khách nhắn (Telegram/Zalo verified/Web) / Nhập tay
  ConversationOpen --> ConversationHandedOff: AI chuyển người (complaint, health, needs_human, timeout, guard_refused, send_failed, staff_takeover)
  ConversationOpen --> ConversationClosed: Khách /dung | hết 24h idle | tự đóng (không cần ticket)

  ConversationHandedOff --> TicketTriaged: Tạo / liên kết Ticket (idempotent source_id) + đặt Response/Resolution SLA
  TicketTriaged --> TaskActive: Tạo staff_task qua StaffTaskService (staff.task.create)
  TaskActive --> TaskActive: start (R) / submit nghiệm thu (nếu needs_acceptance) / reassign (Manager)
  TaskActive --> TicketResolvedPendingClose: Task done (closed_reason = 'done') + có outcome_vi / bằng chứng
  TicketResolvedPendingClose --> TicketClosed: Đóng Ticket kèm resolution_proof_vi (A/holder duyệt)
  TicketClosed --> FeedbackRequested: Gửi CSAT nếu !care_opt_out & kênh cho phép
  FeedbackRequested --> FeedbackRecorded: Khách chấm 1..5 (csat_score != null)
  FeedbackRequested --> FeedbackExpired: Quá cửa sổ chờ -> csat_score = NULL (không ép 0)

  TicketClosed --> TicketReopened: Khách khiếu nại lại / Manager mở lại (bắt buộc reopen_reason + audit)
  TicketReopened --> TaskActive: Sinh staff_task nối tiếp mới (không sửa hàng task đã done)
```

### 3.2 Quy tắc chuyển trạng thái & Quyền (Server-Enforced)

| Bước chuyển | Vai trò được phép | Điều kiện bắt buộc | Từ chối khi vi phạm |
|---|---|---|---|
| `Conversation -> Ticket` | Hệ thống (A8 / Webhook) hoặc `manager`, `officer` (`requireCareStaff`) | Có `htx_code`, `source_id` hợp lệ, chưa có ticket mở cho `(htx_code, source_channel, source_id)` | Trùng `source_id` -> trả về ticket hiện hữu (idempotent, **không tạo mới**). Sai role (`farmer`/`accountant`) -> `403 Forbidden`. |
| `Ticket -> staff_task` | Đề xuất `staff.task.create` được duyệt (hoặc luồng nội bộ `StaffTaskService`) | Người nhận thuộc `StaffAssigneeDirectory` đang hoạt động của cùng HTX | Người khác HTX hoặc không hoạt động -> `422 INVALID_ASSIGNEE`. Đã có task chưa `done` cho cùng `(htx_code, source_session_id)` -> trả task hiện hữu (`careTaskCandidates`). |
| `staff_task` thực thi | Xem `WP05-01.md`: `start` chỉ R; `submit` chỉ R khi `needs_acceptance`; `accept/reject` chỉ A giải từ `core.step_owners`; `done` thường khi `!needs_acceptance` | Không cho `done` thường khi `needs_acceptance = true`; không cho đóng trực tiếp nếu thiếu `outcome_vi` khi bước yêu cầu | Sai người/vai -> `403`; sai trạng thái (`staff_tasks_guard`) -> `409 STAFF_TASK_TRANSITION`. |
| `Close Ticket with Evidence` | `assigned_to` hiện tại hoặc `manager` (theo `PostgresCareReplyWriter.close`) | Bắt buộc có `resolution_proof_vi` (tối thiểu 10 ký tự, mô tả kết quả đã xử lý hoặc mã chứng từ/phiếu liên quan) **và** không còn `staff_task` gắn cờ `needs_acceptance` chưa được `accept` | Thiếu bằng chứng -> `422 EVIDENCE_REQUIRED`. Task nghiệm thu chưa `done` -> `409 OPEN_ACCEPTANCE_TASK`. |
| `Reopen Ticket` | `manager` hoặc `officer` (hoặc tự động tạo ticket nối tiếp nếu khách phản hồi mới sau khi đóng) | Bắt buộc có `reopen_reason` (`>= 5` ký tự), ghi `audit.record_event('web', 'care.ticket.reopened', ...)` | Thiếu lý do -> `422`. **Không bao giờ** sửa trạng thái `done` của `staff_tasks` cũ (tôn trọng trigger `staff_tasks_guard`); luôn tạo `staff_task` mới gắn `parent_ticket_id` / `reopen_seq`. |

### 3.3 Ràng buộc đóng dây chuyền (`source_closed` vs `done`)

- Hiện nay `closeTasksForSessions` (`PostgresStaffTaskRepository.ts:43-50`) đặt `status = 'done', closed_reason = 'source_closed'`.
- **Quy tắc bắt buộc:** Khi đóng Ticket từ thao tác xử lý của nhân viên (`Close Ticket with Evidence`), hệ thống chỉ tính là **đã giải quyết (resolved)** khi task đóng với `closed_reason = 'done'`. Các task bị đóng tự động do khách `/dung` hoặc hết hạn 7 ngày giữ `closed_reason = 'source_closed'` và **không** được đếm vào tỷ lệ hoàn thành xử lý của nhân viên (`resolution_rate`).

---

## 4. Quy định SLA, Consent / Opt-Out, Zalo Gate & CSAT

### 4.1 Lịch SLA & Phân biệt Response vs Resolution SLA (`PF-25`, `QA-PF-25`)

- **Múi giờ chuẩn:** Mọi tính toán lịch làm việc và ngưỡng quá hạn dùng múi giờ Việt Nam `Asia/Ho_Chi_Minh` (`UTC+7`), đồng nhất với `vietnamDay` trong `WorkflowCoreService.ts:189-191`.
- **Hai đồng hồ SLA độc lập (không gộp làm một):**
  1. **Response SLA (`first_response_at`):** Thời điểm từ lúc khách gửi tin nhắn mở yêu cầu / bàn giao (`handed_off_at` hoặc `created_at`) tới lúc có phản hồi hữu ích đầu tiên từ cán bộ (`chat_messages.role = 'staff'`, hoặc cấu hình tách riêng AI vs Staff). Quét nhắc nhở hiện có (`CARE_IDLE_WAIT_MS = 4h`, `CARE_WAIT = 30 phút`) là tín hiệu dẫn dắt cho đồng hồ này.
  2. **Resolution SLA (`resolved_at`):** Thời điểm từ lúc tạo ticket/handoff tới lúc Ticket chuyển sang `closed` **có `resolution_proof_vi` hợp lệ** (tính theo giờ làm việc/lịch SLA của HTX, không tính thời gian `waiting_for_customer`).
- **Trạng thái hiển thị trên hàng đợi:** `on_track` | `warning` (sắp quá hạn SLA) | `breached` (quá hạn) | `paused` (đang chờ khách bổ sung thông tin).

### 4.2 Thực thi Consent & Opt-Out (`PF-31`)

1. **Opt-out cấp Care (`chat_sessions.care_opt_out`):**
   - Bất kỳ khi nào khách nhắn `/dung` (Telegram) hoặc `dừng` (Zalo), `CareEntry.optOut` đóng toàn bộ phiên mở/bàn giao và đặt `care_opt_out = true` (`PostgresChatSessionRepository.ts:540-556`).
   - Mọi luồng gửi tin chủ động (nhắc đơn, xin phản hồi CSAT `care.feedback_request`, chiến dịch chăm sóc) **bắt buộc kiểm tra `customerOptedOut(htxCode, channel, externalUserId)` trước khi ghi outbox**. Nếu `true`, dừng ngay và ghi trạng thái `skipped ('opted_out')`, không bao giờ đẩy sang `telegram_outbox` hay `zalo_cs_outbox`.
   - Khách chỉ quay lại khi chủ động nhắn lệnh vào phiên mới (`/start shop_<HTX>` hoặc `mua <HTX>`).
2. **Zalo Inbound/Outbound Guard:**
   - Theo hiện trạng `ConversationDetailPanel.tsx:274-276` và `app/api/zalo/settings/route.ts:20-29`, kênh Zalo chỉ được phép nhận/gửi CSKH thật trên production khi OA/webhook đã xác minh (`verified`) và `platform.zalo_consents` mới nhất của hộ/người dùng không phải `OPTED_OUT`. Khi chưa verify hoặc ở staging/sandbox, outbound Zalo phải giữ tắt/chặn ở server.

### 4.3 Khử trùng lặp bằng `source_id` bất biến (`Idempotency`)

- Mọi nguồn tạo/cập nhật Ticket (webhook Telegram/Zalo, sự kiện `core.outbox`, bấm nút trên UI) bắt buộc mang `source_id` ổn định:
  - Telegram/Zalo inbound message: `(htx_code, channel, external_message_id)` hoặc `(htx_code, 'session', session_id, handoff_seq)`.
  - App event outbox: `core.outbox.id` (`X-Dxos-Event-Id`) kết hợp `platform.workflow_core_runs`.
  - Tạo tay từ web UI: `Idempotency-Key` (UUID phía client cho mỗi lượt submit form).
- Ràng buộc `UNIQUE (htx_code, source_channel, source_id)` ở mức DB đảm bảo double-click hoặc webhook retry **không bao giờ tạo 2 ticket hay 2 `staff_task`**.

### 4.4 Đo CSAT minh bạch & Hợp đồng `DataProvenance` (`PF-31`, PO Nguyên tắc 9)

- **Chấm điểm CSAT:** Lưu `csat_score` (`1..5`, nullable) và `csat_recorded_at` (`timestamptz NULL`).
- **Quy tắc mẫu số CSAT (chống điểm giả):**
  - Mẫu số = `COUNT(*) FILTER (WHERE csat_score IS NOT NULL)` (số lượt khách **thực sự** phản hồi đánh giá).
  - Tuyệt đối **không** gán `csat_score = 0` hay `1` khi khách không trả lời (`csat_score IS NULL`); phải báo kèm tỷ lệ phản hồi `responded_count / asked_count` (response rate).
  - Mọi chỉ số CSAT và SLA trả về API/UI phải gắn `dataStatus: DataProvenance` (`'real' | 'synthetic' | 'insufficient_evidence'` theo `apps/web/src/domain/shared/data-provenance.ts:5-17`): khi `responded_count === 0` hoặc nguồn là fixture thử nghiệm, `dataStatus` không được gắn `'real'`.

---

## 5. Rủi ro & Điểm cần chốt cho WP09-02 / WP09-03

| Mã | Rủi ro / Khoảng trống | Phương án kiểm soát |
|---|---|---|
| R1 | `care.feedback_request` hiện bỏ qua mọi phiên `status !== 'open'` (`WorkflowCoreService.ts:140`), trong khi ticket có nhân viên xử lý lại kết thúc ở `handed_off -> closed` | Cho phép một tác vụ hậu kiểm CSAT có kiểm tra `care_opt_out = false` sau khi ticket đóng có bằng chứng (vẫn giữ khóa `care.feedback_asked` trên `workflow_core_runs` để không bao giờ hỏi 2 lần). |
| R2 | `requireCareStaff` (`care-staff.ts:11-15`) chỉ cho `manager` và `officer`; nếu kế toán cần xem ticket liên quan đối soát tiền thì bị chặn | Chỉ mở quyền xem giới hạn nếu `WP09-02` yêu cầu rõ; mặc định giữ nguyên `manager | officer` cho CSKH và tách rõ việc tiền sang `accountant` qua `StaffTaskService` (`WP05-02`). |
| R3 | Lỗi gửi kênh Telegram trong `CoreAppNotifier.send` bị nuốt (`WP12-01.md` F2) | Tách ghi nhận SLA và audit thành công khỏi kênh thông báo phụ; retry hàng đợi outbox không làm trùng ticket/task. |

## 6. Tiêu chí nghiệm thu tiếp nối (cho WP09-02 & WP09-03)

1. Không có bảng hay service thực thi task thứ hai ngoài `StaffTaskService` / `platform.staff_tasks`.
2. Mọi chuyển trạng thái sai vai hoặc thiếu `resolution_proof_vi` khi đóng ticket đều bị server từ chối (`403`/`422`/`409`).
3. Thử nghiệm lặp lại cùng `source_id` / double-click tạo đúng 1 ticket và 1 task.
4. Khách gửi `/dung` hoặc `dừng` (`care_opt_out = true`) không nhận bất kỳ tin nhắn tự động/CSAT nào sau đó.
5. Báo cáo KPI phân tách rõ `response_sla` vs `resolution_sla`, mẫu số CSAT bỏ qua giá trị `NULL` (không biến thành `0`), và gắn nhãn `DataProvenance` chính xác.
