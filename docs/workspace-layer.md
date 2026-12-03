<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Danh mục mã chỉ-Workspace (lớp "Workspace v4" trên Core 1.46.0)

Tài liệu này thực hiện quyết định 2 của [ADR 0007](https://github.com/maiychrus25/OpenCoop-DX-OS/blob/main/docs/adr/0007-core-upstream-workspace-downstream.md): liệt kê mã chỉ có ở repo UI và các **điểm móc** (file của Core mà lớp Workspace được phép sửa). Nhánh `integrate/core-1.46.0` = tag Core `v1.46.0` (`87f5e9ee`) + commit "feat(workspace): carry the Workspace v4 layer onto Core 1.46.0" (squash của `git diff v1.45.0 1d6d1197`, ADR 0007 mục 3). Lệnh kiểm: `git diff --name-status v1.46.0 integrate/core-1.46.0`. Khi Core ra tag mới, danh mục này là danh sách cần đối chiếu: file ở mục A và B ở lại repo UI; file ở mục C là nơi dễ conflict. Bản trước (nhánh `integrate/core-1.45.0`, tag `v1.45.0`) được giữ làm rollback.

## A. File chỉ có ở Workspace (không có ở Core 1.46.0)

**Shell Workspace và giao diện**
- `apps/web/src/components/layout/WorkspaceShell/*` (shell, màn khoá, ứng dụng, lớp phủ, biểu tượng, danh mục app, tuỳ chọn) và `apps/web/src/__tests__/components/WorkspaceShell.test.tsx`, `apps/web/src/__tests__/components/WorkspaceShell.production.test.tsx` (chế độ production, W3-18)
- `apps/web/src/lib/workspace-demo.ts` (cờ `DXOS_WORKSPACE_DEMO`, chặn ở production; W3-19) và test `__tests__/lib/workspace-demo.test.ts`, `__tests__/components/WorkspaceShell.demo-flag.test.tsx`
- `apps/web/tests/e2e/workspace/workspace-scale.spec.ts` (kiểm nút "Tạo lô hàng" và "Gửi chờ duyệt" ở 80% và 100%, 1280x720 và 390x844) và `apps/web/tests/e2e/helpers/workspace-menu.ts` (file mới: helper điều hướng Workspace cho launcher, spotlight và Dock; helper `keycloak-login.ts` của Core được sửa, xem mục C)
- Bộ kiểm thử điều hướng Workspace (W3-15): `apps/web/tests/e2e/workspace/{launcher,dock,spotlight,permissions,roles-and-plugins}.spec.ts` (36 bài) và `apps/web/tests/e2e/workspace/support.ts` (hằng số, đăng nhập và helper cửa sổ dùng chung của năm file)
- `apps/web/public/opencoop-mark.svg`, `apps/web/public/workspace/*.svg`
- `apps/web/src/components/features/agent/AgentNavigation.tsx` và `.module.css` (thanh điều hướng công cụ AI)
- `DESIGN.md` (đã sửa nhiều; file này có ở Core, xem mục C)

**Vitality (sức sống tổ chức)**
- `apps/web/src/domain/vitality/organization-vitality.ts`
- `apps/web/src/application/vitality/GenerateVitalityStrategyUseCase.ts`
- `apps/web/src/infrastructure/db/vitality/{PostgresOrganizationVitalityReader,vitality-services}.ts`
- `apps/web/src/infrastructure/ai/VitalityLlmAdapter.ts`
- `apps/web/src/components/features/vitality/VitalityStrategyPanel.{tsx,module.css}`
- `apps/web/src/app/api/vitality/route.ts`, `apps/web/src/app/api/vitality/strategy-propose/route.ts`
- Test: `__tests__/domain/vitality/organization-vitality.test.ts`, `__tests__/application/vitality/vitality-strategy-usecase.test.ts`
- Lưu ý: `PostgresOrganizationVitalityReader` đọc trực tiếp các bảng Core (`core.htx_profiles`, `platform.chat_sessions`, `platform.agent_proposals`, `platform.app_enablements`, `app_tea.sales_orders`, `app_tea.fresh_leaf_tickets`) và bảng plugin (`app_coop_ledger.*`, `app_tea_shop.orders`, `app_org_hrm.*`, `app_org_erp.fixed_assets`). Đã đối chiếu tên bảng/cột với DDL của Core 1.45.0 bằng đọc tĩnh; Core 1.46.0 không đổi các bảng/cột này (chỉ đổi hàm audit trong `platform/postgres/init/03-audit-triggers.sql`); chưa chạy với cơ sở dữ liệu thật.
- Điểm chỉ từ bằng chứng quan sát (WP04-03): mỗi trụ cột không có bằng chứng cho một số hạng thì `score = null`, `status = no_data`, kèm `reason` (`no_finance_records`, `no_income`, `no_members`, `no_departments`, `no_assets_or_records`, `no_market_activity`, `no_prior_period`, `nothing_decided`). Đã bỏ mọi giá trị mặc định có lợi (tuân thủ 1, tỷ lệ hợp lệ 0.85, thưởng số app, biên 0.15, hằng số phòng ban, tăng trưởng mặc định, tỷ lệ duyệt 0.75, fallback `core.htx_memberships`). Vận hành cần cả tài sản lẫn bản ghi 30 ngày; số app bật không còn là bằng chứng (`hasData` bỏ `enabledAppCount`). Công thức, trọng số, kẹp và ngưỡng status của trụ cột đủ bằng chứng không đổi; khoảng điểm đạt được của Vận hành nay là 15..85 (không còn thưởng app).
- Điểm tổng `overallScore` nằm sau cờ `DXOS_VITALITY_COMPOSITE` (`1`/`true`, mặc định tắt) và chỉ có khi có ít nhất 3/5 trụ cột có bằng chứng; ngược lại là `null`. Snapshot luôn có `coverage { withEvidence, total }`. Điểm bị giữ lại không được gửi cho mô hình ngôn ngữ, không nằm trong `inputHash` và không được ghi vào lý do đề xuất. Dưới 3 trụ cột, trạng thái không bị gán `thriving`/trụ cột yếu nhất mà là `foundational`.
- Lỗi nguồn: `loadOrganizationVitality` trả `{ unavailable: true, reason: 'source_error' }` (có ghi log) thay vì `null`; `GET /api/vitality` giữ 500 `UNAVAILABLE`. Giao diện hiện `Chưa đủ dữ liệu` (không có điểm) và `Không đọc được dữ liệu` (lỗi nguồn). Lỗi theo từng trụ cột trong giao dịch của reader chưa làm. Chưa có kiểm thử Postgres thật cho SQL của reader.

**Trang chỉ có ở Workspace**
- `apps/web/src/app/manager/ai/events/page.tsx` (Luồng sự kiện)
- `apps/web/src/app/manager/ai/workflows/{page.tsx,WorkflowEditor.tsx,WorkflowEditor.module.css,workflow-draft.ts}` (Sơ đồ workflow) và test `manager-outbox`, `manager-workflow-model`, `manager-workflows`
- `apps/web/src/app/htx/[htx_code]/__tests__/page.test.tsx`
- `apps/web/src/__tests__/security/demo-password-guard.test.ts` (chặn chuỗi mật khẩu demo và chip tài khoản `_dn` quay lại trong form đăng nhập, W3-14)

- **Batch 2 (W3-18, W3-20, W3-21):** `apps/web/src/components/layout/WorkspaceShell/workspace-demo-data.ts` (dữ liệu mẫu, chỉ đọc khi cờ `DXOS_WORKSPACE_DEMO` bật; dời từ `WorkspaceApps.tsx` và `workspace-prefs.ts`), `apps/web/src/__tests__/components/WorkspaceShell.account-storage.test.tsx` (hai tài khoản cùng tên, đăng xuất chỉ xoá phần demo, không liệt kê khoá lưu trữ) và `apps/web/src/__tests__/components/WorkspaceShell.demo-band.test.ts` (chiều cao băng demo khớp giữa CSS và `DEMO_BAND_HEIGHT`).

- **Probe demo tắt (W3-18/W3-19):** `apps/web/tests/e2e/release/release-workspace-demo-off.spec.ts` (project `release`): trang đăng nhập và quản lý đã đăng nhập không có dải, hộp hay chip tài khoản demo, không có cửa sổ mẫu từ Launcher, Dock, Spotlight; ô `Tài liệu` mở route thật. Workflow chạy spec này hai lần: cờ trống, rồi sau khi tạo lại container `web` với `DXOS_WORKSPACE_DEMO=1`.

**Plugin chờ đưa lên upstream (ngoại lệ 2a của ADR, hết hạn khi WP14-01/02 quyết định)**
- `miniapps/org-hrm/**`, `miniapps/org-erp/**` (Go, `app.yaml`, migration SQL), cùng hai mục `go vet/test` và hai mục cache `go.sum` trong `.github/workflows/ci.yml`. Cả hai manifest hợp lệ với `manifest.schema.json` của Core 1.45.0 (`dxos validate`; schema không đổi ở 1.46.0, chưa chạy lại). Không thêm việc `org-*` mới tại repo UI.

## B. Thêm Workspace vào hệ thống đăng ký của Core (điểm móc có chủ đích)

Các test bảo vệ của Core buộc mọi route/thư mục mới phải được khai báo; lớp Workspace khai báo như sau:
- `apps/web/src/application/telegram/coverage.ts`: hai dòng `GET /api/vitality`, `POST /api/vitality/strategy-propose` trong nhóm `miniApp` (chỉ web).
- `apps/web/src/__tests__/domain/pack-paths.test.ts`: thêm `vitality` vào `CORE_API`.
- `apps/web/src/domain/agent/strategy.ts`: thêm `VITALITY_GOAL_DEFS` (dạng `GoalDef`, bên cạnh `CORE_GOAL_DEFS`/`TEA_GOAL_DEFS`); không đổi `GoalKey = string` hay `GOAL_KEY_PATTERN` của Core.
- `apps/web/src/lib/navigation/role-menus.ts`: ba dòng menu manager/officer (`Kho tài liệu P.A.R.A`, `Luồng sự kiện`, `Sơ đồ workflow`) và `Bản tin` cho officer; `nav-items.tsx`: thêm biểu tượng `List`, `Workflow`.
- `apps/web/src/lib/apps/app-nav.ts` (2 dòng), `apps/web/src/middleware.ts` (1 dòng).
- `.github/workflows/ci.yml`: hai mục `org-*` (xem mục A) và `push.branches` thêm `"integrate/**"` để mọi nhánh tích hợp chạy đủ cổng CI của Core (quyết định 6 của ADR; trước đó chỉ `main` và PR vào `main` kích hoạt CI).

## C. File của Core mà lớp Workspace đã sửa (rủi ro conflict khi nhận tag Core mới)

- **Shell và bố cục:** `components/layout/AppShell/AppShell.tsx`, `components/layout/Sidebar/Sidebar.tsx`, `app/layout.tsx`, `app/{manager,officer,accountant,farmer}/layout.tsx` (truyền `dashboardTitle`, `userId`, `htxCode` cho `AppShell`), `styles/globals.css`, `public/dxos-app.css` và bản sao `platform/cli/dxos_cli/sdk_data/dxos-app.css` (hai file phải giống nhau; `scripts/sdk-sync.sh --check` sạch).
- **Trang đăng nhập, đăng ký, truy xuất, cửa hàng, nền tảng:** `app/(auth)/{login,register}/*`, `app/unauthorized/*`, `app/q/[lot_code]/*`, `components/features/qr/*`, `app/htx/[htx_code]/*`, `app/page.tsx`, `app/platform/*`.
- **Bảng điều khiển:** `app/{manager,officer,accountant}/dashboard/*`, `components/features/core-dashboard/*`, `components/features/board/*`.
- **Agent/AI (giao diện):** `components/features/agent/{ProposalInbox,AutoLane,AutopilotSection}*`, `app/manager/ai/{page,settings/page}.tsx`, `app/manager/ai/apps/*`, `app/manager/conversations/*`, `app/officer/{ai,conversations,chat}/*`, `components/ui/chat-interface/*`. `ProposalInbox` theo Core (không có prop `labs`); điều hướng "Xưởng mini-app" nằm ở `AgentNavigation` và luôn hiện cho manager (xưởng không còn sau `DXOS_LABS`, theo Core 1.45.0).
- **Cờ trình diễn (W3-19):** `docker/docker-compose.yml` (`web.environment.DXOS_DEPLOYMENT=dev`, giá trị cứng của máy dev; `DXOS_WORKSPACE_DEMO` đi qua `env_file` `docker/.env.local`), `docker/docker-compose.release.yml` (`DXOS_DEPLOYMENT=production` cứng, thắng `env_file`), `docker/docker-compose.demo.yml` (`DXOS_DEPLOYMENT=demo`, `DXOS_WORKSPACE_DEMO=1`), `scripts/release-manifest.sh` (FLAGS thêm `web:DXOS_WORKSPACE_DEMO`, `web:DXOS_DEPLOYMENT`), `platform/tests/test_release_manifest.py` (danh sách ghim của FLAGS), `platform/tests/test_compose_files.py` (ghim giá trị cứng của ba tệp compose), `docker/.env.local.example` (`DXOS_WORKSPACE_DEMO`, mẫu trống), `docs/dev-setup.md` (mục công tắc), `docs/demo-and-qa.md` (đoạn về `make demo-up`), `DESIGN.md` (dải "Chế độ trình diễn"). `AppShell.tsx`, bốn `*/layout.tsx` và `login/page.tsx` nhận prop `demo` (xem các dòng trên).
- **Token (Fix round 1):** `styles/globals.css` giữ `--ws-notif-dot`: `public/dxos-app.css` và bản sao SDK phải khớp từng giá trị với globals.css (test đồng bộ token), và đây là phần hợp đồng CSS của mini-app Workspace, không phải phần thừa của Core. Shell không còn dùng token này sau khi bỏ chuông giả (W3-22).
- **Khác:** `application/apps/forward-to-app.ts` (+ test; proxy mini-app đặt `Cache-Control: no-store`), `components/ui/ThemeToggle/theme.ts`, `components/ui/NotificationBell/*`, các CSS module nhỏ, `README.md`, `README.en.md`, `docs/miniapps.md` (hai đoạn Workspace), `docs/specs/2026-12-02-enterprise-hrm-erp-plugins-design.md` (tài liệu thiết kế org-hrm/erp).
- **Test của Core đã được cập nhật cho khớp giao diện Workspace:** `__tests__/lib/navigation/role-menus.test.ts` (menu manager/officer thật), `proposal-inbox`, `chat-interface`, `forward-to-app`, `role-areas`, `theme-*`, `q-page`, `public-page-data`, `director-board-view`, `htx-pack-switch`, `map-pages`. Bản sao nhỏ trong `login-form.tsx`: gợi ý tài khoản mẫu là `H·P·D·I & Chè` (không dùng từ "Lúa", vì `no-rice-copy.test.ts` của Core cấm).
- **Chat (ngữ cảnh shell, Fix round 1):** `app/manager/chat/page.tsx`, `app/accountant/chat/page.tsx` truyền `workspace={{ htxCode }}` cho `ChatInterface` (chỉ có tác dụng trong shell Workspace).
- **Bản đồ (Fix round 1):** `app/manager/farm-zones/_components/FarmZoneMap.tsx` đặt `zoomAnimation: false` (Leaflet để lại timer chạy sau `remove()` khi cửa sổ đóng). Thiết lập này áp dụng cho mọi bản đồ của component, không chỉ trong shell, nên là thay đổi hành vi ngoài Workspace; ứng viên đưa lên Core bằng PR theo ADR 0007 quyết định 2 (chưa có PR).
- **CSS theo shell (Fix round 1):** `app/manager/farm-zones/FarmZoneReadOnly.module.css`, `app/manager/profile/page.module.css`, `components/features/ledger/ledger.module.css`, `components/features/pesticide/PesticideCatalogue.module.css`, `components/features/schedule/HarvestCalendar.module.css`, `components/features/weighing/weighing.module.css`, `components/layout/AppShell/manager-page.module.css`: thêm quy tắc gắn với `[data-workspace-route]` hoặc `[data-workspace-embedded]` (tắt trang trí `::before` trong shell); selector cũ giữ nguyên ngoài shell.

- **Test của Core, batch 2 (W3-20/21):** `apps/web/src/__tests__/design/no-hardcoded-colors.test.ts` đã có dòng `--ws-band-offset` trong danh sách biến runtime (từ fix round 1): shell đặt biến này khi băng demo hiện. Danh sách này thêm dòng `--ws-dock-clearance` (W3-15): shell đặt biến trên `.desktopRoot`, `lots.module.css` đọc với giá trị dự phòng `0px`; đây là cơ chế đăng ký biến runtime có sẵn của bài test, không bỏ hay nới phép kiểm nào. `.env.example` (gốc repo UI): ghi chú cờ demo đã trỏ tới `docker/.env.local`, file mà Compose đọc; biến `DXOS_WORKSPACE_DEMO` không còn được khai báo ở file gốc, vì Compose không đọc file này.

- **Probe demo tắt trên stack phát hành (W3-19):** `.github/workflows/release-acceptance.yml` (job boot: một bước chạy spec demo tắt sau bước kiểm tra nhật ký kiểm toán, và một bước ghi đè: tạo lại `web` với `DXOS_WORKSPACE_DEMO=1` trong `docker/.env.local`, kiểm tra trong container, rồi chạy lại spec; đặt trước bước gom nhật ký); `platform/tests/test_release_manifest.py` (ghim thứ tự bước mới và kiểm bước ghi đè). Một assertion của Core đã đổi: Core ghim "bước ghi manifest đứng ngay trước `Collect compose logs`" (`assert steps.index(write[0]) + 1 == next(... "Collect compose logs")`); nay assertion cho đúng một bước có tên đứng giữa (`after = steps[steps.index(write[0]) + 1]`, `after.get("name") == "Workspace demo override probe (...)"`, rồi `steps.index(after) + 1 == next(... "Collect compose logs")`, dòng 291-293). Bước được phép đứng giữa chỉ là bước mang đúng tên đó.
- **Dock trên form "Tạo lô hàng" (W3-15):** `apps/web/src/app/officer/lots/lots.module.css`, quy tắc `:global([data-workspace-route]) .modal` (dòng 121-125): `max-height: min(90vh, calc(100vh - 2 * var(--ws-dock-clearance, 0px)))`. Token `--ws-dock-clearance` được đặt trên `.desktopRoot` trong `WorkspaceShell.module.css` (Workspace-only): 106 px từ 801 đến 1599 px (19 px + Dock 87 px), 78 px ở 800 px trở xuống (10 px + 68 px), 112 px từ 1600 px (25 px + 87 px). Trong iframe ứng dụng và ngoài shell token không có, nên quy tắc trả về 90vh như Core. Lý do: form không nằm dưới Dock khi ở 80% hoặc 100%; không đổi tỷ lệ mặc định. Không áp dụng cho `components/ui/Modal` dùng chung (quyết định về phạm vi cho chủ dự án).
- **tea-a3 (W3-15):** `apps/web/tests/e2e/story/tea-a3.spec.ts`: dòng 73 (chú thích tỉ lệ 80%), 111 (status giới hạn trong vùng "Kết quả AI gợi ý"), 122 (đăng nhập cán bộ giữ 80%), 146-147 (kiểm trang của Core, giữ nguyên), 149-152 (thẻ báo cáo theo `reportId`). Lý do: Dock và tỉ lệ của Workspace; status phải gắn với đối tượng nghiệp vụ.
- **Đăng xuất (W3-15):** `apps/web/tests/e2e/signout.spec.ts`: đăng nhập thật bằng `smoke_manager_tc` (vai trò manager như Core), mở hồ sơ người dùng từ nút tổ chức của thanh hệ thống, kiểm liên kết "Tài khoản của tôi", đăng xuất, kiểm trang được bảo vệ hỏi đăng nhập lại, và kiểm "Đăng nhập" hiện ô `#username` của Keycloak (phiên Keycloak đã kết thúc, không đăng nhập lại không cần mật khẩu). Thay phiên bản Core (sidebar) vì Workspace không có sidebar; đăng xuất là hành vi bảo mật nên chuyển đổi trước.
- **CI (W3-15):** `.github/workflows/ci.yml`, job `browser-core`: ba bước mới "Workspace Scale Browser Test" (dòng 592), "Sign-out Browser Test" (dòng 599) và "Workspace Navigation Browser Test" (dòng 640; năm file của bộ điều hướng, không gọi cả thư mục), cùng `E2E_CORE=1`, chỉ chromium.
- **Đăng nhập thật cho spec (W3-15):** `apps/web/tests/e2e/helpers/keycloak-login.ts`: tham số `fullScale` (mặc định `true`) gọi `setFullInterfaceScale` sau khi đăng nhập; tea-a3 truyền `false` để giữ 80%. Lý do: F.2 d.
- **Spec Core đã sửa cho Workspace (W3-15), một dòng mỗi file:**
  - `apps/web/tests/e2e/story/app-kit.spec.ts`: 1 lời gọi `gotoMenuEntry` thay bước bấm liên kết menu (F.2 c); kiểm có/không có mục menu chuyển sang `expectMenuEntry`, đọc Spotlight (F.2 g); kiểm "Kỳ thanh toán" có mục.
  - `apps/web/tests/e2e/story/app-store.spec.ts`: 2 lời gọi `gotoMenuEntry` (F.2 c); kiểm có/không có mục menu chuyển sang `expectMenuEntry`, đọc Spotlight (F.2 g). Gồm kiểm một cooperative khác không thấy mục menu của ứng dụng (có và không có mục sau khi gỡ), nay đọc từ Spotlight; vẫn là kiểm phân quyền thật, không bị làm yếu.
  - `apps/web/tests/e2e/story/business-apps.spec.ts`: 5 lời gọi `gotoMenuEntry` (F.2 c).
  - `apps/web/tests/e2e/story/custom-books.spec.ts`: `aria-current` đọc từ danh sách trang của launcher (F.2 f, mục 1 của F); 1 lời gọi `gotoMenuEntry` (F.2 c).
  - `apps/web/tests/e2e/story/dragon-fruit.spec.ts`: kiểm menu qua spotlight và launcher (F.2 a1); Dock thay bottom-nav (F mục 3); 6 lời gọi `gotoMenuEntry` (F.2 c).
  - `apps/web/tests/e2e/story/hello-node.spec.ts`: 1 lời gọi `gotoMenuEntry` (F.2 c); kiểm có/không có mục menu chuyển sang `expectMenuEntry`, đọc Spotlight (F.2 g) (có và không có mục).
  - `apps/web/tests/e2e/story/households-core.spec.ts`: không có nút "Mở menu" trong Workspace, `clickMenu` dùng `gotoMenuEntry` (F.2 b1, c).
  - `apps/web/tests/e2e/story/htx-dashboard.spec.ts`: 1 lời gọi `gotoMenuEntry` (F.2 c); kiểm có/không có mục menu chuyển sang `expectMenuEntry`, đọc Spotlight (F.2 g) (không có mục theo nhãn và theo `href`).
  - `apps/web/tests/e2e/story/lychee-orchard.spec.ts`: menu và tiêu đề phone theo launcher (F.2 a2, b2, c).
  - `apps/web/tests/e2e/story/rice-coop.spec.ts`: menu và tiêu đề phone theo launcher (F.2 a3, b3, c).
  - `apps/web/tests/e2e/story/shrimp-farm.spec.ts`: menu theo spotlight và launcher (F.2 a4; F mục 2 và 4); 3 lời gọi `gotoMenuEntry` (F.2 c).
  - `apps/web/tests/e2e/story/tea-tour.spec.ts`: 2 lời gọi `gotoMenuEntry` (F.2 c); kiểm có/không có mục menu chuyển sang `expectMenuEntry`, đọc Spotlight (F.2 g) (có và không có mục).
  - `apps/web/tests/e2e/tools/store-screenshots.spec.ts`: công cụ chụp ảnh, không phải bài kiểm thử; 6 lời gọi `gotoMenuEntry` (F.2 c).

## D. Không thuộc lớp Workspace (phải đi qua Core)

Schema/migration Prisma (không đổi), `manifest.schema.json` (giữ nguyên bản Core), các manifest plugin Core, CLI, agent, domain Core, `package.json` (version giữ `1.46.0`). Mọi sửa đổi vào các file này phải vào Core trước.

## E. Vấn đề phía Core cần theo dõi (không sửa tại repo UI)

- `scripts/check-domain-purity.sh` báo hai import vi phạm trong `domain/processing/lot-sources.ts` của Core 1.46.0 (file không đổi ở 1.46.0; CI không chạy script này).
- `GOAL_KEY_PATTERN` của Core không khớp khóa `revenue_30d_vnd` (có chữ số). Vitality tự dựng `PlanGoal` nên không đi qua bộ kiểm này; nếu về sau mục tiêu Vitality đi qua `CreateStrategyPlanUseCase`, Core cần nới mẫu hoặc đổi khóa thành dạng `<app_id>.<key>`.

## F. Bốn khác biệt kiểm thử đã được PO duyệt (2026-12-03)

Bốn bài kiểm thử gốc tại Core giữ nguyên như ở tag `v1.46.0` (số dòng đã kiểm lại trên nhánh `integrate/core-1.46.0` và trên tag). Repo này chỉ thay đổi cách kiểm thử giao diện Workspace v4, vì giao diện này không có thanh bên (Sidebar) và thanh dưới (BottomNav) của Core. Nguyên tắc của PO: "Bài kiểm thử phải bảo vệ đúng hành vi và giá trị sản phẩm, không bắt buộc giao diện mới phải sao chép cấu trúc giao diện cũ."

Các cột của bảng F và F.2: **Khác biệt** (file Core và dòng ở `v1.46.0`, dòng tương ứng trên nhánh); **Nguyên nhân**; **Phạm vi**; **Coverage bị mất**; **Bài kiểm thử thay thế**; **Trạng thái** (`met`: bài thay thế có trong nhánh và nằm trong workflow CI của nhánh; `open`: chưa có, hoặc chưa được chạy trên nhánh).

| # | Khác biệt | Nguyên nhân | Phạm vi | Coverage bị mất | Bài kiểm thử thay thế | Trạng thái |
|---|---|---|---|---|---|---|
| 1 | `apps/web/tests/e2e/story/custom-books.spec.ts`, Core dòng 138: trên trang sổ, `[data-testid=sidebar] [aria-current=page]` chỉ có 1 mục | Workspace không có sidebar; mục hiện hành nằm trong danh sách trang của launcher | Trang sổ tùy chỉnh (`custom-books`) | Trên trang một sổ, không còn đọc được việc mục chung "Sổ của HTX" có bị đánh dấu thêm hay không | `apps/web/tests/e2e/story/custom-books.spec.ts`, nhánh 244-247: trong danh sách trang của launcher, đúng 1 mục có `aria-current="page"` và mục đó là liên kết của sổ | `met` |
| 2 | `apps/web/tests/e2e/story/shrimp-farm.spec.ts`, Core 91-93: `bottom-nav` của nông dân ST trên 390 px hiển thị và không có mục chè | Workspace thay bottom-nav bằng Dock | Nông dân HTX tôm, điện thoại 390 px | Thanh dưới cũ không còn được kiểm | `apps/web/tests/e2e/story/shrimp-farm.spec.ts`, nhánh 93-96: Dock (`Thanh ứng dụng Dock`) hiển thị, có mục ứng dụng, và không có nút nào tên khớp `/chè\|OpenTea/i` | `met` |
| 3 | `apps/web/tests/e2e/story/dragon-fruit.spec.ts`, Core 114: `bottom-nav` của nông dân BT trên điện thoại không có mục chè | Như mục 2 | Nông dân HTX thanh long, điện thoại 390 px | Như mục 2 | `apps/web/tests/e2e/story/dragon-fruit.spec.ts`, nhánh 115-118: cùng kiểm Dock như mục 2 | `met` |
| 4 | `apps/web/tests/e2e/story/shrimp-farm.spec.ts`, Core 164-166: 26 nhãn đầu của sidebar bằng `TEA_MANAGER_MENU` theo đúng thứ tự | Workspace không có sidebar; danh sách trang nằm trong launcher và spotlight | Thứ tự điều hướng của quản lý HTX chè | Thứ tự sidebar cũ không còn được đọc trực tiếp | `apps/web/tests/e2e/story/shrimp-farm.spec.ts`, nhánh 175-178: 15 trang chè đầu của danh sách trang nhóm OpenTea trên launcher bằng `TEA_PAGES` theo đúng thứ tự; nhánh 182-186: 26 nhãn menu trên các dòng spotlight theo đúng thứ tự | `met` |

Ghi chú: `TEA_MANAGER_MENU` có 26 nhãn (chú thích cũ ghi "24 mục" đã được sửa). Bước bấm thật thêm sau đó: `shrimp-farm.spec.ts`, nhánh 192-215 (khối riêng, không nằm trong khối serial), bấm mục "Ao nuôi" trong danh sách trang của "Nuôi tôm" trên launcher, và kiểm launcher đóng, `iframe[title="Nuôi tôm"]` có `src` `/manager/apps/shrimp-farm/ponds`, tiêu đề "Ao nuôi" hiện trong khung, URL trang trên không đổi (`WorkspaceShell.tsx` openCatalogRoute 715, khung 1075-1181). Danh sách 15 trang chè trên launcher không chứa các trang lõi (Tổng quan, Chatbot, Kho ứng dụng, ...), nên thứ tự đầy đủ được kiểm trên dòng spotlight, là một bề mặt Workspace khác.

## F.1 Quyết định của PO (W3-15, 2026-12-03)

Nguồn: quyết định bằng lời của chủ dự án, ghi nguyên văn ngày 2026-12-03 (khoảng 21:20 giờ địa phương). Trích nguyên văn các mục 1–5:

> Sau khi PO rà soát lại mã nguồn, tài liệu tích hợp và trạng thái CI của cả hai repository, PO đồng ý có điều kiện với 8 nhóm khác biệt kiểm thử (a–h) được ghi nhận tại mục F.2 của `docs/workspace-layer.md`.
>
> ## 1. Yêu cầu về kiến trúc và kiểm thử
>
> - Giữ nguyên kiến trúc Workspace v4, Design System và các bài kiểm thử gốc tại Core.
> - Không khôi phục Sidebar hoặc Bottom Navigation cũ chỉ để vượt qua bài kiểm thử.
> - Cho phép sử dụng `gotoMenuEntry` và mở trực tiếp URL trong các bài kiểm thử nghiệp vụ.
> - Bổ sung bộ kiểm thử điều hướng Workspace chuyên biệt, bao phủ Launcher, Dock, Spotlight, các vai trò và các plugin liên quan. Phải có thao tác mở ứng dụng thật và xác nhận nội dung đích hiển thị đúng.
> - Kiểm tra cả khả năng truy cập chức năng được phép và từ chối chức năng không được phép. Việc ẩn mục điều hướng không thay thế kiểm tra phân quyền backend.
>
> ## 2. Tỷ lệ giao diện và chất lượng UX
>
> - Chấp nhận sử dụng tỷ lệ 100% trong test tự động để xử lý hạn chế của Playwright đối với CSS zoom và iframe.
> - Không thay đổi tỷ lệ mặc định của sản phẩm chỉ để vượt qua bài kiểm thử.
> - Kiểm chứng trải nghiệm thực tế ở cả tỷ lệ 80% và 100%, đặc biệt tại kích thước mobile 390px.
> - Xác minh vấn đề Dock có thể che nút “Tạo lô hàng” trong tea-a3. Nếu tái hiện được, sửa lỗi giao diện thay vì né tránh bằng cấu hình test.
> - Assertion trạng thái phải được giới hạn vào đúng đối tượng nghiệp vụ cần kiểm tra, không chỉ tìm nội dung văn bản bất kỳ trên trang.
>
> ## 3. Quản trị khác biệt kiểm thử
>
> - Hoàn thiện mục F và F.2, ghi rõ từng khác biệt, nguyên nhân, phạm vi ảnh hưởng, phần coverage bị mất và bài kiểm thử thay thế.
> - Rà soát các spec hiện không chạy trong CI tại nhóm h. Phân loại rõ test cần chuyển đổi, test trùng lặp và test không còn phù hợp với kiến trúc Workspace.
> - Không thêm skip, force, phần tử ẩn hoặc nới lỏng assertion để đạt CI xanh.
> - Không làm suy yếu phân quyền, nghiệp vụ, bảo mật hoặc rào chắn OTP.
>
> ## 4. Quản lý PR và tài liệu
>
> - Xử lý các PR còn lại tuần tự theo quan hệ phụ thuộc; không yêu cầu tất cả PR phải xanh đồng thời.
> - Ưu tiên xử lý xung đột liên quan cơ chế đăng nhập tự động của luồng G.
> - Rebase và chạy lại các kiểm thử bị ảnh hưởng sau khi baseline thay đổi.
> - Đồng ý gom Delivery Register và CHANGELOG vào một PR tài liệu, nhưng phải hoàn tất trước cổng nghiệm thu cuối.
> - Cập nhật đầy đủ quyết định PO này vào Decision Register và tài liệu tích hợp để tránh xin duyệt lặp lại.
>
> ## 5. Điều kiện nghiệm thu
>
> Lấy `integrate/core-1.46.0` làm nhánh tích hợp mục tiêu tại thời điểm quyết định này. Nếu Core có phiên bản mới được phê duyệt, Tech Lead cập nhật baseline theo ADR 0007.
>
> Kết quả CI xanh của nhánh `integrate/core-1.45.0` chỉ được sử dụng làm bằng chứng lịch sử, không thay thế kết quả kiểm thử của phiên bản mới.
>
> Chỉ trình PO phê duyệt chuyển nhánh tích hợp về main khi:
>
> - Toàn bộ khác biệt kiểm thử đã được ghi nhận và xử lý theo quyết định trên.
> - Có kết quả review độc lập.
> - Integration Quality Gate xanh trên SHA tích hợp cuối cùng.
> - Không còn lỗi nghiêm trọng thuộc phạm vi tích hợp.
> - Có đầy đủ bằng chứng kiểm thử và tài liệu bàn giao.
>
> PO chưa phê duyệt chuyển nhánh về main hoặc triển khai production.
>
> Cho phép Tech Lead và Codex tiếp tục thực hiện ngay trong phạm vi đã duyệt. Không cần xin duyệt lại nếu không phát sinh thay đổi về kiến trúc, chính sách hoặc phạm vi sản phẩm.

Điều kiện nghiệm thu (theo mục 5 ở trên), trạng thái tại thời điểm viết:
- [ ] Toàn bộ khác biệt kiểm thử đã được ghi nhận: mục F, F.2 và F.3 đã ghi. Còn 8 hàng "một phần — chờ PO" ở F.2 (a1–a3, b1–b3, f, g); a4 và c có bài thay thế, chờ CI của SHA cuối; d và e `met`; h: đăng xuất `met`, còn lại `open` (F.3).
- [ ] Có kết quả review độc lập: review độc lập vòng 1 có 4 mục Important, đã sửa ở fix round 1; vòng review lại đóng cả 4 và còn 5 mục Minor, đã sửa ở fix round 2. Review độc lập toàn nhánh tích hợp (sau hai lần merge) có 1 mục Critical (biến `--ws-dock-clearance` chưa đăng ký làm đỏ `no-hardcoded-colors.test.ts`, đã sửa ở `ea2176c9`), 2 mục Important (bước CI điều hướng chạy lặp spec tỷ lệ; bảng F.2 ghi có bài thay thế ở hàng chưa có) và 10 mục Minor; cả 2 mục Important và các mục Minor đã sửa ở vòng sửa cuối, trừ tiêu đề "Ứng dụng đã ghim" (chờ PO). Báo cáo review nằm ngoài repo, chưa có link PR hoặc CI.
- [ ] Integration Quality Gate xanh trên SHA tích hợp cuối cùng: **chưa có**; chưa có CI trên nhánh cho các bước mới.
- [ ] Không còn lỗi nghiêm trọng thuộc phạm vi tích hợp: review vòng 1 của nhánh khác biệt kiểm thử không có mục Critical; review toàn nhánh tích hợp có 1 mục Critical (test Core `no-hardcoded-colors.test.ts` đỏ), đã sửa ở `ea2176c9`; **chưa xác nhận** trên CI.
- [ ] Đầy đủ bằng chứng kiểm thử và tài liệu bàn giao: **một phần**; báo cáo đầy đủ nằm ngoài repo và chưa có link PR hoặc CI.
- Kết quả CI xanh của `integrate/core-1.45.0` là bằng chứng lịch sử, không tính vào các mục trên.

## F.2 Khác biệt kiểm thử khác so với Core (nhóm a–h, PO chấp nhận có điều kiện 2026-12-03)

Tám nhóm dưới đây thuộc quyết định có điều kiện của PO ngày 2026-12-03 (mục F.1). Điều kiện: bài thay thế phải được viết và chạy trong bộ kiểm thử điều hướng Workspace (mục 1 của quyết định); nhóm h phải được phân loại như mục F.3; các mục 2 và 3 của quyết định (tỷ lệ, phạm vi assertion, không skip hay nới) áp dụng cho mọi thay đổi trong nhánh. Dòng "Core" ghi số dòng trong `apps/web/tests/e2e/...` của tag `v1.46.0`; dòng "nhánh" ghi số dòng trên `integrate/core-1.46.0`. Cột "Bài kiểm thử thay thế" của các hàng a1–a4, b1–b3, c, f, g đã điền từ bộ kiểm thử điều hướng Workspace (`apps/web/tests/e2e/workspace/`, 36 bài trong năm file `launcher`, `dock`, `spotlight`, `permissions`, `roles-and-plugins` (`.spec.ts`); bước "Workspace Navigation Browser Test" của job `browser-core` gọi đúng năm file này, còn `workspace-scale.spec.ts` chạy ở bước riêng của nó); hàng nào bộ này không thay được thì ô ghi rõ phép kiểm tương đương đang nằm ở đâu và phần còn thiếu.

| # | Khác biệt | Nguyên nhân | Phạm vi | Coverage bị mất | Bài kiểm thử thay thế | Trạng thái |
|---|---|---|---|---|---|---|
| a1 | `story/dragon-fruit.spec.ts` (Core 101-102): sidebar không chứa `NO_TEA`, sidebar chứa tên HTX. Nhánh 101-102 dùng `expectNoTeaInMenu` (`helpers/workspace-menu.ts:180-186`) và `expectCooperativeName` (`workspace-menu.ts:256`) | Workspace không có sidebar; dữ liệu menu đọc từ spotlight và launcher | Thanh long | Chữ khác của sidebar ngoài dữ liệu menu và launcher không còn được đọc | Chưa có bài riêng trong bộ điều hướng (stack của job `browser-core` không có gói này). Phép kiểm tương đương nằm ngay trong spec này, trên các dòng "nhánh" đã nêu ở cột đầu, chạy ở job `browser-store`; cơ chế Launcher, Spotlight và Dock dùng chung được kiểm ở `apps/web/tests/e2e/workspace/{launcher,spotlight,dock}.spec.ts` | một phần — chờ PO. Đã có: phép kiểm nằm trong chính spec này và cơ chế Launcher, Spotlight, Dock dùng chung. Chưa có: bài riêng trong bộ điều hướng cho gói này |
| a2 | `story/lychee-orchard.spec.ts` (Core 124-125); nhánh 116-117, cùng cơ chế như a1 | Như a1 | Vải | Như a1 | Chưa có bài riêng trong bộ điều hướng (stack của job `browser-core` không có gói này). Phép kiểm tương đương nằm ngay trong spec này, trên các dòng "nhánh" đã nêu ở cột đầu, chạy ở job `sector-acceptance`; cơ chế Launcher, Spotlight và Dock dùng chung được kiểm ở `apps/web/tests/e2e/workspace/{launcher,spotlight,dock}.spec.ts` | một phần — chờ PO. Đã có: phép kiểm nằm trong chính spec này và cơ chế Launcher, Spotlight, Dock dùng chung. Chưa có: bài riêng trong bộ điều hướng cho gói này |
| a3 | `story/rice-coop.spec.ts` (Core 107-108); nhánh 99-100, cùng cơ chế như a1 | Như a1 | Lúa | Như a1 | Chưa có bài riêng trong bộ điều hướng (stack của job `browser-core` không có gói này). Phép kiểm tương đương nằm ngay trong spec này, trên các dòng "nhánh" đã nêu ở cột đầu, chạy ở job `sector-acceptance`; cơ chế Launcher, Spotlight và Dock dùng chung được kiểm ở `apps/web/tests/e2e/workspace/{launcher,spotlight,dock}.spec.ts` | một phần — chờ PO. Đã có: phép kiểm nằm trong chính spec này và cơ chế Launcher, Spotlight, Dock dùng chung. Chưa có: bài riêng trong bộ điều hướng cho gói này |
| a4 | `story/shrimp-farm.spec.ts` (Core 56-58 quản lý, 78-79 cán bộ, 84-85 nông dân); nhánh 58-60, 80-81, 86-87 (`expectMenuEntry`, `expectNoTeaInMenu`, `expectCooperativeName`); kiểm `main` còn nguyên ở nhánh 82 và 88 | Như a1 | Tôm | Như a1 | `apps/web/tests/e2e/workspace/roles-and-plugins.spec.ts`: ba bài "… (shrimp): …no tea entry…" cho manager_st, officer_st, farmer_st (không có mục chè ở Spotlight, Launcher, Dock; tên HTX trên shell) và ba bài mở ứng dụng thật "manager_st (shrimp): the Dock item Kho ứng dụng opens the store…", "officer_st (shrimp): the Spotlight row Nông hộ opens the households page…", "farmer_st (shrimp): the Spotlight row Bản tin opens the bulletin page…"; `apps/web/tests/e2e/workspace/permissions.spec.ts`: "manager_st (shrimp): a tea page redirects to the dashboard, the tea app answers 404 through the proxy and its page shows not-found, and the tea API answers 403 PACK_NOT_ENABLED". Tên HTX kiểm trên shell, không kiểm trong thân trang. Bấm mở plugin tôm: `story/shrimp-farm.spec.ts` 192-215 (job `browser-store`) | có bài thay thế; chờ chạy xanh trên CI của SHA cuối |
| b1 | `story/households-core.spec.ts` (Core 29-31): dưới 1024 px bấm "Mở menu" rồi bấm liên kết trong sidebar. Nhánh 30-31: `clickMenu` gọi `gotoMenuEntry` ở mọi độ rộng (launcher) | Workspace không có nút hamburger "Mở menu" và không có sidebar trên điện thoại | Hộ gia đình, điện thoại | Nút "Mở menu" và sidebar lệch khung trên điện thoại không còn được kiểm | Không thay một-một: Workspace không có nút "Mở menu". Điều hướng trên điện thoại được kiểm ở `apps/web/tests/e2e/workspace/dock.spec.ts`, bài "manager_tc: the Dock is in view on a 390 px phone, a click opens Kho ứng dụng, and the page does not overflow"; các bước của spec này đi qua launcher trên các dòng "nhánh" đã nêu | một phần — chờ PO. Đã có: Dock trên điện thoại 390 px mở được Kho ứng dụng và trang không tràn ngang. Chưa có: bài nào thay phép kiểm "Mở menu" và sidebar của Core (Workspace không có hai thứ này); Dock là bề mặt khác |
| b2 | `story/lychee-orchard.spec.ts` (Core 29-40, bấm "Mở menu" ở 38; tiêu đề phone ở 161). Nhánh 31-36 (`openMenu`: mục launcher hiện và trong khung, không bấm nút nào), tiêu đề phone ở 153 | Như b1 | Vải, điện thoại | Như b1 | Không thay một-một: Workspace không có nút "Mở menu". Điều hướng trên điện thoại được kiểm ở `apps/web/tests/e2e/workspace/dock.spec.ts`, bài "manager_tc: the Dock is in view on a 390 px phone, a click opens Kho ứng dụng, and the page does not overflow"; các bước của spec này đi qua launcher trên các dòng "nhánh" đã nêu | một phần — chờ PO. Đã có: Dock trên điện thoại 390 px mở được Kho ứng dụng và trang không tràn ngang. Chưa có: bài nào thay phép kiểm "Mở menu" và sidebar của Core (Workspace không có hai thứ này); Dock là bề mặt khác |
| b3 | `story/rice-coop.spec.ts` (Core 31-40, bấm "Mở menu" ở 38; tiêu đề phone ở 143). Nhánh 31-36, tiêu đề phone ở 135 | Như b1 | Lúa, điện thoại | Như b1 | Không thay một-một: Workspace không có nút "Mở menu". Điều hướng trên điện thoại được kiểm ở `apps/web/tests/e2e/workspace/dock.spec.ts`, bài "manager_tc: the Dock is in view on a 390 px phone, a click opens Kho ứng dụng, and the page does not overflow"; các bước của spec này đi qua launcher trên các dòng "nhánh" đã nêu | một phần — chờ PO. Đã có: Dock trên điện thoại 390 px mở được Kho ứng dụng và trang không tràn ngang. Chưa có: bài nào thay phép kiểm "Mở menu" và sidebar của Core (Workspace không có hai thứ này); Dock là bề mặt khác |
| c | 13 spec (không tính helper và tea-a3): các bước bấm liên kết menu. Có 31 dòng gọi `gotoMenuEntry(` ngoài dòng import (đếm bằng `grep -v '^import'`; theo file: app-kit 1, app-store 2, business-apps 5, custom-books 1, dragon-fruit 6, hello-node 1, households-core 1, htx-dashboard 1, lychee-orchard 1, rice-coop 1, shrimp-farm 3, tea-tour 2, store-screenshots 6). Đó là số dòng, không phải số bước: ba spec households-core, lychee-orchard và rice-coop bọc `gotoMenuEntry` trong `clickMenu`/`goTo`, được gọi 3, 4 và 3 lần, nên số chỗ gọi thật là 38 (32 nếu không tính 6 chỗ của công cụ chụp ảnh `store-screenshots`). `gotoMenuEntry` (`workspace-menu.ts:213-231`): liên kết `A` chỉ đọc `href` rồi `page.goto`, không bấm; ô launcher bấm "Mở", đọc `src` khung, đóng khung, rồi `goto` | Workspace v4 | Không còn bước bấm liên kết và điều hướng tự nhiên của người dùng. Bấm thật còn lại trên mục menu: `shrimp-farm.spec.ts` nhánh 204 (khối 192-215) | Các bài nghiệp vụ dùng `gotoMenuEntry` hoặc mở URL trực tiếp; PO cho phép theo mục 1 | 16 bài mở trang bằng bấm chuột hoặc phím thật trong `apps/web/tests/e2e/workspace/`: 8 ở `launcher.spec.ts`, 2 ở `dock.spec.ts` (desktop và 390 px), 5 ở `spotlight.spec.ts` và `roles-and-plugins.spec.ts` (3 cho manager/officer TC, 2 cho ST), 1 Dock cho manager_st; mỗi bài kiểm URL và nội dung trang đích. Từ chối truy cập kiểm ở `permissions.spec.ts` (11 bài: 8 bài có từ chối, ở các dòng 40, 50, 59, 69, 80, 89, 108, 151, mỗi bài gọi tới backend, URL bị chặn hoặc API trả 401/403/404, không chỉ kiểm mục bị ẩn; 1 bài kiểm cách ly giữa hai HTX, dòng 136; 2 bài chỉ kiểm được phép, dòng 98 và 125) | có bài thay thế; chờ chạy xanh trên CI của SHA cuối |
| d | `helpers/keycloak-login.ts`: không có bước đổi tỉ lệ giao diện (Core). Nhánh `keycloak-login.ts:16` (`fullScale = true`), `:23` gọi `setFullInterfaceScale` (`workspace-menu.ts:239-248`); `tea-a3.spec.ts` nhánh 74 và 122 truyền `false` (80%) | Workspace v4 đặt tỉ lệ 80% mặc định; `setFullInterfaceScale` đặt 100% cho các bài nghiệp vụ | Mọi spec gọi `keycloakLogin` mặc định chạy ở 100%; chỉ tea-a3 giữ 80% | Không kiểm tỉ lệ 80% ở các bài nghiệp vụ khác | `apps/web/tests/e2e/workspace/workspace-scale.spec.ts` (mới, 80% và 100%, 1280x720 và 390x844, nút "Tạo lô hàng" và "Gửi chờ duyệt"); tea-a3 giữ 80% (nhánh 74) | `met` (có trong nhánh và trong bước CI "Workspace Scale Browser Test"; chưa có kết quả CI) |
| e | `story/tea-a3.spec.ts` (Core 109): `getByRole('status')` có text "Đã gửi cán bộ kỹ thuật xem"; phía cán bộ Core 143-144 (`Chờ duyệt` và `PENDING` trên toàn trang) | Nhiều status có thể cùng hiện trên trang | Một status có text khác không còn làm bài này đỏ; phía cán bộ: kiểm trên toàn trang được giữ nguyên, thêm kiểm theo thẻ báo cáo (nhánh 149-152). Nhãn "Chờ duyệt" là hằng số của hàng đợi (`officer/diseases/page.tsx`), nên kiểm thật là liên kết tới báo cáo | Không còn kiểm nội dung status ngoài vùng kết quả (phía nông dân) | `apps/web/tests/e2e/story/tea-a3.spec.ts` nhánh 111: `getByRole('region', { name: 'Kết quả AI gợi ý' }).getByRole('status')` rồi cùng text; nhánh 146-147: giữ hai kiểm trang của Core; nhánh 149-152: kiểm theo thẻ báo cáo | `met` (có trong nhánh; chưa có kết quả CI) |
| f | `story/custom-books.spec.ts` (Core 260): `getByTestId('sidebar')` hiện trong lúc sổ bị tắt. Nhánh 267-269: `workspace-shell` hiện, cộng `expectMenuEntry` "Kho ứng dụng" và "Sổ của HTX" | Workspace không có sidebar | Trạng thái sổ bị tắt | Phần tử sidebar không còn được kiểm; tên mục kiểm trên spotlight | Một phần. Mục "Kho ứng dụng": `apps/web/tests/e2e/workspace/launcher.spec.ts` ("manager_tc: the Kho ứng dụng tile (one page) opens the app store in its window") và `dock.spec.ts` (desktop và 390 px). Mục "Sổ của HTX": chỉ có kiểm "có mục" trong chính spec này (dòng 269, trong bài "app is down" ở dòng 257, bước "Custom Books Feed Down Browser Test" của job `browser-store`) và luồng chính ở dòng 240-247. **Chưa có bài nào mở "Sổ của HTX" qua Workspace rồi kiểm nội dung**: ứng dụng này không có trên stack của job `browser-core`; chờ PO chấp nhận hoặc thêm một bài ở job `browser-store` | một phần — chờ PO |
| g | Các kiểm "có mục" theo nhãn: `expectMenuEntry(page, label)` (`workspace-menu.ts:192-199`) đọc dòng spotlight, không đọc ô launcher | Spotlight là bề mặt điều hướng chính của Workspace | Mọi kiểm "có mục" theo nhãn | Ô launcher của nhãn không được kiểm riêng | `apps/web/tests/e2e/workspace/launcher.spec.ts`, bốn bài bấm vào ô theo nhãn: "manager_tc: the OpenTea tile opens its first page in the app window", "manager_tc: the installed tea-tour app tile opens the app in its frame with its page", "farmer_tc: the tea-tour tile opens the guide page "Lịch dẫn tour" in the app frame", "manager_tc: the Kho ứng dụng tile (one page) opens the app store in its window"; có/không có mục theo vai trò: bốn bài `*_tc` của `roles-and-plugins.spec.ts` | một phần — chờ PO. Đã có: ô launcher của OpenTea, tea-tour (manager và farmer) và Kho ứng dụng. Chưa có: kiểm ô launcher cho "Kỳ thanh toán", "Sổ của HTX", "Xin chào (Node.js)" và htx-dashboard, và kiểm ô launcher cho việc ứng dụng của Kho ứng dụng vắng ở HTX khác. Quy tắc chung: mọi kiểm có mục hoặc vắng mục theo nhãn trong các spec story chỉ đọc Spotlight, không đọc ô launcher; ngoài các nhãn trên còn có mục tea-tour vắng sau khi gỡ (`story/tea-tour.spec.ts:100`), "Ao nuôi" vắng ở HTX TC (`story/shrimp-farm.spec.ts:168`) và ứng dụng của Kho ứng dụng hiện rồi vắng sau khi gỡ (`story/app-store.spec.ts:75, 136`) |
| h | Không chạy trong `ci.yml` của nhánh: `officer-farmer-dashboard.spec.ts` 31-34, 45 (sidebar, bottom-nav); `story-8-2-officer-dashboard.spec.ts` 60-62 (sidebar); `signout.spec.ts` (Core 15-23, sidebar; đã chuyển đổi, xem mục C); `layout/appshell.spec.ts` (mọi test là `test.skip`, dòng 12-115) | Các spec này dùng sidebar và bottom-nav của Core | Các spec ngoài CI | Các spec này sẽ đỏ nếu chạy trên Workspace; hiện không chạy trong CI | Đăng xuất: `apps/web/tests/e2e/signout.spec.ts` (đã chuyển sang hồ sơ người dùng của Workspace, commit `ceb20396`, kiểm lại phiên Keycloak ở `be14042f`); các spec còn lại theo phân loại ở F.3 | `met` cho đăng xuất; `open` cho phần còn lại |

Vấn đề sản phẩm ghi trong chú thích của tea-a3 (nhánh 73: "lot modal bị cắt, Dock nằm dưới điểm bấm 'Tạo lô hàng'") đã được tái hiện bằng harness tĩnh (1280x720 ở 100%, và 390x844 ở 100% có hai hộp chồng lên nhau 4 px). Đã sửa bằng token `--ws-dock-clearance` của shell và quy tắc trong `lots.module.css` (mục C). Số đo sau sửa (harness tĩnh, không phải stack thật): 1280x720 100%: nút 547-582, Dock 614-701; 1280x720 80%: nút 509-537, Dock 635-705; 390x844 100%: nút 699-734, Dock 766-834; 390x844 80%: nút 643-671, Dock 781-836 (trước sửa ở 80%: 673-701). Iframe ứng dụng ở kích thước tối thiểu 280x220: nút 142-177 trong khung, nhấn được. Chưa kiểm chứng trên stack thật và chưa có CI.

## F.3 Phân loại các spec ngoài CI (nhóm h)

Phân loại: **1** = cần chuyển đổi sang Workspace; **2** = trùng lặp với bài đang chạy trong CI; **3** = không còn phù hợp với kiến trúc Workspace. Cỡ việc còn lại: S (nhỏ), M (vừa), L (lớn). Đường dẫn đầy đủ là `apps/web/tests/e2e/<đường dẫn>`. Không spec nào được thêm `skip`, `force`, phần tử ẩn hoặc nới assertion. Spec release (`release-*`) chạy bởi `release-acceptance.yml`, không thuộc nhóm này. `tools/store-screenshots.spec.ts` là công cụ chụp ảnh, không phải bài kiểm thử, nên không phân loại. Có 24 dòng dưới đây (tính cả công cụ chụp ảnh và đã trừ spec `story-0-1`, vì spec này chạy trong CI qua `e2e-story-0-1`).

| Spec | Phân loại | Ghi chú | Việc còn lại |
|---|---|---|---|
| `agent/inbox.spec.ts` | 1 | Overflow và sáng/tối của ProposalInbox; đăng nhập giả (forged session) | M |
| `auth/login.spec.ts` | 1 | Bố cục đăng nhập và chuyển hướng Keycloak; không trùng với `core-tenant` (không dùng `keycloakLogin`) | S |
| `error-pages/error-boundary.spec.ts` | 1 | Trang 404 và skeleton; không đăng nhập | S |
| `foundation/design-tokens.spec.ts` | 1 | Token font và lỗi console khi đăng nhập | S |
| `layout/appshell.spec.ts` | 3 | Mọi test là `test.skip` (dòng 12-115); sidebar, BottomNav và hamburger không còn; không xoá skip trong mục này | Quyết định xoá hoặc thay bằng bài Workspace (ngoài phạm vi nhánh) |
| `layout/topbar-notifications.spec.ts` | 1 | NotificationBell (giữ trong Workspace); đăng nhập giả và 17 route mock | L |
| `lot/public-qr-trace.spec.ts` | 1 (một phần) | Trang truy xuất công khai: 404, lời cảnh báo, tiêu đề SEO | S |
| `manager-dashboard.spec.ts` | 1 | Chỉ số và bất biến của disclaimer AI/SourceBox | M |
| `manager-workflows.spec.ts` | 1 | Bộ lọc danh sách lô của quản lý; đăng nhập giả | M |
| `officer-farmer-dashboard.spec.ts` | 1 (01, 02, 05, 06); 3 (03, 04) | 05 là kiểm phân quyền (bảo mật); 03 và 04 là số mục sidebar và bottom-nav, Dock thay thế (role-menus Jest và F mục 2-3 bao phủ) | S |
| `officer-workflows.spec.ts` | 1 và 2 | Trình hướng dẫn thiết lập, duyệt nhật ký (1); "Lot Management: create lot" trùng với bước lô của tea-a3 (2); đăng nhập giả | L |
| `profile/profile.spec.ts` | 1 | Sửa và lưu hồ sơ quản lý; `storageState` từ project `auth.setup` không chạy trong CI | M |
| `signout.spec.ts` | 1 (bảo mật) | Đã chuyển đổi (commit `ceb20396`, kiểm lại phiên Keycloak ở `be14042f`) | Xong |
| `story-1-3-db-smoke.spec.ts` | 2 | Trạng thái route có DB không trả 500. Không có tác dụng: `/api/lot-trace` không tồn tại nên bài luôn qua ở 404 | S, hoặc xoá |
| `story-8-1-bulletin-page.spec.ts` | 1 | Thẻ bản tin và disclaimer AI; dữ liệu mock | M |
| `story-8-10-auth-recovery.spec.ts` | 1; Core-stale | Form đăng ký và ghi chú khoá tài khoản là class 1. Các banner PIN sai, SĐT không hợp lệ, dịch vụ không khả dụng không có trong `login-form.tsx` của Core: bài đã lỗi thời trong Core, không phải do Workspace. Gửi upstream | M (phần class 1) |
| `story-8-11-member-household.spec.ts` | 1 (bảo mật, SEC-001); 1 (E2E-001) | SEC-001: nông dân không vào được danh sách thành viên quản lý (bảo mật). E2E-001: chi tiết hộ của cán bộ, không trùng với `households-core` (bài đó không mở `/officer/households/<id>`) | S |
| `story-8-2-officer-dashboard.spec.ts` | 1 | T6: quản lý không vào được bảng cán bộ (bảo mật). T1–T4 là giá trị theo mock (05, 12, 04, 14/18). T5: huy hiệu số việc hiện trên ô launcher (`WorkspaceOverlays.tsx:336`), nên là class 1 | M |
| `story-8-6-chat-interface.spec.ts` | 1 | Farmer không vào được route chat (bảo mật). Gửi chat, markdown và cuộn là class 1. Drawer "Lịch sử trò chuyện" có tồn tại (`components/ui/chat-interface/chat-interface.tsx:94`), không phải class 3 | M |
| `story-8-8-account-profile.spec.ts` | 1 | Guard theo vai trò T9/T10 (bảo mật); T6/T7 đăng xuất; dữ liệu mock | M |
| `story-8-9-notifications.spec.ts` | 1 | Role guard (bảo mật) giữ trong spec. Kiểm tiếp cận từ mục của riêng mình sang thông báo: chuyển vào bộ kiểm thử điều hướng Workspace (mục 1 của quyết định). Trang thông báo và tab nông dân là class 1 | M |
| `story-8-13.spec.ts` | 1; khoảng trống sản phẩm | Hồ sơ có thay đổi chưa lưu, tài liệu, đối tác là class 1. UNIT-003 tìm kiếm toàn cục: không phải lỗi test. Khoảng trống sản phẩm mở cho chủ dự án: Workspace không có tìm kiếm thực thể cho thành viên và lô hàng (Core `GlobalSearch` chỉ hiện trong `TopBar`, mà Workspace không có TopBar); Spotlight chỉ tìm route và ứng dụng | M; quyết định của chủ dự án |
| `story-9-1-critical-path.spec.ts` | 1 và 2 | N1–N3 là kiểm bảo mật (class 1). TC-9.1-04/05 trùng với bước của tea-a3 (2). Đăng nhập giả | L |
| `tools/store-screenshots.spec.ts` | công cụ | Không phải bài kiểm thử; khác Core ở 6 lời gọi `gotoMenuEntry` (xem mục C) | Không áp dụng |

Thứ tự chuyển đổi nhóm 1, bảo mật trước: (1) `officer-farmer-dashboard` 05; (2) `story-8-11` SEC-001; (3) `story-8-2` T6; (4) `story-8-6` chặn farmer vào chat; (5) `story-8-8` T9/T10; (6) `story-8-9` role guard; (7) `story-9-1` N1–N3. Sau đó các bài còn lại theo cỡ việc. Sign-out đã xong.

Tất cả 20 spec còn việc nhóm 1 chưa làm trên nhánh này (24 dòng trừ công cụ chụp ảnh, sign-out đã xong, `appshell` và `story-1-3` không tính là class 1). Quyết định PO mục 3 yêu cầu phân loại, còn mục 5 yêu cầu xử lý toàn bộ khác biệt trước khi chuyển về main; việc chuyển đổi cần được lên lịch trước yêu cầu đó.
