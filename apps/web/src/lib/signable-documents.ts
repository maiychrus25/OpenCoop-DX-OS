// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { canSignDocument, documentLabelKey, levelOf, type DocumentAudience } from '@/domain/document/document-classification'
import type { LotTraceData } from '@/domain/entities/lot-trace-data'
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

/**
 * The trace with `certificates[]` and `certificate_keys` reduced to the files `audience` may be signed, so no name and no dead link of a
 * file it may not read leaves with it. Flag off: the same object, and nothing is read. A missing `certificate_keys` is an empty list.
 */
export async function signableTrace(trace: LotTraceData, htxCode: string | undefined, audience: DocumentAudience): Promise<LotTraceData> {
  if (!isDocumentClassificationEnabled()) return trace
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
