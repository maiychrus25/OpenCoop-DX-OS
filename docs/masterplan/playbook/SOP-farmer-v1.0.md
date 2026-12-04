<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Playbook Hộ nông dân (`farmer`) — Phiên bản `1.0.0`

- **Vai trò:** `farmer`
- **Trạng thái dữ liệu diễn tập:** `synthetic`
- **Yêu cầu bảo mật nền:** Sử dụng mã **PIN 6 số** riêng cho nông dân (`PO Item 4`); tránh các PIN yếu như `111111`, `123456` hoặc trùng số điện thoại.

## 1. Checklist hội nhập ngày đầu (`ONBOARDING_CHECKLISTS_BY_ROLE.farmer`)

| Mã mục | Nhiệm vụ thực hành | Thời lượng dự kiến | SOP & bước liên kết |
|---|---|---|---|
| `FRM-01` | Đăng nhập và đổi mã PIN 6 số an toàn | 5 phút | `SOP-JOURNAL-CARE-ESCALATION` (`journal.daily_entry`) |
| `FRM-02` | Ghi nhật ký canh tác hằng ngày kèm ảnh & xem ngày hết PHI | 10 phút | `SOP-JOURNAL-CARE-ESCALATION` (`journal.daily_entry`) |
| `FRM-03` | Đối chiếu phiếu cân búp tươi tại điểm thu mua | 10 phút | `SOP-WEIGHING-RECEIPT` (`weighing.ticket_verify`) |

## 2. Quy trình đơn giản hằng ngày

### A. Ghi nhật ký chăm sóc & kiểm tra thời gian cách ly PHI (`SOP-JOURNAL-CARE-ESCALATION` · `1.0.0`)
1. Chọn đúng thửa chè của gia đình, chọn công việc đã làm (bón phân, phun thuốc, làm cỏ, thu hái) và chụp ảnh minh họa nếu cần.
2. Khi phun thuốc BVTV, nhập đúng tên thuốc để hệ thống báo rõ ngày được phép hái trở lại.
3. Nếu thấy sâu bệnh lạ hoặc cần cán bộ xuống vườn xem, bấm gửi yêu cầu hỗ trợ để chuyển tuyến cho cán bộ kỹ thuật HTX.

### B. Kiểm tra phiếu cân tại điểm thu mua (`SOP-WEIGHING-RECEIPT` · `1.0.0`)
1. Sau khi cán bộ cân xong, mở phiếu cân trên điện thoại (hoặc đối chiếu trực tiếp) xem đúng số kg, loại chè và ngày cân chưa.
2. Nếu thấy sai số kg hoặc nhầm thửa, báo ngay cán bộ tại điểm cân để ghi nhận điều chỉnh trước khi khóa phiếu.
