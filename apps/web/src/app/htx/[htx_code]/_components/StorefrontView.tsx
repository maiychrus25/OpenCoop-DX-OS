// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import type { HtxProfile, Lot } from '@prisma/client'
import Link from 'next/link'
import { ArrowUpRight, Box, Building2, Calendar, Leaf, Mail, MapPin, Phone, Users } from 'lucide-react'
import { CareEntryButton } from '@/components/features/care/CareEntryButton'
import { ThemeToggle } from '@/components/ui/ThemeToggle'
import { BRAND_NAME } from '@/lib/brand'
import styles from '../storefront.module.css'
type PublicLot = Pick<Lot, 'id' | 'lot_code' | 'commodity' | 'estimated_weight_kg'>
/** Exactly what this public page renders; the page selects these fields and nothing else reaches the client. */
export type StorefrontData = Pick<HtxProfile, 'htx_code' | 'name' | 'address' | 'created_at' | 'total_area_ha' | 'contact_phone' | 'contact_email'> & {
  lots: PublicLot[]
  _count: { households: number }
}

interface StorefrontViewProps {
  htx: StorefrontData
  careLink: string | null
  exportedLots?: PublicLot[]
  appLinks?: { label: string; href: string }[]
}

const formatNumber = new Intl.NumberFormat('vi-VN')

function LotList({ lots, showTrace, hasContact }: { lots: PublicLot[]; showTrace?: boolean; hasContact?: boolean }) {
  return (
    <ul className={styles.lotList}>
      {lots.map((lot) => (
        <li key={lot.lot_code} className={styles.lotCard}>
          <div className={styles.lotInfo}>
            <h3 className={styles.lotName}>{lot.commodity}</h3>
            <p className={styles.lotDetail}>Mã lô {lot.lot_code}</p>
            {!showTrace && (
              <p className={styles.lotDetail}>
                Số lượng ước tính {lot.estimated_weight_kg === null ? 'chưa cập nhật' : `${formatNumber.format(lot.estimated_weight_kg)} kg`}
              </p>
            )}
          </div>
          {showTrace ? (
            <Link
              className={styles.action}
              href={`/q/${encodeURIComponent(lot.lot_code)}`}
              prefetch={false}
              aria-label={`Xem truy xuất lô ${lot.lot_code}`}
            >
              Xem truy xuất <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
          ) : hasContact && (
            <a className={styles.action} href="#contact">Liên hệ <ArrowUpRight size={16} aria-hidden="true" /></a>
          )}
        </li>
      ))}
    </ul>
  )
}

export function StorefrontView({ htx, exportedLots = [], appLinks = [], careLink }: StorefrontViewProps) {
  const hasContact = Boolean(htx.contact_phone || htx.contact_email)
  const stats = [
    { label: 'Hộ nông dân', value: htx._count.households, icon: Users },
    { label: 'Diện tích (ha)', value: htx.total_area_ha, icon: Leaf },
    { label: 'Lô hàng sẵn sàng gần đây', value: htx.lots.length, icon: Box },
    { label: 'Năm hoạt động', value: new Date().getFullYear() - htx.created_at.getFullYear(), icon: Calendar },
  ]

  return (
    <main className={styles.storeShell}>
      <header className={styles.pageBar}>
        <Link href="/" className={styles.brand}><Leaf size={20} aria-hidden="true" /> {BRAND_NAME}</Link>
        <ThemeToggle />
      </header>

      <section className={styles.storeHero} aria-labelledby="store-title">
        <div className={styles.heroAvatar}><Building2 size={30} aria-hidden="true" /></div>
        <div className={styles.heroContent}>
          <p className={styles.heroLabel}>Hồ sơ hợp tác xã · {htx.htx_code}</p>
          <h1 id="store-title" className={styles.heroTitle}>{htx.name}</h1>
          {htx.address && (
            <p className={styles.heroSubtitle}><MapPin size={16} aria-hidden="true" /> {htx.address}</p>
          )}
          {careLink && <CareEntryButton href={careLink} />}
        </div>
      </section>

      <nav className={styles.nav} aria-label="Hồ sơ hợp tác xã">
        <a href="#lots">Lô hàng</a>
        <a href="#origin">Truy xuất nguồn gốc</a>
        <a href="#contact">Liên hệ</a>
        {appLinks.map(({ href, label }) => (
          <a key={href} href={href}>{label} <ArrowUpRight size={15} aria-hidden="true" /></a>
        ))}
      </nav>

      <dl className={styles.statsRow}>
        {stats.map(({ label, value, icon: Icon }) => (
          <div key={label} className={styles.statCard}>
            <Icon className={styles.icon} size={20} aria-hidden="true" />
            <dt>{label}</dt>
            <dd>{formatNumber.format(value)}</dd>
          </div>
        ))}
      </dl>

      <section id="lots" className={styles.panel} aria-labelledby="lots-title">
        <h2 id="lots-title" className={styles.sectionTitle}>Lô hàng sẵn sàng</h2>
        {htx.lots.length > 0 ? (
          <LotList lots={htx.lots} hasContact={hasContact} />
        ) : (
          <p className={styles.emptyState}>Hiện chưa có lô hàng nào ở trạng thái sẵn sàng giao dịch.</p>
        )}
      </section>

      <section id="origin" className={styles.panel} aria-labelledby="origin-title">
        <h2 id="origin-title" className={styles.sectionTitle}>Lô đã công bố mã QR</h2>
        {exportedLots.length > 0 ? (
          <LotList lots={exportedLots} showTrace />
        ) : (
          <p className={styles.emptyState}>HTX chưa công bố mã QR truy xuất cho lô hàng nào.</p>
        )}
      </section>

      <section id="contact" className={styles.panel} aria-labelledby="contact-title">
        <h2 id="contact-title" className={styles.sectionTitle}>Thông tin liên hệ</h2>
        {hasContact ? (
          <dl className={styles.contactGrid}>
            {htx.contact_phone && (
              <div className={styles.contactItem}>
                <Phone className={styles.icon} size={20} aria-hidden="true" />
                <div>
                  <dt>Số điện thoại HTX</dt>
                  <dd><a href={`tel:${htx.contact_phone}`}>{htx.contact_phone}</a></dd>
                </div>
              </div>
            )}
            {htx.contact_email && (
              <div className={styles.contactItem}>
                <Mail className={styles.icon} size={20} aria-hidden="true" />
                <div>
                  <dt>Email HTX</dt>
                  <dd><a href={`mailto:${htx.contact_email}`}>{htx.contact_email}</a></dd>
                </div>
              </div>
            )}
          </dl>
        ) : (
          <p className={styles.emptyState}>HTX chưa cập nhật thông tin liên hệ.</p>
        )}
      </section>
    </main>
  )
}
