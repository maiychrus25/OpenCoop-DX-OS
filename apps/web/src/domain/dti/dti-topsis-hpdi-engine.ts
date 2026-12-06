// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  AGRI_QD1567_SOLUTIONS,
  AGRI_SOLUTION_BY_ID,
  DTI_REFERENCE_METHOD_ID,
  Q2_FOUNDATION_ITEMS,
  Q3_AWARENESS_ITEMS,
  type Q2ItemId,
  type Q3ItemId,
} from '@/domain/dti/agri-qd1567-catalog'
import {
  HPDI_FORMULA_VERSION,
  HPDI_RADAR_AXIS_MAX,
  computeHpdiFormula,
  computeHpdiMini,
  type HpdiAxis,
  type HpdiFormulaResult,
  type HpdiMiniResult,
} from '@/domain/hpdi/hpdi-mini'
import type { DataProvenance } from '@/domain/shared/data-provenance'

export type DependencyWeightMode = 'strict_prerequisite' | 'static_catalog'
export type DtiTier = 1 | 2 | 3 | 4 | 5
export type ShowcaseArchetypeId =
  | 'tan_cuong_transition'
  | 'tech_illusion_trap'
  | 'starter_paper_coop'
  | 'elite_diamond_dxos'

export type SuppP = null | '0.33' | '0.66' | '1'
export type SuppD = '0' | '0.5' | '1'
export type SuppI = '0' | '0.33' | '0.66' | '1'

export interface DtiShowcaseInput {
  readonly q2: Readonly<Record<Q2ItemId, number>>
  readonly q3: Readonly<Record<Q3ItemId, number>>
  readonly selectedSolutions: readonly string[]
  readonly dependencyMode: DependencyWeightMode
  readonly supp: {
    readonly P: SuppP
    readonly D: SuppD
    readonly I: SuppI
  }
  readonly miniComparison?: {
    readonly P: 0 | 10 | 20 | 30
    readonly D: 0 | 10 | 20 | 30
    readonly I: 0 | 10 | 20 | 30
  }
}

export interface BrokenDependencyLink {
  readonly solutionId: string
  readonly missingParentId: string
  readonly missingAncestors: readonly string[]
}

export interface DependencyGraphReport {
  readonly validCount: number
  readonly brokenLinks: readonly BrokenDependencyLink[]
}

export interface DtiTopsisResult {
  readonly methodId: typeof DTI_REFERENCE_METHOD_ID
  readonly methodologyNoteVi: string
  readonly topsisScore: number
  readonly tier: DtiTier
  readonly tierLabelVi: string
  readonly penetrationRatio: number
  readonly awarenessRatio: number
  readonly sectorAchieved: number
  readonly sectorMax: number
  readonly sectorRatio: number
  readonly dependencyReport: DependencyGraphReport
  readonly axisInputs: Record<HpdiAxis, { readonly achieved: number; readonly max: number }>
}

export type HpdiMorphologyCode =
  | 'diamond_integrated'
  | 'tech_illusion'
  | 'eccentric_kite'
  | 'fragmented_spearhead'
  | 'unclassified_developing'

export interface HpdiMorphologyDiagnosis {
  readonly code: HpdiMorphologyCode
  readonly labelVi: string
  readonly summaryVi: string
}

export type VitalityPillarId = 'finance' | 'people' | 'operations' | 'market' | 'governance'

export interface VitalityPillarSnapshot {
  readonly id: VitalityPillarId
  readonly labelVi: string
  readonly score: number | null
  readonly status: 'measured' | 'no_data'
  readonly metricHighlightVi: string
  readonly dataStatus: DataProvenance
}

export interface VitalityShowcaseSummary {
  readonly headlineVi: string
  readonly coverageCount: number
  readonly totalPillars: 5
  readonly compositeScore: number | null
  readonly dataStatus: DataProvenance
  readonly noteVi: string
  readonly pillars: readonly VitalityPillarSnapshot[]
}

