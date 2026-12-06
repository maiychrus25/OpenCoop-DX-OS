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
    📖 <a href="./docs/README.md"><strong>Documentation Map (vi)</strong></a> ·
    🚀 <a href="#quickstart--verification"><strong>Quickstart</strong></a>
  </p>

  <p>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-465c7e?style=flat-square" alt="License: MIT" /></a>
    <a href="./DEPENDENCIES.md"><img src="https://img.shields.io/badge/core-OSI%20licenses-465c7e?style=flat-square" alt="Open source core" /></a>
    <a href="./REUSE.toml"><img src="https://img.shields.io/badge/REUSE-3.3-465c7e?style=flat-square" alt="REUSE" /></a>
    <a href="https://github.com/maiychrus25/OpenCoop-DX-OS/releases"><img src="https://img.shields.io/github/v/release/maiychrus25/OpenCoop-DX-OS?style=flat-square&amp;color=465c7e" alt="Release" /></a>
    <a href="https://github.com/maiychrus25/OpenCoop-DX-OS/actions/workflows/ci.yml"><img src="https://github.com/maiychrus25/OpenCoop-DX-OS/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI Quality Gate" /></a>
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

</div>

> **Open-Source Multi-Sector Digital Transformation Operating System for Cooperatives** — *1 Shared Core (100% OSI) → 3 Horizontal Apps (Coop Law 2023) → 5 Vertical Sector Plugins (Go / Python / Node) · Agentic AI Workshop · Tamper-Evident QR Traceability.*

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
3. **Tier 3 — 5 Independent Vertical Sector Plugins:** `tea-core`, `shrimp-farm`, `lychee-orchard`, `rice-coop`, and `dragon-fruit` plug cleanly via `./dxos install` + `app.yaml` and settle back to Tier 2 over `/api/internal/app-core/*` and `core.outbox` with zero Core edits.

---

## Licensing Transparency: 100% OSI Core vs Optional Add-ons

- **Project license:** [MIT](./LICENSE) with full [REUSE 3.3](./REUSE.toml) SPDX compliance (`reuse lint` + `gitleaks` enforced in CI).
- **100% OSI Core:** PostgreSQL 16 (PostgreSQL License), PostGIS (GPL-2.0-or-later), pgvector (PostgreSQL License), Keycloak 24, Apache APISIX 3.19, Hasura 2.51, SeaweedFS 4.50 (Apache-2.0), ClamAV (GPL-2.0), Mosquitto (EPL-2.0), Ollama + `qwen2.5:0.5b` (MIT / Apache-2.0), Piper & whisper.cpp (MIT), and custom services `dxos-outbox`, `dxos-agent`, `dxos-telegram`, `dxos-zalo` (MIT).
- **Optional Non-OSI integrations:** `n8n` (Sustainable Use License) and external HTTP LLM providers (Groq, OpenAI, Anthropic) are strictly optional; **OpenCoop DX-OS boots and operates completely without them.** Full inventory: [DEPENDENCIES.md](./DEPENDENCIES.md).

---

## Quickstart & Verification

```bash
# 1. Start the full stack from source (Core + Horizontal Apps + AI + Telemetry)
cp .env.example .env.local
cp docker/.env.local.example docker/.env.local
make platform-up && make web-up

# 2. Seed all 4 independent cooperatives (Tea TC, Shrimp ST, Lychee LN, Rice MX)
make demo-seed && make demo-seed-shrimp && make demo-seed-lychee && make demo-seed-rice
./dxos demo accounts

# 3. Or run prebuilt release images (v1.46.0)
make demo-up OPENTEA_VERSION=1.46.0

# 4. Run headless Core only (no web UI)
make up-headless
```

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
```

---

## Key Documentation

- [docs/README.md](./docs/README.md) — Role-based documentation map (Vietnamese).
- [docs/miniapps.md](./docs/miniapps.md) · [docs/api-contract.md](./docs/api-contract.md) · [docs/database-schema.md](./docs/database-schema.md) — Plugin SDK, API contracts, and database architecture.
- [CHANGELOG.md](./CHANGELOG.md) — Release history.
- [CONTRIBUTING.md](./CONTRIBUTING.md) · [SECURITY.md](./SECURITY.md) · [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md).
