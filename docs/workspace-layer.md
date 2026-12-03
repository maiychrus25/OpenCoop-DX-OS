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
- Lưu ý: `PostgresOrganizationVitalityReader` đọc trực tiếp các bảng Core (`core.htx_profiles`, `core.htx_memberships`, `platform.chat_sessions`, `platform.agent_proposals`, `platform.app_enablements`, `app_tea.sales_orders`, `app_tea.fresh_leaf_tickets`) và bảng plugin (`app_coop_ledger.*`, `app_tea_shop.orders`, `app_org_hrm.*`, `app_org_erp.fixed_assets`). Đã đối chiếu tên bảng/cột với DDL của Core 1.45.0 bằng đọc tĩnh; Core 1.46.0 không đổi các bảng/cột này (chỉ đổi hàm audit trong `platform/postgres/init/03-audit-triggers.sql`); chưa chạy với cơ sở dữ liệu thật.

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
- **Cờ trình diễn (W3-19):** `docker/docker-compose.yml` (`web.environment.DXOS_DEPLOYMENT=dev`, giá trị cứng của máy dev; `DXOS_WORKSPACE_DEMO` đi qua `env_file` `docker/.env.local`), `docker/docker-compose.release.yml` (`DXOS_DEPLOYMENT=production` cứng, thắng `env_file`), `docker/docker-compose.demo.yml` (`DXOS_DEPLOYMENT=demo`, `DXOS_WORKSPACE_DEMO=1`), `scripts/release-manifest.sh` (FLAGS thêm `web:DXOS_WORKSPACE_DEMO`, `web:DXOS_DEPLOYMENT`), `platform/tests/test_release_manifest.py` (danh sách ghim của FLAGS), `platform/tests/test_compose_files.py` (ghim giá trị cứng của ba tệp compose), `.env.example` và `docker/.env.local.example` (`DXOS_WORKSPACE_DEMO`, mẫu trống), `docs/dev-setup.md` (mục công tắc), `docs/demo-and-qa.md` (đoạn về `make demo-up`), `DESIGN.md` (dải "Chế độ trình diễn"). `AppShell.tsx`, bốn `*/layout.tsx` và `login/page.tsx` nhận prop `demo` (xem các dòng trên).
- **Token (Fix round 1):** `styles/globals.css` giữ `--ws-notif-dot`: `public/dxos-app.css` và bản sao SDK phải khớp từng giá trị với globals.css (test đồng bộ token), và đây là phần hợp đồng CSS của mini-app Workspace, không phải phần thừa của Core. Shell không còn dùng token này sau khi bỏ chuông giả (W3-22).
- **Khác:** `application/apps/forward-to-app.ts` (+ test; proxy mini-app đặt `Cache-Control: no-store`), `components/ui/ThemeToggle/theme.ts`, `components/ui/NotificationBell/*`, các CSS module nhỏ, `README.md`, `README.en.md`, `docs/miniapps.md` (hai đoạn Workspace), `docs/specs/2026-12-02-enterprise-hrm-erp-plugins-design.md` (tài liệu thiết kế org-hrm/erp).
- **Test của Core đã được cập nhật cho khớp giao diện Workspace:** `__tests__/lib/navigation/role-menus.test.ts` (menu manager/officer thật), `proposal-inbox`, `chat-interface`, `forward-to-app`, `role-areas`, `theme-*`, `q-page`, `public-page-data`, `director-board-view`, `htx-pack-switch`, `map-pages`. Bản sao nhỏ trong `login-form.tsx`: gợi ý tài khoản mẫu là `H·P·D·I & Chè` (không dùng từ "Lúa", vì `no-rice-copy.test.ts` của Core cấm).
- **Chat (ngữ cảnh shell, Fix round 1):** `app/manager/chat/page.tsx`, `app/accountant/chat/page.tsx` truyền `workspace={{ htxCode }}` cho `ChatInterface` (chỉ có tác dụng trong shell Workspace).
- **Bản đồ (Fix round 1):** `app/manager/farm-zones/_components/FarmZoneMap.tsx` đặt `zoomAnimation: false` (Leaflet để lại timer chạy sau `remove()` khi cửa sổ đóng). Thiết lập này áp dụng cho mọi bản đồ của component, không chỉ trong shell, nên là thay đổi hành vi ngoài Workspace; ứng viên đưa lên Core bằng PR theo ADR 0007 quyết định 2 (chưa có PR).
- **CSS theo shell (Fix round 1):** `app/manager/farm-zones/FarmZoneReadOnly.module.css`, `app/manager/profile/page.module.css`, `components/features/ledger/ledger.module.css`, `components/features/pesticide/PesticideCatalogue.module.css`, `components/features/schedule/HarvestCalendar.module.css`, `components/features/weighing/weighing.module.css`, `components/layout/AppShell/manager-page.module.css`: thêm quy tắc gắn với `[data-workspace-route]` hoặc `[data-workspace-embedded]` (tắt trang trí `::before` trong shell); selector cũ giữ nguyên ngoài shell.

