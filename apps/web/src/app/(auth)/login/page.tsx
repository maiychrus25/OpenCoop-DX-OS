// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { Metadata } from "next"
import Link from "next/link"
import { CircleCheck, ShieldCheck } from "lucide-react"
import styles from "./login-page.module.css"
import { Suspense } from "react"
import { LoginForm } from "./_components/login-form"
import { ThemeToggle } from "@/components/ui/ThemeToggle"
import { BRAND_NAME } from "@/lib/brand"
import { isWorkspaceDemoEnabled } from "@/lib/workspace-demo"

// Read the demo flag per request; a prerendered page would freeze it into the build.
export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Đăng nhập",
  description: "Hệ điều hành số cho Doanh nghiệp & Hợp tác xã",
}

export default function LoginPage() {
  const demo = isWorkspaceDemoEnabled()
  return (
    <div className={styles.authShell} data-testid="auth-shell">
      {demo && <div className={styles.demoBand} role="status">Chế độ trình diễn: dữ liệu mẫu</div>}
      <header className={styles.topbar}>
        <Link href="/" className={styles.brand}>
          <span className={styles.brandMark} aria-hidden="true" />
          <strong>{BRAND_NAME}</strong>
        </Link>
        <nav className={styles.topActions} aria-label="Điều hướng">
          <Link href="/" className={styles.homeLink}>Trang chủ</Link>
          <ThemeToggle />
        </nav>
      </header>

      <div className={styles.authBox}>
        {/* Left panel — desktop only */}
        <aside className={styles.authSide} data-testid="auth-side">
          <h2 className={styles.authSideTitle}>
            Hệ điều hành số
            <span>cho doanh nghiệp & HTX.</span>
          </h2>
          <ul className={styles.featureList}>
            <li><CircleCheck size={20} className={styles.checkIcon} aria-hidden="true" /> Điều hành nhân sự, tài sản QR, sổ cái thu chi & CSKH theo từng vai trò</li>
            <li><CircleCheck size={20} className={styles.checkIcon} aria-hidden="true" /> AI đo sức sống tổ chức 5 trụ cột và đề xuất chiến lược quý có bằng chứng</li>
            <li><CircleCheck size={20} className={styles.checkIcon} aria-hidden="true" /> Cô lập dữ liệu đa đơn vị an toàn, giữ quyền duyệt quyết định ở con người</li>
          </ul>
        </aside>

        {/* Right panel — form */}
        <main className={styles.authPanel} data-testid="auth-panel">
          <div className={styles.authCard}>
            <div className={styles.cardHeader}>
              <span className={styles.cardIcon} aria-hidden="true"><ShieldCheck size={22} /></span>
              <h1 className={styles.cardTitle}>Đăng nhập</h1>
              <p className={styles.cardDesc}>{demo ? 'Chọn tài khoản mẫu bên dưới hoặc nhập tên đăng nhập để vào không gian làm việc.' : 'Nhập tên đăng nhập để vào không gian làm việc.'}</p>
            </div>

            <Suspense fallback={<div className={styles.form}>Đang tải...</div>}>
              <LoginForm demo={demo} />
            </Suspense>
          </div>
        </main>
      </div>

      <footer className={styles.footer}>
        © 2026 {BRAND_NAME}
      </footer>
    </div>
  )
}
