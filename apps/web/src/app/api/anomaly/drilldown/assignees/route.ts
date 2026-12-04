// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireRole } from '@/lib/api/route-helpers'
import { NotFoundError, ValidationError } from '@/domain/errors'
import { isAnomalyDrilldownEnabled } from '@/lib/flags/anomaly-drilldown'
import { ANOMALY_SIGNALS, isAnomalySignal, ownerRoleOf } from '@/domain/anomaly/drilldown'
import { StaffAssigneeDirectory } from '@/application/agent/staff/StaffAssigneeDirectory'
import { PrismaStaffSyncRepository } from '@/infrastructure/db/agent/PrismaStaffSyncRepository'
import { KeycloakAdminAdapter } from '@/infrastructure/db/auth/keycloak-admin.adapter'

export const dynamic = 'force-dynamic'

/**
 * The people a verification task of this signal may go to (DXOS_ANOMALY_DRILLDOWN): the active members of the session's cooperative who hold
 * the owner role of the signal's verification action. A convenience list for the screen: `POST /api/anomaly/drilldown/actions` stays the check
 * that counts. Manager only, checked before the query is read. A directory that cannot be asked is 503, never an empty list.
 */
async function assignees(request: Request) {
  // The flag is checked before the session, so with it off the route is the same 404 for everyone.
  if (!isAnomalyDrilldownEnabled()) throw new NotFoundError()
  const tenant = await requireTenant()
  requireRole(tenant, 'manager')
  const params = new URL(request.url).searchParams
  const keys = Array.from(params.keys())
  if (keys.length !== 1 || keys[0] !== 'signal') throw new ValidationError('Chỉ nhận đúng một tham số: signal.')
  const signal = params.get('signal')
  if (!isAnomalySignal(signal)) throw new ValidationError(`Cần nêu tín hiệu (signal): ${ANOMALY_SIGNALS.join(' hoặc ')}.`)
  const ownerRole = ownerRoleOf(signal)
  const people = await new StaffAssigneeDirectory(new KeycloakAdminAdapter(), new PrismaStaffSyncRepository()).usersStrictWithRoles(tenant.htxCode, [ownerRole])
  return NextResponse.json({ data: { owner_role: ownerRole, assignees: people.map((p) => ({ ref: p.ref, name: p.name })) } })
}

export const GET = withErrorHandler(assignees)
