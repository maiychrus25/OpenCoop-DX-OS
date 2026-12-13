<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
<div align="center">
  <img src="./docs/assets/readme-banner.png" alt="OpenCoop DX-OS — One Open Core. Connected Operations. Human-Governed AI." width="100%" />

  <h1>OpenCoop DX-OS</h1>
  <p><strong>Hệ điều hành chuyển đổi số mã nguồn mở cho hợp tác xã và tổ chức</strong></p>
  <p><em>Một lõi mở. Nhiều mô hình vận hành. Con người làm chủ trí tuệ nhân tạo.</em></p>
  <p>
    <a href="https://app.ahv.one"><strong>Trải nghiệm OpenCoop</strong></a> ·
    <a href="https://opencoop.ahv.one/docs/">Tài liệu</a> ·
    <a href="#bắt-đầu-nhanh">Bắt đầu nhanh</a> ·
    <a href="./README.en.md">English</a>
  </p>

  <p>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-465c7e?style=flat-square" alt="License: MIT" /></a>
    <a href="./DEPENDENCIES.md"><img src="https://img.shields.io/badge/core-OSI%20licenses-465c7e?style=flat-square" alt="Open source core" /></a>
    <a href="./REUSE.toml"><img src="https://img.shields.io/badge/REUSE-3.3-465c7e?style=flat-square" alt="REUSE" /></a>
    <a href="https://github.com/maiychrus25/OpenCoop-DX-OS/releases"><img src="https://img.shields.io/github/v/release/maiychrus25/OpenCoop-DX-OS?style=flat-square&amp;color=465c7e" alt="Release" /></a>
    <a href="https://github.com/maiychrus25/OpenCoop-DX-OS/actions/workflows/ci.yml"><img src="https://github.com/maiychrus25/OpenCoop-DX-OS/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI Quality Gate" /></a>
    <a href="https://vfossa.vn/tin-tuc/cong-bo-ket-qua-olp-2026-khoi-thi-phan-mem-nguon-mo-804.html"><img src="https://img.shields.io/badge/OLP_2026_PMNM-Gi%E1%BA%A3i_Ba_%C2%B7_ICTU.QK%C4%90-b45309?style=flat-square" alt="OLP 2026 PMNM: Giải Ba · ICTU.QKĐ" /></a>
    <br />
    <a href="./docker/docker-compose.yml"><img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&amp;logo=docker&amp;logoColor=white" alt="Docker Compose" /></a>
    <a href="./apps/web"><img src="https://img.shields.io/badge/Web-Next.js_14-111827?style=flat-square&amp;logo=next.js&amp;logoColor=white" alt="Next.js 14" /></a>
    <a href="./platform/cli"><img src="https://img.shields.io/badge/SDK-Go_%7C_Python_%7C_Node-0D9488?style=flat-square" alt="SDK Go | Python | Node" /></a>
    <a href="./apps/web/prisma/schema.prisma"><img src="https://img.shields.io/badge/Database-PostgreSQL_16-336791?style=flat-square&amp;logo=postgresql&amp;logoColor=white" alt="PostgreSQL 16" /></a>
    <a href="./docker/keycloak"><img src="https://img.shields.io/badge/Auth-Keycloak_24-4D4D4D?style=flat-square&amp;logo=keycloak&amp;logoColor=white" alt="Keycloak 24" /></a>
  </p>

  <sub>Đội <strong>ICTU.QKĐ</strong> (Trường ĐH CNTT &amp; Truyền thông – ĐH Thái Nguyên) · <strong>Giải Ba</strong> Khối Phần mềm Nguồn mở – Olympic Tin học Sinh viên Việt Nam lần thứ 35 (OLP'26)</sub>
</div>

---

## OpenCoop là gì?

OpenCoop DX-OS là nền tảng chuyển đổi số lõi mở, có thể tự triển khai, được phát triển với trọng tâm là các hợp tác xã (HTX) Việt Nam và khả năng mở rộng cho các tổ chức có mô hình vận hành khác nhau.

Ở nhiều HTX, nhật ký sản xuất, phiếu thu mua, công nợ, chứng nhận và thông tin bán hàng nằm rải rác trên giấy, bảng tính và các kênh trao đổi. Khi dữ liệu không liên thông, người quản lý khó kiểm chứng thông tin, xã viên khó đối soát quyền lợi, và mỗi lần mở rộng nghiệp vụ lại phát sinh một hệ thống mới.

OpenCoop tiếp cận vấn đề từ kiến trúc: xây dựng **một lõi dùng chung**, chuẩn hóa định danh, dữ liệu, quy trình và các dịch vụ nền tảng; sau đó bổ sung nghiệp vụ theo từng ngành qua plugin. AI tham gia hỗ trợ vận hành trong các giới hạn được định nghĩa, thay vì trở thành một điểm ra quyết định thiếu kiểm soát.

Dự án được phát triển dựa trên phương pháp luận [Hệ điều hành Doanh nghiệp số (DX-OS)](https://opendigitransform.gitbook.io/dx-os) của TS. Tạ Tuấn Anh, theo chủ đề [DX-OS Open-Core — OLP PMNM 2026](https://www.vfossa.vn/tin-tuc/de-thi-phan-mem-nguon-mo-olp-2026-798.html), và đạt **Giải Ba** chung cuộc tại [Khối thi Phần mềm nguồn mở — OLP 2026](https://vfossa.vn/tin-tuc/cong-bo-ket-qua-olp-2026-khoi-thi-phan-mem-nguon-mo-804.html).

> **Lưu ý phiên bản:** Bản phát hành mà tài liệu này mô tả là [v2.1.1](https://github.com/maiychrus25/OpenCoop-DX-OS/releases/tag/v2.1.1), bao gồm lớp Workspace và các công việc Wave mới. Xem [CHANGELOG](./CHANGELOG.md), [tài liệu hệ thống](./docs/README.md) và [giới hạn đã biết](./docs/deviation-register.md) trước khi đánh giá trạng thái triển khai. Các bằng chứng của một phiên bản không mặc nhiên áp dụng cho phiên bản khác.

### Ghi nhận tại OLP 2026 — Khối Phần mềm nguồn mở

<p align="center">
  <img src="./docs/assets/olp-2026-third-prize.jpg" alt="Đội ICTU.QKĐ nhận Giải Ba Khối Phần mềm nguồn mở tại Olympic Tin học Sinh viên Việt Nam lần thứ 35 (OLP 2026) tại VKU Đà Nẵng" width="88%" />
  <br />
  <sub>Đội <strong>ICTU.QKĐ</strong> — Trường Đại học Công nghệ Thông tin và Truyền thông, Đại học Thái Nguyên (ICTU) nhận <strong>Giải Ba</strong> Khối Phần mềm nguồn mở tại OLP'26 (VKU Đà Nẵng, 11/12/2026). Thành viên: <strong>Nguyễn Bá Quyến</strong>, <strong>Vũ Đình Đạt</strong>, <strong>Nịnh Thanh Khương</strong> · <a href="https://vfossa.vn/tin-tuc/cong-bo-ket-qua-olp-2026-khoi-thi-phan-mem-nguon-mo-804.html">Công bố kết quả chính thức của VFOSSA</a>.</sub>
</p>

## Kiến trúc H-P-D-I: từ tác nghiệp đến điều hành thông minh

OpenCoop hiện thực hóa bốn không gian của DX-OS. Thay vì xem chuyển đổi số là việc mua thêm phần mềm, nền tảng hướng tới chuyển dịch các thao tác lặp lại từ con người sang quy trình, dữ liệu và AI, với trách nhiệm và quyền kiểm soát được xác định rõ.

| Không gian | Năng lực nền tảng | Giá trị đối với tổ chức |
| --- | --- | --- |
| **H · Human** | Định danh tập trung, vai trò, thành viên, tài liệu P.A.R.A., thông báo và giao diện theo vai trò | Tập trung tri thức, giảm phân mảnh công việc và tạo điểm tiếp cận thống nhất |
| **P · Process** | Quy trình nghiệp vụ, rào chắn Poka-Yoke, mini-app, Core Action API và hộp sự kiện `core.outbox` | Ngăn sai sót tại điểm phát sinh; liên thông các quy trình mà không gắn cứng vào một ngành |
| **D · Data** | PostgreSQL, phân quyền theo HTX, kiểm toán chuỗi băm, lưu trữ tệp, telemetry MQTT, truy xuất lô | Dữ liệu có cấu trúc, có nguồn gốc và có thể kiểm chứng |
| **I · Intelligence** | Trợ lý tri thức, AI Agentic, đề xuất nghiệp vụ có bằng chứng, phê duyệt và Autopilot giới hạn | Giảm thao tác lặp lại, hỗ trợ quyết định và giữ quyền giám sát của con người |

H-P-D-I là kiến trúc logic; ba tầng dưới đây là cách OpenCoop tổ chức phần mềm. Hai góc nhìn bổ trợ nhau, không phải hai cách phân chia thay thế cho nhau.

## Một lõi mở, nhiều hệ sinh thái nghiệp vụ

<p align="center">
  <img src="./docs/images/diagrams/three-tier-architecture.gif" alt="Mô hình ba tầng OpenCoop DX-OS" width="100%" />
</p>

| Tầng | Vai trò |
| --- | --- |
| **01 · Open Core** | Lõi định danh, phân quyền, gateway, cơ sở dữ liệu, lưu trữ, kiểm toán, sự kiện, IoT, AI và công cụ phát triển plugin. Có chế độ headless, không cần giao diện. |
| **02 · Ứng dụng ngang** | Các năng lực dùng chung giữa ngành: `custom-books` (sổ tự tạo), `coop-finance` (mua chung, ứng vốn và cho vay nội bộ), `coop-ledger` (sổ cái và quyết toán xã viên). |
| **03 · Ứng dụng ngành dọc** | Các quy trình chuyên ngành: chè, tôm, vải thiều, lúa gạo và thanh long; cùng các mini-app bổ trợ. |

Mỗi plugin độc lập được mô tả bằng `app.yaml`, có thể khai báo runtime, migration, vai trò, route, dashboard, telemetry, sự kiện và hành động AI theo hợp đồng nền tảng. Các plugin độc lập sử dụng API/dịch vụ dùng chung, không phải sửa mã lõi để tích hợp. Gói OpenTea là ngành tham chiếu đầu tiên, có lịch sử nghiệp vụ tích hợp sẵn; việc bóc tách dần được mô tả trong [ADR 0006](./docs/adr/0006-opencoop-multi-coop-agentic-dxos.md).

### Các ngành tham chiếu

| Ngành | Nghiệp vụ tiêu biểu | Minh chứng mã nguồn |
| --- | --- | --- |
| **Chè · OpenTea** | Nhật ký canh tác, kiểm tra thời gian cách ly (PHI), giá và cân búp, chế biến, lô hàng, truy xuất, quyết toán | [`apps/web`](./apps/web), [`tea-shop`](./miniapps/tea-shop), [`tea-cupping`](./miniapps/tea-cupping), [`ocop-dossier`](./miniapps/ocop-dossier) |
| **Nuôi tôm** | Ao nuôi, giống, thức ăn, đo chất lượng nước, cảnh báo oxy thấp, thu hoạch và truy xuất | [`shrimp-farm`](./miniapps/shrimp-farm) |
| **Vải thiều** | Khối vườn, nhật ký phun, khóa PHI, lô thu hoạch và hồ sơ chiếu xạ xuất khẩu | [`lychee-orchard`](./miniapps/lychee-orchard) |
| **Lúa gạo** | Thửa ruộng, lịch thời vụ, vật tư, đo mực nước AWD và lô thu hoạch | [`rice-coop`](./miniapps/rice-coop) |
| **Thanh long** | Vườn, đợt hoa, chong đèn, vùng trồng, cơ sở đóng gói, kiểm soát theo thị trường và kho lạnh | [`dragon-fruit`](./miniapps/dragon-fruit) |

Các ngành dùng chung hạ tầng nhưng có quy tắc nghiệp vụ riêng. Không phải mọi chức năng hay chuẩn xuất khẩu đều giống nhau giữa các plugin; xem manifest, tài liệu và bộ kiểm thử của từng ngành để biết phạm vi cụ thể.

## Trải nghiệm sản phẩm

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/screenshots/web/director-board.png" alt="Bảng điều hành HTX" width="100%" />
      <strong>Điều hành HTX</strong><br/><sub>Chỉ số vận hành, sản lượng, giá thu mua và cảnh báo.</sub>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/screenshots/web/app-store.png" alt="Kho ứng dụng" width="100%" />
      <strong>Kho ứng dụng</strong><br/><sub>Mở rộng nghiệp vụ theo mô hình của từng tổ chức.</sub>
    </td>
  </tr>
  <tr>
    <td valign="top">
      <img src="./docs/screenshots/web/lot-trace.png" alt="Trang truy xuất nguồn gốc lô hàng" width="100%" />
      <strong>Truy xuất nguồn gốc</strong><br/><sub>Trang QR công khai và dữ liệu bằng chứng của lô.</sub>
    </td>
    <td valign="top">
      <img src="./docs/screenshots/web/settlement-slip.png" alt="Phiếu quyết toán và VietQR" width="100%" />
      <strong>Minh bạch quyền lợi xã viên</strong><br/><sub>Phiếu quyết toán, đối trừ công nợ và VietQR.</sub>
    </td>
  </tr>
</table>

<sub>Ảnh chụp được lưu trong repository; có thể thuộc giao diện phiên bản trước. Không dùng ảnh minh họa để thay thế bằng chứng sản phẩm.</sub>

### Một chu trình vận hành khép kín

Lấy chuỗi giá trị chè làm ví dụ:

<p align="center">
  <img src="./docs/images/diagrams/tea-value-chain-flow.gif" alt="Chu trình vận hành khép kín chuỗi giá trị chè trên OpenCoop DX-OS" width="100%" />
</p>

Từ dữ liệu hiện trường đến nghiệp vụ thu mua, chế biến và quyết toán, các điểm kiểm soát giúp người quản lý phát hiện sai lệch và xã viên có căn cứ đối soát. AI hỗ trợ phân tích, nhưng các quyết định liên quan đến an toàn thực phẩm và tiền cần cơ chế phê duyệt của con người.

### Vai trò sử dụng

| Vai trò | Nhiệm vụ chính |
| --- | --- |
| Quản trị nền tảng | Quản lý tổ chức, cấu hình tích hợp, danh mục và ngân sách AI |
| Trưởng HTX | Điều hành, cài ứng dụng, duyệt đề xuất, quản trị và quyết toán |
| Kế toán | Thu mua, vật tư ứng trước, công nợ và phiếu thanh toán |
| Cán bộ kỹ thuật | Kiểm tra hiện trường, duyệt nhật ký, mùa vụ, chế biến và truy xuất |
| Xã viên / nông hộ | Nhật ký sản xuất, theo dõi lịch, thông báo và quyền lợi tài chính |

## Điều gì tạo nên OpenCoop DX-OS?

**Lõi mở có thể tự triển khai.** PostgreSQL, Keycloak, APISIX, Hasura, SeaweedFS và các dịch vụ nền tảng được tổ chức thành một stack Docker Compose. n8n và API LLM bên ngoài là các tích hợp tùy chọn, không phải điều kiện để dựng lõi.

**Đa tổ chức và kiểm soát truy cập.** Định danh gắn với `htx_code`, kiểm tra quyền tại gateway và giới hạn dữ liệu theo tenant. Các đường gọi plugin được kiểm soát theo hợp đồng; nguyên tắc fail-closed từ chối yêu cầu thiếu thông tin xác thực cần thiết.

**Tích hợp có hợp đồng, không tích hợp bằng cách chép dữ liệu.** `app.yaml`, SDK Go/Python/Node.js, Core Action API và transactional outbox tạo khả năng mở rộng theo miền. Hộp sự kiện phân phối theo cơ chế at-least-once, với retry và ghi nhận lỗi; bên nhận cần xử lý lũy đẳng.

**AI có rào chắn.** Tác tử đọc dữ liệu, phân tích và tạo đề xuất có bằng chứng. Các thao tác rủi ro thấp có thể được tự động hóa trong chính sách do người quản lý cho phép; các nghiệp vụ tiền và an toàn thực phẩm không được giao quyền tự động theo cách bỏ qua người duyệt. LLM cục bộ qua Ollama là một lựa chọn; các dịch vụ ngoài không bắt buộc.

**Dữ liệu có thể kiểm chứng.** Audit log với chuỗi băm SHA-256 giúp phát hiện thay đổi trên phạm vi được kiểm toán. Gói bằng chứng có hỗ trợ chữ ký Ed25519; tài liệu tải lên đi qua cơ chế kiểm dịch, và thông tin công khai được giới hạn theo nghiệp vụ. Đây là các cơ chế bảo vệ và kiểm chứng, không phải tuyên bố bảo mật tuyệt đối hay chứng nhận pháp lý.

## Kiến trúc kỹ thuật

<p align="center">
  <img src="./docs/images/diagrams/system-architecture-flow.gif" alt="Kiến trúc hệ thống OpenCoop DX-OS" width="100%" />
</p>

| Lớp | Công nghệ và thành phần |
| --- | --- |
| Web và nghiệp vụ | Next.js, React, TypeScript, Prisma, Zod; Hexagonal Architecture (domain, application, adapters) |
| Định danh và API | Keycloak/OIDC, Apache APISIX, Hasura GraphQL |
| Dữ liệu và kiểm toán | PostgreSQL, PostGIS, pgvector, `audit.events`, `core.outbox` |
| Tài liệu và IoT | SeaweedFS (S3), ClamAV, Mosquitto MQTT, DataOps |
| AI | `dxos-agent`, Ollama, FastAPI, Piper, whisper.cpp; nhà cung cấp LLM ngoài tùy chọn |
| Mở rộng | `dxos` CLI, app manifest, SDK Go/Python/Node.js, mini-app; n8n tùy chọn |
| Đóng gói và kiểm thử | Docker Compose, GitHub Actions, Jest, Playwright, pytest, Go tests |

Chi tiết: [quyết định kiến trúc](./docs/adr/), [API contract](./docs/api-contract.md), [database schema](./docs/database-schema.md), [danh mục giấy phép](./DEPENDENCIES.md).

## Bắt đầu nhanh

Yêu cầu: Git, Docker, Docker Compose (v2.24+ theo hướng dẫn hiện tại) và Make. Máy ít RAM có thể dùng cấu hình lõi; xem [hướng dẫn cài đặt](./docs/dev-setup.md). Chỉ dựng demo trên môi trường cô lập với dữ liệu mẫu. Không dùng thông tin xác thực mẫu cho hệ thống chứa dữ liệu thật.

### 1. Chạy bản phát hành từ image dựng sẵn

```bash
git clone https://github.com/maiychrus25/OpenCoop-DX-OS.git
cd OpenCoop-DX-OS
git checkout v2.1.1
cp .env.example .env.local
cp docker/.env.local.example docker/.env.local
# Dien cac bien va secret theo docs/dev-setup.md truoc khi chay.
make demo-up OPENTEA_VERSION=2.1.1
```

Mở `http://localhost:3000`. Tài khoản, OTP demo và luồng trình diễn được hướng dẫn tại [docs/dev-setup.md](./docs/dev-setup.md). Lệnh tải model và chuẩn bị dữ liệu demo theo cấu hình của phiên bản; không chạy lại trên database production.

<details>
<summary>Triển khai hoặc nâng cấp từ gói phát hành <code>tar.gz</code> (image GHCR dựng sẵn)</summary>

Từ trang bản phát hành, tải `opencoop-dx-os-2.1.1-deploy.tar.gz` (gói triển khai, không có Makefile) và `SHA256SUMS`; tải thêm `opencoop-dx-os-2.1.1-source.tar.gz` (mã nguồn tại tag) nếu muốn dựng từ nguồn. Quy trình đầy đủ, kể cả lùi về bản trước, nằm ở [docs/upgrading.md](./docs/upgrading.md).

```bash
# Kiểm tổng kiểm của tệp đã tải (macOS: shasum -a 256 -c --ignore-missing SHA256SUMS), giải nén và vào thư mục gói
sha256sum -c --ignore-missing SHA256SUMS
tar -xzf opencoop-dx-os-2.1.1-deploy.tar.gz && cd opencoop-dx-os-2.1.1-deploy
export OPENTEA_VERSION=2.1.1
# Lần đầu triển khai gói phát hành (thứ tự bắt buộc: postgres -> platform-init -> migrate -> platform-init -> up -d --no-build)
COMPOSE="docker compose --env-file docker/.env.local -f docker/docker-compose.yml -f docker/docker-compose.release.yml"
$COMPOSE pull web disease-api postgres migrate dxos-scanner dxos-ingest dxos-lifecycle dxos-outbox dxos-agent dxos-telegram dxos-zalo
$COMPOSE up -d --wait postgres && $COMPOSE run --rm platform-init && $COMPOSE --profile tools run --rm migrate && $COMPOSE run --rm platform-init && $COMPOSE up -d --no-build

# Nâng cấp gói đang chạy (giữ nguyên docker/.env.local từ thư mục cũ, dừng web và n8n trước khi migrate)
$COMPOSE --profile workflow stop web n8n
$COMPOSE pull web disease-api postgres migrate dxos-scanner dxos-ingest dxos-lifecycle dxos-outbox dxos-agent dxos-telegram dxos-zalo
$COMPOSE up -d --wait postgres && $COMPOSE run --rm platform-init && $COMPOSE --profile tools run --rm migrate && $COMPOSE run --rm platform-init && $COMPOSE up -d --no-build && $COMPOSE restart hasura apisix
# n8n thuộc profile `workflow`: `up -d` không bật lại nó; nếu bạn dùng n8n, bật bằng:
$COMPOSE --profile workflow up -d n8n
```

</details>

### 2. Biên dịch và chạy từ mã nguồn

Sau bước clone và cấu hình môi trường ở trên, thực hiện:

```bash
bash download-model.sh
make platform-up
make web-up
make demo-base-seed   # dữ liệu mẫu hai HTX TC và LB, chạy trong container
```

Tệp model được tải riêng và kiểm tra SHA-256 theo [`models.sha256`](./models.sha256). Để nạp dữ liệu demo cho database mới, làm theo [dev-setup](./docs/dev-setup.md) (bao gồm yêu cầu Node.js và Python khi chạy công cụ phát triển).

**Phạm vi sản phẩm.** Sản phẩm là hệ chính: lõi, web, mini-app và công cụ `dxos`. Hệ chính được dựng hoàn toàn bằng công cụ nguồn mở (Docker, GNU Make, Node.js, Python, Go) trên Linux, macOS hoặc Windows (WSL 2); gói triển khai và mười image của mỗi bản phát hành chỉ gồm hệ chính (gói nguồn là toàn bộ kho). Bốn ứng dụng trong `apps/` là phần đi kèm tuỳ chọn, không nằm trong gói triển khai và không cần để dựng hay chạy hệ chính: `apps/staff-desktop` và `apps/tea-iot` dùng WPF, dựng bằng .NET SDK nguồn mở và chỉ chạy trên Windows; `apps/hub-mobile` và `apps/staff-mobile` là ứng dụng Android, dựng bằng Flutter, Gradle và Android SDK. Kho không theo dõi dự án Xcode hay tệp nhị phân nào của công cụ dựng (không có `ios/`, không có `gradle-wrapper.jar`).

### 3. Chạy lõi không cần giao diện

Trên một stack thử nghiệm riêng đã cấu hình:

```bash
make up-headless
```

Đây là đường khởi chạy nền tảng không có web UI. Lõi hiện vẫn có các migration lịch sử liên quan OpenTea; không đồng nhất chế độ headless với việc mọi schema ngành đã được tách hoàn toàn.

Các tùy chọn `make up-core`, `make stop-extras`, `make up-docs`, `make up-ai` và `make up-workflow` giúp tổ chức cấu hình phù hợp nhu cầu. Xem [dev-setup](./docs/dev-setup.md) và tài liệu của release tương ứng trước khi nâng cấp hay phục hồi.

## Phát triển ứng dụng trên OpenCoop

Một plugin độc lập khai báo khả năng qua manifest, triển khai trong runtime riêng và kết nối các dịch vụ được cấp quyền của lõi.

```bash
# Tren stack dev da khoi tao; app mau Python.
./dxos install miniapps/hello
```

Đọc [`platform/apps/manifest.schema.json`](./platform/apps/manifest.schema.json) và [hướng dẫn viết mini-app](./docs/miniapps.md) để tìm hiểu cài đặt theo HTX, nâng cấp, gỡ ứng dụng, phân quyền, dữ liệu và SDK. Có thể bắt đầu từ [`hello`](./miniapps/hello), [`hello-node`](./miniapps/hello-node) hoặc plugin Go [`shrimp-farm`](./miniapps/shrimp-farm).

## Kiểm chứng và đánh giá mã nguồn mở

Không cần chỉ tin vào phần mô tả sản phẩm. Các tài liệu và lệnh dưới đây cung cấp điểm xuất phát để tự kiểm chứng trên đúng phiên bản.

| Nội dung đánh giá | Bằng chứng trong kho |
| --- | --- |
| Tự do sử dụng, sửa đổi và phân phối | [MIT](./LICENSE), [REUSE.toml](./REUSE.toml), [DEPENDENCIES.md](./DEPENDENCIES.md), [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md), [license-compliance](./docs/olp-2026/license-compliance.md), [LICENSES](./LICENSES/) |
| Tái lập sản phẩm | [Makefile](./Makefile), [Docker Compose](./docker/docker-compose.yml), [SBOM](./scripts/sbom.sh), [Releases](https://github.com/maiychrus25/OpenCoop-DX-OS/releases), [CHANGELOG](./CHANGELOG.md) |
| Cô lập tenant, tính toàn vẹn dữ liệu | [Database integration](./scripts/db-integration.sh), [platform tests](./platform/tests), [quy tắc hệ thống](./docs/rules-and-limits.md) |
| Tính mở và khả năng cắm ứng dụng | [Manifest schema](./platform/apps/manifest.schema.json), [SDK](./platform/cli), [mini-app smoke](./platform/tests/smoke-sectors.sh) |
| AI, bằng chứng và kiểm toán | [Agent](./platform/agent), [PostgreSQL init scripts](./platform/postgres/init), [API contract](./docs/api-contract.md) |
| Chất lượng và cộng đồng | [CI Quality Gate](https://github.com/maiychrus25/OpenCoop-DX-OS/actions/workflows/ci.yml), [Testing strategy](./docs/testing-strategy.md), [Contribution guide](./CONTRIBUTING.md) |
| Proof of Freedom | [Hồ sơ Proof of Freedom (21 điều kiện, bằng chứng và giới hạn)](./docs/olp-2026/POF-EVIDENCE.md) |

Các lệnh kiểm thử tiêu biểu (đọc điều kiện môi trường trong tài liệu kiểm thử trước khi chạy):

```bash
# Kiem tra ma web (can npm ci va cau hinh phu hop)
(cd apps/web && npm run check && npm test)

# Kiem tra nen tang va mini-app tren stack dev da khoi tao/seed
make platform-smoke
make apps-smoke

# Kiem thu bo SDK
pytest platform/cli/tests/test_sdk.py
```

- [Release Acceptance](https://github.com/maiychrus25/OpenCoop-DX-OS/actions/workflows/release-acceptance.yml)
- [Chiến lược kiểm thử](./docs/testing-strategy.md)

Kết quả kiểm thử cần đối chiếu với commit/tag và loại stack tương ứng; không suy ra nghiệm thu production chỉ từ unit test hoặc từ chế độ CI nhanh.

## Trạng thái và lộ trình

| Phạm vi | Trạng thái |
| --- | --- |
| Lõi đa HTX, nghiệp vụ tham chiếu, plugin, AI có người duyệt | Có trong bản phát hành v2.1.1; xem release và giới hạn cụ thể |
| Workspace OS, Studio DTI · HPDI · Vitality, AI Command Center mở rộng | Có trong bản phát hành v2.1.1; xem giới hạn cụ thể |
| `org-hrm`, `org-erp` | Có manifest trong bản phát hành v2.1.1; phạm vi hiện tại là danh bạ/phòng ban/hồ sơ và tài sản cố định, không phải một bộ HRM/ERP đầy đủ |
| Các Wave mới, quản trị dữ liệu và chính sách phê duyệt mở rộng | Theo cờ tính năng và cổng nghiệm thu; xem CHANGELOG, tài liệu và CI |

Các hạn chế đáng lưu ý: kết nối Zalo hai chiều cần xác minh OA thực; việc tách hoàn toàn ngành chè khỏi lõi còn các hạng mục chuyển tiếp; nhiều tính năng sau 1.46.0 nằm sau công tắc `DXOS_*` (ví dụ `DXOS_MONEY_STEP_UP`, `DXOS_DOC_LIFECYCLE`) và tắt theo mặc định trong v2.1.1. Không sử dụng bản demo như cam kết phù hợp production. Xem [deviation register](./docs/deviation-register.md), [rules and limits](./docs/rules-and-limits.md) và [lộ trình v2](./docs/product-roadmap-v2.md).

## Khám phá kho mã nguồn

```text
OpenCoop-DX-OS/
├── apps/         # Web, API AI và các ứng dụng khách
├── miniapps/     # Plugin nghiệp vụ độc lập và app mẫu
├── platform/     # Gateway, agent, CLI, outbox, dataops, bảo mật và tích hợp
├── ai-models/    # Model cards và cấu hình mô hình
├── database/     # Script và dữ liệu PostgreSQL
├── docker/       # Hạ tầng Docker Compose, định danh và cấu hình
├── docs/         # Kiến trúc, nghiệp vụ, kiểm thử, hướng dẫn và master plan
├── workflows/    # Luồng tự động hóa tùy chọn
├── scripts/      # Công cụ kiểm chứng và triển khai
└── .github/      # CI, release và quy trình dự án
```

| Bạn muốn | Tài liệu |
| --- | --- |
| Hiểu dự án và quyết định thiết kế | [Web tài liệu](https://opencoop.ahv.one/docs/) · [Documentation index](./docs/README.md) · [ADR](./docs/adr/) |
| Cài đặt, vận hành và quy tắc | [Dev setup](./docs/dev-setup.md) · [Rules and limits](./docs/rules-and-limits.md) |
| Triển khai, nâng cấp và lùi phiên bản | [Upgrading](./docs/upgrading.md) |
| Tích hợp hoặc phát triển plugin | [API contract](./docs/api-contract.md) · [Mini-app guide](./docs/miniapps.md) |
| Đọc chiến lược chất lượng và giới hạn | [Testing strategy](./docs/testing-strategy.md) · [Rules and limits](./docs/rules-and-limits.md) · [Deviation register](./docs/deviation-register.md) |
| Hiểu lớp Workspace đang tích hợp | [Workspace layer](./docs/workspace-layer.md) · [CHANGELOG](./CHANGELOG.md) |

## Đóng góp cho OpenCoop

OpenCoop hoan nghênh các đóng góp về nghiệp vụ HTX, plugin ngành mới, kiểm thử, tài liệu, khả năng tiếp cận và bản địa hóa. Hãy mở [GitHub Issue](https://github.com/maiychrus25/OpenCoop-DX-OS/issues) để trao đổi trước những thay đổi lớn; đọc [CONTRIBUTING.md](./CONTRIBUTING.md) và [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) trước khi gửi Pull Request. Nếu phát hiện lỗ hổng, báo cáo theo [SECURITY.md](./SECURITY.md), không công khai chi tiết khai thác qua issue.

## Giấy phép và ghi nhận

Mã nguồn dự án phát hành theo [MIT](./LICENSE). Các thành phần lõi sử dụng giấy phép nguồn mở được OSI công nhận theo [DEPENDENCIES.md](./DEPENDENCIES.md); mỗi thành phần và tài nguyên giữ giấy phép tương ứng. n8n (Sustainable Use License) và dịch vụ LLM bên ngoài được phân tách như các tích hợp tùy chọn, không được trình bày là thành phần OSI. Xem [REUSE.toml](./REUSE.toml) và [LICENSES/](./LICENSES/) để tra cứu thông tin bản quyền và giấy phép. Tài liệu bên thứ ba mà kho mã mang theo được liệt kê trong [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md); n8n tắt theo mặc định (`make up-workflow` bật nó, [ADR 0008](./docs/adr/0008-n8n-optional-component.md)), và bản phát hành v2.1.1 đính kèm SBOM SPDX cho mã nguồn cùng từng image container.

Phương pháp luận tham chiếu: TS. **Tạ Tuấn Anh (OpenDigiTransform)**, [Hệ điều hành Doanh nghiệp số (DX-OS)](https://opendigitransform.gitbook.io/dx-os), giấy phép [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). OpenCoop là phần hiện thực hóa do đội ngũ OpenCoop Developers phát triển; không ngụ ý tác giả phương pháp luận hay ban tổ chức xác nhận hoặc bảo chứng sản phẩm.

---

<div align="center">
  <strong>OpenCoop Developers</strong><br/>
  <sub>One Open Core. Connected Operations. Human-Governed AI.</sub><br/>
  <sub>Chuyển đổi số là hành trình làm chủ cách tổ chức vận hành.</sub>
</div>
