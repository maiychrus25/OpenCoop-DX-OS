<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Kịch bản Trình diễn Hội đồng Giám khảo (5–7 phút · Chế độ Showcase Bật Đủ Tính Năng)

> **Mục tiêu:** Trình diễn toàn bộ tầm vóc kiến trúc **OpenCoop DX-OS** (`Human ↔ Process ↔ Data ↔ Intelligence`) và sự phân tách khoa học 3 tầng **`DTI` → `HPDI` → `Vitality`** trong một buổi thuyết trình trước Hội đồng Giám khảo, không để các công tắc pilot làm ẩn mất tính năng đã xây.

---

## 1. Khởi chạy chế độ Showcase (Bật đủ toàn bộ tính năng Wave 3–6)

1. Xuất cấu hình biến môi trường Showcase để dùng với stack dev/demo hoặc xem trước:
   ```bash
   bash scripts/showcase-env.sh write docker/.env.showcase
   bash scripts/showcase-env.sh verify
   ```
2. Khởi chạy Compose với lớp phủ `docker/docker-compose.showcase.yml` (sau `docker-compose.yml`, `docker-compose.release.yml` và `docker-compose.demo.yml`):
   ```bash
   docker compose --env-file docker/.env.local -f docker/docker-compose.yml -f docker/docker-compose.release.yml -f docker/docker-compose.demo.yml -f docker/docker-compose.showcase.yml up -d
   ```
3. Mở thẳng màn hình trung tâm trình diễn **3 Lăng kính CĐS Toàn cảnh** (đăng nhập vai trò `manager`):
   - **URL:** `/manager/dashboard/dti-hpdi`
   - **API đối chứng:** `GET` / `POST` `/api/assessments/dti-showcase` (hỗ trợ `?format=csv`)

---

## 2. Kịch bản Thuyết trình Trực tiếp (5 Điểm Chạm Đắt Giá)

### Điểm chạm 1 — Mở màn 3 Tầng: `DTI` ↔ `HPDI` ↔ `Vitality` (`/manager/dashboard/dti-hpdi`) *(90 giây)*
- **Chỉ thẳng 3 cột song song trên màn hình:**
  - **Cột 1 — `DTI` ("Tổ chức đã có gì?"):** Điểm TOPSIS tham chiếu `0–100`, bộ 28 giải pháp nông nghiệp QĐ 1567/QĐ-BKHCN và cây phụ thuộc cha–con Phụ lục III.
  - **Cột 2 — `HPDI Maturity` ("Đang vận hành bằng cách nào?"):** Radar 4 trục `H` (trần 100) vs `P/D/I` (trần 30) với công thức hữu tỉ chính xác `hpdi-formula@1.0.0`, đặt cạnh bản đối chiếu nhanh `HPDI-Mini 3 câu`.
  - **Cột 3 — `Organization Vitality` ("Tổ chức khỏe hay yếu?"):** 5 trụ cột thực chất (Tài chính, Con người, Hoạt động, Thị trường, Quản trị) — tuyệt đối không cộng điểm ảo theo số app đã cài.
- **Đòn ăn điểm #1 — Bấm nút kịch bản `HTX "Ảo giác công nghệ"`:**
  - Cho Hội đồng thấy ngay: một HTX mua nhiều phần mềm (DTI ~60+ điểm) nhưng mua đứt gãy chuỗi phụ thuộc (ví dụ tích `AGRI-7.2-28` e-export mà thiếu gốc bán hàng/kho) và hay lờ cảnh báo (`Supp P = 0.33, D = 0`) → chỉ số **`H` vẫn kẹt `>= 70%`**, hệ thống tự chẩn đoán **"Ảo giác công nghệ"**.
- **Đòn ăn điểm #2 — Bấm nút `HTX Khởi động`:**
  - Cho thấy sự trung thực khoa học: khi chỉ có 2/5 trụ cột dữ liệu, hệ thống hiện **`Chưa đủ dữ liệu (no_data)`** chứ không thổi số giả `95/100`.
- **Đòn ăn điểm #3 — Tích trực tiếp 1–2 giải pháp trong danh sách 28 giải pháp và bấm `Supp P = 1.00`:**
  - Chỉ số TOPSIS và biểu đồ radar HPDI nhảy tức thì theo thời gian thực.

