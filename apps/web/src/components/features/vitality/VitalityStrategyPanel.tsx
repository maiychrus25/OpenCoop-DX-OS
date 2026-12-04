// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useState } from 'react'
import Link from 'next/link'
import { Activity, ArrowRight, CheckCircle2, RefreshCw, Sparkles } from 'lucide-react'
import type { SerializedStrategyPlan, VitalityOverview } from '@/application/vitality/GenerateVitalityStrategyUseCase'
import { DATA_PROVENANCE_LABELS_VI } from '@/domain/shared/data-provenance'
import { compositeLabelVi, formatVndCompact, isVitalityUnavailable, pillarNoScoreLabelVi, type VitalityUnavailable } from '@/domain/vitality/organization-vitality'
import styles from './VitalityStrategyPanel.module.css'

const KIND_LABELS: Record<string, string> = {
  miniapp: 'Ứng dụng số',
  training: 'Đào tạo',
  partner: 'Đối tác',
  expand: 'Mở rộng',
  outside: 'Quản trị',
}

function formatGoalValue(value: number, unitVi: string): string {
  if (unitVi === '₫' || unitVi === 'đồng') return formatVndCompact(value)
  return `${new Intl.NumberFormat('vi-VN').format(value)} ${unitVi}`.trim()
}

export function VitalityStrategyPanel({ initialData }: { initialData: VitalityOverview | VitalityUnavailable | null }) {
  const unavailable = isVitalityUnavailable(initialData)
  const [data, setData] = useState<VitalityOverview | null>(unavailable ? null : initialData)
  const [busy, setBusy] = useState<'propose' | 'approve' | null>(null)
  // A draft made on this page for display only: it is stored nowhere and has no proposal.
  const [preview, setPreview] = useState<SerializedStrategyPlan | null>(null)
  const [message, setMessage] = useState<{ tone: 'info' | 'ok' | 'error'; text: string } | null>(null)

  if (!data) {
    return unavailable ? (
      <section className={styles.panel} role="status" data-testid="vitality-strategy-unavailable">
        <p className={styles.diagnosis}>Không đọc được dữ liệu sức sống tổ chức</p>
      </section>
    ) : null
  }

  const { snapshot, season, adoptedPlan, draftPlan, pendingProposalId } = data
  const activePlan: SerializedStrategyPlan | null = preview ?? draftPlan ?? adoptedPlan
  const isPreview = Boolean(preview)
  const isDraft = !isPreview && Boolean(draftPlan && pendingProposalId)

  async function handlePropose() {
    setBusy('propose')
    setMessage(null)
    try {
      const res = await fetch('/api/vitality/strategy-propose', { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.data) {
        setMessage({ tone: 'error', text: json.error?.message || 'Chưa lập được bản nháp chiến lược.' })
        return
      }
      setPreview((json.data as VitalityOverview).draftPlan)
      setMessage({ tone: 'info', text: `Đã lập bản nháp chiến lược ${json.data.season}. Bản này chỉ để xem: chưa gửi duyệt, vì đường duyệt qua tác nhân AI chưa có trong bản này.` })
    } catch {
      setMessage({ tone: 'error', text: 'Lỗi kết nối máy chủ khi phân tích sức sống.' })
    } finally {
      setBusy(null)
    }
  }

  async function handleApprove() {
    if (!pendingProposalId) return
    setBusy('approve')
    setMessage(null)
    try {
      const res = await fetch(`/api/agent/proposals/${pendingProposalId}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approve', note: 'Phê duyệt từ bảng Sức sống Tổ chức' }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setMessage({ tone: 'error', text: json.error?.message || 'Không phê duyệt được chiến lược này.' })
        return
      }
      const refresh = await fetch('/api/vitality')
      const refreshed = await refresh.json().catch(() => ({}))
      if (refresh.ok && refreshed.data) {
        setData(refreshed.data as VitalityOverview)
      }
      setMessage({ tone: 'ok', text: 'Đã phê duyệt và kích hoạt chiến lược quý mới cho tổ chức.' })
    } catch {
      setMessage({ tone: 'error', text: 'Lỗi kết nối khi phê duyệt chiến lược.' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className={styles.panel} aria-labelledby="vitality-strategy-title" data-testid="vitality-strategy-panel">
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <p className={styles.eyebrow}>
            <Activity size={14} aria-hidden="true" />
            AI Sức sống Tổ chức & Cố vấn Chiến lược
          </p>
          <div className={styles.titleRow}>
            <h2 id="vitality-strategy-title">{data.orgName}</h2>
            <span className={styles.scoreBadge}>
              {snapshot.overallScore !== null ? `${snapshot.overallScore}/100` : 'Chưa đủ dữ liệu'}
            </span>
            <span className={styles.modelMeta}>{snapshot.coverage.measuredPillars}/{snapshot.coverage.totalPillars} trụ cột</span>
            <span className={styles.modelMeta}>{DATA_PROVENANCE_LABELS_VI[snapshot.dataStatus]}</span>
            {snapshot.overallScore !== null && <span className={styles.modelMeta}>{compositeLabelVi(snapshot.coverage)}</span>}
            <span className={styles.statePill} data-state={snapshot.state}>
              {snapshot.stateLabelVi}
            </span>
          </div>
          <p className={styles.diagnosis}>{snapshot.diagnosisVi}</p>
        </div>

        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={handlePropose}
            disabled={busy !== null}
            data-testid="vitality-propose-btn"
          >
            <RefreshCw size={15} aria-hidden="true" />
            {busy === 'propose' ? 'AI đang phân tích...' : 'AI Chẩn đoán & Lập bản nháp chiến lược'}
          </button>
          <Link href="/manager/ai" className={styles.secondaryLink}>
            Hộp duyệt AI
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </div>
      </div>

      {message && (
        <div className={styles.feedbackBanner} data-tone={message.tone} role="status">
          {message.text}
        </div>
      )}

      <div className={styles.pillarsGrid}>
        {snapshot.pillars.map((pillar) => (
          <article key={pillar.key} className={styles.pillarCard} data-status={pillar.status}>
            <div className={styles.pillarTop}>
              <span className={styles.pillarName}>{pillar.nameVi}</span>
              {pillar.score !== null ? (
                <span className={styles.pillarScoreGroup}>
                  <span className={styles.pillarScore}>{`${pillar.score}/100`}</span>
                  <span className={styles.pillarProvenance}>{DATA_PROVENANCE_LABELS_VI[pillar.dataStatus]}</span>
                </span>
              ) : (
                <span className={styles.pillarNoScore}>{pillarNoScoreLabelVi(pillar)}</span>
              )}
            </div>
            {pillar.score !== null && (
              <div className={styles.barTrack} aria-hidden="true">
                <div className={styles.barFill} style={{ width: `${pillar.score}%` }} />
              </div>
            )}
            <p className={styles.pillarBasis}>{pillar.basisVi}</p>
          </article>
        ))}
      </div>

      <div className={styles.strategyBox}>
        <div className={styles.strategyHead}>
          <div className={styles.strategyTitle}>
            <Sparkles size={17} aria-hidden="true" />
            <h3>Chiến lược Quý {season}</h3>
            {activePlan && (
              <span className={styles.statusTag} data-kind={isDraft || isPreview ? 'draft' : 'adopted'}>
                {isPreview ? 'Bản nháp · Chưa gửi duyệt' : isDraft ? 'Bản AI đề xuất · Chờ Giám đốc duyệt' : 'Đang áp dụng'}
              </span>
            )}
            {data.model && <span className={styles.modelMeta}>Nguồn phân tích: {data.model}</span>}
          </div>

          {isDraft && pendingProposalId && (
            <div className={styles.headerActions}>
              <button
                type="button"
                className={styles.approveBtn}
                onClick={handleApprove}
                disabled={busy !== null}
                data-testid="vitality-approve-btn"
              >
                <CheckCircle2 size={15} aria-hidden="true" />
                {busy === 'approve' ? 'Đang áp dụng...' : 'Phê duyệt & Áp dụng Chiến lược'}
              </button>
              <Link href={`/manager/ai?proposal=${pendingProposalId}`} className={styles.secondaryLink}>
                Xem bằng chứng SHA-256
              </Link>
            </div>
          )}
        </div>

        {isPreview && (
          <p className={styles.pillarBasis} data-testid="vitality-preview-note">
            Đây là bản nháp chỉ để xem, không được lưu và chưa gửi duyệt. Việc duyệt qua tác nhân AI chưa có trong bản này.
          </p>
        )}

        {activePlan ? (
          <div className={styles.strategyColumns}>
            {activePlan.goals.length > 0 && (
              <div className={styles.subSection}>
                <h4>Mục tiêu đo lường</h4>
                <ul className={styles.goalList}>
                  {activePlan.goals.map((goal) => (
                    <li key={goal.key} className={styles.goalItem}>
                      <span className={styles.goalLabel}>{goal.label_vi}</span>
                      <span className={styles.goalNumbers}>
                        Đích: {formatGoalValue(goal.target, goal.unit_vi)}
                        <small>Hiện tại: {formatGoalValue(goal.baseline, goal.unit_vi)}</small>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className={styles.subSection}>
              <h4>Ưu tiên trọng tâm & Sáng kiến</h4>
              <ul className={styles.priorityList}>
                {activePlan.priorities.map((priority, idx) => (
                  <li key={`${idx}-${priority}`} className={styles.priorityItem}>
                    <span>{idx + 1}.</span>
                    <span>{priority}</span>
                  </li>
                ))}
              </ul>
              {activePlan.initiatives.length > 0 && (
                <ul className={styles.initiativeList}>
                  {activePlan.initiatives.map((item, idx) => (
                    <li key={`${idx}-${item.title_vi}`} className={styles.initiativeItem}>
                      <span className={styles.kindTag}>{KIND_LABELS[item.kind] ?? item.kind}</span>
                      <span>{item.title_vi}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : (
          <p className={styles.pillarBasis}>
            Chưa có bản chiến lược nào trong quý {season}. Nhấn{' '}
            <strong>&ldquo;AI Chẩn đoán & Lập bản nháp chiến lược&rdquo;</strong> để AI phân tích 5 trụ cột sức sống và lập bản nháp kế hoạch hành động.
          </p>
        )}
      </div>
    </section>
  )
}
