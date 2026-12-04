// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { DataProvenance } from '@/domain/shared/data-provenance'

export const LOAD_JOURNEY_FAILED = 'Không tải được hành trình. Vui lòng thử lại sau.'
export const ACTION_JOURNEY_FAILED = 'Không ghi được. Vui lòng thử lại.'
export const NO_DATA = 'Chưa đủ dữ liệu'
export const NO_NAME = 'Không còn hoạt động hoặc chưa tra được tên'
export const NO_PERSON = 'Chưa có'

export const STAGE_STEPS = [
  { stage: 'assessment', label: 'Đánh giá' },
  { stage: 'pain', label: 'Điểm nghẽn' },
  { stage: 'quick_win', label: 'Việc thắng nhanh' },
  { stage: 'review', label: 'Rà soát' },
] as const

export type StageName = (typeof STAGE_STEPS)[number]['stage']

const DATA_STATUS_LABEL: Record<DataProvenance, string> = {
  real: 'Số thật',
  synthetic: 'Dữ liệu mẫu',
  insufficient_evidence: 'Chưa đủ dữ liệu',
}

export const dataStatusLabel = (status: DataProvenance): string => DATA_STATUS_LABEL[status]

/** A measured value with its unit; a null value is "Chưa đủ dữ liệu", never 0 and never a dash. */
export const measureText = (value: number | null, unit: string): string => (value === null ? NO_DATA : `${value} ${unit}`)

export const DECISION_LABEL: Record<'hold' | 'integrate' | 'stop', string> = {
  hold: 'Giữ lại và đo tiếp',
  integrate: 'Mở rộng (cần đủ bằng chứng)',
  stop: 'Dừng',
}

const BLOCKER_VI: Record<string, string> = {
  ASSESSMENT_REQUIRED: 'Cần có bản tự đánh giá HPDI-Mini còn mới (trong 90 ngày) của HTX trước khi đi tiếp.',
  GOAL_NOT_ADOPTED: 'Chưa có kế hoạch mùa vụ đã thông qua cho quý này, nên chưa chọn được mục tiêu.',
  NEXT_ACTION_NOT_DONE: 'Việc thắng nhanh chưa xong hoặc chưa được nghiệm thu. Hoàn thành và nghiệm thu việc đó trước khi rà soát.',
}
const UNKNOWN_BLOCKER_VI = 'Còn một điều kiện chưa đủ để đi tiếp. Hãy hỏi trưởng HTX.'

export const blockerSentence = (code: string): string => BLOCKER_VI[code] ?? UNKNOWN_BLOCKER_VI

const REFUSAL_VI: Record<string, string> = {
  ASSESSMENT_REQUIRED: 'Cần làm bản tự đánh giá HPDI-Mini còn mới trước. Hãy làm bản tự đánh giá rồi thử lại.',
  JOURNEY_STAGE_NOT_ALLOWED: 'Bước này chưa đến lúc. Màn hình đã tải lại để hiện bước tiếp theo.',
  JOURNEY_CONFLICT: 'Có người vừa ghi cùng lúc. Màn hình đã tải lại, hãy kiểm tra trước khi ghi tiếp.',
  SPONSOR_NOT_ELIGIBLE: 'Người bảo trợ phải là trưởng HTX, cán bộ hoặc kế toán đang hoạt động. Hãy chọn người khác.',
  MEASURE_INCONSISTENT: 'Số liệu chưa khớp. Đã đo thì điền số; chưa đo thì chọn "Chưa đủ dữ liệu" và để trống ô số.',
  NEXT_ACTION_NOT_DONE: 'Việc thắng nhanh chưa xong nên chưa rà soát được.',
  VALIDATION_ERROR: 'Thông tin chưa đúng quy định. Hãy kiểm tra lại các ô.',
}

/** The sentence for a refused write; a code not listed here shows the generic line. */
export const refusalSentence = (code: string): string => REFUSAL_VI[code] ?? ACTION_JOURNEY_FAILED

/** Codes after which the screen must read the journey again. */
export const REREAD_CODES = new Set(['JOURNEY_STAGE_NOT_ALLOWED', 'JOURNEY_CONFLICT'])

export const REASON_VI: Record<string, string> = {
  BASELINE_NOT_REAL: 'Số đo ban đầu chưa phải số thật',
  AFTER_NOT_REAL: 'Số đo sau khi làm chưa phải số thật',
  P_EVIDENCE_NOT_VERIFIED: 'Bằng chứng về quy trình (P) chưa được xác minh',
  D_EVIDENCE_NOT_VERIFIED: 'Bằng chứng về dữ liệu (D) chưa được xác minh',
}

export const REMEDY_VI: Record<string, string> = {
  strengthen_process: 'Hướng khắc phục: củng cố quy trình trước, hoàn thành và nghiệm thu các bước việc.',
  collect_data: 'Hướng khắc phục: thu thập và làm sạch dữ liệu trước.',
}

export const EVIDENCE_VI: Record<'verified' | 'missing' | 'stale' | 'error', string> = {
  verified: 'Đã xác minh',
  missing: 'Chưa có',
  stale: 'Đã cũ',
  error: 'Lỗi',
}

export const dateText = (iso: string): string => new Date(iso).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
