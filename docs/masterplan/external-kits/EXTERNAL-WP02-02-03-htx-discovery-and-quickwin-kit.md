<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Bộ Công cụ Thực địa: Discovery HTX, Chọn Quick-Win & Xác minh Nhu cầu WBS (`WP02-02`, `WP02-03`, `WP15-01`)

- **Trạng thái thực thi:** `PENDING_FIELD_EXECUTION`
- **Data Status:** `insufficient_evidence`
- **Nhiệm vụ bao phủ:** `WP02-02` (`PF-06`, `PF-53`, `PF-56`), `WP02-03` (`PF-53`, `PF-54`), `WP15-01` (`PF-34`)
- **Tài liệu gốc:** [WP02-01.md](../wave0/WP02-01.md), [WP-15.md](../v0.9/07-Functional-Requirements/WP-15.md)

> **Cảnh báo tuân thủ (PO Nguyên tắc 9 & `WP02-01`):** Toàn bộ các bảng dưới đây là biểu mẫu trống phục vụ đi thực địa. Không được điền trước số liệu suy đoán, quote giả, hay tự chấm điểm khi chưa đủ `2–3 HTX + 1 tenant không bật tea-core` và `12–16` người tham gia có consent hợp lệ.

---

## Phần 1 — `WP02-02`: Hướng dẫn Phỏng vấn 2–3 HTX (12–16 người) & Nhật ký Consent

### 1.1 Cổng tiền điều kiện pháp lý (Bắt buộc trước ngày T0+1)

| Hạng mục kiểm soát | Trạng thái | Người rà soát | Ngày duyệt | Ghi chú |
|---|---|---|---|---|
| Rà soát pháp lý mẫu Consent theo Nghị định 13/2023/NĐ-CP | `PENDING_FIELD_EXECUTION` | `[Điền tên/vai trò Pháp chế]` | `PENDING_FIELD_EXECUTION` | Chặn thực địa cho tới khi hoàn tất |
| Xác định nơi lưu trữ & thời hạn xóa dữ liệu thô | `PENDING_FIELD_EXECUTION` | `[Điền đầu mối lưu trữ]` | `PENDING_FIELD_EXECUTION` | `dataStatus: insufficient_evidence` |
| Đầu mối tiếp nhận yêu cầu rút lại đồng ý / xóa dữ liệu | `PENDING_FIELD_EXECUTION` | `[Điền SĐT/email đầu mối]` | `PENDING_FIELD_EXECUTION` | Không dùng kênh cá nhân không kiểm soát |
| Văn bản đồng ý tiếp cận hiện trường từ Sponsor HTX | `PENDING_FIELD_EXECUTION` | `[Mã HTX ẩn danh]` | `PENDING_FIELD_EXECUTION` | Không thay thế consent từng cá nhân |

### 1.2 Kế hoạch chọn mẫu (2–3 HTX chè + 1 tổ chức không tea-core; 12–16 người)

| Mã HTX ẩn danh | Phân loại (Tea-Core / Non-Tea-Core) | Quy mô & điều kiện mạng | Chỉ tiêu Giám đốc | Chỉ tiêu Kế toán | Chỉ tiêu Cán bộ KT | Chỉ tiêu Xã viên & Người cân | Tổng mẫu | Trạng thái | `dataStatus` |
|---|---|---|---|---|---|---|---|---|---|
| `T1` | `Tea-Core` | `PENDING_FIELD_EXECUTION` | 1 | 1 | 1 | 2–3 | 5–6 | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `T2` | `Tea-Core` | `PENDING_FIELD_EXECUTION` | 1 | 1 | 1 | 2–3 | 5–6 | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `T3` (tùy chọn) | `Tea-Core` | `PENDING_FIELD_EXECUTION` | 0–1 | 0–1 | 0–1 | 1–2 | 2–4 | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `NT1` (đối chứng trung tính) | `Non-Tea-Core` | `PENDING_FIELD_EXECUTION` | 1 | 1 | 0–1 | 1 | 3–4 | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

