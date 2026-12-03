// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import userEvent from '@testing-library/user-event'
import { signIn, useSession } from 'next-auth/react'
import { SettlementPeriodView } from '@/components/features/ledger/SettlementPeriodView'

const period = { id: 'p1', code: 'HTX-QT-20261101-20261130', date_from: '2026-11-01', date_to: '2026-11-30', status: 'DRAFT', created_by_name: 'Kế toán', closed_by_name: null, closed_at: null }
const totals = { households: 2, leaf_amount_vnd: '2000000', advances_vnd: '500000', payable_vnd: '1500000', debt_out_vnd: '0' }
const lines = [
  { household_id: 'h1', household_name: 'Nguyễn Văn A', leaf_net_kg: 100, leaf_amount_vnd: '1500000', advances_vnd: '500000', debt_in_vnd: '0', payable_vnd: '1000000', debt_out_vnd: '0', paid_at: null, payment_method: null, payment_ref: null, has_bank_account: true },
  { household_id: 'h2', household_name: 'Trần Thị B', leaf_net_kg: 50, leaf_amount_vnd: '500000', advances_vnd: '0', debt_in_vnd: '0', payable_vnd: '500000', debt_out_vnd: '0', paid_at: null, payment_method: null, payment_ref: null, has_bank_account: true },
]
const CLOSE_KEY = 'opentea.money-reauth.close.user-a.p1'
const PAYOUT_KEY = 'opentea.money-reauth.payout.user-a.p1'
const CLOSE_NOTICE = 'Đã xác nhận lại. Anh/chị kiểm tra thông tin rồi bấm xác nhận lần nữa.'
const REAUTH_TITLE = 'Xác nhận lại danh tính'

let closed: boolean
let h2Paid: boolean
let posts: { url: string; body: any }[]
let responses: Record<string, (() => unknown)[]>
let fetchMock: jest.Mock

const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
const reauthRequired = () => ({ ok: false, status: 401, json: async () => ({ error: { code: 'REAUTH_REQUIRED', message: 'Vui lòng đăng nhập lại để thực hiện thao tác tiền.' } }) })
const drafts = () => Object.keys(sessionStorage).filter(key => key.startsWith('opentea.money-reauth.'))

beforeEach(() => {
  sessionStorage.clear()
  window.history.replaceState({}, '', '/manager/settlements/p1')
  jest.clearAllMocks()
  ;(useSession as jest.Mock).mockReturnValue({ data: { user: { id: 'user-a' } }, status: 'authenticated' })
  closed = false
  h2Paid = false
  posts = []
  responses = {}
  fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    if (url === '/api/settlements/p1' && method === 'GET') {
      if (!closed) return ok({ data: { period, lines: lines.map(l => ({ ...l, id: null })), totals } })
      return ok({ data: { period: { ...period, status: 'CLOSED', closed_by_name: 'Giám đốc' }, lines: lines.map(l => ({ ...l, id: 'l' + l.household_id, paid_at: h2Paid && l.household_id === 'h2' ? '2026-12-01T00:00:00Z' : l.paid_at })), totals } })
    }
    if (method === 'POST') {
      posts.push({ url, body })
      const next = responses[url]?.shift()
      if (next) return next() as any
      closed = true
      return ok({ data: {} })
    }
    return { ok: false, status: 404, json: async () => ({}) }
  })
  global.fetch = fetchMock as unknown as typeof fetch
})

