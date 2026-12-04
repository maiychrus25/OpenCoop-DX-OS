// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { DocumentObjectStore, ScanStatus } from '@/domain/document/ports/document-object-store.port'
import { MinioAppFileStore } from '@/infrastructure/apps/MinioAppFileStore'
import { MinioDocumentAdapter } from '@/infrastructure/storage/minio-document.adapter'

/** The lifecycle's view of the document bucket; the scan verdict is the one the mini-app files use (clean only for the etag the object has now). */
export class MinioDocumentObjectStore implements DocumentObjectStore {
  constructor(private readonly documents = new MinioDocumentAdapter(), private readonly scans = new MinioAppFileStore(documents)) {}

  stat(key: string) {
    return this.documents.statDocument(key).then((stat) => (stat ? { etag: stat.etag, size: stat.size, contentType: stat.contentType } : null))
  }
  download(key: string) { return this.documents.downloadDocument(key) }
  copy(fromKey: string, toKey: string) { return this.documents.copyDocument(fromKey, toKey) }
  uploadPolicy(key: string, options: { contentType: string; maxBytes: number; expiresIn: number }) { return this.documents.generateUploadPolicy(key, options) }
  downloadUrl(key: string, expiresIn: number) { return this.documents.generateDownloadUrl(key, true, expiresIn) }
  async scanStatus(key: string): Promise<ScanStatus> {
    const status = await this.scans.scanStatus(key)
    return status === 'clean' ? 'clean' : status === 'quarantined' ? 'quarantined' : 'pending'
  }
}
