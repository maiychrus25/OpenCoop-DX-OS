// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import Link from 'next/link'
import { auth } from '@/auth'
import { Card } from '@/components/ui/Card'
import { Clock, Lock, ShieldAlert } from 'lucide-react'
import { heldRoles, homeFor, isHumanRole } from '@/lib/auth/roles'
import kit from '@/components/features/dashboard/page-kit.module.css'
import { SwitchRoleButton } from './SwitchRoleButton'
import styles from './Unauthorized.module.css'

interface UnauthorizedPageProps {
  searchParams: Promise<{ state?: string; switch?: string }>
}

export default async function UnauthorizedPage({ searchParams }: UnauthorizedPageProps) {
  const session = await auth()
  const role = session?.user?.role
  const { state, switch: switchTarget } = await searchParams

  const redirectUrl = role ? homeFor(role) : '/'
  // The button shows only for a role the session holds; the switch API checks it again.
  const switchRole =
    isHumanRole(switchTarget) && switchTarget !== role && heldRoles(session?.user ?? {}).includes(switchTarget)
      ? switchTarget
      : undefined

  // AC-4: Pending account state
  if (state === 'pending') {
    return (
      <main className={styles.container} data-testid="state-pending">
        <Card padding="none" className={styles.card}>
          <div className={styles.content}>
            <div className={`${styles.stateIcon} ${styles.pending}`} aria-hidden="true">
              <Clock size={28} />
            </div>
            <h1 className={styles.title}>Tài khoản chờ phê duyệt</h1>
            <p className={styles.description}>
              Tài khoản của bạn đã được tạo nhưng đang chờ Trưởng HTX phê duyệt.
              Vui lòng liên hệ HTX của bạn để được kích hoạt sớm hơn.
            </p>
            <Link href="/login" className={kit.secondary} data-testid="back-to-login-btn">
              Về trang đăng nhập
            </Link>
          </div>
        </Card>
      </main>
    )
  }

  // AC-4: Locked account state
  if (state === 'locked') {
    return (
      <main className={styles.container} data-testid="state-locked">
        <Card padding="none" className={styles.card}>
          <div className={styles.content}>
            <div className={styles.stateIcon} aria-hidden="true">
              <Lock size={28} />
            </div>
            <h1 className={styles.stateTitleLocked}>Tài khoản tạm thời bị khóa</h1>
            <p className={styles.description}>
              Tài khoản của bạn tạm thời bị khóa từ 1–15 phút do nhập sai PIN/mật khẩu quá nhiều lần.
              Vui lòng chờ hết thời gian khóa rồi thử lại.
            </p>
            <p className={styles.description} data-testid="locked-forgot-pin-note">Quên mã PIN? Hãy liên hệ cán bộ HTX để được đặt lại.</p>
            <Link href="/login" className={kit.secondary}>
              Quay về đăng nhập
            </Link>
          </div>
        </Card>
      </main>
    )
  }

  // Default: 403 Unauthorized
  return (
    <main className={styles.container} data-testid="state-unauthorized">
      <Card padding="none" className={styles.card}>
        <div className={styles.content}>
          <div className={styles.stateIcon} aria-hidden="true"><ShieldAlert size={28} /></div>
          <h1 className={styles.title}>403 — Không có quyền truy cập</h1>
          <p className={styles.description}>
            Vai trò hiện tại không có quyền mở trang này. Hãy liên hệ quản trị viên HTX nếu bạn cần quyền truy cập.
          </p>
          {switchRole && <SwitchRoleButton role={switchRole} />}
          <Link href={redirectUrl} className={switchRole ? kit.secondary : kit.primary} data-testid="back-to-role-btn">
            Về trang phù hợp
          </Link>
        </div>
      </Card>
    </main>
  )
}
