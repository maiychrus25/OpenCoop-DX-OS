// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'fs'
import path from 'path'

/**
 * WP06-03: no sensitive data in browser storage. The product tree may touch localStorage, sessionStorage,
 * indexedDB, the Cache API or document.cookie only where this file lists it, key by key.
 *
 * Code versus prose: comments are blanked out before scanning (// and block comments, outside string literals).
 * A string or template literal is NOT blanked, because real code lives in one (theme.ts inlines a script as a
 * template literal). So a string that merely mentions "localStorage" is a false positive; give it an allowlist entry.
 *
 * Known limits (each is a way to hide a storage call from this scanner; upgrade to a real parser if one matters):
 * - a regex literal holding a quote character can confuse the blanker for the rest of its line (strings stop at a newline);
 * - a regex literal containing `//` on the same line as a storage call blanks the rest of that line as a comment;
 * - the API name built by concatenation (`window['local' + 'Storage']`) is not seen;
 * - `document['cookie']`, an aliased `document` and `cookieStore` are not seen (only `document.cookie`);
 * - a wrapper other than idb-keyval, localforage and dexie is not seen: package.json lists idb-keyval as the only one installed.
 *
 * Sensitive words: a word in SENSITIVE_WORDS flags every identifier that contains it (`fileName`, `titleCase`, `noteId`
 * too). An exception is one named compound, bound to the one file it was written for, in SENSITIVE_COMPOUND_EXCEPTIONS with
 * a written reason, never the removal of a word.
 *
 * KNOWN GAP the scanner cannot see (SERVICE_WORKER_GAP below, printed with the other warnings): the generated service worker
 * caches HTML pages. A test pins the worker configuration text of next.config.js (comments and spacing ignored); it does not
 * prove what a real build caches.
 */

const SRC = path.resolve(__dirname, '../..')

// ---- scanner -----------------------------------------------------------------------------------

type Api = 'localStorage' | 'sessionStorage' | 'indexedDB' | 'caches' | 'cookie'

const ACCESS: Array<[Api, RegExp]> = [
  ['localStorage', /\blocalStorage\b/],
  ['sessionStorage', /\bsessionStorage\b/],
  ['indexedDB', /\bindexedDB\b/],
  ['caches', /\b(?:window|globalThis|self)\s*\.\s*caches\b|(?<![.\w])caches\s*\.|\{[^}]*\bcaches\b[^}]*\}\s*=\s*(?:window|globalThis|self)\b/],
  ['cookie', /\bdocument\s*\.\s*cookie\b/],
  // A wrapper around IndexedDB counts as indexedDB: an import in any form, require included.
  ['indexedDB', /(?:\bfrom\s*|\brequire\s*\(\s*|\bimport\s*\(\s*|\bimport\s+)['"](?:idb-keyval|localforage|dexie)(?:\/[^'"]*)?['"]/],
]

/** Replaces comments with spaces (newlines kept, so line numbers hold). Strings and template literals stay. */
function stripComments(source: string): string {
  let out = ''
  let i = 0
  while (i < source.length) {
    const c = source[i]
    const next = source[i + 1]
    if (c === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') { out += ' '; i++ }
    } else if (c === '/' && next === '*') {
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) { out += source[i] === '\n' ? '\n' : ' '; i++ }
      out += '  '
      i += 2
    } else if (c === '"' || c === "'" || c === '`') {
      out += c
      i++
      while (i < source.length && source[i] !== c && (c === '`' || source[i] !== '\n')) {
        if (source[i] === '\\') { out += source[i] + (source[i + 1] ?? ''); i += 2 } else { out += source[i]; i++ }
      }
      if (i < source.length && source[i] === c) { out += c; i++ }
    } else {
      out += c
      i++
    }
  }
  return out
}

interface Hit { api: Api; line: number }

function scanSource(source: string): Hit[] {
  const hits: Hit[] = []
  stripComments(source).split('\n').forEach((text, index) => {
    for (const [api, pattern] of ACCESS) for (const _match of Array.from(text.matchAll(new RegExp(pattern.source, 'g')))) hits.push({ api, line: index + 1 })
  })
  return hits
}

function isProductFile(relative: string): boolean {
  if (!/\.(?:[cm]?[jt]sx?)$/.test(relative)) return false
  if (/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(relative)) return false
  return !/(?:^|\/)(?:__tests__|__fixtures__|__mocks__|fixtures|node_modules)\//.test(relative)
}

function walk(dir: string, base = ''): string[] {
  return fs.readdirSync(path.join(dir, base), { withFileTypes: true }).flatMap(entry => {
    const relative = base ? `${base}/${entry.name}` : entry.name
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(dir, relative)
    return isProductFile(relative) ? [relative] : []
  })
}

/** The arguments of the call whose '(' is at `open`, split at top-level commas, whitespace folded. */
function callArguments(source: string, open: number): string[] {
  const args: string[] = []
  let depth = 0
  let current = ''
  for (let i = open; i < source.length; i++) {
    const c = source[i]
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1
      while (j < source.length && source[j] !== c) j += source[j] === '\\' ? 2 : 1
      current += source.slice(i, j + 1)
      i = j
      continue
    }
    if ('([{'.includes(c)) { depth++; if (depth === 1) continue }
    if (')]}'.includes(c)) {
      depth--
      if (depth === 0) {
        if (current.trim()) args.push(current.trim().replace(/\s+/g, ' '))
        return args
      }
    }
    if (c === ',' && depth === 1) { args.push(current.trim().replace(/\s+/g, ' ')); current = ''; continue }
    current += c
  }
  return args
}

interface StorageWrite { api: string; keyExpr: string; valueExpr: string }