export interface DtiShowcaseEvaluation {
  readonly dti: DtiTopsisResult
  readonly hpdiFull: HpdiFormulaResult
  readonly hpdiMiniComparison: HpdiMiniResult | null
  readonly morphology: HpdiMorphologyDiagnosis
  readonly vitality: VitalityShowcaseSummary
  readonly operationalCapabilitiesVi: readonly string[]
}

export interface ShowcaseArchetype {
  readonly id: ShowcaseArchetypeId
  readonly titleVi: string
  readonly subtitleVi: string
  readonly badgeVi: string
  readonly input: DtiShowcaseInput
  readonly vitality: VitalityShowcaseSummary
  readonly operationalCapabilitiesVi: readonly string[]
}

export const DTI_METHODOLOGY_TRANSPARENCY_VI =
  'Mô hình tham chiếu dti-qd1567-agri-ref@1.0 (khung tham chiếu đối chiếu nội bộ; giữ nguyên văn 28 giải pháp & cây phụ thuộc Phụ lục III của QĐ 1567/QĐ-BKHCN vì PDF gốc Bộ KH&CN khuyết ví dụ trọng số TOPSIS).'

const TOPSIS_WEIGHTS = { penetration: 0.3, awareness: 0.2, sector: 0.5 } as const

export const TOPSIS_TIERS: readonly { readonly tier: DtiTier; readonly minInclusive: number; readonly labelVi: string }[] = [
  { tier: 5, minInclusive: 90, labelVi: 'Tinh anh' },
  { tier: 4, minInclusive: 70, labelVi: 'Tối ưu' },
  { tier: 3, minInclusive: 30, labelVi: 'Tăng tốc' },
  { tier: 2, minInclusive: 10, labelVi: 'Xuất phát' },
  { tier: 1, minInclusive: 0, labelVi: 'Khởi động' },
]

export function topsisTierFromScore(score: number): { readonly tier: DtiTier; readonly labelVi: string } {
  for (const band of TOPSIS_TIERS) {
    if (score >= band.minInclusive) {
      return { tier: band.tier, labelVi: band.labelVi }
    }
  }
  return { tier: 1, labelVi: 'Khởi động' }
}

function collectMissingAncestors(startId: string, selectedSet: ReadonlySet<string>): readonly string[] {
  const missing: string[] = []
  const visited = new Set<string>()
  let currentId: string | undefined = startId
  while (currentId) {
    const node = AGRI_SOLUTION_BY_ID.get(currentId)
    if (!node || node.dependsOn.length === 0) {
      break
    }
    const parentId: string = node.dependsOn[0]
    if (visited.has(parentId)) {
      break
    }
    visited.add(parentId)
    if (!selectedSet.has(parentId)) {
      missing.push(parentId)
    }
    currentId = parentId
  }
  return missing
}

export function evaluateDependencyGraph(selectedSolutions: readonly string[]): DependencyGraphReport {
  for (const id of selectedSolutions) {
    if (!AGRI_SOLUTION_BY_ID.has(id)) {
      throw new Error(`unknown_solution_id: ${id}`)
    }
  }
  const selectedSet = new Set(selectedSolutions)
  const brokenLinks: BrokenDependencyLink[] = []
  let validCount = 0

  for (const item of AGRI_QD1567_SOLUTIONS) {
    if (!selectedSet.has(item.id)) {
      continue
    }
    const missingAncestors = collectMissingAncestors(item.id, selectedSet)
    if (missingAncestors.length > 0) {
      brokenLinks.push({
        solutionId: item.id,
        missingParentId: item.dependsOn[0],
        missingAncestors,
      })
    } else {
      validCount += 1
    }
  }

  return { validCount, brokenLinks }
}

function clampQuestionScore(specId: string, value: number, max: number): number {
  if (!Number.isFinite(value) || value < 0 || value > max) {
    throw new Error(`invalid_question_score: ${specId} must be within 0..${max}`)
  }
  return value
}

