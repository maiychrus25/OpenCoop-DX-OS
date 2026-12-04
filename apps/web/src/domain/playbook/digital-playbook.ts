// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { DomainError, ValidationError } from '@/domain/errors'
import { type DataProvenance, isDataProvenance } from '@/domain/shared/data-provenance'

export const PLAYBOOK_ROLES = ['manager', 'accountant', 'officer', 'farmer'] as const
export type PlaybookRole = (typeof PLAYBOOK_ROLES)[number]

export interface PlaybookExceptionFaq {
  questionVi: string
  actionVi: string
}

export interface PlaybookSopVersion {
  sopId: string
  version: string
  roles: PlaybookRole[]
  workflowStepCodes: string[]
  titleVi: string
  summaryVi: string
  stepsVi: string[]
  exceptionsFaqVi: PlaybookExceptionFaq[]
  feedbackPromptVi: string
  dataStatus: DataProvenance
}

export interface OnboardingChecklistItem {
  itemId: string
  titleVi: string
  descriptionVi: string
  linkedSopId: string
  linkedWorkflowStepCode: string
  requiresSandboxPractice: boolean
  expectedMinutes: number
}

export interface RoleOnboardingChecklist {
  role: PlaybookRole
  version: string
  titleVi: string
  coachGuidanceVi: string
  items: OnboardingChecklistItem[]
  dataStatus: DataProvenance
}

export interface PlaybookFeedbackInput {
  sopId: string
  sopVersion: string
  role: PlaybookRole
  workflowStepCode: string
  htxProfileId: string
  completionSeconds: number
  errorCount: number
  completedWithoutSupport: boolean
  noteVi?: string
  dataStatus?: DataProvenance
}

export interface PlaybookFeedbackPayload {
  sopId: string
  sopVersion: string
  role: PlaybookRole
  workflowStepCode: string
  htxProfileId: string
  completionSeconds: number
  errorCount: number
  completedWithoutSupport: boolean
  needsCoachFollowup: boolean
  proficiencyStatus: 'independent' | 'coach_assisted'
  noteVi: string | null
  dataStatus: DataProvenance
}

export class PlaybookSopNotFoundError extends DomainError {
  readonly code = 'PLAYBOOK_SOP_NOT_FOUND'

  constructor(
    readonly workflowStepCode: string,
    readonly pinnedVersion?: string,
    message?: string,
  ) {
    super(
      message ??
        (pinnedVersion
          ? `Không tìm thấy SOP playbook cho bước '${workflowStepCode}' ở phiên bản '${pinnedVersion}'.`
          : `Không tìm thấy SOP playbook cho bước '${workflowStepCode}'.`),
    )
    this.name = 'PlaybookSopNotFoundError'
  }
}

