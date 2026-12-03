// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import userEvent from '@testing-library/user-event'
import { signIn, useSession } from 'next-auth/react'
import { HouseholdBankSection } from '@/components/features/ledger/HouseholdBankSection'

jest.mock('@/components/features/weighing/HouseholdSearch', () => ({
  HouseholdSearch: ({ onSelect }: { onSelect: (h: unknown) => void }) => (
    <button type="button" onClick={() => onSelect({ id: 'h1', name: 'Hộ thử' })}>Chọn hộ thử</button>
  ),
}))

const DRAFT_KEY = 'opentea.money-reauth.bank.user-a'
const NOTICE = 'Đã xác nhận lại. Anh/chị kiểm tra thông tin rồi bấm lưu lần nữa.'
const FIELDS = { bin: '970436', account: '1234567', accountName: 'NGUYEN A' }

let fetchMock: jest.Mock
let putResponses: (() => unknown)[]

const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data })
const fail = (status: number, error: object) => ({ ok: false, status, json: async () => ({ error }) })
const reauthRequired = () => fail(401, { code: 'REAUTH_REQUIRED', message: 'Vui lòng đăng nhập lại để thực hiện thao tác tiền.' })
const puts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
const drafts = () => Object.keys(sessionStorage).filter(key => key.startsWith('opentea.money-reauth.'))

beforeEach(() => {
  sessionStorage.clear()
  window.history.replaceState({}, '', '/accountant/inputs')
  jest.clearAllMocks()
  ;(useSession as jest.Mock).mockReturnValue({ data: { user: { id: 'user-a' } }, status: 'authenticated' })
  putResponses = []
  fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/banks') return ok({ data: [{ bin: '970436', name: 'Vietcombank' }] })
    if (url === '/api/households/h1/bank' && init?.method === 'PUT') return putResponses.shift()!()
    if (url === '/api/households/h1/bank') return ok({ data: null })
    return { ok: false, status: 404, json: async () => ({}) }
  })
  global.fetch = fetchMock as unknown as typeof fetch
})

