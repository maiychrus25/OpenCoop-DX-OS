// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { DocumentLifecycleService } from '@/application/document/document-lifecycle.service'
import { NotFoundError, ValidationError } from '@/domain/errors'
import { PrismaDocumentLifecycleRepository } from '@/infrastructure/db/document/PrismaDocumentLifecycleRepository'
import { loadDocumentLabels } from '@/infrastructure/db/document/PrismaDocumentLabelRepository'
import { MinioDocumentObjectStore } from '@/infrastructure/storage/minio-document-object-store'
import { isDocLifecycleEnabled } from '@/lib/flags/doc-lifecycle'

/** The lifecycle routes do not exist while the switch is off. Called after the sign-in check, so an anonymous request is still a 401. */
export function assertLifecycleOn(): void {
  if (!isDocLifecycleEnabled()) throw new NotFoundError('Tính năng này chưa mở.')
}

export function lifecycleService(): DocumentLifecycleService {
  return new DocumentLifecycleService(new PrismaDocumentLifecycleRepository(), new MinioDocumentObjectStore(), loadDocumentLabels)
}

/** `Idempotency-Key` of a publish or a withdrawal: printable, 8 to 200 characters. */
export function idempotencyKeyOf(request: Request): string {
  const key = request.headers.get('idempotency-key')?.trim() ?? ''
  if (!/^[\x21-\x7e]{8,200}$/.test(key)) throw new ValidationError('Cần tiêu đề Idempotency-Key (8 đến 200 ký tự).', 'IDEMPOTENCY_KEY_REQUIRED')
  return key
}
