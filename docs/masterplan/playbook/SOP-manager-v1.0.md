<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Playbook Quản lý HTX (`manager`) — Phiên bản `1.0.0`

- **Vai trò:** `manager`
- **Trạng thái dữ liệu diễn tập:** `synthetic` (dữ liệu tổng hợp HTX mẫu, không dùng dữ liệu thật khi huấn luyện)
- **Yêu cầu bảo mật nền:** Mật khẩu nhân viên tối thiểu 10 ký tự + **OTP bắt buộc** khi đăng nhập (`PO Item 4, 5`).

## 1. Checklist hội nhập ngày đầu (`ONBOARDING_CHECKLISTS_BY_ROLE.manager`)

| Mã mục | Nhiệm vụ thực hành | Thời lượng dự kiến | SOP & bước liên kết |
|---|---|---|---|
| `MGR-01` | Kích hoạt OTP và kiểm tra phạm vi HTX đang quản lý | 10 phút | `SOP-BANK-MONEY-STEPUP` (`payment.money_approval_stepup`) |
| `MGR-02` | Duyệt chốt kỳ quyết toán `K = 3` ngày trên sandbox | 15 phút | `SOP-SETTLEMENT-CLOSE-K3` (`settlement.period_close_k3`) |
| `MGR-03` | Phân loại và xuất bản 1 SOP mẫu trong kho PARA | 15 phút | `SOP-PARA-DOC-PUBLISH` (`document.para_publish`) |
| `MGR-04` | Kiểm tra step-up xuất QR truy xuất và ca care chuyển tuyến | 10 phút | `SOP-LOT-TRACEABILITY-QR` (`lot.qr_export`) |

## 2. Quy trình trọng tâm

### A. Phê duyệt giao dịch tiền & đổi tài khoản ngân hàng (`SOP-BANK-MONEY-STEPUP` · `1.0.0`)
1. Xác nhận phiên đăng nhập đã xác thực OTP.
2. Mọi bản nháp chi trả do Kế toán lập phải do Quản lý (khác người lập) rà soát; **không dùng `self_approved` mặc định trên tiền thật** (`PO Item 7`).
3. Khi thay đổi tài khoản ngân hàng thụ hưởng, đối chiếu chứng từ gốc và thực hiện step-up xác thực lại trước khi lưu.
4. Luôn bấm **Đăng xuất** khi rời máy để xóa sạch bản nháp tiền tạm.

### B. Chốt kỳ quyết toán `K = 3` ngày (`SOP-SETTLEMENT-CLOSE-K3` · `1.0.0`)
1. Kiểm tra bảng tổng hợp phiếu cân, tạm ứng và số dư kỳ trước của từng hộ.
2. Kiểm tra báo cáo đối soát song song (dual-run) nếu đang chuyển tiếp sổ cũ.
3. Duyệt chốt kỳ trong thời hạn tối đa `K = 3` ngày sau khi kết thúc kỳ (`PO Item 8`).

### C. Phân loại & xuất bản tài liệu PARA (`SOP-PARA-DOC-PUBLISH` · `1.0.0`)
1. Tài liệu chưa gắn nhãn mặc định là `CONFIDENTIAL`, bị chặn khỏi RAG và LLM ngoài (`PO Item 12`).
2. Chỉ duyệt phiên bản đã qua quét mã độc sạch (`clean`) và khác người soạn đối với SOP/an toàn thực phẩm.
3. Khi bấm Publish, con trỏ `current_version_id` chuyển sang phiên bản mới mà vẫn giữ nguyên lịch sử phiên bản cũ trong `_store/`.
4. Không mở quyền đọc `INTERNAL` cho Kế toán và Nông dân trước khi mở pilot (`PO Item 13`).
