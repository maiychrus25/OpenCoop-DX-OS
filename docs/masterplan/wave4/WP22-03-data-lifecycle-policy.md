<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# WP22-03 — Chính sách Vòng đời Dữ liệu, Phân loại & Legal Hold (Khung kỹ thuật)

- **Trạng thái:** Khung kỹ thuật triển khai sau cờ tắt (`DXOS_DATA_LIFECYCLE=false`), chờ thẩm định pháp lý (PO Item 17, 2026-12-04).
- **Phạm vi:** Định nghĩa khung phân loại 4 cấp, cơ chế khóa Legal Hold (`core.legal_holds` + `isHeld(scope)`), và cổng bật/tắt tự động hóa vòng đời dữ liệu.
- **Nguyên tắc PO áp dụng:**
  - **Mục 17 (PO 2026-12-04):** Chỉ xây dựng khung kỹ thuật, `isHeld(scope)` và policy phía sau feature flag; chỉ bật trên dữ liệu thật sau khi hoàn tất phân loại dữ liệu, bảng thời hạn lưu trữ (retention) và nghiệm thu Legal Hold.
  - **Nguyên tắc 6:** Tài liệu chưa phân loại mặc định là `CONFIDENTIAL`, không đưa vào RAG và không gửi LLM ngoài.
  - **Nguyên tắc 9:** Phân biệt rõ dữ liệu thật, dữ liệu tổng hợp (`synthetic`) và dữ liệu chưa đủ bằng chứng.

## 1. Cổng Feature Flag (`DXOS_DATA_LIFECYCLE`)

- Helper: [`apps/web/src/lib/flags/data-lifecycle.ts`](../../../apps/web/src/lib/flags/data-lifecycle.ts) (`isDataLifecycleEnabled()`).
- Mặc định: **`false`** (chỉ bật khi `DXOS_DATA_LIFECYCLE` là `'1'` hoặc `'true'`, đọc tại thời điểm gọi).
- Điều kiện tiên quyết trước khi bật trên môi trường dữ liệu thật:
  1. Hoàn tất gán nhãn phân loại tài sản dữ liệu trên các luồng pilot.
  2. Bảng thời hạn lưu trữ bắt buộc (Mục 3) được bộ phận Pháp chế/PO ký duyệt thay cho toàn bộ tham số `[PENDING_LEGAL_SIGN_OFF]`.
  3. Quy trình đặt/gỡ Legal Hold và kiểm tra `assertNotHeld(port, scope)` được tích hợp và kiểm thử trên mọi đường xóa/ẩn danh.

## 2. Phân loại Tài sản Dữ liệu (4 cấp)

Phân loại thống nhất với [`apps/web/src/domain/document/document-classification.ts`](../../../apps/web/src/domain/document/document-classification.ts) và báo cáo hiện trạng `WP22-01` §4.7:

| Cấp | Phạm vi áp dụng | Quy tắc kiểm soát | Mặc định |
| --- | --- | --- | --- |
| `PUBLIC` | Trang truy xuất lô đã `QR_EXPORTED`, chứng nhận công khai đã phát hành | Không chứa PII nhạy cảm; phục vụ qua route công khai có kiểm soát | Chỉ khi gắn nhãn/trạng thái công bố |
| `INTERNAL` | Tài liệu vận hành nội bộ HTX, bảng giá ngày, danh mục vật tư, mẫu `para seed` tổng hợp | Chỉ vai trò được cấp phép trong cùng HTX (`htx_profile_id`); trước pilot không mở `INTERNAL` từ `para seed` cho `accountant`/`farmer` | Gắn nhãn tường minh |
| `CONFIDENTIAL` | Hồ sơ hộ xã viên (tên, SĐT, địa chỉ), phiếu cân, ứng vật tư, sổ cái, kỳ quyết toán, ảnh nhật ký/bệnh, hội thoại khách, tệp chưa gắn nhãn | Cấm đưa vào RAG và LLM ngoài; chỉ vai trò nghiệp vụ cần thiết và chính chủ (`own`); URL ký thời hạn ngắn | **Mặc định cho tệp chưa phân loại** |
| `SECRET` | Số tài khoản ngân hàng đầy đủ, khóa/bí mật cổng, token tích hợp | Bảo vệ ở mức cao nhất; che khi hiển thị cho nông dân; không ghi vào log ứng dụng | Chỉ định riêng |

## 3. Tham số Thời hạn Lưu trữ Bắt buộc (Retention Schedule)

