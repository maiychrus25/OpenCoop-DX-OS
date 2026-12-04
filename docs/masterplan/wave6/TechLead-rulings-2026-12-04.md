<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Wave 6 — Phán quyết của Tech Lead và câu hỏi còn mở (2026-12-04)

- **Người ghi:** Tech Lead (làn Claude), theo lời PO lúc 19:48 ngày 2026-12-04: gác việc săn lỗi issue #254, cắt `integrate/wave6` từ `be0a413a`, làm nốt 13 mã cuối (WP05-04, WP06-02, WP06-03, WP09-03, WP13-02, WP13-03, WP14-03, WP18-02, WP20-02, WP22-04, WP08-02, WP08-03, WP10-02).
- **Căn cứ:** [PR-breakdown.md](./PR-breakdown.md), [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md), các đặc tả trong thư mục này, và bốn bản khảo sát chỉ đọc đối chiếu đặc tả với mã tại `be0a413a` (làm tối 2026-12-04).
- **Phạm vi:** mọi PR Core vào `integrate/wave6` (tạo tại `be0a413a`, commit đã qua cổng của Wave 5). Không có gì vào `main`, không triển khai production, không công tắc nào được bật.
- **Cách đọc:** mục 1 là những điều Tech Lead tự quyết vì kế hoạch chưa nói rõ hoặc nói khác với mã; **PO có thể đảo bất kỳ điều nào**. Mục 2 là câu hỏi cần PO quyết; trong lúc chờ, Tech Lead dùng lựa chọn chặt hơn và ghi rõ. Mục 3 là trạng thái. Chỗ nào ghi "chưa" thì chưa xong, không được đọc thành xong.
- **Lưu ý về nguồn:** hai file phán quyết của Wave 4 và Wave 5 chưa có trên `integrate/wave6` (PR tài liệu #292 và #303 còn mở). Các bản khảo sát vì vậy dựa vào mã và `docs/database-schema.md`, không dựa vào hai file đó.

## 1. Phán quyết đã áp dụng

### 1.0. Chung

1. **Màn hình của Wave 6 nằm trong Core (`apps/web`), không vào `integrate/wave6-ui`.** Điều này **khác** [PR-breakdown.md](./PR-breakdown.md) và giống phán quyết 1 của Wave 5. Lý do, kiểm tại `be0a413a`: tag Core `v1.46.0` mà repo UI đang đứng trên không có HPDI-Mini, phiếu chăm sóc, cửa đọc chỉ số, người chịu trách nhiệm theo bước; theo ADR 0007 repo UI chỉ nhận mã Core qua một tag, và chưa có gì được vào `main` để gắn tag. Cái giá: khi Core có tag chứa Wave 5 và 6, phần đặt vào Workspace phải làm thêm một lượt. Hệ quả cho WP08-03: xem phán quyết 21 và câu hỏi 2.
2. Mỗi làn chia thành lát nhỏ: một nhánh từ đúng commit gốc, một người làm (Sonnet; màn hình do Codex), Tech Lead tự đọc diff, một reviewer độc lập (Opus), rồi một lượt `ci.yml` chạy tay trên nhánh để có kết quả Postgres thật trước khi mở PR. Cổng đầy đủ (CI Quality Gate và Release Acceptance trên đúng commit) chạy trên nhánh ứng viên `integrate/wave6-candidate`, như Wave 4 và 5.
3. Khung số migration: làn 1 `20261204081000..081900`, làn 2 `082000..082900`, làn 3 `083000..083900`, làn 4 `084000..084900`.
4. Không lát nào sửa `CHANGELOG.md`; changelog viết một lần khi gộp.
5. Issue #254 (lệnh `kcadm` treo khi đọc mật khẩu trong Release Acceptance) **đã gác theo lời PO, chưa sửa**. Mọi lượt Release Acceptance của Wave 6 vẫn có thể đỏ ngẫu nhiên vì lỗi này; một lượt chạy lại xanh không phải là sửa.

### 1.1. Làn 1 — Việc của tôi, ghi chú nhanh, hàng đợi chăm sóc (WP05-04, WP06-02, WP06-03, WP09-03)

6. **Ghi chú thành việc đi qua đường đề xuất do người tạo đã có** (`origin: 'user'`, loại `staff.task.create`), không nới ràng buộc `proposal_id NOT NULL UNIQUE` của `platform.staff_tasks` và không dựng hệ việc thứ hai. Lý do: giữ một động cơ việc, giữ dấu vết duyệt, và đề xuất do người tạo không bao giờ được tính vào tỉ lệ chấp nhận của AI. **Chưa kiểm:** chính sách hiện có có cho người gửi tự duyệt loại việc này hay không; người làm phải xác nhận trên mã trước khi viết, nếu không được thì dừng và báo lại. Cái giá nếu sai: phải thiết kế lại đường tạo việc của lát này.
7. Không nối lịch ngoài (Google, Outlook) trong wave này, đúng như đặc tả WP06-01 chọn; "đồng ý cho đọc lịch" vì thế chưa có gì để hỏi người dùng.
8. Liên kết SOP dùng dữ liệu đã ghim phiên bản của WP11-03 (`domain/playbook/digital-playbook.ts`), vì con trỏ SOP của WP07-02 chưa có tại gốc. Không thêm cột `sop_doc_id` hay `sop_version`.
9. Khoảng trống "kế toán không xem được danh sách việc" mà đặc tả WP06-01 nêu **đã đóng trong mã** (`requireCareStaff({ accountant: true })`); không làm lại.
10. WP09-03: phần CSDL, SLA và CSAT đã có từ Wave 5 sau công tắc `DXOS_CARE_TICKETS`; việc còn lại là màn hình hàng đợi và phần "chủ đề" (câu hỏi 4).

### 1.2. Làn 2 — luồng chè, HRM/ERP, bất thường KPI (WP13-02, WP13-03, WP14-03, WP18-02)

11. **"Lỗ hổng đã tái hiện" nghĩa là: một test viết trước, chạy đỏ trên gốc đúng vì lý do đặc tả nêu.** Đặc tả WP13-01 tìm tám lỗ hổng bằng cách đọc mã, không chạy lỗ hổng nào. Không dựng được test đỏ thì không sửa mã cho lỗ hổng đó. Theo khảo sát: 13-03 (xuất QR hai lần cùng lúc), 13-04 (bốn route tiền chưa hỏi đăng nhập lại) và 13-06 (kiểm thời gian cách ly chỉ đọc 100 dòng nhật ký gần nhất) có đường mã rõ, làm trước trong một lát; 13-05 đã lỗi thời (quy tắc hai người của Wave 4 đã có); 13-07 và 13-08 chỉ là nghi ngờ, không sửa.
12. Sửa 13-06 **không có công tắc**: đây là lỗi an toàn thực phẩm. Sau khi sửa, một lượt hái hoặc một lô trước đây được cho qua sai sẽ bị từ chối đúng. Đây là thay đổi người dùng nhìn thấy và được nêu tên ở đây.
13. Ghi nhận lượt bị từ chối (13-01) nằm sau công tắc mới `DXOS_REJECTION_AUDIT` (mặc định tắt); chi tiết chỉ mang mã và id, không tên người, không số tiền.
14. Hàng đợi cân offline lưu bền (phần còn lại của 13-02) **không làm trong wave này**: nó trái với quy tắc của chính đặc tả rằng giờ cân là giờ máy chủ. Xem câu hỏi 6. Phần được làm: test xác nhận gửi lại cùng `client_id` trong một phiên trả về cùng một phiếu.
15. **WP14-03 chưa có năng lực nào được PO duyệt.** Đặc tả WP14-01/02 ghi "trình PO phê duyệt trước khi thực hiện WP14-03"; không tìm thấy phê duyệt nào trong các file quyết định. Tech Lead không xây năng lực HRM/ERP nào. Việc duy nhất có thể làm mà không cần phê duyệt là một test hợp đồng U11 (tắt một plugin đang có thì trang Core vẫn chạy, dữ liệu plugin còn nguyên), làm sau các lát khác. WP14-03 ở trạng thái "chờ PO" (câu hỏi 1).
16. WP18-02: ngưỡng mẫu tối thiểu lấy đúng số đặc tả WP18-01 đề xuất (20 phiếu, 10 dòng, 5 mẻ) làm hằng số tạm; mọi thứ nằm sau một công tắc mới mặc định tắt; thiếu dữ liệu thì trả `insufficient_evidence`, không vẽ dự báo.

### 1.3. Làn 3 — AI có căn cứ và quyền của chủ thể dữ liệu (WP20-02, WP22-04)

17. **Chatbot từ chối trả lời khi không có ngữ cảnh truy xuất, không có công tắc**, đúng như kế hoạch yêu cầu; nhãn nguồn bịa `'Dữ liệu hệ thống'` bị bỏ. Hôm nay một câu hỏi kỹ thuật hay thị trường không có dữ liệu vẫn được mô hình trả lời từ trí nhớ kèm nhãn nguồn đó; sau khi sửa là một câu từ chối cố định, không nguồn. HTX chưa có tài liệu nào sẽ không còn nhận câu trả lời kỹ thuật. Lỗi khi truy xuất không được trả thành "không có dữ liệu": trả theo đường "tạm thời chưa phục vụ được". Xem câu hỏi 12.
18. Mô hình `general` của `disease-api`: ghim SHA-256 lúc khởi động như mô hình chè đang làm; không tự đặt ngưỡng `uncertain` vì không có căn cứ đo.
19. Không đặt số ngày lưu giữ nào (mọi giá trị trong WP22-03 còn chờ pháp lý ký). Hai lượt dọn đang chạy (tin nhắn 90 ngày, yêu cầu chăm sóc 7 ngày) giữ nguyên khi công tắc tắt.
20. Khảo sát cho thấy `LegalHoldPort` có adapter Postgres thật nhưng **chưa đường xoá nào gọi nó**. Lời gọi `assertNotHeld` được thêm vào các đường xoá sau công tắc `DXOS_DATA_LIFECYCLE` (đã có, mặc định tắt); tắt công tắc thì không gì đổi.

### 1.4. Làn 4 — màn hình (WP08-02, WP08-03, WP10-02 và khung cho làn 1, 2)

21. WP08-03 trong Core chỉ dựng được **khung đặt hai thẻ cạnh nhau**: mã Vitality chỉ có ở repo UI (ADR 0007, quyết định 3). Thẻ HPDI-Mini là thẻ thật; ô Vitality trong Core hiện trạng thái "chưa có ở bản này", không số, không điểm mặc định. WP08-03 **chưa xong** cho tới khi repo UI nhận một tag Core chứa khung này.
22. Thẻ KPI của Action Hub đọc bảng giám đốc đang có, kèm nguồn gốc dữ liệu; **không đọc sổ chỉ số** (PO mục 11: sổ chỉ số chỉ chạy bóng, không lên Dashboard; test kiến trúc `metric-shadow-isolation` giữ điều đó).
23. Hai công tắc mới `DXOS_ACTION_HUB` và `DXOS_DX_JOURNEY`, mặc định tắt. DX Journey không bao giờ tự cài plugin và không sinh khuyến nghị bằng LLM.

## 2. Câu hỏi cần PO quyết (đang dùng lựa chọn chặt hơn)

| # | Câu hỏi | Đang tạm làm |
|---|---|---|
| 1 | **WP14-02:** PO có duyệt ma trận Build/Integrate/Defer như đặc tả viết không (hoãn `org-hrm`, `org-erp`, `coop-ledger`, `coop-finance` khỏi pilot)? Tài liệu cũ `docs/specs/2026-12-02-enterprise-hrm-erp-plugins-design.md` ghi "Đã duyệt" việc xây hai plugin; hai bên trái nhau. | Không xây gì cho WP14-03. |
| 2 | **Vitality và WP08-03:** chấp nhận khung trong Core với ô Vitality để trống có nhãn, phần ghép thật chờ repo UI nhận tag Core? | Có, như phán quyết 21. |
| 3 | **WP05-04:** "bằng chứng bắt buộc" khi hoàn thành và khi giao lại là gì? | Giao lại bắt buộc chọn một lý do theo mã; hoàn thành bắt buộc có `outcome_vi`. Không đòi tệp đính kèm. |
| 4 | **WP09-03:** "chủ đề" của phiếu chăm sóc là gì? Hiện phiếu không có cột chủ đề. | Dùng `handoff_reason` của phiên chat làm chủ đề; không thêm cột. |
| 5 | **Zalo "đã xác minh":** hiện người chưa liên kết vẫn mở được phiên chăm sóc bằng `mua <HTX>` (có kiểm chữ ký, cửa sổ thời gian, chống lặp). Có siết thành "chỉ người đã liên kết" không? | Giữ hành vi hiện tại. |
| 6 | **Cân offline lưu bền:** phiếu cân offline giữ giờ nào, và khi gửi lại mà giá hoặc thời gian cách ly đã đổi thì xử lý ra sao? | Không làm. |
| 7 | **WP18-02:** ngưỡng mẫu tối thiểu 20/10/5 có đúng ý PO? | Dùng 20/10/5, sau công tắc tắt. |
| 8 | **WP20-02:** chatbot có được quy đổi tiền/tỉ giá bằng phép tính xác định từ tỉ giá đã lưu không? | Không: câu hỏi tiền, tỉ giá, thuế nhận câu từ chối cố định. Đơn vị khối lượng thì tính xác định. |
| 9 | **WP20-02:** thế nào là "lời khuyên không an toàn" trong chế độ kỹ thuật (liều lượng, pha trộn, hoạt chất cấm)? | Chưa làm lát này; chờ chính sách. |
| 10 | **WP22-04:** ai được duyệt một yêu cầu xoá và chứng minh danh tính chủ thể thế nào; xử lý bản sao lưu; có đóng dấu chìm lên file xuất không; lịch lưu giữ. | Chỉ làm cơ chế (sổ yêu cầu, chặn theo lệnh giữ, xuất theo phân loại); quản lý duyệt; không dấu chìm; không số ngày. |
| 11 | **WP08-02 / WP10-02:** ngưỡng "cũ" của thẻ KPI; nội dung hàng đợi của nông hộ; cái gì được tính là bằng chứng trục P và D. | Chưa làm các phần phụ thuộc. |
| 12 | **WP20-02:** chatbot từ chối khi không có ngữ cảnh là mặc định, không công tắc (phán quyết 17). PO có muốn một công tắc không? | Không công tắc. |

## 3. Trạng thái lúc 20:00 ngày 2026-12-04

- `integrate/wave6` = `be0a413a`. Chưa có `integrate/wave6-candidate`. Chưa PR nào được mở. **Chưa mã nào của Wave 6 được gộp, chưa mã nào được kiểm trên Postgres thật.**
- Khảo sát: xong cả bốn làn (chỉ đọc).

| Làn | Lát | Nhánh | Trạng thái |
|---|---|---|---|
| 2 | Ba lỗ hổng luồng chè (13-03, 13-06, 13-04) | `fix/w6-tea-flow-gaps` | đang làm |
| 3 | Chatbot từ chối khi không có ngữ cảnh, bỏ nguồn bịa | `fix/w6-chatbot-abstain-no-context` | đang làm |
| 1, 2, 3, 4 | Các lát còn lại | chưa tạo | chưa bắt đầu |

- Chưa bắt đầu: toàn bộ làn 1 và làn 4; ghi nhận lượt bị từ chối, hồi quy U03–U06, bất thường KPI (làn 2); bộ đánh giá chatbot, đơn vị xác định, ghim mô hình `general`, sổ yêu cầu chủ thể dữ liệu, chặn theo lệnh giữ, xuất theo phân loại, bộ test âm P0 (làn 3).
- Cần người thật, không làm được bằng mã: UAT U03–U06, U07, U08, U11, U13; thử nghiệm với người dùng chính của WP06-03; chữ ký Growth Gate của WP10-03; số đo độ trễ và chi phí trên mô hình thật.

## 4. Lỗ hổng đã biết, chưa xử lý

- Issue #254 còn mở (phán quyết 5).
- `BulletinView.tsx` dùng cùng nhãn nguồn `'Dữ liệu hệ thống'` cho bản tin; ngoài phạm vi WP20-02, chưa sửa.
- Các đường xoá đang chạy hôm nay (xoá tin nhắn khi huỷ liên kết, dọn 90 ngày, dọn 7 ngày, xoá nhật ký, xoá thửa, xoá ảnh) chưa hỏi lệnh giữ pháp lý cho tới khi lát của phán quyết 20 được gộp và công tắc được bật.
- Bộ phân loại của mô-đun xuất dùng tên `RESTRICTED`, phân loại tài liệu dùng `SECRET`; chưa thống nhất.
