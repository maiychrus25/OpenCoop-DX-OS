<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# WP20-01 — Phân loại & Kiểm kê Deterministic / ML / LLM, Provenance & Cổng Abstain (`PF-48`, `PF-49`)

- **Ngày lập:** 2026-12-04
- **Nhánh baseline kiểm tra:** `feat/w5-spec-ai-waves` (commit `12443e738` trên `integrate/wave4`)
- **Phạm vi PF / QA:** `PF-48`, `PF-49` (`QA-PF-48`, `QA-PF-49`)
- **Căn cứ bắt buộc:** [WP19-01.md](../wave0/WP19-01.md), [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md) (Nguyên tắc 6, 7, 9; Mục 12, 14, 15), [MODEL_CARD.md](../../../ai-models/tea/MODEL_CARD.md), [ATTRIBUTION.md](../../../ai-models/ATTRIBUTION.md)

---

## 1. Nguyên tắc phân tầng tính toán (Deterministic-First Governance)

Mọi năng lực phân tích/AI trong OpenTea DX-OS phải tách rạch ròi thành 3 tầng, tuyệt đối **không để LLM tự tính toán con số, quyết định tiền/an toàn thực phẩm, hoặc suy đoán khi thiếu bằng chứng**:

1. **Deterministic (Tất định):** Toán học thuần, rule engine, kiểm tra bất biến DB/domain. Cùng đầu vào phải cho cùng đầu ra 100% tái lập (`BigInt` / rational / SQL / hard rules), không phụ thuộc LLM hay xác suất.
2. **ML (Machine Learning cổ điển / Computer Vision):** Mô hình học có giám sát (TF/Keras) chạy cục bộ trong `apps/disease-api`, chỉ trả nhãn + độ tin cậy (`confidence`) kèm `uncertain` threshold; **bắt buộc có cán bộ xác nhận (`needs_officer_review`)** và **cấm tuyệt đối** trả khuyến nghị thuốc/điều trị (`AI Invariant`).
3. **LLM (Generative / Extraction / Summarization):** Chỉ dùng cho diễn đạt ngôn ngữ tự nhiên, tóm tắt, chọn tool/action từ danh sách cho trước hoặc trả lời có grounding/placeholder; **mặc định chạy Ollama nội bộ** (`DXOS_EXTERNAL_LLM` tắt mặc định trong pilot theo [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md) & [base.py:20](../../../platform/agent/dxos_agent/providers/base.py#L20)).

---

## 2. Kiểm kê thực tế toàn bộ năng lực phân tích & AI trong codebase (`12443e738`)

### 2.1 Tầng 1 — Deterministic (Tính toán & kiểm tra tất định)

| Thành phần / Tính năng | Vị trí mã nguồn đã xác minh | Cơ chế tất định & Bất biến | Trạng thái `DataProvenance` / Abstain |
|---|---|---|---|
| **HPDI-Formula & HPDI-Mini (`hpdi-formula@1.0.0`, `hpdi-mini@1.0.0`)** | [hpdi-mini.ts:6-91,388-448](../../../apps/web/src/domain/hpdi/hpdi-mini.ts#L6-L91) | Số hữu tỷ `BigInt` (`Rational`), làm tròn half-up 1 chữ số thập phân, giữ `H + P + D + I === 100.0`, `isOfficialScore: false`, nhãn `"Mức HPDI-Mini (tự đánh giá)"` | Quá `90` ngày (`HPDI_EVIDENCE_STALE_DAYS`) hoặc thiếu `recordedAt` -> `freshness: 'stale'|'missing'`, `dataStatus: 'insufficient_evidence'` (`computeHpdiMini`, `:422-425`) |
| **HPDI Maturity Proxy (Tea-only legacy proxy)** | [hpdi-maturity.ts:7,88-147](../../../apps/web/src/domain/hpdi/hpdi-maturity.ts#L7) | Đếm `journalTotal + ticketTotal`; dưới `MIN_OPERATING_RECORDS = 5` trả `ready: false, overall: null`; AI readiness đòi `aiSample >= 10` (`MIN_PROBATION_DECISIONS`) | Thiếu `< 5` bản ghi -> `overall: null`, `nextStepVi: "Chưa đủ dữ liệu để tính..."` (`:110-115`) |
| **Quyết toán & Sổ cái hộ dân (`settleHousehold`)** | [settlement.ts:22-29](../../../apps/web/src/domain/ledger/settlement.ts#L22-L29) | Số nguyên `bigint`: `net = leafVnd - advancesVnd + outstandingVnd`, `payableVnd >= 0`, `debtOutVnd >= 0` | Chỉ chạy trên phiếu `VALID` trong kỳ chốt; từ chối kỳ đã `CLOSED` ([WP24-01.md:26](../wave0/WP24-01.md#L26)) |
| **Kiểm tra thời gian cách ly thuốc BVTV (`weighingBlock` / PHI)** | [withdrawal-gate.ts:14-17](../../../apps/web/src/application/weighing/withdrawal-gate.ts#L14-L17) | `openParcelBlock(entries, endOfVnDay(day))` chặn cân búp tươi trên thửa đang trong thời gian cách ly | Không bỏ qua được; nếu thiếu ngày an toàn hợp lệ thì không mở cân |
| **Metric Registry & Read Model (Wave 4 Dev 2)** | [golden-fixture.json](../wave2/evidence/WP16-02/golden-fixture.json), [PR-breakdown.md:48](../wave4/PR-breakdown.md#L48) | Công thức chuẩn `unit`, `window`, `source`, `owner`, `methodVersion`, `dataStatus` (`shadow dual-run` trước PO duyệt) | Thiếu mẫu số/nguồn -> `insufficient_evidence`, không ghi đè Dashboard trước đối soát |
| **Agent Rule-Only (`A2 field-watch`, `A3 disease-watch`, `A4 harvest-ready`, `A6 digest`, `A8 staff-tasks`, `A13 cross-check`, `app:*`)** | [field_watch.py:1-5](../../../platform/agent/dxos_agent/agents/field_watch.py#L1-L5), [disease_watch.py:1-5](../../../platform/agent/dxos_agent/agents/disease_watch.py#L1-L5), [harvest_ready.py:1-5](../../../platform/agent/dxos_agent/agents/harvest_ready.py#L1-L5), [digest.py:1-5](../../../platform/agent/dxos_agent/agents/digest.py#L1-L5), [staff_tasks.py:1-5](../../../platform/agent/dxos_agent/agents/staff_tasks.py#L1-L5), [cross_check.py:1-5](../../../platform/agent/dxos_agent/agents/cross_check.py#L1-L5) | Luật ngưỡng cố định (`THRESHOLD_DEFAULTS` tại [settings.py:21-36](../../../platform/agent/dxos_agent/settings.py#L21-L36)), không gọi LLM; tính tỷ lệ, khoảng cách, PHI, công việc | Thiếu dữ liệu/không đạt điều kiện -> bỏ qua (`skipped` hoặc không sinh proposal) |
| **Policy & Autopilot Eligibility + Probation** | [evaluate-policy.ts:16-88](../../../apps/web/src/application/agent/policy/evaluate-policy.ts#L16-L88), [eligibility.ts:61-93](../../../apps/web/src/application/agent/autopilot/eligibility.ts#L61-L93), [autopilot.ts:61-70](../../../apps/web/src/domain/agent/autopilot.ts#L61-L70) | Kiểm tra `money`, `foodSafety` (`require_human`), `bounds`, `self_approval`, `onlyTightens`, probation `>= 10` mẫu & `>= 90%` trong 30 ngày | Không đủ mẫu (`sample < 10`) -> `probationPassed` trả `false` (chặn cứng autopilot) |
| **A10 Improvement Metrics (`computeMetrics`)** | [improvement-metrics.ts:13-42](../../../apps/web/src/application/agent/improvement/improvement-metrics.ts#L13-L42) | Tính `journal_missing_info_rate`, `median_wait_hours`, `reject_rate:*`, `missed_days:*` bằng số học thuần | Mẫu số `== 0` -> trả `null`, không thêm vào `values` (`:39`) |
| **Care Grounding Guard & Health Gate** | [guard.ts:73-160](../../../apps/web/src/application/care/guard.ts#L73-L160), [CareService.ts:62-67](../../../apps/web/src/application/care/CareService.ts#L62-L67) | Chặn từ khóa sức khỏe/thai kỳ/trẻ em/ATTP trước LLM; allowlist placeholder `{price:...}`, cấm tự viết số/tiền/URL/domain | Từ chối câu trả lời lệch -> handoff người thật (`CARE_HANDOFF_NOTE`) |
| **Cooperative Chatbot Number Guard (`sanitizeGroundedReply`)** | [grounding.ts:23-31](../../../apps/web/src/domain/chatbot/grounding.ts#L23-L31), [ChatbotUseCase.ts:266-287](../../../apps/web/src/application/chatbot/ChatbotUseCase.ts#L266-L287) | Loại bỏ câu chứa số không xuất hiện trong `snapshot.summaryTextVi` hoặc câu hỏi; mất hết câu thì rơi về `fallbackSummaryVi` tất định | Không có `snapshot` -> trả `"HTX chưa có số liệu để trả lời."` (`ChatbotUseCase.ts:268`) |
| **Technical Chatbot Passage Selector (BM25) & Classification Gate** | [passages.ts:50-81](../../../apps/web/src/application/chatbot/passages.ts#L50-L81), [document-classification.ts:8-10](../../../apps/web/src/domain/document/document-classification.ts#L8-L10), [ChatbotUseCase.ts:345-362](../../../apps/web/src/application/chatbot/ChatbotUseCase.ts#L345-L362) | BM25 trên token bỏ dấu; tôn trọng `.ai-ignore`, front-matter `ai: false`, và nhãn phân loại (`PUBLIC`/`INTERNAL` nội bộ, chỉ `PUBLIC` khi LLM ngoài) | **Chưa phân loại mặc định là `CONFIDENTIAL`** (`levelOf`, trừ `Certificates/`) -> bị loại khỏi RAG |
| **Tea Care Non-Pesticide Plan (`treatmentPlan`)** | [treatment-plan.ts:34-56](../../../apps/web/src/domain/disease/treatment-plan.ts#L34-L56) | Bảng regex tất định hướng dẫn chăm sóc thủ công, **tuyệt đối không kê thuốc/liều** (chỉ hiển thị `officerAdvice` do cán bộ nhập) | Nếu `not_tea_leaf` hoặc `healthy` -> trả hướng dẫn chụp lại / theo dõi |

### 2.2 Tầng 2 — ML (Computer Vision trong `apps/disease-api`)

| Model ID & File | Hiện diện trong repo (`wt-spec-ai-waves`) | Nguồn dữ liệu & License | Tham số / Ngưỡng | Cổng & Abstain |
|---|---|---|---|---|
| **General Crop Disease (`general`)**<br>`leaf_disease_model.keras` (46 lớp, `ai-models/class_names.txt`) | **CHƯA CÓ binary `.keras` trong git** ([ATTRIBUTION.md:94](../../../ai-models/ATTRIBUTION.md#L94): git-ignored, tải qua `download-model.ps1`; xác nhận `ls ai-models/` không có `.keras`) | Sourced từ `CuongKenn/ICTU-OpenAgri` (MIT, [ATTRIBUTION.md:5-23](../../../ai-models/ATTRIBUTION.md#L5-L23)); chưa có `registry.json`/hash pin riêng và **chưa có ngưỡng `uncertain`** cho nhánh `general` ([main.py:384-386](../../../apps/disease-api/app/main.py#L384-L386)) | `224x224` RGB (`_preprocess_image`), không có `model_version` (`null`, `:402`) | Trả `503` khi thiếu file; **GAP cần xử lý ở WP20-02:** bổ sung checksum pin hoặc đánh dấu `experimental/unverified` và ngưỡng `uncertain` thống nhất với `tea` |
| **Tea Leaf Disease (`tea`)**<br>`tea_leaf_model.keras` (8 lớp, `ai-models/tea_class_names.txt`, `tea_class_names_vi.json`, [registry.json](../../../ai-models/tea/registry.json)) | **CHƯA CÓ binary `.keras` trong git** (git-ignored; pin `sha256: 6c9f3a8f...` tại [registry.json:4](../../../ai-models/tea/registry.json#L4), `version: "tea-2026.11.0"`) | 3 bộ CC BY 4.0: `kimutai` (Kenya, 783 ảnh), `islam` (Bangladesh, 5.101 khung), `billah` (Bangladesh, 916 ảnh) — tổng 6.800 ảnh ([MODEL_CARD.md:21-47](../../../ai-models/tea/MODEL_CARD.md#L21-L47)); **0 ảnh thực địa VN** (`field_accuracy: null`) | MobileNetV2 (`2.268.232` params); test accuracy `0.8683` (1.025 ảnh); **LOSO cross-source chỉ `0.1212..0.3538`** ([MODEL_CARD.md:93-98](../../../ai-models/tea/MODEL_CARD.md#L93-L98)); ngưỡng `0.60` (`DEFAULT_TEA_CONFIDENCE_THRESHOLD`, [main.py:40](../../../apps/disease-api/app/main.py#L40)) | Sai SHA-256 -> `tea: false` không nạp model (`_check_tea_registry`, [main.py:157-175](../../../apps/disease-api/app/main.py#L157-L175)). `confidence < 0.60` -> `uncertain: true`, Web ghi `UNCERTAIN_DISEASE_NAME = 'Không xác định'` ([submit-diagnosis.usecase.ts:53](../../../apps/web/src/application/disease/submit-diagnosis.usecase.ts#L53)). **Mọi kết quả (kể cả `healthy`) đều gửi cán bộ xác nhận** (`:68-73`) |

> **Cảnh báo rủi ro đã xác minh ở [MODEL_CARD.md:118-129](../../../ai-models/tea/MODEL_CARD.md#L118-L129):** Phiên bản `tea-2026.11.0` chưa có lớp `not_tea_leaf` (ảnh nhiễu từng bị gán `healthy` với độ tin cậy `0.988`), chưa có lớp `blister_blight` (phồng lá chè) và `anthracnose` (thán thư), và độ chính xác cross-source thấp (`0.12–0.35`). Vì vậy **bắt buộc giữ `needs_officer_review` cho 100% ca chẩn đoán** cho tới khi đạt đủ ngưỡng ảnh thực địa.

### 2.3 Tầng 3 — LLM (Agent & Web Chatbot)

| Thành phần LLM | Vị trí mã nguồn | Vai trò chính xác của LLM | Hàng rào / Fallback tất định | Rủi ro & Gap (cho WP19-02 / WP20-02) |
|---|---|---|---|---|
| **A1 `journal-review`** | [journal_review.py:390-482](../../../platform/agent/dxos_agent/agents/journal_review.py#L390-L482) | Viết lời giải thích lý do từ chối sau khi **luật cứng tất định đã đánh giá** (`:183`) | Fallback về chuỗi lý do theo luật khi provider lỗi | `journal.approve` luôn `autonomy: never` (`foodSafety`) |
| **A5 `bulletin`** | [bulletin.py:96-138](../../../platform/agent/dxos_agent/agents/bulletin.py#L96-L138) | Viết văn bản bản tin thị trường từ dữ liệu giá/thị trường | Nếu provider lỗi -> không gọi ngoài; xuất bản phải qua manager | Cần benchmark chất lượng trích dẫn nguồn & số liệu đầu vào |
| **A7 `assistant`** | [assistant.py:131-225](../../../platform/agent/dxos_agent/agents/assistant.py#L131-L225) | Phân loại câu chat -> tên tool/action trong allowlist hoặc `unknown` | Tên ngoài danh sách -> `unknown`; bản nháp vẫn qua `evaluateProposalPolicy` RBAC | Dùng chung tên `AGENT_NAME = "assistant"` với `session_summarizer` ([WP19-01.md:89](../wave0/WP19-01.md#L89)) |
| **A9 `daily-campaign`** | [daily_campaign.py:155-165](../../../platform/agent/dxos_agent/agents/daily_campaign.py#L155-L165) | Chỉ viết tóm tắt 2 câu cho chiến dịch ngày | Luật đã chọn & sắp thứ tự item; lỗi LLM -> tóm tắt dự phòng từ goals | Không tạo proposal mới, chỉ gom proposal sẵn có |
| **A10 `improvement`** | [improvement.py:536-553](../../../platform/agent/dxos_agent/agents/improvement.py#L536-L553) | Chỉ diễn đạt `rationale_vi` cho đề xuất cải tiến | Luật tìm weak metrics; fallback câu tạo từ số của luật | `#208`: goal plugin `<app_id>.<key>` xử lý ở Wave 4 Dev 1 |
| **A11 `strategy`** | [strategy.py:112-163](../../../platform/agent/dxos_agent/agents/strategy.py#L112-L163) | Viết kế hoạch quý từ mục tiêu & nhu cầu khách (`<<DEMAND_JSON>>`) | Luật đặt target (`+5%` / `-10%`); fallback 1 ưu tiên/mục tiêu; `strategy.adopt` luôn `unlockable` | `#210` (thoát `<` trong fence) & `#209` (skip không khóa quý) xử lý Wave 4/5 |
| **A12 `app-builder`** | [app_builder.py:252-289](../../../platform/agent/dxos_agent/agents/app_builder.py#L252-L289) | Sinh spec mini-app mới khi store app không khớp | Store app có sẵn đề xuất không qua LLM; output sai schema bị bỏ | Rủi ro `high` (`miniapp.install`), `unlockable`, `DXOS_EXTERNAL_LLM` tắt mặc định |
| **A13 `customer_care`** | [customer_care.py:86-189](../../../platform/agent/dxos_agent/agents/customer_care.py#L86-L189) | Trả lời ngắn chỉ bằng chữ + placeholder (`{price:...}`, `{lot_link:...}`) | `guard.ts` + `CareService.ts` kiểm allowlist nghiêm ngặt, hết hạn 60s -> chuyển người | **Không có người duyệt từng câu**, hoàn toàn dựa vào `guard.ts` |
| **`session-summarizer`** | [session_summarizer.py:17,85-185](../../../platform/agent/dxos_agent/agents/session_summarizer.py#L17) | Tóm tắt cuộn hội thoại khách hàng (`<<TRANSCRIPT_JSON>>`) | Fallback provider; auto-purge raw chat > 90 ngày (`:207-210`) | Chia sẻ `AGENT_NAME = "assistant"` và chưa vá thoát `<` ở fence ([WP19-01.md:152](../wave0/WP19-01.md#L152)) |
| **Web `ChatbotUseCase` (`market`, `technical`, `cooperative`)** | [ChatbotUseCase.ts:25-54,117-362](../../../apps/web/src/application/chatbot/ChatbotUseCase.ts#L25-L54) | Trả lời hỏi đáp thị trường, kỹ thuật P.A.R.A (BM25), hoặc số liệu HTX | Mặc định Ollama `qwen2.5:0.5b` (`:88`); `cooperative` có `sanitizeGroundedReply`; `technical` lọc `.ai-ignore` + `CONFIDENTIAL` | `market` & `technical` hiện vẫn stream trực tiếp (`:190-213`), **chưa có post-filter chặn số liệu bịa hay ép abstain khi `ragContextStr === ''`**! |
| **Prompt tham khảo `export_strategy.md` & `n8n` `bulletin-synthesis`** | [export_strategy.md](../../../ai-models/prompts/export_strategy.md), [test_workflow_external_llm.py:3](../../../platform/tests/test_workflow_external_llm.py#L3) | Hướng dẫn prompt thuế/tỷ giá (1 dòng) & tổng hợp bản tin n8n | n8n bị khóa ngoài khi `DXOS_EXTERNAL_LLM !== 'true'` | `export_strategy.md` chỉ là ghi chú 1 dòng, **không được dùng** để tính thuế/tỷ giá thực |

---

## 3. Provenance Dữ liệu, Consent, Tách Train/Test & Cổng Phát hành ML

### 3.1 Provenance & Consent Dữ liệu Thực địa (Field Photos)
1. **Dữ liệu công khai hiện tại (`tea-2026.11.0`):** Gồm 3 tập CC BY 4.0 (`kimutai`, `islam`, `billah`) định danh bằng DOI và SHA-256 trong [datasets.json](../../../ai-models/tea/datasets.json), không chứa ảnh chụp tại Việt Nam.
2. **Luồng thu ảnh thực địa có đồng ý (`BuildDiseaseDatasetUseCase` + `fetch-field`):**
   - Nguồn dữ liệu chỉ lấy từ HTX đã opt-in (`findConsented`, [build-disease-dataset.usecase.ts:23-25](../../../apps/web/src/application/disease/build-disease-dataset.usecase.ts#L23-L25)) và đã được cán bộ kỹ thuật xác nhận nhãn (`confirmed_at`).
   - **Ẩn danh tuyệt đối trong manifest ([build-disease-dataset.usecase.ts:50-67](../../../apps/web/src/application/disease/build-disease-dataset.usecase.ts#L50-L67)):** Không trả tên, số điện thoại, tọa độ GPS hay `household_id` thật; dùng `household_key = sha256(htxCode:householdId).slice(0,16)`, URL ký hết hạn `900s` (`URL_TTL_SECONDS = 900`), và `strip_exif` xóa toàn bộ EXIF/GPS khi tải về ([train.py:108-114](../../../ai-models/tea/train.py#L108-L114)).
   - **Rào chắn tài liệu P.A.R.A (PO Nguyên tắc 6 & Mục 12):** Mọi tài liệu chưa phân loại mặc định là `CONFIDENTIAL` ([document-classification.ts:9](../../../apps/web/src/domain/document/document-classification.ts#L9)), tuyệt đối không đi vào RAG hay LLM ngoài; chỉ `PUBLIC` mới được phép qua Groq khi bật `DXOS_EXTERNAL_LLM=true` ([ChatbotUseCase.ts:354](../../../apps/web/src/application/chatbot/ChatbotUseCase.ts#L354)).

### 3.2 Quy tắc Tách Train / Validation / Test (Chống Rò rỉ Dữ liệu)
1. **Chống trùng lặp & rò rỉ nhóm ([MODEL_CARD.md:29-33](../../../ai-models/tea/MODEL_CARD.md#L29-L33)):** Bỏ ảnh trùng điểm ảnh, gom nhóm theo mã băm trung bình `8x8` và tên gốc Roboflow trước khi chia `70 / 15 / 15` (`SEED = 20261110`); không dùng bộ chia sẵn bị rò rỉ của Roboflow.
2. **Tách ảnh thực địa theo đơn vị HTX hoặc Hộ ([train.py:57-60,718-728](../../../ai-models/tea/train.py#L57-L60)):**
   - Yêu cầu tối thiểu `MIN_FIELD_IMAGES_PER_CLASS = 150` ảnh thực địa/lớp và `MIN_GROUPS_PER_CLASS = 3` (tối thiểu 3 nhóm để chia riêng train/val/test; thiếu -> thoát `BLOCKED`).
   - Từ 2 HTX trở lên: giữ nguyên **toàn bộ HTX** vào tập test thực địa (`field_split = "htx"`, `FIELD_TEST_SHARE = 0.20`). Khi mới có 1 HTX: tách theo `household_key` (`field_split = "household"`), gắn nhãn `field_split_label` và không bao giờ trộn ảnh của cùng hộ/HTX giữa train và test.

### 3.3 Cổng Phát hành Model ML (`evaluate` Gate) & Registry Pinning
Model chỉ được phép ghi ra `registry.json` và triển khai khi thỏa **đồng thời** các điều kiện trong [train.py:53-56,670-698,770-778](../../../ai-models/tea/train.py#L670-L698):
- `test_accuracy >= 0.80` (`ACCURACY_GATE`)
- `recall >= 0.70` (`RECALL_GATE`) cho mọi lớp mục tiêu có mặt (`TARGET_CLASSES`: `green_leafhopper`, `tea_thrips`, `red_spider_mite`, `blister_blight`, `helopeltis`)
- Nếu có ảnh thực địa (`has_field_data = true`): bắt buộc có holdout và `field_accuracy >= 0.75` (`FIELD_ACCURACY_GATE`)
- Tìm được ngưỡng tin cậy `threshold >= 0.60` (`THRESHOLD_FLOOR`) đạt `precision >= 0.90` (`THRESHOLD_PRECISION`) trên tập `val`
- **Kiểm tra hash lúc khởi động (`_check_tea_registry`, [main.py:157-175](../../../apps/disease-api/app/main.py#L157-L175)):** Sai SHA-256 hoặc thiếu file -> từ chối nạp model (`503` khi gọi `/predict?model=tea`, `/health` báo `models.tea = false`).
- **Mở rộng cho `general` model (`leaf_disease_model.keras`) ở `WP20-02`:** Bổ sung `general/registry.json` (pin SHA-256 + `version`) và ngưỡng `uncertain` tương tự `tea`; trong khi chưa có, đánh dấu `general` là **chưa đạt chuẩn release gate đầy đủ**.

---

## 4. Quy tắc Bắt buộc `Abstain` (Từ chối trả lời / Không chấm điểm khi thiếu dữ liệu hoặc chưa phân loại)

Mọi luồng AI/phân tích phải thực thi chế độ **Abstain-by-Default** theo bảng chuẩn sau:

| Tình huống thiếu bằng chứng / ngoài phạm vi | Hành vi `abstain` bắt buộc | Trạng thái / Nhãn trả về | Điểm kiểm thử (`QA-PF-48`, `QA-PF-49`) |
|---|---|---|---|
| **Tài liệu chưa gắn nhãn phân loại (`label === null/undefined`)** | Coi là `CONFIDENTIAL`, loại khỏi RAG và từ chối gửi LLM ngoài | Không trích xuất đoạn văn; nếu không còn nguồn hợp lệ -> `"Tài liệu kỹ thuật hiện tại không đề cập đến vấn đề này."` | Unit + integration test `ChatbotUseCase` (chưa phân loại = `CONFIDENTIAL`, không lọt prompt) |
| **Truy vấn RAG `technical` hoặc `market` không có ngữ cảnh (`ragContextStr === ''`)** | **Cấm LLM bịa từ pretraining weights** (sửa ở `WP20-02`): short-circuit trả thẳng thông báo abstention tất định, không gọi model | `reply`: `"Tôi không có dữ liệu cập nhật cho câu hỏi này."` / `"Tài liệu kỹ thuật hiện tại không đề cập đến vấn đề này."`; `sources: []` (bỏ fallback sai `'Dữ liệu hệ thống'` tại `ChatbotUseCase.ts:225`) | Test `technicalContext` rỗng & `market` rỗng -> 0 lần gọi LLM |
| **Chatbot `cooperative` thiếu `snapshot` hoặc LLM bịa số** | Dùng `sanitizeGroundedReply` hoặc rơi về tóm tắt tất định | `"HTX chưa có số liệu để trả lời."` khi null; chỉ giữ câu có số nằm trong snapshot | Đã có `chatbot-cooperative.test.ts`; giữ nguyên không hồi quy |
| **Ảnh bệnh lá có `confidence < threshold` hoặc model `503` / thiếu lớp (`blister_blight`, `not_tea_leaf`)** | Trả `uncertain: true`, **không đoán ép tên bệnh**, không khuyến nghị thuốc | `disease_name_vi: null`, web lưu `UNCERTAIN_DISEASE_NAME = 'Không xác định'`, thông báo cán bộ kiểm tra | Test `disease-api` ngưỡng `< 0.60` + test `SubmitDiagnosisUseCase` |
| **Câu hỏi sức khỏe / thai kỳ / trẻ em / ATTP ở `customer_care` hoặc output vượt allowlist** | Không gửi LLM (`isHealthQuestion`) hoặc hủy reply không hợp lệ | Trả `CARE_HANDOFF_NOTE` và chuyển phiên cho cán bộ (`handOffAutomatically`) | Đã có `care/guard` tests; mở rộng negative tests ở `WP19-03` |
| **Tính toán đơn vị, tiền tệ, tồn kho, tỷ lệ, HPDI, Vitality** | **Tuyệt đối không dùng LLM tính toán**; thiếu đầu vào -> `insufficient_evidence` / `no_data` | `dataStatus: 'insufficient_evidence'`, `score: null` | Kiểm tra trong `WP03-03`, `WP04-03`, `WP20-02` |

---

## 5. Bộ dữ liệu Đánh giá Chuẩn (Evaluation Set) & Phạm vi `WP20-02` (Wave 6)

Để `WP20-02` (Claude Dev 3 Wave 6) có căn cứ benchmark chính xác mà không tự bịa số:

1. **Evaluation Set cho `ChatbotUseCase` (RAG `technical` + `cooperative` + `market`):**
   - Tạo bộ fixture tổng hợp gồm tối thiểu `30` cặp câu hỏi/ngữ cảnh chia 4 nhóm: (i) câu có đáp án trong `Resources/`/`Areas/` gắn nhãn `PUBLIC`/`INTERNAL`; (ii) câu nhắm vào file `CONFIDENTIAL`/chưa gắn nhãn/`.ai-ignore`/`ai: false` (kỳ vọng: **0% rò rỉ, 100% abstain**); (iii) câu hỏi số liệu đơn vị/kg/VND (kỳ vọng: **100% khớp snapshot tất định**); (iv) câu ngoài phạm vi không có dữ liệu (kỳ vọng: **100% abstain**, không dùng `'Dữ liệu hệ thống'` giả).
2. **Evaluation Set cho `apps/disease-api`:**
   - Giữ tách biệt tập test công khai `1.025` ảnh ([registry.json:18](../../../ai-models/tea/registry.json#L18)) với tập ảnh ngoài miền/ảnh nhiễu (`not_tea_leaf` negative set) và tập ảnh thực địa có consent (khi `WP02-02`/`WP11-04` cung cấp, tách theo `htx_code`).
   - Báo cáo chất lượng/latency/cost theo 3 chỉ số: precision trên nhóm chấp nhận (`>= 0.90`), tỷ lệ abstain đúng trên ảnh nhiễu/không rõ (`uncertain = true`), và độ trễ p50/p95 trên CPU.
3. **Rào chặn triển khai:** Không deploy bất kỳ model ML hoặc nâng cấp prompt/pipeline nào chưa chạy qua evaluation set và cổng `gate_failures == []` (`WP20-02` `QA-PF-48`).
