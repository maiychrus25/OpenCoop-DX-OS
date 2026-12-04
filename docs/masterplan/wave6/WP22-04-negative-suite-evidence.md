<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->

# WP22-04 — Bằng chứng bộ test phủ định (quyền của chủ thể dữ liệu)

- **Trạng thái:** bộ test đã viết; **chưa chạy trên Postgres thật** (không có cơ sở dữ liệu ở nơi viết). Lần chạy đầu tiên là trong CI.
- **Phạm vi:** chỉ thêm test và tài liệu này; không đổi mã sản phẩm, không thêm migration, không thêm công tắc.
- **Ba lát đã gộp:** chặn xóa khi có phong tỏa pháp lý (`DXOS_DATA_LIFECYCLE`), sổ yêu cầu của chủ thể dữ liệu (`core.data_subject_requests`), xuất dữ liệu theo phân loại.
- **Test mới:** `apps/web/src/__tests__/db/rights-negative-postgres.integration.test.ts`, đăng ký bằng biến `RIGHTS_NEGATIVE_TEST_DATABASE_URL` trong `scripts/db-integration.sh`. Tên tệp rút gọn: `db/x` là `apps/web/src/__tests__/db/x-postgres.integration.test.ts`.
- **Chạy CI:** chưa chạy. Mã lần chạy: ______. Kết quả: ______ (điều phối viên điền).

## 1. Bảng đối chiếu

| Yêu cầu phủ định của WP22-04 | Test chứng minh (tệp: tên ca) | Chưa được chứng minh |
|---|---|---|
| Có phong tỏa thì xóa bị chặn, dòng còn nguyên; yêu cầu xóa vào trạng thái `on_hold` | `db/rights-negative`: "hold then delete: the delete request of the held cooperative goes on_hold and the journal entry and parcel are refused and kept". Từng đường xóa riêng: `db/delete-vs-hold`: "switch on: a journal entry and a parcel of the held cooperative are refused with LEGAL_HOLD_ACTIVE and kept..." | Đường xóa ảnh, chăm sóc và Telegram chỉ có test đơn vị (đồ giả), không có trên Postgres thật. Sổ yêu cầu chỉ ghi `on_hold`, không tự xóa dữ liệu. |
| Phong tỏa HTX này không chặn HTX khác | `db/rights-negative`: "the same delete in the cooperative without a hold goes through, and the hold of A does not reach it"; `db/legal-holds`: "a cooperative-wide hold holds every scope of that cooperative and never another cooperative" | |
| Dòng phong tỏa không xóa được, không TRUNCATE được; HTX có phong tỏa không xóa được | `db/legal-holds`: "the database refuses DELETE and TRUNCATE of holds, and a cooperative with holds cannot be deleted"; sổ yêu cầu: `db/data-subject-requests`: "refuses DELETE and TRUNCATE, and a cooperative with requests cannot be deleted" | Chỉ kiểm bằng tài khoản của bộ test; chưa kiểm với tài khoản quản trị cơ sở dữ liệu có quyền tắt trigger. |
| HTX B không đọc, liệt kê, xác minh, quyết định, xuất hay gỡ phong tỏa của HTX A (trả 404 giống id lạ) | `db/rights-negative`: "cooperative B cannot read, list, verify, decide, export or release anything of cooperative A"; `db/data-subject-requests`: "cooperative A cannot record for, read, verify or decide anything of cooperative B"; `db/classified-export`: "a manager of B gets the same not-found for the request of A as for an unknown id" | Kiểm ở tầng kho dữ liệu và ca sử dụng, không qua route HTTP có phiên đăng nhập thật. Không có API đọc danh sách phong tỏa để thử. |
| Xuất bị từ chối theo phân loại và vai trò; có dòng audit chỉ chứa số đếm | `db/rights-negative`: "an export of data of A that is not classified is withheld from the manager, and the audit row holds counts only"; `db/classified-export`: "withholds everything of the household...", "writes one audit event with the actor and the counts...", "the export module is really in the path..." | Ca sử dụng xuất cố định vai trò `manager`; vai trò khác chưa có đường gọi nên chưa thể thử. Chỉ có dữ liệu chưa phân loại (coi là CONFIDENTIAL); chưa có tài liệu đã phân loại thật. |
| Tắt công tắc thì không đổi gì (hàng cũ vẫn xóa được, route trả như trước) | `db/rights-negative`: "switch off: the same delete in the held cooperative goes through, the hold is not consulted"; `db/delete-vs-hold`: "switch off: a hold is ignored..."; route: `app/api/delete-routes-legal-hold.test.ts` | Không có môi trường nào bật `DXOS_DATA_LIFECYCLE`. Route của sổ yêu cầu (404 khi tắt) chỉ kiểm ở test đơn vị. |
| Số liệu lưu giữ (retention) chưa đặt, chờ pháp chế ký | Không có test: đây là quyết định, không phải hành vi. `lib/flags/data-lifecycle.ts` ghi công tắc giữ tắt cho đến khi phân loại, lịch lưu giữ luật định và Legal Hold được ký (PO Item 17) | Toàn bộ: chưa có số ngày lưu giữ nào trong mã, chưa có chữ ký pháp chế. |

## 2. Còn chưa được chứng minh (nói thẳng)

- Cả bộ test mới **chưa từng chạy**: mọi thông báo và trạng thái mong đợi được đọc từ mã và migration, chưa quan sát. Kết quả CI quyết định.
- Bộ test để lại hàng vĩnh viễn (HTX, phong tỏa của HTX A, yêu cầu) vì phong tỏa và yêu cầu không bao giờ bị xóa; mỗi lần chạy dùng mã HTX riêng.
- Chưa có kiểm tra tranh chấp đồng thời giữa sổ yêu cầu và đặt phong tỏa trong bộ mới (đã có ở `db/delete-vs-hold` cho đường xóa).
- Công tắc `DXOS_DATA_LIFECYCLE` vẫn tắt mặc định ở mọi môi trường; bằng chứng này không đủ để bật nó.
