<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
<div align="center">
  <img src="./docs/assets/readme-banner.png" alt="OpenCoop DX-OS — One Open Core. Connected Operations. Human-Governed AI." width="100%" />

  <h1>OpenCoop DX-OS</h1>
  <p><strong>Open-source digital transformation operating system for cooperatives and organizations</strong></p>
  <p><em>One Open Core. Connected Operations. Human-Governed AI.</em></p>
  <p>
    🇻🇳 <a href="./README.md"><strong>Tiếng Việt</strong></a> ·
    🇬🇧 <strong>English</strong> ·
    🌐 <a href="https://app.ahv.one"><strong>Experience OpenCoop</strong></a> ·
    📖 <a href="https://opencoop.ahv.one/docs/"><strong>Documentation</strong></a> ·
    🚀 <a href="#quickstart--verification"><strong>Quickstart</strong></a>
  </p>

  <p>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-465c7e?style=flat-square" alt="License: MIT" /></a>
    <a href="./DEPENDENCIES.md"><img src="https://img.shields.io/badge/core-OSI%20licenses-465c7e?style=flat-square" alt="Open source core" /></a>
    <a href="./REUSE.toml"><img src="https://img.shields.io/badge/REUSE-3.3-465c7e?style=flat-square" alt="REUSE" /></a>
    <a href="https://github.com/maiychrus25/OpenCoop-DX-OS/releases"><img src="https://img.shields.io/github/v/release/maiychrus25/OpenCoop-DX-OS?style=flat-square&amp;color=465c7e" alt="Release" /></a>
    <a href="https://github.com/maiychrus25/OpenCoop-DX-OS/actions/workflows/ci.yml"><img src="https://github.com/maiychrus25/OpenCoop-DX-OS/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI Quality Gate" /></a>
    <a href="https://vfossa.vn/tin-tuc/cong-bo-ket-qua-olp-2026-khoi-thi-phan-mem-nguon-mo-804.html"><img src="https://img.shields.io/badge/OLP_2026_FOSS-3rd_Prize_%C2%B7_ICTU.QK%C4%90-b45309?style=flat-square" alt="OLP 2026 FOSS: 3rd Prize · ICTU.QKĐ" /></a>
    <br />
    <a href="./docker/docker-compose.yml"><img src="https://img.shields.io/badge/Docker-Compose-2496ED?style=flat-square&amp;logo=docker&amp;logoColor=white" alt="Docker Compose" /></a>
    <a href="./apps/web"><img src="https://img.shields.io/badge/Web-Next.js_14-111827?style=flat-square&amp;logo=next.js&amp;logoColor=white" alt="Next.js 14" /></a>
    <a href="./platform/cli"><img src="https://img.shields.io/badge/SDK-Go_%7C_Python_%7C_Node-0D9488?style=flat-square" alt="SDK Go | Python | Node" /></a>
    <a href="./apps/web/prisma/schema.prisma"><img src="https://img.shields.io/badge/Database-PostgreSQL_16-336791?style=flat-square&amp;logo=postgresql&amp;logoColor=white" alt="PostgreSQL 16" /></a>
    <a href="./docker/keycloak"><img src="https://img.shields.io/badge/Auth-Keycloak_24-4D4D4D?style=flat-square&amp;logo=keycloak&amp;logoColor=white" alt="Keycloak 24" /></a>
  </p>

  <p>
    <a href="#live-ui-showcase">Live UI</a> •
    <a href="#3-tier-architecture-1-core--3-horizontal-apps--5-vertical-sectors">3-Tier Architecture</a> •
    <a href="#licensing-transparency-100-osi-core-vs-optional-add-ons">Licensing Transparency</a> •
    <a href="#quickstart--verification">Quickstart</a>
  </p>

  <sub>Team <strong>ICTU.QKĐ</strong> (ICTU – Thai Nguyen University) · <strong>Third Prize</strong>, Open-Source Software Track – 35th Vietnam Student Olympiad in Informatics (OLP'26)</sub>

</div>

> **Open-Source Multi-Sector Digital Transformation Operating System for Cooperatives** — *1 Shared Core (100% OSI) → 3 Horizontal Apps (Coop Law 2023) → 5 Vertical Sector Plugins (Go / Python / Node) · Agentic AI Workshop · Tamper-Evident QR Traceability.*

<p align="center">
  <img src="./docs/assets/olp-2026-third-prize.jpg" alt="Team ICTU.QKĐ receiving Third Prize in the Open-Source Software Track at the 35th Vietnam Student Olympiad in Informatics (OLP 2026) in Da Nang" width="88%" />
  <br />
  <sub><strong>Third Prize — OLP 2026 Open-Source Software Track (DX-OS Open-Core)</strong> · Team <strong>ICTU.QKĐ</strong> (University of Information and Communication Technology – Thai Nguyen University, ICTU: <strong>Nguyen Ba Quyen</strong>, <strong>Vu Dinh Dat</strong>, <strong>Ninh Thanh Khuong</strong>) · <a href="https://vfossa.vn/tin-tuc/cong-bo-ket-qua-olp-2026-khoi-thi-phan-mem-nguon-mo-804.html">Official VFOSSA Announcement</a></sub>
</p>

---

## Table of Contents

1. [Live UI Showcase](#live-ui-showcase)
2. [3-Tier Architecture: 1 Core → 3 Horizontal Apps → 5 Vertical Sectors](#3-tier-architecture-1-core--3-horizontal-apps--5-vertical-sectors)
3. [Licensing Transparency: 100% OSI Core vs Optional Add-ons](#licensing-transparency-100-osi-core-vs-optional-add-ons)

---

## Live UI Showcase

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/web/director-board.png" alt="Cooperative Director Workspace" />
      <br />
      <sub><strong>Director Board</strong>: windowed workspace shell, operational metrics &amp; approval queue</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/web/platform-multi-htx.png" alt="Multi-Cooperative Platform Console" />
      <br />
      <sub><strong>Multi-Coop Platform</strong>: strict <code>htx_code</code> tenant isolation across 8 agricultural cooperatives</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/web/app-store.png" alt="Tier-3 App Store" />
      <br />
      <sub><strong>Tier-3 App Store</strong>: install/remove sector mini-apps via <code>app.yaml</code> without editing Core</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/web/ai-command-center.png" alt="AI Command Center &amp; Human-in-the-Loop Approvals" />
      <br />
      <sub><strong>AI Command Center</strong>: 100% human-approved action queue, monthly budgets &amp; audit trail</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/screenshots/web/lot-trace.png" alt="Public Cooperative &amp; QR Lot Traceability" />
      <br />
      <sub><strong>Public Storefront &amp; QR Lots</strong>: audit-locked lot traceability under <code>/htx/&lt;code&gt;</code> &amp; <code>/q/&lt;lot&gt;</code></sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/screenshots/web/settlement-slip.png" alt="Append-Only Cooperative Ledger" />
      <br />
      <sub><strong>Append-Only Ledger</strong>: internal vs. external trade separation aligned with Cooperative Law 2023</sub>
    </td>
  </tr>
</table>

---

## 3-Tier Architecture: 1 Core → 3 Horizontal Apps → 5 Vertical Sectors

**OpenCoop DX-OS** follows an **Open-Core** multi-tenant architecture (**MIT**, 100% OSI Core components). Every vertical sector and horizontal app runs independently via `./dxos install` and `app.yaml`, communicating over the APISIX gateway, multi-language `dxos-cli` SDK (**Go, Python, Node.js**), and `core.outbox` without touching Core source code.

<p align="center">
  <img src="./docs/images/diagrams/three-tier-architecture-en.gif" alt="OpenCoop DX-OS 3-Tier Interconnected Architecture" width="100%" />
</p>

1. **Tier 1 — Shared Open-Core (100% OSI):** Keycloak 24 (`htx_code` JWT), Apache APISIX 3.19 (Fail-Closed HMAC gateway), PostgreSQL 16 + Hasura RLS, `dxos-outbox` (Go Event Bus + SHA-256 chain), SeaweedFS + ClamAV, MQTT NGSI-LD, and AI Command Center + `dxos-cli` SDK (**Go / Python / Node**).
2. **Tier 2 — 3 Horizontal Applications (Cooperative Law 2023):** `custom-books`, `coop-finance`, and `coop-ledger` shared across all tenant cooperatives without code duplication.
3. **Tier 3 — 5 Independent Vertical Sectors:** the four sector plugins `shrimp-farm`, `lychee-orchard`, `rice-coop`, and `dragon-fruit` plug cleanly via `./dxos install` + `app.yaml` and settle back to Tier 2 over `/api/internal/app-core/*` and `core.outbox` with zero Core edits; the tea pack ships inside the web and is switched per cooperative.

**Workspace OS.** The web interface is a desktop-style "operating system" (lock screen, Dock, launcher, quick search, app windows per role) in `apps/web/src/components/layout/WorkspaceShell/`, used by the `/manager`, `/officer`, `/accountant` and `/farmer` pages through `AppShell`. Its scope and its hooks into the Core are described in [docs/workspace-layer.md](./docs/workspace-layer.md) (Vietnamese); the code-organisation decision is [ADR 0007](./docs/adr/0007-core-upstream-workspace-downstream.md) (partly superseded, see the note at its end).

Besides the five sectors, the tree has two organisation-wide plugins, `org-hrm` (departments and staff directory) and `org-erp` (fixed assets and QR inventory labels), plus `tea-shop`, `tea-tour` and two sample apps. The full list is `ls miniapps/*/app.yaml`; four apps (`leaf-purchase`, `farm-supply`, `htx-dashboard`, `hub-mobile`) are frozen and hidden unless `DXOS_LABS` is on.

---

## Licensing Transparency: 100% OSI Core vs Optional Add-ons

- **Project license:** [MIT](./LICENSE) with full [REUSE 3.3](./REUSE.toml) SPDX compliance (`reuse lint` + `gitleaks` enforced in CI).
- **100% OSI Core:** PostgreSQL 16 (PostgreSQL License), PostGIS (GPL-2.0-or-later), pgvector (PostgreSQL License), Keycloak 24, Apache APISIX 3.19, Hasura 2.51, SeaweedFS 4.50 (Apache-2.0), ClamAV (GPL-2.0), Mosquitto (EPL-2.0), Ollama + `qwen2.5:0.5b` (MIT / Apache-2.0), Piper & whisper.cpp (MIT), and custom services `dxos-outbox`, `dxos-agent`, `dxos-telegram`, `dxos-zalo` (MIT).
- **Optional Non-OSI integrations:** `n8n` (Sustainable Use License) and external HTTP LLM providers (Groq, OpenAI, Anthropic) are strictly optional; **OpenCoop DX-OS boots and operates completely without them.** Full inventory: [DEPENDENCIES.md](./DEPENDENCIES.md); what the repository carries that the project did not write (fonts, template files...) and where it comes from: [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md); licence texts: [`LICENSES/`](./LICENSES). `bash scripts/sbom.sh <dir>` writes an SPDX SBOM of the source; the v2.1.1 release attaches SPDX SBOMs for both the source and each published image.

---

## Quickstart & Verification

```bash
# Needs Docker Compose >= 2.24, make, bash, git and curl (Windows: WSL 2). No Node.js, Python or `npm install` on the
# host: image builds, migrations and seeds run in containers. No external API key; n8n (the one non-OSI component) is
# not pulled, turn it on with `make up-workflow` (docs/adr/0008-n8n-optional-component.md).

# 1. Start the full stack from source (Core + Horizontal Apps + AI + Telemetry)
cp .env.example .env.local
cp docker/.env.local.example docker/.env.local
bash download-model.sh   # model files kept outside Git, SHA-256 checked (Windows: .\download-model.ps1)
make platform-up && make web-up

# 2. Seed all 4 independent cooperatives (Tea TC, Shrimp ST, Lychee LN, Rice MX)
make demo-base-seed && make demo-seed && make demo-seed-shrimp && make demo-seed-lychee && make demo-seed-rice
./dxos demo accounts

# 3. Or run prebuilt release images (v2.1.1)
make demo-up OPENTEA_VERSION=2.1.1

# 4. Run headless Core only (no web UI)
make up-headless

# Optional parts are off by default: n8n (non-OSI) with `make up-workflow`; voice with `make up-voice`; the other
# groups (`up-docs`, `up-sensors`, `up-ai`, `up-chat`, `up-agent`) are listed in README.md (Vietnamese).
# In v2.1.1, some Wave features sit behind `DXOS_*` switches that are off by default; others (the Workspace OS shell,
# one-time-code sign-in for manager/accountant/platform_admin, ...) are not switched: see CHANGELOG.md ([2.0.0]–[2.1.1]).
```

**Product scope.** The product is the main system: Core, web, mini-apps and the `dxos` tool. It builds with open-source tools only (Docker, GNU Make, Node.js, Python, Go) on Linux, macOS or Windows (WSL 2); the deployment package and the ten images of a release hold the main system only (the source package is the whole repository). The four apps under `apps/` are optional companions: they are not in the deployment package and are not needed to build or run the main system. `apps/staff-desktop` and `apps/tea-iot` use WPF, build with the open-source .NET SDK and run on Windows only; `apps/hub-mobile` and `apps/staff-mobile` are Android apps built with Flutter, Gradle and the Android SDK. The repository tracks no Xcode project and no binary of a build tool (no `ios/` folder, no `gradle-wrapper.jar`).

Do not run a bare `docker compose up`: it has no migration and loads no mini-app routes. Step-by-step setup: [docs/dev-setup.md](./docs/dev-setup.md) (Vietnamese).

### Build, Test & Structure Verification

```bash
# Validate repository structure & English kebab-case documentation rules
bash scripts/validate-structure.sh

# Run Core Postgres schema split + rollback + Hasura RLS checks
bash scripts/db-integration.sh

# Run multi-sector acceptance (TC, ST, LN, MX isolation + Go scratch plugins)
bash platform/tests/smoke-sectors.sh

# Test 3-language plugin SDK (Go / Python / Node)
pytest platform/cli/tests/test_sdk.py

# Platform tests (no stack needed): pip install -r platform/cli/requirements-dev.txt
python -m pytest platform/tests -q

# Web unit tests (Node.js 20+): cd apps/web && npm test; full local check: npm run check

# Documentation: no broken relative link, DEPENDENCIES.md names every direct dependency
python3 scripts/check-doc-links.py
python3 scripts/check-dependencies-doc.py
```

---

## Key Documentation

- [Documentation Portal](https://opencoop.ahv.one/docs/) — Live searchable documentation site.
- [docs/README.md](./docs/README.md) — Role-based documentation map (Vietnamese).
- [docs/miniapps.md](./docs/miniapps.md) · [docs/api-contract.md](./docs/api-contract.md) · [docs/database-schema.md](./docs/database-schema.md) — Plugin SDK, API contracts, and database architecture.
- [CHANGELOG.md](./CHANGELOG.md) — Release history.
- [docs/olp-2026/POF-EVIDENCE.md](./docs/olp-2026/POF-EVIDENCE.md) — Proof of Freedom evidence (21 conditions, evidence and limits).
- [CONTRIBUTING.md](./CONTRIBUTING.md) · [SECURITY.md](./SECURITY.md) · [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).
- Bugs and suggestions: [GitHub Issues](https://github.com/maiychrus25/OpenCoop-DX-OS/issues). Vulnerabilities: do not open a public issue; use GitHub private vulnerability reporting as described in [SECURITY.md](./SECURITY.md).
