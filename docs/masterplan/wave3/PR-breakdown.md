<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Wave 3 — phân rã PR (Master Plan v0.9)

Baseline: Core main `02715d2c` (PR #234 đã merge); UI `integrate/core-1.45.0` = `f0800669` (CI run 46998686010 đỏ). Đầu vào: `docs/masterplan/wave2/PO-decision-2026-12-03.md`, WP01-04, WP22-02, ADR 0007, `docs/masterplan/wave3/evidence/release-gate-1.46.0.md`, `docs/masterplan/wave2/PO-decision-2026-12-03.md` (§2).

**Quy tắc đọc (Tech Lead, PR #234):** một điểm chỉ "đã quyết" khi một trong tám quyết định ở §1 **gọi tên nó**. Mọi PR dựa vào điểm chưa được gọi tên ghi **CẦN QUYẾT** kèm câu hỏi chính xác; không build. Phần ghi "Tech Lead" là cách đọc của Tech Lead, không phải của PO.

**Nhãn:** MONEY / SECURITY / PII / METRIC = cần kết quả kiểm thử thực tế (stack thật) trước Done. "Stack phát hành" = image build từ commit + `docker-compose.release.yml` + realm production ở Keycloak `start`. "Stack dev" = `make platform-up`/`web-up` như CI hiện tại.

**Cổng dùng trong tài liệu này**

| Cổng | Đạt khi | Ai mở |
|---|---|---|
| RG-1.46 | Bảng Release Gate ở §0.3 xanh trên cùng một SHA | Tech Lead cắt tag (quyết định 2 + quyền phát hành được giao); chủ dự án có thể phủ quyết |
| WG-INT | Nhánh `integrate/core-<tag>` của UI xanh toàn bộ CI, kể cả Release Acceptance trên image UI | Tech Lead |
| WG-MOB | Mọi ca 390 px (sáng/tối) của `visual/screens.spec.ts` và spec mini-app xanh trên SHA ứng viên + biên bản kiểm trên thiết bị thật | QA + PO |
| WG-DEMO-OFF | Bộ test chế độ production (WP01-04) xanh + Release Acceptance chạy với cờ demo trống không thấy dữ liệu mẫu, không thấy tài khoản demo | Tech Lead + QA |
| WG-PROD | WG-INT + WG-MOB + WG-DEMO-OFF trên cùng cặp (Core tag, UI SHA) + manifest + sao lưu + chủ dự án duyệt (quyết định 2) | PO |
| SG-* | Cổng riêng cho từng cờ bảo mật (§C); bật cờ chỉ sau probe stack thật xanh + runbook + PO duyệt | PO |

Không PR nào tự bật cờ; mọi cờ mới mặc định tắt, chỉ chủ dự án bật trên môi trường sau khi cổng tương ứng đạt, và giá trị ghi vào release manifest (ADR 0007 quyết định 4).

---

## 0. Ưu tiên 0 — Release Gate cho Core v1.46.0

### 0.1 Vấn đề
Mọi job stack thật của CI chạy compose dev (Keycloak `start-dev`, realm dev, LLM stub). Không job nào boot `docker-compose.release.yml`, realm production hay image build cho phát hành; `release.yml` build image khi có tag và không smoke. Phần lớn mục 1.46.0 chỉ có test đơn vị (evidence matrix, 19 dòng; chỉ dòng 8 có bằng chứng thật ở mức DB). Quyết định 2 cho phát hành 1.46.0 **sau khi đạt đầy đủ Release Gate**; các PR dưới đây chỉ thêm test/CI (không đổi hành vi sản phẩm) nên thuộc yêu cầu "bằng chứng CI" của PO, không cần quyết định thêm.

Thiết kế: một workflow mới `.github/workflows/release-acceptance.yml` (không nhét vào `ci.yml` để PR thường không trả thêm phút). Build 10 image từ commit bằng đúng ma trận context của `.github/workflows/docker-publish.yml` (`load: true`, không push, cache GHA), đặt `OPENTEA_IMAGE_PREFIX=local/opentea`, `OPENTEA_VERSION=<version file>`, sinh bí mật ngẫu nhiên vào `docker/.env.local` tạm từ `.env.example`, chạy release compose **không** có overlay demo theo đúng thứ tự README (postgres, platform-init, migrate, platform-init, phần còn lại). Probe nằm ở `platform/tests/release-acceptance.sh` (dùng lại `lib.sh`, `tokens.sh`) và một project Playwright `apps/web/tests/e2e/release/` (realm production tắt direct grant cho `nextjs-web`, nên đăng nhập web phải qua form Keycloak). Trigger: `workflow_dispatch` (input SHA hoặc tag), PR có nhãn `release-gate`, push nhánh `release/**`. Log compose và kết quả probe lưu artifact.

### 0.2 PR

| ID | Repo | Task | Phạm vi | File/khu vực (đã kiểm tồn tại; "mới" = tạo) | Phụ thuộc | Acceptance criteria | Test + bằng chứng thật | Nhãn | Cờ | Rollback | Cỡ | Cổng trước merge |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| W3-01 | Core | WP01-03 (Release Gate 1.46.0), evidence dòng 2, 3 | Workflow Release Acceptance: build image từ commit, boot release stack, probe khởi động | mới `.github/workflows/release-acceptance.yml`, mới `platform/tests/release-acceptance.sh`; đọc `docker/docker-compose.release.yml` (keycloak `start --import-realm`, `AUTH_URL` dòng 127), `docker/keycloak/production/realm-agrimarket.json`, `docker-publish.yml` (ma trận context) | — | Keycloak log có `Listening on`, không có `start-dev`; `/health` 200; admin API `GET /users` = `[]`; secret `nextjs-web` = giá trị env; redirect = `$AUTH_URL/*`; web trả 200 ở `/login`; `compose config` thiếu hai biến in đúng thông báo "Set ... in docker/.env.local" | Chạy workflow trên SHA của PR; dán PASS lines | SECURITY | — | Xoá workflow (không ảnh hưởng sản phẩm) | M | Review độc lập + 1 run xanh |
| W3-02 | Core | WP22-02 (#214), dòng 1, 2, 4 | Probe Keycloak production: khoá tạm, chính sách mật khẩu, không tài khoản demo | `platform/tests/release-acceptance.sh` (mục `[keycloak]`) | W3-01 | 6 lần sai qua `admin-cli` password grant trên realm `agrimarket` → lần đúng thứ 7 bị từ chối "temporarily disabled", hết khoá sau thời gian chờ; `set-password` `12345` và mật khẩu = tên đăng nhập bị từ chối; `bruteForceProtected=true`, `permanentLockout=false`, `eventsExpiration=2592000`; `manager_tc` không đăng nhập được | Workflow W3-01. U: `admin-cli` của realm còn bật direct grant (mặc định Keycloak) — PR xác minh trước | SECURITY | — | Revert PR | S | Run xanh |
| W3-03 | Core | WP22-02, dòng 2, 5 | Dựng quản trị viên đầu tiên theo README trên stack phát hành; probe từ chối PIN yếu | mới `apps/web/tests/e2e/release/release-auth.spec.ts`, cấu hình project `release` trong `apps/web/playwright.config.ts`; route `app/api/register`, `app/api/members/invite`, `app/api/platform/htx` | W3-01 | Bước README tạo `platform_admin` chạy được nguyên văn; tạo HTX TC + LB và manager qua `POST /api/platform/htx`; `POST /api/register` với `111111`, `123456`, `654321`, `121212` → 400 thông điệp tiếng Việt và **không** có user Keycloak (admin API); `482915` → 201 và đăng nhập được; invite farmer `1234567` → 400 | Workflow W3-01 | SECURITY, PII | — | Revert | M | Run xanh |
| W3-04 | Core | WP22-02 (02j), dòng 6, 12 | Probe dữ liệu công khai và `certificate_keys` | `release-auth.spec.ts` hoặc mới `release-public.spec.ts`; fixture lô SQL mới `platform/tests/fixtures/release-lots.sql` (tạo lô DRAFT/READY/QR_EXPORTED; `POST /api/lots` nằm sau `DXOS_LABS` nên không dùng đường đó) | W3-03 | Ẩn danh: `/q/<DRAFT>`, `/q/<READY>` giống `/q/NOSUCH`; `/q/<QR_EXPORTED>` 200; trang tem hiện "Xuất QR trước khi in tem" trước khi xuất; `export-qr` với khoá HTX khác, khoá không phải chứng nhận, chứng nhận hết hạn → 400 `VALIDATION_ERROR`; chứng nhận còn hạn → 200 | Workflow W3-01 | PII, SECURITY | — | Revert | S-M | Run xanh |
| W3-05 | Core | WP22-02 (02i(a)), dòng 15 | Probe phiên hết hạn và chéo HTX | `release-auth.spec.ts`; admin API đặt `accessTokenLifespan` 60 s **chỉ trong CI** để không phải chờ 5 phút (ghi rõ trong spec) | W3-03 | Sau admin logout phiên và hết hạn access token: `GET /api/lots` → 401, không dữ liệu; officer TC sửa staff task của LB → 403/404; A đánh dấu thông báo của B → bị từ chối, của mình → ok | Workflow W3-01 | SECURITY | — | Revert | S-M | Run xanh |
| W3-06 | Core | WP22-02 (02h1), dòng 11 | URL tải tệp mini-app sống 300 s, trên SeaweedFS thật | `platform/tests/smoke-apps.sh` (stack dev; cài app cần `./dxos`, không làm trên stack phát hành) | — | `POST .../files/download-url` → `expires_in: 300`, URL có `X-Amz-Expires=300`; GET ngay → 200; GET sau 305 s → 403 (chờ chạy nền song song phần còn lại) | Job "Mini-app Smoke" | SECURITY | — | Revert | S | CI xanh |
| W3-07 | Core | WP22-02 (#214), dòng 8 | Audit che dữ liệu hộ: thêm ca DELETE; probe qua đường sản phẩm | `apps/web/src/__tests__/db/audit-redaction-postgres.integration.test.ts`; `release-auth.spec.ts` (sửa hộ, đặt ngân hàng qua `app/api/households/[id]/bank/route.ts`, rồi `psql` đọc `audit.events`) | W3-03 | DELETE: `_redacted_changed` rỗng, không giá trị gốc; qua web: `old_data/new_data` chỉ có `<redacted>`; `audit.verify_chain()` sạch | Job "Database Integration Tests" + workflow W3-01 | PII | — | Revert | S | Run xanh |
| W3-08 | Core | WP01-03 (migration dry run/rollback), dòng 19, 8c | Diễn tập nâng cấp 1.45.0 → 1.46.0 → 1.45.0 theo Upgrade notes của CHANGELOG | job thứ hai trong `release-acceptance.yml`; kéo image `ghcr.io/maiychrus25/opentea-dx-os-*:1.45.0` (đã publish) rồi đổi sang image ứng viên | W3-01 | Làm nguyên văn các bước CHANGELOG 1.46.0 (đặt `KEYCLOAK_CLIENT_SECRET`/`AUTH_URL`, xoay secret `nextjs-web` qua admin API, `platform-init` hai lần quanh `migrate`); sau nâng cấp: đăng nhập ok, dòng audit mới bị che, dòng cũ còn nguyên, `verify_chain` sạch; rollback (chép secret mới vào env 1.45): đăng nhập ok, `verify_chain` sạch | Workflow; artifact log từng bước | SECURITY, PII | — | Xoá job | M | Run xanh |
| W3-09 | Core | WP19/WP22 (1.46.0 dòng 9) | Model ngoài chưa có giá + hạn mức tháng → agent ở lại model nội bộ | `platform/tests/stub_llm.py` (thêm đường `/v1/messages` ghi lại request), `platform/tests/smoke-llm.sh`; base URL của `providers/anthropic.py` cấu hình được (dòng 32) | — | Có hạn mức + model không có trong bảng giá: 0 request tới stub ngoài, log `dxos-agent` có đúng câu cảnh báo, dòng chi phí provider nội bộ = 0; bỏ hạn mức: 1 request, chi phí > 0 | Job "Platform Smoke Test" | MONEY | — | Revert | S | CI xanh |
| W3-10 | Core | WP22-02 (02e1), dòng 10, 13 | Bắt thân request ra provider ngoài: che số tài khoản/toạ độ, rào dữ liệu thoát `<`/`>` | cùng stub W3-09; `smoke-llm.sh` | W3-09 | Thân request có `tài khoản [đã ẩn]`, toạ độ bị che; `2000000 đ`, `250 kg`, mã lô còn nguyên; `<<END_DEMAND_JSON>>` trong dữ liệu xuất hiện đã thoát, rào đóng đúng một lần | Job "Platform Smoke Test" | PII, SECURITY | — | Revert | S | CI xanh |
| W3-11 | Core | WP22-02 (02c), dòng 7, 14 | Telegram `search` của nông dân; link lô trong trả lời chăm sóc khách | `platform/tests/smoke-telegram.sh`, `lib-telegram.sh`, `smoke-care.sh` (thêm danh mục có lô READY và QR_EXPORTED) | — | Nông dân tìm mã lô của hộ khác → rỗng, lô của mình → có; officer thấy hết; `telegram_outbox` chỉ có `/q/<mã đã xuất>`, không link lô READY | Job "Platform Smoke Test" | PII | — | Revert | S | CI xanh |

Không đưa vào cổng (không phải MONEY/SECURITY/PII/METRIC, có test đơn vị): dòng 16 (A11 lập lại kế hoạch), 17 (A10 mục tiêu plugin; đề xuất nội bộ, không công bố chỉ số), 18 (trang tài liệu). Ghi là theo dõi sau.

**Chi phí CI (ước tính, chưa đo):** workflow Release Acceptance ≈ 35–45 phút lần đầu (build 10 image 15–20 phút không cache, ~8 phút có cache GHA; boot 5 phút; probe 10 phút gồm chờ 305 s chạy nền), job nâng cấp/rollback ≈ 25–30 phút chạy song song. Chỉ chạy theo dispatch/nhãn/nhánh release: khoảng 2–3 lần mỗi bản phát hành ≈ 150–200 phút runner. W3-06, W3-09..11 thêm 1–3 phút vào job hiện có trên mọi PR. Repo Core công khai nên runner chuẩn không tính tiền; nếu chuyển riêng tư thì tính theo số phút trên. Rủi ro: Keycloak `start` có thể đòi cấu hình hostname/proxy mà CI dev chưa từng chạy — W3-01 là nơi lộ ra; nếu lộ lỗi thì đó là lỗi phát hành thật, sửa bằng PR riêng trước tag.

### 0.3 Checklist Release Gate v1.46.0

| # | Phải xanh | Trên commit | Bằng chứng |
|---|---|---|---|
| 1 | CI Quality Gate đủ mọi job, sự kiện `push` | SHA ứng viên trên `main` (merge commit, không phải đầu PR); chạy lại job đỏ do hạ tầng (vd Sector Acceptance kéo quay.io ở run 47024845838) | URL run |
| 2 | Release Acceptance (W3-01..05, W3-07) và job nâng cấp/rollback (W3-08) | cùng SHA | URL run + artifact log |
| 3 | Probe stack dev W3-06, W3-09..11 | cùng SHA (nằm trong #1) | dòng PASS trong log |
| 4 | Docker Publish `edge` thành công | cùng SHA | URL run, digest |
| 5 | `package.json` 1.46.0, mục CHANGELOG `[1.46.0]`, `scripts/release-notes.sh 1.46.0`, `node scripts/check-docs.js` sạch, dòng phiên bản `SYSTEM_DOCUMENTATION.md` | cùng SHA | log lệnh |
| 6 | Evidence matrix cập nhật: mọi dòng MONEY/SECURITY/PII có dòng PASS stack thật; review độc lập các PR W3-01..11 | — | file matrix + link review |
| 7 | Tech Lead cắt tag `v1.46.0` trên SHA ở #1 sau khi báo chủ dự án | — | tag |
| 8 | Sau tag: `release.yml` xanh, rồi Release Acceptance chạy chế độ **pull** trên image `1.46.0` đã publish (digest khác image CI vì build lại) — đây là cổng cho mọi lần deploy, không phải cho tag | tag `v1.46.0` | URL run, digest vào manifest |

Việc ngoài CI vẫn là của chủ dự án: xoay secret, xoá tài khoản demo, bật cấu hình mới trên các cài đặt đang chạy (CHANGELOG 1.46.0).

---

## A. Ưu tiên A — WP01-03 tích hợp Workspace (repo UI)

Hiện trạng đỏ (run 46998686010, chỉ 3 job đỏ): (1) 84 ca `visual/screens.spec.ts:333-335` không thấy nút `getByRole('button', { name: /^Giao diện:/ })` ở 390 px (Browser Smoke Core và Store & Apps); (2) Sector Acceptance `story/lychee-orchard.spec.ts:153` qua `helpers/app-kit.ts:57-64` `expectNoOverflow`: khung mini-app `scroll 332 > inner 326`. Cả hai là **điểm 3** của danh sách 35 điểm, **còn mở** theo quy tắc đọc.

| ID | Repo | Task | Phạm vi | File/khu vực | Phụ thuộc | Acceptance criteria | Test + bằng chứng | Nhãn | Cờ | Rollback | Cỡ | Cổng / trạng thái |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| W3-12 | UI | WP01-03 | Không tràn ngang khi mở mini-app ở 390 px | `components/layout/WorkspaceShell/WorkspaceShell.module.css` (`@media (max-width: 800px)` dòng 2197: cửa sổ `left/right: 10px`; 520 px dòng 2390), có thể `components/features/apps/MiniAppFrame.module.css` | — | `expectNoOverflow` xanh cho mọi spec mini-app ở 390; desktop 1280 không đổi | `lychee-orchard.spec.ts`, `screens.spec.ts` 390/1280 sáng/tối; Jest `MiniAppFrame.test.tsx` | — | — | Revert commit trên nhánh tích hợp (thêm commit, không viết lại) | S | Build ngay — Tech Lead 2026-12-03: sửa lỗi theo hợp đồng test sẵn có của Core (`expectNoOverflow`, `screens.spec.ts:333`) mà Workspace phải đạt (ADR 0007); vị trí trên thanh hệ thống nằm trong kiến trúc v4 (quyết định 8). Câu hỏi điểm 3 vẫn mở cho các thay đổi bố cục khác. |
| W3-13 | UI | WP01-03 | Nút đổi sáng/tối trên thanh hệ thống ở điện thoại | `WorkspaceShell.tsx` (`<header className={styles.systemBar}>` dòng 887), dùng lại `components/ui/ThemeToggle/ThemeToggle.tsx` (nhãn "Giao diện: …"), CSS 800/380 px | — | 84 ca 390 xanh: nút thấy được, nằm trong màn hình, không đè nút khác; Trung tâm điều khiển và Spotlight `action:theme` vẫn chạy | `screens.spec.ts`, `__tests__/design/ThemeToggle.test.tsx` | — | — | Revert | S | Build ngay — Tech Lead 2026-12-03: sửa lỗi theo hợp đồng test sẵn có của Core (`expectNoOverflow`, `screens.spec.ts:333`) mà Workspace phải đạt (ADR 0007); vị trí trên thanh hệ thống nằm trong kiến trúc v4 (quyết định 8). Câu hỏi điểm 3 vẫn mở cho các thay đổi bố cục khác. |
| W3-14 | UI | WP01-04 / WP22-02 | Gỡ mật khẩu demo viết cứng và các chip `_dn` khỏi màn đăng nhập (xem §B) | `app/(auth)/login/_components/login-form.tsx` (dòng 20-31, 90-91, 109 theo WP01-04 M11) | — | xem §B | xem §B | SECURITY | — | — | S | Build ngay; nằm trên đường găng của WG-PROD |
| W3-15 | UI | WP01-03 | Nhánh `integrate/core-1.46.0`: một commit squash `git diff v1.45.0 <đầu integrate/core-1.45.0>` lên tag `v1.46.0` (ADR 0007 §3), giải xung đột | nhánh mới repo UI; workflow kế thừa từ Core gồm `release-acceptance.yml` | tag `v1.46.0` (RG-1.46), W3-12..14 | CI xanh đủ job; Release Acceptance xanh trên image UI; danh mục file ở điểm móc khớp ADR 0007 §2 (`git diff --name-only v1.46.0..HEAD -- apps/web/src`) | CI repo UI | SECURITY | — | Giữ `integrate/core-1.45.0`; không force-push | M | WG-INT |
| W3-16 | Core | WP01-03 (ADR 0007 qđ 4) | Release manifest: cặp (Core tag, UI SHA), digest image, phiên bản schema/plugin, giá trị mọi cờ (`DXOS_LABS`, cờ demo, cờ bảo mật §C), môi trường | mới `scripts/release-manifest.sh` (chưa có: `scripts/` chỉ có `package-release.sh`, `release-notes.sh`); gọi từ `release-acceptance.yml` | W3-01 | JSON sinh từ `docker inspect` + env; artifact của mọi run Release Acceptance; kiểm khoá bắt buộc bằng test script | `platform/tests` (pytest script) + workflow | — | — | Revert | S | Review |
| W3-17 | Core (docs bằng chứng) | WP01-03, U13 | Biên bản Mobile 390: ảnh chụp CI 390 sáng/tối + kiểm trên thiết bị thật (iOS Safari, Android Chrome, 390×844) cho 4 vai: đăng nhập, phiếu cân, xem quyết toán, mở một mini-app | mới `docs/masterplan/wave3/evidence/mobile-390-<SHA>.md` | W3-15 | Không tràn ngang, không đè chữ, sáng/tối nhất quán; ghi SHA cặp | Thiết bị thật cần người (QA/chủ dự án): **EXTERNAL** | — | — | — | S | WG-MOB |
| W3-18 | UI | WP01-04 (demo-off) | Bộ test chế độ production 14 ca theo WP01-04 mục "Test chế độ production" (mỗi mock một ca, đi qua đường vào E1-E4) + e2e Release Acceptance với cờ demo trống: không "Dữ liệu minh họa", không chip tài khoản demo | mới `__tests__/components/WorkspaceShell.production.test.tsx`; `tests/e2e/release/` | W3-15 | Bước 0: chạy trên `f0800669`, ghi lại ca đỏ (bằng chứng cho quyết định). Merge chỉ cùng PR §B làm chúng xanh (không merge test đỏ, không skip) | Jest + workflow | SECURITY | — | Revert | S-M | Viết được ngay (quyết định 2 gọi tên test Demo-off); merge chờ §B → WG-DEMO-OFF |

---

## B. Ưu tiên B — WP01-04 tách demo/real

Theo quy tắc đọc, cờ `DXOS_WORKSPACE_DEMO`, dải băng, cho bật demo trên máy thật, khoá prefs và "shell không đường ghi" (điểm 32-35) **còn mở**. Quyết định 2 chỉ gọi tên: Workspace không lên production trước test tích hợp, Mobile, Demo-off. Build được ngay: W3-14, W3-22 (Tech Lead), W3-23.

| ID | Repo | Task | Phạm vi | File/khu vực | Phụ thuộc | Acceptance criteria | Test + bằng chứng | Nhãn | Cờ | Rollback | Cỡ | Cổng / trạng thái |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| W3-14 | UI | WP01-04 M11 (điểm 2, lỗi bảo mật sửa theo quyết định 7) | Xoá chuỗi mật khẩu và 4 chip `_dn` (không có trong realm Core); thêm kiểm tự động | `login-form.tsx`; mở rộng job "REUSE & Secret Scan" hoặc Jest quét `apps/web/src` không chứa nhãn "Mật khẩu:" kèm giá trị | — | Không còn chuỗi mật khẩu trong cây nguồn; chip `_tc` giữ (chờ quyết cờ); kiểm tự động đỏ nếu chuỗi quay lại | Jest + job secret scan | SECURITY | — | Không revert (sẽ công bố lại bí mật) | S | Build ngay. Lưu ý: lịch sử git vẫn giữ giá trị (ADR 0007 cấm viết lại nhánh đã publish) nên **xoay mật khẩu ở mọi nơi đã chạy demo với giá trị đó là việc của chủ dự án** (điểm 2) |
| W3-19 | UI + Core | WP01-04 | Cờ `DXOS_WORKSPACE_DEMO` (đọc động, `lib/workspace-demo.ts` theo mẫu `lib/labs.ts`), prop `demo` từ 4 layout và `login/page.tsx` (`force-dynamic`), hộp demo chỉ khi bật, dải "Chế độ trình diễn" | UI: `AppShell.tsx`, `app/{manager,officer,farmer,accountant}/layout.tsx`, `login/page.tsx`, `login-form.tsx`; Core: `.env.example`, `docker/docker-compose.demo.yml` (`web.environment`), `docs/dev-setup.md` (cạnh `DXOS_LABS` dòng 61-63) | W3-14 | Cờ trống → không hộp demo, không dải; `1` → có cả hai; đổi biến không cần dựng lại image | Ca M11 + "demo=true keeps every sample screen" của W3-18 | SECURITY | `DXOS_WORKSPACE_DEMO`, mặc định tắt; chỉ chủ dự án bật, chỉ ở môi trường trình diễn | Bỏ biến, tạo lại container `web` | S-M | **CẦN QUYẾT (điểm 32, 33):** "Duyệt cờ `DXOS_WORKSPACE_DEMO` mặc định tắt, đọc ở máy chủ lúc chạy? Có cho bật trên máy chứa dữ liệu thật không, và khi bật có bắt buộc dải 'Chế độ trình diễn' không?" |
| W3-20 | UI | WP01-04 M1-M5, M8, M10 | Khi cờ tắt: ô `home` lấy từ catalog, chặn `openAppWindow` cho `files/members/agent/store`, `sanitizeWindows` bỏ chúng, Spotlight bỏ "Bản mẫu", dữ liệu mẫu dời sang `workspace-demo-data.ts`, app lõi mở route thật | `WorkspaceShell.tsx`, `WorkspaceApps.tsx`, `workspace-app-catalog.ts`, `workspace-prefs.ts` | W3-19 | 14 ca W3-18 xanh; Dock/Launcher/Spotlight vẫn mở route thật; màn khoá không đổi | W3-18 + `WorkspaceShell.test.tsx` hiện có | — | dùng W3-19 | Đặt cờ `1` | M | **CẦN QUYẾT (điểm 35):** "Shell v1 không có đường ghi dữ liệu — mở trang Core thật thay cho cửa sổ mẫu — duyệt không?" |
| W3-21 | UI | WP01-04 Bảng 2 | Khoá prefs theo `userId`+`htxCode`+`role`, bỏ khoá cũ chứa tên hiển thị; không lưu `installedDemos/decisions/readAll` khi cờ tắt; đăng xuất chỉ xoá phần demo | `workspace-prefs.ts`, `signout-action.ts` | W3-19 | Ca "separates preferences of two accounts with the same display name", "ignores demo fields stored by an older build" xanh; ghi chú theo `userId` còn nguyên | Jest | PII (tên người trong khoá lưu trữ) | — | Revert (mất bố cục lần đầu, chỉ giao diện) | S | **CẦN QUYẾT (điểm 34):** "Lưu tuỳ chọn theo người + HTX + vai, bỏ khoá cũ không di trú, đăng xuất chỉ xoá dữ liệu demo — duyệt không?" |
| W3-22 | UI | WP01-04 Bảng 1b | Xoá mã chết X1-X3 (chuông giả, `NotificationsPanel`/`SAMPLE_NOTIFICATIONS`, tên HTX dự phòng "HTX Tân Cương") | `WorkspaceShell.tsx`, `WorkspaceOverlays.tsx`, `LockScreen.tsx` | — | Không đổi gì người dùng production thấy; ca "no fake bell without notifications route" xanh | Jest | — | — | Revert | S | Build ngay (Tech Lead: không đổi hành vi production; ruling R4) |
| W3-23 | Core | WP01-04 Bảng 4, PF-17 | Sửa đường dẫn hỏng trong tài liệu: D7 (`docs/project-context.md:115`), D8 (`docs/dev-setup.md:67`), D11 (`DESIGN.md:332` khoá lưu trữ) | các file trên | — | `node scripts/check-docs.js` sạch; script kiểm đường dẫn của WP01-04 báo 0 | docs-check | — | — | Revert | S | Build ngay. D1-D5 (phiên bản, route/role, bảng route×role) chờ tag 1.46.0 và owner tài liệu (điểm WP01-04 mở 5) |

---

## C. Ưu tiên C — WP22-02 phần còn lại (Core)

Quyết định 7 gọi tên: MFA, step-up authentication, phân loại dữ liệu, giới hạn URL, bảo vệ dữ liệu công khai, pilot không gửi tài liệu nội bộ nguyên văn/PII sang LLM ngoài. Mọi chi tiết ngoài các tên đó (danh sách vai, độ dài mật khẩu, thông báo, mặc định "Mật", hậu tố tên tệp) là **cách đọc Tech Lead** hoặc **CẦN QUYẾT** như ghi từng dòng.

| ID | Repo | Task | Phạm vi | File/khu vực | Phụ thuộc | Acceptance criteria | Test + bằng chứng thật | Nhãn | Cờ | Rollback | Cỡ | Cổng / trạng thái |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| W3-24 | Core | WP22-02 02a (G-01) | Luồng `browser` tuỳ biến: OTP bắt buộc khi user có vai `platform_admin`/`manager`/`accountant` (`conditional-user-role`); farmer/officer tuỳ chọn; e2e/demo đăng nhập vai tiền bằng secret TOTP cố định **chỉ ở realm dev** | `docker/keycloak/realm-agrimarket.json`, sinh `production/realm-agrimarket.json` qua `scripts/realm-production.py`; `platform/tests/test_realm_policy.py` (đổi `test_totp_is_optional_for_every_demo_user` dòng 108); helper đăng nhập e2e | W3-01 | `test_money_roles_require_totp` xanh; Release Acceptance: manager trên realm production bị đòi OTP, farmer thì không; mọi e2e/smoke đăng nhập demo vẫn xanh | pytest + workflow W3-01 (probe mới) | SECURITY | Không phải cờ env: realm chỉ nhập lần đầu, cài đang chạy chỉ đổi khi chủ dự án làm tay theo hướng dẫn | Cài mới: revert realm; cài cũ: tắt bước OTP trong admin console | M | Build được (MFA được gọi tên). Danh sách 3 vai là cách đọc Tech Lead (điểm 7). Áp vào cài đang chạy: SG-MFA = W3-25 đạt + PO duyệt |
| W3-25 | Core | WP22-02 02a | Runbook: tạo `platform_admin` + gán TOTP; **đặt lại TOTP cho tài khoản thật**; diễn tập trên stack phát hành | `README.md` (mục bản phát hành ~385-394), `docs/dev-setup.md` (69-77); probe trong `release-acceptance.sh` | W3-24 | Runbook chạy nguyên văn trong workflow: user mất thiết bị được đặt lại và đăng nhập lại | workflow W3-01 | SECURITY | — | Revert docs | S | SG-MFA |
| W3-26 | Core | WP22-02 02a | Mật khẩu nhân viên ≥ 10 ký tự, không trong danh sách yếu, `temporary: true`; một hàm dùng chung cho `members/invite` và `platform/htx` | `app/api/members/invite/route.ts`, `app/api/platform/htx/route.ts`, `domain/auth/weak-pin.ts`, `infrastructure/db/auth/keycloak-admin.adapter.ts` | W3-24 | `invite refuses a weak staff password`; `platform admin cannot create a manager with a weak password`; PIN nông dân không đổi | Jest + probe W3-03 mở rộng | SECURITY | — | Revert | S | **CẦN QUYẾT (điểm 7, phần mật khẩu):** "Mật khẩu nhân viên tối thiểu 10 ký tự và là mật khẩu tạm buộc đổi lần đầu — duyệt không?" (quyết định 7 chỉ gọi tên MFA) |
| W3-27 | Core | WP22-02 02b (G-02) | Step-up phía máy chủ: `PUT households/[id]/bank`, `POST settlements/[id]/close`, `POST settlements/[id]/lines/[lineId]/payout` đòi `authTime` trong N phút, dùng lại `ReauthRequiredError` của `application/agent/autopilot/AutopilotService.ts` | 3 route trên, `lib/api/tenant.ts` hoặc helper `requireRecentAuth` cạnh đó | — | Khi cờ bật: `authTime` cũ → 401 `REAUTH_REQUIRED`, không ghi gì; mới → như cũ; cờ tắt: không đổi | Jest (`ledger-routes.test.ts`, `settlement-routes.test.ts`) + Release Acceptance: kế toán đăng nhập > N phút bị đòi xác thực lại, sau xác thực lại ghi chi được | MONEY, SECURITY | `DXOS_MONEY_STEP_UP`, mặc định tắt; chủ dự án bật sau SG-STEPUP | Tắt cờ | S-M | Build được (step-up được gọi tên). N=15 là đề xuất Tech Lead, PO có thể đổi. SG-STEPUP = W3-27 + W3-28 + thử với kế toán tại trạm cân (EXTERNAL) |
| W3-28 | Core | WP22-02 02b | Hộp thoại xác thực lại ở thao tác tiền (đăng nhập lại Keycloak với `max_age`, quay về đúng màn) | thành phần quyết toán/ngân hàng trong `components/features/ledger/` | W3-27 | Lỗi `REAUTH_REQUIRED` mở hộp thoại, không mất dữ liệu đã nhập; desktop + 390 px, sáng/tối | Jest UI + e2e (stack dev) | MONEY | dùng `DXOS_MONEY_STEP_UP` | Tắt cờ | M | Cần thiết kế UX trước (WP22-02 ghi chú M-8); thiết kế theo Design System (quyết định 8) |
| W3-29 | Core | WP22-02 02b | Thông báo chủ hộ khi đổi tài khoản ngân hàng (4 số cuối) + `_redacted_last4` trong audit | `03-audit-triggers.sql`, bảng `notifications` có sẵn | W3-27 | — | — | MONEY, PII | — | — | S-M | **CẦN QUYẾT (điểm 8, phần thông báo):** "Khi đổi số tài khoản: gửi thông báo cho chủ hộ và giữ 4 số cuối trong audit — duyệt không?" (quyết định 7 chỉ gọi tên step-up) |
| W3-30 | Core | WP22-02 02f (G-04 phần 2) | Bảng `core.document_labels` (thêm-không-phá), một hàm `levelOf(key)` ở `domain/document/`, áp ở `app/api/documents/url` và `ChatbotUseCase.collectFiles`; `Certificates/` là PUBLIC có sẵn; giữ `.ai-ignore` | Prisma migration mới; `domain/document/*`; `app/api/documents/url/route.ts`; `application/chatbot/ChatbotUseCase.ts` | — | Cờ tắt: hành vi y như hôm nay (test hồi quy); cờ bật: `a CONFIDENTIAL pdf never reaches the prompt`, `documents/url refuses a SECRET file to officer` | Jest + DB integration (migration lên/xuống) + Release Acceptance khi cờ bật | SECURITY, PII | `DXOS_DOC_CLASSIFICATION`, mặc định tắt | Tắt cờ; `DROP TABLE core.document_labels` | M | Build được (phân loại được gọi tên; schema đi Core theo ADR 0007). **Bật cờ CẦN QUYẾT:** điểm 10 ("tệp chưa gắn nhãn coi là Mật khi bật") và điểm 16 pháp lý (bảng 4 cấp, chủ dữ liệu) |
| W3-31 | Core | WP22-02 02f | Route + UI tối thiểu để manager gắn nhãn tệp (không có thì bật cờ làm tài liệu biến mất khỏi AI) | `app/api/documents/` (route mới), trang `manager/documents` | W3-30 | Chỉ manager gắn; mỗi lần đổi ghi audit; desktop + 390 | Jest + e2e dev | SECURITY | dùng `DXOS_DOC_CLASSIFICATION` | Tắt cờ | M | Như W3-30 |
| W3-32 | Core | WP22-02 02e2 (G-03) | Công tắc cứng "không LLM ngoài": chatbot web không gửi đoạn tài liệu hay snapshot HTX tới Groq | `application/chatbot/ChatbotUseCase.ts` (84-98, 171, 307, 314), `application/chatbot/passages.ts` | — | Công tắc tắt (mặc định): có `GROQ_API_KEY` vẫn 0 request ra ngoài, dùng Ollama nội bộ; `sends no document passage to the Groq client` | Jest + probe egress (stub W3-09) trên stack dev | PII, SECURITY | `DXOS_EXTERNAL_LLM`, mặc định tắt; **không ai bật trong pilot** (quyết định 7) | — (tắt là trạng thái an toàn) | S | Build được (quyết định 7 gọi tên). Một công tắc duy nhất, phối hợp WP11-02 (WP22-02 §3.3) |
| W3-33 | Core | WP22-02 02e2 | Agent: provider ngoài bị từ chối khi `DXOS_EXTERNAL_LLM` tắt, dù HTX đã cấu hình | `platform/agent/dxos_agent/providers/base.py` (169) | W3-32 | 0 request tới base URL ngoài; log ghi lý do; A7/A13 vẫn trả lời bằng model nội bộ | pytest + probe W3-09/10 | PII | như W3-32 | — | S | Build được |
| W3-34 | Core | WP22-02 02e2 | n8n `workflows/bulletin-synthesis.json` (gọi `api.groq.com`, dòng 78) không chạy hoặc dùng model nội bộ khi công tắc tắt | `workflows/bulletin-synthesis.json` | W3-32 | Import workflow với công tắc tắt: không node nào gọi host ngoài | test tĩnh trên JSON (`platform/tests`) | PII | như W3-32 | Revert | S | Build được |
| W3-35 | Core | WP22-02 02h2 (G-10) | TTL URL tải tài liệu 900 s (từ 3600) | `infrastructure/storage/minio-document.adapter.ts` (`expiresIn = 3600` dòng ~81) | — | `documents/url` trả URL 900 s; chứng nhận công khai giữ 3600 s; UI lấy URL mới khi hết hạn | Jest + probe `X-Amz-Expires=900` trong Release Acceptance | SECURITY | — | Revert | S | Build được (giới hạn URL được gọi tên); 900 s là đề xuất Tech Lead |
| W3-36 | Core | WP22-02 02h2 | Hậu tố ngẫu nhiên tên khoá upload (chống ghi đè cùng tên), POST policy khoá loại/kích thước | `application/document/generate-document-upload-url.usecase.ts` | — | — | — | SECURITY | — | — | S-M | **CẦN QUYẾT (điểm 13, nửa sau) + duyệt UX:** "Thêm hậu tố ngẫu nhiên vào tên tệp tải lên (tên hiển thị trong cây P.A.R.A đổi), hay từ chối khi trùng tên?" |
| W3-37 | Core | WP22-02 02i(b) (G-11) | Chỉ lô `QR_EXPORTED` ở trang công khai `/htx/<code>`; A13 không nêu mã lô `READY` | `app/htx/[htx_code]/page.tsx:37`, `application/care/grounding.ts` | — | `htx page lists only exported lots`; `care grounding gives no code for a READY lot`; nút "Liên hệ" còn (`care-entry-button.test.tsx`) | Jest + probe ẩn danh trong W3-04 mở rộng | PII, SECURITY | — | Revert | S | Build được (bảo vệ dữ liệu công khai được gọi tên) |
| W3-38 | Core | WP22-02 02d (G-05) | Gói bằng chứng tôn trọng `public_show_names` (`publicView` trước `signEvidenceBundle`) | `application/lineage/LineageRecallUseCase.ts:46-52`, port `LineageReader`, repo Prisma tương ứng | — | `bundle hides person names when the cooperative hides them`; chữ ký vẫn xác minh, `evidence_sha256` trang QR không đổi | Jest + Release Acceptance tải bundle, kiểm không có tên | PII | — | Revert | S | Build được, cách đọc Tech Lead: `public_show_names` là thiết lập dữ liệu công khai. Bản đầy đủ `?names=1` cho manager: **CẦN QUYẾT** "Có bản đầy đủ tên cho kiểm toán nội bộ không, ai nhận?" — không build |

**Không build (stub cần quyết định, không có PR):**

| Mục | Câu hỏi | Ai quyết |
|---|---|---|
| WP22-02 #6 / điểm 11 (G-08 dòng audit cũ) | "Pilot chạy trên CSDL mới (kiểm `count(*)` hộ trong `audit.events` trước go-live) hay tái chuỗi?" | PO + pháp lý |
| WP22-02 #7 (G-07 phạm vi che audit ngoài `households`) | "Che những bảng/cột nào (toạ độ, GPS, tên khách, liên hệ HTX; giữ `performed_by`)?" | PO |
| WP22-02 #9 / điểm 12 (G-12 quyền đọc rộng) | "Kế toán bỏ SĐT hộ, cán bộ bỏ số tiền — sau khi UX xác nhận?" | PO + UX |
| Điểm 16 (pháp lý), 30 (tạm giữ vs yêu cầu xoá), 31 (số năm lưu) | theo WP22-01 §4.10, WP07-01 | Pháp lý / chủ dự án |

---

## D. Ưu tiên D — chỉ phác (đều GATED)

| Task | Một dòng | Trạng thái / cổng mở |
|---|---|---|
| WP16-03 | MetricRegistry/MetricReader chạy song song (dual-run) với chỉ số hiện hành, đối soát số tiền/khối lượng, không chuyển chỉ số (METRIC) | GATED: WG-PROD (WP01-03) + G2; điểm 19, 20, 22 còn mở |
| WP05-02 | Dùng lại `StaffTaskService`: nguồn, kết quả, hạn, chuyển giao, audit, chặn trái quyền (MONEY ở kiểm soát hai người) | GATED: WG-PROD (WP01-03) + G3; điểm 17, 18 còn mở |
| WP07-02 | Phiên bản bất biến, archive, con trỏ SOP hiện hành, phạm vi RAG theo nhãn W3-30 | GATED: WP22-02 (W3-30) + G3; retention/legal hold (điểm 29, 30, 31) chưa thẩm định |
| WP04-03 | Sửa vitality: không tự 95 khi không có giao dịch, trạng thái tin cậy, cờ (METRIC) | GATED: WP04-02, WP17-02, WP01-03 + G2 |
| WP03-03 | Mini-DTI | GATED: WP02-03 (EXTERNAL, cần người dùng thật) |

---

## Ghi chú ngắn

- Mỗi PR: test viết trước, `docs-check` và `SYSTEM_DOCUMENTATION.md` cùng commit khi đổi hành vi/giới hạn/cờ, dòng timeline `docs/timelines/YYYY-MM-DD.md`; không Done khi chỉ có code: Done = PR merge + CI xanh trên SHA merge + bằng chứng stack thật cho nhãn MONEY/SECURITY/PII/METRIC + review độc lập.
- PR §0 không đổi sản phẩm; nếu probe lộ lỗi, sửa bằng PR riêng trước tag (không nới probe).
- PR repo UI là commit thêm lên nhánh tích hợp (không viết lại); thay đổi file Core ở điểm móc phải có trong danh mục ADR 0007 §2. Mọi thay đổi Core (cờ trong `.env.example`, compose, schema nhãn, manifest) đi Core trước rồi tới UI qua nhánh tích hợp kế tiếp.
- Cờ mới: `DXOS_WORKSPACE_DEMO` (chờ quyết), `DXOS_MONEY_STEP_UP`, `DXOS_DOC_CLASSIFICATION`, `DXOS_EXTERNAL_LLM`; tất cả mặc định tắt, đọc lúc chạy theo mẫu `lib/labs.ts`, ghi vào manifest W3-16.

**Đường găng:** W3-01 → W3-02..08 (+ W3-06, 09-11 trên stack dev) → RG-1.46 → Tech Lead tag `v1.46.0` → acceptance chế độ pull → W3-12, W3-13 + W3-14 → W3-15 `integrate/core-1.46.0` xanh (WG-INT) → [quyết điểm 32-35 → W3-19..21 + W3-18 xanh (WG-DEMO-OFF)] → W3-17 thiết bị thật (WG-MOB) → WG-PROD → Workspace production.

## Câu hỏi cho chủ dự án

Mỗi câu chặn một PR. Trả lời "đồng ý" là duyệt đề xuất; có thể trả theo số.

1. **Cờ demo của Workspace (điểm 32, 33).** Thêm cờ `DXOS_WORKSPACE_DEMO`, mặc định tắt, đọc lúc máy chủ chạy. Khi bật thì luôn có dải "Chế độ trình diễn". Có cho bật trên máy chứa dữ liệu thật không? Đề xuất: duyệt cờ, bắt buộc có dải, và chỉ bật trên máy trình diễn, không bật trên máy có dữ liệu thật. (W3-19)
2. **Shell v1 không có đường ghi dữ liệu (điểm 35).** Khi cờ demo tắt, các cửa sổ mẫu mở trang Core thật. Đề xuất: đồng ý. (W3-20)
3. **Tùy chọn giao diện lưu theo người + HTX + vai (điểm 34).** Bỏ khóa cũ chứa tên hiển thị và không di trú; đăng xuất chỉ xóa dữ liệu demo. Đề xuất: đồng ý. (W3-21)
4. **Mật khẩu nhân viên.** Tối thiểu 10 ký tự, không nằm trong danh sách yếu, là mật khẩu tạm phải đổi ở lần đăng nhập đầu. PIN nông dân giữ như cũ. Đề xuất: đồng ý. (W3-26)
5. **Đổi số tài khoản ngân hàng của hộ.** Gửi thông báo cho chủ hộ, và audit giữ 4 số cuối. Đề xuất: đồng ý. (W3-29)
6. **Tên tệp tải lên trùng nhau.** Cách a: thêm hậu tố ngẫu nhiên, nên tên hiển thị trong cây P.A.R.A sẽ đổi. Cách b: từ chối khi trùng tên. Đề xuất: b, vì người dùng thấy rõ lý do. (W3-36)
7. **Gói bằng chứng bản đầy đủ tên (`?names=1`) cho kiểm toán nội bộ.** Có cần không, và ai được nhận? Đề xuất: chưa làm trong pilot. (W3-38 phần sau)
8. **Bật cờ phân loại tài liệu.** Khi bật, tệp chưa gắn nhãn được coi là Mật (điểm 10). Phần cơ chế em làm với cờ tắt. Việc bật cờ chờ thẩm định pháp lý bảng 4 cấp (điểm 16).

Cách đọc của Tech Lead, anh có thể đổi:
- MFA bắt buộc cho `platform_admin`, `manager` và `accountant`.
- Step-up cho thao tác tiền nếu lần đăng nhập gần nhất đã quá 15 phút.
- URL tải tài liệu sống 900 giây.

Việc của anh (không phải câu hỏi):
- Đổi mật khẩu demo ở mọi nơi đã chạy demo. Mật khẩu viết cứng vẫn còn trong lịch sử git công khai của repo UI.
- Triển khai lên production: chỉ sau WG-PROD và khi anh duyệt. Tag v1.46.0 thì em cắt khi Release Gate xanh, theo quyết định 2 và quyền phát hành anh đã giao.
