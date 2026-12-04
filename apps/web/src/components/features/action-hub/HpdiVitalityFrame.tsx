// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import type { HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import { HpdiMiniCard } from '@/components/features/assessment/HpdiMiniCard'
import { BoardBlock } from '@/components/features/board/BoardBlock'
import boardStyles from '@/components/features/board/board.module.css'
import styles from './action-hub.module.css'

const VITALITY_TITLE = 'Sức sống số (Vitality)'

/** The two readings side by side and never merged: the HPDI-Mini self-assessment, and the Vitality slot, which this version does not compute. The slot carries no number. */
export function HpdiVitalityFrame({ state }: { state: HpdiMiniStateView | null }) {
  return (
    <div className={boardStyles.grid}>
      <div className={styles.cell}>
        <HpdiMiniCard state={state} />
      </div>
      <div className={styles.cell}>
        <BoardBlock title={VITALITY_TITLE}>
          <p className={boardStyles.muted}>Chưa có ở bản này.</p>
        </BoardBlock>
      </div>
    </div>
  )
}
