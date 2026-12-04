<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Trạng thái tính năng Core & Workspace — LIVE / EXPERIMENTAL / ROADMAP (Wave 3 → Wave 4)

Cơ sở đối chiếu: Core `main` tại `943ce8d6` (sau `#271`–`#278`), nhánh vá `fix/wave3-closeout-p0-and-decision-log`, và nhánh tích hợp UI `OpenCoop-UI-Workspace:integrate/core-1.46.0` (chưa merge về `main` của UI).

---

## 1. LIVE — Đang chạy mặc định trên bản Core hiện hành

| Nhóm | Tính năng / kiểm soát | Bằng chứng chính trên Core `main` |
|---|---|---|
| Truy xuất & Công khai | Trang `/q/<lot_code>`, chứng nhận công khai, trang `/htx/<code>` và grounded bot chăm sóc khách hàng chỉ hiển thị lô đã xuất QR (`QR_EXPORTED`); `/htx/<code>` chỉ trả danh sách trường tối thiểu. | `#257` (`app/htx/[htx_code]/page.tsx`) |
| Gói bằng chứng chữ ký số | `GET /api/lineage/bundle` tự che tên hộ/người thực hiện qua `publicView` trước khi ký Ed25519 khi `public_show_names` tắt. | `#258` (`LineageRecallUseCase.ts`) |
| Sổ cái & Bảo vệ PII hộ dân | Ghi nhận phiếu cân, tạm ứng, chốt kỳ quyết toán; trigger `audit.capture_row()` che `phone`, `address`, `bank_*`, đồng thời lưu `_redacted_last4.bank_account.{old,new}`; đổi tài khoản ngân hàng của hộ khóa hàng `FOR UPDATE` và gửi thông báo riêng cho nông dân liên kết (`****last4`). | `#272` (`SetHouseholdBankUseCase.ts`, `03-audit-triggers.sql`) |
| Danh tính, Mật khẩu & OTP | Keycloak khóa tạm 1–15 phút sau 5 lần sai; realm production sạch user demo; từ chối PIN nông dân yếu; bắt buộc OTP trên browser cho `platform_admin`, `manager`, `accountant`; mật khẩu nhân viên tạm >= 10 ký tự + bắt buộc đổi khi nâng vai; runbook đặt lại TOTP 3 bước; vá chặn `<SĐT> + ký hiệu` trong `staffPasswordProblem` (`fix/wave3-closeout-p0-and-decision-log`). | `#262`, `#267`, `#271`, `release-acceptance.sh` |
| Tài liệu P.A.R.A. & Lưu trữ | URL tải tài liệu ký 900 giây; file mini-app ký 300 giây; tải lên khóa kiểu tệp + từ chối trùng tên trong cùng thư mục + khóa S3 duy nhất; ClamAV quét & cách ly. | `#260`, `generate-document-upload-url.usecase.ts` |
| An toàn AI & Đánh giá mục tiêu | Mặc định Ollama nội bộ; thoát dấu ngoặc nhọn `fence_json` cho ngữ cảnh/mục tiêu (`A11`); che số tài khoản & tọa độ trước provider ngoài; chặn model ngoài chưa định giá vượt hạn mức tháng; A10 đánh giá cải tiến theo hướng `up/down` và nhịp quý; truy xuất Groq bắt buộc nhãn `PUBLIC`. | `#210`, `#261`, `#273`, `#276`, `ChatbotUseCase.ts` |
| Trình ứng dụng & Outbox | 8 mini-app cộng đồng, Transactional Outbox và xóa nháp `sessionStorage` khi đăng xuất (`fix/wave3-closeout-p0-and-decision-log`). | `reauth-draft.ts`, `account-section.tsx` |

> **Lưu ý về cổng đóng Wave 3:** Các mục trên đã hoạt động ở mã Core, nhưng trạng thái **đóng toàn bộ Wave 3** vẫn chờ hoàn tất 4 cổng `WG-INT`, `WG-DEMO-OFF`, `WG-MOB` (thiết bị thật 390 px), `WG-PROD` và chuyển đầy đủ nhóm spec bảo mật ngoài CI vào CI của repo UI.

---

## 2. EXPERIMENTAL — Đã có mã sau Feature Flag mặc định TẮT

Các tính năng dưới đây **chỉ được bật khi đã đạt cổng nghiệm thu và phê duyệt tương ứng của PO / Pháp lý**:

