/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// WP03-05 golden: HPDI-Mini from an answer to a closed snapshot to the view the screen reads, against a store that holds a
// collecting round with answers. Expected values are literals: H is 100 - P - D - I, the level follows the H bands
// (>=80:1, >=60:2, >=40:3, >=20:4, else 5), radii are value / axis ceiling (H 100, P/D/I 30), and every input_hash is the
// sha256 of the canonical text {"method":"hpdi-mini@1.0.0","P":..,"D":..,"I":..} taken once with python hashlib, outside the product code.

import { HpdiMiniAssessmentUseCase } from '@/application/hpdi/HpdiMiniAssessmentUseCase'
import { ConflictError } from '@/domain/errors'
import { loadHpdiMiniCard } from '@/lib/board/hpdi-mini-data'
import type { AssessmentRow, HpdiMiniAssessmentRepository, NewSnapshot, SnapshotRow } from '@/domain/hpdi/ports/HpdiMiniAssessmentRepository'
import type { HpdiMiniResponse } from '@/domain/hpdi/hpdi-mini-assessment'

const mockRepo = { value: null as unknown }
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/infrastructure/db/hpdi/PrismaHpdiMiniAssessmentRepository', () => ({ PrismaHpdiMiniAssessmentRepository: jest.fn(() => mockRepo.value) }))

const NOW = new Date('2026-12-04T03:00:00Z')
const HTX = 'htx-golden'

/** A stateful store with the real rules of the Postgres one: one collecting round, merge per user, publish freezes the stored responses. */
class MemoryStore implements HpdiMiniAssessmentRepository {
  rounds: AssessmentRow[] = []
  snapshots: SnapshotRow[] = []
  async findCollecting(htx: string) { return this.rounds.find((r) => r.htxProfileId === htx && r.status === 'collecting') ?? null }
  async startCollecting(htx: string, createdBy: string) {
    const row: AssessmentRow = { id: `round-${this.rounds.length + 1}`, htxProfileId: htx, status: 'collecting', responses: {}, rowVersion: 1, createdBy, createdAt: NOW, updatedAt: NOW, publishedAt: null }
    this.rounds.push(row)
    return { id: row.id, rowVersion: row.rowVersion }
  }
  async putResponse(htx: string, id: string, response: HpdiMiniResponse) {
    const row = this.rounds.find((r) => r.id === id && r.htxProfileId === htx)
    if (!row) return 'not_found' as const
    if (row.status !== 'collecting') return 'closed' as const
    row.responses = { ...row.responses, [response.userId]: response }
    row.rowVersion += 1
    return { rowVersion: row.rowVersion }
  }
  async publish(htx: string, id: string, rowVersion: number, s: NewSnapshot) {
    const row = this.rounds.find((r) => r.id === id && r.htxProfileId === htx)
    if (!row) return 'not_found' as const
    if (row.status !== 'collecting') return 'closed' as const
    if (row.rowVersion !== rowVersion) return 'stale_row_version' as const
    row.status = 'published'
    const previous = await this.latestSnapshot(htx)
    const snap: SnapshotRow = {
      ...s, responses: row.responses, respondentCount: Object.keys(row.responses).length, id: `snap-${this.snapshots.length + 1}`, htxProfileId: htx, assessmentId: id,
      miniMethodId: 'hpdi-mini@1.0.0', formulaMethodId: 'hpdi-formula@1.0.0', roundingPolicy: 'half_up_1dp_h_residual', isOfficial: false, supersedesId: previous?.id ?? null, createdAt: s.assessedAt,
    }
    this.snapshots.push(snap)
    return snap
  }
  async latestSnapshot(htx: string) {
    const mine = this.snapshots.filter((s) => s.htxProfileId === htx)
    return mine.find((s) => !mine.some((n) => n.supersedesId === s.id)) ?? null
  }
  async snapshotById(htx: string, id: string) { return this.snapshots.find((s) => s.id === id && s.htxProfileId === htx) ?? null }
}

