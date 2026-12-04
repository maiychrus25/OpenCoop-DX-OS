<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Playbook Kế toán HTX (`accountant`) — Phiên bản `1.0.0`

- **Vai trò:** `accountant`
- **Trạng thái dữ liệu diễn tập:** `synthetic`
- **Yêu cầu bảo mật nền:** Mật khẩu nhân viên tối thiểu 10 ký tự + **OTP bắt buộc** (`PO Item 4, 5`).
- **Giới hạn quyền tài liệu trước pilot (`PO Item 13`):** Kế toán chưa được đọc tài liệu mức `INTERNAL` hoặc xuất dữ liệu `INTERNAL`/`CONFIDENTIAL`/`RESTRICTED`.

## 1. Checklist hội nhập ngày đầu (`ONBOARDING_CHECKLISTS_BY_ROLE.accountant`)

| Mã mục | Nhiệm vụ thực hành | Thời lượng dự kiến | SOP & bước liên kết |
|---|---|---|---|
| `ACC-01` | Thiết lập OTP và thử cập nhật tài khoản ngân hàng có step-up | 15 phút | `SOP-BANK-MONEY-STEPUP` (`payment.bank_update`) |
| `ACC-02` | Đối soát phiếu cân – tạm ứng và chuẩn bị chốt kỳ `K = 3` | 20 phút | `SOP-SETTLEMENT-CLOSE-K3` (`settlement.period_reconcile`) |
| `ACC-03` | Lập nháp chi trả trình Quản lý duyệt đúng nguyên tắc 2 người | 10 phút | `SOP-BANK-MONEY-STEPUP` (`payment.money_approval_stepup`) |

## 2. Quy trình trọng tâm

### A. Cập nhật ngân hàng & lập nháp tiền (`SOP-BANK-MONEY-STEPUP` · `1.0.0`)
1. Đăng nhập bằng mật khẩu nhân viên + OTP.
2. Khi đổi số tài khoản ngân hàng của hộ hoặc HTX, thực hiện bước step-up theo yêu cầu hệ thống và đối chiếu chứng từ gốc.
3. Lập bản nháp chi trả, kiểm tra kỹ VietQR, số tiền và người thụ hưởng rồi gửi Quản lý duyệt (tuyệt đối không tự duyệt giao dịch tiền thật).
4. Trước khi rời máy hoặc kết thúc ca, bấm **Đăng xuất** để hệ thống xóa toàn bộ bản nháp tiền tạm trên trình duyệt.

### B. Đối soát & chuẩn bị chốt kỳ `K = 3` (`SOP-SETTLEMENT-CLOSE-K3` · `1.0.0`)
1. Rà soát toàn bộ phiếu cân đã xác nhận và các khoản ứng vật tư trong kỳ của từng hộ thuộc đúng HTX.
2. Kiểm tra công thức: `tiền thực nhận = tiền lá − tạm ứng + số dư nợ/có đầu kỳ` (nếu âm thì chi trả bằng `0` và kết chuyển công nợ sang kỳ sau).
3. Nếu phát hiện lệch giữa sổ tay và hệ thống, lập danh sách đối chiếu từng phiếu để Quản lý duyệt xử lý trước mốc `K = 3` ngày.