export function computeReferenceDtiTopsis(
  input: Pick<DtiShowcaseInput, 'q2' | 'q3' | 'selectedSolutions' | 'dependencyMode'>,
): DtiTopsisResult {
  const selectedSet = new Set(input.selectedSolutions)
  const dependencyReport = evaluateDependencyGraph(input.selectedSolutions)
  const brokenIdSet = new Set(dependencyReport.brokenLinks.map((b) => b.solutionId))

  let q2Achieved = 0
  let q2Max = 0
  for (const spec of Q2_FOUNDATION_ITEMS) {
    const val = clampQuestionScore(spec.id, input.q2[spec.id as Q2ItemId], spec.maxScore)
    if (spec.scoredInTopsis) {
      q2Achieved += val
      q2Max += spec.maxScore
    }
  }

  let q3Achieved = 0
  let q3Max = 0
  for (const spec of Q3_AWARENESS_ITEMS) {
    const val = clampQuestionScore(spec.id, input.q3[spec.id as Q3ItemId], spec.maxScore)
    if (spec.scoredInTopsis) {
      q3Achieved += val
      q3Max += spec.maxScore
    }
  }

  // WP03-02 §3 axis mapping sums (matches exact agriculture_catalog_candidate totals: P=27.0, D=6.5, I=4.0).
  const q2pAchieved =
    input.q2['Q2.2'] + input.q2['Q2.4'] + input.q2['Q2.5']
  const q2dAchieved = input.q2['Q2.1'] + Math.min(input.q2['Q2.3'], 2)
  const q2iAchieved = input.q2['Q2.3'] >= 3 ? 1 : 0

  let sectorAchieved = 0
  let sectorMax = 0
  let sectorPAchieved = 0
  let sectorPMax = 0
  let sectorDAchieved = 0
  let sectorDMax = 0
  let sectorIAchieved = 0
  let sectorIMax = 0

  for (const item of AGRI_QD1567_SOLUTIONS) {
    const baseWeight = item.dependsOn.length === 0 ? 1 : 0.5
    sectorMax += baseWeight
    if (item.proposedAxis === 'P') sectorPMax += baseWeight
    if (item.proposedAxis === 'D') sectorDMax += baseWeight
    if (item.proposedAxis === 'I') sectorIMax += baseWeight

    if (!selectedSet.has(item.id)) {
      continue
    }
    const counts = input.dependencyMode === 'static_catalog' || !brokenIdSet.has(item.id)
    const earned = counts ? baseWeight : 0
    sectorAchieved += earned
    if (item.proposedAxis === 'P') sectorPAchieved += earned
    if (item.proposedAxis === 'D') sectorDAchieved += earned
    if (item.proposedAxis === 'I') sectorIAchieved += earned
  }

  const penetrationRatio = q2Max > 0 ? q2Achieved / q2Max : 0
  const awarenessRatio = q3Max > 0 ? q3Achieved / q3Max : 0
  const sectorRatio = sectorMax > 0 ? sectorAchieved / sectorMax : 0

  const criteria = [
    { x: penetrationRatio, w: TOPSIS_WEIGHTS.penetration },
    { x: awarenessRatio, w: TOPSIS_WEIGHTS.awareness },
    { x: sectorRatio, w: TOPSIS_WEIGHTS.sector },
  ]
  const dPlus = Math.sqrt(criteria.reduce((sum, c) => sum + c.w * (1 - c.x) * (1 - c.x), 0))
  const dMinus = Math.sqrt(criteria.reduce((sum, c) => sum + c.w * c.x * c.x, 0))
  const closeness = dPlus + dMinus > 0 ? dMinus / (dPlus + dMinus) : 0
  const topsisScore = Math.round(closeness * 1000) / 10
  const tierInfo = topsisTierFromScore(topsisScore)

  return {
    methodId: DTI_REFERENCE_METHOD_ID,
    methodologyNoteVi: DTI_METHODOLOGY_TRANSPARENCY_VI,
    topsisScore,
    tier: tierInfo.tier,
    tierLabelVi: tierInfo.labelVi,
    penetrationRatio,
    awarenessRatio,
    sectorAchieved,
    sectorMax,
    sectorRatio,
    dependencyReport,
    axisInputs: {
      P: { achieved: q2pAchieved + sectorPAchieved, max: 13 + sectorPMax },
      D: { achieved: q2dAchieved + sectorDAchieved, max: 3 + sectorDMax },
      I: { achieved: q2iAchieved + sectorIAchieved, max: 1 + sectorIMax },
    },
  }
}

