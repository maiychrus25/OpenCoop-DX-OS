// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export const PENDING_TEXT = 'Đã gửi yêu cầu, chờ người thứ hai duyệt'
/** Shown after a sign-in that brought a money form back: the person checks it and sends again. */
export const RESUMED_NOTICE = 'Đã xác nhận lại. Anh/chị kiểm tra thông tin rồi bấm xác nhận lần nữa.'
const WITHDRAW_FAILED = 'Không rút được yêu cầu. Vui lòng thử lại.'

/** The `202 { pending, proposal_id }` answer of a money route in two-person mode; null for every other answer. */
export function pendingProposalId(status: number, body: unknown): string | null {
  if (status !== 202 || typeof body !== 'object' || body === null) return null
  const { pending, proposal_id: proposalId } = body as { pending?: unknown; proposal_id?: unknown }
  return pending === true && typeof proposalId === 'string' ? proposalId : null
}

export type WithdrawResult = { ok: true } | { ok: false; message: string; settled: boolean }

/** Withdraws one open request of the signed-in person. `settled` is true when the request was already decided or lapsed (409). */
export async function withdrawRequest(proposalId: string): Promise<WithdrawResult> {
  try {
    const res = await fetch(`/api/agent/proposals/${proposalId}/withdraw`, { method: 'POST' })
    if (res.ok) return { ok: true }
    const body = await res.json().catch(() => null)
    return { ok: false, message: body?.error?.message || WITHDRAW_FAILED, settled: res.status === 409 }
  } catch {
    return { ok: false, message: WITHDRAW_FAILED, settled: false }
  }
}
