// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NotFoundError, ValidationError } from '@/domain/errors'
import type { CertificatePort } from '@/domain/certificate/ports/CertificatePort'
import { localDay } from '@/domain/shared/local-day'
import { hasStoreSegment } from '@/domain/document/document-lifecycle'
import { isDocLifecycleEnabled } from '@/lib/flags/doc-lifecycle'

// Object keys are flat, so an encoded or relative step is refused rather than resolved.
const UNSAFE = /[\\\0]|%2e|%2f|%5c/i

/** Old market reports, no longer written by any workflow. It holds no tenant data, so every HTX may read it and none may write. */
export const MARKET_REPORTS_ROOT = 'para/Archives/Market_Reports/'

function hasSafeSegments(key: string): boolean {
  if (UNSAFE.test(key)) return false
  // Document lifecycle on: the immutable store of managed documents is reached only through the lifecycle routes (design 4.3a).
  if (isDocLifecycleEnabled() && hasStoreSegment(key)) return false
  return !key.replace(/\/$/, '').split('/').some((segment) => segment === '' || segment === '.' || segment === '..')
}

/** The folder that holds every document of one HTX. */
export function documentRoot(htxCode: string): string {
  return `para/${htxCode}/`
}

/** True when a key or folder sits inside the document tree of the HTX. */
export function isInDocumentRoot(key: string, htxCode: string): boolean {
  return `${key.replace(/\/$/, '')}/`.startsWith(documentRoot(htxCode)) && !isStoreRoot(key, htxCode) && hasSafeSegments(key)
}

/**
 * The immutable store of the cooperative, `para/<htx>/_store/`: refused whatever the switch says, because turning DXOS_DOC_LIFECYCLE
 * off is the rollback and must not open it. Nothing else can sit there: an upload only accepts the four PARA folders. The wider check
 * (any segment named `_store`, any encoding) stays behind the switch in `hasSafeSegments`.
 */
function isStoreRoot(key: string, htxCode: string): boolean {
  const store = `${documentRoot(htxCode)}_store`
  return key === store || key.startsWith(`${store}/`)
}

/** A key outside the namespace answers 404, so keys of other HTXs are not revealed. */
export function assertInDocumentRoot(key: string, htxCode: string): void {
  if (!isInDocumentRoot(key, htxCode)) throw new NotFoundError('Document not found')
}

/** Read routes only: the document tree of the HTX, or the shared market reports. */
export function assertReadableDocument(key: string, htxCode: string): void {
  if (!isInDocumentRoot(key, htxCode) && !(key.startsWith(MARKET_REPORTS_ROOT) && hasSafeSegments(key))) {
    throw new NotFoundError('Document not found')
  }
}

// System folders hold files the app writes and signs itself (disease photos), through routes that never read a label.
const SYSTEM_FOLDERS = ['Archives/Disease_Photos/', 'Areas/Telegram/Disease/'] as const

/** True for a key inside a system folder of the HTX: it is not a document a manager classifies, so no label may be written on it. */
export function isSystemFolderKey(key: string, htxCode: string): boolean {
  return SYSTEM_FOLDERS.some((folder) => key.startsWith(`${documentRoot(htxCode)}${folder}`))
}

/** The folder that holds the journal photos of one HTX. */
export function journalPhotoRoot(htxCode: string): string {
  return `${documentRoot(htxCode)}Areas/Journal/`
}

/** GET /api/journal signs a stored key, so a key elsewhere in the HTX would expose that document. */
export function isJournalPhotoKey(key: string, htxCode: string): boolean {
  return key.startsWith(journalPhotoRoot(htxCode)) && !key.endsWith('/') && isInDocumentRoot(key, htxCode)
}

export function assertJournalPhotoKey(key: string | undefined, htxCode: string): void {
  if (key !== undefined && !isJournalPhotoKey(key, htxCode)) {
    throw new ValidationError('photo_minio_key must be a journal photo of your HTX')
  }
}

export function assertCertificateKeys(keys: string[] | undefined, htxCode: string): void {
  if (keys?.some((key) => !isInDocumentRoot(key, htxCode))) {
    throw new ValidationError('certificate_keys must belong to your HTX')
  }
}

/** A raw key attached to a lot must also be the file of a certificate of the HTX that is valid today; keys already stored are not re-checked. */
export async function assertAttachableCertificateKeys(
  keys: string[] | undefined,
  tenant: { htxCode: string; htxProfileId: string },
  certificates: Pick<CertificatePort, 'validForLot'>,
): Promise<void> {
  assertCertificateKeys(keys, tenant.htxCode)
  if (!keys?.length) return
  const found = await certificates.validForLot(tenant.htxProfileId, null, localDay(new Date()))
  const files = new Set('ok' in found ? found.ok.map((row) => row.file_key) : [])
  if (keys.some((key) => !files.has(key))) {
    throw new ValidationError('certificate_keys must be files of valid certificates of your HTX')
  }
}