async function openClose() {
  render(<SettlementPeriodView periodId="p1" canClose basePath="/manager" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Chốt kỳ' }))
  return screen.getByRole('dialog', { name: 'Xác nhận chốt kỳ' })
}

async function openPayout() {
  closed = true
  render(<SettlementPeriodView periodId="p1" canClose basePath="/manager" />)
  fireEvent.click(await screen.findByRole('button', { name: 'Ghi đã trả Trần Thị B' }))
  return screen.getByRole('dialog', { name: 'Ghi đã trả' })
}

test('a close refused with REAUTH_REQUIRED opens the dialog and the confirmation stays open', async () => {
  responses['/api/settlements/p1/close'] = [reauthRequired]
  const confirm = await openClose()
  fireEvent.click(within(confirm).getByRole('button', { name: 'Xác nhận chốt kỳ' }))
  expect(await screen.findByRole('dialog', { name: REAUTH_TITLE })).toBeInTheDocument()
  expect(screen.getByRole('dialog', { name: 'Xác nhận chốt kỳ' })).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('"Để sau" closes the dialog only, keeps the confirmation and leaves no draft', async () => {
  responses['/api/settlements/p1/close'] = [reauthRequired]
  const confirm = await openClose()
  fireEvent.click(within(confirm).getByRole('button', { name: 'Xác nhận chốt kỳ' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Để sau' }))
  expect(screen.queryByRole('dialog', { name: REAUTH_TITLE })).not.toBeInTheDocument()
  expect(screen.getByRole('dialog', { name: 'Xác nhận chốt kỳ' })).toBeInTheDocument()
  expect(drafts()).toEqual([])
})

test('Escape with the dialog open closes only the dialog', async () => {
  responses['/api/settlements/p1/close'] = [reauthRequired]
  const confirm = await openClose()
  fireEvent.click(within(confirm).getByRole('button', { name: 'Xác nhận chốt kỳ' }))
  await screen.findByRole('dialog', { name: REAUTH_TITLE })
  fireEvent.keyDown(window, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog', { name: REAUTH_TITLE })).not.toBeInTheDocument())
  expect(screen.getByRole('dialog', { name: 'Xác nhận chốt kỳ' })).toBeInTheDocument()
})

test('"Đăng nhập lại" on a close keeps a draft that only says the confirmation was open, and asks Keycloak to sign in again', async () => {
  window.history.replaceState({}, '', '/manager/settlements/p1')
  responses['/api/settlements/p1/close'] = [reauthRequired]
  const confirm = await openClose()
  fireEvent.click(within(confirm).getByRole('button', { name: 'Xác nhận chốt kỳ' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Đăng nhập lại' }))
  await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1))
  expect(signIn).toHaveBeenCalledWith('keycloak', { callbackUrl: '/manager/settlements/p1' }, { prompt: 'login', max_age: '0' })
  expect(JSON.parse(sessionStorage.getItem(CLOSE_KEY)!).fields).toEqual({})
  expect(posts.filter(p => p.url.endsWith('/close'))).toHaveLength(1)
})

test('back from the sign-in, the confirmation opens with the notice and no close is sent', async () => {
  sessionStorage.setItem(CLOSE_KEY, JSON.stringify({ user: 'user-a', at: Date.now(), fields: {} }))
  render(<SettlementPeriodView periodId="p1" canClose basePath="/manager" />)
  const confirm = await screen.findByRole('dialog', { name: 'Xác nhận chốt kỳ' })
  expect(within(confirm).getByRole('status')).toHaveTextContent(CLOSE_NOTICE)
  expect(drafts()).toEqual([])
  expect(posts).toHaveLength(0)
})

test('a payout refused with REAUTH_REQUIRED opens the dialog and the payout keeps its method and reference', async () => {
  responses['/api/settlements/p1/lines/lh2/payout'] = [reauthRequired]
  const payout = await openPayout()
  await userEvent.selectOptions(within(payout).getByRole('combobox'), 'CASH')
  await userEvent.type(within(payout).getByRole('textbox'), 'MT-9')
  fireEvent.click(within(payout).getByRole('button', { name: 'Ghi đã trả' }))
  expect(await screen.findByRole('dialog', { name: REAUTH_TITLE })).toBeInTheDocument()
  const still = screen.getByRole('dialog', { name: 'Ghi đã trả' })
  expect(within(still).getByRole('combobox')).toHaveValue('CASH')
  expect(within(still).getByRole('textbox')).toHaveValue('MT-9')
})

test('"Đăng nhập lại" on a payout keeps the line, the method and the reference in the draft', async () => {
  responses['/api/settlements/p1/lines/lh2/payout'] = [reauthRequired]
  const payout = await openPayout()
  await userEvent.selectOptions(within(payout).getByRole('combobox'), 'CASH')
  await userEvent.type(within(payout).getByRole('textbox'), 'MT-9')
  fireEvent.click(within(payout).getByRole('button', { name: 'Ghi đã trả' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Đăng nhập lại' }))
  await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1))
  expect(JSON.parse(sessionStorage.getItem(PAYOUT_KEY)!).fields).toEqual({ lineId: 'lh2', method: 'CASH', ref: 'MT-9' })
})

test('back from the sign-in, the payout reopens on its line with the method, the reference and the notice, and sends nothing', async () => {
  sessionStorage.setItem(PAYOUT_KEY, JSON.stringify({ user: 'user-a', at: Date.now(), fields: { lineId: 'lh2', method: 'CASH', ref: 'MT-9' } }))
  closed = true
  render(<SettlementPeriodView periodId="p1" canClose basePath="/manager" />)
  const payout = await screen.findByRole('dialog', { name: 'Ghi đã trả' })
  expect(within(payout).getByText('Trần Thị B: 500.000 đ')).toBeInTheDocument()
  expect(within(payout).getByRole('combobox')).toHaveValue('CASH')
  expect(within(payout).getByRole('textbox')).toHaveValue('MT-9')
  expect(within(payout).getByRole('status')).toHaveTextContent(CLOSE_NOTICE)
  expect(drafts()).toEqual([])
  expect(posts).toHaveLength(0)
})

test('a stale close draft is ignored and deleted', async () => {
  sessionStorage.setItem(CLOSE_KEY, JSON.stringify({ user: 'user-a', at: Date.now() - 11 * 60 * 1000, fields: {} }))
  render(<SettlementPeriodView periodId="p1" canClose basePath="/manager" />)
  await screen.findByRole('button', { name: 'Chốt kỳ' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(drafts()).toEqual([])
})

test('a close refused with another 4xx keeps its message, opens no dialog and leaves no draft', async () => {
  responses['/api/settlements/p1/close'] = [() => ({ ok: false, status: 403, json: async () => ({ error: { code: 'FORBIDDEN', message: 'Bạn không có quyền chốt kỳ.' } }) })]
  const confirm = await openClose()
  fireEvent.click(within(confirm).getByRole('button', { name: 'Xác nhận chốt kỳ' }))
  expect(await within(confirm).findByRole('alert')).toHaveTextContent('Bạn không có quyền chốt kỳ.')
  expect(screen.queryByRole('dialog', { name: REAUTH_TITLE })).not.toBeInTheDocument()
  expect(drafts()).toEqual([])
})

test('a close whose sign-in fails shows the error in the dialog and keeps the draft', async () => {
  responses['/api/settlements/p1/close'] = [reauthRequired]
  ;(signIn as jest.Mock).mockRejectedValueOnce(new Error('network'))
  const confirm = await openClose()
  fireEvent.click(within(confirm).getByRole('button', { name: 'Xác nhận chốt kỳ' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Đăng nhập lại' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Không chuyển được sang trang đăng nhập. Vui lòng thử lại.')
  expect(screen.getByRole('dialog', { name: REAUTH_TITLE })).toBeInTheDocument()
  expect(drafts()).toEqual([CLOSE_KEY])
})

test('a payout refused with another 4xx keeps its message and opens no dialog', async () => {
  responses['/api/settlements/p1/lines/lh2/payout'] = [() => ({ ok: false, status: 409, json: async () => ({ error: { code: 'ALREADY_PAID', message: 'Dòng này đã được trả.' } }) })]
  const payout = await openPayout()
  fireEvent.click(within(payout).getByRole('button', { name: 'Ghi đã trả' }))
  expect(await within(payout).findByRole('alert')).toHaveTextContent('Dòng này đã được trả.')
  expect(screen.queryByRole('dialog', { name: REAUTH_TITLE })).not.toBeInTheDocument()
  expect(drafts()).toEqual([])
})

test('"Để sau" on a payout closes the dialog only, keeps the payout and leaves no draft', async () => {
  responses['/api/settlements/p1/lines/lh2/payout'] = [reauthRequired]
  const payout = await openPayout()
  fireEvent.click(within(payout).getByRole('button', { name: 'Ghi đã trả' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Để sau' }))
  expect(screen.queryByRole('dialog', { name: REAUTH_TITLE })).not.toBeInTheDocument()
  expect(screen.getByRole('dialog', { name: 'Ghi đã trả' })).toBeInTheDocument()
  expect(drafts()).toEqual([])
})

test('a payout whose sign-in fails shows the error in the dialog and keeps the draft', async () => {
  responses['/api/settlements/p1/lines/lh2/payout'] = [reauthRequired]
  ;(signIn as jest.Mock).mockRejectedValueOnce(new Error('network'))
  const payout = await openPayout()
  fireEvent.click(within(payout).getByRole('button', { name: 'Ghi đã trả' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Đăng nhập lại' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Không chuyển được sang trang đăng nhập. Vui lòng thử lại.')
  expect(drafts()).toEqual([PAYOUT_KEY])
})

test('the payout sign-in asks Keycloak for a fresh login and returns to this period', async () => {
  responses['/api/settlements/p1/lines/lh2/payout'] = [reauthRequired]
  const payout = await openPayout()
  fireEvent.click(within(payout).getByRole('button', { name: 'Ghi đã trả' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Đăng nhập lại' }))
  await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1))
  expect(signIn).toHaveBeenCalledWith('keycloak', { callbackUrl: '/manager/settlements/p1' }, { prompt: 'login', max_age: '0' })
})

test('a stale payout draft is ignored and deleted without a request', async () => {
  sessionStorage.setItem(PAYOUT_KEY, JSON.stringify({ user: 'user-a', at: Date.now() - 11 * 60 * 1000, fields: { lineId: 'lh2', method: 'CASH', ref: 'MT-9' } }))
  closed = true
  render(<SettlementPeriodView periodId="p1" canClose basePath="/manager" />)
  await screen.findByRole('button', { name: 'Ghi đã trả Trần Thị B' })
  expect(screen.queryByRole('dialog', { name: 'Ghi đã trả' })).not.toBeInTheDocument()
  expect(drafts()).toEqual([])
  expect(posts).toHaveLength(0)
})

test('a payout draft for a line paid in the meantime is deleted and reopens nothing', async () => {
  sessionStorage.setItem(PAYOUT_KEY, JSON.stringify({ user: 'user-a', at: Date.now(), fields: { lineId: 'lh2', method: 'CASH', ref: 'MT-9' } }))
  closed = true
  h2Paid = true
  render(<SettlementPeriodView periodId="p1" canClose basePath="/manager" />)
  await screen.findByText('Đã chốt')
  expect(screen.queryByRole('dialog', { name: 'Ghi đã trả' })).not.toBeInTheDocument()
  expect(drafts()).toEqual([])
  expect(posts).toHaveLength(0)
})

test('drafts of another user are deleted when the period mounts, and a fresh draft of the same user for another period is kept', async () => {
  const otherPeriodKey = 'opentea.money-reauth.payout.user-a.p2'
  sessionStorage.setItem('opentea.money-reauth.payout.user-b.p1', JSON.stringify({ user: 'user-b', at: Date.now(), fields: { lineId: 'lh2', method: 'CASH', ref: '' } }))
  sessionStorage.setItem('opentea.money-reauth.close.user-b.p1', '{broken')
  sessionStorage.setItem(otherPeriodKey, JSON.stringify({ user: 'user-a', at: Date.now(), fields: { lineId: 'lh9', method: 'TRANSFER', ref: '' } }))
  render(<SettlementPeriodView periodId="p1" canClose basePath="/manager" />)
  await screen.findByRole('button', { name: 'Chốt kỳ' })
  expect(drafts()).toEqual([otherPeriodKey])
  expect(JSON.parse(sessionStorage.getItem(otherPeriodKey)!).fields).toEqual({ lineId: 'lh9', method: 'TRANSFER', ref: '' })
})
