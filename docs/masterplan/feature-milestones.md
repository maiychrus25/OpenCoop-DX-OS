<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Bảng mốc tính năng và commit (để đối chứng khi cần)

- **Lập ngày:** 2026-12-05, theo quyết định của PO cho câu hỏi 37 của Wave 6 (một bảng gọn, sẵn sàng đối chứng).
- **Kho:** `maiychrus25/OpenCoop-DX-OS` (Core; tạo ngày 2026-11-07 theo API GitHub, công khai tới khoảng 06:08 ngày 2026-12-05 giờ Việt Nam, sau đó riêng tư) và `maiychrus25/OpenCoop-UI-Workspace` (Workspace OS, riêng tư).
- **Cách đọc bằng chứng:** giờ phát hành (`published_at`) và giờ của lượt GitHub Actions do máy chủ GitHub ghi, nên là bằng chứng mạnh. Giờ commit do máy của người commit ghi, nên chỉ là bằng chứng phụ; luôn kèm một mốc do máy chủ ghi khi có.
- **Nội dung từng bản:** chép từ `CHANGELOG.md`; bảng này chỉ nêu mục chính. Giờ phát hành là giờ UTC đọc từ API GitHub ngày 2026-12-05.

## 1. Các bản phát hành của Core (tag và GitHub Release)

| Bản | Phát hành (UTC) | Tính năng chính |
|---|---|---|
| v1.2.0 | 2026-11-07 18:03 | Luồng phát hành theo tag: cổng CI, ảnh `web` và `api`, GitHub Release kèm gói triển khai |
| v1.3.0 | 2026-11-08 14:11 | Cổng API APISIX kiểm JWT (Tier 1) |
| v1.4.0 | 2026-11-08 18:25 | Cách ly tệp bằng ClamAV; nhật ký kiểm toán nối chuỗi băm `audit.events` |
| v1.5.0 | 2026-11-09 08:58 | Nhận dữ liệu cảm biến qua MQTT; vòng đời dữ liệu và truy vết nguồn gốc |
| v1.6.0 | 2026-11-10 01:45 | Truy cập lõi theo danh tính; tách dữ liệu theo hợp tác xã (`requireTenant`, `TenantGuard`) |
| v1.7.0 | 2026-11-10 20:53 | Mô hình nhận diện bệnh lá chè, phục vụ qua `disease-api` |
| v1.8.1 | 2026-11-12 15:54 | Nền tảng mini-app: manifest `app.yaml`, `dxos validate`, `./dxos install` (bản phát hành đầu của nền tảng này) |
| v1.9.0 | 2026-11-13 01:03 | Kho ứng dụng: cài và gỡ mini-app theo từng hợp tác xã |
| v1.12.0 | 2026-11-14 14:04 | Bộ dựng mini-app dùng chung (`platform/appkit`); manifest `feed` |
| v1.13.0 | 2026-11-21 20:08 | Bảng biểu đồ cho quản lý; ba ứng dụng khách (`hub-mobile`, `staff-desktop`, `staff-mobile`); trang dự án |
| v1.14.0 | 2026-11-24 21:18 | Lớp agent: một agent cho mỗi hợp tác xã đề xuất, người duyệt trên web hoặc Telegram, mọi bước vào chuỗi kiểm toán |
| v1.17.0 | 2026-11-27 06:35 | Lớp agent hoàn chỉnh: giao việc cho cán bộ, kế hoạch mùa vụ, tự vận hành trong giới hạn cứng có nút dừng |
| v1.21.0 | 2026-11-28 08:47 | Bảng giám đốc trả lời sáu câu hỏi buổi sáng |
| v1.25.0 | 2026-11-29 02:13 | Biểu đồ tỉ trọng H-P-D-I trên bảng quản lý, tính từ bản ghi thật |
| v1.28.0 | 2026-11-30 00:15 | Gói ngành theo hợp tác xã (`enabled_packs`); một nguồn menu `role-menus.ts` lọc theo gói (`menuFor`) |
| v1.29.0 | 2026-11-30 04:38 | Bảng điều khiển trung tính cho hợp tác xã không có gói chè; plugin ngành đầu tiên ngoài chè (`shrimp-farm`, Go) |
| v1.30.0 – v1.33.0 | 2026-11-30 09:42 – 20:28 | Lõi trung tính theo ngành: bảng lõi sang schema `core`, bảng chè sang `app_tea`, hộp sự kiện `core.outbox`, đọc lõi qua cổng |
| v1.34.0 – v1.38.0 | 2026-11-30 22:00 – 2026-12-01 07:58 | Manifest v2 và hợp đồng tác nhân v2; tự vận hành rủi ro thấp; nhận việc qua Telegram; Zalo có chữ ký |
| v1.40.0 – v1.42.0 | 2026-12-01 09:46 – 14:20 | Gói `dxos-cli` (`init`, `validate`, `reuse`); bốn ngành mẫu (chè, tôm, vải, lúa) với job `sector-acceptance` |
| v1.43.0 – v1.45.0 | 2026-12-01 23:37 – 2026-12-02 16:48 | Xưởng AI v2.5: chăm sóc khách hàng (A13), dòng tiền của kế toán, việc của cán bộ, mục tiêu chiến lược động, bộ dựng ứng dụng chuẩn |
| v1.46.0 | 2026-12-03 14:11 | Sửa bảo mật chặn thí điểm (Wave 1, P0); chính sách realm Keycloak chống dò mật khẩu |

## 2. Master Plan v0.9, Wave 4–6 (trên nhánh tích hợp, chưa có tag)

