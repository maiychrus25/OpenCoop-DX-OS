// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { NextResponse } from 'next/server'
import { checkReadiness } from '@/lib/api/readiness-probe'

export const dynamic = 'force-dynamic'

export async function GET() {
  const result = await checkReadiness()
  return NextResponse.json(result, { status: result.status === 'ready' ? 200 : 503 })
}
