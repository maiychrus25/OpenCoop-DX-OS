# Rules & Limits — OpenTea DX-OS

> Tài liệu này định nghĩa tất cả **ràng buộc cứng** của hệ thống **OpenTea DX-OS** (tuân thủ kiến trúc DX-OS Open-Core & lộ trình [product-roadmap.md](./product-roadmap.md)).
> Agent và developer PHẢI đọc file này trước khi implement bất kỳ feature nào.
> Mọi vi phạm đều cần justification rõ ràng và approval từ team lead / PO.

---

## 1. Invariants (Không được vi phạm dưới bất kỳ hoàn cảnh nào)

### 1.1 AI Principle Invariant
```
Chế độ thường:
- AI được đề xuất hành động nằm trong danh mục hành động (action catalogue).
- AI KHÔNG bao giờ tự thực thi.
- Mọi đề xuất kèm lý do và nguồn; người duyệt chịu trách nhiệm quyết định.

Chế độ tự vận hành (tuỳ chọn, mặc định tắt, do manager bật và chịu trách nhiệm):
- AI tự thực thi hành động trong danh mục trong các ngưỡng và 5 giới hạn cứng H1–H5 của đặc tả §11.
- **Rào chắn Poka-yoke định hướng chiến lược ([ADR 0005](./adr/0005-multi-tenant-tea-value-chain-dxos.md)):** Các quyết định **An toàn thực phẩm** (`harvest.approve`, nghiệm thu cách ly PHI) và **Tài chính/Giá cả** (thanh toán xã viên, khuyến mãi) thuộc phạm vi bắt buộc có người duyệt ký cuối cùng khi triển khai thực tế tại HTX.

Giữ nguyên cho chatbot, bản tin, hỏi đáp và nhận diện bệnh:
- Chatbot, bản tin và hỏi đáp CHỈ tổng hợp và trình bày sự thật có trích dẫn nguồn.
- Mọi số liệu phải kèm citation: (Nguồn: USDA, ngày DD/MM/YYYY).
- FastAPI /predict KHÔNG trả về treatment recommendation — chỉ disease_name + confidence.
```

**Enforcement trong code:**
- Ollama system prompt PHẢI chứa quy tắc chỉ tổng hợp sự thật có trích dẫn nguồn (xem ARCHITECTURE-SPINE §7.4)
- Response từ `/api/chatbot` và `/api/bulletin` PHẢI chứa `sources` array
- Chatbot `market` và `technical` không có ngữ cảnh thì KHÔNG gọi mô hình (`market`: không có khối dữ liệu thị trường hay tỷ giá; `technical`: không đoạn tài liệu nào được truy xuất, ghi chú về tệp không đọc được không tính): trả câu cố định, `sources: []`, và lưu như một câu trả lời thường. `market`: "Tôi không có dữ liệu cập nhật cho câu hỏi này."; `technical`: "Tài liệu kỹ thuật hiện tại không đề cập đến vấn đề này." Truy xuất lỗi (ném ngoại lệ) không phải "không có dữ liệu": trả lỗi "Chưa đọc được dữ liệu, vui lòng thử lại sau." và cũng không gọi mô hình. Dòng `done` không bao giờ mang nguồn bịa (không còn nhãn "Dữ liệu hệ thống"): chỉ nguồn thật hoặc `[]`. Chế độ `cooperative` giữ nguyên.
  - Giới hạn đã biết: phiên không gắn với hợp tác xã nhận câu "Chưa đọc được dữ liệu, vui lòng thử lại sau." (trợ lý `technical` cần một HTX) như một lỗi tạm thời, dù điều kiện là vĩnh viễn. Với trợ lý kỹ thuật, tệp PDF không đọc được không còn được báo riêng cho người dùng: câu trả lời là câu `technical` cố định.
- FastAPI `/predict` KHÔNG trả về treatment recommendation — chỉ `disease_name` + `confidence`
- Mọi đề xuất hành động đi qua danh mục hành động và bước duyệt trong `apps/web`, được ghi vào `audit.events` (xem [ADR 0003](./adr/0003-agentic-layer.md) và đặc tả `docs/specs/2026-11-23-agentic-layer-design.md`)

### 1.2 MNM (Mã Nguồn Mở) Invariant
```
100% thành phần phải có license MNM-compatible.
Không có phụ thuộc bắt buộc nào vào dịch vụ trả phí. Provider trả phí là tuỳ chọn, mặc định tắt, bật theo từng HTX. Dựng và chạy thử từ mã nguồn không cần khoá nào.
KHÔNG bundle binary proprietary vào source code.
KHÔNG hardcode credentials vào bất kỳ file nào được commit.
```

**Verified MNM stack:** Xem PRD §8 License Compliance Matrix và [ADR 0004](./adr/0004-external-llm-providers.md).

> **Công tắc `DXOS_EXTERNAL_LLM`:** một công tắc chung cho mọi đường gửi dữ liệu tới LLM bên ngoài, mặc định tắt, chỉ giá trị đúng `true` mới bật. Khi tắt, khoá (`GROQ_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`) không làm gì: chatbot web dùng Ollama nội bộ qua gateway, agent không dựng provider ngoài, workflow bản tin gọi Ollama. Chatbot chỉ dùng Groq khi có `GROQ_API_KEY` và công tắc bật; việc đưa chatbot về chung lớp provider và chính sách dữ liệu trong đặc tả §3, §8.3 vẫn còn lại. Công tắc chưa bao trùm vòng lặp dựng mini-app (`./dxos builder`).

### 1.3 Security Invariant
```
KHÔNG direct browser → Ollama/FastAPI/MinIO calls.
KHÔNG expose PostgreSQL port ra ngoài Docker network.
KHÔNG store sensitive data (passwords, keys) trong code.
KHÔNG trust client-side role claims — luôn verify từ Keycloak token server-side.
```

---

## 2. Giới Hạn Kỹ Thuật (Hard Limits)

### 2.1 File & Upload Limits

| Loại file | Giới hạn | Enforcement |
|-----------|---------|-------------|
| Disease diagnosis image | Max 5MB | `/api/diagnosis` route — reject với 400 nếu vượt |
| P.A.R.A document (PDF) | Max 10MB | MinIO pre-signed URL config |
| Journal entry photo | Max 3MB per photo, max 5 photos | Route validation |
| Lot QR image | Auto-generated, no limit | server-side |
| n8n workflow JSON export | No limit | version control |

### 2.2 API Rate Limits (per client)

| Endpoint | Giới hạn | Ghi chú |
|----------|---------|---------|
| `POST /api/chatbot` | 20 requests/minute | Ollama sequential queue |
| `POST /api/diagnosis` | 10 requests/minute | FastAPI + image processing |
| `POST /api/tts` | 20 requests/minute per user | Piper TTS; **áp dụng thật từ GĐ4** (mục 3.34) |
| `POST /api/journal/batch-approve` | 5 requests/minute | DB transaction heavy |
| `GET /api/notifications/stream` | 1 SSE connection per user | Browser limit |

> **MVP note:** Rate limiting deferred to post-30/8. For demo environment these limits are unenforced but documented for production.

### 2.3 AI Response Limits

| Model | Max context | Max output | Timeout |
|-------|-------------|-----------|---------|
| Phi-3 Mini 3.8B (local dev) | 4096 tokens | 2048 tokens | 30s |
| Mistral 7B Q4_K_M (server) | 8192 tokens | 4096 tokens | 60s |

**Graceful degradation:** Nếu Ollama timeout → trả về raw market data từ PostgreSQL, không có AI synthesis. Frontend hiển thị banner "AI đang xử lý, dữ liệu thô bên dưới."

### 2.4 Map & Geo Limits

| Metric | Limit | Lý do |
|--------|-------|-------|
| Polygon points per parcel | Max 500 points | Leaflet.draw + Turf.js performance |
| Parcels rendered on map simultaneously | Max 500 | Browser memory |
| Nominatim geocoding rate | 1 req/second | ODbL usage policy |
| Min parcel area | 0.01 ha (100 m²) | Domain validation |
| Max parcel area | 50 ha | Single HTX parcel — sanity check |

### 2.5 Database Limits

| Resource | Limit | Notes |
|----------|-------|-------|
| Journal entries per parcel per cycle | 365 (1/day) | Index on `entry_date` |
| Activities per journal entry | Max 10 | UI constraint |
| Lots per HTX | No hard limit | Pagination required for >50 |
| Notifications per user | Retain 90 days | Cleanup job — post-30/8 |
| Weather cache | 1 record per parcel | UPSERT on conflict |
| Bulletins | 7 per commodity (rolling) | n8n: set is_latest=false after 7 days |
| Partners on map | Max 200 | Performance |

### 2.5.1 Phong tỏa pháp lý (Legal Hold)

Phong tỏa pháp lý hiện chỉ là khung kỹ thuật nằm sau cờ `DXOS_DATA_LIFECYCLE` (mặc định tắt): bảng `core.legal_holds` và hàm `isHeld(scope)`. Khi cờ tắt, không đặt hay gỡ được phong tỏa, nhưng `isHeld` vẫn tra bảng: phong tỏa đã đặt lúc cờ bật vẫn bảo vệ sau khi cấu hình bị lùi (không mở ra khi lỗi); chưa có dòng nào thì kết quả vẫn là không bị phong tỏa. Hiện nó chưa chặn gì, vì chưa có luồng xóa hoặc ẩn danh có quản trị nào gọi nó. Không được bật cờ trên dữ liệu thật trước khi hoàn tất phân loại dữ liệu, lịch lưu giữ (retention) và nghiệm thu Legal Hold (quyết định PO, mục 17, 2026-12-04). Dòng phong tỏa không bao giờ bị xóa: gỡ phong tỏa chỉ ghi `released_by` và `released_at`.

### 2.5.2 Sổ chỉ số, chạy bóng (WP16-03)

Sổ chỉ số (`core.metric_definitions`, `core.metric_observations`) chạy bóng sau cờ `DXOS_METRIC_SHADOW` (mặc định tắt, kiểm tra lúc gọi). Quyết định PO 2026-12-04: bảng điều hành và A10 **không bao giờ** đọc sổ này khi chưa được PO duyệt đối soát; một test kiến trúc cấm mọi tệp ngoài mô-đun của sổ (trừ ba route chạy bóng) nhập nó, và một test khác cho thấy số của bảng điều hành và của A10 như nhau khi cờ bật hay tắt.

- **Bộ ghi quan sát** (`POST /api/metrics/snapshots`, chỉ `manager`; và công việc hằng ngày bên dưới): ghi cho một HTX và một khoảng ngày VN **đã khép** (ngày cuối trước hôm nay, dài tối đa 400 ngày). Quy ước `as_of` theo thiết kế (WP16-02 mục 2): lát cắt ngày có `as_of` là **00:00 giờ VN của ngày kế tiếp** ngày cuối khoảng và mọi cửa sổ nửa mở `[from, to)` (tỷ lệ duyệt: `decided_at >= from AND decided_at < to`). Chỉ số `settlement.*` và `northstar.*` được khoá theo kỳ (`period:<mã>`); dòng đầu có `as_of` = `closed_at` của kỳ. Khi lần chạy sau thấy số khác cho cùng kỳ (một dòng được trả sau), bộ ghi **không sửa** dòng cũ mà thêm dòng mới có `as_of` = lúc lần chạy đó đọc chỉ số này từ nguồn (đồng hồ ngay trước lần đọc) và `supersedes_id` = dòng cũ; số của kỳ còn dòng chưa trả (bị cắt) mang `quality.provisional: true`; tỷ lệ qua lần đầu cũng `provisional` khi điều kiện (c) còn mở, tức chưa có kỳ nào sau nó của HTX được chốt (`quality.adjustments_open`). Một lần chạy đọc trước khi một lần chạy khác ghi dòng mới hơn (`as_of` của dòng mới nhất muộn hơn thời điểm bộ ghi đọc chỉ số đó) không ghi gì lên trên dòng đó. Số khác đọc bởi lần chạy cũ như vậy được tính vào `existing` (không ghi gì, không phải `changed`). Chờ khoá quá hạn (`SET LOCAL lock_timeout = '5s'` của Postgres, SQLSTATE 55P03; hoặc P2028 khi giao dịch hết hạn giữa hai câu lệnh) là sự cố của riêng chỉ số đó (`not_stored` có lý do `busy`, không phải `changed`), các chỉ số khác vẫn được ghi. Hai bộ ghi chạy cùng lúc không làm rẽ nhánh chuỗi thay thế: việc đọc dòng mới nhất và ghi dòng thay thế nằm trong một giao dịch có khoá tư vấn (`pg_advisory_xact_lock`) theo HTX, chỉ số và phạm vi. So sánh bằng `source_hash` của dòng mới nhất chưa bị thay: giống thì không thêm. Cùng khoá mà `source_hash` khác và không giải thích được bằng thay thế (cùng `as_of`) thì không ghi, trả trong `changed` và cảnh báo log. Mỗi khoá `(htx, chỉ số@phiên bản, phạm vi, kỳ, as_of)` vẫn chỉ có một dòng (`ON CONFLICT DO NOTHING`; bảng cũng từ chối `UPDATE` và `DELETE`). Số tức thời (`payable.*`) đọc **trạng thái hiện tại**, nên **không lưu** khi đã quá 24 giờ sau `as_of` (`not_stored` lý do `too_late`). `missing` và `na` được lưu với giá trị null; `error` không bao giờ được lưu. **Khác thiết kế có chủ đích:** bộ ghi chưa được gắn vào `CloseSettlementPeriodUseCase` hay `payLine`; việc ghi do công việc hằng ngày và route của quản lý đảm nhiệm.
- **Công việc hằng ngày** (`POST /api/internal/agent/metrics/snapshots`, token agent, sau cờ): `DailySchedule` của agent lúc 00:20 giờ VN gọi route cho HTX của token, `published_by = scheduler`. Ghi số của ngày hôm qua, các kỳ đã chốt trong 90 ngày gần đây (để bắt dòng được trả sau) và tỷ lệ đóng kỳ đúng hạn của kỳ có hạn vừa qua. 404 (cờ tắt) là không làm gì; lỗi khác được ghi log và không dừng công việc khác. `data_status` do người vận hành nêu ở `DXOS_AGENT_METRIC_DATA_STATUS` (đã nối vào dịch vụ `dxos-agent` trong `docker/docker-compose.yml`; đặt ở đâu: bản release và demo ở `docker/.env.local`, ngăn xếp dev xuất trong shell hoặc ghi vào `docker/.env`. Bẫy im lặng: ở dev, giá trị chỉ nằm trong `docker/.env.local` tới được `DXOS_METRIC_SHADOW` của web qua env_file nhưng không tới biến của agent, nên không ghi gì và chỉ có một dòng log debug báo), không có mặc định: rỗng là "chưa cấu hình", công việc bỏ qua lặng lẽ (log mức debug) và không gọi gì; giá trị khác `real`, `synthetic`, `insufficient_evidence` được cảnh báo một lần mỗi ngày VN cho cả tiến trình, không phải mỗi hợp tác xã. **Giới hạn đã biết:** một giá trị duy nhất áp cho mọi hợp tác xã mà tiến trình agent này phục vụ; trên một ngăn xếp trộn hợp tác xã demo (dữ liệu tổng hợp) với hợp tác xã thật, người vận hành phải để trống (không có dòng hằng ngày) cho tới khi trạng thái dữ liệu được gắn theo từng hợp tác xã. Giới hạn khác: công việc chỉ xét lại các kỳ đã chốt trong 90 ngày gần đây; ngày bị lỡ không được bù (route thủ công lấp khoảng trống); công việc ghi cửa sổ một ngày, nên các dòng dual run của cả một kỳ chỉ xuất hiện sau một lần chạy thủ công đúng các ngày của kỳ; lỗi không phải 404 để ngày chưa được ghi nhận và công việc thử lại ở mỗi chu kỳ, như `session_retention`.
- **Không có số thì không có 0**: số đọc `missing` được lưu `value` null với `insufficient_evidence`; số đọc lỗi nguồn không được lưu (để lần sau thử lại được, vì khoá đã lưu thì không thay được); `northstar.*` không lưu khi chưa có `D_ext`. Mọi dòng nêu `data_status` do người gọi khai (`real`, `synthetic`, `insufficient_evidence`), không có mặc định.
- **Ba bộ đọc theo WP16-02 mục 4**: `settlement.close_to_paid_hours` (trung vị, kèm p90 trong `detail`; dòng chưa trả là bị cắt, đếm ở `quality.censored`, không nội suy; dòng không có tiền phải trả không tính), `settlement.line_first_pass_rate` (điều kiện (b), (c), (d) của WP24-01; (b) cửa sổ là các ngày của kỳ, mở rộng về trước tới phiếu đầu của hộ trong kỳ; (c) là `ADJUSTMENT` sau lúc chốt và trước lúc chốt kỳ kế tiếp, không cận trên khi chưa có kỳ kế; một dòng trượt ở điều kiện đầu tiên nó vi phạm theo thứ tự b, c, d; dòng không có búp không tính; dòng không có tiền phải trả qua (d), đếm riêng ở `detail.zero_payable_lines`), và `ai.proposal_approval_rate` (phạm vi toàn HTX, 28 ngày kết thúc ở `as_of`, tập của trục "I" của HPDI: người quyết, bỏ autopilot, bỏ các `kind` tiền cần hai người; không có quyết định nào là `missing`; HTX chưa bật agent nào là `na`, không phải `missing`).
- **Ba định nghĩa về đề xuất của agent (Wave 5 S7, WP21-02), chỉ chạy bóng**: không màn hình, A10 hay công thức HPDI nào đọc chúng; bảng điều hành, A10 (`PrismaImprovementStatsReader`, ruling 63) và HPDI giữ nguyên số của mình, và mọi bộ đọc gọi `ai.proposal_approval_rate` phiên bản 1 vẫn nhận phiên bản 1. Chỉ quản lý đọc được (kế toán và cán bộ không thấy), cửa sổ `rolling_28d`, phạm vi `htx`.
  - `ai.proposal_approval_rate@2` (tỷ lệ, 4 chữ số thập phân): như phiên bản 1 nhưng chỉ đề xuất có `origin = agent` (yêu cầu của người, như bản nháp của trợ lý hay MCP, không phải đề xuất AI), bỏ autopilot và các `kind` yêu cầu của người. **Dưới 10 quyết định trong cửa sổ là `missing`** với mã `below_minimum_decisions`, `detail` ghi số đã thấy và ngưỡng; 10 là ngưỡng **tạm thời** (hằng `MIN_AGENT_DECISIONS` trong mã, câu hỏi cho Product Owner), `min_coverage` để NULL. HTX chưa bật agent là `na`.
  - `ai.execution_success_rate@1` (tỷ lệ): `executed_ok` trên số đề xuất agent đã đi tới thực thi trong cửa sổ (`executed_ok`, `exec_failed`, `stale`, `expired`, `bookkeeping_pending`; autopilot được tính vì nó đã chạy). Lần chạy hỏng không bao giờ là thành công; đề xuất bị từ chối hoặc chưa từng được quyết không nằm trong số nào. Đề xuất `stale` và `expired` chưa từng chạy nhưng vẫn kéo tỷ lệ xuống (đặc tả yêu cầu vậy); không cột nào ghi lúc một dòng bị đánh dấu `stale` (`decided_at` để trống) nên nó vào cửa sổ theo **lúc hết hạn** (`expires_at`). Không có đề xuất nào đi tới thực thi là `missing`. Giới hạn đã biết: đề xuất tạo trước slice S2 không có `execution_status` nên nằm ngoài cả hai tỷ lệ (v2 của tỷ lệ duyệt không cần cột này).
  - `ai.cost_per_outcome@1` (đơn vị `USD`, **chữ số thập phân với đúng 4 chữ số lẻ, không âm, không bao giờ là số thực**; chia làm tròn nửa lên, không qua float): **tử số** là tổng `cost_estimate` của mọi lần chạy đã kết thúc (`status <> running`) trong cửa sổ của HTX hoặc của agent được nêu, kể cả lần chạy của trợ lý do một người yêu cầu; **mẫu số** là số đề xuất agent (`origin = agent`) đã `executed_ok` và mang kết quả `verified_achieved`, tính theo **lúc của phán quyết muộn nhất** (`after_4w` nếu có, không thì `after_2w`) của một cải tiến cùng HTX gắn với đề xuất đó, không tính theo lúc thực thi (phán quyết đến 14 và 28 ngày sau); khoá `UNIQUE` của `improvements.proposal_id` nên một đề xuất không thể có hai cải tiến (câu `EXISTS` không bao giờ thấy một đề xuất hai lần), và một cải tiến của HTX này gắn tới đề xuất của HTX khác không được đếm cho bên nào. Phạm vi `htx` hoặc `agent:<tên>` với tên nằm trong danh sách agent dựng sẵn (đúng chữ thường đã lưu; agent mini-app `app:<id>` chưa có phạm vi riêng). HTX chưa bật agent nào là `na`. Giới hạn đã biết: lần chạy lưu trước slice S5 mang chi phí 0 cho model chưa có giá và được tính là 0 đã biết cho tới khi rời cửa sổ 28 ngày. **Chi phí không rõ không bao giờ là 0**: chỉ một lần chạy chưa có giá trong cửa sổ là `missing` với `quality.reason = unpriced_model`. Chưa đạt kết quả nào thì `value` là null (`missing`, lý do `nothing_achieved`) và `detail.wasted_spend_usd` ghi khoản đã chi, không chia cho 0. `detail.infra_cost = not_included`: chi phí hạ tầng không có trong số này.
  - **Kết quả của một đề xuất** (`agent_proposals.outcome_status`): khi hiệu quả của một cải tiến được ghi (agent A10 tự đăng so sánh trước/sau của nó qua route nội bộ bằng token agent, `RecordImprovementEffect`; không phải một quản lý chấm), cùng giao dịch đặt kết quả của đề xuất gắn với nó: `helped` thành `verified_achieved`, `no_effect` thành `verified_no_effect`, `drop` thành `rework_required`. Mốc đo muộn nhất có mặt quyết định (`after_4w`, không có thì `after_2w`), bất kể thứ tự ghi; ghi lại cùng một mốc vẫn là `conflict` và không đổi gì, kết quả cũng vậy. Cải tiến không gắn đề xuất: chỉ ghi hiệu quả, không cảnh báo. Gắn tới đề xuất không tồn tại, của HTX khác hoặc chưa `executed`: hiệu quả vẫn được giữ (hiệu quả đã đăng là bản ghi chính), kết quả không ghi (câu cập nhật có điều kiện theo HTX nên không đổi dòng nào, không bao giờ ghi vào đề xuất của HTX khác) và có đúng một cảnh báo chỉ gồm mã. Câu cập nhật kết quả lỗi thì hiệu quả cũng bị hoàn tác. NULL nghĩa là chưa có phán quyết nào được ghi; chưa bộ đọc nào suy ra trạng thái từ NULL (`pending_observation` sau 14 ngày rồi `unmeasured` ở kế hoạch S7, câu hỏi 14, **chưa dựng**: chưa bộ đọc nào cần).
- **`period_closed_on_time_rate`, K = 3 ngày** (PO mục 8): trong các kỳ có ngày cuối nằm trong khoảng ngày, tỷ lệ kỳ chốt **trước** hạn = hết ngày cuối kỳ (giờ VN) cộng 3 ngày tròn (chốt đúng mili giây của hạn là muộn). Số này chỉ cuối cùng sau hạn của ngày cuối khoảng: bộ ghi từ chối lưu trước đó (`not_stored` lý do `not_due`, tức 00:00 VN của ngày cuối khoảng + 4 ngày) và đọc với `asOf` = đúng hạn đó, nên một kỳ còn nháp lúc hạn tính là muộn và việc chốt muộn sau đó không đổi số đã lưu. Không có kỳ nào đến hạn là `missing`. **Chỉ làm đường nền**: chưa là mục tiêu của agent nào; tên `period_closed_on_time_rate` không được xuất hiện trong danh sách mục tiêu (`GOAL_DEFS`), mô-đun agent (web, kể cả `components/features/agent`) hay mã agent của nền tảng, một test kiến trúc giữ điều đó. Vai đọc như các chỉ số tiền (`manager`, `accountant`); chủ chỉ số `ba` là đề xuất, chờ PO.
- **Dual run** (`GET /api/metrics/reconciliation`): báo cáo JSON đọc được cho một kỳ, so số đã lưu với số của màn quyết toán, báo cáo mùa vụ và HPDI (mỗi dòng đã lưu mang `as_of`, `read_at`, `quality`); `settlement.period_total_vnd` so hai cách cộng cùng các dòng đã lưu (nêu trong ghi chú), và tỷ lệ duyệt của AI có `comparison: different_window`: v1 (28 ngày đến 00:00 ngày sau kỳ) so với HPDI (30 ngày đọc lúc đọc báo cáo), nên chênh lệch đo cả định nghĩa lẫn vị trí thời gian, không phải lỗi. Không có màn hình mới và không số nào của người dùng đổi.
- **Hợp đồng của sổ (WP16-04)**: `metric-contract.test.ts`, `metric-contract-postgres.integration.test.ts` và `test_metric_snapshots_contract.py` ghim những gì người đọc sổ được tin: nguồn của mỗi chỉ số thuộc đúng một gói và cột nó nêu có thật (C1); đơn vị là một trong `VND`, `kg`, `ratio`, `hours`, `USD` và số đọc đúng khuôn của đơn vị (C3), giữ nguyên số lẻ khi lưu (C4); cửa sổ nửa mở theo UTC+7 và hạn đúng hạn qua ranh giới tháng, năm, năm nhuận (C5); mỗi `id@version` đang hoạt động có một giá trị vàng và `id@version+1` bị từ chối (C6, C7); `forPeriod` của Wave 4 và các định nghĩa legacy không đổi sau một dòng thay thế (C8); công việc của agent chịu được khoá lạ trong kết quả (C9); tin nhắn của chatbot mang đúng số của bảng điều hành (C12). Bộ Postgres chỉ chạy qua `scripts/db-integration.sh`.
- **Cửa đọc số đã công bố** (`GET /api/metrics/figures`, `GET /api/internal/agent/metrics/figures`, sau cờ `DXOS_METRIC_SHADOW`; hiện chưa có màn hay API nào gọi hai cửa này; trang Chất lượng số liệu đọc qua cùng use case, xem đoạn sau): chỉ trả số đã lưu (dòng mới nhất chưa bị thay), không tính trực tiếp; chưa có số là `missing`, không bao giờ 0; mỗi số kèm huy hiệu chất lượng (`classifyFigure`) và, cho một số, nguồn gốc (lineage). Vai đọc theo danh mục (viên chức không đọc chỉ số tiền); agent chỉ đọc `ai.*`; chỉ `manager` thấy mã người ghi; viên chức không thấy cột tiền của mô tả nguồn.
- **Trang Chất lượng số liệu** (`/manager/data-quality`, chỉ `manager`, sau cờ `DXOS_METRIC_SHADOW`; tắt cờ thì trả 404 trước khi đọc phiên): liệt kê mọi số của sổ kèm huy hiệu chất lượng; bấm một số để xem nguồn gốc (công thức, mô tả nguồn, mã băm, các lần công bố trước), đọc qua `ReadMetricFigureUseCase` như cửa đọc số. Trang không có mục menu, không được bảng điều hành, bảng khác hay agent liên kết hay nhập; trang chỉ đọc, không ghi và không đổi số nào ở màn hình khác. Trang không hiện mã người dùng, chỉ hiện vai trò người công bố.
- **Hàng đợi cách ly chất lượng dữ liệu** (`core.dq_quarantine_items`, WP17-01; xem và đóng qua `/api/data-quality/issues`, sau cờ `DXOS_METRIC_SHADOW`; màn hình quản lý ở mục kế tiếp): mỗi vấn đề mở một dòng (`OPEN` hoặc `ACKNOWLEDGED`); mục `P0_BLOCKER` đang mở loại số liệu khỏi KPI (`exclude_from_kpi`); đóng bằng `RESOLVED` hoặc `DISMISSED` cần người đóng, thời điểm và ghi chú từ 10 ký tự; mục không xoá, không lùi trạng thái. Không có đường sửa tay một con số đã lưu: sửa là dòng quan sát mới (`supersedes_id`) hoặc phiên bản công thức mới. Chủ quy tắc `data_steward` của đặc tả là `manager`. Quản lý thấy mọi mục; kế toán và cán bộ chỉ mục của vai trò mình; chỉ chủ mục hoặc quản lý xác nhận và đóng, mục của vai trò khác trong cùng HTX là 404 như id không có; bỏ qua mục `P0_BLOCKER` chỉ quản lý; mục đã đóng là 409; ghi chú đóng nằm trong dòng, được che (`"<redacted>"`) trong nhật ký kiểm toán theo dòng, và không bao giờ vào sự kiện có tên, tải outbox hay nhật ký chạy. Phân loại độ tin cậy của một số đã lưu (`classifyFigure`, thuần miền): số theo ngày quá 26 giờ sau `as_of` là `stale`, số theo kỳ không bao giờ `stale`; không có số là `missing`, không bao giờ 0; chỉ số thật, sạch, không dở dang và không có mục mở mới là `good`.
- **Màn hình hàng đợi dữ liệu cần xử lý** (`/manager/data-quality/issues`, WP17-02, lát F2): chỉ quản lý mở được; kế toán và cán bộ có API nhưng chưa có màn hình. Trang nằm sau `DXOS_METRIC_SHADOW` (tắt thì 404 cho mọi người, kiểm tra trước khi đọc phiên), không có mục trong menu, chỉ vào bằng địa chỉ. Trang đọc danh sách qua `ListDataQualityIssuesUseCase`; các nút "Đã nhận", "Đã xử lý", "Bỏ qua" gọi ba API. Đóng một mục ("Đã xử lý" hoặc "Bỏ qua") ghi vào chính dòng đó: trạng thái `RESOLVED` hoặc `DISMISSED`, `exclude_from_kpi = false` (cả hai cách đóng, kể cả "Đã xử lý"; hiện chưa có KPI, bảng điều khiển hay agent nào đọc cờ này), người đóng, thời điểm, ghi chú và mã tham chiếu (có thì ghi, không thì để rỗng). Trong cùng giao dịch, hệ thống ghi một sự kiện kiểm toán `dq.issue.resolved` hoặc `dq.issue.dismissed` với mã quy tắc, người thực hiện và mã tham chiếu; ghi chú không vào sự kiện. Đóng không sửa số liệu đã lưu, không tính lại số liệu nào và không chạy lại tính toán; trang ghi điều này ngay dưới tiêu đề.

### 2.5.3 Nhật ký kiểm toán theo dòng và chữ do nhân viên gõ

- **Nhật ký kiểm toán không giữ chữ do nhân viên gõ.** Nhật ký `audit.events` nối băm và chỉ thêm, nên điều đã vào thì không bao giờ xoá được. Vì vậy trigger kiểm toán theo dòng (`audit.capture_row`, `audit.redact_row`) thay mọi giá trị khác `null` (kể cả chuỗi rỗng) của `core.dq_quarantine_items.resolution_note`, `care_tickets.resolution_proof_vi`, `user_quick_notes.content`, `tags` (WP06-02) và năm cột chữ `_vi` của `platform.dx_journey_records` (WP10-02: `pain_vi`, `metric_name_vi`, `metric_source_vi`, `stop_criteria_vi`, `decision_note_vi`) bằng `"<redacted>"` trước khi băm (như các trường cá nhân của `households`); `null` giữ nguyên `null`. Chính dòng trong bảng vẫn giữ nguyên văn. Một `UPDATE` chỉ đổi cột được che lưu `<redacted>` ở cả hai phía và không có danh sách trường đã đổi, nên nhật ký cho thấy dòng đã được cập nhật nhưng không cho thấy chữ đã đổi.

### 2.6 Performance Targets

| Metric | Target | Environment |
|--------|--------|-------------|
| Ollama response | < 10s | CPU server (Mistral 7B) |
| Ollama response | < 5s | Local dev (Phi-3 Mini) |
| API route response (non-AI) | < 500ms | All environments |
| QR public page load | < 2s | Server-rendered from snapshot |
| Map initial render | < 3s | Up to 200 parcels |
| Disease diagnosis | < 5s | FastAPI + TF/Keras |
| TTS generation | < 8s | Piper local (bulletin text ~500 chars) |
| n8n pipeline (weather sync) | < 5 min per run | All parcels batch |

### 2.x Hộp sự kiện (`dxos-outbox`, từ v1.32.0)
- Lỗi tạm thời (lỗi mạng, hết giờ, `5xx`, `408`, `429`): thử lại sau 5 giây gấp đôi tới 5 phút, tối đa 12 lần. Lỗi vĩnh viễn (mọi `4xx` khác, kể cả 3xx vì không theo chuyển hướng): hai lần thử lại cách nhau 2 giây. Hết lượt: ghi `core.outbox_failures`, `platform.system_alerts` và đẩy con trỏ, trong một giao dịch.
- Giới hạn của một sự kiện: chủ đề 2 đến 4 đoạn `^[a-z][a-z0-9_-]*$` (plugin phát 1 hoặc 2 đoạn, lõi thêm `app.<id>.`), `subject` 1 đến 200 ký tự, `payload` một đối tượng JSON tối đa 4096 byte (quá thì `core.emit_event` từ chối, mã `22023`); một plugin tối đa 300 sự kiện trong 60 phút cho mỗi HTX (vượt: 429 `RATE_LIMITED`).
- Đích chỉ là `http://n8n/...` hoặc `http://web/...` trong mạng nội bộ (danh sách cho phép `DXOS_OUTBOX_ALLOWED_HOSTS`, chỉ người vận hành đổi); kiểm khi ghi đăng ký (CLI) và trước mỗi lần gửi. Thời hạn 10 giây mỗi yêu cầu. Giao ít nhất một lần, theo thứ tự `(txid, id)` cho mỗi đăng ký (chỉ đọc dòng của giao dịch đã kết thúc: `txid` nhỏ hơn giao dịch cũ nhất còn chạy).
- **Sự kiện ngưỡng và worker theo sự kiện (từ v1.35.0).** `dxos-ingest` phát `telemetry.reading.threshold_crossed` khi số đo của sensor có `alert` ra ngoài ngưỡng; chống dội 15 phút cho mỗi (tài sản, sensor, hướng) `below`/`above` tính riêng (`telemetry.alert_state`, một sự kiện qua khi dòng cũ đã từ 15 phút trở lên); phát lỗi (savepoint) thì số đo vẫn ghi và `telemetry.ingest_rejects` có lý do `event_failed`; số đo trùng không phát. Agent chuyển sự kiện cho worker ở đầu mỗi vòng: tối đa 20 lời gọi mỗi trang 100 sự kiện, hạn 10 giây mỗi lời gọi, phần thừa bỏ qua không thử lại. Chỉ tiêu nghiệm thu: từ lúc ingest ghi số đo tới lúc đề xuất mở ra ≤ 90 giây (smoke `smoke-app-actions.sh`).
- `core.outbox` chưa có đường xoá hay giữ hạn (giới hạn đã biết); `NOTIFY` tuần tự hoá việc commit của các giao dịch có phát thông báo, không đáng kể ở khối lượng của một HTX.

### 2.y Thao tác lõi cho workflow (từ v1.43.0)
- Workflow của plugin chỉ gọi được năm thao tác cố định (`care.nudge_staff`, `care.feedback_request`, `care.handoff_notify`, `care.daily_digest`, `care.demand_signals`), và chỉ khi manifest khai thao tác đó trong `workflows[].ops`; lõi từ chối (`403`) thao tác ngoài danh sách, thao tác chưa khai, và app chưa bật cho HTX trong thân yêu cầu. `validate` từ chối `url` thao tác lõi của app khác hay của thao tác chưa khai; thân yêu cầu chỉ là `={{ $json.body }}` hoặc một đối tượng cố định; mọi biểu thức khác và `credentials` vẫn bị cấm.
- Node `wait` chỉ có `resume: timeInterval`, thời lượng cố định dương, tối đa 7 ngày.
- Mỗi thao tác chạy một lần cho mỗi `(thao tác, HTX, subject, ngày Việt Nam)`. Thông báo của năm thao tác chăm sóc dùng hạn mức riêng 120 mỗi giờ cho mỗi HTX (khoá `workflow-core`; 30 mỗi giờ chỉ áp cho thông báo của plugin); hết hạn mức thì dừng ở bước chưa gửi (`rate_limited`, trạng thái `limited`) và chạy lại được từ bước đó. `care.feedback_request` chỉ hỏi một lần cho mỗi phiên, chỉ phiên Telegram có tin trong 30 ngày, bằng một câu cố định (không qua LLM). Tin nhắn của khách và tên khách không bao giờ nằm trong thân yêu cầu hay sự kiện.
- Ba thao tác theo sự kiện (`care.nudge_staff`, `care.handoff_notify`, `care.feedback_request`) chỉ chạy khi thân yêu cầu mang `id` của sự kiện (đúng `id` trong phong bì mà `dxos-outbox` gửi cho n8n) và lõi tìm thấy dòng `core.outbox` đó với `htx_code` trùng, `subject` trùng (nếu thân có) và chủ đề khớp `on` của một workflow của app khai thao tác ấy; sai thì `403 EVENT_NOT_FOUND` và không chạy gì. Lõi chỉ đọc phiên và `session_id` từ dòng outbox, không từ thân. Khoá chạy là `(thao tác, id sự kiện)`, nên thử lại sau nửa đêm không báo hai lần. Webhook n8n không có bí mật, nhưng thân giả không còn hiệu lực.
- Còn lại (dư): hai thao tác theo lịch (`care.daily_digest`, `care.demand_signals`) không có sự kiện để đối chiếu; thân giả chỉ kích được bản tóm tắt của ngày đó đúng một lần cho mỗi HTX đã bật, cùng nội dung như lịch. Cổng n8n `5678` của `docker-compose.yml` chỉ mở ở `127.0.0.1`.
- `care.nudge_staff` kiểm lại phiên còn chờ (tin cuối là của khách); `care.feedback_request` chỉ viết vào phiên `open`, bỏ qua khách đã từ chối (`chat_sessions.care_opt_out`, đặt bởi `ChatSessionRepository.optOutCustomer`, lệnh `/dung` của khách sẽ gọi nó; hàm này cũng đóng phiên đang mở), xếp tin vào hàng đợi Telegram rồi mới ghi lượt của trợ lý.
- Workflow không được có vòng lặp, và tổng thời gian `wait` trên mọi đường đi tối đa 7 ngày. Hàng loạt HTX của một lịch: HTX lỗi được báo `failed` trong `results` và các HTX còn lại vẫn chạy (500 chỉ khi tất cả lỗi).
- Route cổng `/workflow-core/<id>/<op>` giới hạn 120 yêu cầu mỗi phút và chỉ nhận ở cổng nội bộ 9081. Thông báo của năm thao tác chăm sóc có hạn mức riêng (khoá `workflow-core`, 120 mỗi giờ cho mỗi HTX), không dùng chung 30 mỗi giờ của plugin; hết hạn mức thì thao tác trả 429 và để lượt chạy ở trạng thái `limited`. Validator của n8n cấm `retryOnFail` và workflow trả lời webhook ngay (`onReceived`), nên n8n không tự thử lại và outbox chỉ giao một lần; khi `DXOS_WORKFLOW_RETRY` tắt (mặc định) thì chưa có gì gửi lại sự kiện đó. Sổ lượt chạy (`platform.workflow_core_runs`): mỗi lượt có trạng thái (`running`, `done`, `skipped`, `limited`, `failed`, `dead_letter`, `dismissed`), số lần thử, hợp đồng thuê 300 giây và số bước thông báo đã gửi. Giao **ít nhất một lần cho mỗi bước thông báo**: một lượt bị chết sau khi nhận thì được nhận lại khi hợp đồng hết hạn (300 giây), và một lượt gửi dở (thông báo 1 trên 2 đã gửi, thông báo 2 lỗi) chỉ gửi lại từ bước chưa xong; nhưng một bước đã gửi mà chưa kịp ghi vẫn có thể gửi lại một lần (hai tiến trình không dùng chung giao dịch). Lỗi thì `failed`, thử lại theo lần giao lại; tới lần lỗi thứ 12 (cột `failures`, cùng con số với số lần thử tạm thời của outbox, nhưng outbox chỉ giao lại cho workflow có `responseNode`) thì `dead_letter` và lần giao sau trả `duplicate`. Lượt `skipped` và `limited` không được tính vào 12 lần đó (`attempts` đếm mọi lần nhận, chỉ để làm rào chắn). Mã lỗi lưu là `error.code` hoặc `error.name`, không bao giờ là nội dung lỗi. Lượt `skipped` hoặc `limited` vẫn nhận lại được khi có lần giao mới, như trước khi có sổ. **Bộ quét thử lại (chỉ khi `DXOS_WORKFLOW_RETRY` bật; mặc định tắt: route trả 404 và lịch 5 phút của tác nhân không làm gì):** mỗi 300 giây tác nhân gọi `POST /api/internal/agent/workflow-runs/retry-due`; lõi lấy tối đa 50 (mặc định 20) lượt của chính HTX trong token: `failed` hoặc `limited` đã tới `next_attempt_at`, và `running` đã hết hợp đồng thuê, cũ nhất trước; không bao giờ lấy `dead_letter`, `dismissed`, `done` hay dấu `care.feedback_asked`. Mỗi lượt chạy lại như một lần phát lại đúng khoá của nó (cùng `eventId`, cùng ngày), từ bước chưa gửi. App đã gỡ, tắt cho HTX hoặc không còn khai báo thao tác, và sự kiện outbox không còn xác nhận được, thì lượt kết thúc `skipped` (`app_not_enabled`, `event_not_found`) và không bị lấy lại. Lượt định kỳ phát lại theo ngày của nó: tóm tắt ngày (`care.daily_digest`) không đọc lại được số phiên đang chờ của một ngày đã qua nên kết thúc `skipped` với lý do `replay_window_unavailable`, không gửi số của hôm nay dưới khoá của hôm qua; nhu cầu tuần (`care.demand_signals`) phát lại thì đọc 7 ngày kết thúc cùng ngày Việt Nam được phát lại (không quá bây giờ), không đọc 7 ngày tính tới bây giờ. Tuần phát lại kết thúc vào ngày khoá của lượt (thứ Hai của tuần của nó), kể cả khi plugin lên lịch vào ngày khác. Lượt định kỳ phát lại cho HTX đã tắt `customer_care` thì kết thúc `skipped` với lý do `care_off`, không gửi gì. Vẫn giao ít nhất một lần cho mỗi bước thông báo. Ba thao tác theo sự kiện (`nudge_staff`, `feedback_request`, `handoff_notify`) bỏ qua với `care_off` khi HTX tắt `customer_care`; thông báo giao phiên không gửi cho chính người vừa bấm tiếp nhận.
- **Xem và xử lý lượt chạy workflow lõi (chỉ `manager`; chỉ khi `DXOS_WORKFLOW_RUNS` bật, mặc định tắt: cả năm route `/api/workflow-runs` trả 404 trước khi đọc phiên hay cơ sở dữ liệu):** HTX luôn lấy từ phiên, không bao giờ từ đường dẫn, truy vấn hay thân yêu cầu; lượt của HTX khác và id không tồn tại cùng trả 404, không phân biệt được. Danh sách 50 lượt một trang, mới nhất trước, không bao giờ có dấu `care.feedback_asked`; con trỏ là vị trí khoá chính của lượt cuối trang (`created_at` đọc nguyên từ cơ sở dữ liệu tới micro giây, rồi `op`, `subject`, `day`), nên hai lượt cùng `created_at` không bị lặp hay mất giữa các trang. Dòng cũ không có `id` vẫn được liệt kê (`id: null`) nhưng không xử lý được. `RunView.reason` là mã lý do đã lưu, `errorCode` là `error.code` hoặc `error.name`; truy vết chỉ trả lớp lỗi và mã trạng thái của outbox, không bao giờ `last_error` hay nội dung lỗi nào. Số liệu đếm lượt có `updated_at` trong 24 giờ qua, chỉ từ sổ lượt chạy; không có lượt nào thì `dataStatus` là `insufficient_evidence`. **Xử lý** (`POST /api/workflow-runs/[id]/triage`, thân `{ action: 'retry' | 'dismiss', reason_code: 'fixed_upstream' | 'not_needed' | 'duplicate' | 'other' }`, không có văn bản tự do vì người nhập có thể gõ tên khách vào ghi chú): `retry` chỉ cho `dead_letter`, đưa lượt về `failed` và đến hạn ngay, **giữ nguyên `failures`**: lượt được đúng một lần thử nữa và một lỗi nữa lại thành `dead_letter`; khi `DXOS_WORKFLOW_RETRY` tắt thì `409 RETRY_DISABLED` (không ai thử lại). `dismiss` cho `dead_letter` hoặc `failed`, chạy dù công tắc thử lại tắt. Trạng thái khác là `409 RUN_NOT_TRIAGEABLE`. Mỗi lần xử lý là một câu `UPDATE` có điều kiện trong một giao dịch giữ khoá dòng, nên hai trưởng HTX cùng bấm thì chỉ một lần ghi và một sự kiện audit `workflow.run.triaged`; sự kiện chỉ mang id lượt, `op`, hành động, mã lý do, trạng thái trước và người làm. Màn hình sửa workflow vẫn là bản nháp: lõi không nhập, đăng hay kích hoạt workflow nào.
- **Bằng chứng hỗn loạn của sổ lượt chạy (`workflow-chaos-postgres.integration.test.ts`, chỉ chạy trên Postgres thật):** 16 tình huống (chết giữa chừng, qua nửa đêm, giao lặp, hạn mức, sai HTX, công tắc và quyền, hợp đồng thuê hết hạn, dấu hỏi phản hồi) đếm tác động thật trước và sau (dòng `core.notifications`, dòng `platform.telegram_outbox`, ô hạn mức `workflow-core`, và dòng lượt: `status`, `attempts`, `failures`, `effects_done`) qua bộ thông báo, kho lượt chạy và hàng đợi Telegram thật; chỉ điểm gây lỗi (chết tiến trình, thông báo ném lỗi, chặn) là giả. Nó chứng minh giao **ít nhất một lần cho mỗi bước thông báo, lặp được ở mức bước**: mỗi lần chết giữa lúc gửi và lúc ghi bước có thể gửi thêm một bản của đúng bước đó (một lần chết thì hai bản), các bước khác đúng một lần; và dấu `care.feedback_asked` ghi rồi mà tiến trình chết trước khi xếp tin thì khách không bao giờ được hỏi (tối đa một lần, không hứa đúng một lần). Nó **không** chứng minh giao đúng một lần, không chạy dispatcher Go của outbox, n8n, hay việc Telegram thật sự nhận tin. Giới hạn đã biết, không tình huống nào chứng minh: một lượt nhu cầu tuần lên lịch vào ngày khác thứ Hai được phát lại trên tuần đã kết thúc vào thứ Hai của nó, nên tuần mà nó lỗi không được báo bởi lần phát lại (plugin phát hành chạy vào thứ Hai).
- **Trang lượt chạy workflow (`/manager/ai/workflow-runs`, chỉ `manager`, chỉ khi `DXOS_WORKFLOW_RUNS` bật; tắt thì trang trả 404):** trong mã trang, công tắc được kiểm tra trước khi gọi `auth()`. Đường đi thật còn qua middleware và layout quản lý, nên tài liệu này không khẳng định rằng không có lần đọc phiên nào trước khi trang trả 404. Trang đọc cùng dịch vụ với năm route trên, không gọi lại HTTP. Bộ lọc, trang và dấu vết lấy từ địa chỉ (`?status=&op=&cursor=&trace=`), và nút "Xem dấu vết" giữ nguyên bộ lọc và con trỏ; HTX luôn từ phiên. Không có mục trong menu: chỉ vào được bằng địa chỉ. Nút "Thử lại một lần" chỉ hiện với lượt đã bỏ cuộc (`dead_letter`), không hiện với lượt lỗi (`failed`); "Bỏ qua" hiện với cả hai. Lượt không có id không có nút nào. Mọi nút bắt buộc chọn lý do có sẵn, không có ô văn bản tự do. Nhãn "Lỗi" không hứa thử lại; giờ "Thử lại lúc" chỉ hiện khi `DXOS_WORKFLOW_RETRY` bật. Khi thử lại đang tắt, nút thử lại bị khoá kèm câu giải thích. Danh sách workflow đã cài chỉ đọc, kèm dòng "bản nháp" của trình soạn.

---

## 3. Business Rules (Domain Constraints)

### 3.1 Lot Code Format
```
Format:  {HTX_CODE}-{CROP_CODE}-{YYYYMMDD}-{NNN}
Example: TC-CHE-20261128-001

Rules:
- HTX_CODE: uppercase, max 6 chars, from htx_profiles.htx_code
- CROP_CODE: uppercase, max 8 chars, ASCII alphanumeric only (stripped of Vietnamese diacritics)
- YYYYMMDD: harvest date
- NNN: sequential 3-digit, reset daily per HTX per crop
- Total length: max 30 characters
- UNIQUE constraint enforced in DB
```

### 3.2 Pesticide Withdrawal Calculation
```
safe_harvest_date = entry_date + withdrawal_days (server-side, 24 giờ mỗi ngày; không tin giá trị từ client)

Rules:
- Mọi lần phun (SPRAYING) đều có withdrawal_days: không bao giờ trống, không bao giờ thấp hơn mức sàn của thuốc.
- Vi phạm mức sàn → 422 WITHDRAWAL_BELOW_FLOOR.
- Lô không tạo hoặc xuất QR được khi còn lần phun trong cách ly (xem quy tắc (b)) → WITHDRAWAL_NOT_PASSED.
- Display in UI: "Cách ly: X ngày — An toàn thu hoạch từ: DD/MM/YYYY"
```

Nhật ký `DRAFT` hoặc `REJECTED` không tính vào thời gian cách ly; `PENDING_APPROVAL`, `APPROVED`, `REQUEST_CHANGES` vẫn tính (`WITHDRAWAL_EXCLUDED_STATUSES`).

**Hai quy tắc ngày (`apps/web/src/domain/journal/blocking-sprays.ts`).** Dư lượng thuốc nằm trong cây chè, không theo ranh giới lứa hái, nên `cycle_id` không giới hạn quy tắc (a).

- **(a) Nương đang mở (`openParcelBlock`), xét tại ngày D.** Mọi lần phun của nương có `entry_date <= D` và `safe_harvest_date > D` đều chặn, bất kể `cycle_id`. Dùng ở: `POST /api/parcels/[id]/approve-harvest` (D = lúc gọi), cờ `canApprove` của lịch thu hái, và bàn cân (D = cuối ngày Việt Nam của ngày cân; mục 3.22).
- **(b) Dòng lô đã thu hoạch (`lotLineBlock`), ngày hái H.** Một lần phun tính khi `safe_harvest_date > H` **và** (`cycle_id` bằng lứa của dòng lô **hoặc** `entry_date <= H`). Lần phun của lứa sau, làm sau ngày hái, không khoá lô cũ; thuốc phun trước ngày hái vẫn chặn đủ. Dòng lô cũ không có `cycle_id` chỉ xét theo điều kiện ngày. Dùng ở: tạo lô (`POST /api/lots`, lỗi `WITHDRAWAL_NOT_PASSED`), xuất QR và trang truy xuất lô (`is_harvest_safe`).
- **Đọc mọi lần phun.** Duyệt thu hoạch và tạo lô đọc **mọi** nhật ký còn lần phun có `safe_harvest_date` sau ngày xét (D hoặc H), không còn chỉ đọc 100 nhật ký mới nhất: một lần phun còn trong cách ly không bị che bởi hơn 100 nhật ký sau đó thuộc loại khác. Quy tắc (a), (b) và số ngày không đổi; thửa trước đây bị cho qua nhầm nay bị từ chối đúng (`JournalFilters.blocking_after`, `PrismaJournalRepository.findAll` bỏ giới hạn trang khi có bộ lọc này cùng `parcel_id`; không có `parcel_id` thì vẫn phân trang).
- **Cách so ngày.** Bàn cân so theo ngày lịch giờ Việt Nam (`Asia/Ho_Chi_Minh`): đúng ngày hết cách ly thì được cân. Duyệt thu hoạch và lô so thời điểm (lúc gọi, hoặc `harvest_date` của lô), không đổi sang ngày lịch: `POST /api/parcels/[id]/approve-harvest` so với thời điểm hiện tại, không so với ngày Việt Nam. Tổng quan nông dân, tổng quan cán bộ và ứng viên chiến dịch chưa được đối chiếu lại với quy tắc (a) trong nhánh này; mã của chúng không đổi.

**Danh mục thuốc BVTV (`pesticide_products`).**

- Danh mục khởi đầu 20 thuốc, chép từ Hướng dẫn 528/CCTTBVTV-TTBVTV (Chi cục TT&BVTV Thái Nguyên) và chỉ đạo phòng trừ vụ Xuân 2026; không thêm tên nào ngoài các nguồn đó.
- **Mức sàn mặc định** `default_phi_days` theo nhóm: thảo mộc (`BOTANICAL`), vi sinh (`MICROBIAL`), sinh học (`BIOLOGICAL`) 7 ngày; hoá học (`CHEMICAL`), kháng sinh (`ANTIBIOTIC`) 14 ngày. Mọi dòng mang cờ `phi_needs_label_check` và hiển thị "Mức sàn mặc định — cần đối chiếu nhãn thực tế" cho đến khi có người đối chiếu nhãn.
- **Ai đặt số ngày thật theo nhãn.** `platform_admin` sửa danh mục chung (`default_phi_days`, cờ đối chiếu nhãn, `active`) qua `PUT /api/platform/pesticides/[id]`. Cán bộ kỹ thuật (`officer`) và Trưởng HTX (`manager`) đặt hoặc xoá nhãn riêng của HTX (`htx_pesticide_labels`, 1 đến 365 ngày) qua `PUT` và `DELETE /api/pesticides/[id]/label`. Nhãn của HTX thay mức sàn mặc định cho HTX đó; nhãn được thấp hơn mức mặc định nhưng phải có `label_note` (số lô hoặc nội dung nhãn), nếu không trả 422 `DOMAIN_ERROR`.
- **Nông dân không hạ được dưới mức sàn.** Sàn hiệu lực là nhãn của HTX nếu có, nếu không là `default_phi_days`. Thiếu số ngày thì hệ thống điền mức sàn; số ngày thấp hơn thì trả 422 `WITHDRAWAL_BELOW_FLOOR`.
- **"Thuốc khác".** Lần phun không có `pesticide_product_id` (kể cả khi chỉ có tên thuốc mà không khớp tên thương mại trong danh mục) có sàn 14 ngày (`CUSTOM_PRODUCT_FLOOR_DAYS`). Kênh chỉ gửi tên (Telegram) được khớp danh mục theo tên thương mại, không phân biệt hoa thường. Agent soát nhật ký A1 không đề xuất duyệt nhật ký phun có thuốc ngoài danh mục: các nhật ký đó nằm ngoài đề xuất và chờ cán bộ xem (lý do "Thuốc ngoài danh mục").
- Nhật ký đã lưu không bị kiểm lại: `PUT /api/journal/[id]` chỉ chạy kiểm mức sàn khi thân request có `activities`. `withdrawal_days` và `safe_harvest_date` được chốt lúc ghi; đổi nhãn sau đó không tính lại nhật ký cũ.

### 3.3 Journal Approval Flow
```
States: draft → pending_approval → approved | rejected | request_changes

Rules:
- Only officer/farmer can CREATE (`POST /api/journal`). Farmer entries start as PENDING_APPROVAL; officer entries start as APPROVED. DRAFT exists only for an officer prescription (below).
- Officer and manager can APPROVE or REJECT / REQUEST_CHANGES (pending_approval → approved/rejected/request_changes)
- Rejecting or requesting changes keeps the entry out of APPROVED (`REJECTED` or `REQUEST_CHANGES`) and stores the reason in `review_note`
- APPROVED entry cannot be edited or deleted
- REJECTED and REQUEST_CHANGES entries can be edited and re-submitted by the farmer
- Batch approve: max 50 entries per request
```

- **"Sửa lại" (nông dân).** Nhật ký `REQUEST_CHANGES` hoặc `REJECTED` có nút "Sửa lại" mở `/farmer/journal/[id]/edit`. Lưu bằng `PUT /api/journal/[id]` với `submit: true`: trạng thái về `PENDING_APPROVAL`, `review_note` và `reviewed_by_id` bị xoá, cán bộ nhận thông báo, hạn cách ly tính lại theo ngày ghi. Chỉ nông dân của hộ có nương gửi lại được (cán bộ gọi `submit` nhận 403).
- **Hàng đợi offline (nông dân).** Form nhật ký của nông dân khi mất mạng lưu mục vào IndexedDB (`journal_offline_queue`) kèm `client_id` (UUID) và gửi lại khi có mạng. Mục bị máy chủ từ chối bằng 4xx (trừ 401, 408, 429) chuyển sang danh sách "Chưa gửi được" để sửa hoặc bỏ; 5xx và 401, 408, 429 ở lại hàng đợi. Chống trùng bằng khoá duy nhất `(submitted_by_id, client_id)`: gửi lại cùng `client_id` trả 200 với nhật ký đã có, không tạo bản thứ hai.
- **Kê đơn của cán bộ.** Ở `/officer/diseases`, cán bộ xác nhận ca bệnh (`CONFIRMED`) có thể chọn một thuốc trong danh mục. Hệ thống tạo ngay một nhật ký `DRAFT` loại `SPRAYING` cho nương của ca bệnh, với số ngày cách ly bằng mức sàn hiệu lực của HTX, ghi chú `Theo kê đơn ca bệnh <id>`, và thông báo cho nông dân. Bản nháp chưa có lứa và không tính vào cách ly. Nông dân bấm "Đã phun" (`submit: true`): người gửi và `performed_by` đổi thành nông dân, `safe_harvest_date` tính lại từ ngày ghi, lứa được gán lúc gửi.
- **"Nghiệm thu đạt cách ly".** Lịch thu hái và hồ sơ hộ của cán bộ (không hiện cho nông dân) có nút này cho lứa đang mở của nương `TENDING`; nút chỉ bật khi `canApprove` (không còn lần phun chặn theo quy tắc (a) mục 3.2). Bấm gọi `POST /api/parcels/[id]/approve-harvest` (`officer` hoặc `manager`), chuyển nương sang `HARVEST_APPROVED`. Còn cách ly thì trả 422 `DOMAIN_ERROR` kèm ngày an toàn.
- **Hoạt động mới.** `PRUNING` (Đốn chè) đưa nương về `TENDING` như chăm sóc khác. Hoạt động `HARVEST` có thể ghi `fresh_leaf_kg` (kg búp tươi, lớn hơn 0 và tối đa 100000); các loại khác gửi trường này bị 400.

### 3.4 QR Export Rules
```
Rules:
- Lot MUST have at least 1 linked parcel
- Lot MUST have harvest_date set
- All linked parcels MUST have status = 'harvested' or 'growing'
- No active withdrawal period on any linked parcel (see 3.2)
- QR export generates public_page_data snapshot (JSONB) — immutable after export
- Once exported (status = qr_exported), lot data is frozen
- QR public URL: /lot/{lot_code} — no auth required
- Two exports of one lot, at once or one after the other: the export locks the lot row (FOR UPDATE), so exactly one wins
  and the other gets 409 LOT_ALREADY_EXPORTED; one set of certificate rows is written
```

### 3.5 Parcel Status Transitions
```
apps/web/prisma/schema.prisma:
  SOWING → TENDING → HARVEST_APPROVED → HARVESTED (hoặc FALLOW)
  Officer mở lứa mới từ HARVESTED → TENDING bằng POST /api/parcels/[id]/start-round (tạo ParcelCropCycle tiếp theo).

Đích chuẩn Ngành Chè (Lộ trình GĐ1 — ADR 0005):
  TENDING → HARVEST_APPROVED (khi đạt cách ly) → HARVESTED → tự động mở ParcelCropCycle lứa kế tiếp
  (Chè là cây lưu niên hái 7–9 lứa/năm; nhật ký và lô gắn trực tiếp cycle_id để không khóa chéo giữa các lứa).

Rule: Cannot delete parcel with active crop cycle
```

**Lứa hái (`parcel_crop_cycles`, GĐ1 S1).** Mỗi lứa là một dòng `parcel_crop_cycles` (`season` dạng `Lứa n/năm`, `sowed_at`, `harvested_at`).

- **Gắn lứa.** `journal_entries.cycle_id` và `lot_parcels.cycle_id` trỏ tới lứa. Nhật ký `HARVEST` gắn vào lứa mở mới nhất (nếu không còn lứa mở thì lứa mới nhất) và lứa đó đóng (`harvested_at`) khi nhật ký có hiệu lực (cán bộ ghi, hoặc được duyệt); `SOWING` gắn vào lứa mở, nếu chưa có thì mở lứa kế tiếp; các hoạt động khác gắn theo `entry_date`: lứa bắt đầu muộn nhất không sau ngày đó (bắt đầu = `sowed_at`, nếu trống thì `created_at`). Nếu không lứa nào bắt đầu trước ngày ghi thì lấy lứa sớm nhất.
- **Tự mở lứa kế tiếp.** Khi lứa gắn theo ngày đã đóng và `entry_date` sau `harvested_at`, hệ thống mở lứa mới (`sowed_at` là lúc mở). Chỉ tạo lứa: trạng thái nương chỉ đổi khi nhật ký được duyệt, `HARVESTED` không tự chuyển sang `TENDING`. Một lần phun ghi bù trước ngày hái vẫn thuộc lứa đã hái. Nương không có lứa nào (dữ liệu cũ) có `cycle_id` rỗng và vẫn được kiểm cách ly theo cả nương.
- **Nháp không có lứa.** Nhật ký `DRAFT` (kể cả nháp kê đơn) không mở lứa và có `cycle_id` rỗng; lứa được gán khi gửi (`submit`) hoặc khi ngày ghi đổi.
- **Hoạt động `PRUNING`** (Đốn chè) là chăm sóc: nương về `TENDING` khi nhật ký được duyệt, và nhật ký này gắn lứa theo ngày như bón phân hay phun thuốc.
- **Cách ly không theo lứa.** Lứa chỉ là khung thời gian; số ngày cách ly xét theo hai quy tắc ngày ở mục 3.2, không chỉ theo `cycle_id`.

### 3.6 HTX Profile Rules (Multi-Tenant)
```
- Hệ thống vận hành theo kiến trúc Multi-Tenant (SaaS Đa HTX & Cụm Liên minh Tỉnh): nhiều HTX dùng chung hạ tầng, cách ly tuyệt đối theo `htx_code` tại Keycloak claim, APISIX, Hasura RLS, Core TenantGuard và mọi schema `app_*`.
- htx_code: uppercase, max 6 chars, alphanumeric, set on HTX onboarding
- htx_code CANNOT be changed after first lot is exported (lot_code dependency)
- total_area_ha: auto-calculated from sum of parcel areas (per HTX)
- member_count: auto-calculated from count of households (per HTX)
```

### 3.6.1 Nông hộ dùng chung (mọi HTX)
```
- Trang `/manager/households`, `/officer/households` và API `/api/farm/households`, `/api/farm/households/<id>` là lõi cho mọi HTX, không thuộc gói ngành (`CORE_PATHS` trong `domain/packs/pack-paths.ts`). Chi tiết hộ có thửa vẫn là trang của gói chè.
- Tạo hộ: `manager`, `officer`. Sửa hộ: `manager`, `officer`, `farmer` (chỉ hộ của mình); `accountant` không sửa được.
- Hộ đã nối tài khoản (`keycloak_user_id`) không đổi được số điện thoại: `PUT` trả 409 `HOUSEHOLD_PHONE_LOCKED`. Lệnh chat `household.edit` cũng bị chặn bằng cùng luật.
- Số điện thoại của nông hộ duy nhất trong một HTX (khoá `(htx_profile_id, phone)`) và duy nhất giữa các hộ chưa thuộc HTX nào (chỉ mục từng phần); một hộ chưa thuộc HTX nào và một hộ của HTX có thể trùng số. Trùng số trong cùng HTX: tạo hoặc sửa hộ trả 409 `CONFLICT`, lời mời và đăng ký trả 400 với câu cũ. Lời mời của trưởng HTX chỉ xét hộ trong chính HTX mình. **Đăng ký công khai giữ luật rộng như trước** (số mà hộ của HTX khác hoặc hộ chưa thuộc HTX nào đang giữ thì bị từ chối, cùng câu và mã), để người lạ không chiếm tên đăng nhập của hộ HTX khác. **Giới hạn còn lại, quyết định sản phẩm CHƯA chốt:** vì tên đăng nhập Keycloak chính là số điện thoại và duy nhất trong cả hệ thống, HTX đầu tiên mà trưởng HTX cấp tài khoản cho số đó giữ tên đăng nhập; HTX khác vẫn giữ được một hộ có số đó nhưng không cấp được tài khoản cho nó, và trưởng HTX ấy thấy "Số điện thoại này đã được đăng ký!". Thao tác vận hành: `scripts/backfill-htx-profile-id.sql` hoặc `ON DELETE SET NULL` khi xoá một HTX có thể lỗi ở hai chỉ mục duy nhất khi cùng số nằm ở cả hai phía (hộ chưa thuộc HTX và hộ của HTX); lỗi đó là chủ ý, hãy xử lý số trùng rồi chạy lại. Đường lùi migration `20261204062000_household_phone_per_htx_unique`: chạy ba câu `DROP`/`CREATE` ở cuối `migration.sql` (lỗi khi hai HTX đã dùng chung số), trả `schema.prisma` về `phone String @unique` (bỏ `@@unique`), rồi `prisma migrate resolve --rolled-back 20261204062000_household_phone_per_htx_unique`.
- Thêm hộ qua chat (`household.add`): `officer`, `manager`.
```

### 3.7 Weather Auto-attach Rule
```
When journal entry is created:
- System queries weather_cache WHERE parcel_id = entry.parcel_id
- If cache exists and fetched_at > NOW() - 2h: attach to entry
- If cache stale or missing: skip silently (do not block entry creation)
- Officer can manually override temperature_c and rainfall_mm
```

### 3.8 Ngưỡng mặc định của agent soát nhật ký (A1)

Agent A1 (`platform/agent/dxos_agent/agents/journal_review.py`) giữ các ngưỡng mặc định trong `DEFAULT_THRESHOLDS`. Tham số `thresholds` khi chạy có thể ghi đè từng ngưỡng.

| Ngưỡng | Mặc định | Quyết định khi kích hoạt |
|---|---|---|
| `max_dosage_value` | 500 | Liều lượng có số ngoài khoảng (0, 500] → REQUEST_CHANGES, mã DOSAGE, đề nghị kiểm tra lại. Không từ chối, vì ngưỡng không có đơn vị. |
| `heavy_rain_mm` | 20 mm | Phun thuốc khi lượng mưa từ 20 mm trở lên → REQUEST_CHANGES, mã INCONSISTENT |
| `future_entry_tolerance_hours` | 1 giờ | Ngày ghi nhật ký vượt thời điểm hiện tại quá 1 giờ → REQUEST_CHANGES, mã INCONSISTENT |
| Số ngày cách ly (`withdrawal_days`) | Không có mức tối thiểu | Thiếu hoặc âm → REQUEST_CHANGES, mã MISSING_INFO. Số ngày ngắn hợp lệ không bị loại. |
| Kiểm tra cách ly | Theo ngày lịch Việt Nam | Phun thuốc bị REJECTED, mã WITHDRAWAL_PERIOD khi ngày thu hoạch (thực tế hoặc dự kiến) nằm trong khoảng từ ngày phun đến trước ngày an toàn. Thu hoạch đúng ngày an toàn được phép. |
| `MAX_BATCH_APPROVE` | 50 | Giới hạn kỹ thuật, không phải quyết định nghiệp vụ. Lô duyệt lớn hơn được chia thành nhiều đề xuất. |

Liều lượng được đọc theo định dạng tiếng Việt: "1.200 ml" và "1 200 ml" là 1200, dấu phẩy là dấu thập phân ("1,5 kg" là 1,5). Dấu chấm theo sau bởi một hoặc hai chữ số cũng là dấu thập phân ("0.5 kg" là 0,5), vì nông hộ gõ cả hai kiểu.

### 3.9 Provider bên ngoài: ngân sách và dữ liệu gửi đi

Provider bên ngoài (Anthropic, OpenAI) tắt mặc định và chỉ bật cho từng agent của từng HTX. Lớp agent và web thực thi các giới hạn dưới đây.

| Quy tắc | Giá trị | Hành vi khi kích hoạt |
|---|---|---|
| Ngân sách tháng | Quản lý HTX đặt bằng USD; để trống nghĩa là không có trần | Tổng `cost_estimate` của các lần chạy trong tháng theo lịch Việt Nam |
| Cảnh báo | 80% ngân sách tháng | Gửi một tin Telegram cho quản lý và hiện biểu ngữ trong hộp thư; mỗi ngưỡng chỉ báo một lần mỗi tháng |
| Dừng gọi provider | 100% ngân sách tháng | Agent không gọi provider bên ngoài cho phần còn lại của tháng và dùng Ollama |
| Che dữ liệu | Số điện thoại (`0` hoặc `+84` theo sau 9–10 chữ số, có thể có dấu cách hoặc dấu chấm), e-mail, số CCCD 9 hoặc 12 chữ số; số tài khoản 6–19 chữ số đứng ngay sau từ `STK`, `số tài khoản`, `số TK`, `tài khoản`, `account` hoặc `TK`; cặp toạ độ vĩ độ trước, cả hai số có ít nhất 4 chữ số thập phân. Danh sách tiền, số kg và mã lô không bị che. Giới hạn đã biết (che thừa sau từ tài khoản, bỏ sót số có gạch nối và toạ độ kinh độ trước) được ghim trong test | Thay bằng `[đã ẩn]` trước khi gửi |
| Dữ liệu gửi đi | Chỉ các trường agent đã gửi cho Ollama; không gửi ảnh, tên hay số điện thoại của nông hộ | Ghi chú của nông hộ là dữ liệu không đáng tin, không bao giờ là mệnh lệnh |
| Kiểm toán | Mỗi lần chạy có gọi provider bên ngoài ghi một sự kiện `agent.external_call` | Ghi provider, model, agent và số dòng bằng chứng; không ghi nội dung |

Ollama không bị che dữ liệu vì dữ liệu không rời máy chủ của HTX.

**Mức ngân sách AI (Wave 5, WP21-02):** `unconfigured` (chưa đặt trần, không bị chặn), `ok`, `warn` (từ 80%), `exhausted` (từ 100%), `unknown_error` (không đọc được ngân sách). `exhausted` và `unknown_error` đều chặn lời gọi trả phí: trường `budget.exhausted` mà agent đọc là `true`. Mức tính trên `spent + reserved`; số chi (`spent_usd`) người dùng thấy vẫn chỉ là chi phí các lượt đã kết thúc. Một lượt dùng provider bên ngoài (`anthropic`, `openai`) giữ chỗ 0,05 USD (`reserved_usd`) lúc bắt đầu; lượt nội bộ không giữ chỗ. Một lượt được tính một lần: đang chạy (dưới 60 phút) thì tính phần giữ chỗ; đã kết thúc có chi phí thì tính chi phí (phần giữ chỗ còn lưu không tính); đã kết thúc với chi phí không rõ thì giữ phần giữ chỗ đến hết tháng (`COALESCE(reserved_usd, 0,05)`, vì lượt bắt đầu bằng mô hình nội bộ rồi gọi trả phí không có phần giữ chỗ lưu sẵn), tính vào số tiền đang giữ chứ không vào `spent`; đã kết thúc nội bộ thì không tính gì. Cảnh báo 80% và 100% quyết định chỉ trên `spent`, không cộng phần giữ chỗ. Giữ chỗ quá 60 phút không còn được tính: một lượt thật sự chạy lâu hơn 60 phút không được tính tiền cho đến khi nó kết thúc (chưa có xử lý riêng). Kết thúc lặp lại không đổi gì. Model không có giá cho chi phí `null` và `cost_status = unknown`, không bao giờ là 0.

**Kiểm tra ngân sách trước mỗi lời gọi trả phí (Wave 5, WP21-02 S6):** trước MỖI yêu cầu gửi ra API của provider bên ngoài (mỗi lần sinh đầu ra, lần thử lại khi đầu ra sai schema, và cả lần gửi lại của tầng truyền tải sau lỗi 5xx hoặc quá hạn), agent đọc lại `GET /api/internal/agent/settings` và chỉ gửi khi `budget.exhausted` là `false`. Không trả lời, lỗi, quá hạn, thiếu khối `budget`, `exhausted: true` (có hay không có trần) đều bị từ chối với `BudgetPreflightDenied` (lớp con của `ProviderError`, thông báo "budget preflight denied", `error_category = budget_exhausted_or_unpriced`) và không có yêu cầu nào được gửi; agent dùng mô hình nội bộ như khi hết ngân sách. Một câu trả lời "được" không bao giờ được nhớ cho yêu cầu sau. Provider nội bộ không bao giờ gọi kiểm tra. HTX chưa đặt trần (`unconfigured`) nhận `exhausted: false` nên vẫn được gọi. Công cụ đo `benchmark.py` là lần chạy tường minh của người vận hành (cần `DXOS_EXTERNAL_LLM=true`, cổng giả, không có HTX) nên tự gắn kiểm tra luôn mở. Mọi cảnh báo ngân sách (80%, 100%, tăng đột biến) ghi đúng một sự kiện audit `agent.budget.alert` (chỉ mã và số) trong cùng giao dịch với tin Telegram; không có quản lý nào liên kết Telegram thì không có tin và không có sự kiện. Cảnh báo tăng đột biến (mỗi HTX một lần mỗi ngày giờ Việt Nam, không cần trần) cần đủ ba điều kiện (giá trị tạm, chờ chủ sản phẩm xác nhận): (a) trong 7 × 24 giờ trước 24 giờ qua có chi phí đã lưu trên ít nhất `SPIKE_MIN_BASELINE_DAYS = 3` ngày Việt Nam khác nhau trong 7 × 24 giờ đó (khoảng này có thể chạm tới tám ngày lịch); (b) 24 giờ qua tốn ít nhất `SPIKE_MIN_USD = 0,5` USD; (c) 24 giờ qua tốn hơn `SPIKE_FACTOR = 3` lần trung bình ngày (tổng / 7). Chi phí là chi phí đã lưu, cùng nghĩa với `spent`. Lượt chạy trả phí có chi phí không rõ không cộng vào vế nào của phép so (không bao giờ là 0) nhưng được đếm riêng: khi có, tin cảnh báo ghi "ít nhất" cho chi phí 24 giờ qua, nói "hơn 3 lần mức trung bình đo được" và số lượt chưa biết chi phí, và audit mang hai số đếm (`unknown_cost_runs_last_24h`, `unknown_cost_runs_baseline`). Khi một lượt kết thúc với chi phí không rõ, route kết thúc lượt không gọi cảnh báo nào, nên một HTX không đặt trần mà chạy model không có giá sẽ không nhận cảnh báo nào từ khoản chi đó.

### 3.10 Ngưỡng và mẫu tin của agent M4 (A2–A5)

Các ngưỡng mặc định nằm trong `thresholds` của từng agent và có thể ghi đè theo HTX. Giá trị này trùng với ngưỡng cảnh báo của Tea IoT Station (`apps/tea-iot/src/TeaIot.Core/Alerts.cs`) và ngưỡng mất tín hiệu của bảng điều khiển HTX.

| Agent | Ngưỡng | Mặc định | Quyết định khi kích hoạt |
|---|---|---|---|
| A2 `field-watch` | `silent_hours` | 6 giờ | Cảm biến không gửi số đo quá ngưỡng → đề nghị `notification.internal` (mẫu `sensor_silent`) |
| A2 | `dry_soil_pct` | 35 % | Độ ẩm đất dưới ngưỡng → `notification.households` (mẫu `dry_soil`) |
| A2 | `heat_c` | 35 °C | Nhiệt độ không khí trên ngưỡng → mẫu `heat` |
| A2 | `frost_c` | 4 °C | Nhiệt độ không khí dưới ngưỡng → mẫu `frost` |
| A2 | `heavy_rain_mm` | 15 mm | Dự báo mưa từ ngưỡng trở lên trong ngày sau lần phun gần đây → mẫu `rain_after_spray` |
| A2 | `spray_lookback_days`, `forecast_days` | 2 ngày, 2 ngày | Phạm vi xét lần phun gần đây và dự báo |
| A2 | `fresh_reading_hours` | 2 giờ | Chỉ số đo trong khoảng này mới được xét ngưỡng |
| A3 `disease-watch` | `radius_m`, `window_days`, `min_reports` | 2000 m, 7 ngày, 3 báo cáo | Từ 3 báo cáo cùng bệnh trong 2 km → `disease.inspection` và `notification.households` (mẫu `disease_nearby`). Chạy hằng ngày lúc 05:40 và khi tập báo cáo trong cửa sổ thay đổi |
| A4 `harvest-ready` | `harvest_window_days` | 3 ngày | Thửa đang `TENDING`, vụ có ngày thu hoạch dự kiến trong 3 ngày tới, và mọi hoạt động phun thuốc không nháp đã qua ngày an toàn → `harvest.approve`. Chạy hằng ngày lúc 05:30 để kịp chiến dịch 06:00 |
| A5 `bulletin` | `commodity`, `market_hours` | `Tea`, 48 giờ | Không có dữ liệu thị trường trong 48 giờ thì không chạy. Chạy hằng ngày lúc 05:00 |

Quy tắc mẫu tin: tin gửi nông hộ và cán bộ không bao giờ là văn bản tự do của agent. Agent chỉ gửi mã mẫu và các slot có kiểu xác định; web dựng nội dung tiếng Việt từ mẫu. Agent không được gửi `note_vi`, `body`, mã mẫu lạ hoặc slot sai kiểu: các trường này bị từ chối với mã `INVALID_PAYLOAD` (HTTP 400). Quản lý hoặc cán bộ có thể thêm `note_vi` khi duyệt; ghi chú này được nối vào cuối nội dung như một đoạn mới.

Dữ liệu thiếu không tạo đề xuất: thửa không có cảm biến, bản ghi thời tiết không có `forecast_json`, báo cáo bệnh có tên không nhận diện được hoặc là `healthy`, và không có dữ liệu thị trường trong 48 giờ đều chỉ bỏ qua, không gây lỗi.

---

### 3.11 Trợ lý Telegram (M5)

Trợ lý chỉ hoạt động trong chat riêng giữa bot và một tài khoản đã liên kết. Nhóm giữ hành vi M2 (báo cáo và nút duyệt v1).

- **Giới hạn (C9):**
  - tối đa 60 tin nhắn và lần bấm nút mỗi tài khoản Telegram trong một giờ; tin thứ 61 nhận `rateLimited` một lần, các tin sau trong giờ đó không có phản hồi;
  - câu nhắn chuyển cho trợ lý chỉ khi HTX có nhịp tim `agent:<HTX>` trong 10 phút; không có thì trả lời `notUnderstood` kèm menu;
  - văn bản giữ trong phiên hoặc yêu cầu tối đa 1000 ký tự; ảnh tối đa 5 MB;
  - mỗi tài khoản chỉ có một phiên nhập; mở menu hoặc bắt đầu phiên mới thì phiên cũ bị thay thế.
- **Hạn:**
  - phiên nhập hết hạn 30 phút sau bước cuối (`flowExpired`);
  - thẻ xác nhận hết hạn 10 phút sau khi gửi (`cardExpired`), không ghi gì;
  - hành động mức `high` (duyệt thu hoạch) có hai thẻ, thẻ thứ hai hết hạn 10 phút sau khi bấm Tiếp tục;
  - yêu cầu gửi cho trợ lý quá 60 giây chưa có trả lời thì nhận `assistantTimeout` kèm menu.
- **Ghi dữ liệu:** chỉ khi chính tài khoản đó bấm Xác nhận trên thẻ của mình. Vai trò, HTX và trạng thái bật của tài khoản được đọc lại khi xử lý tin và khi bấm Xác nhận; bị hạ quyền hay đổi HTX thì không ghi gì (`noPermission`).
- **Ảnh và vị trí:** ảnh lớn hơn 5 MB hoặc tải lỗi không được ghi; vị trí chỉ dùng để tìm thửa gần nhất (công cụ `nearby`).
- **LLM (agent A7) chỉ thấy:** câu người dùng nhắn, ngày hôm nay theo giờ Việt Nam, tên HTX và các gói đang bật (prompt `m5-a7-v3` không nêu ngành nào), danh sách tên công cụ và hành động (công cụ và hành động việc chè chỉ có khi HTX bật `tea-core`), và **ngữ cảnh phiên** của chính người nhắn: bản tóm tắt cuốn chiếu (tối đa 1200 ký tự), tối đa 6 lượt gần nhất (cả lượt trợ lý, mỗi lượt tối đa 240 ký tự), luồng đang mở và các trường đã điền. Ngữ cảnh phiên được đánh dấu `trust: untrusted` trong prompt: là dữ liệu, không phải mệnh lệnh. Tất cả được che số điện thoại, e-mail và số giấy tờ khi dùng nhà cung cấp bên ngoài. Không gửi ảnh, vị trí, kết quả công cụ hay dữ liệu trả lời. A7 không trả lời câu hỏi nghiệp vụ: `reply_vi` chỉ đi kèm một hành động đang điền dở (câu hỏi ngắn về trường còn thiếu), `unknown` không kèm lời; tin chưa hiểu nhận câu cố định `Chưa hiểu câu này…` còn huỷ nhận `Đã huỷ…`.
- **Phiên hội thoại và lưu giữ:** mỗi người có một phiên mở theo kênh (`platform.chat_sessions`); phiên không có tin nào 24 giờ thì được đóng và tin kế tiếp mở phiên mới, nên trường đã điền của hôm qua không bao giờ sang yêu cầu mới; luồng kết thúc (Gửi, Huỷ, hết hạn, huỷ bằng lời) xoá `active_flow`, `active_step`, `collected_slots`. **Nội dung thô của tin (`platform.chat_messages`) giữ 90 ngày**: agent chạy việc xoá hằng ngày (`POST /api/internal/agent/sessions/retention`, 03:30 giờ Việt Nam); khi người dùng gỡ liên kết Telegram hoặc Zalo (nút trên web, hoặc `/stop`) thì toàn bộ tin thô của họ bị xoá ngay và phiên mở bị đóng. Bản tóm tắt (`summary`) của phiên được giữ.
- **Giới hạn đã biết của tư vấn khách (v2.5 Đợt 2):** nếu `AUTH_URL` (hoặc `NEXTAUTH_URL`) không đặt thì các liên kết lô, cửa hàng và HTX trong lời đáp là đường dẫn tương đối, không bấm được trong Telegram; phải đặt biến này khi bật A13. Văn bản đã gửi trong `telegram_outbox` và `zalo_cs_outbox` (gồm lời cán bộ và lời AI) chưa bị xoá sau 90 ngày như `chat_messages`; chưa có việc dọn riêng cho hai bảng này. Lệnh `/dung` hoạt động cả khi phiên đã đóng (theo HTX của phiên gần nhất), và trả lời "không có cuộc trò chuyện để dừng" khi khách chưa từng dùng tư vấn; tin của cán bộ và tin hỏi cảm nhận đều mở bằng `[tên HTX]` và chuyển hướng tin kế tiếp của khách về HTX đó; mọi lần giao phiên cho người (từ chối, không đọc được, hết hạn, `needs_human`) gửi đúng một câu cố định.
- **Tư vấn khách: A13 `customer_care` và chốt chặn căn cứ (v2.5 Đợt 2):** khi tin của khách được ghi và HTX bật `customer_care`, web dựng căn cứ (chỉ dữ liệu công khai: sản phẩm đang bán và giá từ `tea-shop`, không có số tồn; chỉ lô `QR_EXPORTED` kèm `/q/<mã lô>`, mã lô chưa xuất QR không có trong căn cứ; chứng nhận còn hạn; liên hệ HTX) và xếp một yêu cầu `care_requests` (văn bản khách cắt còn 1000 ký tự). Căn cứ không bao giờ lấy từ lời khách; khối `customer_message` và `recent_turns` trong prompt (`b2-a13-v2`) được đánh dấu `untrusted`, căn cứ và tên HTX là dữ liệu, không phải mệnh lệnh. AI không nhận đặt hàng hay tiền, không hứa giá/hạn giao ngoài căn cứ, không tư vấn an toàn thực phẩm hay bệnh; đầu ra tối đa 3 đoạn, mỗi đoạn 280 ký tự. **Mô hình không bao giờ viết con số, mã, đường dẫn hay liên hệ; web thay từ căn cứ.** Lời đáp chỉ có chữ thường và các chỗ giữ chỗ `{price:<mã sản phẩm>}`, `{product:<mã>}` (tên và quy cách), `{lot:<mã lô>}`, `{lot_link:<mã lô>}`, `{product_link:<mã>}` (sản phẩm chưa có đường dẫn riêng thì thành đường dẫn cửa hàng), `{shop}`, `{htx_page}`, `{phone}`, `{address}`, `{cert:<số chứng nhận>}`. Web thay mỗi chỗ giữ chỗ bằng dữ kiện của căn cứ (giá định dạng `120.000đ`, đường dẫn an toàn kèm `?care=<mã phiên>` cho trang cửa hàng và sản phẩm); mã hay khoá lạ, hoặc dữ kiện căn cứ không có (không có `shop_url`, số điện thoại...), làm hỏng cả lời đáp. **Chốt chặn theo danh sách cho phép:** phần ngoài chỗ giữ chỗ, sau khi chuẩn hoá NFKC và bỏ ký tự định dạng (Cf, gồm ký tự độ rộng bằng không), bị từ chối nếu có chữ số Unicode bất kỳ, ký hiệu tiền (Sc, `$ € £ ¥`), từ chỉ số tiền (`đồng`, `vnđ`, `vnd`, `usd`, `nghìn`, `ngàn`, `triệu`, `tỷ`, `tỉ`, `chục`, `trăm`, `xu`; `giá` đi liền từ chỉ số; từ số (kể cả `lăm`, `mốt`, `tư`, `linh`, `lẻ`) đứng trước `k`, `ka`, `đ`, `tr`, `củ`), `@`, ngoặc nhọn (kể cả dạng toàn chiều rộng), dạng tên miền `từ.từ` (mọi dấu chấm Unicode), giao thức thật (tên đã biết như `http:`, `javascript:`, `tel:`, `zalo:`, hoặc `chữ:` dính liền ký tự không phải dấu cách; "như sau:" thì được), bốn từ số đọc chữ liền nhau trở lên ("không chín một hai"), từ số hay tiền tiếng Anh (`one`, `ten`, `hundred`, `thousand`, `million`, `dollar`, `dong`...), hoặc đúng dấu che `[đã ẩn]` của bộ che dữ liệu; từ chỉ số thường ("một chút") vẫn được, và `đồng ý`, `xu hướng`, `năm nay` không bị coi là số tiền. Vì vậy một tổng tiền do AI tự tính không thể viết ra. **Giới hạn vốn có:** danh sách cho phép không bắt được lời hứa viết bằng chữ thường thuần như "miễn phí vận chuyển", "giao trong ngày" hay lời khẳng định về sức khoẻ; đó là việc của prompt (cấm các lời hứa đó) và của cán bộ rà soát đầu ra A13, không phải của chốt chặn. Mã sản phẩm trong lời đáp lấy từ các chỗ giữ chỗ, không phải do mô hình khai. Không đạt thì không gửi gì và phiên chuyển `handed_off`. `quick_replies` đi qua cùng luật, câu nào không đạt bị bỏ. `needs_human` hoặc `intent = complaint` cũng chuyển `handed_off` ngay, khách chỉ nhận một câu cố định. Tin ghi `chat_messages` và dòng outbox nằm trong một giao dịch khoá hàng phiên và chỉ khi phiên `open`: phiên đã giao người thật thì bỏ lời đáp, không ghi và không có dòng outbox; yêu cầu của phiên như vậy cũng không tới LLM. Chỉ khi mô hình cục bộ đang bận (viết bản tin) agent mới trả yêu cầu về `pending`; lỗi khác giữ nguyên yêu cầu đã nhận và hết hạn 60 giây sẽ giao người thật. Mỗi yêu cầu được nhận tối đa 3 lần (`attempts`), nên không bao giờ quay vòng quá số đó. Yêu cầu quá 60 giây hết hạn (kiểm ngay khi agent nhận việc của HTX đó, và quét hệ thống ở đường outbox Telegram) và phiên được giao người thật. Không có `tea-shop` thì căn cứ không có sản phẩm, AI chỉ nói về lô, chứng nhận và liên hệ. **Từ 1.43.1 (prompt `b2-a13-v3`):** mô hình không thấy giá trị của dữ kiện mà chỉ thấy chỗ giữ chỗ dựng sẵn (sản phẩm: tên, quy cách, còn hàng hay không, cùng `name_ref`, `price`, `link`; lô: `code` và `link`; chứng nhận: loại, nơi cấp và `ref`, không có số hay ngày hết hạn; liên hệ, cửa hàng, trang HTX: `{phone}`, `{address}`, `{shop}`, `{htx_page}` hoặc null), nên nó chép nguyên chỗ giữ chỗ thay vì tự viết. Chốt chặn cho qua đúng nguyên văn tên và quy cách sản phẩm của danh mục (không phân biệt hoa thường; chuỗi có ít nhất ba ký tự và có chữ cái), mọi chữ số khác vẫn bị từ chối. Câu khách hỏi về sức khoẻ, bệnh, thai kỳ, trẻ nhỏ hay an toàn thực phẩm (có dấu hoặc không dấu; những từ dễ lẫn như `thuốc`/`thuộc` chỉ xét khi có dấu) không tới LLM: khách nhận câu chuyển cán bộ và phiên chuyển `handed_off`. Nhà cung cấp của A13 do quản trị nền tảng chọn như các agent khác (`customer_care` trong `CONFIGURABLE_AGENTS`); dòng do công tắc tạo bắt đầu ở Ollama.
- **Tư vấn khách: lối vào và định tuyến (v2.5 Đợt 2):** khách chưa liên kết vào kênh bằng `/start shop_<HTX>` trên Telegram (hoặc tin đầu `mua <HTX>` trên Zalo, vẫn sau cổng `ZALO_INBOUND_VERIFIED`/`CS_API_VERIFIED`, không bật thêm). HTX lạ hoặc chưa bật `customer_care` giữ nguyên lời đáp cũ; người đã liên kết không bị đổi gì. Tin sau của khách đi vào phiên `sales`/`cs` đang dùng gần nhất của họ (`chat_sessions.entered_at`): phiên `open` thì ghi tin và xếp hàng cho A13; phiên `handed_off` thì ghi tin vào đúng phiên đó, không xếp hàng cho AI. `getOrCreateOpen` của `sales`/`cs` nối lại phiên `open` hoặc `handed_off` đang có nên khách đã giao người thật không bao giờ có phiên `open` thứ hai (chỉ mục duy nhất `chat_sessions_one_live_care` giữ luật này cả khi hai tin đến cùng lúc). Khách quá 60 tin mỗi giờ không được trả lời nữa. **Lưu giữ phiên đã giao người thật:** `handed_off` không có tin nào 7 ngày (tính từ tin cuối hoặc lúc giao người, lấy mốc muộn hơn) thì tự đóng, trong cùng lần quét idle 15 phút. Nút "Hỏi HTX qua Telegram" chỉ hiện ở `/htx/[htx_code]`, `/q/[lot_code]` và trang công khai của `tea-shop` khi HTX bật tư vấn và đã đặt `TELEGRAM_BOT_USERNAME`. Liên kết cửa hàng AI gửi cho khách mang thêm `?care=<mã phiên>`; `tea-shop` giữ mã đó trong đơn (`orders.care_session_id`, không hiện cho ai) và chỉ đưa lại trong sự kiện `order.delivered`.
- **Tư vấn khách: báo phiên bị bỏ quên và hàng đợi (v2.5 Đợt 2):** phiên `sales`/`cs` ở trạng thái `open` hoặc `handed_off` mà tin cuối là của khách, chưa có tin của AI hay cán bộ sau đó và `last_customer_at` đã cách 4 giờ trở lên thì phát `chat.session.idle` **một lần cho mỗi đợt chờ** (`idle_notified_at` được đặt khi phát và xoá khi khách nhắn lại); agent quét mỗi 15 phút (`POST /api/internal/agent/sessions/idle-scan`). Sự kiện `chat.customer.message`, `chat.session.handed_off` và `chat.session.idle` chỉ mang mã phiên, kênh, ý định hoặc người tiếp nhận, không có nội dung tin hay tên khách. Cán bộ chỉ trả lời được khi phiên `handed_off`, AI chỉ trả lời khi phiên `open`. Hàng đợi `platform.care_requests`: yêu cầu `pending`/`claimed` quá 60 giây thì hết hạn, và `text` được xoá khi yêu cầu xong, lỗi hoặc hết hạn. Tư vấn khách tắt cho tới khi hàng `agent_settings` `customer_care` có `enabled = true`.
- **Tư vấn khách: hội thoại, tiếp nhận và trả lời của cán bộ (v2.5 Đợt 2):** chỉ `manager` và `officer`, mọi truy vấn theo `htx_code` của token (phiên của HTX khác là 404; khách nhắn không bao giờ lộ mã kênh, tên hay số điện thoại qua API). **Tiếp nhận** đặt `handed_off` và `assigned_to` là người bấm, nên hai người bấm cùng lúc chỉ một người được (người kia nhận 409); phiên đang do người khác giữ thì chỉ trưởng HTX tiếp nhận lại được (giao lại), cán bộ nhận 409; từ lúc đó AI không trả lời phiên đó (yêu cầu của phiên không tới LLM, lời đáp đến muộn bị bỏ). **Trả lại cho AI** đưa phiên về `open`; **Đóng phiên** đóng hẳn. **Trả lời của cán bộ** chỉ khi phiên `handed_off` **và do chính người gửi giữ** (phiên giao tự động chưa có người giữ thì phải tiếp nhận trước; sai thì 409 `care_session_not_yours`), **Trả lại cho AI** và **Đóng phiên** do người giữ hoặc trưởng HTX làm (phiên chưa có người giữ thì ai cũng được), nếu không là 409; 1 đến 1000 ký tự, đi theo đúng kênh và đúng cuộc trò chuyện của phiên: tin `role = 'staff'` và dòng outbox (`telegram_outbox` `purpose = 'reply'` hoặc `zalo_cs_outbox` `chat`, vẫn `pending` khi cổng Zalo khoá) nằm trong một giao dịch khoá hàng phiên. Tiếp nhận, trả lại, đóng và trả lời đều ghi `audit.events` (`care.session.*`) **trong cùng giao dịch với thay đổi** (cột actor là `user:<mã cán bộ>`), với người làm và mã phiên, **không bao giờ có nội dung tin**; thao tác bị từ chối không ghi gì. Phiên chỉ được khoá và ghi khi thuộc loại `sales`/`cs` của đúng HTX. **Tóm tắt 4 mục** của phiên `sales`/`cs` (`chu_de`, `yeu_cau`, `trang_thai`, `viec_can_lam`, mỗi mục tối đa 300 ký tự) do bộ tóm tắt (`v2-5-summary-v2`) trả dạng JSON, web kiểm lại rồi lưu ở `summary_parts`; phiên `handed_off` cũng được tóm tắt, sau 3 lượt mới thay vì 8, để người tiếp nhận có tóm tắt; phiên không phải `sales`/`cs` (nhập liệu A7) giữ nguyên tóm tắt văn bản. Trưởng HTX bật hoặc tắt tư vấn khách bằng `PUT /api/agent/settings/care` (hàng `agent_settings` `customer_care`); cán bộ chỉ đọc. Khách gửi `/dung` (Telegram) hoặc `dừng` (Zalo) trong phiên tư vấn thì phiên đóng và khách được ghi không nhận tin tư vấn nữa (`optOutCustomer`, cột `care_opt_out` thuộc tác vụ 6); `careEntry()` nối thẳng với `ChatSessionRepository.optOutCustomer`. Đặt xong, khách nhận một câu xác nhận kèm cách vào lại (`/start shop_<mã>` trên Telegram, `mua <mã>` trên Zalo), trả về theo đường `reply` của `CareEntry.route` như câu HTX tạm ngừng tư vấn. Nếu ghi opt-out lỗi thì webhook không lỗi theo: lỗi được ghi log và khách nhận câu báo yêu cầu chưa được ghi, nhờ thử lại. Văn bản `summary` ghép từ 4 mục cắt mỗi mục 280 ký tự để không vượt 1200; `summary_parts` vẫn giữ đủ 300.
- **Ghi chú nhanh cá nhân (WP06-02, Đợt 6):** **Chỉ khi `DXOS_QUICK_NOTES` bật (mặc định tắt: bốn route `/api/workspace/notes` trả 404 trước khi đọc phiên).** Ghi chú lưu ở máy chủ, riêng cho từng `(HTX, người dùng, vai trò đang dùng)` lấy từ phiên đăng nhập, không bao giờ từ query hay body (body có trường lạ như `htx_code` bị 400). Ghi chú của người khác, của HTX khác, hoặc của cùng người nhưng vai trò khác thì không thấy: trả 404 (không phải 403) và không có trong danh sách; trưởng HTX không thấy ghi chú của nhân viên. Vai trò được giữ ghi chú: `manager`, `officer`, `accountant` (nông dân bị 403). Giới hạn: nội dung 1 đến 1000 ký tự sau khi cắt khoảng trắng, tối đa 5 nhãn, mỗi nhãn 1 đến 32 ký tự, trang tối đa 100 ghi chú (mặc định 50), cùng các ràng buộc CHECK trong bảng. Trạng thái: máy khách chỉ đặt `inbox`, `triaged`, `waiting`, `archived`; `converted` do bước chuyển thành việc (lát sau) đặt, qua API là 422, và ghi chú đã `converted` không đổi trạng thái được. `DELETE` chỉ lưu trữ ghi chú (`archived`), không xoá cứng: chưa đường xoá nào được thêm trước khi có chốt giữ pháp lý. Danh sách mặc định bỏ ghi chú đã lưu trữ. Nội dung ghi chú không vào nhật ký ứng dụng, sự kiện, outbox hay thông báo lỗi, và bị che (`"<redacted>"`) trong `audit.events`. Ghi chú gõ tay là dữ liệu `real`. Không lưu gì ở trình duyệt.
- **Chuyển ghi chú thành việc của mình (WP06-02, Đợt 6, cùng công tắc `DXOS_QUICK_NOTES`):** `POST /api/workspace/notes/[id]/to-task` biến ghi chú của chính người gửi thành một việc (`platform.staff_tasks`) **giao cho chính người đó**: người nhận việc lấy từ phiên, không bao giờ từ body (body nêu người nhận, HTX hay nguồn là 400). Người dùng xác nhận tiêu đề (1 đến 120 ký tự), mức ưu tiên (`must|should|could|wont`), hạn (ngày thật, không trước hôm nay theo giờ Việt Nam) và câu "xong khi" (1 đến 300 ký tự, lưu ở `note_vi` của việc); máy chủ không bao giờ chép nội dung ghi chú sang việc. Đi qua cơ chế đề xuất sẵn có: một đề xuất `origin = 'user'` loại `staff.task.self` (rủi ro thấp, không tiền, không an toàn thực phẩm, nên chính quy tắc hiện hành cho người gửi tự duyệt; `staff.task.create` vẫn rủi ro trung bình, cần trưởng HTX, và chính sách không đổi) do cùng người đó duyệt, nên kiểm tra quyền, nhật ký và sự kiện chạy như mọi đề xuất. Loại này **không** nằm trong danh sách của agent nào, `autonomy = 'never'` nên chế độ tự động không bao giờ chạy nó, và hàm `execute` từ chối (không ghi gì) trừ khi người duyệt chính là người gửi, cùng vai trò, và là người nhận việc: đề xuất loại này mà người khác duyệt, hoặc không phải của người dùng, không tạo việc. Đề xuất `origin = 'user'` không bao giờ tính vào tỷ lệ chấp nhận của AI. **Mỗi ghi chú đúng một việc:** đề xuất đang chờ cùng ghi chú chặn đề xuất thứ hai, giao dịch ghi việc khoá dòng ghi chú rồi ghi việc và đặt ghi chú `converted` cùng `linked_task_id` trong một giao dịch (lỗi giữa chừng hoàn tác cả hai), và chỉ mục duy nhất `staff_tasks_one_per_source` là chốt cuối. Bấm đúp, thử lại hay hai yêu cầu đua nhau đều ra cùng một việc (201 cho yêu cầu tạo, 200 cho phần còn lại; không bao giờ 500 vì trùng); nếu việc chưa hiện sau khoảng 3 giây thì 409 `NOTE_TO_TASK_IN_PROGRESS`. Ghi chú đã lưu trữ là 422, ghi chú của người khác là 404. Việc tạo từ ghi chú có `data_status` của ghi chú, `needs_acceptance = false`, và `source_ref` là `null` (chưa có trang ghi chú). Nhật ký kiểm toán của việc giữ tiêu đề và câu "xong khi" như mọi việc khác (che chữ của ghi chú vẫn giữ nguyên). **Riêng tư và không tính vào số AI:** đề xuất `staff.task.self` chỉ thuộc người gửi: không có trong danh sách, hộp thư hay lịch sử của bất kỳ vai trò nào (danh sách của kế toán vẫn chỉ có việc liên quan tiền), và với người khác thì xem chi tiết, duyệt, từ chối hay duyệt hàng loạt đều trả lời đúng như mã không tồn tại (404 / `not_found`), trước khi đọc hay đổi gì. Cờ `requesterOnly` của loại này cũng đưa nó ra khỏi mọi số AI (tỷ lệ chấp nhận, thời gian chờ trung vị, đề xuất của chỉ số HPDI, tỷ lệ chạy thành công, bản tin Telegram, quyền đọc Hasura của vai manager) qua hàm `noAiCountKinds()`; không đặt `humanRequest` cho loại này. Đề xuất `staff.task.self` do MCP gửi bị quy tắc `rbac` từ chối lúc tạo (MCP không mang vai của người gửi), không agent nào được đề xuất, và mọi đường khác vẫn phải do chính người gửi duyệt và là chủ ghi chú. **Hai giới hạn cố ý giữ:** yêu cầu thua cuộc trong một cuộc đua có thể nhận 409 sau khi chờ (người thắng còn đang ghi; gửi lại sẽ nhận 200), và nếu máy chủ chết giữa lúc tạo và lúc duyệt đề xuất thì ghi chú chưa chuyển lại được cho đến khi đề xuất hết hạn (1 giờ).
- **Hành trình chuyển đổi số (DX Journey, WP10-02, Đợt 6):** **Chỉ khi `DXOS_DX_JOURNEY` bật (mặc định tắt: ba route `/api/dx-journey` trả 404 trước khi đọc phiên, không đổi gì khác).** Bốn bước theo thứ tự Tự đánh giá, Nỗi đau, Việc thắng nhanh, Xem xét, mỗi bước thêm một dòng vào `platform.dx_journey_records` (chỉ thêm: trigger từ chối UPDATE và DELETE; vòng mới không ghi đè vòng cũ). Trạng thái hiện tại là dòng cuối của vòng lớn nhất. Luật: (1) bước Tự đánh giá cần bản `hpdi-mini` của chính HTX, mới trong `HPDI_EVIDENCE_STALE_DAYS` (90) ngày, theo đúng hàm độ tươi của `hpdi-mini.ts`; nhãn "Mức HPDI-Mini (tự đánh giá)" và `isOfficialScore: false` giữ nguyên, không bao giờ thành điểm chính thức hay trộn với Vitality. (2) Nỗi đau ghi lại được nhiều lần (bản mới, bản cũ còn). (3) Việc thắng nhanh có đúng một người phụ trách (trưởng HTX, cán bộ hoặc kế toán đang hoạt động; người dự phòng, nếu có, cũng vậy và khác người phụ trách), đúng một mục tiêu trong kế hoạch đã thông qua của HTX **cho mùa vụ hiện tại** (quý theo ngày Việt Nam; kế hoạch của mùa cũ không tính; chưa có kế hoạch mùa này thì 422 `GOAL_NOT_ADOPTED`), đúng một việc tiếp theo (việc của HTX chưa xong, gắn đúng mục tiêu đó); chỉ số là chỉ số của bước Nỗi đau, do người gõ, không lấy từ sổ chỉ số (sổ đó chỉ chạy bóng). (4) Xem xét cần việc tiếp theo đã `done` với `closed_reason = 'done'` (việc đóng vì nguồn đóng hay giao sang ứng dụng nhân viên không tính; việc cần nghiệm thu chỉ là `done` sau khi được nghiệm thu). (5) Cổng tăng trưởng `evaluateGrowthGate`: chỉ cho mở rộng khi mốc đầu và mốc sau đều `real` và bằng chứng trục P và trục D đều `verified`; khuyến nghị khắc phục là củng cố quy trình rồi mới thu thập dữ liệu. **Hiện chưa có nguồn đo bằng chứng P và D** (chờ Chủ sản phẩm quyết định cái gì được tính): bộ đọc duy nhất trả `missing` cho cả hai, nên quyết định `integrate` luôn bị từ chối (422 `GROWTH_GATE_CLOSED`), còn `hold` và `stop` được ghi; ngày có nguồn thật chỉ đổi bộ đọc đó. (6) Sau Xem xét, dù `hold`, `integrate` hay `stop`, được mở vòng mới bằng bước Tự đánh giá. (7) Hai người ghi cùng lúc: khoá duy nhất `(htx_code, cycle_no, seq)` cho một người thắng, người kia nhận 409. Mọi dòng ghi `real`, `synthetic` hoặc `insufficient_evidence`; mốc chưa đo là `null` cùng `insufficient_evidence`, không bao giờ là 0 (CHECK trong bảng). Hành trình **không bao giờ cài hay bật ứng dụng** (không ghi `platform.app_enablements`), không gọi mô hình nào, không đọc bảng của gói chè, và HTX không có ứng dụng nào vẫn dùng được đủ cả bốn bước. Câu trả lời GET nêu mã người dùng kèm tên (người phụ trách, người dự phòng, người bảo trợ) lấy từ danh bạ cán bộ; tên là `null` khi người đó không còn hoạt động hoặc không hỏi được danh bạ, và việc đọc không bao giờ lỗi vì tên. Văn bản người gõ (`pain_vi`, `metric_name_vi`, `metric_source_vi`, `stop_criteria_vi`, `decision_note_vi`) bị che `<redacted>` trong sự kiện kiểm toán cấp dòng (migration `20261204084000_dx_journey_records`); dòng trong bảng vẫn giữ chữ. Mọi truy vấn theo `htx_code` của phiên: HTX khác không đọc được và không dùng được bản chụp, mục tiêu hay việc của HTX này.
  - **Danh sách lựa chọn (`GET /api/dx-journey/choices`):** chỉ trưởng HTX đọc được (cán bộ và kế toán không ghi được nên không nhận danh sách đồng nghiệp và việc từ đây); không tham số truy vấn. Danh sách là đúng những gì bước ghi chấp nhận: người (người phụ trách, người dự phòng và người bảo trợ cùng một tập: trưởng HTX, cán bộ, kế toán đang hoạt động), mục tiêu của kế hoạch đã thông qua cho mùa hiện tại (`null` nếu chưa có), và việc chưa xong gắn đúng một mục tiêu đó, lọc bằng cùng hàm luật với bước ghi. Tối đa 200 việc, `tasksPartial: true` khi bị cắt. `name` là `null` khi danh bạ không có tên; danh bạ không hỏi được thì 503 như bước ghi. Chỉ đọc: không ghi dòng nào, không sự kiện kiểm toán.
- **Màn hình Hành trình (WP10-02, Đợt 6):** chỉ khi `DXOS_DX_JOURNEY` bật; tắt thì `/manager/dx-journey`, `/officer/dx-journey` và `/accountant/dx-journey` trả 404 trước khi đọc phiên. Màn hình chỉ hiện đúng một người phụ trách, một người dự phòng, một người bảo trợ, một mục tiêu, một chỉ số và một việc tiếp theo của vòng hiện tại; chỉ trưởng HTX thấy các form, cán bộ và kế toán chỉ đọc. Form Việc thắng nhanh ghi người phụ trách, người dự phòng (hoặc «Không có»), một mục tiêu của kế hoạch đã thông qua và một việc đang mở của mục tiêu đó; mọi lựa chọn lấy từ `GET /api/dx-journey/choices` (chỉ trưởng HTX), gồm mọi người đang hoạt động của HTX (kế toán có trong danh sách người bảo trợ). Khi chưa có kế hoạch được thông qua hoặc danh sách việc bị cắt ở 200, màn hình nói rõ điều đó thay vì để trống; khi mục tiêu đã chọn chưa có việc đang mở, màn hình nói rõ và đưa đường đến màn hình Việc (đường này chỉ hiện ở trường hợp đó). Màn hình không còn gọi `/api/staff-tasks/assignees`. Không có mục menu: trang đến bằng địa chỉ. Số chưa đo hiện "Chưa đủ dữ liệu", không bao giờ là 0; cổng mở rộng luôn hiện đóng kèm lý do cho đến khi có bằng chứng P và D. Chữ người dùng gõ không được lưu trong trình duyệt (không `localStorage`, `sessionStorage`, IndexedDB).
- **Màn hình ghi chú nhanh (WP06-02, Đợt 6, cùng công tắc `DXOS_QUICK_NOTES`):** trang `/manager/notes`, `/officer/notes`, `/accountant/notes`; nông dân không có trang và không có mục menu (menu chưa có mục nào ẩn hiện theo công tắc đọc từ máy chủ). Khi công tắc tắt, trang không được tìm thấy (`notFound`). Trang chỉ hiện ghi chú của chính người xem, không có chia sẻ hay gửi cho ai khác. Chữ đang gõ (ghi chú mới, nhãn, bản đang sửa, hộp chuyển thành việc) chỉ nằm trong bộ nhớ của trang: rời trang là mất; không ghi vào localStorage, sessionStorage, IndexedDB hay cookie. Việc tạo từ ghi chú chỉ nhận bốn trường (tên việc, mức ưu tiên, hạn, xong khi), tên việc để trống chứ không chép từ nội dung ghi chú. Thao tác là "Lưu trữ", màn hình không dùng chữ "xoá". Khi một yêu cầu đang gửi, hộp chuyển thành việc không đóng được (Hủy, Esc, nút đóng và nền đều không có tác dụng) cho tới khi máy chủ trả lời.
- **Phiếu chăm sóc và đóng có bằng chứng (WP09-02, Đợt 5):** **Chỉ khi `DXOS_CARE_TICKETS` bật (mặc định tắt: không dòng phiếu nào được ghi, đóng phiên không cần bằng chứng, chi tiết hội thoại trả `ticket: null`, mọi route chăm sóc như cũ).** Khi bật: mỗi lần giao cuộc trò chuyện cho cán bộ (giao tự động, tiếp nhận) mở đúng một phiếu `open` trong cùng giao dịch (giao lại, giao lặp hay hai giao đồng thời vẫn một phiếu; người nhận phiên là người phụ trách phiếu). Trả lại cho AI đóng phiếu `released`; đóng phiên bằng đường khác (khách từ chối nhận tin, phiên giao quá 7 ngày bị đóng, xoá dữ liệu khách) đóng phiếu `source_closed`; cả hai không cần bằng chứng và không tính là đã giải quyết. Lần trả lời đầu của cán bộ đặt `first_response_at` một lần. Việc tạo từ đề xuất được duyệt gắn vào phiếu mở của phiên, và hai đề xuất cho một phiếu chỉ cho một việc mở. **Đóng phiên có phiếu mở** (`POST /api/agent/conversations/[id]/close`, người giữ phiên hoặc manager như cũ) cần `resolution_proof_vi` 10 đến 500 ký tự (thiếu hoặc quá ngắn: 422 `EVIDENCE_REQUIRED`, không đổi gì), phiếu phải có người phụ trách (phiếu chưa có người: cán bộ nhận 409 `TICKET_NO_OWNER`, manager thành người phụ trách rồi đóng), và không còn việc của phiếu đang chờ nghiệm thu (409 `OPEN_ACCEPTANCE_TASK`); khi đủ, phiếu thành `resolved` với `closed_by` là người đóng, rồi phiên và việc đóng như cũ, và sự kiện `care.ticket.closed` (chỉ mã phiếu, mã phiên và `close_kind`; văn bản bằng chứng không bao giờ vào sự kiện hay nhật ký) được ghi trong cùng giao dịch. Nông dân và kế toán vẫn 403. Màn hình hội thoại hỏi bằng chứng trước khi đóng phiên có phiếu mở. Trên hội thoại đã đóng mà phiếu được mở lại, màn hình chỉ hiện nút «Đóng phiếu» cho manager hoặc người phụ trách phiếu (cùng luật với máy chủ; người khác chỉ thấy dòng trạng thái phiếu). Phiên giao từ trước khi bật công tắc không có phiếu và đóng như cũ (không bù); việc chờ nghiệm thu được tạo từ trước khi bật công tắc cũng không có liên kết tới phiếu nên không chặn việc đóng. Tắt công tắc khi còn phiếu mở: phiếu đó giữ nguyên (không tự đóng, không bị đụng tới) và khi bật lại thì lần giao kế tiếp của phiên đó dùng lại đúng phiếu ấy; với công tắc tắt, lệnh tạo việc không nhắc tới cột hay bảng phiếu (câu lệnh giống hệt trước khi có phiếu) nên tắt công tắc là cách lùi phía ứng dụng; ngoại lệ duy nhất là xoá dữ liệu khách, **chạy bất kể công tắc** (đường bảo vệ dữ liệu cá nhân, không đổi câu trả lời của route nào, và hỏi `to_regclass` trước nên không bao giờ làm hỏng giao dịch xoá khi bảng không còn): nó thay chữ bằng chứng của mọi phiếu của khách, mở hay đã đóng, bằng một hằng cố định (trigger chỉ cho đổi đúng sang hằng đó trên phiếu đã đóng; phiếu đã đóng giữ nguyên mọi cột khác trừ dấu hỏi phản hồi và điểm hài lòng); văn bản bằng chứng là chữ cán bộ gõ nên dòng audit của phiếu ghi `<redacted>` thay cho nó (lát cắt che chữ cán bộ dùng chung). **Đồng hồ SLA, tạm dừng, mở lại, điểm hài lòng và thống kê (BE-7, cũng chỉ khi công tắc bật; tắt thì mọi route mới trả 404 và không câu lệnh cũ nào đổi):** giờ làm việc là thứ Hai đến thứ Bảy, 07:30 đến 17:30 giờ Việt Nam (UTC+7); Chủ nhật và giờ ngoài khung không tính. **Lịch không có ngày lễ (còn thiếu, ghi nhận): ngày lễ vẫn tính là ngày làm việc.** Đồng hồ phản hồi (mục tiêu 240 phút, từ lúc mở đến lần trả lời đầu của cán bộ) không bao giờ dừng; đồng hồ giải quyết (mục tiêu 960 phút, đến lúc đóng `resolved`) dừng khi tạm dừng và không tính số phút làm việc đã tạm dừng; cảnh báo từ 75% mục tiêu, vi phạm từ 100%. Phiếu trả lại cho AI hoặc đóng theo phiên (`released`, `source_closed`) không có đồng hồ giải quyết, và không có đồng hồ phản hồi nếu chưa ai trả lời. **Tạm dừng và mở lại không nhận chữ gõ tay**: chỉ một mã trong danh sách đóng (tạm dừng: `waiting_customer`, `waiting_third_party`, `waiting_internal`, `other`; mở lại: `not_resolved`, `customer_returned`, `closed_by_mistake`, `other`), thiếu hoặc lạ là 422 `REASON_CODE_REQUIRED`, vì chữ nhân viên gõ có thể nêu tên khách mà nhật ký audit chỉ thêm. Mã mở lại nằm ở `reopen_reason_code`; mã tạm dừng chỉ nằm ở dòng audit và sự kiện. Tin nhắn của khách trên phiếu đang tạm dừng cũng tiếp tục phiếu. Mở lại chỉ từ `resolved`, giữ người phụ trách, xoá `first_response_at`, các cột tạm dừng, các cột đóng và chữ bằng chứng (phiên đã có phiếu mở khác thì 409 `TICKET_ALREADY_OPEN`; việc đã xong không bị đụng tới): trigger audit giữ nguyên giá trị cũ của mọi cột, **trừ chữ bằng chứng** luôn được ghi `<redacted>`. **Điểm hài lòng:** khi đóng `resolved` một phiếu Telegram, hệ thống xếp một tin hỏi điểm 1 đến 5 vào `telegram_outbox` trong cùng giao dịch, mỗi phiếu đúng một lần mãi mãi (cả sau mở lại và đóng lần hai); khách đã nhắn `/dung` hoặc phiếu Zalo không nhận tin hỏi. Một chữ số 1 đến 5 từ khách không có phiên mở, trong 7 ngày sau tin hỏi và chưa có điểm, ghi điểm cho phiếu của chính khách đó (không thể chấm phiếu của khách khác); lần thứ hai bị bỏ qua. Chữ số trong mọi trường hợp khác đi đúng đường như trước. Số liệu (`GET /api/care/tickets/stats`, chỉ manager, 1 đến 92 ngày Việt Nam, nửa mở `[from, to)`): điểm trung bình chỉ tính phiếu có điểm, tỷ lệ phản hồi là `null` khi chưa hỏi ai và trung bình là `null` khi chưa ai trả lời (không bao giờ là 0); `dataStatus` là `synthetic` nếu có phiếu giả lập trong khoảng, `insufficient_evidence` nếu chưa ai trả lời, còn lại `real`. **Bộ lọc `sla` của danh sách phiếu** tính đồng hồ trong ứng dụng nên mỗi lần gọi chỉ quét tối đa 500 phiếu mở (cũ nhất trước) từ `cursor`; HTX có hơn 500 phiếu mở phải gọi nhiều lần theo `nextCursor`, và một trang có thể trống trong khi `nextCursor` vẫn có (giới hạn đã biết, chưa giải quyết). Việc tạo từ đề xuất có thể lấy nguồn là một phiếu (`source.ticket_id`) thay cho phiên. **Mở lại không làm sống lại phiên chat:** phiên vẫn `closed` (khách không bị đưa ra khỏi luồng AI); phiếu mở lại được đóng `resolved` bằng chính nút đóng cũ (`POST /api/agent/conversations/[id]/close`, cùng luật bằng chứng và người phụ trách), chỉ đóng phiếu, không đụng phiên hay việc, ghi `care.ticket.closed` một lần và không hỏi điểm lần nữa; nhận phiên và trả lại cho AI vẫn bị từ chối trên phiên đã đóng. Tạm dừng, tiếp tục và mở lại: cán bộ chỉ làm trên phiếu của mình (người khác nhận 409 `care_session_not_yours`, giống route đóng), manager làm trên mọi phiếu của HTX. **Khách đã bị xoá dữ liệu bị tắt nhận tin chăm sóc vĩnh viễn** (xoá dữ liệu đặt `care_opt_out` cho mọi phiên của khách, bất kể công tắc; tin hỏi điểm bỏ qua họ). Giới hạn đã biết: thống kê đọc tối đa 20.000 phiếu trong khoảng ngày; mở lại dời `opened_at` nên phiếu mở lại được tính vào khoảng thống kê muộn hơn; chữ số chấm điểm đi vào câu hỏi mở mới nhất của khách. Màn hình hàng đợi (WP09-03) đã có cho phần đọc và tạm dừng, tiếp tục, mở lại (xem mục dưới); thống kê `/stats` vẫn chưa có màn hình.
- **Hàng đợi phiếu chăm sóc, phần đọc (WP09-03):** Cùng công tắc `DXOS_CARE_TICKETS` (tắt thì cả `GET /api/care/tickets` lẫn `GET /api/care/tickets/summary` trả 404 như trước, trước khi đọc phiên). **Chủ đề** của phiếu là `handoff_reason` của phiên chat (`complaint`, `health`, `needs_human`, `timeout`, `guard_refused`, `send_failed`, `staff_takeover`); phiên không có lý do thì chủ đề là `null` (lọc bằng `topic=none`). Không có cột mới, không bộ phân loại, không gọi mô hình. Chủ đề là lý do hiện tại của phiên: phiên được trả về AI (`release`) bị xoá lý do, nên phiếu `released` có chủ đề `null`. `customerLabel` là nhãn mà danh sách hội thoại đã hiện cho cùng các vai ("Khách #xxxx" lấy từ mã phiên), không bao giờ là số điện thoại hay mã người dùng của kênh. `ownerName` lấy từ danh sách cán bộ của HTX (cùng nguồn các màn việc, mà chỉ trưởng HTX đọc được): `manager` nhận tên của mọi phiếu; `officer` chỉ nhận tên ở phiếu của chính mình, phiếu khác là `null` (mã `ownerUserId` vẫn trả như cũ). Là `null` khi phiếu chưa có người nhận, người đó không còn trong HTX, người đó chưa có tên (không bao giờ chữ "Chưa cập nhật") hoặc Keycloak không trả lời, không cấu hình được hay quá 2 giây (danh sách vẫn trả 200, không bao giờ lỗi vì một cái tên). Điểm khách chấm thiếu là `null`, không bao giờ 0. Hai đồng hồ `sla.response` và `sla.resolution` vẫn tách nhau và không số phút nào đổi. Bộ lọc chủ đề và `owner=me` chạy trong SQL, trước giới hạn trang (50) và giới hạn quét SLA (500). **Tổng hợp** (`/summary`): chỉ đếm phiếu đang mở theo chủ đề (đúng, đếm trong SQL) và số phiếu `warning`/`breached` của từng đồng hồ (quét tối đa 500 phiếu mở cũ nhất; cắt thì `partial: true`); không có trung bình, phần trăm hay điểm. Số phiếu mở theo chủ đề và lần quét SLA là hai câu lệnh đọc ở hai thời điểm (không dùng giao dịch, vì ở READ COMMITTED cũng không cho một ảnh chụp chung), nên có thể lệch nhau một phiếu vừa đổi giữa hai lần đọc. `dataStatus`: HTX demo thì `synthetic`, nếu không thì giá trị của dòng, dòng chưa có thì `insufficient_evidence`; ở bản tổng hợp, một dòng `synthetic` làm cả bản `synthetic`, một dòng chưa có làm bản `insufficient_evidence`.
- **Màn hình hàng đợi phiếu chăm sóc (WP09-03, màn hình):** `/manager/care-queue` và `/officer/care-queue`, không có mục menu (menu không có mục nào đọc công tắc từ máy chủ). Cùng công tắc `DXOS_CARE_TICKETS`: tắt thì 404 trước khi đọc phiên. Tổng hợp đếm riêng hai đồng hồ, chủ đề chỉ hiện khi lớn hơn 0, dòng "Chỉ tính trên 500 phiếu mở cũ nhất" khi `partial`. Danh sách lọc theo trạng thái, hạn (chọn hạn tự đặt trạng thái là đang mở), chủ đề và "chỉ phiếu của tôi", đọc thêm bằng con trỏ. Mỗi phiếu hiện hai đồng hồ bằng chữ, nhãn khách (không bao giờ số điện thoại), người phụ trách, điểm (chưa có thì ghi chưa có), giờ Việt Nam, và liên kết "Mở hội thoại". Tạm dừng, tiếp tục, mở lại qua hộp thoại với danh sách lý do đóng, không ô nhập tự do; cán bộ chỉ thấy nút trên phiếu của mình, manager trên mọi phiếu; máy chủ vẫn quyết định khi từ chối. Không lưu gì trong trình duyệt. Giới hạn đã biết: màn hình hội thoại hiện không gửi `resolution_proof_vi`, nên đóng phiên có phiếu mở bị 422 `EVIDENCE_REQUIRED` từ mọi màn hình (chưa sửa ở lát này); không có cách đóng có bằng chứng trên giao diện. Phiếu mở lại từ màn hình này thuộc một hội thoại đã đóng, mà màn hình hội thoại hiện không có nút đóng cho hội thoại đã đóng, nên phiếu đó chưa đóng được từ màn hình nào cho đến khi việc đóng có bằng chứng được làm xong.
- **Action Hub, trang chủ theo vai trò (WP08-02):** **Chỉ khi `DXOS_ACTION_HUB` bật (mặc định tắt: `GET /api/action-hub` trả 404 trước khi đọc phiên, không route nào khác đổi).** Một lần đọc chỉ-đọc, không ghi gì, cho manager, officer, accountant. Màn hình là `ActionHubPanel` (`components/features/action-hub/`): gắn trên đầu bảng điều khiển của ba vai đó và trên `CoreDashboard` (HTX chưa có gói ngành), chỉ khi cờ bật; cờ tắt thì các trang y như trước. Mọi nút là liên kết tới trang có sẵn của việc đó, màn hình không ghi gì. Thẻ HPDI-Mini và ô Vitality đứng cạnh nhau (`HpdiVitalityFrame`) khi cờ bật, không gộp; ô Vitality chỉ ghi "Chưa có ở bản này.", không số. Mọi thứ gắn với người dùng và HTX của phiên; không tham số nào chọn người hay HTX khác. **Luật top ba:** quá hạn (so ngày hạn với hôm nay theo giờ Việt Nam; 23:30 ngày hạn chưa quá hạn, 00:30 hôm sau thì quá hạn) trước; rồi hạn sớm nhất, mục có hạn trước mục không hạn; rồi mục không hạn theo ngày tạo cũ nhất; hòa thì theo thứ tự khối (`tasks_mine`, `tasks_to_accept`, `proposals_to_decide`, `care_at_risk`, `board_alerts`); tối đa 3 mục. **Giới hạn:** mỗi khối tối đa 20 mục (cắt sau khi xếp, nên mục gấp nhất không bị bỏ), tối đa 4 thẻ KPI, mỗi bộ đọc gọi đúng một lần mỗi yêu cầu (không truy vấn theo từng mục, nhưng không đúng từng chữ: phiếu chăm sóc đọc hai lần, một cho mỗi mức SLA, mỗi lần một trang đầu và tối đa 500 phiếu quét; kế toán đọc thêm một lần danh sách đề nghị tiền của chính mình, tối đa 100; phạm vi `accept` giải người nghiệm thu một lần cho mỗi mã bước khác nhau). Đề xuất được cắt ở 100 mới nhất bởi bộ đọc hộp thư trước khi bảng này xếp. Nếu trang phiếu đã đầy thì khối `care_at_risk` có `partial: true` (cán bộ chỉ thấy phiếu của mình trong trang đầu đó, nên một khối `empty` vẫn có thể còn phiếu); khối cắt ở 20 mục cũng `partial: true`. Với khối việc và khối đề xuất, `partial: false` chỉ có nghĩa là "hub không cắt", không phải "đã đủ": giới hạn riêng của bộ đọc việc và của hộp thư đề xuất (100 mới nhất) không được báo lại. Route `GET /api/care/tickets` không đổi: nó bỏ trường `dataStatus` mà chỉ hub đọc. **Trạng thái dữ liệu:** bản cài demo (`DXOS_DEMO_REALM=1`) thì mọi mục và thẻ có giá trị là `synthetic`; ngoài demo, việc và phiếu chăm sóc mang giá trị của chính cột (rỗng là `insufficient_evidence`), đề xuất, cảnh báo và thẻ có giá trị là `real`, thẻ không có giá trị là `insufficient_evidence`. **Đề nghị tiền của kế toán:** hộp thư của kế toán chỉ có loại họ được quyết, nên khối đề xuất đọc thêm các đề nghị tiền họ gửi và còn mở (`wait_for_approval`). **Khối lỗi một mình:** lỗi của một khối chỉ làm khối đó `error` (có dòng nhật ký, không chữ lỗi nào tới máy khách), mã vẫn 200. **Cán bộ không bao giờ nhận mục tiền hay số tiền** (đề xuất tiền bị loại, không có thẻ KPI tiền, không có bảng điều hành); kế toán thấy đề nghị tiền của chính mình đang chờ người thứ hai với `wait_for_approval`, không phải mục quyết được; phiếu chăm sóc của cán bộ chỉ gồm phiếu họ phụ trách. **Chế độ trung lập** (HTX biết chắc là không có gói chè): không đọc bảng chè nào (không tải bảng điều hành, nên không phiếu cân, nương hay nhật ký); `board_alerts` là `not_applicable` và `kpis` rỗng; việc, đề xuất và phiếu chăm sóc vẫn trả lời. Thẻ KPI đọc từ bảng điều hành hiện có, không tính con số mới, không đọc sổ chỉ số (chạy bóng) và không có đường chỉ tiêu; số thiếu là `null` với `insufficient_evidence`, không bao giờ là 0. Chưa có: ngưỡng dữ liệu cũ, hàng đợi của nông dân, ghi chú nhanh. Mục tiêu của một việc: bản đọc trả `goalKey` và `goalLabelVi` (tên mục tiêu trong kế hoạch mùa vụ đã áp dụng của quý hiện tại, một lần đọc kế hoạch cho mỗi yêu cầu). Tên mục tiêu là nội dung kế hoạch nên chỉ manager nhận; cán bộ và kế toán luôn nhận `null` và kế hoạch không được đọc cho họ. Đọc kế hoạch lỗi thì mọi tên là `null` (có một dòng nhật ký, không khối nào đổi trạng thái). Màn hình chưa hiện tên này, và mã thô không bao giờ được hiện cho người dùng.
- **Lệnh tự vận hành:** `/tuvanhanh` (trạng thái) và `/dung` (dừng) trả lời cho quản lý và cán bộ, không cần `DXOS_LABS` (mục 3.17). `/chiendich` gửi chiến dịch hôm nay của HTX (mục 3.12), hoặc `Hôm nay chưa có chiến dịch.`.

### 3.12 Chiến dịch ngày (A9, M7)

- **Lịch:** A9 chạy lúc 06:00 (giờ Việt Nam), sau A4 (05:30) và A3 (05:40). Báo cáo 18:00 có thêm tiến độ chiến dịch (mục 13.3 của đặc tả).
- **Giới hạn:**
  - tối đa 15 việc trong một chiến dịch, mỗi việc có một mục tiêu đo được (ví dụ `1 thửa`, `3 nhật ký`);
  - tối đa một chiến dịch cho mỗi HTX trong một ngày; lần đăng thứ hai trong ngày trả lại chiến dịch đã có và không gửi thêm tin Telegram;
  - tóm tắt do LLM viết tối đa 400 ký tự; không có nhà cung cấp hoặc LLM lỗi thì dùng câu mẫu `Hôm nay có <n> việc: …`;
  - không có việc nào thì không đăng chiến dịch và không gọi LLM.
- **Thứ tự và loại việc bị bỏ (quy tắc C5):** mỗi việc bị bỏ được ghi kèm quy tắc (`withdrawal`, `rain`, `people`, `overflow`) và vẫn là đề xuất `proposed`.
  1. `withdrawal`: không đưa việc thu hoạch vào thửa còn trong thời gian cách ly của lần phun thuốc.
  2. `rain`: không đưa việc phun thuốc vào thửa có dự báo mưa từ 5 mm trở lên trong 12 giờ tới.
  3. Sắp theo loại việc (thu hoạch, kiểm tra bệnh, thông báo nông hộ, nhật ký, thông báo cán bộ, bản tin), rồi theo ngày tạo.
     Khi kế hoạch mùa vụ đang áp dụng (mục 3.16), việc thuộc mục tiêu mà kế hoạch nâng lên (sản lượng, thửa có bệnh, nhật ký đúng hạn) được xếp trước các việc còn lại; thứ tự theo loại việc vẫn giữ trong từng nhóm.
  4. `people`: khi có số người có mặt (từ chấm công, M10), bỏ việc vượt số người cần; hiện chưa có số liệu nên bước này không bỏ việc nào.
  5. `overflow`: giữ 15 việc đầu; việc còn lại mở lại vào ngày mai.
- **Duyệt cả chiến dịch (C7):**
  - chạy mọi việc mà người duyệt được quyết định, qua cùng luồng `DecideProposalUseCase` của đề xuất;
  - việc mức `high` (duyệt thu hoạch) không bao giờ chạy từ "duyệt cả": nó chờ xác nhận riêng và chiến dịch chuyển sang `partial`;
  - từ 1.34.0 cùng quy tắc áp cho việc `money`, `food_safety` (gồm `journal.approve` và `harvest.approve`) và việc có verdict `require_human` đã lưu: chúng ở lại `proposed`, được đếm vào `waitingSingle` và chiến dịch chuyển sang `partial`;
  - việc mà vai trò của người duyệt không được quyết định được gửi lại cho cán bộ có quyền qua Telegram;
  - một việc lỗi hoặc đã được quyết định không dừng các việc còn lại; kết quả ghi số việc đã chạy, chờ xác nhận riêng, chuyển người đủ quyền và lỗi;
  - bỏ chiến dịch chỉ khi còn nháp hoặc một phần; sau khi bỏ, các việc trở lại là đề xuất thông thường.

### 3.13 Cải tiến hằng tuần (A10, M8)

- **Lịch:** A10 chạy mỗi thứ Hai lúc 06:30 (giờ Việt Nam), trước báo cáo 07:00. Nếu tuần này chưa chạy, lần khởi động đầu tiên sau đó sẽ chạy bù.
- **Luật tìm vấn đề, LLM chỉ viết lý do:** mỗi cải tiến là một đề xuất thông thường (`agent.settings.update` hoặc `improvement.adopt`). Tối đa 5 cải tiến mỗi lần chạy, theo thứ tự bảng dưới. LLM chỉ nhận luật, chỉ số, con số và thay đổi, rồi trả `rationale_vi` tối đa 600 ký tự; nếu nhà cung cấp lỗi, dùng câu mẫu `<chỉ số>: <giá trị> trong <n> ngày gần đây (ngưỡng <giới hạn>). Đề xuất: <thay đổi>.`.

| Luật | Chỉ số (`metric_key`) | Kích hoạt khi | Cải tiến |
|---|---|---|---|
| Nhiễu | `reject_rate:<agent>:<mẫu>` | Tỉ lệ từ chối ≥ 0,6 với ít nhất 5 đề xuất đã quyết định; mẫu `sensor_silent`, `dry_soil`, `heat`, `frost`, `rain_after_spray` của field-watch và `disease.inspection` của disease-watch | `agent.settings.update` nới một bậc: `silent_hours` +2 (tối đa 48), `dry_soil_pct` −3, `heat_c` +1, `frost_c` −1, `heavy_rain_mm` +5, `min_reports` +1 |
| Thiếu thông tin | `journal_missing_info_rate` | ≥ 0,4 với ít nhất 10 nhật ký đã xem | `process`: bắt buộc ghi liều lượng khi ghi nhật ký phun thuốc |
| Quyết định chậm | `median_wait_hours` | ≥ 24 giờ với ít nhất 10 đề xuất đã quyết định | `process`: giao thêm người duyệt đề xuất |
| Trượt mục tiêu | `missed_days:<goal_key>` | ≥ 3 ngày trượt trong 14 ngày | `template`: nhắc đầu tuần vào thứ Hai |
| Mục tiêu vụ chậm | `season_goal:<khóa>` | Có kế hoạch mùa vụ đang áp dụng, đã qua ít nhất 4 tuần của quý, và số thực tế chậm hơn mục tiêu theo tỉ lệ thời gian từ 20% trở lên | `process`: `Mục tiêu vụ "<nhãn>" đang chậm so với kế hoạch` |

- **Không lặp:** chỉ số đang có cải tiến `proposed`, hoặc cải tiến đã `adopted` trong 28 ngày gần đây, thì không tạo cải tiến mới.
- **Giới hạn đề xuất:** A10 không bao giờ đề xuất thay đổi danh mục, vai trò, chính sách nhà cung cấp, ngân sách, khóa hay quyền tự chủ. Chỉ các khóa dưới đây được đề xuất:

| Agent | Khóa | Khoảng giá trị | Siết (nghiêm hơn) là |
|---|---|---|---|
| `field-watch` | `silent_hours` | 1–48 | thấp hơn |
| `field-watch` | `dry_soil_pct` | 5–80 | cao hơn |
| `field-watch` | `heat_c` | 25–50 | thấp hơn |
| `field-watch` | `frost_c` | −5–15 | cao hơn |
| `field-watch` | `heavy_rain_mm` | 1–200 | thấp hơn |
| `disease-watch` | `min_reports` | 2–20 | thấp hơn |
| `disease-watch` | `radius_m` | 200–20000 | cao hơn |
| `disease-watch` | `window_days` | 1–60 | cao hơn |
| `harvest-ready` | `harvest_window_days` | 0–30 | cao hơn |
| `digest` | `schedule` (`HH:MM`) | 05:00–22:00 | không áp dụng |

- **Xem trước:** mỗi thay đổi hiện một dòng `<nhãn>: <cũ> → <mới> (siết|nới)`. Đề xuất có mức tự chủ `auto`, nhưng M12 sẽ quy định chiều nào được tự chạy (đặc tả §11.1).
- **Đề xuất đã lỗi thời:** nếu cài đặt đổi sau khi đề xuất được tạo, quyết định sẽ là `stale` và không thay đổi gì.
- **Đo lại:** cải tiến đã áp dụng được đo sau 2 và 4 tuần so với `baseline` theo chiều tốt lên của chỉ số (giảm là tốt cho chỉ số sự cố và mục tiêu `direction: "down"`; tăng là tốt cho mục tiêu mùa vụ `direction: "up"`). Tốt lên từ 20 % trở lên là `helped` (đã giúp), xấu đi từ 20 % trở lên là `drop` (nên bỏ), còn lại là `no_effect` (chưa thấy tác dụng). Với mục tiêu cộng dồn (`cumulative: true`), A10 so nhịp độ theo mục tiêu chia đều (`current / pro_rated_target` lúc đo so với `baseline / baseline_pro_rated_target` lúc đề xuất) thay vì tổng cộng dồn thô. Chỉ số không có giá trị thì không đo.
- **Trạng thái theo đề xuất:** đề xuất được duyệt và chạy thì cải tiến thành `adopted`; bị từ chối thì thành `declined`. Cải tiến bị từ chối hoặc không có dữ liệu không được đo.
- **Nhắc theo mẫu:** tin 06:00 của đúng thứ trong tuần hiển thị tối đa 2 dòng `Nhắc theo mẫu: <tiêu đề>` (chiến dịch ngày, mục 3.12).

### 3.14 MCP cho client bên ngoài và dòng kiểm chứng lô (M14)

> Đóng băng (ADR 0005): chỉ chạy khi `DXOS_LABS=1`.

- **Đăng nhập:** client MCP đăng nhập bằng tài khoản Keycloak của chính người dùng, qua client `dxos-mcp` (device grant, không có direct grant). Token có đúng quyền của người dùng; vai trò, HTX và trạng thái bật/tắt được đọc trực tiếp mỗi lần gọi (như Telegram).
- **Từ chối:** token hết hạn, token của client khác hoặc người dùng bị tắt cho 401 hoặc 403 và không tạo gì. Loại đề xuất mà vai trò của người dùng không duyệt được bị từ chối với 403 `NOT_AN_APPROVER`.
- **Công cụ:** chỉ các công cụ đọc của trợ lý và đúng một công cụ ghi `create_proposal`. Loại được phép từ MCP: `notification.internal`, `notification.households`, `disease.inspection`, `journal.approve`, `journal.reject`, `harvest.approve`, `bulletin.publish`.
- **Không thực thi:** đề xuất từ MCP có `origin: 'user'`, `agent: 'mcp'` và `requested_by` là người dùng. Chỉ `DecideProposalUseCase` quyết định nó, bởi người có quyền duyệt (có thể là chính người đó). Chế độ tự chủ M12 không bao giờ tự chạy đề xuất `origin: 'user'`.
- **Bằng chứng:** web tự dựng bằng chứng từ các chủ thể trong payload; chủ thể ngoài HTX bị 400 `EVIDENCE_NOT_IN_HTX`.
- **Cầu nối:** `platform/mcp/dxos_mcp.py` chạy trên máy người dùng, nói MCP qua stdio. File token có quyền 0600, token không bao giờ in ra stdout hoặc stderr. Refresh thất bại thì trả thông báo đăng nhập lại, không làm dừng vòng lặp stdio.
- **Dòng kiểm chứng (C4):** trang truy xuất công khai chỉ hiện dòng `AI đề xuất, <cán bộ|trưởng HTX> đã duyệt ngày <dd/MM/yyyy>, kiểm chứng trong sổ audit` khi cả bốn điều kiện đúng:
  1. có đề xuất `harvest.approve` đã `executed` của thửa trong lô, trước khi lô được tạo;
  2. sự kiện quyết định của đề xuất có trong sổ audit;
  3. mã băm bằng chứng của sự kiện khớp `evidence.sha256` của đề xuất;
  4. `audit.verify_chain()` không báo dòng hỏng đến sự kiện đó.
  Không hiện dòng nào khi chuỗi audit hỏng, mã băm lệch, đề xuất bị từ chối hoặc lô không có quyết định AI. Dòng chỉ ghi vai trò, không bao giờ ghi tên; tối đa 3 dòng.

### 3.15 Giao việc nhân sự (A8, M10)

> Đã mở từ 1.45.0 (ADR 0005): A8 chạy cho mọi HTX, không cần `DXOS_LABS`.

- **Lịch:** A8 chạy lúc 05:50 (giờ Việt Nam), sau A4 (05:30) và A3 (05:40), trước A9 (06:00). Không dùng LLM.
- **Luật:** từ các đề xuất của HTX được duyệt trong 24 giờ qua: `harvest.approve` thành "Hái chè thửa <mã>", `disease.inspection` thành "Kiểm tra bệnh quanh thửa <mã>", `notification.households` mẫu `dry_soil` thành "Tưới thửa <mã>". Hạn là hôm nay. Mỗi nguồn một việc, tối đa 10 việc mỗi lần chạy, ưu tiên thu hoạch, rồi kiểm tra, rồi tưới. Mẫu `rain_after_spray` không tạo việc.
- **Người nhận gợi ý:** nhân sự đang làm việc có ít việc nhất trong lần chạy; ưu tiên phòng `Kỹ thuật` cho việc kiểm tra. Không có nhân sự đang làm việc thì bỏ việc đó (ghi nhật ký INFO) vì app nhân sự không tạo được việc không có người nhận. Quản lý sửa được người nhận, hạn và ghi chú trước khi duyệt.
- **Sau khi duyệt:** đề xuất `staff.task.create` chuyển sang `sent_to_staff_app` ("Đã gửi app nhân sự"). App nhân sự kéo việc về mỗi phút, tạo việc rồi báo mã việc; đề xuất mới thành `executed`. Lõi không bao giờ gọi app nhân sự.
- **Kết nối:** `./dxos staff enable <HTX>` tạo client `dxos-staff-<htx>` (vai trò `staff-sync`, claim `htx_code`) và in client id, secret một lần cùng hai địa chỉ (Keycloak và cổng lõi) để nhập vào cài đặt app. Đường `/api/internal/staff/*` là đường nội bộ duy nhất mở trên cổng công khai 9080, vì app chạy trên máy ngoài mạng compose; mọi lệnh gọi chỉ thấy dữ liệu của HTX trong token, và token agent, rơle, người dùng bị từ chối.
- **Dữ liệu cá nhân:** danh sách nhân sự chỉ gồm mã, tên, phòng và trạng thái; số điện thoại và lương không rời app nhân sự. Hôm nay chưa có báo cáo chuyên cần thì A9 bỏ luật số người.

### 3.16 Mini App Telegram (M6)

- **Yêu cầu HTTPS (D17):** Telegram chỉ mở Mini App qua địa chỉ `https://`. Đặt `DXOS_WEB_PUBLIC_URL` (địa chỉ gốc HTTPS của web) cho `dxos-telegram`. Khi giá trị rỗng hoặc không bắt đầu bằng `https://`, rơle không đặt nút menu và ghi một dòng nhật ký lúc khởi động; chat, nút duyệt và web hoạt động như trước.
- **Khoá:** `./dxos telegram enable` ghi `DXOS_TELEGRAM_WEBAPP_KEY` = HMAC-SHA256(khoá `WebAppData`, token bot) cho web; `disable` xoá. Web chỉ dùng khoá này để kiểm chữ ký `initData`, không giữ token bot.
- **Ràng buộc phiên:** `initData` không phải là đăng nhập. Chữ ký phải đúng, `auth_date` không quá 24 giờ, và `user.id` phải là tài khoản Telegram đã liên kết của người đang đăng nhập; không thì web trả 403 `WEBAPP_NOT_LINKED`. Cờ phiên `dxos_tg_webapp` hết hạn sau 12 giờ.

### 3.17 Chế độ tự vận hành (M12)

> Chỉ low, ngoài labs (Giai đoạn 3 của v2): chế độ chạy khi `DXOS_LABS` tắt. Chỉ việc rủi ro thấp tự chạy; tiền, an toàn thực phẩm và rủi ro vừa/cao luôn chờ người. Từ 1.45.0 A8, A11 và A12 cùng tab xưởng app đã mở; chỉ MCP còn đóng băng sau `DXOS_LABS=1`.

Chế độ tắt mặc định cho mỗi HTX. Khi trưởng HTX bật, đề xuất của agent thuộc các loại low được phép tự chạy ở lần tick kế tiếp, dưới tên người đã bật, qua đúng `DecideProposalUseCase` như khi người duyệt. Đặc tả: §11 của [docs/specs/2026-11-23-agentic-layer-design.md](./specs/2026-11-23-agentic-layer-design.md), thu hẹp bởi §4.3 của [docs/specs/2026-12-01-v2-phase3-agentic-workshop-design.md](./specs/2026-12-01-v2-phase3-agentic-workshop-design.md).

**Năm giới hạn cứng (H1–H5), đúng với mọi cài đặt:**
1. Mọi lần tự chạy đi qua `DecideProposalUseCase`, nên qua cùng các kiểm tra nghiệp vụ và chính sách như quyết định của người.
2. Không loại hành động nào đổi được chế độ này, giới hạn cứng, danh mục loại, vai trò, khoá, ngân sách, chính sách dữ liệu hay sổ audit.
3. Duyệt báo cáo bệnh không bao giờ tự chạy.
4. Không có loại hành động xoá nào.
5. Mỗi lần tự chạy ghi sự kiện audit và gửi một tin Telegram.

**Việc nào tự chạy** (`eligibility.ts` là nơi duy nhất). Cần đủ: `origin: 'agent'`, `risk` thấp, loại `auto`, không `money`, không `food_safety`, không verdict `require_human` đã lưu, người duyệt của loại gồm `manager`, và đã qua thử việc. Loại `unlockable` và `never` không bao giờ tự chạy; bản nháp `origin: 'user'` (từ chat hoặc MCP) cũng không. Hiện chỉ `notification.internal` và hành động low của app đã bật cho HTX đủ điều kiện; `agent.settings.update`, `notification.households`, `strategy.adopt`, `miniapp.install` và mọi loại vừa hoặc cao đều chờ người. `journal.approve`, `harvest.approve` và hành động có `money` luôn cần người (xem §4.2). Màn hình bật chỉ liệt kê các loại đủ điều kiện, và API bật bỏ qua `unlocked_kinds` gửi lên.

**Không còn cửa sổ chặn theo rủi ro:** việc đủ điều kiện chạy ở lần tick kế tiếp (cửa sổ 0). Cửa sổ 15 phút, 2 giờ và 48 giờ của medium, high, `money` và `strategy.adopt` đã bỏ. Việc low không còn tin `Sẽ tự chạy lúc` với nút `Chặn` (tin đó chỉ gửi cho đề xuất còn mang cửa sổ cũ); đề xuất mới nhận tin duyệt thường. Trước lần tick, người duyệt bấm `Từ chối` trên Telegram hoặc gọi `POST /api/agent/proposals/{id}/block` trên web để chặn; đề xuất bị chặn quay về chờ duyệt như thường. Chặn sau khi đã chạy trả lời `Đã chạy, không chặn được nữa.`

**Tick:** mỗi lần tối đa 20 việc và tổng ngân sách 8 giây (mốc không bắt đầu thêm việc mới, không phải giới hạn thời gian thực: việc đang chạy được làm xong; agent chờ tick tối đa 30 giây). Việc chưa tới được trả lại (`run_claimed_at = NULL`, giữ `run_at`) để tick sau chạy, không việc nào chạy hai lần. Một chính sách chặn trả việc về cho người; một kiểm tra của app không trả lời thì giữ `run_at` và tick sau thử lại.

**Giới hạn ngày:** tối đa 50 lần tự chạy mỗi ngày (HTX đặt thấp hơn được), và tối đa 2 tin tự động tới mỗi nông hộ mỗi ngày; tin gửi nông hộ do tự chạy kết thúc bằng `(Tin do AI của HTX gửi)`. Trong một tick, một lần nhận việc (claim) không bao giờ lấy nhiều dòng hơn phần giới hạn ngày còn lại; điều này được ghim bằng một test trên Postgres thật (`agent-negative-postgres.integration.test.ts`).

**Bốn phanh** dừng chế độ ngay khi:
- từ 3 lần tự chạy thất bại (`failed` hoặc `stale`) trong 1 giờ (`brake_failures`);
- số lần tự chạy trong ngày đạt giới hạn ngày (`brake_cap`);
- tỉ lệ bị chặn lớn hơn 30% số việc đã quyết trong ngày, khi đã có ít nhất 5 việc (`brake_blocks`);
- số đề xuất trong ngày của một agent vượt 3 lần mức trung bình ngày của 14 ngày trước, khi mức trung bình từ 1 trở lên (`brake_volume`).

**Tự dừng:** người bật không còn là `manager` hoặc bị tắt (`enabler_lost`); 7 ngày không có quản lý nào tương tác (`inactive`).

**Dừng:** nút `Dừng ngay` trên web, lệnh `/dung` trên Telegram (quản lý hoặc cán bộ), hoặc một phanh. Mọi cửa sổ đang chờ được xoá, đề xuất ở lại `proposed` cho người duyệt, và mọi quản lý, cán bộ đã liên kết nhận tin. Bật lại chỉ làm được trên web.

**Bật:** chỉ quản lý, và phải đăng nhập lại trong 5 phút gần nhất. Màn hình bật hiện tỉ lệ khớp 30 ngày của từng loại low. **Thử việc (chặn cứng):** một loại chỉ tự chạy khi có ít nhất 10 quyết định của người trong 30 ngày (không tính đề xuất hết hạn, không tính lần tự chạy) và khớp từ 90%; chưa đủ thì đề xuất của loại đó quay về cho người duyệt ở lần tick. Nội dung màn hình được lưu trong sự kiện audit `autopilot.enabled`. Ở chế độ thường, mỗi đề xuất vẫn ghi `shadow_auto` (nó có tự chạy nếu chế độ bật hay không) mà không đổi đường đi của đề xuất.

**Giám sát:** tin `Sẽ tự chạy lúc <HH:mm>` kèm nút `Chặn` và `Xem` chỉ còn cho đề xuất mang cửa sổ cũ; trang cài đặt AI của quản lý và báo cáo 18:00 trên Telegram có thêm một khối cuối `Việc đã tự chạy:` (không tính vào giới hạn 8 dòng của báo cáo; tối đa 5 việc: giờ, loại, tóm tắt cắt ở 80 ký tự, rồi `và N việc khác`; liên kết `/manager/ai?proposal=<id>` chỉ gửi cho quản lý trong chat riêng và chỉ khi có `DXOS_WEB_PUBLIC_URL`); `/tuvanhanh` cho trạng thái và số liệu hôm nay; tin chiến dịch 06:00 bắt đầu bằng `Chiến dịch hôm nay sẽ tự chạy`; báo cáo 18:00 có mục `Tự vận hành`.

**Trung tâm duyệt v2 (`/manager/ai`, `/officer/ai`, giao diện giai đoạn 3 việc 7):** trang có hai làn. **Cần duyệt** nhóm theo mức rủi ro (cao, trung bình, thấp); mỗi thẻ có chip luật từ verdict đã lưu (`Cần người duyệt: …`, `Bị chặn: …`), chip `Tiền`, `An toàn thực phẩm` và `Do <tên> gửi` khi là bản nháp của người dùng, ảnh bằng chứng (`Đang quét ảnh` khi 409, `Ảnh đã bị cách ly` khi 410) và nút Duyệt, Sửa rồi duyệt, Từ chối. Lỗi `POLICY_BLOCKED` hiện từng lý do; `POLICY_CHECK_UNAVAILABLE` (503) hiện nút `Thử lại`. **Duyệt theo lô:** chỉ chọn được đề xuất có `batchEligible` và quyền duyệt, cùng loại, tối đa 50; một ô lý do dùng chung cho cả lô khi từ chối; mục `not_processed` được gửi lại tự động một lần, còn lại hiện nút `Gửi lại`. **Tự chạy:** làn riêng có việc đã đặt lịch (nút `Chặn`) và việc đã chạy hôm nay; quản lý có liên kết `/manager/ai?proposal=<id>`, cán bộ chỉ thấy chữ. **Liên kết sâu** `/manager/ai?proposal=<id>` mở đúng thẻ; id không có thì hiện `Không tìm thấy đề xuất`.

### 3.18 Tin thoại Telegram (M15)

- **Chỉ trên máy chủ của HTX:** tin thoại được `dxos-telegram` tải về bộ nhớ và gửi tới `dxos-stt` (whisper.cpp) trong mạng Docker. Âm thanh không ghi ra đĩa ở rơle, không đi tới web, nhà cung cấp AI hay dịch vụ nào khác; chỉ phần chữ được chuyển tiếp. `DXOS_STT_URL` chỉ nhận máy `dxos-stt`, `localhost` hoặc địa chỉ riêng; địa chỉ công khai bị từ chối lúc khởi động (tin thoại báo chưa nghe được, chat chữ vẫn chạy).
- **Giới hạn:**
  - tối đa 60 giây và 2 MB mỗi tin thoại; dài hơn thì không tải về và trả lời `Tin thoại dài quá 60 giây. Bạn nói ngắn hơn hoặc nhắn chữ nhé.`;
  - chờ `dxos-stt` tối đa 30 giây, không thử lại; chữ nhận được cắt ở 500 ký tự;
  - chỉ trong chat riêng; tin thoại trong nhóm bị bỏ qua.
- **Tin thoại không tự làm gì:** bot trả lời `Em nghe được: “…”` kèm `Đúng`, `Sửa`, `Huỷ`, giữ chữ 10 phút. Chỉ `Đúng` đưa chữ đi tiếp như người dùng tự gõ; việc ghi dữ liệu vẫn cần thẻ và nút Xác nhận như mục 3.11.
- **Không có `dxos-stt`:** trả lời `Chưa nghe được tin thoại lúc này. Bạn nhắn chữ giúp nhé.`, không ảnh hưởng chức năng khác. Im lặng hoặc chỉ có tiếng ồn: `Chưa nghe rõ. Bạn nói lại hoặc nhắn chữ nhé.`.
- **Mô hình:** mặc định `small` (`DXOS_STT_MODEL`), tải một lần bằng `make up-voice` và kiểm SHA-256. Chọn mô hình nhỏ nhất nghe được giọng của HTX bằng `make stt-measure DIR=<thư mục .ogg kèm .txt>` (đo tỉ lệ sai từ và thời gian của `base`, `small`, `medium`).

### 3.18a Ảnh, bản tin đọc thành tiếng và ảnh mồ côi trong chat (issue #80)

- **Báo bệnh bằng ảnh (`disease.report`, nông dân):** chọn thửa của hộ mình, gửi một ảnh JPEG hoặc PNG tối đa 5 MB, rồi bấm Xác nhận trên thẻ `Gửi ảnh thửa <mã> để chẩn đoán`. Kết quả là nhãn đứng đầu, độ tin cậy và `Cán bộ sẽ xác nhận kết quả này.` (người xác nhận kết quả bệnh vẫn là cán bộ). Ảnh lớn hơn 5 MB hoặc không phải JPEG/PNG bị từ chối bằng câu của M5, không lưu gì.
- **Không có phiên trình duyệt:** chat gọi API chẩn đoán bằng token của client `dxos-web-service` (vai trò `web-service`, audience `dx-os-core`), không bằng token người dùng. Secret `DXOS_WEB_SERVICE_SECRET` do `./dxos telegram enable` ghi vào `roles.env` của web (`disable` xoá); web đọc biến môi trường trước, rồi tệp. Thiếu secret: `Chưa bật chẩn đoán qua Telegram.`, không lưu và không gọi gì.
- **Cổng:** route `internal-web-disease` (`/api/internal/web/disease/*`, chỉ POST) chỉ có trên cổng nội bộ 9081, chỉ nhận `azp = dxos-web-service` kèm vai trò `web-service`, tối đa 30 lần mỗi phút mỗi token. Các route của người dùng (`workflow`, `disease`, `llm-chat`, `mcp`) từ chối token này.
- **Nghe bản tin:** tin của công cụ `bulletin` có nút `Nghe`. Bấm thì web kiểm tra Piper, rồi bản tin mới nhất của HTX được đọc (tối đa 2.000 ký tự, bỏ dấu markdown) và rơle gửi tệp `ban-tin.wav` bằng `sendDocument`, chú thích `Bản tin <ngày>`. Telegram chỉ nhận ghi âm OGG/Opus, MP3 hoặc M4A và máy chưa có bộ mã hoá, nên âm thanh gửi dưới dạng tệp. Piper không chạy: `Chưa đọc được bản tin lúc này.`, không gửi gì.
- **Chú thích ảnh:** khi không có phiên nào đang chờ ảnh, chú thích của ảnh được xử lý như tin nhắn chữ; trong bước nhận ảnh thì ảnh được dùng và chú thích bị bỏ qua.
- **Ảnh mồ côi:** ảnh đã lưu trong phiên bị xoá khi thẻ bị huỷ, khi phiên bị thay (`/menu`, lệnh khác, `/huy`, `/stop`, nút menu) hoặc khi gặp phiên đã hết hạn; ảnh của hành động đã thực hiện được giữ. Hành động lỗi cũng xoá ảnh của nó.
- **Nhật ký:** `GET /api/journal` trả danh sách rỗng cho nông dân chưa có nông hộ, không còn trả mọi nhật ký mà vai trò đọc được.

### 3.18b Tra cứu và thao tác còn lại trong chat (issue #80)

Mọi dòng của hai nhóm "trong chat" ở bảng phủ (`apps/web/src/application/telegram/coverage.ts`) đều có một công cụ hoặc một hành động phục vụ. Kiểm thử 17 kiểm điều này, không có danh sách ngoại lệ.

**Quy tắc chung:**
- **Vai trò theo đúng route của web.** Vai trò mà route từ chối thì nhận `noPermission`, và quyền được đọc lại lúc bấm Xác nhận. Một công cụ chỉ được phục vụ vai mà route từ chối khi có dòng ngoại lệ ghi bộ lọc dữ liệu cho vai đó và test chứng minh (`tool-route-roles.test.ts`); hiện có `search` cho nông dân và `harvest_schedule` (chỉ quản lý đọc danh sách lứa chưa đặt ngày).
- **Không lộ dữ liệu của nơi khác.** Mã thửa, lô, nông hộ hay thành viên của HTX khác, và của hộ khác đối với nông dân, được trả lời như không tồn tại (`Không tìm thấy …`).
- **Giới hạn:** mỗi câu trả lời tra cứu tối đa 7 dòng; mỗi bước chọn tối đa 8 lựa chọn, mới nhất trước; thẻ xác nhận tối đa 5 dòng. Ngày gõ theo dạng `dd/mm/yyyy`.
- **Tài liệu** chỉ hiện tên và ngày. Chat không bao giờ gửi tệp hay đường dẫn có chữ ký.
- **Dữ liệu cá nhân.** Câu trả lời trong chat riêng có thể chứa tên và số điện thoại của nông hộ, thành viên, đúng với những gì vai trò đó đọc được trên web (đặc tả §8.3). Báo cáo tự động vẫn không chứa dữ liệu cá nhân (mục 3.11, đặc tả §13.3).
- **Mời thành viên không làm trong chat.** Việc mời tạo một tài khoản kèm mật khẩu, nên chỉ làm trong ứng dụng (Mini App hoặc web, mục Thành viên). Không tin nhắn Telegram nào mang mật khẩu. Nhắn `mời thành viên` thì bot trả danh sách thành viên kèm dòng chỉ chỗ mời.

**Tra cứu (chỉ đọc):**

| Câu nhắn | Công cụ | Vai trò | Trả lời |
|---|---|---|---|
| `tìm <từ>` (đầu câu) | `search` | mọi vai trò | kết quả theo loại, kèm mã hoặc tên; nông dân chỉ thấy hộ, thửa của mình và lô có thửa của mình |
| `chứng nhận <mã lô>` | `certificate` | mọi vai trò | lô, sản phẩm, ngày thu hoạch, trạng thái; liên kết truy xuất khi lô đã xuất QR và web có HTTPS |
| `đất thửa <mã>` | `soil` | mọi vai trò (nông dân: thửa của hộ) | số đo mới nhất và nhãn sức khoẻ đất |
| `ảnh thửa <mã>` | `photo` | mọi vai trò (nông dân: thửa của hộ) | ngày và nguồn của ảnh mới nhất; không gửi ảnh hay đường dẫn có chữ ký |
| `nông hộ`, `hộ <tên>` (đầu câu) | `households` | cán bộ, quản lý | danh sách nông hộ, hoặc một hộ kèm các thửa |
| `thành viên`, `mời thành viên` | `members` | quản lý | số thành viên theo trạng thái, những người đang chờ duyệt, và dòng `Mời thành viên mới: mở ứng dụng, mục Thành viên.` |
| `báo cáo bệnh` | `diseases` | cán bộ | các báo cáo bệnh đang chờ người xác nhận |
| `hồ sơ` | `profile` | mọi vai trò | hồ sơ của chính người hỏi, hộ của họ và hồ sơ HTX |
| `tài liệu` | `documents` | cán bộ, quản lý | tên và ngày của tài liệu |
| `đối tác` | `partners` | mọi vai trò | danh sách đối tác |
| `lô hàng <mã lô>` | `lots` | cán bộ, quản lý | chi tiết một lô: trạng thái, sản phẩm, ngày thu hoạch, khối lượng, số thửa, người mua |
| `lịch thu hoạch` | `harvest_schedule` | quản lý | thêm dòng đầu `Chưa đặt ngày: <n> lứa · <thửa>` khi có lứa chưa có ngày thu hoạch |

**Thao tác (thẻ xác nhận; mức `high` có hai thẻ):**

| Câu nhắn | Hành động | Vai trò | Mức |
|---|---|---|---|
| `sửa nhật ký` | `journal.edit` (ghi chú hoặc ngày) | nông dân | `medium` |
| `rút nhật ký`, `xoá nhật ký` | `journal.delete` (nháp hoặc chờ duyệt) | nông dân | `high` |
| `duyệt báo cáo bệnh`, `duyệt bệnh` | `disease.review` | cán bộ | `medium` |
| `bắt đầu lứa mới`, `lứa mới` | `round.start` | cán bộ | `medium` |
| `đặt ngày thu hoạch`, `đổi ngày thu hoạch` | `harvest.schedule` | quản lý | `medium` |
| `tạo lô hàng`, `tạo lô` | `lot.create` (một thửa, khối lượng kg) | cán bộ | `medium` |
| `xuất mã QR`, `xuất QR` | `lot.export_qr` | cán bộ, quản lý | `high` |
| `gửi thông báo` | `notification.announce` (một hộ hoặc cả HTX) | quản lý | `high` |
| `đánh dấu đã đọc` | `notification.read` | mọi vai trò | `medium` |
| `xoá thông báo` | `notification.clear` (50 thông báo mới nhất của chính mình) | mọi vai trò | `high` |
| `duyệt thành viên` | `member.approve` | quản lý | `high` |
| `xoá thành viên` | `member.remove` | quản lý | `high` |
| `sửa hồ sơ` | `profile.edit` (hồ sơ HTX) | quản lý | `medium` |
| `thêm nông hộ` | `household.add` | cán bộ | `medium` |
| `sửa nông hộ` | `household.edit` | nông dân (hộ mình), cán bộ, quản lý | `medium` |
| `xoá thửa` | `parcel.delete` | cán bộ, quản lý | `high` |

### 3.18b Mini-app chỉ tin gateway (v1.24.0)

| Quy tắc | Giá trị |
|---|---|
| Bí mật gateway | mỗi app một bí mật 32 byte ngẫu nhiên (base64url), `DXOS_APP_GATEWAY_SECRET` trong `docker/runtime/<project>/apps/<id>.env`, mode 0600, có cho mọi app |
| Header | mọi route của app trong APISIX đặt `X-Dxos-App-Gateway` bằng bí mật đó |
| App từ chối | 403 khi header thiếu hoặc sai; chỉ `GET /healthz` mở; thiếu bí mật trong môi trường thì từ chối mọi thứ trừ `/healthz` |
| Nâng cấp | `make platform-up` tạo bí mật cho app đã cài và tạo lại container của app đó |
| Không ghi log | bí mật không bao giờ được ghi vào log |

### 3.19 Hành động của mini-app (M9)

| Quy tắc | Giá trị |
|---|---|
| Số hành động tối đa mỗi app | 10 (`agent.actions` trong `app.yaml`) |
| Số gợi ý tối đa mỗi lần hỏi một app | 10 |
| Chu kỳ agent hỏi gợi ý của app | 30 phút, mỗi HTX và mỗi app đã bật |
| Không lặp đề xuất của app | 24 giờ, theo loại `app.<id>.<action>` và đối tượng |
| Hạn của đề xuất app | 72 giờ |
| Cửa sổ chặn khi tự vận hành | 0 phút: chỉ việc `risk` thấp, không `money`, không `food_safety` đủ điều kiện và chạy ở lần tick kế tiếp; không loại nào mở khoá được |
| Quyền duyệt | vai trò trong `approver_roles` của hành động (`officer`, `manager`) |
| Quyền duyệt thông báo nội bộ (`notification.internal`, của A2, A9 và A13) | `officer` và `manager`, vì thông báo này chỉ gửi tới cán bộ và trưởng HTX; thông báo tới hộ (`notification.households`) và các loại khác vẫn chỉ `manager` |
| Thứ tự trong chiến dịch ngày (A9) | sau bản tin, trước các loại chưa biết |
| Tên hành động | `^[a-z][a-z0-9_.]{2,40}$` |
| `payload` | chỉ các từ khoá `type`, `enum`, `minimum`, `maximum`, `minLength`, `maxLength`, `required`, `additionalProperties: false`; tối đa 20 thuộc tính |

- Hành động của app chỉ chạy sau một quyết định, như mọi loại đề xuất khác; không đường nào bỏ qua quyết định ngoài chế độ tự vận hành (mục 3.15).
- Web chạy hành động bằng token của client `dxos-apps-actor` (không có vai trò nào) kèm ba header `X-DXOS-Acting-*` về người duyệt. Với bản nháp của người dùng, web thêm bốn header `X-DXOS-Requested-By-Sub/-Name/-Role` và `X-DXOS-Requested-At` (người gửi; tên mã hoá phần trăm, ≤ 200 ký tự). Gateway xoá cả bảy header này ở mọi route app, trừ route hành động và route kiểm chỉ nhận client đó; app chỉ tin header khi `azp` của token là `dxos-apps-actor`.
- Khoá manifest v2 (từ 1.34.0): tối đa 3 tên kiểm mỗi hành động (`^[a-z][a-z0-9_]{1,30}$`), `guardrails.bounds.<trường>.reason_vi` ≤ 200 ký tự, `intake` tối đa 5 câu ví dụ ≤ 120 ký tự và mô tả trường ≤ 120 ký tự, `checks_path` không kết thúc bằng `/`. Route kiểm trả `{ok: boolean}` trong 3 giây; câu trả lời khác hoặc quá hạn là "chưa kiểm được", không bao giờ cho qua.
- Ảnh của bản nháp (từ 1.36.0): tối đa 5 MB, JPEG hoặc PNG, một ảnh mỗi bản nháp, khoá `intake/<mã HTX>/<uuid>.jpg|png` trong `agrimarket-private`; đường dẫn xem của người duyệt sống 60 giây và chỉ cấp cho ảnh đã quét sạch (`409` khi chưa quét, `410` khi đã cách ly). Lúc quyết, lõi đọc lại ảnh: ảnh mất khỏi bucket (bị cách ly hoặc xoá) hoặc đổi nội dung làm đề xuất `stale` ("Ảnh đính kèm đã bị xoá, bị cách ly hoặc đã thay đổi."); kho ảnh lỗi thì `503 POLICY_CHECK_UNAVAILABLE`, đề xuất giữ nguyên (lúc tạo cũng vậy). Chỉ `photo: required` được hỏi như một bước; `optional` chỉ giữ ảnh gửi kèm câu. Ảnh gửi kèm một câu mà A7 không đổi thành hành động nhận ảnh, hoặc của yêu cầu hết hạn, bị xoá; ảnh của đề xuất đã gửi ở lại cùng đề xuất.
- Bản nháp của người dùng (từ 1.36.0): một tin nhắn (`source_ref`) là một đề xuất, kể cả khi bản đầu đã được quyết; hai tin nhắn là hai đề xuất, không có cửa sổ lặp. Luật `self_approval` chặn người gửi tự duyệt trừ khi `risk = low` và không `money`, không `food_safety`. Lời báo kết quả cho người gửi chỉ có với `origin = user`, không bao giờ cho lần tự chạy. Văn bản `intake` của plugin vào A7 có giới hạn (5 ví dụ, mỗi chuỗi 120 ký tự) và được coi là dữ liệu.
- Lớp chính sách (từ 1.34.0): `rbac`, `food_safety`, `money`, `bounds`, `plugin_checks` và `self_approval` chạy lúc tạo và lúc quyết, không dùng LLM. Kiểm của plugin chờ tối đa 3 giây; không có câu trả lời `{ok: boolean}` sạch thì tạo hoặc quyết trả 503 `POLICY_CHECK_UNAVAILABLE`, đề xuất giữ nguyên và không bao giờ thành `stale` vì lỗi. Kế toán (`accountant`, từ 1.44.0) duyệt được đúng các hành động `money` của plugin có `accountant` trong `approver_roles`: danh sách, chi tiết, ảnh bằng chứng và quyết định của vai này chỉ gồm các đề xuất đó, đề xuất khác trả `404` (đọc và quyết định; vai khác ngoài `approver_roles` vẫn `403`). Danh sách lọc loại đề xuất ngay trong SQL. Hành động `money` luôn duyệt từng việc: người đã gửi hoặc đã sửa không tự duyệt ở mọi mức rủi ro, `agent.proposal.approved` ghi đủ verdict (luật, kết quả, lý do), `digest`, `evidence_sha256`, các trường đã sửa (trước và sau) và vai người duyệt. Kế toán không tạo đề xuất qua MCP. Telegram: thẻ duyệt tới kế toán đã liên kết (kèm nút "Mở trên web" tới `/accountant/ai`), lúc bấm vai được kiểm lại, hành động `money` rủi ro `high` cần hai lần bấm (lần đầu chỉ hỏi, nút `c` mới quyết), kế toán không có lệnh chiến dịch hay tự lái. Duyệt lô: tối đa 50 mã, cùng một loại, tuần tự, ngân sách 25 giây (mục chưa kịp xử lý trả `not_processed`); `high`, `money`, `food_safety` và verdict `require_human` luôn duyệt từng cái. Đề xuất tạo trước 1.34.0 (`policy` NULL) được xử lý như không có verdict.
- Lỗi 4xx của app ghi `failed` kèm câu tiếng Việt của app và không tự thử lại. Gỡ app, hoặc tắt app cho HTX, làm các đề xuất đang mở của app chuyển `expired`.
- App do AI sinh ra (`generated: true`) không được khai hành động; `./dxos validate` từ chối.

### 3.20 Kế hoạch mùa vụ (A11, M11)

> Đã mở từ 1.45.0 (ADR 0005): A11 chạy cho mọi HTX, không cần `DXOS_LABS`. HTX không có chỉ tiêu nào thì không có kế hoạch.

- **Lịch:** A11 soạn kế hoạch quý vào ngày đầu quý lúc 06:15 (giờ Việt Nam), và ở lần chạy đầu tiên khi quý hiện tại chưa có kế hoạch đang áp dụng hay bản nháp. Một quý đã soạn, đã có kế hoạch hoặc bị web từ chối thì không chạy lại; lỗi mạng được thử lại ở chu kỳ sau. HTX chưa có chỉ tiêu nào để lập kế hoạch (kể cả chỉ tiêu của plugin có `strategy:`) thì lần chạy ghi một dòng `skipped` và quý chưa tính là đã xong: agent hỏi lại mỗi ngày từ 06:15, nên chỉ tiêu hay plugin thêm giữa quý vẫn có kế hoạch.
- **Luật đặt mục tiêu, LLM chỉ viết lời:** web tính số liệu (sản lượng, nhật ký đúng hạn, thửa có bệnh, doanh thu cửa hàng khi đã cài `tea-shop`) cho quý này, cùng kỳ năm trước và quý trước. Mục tiêu là số cùng kỳ năm trước cộng bước cố định:
  - mục tiêu tăng: làm tròn (số × 1,05);
  - mục tiêu giảm: làm tròn một chữ số thập phân (số × 0,9);
  - mục tiêu không có số cùng kỳ năm trước thì bỏ, không bao giờ tự bịa.
- **Ưu tiên và sáng kiến:** LLM chỉ nhận số liệu và mục tiêu, trả tối đa 5 ưu tiên (mỗi cái tối đa 160 ký tự) và tối đa 5 sáng kiến thuộc loại `miniapp`, `training`, `partner`, `expand`, `outside`; loại khác bị bỏ. Khi LLM lỗi, mỗi mục tiêu có một ưu tiên (`Tăng <nhãn>` hoặc `Giảm <nhãn>`) và không có sáng kiến. Việc ngoài hệ thống (vay vốn, hợp đồng, quyết định của đại hội xã viên) chỉ là sáng kiến loại `outside` dạng chữ; không có gì chạy chúng.
- **Một bản nháp mỗi quý:** bản nháp thứ hai cho cùng quý trả `existing`. Duyệt kế hoạch (`strategy.adopt`, mức `medium`, người duyệt `manager`, không bao giờ tự chạy) thay kế hoạch đã áp dụng trước đó của quý bằng kế hoạch mới.
- **Cảnh báo:** kế hoạch có mục tiêu kém hơn cùng kỳ năm trước (ví dụ do người duyệt sửa tay) mang cảnh báo `Mục tiêu <nhãn> thấp hơn cùng kỳ năm trước` và không bao giờ đủ điều kiện tự chạy (kiểm thử 37).
- **Áp dụng:** từ chu kỳ sau khi duyệt, chiến dịch ngày (A9) xếp việc thuộc mục tiêu của kế hoạch trước (mục 3.12) và cải tiến hằng tuần (A10) báo mục tiêu đang chậm (mục 3.13). Báo cáo thứ Hai so số thực tế với cùng kỳ năm trước, không so với mục tiêu do A11 đặt.

### 3.21 Xưởng mini-app (A12, M13)

> Đã mở từ 1.45.0 (ADR 0005): A12 chạy cho mọi HTX, không cần `DXOS_LABS`. Không có khoá nhà cung cấp viết code thì vẫn rơi về "sổ tự tạo".

- **Một yêu cầu đang xây cho mỗi HTX** (trạng thái `new`, `asking`, `spec_proposed`, `spec_approved`, `building`). Tối đa 5 câu hỏi (mỗi câu tối đa 160 ký tự); mô tả yêu cầu 5 đến 500 ký tự.
- **Chọn cách rẻ nhất:** bật app có sẵn trong kho, rồi mẫu Sổ tự tạo, rồi mới viết mã. Chỉ cấu hình Ollama thì chỉ có hai cách đầu.
- **Buồng xây (`build`):** chỉ có khoá, địa chỉ và mô hình của công cụ viết mã, `HTTPS_PROXY` và thư mục `/work`; không có Docker socket, biến của lõi, mạng của lõi hay `postgres`. Ra ngoài chỉ qua proxy theo danh sách host cho phép; host khác nhận 403. Tối đa 30 phút và 60 lượt mỗi vòng, 3 vòng.
- **Bảy cổng, không bỏ qua được:** `manifest`, `markup`, `kit`, `tests`, `deps`, `files`, `run` (cộng cổng `review` của AI thứ hai). Mã cổng chạy từ image, không từ thư mục của app. Một phát hiện `high` của `review` là trượt.
- **App xây xong** chỉ vào kho cho HTX yêu cầu (`owner_htx`), chạy trên mạng riêng `dxos-gen-<id>` chỉ thấy `apisix` và `postgres`, và không được khai `agent.actions` (chỉ số liệu chỉ đọc). Cài và gỡ là `miniapp.install` và `miniapp.remove`, mức `high`, qua đường `platform.app_requests` và `./dxos worker`.
- **Ảnh chụp:** bốn ảnh (desktop và điện thoại, sáng và tối) gửi một lần qua Telegram dưới dạng album; chú thích tối đa 1024 ký tự, mỗi ảnh tối đa 5 MB; album không có nút, nút duyệt nằm ở tin đề xuất `miniapp.install` gửi sau.

### 3.21a Việc có nghiệm thu và người chịu trách nhiệm (WP05-02)

> Giả thuyết cho pilot "thu mua, cân, quyết toán"; RACI cố định nằm ở `domain/agent/pilot-raci.ts`. Không cờ nào được bật bởi thay đổi này.

- **Chỉ bước S7** ("Đối chiếu nháp với sổ giấy") có `needs_acceptance`. Người nhận việc (kế toán) bấm "Gửi nghiệm thu" (`submit`, đặt `submitted_at`, **bắt buộc** `outcome_vi` đã cắt khoảng trắng, 1 đến 300 ký tự; thiếu hoặc rỗng là **422 `OUTCOME_REQUIRED`**); việc vẫn `in_progress`. `done` thường trên việc này bị **403 `ACCEPTANCE_REQUIRED`**, kể cả của trưởng HTX; chỉ `accept` đóng việc. Trigger `staff_tasks_guard` còn chặn `done` khi chưa có `submitted_at` (trừ `closed_reason = 'source_closed'`), là chốt chặn thứ tự chứ không biết ai đóng.
- **Ai nghiệm thu: người chịu trách nhiệm (A) của bước, tra lúc hành động** từ `core.step_owners (htx_profile_id, step_code, accountable_user_id, backup_user_id)`: người được ghi nếu còn hoạt động với vai A của bước; nếu không thì người thay thế; nếu không thì bất kỳ trưởng HTX đang hoạt động (**trạng thái suy giảm**: A không còn là một người). Không có hàng cho bước đó cũng là trạng thái suy giảm. Không kiểm được danh bạ (Keycloak) thì **503**, không bao giờ coi là "được".
- **Không tự nghiệm thu, không có ngoại lệ.** Người đã gửi nghiệm thu (R) không bao giờ nghiệm thu hoặc từ chối việc của chính mình, kể cả khi họ là A, kể cả khi họ là trưởng HTX duy nhất: **403 `SELF_ACCEPTANCE_FORBIDDEN`**, việc không đổi. Khi A trỏ đúng vào người đã gửi, người khác cũng bị **403 `NOT_ACCEPTOR`**: việc nằm chờ và hiện `no_acceptor: true` trong `GET /api/staff-tasks?scope=all` của trưởng HTX (chưa có danh sách mồ côi riêng; WP23-03). Gỡ bằng cách đổi `step_owners` (`PUT /api/step-owners/[stepCode]`). Giao lại việc **xoá `submitted_at`**: người nhận mới phải tự gửi nghiệm thu lại, nên giao lại không bao giờ biến một bài đã gửi của người khác thành bài do người được A nghiệm thu. Trigger còn từ chối đổi người nhận khi `submitted_at` còn đặt (DX409), kể cả ghi tay vào bảng.
- **Từ chối (`reject`)** cần lý do (tối đa 300 ký tự), xoá `submitted_at`, việc vẫn `in_progress` để người nhận làm lại; lý do chỉ nằm ở sự kiện kiểm toán `staff.task.rejected`, người nhận chưa thấy lý do qua API (giới hạn đã biết).
- **Mỗi chủ thể một việc mở:** hai việc chưa `done` cùng `(htx, step_code, subject_kind, subject_id)` không có; lần tạo thứ hai trả `duplicate_subject` (đề xuất `staff.task.create` thất bại với "Đã có việc chưa xong cho đối tượng này."). Có thể tạo lại khi việc cũ đã `done`. Việc không có chủ thể hoạt động như trước.
- **Kế toán thấy việc:** `accountant` xem (`scope=mine`), bắt đầu, gửi nghiệm thu và xong việc **của chính mình**; không giao lại, không xem cả HTX, không nghiệm thu. Danh bạ giao việc của A8 vẫn chỉ là trưởng HTX và cán bộ; việc `pilot.<bước>` chỉ giao cho vai R của bước (`assignableRolesFor`); giao lại và `GET /api/staff-tasks/assignees?task_id=` của việc có `step_code` cũng chỉ nêu người có vai R đó, việc thường giữ nguyên trưởng HTX và cán bộ.
- **Bằng chứng khi giao lại và khi xong việc (WP05-04, chỉ khi `DXOS_STAFF_TASK_HANDOVER` bật):** giao lại (từng việc và hàng loạt) bắt buộc kèm `reason_code` trong danh sách cố định `absence`, `workload`, `wrong_person`, `role_change`, `left_cooperative`; mã được ghi vào `details` của đúng sự kiện `staff.task.reassigned` đã có (`{ actor, task_id, reason_code }`, mỗi việc một sự kiện), không nhận văn bản tự do. `POST /api/staff-tasks/[id]/done` bắt buộc `outcome_vi` (1..300 ký tự sau khi cắt khoảng trắng; cột chỉ chứa 300) cho mọi việc, lưu vào cột đó, và được kiểm **sau** việc tồn tại, quyền sở hữu và luật nghiệm thu (nên việc cần nghiệm thu vẫn trả 403 `ACCEPTANCE_REQUIRED`). Câu kết quả là văn bản người gõ nên **bị che `<redacted>` trong sự kiện kiểm toán cấp dòng** của `platform.staff_tasks` (migration `20261204081100_audit_redact_staff_task_outcome`); dòng việc vẫn giữ chữ. Kết quả đã ghi trước migration này (đường gửi nghiệm thu) còn nguyên trong nhật ký vì nhật ký chỉ thêm. Mọi việc có thêm `source_ref` (loại nguồn và đường dẫn mà vai của người xem mở được, hoặc `null`; việc từ phiếu chăm sóc đi qua hội thoại của phiếu khi `DXOS_CARE_TICKETS` bật, việc do đề xuất tạo đi tới `/<vai>/ai?proposal=<id>` cho trưởng HTX và cán bộ, kế toán không có vì API ẩn loại đề xuất đó).
- **Giao lại: bảo đảm gì và không bảo đảm gì (WP05-04).** Bảo đảm: người nhận phải là thành viên hoạt động có vai giữ được việc, không thì 422 `INVALID_ASSIGNEE` và không đổi dòng nào; giao hàng loạt trả mọi việc của người cũ vào đúng một trong ba nhóm: `moved`, `not_moved` (kèm `reason`: `ROLE_CANNOT_HOLD`, `ACCEPTOR_IS_TARGET`, `CHANGED`), hoặc `remaining` (quá giới hạn 200 việc mỗi lần; gọi lại). **Không bảo đảm:** việc không giao được vẫn ở lại với người đi cho đến khi có người xử lý (chúng hiện ở danh sách mồ côi), nên một lần gọi không để lại "không ai bị bỏ rơi"; và tư cách thành viên của người nhận đọc qua bộ nhớ đệm 5 phút của danh bạ Keycloak, câu UPDATE không kiểm lại, nên người vừa bị khoá trong 5 phút gần nhất vẫn có thể nhận việc (thư mục chưa có cách đọc mới một người với giá rẻ; mỗi lần đọc lại là cả danh sách vai).
- **Màn hình việc (WP05-04):** mỗi việc có một liên kết tới nguồn của nó (`source_ref`), gọi theo loại: "Mở hội thoại", "Mở quyết toán", "Mở phiếu cân", "Mở đề xuất AI"; loại lạ là "Mở nguồn"; `source_ref` là `null` thì không có liên kết nào. Liên kết này **hiện cả khi công tắc tắt** (là phần mới, không thay đổi request nào). Khi nguồn là hội thoại, liên kết "Mở hội thoại" riêng không hiện nữa. **Chỉ khi `DXOS_STAFF_TASK_HANDOVER` bật:** "Xong" của việc không cần nghiệm thu mở hộp thoại "Xong việc" và gửi `outcome_vi` đã cắt khoảng trắng (1 đến 300 ký tự, giống máy chủ; hộp thoại có bộ đếm và máy chủ từ chối thì hộp thoại giữ nguyên chữ đã gõ). "Giao lại" bắt buộc chọn một trong năm lý do cố định (không có ô tự do; mỗi lựa chọn là radio bắt buộc). Trưởng HTX có mục "Việc chưa có người phụ trách" trong trang việc (do bảng việc hiển thị), đọc `GET /api/staff-tasks/orphans`, giao lại từng việc, và giao hết việc của một người đã rời HTX qua `reassign-bulk` sau một bước xác nhận ghi số việc; kết quả liệt kê từng việc chưa giao kèm lý do. Cán bộ và kế toán không gọi hai route này. **Khi công tắc tắt**, "Xong" và "Giao lại" gửi đúng request như trước (không có `outcome_vi`, không có `reason_code`), không có hộp thoại lý do hay kết quả, không có mục việc chưa có người phụ trách.
- **Việc mồ côi và giao lại hàng loạt (chỉ `manager`):** **Chỉ khi `DXOS_STAFF_TASK_HANDOVER` bật (mặc định tắt: hai route trả 404 trước khi đọc phiên hay cơ sở dữ liệu).** `GET /api/staff-tasks/orphans` liệt kê việc chưa `done` của người không còn là thành viên hoạt động của HTX (`assignee_inactive`) và việc chờ nghiệm thu mà không ai nghiệm thu được (`no_acceptor`). `POST /api/staff-tasks/reassign-bulk { from_ref, to_ref }` giao mọi việc chưa `done` của `from_ref` cho `to_ref` trong một giao dịch, mỗi việc một sự kiện `staff.task.reassigned` như giao lại từng việc, xoá `submitted_at`. Việc không giao được ở lại với người cũ và được nêu lý do: `to_ref` không giữ được vai của bước (`ROLE_CANNOT_HOLD`), hoặc `to_ref` là người nghiệm thu duy nhất của việc đó (`ACCEPTOR_IS_TARGET`: không ai tự nghiệm thu việc của mình). Việc của người đã nghỉ không được tính là tải của ai: số việc đang mở chỉ gắn cho người danh bạ còn liệt kê (A8), phần còn lại hiện ở danh sách mồ côi. Chưa có: hook khi xoá thành viên và khi manager nghỉ (WP23-03). **Không hoàn lại được:** giao lại xoá `submitted_at` của mọi việc đã gửi nghiệm thu mà nó chuyển đi (người nhận mới phải gửi lại), và giao ngược lại không khôi phục dấu đó; kết quả đối chiếu `outcome_vi` vẫn còn. **Khác với giao lại từng việc:** giao từng việc không kiểm người nghiệm thu, còn giao hàng loạt để lại việc mà `to_ref` là người nghiệm thu duy nhất (kể cả chế độ suy giảm khi `to_ref` là manager duy nhất); đây là khác biệt có chủ ý, giao từng việc không đổi. Mỗi lần gọi giao tối đa **200** việc, cũ nhất trước (thứ tự của danh sách); phần còn lại là `remaining` (việc giao được mà chưa thử, đếm vào lúc liệt kê: việc được giao cho `from_ref` trong lúc gọi không được tính nên lần gọi sau vẫn có thể còn việc; việc bị từ chối không tính), gọi lại để tiếp tục (an toàn khi lặp: việc đã giao không còn thuộc `from_ref`). Giao dịch có hạn cố định 35 giây; quá hạn thì `409 STAFF_TASK_BULK_TIMEOUT`, chưa việc nào được đổi.
- **`data_status`** (`real`, `synthetic`, `insufficient_evidence`; null = chưa nói) nằm trên việc và được trả ra; không bao giờ mặc định là `real`, hàng cũ không được điền.
- **`core.step_owners`** do trưởng HTX đặt qua `GET /api/step-owners` và `PUT /api/step-owners/[stepCode]` (chỉ `manager`, chỉ HTX của mình): cả A và người thay thế phải là thành viên đang hoạt động của HTX với vai A của bước, người thay thế khác A. Chỉ bước có nghiệm thu (hiện là S7) mới đặt và liệt kê được người chịu trách nhiệm; các bước tiền (S5, S9, S10) và mọi bước không nghiệm thu bị **422 `INVALID_STEP_OWNER`**, vì không có gì đọc bảng này cho chúng. Trigger `staff_tasks_guard` còn từ chối mọi UPDATE đổi `needs_acceptance` và đọc giá trị cũ của nó khi chặn `done`.
- **Hai giới hạn đã biết của quy tắc nghiệm thu:** (1) "còn hoạt động" đọc qua bộ nhớ đệm danh bạ tới 5 phút, nên người vừa bị khoá có thể còn được coi là A trong khoảng đó; (2) A không được kiểm lại bên trong câu UPDATE `accept`/`reject` (chỉ bên trong dịch vụ trước khi ghi), nên đổi `step_owners` đúng lúc đó vẫn cho lần nghiệm thu đang chạy hoàn tất.
- Kiểm soát hai người cho tiền (huỷ phiếu, chi trả, điều chỉnh sổ) **không** thuộc phần này.

### 3.22 Bàn cân và giá lá tươi hằng ngày (GĐ1 S3)

Bàn cân ghi phiếu cân búp tươi (`fresh_leaf_tickets`) theo phẩm cấp và giá của ngày. Phiếu không sửa được: sai thì huỷ và cân lại.

- **Phẩm cấp (`leaf_grades`).** Mỗi HTX tự đặt danh sách phẩm cấp (tên tối đa 60 ký tự, không trùng trong HTX, `sort_order` 0 đến 1000). Chỉ `manager` thêm, đổi tên hoặc ẩn (`active = false`). Phẩm cấp ẩn không cân được. Mọi vai của HTX đọc được danh sách.
- **Giá hằng ngày (`daily_leaf_prices`).** Mỗi phẩm cấp có một giá cho mỗi ngày lịch giờ Việt Nam, số nguyên đồng/kg từ 1 đến 10.000.000. Chỉ `manager` công bố, bằng `PUT /api/leaf-prices/today`; công bố lại trong ngày thì ghi đè các dòng. Phẩm cấp phải đang dùng và thuộc HTX, nếu không cả yêu cầu bị từ chối và không ghi gì. Giá kỳ trước là giá công bố gần nhất trước hôm nay, dù cách bao nhiêu ngày (`yesterday_vnd_per_kg`, `prior_date`); nó chỉ để so sánh và để điền sẵn ô nhập, không thành giá hôm nay. Nút "Giữ nguyên giá kỳ trước cho hôm nay" chỉ công bố các phẩm cấp chưa có giá hôm nay, qua đúng `PUT /api/leaf-prices/today` (cùng kiểm tra và nhật ký); phẩm cấp chưa từng có giá để trống và được nêu tên trong xác nhận. Phiếu chép giá lúc ghi, nên đổi giá sau đó không đổi phiếu cũ.
- **`NO_PRICE_TODAY`.** Phẩm cấp chưa có giá của ngày cân thì trả 409 `NO_PRICE_TODAY`, không tạo phiếu.
- **Số phiếu.** `{HTX}-PC-YYYYMMDD-NNN`, ví dụ `TC-PC-20261128-001`. `YYYYMMDD` là ngày giờ Việt Nam của `weighed_at`; `NNN` đánh từ 001 theo từng HTX và từng ngày, lấy số kế tiếp dưới khoá tư vấn (advisory lock) của HTX và ngày; số phiếu duy nhất toàn bảng.
- **Đầu vào.** `household_id`, `parcel_id`, `grade_id`, `gross_kg`, `deduction_pct`, `client_id` (tuỳ chọn, UUID). `gross_kg` lớn hơn 0 và tối đa 5000; `deduction_pct` từ 0 đến 30; cả hai tối đa một chữ số thập phân. `deduction_pct` là một ô trừ chung (mưa, tạp chất, nước); không có ô riêng cho từng lý do. Thân request không nhận khoá lạ (400 `VALIDATION_ERROR`): không có trường ngày, giờ hay cờ bỏ qua cách ly. `weighed_at` là giờ máy chủ.
- **Cách tính (`computeTicket`).** Tính bằng số nguyên theo phần mười, không dùng số thực. `net_kg = gross_kg × (1 − deduction_pct / 100)`, làm tròn đến 0,1 kg, nửa làm tròn lên. `amount_vnd = net_kg × price_vnd_per_kg`, làm tròn đến đồng, nửa làm tròn lên. `amount_vnd` là số nguyên 64 bit (BigInt), API trả dưới dạng chuỗi thập phân. Cơ sở dữ liệu còn có ràng buộc `CHECK` cho giá, % trừ và kg cân.
- **Khoá cách ly tuyệt đối.** Trước khi ghi, giao dịch khoá dòng nương (`SELECT ... FOR UPDATE`) rồi áp quy tắc (a) mục 3.2 với D là ngày cân: lần phun của nương có `entry_date` không sau cuối ngày D và `safe_harvest_date` sau cuối ngày D thì chặn, bất kể lứa, vai người phun hay trạng thái nương; `DRAFT` và `REJECTED` không tính; lần phun ghi cho ngày sau D không chặn hôm nay. Bị chặn thì trả 409 `PARCEL_IN_WITHDRAWAL` kèm `safe_from` (`YYYY-MM-DD`), không tạo phiếu. Không có trường nào bỏ qua được khoá này, kể cả với `manager`. Việc tạo hoặc sửa nhật ký phun cũng khoá cùng dòng nương, nên một lần phun và một phiếu cân của cùng nương không đi lọt nhau.
- **Nương hợp lệ.** Nương phải thuộc hộ và HTX của người cân (nếu không 404 `NOT_FOUND`). Nương `DRAFT` chưa cân được (422 `DOMAIN_ERROR`).
- **Lứa của phiếu (`cycle_id`).** Lứa đang mở của nương; nếu không có thì lứa vừa đóng gần nhất; nương chưa từng có lứa thì để rỗng. Cân không tự tạo lứa.
- **`client_id` và gửi lại.** Khoá duy nhất `(created_by_id, client_id)`. Gửi lại cùng `client_id` trả 200 với phiếu đầu tiên và không tạo thêm; phiếu mới trả 201. Hai lần gửi đua nhau cũng chỉ ra một phiếu.
- **Huỷ phiếu.** `accountant` hoặc `manager` huỷ bằng `POST /api/leaf-tickets/[id]/void` kèm `reason` (3 đến 200 ký tự). Chỉ huỷ được phiếu `VALID` chưa vào kỳ quyết toán (`settlement_id` rỗng). Phiếu đã vào kỳ quyết toán trả 409 `TICKET_SETTLED`; phiếu đã huỷ trả 409 `TICKET_VOIDED`. Phiếu huỷ giữ nguyên dòng (trạng thái `VOIDED`, người huỷ, lý do, giờ huỷ) và không tính vào tổng kg, tổng tiền và đối chiếu thu hoạch.
- **Vai.** `accountant` và `manager` tạo phiếu; `officer` chỉ xem. Nông dân chỉ xem phiếu của chính hộ mình (`GET /api/leaf-tickets/mine`); phiếu của hộ khác trả 404.
- **Đèn cách ly.** `GET /api/parcels/[id]/withdrawal-status` cho màn hình cân biết nương có bị chặn không; kết quả này chỉ để hiện đèn, phiếu vẫn được kiểm lại trong giao dịch tạo.
- **Xuất CSV.** Tối đa 366 ngày và 20.000 dòng mỗi lần; cột gồm số phiếu, giờ cân (giờ Việt Nam), hộ, nương, phẩm cấp, kg cân, % trừ, kg tịnh, giá, thành tiền, trạng thái, lý do huỷ. Ô bắt đầu bằng `=`, `+`, `-`, `@`, tab hoặc xuống dòng được thêm dấu nháy đơn đầu ô để bảng tính không chạy nó như công thức.
- **Mini-app `leaf-purchase`.** Việc thu mua búp tươi nay thuộc lõi: app này ẩn khỏi Kho ứng dụng và thanh điều hướng khi `DXOS_LABS` tắt.

### 3.23 Sổ cái xã viên, vật tư ứng và quyết toán kỳ (GĐ1 S4)

Tiền luôn là số nguyên đồng (VND). `amount_vnd` là BigInt trong cơ sở dữ liệu và là chuỗi số nguyên thập phân trong API; tiền được cộng và so sánh bằng số nguyên.

- **Vật tư và phiếu ứng.** Mỗi HTX có danh mục vật tư (`input_items`: tên tối đa 80 ký tự và không trùng trong HTX, đơn vị tối đa 20, đơn giá 0 đến 100.000.000 đ, loại `FERTILIZER`, `PESTICIDE` hoặc `OTHER`). `manager` và `accountant` thêm hoặc sửa; vật tư loại `PESTICIDE` có thể gắn một thuốc của danh mục S1, loại khác thì không. Phiếu ứng (`input_advances`) do `accountant` hoặc `manager` ghi: số lượng lớn hơn 0, tối đa 100.000 và tối đa hai chữ số thập phân; ngày ứng mặc định hôm nay và không ở tương lai; vật tư phải còn dùng và có đơn giá lớn hơn 0. **Thành tiền = số lượng × đơn giá, làm tròn đến đồng, nửa làm tròn lên**, tính bằng số nguyên theo phần trăm. Đơn giá được chép lúc ghi nên đổi giá sau đó không đổi phiếu cũ. Số phiếu `{HTX}-VT-YYYYMMDD-NNN`, đánh từ 001 theo từng HTX và từng ngày dưới khoá tư vấn. Gửi lại cùng `client_id` (UUID) trả 200 với phiếu đầu tiên, không ghi thêm. Phiếu ứng không sửa: sai thì huỷ và ghi lại.
- **Huỷ phiếu ứng** chỉ khi phiếu `VALID` và chưa vào quyết toán (`settlement_id` rỗng): đã vào quyết toán trả 409 `ADVANCE_SETTLED`, đã huỷ trả 409 `ADVANCE_VOIDED`. Phiếu cân cũng chỉ huỷ được khi chưa vào quyết toán (mục 3.22).
- **Quy ước dấu của sổ.** `member_ledger_entries.amount_vnd` dương nghĩa là HTX nợ hộ, âm nghĩa là hộ nợ HTX. Số dư sổ của một hộ là tổng mọi dòng sổ của hộ.
- **Sổ chỉ thêm, không sửa.** Trigger cơ sở dữ liệu từ chối mọi `UPDATE`, `DELETE` và `TRUNCATE` trên `member_ledger_entries`. Sửa sai bằng một dòng `ADJUSTMENT` mới. Bốn loại dòng: `LEAF_CREDIT` (tiền búp, dương), `INPUT_DEBIT` (vật tư, âm), `PAYOUT` (chi trả, âm), `ADJUSTMENT` (điều chỉnh, khác 0). Không có loại dòng riêng để mang nợ sang kỳ sau.
- **Sổ chỉ được ghi khi chốt kỳ, khi chi trả và khi điều chỉnh.** Ghi phiếu cân hay phiếu ứng không ghi sổ. Số dư `balance_vnd` mà các route đọc sổ trả là số tạm tính: số dư sổ cộng tiền các phiếu cân chưa quyết toán trừ tiền các phiếu ứng chưa quyết toán.
- **Công thức chốt, cho mỗi hộ có phiếu cân hoặc phiếu ứng chưa quyết toán.** `L` là tiền búp, `A` là tiền vật tư ứng, `outstanding` là số dư sổ của hộ trừ tổng `payable_vnd` của các dòng quyết toán cũ chưa trả (âm là nợ). Khi đó `net = L − A + outstanding`; `payable_vnd = max(0, net)`; `debt_out_vnd = max(0, −net)`; `debt_in_vnd = max(0, −outstanding)` (chỉ để hiện trên phiếu). Sổ nhận đúng hai dòng: `LEAF_CREDIT +L` nếu `L > 0` và `INPUT_DEBIT −A` nếu `A > 0`; nợ cũ đã nằm sẵn trong số dư nên không ghi lại. **Bất biến:** sau khi chốt, số dư sổ của hộ trừ tổng `payable_vnd` của mọi dòng chưa trả bằng `−debt_out_vnd` của dòng vừa chốt. Hộ không có phát sinh trong kỳ không có dòng quyết toán; nợ của hộ vẫn nằm trong sổ và được trừ ở kỳ đầu tiên hộ có phát sinh.
- **Kỳ quyết toán (`settlement_periods`).** Mã `{HTX}-QT-YYYYMMDD` theo `date_to`. `accountant` hoặc `manager` tạo kỳ `DRAFT`: `date_to` không sau hôm nay (422 `DOMAIN_ERROR`); chỉ một kỳ `DRAFT` mỗi HTX (422); kỳ mới phải bắt đầu đúng ngày sau `date_to` của kỳ gần nhất, nên các kỳ liền nhau, không chồng và không hở (422 với câu nêu ngày bắt đầu đúng); kỳ đầu tiên không được bắt đầu sau ngày của phiếu cân hoặc phiếu ứng chưa quyết toán sớm nhất (422 "Còn phiếu trước ngày bắt đầu kỳ."). Kỳ `DRAFT` hiện số tạm tính từng hộ.
- **Chốt kỳ chỉ do `manager`** (`POST /api/settlements/[id]/close`), từ giao diện hoặc API; không agent hay lịch nào chốt. Chốt chạy trong một giao dịch cho cả HTX: gom **mọi phiếu cân `VALID` và phiếu ứng `VALID` chưa quyết toán đến hết `date_to`**, kể cả phiếu trước `date_from`, ghi mỗi hộ một dòng `member_settlements`, gắn `settlement_id` vào phiếu, ghi sổ, rồi đặt kỳ `CLOSED` cùng người và giờ chốt. Người tạo và người chốt đều được ghi tên; cùng một người giữ cả hai vai vẫn chuẩn bị rồi chốt được. Chốt lần hai trả 409 `PERIOD_CLOSED` và không ghi gì.
- **Xác nhận lại khi số đổi (`PERIOD_CHANGED`).** Yêu cầu chốt kèm `expected_household_count` và `expected_payable_total_vnd` mà hộp xác nhận đã hiện. Nếu số tính lại khác thì trả 409 `PERIOD_CHANGED` kèm `totals` mới, không ghi gì, và giao diện hiện lại hộp xác nhận. Cùng mã trả khi phiếu đổi giữa lúc khoá và lúc gắn.
- **Chi trả.** `accountant` hoặc `manager` ghi `POST /api/settlements/[id]/lines/[lineId]/payout` với `method` `TRANSFER` hoặc `CASH` và `ref` tuỳ chọn (tối đa 60 ký tự). Chỉ dòng có `payable_vnd > 0` (nếu không 409 `NOTHING_TO_PAY`) và chỉ một lần (lần hai 409 `ALREADY_PAID`; hai người ghi cùng lúc thì một người thành công). Ghi một dòng `PAYOUT −payable_vnd`. Hộ chưa khai tài khoản vẫn ghi `TRANSFER` được; khi đó phiếu không có QR.
- **Đăng nhập lại cho thao tác tiền & thao tác PHI/nhạy cảm của cán bộ (khi bật `DXOS_MONEY_STEP_UP`, mặc định tắt).** Đổi tài khoản ngân hàng của hộ (`PUT /api/households/[id]/bank`), chốt kỳ, ghi chi trả, cập nhật/xóa nhãn PHI thuốc BVTV (`PUT`/`DELETE /api/pesticides/[id]/label`), duyệt thu hoạch (`POST /api/parcels/[id]/approve-harvest`) và xuất mã QR lô (`POST /api/lots/[id]/export-qr`) đòi `auth_time` của phiên trong 15 phút (N = 15 phút; claim `auth_time` của Keycloak, không đổi khi làm mới token); cũ hơn hoặc không có thì 401 `REAUTH_REQUIRED` trước mọi ghi, và vai sai vẫn nhận 403. Cũng đòi bước này, cùng đáp 401 như route chi trả và không gọi repository khi cũ: điều chỉnh sổ (`POST /api/ledger/adjustments`), huỷ phiếu cân (`POST /api/leaf-tickets/[id]/void`), huỷ ứng vật tư (`POST /api/input-advances/[id]/void`), ghi thanh toán đơn bán (`POST /api/sales/orders/[id]/payments`); kiểm sau vai và trước khi đọc thân. Chưa phủ: các route chi trả và chốt của mini-app (`leaf-purchase`, `farm-supply`). Riêng đăng nhập bằng OAuth2 password grant trên `staff-desktop` chỉ được chấp nhận trong môi trường demo cô lập vì vượt qua rào OTP trình duyệt (Quyết định PO 2026-12-04 Mục 5).
- **Điều chỉnh.** Chỉ `manager`: `amount_vnd` là số nguyên khác 0 (âm hoặc dương, tối đa 15 chữ số), `reason` 5 đến 200 ký tự; ghi một dòng `ADJUSTMENT` vào sổ của hộ trong HTX.
- **Hai người cho tiền thật (Quyết định PO 2026-12-04, mục 7; công tắc `DXOS_TWO_PERSON_MONEY`, mặc định tắt, đọc lúc gọi).** Ba thao tác tiền: huỷ phiếu cân tươi, ghi chi trả quyết toán, điều chỉnh sổ. Khi tắt, không gì đổi (cùng trạng thái, cùng thân trả lời, không đọc thêm cơ sở dữ liệu). Khi bật:
  - Ba route (`POST /api/leaf-tickets/[id]/void`, `POST /api/settlements/[id]/lines/[lineId]/payout`, `POST /api/ledger/adjustments`) không ghi tiền mà lưu một đề xuất do người dùng gửi (loại `ticket.void`, `settlement.payout`, `ledger.adjust`; `money`, `autonomy: never`, người duyệt `manager`, hết hạn 72 giờ) và trả `202 {pending, proposal_id}`. Người gửi là `accountant` **hoặc `manager`** (điều chỉnh sổ nay cho cả `accountant` đề nghị); `manager` không còn tự làm cả hai vế. Chỉ một `manager` **khác** người gửi duyệt thì mới ghi, qua đúng use case cũ nên mọi kiểm tra nghiệp vụ cũ (`TICKET_SETTLED`, `ALREADY_PAID`, ...) vẫn chạy; lỗi lúc đó làm đề xuất `failed`.
  - Chặn tự duyệt do máy chủ thi hành (quy tắc `self_approval`) trên web và Telegram. Thi hành nơi tiền được ghi: use case `VoidFreshLeafTicketUseCase`, `RecordPayoutUseCase`, `CreateLedgerAdjustmentUseCase` từ chối cuộc gọi trực tiếp không đến từ bộ thực thi đề xuất bằng `403 SECOND_PERSON_REQUIRED`, nên không đường nào khác (route, công cụ chat, hành động agent, script) ghi tiền một người.
  - `paid_by_id` / `voided_by_id` / `created_by_id` của dòng sổ là **người gửi**; người duyệt nằm ở `agent_proposals.decided_by` và sự kiện `agent.proposal.approved`. `paid_at` là giờ duyệt.
  - Số liệu AI loại các loại này theo `kind` (cờ `humanRequest`): chỉ số I của HPDI, số từ chối/hết hạn/thời gian chờ của A10; đó là duyệt hai người của con người, không phải quyết định về đầu ra của AI.
  - **Ngoại lệ khẩn cấp (chỉ khi `DXOS_TWO_PERSON_MONEY` bật):** `DXOS_EMERGENCY_SELF_APPROVAL` (mặc định tắt) cùng `DXOS_EMERGENCY_SELF_APPROVAL_MAX_VND` (số nguyên dương, đồng; thiếu, bằng 0 hoặc không phải số thì ngoại lệ từ chối). Khi đủ các điều kiện sau, một `manager` được duyệt đề nghị của chính mình: có lý do từ 10 ký tự không phải khoảng trắng gửi kèm lúc duyệt (trường `note` trên web; Telegram không có lý do nên không dùng được); số tiền của hành động không quá hạn mức (huỷ phiếu: `amount_vnd` của phiếu; chi trả: `payable_vnd` của dòng; điều chỉnh: giá trị tuyệt đối). Quyết định ghi sự kiện riêng `money.emergency_self_approval` (người gửi = người duyệt, loại, chủ thể, số tiền, hạn mức, lý do) và ghi chú quyết định của đề xuất bắt đầu bằng `Tự duyệt khẩn cấp: ` (người duyệt trùng người gửi). Dấu hiệu đáng tin của một lần tự duyệt khẩn cấp là `decided_by = requested_by` cùng sự kiện audit đó, không phải tiền tố của ghi chú. `accountant` không bao giờ tự duyệt.
  - **Ngoại lệ demo (chỉ khi đủ điều kiện):** `DXOS_TWO_PERSON_MONEY` bật, `DXOS_DEMO_REALM` đúng bằng `1` (không có khoảng trắng) trên máy chủ web, `DXOS_DEMO_SELF_APPROVAL` bật (mặc định tắt), và `DXOS_EMERGENCY_SELF_APPROVAL` **không** bật: hai ngoại lệ loại trừ nhau, nên hạn mức khẩn cấp do vận hành đặt không bao giờ bị đi vòng qua quy tắc demo (bật cả hai, số tiền vượt hạn mức thì bị từ chối `SELF_APPROVAL`). Thiếu một điều kiện thì ngoại lệ không tồn tại và việc tự duyệt bị từ chối y như trước. Khi đủ, một `manager` được duyệt đề nghị của chính mình với lý do từ 10 ký tự nhìn thấy được (cùng mức tối thiểu với ngoại lệ khẩn cấp; chỉ web, Telegram không có lý do), không có hạn mức nhưng số tiền phải đọc được; `accountant` không bao giờ tự duyệt. Quyết định ghi sự kiện riêng `money.demo_self_approval` (người gửi = người duyệt, loại, chủ thể, số tiền, lý do, `demo: true`, `data_status: synthetic`, `switches`), và sự kiện `agent.proposal.executed` (hoặc `failed`, kể cả `failed` do `interrupted` khi bước ghi trạng thái bị mất) của chính đề xuất đó cũng mang `demo: true, data_status: synthetic`, nên người đọc nhật ký thấy các id dòng sổ ghi ra là của một lần tự duyệt demo. Dấu hiệu đáng tin là `decided_by = requested_by` cùng sự kiện `money.demo_self_approval`, không phải tiền tố `Tự duyệt (bản demo): ` của ghi chú (ai cũng gõ được tiền tố đó vào một ghi chú thường).
  - **Ai bật công tắc ngoại lệ:** các công tắc là biến môi trường nên ứng dụng không ghi người bật, giờ bật hay lý do bật; người đặt công tắc là người vận hành bản cài và chịu trách nhiệm. Mỗi lần tự duyệt (khẩn cấp hoặc demo) sự kiện audit ghi `switches`: **trạng thái hiệu lực** của các công tắc (`two_person_money`, `emergency_self_approval`, `demo_realm`, `demo_self_approval`; ví dụ `demo_self_approval` là `false` khi thiếu `DXOS_DEMO_REALM=1` dù biến đã đặt, hoặc khi ngoại lệ khẩn cấp đang bật) và hạn mức khẩn cấp `emergency_max_vnd`; không ghi giá trị thô của biến.
  - **Tín hiệu bản demo, và giới hạn của nó:** `DXOS_DEMO_REALM=1` cho biết người vận hành đã khởi động stack với tệp `docker/docker-compose.demo.yml` (tệp này đặt nó cho cả Keycloak và máy chủ web; `docker/docker-compose.yml` cố định rỗng trên máy chủ web nên giá trị trong `.env.local` không tới được). Nó **không** chứng minh dữ liệu là dữ liệu mẫu: `make demo-up` không phải đường duy nhất (bản phát hành hướng dẫn tự thêm `-f docker/docker-compose.demo.yml`), và Keycloak `--import-realm` bỏ qua realm đã tồn tại, nên một stack thật khởi động với tệp demo vẫn giữ người dùng thật và tiền thật trong khi máy chủ web có dấu hiệu. Máy chủ web chạy ngoài docker (ví dụ `npm run dev` với một tệp môi trường) cũng đặt được biến này. Vì vậy nhãn `synthetic` trên các sự kiện là lời khẳng định của người vận hành, không phải kết quả kiểm tra. Không bao giờ thêm tệp demo vào một stack có dữ liệu thật; `scripts/release-manifest.sh` ghi cờ `web:DXOS_DEMO_REALM` vào bằng chứng phát hành để người soát xét thấy.
  - **HTX chỉ có một manager:** với công tắc bật, manager đó không thể một mình chuyển tiền: `accountant` đề nghị, manager duyệt; hoặc manager đề nghị rồi tự duyệt theo ngoại lệ khẩn cấp (có lý do, trong hạn mức, có nhật ký). Nếu không muốn như vậy, giữ công tắc tắt. Chỉ có một công tắc cho cả bản cài, chưa có tuỳ chọn theo HTX.
  - Người gửi xem đề nghị của mình ở `GET /api/agent/proposals/mine` và `GET /api/agent/proposals/[id]`, rút lại bằng `POST /api/agent/proposals/[id]/withdraw`; trạng thái là trạng thái suy ra (quá hạn → `expired`; tiền đã ghi → `executed`; đề xuất `failed` do `interrupted` mà tiền đã ghi cũng là `executed`).
  - **Đăng nhập lại khi duyệt (khi bật `DXOS_MONEY_STEP_UP`):** duyệt một đề xuất tiền (không phải từ chối) trên web đòi `auth_time` trong 15 phút như người gửi payout; cũ hơn thì `401 REAUTH_REQUIRED` và đề xuất giữ nguyên. Từ chối không đòi. Trên Telegram không đăng nhập lại được nên duyệt bị từ chối (`policy_blocked`, lý do "Duyệt tiền cần đăng nhập lại gần đây. Vui lòng duyệt trên web."); nút "Duyệt" vẫn hiện nhưng không làm được. Ngoại lệ khẩn cấp cũng phải qua bước này. Duyệt hành động không phải tiền không đổi.
  - **Từ chối ngay lúc gửi (không lưu đề nghị):** huỷ phiếu đã huỷ (409 `TICKET_VOIDED`); chi trả cho kỳ khác (404), không còn gì để trả (409 `NOTHING_TO_PAY`), đã trả (409 `ALREADY_PAID`). Phiếu đã vào quyết toán hoặc lô vẫn chỉ bị từ chối lúc thực hiện (`failed`). Đề nghị đang mở của loại và chủ thể đó do người khác hoặc nội dung khác gửi: 409 `REQUEST_ALREADY_OPEN`; cùng người cùng nội dung thì trả lại đề nghị cũ (202, không báo thêm cho người duyệt). Điều chỉnh sổ trùng người, hộ, số tiền, lý do với một đề nghị `interrupted` mà tiền đã ghi: 409 `REQUEST_ALREADY_DONE` (kiểm sổ cái; nếu là khoản mới, ghi lý do khác). Phép kiểm này không giới hạn thời gian và chỉ nhìn 200 đề nghị điều chỉnh `failed` mới nhất.
  - **Báo người duyệt và danh sách:** đề nghị mới (không phải bấm lặp) gửi thẻ Telegram cho người duyệt; `canDecide` là `false` với chính người gửi (trừ manager khi ngoại lệ khẩn cấp bật). Lý do khẩn cấp loại bỏ cả khoảng trắng và ký tự điều khiển định dạng (Unicode Cf) khi đếm 10 ký tự.
  - **Chưa làm:** báo kết quả (đã ghi, bị từ chối) lại cho người gửi.
- **Một khoá cho mỗi HTX.** Chốt kỳ, chi trả và điều chỉnh cùng lấy khoá tư vấn `settlement:{htx_code}`, nên mỗi lúc chỉ một thao tác đổi tiền của HTX chạy; chúng không chen vào giữa một lần chốt. Giao dịch đặt `dxos.actor`, nên dòng kiểm toán mang tên người thao tác. Khi `DXOS_TWO_PERSON_MONEY` bật, `dxos.actor` của dòng kiểm toán là người gửi đề nghị; người duyệt nằm ở sự kiện `agent.proposal.approved`.
- **Thông tin ngân hàng của hộ.** `households.bank_bin` (6 chữ số, thuộc danh sách 21 ngân hàng của `GET /api/banks`), `bank_account` (6 đến 19 chữ số), `bank_account_name` (tối đa 60 ký tự); cơ sở dữ liệu có `CHECK` cho hai cột đầu. `manager` và `accountant` đặt và đọc đủ số tài khoản (`GET`, `PUT /api/households/[id]/bank`; `PUT` chỉ trả số đã che); số đủ cũng hiện trên phiếu của họ để chuyển tiền. Xã viên chỉ đọc phiếu của chính hộ mình (hộ khác trả 404) và thấy số đã che, chỉ còn 4 số cuối; mã QR trên phiếu của xã viên vẫn mã hoá đúng tài khoản của họ, nhưng phản hồi không có số đủ ở dạng chữ. Số tài khoản không bao giờ gửi qua Telegram hay cho agent, không vào log ứng dụng, và các route ngân hàng và sổ nằm trong danh sách "tiền và ngân hàng không đi qua chat" của `coverage.ts`. Trigger kiểm toán che ba cột ngân hàng trong `audit.events`. Khi số tài khoản của một hộ đã có được đặt hoặc đổi (một lệnh `UPDATE`; hộ được tạo sẵn kèm số tài khoản thì không có mục này), bản ghi giữ người thực hiện, thời điểm và tối đa 4 ký tự cuối của số cũ/mới trong `new_data._redacted_last4.bank_account` (giá trị rỗng hoặc NULL thành null). Tài khoản Keycloak liên kết với hộ và có vai `farmer` trong đúng HTX nhận thông báo riêng trong ứng dụng với tên ngân hàng và số dạng `****1234`. Hộ chưa có tài khoản đủ điều kiện không nhận thông báo. Thông báo được gửi khi ngân hàng hoặc số tài khoản đổi; chỉ đổi tên chủ tài khoản thì không có thông báo. `_redacted_last4` chỉ được ghi khi số tài khoản đổi (một lần chỉ đổi ngân hàng hiện ra dưới dạng `bank_bin` trong `_redacted_changed`). Thông báo chỉ nằm trong ứng dụng, không đẩy qua kênh nào khác; xã viên hỏi công cụ thông báo trên Telegram thì nhận được nội dung này, gồm tên ngân hàng và số đã che. Thông báo được ghi cùng giao dịch cập nhật và sự kiện outbox chỉ mang ID và loại thông báo. Hasura: các vai `farmer`, `manager` và `officer` chỉ được chọn `id`, `name`, `phone`, `address`, `keycloak_user_id`, `htx_profile_id`, `created_at`, `updated_at`; ba cột ngân hàng không nằm trong danh sách đó, và vai `agent` chỉ thấy `id`, `htx_profile_id`, `created_at`, `updated_at`.
- **Phiếu quyết toán và VietQR.** Phiếu gồm HTX, hộ, kỳ, các phiếu cân và phiếu ứng của dòng, dòng quyết toán và nội dung chuyển khoản `QT {ngày của mã kỳ} {4 ký tự cuối id hộ}` (ASCII, tối đa 25 ký tự). Mã QR theo chuẩn VietQR/EMVCo (CRC16/CCITT-FALSE) chỉ có khi hộ có ngân hàng và tài khoản và `payable_vnd > 0`; ảnh sinh ở máy chủ, trả dạng data URL.
- **Ai đọc gì.** Đọc danh sách và chi tiết kỳ: `manager`, `accountant`. Đọc sổ và phiếu của một hộ: `manager`, `accountant`. Xã viên chỉ đọc sổ của các hộ gắn với tài khoản mình (`GET /api/ledger/mine`, gộp theo hộ) và phiếu của chính hộ mình.

### 3.24 Mẻ sao sấy, tồn chè khô và lô từ mẻ (GĐ2)

Quy trình: phiếu cân búp tươi vào một mẻ sao, mẻ cho ra chè khô theo hạng, lô đóng gói lấy từ tồn chè khô của các mẻ đã hoàn thành. `officer` và `manager` làm mọi bước này; `accountant` và `farmer` không vào xưởng.

- **Mẻ.** Mã `{HTX}-MS-YYYYMMDD-NN` theo ngày chế biến (`processed_on`, không sau hôm nay, nếu không 422 `DOMAIN_ERROR`), `NN` đánh từ 01 theo từng HTX và từng ngày dưới khoá tư vấn. Trạng thái `OPEN`, `FINISHED`, `CANCELLED`. Tên thợ sao (`master_name`, tối đa 80), ca (40) và ghi chú (500) là tuỳ chọn.
- **Phiếu vào một mẻ, nguyên phiếu.** Một phiếu cân không chia; mỗi phiếu thuộc tối đa một mẻ (`fresh_leaf_tickets.processing_batch_id`). Chỉ phiếu `VALID` của HTX và chưa vào mẻ nào thêm được. Số phiếu cập nhật khác số phiếu gửi lên (phiếu vừa huỷ, vừa vào mẻ khác, hoặc không thuộc HTX) thì cả lần thêm bị huỷ, trả 409 `TICKETS_CHANGED`. Danh sách phiếu chọn được mặc định 30 ngày Việt Nam gần nhất, tối đa 500 phiếu; máy chủ không cấm phiếu cũ hơn.
- **Huỷ phiếu cân đã vào mẻ bị từ chối** (409 `TICKET_IN_BATCH`, nêu mã mẻ); phải bỏ phiếu khỏi mẻ đang mở trước. Phiếu trong mẻ vẫn được quyết toán bình thường (mục 3.23): tiền xã viên và khối lượng xưởng là hai việc độc lập.
- **Sản lượng chè khô.** Bộ năm hạng cố định (`DryTeaGrade`): `DINH` (Đinh), `TOM_NON` (Tôm nõn), `MOC_CAU` (Móc câu), `BOM` (Bồm), `CAM` (Cám). Mỗi hạng tối đa một dòng, kg lớn hơn 0, tối đa 100.000, một chữ số thập phân. `PUT` thay cả bộ dòng.
- **Chỉ sửa khi mẻ còn `OPEN`.** Thêm hoặc bỏ phiếu, đặt sản lượng, hoàn thành và huỷ đều khoá dòng mẻ rồi kiểm; mẻ đã hoàn thành hoặc đã huỷ trả 409 `BATCH_NOT_OPEN`.
- **Hoàn thành mẻ.** Cần ít nhất một phiếu và một dòng sản lượng (nếu không 422 `BATCH_EMPTY`). `fresh_kg` là tổng `net_kg` các phiếu, `dry_kg` là tổng sản lượng, tính bằng số nguyên theo phần mười kg. **Tỷ lệ thu hồi `recovery_ratio` = `fresh_kg / dry_kg`, làm tròn 2 chữ số thập phân, nửa làm tròn lên.** Khoảng chuẩn **4,50 đến 5,00 (kg tươi cho 1 kg khô), gồm cả hai đầu, xét trên tỷ lệ đã làm tròn** (hằng `RECOVERY_BAND`, chưa cấu hình theo HTX). Ngoài khoảng thì `out_of_band` là `true` và bắt buộc có `deviation_note`: sau khi cắt khoảng trắng phải đủ 10 ký tự, nếu không trả 422 `DEVIATION_NOTE_REQUIRED` kèm `recovery_ratio`. Ghi chú lệch ngắn hơn 10 ký tự, hoặc dài quá 500, bị zod từ chối ngay bằng 400 `VALIDATION_ERROR`. Trong khoảng chuẩn thì không lưu ghi chú.
- **Mẻ đã hoàn thành là cuối cùng.** Không mở lại và không sửa phiếu hay sản lượng; mẻ giữ đúng các số đã chốt (`fresh_kg`, `dry_kg`, `recovery_ratio`, `out_of_band`, `deviation_note`). Sai thì chỉ huỷ được khi còn `OPEN`.
- **Huỷ mẻ** chỉ khi `OPEN`, kèm lý do 3 đến 200 ký tự. Mọi phiếu của mẻ được trả lại (`processing_batch_id` rỗng). Mẻ `CANCELLED` cũng là cuối cùng.
- **Tồn chè khô.** Tồn của một dòng sản lượng = `kg` của dòng trừ tổng `lot_batch_sources.kg` đã lấy từ dòng đó. Chỉ dòng của mẻ `FINISHED` mới là tồn; hiện dòng còn tồn lớn hơn 0, mẻ cũ nhất trước (`GET /api/dry-stock`).
- **Đóng lô từ mẻ** (`POST /api/lots/from-batches`). Một lô chỉ lấy từ tồn của **một hạng**. Trong một giao dịch, khoá các dòng sản lượng được chọn, rồi: dòng không thuộc HTX, mẻ chưa `FINISHED`, hoặc số kg lấy lớn hơn tồn còn lại thì trả 409 `STOCK_CHANGED` kèm tồn mới (`error.stock`); dòng khác hạng với lô thì 422 `GRADE_MISMATCH`.
- **Kiểm cách ly từng phiếu nguồn.** Mọi phiếu cân `VALID` của các mẻ nguồn đều được kiểm, mỗi phiếu theo quy tắc (b) mục 3.2 với **ngày cân của chính phiếu là ngày thu hoạch `H`** (cuối ngày Việt Nam của ngày cân) và lứa của phiếu. Một lần phun có ngày an toàn đúng bằng ngày cân thì không chặn; một lần phun ghi sau với `entry_date` trước ngày cân thì chặn. Phiếu bị chặn thì 422 `WITHDRAWAL_NOT_PASSED` kèm `parcel_code`, `weighed_on` và `safe_on`, và không tạo lô.
- **Lô tạo ra.** `commodity` là "Chè"; `dry_grade` là hạng và `quality_grade` là nhãn tiếng Việt của hạng; `harvest_date` là ngày cân muộn nhất của các phiếu nguồn; `packaging_date` là hôm nay; `total_weight_kg` và `estimated_weight_kg` là tổng kg lấy; trạng thái `READY`. Mỗi thửa có phiếu nguồn có một dòng `lot_parcels`, với lứa của phiếu cân muộn nhất của thửa đó. Nguồn ghi ở `lot_batch_sources` (mỗi cặp lô và dòng sản lượng một dòng).
- **Mã lô** `{HTX}-CHE-YYYYMMDD-NNN` theo ngày thu hoạch của lô; `NNN` đánh dưới khoá tư vấn theo tiền tố mã (`lot:{tiền tố}`), nên hai lô không bao giờ trùng số, kể cả đường tạo lô cũ.
- **Đường tạo lô từ thửa bị đóng băng.** `POST /api/lots` (với `parcel_ids`) và thao tác chat `lot-create` chỉ chạy khi `DXOS_LABS` là `1` hoặc `true` (ADR 0005); tắt thì `POST /api/lots` trả 404 `NOT_FOUND` ("Tính năng này chưa mở."). Xuất QR một lô không có nguồn mẻ khi `DXOS_LABS` tắt thì trả 422 `LOT_WITHOUT_BATCH`. Lô đã xuất QR trước đó vẫn hiện bình thường. Với lô từ mẻ, xuất QR không còn kiểm "mỗi thửa có lứa đã thu hoạch": nó đã được kiểm theo từng phiếu nguồn.

### 3.25 Chứng nhận (GĐ2)

- **Loại và trường.** `VIETGAP`, `OCOP`, `ORGANIC`, `OTHER`. Số chứng nhận (tối đa 60 ký tự), nơi cấp (120), ngày cấp, ngày hết hạn (không trước ngày cấp), ghi chú phạm vi tuỳ chọn (200); CSDL có `CHECK` cho độ dài, ngày và kích thước.
- **Tệp.** PDF, JPG hoặc PNG, tối đa 10 MB (10.485.760 byte). Máy chủ kiểm **byte đầu của tệp** (`%PDF-`, `FF D8 FF`, chữ ký PNG) và loại khai báo phải khớp; sai thì 400 `FILE_TYPE`, quá lớn 400 `FILE_TOO_LARGE` (từ chối ngay theo `Content-Length` trước khi đọc thân). Tên tệp được làm sạch (chỉ `A-Z a-z 0-9 . _ -`, tối đa 80 ký tự).
- **Nơi lưu.** Tệp nằm trên kho đối tượng của stack (SeaweedFS, qua client S3 `minio`; các biến `MINIO_*` là tên cũ của client, không phải dịch vụ MinIO) trong bucket `agrimarket-private`, khoá `para/<htx_code>/Certificates/<uuid>-<tên đã làm sạch>`. Tải về qua `GET /api/certificates/[id]/file` (chuyển hướng 302 tới liên kết ký sẵn 1 giờ).
- **Trạng thái tính lúc đọc**, không lưu: `REVOKED` khi có `revoked_at`; `EXPIRED` khi ngày hôm nay (giờ Việt Nam) sau `expires_on`; còn lại `VALID`. Đúng ngày hết hạn vẫn còn hiệu lực.
- **Thu hồi** chỉ do `manager`, kèm lý do 3 đến 200 ký tự; thu hồi hai lần trả 409 `CERTIFICATE_REVOKED`. Không xoá chứng nhận. Thêm và xem do `officer` và `manager`.
- **Gắn vào lô khi xuất QR.** `POST /api/lots/[id]/export-qr` nhận `certificate_ids` tuỳ chọn (tối đa 20); không gửi thì gắn mọi chứng nhận còn hiệu lực của HTX. Mỗi chứng nhận gửi lên phải thuộc HTX và còn hiệu lực hôm nay, nếu không 422 `CERTIFICATE_NOT_VALID` kèm `certificate_ids` sai. Khi ghi, giao dịch khoá các dòng chứng nhận (`FOR UPDATE`) và kiểm lại, nên một lần thu hồi vừa xong không lọt; một lần thu hồi đến sau chờ khoá và theo sau lần xuất. `lot_certificates` ghi cặp (lô, chứng nhận); khoá tệp cũng được thêm vào `certificate_keys` để route tải công khai hiện có tiếp tục chạy. `certificate_keys` thô gửi lên (`POST /api/lots`, `POST /api/lots/[id]/export-qr`) phải nằm dưới thư mục tài liệu của HTX và phải là `file_key` của một chứng nhận còn hiệu lực hôm nay của HTX trong sổ chứng nhận (400 `VALIDATION_ERROR` nếu không); khoá đã lưu trên lô trước 1.46.0 vẫn được phục vụ.

### 3.26 Trang QR công khai duy nhất (GĐ2)

- **Một trang.** Mọi tem trỏ tới `/q/<mã lô>`; ảnh QR khi xuất mã hoá `{gốc}/q/{mã lô}`. Trang cũ `/lot/<mã lô>` đã bỏ; tem in trước đây vẫn chạy nhờ `next.config.js` trả chuyển hướng vĩnh viễn 308 từ `/lot/:lot_code` sang `/q/:lot_code`. Trang không cần đăng nhập.
- **Bốn tầng, theo thứ tự; tầng rỗng bị bỏ:** (1) Vùng trồng; (2) An toàn cách ly; (3) Mẻ sao chế biến (mã mẻ, ngày, kg tươi vào, kg khô ra, tỷ lệ có đánh dấu khi lệch, phần kg của lô); (4) Chứng nhận (loại, số, nơi cấp, hiệu lực, thu hồi). Kèm khối "Kiểm chứng trong sổ audit" (M14).
- **Với lô từ mẻ**, trang tính an toàn theo từng phiếu nguồn (mỗi phiếu theo ngày cân của nó, mục 3.24) và liệt kê từng phiếu nguồn: mã thửa, lứa, ngày cân, kg tịnh, ngày an toàn; không có tên hộ và không có mã phiếu.
- **Chứng nhận đọc trực tiếp lúc dựng trang**, kể cả với lô đã xuất QR: một lần thu hồi hoặc hết hạn sau khi xuất hiện ngay trên trang, dù ảnh chụp lúc xuất vẫn giữ tệp.
- **Tên người ẩn mặc định.** Tên hộ (`household_name`), người ghi nhật ký (`performed_by`) và tên thợ sao (`master_name`) chỉ hiện khi HTX bật `htx_profiles.public_show_names` (mặc định `false`). Cùng thiết lập này quyết định tên trong gói bằng chứng đã ký `/api/lineage/bundle` (che trước khi ký). Việc ẩn làm **lúc dựng trang**, nên áp cả với ảnh chụp lô xuất từ trước. `manager` bật hoặc tắt qua `PUT /api/htx/public-settings`.
- **Tem in.** `officer` và `manager` mở `/officer/lots/[mã lô]/labels` hoặc `/manager/lots/[mã lô]/labels`: chọn khổ 50×30, 40×30 hoặc 60×40 mm và số tem từ 1 đến 500; mỗi tem có QR, mã lô, "Chè {hạng}", khối lượng lô và tên HTX. In bằng hộp thoại in của trình duyệt (lưu PDF bằng trình duyệt); không thêm thư viện PDF.

### 3.27 Bảng điều hành Giám đốc (GĐ3 S7)

`/manager/dashboard` là màn hình buổi sáng của Trưởng HTX; `/accountant/dashboard` dùng cùng bảng cho kế toán, **không có khối 4 (tồn chè khô)**: kế toán thấy khối 1, 2, 3, 5 và các cảnh báo về tiền. Bảng do `DirectorBoardUseCase.read` dựng ở máy chủ (không có route API riêng). **Mỗi khối tải riêng:** khối hỏng chỉ thành `null` (ghi log, trang hiện "Chưa tải được ..." cho khối đó) và các khối còn lại vẫn có. Ngày "hôm nay" là ngày Việt Nam.

- **Khối 1, búp hôm nay:** tổng kg tịnh, thành tiền và số phiếu của phiếu cân `VALID` cân trong ngày, kèm kg tịnh của hôm qua.
- **Khối 2, giá hôm nay:** giá từng phẩm cấp đang dùng đã công bố trong ngày; `published` là `false` khi chưa phẩm cấp nào có giá.
- **Khối 3, phải trả xã viên:** `unpaid_lines_vnd` (dòng quyết toán của kỳ đã chốt, chưa trả, `payable_vnd` > 0) + `unsettled_leaf_vnd` (tiền phiếu cân `VALID` chưa quyết toán) − `unsettled_advances_vnd` (tiền phiếu ứng `VALID` chưa quyết toán) = `total_vnd`, toàn HTX; tổng có thể âm.
- **Khối 4, tồn chè khô theo hạng:** kg còn lại của mẻ `FINISHED` (mục 3.24), gộp theo cả năm hạng, hạng không có tồn là 0.
- **Khối 5, công nợ thương lái:** tổng phải thu, số đơn và số tiền quá hạn, và ba thương lái nợ nhiều nhất (cách tính ở mục 3.28).
- **Khối 6, cảnh báo.** Mỗi cảnh báo có `kind`, `count`, `message` (tiếng Việt, hiện nguyên văn) và đường dẫn. Thứ tự hiện như bảng dưới. Trưởng HTX thấy cả tám; **kế toán chỉ thấy bốn cảnh báo về tiền** (`ORDERS_OVERDUE`, `SETTLEMENT_DRAFT`, `UNPAID_LINES`, `PRICE_NOT_PUBLISHED`).

| `kind` | Khi nào có | Thông điệp |
|--------|------------|-----------|
| `PARCELS_IN_WITHDRAWAL` | nương còn bị chặn theo quy tắc (a) mục 3.2 với D là hết ngày hôm nay (cùng quy tắc với bàn cân) | `{n} nương đang trong thời gian cách ly` |
| `BATCH_OUT_OF_BAND` | mẻ `FINISHED` có `out_of_band` và `finished_at` trong 30 ngày Việt Nam gần nhất | `{n} mẻ lệch khoảng chuẩn trong 30 ngày` |
| `BATCH_OPEN_TOO_LONG` | mẻ còn `OPEN` có ngày chế biến cách hôm nay từ 3 ngày trở lên | `{n} mẻ còn mở quá 2 ngày` |
| `OLD_DRY_STOCK` | dòng tồn chè khô còn kg lớn hơn 0 của mẻ có ngày chế biến cách hôm nay từ 61 ngày trở lên | `{n} dòng tồn chè khô quá 60 ngày` |
| `ORDERS_OVERDUE` | có đơn bán sỉ quá hạn (mục 3.28); không hiện khi khối 5 hỏng | `{n} đơn bán sỉ quá hạn thanh toán` |
| `SETTLEMENT_DRAFT` | có kỳ quyết toán `DRAFT` (chỉ nêu kỳ mới nhất, `count` luôn 1) | `Kỳ quyết toán {mã kỳ} còn nháp` |
| `UNPAID_LINES` | dòng quyết toán chưa trả (`payable_vnd` > 0) của kỳ chốt trước 00:00 giờ Việt Nam của ngày cách hôm nay 7 ngày, tức chốt hơn 7 ngày trước | `{n} hộ chưa nhận tiền quyết toán quá 7 ngày` |
| `PRICE_NOT_PUBLISHED` | chưa công bố giá hôm nay và đã từ 07:00 giờ Việt Nam; không hiện khi khối 2 hỏng | `Chưa công bố giá thu mua hôm nay` |

Trang không còn ô "Chỉ số giá" `market_data` và các ô diện tích, sản lượng dự kiến; `htx-dashboard` là tab phân tích riêng.

### 3.28 Bán hàng gắn lô và công nợ thương lái (GĐ3 S8)

- **Đơn bán (`sales_orders`)** có `kind` `WHOLESALE` (bán sỉ cho thương lái, bắt buộc `partner_id` cùng HTX) hoặc `RETAIL` (bán lẻ từ mini-app, không có `due_on`), `source` `CORE` hoặc `TEA_SHOP`, trạng thái `CONFIRMED` hoặc `CANCELLED`. Số đơn `{HTX}-DH-YYYYMMDD-NNN`, `YYYYMMDD` là ngày đặt, `NNN` đánh từ 001 dưới khoá tư vấn theo HTX và ngày. Đơn tạo ra là `CONFIRMED` ngay.
- **Khối lượng bán tính bằng gam.** `sales_order_lines.net_g` là số nguyên gam lớn hơn 0. Dòng sỉ nhập kg một chữ số thập phân (lớn hơn 0, tối đa 1.000.000) và đổi sang gam theo phần mười kg (1,1 kg là đúng 1.100 g). Dòng lẻ có `pack_count` và `pack_net_g`, và `net_g = pack_count × pack_net_g` (4 gói 250 g là đúng 1.000 g); CSDL buộc cả hai cùng có hoặc cùng rỗng và khớp công thức.
- **Tiền dòng.** Dòng sỉ: `amount_vnd = price_vnd_per_kg × net_g / 1000`, làm tròn đến đồng, **nửa làm tròn lên**, tính bằng số nguyên (giá nguyên từ 1 đến 10.000.000 đ/kg). Dòng lẻ: `amount_vnd` do mini-app gửi (giá gói × số gói, đã tính khuyến mãi). `total_vnd` là tổng các dòng.
- **Tồn của lô, một chỗ duy nhất.** Lô bán được khi `status = QR_EXPORTED`, thuộc HTX và có khối lượng. **Sức chứa = (`total_weight_kg`, nếu rỗng thì `actual_weight_kg`, nếu rỗng thì `estimated_weight_kg`) × 1000, làm tròn đến gam. Còn lại = sức chứa − tổng `net_g` của các dòng thuộc đơn `CONFIRMED`.** Huỷ đơn thì phần đã bán tự quay về tồn. `GET /api/sales/sellable-lots` chỉ liệt kê lô còn lại lớn hơn 0.
- **Tạo đơn trong một giao dịch, khoá theo thứ tự lô rồi số đơn.** (1) Khoá các dòng lô được chọn theo thứ tự id (`FOR UPDATE`); (2) lô không thuộc HTX trả 404; lô chưa xuất QR hoặc chưa có khối lượng trả 422 `LOT_NOT_SELLABLE`; (3) số gam cần (cộng các dòng cùng lô) lớn hơn số còn lại trả 409 `LOT_STOCK_SHORT` kèm số gam còn lại từng lô; (4) rồi mới lấy số đơn dưới khoá tư vấn và ghi. Nhờ khoá lô trước, hai đơn cùng lô không bán vượt tồn.
- **Hạn thanh toán và quá hạn.** Đơn sỉ có `due_on` mặc định `ordered_on` cộng 30 ngày, sửa được và không trước ngày đặt (cả CSDL lẫn API). **Quá hạn** khi đơn sỉ `CONFIRMED`, còn phải thu lớn hơn 0 và `due_on` trước hôm nay (ngày Việt Nam).
- **Công nợ thương lái** chỉ tính trên đơn `WHOLESALE` `CONFIRMED`: phải thu = `total_vnd` − tổng đã thu. **Đơn lẻ không vào công nợ** (thanh toán khi giao hàng). Bảng công nợ gộp theo thương lái, nợ nhiều nhất trước.
- **Thu tiền (`sales_payments`)** do `manager` hoặc `accountant` ghi, chỉ trên đơn `CONFIRMED`, dưới khoá dòng đơn: số tiền nguyên từ 1 đến 1.000.000.000.000 đ, **không vượt số còn phải thu** (vượt thì 409 `OVERPAYMENT` kèm `outstanding_vnd`). Mã hiện không chặn thu tiền trên đơn lẻ (`RETAIL`), nhưng đơn lẻ không vào công nợ. Bảng chỉ thêm: trigger từ chối `UPDATE`, `DELETE` và `TRUNCATE`; không có sửa hay xoá khoản thu.
- **Huỷ đơn** chỉ `manager`, kèm lý do 3 đến 200 ký tự. Đơn đã có khoản thu không huỷ được (409 `ORDER_HAS_PAYMENTS`); đơn đã huỷ trả 409 `ORDER_CANCELLED`. Đơn lẻ của mini-app huỷ theo `external_ref`; huỷ lần hai trả đúng đơn đã huỷ, không lỗi.
- **Đổi hạn thanh toán** (`PATCH`) do `manager` hoặc `accountant`, chỉ với đơn sỉ còn `CONFIRMED` và còn nợ: đơn lẻ 422 `NOT_WHOLESALE`; đơn đã huỷ 409 `ORDER_CANCELLED`; đơn đã thu đủ 409 `ORDER_PAID`; hạn trước ngày đặt 400 `VALIDATION_ERROR`.
- **Quyền.** `manager` và `accountant` tạo đơn sỉ, ghi thu, đổi hạn, xem đơn và công nợ; chỉ `manager` huỷ. Kế toán đọc được danh sách đối tác (`GET /api/partners`) để chọn thương lái; sửa đối tác vẫn chỉ `manager`.
- **Không gửi tin ra ngoài.** Quá hạn chỉ hiện thành cảnh báo trên bảng điều hành (mục 3.27).

### 3.29 Core Action API cho mini-app (GĐ3 S8)

Cách một mini-app ghi vào lõi mà không giữ bảng cô lập (`/api/internal/apps/*`).

- **Chỉ ở cổng nội bộ 9081.** Route APISIX `internal-apps` có điều kiện `server_port == 9081`, nên cổng 9080 mở ra ngoài không chạm tới. Route chạy plugin `openid-connect` (cấu hình chung `oidc_aud` của gateway), giới hạn 120 yêu cầu mỗi phút theo header `Authorization`, và gắn header `X-Dxos-Gateway` bằng bí mật `DXOS_INTERNAL_GATEWAY_SECRET`.
- **Mini-app chuyển nguyên token của người đang dùng.** Không có token dịch vụ nào của app: `Authorization: Bearer <token của chính Trưởng HTX>` đi từ trình duyệt qua web proxy tới mini-app và tiếp tới lõi.
- **Web kiểm lại token** (`requireAppUserCaller`), không đọc phiên: (1) header `X-Dxos-Gateway` phải đúng bí mật, nếu không 403 `INTERNAL_GATEWAY_REQUIRED`; thiếu bearer thì 401; (2) chữ ký RS256, thời hạn, `iss` và `aud` (`dx-os-core`) phải hợp lệ, nếu không 401; (3) **`azp` phải là client đăng nhập của web** (`KEYCLOAK_CLIENT_ID`, mặc định `nextjs-web`), nếu không 401; (4) token mang vai dịch vụ (`agent`, `telegram`, `staff-sync`, `web-service`) bị từ chối 403, kể cả khi có thêm vai người; (5) phải có claim `htx_code` hợp lệ, nếu không 403; (6) **vai `manager` là bắt buộc** (kế toán, cán bộ và nông dân nhận 403); (7) HTX lấy từ `htx_code` của token và phải có trong CSDL (nếu không 401), nên người gọi không bao giờ chạm HTX khác.
- **Ba hành động** hiện có, đều dưới `/api/internal/apps/sales/`: đọc lô bán được, ghi đơn lẻ, huỷ đơn lẻ. Đơn lẻ nhận `external_ref` (mã đơn của mini-app, `[A-Za-z0-9_-]`, 1 đến 64 ký tự) làm khoá chống trùng cùng với nguồn `TEA_SHOP`: gửi lại cùng `external_ref` trả đơn đầu tiên (200) và không trừ tồn thêm, kể cả hai lần gửi đua nhau (khoá tư vấn theo `external_ref`). Ngày đặt của đơn lẻ luôn là hôm nay; trường `ordered_on` được chấp nhận nhưng bị bỏ qua.
- **tea-shop 0.4.0** dùng API này để bán gói chè từ lô thật (xem [miniapps.md](./miniapps.md) và README của app): lỗi `LOT_STOCK_SHORT` thì đơn không được xác nhận; lõi không trả lời hoặc lỗi 5xx thì cũng không xác nhận và báo thử lại.

### 3.30 Báo cáo vụ và năm cho Đại hội thành viên (GĐ3 S9)

- **Kỳ báo cáo** là hai ngày Việt Nam `from` và `to`, gồm cả hai đầu: `from` không sau `to`, tối đa ba năm (1.098 ngày, tức 3 × 366); ngày phải có thật. Trang chọn kỳ có "năm nay", "năm trước" (cả năm dương lịch) và khoảng tự chọn. `manager` và `accountant` xem được; `/manager/reports/view` và `/accountant/reports/view` dựng khổ A4 (in hoặc lưu PDF bằng trình duyệt) kèm tên HTX, kỳ, giờ lập và hàng chữ ký.
- **Bảy phần, mỗi phần tính riêng**; phần lỗi thành `null` (ghi log, trang hiện "Chưa tải được phần này") và các phần còn lại vẫn có.
- **Cách tính theo kỳ.** (1) Thành viên: số hộ, số thửa, diện tích, tính **tại thời điểm xem**, không theo kỳ. (2) Thu mua: phiếu cân `VALID` theo ngày cân (giờ Việt Nam), gộp theo tháng và theo phẩm cấp. (3) Tiền xã viên: kỳ quyết toán theo `closed_at` (số kỳ đã chốt, tiền đã chi trả, còn phải trả của kỳ đó), cộng tiền phiếu ứng `VALID` theo `advanced_on`. (4) Chế biến: mẻ `FINISHED` theo `finished_at` (số mẻ, kg tươi, kg khô, tỷ lệ bình quân = tổng tươi / tổng khô làm tròn 2 chữ số, số mẻ lệch, kg khô theo năm hạng). (5) Lô: lô theo `created_at` (số lô, số lô đã xuất QR, kg; lô từ mẻ tính theo kg nguồn mẻ, lô cũ theo khối lượng khai trên lô); chứng nhận còn hiệu lực **vào ngày `to`** (chưa thu hồi, đã cấp đến hết `to`, hết hạn từ `to` trở đi). (6) Bán hàng, theo kế hoạch: doanh thu sỉ và lẻ của đơn `CONFIRMED` theo `ordered_on`; kg bán; phải thu cuối kỳ của đơn sỉ, chỉ tính các khoản thu có `paid_on` đến hết `to`; 10 thương lái có doanh số lớn nhất. (7) An toàn: số lần phun `SPRAYING` đã `APPROVED` theo `entry_date`, và số lứa được thu hoạch (`parcel_crop_cycles.harvested_at`) trong kỳ.
- **CSV theo phần.** `GET /api/reports/season.csv?from=&to=&section=`, mỗi phần một bảng cột tiếng Việt (UTF-8 có BOM). Phần chưa có dữ liệu để xuất (phần đã hỏng, hoặc `null`) trả **503 `SECTION_UNAVAILABLE`**, không phải tệp rỗng.

### 3.31 Agent đối soát chéo (A13, GĐ4-A)

Agent `cross-check` chạy mỗi ngày lúc 05:45 theo từng HTX, chỉ dùng luật, không dùng LLM. Kết quả là đề xuất `notification.internal` gửi cán bộ và Trưởng HTX, có bằng chứng; **không thay đổi dữ liệu nào**. Vai `agent` đọc `input_advances`, `input_items`, `fresh_leaf_tickets`, `processing_batches` và `processing_batch_outputs` qua Hasura **không có cột tiền, tên hay số điện thoại**.

- **Ngưỡng mặc định** (Trưởng HTX sửa ở `/manager/ai/settings`, `PUT /api/agent/settings/cross-check`):

  | Khoá | Mặc định | Khoảng cho phép |
  |------|---------|-----------------|
  | `grace_days` | 10 | 3–30 ngày |
  | `fresh_norm_kg_per_ha_flush` | 1.800 kg búp tươi/ha/lứa | 300–6.000 |
  | `norm_tolerance` | 1,35 (ngưỡng 2.430 kg/ha/lứa) | 1,00–3,00, hai chữ số thập phân |
  | `realert_extra` | 0,2 | 0,05–1,00 |

- **R1, ứng thuốc mà không ghi phun.** Phiếu ứng `VALID` của vật tư `kind = PESTICIDE`, ứng ngày `d`, được báo khi hôm nay đã qua `d + grace_days` mà chưa có nhật ký `SPRAYING` (khác `DRAFT` và `REJECTED`) trên **bất kỳ thửa nào của cùng hộ** có ngày trong `[d, d + grace_days]` và hoạt động cùng `pesticide_product_id` với vật tư. Vật tư không gắn mã thuốc thì lần phun bất kỳ đều tính. Phiếu ứng của hộ khác hay phiếu đã huỷ không bao giờ gây cảnh báo. Mỗi phiếu ứng báo một lần (khoá `cross-check:advance:<id>`). Agent chỉ xét phiếu ứng trong 60 ngày gần nhất, để lần chạy đầu không dồn cảnh báo cũ. Lời gọi hộ bằng mã các thửa của hộ (tối đa vài mã), vì agent không đọc tên.
- **R2, cân búp vượt định mức.** Theo từng thửa và lứa (`cycle_id`), tổng `net_kg` của phiếu cân `VALID` so với `area_ha × fresh_norm_kg_per_ha_flush × norm_tolerance`. Phiếu không gắn lứa gom theo cửa sổ 30 ngày tới hôm nay. Khoá `cross-check:norm:<parcel>:<cycle|window>:<bậc>`, với bậc = ⌊(tổng ÷ ngưỡng − 1) ÷ `realert_extra`⌋: báo một lần ở bậc 0, rồi chỉ báo lại khi tổng lên bậc cao hơn bậc đã báo (mỗi bậc là thêm 20% **của ngưỡng**). Agent đọc lại các đề xuất cross-check của chính nó để biết bậc đã báo. Bằng chứng gồm thửa và tối đa 48 phiếu lớn nhất; lứa nhiều phiếu hơn ghi thêm "({n} phiếu; bằng chứng gồm 48 phiếu lớn nhất)". Tổng luôn tính trên mọi phiếu.

### 3.32 Dự báo búp và chè khô 14 ngày (GĐ4-A)

`ForecastUseCase` tính ở lõi, không dùng LLM và không dùng thời tiết.

- **Phạm vi:** lứa còn mở (`harvested_at` rỗng) có `estimated_harvest_date` trong `[hôm nay, hôm nay + 14]` (ngày Việt Nam).
- **Kg búp tươi của thửa:** trung vị tổng `net_kg` phiếu `VALID` của tối đa 3 lứa đã đóng gần nhất có phiếu cân (`source = HISTORY`). Thửa chưa có lứa như vậy dùng `area_ha × fresh_norm_kg_per_ha_flush` của HTX (mặc định 1.800, mục 3.31), `source = NORM`, hiện nhãn "Theo định mức".
- **Kg chè khô** = búp tươi ÷ 4,75, làm tròn một chữ số thập phân. Tổng theo tuần (tuần bắt đầu thứ Hai) và tổng chung cộng các dòng đã làm tròn, nên số trên màn hình luôn khớp.
- **Hiển thị:** khối "Dự báo 14 ngày tới" trên `/officer/processing` và `/manager/processing`; khối tồn chè khô của bảng điều hành (mục 3.27) thêm dòng "Dự kiến 14 ngày tới: {kg} kg chè khô". Dự báo lỗi thì khối đó thành `null`, phần còn lại của trang vẫn có.

### 3.33 Chatbot kỹ thuật đọc PDF và cẩm nang chè (GĐ4-A)

- **Nguồn:** tệp `.md`, `.txt` và `.pdf` trong `para/<htx>/Resources/` và `para/<htx>/Areas/`, đi sâu tối đa 4 tầng thư mục, lấy 30 tệp mới nhất.
- **Loại trừ:** tệp có front-matter `ai: false`, và mọi tệp trong thư mục chứa `.ai-ignore` (kể cả thư mục con). Bảng tra thuốc cho cán bộ của bộ cẩm nang mang `ai: false`.
- **PDF:** trích chữ bằng `unpdf` ở lần đọc đầu tiên rồi lưu tệp chữ đi kèm `<key>.txt` cạnh tệp gốc; mỗi câu hỏi trích tối đa 3 PDF mới. PDF scan (dưới 20 ký tự chữ, không kể khoảng trắng) và PDF lớn hơn 15 MB đều lưu tệp chữ rỗng và được ghi vào ngữ cảnh là "không đọc được (PDF scan, không có lớp chữ), không dùng làm căn cứ"; không OCR.
- **Chọn đoạn:** cắt đoạn 1.200 ký tự chồng nhau 150 ký tự, chấm BM25 (k1 1,2; b 0,75) trên từ đã bỏ dấu và viết thường, nên câu hỏi có dấu hay không dấu cho cùng kết quả. Lấy 4 đoạn tốt nhất, mỗi đoạn ghi tên tệp làm nguồn. Không có kho vector.
- **Cẩm nang chè** nằm ở `docs/templates/para-tea-cooperative/`; `./dxos para seed <HTX>` chỉ chép tệp còn thiếu vào kho tài liệu của HTX, không ghi đè. Khi `DXOS_DOC_LIFECYCLE` tắt (route danh mục trả 404), không gì khác ngoài một yêu cầu thăm dò. Khi bật, mỗi mẫu trừ các mẫu thuộc khu Archives thành tài liệu quản lý mức `INTERNAL` với một phiên bản `PUBLISHED` chỉ khi có phiên thứ hai (`DXOS_WEB_COOKIE_2`, một quản lý khác) và dxos-scanner đã quét sạch bản sao; thiếu một trong hai, mẫu dừng ở `DRAFT` (chờ quét) hoặc `SUBMITTED` (chờ quản lý thứ hai) và lệnh thoát 0 (xem mục vòng đời tài liệu: `para seed` qua hai quản lý).

### 3.34 Nút "Nghe" và giới hạn đọc thành tiếng (GĐ4-A)

- Nút "Nghe" có trên bốn trang của nông dân: giá hôm nay và ngày được hái, hướng dẫn của hoạt động trong nhật ký, kế hoạch chăm sóc của chẩn đoán, và số dư sổ tiền. Câu đọc dựng từ những gì đang hiện trên màn hình và **không bao giờ đọc số tài khoản ngân hàng**. Máy chủ không có Piper thì dùng giọng của trình duyệt.
- `POST /api/tts` giới hạn **20 lần mỗi phút cho mỗi người** (cửa sổ trượt trong từng tiến trình web), vượt thì 429 `RATE_LIMITED` kèm `Retry-After: 60` và lời "Bạn nghe nhiều quá, thử lại sau một phút."
- Âm thanh được lưu đệm 7 ngày trong `para/_tts-cache/`, khoá là `sha256(giọng + văn bản)`; lần đọc lại trong hạn không gọi Piper.

### 3.35 Tin Zalo ZNS cho xã viên (GĐ4-C)

Một Zalo OA chung của nền tảng; web giữ hàng đợi, người nhận, đồng ý, cài đặt và mẫu tin; relay `dxos-zalo` chỉ vận chuyển.

- **Bốn loại tin**, mỗi loại một mẫu ZNS do `platform_admin` khai báo:

  | Sự kiện | Mẫu | Người nhận | Khoá chống lặp |
  |---------|-----|-----------|----------------|
  | `PRICE_PUBLISHED` | `price_today` | mọi hộ đã đồng ý | `<htx>:<ngày>:<sha256 giá>`; công bố lại cùng giá không gửi lại, đổi giá thì gửi tin thứ hai |
  | `TICKET_RECEIPT` | `ticket_receipt` | hộ của phiếu | id phiếu |
  | `WITHDRAWAL_ENDED` | `withdrawal_ended` | hộ có thửa hết cách ly hôm nay | `<thửa>:<ngày>` |
  | `SETTLEMENT_CLOSED` | `settlement_closed` | từng hộ có dòng quyết toán | id dòng quyết toán; kèm đường dẫn tới phiếu của dòng |

  Tham số chỉ được lấy từ danh sách cho phép của từng mẫu; không mẫu nào có số tài khoản, tên thuốc hay tên người khác ngoài chủ hộ.
- **Sự kiện được ghi sau khi việc gốc đã lưu xong**; ghi tin lỗi không bao giờ làm hỏng phiếu cân, bảng giá hay quyết toán. Quét hết cách ly chạy mỗi lần relay gọi `tick` (5 phút một lần), khoá theo thửa và ngày nên chỉ ra một tin mỗi ngày.
- **Khi HTX tắt Zalo thì không ghi dòng nào.** Khi đã bật, dòng được ghi `skipped` kèm lý do (không bao giờ gửi) khi: loại tin bị tắt; hộ chưa có dòng đồng ý `OPTED_IN` mới nhất; chưa có mẫu; mẫu có tham số không hợp lệ; số điện thoại không hợp lệ; đã đủ hạn mức tháng. Lúc relay thuê dòng, web kiểm lại cài đặt, mẫu và đồng ý: hộ tắt nhận tin sau khi tin đã xếp hàng thì tin thành `skipped` (`CONSENT_REVOKED`).
- **Hạn mức** mặc định 2.000 tin mỗi tháng Việt Nam mỗi HTX, đếm mọi dòng không phải `skipped`.
- **Giờ im lặng** mặc định 21:00–06:00 giờ Việt Nam: tin rơi vào khoảng này dời tới 06:00; giá ngày và hết cách ly được gửi từ 05:00.
- **Thử lại:** tối đa 10 lần, chờ `min(5 × 2^(n−1), 900)` giây (hoặc theo `retry_after_seconds` của relay), vẫn tôn trọng giờ im lặng. Lỗi vĩnh viễn (sai mẫu, số không dùng Zalo, hết hạn mức của Zalo) dừng ngay và hiện lý do tiếng Việt ở `/manager/zalo`. Bảng mã lỗi ZNS trong `platform/zalo/dxos_zalo/zns_api.py` theo bảng tham chiếu ZNS của chủ dự án (2026-11-28); mã -124 và -216 (token hết hạn) làm mới token rồi gửi lại một lần, không đánh dấu thất bại ngay.
- **Đồng ý nhận tin** (`zalo_consents`, chỉ thêm dòng, dòng mới nhất là trạng thái hiện hành, có trigger kiểm toán): cán bộ và Trưởng HTX ghi `OPTED_IN` hoặc `OPTED_OUT` cho mọi hộ của HTX; nông dân chỉ được ghi `OPTED_OUT` (nguồn `MEMBER`) cho hộ gắn với chính tài khoản của mình; mọi trường hợp khác 403. Mỗi dòng ghi người ghi và thời điểm.
- **Nhận tin Zalo (v2.0 giai đoạn 3, việc 6a):** webhook công khai, thân tối đa 64 KB (413), `limit-count` 120 yêu cầu mỗi 60 giây mỗi IP (429), timestamp lệch quá 5 phút bị 401, chống lặp theo `msg_id` giữ 7 ngày. Mã liên kết 96 bit hạn 10 phút dùng một lần, không đếm lần thử sai. Ảnh ≤ 5 MB, JPEG hoặc PNG theo magic bytes, chỉ tải từ danh sách host cố định và chỉ cho người đã liên kết. Công thức chữ ký chưa xác nhận từ tài liệu chính thức nên webhook trả 503 `ZALO_INBOUND_NOT_VERIFIED` cho đến khi xác nhận.
- **Token OA** chỉ `platform_admin` nhập ở `/platform/zalo`; web lưu mã hoá AES-256-GCM bằng khoá `DXOS_ZALO_TOKEN_KEY` và chỉ hiện lại 4 ký tự cuối. Bản dev và CI dùng một khoá dev công khai; bản release bỏ khoá đó và từ chối khởi động nếu gặp lại nó, còn thiếu khoá thì web chỉ từ chối lưu token (422 `ZALO_TOKEN_KEY_MISSING`). Relay đọc token qua route nội bộ và tự làm mới bằng `ZALO_APP_ID`/`ZALO_APP_SECRET`. Không ghi log token; số điện thoại chỉ hiện 3 số cuối. Chưa có token thì relay chỉ cập nhật nhịp tim và vẫn khoẻ.
- **App ID và khoá ký webhook** nhập cùng biểu mẫu token. Khoá chỉ ghi, không bao giờ hiện lại (màn hình chỉ báo `Đã lưu khoá webhook`); để trống thì giữ khoá và App ID đã lưu (server dùng COALESCE).
- **Trả lời và chat chữ trên Zalo (v2.0 giai đoạn 3, việc 6b, 1.37.0):** `zalo_cs_outbox` thử tối đa 6 lần, chờ `retry_after_seconds` hoặc `min(5 × 2^(n−1), 900)` giây, không có giờ im lặng; văn bản 1–2000 ký tự; chỉ gửi trong khung tương tác của Zalo (ngoài khung: `skipped`, và kết quả đề xuất thì báo trong app). Chat chữ chỉ cho hành động plugin `origins ∋ user` với vai trong `starters`; luồng giữ 15 phút, câu chờ trợ lý 3 phút; không có đường duyệt đề xuất trên Zalo. Hướng dẫn liên kết cho người chưa liên kết: tối đa một tin cho mỗi người dùng Zalo trong 10 phút. Kênh thông báo plugin `zalo` chỉ tới người đã liên kết và nằm trong 30 lời gọi mỗi giờ của cặp (app, HTX). Gửi tin CS và nhận tin còn đóng sau hai cờ (`CS_API_VERIFIED`, `ZALO_INBOUND_VERIFIED`) cho tới khi tài liệu chính thức được đọc.

### 3.36 Nhãn sâu bệnh, ảnh huấn luyện và sổ mô hình chè (GĐ4-B)

- **Một danh mục nhãn** `disease_labels`, 14 mã:
  - 5 mục tiêu: `green_leafhopper` (Rầy xanh), `tea_thrips` (Bọ cánh tơ), `red_spider_mite` (Nhện đỏ), `blister_blight` (Phồng lá chè), `helopeltis` (Bọ xít muỗi);
  - các lớp chè đã có;
  - `healthy`, `not_tea_leaf`, `other`.

  `GET /api/disease-labels` trả mục tiêu trước.
- **Duyệt báo cáo bệnh:**
  - Khi cán bộ xác nhận (`CONFIRMED`), báo cáo **bắt buộc** có một mã nhãn trong danh mục. Thiếu mã thì 400 "Vui lòng chọn nhãn bệnh/sâu trước khi duyệt.", mã lạ cũng 400. Từ chối (`REJECTED`) thì không cần nhãn.
  - Tên tự gõ vẫn giữ.
  - Telegram cũng hỏi nhãn khi xác nhận.
  - Báo cáo cũ chỉ được gán nhãn khi tên trùng đúng `name_vi`.
- **AI không kê thuốc.** Kế hoạch chăm sóc sau chẩn đoán chỉ gồm việc không dùng thuốc:
  - mỗi mục tiêu có bước riêng, lấy theo bộ cẩm nang chè;
  - ảnh "Không phải lá chè" chỉ nhận một bước: chụp lại;
  - thuốc, liều và thời điểm phun do cán bộ kê theo luồng S1 (khoá cách ly áp như mọi lần phun).
- **Đồng ý dùng ảnh để huấn luyện:**
  - mặc định **tắt** theo từng HTX;
  - chỉ Trưởng HTX bật hoặc tắt (`PUT /api/htx/disease-training-consent`); khi bật có bước xác nhận;
  - mỗi lần đổi ghi thời điểm và người đổi, và được kiểm toán.
- **Manifest ảnh thực địa** (`GET /api/platform/disease-dataset`), chỉ `platform_admin`:
  - chỉ gồm báo cáo `CONFIRMED` có nhãn và ảnh, của HTX đã bật đồng ý;
  - không có tên hay số điện thoại, và không có mã hộ thật: mỗi mục có `household_key` = 16 ký tự đầu của `sha256(htx_code + ":" + household_id)` (chữ thường, hex), để tách theo hộ mà không lộ hộ nào;
  - phân trang: mỗi trang tối đa 500 mục, phản hồi là `{ items, next_cursor }`; `next_cursor` khác `null` khi còn trang sau, truyền lại bằng `?cursor=` (con trỏ đục, ổn định cả khi nhiều dòng cùng `confirmed_at`); `since` vẫn dùng được;
  - mỗi mục có `sha256` của ảnh gốc và một URL tải chỉ sống **15 phút**.
- **`train.py fetch-field`** đọc manifest:
  - nguồn là URL, kèm cookie phiên `platform_admin` trong biến `DXOS_WEB_COOKIE`, giống `./dxos para seed`, hoặc là tệp JSON đã tải (một trang `{ items }` hoặc danh sách các trang);
  - với URL, đi theo `next_cursor` đến khi hết, và tải ảnh của từng trang trước khi lấy trang sau (URL ảnh chỉ sống 15 phút);
  - lưu `household_key` cạnh mỗi ảnh;
  - kiểm `sha256` trên đúng byte tải về, rồi **lưu lại chỉ phần điểm ảnh**, nên mọi EXIF và GPS bị xoá;
  - chạy lại không tải trùng.
- **Huấn luyện:**
  - Một lớp chỉ có ảnh thực địa phải có ít nhất **150 ảnh** mới vào mô hình; thiếu thì báo cáo đánh giá ghi "chưa đủ dữ liệu".
  - Lớp đã có ảnh công khai (Bọ xít muỗi) vẫn dùng ảnh công khai.
  - Lớp `not_tea_leaf` luôn có 300 ảnh nhiễu tổng hợp.
  - Cổng của `evaluate`: độ chính xác ≥ 0,80; recall ≥ 0,70 cho mỗi lớp mục tiêu có mặt; độ chính xác ≥ 0,75 trên ảnh thực địa giữ riêng. Không đạt thì in `BLOCKED`, thoát mã 1 và không ghi sổ.
  - Cách giữ riêng ảnh thực địa tự đổi theo số HTX (quyết định của chủ dự án 2026-11-28): từ **hai HTX** trở lên thì giữ nguyên cả HTX (`field_split: "htx"`, "tách theo HTX"); khi mới có **một HTX** thì giữ nguyên cả hộ của HTX đó (`field_split: "household"`, "tách theo hộ, 1 HTX"). Từ HTX thứ hai trở đi tự quay về tách theo HTX. Chế độ được ghi trong báo cáo đánh giá, trong `registry.json` (`metrics.field_split`, `metrics.field_split_label`) và in ra khi chạy.
  - Mọi ảnh của một hộ cùng một nhóm (`field:<htx>:<household_key>`), nên không bao giờ nằm ở hai tập train, val, test.
  - Đơn vị chỉ được giữ riêng khi mọi lớp có ảnh trong đó vẫn còn ít nhất hai nhóm cho train và val. Một lớp có ít hơn **3 nhóm** (với lớp chỉ có ảnh thực địa, là 3 hộ) không tách được train/val/test: `prepare`, `train` và `evaluate` kết thúc bằng `BLOCKED` nêu rõ lớp và lý do, thoát mã khác 0 và không ghi sổ, không còn `AssertionError`.
- **Sổ mô hình** `ai-models/tea/registry.json`:
  - ghi `version`, tệp, `sha256`, các lớp, ngưỡng, số liệu, ngày huấn luyện và nguồn dữ liệu;
  - `disease-api` không nạp tệp `.keras` có băm khác sổ: `/health` báo `models.tea: false` kèm `reasons.tea`, còn mô hình kia vẫn chạy;
  - mô hình `general` cũng có sổ `ai-models/general/registry.json` (`version`, tệp, `sha256` bằng dòng của tệp trong `models.sha256`) và được kiểm y hệt lúc khởi động: băm khác, sổ thiếu hay hỏng, hoặc thiếu tệp thì không nạp, `/predict` trả 503 kèm `reasons.general`. Mô hình chưa được kiểm thì không phục vụ, không có chế độ "nạp nhưng gắn nhãn chưa kiểm";
  - triển khai nhận bản này nhưng giữ thư mục `ai-models/` cũ không có `general/registry.json` thì chẩn đoán bằng mô hình `general` trả 503 cho tới khi cập nhật thư mục (tệp có trong kho và trong gói phát hành);
  - mỗi kết quả (`general` hay chè) trả `model_version` của mô hình đã trả lời, và web lưu nó vào báo cáo;
  - CI kiểm băm khớp sổ.

### 3.37 Truy vết, thu hồi thử và gói bằng chứng (v1.25)

- Thu hồi thử là mô phỏng chỉ đọc (`dry_run: true`): một lần đọc theo HTX, không ghi, không cần dòng nhật ký kiểm toán.
- Duyệt đồ thị tối đa 4 bước, có tập đã thăm nên vòng lặp không treo. Lô cũ (chỉ có `lot_parcels`, không có `batch_sources`) được duyệt qua thửa; lô có mẻ bỏ qua `lot_parcels`, nên mỗi dòng đơn hàng chỉ tính một lần. Mục tiêu dưới 1 giây trên dữ liệu demo.
- Vai: truy vết cho `manager`, `officer`, `accountant`; gói bằng chứng cho `manager`, `officer`. Tên khách lẻ bị che trừ `manager` và `accountant`. Gói bằng chứng che tên hộ, người thực hiện và thợ sao khi HTX đặt `public_show_names=false` (cùng `publicView` với trang `/q`); bản đầy đủ tên hộ hoãn, chưa có.
- Truy hồi nguồn gốc của một lô (`direction=backward`): lô → mẻ → phiếu cân hợp lệ → lứa → nhật ký, tối đa 4 bước, mỗi tầng một truy vết gộp theo HTX (không truy vấn từng dòng), mục tiêu dưới 1 giây (`elapsed_ms` trong kết quả). Mỗi nút kèm dấu SHA-256 của bản ghi `audit.events` mới nhất của nó; dòng "Chuỗi kiểm toán: N/M" đếm nút khác nhau, mỗi nút một lần. Một lứa chỉ liệt kê nhật ký một lần, mỗi lứa hiện tối đa 50 nhật ký gần nhất (`truncated: true` khi bị cắt). Không có schema `audit` (CSDL dev trần) thì các nút không có dấu, cây vẫn trả. Gói bằng chứng ký chưa gồm cây này.
- Khoá ký bằng chứng: `DXOS_EVIDENCE_SIGNING_KEY` là PEM PKCS#8 Ed25519 (`openssl genpkey -algorithm ed25519`). Khoá tạm trong bộ nhớ chỉ có khi `NODE_ENV` khác `production`; production thiếu khoá thì gói trả 503 và `verify-key` trả 404 (khoá mất theo tiến trình thì gói không kiểm chứng được).

### 3.38 Vải thiều xuất khẩu (`lychee-orchard`, phần 1: lược đồ, kho dữ liệu, luật thuần)

- **Cửa sổ ngày (ngày Việt Nam, giờ máy chủ hoặc `Requested-At`):** `harvested_on` trong [hôm nay − 3, hôm nay]; `sprayed_on` trong [hôm nay − 7, hôm nay]. Ngoài cửa sổ, kể cả ngày tương lai, kho dữ liệu trả `*WindowError`. Lúc 17:30 UTC ngày 1/12 đã là ngày 2/12 ở Việt Nam, và cửa sổ tính theo ngày 2/12.
- **Khoá cách ly (PHI gate):** lô thu khối K ngày D chỉ được ghi khi D ≥ max(`phi_until`) của mọi lần phun chưa huỷ của K, bất kể ngày phun (một lần phun ghi muộn mà ngày phun sau D vẫn chặn). Đúng ngày `phi_until` thì thu được. Khác `dragon-fruit`: ở đây không có thị trường, không có danh sách thuốc cấm, không có cửa sổ 365 ngày, mỗi thuốc một số ngày cách ly (`phi_days`), và thiếu dữ liệu không phải là lý do chặn.
- **Cờ vi phạm:** ghi một lần phun thì mọi lô của khối có `phi_until` sau ngày thu được đánh dấu `phi_breach` trong cùng giao dịch (kể cả lô thu trước ngày phun mới, hệ quả đã chấp nhận); huỷ một lần phun thì cờ của mọi lô của khối được tính lại và lô hết vi phạm được gỡ cờ. Lô trong lô xuất khẩu đã đóng vẫn bị đánh dấu hoặc gỡ cờ, nhưng không bị gỡ khỏi lô xuất.
- **Khoá dòng khối:** ghi lô, ghi phun và huỷ phun đều `SELECT … FOR UPDATE` dòng `orchard_blocks` trước khi đọc `spray_logs` hoặc `harvest_lots`. Không có CHECK ở CSDL cho luật này (CHECK không đọc được bảng khác); luật chạy trong mã Go dưới khoá và được ghim bằng test (thứ tự câu lệnh, kiểm trong CI; hai luồng thật trên PostgreSQL, chỉ chạy ở máy dev với `LYCHEE_TEST_DB_URL`).
- **Giới hạn:** `phi_days` 0–90; `tanks` 1–500; `quantity_kg` 1–100000; tối đa 40 lô thu trong một lô xuất khẩu; thị trường `CN JP US AU EU KR OTHER`; `US` và `AU` cần đủ hồ sơ chiếu xạ (cơ sở, ngày, liều kGy, số giấy chứng nhận) mới đóng được lô. Lô vi phạm không vào được lô xuất khẩu. Lô xuất khẩu đã đóng không đổi.
- **Mã:** lô thu `<MÃ KHỐI>-<YYMMDD>-<n>`; lô xuất `<HTX>-XK-YYYYMMDD-<n>`; `n` = số lớn nhất hiện có + 1, thử lại tối đa 10 lần khi đụng khoá duy nhất.
- **Sự kiện `export_batch.closed`:** `{batch_code, market, total_kg, lines: [{household_id | null, quantity_kg}]}` gộp theo hộ, không tên, không tiền, dưới 4096 byte với 40 lô.
- **Kiểm toán thông số an toàn thực phẩm:** `SPRAY_PRODUCT_CHANGED` (thuốc mới, hoặc đổi `phi_days` hay trạng thái duyệt: giá trị cũ và mới, `changed_by_sub`) và `IRRADIATION_RECORDED` (cơ sở, ngày, liều, số giấy, `recorded_by_sub`) ghi trong hook của giao dịch cùng `PHI_BREACH_*`; lõi không nhận thì không lưu. Sửa khối ngoài hộ không kiểm toán. `PHI_BREACH_FOUND` kèm `batch_code` và `batch_status`; khi lô xuất đã `CLOSED`, cán bộ và quản lý nhận thêm một thông báo (sau khi lưu, thử một lần).
- **Số và ngày vào cột:** liều phun và liều chiếu xạ phải hữu hạn (NaN và Inf bị từ chối) và còn lớn hơn 0 sau khi làm tròn theo cột (0,01 và 0,001); `area_m2` và `tree_count` tối đa 2147483647; ngày chiếu xạ từ 2000-01-01 đến 2100-12-31. Sai thì thông báo ở form (422), không phải 500. Khối được kiểm trước khi ghi `BLOCK_HOUSEHOLD_CHANGED`.

### 3.39 Lúa gạo (`rice-coop`, phần 1: lược đồ, kho dữ liệu, luật thuần)

- **Cửa sổ ngày (ngày Việt Nam, giờ máy chủ hoặc `Requested-At`):** `measured_on` trong [hôm nay − 3, hôm nay]; `applied_on` và `harvested_on` trong [hôm nay − 7, hôm nay]. Ngoài cửa sổ, kể cả ngày tương lai, kho dữ liệu trả `*WindowError`. Lúc 17:30 UTC ngày 1/12 đã là ngày 2/12 ở Việt Nam, và cửa sổ tính theo ngày 2/12.
- **Vụ đóng (`CLOSED`):** từ chối gieo sạ, nhật ký vật tư và lô thu hoạch mới của vụ đó (`*SeasonClosedError`); số đo AWD gắn với thửa, không với vụ, nên vẫn ghi được. Khung xuống giống của vụ chỉ sửa được khi vụ chưa có gieo sạ; tên vụ sửa được luôn. Ghi gieo sạ, vật tư, lô khoá dòng vụ (dùng chung) trước, rồi dòng thửa; đóng vụ cập nhật dòng vụ nên chờ các lần ghi đang chạy, và lần ghi sau thấy vụ đã đóng.
- **Gieo sạ:** thời gian sinh trưởng 80–150 ngày; ngày sạ lệch khung của vụ vẫn được lưu (trang hiện cảnh báo, không chặn). Lưu gieo sạ tạo sáu mốc trong cùng giao dịch: `SOWING` S, `TILLERING` S+20, `PANICLE` S+N−50, `FLOWERING` S+N−30, `RIPENING` S+N−15, `HARVEST` S+N. Các hệ số là quy ước thực hành chưa xác minh từ nguồn chính thức; `SOWING` được đánh dấu đã làm vào ngày sạ khi ngày sạ là hôm nay hoặc trước đó; thẻ "Mốc thời vụ trong 7 ngày" đếm mốc chưa làm trong [hôm nay, hôm nay + 6], không tính `SOWING`; cán bộ sửa được ngày dự kiến và đánh dấu đã làm.
- **Số đo AWD:** mỗi thửa một số đo mỗi ngày (khoá `UNIQUE (htx_code, plot_code, measured_on)`; lần thứ hai: `*DuplicateReadingError`, "Thửa {mã} đã có số đo ngày {ngày}"); thửa phải còn hoạt động và đang theo AWD; `level_cm` −50..50. Số đo không sửa, không xoá (giới hạn đã biết của 0.1.0). Nông dân chỉ ghi trên thửa có `household_user_id` là của mình, xét trên dòng thửa đã khoá.
- **Lô thu hoạch:** mã `<MÃ THỬA>-<YYMMDD>-<n>`, `n` = số lớn nhất hiện có + 1, thử lại tối đa 10 lần khi đụng khoá chính; ghi lô đánh dấu mốc `HARVEST` đã làm (giữ ngày đầu nếu đã có) trong cùng giao dịch. `weight_kg` 1–200000; `moisture_pct` 5–40, có thể bỏ trống. Vật tư: lượng từ 0,001 đến dưới 999999999, đơn vị `kg g l ml`.
- **Sự kiện `harvest_lot.recorded`:** `subject = harvest_lot:<mã lô>`, payload `{lot_code, season_code, plot_code, household_id | null, weight_kg}`, không tên, không tiền, dưới 4096 byte. Ghi kiểm toán và phát sự kiện nằm trong giao dịch (hook): lõi không nhận thì huỷ cả giao dịch (`*CoreNotAccepted`).
- **Kiểm thử:** luật và SQL (văn bản câu lệnh, thứ tự khoá, `READ COMMITTED`) chạy ở CI; các test PostgreSQL thật (`RICE_TEST_DB_URL`) chạy ở `scripts/db-integration.sh`.

### 3.40 Hồ sơ agent và danh mục kind được phép (Wave 5, WP19-02)

- **Sổ đăng ký trong mã:** `apps/web/src/domain/agent/agent-registry.json` (đọc qua `agent-registry.ts`: `AGENT_REGISTRY`, `agentProfile`, `profileRef`, `mayPropose`). Mỗi agent có `owner` (`ai_lead`, riêng app là `app_publisher`), `profileVersion`, `role`, `retrievalScope` (các bảng bằng chứng agent trích; chỉ khai báo và có test, không ép lúc chạy) và `allowedKinds`. Agent không tự sửa hồ sơ của mình; đổi hồ sơ là một pull request có người xem.
- **Allowlist luôn bật, không có công tắc:** `CreateProposalUseCase.execute` kiểm đầu tiên, trước khi nạp hành động của app: đề xuất `origin: 'agent'` có kind ngoài `allowedKinds` của agent (hoặc agent không có hồ sơ) bị `400 AGENT_KIND_NOT_ALLOWED`, không lưu gì. Agent `app:<id>` chỉ được kind `app.<id>.*`. Bản nháp của người (`origin: 'user'`) không bị allowlist này xét; vẫn qua `origins`, người khởi tạo và RBAC như trước. Duyệt tay cho tiền và an toàn thực phẩm không đổi.
- **Hạt giống:** journal-review (`journal.approve`, `journal.reject`), field-watch (`notification.households`, `notification.internal`), disease-watch (`disease.inspection`, `notification.households`), harvest-ready (`harvest.approve`), bulletin (`bulletin.publish`), staff-tasks (`staff.task.create`), cross-check (`notification.internal`), improvement (`agent.settings.update`, `improvement.adopt`), strategy (`strategy.adopt`), app-builder (`app.spec.approve`, `miniapp.install`, `app.custom-books.book.create`). Các agent `assistant`, `daily-campaign`, `customer_care`, `session-summarizer` có hồ sơ nhưng không có kind nào. `miniapp.remove` không nằm trong hạt giống (chưa có gì tạo nó).
- **`run_id` bắt buộc trên `POST /api/internal/agent/proposals`** và phải là lượt chạy của chính HTX và chính agent đó: `400 INVALID_RUN_ID` (không thuộc HTX) hoặc `400 RUN_AGENT_MISMATCH` (lượt chạy ghi dưới agent khác). Cải tiến (A10) và kế hoạch mùa vụ (A11) vẫn cho `run_id` tuỳ chọn, nhưng nếu có thì phải là lượt chạy của `improvement` hoặc `strategy`.
- **Tóm tắt phiên chat:** lượt chạy ghi dưới tên `session-summarizer` (trước là `assistant`); lựa chọn nhà cung cấp và mô hình của quản lý cho trợ lý (A7) vẫn áp dụng cho nó.
- **Dấu vết một mã (S2):** mỗi lượt chạy có `correlation_id` (sinh khi bắt đầu, hoặc nhận từ sự kiện mà agent đang trả lời, chỉ khi một lượt chạy hoặc đề xuất của chính HTX đó đã mang id này; id lạ và id của HTX khác đều trả cùng một `400 INVALID_CORRELATION_ID`, giống hệt nhau); đề xuất sao id từ lượt chạy của chính HTX (không có lượt chạy thì tự sinh). Id đi vào các sự kiện kiểm toán `agent.proposal.*` và hai sự kiện outbox `core.proposal.created`/`core.proposal.decided`. Các khóa mà lát cắt này thêm vào chi tiết kiểm toán và dữ liệu outbox chỉ mang id và nhãn phiên bản. **Khoảng trống đã biết:** bốn khóa có từ trước, `result` (đã thực hiện), `note` (từ chối), `error` (thất bại) và `edited` (duyệt tiền có sửa), vẫn chứa văn bản; lát cắt này không đổi chúng. Test Postgres khẳng định văn bản chỉ xuất hiện dưới bốn khóa đó. `profile_version` do web đặt từ sổ đăng ký, không lấy từ agent.
- **Phiên bản bộ luật (S2):** `POLICY_VERSION` (`policy@1`) được ghim bằng băm của `evaluate-policy.ts`, `eligibility.ts`, `batch-eligibility.ts`, `emergency-self-approval.ts`, `demo-self-approval.ts` và `types.ts`: đổi luật mà không nâng phiên bản thì test hỏng. Băm KHÔNG phủ khối phòng thủ trong `DecideProposalUseCase`, các cờ của hành động (`money`, `foodSafety`, `risk`, `autonomy`) và `SETTING_KEYS`: đổi các nơi đó phải tự nâng phiên bản. Đề xuất lưu `policy_version` lúc tạo. **Tác dụng thấy được:** tự vận hành chỉ chạy đề xuất lưu đúng phiên bản hiện hành; một đề xuất lưu phiên bản khác hoặc không có phiên bản (mọi đề xuất tạo trước thay đổi này) bị `policy_blocked` "Bộ luật đã đổi, cần người duyệt." và chờ người. Người vẫn duyệt được, với đánh giá mới (`policy.version` và `policy.created_version` ghi trong kiểm toán). Duyệt tay không đổi.
- **Ghi sổ thực thi (S3):** khi hành động của một đề xuất đã chạy, lần ghi "đã thực hiện" được thử tối đa ba lần (chờ 0, 250 rồi 1000 ms); **chỉ lần ghi được thử lại, hành động không bao giờ chạy lại**, ở bất kỳ đường nào. Nếu cả ba lần lỗi, hàng được đánh dấu `bookkeeping_pending` (giữ kết quả, không có sự kiện kiểm toán) và người dùng vẫn nhận `executed`; lỗi của chính hành động vẫn là thất bại. Lần đọc danh sách kế tiếp (chỗ `failInterrupted` đã chạy) đổi hàng đó thành `executed` (hoặc `sent_to_staff_app`) với đúng một sự kiện `agent.proposal.executed` có `bookkeeping_recovered: true`, không chép nội dung kết quả; `failInterrupted` bỏ qua hàng `bookkeeping_pending`, và hai lần đọc cùng lúc chỉ xử lý hàng một lần. Hàng `bookkeeping_pending` mà kết quả đã lưu không đọc được (không phải đối tượng JSON) được để nguyên: không bị đánh thất bại vì hành động đã chạy, không bị đoán là đã xong vì không có gì để ghi; cần người xem. Mọi lần ghi thực thi (`markExecuted`, `markFailed`, `markBookkeepingPending`) mang `htx_code` trong WHERE: ghi cho HTX khác không đổi hàng nào và không ghi sự kiện kiểm toán, và sự kiện chỉ được ghi khi hàng thật sự đổi, đúng một lần cho mỗi chuyển trạng thái. Mỗi kết thúc ghi `execution_status` (`executed_ok`, `exec_failed`, `rejected_by_human`, `stale`, `expired`) và `error_category` (`execution_domain_error` cho `DomainError`, `bookkeeping_or_infra_error` cho lỗi khác và cho hàng bị `failInterrupted`, `evidence_stale_or_invalid` cho `stale`). Chi tiết kiểm toán thêm ở lát này chỉ mang mã (`error_category`, `bookkeeping_recovered`); bốn khóa cũ `result`, `note`, `error`, `edited` không đổi.
- **Bộ kiểm thử phủ định (S4, WP19-03):** chứng minh các chốt chặn giữ khi có người cố vượt: dữ liệu của HTX khác (đề xuất, lượt chạy, quyết định đều vô hình; bằng chứng ngoài HTX bị `EVIDENCE_NOT_IN_HTX`, lượt chạy ngoài HTX bị `INVALID_RUN_ID`); văn bản cố đóng rào lời nhắc (tóm tắt phiên, kế hoạch mùa vụ, tin nhắn khách của A13); cặp (agent, kind) ngoài hồ sơ (`AGENT_KIND_NOT_ALLOWED`, không lưu gì); hành động của app không khai báo `money` (xem dưới); `money` hoặc `food_safety` thì không tự động, cần người, không duyệt hàng loạt, không tự vận hành; bộ luật cũ; lệnh dừng khẩn (`autopilot.stopped` có trong kiểm toán, lượt quét không nhận gì); bốn đường ghi `origin: 'agent'` (một test kiến trúc ghim danh sách tệp, có phép tự thử) đều đòi token agent (`401` khi thiếu); một bản kịch bản của U10 trên Postgres thật (`ai-policy-u10-postgres.integration.test.ts`, chỉ chạy ở CI). **Thay đổi hành vi:** hành động của app có khoá `agent.actions[].money` không phải boolean bị bỏ qua và ghi log (`money must be declared`) thay vì được coi là `false`; bản kê khai theo schema vẫn bắt buộc khoá này, và mọi `app.yaml` trong kho đều đã khai. **Chưa được chứng minh ở đây:** không gọi mô hình thật (chống tiêm lệnh chỉ kiểm tới lời nhắc mà mô hình sẽ nhận, không kiểm hành vi của mô hình), chưa có HTX thử nghiệm riêng (U10 do người thực hiện vẫn còn mở), phạm vi đọc riêng cho từng agent ở Hasura chưa làm (cần một tài khoản dịch vụ cho mỗi agent), việc này còn phụ thuộc WP17-02 (lane khác) để coi WP19-03 là xong, chi phí thật và kết quả thật của các loại việc ngoài A10 chưa đo được (cần mô hình thật, `DXOS_EXTERNAL_LLM=true` vẫn tắt, và các nguồn dữ liệu chưa xây), và các test Postgres chưa chạy trên máy phát triển.
- **Thứ tự phát hành:** phải phát hành web trước hoặc cùng lúc với ảnh agent, vì web cũ trả `400` cho lượt chạy tên `session-summarizer` (tên chưa nằm trong `KNOWN_AGENTS`).
- **Kiểm thử:** `agent-registry.test.ts` ghim hạt giống; bộ pytest của `platform/agent` (conftest) thất bại nếu một agent gửi cặp (agent, kind) mà sổ đăng ký từ chối, đọc cùng tệp JSON. Chỉ thấy lớp giả `submit_proposal` ở mức module của bộ test; không thấy lớp khai báo trong hàm test, MagicMock, hay lời gọi thật qua web (smoke shell lo phần đó).

## 4. Security Rules

### 4.1 Authentication
```
- All routes under /manager/, /officer/, /farmer/, /accountant/, /platform/ require valid session
- Session validation: server-side only via NextAuth.js auth()
- Role check: read from Keycloak token claim 'realm_access.roles'
- Session timeout: 8 hours (Keycloak configured)
- Passkey (WebAuthn) is primary method; PIN fallback allowed
- NO password storage in application — Keycloak owns all credentials
```

**Vai và nhiều vai (GĐ1 S2).**

- **Năm vai người dùng:** `manager`, `officer`, `accountant`, `farmer` (thuộc một HTX) và `platform_admin` (không thuộc HTX nào, không có `htx_code`). Không bao giờ đặt vai tên `admin`: Hasura coi đó là siêu quản trị.
- **Một người có thể giữ nhiều vai.** Vai thật nằm ở realm roles của Keycloak; đó là nguồn sự thật. Phiên (`session.user.roles`) giữ mọi vai của token và một vai đang dùng (`session.user.role`). Vai mặc định theo thứ tự ưu tiên `manager`, `officer`, `accountant`, `farmer`, `platform_admin`.
- **Vai đang dùng chỉ là ngữ cảnh giao diện, không phải ranh giới bảo mật.** Quyền thật đến từ token Keycloak: middleware, `requireTenant()` và từng route đều xét lại vai đang dùng, và cookie phiên không thêm được vai mà token không có. Đổi vai bằng `POST /api/session/role`: route kiểm vai đó có nằm trong vai người này giữ (403 nếu không), rồi callback `jwt` kiểm lần nữa trước khi đổi `role`. Vai không giữ không bao giờ đặt được, kể cả khi client tự gọi cập nhật phiên. Đổi vai ghi một dòng log `role.switch` (chưa có bản ghi kiểm toán trong web).
- **Mọi handler API phải có khoá (từ 1.46.0).** `apps/web/src/__tests__/architecture/route-guards.test.ts` đọc cây cú pháp của mọi `app/api/**/route.ts`: mỗi handler `GET/POST/PUT/PATCH/DELETE` phải gọi một hàm khoá trong danh sách của test, hoặc có dòng (route + phương thức + lý do) trong danh sách ngoại lệ. Handler mới không khoá làm test đỏ; `labsOnly` không phải khoá.
- **Phiên hết hạn.** Khi làm mới token thất bại (`RefreshFailed`), middleware trả 401 cho `/api/*` và đưa trang về `/login`; `requireTenant()` cũng từ chối phiên đó, phòng khi một route lọt khỏi middleware.
- **Vai của mini-app (v1.26.0).** Manifest cho `farmer`, `officer`, `accountant` và `manager` ở `routes.protected` và `menu`. Kế toán có nhóm "Ứng dụng" và trang `/accountant/apps/<id>/...` đi qua cùng proxy và kiểm tra như vai khác: app phải bật cho HTX và có mục menu cho vai `accountant`, không thì 404. Lệnh health check của Docker lấy từ `runtime.healthcheck` khi có, mặc định vẫn là lệnh Python.
- **Giới hạn đã chấp nhận.** Mini-app, Hasura, Telegram và app di động xét theo mọi vai trong token, không theo vai đang dùng; chỉ các route web xét vai đang dùng, nên chặt hơn. Vì vậy một người giữ nhiều vai có quyền của tất cả các vai đó ở các kênh này, bất kể đang chọn vai nào.
- **Dữ liệu lõi đọc qua cổng Hasura (từ v1.33.0).** Thông báo, bản tin và hồ sơ HTX được web đọc bằng token của người dùng qua `CoreGatewayClient`, nên quyền Hasura quyết định mỗi vai thấy gì: `farmer` chỉ thấy dòng thành viên của chính mình, thông báo gửi cho mình hoặc thông báo chung của HTX mình; bản tin chỉ gồm dòng đã đăng của HTX hoặc dùng chung. Khi cổng lỗi, trang báo lỗi như các trang đã chuyển trước đó và không quay về Prisma. Danh sách thông báo của `accountant` và luồng SSE của chuông vẫn đọc bằng Prisma. Một test kiến trúc (`core-model-access.test.ts`) đếm các chỗ gọi `prisma.<bảng lõi>` ngoài `src/infrastructure` và danh sách cho phép, và không cho số đó tăng.
- **Truy cập khu vực.** Middleware chỉ cho `/manager`, `/officer`, `/farmer`, `/accountant` và `/platform` khi vai đang dùng khớp. Người giữ vai đó nhưng chưa chọn thì được dẫn tới `/unauthorized?switch=<vai>` có nút đổi vai; vai không giữ thì `/unauthorized`. `platform_admin` không qua được `requireTenant()` (không có HTX); các route của vai này dùng `requirePlatformAdmin()`.
- **`htx_memberships`.** Bảng `(keycloak_user_id, htx_profile_id, roles[])` ghi lại các vai của một người trong một HTX. Keycloak vẫn là nguồn sự thật: `requireTenant()` đồng bộ dòng này từ token ở mỗi lần gọi (bộ vai đã ghi trong tiến trình thì bỏ qua; thêm và bớt, bỏ qua `platform_admin`, không bao giờ chặn request khi ghi lỗi); mời thành viên, sửa vai và tạo HTX cũng đồng bộ.
- **TOTP là tuỳ chọn** cho mọi vai, kể cả `manager` và `officer`: tài khoản mới không bị ép `CONFIGURE_TOTP`. Người dùng đang chạy thật còn treo yêu cầu này không tự bị sửa (xem [dev-setup.md](./dev-setup.md)).
- **Mời thành viên không cần email.** `POST /api/members/invite` chỉ cần tên, số điện thoại, mật khẩu (hoặc mã PIN cho nông dân) và vai; Keycloak không bắt buộc email. Đăng nhập bằng số điện thoại.
- **Mật khẩu nhân viên (W3-26).** Tài khoản có bất kỳ vai nào khác `farmer` (tạo qua `POST /api/members/invite`, kể cả khi có thêm `farmer`, hoặc `manager` đầu tiên qua `POST /api/platform/htx`) phải có mật khẩu tối thiểu 10 ký tự, không toàn chữ số và không nằm trong danh sách yếu, so trên dạng đã chuẩn hoá (chữ thường, bỏ ký tự đầu và cuối không phải chữ, đổi `@`→a, `0`→o, `1`→i, `3`→e, `$`/`5`→s) (`staffPasswordProblem` ở `domain/auth/weak-pin.ts`, một hàm cho cả hai route), và là mật khẩu tạm (`temporary: true`): Keycloak bắt đổi ở lần đăng nhập đầu. Mã PIN nông dân giữ nguyên (đúng 6 chữ số, `isWeakPin`, không phải mật khẩu tạm). Nâng nông dân lên `officer` hoặc `accountant` bằng `PUT /api/members/[id]/roles` bắt đặt mật khẩu mới ở lần đăng nhập kế, kết thúc mọi phiên đang mở và gỡ liên kết Telegram, Zalo, chỉ đánh dấu gỡ và không xoá tin nhắn (các kênh này đọc vai trực tiếp từ Keycloak); thêm `accountant` cho người đã có vai nhân viên cũng kết thúc phiên. Giới hạn đã biết: token MCP (`dxos-mcp`) được kiểm bằng chữ ký và hạn, không hỏi Keycloak, nên token đã cấp còn dùng được đến khi hết hạn sau một lần nâng vai (lần làm mới sau đó thất bại; MCP đang đóng băng, labs). Trang đổi mật khẩu của Keycloak chỉ áp chính sách mật khẩu chung của realm (`length(6) and notUsername`), vì nông dân dùng PIN 6 số nên realm chưa đặt được mức 10 ký tự; mức 10 ký tự được giữ lúc tạo, chưa giữ lúc đổi.
- **Cấu hình AI và hạn mức USD hằng tháng của agent** do `platform_admin` đặt cho từng HTX (`GET` và `PUT /api/platform/htx/[code]/agent-settings`). `manager` và `officer` chỉ đọc `GET /api/agent/settings` (`can_edit` luôn `false`); `PUT /api/agent/settings` trả 403 `FORBIDDEN`.
- **Tài khoản `platform_admin`** tạo bằng `kcadm` (xem [dev-setup.md](./dev-setup.md)). Cổng `/api/dev-login?role=` chỉ chạy ở môi trường phát triển và nhận cả năm vai.

### 4.2 Authorization Matrix

| Action | manager | officer | farmer |
|--------|---------|---------|--------|
| View bulletin + chatbot | ✅ | ✅ | ❌ |
| View partner map | ✅ | ✅ | ❌ |
| Read partners (`GET /api/partners`, only the caller's HTX; the accountant also reads, see the table below) | ✅ | ✅ | ❌ |
| CRUD partners (only the caller's HTX) | ✅ | ❌ | ❌ |
| List members (`GET /api/members`, only the caller's HTX) | ✅ | ✅ | ❌ |
| Global search (`GET /api/search`) | ✅ | ✅ | ❌ |
| View farm zone map | ✅ (read) | ✅ (write) | ❌ |
| CRUD households + parcels | ❌ | ✅ | ❌ |
| Create journal entries | ❌ | ✅ | ✅ (own) |
| Approve journal entries | ✅ | ✅ | ❌ |
| Create + export lots | ❌ | ✅ | ❌ |
| View lots | ✅ | ✅ | ❌ |
| Submit disease diagnosis | ❌ | ✅ | ✅ |
| View disease results | ✅ | ✅ | ✅ (own) |
| View notifications | own only | own only | own only |
| View QR public page | ✅ (no auth) | ✅ (no auth) | ✅ (no auth) |

Bảng trên chỉ có ba cột. Quyền của `accountant` và `platform_admin`, và các hành động GĐ1, nằm ở bảng bổ sung dưới đây (cột "Vai được phép" là các vai đang dùng; mọi route đều chỉ tính trong HTX của phiên, trừ `/api/platform/*`):

| Hành động | Vai được phép |
|-----------|---------------|
| Xem danh mục thuốc BVTV (`GET /api/pesticides`) | manager, officer, farmer |
| Đặt hoặc xoá nhãn thuốc của HTX (`PUT`, `DELETE /api/pesticides/[id]/label`) | manager, officer |
| Sửa danh mục thuốc chung (`PUT /api/platform/pesticides/[id]`) | platform_admin |
| Duyệt thu hoạch (`POST /api/parcels/[id]/approve-harvest`) | manager, officer |
| Gửi lại nhật ký bị trả hoặc xác nhận "Đã phun" (`PUT /api/journal/[id]` với `submit`) | farmer (hộ của mình) |
| Kê đơn khi xác nhận ca bệnh (`PUT /api/officer/diseases/[id]/review`) | officer |
| Sửa vai thành viên (`PUT /api/members/[id]/roles`; chỉ farmer, officer, accountant) | manager |
| Tạo HTX và Trưởng HTX đầu tiên (`POST /api/platform/htx`) | platform_admin |
| Đọc và lưu cấu hình AI của một HTX (`/api/platform/htx/[code]/agent-settings`) | platform_admin |
| Đọc cấu hình AI của HTX (`GET /api/agent/settings`, chỉ đọc) | manager, officer |
| Đổi vai đang dùng (`POST /api/session/role`) | mọi người đã đăng nhập, chỉ sang vai mình giữ |
| Đọc phẩm cấp và giá hôm nay (`GET /api/leaf-grades`, `GET /api/leaf-prices/today`) | mọi vai của HTX |
| Thêm hoặc sửa phẩm cấp, công bố giá (`POST /api/leaf-grades`, `PUT /api/leaf-grades/[id]`, `PUT /api/leaf-prices/today`) | manager |
| Tạo phiếu cân (`POST /api/leaf-tickets`) | accountant, manager |
| Huỷ phiếu cân (`POST /api/leaf-tickets/[id]/void`) | accountant, manager |
| Danh sách phiếu, tìm hộ (`GET /api/leaf-tickets`, `GET /api/households`) | manager, accountant, officer |
| Xuất CSV phiếu cân (`GET /api/leaf-tickets/export.csv`) | manager, accountant |
| Xem một phiếu (`GET /api/leaf-tickets/[id]`) | manager, accountant, officer; farmer chỉ phiếu của hộ mình |
| Phiếu của tôi (`GET /api/leaf-tickets/mine`) | farmer |
| Danh sách vật tư (`GET /api/input-items`) | manager, accountant, officer |
| Thêm hoặc sửa vật tư (`POST /api/input-items`, `PUT /api/input-items/[id]`) | manager, accountant |
| Ghi hoặc huỷ phiếu ứng (`POST /api/input-advances`, `POST /api/input-advances/[id]/void`) | accountant, manager |
| Danh sách phiếu ứng (`GET /api/input-advances`) | manager, accountant, officer |
| Xuất CSV phiếu ứng (`GET /api/input-advances/export.csv`) | manager, accountant |
| Danh sách ngân hàng (`GET /api/banks`) | mọi vai của HTX |
| Đặt hoặc đọc tài khoản nhận tiền của hộ (`PUT`, `GET /api/households/[id]/bank`) | manager, accountant |
| Đọc sổ của một hộ (`GET /api/households/[id]/ledger`) | manager, accountant |
| Sổ của tôi (`GET /api/ledger/mine`) | farmer |
| Tạo kỳ, xem danh sách và chi tiết kỳ (`POST`, `GET /api/settlements`, `GET /api/settlements/[id]`) | manager, accountant |
| Chốt kỳ (`POST /api/settlements/[id]/close`) | manager |
| Ghi chi trả (`POST /api/settlements/[id]/lines/[lineId]/payout`) | accountant, manager |
| Phiếu quyết toán (`GET /api/settlements/[id]/lines/[lineId]/slip`) | manager, accountant; farmer chỉ phiếu của hộ mình (số tài khoản che) |
| Điều chỉnh sổ (`POST /api/ledger/adjustments`) | manager |
| Danh sách và chi tiết mẻ, phiếu chọn được (`GET /api/processing-batches`, `GET /api/processing-batches/[id]`, `GET /api/processing-batches/available-tickets`) | officer, manager |
| Mở mẻ, thêm hoặc bỏ phiếu, đặt sản lượng, hoàn thành, huỷ (`POST /api/processing-batches`, `POST .../[id]/tickets`, `DELETE .../[id]/tickets/[ticketId]`, `PUT .../[id]/outputs`, `POST .../[id]/finish`, `POST .../[id]/cancel`) | officer, manager |
| Tồn chè khô (`GET /api/dry-stock`) | officer, manager |
| Đóng lô từ mẻ (`POST /api/lots/from-batches`) | officer, manager |
| Danh sách lô và chi tiết lô (`GET /api/lots`, `GET /api/lots/[id]`) | officer, manager |
| Xuất QR (`POST /api/lots/[id]/export-qr`) | officer, manager |
| Tạo lô từ thửa (`POST /api/lots`, đóng băng sau `DXOS_LABS`) | officer |
| Danh sách, thêm, tải chứng nhận (`GET`, `POST /api/certificates`, `GET /api/certificates/[id]/file`) | officer, manager |
| Thu hồi chứng nhận (`POST /api/certificates/[id]/revoke`) | manager |
| Đọc cài đặt tên công khai (`GET /api/htx/public-settings`) | manager, officer |
| Bật hoặc tắt tên công khai (`PUT /api/htx/public-settings`) | manager |
| Xem trang QR công khai (`/q/[mã lô]`) | không cần đăng nhập |
| Đọc danh sách đối tác (`GET /api/partners`; thêm ở GĐ3) | manager, officer, accountant |
| Bảng điều hành (`/manager/dashboard`, `/accountant/dashboard`; không có route API) | manager (đủ 8 cảnh báo); accountant (4 cảnh báo về tiền) |
| Lô bán được, danh sách và chi tiết đơn, công nợ (`GET /api/sales/sellable-lots`, `GET /api/sales/orders`, `GET /api/sales/orders/[id]`, `GET /api/sales/receivables`) | manager, accountant |
| Tạo đơn sỉ, ghi thu tiền, đổi hạn thanh toán (`POST /api/sales/orders`, `POST /api/sales/orders/[id]/payments`, `PATCH /api/sales/orders/[id]`) | manager, accountant |
| Huỷ đơn (`POST /api/sales/orders/[id]/cancel`) | manager |
| Core Action API cho mini-app (`GET /api/internal/apps/sales/sellable-lots`, `POST /api/internal/apps/sales/retail-orders`, `POST /api/internal/apps/sales/retail-orders/[external_ref]/cancel`) | token của chính manager, chỉ ở cổng nội bộ 9081 |
| Báo cáo vụ/năm (`/manager/reports`, `/accountant/reports`, `GET /api/reports/season.csv`) | manager, accountant |
| Đèn cách ly của nương (`GET /api/parcels/[id]/withdrawal-status`) | accountant, manager, officer |
| Đối chiếu cân và nhật ký của lứa (`GET /api/cycles/[id]/weighing-summary`) | manager, officer |

> **Luật `never` (không công tắc nào mở lại được):** `harvest.approve`, `journal.approve` và mọi hành động có `money` luôn ở mức `never`: chỉ người ký. Đề xuất vẫn có thể được soạn, nhưng không bao giờ tự chạy, kể cả khi bật tự vận hành. Test khoá luật này.

> **AI Agents (`agent` role, M1b):** Service accounts `dxos-agent-<htx>` read HTX-scoped non-PII tables only through the read-only Hasura `agent` role (personal columns such as farmer `name`, `phone`, `address`, `performed_by`, and user IDs are hidden), ingest runs and proposals only through `/api/internal/agent/*` on internal gateway port `9081`, and cannot call any business write API.

### 4.3 Data Privacy
```
- Farmer personal data (name, phone) visible only to manager and officer
- Disease photos stored in private MinIO bucket — pre-signed URL expires in 1h
- QR public page: contains NO personal data — only crop/lot/process info
- Notification content: recipient sees only their own notifications
- robots.txt: Allow /lot/, /q/, /htx/ (public traceability pages indexed) + Disallow /manager/, /officer/, /farmer/, /api/ (private areas not indexed)
```

### 4.4 MinIO Bucket Policy
```
Kho đối tượng: SeaweedFS của stack, gọi qua client S3 `minio` (các biến `MINIO_*` là tên cũ của client).
Bucket duy nhất mà mã dùng: agrimarket-private (mặc định của MINIO_BUCKET_NAME)
  - para/<htx_code>/...  → khoá nằm dưới thư mục tài liệu của HTX; khoá của HTX khác trả 404
      Areas/Journal/      → ảnh nhật ký (nông dân, cán bộ tải lên)
      Certificates/       → tệp chứng nhận (officer, manager tải lên; GĐ2)
      Archives/           → hồ sơ tự lưu (báo cáo bệnh đã duyệt, mã QR và hồ sơ truy xuất lô đã xuất)
      Archives/Disease_Photos/ → ảnh bệnh; `StoragePort.uploadFile` cũng ghi ảnh mã QR của lô vào đây, đọc bằng liên kết ký sẵn 15 phút

Rule: Pre-signed read URL expires: 60 minutes (chứng nhận công khai, ảnh nhật ký, ảnh bệnh); URL tải tài liệu P.A.R.A (GET /api/documents/url) hết hạn sau 15 phút
Rule: Tải tài liệu lên (POST /api/documents/upload) dùng POST policy hết hạn sau 15 phút, khoá bucket, khoá đối tượng đúng một khoá `<thư mục>/<uuid>-<tên>`, loại nội dung đúng loại đã khai và tối đa 50 MB (bằng giới hạn quét của scanner); loại được phép: các loại của tệp mini-app, văn bản thuần, Markdown, PDF, Office (doc, docx, xls, xlsx, ppt, pptx), `application/octet-stream` và dấu thư mục; HTML, SVG, XML, JavaScript và loại khác bị từ chối 400 `DOCUMENT_TYPE_NOT_ALLOWED`
Rule: Tên tài liệu đã có trong thư mục (so theo tên hiển thị, không có uuid) bị từ chối 409 `DOCUMENT_EXISTS`; mọi khoá lưu trữ có uuid nên không tệp nào bị ghi đè, nhưng hai người tải cùng một tên cùng lúc đều giữ tệp và thư mục hiện tên đó hai lần. Tài liệu lưu trước thay đổi này không có uuid và vẫn hiện, mở, tải như cũ; dấu thư mục `.folder` giữ khoá nguyên và tạo lại thư mục có sẵn không báo lỗi; tên `.folder` chỉ dành cho dấu thư mục (loại `application/x-directory`, kích thước 0; loại này chỉ dùng cho tên `.folder`, tệp khác khai loại này bị từ chối 400 `DOCUMENT_TYPE_NOT_ALLOWED`), tệp khác mang tên đó bị từ chối 400 `DOCUMENT_NAME_RESERVED`; tên tệp sau khi làm sạch (ký tự ngoài ASCII thành `_`) tối đa 218 ký tự để `<uuid>-tên` vừa 255 ký tự của một đoạn khoá, dài hơn bị từ chối 400 `DOCUMENT_NAME_TOO_LONG`
Rule: URL tải tệp của mini-app (POST /files/download-url) hết hạn sau 300 giây (cùng thời hạn với URL tải lên)
```

> Bảng cũ liệt kê thêm bucket `agrimarket-public` (thư mục `qr-codes/`) và các thư mục `disease-photos/`, `documents/`, `journal-photos/`. Mã hiện không dùng bucket công khai nào và không ghi vào các thư mục đó: chỉ có `agrimarket-private` với khoá `para/<htx>/...`; trang `/q` và `/htx` công khai đọc dữ liệu qua máy chủ chứ không đọc thẳng từ bucket.

**Phân loại tài liệu (W3-30, W3-31).** `DXOS_DOC_CLASSIFICATION` mặc định tắt. Web đọc cờ trong lúc chạy, nhận `1` hoặc `true`. Khi bật, nhãn do quản lý gắn được ưu tiên. Tệp chưa có nhãn trong `Certificates/` của HTX có mức `PUBLIC` mặc định, các tệp khác có mức `CONFIDENTIAL`. Bản trích `.pdf.txt` dùng mức của PDF gốc.

- Chatbot kỹ thuật với mô hình nội bộ bỏ qua tệp `CONFIDENTIAL` và `SECRET` khi bật cờ. Quy tắc `.ai-ignore` và `ai: false` vẫn áp dụng.
- Khi Groq được bật qua `DXOS_EXTERNAL_LLM=true`, chatbot chỉ lấy đoạn trích từ tài liệu được gắn nhãn `PUBLIC` rõ ràng, kể cả khi cờ phân loại tắt. Khi cờ phân loại tắt thì không ai gắn được nhãn (`PUT /api/documents/label` trả 404), nên chatbot kỹ thuật dùng Groq không có tài liệu nào. Gắn nhãn không tự xuất bản tệp hay đổi chính sách bucket. Luồng xuất bản chứng nhận qua truy vết vẫn theo điều kiện của hồ sơ chứng nhận.
- Khi bật cờ, các route sau đọc mức hiệu lực của tệp (nhãn, hoặc mặc định) và dùng một quy tắc chung (`canSignDocument` ở `domain/document/document-classification.ts`): người xem không đăng nhập chỉ nhận tệp `PUBLIC`; thành viên đăng nhập (cán bộ, nông dân) không nhận `SECRET`; quản lý nhận mọi mức. Các route đó là `GET /api/documents/url`, `GET /api/certificates/[id]/file` (302 chuyển hướng nên bị từ chối thì 403 `FORBIDDEN`), `GET /api/lot/[lot_code]/certificate` (công khai, 403 `FORBIDDEN` khi tệp không phải `PUBLIC`) và ảnh nhật ký của `GET /api/journal` (ảnh `SECRET` có `photo_url` rỗng với người không phải quản lý). Trang công khai `/q/[mã lô]` (và liên kết GS1 dùng chung dữ liệu) chỉ trả các chứng nhận và khoá tệp mà người xem không đăng nhập được phép nhận, nên không có tên tệp hay liên kết chết của tệp không công khai. `GET /api/certificates` để trống `file_name` (null) của tệp mà cán bộ không được nhận; quản lý thấy đủ. `GET /api/lots/[id]` lọc `trace.certificates[]` và `trace.certificate_keys` theo người gọi (cán bộ không nhận khoá hay tên tệp `SECRET`, quản lý thấy đủ). `GET /api/lineage/bundle` dùng nhóm người xem công khai vì gói bằng chứng được giao cho người ngoài HTX: chứng nhận mà người xem công khai không được nhận bị bỏ trước khi ký, nên chữ ký phủ đúng nội dung được giao. Với cờ tắt, cả hai route trả đúng như cũ và không đọc nhãn. Khi cờ bật và có chứng nhận bị bỏ, `trace` có thêm trường `certificates_withheld` (số tệp bị bỏ, mỗi tệp đếm một lần, không tên và không khoá), nằm trong phần được ký của gói bằng chứng để người kiểm tra thấy gói hợp lệ nhưng ít chứng nhận hơn lô; không bỏ gì thì không có trường. `LineageRecallUseCase.bundle()` từ chối chạy nếu không được truyền bộ lọc. Đọc nhãn lỗi thì không route nào cấp URL. Tệp chứng nhận chưa có nhãn nằm dưới `Certificates/` nên đọc là `PUBLIC`, còn tệp chưa có nhãn ở thư mục khác là `CONFIDENTIAL` và trang công khai không phát nó. Mặc định `PUBLIC` dưới `Certificates/` cho phép route công khai phát chứng nhận mà quản lý đã gắn vào lô đã xuất QR; việc gắn vào lô đã xuất là sự đồng ý, mặc định một mình không phải quyền công bố.
- **Ảnh bệnh hại không phân loại được.** Ảnh dưới `para/<htx>/Archives/Disease_Photos/` và `para/<htx>/Areas/Telegram/Disease/` là thư mục hệ thống: ứng dụng tự ghi và tự cấp URL cho chúng ở sáu chỗ không đọc nhãn (`/api/officer/diseases`, trang `/officer/diseases`, tổng quan cán bộ, ảnh thửa, chẩn đoán của nông dân, bộ dữ liệu bệnh), nên `PUT /api/documents/label` trả 400 cho khoá trong hai thư mục này (hàm `isSystemFolderKey` ở `domain/document/document-namespace.ts` là nơi duy nhất nêu danh sách). Các route cấp URL của hai thư mục này không đọc nhãn dù cờ bật.
- Tên tệp `SECRET` không hiện với cán bộ: `GET /api/documents` và công cụ tài liệu của Telegram bỏ chúng khỏi danh sách (mặc định từ chối, vì tên tệp có thể lộ nội dung). URL đã cấp giữ nguyên thời hạn ký. Tắt cờ để trở về luồng cũ: không route nào đọc nhãn và danh sách giữ mọi tên. **Issue #280 chưa đóng bởi nhánh này.** Còn mở: probe Release Acceptance khi cờ bật (cần cán bộ và lô đã xuất QR trong môi trường phát hành) và e2e cùng kiểm 390 px của W3-31. Việc bật cờ rộng rãi chờ thẩm định pháp lý theo câu trả lời 8 của chủ dự án.

**Tự đánh giá HPDI-Mini (WP03-03, nền lưu trữ).** `DXOS_HPDI_ASSESSMENT` mặc định tắt; web đọc cờ trong lúc chạy (`lib/flags/hpdi-assessment.ts`), nhận `1` hoặc `true`, và đã nối vào `web.environment` của `docker/docker-compose.yml` (mặc định rỗng) và danh sách cờ của bản kê phát hành. Hai bảng `core.assessments` và `core.assessment_snapshots` (xem `docs/database-schema.md`) được ghi bởi năm route `/api/assessments/hpdi-mini` (xem `docs/api-contract.md`), chỉ khi cờ bật; cờ tắt thì chúng trả 404 và mọi route hiện có chạy đúng như trước. Kết quả cũ hơn 90 ngày ẩn số, mức và radar và mang `insufficient_evidence`; bản xuất CSV là bản ghi có ngày của điều hợp tác xã đã khai: quản lý vẫn xuất được kết quả cũ hơn 90 ngày (cùng quy tắc 90 ngày với thẻ), số vẫn nằm trong tệp nhưng ô "Nguồn dữ liệu" ghi "Chưa đủ bằng chứng (đã quá 90 ngày)" để không bị đọc như kết quả hiện hành; công bố khi chưa lưu câu trả lời nào bị từ chối 409 `ASSESSMENT_NO_RESPONSE`; câu trả lời của các vai chỉ quản lý thấy (không kèm mã người dùng) và không bao giờ được lấy trung bình; không có người duyệt thứ hai. Phương pháp duy nhất là `hpdi-mini@1.0.0` (công thức `hpdi-formula@1.0.0`), nhãn luôn là "Mức HPDI-Mini (tự đánh giá)", không bao giờ là điểm chính thức hay DTI quốc gia: cơ sở dữ liệu từ chối dòng FULL, `is_official = true`, phương pháp trục và dòng sai công thức. "360" của Mini là nhiều vai trò (`manager`, `officer`, `accountant`; không có nông dân) cùng trả lời ba câu, người quản lý chọn đáp án cuối, không lấy trung bình. `measuredDataProvenance()` trả `real` chỉ khi `DXOS_DEPLOYMENT=production`, còn lại `synthetic`. Bật cờ ở bất kỳ đâu cần PO sau cổng WP02-03.

**Nhật ký từ chối nghiệp vụ (WP13-02, thử nghiệm).** `DXOS_REJECTION_AUDIT` mặc định tắt; web đọc cờ trong lúc chạy (`lib/flags/rejection-audit.ts`), nhận `1` hoặc `true`. Cờ tắt thì mọi route trả đúng như trước và không có truy vấn thêm (không sao chép yêu cầu, không đọc phiên). Cờ bật, một yêu cầu bị từ chối bằng đúng một trong tám mã `PARCEL_IN_WITHDRAWAL`, `WITHDRAWAL_NOT_PASSED`, `STOCK_CHANGED`, `TICKET_SETTLED`, `ALREADY_PAID`, `LOT_STOCK_SHORT`, `PERIOD_CHANGED`, `DEVIATION_NOTE_REQUIRED` (409 hoặc 422 do `ConflictError`, `UnprocessableError`; thêm `POST /api/lots`, nơi `CreateLotUseCase` ném `DomainError` có tiền tố `WITHDRAWAL_NOT_PASSED:` trong thông báo và vẫn trả `DOMAIN_ERROR` 422 như trước) để lại đúng một sự kiện `audit.events` tên `<khu>.rejected` (`weighing`, `harvest`, `batch`, `lot`, `settlement`, `sales`, chọn theo đường dẫn của route; đường dẫn lạ là `business.rejected`), `actor` = `user:<id>`, `row_id` = mã HTX. `new_data` chỉ có: `code`, `status`, `role` và mã định danh bản ghi mà yêu cầu đã nêu (`parcel_id`, `ticket_id`, `lot_id`, `batch_id`, `period_id`, `order_id`, lấy từ đoạn đường dẫn hoặc thân JSON, chỉ khi đúng dạng cuid của Prisma; số điện thoại, một từ tên hay chuỗi lạ bị bỏ). Thân yêu cầu chỉ được đọc khi `content-type` là JSON, không đọc tệp tải lên. Không bao giờ ghi tên, số điện thoại, số tiền, khối lượng, văn bản tự do hay thân yêu cầu. Lỗi 400, 401, 403, 404 và các mã 409/422 khác không được ghi; yêu cầu không có phiên không để lại gì (không có người thực hiện). Sự kiện được ghi sau và ngoài giao dịch bị từ chối, trên kết nối riêng, nên không bị lùi theo; không bảng nghiệp vụ nào (phiếu cân, sổ cái, kỳ quyết toán, lô, đơn, thanh toán) thêm dòng. Việc ghi được chờ xong rồi mới trả lời từ chối, nên cơ sở dữ liệu nhật ký chậm chỉ làm chậm cùng câu trả lời đó tối đa bằng thời hạn giao dịch; ghi lỗi thì phản hồi từ chối giữ nguyên, chỉ có một dòng nhật ký (thao tác và mã). `ALREADY_PAID` chỉ phát sinh ở `POST /api/settlements/[id]/lines/[lineId]/payout` (cả đường ghi trực tiếp lẫn đường tạo yêu cầu tiền) nên ghi là `settlement.rejected`; `TICKET_SETTLED` chỉ ở `POST /api/leaf-tickets/[id]/void` nên ghi là `weighing.rejected`. Route `/api/ledger/adjustments` không có mã nào trong tám mã; một mã lạ ở đường dẫn ngoài bảng khu sẽ ghi `business.rejected`. **Không ghi:** từ chối gặp khi thực thi một đề xuất agent đã duyệt, từ chối ở hành động Telegram, và route gọi bằng token dịch vụ mà không có phiên người dùng.

**Vòng đời tài liệu (WP07-02, thử nghiệm).** `DXOS_DOC_LIFECYCLE` mặc định tắt; web đọc cờ trong lúc chạy, nhận `1` hoặc `true`. Cờ tắt thì mọi route tài liệu, chatbot, công cụ Telegram, route công khai `GET /api/lot/[lot_code]/certificate` và `./dxos para seed` chạy đúng như trước (cùng mã trạng thái, cùng thân, không đọc thêm cơ sở dữ liệu). Cờ này không bật `DXOS_DOC_CLASSIFICATION`.

- **Tài liệu quản lý** là một dòng của `core.documents`; mỗi phiên bản là một đối tượng mới, bất biến, ở `para/<htx>/_store/<document_id>/v<NNNN>/<tên>`. Không ghi đè, không xóa: lát này không có đường xóa nào. Mức của tài liệu quản lý nằm ở `documents.classification` (chưa phân loại là `CONFIDENTIAL`); tệp chưa quản lý vẫn dùng `core.document_labels`. Một hàm duy nhất (`effectiveDocumentLevel` ở `domain/document/effective-level.ts`) trả mức cho cả hai loại và mọi nơi đọc (ký URL, danh sách, trợ lý, công cụ) đều đi qua nó hoặc qua `signableDocumentKeys`. Tệp cũ đã nhận nuôi lấy mức của tài liệu quản lý, không lấy nhãn cũ.
- **Hàng rào `_store/`.** Tiền tố đúng `para/<htx>/_store/` luôn bị từ chối, cờ bật hay tắt (tải lên chỉ nhận bốn thư mục PARA nên không tệp hợp lệ nào nằm ở đó). Phần còn lại của hàng rào, rộng hơn, chỉ chạy khi cờ bật: cờ bật thì `GET /api/documents`, `GET /api/documents/url`, `POST /api/documents/upload`, `PUT /api/documents/label` và công cụ Telegram trả 404 cho mọi khóa hay thư mục có đoạn `_store`, kể cả viết mã hóa phần trăm (`%5Fstore`, hai lần), khác chữ hoa thường, `./`, `../` hay `//`; thư mục `_store/` bị ẩn khi liệt kê gốc HTX. Kho S3 phân biệt hoa thường, hàng rào thì không. Một thư mục cũ do người dùng đặt tên `_store` cũng bị ẩn khi cờ bật. Ngoại lệ duy nhất: route công khai của chứng nhận lô, chỉ cho khóa `_store/` của bản đã công bố, đã quét sạch, mức `PUBLIC`.
- **Không tự duyệt (nguyên tắc 4 của PO).** Người tạo một phiên bản không bao giờ duyệt hay công bố nó, kể cả khi HTX chỉ có một quản lý. Cán bộ soạn, quản lý duyệt; bản nháp của quản lý chờ một quản lý khác. Cột `self_approved` của thiết kế không có trong lược đồ và không gì đặt được nó; ràng buộc `reviewed_by_id <> created_by_id` nằm ở cơ sở dữ liệu.
- **Một quản lý duy nhất.** HTX chỉ có một quản lý thì cán bộ soạn, quản lý duyệt và công bố được; bản nháp do chính quản lý ấy soạn (hoặc nhận về từ tệp phẳng) phải chờ cán bộ nộp rồi quản lý khác duyệt, nên HTX một quản lý nhờ cán bộ nộp bản soạn lại thay vì tự duyệt. Không có ngoại lệ và không có cột đánh dấu tự duyệt.
- **Công bố có khóa lặp.** `publish` và `withdraw` cần header `Idempotency-Key` và `expected_current_version_id`. Hai lần công bố cùng phiên bản mong đợi: đúng một lần thắng (khóa dòng tài liệu), lần kia 409. Gửi lại cùng khóa và cùng thân trả kết quả đầu; cùng khóa, thân khác là 409.
- **Nhận tệp phẳng và đóng không gian.** Nhận (`adopt`) sao chép tệp, không trỏ vào khóa phẳng, mỗi khóa một lần; tệp mẫu chỉ là `INTERNAL` khi khớp cả đường dẫn lẫn sha256, tệp đã sửa hay không có nhãn là `CONFIDENTIAL`. Đóng không gian dự án đòi quyết định cho từng tài liệu đang mở, lưu trữ hết và không xóa gì; chưa có chuyển lên Areas/Resources khi đóng và chưa mở lại không gian.
- **Chứng nhận công khai.** Một khóa `_store/` chỉ được route chứng nhận công khai phục vụ khi nó là phiên bản hiệu lực đã duyệt, quét sạch, của tài liệu `PUBLIC` và nằm trong `certificate_keys` của lô; gắn khóa `_store/` vào lô vẫn bị từ chối.
- **Phạm vi đọc của trợ lý và đổi giai đoạn.** Một hàm duy nhất (`inRagScope`) quyết định tài liệu nào trợ lý được đọc: chỉ Areas và Resources, tài liệu đang công bố, `ai_allowed` bật; `PUBLIC` cho mọi người, `INTERNAL` chỉ cho mô hình của HTX và chỉ quản lý hoặc cán bộ; mô hình ngoài chỉ nhận `PUBLIC` và chỉ khi `DXOS_EXTERNAL_LLM=true`; tài liệu chưa gắn nhãn (kể cả tệp phẳng), `CONFIDENTIAL` và `SECRET` không bao giờ vào. Giai đoạn A, B, C đổi từng bước và cần hai quản lý khác nhau: một người yêu cầu, người kia duyệt; bản ghi chỉ thêm giữ người yêu cầu, người duyệt, thời điểm và khác biệt (đo lại lúc duyệt). HTX chỉ có một quản lý thì ở lại giai đoạn A. Công cụ Telegram `documents` đọc danh mục khi cờ bật; PDF của tài liệu quản lý chưa được trợ lý đọc (chỉ `.md` và `.txt`), vì tệp chữ trích ra sẽ phải ghi vào kho bất biến.
- **`para seed` qua hai quản lý (PO mục 13, phán quyết Tech Lead 2026-12-04, chờ Product Owner xem lại).** Sau khi chép tệp phẳng như trước, `./dxos para seed <HTX>` chạy `python3 -I platform/cli/dxos_cli/para_publish.py` (chỉ thư viện chuẩn, chạy được trên Python 3.9; `--dry-run` chỉ in một dòng nói bước này sẽ chạy). Cờ tắt khi và chỉ khi `GET /api/documents/catalog` trả 404 (không đọc tệp môi trường); khi đó chỉ có đúng yêu cầu thăm dò đó. Câu trả lời khác danh sách (200 không phải danh sách, 401, 403, 5xx, lỗi mạng, chuyển hướng) là lỗi, thoát 1. Cookie không bao giờ được in và không đi theo chuyển hướng sang nơi khác; lỗi chỉ in route và mã trạng thái (kèm mã lỗi khi là 409). Cờ bật, mỗi mẫu đi qua các route có sẵn và đúng luật của một người: khóa tệp phẳng lấy từ `GET /api/documents?path=<thư mục>` (khóa thật là `<thư mục><uuid>-tên`; hai tệp trùng tên là từ chối, không đoán); phiên thứ nhất (`DXOS_WEB_COOKIE`) gọi `adopt` rồi `submit`; phiên thứ hai (`DXOS_WEB_COOKIE_2`, một quản lý khác) gọi `review` APPROVED rồi `publish`. Mẫu thuộc khu Archives bị bỏ qua hoàn toàn (không nhận, không gửi duyệt; mỗi mẫu một dòng "bỏ qua: mẫu thuộc khu Lưu trữ, không công bố"; không tính là đã công bố hay đang chờ, không đổi mã thoát), vì `adoptDocument` tạo tài liệu Archives ở trạng thái `ARCHIVED` và `publish` trả 409 `DOCUMENT_ARCHIVED`. Không có tác nhân hệ thống, không đổi `document_publication_actor_guard`, `publishProblem` hay route nào. Sau `adopt` seed đọc `GET /api/documents/{id}/history` và chỉ gửi duyệt khi mã băm do máy chủ tính trên bản sao bằng mã băm của mẫu trong `seed-template-manifest.json` (nhãn thắng khớp mẫu ở `adopt`, nên một tệp bị sửa nhưng gắn nhãn `INTERNAL` vẫn bị chặn ở đây); mức của tài liệu tìm thấy khi chạy lại được kiểm sau các nhánh đã công bố, đã thu hồi và có phiên bản khác hiệu lực, ngay trước các nhánh DRAFT, SUBMITTED, APPROVED, nên mọi POST đều có chốt: khác `INTERNAL` thì từ chối, thoát 1, không gửi gì; còn tài liệu đã công bố mà quản lý đổi mức sau đó thì được bỏ qua với một dòng "mức đã đổi thành <mức> sau khi công bố; seed không làm gì", không đổi mã thoát. Mức được đọc lại ngay trước `review` và trước `publish`. Tên tài liệu trong danh mục so với tên đã qua bộ lọc của route tải lên (ký tự ngoài `[a-zA-Z0-9.-_]` thành `_`); một thử nghiệm bắt buộc mọi tên mẫu đã an toàn và không bắt đầu như uuid. Chờ, thoát 0: không có phiên thứ hai, hoặc HTX chỉ một quản lý, hoặc hai phiên là cùng một người (403 `SELF_APPROVAL_FORBIDDEN`, thử một lần) thì mẫu dừng ở `SUBMITTED` và lệnh in số mẫu chờ quản lý thứ hai; dxos-scanner chưa quét sạch (409 `SCAN_NOT_CLEAN` ở `submit` hoặc `publish`) thì in số mẫu chờ quét, chạy lại sau. Hai loại chờ được in riêng. Từ chối, thoát 1, không gửi gì thêm cho mẫu đó: mẫu không khớp manifest, tệp phẳng thiếu hoặc trùng tên, mã băm bản sao khác mẫu, tệp phẳng đã nhận vào tài liệu có nội dung khác, mức không phải `INTERNAL`, bản đã bị từ chối, mọi 409 khác ở `submit` (`OBJECT_CHANGED`, `HASH_MISMATCH`, `NOT_DRAFT`, `UPLOAD_NOT_COMPLETED`), mọi mã 403 khác `SELF_APPROVAL_FORBIDDEN` (ví dụ phiên thứ hai không phải quản lý), lỗi mạng. Một bản sao bị từ chối vì mã băm (tệp phẳng đã bị sửa) vẫn còn là tài liệu `DRAFT` trong kho, do quản lý có phiên chạy seed (`DXOS_WEB_COOKIE`) làm tác giả: dòng từ chối nêu id tài liệu và các lần chạy sau nói đó là bản sao bị từ chối của lần trước (còn DRAFT hoặc đã bị từ chối), không phải bản mẫu. Kể cả khi bản sao đã bị duyệt `REJECTED`, seed vẫn từ chối mẫu đó ở mọi lần chạy (khóa phẳng vẫn ở trạng thái đã nhận, thoát 1), nên từ chối nó không xóa lỗi. Hiện không có route nào xóa hay lưu trữ riêng một tài liệu; việc có thể làm là người soạn gửi duyệt rồi một quản lý khác duyệt `REJECTED` kèm lý do (bản bị từ chối là cuối, không công bố được), tài liệu vẫn hiện cho quản lý trong danh mục. Chạy lại không tạo thêm gì, tiếp tục từ trạng thái hiện có (tìm mẫu bằng ngăn, tên và sha256 của một phiên bản trong lịch sử); tài liệu đã thu hồi hoặc lưu trữ (trạng thái khác `ACTIVE`, hoặc có công bố mà không còn bản hiệu lực) bị bỏ qua và báo "đã thu hồi, không công bố lại", không bao giờ công bố lại. Quy tắc chính sách tải lên (`409 UPLOAD_WINDOW_OPEN`) không áp cho bản đã nhận (`adopted_from_key` có giá trị, xem `changePublication`), nên seed không chờ.
  - Không có cột hay quy ước tên đánh dấu "tổng hợp": một tài liệu seed nhận ra bằng quy tắc sẵn có, tức phiên bản có `adopted_from_key` là đường dẫn mẫu và sha256 là của một mẫu đã biết (cái mà `SEED_TEMPLATE_LEVEL` kiểm). Bộ sinh `dxos_cli.para_seed` giữ nguyên; thử nghiệm mới khẳng định gói của nó và mọi tệp trong `docs/templates/para-tea-cooperative` không có số điện thoại, số căn cước hay dãy số giống tài khoản ngân hàng.
- **Chỉ cán bộ và quản lý.** Kế toán và nông dân nhận 403 ở mọi route mới (PO mục 13): tài liệu `INTERNAL` chưa mở cho họ trước pilot.
- **Vòng 1 sửa lỗi (WP07-02).**
  - Mọi đường đọc (URL phiên bản, route chứng nhận công khai, trợ lý, công cụ Telegram) từ chối khi etag của đối tượng hiện tại khác `version.etag`, vì chính sách tải lên còn dùng được 900 giây sau khi công bố. Web trả 409 `VERSION_BYTES_CHANGED`, route công khai trả 403, trợ lý bỏ qua tài liệu; mỗi lần ghi một cảnh báo chỉ có id tài liệu và số phiên bản.
  - Mức của tệp phẳng đã nhận là mức nghiêm hơn giữa nhãn của chính nó và mức của tài liệu đã nhận (`effectiveFlatLevel`), ở `signableDocumentKeys` và ở trợ lý.
  - Hạ mức bị từ chối (403 `SELF_APPROVAL_FORBIDDEN`) khi người thực hiện là tác giả của bất kỳ phiên bản nào của tài liệu; quản lý khác hạ được kèm lý do; nâng mức vẫn mở.
  - Công bố từ chối tài liệu `SECRET` ngay trong giao dịch. Tạo tài liệu khóa không gian `ACTIVE` bằng `FOR SHARE`; không gian đã đóng trả cùng lỗi `SPACE_CLOSED`.
  - Nhận tệp phẳng mà người gọi không đọc được trả 404 như khóa không tồn tại. Danh mục và công cụ Telegram chỉ liệt kê tài liệu `ACTIVE` cho cán bộ.
  - Khi cờ bật, trợ lý không bao giờ đọc thư mục hệ thống (Journal, Telegram...); khi cờ tắt không đổi.
  - Cơ sở dữ liệu: `reviewed_by_id` bắt buộc khi `APPROVED` hoặc `REJECTED`; `review_state` chỉ đi `DRAFT→SUBMITTED→APPROVED|REJECTED`; `reviewed_by_id`, `adopted_from_key`, `etag` chỉ ghi một lần; người của dòng `PUBLISH` không được là người soạn phiên bản; ba bảng chỉ thêm chặn thêm `TRUNCATE`; `document_rag_phase_changes` trỏ tới yêu cầu qua `(request_id, htx_profile_id)`, không trỏ được sang HTX khác.
  - Trigger dòng của kiểm toán ghi tiêu đề, tên tệp và khóa lưu trữ của tài liệu; chỉ sự kiện `document.classification.changed` là không có tên tệp.
  - Đo khác biệt khi duyệt đổi giai đoạn chạy trong giao dịch sau khóa HTX; công bố không lấy khóa đó nên còn một khe đua nhỏ giữa công bố và duyệt. `UNLABELLED_WOULD_ENTER` nghĩa là một tài liệu sắp vào phạm vi đọc không còn `PUBLIC` hoặc `INTERNAL` khi đọc lại lúc duyệt (xem vòng 2).
  - Giai đoạn A đọc như trước và ghi nhật ký số liệu của giai đoạn B (cỡ hai tập, số vào, số ra). Giai đoạn B và C chỉ đọc danh mục (đúng thiết kế 4.6, quyết định của Product Owner 2026-12-04): tài liệu quản lý `ACTIVE` có phiên bản hiệu lực, mức được phép, `ai_allowed`; tệp phẳng, kể cả tệp gắn nhãn chưa được nhận, không bao giờ được đọc ở B và C, và chỉ vào bằng cách nhận, duyệt, công bố. Giai đoạn A giữ nguyên cách đọc cũ (tệp phẳng có nhãn `PUBLIC` hoặc `INTERNAL`, tệp chưa nhãn không vào). Khi cờ tắt, không gì đổi; đường đọc của mô hình nội bộ với cả hai cờ tắt (tệp chưa nhãn) là câu hỏi còn mở cho Product Owner.
- **Giới hạn đã biết (WP07-02).**
  - Vòng 2: không công bố khi chính sách tải lên còn hiệu lực. Công bố bị từ chối 409 `UPLOAD_WINDOW_OPEN` (kèm `opens_at`) cho tới khi `created_at + 900 giây + 60 giây` đã qua (`created_at` do ứng dụng ghi khi tạo phiên bản, cùng đồng hồ với chính sách tải lên và với lần kiểm này, không lấy từ mặc định của cơ sở dữ liệu; 60 giây bù lệch giữa hai máy web; `opens_at` đã gồm phần bù); phiên bản do nhận tệp phẳng (`adopted_from_key`) không có chính sách tải lên nên được miễn; gửi duyệt và duyệt không bị chặn. Kiểm etag lúc đọc vẫn là hàng rào thứ hai. URL đọc sống 900 giây sau khi ký (3600 giây ở route công khai), nên một URL đã ký trước khi bị thay vẫn dùng được tới hết hạn.
  - Khi cờ vòng đời bật và `DXOS_DOC_CLASSIFICATION` tắt (mặc định cả hai), quy tắc nghiêm hơn vẫn áp cho khóa phẳng đã nhận (cán bộ không ký được bản gốc phẳng của tài liệu `SECRET`); khóa chưa nhận giữ hành vi cũ. Khi `DXOS_DOC_CLASSIFICATION` tắt không có nhãn nào được đọc, nên khóa đã nhận lấy mức của tài liệu một mình (khóa cũ của lô vẫn phục vụ ở route công khai khi tài liệu `PUBLIC`); khi bật, vẫn là mức nghiêm hơn của nhãn và tài liệu. Chỉ khi cả hai cờ tắt mới không đọc cơ sở dữ liệu.
  - Nhận tệp phẳng: đọc kho, nhãn và mức đã nhận theo cùng ba bước cho khóa không có, khóa không đọc được và khóa đã nhận vào tài liệu mà người gọi không đọc được (cùng 404); khóa đã nhận mà người gọi đọc được trả 409 `ALREADY_ADOPTED` trước khi sao chép gì.
  - Đổi giai đoạn: bước thêm tài liệu quản lý vào phạm vi (chỉ A sang B; C sang B không đổi gì) đọc lại trong giao dịch duyệt mức của mọi tài liệu sẽ vào, kể cả tài liệu yêu cầu đã nêu, và từ chối `UNLABELLED_WOULD_ENTER` nếu có cái không còn `PUBLIC` hoặc `INTERNAL`; các bước khác (B sang A là quay về cách đọc cũ, B sang C, C sang B) không bao giờ bị chặn. Tệp phẳng mà giai đoạn A đọc được đếm từ cùng lần đọc trong giao dịch (nhãn `PUBLIC` hoặc `INTERNAL` sau mức nghiêm hơn của tài liệu đã nhận; cận trên vì không xét thư mục `.ai-ignore`, nhãn của tệp đã xóa hoặc đã chuyển vẫn còn, giai đoạn A chỉ đọc `.pdf`, `.md`, `.txt` tới độ sâu 4 và tối đa 30 tệp, và số đếm tính cho quản lý với mô hình của HTX nên với mô hình ngoài giai đoạn A chỉ đọc `PUBLIC`) và hiện là số ra ở bước A sang B, số vào ở bước B sang A; yêu cầu chỉ lưu số đếm nên không có danh sách khóa cũ để so. Một phiên bản bị cách ly hoặc chưa quét sạch không được tính là vào (kết quả quét đọc lại cho từng tài liệu trong phạm vi; một lần tra cứu lỗi làm phép đo lỗi: giao dịch lùi lại, yêu cầu vẫn chờ, route trả 500, không ghi gì). Việc đọc danh mục chạy bằng chính kết nối của giao dịch duyệt (hết hạn 15 giây), còn kết quả quét được đọc từ kho và từ kết nối chung trong lúc khóa HTX còn giữ, mỗi lần tám tài liệu. Đây là đường tắt đã biết: một HTX có rất nhiều tài liệu đã công bố có thể làm phép duyệt hết hạn (chưa áp dụng gì nửa chừng, yêu cầu vẫn chờ) và cần một lần đọc gộp hoặc bộ nhớ đệm.
  - Công bố, đổi mức và đóng không gian lấy khóa chung (`FOR SHARE`) trên dòng HTX trước dòng tài liệu hay không gian; duyệt giai đoạn lấy khóa `FOR NO KEY UPDATE` trên cùng dòng. Hai bên chờ nhau nên khác biệt đo lúc duyệt không lệch với thay đổi đang chạy; thứ tự khóa luôn HTX, rồi không gian, rồi tài liệu, nên không có vòng chờ.
  - Danh mục hiện tài liệu `ACTIVE` và `WITHDRAWN` cho cán bộ, không bao giờ `ARCHIVED`, để cán bộ vẫn tìm được tài liệu đã rút mà thêm phiên bản; đọc phiên bản hiệu lực vẫn chỉ khi tài liệu `ACTIVE`.
  - Bản nháp có đối tượng đổi sau khi hoàn tất không nộp được và không bỏ được.
  - Tệp Archives đã nhận vẫn là tài liệu `ARCHIVED` với một bản nháp.
  - `DISCARD_REQUEST` không có lý do riêng cho từng tài liệu.
  - Thư mục người dùng tên `_store` ở bất kỳ đâu dưới HTX biến mất khi cờ bật.
  - Chưa gì gắn được khóa `_store/` vào lô, nên ngoại lệ chứng nhận công khai chưa có nơi gọi.
  - Tệp đã nhận do người nhận làm tác giả, nên người từng tải tệp phẳng lên có thể duyệt nó.

### 3.14 Số đo xưởng sao sấy (v1.25.0)

- Chủ đề MQTT `htx/<HTX>/batch/<batch_code>/<sensor>`; tài khoản thiết bị chỉ được ghi dưới HTX của mình (cùng ACL với chủ đề `plot`).
- Từ 1.27.0 bộ nhận nghe `htx/+/+/+/+` và ACL cho thiết bị ghi `htx/%u/+/+/+`: cùng quy ước `htx/<htx_code>/<asset_kind>/<asset_code>/<sensor>` cho loại do plugin khai (`telemetry.asset_types`, xem `docs/miniapps.md`); thiết bị của HTX này vẫn không ghi được topic của HTX khác.
- Cảm biến và khoảng hợp lệ: `roast_temp` 0 đến 400 °C, `dry_temp` 0 đến 200 °C, `dry_humidity` 0 đến 100 %. Mã mẻ phải thuộc đúng HTX, nếu không bị ghi vào `telemetry.ingest_rejects` lý do `unknown_batch`.
- Huy hiệu "Mẻ sao đạt chuẩn nhiệt" trên `/q`: đỉnh nhiệt chảo 240 đến 310 °C, giữ trong dải 240 đến 300 °C ít nhất 2 phút, và không bị đánh dấu `synthetic_flatline` (5 số đo trở lên của một cảm biến nhiệt mà không đổi giá trị). Không có số đo thì không hiện gì.
- Nhận số đo chỉ tra view `telemetry.registered_assets (tenant_code, asset_kind, asset_code)`, `asset_kind` là `plot` hoặc `batch` (đoạn của chủ đề). View là bảng `telemetry.assets` (nơi một miền khác, hoặc bản triển khai không giao diện, đăng ký tài sản bằng một lệnh INSERT) hợp với thửa đất (`parcels`) và mẻ (`processing_batches`) của ứng dụng chè. Lý do từ chối `unknown_parcel` và `unknown_batch` giữ nguyên. `make up-headless` dựng Tầng 1 không có `web`.
- GTIN in trên tem không được lưu; `/01/{gtin}/10/{lot}` chỉ kiểm tra độ dài và số kiểm tra.

---

## 5. Code Quality Rules

### 5.1 TypeScript Strictness
```json
{
  "strict": true,
  "noImplicitAny": true,
  "strictNullChecks": true,
  "noUnusedLocals": true,
  "noUnusedParameters": true
}
```
**Rule:** `// @ts-ignore` và `any` type đều bị cấm trừ khi có comment giải thích.

### 5.1b CSS Rules
```
- Dùng Tailwind CSS v4 là primary styling method
- Design tokens khai báo trong src/styles/globals.css (CSS Custom Properties)
- Không inline styles (không dùng style={{}})
- CSS Modules (.module.css) được phép cho animation phức tạp hoặc override đặc biệt
- Không hardcode màu sắc — dùng var(--primary), var(--border), v.v.
- Tham khảo DESIGN.md tại gốc repo cho component patterns chuẩn
```

### 5.2 Naming Conventions
```
Code files:       kebab-case.ts              (bulletin-service.ts)
Interfaces:       PascalCase                 (BulletinRepository — không dùng IPrefix)
Types:            PascalCase                 (JournalEntryStatus)
Enums:            PascalCase + UPPER value   (enum LotStatus { DRAFT = 'draft' })
Constants:        SCREAMING_SNAKE_CASE       (MAX_WITHDRAWAL_DAYS)
DB columns:       snake_case                 (safe_harvest_date)
API routes:       kebab-case                 (/api/journal-entries)
Env vars:         SCREAMING_SNAKE_CASE       (OLLAMA_MODEL)
Root OSS docs:    UPPER_SNAKE_CASE.md        (README.md, DESIGN.md, CHANGELOG.md)
Docs in docs/:    kebab-case.md / README.md  (business-analysis.md, product-roadmap.md)
ADR files:        NNNN-kebab-case.md         (0005-multi-tenant-tea-value-chain-dxos.md)
Specs & Plans:    YYYY-MM-DD-kebab-case.md   (2026-11-23-agentic-layer-design.md)
Daily timelines:  YYYY-MM-DD.md              (docs/timelines/2026-11-28.md)
Template dirs:    English kebab-case         (docs/templates/para-tea-cooperative/)
```

### 5.3 Comment Rules
```
- Không comment những gì code đã nói rõ
- Comment khi: business rule phức tạp, workaround, hoặc non-obvious decision
- Vietnamese OK cho business comments; English cho technical comments
- TODO format: // TODO(issue-N): description
- NEVER leave console.log in committed code
```

### 5.4 Import Order
```typescript
// 1. Node.js built-ins
import { readFile } from 'fs/promises'

// 2. External packages
import { NextResponse } from 'next/server'
import { z } from 'zod'

// 3. Internal — absolute (@/)
import { prisma } from '@/infrastructure/db/prisma.client'

// 4. Internal — relative
import { LotCodeFactory } from './lot-code.vo'
```

### 5.5 Error Handling Pattern
```typescript
// ✅ Correct
export async function POST(req: Request) {
  try {
    const body = CreateLotSchema.parse(await req.json())
    const result = await useCase.execute(body)
    return NextResponse.json({ data: result }, { status: 201 })
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: { code: 'VALIDATION_ERROR', message: error.message } },
        { status: 400 }
      )
    }
    if (error instanceof WithdrawalNotPassedError) {
      return NextResponse.json(
        { error: { code: 'DOMAIN_ERROR', message: error.message } },
        { status: 422 }
      )
    }
    console.error('[POST /api/lots]', error)
    return NextResponse.json(
      { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } },
      { status: 500 }
    )
  }
}
```

---

## 6. n8n Workflow Rules

```
- Mỗi workflow PHẢI có Error Trigger node
- Credentials KHÔNG được hardcode trong workflow JSON
- Workflow JSON PHẢI được export và commit sau mỗi thay đổi
- Market data INSERT PHẢI dùng UPSERT (ON CONFLICT DO UPDATE)
- Ollama URL trong n8n: http://ollama:11434 (không đổi)
- Bulletin synthesis: set is_latest = false trên record cũ TRƯỚC khi INSERT mới
- Mỗi workflow có timeout: 5 phút max
- Không chạy weather sync khi có < 1 parcel trong DB
```

---

## 7. Git Rules

```
- KHÔNG push trực tiếp lên main
- KHÔNG merge PR của chính mình
- KHÔNG commit .env files (chỉ .env.example)
- KHÔNG commit node_modules/, .next/, __pycache__/, ai-models/
- Mỗi commit PHẢI theo Conventional Commits format
- PR title PHẢI theo format: feat(scope): description
- Branch name PHẢI theo format: feat/N-slug hoặc fix/N-slug
- Squash & Merge khi merge vào main
```

---

## 8. Deferred Rules (áp dụng sau 30/8)

| Rule | Khi nào áp dụng |
|------|----------------|
| Rate limiting enforcement (middleware) | Khi deploy staging/production |
| Notification cleanup job (90 days) | Sau 10/9 |
| MinIO bucket lifecycle policy | Khi data > 1GB |
| Keycloak session timeout configuration | Trước final production |
| robots.txt + sitemap.xml | Trước go-live |
| HTTPS / SSL termination | Trước public deployment |

### Chỉ số H-P-D-I trên bảng điều hành (v1.25)

- Thẻ "Mức trưởng thành H-P-D-I" nằm dưới sáu khối của bảng, chỉ cho `manager`, mang nhãn "Chỉ số tự đánh giá, tính từ dữ liệu của HTX" (không phải thang chính thức).
- Dưới 5 bản ghi (nhật ký cộng phiếu cân) thẻ báo "Chưa đủ dữ liệu để tính", không tính điểm.
- Điểm mỗi không gian là trung bình các chỉ số con có dữ liệu, mỗi chỉ số con hiện số liệu nguồn: H = hộ có tài khoản; P = mẻ sao xong trong khoảng chuẩn (30 ngày) và nhật ký đã được cán bộ xem; D = phiếu cân hợp lệ gắn lứa và phiếu không bị huỷ (30 ngày); I = tỉ lệ khớp quyết định của người với AI (30 ngày, cần ít nhất 10 quyết định).
- **Cơ cấu H-P-D-I (radar).** Dưới điểm từng không gian, thẻ vẽ radar SVG bốn trục H, P, D, I và liệt kê số liệu nguồn của từng phần; bốn phần cộng lại đúng 100%. Giữ nguyên điểm 0-100 ở trên, radar là phần bổ sung. Cửa sổ là 30 ngày lịch giờ Việt Nam kết thúc hôm nay.
  - P = 30 × (phiếu cân trong cửa sổ trên nương không còn lần phun nào đang trong thời gian cách ly lúc cân ÷ mọi phiếu cân trong cửa sổ, kể cả phiếu đã huỷ). Lần cân bị chặn `PARCEL_IN_WITHDRAWAL` không tạo phiếu và không ghi audit nên không có trong mẫu số; vì khoá cách ly là tuyệt đối nên tỉ lệ này chỉ dưới 100% khi dữ liệu cũ hoặc nhật ký phun được sửa sau khi cân.
  - D = 30 × (thửa có ít nhất một số đo trong `telemetry.sensor_readings` trong 24 giờ qua ÷ thửa của HTX từng có số đo). Chưa thửa nào có cảm biến thì D = 0 và thẻ ghi rõ lý do.
  - I = 30 × (đề xuất trong `platform.agent_proposals` do người quyết định trong cửa sổ (`decided_at`) mà không bị từ chối ÷ mọi đề xuất do người quyết định). Quyết định kênh `autopilot` và các đề xuất hết hạn hoặc cũ không tính. Chưa có quyết định nào thì I = 0.
  - H = 100 − (P + D + I), nên không bao giờ dưới 10. Mỗi phần làm tròn một chữ số thập phân; H lấy phần còn lại để tổng đúng 100.
  - Bảng hoặc dữ liệu nguồn chưa có thì phần đó tính 0 và thẻ vẫn hiện. Dưới 5 bản ghi thì áp dụng trạng thái "Chưa đủ dữ liệu để tính", không vẽ radar.

### 3.41 Lịch việc của tôi theo ngày (WP06-02, cờ `DXOS_QUICK_NOTES`)

Khi cờ `DXOS_QUICK_NOTES` bật, trang Lịch của trưởng HTX và cán bộ hiện thêm mục "Việc của tôi theo ngày" dưới lịch thu hoạch. Mục này chỉ hiện việc của chính người đang đăng nhập và chưa xong (`GET /api/staff-tasks?scope=mine`), nhóm theo ngày đến hạn theo múi giờ Asia/Ho_Chi_Minh (Quá hạn, Hôm nay, Ngày mai, rồi từng ngày sau). Mục này không có giờ, thời lượng hay kéo thả; việc không có thửa riêng, nhưng việc lấy từ phiếu lá tươi (`subject_kind` là `fresh_leaf_ticket`) trỏ tới phiếu có thửa và chu kỳ, và mục này không hiện hay kiểm tra điều đó; không kiểm tra xung đột lịch hay ngày cách ly; mức ưu tiên hiện đúng bốn chữ của form ghi chú khi việc có ghi; không xuất hay đồng bộ ra lịch bên ngoài (.ics, Google, Outlook); không lưu gì trong trình duyệt; kế toán không có trang lịch; trang lịch của nông hộ không đổi. Danh sách tối đa 200 việc, nên có thể thiếu khi nhiều hơn. Trang việc vẫn tính "quá hạn" theo ngày của trình duyệt, nên hai nơi có thể khác nhau quanh nửa đêm.
