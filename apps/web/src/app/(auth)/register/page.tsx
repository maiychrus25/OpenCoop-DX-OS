// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { CircleCheck, UserRoundPlus } from 'lucide-react'
import { prisma } from '@/infrastructure/db/prisma.client'
import { BRAND_NAME } from '@/lib/brand'
import shell from '../login/login-page.module.css'
import { RegisterForm } from './_components/register-form'
import { ThemeToggle } from '@/components/ui/ThemeToggle'

export const metadata: Metadata = {
  title: 'Đăng ký tài khoản',
  description: `Đăng ký tham gia hệ điều hành hợp tác xã ${BRAND_NAME}`,
}

export const dynamic = 'force-dynamic'

export default async function RegisterPage() {
  const htxList = await prisma.htxProfile.findMany({
    select: { id: true, name: true },
    orderBy: { name: 'asc' }
  })

  return (
    <div className={shell.authShell} data-testid="register-shell">
      <header className={shell.topbar}>
        <Link href="/" className={shell.brand}>
          <Image src="/workspace/mark-slate.svg" width={36} height={36} alt="" />
          <strong>{BRAND_NAME}</strong>
        </Link>
        <nav className={shell.topActions} aria-label="Điều hướng">
          <Link href="/" className={shell.homeLink}>Trang chủ</Link>
          <ThemeToggle />
        </nav>
      </header>

      <div className={shell.authBox}>
        {/* Left panel — desktop only */}
        <aside className={shell.authSide} data-testid="register-side">
          <h2 className={shell.authSideTitle}>
            Hệ điều hành số
            <span>cho hợp tác xã.</span>
          </h2>
          <ul className={shell.featureList}>
            <li><CircleCheck size={20} className={shell.checkIcon} aria-hidden="true" /> Ghi nhật ký canh tác minh bạch, truy xuất được nguồn gốc</li>
            <li><CircleCheck size={20} className={shell.checkIcon} aria-hidden="true" /> AI giám sát sâu bệnh và cảnh báo kịp thời</li>
            <li><CircleCheck size={20} className={shell.checkIcon} aria-hidden="true" /> Dữ liệu của bạn được lưu trữ an toàn, bảo mật</li>
          </ul>
        </aside>

        {/* Right panel — form */}
        <main className={shell.authPanel} data-testid="register-panel">
          <div className={shell.authCard}>
            <div className={shell.cardHeader}>
              <span className={shell.cardIcon} aria-hidden="true"><UserRoundPlus size={22} /></span>
              <h1 className={shell.cardTitle}>Đăng ký</h1>
              <p className={shell.cardDesc}>Chọn HTX và gửi yêu cầu để Trưởng HTX phê duyệt.</p>
            </div>

            <RegisterForm htxList={htxList} />
          </div>
        </main>
      </div>

      <footer className={shell.footer}>
        © 2026 {BRAND_NAME}
      </footer>
    </div>
  )
}
