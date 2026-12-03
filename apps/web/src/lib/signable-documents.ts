// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { canSignDocument, documentLabelKey, type DocumentAudience } from '@/domain/document/document-classification'
import { effectiveFlatLevel } from '@/domain/document/effective-level'
import type { LotTraceData } from '@/domain/entities/lot-trace-data'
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

/**
 * The trace with `certificates[]` and `certificate_keys` reduced to the files `audience` may be signed, so no name and no dead link of a
 * file it may not read leaves with it. Both switches off: the same object, and nothing is read. A missing `certificate_keys` is an empty list.
 */
export async function signableTrace(trace: LotTraceData, htxCode: string | undefined, audience: DocumentAudience): Promise<LotTraceData> {
  if (!isDocumentClassificationEnabled() && !isDocLifecycleEnabled()) return trace
  // Nothing is adopted without a cooperative, so with classification off there is nothing to judge.
  if (!htxCode && !isDocumentClassificationEnabled()) return trace
  const keys = trace.certificate_keys ?? []
  const allKeys = [...(trace.certificates ?? []).map((c) => c.file_key), ...keys]
  // No cooperative code, no label to trust: nothing is kept.
  const signable = htxCode ? await signableDocumentKeys(htxCode, allKeys, audience) : new Set<string>()
  const removed = (trace.certificates ?? []).filter((c) => !signable.has(c.file_key))
  const removedFiles = new Set(removed.map((c) => c.file_key))
  // Counted once per file: a removed certificates[] entry counts one, and its own key counts nothing more; a removed key with no
  // removed entry behind it counts one (each distinct key once).
  const keysOnly = new Set(keys.filter((key) => !signable.has(key) && !removedFiles.has(key)))
  const withheld = removed.length + keysOnly.size
  return {
    ...trace,
    ...(trace.certificates ? { certificates: trace.certificates.filter((c) => signable.has(c.file_key)) } : {}),
    certificate_keys: keys.filter((key) => signable.has(key)),
    // Only a number: no name and no key. It lets an auditor see that a validly signed trace holds fewer certificates than the lot has.
    ...(withheld > 0 ? { certificates_withheld: withheld } : {}),
  }
}
