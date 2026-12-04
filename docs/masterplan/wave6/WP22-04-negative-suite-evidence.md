<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->

# WP22-04 — Bằng chứng bộ test phủ định (quyền của chủ thể dữ liệu)

- **Trạng thái:** bộ test đã viết và đã chạy một lần trên Postgres thật trong CI, kết quả đạt (lần chạy 47390145384, commit `a6be4229db8fb0cdcbddc378569cbd6b5ab98356` của `integrate/wave6-candidate`, đã gồm nhánh này).
- **Phạm vi:** chỉ thêm test và tài liệu này; không đổi mã sản phẩm, không thêm migration, không thêm công tắc.
- **Ba lát đã gộp:** chặn xóa khi có phong tỏa pháp lý (`DXOS_DATA_LIFECYCLE`), sổ yêu cầu của chủ thể dữ liệu (`core.data_subject_requests`), xuất dữ liệu theo phân loại.
- **Test mới:** `apps/web/src/__tests__/db/rights-negative-postgres.integration.test.ts`, đăng ký bằng biến `RIGHTS_NEGATIVE_TEST_DATABASE_URL` trong `scripts/db-integration.sh`. Tên tệp rút gọn: `db/x` là `apps/web/src/__tests__/db/x-postgres.integration.test.ts`.
- **Chạy CI:** lần chạy 47390145384 (`ci.yml`, ngày 2026-12-05), job "Database Integration Tests" (mã job 145254470583): đạt. `Test Suites: 67 passed, 67 total`; `Tests: 736 passed, 736 total`. Nhật ký cho thấy `PASS` ở mức tệp cho `rights-negative-postgres`, `data-subject-requests-postgres`, `classified-export-postgres` và `legal-holds-postgres`.

## 1. Bảng đối chiếu