### 1.3 Nhật ký Consent (Ẩn danh — không ghi tên thật / SĐT / CCCD)

| Mã Consent | Mã người tham gia | Vai trò | Ghi chép tay (Y/N) | Ghi âm (Y/N) | Chụp sổ đã che PII (Y/N) | Trích dẫn ẩn danh (Y/N) | Đã thông báo quyền rút lại (Y/N) | Người hướng dẫn & Chứng kiến | Trạng thái | `dataStatus` |
|---|---|---|---|---|---|---|---|---|---|---|
| `CNS-01` | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `CNS-02` | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

### 1.4 Khung 7 câu hỏi không dẫn dắt (40–60 phút/người, theo `WP02-01` Mục B)

1. **Q1 (Luồng As-Is):** Hãy kể lần gần nhất anh/chị xử lý giao dịch thu mua/quyết toán/yêu cầu: đi qua bước nào, công cụ gì, ai tham gia?
2. **Q2 (Duration & Rework):** Mất bao lâu? Đâu là bước phải chờ, nhập lại, gọi hỏi hoặc kiểm tra lại? (Xem sổ/phiếu đã che thông tin cá nhân).
3. **Q3 (Lỗi & Tác động):** Lần gần nhất xảy ra sai lệch hoặc chậm trễ là khi nào? Tác động tới tiền/hàng/khách hàng và xử lý ra sao?
4. **Q4 (Thông tin quyết định):** Khi cần quyết định hôm nay, anh/chị cần số liệu gì, từ nguồn nào, số liệu nào không tin và vì sao?
5. **Q5 (Ràng buộc & Hỗ trợ — `PF-53`, `PF-56`):** Điện thoại, mạng, kỹ năng, ngôn ngữ, quyền hạn và ngân sách đang hạn chế việc gì? Ai hỗ trợ khi gặp lỗi?
6. **Q6 (Ưu tiên & Rào cản):** Nếu chỉ thay đổi một bước trong tuần tới, anh/chị chọn gì? Điều gì khiến anh/chị quay lại cách cũ?
7. **Q7 (Thử nghiệm sau cùng — chỉ khi đã xong Q1–Q6):** Sau khi làm tác vụ trên staging/prototype không gợi ý: điều gì khó, nhanh/chậm hơn, thiếu thông tin nào?

### 1.5 Sổ Bằng chứng Thực địa (`EV-<tenant>-<role>-<seq>`)

> Điều kiện hợp lệ một dòng bằng chứng (`PF-06`): bắt buộc đủ **Nguồn (Consent)**, **Role**, **Thời điểm**, và **Mẫu số (`sample_size`)**. Thiếu 1 trong 4 trường → gắn `insufficient_evidence`, không dùng để chấm scorecard.

| Mã EV | Mã Consent | Tenant ẩn danh | Role | Thời điểm ghi nhận | Luồng / Trigger | Thời lượng & Cỡ mẫu (`n`) | Sai lệch / Nhập lại | Nhóm nguyên nhân (`UI-tool` / `skill-support` / `process`) | Độ tin cậy nguồn (`direct_obs` / `doc` / `self_report`) | Trạng thái | `dataStatus` |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `EV-PENDING-01` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `EV-PENDING-02` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

---

## Phần 2 — `WP02-03`: Scorecard Chọn Quick-Win, Tiêu chí Dừng & Sponsor Sign-Off

### 2.1 Điều kiện cứng (Loại ngay nếu vi phạm bất kỳ mục nào)

| Điều kiện cứng | Đạt / Không đạt | Bằng chứng đối chiếu | Trạng thái |
|---|---|---|---|
| Có Sponsor ký văn bản tiếp cận & đồng ý phạm vi | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING_FIELD_EXECUTION` |
| Đủ mẫu tối thiểu `2–3 HTX + 1 tenant không tea-core` | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING_FIELD_EXECUTION` |
| Không có rủi ro tiền / dữ liệu / quyền / PHI chưa kiểm soát | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING_FIELD_EXECUTION` |
| Có sổ/phiếu ngoài hệ thống đối soát được baseline trước/sau | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING_FIELD_EXECUTION` |

