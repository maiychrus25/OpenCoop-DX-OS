// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { careEntryLink } from '@/application/care/entry-link'
import { appTenant } from '@/application/apps/forward-to-app'
import { prisma } from '@/infrastructure/db/prisma.client'
import { PrismaInstalledAppRepository } from '@/infrastructure/db/repositories/prisma-installed-app-repository'
import { logger } from '@/lib/logger'
import { StorefrontView, type StorefrontData } from './_components/StorefrontView'

export const dynamic = 'force-dynamic'

const publicApps = [
  { id: 'tea-shop', label: 'Gian hàng' },
  { id: 'tea-tour', label: 'Đặt tour' },
]
const publicLotFields = { lot_code: true, commodity: true, estimated_weight_kg: true } as const

interface StorefrontPageProps {
  params: {
    htx_code: string
  }
}

export async function generateMetadata({ params }: StorefrontPageProps): Promise<Metadata> {
  const htx = await prisma.htxProfile.findUnique({
    where: { htx_code: params.htx_code },
    select: { name: true }
  })

  if (!htx) {
    return { title: 'Không tìm thấy HTX' }
  }

  return {
    title: `Hồ sơ năng lực HTX — ${htx.name}`,
    description: `Hồ sơ năng lực công khai của Hợp tác xã ${htx.name}`
  }
}

export default async function StorefrontPage({ params }: StorefrontPageProps) {
  // Explicit field lists: this page is anonymous and its props go into the HTML, so a new column must never reach it by default.
  const row = await prisma.htxProfile.findUnique({
    where: { htx_code: params.htx_code },
    select: {
      htx_code: true,
      name: true,
      address: true,
      created_at: true,
      total_area_ha: true,
      contact_phone: true,
      contact_email: true,
      lots: {
        where: { status: 'QR_EXPORTED' }, // same rule as /q/<lot_code>: only a lot with an exported QR is public
        orderBy: { created_at: 'desc' },
        take: 20,
        select: { id: true, ...publicLotFields },
      },
      _count: { select: { households: true } },
    },
  })

  if (!row) {
    notFound()
  }

  // Picked field by field, so the view gets exactly the StorefrontData shape.
  const htx: StorefrontData = {
    htx_code: row.htx_code,
    name: row.name,
    address: row.address,
    created_at: row.created_at,
    total_area_ha: row.total_area_ha,
    contact_phone: row.contact_phone,
    contact_email: row.contact_email,
    lots: row.lots.map(({ id, lot_code, commodity, estimated_weight_kg }) => ({ id, lot_code, commodity, estimated_weight_kg })),
    _count: { households: row._count.households },
  }
  const [installedApps, careLink] = await Promise.all([
    new PrismaInstalledAppRepository().list(row.htx_code).catch((cause) => {
      logger.error('Public storefront mini-app lookup failed', { htx_code: row.htx_code, cause })
      return []
    }),
    careEntryLink(row.htx_code),
  ])
  const appLinks = publicApps.flatMap(({ id, label }) => {
    const app = installedApps.find((item) => item.id === id)
    if (!app) return []
    const path = ['public', row.htx_code]
    const tenant = appTenant(app, path)
    if (tenant.kind !== 'public' || tenant.htxCode !== row.htx_code) return []
    return [{ label, href: `/apps/${id}/${path.map(encodeURIComponent).join('/')}` }]
  })

  return <StorefrontView htx={htx} exportedLots={htx.lots} appLinks={appLinks} careLink={careLink} />
}
