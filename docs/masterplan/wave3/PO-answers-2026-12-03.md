<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Trả lời của chủ dự án cho tám câu hỏi Wave 3 (2026-12-03, đợt 2)

Nguồn câu hỏi: mục "Câu hỏi cho chủ dự án" của `docs/masterplan/wave3/PR-breakdown.md`. §1 chép nguyên văn câu hỏi và câu trả lời của chủ dự án, không diễn đạt lại. §2 là cách đọc của Tech Lead: mọi chỗ ghi "Tech Lead" là cách đọc của Tech Lead, không phải lời của chủ dự án.

## 1. Câu hỏi và trả lời nguyên văn

### Câu hỏi 1

**Cờ demo của Workspace (điểm 32, 33).** Thêm cờ `DXOS_WORKSPACE_DEMO`, mặc định tắt, đọc lúc máy chủ chạy. Khi bật thì luôn có dải "Chế độ trình diễn". Có cho bật trên máy chứa dữ liệu thật không? Đề xuất: duyệt cờ, bắt buộc có dải, và chỉ bật trên máy trình diễn, không bật trên máy có dữ liệu thật. (W3-19)

**Trả lời của chủ dự án:**

> 1. Đồng ý. DXOS_WORKSPACE_DEMO mặc định tắt. Chỉ được bật trên môi trường trình diễn cô lập, không chứa dữ liệu thật. Bắt buộc hiển thị dải "Chế độ trình diễn" và có cơ chế chặn từ phía server tại production.

### Câu hỏi 2

**Shell v1 không có đường ghi dữ liệu (điểm 35).** Khi cờ demo tắt, các cửa sổ mẫu mở trang Core thật. Đề xuất: đồng ý. (W3-20)

**Trả lời của chủ dự án:**

> 2. Đồng ý. Khi tắt Demo, Workspace sử dụng trang và API nghiệp vụ thật của Core. Shell chỉ đóng vai trò điều phối giao diện, không xây dựng đường ghi dữ liệu nghiệp vụ riêng.

### Câu hỏi 3

**Tùy chọn giao diện lưu theo người + HTX + vai (điểm 34).** Bỏ khóa cũ chứa tên hiển thị và không di trú; đăng xuất chỉ xóa dữ liệu demo. Đề xuất: đồng ý. (W3-21)

**Trả lời của chủ dự án:**

> 3. Đồng ý. Lưu tùy chỉnh giao diện và ghi chú theo userId + htxCode + role. Khi đăng xuất, giữ lại ghi chú cá nhân nhưng phải thu hồi phiên đăng nhập, xóa dữ liệu Demo và bảo đảm tài khoản khác không đọc được ghi chú của người dùng trước.

### Câu hỏi 4

**Mật khẩu nhân viên.** Tối thiểu 10 ký tự, không nằm trong danh sách yếu, là mật khẩu tạm phải đổi ở lần đăng nhập đầu. PIN nông dân giữ như cũ. Đề xuất: đồng ý. (W3-26)

**Trả lời của chủ dự án:**

> 4. Đồng ý. Mật khẩu nhân viên tối thiểu 10 ký tự, bắt buộc đổi mật khẩu tạm ở lần đăng nhập đầu. Giữ nguyên PIN dành cho nông dân. Nếu nông dân được nâng lên vai trò quản lý thì phải áp dụng chính sách mật khẩu và MFA tương ứng với vai trò mới.

### Câu hỏi 5

**Đổi số tài khoản ngân hàng của hộ.** Gửi thông báo cho chủ hộ, và audit giữ 4 số cuối. Đề xuất: đồng ý. (W3-29)

**Trả lời của chủ dự án:**

> 5. Đồng ý, bổ sung điều kiện. Khi thay đổi số tài khoản ngân hàng:
> - Bắt buộc xác thực lại trong vòng 15 phút.
> - Gửi thông báo đến kênh liên hệ đã xác minh của chủ hộ.
> - Audit lưu người thực hiện, thời điểm thay đổi và 4 số cuối tài khoản cũ/mới. Không lưu nguyên số tài khoản trong log.

### Câu hỏi 6

