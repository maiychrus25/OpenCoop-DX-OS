/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// Runs against a throwaway Postgres with the init scripts and Prisma migrations applied (`bash scripts/db-integration.sh`),
// and only when APP_AUDIT_TEST_DATABASE_URL is set. Rows it adds are removed at the end.

export {}

const url = process.env.APP_AUDIT_TEST_DATABASE_URL
if (url && !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  throw new Error('APP_AUDIT_TEST_DATABASE_URL must point at 127.0.0.1 or localhost')
}
const maybe = url ? describe : describe.skip

maybe('audit trail redacts household personal fields (F-03)', () => {
  let prisma: import('@prisma/client').PrismaClient
  const id = 'audit-redact-hh'
  const phone = '0900-redact-test-phone'
  const bankAccount = '999888777666'
  const parcelId = 'audit-redact-parcel'
  const deleteId = 'audit-redact-hh-delete'

  type Row = { op: string; actor: string; occurred_at: Date; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null }
  const events = (table: string, rowId: string) =>
    prisma.$queryRawUnsafe<Row[]>(`SELECT op, actor, occurred_at, old_data, new_data FROM audit.events WHERE table_name = $1 AND row_id = $2 ORDER BY id`, table, rowId)

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    await prisma.$executeRawUnsafe(
      `INSERT INTO core.households (id, name, phone, address, bank_bin, bank_account, bank_account_name, updated_at)
       VALUES ($1, 'Audit Redact', $2, '12 Test Street', '970436', $3, 'AUDIT REDACT', now())`, id, phone, bankAccount)
  })
  afterAll(async () => {
    // The parcel first: parcels_household_id_fkey is ON DELETE RESTRICT.
    await prisma.$executeRawUnsafe(`DELETE FROM app_tea.parcels WHERE id = $1`, parcelId)
    await prisma.$executeRawUnsafe(`DELETE FROM core.households WHERE id = $1`, id)
    await prisma.$executeRawUnsafe(`DELETE FROM core.households WHERE id = $1`, deleteId)
    await prisma.$disconnect()
  })

  it('insert stores the marker, never the raw value, and keeps non-personal fields', async () => {
    const [insert] = await events('households', id)
    expect(insert.op).toBe('INSERT')
    expect(insert.new_data).toMatchObject({ id, name: 'Audit Redact', phone: '<redacted>', address: '<redacted>', bank_bin: '<redacted>', bank_account: '<redacted>', bank_account_name: '<redacted>' })
    expect(insert.new_data).not.toHaveProperty('_redacted_last4')
    const text = JSON.stringify(insert)
    for (const raw of [phone, bankAccount, '12 Test Street', '970436', 'AUDIT REDACT']) expect(text).not.toContain(raw)
  })

  it('an update that changes only the phone lists exactly the phone', async () => {
    await prisma.$executeRawUnsafe(`UPDATE core.households SET phone = '0900-redact-phone-only' WHERE id = $1`, id)
    const update = (await events('households', id)).pop()!
    expect(update.op).toBe('UPDATE')
    expect(update.new_data?._redacted_changed).toEqual(['phone'])
    expect(update.new_data).not.toHaveProperty('_redacted_last4')
    expect(JSON.stringify(update)).not.toContain('0900-redact-phone-only')
  })

  it('stores the old and new suffixes only, including when a number is cleared or first set', async () => {
    const replacement = '123456781234'
    const verifyChain = () => prisma.$queryRaw<{ checked: bigint; first_bad_id: bigint | null }[]>`SELECT * FROM audit.verify_chain()`
    const [before] = await verifyChain()
    const write = (next: string | null) => prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('dxos.actor', 'user:audit-redact-actor', true)`
      await tx.$executeRaw`UPDATE core.households SET bank_account = ${next} WHERE id = ${id}`
    })
    for (const [next, oldSuffix, newSuffix] of [
      [replacement, '7666', '1234'],
      [null, '1234', null],
      [bankAccount, null, '7666'],
    ] as const) {
      await write(next)
      const update = (await events('households', id)).pop()!
      expect(update).toMatchObject({
        op: 'UPDATE',
        actor: 'user:audit-redact-actor',
        occurred_at: expect.any(Date),
        new_data: { _redacted_changed: ['bank_account'], _redacted_last4: { bank_account: { old: oldSuffix, new: newSuffix } } },
      })
      expect(update.old_data).not.toHaveProperty('_redacted_last4')
      expect(update.old_data?.bank_account).toBe(oldSuffix === null ? null : '<redacted>')
      expect(update.new_data?.bank_account).toBe(newSuffix === null ? null : '<redacted>')
      const stored = JSON.stringify(update)
      expect(stored).not.toContain(bankAccount)
      expect(stored).not.toContain(replacement)
    }
    const [after] = await verifyChain()
    // The full DB suite can share a database with tests that deliberately tamper with older events.
    expect(after.first_bad_id).toBe(before.first_bad_id)
    if (before.first_bad_id === null) expect(after.checked).toBeGreaterThanOrEqual(before.checked + BigInt(3))
  })

  it('null stays null and update lists only the redacted fields that changed', async () => {
    await prisma.$executeRawUnsafe(`UPDATE core.households SET phone = '0900-redact-changed', bank_bin = NULL WHERE id = $1`, id)
    const rows = await events('households', id)
    const update = rows[rows.length - 1]
    expect(update.op).toBe('UPDATE')
    expect(update.old_data?.phone).toBe('<redacted>')
    expect(update.new_data?.phone).toBe('<redacted>')
    expect(update.new_data?.bank_bin).toBeNull()
    expect(update.new_data?._redacted_changed).toEqual(['phone', 'bank_bin'])
    expect(JSON.stringify(update)).not.toContain('0900-redact-changed')
    // A change to a non-personal field lists nothing.
    await prisma.$executeRawUnsafe(`UPDATE core.households SET name = 'Audit Redact 2' WHERE id = $1`, id)
    const last = (await events('households', id)).pop()!
    expect(last.new_data?._redacted_changed).toEqual([])
  })

  it('uses the available suffix for a legacy short value and null for an empty value', async () => {
    // The live table validates account length. Exercise the trigger on a legacy row without that constraint.
    const legacyId = 'audit-redact-hh-legacy'
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`CREATE TEMP TABLE households (id text, bank_account text) ON COMMIT DROP`
      await tx.$executeRaw`CREATE TRIGGER audit_legacy AFTER UPDATE ON pg_temp.households FOR EACH ROW EXECUTE FUNCTION audit.capture_row()`
      await tx.$executeRaw`INSERT INTO pg_temp.households VALUES (${legacyId}, '018')`
      await tx.$executeRaw`UPDATE pg_temp.households SET bank_account = '' WHERE id = ${legacyId}`
    })
    const [update] = await events('households', legacyId)
    expect(update.old_data?.bank_account).toBe('<redacted>')
    expect(update.new_data).toMatchObject({
      bank_account: '<redacted>',
      _redacted_last4: { bank_account: { old: '018', new: null } },
    })
  })

  it('other audited tables are unchanged and the chain still verifies', async () => {
    await prisma.$executeRawUnsafe(
      `INSERT INTO app_tea.parcels (id, parcel_code, household_id, crop_type, area_ha, updated_at) VALUES ($1, 'AUDIT-RED-P', $2, 'tea', 1, now())`,
      parcelId, id)
    const [insert] = await events('parcels', parcelId)
    expect(insert.new_data).toMatchObject({ id: parcelId, household_id: id })
    expect(JSON.stringify(insert.new_data)).not.toContain('<redacted>')
    expect(insert.new_data).not.toHaveProperty('_redacted_changed')
    // Only this suite's own events (other suites tamper with the shared chain): each stored hash matches its row's columns.
    const [{ bad }] = await prisma.$queryRawUnsafe<{ bad: bigint }[]>(
      `SELECT count(*) AS bad FROM audit.events
        WHERE ((table_name = 'households' AND row_id = $1) OR (table_name = 'parcels' AND row_id = $2))
          AND hash IS DISTINCT FROM audit.event_hash(prev_hash, id, occurred_at, source, table_name, op, row_id, actor, old_data, new_data)`,
      id, parcelId)
    expect(Number(bad)).toBe(0)
  })

  it('delete keeps the marker in old_data, no new_data, an empty change list and a valid hash', async () => {
    // A household without dependants (the main one has a parcel, and parcels_household_id_fkey is RESTRICT).
    const delPhone = '0900-redact-delete-phone'
    const delAccount = '555444333222'
    await prisma.$executeRawUnsafe(
      `INSERT INTO core.households (id, name, phone, address, bank_bin, bank_account, bank_account_name, updated_at)
       VALUES ($1, 'Audit Delete', $2, '34 Delete Street', '970415', $3, 'AUDIT DELETE', now())`, deleteId, delPhone, delAccount)
    expect((await events('households', deleteId)).map((e) => e.op)).toEqual(['INSERT'])
    await prisma.$executeRawUnsafe(`DELETE FROM core.households WHERE id = $1`, deleteId)
    const rows = await events('households', deleteId)
    expect(rows.map((e) => e.op)).toEqual(['INSERT', 'DELETE'])
    const del = rows[1]
    expect(del.new_data).toBeNull()
    expect(del.old_data).toMatchObject({ id: deleteId, name: 'Audit Delete', phone: '<redacted>', address: '<redacted>', bank_bin: '<redacted>', bank_account: '<redacted>', bank_account_name: '<redacted>' })
    expect(del.old_data?._redacted_changed).toEqual([])
    expect(del.old_data).not.toHaveProperty('_redacted_last4')
    const text = JSON.stringify(del)
    for (const raw of [delPhone, delAccount, '34 Delete Street', '970415', 'AUDIT DELETE']) expect(text).not.toContain(raw)
    // Only this household's events (other suites tamper with the shared chain): each stored hash matches its row's columns.
    const [{ bad, total }] = await prisma.$queryRawUnsafe<{ bad: bigint; total: bigint }[]>(
      `SELECT count(*) FILTER (WHERE hash IS DISTINCT FROM audit.event_hash(prev_hash, id, occurred_at, source, table_name, op, row_id, actor, old_data, new_data)) AS bad,
              count(*) AS total
         FROM audit.events WHERE table_name = 'households' AND row_id = $1`, deleteId)
    expect(Number(total)).toBe(2)
    expect(Number(bad)).toBe(0)
    // Linkage and head of the new event only (no whole-chain verify_chain(): earlier suites may have tampered with it):
    // the DELETE links to the event right before it, and it is the chain head (nothing else wrote since the delete).
    const [link] = await prisma.$queryRawUnsafe<{ id: bigint; linked: boolean | null; is_head: boolean | null }[]>(
      `SELECT d.id,
              d.prev_hash = (SELECT p.hash FROM audit.events p WHERE p.id < d.id ORDER BY p.id DESC LIMIT 1) AS linked,
              (SELECT h.last_id = d.id AND h.last_hash = d.hash FROM audit.chain_head h WHERE h.id) AS is_head
         FROM audit.events d WHERE d.table_name = 'households' AND d.row_id = $1 AND d.op = 'DELETE'`, deleteId)
    expect(link).toBeDefined()
    expect(link.linked).toBe(true)
    expect(link.is_head).toBe(true)
  })
})

// Staff free text never enters the append-only audit log. The two tables are stood in for by throwaway tables of the same names in a
// throwaway schema: the audit functions match by table name only. Households stay covered by the suite above, which is unchanged.
maybe('audit trail redacts text typed by staff', () => {
  let prisma: import('@prisma/client').PrismaClient
  const schema = `audit_staff_text_${Date.now()}`
  const marker = 'staff-typed-marker-text'
  type Event = { op: string; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null; bad: boolean }
  const events = (table: string, id: string) =>
    prisma.$queryRawUnsafe<Event[]>(
      `SELECT op, old_data, new_data, hash IS DISTINCT FROM audit.event_hash(prev_hash, id, occurred_at, source, table_name, op, row_id, actor, old_data, new_data) AS bad
         FROM audit.events WHERE table_name = $1 AND row_id = $2 ORDER BY id`, table, id)

  beforeAll(async () => {
    process.env.DATABASE_URL = url
    ;({ prisma } = require('@/infrastructure/db/prisma.client'))
    await prisma.$executeRawUnsafe(`CREATE SCHEMA ${schema}`)
    for (const [table, column] of [['care_tickets', 'resolution_proof_vi'], ['dq_quarantine_items', 'resolution_note']]) {
      await prisma.$executeRawUnsafe(`CREATE TABLE ${schema}.${table} (id text PRIMARY KEY, ${column} text, title text)`)
      await prisma.$executeRawUnsafe(`CREATE TRIGGER dxos_audit_row AFTER INSERT OR UPDATE OR DELETE ON ${schema}.${table} FOR EACH ROW EXECUTE FUNCTION audit.capture_row()`)
    }
  })
  afterAll(async () => {
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    await prisma.$disconnect()
  })

  it.each([
    ['a care_tickets row keeps its proof out of the audit event', 'care_tickets', 'resolution_proof_vi'],
    ['a dq_quarantine_items row keeps its note out of the audit event', 'dq_quarantine_items', 'resolution_note'],
  ])('%s', async (_name, table, column) => {
    const id = `${schema}-${table}-1`
    await prisma.$executeRawUnsafe(`INSERT INTO ${schema}.${table} (id, ${column}, title) VALUES ($1, $2, 'first title')`, id, `${marker} insert`)
    await prisma.$executeRawUnsafe(`UPDATE ${schema}.${table} SET ${column} = $2, title = 'second title' WHERE id = $1`, id, `${marker} update`)
    await prisma.$executeRawUnsafe(`DELETE FROM ${schema}.${table} WHERE id = $1`, id)
    const rows = await events(table, id)
    expect(rows.map((e) => e.op)).toEqual(['INSERT', 'UPDATE', 'DELETE'])
    expect(JSON.stringify(rows)).not.toContain(marker)
    expect(rows[0].new_data).toMatchObject({ id, [column]: '<redacted>', title: 'first title' })
    expect(rows[1].old_data).toMatchObject({ [column]: '<redacted>', title: 'first title' })
    expect(rows[1].new_data).toMatchObject({ [column]: '<redacted>', title: 'second title' })
    expect(rows[2].old_data).toMatchObject({ [column]: '<redacted>', title: 'second title' })
    // No household bookkeeping keys for these tables.
    for (const e of rows) for (const d of [e.old_data, e.new_data]) expect(d ?? {}).not.toHaveProperty('_redacted_changed')
    // The audit chain still verifies for these events: each stored hash matches its row's columns.
    expect(rows.every((e) => e.bad === false)).toBe(true)
  })

  it('a NULL note stays NULL', async () => {
    for (const [table, column] of [['care_tickets', 'resolution_proof_vi'], ['dq_quarantine_items', 'resolution_note']]) {
      const id = `${schema}-${table}-null`
      await prisma.$executeRawUnsafe(`INSERT INTO ${schema}.${table} (id, title) VALUES ($1, 'no text')`, id)
      await prisma.$executeRawUnsafe(`UPDATE ${schema}.${table} SET title = 'still no text' WHERE id = $1`, id)
      const rows = await events(table, id)
      expect(rows).toHaveLength(2)
      for (const e of rows) for (const d of [e.old_data, e.new_data]) if (d) expect(d[column]).toBeNull()
    }
  })

  it('the function is idempotent and leaves an unknown table and a NULL row alone', async () => {
    const [r] = await prisma.$queryRawUnsafe<{ same: boolean; twice: boolean; none: boolean }[]>(
      `SELECT audit.redact_row('parcels', '{"resolution_note":"x"}'::jsonb) = '{"resolution_note":"x"}'::jsonb AS same,
              audit.redact_row('care_tickets', audit.redact_row('care_tickets', '{"resolution_proof_vi":"x"}'::jsonb)) = '{"resolution_proof_vi":"<redacted>"}'::jsonb AS twice,
              audit.redact_row('care_tickets', NULL) IS NULL AS none`)
    expect(r).toEqual({ same: true, twice: true, none: true })
  })
})
