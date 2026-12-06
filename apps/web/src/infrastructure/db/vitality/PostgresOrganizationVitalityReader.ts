// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { prisma } from '@/infrastructure/db/prisma.client'
import { logger } from '@/lib/logger'
import type { VitalityPillarKey, VitalityRawSignals } from '@/domain/vitality/organization-vitality'

export interface OrganizationVitalityReader {
  read(htxCode: string, now?: Date): Promise<VitalityRawSignals>
}

export function toFiniteNumber(v: unknown): number {
  if (v === null || v === undefined) return 0
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  if (typeof v === 'bigint') return Number(v)
  const parsed = Number(String(v))
  return Number.isFinite(parsed) ? parsed : 0
}

const num = toFiniteNumber

/** Prisma's interactive transaction defaults to 5 s; five pillars with a 2 s statement cap each fit in 15 s. */
const STATEMENT_TIMEOUT_SECONDS = 2
const TRANSACTION_TIMEOUT_MS = 15_000

type VitalityTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0]

/**
 * Runs one pillar's queries inside a savepoint of the tenant-scoped transaction. In Postgres a failed statement aborts the
 * whole transaction (25P02), so a plain try/catch is not enough: on failure the savepoint is rolled back, the transaction stays
 * usable and the next pillar still reads. Returns false when the pillar's source failed. The savepoint names are constants.
 */
async function isolated(tx: VitalityTx, pillar: VitalityPillarKey, read: () => Promise<void>): Promise<boolean> {
  const name = `vitality_${pillar}`
  await tx.$executeRawUnsafe(`SAVEPOINT ${name}`)
  try {
    await read()
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${name}`)
    return true
  } catch (error) {
    logger.error('Vitality pillar source could not be read', { pillar, error })
    await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${name}`)
    return false
  }
}

/**
 * Reads live organizational health signals scoped strictly to `htxCode` across core tables and
 * installed horizontal/vertical plugins (`coop-ledger`, `org-hrm`, `org-erp`, `tea-shop`, `app_tea`).
 * Missing plugin schemas degrade safely to zeroed signals via `to_regclass` checks.
 */
