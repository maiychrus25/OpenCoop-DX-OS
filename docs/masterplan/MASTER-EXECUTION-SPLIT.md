<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# MASTER-EXECUTION-SPLIT — Sổ cái Thực thi Toàn phần (`83` Nhiệm vụ · `WP01`–`WP25` · `76` PF ID)

- **Ngày khóa sổ:** 2026-12-04
- **Nhánh tích hợp chuẩn hiện hành:** `integrate/wave4` @ `12443e738` (Core) & `integrate/wave4-ui` (`OpenCoop-UI-Workspace`)
- **Nguồn chân lý danh mục:** [backlog-import.csv](./v0.9/backlog-import.csv) (`83` hàng nhiệm vụ, bao phủ `PF-01`..`PF-76` = `76` PF ID)
- **Nguyên tắc đối soát số học:** Mọi **Task ID** trong `83` nhiệm vụ được gán đúng **1 chủ sở hữu chính (Primary Lane)** trong bảng tổng hợp để tổng cộng bằng **`83` tuyệt đối (không bỏ sót, không đếm lặp)**. Các phần giao thoa giữa đặc tả/nền tảng (`em`) và triển khai DB/UI (`Claude Dev`) được ghi rõ là **handoff slice** ngay tại dòng liên quan.

---

## 1. Bảng Cân đối Tổng hợp (`Sum = 83 Tasks`, `76 PF IDs`)

| Nhóm thực thi | Số Task chính (`Unique IDs`) | Tỷ trọng | Nhánh / Kho lưu trữ | Ghi chú đối soát |
|---|---|---|---|---|
| **1. Wave 0–3 Done (Baseline, Closeout & Security Hardening)** | **`20`** | 24.1% | `main` (`3cacb5f35`), `docs/masterplan/wave0/`, `wave2/`, `wave3/` | 12 task `READY` Wave 0 + 8 task `WP01-02/03/04`, `WP03-02`, `WP05-01`, `WP07-01`, `WP16-02`, `WP22-02` |
| **2. `em` Light & Foundation Lane (Wave 4–6 Code/CLI/Specs)** | **`19`** | 22.9% | `integrate/wave4` @ `12443e738` + nhánh spec Wave 5–6 | 0 sửa `schema.prisma` trên Light Lane; gồm `W4-L1..L4`, `WP11-02`, `WP07-03`, `WP23-03`, `WP11-03`, `WP25-02` + 11 spec Wave 4–6 (`WP04-02`, `WP09-01`, `WP17-01`, `WP20-01`, `WP21-01`, `WP06-01`, `WP08-01`, `WP10-01`, `WP13-01`, `WP14-01/02`, `WP18-01`) & `WP22-03` policy/port |
| **3. Claude Devs Heavy Build/Test Lanes (Wave 4 → 5 → 6)** | **`31`** | 37.3% | `integrate/wave4`, `integrate/wave5`, `integrate/wave6` + `*-ui` | `5` task độc quyền Wave 4 + `13` task độc quyền Wave 5 + `13` task độc quyền Wave 6 *(+ 3 phần nối tiếp DB/BE từ `em`: `WP22-03 DB`, `WP09-01 BE`, `WP17-01 DB`; xem giải thích đối soát `29` vs `31` ở §4)* |
| **4. `EXTERNAL` (Chờ HTX thật / Key Users / Thực địa)** | **`9`** | 10.8% | [docs/masterplan/external-kits/](./external-kits/README.md) | `WP02-02`, `WP02-03`, `WP10-03`, `WP11-04`, `WP15-01`, `WP21-03`, `WP24-02`, `WP24-03`, `WP25-03` (`PENDING_FIELD_EXECUTION`, `dataStatus: insufficient_evidence`) |
| **5. `DEFERRED` (Hoãn có điều kiện mở lại rõ)** | **`4`** | 4.8% | Ngoài phạm vi Pilot | `WP15-02`, `WP18-03`, `WP20-03`, `WP21-04` |
| **TỔNG CỘNG ĐỐI SOÁT** | **`83`** | **100.0%** | — | `20 + 19 + 31 + 9 + 4 = 83` (khớp 100% [backlog-import.csv](./v0.9/backlog-import.csv); phủ đủ `PF-01`..`PF-76`) |

---

## 2. Chi tiết Nhóm 1 — Wave 0–3 Done (`20` Nhiệm vụ)

