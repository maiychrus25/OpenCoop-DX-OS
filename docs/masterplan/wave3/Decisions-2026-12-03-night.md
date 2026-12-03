<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Sổ quyết định đêm 2026-12-03 (Wave 3, Core)

Tệp này là tệp anh em của `PO-answers-2026-12-03.md`. Tệp kia chỉ chép lời chủ dự án cho tám câu hỏi đợt 2 (cộng cách đọc của Tech Lead), nên em không ghi thêm vào đó: đêm nay có thêm giao việc của chủ dự án, các ruling của Tech Lead và danh sách điều còn chờ chủ dự án, và ba loại này cần tách bạch với nhau.

Quy ước đọc: §1 là lời chủ dự án, chép nguyên văn. §2 là ruling của Tech Lead (không phải quyết định của chủ dự án; chủ dự án có thể đổi). §3 là việc **chưa** có trả lời; không mục nào trong §3 được coi là đã quyết. Trạng thái PR tính đến 2026-12-03 khoảng 23:45 giờ địa phương (UTC+7); chỗ nào chưa kiểm được trong cây mã này thì ghi "chưa kiểm".

## 1. Giao việc của chủ dự án đêm 2026-12-03 (khoảng 22:30, nguyên văn)

> Hoàn tất chuỗi merge Core: #264 → #259 → W3-26 (feat/staff-password-policy) → #255.
> Triển khai W3-28 (MONEY): thiết kế UX theo Design System + hộp thoại xác thực lại REAUTH_REQUIRED (Keycloak max_age, không mất dữ liệu đang nhập, desktop + 390px sáng/tối) ở components/features/ledger/.
> Hoàn tất toàn bộ Repo UI (integrate/core-1.46.0 — W3-15, W3-18..22 + vòng sửa release-workspace-demo-off.spec.ts) và chốt sổ wt-docs. đây là những công việc mà em cần thực hiện nhé

### Hướng CI của chủ dự án (sau đó cùng đêm)

> sửa lại là phục vụ cho quá trình phát triển được nhanh lên, khi mà mọi thứ công việc đã ổn thì chúng ta mới bật lại

Đã làm: PR #269 (merge 2026-12-03T17:57Z bởi chủ dự án, main `30141bd3`) thêm chế độ CI nhanh. Biến repository `CI_DEV_FAST=1` được đặt trên Core lúc 17:58Z theo lời chủ dự án. Khi bật, pull request và nhánh phụ chỉ chạy các job nhanh; tám job dựng stack chạy trên `main`, khi có tag và khi chạy tay (`gh workflow run ci.yml --ref <nhánh>`); push mới vào pull request huỷ lượt chạy trước của chính pull request đó; Release Acceptance không đổi. Hoàn lại (bật lại cổng đầy đủ): `gh variable delete CI_DEV_FAST`, không cần sửa code. Hệ quả ghi ở `docs/dev-setup.md`, mục "Chế độ CI nhanh khi phát triển": lỗi chỉ job dựng stack bắt được sẽ lộ sau merge, ở lượt chạy trên `main`. Chủ dự án chưa nói khi nào tắt; "khi mọi thứ ổn" chưa có ngày.

