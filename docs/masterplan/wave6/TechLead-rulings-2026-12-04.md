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

### 1.5. Phán quyết thêm trong lúc làm (sau 20:00)

24. **Chế độ kỹ thuật của chatbot chỉ gọi mô hình khi có ít nhất một đoạn tài liệu truy xuất được.** Chỉ có ghi chú "tài liệu không đọc được" thì vẫn từ chối. Nếu sai: người dùng không còn được báo trong chat rằng một bản quét không đọc được.
25. **"Bằng chứng" của WP05-04** (chờ câu hỏi 3): giao lại phải chọn một mã lý do trong danh sách cố định (`absence`, `workload`, `wrong_person`, `role_change`, `left_cooperative`), không nhận chữ tự do; hoàn thành phải có `outcome_vi` 1..300 ký tự (theo CHECK của cột đang có, không phải 500 như bản giao việc). Cả hai chỉ áp dụng khi `DXOS_STAFF_TASK_HANDOVER` bật; không thêm công tắc. **Hệ quả:** bật công tắc đó khi màn hình chưa gửi lý do và kết quả thì nút "Xong" và hộp giao lại hiện tại sẽ bị từ chối 400; lát này chỉ vào nhánh ứng viên cùng lúc với lát màn hình My Work.
26. **Lát bất thường (WP18-02) chỉ làm hai tín hiệu** (tỉ lệ phiếu cân bị huỷ, tỉ lệ mẻ ngoài khoảng), sau công tắc mới `DXOS_ANOMALY_DRILLDOWN`. Không kết luận "bất thường", không nêu nguyên nhân, không dự báo; so sánh = cùng công thức trên khoảng liền trước dài bằng nhau; dưới mẫu tối thiểu thì không tính tỉ lệ; không chia theo hộ; không có số tiền.
27. **Mô hình `general`: kiểm băm đạt thì nạp, không đạt thì không phục vụ** (503 kèm lý do), không có chế độ "nạp nhưng gắn nhãn chưa kiểm", **không sau công tắc** vì đây là kiểm toàn vẹn. Hệ quả triển khai: bản cài nhận mã mới mà giữ thư mục `ai-models/` cũ thiếu `general/registry.json` sẽ mất chẩn đoán bằng mô hình chung cho tới khi cập nhật thư mục (tệp có trong kho và trong gói phát hành). Xem câu hỏi 15.
28. **Xoá ghi chú nhanh là lưu trữ, không xoá cứng** (không mở thêm đường xoá nào trước khi có chặn theo lệnh giữ). Hệ quả: chữ của một ghi chú chưa xoá được; lát xoá/lưu giữ sau này phải tính bảng `platform.user_quick_notes`.
29. **Bước quét bí mật báo nhầm.** Từ 20:10 mọi lượt CI đỏ ở bước gitleaks. Nguyên nhân đã xác định bằng một lượt chẩn đoán (nhánh tạm `ci/w6-diag-gitleaks-verbose`, lượt 47342645987, đã xoá nhánh): luật `generic-api-key` bắt một dòng đặt tên thẻ KPI (trường tên `key`, giá trị là một chuỗi 25 ký tự có chữ số) ở `apps/web/src/domain/action-hub/kpi-cards.ts:37`, commit `62a988e0` của nhánh `feat/w6-action-hub-read`. Đó là tên một thẻ KPI, không phải bí mật. Vì bước quét đọc mọi commit của mọi nhánh, một nhánh làm đỏ tất cả. Không thêm gì vào `.gitleaksignore` (lệnh PO). Trường được đổi tên `key` → `id` trong nhánh. Commit cũ vẫn còn trên nhánh: gỡ nó cần viết lại lịch sử nhánh (đẩy đè), việc này **chưa làm** và chờ lời PO (câu hỏi 14). Cho tới lúc đó bước quét bí mật vẫn đỏ ở mọi lượt, các job khác không bị ảnh hưởng. **Bổ sung 21:24:** từ lượt lúc 20:33 bước quét báo 2 dòng thay vì 1. Dòng thứ hai nhiều khả năng do chính tài liệu này: commit `446edde2` (20:30) của nhánh `docs/w6-techlead-rulings` đã chép nguyên văn dòng bị bắt vào phán quyết này (lượt 20:25 còn báo 1, lượt 20:33 báo 2, và trong khoảng đó không commit nào khác thêm chuỗi ấy; chưa chạy được gitleaks ở chế độ chi tiết để khẳng định). Câu chép đã được viết lại; commit cũ vẫn nằm trong lịch sử nhánh tài liệu, nên câu hỏi 14 giờ gồm hai nhánh.
30. **Nhật ký lượt bị từ chối (WP13-02):** `POST /api/lots` từ chối `WITHDRAWAL_NOT_PASSED` bằng `DomainError` thường, nên mã được đọc từ tiền tố của thông báo để vẫn ghi sự kiện; câu trả lời giữ nguyên `DOMAIN_ERROR`. Chi tiết sự kiện chỉ nhận id đúng dạng cuid. Không ghi: lượt từ chối khi thực thi đề xuất của tác tử, thao tác trên Telegram, route gọi bằng token dịch vụ không có phiên người dùng.
31. **Chặn xoá theo lệnh giữ (phán quyết 20) phải nguyên tử:** kiểm lệnh giữ và xoá trong cùng một câu lệnh hoặc cùng một giao dịch có khoá, để một lệnh giữ đặt đúng lúc đó không bị lọt. Khi không đọc được lệnh giữ thì giữ dữ liệu và báo cho người dùng. Tắt `DXOS_DATA_LIFECYCLE` thì đường xoá không hỏi lệnh giữ (câu hỏi 13).
32. **Câu kết quả của việc (`staff_tasks.outcome_vi`) bị che trong nhật ký kiểm toán** (`audit.redact_row`), migration `20261204081100`, xếp sau và dựng trên migration ghi chú `20261204081000` vì cả hai thay cùng hai hàm kiểm toán. Mọi migration sau này thay hai hàm đó phải bắt đầu từ thân mới nhất.
33. **Nguồn gốc dữ liệu trên Action Hub:** bản cài demo thì mọi mục là `synthetic`; ngoài ra việc và phiếu chăm sóc mang cột của chính nó (trống là `insufficient_evidence`), đề xuất, cảnh báo và thẻ có giá trị là `real`, thẻ không có giá trị là `insufficient_evidence`.
34. **Wave 6 không làm bộ quy đổi đơn vị cho chatbot.** Chế độ hợp tác xã hiện đã bỏ mọi con số không có trong ảnh chụp số liệu hoặc trong câu hỏi; bộ đánh giá (WP20-02) chứng minh điều đó trên 12 ca về số. Nếu sai: câu trả lời cần đổi đơn vị (kg sang tấn) sẽ bị cắt số thay vì được tính.
35. **DX Journey (WP10-02):** chưa có nguồn đo bằng chứng trục P và trục D (câu hỏi 11), nên cổng tăng trưởng luôn từ chối quyết định `integrate` và chỉ ghi `hold` hoặc `stop`. Chỉ số của một quick win do quản lý tự nhập, vì sổ chỉ số (MetricRegistry) mới chạy ở chế độ bóng và không được nhập ở nơi khác. Nếu sai: không hợp tác xã nào qua được cổng cho tới khi PO nói cái gì được tính là bằng chứng.
36. **Action Hub đặt ở đầu các trang tổng quan hiện có** của quản lý, cán bộ, kế toán và ở chế độ không ứng dụng, chỉ khi `DXOS_ACTION_HUB` bật; mọi thứ đang có giữ nguyên ở bên dưới; trang của nông hộ không đụng tới.
37. **Hàng đợi chăm sóc (WP09-03):** các trường thêm cho danh sách phiếu (chủ đề, kênh, nhãn khách, tên người phụ trách, điểm hài lòng, nguồn gốc dữ liệu), bộ lọc theo chủ đề và route đếm đầu hàng đợi đều nằm sau công tắc sẵn có `DXOS_CARE_TICKETS`; không thêm công tắc, không thêm bảng. Nhãn khách chỉ là thứ danh sách hội thoại hiện đã cho cùng vai trò xem. Luồng U07 được kiểm trên Postgres trong cùng lát.
38. **Mục tiêu của một việc chưa hiện trên Action Hub:** phần đọc chỉ trả mã mục tiêu, không có tên; không hiện mã thô cho người dùng. Việc cần làm sau: phần đọc trả thêm tên mục tiêu. Nếu sai: đặc tả WP08-01 (mỗi việc gắn một mục tiêu) chưa được đáp ứng trên màn hình.
39. **Các bài kiểm bố cục bằng Playwright của Wave 6 là bài chạy tay** trên một stack đang chạy (CI liệt kê bài theo đường dẫn và hiện không chạy bài bố cục nào, kể cả `appshell.spec.ts`). Hệ quả: chưa ai nhìn màn hình thật ở 390 và 1440, sáng và tối. Trước khi dựng nhánh ứng viên sẽ thêm một job CI riêng bật các công tắc Wave 6, chạy các bài bố cục và lưu ảnh chụp; cho tới lúc đó mục "kiểm hiển thị" của mọi lát màn hình là **chưa làm**.
40. **Ghi chú thành việc (WP06-02): chỉ thành việc của chính người ghi.** `staff.task.create` có mức rủi ro `medium` nên theo chính sách hiện có người gửi không tự duyệt được; không sửa chính sách. Thêm đúng một loại hành động mới `staff.task.self` (rủi ro thấp, không tiền, không an toàn thực phẩm, chỉ do người dùng khởi tạo, người duyệt = người gửi = người nhận việc; tác tử và chế độ tự chạy không dùng được). Giao việc đó cho người khác là thao tác giao lại sẵn có của quản lý (có mã lý do). `proposal_id` của bảng việc giữ nguyên bắt buộc và duy nhất. Nếu sai: một người có thể tự tạo việc cho mình mà không ai duyệt (chỉ cho chính mình, không tiền).
41. **"Chuẩn hoàn thành" của việc sinh từ ghi chú lưu vào cột `note_vi` sẵn có**, không thêm cột chữ tự do mới (cột mới đòi thay hai hàm kiểm toán lần thứ tư trong cùng wave). Máy chủ không tự chép nội dung ghi chú sang việc: người dùng xác nhận tiêu đề và chuẩn hoàn thành.
42. **Tên người phụ trách trong hàng đợi chăm sóc (WP09-03):** quản lý thấy tên người phụ trách của mọi phiếu; cán bộ chỉ thấy tên ở phiếu của chính mình, phiếu khác để trống (mã người phụ trách mà danh sách vốn đã trả thì giữ nguyên). Lý do: danh bạ nhân sự hiện chỉ quản lý đọc được, chưa route nào cho cán bộ xem tên đồng nghiệp. Tra tên chờ tối đa 2 giây; danh bạ không trả lời thì tên để trống, danh sách vẫn trả. Nếu sai: cán bộ không thấy tên đồng nghiệp đang giữ phiếu; mở rộng chỉ là một dòng.
43. **Nối hành động cho bất thường KPI (WP18-02, "open action/owner") tạm dừng, chưa viết dòng mã nào.** Người viết dừng đúng luật vì ba chỗ trong mã: loại `staff.task.create` chỉ nhận đề xuất do tác tử gửi (`origins: ['agent']`), mở cho người dùng thì bất kỳ quản lý nào cũng tạo được việc có chữ tự do qua cửa MCP; loại này không mang được mã giả thuyết để chống trùng; và việc không thuộc bước pilot chỉ giao được cho quản lý hoặc cán bộ, trong khi tín hiệu tỉ lệ huỷ phiếu có chủ là kế toán. Cả ba đều là đổi hành vi của một loại hành động đang chạy, nên chờ PO (câu hỏi 20). Phần khoan sâu vẫn nêu việc kiểm chứng và vai phụ trách dưới dạng mô tả.
44. **Liên kết SOP từ việc (WP06-03) chưa làm; chỉ làm bài kiểm "không lưu dữ liệu nhạy cảm trong trình duyệt".** Con trỏ SOP của WP07-02 chưa tồn tại. Thứ duy nhất có là sáu SOP mẫu trong `domain/playbook/digital-playbook.ts` (đều ghi `synthetic`, chưa nơi nào trong ứng dụng dùng), và mã bước của chúng (`weighing.leaf_receipt`, `settlement.period_close_k3`…) không khớp mã bước pilot `S1`–`S10` của việc. Ghép bước nào với SOP nào là quyết định nội dung, không tự đặt (câu hỏi 21).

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
| 13 | **WP22-04, lệnh giữ khi công tắc tắt:** khi `DXOS_DATA_LIFECYCLE` tắt, đường xoá có vẫn phải hỏi lệnh giữ không? Ghi chú trong `createLegalHoldPort` nói lệnh giữ "không bao giờ mở khi lỗi", còn nguyên tắc chung là tắt công tắc thì không gì đổi. | Tắt công tắc thì không hỏi lệnh giữ (không thêm truy vấn, không thêm kiểu lỗi mới cho đường xoá đang chạy). |
| 14 | **Bước quét bí mật (phán quyết 29):** PO cho phép viết lại lịch sử của riêng nhánh chưa gộp `feat/w6-action-hub-read` (đẩy đè) để gỡ commit bị báo nhầm, hay cho thêm vào `.gitleaksignore`? Từ 20:30 còn một commit thứ hai cùng loại, `446edde2` trên nhánh tài liệu `docs/w6-techlead-rulings` (lỗi của người điều phối: chép nguyên văn dòng bị bắt vào tài liệu), nên phải viết lại lịch sử hai nhánh hoặc thêm hai dòng. | Chưa làm cả hai; bước quét bí mật đỏ ở mọi lượt CI. |
| 15 | **WP20-02, mô hình `general`:** chấp nhận kiểm băm không sau công tắc (phán quyết 27), kèm việc bản cài phải có `ai-models/general/registry.json`? | Có, không công tắc. |
| 16 | **WP20-02, chế độ thị trường và kỹ thuật:** câu trả lời ở hai chế độ này được phát dần từng chữ và không qua bước kiểm số như chế độ hợp tác xã. Áp bước kiểm số thì mất phát dần (phải chờ đủ câu mới hiện). PO chọn bên nào? | Giữ phát dần, không kiểm số ở hai chế độ này; đã ghi trong báo cáo đánh giá. |
| 17 | **Nhãn nguồn gốc dữ liệu:** một bản cài dev chạy dữ liệu sinh bằng `make demo-data` vẫn được ghi là `real`, trừ khi đặt `DXOS_DEMO_REALM=1`. Có cần một dấu riêng cho dữ liệu sinh không? | Không thêm dấu; dựa vào `DXOS_DEMO_REALM`. |
| 18 | **WP06-02, ghi chú thành việc:** chấp nhận "chỉ thành việc của chính mình, tự duyệt theo luật rủi ro thấp sẵn có" (phán quyết 40)? Hay một ghi chú phải được giao thẳng cho người khác, và khi đó ai duyệt? | Chỉ cho chính mình; giao cho người khác bằng thao tác giao lại của quản lý. |
| 19 | **Kiểm hiển thị màn hình Wave 6:** PO chấp nhận bằng chứng là ảnh chụp từ một job CI riêng (bật công tắc Wave 6), hay cần chạy trên stack của anh? | Sẽ dựng job CI riêng; chưa có ảnh nào. |
| 20 | **WP18-02, mở việc kiểm chứng từ màn khoan sâu:** có cho quản lý (người, không phải tác tử) tạo một việc kiểm chứng giao cho người có tên, kể cả kế toán, không? Việc đó đòi mở loại `staff.task.create` cho người dùng gửi; theo chính sách hiện có thì người gửi không tự duyệt, nên hợp tác xã chỉ có một quản lý sẽ không có ai duyệt. | Chưa làm (phán quyết 43); khoan sâu chỉ mô tả việc kiểm chứng và vai phụ trách. |
| 21 | **WP06-03, liên kết SOP:** bước pilot nào (`S1`–`S10`) ứng với SOP nào trong sáu SOP mẫu, và có cho người dùng xem nội dung SOP mẫu (đang ghi `synthetic`) không? | Chưa làm (phán quyết 44). |