**Tên tệp tải lên trùng nhau.** Cách a: thêm hậu tố ngẫu nhiên, nên tên hiển thị trong cây P.A.R.A sẽ đổi. Cách b: từ chối khi trùng tên. Đề xuất: b, vì người dùng thấy rõ lý do. (W3-36)

**Trả lời của chủ dự án:**

> 6. Đồng ý. Từ chối tải lên khi trùng tên trong cùng thư mục, không tự thêm hậu tố vào tên hiển thị. Cho phép người dùng đổi tên hoặc chủ động tạo phiên bản mới nếu có quyền. Khóa lưu trữ nội bộ vẫn phải sử dụng định danh duy nhất để tránh ghi đè.

### Câu hỏi 7

**Gói bằng chứng bản đầy đủ tên (`?names=1`) cho kiểm toán nội bộ.** Có cần không, và ai được nhận? Đề xuất: chưa làm trong pilot. (W3-38 phần sau)

**Trả lời của chủ dự án:**

> 7. Đồng ý tạm hoãn. Chưa triển khai chức năng xuất gói bằng chứng đầy đủ danh tính hộ dân trong pilot. Tiếp tục duy trì gói bằng chứng đã che thông tin nhạy cảm. Các yêu cầu kiểm toán bắt buộc phải được xử lý qua quy trình có thẩm quyền.

### Câu hỏi 8

**Bật cờ phân loại tài liệu.** Khi bật, tệp chưa gắn nhãn được coi là Mật (điểm 10). Phần cơ chế em làm với cờ tắt. Việc bật cờ chờ thẩm định pháp lý bảng 4 cấp (điểm 16).

**Trả lời của chủ dự án:**

> 8. Đồng ý có điều kiện. Cho phép xây dựng cơ chế phân loại tài liệu với feature flag mặc định tắt, chờ thẩm định pháp lý trước khi kích hoạt rộng rãi. Tuy nhiên, tài liệu chưa phân loại vẫn không được tự động công khai hoặc gửi sang LLM bên ngoài.

## 2. Ánh xạ vào kế hoạch Wave 3 (Tech Lead)

Quy tắc đọc không đổi: chỉ điều câu trả lời nêu tên mới là quyết định của chủ dự án. Phần ghi "Tech Lead" dưới đây là cách đọc của Tech Lead.

