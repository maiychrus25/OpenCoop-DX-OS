// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { DtiHpdiVitalityStudio } from '@/components/features/dti-showcase/DtiHpdiVitalityStudio'

describe('DtiHpdiVitalityStudio (Executive 3-Lens Showcase)', () => {
  it('renders the 3 distinct lenses side-by-side without conflating DTI, HPDI, and Vitality', () => {
    render(<DtiHpdiVitalityStudio cooperativeName="HTX Chè Tân Cương" htxCode="TC" />)

    expect(screen.getByRole('heading', { name: /DTI — Tổ chức đã có gì\?/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /HPDI Maturity — Tổ chức đang vận hành bằng cách nào\?/i })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /Organization Vitality — Tổ chức đang khỏe hay yếu\?/i })).toBeInTheDocument()
    expect(screen.getAllByText(/dti-qd1567-agri-ref@1\.0/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText(/hpdi-formula@1\.0\.0/)).toBeInTheDocument()
  })

  it('switches to "Ảo giác công nghệ" and displays broken Appendix III dependency alerts', () => {
    render(<DtiHpdiVitalityStudio cooperativeName="HTX Chè Tân Cương" htxCode="TC" />)

    fireEvent.click(screen.getByRole('button', { name: /Ảo giác công nghệ/i }))

    expect(screen.getAllByText(/Ảo giác công nghệ/i).length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText(/Đứt chuỗi phụ thuộc Phụ lục III/i)).toBeInTheDocument()
    expect(screen.getAllByText(/AGRI-7\.2-28/).length).toBeGreaterThanOrEqual(2)
  })

  it('switches to "HTX Khởi động" and preserves honest no_data pillars instead of fake 95/100', () => {
    render(<DtiHpdiVitalityStudio cooperativeName="HTX Khởi động" htxCode="DEMO0plugin" />)

    fireEvent.click(screen.getByRole('button', { name: /HTX Khởi động/i }))

    expect(screen.getByText('Độ phủ: 2/5 trụ cột')).toBeInTheDocument()
    expect(screen.getAllByText(/no_data/i).length).toBeGreaterThanOrEqual(3)
  })

  it('recalculates DTI and HPDI live when toggling a 28-solution checkbox and changing Supp level', () => {
    render(<DtiHpdiVitalityStudio cooperativeName="HTX Chè Tân Cương" htxCode="TC" />)

    const beforeScoreText = screen.getByTestId('dti-topsis-score').textContent
    const droneCheckbox = screen.getByRole('checkbox', { name: /AGRI-7\.2-06/i })
    fireEvent.click(droneCheckbox)
    const afterToggleScoreText = screen.getByTestId('dti-topsis-score').textContent
    expect(afterToggleScoreText).not.toBe(beforeScoreText)

    const beforeH = screen.getByTestId('hpdi-h-score').textContent
    const suppMidBtn = screen.getByRole('button', { name: /Supp P = 0\.66/i })
    fireEvent.click(suppMidBtn)
    const afterSuppH = screen.getByTestId('hpdi-h-score').textContent
    expect(afterSuppH).not.toBe(beforeH)
  })

  it('uses operational studio phrasing without demo or judging-panel wording', () => {
    const { container } = render(<DtiHpdiVitalityStudio cooperativeName="HTX Chè Tân Cương" htxCode="TC" />)
    expect(container.textContent).not.toMatch(/trình diễn|Hội đồng Giám khảo|mô phỏng trực tiếp trước Hội đồng|giám khảo/i)
  })
})
