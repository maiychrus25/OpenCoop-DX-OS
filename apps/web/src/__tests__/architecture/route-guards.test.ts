/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'fs'
import path from 'path'
import ts from 'typescript'

// H-1: every exported API handler calls an authentication guard or is allowlisted with a reason.
// It checks that a caller is authenticated only; which roles a route admits is each route's own test's job.
const GUARDS: ReadonlySet<string> = new Set([
  'requireTenant',
  'requireCareStaff',
  'requireManagerSession',
  'requirePlatformAdmin',
  'requireGateway',
  'requireAgentCaller',
  'requireZaloCaller',
  'requireTelegramCaller',
  'requireStaffCaller',
  'requireAppCaller',
  'requireAppUserCaller',
  'requireWorkflowOp',
  'outboxAuthorized',
  'requireMcpCaller',
])
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])

const GATEWAY_READ = "auth() only; reads through the Hasura gateway with the caller's token (filters pinned in platform/tests/test_hasura_gateway_read_permissions.py)"

const ALLOWLIST: Record<string, string> = {
  // auth() only, behind the middleware
  'chatbot GET': 'auth() with a chat-mode role check; HTX from the session',
  'chatbot POST': 'auth() with a chat-mode role check; HTX from the session',
  'chatbot/sessions GET': 'auth() with a chat-mode role check; HTX from the session',
  'debug/session GET': "auth() only; returns the caller's own session; removal candidate (WP22-01 F-06)",
  'farm/households/[id] GET': GATEWAY_READ,
  'farm/parcels GET': GATEWAY_READ,
  'journal GET': GATEWAY_READ,
  'lots/[id] GET': GATEWAY_READ,
  'officer/diseases GET': GATEWAY_READ,
  'weather GET': GATEWAY_READ,
  'geocode GET': 'auth() only; proxies a public geocoder, no cooperative data',
  'market-data GET': 'auth() only; public reference data',
  'market-data/fx GET': 'auth() only; public reference data',
  'notifications PUT': 'auth() only; writes are keyed by recipient_id = session user (notifications-tenant.test.ts)',
  'notifications DELETE': 'auth() only; writes are keyed by recipient_id = session user (notifications-tenant.test.ts)',
  'seed-farmer GET': 'refused in production, then auth(); demo seed',
  'session/role POST': 'auth() only; switches among roles the token holds',
  'telegram/webapp/session POST': 'auth() only; binds signed initData to the signed-in user',
  'tts GET': "auth() only; speech for the session's own HTX",
  'tts POST': "auth() only; speech for the session's own HTX",
  // neither guard nor auth()
  'agent/settings PUT': 'always throws ForbiddenError',
  'auth/[...nextauth] GET': 'NextAuth handlers (destructured export); outside the middleware matcher',
  'auth/[...nextauth] POST': 'NextAuth handlers (destructured export); outside the middleware matcher',
  'dev-login GET': 'development login, refused in production by the route (WP22-01 F-06)',
  'health GET': 'liveness probe, no data',
  'lot/[lot_code]/certificate GET': 'public by design; QR-exported lots, stored keys inside the HTX namespace',
  'public/verify-key GET': 'public by design; the evidence-bundle public key',
  'public/zalo/webhook POST': 'public by design; the credential is the Zalo signature',
  'ready GET': 'readiness probe; checks service reachability, returns no cooperative data',
  'register POST': 'public self-registration; the account stays disabled until a manager approves',
  'tts/status GET': 'signed-in UI only (middleware); returns availability, no data',
}

type Fn = ts.FunctionLikeDeclaration
const isFn = (n: ts.Node | undefined): n is Fn =>
  !!n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n) || ts.isFunctionDeclaration(n))

// shortcut: proves a guard call is present in the handler, not that it runs first on every path; tighten when a handler is found that reads before it guards
/** True when the subtree has a call to an identifier accepted by `pred`. Comments are not nodes, so they never count. */
function calls(node: ts.Node, pred: (name: string) => boolean): boolean {
  let hit = false
  const visit = (n: ts.Node) => {
    if (hit) return
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && pred(n.expression.text)) {
      hit = true
      return
    }
    ts.forEachChild(n, visit)
  }
  visit(node)
  return hit
}

