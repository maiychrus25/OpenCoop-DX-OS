<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Quyết định của PO đóng Wave 3 & mở khóa Wave 4 (2026-12-04)

Tệp này ghi lại nguyên văn toàn bộ phản hồi của Chủ dự án (PO) cho gói đề xuất 17 điểm ngày 2026-12-04, làm căn cứ đóng Wave 3 (khi đạt đủ cổng) và mở nhánh phát triển Wave 4 (`integrate/wave4`).

## 1. Nguyên văn phản hồi của PO (2026-12-04)

### 1.1 Điều kiện đóng Wave 3

> Điều kiện đóng Wave 3
> Wave 3 chỉ được ghi nhận hoàn tất khi:
> - WG-INT xanh đầy đủ.
> - WG-DEMO-OFF xanh.
> - WG-MOB xanh.
> - WG-PROD xanh.
> - Không còn lỗi P0 liên quan mật khẩu, OTP, tenant isolation, money draft hoặc RAG classification.
> - Các test bảo mật ngoài CI đã được đưa vào CI.
> - Có báo cáo rõ mục nào LIVE, EXPERIMENTAL và ROADMAP.

### 1.2 Điều kiện mở Wave 4 & 9 nguyên tắc bắt buộc

> Điều kiện mở Wave 4
> Em cho phép đội bắt đầu triển khai các WP04, WP05-02, WP07-02, WP16-03, WP22-03 và WP23-02 sau khi phản hồi này được ghi vào decision log.
>
> Tuy nhiên:
> - Wave 4 được phát triển trên nhánh tích hợp riêng.
> - Không bật tính năng nhạy cảm trên dữ liệu thật khi chưa qua gate.
> - Không đổi số liệu Dashboard chính trước khi dual-run hoàn tất.
> - Không cho self-approval tiền thật.
> - Không đưa tài liệu chưa phân loại vào RAG.
> - Không gọi Vitality hoặc HPDI là điểm chính thức khi chưa đủ evidence.
>
> Nội dung phản hồi có thể gửi đội kỹ thuật
> PO xác nhận đồng ý triển khai 17 điểm để đóng Wave 3 và mở khóa Wave 4, với các điều chỉnh đã ghi rõ tại mục 3, 5, 7, 9, 11, 13 và 16.
>
> Các nguyên tắc bắt buộc:
>
> 1. Không merge khi các cổng WG-INT, WG-DEMO-OFF, WG-MOB và WG-PROD chưa xanh.
> 2. Nút đóng Modal phải đạt chuẩn chạm tối thiểu 44 px.
> 3. Chính sách mật khẩu phải phân biệt Farmer PIN 6 số và mật khẩu nhân viên tối thiểu 10 ký tự.
> 4. Self-approval chỉ được dùng trong sandbox, demo hoặc emergency policy có audit rõ ràng.
> 5. Dual-run phải hoàn tất trước khi đổi số liệu chính trên Dashboard hoặc kích hoạt AI goal liên quan.
> 6. Tài liệu chưa phân loại mặc định là Confidential và không được đưa vào RAG.
> 7. Vitality không được tự chấm điểm khi thiếu dữ liệu.
> 8. RPO/RTO là mục tiêu pilot, chưa phải SLA.
> 9. Mọi số liệu, AI proposal và trạng thái workflow phải phân biệt rõ dữ liệu thật, dữ liệu tổng hợp và dữ liệu chưa đủ bằng chứng.

### 1.3 Quyết định chi tiết của PO cho đủ 17 mục (nguyên văn)

> Quyết định của PO
> Em đồng ý mở khóa triển khai Wave 4 theo điều kiện, đồng thời chấp thuận phần lớn 17 đề xuất. Có 6 điểm cần bổ sung điều kiện để tránh tạo lỗ hổng sản phẩm hoặc bảo mật.

**Nhóm I**