const manager = { htxProfileId: HTX, userId: 'u-manager', role: 'manager' as const }
const officer = { htxProfileId: HTX, userId: 'u-officer', role: 'officer' as const }
const accountant = { htxProfileId: HTX, userId: 'u-accountant', role: 'accountant' as const }
const useCaseOn = (store: MemoryStore, now = NOW) => new HpdiMiniAssessmentUseCase(store, () => now)

const beforeDeployment = process.env.DXOS_DEPLOYMENT
beforeEach(() => { delete process.env.DXOS_DEPLOYMENT })
afterAll(() => { if (beforeDeployment === undefined) delete process.env.DXOS_DEPLOYMENT; else process.env.DXOS_DEPLOYMENT = beforeDeployment })

type Score = 0 | 10 | 20 | 30
// [P, D, I, expected H, expected level, expected input_hash]
const GOLDEN: Array<[Score, Score, Score, number, number, string]> = [
  [0, 0, 0, 100, 1, '6e2193a97c6e9ab635762d08e3fc4c1cc2e0f22566fb3146a2c7f8f1f8512323'],
  [0, 0, 10, 90, 1, 'f034e6339b6477dac79949d92e2138c45199f03df0f04be7ce3ebf390cfe0e66'],
  [0, 0, 20, 80, 1, '0fbf83e9c2ab8ce23b0beb95ab897925ebf42389159659d5a90f4527b7a41d21'],
  [0, 0, 30, 70, 2, 'f68c2777026b157d0d17956c98f4b11332b64ee13af4a5e49e134f33eb077e2f'],
  [0, 10, 0, 90, 1, '2c06e38de984ed294482a2a19825a4c5a4814ba8bab34471658366a24b4815e7'],
  [0, 10, 10, 80, 1, 'b80d8afa4a3053c5bdc895ebb290a7c90f6dc529f30e1722dee237dc6c77db15'],
  [0, 10, 20, 70, 2, 'fab9ecd9239b4ab7fb896b6d91f6985a16e066909cef2382936e0f9822db1487'],
  [0, 10, 30, 60, 2, '86362a36249e7b3316e9eebb704cb8725f8b916f730d27d4821e2a5a692ee1ba'],
  [0, 20, 0, 80, 1, 'b2f2db4566d6dfd09c8940ddf431356e5451030961c626db365604cc704249a7'],
  [0, 20, 10, 70, 2, 'b4dc427131e74370705572b5b4cc15d351a331b1be24b2f85f1a1903be74bd9f'],
  [0, 20, 20, 60, 2, '64ff818bc6fd9ce994de487a6d177935fd555b2b7d0f5fce1d39105bff03afab'],
  [0, 20, 30, 50, 3, '5ab0ef4d09f13e977957a3cc0c2a71a071d1076f30d5c18ec1ece1dc675faa97'],
  [0, 30, 0, 70, 2, 'e5706d1cd540966d62f77915e36eb482ea125adb58a2eb6bb81abf903c630c7d'],
  [0, 30, 10, 60, 2, 'c2df22df431a6ddefa98d5cd763c5df30249375055c1134be0f5adc1e332a3e3'],
  [0, 30, 20, 50, 3, 'ff242d52a2683515537fc572fb834704f54eab3ad49f0c69a589a0eb5c17cf45'],
  [0, 30, 30, 40, 3, 'bef26ef2b86a0bdc48622778a1df635b7ccabc635f8b90c982864a5b85fcf08c'],
  [10, 0, 0, 90, 1, '628bc6d5bcd016d16058bfd82dfcec1603d960971fa5e935009007f5b75f1984'],
  [10, 0, 10, 80, 1, '1f374a3b9e08446eccd93d38e037bd63b0ced6d04ccdf992588207bed7c01a3b'],
  [10, 0, 20, 70, 2, 'b841bac0d4d75816ee9bd7b97e63cfb1de3e848b1add867abf7d9d9190d1d4a9'],
  [10, 0, 30, 60, 2, '931cfa96b8dcdda801b59c3bd848b82e23a8ad034490ad2661b3d0a9e5c8d9d5'],
  [10, 10, 0, 80, 1, '4411e9ea44b2dcc23a0232211918637758ca336adb189ea27715aa02c17e4f7f'],
  [10, 10, 10, 70, 2, '491e2dcad55234ee113c17437b564bb2d05dd9c561afb25358a21a0c7495c8c4'],
  [10, 10, 20, 60, 2, '9556b55ca32aa90e0af4cce6996135878956d4ed2c103d14b87229ae776dc99a'],
  [10, 10, 30, 50, 3, '14ae9a00b8783dedcd05d3deed6724500259723b70a4e8a4d5f3b742f9d3b91e'],
  [10, 20, 0, 70, 2, 'f249551c7b3cc18c6f55cae5e05c9f1ddbfd4f23eae30d389719085828637bf4'],
  [10, 20, 10, 60, 2, '4e8205be785ecd2bc57ac74ab14eeb2c7ded78b13d9907316e3587893a39fd67'],
  [10, 20, 20, 50, 3, '896820ce76867d223a24da38fb0110ffa466cfa9b88d8377f6f5872260eb8c07'],
  [10, 20, 30, 40, 3, '3d7a3751de2a62f588701a365e337753ebc2ab2a9510a04aad797129d6aa279c'],
  [10, 30, 0, 60, 2, '5b9b512b23b25586f3bb0dc3368c018812b8551001eaf67d5e1385f68bebb80c'],
  [10, 30, 10, 50, 3, 'b7262ec8f974d94e69858fa5096452864f119ea4dfc8e52dead721f87016dd97'],
  [10, 30, 20, 40, 3, '2e3f83869dc95867d057533125b5059a57a6f09b5d2a0a105d51d93045230cbe'],
  [10, 30, 30, 30, 4, 'cdf5ed575c98070e9020e3dc489077fd6bc6867110f70bcc6c0baeea27aa6c57'],
  [20, 0, 0, 80, 1, '7ec1fca590af186bb40c7411fc33b9cd66a9785608bc27a4063062a33ca6cc2f'],
  [20, 0, 10, 70, 2, 'b8143bcdb95f731888b8f5d3be3da7a7d987a6e6f1bcd8728e2e607ee80bfdf8'],
  [20, 0, 20, 60, 2, '1dcc10575c87c9984e2db48c034be38c3298fc5803c0b4dc494030ca5c7d727c'],
  [20, 0, 30, 50, 3, '875d33e8b754d941714c071af79d0e1b5697d62279d2106484bc0be70aed41ad'],
  [20, 10, 0, 70, 2, '0201e33b568dc9191cf2e12909edead357416a9f0334c07cc99c99ea0111316a'],
  [20, 10, 10, 60, 2, 'c62270ce0ccf3f73b3e0dcb6f097e28904931832039f784026f861712af1daf4'],
  [20, 10, 20, 50, 3, 'e87de8024c7e130d254fdfe220c709badabc9d0a78fb651c8f954cd4ee379ad3'],
  [20, 10, 30, 40, 3, '8110670501d7a62170e4b6ee25f167bf6fadc698eff3ae36de601cf3ca0e608a'],
  [20, 20, 0, 60, 2, '8d44b3b18170567ef008f5474585ba92a2ce9f611a7d5dc70b5e6c1bf357dfc4'],
  [20, 20, 10, 50, 3, '02884e8be171f4644dcbc50d0d4f3a3be5be3d353d5de2e818c6215d73beb4a6'],
  [20, 20, 20, 40, 3, '7db5a8babc83632f3338468cbd168a7e37442162a25077b23bd60aeb8df76c9a'],
  [20, 20, 30, 30, 4, 'c293868114149c69da2e36e8828338420039083140f4d5daf5c13001522410e5'],
  [20, 30, 0, 50, 3, '3f580a9a9e3304227cec2ae679cc9358d71a4f120639f6c911ae53da143077a2'],
  [20, 30, 10, 40, 3, '4ee622fd929abf6df77f9412b1e2cb421d51041aa949175600ffd7bcc57ecfbe'],
  [20, 30, 20, 30, 4, 'b879b021ec468b9c2f1a63bd22f7a78587c1c0f7218815059a9c55dfefcf2785'],
  [20, 30, 30, 20, 4, 'efc1535d37f2822877148e3d1c235898d30c7c00250df96b3623eae188cb0bd1'],
  [30, 0, 0, 70, 2, '3422259f256168a3b199382ec669302de184ba7ae0e589c7bf3a544564106fb8'],
  [30, 0, 10, 60, 2, 'af318c3cf0fa9d3279607bebc4e666695705064f7082978fc3c329e760ebd4e2'],
  [30, 0, 20, 50, 3, 'a5f5cbc38cf1e0b835f271738778a6015932c3486f033ed380d9152a17e16f74'],
  [30, 0, 30, 40, 3, '01670c1f9aefa9d701928bd4d743c35a37ca5e995444d62f8c3526d68c00729f'],
  [30, 10, 0, 60, 2, 'c1f9d95eb7590b7acdc299e5bf613defe3b8273749dff23da5c9807a2e8fbcff'],
  [30, 10, 10, 50, 3, '4f2e8e1b079ead2f39f5960d30d808687942098bfaa825a4810ae8d04f5dadaa'],
  [30, 10, 20, 40, 3, '9845f3753d53c3492fb42ede6b75bc9e792958b5671b4e1d62354e126de26c26'],
  [30, 10, 30, 30, 4, 'f03b22896a21ce91e94c39aa7799c6262f79d56dabc7513991c4b2c00e88a6e5'],
  [30, 20, 0, 50, 3, 'ebacbcdd42a5e01622da9e8801eb612e7b0b302dcddc8b6c27f00ba9307b0187'],
  [30, 20, 10, 40, 3, '439aeaf48d50a2a38e9a547e78da4a83b536db9353596fe4ff75d0f5ebc19c93'],
  [30, 20, 20, 30, 4, '3c8222696440cd48a5eac121c19b0a15cbbe738e06a74c4313e56b71846e17a0'],
  [30, 20, 30, 20, 4, '970cfb380b01a541d7e02c06fac32eba0af99b70de6767d6e3326bba95dcea3c'],
  [30, 30, 0, 40, 3, 'f0d964648107d111583c272b51067e7ce07570eb8609ab41ce7a9fad12a63c8e'],
  [30, 30, 10, 30, 4, 'd4b41ff2d6d1484720259503fa6691b8f150eb5691f4d2912824d63fe1727b48'],
  [30, 30, 20, 20, 4, '9a644a59ab3e726baaa0d84231ed43d9d0d2776195d3b4217cd3cb9c21fb92ca'],
  [30, 30, 30, 10, 5, '8dc7455302b7cbeeab91b168b1cb23349046270df97d630bda1f2e0088e6f6ba'],
]

