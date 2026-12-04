// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Which sample SOP a pilot step links to (ruling 71, 2026-12-05). Only ids: the SOP text stays in digital-playbook.ts, so the
// My Work client imports this small map and never the SOP content. S1 and S2 have no sample SOP and get no link.
import { PILOT_STEP_CODES, pilotSourceKind, type PilotStepCode } from '@/domain/agent/pilot-raci'

export const PILOT_STEP_SOP_IDS: Readonly<Partial<Record<PilotStepCode, string>>> = Object.freeze({
  S3: 'SOP-WEIGHING-RECEIPT',
  S4: 'SOP-WEIGHING-RECEIPT',
  S5: 'SOP-WEIGHING-RECEIPT',
  S6: 'SOP-SETTLEMENT-CLOSE-K3',
  S7: 'SOP-SETTLEMENT-CLOSE-K3',
  S8: 'SOP-SETTLEMENT-CLOSE-K3',
  S9: 'SOP-BANK-MONEY-STEPUP',
  S10: 'SOP-BANK-MONEY-STEPUP',
})

/** Whether a sample SOP is one that a pilot step links to; the sample SOP page serves only these. */
export const isLinkedSampleSopId = (sopId: string): boolean => (Object.values(PILOT_STEP_SOP_IDS) as string[]).includes(sopId)

/** The sample SOP id of a task's source kind (`pilot.S3` and so on), or null when the source is not a mapped pilot step. */
export function sopIdForPilotSource(sourceKind: string): string | null {
  const step = PILOT_STEP_CODES.find((code) => pilotSourceKind(code) === sourceKind)
  return step ? (PILOT_STEP_SOP_IDS[step] ?? null) : null
}