export class PostgresOrganizationVitalityReader implements OrganizationVitalityReader {
  async read(htxCode: string, now: Date = new Date()): Promise<VitalityRawSignals> {
    return prisma.$transaction(async (tx) => {
      // RLS-enforced plugin tables (`app_org_hrm.*`, `app_org_erp.*`) require `dxos.htx_code`.
      await tx.$executeRaw`SELECT set_config('dxos.htx_code', ${htxCode}, true)`
      // Postgres cancels only the slow statement; the pillar's savepoint rollback then recovers the transaction.
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT_SECONDS}s'`)

      const since30d = new Date(now.getTime() - 30 * 86_400_000)
      const since60d = new Date(now.getTime() - 60 * 86_400_000)

      const regs = await tx.$queryRaw<
        {
          has_ledger_postings: boolean
          has_ledger_settlements: boolean
          has_hrm_employees: boolean
          has_hrm_departments: boolean
          has_erp_assets: boolean
          has_tea_sales: boolean
          has_tea_tickets: boolean
          has_tea_shop_orders: boolean
        }[]
      >`
        SELECT
          to_regclass('app_coop_ledger.postings') IS NOT NULL AS has_ledger_postings,
          to_regclass('app_coop_ledger.settlements') IS NOT NULL AS has_ledger_settlements,
          to_regclass('app_org_hrm.employees') IS NOT NULL AS has_hrm_employees,
          to_regclass('app_org_hrm.departments') IS NOT NULL AS has_hrm_departments,
          to_regclass('app_org_erp.fixed_assets') IS NOT NULL AS has_erp_assets,
          to_regclass('app_tea.sales_orders') IS NOT NULL AS has_tea_sales,
          to_regclass('app_tea.fresh_leaf_tickets') IS NOT NULL AS has_tea_tickets,
          to_regclass('app_tea_shop.orders') IS NOT NULL AS has_tea_shop_orders
      `
      const r = regs[0]

      const profileRows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM core.htx_profiles WHERE htx_code = ${htxCode} LIMIT 1
      `
      const htxProfileId = profileRows[0]?.id ?? null

      // 1. Finance & Cashflow
      let income30dVnd = 0
      let expense30dVnd = 0
      let postingCount30d = 0
      let overdueSettlements = 0
      let salesCount30d = 0
      let prevSalesCount30d = 0

      const financeOk = await isolated(tx, 'finance', async () => {
        if (r?.has_ledger_postings) {
          const finRows = await tx.$queryRaw<
            {
              income_30d: bigint | number | string | null
              expense_30d: bigint | number | string | null
              postings_30d: bigint | number
              sales_30d: bigint | number
              sales_prev_30d: bigint | number
            }[]
          >`
            SELECT
              COALESCE(SUM(CASE WHEN posted_on >= ${since30d}::date AND amount_vnd > 0 THEN amount_vnd ELSE 0 END), 0)::bigint AS income_30d,
              COALESCE(SUM(CASE WHEN posted_on >= ${since30d}::date AND amount_vnd < 0 THEN -amount_vnd ELSE 0 END), 0)::bigint AS expense_30d,
              COUNT(*) FILTER (WHERE posted_on >= ${since30d}::date) AS postings_30d,
              COUNT(*) FILTER (WHERE posted_on >= ${since30d}::date AND kind = 'SALE') AS sales_30d,
              COUNT(*) FILTER (WHERE posted_on >= ${since60d}::date AND posted_on < ${since30d}::date AND kind = 'SALE') AS sales_prev_30d
            FROM app_coop_ledger.postings
            WHERE htx_code = ${htxCode}
          `
          if (finRows[0]) {
            income30dVnd = num(finRows[0].income_30d)
            expense30dVnd = num(finRows[0].expense_30d)
            postingCount30d = num(finRows[0].postings_30d)
            salesCount30d = num(finRows[0].sales_30d)
            prevSalesCount30d = num(finRows[0].sales_prev_30d)
          }
        }

        if (r?.has_ledger_settlements) {
          const setRows = await tx.$queryRaw<{ overdue: bigint | number }[]>`
            SELECT COUNT(*) AS overdue
            FROM app_coop_ledger.settlements
            WHERE htx_code = ${htxCode} AND status = 'ISSUED' AND due_on < CURRENT_DATE
          `
          overdueSettlements = num(setRows[0]?.overdue)
        }

        // Supplement finance/market with tea sales & leaf tickets when coop-ledger is empty (e.g. TC tea coop).
        if (postingCount30d === 0 && htxProfileId && r?.has_tea_sales) {
          const salesRows = await tx.$queryRaw<
            {
              rev_30d: bigint | number | string | null
              cnt_30d: bigint | number
              cnt_prev_30d: bigint | number
            }[]
          >`
            SELECT
              COALESCE(SUM(CASE WHEN ordered_on >= ${since30d}::date AND status <> 'CANCELLED' THEN total_vnd ELSE 0 END), 0)::bigint AS rev_30d,
              COUNT(*) FILTER (WHERE ordered_on >= ${since30d}::date AND status <> 'CANCELLED') AS cnt_30d,
              COUNT(*) FILTER (WHERE ordered_on >= ${since60d}::date AND ordered_on < ${since30d}::date AND status <> 'CANCELLED') AS cnt_prev_30d
            FROM app_tea.sales_orders
            WHERE htx_profile_id = ${htxProfileId}
          `
          if (salesRows[0]) {
            income30dVnd += num(salesRows[0].rev_30d)
            postingCount30d += num(salesRows[0].cnt_30d)
            salesCount30d += num(salesRows[0].cnt_30d)
            prevSalesCount30d += num(salesRows[0].cnt_prev_30d)
          }
        }
        if (r?.has_tea_shop_orders) {
          const shopRows = await tx.$queryRaw<
            {
              rev_30d: bigint | number | string | null
              cnt_30d: bigint | number
              cnt_prev_30d: bigint | number
            }[]
          >`
            SELECT
              COALESCE(SUM(CASE WHEN created_at >= ${since30d} AND status NOT IN ('CANCELLED') THEN total_vnd ELSE 0 END), 0)::bigint AS rev_30d,
              COUNT(*) FILTER (WHERE created_at >= ${since30d} AND status NOT IN ('CANCELLED')) AS cnt_30d,
              COUNT(*) FILTER (WHERE created_at >= ${since60d} AND created_at < ${since30d} AND status NOT IN ('CANCELLED')) AS cnt_prev_30d
            FROM app_tea_shop.orders
            WHERE htx_code = ${htxCode}
          `
          if (shopRows[0]) {
            const cnt30 = num(shopRows[0].cnt_30d)
            if (cnt30 > 0) {
              salesCount30d += cnt30
              prevSalesCount30d += num(shopRows[0].cnt_prev_30d)
            }
          }
        }
      })
      if (!financeOk) {
        income30dVnd = expense30dVnd = postingCount30d = overdueSettlements = salesCount30d = prevSalesCount30d = 0
      }

      const financeHasData = postingCount30d > 0 || overdueSettlements > 0 || income30dVnd > 0 || expense30dVnd > 0

      // 2. People & Team (org-hrm only: a bare membership count is not evidence of an active team)
      let activeMembers = 0
      let totalMembers = 0
      let linkedAccounts = 0
      let departmentCount = 0

      const peopleOk = await isolated(tx, 'people', async () => {
        if (r?.has_hrm_employees) {
          const empRows = await tx.$queryRaw<
            {
              total: bigint | number
              active: bigint | number
              linked: bigint | number
            }[]
          >`
            SELECT
              COUNT(*) AS total,
              COUNT(*) FILTER (WHERE status = 'ACTIVE') AS active,
              COUNT(*) FILTER (WHERE status = 'ACTIVE' AND user_sub IS NOT NULL AND user_sub <> '') AS linked
            FROM app_org_hrm.employees
            WHERE htx_code = ${htxCode}
          `
          totalMembers = num(empRows[0]?.total)
          activeMembers = num(empRows[0]?.active)
          linkedAccounts = num(empRows[0]?.linked)
        }
        if (r?.has_hrm_departments) {
          const deptRows = await tx.$queryRaw<{ cnt: bigint | number }[]>`
            SELECT COUNT(*) AS cnt FROM app_org_hrm.departments WHERE htx_code = ${htxCode} AND active = true
          `
          departmentCount = num(deptRows[0]?.cnt)
        }
      })
      if (!peopleOk) {
        activeMembers = totalMembers = linkedAccounts = departmentCount = 0
      }

      // 3. Operations & Assets (org-erp + enabled apps + tea tickets when present)
      let totalAssets = 0
      let assignedAssets = 0
      let overdueMaintenanceAssets = 0
      let validOpsRecords30d = 0
      let totalOpsRecords30d = 0

      let enabledAppCount = 0
      const opsOk = await isolated(tx, 'operations', async () => {
        if (r?.has_erp_assets) {
          const assetRows = await tx.$queryRaw<
            {
              total: bigint | number
              assigned: bigint | number
              overdue: bigint | number
            }[]
          >`
            SELECT
              COUNT(*) FILTER (WHERE status <> 'DISPOSED') AS total,
              COUNT(*) FILTER (WHERE status = 'ASSIGNED') AS assigned,
              COUNT(*) FILTER (WHERE status <> 'DISPOSED' AND next_maintenance_on IS NOT NULL AND next_maintenance_on < CURRENT_DATE) AS overdue
            FROM app_org_erp.fixed_assets
            WHERE htx_code = ${htxCode}
          `
          totalAssets = num(assetRows[0]?.total)
          assignedAssets = num(assetRows[0]?.assigned)
          overdueMaintenanceAssets = num(assetRows[0]?.overdue)
        }

        const enableRows = await tx.$queryRaw<{ cnt: bigint | number }[]>`
          SELECT COUNT(*) AS cnt FROM platform.app_enablements WHERE htx_code = ${htxCode}
        `
        enabledAppCount = num(enableRows[0]?.cnt)

        if (htxProfileId && r?.has_tea_tickets) {
          const ticketRows = await tx.$queryRaw<{ total: bigint | number; valid: bigint | number }[]>`
            SELECT
              COUNT(*) FILTER (WHERE weighed_at >= ${since30d}) AS total,
              COUNT(*) FILTER (WHERE weighed_at >= ${since30d} AND status <> 'VOIDED') AS valid
            FROM app_tea.fresh_leaf_tickets
            WHERE htx_profile_id = ${htxProfileId}
          `
          totalOpsRecords30d = num(ticketRows[0]?.total)
          validOpsRecords30d = num(ticketRows[0]?.valid)
        }
      })
      if (!opsOk) {
        totalAssets = assignedAssets = overdueMaintenanceAssets = enabledAppCount = validOpsRecords30d = totalOpsRecords30d = 0
      }

      // The number of enabled apps is not evidence of operations (WP04-01 F2): it stays a raw signal, not a gate.
      const opsHasData = totalAssets > 0 || totalOpsRecords30d > 0

      // 4. Market & Customer Care
      let customerSessions30d = 0
      let unattendedHandoffs = 0
      const careOk = await isolated(tx, 'market', async () => {
        const careRows = await tx.$queryRaw<{ sessions_30d: bigint | number; unattended: bigint | number }[]>`
          SELECT
            COUNT(*) FILTER (WHERE created_at >= ${since30d} AND workflow_kind IN ('sales', 'cs')) AS sessions_30d,
            COUNT(*) FILTER (WHERE workflow_kind IN ('sales', 'cs') AND status = 'handed_off' AND assigned_to IS NULL) AS unattended
          FROM platform.chat_sessions
          WHERE htx_code = ${htxCode}
        `
        customerSessions30d = num(careRows[0]?.sessions_30d)
        unattendedHandoffs = num(careRows[0]?.unattended)
      })
      if (!careOk) {
        customerSessions30d = 0
        unattendedHandoffs = 0
      }
      const marketHasData = salesCount30d > 0 || prevSalesCount30d > 0 || customerSessions30d > 0

      // 5. Governance & AI decision rhythm
      let proposalsDecided30d = 0
      let proposalsApproved30d = 0
      let pendingProposals = 0
      let pendingOver24h = 0
      let medianDecisionHours: number | null = null
      const governanceOk = await isolated(tx, 'governance', async () => {
        const govRows = await tx.$queryRaw<
          {
            decided_30d: bigint | number
            approved_30d: bigint | number
            pending_now: bigint | number
            pending_24h: bigint | number
            median_hours: number | string | null
          }[]
        >`
          SELECT
            COUNT(*) FILTER (WHERE decided_at >= ${since30d} AND status IN ('approved', 'executed', 'rejected', 'failed')) AS decided_30d,
            COUNT(*) FILTER (WHERE decided_at >= ${since30d} AND status IN ('approved', 'executed')) AS approved_30d,
            COUNT(*) FILTER (WHERE status = 'proposed') AS pending_now,
            COUNT(*) FILTER (WHERE status = 'proposed' AND created_at < ${new Date(now.getTime() - 24 * 3600_000)}) AS pending_24h,
            PERCENTILE_CONT(0.5) WITHIN GROUP (
              ORDER BY EXTRACT(EPOCH FROM (decided_at - created_at)) / 3600.0
            ) FILTER (WHERE decided_at >= ${since30d} AND status IN ('approved', 'executed', 'rejected')) AS median_hours
          FROM platform.agent_proposals
          WHERE htx_code = ${htxCode}
        `
        proposalsDecided30d = num(govRows[0]?.decided_30d)
        proposalsApproved30d = num(govRows[0]?.approved_30d)
        pendingProposals = num(govRows[0]?.pending_now)
        pendingOver24h = num(govRows[0]?.pending_24h)
        medianDecisionHours =
          govRows[0]?.median_hours !== null && govRows[0]?.median_hours !== undefined
            ? Math.max(0, Math.round(num(govRows[0].median_hours) * 10) / 10)
            : null
      })
      if (!governanceOk) {
        proposalsDecided30d = proposalsApproved30d = pendingProposals = pendingOver24h = 0
        medianDecisionHours = null
      }

      return {
        finance: {
          hasData: financeHasData,
          sourceError: !financeOk,
          income30dVnd,
          expense30dVnd,
          netCashflow30dVnd: income30dVnd - expense30dVnd,
          postingCount30d,
          overdueSettlements,
        },
        people: {
          hasData: totalMembers > 0,
          sourceError: !peopleOk,
          activeMembers,
          totalMembers,
          linkedAccounts,
          departmentCount,
        },
        operations: {
          hasData: opsHasData,
          sourceError: !opsOk,
          totalAssets,
          assignedAssets,
          overdueMaintenanceAssets,
          enabledAppCount,
          validOpsRecords30d,
          totalOpsRecords30d,
        },
        market: {
          // Market also reads the sales counts of the finance section, so a failed finance read degrades it too.
          sourceError: !careOk || !financeOk,
          hasData: marketHasData,
          salesCount30d,
          prevSalesCount30d,
          customerSessions30d,
          unattendedHandoffs,
        },
        governance: {
          hasData: proposalsDecided30d > 0 || pendingProposals > 0,
          sourceError: !governanceOk,
          proposalsDecided30d,
          proposalsApproved30d,
          pendingProposals,
          pendingOver24h,
          medianDecisionHours,
        },
      }
    }, { timeout: TRANSACTION_TIMEOUT_MS })
  }
}