### 2.1 Wave 0 Spike & Baseline (`12` nhiệm vụ `READY`)
| Task ID | PF IDs | Tài liệu bằng chứng đã xác minh |
|---|---|---|
| `WP01-01` | `PF-04, PF-17` | [wave0/WP01-01.md](./wave0/WP01-01.md) |
| `WP02-01` | `PF-06, PF-53, PF-54, PF-56` | [wave0/WP02-01.md](./wave0/WP02-01.md) |
| `WP03-01` | `PF-01, PF-02, PF-07` | [wave0/WP03-01.md](./wave0/WP03-01.md) |
| `WP04-01` | `PF-03` | [wave0/WP04-01.md](./wave0/WP04-01.md) |
| `WP11-01` | `PF-27, PF-55` | [wave0/WP11-01.md](./wave0/WP11-01.md) |
| `WP12-01` | `PF-09, PF-16, PF-32` | [wave0/WP12-01.md](./wave0/WP12-01.md) |
| `WP16-01` | `PF-11, PF-35, PF-41` | [wave0/WP16-01.md](./wave0/WP16-01.md) |
| `WP19-01` | `PF-46, PF-47, PF-50` | [wave0/WP19-01.md](./wave0/WP19-01.md) |
| `WP22-01` | `PF-60..64, PF-68` | [wave0/WP22-01.md](./wave0/WP22-01.md) |
| `WP23-01` | `PF-65, PF-66, PF-67` | [wave0/WP23-01.md](./wave0/WP23-01.md) |
| `WP24-01` | `PF-69..72` | [wave0/WP24-01.md](./wave0/WP24-01.md) |
| `WP25-01` | `PF-73..76` | [wave0/WP25-01.md](./wave0/WP25-01.md) |

### 2.2 Wave 1–3 Closeout, Architecture & Security Hardening (`8` nhiệm vụ)
| Task ID | PF IDs | Bằng chứng hoàn thành |
|---|---|---|
| `WP01-02` | `PF-04` | ADR 0007 canonical repo/release & branch strategy ([wave3/PR-breakdown.md](./wave3/PR-breakdown.md)) |
| `WP01-03` | `PF-04, PF-17` | Release Acceptance workflow & gate v1.46.0 ([release-gate-1.46.0.md](./wave3/evidence/release-gate-1.46.0.md)); UI `WG-INT`/`WG-MOB` hoàn tất bước tích hợp sau `3cacb5f35` |
| `WP01-04` | `PF-05, PF-17` | [wave2/WP01-04.md](./wave2/WP01-04.md) + `DXOS_WORKSPACE_DEMO` (`W3-14`, `W3-18..23`) |
| `WP03-02` | `PF-01, PF-02` | [wave2/WP03-02.md](./wave2/WP03-02.md) + [PO-decision-2026-12-03.md](./wave2/PO-decision-2026-12-03.md) (duyệt `hpdi-formula@1.0.0` & `hpdi-mini@1.0.0`) |
| `WP05-01` | `PF-08, PF-18, PF-19, PF-21` | [wave2/WP05-01.md](./wave2/WP05-01.md) |
| `WP07-01` | `PF-23, PF-42` | [wave2/WP07-01.md](./wave2/WP07-01.md) |
| `WP16-02` | `PF-11, PF-35, PF-41` | [wave2/WP16-02.md](./wave2/WP16-02.md) + [golden-fixture.json](./wave2/evidence/WP16-02/golden-fixture.json) |
| `WP22-02` | `PF-60..62, PF-64, PF-68` | [wave2/WP22-02.md](./wave2/WP22-02.md) + wave3 closeout (`3cacb5f35`: MFA, step-up, classification, `DXOS_EXTERNAL_LLM`, audit redaction) |

---

## 3. Chi tiết Nhóm 2 — `em` Light & Foundation Lane (`19` Nhiệm vụ)

Toàn bộ phần code/CLI/script của `em` đã được gộp sạch trên `integrate/wave4` (`12443e738`) với **0 chỉnh sửa `schema.prisma`**; các spec còn lại thuộc gói Wave 5 & Wave 6:

