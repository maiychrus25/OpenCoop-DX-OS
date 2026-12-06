// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import { BankNoticeChannels } from '@/components/features/ledger/BankNoticeChannels'

const items = () => within(screen.getByRole('list')).getAllByRole('listitem')

test('lists the four channels in the order of BANK_NOTICE_CHANNELS', () => {
  render(<BankNoticeChannels states={{}} />)
  const rows = items()
  expect(rows).toHaveLength(4)
  expect(rows[0]).toHaveTextContent('Ứng dụng')
  expect(rows[1]).toHaveTextContent('Telegram')
  expect(rows[2]).toHaveTextContent('Zalo')
  expect(rows[3]).toHaveTextContent('App di động')
})

test('an on channel shows its state as text, and the check icon is hidden from assistive technology', () => {
  const { container } = render(<BankNoticeChannels states={{ in_app: { on: true, text: 'Đã gửi' } }} />)
  expect(screen.getByText('Đã gửi')).toBeInTheDocument()
  const icon = items()[0].querySelector('svg')
  expect(icon).not.toBeNull()
  expect(icon).toHaveAttribute('aria-hidden', 'true')
  expect(container.querySelectorAll('svg')).toHaveLength(1)
})

test('an off channel shows its reason text', () => {
  render(<BankNoticeChannels states={{ telegram: { on: false, text: 'chủ hộ chưa liên kết' } }} />)
  expect(items()[1]).toHaveTextContent('chủ hộ chưa liên kết')
})

test('zalo and mobile push always show Sắp có, even when the caller passes a state for them', () => {
  render(<BankNoticeChannels states={{ zalo: { on: true, text: 'Đã gửi' }, mobile_push: { on: false, text: 'Chưa liên kết' } }} />)
  expect(items()[2]).toHaveTextContent('Sắp có')
  expect(items()[3]).toHaveTextContent('Sắp có')
  expect(items()[2]).not.toHaveTextContent('Đã gửi')
  expect(items()[3]).not.toHaveTextContent('Chưa liên kết')
})

test('an unset live channel shows no state text and no icon', () => {
  render(<BankNoticeChannels states={{ in_app: { on: true, text: 'Đã gửi' }}} />)
  expect(items()[1].querySelector('svg')).toBeNull()
  expect(items()[1]).toHaveTextContent('Telegram')
})
