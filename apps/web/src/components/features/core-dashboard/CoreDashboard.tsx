// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import Link from 'next/link'
import { ArrowRight, LayoutGrid } from 'lucide-react'
import type { VitalityOverview } from '@/application/vitality/GenerateVitalityStrategyUseCase'
import { DATA_PROVENANCE_LABELS_VI } from '@/domain/shared/data-provenance'
import { compositeLabelVi, isVitalityUnavailable, type VitalityUnavailable } from '@/domain/vitality/organization-vitality'
import { EmptyState } from '@/components/ui'
import { NoticesAndWeather } from '@/components/features/dashboard/NoticesAndWeather'
import { VitalityStrategyPanel } from '@/components/features/vitality/VitalityStrategyPanel'
import type { AppCard } from '@/lib/apps/app-dashboards'
import type { HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import { HpdiMiniCard } from '@/components/features/assessment/HpdiMiniCard'
import { ActionHubPanel } from '@/components/features/action-hub/ActionHubPanel'
import { HpdiVitalityFrame } from '@/components/features/action-hub/HpdiVitalityFrame'
import { AppCards } from './AppCards'
import styles from './core-dashboard.module.css'

type Role = 'manager' | 'officer' | 'farmer' | 'accountant'

interface PlaybookStep {
  step: string
  title: string
  description: string
  href: string
  cta: string
}

const ROLE_PLAYBOOK: Record<Role, { subtitle: string; steps: PlaybookStep[] }> = {
  manager: {
    subtitle: 'Luồng điều hành dành cho Giám đốc / Trưởng đơn vị: đọc sức khỏe tổ chức, chốt chiến lược và duyệt các quyết định trọng yếu.',
    steps: [
      {
        step: 'Bước 1',
        title: 'Xem Sức sống & Chiến lược AI',
        description: 'Kiểm tra điểm 5 trụ cột (tài chính, nhân sự, tài sản, thị trường, quyết định) và duyệt chiến lược quý AI đề xuất.',
        href: '/manager/ai',
        cta: 'Mở Hộp duyệt AI',
      },
      {
        step: 'Bước 2',
        title: 'Theo dõi dòng tiền & Sổ cái',
        description: 'Xem thu chi trong tháng, khoản phải thu và duyệt phân phối hoặc điều chỉnh tài chính của đơn vị.',
        href: '/manager/apps/coop-ledger/postings',
        cta: 'Mở Sổ cái đơn vị',
      },
      {
        step: 'Bước 3',
        title: 'Nhân sự & Tài sản cố định',
        description: 'Rà soát sơ đồ phòng ban, nhân sự hoạt động và các thiết bị đến hạn bảo trì hoặc gắn mã QR.',
        href: '/manager/apps/org-hrm/manage',
        cta: 'Quản lý Nhân sự',
      },
    ],
  },
  accountant: {
    subtitle: 'Luồng tác nghiệp cho Kế toán: hạch toán chứng từ thu chi, đối chiếu công nợ và rà soát đề xuất tài chính.',
    steps: [
      {
        step: 'Bước 1',
        title: 'Ghi bút toán Thu / Chi',
        description: 'Nhập các khoản thu hợp đồng, chi lương, chi vận hành và theo dõi kỳ quyết toán đến hạn.',
        href: '/accountant/apps/coop-ledger/postings',
        cta: 'Vào Sổ cái',
      },
      {
        step: 'Bước 2',
        title: 'Duyệt đề xuất tài chính AI',
        description: 'Rà soát bằng chứng SHA-256 và phê duyệt các đề xuất liên quan đến thu chi hoặc tạm ứng.',
        href: '/accountant/ai',
        cta: 'Mở Hộp duyệt tài chính',
      },
      {
        step: 'Bước 3',
        title: 'Đối chiếu Công nợ & Quyết toán',
        description: 'Kiểm tra các bảng quyết toán đến hạn thanh toán và đối chiếu số dư phải thu.',
        href: '/accountant/apps/coop-ledger/settlements',
        cta: 'Xem Quyết toán',
      },
    ],
  },
  officer: {
    subtitle: 'Luồng tác nghiệp cho Trưởng bộ phận / Cán bộ vận hành: điều phối nhân sự, bảo trì tài sản và tiếp nhận khách hàng.',
    steps: [
      {
        step: 'Bước 1',
        title: 'Điều phối phòng ban & nhân sự',
        description: 'Cập nhật danh bạ phòng ban, chức danh và trạng thái nhân sự đang làm việc.',
        href: '/officer/apps/org-hrm/manage',
        cta: 'Mở Nhân sự & phòng ban',
      },
      {
        step: 'Bước 2',
        title: 'Bàn giao & Bảo trì Tài sản',
        description: 'Theo dõi thiết bị đã giao cho nhân viên, xử lý tài sản quá hạn bảo trì và in tem QR kiểm kê.',
        href: '/officer/apps/org-erp/assets',
        cta: 'Mở Tài sản cố định',
      },
      {
        step: 'Bước 3',
        title: 'Tiếp nhận hội thoại khách hàng',
        description: 'Xử lý các phiên tư vấn được AI chuyển giao để giữ phản hồi khách hàng kịp thời.',
        href: '/officer/conversations',
        cta: 'Mở Hội thoại khách',
      },
    ],
  },
  farmer: {
    subtitle: 'Luồng tự phục vụ cho Nhân viên / Thành viên: kiểm tra hồ sơ cá nhân, tài sản được giao và thông báo đơn vị.',
    steps: [
      {
        step: 'Bước 1',
        title: 'Hồ sơ công việc của tôi',
        description: 'Xem phòng ban, chức danh và thông tin nhân sự gắn với tài khoản của bạn.',
        href: '/farmer/apps/org-hrm/mine',
        cta: 'Xem Hồ sơ cá nhân',
      },
      {
        step: 'Bước 2',
        title: 'Tài sản đang giữ & Mã QR',
        description: 'Kiểm tra danh sách thiết bị được bàn giao cho bạn và hạn bảo trì định kỳ.',
        href: '/farmer/apps/org-erp/assets',
        cta: 'Xem Tài sản của tôi',
      },
      {
        step: 'Bước 3',
        title: 'Thông báo & Lịch đơn vị',
        description: 'Cập nhật thông báo nội bộ mới nhất ngay bên dưới bảng điều hành.',
        href: '/farmer/dashboard#notices',
        cta: 'Xem Thông báo',
      },
    ],
  },
}

function greeting(now: Date): string {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: 'numeric', hourCycle: 'h23' }).format(now))
  return hour < 12 ? 'Chào buổi sáng' : hour < 18 ? 'Chào buổi chiều' : 'Chào buổi tối'
}

