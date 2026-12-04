// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ConflictError, UnprocessableError } from '@/domain/errors'
import type { TenantExportRecord } from '@/domain/export/tenant-export-bundle'
import { stateConflict, type DataSubjectRequestPort } from '@/domain/governance/data-subject-request'
import { planSubjectExport, type SubjectExportDatasetCount, type SubjectExportPlan } from '@/domain/governance/subject-export'

/** Loads the records of one household. Every query names the cooperative in the SQL; above the row cap it throws EXPORT_TOO_LARGE. */
export interface SubjectExportSource {
  loadHousehold(input: { htxId: string; subjectId: string }): Promise<TenantExportRecord[]>
}

export interface SubjectExportAuditEvent {
  htxId: string
  actorId: string
  requestId: string
  outcome: 'exported' | 'refused'
  /** The code of the refusal; null when exported. */
  code: string | null
  datasets: SubjectExportDatasetCount[]
}

/** Counts, levels and ids only: no field value, no subject name, no phone, no bank account may reach it. */
export interface SubjectExportAudit {
  record(event: SubjectExportAuditEvent): Promise<void>
}

export interface SubjectExportAnswer {
  request_id: string
  manifest: SubjectExportPlan['manifest']
  withheld: SubjectExportPlan['withheld']
  artifacts: SubjectExportPlan['artifacts']
}

const unsupported = () => new UnprocessableError('EXPORT_SUBJECT_UNSUPPORTED', 'Hiện chỉ xuất được dữ liệu của hộ xã viên. Loại người này chưa được hỗ trợ.')

/**
 * The export of a verified access/export request (WP22-04). It changes nothing in the request: a manager still records `fulfilled`
 * through the decision route. A legal hold does not stop it (a hold stops deletion). Each export, and each refusal for the state of
 * the request, leaves one audit record; an export whose record cannot be written is not returned.
 */
export class ExportSubjectDataUseCase {
  constructor(
    private readonly requests: Pick<DataSubjectRequestPort, 'find'>,
    private readonly source: SubjectExportSource,
    private readonly audit: SubjectExportAudit,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: { htxId: string; id: string; actorId: string }): Promise<SubjectExportAnswer> {
    const request = await this.requests.find({ htxId: input.htxId, id: input.id })
    const event = { htxId: input.htxId, actorId: input.actorId, requestId: request.id }
    let plan: SubjectExportPlan
    try {
      if (request.kind !== 'access' && request.kind !== 'export') throw stateConflict()
      if (request.status !== 'verified') throw stateConflict()
      if (request.subject_type !== 'household') throw unsupported()
      const records = await this.source.loadHousehold({ htxId: input.htxId, subjectId: request.subject_id })
      plan = planSubjectExport({ requestId: request.id, htxId: input.htxId, exportedAt: this.now(), role: 'manager', records })
    } catch (err) {
      if (err instanceof ConflictError || err instanceof UnprocessableError) {
        await this.audit.record({ ...event, outcome: 'refused', code: err.code, datasets: [] })
      }
      throw err
    }
    await this.audit.record({ ...event, outcome: 'exported', code: null, datasets: plan.datasets })
    return { request_id: request.id, manifest: plan.manifest, withheld: plan.withheld, artifacts: plan.artifacts }
  }
}