describe('HPDI-Mini golden, answer to closed snapshot to screen view', () => {
  it('has 64 literal rows, one per combination', () => {
    expect(GOLDEN).toHaveLength(64)
    expect(new Set(GOLDEN.map(([p, d, i]) => `${p}/${d}/${i}`)).size).toBe(64)
  })

  // Turns red if submit stops storing the manager's answers, if the formula, the level bands or the radar ceilings change, or if the hash text changes.
  it.each(GOLDEN)('P%i D%i I%i -> H%i level %i, hash pinned, radii by ceiling', async (P, D, I, H, level, hash) => {
    const store = new MemoryStore()
    mockRepo.value = store
    const useCase = useCaseOn(store)
    const { assessmentId } = await useCase.start(manager)
    // Another respondent answers something different: the result is the manager's pick, never an average.
    await useCase.putResponse(officer, assessmentId, { P: P === 0 ? 30 : 0, D: D === 0 ? 30 : 0, I: I === 0 ? 30 : 0 })
    await useCase.putResponse(manager, assessmentId, { P, D, I })
    const draft = (await useCase.getState(manager)).draft
    expect(draft?.respondentCount).toBe(2)
    await useCase.submit(manager, assessmentId, { P, D, I }, draft!.rowVersion)

    const stored = store.snapshots[0]
    expect(stored).toMatchObject({ pTenths: P * 10, dTenths: D * 10, iTenths: I * 10, hTenths: H * 10, level, inputHash: hash, dataStatus: 'synthetic' })

    const view = (await loadHpdiMiniCard(HTX, manager.userId, 'manager', NOW))!.latest!
    expect(view).toMatchObject({
      snapshotId: stored.id, freshness: 'fresh', dataStatus: 'synthetic', isOfficialScore: false, labelVi: 'Mức HPDI-Mini (tự đánh giá)',
      methodId: 'hpdi-mini@1.0.0', formulaMethodId: 'hpdi-formula@1.0.0', scores: { H, P, D, I }, level,
      radar: { axisMax: { H: 100, P: 30, D: 30, I: 30 }, radii: { H: H / 100, P: P / 30, D: D / 30, I: I / 30 } },
    })
    expect(H + P + D + I).toBe(100)
  })

  // Turns red if submit stops using the manager's answers (or averages roles in) or the view stops reading the roles. The frozen-copy and closed-round lines read back what this in-memory store did, not the product; the real freeze is proven on Postgres.
  it('20/10/10 from three roles: manager answers are the result, all three are frozen, the round is closed', async () => {
    const store = new MemoryStore()
    mockRepo.value = store
    const useCase = useCaseOn(store)
    const { assessmentId } = await useCase.start(manager)
    await useCase.putResponse(officer, assessmentId, { P: 10, D: 10, I: 10 })
    await useCase.putResponse(accountant, assessmentId, { P: 30, D: 0, I: 0 })
    await useCase.putResponse(manager, assessmentId, { P: 20, D: 10, I: 10 })
    const before = await useCase.getState(manager)
    expect(before).toMatchObject({ canStart: false, canSubmit: true, canExport: false, latest: null })
    expect(before.draft?.answeredRoles).toEqual(expect.arrayContaining(['manager', 'officer', 'accountant']))

    const result = await useCase.submit(manager, assessmentId, { P: 20, D: 10, I: 10 }, before.draft!.rowVersion)
    expect(result).toMatchObject({
      scores: { H: 60, P: 20, D: 10, I: 10 }, level: 2, isOfficialScore: false,
      source: { respondentCount: 3 }, coverage: { answeredRoles: 3, expectedRoles: 3 },
    })
    expect(result.source.respondentRoles).toEqual(['manager', 'officer', 'accountant'])
    const stored = store.snapshots[0]
    expect(stored.inputHash).toBe('c62270ce0ccf3f73b3e0dcb6f097e28904931832039f784026f861712af1daf4')
    expect(stored.respondentCount).toBe(3)
    expect(Object.values(stored.responses).map((r) => [r.role, r.answers])).toEqual([
      ['officer', { P: 10, D: 10, I: 10 }], ['accountant', { P: 30, D: 0, I: 0 }], ['manager', { P: 20, D: 10, I: 10 }],
    ])
    await expect(useCase.putResponse(officer, assessmentId, { P: 0, D: 0, I: 0 })).rejects.toMatchObject({ code: 'ASSESSMENT_CLOSED' })
    const after = await useCase.getState(manager)
    expect(after).toMatchObject({ canStart: true, canSubmit: false, canExport: true, draft: null })
    expect(after.latest?.snapshotId).toBe(stored.id)
  })

  // Turns red if freshness stops being derived at read time (a stale result must hide its numbers, never show them or a zero).
  it('the same snapshot read 91 days later is stale: no scores, no level, no radar', async () => {
    const store = new MemoryStore()
    const useCase = useCaseOn(store)
    const { assessmentId } = await useCase.start(manager)
    await useCase.putResponse(manager, assessmentId, { P: 20, D: 10, I: 10 })
    await useCase.submit(manager, assessmentId, { P: 20, D: 10, I: 10 }, 2)
    const later = new Date(NOW.getTime() + 91 * 86_400_000)
    const view = (await useCaseOn(store, later).getState(manager)).latest
    expect(view).toMatchObject({ freshness: 'stale', dataStatus: 'insufficient_evidence', scores: null, level: null, radar: null, isOfficialScore: false })
    expect((await useCaseOn(store, NOW).getState(manager)).latest).toMatchObject({ freshness: 'fresh', scores: { H: 60 } })
  })

  // Characterization, no judgment: what the use case does today (core commit a5130db2 and later) when the round holds no stored answer. Turns red if the check "someone answered" is removed or its code changes.
  it('closing a round with no stored answer: today the use case refuses with ASSESSMENT_NO_RESPONSE (409) and writes nothing', async () => {
    const store = new MemoryStore()
    mockRepo.value = store
    const useCase = useCaseOn(store)
    const { assessmentId, rowVersion } = await useCase.start(manager)
    expect(store.rounds[0].responses).toEqual({})
    const refused = useCase.submit(manager, assessmentId, { P: 20, D: 10, I: 10 }, rowVersion)
    await expect(refused).rejects.toBeInstanceOf(ConflictError)
    await expect(refused).rejects.toMatchObject({ code: 'ASSESSMENT_NO_RESPONSE' })
    expect(store.snapshots).toHaveLength(0)
    expect(store.rounds[0].status).toBe('collecting')
  })
})

