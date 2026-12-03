// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireTenant } from '@/lib/api/tenant'
import { withErrorHandler } from '@/lib/api/withErrorHandler'
import { documentLabelKey } from '@/domain/document/document-classification'
import { assertReadableDocument, isInDocumentRoot } from '@/domain/document/document-namespace'
import { ListDocumentsUseCase } from '@/application/document/list-documents.usecase'
import { MinioDocumentAdapter } from '@/infrastructure/storage/minio-document.adapter'
import { loadDocumentLabels } from '@/infrastructure/db/document/PrismaDocumentLabelRepository'
import { isDocumentClassificationEnabled } from '@/lib/document-classification'
import { signableDocumentKeys } from '@/lib/signable-documents'

export const dynamic = 'force-dynamic';

async function listDocuments(req: Request) {
  const session = await auth()
  if (!session?.user || (session.user.role !== 'officer' && session.user.role !== 'manager')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const { htxCode } = await requireTenant()

  const { searchParams } = new URL(req.url)
  const path = searchParams.get('path')

  if (!path) {
    return NextResponse.json({ error: 'path query parameter is required (e.g., para/<htx>/Projects/)' }, { status: 400 })
  }
  assertReadableDocument(path, htxCode)

  try {
    // Dependency Injection
    const storagePort = new MinioDocumentAdapter()
    const useCase = new ListDocumentsUseCase(storagePort)

    const result = await useCase.execute({
      pathPrefix: path,
    })

    if (session.user.role === 'manager' && isDocumentClassificationEnabled() && isInDocumentRoot(path, htxCode)) {
      const keys = result.documents.filter(({ isDir }) => !isDir).map(({ key }) => documentLabelKey(key))
      const labels = await loadDocumentLabels(htxCode, keys)
      return NextResponse.json({
        data: {
          ...result,
          documents: result.documents.map((document) => document.isDir ? document : {
            ...document,
            classification: labels.get(documentLabelKey(document.key)) ?? null,
          }),
        },
      })
    }
    if (session.user.role !== 'manager') {
      // A file name can give away the content, so a SECRET file is left out of the list (deny by default).
      const signable = await signableDocumentKeys(htxCode, result.documents.filter(({ isDir }) => !isDir).map(({ key }) => key), 'member')
      const documents = result.documents.filter(({ isDir, key }) => isDir || signable.has(key))
      return NextResponse.json({ data: { ...result, documents, count: documents.length } })
    }
    return NextResponse.json({ data: result })

  } catch (error) {
    console.error('[Document List API]', error)
    if (error instanceof Error && error.message.includes('Invalid path prefix')) {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
  }
}

export const GET = withErrorHandler(listDocuments)
