// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import fs from 'fs'
import path from 'path'
import React from 'react'
import { render, screen } from '@testing-library/react'
import '@testing-library/jest-dom'
import { Modal } from '@/components/ui/Modal'

test('the dialog points aria-describedby at the given id, and at nothing when no id is given', () => {
  const { unmount } = render(
    <Modal isOpen onClose={() => {}} title="Tiêu đề" describedBy="body-text">
      <p id="body-text">Nội dung</p>
    </Modal>,
  )
  expect(screen.getByRole('dialog')).toHaveAttribute('aria-describedby', 'body-text')
  unmount()
  render(<Modal isOpen onClose={() => {}} title="Tiêu đề"><p>Nội dung</p></Modal>)
  expect(screen.getByRole('dialog')).not.toHaveAttribute('aria-describedby')
})

test('modal close button meets the 44px minimum touch target in CSS', () => {
  render(<Modal isOpen onClose={() => {}} title="Tiêu đề"><p>Nội dung</p></Modal>)
  expect(screen.getByRole('button', { name: 'Đóng' })).toBeInTheDocument()
  const css = fs.readFileSync(path.resolve(__dirname, '../../../src/components/ui/Modal/Modal.module.css'), 'utf8')
  const closeRule = css.match(/\.closeButton\s*\{([^}]*)\}/)
  expect(closeRule?.[1]).toMatch(/min-width:\s*44px/)
  expect(closeRule?.[1]).toMatch(/min-height:\s*44px/)
})