## 3. Trạng thái lúc 21:14 ngày 2026-12-04

- `integrate/wave6` = `be0a413a`. Chưa có `integrate/wave6-candidate`. **Chưa PR lát nào được mở, chưa mã nào của Wave 6 được gộp.**
- Ba lượt CI đã xong (ba dòng đầu bảng): 21 trên 22 job xanh, kể cả các bộ Postgres thật; job còn lại là bước quét bí mật, đỏ vì dòng báo nhầm đã biết (log ghi "leaks found: 1"). Mười một lượt khác đang chạy hoặc xếp hàng, nên các lát đó chưa có kết quả trên Postgres thật.
- **Bước quét bí mật đỏ ở mọi lượt CI** (phán quyết 29, câu hỏi 14). Vì vậy chưa mở PR lát nào.
- Mỗi lát: Sonnet viết (màn hình do Codex viết), người điều phối đọc diff, Opus duyệt độc lập, sửa theo vòng, duyệt lại phần sửa, rồi mới chạy CI trên đúng commit.

| Làn | Lát | Nhánh | Đầu nhánh | Duyệt | CI |
|---|---|---|---|---|---|
| 3 | Chatbot từ chối khi không có ngữ cảnh | `fix/w6-chatbot-abstain-no-context` | `592af1b2` | đạt sau 1 vòng sửa | lượt 47341086205 xong: chỉ bước quét bí mật đỏ (báo nhầm đã biết) |
| 2 | Ba lỗ hổng luồng chè (13-03, 13-06, 13-04) | `fix/w6-tea-flow-gaps` | `2fe7aa8c` | đạt sau 1 vòng sửa | lượt 47343196527 xong: chỉ bước quét bí mật đỏ (báo nhầm đã biết) |
| 3 | Ghim băm mô hình `general` | `feat/w6-disease-general-pin` | `ac601cc1` | đạt sau 2 vòng sửa | lượt 47343428946 xong: chỉ bước quét bí mật đỏ (báo nhầm đã biết); job `Lint FastAPI` (có bước pytest của `disease-api`) xanh |
| 1 | Sổ ghi chú nhanh | `feat/w6-notes-store` | `6329003b` | đạt sau 1 vòng sửa | lượt 47344013471 đang chạy |
| 2 | Nhật ký lượt bị từ chối | `feat/w6-rejection-audit` | `f11dc62e` | đạt sau 1 vòng sửa | lượt 47344286180 đang chạy |
| 1 | My Work: liên kết nguồn, lý do giao lại, kết quả | `feat/w6-mywork-evidence` | `be9e4e0c` | đạt sau 2 vòng sửa | lượt 47346477835 xếp hàng |
| 4 | Action Hub (đọc) | `feat/w6-action-hub-read` | `29f902f9` | đạt sau 2 vòng sửa | lượt 47346425124 xếp hàng |
| 2 | Khoan sâu hai tín hiệu bất thường | `feat/w6-anomaly-drilldown` | `734f3ed5` | đạt sau 2 vòng sửa | lượt 47346431709 xếp hàng (câu SQL chưa từng chạy) |
| 3 | Chặn xoá theo lệnh giữ | `feat/w6-hold-guard-delete-paths` | `413f1d73` | đạt sau 2 vòng sửa | lượt 47347415595 xếp hàng |
| 3 | Bộ đánh giá chatbot (38 ca, mô hình giả) | `test/w6-chatbot-eval-set` | `5dd65aa4` | đạt sau 1 vòng sửa và hai chỗ sửa câu chữ | lượt 47348740795 xếp hàng |
| 2 | Hồi quy U03–U06 và thử lại phiếu cân | `test/w6-tea-flow-regression` | `ca3a9a58` | đạt sau 1 vòng sửa | lượt 47349028188 xếp hàng |
| 3 | Sổ yêu cầu của chủ thể dữ liệu | `feat/w6-dsr-request-store` | `5346ccf8` | đạt sau 1 vòng sửa | lượt 47351172326 xếp hàng (migration và bộ kiểm bố cục cơ sở dữ liệu chưa từng chạy) |
| 4 | DX Journey (sổ lịch sử, luật, hai route) | `feat/w6-dx-journey-backend` | `d49dd9a2` | đạt sau 2 vòng sửa | lượt 47351772542 xếp hàng (migration và bộ Postgres chưa từng chạy) |
| 4 | Màn hình Action Hub, khung HPDI-Mini / Vitality (Codex) | `feat/w6-action-hub-screen` | `006857fc` | đạt sau 2 vòng sửa | lượt 47351542698 xếp hàng; chưa ai nhìn màn hình thật |
| 1 | Hàng đợi chăm sóc (WP09-03) và luồng U07 | `feat/w6-care-queue-api` | `fff68ba1` | chưa đạt, đang sửa vòng 1 | chưa chạy |
| 1 | Ghi chú thành việc (WP06-02) | `feat/w6-note-to-task` | đang viết | chưa | chưa |