// Older golden, kept as written on the core branch: it runs against a stub store with no collecting round, so it never exercises stored answers (the golden above does).
// WP03-05 golden: every answer combination through the use case, to the stored snapshot, to the view. The expected numbers come from
// the table below, worked out by hand from the spec (H = 100 - P - D - I; level by the H cut-offs 80/60/40/20; radii by axis ceiling 100/30/30/30),
// never from calling the formula a second time.

const OLDER_SCORES = [0, 10, 20, 30] as const
const OLDER_LEVEL_FLOORS: readonly [number, 1 | 2 | 3 | 4][] = [[80, 1], [60, 2], [40, 3], [20, 4]]

// Hand-checked rows (every level and both ends of H).
const OLDER_HAND_CHECKED: Record<string, { H: number; level: number }> = {
  '0/0/0': { H: 100, level: 1 }, '0/10/10': { H: 80, level: 1 }, '10/10/10': { H: 70, level: 2 }, '20/10/10': { H: 60, level: 2 },
  '20/20/10': { H: 50, level: 3 }, '20/20/20': { H: 40, level: 3 }, '30/20/20': { H: 30, level: 4 }, '30/30/20': { H: 20, level: 4 },
  '30/30/30': { H: 10, level: 5 },
}

const stubStore = (): { repo: HpdiMiniAssessmentRepository; stored: () => NewSnapshot } => {
  let last: NewSnapshot | null = null
  const repo: HpdiMiniAssessmentRepository = {
    findCollecting: jest.fn().mockResolvedValue(null),
    startCollecting: jest.fn(),
    putResponse: jest.fn(),
    latestSnapshot: jest.fn(),
    snapshotById: jest.fn(),
    publish: jest.fn(async (htx: string, id: string, _rv: number, s: NewSnapshot): Promise<SnapshotRow> => {
      last = s
      return { ...s, id: 's1', htxProfileId: htx, assessmentId: id, miniMethodId: 'hpdi-mini@1.0.0', formulaMethodId: 'hpdi-formula@1.0.0', roundingPolicy: 'half_up_1dp_h_residual', isOfficial: false, responses: {}, respondentCount: 0, supersedesId: null, createdAt: NOW }
    }),
  }
  return { repo, stored: () => last as NewSnapshot }
}

