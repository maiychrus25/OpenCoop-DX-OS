<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Digital Playbook & Onboarding theo vai trò (WP11-03 · v1.0.0)

- **Mã backlog:** `WP11-03` (`PF-26`, `PF-57`, `PF-58`)
- **Phạm vi:** Hướng dẫn vận hành chuẩn (SOP) có đánh phiên bản, liên kết trực tiếp từ mã bước công việc (`workflowStepCode`), kèm checklist hội nhập ngày đầu cho 4 vai trò HTX và cơ chế thu phản hồi theo thời gian/lỗi/hỗ trợ.
- **Trạng thái dữ liệu bài tập (`data_status`):** `synthetic` — toàn bộ ví dụ diễn tập và sandbox sử dụng dữ liệu tổng hợp không PII của HTX mẫu (`TC`), tách biệt hoàn toàn với dữ liệu thật (`real`).
- **Nguồn chân lý mã miền:** [`apps/web/src/domain/playbook/digital-playbook.ts`](../../../apps/web/src/domain/playbook/digital-playbook.ts)

## Danh mục tài liệu Playbook v1.0.0

| Tệp | Vai trò chính | Nội dung |
|---|---|---|
| [`SOP-manager-v1.0.md`](./SOP-manager-v1.0.md) | `manager` (Quản lý HTX) | OTP bắt buộc, duyệt chi tách người lập, chốt kỳ `K = 3` ngày, xuất bản SOP PARA, xuất QR & chuyển tuyến |
| [`SOP-accountant-v1.0.md`](./SOP-accountant-v1.0.md) | `accountant` (Kế toán) | OTP, step-up đổi tài khoản ngân hàng, xóa bản nháp tiền khi đăng xuất, đối soát & chốt kỳ `K = 3` |
| [`SOP-officer-v1.0.md`](./SOP-officer-v1.0.md) | `officer` (Cán bộ kỹ thuật / Thu mua) | Cân búp tươi, kiểm tra PHI trước thu hái, truy xuất lô & step-up QR, xử lý care handoff, soạn tài liệu PARA |
| [`SOP-farmer-v1.0.md`](./SOP-farmer-v1.0.md) | `farmer` (Nông dân) | PIN 6 số an toàn, ghi nhật ký canh tác hằng ngày & PHI, đối chiếu phiếu cân tại điểm thu mua |
| [`FAQ-and-exceptions-v1.0.md`](./FAQ-and-exceptions-v1.0.md) | Tất cả vai trò | Bảng xử lý ngoại lệ, câu hỏi thường gặp và biểu mẫu phản hồi hội nhập (`QA-PF-58`) |

## Bản đồ ánh xạ Bước công việc ↔ SOP phiên bản ghim (`QA-PF-26`)

| `workflowStepCode` | `sopId` | Phiên bản ghim | Vai trò áp dụng |
|---|---|---|---|
| `weighing.leaf_receipt`, `weighing.ticket_verify` | `SOP-WEIGHING-RECEIPT` | `1.0.0` | `officer`, `manager`, `farmer` |
| `lot.traceability_check`, `lot.qr_export` | `SOP-LOT-TRACEABILITY-QR` | `1.0.0` | `officer`, `manager` |
| `payment.bank_update`, `payment.money_approval_stepup` | `SOP-BANK-MONEY-STEPUP` | `1.0.0` | `accountant`, `manager` |
| `settlement.period_reconcile`, `settlement.period_close_k3` | `SOP-SETTLEMENT-CLOSE-K3` | `1.0.0` | `accountant`, `manager` |
| `journal.daily_entry`, `care.escalation_handoff` | `SOP-JOURNAL-CARE-ESCALATION` | `1.0.0` | `farmer`, `officer`, `manager` |
| `document.para_curate`, `document.para_publish` | `SOP-PARA-DOC-PUBLISH` | `1.0.0` | `officer`, `manager` |

## Quy tắc đào tạo & đo lường (`QA-PF-57`, `QA-PF-58`)

1. **Gắn phiên bản từ task:** Khi mở hướng dẫn từ một bước công việc, hệ thống gọi `resolveSopForWorkflowStep(workflowStepCode, pinnedVersion)` để bảo đảm người dùng luôn đọc đúng phiên bản SOP được ghim cho thao tác đó.
2. **Thực hành trên sandbox dữ liệu tổng hợp:** Nhân sự mới chỉ thực hành trên dữ liệu tổng hợp (`synthetic`) với người hướng dẫn (coach) trước khi được cấp thao tác trên dữ liệu thật.
3. **Đo lường năng lực thật:** Không đánh giá bằng lượt xem tài liệu. Ghi nhận kết quả qua `buildPlaybookFeedbackPayload`: thời gian hoàn thành (`completionSeconds`), số lỗi (`errorCount`) và có cần hỗ trợ trực tiếp hay không (`completedWithoutSupport`).
