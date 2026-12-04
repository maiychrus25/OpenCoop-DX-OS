// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { PhotoStore } from '@/application/telegram/chat/types'
import { heldHtxCodes } from '@/infrastructure/db/governance/held-cooperatives'
import { isDataLifecycleEnabled } from '@/lib/flags/data-lifecycle'
import { logger } from '@/lib/logger'
import { MinioDocumentAdapter } from './minio-document.adapter'

/** The cooperative of a photo key: every key sits under `para/<htx_code>/`. */
const COOPERATIVE_OF_KEY = /^para\/([^/]+)\//

/** Chat photos kept in the private bucket under the keys the flow steps choose (journal and disease photo keys). */
export class TelegramPhotoStore implements PhotoStore {
  constructor(
    private readonly storage: MinioDocumentAdapter = new MinioDocumentAdapter(),
    private readonly heldCodes: typeof heldHtxCodes = heldHtxCodes,
  ) {}

  put(key: string, bytes: Buffer, mimeType: 'image/jpeg' | 'image/png'): Promise<void> {
    return this.storage.uploadDocument(key, bytes, mimeType)
  }

  get(key: string): Promise<Buffer> {
    return this.storage.downloadDocument(key)
  }

  /**
   * Data lifecycle on: the object stays while its cooperative is under a whole-cooperative legal hold, and also when the cooperative cannot
   * be read from the key or the hold cannot be read (fail closed). Each case is logged and is not an error: a flow that drops an orphan
   * photo must not fail because of it.
   */
  async delete(key: string): Promise<void> {
    if (isDataLifecycleEnabled()) {
      const htxCode = COOPERATIVE_OF_KEY.exec(key)?.[1]
      if (!htxCode) {
        logger.info('Photo kept: its owner cooperative cannot be resolved from the key while the data lifecycle switch is on', { key })
        return
      }
      try {
        if ((await this.heldCodes(undefined, [htxCode])).has(htxCode)) {
          logger.info('Photo kept: its cooperative is under a legal hold', { key, htxCode })
          return
        }
      } catch (err) {
        logger.error('Photo kept: the legal hold lookup failed', { key, err })
        return
      }
    }
    return this.storage.deleteDocument(key)
  }
}
