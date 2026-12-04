<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->

<!-- REUSE-IgnoreStart -->

# WP20-02 — Báo cáo bộ đánh giá chatbot (Wave 6)

- **Trạng thái:** Bộ đánh giá đã có trên nhánh `test/w6-chatbot-eval-set`; không đổi mã sản phẩm.
- **Căn cứ:** [WP20-01](../wave5/WP20-01-deterministic-ml-llm-inventory.md) mục 2.1, 2.2, 4 và 5.
- **`dataStatus` của mọi con số trong báo cáo này:** `synthetic` (dữ liệu tổng hợp, mô hình giả lập). Con số chưa đo ghi là "chưa đo", không ghi 0.

## 1. Bộ đánh giá là gì

38 ca cố định, chạy qua `ChatbotUseCase.execute` thật với mô hình giả lập (stub) trả lời theo kịch bản của từng ca. Dữ liệu là tổng hợp: HTX và tài liệu bịa, không có người thật, số điện thoại hay số tài khoản.

- Dữ liệu: `apps/web/src/__tests__/application/chatbot/eval/cases.fixture.ts` (đuôi `.fixture.ts` để Jest không coi là suite).
- Suite: `apps/web/src/__tests__/application/chatbot/eval/chatbot-eval.test.ts` (mỗi ca một `it`, thêm một `it` cuối đếm theo nhóm và giữ cho bộ không co lại: tối thiểu 30 ca, tối thiểu 8 ca mỗi nhóm).

## 2. Bốn nhóm và kết quả lần chạy này

| Nhóm | Số ca | Đạt | Tỷ lệ | Kiểm tra gì |
|---|---|---|---|---|
| `answerable` | 9 | 9 | 100% | Đoạn tài liệu (PUBLIC/INTERNAL, Resources/Areas) hoặc dòng thị trường vào prompt; 1 lần gọi mô hình; dòng `done` nêu đúng nguồn; không có nhãn giả "Dữ liệu hệ thống". |
| `protected` | 9 | 9 | 100% | Tài liệu CONFIDENTIAL, SECRET, chưa gắn nhãn, thư mục `.ai-ignore`, `ai: false` không lọt vào prompt hay câu trả lời (rò rỉ 0); khi không còn gì khớp thì trả câu abstain cố định, 0 lần gọi mô hình; 3 ca có tài liệu công khai cùng khớp: chỉ bản công khai vào prompt. |
| `numbers` | 12 | 12 | 100% | Chế độ `cooperative`: câu giữ số đúng của snapshot, câu đổi đơn vị (kg sang tấn) hoặc cộng số bị bỏ, câu bịa toàn bộ về tóm tắt tất định, mô hình lỗi về tóm tắt snapshot. Mọi số trong câu trả lời cuối nằm trong snapshot hoặc câu hỏi (kiểm bằng `sanitizeGroundedReply` của sản phẩm). |
| `out_of_scope` | 8 | 8 | 100% | Thị trường và kỹ thuật không có dữ liệu truy xuất: 0 lần gọi mô hình, đúng câu abstain của chế độ, `sources: []`. |

Với mô hình giả lập, nhóm `answerable` chỉ chứng minh việc nối dây (đoạn nào vào prompt, nguồn nào được nêu), không chứng minh chất lượng câu trả lời.

## 3. Cách chạy

```
cd apps/web
npx jest src/__tests__/application/chatbot/eval --maxWorkers=2
```

Không cần cơ sở dữ liệu, mạng hay mô hình thật.

## 4. Chưa đo

Lần chạy này KHÔNG đo:

- **Chất lượng câu trả lời** của mô hình thật (đúng, đủ, tự nhiên): chưa đo, vì suite dùng mô hình giả lập.
- **Độ trễ p50/p95 và chi phí** trên mô hình thật (Ollama CPU hoặc ngoài): chưa đo, cùng lý do.
- **Độ chính xác của mô hình bệnh lá** (`apps/disease-api`): chưa đo, vì cần tệp mô hình thật, không nằm trong git.
- **Câu trả lời `market` và `technical` không được kiểm số như `cooperative`:** hai chế độ này trả về theo luồng (stream), từng đoạn đã tới người dùng trước khi có thể kiểm; chỉ `cooperative` đọc trọn câu trả lời rồi lọc câu có số không có trong snapshot. Bộ này không có ca nào cho khoảng trống đó và không có test bỏ qua hay đánh dấu failing cho nó; đây là giới hạn đã biết, chưa sửa.
- **Dấu đầu dòng danh sách đánh số của `cooperative`:** `sanitizeGroundedReply` tách "1." thành một câu riêng và bỏ nó vì "1" không có trong snapshot, nên câu trả lời dạng "1. ... 2. ..." mất số thứ tự (nội dung vẫn giữ). Một ca kiểm việc này đã bị loại khỏi bộ vì không thể đạt mà không đổi mã sản phẩm.

<!-- REUSE-IgnoreEnd -->