- **Test của Core, batch 2 (W3-20/21):** `apps/web/src/__tests__/design/no-hardcoded-colors.test.ts` đã có dòng `--ws-band-offset` trong danh sách biến runtime (từ fix round 1): shell đặt biến này khi băng demo hiện. `.env.example` (gốc repo UI): ghi chú cờ demo đã trỏ tới `docker/.env.local`, file mà Compose đọc; biến `DXOS_WORKSPACE_DEMO` không còn được khai báo ở file gốc, vì Compose không đọc file này.

- **Probe demo tắt trên stack phát hành (W3-19):** `.github/workflows/release-acceptance.yml` (job boot: một bước chạy spec demo tắt sau bước kiểm tra nhật ký kiểm toán, và một bước ghi đè: tạo lại `web` với `DXOS_WORKSPACE_DEMO=1` trong `docker/.env.local`, kiểm tra trong container, rồi chạy lại spec; đặt trước bước gom nhật ký); `platform/tests/test_release_manifest.py` (ghim thứ tự bước mới và kiểm bước ghi đè).

## D. Không thuộc lớp Workspace (phải đi qua Core)

Schema/migration Prisma (không đổi), `manifest.schema.json` (giữ nguyên bản Core), các manifest plugin Core, CLI, agent, domain Core, `package.json` (version giữ `1.46.0`). Mọi sửa đổi vào các file này phải vào Core trước.

## E. Vấn đề phía Core cần theo dõi (không sửa tại repo UI)

- `scripts/check-domain-purity.sh` báo hai import vi phạm trong `domain/processing/lot-sources.ts` của Core 1.46.0 (file không đổi ở 1.46.0; CI không chạy script này).
- `GOAL_KEY_PATTERN` của Core không khớp khóa `revenue_30d_vnd` (có chữ số). Vitality tự dựng `PlanGoal` nên không đi qua bộ kiểm này; nếu về sau mục tiêu Vitality đi qua `CreateStrategyPlanUseCase`, Core cần nới mẫu hoặc đổi khóa thành dạng `<app_id>.<key>`.

## F. Bốn khác biệt kiểm thử so với Core (PO duyệt 2026-12-03)

Bốn bài kiểm thử gốc tại Core giữ nguyên như ở tag `v1.46.0` (cùng số dòng đã kiểm lại trên nhánh `integrate/core-1.46.0`); repo này chỉ thay đổi cách kiểm thử giao diện Workspace, vì giao diện Workspace v4 không có thanh bên (Sidebar) và thanh dưới (BottomNav) của Core. Nguyên tắc của PO: "Bài kiểm thử phải bảo vệ đúng hành vi và giá trị sản phẩm, không bắt buộc giao diện mới phải sao chép cấu trúc giao diện cũ."

