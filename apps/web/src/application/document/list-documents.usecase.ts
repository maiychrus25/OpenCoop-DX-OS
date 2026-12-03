// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { DocumentStoragePort } from '@/domain/document/ports/document-storage.port'
import { hasStoreSegment } from '@/domain/document/document-lifecycle'
import { isDocLifecycleEnabled } from '@/lib/flags/doc-lifecycle'

export interface ListDocumentsCommand {
  pathPrefix: string
}

export class ListDocumentsUseCase {
  constructor(private readonly storagePort: DocumentStoragePort) {}

  async execute(command: ListDocumentsCommand) {
    let prefix = command.pathPrefix || 'para/'
    
    // Ensure prefix starts with para/ to prevent exposing private objects
    if (!prefix.startsWith('para/')) {
      throw new Error('Invalid path prefix. Access denied to non-PARA directories.')
    }

    // Ensure prefix ends with / if it's not empty and doesn't already
    if (prefix && !prefix.endsWith('/')) {
      prefix = `${prefix}/`
    }
    
    let documents = await this.storagePort.listDocuments(prefix)
    // The `_store/` folder of managed documents is never listed, with the switch on or off (turning it off is the rollback); with it on,
    // any other entry that has a `_store` segment goes too (design 4.3a).
    documents = documents.filter(({ key }) => !/^para\/[^/]+\/_store\/?$/.test(key))
    if (isDocLifecycleEnabled()) documents = documents.filter(({ key }) => !hasStoreSegment(key))
    
    // Sort directories first, then by uploadDate descending
    documents.sort((a, b) => {
      if (a.isDir && !b.isDir) return -1
      if (!a.isDir && b.isDir) return 1
      return b.uploadDate.getTime() - a.uploadDate.getTime()
    })
    
    return {
      documents,
      count: documents.length
    }
  }
}
