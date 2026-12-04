/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { requireTenant } from '@/lib/api/tenant'
import { GET } from '@/app/api/anomaly/drilldown/route'

const voidRate = jest.fn()
const outOfBandRate = jest.fn()
jest.mock('@/auth', () => ({ auth: jest.fn() }))
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() } }))
jest.mock('@/lib/api/tenant', () => ({ requireTenant: jest.fn() }))
jest.mock('@/infrastructure/db/anomaly/PrismaAnomalySource', () => ({ PrismaAnomalySource: jest.fn(() => ({ voidRate, outOfBandRate })) }))

const NOW = new Date('2026-12-04T05:00:00Z')
const signIn = (role: string, extra: object = {}) => (requireTenant as jest.Mock).mockResolvedValue({ userId: `${role}-1`, role, htxCode: 'TC', htxProfileId: 'htx-tc', ...extra })
const get = (query: string) => GET(new Request(`http://x/api/anomaly/drilldown${query}`), {})
const WINDOW = 'from=2026-11-20&to=2026-12-03'
const counts = (current: [number, number], baseline: [number, number]) => ({
  current: { numerator: current[0], denominator: current[1] }, baseline: { numerator: baseline[0], denominator: baseline[1] },
  drivers: [{ dimension: 'void_reason', value: 'Nhập nhầm', current: { numerator: current[0], denominator: current[1] }, baseline: { numerator: baseline[0], denominator: baseline[1] } }], evidenceIds: ['t1'],
})
const before = process.env.DXOS_ANOMALY_DRILLDOWN
const beforeDemo = process.env.DXOS_DEMO_REALM

beforeEach(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] })
  jest.clearAllMocks()
  process.env.DXOS_ANOMALY_DRILLDOWN = '1'
  delete process.env.DXOS_DEMO_REALM
  voidRate.mockResolvedValue(counts([6, 50], [4, 100]))
  outOfBandRate.mockResolvedValue(counts([2, 8], [1, 9]))
})
afterEach(() => jest.useRealTimers())
afterAll(() => {
  if (beforeDemo === undefined) delete process.env.DXOS_DEMO_REALM; else process.env.DXOS_DEMO_REALM = beforeDemo
  if (before === undefined) delete process.env.DXOS_ANOMALY_DRILLDOWN; else process.env.DXOS_ANOMALY_DRILLDOWN = before
})

