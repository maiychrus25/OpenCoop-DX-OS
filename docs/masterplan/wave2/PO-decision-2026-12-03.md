<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Quyết định PO — Wave 2 Product Consolidation (03/12/2026)

Trạng thái: ĐÃ DUYỆT bởi chủ dự án (PO) ngày 03/12/2026, trả lời danh sách 35 điểm quyết định Tech Lead gửi cùng ngày. Phần 1 chép nguyên văn quyết định. Phần 2 là ánh xạ của Tech Lead sang Decision Register, backlog và các tài liệu WP; phần này là cách đọc của Tech Lead, PO có thể sửa.

## 1. Nguyên văn

PO chấp thuận định hướng triển khai 24 đề xuất thuộc nhóm A, B, C, D và E, với các điều chỉnh và ràng buộc trong bản quyết định PO.

**Yêu cầu thực hiện**

1. Core tiếp tục là upstream, Workspace là downstream theo ADR 0007. Không phát triển trùng domain, API và Database trên hai repository.
2. Cho phép phát hành Core v1.46.0 sau khi đạt đầy đủ Release Gate. Workspace chỉ được triển khai production khi đã hoàn thành kiểm thử tích hợp, Mobile và Demo-off.
3. Phê duyệt triển khai hpdi-formula@1.0.0 và hpdi-mini@1.0.0. Catalog DTI nông nghiệp tiếp tục ở trạng thái Draft. Không công bố Full DTI quốc gia hoặc TOPSIS tự xây dựng.
4. Duyệt kiến trúc MetricRegistry và MetricReader. Chưa chuyển các chỉ số hiện hành cho tới khi hoàn thành dual-run, đối soát và nghiệm thu.
5. Duyệt 5 RÕ, quản trị người chịu trách nhiệm và kiểm soát tài chính theo quy mô HTX. Ngoại lệ một người quản lý phải có chính sách và audit; không vô hiệu hóa các rào chắn tiền và an toàn thực phẩm.
6. Duyệt quản trị vòng đời CODE–PARA, phiên bản bất biến và SOP. Không mặc định lưu mọi dữ liệu cá nhân vô thời hạn. Chính sách retention và Legal Hold phải được thẩm định.
7. Duyệt MFA, step-up authentication, phân loại dữ liệu, giới hạn URL và bảo vệ dữ liệu công khai. Pilot không truyền tài liệu nội bộ nguyên văn hoặc PII sang LLM bên ngoài.
8. Giữ nguyên Design System và kiến trúc Workspace v4; cải thiện giao diện theo UI/UX Master Design. Không mở rộng ngành dọc hoặc xây dựng phân hệ ngoài phạm vi đã duyệt.

**Yêu cầu bàn giao**

Tech Lead cập nhật Decision Register, backlog và các tài liệu WP tương ứng; phân rã PR theo phạm vi nhỏ, có acceptance criteria, test, bằng chứng CI và phương án rollback.

Không đánh dấu Done nếu chỉ mới hoàn thành code. Những thay đổi liên quan tiền, bảo mật, dữ liệu cá nhân và công bố chỉ số phải có kết quả kiểm thử thực tế.

Không tự động bật feature flag, merge hoặc triển khai production khi chưa vượt qua cổng nghiệm thu tương ứng.

**Mục tiêu:** Hoàn thiện chiều sâu, tăng độ tin cậy và chuẩn bị cho pilot OpenCoop thực tế.

## 2. Ánh xạ của Tech Lead

Bản "các điều chỉnh" chi tiết của 24 đề xuất không đi kèm. Tech Lead ánh xạ theo tám quyết định trên; điểm nào trong danh sách 35 điểm mà tám quyết định không trả lời thì giữ là **còn mở**.

| PO | DEC | Task | Điểm đã có câu trả lời (số trong danh sách 35 điểm) |
|---|---|---|---|
| 1 | DEC-01 | WP01-02 | — |
| 2 | DEC-01, DEC-09 (cờ demo) | WP01-03, WP01-04 | 1 (phát hành sau Release Gate; giá model gateway là cấu hình triển khai, bản phát hành vẫn an toàn vì chạy model nội bộ), 3, 4, 32, 33 (demo trên máy thật chỉ sau cờ + dải băng, và Workspace không lên production trước khi qua test demo-off), 34, 35 |
| 3 | DEC-03 (một phần), DEC-04 (một phần) | WP03-02, WP03-03 | 23, 24 (không công bố FULL), 26 |
| 4 | DEC-09 (registry) | WP16-02, WP16-03 | 19 (chỉ chuyển sau dual-run, đối soát, nghiệm thu), 20, 22 |
| 5 | DEC-09 (step_owners, nghiệm thu, hai người) | WP05-01, WP05-02 | 6 (kiểm soát hai người theo quy mô; không có công tắc tắt cho tiền — trường hợp một quản lý là ngoại lệ có chính sách và audit), 17, 18, 28 |
| 6 | DEC-09 (bảng tài liệu), DEC-07 (retention, legal hold: chưa duyệt) | WP07-01, WP07-02, WP22-03 | 28, 29, 31 (phần vòng đời) |
| 7 | DEC-07 (các biện pháp bảo mật), DEC-12 (dữ liệu gửi AI ngoài trong pilot) | WP22-02 | 5, 7, 8, 9, 10, 12, 13, 15; điểm 14 không còn áp dụng cho pilot vì không gửi PII ra AI ngoài |
| 8 | DEC-10, DEC-13 | WP01-03, giao diện | 3, 4 |

**Còn mở:** 2 (mật khẩu demo viết cứng trong repo UI công khai — đây là lỗi bảo mật, sửa theo quyết định 7; việc đổi mật khẩu ở nơi đã chạy demo là việc của chủ dự án), 11 (dòng audit cũ: cơ sở dữ liệu pilot mới hay nối lại chuỗi), 16 (các việc pháp lý), 21 (SĐT hộ duy nhất trong HTX), 25 (bảng gán trục — tạm không cần vì catalog vẫn Draft), 27 (hỏi bộ ban hành), 30 (người giữ sổ tạm giữ, tạm giữ so với yêu cầu xoá), 31 (số năm lưu).

**Phán quyết của Tech Lead khi ánh xạ (kèm giá nếu sai):**
- WP03-02, WP05-01, WP07-01, WP16-02 chuyển Done: sản phẩm của các task này là tài liệu thiết kế đã review độc lập cộng quyết định PO; quy tắc "không Done khi chỉ có code" áp dụng cho task viết mã. Nếu sai: bốn dòng về lại In review.
- WP03-03 vẫn GATED vì phụ thuộc WP02-03 (EXTERNAL, cần người dùng thật); quyết định 3 duyệt phương pháp, không bỏ cổng dữ liệu pilot. Nếu sai: Mini-DTI bắt đầu muộn hơn.
- Các task chỉ còn vướng WP01-03 (WP04-03, WP05-02, WP16-03) vẫn GATED; WP01-03 là ưu tiên số một.
- Các task còn lại của WP22-02 mà quyết định 7 đã duyệt được phép bắt đầu ở Core (chỉ phụ thuộc WP22-01 và WP01-02, đều đã xong).