| Yêu cầu phủ định của WP22-04 | Test chứng minh (tệp: tên ca) | Chưa được chứng minh |
|---|---|---|
| Có phong tỏa thì xóa bị chặn, dòng còn nguyên; yêu cầu xóa vào trạng thái `on_hold` | `db/rights-negative`: "hold then delete: the delete request of the held cooperative goes on_hold and the journal entry and parcel are refused and kept". Từng đường xóa riêng: `db/delete-vs-hold`: "switch on: a journal entry and a parcel of the held cooperative are refused with LEGAL_HOLD_ACTIVE and kept; the other cooperative is not affected" | Xóa tin nhắn chat khi hủy liên kết và đợt dọn theo lịch lưu trữ chạy trên Postgres thật (`db/delete-vs-hold`). Đường xóa ảnh, chăm sóc và các thao tác xóa nhật ký, thửa của Telegram chỉ có test đơn vị (đồ giả); hai thao tác Telegram gọi cùng kho dữ liệu với đường web. Sổ yêu cầu chỉ ghi `on_hold`, không tự xóa dữ liệu. |
| Phong tỏa HTX này không chặn HTX khác | `db/rights-negative`: "the same delete in the cooperative without a hold goes through, and the hold of A does not reach it"; `db/legal-holds`: "a cooperative-wide hold holds every scope of that cooperative and never another cooperative" | |
| Dòng phong tỏa không xóa được, không TRUNCATE được; HTX có phong tỏa không xóa được | `db/legal-holds`: "the database refuses DELETE and TRUNCATE of holds, and a cooperative with holds cannot be deleted"; sổ yêu cầu: `db/data-subject-requests`: "refuses DELETE and TRUNCATE, and a cooperative with requests cannot be deleted" | Chỉ kiểm bằng tài khoản của bộ test; chưa kiểm với tài khoản quản trị cơ sở dữ liệu có quyền tắt trigger. |
| HTX B không đọc, liệt kê, xác minh, quyết định, xuất hay gỡ phong tỏa của HTX A (trả 404 giống id lạ) | `db/rights-negative`: "cooperative B cannot read, list, verify, decide, export or release anything of cooperative A"; `db/data-subject-requests`: "cooperative A cannot record for, read, verify or decide anything of cooperative B"; `db/classified-export`: "a manager of B gets the same not-found for the request of A as for an unknown id" | Kiểm ở tầng kho dữ liệu và ca sử dụng, không qua route HTTP có phiên đăng nhập thật. Không có API đọc danh sách phong tỏa để thử. |
| Xuất bị từ chối theo phân loại và vai trò; có dòng audit chỉ chứa số đếm | `db/rights-negative`: "an export of a CONFIDENTIAL household record of A is withheld from the manager, and the audit row holds counts only"; `db/classified-export`: "withholds everything of the household: no distinctive string of A or B is in the answer, the counts are A only", "writes one audit event with the actor and the counts, no value, and changes nothing else; the request stays verified", "the export module is really in the path: an internal record leaves with its phone masked, the confidential rows next to it do not" | Bản ghi hộ (`household`) được xếp CONFIDENTIAL rõ ràng (`tenant-export-bundle.ts:302`) nên quản lý không nhận được. Quy tắc "chưa phân loại thì coi là CONFIDENTIAL" (mặc định gần `tenant-export-bundle.ts:317`) không có ca Postgres nào chạy tới. Ca sử dụng xuất cố định vai trò `manager` (`ExportSubjectDataUseCase.ts:60`) nên không thể chứng minh việc từ chối với vai trò khác ở tầng này. |
| Tắt công tắc thì không đổi gì (hàng cũ vẫn xóa được, route trả như trước) | `db/rights-negative`: "switch off: the same delete in the held cooperative goes through, the hold is not consulted"; `db/delete-vs-hold`: "switch off: a hold is ignored, the journal entry and the parcel of the held cooperative are deleted as always"; route: `app/api/delete-routes-legal-hold.test.ts` | Không có môi trường nào bật `DXOS_DATA_LIFECYCLE`. Route của sổ yêu cầu (404 khi tắt) chỉ kiểm ở test đơn vị. |
| Số liệu lưu giữ (retention) chưa đặt, chờ pháp chế ký | Không có test: đây là quyết định, không phải hành vi. Lịch lưu giữ luật định của WP22-04 chưa đặt, chờ pháp chế ký; `lib/flags/data-lifecycle.ts` giữ công tắc tắt cho đến khi phân loại, lịch đó và Legal Hold được ký (PO Item 17). Hai con số đã có từ trước, không thuộc lịch luật định: 7 ngày cho yêu cầu chăm sóc (dòng 14) và 90 ngày cho tin nhắn chat (dòng 16, ghi trong chú thích), cùng trong `app/api/internal/agent/sessions/retention/route.ts` | Toàn bộ lịch luật định và chữ ký pháp chế; hai số trên chưa được pháp chế xác nhận. |

## 2. Còn chưa được chứng minh (nói thẳng)

- Bộ test mới đã chạy đúng một lần, đạt, trên commit nêu trên. Đó là một lần chạy duy nhất, trên cơ sở dữ liệu CI dùng một lần, và nhật ký chỉ hiện `PASS` ở mức tệp (không liệt kê từng ca trong năm ca), nên chưa thấy riêng từng ca một.
- Bộ test để lại hàng vĩnh viễn (HTX, phong tỏa của HTX A, yêu cầu) vì phong tỏa và yêu cầu không bao giờ bị xóa; mỗi lần chạy dùng mã HTX riêng.
- Chưa có kiểm tra tranh chấp đồng thời giữa sổ yêu cầu và đặt phong tỏa trong bộ mới (đã có ở `db/delete-vs-hold` cho đường xóa).
- Quy tắc "chưa phân loại thì coi là CONFIDENTIAL" và việc từ chối theo vai trò khác `manager` không có ca Postgres nào (xem hàng xuất ở bảng trên).
- Công tắc `DXOS_DATA_LIFECYCLE` vẫn tắt mặc định ở mọi môi trường; bằng chứng này không đủ để bật nó.
