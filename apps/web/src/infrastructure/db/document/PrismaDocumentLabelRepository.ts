// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { randomUUID } from 'node:crypto'
import type { DocumentLevel } from '@/domain/document/document-classification'
import { prisma } from '@/infrastructure/db/prisma.client'

export async function loadDocumentLabels(htxCode: string, keys: string[]): Promise<ReadonlyMap<string, DocumentLevel>> {
  if (keys.length === 0) return new Map()
  const rows = await prisma.documentLabel.findMany({
    where: { htx_code: htxCode, object_key: { in: Array.from(new Set(keys)) } },
    select: { object_key: true, classification: true },
  })
  return new Map(rows.map(({ object_key, classification }) => [object_key, classification]))
}

/** The audit event carries levels and ids only: no object key and no file name, because audit events hold no names. */
export async function setDocumentLabel(htxCode: string, key: string, classification: DocumentLevel, userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // One writer at a time per file: the advisory lock also covers a file with no row yet, which FOR UPDATE cannot lock, so the
    // second of two first labels sees the first one's level as its previous level (null means the file had no label).
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`${htxCode}/${key}`}, 0))`
    const [before] = await tx.$queryRaw<{ level: DocumentLevel }[]>`
      SELECT classification::text AS level FROM core.document_labels WHERE htx_code = ${htxCode} AND object_key = ${key} FOR UPDATE
    `
    const [changed] = await tx.$queryRaw<{ id: string }[]>`
      INSERT INTO core.document_labels (id, htx_code, object_key, classification, labeled_by, updated_at)
      VALUES (${randomUUID()}, ${htxCode}, ${key}, ${classification}::core.document_classification, ${userId}, CURRENT_TIMESTAMP)
      ON CONFLICT (htx_code, object_key) DO UPDATE SET
        classification = EXCLUDED.classification, labeled_by = EXCLUDED.labeled_by, updated_at = CURRENT_TIMESTAMP
      WHERE document_labels.classification <> EXCLUDED.classification
      RETURNING id
    `
    if (!changed) return

    await tx.$executeRaw`SELECT set_config('dxos.actor', ${`user:${userId}`}, true)`
    await tx.$executeRaw`
      SELECT audit.record_event('web', 'document.classification.changed', ${changed.id},
        ${JSON.stringify({ htx_code: htxCode, classification, previous_classification: before?.level ?? null, label_id: changed.id })}::jsonb)
    `
  })
}
