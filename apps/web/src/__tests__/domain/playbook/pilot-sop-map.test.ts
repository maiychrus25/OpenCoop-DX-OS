// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isLinkedSampleSopId, PILOT_STEP_SOP_IDS, sopIdForPilotSource } from '@/domain/playbook/pilot-sop-map'
import { DIGITAL_PLAYBOOK_SOPS } from '@/domain/playbook/digital-playbook'

describe('pilot step to sample SOP mapping (ruling 71)', () => {
  test('has exactly the eight steps S3..S10 and no entry for S1 or S2', () => {
    expect(Object.keys(PILOT_STEP_SOP_IDS).sort()).toEqual(['S10', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9'])
  })

  test('every mapped sopId exists in the digital playbook', () => {
    const known = new Set(DIGITAL_PLAYBOOK_SOPS.map((sop) => sop.sopId))
    for (const sopId of Object.values(PILOT_STEP_SOP_IDS)) expect(known.has(sopId)).toBe(true)
  })

  test('maps each step to its sample SOP', () => {
    expect(PILOT_STEP_SOP_IDS).toEqual({
      S3: 'SOP-WEIGHING-RECEIPT', S4: 'SOP-WEIGHING-RECEIPT', S5: 'SOP-WEIGHING-RECEIPT',
      S6: 'SOP-SETTLEMENT-CLOSE-K3', S7: 'SOP-SETTLEMENT-CLOSE-K3', S8: 'SOP-SETTLEMENT-CLOSE-K3',
      S9: 'SOP-BANK-MONEY-STEPUP', S10: 'SOP-BANK-MONEY-STEPUP',
    })
  })

  test('a lookup by source kind returns the SOP id for a mapped pilot step', () => {
    expect(sopIdForPilotSource('pilot.S4')).toBe('SOP-WEIGHING-RECEIPT')
    expect(sopIdForPilotSource('pilot.S10')).toBe('SOP-BANK-MONEY-STEPUP')
  })

  test('isLinkedSampleSopId is true for the three linked SOPs and false for an unlinked one', () => {
    expect(isLinkedSampleSopId('SOP-WEIGHING-RECEIPT')).toBe(true)
    expect(isLinkedSampleSopId('SOP-SETTLEMENT-CLOSE-K3')).toBe(true)
    expect(isLinkedSampleSopId('SOP-BANK-MONEY-STEPUP')).toBe(true)
    expect(isLinkedSampleSopId('SOP-LOT-TRACEABILITY-QR')).toBe(false)
  })

  test('a lookup returns null for S1, S2, an unknown code and a non-pilot source', () => {
    expect(sopIdForPilotSource('pilot.S1')).toBeNull()
    expect(sopIdForPilotSource('pilot.S2')).toBeNull()
    expect(sopIdForPilotSource('pilot.S99')).toBeNull()
    expect(sopIdForPilotSource('care.handoff')).toBeNull()
    expect(sopIdForPilotSource('')).toBeNull()
  })
})