export const DIGITAL_PLAYBOOK_SOPS: readonly PlaybookSopVersion[] = [
  {
    sopId: 'SOP-WEIGHING-RECEIPT',
    version: '1.0.0',
    roles: ['officer', 'manager', 'farmer'],
    workflowStepCodes: ['weighing.leaf_receipt', 'weighing.ticket_verify'],
    titleVi: 'Quy trình cân búp tươi và lập phiếu thu mua',
    summaryVi:
      'Hướng dẫn cán bộ thu mua cân chè búp tươi tại điểm cân, kiểm tra thửa/hộ, in hoặc xác nhận phiếu cân và để nông dân đối chiếu.',
    stepsVi: [
      'Chọn đúng HTX và đúng hộ nông dân theo mã hộ/thửa đang mở thu hoạch.',
      'Kiểm tra tình trạng thời gian cách ly thuốc BVTV (PHI) trước khi nhận chè búp tươi.',
      'Ghi nhận khối lượng cân bì, cân tổng và loại búp (A/B/C), kiểm tra chênh lệch bất thường.',
      'Lưu phiếu cân ở trạng thái chờ xác nhận, cho hộ nông dân kiểm tra ngay tại điểm cân.',
      'Nếu cần chỉnh sửa sau khi đã lập phiếu, ghi rõ lý do điều chỉnh để phục vụ hậu kiểm.',
    ],
    exceptionsFaqVi: [
      {
        questionVi: 'Cân bị mất kết nối mạng hoặc hộ quên mã QR thì xử lý thế nào?',
        actionVi:
          'Tra cứu hộ theo tên + 4 số cuối điện thoại trong danh sách HTX, ghi phiếu nháp và đồng bộ lại ngay khi có mạng; tuyệt đối không tạo hộ trùng.',
      },
      {
        questionVi: 'Phát hiện thửa chưa hết thời gian cách ly PHI nhưng nông dân đã hái mang ra điểm cân?',
        actionVi:
          'Từ chối nhập vào lô sạch, lập biên bản tạm giữ/cách ly riêng và báo Quản lý HTX xử lý theo quy định an toàn thực phẩm.',
      },
    ],
    feedbackPromptVi:
      'Bạn mất bao lâu để lập xong 1 phiếu cân mẫu và có bước nào phải nhờ người hướng dẫn hỗ trợ không?',
    dataStatus: 'synthetic',
  },
  {
    sopId: 'SOP-LOT-TRACEABILITY-QR',
    version: '1.0.0',
    roles: ['officer', 'manager'],
    workflowStepCodes: ['lot.traceability_check', 'lot.qr_export'],
    titleVi: 'Kiểm tra truy xuất nguồn gốc lô hàng và xuất mã QR',
    summaryVi:
      'Quy trình ghép phiếu cân thành lô chế biến, kiểm tra nhật ký canh tác – chứng nhận hiệu lực và thực hiện step-up khi xuất QR công khai.',
    stepsVi: [
      'Kiểm tra toàn bộ phiếu cân thành phần thuộc cùng HTX, không lẫn thửa vi phạm PHI.',
      'Xác nhận hồ sơ chế biến, đường cong sao chè (nếu có) và chứng nhận còn hiệu lực (PUBLIC, đã quét sạch).',
      'Thực hiện xác thực tăng cường (step-up) khi xuất mã QR lô hàng ra kênh công khai.',
      'Kiểm tra thử trang truy xuất QR sau khi xuất để bảo đảm chỉ hiển thị thông tin công khai, không lộ PII nông dân.',
    ],
    exceptionsFaqVi: [
      {
        questionVi: 'Hệ thống báo lỗi không gắn được file chứng nhận khi xuất QR?',
        actionVi:
          'Kiểm tra chứng nhận đã được duyệt, chưa thu hồi/hết hạn, có phân loại PUBLIC và đã qua quét sạch mã độc hay chưa.',
      },
      {
        questionVi: 'Phát hiện 1 phiếu cân bị ghép nhầm lô sau khi đã tạo lô?',
        actionVi:
          'Không tự ý xóa dữ liệu; lập yêu cầu thu hồi/điều chỉnh lô có ghi lý do và kiểm tra lại truy xuất ngược (backward lineage).',
      },
    ],
    feedbackPromptVi:
      'Bạn có tự kiểm tra được đủ chuỗi truy xuất lô → phiếu cân → thửa và xuất QR không gặp lỗi nào không?',
    dataStatus: 'synthetic',
  },
  {
    sopId: 'SOP-BANK-MONEY-STEPUP',
    version: '1.0.0',
    roles: ['accountant', 'manager'],
    workflowStepCodes: ['payment.bank_update', 'payment.money_approval_stepup'],
    titleVi: 'Cập nhật tài khoản ngân hàng và phê duyệt giao dịch tiền có Step-Up',
    summaryVi:
      'Chuẩn bảo mật khi đổi thông tin tài khoản nhận tiền, lập nháp chi trả và phê duyệt tiền thật với OTP/step-up, cấm self-approval mặc định.',
    stepsVi: [
      'Xác minh phiên đăng nhập có OTP (bắt buộc với Quản lý và Kế toán) trước khi mở thao tác tiền.',
      'Khi cập nhật số tài khoản ngân hàng của hộ/HTX, đối chiếu trực tiếp chứng từ gốc và thực hiện step-up xác thực lại.',
      'Kế toán lập bản nháp chi trả; người phê duyệt phải là Quản lý khác người lập (không dùng self-approved mặc định cho tiền thật).',
      'Kiểm tra mã VietQR/số tiền/tài khoản thụ hưởng trước khi xác nhận duyệt chi.',
      'Sau khi xong ca làm việc, bấm Đăng xuất để hệ thống xóa toàn bộ bản nháp tiền tạm trên trình duyệt.',
    ],
    exceptionsFaqVi: [
      {
        questionVi: 'Quản lý đi vắng, Kế toán có thể tự duyệt khoản chi tiền thật không?',
        actionVi:
          'Không. Theo nguyên tắc PO, không bật self-approval cho giao dịch tiền thật; chỉ sandbox/demo hoặc trường hợp khẩn cấp có cờ riêng và audit đầy đủ.',
      },
      {
        questionVi: 'Hết hạn phiên step-up khi đang nhập nháp chuyển khoản?',
        actionVi:
          'Thực hiện xác thực lại OTP/step-up theo hướng dẫn; nếu buộc phải rời máy, đăng xuất ngay để xóa bản nháp tiền.',
      },
    ],
    feedbackPromptVi:
      'Thao tác step-up và kiểm tra chéo người lập/người duyệt có rõ ràng, tránh nhầm lẫn số tài khoản không?',
    dataStatus: 'synthetic',
  },
  {
    sopId: 'SOP-SETTLEMENT-CLOSE-K3',
    version: '1.0.0',
    roles: ['accountant', 'manager'],
    workflowStepCodes: ['settlement.period_reconcile', 'settlement.period_close_k3'],
    titleVi: 'Đối soát và chốt kỳ quyết toán theo mốc K = 3 ngày',
    summaryVi:
      'Quy trình đối soát tiền chè búp tươi – tạm ứng vật tư – công nợ tồn kỳ và chốt kỳ quyết toán đúng hạn K = 3 ngày sau kết thúc kỳ.',
    stepsVi: [
      'Tổng hợp toàn bộ phiếu cân đã xác nhận và khoản ứng vật tư trong kỳ của từng hộ thuộc HTX.',
      'Kiểm tra công thức quyết toán: tiền thực nhận = tiền lá − tạm ứng + số dư nợ/có đầu kỳ (không âm khi chi trả).',
      'Chạy đối soát song song (dual-run) nếu đang chuyển đổi sổ cũ sang sổ mới và ghi nhận mọi chênh lệch trước khi chốt.',
      'Hoàn tất đối soát và trình Quản lý duyệt chốt kỳ trong vòng tối đa K = 3 ngày kể từ ngày kết thúc kỳ.',
      'Lưu bản chụp báo cáo kỳ và giữ hồ sơ theo chính sách lưu trữ (không xóa kỳ đã chốt).',
    ],
    exceptionsFaqVi: [
      {
        questionVi: 'Số liệu giữa sổ tay và hệ thống lệch nhau ở một hộ trong lúc chốt kỳ K=3?',
        actionVi:
          'Tạm giữ mục hộ đó để đối soát từng phiếu cân/phiếu ứng, lập biên bản chênh lệch có người duyệt trước khi khóa kỳ.',
      },
      {
        questionVi: 'Có hộ có công nợ tạm ứng lớn hơn tiền lá trong kỳ?',
        actionVi:
          'Hệ thống tự tính số chi trả bằng 0 và chuyển phần nợ còn lại sang kỳ sau; giải thích rõ trên phiếu quyết toán cho hộ.',
      },
    ],
    feedbackPromptVi:
      'Bạn có hoàn thành đối soát và hiểu quy tắc chốt kỳ K = 3 ngày trong buổi diễn tập không?',
    dataStatus: 'synthetic',
  },
  {
    sopId: 'SOP-JOURNAL-CARE-ESCALATION',
    version: '1.0.0',
    roles: ['farmer', 'officer', 'manager'],
    workflowStepCodes: ['journal.daily_entry', 'care.escalation_handoff'],
    titleVi: 'Ghi nhật ký canh tác hằng ngày và chuyển tuyến chăm sóc (Care Escalation)',
    summaryVi:
      'Hướng dẫn nông dân ghi nhận phun thuốc/bón phân/thu hái hằng ngày và cách cán bộ tiếp nhận ca cần hỗ trợ hoặc cảnh báo sâu bệnh.',
    stepsVi: [
      'Nông dân chọn đúng thửa chè và ghi nhật ký thao tác trong ngày (bón phân, phun thuốc, làm cỏ, thu hái) kèm ảnh nếu có.',
      'Nếu sử dụng thuốc BVTV, ghi đúng tên thuốc và liều lượng để hệ thống tự tính ngày hết thời gian cách ly (PHI).',
      'Khi phát hiện sâu bệnh bất thường hoặc khách hàng/hộ nhắn cần hỗ trợ gấp, kích hoạt chuyển tuyến (handoff) cho cán bộ phụ trách.',
      'Cán bộ kỹ thuật xem phiên chuyển tuyến, phản hồi hướng dẫn xử lý và đóng ca khi đã xác nhận an toàn.',
    ],
    exceptionsFaqVi: [
      {
        questionVi: 'Nông dân gõ nhầm ngày hoặc nhầm tên thuốc trên nhật ký vừa gửi?',
        actionVi:
          'Báo ngay Cán bộ kỹ thuật hoặc Quản lý để ghi nhận điều chỉnh có audit; không tự tạo bản ghi giả đè lên.',
      },
      {
        questionVi: 'Tin nhắn hỏi đáp của hộ vượt quá giờ hành chính chưa có người trực?',
        actionVi:
          'Ca chuyển tuyến được giữ trong hàng đợi ưu tiên để cán bộ xử lý ngay đầu ca sáng hôm sau và ghi nhận thời gian phản hồi.',
      },
    ],
    feedbackPromptVi:
      'Việc ghi nhật ký và xử lý ca chuyển tuyến trên sandbox có mượt và dễ thao tác trên điện thoại không?',
    dataStatus: 'synthetic',
  },
  {
    sopId: 'SOP-PARA-DOC-PUBLISH',
    version: '1.0.0',
    roles: ['officer', 'manager'],
    workflowStepCodes: ['document.para_curate', 'document.para_publish'],
    titleVi: 'Phân loại, duyệt và xuất bản tài liệu PARA (SOP hiện hành)',
    summaryVi:
      'Quy trình đưa tài liệu vào kho PARA bất biến, gắn nhãn bảo mật mặc định CONFIDENTIAL, kiểm tra quét sạch và xuất bản phiên bản SOP hiệu lực.',
    stepsVi: [
      'Xác định đúng ngăn PARA (Projects có hạn, Areas liên tục, Resources tham chiếu/SOP, Archives đã đóng) và chủ sở hữu.',
      'Tài liệu chưa phân loại mặc định là CONFIDENTIAL (cấm đưa vào RAG và cấm gửi LLM ngoài); chỉ mở PUBLIC/INTERNAL khi có cơ sở rõ.',
      'Tải bản nháp vào khóa bất biến mới, chờ quét mã độc sạch và đề nghị duyệt (SUBMITTED).',
      'Quản lý (khác người soạn với SOP/an toàn thực phẩm) rà soát và bấm Publish để cập nhật con trỏ phiên bản hiệu lực.',
      'Lưu ý trước pilot: chưa mở quyền đọc tài liệu INTERNAL cho Kế toán và Nông dân.',
    ],
    exceptionsFaqVi: [
      {
        questionVi: 'Tại sao tài liệu mới tải lên không xuất hiện trong câu trả lời của trợ lý RAG?',
        actionVi:
          'Kiểm tra 3 điều kiện: tài liệu đã qua duyệt Publish chưa, có nhãn INTERNAL/PUBLIC được phép vào RAG chưa (CONFIDENTIAL mặc định bị chặn), và đã quét sạch mã độc chưa.',
      },
      {
        questionVi: 'Cần sửa một câu trong SOP đang hiệu lực thì làm thế nào?',
        actionVi:
          'Tạo phiên bản mới (v mới) và thực hiện quy trình duyệt – Publish; không ghi đè trực tiếp file cũ để giữ nguyên lịch sử.',
      },
    ],
    feedbackPromptVi:
      'Bạn có phân biệt rõ 4 ngăn PARA và lý do tài liệu chưa phân loại bị chặn khỏi RAG không?',
    dataStatus: 'synthetic',
  },
] as const

