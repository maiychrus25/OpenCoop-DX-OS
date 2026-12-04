// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { canSignDocument, DOCUMENT_LEVELS, type DocumentAudience, type DocumentLevel } from '@/domain/document/document-classification'

describe('canSignDocument', () => {
  const allowed: Record<DocumentAudience, DocumentLevel[]> = {
    public: ['PUBLIC'],
    member: ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL'],
    manager: ['PUBLIC', 'INTERNAL', 'CONFIDENTIAL', 'SECRET'],
  }

  test.each(Object.keys(allowed) as DocumentAudience[])('%s gets exactly its levels and no other', (audience) => {
    expect(DOCUMENT_LEVELS.filter((level) => canSignDocument(level, audience))).toEqual(allowed[audience])
  })
})
