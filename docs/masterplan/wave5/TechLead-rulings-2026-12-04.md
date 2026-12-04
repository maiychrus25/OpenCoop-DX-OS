<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Wave 5 — Phán quyết của Tech Lead và câu hỏi còn mở (2026-12-04)

- **Người ghi:** Tech Lead (làn Claude), theo lời PO trưa 2026-12-04: làm tiếp 15 task Wave 5 sau khi xong Wave 4, không cần chờ PO duyệt từng bước.
- **Căn cứ:** [PR-breakdown.md](./PR-breakdown.md), [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md), [phán quyết Wave 4](../wave4/TechLead-rulings-2026-12-04.md).
- **Phạm vi:** bốn làn "Claude Dev 1–4" của Wave 5. Mọi PR Core vào `integrate/wave5` (tạo từ `c00f98df`, commit đã qua cổng của Wave 4). Không có gì vào `main`, không triển khai production, không công tắc nào được bật.
- **Cách đọc:** mục 1 là những điều Tech Lead đã tự quyết vì kế hoạch chưa nói rõ; **PO có thể đảo bất kỳ điều nào**. Mục 2 là câu hỏi cần PO quyết; trong lúc chờ, Tech Lead dùng một giá trị tạm và ghi rõ. Mục 3 là trạng thái. Chỗ nào ghi "chưa" thì chưa xong, không được đọc thành xong.

## 1. Phán quyết đã áp dụng

### 1.0. Chung cho cả bốn làn

1. **Màn hình của Wave 5 nằm trong Core (`apps/web`), không vào `integrate/wave5-ui`.** Điều này **khác** [PR-breakdown.md](./PR-breakdown.md). Lý do: repo UI Workspace đang đứng trên Core 1.46.0 và, theo ADR 0007, chỉ nhận mã Core qua một tag; API của Wave 5 chưa có trong tag nào, nên màn hình đặt ở repo UI sẽ không gọi được gì. Cái giá: khi Core có tag chứa Wave 5, phần đặt vào Workspace phải làm thêm một lượt. Hai việc **không làm được trong wave này** vì lý do đó: đặt HPDI-Mini vào Workspace, và mọi màn hình cần dữ liệu Wave 5 bên repo UI (trừ dải nhãn "chỉ là bản nháp" của trình soạn workflow, không cần API mới).
2. Mỗi làn chia thành lát nhỏ, mỗi lát một nhánh từ đúng commit gốc (hoặc từ lát trước của chính làn đó), một người làm, một reviewer độc lập, rồi một lượt `ci.yml` trên nhánh để có kết quả Postgres thật trước khi mở PR. Cổng đầy đủ (CI Quality Gate và Release Acceptance trên đúng commit) chạy trên nhánh ứng viên của Wave 5, như Wave 4.
3. Khung số migration mỗi làn: làn 1 `20261204071000..071900`, làn 2 `072000..072900`, làn 3 `073000..073900`, làn 4 `074000..074900`.
4. Không lát nào sửa `CHANGELOG.md`; changelog viết một lần khi gộp, để các làn không xung đột.

### 1.1. Làn 1 — độ tin cậy của workflow và Chăm sóc → Phiếu → Việc (WP12-02..04, WP09-01 BE, WP09-02)

5. **Sổ lượt chạy không có công tắc.** Nó sửa hai lỗi đã ghi (sập sau khi nhận việc thì mất sự kiện; gửi lại toàn bộ thông báo sau khi mới gửi được một phần). Điều kiện đi kèm: **không bao giờ chặt hơn hay mất nhiều hơn hiện nay**; mọi test cũ của `WorkflowCoreService` và route workflow phải xanh mà không đổi assertion nào.
6. **Ngưỡng bỏ cuộc là 12 lần lỗi, không phải 5** như bản kế hoạch: bộ phát outbox hiện nay giao lại tới 12 lần, nên sổ không được bỏ sớm hơn.
7. **Chỉ lỗi thật mới tính vào ngưỡng.** Reviewer chỉ ra: nếu đếm theo số lần nhận việc thì 11 lần "bỏ qua" hay "hết hạn mức" rồi một lỗi thoáng qua sẽ thành dead letter, trong khi mã cũ vẫn chạy lại. Tech Lead quyết thêm cột `failures`, chỉ tăng khi lỗi; `attempts` vẫn là số lần nhận việc và là số chống ghi đè. Cái giá nếu sai: thừa một cột.
8. Ngữ nghĩa giao là **ít nhất một lần cho mỗi bước thông báo**; không nơi nào được viết "đúng một lần". Một lượt chạy lâu hơn hạn giữ 300 giây có thể gửi lặp một bước; không bao giờ gửi thiếu.
9. Sổ chỉ lưu `error_code` (mã hoặc tên lỗi), không lưu thông điệp lỗi. Không thêm cột `correlation_id` vào `core.outbox`; mã tương quan được suy ra (`outbox:<event_id>` hoặc `schedule:<op>:<ngày>`).
10. Bộ quét chạy lại nằm sau công tắc mới `DXOS_WORKFLOW_RETRY` (mặc định tắt). Khi chạy lại một việc theo lịch của ngày cũ, **không được gửi số liệu hôm nay dưới khoá của hôm qua**: hoặc cửa sổ dữ liệu đi theo ngày được chạy lại, hoặc lượt đó kết thúc là "bỏ qua".
11. API xem lượt chạy nằm sau `DXOS_WORKFLOW_RUNS`; phiếu chăm sóc sau `DXOS_CARE_TICKETS`; đều mặc định tắt. Tấm phiếu trong màn hội thoại (WP09-03) **không thuộc phần được giao**, không làm.

