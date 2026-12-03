<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Playbook Cán bộ kỹ thuật / Thu mua (`officer`) — Phiên bản `1.0.0`

- **Vai trò:** `officer`
- **Trạng thái dữ liệu diễn tập:** `synthetic`
- **Yêu cầu bảo mật nền:** Mật khẩu nhân viên tối thiểu 10 ký tự; bắt buộc xác thực **step-up** khi thao tác thông tin cách ly thuốc BVTV (PHI), duyệt thu hoạch hoặc xuất mã QR (`PO Item 5`).

## 1. Checklist hội nhập ngày đầu (`ONBOARDING_CHECKLISTS_BY_ROLE.officer`)

| Mã mục | Nhiệm vụ thực hành | Thời lượng dự kiến | SOP & bước liên kết |
|---|---|---|---|
| `OFF-01` | Lập phiếu cân búp tươi và kiểm tra cảnh báo PHI | 15 phút | `SOP-WEIGHING-RECEIPT` (`weighing.leaf_receipt`) |
| `OFF-02` | Kiểm tra truy xuất lô và thực hiện step-up xuất QR | 15 phút | `SOP-LOT-TRACEABILITY-QR` (`lot.qr_export`) |
| `OFF-03` | Tiếp nhận ca chuyển tuyến và soạn nháp tài liệu PARA | 15 phút | `SOP-JOURNAL-CARE-ESCALATION` (`care.escalation_handoff`) |

## 2. Quy trình trọng tâm

### A. Cân búp tươi & lập phiếu thu mua (`SOP-WEIGHING-RECEIPT` · `1.0.0`)
1. Chọn đúng hộ nông dân và đúng thửa thuộc HTX đang mở thu hoạch.
2. Kiểm tra cảnh báo thời gian cách ly thuốc BVTV (PHI); nếu thửa chưa hết PHI, từ chối nhập vào lô sạch và báo Quản lý.
3. Nhập cân bì, cân tổng, phân loại búp (`A/B/C`) và cho hộ nông dân đối chiếu ngay tại điểm cân.
4. Mọi sửa đổi sau khi lưu phiếu phải ghi rõ lý do điều chỉnh.

### B. Truy xuất nguồn gốc & xuất mã QR (`SOP-LOT-TRACEABILITY-QR` · `1.0.0`)
1. Kiểm tra đủ các phiếu cân thành phần và nhật ký canh tác liên quan.
2. Chỉ gắn các chứng nhận còn hiệu lực, đã quét mã độc sạch và được phân loại `PUBLIC`.
3. Thực hiện xác thực step-up khi xuất mã QR và kiểm tra lại trang truy xuất công khai để bảo đảm không lộ PII.

### C. Tiếp nhận chuyển tuyến & soạn tài liệu PARA (`SOP-JOURNAL-CARE-ESCALATION`, `SOP-PARA-DOC-PUBLISH` · `1.0.0`)
1. Theo dõi các ca `care` chuyển tuyến từ nông dân/kênh nhắn tin, phản hồi kỹ thuật rõ ràng và đóng ca khi đã xác nhận.
2. Khi tải bản nháp tài liệu/SOP mới vào PARA, gắn đúng ngăn và đề nghị Quản lý duyệt Publish (không tự sửa ghi đè file cũ).
