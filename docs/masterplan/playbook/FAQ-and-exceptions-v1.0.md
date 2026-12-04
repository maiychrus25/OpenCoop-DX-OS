<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Hướng dẫn xử lý ngoại lệ, FAQ & Biểu mẫu phản hồi hội nhập (`v1.0.0`)

- **Mã liên kết:** `QA-PF-26`, `QA-PF-57`, `QA-PF-58`
- **Trạng thái dữ liệu diễn tập:** `synthetic`

## 1. Bảng xử lý ngoại lệ theo quy trình pilot

| Tình huống ngoại lệ | Bước liên quan | Hành động chuẩn | Người xử lý chính |
|---|---|---|---|
| Điểm cân mất mạng hoặc hộ quên mã QR | `weighing.leaf_receipt` | Tra cứu theo tên + 4 số cuối SĐT trong đúng HTX, lập phiếu nháp và đồng bộ ngay khi có mạng; không tạo hộ trùng | `officer` |
| Nông dân mang chè từ thửa chưa hết thời gian cách ly PHI | `weighing.leaf_receipt` | Tách riêng, không nhập lô sạch và báo Quản lý lập biên bản xử lý an toàn thực phẩm | `officer`, `manager` |
| Chứng nhận bị từ chối gắn vào mã QR lô | `lot.qr_export` | Kiểm tra chứng nhận còn hiệu lực, nhãn `PUBLIC` và trạng thái quét mã độc sạch | `officer`, `manager` |
| Quản lý vắng mặt khi cần duyệt chi tiền thật | `payment.money_approval_stepup` | Không tự duyệt (`self_approved` bị cấm mặc định với tiền thật); chờ Quản lý hợp lệ hoặc quy trình khẩn cấp có audit riêng | `accountant`, `manager` |
| Hết hạn step-up giữa lúc đổi tài khoản ngân hàng | `payment.bank_update` | Thực hiện OTP/step-up lại; nếu rời máy thì đăng xuất ngay để xóa bản nháp tiền | `accountant`, `manager` |
| Số liệu sổ tay lệch với hệ thống khi chốt kỳ `K = 3` | `settlement.period_close_k3` | Tạm khoanh hộ lệch để đối chiếu từng phiếu cân/tạm ứng và lưu biên bản trước khi khóa kỳ | `accountant`, `manager` |
| Tài liệu mới tải lên không xuất hiện trong RAG | `document.para_publish` | Kiểm tra tài liệu đã Publish chưa, nhãn có phải `INTERNAL`/`PUBLIC` (khác `CONFIDENTIAL`) và đã quét sạch chưa | `officer`, `manager` |
| Nông dân nhập nhầm tên thuốc/ngày trên nhật ký vừa gửi | `journal.daily_entry` | Báo Cán bộ hoặc Quản lý ghi nhận điều chỉnh có audit, không tạo bản ghi giả đè lên | `farmer`, `officer` |

## 2. Biểu mẫu thu nhận kết quả hội nhập (`QA-PF-58`)

Hệ thống đánh giá hiệu quả đào tạo dựa trên kết quả thực hành thực tế trên sandbox (không đếm lượt xem):

- `sopId` & `sopVersion`: mã và phiên bản SOP đã thực hành (ví dụ `SOP-WEIGHING-RECEIPT` / `1.0.0`).
- `role` & `workflowStepCode`: vai trò và mã bước công việc.
- `completionSeconds`: thời gian hoàn thành bài tập (giây).
- `errorCount`: số lỗi thao tác gặp phải trong bài tập.
- `completedWithoutSupport`: `true` nếu hoàn thành độc lập, `false` nếu cần coach/cán bộ hỗ trợ.
- `needsCoachFollowup`: tự động gắn `true` khi `errorCount > 0` hoặc `completedWithoutSupport = false`.
- `dataStatus`: `synthetic` trong giai đoạn sandbox/diễn tập; chỉ chuyển `real` khi đánh giá vận hành chính thức trên pilot đã duyệt.
