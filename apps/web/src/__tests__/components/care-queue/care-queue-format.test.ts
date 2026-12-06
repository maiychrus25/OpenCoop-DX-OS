// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  actionRights,
  buildTicketsUrl,
  clockText,
  dataStatusText,
  EMPTY_FILTER,
  formatVnDateTime,
  VN_DATE_TIME_OPTIONS,
  ownerText,
  refusalMessage,
  satisfactionText,
  topicText,
  TOPIC_ORDER,
} from '@/components/features/care-queue/care-queue-format'
import type { CareTicket } from '@/components/features/care-queue/types'

const clock = { state: 'on_track' as const, elapsedMinutes: 30, targetMinutes: 240 }

function ticket(overrides: Partial<CareTicket> = {}): CareTicket {
  return {
    id: '5f1c2a3e-0000-4000-8000-000000000001',
    sessionId: '5f1c2a3e-0000-4000-8000-0000000000a1',
    status: 'open',
    ownerUserId: 'u-owner',
    ownerName: 'An',
    openedAt: '2026-12-03T02:00:00.000Z',
    closedAt: null,
    closeKind: null,
    pausedAt: null,
    topic: 'complaint',
    channel: 'telegram',
    customerLabel: 'Khách #a1',
    sla: { response: clock, resolution: { ...clock, state: 'warning' } },
    csat: { askedAt: null, score: null },
    dataStatus: 'real',
    ...overrides,
  }
}

describe('buildTicketsUrl', () => {
  test('an empty filter sends only the status', () => {
    expect(buildTicketsUrl(EMPTY_FILTER)).toBe('/api/care/tickets?status=open')
  })

  test('every filter and the cursor appear in one fixed order', () => {
    expect(buildTicketsUrl({ status: 'closed', sla: '', topic: 'none', mine: true }, '40')).toBe('/api/care/tickets?status=closed&topic=none&owner=me&cursor=40')
  })

  test('a clock filter forces the open status, so the request says it itself', () => {
    expect(buildTicketsUrl({ status: 'closed', sla: 'breached', topic: '', mine: false })).toBe('/api/care/tickets?status=open&sla=breached')
  })

  test('no cursor means the first page', () => {
    expect(buildTicketsUrl(EMPTY_FILTER, null)).not.toContain('cursor')
  })
})

describe('wording', () => {
  test('every topic has its Vietnamese label, and a missing topic is "Chưa có chủ đề"', () => {
    expect(TOPIC_ORDER).toHaveLength(8)
    expect(topicText('complaint')).toBe('Khiếu nại')
    expect(topicText('staff_takeover')).toBe('Cán bộ tiếp nhận')
    expect(topicText(null)).toBe('Chưa có chủ đề')
  })

  test('every data status has its word; a missing one is "Chưa đủ dữ liệu", never a number', () => {
    expect(dataStatusText('real')).toBe('Số thật')
    expect(dataStatusText('synthetic')).toBe('Dữ liệu mẫu')
    expect(dataStatusText('insufficient_evidence')).toBe('Chưa đủ dữ liệu')
    expect(dataStatusText(null)).toBe('Chưa đủ dữ liệu')
  })

  test('a missing satisfaction score is never shown as 0', () => {
    expect(satisfactionText(null)).toBe('Chưa có đánh giá')
    expect(satisfactionText(0)).toBe('Đánh giá: 0 / 5')
    expect(satisfactionText(4)).toBe('Đánh giá: 4 / 5')
  })

  test('the clock reads its minutes with the unit', () => {
    expect(clockText({ state: 'warning', elapsedMinutes: 180, targetMinutes: 240 })).toBe('đã dùng 180 / 240 phút làm việc')
  })

  test('the owner line: a name, else the wording that depends on the viewer', () => {
    expect(ownerText(ticket({ ownerUserId: null, ownerName: null }), true)).toBe('Chưa có người phụ trách')
    expect(ownerText(ticket(), false)).toBe('Phụ trách: An')
    expect(ownerText(ticket({ ownerName: null }), false)).toBe('Có người phụ trách')
    expect(ownerText(ticket({ ownerName: null }), true)).toBe('Chưa tra được tên')
  })

  test('a refusal code maps to its sentence; an unknown code gets the fallback', () => {
    expect(refusalMessage('REASON_CODE_REQUIRED')).toBe('Cần chọn một lý do trong danh sách.')
    expect(refusalMessage('TICKET_TRANSITION')).toBe('Phiếu không còn ở trạng thái này. Danh sách đã được tải lại.')
    expect(refusalMessage('TICKET_ALREADY_OPEN')).toBe('Hội thoại này đang có một phiếu khác còn mở.')
    expect(refusalMessage('care_session_not_yours')).toBe('Phiên đang do cán bộ khác phụ trách.')
    expect(refusalMessage('SOMETHING_NEW')).toBe('Không thực hiện được. Vui lòng thử lại.')
    expect(refusalMessage(undefined)).toBe('Không thực hiện được. Vui lòng thử lại.')
  })
})

