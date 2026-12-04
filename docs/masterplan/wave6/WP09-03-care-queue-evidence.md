<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->

# WP09-03 — Hàng đợi phiếu chăm sóc (phần đọc) và bằng chứng luồng U07

Trạng thái: phần đọc phía máy chủ đã viết, chưa có màn hình, chưa nghiệm thu. Lần chạy CI: `____` (để trống, điền sau khi CI chạy bộ Postgres).

## Đã thêm

- `GET /api/care/tickets`: mỗi phiếu thêm `topic`, `channel`, `customerLabel`, `ownerName`, `csat { askedAt, score }`, `dataStatus`; bộ lọc `topic=<mã>|none` và `owner=me`. Chủ đề là `handoff_reason` của phiên chat (không cột mới, không bộ phân loại).
- `GET /api/care/tickets/summary`: số phiếu mở theo chủ đề (đúng) và số phiếu `warning`/`breached` của từng đồng hồ (quét tối đa 500 phiếu mở cũ nhất, cắt thì `partial: true`). Chỉ đếm, không trung bình, không phần trăm, không điểm.
- `dataStatus`: dùng một hàm chung `rowProvenance` (`domain/shared/data-provenance.ts`), cũng là hàm Action Hub dùng: HTX demo thì `synthetic`, nếu không thì giá trị của dòng, chưa có thì `insufficient_evidence`.
- Không đổi số phút nào của SLA. Công tắc vẫn là `DXOS_CARE_TICKETS` (tắt thì hai route trả 404 như trước).
- `customerLabel` là nhãn danh sách hội thoại đã hiện cho cùng các vai (`Khách #xxxx` lấy từ mã phiên). `ownerName` lấy từ danh sách cán bộ HTX (cùng nguồn các màn việc), `manager` nhận tên mọi phiếu, `officer` chỉ ở phiếu của mình; `null` khi không có người nhận, người đó đã rời HTX, chưa có tên, hoặc Keycloak không trả lời, không cấu hình được hay quá 2 giây.

## Bảng độ phủ U07

| Bước U07 | Bộ test hiện có chứng minh (đường dẫn: tên test) | Còn thiếu |
|---|---|---|
| Khách nhắn | `apps/web/src/__tests__/db/chat-sessions-postgres.integration.test.ts`: "a customer message emits an event without text, and a staff or AI message does not"; `apps/web/src/__tests__/db/care-ticket-sla-postgres.integration.test.ts`: "a customer message resumes a paused ticket" | Chuỗi nối tiếp tới phiếu: thêm ở `care-queue-postgres`, ca "U07 end to end" |
| Chuyển người (handoff) | `apps/web/src/__tests__/db/care-tickets-postgres.integration.test.ts`: "a hand-off opens one ticket; reassigning and replaying the hand-off keep one" | Chủ đề của phiên hiện ở hàng đợi: thêm |
| Phiếu mở | `apps/web/src/__tests__/db/care-tickets-postgres.integration.test.ts`: "a hand-off opens one ticket..." và "two concurrent hand-offs of one session write one ticket" | Không thiếu |
| Cán bộ nhận và trả lời | `apps/web/src/__tests__/db/care-tickets-postgres.integration.test.ts`: "the first staff reply sets first_response_at once" | Đồng hồ phản hồi đạt trong khi đồng hồ xử lý còn chạy, thấy qua danh sách: thêm |
| Tạo việc cho phiếu | `apps/web/src/__tests__/db/care-tickets-postgres.integration.test.ts`: "two approved proposals for one ticket give one open task" | Không thiếu |
| Việc xong | `apps/web/src/__tests__/db/care-tickets-postgres.integration.test.ts`: "two approved proposals for one ticket give one open task" (đánh dấu xong bằng SQL) và "a linked task waiting for acceptance blocks the close" | Xong qua kho việc thật rồi đóng phiếu: thêm |
| Đóng là đã giải quyết | `apps/web/src/__tests__/db/care-tickets-postgres.integration.test.ts`: "a ticket closed as resolved keeps its close, and a set score never changes (guard)" và "close without proof is 422 and changes nothing" | Không thiếu |
| Hỏi điểm | `apps/web/src/__tests__/db/care-ticket-sla-postgres.integration.test.ts`: "resolved close enqueues one CSAT ask; a double click enqueues nothing more" | Không thiếu |
| Khách trả lời hoặc không | `apps/web/src/__tests__/db/care-ticket-sla-postgres.integration.test.ts`: "\"5\" after the ask records 5 once; a second \"3\" is ignored" và "no reply leaves NULL and stats average ignores it" | Điểm `null` / điểm 5 hiện đúng trong danh sách hàng đợi: thêm |
| Hai HTX không lẫn | `apps/web/src/__tests__/db/care-ticket-sla-postgres.integration.test.ts`: "farmer 403, other cooperative 404" (danh sách) | Bộ lọc chủ đề và tổng hợp không lẫn: thêm |
| Tạm dừng | `apps/web/src/__tests__/db/care-ticket-sla-postgres.integration.test.ts`: "pause stops the resolution clock, resume adds the business minutes, both leave audit and events without text" | Đồng hồ xử lý dừng, đồng hồ phản hồi vẫn chạy, thấy qua danh sách: thêm |

## Đã thêm ở `care-queue-postgres.integration.test.ts` (chưa chạy được trên máy này)

Luồng U07 nối tiếp; hai HTX không lẫn ở bộ lọc chủ đề và tổng hợp (cả qua route); `topic=none` và `owner=me`; phép nối không nhân đôi phiếu (kể cả phiếu mở lại); tạm dừng chỉ làm đồng hồ xử lý dừng; phiếu đóng chưa có điểm có `score: null` và không vào trung bình của `stats`, điểm 5 hiện sau đó; `dataStatus` theo hàm chung. Biến môi trường riêng `CARE_QUEUE_TEST_DATABASE_URL` ở `scripts/db-integration.sh`; `CORE_TABLES` không đổi.

## Còn lại cho người

- Màn hình hàng đợi (lát cắt sau): dùng các trường và bộ lọc trên; chưa có giao diện nào.
- UAT U07 với người thật: khách thật nhắn, cán bộ thật nhận và đóng, khách thật chấm điểm. Chưa làm, chưa tuyên bố nghiệm thu.
- Chạy bộ Postgres trong CI và điền mã lần chạy ở trên.
- Phiếu `released` có chủ đề `null` vì `release` xoá lý do của phiên; nếu cần giữ chủ đề cho phiếu đã trả về AI thì phải có quyết định riêng (cột mới).