export const ONBOARDING_CHECKLISTS_BY_ROLE: Record<PlaybookRole, RoleOnboardingChecklist> = {
  manager: {
    role: 'manager',
    version: '1.0.0',
    titleVi: 'Checklist hội nhập ngày đầu — Quản lý HTX',
    coachGuidanceVi:
      'Người hướng dẫn đồng hành cùng Quản lý chạy hết 4 bài thực hành trên dữ liệu tổng hợp (HTX TC) trước khi chạm dữ liệu thật.',
    items: [
      {
        itemId: 'MGR-01',
        titleVi: 'Kích hoạt OTP và kiểm tra quyền HTX',
        descriptionVi:
          'Đăng nhập bằng tài khoản nhân viên (>= 10 ký tự) + OTP bắt buộc; xác nhận đúng HTX quản lý.',
        linkedSopId: 'SOP-BANK-MONEY-STEPUP',
        linkedWorkflowStepCode: 'payment.money_approval_stepup',
        requiresSandboxPractice: true,
        expectedMinutes: 10,
      },
      {
        itemId: 'MGR-02',
        titleVi: 'Duyệt chốt kỳ quyết toán K = 3 ngày trên sandbox',
        descriptionVi:
          'Kiểm tra báo cáo đối soát kỳ mẫu, xác nhận nguyên tắc tách người lập – người duyệt và không self-approve tiền thật.',
        linkedSopId: 'SOP-SETTLEMENT-CLOSE-K3',
        linkedWorkflowStepCode: 'settlement.period_close_k3',
        requiresSandboxPractice: true,
        expectedMinutes: 15,
      },
      {
        itemId: 'MGR-03',
        titleVi: 'Phân loại và xuất bản 1 SOP mẫu trong kho PARA',
        descriptionVi:
          'Kiểm tra quy tắc mặc định CONFIDENTIAL, duyệt bản mẫu tổng hợp và đặt con trỏ phiên bản hiệu lực.',
        linkedSopId: 'SOP-PARA-DOC-PUBLISH',
        linkedWorkflowStepCode: 'document.para_publish',
        requiresSandboxPractice: true,
        expectedMinutes: 15,
      },
      {
        itemId: 'MGR-04',
        titleVi: 'Kiểm tra xuất QR truy xuất và xử lý ca chuyển tuyến',
        descriptionVi:
          'Thực hiện step-up khi xuất QR lô mẫu và kiểm tra danh sách ca care chuyển tuyến của HTX.',
        linkedSopId: 'SOP-LOT-TRACEABILITY-QR',
        linkedWorkflowStepCode: 'lot.qr_export',
        requiresSandboxPractice: true,
        expectedMinutes: 10,
      },
    ],
    dataStatus: 'synthetic',
  },
  accountant: {
    role: 'accountant',
    version: '1.0.0',
    titleVi: 'Checklist hội nhập ngày đầu — Kế toán HTX',
    coachGuidanceVi:
      'Tập trung vào bảo mật OTP, step-up tài khoản ngân hàng, xóa bản nháp tiền khi đăng xuất và quy trình chốt kỳ K = 3 ngày.',
    items: [
      {
        itemId: 'ACC-01',
        titleVi: 'Thiết lập OTP và thử cập nhật tài khoản ngân hàng có step-up',
        descriptionVi:
          'Thực hành đổi thông tin ngân hàng mẫu có xác thực lại và kiểm tra cơ chế xóa bản nháp tiền khi đăng xuất.',
        linkedSopId: 'SOP-BANK-MONEY-STEPUP',
        linkedWorkflowStepCode: 'payment.bank_update',
        requiresSandboxPractice: true,
        expectedMinutes: 15,
      },
      {
        itemId: 'ACC-02',
        titleVi: 'Đối soát phiếu cân – tạm ứng và chuẩn bị chốt kỳ K = 3',
        descriptionVi:
          'Chạy đối soát một kỳ tổng hợp, kiểm tra công thức net = tiền lá − tạm ứng + số dư và xử lý chênh lệch.',
        linkedSopId: 'SOP-SETTLEMENT-CLOSE-K3',
        linkedWorkflowStepCode: 'settlement.period_reconcile',
        requiresSandboxPractice: true,
        expectedMinutes: 20,
      },
      {
        itemId: 'ACC-03',
        titleVi: 'Trình duyệt chi trả đúng nguyên tắc hai người',
        descriptionVi:
          'Lập nháp chi trả để Quản lý duyệt; nắm rõ Kế toán không tự duyệt tiền thật và chưa đọc tài liệu INTERNAL trước pilot.',
        linkedSopId: 'SOP-BANK-MONEY-STEPUP',
        linkedWorkflowStepCode: 'payment.money_approval_stepup',
        requiresSandboxPractice: true,
        expectedMinutes: 10,
      },
    ],
    dataStatus: 'synthetic',
  },
  officer: {
    role: 'officer',
    version: '1.0.0',
    titleVi: 'Checklist hội nhập ngày đầu — Cán bộ kỹ thuật / Thu mua',
    coachGuidanceVi:
      'Thực hành cân búp tươi, kiểm tra PHI trước thu hoạch, xuất QR truy xuất và xử lý ca chuyển tuyến chăm sóc.',
    items: [
      {
        itemId: 'OFF-01',
        titleVi: 'Lập phiếu cân búp tươi và kiểm tra cảnh báo PHI',
        descriptionVi:
          'Thực hành cân thử 2 phiếu cân mẫu (1 phiếu đạt PHI, 1 phiếu bị chặn PHI) trên sandbox.',
        linkedSopId: 'SOP-WEIGHING-RECEIPT',
        linkedWorkflowStepCode: 'weighing.leaf_receipt',
        requiresSandboxPractice: true,
        expectedMinutes: 15,
      },
      {
        itemId: 'OFF-02',
        titleVi: 'Kiểm tra truy xuất lô và thực hiện step-up xuất QR',
        descriptionVi:
          'Ghép phiếu cân thành lô mẫu, gắn chứng nhận hợp lệ và xuất QR kèm step-up.',
        linkedSopId: 'SOP-LOT-TRACEABILITY-QR',
        linkedWorkflowStepCode: 'lot.qr_export',
        requiresSandboxPractice: true,
        expectedMinutes: 15,
      },
      {
        itemId: 'OFF-03',
        titleVi: 'Tiếp nhận ca chuyển tuyến và soạn nháp tài liệu PARA',
        descriptionVi:
          'Xử lý 1 ca chuyển tuyến từ nhật ký nông dân và gửi 1 tài liệu nháp vào ngăn Areas/Resources để Quản lý duyệt.',
        linkedSopId: 'SOP-JOURNAL-CARE-ESCALATION',
        linkedWorkflowStepCode: 'care.escalation_handoff',
        requiresSandboxPractice: true,
        expectedMinutes: 15,
      },
    ],
    dataStatus: 'synthetic',
  },
  farmer: {
    role: 'farmer',
    version: '1.0.0',
    titleVi: 'Checklist hội nhập ngày đầu — Hộ nông dân',
    coachGuidanceVi:
      'Hướng dẫn trực tiếp trên điện thoại trong 15–20 phút với PIN 6 số, kiểm tra phiếu cân và ghi nhật ký chăm sóc.',
    items: [
      {
        itemId: 'FRM-01',
        titleVi: 'Đăng nhập bằng mã PIN 6 số an toàn',
        descriptionVi:
          'Đổi mã PIN 6 số dễ nhớ nhưng không dùng ngày sinh hoặc chuỗi lặp (111111, 123456).',
        linkedSopId: 'SOP-JOURNAL-CARE-ESCALATION',
        linkedWorkflowStepCode: 'journal.daily_entry',
        requiresSandboxPractice: true,
        expectedMinutes: 5,
      },
      {
        itemId: 'FRM-02',
        titleVi: 'Ghi nhật ký canh tác hằng ngày kèm ảnh',
        descriptionVi:
          'Thực hành ghi 1 nhật ký chăm sóc/phun thuốc mẫu và xem ngày hết thời gian cách ly PHI.',
        linkedSopId: 'SOP-JOURNAL-CARE-ESCALATION',
        linkedWorkflowStepCode: 'journal.daily_entry',
        requiresSandboxPractice: true,
        expectedMinutes: 10,
      },
      {
        itemId: 'FRM-03',
        titleVi: 'Đối chiếu phiếu cân búp tươi tại điểm thu mua',
        descriptionVi:
          'Mở phiếu cân mẫu do cán bộ lập, kiểm tra số kg, đơn giá dự kiến và biết cách báo sai lệch ngay tại điểm cân.',
        linkedSopId: 'SOP-WEIGHING-RECEIPT',
        linkedWorkflowStepCode: 'weighing.ticket_verify',
        requiresSandboxPractice: true,
        expectedMinutes: 10,
      },
    ],
    dataStatus: 'synthetic',
  },
}

