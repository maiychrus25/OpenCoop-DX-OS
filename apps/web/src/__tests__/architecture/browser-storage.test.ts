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
 * shortcut: a regex literal holding a quote character can confuse the blanker for the rest of its line (strings stop
 * at a newline, so the damage ends there); upgrade to a real parser if that ever hides a hit.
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
    for (const [api, pattern] of ACCESS) if (pattern.test(text)) hits.push({ api, line: index + 1 })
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
  token: 'an access or refresh token grants access',
  secret: 'a secret grants access',
  otp: 'a one-time code grants access once',
  passcode: 'a one-time code grants access once',
}

function sensitiveWordsIn(expression: string): string[] {
  const withoutType = expression.replace(/\bsatisfies\b.*$/, '').replace(/'[^']*'/g, ' ')
  const words = (withoutType.match(/[A-Za-z][A-Za-z0-9]*/g) ?? []).flatMap(identifier =>
    identifier.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(' '))
  return Array.from(new Set(words.filter(word => word in SENSITIVE_WORDS))).sort()
}

// ---- the allowlist ------------------------------------------------------------------------------

interface AllowedFile {
  file: string
  apis: Api[]
  /** The exact setItem calls the file may make. keyConst names the `const` in that file whose literal is the key (or key prefix). */
  writes: Array<{ keyExpr: string; keyConst: string; keyLiteral: string; valueExpr: string; value: string; clearedWhen: string }>
  /** Set when the file stores something on the sensitive list: printed as a warning and reported to the coordinator. */
  knownGap?: string
}

const REAUTH_DRAFT = 'components/features/ledger/reauth-draft.ts'

const ALLOWED: AllowedFile[] = [
  {
    file: 'components/ui/ThemeToggle/theme.ts',
    apis: ['localStorage'],
    writes: [{ keyExpr: 'THEME_STORAGE_KEY', keyConst: 'THEME_STORAGE_KEY', keyLiteral: 'opentea-theme', valueExpr: 'choice', value: "the colour scheme choice: 'light', 'dark' or 'system'", clearedWhen: 'never (a preference, kept until the browser data is cleared)' }],
  },
  {
    file: 'components/layout/AppShell/AppShell.tsx',
    apis: ['localStorage'],
    writes: [{ keyExpr: 'COLLAPSED_KEY', keyConst: 'COLLAPSED_KEY', keyLiteral: 'opentea-menu-collapsed', valueExpr: "collapsed ? '0' : '1'", value: "side menu state: '0' or '1'", clearedWhen: 'never (a preference)' }],
  },
  {
    file: 'lib/telegram-webapp.ts',
    apis: ['sessionStorage'],
    writes: [{ keyExpr: 'FLAG', keyConst: 'FLAG', keyLiteral: 'dxos-tg-webapp', valueExpr: "'1'", value: "the constant '1': this tab is a Telegram webview", clearedWhen: 'when the tab closes' }],
  },
  {
    file: REAUTH_DRAFT,
    apis: ['sessionStorage'],
    writes: [{
      keyExpr: 'key', keyConst: 'DRAFT_PREFIX', keyLiteral: 'opentea.money-reauth.',
      valueExpr: 'JSON.stringify({ at: Date.now(), user: userId, fields } satisfies StoredDraft)',
      value: 'timestamp, signed-in user id and the money form fields passed by the callers listed in DRAFT_CALLERS',
      clearedWhen: 'applied, stale (10 min) or other user: readDraft and sweepDrafts; explicit sign-out: clearAllMoneyDrafts; else when the tab closes',
    }],
    knownGap: 'the bank form draft keeps bin, account and accountName (a household bank account) in sessionStorage, and the payout draft keeps ref (a payment reference) and lineId, for up to 10 minutes across the re-sign-in redirect; cleared on sign-out, on read after the redirect, and by the sweep when a money form mounts, otherwise when the tab closes',
  },
]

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

describe('browser storage: the real product tree', () => {
  it('walks the product tree', () => {
    expect(files.length).toBeGreaterThan(200)
    expect(files).not.toContain('__tests__/architecture/browser-storage.test.ts')
  })

  it('no file outside the allowlist touches browser storage, the Cache API or document.cookie', () => {
    const offenders = files.filter(file => !allowedByFile.has(file)).flatMap(file => scanSource(read(file)).map(hit => `${file}:${hit.line} uses ${hit.api}`))
    expect(offenders).toEqual([])
  })

  it('every allowed file uses exactly the storage listed and writes exactly the keys listed', () => {
    for (const entry of ALLOWED) {
      const source = read(entry.file)
      expect({ file: entry.file, apis: Array.from(new Set(scanSource(source).map(hit => hit.api))).sort() }).toEqual({ file: entry.file, apis: [...entry.apis].sort() })
      expect({ file: entry.file, writes: storageWrites(source).map(write => [write.keyExpr, write.valueExpr]) })
        .toEqual({ file: entry.file, writes: entry.writes.map(write => [write.keyExpr, write.valueExpr]) })
      for (const write of entry.writes) {
        const literal = new RegExp(`const\\s+${write.keyConst}\\s*=\\s*'([^']*)'`).exec(source)
        expect({ file: entry.file, keyLiteral: literal?.[1] }).toEqual({ file: entry.file, keyLiteral: write.keyLiteral })
      }
    }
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

  it('reauth-draft stores only what its callers pass, and each caller is listed with its sensitive words', () => {
    const found: Array<{ file: string; fieldsExpr: string; sensitive: string[] }> = []
    for (const file of files.filter(name => name !== REAUTH_DRAFT)) {
      const code = stripComments(read(file))
      for (const match of Array.from(code.matchAll(/(?<![.\w])(?:signInAgain|saveDraft)\s*\(/g))) {
        const fieldsExpr = callArguments(code, match.index! + match[0].length - 1)[2]
        found.push({ file, fieldsExpr, sensitive: sensitiveWordsIn(fieldsExpr) })
      }
    }
    const order = (list: typeof found) => [...list].sort((a, b) => `${a.file}${a.fieldsExpr}`.localeCompare(`${b.file}${b.fieldsExpr}`))
    expect(order(found)).toEqual(order(DRAFT_CALLERS))
    // The wrapper itself must keep storing only the object it is given.
    expect(read(REAUTH_DRAFT)).toContain('{ at: Date.now(), user: userId, fields }')
  })

  it('a sensitive value is always declared as a known gap, and the gap is printed', () => {
    const gaps = ALLOWED.filter(entry => entry.knownGap)
    expect(gaps.map(entry => entry.file)).toEqual([REAUTH_DRAFT])
    expect(DRAFT_CALLERS.some(caller => caller.sensitive.length > 0)).toBe(true)
    for (const gap of gaps) console.warn(`WARNING browser storage known gap: ${gap.file}: ${gap.knownGap}`)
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

  it('flags sensitive words in a value, camel case included', () => {
    expect(sensitiveWordsIn('note.content')).toEqual(['content', 'note'])
    expect(sensitiveWordsIn('{ accountName, bin }')).toEqual(['account', 'bin', 'name'])
    expect(sensitiveWordsIn('{ taskTitle, outcomeText }')).toEqual(['outcome', 'text', 'title'])
    expect(sensitiveWordsIn('{ phoneNumber, accessToken, otpCode, amountVnd }')).toEqual(['amount', 'otp', 'phone', 'token'])
    expect(sensitiveWordsIn("collapsed ? '0' : '1'")).toEqual([])
    expect(sensitiveWordsIn('choice')).toEqual([])
  })
})
