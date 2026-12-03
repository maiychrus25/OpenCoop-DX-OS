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

Cách đọc chặt: một điểm hoặc một mục chỉ là **đã quyết** khi một trong tám quyết định ở mục 1 nêu rõ nó. Dòng "chấp thuận định hướng triển khai 24 đề xuất ... với các điều chỉnh" chỉ duyệt hướng; bản điều chỉnh chi tiết không đi kèm nên nó không quyết điểm nào. Mọi điểm khác trong danh sách 35 điểm là **còn mở**. Phán quyết của Tech Lead được ghi là "Tech Lead", không đặt dưới tên PO.

| PO | DEC | Task | Điểm đã có câu trả lời (số trong danh sách 35 điểm) |
|---|---|---|---|
| 1 | DEC-01 | WP01-02 | — |
| 2 | DEC-01 | WP01-03, WP01-04 | 1 (phát hành Core v1.46.0 sau Release Gate). Điều kiện của quyết định 2: Workspace chỉ lên production sau kiểm thử tích hợp, Mobile và Demo-off (đây là điều kiện, không trả lời điểm 32–35) |
| 3 | DEC-03 (một phần), DEC-04 (một phần) | WP03-02, WP03-03 | 23, 24 (không công bố FULL) |
| 4 | DEC-09 (registry) | WP16-02, WP16-03 | — (quyết định 4 duyệt kiến trúc MetricRegistry và MetricReader; việc chuyển chỉ số hiện hành là điều kiện dual-run, đối soát, nghiệm thu, chưa phải câu trả lời cho điểm 19, 20, 22) |
| 5 | DEC-09 (quản trị người chịu trách nhiệm, kiểm soát tiền) | WP05-01, WP05-02 | 6 (kiểm soát hai người theo quy mô; không có công tắc tắt cho tiền; một quản lý là ngoại lệ có chính sách và audit), 28 |
| 6 | DEC-09 (vòng đời CODE–PARA), DEC-07 (retention, legal hold: chưa duyệt) | WP07-01, WP07-02, WP22-03 | 28 |
| 7 | DEC-07 (các biện pháp bảo mật), DEC-12 (dữ liệu gửi AI ngoài trong pilot) | WP22-02 | 5, 7, 8, 9, 10, 13, 15; điểm 14 không còn áp dụng cho pilot vì không gửi PII ra AI ngoài |
| 8 | DEC-10, DEC-13 | giao diện | — (giữ Design System và kiến trúc Workspace v4; chưa quyết cờ demo, dải băng, hay các điểm 3, 4) |

**Còn mở:** 2 (mật khẩu demo viết cứng trong repo UI công khai — đây là lỗi bảo mật, sửa theo quyết định 7; việc đổi mật khẩu ở nơi đã chạy demo là việc của chủ dự án), 3, 4 (giao diện: nút đổi giao diện trên điện thoại, tràn ngang), 11 (dòng audit cũ: cơ sở dữ liệu pilot mới hay nối lại chuỗi), 12 (phạm vi quyền đọc rộng), 16 (các việc pháp lý), 17 (tối thiểu hai quản lý trước pilot), 18 (hạn chốt kỳ K), 19, 20, 22 (chuyển chỉ số sang registry: chỉ có điều kiện dual-run, đối soát, nghiệm thu; chưa quyết chuyển), 21 (SĐT hộ duy nhất trong HTX), 25 (bảng gán trục — tạm không cần vì catalog vẫn Draft; suy luận của Tech Lead), 26 (làm tròn và radar), 27 (hỏi bộ ban hành), 29 (thứ tự RAG A-B-C), 30 (người giữ sổ tạm giữ, tạm giữ so với yêu cầu xoá), 31 (số năm lưu và phần vòng đời), 32, 33, 34, 35 (cờ demo `DXOS_WORKSPACE_DEMO`, dải băng "Chế độ trình diễn", khoá prefs theo người dùng, shell không có đường ghi: đề xuất của Tech Lead, chờ đồng ý rõ ràng).

**Phán quyết của Tech Lead khi ánh xạ (không thuộc văn bản PO; kèm giá nếu sai):**
- WP03-02, WP05-01, WP07-01, WP16-02 ở trạng thái In review với ghi chú "PO duyệt hướng 2026-12-03; còn N câu hỏi mở". Văn bản PO không nói duyệt tài liệu thiết kế, và nhiều mục bên trong (tiền, dữ liệu cá nhân, công bố chỉ số) còn mở. Không đánh dấu Done khi các mục này chưa chốt. Nếu sai: bốn dòng sang Done sau khi PO xác nhận.
- WP03-03 vẫn GATED vì phụ thuộc WP02-03 (EXTERNAL, cần người dùng thật); quyết định 3 duyệt phương pháp, không bỏ cổng dữ liệu pilot. Nếu sai: Mini-DTI bắt đầu muộn hơn.
- Các task chỉ còn vướng WP01-03 (WP04-03, WP05-02, WP16-03) vẫn GATED; WP01-03 là ưu tiên số một.
- WP01-02 đã xong: ADR 0007 đã nằm trên main qua PR #212 (merge 2026-12-02 20:45 UTC).
- Tech Lead (phán quyết của Tech Lead, ngoài văn bản PO): các task còn lại của WP22-02 được phép bắt đầu ở Core khi chúng thuộc quyết định 7 hoặc không cần quyết định nào (sửa không cần quyết định thuộc quyền Tech Lead); chúng chỉ phụ thuộc WP22-01 và WP01-02, đều đã xong. Việc nào cần điểm còn mở (11, 12, 16) thì chờ.
