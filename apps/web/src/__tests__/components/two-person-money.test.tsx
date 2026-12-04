// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { useSession } from 'next-auth/react'
import { TodayTickets } from '@/components/features/weighing/TodayTickets'
import { SettlementPeriodView } from '@/components/features/ledger/SettlementPeriodView'

const PENDING = 'Đã gửi yêu cầu, chờ người thứ hai duyệt'
const UNKNOWN = 'Chưa xác nhận được yêu cầu. Danh sách đã được tải lại; kiểm tra trước khi gửi lại.'
const RESTORE_FAILED = 'Không tải được các yêu cầu đang chờ. Dòng vẫn hiển thị bình thường.'
const WITHDRAW_FAILED = 'Không rút được yêu cầu. Vui lòng thử lại.'
const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
const pending202 = (proposalId: string) => ({ ok: true, status: 202, json: async () => ({ pending: true, proposal_id: proposalId }) })
const malformed202 = () => ({ ok: true, status: 202, json: async () => ({ queued: true }) })
const refused = (status: number, code: string, message: string) => ({ ok: false, status, json: async () => ({ error: { code, message } }) })
const reauthRequired = () => refused(401, 'REAUTH_REQUIRED', 'Vui lòng đăng nhập lại để thực hiện thao tác tiền.')
const withdrawOk = () => ({ ok: true, status: 200, json: async () => ({ data: { id: 'p-1', status: 'rejected' } }) })

const ticket = { id: 't1', ticket_no: 'HTX-PC-20261128-001', household_name: 'Nguyễn Văn A', parcel_code: 'T-01', grade_name: 'Loại 1', net_kg: 95, amount_vnd: '1235000', status: 'VALID', settlement_id: null }
const ticket2 = { ...ticket, id: 't2', ticket_no: 'HTX-PC-20261128-002' }

/** One item of GET /api/agent/proposals/mine and its detail (the payload the requester may read). */
const mineItem = (id: string, kind: string, payload: Record<string, unknown>, status = 'proposed') => {
  const built = { item: { id, kind, title_vi: 'x', preview: [], status, created_at: '', expires_at: '', decided_by_name: null, decided_at: null, decision_note: null }, detail: { id, kind, payload, status } }
  details.set(id, built.detail)
  return built
}
/** Every request ever listed, by id, so a detail read finds it even after the server dropped it from /mine. */
let details: Map<string, unknown>
/** Reads of /mine that wait: each entry is held until `hold` resolves and then answers with its own `list` (an older state). */
let mineQueue: { hold: Promise<void>; list: ReturnType<typeof mineItem>[] }[]

let posts: { url: string; body: any }[]
let gets: string[]
let responses: Record<string, (() => unknown)[]>
let tickets: unknown[]
let mine: ReturnType<typeof mineItem>[]
let mineFails: boolean
let lines: ReturnType<typeof line>[]