> **Lưu ý tuân thủ PO Item 17:** Không tự ý gán cứng số năm lưu trữ trong mã nguồn hoặc tài liệu chính sách khi chưa có văn bản phê duyệt pháp lý chính thức. Mọi giá trị thời hạn dưới đây giữ nguyên ở trạng thái tham số chờ duyệt `[PENDING_LEGAL_SIGN_OFF]`.

| Nhóm dữ liệu / Bảng | Cơ sở pháp lý / Mục đích | Thời hạn lưu trữ tối thiểu | Thời hạn lưu trữ tối đa / Xóa sau mục đích | Chủ phê duyệt |
| --- | --- | --- | --- | --- |
| Chứng từ cân lá tươi, ứng vật tư, sổ cái, kỳ quyết toán, thanh toán | Kế toán, thuế, đối soát tài chính HTX | `[PENDING_LEGAL_SIGN_OFF]` | `[PENDING_LEGAL_SIGN_OFF]` | Pháp chế / Kế toán trưởng / PO |
| Hồ sơ hộ xã viên (`core.households`), thành viên (`core.htx_memberships`) | Quản lý xã viên & hợp đồng thu mua | `[PENDING_LEGAL_SIGN_OFF]` | `[PENDING_LEGAL_SIGN_OFF]` | Pháp chế / PO |
| Lô sản xuất, nhật ký canh tác, chứng nhận, truy xuất QR | An toàn thực phẩm, VietGAP/OCOP, truy xuất nguồn gốc | `[PENDING_LEGAL_SIGN_OFF]` | `[PENDING_LEGAL_SIGN_OFF]` | Pháp chế / PO |
| Kho tài liệu P.A.R.A (`para/<htx>/**`) | Tài liệu nghiệp vụ & lưu trữ HTX | `[PENDING_LEGAL_SIGN_OFF]` | `[PENDING_LEGAL_SIGN_OFF]` | Pháp chế / PO |
| Tin nhắn chăm sóc khách hàng, outbox Zalo/Telegram, đề xuất AI | Chăm sóc khách hàng & đối soát vận hành | `[PENDING_LEGAL_SIGN_OFF]` | `[PENDING_LEGAL_SIGN_OFF]` | Pháp chế / PO |
| Nhật ký kiểm toán bất biến (`audit.events`) | Chống chối bỏ & toàn vẹn chuỗi băm SHA-256 | `[PENDING_LEGAL_SIGN_OFF]` | `[PENDING_LEGAL_SIGN_OFF]` | Pháp chế / Bảo mật / PO |
| Dữ liệu sao lưu (backups) & bản ghi ẩn danh | Khôi phục thảm họa (pilot RPO/RTO) | `[PENDING_LEGAL_SIGN_OFF]` | `[PENDING_LEGAL_SIGN_OFF]` | Pháp chế / Hạ tầng / PO |

## 4. Cơ chế Legal Hold (`core.legal_holds` & `isHeld(scope)`)

- **Bảng cơ sở dữ liệu:** `core.legal_holds` (migration `20261204063000_legal_holds`), có partial index `legal_holds_active_scope_idx` trên `(htx_profile_id, scope_type, scope_id) WHERE released_at IS NULL`.
- **Các phạm vi (`scope_type`) được hỗ trợ:**
  - `htx`: phong tỏa toàn HTX (hỗ trợ wildcard `scope_id = '*'` để chặn mọi xóa/ẩn danh trong HTX đó).
  - `household`: phong tỏa theo hộ xã viên.
  - `lot`: phong tỏa theo lô sản xuất.
  - `settlement_period`: phong tỏa theo kỳ quyết toán.
  - `document`: phong tỏa theo khóa tài liệu / định danh tài liệu.
- **Quy tắc ưu tiên (Override Semantics):**
  1. Một Legal Hold đang hiệu lực (`released_at IS NULL`) **luôn ghi đè** mọi tác vụ xóa theo retention, yêu cầu xóa dữ liệu hoặc thu dọn vòng đời tự động.
  2. Mọi luồng xóa/ẩn danh có quản trị phải gọi `assertNotHeld(port, scope)` trước khi thực thi. Nếu `isHeld(scope)` trả về `true` (khớp chính xác `(htxId, scopeType, scopeId)` hoặc khớp phong tỏa toàn HTX `(htxId, 'htx', '*')`), hệ thống ném `LegalHoldActiveError` (`409 LEGAL_HOLD_ACTIVE`) và từ chối thao tác.
  3. Việc gỡ phong tỏa (`releaseHold`) không xóa dòng dữ liệu trong `core.legal_holds`; chỉ cập nhật `released_by` và `released_at` đối với bản ghi đang hiệu lực thuộc đúng `htx_profile_id` để bảo toàn dấu vết kiểm toán.
