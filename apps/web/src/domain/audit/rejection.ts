// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/** The only refusals the rejection audit records (WP13-02); validation, authorisation and not-found are never recorded. */
export const AUDITED_REFUSAL_CODES: ReadonlySet<string> = new Set([
  'PARCEL_IN_WITHDRAWAL', 'WITHDRAWAL_NOT_PASSED', 'STOCK_CHANGED', 'TICKET_SETTLED',
  'ALREADY_PAID', 'LOT_STOCK_SHORT', 'PERIOD_CHANGED', 'DEVIATION_NOTE_REQUIRED',
])

/** Route prefix to audit area, first match wins; an unmatched path is `business`. */
const AREA_BY_PATH_PREFIX: ReadonlyArray<readonly [string, string]> = [
  ['/api/leaf-tickets', 'weighing'],
  ['/api/parcels/', 'harvest'],
  ['/api/schedule/harvest', 'harvest'],
  ['/api/processing-batches', 'batch'],
  ['/api/lots', 'lot'],
  ['/api/settlements', 'settlement'],
  ['/api/sales', 'sales'],
]

/** What a dynamic route segment names in each area, as an audit detail key. */
const SEGMENT_KEY_BY_AREA: Record<string, Record<string, string>> = {
  harvest: { id: 'parcel_id' },
  weighing: { id: 'ticket_id' },
  batch: { id: 'batch_id', ticketId: 'ticket_id' },
  lot: { id: 'lot_id' },
  settlement: { id: 'period_id' },
  sales: { id: 'order_id' },
}

/** The request body keys that may be copied into the details, and only when the value has the shape of an id. */
const BODY_ID_KEYS = ['parcel_id', 'ticket_id', 'lot_id', 'batch_id', 'period_id', 'order_id'] as const

// Every id of these records is a Prisma cuid (`@default(cuid())`): 25 characters, a leading `c`, then lower-case letters and digits.
const ID_PATTERN = /^c[a-z0-9]{24}$/

export function rejectionAreaOf(pathname: string): string {
  return AREA_BY_PATH_PREFIX.find(([prefix]) => pathname.startsWith(prefix))?.[1] ?? 'business'
}

export function rejectionOpOf(pathname: string): string {
  return `${rejectionAreaOf(pathname)}.rejected`
}

const asId = (value: unknown): string | null =>
  typeof value === 'string' && ID_PATTERN.test(value) ? value : null

/**
 * The refusal code, the HTTP status and the ids the request named: nothing else. Names, phones, amounts, weights, free
 * text and the body never get in, whatever the error carries (the key list is closed; it does not filter an input).
 */
export function buildRejectionDetails(
  pathname: string, code: string, status: number, segments: Record<string, unknown>, body: unknown,
): Record<string, string | number> {
  const details: Record<string, string | number> = { code, status }
  for (const [segment, key] of Object.entries(SEGMENT_KEY_BY_AREA[rejectionAreaOf(pathname)] ?? {})) {
    const id = asId(segments[segment])
    if (id) details[key] = id
  }
  if (body !== null && typeof body === 'object') {
    for (const key of BODY_ID_KEYS) {
      const id = asId((body as Record<string, unknown>)[key])
      if (id && !(key in details)) details[key] = id
    }
  }
  return details
}