### 2.2 Bảng chấm Scorecard (Trọng số v1 đề xuất — hiệu chỉnh lại sau 2 HTX đầu)

> Thang điểm `1–5` cho từng tiêu chí; ô nào chưa có mã `EV-` phải ghi `insufficient_evidence`, cấm chấm điểm cảm tính.

| Ứng viên Quick-Win | Tần suất nỗi đau (20%) | Tác động tiền/thời gian (25%) | Khả thi thiết bị/mạng (15%) | Rủi ro & Rollback (15%) | Sẵn sàng dữ liệu đối soát (10%) | Sponsor & Owner cam kết (15%) | Tổng có trọng số | Đạt điều kiện cứng? | Mã EV tham chiếu | Trạng thái | `dataStatus` |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `[Ứng viên A — PENDING]` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `[Ứng viên B — PENDING]` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

### 2.3 Bộ app tối thiểu (`Starter Profile`), Tiêu chí Dừng & Sponsor Sign-Off

| Trường chốt `WP02-03` | Nội dung điền sau khi đủ bằng chứng | Trạng thái | `dataStatus` |
|---|---|---|---|
| Quick-Win được chọn & phạm vi đóng băng (`Scope Frozen`) | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| Hồ sơ tenant & Starter App Profile (không bật app không dùng) | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| Owner nghiệp vụ (HTX) & Owner kỹ thuật (OpenCoop) | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| Tiêu chí dừng (`Stop / Defer Criteria`: ngưỡng sai số tiền, thời gian kẹt, rollback) | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| Ước tính TCO được HTX xác nhận ban đầu (`PF-53`) | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| Chữ ký xác nhận của Sponsor HTX & PO | `PENDING_FIELD_EXECUTION` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

---

## Phần 3 — `WP15-01`: Xác minh Nhu cầu WBS / Work Dependency Dự án (`PF-34`)

> Quy tắc `WP-15`: Không xây bộ quản trị dự án (PM suite / Gantt / Kanban phức tạp) trước khi có bằng chứng đau đo được từ thực địa. Nếu không có bằng chứng → giữ quyết định `DEFER` và ghi điều kiện mở lại.

| Câu hỏi xác minh `WP15-01` | Bằng chứng thực địa (`EV-`) | Tần suất & Tác động đo được | Công cụ HTX đang dùng (workaround) | Trạng thái | `dataStatus` |
|---|---|---|---|---|---|
| HTX có công việc đa bước bị nghẽn vì thiếu quan hệ phụ thuộc (`blocks / blocked_by`) giữa các vai trò không? | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| `staff_tasks` + `core.step_owners` hiện tại có giải quyết được không mà không cần cấu trúc WBS nhiều tầng? | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |
| Có nhu cầu theo dõi tiến độ theo Gantt/đường găng thực tế hay chỉ cần nhắc việc theo kỳ quyết toán/mùa vụ? | `PENDING_FIELD_EXECUTION` | `PENDING` | `PENDING` | `PENDING_FIELD_EXECUTION` | `insufficient_evidence` |

### Kết luận cổng `WP15-01`

- **Quyết định hiện tại:** `PENDING_FIELD_EXECUTION` (mặc định `DEFER_IF_NO_EVIDENCE`, `dataStatus: insufficient_evidence`)
- **Điều kiện kích hoạt mở lại `WP15-02`:** Chỉ mở khi có `>= 2` phiếu `EV-` xác nhận trễ/sai sót lặp lại do thiếu dependency tác vụ mà `staff_tasks` hiện tại không đáp ứng được, và được PO + Architect phê duyệt.
- **Người rà soát (BA / PO):** `PENDING_FIELD_EXECUTION` · **Ngày:** `PENDING_FIELD_EXECUTION`
