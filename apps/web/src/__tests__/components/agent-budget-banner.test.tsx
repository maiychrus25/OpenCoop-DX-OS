// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { AgentBudgetBanner } from '@/components/features/agent/AgentBudgetBanner'

const SENTENCE = 'Chưa kiểm được ngân sách AI; agent chỉ dùng mô hình nội bộ.'

describe('AgentBudgetBanner', () => {
  // Red when: the banner shows nothing for an unreadable budget, or shows the unreadable-budget sentence for a cooperative with no limit.
  it('says the budget could not be checked for unknown_error only', () => {
    const { rerender } = render(<AgentBudgetBanner level="unknown_error" />)
    expect(screen.getByRole('status')).toHaveTextContent(SENTENCE)
    for (const level of ['unconfigured', 'ok'] as const) {
      rerender(<AgentBudgetBanner level={level} />)
      expect(screen.queryByText(SENTENCE)).toBeNull()
      expect(screen.queryByRole('status')).toBeNull()
    }
  })

  // Red when: the existing warn and exhausted sentences change.
  it('still shows the warn and exhausted sentences', () => {
    const { rerender } = render(<AgentBudgetBanner level="warn" />)
    expect(screen.getByRole('status')).toHaveTextContent('đã qua 80%')
    rerender(<AgentBudgetBanner level="exhausted" />)
    expect(screen.getByRole('status')).toHaveTextContent('đã hết')
  })
})
