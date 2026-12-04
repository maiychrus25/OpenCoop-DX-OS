<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# WP23-02 — Backup, Restore & Readiness Probe Validation Runbook

**Trạng thái:** Triển khai công cụ & kiểm thử diễn tập bằng stub (`feat/w4-wp23-recovery-and-hpdi-mini`).  
**Căn cứ:** [WP23-01.md](../wave0/WP23-01.md) và [PO-decision-2026-12-04.md](../wave3/PO-decision-2026-12-04.md) (Nguyên tắc 8, 9 và Mục 16).

---

## 1. Phân loại mục tiêu phục hồi (Nguyên tắc 8 & Mục 16)

> **Quan trọng:** `RPO ≤ 24 giờ` và `RTO ≤ 2 giờ` là **mục tiêu tham chiếu cho diễn tập pilot** (`pilot_reference_target_not_sla`), **CHƯA phải SLA sản phẩm**.

| Thông số | Giá trị tham chiếu pilot | Phân loại chính thức | Ghi chú |
|---|---|---|---|
| **RPO** | `≤ 24 giờ` (`24h`) | `pilot_reference_target_not_sla` | Giả định backup logic hằng ngày cho `agrimarket`, `keycloak` và metadata SeaweedFS/MinIO |
| **RTO** | `≤ 2 giờ` (`2h`) | `pilot_reference_target_not_sla` | Đo thực tế từ lúc bắt đầu `restore-stack.sh` tới khi hoàn tất `audit.verify_chain()` |

Mọi `manifest.json` và `recovery-report.json` đều ghi tường minh trường `targetClassification: "pilot_reference_target_not_sla"` (và `pilotTargets.status: "pilot_reference_target_not_sla"`).

---

## 2. Quy tắc bắt buộc cho môi trường Staging & diễn tập (Mục 16 & Nguyên tắc 9)

1. **Chỉ dùng dữ liệu tổng hợp (Synthetic-only):**
   - Môi trường Staging và mọi lượt diễn tập backup/restore **CHỈ** được sử dụng dữ liệu tổng hợp (`DataProvenance = 'synthetic'`), không chứa PII thật, không sao chép dữ liệu HTX thật từ production và không dùng `docker/.env.local` của production/owner.
2. **Khóa kết nối ra ngoài (Outbound Lock):**
   - Trước khi khởi chạy bản khôi phục trên Staging, bắt buộc khóa outbound tới bên thứ ba (Telegram Bot API, Zalo OA API, LLM cloud providers, webhook ngoài) hoặc trỏ về các `*-stub` nội bộ để tránh phát lại hàng đợi `core.outbox` ra người dùng thật.
3. **Khóa an toàn chống ghi đè Production:**
   - `scripts/restore-stack.sh` từ chối chạy nếu thiếu cờ `--confirm-non-production`.
   - `scripts/restore-stack.sh` từ chối chạy nếu `DXOS_ENV=production` hoặc `APP_ENV=production` trừ khi truyền tường minh `--allow-emergency-dr-drill`.

---

## 3. Công cụ Backup & Restore

### 3.1 `scripts/backup-stack.sh`

- Dump cơ sở dữ liệu PostgreSQL ở định dạng custom (`--format=custom`) cho:
  - `agrimarket` → `agrimarket.dump`
  - `keycloak` → `keycloak.dump`
- Ghi nhận và đóng gói metadata object storage (MinIO/SeaweedFS):
  - `minio-metadata.json`
  - `minio-metadata.tar.gz`
- Tính checksum SHA-256 (`sha256sum` hoặc `shasum -a 256`) cho toàn bộ tệp và ghi `manifest.json` gồm `createdAt`, `gitSha`, `databases`, `files` (`path`, `sha256`, `sizeBytes`), và `pilotTargets`.
- Hỗ trợ ghi đè `PG_DUMP_BIN`, `DOCKER_COMPOSE_CMD`, `PGHOST`, `PGPORT`, `PGUSER`, `OBJECT_STORE_DIR` để chạy trên stack Docker hoặc diễn tập với stub.

### 3.2 `scripts/restore-stack.sh`

Trình tự thực thi bắt buộc (fail-closed):

1. Kiểm tra cờ `--confirm-non-production` (thoát lỗi nếu thiếu).
2. Kiểm tra `DXOS_ENV` / `APP_ENV`; nếu là `production`, yêu cầu `--allow-emergency-dr-drill`.
3. Đọc `manifest.json` và **kiểm tra SHA-256 của TẤT CẢ tệp trước khi chạm tới DB** (sai lệch checksum hoặc thiếu tệp sẽ dừng ngay với mã thoát khác 0 trước khi gọi `pg_restore`).
4. Khôi phục `agrimarket` và `keycloak` bằng `PG_RESTORE_BIN` (hoặc `DOCKER_COMPOSE_CMD`).
5. Chạy `SELECT * FROM audit.verify_chain();` qua `PSQL_BIN` trên `agrimarket`; nếu truy vấn lỗi hoặc `first_bad_id` khác `NULL`, dừng ngay với mã thoát khác 0.
6. Xuất báo cáo JSON (`recovery-report.json`) gồm `rtoSeconds`, `rpoSeconds`, `auditChainChecked`, `auditChainVerified: true`, và `targetClassification: "pilot_reference_target_not_sla"`.

---

## 4. Readiness Probe (`GET /api/ready`) vs Liveness Probe (`GET /api/health`)

| Endpoint | Mục đích | Cơ chế | Dữ liệu trả về |
|---|---|---|---|
| `GET /api/health` | Liveness | Trả `{ status: 'ok', timestamp }` (HTTP 200) | Không dữ liệu HTX |
| `GET /api/ready` | Readiness | Thực thi `SELECT 1` qua Prisma + kiểm tra tùy chọn `READINESS_KEYCLOAK_URL` / `READINESS_GATEWAY_URL` (timeout ngắn) | `{ status: 'ready' \| 'not_ready', checks: { database, keycloak, gateway }, timestamp }` — HTTP 200 hoặc 503, **không chứa dữ liệu HTX hay chi tiết lỗi nội bộ** |

`apps/web/src/middleware.ts` cho phép `/api/ready` đi qua không cần phiên đăng nhập (tương tự `/api/health`), và `route-guards.test.ts`, `coverage.ts`, `pack-paths.test.ts` đều ghi nhận ngoại lệ này.

---

## 5. Kết quả kiểm thử trên nhánh WP23-02

- Kiểm thử end-to-end với stub `pg_dump`/`pg_restore`/`psql`: `platform/tests/test_backup_restore.py` (happy path, thiếu `--confirm-non-production`, chặn `DXOS_ENV=production`/`APP_ENV=production`, chặn checksum mismatch trước `pg_restore`, lỗi `audit.verify_chain()`).
- Kiểm thử readiness probe & middleware: `apps/web/src/__tests__/app/api/ready-route.test.ts` và `apps/web/src/__tests__/architecture/route-guards.test.ts`.
- Lưu ý phạm vi: Đây là kết quả kiểm thử tự động với stub/mock ở lớp ứng dụng và script; diễn tập thực tế trên stack Staging cô lập chạy dữ liệu tổng hợp sẽ được ghi nhận bổ sung khi mở cổng staging.