- Điểm còn mở trong các lát đã đạt (mức nhẹ, chưa sửa): độ dài câu kết quả của việc đếm theo đơn vị UTF-16 (chặt hơn cột); gửi `/stop` lần hai làm mất câu báo lỗi mới; thẻ huỷ liên kết trên web (Telegram, Zalo) chưa hiện câu thông báo giữ dữ liệu; câu trả lời dạng danh sách đánh số của chatbot bị mất số thứ tự; bộ hồi quy luồng chè khôi phục biến môi trường ngoài khối `finally`.
- Chưa bắt đầu: bộ nối lịch, liên kết SOP (làn 1); test hợp đồng tắt plugin U11 (chờ câu hỏi 1), nối hành động cho bất thường (làn 2); chặn lời khuyên không an toàn (chờ câu hỏi 9), xuất theo phân loại, bộ test âm P0 (làn 3); các màn hình còn lại: DX Journey, My Work, hàng đợi chăm sóc, khoan sâu bất thường, ghi chú, kiểm a11y/390/tối (làn 4); phần đọc của Action Hub trả tên mục tiêu (phán quyết 38); job CI chụp ảnh màn hình (phán quyết 39).
- Thứ tự bắt buộc khi dựng nhánh ứng viên: ghi chú → My Work → {DX Journey, ghi chú thành việc} (cùng thay hai hàm kiểm toán hoặc cùng sửa bảng việc); Action Hub đọc → {màn hình, hàng đợi chăm sóc}; chatbot từ chối → bộ đánh giá; luồng chè + nhật ký từ chối → hồi quy; chặn xoá theo lệnh giữ phải vào cùng nhánh ứng viên với sổ yêu cầu (khoá `FOR SHARE` của sổ chỉ có tác dụng khi `placeHold` có khoá của lát kia).
- Chỗ các lát chạm cùng tệp, phải gỡ khi dựng nhánh ứng viên: danh sách công tắc (manifest, tệp env mẫu, compose), dòng export của `scripts/db-integration.sh`, `pack-paths.test.ts`, bảng `telegram/coverage.ts`, các số chốt (`modelsIn('core')`, `moved_tables()`), danh sách `PARTIAL_INDEX_DROPS`, hai hàm kiểm toán (phán quyết 32).
- Cần người thật, không làm được bằng mã: UAT U03–U06, U07, U08, U11, U13; thử nghiệm với người dùng chính của WP06-03; chữ ký Growth Gate của WP10-03; số đo độ trễ và chi phí trên mô hình thật.

