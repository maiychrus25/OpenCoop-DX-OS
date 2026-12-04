<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# WP23-03 — Tenant/User Offboarding, Revocation & Incident Tabletop Runbook

**Trạng thái:** Triển khai domain plan, công cụ CLI offboarding & kịch bản diễn tập (`feat/w5-light-sandbox-and-offboard`).  
**Căn cứ:** [WP23-01.md](../wave0/WP23-01.md), [WP23-02-recovery-validation.md](../wave4/WP23-02-recovery-validation.md), và [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md) (Nguyên tắc 8, 9; Mục 16, 17).

---

## 1. Mục tiêu tham chiếu & nguyên tắc bắt buộc

> **Lưu ý phân loại (Nguyên tắc 8 & Mục 16):** Mốc thu hồi quyền **≤ 900 giây (15 phút)** và mốc phục hồi **RPO ≤ 24 giờ / RTO ≤ 2 giờ** đều là **mục tiêu tham chiếu pilot** (`pilot_reference_target_not_sla`), **KHÔNG phải cam kết SLA sản phẩm**.

1. **Tách biệt dữ liệu thật và dữ liệu tổng hợp (Nguyên tắc 9):** Mọi diễn tập offboarding và tabletop sự cố trên staging chỉ dùng dữ liệu tổng hợp (`synthetic`), với kết nối ra ngoài bị khóa (`DXOS_EXTERNAL_LLM=0`, `TELEGRAM_OUTBOUND_ENABLED=0`, `ZALO_OUTBOUND_ENABLED=0`, `SMTP_OUTBOUND_ENABLED=0`, `PAYMENT_GATEWAY_LIVE=0`, `DATA_PROVENANCE=synthetic`).
2. **Bảo toàn dưới Legal Hold (Mục 17):** Khi `activeLegalHold = true`, hệ thống **vẫn phải thu hồi ngay lập tức toàn bộ 5 bề mặt truy cập**, đồng thời gắn `dataRetentionAction: "preserve_under_legal_hold"` và `allowDataPurge: false` — tuyệt đối không xóa dữ liệu đang bị phong tỏa pháp lý.
3. **Không để lại tác vụ mồ côi (`orphanTasksRemaining = 0`):** Nếu chủ thể có `activeTaskIds`, bắt buộc phải có `ownerHandoffUserId` hợp lệ khác `subjectId` trước khi lập kế hoạch thu hồi (`OrphanTaskHandoffError`).

---

## 2. Năm bề mặt thu hồi quyền bắt buộc (PF-65)

Hàm domain `buildOffboardingPlan` ([offboarding-plan.ts](../../../apps/web/src/domain/governance/offboarding-plan.ts)) và script `scripts/offboard-tenant.sh` bắt buộc đi qua đủ 5 bề mặt theo thứ tự:

| Thứ tự | Bề mặt (`revokedSurfaces`) | Hành động cụ thể | Ghi chú kỹ thuật (theo WP23-01) |
|---|---|---|---|
| 1 | `keycloak_sessions_and_tokens` | Vô hiệu hóa user/client trên Keycloak, thu hồi SSO & offline refresh token, ép phiên web NextAuth hết hiệu lực | Cửa sổ access token mặc định Keycloak 24.0.5 là 300s; không dùng xóa mù không audit |
| 2 | `messaging_channels_telegram_zalo` | Gắn `unlinked_at` cho `platform.telegram_links` & `platform.zalo_links`, hủy mã liên kết chờ, chặn outbox | Bổ sung lỗ hổng cũ của `DeleteMemberUseCase`; nhóm chat Telegram rời thủ công ngoài hệ thống |
| 3 | `plugin_enablements_and_webhooks` | Tắt `platform.app_enablements` / token mini-app, thu hồi subscription webhook `core.outbox` | Kiểm soát ngay trên mỗi request nội bộ (`internal-app-auth.ts`) |
| 4 | `ai_agent_schedules_and_autopilot` | Dừng `platform.autopilot` (`stop_reason = enabler_lost`) và vô hiệu hóa lịch agent theo HTX/user | `RunAutopilotTickUseCase` dừng sau tối đa 1 tick (~30s) khi role sống mất hiệu lực |
| 5 | `task_and_step_owner_handoff` | Chuyển giao toàn bộ `activeTaskIds` (`platform.staff_tasks`) và `core.step_owners` sang `ownerHandoffUserId` | Đảm bảo `orphanTasksRemaining === 0` trước khi hoàn tất |

---

## 3. Quy trình thực thi Offboarding bằng công cụ

```bash
# Kiểm tra kế hoạch trước (dry-run) cho nhân sự nghỉ có task đang mở
./scripts/offboard-tenant.sh \
  --htx sbx_tea_01 \
  --subject uat_officer_sbx_tea_01 \
  --scope user \
  --owner-handoff uat_manager_sbx_tea_01 \
  --approved-by po_lead \
  --active-tasks task-101,task-102 \
  --dry-run \
  --report-out /tmp/offboard-dry-run.json

# Thực thi cho trường hợp đang có Legal Hold (thu hồi toàn bộ truy cập + giữ nguyên dữ liệu)
./scripts/offboard-tenant.sh \
  --htx sbx_tea_01 \
  --subject uat_manager_sbx_tea_01 \
  --scope user \
  --owner-handoff uat_manager_backup_01 \
  --approved-by security_lead \
  --active-tasks task-201 \
  --legal-hold \
  --report-out /tmp/offboard-legal-hold.json
```

---

## 4. Chuỗi leo thang sự cố (Incident Escalation Chain — PF-67)