| Wave | Task ID | PF IDs | Tệp thực tế đã kiểm chứng trong repo | Handoff sang Dev Lane |
|---|---|---|---|---|
| **W4 (`W4-L1`)** | *(Nền chung `WP03-02` / PO NT-9)* | `PF-01, PF-02` | [data-provenance.ts](../../apps/web/src/domain/shared/data-provenance.ts), [hpdi-mini.ts](../../apps/web/src/domain/hpdi/hpdi-mini.ts), [hpdi-mini.test.ts](../../apps/web/src/__tests__/domain/hpdi/hpdi-mini.test.ts) | Đầu vào trực tiếp cho W5 Dev 4 (`WP03-03..05`) |
| **W4 (`W4-L4`)** | `WP04-02` | `PF-03` | [WP04-02-honest-vitality-spec.md](./wave4/WP04-02-honest-vitality-spec.md), [wave4/PR-breakdown.md](./wave4/PR-breakdown.md) | Đầu vào cho W4 Dev 4 (`WP04-03`) |
| **W4 (`W4-L2`)** | `WP23-02` | `PF-66` | [backup-stack.sh](../../scripts/backup-stack.sh), [restore-stack.sh](../../scripts/restore-stack.sh), [test_backup_restore.py](../../platform/tests/test_backup_restore.py), [route.ts](../../apps/web/src/app/api/ready/route.ts), [readiness-probe.ts](../../apps/web/src/lib/api/readiness-probe.ts), [WP23-02-recovery-validation.md](./wave4/WP23-02-recovery-validation.md) | Độc lập, đã hoàn chỉnh diễn tập |
| **W4 (`W4-L3`)** | `WP22-03` *(policy/port/CLI)* | `PF-62, PF-63` | [para_seed.py](../../platform/cli/dxos_cli/para_seed.py), [test_para_seed.py](../../platform/cli/tests/test_para_seed.py), [no-direct-para-delete.test.ts](../../apps/web/src/__tests__/architecture/no-direct-para-delete.test.ts), [legal-hold.ts](../../apps/web/src/domain/governance/legal-hold.ts), [data-lifecycle.ts](../../apps/web/src/lib/flags/data-lifecycle.ts), [WP22-03-data-lifecycle-policy.md](./wave4/WP22-03-data-lifecycle-policy.md) | Handoff DB `core.legal_holds` -> W4 Dev 3 |
| **W5 (Code)** | `WP11-02` | `PF-27, PF-55` | [sandbox.py](../../platform/cli/dxos_cli/sandbox.py), [sandbox-env.sh](../../scripts/sandbox-env.sh), [test_sandbox_env.py](../../platform/cli/tests/test_sandbox_env.py), [__main__.py](../../platform/cli/dxos_cli/__main__.py) | Dùng cho W5/W6 QA & `WP11-04` |
| **W5 (Code)** | `WP07-03` | `PF-42` | [tenant-export-bundle.ts](../../apps/web/src/domain/export/tenant-export-bundle.ts), [tenant-export-bundle.test.ts](../../apps/web/src/__tests__/domain/export/tenant-export-bundle.test.ts), [tenant_export.py](../../platform/cli/dxos_cli/tenant_export.py), [test_tenant_export.py](../../platform/cli/tests/test_tenant_export.py) | Nối với `WP22-04` (W6 Dev 3) |
| **W5 (Code)** | `WP23-03` | `PF-65, PF-67` | [offboarding-plan.ts](../../apps/web/src/domain/governance/offboarding-plan.ts), [offboard-tenant.sh](../../scripts/offboard-tenant.sh), [test_offboard_tenant.py](../../platform/tests/test_offboard_tenant.py), [WP23-03-offboarding-and-incident-tabletop.md](./wave5/WP23-03-offboarding-and-incident-tabletop.md) | Sẵn sàng diễn tập SEV-1/2/3 |
| **W5 (Spec)** | `WP20-01` | `PF-48, PF-49` | [WP20-01-deterministic-ml-llm-inventory.md](./wave5/WP20-01-deterministic-ml-llm-inventory.md) | Đầu vào cho W6 Dev 3 (`WP20-02`) |
| **W5 (Spec)** | `WP21-01` | `PF-14, PF-45, PF-51, PF-52` | [WP21-01-agent-outcome-taxonomy-and-budget-spec.md](./wave5/WP21-01-agent-outcome-taxonomy-and-budget-spec.md) | Đầu vào cho W5 Dev 3 (`WP21-02`) |
| **W5 (Spec)** | `WP09-01`, `WP17-01` *(2 task)* | `PF-25,30,31` / `PF-12,39,40,43` | Chuẩn bị trên nhánh spec song song (`feat/w5-spec-ux-workflow`, `feat/w5-spec-data-tea`) | Handoff BE/DB -> W5 Dev 1 (`WP09-02`) & W5 Dev 2 (`WP17-02`) |
| **W6 (Code)** | `WP11-03` | `PF-26, PF-57, PF-58` | [digital-playbook.ts](../../apps/web/src/domain/playbook/digital-playbook.ts), [digital-playbook.test.ts](../../apps/web/src/__tests__/domain/playbook/digital-playbook.test.ts), [docs/masterplan/playbook/README.md](./playbook/README.md) | Gắn link từ `WP06-03` (W6 Dev 1) & `WP11-04` |
| **W6 (Code)** | `WP25-02` | `PF-73, PF-74, PF-75` | [audit-5s-dryrun.py](../../scripts/audit-5s-dryrun.py), [benchmark-staging.py](../../scripts/benchmark-staging.py), [test_5s_and_benchmark.py](../../platform/tests/test_5s_and_benchmark.py), [WP25-02-5s-audit-and-benchmark.md](./wave6/WP25-02-5s-audit-and-benchmark.md) | Gắn vào `WP25-03` (`EXTERNAL`) |
| **W6 (Spec)** | `WP06-01`, `WP08-01`, `WP10-01`, `WP13-01`, `WP14-01`, `WP14-02`, `WP18-01` *(7 task)* | `PF-10,13,15,20,22,24,28,29,33,36,37,38` | Chuẩn bị trên nhánh spec song song (`feat/w5-spec-ux-workflow`, `feat/w5-spec-data-tea`) | Đầu vào bắt buộc cho W6 Dev 1–4 |