### 1.2. Làn 2 — chất lượng dữ liệu và hợp đồng sổ chỉ số (WP16-04, WP17-01 phần CSDL, WP17-02, WP17-03)

12. Dùng lại công tắc `DXOS_METRIC_SHADOW`; không thêm công tắc. Mọi thứ của làn này là chạy bóng: **không con số nào người dùng đang thấy được đổi**.
13. Cửa đọc chỉ trả chỉ số đã phát hành. Huy hiệu chất lượng và trang sự cố nằm ở một trang riêng `/manager/data-quality`; **không gắn huy hiệu lên bảng của giám đốc** trong wave này.
14. Vai "người giữ dữ liệu" (`data_steward`) hiện là quản lý. Không sửa tay một con số đã lưu; một con số bị đổi ở nguồn chỉ sinh sự cố `DQ-VAL-07` và không ghi đè. Sự cố không tự đóng. Không thêm dòng mô tả vào CSV.
15. Cổng gói chè đặt ở cả bộ ghi và cửa đọc: HTX **đã biết là không có** `tea-core` thì không có chỉ số chè (`pack_not_enabled`); HTX chưa rõ gói thì đọc như chè, như hiện nay.
16. Ràng buộc CSDL của bảng cách ly chặt hơn kế hoạch sau review: mục đang mở không mang dấu đã nhận; mục chưa đóng không mang trường xử lý; ghi chú toàn khoảng trắng, tab hay xuống dòng bị từ chối.
17. Lỗi ghi sự cố không được làm hỏng lượt ghi chỉ số: ghi log rồi đi tiếp.

### 1.3. Làn 3 — an toàn và đo lường AI (WP19-02, WP19-03, WP21-02)

18. Sổ đăng ký agent nằm trong mã (`domain/agent/agent-registry.json`), không phải bảng CSDL.
19. **Danh sách loại đề xuất được phép luôn bật, không có công tắc**, vì nó chỉ làm chặt thêm. Hệ quả: một dòng sai trong danh sách là hồi quy của tính năng đang chạy; vì vậy danh sách phải được đối chiếu với mã của từng agent và có test tự lấy cặp (agent, loại) từ chính mã agent.
20. `run_id` bắt buộc chỉ ở route nội bộ tạo đề xuất. Lỗi `AGENT_KIND_NOT_ALLOWED` và `RUN_AGENT_MISMATCH` là 400. Bản nháp của người dùng (`origin: 'user'`) không bị danh sách của agent xét.
21. Phạm vi truy xuất của mỗi agent được **khai báo và kiểm bằng test**, chưa bị chặn lúc chạy.
22. Bộ tóm tắt phiên ghi lượt chạy dưới tên `session-summarizer`, vẫn dùng lựa chọn nhà cung cấp và mô hình của trợ lý.
23. Phiên bản chính sách cũ chỉ chặn chế độ tự chạy, không chặn đề xuất chờ người duyệt. Giữ chỗ ngân sách 0,05 USD trong 60 phút; cửa sổ đo kết quả 14 ngày.
24. Việc người duyệt tiền và an toàn thực phẩm **không bị đụng tới** ở bất kỳ lát nào.

### 1.4. Làn 4 — HPDI-Mini (WP03-03..05)

25. Không sửa `hpdi-mini.ts`, không viết lại công thức. Không có chế độ FULL, không điểm chính thức, không TOPSIS; ràng buộc CSDL làm cho một dòng như vậy không thể tồn tại.
26. "360" của bản Mini nghĩa là: các vai nhân sự trả lời cùng ba câu hỏi, **quản lý chọn câu trả lời cuối; không lấy trung bình**. Người trả lời: quản lý, cán bộ, kế toán; không có nông hộ. Không có người duyệt thứ hai.
27. Kết quả cũ hơn 90 ngày thì **ẩn số** (điểm, mức, radar đều rỗng), trạng thái dữ liệu là "chưa đủ bằng chứng".
28. Nguồn dữ liệu chỉ được ghi là "thật" khi `DXOS_DEPLOYMENT=production`; ngoài ra là "tổng hợp".
29. Thẻ HPDI chè cũ chỉ đổi tên khi công tắc `DXOS_HPDI_ASSESSMENT` bật. Test "100/100" của WP03-01 không bị đụng.
30. Mã xung đột trả ra ngoài là mã của kho lưu: `ASSESSMENT_COLLECTING` (bắt đầu lần hai) và `ASSESSMENT_SUPERSEDED` (thua khi hai người cùng chốt), đều 409. Kho lưu tự đóng băng các câu trả lời từ dòng đã lưu; nơi gọi không truyền bản sao của mình.

### 1.5. Bổ sung sau 12:17 (ra trong lúc review các lát)