const olderCombos = OLDER_SCORES.flatMap((P) => OLDER_SCORES.flatMap((D) => OLDER_SCORES.map((I) => ({ P, D, I }))))
const olderManager = { htxProfileId: 'htx', userId: 'u1', role: 'manager' as const }

describe('HPDI-Mini golden (older): a stub store with no collecting round, 64 answer combinations', () => {
  it('has 64 distinct combinations', () => {
    expect(new Set(olderCombos.map((c) => `${c.P}/${c.D}/${c.I}`)).size).toBe(64)
  })

  it.each(olderCombos)('P$P D$D I$I -> stored snapshot and view agree with the table', async ({ P, D, I }) => {
    const { repo, stored } = stubStore()
    const view = await new HpdiMiniAssessmentUseCase(repo, () => NOW).submit(olderManager, 'a1', { P, D, I }, 1)
    const h = 100 - P - D - I
    const level = OLDER_LEVEL_FLOORS.find(([floor]) => h >= floor)?.[1] ?? 5
    expect(h).toBeGreaterThanOrEqual(10)
    expect(stored()).toMatchObject({ pTenths: P * 10, dTenths: D * 10, iTenths: I * 10, hTenths: h * 10, level, answers: { P, D, I } })
    expect(view).toMatchObject({ scores: { H: h, P, D, I }, level, isOfficialScore: false, freshness: 'fresh', labelVi: 'Mức HPDI-Mini (tự đánh giá)' })
    expect(view.radar?.axisMax).toEqual({ H: 100, P: 30, D: 30, I: 30 })
    expect(view.radar?.radii.H).toBeCloseTo(h / 100, 10)
    expect(view.radar?.radii.P).toBeCloseTo(P / 30, 10)
    expect(view.radar?.radii.D).toBeCloseTo(D / 30, 10)
    expect(view.radar?.radii.I).toBeCloseTo(I / 30, 10)
  })

  it.each(Object.entries(OLDER_HAND_CHECKED))('hand-checked %s -> H%p', async (key, expected) => {
    const [P, D, I] = key.split('/').map(Number) as [0 | 10 | 20 | 30, 0 | 10 | 20 | 30, 0 | 10 | 20 | 30]
    const { repo } = stubStore()
    const view = await new HpdiMiniAssessmentUseCase(repo, () => NOW).submit(olderManager, 'a1', { P, D, I }, 1)
    expect(view.scores?.H).toBe(expected.H)
    expect(view.level).toBe(expected.level)
  })

  it('input_hash is pinned for 20/10/10 (sha256 of the canonical method-tagged text)', async () => {
    const { repo, stored } = stubStore()
    await new HpdiMiniAssessmentUseCase(repo, () => NOW).submit(olderManager, 'a1', { P: 20, D: 10, I: 10 }, 1)
    expect(stored()).toMatchObject({ inputHash: 'c62270ce0ccf3f73b3e0dcb6f097e28904931832039f784026f861712af1daf4' })
  })

  it('the hash differs for every combination', async () => {
    const hashes = new Set<string>()
    for (const c of olderCombos) {
      const { repo, stored } = stubStore()
      await new HpdiMiniAssessmentUseCase(repo, () => NOW).submit(olderManager, 'a1', c, 1)
      hashes.add(stored().inputHash)
    }
    expect(hashes.size).toBe(64)
  })
})