/** Every `.setItem(key, value)` call, plus any direct assignment into a storage object (reported with keyExpr '<assignment>'). */
function storageWrites(source: string): StorageWrite[] {
  const code = stripComments(source)
  const writes: StorageWrite[] = []
  for (const match of Array.from(code.matchAll(/\b(localStorage|sessionStorage)\s*\.\s*setItem\s*\(/g))) {
    const [keyExpr, valueExpr] = callArguments(code, match.index! + match[0].length - 1)
    writes.push({ api: match[1], keyExpr, valueExpr })
  }
  for (const match of Array.from(code.matchAll(/\b(localStorage|sessionStorage)\s*(?:\[[^\]]*\]|\.\s*(?!setItem|getItem|removeItem|clear|key|length)\w+)\s*=(?!=)/g))) {
    writes.push({ api: match[1], keyExpr: '<assignment>', valueExpr: match[0] })
  }
  return writes
}

/** The writes made through the idb-keyval wrapper (`set`, `update`, `setMany`) in a file that imports a storage wrapper. */
function idbWrites(source: string): Array<{ keyExpr: string; valueExpr: string }> {
  const code = stripComments(source)
  if (!scanSource(source).some(hit => hit.api === 'indexedDB')) return []
  return Array.from(code.matchAll(/(?<![.\w])(?:set|update|setMany)\s*(?:<[^(]*>)?\s*\(/g), match => {
    const [keyExpr, valueExpr] = callArguments(code, match.index! + match[0].length - 1)
    return { keyExpr, valueExpr }
  })
}

/** Lines where a storage object is handed on or aliased: as an argument (`f(sessionStorage)`) or by assignment (`const s = sessionStorage`). `Object.keys(...)` only lists names and is allowed. */
function storagePassedOut(source: string): number[] {
  const lines: number[] = []
  stripComments(source).split('\n').forEach((text, index) => {
    const asArgument = Array.from(text.matchAll(/[(,]\s*(?:(?:window|globalThis|self)\s*\.\s*)?(?:localStorage|sessionStorage)\s*[,)]/g))
      .some(match => !text.slice(0, match.index! + 1).endsWith('Object.keys('))
    const asAlias = /(?<![=!<>])=(?!=)\s*(?:(?:window|globalThis|self)\s*\.\s*)?(?:localStorage|sessionStorage)\s*(?![.\w[])/.test(text)
    if (asArgument || asAlias) lines.push(index + 1)
  })
  return lines
}

const DRAFT_NAMES = '(?:signInAgain|saveDraft)'

/** Every use of signInAgain / saveDraft outside reauth-draft.ts: calls (member calls too) with their fields argument, and anything else (renamed import, re-export, passed as a value) as misuse. */
function draftApiUses(source: string): { calls: string[]; misuse: string[] } {
  let code = stripComments(source)
  const misuse: string[] = []
  for (const match of Array.from(code.matchAll(new RegExp(`\\b${DRAFT_NAMES}\\s+as\\b`, 'g')))) misuse.push(match[0])
  for (const match of Array.from(code.matchAll(/export\s*\*\s*from\s*['"][^'"]*reauth-draft['"]/g))) misuse.push(match[0])
  code = code.replace(/import\s*\{[^}]*\}\s*from\s*['"][^'"]*reauth-draft['"]/g, '')
  const calls: string[] = []
  for (const match of Array.from(code.matchAll(new RegExp(`\\b${DRAFT_NAMES}\\b(\\s*\\()?`, 'g')))) {
    if (match[1]) calls.push(callArguments(code, match.index! + match[0].length - 1)[2])
    else misuse.push(match[0])
  }
  return { calls, misuse }
}

/** The text of `interface Name { ... }` or `type Name = { ... }`, braces balanced; '' when absent. */
function typeBody(source: string, name: string): string {
  const start = new RegExp(`\\b(?:interface|type)\\s+${name}\\b[^{]*\\{`).exec(source)
  if (!start) return ''
  let depth = 1
  let i = start.index + start[0].length
  while (i < source.length && depth > 0) { depth += source[i] === '{' ? 1 : source[i] === '}' ? -1 : 0; i++ }
  return source.slice(start.index, i)
}

// ---- what counts as sensitive -----------------------------------------------------------------------

/** Lower-case words of a field name or expression; a value is sensitive when one of its words is in this table. */
const SENSITIVE_WORDS: Record<string, string> = {
  note: 'quick-note content is free text a person wrote',
  notes: 'quick-note content is free text a person wrote',
  content: 'free text a person wrote',
  body: 'free text a person wrote',
  text: 'free text a person wrote',
  message: 'care message text is a customer conversation',
  title: 'task titles say what a person is working on',
  outcome: 'task outcome text is free text a person wrote',
  phone: 'a phone number identifies a customer or household',
  name: 'a person or household name identifies them',
  bank: 'bank details identify an account',
  bin: 'the bank identification number is part of the bank account details',
  account: 'a bank account number is money-bearing personal data',
  iban: 'a bank account number is money-bearing personal data',
  cccd: 'an id document number identifies a person',
  passport: 'an id document number identifies a person',
  ref: 'a payment reference ties a payout to a bank transfer',
  reference: 'a payment reference ties a payout to a bank transfer',
  amount: 'money amounts are business-confidential',
  price: 'money amounts are business-confidential',
  balance: 'money amounts are business-confidential',
  email: 'an email address identifies a person',
  address: 'an address identifies a household',
  description: 'a description is free text a person wrote',
  comment: 'a comment is free text a person wrote',
  memo: 'a memo is free text a person wrote',
  observation: 'a journal observation is free text about a farm',
  performer: 'the performer names who did the work',
  parcel: 'a parcel id locates a household land',
  photo: 'a photo can show a person or a farm',
  image: 'an image can show a person or a farm',
  dosage: 'the product and dosage applied is food-safety record data',
  kg: 'a harvest weight is business data',
  pin: 'a PIN grants access',
  vnd: 'money amounts are business-confidential',
  payable: 'a payable amount is money data',
  national: 'a national id number identifies a person',
  idnumber: 'an id document number identifies a person',
  token: 'an access or refresh token grants access',
  secret: 'a secret grants access',
  otp: 'a one-time code grants access once',
  passcode: 'a one-time code grants access once',
}

/** Per file: a named compound that contains a sensitive word but is not sensitive there, with the reason. Keep this list short. */
const SENSITIVE_COMPOUND_EXCEPTIONS: Record<string, Record<string, string>> = {
  'lib/pesticide/catalogue.ts': {
    trade_name: 'the public pesticide trade name from the shared catalogue, not a person or household name',
    label_note: 'the public label note of a catalogue product, not a note a person wrote',
  },
}

function sensitiveWordsIn(expression: string, file = ''): string[] {
  const withoutExceptions = Object.keys(SENSITIVE_COMPOUND_EXCEPTIONS[file] ?? {}).reduce((text, compound) => text.replace(new RegExp(`\\b${compound}\\b`, 'g'), ' '), expression)
  const withoutType = withoutExceptions.replace(/\bsatisfies\b.*$/, '').replace(/'[^']*'/g, ' ')
  const identifiers = withoutType.match(/[A-Za-z][A-Za-z0-9_]*/g) ?? []
  const words = identifiers.flatMap(identifier => [
    ...identifier.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[ _]+/),
    ...(identifier.toLowerCase().replace(/_/g, '').includes('idnumber') ? ['idnumber'] : []),
  ])
  return Array.from(new Set(words.filter(word => word in SENSITIVE_WORDS))).sort()
}

// ---- the allowlist ------------------------------------------------------------------------------

interface AllowedFile {
  file: string
  /** The exact number of matches (several can share a line) of each API: any new mention (an alias, a helper, another call) fails until a person updates it. */
  mentions: Partial<Record<Api, number>>
  /** The exact writes the file may make. keyConst names the `const` in that file whose literal is the key (or key prefix). */
  writes: Array<{ keyExpr: string; keyConst: string; storageKey: string; valueExpr: string; value: string; clearedWhen: string }>
  /** Types in the file that describe what is stored, and the sensitive words they contain (computed and pinned). */
  storedTypes?: string[]
  storedSensitive: string[]
  /** Set when the file stores something on the sensitive list: printed as a warning and reported to the coordinator. */
  knownGap?: string
}

const REAUTH_DRAFT = 'components/features/ledger/reauth-draft.ts'
const JOURNAL_QUEUE = 'lib/hooks/useJournalOfflineQueue.ts'
const DIAGNOSIS_QUEUE = 'lib/hooks/useOfflineSync.ts'
const PESTICIDE_CATALOGUE = 'lib/pesticide/catalogue.ts'
const WORKSPACE_PREFS = 'components/layout/WorkspaceShell/workspace-prefs.ts'
const WORKFLOW_EDITOR = 'app/manager/ai/workflows/WorkflowEditor.tsx'

const ALLOWED: AllowedFile[] = [
  {
    file: 'components/ui/ThemeToggle/theme.ts',
    // Workspace difference from Core (listed in docs/workspace-layer.md): the palette key is the second preference of this file (two init scripts, two readers, two writers).
    mentions: { localStorage: 6 },
    writes: [
      { keyExpr: 'PALETTE_STORAGE_KEY', keyConst: 'PALETTE_STORAGE_KEY', storageKey: 'opencoop-palette', valueExpr: 'choice', value: "the colour palette choice: 'graphite' or 'emerald'", clearedWhen: 'never (a preference, kept until the browser data is cleared)' },
      { keyExpr: 'THEME_STORAGE_KEY', keyConst: 'THEME_STORAGE_KEY', storageKey: 'opentea-theme', valueExpr: 'choice', value: "the colour scheme choice: 'light', 'dark' or 'system'", clearedWhen: 'never (a preference, kept until the browser data is cleared)' },
    ],
    storedSensitive: [],
  },
  {
    file: 'components/layout/AppShell/AppShell.tsx',
    mentions: { localStorage: 2 },
    writes: [{ keyExpr: 'COLLAPSED_KEY', keyConst: 'COLLAPSED_KEY', storageKey: 'opentea-menu-collapsed', valueExpr: "collapsed ? '0' : '1'", value: "side menu state: '0' or '1'", clearedWhen: 'never (a preference)' }],
    storedSensitive: [],
  },
  {
    file: 'lib/telegram-webapp.ts',
    mentions: { sessionStorage: 2 },
    writes: [{ keyExpr: 'FLAG', keyConst: 'FLAG', storageKey: 'dxos-tg-webapp', valueExpr: "'1'", value: "the constant '1': this tab is a Telegram webview", clearedWhen: 'when the tab closes' }],
    storedSensitive: [],
  },
  {
    file: REAUTH_DRAFT,
    mentions: { sessionStorage: 4 },
    writes: [{
      keyExpr: 'key', keyConst: 'DRAFT_PREFIX', storageKey: 'opentea.money-reauth.',
      valueExpr: 'JSON.stringify({ at: Date.now(), user: userId, fields } satisfies StoredDraft)',
      value: 'timestamp, signed-in user id and the money form fields passed by the callers listed in DRAFT_CALLERS',
      clearedWhen: 'the form discards it after applying it, readDraft finds it stale or another user\'s, sweepDrafts (stale or other-user only), clearAllMoneyDrafts at sign-out, or the tab closes',
    }],
    storedSensitive: ['account', 'bin', 'name', 'ref'],
    knownGap: 'sessionStorage of this tab, key opentea.money-reauth.<form>.<ids>: when a signed-in user chooses to sign in again for a money action, the draft keeps the user id, a timestamp and the form fields: bank form = household id and name, bin, account, accountName (a household bank account); payout form = lineId, method, ref (a payment reference); close form = nothing. The 10 minutes only decide whether a draft is applied again, not how long it stays. It stays until the form reads it back after the redirect and discards it, readDraft finds it stale or another user\'s under the same key, sweepDrafts runs when a money form mounts (stale or other-user drafts only; a fresh one is kept), clearAllMoneyDrafts runs from the three sign-out buttons, or the tab closes. A session that expires and lands on the login page clears nothing.',
  },
  {
    file: JOURNAL_QUEUE,
    mentions: { indexedDB: 1 },
    writes: [{
      keyExpr: 'JOURNAL_QUEUE_KEY', keyConst: 'JOURNAL_QUEUE_KEY', storageKey: 'journal_offline_queue', valueExpr: 'queue => fn(queue ?? [])',
      value: 'the list of queued journal entries: per entry the whole payload, the photo Blob, created_at and the last server error text',
      clearedWhen: 'the server accepts the entry (2xx) or the farmer discards it; an entry refused with a 4xx stays with its last_error until discarded; 5xx and retryable 4xx stay for the next round',
    }],
    storedTypes: ['QueueItem', 'JournalPayload', 'JournalActivityPayload'],
    storedSensitive: ['dosage', 'kg', 'name', 'observation', 'parcel', 'performer', 'photo'],
    knownGap: 'IndexedDB (idb-keyval) store key journal_offline_queue keeps, for each journal entry not yet accepted by the server: the free-text observation, per activity the product name, dosage, performer, withdrawal days and harvest fresh-leaf kg, the parcel id, the photo Blob and the last error text. It is removed only when the server accepts the entry or the farmer discards it; a refused entry stays until discarded. It is NOT cleared on sign-out and NOT bound to a user: whoever uses the same browser profile next can see and send it.',
  },
  {
    file: DIAGNOSIS_QUEUE,
    mentions: { indexedDB: 1 },
    writes: [
      { keyExpr: 'QUEUE_KEY', keyConst: 'QUEUE_KEY', storageKey: 'diagnosis_offline_queue', valueExpr: 'remainingQueue', value: 'the queue left after one item was uploaded', clearedWhen: 'each item is removed when POST /api/diagnosis answers ok' },
      { keyExpr: 'QUEUE_KEY', keyConst: 'QUEUE_KEY', storageKey: 'diagnosis_offline_queue', valueExpr: 'newQueue', value: 'the old queue plus one item: id, parcelId, the image File and a timestamp', clearedWhen: 'each item is removed when POST /api/diagnosis answers ok' },
    ],
    storedTypes: ['OfflineDiagnosisQueueItem'],
    storedSensitive: ['image', 'parcel'],
    knownGap: 'IndexedDB (idb-keyval) store key diagnosis_offline_queue keeps, for each diagnosis not yet uploaded: the parcel id, the image File (a photo of a plant, possibly a person or a farm), an id and a timestamp. An item is removed only when the upload to POST /api/diagnosis succeeds. It is NOT cleared on sign-out and NOT bound to a user.',
  },
  {
    file: PESTICIDE_CATALOGUE,
    mentions: { indexedDB: 1 },
    writes: [{ keyExpr: 'CATALOGUE_CACHE_KEY', keyConst: 'CATALOGUE_CACHE_KEY', storageKey: 'pesticide_catalogue_cache', valueExpr: 'rows', value: 'the last unfiltered pesticide catalogue answer (public catalogue rows plus the cooperative floor days)', clearedWhen: 'overwritten by the next successful online load; never removed' }],
    storedTypes: ['PesticideRow'],
    storedSensitive: [],
  },
  // Workspace difference from Core (ruling 89, owner's decision of 2026-12-05): the two files below belong to the Workspace layer.
  {
    file: WORKSPACE_PREFS,
    mentions: { localStorage: 11 },
    writes: [
      { keyExpr: '`${DOCK_KEY_PREFIX}${namespace}`', keyConst: 'DOCK_KEY_PREFIX', storageKey: 'opencoop-dock:', valueExpr: 'JSON.stringify(pins)', value: 'the ids of the apps pinned to the dock (a list of short app ids)', clearedWhen: 'never (a preference; the key carries the user id and the cooperative code)' },
      { keyExpr: 'probeKey', keyConst: 'probeKey', storageKey: '__opencoop_storage_probe__', valueExpr: "'1'", value: "the constant '1', written to test that storage works", clearedWhen: 'removed on the next line, in the same call' },
      { keyExpr: 'key', keyConst: 'PREFS_KEY_PREFIX', storageKey: 'opencoop-ws-v2:', valueExpr: 'JSON.stringify(stored)', value: 'the stored layout preferences with the demo fields removed (sign-out)', clearedWhen: 'never (rewritten without the demo fields at sign-out)' },
      { keyExpr: 'prefsStorageKey(namespace)', keyConst: 'PREFS_KEY_PREFIX', storageKey: 'opencoop-ws-v2:', valueExpr: 'JSON.stringify(stored)', value: 'the layout preferences: workspace, wallpaper, clock, motion, scale, and the core windows (id, title, workspace, rect, minimized, maximized, z); app windows are filtered out before the write, so no window href is stored; with the demo on also the installed demo ids and the accept or reject decisions', clearedWhen: 'never (a preference); the demo fields are removed at sign-out' },
      { keyExpr: 'slot', keyConst: 'SCRATCH_KEY_PREFIX', storageKey: 'opencoop-notes:', valueExpr: 'payload', value: 'the quick note a person typed: title and body (JSON of WorkspaceNoteData)', clearedWhen: 'never: not cleared at sign-out, not bound to a session' },
    ],
    storedTypes: ['WindowInstance', 'WorkspacePreferences', 'WorkspaceNoteData'],
    storedSensitive: ['body', 'note', 'title'],
    knownGap: 'localStorage keys opencoop-notes:v3:<namespace> (quick note), opencoop-ws-v2:<namespace> (layout) and opencoop-dock:<namespace> (dock pins). The namespace carries the signed-in user id and the cooperative code. The quick note holds the title and the body a person typed, free text of any kind (it may name a household, a price or a phone number). It is written on every edit, is NOT cleared at sign-out, and whoever uses the same browser profile next, after signing in as the same user, reads it; a different user has a different key and the old entry stays on disk. The layout keeps window titles (the fixed core app titles) and, with the demo on, the installed demo ids and decisions (removed at sign-out). A window opened from a search result can carry a record id in its href (a household id or a lot code), but app windows are filtered out before the write and sanitizeWindows never reads an href back, so no href reaches localStorage (checked in saveWorkspacePreferences and withDemoPolicy). Declared with this limit at the owner\'s decision of 2026-12-05 (question 35); behaviour kept.',
  },
  {
    file: WORKFLOW_EDITOR,
    mentions: { localStorage: 3 },
    writes: [{ keyExpr: 'storageKey', keyConst: 'WORKFLOW_DRAFT_PREFIX', storageKey: 'dxos:workflow-draft:v1:', valueExpr: 'JSON.stringify(next)', value: 'the workflow draft on screen: the app id, a name, and per node a short label, its kind and settings, and the links between nodes', clearedWhen: 'never: not cleared at sign-out; the key carries a hash of the cooperative code and the user id' }],
    // The draft type is inferred from a zod schema in workflow-draft.ts, so the scanner cannot read a type body here: the sensitive word below is read by hand from that schema (appId, name, label per node).
    storedSensitive: ['name'],
    knownGap: 'localStorage key dxos:workflow-draft:v1:<hash of cooperative code and user id> keeps the manager\'s workflow draft: the app id, a draft name (up to 31 characters) and, per node, a label (up to 48 characters) the manager typed, plus the node kinds, wait times and the core operation chosen. The labels are free text, so a manager can type a name or a number there. It is written on every edit, is NOT cleared at sign-out, and the same browser profile shows it to the same user after the next sign-in. Declared with this limit at the owner\'s decision of 2026-12-05 (question 35); behaviour kept.',
  },
]

/** Known gap: the service worker (see the header). The text below is printed with the other warnings and must be updated when the pinned configuration changes. */
const SERVICE_WORKER_GAP = 'The worker that next-pwa generates at build is configured in next.config.js: extendDefaultRuntimeCaching is on and the project adds four NetworkOnly rules (notification stream, /apps/, /api/, RSC requests); the library puts a start-url rule ahead of them and keeps every default rule. Read from the config and the library defaults (10.2.9), not run: the HTML document of every same-origin route outside /api/ and /apps/ goes to the "pages" cache (NetworkFirst, 32 entries, 24 hours), except / (the "start-url" cache) and routes that an earlier default rule catches; for server-rendered pages that load data on the server (for example manager/households/page.tsx) that HTML can carry household or money data, while client shells that fetch /api/ do not (NetworkOnly). Also .json/.xml/.csv outside /api/ (24 h) and cross-origin GETs such as presigned object-storage links (1 h). /_next/image responses are cached 24 h too, but no object-storage image goes through it today (ReportPhoto.tsx is unoptimized). Nothing in src deletes caches, unregisters the worker or sends Clear-Site-Data, so sign-out clears nothing and offline a cached page is served to whoever uses the browser profile next. Not confirmed without a production build: route order in sw.js, RSC data embedded in the HTML, redirect handling, real expiry. The test pins the configuration text only; it does not prove what a build caches.'

/** The worker configuration of next.config.js without comments, spacing and quote style: any change to the worker's options or rules changes it. */
const EXPECTED_WORKER_CONFIG = `
const withPWA = require("@ducanh2912/next-pwa").default({
  dest: "public",
  disable: process.env.NODE_ENV === "development",
  register: true,
  skipWaiting: true,
  extendDefaultRuntimeCaching: true,
  workboxOptions: {
    runtimeCaching: [{
      urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname === "/api/notifications/stream",
      handler: "NetworkOnly",
    }, {
      urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith("/apps/"),
      handler: "NetworkOnly",
    }, {
      urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith("/api/"),
      handler: "NetworkOnly",
    }, {
      urlPattern: ({ url, request, sameOrigin }) =>
        sameOrigin && (request.headers.get("RSC") === "1" || url.searchParams.has("_rsc")),
      handler: "NetworkOnly",
    }],
  },
});

module.exports = withPWA(nextConfig)
`

const foldConfig = (text: string) => stripComments(text).replace(/"/g, "'").replace(/\s+/g, '')
const workerConfigMatches = (config: string) => {
  const from = config.indexOf('const withPWA')
  return from >= 0 && foldConfig(config.slice(from)) === foldConfig(EXPECTED_WORKER_CONFIG)
}

/** The forms that may build a draft key (first argument of draftKey) and the callers allowed to hand fields to signInAgain. */
const DRAFT_FORMS = ['bank', 'close', 'payout']
const DRAFT_CALLERS: Array<{ file: string; fieldsExpr: string; sensitive: string[] }> = [
  { file: 'components/features/ledger/HouseholdBankSection.tsx', fieldsExpr: '{ household: { id: household.id, name: household.name }, fields: { bin, account, accountName } }', sensitive: ['account', 'bin', 'name'] },
  { file: 'components/features/ledger/SettlementPeriodView.tsx', fieldsExpr: '{}', sensitive: [] },
  { file: 'components/features/ledger/SettlementPeriodView.tsx', fieldsExpr: '{ lineId: paying.id, method, ref } satisfies PayoutDraft', sensitive: ['ref'] },
]

// ---- the checks on the real tree --------------------------------------------------------------------

const files = walk(SRC)
const read = (relative: string) => fs.readFileSync(path.join(SRC, relative), 'utf8')
const allowedByFile = new Map(ALLOWED.map(entry => [entry.file, entry]))
const mentionsOf = (source: string) => {
  const counts: Partial<Record<Api, number>> = {}
  for (const hit of scanSource(source)) counts[hit.api] = (counts[hit.api] ?? 0) + 1
  return counts
}
const writesOf = (source: string): Array<[string, string]> =>
  [...storageWrites(source).map(write => [write.keyExpr, write.valueExpr] as [string, string]), ...idbWrites(source).map(write => [write.keyExpr, write.valueExpr] as [string, string])]

describe('browser storage: the real product tree', () => {
  it('walks the product tree', () => {
    expect(files.length).toBeGreaterThan(200)
    expect(files).not.toContain('__tests__/architecture/browser-storage.test.ts')
  })

  it('no file outside the allowlist touches browser storage, a storage wrapper, the Cache API or document.cookie', () => {
    const offenders = files.filter(file => !allowedByFile.has(file)).flatMap(file => scanSource(read(file)).map(hit => `${file}:${hit.line} uses ${hit.api}`))
    expect(offenders).toEqual([])
  })

  it('every allowed file mentions the storage exactly as often as listed and writes exactly the keys listed', () => {
    for (const entry of ALLOWED) {
      const source = read(entry.file)
      expect({ file: entry.file, mentions: mentionsOf(source) }).toEqual({ file: entry.file, mentions: entry.mentions })
      expect({ file: entry.file, writes: writesOf(source) }).toEqual({ file: entry.file, writes: entry.writes.map(write => [write.keyExpr, write.valueExpr]) })
      for (const write of entry.writes) {
        const literal = new RegExp(`const\\s+${write.keyConst}\\s*=\\s*'([^']*)'`).exec(source)
        expect({ file: entry.file, storageKey: literal?.[1] }).toEqual({ file: entry.file, storageKey: write.storageKey })
      }
      // A renamed wrapper function would hide a write from idbWrites.
      expect({ file: entry.file, renamed: /import\s*\{[^}]*\bas\b[^}]*\}\s*from\s*['"](?:idb-keyval|localforage|dexie)/.test(source) }).toEqual({ file: entry.file, renamed: false })
    }
  })

  it('no file, allowed or not, hands a storage object to another function or aliases it', () => {
    const offenders = files.flatMap(file => storagePassedOut(read(file)).map(line => `${file}:${line}`))
    expect(offenders).toEqual([])
  })

  it('draft keys are built only for the listed forms', () => {
    const forms = files.flatMap(file => {
      const code = stripComments(read(file))
      return Array.from(code.matchAll(/(?<![.\w])draftKey\s*\(/g), match => callArguments(code, match.index! + match[0].length - 1)[0])
    }).filter(first => first !== undefined && first.startsWith("'")).map(first => first.replace(/'/g, ''))
    expect(Array.from(new Set(forms)).sort()).toEqual(DRAFT_FORMS)
  })

  it('no allowed key or value expression names a sensitive field', () => {
    for (const entry of ALLOWED) {
      for (const write of entry.writes) {
        expect({ file: entry.file, sensitive: sensitiveWordsIn(`${write.keyExpr} ${write.valueExpr}`) }).toEqual({ file: entry.file, sensitive: [] })
      }
    }
  })

  it('the stored types of each file contain exactly the sensitive words listed, and any such word needs a known gap', () => {
    for (const entry of ALLOWED) {
      if (entry.storedTypes) {
        const source = read(entry.file)
        const bodies = entry.storedTypes.map(name => typeBody(source, name))
        expect({ file: entry.file, missing: entry.storedTypes.filter((_name, index) => !bodies[index]) }).toEqual({ file: entry.file, missing: [] })
        expect({ file: entry.file, sensitive: sensitiveWordsIn(bodies.join('\n'), entry.file) }).toEqual({ file: entry.file, sensitive: entry.storedSensitive })
      }
      expect({ file: entry.file, hasGap: Boolean(entry.knownGap) }).toEqual({ file: entry.file, hasGap: entry.storedSensitive.length > 0 })
    }
  })

  it('reauth-draft stores only what its callers pass, and each caller is listed with its sensitive words', () => {
    const found: Array<{ file: string; fieldsExpr: string; sensitive: string[] }> = []
    const misuse: string[] = []
    for (const file of files.filter(name => name !== REAUTH_DRAFT)) {
      const uses = draftApiUses(read(file))
      uses.misuse.forEach(text => misuse.push(`${file}: ${text}`))
      uses.calls.forEach(fieldsExpr => found.push({ file, fieldsExpr, sensitive: sensitiveWordsIn(fieldsExpr) }))
    }
    expect(misuse).toEqual([])
    const order = (list: typeof found) => [...list].sort((a, b) => `${a.file}${a.fieldsExpr}`.localeCompare(`${b.file}${b.fieldsExpr}`))
    expect(order(found)).toEqual(order(DRAFT_CALLERS))
    expect(Array.from(new Set(DRAFT_CALLERS.flatMap(caller => caller.sensitive))).sort()).toEqual(allowedByFile.get(REAUTH_DRAFT)!.storedSensitive)
    // The wrapper itself must keep storing only the object it is given.
    expect(read(REAUTH_DRAFT)).toContain('{ at: Date.now(), user: userId, fields }')
  })

  it('the worker configuration of next.config.js is the one the service worker known gap describes', () => {
    const config = fs.readFileSync(path.resolve(SRC, '../next.config.js'), 'utf8')
    // When this fails: re-read next.config.js, then update SERVICE_WORKER_GAP, EXPECTED_WORKER_CONFIG, the header and docs/rules-and-limits.md.
    expect({ workerConfigUnchanged: workerConfigMatches(config), update: 'update SERVICE_WORKER_GAP, EXPECTED_WORKER_CONFIG, the header and docs/rules-and-limits.md' })
      .toEqual({ workerConfigUnchanged: true, update: 'update SERVICE_WORKER_GAP, EXPECTED_WORKER_CONFIG, the header and docs/rules-and-limits.md' })
  })

  it('every known gap is printed', () => {
    const gaps = ALLOWED.filter(entry => entry.knownGap)
    expect(gaps.map(entry => entry.file)).toEqual([REAUTH_DRAFT, JOURNAL_QUEUE, DIAGNOSIS_QUEUE, WORKSPACE_PREFS, WORKFLOW_EDITOR])
    for (const gap of gaps) console.warn(`WARNING browser storage known gap: ${gap.file}: ${gap.knownGap}`)
    console.warn(`WARNING browser storage known gap: service worker (next.config.js): ${SERVICE_WORKER_GAP}`)
  })
})

// ---- tests of the scanner itself ---------------------------------------------------------------------

describe('browser storage scanner', () => {
  const apis = (source: string) => scanSource(source).map(hit => hit.api)

  it.each([
    ["localStorage.setItem('a', x)", 'localStorage'],
    ["window.localStorage.getItem('a')", 'localStorage'],
    ["globalThis.sessionStorage.removeItem('a')", 'sessionStorage'],
    ['const { localStorage } = window', 'localStorage'],
    ["const store = window['sessionStorage']", 'sessionStorage'],
    ["function keep(s: Storage) { s.setItem('a', b) }\nkeep(sessionStorage)", 'sessionStorage'],
    ["indexedDB.open('db')", 'indexedDB'],
    ["await caches.open('c')", 'caches'],
    ['await window.caches.keys()', 'caches'],
    ['const { caches } = self', 'caches'],
    ["document.cookie = 'a=b'", 'cookie'],
  ])('catches %s', (source, api) => {
    expect(apis(source)).toContain(api)
  })

  it.each([
    ["sessionStorage.getItem('a'); leakStore = [sessionStorage][0]"],
    ["import { get } from 'idb-keyval'; import * as kv from 'idb-keyval'"],
    ["sessionStorage.clear(); hand({ s: sessionStorage })"],
  ])('counts every match on a line, so an evasion on a line that already mentions storage changes the count: %s', source => {
    expect(scanSource(source)).toHaveLength(2)
  })

  it('reports the line', () => {
    expect(scanSource('const a = 1\n\nlocalStorage.clear()')).toEqual([{ api: 'localStorage', line: 3 }])
  })

  it('ignores prose in comments but not in strings', () => {
    expect(apis('// we never use localStorage here')).toEqual([])
    expect(apis('/* sessionStorage and\n indexedDB are banned */ const a = 1')).toEqual([])
    expect(apis('/** caches.open is not called; document.cookie neither */')).toEqual([])
    expect(apis("const a = 'x' // localStorage after code")).toEqual([])
    expect(apis('// Next.js caches fetch in server components')).toEqual([])
    // Code inside a template literal is code, so a string that mentions storage is a (documented) false positive.
    expect(apis("const s = `try{localStorage.getItem('k')}catch(e){}`")).toEqual(['localStorage'])
    expect(apis('const s = "localStorage"')).toEqual(['localStorage'])
  })

  it('a comment marker inside a string does not hide the code after it', () => {
    expect(apis("const url = 'http://x'; localStorage.clear()")).toEqual(['localStorage'])
  })

  it('ignores test files and fixtures, keeps product files', () => {
    expect(isProductFile('lib/a.test.ts')).toBe(false)
    expect(isProductFile('components/a.spec.tsx')).toBe(false)
    expect(isProductFile('__tests__/architecture/x.ts')).toBe(false)
    expect(isProductFile('lib/__fixtures__/x.ts')).toBe(false)
    expect(isProductFile('lib/a.css')).toBe(false)
    expect(isProductFile('lib/a.ts')).toBe(true)
    expect(isProductFile('components/A.tsx')).toBe(true)
  })

  it('reads the key and the value of each write, and catches direct assignment', () => {
    expect(storageWrites("sessionStorage.setItem(PREFIX + parts.join('.'), JSON.stringify({ a: 1, b }))"))
      .toEqual([{ api: 'sessionStorage', keyExpr: "PREFIX + parts.join('.')", valueExpr: 'JSON.stringify({ a: 1, b })' }])
    expect(storageWrites("localStorage.theme = 'dark'").map(write => write.keyExpr)).toEqual(['<assignment>'])
    expect(storageWrites("localStorage['k'] = v").map(write => write.keyExpr)).toEqual(['<assignment>'])
    expect(storageWrites("localStorage.getItem('k') === 'a'")).toEqual([])
  })

  it.each([
    ["import { get, set } from 'idb-keyval'"],
    ['import { get } from "idb-keyval";'],
    ["import * as kv from 'idb-keyval'"],
    ["import kv from 'localforage'"],
    ["import Dexie from 'dexie'"],
    ["const kv = require('idb-keyval')"],
    ["const kv = await import('idb-keyval')"],
    ["import 'idb-keyval'"],
    ["export { get } from 'idb-keyval'"],
  ])('treats a storage wrapper import as an indexedDB access: %s', source => {
    expect(apis(source)).toEqual(['indexedDB'])
  })

  it('does not take a mere mention of the wrapper in prose or a comment for an import', () => {
    expect(apis('// idb-keyval is used elsewhere')).toEqual([])
    expect(apis("const a = 'idb-keyval'")).toEqual([])
  })

  it('reports wrapper writes with their key and value', () => {
    expect(idbWrites("import { set, update } from 'idb-keyval'\nawait set(QUEUE_KEY, newQueue)\nawait update<Item[]>(OTHER_KEY, q => f(q))\nsetCount(1)"))
      .toEqual([{ keyExpr: 'QUEUE_KEY', valueExpr: 'newQueue' }, { keyExpr: 'OTHER_KEY', valueExpr: 'q => f(q)' }])
    expect(idbWrites('await set(a, b)')).toEqual([])
  })

  it.each([
    ["const s = sessionStorage; s.setItem('a', n.content)", 1],
    ["Object.assign(sessionStorage, { a: n.content })", 1],
    ["Reflect.set(localStorage, 'a', n.content)", 1],
    ["keep(window.localStorage, 'a')", 1],
    ["store(x, globalThis.sessionStorage)", 1],
    ["Object.keys(sessionStorage).filter(k => k)", 0],
    ["sessionStorage.setItem('a', b)", 0],
  ])('reports a storage object handed to another function: %s', (source, count) => {
    expect(storagePassedOut(source)).toHaveLength(count)
  })

  it.each([
    ["import * as rd from './reauth-draft'\nrd.signInAgain(key, u, { phone })"],
    ["import { signInAgain as go } from './reauth-draft'"],
    ["import { saveDraft as keep } from './reauth-draft'"],
    ["export { signInAgain } from './reauth-draft'"],
    ["export * from './reauth-draft'"],
    ["import { saveDraft } from './reauth-draft'\nexport { saveDraft }"],
    ["const go = signInAgain"],
    ["const { saveDraft: keep } = rd"],
    ["run(saveDraft)"],
  ])('reports a way round the draft callers list: %s', source => {
    expect(draftApiUses(source).misuse.length + draftApiUses(source).calls.length).toBeGreaterThan(0)
  })

  it('lists member calls of the draft functions as callers', () => {
    expect(draftApiUses("rd.signInAgain(key, u, { phone })").calls).toEqual(['{ phone }'])
    expect(draftApiUses("import { signInAgain, discardDraft } from './reauth-draft'\nawait signInAgain(k, u, {})").misuse).toEqual([])
  })

  it.each(['payable_vnd', 'nationalId', 'idNumber', 'email', 'homeAddress', 'description', 'comment', 'memo', 'observation', 'performer', 'pin', 'otp', 'amountVnd'])('flags %s as sensitive', field => {
    expect(sensitiveWordsIn(`{ ${field} }`)).not.toEqual([])
  })

  describe('the worker configuration pin, over in-memory copies of next.config.js', () => {
    const real = fs.readFileSync(path.resolve(SRC, '../next.config.js'), 'utf8')
    // The cases run over the test's own text, so a harmless reformat of the real file cannot break them.
    const own = `const withPWA${EXPECTED_WORKER_CONFIG.split('const withPWA')[1]}`
    it.each([
      ['C2 the worker is dropped, the require stays', 'module.exports = withPWA(nextConfig)', 'module.exports = nextConfig', false],
      ['C7 a CacheFirst rule for /manager/ with no cache name', 'runtimeCaching: [{', 'runtimeCaching: [{ urlPattern: ({ url }) => url.pathname.startsWith("/manager/"), handler: "CacheFirst" }, {', false],
      ['C8 front-end navigation caching on', 'register: true,', 'register: true, cacheOnFrontEndNav: true,', false],
      ['C9 the RSC rule condition replaced by false', 'sameOrigin && (request.headers.get("RSC") === "1" || url.searchParams.has("_rsc"))', 'false', false],
      ['C4 a comment mentioning "pages"', 'skipWaiting: true,', 'skipWaiting: true, // "pages" are cached', true],
      ['C5 spacing before a colon', 'extendDefaultRuntimeCaching: true', 'extendDefaultRuntimeCaching : true', true],
      ['single quotes instead of double', 'handler: "NetworkOnly"', "handler: 'NetworkOnly'", true],
    ])('%s', (_name, from, to, stillMatches) => {
      expect(own).toContain(from)
      expect(workerConfigMatches(own.split(from).join(to))).toBe(stillMatches)
    })
    it('the unchanged file matches', () => { expect(workerConfigMatches(real)).toBe(true) })
  })

  it('an exception holds only in the file it was written for', () => {
    expect(sensitiveWordsIn('{ trade_name, label_note }', 'lib/pesticide/catalogue.ts')).toEqual([])
    expect(sensitiveWordsIn('{ trade_name, label_note }', 'lib/hooks/useOfflineSync.ts')).toEqual(['name', 'note'])
    expect(sensitiveWordsIn('{ trade_name }')).toEqual(['name'])
  })

  it('flags sensitive words in a value, camel case included', () => {
    expect(sensitiveWordsIn('note.content')).toEqual(['content', 'note'])
    expect(sensitiveWordsIn('{ accountName, bin }')).toEqual(['account', 'bin', 'name'])
    expect(sensitiveWordsIn('{ taskTitle, outcomeText }')).toEqual(['outcome', 'text', 'title'])
    expect(sensitiveWordsIn('{ phoneNumber, accessToken, otpCode, amountVnd }')).toEqual(['amount', 'otp', 'phone', 'token', 'vnd'])
    expect(sensitiveWordsIn("collapsed ? '0' : '1'")).toEqual([])
    expect(sensitiveWordsIn('choice')).toEqual([])
  })
})
