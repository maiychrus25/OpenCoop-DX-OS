<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Bộ Công cụ Thực địa cho 9 Nhiệm vụ `EXTERNAL` & Biên bản Thiết bị Thật `W3-17`

- **Trạng thái chung:** `PENDING_FIELD_EXECUTION`
- **Data Status:** `insufficient_evidence` (PO Nguyên tắc 9 & `WP02-01` — tuyệt đối không điền dữ liệu giả thành thật)
- **Mục đích:** Cung cấp sẵn biểu mẫu thực địa, nhật ký đồng ý tham gia (consent), kịch bản UAT/thiết bị thật và sổ đối soát ROI/TCO để đội triển khai/BA/QA dùng ngay khi tiếp cận được HTX và Key Users thật.

---

## 1. Quy tắc Bắt buộc Chống Ngụy Tạo Bằng chứng (PO Nguyên tắc 9 & `WP02-01`)

1. **Không ghi dữ liệu giả thành thật:** Mọi ô số liệu, trích dẫn phỏng vấn, kết quả UAT, chỉ số baseline, sản lượng, chi phí TCO và chữ ký trong thư mục này giữ nguyên trạng thái `PENDING_FIELD_EXECUTION` và `dataStatus: insufficient_evidence` cho tới khi có người thật thực hiện và ký xác nhận.
2. **Tách biệt tuyệt đối nguồn dữ liệu (`DataProvenance`):**
   - `real`: Dữ liệu thu trực tiếp từ HTX thật có consent hợp lệ và đối soát sổ gốc.
   - `synthetic`: Dữ liệu diễn tập/UAT trên staging (`make demo-data`, `dxos para seed`), chỉ dùng tiền tố `SYN-` và gắn nhãn `GIẢ THUYẾT – DỮ LIỆU TỔNG HỢP`, **không** đưa vào sổ bằng chứng `EV-` hay tính ROI.
   - `insufficient_evidence`: Mọi hạng mục thiếu mẫu số ngoài hệ (`D_ext`), thiếu đối soát 3 nguồn, thiếu consent hoặc thiếu hóa đơn nhà cung cấp.
3. **Ẩn danh ngay từ đầu:** Không ghi họ tên thật, số điện thoại, CCCD, số tài khoản ngân hàng hoặc mã hộ thật vào báo cáo/git. Dùng mã ẩn danh (`T1-GD1`, `EV-<tenant>-<role>-<seq>`). Bảng ánh xạ mã ↔ người (nếu cần) giữ tách biệt ngoài kho tài liệu này.
4. **Rào chắn pháp lý trước khi thực địa (`WP02-01` Mục C):** Phiếu đồng ý tham gia theo Nghị định 13/2023/NĐ-CP phải được bộ phận Pháp chế/người có thẩm quyền rà soát và ghi rõ đầu mối lưu giữ/thu hồi trước khi phỏng vấn hoặc thu chứng từ thật.
5. **Time saved ≠ Cash saved (`WP24-01`):** Giờ công giải phóng (`time_saved_hours`) không tự động quy thành tiền (`cash_saved_vnd`) và không tuyên bố ROI khi chưa đủ 2 kỳ mùa vụ + TCO xác thực.

---

## 2. Danh mục 9 Nhiệm vụ `EXTERNAL` & `W3-17`

| ID | Nhiệm vụ | PF liên quan | QA liên quan | Owner vai trò | Phụ thuộc chính | Trạng thái | `dataStatus` | Tài liệu sử dụng |
|---|---|---|---|---|---|---|---|---|
| `WP02-02` | Phỏng vấn & quan sát trực tiếp 2–3 HTX (12–16 người) + 1 tenant không tea-core | `PF-06`, `PF-53`, `PF-56` | `QA-PF-06`, `QA-PF-53`, `QA-PF-56` | BA / Key Users | `WP02-01` + Rà soát pháp lý consent | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` | [EXTERNAL-WP02-02-03-htx-discovery-and-quickwin-kit.md](./EXTERNAL-WP02-02-03-htx-discovery-and-quickwin-kit.md) |
| `WP02-03` | Chọn 1 quick win, tenant profile, scope, sponsor, KPI baseline & tiêu chí dừng | `PF-53`, `PF-54` | `QA-PF-53`, `QA-PF-54` | PO / BA | `WP02-02` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` | [EXTERNAL-WP02-02-03-htx-discovery-and-quickwin-kit.md](./EXTERNAL-WP02-02-03-htx-discovery-and-quickwin-kit.md) |
| `WP15-01` | Xác minh nhu cầu WBS / work dependency dự án & workaround đo được | `PF-34` | `QA-PF-34` | BA | `WP02-02` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` | [EXTERNAL-WP02-02-03-htx-discovery-and-quickwin-kit.md](./EXTERNAL-WP02-02-03-htx-discovery-and-quickwin-kit.md) |
| `WP11-04` | Key users chạy kịch bản thật trên staging có synthetic fixtures, ghi lỗi/thời gian | `PF-26`, `PF-55`, `PF-58` | `QA-PF-26`, `QA-PF-55`, `QA-PF-58` | QA / Key Users | `WP11-02`, `WP11-03`, `WP13-03` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` | [EXTERNAL-WP11-04-key-user-staging-uat-sheet.md](./EXTERNAL-WP11-04-key-user-staging-uat-sheet.md) |
| `W3-17` | Kiểm tra thiết bị thật Mobile 390×844 (iOS Safari, Android Chrome) cho 4 luồng lõi | `WG-MOB` | `WG-MOB` | QA / PO | `W3-15` + Staging/Preview URL | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` | [EXTERNAL-WP11-04-key-user-staging-uat-sheet.md](./EXTERNAL-WP11-04-key-user-staging-uat-sheet.md) |
| `WP24-02` | Thu baseline trước thay đổi, đối soát giao dịch, thời gian, chi phí & mùa vụ | `PF-69`, `PF-70`, `PF-71`, `PF-72` | `QA-PF-69`..`72` | BA / Data / Key Users | `WP24-01`, `WP02-02` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` | [EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md](./EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md) |
| `WP21-03` | Shadow 1 agent low-risk, đánh giá outcome thực tế & cổng human sign-off | `PF-45`, `PF-14` | `QA-PF-45`, `QA-PF-14` | AI / QA / PO | `WP21-02`, `WP20-02`, `WP24-03` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` | [EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md](./EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md) |
| `WP24-03` | Pilot tối thiểu 2 kỳ phù hợp mùa vụ; đo cùng task/sample, TCO & adverse events | `PF-69`, `PF-70`, `PF-71`, `PF-72` | `QA-PF-69`..`72` | PO / Data / Key Users | `WP24-02`, `WP11-04`, `WP13-03`, `WP08-03` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` | [EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md](./EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md) |
| `WP25-03` | Review TCO thực, capacity và nhu cầu; ADR nâng từng thành phần hoặc giữ nguyên | `PF-76`, `PF-75` | `QA-PF-76`, `QA-PF-75` | PO / Architect | `WP25-02`, `WP24-03` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` | [EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md](./EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md) |
| `WP10-03` | Đánh giá nâng cấp theo pain, hiệu năng, chi phí; lập ADR `build/integrate/hold` | `PF-28` | `QA-PF-28` | PO / Architect | `WP10-02`, `WP24-03`, `WP25-03` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` | [EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md](./EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md) |
