// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import type { HpdiMiniStateView } from '@/application/hpdi/hpdi-mini-views'
import type { HpdiMiniRole } from '@/domain/hpdi/hpdi-mini-assessment'
import { HPDI_EVIDENCE_STALE_DAYS, HPDI_MINI_SELF_ASSESSMENT_LABEL_VI, HPDI_MINI_WARNING_VI } from '@/domain/hpdi/hpdi-mini'
import { DATA_PROVENANCE_LABELS_VI } from '@/domain/shared/data-provenance'
import { BoardBlock } from '@/components/features/board/BoardBlock'
import boardStyles from '@/components/features/board/board.module.css'
import { HpdiRadar } from './HpdiRadar'
import { HpdiMiniActions } from './HpdiMiniWizard'

const ROLE_LABEL_VI: Record<HpdiMiniRole, string> = { manager: 'quản lý', officer: 'cán bộ', accountant: 'kế toán' }
const FULL_LOCKED_VI = 'Đánh giá đầy đủ theo bộ chỉ số DTI: chưa mở vì bộ tiêu chí chưa được duyệt'
const SHOWCASE_STUDIO_NOTE_VI = 'Công thức chuẩn: hpdi-formula@1.0.0 · H = 100 − (P + D + I) · Đối chiếu đầy đủ 28 giải pháp QĐ 1567 ở thanh Studio 3 tầng phía trên.'
const EXPECTED_ROLES = 3

const dateVi = (iso: string) => new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: 'numeric', month: 'numeric', year: 'numeric' }).format(new Date(iso))

/** The HPDI-Mini card: a self-assessment region of its own, separate from the tea H-P-D-I card. Its action buttons come from HpdiMiniActions. */
export function HpdiMiniCard({ state, showcaseStudioOpen = false }: { state: HpdiMiniStateView | null; showcaseStudioOpen?: boolean }) {
  // The title comes from the view's labelVi; the constant is the fallback for the error and not-assessed states and for an empty label.
  const title = state?.latest?.labelVi || HPDI_MINI_SELF_ASSESSMENT_LABEL_VI
  if (!state) {
    return (
      <div className={boardStyles.wide}>
        <BoardBlock title={title} failedText="Chưa tải được mức HPDI-Mini.">{null}</BoardBlock>
      </div>
    )
  }
  const { latest, draft } = state
  return (
    <div className={boardStyles.wide}>
      <BoardBlock title={title}>
        {!latest && !draft && (
          <>
            <p className={boardStyles.bigValue}>Chưa đánh giá</p>
            <p className={boardStyles.muted}>Chưa có lần tự đánh giá nào cho hợp tác xã.</p>
          </>
        )}

        {latest && latest.freshness === 'stale' && (
          <>
            <p className={boardStyles.line}>{`Chưa đủ bằng chứng: lần tự đánh giá gần nhất ngày ${dateVi(latest.assessedAt)} đã quá ${HPDI_EVIDENCE_STALE_DAYS} ngày`}</p>
          </>
        )}

        {latest && latest.freshness === 'fresh' && (
          <>
            <p className={boardStyles.muted}>{HPDI_MINI_WARNING_VI}</p>
            {latest.level !== null && <p className={boardStyles.bigValue}>{`Mức ${latest.level}`}</p>}
            {latest.scores && latest.radar && <HpdiRadar radii={latest.radar.radii} scores={latest.scores} />}
            <p className={boardStyles.muted}>
              {`Tự khai bởi ${latest.source.respondentCount} người (vai ${latest.source.respondentRoles.map(role => ROLE_LABEL_VI[role]).join(', ')}), chốt ngày ${dateVi(latest.assessedAt)}`}
            </p>
            <p className={boardStyles.muted}>{`Loại dữ liệu: ${DATA_PROVENANCE_LABELS_VI[latest.dataStatus]}`}</p>
            <p className={boardStyles.muted}>{`Phương pháp: ${latest.methodId}`}</p>
          </>
        )}

        {draft && (
          <>
            <p className={boardStyles.line}>{`Đang thu ý kiến: ${draft.answeredRoles.length}/${EXPECTED_ROLES} vai đã trả lời`}</p>
            {draft.answeredRoles.length > 0 && (
              <p className={boardStyles.muted}>{`Đã trả lời: ${draft.answeredRoles.map(role => ROLE_LABEL_VI[role]).join(', ')}`}</p>
            )}
          </>
        )}

        <HpdiMiniActions state={state} />
        <p className={boardStyles.muted}>{showcaseStudioOpen ? SHOWCASE_STUDIO_NOTE_VI : FULL_LOCKED_VI}</p>
      </BoardBlock>
    </div>
  )
}
