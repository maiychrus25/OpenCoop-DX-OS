// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { notFound } from 'next/navigation'
import { Metadata } from 'next'
import { prisma } from '@/infrastructure/db/prisma.client'
import { careEntryLink } from '@/application/care/entry-link'
import { StorefrontView, type StorefrontData } from './_components/StorefrontView'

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
      name: true,
      address: true,
      created_at: true,
      total_area_ha: true,
      contact_phone: true,
      contact_email: true,
      lots: {
        where: { status: 'QR_EXPORTED' }, // same rule as /q/<lot_code>: only a lot with an exported QR is public
        select: { id: true, lot_code: true, commodity: true, estimated_weight_kg: true },
        orderBy: { created_at: 'desc' },
        take: 20, // Add limit for performance
      },
      _count: { select: { households: true } },
    },
  })

  if (!row) {
    notFound()
  }

  // Picked field by field, so the view gets exactly the StorefrontData shape.
  const htx: StorefrontData = {
    name: row.name,
    address: row.address,
    created_at: row.created_at,
    total_area_ha: row.total_area_ha,
    contact_phone: row.contact_phone,
    contact_email: row.contact_email,
    lots: row.lots.map(({ id, lot_code, commodity, estimated_weight_kg }) => ({ id, lot_code, commodity, estimated_weight_kg })),
    _count: { households: row._count.households },
  }
  return <StorefrontView htx={htx} careLink={await careEntryLink(params.htx_code)} />
}
