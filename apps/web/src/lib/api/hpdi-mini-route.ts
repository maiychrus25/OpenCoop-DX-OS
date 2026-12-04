// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { z } from 'zod'
import { NotFoundError } from '@/domain/errors'
import type { HpdiMiniRole } from '@/domain/hpdi/hpdi-mini-assessment'
import { isHpdiAssessmentEnabled } from '@/lib/flags/hpdi-assessment'
import type { Tenant } from '@/lib/api/tenant'
import { HpdiMiniAssessmentUseCase, type HpdiMiniCaller } from '@/application/hpdi/HpdiMiniAssessmentUseCase'
import { PrismaHpdiMiniAssessmentRepository } from '@/infrastructure/db/hpdi/PrismaHpdiMiniAssessmentRepository'

const score = z.union([z.literal(0), z.literal(10), z.literal(20), z.literal(30)])
export const answersSchema = z.object({ P: score, D: score, I: score }).strict()
export const submitSchema = z.object({ P: score, D: score, I: score, rowVersion: z.number().int().min(1) }).strict()
export const emptyBodySchema = z.object({}).strict()

/** With the switch off the route is the same 404 for everyone: call this before the session. */
export function assertHpdiAssessmentEnabled(): void {
  if (!isHpdiAssessmentEnabled()) throw new NotFoundError()
}

/** The caller and the use case for one request; the cooperative comes from the session tenant, never from the body. */
export function hpdiMiniContext(tenant: Tenant): { who: HpdiMiniCaller; useCase: HpdiMiniAssessmentUseCase } {
  return {
    who: { htxProfileId: tenant.htxProfileId, userId: tenant.userId, role: tenant.role as HpdiMiniRole },
    useCase: new HpdiMiniAssessmentUseCase(new PrismaHpdiMiniAssessmentRepository()),
  }
}