31. **Làn 2 — mã bản ghi của sự cố chất lượng dữ liệu mang cả kỳ đo:** `<metric_id>@<phiên bản>|<phạm vi>|<từ>/<đến>`, do một hàm duy nhất `metricRecordId` sinh ra; bộ ghi và cửa đọc đều gọi hàm đó. Lý do: nếu mã không có kỳ đo thì một sự cố đang mở của hôm nay nuốt mất sự cố của các ngày khác, và cửa đọc sẽ gắn cờ cho mọi ngày của chỉ số đó. Cái giá nếu sai: nhiều mục hơn trong hàng đợi.
32. **Làn 4 — CSV của kết quả đã quá 90 ngày** vẫn giữ các con số (đây là hồ sơ xuất ra, không phải thẻ hiển thị), nhưng ô "Nguồn dữ liệu" ghi nhãn "chưa đủ bằng chứng" kèm "(đã quá 90 ngày)". Thẻ trên màn hình vẫn ẩn số như phán quyết 27.
33. **Làn 4 — chốt khi chưa có câu trả lời nào được lưu** thì từ chối: `409 ASSESSMENT_NO_RESPONSE`, không phát hành gì.
34. **Làn 1 — chạy lại một việc theo lịch phải hỏi lại "HTX còn bật chăm sóc không"** tại lúc chạy lại; nếu đã tắt thì lượt đó kết thúc là "bỏ qua" (`care_off`) và không gửi gì. Lượt mới theo lịch không đổi. Chạy lại bản tin ngày kết thúc là "bỏ qua" (`replay_window_unavailable`) vì không dựng lại được số liệu của ngày cũ; chạy lại tín hiệu nhu cầu tuần thì đọc đúng 7 ngày kết thúc ở ngày được chạy lại.
35. **Thứ tự phát hành của Wave 5:** web phát hành trước hoặc cùng lúc với ảnh agent. Web cũ trả `400` cho lượt chạy tên `session-summarizer`, và chưa có route `retry-due` mà job quét chạy lại của agent gọi.
36. **Làn 1 — xử lý tay một lượt chạy không nhận chữ tự do.** Kế hoạch có trường ghi chú `note_vi`; bỏ. Thân yêu cầu là hành động (`retry` hoặc `dismiss`) và một mã lý do trong danh sách cố định (`fixed_upstream`, `not_needed`, `duplicate`, `other`). Sự kiện audit chỉ mang mã và định danh. Lý do: quản lý có thể gõ tên khách vào ghi chú, và sổ audit không xoá được. (Đính chính: bản đầu của phán quyết này viết "không sự kiện audit nào trong mã hiện nay mang chữ do người gõ"; điều đó sai, xem phán quyết 39.) Cái giá nếu sai: nếu PO muốn ghi chú tự do thì phải thêm một cột riêng có quyền đọc hẹp. `retry` cho đúng một lần thử nữa; hai người bấm cùng lúc thì một người được, một người nhận 409.

