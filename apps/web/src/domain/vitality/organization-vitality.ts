// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { VITALITY_GOAL_DEFS, type PlanGoal, type PlanInitiative } from '@/domain/agent/strategy'

export type VitalityPillarKey = 'finance' | 'people' | 'operations' | 'market' | 'governance'
export type PillarStatus = 'strong' | 'watch' | 'critical' | 'no_data'
export type OrganizationVitalityState =
  | 'thriving'
  | 'cash_strained'
  | 'ops_bottleneck'
  | 'team_underpowered'
  | 'market_slowdown'
  | 'foundational'

export interface VitalityRawSignals {
  finance: {
    hasData: boolean
    income30dVnd: number
    expense30dVnd: number
    netCashflow30dVnd: number
    postingCount30d: number
    overdueSettlements: number
  }
  people: {
    hasData: boolean
    activeMembers: number
    totalMembers: number
    linkedAccounts: number
    departmentCount: number
  }
  operations: {
    hasData: boolean
    totalAssets: number
    assignedAssets: number
    overdueMaintenanceAssets: number
    enabledAppCount: number
    validOpsRecords30d: number
    totalOpsRecords30d: number
  }
  market: {
    hasData: boolean
    salesCount30d: number
    prevSalesCount30d: number
    customerSessions30d: number
    unattendedHandoffs: number
  }
  governance: {
    hasData: boolean
    proposalsDecided30d: number
    proposalsApproved30d: number
    pendingProposals: number
    pendingOver24h: number
    medianDecisionHours: number | null
  }
}

/** Why a pillar has no score: a short machine-readable code. */
export type VitalityNoDataReason =
  | 'no_finance_records'
  | 'no_income'
  | 'no_members'
  | 'no_departments'
  | 'no_assets_or_records'
  | 'no_market_activity'
  | 'no_prior_period'
  | 'nothing_decided'

/** The vitality source could not be read; callers show "Không đọc được dữ liệu", never "no data" or a score. */
export interface VitalityUnavailable {
  unavailable: true
  reason: 'source_error'
}

export function isVitalityUnavailable(value: unknown): value is VitalityUnavailable {
  return typeof value === 'object' && value !== null && (value as { unavailable?: unknown }).unavailable === true
}

export interface VitalityPillarScore {
  key: VitalityPillarKey
  nameVi: string
  score: number | null
  status: PillarStatus
  /** Null when the pillar has a score. */
  reason: VitalityNoDataReason | null
  weight: number
  basisVi: string
  highlightsVi: string[]
}

export interface VitalityCoverage {
  /** Pillars that have a score from observed evidence. */
  withEvidence: number
  total: number
}

export interface VitalitySnapshot {
  /** Null unless the composite flag is on and at least COMPOSITE_MIN_PILLARS pillars have evidence. */
  overallScore: number | null
  coverage: VitalityCoverage
  state: OrganizationVitalityState
  stateLabelVi: string
  diagnosisVi: string
  pillars: VitalityPillarScore[]
  weakestPillar: VitalityPillarScore | null
  strongestPillar: VitalityPillarScore | null
  raw: VitalityRawSignals
}

const PILLAR_WEIGHTS: Record<VitalityPillarKey, number> = {
  finance: 0.3,
  people: 0.2,
  operations: 0.2,
  market: 0.15,
  governance: 0.15,
}

/** Fewest pillars with evidence for which a composite is published (Tech Lead ruling, WP04-03). */
export const COMPOSITE_MIN_PILLARS = 3

const STATE_LABELS: Record<OrganizationVitalityState, string> = {
  thriving: 'Tăng trưởng khỏe',
  cash_strained: 'Căng thẳng dòng tiền',
  ops_bottleneck: 'Nghẽn vận hành & duyệt việc',
  team_underpowered: 'Đội ngũ thiếu gắn kết',
  market_slowdown: 'Chững cầu thị trường',
  foundational: 'Đang thiết lập nền tảng',
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(n)))
}

function statusOf(score: number | null): PillarStatus {
  if (score === null) return 'no_data'
  if (score >= 75) return 'strong'
  if (score >= 50) return 'watch'
  return 'critical'
}

