// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { ConversationDetailPanel } from '@/components/features/care/ConversationDetailPanel'

// Regression guard (WP09-03 ruling 1): with no live ticket the conversation screen behaves exactly as before.
// These tests pin today's behaviour; they were written and passed on the base before the proof dialog existed.

jest.mock('sonner', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

const fetchJsonMock = jest.fn()
jest.mock('@/lib/api/fetch-json', () => ({
  fetchJson: (...args: unknown[]) => fetchJsonMock(...args),
  LOAD_FAILED_MESSAGE: 'Không thể tải dữ liệu. Vui lòng thử lại sau.',
}))

const ID = 'a1b2c3d4-0000-4000-8000-000000000001'
const NOW = new Date().toISOString()
const CLOSED_TICKET = {
  id: 't-1',
  status: 'closed',
  ownerUserId: 'u-1',
  openedAt: NOW,
  firstResponseAt: NOW,
  closeKind: 'resolved',
  closedAt: NOW,
  resolutionProofVi: null,
  reopenCount: 0,
  previousTicketId: null,
  pausedAt: null,
}

function detailBody(sessionOverrides: Record<string, unknown>, extra: Record<string, unknown>) {
  return {
    data: {
      session: {
        id: ID,
        channel: 'telegram',
        kind: 'sales',
        status: 'open',
        customer_label: 'Khách #a1b2',
        assigned_to: null,
        assigned_to_me: false,
        handed_off_at: null,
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

async function renderWith(sessionOverrides: Record<string, unknown>, extra: Record<string, unknown>) {
  fetchJsonMock.mockResolvedValue(detailBody(sessionOverrides, extra))
  render(<ConversationDetailPanel id={ID} basePath="/manager" role="manager" viewerId="" />)
  await screen.findByText('Trà ô long còn không?')
}

function buttonNames(): string[] {
  return screen.queryAllByRole('button').map((b) => b.textContent?.trim() ?? '')
}

beforeEach(() => {
  jest.clearAllMocks()
  global.fetch = jest.fn() as unknown as typeof fetch
})

describe('ConversationDetailPanel regression guard: no live ticket', () => {
  test('an open conversation with ticket null shows the same actions as before', async () => {
    await renderWith({ status: 'open' }, { ticket: null })
    expect(buttonNames()).toEqual(expect.arrayContaining(['Tiếp nhận tư vấn', 'Đóng phiên']))
    expect(buttonNames()).not.toContain('Trả lại cho AI')
    expect(buttonNames()).not.toContain('Nhận lại phiên')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('closing with ticket null sends a POST with no body and no Content-Type, byte for byte as today', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: {} }) })
    await renderWith({ status: 'open' }, { ticket: null })
    fireEvent.click(screen.getByRole('button', { name: 'Đóng phiên' }))
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1))
    const [path, init] = (global.fetch as jest.Mock).mock.calls[0]
    expect(path).toBe(`/api/agent/conversations/${ID}/close`)
    expect(Object.keys(init)).toEqual(['method'])
    expect(init.method).toBe('POST')
    expect(init.body).toBeUndefined()
    expect(init.headers).toBeUndefined()
  })

  test('a handed-off conversation held by me keeps give-back, close and the reply box with ticket null', async () => {
    await renderWith({ status: 'handed_off', assigned_to: 'me', assigned_to_me: true }, { ticket: null })
    expect(buttonNames()).toEqual(expect.arrayContaining(['Trả lại cho AI', 'Đóng phiên', 'Gửi tin nhắn']))
    expect(buttonNames()).not.toContain('Tiếp nhận tư vấn')
    expect(screen.getByRole('textbox', { name: 'Trả lời khách' })).toBeInTheDocument()
  })

  test('a closed conversation with ticket null has no close action', async () => {
    await renderWith({ status: 'closed' }, { ticket: null })
    expect(buttonNames()).not.toContain('Đóng phiên')
    expect(buttonNames()).not.toContain('Trả lại cho AI')
  })
})

describe('ConversationDetailPanel regression guard: closed ticket', () => {
  test('an open conversation whose ticket is already closed closes with no body, as before', async () => {
    (global.fetch as jest.Mock).mockResolvedValue({ ok: true, status: 200, json: async () => ({ data: {} }) })
    await renderWith({ status: 'open' }, { ticket: CLOSED_TICKET })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Đóng phiên' }))
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1))
    const [path, init] = (global.fetch as jest.Mock).mock.calls[0]
    expect(path).toBe(`/api/agent/conversations/${ID}/close`)
    expect(Object.keys(init)).toEqual(['method'])
    expect(init.headers).toBeUndefined()
    expect(init.body).toBeUndefined()
  })

  test('a closed conversation with a closed ticket has no close action', async () => {
    await renderWith({ status: 'closed' }, { ticket: CLOSED_TICKET })
    expect(buttonNames()).not.toContain('Đóng phiên')
  })

  test('a closed conversation with no ticket shows no proof action and sends no request', async () => {
    await renderWith({ status: 'closed' }, { ticket: null })
    expect(buttonNames()).not.toContain('Đóng phiếu')
    expect(global.fetch).not.toHaveBeenCalled()
  })

  test('a closed conversation with a closed ticket shows no proof action for a manager', async () => {
    await renderWith({ status: 'closed', assigned_to: null, assigned_to_me: false }, { ticket: CLOSED_TICKET })
    expect(buttonNames()).not.toContain('Đóng phiếu')
    expect(global.fetch).not.toHaveBeenCalled()
  })
})
