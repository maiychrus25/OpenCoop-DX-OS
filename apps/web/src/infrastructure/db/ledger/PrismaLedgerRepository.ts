// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { prisma } from '@/infrastructure/db/prisma.client'
import type { BankNoticeOutcome, LedgerPort } from '@/domain/ledger/ports/LedgerPort'
import type { TelegramRepository } from '@/domain/telegram/ports/TelegramRepository'
import type { LedgerRead } from '@/domain/ledger/views'
import { bankByBin } from '@/domain/payment/vietqr'
import { TICKET_INCLUDE, ticketView } from '@/infrastructure/db/weighing/PrismaFreshLeafTicketRepository'
import { logger } from '@/lib/logger'
import { sseEmitter, SSE_EVENTS } from '@/lib/sse-emitter'
import { PrismaTelegramRepository } from '@/infrastructure/db/telegram/PrismaTelegramRepository'
import { emitNotificationsCreated } from '@/infrastructure/db/outbox/emit-notification-created'
import { ledgerBalances } from './queries'
import { ADVANCE_INCLUDE, LINE_INCLUDE, advanceView, entryView, householdLineView } from './views'

const ZERO = BigInt(0)
const ENTRY_LIMIT = 200
const SLIP_LIMIT = 200
const LINE_LIMIT = 100

// Carries no bank data: the in-app notice has the masked number, chat only says that something changed.
const BANK_CHANGE_TELEGRAM_TEXT = 'Tài khoản nhận tiền của hộ vừa được thay đổi. Mở ứng dụng để xem chi tiết. Nếu không phải anh/chị yêu cầu, hãy liên hệ HTX ngay.'

export class PrismaLedgerRepository implements LedgerPort {
  constructor(private readonly telegram: Pick<TelegramRepository, 'activeUserLinkByUser' | 'enqueue'> = new PrismaTelegramRepository()) {}

  async householdIdsOfUser(htxProfileId: string, keycloakUserId: string) {
    const rows = await prisma.household.findMany({ where: { htx_profile_id: htxProfileId, keycloak_user_id: keycloakUserId }, select: { id: true } })
    return rows.map((r) => r.id)
  }

