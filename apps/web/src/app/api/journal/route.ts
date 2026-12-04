// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { requireTenant } from '@/lib/api/tenant'
import { TenantGuard } from '@/lib/api/tenant-guard'
import { signableDocumentKeys } from '@/lib/signable-documents'
import { assertJournalPhotoKey, isJournalPhotoKey } from '@/domain/document/document-namespace'
import { journalCreateSchema, journalListQuerySchema } from '@/lib/validations/journal.schema'
import { PrismaJournalRepository } from '@/infrastructure/db/journal/PrismaJournalRepository'
import { CoreGatewayClient } from '@/infrastructure/core/core-gateway.client'
import { GatewayJournalReader } from '@/infrastructure/core/gateway-journal-reader'
import { ListJournalEntriesUseCase } from '@/application/journal/ListJournalEntriesUseCase'
import { CreateJournalEntryUseCase } from '@/application/journal/CreateJournalEntryUseCase'
import { PrismaPesticideRepository } from '@/infrastructure/db/pesticide/PrismaPesticideRepository'
import { PrismaParcelRepository } from '@/infrastructure/db/farm/PrismaParcelRepository'
import { GetFarmerHouseholdUseCase } from '@/application/farm/GetFarmerHouseholdUseCase'
import { PrismaHouseholdRepository } from '@/infrastructure/db/farm/PrismaHouseholdRepository'

async function getFarmerHouseholdId(userId?: string) {
  if (!userId) return undefined
  const useCase = new GetFarmerHouseholdUseCase(new PrismaHouseholdRepository())
  const household = await useCase.execute(userId)
  return household?.id
}

async function getJournalEntries(request: Request) {
  const session = await auth()
  if (!session?.user) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, { status: 401 })
  }

  const url = new URL(request.url)
  const parcelId = url.searchParams.get('parcel_id') ?? undefined
  const { status, page, limit } = journalListQuerySchema.parse({
    status: url.searchParams.get('status') || undefined,
    page: url.searchParams.get('page') || undefined,
    limit: url.searchParams.get('limit') || undefined,
  })

  // Lấy tạm role do NextAuth type chưa extend
  const role = (session.user as any).role
  // Farmer can only see their own household's entries
  // Officer/Manager can optionally filter by householdId query param
  let householdId: string | undefined
  if (role === 'farmer') {
    householdId = await getFarmerHouseholdId((session.user as any).id)
    // No household means no filter below, which would list every entry the role can read.
    if (!householdId) return NextResponse.json({ data: [], meta: { page, total: 0 } })
  } else {
    householdId = url.searchParams.get('householdId') ?? undefined
  }

  const useCase = new ListJournalEntriesUseCase(new GatewayJournalReader(new CoreGatewayClient(role)))
  const result = await useCase.execute({
    parcel_id: parcelId,
    status,
    page,
    limit,
    household_id: householdId,
  })

  // Attach presigned url for photos
  const { MinioDocumentAdapter } = await import('@/infrastructure/storage/minio-document.adapter')
  const storage = new MinioDocumentAdapter()
  const htxCode = session.user.htxCode
  // A photo the manager labelled SECRET is not signed for the other roles.
  const photoKeys = htxCode ? result.entries.flatMap(({ photo_minio_key: key }) => key && isJournalPhotoKey(key, htxCode) ? [key] : []) : []
  const signable = htxCode ? await signableDocumentKeys(htxCode, photoKeys, role === 'manager' ? 'manager' : 'member') : new Set<string>()
  for (const entry of result.entries) {
    if (entry.photo_minio_key) {
      // Older rows may hold a key posted by a client, so only a journal photo of the caller's HTX is signed.
      entry.photo_url = signable.has(entry.photo_minio_key)
        ? await storage.generateDownloadUrl(entry.photo_minio_key, false, 3600)
        : null
    }
  }

  return NextResponse.json({ data: result.entries, meta: { page, total: result.total } })
}

async function postJournalEntry(request: Request) {
  const session = await auth()
  if (!session?.user) {
    return NextResponse.json({ error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, { status: 401 })
  }
  // Lấy tạm role do NextAuth type chưa extend
  const role = (session.user as any).role
  if (role !== 'officer' && role !== 'farmer') {
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Only officer/farmer can create journal entries' } }, { status: 403 })
  }

  const body = await request.json().catch(() => ({}))
  const parse = journalCreateSchema.safeParse(body)
  if (!parse.success) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: parse.error.message } }, { status: 400 })
  }

  const tenant = await requireTenant()
  await new TenantGuard(tenant).parcel(parse.data.parcel_id)
  assertJournalPhotoKey(parse.data.photo_minio_key, tenant.htxCode)

  const repo = new PrismaJournalRepository()
  const parcelRepo = new PrismaParcelRepository()
  const useCase = new CreateJournalEntryUseCase(repo, parcelRepo, new PrismaPesticideRepository())
  const submittedById = (session.user as any).id ?? ''
  // A replay of an offline submission returns the first entry instead of making a second.
  const existing = await useCase.findExisting({ submitted_by_id: submittedById, client_id: parse.data.client_id })
  if (existing) return NextResponse.json({ data: existing }, { status: 200 })

  const data = await useCase.execute({
    parcel_id: parse.data.parcel_id,
    entry_date: new Date(parse.data.entry_date),
    activity_type: parse.data.activities[0]?.activity_type ?? 'OTHER',
    performed_by: (session.user as any).name ?? 'Unknown',
    submitted_by_id: submittedById,
    submitted_role: role.toUpperCase() as 'OFFICER' | 'FARMER',
    activities: parse.data.activities,
    observation: parse.data.observation,
    photo_url: parse.data.photo_url,
    photo_minio_key: parse.data.photo_minio_key,
    client_id: parse.data.client_id,
  }, role.toUpperCase(), role === 'farmer' ? await getFarmerHouseholdId((session.user as any).id) : undefined, tenant.htxProfileId)
  
  return NextResponse.json({ data }, { status: 201 })
}

export const GET = withErrorHandler(getJournalEntries)
export const POST = withErrorHandler(postJournalEntry)
