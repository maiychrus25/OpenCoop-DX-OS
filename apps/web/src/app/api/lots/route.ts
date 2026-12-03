// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { NextResponse } from 'next/server'
import { requireTenant } from '@/lib/api/tenant'
import { TenantGuard } from '@/lib/api/tenant-guard'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { lotCreateSchema, lotListQuerySchema } from '@/lib/validations/lot.schema'
import { PrismaLotRepository } from '@/infrastructure/db/lot/PrismaLotRepository'
import { CoreGatewayClient } from '@/infrastructure/core/core-gateway.client'
import { GatewayLotReader } from '@/infrastructure/core/gateway-lot-reader'
import { ListLotsUseCase } from '@/application/lot/ListLotsUseCase'
import { CreateLotUseCase } from '@/application/lot/CreateLotUseCase'
import { PrismaParcelRepository } from '@/infrastructure/db/farm/PrismaParcelRepository'
import { PrismaJournalRepository } from '@/infrastructure/db/journal/PrismaJournalRepository'
import { PrismaCertificateRepository } from '@/infrastructure/db/certificate/PrismaCertificateRepository'
import { assertAttachableCertificateKeys } from '@/domain/document/document-namespace'
import { labsOnly } from '@/lib/labs'

// GET stays open; POST renders on every request because it answers from DXOS_LABS.
export const dynamic = 'force-dynamic'

async function getLots(request: Request) {
  const { role } = await requireTenant()
  if (role !== 'officer' && role !== 'manager') {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Forbidden' } }, { status: 403 })
  }

  const url = new URL(request.url)
  const { status } = lotListQuerySchema.parse({ status: url.searchParams.get('status') || undefined })
  const visibility = url.searchParams.get('visibility') ?? undefined
  const statuses = visibility === 'published' ? ['READY', 'QR_EXPORTED'] : undefined

  const useCase = new ListLotsUseCase(new GatewayLotReader(new CoreGatewayClient(role)))
  const data = await useCase.execute({ status, statuses })
  return NextResponse.json({ data })
}

async function postLot(request: Request) {
  const tenant = await requireTenant()
  const { role, htxProfileId, userId } = tenant
  if (role !== 'officer') {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Only officer can create lots' } }, { status: 403 })
  }

  const body = await request.json().catch(() => ({}))
  const parse = lotCreateSchema.safeParse(body)
  if (!parse.success) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: parse.error.message } }, { status: 400 })
  }

  await assertAttachableCertificateKeys(parse.data.certificate_keys, tenant, new PrismaCertificateRepository())

  const guard = new TenantGuard(tenant)
  for (const parcelId of parse.data.parcel_ids) await guard.parcel(parcelId)

  const lotRepo = new PrismaLotRepository()
  const parcelRepo = new PrismaParcelRepository()
  const journalRepo = new PrismaJournalRepository()
  
  const useCase = new CreateLotUseCase(lotRepo, parcelRepo, journalRepo)
  const data = await useCase.execute({
    commodity: parse.data.crop,
    harvest_date: new Date(parse.data.harvest_date),
    estimated_weight_kg: parse.data.estimated_weight_kg,
    parcel_ids: parse.data.parcel_ids,
    packaging_type: parse.data.packaging_type,
    destination: parse.data.destination,
    buyer_name: parse.data.buyer_name,
    certificate_keys: parse.data.certificate_keys,
    htx_profile_id: htxProfileId,
    created_by_id: userId,
  })
  return NextResponse.json({ data }, { status: 201 })
}

export const GET = withErrorHandler(getLots)
// Lots from parcels are frozen (phase 2): lots are closed from dry tea stock, see POST /api/lots/from-batches.
export const POST = withErrorHandler(labsOnly(postLot))