### Điểm chạm 2 — Liên kết Vận hành Hàng ngày (`Human ↔ Process`) *(60 giây)*
- Chuyển sang **Trang chủ vai trò (`Action Hub`)**, **Hành trình "Đánh lấn" (`DX Journey`)**, **Ghi chú nhanh → Việc (`Quick Notes`)** và **Phiếu chăm sóc (`Care Tickets` SLA)**: chứng minh chuyển đổi số bắt đầu từ việc xóa tác vụ mồ côi, không ép HTX nhỏ mua cảm biến ngay.

### Điểm chạm 3 — Kỷ luật Tiền 2 Người & Kho Tri thức (`Two-Person Money` & `PARA/SOP`) *(60 giây)*
- Trình diễn cơ chế **Tiền 2 người duyệt độc lập** (cấm tự duyệt tiền thật), **Kiểm cách ly thuốc PHI bất biến**, và **Kho tài liệu PARA phân quyền bảo mật** (tài liệu chưa phân loại mặc định `CONFIDENTIAL`, cấm đi vào RAG/AI ngoài).

### Điểm chạm 4 — Chất lượng Dữ liệu & Truy xuất Nguồn gốc (`/manager/data-quality` & `/manager/data-quality/issues`) *(45 giây)*
- Mở màn hình **Chất lượng số liệu** & **Hàng đợi xử lý sự cố (`DQ Quarantine`)**: chứng minh mọi số liệu ra quyết định đều có huy hiệu chất lượng, nguồn gốc (`real` | `synthetic`), và khóa bất biến không cho sửa đè kỳ cũ.

### Điểm chạm 5 — AI Command Center, Agent 5 RÕ, Trần Ngân sách & ROI Thật (`/manager/ai` & `/manager/ai/workflow-runs`) *(45 giây)*
- Mở cửa sổ **Xưởng AI (`AiCommandCenterOverview`)** trên OS Desktop để trình bày 4 khối điều hành trực tiếp (`Hàng chờ HITL`, `Tự hành & Phanh khẩn cấp`, `Ngân sách FinOps theo tháng`, `Truy vết thực thi`) và bảng **14 Agent Chuẩn 5 RÕ**, sau đó chuyển qua `/manager/ai/workflow-runs`:
  1. AI Agent bị khóa chặt trong sổ **allowlist**, chạy thử nghiệm âm `N1–N14` chống vượt rào.
  2. Kiểm trần ngân sách **trước từng request trả tiền** (cảnh báo `80%` / `100%` / đột biến).
  3. Tách riêng **tỷ lệ bấm duyệt** khỏi **hiệu quả cải tiến thật sau 2–4 tuần (`ai.cost_per_outcome`)**.

---

## 3. Hỏi – Đáp Phản Biện Thường Gặp của Hội đồng Giám khảo

1. **"Vì sao ghi là TOPSIS tham chiếu `dti-qd1567-agri-ref@1.0`?"**
   - *Trả lời chuẩn:* Vì văn bản PDF QĐ 1567/QĐ-BKHCN công khai của Bộ KH&CN bị gãy tham chiếu ở 2 ví dụ tính điểm (`Error! Reference source not found.`) và chưa công bố bộ trọng số từng câu. Thay vì bịa số giả mạo Bộ, đội dự án giữ nguyên văn 28 giải pháp & cây phụ thuộc Phụ lục III của QĐ 1567, áp dụng TOPSIS chuẩn hóa minh bạch (`0.3 / 0.2 / 0.5`) và tách riêng công thức `hpdi-formula@1.0.0` đã kiểm chứng số học hữu tỉ tuyệt đối (`BigInt`, `H+P+D+I = 100.0`). Khi có thông tư hướng dẫn trọng số mới, chỉ cần nạp version mới vào catalog mà không sửa lõi.
2. **"Nếu một HTX chưa có tiền mua IoT hoặc ERP thì dùng hệ thống thế nào?"**
   - *Trả lời chuẩn:* Kiến trúc **0-plugin trung tính** giúp HTX chạy ngay với quản lý công việc 5 RÕ, ghi chú nhanh, Playbook SOP 4 vai trò và tự đánh giá HPDI-Mini 3 câu — khi chứng minh có nỗi đau thật qua Action Hub mới từng bước kích hoạt gói ngành Chè hoặc mini-app tương ứng.