| Mục | Quyết định (nguyên văn) |
|---|---|
| 1 | Đồng ý. Rebase lên 3ad1d252, chạy lại toàn bộ job và chỉ đóng WG-INT khi Release Acceptance xanh đầy đủ. |
| 2 | Đồng ý. Phải đưa các spec bảo mật và bài test “Sổ của HTX” vào CI trước khi merge UI lên main. |
| 3 | Đồng ý có điều chỉnh. Sửa nhãn “Ứng dụng đã ghim” và khoảng chừa Dock trước khi merge. Nút đóng Modal phải đạt tối thiểu 44 px. Tìm kiếm thực thể và trạng thái “Chưa có việc cần xử lý” có thể chuyển Wave 4. |
| 4 | Đồng ý. Vá cả ba lỗi. Chính sách mật khẩu phải phân biệt rõ Farmer dùng PIN 6 số và nhân viên dùng mật khẩu tối thiểu 10 ký tự. Phải có test đăng xuất xóa ngay bản nháp tiền. |
| 5 | Đồng ý có điều chỉnh. OTP bắt buộc cho platform_admin, manager, accountant. Officer phải được yêu cầu step-up khi thao tác PHI hoặc nghiệp vụ nhạy cảm. Password grant trên desktop chỉ được chấp nhận trong môi trường demo và phải ghi rõ giới hạn. |

**Nhóm II**

| Mục | Quyết định (nguyên văn) |
|---|---|
| 6 | Đồng ý với core.step_owners, needs_acceptance, nguồn/kết quả và RACI cố định cho pilot. |
| 7 | Đồng ý có điều chỉnh. Không cho phép self_approved mặc định trong giao dịch tiền thật. Chỉ dùng cho sandbox, demo hoặc tình huống khẩn cấp có cờ riêng, giới hạn rõ, lý do bắt buộc và audit đầy đủ. |
| 8 | Đồng ý với K = 3 ngày. Chỉ đưa period_closed_on_time_rate vào AI goal sau khi có baseline. Ưu tiên xử lý #208 và #209. |

**Nhóm III**

| Mục | Quyết định (nguyên văn) |
|---|---|
| 9 | Đồng ý dùng htx_profile_id, giới hạn Registry v1 và giữ Float hiện tại. Mỗi metric bắt buộc có đơn vị, kỳ đo, nguồn, owner, method version và trạng thái dữ liệu. |
| 10 | Đồng ý chuyển unique phone sang UNIQUE(htx_profile_id, phone). Bắt buộc có migration và test dữ liệu cũ. |
| 11 | Đồng ý chạy dual-run tối thiểu một kỳ quyết toán. Có thể phát triển Wave 4 ở chế độ shadow, nhưng chưa đổi số chính trên Dashboard hoặc kích hoạt A10 trước khi PO duyệt báo cáo đối soát. |

**Nhóm IV**

| Mục | Quyết định (nguyên văn) |
|---|---|
| 12 | Đồng ý. File chưa phân loại mặc định là Confidential, không đưa vào RAG và không gửi LLM ngoài. Chuyển A → B → C phải có log chênh lệch và người duyệt. |
| 13 | Đồng ý có điều chỉnh. para seed chỉ được tạo tài liệu tổng hợp, không chứa PII, ở trạng thái PUBLISHED/Internal. Chưa mở quyền đọc Internal cho kế toán và nông dân trước pilot. |

**Nhóm V**

| Mục | Quyết định (nguyên văn) |
|---|---|
| 14 | Đồng ý hoàn toàn. Loại bỏ appBonus và enabledAppCount khỏi điểm Vitality. Không có dữ liệu phải hiển thị no_data, không được tự cho 95/100. |

**Nhóm VI**

| Mục | Quyết định (nguyên văn) |
|---|---|
| 15 | Đồng ý với hpdi-formula@1.0.0 và hpdi-mini@1.0.0, làm tròn half-up một chữ số và giữ tổng H–P–D–I bằng 100. Phải gắn nhãn rõ đây là HPDI-Mini tự đánh giá. |
| 16 | Đồng ý có điều chỉnh. RPO ≤ 24 giờ và RTO ≤ 2 giờ là mục tiêu tham chiếu cho pilot, chưa được gọi là SLA sản phẩm. Staging chỉ dùng dữ liệu tổng hợp và khóa kết nối ra ngoài. |
| 17 | Đồng ý có điều kiện. Được xây dựng khung kỹ thuật, isHeld(scope) và policy phía sau feature flag. Chỉ bật trên dữ liệu thật sau khi hoàn tất phân loại dữ liệu, retention và Legal Hold. |

## 2. Ánh xạ thực thi kỹ thuật