export function formatVndCompact(vnd: number): string {
  const abs = Math.abs(vnd)
  const sign = vnd < 0 ? '-' : ''
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(1).replace(/\.0$/, '')} tỷ ₫`
  if (abs >= 1_000_000) return `${sign}${Math.round(abs / 1_000_000)} tr ₫`
  return `${new Intl.NumberFormat('vi-VN').format(vnd)} ₫`
}

function noData(
  key: VitalityPillarKey,
  nameVi: string,
  reason: VitalityNoDataReason,
  basisVi: string,
  hint: string,
): VitalityPillarScore {
  return { key, nameVi, score: null, status: 'no_data', reason, weight: PILLAR_WEIGHTS[key], basisVi, highlightsVi: [hint] }
}

function scoreFinance(f: VitalityRawSignals['finance']): VitalityPillarScore {
  if (!f.hasData) {
    return noData(
      'finance',
      'Tài chính & Dòng tiền',
      'no_finance_records',
      'Chưa có bút toán thu chi hoặc đơn hàng trong 30 ngày',
      'Mở Sổ cái hoặc Thu mua/Bán hàng để bắt đầu ghi nhận dòng tiền',
    )
  }
  // The margin needs income as its denominator: no income, no margin, no score (no default margin).
  if (f.income30dVnd <= 0) {
    return noData(
      'finance',
      'Tài chính & Dòng tiền',
      'no_income',
      'Chưa có doanh thu trong 30 ngày để tính biên dòng tiền',
      'Ghi nhận doanh thu bán hàng để đo biên dòng tiền',
    )
  }
  const marginRatio = f.netCashflow30dVnd / f.income30dVnd
  let score = f.netCashflow30dVnd >= 0 ? 70 + clamp(marginRatio * 60, 0, 28) : 42 + clamp(marginRatio * 60, -35, 0)
  if (f.postingCount30d >= 8) score += 4
  score -= f.overdueSettlements * 12
  const finalScore = clamp(score, 10, 100)
  return {
    key: 'finance',
    nameVi: 'Tài chính & Dòng tiền',
    score: finalScore,
    status: statusOf(finalScore),
    reason: null,
    weight: PILLAR_WEIGHTS.finance,
    basisVi: `Thu 30 ngày ${formatVndCompact(f.income30dVnd)} · Chi ${formatVndCompact(f.expense30dVnd)} · Ròng ${formatVndCompact(f.netCashflow30dVnd)}`,
    highlightsVi: [
      `${f.postingCount30d} bút toán/giao dịch trong 30 ngày`,
      f.overdueSettlements > 0 ? `${f.overdueSettlements} khoản quyết toán quá hạn` : 'Không có công nợ quyết toán quá hạn',
    ],
  }
}

function scorePeople(p: VitalityRawSignals['people']): VitalityPillarScore {
  if (!p.hasData || p.totalMembers === 0) {
    return noData(
      'people',
      'Đội ngũ & Nhân sự',
      'no_members',
      'Chưa có danh bạ nhân sự hoặc thành viên liên kết',
      'Thêm nhân sự và liên kết tài khoản đăng nhập tại app Nhân sự',
    )
  }
  // The department term needs at least one active department: without it there is evidence of nothing, not a constant.
  if (p.departmentCount <= 0) {
    return noData(
      'people',
      'Đội ngũ & Nhân sự',
      'no_departments',
      'Chưa có phòng ban đang hoạt động trong danh bạ nhân sự',
      'Khai báo phòng ban tại app Nhân sự',
    )
  }
  const activeRatio = p.activeMembers / p.totalMembers
  const linkedRatio = p.linkedAccounts / p.totalMembers
  const score = activeRatio * 55 + linkedRatio * 35 + (p.departmentCount >= 2 ? 10 : 4)
  const finalScore = clamp(score, 15, 100)
  return {
    key: 'people',
    nameVi: 'Đội ngũ & Nhân sự',
    score: finalScore,
    status: statusOf(finalScore),
    reason: null,
    weight: PILLAR_WEIGHTS.people,
    basisVi: `${p.activeMembers}/${p.totalMembers} nhân sự đang làm việc · ${p.linkedAccounts}/${p.totalMembers} đã liên kết tài khoản`,
    highlightsVi: [
      `${p.departmentCount} phòng ban đang hoạt động`,
      linkedRatio < 0.7 ? 'Cần liên kết thêm tài khoản để nhân sự tự thao tác' : 'Đội ngũ kết nối tốt trên hệ thống',
    ],
  }
}

function scoreOperations(o: VitalityRawSignals['operations']): VitalityPillarScore {
  // Both terms need evidence: assets for compliance and records for the valid rate; one alone is insufficient.
  // The enabled-app count is not evidence of operations and no longer adds a bonus.
  if (!o.hasData || o.totalAssets <= 0 || o.totalOpsRecords30d <= 0) {
    return noData(
      'operations',
      'Vận hành & Tài sản',
      'no_assets_or_records',
      'Chưa đủ tài sản cố định và bản ghi vận hành 30 ngày để chấm điểm',
      'Khai báo tài sản và ghi nhận bản ghi vận hành để đo nhịp vận hành',
    )
  }
  const compliance = (o.totalAssets - o.overdueMaintenanceAssets) / o.totalAssets
  const validRate = o.validOpsRecords30d / o.totalOpsRecords30d
  // Without the app bonus the reachable range is 15..85 (compliance * 50 + validRate * 35, minus 8 per overdue asset).
  let score = compliance * 50 + validRate * 35
  if (o.overdueMaintenanceAssets > 0) score -= o.overdueMaintenanceAssets * 8
  const finalScore = clamp(score, 15, 100)
  return {
    key: 'operations',
    nameVi: 'Vận hành & Tài sản',
    score: finalScore,
    status: statusOf(finalScore),
    reason: null,
    weight: PILLAR_WEIGHTS.operations,
    basisVi: `${o.assignedAssets}/${o.totalAssets} tài sản đã bàn giao · ${o.overdueMaintenanceAssets} quá hạn bảo trì · ${o.validOpsRecords30d}/${o.totalOpsRecords30d} bản ghi hợp lệ`,
    highlightsVi: [
      `${o.enabledAppCount} ứng dụng nghiệp vụ đang vận hành`,
      o.overdueMaintenanceAssets > 0
        ? `Cần xử lý bảo trì ${o.overdueMaintenanceAssets} tài sản quá hạn`
        : 'Tài sản và quy trình vận hành đúng hạn',
    ],
  }
}

function scoreMarket(m: VitalityRawSignals['market']): VitalityPillarScore {
  if (!m.hasData) {
    return noData(
      'market',
      'Khách hàng & Thị trường',
      'no_market_activity',
      'Chưa có giao dịch bán hàng hoặc phiên chăm sóc khách hàng',
      'Ghi nhận doanh thu bán hàng hoặc bật kênh tư vấn khách',
    )
  }
  // Growth needs a previous period to compare with: no default growth.
  if (m.prevSalesCount30d <= 0) {
    return noData(
      'market',
      'Khách hàng & Thị trường',
      'no_prior_period',
      'Chưa có kỳ bán hàng trước để so sánh tăng trưởng',
      'Cần dữ liệu bán hàng của kỳ 30 ngày trước đó',
    )
  }
  const growth = (m.salesCount30d - m.prevSalesCount30d) / m.prevSalesCount30d
  let score = 68 + clamp(growth * 45, -25, 25) + (m.customerSessions30d > 0 ? 6 : 0) - m.unattendedHandoffs * 15
  const finalScore = clamp(score, 15, 100)
  return {
    key: 'market',
    nameVi: 'Khách hàng & Thị trường',
    score: finalScore,
    status: statusOf(finalScore),
    reason: null,
    weight: PILLAR_WEIGHTS.market,
    basisVi: `${m.salesCount30d} đơn/bút toán bán 30 ngày (kỳ trước: ${m.prevSalesCount30d}) · ${m.customerSessions30d} phiên khách`,
    highlightsVi: [
      m.unattendedHandoffs > 0
        ? `${m.unattendedHandoffs} phiên khách chuyển người chưa có cán bộ nhận`
        : 'Không có phiên khách hàng bị treo',
    ],
  }
}

function scoreGovernance(g: VitalityRawSignals['governance']): VitalityPillarScore {
  // The approval rate needs at least one decided proposal; pending ones alone are not evidence.
  if (!g.hasData || g.proposalsDecided30d <= 0) {
    return noData(
      'governance',
      'Nhịp Quyết định & AI',
      'nothing_decided',
      'Chưa có đề xuất AI nào được xử lý trong 30 ngày',
      'Duyệt các đề xuất đầu tiên để hệ thống học nhịp ra quyết định của lãnh đạo',
    )
  }
  const waitPenalty = g.medianDecisionHours !== null && g.medianDecisionHours > 24 ? Math.min(30, (g.medianDecisionHours - 24) * 1.2) : 0
  const stalePenalty = g.pendingOver24h * 10
  const approvalRate = g.proposalsApproved30d / g.proposalsDecided30d
  const score = clamp(85 - waitPenalty - stalePenalty + (approvalRate - 0.5) * 20, 20, 100)
  return {
    key: 'governance',
    nameVi: 'Nhịp Quyết định & AI',
    score,
    status: statusOf(score),
    reason: null,
    weight: PILLAR_WEIGHTS.governance,
    basisVi: `${g.proposalsApproved30d}/${g.proposalsDecided30d} đề xuất duyệt (30 ngày) · ${g.pendingProposals} chờ duyệt`,
    highlightsVi: [
      g.medianDecisionHours !== null ? `Thời gian duyệt trung vị: ${g.medianDecisionHours} giờ` : 'Chưa đo độ trễ duyệt',
      g.pendingOver24h > 0 ? `${g.pendingOver24h} đề xuất tồn quá 24 giờ` : 'Nhịp phê duyệt kịp thời',
    ],
  }
}

export function computeVitalitySnapshot(
  raw: VitalityRawSignals,
  options: { composite?: boolean } = {},
): VitalitySnapshot {
  const pillars: VitalityPillarScore[] = [
    scoreFinance(raw.finance),
    scorePeople(raw.people),
    scoreOperations(raw.operations),
    scoreMarket(raw.market),
    scoreGovernance(raw.governance),
  ]

  const active = pillars.filter((p) => p.score !== null)
  const totalWeight = active.reduce((sum, p) => sum + p.weight, 0)
  const coverage: VitalityCoverage = { withEvidence: active.length, total: pillars.length }
  const compositeValue =
    totalWeight > 0 ? clamp(active.reduce((sum, p) => sum + (p.score ?? 0) * p.weight, 0) / totalWeight, 0, 100) : null
  // Published composite: flag on and enough pillars with evidence. The state below still reads compositeValue.
  const enoughEvidence = active.length >= COMPOSITE_MIN_PILLARS
  const overallScore = options.composite && enoughEvidence ? compositeValue : null

  const weakestPillar = active.length
    ? active.reduce((min, p) => ((p.score ?? 101) < (min.score ?? 101) ? p : min))
    : null
  const strongestPillar = active.length
    ? active.reduce((max, p) => ((p.score ?? -1) > (max.score ?? -1) ? p : max))
    : null

  let state: OrganizationVitalityState = 'foundational'
  if (compositeValue === null || active.length < 2) {
    state = 'foundational'
  } else if (raw.finance.hasData && (raw.finance.netCashflow30dVnd < 0 || raw.finance.overdueSettlements > 1 || (pillars[0].score ?? 100) < 55)) {
    state = 'cash_strained'
  } else if (
    (raw.operations.overdueMaintenanceAssets > 0 && (pillars[2].score ?? 100) < 70) ||
    raw.governance.pendingOver24h >= 3 ||
    (raw.governance.medianDecisionHours !== null && raw.governance.medianDecisionHours > 24)
  ) {
    state = 'ops_bottleneck'
  } else if (raw.market.hasData && ((pillars[3].score ?? 100) < 60 || raw.market.unattendedHandoffs > 0)) {
    state = 'market_slowdown'
  } else if (raw.people.hasData && (pillars[1].score ?? 100) < 65) {
    state = 'team_underpowered'
  } else if (!enoughEvidence) {
    // Below three pillars with evidence no composite-based verdict (thriving or weakest-pillar fallback) is made.
    state = 'foundational'
  } else if (compositeValue >= 72) {
    state = 'thriving'
  } else if (weakestPillar?.key === 'finance') {
    state = 'cash_strained'
  } else if (weakestPillar?.key === 'market') {
    state = 'market_slowdown'
  } else if (weakestPillar?.key === 'people') {
    state = 'team_underpowered'
  } else {
    state = 'ops_bottleneck'
  }

  const diagnosisVi = buildDiagnosis(state, overallScore, weakestPillar, strongestPillar)
  return {
    overallScore,
    coverage,
    state,
    stateLabelVi: STATE_LABELS[state],
    diagnosisVi,
    pillars,
    weakestPillar,
    strongestPillar,
    raw,
  }
}

function buildDiagnosis(
  state: OrganizationVitalityState,
  overallScore: number | null,
  weakest: VitalityPillarScore | null,
  strongest: VitalityPillarScore | null,
): string {
  if (!weakest) {
    return 'Tổ chức mới khởi tạo dữ liệu; cần ghi nhận thêm giao dịch sổ cái, nhân sự và tài sản để AI chẩn đoán chính xác.'
  }
  const strongNote = strongest ? `${strongest.nameVi} đang là điểm tựa (${strongest.score}/100). ` : ''
  switch (state) {
    case 'cash_strained':
      return `${strongNote}Cần ưu tiên bảo vệ dòng tiền vì ${weakest.nameVi} đang ở mức ${weakest.score}/100.`
    case 'ops_bottleneck':
      return `${strongNote}Đang xuất hiện điểm nghẽn vận hành/phê duyệt (${weakest.nameVi}: ${weakest.score}/100), cần giải tỏa quy trình ngay.`
    case 'market_slowdown':
      return `${strongNote}Nhịp bán hàng và phản hồi khách đang chững (${weakest.nameVi}: ${weakest.score}/100), cần kích cầu doanh thu.`
    case 'team_underpowered':
      return `${strongNote}Tỷ lệ nhân sự kích hoạt hệ thống còn mỏng (${weakest.nameVi}: ${weakest.score}/100), cần gắn kết đội ngũ.`
    case 'thriving':
      return `Sức sống tổng thể ${overallScore !== null ? `đạt ${overallScore}/100` : 'ở mức tốt'} (${STATE_LABELS.thriving}). Điểm mạnh nhất là ${strongest?.nameVi ?? 'Vận hành'}, sẵn sàng mở rộng có kiểm soát.`
    default:
      return 'Dữ liệu vận hành đang ở giai đoạn nền tảng; nên chuẩn hóa sổ cái, nhân sự và tài sản trong quý này.'
  }
}

function vitalityGoal(key: string, baseline: number, target: number): PlanGoal {
  const def = VITALITY_GOAL_DEFS.find((d) => d.key === key)
  if (!def) throw new Error(`Unknown vitality goal key: ${key}`)
  return {
    key,
    label_vi: def.labelVi,
    unit_vi: def.unitVi,
    baseline,
    target,
    direction: def.direction,
    cumulative: def.cumulative,
  }
}

export function buildDeterministicStrategy(snapshot: VitalitySnapshot): {
  goals: PlanGoal[]
  priorities: string[]
  initiatives: PlanInitiative[]
  warnings: string[]
} {
  const { raw, state } = snapshot
  const goals: PlanGoal[] = []

  if (raw.finance.hasData) {
    const netTarget =
      raw.finance.netCashflow30dVnd < 0
        ? Math.max(10_000_000, Math.round(raw.finance.income30dVnd * 0.1))
        : Math.max(raw.finance.netCashflow30dVnd + 10_000_000, Math.round(raw.finance.netCashflow30dVnd * 1.12))
    goals.push(vitalityGoal('net_cashflow_vnd', raw.finance.netCashflow30dVnd, netTarget))
    goals.push(vitalityGoal('revenue_30d_vnd', raw.finance.income30dVnd, Math.round(raw.finance.income30dVnd * 1.1)))
  }

  if (raw.people.hasData && raw.people.totalMembers > 0) {
    const rate = Math.round((raw.people.linkedAccounts / raw.people.totalMembers) * 100)
    goals.push(vitalityGoal('active_team_rate', rate, Math.min(100, Math.max(rate + 15, 85))))
  }

  if (raw.operations.hasData && raw.operations.totalAssets > 0) {
    const ok = raw.operations.totalAssets - raw.operations.overdueMaintenanceAssets
    const rate = Math.round((ok / raw.operations.totalAssets) * 100)
    goals.push(vitalityGoal('asset_compliance_rate', rate, 100))
  }

  if (raw.governance.hasData && raw.governance.medianDecisionHours !== null) {
    const targetHours = Math.max(2, Math.round(raw.governance.medianDecisionHours * 0.75))
    goals.push(vitalityGoal('decision_sla_hours', raw.governance.medianDecisionHours, targetHours))
  }

  let priorities: string[]
  let initiatives: PlanInitiative[]

  switch (state) {
    case 'cash_strained':
      priorities = [
        'Thu hồi công nợ và quyết toán quá hạn trong 14 ngày đầu quý',
        'Siết chi phí vận hành ngoài định mức, ưu tiên đơn hàng dòng tiền dương',
        'Rà soát định mức tồn kho và tài sản chưa khai thác hết công suất',
      ]
      initiatives = [
        { kind: 'miniapp', title_vi: 'Đối soát công nợ và khóa kỳ quyết toán trên Sổ cái & Tài chính' },
        { kind: 'outside', title_vi: 'Đàm phán giãn kỳ thanh toán nhà cung cấp trọng yếu' },
        { kind: 'partner', title_vi: 'Đẩy gói hợp đồng bảo trì trả trước với khách hàng thân thiết' },
      ]
      break
    case 'ops_bottleneck':
      priorities = [
        'Giải phóng hàng chờ đề xuất quá 24 giờ và chuẩn hóa phân quyền duyệt',
        'Xử lý dứt điểm toàn bộ tài sản quá hạn bảo trì trong tuần đầu',
        'Gắn quy trình bàn giao & tem QR cho 100% thiết bị đang lưu kho/đang dùng',
      ]
      initiatives = [
        { kind: 'miniapp', title_vi: 'Lập lịch bảo trì định kỳ và kiểm kê QR trên app Tài sản tổ chức' },
        { kind: 'training', title_vi: 'Phân quyền Trưởng bộ phận duyệt bước 1 để giảm tải Giám đốc' },
      ]
      break
    case 'market_slowdown':
      priorities = [
        'Tiếp nhận ngay 100% phiên khách hàng đang chờ phản hồi trong ngày',
        'Tăng trưởng doanh thu tháng tối thiểu 10% qua nhóm khách hàng quay lại',
      ]
      initiatives = [
        { kind: 'miniapp', title_vi: 'Kích hoạt quy trình CSKH đa phiên và phân công cán bộ trực' },
        { kind: 'expand', title_vi: 'Mở rộng gói dịch vụ hậu mãi định kỳ theo quý' },
      ]
      break
    case 'team_underpowered':
      priorities = [
        'Liên kết tài khoản đăng nhập cho toàn bộ nhân sự trong các phòng ban',
        'Chuẩn hóa mô tả công việc hằng ngày theo từng vai trò trên Workspace',
      ]
      initiatives = [
        { kind: 'training', title_vi: 'Tổ chức buổi hướng dẫn thao tác 15 phút theo vai trò phòng ban' },
        { kind: 'miniapp', title_vi: 'Cập nhật đủ sơ đồ phòng ban và hồ sơ cá nhân trên app Nhân sự' },
      ]
      break
    case 'thriving':
      priorities = [
        `Duy trì dòng tiền dương và nâng trưởng doanh thu 10% dựa trên đà tăng trưởng hiện tại`,
        'Tự động hóa các quy trình duyệt lặp lại rủi ro thấp để giữ nhịp quyết định nhanh',
        'Chuẩn hóa bảo trì 100% tài sản và mở rộng tệp khách hàng doanh nghiệp',
      ]
      initiatives = [
        { kind: 'expand', title_vi: 'Nhân rộng gói dịch vụ chủ lực sang phân khúc khách hàng doanh nghiệp mới' },
        { kind: 'miniapp', title_vi: 'Thiết lập theo dõi chỉ tiêu doanh thu & tài sản định kỳ trên Sổ cái & ERP' },
        { kind: 'training', title_vi: 'Nâng cấp kỹ năng đọc báo cáo sức sống tổ chức cho cấp quản lý' },
      ]
      break
    default:
      priorities = [
        'Hoàn thiện danh mục phòng ban, nhân sự và tài sản cố định cốt lõi',
        'Bắt đầu ghi nhận đầy đủ bút toán thu chi để kích hoạt theo dõi dòng tiền',
      ]
      initiatives = [
        { kind: 'miniapp', title_vi: 'Cài và bật đủ bộ Sổ cái, Nhân sự và Tài sản tổ chức' },
        { kind: 'training', title_vi: 'Chạy quy trình vận hành mẫu cho 4 vai trò cốt lõi' },
      ]
  }

  return { goals: goals.slice(0, 5), priorities, initiatives, warnings: [] }
}
