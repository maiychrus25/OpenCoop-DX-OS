// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { assignableRolesFor, isPilotStepCode, PILOT_STEP_CODES, PILOT_STEPS, pilotSourceKind } from '@/domain/agent/pilot-raci'
import { HUMAN_ROLES } from '@/lib/auth/roles'

const ROLES = HUMAN_ROLES.filter((r) => r !== 'platform_admin' && r !== 'farmer')

describe('pilot RACI', () => {
  test('every step S1-S10 has exactly one accountable role and a responsible role, both human working roles', () => {
    expect(Object.keys(PILOT_STEPS)).toEqual([...PILOT_STEP_CODES])
    for (const step of Object.values(PILOT_STEPS)) {
      expect(PILOT_STEPS[step.code]).toBe(step)
      expect(ROLES).toContain(step.accountable)
      expect(ROLES).toContain(step.responsible)
      expect(step.standardVi.length).toBeGreaterThan(10)
    }
  })

  test('only S7 needs acceptance, and then the accountable role differs from the one that does it', () => {
    expect(Object.values(PILOT_STEPS).filter((s) => s.needsAcceptance).map((s) => s.code)).toEqual(['S7'])
    expect(PILOT_STEPS.S7).toMatchObject({ responsible: 'accountant', accountable: 'manager' })
  })

  test('the money steps keep the role the server permits today', () => {
    expect(PILOT_STEPS.S5.accountable).toBe('accountant')
    expect(PILOT_STEPS.S9.accountable).toBe('accountant')
    expect(PILOT_STEPS.S10.accountable).toBe('manager')
  })

  test('assignable roles: field and care sources never reach an accountant; a pilot source goes to the role that does the step', () => {
    for (const kind of ['harvest.approve', 'disease.inspection', 'notification.households', 'care.complaint', 'care.handoff', 'unknown', '']) {
      expect(assignableRolesFor(kind)).toEqual(['manager', 'officer'])
    }
    expect(assignableRolesFor(pilotSourceKind('S7'))).toEqual(['accountant'])
    expect(assignableRolesFor(pilotSourceKind('S8'))).toEqual(['manager'])
    expect(assignableRolesFor('pilot.S99')).toEqual(['manager', 'officer'])
  })

  test('step code guard', () => {
    expect(isPilotStepCode('S10')).toBe(true)
    expect(isPilotStepCode('S11')).toBe(false)
    expect(isPilotStepCode(undefined)).toBe(false)
  })
})