## 4. Lỗ hổng đã biết, chưa xử lý

- Issue #254 còn mở (phán quyết 5). Lượt chẩn đoán Builder Smoke ở repo UI (47337360262, đã giải phóng thêm đĩa) vẫn hết giờ ở bước "Builder Smoke Test": dung lượng đĩa không phải nguyên nhân (hoặc không phải nguyên nhân duy nhất).
- Chatbot, chế độ thị trường và kỹ thuật: "nguồn" hiển thị là dòng "Nguồn:" do mô hình tự viết, không đối chiếu với dữ liệu đã truy xuất (mô hình bỏ dòng đó thì không có nguồn; viết nguồn bịa thì nguồn bịa đi thẳng ra người dùng). Bộ đánh giá WP20-02 phát hiện, ghi trong `WP20-02-chatbot-eval-report.md` mục 5; chưa sửa.
- Chatbot, chế độ hợp tác xã: câu trả lời dạng danh sách đánh số bị mất số thứ tự (nội dung giữ nguyên); chưa sửa.
- `BulletinView.tsx` dùng cùng nhãn nguồn `'Dữ liệu hệ thống'` cho bản tin; ngoài phạm vi WP20-02, chưa sửa.
- Các đường xoá đang chạy hôm nay (xoá tin nhắn khi huỷ liên kết, dọn 90 ngày, dọn 7 ngày, xoá nhật ký, xoá thửa, xoá ảnh) chưa hỏi lệnh giữ pháp lý cho tới khi lát của phán quyết 20 được gộp và công tắc được bật.
- Khoá `FOR SHARE` trên dòng hợp tác xã (sổ yêu cầu của chủ thể dữ liệu, và các đường xoá của lát chặn xoá theo lệnh giữ) có thể gặp khoá chết hiếm với một giao dịch khác ghi một dòng có kiểm toán rồi mới cập nhật `htx_profiles`: Postgres huỷ một bên, người gọi nhận 500 thay vì 409 hoặc 503; không có dữ liệu sai được ghi. Người duyệt phát hiện, chưa sửa.
- Bộ phân loại của mô-đun xuất dùng tên `RESTRICTED`, phân loại tài liệu dùng `SECRET`; chưa thống nhất.
