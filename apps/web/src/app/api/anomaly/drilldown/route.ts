// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireRole } from '@/lib/api/route-helpers'
import { NotFoundError, ValidationError } from '@/domain/errors'
import { isAnomalyDrilldownEnabled } from '@/lib/flags/anomaly-drilldown'
import { isDemoInstallation } from '@/lib/flags/two-person-money'
import { ANOMALY_SIGNALS, SIGNAL_ROLES, isAnomalySignal, validateWindow } from '@/domain/anomaly/drilldown'
import { vnDayOf } from '@/domain/shared/local-day'
import { AnomalyDrilldownUseCase } from '@/application/anomaly/AnomalyDrilldownUseCase'
import { PrismaAnomalySource } from '@/infrastructure/db/anomaly/PrismaAnomalySource'
import { PostgresVerifyTaskRepository } from '@/infrastructure/db/anomaly/PostgresVerifyTaskRepository'
import { hypothesisIdOf, isProposalWaiting } from '@/domain/anomaly/verify-task'

export const dynamic = 'force-dynamic'

const QUERY_KEYS = ['signal', 'from', 'to']

/**
 * Read only (DXOS_ANOMALY_DRILLDOWN): the figure of one pilot signal over a window of Vietnam days, the same figure for the window
 * before it, and a breakdown, for the signed-in user's cooperative. It never says a figure is abnormal and never names a cause.
 * Void rate: manager and accountant; out-of-band batches: manager and officer. The cooperative comes from the session, never from the query.
 * `data_status` is the server's: `synthetic` on a demo installation, otherwise `real`; below the minimum sample it is `insufficient_evidence`.
 * Window days are whole Vietnam days: `to` is before today.
 */
async function drilldown(request: Request) {
  // The flag is checked before the session, so with it off the route is the same 404 for everyone.
  if (!isAnomalyDrilldownEnabled()) throw new NotFoundError()
  const tenant = await requireTenant()
  // A role that reads neither signal is refused before the query is looked at.
  requireRole(tenant, 'manager', 'accountant', 'officer')
  const params = new URL(request.url).searchParams
  for (const key of Array.from(params.keys())) if (!QUERY_KEYS.includes(key)) throw new ValidationError(`Tham số không hợp lệ: ${key}.`)
  const signal = params.get('signal')
  if (!isAnomalySignal(signal)) throw new ValidationError(`Cần nêu tín hiệu (signal): ${ANOMALY_SIGNALS.join(' hoặc ')}.`)
  requireRole(tenant, ...SIGNAL_ROLES[signal])
  const window = validateWindow(params.get('from'), params.get('to'), vnDayOf(new Date()))
  const result = await new AnomalyDrilldownUseCase(new PrismaAnomalySource()).execute({ htxProfileId: tenant.htxProfileId, packs: tenant.enabledPacks }, signal, window, isDemoInstallation() ? 'synthetic' : 'real')
  // The verification task of this hypothesis, if a manager opened one (one extra query, bound to the cooperative); only a hypothesis with enough evidence can have one.
  if (!('hypothesis_id' in result)) return NextResponse.json({ data: result })
  const row = result.state === 'ok' ? await new PostgresVerifyTaskRepository().find(tenant.htxCode, hypothesisIdOf(signal, window)) : null
  // An overdue `proposed` row with no task is not waiting any more, so it is no action.
  const action = row && (row.task || isProposalWaiting(row, new Date())) && {
    proposal_status: row.proposalStatus,
    task: row.task && {
      id: row.task.id,
      status: row.task.status,
      href: `/${tenant.role}/tasks`,
      // The person's name goes to a manager only.
      ...(tenant.role === 'manager' && { assignee_name: row.task.assigneeName }),
    },
  }
  return NextResponse.json({ data: { ...result, action: action || null } })
}

export const GET = withErrorHandler(drilldown)
