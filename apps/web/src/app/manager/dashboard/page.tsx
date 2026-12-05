// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import React from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { CalendarDays, ChevronRight, Globe, BarChart3 } from 'lucide-react'

import { GetHtxProfileUseCase } from '@/application/useCases/GetHtxProfileUseCase'
import { PrismaHtxProfileRepository } from '@/infrastructure/db/repositories/PrismaHtxProfileRepository'
import { PrismaInstalledAppRepository } from '@/infrastructure/db/repositories/prisma-installed-app-repository'
import { prisma } from '@/infrastructure/db/prisma.client'
import { NotFoundError } from '@/domain/errors'
import { auth } from '@/auth'
import { requireTenant } from '@/lib/api/tenant'
import { loadDirectorBoard } from '@/lib/board/director-board-data'
import { loadHpdiMaturity } from '@/lib/board/hpdi-data'
import { loadHpdiMiniCard } from '@/lib/board/hpdi-mini-data'
import { isHpdiAssessmentEnabled } from '@/lib/flags/hpdi-assessment'
import { isActionHubEnabled } from '@/lib/flags/action-hub'
import { isShowcaseModeEnabled } from '@/lib/flags/showcase-mode'
import { ActionHubPanel } from '@/components/features/action-hub/ActionHubPanel'
import { HpdiVitalityFrame } from '@/components/features/action-hub/HpdiVitalityFrame'
import { HpdiMaturityCard } from '@/components/features/board/HpdiMaturityCard'
import { HpdiMiniCard } from '@/components/features/assessment/HpdiMiniCard'
import { isTeaOrUnknown } from '@/domain/packs/tea-scope'
import { loadDashboardCards } from '@/lib/apps/dashboard-loader'
import { loadOrganizationVitality } from '@/infrastructure/db/vitality/vitality-services'
import { VitalityStrategyPanel } from '@/components/features/vitality/VitalityStrategyPanel'
import { CoreDashboard } from '@/components/features/core-dashboard/CoreDashboard'
import { AppCards } from '@/components/features/core-dashboard/AppCards'

import { NoticesAndWeather, RainAlert } from '@/components/features/dashboard/NoticesAndWeather'
import { PendingJournals } from '@/components/features/dashboard/PendingJournals'
import { DirectorBoardView } from '@/components/features/board/DirectorBoardView'
import styles from './Dashboard.module.css'
import boardStyles from '@/components/features/board/board.module.css'

/** The analysis mini-app's id in its manifest (miniapps/htx-dashboard/app.yaml). */
const ANALYSIS_APP_ID = 'htx-dashboard'

function getGreeting(now: Date): string {
  const vnTime = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }))
  const hour = vnTime.getHours()
  if (hour < 12) return 'Chào buổi sáng'
  if (hour < 18) return 'Chào buổi chiều'
  return 'Chào buổi tối'
}

function formatDate(date: Date): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(date)
}

const ACTIVITY_LABELS: Record<string, string> = {
  SOWING: 'Gieo trồng',
  FERTILIZING: 'Bón phân',
  SPRAYING: 'Phun thuốc',
  IRRIGATION: 'Tưới tiêu',
  HARVEST: 'Thu hoạch',
  PRUNING: 'Đốn chè',
  OTHER: 'Khác',
}

function DashboardHeader({ htxName, showSections = true }: { htxName: string; showSections?: boolean }) {
  return (
    <>
      <header className={styles.workspaceHeading}>
        <div className={styles.workspaceTitle}>Bảng điều hành HTX</div>
        {htxName && <p>{htxName}</p>}
      </header>
      {showSections && (
        <nav className={styles.workspaceSections} aria-label="Các mục bảng điều hành">
          <a href="#dashboard-operations">Điều hành</a>
          <a href="#dashboard-hpdi">Trục H–P–D–I</a>
          <a href="#dashboard-alerts">Cảnh báo</a>
          <a href="#dashboard-apps">Plugin</a>
        </nav>
      )}
    </>
  )
}