| Trả lời | Dòng kế hoạch | Trạng thái mới | Thay đổi ở dòng |
|---|---|---|---|
| 1 | W3-19 | Build được (PO trả lời 1) | Acceptance thêm: cờ tắt mặc định; chỉ bật trên môi trường trình diễn cô lập không có dữ liệu thật; dải "Chế độ trình diễn" luôn hiện khi bật; **chặn phía máy chủ tại production**: trên bản triển khai production cờ không có tác dụng dù được đặt. Tech Lead: cách nhận biết "production" là một bước thiết kế của PR này; phải được chứng minh bằng probe Release Acceptance đặt cờ trên stack phát hành và không thấy giao diện demo lẫn tài khoản demo. Nhãn SECURITY. Chủ cờ: chủ dự án, chỉ ở môi trường trình diễn. |
| 2 | W3-20 | Build được (PO trả lời 2) | Acceptance thêm: khi demo tắt, Workspace mở trang và API thật của Core; shell không có đường ghi dữ liệu nghiệp vụ riêng. |
| 3 | W3-21 | Build được (PO trả lời 3) | Acceptance thêm: tuỳ chỉnh **và ghi chú** khoá theo userId + htxCode + role; đăng xuất giữ ghi chú cá nhân, thu hồi phiên đăng nhập, xoá dữ liệu demo; tài khoản khác trên cùng trình duyệt không đọc được ghi chú của người dùng trước (test: hai tài khoản, cùng hồ sơ trình duyệt). Tech Lead: nếu ghi chú còn ở bộ nhớ trình duyệt thì vẫn nằm trên thiết bị; PR phải nêu ghi chú nằm đâu và chứng minh giao diện không bao giờ nạp khoá của người khác. Nhãn PII. |
| 4 | W3-26 | Build được (PO trả lời 4) | Acceptance thêm: mật khẩu nhân viên ≥ 10 ký tự, là mật khẩu tạm, đổi ở lần đăng nhập đầu; PIN nông dân không đổi; **nông dân được nâng lên quản lý phải nhận chính sách mật khẩu và MFA của vai mới** trước khi hành động với tư cách quản lý (test mới: đường nâng vai). Phụ thuộc W3-24 (MFA). |
| 5 | W3-27, W3-29 | W3-29: Build được (PO trả lời 5). W3-27: N = 15 phút nay do PO quyết cho việc đổi số tài khoản ngân hàng; cho đóng quyết toán và chi trả vẫn là cách đọc Tech Lead | W3-29, acceptance: bắt buộc xác thực lại trong vòng 15 phút; thông báo gửi tới kênh liên hệ **đã xác minh** của chủ hộ; audit lưu người thực hiện, thời điểm, 4 số cuối tài khoản cũ/mới; số tài khoản đầy đủ không bao giờ vào log. Nhãn MONEY, PII. |
| 6 | W3-36 | Build được (PO trả lời 6) | Phạm vi mới: từ chối tải lên khi tên đã có trong cùng thư mục (không thêm hậu tố vào tên hiển thị); người dùng đổi tên hoặc tạo phiên bản mới nếu có quyền; khoá lưu trữ nội bộ dùng định danh duy nhất nên không có gì bị ghi đè. Tech Lead: "phiên bản mới" dùng cơ chế sẵn có nếu có; phiên bản bất biến là WP07-02 (GATED), PR này không xây. |
| 7 | W3-38 | Bản đầy đủ danh tính hộ: HOÃN (PO trả lời 7), không có PR trong pilot | Giữ phần gói đã che như kế hoạch. Yêu cầu kiểm toán bắt buộc đi qua quy trình có thẩm quyền (ngoài sản phẩm ở thời điểm này). |
| 8 | W3-30, W3-31, W3-32..34 | Build được với cờ tắt (PO trả lời 8); bật cờ rộng rãi: chờ thẩm định pháp lý | Acceptance thêm, độc lập với cờ: tài liệu chưa phân loại không bao giờ tự công khai và không bao giờ gửi sang LLM ngoài (công tắc `DXOS_EXTERNAL_LLM` của W3-32..34 giữ tắt trong pilot). |

**Còn mở sau đợt này**

- Điểm 3 cho các thay đổi bố cục khác.
- WP22-02 #6, #7, #9.
- Điểm pháp lý 16, 30, 31.
- Các cách đọc của Tech Lead: MFA cho `platform_admin`/`manager`/`accountant`; 15 phút cho đóng quyết toán và chi trả; URL tải tài liệu sống 900 giây.

**Sổ đăng ký** (`docs/masterplan/v0.9/10-Delivery-Register.xlsx`): DEC-09 (tách demo/real) chuyển thành "Đã duyệt (PO) — có điều kiện" theo các điều kiện của trả lời 1-3; ngày/liên kết `2026-12-03 — docs/masterplan/wave3/PO-answers-2026-12-03.md`. Ghi chú Backlog của WP01-04 và WP22-02 mỗi chỗ thêm một câu nêu các trả lời mở khoá. Không dòng nào thành Done.

**Phán quyết Tech Lead về thứ tự áp dụng (2026-12-03)**

Chủ dự án đồng ý cả hai phán quyết dưới đây (2026-12-03, lời trong phiên làm việc: "đồng ý 2 ruling").

- Trả lời 5 bắt buộc xác thực lại khi đổi số tài khoản ngân hàng. Quy tắc bàn giao của PO cấm bật cờ trước cổng nghiệm thu. Hai điều này được áp như sau: step-up ra sau cờ `DXOS_MONEY_STEP_UP` mặc định tắt (W3-27, W3-28); bật cờ sau cổng SG-STEPUP là điều kiện bắt buộc của go-live pilot. Chưa bật thì không dùng luồng đổi số tài khoản với dữ liệu thật. Nếu chủ dự án muốn riêng route đổi số tài khoản luôn bắt buộc xác thực lại, không qua cờ, thì bỏ cờ ở route đó (thay đổi nhỏ).
- Mặc định "tệp chưa gắn nhãn coi là Mật" khi bật cờ phân loại (điểm 10) không được trả lời 8 nêu tên, nên vẫn mở cùng thẩm định pháp lý (điểm 16). Phần đã quyết: tệp chưa phân loại không bao giờ tự công khai hay gửi sang LLM ngoài.

