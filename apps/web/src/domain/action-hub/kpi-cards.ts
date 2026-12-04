// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import type { DirectorBoard } from '@/domain/board/views'
import type { DataProvenance } from '@/domain/shared/data-provenance'

export interface KpiCard {
  id: string
  labelVi: string
  kind: 'leading' | 'lagging'
  /** Money is a decimal string (VND). Null when the board does not have the figure: never 0. */
  value: number | string | null
  unit: string
  decisionVi: string
  /** The role responsible for the figure (the owner of its metric in the catalog); null when none is named: never the viewer. */
  ownerRoleVi: string | null
  drillDownHref: string
  asOf: string
  dataStatus: DataProvenance
}

type Role = 'manager' | 'accountant' | 'officer'
type Spec = Omit<KpiCard, 'value' | 'asOf' | 'dataStatus' | 'drillDownHref'> & { href: string; read: (b: DirectorBoard) => number | string | null | undefined }

const LEAF: Spec = {
  id: 'leaf_net_kg_today', labelVi: 'Chè tươi thu mua hôm nay', kind: 'lagging', unit: 'kg', ownerRoleVi: 'Người phụ trách thu mua', href: 'leaf-tickets',
  decisionVi: 'Hôm nay thu mua nhiều hay ít hơn hôm qua?', read: (b) => b.leaf?.net_kg,
}
const PAYABLE: Spec = {
  id: 'member_payable_total_vnd', labelVi: 'Tổng phải trả xã viên', kind: 'lagging', unit: 'VND', ownerRoleVi: 'Kế toán', href: 'settlements',
  decisionVi: 'Cần chuẩn bị bao nhiêu tiền để trả xã viên?', read: (b) => b.payable?.total_vnd,
}
const OVERDUE_ORDERS: Spec = {
  id: 'receivables_overdue_count', labelVi: 'Đơn bán sỉ quá hạn thanh toán', kind: 'leading', unit: 'đơn', ownerRoleVi: null, href: 'sales?overdue=1',
  decisionVi: 'Cần nhắc đối tác nào thanh toán trước?', read: (b) => b.receivables?.overdue_count,
}
const DRY_FORECAST: Spec = {
  id: 'dry_stock_forecast_14d_kg', labelVi: 'Dự báo chè khô 14 ngày tới', kind: 'leading', unit: 'kg', ownerRoleVi: null, href: 'processing',
  decisionVi: 'Hai tuần tới có đủ chè khô để giao hàng không?', read: (b) => b.dry_stock?.forecast_dry_kg_14d,
}
const UNPAID_LINES: Spec = {
  id: 'unpaid_lines_vnd', labelVi: 'Dòng quyết toán chưa chi trả', kind: 'leading', unit: 'VND', ownerRoleVi: 'Kế toán', href: 'settlements',
  decisionVi: 'Còn bao nhiêu tiền đã chốt mà xã viên chưa nhận?', read: (b) => b.payable?.unpaid_lines_vnd,
}

/** The cards a role gets from what the director board already shows that role: the head sees all six blocks, the accountant the money part; the officer has no board. */
const CARDS: Record<Role, { specs: Spec[] }> = {
  manager: { specs: [LEAF, PAYABLE, OVERDUE_ORDERS, DRY_FORECAST] },
  accountant: { specs: [LEAF, PAYABLE, UNPAID_LINES, OVERDUE_ORDERS] },
  officer: { specs: [] },
}

/** At most four cards. On a demo installation a card with a value is `synthetic`. A figure the board does not have (or a board that did not load: null) is `null` with `insufficient_evidence`, never 0. */
export function buildKpiCards(role: Role, board: DirectorBoard | null, asOf: string, demo = false): KpiCard[] {
  const { specs } = CARDS[role]
  return specs.map(({ href, read, ...spec }) => {
    const value = board ? (read(board) ?? null) : null
    return { ...spec, value, drillDownHref: `/${role}/${href}`, asOf, dataStatus: value === null ? 'insufficient_evidence' : demo ? 'synthetic' : 'real' }
  })
}
