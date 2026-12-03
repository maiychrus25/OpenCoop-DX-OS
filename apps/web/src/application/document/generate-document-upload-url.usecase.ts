// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { DocumentStoragePort } from '@/domain/document/ports/document-storage.port'
import { documentRoot, isInDocumentRoot } from '@/domain/document/document-namespace'

/** The size cap the upload policy enforces (shortcut: one cap for every type; the Tech Lead's proposal, tune per type if needed). */
export const DOCUMENT_MAX_BYTES = 50 * 1024 * 1024

export class DocumentAlreadyExistsError extends Error {
  constructor() {
    super('A document with this name already exists in the folder. Rename the file and upload it again.')
  }
}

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

    const path = `${prefix}${safeFileName}`
    if (!isInDocumentRoot(path, command.htxCode)) {
      throw new Error('Invalid path prefix. Must stay inside the HTX folder.')
    }
    
    // The display name is the last segment of the key, so a name in use is refused instead of overwritten.
    if (await this.storagePort.documentExists(path)) throw new DocumentAlreadyExistsError()

    // Expire in 15 mins (900s); the form must carry this content type and a file of at most DOCUMENT_MAX_BYTES
    const result = await this.storagePort.generateUploadPolicy(path, {
      contentType: command.contentType || 'application/octet-stream',
      maxBytes: DOCUMENT_MAX_BYTES,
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
