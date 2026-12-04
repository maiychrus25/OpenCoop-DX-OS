<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->

# WP13-03 — Bằng chứng hồi quy luồng chè (U03 đến U06)

- **Trạng thái:** bộ test tự động đã viết và đã chạy trên Postgres trong CI (mục 3); chưa có lần chạy nghiệm thu với người dùng chính.
- **Nguồn:** `WP13-01-tea-flow-invariants-map.md`, `11-QA-Acceptance-Master-Plan.md` (hàng U03 đến U06), `PR-breakdown.md` (lane 2).
- **Phạm vi:** chỉ thêm test và tài liệu này; không đổi mã sản phẩm.
- **Cách đọc:** "đã có" nghĩa là test hiện hữu đã chứng minh đúng kết quả mong đợi; "một phần" nghĩa là chỉ chứng minh một nửa (ví dụ bằng đồ giả, hoặc số gõ tay); "thiếu" nghĩa là không có test nào. Tên tệp rút gọn: `db/x` là `apps/web/src/__tests__/db/x-postgres.integration.test.ts`.

## 1. Bảng đối chiếu

### U03 — Nhật ký của nông dân khi mạng yếu

| Kết quả mong đợi | Test hiện hữu | Mức | Test mới |
|---|---|---|---|
| Hàng đợi gửi mỗi mục một lần; 4xx giữ mục kèm `last_error`, không thử lại; 5xx và lỗi mạng giữ lại để thử sau; có mạng lại thì tự gửi | `lib/hooks/__tests__/useJournalOfflineQueue.test.ts` (5 ca đầu) | đã có | không |
| Gửi lại cùng `client_id` trả bản đầu, không thêm hàng, trên Postgres thật | không có (chỉ `journal-client-id.test.ts` với đồ giả) | một phần | `db/tea-flow-regression`: "keeps one row for a replay..." |
| Hai lần gửi lại đua nhau vẫn một hàng; người gửi khác là mục khác | không có | thiếu | `db/tea-flow-regression`: "two replays racing each other..." |
| Đọc nhật ký kiểm PHI không bỏ sót phun thuốc phía sau mục mới (GAP-13-06) | `infrastructure/journal-blocking-after.test.ts` | đã có | không |
| Người dùng biết lỗi nào cần sửa | `useJournalOfflineQueue.test.ts` (giữ `last_error`) | đã có (mức hook, không có màn hình) | không |

### U04 — Mua, thời gian cách ly, cân

| Kết quả mong đợi | Test hiện hữu | Mức | Test mới |
|---|---|---|---|
| Ca hợp lệ ghi đúng số kg và tiền | `application/weighing/create-ticket.test.ts`, `domain` `ticket-math` | đã có | không |
| Cách ly chưa qua bị từ chối: 409, 0 phiếu, 0 dòng sổ cái, đúng 1 sự kiện audit chỉ chứa mã và id | `db/rejection-audit` (công tắc tắt và bật) | đã có | không |
| Nông dân và cán bộ bị 403 khi cân; kế toán và quản lý được | `api/weighing-routes.test.ts` | đã có | không |
| Gửi lại sau khi mất phản hồi: cùng phiếu, route | `api/weighing-routes.test.ts` "a client_id replay" (chỉ giả lập `findByClientId`) | một phần | `api/tea-flow-regression-routes.test.ts` (201 rồi 200 cùng id; người dùng khác là phiếu khác) |
| Gửi lại: đúng một phiếu và không có hiệu ứng sổ cái trên Postgres thật, kể cả hai lần gửi đua nhau | `create-ticket.test.ts` "two replays racing" (đồ giả) | một phần | `db/tea-flow-regression`: ba ca "U04" (cùng người gửi lại; hai lần gửi đua nhau; nương HTX khác bị từ chối, số phiếu không đổi) |
| Cân lên nương của HTX khác bị từ chối (chỉ kiểm phía ghi; đọc chưa có test) | `create-ticket.test.ts` (đồ giả) | một phần | `db/tea-flow-regression`: "refuses a parcel of the other cooperative..." (số phiếu của cả hai HTX không đổi) |