describe('GET /api/anomaly/drilldown', () => {
  it.each(['unset', '0', 'false', ''])('404 with the switch off for everyone, before the session and before any read (switch %p)', async (value) => {
    if (value === 'unset') delete process.env.DXOS_ANOMALY_DRILLDOWN
    else process.env.DXOS_ANOMALY_DRILLDOWN = value
    signIn('manager')
    expect((await get(`?signal=ticket.void_rate&${WINDOW}`)).status).toBe(404)
    expect((await get('')).status).toBe(404)
    expect(requireTenant).not.toHaveBeenCalled()
    expect(voidRate).not.toHaveBeenCalled()
    expect(outOfBandRate).not.toHaveBeenCalled()
  })

  it.each([['manager', 200], ['accountant', 200], ['officer', 403], ['farmer', 403]])('void rate: %s gets %i', async (role, status) => {
    signIn(role)
    const res = await get(`?signal=ticket.void_rate&${WINDOW}`)
    expect(res.status).toBe(status)
    expect(voidRate).toHaveBeenCalledTimes(status === 200 ? 1 : 0)
  })

  it.each([['manager', 200], ['officer', 200], ['accountant', 403], ['farmer', 403]])('out of band: %s gets %i', async (role, status) => {
    signIn(role)
    const res = await get(`?signal=batch.out_of_band_rate&${WINDOW}`)
    expect(res.status).toBe(status)
    expect(outOfBandRate).toHaveBeenCalledTimes(status === 200 ? 1 : 0)
  })

  it('answers the hypothesis for the cooperative of the session, over the window and the equal window before it', async () => {
    signIn('accountant', { enabledPacks: ['tea-core'] })
    const res = await get(`?signal=ticket.void_rate&${WINDOW}`)
    const { data } = await res.json()
    expect(voidRate).toHaveBeenCalledWith('htx-tc', { from: '2026-11-20', to: '2026-12-03' }, { from: '2026-11-06', to: '2026-11-19' })
    expect(data).toMatchObject({
      kpi_id: 'ticket.void_rate', htx_profile_id: 'htx-tc', state: 'ok', data_status: 'real', claim_level: 'diagnostic_correlation_only',
      observed: { numerator: 6, denominator: 50, current_value: 0.12, baseline_value: 0.04 },
    })
    expect(data.evidence_refs).toEqual([{ table: 'app_tea.fresh_leaf_tickets', ids: ['t1'] }])
  })

  it('below the minimum sample says insufficient evidence, with the counts', async () => {
    signIn('manager')
    voidRate.mockResolvedValue(counts([3, 19], [4, 100]))
    const { data } = await (await get(`?signal=ticket.void_rate&${WINDOW}`)).json()
    expect(data).toMatchObject({ state: 'insufficient_evidence', data_status: 'insufficient_evidence', observed: { numerator: 3, denominator: 19, current_value: null, baseline_value: null } })
  })

  it('data_status is the server\'s: real by default, synthetic on a demo installation, never from the caller', async () => {
    signIn('manager')
    expect((await (await get(`?signal=ticket.void_rate&${WINDOW}`)).json()).data.data_status).toBe('real')
    process.env.DXOS_DEMO_REALM = '1'
    expect((await (await get(`?signal=ticket.void_rate&${WINDOW}`)).json()).data.data_status).toBe('synthetic')
    voidRate.mockResolvedValue(counts([3, 19], [4, 100]))
    expect((await (await get(`?signal=ticket.void_rate&${WINDOW}`)).json()).data.data_status).toBe('insufficient_evidence')
    delete process.env.DXOS_DEMO_REALM
    expect((await get(`?signal=ticket.void_rate&${WINDOW}&data_status=synthetic`)).status).toBe(400)
  })

  it('a role that reads neither signal gets 403 even with a bad query, and a role that reads one is checked per signal', async () => {
    signIn('farmer')
    for (const q of ['', '?signal=nope', `?signal=ticket.void_rate&${WINDOW}&x=1`, '?signal=ticket.void_rate&from=bad&to=bad']) expect((await get(q)).status).toBe(403)
    signIn('officer')
    expect((await get('?signal=ticket.void_rate&from=bad&to=bad')).status).toBe(403)
    expect((await get('?signal=batch.out_of_band_rate&from=bad&to=bad')).status).toBe(400)
    expect(voidRate).not.toHaveBeenCalled()
  })

  it('a cooperative without the tea pack gets not_applicable and no query runs', async () => {
    signIn('manager', { enabledPacks: ['other-pack'] })
    for (const signal of ['ticket.void_rate', 'batch.out_of_band_rate']) {
      const res = await get(`?signal=${signal}&${WINDOW}`)
      expect(res.status).toBe(200)
      expect((await res.json()).data).toEqual({ state: 'not_applicable', kpi_id: signal })
    }
    expect(voidRate).not.toHaveBeenCalled()
    expect(outOfBandRate).not.toHaveBeenCalled()
  })

  it.each([
    ['no signal', `?${WINDOW}`],
    ['an unknown signal', `?signal=leaf.net_kg&${WINDOW}`],
    ['no window', '?signal=ticket.void_rate'],
    ['from after to', '?signal=ticket.void_rate&from=2026-12-03&to=2026-12-01'],
    ['a window of 93 days', '?signal=ticket.void_rate&from=2026-09-02&to=2026-12-03'],
    ['a window in the future', '?signal=ticket.void_rate&from=2026-12-01&to=2026-12-05'],
    ['a window ending today', '?signal=ticket.void_rate&from=2026-12-01&to=2026-12-04'],
    ['a day that does not exist', '?signal=ticket.void_rate&from=2026-02-30&to=2026-03-02'],
    ['the cooperative in the query', `?signal=ticket.void_rate&${WINDOW}&htx_profile_id=htx-other`],
  ])('400 for %s, with the error shape of the project and no read', async (_label, query) => {
    signIn('manager')
    const res = await get(query)
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(voidRate).not.toHaveBeenCalled()
  })

  it('accepts a window of 92 days that ends yesterday (Vietnam), and one day', async () => {
    signIn('manager')
    expect((await get('?signal=ticket.void_rate&from=2026-09-03&to=2026-12-03')).status).toBe(200)
    expect((await get('?signal=ticket.void_rate&from=2026-12-03&to=2026-12-03')).status).toBe(200)
  })
})