function compareSemver(a: string, b: string): number {
  const partsA = a.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const partsB = b.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const len = Math.max(partsA.length, partsB.length)
  for (let i = 0; i < len; i += 1) {
    const diff = (partsA[i] ?? 0) - (partsB[i] ?? 0)
    if (diff !== 0) {
      return diff
    }
  }
  return a.localeCompare(b)
}

/**
 * QA-PF-26: Resolve the exact pinned SOP version linked from a workflow step,
 * or the latest available version when `pinnedVersion` is omitted.
 */
export function resolveSopForWorkflowStep(
  workflowStepCode: string,
  pinnedVersion?: string,
  catalog: readonly PlaybookSopVersion[] = DIGITAL_PLAYBOOK_SOPS,
): PlaybookSopVersion {
  if (!workflowStepCode || workflowStepCode.trim() === '') {
    throw new PlaybookSopNotFoundError(workflowStepCode, pinnedVersion)
  }

  const candidates = catalog.filter((sop) => sop.workflowStepCodes.includes(workflowStepCode))
  if (candidates.length === 0) {
    throw new PlaybookSopNotFoundError(workflowStepCode, pinnedVersion)
  }

  if (pinnedVersion !== undefined) {
    const exact = candidates.find((sop) => sop.version === pinnedVersion)
    if (!exact) {
      throw new PlaybookSopNotFoundError(workflowStepCode, pinnedVersion)
    }
    return exact
  }

  const sorted = candidates.slice().sort((left, right) => compareSemver(right.version, left.version))
  return sorted[0]
}