| Mức độ | Phân loại sự cố | Chủ trì xử lý (Owner) | Người phê duyệt / Phối hợp | Mốc phản hồi tham chiếu (pilot) |
|---|---|---|---|---|
| **SEV-1** | Rò rỉ dữ liệu, chiếm đoạt tài khoản quản trị, sai lệch giao dịch tiền | **Security Lead** | DevOps Lead, Trưởng HTX, DPO/Pháp chế | Khởi tạo containment ≤ 15 phút (`pilot_reference_target_not_sla`) |
| **SEV-2** | Mất dịch vụ lõi (T1 Postgres/Keycloak/Web/SeaweedFS), lỗi AI hành xử sai lan rộng | **DevOps Lead** / **AI Owner** | Product Owner, Trưởng HTX | Khôi phục theo mục tiêu RTO pilot ≤ 2 giờ |
| **SEV-3** | Lỗi cục bộ kênh T2/T3 (Zalo/Telegram relay, n8n, OCR/STT) không mất dữ liệu | **On-call Engineer** | DevOps Lead | Xử lý trong ngày làm việc (≤ 24 giờ) |

### Quy tắc liên lạc & minh bạch
- Mọi thông báo sự cố phải ghi rõ: phạm vi HTX bị ảnh hưởng, trạng thái dữ liệu (`real` hay `synthetic`), các bề mặt đã cô lập, và không gửi dữ liệu PII/secret qua kênh chat chung.
- Sau containment, xuất báo cáo JSON từ `scripts/offboard-tenant.sh` và kiểm tra chuỗi kiểm toán `SELECT * FROM audit.verify_chain();`.

---

## 5. Năm kịch bản diễn tập Tabletop (Staging cô lập, Synthetic-only)

Trước khi diễn tập bất kỳ kịch bản nào, xác nhận sandbox đã được khóa cô lập bằng:
`./scripts/sandbox-env.sh verify-isolation --htx sbx_tea_01 --approved-by qa_lead --ticket DRILL-01 --output-dir /tmp/sbx-tea`

| # | Kịch bản sự cố | Điều kiện kích hoạt diễn tập | Hành động Isolate & Containment | Rollback / Khắc phục & Bằng chứng (Postmortem) |
|---|---|---|---|---|
| 1 | **Rò rỉ dữ liệu (Data Leak)** | Phát hiện URL ký hoặc token nội bộ bị lộ trên staging synthetic | Chạy `offboard-tenant.sh --legal-hold` cho chủ thể liên quan; xoay vòng `DXOS_INTERNAL_GATEWAY_SECRET`; đợi tối đa 10 phút hết TTL JWKS hoặc restart `web`; tạm dừng relay Telegram/Zalo | Không lùi dữ liệu khi có Legal Hold; dùng `audit.events` lập dòng thời gian và đối chiếu `revokedSurfaces` |
| 2 | **Mất dịch vụ lõi (Outage)** | Postgres/Web/Keycloak không vượt qua `GET /api/ready` | Kiểm tra `/api/ready`, dừng ghi mới, giữ nguyên snapshot `seaweedfs_data` + `pgdata` | Chạy `scripts/restore-stack.sh --confirm-non-production` từ bản `backup-stack.sh`, xác nhận `audit.verify_chain()`, ghi RTO/RPO thực tế (`pilot_reference_target_not_sla`) |
| 3 | **Tài khoản bị chiếm (Account Takeover)** | Đăng nhập bất thường ở vai trò `manager` hoặc `officer` | Chạy `offboard-tenant.sh --scope user` kèm `--owner-handoff` để cắt ngay 5 bề mặt; loại thủ công khỏi nhóm Telegram; kiểm tra tài khoản demo không bật ở môi trường thật | Đo thời gian từ lúc phát hiện tới khi API trả `401` (`evaluateRevocationTarget`); kiểm chứng `orphanTasksRemaining === 0` |
| 4 | **AI hành xử sai (Misbehaving AI / Autopilot)** | Agent tạo proposal sai hoặc lặp vô hạn trên sandbox | Chạy `offboard-tenant.sh` dừng `ai_agent_schedules_and_autopilot` (`stop_reason = manual/enabler_lost`); khóa `DXOS_EXTERNAL_LLM=0` | Từ chối proposal chưa duyệt, xuất log `platform.agent_runs` và bổ sung test hồi quy |
| 5 | **Hành động liên quan tiền sai (Erroneous Payout/Settlement)** | Ghi nhận quyết toán/payout nhầm trên kỳ thử nghiệm | Khóa quyền người thực hiện; gắn Legal Hold phạm vi `settlement_period` (`LegalHoldPort`) trước khi xử lý | Không sửa trực tiếp DB; thực hiện bút toán điều chỉnh qua nghiệp vụ sau khi đối chiếu `audit.events` |

---

## 6. Checklist kết thúc diễn tập (Sign-off Evidence)

1. Xác nhận `bash scripts/check-domain-purity.sh` sạch.
2. Lưu `sandbox-manifest.json` (`dataStatus: "synthetic"`, 6 cờ outbound khóa).
3. Lưu JSON report từ `scripts/offboard-tenant.sh` với đủ 5 `revokedSurfaces`, `orphanTasksRemaining: 0`, `targetClassification: "pilot_reference_target_not_sla"`.
4. Nếu có Legal Hold trong kịch bản: xác nhận `dataRetentionAction === "preserve_under_legal_hold"` và `allowDataPurge === false`.
5. Ghi nhận chênh lệch thời gian thu hồi thực tế so với mốc tham chiếu `900s` vào biên bản postmortem cho Security Lead và PO xem xét.