---

## 4. Chi tiết Nhóm 3 — Claude Devs Wave 4 → Wave 5 → Wave 6 (`31` Nhiệm vụ Nặng Độc quyền)

> **Giải thích đối soát `29` vs `31`:** Khi trừ `20` (Wave 0–3) + `9` (`EXTERNAL`) + `4` (`DEFERRED`) khỏi `83`, còn lại **`50` nhiệm vụ** thuộc Wave 4–6. Trong đó `em` giữ **`19` nhiệm vụ** (Light code + Specs), nên số Task ID độc quyền còn lại cho 3 wave của Claude Devs là **`31` nhiệm vụ** (`5` W4 + `13` W5 + `13` W6) — chênh `2` so với ước lượng sơ bộ `29` vì `WP09-01` và `WP17-01` có cả phần spec (`em`) lẫn phần code/DB (`Claude Dev`) và `WP22-03` chia đôi giữa `em` (`W4-L3`) và W4 Dev 3. Bảng dưới đây phân bổ đủ toàn bộ `31` Task ID độc quyền + ghi rõ 3 phần nối tiếp để tổng toàn sổ cái luôn **khớp 83**.

| Wave | Nhánh tích hợp | Claude Dev 1 | Claude Dev 2 | Claude Dev 3 | Claude Dev 4 (UI + Core WP03-03) | Tổng Task ID độc quyền | Mốc Migration Dự Phòng |
|---|---|---|---|---|---|---|---|
| **Wave 4** | `integrate/wave4` & `integrate/wave4-ui` | `WP05-02`, `WP05-03` | `WP16-03` *(+ PO Mục 9–11)* | `WP07-02` *(+ `WP22-03 DB`)* | `WP04-03` *(+ PO Mục 3 UI)* | **`5`** *(+1 slice `WP22-03 DB`)* | `061000`, `062000`, `062500`, `063000`, `063500` |
| **Wave 5** | `integrate/wave5` & `integrate/wave5-ui` | `WP12-02`, `WP12-03`, `WP12-04`, `WP09-02` *(+ `WP09-01 BE`)* | `WP16-04`, `WP17-02`, `WP17-03` *(+ `WP17-01 DB`)* | `WP19-02`, `WP19-03`, `WP21-02` | `WP03-03`, `WP03-04`, `WP03-05` | **`13`** *(+2 slice `WP09-01`, `WP17-01` = 16 lane deliverables)* | `071000`, `072000`, `073000`, `074000` |
| **Wave 6** | `integrate/wave6` & `integrate/wave6-ui` | `WP05-04`, `WP06-02`, `WP06-03`, `WP09-03` | `WP13-02`, `WP13-03`, `WP14-03`, `WP18-02` | `WP20-02`, `WP22-04` | `WP08-02`, `WP08-03`, `WP10-02` *(+ UI shell W6)* | **`13`** *(15 lane deliverables khi tính UI integration)* | `081000`, `082000`, `083000`, `(084000 nếu cần)` |
| **TỔNG** | — | **`10`** | **`8`** | **`6`** | **`7`** | **`31`** | **Không trùng bất kỳ timestamp nào** |

