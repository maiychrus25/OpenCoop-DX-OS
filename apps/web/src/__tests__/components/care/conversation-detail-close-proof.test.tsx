// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'fs'
import path from 'path'
import React from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { ConversationDetailPanel } from '@/components/features/care/ConversationDetailPanel'

// WP09-03 slice K: with a live care ticket the close action asks for the proof (10 to 500 characters) and sends it.

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

const fetchJsonMock = jest.fn()
jest.mock('@/lib/api/fetch-json', () => ({
  fetchJson: (...args: unknown[]) => fetchJsonMock(...args),
  LOAD_FAILED_MESSAGE: 'Không thể tải dữ liệu. Vui lòng thử lại sau.',
}))

const ID = 'a1b2c3d4-0000-4000-8000-000000000001'
const NOW = new Date().toISOString()
const PROOF = 'Đã gọi khách và chốt đơn hàng'

function ticket(overrides: Record<string, unknown> = {}) {
  return {
    id: 't-1',
    status: 'open',
    ownerUserId: 'u-1',
    openedAt: NOW,
    firstResponseAt: NOW,
    closeKind: null,
    closedAt: null,
    resolutionProofVi: null,
    reopenCount: 0,
    previousTicketId: null,
    pausedAt: null,
    ...overrides,
  }
}

function detailBody(sessionOverrides: Record<string, unknown>, extra: Record<string, unknown>) {
  return {
    data: {
      session: {
        id: ID,
        channel: 'telegram',
        kind: 'sales',
        status: 'handed_off',
        customer_label: 'Khách #a1b2',
        assigned_to: 'me',
        assigned_to_me: true,
        handed_off_at: NOW,
        last_message_at: NOW,
        created_at: NOW,
        ...sessionOverrides,
      },
      messages: [{ id: 1, role: 'user', content: 'Trà ô long còn không?', intent: null, created_at: NOW }],
      summary_parts: null,
      quick_replies: [],
      ...extra,
    },
  }
}

async function renderWith(
  sessionOverrides: Record<string, unknown>,
  extra: Record<string, unknown>,
  role: 'manager' | 'officer' = 'manager',
  viewerId = ''
) {
  fetchJsonMock.mockResolvedValue(detailBody(sessionOverrides, extra))
  render(<ConversationDetailPanel id={ID} basePath={`/${role}`} role={role} viewerId={viewerId} />)
  await screen.findByText('Trà ô long còn không?')
}

/** An open conversation I hold, with a live ticket: the case that asks for the proof. */
function renderLive(ticketOverrides: Record<string, unknown> = {}, role: 'manager' | 'officer' = 'manager') {
  return renderWith({}, { ticket: ticket(ticketOverrides) }, role)
}

function openDialog() {
  fireEvent.click(screen.getByRole('button', { name: 'Đóng phiên' }))
  return screen.getByRole('dialog', { name: 'Đóng phiếu chăm sóc' })
}

function proofBox() {
  return screen.getByRole('textbox', { name: 'Đã xử lý thế nào' })
}

function confirmButton() {
  return within(screen.getByRole('dialog', { name: 'Đóng phiếu chăm sóc' })).getByRole('button', { name: 'Đóng phiếu' })
}

function typeProof(text: string) {
  fireEvent.change(proofBox(), { target: { value: text } })
}

function buttonNames(): string[] {
  return screen.queryAllByRole('button').map((b) => b.textContent?.trim() ?? '')
}

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

beforeEach(() => {
  jest.clearAllMocks()
  global.fetch = jest.fn() as unknown as typeof fetch
})