### U05 — Mẻ, lô, QR, tồn kho

| Kết quả mong đợi | Test hiện hữu | Mức | Test mới |
|---|---|---|---|
| Một phiếu chỉ vào một mẻ; hủy và thêm vào mẻ đua nhau chỉ một bên thắng | `db/processing` (ba ca đầu) | đã có | không |
| Hai lô đua nhau cùng một đầu ra: lô sau `STOCK_CHANGED`, tồn không âm | `db/processing` "two lots drawing one stock row" | đã có | không |
| Một lô lớn hơn đầu ra của mẻ bị từ chối khi không đua; đầu ra đã dùng hết không dùng lại được; HTX khác không rút được | chỉ ca đua | một phần | `db/tea-flow-regression`: hai ca "U05" |
| Hai lần xuất QR của một lô chỉ một bộ chứng nhận | `db/lot-export-qr` | đã có | không |
| Chứng nhận thu hồi, an toàn PHI khi xuất | `db/processing` (nhóm export) | đã có | không |
| QR và sổ cái dẫn tới bằng chứng; bán không vượt tồn lô | `db/sales`, `api/sales-routes`, `e2e/lot/public-qr-trace.spec.ts` | đã có (e2e không chạy ở đây) | không |
| Vai trò: nông dân và kế toán bị 403 trên mẻ và lô | `api/processing-batch-routes.test.ts`, `api/lot-routes-phase2.test.ts` | đã có | không |

### U06 — Quyết toán xã viên

| Kết quả mong đợi | Test hiện hữu | Mức | Test mới |
|---|---|---|---|
| Số tiền theo quy tắc | `db/ledger` "previews the settled numbers" (số gõ tay) | một phần | `db/tea-flow-regression`: "shows lines and totals equal to the domain rule..." (tính bằng `settleHousehold`) |
| Không trả hai lần: song song | `db/ledger` "records a payout once under two parallel calls" | đã có | không |
| Không trả hai lần: lần hai nối tiếp, trên Postgres | `api/settlement-routes` (đồ giả) | một phần | `db/tea-flow-regression`: "closes on the new numbers, then pays a line once..." |
| Chốt hai quản lý cùng lúc chỉ một lần; sổ cái chỉ ghi thêm | `db/ledger` | đã có | không |
| Kế toán không chốt được; cán bộ không chốt và không chi | `db/ledger`, `api/settlement-routes.test.ts` | đã có | không |
| Cán bộ, nông dân, kế toán bị 403 khi điều chỉnh sổ cái | `api/settlement-routes` (kế toán) | một phần | `api/tea-flow-regression-routes.test.ts` (officer, farmer, accountant) |
| Dữ liệu đổi giữa nháp và chốt bị bắt (số hộ hoặc tiền khác) | `db/ledger` "answers PERIOD_CHANGED" (số tiền gõ sai) | một phần | `db/tea-flow-regression`: phiếu bị hủy sau khi mở nháp |
| Quản lý HTX khác không chốt được kỳ của HTX này | không có | thiếu | `db/tea-flow-regression`: "does not let a manager of the other cooperative..." |
| Bước xác thực lại trên các tuyến tiền (GAP-13-04) | `api/money-step-up-routes`, `db/money-step-up` | đã có | không |

### Đối soát cuối bộ (mới)

`db/tea-flow-regression`, mô tả "reconciliation": tổng kg thực của phiếu còn hiệu lực bằng tổng kg các dòng quyết toán; tiền phiếu bằng tiền dòng và bằng tổng `LEAF_CREDIT` của sổ cái; tổng các dòng `payable` bằng tổng chi trả của kỳ; mọi dòng sổ cái nêu hàng nguồn; không có tồn âm; kg lấy vào lô không vượt kg của đầu ra; HTX còn lại không có dòng sổ cái nào.

