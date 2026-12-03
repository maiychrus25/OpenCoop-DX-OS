/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Whoever adds or changes a chat tool keeps `ROUTE_ROLES` in step with the route's own role check.
import fs from 'fs'
import path from 'path'
import { CHAT_TOOLS } from '@/application/telegram/chat/tools'
import type { ChatRole } from '@/application/telegram/chat/types'

const ALL: ChatRole[] = ['farmer', 'officer', 'manager']
const STAFF: ChatRole[] = ['officer', 'manager']

/** The chat roles each web route admits, checked by hand against the route's own role check. */
const ROUTE_ROLES: Record<string, readonly ChatRole[]> = {
  'GET /api/farm/households/[id]': ALL,
  'GET /api/farm/parcels': ALL,
  'GET /api/farm/parcels/[id]/soil-health': ALL,
  'GET /api/journal': ALL,
  'GET /api/lot/[lot_code]/certificate': ALL,
  'GET /api/market-data': ALL,
  'GET /api/market-data/fx': ALL,
  'GET /api/notifications': ALL,
  'GET /api/parcels/[id]/latest-photo': ALL,
  'GET /api/profile': ALL,
  'GET /api/schedule/harvest': ALL,
  'GET /api/weather': ALL,
  'GET /api/weather/forecast': ALL,
  'GET /api/agent/proposals': STAFF,
  'GET /api/bulletin': STAFF,
  'GET /api/documents': STAFF,
  'GET /api/documents/url': STAFF,
  'GET /api/farm/households': STAFF,
  'GET /api/lots': STAFF,
  'GET /api/lots/[id]': STAFF,
  'GET /api/members': STAFF,
  'GET /api/partners': STAFF,
  'GET /api/search': STAFF,
  'GET /api/officer/diseases': ['officer'],
  'GET /api/schedule/unscheduled': ['manager'],
}

/** A tool may serve a role its route refuses only when it filters the data for that role and a test proves it. */
const EXCEPTIONS: { tool: string; route: string; roles: ChatRole[]; filter: string; tests: { file: string; name: string }[] }[] = [
  {
    tool: 'search',
    route: 'GET /api/search',
    roles: ['farmer'],
    filter: "household, parcel and lot hits cut to the farmer's own household and parcels (lots through lot_parcels)",
    tests: [{ file: 'read-tools-c1.test.ts', name: 'search keeps only the lots that contain a parcel of the farmer' }],
  },
  {
    tool: 'harvest_schedule',
    route: 'GET /api/schedule/unscheduled',
    roles: ['farmer', 'officer'],
    filter: 'the tool reads this route only for a manager',
    tests: [
      { file: 'read-tools.test.ts', name: 'does not read the unscheduled cycles for an officer, whom the route refuses' },
      { file: 'read-tools.test.ts', name: 'shows only the events of the farmer parcels, earliest first' },
    ],
  },
]

describe('chat tool roles against the roles of the routes they name', () => {
  it('every route a chat tool names has a row in ROUTE_ROLES, and every row is named by a tool', () => {
    const named = new Set(CHAT_TOOLS.flatMap((tool) => [...tool.routes]))
    expect(Array.from(named).filter((route) => !(route in ROUTE_ROLES))).toEqual([])
    expect(Object.keys(ROUTE_ROLES).filter((route) => !named.has(route))).toEqual([])
  })

  it('a tool role that a route refuses is listed as an exception', () => {
    const uncovered = CHAT_TOOLS.flatMap((tool) =>
      tool.routes.flatMap((route) =>
        tool.roles
          .filter((role) => !ROUTE_ROLES[route]?.includes(role))
          .filter((role) => !EXCEPTIONS.some((row) => row.tool === tool.name && row.route === route && row.roles.includes(role)))
          .map((role) => `${tool.name} / ${route} / ${role}`)
      )
    )
    expect(uncovered).toEqual([])
  })

  it('every exception names a role the tool has, a route the tool names, a filter and an existing test', () => {
    for (const row of EXCEPTIONS) {
      const tool = CHAT_TOOLS.find((t) => t.name === row.tool)
      expect(tool).toBeDefined()
      expect(tool!.routes).toContain(row.route)
      for (const role of row.roles) {
        expect(tool!.roles).toContain(role)
        expect(ROUTE_ROLES[row.route]).not.toContain(role)
      }
      expect(row.filter.length).toBeGreaterThan(0)
      expect(row.tests.length).toBeGreaterThan(0)
      for (const { file, name } of row.tests) {
        expect(fs.readFileSync(path.join(__dirname, file), 'utf8').includes(name)).toBe(true)
      }
    }
  })
})
