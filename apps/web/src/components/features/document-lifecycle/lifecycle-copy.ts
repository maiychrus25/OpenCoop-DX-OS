// SPDX-FileCopyrightText: 2026 OpenTea Developers
// SPDX-License-Identifier: MIT

import { LifecycleError, type DocumentLevel, type DocumentState, type DocumentZone, type RagPhase, type ReviewState } from './lifecycle-api'

export const LEVEL_LABEL: Record<DocumentLevel, string> = { PUBLIC: 'Công khai', INTERNAL: 'Nội bộ', CONFIDENTIAL: 'Mật', SECRET: 'Tối mật' }

export const STATE_LABEL: Record<DocumentState, string> = { ACTIVE: 'Đang công bố', WITHDRAWN: 'Đã rút khỏi công bố', ARCHIVED: 'Đã lưu trữ' }

export const ZONE_LABEL: Record<DocumentZone, string> = { PROJECTS: 'Projects', AREAS: 'Areas', RESOURCES: 'Resources' }

export const REVIEW_LABEL: Record<ReviewState, string> = { DRAFT: 'Bản nháp', SUBMITTED: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Bị từ chối' }

/** Phases B and C are experimental (docs/rules-and-limits.md, the switch description says so too). */
export const PHASE_LABEL: Record<RagPhase, string> = {
  A: 'Giai đoạn A: trợ lý chỉ đọc tệp phẳng như trước',
  B: 'Giai đoạn B (thử nghiệm): đọc danh mục cộng tệp phẳng đã gắn nhãn',
  C: 'Giai đoạn C (thử nghiệm): chỉ đọc danh mục',
}

/** The steps one phase change may take (the API accepts only these). */
export const PHASE_STEPS: Record<RagPhase, RagPhase[]> = { A: ['B'], B: ['A', 'C'], C: ['B'] }

const MESSAGES: Record<string, string> = {
  SELF_APPROVAL_FORBIDDEN: 'Người soạn không được tự duyệt hoặc tự công bố. Cần một quản lý khác thực hiện.',
  UPLOAD_WINDOW_OPEN: 'Chính sách tải lên của phiên bản này còn hiệu lực, chưa thể công bố.',
  SECRET_NOT_PUBLISHABLE: 'Tài liệu Tối mật không được công bố.',
  VERSION_BYTES_CHANGED: 'Tệp trong kho không còn khớp với bản đã ghi, nên không đọc được. Báo quản lý để kiểm tra.',
  STALE_EXPECTED_VERSION: 'Bản đang công bố đã đổi. Tải lại danh sách rồi thử lại.',
  IDEMPOTENCY_KEY_REUSED: 'Yêu cầu bị trùng với một yêu cầu khác. Tải lại danh sách rồi thử lại.',
  VERSION_NOT_APPROVED: 'Chỉ phiên bản đã được duyệt mới được công bố.',
  NOT_SUBMITTED: 'Phiên bản này chưa được gửi duyệt.',
  NOT_DRAFT: 'Phiên bản này không còn là bản nháp.',
  UPLOAD_NOT_COMPLETED: 'Hãy hoàn tất tải lên trước khi gửi duyệt.',
  UPLOAD_MISSING: 'Chưa thấy tệp trong kho. Hãy tải tệp lên trước.',
  UPLOAD_FAILED: 'Tải tệp lên kho thất bại. Hãy thử lại.',
  SCAN_NOT_CLEAN: 'Tệp chưa được quét sạch. Thử lại sau ít phút.',
  OBJECT_CHANGED: 'Tệp trong kho đã đổi so với bản đã duyệt. Hãy soạn lại bản này.',
  HASH_MISMATCH: 'Mã băm của tệp không khớp với bản đã duyệt.',
  REASON_REQUIRED: 'Cần nêu lý do.',
  DOCUMENT_ARCHIVED: 'Tài liệu đã lưu trữ, chỉ để đọc.',
  SPACE_CLOSED: 'Dự án đã đóng.',
  DOCUMENT_NOT_WRITABLE: 'Tài liệu này không nhận phiên bản mới.',
  DOCUMENT_TYPE_NOT_ALLOWED: 'Loại tệp này không được tải lên kho tài liệu.',
  ZONE_MISMATCH: 'Tài liệu phải cùng ngăn với dự án.',
  ALREADY_ADOPTED: 'Tệp này đã được nhận nuôi thành tài liệu quản lý.',
  ADOPT_NOT_ALLOWED: 'Chỉ nhận nuôi được tệp tài liệu gốc trong Projects, Areas, Resources hoặc Archives.',
  FILE_TOO_LARGE: 'Tệp lớn hơn giới hạn của kho tài liệu.',
  COPY_MISSING: 'Không sao chép được tệp, hãy thử lại.',
  PHASE_STEP_NOT_ALLOWED: 'Phạm vi đọc của trợ lý đổi từng bước: A sang B, B sang A hoặc C, C sang B.',
  UNLABELLED_WOULD_ENTER: 'Một tài liệu sắp vào phạm vi đọc không còn là Công khai hoặc Nội bộ. Hãy xem lại rồi yêu cầu lại.',
  REQUEST_NOT_PENDING: 'Yêu cầu này không còn chờ duyệt.',
  FORBIDDEN: 'Anh/chị không có quyền thực hiện thao tác này.',
  UNAUTHORIZED: 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.',
}

const FALLBACK = 'Không thực hiện được thao tác. Vui lòng thử lại.'
const NETWORK = 'Lỗi kết nối. Vui lòng thử lại.'

/** The Vietnamese text for a failed call. A code the screen does not name falls back to the status, never to a guess. */
export function errorMessage(error: unknown): string {
  if (!(error instanceof LifecycleError)) return NETWORK
  if (error.code === 'UPLOAD_WINDOW_OPEN' && typeof error.details.opens_at === 'string') {
    return `${MESSAGES.UPLOAD_WINDOW_OPEN} Có thể công bố từ ${new Date(error.details.opens_at).toLocaleString('vi-VN')}.`
  }
  if (MESSAGES[error.code]) return MESSAGES[error.code]
  if (error.status === 401) return MESSAGES.UNAUTHORIZED
  if (error.status === 403) return MESSAGES.FORBIDDEN
  if (error.status === 404) return error.message || 'Không tìm thấy tài liệu.'
  return FALLBACK
}