---

## 5. Chi tiết Nhóm 4 — `9 EXTERNAL` (Chờ HTX thật / Key Users)

Toàn bộ bộ công cụ thực địa đã được tạo sẵn tại [docs/masterplan/external-kits/README.md](./external-kits/README.md) ở trạng thái `PENDING_FIELD_EXECUTION` (`dataStatus: insufficient_evidence`):

1. `WP02-02` (`PF-06, PF-53, PF-56`) — Phỏng vấn & quan sát trực tiếp 2–3 HTX (12–16 người) + 1 tenant không tea-core ([Discovery Kit](./external-kits/EXTERNAL-WP02-02-03-htx-discovery-and-quickwin-kit.md))
2. `WP02-03` (`PF-53, PF-54`) — Chọn 1 quick win, tenant profile, scope, sponsor, KPI baseline & tiêu chí dừng ([Discovery Kit](./external-kits/EXTERNAL-WP02-02-03-htx-discovery-and-quickwin-kit.md))
3. `WP15-01` (`PF-34`) — Xác minh nhu cầu WBS / dependency dự án & workaround đo được ([Discovery Kit](./external-kits/EXTERNAL-WP02-02-03-htx-discovery-and-quickwin-kit.md))
4. `WP11-04` (`PF-26, PF-55, PF-58`) — Key users chạy kịch bản thật trên staging có synthetic fixtures + kết hợp biên bản thiết bị thật `W3-17` (`WG-MOB`) ([UAT Sheet](./external-kits/EXTERNAL-WP11-04-key-user-staging-uat-sheet.md))
5. `WP24-02` (`PF-69..72`) — Thu baseline trước thay đổi, đối soát 3 nguồn (sổ gốc ↔ phiếu cân ↔ quyết toán) để chốt `D_ext` ([Baseline & TCO Kit](./external-kits/EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md))
6. `WP21-03` (`PF-45, PF-14`) — Shadow 1 agent low-risk trên dữ liệu thật, đánh giá outcome & human sign-off cổng autopilot ([Baseline & TCO Kit](./external-kits/EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md))
7. `WP24-03` (`PF-69..72`) — Pilot tối thiểu 2 kỳ phù hợp mùa vụ, đo trước/sau, TCO & go/no-go ([Baseline & TCO Kit](./external-kits/EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md))
8. `WP25-03` (`PF-75, PF-76`) — Review TCO thực, capacity & ADR nâng từng thành phần hoặc giữ nguyên ([Baseline & TCO Kit](./external-kits/EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md))
9. `WP10-03` (`PF-28`) — Đánh giá nâng cấp theo pain, hiệu năng, chi phí; lập ADR `build/integrate/hold` ([Baseline & TCO Kit](./external-kits/EXTERNAL-WP21-03-WP24-02-03-WP10-03-WP25-03-pilot-baseline-and-tco-kit.md))

---

## 6. Chi tiết Nhóm 5 — `4 DEFERRED` (Điều kiện Mở lại Bắt buộc)

| Task ID | PF IDs | Nội dung hoãn | Trigger mở lại duy nhất (theo `backlog-import.csv`) |
|---|---|---|---|
| `WP15-02` | `PF-34` | So sánh reuse task/dependency với tích hợp tool PM ngoài (POC scoped) | Chỉ mở lại khi `WP15-01` thu được bằng chứng nỗi đau đo được ở HTX thật và PO phê duyệt phạm vi |
| `WP18-03` | `PF-44` | Đánh giá Fabric enterprise (lineage burden, SLA, TCO) | Chỉ mở POC khi Metric Registry hiện tại (`WP16-03`, `WP18-02`) vượt ngưỡng quy mô nhiều nguồn & có benchmark + exit criteria |
| `WP20-03` | `PF-49` | POC Knowledge Graph | Chỉ mở POC khi các truy vấn cụ thể đã chứng minh thất bại ở BM25 RAG / Semantic Metric Registry (`WP20-02`) và đo được lợi ích so với baseline |
| `WP21-04` | `PF-59` | Đề xuất self-optimization có version, simulation, approval & rollback | Chỉ mở khi `WP21-03` hoàn thành thành công ở pilot với bằng chứng ROI & không có `adverse_event`; nếu không có ROI thì tiếp tục defer |

---

