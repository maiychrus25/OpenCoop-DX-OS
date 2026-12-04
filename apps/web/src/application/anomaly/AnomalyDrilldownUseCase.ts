// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { buildHypothesis, precedingWindow, type AnomalySignal, type DayWindow, type Hypothesis } from '@/domain/anomaly/drilldown'
import type { AnomalySource } from '@/domain/anomaly/ports/AnomalySource'
import { isTeaOrUnknown } from '@/domain/packs/tea-scope'

const EVIDENCE_TABLE: Record<AnomalySignal, string> = {
  'ticket.void_rate': 'app_tea.fresh_leaf_tickets',
  'batch.out_of_band_rate': 'app_tea.processing_batches',
}

export type DrilldownResult = Hypothesis | { state: 'not_applicable'; kpi_id: AnomalySignal }

/** Read only: counts the cooperative's own records for the window and the one before it, and builds the hypothesis. It writes and logs nothing. */
export class AnomalyDrilldownUseCase {
  constructor(private readonly source: AnomalySource) {}

  async execute(
    caller: { htxProfileId: string; packs?: readonly string[] | null },
    signal: AnomalySignal,
    window: DayWindow,
    dataStatus: 'real' | 'synthetic',
  ): Promise<DrilldownResult> {
    // The signals read tea records: a cooperative known to have no tea pack gets no query.
    if (!isTeaOrUnknown(caller.packs)) return { state: 'not_applicable', kpi_id: signal }
    const read = signal === 'ticket.void_rate' ? this.source.voidRate.bind(this.source) : this.source.outOfBandRate.bind(this.source)
    const counts = await read(caller.htxProfileId, window, precedingWindow(window))
    return buildHypothesis({
      signal, htxProfileId: caller.htxProfileId, window, dataStatus,
      current: counts.current, baseline: counts.baseline, drivers: counts.drivers,
      evidence: { table: EVIDENCE_TABLE[signal], ids: counts.evidenceIds },
    })
  }
}
