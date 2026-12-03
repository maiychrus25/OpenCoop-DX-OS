// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isAllowedDocumentType } from '@/domain/document/document-types'
import { APP_FILE_TYPES } from '@/lib/api/app-files'

test.each([...APP_FILE_TYPES, 'text/plain', 'text/markdown', 'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/x-directory', 'application/octet-stream'])('%s is allowed', (type) => {
  expect(isAllowedDocumentType(type)).toBe(true)
})
test.each(['text/html', 'image/svg+xml', 'application/xml', 'text/xml', 'application/javascript', 'text/javascript', 'application/json', ''])('%s is refused', (type) => {
  expect(isAllowedDocumentType(type)).toBe(false)
})
