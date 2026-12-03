// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { DomainError, ForbiddenError, NotFoundError } from '@/domain/errors'
import { KeycloakAdminAdapter } from '@/infrastructure/db/auth/keycloak-admin.adapter'
import { PrismaHouseholdRepository } from '@/infrastructure/db/farm/PrismaHouseholdRepository'
import { PrismaMembershipRepository } from '@/infrastructure/db/auth/PrismaMembershipRepository'
import { isHumanRole, type HumanRole } from '@/lib/auth/roles'

// The only roles a manager can give or take. manager and platform_admin are never touched here.
const EDITABLE = ['farmer', 'officer', 'accountant'] as const
const STAFF = ['officer', 'accountant', 'manager']
// The roles whose login asks for a one-time code (W3-24).
const MFA_ROLES = ['accountant', 'manager', 'platform_admin']
const bodySchema = z.object({ roles: z.array(z.enum(EDITABLE)) })

async function editRoles(request: Request, { params }: { params: { id: string } }) {
  const tenant = await requireTenant()
  if (tenant.role !== 'manager') throw new ForbiddenError('Chỉ Trưởng HTX mới được sửa vai')

  const { roles } = bodySchema.parse(await request.json().catch(() => ({})))
  const wanted = Array.from(new Set(roles))

  const adapter = new KeycloakAdminAdapter()
  const target = await adapter.getMember(params.id)
  // Another HTX looks the same as a missing user, so ids of other HTXs are not revealed.
  if (!target || target.htxCode !== tenant.htxCode) throw new NotFoundError('Không tìm thấy thành viên')

  const isManager = target.roles.includes('manager')
  if (isManager && target.id !== tenant.userId) throw new ForbiddenError('Không thể sửa vai của Trưởng HTX khác')
  // A manager keeps the manager role, so their secondary set may be empty; everyone else needs at least one role.
  if (!isManager && wanted.length === 0) throw new DomainError('Thành viên phải có ít nhất một vai')

  const held = EDITABLE.filter((role) => target.roles.includes(role))
  const add = wanted.filter((role) => !held.includes(role))
  const remove = held.filter((role) => !wanted.includes(role))
  await adapter.setRealmRoles(target.id, add, remove)

  // A role is only read from a token, and a token refresh does not repeat the login. So a raise must end the open sessions (the next login then applies
  // the new role's MFA at the browser flow) and, for a farmer-only account, replace the PIN with a password (the staff rule is checked by Keycloak's page only
  // as far as the realm policy goes; see the report of W3-26).
  const hadStaffRole = target.roles.some((role) => STAFF.includes(role))
  const fromFarmerOnly = !hadStaffRole && add.some((role) => STAFF.includes(role))
  const newMfaRole = add.includes('accountant') && !target.roles.some((role) => MFA_ROLES.includes(role))
  if (fromFarmerOnly || newMfaRole) {
    try {
      if (fromFarmerOnly) await adapter.requirePasswordUpdate(target.id)
      await adapter.endSessions(target.id)
    } catch (error) {
      // The role must not stay while the account still holds the old session or PIN: take it back, then report the failure.
      await adapter.setRealmRoles(target.id, [], add)
      throw error
    }
  }

  // Adding farmer creates or links the household as an invitation does. Removing farmer keeps the household and its history.
  if (add.includes('farmer')) {
    const households = new PrismaHouseholdRepository()
    if (!(await households.findByKeycloakUserId(target.id))) {
      const orphan = await households.findOrphanedByPhone(target.phone, tenant.htxProfileId)
      const household =
        orphan ??
        (await households.create({
          household_code: target.phone,
          owner_name: target.fullName,
          phone: target.phone,
          htx_profile_id: tenant.htxProfileId,
        }))
      await households.linkToKeycloak(household.id, target.id)
    }
  }

  const finalRoles = [...(isManager ? ['manager'] : []), ...wanted].filter(isHumanRole) as HumanRole[]
  await new PrismaMembershipRepository().sync(target.id, tenant.htxProfileId, finalRoles)
  return NextResponse.json({ data: { id: target.id, roles: finalRoles } })
}

export const PUT = withErrorHandler(editRoles)
