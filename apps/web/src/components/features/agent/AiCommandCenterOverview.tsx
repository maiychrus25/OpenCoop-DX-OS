// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import Link from 'next/link'
import { ShieldCheck } from 'lucide-react'
import { profileRef, type AgentProfile } from '@/domain/agent/agent-registry'
import styles from './AiCommandCenterOverview.module.css'

export interface AiCommandCenterBudgetSummary {
  month: string
  limit: number | null
  spent: number
  reserved: number
  level: string
}

export interface AiCommandCenterOverviewProps {
  openProposals: number
  autopilotEnabled: boolean
  autopilotDailyCap: number
  autopilotUnlockedCount: number
  autopilotPendingCount: number
  autopilotStopReason: string | null
  monthlyBudget: AiCommandCenterBudgetSummary | null
  agents: readonly AgentProfile[]
  workflowRunsHref?: string
  careQueueHref?: string
}

const VND = new Intl.NumberFormat('vi-VN')

const BUDGET_BADGE: Record<string, { label: string; tone: 'ok' | 'warn' | 'bad' | 'muted' }> = {
  ok: { label: 'Trong ngưỡng an toàn', tone: 'ok' },
  warn_80: { label: 'Chạm mốc 80%', tone: 'warn' },
  exhausted: { label: 'Chạm trần tháng', tone: 'bad' },
  unknown_error: { label: 'Khóa an toàn chi phí', tone: 'bad' },
}

const PILL_CLASS: Record<'ok' | 'warn' | 'bad' | 'muted', string> = {
  ok: styles.pillOk,
  warn: styles.pillWarn,
  bad: styles.pillBad,
  muted: styles.pillMuted,
}

function formatVnd(amount: number): string {
  return `${VND.format(Math.round(amount))} đ`
}

