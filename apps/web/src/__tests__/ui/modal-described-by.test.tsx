// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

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
