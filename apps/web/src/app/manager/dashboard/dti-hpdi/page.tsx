// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { notFound, redirect } from 'next/navigation'
import { auth } from '@/auth'
import { DtiHpdiVitalityStudio } from '@/components/features/dti-showcase/DtiHpdiVitalityStudio'
import { NotFoundError } from '@/domain/errors'
import { PrismaHtxProfileRepository } from '@/infrastructure/db/farm/PrismaHtxProfileRepository'
import { requireTenant } from '@/lib/api/tenant'
import { isShowcaseModeEnabled } from '@/lib/flags/showcase-mode'

export const dynamic = 'force-dynamic'

export default async function DtiHpdiShowcasePage() {
  if (!isShowcaseModeEnabled()) {
    notFound()
  }

  const session = await auth()
  if (!session || session.user?.role !== 'manager') {
    redirect('/login')
  }

  const { htxCode } = await requireTenant()
  let cooperativeName = `HTX ${htxCode}`

  try {
    const profile = await new PrismaHtxProfileRepository().findByCode(htxCode)
    if (profile?.name) {
      cooperativeName = profile.name
    }
  } catch (error) {
    if (!(error instanceof NotFoundError)) {
      throw error
    }
  }

  return <DtiHpdiVitalityStudio cooperativeName={cooperativeName} htxCode={htxCode} />
}