function handlersOf(source: string, fileName: string): { method: string; guarded: boolean }[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true)
  const local = new Map<string, ts.Node>()
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.name) local.set(st.name.text, st)
    if (ts.isVariableStatement(st))
      for (const d of st.declarationList.declarations)
        if (ts.isIdentifier(d.name) && isFn(d.initializer)) local.set(d.name.text, d.initializer)
  }
  const isExported = (st: ts.Node) => ts.canHaveModifiers(st) && !!ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)

  // labsOnly is a feature flag, not a guard: unwrap it once. Anything unresolved counts as unguarded.
  const resolve = (e: ts.Expression | undefined): ts.Node | null => {
    if (!e) return null
    if (isFn(e)) return e
    if (ts.isIdentifier(e)) return local.get(e.text) ?? null
    if (ts.isCallExpression(e) && e.arguments.length >= 1) {
      let a: ts.Expression = e.arguments[0]
      if (ts.isCallExpression(a) && ts.isIdentifier(a.expression) && a.expression.text === 'labsOnly' && a.arguments.length >= 1) a = a.arguments[0]
      if (isFn(a)) return a
      if (ts.isIdentifier(a)) return local.get(a.text) ?? null
    }
    return null
  }

  const found: [string, ts.Node | null][] = []
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && isExported(st) && st.name && METHODS.has(st.name.text)) found.push([st.name.text, st])
    if (ts.isVariableStatement(st) && isExported(st))
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && METHODS.has(d.name.text)) found.push([d.name.text, resolve(d.initializer)])
        if (ts.isObjectBindingPattern(d.name))
          for (const el of d.name.elements) if (ts.isIdentifier(el.name) && METHODS.has(el.name.text)) found.push([el.name.text, null])
      }
    if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause))
      for (const el of st.exportClause.elements) if (METHODS.has(el.name.text)) found.push([el.name.text, null])
  }

  const isGuard = (n: string) => GUARDS.has(n)
  return found.map(([method, fn]) => ({
    method,
    guarded:
      !!fn &&
      (calls(fn, isGuard) ||
        // One level of same-file helpers, never a handler.
        calls(fn, (n) => local.has(n) && !METHODS.has(n) && calls(local.get(n)!, isGuard))),
  }))
}

describe('handlersOf', () => {
  test('a guard inside a helper is found, labsOnly is not a guard', () => {
    const bare = 'async function post() {}\nexport const POST = withErrorHandler(labsOnly(post))'
    expect(handlersOf(bare, 'r.ts')).toEqual([{ method: 'POST', guarded: false }])
    const guarded = 'async function post() { await requireTenant() }\nexport const POST = withErrorHandler(labsOnly(post))'
    expect(handlersOf(guarded, 'r.ts')).toEqual([{ method: 'POST', guarded: true }])
  })

  test('a guard in a comment does not count', () => {
    const src = 'export async function GET() {\n  // requireTenant()\n  return 1\n}'
    expect(handlersOf(src, 'r.ts')).toEqual([{ method: 'GET', guarded: false }])
  })

  test('re-exports, destructured exports and imported functions are unguarded', () => {
    expect(handlersOf("export { GET } from './x'", 'r.ts')).toEqual([{ method: 'GET', guarded: false }])
    expect(handlersOf('export const { GET, POST } = handlers', 'r.ts')).toEqual([
      { method: 'GET', guarded: false },
      { method: 'POST', guarded: false },
    ])
    expect(handlersOf("import { get } from './y'\nexport const GET = withErrorHandler(get)", 'r.ts')).toEqual([{ method: 'GET', guarded: false }])
  })

  test('follows one level of same-file helpers, not two', () => {
    const one = 'async function load() { return requireTenant() }\nasync function get() { return load() }\nexport const GET = withErrorHandler(get)'
    expect(handlersOf(one, 'r.ts')).toEqual([{ method: 'GET', guarded: true }])
    const two =
      'async function load() { return requireTenant() }\nasync function outer() { return load() }\nasync function get() { return outer() }\nexport const GET = withErrorHandler(get)'
    expect(handlersOf(two, 'r.ts')).toEqual([{ method: 'GET', guarded: false }])
  })
})

describe('API route guards', () => {
  const root = path.join(__dirname, '../../app/api')
  const files: string[] = []
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) walk(full)
      else if (e.name === 'route.ts') files.push(full)
    }
  }
  walk(root)

  test('every exported handler under app/api calls a guard or is allowlisted', () => {
    const unguarded: string[] = []
    let total = 0
    for (const file of files) {
      const dir = path.relative(root, path.dirname(file))
      for (const h of handlersOf(fs.readFileSync(file, 'utf8'), file)) {
        total++
        if (!h.guarded) unguarded.push(`${dir} ${h.method}`)
      }
    }
    expect(total).toBeGreaterThan(200)
    expect(unguarded.sort()).toEqual(Object.keys(ALLOWLIST).sort())
  })

  test('every allowlist entry has a reason', () => {
    for (const reason of Object.values(ALLOWLIST)) expect(reason.length).toBeGreaterThan(10)
  })
})