37. **Chữ do nhân viên gõ, ở các cột mới của Wave 5, bị che trong sổ audit theo dòng.** Reviewer của hai làn cùng chỉ ra: `audit.capture_row` chép nguyên cả dòng vào `audit.events`, là sổ nối chuỗi băm và chỉ ghi thêm, nên thứ đã vào thì không bao giờ xoá được, kể cả khi khách yêu cầu xoá dữ liệu. Hai cột bị ảnh hưởng: ghi chú xử lý sự cố chất lượng dữ liệu (`resolution_note`) và bằng chứng đóng phiếu chăm sóc (`resolution_proof_vi`). Cách làm: dùng đúng cơ chế đang che dữ liệu hộ thành viên, thay giá trị bằng `<redacted>`; **một lát chung duy nhất** (`feat/w5-audit-redact-staff-text`, migration `20261204070500`) sửa hai hàm audit, hai làn gộp lát đó vào chứ không tự sửa, để không bao giờ có hai bản khác nhau của hàm audit. Dòng dữ liệu vẫn giữ nguyên chữ. Cái giá nếu sai: lịch sử trong audit mất phần chữ.
38. **Bằng chứng đóng phiếu chăm sóc phải xoá được.** Khi xoá dữ liệu của một khách, bằng chứng của mọi phiếu của khách đó được thay bằng một câu cố định; trigger bảo vệ phiếu chỉ cho đúng một thay đổi đó trên phiếu đã đóng.
39. **Làn 3 — bốn khoá audit cũ vẫn mang chữ, và tài liệu phải nói đúng như vậy.** Sự kiện của đề xuất AI từ trước tới nay vẫn ghi `result` (kết quả thực thi), `note` (ghi chú khi từ chối), `error` (lỗi) và `edited` (giá trị người duyệt đã sửa). Lát S2 không đổi bốn khoá này vì mã khác đang đọc chúng; nhưng test phải ghim rằng chữ chỉ xuất hiện dưới đúng bốn khoá đó, và tài liệu không được viết "audit chỉ chứa định danh". Tương tự, sổ audit theo dòng của `staff_tasks` đang giữ nguyên ghi chú của nhân viên. Xem câu hỏi 7.
40. **Làn 3 — mã tương quan do bên gọi đưa vào chỉ được nhận khi chính HTX đó đã có lượt chạy hoặc đề xuất mang mã ấy.** Mã lạ và mã của HTX khác nhận cùng một câu trả lời 400, để không ai dò được mã nào đang được HTX khác dùng.
41. **Làn 2 — nguồn đọc lỗi phải hiện ra trên huy hiệu.** Một sự cố "không đọc được nguồn" đang mở cho đúng chỉ số và phạm vi đó, có kỳ đo mới hơn con số mới nhất đã lưu (hoặc bất kỳ, khi chưa có con số nào), làm con số chuyển sang trạng thái lỗi. Trước phán quyết này cửa đọc chỉ nhìn kỳ đo của con số đã lưu, nên đúng trường hợp nguồn hỏng lại hiện là "thiếu" hoặc vẫn "tốt" của hôm qua. Danh sách các kỳ chọn kỳ mới nhất theo ngày kết kỳ, không theo lúc ghi.
42. **Làn 1 — tạm dừng và mở lại phiếu chăm sóc nhận mã lý do, không nhận chữ tự do.** Cùng lý do với phán quyết 36–38. Tạm dừng: `waiting_customer`, `waiting_third_party`, `waiting_internal`, `other`. Mở lại: `not_resolved`, `customer_returned`, `closed_by_mistake`, `other`. Cột `reopen_reason_vi` của bảng phiếu (chưa phát hành ở đâu) được đổi thành `reopen_reason_code` có ràng buộc danh sách; tạm dừng không có cột, mã chỉ nằm trong sự kiện. Cái giá nếu sai: muốn ghi chú tự do thì phải thêm cột có che trong audit.
43. **Làn 1 — xoá dữ liệu khách luôn thay bằng chứng của phiếu, kể cả khi cờ `DXOS_CARE_TICKETS` đang tắt.** Bản sửa đầu chỉ chạy câu lệnh xoá khi cờ bật, nên khách bị xoá lúc cờ tắt vẫn còn bằng chứng có tên mình. Đây là ngoại lệ duy nhất của quy tắc "tắt cờ thì câu SQL giống hệt trước đây": nó là đường quyền riêng tư và không đổi câu trả lời của route nào. Câu lệnh tự kiểm bảng có tồn tại, để một cơ sở dữ liệu đã gỡ bảng không làm hỏng cả giao dịch xoá.
44. **Làn 1 — phiếu đã đóng giữ nguyên lịch sử.** Trigger bảo vệ trước đây chỉ khoá các cột của việc đóng; nay khoá cả người phụ trách, lúc mở, lúc phản hồi đầu, nguồn, phiếu trước, số lần mở lại, mã lý do, các cột tạm dừng và trạng thái dữ liệu. Vẫn cho đổi: lúc hỏi mức hài lòng, điểm hài lòng (một lần), và bằng chứng sang câu cố định khi xoá khách. Lý do: sửa được lúc phản hồi đầu sau khi đóng thì số liệu SLA không còn là bằng chứng.
45. **Một bộ kiểm không được hẹp đi khi sửa.** Vòng sửa của lát BE-3 viết lại mẫu của bộ kiểm "tác nhân chỉ được tạo bản nháp workflow" để bắt thêm trường hợp nối chuỗi, nhưng làm rơi hai dạng trước đây vẫn bắt (`/workflows/activate`, `/workflows/bulk-activate`). Reviewer duyệt; Tech Lead trả lại: mẫu mới phải là hợp của mẫu cũ và phần thêm, mỗi dạng có một dòng test. Cùng quy tắc cho hai assertion bị nới ở lát S2 của làn 3 (đã trả lại để khôi phục).
46. **Làn 3 — chấp nhận các assertion đã đổi trong `two-person-money-demo.test.ts`.** Đề bài của lát S3 dặn dừng và báo nếu phải đổi một assertion của test tiền; người làm đã đổi mà không báo. Tech Lead đọc từng dòng: thay đổi duy nhất là tham số HTX mới đứng đầu, và `markFailed` nay còn ghim cả loại lỗi (chặt hơn trước). Chấp nhận; quy tắc "dừng và báo trước" vẫn giữ.
47. **Làn 4 — không hiện nút "Bắt đầu tự đánh giá" khi kết quả HPDI-Mini còn mới.** Máy chủ cho phép quản lý bắt đầu lượt mới bất cứ lúc nào không có lượt đang thu; nhưng không có đường huỷ một lượt đã bắt đầu, nên một lần bấm nhầm để HTX ở trạng thái "đang thu ý kiến" cho tới khi có người chốt. Nút chỉ hiện khi chưa có kết quả hoặc kết quả đã quá 90 ngày. Nếu sai: đổi một điều kiện. Câu hỏi 8.
48. **Làn 4 — tiêu đề ba nhóm câu hỏi là "Câu P", "Câu D", "Câu I".** Thiết kế (06 mục 4) chỉ cho tên nhóm và mười hai lựa chọn, không có lời câu hỏi; người làm đã tự đặt "Trục P/D/I". Không tự viết lời câu hỏi thay PO. Câu hỏi 9.
49. **Làn 1 — kịch bản hỗn loạn của lượt chạy tuần dựng theo lịch đang phát hành (Thứ Hai).** Lượt chạy tuần được khoá theo Thứ Hai đầu tuần; plugin đặt lịch vào ngày khác thì lần chạy lại đọc tuần kết thúc ở Thứ Hai đó, nên tuần bị lỗi không được báo. Đây là giới hạn đã biết, ghi trong tài liệu; không viết kịch bản ghim hành vi đó.
50. **Làn 1 — mở lại phiếu không làm sống lại phiên chat.** Người soát thấy phiếu mở lại không bao giờ đóng được, vì phiên đã đóng và mọi thao tác đều từ chối phiên đã đóng. Hai cách: mở lại cả phiên, hoặc cho đường đóng hiện có nhận phiếu mở trên phiên đã đóng. Chọn cách hai: mở lại phiên sẽ kéo khách ra khỏi luồng AI, một thay đổi của máy trạng thái chat mà không ai yêu cầu. Đường đóng đó chỉ đóng phiếu (cùng luật bằng chứng và người phụ trách), không đụng phiên hay việc, không hỏi mức hài lòng lần hai.
51. **Làn 1 — xoá dữ liệu khách cũng ghi khách là không nhận tin chăm sóc, kể cả khi cờ tắt.** Không có dấu nào cho biết khách đã bị xoá, nên phiếu đóng sau lúc xoá vẫn gửi câu hỏi mức hài lòng. Câu lệnh xoá luôn chạy nay đặt `care_opt_out` trên mọi phiên của khách. Đây là ngoại lệ thứ hai của quy tắc "cờ tắt = SQL như cũ", cạnh việc xoá bằng chứng (phán quyết 43). Nếu sai: khách đã xoá mà nhắn lại sẽ không nhận tin chăm sóc, như một khách đã tự từ chối. Câu hỏi 10.
52. **Làn 1 — cán bộ chỉ tạm dừng, tiếp tục, mở lại phiếu của chính mình; quản lý thì phiếu nào của HTX cũng được.** Cùng cách trả lời với đường đóng (409 `care_session_not_yours`).
53. **Trang "Chất lượng số liệu" và các route `/api/care/*` là của lõi, không thuộc gói chè.** Hai danh sách của bộ kiểm `pack-paths.test.ts` (`CORE_PAGES`, `CORE_API`) mỗi nơi thêm một mục; không assertion nào đổi.
54. **Làn 1 — nhập workflow không kèm kích hoạt là bản nháp, được phép; trang lượt chạy ở Core không có mục menu.** `import:workflow` của n8n không có cờ kích hoạt tạo một workflow không chạy, đúng luật "chỉ bản nháp". Thanh điều hướng của tác nhân và trình soạn workflow nằm ở repo UI, nên dải báo "chỉ là bản nháp" trong trình soạn là một lát của repo UI, chưa lên kế hoạch.
55. **Một dòng log không được nói điều chưa biết.** Bản sửa của lát S3 ghi `execution_not_recorded` khi lệnh ghi không khớp dòng nào, nhưng trường hợp đó có thể là lần ghi trước đã thành công mà mất hồi đáp. Đổi tên sự kiện thành điều biết chắc (`execution_record_matched_no_row`). Cùng vòng đó một assertion bị làm yếu đi đã được đặt lại (áp dụng phán quyết 45).
56. **Màn hình không hứa điều hệ thống có thể không làm.** Trang lượt chạy ghi lượt lỗi là "Lỗi, sẽ thử lại" và hiện "Thử lại lúc …", trong khi chỉ bộ quét mới chạy lại và công tắc chạy lại mặc định tắt. Nhãn đổi thành "Lỗi"; dòng "Thử lại lúc …" chỉ hiện khi công tắc chạy lại bật. Cùng lượt soát đó: câu báo sau một lần xử lý bị từ chối không được biến mất khi trang tải lại, và liên kết "Xem dấu vết" giữ nguyên trang và bộ lọc.
57. **Một tỷ lệ bằng 0 không phải là "không có phát sinh".** Trang chất lượng số liệu ghi "0,0% · Không có phát sinh (N bản ghi)" cho một tỷ lệ bằng 0; có N bản ghi tức là có phát sinh. Với số có đơn vị tỷ lệ, chỉ hiện phần trăm và số bản ghi; các đơn vị khác giữ nguyên câu.
58. **Đóng một phiếu đã mở lại thì xét theo chủ phiếu, không theo người giữ phiên; và phiên không đổi thì không ghi sự kiện đóng phiên.** Lượt soát lại của lát BE-7 thấy đường đóng trên phiên đã đóng vẫn xét người giữ phiên (có thể trống), nên một cán bộ khác đóng được phiếu của người khác. Bản sửa xét `owner_user_id` của phiếu (chủ trống thì cán bộ bị từ chối, quản lý thì được) và không ghi `care.session.close` trên đường này. Làm rõ thêm phán quyết 50 và 52.
59. **Làn 2 — màn hình hàng đợi sự cố (F2) dựng trên lát S5 một mình, bằng tệp riêng, chỉ cho quản lý.** Kế toán và viên chức có API, chưa có màn hình. Những chỗ chồng với màn hình chất lượng số liệu (F1) — mục `data-quality` trong `CORE_PAGES`, mục của bộ kiểm cách ly, nhãn mức độ bị lặp, một dòng tài liệu — được gộp ở ứng viên, không sửa trên nhánh của nhau.
60. **Khuôn kiểm của một mã đã lưu phải lấy từ nơi ghi mã đó, không đoán.** Trang lượt chạy chỉ hiện mã lỗi viết hoa, nên `TypeError`, `Error` và mã SQLSTATE như `23505` (những thứ bộ ghi thật sự lưu) đều thành "—". Khuôn mới nhận chữ, số (kể cả ở đầu), `_`, `.`, `-`, tối đa 120 ký tự, và vẫn chặn mọi chuỗi có dấu cách. Ngược lại ở màn hình hàng đợi sự cố, bộ ghi chỉ lưu một mã viết hoa, nên khuôn ở đó được thu hẹp đúng dạng ấy để số điện thoại hay tên người không bao giờ hiện ra.
61. **Một câu trên màn hình chỉ được nói khi nó đúng (áp dụng tiếp phán quyết 56).** Lượt soát màn hình hàng đợi sự cố thấy: "Chưa có việc cần xử lý" hiện ở một nhóm trống trong khi nhóm kia còn việc; bấm hai lần liền nhau ra câu "vừa được đóng ở nơi khác" dù chính người đó đóng; nút đang quay mất tên đối với trình đọc màn hình. Cả ba được trả lại để sửa.
62. **Dựng ứng viên đầu tiên sớm, không chờ đủ mọi lát.** Hai mươi hai nhánh đã được duyệt và xanh trên Postgres thật được gộp vào `integrate/wave5-candidate` để các xung đột giữa các làn và các bài smoke cả hệ thống lộ ra sớm; các lát còn lại (F2, S5–S7, bộ hồi quy và e2e của làn 4) đi vào ứng viên thứ hai. Người gộp chỉ được tự giải xung đột dạng hợp (hai bên cùng thêm mục độc lập); mọi xung đột khác phải dừng và báo. Bản sửa thử cho lỗi #254 (`ci/w4-release-first-admin-login`) đi cùng và vẫn được ghi là **chưa được chứng minh**. `integrate/wave5` chỉ được dời sau khi cổng xanh trên đúng commit ứng viên.
63. **Lát S7 của làn 3 không đổi bộ đọc A10.** Mục 11 trong quyết định sáng 2026-12-04 của PO: "chưa đổi số chính trên Dashboard hoặc kích hoạt A10 trước khi PO duyệt báo cáo đối soát" (bảng tổng hợp của chính quyết định đó ghi "trước khi đổi Dashboard hoặc A10"). Đổi bộ đọc A10 là đổi con số mà A10 dựa vào, nên Tech Lead xếp nó vào mục 11; điều đó đứng trên giá trị tạm của câu hỏi 4. S7 chỉ thêm định nghĩa chỉ số mới vào sổ (chạy bóng); bộ lọc `origin = 'agent'` cho A10 chờ PO.