export function classifyHpdiMorphology(
  topsisScore: number,
  scores: { readonly H: number; readonly P: number; readonly D: number; readonly I: number },
): HpdiMorphologyDiagnosis {
  if (scores.P >= 24 && scores.D >= 24 && scores.I >= 24 && scores.H <= 28) {
    return {
      code: 'diamond_integrated',
      labelVi: 'Kim cương toàn vẹn',
      summaryVi: 'Hạ tầng số, dữ liệu chuẩn và trí tuệ tự hành ăn khớp toàn diện; con người tập trung quyết định chiến lược.',
    }
  }
  if (topsisScore >= 45 && scores.H >= 70 && scores.P < 18) {
    return {
      code: 'tech_illusion',
      labelVi: 'Ảo giác công nghệ',
      summaryVi: 'Mua nhiều phần mềm/IoT (DTI cao) nhưng quy trình & dữ liệu thực chứng bị bypass, quyền điều khiển vẫn lệ thuộc thủ công (H >= 70%).',
    }
  }
  if (scores.P >= 20 && scores.D < 12 && scores.I < 10) {
    return {
      code: 'eccentric_kite',
      labelVi: 'Cánh diều lệch tâm',
      summaryVi: 'Quy trình lõi đã số hóa khá tốt nhưng thiếu liên thông dữ liệu thời gian thực và trí tuệ hỗ trợ quyết định.',
    }
  }
  if (scores.H >= 75) {
    return {
      code: 'fragmented_spearhead',
      labelVi: 'Mũi giáo phân mảnh',
      summaryVi: 'Mới số hóa một vài điểm lẻ tẻ, phần lớn vận hành vẫn dựa vào sổ giấy/truyền miệng (H cao).',
    }
  }
  return {
    code: 'unclassified_developing',
    labelVi: 'Đang dịch chuyển cân bằng',
    summaryVi: 'Quy trình, dữ liệu và AI đang tăng tốc đồng bộ; tiếp tục nâng Supp ở D/I để tiến gần hình thái Kim cương.',
  }
}

const DEFAULT_SHOWCASE_VITALITY: VitalityShowcaseSummary = {
  headlineVi: 'Sức khỏe tổ chức đang kiểm chứng đầy đủ 5/5 trụ cột',
  coverageCount: 5,
  totalPillars: 5,
  compositeScore: 81,
  dataStatus: 'synthetic',
  noteVi: 'Số liệu Vitality đối chiếu theo nhóm hình mẫu chuẩn (tách biệt hoàn toàn khỏi chỉ số trang bị công nghệ).',
  pillars: [
    { id: 'finance', labelVi: 'Tài chính', score: 82, status: 'measured', metricHighlightVi: 'Tiền 2 người duyệt sạch 100%, đóng kỳ <= 3 ngày', dataStatus: 'synthetic' },
    { id: 'people', labelVi: 'Con người', score: 78, status: 'measured', metricHighlightVi: 'Tỷ lệ nghiệm thu việc đúng hạn 88%', dataStatus: 'synthetic' },
    { id: 'operations', labelVi: 'Hoạt động', score: 84, status: 'measured', metricHighlightVi: 'Kiểm cách ly thuốc PHI 100%, 0 mất phiếu cân', dataStatus: 'synthetic' },
    { id: 'market', labelVi: 'Thị trường', score: 76, status: 'measured', metricHighlightVi: 'Lô QR xuất khẩu truy xuất được, CSAT 4.6/5', dataStatus: 'synthetic' },
    { id: 'governance', labelVi: 'Quản trị', score: 85, status: 'measured', metricHighlightVi: 'Chuỗi audit verify_chain sạch, 0 rò rỉ dữ liệu mật', dataStatus: 'synthetic' },
  ],
}