| Mục / Nguyên tắc PO | Biện pháp kỹ thuật áp dụng |
|---|---|
| Nguyên tắc 1 & Mục 1–2 (không merge trước `WG-INT`, `WG-DEMO-OFF`, `WG-MOB`, `WG-PROD`) | Nhánh `fix/wave3-closeout-p0-and-decision-log` và `integrate/wave4` giữ mở/không merge vào `main` trước khi đủ 4 cổng xanh; phần UI (`OpenCoop-UI-Workspace`) rebase lên Core mới, đưa spec bảo mật ngoài CI + bài test "Sổ của HTX" vào CI và sửa nhãn/Dock trước khi xin merge. |
| Nguyên tắc 2 & Mục 3 (nút đóng Modal >= 44 px) | Cập nhật `.closeButton` trong `apps/web/src/components/ui/Modal/Modal.module.css` đạt `min-width: 44px; min-height: 44px` + Jest assertion. |
| Nguyên tắc 3 & Mục 4 (mật khẩu nhân viên vs Farmer PIN + money draft logout) | Vá `staffPasswordProblem` (`apps/web/src/domain/auth/weak-pin.ts`) chặn `<SĐT> + ký hiệu`, giữ nguyên `isWeakPin` cho Farmer PIN 6 số; xuất `clearAllMoneyDrafts()` trong `reauth-draft.ts` và gắn vào cả 3 điểm đăng xuất (`account-section.tsx`, `Sidebar.tsx`, `SignOutButton.tsx`) kèm test. Lưu ý kỹ thuật: Keycloak `passwordPolicy` cấp realm là toàn cục (không phân vai), nên chính sách phân biệt Farmer 6 số / Nhân viên >= 10 ký tự khi tự đổi mật khẩu trên Keycloak cần custom authenticator/SPI hoặc luồng đổi mật khẩu có kiểm vai trên Web API. |
| Mục 5 (Officer step-up PHI/nhạy cảm + Desktop password grant chỉ ở demo) | Gắn `await requireRecentAuth()` vào `PUT`/`DELETE /api/pesticides/[id]/label` (PHI), `POST /api/parcels/[id]/approve-harvest` (duyệt thu hoạch theo PHI) và `POST /api/lots/[id]/export-qr` (xuất QR truy xuất) khi `DXOS_MONEY_STEP_UP` bật; ghi rõ giới hạn trong `apps/staff-desktop/docs/core-integration.md` và `docs/rules-and-limits.md` rằng password grant của desktop chỉ dùng cho môi trường demo cô lập. |
| Nguyên tắc 4 & Mục 6–7 (`WP05-02` & `self-approval`) | `WP05-02` cấm `self_approved` mặc định trên giao dịch tiền thật; chỉ kích hoạt cho sandbox, demo hoặc tình huống khẩn cấp có cờ riêng, giới hạn rõ, lý do bắt buộc và audit đầy đủ. |
| Nguyên tắc 5 & Mục 8–11 (`WP16-03` & `dual-run`) | Mỗi metric bắt buộc đủ 6 trường (`unit`, `window`, `source`, `owner`, `method_version`, `data_status`); chuyển `UNIQUE(htx_profile_id, phone)` kèm migration + test dữ liệu cũ; chạy shadow dual-run >= 1 kỳ quyết toán trước khi đổi Dashboard hoặc A10. |
| Nguyên tắc 6 & Mục 12–13 (`WP07-02` & `para seed`) | File chưa phân loại = `CONFIDENTIAL` (cấm RAG & LLM ngoài); chuyển `A -> B -> C` ghi log chênh lệch + người duyệt; `para seed` chỉ sinh dữ liệu tổng hợp không PII ở `PUBLISHED/INTERNAL`, không mở quyền đọc `INTERNAL` cho kế toán/nông dân trước pilot. |
| Nguyên tắc 7, 8, 9 & Mục 14–17 (`WP04`, `WP03`, `WP22-03`, `WP23-02`) | `WP04` bỏ `appBonus`/`enabledAppCount` và mặc định có lợi; `hpdi-mini@1.0.0` gắn nhãn tự đánh giá; `RPO <= 24h` / `RTO <= 2h` là mục tiêu diễn tập pilot; staging dùng dữ liệu tổng hợp; `isHeld(scope)` nằm sau cờ tắt chờ thẩm định pháp lý. |
| Báo cáo `LIVE / EXPERIMENTAL / ROADMAP` | Ghi nhận tại `docs/masterplan/wave3/Status-LIVE-EXPERIMENTAL-ROADMAP.md`. |
