<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Biểu mẫu UAT Key-User trên Staging Tổng hợp & Kiểm tra Thiết bị Thật 390px (`WP11-04`, `W3-17`)

- **Trạng thái thực thi:** `PENDING_FIELD_EXECUTION`
- **Data Status:** `insufficient_evidence`
- **Nhiệm vụ bao phủ:** `WP11-04` (`PF-26`, `PF-55`, `PF-58`; `QA-PF-26`, `QA-PF-55`, `QA-PF-58`) + `W3-17` (`WG-MOB`)
- **Tài liệu gốc:** [WP11-01.md](../wave0/WP11-01.md), [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md) (Nguyên tắc 2, 9 & Mục 16)

> **Quy tắc nghiêm ngặt (`WP11-04` & PO Nguyên tắc 9):** Key users thử nghiệm trên **staging cô lập chỉ chứa dữ liệu tổng hợp (`synthetic`)** và tài khoản tạm đã tắt toàn bộ side-effect ra ngoài. Không được tự đánh dấu `PASS`; mọi dòng chưa có người thật chạy đều giữ `PENDING_FIELD_EXECUTION` và `dataStatus: insufficient_evidence`.

---

## Phần 1 — Cổng Sẵn sàng Staging & Danh sách Tester (Trước khi chạy UAT)