| Cờ cấu hình (`DXOS_*`) | Trạng thái mặc định | Phạm vi đã triển khai | Điều kiện được bật |
|---|---|---|---|
| `DXOS_MONEY_STEP_UP` | TẮT | Step-up 15 phút phía server + `ReauthDialog` bảo toàn dữ liệu nhập (`W3-27`, `#259`; `W3-28`, `#268`) và step-up cho cán bộ kỹ thuật ở route PHI/thu hoạch/xuất QR (`pesticides/[id]/label`, `approve-harvest`, `export-qr`, PO Mục 5). | Đã áp OTP (`W3-25`) cho môi trường thật + đạt cổng `SG-STEPUP` & PO duyệt. |
| `DXOS_DOC_CLASSIFICATION` | TẮT | Bảng `core.document_labels` 4 cấp, UI gắn nhãn cho Manager, lọc RAG bỏ `CONFIDENTIAL`/`SECRET`, chặn officer lấy URL `SECRET` (`W3-30/31`, `#273`). | Hoàn tất thẩm định pháp lý `DEC-07` cho bảng phân loại 4 mức và quy tắc mặc định chưa phân loại = `CONFIDENTIAL`. |
| `DXOS_EXTERNAL_LLM` | TẮT | Công tắc hợp nhất chặn toàn bộ LLM ngoài ở chatbot web, `dxos-agent` và n8n (`W3-32..34`, `#261`). | Giữ TẮT xuyên suốt giai đoạn pilot theo PO Quyết định 7. |
| `DXOS_WORKSPACE_DEMO` | TẮT | Chế độ trình diễn cô lập trên nhánh UI `integrate/core-1.46.0`, có dải cảnh báo và chặn phía server ở production (`W3-19`). | Chỉ bật ở môi trường demo không chứa dữ liệu thật sau khi qua `WG-DEMO-OFF`. |
| `DXOS_LABS` | TẮT | Cụm tính năng đóng băng theo ADR 0005 (MCP, tạo lô từ thửa). | Không bật trong triển khai pilot chuẩn. |

---

## 3. ROADMAP — Phát triển Wave 4 (`integrate/wave4`) & Hạng mục chờ `EXTERNAL`

### 3.1 Được phép triển khai trên nhánh riêng `integrate/wave4` (chưa bật trên dữ liệu thật)

| Gói Wave 4 | Nội dung chính | Điều kiện phát hành từ PO |
|---|---|---|
| `WP04-02` / `WP04-03` | Sửa Vitality trung thực: bỏ `appBonus` và mặc định có lợi, trả `no_data` khi thiếu dữ liệu, hiển thị độ phủ trụ cột & lỗi nguồn, gắn nhãn nguồn dữ liệu (`real / synthetic / insufficient-evidence`). | Không tự chấm điểm khi thiếu dữ liệu; không gọi là điểm chính thức khi chưa đủ bằng chứng. |
| `WP05-02` | `core.step_owners` (5 RÕ), cột nghiệm thu `staff_tasks`, kiểm soát tiền 2 người (`ticket.void`, `settlement.payout`, `ledger.adjust`). | **Cấm `self-approval` tiền thật**; self-approval chỉ giới hạn trong sandbox, demo hoặc emergency policy có audit tường minh. |
| `WP07-02` | Vòng đời tài liệu bất biến (`_store/`), con trỏ SOP hiện hành, lộ trình RAG `A -> B -> C` + mẫu `para seed`. | Tài liệu chưa phân loại mặc định là `CONFIDENTIAL`, không đưa vào RAG. |
| `WP16-03` | `MetricRegistry` & `MetricReader` chạy song song (`dual-run`) và đối soát chênh lệch công nợ / phê duyệt AI. | Hoàn tất đối soát `dual-run` trước khi đổi số trên Dashboard chính hoặc kích hoạt AI goal liên quan. |
| `WP22-03` | Giao diện sổ `Legal Hold` (`isHeld(scope)`) và móc retention (sau cờ tắt). | Giữ sau cờ tắt chờ Pháp lý ban hành số năm retention & thứ tự ưu tiên hold vs xóa PII. |
| `WP23-02` | Kịch bản diễn tập sao lưu – khôi phục tự động. | Hướng tới mục tiêu pilot `RPO <= 24h`, `RTO <= 2h` (là mục tiêu diễn tập, chưa phải cam kết SLA). |

### 3.2 Chờ dữ liệu người dùng thật (`EXTERNAL`) hoặc Hoãn sau Pilot

- `WP02-02` / `WP02-03`: Phỏng vấn & đo baseline tại HTX thật.
- `WP03-03` (HPDI-Mini / DTI): Đóng băng công thức `hpdi-formula@1.0.0` & `hpdi-mini@1.0.0`, chờ `WP02-03` để triển khai thực tế; Full DTI quốc gia chờ tham số TOPSIS chính thức từ Bộ KH&CN.
- `WP24-02` / `WP24-03`: Đo lường ROI pilot & chỉ số North Star (`D_ext`).
- Gói bằng chứng đầy đủ danh tính (`?names=1` của `W3-38`): Tạm hoãn khỏi pilot theo PO Câu trả lời 7 (2026-12-03).
