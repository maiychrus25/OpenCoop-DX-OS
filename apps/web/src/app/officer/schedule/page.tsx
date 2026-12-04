// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import React from 'react'
import { HarvestCalendar } from '@/components/features/schedule/HarvestCalendar'
import { MyTaskAgenda } from '@/components/features/schedule/MyTaskAgenda'
import { isQuickNotesEnabled } from '@/lib/flags/quick-notes'

// The switch is read per request, never frozen at build time.
export const dynamic = 'force-dynamic'

export default function OfficerSchedulePage() {
  return (
    <div>
      <HarvestCalendar userRole="OFFICER" />
      {isQuickNotesEnabled() && <MyTaskAgenda role="officer" />}
    </div>
  )
}