/** QA-PF-57: Retrieve the role-specific Day-1 onboarding checklist. */
export function getOnboardingChecklist(role: PlaybookRole): RoleOnboardingChecklist {
  if (!(PLAYBOOK_ROLES as readonly string[]).includes(role)) {
    throw new ValidationError(`Unsupported playbook role: ${String(role)}`, 'INVALID_PLAYBOOK_ROLE')
  }
  return ONBOARDING_CHECKLISTS_BY_ROLE[role]
}

/** QA-PF-58: Build structured proficiency & support feedback payload (no vanity view counts). */
export function buildPlaybookFeedbackPayload(
  input: PlaybookFeedbackInput,
  catalog: readonly PlaybookSopVersion[] = DIGITAL_PLAYBOOK_SOPS,
): PlaybookFeedbackPayload {
  if (!(PLAYBOOK_ROLES as readonly string[]).includes(input.role)) {
    throw new ValidationError(`Unsupported playbook role: ${String(input.role)}`, 'INVALID_PLAYBOOK_ROLE')
  }
  if (!input.htxProfileId || input.htxProfileId.trim() === '') {
    throw new ValidationError('htxProfileId is required', 'INVALID_PLAYBOOK_FEEDBACK')
  }
  if (!Number.isFinite(input.completionSeconds) || input.completionSeconds < 0) {
    throw new ValidationError('completionSeconds must be a non-negative number', 'INVALID_PLAYBOOK_FEEDBACK')
  }
  if (!Number.isInteger(input.errorCount) || input.errorCount < 0) {
    throw new ValidationError('errorCount must be a non-negative integer', 'INVALID_PLAYBOOK_FEEDBACK')
  }

  const dataStatus = input.dataStatus ?? 'synthetic'
  if (!isDataProvenance(dataStatus)) {
    throw new ValidationError('Invalid dataStatus provenance', 'INVALID_PLAYBOOK_FEEDBACK')
  }

  const resolved = resolveSopForWorkflowStep(input.workflowStepCode, input.sopVersion, catalog)
  if (resolved.sopId !== input.sopId) {
    throw new PlaybookSopNotFoundError(
      input.workflowStepCode,
      input.sopVersion,
      `SOP '${input.sopId}' không khớp với bước '${input.workflowStepCode}' ở phiên bản '${input.sopVersion}'.`,
    )
  }

  const needsCoachFollowup = !input.completedWithoutSupport || input.errorCount > 0
  const trimmedNote = input.noteVi?.trim()

  return {
    sopId: resolved.sopId,
    sopVersion: resolved.version,
    role: input.role,
    workflowStepCode: input.workflowStepCode,
    htxProfileId: input.htxProfileId.trim(),
    completionSeconds: input.completionSeconds,
    errorCount: input.errorCount,
    completedWithoutSupport: input.completedWithoutSupport,
    needsCoachFollowup,
    proficiencyStatus: needsCoachFollowup ? 'coach_assisted' : 'independent',
    noteVi: trimmedNote && trimmedNote.length > 0 ? trimmedNote : null,
    dataStatus,
  }
}