async function fillAndSave() {
  fireEvent.click(await screen.findByRole('button', { name: 'Chọn hộ thử' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu tài khoản' })).toBeEnabled())
  await userEvent.selectOptions(screen.getByRole('combobox'), '970436')
  const [account, name] = screen.getAllByRole('textbox')
  await userEvent.type(account, '1234567')
  await userEvent.type(name, 'NGUYEN A')
  fireEvent.click(screen.getByRole('button', { name: 'Lưu tài khoản' }))
}

test('a REAUTH_REQUIRED answer opens the dialog and the typed values stay in the form', async () => {
  putResponses.push(reauthRequired)
  render(<HouseholdBankSection managerView={false} />)
  await fillAndSave()
  expect(await screen.findByRole('dialog', { name: 'Xác nhận lại danh tính' })).toBeInTheDocument()
  expect(screen.getByRole('combobox')).toHaveValue('970436')
  expect(screen.getAllByRole('textbox')[0]).toHaveValue('1234567')
  expect(screen.getAllByRole('textbox')[1]).toHaveValue('NGUYEN A')
})

test('any other refusal keeps its own message and does not open the dialog', async () => {
  putResponses.push(() => fail(401, { code: 'UNAUTHORIZED', message: 'Phiên đã hết hạn.' }))
  render(<HouseholdBankSection managerView={false} />)
  await fillAndSave()
  expect(await screen.findByRole('alert')).toHaveTextContent('Phiên đã hết hạn.')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('a 422 refusal keeps its own message and does not open the dialog', async () => {
  putResponses.push(() => fail(422, { code: 'VALIDATION', message: 'Tài khoản không hợp lệ.' }))
  render(<HouseholdBankSection managerView={false} />)
  await fillAndSave()
  expect(await screen.findByRole('alert')).toHaveTextContent('Tài khoản không hợp lệ.')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('"Để sau" closes the dialog, keeps the values and leaves no draft', async () => {
  putResponses.push(reauthRequired)
  render(<HouseholdBankSection managerView={false} />)
  await fillAndSave()
  fireEvent.click(await screen.findByRole('button', { name: 'Để sau' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getAllByRole('textbox')[0]).toHaveValue('1234567')
  expect(drafts()).toEqual([])
})

test('"Đăng nhập lại" saves the draft and asks Keycloak for a fresh login that returns to this page', async () => {
  putResponses.push(reauthRequired)
  render(<HouseholdBankSection managerView={false} />)
  await fillAndSave()
  fireEvent.click(await screen.findByRole('button', { name: 'Đăng nhập lại' }))
  await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1))
  expect(signIn).toHaveBeenCalledWith('keycloak', { callbackUrl: '/accountant/inputs' }, { prompt: 'login', max_age: '0' })
  expect(JSON.parse(sessionStorage.getItem(DRAFT_KEY)!).fields).toEqual({ household: { id: 'h1', name: 'Hộ thử' }, fields: FIELDS })
  expect(puts()).toHaveLength(1)
})

test('a fresh draft after the sign-in restores the household and the fields, shows the notice and sends no request', async () => {
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ user: 'user-a', at: Date.now(), fields: { household: { id: 'h1', name: 'Hộ thử' }, fields: FIELDS } }))
  render(<HouseholdBankSection managerView={false} />)
  expect(await screen.findByRole('status')).toHaveTextContent(NOTICE)
  await waitFor(() => expect(screen.getByRole('combobox')).toHaveValue('970436'))
  expect(screen.getAllByRole('textbox')[0]).toHaveValue('1234567')
  expect(screen.getAllByRole('textbox')[1]).toHaveValue('NGUYEN A')
  expect(drafts()).toEqual([])
  expect(puts()).toHaveLength(0)
})

test('a draft older than 10 minutes is ignored and deleted', async () => {
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ user: 'user-a', at: Date.now() - 11 * 60 * 1000, fields: { household: { id: 'h1', name: 'Hộ thử' }, fields: FIELDS } }))
  render(<HouseholdBankSection managerView={false} />)
  await screen.findByRole('button', { name: 'Chọn hộ thử' })
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  expect(drafts()).toEqual([])
})

test('a draft of another signed-in user is never restored', async () => {
  sessionStorage.setItem('opentea.money-reauth.bank.user-b', JSON.stringify({ user: 'user-b', at: Date.now(), fields: { household: { id: 'h1', name: 'Hộ thử' }, fields: FIELDS } }))
  render(<HouseholdBankSection managerView={false} />)
  await screen.findByRole('button', { name: 'Chọn hộ thử' })
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  expect(puts()).toHaveLength(0)
})

test('a failed sign-in shows the error inside the dialog and keeps the draft', async () => {
  putResponses.push(reauthRequired)
  ;(signIn as jest.Mock).mockRejectedValueOnce(new Error('network'))
  render(<HouseholdBankSection managerView={false} />)
  await fillAndSave()
  fireEvent.click(await screen.findByRole('button', { name: 'Đăng nhập lại' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Không chuyển được sang trang đăng nhập. Vui lòng thử lại.')
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  expect(drafts()).toEqual([DRAFT_KEY])
})

test('a saved account with no re-authentication shows the saved line and no dialog', async () => {
  putResponses.push(() => ok({ data: { bank_name: 'Vietcombank', account_masked: '****4567' } }))
  render(<HouseholdBankSection managerView={false} />)
  await fillAndSave()
  expect(await screen.findByRole('status')).toHaveTextContent('Đã lưu: Vietcombank · ****4567')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

test('a missing bank stays a local validation message with no request', async () => {
  render(<HouseholdBankSection managerView={false} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Chọn hộ thử' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu tài khoản' })).toBeEnabled())
  fireEvent.click(screen.getByRole('button', { name: 'Lưu tài khoản' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Chọn ngân hàng.')
  expect(puts()).toHaveLength(0)
})

test('the dialog names its body text with aria-describedby', async () => {
  putResponses.push(reauthRequired)
  render(<HouseholdBankSection managerView={false} />)
  await fillAndSave()
  const dialog = await screen.findByRole('dialog', { name: 'Xác nhận lại danh tính' })
  const body = document.getElementById(dialog.getAttribute('aria-describedby')!)
  expect(body).toHaveTextContent('Thao tác liên quan đến tiền cần anh/chị đăng nhập lại trong vòng 15 phút gần nhất.')
})

test('Escape and the close button do nothing while the sign-in starts, so the draft survives', async () => {
  putResponses.push(reauthRequired)
  ;(signIn as jest.Mock).mockReturnValueOnce(new Promise(() => {}))
  render(<HouseholdBankSection managerView={false} />)
  await fillAndSave()
  fireEvent.click(await screen.findByRole('button', { name: 'Đăng nhập lại' }))
  await waitFor(() => expect(signIn).toHaveBeenCalledTimes(1))
  fireEvent.keyDown(window, { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: 'Đóng' }))
  expect(screen.getByRole('dialog', { name: 'Xác nhận lại danh tính' })).toBeInTheDocument()
  expect(drafts()).toEqual([DRAFT_KEY])
})

test('a draft of another user is deleted when the bank section mounts', async () => {
  sessionStorage.setItem('opentea.money-reauth.bank.user-b', JSON.stringify({ user: 'user-b', at: Date.now(), fields: { household: { id: 'h1', name: 'Hộ thử' }, fields: FIELDS } }))
  sessionStorage.setItem('opentea.money-reauth.payout.user-b.p1', '{broken')
  render(<HouseholdBankSection managerView={false} />)
  await screen.findByRole('button', { name: 'Chọn hộ thử' })
  expect(drafts()).toEqual([])
})