beforeEach(() => {
  sessionStorage.clear()
  jest.clearAllMocks()
  ;(useSession as jest.Mock).mockReturnValue({ data: { user: { id: 'user-a' } }, status: 'authenticated' })
  posts = []
  gets = []
  responses = {}
  tickets = [ticket]
  mine = []
  mineFails = false
  details = new Map()
  mineQueue = []
  lines = [line('l1', 'Nguyễn Văn A', '1000000'), line('l2', 'Trần Thị B', '500000')]
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    if (method === 'GET') gets.push(url)
    if (url.startsWith('/api/leaf-tickets?date=')) return ok({ data: tickets, next_cursor: null, totals: { net_kg: 95, amount_vnd: '1235000' } })
    if (url === '/api/settlements/p1') return ok({ data: { period: { id: 'p1', code: 'HTX-QT-2026', date_from: '2026-11-01', date_to: '2026-11-30', status: 'CLOSED', closed_by_name: 'Giám đốc' }, lines, totals } })
    if (url === '/api/agent/proposals/mine') {
      if (mineFails) return { ok: false, status: 500, json: async () => ({}) }
      const held = mineQueue.shift()
      if (held) {
        await held.hold
        return ok({ data: held.list.map((m) => m.item) })
      }
      return ok({ data: mine.map((m) => m.item) })
    }
    const detail = url.match(/^\/api\/agent\/proposals\/([^/]+)$/)
    if (method === 'GET' && detail) {
      const found = details.get(detail[1])
      return found ? ok({ data: found }) : { ok: false, status: 404, json: async () => ({}) }
    }
    if (method === 'POST') {
      posts.push({ url, body })
      const next = responses[url]?.shift()
      if (next) {
        const answer = await (next() as any)
        // The fake server keeps what the real one keeps: a 202 opens a request, a successful withdraw closes it.
        if (answer.status === 202) {
          const { proposal_id: id } = await answer.json()
          const voided = url.match(/^\/api\/leaf-tickets\/([^/]+)\/void$/)
          const paid = url.match(/^\/api\/settlements\/p1\/lines\/([^/]+)\/payout$/)
          if (id && voided) mine = [...mine, mineItem(id, 'ticket.void', { ticket_id: voided[1], reason: body?.reason })]
          if (id && paid) mine = [...mine, mineItem(id, 'settlement.payout', { period_id: 'p1', line_id: paid[1], method: body?.method })]
        }
        const withdrawn = url.match(/^\/api\/agent\/proposals\/([^/]+)\/withdraw$/)
        if (withdrawn && (answer.ok || answer.status === 409)) mine = mine.filter((m) => m.item.id !== withdrawn[1])
        return answer
      }
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }) as unknown as typeof fetch
})