| # | Bài kiểm thử Core (file, v1.46.0) | Bài kiểm thử Workspace thay thế (file) | Hành vi được bảo vệ | Ghi nhận |
|---|---|---|---|---|
| 1 | `apps/web/tests/e2e/story/custom-books.spec.ts`, dòng 138: trên trang sổ, `[data-testid=sidebar] [aria-current=page]` chỉ có 1 mục | `apps/web/tests/e2e/story/custom-books.spec.ts`, dòng 244-247: trong danh sách trang của launcher, đúng 1 mục có `aria-current="page"` và mục đó là liên kết của sổ | Trên trang một sổ, chỉ mục của chính sổ được đánh dấu hiện hành, không đánh dấu thêm mục chung "Sổ của HTX" | PO duyệt 2026-12-03 |
| 2 | `apps/web/tests/e2e/story/shrimp-farm.spec.ts`, dòng 91-93: thanh dưới `bottom-nav` của nông dân ST trên điện thoại (390 px) hiển thị và không có mục chè | `apps/web/tests/e2e/story/shrimp-farm.spec.ts`, dòng 93-96: Dock (`Thanh ứng dụng Dock`) hiển thị, có mục ứng dụng, và không có nút nào tên khớp `/chè\|OpenTea/i` | Nông dân HTX tôm không thấy mục nghiệp vụ chè trên điện thoại | PO duyệt 2026-12-03 |
| 3 | `apps/web/tests/e2e/story/dragon-fruit.spec.ts`, dòng 114: thanh dưới `bottom-nav` của nông dân BT trên điện thoại không có mục chè | `apps/web/tests/e2e/story/dragon-fruit.spec.ts`, dòng 115-118: cùng kiểm tra Dock như dòng 2 cho nông dân HTX thanh long | Nông dân HTX thanh long không thấy mục nghiệp vụ chè trên điện thoại | PO duyệt 2026-12-03 |
| 4 | `apps/web/tests/e2e/story/shrimp-farm.spec.ts`, dòng 164-166: 26 nhãn đầu của thanh bên (sidebar) bằng `TEA_MANAGER_MENU` theo đúng thứ tự | `apps/web/tests/e2e/story/shrimp-farm.spec.ts`, dòng 175-178: 15 trang chè đầu của danh sách trang nhóm OpenTea trên launcher bằng `TEA_PAGES` theo đúng thứ tự; dòng 182-186: 26 nhãn menu trên các dòng spotlight theo đúng thứ tự | Thứ tự điều hướng của quản lý HTX chè không đổi khi chuyển sang Workspace | PO duyệt 2026-12-03 |

Ghi chú: `TEA_MANAGER_MENU` có 26 nhãn (chú thích cũ ghi "24 mục" đã được sửa). Bước bấm thật thêm sau đó: `shrimp-farm.spec.ts`, dòng 192-215 (khối riêng, không nằm trong khối serial), bấm mục "Ao nuôi" trong danh sách trang của "Nuôi tôm" trên launcher, và kiểm launcher đóng, `iframe[title="Nuôi tôm"]` có `src` `/manager/apps/shrimp-farm/ponds`, tiêu đề "Ao nuôi" hiện trong khung, URL trang trên không đổi (`WorkspaceShell.tsx` openCatalogRoute 715, khung 1075-1181). Danh sách 15 trang chè trên launcher không chứa các trang lõi (Tổng quan, Chatbot, Kho ứng dụng, ...), nên thứ tự đầy đủ được kiểm trên dòng spotlight, là một bề mặt Workspace khác.

### F.2 Khác biệt kiểm thử khác so với Core (ghi nhận, CHƯA được chủ dự án chấp nhận)

Các khác biệt dưới đây do Tech Lead ghi nhận ngày 2026-12-03. Chủ dự án CHƯA chấp nhận chúng: phê duyệt vòng 4 của chủ dự án chỉ nêu bốn khác biệt ở mục F ở trên. Dòng "Core" ghi số dòng trong `apps/web/tests/e2e/...` của tag `v1.46.0`; dòng "nhánh" ghi số dòng trên `integrate/core-1.46.0`. Số dòng đã kiểm bằng `awk` trên nhánh này.

