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

export interface VitalityPillarScore {
  key: VitalityPillarKey
  nameVi: string
  score: number | null
  status: PillarStatus
  weight: number
  basisVi: string
  highlightsVi: string[]
}

export interface VitalitySnapshot {
  overallScore: number | null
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

function scoreFinance(f: VitalityRawSignals['finance']): VitalityPillarScore {
  if (!f.hasData) {
    return {
      key: 'finance',
      nameVi: 'Tài chính & Dòng tiền',
      score: null,
      status: 'no_data',
      weight: PILLAR_WEIGHTS.finance,
      basisVi: 'Chưa có bút toán thu chi hoặc đơn hàng trong 30 ngày',
      highlightsVi: ['Mở Sổ cái hoặc Thu mua/Bán hàng để bắt đầu ghi nhận dòng tiền'],
    }
  }
  const marginRatio = f.income30dVnd > 0 ? f.netCashflow30dVnd / f.income30dVnd : f.netCashflow30dVnd >= 0 ? 0.15 : -0.5
  let score = f.netCashflow30dVnd >= 0 ? 70 + clamp(marginRatio * 60, 0, 28) : 42 + clamp(marginRatio * 60, -35, 0)
  if (f.postingCount30d >= 8) score += 4
  score -= f.overdueSettlements * 12
  const finalScore = clamp(score, 10, 100)
  return {
    key: 'finance',
    nameVi: 'Tài chính & Dòng tiền',
    score: finalScore,
    status: statusOf(finalScore),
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
    return {
      key: 'people',
      nameVi: 'Đội ngũ & Nhân sự',
      score: null,
      status: 'no_data',
      weight: PILLAR_WEIGHTS.people,
      basisVi: 'Chưa có danh bạ nhân sự hoặc thành viên liên kết',
      highlightsVi: ['Thêm nhân sự và liên kết tài khoản đăng nhập tại app Nhân sự'],
    }
  }
  const activeRatio = p.activeMembers / p.totalMembers
  const linkedRatio = p.linkedAccounts / p.totalMembers
  let score = activeRatio * 55 + linkedRatio * 35 + (p.departmentCount >= 2 ? 10 : 4)
  const finalScore = clamp(score, 15, 100)
  return {
    key: 'people',
    nameVi: 'Đội ngũ & Nhân sự',
    score: finalScore,
    status: statusOf(finalScore),
    weight: PILLAR_WEIGHTS.people,
    basisVi: `${p.activeMembers}/${p.totalMembers} nhân sự đang làm việc · ${p.linkedAccounts}/${p.totalMembers} đã liên kết tài khoản`,
    highlightsVi: [
      `${p.departmentCount} phòng ban đang hoạt động`,
      linkedRatio < 0.7 ? 'Cần liên kết thêm tài khoản để nhân sự tự thao tác' : 'Đội ngũ kết nối tốt trên hệ thống',
    ],
  }
}

function scoreOperations(o: VitalityRawSignals['operations']): VitalityPillarScore {
  if (!o.hasData) {
    return {
      key: 'operations',
      nameVi: 'Vận hành & Tài sản',
      score: null,
      status: 'no_data',
      weight: PILLAR_WEIGHTS.operations,
      basisVi: 'Chưa có dữ liệu tài sản cố định hoặc bản ghi vận hành 30 ngày',
      highlightsVi: ['Khai báo tài sản hoặc bật ứng dụng nghiệp vụ để đo nhịp vận hành'],
    }
  }
  const compliance = o.totalAssets > 0 ? (o.totalAssets - o.overdueMaintenanceAssets) / o.totalAssets : 1
  const validRate = o.totalOpsRecords30d > 0 ? o.validOpsRecords30d / o.totalOpsRecords30d : 0.85
  const appBonus = Math.min(o.enabledAppCount, 5) * 3
  let score = compliance * 50 + validRate * 35 + appBonus
  if (o.overdueMaintenanceAssets > 0) score -= o.overdueMaintenanceAssets * 8
  const finalScore = clamp(score, 15, 100)
  return {
    key: 'operations',
    nameVi: 'Vận hành & Tài sản',
    score: finalScore,
    status: statusOf(finalScore),
    weight: PILLAR_WEIGHTS.operations,
    basisVi:
      o.totalAssets > 0
        ? `${o.assignedAssets}/${o.totalAssets} tài sản đã bàn giao · ${o.overdueMaintenanceAssets} quá hạn bảo trì`
        : `${o.enabledAppCount} ứng dụng đang bật · ${o.validOpsRecords30d}/${o.totalOpsRecords30d} bản ghi hợp lệ`,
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
    return {
      key: 'market',
      nameVi: 'Khách hàng & Thị trường',
      score: null,
      status: 'no_data',
      weight: PILLAR_WEIGHTS.market,
      basisVi: 'Chưa có giao dịch bán hàng hoặc phiên chăm sóc khách hàng',
      highlightsVi: ['Ghi nhận doanh thu bán hàng hoặc bật kênh tư vấn khách'],
    }
  }
  const growth =
    m.prevSalesCount30d > 0 ? (m.salesCount30d - m.prevSalesCount30d) / m.prevSalesCount30d : m.salesCount30d > 0 ? 0.25 : -0.2
  let score = 68 + clamp(growth * 45, -25, 25) + (m.customerSessions30d > 0 ? 6 : 0) - m.unattendedHandoffs * 15
  const finalScore = clamp(score, 15, 100)
  return {
    key: 'market',
    nameVi: 'Khách hàng & Thị trường',
    score: finalScore,
    status: statusOf(finalScore),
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
  if (!g.hasData) {
    return {
      key: 'governance',
      nameVi: 'Nhịp Quyết định & AI',
      score: null,
      status: 'no_data',
      weight: PILLAR_WEIGHTS.governance,
      basisVi: 'Chưa có đề xuất AI nào được xử lý trong 30 ngày',
      highlightsVi: ['Duyệt các đề xuất đầu tiên để hệ thống học nhịp ra quyết định của lãnh đạo'],
    }
  }
  const waitPenalty = g.medianDecisionHours !== null && g.medianDecisionHours > 24 ? Math.min(30, (g.medianDecisionHours - 24) * 1.2) : 0
  const stalePenalty = g.pendingOver24h * 10
  const approvalRate = g.proposalsDecided30d > 0 ? g.proposalsApproved30d / g.proposalsDecided30d : 0.75
  const score = clamp(85 - waitPenalty - stalePenalty + (approvalRate - 0.5) * 20, 20, 100)
  return {
    key: 'governance',
    nameVi: 'Nhịp Quyết định & AI',
    score,
    status: statusOf(score),
    weight: PILLAR_WEIGHTS.governance,
    basisVi: `${g.proposalsApproved30d}/${g.proposalsDecided30d} đề xuất duyệt (30 ngày) · ${g.pendingProposals} chờ duyệt`,
    highlightsVi: [
      g.medianDecisionHours !== null ? `Thời gian duyệt trung vị: ${g.medianDecisionHours} giờ` : 'Chưa đo độ trễ duyệt',
      g.pendingOver24h > 0 ? `${g.pendingOver24h} đề xuất tồn quá 24 giờ` : 'Nhịp phê duyệt kịp thời',
    ],
  }
}

export function computeVitalitySnapshot(raw: VitalityRawSignals): VitalitySnapshot {
  const pillars: VitalityPillarScore[] = [
    scoreFinance(raw.finance),
    scorePeople(raw.people),
    scoreOperations(raw.operations),
    scoreMarket(raw.market),
    scoreGovernance(raw.governance),
  ]

  const active = pillars.filter((p) => p.score !== null)
  const totalWeight = active.reduce((sum, p) => sum + p.weight, 0)
  const overallScore =
    totalWeight > 0 ? clamp(active.reduce((sum, p) => sum + (p.score ?? 0) * p.weight, 0) / totalWeight, 0, 100) : null

  const weakestPillar = active.length
    ? active.reduce((min, p) => ((p.score ?? 101) < (min.score ?? 101) ? p : min))
    : null
  const strongestPillar = active.length
    ? active.reduce((max, p) => ((p.score ?? -1) > (max.score ?? -1) ? p : max))
    : null

  let state: OrganizationVitalityState = 'foundational'
  if (overallScore === null || active.length < 2) {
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
  } else if (overallScore >= 72) {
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
  if (overallScore === null || !weakest) {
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
      return `Sức sống tổng thể đạt ${overallScore}/100 (${STATE_LABELS.thriving}). Điểm mạnh nhất là ${strongest?.nameVi ?? 'Vận hành'}, sẵn sàng mở rộng có kiểm soát.`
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
