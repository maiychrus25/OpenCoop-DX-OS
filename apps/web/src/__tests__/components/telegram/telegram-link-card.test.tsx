// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { readFileSync } from 'fs'
import path from 'path'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { TelegramLinkCard } from '@/components/features/telegram/TelegramLinkCard'

const ok = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => ({ data }) })
const NOTICE = 'Một phần tin nhắn trò chuyện của bạn chưa được xóa vì dữ liệu đang bị phong tỏa pháp lý.'
const FAILED = 'Không thể gỡ liên kết lúc này.'
type DeleteAnswer = { ok: true; body: unknown } | { ok: false }

/** Each DELETE takes the next answer; `stayLinked` keeps the status on "linked" after a successful DELETE. */
function mockApi(deletes: DeleteAnswer[], stayLinked: boolean) {
  const queue = [...deletes]
  let linkedNow = true
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/telegram/status') return ok({ configured: true, linked: linkedNow, group_linked: false })
    if (url === '/api/telegram/link' && init?.method === 'POST') return ok({ url: 'https://t.me/example_bot?start=abc' }, 201)
    if (url === '/api/telegram/group-link' && init?.method === 'POST') return ok({ command: '/link_example' }, 201)
    if (url === '/api/telegram/link' && init?.method === 'DELETE') {
      const answer = queue.shift() ?? { ok: true, body: { unlinked: true } }
      if (!answer.ok) return { ok: false, status: 500, json: async () => ({ error: { message: FAILED } }) }
      if (!stayLinked) linkedNow = false
      return ok(answer.body)
    }
    return ok({}, 404)
  }) as unknown as typeof fetch
}

describe('TelegramLinkCard unlink notice', () => {
  it.each(['farmer', 'manager'] as const)('shows the server sentence verbatim in a status region after unlinking (%s)', async (role) => {
    mockApi([{ ok: true, body: { unlinked: true, notice: NOTICE } }], false)
    render(<TelegramLinkCard role={role} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(NOTICE))
  })

  it('keeps the notice after the status is read again', async () => {
    mockApi([{ ok: true, body: { unlinked: true, notice: NOTICE } }], false)
    render(<TelegramLinkCard role="farmer" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByRole('button', { name: 'Kết nối Telegram' })).toBeInTheDocument()
    expect(screen.getByRole('status').textContent).toBe(NOTICE)
  })

  it('leaves the status region empty when the unlink answer has no notice, beside the description', async () => {
    mockApi([{ ok: true, body: { unlinked: true } }], false)
    render(<TelegramLinkCard role="farmer" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByRole('button', { name: 'Kết nối Telegram' })).toBeInTheDocument()
    const status = screen.getByRole('status')
    const description = screen.getByText(/Nhận thông báo của HTX qua Telegram/)
    expect(status.textContent).toBe('')
    expect(description.nextElementSibling).toBe(status)
    expect(status.parentElement).toBe(description.parentElement)
  })

  it.each([[''], [42]])('ignores a notice that is not a non-empty string (%p)', async (notice) => {
    mockApi([{ ok: true, body: { unlinked: true, notice } }], false)
    render(<TelegramLinkCard role="farmer" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByRole('button', { name: 'Kết nối Telegram' })).toBeInTheDocument()
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('shows no notice when the unlink fails, and keeps the error path', async () => {
    mockApi([{ ok: false }], true)
    render(<TelegramLinkCard role="farmer" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILED)
    expect(screen.getByRole('status').textContent).toBe('')
    expect(screen.getByRole('button', { name: 'Gỡ liên kết' })).toBeInTheDocument()
  })

  it('clears the notice when the user starts a new connection', async () => {
    mockApi([{ ok: true, body: { unlinked: true, notice: NOTICE } }], false)
    render(<TelegramLinkCard role="farmer" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByRole('button', { name: 'Kết nối Telegram' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(NOTICE))
    fireEvent.click(screen.getByRole('button', { name: 'Kết nối Telegram' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(''))
  })

  it('clears the notice when a later unlink answers without one', async () => {
    mockApi([{ ok: true, body: { unlinked: true, notice: NOTICE } }, { ok: true, body: { unlinked: true } }], true)
    render(<TelegramLinkCard role="farmer" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(NOTICE))
    fireEvent.click(screen.getByRole('button', { name: 'Gỡ liên kết' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(''))
  })

  it('keeps the sentence when the re-read after unlinking fails', async () => {
    let statusReads = 0
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/telegram/status') {
        statusReads += 1
        return statusReads === 1 ? ok({ configured: true, linked: true, group_linked: false }) : ok({}, 500)
      }
      if (url === '/api/telegram/link' && init?.method === 'DELETE') return ok({ unlinked: true, notice: NOTICE })
      return ok({}, 404)
    }) as unknown as typeof fetch
    render(<TelegramLinkCard role="farmer" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByText('Không thể tải dữ liệu. Vui lòng thử lại sau.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(NOTICE))
  })

  it('clears the notice when a second unlink fails, and shows the error', async () => {
    mockApi([{ ok: true, body: { unlinked: true, notice: NOTICE } }, { ok: false }], true)
    render(<TelegramLinkCard role="farmer" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(NOTICE))
    fireEvent.click(screen.getByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILED)
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('clears a shown notice when the manager asks for a group code', async () => {
    mockApi([{ ok: true, body: { unlinked: true, notice: NOTICE } }], true)
    render(<TelegramLinkCard role="manager" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(NOTICE))
    fireEvent.click(screen.getByRole('button', { name: 'Tạo lệnh cho nhóm' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(''))
  })

  it('uses no dangerouslySetInnerHTML, browser storage or console', () => {
    const source = readFileSync(path.resolve(__dirname, '../../../components/features/telegram/TelegramLinkCard.tsx'), 'utf8')
    expect(source).not.toMatch(/dangerouslySetInnerHTML|localStorage|sessionStorage|document\.cookie|console\./)
  })
})
