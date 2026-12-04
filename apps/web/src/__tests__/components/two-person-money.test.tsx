// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { useSession } from 'next-auth/react'
import { TodayTickets } from '@/components/features/weighing/TodayTickets'
import { SettlementPeriodView } from '@/components/features/ledger/SettlementPeriodView'

const PENDING = 'Đã gửi yêu cầu, chờ người thứ hai duyệt'
const REAUTH_TITLE = 'Xác nhận lại danh tính'
const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
const pending202 = (proposalId: string) => ({ ok: false, status: 202, json: async () => ({ pending: true, proposal_id: proposalId }) })
const refused = (status: number, code: string, message: string) => ({ ok: false, status, json: async () => ({ error: { code, message } }) })
const reauthRequired = () => refused(401, 'REAUTH_REQUIRED', 'Vui lòng đăng nhập lại để thực hiện thao tác tiền.')
const withdrawOk = () => ({ ok: true, status: 200, json: async () => ({ data: { id: 'p-1', status: 'rejected' } }) })

const ticket = { id: 't1', ticket_no: 'HTX-PC-20261128-001', household_name: 'Nguyễn Văn A', parcel_code: 'T-01', grade_name: 'Loại 1', net_kg: 95, amount_vnd: '1235000', status: 'VALID', settlement_id: null }
let posts: { url: string; body: any }[]
let responses: Record<string, (() => unknown)[]>
let tickets: unknown[]

beforeEach(() => {
  sessionStorage.clear()
  jest.clearAllMocks()
  ;(useSession as jest.Mock).mockReturnValue({ data: { user: { id: 'user-a' } }, status: 'authenticated' })
  posts = []
  responses = {}
  tickets = [ticket]
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    if (url.startsWith('/api/leaf-tickets?date=')) return ok({ data: tickets, next_cursor: null, totals: { net_kg: 95, amount_vnd: '1235000' } })
    if (url === '/api/settlements/p1') return ok({ data: { period: { id: 'p1', code: 'HTX-QT-2026', date_from: '2026-11-01', date_to: '2026-11-30', status: 'CLOSED', closed_by_name: 'Giám đốc' }, lines, totals } })
    if (method === 'POST') {
      posts.push({ url, body })
      const next = responses[url]?.shift()
      if (next) return next() as any
    }
    return { ok: false, status: 404, json: async () => ({}) }
  }) as unknown as typeof fetch
})

describe('TodayTickets: a void sent to the second person', () => {
  test('202 turns the row into the waiting state with no second void button', async () => {
    responses['/api/leaf-tickets/t1/void'] = [() => pending202('p-1')]
    render(<TodayTickets revision={0} />)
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
    render(<TodayTickets revision={0} />)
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
    render(<TodayTickets revision={0} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Rút yêu cầu huỷ phiếu HTX-PC-20261128-001' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Đề nghị này đã được xử lý, không rút lại được.')
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
  })

  test('a 409 REQUEST_ALREADY_OPEN shows the server message and keeps the dialog open', async () => {
    responses['/api/leaf-tickets/t1/void'] = [() => refused(409, 'REQUEST_ALREADY_OPEN', 'Đã có một đề nghị huỷ phiếu này đang chờ người khác duyệt.')]
    render(<TodayTickets revision={0} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Đã có một đề nghị huỷ phiếu này đang chờ người khác duyệt.')
    expect(screen.getByLabelText('Lý do huỷ')).toHaveValue('Nhập sai số kg')
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
  })

  test('a second click while the request is in flight sends once', async () => {
    let finish: (v: unknown) => void = () => undefined
    responses['/api/leaf-tickets/t1/void'] = [() => new Promise((resolve) => (finish = resolve))]
    render(<TodayTickets revision={0} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    expect(screen.getByRole('button', { name: 'Xác nhận huỷ' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    finish(pending202('p-1'))
    await screen.findByText(PENDING)
    expect(posts.map((p) => p.url)).toEqual(['/api/leaf-tickets/t1/void'])
  })

  test('REAUTH_REQUIRED opens the sign-in dialog; the request is not recorded and the reason stays', async () => {
    responses['/api/leaf-tickets/t1/void'] = [reauthRequired]
    render(<TodayTickets revision={0} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Huỷ phiếu HTX-PC-20261128-001' }))
    fireEvent.change(screen.getByLabelText('Lý do huỷ'), { target: { value: 'Nhập sai số kg' } })
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận huỷ' }))
    const dialog = await screen.findByRole('dialog', { name: REAUTH_TITLE })
    expect(within(dialog).getByRole('button', { name: 'Đăng nhập lại' })).toBeInTheDocument()
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Để sau' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: REAUTH_TITLE })).not.toBeInTheDocument())
    expect(screen.getByLabelText('Lý do huỷ')).toHaveValue('Nhập sai số kg')
  })
})

const period = { id: 'p1', code: 'HTX-QT-2026', date_from: '2026-11-01', date_to: '2026-11-30', status: 'CLOSED', closed_by_name: 'Giám đốc' }
const totals = { households: 2, leaf_amount_vnd: '2000000', advances_vnd: '500000', payable_vnd: '1500000', debt_out_vnd: '0' }
const line = (id: string, name: string, payable: string, paidAt: string | null = null) => ({
  id, household_id: id, household_name: name, leaf_net_kg: 100, leaf_amount_vnd: '1500000', advances_vnd: '500000', debt_in_vnd: '0', payable_vnd: payable,
  debt_out_vnd: '0', paid_at: paidAt, payment_method: null, payment_ref: null, has_bank_account: true,
})
let lines: ReturnType<typeof line>[]

describe('SettlementPeriodView: a payout sent to the second person', () => {
  beforeEach(() => {
    lines = [line('l1', 'Nguyễn Văn A', '1000000'), line('l2', 'Trần Thị B', '500000')]
  })

  test('202 marks that line as waiting, other lines keep their Ghi đã trả button', async () => {
    responses['/api/settlements/p1/lines/l1/payout'] = [() => pending202('p-2')]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" />)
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
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Rút yêu cầu chi trả Nguyễn Văn A' }))
    await waitFor(() => expect(screen.queryByText(PENDING)).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' })).toBeInTheDocument()
  })

  test('a 409 REQUEST_ALREADY_OPEN shows the server message in the payout dialog', async () => {
    responses['/api/settlements/p1/lines/l1/payout'] = [() => refused(409, 'REQUEST_ALREADY_OPEN', 'Đã có một đề nghị chi trả dòng này đang chờ người khác duyệt.')]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Đã có một đề nghị chi trả dòng này đang chờ người khác duyệt.')
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
  })

  test('a line paid after the request is answered shows Đã trả, not the waiting text', async () => {
    lines = [line('l1', 'Nguyễn Văn A', '1000000', '2026-12-01T00:00:00Z'), line('l2', 'Trần Thị B', '500000')]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" />)
    await screen.findByText(/Đã trả/)
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
  })

  test('REAUTH_REQUIRED on a payout still opens the sign-in dialog and records nothing', async () => {
    responses['/api/settlements/p1/lines/l1/payout'] = [reauthRequired]
    render(<SettlementPeriodView periodId="p1" canClose={false} basePath="/accountant" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Ghi đã trả Nguyễn Văn A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ghi đã trả' }))
    expect(await screen.findByRole('dialog', { name: REAUTH_TITLE })).toBeInTheDocument()
    expect(screen.queryByText(PENDING)).not.toBeInTheDocument()
  })
})