Số dòng theo mức (đã có / một phần / thiếu): U03 3/1/1, U04 3/3/0, U05 6/1/0, U06 4/4/1. Mọi dòng "một phần" và "thiếu" đều có test mới.

## 2. Vai trò đã chạy theo từng kịch bản

- U03: cán bộ (`officer`) ghi và gửi lại nhật ký. Nông dân đã có test ở mức hook và route cũ.
- U04: kế toán (`accountant`) và quản lý (`manager`) cân; nông dân, cán bộ bị 403 (test cũ); hai người dùng khác nhau cùng `client_id`.
- U05: cán bộ lập mẻ và lô; cán bộ HTX khác bị từ chối; nông dân và kế toán bị 403 (test cũ).
- U06: kế toán lập kỳ nháp, hủy phiếu, chi trả; quản lý chốt; quản lý HTX khác bị từ chối; cán bộ, nông dân, kế toán bị 403 khi điều chỉnh.

## 3. Cách chạy

- Trên CI: `bash scripts/db-integration.sh` dựng Postgres tạm, chạy mọi migration và mọi bộ `*-postgres.integration.test.ts`, trong đó có bộ mới qua biến `TEA_FLOW_TEST_DATABASE_URL` (đã thêm vào dòng export của script; `CORE_TABLES` không đổi).
- Một bộ riêng: `bash scripts/db-integration.sh tea-flow-regression`.
- Test route (không cần cơ sở dữ liệu): `cd apps/web && npx jest --maxWorkers=2 src/__tests__/api/tea-flow-regression-routes.test.ts`.
- Kết quả: các ca tự động nêu ở đây đạt trong lần chạy CI số 47366091391 trên commit `3d74de9f`, job "Database Integration Tests" (job 145179905002): thành công, "Test Suites: 57 passed, 57 total", "Tests: 632 passed, 632 total", không bộ nào bị bỏ qua. Năm bộ sau đều báo `PASS` trong nhật ký job: `tea-flow-regression-postgres.integration.test.ts`, `rejection-audit-postgres.integration.test.ts`, `money-step-up-postgres.integration.test.ts`, `withdrawal-all-sprays-postgres.integration.test.ts`, `lot-export-qr-postgres.integration.test.ts`.
- Lần chạy này đỏ ở tổng thể vì các lý do ngoài lát cắt này, không được đọc là xanh: quét bí mật (báo sai đã biết), hai job smoke có container FastAPI không khỏe do bản phát hành `opentelemetry-api` 1.46.0 của thượng nguồn đêm đó, và một kiểm tra smoke Zalo chưa rõ nguyên nhân. Tài liệu này không khẳng định kịch bản nghiệm thu đạt.

## 4. Còn lại cho người

Chưa có lần chạy nghiệm thu với người dùng chính trên hệ thống staging. Cần:

1. Một hệ thống staging có dữ liệu thật hoặc dữ liệu mô phỏng được gắn nhãn, hai HTX trở lên, các tài khoản đủ bốn vai trò (nông dân, cán bộ, kế toán, quản lý).
2. U03 trên điện thoại thật: tắt mạng, ghi nhật ký, mở lại ứng dụng, bật mạng; xác nhận người dùng hiểu thông báo lỗi. Phiếu cân hiện chưa có hàng đợi ngoại tuyến bền vững (GAP-13-02, phần cần quyết định sản phẩm): đó là quyết định của chủ sản phẩm, không thuộc test này.
3. U04 đến U06 với người vận hành thật: cân, đóng mẻ, lô, xuất QR, chốt kỳ, chi trả, và ký tên của người duyệt tiền.
4. Thiết bị cân điện tử thật: cây mã hiện không có tích hợp; chưa kiểm.
5. Giao diện (desktop và điện thoại, sáng và tối) cho các màn hình của bốn kịch bản; test e2e `public-qr-trace` cần chạy trên stack đầy đủ.
