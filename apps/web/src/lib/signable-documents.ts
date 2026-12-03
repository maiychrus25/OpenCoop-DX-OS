// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { canSignDocument, documentLabelKey, type DocumentAudience } from '@/domain/document/document-classification'
import { effectiveFlatLevel } from '@/domain/document/effective-level'
import { loadAdoptedLevels } from '@/infrastructure/db/document/PrismaDocumentLifecycleRepository'
import { loadDocumentLabels } from '@/infrastructure/db/document/PrismaDocumentLabelRepository'
import { isDocumentClassificationEnabled } from '@/lib/document-classification'
import { isDocLifecycleEnabled } from '@/lib/flags/doc-lifecycle'

/** The keys of `keys` that may be signed for `audience`. Classification off: all of them, and the database is not read. */
export async function signableDocumentKeys(htxCode: string, keys: string[], audience: DocumentAudience): Promise<ReadonlySet<string>> {
  if (!isDocumentClassificationEnabled() || keys.length === 0) return new Set(keys)
  const sources = keys.map(documentLabelKey)
  const labels = await loadDocumentLabels(htxCode, sources)
  // Lifecycle on: a file that a managed document adopted is as strict as the stricter of its own label and that document's classification.
  const adopted = isDocLifecycleEnabled() ? await loadAdoptedLevels(htxCode, sources) : new Map<string, never>()
  return new Set(keys.filter((key) => {
    const source = documentLabelKey(key)
    return canSignDocument(effectiveFlatLevel(source, labels.get(source), adopted.get(source)), audience)
  }))
}