describe('TodayTickets: a void sent to the second person', () => {
  test('202 turns the row into the waiting state with no second void button', async () => {
    responses['/api/leaf-tickets/t1/void'] = [() => pending202('p-1')]
    render(<TodayTickets revision={0} twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    expect(await screen.findByText(PENDING)).toBeInTheDocument()
    expect(posts).toEqual([{ url: '/api/leaf-tickets/t1/void', body: { reason: 'Nhập sai số kg' } }])
    expect(screen.queryByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Lý do huỷ')).not.toBeInTheDocument()
  })

  test('the requester withdraws the open request from the row', async () => {
    responses['/api/leaf-tickets/t1/void'] = [() => pending202('p-1')]
    responses['/api/agent/proposals/p-1/withdraw'] = [withdrawOk]
    render(<TodayTickets revision={0} twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-001' }))
    await waitFor(() => expect(screen.queryByText(PENDING)).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' })).toBeInTheDocument()
    expect(posts.map((p) => p.url)).toEqual(['/api/leaf-tickets/t1/void', '/api/agent/proposals/p-1/withdraw'])
  })

  test('a withdraw the server refuses (already decided) says why and clears the waiting state', async () => {
    responses['/api/leaf-tickets/t1/void'] = [() => pending202('p-1')]
    responses['/api/agent/proposals/p-1/withdraw'] = [() => refused(409, 'NOT_WITHDRAWABLE', 'Đề nghị này đã được xử lý, không rút lại được.')]
    render(<TodayTickets revision={0} twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-001' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Đề nghị này đã được xử lý, không rút lại được.')
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
  })

  test('a 409 REQUEST_ALREADY_OPEN shows the server message and keeps the dialog open', async () => {
    responses['/api/leaf-tickets/t1/void'] = [() => refused(409, 'REQUEST_ALREADY_OPEN', 'Đã có một đề nghị huỷ phiếu này đang chờ người khác duyệt.')]
    render(<TodayTickets revision={0} twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Đã có một đề nghị huỷ phiếu này đang chờ người khác duyệt.')
    expect(screen.getByLabelText('Lý do huỷ')).toHaveValue('Nhập sai số kg')
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
  })

  test('a 409 REQUEST_ALREADY_DONE shows the server message in the void dialog', async () => {
    responses['/api/leaf-tickets/t1/void'] = [() => refused(409, 'REQUEST_ALREADY_DONE', 'Đề nghị này đã được ghi vào sổ.')]
    render(<TodayTickets revision={0} twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Đề nghị này đã được ghi vào sổ.')
  })

  test('a 202 without a proposal id is not shown as sent: the state is unknown and the list reloads', async () => {
    responses['/api/leaf-tickets/t1/void'] = [malformed202]
    render(<TodayTickets revision={0} twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(UNKNOWN)
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' })).toBeInTheDocument()
    await waitFor(() => expect(gets.filter((u) => u.startsWith('/api/leaf-tickets?date=')).length).toBeGreaterThan(1))
  })

  test('a second click while the request is in flight sends once', async () => {
    let finish: (v: unknown) => void = () => undefined
    responses['/api/leaf-tickets/t1/void'] = [() => new Promise((resolve) => (finish = resolve))]
    render(<TodayTickets revision={0} twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    expect(screen.getByRole('button', { name: 'Xác nhận huỷ' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    finish(pending202('p-1'))
    await screen.findByText(PENDING)
    expect(posts.map((p) => p.url)).toEqual(['/api/leaf-tickets/t1/void'])
  })

  test('the row error of an earlier withdraw is cleared when the next action starts', async () => {
    tickets = [ticket, ticket2]
    mine = [mineItem('p-1', 'ticket.void', { ticket_id: 't1', reason: 'Nhập sai số kg' })]
    responses['/api/agent/proposals/p-1/withdraw'] = [() => ({ ok: false, status: 500, json: async () => ({}) })]
    render(<TodayTickets revision={0} twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-001' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(WITHDRAW_FAILED)
    let finish: (v: unknown) => void = () => undefined
    responses['/api/leaf-tickets/t2/void'] = [() => new Promise((resolve) => (finish = resolve))]
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-002' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    finish(pending202('p-2'))
  })

  test('a withdraw refused by a 404 or a lost connection says so and keeps the waiting row', async () => {
    mine = [mineItem('p-1', 'ticket.void', { ticket_id: 't1', reason: 'x' })]
    responses['/api/agent/proposals/p-1/withdraw'] = [() => refused(404, 'NOT_FOUND', 'Không tìm thấy đề nghị.'), () => { throw new TypeError('network') }]
    render(<TodayTickets revision={0} twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-001' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy đề nghị.')
    expect(screen.getByText(PENDING)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-001' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(WITHDRAW_FAILED)
    expect(screen.getByText(PENDING)).toBeInTheDocument()
  })

  test('reload with an open request shows the waiting text and Rút yêu cầu on that row only', async () => {
    tickets = [ticket, ticket2]
    mine = [mineItem('p-1', 'ticket.void', { ticket_id: 't1', reason: 'Nhập sai số kg' })]
    render(<TodayTickets revision={0} twoPersonMoney />)
    const waiting = await screen.findByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-001' })
    expect(waiting.closest('li')).toHaveTextContent('HTX-PC-20261128-001')
    expect(screen.getAllByText(PENDING)).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-002' })).toBeInTheDocument()
    expect(gets).toContain('/api/agent/proposals/p-1')
  })

  test('after a restore, withdraw works from the row', async () => {
    mine = [mineItem('p-1', 'ticket.void', { ticket_id: 't1', reason: 'Nhập sai số kg' })]
    responses['/api/agent/proposals/p-1/withdraw'] = [() => { mine = []; return withdrawOk() }]
    render(<TodayTickets revision={0} twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-001' }))
    await waitFor(() => expect(screen.queryByText(PENDING)).not.toBeInTheDocument())
    expect(posts.map((p) => p.url)).toEqual(['/api/agent/proposals/p-1/withdraw'])
    expect(screen.getByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' })).toBeInTheDocument()
  })

  test('a request of another kind or of a status that is not open is ignored by the restore', async () => {
    tickets = [ticket, ticket2]
    mine = [
      mineItem('p-1', 'ledger.adjust', { household_id: 'h1', amount_vnd: '-5000' }),
      mineItem('p-2', 'ticket.void', { ticket_id: 't2', reason: 'x' }, 'expired'),
    ]
    render(<TodayTickets revision={0} twoPersonMoney />)
    await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-002' })
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
    expect(gets).not.toContain('/api/agent/proposals/p-1')
    expect(gets).not.toContain('/api/agent/proposals/p-2')
  })

  test('when the restore fails the rows still show and one line says so', async () => {
    mineFails = true
    render(<TodayTickets revision={0} twoPersonMoney />)
    expect(await screen.findByText(RESTORE_FAILED)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' })).toBeInTheDocument()
  })

  test('more than 20 open requests: the first 20 are restored and the rest is said in one line', async () => {
    mine = Array.from({ length: 21 }, (_, i) => mineItem(`p-${i}`, 'ticket.void', { ticket_id: `x${i}`, reason: 'x' }))
    render(<TodayTickets revision={0} twoPersonMoney />)
    expect(await screen.findByText(/Còn 1 yêu cầu đang chờ chưa tải được chi tiết/)).toBeInTheDocument()
    expect(gets.filter((u) => /^\/api\/agent\/proposals\/p-\d+$/.test(u))).toHaveLength(20)
  })
})

const totals = { households: 2, leaf_amount_vnd: '2000000', advances_vnd: '500000', payable_vnd: '1500000', debt_out_vnd: '0' }
const line = (id: string, name: string, payable: string, paidAt: string | null = null) => ({
  id, household_id: id, household_name: name, leaf_net_kg: 100, leaf_amount_vnd: '1500000', advances_vnd: '500000', debt_in_vnd: '0', payable_vnd: payable,
  debt_out_vnd: '0', paid_at: paidAt, payment_method: null, payment_ref: null, has_bank_account: true,
})

describe('SettlementPeriodView: a payout sent to the second person', () => {
  test('202 marks that line as waiting, other lines keep their Ghi đã trả button', async () => {
    responses['/api/settlements/p1/lines/l1/payout'] = [() => pending202('p-2')]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    expect(await screen.findByText(PENDING)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ghi đã trả Trần Thị B' })).toBeInTheDocument()
    expect(posts.map((p) => p.url)).toEqual(['/api/settlements/p1/lines/l1/payout'])
  })

  test('the requester withdraws the payout request from the same row', async () => {
    responses['/api/settlements/p1/lines/l1/payout'] = [() => pending202('p-2')]
    responses['/api/agent/proposals/p-2/withdraw'] = [withdrawOk]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Rút yêu cầu chi trả Nguyễn Văn A' }))
    await waitFor(() => expect(screen.queryByText(PENDING)).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' })).toBeInTheDocument()
  })

  test('a 409 REQUEST_ALREADY_OPEN shows the server message in the payout dialog', async () => {
    responses['/api/settlements/p1/lines/l1/payout'] = [() => refused(409, 'REQUEST_ALREADY_OPEN', 'Đã có một đề nghị chi trả dòng này đang chờ người khác duyệt.')]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Đã có một đề nghị chi trả dòng này đang chờ người khác duyệt.')
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
  })

  test('a 409 REQUEST_ALREADY_DONE shows the server message in the payout dialog', async () => {
    responses['/api/settlements/p1/lines/l1/payout'] = [() => refused(409, 'REQUEST_ALREADY_DONE', 'Khoản này đã được ghi vào sổ.')]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Khoản này đã được ghi vào sổ.')
  })

  test('a 202 without a proposal id is not shown as sent: the state is unknown and the period reloads', async () => {
    responses['/api/settlements/p1/lines/l1/payout'] = [malformed202]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    expect(await screen.findByText(UNKNOWN)).toBeInTheDocument()
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' })).toBeInTheDocument()
    await waitFor(() => expect(gets.filter((u) => u === '/api/settlements/p1').length).toBeGreaterThan(1))
  })

  test('a withdraw refused by a 404 or a lost connection says so on the page', async () => {
    mine = [mineItem('p-2', 'settlement.payout', { period_id: 'p1', line_id: 'l1', method: 'TRANSFER' })]
    responses['/api/agent/proposals/p-2/withdraw'] = [() => refused(404, 'NOT_FOUND', 'Không tìm thấy đề nghị.'), () => { throw new TypeError('network') }]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Rút yêu cầu chi trả Nguyễn Văn A' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy đề nghị.')
    fireEvent.click(screen.getByRole('button', { name: 'Rút yêu cầu chi trả Nguyễn Văn A' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(WITHDRAW_FAILED)
    expect(screen.getByText(PENDING)).toBeInTheDocument()
  })

  test('a successful payout clears the message of an earlier failed withdraw', async () => {
    mine = [mineItem('p-2', 'settlement.payout', { period_id: 'p1', line_id: 'l1', method: 'TRANSFER' })]
    responses['/api/agent/proposals/p-2/withdraw'] = [() => refused(500, 'X', 'Không rút được.')]
    responses['/api/settlements/p1/lines/l2/payout'] = [() => ok({ data: {} })]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Rút yêu cầu chi trả Nguyễn Văn A' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Không rút được.')
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả Trần Thị B' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(await screen.findByText('Đã ghi chi trả.')).toBeInTheDocument()
  })

  test('reload with an open payout shows the waiting text on that line only; another period is ignored', async () => {
    mine = [
      mineItem('p-2', 'settlement.payout', { period_id: 'p1', line_id: 'l1', method: 'TRANSFER' }),
      mineItem('p-9', 'settlement.payout', { period_id: 'p9', line_id: 'l2', method: 'TRANSFER' }),
    ]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    expect(await screen.findByText(PENDING)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rút yêu cầu chi trả Nguyễn Văn A' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ghi đã trả Trần Thị B' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Rút yêu cầu chi trả Trần Thị B' })).not.toBeInTheDocument()
  })

  test('when the restore fails the period still shows and one line says so', async () => {
    mineFails = true
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    expect(await screen.findByText(RESTORE_FAILED)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' })).toBeInTheDocument()
  })

  test('a line paid after the request was answered shows Đã trả, not the waiting text', async () => {
    responses['/api/settlements/p1/lines/l1/payout'] = [() => pending202('p-2')]
    const first = render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    expect(await screen.findByText(PENDING)).toBeInTheDocument()
    first.unmount()

    lines = [line('l1', 'Nguyễn Văn A', '1000000', '2026-12-01T00:00:00Z'), line('l2', 'Trần Thị B', '500000')]
    mine = [mineItem('p-2', 'settlement.payout', { period_id: 'p1', line_id: 'l1', method: 'TRANSFER' })]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    await screen.findByText(/Đã trả/)
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
  })

  test('REAUTH_REQUIRED on a payout still opens the sign-in dialog and records nothing', async () => {
    responses['/api/settlements/p1/lines/l1/payout'] = [reauthRequired]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    expect(await screen.findByRole('dialog', { name: 'Xác nhận lại danh tính' })).toBeInTheDocument()
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
  })
})

describe('round 1: a 409 reads the waiting rows again', () => {
  test('after REQUEST_ALREADY_OPEN the ticket rows are read again and show the open request', async () => {
    responses['/api/leaf-tickets/t1/void'] = [() => {
      mine = [mineItem('p-1', 'ticket.void', { ticket_id: 't1', reason: 'x' })]
      return refused(409, 'REQUEST_ALREADY_OPEN', 'Đã có một đề nghị huỷ phiếu này đang chờ người khác duyệt.')
    }]
    render(<TodayTickets revision={0} twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    expect(await screen.findByText(PENDING)).toBeInTheDocument()
    expect(screen.getByLabelText('Lý do huỷ')).toHaveValue('Nhập sai số kg')
  })
})

const proposalCalls = () => gets.filter((u) => u.startsWith('/api/agent/proposals'))
const mineCalls = () => gets.filter((u) => u === '/api/agent/proposals/mine')

describe('round 2: with the switch off the screens do not read the requests', () => {
  test('TodayTickets with twoPersonMoney off: no read of /mine or a detail, and no restore line even when /mine would fail', async () => {
    mineFails = true
    tickets = [ticket, ticket2]
    render(<TodayTickets revision={0} />)
    await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' })
    await new Promise((r) => setTimeout(r, 20))
    expect(proposalCalls()).toEqual([])
    expect(screen.queryByText(RESTORE_FAILED)).not.toBeInTheDocument()
    expect(screen.queryByText(/chưa tải được chi tiết/)).not.toBeInTheDocument()
  })

  test('TodayTickets with twoPersonMoney off: a 202 that arrives anyway is still shown as waiting, with no read', async () => {
    responses['/api/leaf-tickets/t1/void'] = [() => pending202('p-1')]
    render(<TodayTickets revision={0} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    expect(await screen.findByText(PENDING)).toBeInTheDocument()
    expect(proposalCalls()).toEqual([])
  })

  test('SettlementPeriodView with twoPersonMoney off: no read of /mine or a detail, and no restore line', async () => {
    mineFails = true
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" />)
    await screen.findByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' })
    await new Promise((r) => setTimeout(r, 20))
    expect(proposalCalls()).toEqual([])
    expect(screen.queryByText(RESTORE_FAILED)).not.toBeInTheDocument()
    expect(screen.queryByText(/chưa tải được chi tiết/)).not.toBeInTheDocument()
  })

  test('SettlementPeriodView with twoPersonMoney off: a 202 that arrives anyway is still shown as waiting', async () => {
    responses['/api/settlements/p1/lines/l1/payout'] = [() => pending202('p-2')]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    expect(await screen.findByText(PENDING)).toBeInTheDocument()
    expect(proposalCalls()).toEqual([])
  })
})

describe('round 2: a restore read that lands late cannot undo a newer answer', () => {
  test('TodayTickets: a read started before a 202 lands late and keeps the new waiting row', async () => {
    tickets = [ticket, ticket2]
    responses['/api/leaf-tickets/t2/void'] = [() => refused(409, 'REQUEST_ALREADY_OPEN', 'Đã có một đề nghị huỷ phiếu này đang chờ người khác duyệt.')]
    responses['/api/leaf-tickets/t1/void'] = [() => pending202('p-1')]
    render(<TodayTickets revision={0} twoPersonMoney />)
    await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-002' })
    let release: () => void = () => undefined
    mineQueue.push({ hold: new Promise<void>((r) => (release = r)), list: [] })
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-002' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    await waitFor(() => expect(mineCalls()).toHaveLength(2))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }))
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    expect(await screen.findByText(PENDING)).toBeInTheDocument()
    release()
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.getByText(PENDING)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-001' })).toBeInTheDocument()
  })

  test('TodayTickets: a read started before a withdraw lands late and cannot bring the withdrawn row back', async () => {
    tickets = [ticket, ticket2]
    mine = [mineItem('p-1', 'ticket.void', { ticket_id: 't1', reason: 'Nhập sai số kg' })]
    responses['/api/leaf-tickets/t2/void'] = [() => refused(409, 'REQUEST_ALREADY_OPEN', 'Đã có một đề nghị huỷ phiếu này đang chờ người khác duyệt.')]
    responses['/api/agent/proposals/p-1/withdraw'] = [() => { mine = []; return withdrawOk() }]
    render(<TodayTickets revision={0} twoPersonMoney />)
    await screen.findByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-001' })
    let release: () => void = () => undefined
    mineQueue.push({ hold: new Promise<void>((r) => (release = r)), list: [mineItem('p-1', 'ticket.void', { ticket_id: 't1', reason: 'Nhập sai số kg' })] })
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-002' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    await waitFor(() => expect(mineCalls()).toHaveLength(2))
    fireEvent.click(await screen.findByRole('button', { name: 'Hủy' }))
    fireEvent.click(screen.getByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-001' }))
    await waitFor(() => expect(screen.queryByText(PENDING)).not.toBeInTheDocument())
    release()
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' })).toBeInTheDocument()
  })

  test('SettlementPeriodView: a read started before a 202 lands late and keeps the new waiting line', async () => {
    responses['/api/settlements/p1/lines/l2/payout'] = [() => refused(409, 'REQUEST_ALREADY_OPEN', 'Đã có một đề nghị chi trả dòng này đang chờ người khác duyệt.')]
    responses['/api/settlements/p1/lines/l1/payout'] = [() => pending202('p-2')]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi đã trả Trần Thị B' }))
    let release: () => void = () => undefined
    mineQueue.push({ hold: new Promise<void>((r) => (release = r)), list: [] })
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    await waitFor(() => expect(mineCalls()).toHaveLength(2))
    fireEvent.click(await screen.findByRole('button', { name: 'Hủy' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    expect(await screen.findByText(PENDING)).toBeInTheDocument()
    release()
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.getByText(PENDING)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rút yêu cầu chi trả Nguyễn Văn A' })).toBeInTheDocument()
  })

  test('SettlementPeriodView: a read started before a withdraw lands late and cannot bring the withdrawn line back', async () => {
    mine = [mineItem('p-2', 'settlement.payout', { period_id: 'p1', line_id: 'l1', method: 'TRANSFER' })]
    responses['/api/settlements/p1/lines/l2/payout'] = [() => refused(409, 'REQUEST_ALREADY_OPEN', 'Đã có một đề nghị chi trả dòng này đang chờ người khác duyệt.')]
    responses['/api/agent/proposals/p-2/withdraw'] = [() => { mine = []; return withdrawOk() }]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    await screen.findByRole('button', { name: 'Rút yêu cầu chi trả Nguyễn Văn A' })
    let release: () => void = () => undefined
    mineQueue.push({ hold: new Promise<void>((r) => (release = r)), list: [mineItem('p-2', 'settlement.payout', { period_id: 'p1', line_id: 'l1', method: 'TRANSFER' })] })
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả Trần Thị B' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    await waitFor(() => expect(mineCalls()).toHaveLength(2))
    fireEvent.click(await screen.findByRole('button', { name: 'Hủy' }))
    fireEvent.click(screen.getByRole('button', { name: 'Rút yêu cầu chi trả Nguyễn Văn A' }))
    await waitFor(() => expect(screen.queryByText(PENDING)).not.toBeInTheDocument())
    release()
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' })).toBeInTheDocument()
  })
})

describe('round 3: a 202 re-reads the waiting rows; a failed withdraw keeps them', () => {
  test('TodayTickets: a mount read still in flight cannot hide a row that was already waiting after the reload', async () => {
    tickets = [ticket, ticket2]
    mine = [mineItem('p-1', 'ticket.void', { ticket_id: 't1', reason: 'x' }), mineItem('p-2', 'ticket.void', { ticket_id: 't2', reason: 'Nhập sai số kg' })]
    responses['/api/leaf-tickets/t2/void'] = [() => pending202('p-2')]
    let release: () => void = () => undefined
    mineQueue.push({ hold: new Promise<void>((r) => (release = r)), list: [mineItem('p-1', 'ticket.void', { ticket_id: 't1', reason: 'x' })] })
    render(<TodayTickets revision={0} twoPersonMoney />)
    await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-002' })
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-002' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    expect(await screen.findByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-002' })).toBeInTheDocument()
    release()
    expect(await screen.findByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-001' })).toBeInTheDocument()
  })

  test('TodayTickets: a failed withdraw does not drop a read in flight, which still brings a row the screen does not know', async () => {
    const ticket3 = { ...ticket, id: 't3', ticket_no: 'HTX-PC-20261128-003' }
    tickets = [ticket, ticket2, ticket3]
    mine = [mineItem('p-1', 'ticket.void', { ticket_id: 't1', reason: 'x' })]
    responses['/api/leaf-tickets/t2/void'] = [() => pending202('p-2')]
    responses['/api/agent/proposals/p-1/withdraw'] = [() => refused(404, 'NOT_FOUND', 'Không tìm thấy đề nghị.')]
    render(<TodayTickets revision={0} twoPersonMoney />)
    await screen.findByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-001' })
    let release: () => void = () => undefined
    mineQueue.push({ hold: new Promise<void>((r) => (release = r)), list: [mineItem('p-1', 'ticket.void', { ticket_id: 't1', reason: 'x' }), mineItem('p-2', 'ticket.void', { ticket_id: 't2', reason: 'x' }), mineItem('p-3', 'ticket.void', { ticket_id: 't3', reason: 'x' })] })
    fireEvent.click(screen.getByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-002' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    expect(await screen.findByText(PENDING)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-001' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy đề nghị.')
    release()
    expect(await screen.findByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-003' })).toBeInTheDocument()
  })
})

describe('round 3: settlement lines, a 202 re-reads the waiting lines; a failed withdraw keeps them', () => {
  test('SettlementPeriodView: a mount read still in flight cannot hide a line that was already waiting after the reload', async () => {
    mine = [mineItem('p-2', 'settlement.payout', { period_id: 'p1', line_id: 'l1', method: 'TRANSFER' }), mineItem('p-3', 'settlement.payout', { period_id: 'p1', line_id: 'l2', method: 'TRANSFER' })]
    responses['/api/settlements/p1/lines/l2/payout'] = [() => pending202('p-3')]
    let release: () => void = () => undefined
    mineQueue.push({ hold: new Promise<void>((r) => (release = r)), list: [mineItem('p-2', 'settlement.payout', { period_id: 'p1', line_id: 'l1', method: 'TRANSFER' })] })
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi đã trả Trần Thị B' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    expect(await screen.findByRole('button', { name: 'Rút yêu cầu chi trả Trần Thị B' })).toBeInTheDocument()
    release()
    expect(await screen.findByRole('button', { name: 'Rút yêu cầu chi trả Nguyễn Văn A' })).toBeInTheDocument()
  })

  test('SettlementPeriodView: a failed withdraw does not drop a read in flight, which still brings a line the screen does not know', async () => {
    lines = [line('l1', 'Nguyễn Văn A', '1000000'), line('l2', 'Trần Thị B', '500000'), line('l3', 'Lê Văn C', '300000')]
    mine = [mineItem('p-2', 'settlement.payout', { period_id: 'p1', line_id: 'l1', method: 'TRANSFER' })]
    responses['/api/settlements/p1/lines/l2/payout'] = [() => pending202('p-3')]
    responses['/api/agent/proposals/p-2/withdraw'] = [() => refused(404, 'NOT_FOUND', 'Không tìm thấy đề nghị.')]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" twoPersonMoney />)
    await screen.findByRole('button', { name: 'Rút yêu cầu chi trả Nguyễn Văn A' })
    let release: () => void = () => undefined
    mineQueue.push({ hold: new Promise<void>((r) => (release = r)), list: [mineItem('p-2', 'settlement.payout', { period_id: 'p1', line_id: 'l1', method: 'TRANSFER' }), mineItem('p-3', 'settlement.payout', { period_id: 'p1', line_id: 'l2', method: 'TRANSFER' }), mineItem('p-4', 'settlement.payout', { period_id: 'p1', line_id: 'l3', method: 'TRANSFER' })] })
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả Trần Thị B' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    expect(await screen.findByRole('button', { name: 'Rút yêu cầu chi trả Trần Thị B' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Rút yêu cầu chi trả Nguyễn Văn A' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy đề nghị.')
    release()
    expect(await screen.findByRole('button', { name: 'Rút yêu cầu chi trả Lê Văn C' })).toBeInTheDocument()
  })
})