export default async function ManagerDashboard() {
  const session = await auth()
  if (!session || session.user?.role !== 'manager') {
    redirect('/login')
  }

  const { htxCode, userId } = await requireTenant()
  const today = new Date()
  const hpdiMiniOn = isHpdiAssessmentEnabled()
  const actionHubOn = isActionHubEnabled()
  const showcaseOn = isShowcaseModeEnabled()
  const dtiStudioHref = showcaseOn ? '/manager/dashboard/dti-hpdi' : undefined
  const showLegacyTeaHpdi = !hpdiMiniOn || !showcaseOn

  const profileRepo = new PrismaHtxProfileRepository(prisma)
  const useCase = new GetHtxProfileUseCase(profileRepo)

  let hasProfile = false
  let profileId = ''
  let htxName = ''
  let seasonLabel = ''
  let enabledPacks: string[] | undefined

  try {
    const profile = await useCase.execute(htxCode)
    hasProfile = true
    profileId = profile.id
    htxName = profile.name ?? ''
    seasonLabel = profile.season_label ?? ''
    enabledPacks = profile.enabledPacks
  } catch (error) {
    if (error instanceof NotFoundError) {
      hasProfile = false
    } else {
      throw error
    }
  }

  // A profile that does not say its packs is read as a tea cooperative, as it was before packs existed.
  if (hasProfile && !isTeaOrUnknown(enabledPacks)) {
    const [cards, vitalityData, hpdiMini] = await Promise.all([
      loadDashboardCards('manager', htxCode),
      loadOrganizationVitality(htxCode, htxName),
      hpdiMiniOn ? loadHpdiMiniCard(profileId, userId, 'manager', today) : undefined,
    ])
    return <CoreDashboard role="manager" userName={session.user.name || 'Giám đốc'} htxName={htxName} cards={cards} vitalityData={vitalityData} hpdiMini={hpdiMini} actionHubOn={actionHubOn} dtiStudioHref={dtiStudioHref} />
  }

  let pending: { id: string; activity_type: string; entry_date: Date; activities?: { product_name: string | null }[]; parcel: { parcel_code: string; household: { name: string } } }[] = []
  let board = null as Awaited<ReturnType<typeof loadDirectorBoard>> | null
  let hpdi: Awaited<ReturnType<typeof loadHpdiMaturity>> = null
  let vitality = null as Awaited<ReturnType<typeof loadOrganizationVitality>> | null
  let hpdiMini: Awaited<ReturnType<typeof loadHpdiMiniCard>> | undefined
  let analysisEnabled = false
  let cards: Awaited<ReturnType<typeof loadDashboardCards>> = []

  if (hasProfile && profileId) {
    const [entries, loaded, loadedHpdi, loadedVitality, enabled, loadedCards, loadedMini] = await Promise.all([
      prisma.journalEntry.findMany({
        where: { parcel: { household: { htx_profile_id: profileId } }, status: 'PENDING_APPROVAL' },
        orderBy: { entry_date: 'desc' },
        take: 5,
        select: {
          id: true,
          activity_type: true,
          entry_date: true,
          activities: { select: { product_name: true }, take: 1 },
          parcel: { select: { parcel_code: true, household: { select: { name: true } } } }
        }
      }),
      loadDirectorBoard(profileId, today, 'manager'),
      showLegacyTeaHpdi ? loadHpdiMaturity(profileId, htxCode, today) : Promise.resolve(null),
      loadOrganizationVitality(htxCode, htxName),
      new PrismaInstalledAppRepository().isEnabledFor(ANALYSIS_APP_ID, htxCode).catch(() => false),
      loadDashboardCards('manager', htxCode),
      hpdiMiniOn ? loadHpdiMiniCard(profileId, userId, 'manager', today) : undefined,
    ])
    hpdiMini = loadedMini
    pending = entries
    board = loaded
    hpdi = loadedHpdi
    vitality = loadedVitality
    analysisEnabled = enabled
    cards = loadedCards
  }

  return (
    <div className={styles.workspacePage}>
      <DashboardHeader htxName={htxName} showSections={Boolean(hasProfile && board)} />
      <div className={styles.workspaceContent}>
        {hasProfile && (
          <header className={styles.workspaceGreeting}>
            <div>
              <h1>{getGreeting(today)}, {session.user.name || 'Trưởng HTX'}</h1>
              <p className={styles.workspaceDate}>
                <CalendarDays size={16} aria-hidden="true" />
                {[formatDate(today), seasonLabel].filter(Boolean).join(' · ')}
              </p>
            </div>
          </header>
        )}
        {actionHubOn && hasProfile && <ActionHubPanel kpiRow />}
        {hasProfile && board ? (
          <>
            <section id="dashboard-operations" className={styles.workspaceSection} aria-labelledby="dashboard-operations-title">
              <h2 id="dashboard-operations-title">Sáu chỉ số điều hành</h2>
              <DirectorBoardView board={board} role="manager" />
            </section>

            <nav className={`${boardStyles.linkRow} ${boardStyles.managerLinks}`} aria-label="Liên kết khác">
              {analysisEnabled && (
                <Link href={`/manager/apps/${ANALYSIS_APP_ID}`} className={boardStyles.linkChip}>
                  <BarChart3 size={18} aria-hidden="true" />
                  <span>Phân tích chi tiết</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </Link>
              )}
              <Link href="/manager/bulletin" className={boardStyles.linkChip}>
                <Globe size={18} aria-hidden="true" />
                <span>Giá chè thế giới</span>
                <ChevronRight size={16} aria-hidden="true" />
              </Link>
            </nav>

            <section id="dashboard-hpdi" className={styles.workspaceSection} aria-labelledby={showcaseOn && hpdiMiniOn ? 'dashboard-hpdi-title' : undefined}>
              {showcaseOn && hpdiMiniOn && <h2 id="dashboard-hpdi-title">Trục H–P–D–I &amp; Sức sống số</h2>}
              {showLegacyTeaHpdi && <HpdiMaturityCard hpdi={hpdi} interactive legacyNamed={hpdiMiniOn} />}
              {hpdiMini !== undefined
                ? (actionHubOn
                    ? <HpdiVitalityFrame state={hpdiMini} vitality={vitality} dtiStudioHref={dtiStudioHref} />
                    : (
                      <>
                        <HpdiMiniCard state={hpdiMini} showcaseStudioOpen={showcaseOn} />
                        {vitality && <VitalityStrategyPanel initialData={vitality} />}
                      </>
                    ))
                : (vitality && <VitalityStrategyPanel initialData={vitality} />)}
            </section>

            <section id="dashboard-alerts" className={styles.workspaceSection} aria-labelledby="dashboard-alerts-title">
              <h2 id="dashboard-alerts-title">Cảnh báo và việc chờ xử lý</h2>
              <RainAlert />
              <NoticesAndWeather />
              <Link href="/manager/ai" className={boardStyles.linkChip}>Mở hàng chờ duyệt AI</Link>
            </section>

            <div className={styles.journalSection}>
              <PendingJournals rows={pending.map(entry => ({
                id: entry.id,
                parcel: entry.parcel.parcel_code,
                household: entry.parcel.household.name,
                activity: ACTIVITY_LABELS[entry.activity_type] ?? entry.activity_type,
                material: entry.activities?.[0]?.product_name || '—',
                date: entry.entry_date.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
              }))} />
            </div>

            <section id="dashboard-apps" className={styles.workspaceSection} aria-labelledby="dashboard-apps-title">
              <h2 id="dashboard-apps-title">Ứng dụng đang vận hành</h2>
              {cards.length ? <AppCards cards={cards} /> : (
                <p className={boardStyles.muted}>Chưa có ứng dụng cung cấp số liệu. <Link href="/manager/app-store">Mở Kho ứng dụng</Link></p>
              )}
            </section>
          </>
        ) : hasProfile ? (
          <p role="alert" className={boardStyles.failed}>Chưa tải được bảng điều hành. Vui lòng tải lại trang.</p>
        ) : (
          <>
            <h1 className={styles.heading}>Tổng quan — Trưởng HTX</h1>
            <p className={styles.welcomeText}>Chào mừng bạn đến với bảng điều khiển dành cho Trưởng Hợp tác xã.</p>
            <section className={styles.ctaCard} aria-labelledby="onboarding-cta-title">
              <h2 id="onboarding-cta-title" className={styles.ctaTitle}>Chưa thiết lập Hợp tác xã</h2>
              <p className={styles.ctaDesc}>Bạn cần cập nhật thông tin Hợp tác xã trước khi sử dụng các tính năng khác.</p>
              <Link href="/manager/profile" className={styles.ctaButton}>
                Thiết lập ngay
              </Link>
            </section>
          </>
        )}
      </div>
    </div>
  )
}