## 2. Câu hỏi cần PO quyết (đang dùng giá trị tạm)

| # | Câu hỏi | Giá trị tạm đang dùng |
|---|---|---|
| 1 | Lịch làm việc và hạn SLA của phiếu chăm sóc | Thứ Hai–Thứ Bảy, 07:30–17:30; phản hồi đầu 4 giờ làm việc, xử lý xong 16 giờ làm việc |
| 2 | Hỏi mức hài lòng (CSAT) qua kênh nào, mấy lần | Telegram, thang 1–5, một lần cho mỗi phiếu |
| 3 | Trục "I" của HPDI có nên lấy thêm tín hiệu từ agent không | Không đổi: công thức đang đóng băng |
| 4 | Bộ đọc A10 chỉ đếm đề xuất `origin='agent'` (đúng nguyên tắc 2 của PO: việc người yêu cầu không bao giờ tính vào tỷ lệ chấp nhận AI). Đây là **thay đổi con số nhìn thấy được** | **Không làm trong Wave 5 khi PO chưa duyệt** (phán quyết 63, sửa giá trị tạm trước đây là "làm ở lát S7"): Tech Lead xếp việc này vào mục 11 của PO (chưa đổi Dashboard hoặc A10 trước khi duyệt báo cáo đối soát) |
| 5 | "360" cho HPDI-Mini có đúng ý PO không (phán quyết 26) | Như phán quyết 26 |
| 6 | Màn hình Wave 5 ở Core thay vì repo UI (phán quyết 1) | Như phán quyết 1 |
| 7 | Có che chữ do người gõ trong sổ audit **đã có từ trước** không: bốn khoá `result`, `note`, `error`, `edited` của sự kiện đề xuất AI, và ghi chú của nhân viên trong audit theo dòng của `staff_tasks` (phán quyết 39). Sổ audit không xoá được, nên chữ có tên khách nằm đó vĩnh viễn | Giữ nguyên hiện trạng trong Wave 5; chỉ các cột mới của Wave 5 được che (phán quyết 37) |
| 8 | Quản lý có được bắt đầu một lượt tự đánh giá HPDI-Mini mới khi kết quả hiện tại còn mới (dưới 90 ngày) không? Hiện không có đường huỷ một lượt đã bắt đầu | Không: nút chỉ hiện khi chưa có kết quả hoặc kết quả đã quá hạn (phán quyết 47) |
| 9 | Lời ba câu hỏi P, D, I của HPDI-Mini. Thiết kế chỉ có tên nhóm và mười hai lựa chọn | Tiêu đề "Câu P", "Câu D", "Câu I"; người trả lời chỉ thấy các lựa chọn (phán quyết 48) |
| 10 | Khách đã yêu cầu xoá dữ liệu có bị ghi là không nhận tin chăm sóc vĩnh viễn không | Có (phán quyết 51) |