describe('ConversationDetailPanel: the proof dialog on a live ticket', () => {
  test('the close action opens the dialog with the proof box focused and sends nothing yet', async () => {
    await renderLive()
    const dialog = openDialog()
    expect(within(dialog).getByRole('textbox', { name: 'Đã xử lý thế nào' })).toBeInTheDocument()
    await waitFor(() => expect(proofBox()).toHaveFocus())
    expect(within(dialog).queryByText('Hội thoại vẫn đóng; chỉ phiếu chăm sóc được đóng.')).not.toBeInTheDocument()
    expect(global.fetch).not.toHaveBeenCalled()
  })

  test.each([
    ['9 characters', 'a'.repeat(9), true],
    ['10 characters', 'a'.repeat(10), false],
    ['500 characters', 'a'.repeat(500), false],
    ['501 characters', 'a'.repeat(501), true],
  ])('confirm is disabled at %s when it is not 10 to 500', async (_label, text, disabled) => {
    await renderLive()
    openDialog()
    typeProof(text)
    if (disabled) expect(confirmButton()).toBeDisabled()
    else expect(confirmButton()).toBeEnabled()
  })

  test('the length is counted after trimming, and in code points as the server counts it', async () => {
    await renderLive()
    openDialog()
    // 500 astral characters are 1000 UTF-16 units but 500 code points: the server accepts them (care-ticket-sql.ts:101-103).
    typeProof(`  ${'😀'.repeat(500)}  `)
    expect(confirmButton()).toBeEnabled()
    typeProof('😀'.repeat(501))
    expect(confirmButton()).toBeDisabled()
    typeProof(`   ${'a'.repeat(9)}   `)
    expect(confirmButton()).toBeDisabled()
  })

  test('the request body is exactly the trimmed proof', async () => {
    ;(global.fetch as jest.Mock).mockResolvedValue(jsonResponse(200, { data: {} }))
    await renderLive()
    openDialog()
    typeProof(`  ${PROOF}  `)
    fireEvent.click(confirmButton())
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1))
    expect(global.fetch).toHaveBeenCalledWith(`/api/agent/conversations/${ID}/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resolution_proof_vi: PROOF }),
    })
  })

  test('two submits in one tick send one request', async () => {
    let resolve: (value: unknown) => void = () => undefined
    ;(global.fetch as jest.Mock).mockReturnValue(new Promise((r) => (resolve = r)))
    await renderLive()
    openDialog()
    typeProof(PROOF)
    const form = proofBox().closest('form') as HTMLFormElement
    fireEvent.submit(form)
    fireEvent.submit(form)
    expect(global.fetch).toHaveBeenCalledTimes(1)
    resolve(jsonResponse(200, { data: {} }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  test('Escape, the backdrop and Hủy do nothing while the request is in flight', async () => {
    ;(global.fetch as jest.Mock).mockReturnValue(new Promise(() => undefined))
    await renderLive()
    const dialog = openDialog()
    typeProof(PROOF)
    fireEvent.click(confirmButton())
    fireEvent.keyDown(proofBox(), { key: 'Escape' })
    fireEvent.click(dialog.parentElement as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }))
    expect(screen.getByRole('dialog', { name: 'Đóng phiếu chăm sóc' })).toBeInTheDocument()
    expect(proofBox()).toHaveValue(PROOF)
    expect(global.fetch).toHaveBeenCalledTimes(1)
  })

  test('Hủy closes the dialog and clears the typed text', async () => {
    await renderLive()
    openDialog()
    typeProof(PROOF)
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(global.fetch).not.toHaveBeenCalled()
  })

  test('the textarea is empty when the dialog is opened a second time', async () => {
    await renderLive()
    openDialog()
    typeProof(PROOF)
    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }))
    openDialog()
    expect(proofBox()).toHaveValue('')
  })

  test('success closes the dialog, reads the conversation again and moves focus to its heading', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(jsonResponse(200, { data: {} }))
    await renderLive()
    openDialog()
    typeProof(PROOF)
    fetchJsonMock.mockClear()
    fireEvent.click(confirmButton())
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(fetchJsonMock).toHaveBeenCalledWith(`/api/agent/conversations/${ID}`)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Khách #a1b2' })).toHaveFocus())
  })
})

describe('ConversationDetailPanel: refusals of the close with a proof', () => {
  const refusals: [string, number, string, string][] = [
    ['EVIDENCE_REQUIRED', 422, 'EVIDENCE_REQUIRED', 'Cách đã xử lý phải từ 10 đến 500 ký tự. Sửa nội dung rồi thử lại.'],
    ['TICKET_NO_OWNER', 409, 'TICKET_NO_OWNER', 'Phiếu này chưa có người phụ trách. Nhờ quản lý nhận phiên rồi mới đóng.'],
    ['OPEN_ACCEPTANCE_TASK', 409, 'OPEN_ACCEPTANCE_TASK', 'Còn việc của phiếu này đang chờ nghiệm thu. Hãy nghiệm thu hoặc từ chối việc đó trước.'],
    ['care_session_not_yours', 409, 'care_session_not_yours', 'Phiên đang do người khác tiếp nhận'],
    ['care_session_transition', 409, 'care_session_transition', 'Trạng thái phiên vừa thay đổi. Hội thoại đã được tải lại.'],
  ]

  test.each(refusals)('%s shows its sentence in the dialog and keeps the text', async (_name, status, code, sentence) => {
    (global.fetch as jest.Mock).mockResolvedValue(jsonResponse(status, { error: { code, message: 'server text' } }))
    await renderLive()
    openDialog()
    typeProof(PROOF)
    fetchJsonMock.mockClear()
    fireEvent.click(confirmButton())
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(sentence)
    expect(proofBox()).toHaveValue(PROOF)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  test('a 409 reads the conversation again and keeps the dialog mounted', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(jsonResponse(409, { error: { code: 'TICKET_NO_OWNER', message: 'x' } }))
    await renderLive({}, 'officer')
    openDialog()
    typeProof(PROOF)
    fetchJsonMock.mockClear()
    fireEvent.click(confirmButton())
    await within(screen.getByRole('dialog')).findByRole('alert')
    expect(fetchJsonMock).toHaveBeenCalledWith(`/api/agent/conversations/${ID}`)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  test('an unknown code shows the screen fallback sentence', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(jsonResponse(500, { error: { code: 'internal', message: 'Hệ thống đang bận.' } }))
    await renderLive()
    openDialog()
    typeProof(PROOF)
    fireEvent.click(confirmButton())
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('Không thực hiện được. Vui lòng thử lại.')
  })

  test('a proto-style code such as constructor is not a known sentence', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(jsonResponse(500, { error: { code: 'constructor', message: 'x' } }))
    await renderLive()
    openDialog()
    typeProof(PROOF)
    fireEvent.click(confirmButton())
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('Không thực hiện được. Vui lòng thử lại.')
  })
})

describe('ConversationDetailPanel: the ticket line and the dialog copy', () => {
  test('an open ticket says it is open', async () => {
    await renderLive()
    expect(screen.getByText('Phiếu chăm sóc: đang mở')).toHaveClass('ticketLine')
  })

  test('the ticket line has an 18px horizontal inset, as its neighbours do (the CSS module is read as text)', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../../components/features/care/care.module.css'), 'utf8')
    const rule = css.match(/\.ticketLine\s*\{([^}]*)\}/)
    expect(rule).not.toBeNull()
    expect(rule?.[1]).toMatch(/padding:\s*0\s+18px\b/)
  })

  test('a paused open ticket says so, and a reopened one says how many times', async () => {
    await renderLive({ pausedAt: NOW, reopenCount: 2 })
    expect(screen.getByText('Phiếu chăm sóc: đang mở · đang tạm dừng · đã mở lại 2 lần')).toBeInTheDocument()
  })

  test.each([
    ['resolved', 'Phiếu chăm sóc: đã giải quyết'],
    ['released', 'Phiếu chăm sóc: đã trả lại cho AI'],
    ['source_closed', 'Phiếu chăm sóc: đã đóng theo hội thoại'],
  ])('a closed ticket of kind %s says its kind in words', async (closeKind, line) => {
    await renderWith({ status: 'handed_off', assigned_to: 'me', assigned_to_me: true }, { ticket: ticket({ status: 'closed', closeKind }) })
    expect(screen.getByText(line)).toBeInTheDocument()
  })

  test('no ticket means no ticket line', async () => {
    await renderWith({}, { ticket: null })
    expect(screen.queryByText(/Phiếu chăm sóc/)).not.toBeInTheDocument()
  })

  test('the dialog names the proof rule and does not prefill it', async () => {
    await renderLive()
    const dialog = openDialog()
    expect(within(dialog).getByText('Viết từ 10 đến 500 ký tự.')).toBeInTheDocument()
    expect(proofBox()).toHaveValue('')
    expect(screen.getByText('0/500')).toBeInTheDocument()
  })
})

describe('ConversationDetailPanel: a closed conversation with a live ticket', () => {
  const closedSession = { status: 'closed', assigned_to: null, assigned_to_me: false }
  const closedBody = () => detailBody(closedSession, { ticket: ticket({ status: 'closed', closeKind: 'resolved' }) })

  test('a manager sees only "Đóng phiếu", and the dialog says the conversation stays closed', async () => {
    await renderWith(closedSession, { ticket: ticket() }, 'manager', 'm-1')
    expect(screen.getByRole('button', { name: 'Đóng phiếu' })).toBeInTheDocument()
    expect(buttonNames()).not.toContain('Đóng phiên')
    expect(buttonNames()).not.toContain('Tiếp nhận tư vấn')
    expect(buttonNames()).not.toContain('Trả lại cho AI')
    expect(screen.queryByRole('textbox', { name: 'Trả lời khách' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Đóng phiếu' }))
    const dialog = screen.getByRole('dialog', { name: 'Đóng phiếu chăm sóc' })
    expect(within(dialog).getByText('Hội thoại vẫn đóng; chỉ phiếu chăm sóc được đóng.')).toBeInTheDocument()
  })

  test('a manager closes the ticket with the exact body, and the button is gone after the re-read', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(jsonResponse(200, { data: {} }))
    await renderWith(closedSession, { ticket: ticket() }, 'manager', 'm-1')
    fireEvent.click(screen.getByRole('button', { name: 'Đóng phiếu' }))
    typeProof(`  ${PROOF}  `)
    fetchJsonMock.mockResolvedValue(closedBody())
    fireEvent.click(confirmButton())
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(global.fetch).toHaveBeenCalledWith(`/api/agent/conversations/${ID}/close`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resolution_proof_vi: PROOF }),
    })
    expect(screen.queryByRole('button', { name: 'Đóng phiếu' })).not.toBeInTheDocument()
    expect(screen.getByText('Phiếu chăm sóc: đã giải quyết')).toBeInTheDocument()
  })

  test('an officer who owns the ticket sees the button', async () => {
    await renderWith(closedSession, { ticket: ticket({ ownerUserId: 'u-1' }) }, 'officer', 'u-1')
    expect(screen.getByRole('button', { name: 'Đóng phiếu' })).toBeInTheDocument()
  })

  test('an officer who does not own the ticket sees the ticket line and no button', async () => {
    await renderWith(closedSession, { ticket: ticket({ ownerUserId: 'u-1' }) }, 'officer', 'u-2')
    expect(screen.queryByRole('button', { name: 'Đóng phiếu' })).not.toBeInTheDocument()
    expect(screen.getByText('Phiếu chăm sóc: đang mở')).toBeInTheDocument()
  })

  test('with no viewer id and no ticket owner nobody sees the button', async () => {
    await renderWith(closedSession, { ticket: ticket({ ownerUserId: null }) }, 'officer', '')
    expect(screen.queryByRole('button', { name: 'Đóng phiếu' })).not.toBeInTheDocument()
  })

  test('a care_session_not_yours refusal keeps the dialog, shows its sentence and reads again', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(jsonResponse(409, { error: { code: 'care_session_not_yours', message: 'x' } }))
    await renderWith(closedSession, { ticket: ticket() }, 'manager', 'm-1')
    fireEvent.click(screen.getByRole('button', { name: 'Đóng phiếu' }))
    typeProof(PROOF)
    fetchJsonMock.mockClear()
    fireEvent.click(confirmButton())
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('Phiên đang do người khác tiếp nhận')
    expect(proofBox()).toHaveValue(PROOF)
    expect(fetchJsonMock).toHaveBeenCalledWith(`/api/agent/conversations/${ID}`)
  })

  test('an open conversation with a live ticket has no "Đóng phiếu" button, only "Đóng phiên"', async () => {
    await renderWith({ status: 'open', assigned_to: null, assigned_to_me: false }, { ticket: ticket() }, 'manager', 'm-1')
    expect(screen.getByRole('button', { name: 'Đóng phiên' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Đóng phiếu' })).not.toBeInTheDocument()
  })
})

describe('ConversationDetailPanel: a re-read that ends the live ticket closes the dialog', () => {
  /** Runs the 10-second poll's visible-tab read now. */
  function readNow() {
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
  }

  const closedTicketBody = (sessionOverrides: Record<string, unknown>) =>
    detailBody(sessionOverrides, { ticket: ticket({ status: 'closed', closeKind: 'resolved' }) })

  test('on an open conversation the next read shows the ticket closed: the dialog is gone and nothing is sent', async () => {
    await renderLive()
    openDialog()
    typeProof(PROOF)
    fetchJsonMock.mockResolvedValue(closedTicketBody({ status: 'handed_off', assigned_to: 'me', assigned_to_me: true }))
    readNow()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(global.fetch).not.toHaveBeenCalled()
  })

  test('on a closed conversation the next read shows the ticket closed: the dialog is gone and nothing is sent', async () => {
    await renderWith({ status: 'closed', assigned_to: null, assigned_to_me: false }, { ticket: ticket() }, 'manager', 'm-1')
    fireEvent.click(screen.getByRole('button', { name: 'Đóng phiếu' }))
    typeProof(PROOF)
    fetchJsonMock.mockResolvedValue(closedTicketBody({ status: 'closed', assigned_to: null, assigned_to_me: false }))
    readNow()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(global.fetch).not.toHaveBeenCalled()
  })
})

describe('ConversationDetailPanel: the proof is not kept in the browser or the console', () => {
  test('the feature files use no browser storage, cookie or console call', () => {
    const files = [
      '../../../components/features/care/ConversationDetailPanel.tsx',
      '../../../components/features/care/types.ts',
    ].map((file) => path.join(__dirname, file))
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8')
      expect(source).not.toMatch(/localStorage|sessionStorage|indexedDB|document\.cookie/)
      expect(source).not.toMatch(/console\./)
    }
  })
})
