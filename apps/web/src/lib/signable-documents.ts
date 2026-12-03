// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { canSignDocument, documentLabelKey, type DocumentAudience } from '@/domain/document/document-classification'
import { effectiveFlatLevel } from '@/domain/document/effective-level'
import { loadAdoptedLevels } from '@/infrastructure/db/document/PrismaDocumentLifecycleRepository'
import { loadDocumentLabels } from '@/infrastructure/db/document/PrismaDocumentLabelRepository'
import { isDocumentClassificationEnabled } from '@/lib/document-classification'
import { isDocLifecycleEnabled } from '@/lib/flags/doc-lifecycle'

/**
 * The keys of `keys` that may be signed for `audience`. Both switches off: all of them, and the database is not read. Classification
 * off and lifecycle on: only a key that a managed document adopted is judged (by the stricter rule); the others stay signable.
 */
export async function signableDocumentKeys(htxCode: string, keys: string[], audience: DocumentAudience): Promise<ReadonlySet<string>> {
  const classified = isDocumentClassificationEnabled()
  const lifecycle = isDocLifecycleEnabled()
  if ((!classified && !lifecycle) || keys.length === 0) return new Set(keys)
  const sources = keys.map(documentLabelKey)
  const labels = classified ? await loadDocumentLabels(htxCode, sources) : new Map<string, never>()
  // Lifecycle on: a file that a managed document adopted is as strict as the stricter of its own label and that document's classification.
  const adopted = lifecycle ? await loadAdoptedLevels(htxCode, sources) : new Map<string, never>()
  return new Set(keys.filter((key) => {
    const source = documentLabelKey(key)
    const adoptedLevel = adopted.get(source)
    // Classification off: no label is read, so the flat side says nothing and an adopted key takes the document's level alone.
    if (!classified) return adoptedLevel === undefined || canSignDocument(adoptedLevel, audience)
    return canSignDocument(effectiveFlatLevel(source, labels.get(source), adoptedLevel), audience)
  }))
}