| # | Core: file (dòng) làm gì | Nhánh: file (dòng) làm gì | Không còn kiểm |
|---|---|---|---|
| a1 | `story/dragon-fruit.spec.ts` (Core 101-102): sidebar không chứa `NO_TEA`, sidebar chứa tên HTX | nhánh 101-102: `expectNoTeaInMenu` (spotlight và text launcher, `helpers/workspace-menu.ts:180-186`), `expectCooperativeName` (nút tenant hoặc chân launcher, `workspace-menu.ts:256`) | Chữ khác của sidebar ngoài dữ liệu menu và launcher không còn được đọc |
| a2 | `story/lychee-orchard.spec.ts` (Core 124-125) | nhánh 116-117, cùng cơ chế như a1 | như a1 |
| a3 | `story/rice-coop.spec.ts` (Core 107-108) | nhánh 99-100, cùng cơ chế như a1 | như a1 |
| a4 | `story/shrimp-farm.spec.ts` (Core 56-58 quản lý, 78-79 cán bộ, 84-85 nông dân) | nhánh 58-60, 80-81, 86-87 (`expectMenuEntry`, `expectNoTeaInMenu`, `expectCooperativeName`); kiểm `main` còn nguyên ở nhánh 82 và 88 | như a1 |
| b1 | `story/households-core.spec.ts` (Core 29-31): dưới 1024 px bấm "Mở menu" rồi bấm liên kết trong sidebar | nhánh 30-31: `clickMenu` gọi `gotoMenuEntry` ở mọi độ rộng (launcher) | Nút hamburger "Mở menu" và sidebar lệch khung trên điện thoại: Workspace không có điều khiển này |
| b2 | `story/lychee-orchard.spec.ts` (Core 29-40, bấm "Mở menu" ở 38; tiêu đề phone ở 161) | nhánh 31-36 (`openMenu`: mục launcher hiện và trong khung, không bấm nút nào), tiêu đề phone ở 153 | như b1 |
| b3 | `story/rice-coop.spec.ts` (Core 31-40, bấm "Mở menu" ở 38; tiêu đề phone ở 143) | nhánh 31-36, tiêu đề phone ở 135 | như b1 |
| c | 13 spec (không tính helper và tea-a3): các bước bấm liên kết menu | 31 dòng gọi `gotoMenuEntry(` ngoài dòng import (đếm bằng `grep -v '^import'`; theo file: app-kit 1, app-store 2, business-apps 5, custom-books 1, dragon-fruit 6, hello-node 1, households-core 1, htx-dashboard 1, lychee-orchard 1, rice-coop 1, shrimp-farm 3, tea-tour 2, store-screenshots 6). Đó là số dòng, không phải số bước: ba spec households-core, lychee-orchard và rice-coop bọc `gotoMenuEntry` trong `clickMenu`/`goTo`, được gọi 3, 4 và 3 lần, nên số chỗ gọi thật là 38 (32 nếu không tính 6 chỗ của công cụ chụp ảnh `store-screenshots`). `gotoMenuEntry` (`workspace-menu.ts:213-231`): liên kết `A` chỉ đọc `href` rồi `page.goto`, không bấm; ô launcher bấm "Mở", đọc `src` khung, đóng khung, rồi `goto` | Không còn bước bấm liên kết và điều hướng tự nhiên của người dùng. Bấm thật còn lại trên mục menu: `shrimp-farm.spec.ts` nhánh 204 (khối 192-215) |
| d | `helpers/keycloak-login.ts`: không có bước đổi tỉ lệ giao diện | nhánh `keycloak-login.ts:16` (`fullScale = true`), `:23` gọi `setFullInterfaceScale` (`workspace-menu.ts:239-248`); `tea-a3.spec.ts` nhánh 74 và 121 truyền `false` (80%) | Đổi môi trường: mọi spec gọi `keycloakLogin` chạy ở 100%; chỉ tea-a3 giữ 80% |
| e | `story/tea-a3.spec.ts` (Core 109): `getByRole('status')` có text "Đã gửi cán bộ kỹ thuật xem" | nhánh 110: `getByRole('status').filter({ hasText })` rồi cùng text | Một status có text khác không còn làm bài này đỏ |
| f | `story/custom-books.spec.ts` (Core 260): `getByTestId('sidebar')` hiện trong lúc sổ bị tắt | nhánh 267-269: `workspace-shell` hiện, cộng `expectMenuEntry` "Kho ứng dụng" và "Sổ của HTX" | Phần tử sidebar không còn được kiểm; tên mục kiểm trên spotlight |
| g | Các kiểm "có mục" theo nhãn | `expectMenuEntry(page, label)` (`workspace-menu.ts:193-199`) đọc dòng spotlight, không đọc ô launcher | Ô launcher của nhãn không được kiểm riêng |
| h | Core không do lớp Workspace sửa, không có trong `ci.yml`: `officer-farmer-dashboard.spec.ts` 31-34, 45 (sidebar, bottom-nav); `story-8-2-officer-dashboard.spec.ts` 60-62 (sidebar); `signout.spec.ts` 15-23 (sidebar); `layout/appshell.spec.ts` (mọi test là `test.skip`, dòng 12-115) | không đổi | Các spec này sẽ đỏ nếu chạy trên Workspace; hiện không chạy trong CI |

Vấn đề sản phẩm được ghi trong chú thích của tea-a3 (nhánh 73 và 120: "lot modal bị cắt ... Dock nằm dưới điểm bấm 'Tạo lô hàng'") chưa được kiểm chứng trên nhánh; xem báo cáo Fix round 1.
