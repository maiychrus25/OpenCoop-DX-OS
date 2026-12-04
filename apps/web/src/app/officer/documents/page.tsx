// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { Metadata } from 'next'
import { DocumentsScreen } from '@/components/features/document-lifecycle/DocumentsScreen'
import { requireTenant } from '@/lib/api/tenant'

export const metadata: Metadata = {
  title: 'Quản lý tài liệu P.A.R.A | Officer',
  description: 'Quản lý tài liệu canh tác theo cấu trúc P.A.R.A',
}

export default async function DocumentPage() {
  const { htxCode, role } = await requireTenant()
  return (
    <div className="h-full">
      <DocumentsScreen htxCode={htxCode} role={role === 'manager' ? 'manager' : 'officer'} canLabel={false} variant="officer" />
    </div>
  )
}
