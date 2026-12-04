// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { dxJourney } from '@/application/dx-journey/dx-journey-services'
import { GOAL_KEY_PATTERN } from '@/domain/agent/strategy'
import { JOURNEY_DECISIONS } from '@/domain/dx-journey/journey-rules'
import { jsonBody, requireRole } from '@/lib/api/route-helpers'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireDxJourney } from '@/lib/flags/dx-journey'

export const dynamic = 'force-dynamic'

const text = (max: number) => z.string().trim().min(1).max(max)
const userId = z.string().trim().min(1).max(100)
const status = z.enum(['real', 'synthetic', 'insufficient_evidence'])
const measure = z.number().finite().nullable()

// Every body is strict: a field of another stage, a cooperative, a second owner, goal or task (a list) is a 400, never read.
const bodySchema = z.discriminatedUnion('stage', [
  z.object({ stage: z.literal('assessment') }).strict(),
  z
    .object({
      stage: z.literal('pain'),
      painVi: text(300),
      metricNameVi: text(120),
      metricUnit: text(20),
      metricWindowDays: z.number().int().min(1).max(366),
      metricSourceVi: text(120),
      baselineValue: measure,
      dataStatus: status,
      stopCriteriaVi: text(300),
      sponsorUserId: userId,
    })
    .strict(),
  z
    .object({
      stage: z.literal('quick_win'),
      ownerUserId: userId,
      backupUserId: userId.nullable().default(null),
      goalKey: z.string().regex(GOAL_KEY_PATTERN),
      nextActionTaskId: z.string().uuid(),
    })
    .strict(),
  z.object({ stage: z.literal('review'), afterValue: measure, dataStatus: status, decision: z.enum(JOURNEY_DECISIONS), decisionNoteVi: text(300) }).strict(),
])

/** Manager only; the role is checked before the body is read. */
async function create(request: Request) {
  requireDxJourney()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  const body = bodySchema.parse(await jsonBody(request))
  const record = await dxJourney().record({ htxCode: tenant.htxCode, htxProfileId: tenant.htxProfileId, userId: tenant.userId }, body)
  return NextResponse.json({ data: record }, { status: 201 })
}

export const POST = withErrorHandler(create)
