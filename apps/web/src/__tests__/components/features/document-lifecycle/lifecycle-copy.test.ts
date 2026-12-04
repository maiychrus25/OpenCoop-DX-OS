// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { LifecycleError } from '@/components/features/document-lifecycle/lifecycle-api'
import { documentStateText, errorMessage, LEVEL_LABEL, PHASE_LABEL, PHASE_STEPS, SELF_APPROVAL } from '@/components/features/document-lifecycle/lifecycle-copy'

test.each([
  ['SELF_APPROVAL_FORBIDDEN', 'Cần một quản lý khác'],
  ['SECRET_NOT_PUBLISHABLE', 'Tối mật không được công bố'],
  ['VERSION_BYTES_CHANGED', 'không còn khớp'],
  ['STALE_EXPECTED_VERSION', 'Tải lại danh sách'],
  ['IDEMPOTENCY_KEY_REUSED', 'trùng với một yêu cầu khác'],
  ['VERSION_NOT_APPROVED', 'đã được duyệt'],
  ['NOT_SUBMITTED', 'Bản này không còn chờ duyệt.'],
  ['UPLOAD_NOT_COMPLETED', 'hoàn tất tải lên'],
  ['ALREADY_COMPLETED', 'đã hoàn tất tải lên rồi'],
  ['UPLOAD_MISSING', 'Tệp chưa lên kho. Hãy tải bản mới.'],
  ['SCAN_NOT_CLEAN', 'quét sạch'],
  ['OBJECT_CHANGED', 'đã đổi'],
  ['REASON_REQUIRED', 'Cần nêu lý do'],
  ['DOCUMENT_ARCHIVED', 'lưu trữ'],
  ['NOTHING_TO_WITHDRAW', 'không có gì để rút'],
  ['SPACE_CLOSED', 'Không gian đã đóng'],
  ['ZONE_MISMATCH', 'cùng ngăn'],
  ['ONLY_PROJECTS_CLOSE', 'dự án'],
  ['DECISION_MISSING', 'quyết định'],
  ['DUE_DATE_REQUIRED', 'hạn'],
  ['SPACE_EXISTS', 'cùng tên'],
  ['ALREADY_ADOPTED', 'đã được nhận nuôi'],
  ['ADOPT_NOT_ALLOWED', 'Projects, Areas, Resources hoặc Archives'],
  ['FILE_TOO_LARGE', 'giới hạn'],
  ['PHASE_STEP_NOT_ALLOWED', 'từng bước'],
  ['UNLABELLED_WOULD_ENTER', 'Công khai hoặc Nội bộ'],
  ['REQUEST_NOT_PENDING', 'không còn chờ duyệt'],
  ['VALIDATION_ERROR', 'chưa hợp lệ'],
  ['NO_HTX', 'chưa gắn với HTX'],
  ['CORE_UNAVAILABLE', 'chưa phục vụ được'],
  ['INTERNAL_ERROR', 'gặp lỗi'],
  ['DATABASE_ERROR', 'Cơ sở dữ liệu'],
  ['CONFLICT', 'vừa đổi'],
])('the refusal %s has its own Vietnamese text', (code, fragment) => {
  expect(errorMessage(new LifecycleError(409, code, 'server text'))).toContain(fragment)
})

test('UPLOAD_WINDOW_OPEN says when publishing becomes possible', () => {
  const text = errorMessage(new LifecycleError(409, 'UPLOAD_WINDOW_OPEN', '', { opens_at: '2026-12-04T03:00:00.000Z' }))
  expect(text).toContain('chưa thể công bố')
  expect(text).toContain(new Date('2026-12-04T03:00:00.000Z').toLocaleString('vi-VN'))
})

test('the self-approval refusal names the act of the screen where it is shown', () => {
  const refusal = new LifecycleError(403, 'SELF_APPROVAL_FORBIDDEN', 'server text')
  expect(errorMessage(refusal, SELF_APPROVAL.review)).toBe(SELF_APPROVAL.review)
  expect(errorMessage(refusal, SELF_APPROVAL.level)).toContain('hạ mức')
  expect(errorMessage(refusal, SELF_APPROVAL.phase)).toContain('yêu cầu đổi giai đoạn')
})

test('an unknown code falls back to the status, in the screen\'s own Vietnamese, never the server English', () => {
  expect(errorMessage(new LifecycleError(401, 'X', ''))).toContain('đăng nhập lại')
  expect(errorMessage(new LifecycleError(403, 'X', ''))).toContain('không có quyền')
  // The 404 text is the screen's own; the server's message is not shown.
  expect(errorMessage(new LifecycleError(404, 'NOT_FOUND', 'Document not found'))).toBe('Không tìm thấy tài liệu, hoặc anh/chị không có quyền xem.')
  expect(errorMessage(new LifecycleError(500, 'INTERNAL_ERROR', ''))).toBe('Hệ thống gặp lỗi. Thử lại sau.')
  expect(errorMessage(new LifecycleError(418, 'HTTP_418', ''))).toBe('Không thực hiện được thao tác. Vui lòng thử lại.')
})

test('no answer at all (status 0) reads as a connection error; a programming error does not', () => {
  expect(errorMessage(new LifecycleError(0, 'NETWORK', ''))).toBe('Lỗi kết nối. Vui lòng thử lại.')
  expect(errorMessage(new TypeError('x'))).toBe('Không thực hiện được thao tác. Vui lòng thử lại.')
})

test('state text: a document without a published version is never shown as published', () => {
  expect(documentStateText({ state: 'ACTIVE', current_version: null })).toBe('Chưa công bố')
  expect(documentStateText({ state: 'ACTIVE', current_version: { id: 'v1', version_no: 1, file_name: 'a', effective_from: null } })).toBe('Đang dùng')
  expect(documentStateText({ state: 'WITHDRAWN', current_version: null })).toBe('Đã rút khỏi công bố')
  expect(documentStateText({ state: 'ARCHIVED', current_version: null })).toBe('Đã lưu trữ')
})

test('levels and phase steps: phases say what the document says, with no experimental claim', () => {
  expect(LEVEL_LABEL.CONFIDENTIAL).toBe('Mật')
  // Changed expectation (review round 1): the phase text now follows docs/rules-and-limits.md of the other lane, not "experimental".
  expect(PHASE_LABEL.A).toContain('đọc tệp phẳng như trước')
  expect(PHASE_LABEL.A).toContain('chỉ tệp đã gắn nhãn Công khai hoặc Nội bộ')
  expect(PHASE_LABEL.B).toContain('chỉ đọc các phiên bản đang công bố')
  expect(PHASE_LABEL.B).toContain('không bao giờ đọc tệp phẳng')
  expect(PHASE_LABEL.C).toContain('chỉ đọc danh mục')
  for (const text of Object.values(PHASE_LABEL)) expect(text).not.toContain('thử nghiệm')
  expect(PHASE_STEPS).toEqual({ A: ['B'], B: ['A', 'C'], C: ['B'] })
})
