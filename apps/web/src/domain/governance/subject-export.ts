// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  buildTenantExportBundle,
  canRoleExportRecord,
  datasetLevel,
  verifyTenantExportBundle,
  type ExportCallerRole,
  type NormalizedDocumentSensitivity,
  type TenantExportBundle,
  type TenantExportRecord,
} from '@/domain/export/tenant-export-bundle'

/**
 * Whether confidential data may be released to the person it is about. Releasing it is a Product Owner decision that has not been
 * made, so this stays false: every confidential dataset is withheld and the export carries counts only. Nothing may pass true.
 * A condition of any future decision to release: WP22-03 puts a FULL bank account at SECRET (RESTRICTED here), and with this flag true the
 * module stops masking. So the loader leaves the account number out of the record (PrismaSubjectExportSource), and a release must first
 * decide, per field, what a household may see of its own bank details.
 */
export const RELEASE_RESTRICTED_TO_SUBJECT = false

/** The most rows one dataset of one export may hold; above it the export is refused, never cut. */
export const SUBJECT_EXPORT_ROW_CAP = 5000

export interface SubjectExportDatasetCount {
  dataset: string
  level: NormalizedDocumentSensitivity
  exported: number
  withheld: number
}

export interface SubjectExportPlan extends TenantExportBundle {
  /** The records the module left out, by dataset: counts only, never a value. */
  withheld: { dataset: string; level: NormalizedDocumentSensitivity; count: number }[]
  datasets: SubjectExportDatasetCount[]
}

/**
 * One export path for a verified request. The level of every record comes from the classification table, never from the loader; the
 * module decides what leaves (`buildTenantExportBundle`) and the answer is checked before it is returned. A failed check is a plain
 * error (a 500), not a domain error, so nothing of the bundle can reach the caller.
 */
export function planSubjectExport(input: {
  requestId: string
  htxId: string
  exportedAt: Date
  role: ExportCallerRole
  records: readonly TenantExportRecord[]
}): SubjectExportPlan {
  const records = input.records.map((record) => ({ ...record, sensitivity: datasetLevel(record.dataset) }))
  let bundle: TenantExportBundle
  try {
    bundle = buildTenantExportBundle({
      exportId: input.requestId,
      htxProfileId: input.htxId,
      exportedAt: input.exportedAt.toISOString(),
      exportedByRole: input.role,
      dataStatus: 'real',
      records,
      includeRestrictedWithApproval: RELEASE_RESTRICTED_TO_SUBJECT,
    })
    verifyTenantExportBundle(bundle, input.htxId)
  } catch {
    throw new Error('subject export failed its own check')
  }
  const byDataset = new Map<string, SubjectExportDatasetCount>()
  for (const record of records) {
    const level = datasetLevel(record.dataset)
    const entry = byDataset.get(record.dataset) ?? { dataset: record.dataset, level, exported: 0, withheld: 0 }
    if (canRoleExportRecord(input.role, level, RELEASE_RESTRICTED_TO_SUBJECT)) entry.exported += 1
    else entry.withheld += 1
    byDataset.set(record.dataset, entry)
  }
  const datasets = Array.from(byDataset.values()).sort((a, b) => a.dataset.localeCompare(b.dataset))
  // `withheld` is counted here, apart from the module's own `excludedCount`: the two must agree or nothing is returned.
  if (datasets.reduce((sum, d) => sum + d.withheld, 0) !== bundle.manifest.excludedCount) throw new Error('subject export failed its own check')
  return {
    ...bundle,
    withheld: datasets.filter((d) => d.withheld > 0).map((d) => ({ dataset: d.dataset, level: d.level, count: d.withheld })),
    datasets,
  }
}