| Mốc | Commit | Giờ commit (giờ Việt Nam) | Mốc do máy chủ ghi | Nội dung |
|---|---|---|---|---|
| Wave 4 | `c00f98df` (`integrate/wave4`) | 2026-12-04 11:00 | PR #285–#291, #293–#301 của kho Core | Xem `docs/masterplan/wave4/` |
| Wave 5 | `be0a413a` (`integrate/wave5`) | 2026-12-04 17:21 | PR #325, #330–#332 và các PR trước đó của Wave 5 | Xem `docs/masterplan/wave5/` |
| Wave 6, ứng viên 1 | `8a2ead87` | 2026-12-05 02:08 | CI lượt 47408441152 (23 trên 23 job xanh) | 33 lát của 13 mã cuối: hàng đợi phiếu chăm sóc, ghi chú nhanh, phân tích bất thường, hành trình chuyển đổi số, lượt chạy workflow, bộ kiểm quyền âm tính |
| Wave 6, ứng viên 2 | `a85e1a03` | 2026-12-05 03:58 | CI lượt 47424065019, Release Acceptance lượt 47424071163 | Thêm liên kết SOP, việc kiểm chứng cho bất thường, tên mục tiêu trong việc của tôi |
| Wave 6, đầu nhánh | `935b4f1c` (`integrate/wave6`) | 2026-12-05 05:23 | CI lượt 47438206831 (tạo 2026-12-04 22:26 UTC), Release Acceptance lượt 47438211812 | Thêm mười hai dòng menu, mỗi dòng chỉ hiện khi công tắc của nó bật |
| Workspace OS vào kho Core | `0d17474f` (`integrate/wave6`, gộp PR #334) | 2026-12-06 14:32 | PR #334 gộp lúc 2026-12-06 07:32 UTC | Nguyên nhánh `integrate/wave6-ui` của kho Workspace tại `45a482a1` và commit `f69adee1` (đẩy lên `integrate/**` không tự chạy CI; ghi chú ở ADR 0007). Chưa chạy CI, smoke có stack hay Release Acceptance trên commit này |
| Dòng tích hợp nhận `main` và các PR chờ | `1504c794` (`integrate/wave6`, gộp PR #336) | 2026-12-06 15:01 | PR #336 gộp lúc 2026-12-06 08:01 UTC | `main` `960573c2` (PR #284), các PR #194, #230, #231, #292, #303. Từ đây `main` là tổ tiên của `integrate/wave6`. Chạy trên máy: kiểm kiểu, lint, Jest, build; chưa chạy CI, smoke có stack hay Release Acceptance |
| `main` nhận Wave 4–6 và Workspace OS | `c6d50d6e` (`main` = `integrate/wave6`) | 2026-12-06 15:19 | Lượt CI Quality Gate 47627292217 tạo lúc 2026-12-06 08:19 UTC | Đẩy tiến thẳng từ `960573c2` theo lời PO. Cổng smoke có stack và Release Acceptance chưa chạy trước khi đẩy; chưa có tag phát hành |
| Lịch sử không còn dòng đồng tác giả Claude | `4e3b0df1` (`main` và `integrate/wave6`) | 2026-12-06 15:36 | Lượt CI Quality Gate 47628797734 tạo lúc 2026-12-06 08:36 UTC | Cùng cây mã với `c6d50d6e`; 486 commit được viết lại, năm commit mất một dòng. **Mọi mã commit sau 13:05 ngày 2026-12-04 ở các dòng phía trên là mã của lịch sử cũ**; bảng đối chiếu ở phán quyết 113 của tài liệu phán quyết Wave 6 |

## 3. Workspace OS (kho `OpenCoop-UI-Workspace`)

| Mốc | Commit | Giờ commit (giờ Việt Nam) | Mốc do máy chủ ghi | Nội dung |
|---|---|---|---|---|
| Lớp Workspace v5 trên Core Wave 6 | `fb8918b6` | 2026-12-05 02:49 | Nhánh `integrate/wave6-ui` được tạo trên GitHub lúc 2026-12-04 22:55 UTC | Core Wave 4–6 đặt dưới lớp OS v5 |
| Studio ba tầng và Trung tâm điều hành AI | `4cc62463` | 2026-12-05 03:14 | Như trên; CI lượt 47442487892 | Studio DTI · HPDI · Vitality, Trung tâm điều hành AI trên màn hình OS |
| Hai bản sửa bảo mật của Vitality | `4fcec1db` (gộp PR #6) | 2026-12-05 06:22 | PR #6 gộp lúc 2026-12-04 23:22 UTC | Route phiên đăng nhập không ghi đề xuất dưới tên agent; lời gọi mô hình theo công tắc `DXOS_EXTERNAL_LLM` |
| OS v5 trên đầu nhánh Core Wave 6 | `45a482a1` (`integrate/wave6-ui`) | 2026-12-05 07:00 | Lượt Actions 47451236781 tạo lúc 2026-12-05 00:01 UTC (job không chạy vì hạn mức thanh toán) | Gộp Core `935b4f1c`; mười hai dòng menu của Core, không mục nào hiện hai lần; mục Studio khi bật chế độ trình diễn |

## 4. Giới hạn của bảng này

- Phần 1 chỉ nêu mục chính của mỗi bản; nội dung đầy đủ nằm trong `CHANGELOG.md` và trang Release của từng tag.
- Các mốc của Wave 4–6 và của Workspace chưa có tag hay bản phát hành; bằng chứng do máy chủ ghi là các PR, các lượt Actions và giờ tạo nhánh.
- Năm bản fork tạo khi kho Core còn công khai giữ bản sao của kho tại lúc fork; theo quyết định của PO ngày 2026-12-05 không cần xử lý thêm.
- Chưa có bảng so sánh với mã của đội khác; bảng này chỉ ghi mốc của dự án.
