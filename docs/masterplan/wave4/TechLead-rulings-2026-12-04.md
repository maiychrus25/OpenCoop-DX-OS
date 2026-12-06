<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Wave 4 — Phán quyết của Tech Lead và câu hỏi còn mở (đêm 2026-12-04)

- **Người ghi:** Tech Lead (làn Claude), theo uỷ quyền của PO trong đêm 2026-12-04.
- **Căn cứ:** [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md), [PR-breakdown.md](./PR-breakdown.md).
- **Phạm vi:** các làn nặng "Claude Dev 1–4". Mọi PR Core vào `integrate/wave4`, PR UI vào `integrate/wave4-ui`. Không có gì của Wave 4 vào `main`, không cờ nào được bật.
- **Cách đọc:** mục 1 là những điều Tech Lead đã tự quyết vì thiết kế hoặc quyết định PO chưa nói rõ; PO có thể đảo bất kỳ điều nào. Mục 2 là những điều Tech Lead **không** tự quyết. Mục 3 là trạng thái từng gói. Mục 4 là quyết định của PO sáng 2026-12-04 trả lời tài liệu này; chỗ nào mục 4 khác mục 1 thì mục 4 thắng.

## 1. Phán quyết đã áp dụng

### 1.1. Chia PR

Bảng phân công gộp mỗi làn thành một PR lớn. Tech Lead chia nhỏ hơn để mỗi PR có một rủi ro chính và duyệt được độc lập:

| Làn trong bảng phân công | Nhánh thực tế |
|---|---|
| Claude Dev 1 | `feat/w4-wp05-step-owners-and-task-acceptance`, `feat/w4-wp05-two-person-money` |
| Claude Dev 2 | `feat/w4-wp16-household-phone-per-htx`, `feat/w4-wp16-metric-registry-shadow` |
| Claude Dev 3 | `feat/w4-wp22-legal-holds`, `fix/w4-document-label-gaps`, `feat/w4-wp07-document-lifecycle` |
| Claude Dev 4 (UI) | `fix/vitality-no-score-without-evidence` (repo UI) |