export const SHOWCASE_ARCHETYPES: Readonly<Record<ShowcaseArchetypeId, ShowcaseArchetype>> = {
  tan_cuong_transition: {
    id: 'tan_cuong_transition',
    titleVi: 'HTX Chè Tân Cương (Đang tăng tốc cùng DX-OS)',
    subtitleVi: 'Trang bị bài bản theo chuỗi phụ thuộc, quy trình cân–chế biến–QR liên thông, kiểm soát tiền 2 người.',
    badgeVi: 'Kịch bản mặc định',
    input: {
      q2: { 'Q2.1': 1, 'Q2.2': 4, 'Q2.3': 2, 'Q2.4': 4, 'Q2.5': 4, 'Q2.6': 3 },
      q3: { 'Q3.1': 3, 'Q3.2': 3, 'Q3.3': 3, 'Q3.4': 3 },
      selectedSolutions: [
        'AGRI-7.2-02',
        'AGRI-7.2-03',
        'AGRI-7.2-04',
        'AGRI-7.2-05',
        'AGRI-7.2-07',
        'AGRI-7.2-08',
        'AGRI-7.2-09',
        'AGRI-7.2-10',
        'AGRI-7.2-13',
        'AGRI-7.2-14',
        'AGRI-7.2-15',
        'AGRI-7.2-19',
        'AGRI-7.2-20',
        'AGRI-7.2-21',
        'AGRI-7.2-22',
      ],
      dependencyMode: 'strict_prerequisite',
      supp: { P: '1', D: '0.5', I: '0.66' },
      miniComparison: { P: 20, D: 10, I: 10 },
    },
    vitality: DEFAULT_SHOWCASE_VITALITY,
    operationalCapabilitiesVi: [
      'Two-Person Money chặn tự duyệt chi tiền thật',
      'Sổ chỉ số Metric Registry đối soát song song không sai số',
      'RAG cách ly tài liệu mật + Action Hub theo vai trò',
    ],
  },
  tech_illusion_trap: {
    id: 'tech_illusion_trap',
    titleVi: 'HTX "Ảo giác công nghệ" (Mua nhiều, vận hành vẫn tay)',
    subtitleVi: 'Mua nhiều phần mềm/AI đứt gãy chuỗi phụ thuộc; cảnh báo bị lờ đi nên H vẫn rất cao dù DTI khá.',
    badgeVi: 'Ca lệch chuẩn vận hành',
    input: {
      q2: { 'Q2.1': 1, 'Q2.2': 2, 'Q2.3': 2, 'Q2.4': 2, 'Q2.5': 3, 'Q2.6': 3 },
      q3: { 'Q3.1': 3, 'Q3.2': 2, 'Q3.3': 2, 'Q3.4': 1 },
      selectedSolutions: [
        'AGRI-7.2-01',
        'AGRI-7.2-04',
        'AGRI-7.2-06',
        'AGRI-7.2-07',
        'AGRI-7.2-08',
        'AGRI-7.2-11',
        'AGRI-7.2-14',
        'AGRI-7.2-15',
        'AGRI-7.2-18',
        'AGRI-7.2-22',
        'AGRI-7.2-23',
        'AGRI-7.2-24',
        'AGRI-7.2-28',
      ],
      dependencyMode: 'strict_prerequisite',
      supp: { P: '0.33', D: '0', I: '0.33' },
      miniComparison: { P: 10, D: 0, I: 10 },
    },
    vitality: {
      headlineVi: 'Rủi ro ẩn: trang bị nhiều nhưng dữ liệu lệch và cảnh báo bị bỏ qua',
      coverageCount: 4,
      totalPillars: 5,
      compositeScore: 54,
      dataStatus: 'synthetic',
      noteVi: 'Tín hiệu cảnh báo điển hình: DTI cao nhưng Supp thấp -> Vitality giảm vì số liệu không khớp sổ.',
      pillars: [
        { id: 'finance', labelVi: 'Tài chính', score: 62, status: 'measured', metricHighlightVi: 'Chênh lệch đối soát sổ gốc vs quyết toán', dataStatus: 'synthetic' },
        { id: 'people', labelVi: 'Con người', score: 51, status: 'measured', metricHighlightVi: 'Nhiều việc mồ côi không người chốt', dataStatus: 'synthetic' },
        { id: 'operations', labelVi: 'Hoạt động', score: 49, status: 'measured', metricHighlightVi: 'Nhập trùng phiếu cân do mất mạng', dataStatus: 'synthetic' },
        { id: 'market', labelVi: 'Thị trường', score: null, status: 'no_data', metricHighlightVi: 'Chưa đủ dữ liệu đầu ra (no_data)', dataStatus: 'insufficient_evidence' },
        { id: 'governance', labelVi: 'Quản trị', score: 54, status: 'measured', metricHighlightVi: 'Cảnh báo quy trình bị bỏ qua ngoại tuyến', dataStatus: 'synthetic' },
      ],
    },
    operationalCapabilitiesVi: [
      'Phát hiện gãy chuỗi phụ thuộc Phụ lục III (28 -> 24 -> 20)',
      'Đặt DQ Quarantine & Cảnh báo lệch số liệu lên đầu',
      'Định hướng DX Journey cắt lãng phí trước khi mua thêm app',
    ],
  },
  starter_paper_coop: {
    id: 'starter_paper_coop',
    titleVi: 'HTX Khởi động (Sổ giấy, mới dùng cơ bản 0-plugin)',
    subtitleVi: 'Trung thực tuyệt đối: Vitality không tự chấm 95/100 khi thiếu dữ liệu; 0 lỗi chia 0 ở HPDI.',
    badgeVi: 'Trung thực không thổi số',
    input: {
      q2: { 'Q2.1': 0, 'Q2.2': 1, 'Q2.3': 1, 'Q2.4': 1, 'Q2.5': 1, 'Q2.6': 1 },
      q3: { 'Q3.1': 1, 'Q3.2': 1, 'Q3.3': 0, 'Q3.4': 0 },
      selectedSolutions: ['AGRI-7.2-08'],
      dependencyMode: 'strict_prerequisite',
      supp: { P: '0.33', D: '0', I: '0' },
      miniComparison: { P: 0, D: 0, I: 0 },
    },
    vitality: {
      headlineVi: 'Chưa đủ dữ liệu đánh giá toàn diện (mới đo được 2/5 trụ cột)',
      coverageCount: 2,
      totalPillars: 5,
      compositeScore: null,
      dataStatus: 'insufficient_evidence',
      noteVi: 'Tuân thủ PO Mục 14: không cộng điểm appBonus ảo; trụ thiếu ghi nhận rõ no_data.',
      pillars: [
        { id: 'finance', labelVi: 'Tài chính', score: 48, status: 'measured', metricHighlightVi: 'Sổ thu chi cơ bản, đối chiếu thủ công', dataStatus: 'synthetic' },
        { id: 'people', labelVi: 'Con người', score: null, status: 'no_data', metricHighlightVi: 'Chưa đủ dữ liệu — chưa có task ledger', dataStatus: 'insufficient_evidence' },
        { id: 'operations', labelVi: 'Hoạt động', score: null, status: 'no_data', metricHighlightVi: 'Chưa bật gói ngành hoặc phiếu điện tử', dataStatus: 'insufficient_evidence' },
        { id: 'market', labelVi: 'Thị trường', score: null, status: 'no_data', metricHighlightVi: 'Chưa đủ dữ liệu giao dịch', dataStatus: 'insufficient_evidence' },
        { id: 'governance', labelVi: 'Quản trị', score: 45, status: 'measured', metricHighlightVi: 'Đã phân quyền cơ bản theo vai trò', dataStatus: 'synthetic' },
      ],
    },
    operationalCapabilitiesVi: [
      '0-plugin Action Hub vẫn chạy mượt với Quick Notes & SOP',
      'Khởi tạo DX Journey bước 1 không ép mua cảm biến IoT',
      'Vitality trung thực: 3/5 trụ cột giữ trạng thái no_data',
    ],
  },
  elite_diamond_dxos: {
    id: 'elite_diamond_dxos',
    titleVi: 'HTX Mục tiêu "Kim cương toàn vẹn" (Mức 5 Tinh anh)',
    subtitleVi: 'Toàn bộ 28 giải pháp đạt chuẩn chuỗi phụ thuộc + Supp = 1, chạm ngưỡng lý tưởng H10 / P30 / D30 / I30.',
    badgeVi: 'Trần kiến trúc mục tiêu',
    input: {
      q2: { 'Q2.1': 1, 'Q2.2': 4, 'Q2.3': 3, 'Q2.4': 4, 'Q2.5': 5, 'Q2.6': 4 },
      q3: { 'Q3.1': 4, 'Q3.2': 4, 'Q3.3': 4, 'Q3.4': 4 },
      selectedSolutions: AGRI_QD1567_SOLUTIONS.map((item) => item.id),
      dependencyMode: 'strict_prerequisite',
      supp: { P: '1', D: '1', I: '1' },
      miniComparison: { P: 30, D: 30, I: 30 },
    },
    vitality: {
      headlineVi: 'Tổ chức vận hành chuẩn mực, khỏe đồng đều cả 5/5 trụ cột',
      coverageCount: 5,
      totalPillars: 5,
      compositeScore: 93,
      dataStatus: 'synthetic',
      noteVi: 'Trạng thái mục tiêu chứng minh trần H=10% vẫn giữ quyền quyết định chiến lược cho con người.',
      pillars: [
        { id: 'finance', labelVi: 'Tài chính', score: 94, status: 'measured', metricHighlightVi: 'Quyết toán đúng hạn 100%, dual-run khớp tuyệt đối', dataStatus: 'synthetic' },
        { id: 'people', labelVi: 'Con người', score: 90, status: 'measured', metricHighlightVi: '0 việc mồ côi, Playbook SOP đồng bộ 4 vai trò', dataStatus: 'synthetic' },
        { id: 'operations', labelVi: 'Hoạt động', score: 95, status: 'measured', metricHighlightVi: '100% mẻ chế biến đạt chuẩn GlobalGAP/HACCP', dataStatus: 'synthetic' },
        { id: 'market', labelVi: 'Thị trường', score: 92, status: 'measured', metricHighlightVi: 'Truy xuất QR + phản hồi CSKH SLA < 4h', dataStatus: 'synthetic' },
        { id: 'governance', labelVi: 'Quản trị', score: 94, status: 'measured', metricHighlightVi: 'AI có trần ngân sách, outcome thực đo 28 ngày', dataStatus: 'synthetic' },
      ],
    },
    operationalCapabilitiesVi: [
      'Đủ bộ DTI 28 giải pháp -> HPDI H10/P30/D30/I30 -> Vitality 93',
      'AI Agent đo Cost-per-Outcome & preflight chặn vượt ngân sách',
      'Xuất hồ sơ chứng cứ SHA-256 & Rights Subject đầy đủ',
    ],
  },
}

