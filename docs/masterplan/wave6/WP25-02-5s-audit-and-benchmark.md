<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->

<!-- REUSE-IgnoreStart -->

# WP25-02 — Kiểm toán 5S Số Dry-Run, Báo cáo Định kỳ & Benchmark Staging

- **Trạng thái:** Triển khai công cụ chỉ đọc (non-destructive dry-run) & trình đánh giá benchmark trên nhánh `feat/w6-light-5s-and-benchmark`.
- **Phạm vi PF:** `PF-73`, `PF-74`, `PF-75`.
- **Căn cứ:** [WP25-01.md](../wave0/WP25-01.md), [WP22-03-data-lifecycle-policy.md](../wave4/WP22-03-data-lifecycle-policy.md), [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md) (Nguyên tắc 8, 9 & Mục 16, 17).

---

## 1. Công cụ 5S Dry-Run Không Phá Hủy (`scripts/audit-5s-dryrun.py`)

### 1.1 Bảo đảm an toàn & Rào chắn Retention (PO Mục 17 & Nguyên tắc 9)

- **Chế độ duy nhất:** `readOnly = true`, `deletedItemsCount = 0` cứng trong mã nguồn; công cụ tuyệt đối không xóa tệp, không sửa git state, không chạy `DELETE`/`UPDATE` trên cơ sở dữ liệu.
- **Rào chắn Legal Hold:** Kiểm tra sự hiện diện của cổng `LegalHoldPort` (`apps/web/src/domain/governance/legal-hold.ts`) và cờ `DXOS_DATA_LIFECYCLE` mặc định tắt (`apps/web/src/lib/flags/data-lifecycle.ts`), luôn đặt `legalHoldGuardActive: true` ở chế độ dry-run.
- **Phân biệt nguồn dữ liệu:**
  - Khi chạy chỉ trên mã nguồn (không có `--snapshot-json`): `dataStatus = "insufficient_evidence"` cho các chỉ số runtime DB/object store; các kiểm tra tĩnh trên repo vẫn báo cáo trung thực.
  - Khi cung cấp `--snapshot-json` từ staging tổng hợp: `dataStatus = "synthetic"` (hoặc theo giá trị hợp lệ trong snapshot).

### 1.2 Năm trụ cột 5S được kiểm tra

| Trụ cột | Nội dung kiểm tra trên repo / snapshot |
|---|---|
| `sort` (Sàng lọc) | Tệp rác/sao lưu (`*.bak`, `*.old`, `*.orig`, `*.tmp`, `*-copy.*`, `*-v2.*`, `*-final.*`, `*~`, `*.swp`); số lượng hộ/đối tác trùng và bản ghi mồ côi từ snapshot (nếu có). |
| `set_in_order` (Sắp xếp) | Thứ tự timestamp 14 chữ số của migration trong `apps/web/prisma/migrations/`; cấu trúc 4 thư mục PARA (`1-projects`, `2-areas`, `3-resources`, `4-archives`) trong `docs/templates/para-tea-cooperative/`; khóa ngoài namespace từ snapshot (nếu có). |
| `shine` (Sạch sẽ) | Tỷ lệ tài liệu chưa phân loại (`unclassifiedDocsRatio`), tuổi backlog bản nháp (`draftBacklogMaxAgeDays`), kết quả `audit.verify_chain()` (`auditVerifyFirstBadId`), tệp nhiễm/lỗi quét, và `core.outbox_failures` từ snapshot (nếu có). |
| `standardize` (Săn sóc / Chuẩn hóa) | Tỷ lệ tuân thủ header `SPDX-License-Identifier: MIT` trên mã nguồn/tài liệu Wave 4+; kiểm kê feature flag mặc định tắt (`DXOS_DATA_LIFECYCLE`, `DXOS_MONEY_STEP_UP`, `DXOS_DOC_CLASSIFICATION`, `DXOS_EXTERNAL_LLM`, `DXOS_WORKSPACE_DEMO`, `DXOS_LABS`). |
| `sustain` (Sẵn sàng / Duy trì) | Rào chắn Legal Hold (`legalHoldGuardActive: true`), hiện diện kịch bản backup/restore, và lịch tái kiểm (`retestDueAt = auditedAt + retestDays`). |

### 1.3 Sổ kiểm toán định kỳ

Mỗi lần chạy xuất báo cáo JSON (`--output-json`) và Markdown (`--output-md`) kèm:
- `gitSha`: SHA commit hiện tại.
- `owner`: Vai trò/chủ sở hữu kiểm toán (mặc định `DevOps/Data`).
- `retestDueAt`: Hạn tái kiểm định kỳ theo ISO-8601 UTC.
- `evidenceSha256`: SHA-256 tất định (deterministic) trên toàn bộ cấu trúc phát hiện `pillars` + `gitSha` + `readOnly` + `deletedItemsCount` + `legalHoldGuardActive`.

---

## 2. Công cụ Benchmark Staging (`scripts/benchmark-staging.py`)

### 2.1 Phân loại mục tiêu (PO Nguyên tắc 8 & Mục 16)

Mọi kết quả đầu ra luôn gắn trường:
```json
"targetClassification": "pilot_reference_target_not_sla"
```
Các ngưỡng cấu hình (`--p95-threshold-ms`, `--error-rate-threshold`, `--outbox-lag-threshold-s`) là **mục tiêu tham chiếu diễn tập pilot**, không phải cam kết SLA sản phẩm.

### 2.2 Hai chế độ đo

1. **Từ trace tái lập (`--input-trace <json>`):**
   - Hỗ trợ 3 hồ sơ tenant chuẩn: `small_coop`, `medium_coop`, `multi_pack_coop` (tương ứng cấu hình L0/L1/L2 trong `WP25-01`).
   - Tính chính xác `p50Ms`, `p95Ms`, `p99Ms` (nearest-rank), `errorRate`, và `outboxLagSeconds` (lấy giá trị lớn nhất nếu là chuỗi mẫu).
   - So sánh với ngưỡng; trả `passed: true` (exit `0`) khi đạt hoặc `passed: false` (exit `1`) kèm danh sách `breaches` khi vượt ngưỡng.
2. **Đo HTTP chỉ đọc trực tiếp (`--base-url <url>`):**
   - Chỉ thực hiện HTTP `GET` qua `urllib.request` tới `/api/health` và `/api/ready`.
   - Không gửi `POST`/`PUT`/`DELETE`; phù hợp kiểm tra nhanh liveness/readiness trên staging cô lập dùng dữ liệu tổng hợp.

---

## 3. Kiểm thử & Phạm vi bằng chứng

- Bộ kiểm thử đơn vị & CLI: `platform/tests/test_5s_and_benchmark.py`
  - Lệnh chạy: `uv run --with pytest --with pyyaml --with jsonschema pytest platform/tests/test_5s_and_benchmark.py -v`
- **Lưu ý trung thực (PO Nguyên tắc 9):** Công cụ và kiểm thử trong gói này xác minh logic dry-run 5S và tính toán benchmark trên fixture tổng hợp/thư mục tạm và HTTP stub cục bộ; chưa chạy đo tải thực tế trên cụm Staging đa dịch vụ hoặc dữ liệu HTX thật (các hạng mục thực địa nằm trong [docs/masterplan/external-kits/README.md](../external-kits/README.md)).

<!-- REUSE-IgnoreEnd -->