  async read(htxProfileId: string, householdIds: string[]): Promise<LedgerRead> {
    const households = await prisma.household.findMany({ where: { id: { in: householdIds }, htx_profile_id: htxProfileId }, select: { id: true, name: true }, orderBy: { name: 'asc' } })
    const ids = households.map((h) => h.id)
    const unsettled = { household_id: { in: ids }, status: 'VALID' as const, settlement_id: null }
    const [balances, ticketSums, advanceSums, entries, tickets, advances, lines] = await Promise.all([
      ledgerBalances(prisma, ids),
      prisma.freshLeafTicket.groupBy({ by: ['household_id'], where: unsettled, _sum: { amount_vnd: true } }),
      prisma.inputAdvance.groupBy({ by: ['household_id'], where: unsettled, _sum: { amount_vnd: true } }),
      prisma.memberLedgerEntry.findMany({ where: { household_id: { in: ids } }, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], take: ENTRY_LIMIT }),
      prisma.freshLeafTicket.findMany({ where: unsettled, include: TICKET_INCLUDE, orderBy: [{ weighed_at: 'desc' }, { id: 'desc' }], take: SLIP_LIMIT }),
      prisma.inputAdvance.findMany({ where: unsettled, include: ADVANCE_INCLUDE, orderBy: [{ advanced_on: 'desc' }, { id: 'desc' }], take: SLIP_LIMIT }),
      prisma.memberSettlement.findMany({ where: { household_id: { in: ids } }, include: LINE_INCLUDE, orderBy: [{ period: { date_to: 'desc' } }, { id: 'desc' }], take: LINE_LIMIT }),
    ])
    const ticketTotal = new Map(ticketSums.map((r) => [r.household_id, r._sum.amount_vnd ?? ZERO]))
    const advanceTotal = new Map(advanceSums.map((r) => [r.household_id, r._sum.amount_vnd ?? ZERO]))
    const perHousehold = households.map((h) => ({
      household_id: h.id,
      household_name: h.name,
      balance: (balances.get(h.id) ?? ZERO) + (ticketTotal.get(h.id) ?? ZERO) - (advanceTotal.get(h.id) ?? ZERO),
    }))
    return {
      balance_vnd: perHousehold.reduce((sum, h) => sum + h.balance, ZERO).toString(),
      households: perHousehold.map((h) => ({ household_id: h.household_id, household_name: h.household_name, balance_vnd: h.balance.toString() })),
      entries: entries.map(entryView),
      unsettled_tickets: tickets.map(ticketView),
      unsettled_advances: advances.map(advanceView),
      lines: lines.map(householdLineView),
    }
  }

  async getBank(htxProfileId: string, householdId: string) {
    const h = await prisma.household.findFirst({ where: { id: householdId, htx_profile_id: htxProfileId }, select: { bank_bin: true, bank_account: true, bank_account_name: true } })
    if (!h) return undefined
    return h.bank_bin && h.bank_account ? { bin: h.bank_bin, account: h.bank_account, accountName: h.bank_account_name ?? '' } : null
  }

  async setBank(htxProfileId: string, householdId: string, bank: { bin: string; account: string; accountName: string }, actorId: string): Promise<BankNoticeOutcome | false> {
    const saved = await prisma.$transaction(async (tx) => {
      // The audit row names who changed the payout account; the row itself has no "updated by".
      await tx.$executeRaw`SELECT set_config('dxos.actor', ${`user:${actorId}`}, true)`
      // Lock before comparing so two submissions of the same bank and number produce one private notice.
      const [household] = await tx.$queryRaw<{ account_changed: boolean; recipient_id: string | null }[]>`
        SELECT (h.bank_bin IS DISTINCT FROM ${bank.bin} OR h.bank_account IS DISTINCT FROM ${bank.account}) AS account_changed,
               m.keycloak_user_id AS recipient_id
        FROM core.households h
        LEFT JOIN core.htx_memberships m ON m.htx_profile_id = h.htx_profile_id
          AND m.keycloak_user_id = h.keycloak_user_id AND 'farmer' = ANY(m.roles)
        WHERE h.id = ${householdId} AND h.htx_profile_id = ${htxProfileId}
        FOR UPDATE OF h`
      if (!household) return false
      await tx.$executeRaw`
        UPDATE core.households
        SET bank_bin = ${bank.bin}, bank_account = ${bank.account}, bank_account_name = ${bank.accountName}, updated_at = now()
        WHERE id = ${householdId} AND htx_profile_id = ${htxProfileId}`

      if (household.account_changed && household.recipient_id) {
        const notice = await tx.notification.create({
          data: {
            type: 'SYSTEM',
            title: 'Tài khoản nhận tiền đã thay đổi',
            body: `Tài khoản nhận tiền của hộ đã đổi thành ${bankByBin(bank.bin)?.name ?? bank.bin} ****${bank.account.slice(-4)}. Liên hệ HTX nếu anh/chị không nhận ra thay đổi này.`,
            recipient_id: household.recipient_id,
            household_id: householdId,
            htx_profile_id: htxProfileId,
            sender_id: actorId,
          },
          select: { id: true, type: true },
        })
        await emitNotificationsCreated(tx, { htxProfileId }, [notice])
        return { recipientId: household.recipient_id }
      }
      return { skipped: household.account_changed ? 'no_recipient' as const : 'unchanged' as const }
    })
    if (!saved) return false
    if (saved.recipientId === undefined) return { channels: [], skipped: saved.skipped }
    // After the commit: the notice exists, so neither a missed bell nor a Telegram failure may undo the save.
    try {
      sseEmitter.emit(SSE_EVENTS.NEW_NOTIFICATION, { userId: saved.recipientId })
    } catch {
      // A listener error must not fail a stored save; the notice is already in the database.
      logger.error('Bank change notice: live event failed')
    }
    const telegram = await this.pushToTelegram(htxProfileId, saved.recipientId)
    return { channels: telegram ? ['in_app', 'telegram'] : ['in_app'], skipped: null }
  }

  /** Best effort: true only when a message was queued to the recipient's active Telegram link of this cooperative. */
  private async pushToTelegram(htxProfileId: string, userId: string): Promise<boolean> {
    try {
      const [htx, link] = await Promise.all([
        prisma.htxProfile.findUnique({ where: { id: htxProfileId }, select: { htx_code: true } }),
        this.telegram.activeUserLinkByUser(userId),
      ])
      if (!htx || !link || link.htxCode !== htx.htx_code) return false
      await this.telegram.enqueue([{ htxCode: htx.htx_code, chatId: link.chatId, op: 'send', text: BANK_CHANGE_TELEGRAM_TEXT, purpose: 'report' }])
      return true
    } catch {
      // The error can carry SQL parameters: log the user id only.
      logger.error('Bank change notice: Telegram queue failed', { userId })
      return false
    }
  }
}
