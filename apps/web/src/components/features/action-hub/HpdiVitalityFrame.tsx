// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import Link from 'next/link'
import type { VitalityOverview } from '@/application/vitality/GenerateVitalityStrategyUseCase'
import type { HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import type { VitalityUnavailable } from '@/domain/vitality/organization-vitality'
import { HpdiMiniCard } from '@/components/features/assessment/HpdiMiniCard'
import { BoardBlock } from '@/components/features/board/BoardBlock'
import { VitalityStrategyPanel } from '@/components/features/vitality/VitalityStrategyPanel'
import boardStyles from '@/components/features/board/board.module.css'
import styles from './action-hub.module.css'

const VITALITY_TITLE = 'Sức sống số (Vitality)'

/**
 * The two readings side by side and strictly separated (WP08-03): HPDI maturity on the left,
 * and Organization Vitality (5 pillars + strategy) on the right when available in Workspace.
 */
export function HpdiVitalityFrame({
  state,
  vitality,
  dtiStudioHref,
  emptyText = 'Chưa có ở bản này.',
}: {
  state: HpdiMiniStateView | null
  vitality?: VitalityOverview | VitalityUnavailable | null
  dtiStudioHref?: string
  /** The text of the Vitality cell when no reading is given. */
  emptyText?: string
}) {
  return (
    <div className={styles.section}>
      {dtiStudioHref && (
        <div className={styles.studioBar}>
          <span>Đối chiếu đủ 3 tầng chuẩn QĐ 1567/QĐ-BKHCN: Full DTI (28 giải pháp · TOPSIS) ↔ HPDI ↔ 5 trụ Vitality</span>
          <Link href={dtiStudioHref} className={styles.action}>
            Mở Studio 3 tầng
          </Link>
        </div>
      )}
      <div className={boardStyles.grid}>
        <div className={styles.cell}>
          <HpdiMiniCard state={state} showcaseStudioOpen={Boolean(dtiStudioHref)} />
        </div>
        {vitality ? (
          <section className={styles.cell} aria-label={VITALITY_TITLE}>
            <VitalityStrategyPanel initialData={vitality} />
          </section>
        ) : (
          <div className={styles.cell}>
            <BoardBlock title={VITALITY_TITLE}>
              <p className={boardStyles.muted}>{emptyText}</p>
            </BoardBlock>
          </div>
        )}
      </div>
    </div>
  )
}
