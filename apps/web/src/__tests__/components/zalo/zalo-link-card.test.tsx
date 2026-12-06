// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { readFileSync } from 'fs'
import path from 'path'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { ZaloLinkCard } from '@/components/features/zalo/ZaloLinkCard'

const ok = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => ({ data }) })
let linked = false
let available = true

beforeEach(() => {
  linked = false
  available = true
  Object.assign(navigator, { clipboard: { writeText: jest.fn(async () => undefined) } })
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/zalo/link/status') return ok({ linked, linked_at: linked ? '2026-12-01T03:00:00.000Z' : null, available })
    if (url === '/api/zalo/link' && init?.method === 'POST') return ok({ code: 'AbCdEfGhIjKlMnOp', expires_at: '2026-12-01T03:10:00.000Z' }, 201)
    if (url === '/api/zalo/link' && init?.method === 'DELETE') { linked = false; return ok({ unlinked: true }) }
    return ok({}, 404)
  }) as unknown as typeof fetch
})

describe('ZaloLinkCard', () => {
  it('shows the code once it is asked for, copies it and says it is single use', async () => {
    render(<ZaloLinkCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Lấy mã kết nối' }))
    expect(await screen.findByText('AbCdEfGhIjKlMnOp')).toBeInTheDocument()
    expect(screen.getByText(/dùng một lần, hết hạn sau 10 phút/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Sao chép' }))
    expect(await screen.findByRole('button', { name: 'Đã sao chép' })).toBeInTheDocument()
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('AbCdEfGhIjKlMnOp')
  })

  it('offers to unlink when linked, and shows the load error when the status cannot be read', async () => {
    linked = true
    const { unmount } = render(<ZaloLinkCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByRole('button', { name: 'Lấy mã kết nối' })).toBeInTheDocument()
    unmount()
    ;(global.fetch as jest.Mock).mockImplementation(async () => ok({}, 500))
    render(<ZaloLinkCard />)
    expect(await screen.findByLabelText('Kết nối Zalo')).toBeInTheDocument()
  })

  it('renders nothing while inbound is unavailable, and never says the OA belongs to the cooperative', async () => {
    available = false
    const { container } = render(<ZaloLinkCard />)
    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(container).toBeEmptyDOMElement()
  })

  it('names the platform OA in its copy', async () => {
    render(<ZaloLinkCard />)
    expect(await screen.findByText(/Zalo OA của nền tảng/)).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('OA của HTX')
  })
})

const NOTICE = 'Một phần tin nhắn trò chuyện của bạn chưa được xóa vì dữ liệu đang bị phong tỏa pháp lý.'
const FAILED = 'Không thể gỡ liên kết lúc này.'
type DeleteAnswer = { ok: true; body: unknown } | { ok: false }

/** Each DELETE takes the next answer; `stayLinked` keeps the status on "linked" after a successful DELETE. */
function mockApi(deletes: DeleteAnswer[], stayLinked: boolean) {
  const queue = [...deletes]
  let linkedNow = true
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/zalo/link/status') return ok({ linked: linkedNow, linked_at: null, available: true })
    if (url === '/api/zalo/link' && init?.method === 'POST') return ok({ code: 'AbCdEfGhIjKlMnOp', expires_at: '2026-12-01T03:10:00.000Z' }, 201)
    if (url === '/api/zalo/link' && init?.method === 'DELETE') {
      const answer = queue.shift() ?? { ok: true, body: { unlinked: true } }
      if (!answer.ok) return { ok: false, status: 500, json: async () => ({ error: { message: FAILED } }) }
      if (!stayLinked) linkedNow = false
      return ok(answer.body)
    }
    return ok({}, 404)
  }) as unknown as typeof fetch
}

describe('ZaloLinkCard unlink notice', () => {
  it('shows the server sentence verbatim in a status region after unlinking', async () => {
    mockApi([{ ok: true, body: { unlinked: true, notice: NOTICE } }], false)
    render(<ZaloLinkCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(NOTICE))
  })

  it('keeps the notice after the status is read again', async () => {
    mockApi([{ ok: true, body: { unlinked: true, notice: NOTICE } }], false)
    render(<ZaloLinkCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByRole('button', { name: 'Lấy mã kết nối' })).toBeInTheDocument()
    expect(screen.getByRole('status').textContent).toBe(NOTICE)
  })

  it('leaves the status region empty when the unlink answer has no notice, beside the description', async () => {
    mockApi([{ ok: true, body: { unlinked: true } }], false)
    render(<ZaloLinkCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByRole('button', { name: 'Lấy mã kết nối' })).toBeInTheDocument()
    const status = screen.getByRole('status')
    const description = screen.getByText(/Lấy mã, rồi gửi mã đó/)
    expect(status.textContent).toBe('')
    expect(description.nextElementSibling).toBe(status)
    expect(status.parentElement).toBe(description.parentElement)
  })

  it.each([[''], [42]])('ignores a notice that is not a non-empty string (%p)', async (notice) => {
    mockApi([{ ok: true, body: { unlinked: true, notice } }], false)
    render(<ZaloLinkCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByRole('button', { name: 'Lấy mã kết nối' })).toBeInTheDocument()
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('shows no notice when the unlink fails, and keeps the error path', async () => {
    mockApi([{ ok: false }], true)
    render(<ZaloLinkCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILED)
    expect(screen.getByRole('status').textContent).toBe('')
    expect(screen.getByRole('button', { name: 'Gỡ liên kết' })).toBeInTheDocument()
  })

  it('clears the notice when the user asks for a new code', async () => {
    mockApi([{ ok: true, body: { unlinked: true, notice: NOTICE } }], false)
    render(<ZaloLinkCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByRole('button', { name: 'Lấy mã kết nối' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(NOTICE))
    fireEvent.click(screen.getByRole('button', { name: 'Lấy mã kết nối' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(''))
  })

  it('clears the notice when a later unlink answers without one', async () => {
    mockApi([{ ok: true, body: { unlinked: true, notice: NOTICE } }, { ok: true, body: { unlinked: true } }], true)
    render(<ZaloLinkCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(NOTICE))
    fireEvent.click(screen.getByRole('button', { name: 'Gỡ liên kết' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Gỡ liên kết' })).not.toBeDisabled())
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('keeps the sentence when the re-read after unlinking fails', async () => {
    let statusReads = 0
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/zalo/link/status') {
        statusReads += 1
        return statusReads === 1 ? ok({ linked: true, linked_at: null, available: true }) : ok({}, 500)
      }
      if (url === '/api/zalo/link' && init?.method === 'DELETE') return ok({ unlinked: true, notice: NOTICE })
      return ok({}, 404)
    }) as unknown as typeof fetch
    render(<ZaloLinkCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByText('Không thể tải dữ liệu. Vui lòng thử lại sau.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(NOTICE))
  })

  it('clears the notice when a second unlink fails, and shows the error', async () => {
    mockApi([{ ok: true, body: { unlinked: true, notice: NOTICE } }, { ok: false }], true)
    render(<ZaloLinkCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Gỡ liên kết' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(NOTICE))
    fireEvent.click(screen.getByRole('button', { name: 'Gỡ liên kết' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(FAILED)
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('uses no dangerouslySetInnerHTML, browser storage or console', () => {
    const source = readFileSync(path.resolve(__dirname, '../../../components/features/zalo/ZaloLinkCard.tsx'), 'utf8')
    expect(source).not.toMatch(/dangerouslySetInnerHTML|localStorage|sessionStorage|document\.cookie|console\./)
  })
})
