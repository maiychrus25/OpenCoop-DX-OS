// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { JournalPort } from '@/domain/journal/ports/JournalPort'
import type { DeleteHold } from '@/domain/governance/legal-hold'
import { NotFoundError, DomainError, ForbiddenError } from '@/domain/errors'

export class DeleteJournalEntryUseCase {
  constructor(private readonly journalPort: JournalPort, private readonly hold?: DeleteHold) {}

  async execute(id: string, userRole?: string, userHouseholdId?: string) {
    const existing = await this.journalPort.findById(id)
    if (!existing) throw new NotFoundError('Journal entry not found')
    if (userRole === 'FARMER') {
      if (!userHouseholdId || existing.household_id !== userHouseholdId) {
        throw new ForbiddenError('Bạn không có quyền rút nhật ký này')
      }
    }
    if (existing.status !== 'DRAFT' && existing.status !== 'PENDING_APPROVAL') {
      throw new DomainError('Only draft/pending entries can be deleted')
    }
    // The hold is checked by the repository in the delete's own transaction.
    return this.hold ? this.journalPort.delete(id, this.hold) : this.journalPort.delete(id)
  }
}
