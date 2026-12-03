// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { formatVnDate } from '@/application/agent/actions/journal-labels'
import { ListDocumentsUseCase } from '@/application/document/list-documents.usecase'
import { documentRoot } from '@/domain/document/document-namespace'
import { MinioDocumentAdapter } from '@/infrastructure/storage/minio-document.adapter'
import { isDocLifecycleEnabled } from '@/lib/flags/doc-lifecycle'
import { signableDocumentKeys } from '@/lib/signable-documents'
import type { ChatTool } from '../types'
import { reply } from './common'

/**
 * Routes: `GET /api/documents` and `GET /api/documents/url`. Chat lists the cooperative's top folder by name and date;
 * a signed URL is never made here, so a file is opened in the app.
 */
export const documentsTool: ChatTool = {
  name: 'documents',
  titleVi: 'Tài liệu',
  roles: ['officer', 'manager'],
  routes: ['GET /api/documents', 'GET /api/documents/url'],
  args: [],
  async run(user) {
    const { documents } = await new ListDocumentsUseCase(new MinioDocumentAdapter()).execute({ pathPrefix: documentRoot(user.tenant.htxCode) })
    // Lifecycle on: folders come from the tree, but files come from the catalogue (effective versions, role-filtered, no SECRET for an officer), never from the flat listing.
    if (isDocLifecycleEnabled()) {
      const { lifecycleService } = await import('@/lib/api/document-lifecycle')
      const rows = await lifecycleService().catalog(user.tenant)
      const folders = documents.filter((item) => item.isDir).map((item) => `${item.name}/`)
      const files = rows.filter((row) => row.current_version).map((row) => `${row.title} · bản ${row.current_version!.version_no} · ${formatVnDate(row.current_version!.effective_from) ?? '—'}`)
      return reply('Tài liệu', [...folders, ...files].slice(0, 10))
    }
    // A file name can give away the content, so with classification on a SECRET file is left out for an officer (deny by default).
    const signable = await signableDocumentKeys(user.tenant.htxCode, documents.filter((item) => !item.isDir).map((item) => item.key), user.tenant.role === 'manager' ? 'manager' : 'member')
    return reply(
      'Tài liệu',
      documents.filter((item) => item.isDir || signable.has(item.key)).slice(0, 10).map((item) => (item.isDir ? `${item.name}/` : `${item.name} · ${formatVnDate(item.uploadDate) ?? '—'}`))
    )
  },
}
