// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// The RACI of the pilot flow "buy leaf -> weigh -> settle" (WP05-01, sections A and B). A hypothesis for the pilot cooperative, kept in
// one constant so that who may do a step, who accepts it and what "done" means are read from one place. The person who is accountable
// today is resolved at action time (core.step_owners, not built yet); this file only holds the role.

export const PILOT_STEP_CODES = ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9', 'S10'] as const
export type PilotStepCode = (typeof PILOT_STEP_CODES)[number]

/** The roles a task can be given to; never `farmer` or `platform_admin`. */
export type PilotRole = 'manager' | 'officer' | 'accountant'

export interface PilotStep {
  code: PilotStepCode
  titleVi: string
  /** R: does the step. */
  responsible: PilotRole
  /** A: answers for the result. Exactly one role per step. */
  accountable: PilotRole
  /** True when the person who does the step submits it and the accountable role accepts it (R differs from A and the system cannot check the result alone). */
  needsAcceptance: boolean
  /** What "done" means, shown on the task. */
  standardVi: string
}

export const PILOT_STEPS: Readonly<Record<PilotStepCode, PilotStep>> = Object.freeze({
  S1: { code: 'S1', titleVi: 'Tạo phẩm cấp', responsible: 'manager', accountable: 'manager', needsAcceptance: false, standardVi: 'Phẩm cấp có tên khớp quy ước của HTX và đang bật.' },
  S2: { code: 'S2', titleVi: 'Công bố giá hằng ngày', responsible: 'manager', accountable: 'manager', needsAcceptance: false, standardVi: 'Giá đã công bố trước phiếu cân đầu tiên trong ngày và khớp bảng giá của HTX.' },
  S3: { code: 'S3', titleVi: 'Nương đủ điều kiện cân', responsible: 'officer', accountable: 'manager', needsAcceptance: false, standardVi: 'Nương không ở trạng thái nháp, đã hết thời gian cách ly và khớp thửa ngoài thực địa.' },
  S4: { code: 'S4', titleVi: 'Cân, lập phiếu', responsible: 'accountant', accountable: 'accountant', needsAcceptance: false, standardVi: 'Số cân thật khớp phiếu giấy; phiếu ghi đủ khối lượng, tỉ lệ trừ, giá và người cân.' },
  // S5, S9, S10: the accountable role is what the server permits today (an accountant voids and pays, a manager adjusts the ledger);
  // pending the two-person money decision, which moves the second check into the money use cases and not into this table.
  S5: { code: 'S5', titleVi: 'Huỷ phiếu sai', responsible: 'accountant', accountable: 'accountant', needsAcceptance: false, standardVi: 'Phiếu chưa vào kỳ quyết toán hay mẻ sao, có lý do huỷ hợp lệ.' },
  S6: { code: 'S6', titleVi: 'Tạo kỳ nháp', responsible: 'accountant', accountable: 'accountant', needsAcceptance: false, standardVi: 'Kỳ liền ngày với kỳ trước, không sau hôm nay, khoảng ngày khớp chu kỳ của HTX.' },
  S7: { code: 'S7', titleVi: 'Đối chiếu nháp với sổ giấy', responsible: 'accountant', accountable: 'manager', needsAcceptance: true, standardVi: 'Số kg và tiền của kỳ nháp khớp sổ và phiếu giấy; không còn phiếu ngoài hệ thống.' },
  S8: { code: 'S8', titleVi: 'Chốt kỳ', responsible: 'manager', accountable: 'manager', needsAcceptance: false, standardVi: 'Tổng hộ và tiền khớp lúc xác nhận, không còn phiếu ngoài hệ thống.' },
  S9: { code: 'S9', titleVi: 'Ghi chi trả', responsible: 'accountant', accountable: 'accountant', needsAcceptance: false, standardVi: 'Dòng có số tiền phải trả và chưa trả; ghi phương thức, mã chi trả và tiền thực nhận khớp.' },
  S10: { code: 'S10', titleVi: 'Điều chỉnh sổ sau chốt', responsible: 'accountant', accountable: 'manager', needsAcceptance: false, standardVi: 'Có số tiền và lý do; chứng từ điều chỉnh đi kèm. Sổ chỉ ghi thêm, không sửa dòng cũ.' },
})

export const isPilotStepCode = (value: unknown): value is PilotStepCode => (PILOT_STEP_CODES as readonly string[]).includes(value as string)

const PILOT_SOURCE_PREFIX = 'pilot.'
/** The source kind of a task generated for a pilot step. */
export const pilotSourceKind = (step: PilotStepCode): string => `${PILOT_SOURCE_PREFIX}${step}`

const FIELD_ROLES: readonly PilotRole[] = ['manager', 'officer']

/**
 * Who a task of this source can be given to. Field and care sources (harvest approval, inspections, chat handoffs, notices) go to
 * managers and officers, never to an accountant; a pilot step goes to the role that does the step.
 */
export function assignableRolesFor(sourceKind: string): readonly PilotRole[] {
  if (sourceKind.startsWith(PILOT_SOURCE_PREFIX)) {
    const step = sourceKind.slice(PILOT_SOURCE_PREFIX.length)
    if (isPilotStepCode(step)) return [PILOT_STEPS[step].responsible]
  }
  return FIELD_ROLES
}
