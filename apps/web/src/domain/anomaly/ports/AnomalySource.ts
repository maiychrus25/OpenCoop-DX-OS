// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { Counts, DayWindow, DriverInput } from '../drilldown'

export type SignalCounts = {
  current: Counts
  baseline: Counts
  /** Per dimension: at most 20 values, largest first, the rest summed as `value: null`. */
  drivers: DriverInput[]
  /** Ids of the records of the window behind the numerator, newest first, at most 50. Ids only. */
  evidenceIds: string[]
}

/** Counts of one cooperative's own records for two equal windows of Vietnam calendar days; every method is one HTX only and counts in the database. */
export interface AnomalySource {
  /** Voided tickets over all tickets weighed in the windows. */
  voidRate(htxProfileId: string, current: DayWindow, baseline: DayWindow): Promise<SignalCounts>
  /** Out-of-band batches over finished batches processed in the windows. */
  outOfBandRate(htxProfileId: string, current: DayWindow, baseline: DayWindow): Promise<SignalCounts>
}