/** Manager AI Command Center overview (UX11 views S25-S26): HITL queue, Autopilot + Emergency Brake, FinOps budget, and 14-agent "5 RÕ" registry. */
export function AiCommandCenterOverview({
  openProposals,
  autopilotEnabled,
  autopilotDailyCap,
  autopilotUnlockedCount,
  autopilotPendingCount,
  autopilotStopReason,
  monthlyBudget,
  agents,
  workflowRunsHref,
  careQueueHref,
}: AiCommandCenterOverviewProps) {
  const budgetState = monthlyBudget ? (BUDGET_BADGE[monthlyBudget.level] ?? { label: monthlyBudget.level, tone: 'muted' as const }) : null

  return (
    <section className={styles.panel} aria-labelledby="ai-command-center-heading">
      <header className={styles.header}>
        <div className={styles.titleGroup}>
          <h1 id="ai-command-center-heading" className={styles.title}>
            Trung tâm điều hành AI (AI Command Center)
          </h1>
          <p className={styles.subtitle}>
            Điều phối đề xuất HITL, kiểm soát tự hành & phanh khẩn cấp, định mức FinOps theo tháng và hồ sơ bất biến của {agents.length} Agent.
          </p>
        </div>
        <span className={styles.badge}>
          <ShieldCheck size={15} aria-hidden="true" />
          Chuẩn 5 RÕ · HITL & FinOps
        </span>
      </header>

      <div className={styles.kpiGrid}>
        <article className={styles.card}>
          <p className={styles.cardLabel}>1. Hàng chờ duyệt HITL</p>
          <p className={styles.cardValue}>{openProposals} đề xuất mở</p>
          <p className={styles.cardMeta}>
            Mọi bút toán tiền, phân công hay tin nhắn ra ngoài đều phải qua con người xác nhận và lưu vết SHA-256.
          </p>
          <div className={styles.statusRow}>
            <span className={openProposals > 0 ? styles.pillWarn : styles.pillOk}>
              {openProposals > 0 ? 'Cần phê duyệt ngay' : 'Đã xử lý sạch hàng chờ'}
            </span>
          </div>
        </article>

        <article className={styles.card}>
          <p className={styles.cardLabel}>2. Tự hành & Phanh khẩn cấp</p>
          <p className={styles.cardValue}>{autopilotEnabled ? 'Bật có kiểm soát' : 'Khóa HITL 100%'}</p>
          <p className={styles.cardMeta}>
            {autopilotUnlockedCount} loại việc · Trần {autopilotDailyCap} lượt/ngày · {autopilotPendingCount} đề xuất đang chờ khung giờ.
          </p>
          <div className={styles.statusRow}>
            <span className={autopilotEnabled ? styles.pillOk : styles.pillMuted}>
              {autopilotEnabled ? 'Autopilot hoạt động' : 'Autopilot tắt'}
            </span>
            {autopilotStopReason && <span className={styles.pillBad}>Phanh: {autopilotStopReason}</span>}
          </div>
          <div className={styles.cardActions}>
            <Link href="/manager/ai/settings" className={styles.actionLink}>
              Cấu hình & Phanh khẩn cấp
            </Link>
          </div>
        </article>

        <article className={styles.card}>
          <p className={styles.cardLabel}>3. Ngân sách FinOps {monthlyBudget ? `tháng ${monthlyBudget.month}` : ''}</p>
          <p className={styles.cardValue}>{monthlyBudget ? formatVnd(monthlyBudget.spent) : 'Chưa có số liệu'}</p>
          <p className={styles.cardMeta}>
            {monthlyBudget
              ? `Đang giữ chỗ (reserved): ${formatVnd(monthlyBudget.reserved)} · ${monthlyBudget.limit !== null ? `Trần tháng: ${formatVnd(monthlyBudget.limit)}` : 'Chưa đặt trần tháng'}`
              : 'Hệ thống tự chặn lượt AI có phí nếu không đọc được định mức tháng.'}
          </p>
          {budgetState && (
            <div className={styles.statusRow}>
              <span className={PILL_CLASS[budgetState.tone]}>{budgetState.label}</span>
            </div>
          )}
        </article>

        <article className={styles.card}>
          <p className={styles.cardLabel}>4. Truy vết thực thi & Chăm sóc</p>
          <p className={styles.cardValue}>{agents.length} Agent chuẩn 5 RÕ</p>
          <p className={styles.cardMeta}>
            Hồ sơ định danh, phạm vi đọc dữ liệu và loại đề xuất được khóa cứng theo từng phiên bản.
          </p>
          <div className={styles.cardActions}>
            <Link href="/manager/ai/events" className={styles.actionLink}>
              Nhật ký sự kiện
            </Link>
            {workflowRunsHref && (
              <Link href={workflowRunsHref} className={styles.actionLink}>
                Nhật ký thực thi
              </Link>
            )}
            {careQueueHref && (
              <Link href={careQueueHref} className={styles.actionLink}>
                Phiếu chăm sóc
              </Link>
            )}
          </div>
        </article>
      </div>

      <details className={styles.registry} open>
        <summary className={styles.registrySummary}>
          <span>Danh bạ {agents.length} Agent — Hồ sơ Chuẩn 5 RÕ (Bất biến trong mã nguồn)</span>
          <span className={styles.registryHint}>Rõ người · Rõ việc · Rõ dữ liệu · Rõ quyền · Rõ phiên bản</span>
        </summary>
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Mã Agent & Phiên bản</th>
                <th>Chủ sở hữu</th>
                <th>Vai trò (Rõ việc)</th>
                <th>Phạm vi dữ liệu (Rõ dữ liệu)</th>
                <th>Loại đề xuất được cấp (Rõ quyền)</th>
              </tr>
            </thead>
            <tbody>
              {agents.map((profile) => (
                <tr key={profile.agent}>
                  <td>
                    <span className={styles.agentCode}>{profileRef(profile)}</span>
                  </td>
                  <td>{profile.owner}</td>
                  <td>{profile.role}</td>
                  <td>
                    <div className={styles.chipList}>
                      {profile.retrievalScope.map((scope) => (
                        <span key={scope} className={styles.chip}>
                          {scope}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td>
                    <div className={styles.chipList}>
                      {profile.allowedKinds.map((kind) => (
                        <span key={kind} className={styles.chip}>
                          {kind}
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  )
}
