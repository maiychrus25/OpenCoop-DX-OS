// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { HpdiMiniRole } from '@/domain/hpdi/hpdi-mini-assessment'
import type { HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import { HpdiMiniAssessmentUseCase } from '@/application/hpdi/HpdiMiniAssessmentUseCase'
import { PrismaHpdiMiniAssessmentRepository } from '@/infrastructure/db/hpdi/PrismaHpdiMiniAssessmentRepository'
import { logger } from '@/lib/logger'

/** The HPDI-Mini card's data step; reads only the two assessment tables. A failure comes back null (never "not assessed yet"), so the page still shows. */
export async function loadHpdiMiniCard(htxProfileId: string, userId: string, role: HpdiMiniRole, now: Date): Promise<HpdiMiniStateView | null> {
  try {
    return await new HpdiMiniAssessmentUseCase(new PrismaHpdiMiniAssessmentRepository(), () => now).getState({ htxProfileId, userId, role })
  } catch (error) {
    logger.error('HPDI-Mini card failed to load', { error })
    return null
  }
}
