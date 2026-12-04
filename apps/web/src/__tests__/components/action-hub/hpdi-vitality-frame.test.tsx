// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom'
import type { HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import { HpdiVitalityFrame } from '@/components/features/action-hub/HpdiVitalityFrame'

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }) }))

const MINI_TITLE = 'Mức HPDI-Mini (tự đánh giá)'
const VITALITY_TITLE = 'Sức sống số (Vitality)'
const notAssessed = { role: 'manager', canStart: true, canSubmit: false, canExport: false, draft: null, latest: null, full: { available: false, catalogMethodId: 'dti-axis-agri@0.1.0', reasonVi: '' } } as unknown as HpdiMiniStateView

describe('HpdiVitalityFrame', () => {
  test('the HPDI-Mini card and the Vitality slot are two regions with their own titles', () => {
    render(<HpdiVitalityFrame state={notAssessed} />)
    const mini = screen.getByRole('region', { name: MINI_TITLE })
    const vitality = screen.getByRole('region', { name: VITALITY_TITLE })
    expect(mini).not.toBe(vitality)
    expect(mini.compareDocumentPosition(vitality) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  test('the Vitality slot says it is not in this version and carries no digit', () => {
    render(<HpdiVitalityFrame state={notAssessed} />)
    const vitality = screen.getByRole('region', { name: VITALITY_TITLE })
    expect(within(vitality).getByText('Chưa có ở bản này.')).toBeInTheDocument()
    expect(vitality.textContent).not.toMatch(/\d/)
    expect(within(vitality).queryByRole('img')).not.toBeInTheDocument()
  })

  test('HPDI-Mini keeps its own label and its failed state when the data did not load', () => {
    render(<HpdiVitalityFrame state={null} />)
    expect(screen.getByRole('region', { name: MINI_TITLE })).toHaveTextContent('Chưa tải được mức HPDI-Mini.')
    expect(screen.getByRole('region', { name: VITALITY_TITLE })).toBeInTheDocument()
  })
})