describe('formatVnDateTime', () => {
  test('a time just after midnight in Vietnam is the next day there, whatever the browser zone', () => {
    // 2026-12-03 17:30 UTC is 2026-12-04 00:30 in Vietnam (UTC+7).
    expect(formatVnDateTime('2026-12-03T17:30:00.000Z')).toBe('00:30 04/12/2026')
  })

  test('the answer does not read the local zone: every local Date getter is made to return another day and hour', () => {
    // This machine runs at +07, where a browser-local reading gives the same answer as Vietnam time, so the process zone cannot
    // tell them apart (Jest does not pass a changed process.env.TZ to Date). The local getters are replaced instead.
    const names = ['getHours', 'getMinutes', 'getDate', 'getDay', 'getMonth', 'getFullYear', 'getTimezoneOffset'] as const
    const spies = names.map((name) => jest.spyOn(Date.prototype, name).mockReturnValue(3))
    try {
      expect(formatVnDateTime('2026-12-03T17:30:00.000Z')).toBe('00:30 04/12/2026')
    } finally {
      spies.forEach((spy) => spy.mockRestore())
    }
  })

  test('the formatter is built with the Vietnam zone option, so it does not follow the machine zone', () => {
    // The machine here is Asia/Saigon, the same zone under another name: resolvedOptions cannot tell a missing option apart here.
    // The option itself is what the formatter gets; without it the formatter follows the machine (red here, and on any other zone).
    expect(VN_DATE_TIME_OPTIONS.timeZone).toBe('Asia/Ho_Chi_Minh')
  })

  test('a value that is not a date is empty', () => {
    expect(formatVnDateTime('not a date')).toBe('')
  })
})

describe('actionRights', () => {
  const manager = { id: 'u-manager', isManager: true }
  const officer = { id: 'u-owner', isManager: false }

  test('a manager gets pause on an open ticket, resume on a paused one, reopen on a resolved one', () => {
    expect(actionRights(ticket(), manager)).toEqual({ pause: true, resume: false, reopen: false })
    expect(actionRights(ticket({ pausedAt: '2026-12-03T03:00:00.000Z' }), manager)).toEqual({ pause: false, resume: true, reopen: false })
    expect(actionRights(ticket({ status: 'closed', closeKind: 'resolved' }), manager)).toEqual({ pause: false, resume: false, reopen: true })
  })

  test('an officer gets nothing on a ticket they do not own', () => {
    expect(actionRights(ticket({ ownerUserId: 'u-other' }), officer)).toEqual({ pause: false, resume: false, reopen: false })
  })

  test('an officer gets the actions on their own ticket', () => {
    expect(actionRights(ticket(), officer).pause).toBe(true)
  })

  test('reopen is offered only for a ticket closed as resolved', () => {
    expect(actionRights(ticket({ status: 'closed', closeKind: 'released' }), manager).reopen).toBe(false)
    expect(actionRights(ticket({ status: 'closed', closeKind: 'source_closed' }), manager).reopen).toBe(false)
  })

  test('nothing is offered to a viewer without an owner match when the ticket has no owner', () => {
    expect(actionRights(ticket({ ownerUserId: null }), { id: '', isManager: false })).toEqual({ pause: false, resume: false, reopen: false })
  })
})
