// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { DOCUMENT_LEVELS, documentLabelKey } from '@/domain/document/document-classification'
import { FOLDER_MARKER } from '@/domain/document/document-key'
import { assertInDocumentRoot, documentRoot, isSystemFolderKey } from '@/domain/document/document-namespace'
import { ForbiddenError, NotFoundError, ValidationError } from '@/domain/errors'
import { setDocumentLabel } from '@/infrastructure/db/document/PrismaDocumentLabelRepository'
import { MinioDocumentAdapter } from '@/infrastructure/storage/minio-document.adapter'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { isDocumentClassificationEnabled } from '@/lib/document-classification'

const labelInput = z.object({
  key: z.string().min(1).max(1024),
  classification: z.enum(DOCUMENT_LEVELS),
})

export const PUT = withErrorHandler(async (req: Request) => {
  const { htxCode, role, userId } = await requireTenant()
  if (role !== 'manager') throw new ForbiddenError('Chỉ quản lý HTX được phân loại tài liệu.')
  if (!isDocumentClassificationEnabled()) throw new NotFoundError('Tính năng này chưa mở.')

  const { key, classification } = labelInput.parse(await req.json().catch(() => null))
  assertInDocumentRoot(key, htxCode)
  if (!key.slice(documentRoot(htxCode).length).includes('/') || key.endsWith('/') ||
    key.endsWith(`/${FOLDER_MARKER}`) || key !== documentLabelKey(key)) {
    throw new ValidationError('Cần chọn một tệp tài liệu gốc.')
  }
  if (isSystemFolderKey(key, htxCode)) throw new ValidationError('Ảnh bệnh hại nằm trong thư mục hệ thống, không phân loại được.')
  if (!await new MinioDocumentAdapter().statDocument(key)) throw new NotFoundError('Không tìm thấy tài liệu')

  await setDocumentLabel(htxCode, key, classification, userId)
  return NextResponse.json({ data: { key, classification } })
})
