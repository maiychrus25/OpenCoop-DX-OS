// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { CreateProposalUseCase } from '@/application/agent/CreateProposalUseCase'
import { decisionUseCase } from '@/application/telegram/telegram-services'
import { PostgresStaffTaskRepository } from '@/infrastructure/db/agent/PostgresStaffTaskRepository'
import { PrismaProposalRepository } from '@/infrastructure/db/agent/PrismaProposalRepository'
import { PostgresQuickNoteRepository } from '@/infrastructure/db/notes/PostgresQuickNoteRepository'
import { ConvertNoteToTaskUseCase } from './ConvertNoteToTaskUseCase'

/** The same proposal and decision use cases every other action runs through; nothing here writes a task or a proposal by itself. */
export function convertNoteToTask(): ConvertNoteToTaskUseCase {
  return new ConvertNoteToTaskUseCase({
    notes: new PostgresQuickNoteRepository(),
    tasks: new PostgresStaffTaskRepository(),
    create: new CreateProposalUseCase(new PrismaProposalRepository()),
    decide: decisionUseCase(),
  })
}