| Hạng mục kiểm tra trước UAT | Yêu cầu bắt buộc | Giá trị ghi nhận | Trạng thái |
|---|---|---|---|
| Core `gitSha` & UI `gitSha` | Ghi đủ 40 ký tự SHA đang triển khai trên staging | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` |
| Image digests (`docker-compose.staging-pin.yml`) | Ghi digest 10 service GHCR (không dùng `latest`) | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` |
| Nguồn dữ liệu staging | Chỉ `synthetic` (`make demo-data`, `dxos para seed`), 0 PII thật | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` |
| Khóa kênh gửi ra ngoài (Outbound Lock) | `TELEGRAM_BOT_TOKEN` rỗng, `platform.zalo_settings.enabled=false`, `DXOS_EXTERNAL_LLM=false`, không nạp n8n workflow ra ngoài | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` |
| Readiness probe (`GET /api/ready`) | Trả HTTP `200` `status: ready` trước buổi test | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` |

### Nhật ký Consent & Tài khoản tạm Key Users (KHÔNG ghi mật khẩu)

| Mã Tester ẩn danh | Vai trò UAT (`manager` / `accountant` / `officer` / `farmer`) | Tài khoản staging cấp (`*_tc` / `*_lb`...) | Mã Consent thử dữ liệu tổng hợp | Ngày cấp | Ngày thu hồi dự kiến | Trạng thái | `dataStatus` |
|---|---|---|---|---|---|---|---|
| `KU-01` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `KU-02` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `KU-03` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `KU-04` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

---

## Phần 2 — `WP11-04`: Kịch bản UAT của Key Users trên Dữ liệu Tổng hợp

| Mã kịch bản | Vai trò thực hiện | Tác vụ kiểm thử trên staging (`synthetic`) | Thời gian hoàn thành (giây) | Hỗ trợ cần thiết? (`none` / `verbal` / `takeover`) | Kết quả quan sát & Lỗi gặp phải | Trạng thái (`PASS`/`FAIL`/`BLOCKED`) | `dataStatus` |
|---|---|---|---|---|---|---|---|
| `UAT-01` | `manager` / `officer` | Đăng nhập staging (Keycloak), kiểm tra OTP/step-up đúng chính sách vai trò, điều hướng về màn hình chính | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `UAT-02` | `officer` | Tạo phiếu cân lá tươi (`fresh_leaf_tickets`) trên hộ mẫu tổng hợp; kiểm tra idempotency và hủy phiếu (`void`) có lý do | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `UAT-03` | `officer` | Tạo mẻ chế biến, hoàn tất mẻ và lập lô truy xuất (`processing_batches` → `lots`), kiểm tra mã QR/trang công khai | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `UAT-04` | `accountant` | Tạo kỳ quyết toán, rà soát công nợ vật tư, đóng kỳ (`CLOSED`), ghi nhận chi trả (`payout`) và kiểm tra ledger append-only | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `UAT-05` | `farmer` | Đăng nhập bằng PIN 6 số (không yếu), xem phiếu cân của hộ mình, xem kỳ quyết toán và kiểm tra không thấy dữ liệu hộ khác | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `UAT-06` | `manager` | Kiểm tra kho tài liệu PARA tổng hợp (`para seed`), xác nhận trạng thái/nhãn phân loại mặc định và không rò rỉ file chưa phân loại | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `UAT-07` | Toàn bộ | Kiểm tra trạng thái rỗng/lỗi mạng (`empty/error state`), đăng xuất xóa nháp tiền (`clearAllMoneyDrafts`) | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

---

## Phần 3 — `W3-17`: Biên bản Kiểm tra Thiết bị Thật Mobile 390×844 (`WG-MOB`)

> Yêu cầu từ `PR-breakdown.md` & PO Nguyên tắc 2: Kiểm tra trên **thiết bị thật** iOS Safari và Android Chrome ở khung 390×844 cho cả **Light mode** và **Dark mode** trên 4 luồng lõi; xác minh không tràn ngang (`horizontal overflow = 0`), không đè chữ, nút đóng Modal `>= 44 px`, và lưu ảnh chụp minh chứng thật.

### 3.1 Thông tin thiết bị thật & Bản dựng

| Thiết bị | Hệ điều hành & Trình duyệt | Độ phân giải thực tế | Core SHA & UI SHA | Người kiểm | Ngày kiểm | Trạng thái |
|---|---|---|---|---|---|---|
| Thiết bị A (iOS) | `iOS [phiên bản] / Safari` | `390×844` (hoặc ghi rõ viewport) | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` |
| Thiết bị B (Android) | `Android [phiên bản] / Chrome` | `390×844` (hoặc ghi rõ viewport) | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` |

### 3.2 Ma trận kiểm tra 4 luồng × 2 giao diện (Sáng / Tối)

| Mã kiểm | Luồng lõi (`W3-17`) | Chế độ | iOS Safari (Overflow=0, Không đè chữ, Nút đóng >= 44px) | Android Chrome (Overflow=0, Không đè chữ, Nút đóng >= 44px) | Mã ảnh chụp / Video | Trạng thái | `dataStatus` |
|---|---|---|---|---|---|---|---|
| `MOB-01` | Đăng nhập (OIDC / Farmer PIN) | Light | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `MOB-02` | Đăng nhập (OIDC / Farmer PIN) | Dark | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `MOB-03` | Tạo & xem Phiếu cân lá tươi | Light | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `MOB-04` | Tạo & xem Phiếu cân lá tươi | Dark | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `MOB-05` | Xem Kỳ quyết toán & Chi tiết hộ | Light | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `MOB-06` | Xem Kỳ quyết toán & Chi tiết hộ | Dark | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `MOB-07` | Mở một Mini-App & đóng Modal (`>=44px`) | Light | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `MOB-08` | Mở một Mini-App & đóng Modal (`>=44px`) | Dark | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

---

## Phần 4 — Nhật ký Blocker & Ký xác nhận Kết thúc UAT

| Mã Blocker | Mức (`P0`/`P1`/`P2`) | Mô tả lỗi & Bước tái hiện | Ảnh hưởng luồng nào | Owner xử lý | Trạng thái |
|---|---|---|---|---|---|
| `BLK-PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` |

- **Kết luận UAT (`WP11-04` & `W3-17`):** `PENDING_FIELD_EXECUTION` (`dataStatus: insufficient_evidence`)
- **Xác nhận Key User đại diện:** `PENDING_FIELD_EXECUTION` · **Ngày:** `PENDING_FIELD_EXECUTION`
- **Xác nhận QA / PO:** `PENDING_FIELD_EXECUTION` · **Ngày:** `PENDING_FIELD_EXECUTION`
- **Thu hồi tài khoản tạm sau UAT:** `PENDING_FIELD_EXECUTION`
