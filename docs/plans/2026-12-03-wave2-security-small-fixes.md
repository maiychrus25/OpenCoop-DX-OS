<!--
SPDX-License-Identifier: MIT
SPDX-FileCopyrightText: 2026 OpenTea Developers
-->
# Wave 2 — Security fixes that need no owner decision (WP22-02) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the six decision-free fixes of WP22-02 §10 (02h1, 02j, 02e1, 02c, 02i(a), 02g1) inside Core 1.46.0, before its tag is cut.

**Architecture:** Each task is one small local change, test first. The changes are: one TTL argument (02h1); one attach-time certificate check called by two routes (02j); two regexes in the agent's redaction module (02e1); one extra query in the Telegram `search` tool, plus a tool↔route role contract test (02c); one line in `requireTenant`, plus a static deny-by-default test and pinned cross-cooperative tests (02i(a)); and a read-only SQL section in the dev guide (02g1). There is no schema change, no migration, no new dependency and no UI change.

**Tech Stack:** Next.js 14 route handlers (TypeScript, Jest, the `typescript` compiler API already in `apps/web` devDependencies), Prisma client, Python agent (pytest), Hasura metadata YAML (pytest), PostgreSQL (docs only).

**Spec:** `docs/masterplan/wave2/WP22-02.md` (on `main` since PR #227, merge `7e6d1f14`). Relevant parts: §3.4, §3.10, §4.1 (G-03 patterns and case table, G-04 part 1, G-08, G-09, G-10 "02h1"), §4.2 (H-1, H-2, H-4, H-5) and §10 (the six "Không cần quyết định" rows). The spec was approved after four review rounds. Everything else in it waits for owner decisions and is out of scope.

## Global Constraints

- Baseline: Core `main` at `73712704`, branch `fix/wave2-security-small`. The branch was then fast-forwarded to `7e6d1f14` (PR #227, documents under `docs/masterplan/` only). The spec was written at `30bd0291`. The only merge in between (#215) touches A10/A11 agent files, `CHANGELOG.md`, `docs/api-contract.md` and `docs/rules-and-limits.md`, and none of the code below. Every path and line below was checked at `73712704`.
- `SCRATCH` means the session scratchpad that holds `venv-p0`.
- Smallest safe change. No new dependency, and no refactor outside the task. Reuse existing helpers and patterns. Code identifiers are English; user-facing copy is Vietnamese.
- Never regress a working feature. Each task lists the existing behaviours it must leave unchanged and the test or command that proves it.
- Docs travel with the code, in the same commit. Behaviour or contract changes update `docs/api-contract.md`, `docs/rules-and-limits.md` and the `CHANGELOG.md` section `## [1.46.0] - 2026-12-03` (the tag is not cut yet). The first task that lands adds one bullet under its `### Security` heading, after the Wave 1 bullet: `- **Security fixes that need no owner decision (Wave 2).** Plan \`docs/plans/2026-12-03-wave2-security-small-fixes.md\`.` Each task then appends one sub-bullet to it. Upgrade-relevant facts also get one line under `### Upgrade notes`.
- README, README.en, `DEPENDENCIES.md` and `docs/dev-setup.md` were grepped for every changed behaviour (`certificate_keys`, `download-url`, redaction, the chat `search`, `RefreshFailed`/`requireTenant`, `audit.events`). Only `docs/dev-setup.md` needs a change (Tasks 2 and 6).
- This repo has no `SYSTEM_DOCUMENTATION.md` and no `scripts/check-docs.js`, so the repo-rule "docs-check" step does not apply. Timeline entries (`docs/timelines/`) are written by the coordinator in separate `docs(timeline)` commits, as on earlier branches. Tasks do not touch them.
- Before changing a behaviour, check the smoke scripts, e2e specs, seeds, demo data and `dxos` for assertions on it. Each task states its grep and the result. `platform/tests/smoke-apps.sh:1295` pins the number of PASS lines that platform smoke gives (171). No task here adds a smoke assertion, so that pin stays.
- Commands implementers may run:
  - from `apps/web`: `npx jest <paths>`, `npx tsc --noEmit -p .`, `npx eslint <files> --max-warnings 0`;
  - from `platform/agent`: `$SCRATCH/venv-p0/bin/python -m pytest -q tests`;
  - from the worktree root: `$SCRATCH/venv-p0/bin/python -m pytest -q platform/tests/<file>`, `bash scripts/validate-structure.sh` and `bash scripts/check-domain-purity.sh`.
- Forbidden: docker, `make`, `./dxos` and network access. Test output must have no new warnings. `document-namespace.test.ts` already logs `Membership sync failed`, a known effect of its prisma mock.
- Commits use `git -c user.name=maiychrus25 -c user.email=ninhkhuongpl7@gmail.com commit`, as English Conventional Commits with no Co-Authored-By and no AI attribution. Never run `git stash`. Never open or read any `.env*` file except `*.example`.
- New files carry the SPDX header of their neighbours: `// SPDX-License-Identifier: MIT` / `// SPDX-FileCopyrightText: 2026 OpenTea Developers` (TS), and the `#` form (Python).

## Review Focus

1. **An API caller that sends `certificate_keys: []` keeps working.** The e2e spec `story-9-1-critical-path.spec.ts:145`, `prisma/seed.ts:229` and the demo data `tea.py:750` send exactly that. It must give 200 and never query the registry. Pinned by Task 2, test `export-qr without certificate_keys never queries the registry` (it covers both `{}` and `[]`).
2. **A certificate on its last valid day is accepted; one that expired yesterday is refused.** The comparison is by Vietnam day, the same as the `certificate_ids` path. Pinned by Task 2, tests `the file key of a valid certificate is accepted` (expires today) and `a revoked or expired certificate file key is refused` (expired yesterday).
3. **A lot that already carries a raw key outside the registry keeps serving it.** The public route `/api/lot/<code>/certificate` is unchanged and must never consult the registry. Pinned by Task 2, test `a legacy key stored before the registry check still redirects, with no registry lookup`.
4. **A farmer whose Telegram link has no household sees no lot from `tìm`, and no lot lookup runs.** It must not see every lot. Pinned by Task 4, test `a farmer without a household sees no lot and no lot lookup runs`.
5. **Agent inputs go to an external provider as serialized JSON.** Neighbouring decimal fields (`{"area_ha": 1.2345, "yield_kg": 12.3456}`) and GeoJSON-ordered pairs (`[105.8542, 21.0285]`) must reach the model unchanged. The coordinate pattern targets latitude-first free text only. Pinned by Task 3, test `test_redaction_keeps_money_and_kilogram_figures` (the JSON case) and `test_redaction_known_limits_are_pinned` (the lng-first case).

---

### Task 1: App-file download URLs live 300 seconds (02h1)

**Files:**
- Modify: `apps/web/src/infrastructure/apps/MinioAppFileStore.ts:44-46` (`createDownloadUrl`) and its imports.
- Test: `apps/web/src/__tests__/infrastructure/apps/minio-app-file-store.test.ts`. This is the file where the store is real; `internal-app-core-files.test.ts:28-29` mocks the whole store and cannot see this change.
- Docs:
  - `docs/api-contract.md:1691` (the `POST /files/download-url` row);
  - `docs/miniapps.md:236` (the sentence on `POST /files/download-url`);
  - `docs/rules-and-limits.md` §4.4 (the line after `Rule: Pre-signed read URL expires: 60 minutes`);
  - `CHANGELOG.md`.

**Interfaces:**
- Consumes: `APP_FILE_URL_SECONDS = 300` from `apps/web/src/lib/api/app-files.ts:8`, and `MinioDocumentAdapter.generateDownloadUrl(key: string, download = false, expiresIn = 3600): Promise<string>` (`minio-document.adapter.ts:81`).
- Produces: nothing new. `AppFileStore.createDownloadUrl(key: string): Promise<string>` keeps its signature, so the port, the route and every mock stay as they are.

Grep: `git grep -n "download-url\|download_url" -- platform/tests apps/web/tests apps/web/prisma platform/cli dxos miniapps` finds only the comment `miniapps/shrimp-farm/core.go:113`. That plugin streams the file instead of using the URL, and no smoke, e2e or seed uses the URL.

Unchanged, with the proof:
- The upload URL is 300 s and the route answers 409 `FILE_NOT_CLEAN` (`internal-app-core-files.test.ts`, whole file).
- Document downloads stay 3600 s (`document-namespace.test.ts`, `url signs a key of the caller` expects `(…, false, 3600)`).
- The public certificate stays 3600 s (same file, `a key of the owning HTX redirects to the signed URL`).

- [ ] **Step 1: Write the failing test.** Append to `minio-app-file-store.test.ts`:
  ```ts
  describe('MinioAppFileStore.createDownloadUrl', () => {
    it('createDownloadUrl passes the 300 second lifetime', async () => {
      const sign = jest.fn().mockResolvedValue('https://signed/get')
      const url = await new MinioAppFileStore({ generateDownloadUrl: sign } as never).createDownloadUrl('apps/a/TC/u/x.png')
      expect(url).toBe('https://signed/get')
      expect(sign).toHaveBeenCalledWith('apps/a/TC/u/x.png', true, 300)
    })
  })
  ```
- [ ] **Step 2: Run** `npx jest src/__tests__/infrastructure/apps/minio-app-file-store.test.ts`. Expected: FAIL. The call received `('apps/a/TC/u/x.png', true)` with no third argument.
- [ ] **Step 3: Implement.** In `MinioAppFileStore.createDownloadUrl(key: string): Promise<string>`, pass `APP_FILE_URL_SECONDS` (imported from `@/lib/api/app-files`) as the third argument of `generateDownloadUrl`. Add a one-line comment: the URL is handed to a plugin and lives as long as an upload URL.
- [ ] **Step 4: Run** `npx jest src/__tests__/infrastructure/apps/minio-app-file-store.test.ts src/__tests__/app/api/internal-app-core-files.test.ts src/__tests__/api/document-namespace.test.ts`, then `npx tsc --noEmit -p .` and `npx eslint src/infrastructure/apps/MinioAppFileStore.ts src/__tests__/infrastructure/apps/minio-app-file-store.test.ts --max-warnings 0`. Expected: all pass, no warnings.
- [ ] **Step 5: Update docs.**
  - api-contract row: append "; `download_url` hiệu lực 300 giây".
  - miniapps.md: after "chỉ cấp URL tải khi tệp đã quét sạch", add "(URL hiệu lực 300 giây)".
  - rules-and-limits §4.4: add the line `Rule: URL tải tệp của mini-app (POST /files/download-url) hết hạn sau 300 giây (cùng thời hạn với URL tải lên)`.
  - CHANGELOG sub-bullet: "The download URL of a mini-app file (`POST /api/internal/app-core/<app>/files/download-url`) now lives 300 seconds, like its upload URL; it lived 3600 seconds."
- [ ] **Step 6: Commit** `fix(apps): app file download URLs live 300 seconds`.

### Task 2: Raw certificate keys must be files of valid certificates of the cooperative (02j)

**Files:**
- Modify:
  - `apps/web/src/domain/document/document-namespace.ts`: add a function after `assertCertificateKeys` (`:55-59`), which stays unchanged.
  - `apps/web/src/app/api/lots/route.ts:51`, plus imports.
  - `apps/web/src/app/api/lots/[id]/export-qr/route.ts:41`, plus imports.
- Test: `apps/web/src/__tests__/api/document-namespace.test.ts`:
  - the prisma mock at `:25-31`;
  - the one case that changes on purpose, `export-qr accepts keys of the caller` (`:138-141`);
  - a new describe block;
  - one new case in `the public certificate route signs only keys of the owning HTX`.
- Docs:
  - `docs/api-contract.md:1521` (`POST /api/lots` (đóng băng)) and `:1529-1535` (`POST /api/lots/[id]/export-qr`: request and errors);
  - `docs/rules-and-limits.md` §3.25, bullet "Gắn vào lô khi xuất QR" (`:669`);
  - `docs/dev-setup.md`: a new section `### Kiểm trước go-live (chỉ đọc)`, inserted before `## Demo sân khấu 10 phút`;
  - `CHANGELOG.md`: a Security sub-bullet and one Upgrade-notes line.

**Interfaces:**
- Consumes:
  - `CertificatePort.validForLot(htxProfileId: string, ids: string[] | null, today: string): Promise<{ ok: CertificateRow[] } | { invalid: string[] }>` (`domain/certificate/ports/CertificatePort.ts:31`). With `ids = null` it returns `{ ok }`, holding the rows of the HTX whose `certificateStatus` is `VALID`: not revoked and `today <= expires_on`.
  - `localDay(at: Date | string): string` (`domain/shared/local-day.ts:7`).
  - `PrismaCertificateRepository` (`infrastructure/db/certificate/PrismaCertificateRepository.ts:66-75`; it reads `prisma.htxCertificate.findMany({ where: { htx_profile_id } })`).
- Produces: `assertAttachableCertificateKeys(keys: string[] | undefined, tenant: { htxCode: string; htxProfileId: string }, certificates: Pick<CertificatePort, 'validForLot'>): Promise<void>`, exported from `domain/document/document-namespace.ts`.

Rule (spec §4.1 G-04 part 1):
1. Run `assertCertificateKeys(keys, tenant.htxCode)` first. The namespace check is unchanged and still answers 400 for a foreign key.
2. If `keys` is `undefined` or empty, return without any query.
3. Otherwise call `certificates.validForLot(tenant.htxProfileId, null, localDay(new Date()))` once, and throw `new ValidationError('certificate_keys must be files of valid certificates of your HTX')` (400 `VALIDATION_ERROR`) for any key that is not the `file_key` of a returned row.

The check runs at attach time only:
- The use cases are untouched.
- The public route `/api/lot/[lot_code]/certificate` is untouched, so keys already stored on lots keep being served.
- The `certificate_ids` path (the only one the UI uses, `ExportQrDialog.tsx:55`) is untouched.

Grep (`git grep -n certificate_keys -- apps/web/prisma apps/web/tests platform/tests platform/cli scripts docker dxos`): the only non-empty senders are unit tests. The use-case tests (`export-qr-usecase`, `create-lot-usecase`, `lot-immutable-snapshot`) call the use cases directly and do not change. `seed.ts:229`, `story-9-1-critical-path.spec.ts:145` and `demo_data/tea.py:750` send `[]`. No smoke script calls `export-qr` or `POST /api/lots`. Other route tests that post to these routes (`api/tenant-isolation.test.ts:118`, `app/api/tenant-routes.test.ts`, `app/api/core-read-routes.test.ts`) send no keys, so they never reach the lookup.

Unchanged, with the proof:
- The namespace refusals stay 400 (`export-qr refuses %s` at `:134`, `creating a lot refuses a certificate key of another HTX` at `:146`, `certificate keys refuse it` at `:248`).
- `export-qr passes the HTX code to the use case` (`:142`) still passes.
- The public route still serves stored keys (Review Focus 3).
- The use-case suites stay green.

- [ ] **Step 1: Prepare the test file.**
  - Add `htxCertificate: { findMany: jest.fn() }` to the prisma mock at `:25-31`.
  - In `beforeEach`, add `mock(prisma.htxCertificate.findMany).mockResolvedValue([])`.
  - Import `localDay` from `@/domain/shared/local-day`.
  - Add these helpers. The mock row must use `Date` values for `issued_on` and `expires_on`, because `toRow` calls `toISOString`:
  ```ts
  const today = localDay(new Date())
  const yesterday = localDay(new Date(Date.now() - 86_400_000))
  const FILE = 'para/TC/Certificates/c1-vietgap.pdf'
  const cert = (o: Record<string, unknown> = {}) => ({
    id: 'c1', htx_profile_id: 'htx-tc', kind: 'VIETGAP', number: 'VG-1', issuer: 'Sở NN&PTNT',
    issued_on: new Date('2026-01-01T00:00:00Z'), expires_on: new Date(`${today}T00:00:00Z`), scope_note: null,
    file_key: FILE, file_name: 'vietgap.pdf', file_mime: 'application/pdf', file_size: 1, revoked_at: null, revoke_reason: null, ...o,
  })
  const lotBody = (keys: string[]) => ({ crop: 'Chè', harvest_date: '2026-01-01', parcel_ids: ['p1'], certificate_keys: keys })
  ```
- [ ] **Step 2: Write the failing tests.** Add them in a new `describe('raw certificate keys must be files of valid certificates of the HTX (02j)')`:
  - `certificate keys that are not a valid registry file of the HTX are refused`:
    - Set `findMany` to `[cert()]`.
    - `exportQr.POST(post({ certificate_keys: ['para/TC/Projects/x.pdf'] }), ctx)` gives 400 with `error.code === 'VALIDATION_ERROR'`, and `exportExecute` is not called.
    - `lots.POST(post(lotBody(['para/TC/Projects/x.pdf'])), {})` gives 400, and `createExecute` is not called.
  - `a revoked or expired certificate file key is refused`:
    - With `findMany` set to `[cert({ revoked_at: new Date() })]`, then to `[cert({ expires_on: new Date(\`${yesterday}T00:00:00Z\`) })]`, `exportQr.POST(post({ certificate_keys: [FILE] }), ctx)` gives 400 each time, and `exportExecute` is not called.
  - `the file key of a valid certificate is accepted`. This case is already green today; it is a regression guard. `cert()` expires today, its last valid day:
    - `exportQr.POST(post({ certificate_keys: [FILE] }), ctx)` gives 200, and `exportExecute.mock.calls[0].slice(0, 2)` equals `['lot-1', [FILE]]`.
    - `prisma.htxCertificate.findMany` was called with `{ where: { htx_profile_id: 'htx-tc' } }`.
    - `lots.POST(post(lotBody([FILE])), {})` gives 201.
  - `export-qr without certificate_keys never queries the registry`: `post({})` and `post({ certificate_keys: [] })` both give 200, and `findMany` is never called.
  - In the describe `the public certificate route signs only keys of the owning HTX`, add `a legacy key stored before the registry check still redirects, with no registry lookup`:
    - Use `lot(['para/TC/Projects/old.pdf'])`.
    - `get('para/TC/Projects/old.pdf')` gives 302, `signCertificate` was called with `('para/TC/Projects/old.pdf', 3600)`, and `findMany` is not called.
  - Change `export-qr accepts keys of the caller` (`:138-141`) **on purpose**. The name and the assertions stay; only the setup changes: first set `findMany` to `[cert({ file_key: 'para/TC/ok.pdf' })]`. This is the only existing case whose setup changes.
- [ ] **Step 3: Run** `npx jest src/__tests__/api/document-namespace.test.ts`. Expected: FAIL in `certificate keys that are not a valid registry file…` (200 or 201 instead of 400) and in `a revoked or expired…` (200 instead of 400). Every other case passes.
- [ ] **Step 4: Implement** `assertAttachableCertificateKeys` in `domain/document/document-namespace.ts` (signature above). Approach: build a `Set` of the `file_key`s of `found.ok` (an empty set when `'invalid' in found`) and refuse when `keys.some((k) => !set.has(k))`. In both routes, replace the `assertCertificateKeys(…)` call in place with `await assertAttachableCertificateKeys(<keys>, tenant, new PrismaCertificateRepository())`:
  - `lots/route.ts:51`: `parse.data.certificate_keys`;
  - `export-qr/route.ts:41`: `certificateKeys`.

  `export-qr/route.ts` already imports `PrismaCertificateRepository`. Each route then no longer imports `assertCertificateKeys`.
- [ ] **Step 5: Run**:
  - `npx jest src/__tests__/api/document-namespace.test.ts src/__tests__/api/tenant-isolation.test.ts src/__tests__/app/api/tenant-routes.test.ts src/__tests__/app/api/core-read-routes.test.ts src/__tests__/application/useCases` (these four files are every test that imports the two routes);
  - `npx tsc --noEmit -p .`;
  - `npx eslint` on the four changed files with `--max-warnings 0`;
  - from the root, `bash scripts/check-domain-purity.sh`.

  Expected: all pass.
- [ ] **Step 6: Update docs.**
  - **api-contract.md.** In `POST /api/lots` (đóng băng) and in the export-qr request text, after "phải nằm dưới thư mục tài liệu của HTX", add: "và phải là `file_key` của một chứng nhận còn hiệu lực hôm nay của HTX trong sổ chứng nhận (400 `VALIDATION_ERROR` nếu không); khoá đã lưu trên lô trước 1.46.0 vẫn được phục vụ". The Errors line keeps 400 `VALIDATION_ERROR`.
  - **rules-and-limits §3.25.** Add one sentence to the bullet "Gắn vào lô khi xuất QR" saying the same.
  - **dev-setup.md.** Create the section `### Kiểm trước go-live (chỉ đọc)`. Give one paragraph saying the queries only read. Run them the way the README runs SQL (`docker exec -i opentea-postgres sh -c 'psql -U "$POSTGRES_USER" -d agrimarket -At'` with the query on stdin). Then add a first subsection, "Lô mang khoá chứng nhận ngoài sổ", with this query and one line: each row is a lot whose public QR still serves a file outside the registry, and the manager decides; nothing changes automatically.
    ```sql
    SELECT l.lot_code, l.status, k.key
    FROM app_tea.lots l
    CROSS JOIN LATERAL unnest(l.certificate_keys) AS k(key)
    WHERE NOT EXISTS (
      SELECT 1 FROM app_tea.htx_certificates c
      WHERE c.htx_profile_id = l.htx_profile_id AND c.file_key = k.key
    )
    ORDER BY l.lot_code, k.key;
    ```
  - **CHANGELOG.** Security sub-bullet: "`POST /api/lots` and `POST /api/lots/[id]/export-qr` accept a raw `certificate_keys` entry only when it is the file of a certificate of the caller's cooperative that is valid today (the rule of `certificate_ids`); otherwise 400 `VALIDATION_ERROR`. Lots that already carry other keys keep serving them." Upgrade-notes line: "An API client that attached arbitrary document keys as certificates now gets 400; list the lots that carry such keys with the read-only query in `docs/dev-setup.md`, section 'Kiểm trước go-live'."
- [ ] **Step 7: Commit** `fix(lots): raw certificate keys must be files of valid certificates of the cooperative`.

### Task 3: Mask bank account numbers and coordinate pairs before external providers (02e1)

**Files:**
- Modify: `platform/agent/dxos_agent/providers/redaction.py:10-20` (two module constants, plus the `redact_text` body and its docstring).
- Test: `platform/agent/tests/test_external_providers.py`, three new tests after `test_redaction_masks_phone_email_and_identity_numbers_but_not_ids` (`:151`).
- Docs: `docs/rules-and-limits.md:289` (the "Che dữ liệu" row) and `CHANGELOG.md`.

**Interfaces:**
- Consumes: `MASK = "[đã ẩn]"`, `EMAIL_RE`, `PHONE_RE` and `ID_NUMBER_RE` (unchanged: `ID_NUMBER_RE` keeps its 9-or-12-digit behaviour, including masking a raw 9-digit amount).
- Produces: `ACCOUNT_RE` and `COORDINATE_RE` (module constants). `redact_text(text: str) -> str` and `redact_messages(...)` keep their signatures. The only callers are `providers/anthropic.py:40` and `providers/openai.py:31`.

The two patterns, exactly as in the spec. They were run against `redaction.py` of this baseline (`SCRATCH/w2/plan02/e1_probe.py`, `python -I`: 49 cases, 0 mismatches, exit 0):
```python
ACCOUNT_RE = re.compile(r"(?i)(\b(?:stk|số tài khoản|số tk|tài khoản|account|tk)\b\s*[:.]?\s*)(\d(?:[ ]?\d){5,18})(?!\d)")
COORDINATE_RE = re.compile(r"(?<![\d.,])-?\d{1,2}\.\d{4,}\s*[,;]\s*-?\d{2,3}\.\d{4,}(?![\d.]|\s*(?:kg|đ|vnd|%))", re.IGNORECASE)
```
Order in `redact_text`: e-mail, phone and `ID_NUMBER_RE` as today; then `ACCOUNT_RE.sub(lambda m: m.group(1) + MASK, text)`, which keeps the account word and replaces only the digits; then `COORDINATE_RE.sub(MASK, text)`.

Grep:
- `git grep -n "đã ẩn\|redact" -- 'platform/tests/smoke-*.sh' apps/web/tests/e2e dxos apps/web/prisma/seed.ts platform/cli` finds only `smoke-llm.sh:53-89`. That test asserts a phone number and an e-mail are masked and that `[đã ẩn]` appears, and both stay true.
- `ACCOUNT_RE` and `COORDINATE_RE` appear in no other file.

Unchanged, with the proof: `test_redaction_masks_phone_email_and_identity_numbers_but_not_ids`, `test_external_request_body_never_carries_a_phone_number_or_email`, and the full agent suite.

- [ ] **Step 1: Write the failing tests.** Use `@pytest.mark.parametrize("text, expected", [...])`, with `M = MASK`:
  - `test_redaction_masks_bank_account_numbers_and_coordinates`:

    | text | expected |
    |---|---|
    | `STK 9704361234567` | `STK {M}` |
    | `STK 1234567890 Vietcombank` | `STK {M} Vietcombank` |
    | `số tài khoản: 1234 5678 9012` | `số tài khoản: {M}` |
    | `STK:1234567890` | `STK:{M}` |
    | `Số TK 19036 8822 1012 Techcombank` | `Số TK {M} Techcombank` |
    | `tại 21.0285,105.8542` | `tại {M}` |
    | `vị trí 21.028511, 105.854200` | `vị trí {M}` |
    | `21.0285, 105.8542` | `{M}` |
    | `(21.0285; 105.8542)` | `({M})` |
    | `-8.1234,115.1234` | `{M}` |

  - `test_redaction_keeps_money_and_kilogram_figures`. Each text is returned unchanged:
    - `giá 1.250.000, 2.500.000 đ`
    - `1.250.000 đ`
    - `1,250,000 VND`
    - `tổng 15000000 đ`
    - `1234.5 kg`
    - `12.5000, 105.2500 kg`
    - `3.5, 4.25, 18.0 kg`
    - `TC-CHE-20261110-001`
    - `mã 1234567890`
    - `giá 980.000; 1.020.000; 1.150.000 đ/kg`
    - `giá 12.500đ/kg, 13.000đ/kg`
    - `tổng 1.250.000.000 đ`
    - `tổng 1250000000 đ`
    - `Chuyển vào tài khoản 2.000.000 đ`
    - `tk 15 kg`
    - `độ ẩm 65.1234, 70.5678 %`
    - `pH 5.5000, 6.2500`
    - `ngày 21.10.2026, 22.10.2026`
    - `12/11/2026`
    - `lô LO123456789`
    - `mẻ 2026111000123`
    - `21.02851105.85420`
    - `{"area_ha": 1.2345, "yield_kg": 12.3456}` (Review Focus 5)
  - `test_redaction_known_limits_are_pinned`: the spec's accepted limits. The id of each parametrize case says `over-masked` or `missed`, so changing one is a deliberate test change.

    | Kind | text | expected |
    |---|---|---|
    | over-masked | `TK 1250000 đ` | `TK {M} đ` |
    | over-masked | `tài khoản 2000000 đ` | `tài khoản {M} đ` |
    | over-masked | `tài khoản 20261110` | `tài khoản {M}` |
    | over-masked | `1.2500, 10.5000 tấn` | `{M} tấn` |
    | over-masked | `12.3456, 45.6789 triệu` | `{M} triệu` |
    | over-masked | `12.3456, 45.6789` | `{M}` |
    | over-masked (existing `ID_NUMBER_RE`, unchanged on purpose) | `tổng 150000000 đ` | `tổng {M} đ` |
    | missed | `tài khoản thanh toán 1234567890` | unchanged |
    | missed | `STK 1234-5678-9012` | unchanged |
    | missed | `STK 1234.5678.9012` | unchanged |
    | missed | `account no. 1234567890` | unchanged |
    | missed | `lat 21.028511 lng 105.854200` | unchanged |
    | missed | `[105.8542, 21.0285]` | unchanged (lng-first, GeoJSON order; Review Focus 5) |
- [ ] **Step 2: Run** `cd platform/agent && $SCRATCH/venv-p0/bin/python -m pytest -q tests/test_external_providers.py -k redaction`. Expected: FAIL for the ten masked cases and the first six over-masked cases. The keep cases, the missed cases and the `ID_NUMBER_RE` case pass already.
- [ ] **Step 3: Implement.**
  - Add the two constants above, with a one-line comment each: "account digits only right after an account word" and "latitude first, four or more decimals on both numbers".
  - Apply them in the stated order in `redact_text(text: str) -> str`.
  - Docstring: "Replace e-mail addresses, Vietnamese phone numbers, 9- or 12-digit identity numbers, account numbers after an account word and latitude-longitude pairs."
  - Add a `# shortcut:` comment above `ACCOUNT_RE`: "only digits right after the account word; widen when real notes show other forms".
- [ ] **Step 4: Run** the full agent suite: `$SCRATCH/venv-p0/bin/python -m pytest -q tests`. Expected: all pass. Rerun the probe as a cross-check: `$SCRATCH/venv-p0/bin/python -I $SCRATCH/w2/plan02/e1_probe.py platform/agent/dxos_agent/providers/redaction.py`. It applies the patterns itself, so it must still say `49 cases, 0 bad`.
- [ ] **Step 5: Update docs.**
  - rules-and-limits "Che dữ liệu" row: append "; số tài khoản 6–19 chữ số đứng ngay sau từ `STK`, `số tài khoản`, `số TK`, `tài khoản`, `account` hoặc `TK`; cặp toạ độ vĩ độ trước, cả hai số có ít nhất 4 chữ số thập phân. Danh sách tiền, số kg và mã lô không bị che. Giới hạn đã biết (che thừa sau từ tài khoản, bỏ sót số có gạch nối và toạ độ kinh độ trước) được ghim trong test."
  - CHANGELOG sub-bullet: "Prompts to external AI providers also mask bank account numbers written after an account word and latitude-longitude pairs (`platform/agent/dxos_agent/providers/redaction.py`); money amounts, money lists, kilograms and lot codes are left intact."
- [ ] **Step 6: Commit** `fix(agent): mask bank account numbers and coordinate pairs before external providers`.

### Task 4: The Telegram `search` tool shows a farmer only lots on their parcels; tool roles follow route roles (02c)

**Files:**
- Modify: `apps/web/src/application/telegram/chat/tools/search.ts:21-25`.
- Test: `apps/web/src/__tests__/application/telegram/chat/tools/read-tools-c1.test.ts`. The `search` tests live here, and this file already mocks `GlobalSearchUseCase` at `:44-46`; the spec names `read-tools.test.ts`, which has no `search` test. Changes:
  - the `mockDb` object (`:10-23`);
  - the prisma mock (`:32-40`);
  - `beforeEach` (`:82-97`);
  - the describe `search` (`:140`).
- Create: `apps/web/src/__tests__/application/telegram/chat/tools/tool-route-roles.test.ts` (H-2).
- Docs:
  - `docs/rules-and-limits.md` §3.18b: the `search` row at `:509`, and the bullet "Vai trò theo đúng route của web";
  - `CHANGELOG.md`.

**Interfaces:**
- Consumes:
  - `visibleParcels(user: ChatUser): Promise<ParcelSummary[]>` (`tools/common.ts:32`). It returns `[]` without a query when a farmer has no household.
  - `prisma.lotParcel.findMany` (model `LotParcel`, table `app_tea.lot_parcels`, fields `lot_id` and `parcel_id`).
  - `CHAT_TOOLS` (`tools/index.ts:30`) and `ChatRole = 'manager' | 'officer' | 'farmer'` (`chat/types.ts:11`).
- Produces: in the test file only, `ROUTE_ROLES: Record<string, readonly ChatRole[]>` and `EXCEPTIONS: { tool: string; route: string; roles: ChatRole[]; filter: string; tests: { file: string; name: string }[] }[]`.

Filter rule: for a farmer only, collect the ids of the `LOT` hits.
- If there is at least one, and the farmer has at least one parcel, run **one** query, `prisma.lotParcel.findMany({ where: { lot_id: { in: lotIds }, parcel_id: { in: ownParcelIds } }, select: { lot_id: true } })`. Keep only the `LOT` hits whose id it returns.
- With no `LOT` hit or no parcel, run no query and drop every `LOT` hit.
- Household and parcel hits keep today's rule. Officers and managers are unfiltered, with no extra query. `farmer` stays in `roles`.

All lot-creating paths write `lot_parcels`, so a farmer still sees their own lots (verified in spec §4.1 G-09).

Grep: `git grep -n "search\|tìm" -- 'platform/tests/*.sh' 'platform/tests/*.py' dxos` finds no use of the chat `search` tool. The e2e hits are the web search box (`story-8-13.spec.ts`), which is not changed.

Unchanged, with the proof:
- The officer and manager results (`searches the cooperative of the user only`).
- A farmer's household and parcel hits (`cuts a farmer's hits to their household and parcels (another household's hit is dropped)`).
- The tool roles in both contract tests (`read-tools.test.ts` `lists the eleven tools…`; `read-tools-c1.test.ts` `have the roles and routes of the contract`).
- The coverage test `serve each of their coverage rows…`.

- [ ] **Step 1: Write the failing tests** in `read-tools-c1.test.ts`. First add `lotParcelFindMany: jest.fn()` to `mockDb`, `lotParcel: { findMany: (...a: unknown[]) => mockDb.lotParcelFindMany(...a) }` to the prisma mock, and `mockDb.lotParcelFindMany.mockResolvedValue([])` to `beforeEach`.
  ```ts
  const LOTS = [{ type: 'LOT', id: 'l1', title: 'TC-L1', subtitle: 'Status: READY' }, { type: 'LOT', id: 'l2', title: 'TC-L2', subtitle: 'Status: DRAFT' }]
  it('search keeps only the lots that contain a parcel of the farmer', async () => {
    mockDb.visibleParcels.mockResolvedValue([{ id: 'p1', household_id: 'hh_tc_1' }])
    mockDb.search.mockResolvedValue(LOTS)
    mockDb.lotParcelFindMany.mockResolvedValue([{ lot_id: 'l1' }])
    const out = await tool('search').run(user('farmer'), { query: 'TC' }, NOW)
    expect(out.lines).toEqual(['Lô TC-L1 · Status: READY'])
    expect(mockDb.lotParcelFindMany).toHaveBeenCalledTimes(1)
    expect(mockDb.lotParcelFindMany).toHaveBeenCalledWith({ where: { lot_id: { in: ['l1', 'l2'] }, parcel_id: { in: ['p1'] } }, select: { lot_id: true } })
  })
  it('search still returns every lot to an officer', async () => {
    mockDb.search.mockResolvedValue(LOTS)
    const out = await tool('search').run(user('officer'), { query: 'TC' }, NOW)
    expect(out.lines).toEqual(['Lô TC-L1 · Status: READY', 'Lô TC-L2 · Status: DRAFT'])
    expect(mockDb.lotParcelFindMany).not.toHaveBeenCalled()
  })
  it('a farmer without a household sees no lot and no lot lookup runs', async () => {
    mockDb.search.mockResolvedValue(LOTS)
    const out = await tool('search').run(user('farmer', { householdId: null }), { query: 'TC' }, NOW)
    expect(out.lines).toEqual(['Không có kết quả cho "TC".'])
    expect(mockDb.visibleParcels).not.toHaveBeenCalled()
    expect(mockDb.lotParcelFindMany).not.toHaveBeenCalled()
  })
  ```
- [ ] **Step 2: Write the H-2 contract test** in `tool-route-roles.test.ts` (`/** @jest-environment node */`). Header comment: "Whoever adds or changes a chat tool keeps `ROUTE_ROLES` in step with the route's own role check."
  - `ROUTE_ROLES` lists the chat roles each route admits. It is hand-kept, checked against the route code at `73712704`:
    - `['farmer','officer','manager']`:
      - `GET /api/farm/households/[id]` (farmer: own household only);
      - `GET /api/farm/parcels`, `GET /api/farm/parcels/[id]/soil-health`, `GET /api/journal`;
      - `GET /api/lot/[lot_code]/certificate` (public);
      - `GET /api/market-data`, `GET /api/market-data/fx`, `GET /api/notifications`, `GET /api/parcels/[id]/latest-photo`, `GET /api/profile`, `GET /api/schedule/harvest`, `GET /api/weather`, `GET /api/weather/forecast`.
    - `['officer','manager']`: `GET /api/agent/proposals`, `GET /api/bulletin`, `GET /api/documents`, `GET /api/documents/url`, `GET /api/farm/households`, `GET /api/lots`, `GET /api/lots/[id]`, `GET /api/members`, `GET /api/partners`, `GET /api/search`.
    - `['officer']`: `GET /api/officer/diseases`.
    - `['manager']`: `GET /api/schedule/unscheduled`.
  - `EXCEPTIONS`, two rows (see Open point 1):
    1. **`search`.**
       - tool `search`, route `GET /api/search`, roles `['farmer']`;
       - filter: "household, parcel and lot hits cut to the farmer's own household and parcels (lots through lot_parcels)";
       - test: `read-tools-c1.test.ts` / `search keeps only the lots that contain a parcel of the farmer`.
    2. **`harvest_schedule`.**
       - tool `harvest_schedule`, route `GET /api/schedule/unscheduled`, roles `['farmer','officer']`;
       - filter: "the tool reads this route only for a manager";
       - tests: `read-tools.test.ts` / `does not read the unscheduled cycles for an officer, whom the route refuses` and `read-tools.test.ts` / `shows only the events of the farmer parcels, earliest first`.
  - Tests:
    - `every route a chat tool names has a row in ROUTE_ROLES, and every row is named by a tool`.
    - `a tool role that a route refuses is listed as an exception`. For every tool, route and role, the role is in `ROUTE_ROLES[route]` or in a matching `EXCEPTIONS` row.
    - `every exception names a role the tool has, a route the tool names, a filter and an existing test`. Read each test file with `fs.readFileSync(path.join(__dirname, file), 'utf8')`, and require `filter.length > 0` and `source.includes(name)`.
- [ ] **Step 3: Run** `npx jest src/__tests__/application/telegram/chat/tools`. Expected: FAIL. In `search keeps only the lots…`, both lots are returned. In `a farmer without a household…`, the lots are returned. The H-2 test passes, because it pins today's roles and both exceptions name tests that exist after Step 1. To see it bite, temporarily remove the `search` row from `EXCEPTIONS`: `a tool role that a route refuses…` must fail naming `search` / `GET /api/search` / `farmer`. Then restore the row. Every other case passes.
- [ ] **Step 4: Implement the filter** in `search.ts` `run`, inside the existing `if (user.tenant.role === 'farmer')` block, as stated above. Import `prisma` from `@/infrastructure/db/prisma.client`, as `tools/lots.ts` does. Update the doc comment at `:11`: "a farmer's hits are cut to their household, parcels and the lots on their parcels".
- [ ] **Step 5: Run** `npx jest src/__tests__/application/telegram`, `npx tsc --noEmit -p .`, and `npx eslint` on the changed and new files with `--max-warnings 0`. Expected: all pass.
- [ ] **Step 6: Update docs.**
  - rules-and-limits `:509`, last column: "kết quả theo loại, kèm mã hoặc tên; nông dân chỉ thấy hộ, thửa của mình và lô có thửa của mình".
  - Bullet "Vai trò theo đúng route của web": append "Một công cụ chỉ được phục vụ vai mà route từ chối khi có dòng ngoại lệ ghi bộ lọc dữ liệu cho vai đó và test chứng minh (`tool-route-roles.test.ts`); hiện có `search` cho nông dân và `harvest_schedule` (chỉ quản lý đọc danh sách lứa chưa đặt ngày)."
  - CHANGELOG sub-bullet: "The Telegram `search` tool no longer lists a farmer lots that hold none of their parcels; officers and managers are unchanged. A contract test keeps chat-tool roles within the roles of their web routes, with an explicit exception table."
- [ ] **Step 7: Commit** `fix(telegram): the search tool shows a farmer only the lots on their parcels`.

### Task 5: Deny by default, expired sessions, cross-cooperative pins (02i(a))

Three commits in this task. Each stands alone, in this order.

**Files:**
- Modify: `apps/web/src/lib/api/tenant.ts:27-29` (`requireTenant`).
- Test:
  - `apps/web/src/__tests__/lib/api/tenant.test.ts` (one case);
  - Create `apps/web/src/__tests__/middleware/expired-session.test.ts`;
  - Create `apps/web/src/__tests__/architecture/route-guards.test.ts` (H-1);
  - Create `platform/tests/test_hasura_gateway_read_permissions.py` (H-5);
  - `apps/web/src/__tests__/app/api/staff-tasks-routes.test.ts`, `apps/web/src/__tests__/app/api/notifications-tenant.test.ts` and `apps/web/src/__tests__/api/settlement-routes.test.ts` (one case each).
- Docs: `docs/rules-and-limits.md` §4.1 (two bullets after "Vai đang dùng chỉ là ngữ cảnh…") and `CHANGELOG.md`. `docs/api-contract.md` does not change, because no caller sees a different response (spec §3.10).

**Interfaces:**
- Consumes:
  - `Session.error?: 'RefreshFailed'` (`types/next-auth.d.ts:29`, set at `auth.ts:127-128`);
  - `UnauthorizedError` (`domain/errors`);
  - the middleware default export (`middleware.ts:99-114`, `auth((req) => …)`);
  - the `typescript` module (`apps/web` devDependency `^5`, installed 5.9.3).
- Produces: in the test file only, `handlersOf(source: string, fileName: string): { method: string; guarded: boolean }[]`, plus `GUARDS: ReadonlySet<string>` and `ALLOWLIST: Record<string, string>` (key `'<dir under app/api> <METHOD>'`, value the reason).

Grep:
- `git grep -n "RefreshFailed\|session.error" -- 'platform/tests/smoke-*.sh' apps/web/tests/e2e dxos` finds nothing.
- No unit test mocks a session with `error` set (`grep -rnE "RefreshFailed" apps/web/src/__tests__` and a regex for `user:… error` in `mockResolvedValue`, both empty).

Every one of the 145 non-test callers of `requireTenant` sits behind the middleware, which already treats `RefreshFailed` as signed out (spec §3.10, rereview 1 (c)), so the one-line change alters no visible behaviour.

Unchanged, with the proof:
- every existing Jest suite (`npx jest src/__tests__`, the whole tree);
- `tenant.test.ts`, whole file;
- `mcp-middleware.test.ts`, `internal-agent-middleware.test.ts` and `role-areas.test.ts`;
- the agent-token tests (`internal-agent-auth.test.ts:58`, `rejects missing bearer token…`, which already proves that a session without a bearer cannot use an internal route: NT-23, one direction).

**5a — `requireTenant` refuses a session whose refresh failed (H-4)**

- [ ] **Step 1: Write the failing test.** In `tenant.test.ts`, add `requireTenant throws UnauthorizedError for a session whose refresh failed`:
  ```ts
  (auth as jest.Mock).mockResolvedValue({ user: { id: 'u1', role: 'officer', htxCode: 'TC' }, error: 'RefreshFailed' })
  await expect(requireTenant()).rejects.toBeInstanceOf(UnauthorizedError)
  expect(findUnique).not.toHaveBeenCalled()
  ```
- [ ] **Step 2: Write the middleware pins** in `expired-session.test.ts`. They pass today; they are the PF-64 evidence. Mock `@/auth` as `{ auth: jest.fn((handler: unknown) => handler) }`, exactly as `mcp-middleware.test.ts` does, and import the default export of `@/middleware`. Call it with `{ auth: <session|null>, nextUrl: new URL('http://localhost' + path), url: 'http://localhost' + path, headers: new Headers(h) }`. Use `const S = { user: { id: 'u1', role: 'accountant', roles: ['accountant'] } }`:
  - `answers 401 to an API call whose session refresh failed`: `/api/leaf-tickets` with `{ ...S, error: 'RefreshFailed' }` gives status 401 and `error.code === 'UNAUTHORIZED'`. The same path with `S` does not give 401.
  - `sends a page request whose session refresh failed to /login`: `/accountant/ledger` with `{ ...S, error: 'RefreshFailed' }` gives a redirect whose `location` header ends with `/login`.
  - `answers 401 to a service bearer token on a user route`: `/api/leaf-tickets` with session `null` and header `Authorization: Bearer service-token-not-real` gives 401. This is NT-23, the other direction.
- [ ] **Step 3: Run** `npx jest src/__tests__/lib/api/tenant.test.ts src/__tests__/middleware`. Expected: only the `requireTenant … refresh failed` case FAILS (it resolves instead of rejecting); the middleware pins pass.
- [ ] **Step 4: Implement.** In `requireTenant(): Promise<Tenant>`, throw `new UnauthorizedError()` when `session?.error` is set. This goes right after `const session = await auth()` (`tenant.ts:27`), before the user check, with the comment "Defence in depth: the middleware already treats a failed refresh as signed out."
- [ ] **Step 5: Run** `npx jest src/__tests__` (the whole tree), then `npx tsc --noEmit -p .` and `npx eslint src/lib/api/tenant.ts src/__tests__/lib/api/tenant.test.ts src/__tests__/middleware/expired-session.test.ts --max-warnings 0`. Expected: all pass.
- [ ] **Step 6: Commit** `fix(auth): requireTenant refuses a session whose refresh failed`.

**5b — every API handler calls an authentication guard or is allowlisted (H-1)**

The rule in `handlersOf` uses the TypeScript AST, never text, so a guard inside a comment does not count. It was run as `SCRATCH/w2/plan02/h1_ast.js` against this baseline and found 232 files and 276 handlers: 244 guarded directly, 2 through a same-file helper, 20 with `auth()` only, and 10 with neither. The 10 include the two destructured NextAuth handlers, which cannot be resolved.

1. Parse the file with `ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true)`.
2. **Same-file functions.** These are top-level `function name` declarations, and top-level `const name = <arrow function | function expression>`.
3. **Handlers.** A handler is an exported `function GET|POST|PUT|PATCH|DELETE`, or an exported `const <METHOD> = init`. `init` resolves as follows:
   - a function literal resolves to itself;
   - an identifier resolves to the same-file function of that name;
   - for a call, look at its **first argument**. If that argument is `labsOnly(x)`, unwrap it once to `x` (`labsOnly` is a feature flag, not a guard; `lib/labs.ts:17-19`). Then a function literal resolves to itself, and an identifier resolves to the same-file function of that name;
   - anything else is **unresolved, which means unguarded**: a destructured `export const { GET, POST } = …`, an `export { GET } from …`, an imported function, or deeper nesting.
4. **Guarded.** A handler is guarded when the resolved function's subtree has a call whose callee is an identifier in `GUARDS`, or a call to a same-file function, other than a handler name, whose subtree has one. Only one level of same-file helpers is followed. A handler that calls `auth()` but no guard is not guarded.
5. `GUARDS` holds exactly these 14 names: `requireTenant`, `requireCareStaff`, `requireManagerSession`, `requirePlatformAdmin`, `requireGateway`, `requireAgentCaller`, `requireZaloCaller`, `requireTelegramCaller`, `requireStaffCaller`, `requireAppCaller`, `requireAppUserCaller`, `requireWorkflowOp`, `outboxAuthorized` and `requireMcpCaller`.

H-1 checks only that a caller is authenticated. Which roles a route admits is each route's own test's job (spec §4.2). Do not move role checks out of use cases to satisfy it.

- [ ] **Step 7: Write the test with `ALLOWLIST = {}`.** It holds these tests:
  - `handlersOf` self-checks, with sources given inline:
    - `async function post() {}\nexport const POST = withErrorHandler(labsOnly(post))` gives `[{ method: 'POST', guarded: false }]`. With `await requireTenant()` inside `post`, it gives `guarded: true`.
    - `export async function GET() {\n  // requireTenant()\n  return 1\n}` gives `guarded: false`.
    - `export { GET } from './x'`, `export const { GET, POST } = handlers` and `import { get } from './y'\nexport const GET = withErrorHandler(get)` each give only `guarded: false` entries (methods `GET`, `GET`+`POST`, `GET`).
    - `async function load() { return requireTenant() }\nasync function get() { return load() }\nexport const GET = withErrorHandler(get)` gives `guarded: true`. Adding one more helper level (`get` calls `outer`, which calls `load`) gives `guarded: false`.
  - `every exported handler under app/api calls a guard or is allowlisted`:
    - Walk `src/app/api/**/route.ts` with `fs`.
    - Build the sorted keys of the unguarded handlers.
    - `expect(keys).toEqual(Object.keys(ALLOWLIST).sort())`, which also fails on a stale entry.
    - `expect(total).toBeGreaterThan(200)`, which proves the walk ran.
  - `every allowlist entry has a reason`: each value is longer than 10 characters.
- [ ] **Step 8: Run** `npx jest src/__tests__/architecture/route-guards.test.ts`. Expected: the self-checks pass, and the main test FAILS, listing exactly the 30 keys below.
- [ ] **Step 9: Fill `ALLOWLIST`** with these 30 entries. Re-derive the list from the failure output; it must equal this one. If it differs, stop and report.
  - `auth()` only, behind the middleware (20):
    - `chatbot GET`, `chatbot POST`, `chatbot/sessions GET`: "auth() with a chat-mode role check; HTX from the session".
    - `debug/session GET`: "auth() only; returns the caller's own session; removal candidate (WP22-01 F-06)".
    - `farm/households/[id] GET`, `farm/parcels GET`, `journal GET`, `lots/[id] GET`, `officer/diseases GET`, `weather GET`: "auth() only; reads through the Hasura gateway with the caller's token (filters pinned in platform/tests/test_hasura_gateway_read_permissions.py)". `weather` reads its parcel through the gateway.
    - `geocode GET`: "auth() only; proxies a public geocoder, no cooperative data".
    - `market-data GET`, `market-data/fx GET`: "auth() only; public reference data".
    - `notifications PUT`, `notifications DELETE`: "auth() only; writes are keyed by recipient_id = session user (notifications-tenant.test.ts)".
    - `seed-farmer GET`: "refused in production, then auth(); demo seed".
    - `session/role POST`: "auth() only; switches among roles the token holds".
    - `telegram/webapp/session POST`: "auth() only; binds signed initData to the signed-in user".
    - `tts GET`, `tts POST`: "auth() only; speech for the session's own HTX".
  - Neither (10):
    - `agent/settings PUT`: "always throws ForbiddenError".
    - `auth/[...nextauth] GET`, `auth/[...nextauth] POST`: "NextAuth handlers (destructured export); outside the middleware matcher".
    - `dev-login GET`: "development login, refused in production by the route (WP22-01 F-06)".
    - `health GET`: "liveness probe, no data".
    - `lot/[lot_code]/certificate GET`: "public by design; QR-exported lots, stored keys inside the HTX namespace".
    - `public/verify-key GET`: "public by design; the evidence-bundle public key".
    - `public/zalo/webhook POST`: "public by design; the credential is the Zalo signature".
    - `register POST`: "public self-registration; the account stays disabled until a manager approves".
    - `tts/status GET`: "signed-in UI only (middleware); returns availability, no data".
- [ ] **Step 10: Run** the same test, `npx tsc --noEmit -p .` and `npx eslint src/__tests__/architecture/route-guards.test.ts --max-warnings 0`. Expected: PASS, no warnings.
- [ ] **Step 11: Commit** `test(auth): every API handler calls an authentication guard or is allowlisted`.

**5c — cross-cooperative and money-role pins (H-5)**

These pins pass on their first run, because the code is already correct. They are the missing NT-10/NT-21 evidence that spec N-2 lists.

- [ ] **Step 12: Hasura metadata pytest** `test_hasura_gateway_read_permissions.py`. Copy the house form from `test_hasura_farmer_permissions.py` (`TABLES`, `permissions()`, and the `HTX` guard `{"_and": [{"htx_code": {"_eq": "X-Hasura-Htx-Code"}}, {"htx_code": {"_neq": ""}}]}`), and add `OWN = {"keycloak_user_id": {"_eq": "X-Hasura-User-Id"}}`.
  - `test_gateway_reads_are_scoped_to_the_cooperative_for_staff`: for `officer` and `manager`, the select filter equals:
    - `app_tea_lots`: `{"htx_profile": HTX}`;
    - `app_tea_parcels`: `{"household": {"htx_profile": HTX}}`;
    - `core_households`: `{"htx_profile": HTX}`;
    - `app_tea_journal_entries`: `{"parcel": {"household": {"htx_profile": HTX}}}`.
  - `test_gateway_reads_give_a_farmer_only_its_own_rows`: for `farmer`:
    - lots: `{"lot_parcels": {"parcel": {"household": OWN}}}`;
    - parcels: `{"household": OWN}`;
    - households: `OWN`;
    - journal entries: `{"parcel": {"household": OWN}}`.

  The table file names are `app_tea_lots.yaml` etc.; the helper takes the full stem.

  Run `$SCRATCH/venv-p0/bin/python -m pytest -q platform/tests/test_hasura_gateway_read_permissions.py`. Expected: 2 passed.
- [ ] **Step 13: Jest pins.**
  - `staff-tasks-routes.test.ts`: `done and reassign of a task id of another cooperative are 404 and the lookup used the caller cooperative`.
    - `as('officer', 'u1', 'ST')` with `repo.find` returning `null`: `done` gives 404.
    - `as('manager', 'm1', 'ST')`: `reassign(req('/x', { assignee_ref: 'user:u2' }), ctx)` gives 404.
    - `repo.find` was called with `('ST', ID)` each time; `repo.transition` and `repo.reassign` were not called.
  - `notifications-tenant.test.ts`: `PUT and DELETE touch only the caller own notification rows`.
    - Add `updateMany` and `deleteMany` to the `notification` mock, and import `PUT` and `DELETE` from the route.
    - `PUT {action:'mark-read', id:'n9'}` calls `prisma.notification.updateMany` with `{ where: { id: 'n9', recipient_id: 'u1' }, data: { is_read: true } }`.
    - `PUT {action:'mark-all-read'}` calls it with `where: { recipient_id: 'u1', is_read: false }`.
    - `DELETE ?id=n9` calls `deleteMany` with `{ where: { id: 'n9', recipient_id: 'u1' } }`.
  - `settlement-routes.test.ts`: `refuses an officer payout and an officer close, and nothing is paid`.
    - Set up as in `pays a line once…`.
    - `signIn('officer')`: `closeRoute.POST` gives 403 and `payoutRoute.POST(req('POST', { method: 'CASH' }), ctx(period.id, lineId))` gives 403.
    - Afterwards an accountant payout still returns 200. The line was not paid by the officer's call.

  Run those three files. Expected: PASS.
- [ ] **Step 14: Update docs.**
  - **rules-and-limits §4.1**, two bullets:
    - "**Mọi handler API phải có khoá (từ 1.46.0).** `apps/web/src/__tests__/architecture/route-guards.test.ts` đọc cây cú pháp của mọi `app/api/**/route.ts`: mỗi handler `GET/POST/PUT/PATCH/DELETE` phải gọi một hàm khoá trong danh sách của test, hoặc có dòng (route + phương thức + lý do) trong danh sách ngoại lệ. Handler mới không khoá làm test đỏ; `labsOnly` không phải khoá."
    - "**Phiên hết hạn.** Khi làm mới token thất bại (`RefreshFailed`), middleware trả 401 cho `/api/*` và đưa trang về `/login`; `requireTenant()` cũng từ chối phiên đó, phòng khi một route lọt khỏi middleware."
  - **CHANGELOG** sub-bullet: "`requireTenant()` refuses a session whose token refresh failed (the middleware already did); a static test requires every API handler to call an authentication guard or be on a reasoned allowlist; new tests pin the Hasura cooperative filters of the gateway reads, the own-row writes of notifications, and cross-cooperative staff-task ids."
- [ ] **Step 15: Commit** `test(auth): pin cross-cooperative reads, own-notification writes and money roles`, including the docs from Step 14.

### Task 6: Read-only count of audit rows that still hold household personal data (02g1)

**Files:**
- Modify: `docs/dev-setup.md`, section `### Kiểm trước go-live (chỉ đọc)`. Task 2 creates that section; if Task 2 has not landed, create it with the same heading and the same paragraph on how to run the queries. Also modify `CHANGELOG.md` (one Upgrade-notes line).

**Interfaces:** none. This task changes documentation only. The decision on old rows (fresh pilot database or re-chain) is owner decision 6 and is out of scope.

Grep: `git grep -n "audit.events" -- 'platform/tests/smoke-*.sh' dxos`. The hits are only the smoke checks of new events (`smoke-platform.sh:217`, `smoke-apps.sh:235-265`), and none counts old household rows. No code or test changes.

- [ ] **Step 1: Add the subsection** "Dòng kiểm toán cũ còn dữ liệu cá nhân của hộ". It has one paragraph and two queries:
  - **The paragraph.** Since 1.46.0 the trigger writes `<redacted>` for `phone`, `address`, `bank_bin`, `bank_account` and `bank_account_name`. Rows written earlier keep the original values and cannot be changed (`audit.events` is append-only and hash-chained). Before go-live with real data, the second query must return `0`; if it does not, the owner decides between a fresh pilot database and re-chaining (WP22-02, decision 6). Nothing in this check writes.
  - **The total**, the spec's query, for context: `SELECT count(*) FROM audit.events WHERE table_name = 'households';`
  - **The rows that still hold a value**, which is the go-live gate:
    ```sql
    SELECT count(*) AS rows_with_personal_values
    FROM audit.events e
    WHERE e.table_name = 'households'
      AND EXISTS (
        SELECT 1
        FROM unnest(ARRAY['phone','address','bank_bin','bank_account','bank_account_name']) AS f(k)
        WHERE coalesce(e.old_data ->> f.k, '<redacted>') <> '<redacted>'
           OR coalesce(e.new_data ->> f.k, '<redacted>') <> '<redacted>'
      );
    ```
- [ ] **Step 2: CHANGELOG** Upgrade-notes line: "Before going live with real data, run the read-only checks of `docs/dev-setup.md`, section 'Kiểm trước go-live': audit rows written before 1.46.0 still hold household phone, address and bank values."
- [ ] **Step 3: Run** `bash scripts/validate-structure.sh`. Expected: exit 0. Check the edited Markdown renders the SQL blocks: no unclosed fence (`grep -cE '^\s*```' docs/dev-setup.md` is even).
- [ ] **Step 4: Commit** `docs(dev-setup): read-only count of audit rows that still hold household personal data`.

---

## Open points for the Tech Lead

1. **H-2 needs a second exception row.**
   - Evidence: the spec defines H-2 as "tool roles ⊆ route roles" with one initial exception (`search` for `farmer`). But `harvest_schedule` (`tools/harvest-schedule.ts:43-50`) has roles `farmer, officer, manager` and names `GET /api/schedule/unscheduled`, which admits only `manager` (`app/api/schedule/unscheduled/route.ts:16`). The tool calls that route only for a manager, and existing tests prove it (`read-tools.test.ts`: `does not read the unscheduled cycles for an officer, whom the route refuses` and `shows only the events of the farmer parcels, earliest first`).
   - Options: under a per-route reading H-2 fails without a second row; under a reading that each role only needs one route that admits it ("tool role admitted by at least one of its routes"), H-2 passes but is weaker. A tool could then call a manager-only route for a farmer unnoticed.
   - Recommended ruling: the per-route check, with the `harvest_schedule` row as Task 4 states it (role, filter, proving tests). Task 4 is written this way.
2. **The 02g1 count.**
   - Evidence: the spec's `SELECT count(*) FROM audit.events WHERE table_name='households'` also counts rows written since 1.46.0, which are already redacted. On a database that has run 1.46.0 for any time, it is never 0, even when no personal value is left.
   - Recommended ruling: keep the spec's query for context, and make the go-live gate the raw-value count of Task 6, which counts only rows where a personal field holds something other than `<redacted>` or null. Task 6 is written this way.
3. **A coordinate limit not listed in the spec.**
   - Evidence: a longitude-first pair (`[105.8542, 21.0285]`, GeoJSON order) is not masked by the spec's coordinate pattern. Agent inputs carry coordinates only as separate JSON fields, and the only agent that reads parcel centroids (`disease_watch.py`) calls no model, so the exposure is free text only.
   - Recommended ruling: accept, and pin it as a "missed" case (Task 3), as the spec does for its other limits. Do not widen the pattern in 02e1: a two-to-three-digit first number would start matching kilogram and price pairs.

## Rulings (Tech Lead, 2026-12-03)

1. **H-2: per-route check with two exception rows** (`search` for `farmer`, `harvest_schedule` for `farmer` and `officer`), as Task 4 states. Why: the weaker reading would let a tool call a manager-only route for a farmer unnoticed. Cost if wrong: one more row to keep in a test table.
2. **02g1: the go-live gate is the count of rows that still hold a raw value**; the spec's total stays for context. Checked against `platform/postgres/init/03-audit-triggers.sql:10-13`: the trigger writes the marker for every non-null value and leaves null as null, so rows written since 1.46.0 count 0. Cost if wrong: a documentation line to correct.
3. **Longitude-first coordinate pairs stay unmasked and are pinned as a known miss** in `test_redaction_known_limits_are_pinned`. Why: masking them would also mask ordinary pairs of decimals in serialized JSON, and no agent sends parcel coordinates to a model today. Cost if wrong: one more pattern in a later task (02e2 covers what leaves the system and needs an owner decision).
