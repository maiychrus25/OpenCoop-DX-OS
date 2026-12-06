// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isRoutePage } from '@/components/layout/WorkspaceShell/WorkspaceShell'

// A page is what an app window may show as its iframe src: the catalogue route itself or a page under it, never a page that
// leaves the route through dot segments, backslashes, or the characters the URL parser strips (tab, CR, LF).
const ROUTE = '/officer/households'

describe('isRoutePage', () => {
  test.each([
    ['the route itself', ROUTE],
    ['a detail page under it', `${ROUTE}/hh-sample-1`],
    ['a detail page with a query string', `${ROUTE}/hh-sample-1?tab=journal`],
    ['a dot inside a name, not a segment', `${ROUTE}/hh.sample`],
  ])('accepts %s', (_label, page) => {
    expect(isRoutePage(ROUTE, page)).toBe(true)
  })

  test.each([
    ['a parent segment', `${ROUTE}/../platform`],
    ['a trailing parent segment', `${ROUTE}/hh-sample-1/..`],
    ['a current segment', `${ROUTE}/./hh-sample-1`],
    ['a trailing current segment', `${ROUTE}/hh-sample-1/.`],
    ['an encoded parent segment', `${ROUTE}/%2e%2E/platform`],
    ['an encoded current segment', `${ROUTE}/%2E/hh-sample-1`],
    ['a backslash parent segment', `${ROUTE}/..\\..\\platform/x`],
    ['a backslash path', `${ROUTE}\\..\\platform`],
    ['a backslash inside a segment', `${ROUTE}/hh\\sample`],
    ['an encoded backslash', `${ROUTE}/hh%5csample`],
    ['a tab inside a parent segment', `${ROUTE}/.\t./platform`],
    ['a newline inside a parent segment', `${ROUTE}/.\n./platform`],
    ['a carriage return inside a segment', `${ROUTE}/hh\rsample`],
    ['an encoded tab', `${ROUTE}/hh%09sample`],
    ['a parent segment with a trailing space', `${ROUTE}/.. `],
    ['a parent segment with a trailing control character', `${ROUTE}/..\u0007`],
    ['a parent segment before a query string', `${ROUTE}/..?x`],
    ['a parent segment before a fragment', `${ROUTE}/..#x`],
    ['a page under another route', '/manager/lots/LO-MAU-01'],
    ['a page that only shares the prefix', '/officer/households-archive/hh-1'],
  ])('refuses %s', (_label, page) => {
    expect(isRoutePage(ROUTE, page)).toBe(false)
  })

  test('refuses a missing page', () => {
    expect(isRoutePage(ROUTE, undefined)).toBe(false)
  })
})
