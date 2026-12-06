// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowUpRight, Boxes, Building2, Leaf, MessageSquare, Users } from 'lucide-react'
import { auth } from '@/auth'
import { prisma } from '@/infrastructure/db/prisma.client'
import { PageHeader } from '@/components/ui/PageHeader'
import { MetricCard } from '@/components/ui/MetricCard'
import table from '@/components/features/dashboard/dashboard.module.css'
import kit from '@/components/features/dashboard/page-kit.module.css'
import { CreateHtxButton } from './_components/CreateHtxButton'
import { HtxPackSwitch } from './_components/HtxPackSwitch'
import styles from './_components/platform.module.css'

export const dynamic = 'force-dynamic'

export default async function PlatformPage() {
  const session = await auth()
  if (!session || session.user?.role !== 'platform_admin') redirect('/unauthorized')

  const htxs = await prisma.htxProfile.findMany({
    orderBy: { created_at: 'asc' },
    select: { id: true, htx_code: true, name: true, enabled_packs: true, created_at: true, _count: { select: { households: true, memberships: true } } },
  })
  const htxsWithPacks = htxs.filter((htx) => htx.enabled_packs.length > 0).length
  const memberships = htxs.reduce((total, htx) => total + htx._count.memberships, 0)

  return (
    <div className={kit.page}>
      <div className={styles.overviewHeader}>
        <PageHeader
          icon={<Building2 size={26} />}
          title="Quản trị nền tảng"
          description="Quản lý hợp tác xã, gói ngành và cấu hình dùng chung."
          actions={<CreateHtxButton />}
        />
      </div>

      <section className={styles.metrics} aria-label="Tổng quan nền tảng">
        <MetricCard label="Hợp tác xã" value={htxs.length.toLocaleString('vi-VN')} icon={<Building2 size={21} aria-hidden="true" />} tone="neutral" />
        <MetricCard label="HTX đã bật gói ngành" value={htxsWithPacks.toLocaleString('vi-VN')} icon={<Boxes size={21} aria-hidden="true" />} tone="neutral" />
        <MetricCard label="Lượt thành viên HTX" value={memberships.toLocaleString('vi-VN')} icon={<Users size={21} aria-hidden="true" />} tone="neutral" />
      </section>

      <section className={kit.card} aria-labelledby="platform-cooperatives">
        <header className={styles.sectionHeader}>
          <h2 id="platform-cooperatives">Danh sách hợp tác xã</h2>
          <p>Bật gói ngành và mở cấu hình AI cho từng HTX.</p>
        </header>
        {htxs.length === 0 ? (
          <div className={kit.state}>Chưa có hợp tác xã nào.</div>
        ) : (
          <div className={table.tableWrap} tabIndex={0} role="region" aria-label="Bảng hợp tác xã có thể cuộn">
            <table className={table.table}>
              <thead>
                <tr>
                  <th scope="col">Mã</th>
                  <th scope="col">Tên</th>
                  <th scope="col">Số hộ</th>
                  <th scope="col">Số thành viên</th>
                  <th scope="col">Gói ngành</th>
                  <th scope="col">Ngày tạo</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {htxs.map((htx) => (
                  <tr key={htx.id}>
                    <td>{htx.htx_code}</td>
                    <td>{htx.name}</td>
                    <td>{htx._count.households}</td>
                    <td>{htx._count.memberships}</td>
                    <td>{htx.htx_code ? <HtxPackSwitch htxCode={htx.htx_code} initialPacks={htx.enabled_packs} /> : htx.enabled_packs.join(', ') || '—'}</td>
                    <td>{htx.created_at.toLocaleDateString('vi-VN')}</td>
                    <td>
                      {/* AI settings are keyed by htx_code, so a cooperative without a code has none to open. */}
                      {htx.htx_code ? <Link href={`/platform/htx/${htx.htx_code}/ai`} className={kit.linkButton}>Cấu hình AI</Link> : 'Chưa có mã HTX'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="platform-shared-settings">
        <header className={styles.sectionHeader}>
          <h2 id="platform-shared-settings">Cấu hình dùng chung</h2>
        </header>
        <div className={styles.shortcuts}>
          <Link href="/platform/pesticides" className={styles.shortcut}>
            <Leaf size={20} aria-hidden="true" />
            <span><strong>Danh mục thuốc BVTV</strong><small>Đối chiếu nhãn thuốc và mức sàn ngày cách ly.</small></span>
            <ArrowUpRight size={17} aria-hidden="true" />
          </Link>
          <Link href="/platform/zalo" className={styles.shortcut}>
            <MessageSquare size={20} aria-hidden="true" />
            <span><strong>Zalo OA và ZNS</strong><small>Quản lý mẫu tin và kết nối dùng chung.</small></span>
            <ArrowUpRight size={17} aria-hidden="true" />
          </Link>
        </div>
      </section>
    </div>
  )
}
