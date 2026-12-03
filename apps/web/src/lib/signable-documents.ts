// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { canSignDocument, documentLabelKey, levelOf, type DocumentAudience } from '@/domain/document/document-classification'
import { loadDocumentLabels } from '@/infrastructure/db/document/PrismaDocumentLabelRepository'
import { isDocumentClassificationEnabled } from '@/lib/document-classification'

/** The keys of `keys` that may be signed for `audience`. Flag off: all of them, and the database is not read. */
export async function signableDocumentKeys(htxCode: string, keys: string[], audience: DocumentAudience): Promise<ReadonlySet<string>> {
  if (!isDocumentClassificationEnabled() || keys.length === 0) return new Set(keys)
  const labels = await loadDocumentLabels(htxCode, keys.map(documentLabelKey))
  return new Set(keys.filter((key) => {
    const source = documentLabelKey(key)
    return canSignDocument(levelOf(source, labels.get(source)), audience)
  }))
}
