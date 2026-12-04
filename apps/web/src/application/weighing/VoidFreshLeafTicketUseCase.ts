// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ConflictError, ForbiddenError, NotFoundError } from '@/domain/errors'
import { requireSecondPerson, type SecondPersonGrant } from '@/lib/flags/two-person-money'
import type { FreshLeafTicketPort, TicketView } from '@/domain/weighing/ports/FreshLeafTicketPort'

/** Voids a valid ticket that is not in a settlement. A ticket is never edited: void it and weigh again. */
export class VoidFreshLeafTicketUseCase {
  constructor(private readonly port: FreshLeafTicketPort, private readonly clock: () => Date = () => new Date()) {}

  async execute(actor: { userId: string; role: string; htxProfileId: string }, id: string, reason: string, grant?: SecondPersonGrant): Promise<TicketView> {
    if (actor.role !== 'accountant' && actor.role !== 'manager') throw new ForbiddenError('Forbidden')
    requireSecondPerson(grant)
    const outcome = await this.port.voidTicket({ htxProfileId: actor.htxProfileId, id, reason, userId: grant?.recordedBy ?? actor.userId, at: this.clock() })
    if (outcome.kind === 'not_found') throw new NotFoundError('Không tìm thấy phiếu cân')
    if (outcome.kind === 'settled') throw new ConflictError('TICKET_SETTLED', 'Phiếu đã vào kỳ quyết toán nên không huỷ được.')
    if (outcome.kind === 'in_batch') throw new ConflictError('TICKET_IN_BATCH', `Phiếu đã vào mẻ sao ${outcome.batch_code}. Bỏ phiếu khỏi mẻ trước khi huỷ.`)
    if (outcome.kind === 'already_voided') throw new ConflictError('TICKET_VOIDED', 'Phiếu này đã được huỷ.')
    return outcome.ticket
  }
}