export function evaluateDtiHpdiShowcase(
  input: DtiShowcaseInput,
  vitalityOverride?: VitalityShowcaseSummary,
): DtiShowcaseEvaluation {
  const dti = computeReferenceDtiTopsis(input)

  const pAchieved = dti.axisInputs.P.achieved
  if (pAchieved > 0 && input.supp.P === null) {
    throw new Error('invalid_supp_level: supp.P cannot be null when P achieved > 0')
  }
  const effectiveSuppP = pAchieved === 0 ? null : input.supp.P

  const hpdiFull = computeHpdiFormula(
    {
      P: {
        achieved: pAchieved.toFixed(1),
        max: dti.axisInputs.P.max.toFixed(1),
        supp: effectiveSuppP,
        status: 'verified',
      },
      D: {
        achieved: dti.axisInputs.D.achieved.toFixed(1),
        max: dti.axisInputs.D.max.toFixed(1),
        supp: input.supp.D,
        status: 'verified',
      },
      I: {
        achieved: dti.axisInputs.I.achieved.toFixed(1),
        max: dti.axisInputs.I.max.toFixed(1),
        supp: input.supp.I,
        status: 'verified',
      },
    },
    { formulaApproved: true, catalogApproved: true },
  )

  if (!hpdiFull) {
    throw new Error('hpdi_full_computation_failed')
  }

  const mini = input.miniComparison
    ? computeHpdiMini({
        P: input.miniComparison.P,
        D: input.miniComparison.D,
        I: input.miniComparison.I,
        recordedAt: new Date('2026-12-04T00:00:00Z'),
        asOf: new Date('2026-12-04T00:00:00Z'),
        provenance: 'synthetic',
      })
    : null

  const morphology = classifyHpdiMorphology(dti.topsisScore, {
    H: hpdiFull.H,
    P: hpdiFull.P,
    D: hpdiFull.D,
    I: hpdiFull.I,
  })

  return {
    dti,
    hpdiFull,
    hpdiMiniComparison: mini,
    morphology,
    vitality: vitalityOverride ?? DEFAULT_SHOWCASE_VITALITY,
    operationalCapabilitiesVi: SHOWCASE_ARCHETYPES.tan_cuong_transition.operationalCapabilitiesVi,
  }
}

