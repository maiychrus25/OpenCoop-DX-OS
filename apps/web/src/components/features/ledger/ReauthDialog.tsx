// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useId, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { REAUTH_WINDOW_MINUTES } from './reauth-draft'
import styles from './ledger.module.css'

interface ReauthDialogProps {
  open: boolean
  /** "Để sau", Esc or the close button: the form stays as it is. */
  onLater: () => void
  /** Saves the draft and starts the sign-in. A rejection is shown here and the draft is kept. */
  onSignIn: () => Promise<void>
}

const noop = () => {}

/** Shown when a money action is refused with REAUTH_REQUIRED. The form behind it is not cleared. */
export function ReauthDialog({ open, onLater, onSignIn }: ReauthDialogProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const bodyId = useId()

  async function signIn() {
    setBusy(true)
    setError('')
    try {
      await onSignIn()
    } catch {
      setError('Không chuyển được sang trang đăng nhập. Vui lòng thử lại.')
      setBusy(false)
    }
  }

  function later() {
    setError('')
    onLater()
  }

  // While the sign-in starts, Esc, the backdrop and the close button do nothing: the draft must survive the redirect.
  return (
    <Modal isOpen={open} onClose={busy ? noop : later} title="Xác nhận lại danh tính" size="sm" describedBy={bodyId}>
      <p id={bodyId}>Thao tác liên quan đến tiền cần anh/chị đăng nhập lại trong vòng {REAUTH_WINDOW_MINUTES} phút gần nhất. Thông tin đang nhập được giữ nguyên.</p>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.reauthActions}>
        <Button isLoading={busy} onClick={signIn}>Đăng nhập lại</Button>
        <Button variant="secondary" disabled={busy} onClick={later}>Để sau</Button>
      </div>
    </Modal>
  )
}
