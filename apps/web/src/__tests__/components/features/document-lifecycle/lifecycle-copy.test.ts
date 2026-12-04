// SPDX-FileCopyrightText: 2026 OpenTea Developers
// SPDX-License-Identifier: MIT

import { LifecycleError } from '@/components/features/document-lifecycle/lifecycle-api'
import { errorMessage, LEVEL_LABEL, PHASE_LABEL, PHASE_STEPS } from '@/components/features/document-lifecycle/lifecycle-copy'

test.each([
  ['SELF_APPROVAL_FORBIDDEN', 'Cần một quản lý khác'],
  ['SECRET_NOT_PUBLISHABLE', 'Tối mật không được công bố'],
  ['VERSION_BYTES_CHANGED', 'không còn khớp'],
  ['STALE_EXPECTED_VERSION', 'Tải lại danh sách'],
  ['IDEMPOTENCY_KEY_REUSED', 'trùng với một yêu cầu khác'],
  ['VERSION_NOT_APPROVED', 'đã được duyệt'],
  ['UPLOAD_NOT_COMPLETED', 'hoàn tất tải lên'],
  ['UPLOAD_MISSING', 'Chưa thấy tệp'],
  ['SCAN_NOT_CLEAN', 'quét sạch'],
  ['OBJECT_CHANGED', 'đã đổi'],
  ['REASON_REQUIRED', 'Cần nêu lý do'],
  ['DOCUMENT_ARCHIVED', 'lưu trữ'],
  ['SPACE_CLOSED', 'Dự án đã đóng'],
  ['ALREADY_ADOPTED', 'đã được nhận nuôi'],
  ['ADOPT_NOT_ALLOWED', 'Projects, Areas, Resources hoặc Archives'],
  ['FILE_TOO_LARGE', 'giới hạn'],
  ['PHASE_STEP_NOT_ALLOWED', 'từng bước'],
  ['UNLABELLED_WOULD_ENTER', 'Công khai hoặc Nội bộ'],
  ['REQUEST_NOT_PENDING', 'không còn chờ duyệt'],
])('the refusal %s has its own Vietnamese text', (code, fragment) => {
  expect(errorMessage(new LifecycleError(409, code, 'server text'))).toContain(fragment)
})

test('UPLOAD_WINDOW_OPEN says when publishing becomes possible', () => {
  const text = errorMessage(new LifecycleError(409, 'UPLOAD_WINDOW_OPEN', '', { opens_at: '2026-12-04T03:00:00.000Z' }))
  expect(text).toContain('chưa thể công bố')
  expect(text).toContain(new Date('2026-12-04T03:00:00.000Z').toLocaleString('vi-VN'))
})

test('an unknown code falls back to the status, never to a guessed meaning', () => {
  expect(errorMessage(new LifecycleError(401, 'X', ''))).toContain('đăng nhập lại')
  expect(errorMessage(new LifecycleError(403, 'X', ''))).toContain('không có quyền')
  expect(errorMessage(new LifecycleError(404, 'NOT_FOUND', 'Không tìm thấy tài liệu'))).toBe('Không tìm thấy tài liệu')
  expect(errorMessage(new LifecycleError(500, 'INTERNAL_ERROR', ''))).toBe('Không thực hiện được thao tác. Vui lòng thử lại.')
})

test('a call that never reached the server reads as a connection error', () => {
  expect(errorMessage(new TypeError('Failed to fetch'))).toBe('Lỗi kết nối. Vui lòng thử lại.')
})

test('levels, phases and steps: B and C are marked experimental, and the steps are one at a time', () => {
  expect(LEVEL_LABEL.CONFIDENTIAL).toBe('Mật')
  expect(PHASE_LABEL.B).toContain('thử nghiệm')
  expect(PHASE_LABEL.C).toContain('thử nghiệm')
  expect(PHASE_LABEL.A).not.toContain('thử nghiệm')
  expect(PHASE_STEPS).toEqual({ A: ['B'], B: ['A', 'C'], C: ['B'] })
})