export { HPDI_FORMULA_VERSION, HPDI_RADAR_AXIS_MAX }

export function formatShowcaseCsv(archetypeId: string, evaluation: DtiShowcaseEvaluation): string {
  const rows = [
    ['field', 'value'],
    ['archetype_id', archetypeId],
    ['dti_method_id', evaluation.dti.methodId],
    ['dti_topsis_score', String(evaluation.dti.topsisScore)],
    ['dti_tier', `${evaluation.dti.tier} - ${evaluation.dti.tierLabelVi}`],
    ['sector_achieved', `${evaluation.dti.sectorAchieved}/${evaluation.dti.sectorMax}`],
    ['broken_dependencies', String(evaluation.dti.dependencyReport.brokenLinks.length)],
    ['hpdi_formula_version', evaluation.hpdiFull.formulaVersion],
    ['hpdi_H', String(evaluation.hpdiFull.H)],
    ['hpdi_P', String(evaluation.hpdiFull.P)],
    ['hpdi_D', String(evaluation.hpdiFull.D)],
    ['hpdi_I', String(evaluation.hpdiFull.I)],
    ['hpdi_morphology', `${evaluation.morphology.code} (${evaluation.morphology.labelVi})`],
    ['vitality_coverage', `${evaluation.vitality.coverageCount}/${evaluation.vitality.totalPillars}`],
    ['vitality_composite', evaluation.vitality.compositeScore === null ? 'no_data' : String(evaluation.vitality.compositeScore)],
    ['vitality_data_status', evaluation.vitality.dataStatus],
  ]
  return rows
    .map((cols) => cols.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(','))
    .join('\n')
}