/** The dashboard of an organization/cooperative without an industry pack: greeting, action hub, role workflow guide, HPDI-Mini & Vitality, and app cards. */
export function CoreDashboard({
  role,
  userName,
  htxName,
  cards,
  vitalityData = null,
  hpdiMini,
  actionHubOn = false,
  dtiStudioHref,
}: {
  role: Role
  userName: string
  htxName: string
  cards: AppCard[]
  vitalityData?: VitalityOverview | VitalityUnavailable | null
  hpdiMini?: HpdiMiniStateView | null
  actionHubOn?: boolean
  dtiStudioHref?: string
}) {
  const now = new Date()
  const date = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now)
  const playbook = ROLE_PLAYBOOK[role]

  // A non-manager's frame has no Vitality panel; when the source could not be read the frame's cell says so and the pulse bar does not repeat it.
  const unreadableInFrame = role !== 'manager' && actionHubOn && hpdiMini !== undefined && !!vitalityData && isVitalityUnavailable(vitalityData)

  return (
    <div className={styles.page}>
      <header className={styles.banner}>
        <p className={styles.coop}>{htxName}</p>
        <h1>{`${greeting(now)}, ${userName}`}</h1>
        <p className={styles.date}>{date}</p>
      </header>

      {actionHubOn && <ActionHubPanel kpiRow={false} />}

      <section className={styles.playbook} aria-label="Nhịp vận hành hôm nay">
        <div className={styles.playbookHead}>
          <h2>Nhịp vận hành trong ngày — Vai trò của bạn</h2>
          <p>{playbook.subtitle}</p>
        </div>
        <div className={styles.stepsGrid}>
          {playbook.steps.map((item) => (
            <article key={item.step} className={styles.stepCard}>
              <span className={styles.stepTag}>{item.step}</span>
              <h3 className={styles.stepTitle}>{item.title}</h3>
              <p className={styles.stepDesc}>{item.description}</p>
              <Link href={item.href} className={styles.stepAction}>
                <span>{item.cta}</span>
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </article>
          ))}
        </div>
      </section>

      {hpdiMini !== undefined && (actionHubOn
        ? <HpdiVitalityFrame state={hpdiMini} vitality={role === 'manager' ? vitalityData : undefined} dtiStudioHref={dtiStudioHref} emptyText={unreadableInFrame ? 'Không đọc được dữ liệu sức sống tổ chức' : undefined} />
        : <HpdiMiniCard state={hpdiMini} />)}

      {role === 'manager' && vitalityData && !(actionHubOn && hpdiMini !== undefined) && (
        <VitalityStrategyPanel initialData={vitalityData} />
      )}

      {role !== 'manager' && vitalityData && isVitalityUnavailable(vitalityData) && !unreadableInFrame && (
        <section className={styles.pulseBar} aria-label="Sức sống tổ chức">
          <div className={styles.pulseInfo}>
            <strong>Sức sống tổ chức: Không đọc được dữ liệu</strong>
          </div>
        </section>
      )}

      {role !== 'manager' && vitalityData && !isVitalityUnavailable(vitalityData) && (
        <section className={styles.pulseBar} aria-label="Sức sống tổ chức">
          <div className={styles.pulseInfo}>
            <strong>
              Sức sống tổ chức: {vitalityData.snapshot.overallScore !== null ? `${vitalityData.snapshot.overallScore}/100 (${compositeLabelVi(vitalityData.snapshot.coverage)})` : 'Chưa đủ dữ liệu'} ·{' '}
              {/* With a composite the label already says X/5 trụ cột; without one the coverage is shown here, once. */}
              {vitalityData.snapshot.overallScore === null &&
                `${vitalityData.snapshot.coverage.measuredPillars}/${vitalityData.snapshot.coverage.totalPillars} trụ cột · `}
              {DATA_PROVENANCE_LABELS_VI[vitalityData.snapshot.dataStatus]} · {vitalityData.snapshot.stateLabelVi}
            </strong>
            <span>{vitalityData.snapshot.diagnosisVi}</span>
          </div>
        </section>
      )}
      <AppCards cards={cards} />
      {cards.length === 0 && (
        <section className={styles.empty} aria-label="Ứng dụng">
          <EmptyState
            icon={<LayoutGrid size={32} />}
            title={role === 'manager' ? 'Chưa có ứng dụng nào đưa số liệu lên đây.' : 'Chưa có số liệu nào từ ứng dụng.'}
            description={role === 'manager' ? 'Mở Kho ứng dụng để cài và bật ứng dụng cho đơn vị.' : undefined}
            action={role === 'manager' ? <Link href="/manager/app-store" className={styles.storeLink}>Kho ứng dụng</Link> : undefined}
          />
        </section>
      )}

      <div id="notices">
        <NoticesAndWeather role={role} />
      </div>
    </div>
  )
}
