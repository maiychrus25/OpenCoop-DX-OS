// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { LifecycleError, type CatalogDocument, type DocumentLevel, type DocumentState, type DocumentZone, type RagPhase, type ReviewState } from './lifecycle-api'

export const LEVEL_LABEL: Record<DocumentLevel, string> = { PUBLIC: 'Công khai', INTERNAL: 'Nội bộ', CONFIDENTIAL: 'Mật', SECRET: 'Tối mật' }

export const ZONE_LABEL: Record<DocumentZone | 'ARCHIVES', string> = { PROJECTS: 'Projects', AREAS: 'Areas', RESOURCES: 'Resources', ARCHIVES: 'Lưu trữ' }

/** The store refused the file (a 4xx answer to the signed POST): usually too large or a type that is not allowed. */
export const STORE_REFUSED = 'Kho tài liệu đã từ chối tệp, thường vì tệp quá lớn hoặc thuộc loại không được phép.'

export const REVIEW_LABEL: Record<ReviewState, string> = { DRAFT: 'Bản nháp', SUBMITTED: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Bị từ chối' }

const STATE_LABEL: Record<DocumentState, string> = { ACTIVE: 'Đang dùng', WITHDRAWN: 'Đã rút khỏi công bố', ARCHIVED: 'Đã lưu trữ' }

/** ACTIVE with no published version reads as "not published yet"; a document is never shown as published without a version. */
export function documentStateText(document: Pick<CatalogDocument, 'state' | 'current_version'>): string {
  if (document.state === 'ACTIVE' && !document.current_version) return 'Chưa công bố'
  return STATE_LABEL[document.state]
}

/**
 * What each phase reads, as docs/rules-and-limits.md and docs/api-contract.md state it (branch fix/w4-wp07-phase-b-catalogue-only-and-seed).
 * Nothing is added to that wording.
 */
export const PHASE_LABEL: Record<RagPhase, string> = {
  A: 'Giai đoạn A: trợ lý đọc tệp phẳng như trước, nhưng chỉ tệp đã gắn nhãn Công khai hoặc Nội bộ.',
  B: 'Giai đoạn B: trợ lý chỉ đọc các phiên bản đang công bố trong danh mục, không bao giờ đọc tệp phẳng.',
  C: 'Giai đoạn C: trợ lý chỉ đọc danh mục, không bao giờ đọc tệp phẳng.',
}

/** The steps one phase change may take (the API accepts only these). */
export const PHASE_STEPS: Record<RagPhase, RagPhase[]> = { A: ['B'], B: ['A', 'C'], C: ['B'] }

/** What the counts of a difference measure, in the document's words (api-contract: `difference`). */
export const DIFFERENCE_NOTE =
  'Tài liệu quản lý vào hoặc ra khỏi phạm vi đọc theo mã và mức. Trợ lý chưa đọc PDF của tài liệu quản lý, chỉ đọc .md và .txt. Tệp phẳng là số tệp giai đoạn A đọc, có nhãn Công khai hoặc Nội bộ; đây là cận trên: thư mục .ai-ignore không được xét, giai đoạn A chỉ đọc .pdf, .md, .txt tới độ sâu 4 và tối đa 30 tệp.'

/** The rule the request button must show: the approval is by another manager, and one manager keeps the phase at A. */
export const ONE_MANAGER_NOTE = 'Yêu cầu phải được một quản lý khác duyệt. HTX chỉ có một quản lý thì ở lại giai đoạn A, nên không có yêu cầu nào được duyệt.'

const MESSAGES: Record<string, string> = {
  SELF_APPROVAL_FORBIDDEN: 'Người soạn không được tự duyệt hoặc tự công bố. Cần một quản lý khác thực hiện.',
  UPLOAD_WINDOW_OPEN: 'Chính sách tải lên của phiên bản này còn hiệu lực, chưa thể công bố.',
  SECRET_NOT_PUBLISHABLE: 'Tài liệu Tối mật không được công bố.',
  VERSION_BYTES_CHANGED: 'Tệp trong kho không còn khớp với bản đã ghi, nên không đọc được. Báo quản lý để kiểm tra.',
  STALE_EXPECTED_VERSION: 'Bản đang công bố đã đổi. Tải lại danh sách rồi thử lại.',
  IDEMPOTENCY_KEY_REUSED: 'Yêu cầu bị trùng với một yêu cầu khác. Tải lại danh sách rồi thử lại.',
  VERSION_NOT_APPROVED: 'Chỉ phiên bản đã được duyệt mới được công bố.',
  NOT_SUBMITTED: 'Bản này không còn chờ duyệt.',
  NOT_DRAFT: 'Phiên bản này không còn là bản nháp.',
  UPLOAD_NOT_COMPLETED: 'Hãy hoàn tất tải lên trước khi gửi duyệt.',
  ALREADY_COMPLETED: 'Bản này đã hoàn tất tải lên rồi.',
  UPLOAD_MISSING: 'Tệp chưa lên kho. Hãy tải bản mới.',
  UPLOAD_FAILED: 'Tải tệp lên kho thất bại. Hãy thử lại.',
  SCAN_NOT_CLEAN: 'Tệp chưa được quét sạch. Thử lại sau ít phút.',
  OBJECT_CHANGED: 'Tệp trong kho đã đổi so với bản đã duyệt. Hãy soạn lại bản này.',
  HASH_MISMATCH: 'Mã băm của tệp không khớp với bản đã duyệt.',
  REASON_REQUIRED: 'Cần nêu lý do.',
  DOCUMENT_ARCHIVED: 'Tài liệu đã lưu trữ, chỉ để đọc.',
  NOTHING_TO_WITHDRAW: 'Tài liệu này chưa có bản nào đang công bố, nên không có gì để rút.',
  SPACE_CLOSED: 'Không gian đã đóng; không thêm tài liệu hay bản mới vào đây.',
  ZONE_MISMATCH: 'Tài liệu phải cùng ngăn với không gian.',
  ONLY_PROJECTS_CLOSE: 'Chỉ không gian dự án mới được đóng.',
  DECISION_MISSING: 'Mỗi tài liệu đang mở cần một quyết định trước khi đóng không gian.',
  DUE_DATE_REQUIRED: 'Một dự án cần có hạn.',
  SPACE_EXISTS: 'Đã có không gian cùng tên. Hãy đặt tên khác.',
  DOCUMENT_NOT_WRITABLE: 'Tài liệu này không nhận phiên bản mới.',
  DOCUMENT_TYPE_NOT_ALLOWED: 'Loại tệp này không được tải lên kho tài liệu.',
  ALREADY_ADOPTED: 'Tệp này đã được nhận nuôi thành tài liệu quản lý.',
  ADOPT_NOT_ALLOWED: 'Chỉ nhận nuôi được tệp tài liệu gốc trong Projects, Areas, Resources hoặc Archives.',
  FILE_TOO_LARGE: 'Tệp lớn hơn giới hạn của kho tài liệu.',
  COPY_MISSING: 'Không sao chép được tệp, hãy thử lại.',
  PHASE_STEP_NOT_ALLOWED: 'Phạm vi đọc của trợ lý đổi từng bước: A sang B, B sang A hoặc C, C sang B.',
  UNLABELLED_WOULD_ENTER: 'Một tài liệu sắp vào phạm vi đọc không còn là Công khai hoặc Nội bộ. Hãy xem lại rồi yêu cầu lại.',
  REQUEST_NOT_PENDING: 'Yêu cầu này không còn chờ duyệt.',
  VALIDATION_ERROR: 'Thông tin chưa hợp lệ. Kiểm tra lại rồi thử lại.',
  NO_HTX: 'Tài khoản chưa gắn với HTX nào.',
  CORE_UNAVAILABLE: 'Hệ thống tạm thời chưa phục vụ được. Thử lại sau.',
  INTERNAL_ERROR: 'Hệ thống gặp lỗi. Thử lại sau.',
  DATABASE_ERROR: 'Cơ sở dữ liệu tạm thời chưa phục vụ được. Thử lại sau.',
  CONFLICT: 'Dữ liệu vừa đổi. Tải lại danh sách rồi thử lại.',
  FORBIDDEN: 'Anh/chị không có quyền thực hiện thao tác này.',
  UNAUTHORIZED: 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.',
}

const NOT_FOUND = 'Không tìm thấy tài liệu, hoặc anh/chị không có quyền xem.'
const FALLBACK = 'Không thực hiện được thao tác. Vui lòng thử lại.'
const NETWORK = 'Lỗi kết nối. Vui lòng thử lại.'

/**
 * The Vietnamese text for a failed call. `selfApproval` is the act the screen was about (review, publish, lowering a level, approving an
 * assistant request), so the refusal names it. A code the screen does not name falls back to the status, never to a guess.
 */
export function errorMessage(error: unknown, selfApproval?: string): string {
  if (!(error instanceof LifecycleError)) return FALLBACK
  if (error.status === 0) return NETWORK
  if (error.code === 'SELF_APPROVAL_FORBIDDEN' && selfApproval) return selfApproval
  if (error.code === 'UPLOAD_WINDOW_OPEN' && typeof error.details.opens_at === 'string') {
    return `${MESSAGES.UPLOAD_WINDOW_OPEN} Có thể công bố từ ${new Date(error.details.opens_at).toLocaleString('vi-VN')}.`
  }
  if (MESSAGES[error.code]) return MESSAGES[error.code]
  if (error.status === 401) return MESSAGES.UNAUTHORIZED
  if (error.status === 403) return MESSAGES.FORBIDDEN
  if (error.status === 404) return NOT_FOUND
  return FALLBACK
}

/** The refusal texts that name the act: each place says the right step for the person who is refused. */
export const SELF_APPROVAL = {
  review: 'Người soạn không được tự duyệt bản của mình. Cần một quản lý khác duyệt.',
  publish: 'Người soạn không được tự công bố bản của mình. Cần một quản lý khác công bố.',
  level: 'Người đã soạn một phiên bản của tài liệu này không được tự hạ mức. Cần một quản lý khác hạ mức.',
  phase: 'Người yêu cầu không được tự duyệt yêu cầu đổi giai đoạn. Cần một quản lý khác duyệt.',
}

/** A version the level change may not lower for its author; the server refuses it the same way. */
export const AUTHOR_LEVEL_NOTE = 'Anh/chị đã soạn một phiên bản của tài liệu này, nên không tự hạ mức được. Mức chỉ có thể nâng.'

/** Raising a published document to SECRET is accepted, but its public version should be withdrawn first. */
export const SECRET_RAISE_NOTE = 'Tài liệu đang công bố sẽ thành Tối mật. Nên rút khỏi công bố trước.'
