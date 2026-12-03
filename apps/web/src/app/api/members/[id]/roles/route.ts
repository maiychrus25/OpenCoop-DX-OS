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
import { telegramRepository } from '@/application/telegram/telegram-services'
import { zaloInboundRepository } from '@/application/zalo/zalo-services'
import { logger } from '@/lib/logger'
import { isHumanRole, OTP_ROLES, type HumanRole } from '@/lib/auth/roles'

// The only roles a manager can give or take. manager and platform_admin are never touched here.
const EDITABLE = ['farmer', 'officer', 'accountant'] as const
const STAFF = ['officer', 'accountant', 'manager']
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

  // A role is only read from a token (web, mobile) or from live Keycloak roles (Telegram, Zalo), and a token refresh does not repeat the login.
  // So a raise to a staff role: makes a farmer-only account replace the PIN (UPDATE_PASSWORD, set first), ends the open sessions straight after the role
  // changes (the next login applies the new role's OTP), and cuts the Telegram and Zalo links (relinking needs a fresh web login). If any step fails,
  // everything is put back, so a failed raise leaves the account as it was.
  const hadStaffRole = target.roles.some((role) => STAFF.includes(role))
  const fromFarmerOnly = !hadStaffRole && add.some((role) => STAFF.includes(role))
  const newOtpRole = add.includes('accountant') && !target.roles.some((role) => OTP_ROLES.includes(role))
  if (!fromFarmerOnly && !newOtpRole) {
    await adapter.setRealmRoles(target.id, add, remove)
  } else {
    let passwordUpdateAdded = false
    let rolesChanged = false
    try {
      if (fromFarmerOnly) passwordUpdateAdded = await adapter.requirePasswordUpdate(target.id)
      rolesChanged = true
      await adapter.setRealmRoles(target.id, add, remove)
      await adapter.endSessions(target.id)
      // The repositories only mark the link as unlinked. The link services' unlink would also erase the member's raw chat messages, which a raise must never do.
      await telegramRepository().unlinkUser({ userId: target.id })
      await zaloInboundRepository().unlinkUser(target.id, new Date())
    } catch (error) {
      logger.error('Role raise failed, putting the account back', { userId: target.id })
      const undo = async (step: string, run: () => Promise<unknown>) => {
        try { await run(); return true } catch { logger.error(`Role raise rollback failed: ${step}`, { userId: target.id }); return false }
      }
      const rolesRestored = !rolesChanged || (await undo('roles', () => adapter.setRealmRoles(target.id, remove, add)))
      // The forced password change stays while the roles could not be put back: the account must not keep the new role with its old PIN.
      if (rolesRestored && passwordUpdateAdded) await undo('password update', () => adapter.dropPasswordUpdate(target.id))
      if (!rolesRestored) {
        // The account may keep the new role: close what can still be closed (open sessions, chat links), best effort, each step logged on its own.
        await undo('end sessions', () => adapter.endSessions(target.id))
        await undo('telegram link', () => telegramRepository().unlinkUser({ userId: target.id }))
        await undo('zalo link', () => zaloInboundRepository().unlinkUser(target.id, new Date()))
        throw new DomainError('Không đổi được vai và cũng không hoàn tác được. Hãy kiểm tra lại tài khoản này.')
      }
      throw new DomainError('Không đổi được vai lúc này, vai cũ được giữ nguyên. Vui lòng thử lại.')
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