Mốc migration giữ đúng như bảng phân công. `fix/w4-document-label-gaps` (issue #280) là điều kiện tiên quyết của `WP07-02` và của mục 12, nên được giữ lại và chuyển đích về `integrate/wave4`.

### 1.2. Metric Registry (mục 9, 11)

1. Tên bảng theo thiết kế đã duyệt `WP16-02`: `core.metric_definitions` và `core.metric_observations`. "metric_snapshots" trong bảng phân công là cùng một thứ.
2. "Giữ Float hiện tại" được hiểu là **không đổi kiểu các cột Float đang có**. Giá trị quan sát mới lưu bằng `numeric` không giới hạn độ chính xác, để Postgres không âm thầm làm tròn.
3. Nguồn gốc dữ liệu (`real` / `synthetic` / `insufficient_evidence`) **không** là thuộc tính của công thức. Người gọi bắt buộc truyền vào, không có mặc định; kết quả không `ok` luôn là `insufficient_evidence`.
4. Sáu trường bắt buộc: đơn vị, cửa sổ, nguồn, chủ sở hữu, phiên bản phương pháp nằm trên định nghĩa; trạng thái dữ liệu nằm trên từng lần đọc và từng dòng quan sát.
5. Định nghĩa bất biến, trừ trạng thái (chỉ tiến), chủ sở hữu và ghi chú thay đổi (đúng mục 7.1 của thiết kế).
6. Báo cáo đối soát ghi rõ từng dòng là so sánh độc lập, cùng nguồn hay không có số cũ. Chỉ dòng độc lập mới có chênh lệch. Chỉ chạy ở thời điểm hiện tại cho đến khi có snapshot lưu trữ.
7. `core.metric_definitions` có nhật ký kiểm toán để đổi chủ sở hữu để lại lịch sử. Bảng này không có cột `id`, nên hàm dùng chung `audit.capture_row()` tạo mã dòng `metric_id@version` **chỉ cho bảng này**; bảng khác không có `id` vẫn bị từ chối như trước.

### 1.3. Vitality trung thực (mục 14)

1. Không có cờ: sửa hành vi sai thì không cần công tắc.
2. Dưới 3 trụ cột có số đo thì không công bố điểm tổng.
3. Luôn `isOfficialScore: false` và có nhãn "Đo trên X/5 trụ cột — chưa phải điểm chính thức", kể cả khi đủ 5/5.
4. Trạng thái và chẩn đoán chỉ dựa trên trụ cột có số đo. "Phát triển tốt" cần cả Tài chính và Thị trường có số đo.
5. Dữ liệu chỉ được gắn nhãn `real` trên bản triển khai production; nơi khác là `synthetic`.
6. Trụ cột đang mạnh không tự sinh trạng thái "có vấn đề", trừ một ngoại lệ: quá một kỳ quyết toán trễ hạn (tiền còn nợ hộ) thì luôn báo.
7. Nguồn dữ liệu đọc lỗi được ghi là "Không đọc được dữ liệu", không gộp vào "chưa có dữ liệu" và không bao giờ thành số 0.

### 1.4. Nghiệm thu việc và chủ bước (mục 6)

1. Không ai tự nghiệm thu việc của mình, kể cả HTX chỉ có một quản lý (bỏ ngoại lệ một quản lý của thiết kế).
2. Giao lại việc thì xoá trạng thái "đã nộp".
3. Nộp việc cần nghiệm thu bắt buộc có mô tả kết quả.
4. Cơ sở dữ liệu từ chối đổi người được giao khi việc đang ở trạng thái "đã nộp", và từ chối đổi `needs_acceptance` sau khi việc đã ghi.
5. Chỉ đặt được chủ bước cho bước có nghiệm thu (hiện là S7). Không đặt cho các bước tiền; cả hai người phải là thành viên đang hoạt động của đúng HTX, đúng vai mà RACI nêu.

### 1.5. Tiền hai người (mục 7)

1. Khi `DXOS_TWO_PERSON_MONEY` bật, lệnh trực tiếp của quản lý cũng thành yêu cầu, và một quản lý **khác** duyệt. Thiết kế D1 cho quản lý tự làm cả hai vế; mục 7 cấm điều đó với tiền thật.
2. Người duyệt: chỉ `manager`.
3. Ngoại lệ khẩn cấp: `DXOS_EMERGENCY_SELF_APPROVAL` cùng `DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND`. Thiếu hạn mức thì từ chối. Bắt buộc lý do, có sự kiện kiểm toán riêng. Kế toán không bao giờ tự duyệt.
4. Ngoại lệ sandbox/demo **chưa xây**: máy chủ web không có tín hiệu đáng tin nào nói "đây là bản demo".
5. Khi `DXOS_MONEY_STEP_UP` bật: **duyệt** một yêu cầu tiền trên web cần đăng nhập lại gần đây (`401 REAUTH_REQUIRED`, yêu cầu giữ nguyên); duyệt trên Telegram bị từ chối; từ chối yêu cầu thì không cần. Nơi nào không chứng minh được đăng nhập gần đây thì không duyệt được tiền.
6. Yêu cầu thứ hai cho cùng một đối tượng, do người khác hoặc với nội dung khác: `409 REQUEST_ALREADY_OPEN`. Cùng người gửi lại đúng nội dung thì nhận lại yêu cầu đang mở, không báo người duyệt lần nữa.
7. Điều chỉnh sổ giống hệt một yêu cầu đã bị ngắt sau khi dòng sổ đã ghi: `409 REQUEST_ALREADY_DONE`, không giới hạn thời gian (với tiền, từ chối là phía an toàn); muốn ghi khoản mới thì dùng lý do khác.
8. Người duyệt nhận thẻ Telegram khi có yêu cầu mới. Dòng tiền ghi **người gửi** là người thực hiện; người duyệt nằm ở sự kiện `agent.proposal.approved`.

### 1.6. Tài liệu (mục 12, 13)

1. Cờ `DXOS_DOC_LIFECYCLE`. Không có cột `self_approved`.
2. Một hàm duy nhất quyết định cấp phân loại. Tài liệu có quản lý lấy cấp ở `documents.classification`; tệp cũ lấy ở `core.document_labels`.
3. Phạm vi RAG đi qua ba giai đoạn A → B → C; mỗi lần chuyển có một bản ghi chỉ-ghi-thêm: ai yêu cầu, ai duyệt (người khác), danh sách chênh lệch.
4. Thư mục ảnh bệnh hại (`Archives/Disease_Photos/`, `Areas/Telegram/Disease/`) là thư mục hệ thống, không gắn nhãn được.
5. Gói bằng chứng có chữ ký và chi tiết lô ghi số chứng chỉ bị giữ lại (`certificates_withheld`, chỉ là con số), để chữ ký hợp lệ trên ít chứng chỉ hơn không bị đọc thành "lô không còn chứng chỉ nào". `bundle()` từ chối chạy khi không có bộ lọc chứng chỉ.
6. Tiền tố `para/<htx>/_store/` bị chặn ở mọi đường cũ **kể cả khi cờ tắt**: tắt cờ là cách lùi đã ghi, và không được để lộ kho phiên bản khi lùi.
7. Tệp phẳng đã được "nhận nuôi" lấy cấp **nghiêm hơn** giữa nhãn riêng của nó và cấp của tài liệu có quản lý; cả đường ký lẫn trợ lý dùng chung một quy tắc. Khi `DXOS_DOC_CLASSIFICATION` tắt thì không đọc nhãn nào, nên tệp đã nhận nuôi chỉ lấy cấp của tài liệu (nếu không, chứng chỉ của lô cũ mà quản lý xếp Public sẽ bị chặn trên trang truy xuất công khai).
8. Hạ cấp phân loại: người đã viết bất kỳ phiên bản nào của tài liệu không được tự hạ. Quản lý khác được hạ, có lý do, có nhật ký.
9. Mỗi lần đọc một phiên bản đã phát hành đều so etag của tệp trong kho với bản ghi; lệch thì không phục vụ (chính sách tải lên còn hiệu lực 15 phút nên tệp có thể bị ghi đè sau khi duyệt). Không công bố khi chính sách tải lên còn dùng được: `409 UPLOAD_WINDOW_OPEN` cho tới 900 giây + 60 giây dự phòng sau lúc tạo phiên bản; thời điểm tạo do ứng dụng ghi, cùng một đồng hồ với chính sách (không lấy giờ của cơ sở dữ liệu). Phiên bản nhận nuôi được miễn.
10. Giai đoạn B đọc danh mục **và** tệp phẳng có nhãn Public/Internal chưa nhận nuôi. Thiết kế 4.6 ghi "chỉ danh mục"; đây là điểm lệch, xem câu hỏi 12. **PO đã bác (mục 4.3): RAG không đọc tệp phẳng trực tiếp. Bản xây chưa sửa; cờ giữ tắt.**

### 1.7. Legal Hold (mục 17)

Khi cờ `DXOS_DATA_LIFECYCLE` tắt, `isHeld` **vẫn đọc bảng** (không mặc định "không bị giữ"); đặt và gỡ thì từ chối.

### 1.8. SĐT hộ theo HTX (mục 10)

1. Trong một HTX, SĐT là duy nhất. Hộ chưa thuộc HTX nào duy nhất với nhau.
2. Đăng ký công khai (không đăng nhập) giữ luật cũ: từ chối khi HTX khác đang giữ SĐT đó, để người lạ không chiếm tên đăng nhập của hộ ở HTX khác.
3. Lời mời của quản lý dùng luật theo HTX: chỉ hộ cùng HTX đã có tài khoản mới chặn. Hộ chưa thuộc HTX nào không còn chặn luật theo HTX.

## 2. Câu hỏi còn mở, cần PO quyết

| # | Câu hỏi | Vì sao chưa tự quyết |
|---|---|---|
| 1 | **PO đã quyết, mục 4.2.** Tên đăng nhập Keycloak là SĐT và duy nhất toàn hệ thống. HTX thứ hai giữ được hộ trùng SĐT nhưng không cấp được tài khoản. Có đổi cách đặt tên đăng nhập không? | Đổi hợp đồng đăng nhập của mọi nông dân |
| 2 | **PO đã quyết, mục 4.1.** HTX một quản lý: ai duyệt yêu cầu tiền của chính quản lý đó? Hiện chỉ còn luật khẩn cấp. | Quy tắc nghiệp vụ tiền |
| 3 | HTX một quản lý: bản nháp tài liệu của quản lý chờ ai duyệt? | Nguyên tắc 4 không có ngoại lệ |
| 4 | Ai là chủ từng bước trong `core.step_owners`, ai là chủ từng metric? | Phân công con người |
| 5 | Lý do từ chối nghiệm thu chưa hiện cho người được giao. Có cần không? | Thay đổi trải nghiệm |
| 6 | Khi cờ tắt, đường mô hình nội bộ của chatbot vẫn đưa tệp chưa gắn nhãn trong `Resources/` và `Areas/` vào ngữ cảnh. Để các giai đoạn A → B → C xử lý, hay chặn ngay? | Chặn ngay làm đổi hành vi hiện tại khi cờ tắt |
| 7 | Tải tệp lên trùng tên với tệp `SECRET` bị ẩn làm lộ là tên đó tồn tại. | Cần quyết cách báo lỗi |
| 8 | Một bậc thang cấp phân loại ("member") dùng chung cho cán bộ, nông dân, kế toán. Có tách không? | Thay đổi mô hình quyền |
| 9 | Cảnh báo đổi tài khoản nhận tiền qua Telegram chưa có giới hạn tần suất theo từng nông dân. | Nhận xét của người duyệt trên PR #284 |
| 10 | Hạn mức tự duyệt khẩn cấp tính theo từng lần, chưa có tổng hay giới hạn tần suất. Có cần không? | Quy tắc nghiệp vụ tiền |
| 11 | Hạ cấp phân loại xuống Public (hoặc hạ từ Secret) có cần hai quản lý không? Hiện một quản lý không phải tác giả là đủ. | Nguyên tắc 4 áp dụng tới đâu cho việc gắn nhãn |
| 12 | **PO đã quyết, mục 4.3.** Giai đoạn B của RAG: thiết kế 4.6 ghi "chỉ danh mục", bản xây đọc thêm tệp phẳng có nhãn Public/Internal chưa nhận nuôi. Giữ hay theo thiết kế? | Đổi những gì trợ lý đọc được |
| 13 | Người gửi yêu cầu tiền chưa được báo kết quả (đã ghi / bị từ chối); nút "Duyệt" trên Telegram vẫn hiện khi bắt đăng nhập lại. Làm trước khi bật cờ? | Thay đổi trải nghiệm, chưa có UI |
| 14 | Dòng kiểm toán của dòng tiền ghi người gửi (theo D1). Có cần thêm mã yêu cầu vào dòng đó không? | Thay đổi nội dung nhật ký |
| 15 | Nhãn `real` của Vitality phụ thuộc `DXOS_DEPLOYMENT = production`; chưa kiểm trên máy demo đang chạy. | Cấu hình máy chủ của PO |
| 16 | `period_closed_on_time_rate` với K = 3 ngày (mục 8) chưa làm. | Chưa tới lượt, cần bộ đọc metric |
| 17 | Bộ kiểm xuất dữ liệu theo vai trò (WP07-03, `domain/export/tenant-export-bundle.ts`) có bộ tên mức riêng (`RESTRICTED`) và quy tắc riêng theo vai trò, không đi qua quy tắc cấp chung của WP07-02. Em cho nó vào danh sách ngoại lệ của test kiến trúc, có ghi lý do. Ai đưa nó về quy tắc chung, và trước mốc nào? | Hai quy tắc cấp có thể lệch nhau khi bộ xuất đọc tài liệu thật |

## 3. Trạng thái từng gói (sáng 2026-12-04)

"Xong" ở đây chỉ là: đã rà soát độc lập, kiểm thử trên Postgres thật đã chạy trong CI, và đã vào nhánh tích hợp. Chưa gói nào được nghiệm thu, chưa cờ nào bật, chưa có gì vào `main`.

| Gói | Nhánh / PR | Rà soát | Postgres thật (CI) | Ở đâu |
|---|---|---|---|---|
| WP22-03 Legal Hold (DB) | `feat/w4-wp22-legal-holds`, #285 | Chấp thuận | Xanh | `integrate/wave4` |
| WP16 SĐT hộ theo HTX | `feat/w4-wp16-household-phone-per-htx`, #286 | Chấp thuận sau 1 vòng sửa | Xanh | `integrate/wave4-candidate` |
| WP05 chủ bước và nghiệm thu việc | `feat/w4-wp05-step-owners-and-task-acceptance`, #287 | Chấp thuận sau 2 vòng sửa | Xanh sau khi sửa phần dựng dữ liệu thử | `integrate/wave4-candidate` |
| WP16 Metric Registry (chạy bóng) | `feat/w4-wp16-metric-registry-shadow`, #289 | Chấp thuận sau 3 vòng sửa | Xanh trên nhánh ứng viên | `integrate/wave4-candidate` |
| Nhãn tài liệu (issue #280, điều kiện của WP07-02) | `fix/w4-document-label-gaps`, #288 | Chấp thuận sau 3 vòng sửa | Xanh | `integrate/wave4-candidate` |
| WP05 tiền hai người | `feat/w4-wp05-two-person-money`, #290 | Chấp thuận sau 1 vòng sửa | Xanh (lần chạy đầu tiên của bộ kiểm thử) | `integrate/wave4-candidate` |
| WP07-02 vòng đời tài liệu | `feat/w4-wp07-doc-lifecycle`, #291 | Hai người rà soát độc lập; chấp thuận sau 2 vòng sửa lớn và 2 vòng nhỏ; phần gộp làn nhãn được rà soát riêng và chấp thuận | Hai lần đầu đỏ (6 rồi 2 test: dữ liệu thử, một lỗi thật về thứ tự lùi migration, một do gốc nhánh cũ); xanh trên nhánh ứng viên (37 bộ, 384 test) | `integrate/wave4-candidate` |
| WP04-03 Vitality trung thực (repo UI) | `fix/vitality-no-score-without-evidence`, PR #3 | Chấp thuận sau 3 vòng sửa; đã kiểm hiển thị 390/1280 px, sáng/tối | Không có thay đổi schema; cổng đầy đủ xanh 22/22 job trên nhánh ứng viên | Đã gộp vào `integrate/wave4-ui` (`9d3ce12f`) |

### Cổng CI

Nhánh ứng viên `integrate/wave4-candidate` @ `a4a2388b` gồm đủ bảy gói Core ở bảng trên. Lần chạy 47230426433 trên đúng commit này: Lint & Type Check, Unit Tests, Platform Unit Tests, Production Build và Database Integration Tests (Postgres thật: 37 bộ, 384 test) đều xanh; bước REUSE xanh; bước quét bí mật báo 5 kết quả (xem dưới). Các job smoke của stack: xem bình luận CI trên PR #291.

- PR vào `integrate/wave4` không tự chạy CI; mỗi lần chạy là chạy tay và luôn kèm sáu job smoke của stack. Vì các làn đụng nhau ở tệp dùng chung, các làn đã rà soát được gộp vào nhánh ứng viên `integrate/wave4-candidate`; `integrate/wave4` chỉ tiến lên nhánh đó khi cổng đầy đủ xanh. **Hiện `integrate/wave4` chưa được chuyển**; các PR #286–#291 vẫn mở.
- PR #285 đã được gộp thẳng trước khi có cách làm trên, lúc bốn job smoke chưa chạy xong (các job khác, gồm Postgres thật, đều xanh).
- **Job "REUSE & Secret Scan" đỏ trên mọi nhánh Wave 4, vì hai nguyên nhân nối tiếp nhau.**
  1. Bước đầu (REUSE) báo 8 biểu thức SPDX sai trong sáu tệp đã có sẵn trên `integrate/wave4` (ba tài liệu kế hoạch Wave 5/6, `sandbox.py`, `test_5s_and_benchmark.py`, `audit-5s-dryrun.py`): các tệp này nhắc dòng giấy phép trong văn xuôi hoặc trong chuỗi. Đã sửa trên nhánh ứng viên bằng cặp `REUSE-IgnoreStart`/`REUSE-IgnoreEnd` (quy ước sẵn có của repo), không đổi ký tự nào đang có. Vì bước này đỏ nên bước quét bí mật chưa từng chạy trong các lần chạy đã đọc; ghi chú trước đó của Tech Lead trên các PR chỉ nêu nguyên nhân thứ hai và đã được đính chính.
  2. Bước sau (gitleaks, quét lịch sử của mọi nhánh): chạy cùng phiên bản trên máy với danh sách bỏ qua của repo cho ra năm kết quả `generic-api-key`, đều ở commit `dba885e2`, chỉ có trên nhánh cũ `feat/w4-wp07-document-lifecycle` (khoá idempotency của test, không phải bí mật). Nhánh sạch là `feat/w4-wp07-doc-lifecycle`. **Cần chủ repo xoá nhánh cũ**; Tech Lead không tự xoá nhánh trên remote và không tự thêm vào `.gitleaksignore`.
- Làn vòng đời tài liệu tách ra từ commit đầu của làn nhãn nên thiếu bốn commit sửa sau đó; phải gộp làn nhãn vào rồi rà soát riêng phần gộp. Việc gộp làm lộ một lỗ thật (khi tắt cờ phân loại và bật cờ vòng đời, chứng chỉ đã nhận vào tài liệu Secret vẫn hiện tên trong truy xuất lô) và đã được vá. Bài học: làn xếp chồng phải cập nhật theo đầu làn dưới trước khi đưa đi rà soát.
- Một test chập chờn có sẵn trên `integrate/wave4` (`test_audit_5s_dryrun…`: mã băm bằng chứng chứa thời điểm chạy) đã được sửa gốc trên nhánh ứng viên.

### Chưa bắt đầu

Bộ ghi quan sát metric, job snapshot và ba bộ đọc metric còn thiếu; lần chạy song song một kỳ quyết toán (mục 11) và báo cáo cho PO; danh sách việc mồ côi, giao lại hàng loạt, bộ sinh việc thí điểm; `period_closed_on_time_rate` (K = 3 ngày); issue #208, #209; toàn bộ UI của WP05 (nút nộp/nghiệm thu, tab "Chờ tôi nghiệm thu", hộp giao lại gửi `task_id`), trạng thái "đang chờ duyệt" (202) của màn hình tiền, màn hình vòng đời tài liệu; phần còn lại của mục 3 (tìm thực thể, trạng thái rỗng); probe Release Acceptance với cờ nhãn tài liệu bật (issue #280 vẫn mở); ngoại lệ demo cho tiền; `para seed` phát hành mẫu tổng hợp (mục 13).

## 4. Quyết định của PO sáng 2026-12-04 (trả lời PR #292)

Ghi lại nguyên ý lời PO. Trạng thái "đã làm / chưa làm" bên dưới là của Tech Lead.

### 4.0. Quyết định tổng thể

- Chưa đóng Wave 3 ngay.
- Dev được tiếp tục triển khai Wave 4 **sau khi** nhánh cũ được xoá và cổng ứng viên chạy lại.
- Không thêm chuỗi test vào `.gitleaksignore`.
- Không bật `DXOS_DOC_LIFECYCLE` hoặc `DXOS_TWO_PERSON_MONEY` cho dữ liệu thật khi các mục chưa hoàn tất.
- `CI_DEV_FAST=1` phải tắt trước khi chạy cổng nghiệm thu chính thức. *(Đã tắt: biến được xoá lúc 07:30 ngày 2026-12-04.)*
- Chỉ được nâng `integrate/wave4` lên `integrate/wave4-candidate` sau khi Mini-app Smoke và Release Acceptance xanh trên đúng commit ứng viên.

### 4.1. HTX chỉ có một quản lý (trả lời câu hỏi 2)

Không cho quản lý tự duyệt giao dịch tiền thật theo mặc định.

- Yêu cầu `backup_user_id` hoặc người duyệt thay thế.
- Chưa có người thứ hai thì giao dịch ở trạng thái chờ.
- Tự duyệt chỉ có trong sandbox, demo hoặc chính sách khẩn cấp được bật rõ ràng.
- Mọi ngoại lệ phải ghi lý do, người bật cờ, thời gian và nhật ký kiểm toán.

So với bản xây (#290): giao dịch chờ khi chưa có người thứ hai, tự duyệt mặc định bị chặn, luật khẩn cấp có lý do, hạn mức và sự kiện kiểm toán riêng — **đã có**. **Chưa có:** người duyệt thay thế (`backup_user_id`); ngoại lệ sandbox/demo; ghi lại **ai bật cờ** khẩn cấp và lúc nào (cờ hiện là biến môi trường, không có người bật trong dữ liệu).

### 4.2. SĐT trong Keycloak vẫn duy nhất toàn hệ thống (trả lời câu hỏi 1)

Giữ SĐT duy nhất toàn hệ thống trong Wave 4. Khi một người tham gia nhiều HTX:

- Không tạo người dùng Keycloak mới.
- Liên kết người dùng hiện có với HTX mới bằng OTP và sự đồng ý của họ.
- Một tài khoản có thể có nhiều membership và vai trò theo từng `htx_code`.

Hai người khác nhau dùng chung một SĐT: hệ thống phải yêu cầu định danh hoặc SĐT khác. Không phá tính duy nhất toàn cục khi chưa có thiết kế chuyển đổi định danh đầy đủ.

So với bản xây (#286): ràng buộc hộ theo HTX và việc giữ tên đăng nhập duy nhất toàn cục — **đúng hướng**. **Chưa có:** luồng liên kết tài khoản sẵn có với HTX mới bằng OTP và đồng ý; xử lý trường hợp hai người chung một SĐT. Hiện HTX thứ hai giữ được hộ nhưng không cấp được tài khoản.

### 4.3. RAG giai đoạn B không đọc tệp phẳng trực tiếp (trả lời câu hỏi 12, bác phán quyết 1.6.10)

Thiết kế chính thức: RAG chỉ đọc tài liệu qua vòng đời tài liệu và chính sách.

- Chỉ đọc tài liệu đã quét, có phiên bản, phân loại, phạm vi và trạng thái phát hành hợp lệ.
- Tệp phẳng có nhãn chỉ được dùng qua một adapter tuân thủ cùng chính sách.
- Không cho RAG đọc trực tiếp tệp phẳng và bỏ qua ACL, phiên bản hoặc vòng đời.
- Chưa sửa kịp thì giữ giai đoạn B ở mức thử nghiệm hoặc tắt cờ.

So với bản xây (#291): giai đoạn B đang đọc danh mục **và** tệp phẳng có nhãn chưa nhận nuôi — **trái quyết định này, chưa sửa**. `DXOS_DOC_LIFECYCLE` đang tắt và giữ tắt cho tới khi sửa xong.

### 4.4. PO xác nhận 17 mục của quyết định 2026-12-04

| Mục | Quyết định PO |
|---|---|
| 1 | Đồng ý chạy lại toàn bộ cổng sau khi rebase lên `3ad1d252`. |
| 2 | Đồng ý đưa toàn bộ security spec và bài test "Sổ của HTX" vào CI. |
| 3 | Đồng ý sửa nhãn, khoảng chừa Dock và nút đóng Modal đạt 44 px. Tìm kiếm thực thể và trạng thái rỗng chuyển Wave 4. |
| 4 | Đồng ý vá ba lỗi mật khẩu, Keycloak và xoá bản nháp tiền khi đăng xuất. |
| 5 | Đồng ý OTP bắt buộc cho `platform_admin`, `manager`, `accountant`. Officer phải step-up khi xử lý PHI hoặc nghiệp vụ nhạy cảm. |
| 6 | Đồng ý schema `step_owners`, `needs_acceptance` và RACI cố định cho pilot. |
| 7 | Đồng ý kiểm soát hai người. Không cho `self_approved` đối với tiền thật, trừ sandbox hoặc chính sách khẩn cấp có audit riêng. |
| 8 | Đồng ý K = 3 ngày. Chưa đưa metric vào mục tiêu của AI khi chưa có baseline. |
| 9 | Đồng ý dùng `htx_profile_id` và phạm vi Metric Registry v1. Metric bắt buộc có source, owner, unit, period và method version. |
| 10 | Đồng ý chuyển unique SĐT thành `UNIQUE(htx_profile_id, phone)`. |
| 11 | Đồng ý dual-run ít nhất một kỳ quyết toán. Chưa đổi số hiển thị chính hoặc kích hoạt A10 trước khi PO duyệt đối soát. |
| 12 | Đồng ý mặc định tài liệu chưa gắn nhãn là Confidential, không đưa vào RAG. |
| 13 | Đồng ý `para seed` chỉ tạo dữ liệu tổng hợp, không có PII, ở trạng thái PUBLISHED/Internal. |
| 14 | Đồng ý loại bỏ toàn bộ điểm thưởng cài app. Không có dữ liệu phải hiển thị `no_data`. |
| 15 | Đồng ý khoá `hpdi-formula@1.0.0` và `hpdi-mini@1.0.0`, làm tròn một chữ số và giữ tổng H–P–D–I bằng 100. |
| 16 | Đồng ý RPO ≤ 24 giờ và RTO ≤ 2 giờ dưới dạng mục tiêu pilot, chưa gọi là SLA. |
| 17 | Đồng ý xây khung Legal Hold phía sau feature flag. Chưa bật trên dữ liệu thật khi chưa có thẩm định pháp lý. |

### 4.5. Việc phát sinh từ mục 4 (đều **chưa làm**, không đánh dấu hoàn tất)

1. Tiền: người duyệt thay thế (`backup_user_id`), ngoại lệ sandbox/demo, ghi người bật và thời điểm bật chính sách khẩn cấp (4.1).
2. Định danh: liên kết tài khoản Keycloak sẵn có với HTX mới bằng OTP và đồng ý; nhiều membership theo `htx_code`; xử lý hai người chung SĐT (4.2).
3. RAG: giai đoạn B chỉ đọc qua vòng đời tài liệu; tệp phẳng có nhãn đi qua adapter cùng chính sách (4.3).
4. `para seed` phát hành mẫu tổng hợp ở trạng thái PUBLISHED/Internal (mục 13).
5. Metric: không đưa vào mục tiêu của AI khi chưa có baseline (mục 8); không đổi số hiển thị chính, không kích hoạt A10 trước khi PO duyệt đối soát dual-run (mục 11).
6. Các mục ở "Chưa bắt đầu" (mục 3) giữ nguyên trạng thái mở.

Các câu hỏi 3–11 và 13–17 ở mục 2 chưa được trả lời trong quyết định này.

## 5. Đợt hai của Wave 4 (từ 08:00 ngày 2026-12-04)

Bảy làn việc cho phần "Chưa bắt đầu" ở mục 3 và các việc phát sinh ở 4.5. Mỗi làn một nhánh từ `integrate/wave4-candidate` `a4a2388b` (làn UI Workspace từ `integrate/wave4-ui`), mỗi làn qua một reviewer độc lập. **Chưa làn nào được gộp; chưa làn nào có kết quả Postgres thật hay kiểm tra bằng mắt.** Không mục nào dưới đây được coi là hoàn tất.

### 5.1. Phán quyết của Tech Lead trong đợt này (PO có thể đảo)

**Tiền hai người, ngoại lệ demo (4.1)**

1. Dấu hiệu "bản demo" là hai biến cùng lúc trên máy chủ web: `DXOS_DEMO_REALM=1` (chỉ lớp phủ `docker-compose.demo.yml` đặt) và `DXOS_DEMO_SELF_APPROVAL=1`, cộng `DXOS_TWO_PERSON_MONEY` đang bật. Dấu hiệu này là **lời khẳng định của người vận hành**, không chứng minh dữ liệu là tổng hợp; tài liệu ghi rõ như vậy.
2. Ngoại lệ demo và ngoại lệ khẩn cấp **loại trừ nhau**: khi `DXOS_EMERGENCY_SELF_APPROVAL` bật thì không có đường demo, nên hạn mức khẩn cấp không bị vòng qua.
3. Tự duyệt demo: chỉ quản lý, chỉ yêu cầu của chính mình, bắt buộc lý do từ 10 ký tự, sự kiện kiểm toán riêng `money.demo_self_approval`; các sự kiện thực thi mang `demo: true, data_status: 'synthetic'`.

**Việc mồ côi và giao lại hàng loạt (WP05-02)**

4. Hai route mới nằm sau công tắc riêng `DXOS_STAFF_TASK_HANDOVER` (mặc định tắt).
5. Giao lại hàng loạt: tối đa 200 việc mỗi lần gọi, câu trả lời có `remaining`, thời hạn giao dịch cố định 35 giây (thay cho mức trần 300 giây vượt mọi giới hạn HTTP).

**UI nghiệm thu việc và UI tiền chờ người thứ hai (WP05-02)**

6. Các màn hình này nằm trong `apps/web` của Core; mục 3 của PO (tìm thực thể, trạng thái rỗng) nằm ở repo UI.
7. Kế toán có trang `/accountant/tasks` và mục menu "Việc của tôi" (chỉ kế toán giữ các việc bước S7 cần nghiệm thu).
8. Trạng thái "đang chờ người thứ hai" sau khi tải lại trang được đọc từ máy chủ bằng `GET /api/agent/proposals/mine` rồi `GET /api/agent/proposals/[id]` (tối đa 20 yêu cầu), không đổi backend.

**Tài liệu (4.3, mục 13)**

9. Giai đoạn B và C chỉ đọc phiên bản đã công bố trong danh mục; phiên bản không còn sạch theo máy quét sau khi công bố thì trợ lý không đọc (thu hẹp, theo chữ "đã quét" của PO).
10. `para seed` công bố mẫu qua chính các route của người dùng với **hai phiên quản lý** (`DXOS_WEB_COOKIE`, `DXOS_WEB_COOKIE_2`); không có tác nhân hệ thống, không có đường tắt, không có migration. HTX một quản lý: mẫu dừng ở trạng thái đã gửi duyệt, lệnh vẫn thoát 0. "Tổng hợp" nhận ra bằng luật sẵn có (đường dẫn mẫu + sha256, `SEED_TEMPLATE_LEVEL`), không thêm cột.

**Metric (mục 8, 9, 11)**

11. `as_of` theo đúng thiết kế WP16-02: 00:00 giờ Việt Nam của ngày kế tiếp; mọi cửa sổ nửa mở `[from, to)`.
12. Chỉ số theo kỳ (`close_to_paid_hours`, `line_first_pass_rate`): lần chạy sau thấy nguồn đã đổi thì ghi dòng mới có `supersedes_id`; cùng khoá mà khác số không giải thích được thì **không ghi**, báo trong `changed` (sự cố công thức, không tự sửa).
13. `period_closed_on_time_rate` (K = 3): chỉ ghi khi đã qua hạn của kỳ cuối trong cửa sổ, đọc tại đúng mốc hạn; đúng hạn nghĩa là chốt **trước** 00:00 của ngày thứ tư. Chỉ số tức thời đọc trễ quá 24 giờ thì không ghi (`too_late`).
14. Job snapshot hằng ngày chạy từ scheduler của agent Python qua `POST /api/internal/agent/metrics/snapshots`, như thiết kế. **Khác thiết kế, có chủ ý:** không gắn bộ ghi vào `CloseSettlementPeriodUseCase` và `payLine`; job hằng ngày lo phần đó, để không đường tiền nào thay đổi.
15. Báo cáo đối soát có thêm dòng `ai.proposal_approval_rate` so với số gộp của HPDI, kèm `as_of`, thời điểm đọc và cờ chất lượng của từng dòng.

**Repo UI (mục 3 của PO)**

16. Tìm thành viên/lô trong Spotlight nằm sau công tắc `DXOS_WORKSPACE_ENTITY_SEARCH` (mặc định tắt) và chỉ bật cho HTX có gói tea-core (route tìm kiếm trả rỗng khi thiếu gói, nếu không sẽ thành "Không tìm thấy" sai). Câu "Chưa có việc cần xử lý" không cần công tắc: không thêm request, không thêm dữ liệu, và chỉ hiện khi mọi nguồn đều đã trả lời và đều bằng 0.
17. Dòng kết quả thành viên hiện SĐT đúng như route tìm kiếm trả về (cùng vai trò đã thấy SĐT trong danh sách thành viên).

### 5.2. Câu hỏi mới cần PO quyết

18. Giai đoạn A khi công tắc vòng đời bật vẫn đọc trực tiếp tệp phẳng đã gắn nhãn (đề bài của Tech Lead: "giai đoạn A giữ hành vi hôm nay"). Giữ, hay A cũng phải đi qua danh mục?
19. Sau khi sửa, giai đoạn B và C đọc giống nhau. Giữ C, hay bỏ?
20. Chuyển B về A không bao giờ bị từ chối và không cần người thứ hai. Có cần hai người không?
21. Công cụ `documents` của route MCP (labs, mã cũ) trả tiêu đề trong danh mục, gồm cả tiêu đề tài liệu Mật/Tuyệt mật của quản lý, cho một AI client bên ngoài. Chặn tiêu đề theo mức, hay tắt công cụ?
22. Có cần cột `data_status` trên tài liệu để phân biệt mẫu tổng hợp, thay cho luật đường dẫn + sha256?
23. `para seed` ở HTX một quản lý dừng ở "đã gửi duyệt". Có cần người duyệt thay thế cho riêng việc gieo mẫu?
24. Nâng một tài liệu đang công bố lên Tuyệt mật: máy chủ nhận và tài liệu vẫn ở trạng thái công bố (các route đọc vẫn chặn theo mức). Có buộc thu hồi trước không?
25. Kết quả tìm kiếm của quản lý mở danh sách thành viên chứ không mở đúng thành viên (chưa có trang chi tiết hộ cho quản lý; tương tự trang chi tiết lô cho cán bộ). Có xây hai trang này không? Thành viên là dữ liệu lõi nhưng route tìm kiếm chỉ chạy khi có tea-core: có mở tìm thành viên cho HTX ngành khác không?
26. Đúng hạn chốt kỳ: "trong 3 ngày" hiểu là chốt trước 00:00 ngày thứ tư (phán quyết 13). Đúng ý PO chưa?
27. Việc theo sau của UI nghiệm thu, cần đổi backend, chưa xây: tên người nghiệm thu trên việc đang chờ, lý do trả lại gần nhất, `subject_ids` trên danh sách yêu cầu của tôi.
28. `backup_user_id`, liên kết tài khoản bằng OTP và đồng ý, ghi người bật cờ khẩn cấp (4.5 mục 1–2): đã quyết nhưng chưa nằm trong danh sách việc được giao. Xếp vào đợt nào?

### 5.3. Phán quyết thêm sau các vòng review (sau 08:35, PO có thể đảo)

**Tài liệu và `para seed`**

29. `para seed` bỏ qua hẳn các mẫu thuộc vùng Archives. Lý do: máy chủ tạo tài liệu vùng Archives ở trạng thái đã lưu trữ và từ chối công bố (`409 DOCUMENT_ARCHIVED`), nên không có đường nào đưa chúng về "đã công bố / Nội bộ" mà không nới rào. **Khác mục 13 của PO** ở đúng điểm này: các mẫu Archives vẫn là tệp phẳng (xem câu hỏi 42).
30. Mẫu đã có trong danh mục mà mức không phải Nội bộ: seed từ chối trước mọi lệnh ghi. Mẫu đã công bố mà sau đó có người đổi mức: seed không làm gì và in một dòng nêu mức hiện tại.
31. UI vòng đời tài liệu chỉ được gộp **sau hoặc cùng** làn giai đoạn B. Câu mô tả giai đoạn B trên màn hình ("chỉ đọc danh mục, không đọc tệp phẳng") chỉ đúng khi làn đó đã vào.
32. Hộp thoại "Đóng dự án" phải nói đúng điều máy chủ làm: mọi tài liệu của dự án đều bị lưu trữ, kể cả tài liệu chọn "Yêu cầu hủy" (lựa chọn này chỉ ghi thêm một sự kiện kiểm toán). Sau khi lưu trữ, cán bộ không còn thấy, trợ lý và trang chứng nhận không còn đọc. Tech Lead đã đọc `closeSpace` để xác nhận (xem câu hỏi 43).
33. Kiểm tra dung lượng và loại tệp phía trình duyệt ở UI vòng đời: **dừng, chưa làm**. Hai hằng số nằm trong module máy chủ có dùng `crypto` của Node; việc chuyển chúng sang module dùng chung đã bị lớp kiểm soát quyền của phiên làm việc từ chối, Tech Lead không làm thay và không tìm đường vòng. Trong lúc chờ PO (câu hỏi 41), màn hình nói thật khi kho từ chối tệp và không nêu con số nào nó không đọc được từ máy chủ.

**Việc và tiền**

34. Giao lại hàng loạt: `remaining` là số việc còn giao được nhưng chưa được thử trong lượt này, đếm tại lúc liệt kê.
35. UI tiền hai người: màn hình nhận trạng thái công tắc từ máy chủ (`twoPersonMoney`). Công tắc tắt thì không có request nào tới `/api/agent/proposals/*`, đúng như trước khi có tính năng. Sau mỗi câu trả lời 202, màn hình đọc lại danh sách yêu cầu của tôi.

**Repo UI**

36. Câu "Không thấy ứng dụng hoặc thao tác phù hợp." chuyển vào vùng trạng thái cho mọi vai trò (sửa trợ năng). Đây là khác biệt có chủ ý so với trước.
37. Layout của nông dân không tra hộ khi thiếu mã người dùng. Việc này đóng một lỗ rò có từ trước: tra với khoá rỗng có thể khớp một hộ bất kỳ. Trạng thái nhật ký và chẩn đoán chỉ hiện khi HTX có gói tea-core.
38. `DXOS_WORKSPACE_ENTITY_SEARCH` trong compose được nội suy (`${DXOS_WORKSPACE_ENTITY_SEARCH:-}`) như `DXOS_LABS`. Nguồn giá trị, đã thử bằng một dự án compose giả (Docker Compose v5.6.1, lệnh `docker compose -f docker/docker-compose.yml config` chạy từ gốc repo): stack dev đọc biến môi trường của shell hoặc tệp `docker/.env`, **không** đọc `.env` ở gốc repo; stack release và demo đọc `docker/.env.local` vì lệnh chạy truyền tệp này bằng `--env-file`. Chỉ dẫn đầu tiên của Tech Lead cho làn này (đặt dòng mẫu ở `.env.example` gốc) là sai và đã được rút lại.

**Release Acceptance**

39. Probe step-up đỏ ở lần chạy đầu là do hũ cookie của chính probe (một request gửi trước khi giả phiên cũ trả lời muộn và ghi lại cookie thật), không phải do máy chủ. Sửa ở probe, không đổi mã sản phẩm, không nới assertion. Reviewer độc lập đọc `requireRecentAuth` và mã next-auth, không tìm thấy đường nào để phiên cũ hơn 15 phút nhận 200. **Chưa chứng minh được** rằng lần 200 trên CI đúng là do race này (lần chạy đó không có trace); một lần chạy xanh sau khi sửa không chứng minh race đã hết.
40. Probe #280 (cờ nhãn tài liệu) chạy sau probe step-up; mỗi bước chỉ bật cờ của mình. Phép đếm kiểm toán lấy mốc trước khi chạy spec để chạy lại trên cùng stack vẫn đúng.

### 5.4. Câu hỏi thêm cần PO quyết

41. Kiểm tra dung lượng/loại tệp trước khi tải lên ở UI vòng đời (phán quyết 33). Hai cách: (a) cho phép tách hai hằng số ra một module dùng chung không phụ thuộc Node; (b) máy chủ nhận dung lượng tệp ngay lúc tạo bản nháp và từ chối sớm. Tech Lead nghiêng về (b): rào nằm ở máy chủ, trình duyệt không cần biết con số. Hiện nay tệp quá 50 MB để lại một bản nháp rỗng trong lịch sử.
42. Các mẫu Archives của `para seed` vẫn là tệp phẳng (phán quyết 29). Chấp nhận, hay bỏ các mẫu này khỏi bộ gieo, hay cho phép công bố trong vùng Archives?
43. Đóng dự án lưu trữ cả tài liệu đang công bố, kể cả khi chọn "Yêu cầu hủy". Một SOP đang dùng sẽ biến mất với mọi cán bộ. Đúng ý PO, hay tài liệu đang công bố phải được hỏi riêng (giữ / chuyển sang Areas) trước khi đóng?
44. Chưa có route xoá hay lưu trữ **một** tài liệu. Hệ quả: tài liệu rỗng do tạo lỗi nằm lại; bản nháp mà `para seed` từ chối vì sai mã băm nằm lại cho tới khi một quản lý khác trả lại. Có cần route này trong Wave 4 không?
45. Ở giai đoạn B/C trợ lý mới đọc `.md` và `.txt` trong danh mục; PDF đã quản lý chưa được đọc (theo tài liệu của làn giai đoạn B, reviewer đã đối chiếu mã). Màn hình sẽ nói rõ điều này. Có cần đọc PDF trước khi cho HTX chuyển sang B không?

Việc nhỏ đã thấy, chưa làm: `docs/api-contract.md` dòng 119 nói công tắc vòng đời được kiểm sau khi đăng nhập, mã kiểm trước; cần sửa câu trong tài liệu khi làn tài liệu vào nhánh tích hợp. Thêm một lỗi tài liệu có từ trước, ở cả repo Core và repo UI: `docs/dev-setup.md` nói `DXOS_LABS` đặt "trong `.env`, mẫu ở `.env.example`" (tệp ở gốc), trong khi compose của stack dev chỉ đọc shell hoặc `docker/.env` (cùng phép thử ở phán quyết 38). Chưa sửa; cần một PR tài liệu riêng.

### 5.5. Phán quyết thêm sau các vòng của làn chỉ số và lần chạy Postgres thật (sau 09:10, PO có thể đảo)

**Sổ chỉ số (WP16-03)**

46. Bộ ghi quan sát chờ khoá tối đa 5 giây cho mỗi chỉ số (`SET LOCAL lock_timeout = '5s'`). Hết hạn là sự cố của riêng chỉ số đó trong lượt đó: nó nằm trong `changed` với `reason: busy`, các chỉ số khác vẫn được ghi, lượt chạy sau ghi lại. Hình dạng lỗi mà Prisma trả cho SQLSTATE 55P03 lúc viết mã là suy đoán (P2010 kèm `meta.code`, hoặc khớp theo câu chữ). **Đã kiểm trên Postgres thật** (CI 47250417564, job 144764951517): bước test "busy" qua và log có dòng "Metric figure busy: lock wait timed out, not written" cho `settlement.period_total_vnd`. Log không cho biết nhánh nào trong hai nhánh nhận dạng đã khớp.
47. Một lượt chạy đã đọc nguồn trước khi lượt khác ghi dòng mới hơn thì không ghi gì lên trên dòng đó; số của nó tính vào `existing`, không phải `changed`.
48. Trong dual run, tỷ lệ duyệt của AI mang `comparison: different_window`: số v1 (28 ngày đến hết kỳ) đặt cạnh số HPDI (30 ngày đến lúc đọc báo cáo). Chênh lệch đo cả định nghĩa lẫn thời điểm, không phải lỗi. Số HPDI và số của A10 không đổi (đúng mục 11 của PO).
49. Số của kỳ còn dòng chưa trả mang `quality.provisional`. Tỷ lệ qua lần đầu cũng là tạm tính khi điều kiện (c) còn mở, tức chưa có kỳ nào sau nó của HTX được chốt.
50. `DXOS_AGENT_METRIC_DATA_STATUS` là một giá trị cho cả môi trường của agent, nên áp cho mọi HTX mà agent đó phục vụ. Để trống thì công việc hằng ngày không gửi yêu cầu nào; giá trị sai thì cảnh báo một lần mỗi ngày (giờ VN). Xem câu hỏi 53.

**Kiểm thử**

51. Làn probe #280 đổi workflow Release Acceptance nên test ratchet `test_workflow_writes_the_manifest_in_the_acceptance_job_only` được cập nhật trên chính làn đó, liệt kê đúng ba bước mới. Đây là cập nhật danh sách bước, không nới điều kiện.
52. Lần chạy Postgres thật đầu tiên của các làn đợt hai (CI 47246374708 và 47248841816) đỏ ở bốn test. Cả bốn là lỗi của chính test, đã sửa ở fixture, không đổi mã sản phẩm, không bỏ hay nới assertion:
    - việc và tiền (2 test): tên người nhận được tính trước khi hàm tạo việc tăng bộ đếm dùng chung, nên phép so đọc bộ đếm đã tăng;
    - sổ chỉ số (1 test): truy vấn đọc lại của test không lấy cột mẫu số;
    - sổ chỉ số (1 test): hai lệnh ghi song song cùng bật cờ; cái xong sau để cờ ở trạng thái bật cho các test phía sau. Nguyên nhân này suy ra từ mã, chưa tái hiện bằng chạy lại.

    Hai bộ test này đã được duyệt khi chưa từng chạy trên Postgres (máy của người viết và reviewer không có DB). Từ nay một làn có test Postgres chỉ được coi là qua review sau một lần chạy CI có bước Database Integration xanh trên đúng commit của làn.

### 5.6. Câu hỏi thêm cần PO quyết

53. Nhãn dữ liệu của công việc ghi chỉ số hằng ngày là một giá trị cho mọi HTX trên cùng một máy chủ (phán quyết 50). Một máy chủ vừa có HTX thật vừa có HTX demo sẽ ghi cùng một nhãn cho cả hai. Chấp nhận trong giai đoạn chạy bóng, hay cần nhãn theo từng HTX trước khi PO xem đối chiếu?

### 5.7. Ứng viên thứ hai của Wave 4 (09:27)

54. Commit ứng viên mới là `1309a864`: ứng viên cũ `a4a2388b` cộng sáu làn của đợt hai (PR #293 việc mồ côi, giao lại hàng loạt, ngoại lệ demo; #294 giai đoạn B và `para seed`; #295 UI nghiệm thu việc và tiền hai người; #296 UI vòng đời tài liệu; #297 probe #280; #298 sổ chỉ số). Đây chính là đầu nhánh `ci/w4b-all-lanes`, trước đó chỉ dùng để chạy CI. Tech Lead lấy nó làm ứng viên vì cổng phải xanh **trên đúng commit ứng viên**: dựng lại một commit khác với cùng nội dung sẽ phải chạy lại toàn bộ cổng. Cái giá: lịch sử có các commit gộp mang tên nhánh CI và một commit `chore(ci-branch)` sửa test ratchet mà làn probe sau đó cũng sửa (nội dung cuối là hợp của hai làn, đã đối chiếu). `integrate/wave4-candidate` đã được nâng lên `1309a864` (fast-forward); `integrate/wave4` vẫn ở `a4a2388b` cho tới khi CI Quality Gate (47250417564) và Release Acceptance (47251405806) xanh trên commit này.
55. Góp ý nhỏ của reviewer, ghi lại, chưa làm (không chặn ứng viên):
    - việc và tiền: thêm việc `stays` vào danh sách id của test giao lại thứ nhất, để test đó cũng chứng minh rào "việc của người khác"; test thứ hai đã chứng minh rào này;
    - sổ chỉ số M1: khi hai lượt ghi chạy cùng lúc và nguồn đổi giữa hai lần đọc, số mới hơn của lượt chậm bị bỏ và tính là `existing` cho tới lượt chạy sau (tự lành; chỉ là số chạy bóng). Cách sửa gợi ý: lấy thời điểm đọc của từng chỉ số làm mốc thay thế;
    - sổ chỉ số M3: mục "busy" nên nằm trong `not_stored` thay vì `changed`.

### 5.8. Kết quả cổng của ứng viên thứ hai (10:01)

56. Điều kiện của PO đã đủ trên đúng commit `1309a864`, nên `integrate/wave4` được nâng `a4a2388b → 1309a864` (fast-forward, không force). PR #293–#298 hiện MERGED; mỗi PR có một bình luận bằng chứng.
    - CI Quality Gate, lần 47250417564, lần chạy 1: 22/22 job xanh. Mini-app Smoke (job 144764951527) in "apps smoke: all checks passed" sau 36 phút. Database Integration (job 144764951517): 37 bộ, 404 test.
    - Release Acceptance, lần 47251405806, lần chạy 2 (job 144775008435): "all probes passed"; probe trình duyệt 9, 7, 4, 15; probe step-up 6; probe nhãn tài liệu 7, phép đếm kiểm toán 4|4|2.
    - Lần chạy 1 của Release Acceptance đỏ vì lỗi chập chờn #254 ở bước `kcadm` có từ trước đợt này; hai probe step-up và nhãn tài liệu không chạy trong lần đó. Chỉ job hỏng được chạy lại, trên cùng commit và cùng image. Dữ kiện mới đã ghi lên #254: mật khẩu qua ống dẫn tới nơi một phần (18/48 ký tự, lần trước 7/48) rồi dừng.
    - Repo UI: PR #4 (tìm kiếm thực thể, trạng thái "Chưa có việc cần xử lý") vào `integrate/wave4-ui` sau khi CI xanh 22/22 trên `b067b150`; commit gộp `b354f65a`.
57. Những việc **chưa xong**, không đánh dấu hoàn tất:
    - chưa bật công tắc nào; `DXOS_DOC_LIFECYCLE` và `DXOS_TWO_PERSON_MONEY` vẫn tắt với dữ liệu thật;
    - **chạy bóng một kỳ quyết toán (WP16-03) chưa bắt đầu**: mã đã vào nhánh tích hợp, nhưng chưa stack nào bật `DXOS_METRIC_SHADOW` với dữ liệu của một kỳ; cần PO chọn stack và nhãn dữ liệu (câu hỏi 53);
    - chưa có kiểm tra hiển thị cho ba làn UI (390 px và 1280 px, sáng/tối);
    - kiểm tra dung lượng/loại tệp ở trình duyệt vẫn dừng (câu hỏi 41);
    - issue #280 còn mở: probe mới chỉ là một trong các điểm của nó, và probe chưa có trên `main`;
    - giới hạn 45 phút của Mini-app Smoke (job cần 36–42 phút) và lỗi #254 chưa được sửa;
    - chưa có gì được duyệt để vào `main` hay production.

### 5.9. Ứng viên thứ ba của Wave 4 (11:02)

58. Sau khi PO nhận báo cáo của ứng viên thứ hai, Tech Lead cho làm các việc nhỏ đã ghi ở phán quyết 55 và 57, gộp vào một ứng viên:
    - **Giới hạn thời gian của CI** (PR #299; repo UI: PR #5): Platform Smoke 45 → 60 phút, Browser Smoke (Store & Apps) 40 → 60, Mini-app Smoke 45 → 60. Thời gian đo ngày 2026-12-04 lần lượt là 36, 29–38 và 35–42 phút; hai job sau đã từng bị huỷ ở giới hạn khi mọi bước test đã qua. Không bước test, assertion hay điều kiện nào đổi; một job treo vẫn bị huỷ, muộn hơn 15–20 phút.
    - **Việc và tiền** (PR #300, chỉ test): test giao lại hàng loạt thứ nhất đưa cả việc của người khác vào danh sách id và khẳng định nó không bị chuyển, không có sự kiện.
    - **Sổ chỉ số M1** (PR #301): mốc thay thế của một chỉ số theo kỳ là đồng hồ ngay trước lần đọc chỉ số đó, không còn là lúc lượt chạy bắt đầu. Khe còn lại (giữa lúc lấy mốc và lúc đọc, cỡ mili giây) được chấp nhận và ghi trong chú thích mã.
    - **Sổ chỉ số M3** (PR #301): chỉ số "busy" nằm trong `not_stored` với lý do `busy`; `changed` chỉ còn chênh lệch băm thật và bỏ trường `reason`. **Đây là thay đổi hình dạng câu trả lời của hai route chạy bóng**; nơi đọc duy nhất là công việc hằng ngày của agent, đổi cùng commit. Cái giá nếu sai: một công cụ ngoài kho mã đang đọc `changed[].reason` sẽ không còn thấy "busy"; Tech Lead không biết công cụ nào như vậy, và route mới vào nhánh tích hợp sáng nay.
59. Reviewer gốc của sổ chỉ số duyệt mã của M1 và M3 và bắt được một assertion sai trong test Postgres trước khi CI chạy (bước "busy" so `not_stored` với một mục, trong khi lượt chạy đó còn hai mục `too_late`). Đã sửa thành danh sách đủ ba mục, không dùng bộ lọc. Bản sửa này (`b612ba08`), dòng tài liệu `2dbcf5a5` và thay đổi test của việc và tiền (`7c3341b6`) do Tech Lead đọc, chưa qua reviewer lần nữa.
60. Commit ứng viên thứ ba là `c00f98df` = `1309a864` cộng ba nhánh trên (ba commit gộp, không xung đột). `integrate/wave4-candidate` đã ở `c00f98df`; CI Quality Gate 47263392845 và Release Acceptance 47263398193 đang chạy trên commit này. `integrate/wave4` vẫn ở `1309a864` cho tới khi cả hai xanh.

### 5.10. Kết quả cổng của ứng viên thứ ba (12:10)

61. **Cổng đã qua trên đúng commit `c00f98df`.**
    - CI Quality Gate 47263392845: 22/22 job xanh, 21 job ở lượt 1 và Sector Acceptance ở lượt 2. Mini-app Smoke (job 144808625739) 32 phút; Database Integration Tests (job 144808625551) 37 bộ, 404 test, không lỗi.
    - Release Acceptance 47263398193, lượt 2 (job 144816365003): "all probes passed"; probe trình duyệt 9, 7, 4, 15; probe step-up tiền 6; probe nhãn tài liệu 7, đếm audit 4|4|2.
    - Các lượt đỏ trên đường đi, đều đã ghi trong bình luận ở PR #299, #300, #301:
        - Sector Acceptance lượt 1 (job 144808625760) bị huỷ ở giới hạn 25 phút khi còn đang cài trình duyệt, chưa test nào chạy. Chỉ job này được chạy lại trên cùng commit và xanh sau 16 phút.
        - Release Acceptance lượt 1 đỏ vì lỗi #254 (lần thứ tư, đã ghi vào issue). Chỉ job đỏ được chạy lại, cùng commit và cùng image.
    - Đã làm: `integrate/wave4` tiến thẳng từ `1309a864` lên `c00f98df` (push thường, không force); nhánh tạm `ci/w4-third-candidate` đã xoá; `integrate/wave5` được tạo từ đúng commit này.
62. **Lỗi #254** có một bản sửa thử trên nhánh `ci/w4-release-first-admin-login` (`f135bf9c`). Nó **không** nằm trong ứng viên thứ ba và **chưa được chứng minh**; Tech Lead cho nó đi cùng ứng viên đầu tiên của Wave 5 để đo trên Release Acceptance thật. Cái giá nếu sai: thêm một lượt đỏ ở bước đó, chạy lại như hiện nay.
63. **Repo UI:** PR #5 (giới hạn thời gian smoke) đã gộp vào `integrate/wave4-ui` (`8dfe5661`). Lượt CI sau khi gộp (47267223846) **đỏ ở Browser Smoke (Store & Apps)**: test `custom-books.spec.ts:64`, dòng 247, thấy ô ứng dụng `/manager/apps/custom-books` mang `aria-current` thay vì trang sổ `/manager/apps/custom-books/b/<id>` trong 5 giây. Cùng cây mã đó (tree `b68966ed`) đã xanh ở nhánh ứng viên `a2683402` 37 phút trước, nên đây là lỗi lúc có lúc không; **nguyên nhân chưa tìm ra** (test chờ chưa đủ, hay launcher chậm đánh dấu trang hiện tại). Tech Lead chỉ cho chạy lại job đỏ và ghi lại ở đây; không sửa test, không nới assertion. Việc tìm nguyên nhân còn mở.
64. **Những việc của Wave 4 vẫn chưa xong, không đánh dấu hoàn tất** (giữ nguyên phán quyết 57): chạy bóng một kỳ quyết toán (câu hỏi 53); kiểm tra hình ảnh ba làn UI ở 390 px và 1280 px, sáng và tối; kiểm tra kích thước và loại tệp trên trình duyệt (câu hỏi 41); các câu hỏi 18–28, 42–45; không công tắc nào được bật; chưa có gì được duyệt vào `main` hay production.