## 7. Kiểm chứng Đầy đủ Theo 25 Gói Công việc (`WP-01`..`WP-25` = `83` Tasks, `76` PF IDs)

| WP | Số Task | Phân bổ chính xác (tổng = đúng số task của WP) |
|---|---|---|
| `WP-01` | 4 | W0-3 Done: `WP01-01`, `WP01-02`, `WP01-03`, `WP01-04` |
| `WP-02` | 3 | W0-3 Done: `WP02-01` · `EXTERNAL`: `WP02-02`, `WP02-03` |
| `WP-03` | 5 | W0-3 Done: `WP03-01`, `WP03-02` · W5 Dev 4: `WP03-03`, `WP03-04`, `WP03-05` |
| `WP-04` | 3 | W0-3 Done: `WP04-01` · `em` W4: `WP04-02` · W4 Dev 4: `WP04-03` |
| `WP-05` | 4 | W0-3 Done: `WP05-01` · W4 Dev 1: `WP05-02`, `WP05-03` · W6 Dev 1: `WP05-04` |
| `WP-06` | 3 | `em` W6 Spec: `WP06-01` · W6 Dev 1: `WP06-02`, `WP06-03` |
| `WP-07` | 3 | W0-3 Done: `WP07-01` · W4 Dev 3: `WP07-02` · `em` W5: `WP07-03` |
| `WP-08` | 3 | `em` W6 Spec: `WP08-01` · W6 Dev 4: `WP08-02`, `WP08-03` |
| `WP-09` | 3 | `em` W5 Spec: `WP09-01` *(BE -> W5 Dev 1)* · W5 Dev 1: `WP09-02` · W6 Dev 1: `WP09-03` |
| `WP-10` | 3 | `em` W6 Spec: `WP10-01` · W6 Dev 4: `WP10-02` · `EXTERNAL`: `WP10-03` |
| `WP-11` | 4 | W0-3 Done: `WP11-01` · `em` W5: `WP11-02` · `em` W6: `WP11-03` · `EXTERNAL`: `WP11-04` |
| `WP-12` | 4 | W0-3 Done: `WP12-01` · W5 Dev 1: `WP12-02`, `WP12-03`, `WP12-04` |
| `WP-13` | 3 | `em` W6 Spec: `WP13-01` · W6 Dev 2: `WP13-02`, `WP13-03` |
| `WP-14` | 3 | `em` W6 Spec: `WP14-01`, `WP14-02` · W6 Dev 2: `WP14-03` |
| `WP-15` | 2 | `EXTERNAL`: `WP15-01` · `DEFERRED`: `WP15-02` |
| `WP-16` | 4 | W0-3 Done: `WP16-01`, `WP16-02` · W4 Dev 2: `WP16-03` · W5 Dev 2: `WP16-04` |
| `WP-17` | 3 | `em` W5 Spec: `WP17-01` *(DB -> W5 Dev 2)* · W5 Dev 2: `WP17-02`, `WP17-03` |
| `WP-18` | 3 | `em` W6 Spec: `WP18-01` · W6 Dev 2: `WP18-02` · `DEFERRED`: `WP18-03` |
| `WP-19` | 3 | W0-3 Done: `WP19-01` · W5 Dev 3: `WP19-02`, `WP19-03` |
| `WP-20` | 3 | `em` W5 Spec: `WP20-01` · W6 Dev 3: `WP20-02` · `DEFERRED`: `WP20-03` |
| `WP-21` | 4 | `em` W5 Spec: `WP21-01` · W5 Dev 3: `WP21-02` · `EXTERNAL`: `WP21-03` · `DEFERRED`: `WP21-04` |
| `WP-22` | 4 | W0-3 Done: `WP22-01`, `WP22-02` · `em` W4 (+ Dev 3 DB): `WP22-03` · W6 Dev 3: `WP22-04` |
| `WP-23` | 3 | W0-3 Done: `WP23-01` · `em` W4: `WP23-02` · `em` W5: `WP23-03` |
| `WP-24` | 3 | W0-3 Done: `WP24-01` · `EXTERNAL`: `WP24-02`, `WP24-03` |
| `WP-25` | 3 | W0-3 Done: `WP25-01` · `em` W6: `WP25-02` · `EXTERNAL`: `WP25-03` |
| **Tổng** | **`83`** | **20 (W0–3) + 19 (`em` W4–6) + 31 (Claude Dev W4–6) + 9 (`EXTERNAL`) + 4 (`DEFERRED`) = `83` (`PF-01`..`PF-76`)** |