## 3. Trạng thái lúc 14:10 ngày 2026-12-04

**Chưa lát nào được gộp vào `integrate/wave5`. Ứng viên đầu tiên đang được dựng (phán quyết 62), chưa có cổng. Chưa có màn hình nào được người nhìn.** Một PR đã mở nghĩa là: reviewer độc lập đã duyệt và bộ test Postgres thật xanh trên đúng commit đó; các bài smoke cả hệ thống chỉ chạy ở ứng viên (riêng làn 3 S1 đã chạy CI đầy đủ vì nó sửa ba kịch bản smoke). PR vào `integrate/*` không tự chạy CI; mỗi con số dưới đây là của một lần chạy do Tech Lead kích bằng tay trên đúng commit.

| Làn | Lát | Nhánh | Review | Postgres thật |
|---|---|---|---|---|
| 1 | BE-1 sổ lượt chạy | `feat/w5-workflow-run-ledger` `c3b76b16` (PR #304) | Duyệt sau một vòng sửa | Xanh: 38 bộ, 413 test |
| 1 | BE-2 bộ quét chạy lại | `feat/w5-workflow-retry-sweeper` `8e25b51f` (PR #307) | Duyệt sau một vòng sửa | Xanh: 38 bộ, 415 test |
| 1 | BE-3 API xem và xử lý lượt chạy | `feat/w5-workflow-runs-api` `7b7926a5` (PR #313) | Duyệt sau hai vòng sửa (vòng hai do Tech Lead trả lại, phán quyết 45) | Xanh: 39 bộ, 424 test |
| 1 | QA-4 mười sáu kịch bản hỗn loạn | `test/w5-workflow-chaos-fixtures` `488d7649` (PR #319) | Duyệt sau hai vòng sửa (vòng hai: kịch bản tuần sau khi dựng lại không còn trượt được đúng lỗi nó canh). Một điểm nhỏ còn lại: kịch bản tuần không bắt được lỗi "lấy mã tuần theo ngày chạy lại" | Xanh: 40 bộ, 440 test; lần đầu 16 kịch bản chạy thật |
| 1 | BE-6 vòng đời phiếu chăm sóc | `feat/w5-care-ticket-lifecycle` `a8513c3c` (PR #316) | Duyệt sau hai vòng sửa (phán quyết 42–44) | Xanh: 39 bộ, 443 test; lần đầu trigger bảo vệ chạy thật |
| 1 | BE-7 lịch SLA, tạm dừng, mở lại, mức hài lòng | `feat/w5-care-ticket-sla-csat` `50b6efad` (PR #321) | Duyệt sau ba vòng sửa (lượt một: ba lỗi đáng kể, phán quyết 50–52; lượt hai: một lỗi đáng kể, phán quyết 58; vòng ba chỉ sửa một test mà Tech Lead đọc thấy không thể qua) | Xanh: 40 bộ, 477 test; lần đầu các ca Postgres của lát chạy |
| 1 | FE-5 màn hình lượt chạy (Codex) | `feat/w5-workflow-runs-page` `9ac22c6f` (PR #323) | Soát kỹ hai lượt. Lượt một: bốn điểm đáng kể (phán quyết 56; bốn test không chứng minh điều tên nó nói). Lượt hai: các sửa đã đóng, thêm hai điểm (câu "thử lại đang tắt" hiện hai lần; mã lỗi thật bị ẩn, phán quyết 60). Vòng sửa hai do Tech Lead đọc, người soát nói không cần soát thêm | Xanh: 39 bộ, 424 test; chưa ai nhìn trên trình duyệt |
| 2 | S1 test hợp đồng sổ chỉ số | `test/w5-metric-registry-contract` `331977fb` (PR #305) | Duyệt sau hai vòng sửa | Xanh: 38 bộ, 420 test |
| 2 | S2 bảng cách ly và miền DQ | `feat/w5-dq-schema-and-domain` `121196fa` (PR #302) | Duyệt sau một vòng sửa | Xanh: 38 bộ, 419 test |
| 2 | S3 bộ ghi tạo sự cố DQ | `feat/w5-dq-writer-wiring` `f2d38776` (PR #306) | Duyệt sau một vòng sửa | Xanh: 38 bộ, 421 test |
| 2 | S4 cửa đọc chỉ số, huy hiệu, nguồn gốc | `feat/w5-metric-read-doors` `a6e40426` (PR #312) | Duyệt sau hai vòng sửa | Xanh: 38 bộ, 427 test |
| 2 | S5 API hàng đợi xử lý sự cố DQ | `feat/w5-dq-remediation-queue` `fca80122` (PR #309) | Duyệt sau một vòng sửa | Xanh: 38 bộ, 429 test |
| 2 | F1 màn hình chất lượng số liệu (Codex) | `feat/w5-metric-quality-page` `58fdc106` (PR #320) | Duyệt sau một vòng sửa; vòng sửa nhỏ thứ hai (phán quyết 57 và cách làm tròn phần trăm) do người soát nêu, Tech Lead đọc, không có lượt soát riêng | Xanh: 38 bộ, 427 test; chưa ai nhìn trên trình duyệt |
| 2 | F2 màn hình hàng đợi sự cố (Codex) | `feat/w5-dq-issue-queue-page` `f9652591` | Soát kỹ: **chưa duyệt**, bốn điểm đáng kể (phán quyết 61; test "không lộ mã người dùng" chỉ kiểm chữ hiện ra; đoạn tài liệu thiếu ba thứ lệnh đóng ghi); đang sửa | Chưa có kết quả; chưa ai nhìn trên trình duyệt |
| chung | Che chữ nhân viên gõ trong audit theo dòng | `feat/w5-audit-redact-staff-text` `971a64f2` (PR #311) | Người soát riêng duyệt phần SQL; bốn sửa nhỏ do Tech Lead đối chiếu (không có lượt soát lại độc lập cho diff sửa) | Xanh: 37 bộ, 408 test; lần đầu SQL mới chạy |
| 3 | S1 sổ đăng ký agent và danh sách được phép | `feat/w5-agent-registry-and-allowlist` `0571fb45` (PR #314) | Duyệt sau một vòng sửa | CI đầy đủ xanh cả 22 job (38 bộ, 408 test). Lần chạy đầu job Sector Acceptance bị huỷ ở giới hạn 25 phút vì tải trình duyệt mất gần 13 phút; chỉ job đó được chạy lại và qua |
| 3 | S2 mã tương quan và phiên bản chính sách | `feat/w5-agent-correlation-and-policy-version` `2ee2d20c` (PR #315) | Duyệt sau một vòng sửa; hai assertion bị nới đã được khôi phục | Xanh: 39 bộ, 413 test |
| 3 | S3 ghi nhận sau khi thực thi | `feat/w5-agent-execution-bookkeeping` `c6ad98ab` (PR #317) | Duyệt sau hai vòng sửa (phán quyết 46, 55) | Xanh: 40 bộ, 423 test; lần đầu các ca Postgres của lát chạy |
| 3 | S4 bộ test an ninh âm | `feat/w5-agent-negative-suite` `591b9fea` (PR #322) | Duyệt sau một vòng sửa (lượt một không duyệt phần đặc tả: ca an toàn thực phẩm không ghim lý do, ca "không đường vòng" bỏ sót hai đường ghi, hai ca thiếu cặp đối chứng). Có một sửa sản phẩm: hành động của app không khai `money` bị bỏ qua và ghi log | Xanh: 42 bộ, 429 test; lần đầu hai bộ Postgres mới chạy |
| 3 | S5 ngân sách: mức, giữ chỗ, kết thúc lặp lại, chi phí không rõ | `feat/w5-agent-budget-reservation` `5e573ef5` | Đang soát. Người viết không chạy được pytest (máy không cài); các ca Postgres chưa từng chạy | Chưa có kết quả |
| 4 | BE-1 lưu trữ, BE-2 use case + 5 route + CSV, bộ test QA | `feat/w5-hpdi-mini-core` `9efef97e` (PR #308) | Duyệt | Xanh: 38 bộ, 414 test |
| 4 | FE-1 thẻ HPDI-Mini và radar (Codex) | `feat/w5-hpdi-mini-card` `216fb6f1` (PR #310) | Duyệt sau hai vòng sửa (vòng một có hai test rỗng) | Xanh: 38 bộ, 413 test; chưa ai nhìn thẻ trên trình duyệt |
| 4 | FE-2 hộp trả lời và bảng chốt của quản lý (Codex) | `feat/w5-hpdi-mini-wizard` `9cd6b882` (PR #318) | Duyệt sau một vòng sửa (phán quyết 47, 48) | Xanh: 38 bộ, 413 test; chưa ai nhìn trên trình duyệt |
| 4 | QA-3 bộ hồi quy và golden của HPDI-Mini (chỉ test) | `test/w5-hpdi-mini-regression` `7331ce71` | Đang soát. Người viết không chạy thử đột biến nào: các ghi chú "đỏ khi…" mới là suy luận | Chưa có kết quả; ba ca Postgres mới chưa từng chạy |

Đang làm: các vòng sửa và soát lại ở bảng trên; dựng ứng viên đầu tiên. Chưa bắt đầu: làn 3 S6–S7; bài e2e của làn 4; dải báo "chỉ là bản nháp" ở repo UI.

## 4. Lỗ hổng đã biết, chưa xử lý

- **Bảng của giám đốc và sổ chỉ số lệch nhau trên cùng dữ liệu mẫu:** bảng ra 1.845.000 đ phải trả, sổ ra 1.875.000 đ. Test hợp đồng C12 ghim con số của bảng và ghi rõ chỗ lệch; nguyên nhân chưa được điều tra. Đây là đúng loại việc mà nguyên tắc "chạy bóng ít nhất một kỳ rồi PO duyệt đối soát" sinh ra để bắt.
- **Không test nào phủ bộ lọc phiên bản của bộ ghi chỉ số** (`PrismaMetricObservationRepository.ts:53`): bảng định nghĩa chỉ số không cho xoá, nên không tạo được một định nghĩa v2 thật trong test mà không làm hỏng test khác.
- Nhánh `publish` trả `ASSESSMENT_SUPERSEDED` của HPDI-Mini nay có test đơn vị (`hpdi-mini-repository-conflict.test.ts`); **chưa** có test hai người cùng chốt trên Postgres thật.
- `replayDay` của sổ lượt chạy: đã xử lý ở lát BE-2 (phán quyết 34). Còn lại một điểm nhỏ: plugin đặt lịch tín hiệu nhu cầu vào ngày khác Thứ Hai thì cửa sổ chạy lại vẫn kết thúc ở Thứ Hai của tuần đó.
- Bộ test "64 tổ hợp" của HPDI-Mini đi qua use case với kho giả không có lượt đánh giá đang thu, nên bỏ qua bước kiểm "đã có câu trả lời"; con số không phụ thuộc bước đó và đã có một test riêng cho đường thật. Reviewer xếp mức nhỏ; chưa sửa.
- Route xuất CSV của HPDI-Mini trả 404 cho HTX khác mới được chứng minh ở tầng kho lưu trên Postgres thật và ở tầng route bằng kho giả; chưa có test đi qua cả hai.