Mục tiêu ghi kèm trong thông điệp: "đẩy nhanh tiến độ dự án trong đêm nay phải xong toàn bộ công việc trong master product plan". Các luồng khác (W3-25, W3-29, W3-30, W3-31, W3-17 phần khung và các issue #263, #265, #266, #216, #217, #219, #221, #224, #225, #226, #229, #73) được giao cho người khác trong đêm; tài liệu này không ghi trạng thái của chúng.

Lệch so với thứ tự chủ dự án ghi: #262 được merge trước #264 (xem ruling 14 ở §2).

## 2. Ruling của Tech Lead trong đêm

Mỗi dòng là một ruling Tech Lead đã ghi trong sổ điều phối của đêm. Cột "Chi phí nếu sai" chép theo sổ. Cột "Thể hiện ở" chỉ nêu chỗ đã đối chiếu được trong cây mã này hoặc tên PR; chỗ thuộc repo UI ghi "repo UI, chưa kiểm". Các ruling thuần quy trình (chia luồng song song, ai sửa CHANGELOG và timelines, đẩy PR trước khi review lại xong, thời điểm chạy Release Acceptance của UI) không chép ở đây.

| # | Quyết định | Lý do | Chi phí nếu sai | Thể hiện ở |
|---|---|---|---|---|
| 1 | Danh sách kiểu tệp được tải lên (`DOCUMENT_TYPES`) = `APP_FILE_TYPES` + `text/plain`, `text/markdown`, các tệp Office, PDF, dấu thư mục, `application/octet-stream`. Đây là cách đọc của Tech Lead, chủ dự án có thể đổi | Dòng kế hoạch ghi "POST policy khoá kiểu"; đường cũ cho phép HTML/SVG phục vụ từ host cùng site | Một loại tệp của nhân viên bị từ chối cho tới khi mở rộng danh sách (một hằng số) | PR #260; `apps/web/src/domain/document/document-types.ts` (đã đối chiếu) |
| 2 | Hai lần tải lên đồng thời cùng tên: với khoá duy nhất, cả hai tệp cùng tồn tại và tên hiện hai lần (trả lời 6 đặt "không ghi đè" lên trước). Chủ dự án chưa xác nhận | Giữ nguyên tắc "không ghi đè" | Phải thêm quy tắc chống trùng sau này | PR #260 (mục #260 trong `CHANGELOG.md`) |
| 3 | Không thêm `DXOS_MONEY_STEP_UP_MAX_AGE_SECONDS`; stack phát hành giữ cờ mặc định; probe step-up là bước cuối, chỉ tạo lại `web` với cờ bật và chạy `release-stepup.spec.ts` (đăng nhập thật, đăng nhập lại qua SSO giữ `auth_time`, phiên có `authTime` sửa lùi 16 phút bị từ chối, đăng nhập mới thì ghi được) | Nói thật về điều probe chứng minh; không thêm núm cấu hình sản phẩm; không phụ thuộc thời gian cho các probe khác | Thêm một bước workflow phải bảo trì; xung đột khi rebase với #255 | PR #259 (mục #259 trong `CHANGELOG.md`: "Not covered: nobody waits 15 minutes") |
| 4 | Lỗ hổng I-2 (trang công khai lộ dữ liệu cá nhân) sửa ngay trong PR của luồng C (commit thứ ba: chỉ chọn các trường được hiển thị, thêm xác nhận trong Release Acceptance) | Cùng trang, cùng mục tiêu G-11, đường ngắn nhất để đóng một lỗ rò PII công khai | PR dài thêm một commit; chủ dự án được báo ở báo cáo kế tiếp | PR #257 (mục #257 trong `CHANGELOG.md`) |
| 5 | Tiền tố `DXOS_EXTERNAL_LLM=true` trong `smoke-care.sh` đi cùng PR của luồng A (thay đổi cần tới nó), không đi cùng luồng C | Đặt cạnh thay đổi cần nó | Xung đột một dòng | `platform/tests/smoke-care.sh` dòng 132 (đã đối chiếu); PR #261 |
| 6 | Luồng F được sửa `release-acceptance.yml` chỉ ở bước secrets (hunk nhỏ nhất) dù #255 đang mở; probe W3-35 không nằm trong `release-public.spec.ts` (luồng C giữ tệp này) | Không thì probe không qua được | Xung đột rebase với #255 | Chưa kiểm hunk cụ thể trong cây này; PR #258, #264 |
| 7 | D11 của Core: chỉ nêu tên một khoá lưu trữ chưa có tài liệu của Core; năm khoá còn lại của WP01-04 D11 là khoá của Workspace và thuộc repo UI | Ranh giới Core/UI | Thêm một dòng tài liệu về sau | PR #256 (mục #256 trong `CHANGELOG.md`); `DESIGN.md` dòng 331 (đã đối chiếu) |
| 8 | Các khác biệt kiểm thử (a)-(e) chưa ghi nhận được báo cho chủ dự án để chấp nhận phạm vi; không chặn đẩy/CI của nhánh tích hợp (đã chạy xanh trên `integrate/core-1.45.0`) nhưng chặn mọi bước hướng về main | Chủ dự án quyết phạm vi | Không có trước cổng | Xem ghi chú dưới bảng (chủ dự án trả lời sau đó) |
| 9 | Cờ sản xuất của W3-19 đóng khi lỗi: cờ `DXOS_WORKSPACE_DEMO` chỉ có hiệu lực khi bật **và** `DXOS_DEPLOYMENT` đúng bằng `demo` hoặc `dev`; compose phát hành ghi cứng `production` | Trả lời 1 của chủ dự án: không ảnh hưởng production dù có đặt; danh sách chặn sẽ bỏ hở các máy chưa đánh dấu | Máy demo không có dấu thì không hiện demo (thấy ngay, thêm một biến) | Repo UI, chưa kiểm |
| 10 | Không có phần nào của W3-19 đi vào Core: Core không có nơi đọc `DXOS_DEPLOYMENT` hay `DXOS_WORKSPACE_DEMO`; ADR 0007 quyết định 1 giữ chữ của Workspace ngoài Core. Huỷ PR Core đã định cho các tệp W3-19 | Ranh giới ADR 0007 | Thêm ba khác biệt tệp Core cần ghi nhận ở lớp UI | Repo UI, chưa kiểm |
| 11 | W3-22: tên dự phòng "HTX Tân Cương" (X3) thay bằng nhãn trung tính của Core, không xoá | Còn đường tới được và sẽ hiện tên một HTX demo thật cho HTX khác | HTX hiếm gặp thấy nhãn trung tính thay vì một tên sai | Repo UI, chưa kiểm |
| 12 | Commit đợt 1 của UI chưa đẩy lên `integrate/**` cho tới khi W3-20/W3-21 làm 11 ca xanh (sao lưu ra nhánh ngoài `integrate/**` nếu CI không kích hoạt ở đó) | Dòng kế hoạch cấm merge test đỏ | Commit chỉ nằm trong worktree tạm vài giờ | Repo UI, chưa kiểm |
| 13 | Phiên không có `userId` không đọc và không ghi gì (một khoá chung theo `htxCode`+vai sẽ trộn ghi chú của hai người) | Tránh lẫn dữ liệu giữa người | Hai test cần thêm prop `userId`; người dùng thật luôn có id | Repo UI, chưa kiểm |
| 14 | Merge #262 (luồng G, OTP) **trước** train #264, đổi thứ tự đã ghi; #264 merge sau, #255 sau train | #262 xanh 35/35 trên `3f15beb3` (CI 47121114419, RA 47121115492, 9 dòng `probe_w3_24` đã đọc), review sạch; chủ dự án muốn chốt đăng nhập luồng G trước; bên đến sau phải chạy lại CI dù sao | Train cần sửa cho đăng nhập OTP thay vì #262 cần sửa | `main` có `9940d351` (#262) rồi `1635f185` (#264) (đã đối chiếu bằng `git log origin/main`) |
| 15 | Merge train: PR #264 gom #258 (F), #261 (A), #260 (B) bằng `--no-ff`, không xung đột; một lần chạy trên cây gộp thay cho ba vòng CI nối tiếp | Quy tắc của chủ dự án (W3-15, mục 4) yêu cầu chạy lại test bị ảnh hưởng khi baseline đổi | Một lỗi chặn ba luồng cùng lúc (tiêu đề job lỗi chỉ ra luồng; bỏ nhánh đó khỏi train rồi đẩy lại) | PR #264, merge commit `1635f185` |
| 16 | Footer "Bản thiết kế tương tác" chỉ hiện khi demo bật | Đó là nhãn bản mẫu; người dùng thật không được đọc sản phẩm như bản mô phỏng | Một điều kiện để gỡ | Repo UI, chưa kiểm |
| 17 | W3-20 M5: huy hiệu và trạng thái rỗng chỉ dựng từ dữ liệu có sẵn trên các mục điều hướng, không gọi thêm, không số mẫu; thiếu dữ liệu thì dòng giữ "một phần" và báo chủ dự án | Không bịa số | Thêm một vòng | Repo UI, chưa kiểm |
| 18 | Trạng thái rỗng chỉ khi mọi huy hiệu `navItems` bằng 0 **và** shell nhận được nguồn huy hiệu; vai không có nguồn (kế toán) không có câu đó | Shell không được nói "không có gì phải làm" khi không biết | Màn hình chính của kế toán rỗng không có câu trấn an | Repo UI, chưa kiểm |
| 19 | Vòng 2 của đợt 2 đổi `nav-items.tsx` và `role-menus.test.ts` của Core bị từ chối; vòng 3: khôi phục hai tệp về `d4832b80`, bỏ câu trạng thái rỗng, giữ các dòng việc mở của app chủ | Không thể phân biệt 0 với không biết nếu không đổi Core; nguồn trả 0 khi lỗi sẽ thành "không có việc" giả; không đổi kỳ vọng test của Core | W3-20 M5 trạng thái rỗng chưa dựng, thành mục của chủ dự án (§3, mục 4) | Repo UI, chưa kiểm |
| 20 | M6 giữ nguyên (không có cổng env hay skip cho e2e không stack, vì chủ dự án cấm skip); M7 chuyển sang danh sách chủ dự án | Dấu vết Playwright giữ lại khi lỗi chứa mật khẩu demo đã gõ; giá trị đó đã công khai trong tài liệu (sổ ghi: "his decision 2"; chưa kiểm là quyết định nào) | Không có trong CI | Repo UI, chưa kiểm (xem §3 mục 10) |
| 21 | Khoảng chừa Dock = token của shell trên `.desktopRoot`, dùng trong `lots.module.css` với dự phòng `0px`; Modal dùng chung (khoảng 16 màn hình) **không** mở rộng | Shell sở hữu Dock; dự phòng giữ Core và cửa sổ iframe không đổi | Một hunk CSS; phạm vi Modal là câu hỏi cho chủ dự án (§3 mục 6) | Repo UI, chưa kiểm |
| 22 | Bài đăng xuất thêm kiểm tra `#username` của Keycloak; nếu đỏ thì đó là phát hiện sản phẩm, không làm mềm | Không nới assertion | — | Repo UI, chưa kiểm |
| 23 | Bài e2e mới của W3-28 có **hộ thử riêng**, `release-acceptance.yml:319` giữ nguyên | Giữ đúng bằng chứng audit hiện có (`INSERT,UPDATE`) | Thêm một dòng hộ trong stack phát hành | Nhánh `feat/money-reauth-dialog`: `release-stepup.spec.ts`, dòng 25 (hộ `PROBE-150` cho 390 px); `.github/workflows/release-acceptance.yml` (đã đối chiếu) |
| 24 | Bản nháp tại W3-28 mang `userId`, bị quét khi form tiền gắn vào (cũ/không đọc được/của người khác); đăng xuất chỉ xoá nếu có một handler trung tâm | Tránh người này đọc nháp người kia | Số tài khoản ngân hàng có thể nằm trong `sessionStorage` của tab đã đóng phiên tới 10 phút | Nhánh `feat/money-reauth-dialog`: `reauth-draft.ts` (`sweepDrafts`, `DRAFT_MAX_AGE_MS`) (đã đối chiếu) |
| 25 | Ba chỗ đăng xuất (`account-section.tsx:46`, `Sidebar.tsx:208`, `SignOutButton.tsx:16`) **không** sửa trong W3-28; giới hạn đưa vào thân PR và báo chủ dự án | Lời giao của chủ dự án nêu `components/features/ledger/` | Một PR nhỏ nữa thêm bước xoá phía client | Mục "Not covered" của W3-28 trong `CHANGELOG.md`; §3 mục 12 |
| 26 | `Modal` nhà thêm prop tuỳ chọn `describedBy` (chỉ cộng thêm); kích thước nút đóng (M4) để nguyên | Nút đóng nằm ngoài phạm vi dòng này | — | Nhánh `feat/money-reauth-dialog`: `apps/web/src/components/ui/Modal/Modal.tsx` (đã đối chiếu); §3 mục 13 |
| 27 | M10 (tiêu đề "Ứng dụng đã ghim" liệt kê cả danh mục) không sửa | Là chữ sản phẩm, thuộc chủ dự án | — | Repo UI, chưa kiểm (xem §3 mục 7) |
| 28 | Không merge khi các kiểm tra còn đang chạy: một lần merge #267 khi ba job stack còn chờ bị hệ thống phân quyền của phiên từ chối và không bị lách; #267 merge khi đủ 35/35 | Một merge sớm có thể mang lỗi mà job chưa xong sẽ bắt | Một merge chậm hơn vài phút | PR #267 (merge `2c272257`, 2026-12-03T18:09Z) |

Ghi chú cho dòng 8: chủ dự án đã trả lời sau đó (khoảng 21:20 cùng ngày, quyết định "PO Decision — W3-15 Workspace Integration"): "PO đồng ý có điều kiện với 8 nhóm khác biệt kiểm thử (a–h) được ghi nhận tại mục F.2 của `docs/workspace-layer.md`". Văn bản quyết định đó không nằm trong cây mã này, và `docs/workspace-layer.md` thuộc repo UI (không có ở đây; chưa kiểm). Cùng quyết định ghi: "PO chưa phê duyệt chuyển nhánh về main hoặc triển khai production." Phần "Tỉ lệ giao diện" và "Quản lý PR và tài liệu" của quyết định đó vẫn là điều kiện đi kèm; các mục 2, 3 của §3 bên dưới là phần F.2 còn mở.

Các ruling còn lại của sổ (chia luồng song song, ai viết CHANGELOG/timelines, đẩy PR trước khi review lại xong, thời điểm Release Acceptance của UI, không đổi `release-acceptance.yml` khi #255 mở, #255 merge sau train) là quy trình điều phối, không chép ở đây.

## 3. Điều đang chờ chủ dự án (chưa có trả lời)

Danh sách đánh số theo thứ tự của hồ sơ tổng hợp đêm 2026-12-03. Với mỗi mục: điều bị ảnh hưởng, và phương án khi hồ sơ nêu.

1. **Kho Actions của repo UI đã đầy.** Ảnh hưởng: UI Release Acceptance không tải được artifact (run 47147637315). Phương án: tăng hạn mức lưu trữ, hoặc cho phép xoá 30 artifact cũ (0,99 GB; mức dùng được tính lại sau 6-12 giờ).
2. **"Sổ của HTX" chưa có test mở qua Workspace.** Ảnh hưởng: F.2 dòng f ở trạng thái một phần. Hồ sơ không nêu phương án.
3. **F.2 dòng a1-a3, b1-b3, g chưa có test thay thế một-một.** Ảnh hưởng: các dòng này ghi "một phần — chờ PO". Hồ sơ không nêu phương án.
4. **W3-20: trạng thái rỗng "Chưa có việc cần xử lý" chưa dựng.** Ảnh hưởng: Core không phân biệt được 0 với không biết hoặc lỗi (xem ruling 18-19). Hồ sơ không nêu phương án; ruling 19 nói muốn dựng thì phải đổi Core.
5. **Workspace chưa có tìm kiếm thực thể cho thành viên và lô (mục 8-13).** Ảnh hưởng: điều hướng Workspace. Hồ sơ không nêu phương án.
6. **Modal dùng chung (khoảng 16 màn hình) và modal nhật ký nông dân có thể nằm dưới Dock ở tỉ lệ 100%.** Ảnh hưởng: chỉ form lô được chừa khoảng Dock (ruling 21). Hồ sơ không nêu phương án.
7. **Tiêu đề "Ứng dụng đã ghim" ở trang chủ liệt kê mọi app trong danh mục, không phải app đã ghim.** Ảnh hưởng: chữ sản phẩm (ruling 27). Hồ sơ không nêu phương án.
8. **Spec bảo mật ngoài CI còn phải chuyển đổi trước khi xin lên main:** officer-farmer 05, 8-11 SEC-001, 8-2 T6, 8-6, 8-8 T9/T10, 8-9, 9-1 N1-N3. Ảnh hưởng: điều kiện chuyển nhánh tích hợp về main theo lời chủ dự án ("không làm suy yếu phân quyền, nghiệp vụ, bảo mật").
9. **Còn nợ một lần kiểm trên thiết bị thật ở 390 px.** Ảnh hưởng: WG-MOB và W3-17 (biên bản Mobile 390).
10. **Dấu vết Playwright giữ khi lỗi chứa mật khẩu demo đã gõ.** Ảnh hưởng: nơi lưu artifact của CI (ruling 20). Giá trị đã công khai trong tài liệu.
11. **W3-26: quy tắc 10 ký tự chỉ áp cho mật khẩu tạm; chính sách mật khẩu của realm là `length(6)` cho mọi người.** Ảnh hưởng: mật khẩu nhân viên tự chọn ở bước đổi mật khẩu chỉ bị Keycloak kiểm theo chính sách đó (PR #267). Phương án: quy tắc theo vai, hoặc regex realm `^([0-9]{6}|.{10,})$`.
12. **W3-28: đăng xuất không xoá nháp tiền trong `sessionStorage`** (ba chỗ gọi một server action). Ảnh hưởng: một nháp có số tài khoản ngân hàng có thể nằm lại trong tab tới khi form tiền gắn lại hoặc đóng tab (nháp hết hiệu lực sau 10 phút nhưng chỉ bị xoá khi quét). Giới hạn này nằm ở PR #268 (W3-28, đã merge 2026-12-04, main `ad08996d`). Phương án theo ruling 25: một PR nhỏ thêm bước xoá phía client.
13. **W3-28: nút đóng của `Modal` nhà nhỏ hơn mục tiêu chạm 44 px; người nhiều vai quay lại từ đăng nhập lại với vai mặc định.** Ảnh hưởng: UX trên điện thoại, phạm vi component dùng chung (ruling 26). Hồ sơ không nêu phương án.
14. **Mật khẩu demo đang công khai trong `docs/demo-and-qa.md`.** Ảnh hưởng: mọi stack dùng tài khoản demo. Đổi mật khẩu là việc của chủ dự án (tệp tồn tại trong cây này; em không ghi giá trị ở đây).
15. **Bản vá 1.46.1 cho lỗ rò `/htx` đã sửa ở #257.** Ảnh hưởng: các cài đặt đang chạy 1.46.0 vẫn có lỗ rò cho tới khi phát hành (`CHANGELOG.md`, mục #257 nói 1.46.0 và trước đó bị ảnh hưởng). Hồ sơ không nêu phương án khác ngoài việc phát hành bản vá.
16. **Ứng dụng desktop của nhân viên đăng nhập bằng password grant nên qua được mà không cần mã một lần.** Ảnh hưởng: rào OTP của #262 không áp cho đường này. Hồ sơ không nêu phương án.
17. **Các đường tiền ngoài cờ step-up:** điều chỉnh sổ cái, thanh toán bán hàng, chi trả của mini-app, tài khoản ngân hàng của nhân viên. Ảnh hưởng: #259 và W3-28 không bao phủ (mục "Not covered" của #259). Hồ sơ không nêu phương án.
18. **Token MCP cấp trước khi nâng vai vẫn dùng được tới 5 phút.** Ảnh hưởng: W3-26 (PR #267, "Not covered"). Hồ sơ không nêu phương án.
19. **`AGENTS.md` nêu `scripts/check-docs.js` và `SYSTEM_DOCUMENTATION.md` nhưng hai tệp này không tồn tại.** Ảnh hưởng: quy tắc "docs-check sạch trước khi báo xong" không chạy được (đã kiểm: cả hai tệp không có trong cây này). Hồ sơ không nêu phương án.
20. **Gói bằng chứng:** `?names=1` hoãn; `activity_detail` (văn bản tự do) và `approved_by_id` chưa được che; danh sách kiểu tệp tải lên, trần 50 MB và giới hạn 218 ký tự là lựa chọn của Tech Lead; `./dxos builder` không nằm sau `DXOS_EXTERNAL_LLM`. Ảnh hưởng: PR #258, #260, #261. Hồ sơ không nêu phương án.
21. **Cổng tích hợp UI `integrate/core-1.46.0` (đầu `eccefd95`, lượt chạy 47156467158): lỗi hạ tầng trên SHA cuối, chấp nhận hay chạy lại.** 19 job xanh, gồm Unit Tests, Browser Smoke (Core) với bộ test điều hướng Workspace, Sector Acceptance. Không xanh: Builder Smoke (runner hết đĩa), Platform Smoke Test (bị huỷ ở giới hạn 45 phút của job), Browser Smoke (Store & Apps) (bị huỷ ở giới hạn 40 phút, trước bước câu chuyện Dragon Fruit). UI Release Acceptance vẫn bị chặn bởi hạn mức lưu trữ artifact (mục 1). Nhánh chưa chuyển về main. Ảnh hưởng: WG-INT chưa đạt trên SHA cuối. Phương án: chấp nhận ba job đó là lỗi hạ tầng, hoặc chạy lại sau khi giải phóng kho artifact.

Ngoài danh sách của hồ sơ, các ruling 2 (tên trùng đồng thời) và 8 (khác biệt a-e) cũng đang chờ chủ dự án xác nhận (xem §2).