**Vòng 3 (2026-12-03, lời trong phiên làm việc: "đồng ý cả 3")**

Chủ dự án đồng ý ba điểm Tech Lead hỏi sau khi CI của repo UI còn một job đỏ:

1. Bốn phép kiểm e2e của Core về sidebar và thanh dưới được kiểm trên phần tương ứng của Workspace: danh sách trang trong launcher đánh dấu trang đang mở (`aria-current`), các phép kiểm của nông dân chuyển sang dock, thứ tự mục kiểm trên danh sách của launcher. (Workspace v4 không có sidebar và thanh dưới; Tech Lead đọc việc giữ khung đó theo quyết định 8 của PO Decision: "Giữ nguyên Design System và kiến trúc Workspace v4".) Tech Lead: điểm 3 của danh sách 35 điểm vẫn mở cho các thay đổi bố cục khác; thứ tự đủ các mục menu được kiểm thêm trên các dòng spotlight vì danh sách của launcher chỉ có các trang chè.
2. Ẩn nút tắt "Tổng quan" trên thanh hệ thống ở chiều rộng ≤520 px.
3. Image phát hành giữ tên `ghcr.io/maiychrus25/opencoop-dx-os-*`; mặc định của compose phát hành và README đã sửa theo tên này (PR #240).

**Vòng 4 (2026-12-03, văn bản của chủ dự án với vai trò PO)**

Nguyên văn: "Đồng ý cả 4 đề xuất. Với vai trò PO, em phê duyệt điều chỉnh các phép kiểm tích hợp để phù hợp với kiến trúc Workspace v4."

| STT | Quyết định | Yêu cầu triển khai (nguyên văn) |
|---|---|---|
| 1 | Đồng ý | Bổ sung aria-current="page" cho mục điều hướng tương ứng với trang đang mở trong Launcher. Kiểm tra chỉ có một mục hiện hành trong cùng nhóm điều hướng. |
| 2 | Đồng ý | Kiểm tra Dock của nông dân thuộc HTX tôm, bảo đảm không hiển thị mục nghiệp vụ chè. |
| 3 | Đồng ý | Kiểm tra tương tự đối với HTX thanh long. |
| 4 | Đồng ý | Kiểm tra thứ tự các mục điều hướng trong Launcher thay cho Sidebar. |

"Ràng buộc dành cho Codex" (nguyên văn):

- Giữ nguyên kiến trúc Workspace v4, không khôi phục Sidebar hoặc thanh điều hướng cũ chỉ để vượt qua bài test.
- Giữ nguyên bốn bài test gốc tại Core.
- Chỉ điều chỉnh cách kiểm thử giao diện tại repository Workspace, không làm giảm phạm vi kiểm thử nghiệp vụ và phân quyền.
- Không sử dụng skip, force hoặc tạo phần tử ẩn để đối phó với bài test.
- Ghi nhận bốn khác biệt kiểm thử trong tài liệu tích hợp theo ADR 0007.
- Chạy lại toàn bộ Integration Quality Gate sau khi hoàn thành.

Nguyên tắc PO (nguyên văn): "Bài kiểm thử phải bảo vệ đúng hành vi và giá trị sản phẩm, không bắt buộc giao diện mới phải sao chép cấu trúc giao diện cũ."

Nguyên văn: "Cho phép Codex triển khai ngay. Không cần xin duyệt lại nếu không thay đổi phạm vi trên."

Tech Lead: vòng 4 xác nhận bằng văn bản điểm 1 của vòng 3 và thêm sáu ràng buộc. Tài liệu tích hợp theo ADR 0007 ở repo UI là `docs/workspace-layer.md`; bốn khác biệt được ghi ở đó. Core không đổi tệp test nào vì quyết định này.

**Vòng 5 (2026-12-03, văn bản của chủ dự án với vai trò PO): "PO Decision — W3-15 Workspace Integration"**

Nguyên văn:

> Sau khi PO rà soát lại mã nguồn, tài liệu tích hợp và trạng thái CI của cả hai repository, PO đồng ý có điều kiện với 8 nhóm khác biệt kiểm thử (a–h) được ghi nhận tại mục F.2 của `docs/workspace-layer.md`.
>
> **1. Yêu cầu về kiến trúc và kiểm thử**
>
> - Giữ nguyên kiến trúc Workspace v4, Design System và các bài kiểm thử gốc tại Core.
> - Không khôi phục Sidebar hoặc Bottom Navigation cũ chỉ để vượt qua bài kiểm thử.
> - Cho phép sử dụng `gotoMenuEntry` và mở trực tiếp URL trong các bài kiểm thử nghiệp vụ.
> - Bổ sung bộ kiểm thử điều hướng Workspace chuyên biệt, bao phủ Launcher, Dock, Spotlight, các vai trò và các plugin liên quan. Phải có thao tác mở ứng dụng thật và xác nhận nội dung đích hiển thị đúng.
> - Kiểm tra cả khả năng truy cập chức năng được phép và từ chối chức năng không được phép. Việc ẩn mục điều hướng không thay thế kiểm tra phân quyền backend.
>
> **2. Tỷ lệ giao diện và chất lượng UX**
>
> - Chấp nhận sử dụng tỷ lệ 100% trong test tự động để xử lý hạn chế của Playwright đối với CSS zoom và iframe.
> - Không thay đổi tỷ lệ mặc định của sản phẩm chỉ để vượt qua bài kiểm thử.
> - Kiểm chứng trải nghiệm thực tế ở cả tỷ lệ 80% và 100%, đặc biệt tại kích thước mobile 390px.
> - Xác minh vấn đề Dock có thể che nút “Tạo lô hàng” trong tea-a3. Nếu tái hiện được, sửa lỗi giao diện thay vì né tránh bằng cấu hình test.
> - Assertion trạng thái phải được giới hạn vào đúng đối tượng nghiệp vụ cần kiểm tra, không chỉ tìm nội dung văn bản bất kỳ trên trang.
>
> **3. Quản trị khác biệt kiểm thử**
>
> - Hoàn thiện mục F và F.2, ghi rõ từng khác biệt, nguyên nhân, phạm vi ảnh hưởng, phần coverage bị mất và bài kiểm thử thay thế.
> - Rà soát các spec hiện không chạy trong CI tại nhóm h. Phân loại rõ test cần chuyển đổi, test trùng lặp và test không còn phù hợp với kiến trúc Workspace.
> - Không thêm skip, force, phần tử ẩn hoặc nới lỏng assertion để đạt CI xanh.
> - Không làm suy yếu phân quyền, nghiệp vụ, bảo mật hoặc rào chắn OTP.
>
> **4. Quản lý PR và tài liệu**
>
> - Xử lý các PR còn lại tuần tự theo quan hệ phụ thuộc; không yêu cầu tất cả PR phải xanh đồng thời.
> - Ưu tiên xử lý xung đột liên quan cơ chế đăng nhập tự động của luồng G.
> - Rebase và chạy lại các kiểm thử bị ảnh hưởng sau khi baseline thay đổi.
> - Đồng ý gom Delivery Register và CHANGELOG vào một PR tài liệu, nhưng phải hoàn tất trước cổng nghiệm thu cuối.
> - Cập nhật đầy đủ quyết định PO này vào Decision Register và tài liệu tích hợp để tránh xin duyệt lặp lại.
>
> **5. Điều kiện nghiệm thu**
>
> Lấy `integrate/core-1.46.0` làm nhánh tích hợp mục tiêu tại thời điểm quyết định này. Nếu Core có phiên bản mới được phê duyệt, Tech Lead cập nhật baseline theo ADR 0007.
>
> Kết quả CI xanh của nhánh `integrate/core-1.45.0` chỉ được sử dụng làm bằng chứng lịch sử, không thay thế kết quả kiểm thử của phiên bản mới.
>
> Chỉ trình PO phê duyệt chuyển nhánh tích hợp về main khi:
>
> - Toàn bộ khác biệt kiểm thử đã được ghi nhận và xử lý theo quyết định trên.
> - Có kết quả review độc lập.
> - Integration Quality Gate xanh trên SHA tích hợp cuối cùng.
> - Không còn lỗi nghiêm trọng thuộc phạm vi tích hợp.
> - Có đầy đủ bằng chứng kiểm thử và tài liệu bàn giao.
>
> PO chưa phê duyệt chuyển nhánh về main hoặc triển khai production.
>
> Cho phép Tech Lead và Codex tiếp tục thực hiện ngay trong phạm vi đã duyệt. Không cần xin duyệt lại nếu không phát sinh thay đổi về kiến trúc, chính sách hoặc phạm vi sản phẩm.

Tech Lead ghi nhận và ánh xạ:

| Phần của quyết định | Việc làm | Nơi làm |
|---|---|---|
| 1, gạch 4 và 5 | Bộ kiểm thử điều hướng Workspace riêng (Launcher, Dock, Spotlight, vai trò, plugin; bấm thật, kiểm nội dung đích) và kiểm cả hai chiều phân quyền ở máy chủ | repo UI, `apps/web/tests/e2e/workspace/` |
| 2 | Giữ 100% trong test tự động, không đổi tỷ lệ mặc định của sản phẩm; kiểm 80% và 100% ở 1280 và 390 px; kiểm chứng việc Dock che nút "Tạo lô hàng" của tea-a3 và sửa giao diện nếu tái hiện; assertion trạng thái gắn vào đúng đối tượng nghiệp vụ | repo UI, `workspace-scale.spec.ts`, `story/tea-a3.spec.ts` |
| 3 | Hoàn thiện mục F và F.2 (nguyên nhân, phạm vi, coverage mất, bài thay thế); phân loại các spec không chạy trong CI (nhóm h) | repo UI, `docs/workspace-layer.md` |
| 4 | Xử lý PR theo phụ thuộc, ưu tiên xung đột đăng nhập tự động của W3-24 (PR #262); rebase và chạy lại kiểm thử bị ảnh hưởng khi baseline đổi; một PR tài liệu gom Delivery Register và CHANGELOG, xong trước cổng nghiệm thu cuối | Core |
| 5 | `integrate/core-1.46.0` là nhánh tích hợp mục tiêu; CI xanh của `integrate/core-1.45.0` chỉ là bằng chứng lịch sử | repo UI |

Chưa được duyệt (nguyên văn): "PO chưa phê duyệt chuyển nhánh về main hoặc triển khai production." Tech Lead chỉ trình PO việc chuyển nhánh tích hợp về `main` khi đủ năm điều kiện ở phần 5.

Phạm vi không cần xin duyệt lại (nguyên văn): "Cho phép Tech Lead và Codex tiếp tục thực hiện ngay trong phạm vi đã duyệt. Không cần xin duyệt lại nếu không phát sinh thay đổi về kiến trúc, chính sách hoặc phạm vi sản phẩm."

Tech Lead: quyết định này thay dòng "CHƯA được chủ dự án chấp nhận" của mục F.2 trong `docs/workspace-layer.md` (repo UI). Core không đổi tệp test nào vì quyết định này.

**W3-05, hai hành vi "đúng như đã dựng" (2026-12-03)**

Tech Lead báo chủ dự án hai chỗ probe W3-05 khác kế hoạch: việc của HTX khác trả 404 "Không tìm thấy việc này." (kế hoạch ghi 403/404), và đánh dấu đã đọc thông báo của người khác trả 200 mà không đổi gì (kế hoạch ghi "bị từ chối"), nên probe kiểm kết quả chứ không kiểm mã trả về. Chủ dự án trả lời nguyên văn: "đồng ý, em tiếp tục đi". Tech Lead đọc đó là đồng ý giữ hai hành vi này cho 1.46.0; câu trả lời không nêu tên từng hành vi. Cũng ghi trong thân PR #250.
