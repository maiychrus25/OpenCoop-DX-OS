// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { PostgresQuickNoteRepository } from '@/infrastructure/db/notes/PostgresQuickNoteRepository'
import { QuickNoteService } from './QuickNoteService'

export function quickNotes(): QuickNoteService {
  return new QuickNoteService(new PostgresQuickNoteRepository())
}
