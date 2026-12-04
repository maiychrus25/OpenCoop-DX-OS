/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with platform/postgres/init/*.sql applied, and only when PROPOSAL_POLICY_TEST_DATABASE_URL is
// set (scripts/db-integration.sh sets it; this suite shares that variable). Cooperatives carry a per-run suffix and every run it adds is deleted.

export {}

const url = process.env.PROPOSAL_POLICY_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('PROPOSAL_POLICY_TEST_DATABASE_URL must point at 127.0.0.1 or localhost')
}
const maybe = url ? describe : describe.skip

maybe('existsForHtx matches a run to its cooperative and, when asked, to its agent', () => {
  let prisma: import('@prisma/client').PrismaClient
  let repo: import('@/infrastructure/db/agent/PrismaAgentRunRepository').PrismaAgentRunRepository
  const suffix = String(Date.now()).slice(-6)
  const HTX = `RM${suffix}`
  const OTHER_HTX = `RN${suffix}`
  let runId = ''

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    const { PrismaAgentRunRepository } = require('@/infrastructure/db/agent/PrismaAgentRunRepository')
    repo = new PrismaAgentRunRepository()
    runId = (await repo.start({ htxCode: HTX, agent: 'bulletin', trigger: 'manual', provider: 'replay' } as never)).id
  })
  afterAll(async () => {
    await prisma.$executeRawUnsafe(`DELETE FROM platform.agent_runs WHERE htx_code IN ($1, $2)`, HTX, OTHER_HTX)
    await prisma.$disconnect()
  })

  it('finds a run of the same agent', async () => {
    expect(await repo.existsForHtx(HTX, runId, 'bulletin')).toBe(true)
  })

  it('does not find a run of another agent', async () => {
    expect(await repo.existsForHtx(HTX, runId, 'journal-review')).toBe(false)
  })

  it('finds the run as before when no agent is given', async () => {
    expect(await repo.existsForHtx(HTX, runId)).toBe(true)
  })

  it('does not find a run of the same agent in another cooperative', async () => {
    expect(await repo.existsForHtx(OTHER_HTX, runId, 'bulletin')).toBe(false)
    expect(await repo.existsForHtx(OTHER_HTX, runId)).toBe(false)
  })
})
