// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { randomUUID } from 'crypto'
import { DocumentStoragePort } from '@/domain/document/ports/document-storage.port'
import { documentRoot, isInDocumentRoot } from '@/domain/document/document-namespace'
import { FOLDER_MARKER, FOLDER_MARKER_TYPE } from '@/domain/document/document-key'
import { isAllowedDocumentType } from '@/domain/document/document-types'
import { ConflictError, ValidationError } from '@/domain/errors'

/** The size cap the upload policy enforces: the same 50 MB the scanner reads (DXOS_MAX_SCAN_BYTES, ClamAV StreamMaxLength), above which a file is quarantined anyway. */
export const DOCUMENT_MAX_BYTES = 50 * 1024 * 1024

/** 255 bytes of a key segment minus the 37 characters of `<uuid>-`. */
export const MAX_DOCUMENT_NAME_LENGTH = 218

export interface GenerateDocumentUploadUrlCommand {
  fileName: string
  contentType?: string
  pathPrefix: string // e.g., 'para/TC/Projects/'
  htxCode: string
}

export class GenerateDocumentUploadUrlUseCase {
  constructor(private readonly storagePort: DocumentStoragePort) {}

  async execute(command: GenerateDocumentUploadUrlCommand) {
    if (!command.fileName || !command.pathPrefix) {
      throw new Error('fileName and pathPrefix are required')
    }

    // Sanitize path to prevent directory traversal
    const safeFileName = command.fileName.replace(/[^a-zA-Z0-9.\-_]/g, '_')
    // Ensure pathPrefix ends with /
    const prefix = command.pathPrefix.endsWith('/') ? command.pathPrefix : `${command.pathPrefix}/`
    
    // Valid prefixes according to PARA
    const root = documentRoot(command.htxCode)
    const validPrefixes = [`${root}Projects/`, `${root}Areas/`, `${root}Resources/`, `${root}Archives/`]
    if (!validPrefixes.some(vp => prefix.startsWith(vp))) {
      throw new Error('Invalid path prefix. Must be one of the P.A.R.A categories.')
    }

    const contentType = command.contentType || 'application/octet-stream'
    if (!isAllowedDocumentType(contentType)) {
      throw new ValidationError('This file type cannot be uploaded to the document store.', 'DOCUMENT_TYPE_NOT_ALLOWED')
    }

    // A last segment of <uuid>-name must fit the 255 bytes of a key segment; the name is ASCII after sanitising, so its length is its size.
    if (safeFileName.length > MAX_DOCUMENT_NAME_LENGTH) {
      throw new ValidationError(`The file name is longer than ${MAX_DOCUMENT_NAME_LENGTH} characters.`, 'DOCUMENT_NAME_TOO_LONG')
    }

    // The folder marker keeps its exact key (an empty object, creating a folder twice is harmless); a document gets <uuid>-name, so no upload can replace another.
    // Only the directory type may carry the marker name: any other file named .folder would replace the marker and be hidden from the listing.
    const isMarker = safeFileName === FOLDER_MARKER && contentType === FOLDER_MARKER_TYPE
    if (contentType === FOLDER_MARKER_TYPE && safeFileName !== FOLDER_MARKER) {
      throw new ValidationError('This file type cannot be uploaded to the document store.', 'DOCUMENT_TYPE_NOT_ALLOWED')
    }
    if (safeFileName === FOLDER_MARKER && !isMarker) {
      throw new ValidationError('This file name is reserved for folders.', 'DOCUMENT_NAME_RESERVED')
    }
    // The check runs on the plain name, so a name such as '..' is refused even though <uuid>-.. would be a harmless segment.
    if (!isInDocumentRoot(`${prefix}${safeFileName}`, command.htxCode)) {
      throw new Error('Invalid path prefix. Must stay inside the HTX folder.')
    }
    const path = isMarker ? `${prefix}${safeFileName}` : `${prefix}${randomUUID()}-${safeFileName}`
    
    // The folder listing shows display names (without the uuid), so a name in use is refused here.
    if (!isMarker && (await this.storagePort.listDocuments(prefix)).some(d => !d.isDir && d.name === safeFileName)) {
      throw new ConflictError('DOCUMENT_EXISTS', 'A document with this name already exists in the folder. Rename the file and upload it again.')
    }

    // Expire in 15 mins (900s); the form must carry this content type and a file of at most DOCUMENT_MAX_BYTES
    const result = await this.storagePort.generateUploadPolicy(path, {
      contentType,
      maxBytes: isMarker ? 0 : DOCUMENT_MAX_BYTES,
      expiresIn: 900,
    })

    return {
      uploadUrl: result.url,
      fields: result.fields,
      key: result.key,
      expiresIn: 900,
    }
  }
}
