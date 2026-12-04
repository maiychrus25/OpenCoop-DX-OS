// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { fetchJson } from '@/lib/api/fetch-json'

export const PENDING_TEXT = 'Đã gửi yêu cầu, chờ người thứ hai duyệt'
/** Shown after a sign-in that brought a money form back: the person checks it and sends again. */
export const RESUMED_NOTICE = 'Đã xác nhận lại. Anh/chị kiểm tra thông tin rồi bấm xác nhận lần nữa.'
/** A money answer that is neither "sent" nor "done": nothing is shown as done; the screen reloads and the person checks. */
export const UNKNOWN_ANSWER = 'Chưa xác nhận được yêu cầu. Danh sách đã được tải lại; kiểm tra trước khi gửi lại.'
export const RESTORE_FAILED = 'Không tải được các yêu cầu đang chờ. Dòng vẫn hiển thị bình thường.'
/** How many open requests one screen reads in detail (one request each). */
export const RESTORE_LIMIT = 20
const WITHDRAW_FAILED = 'Không rút được yêu cầu. Vui lòng thử lại.'

/** The `202 { pending, proposal_id }` answer of a money route in two-person mode; null for every other answer. */
export function pendingProposalId(status: number, body: unknown): string | null {
  if (status !== 202 || typeof body !== 'object' || body === null) return null
  const { pending, proposal_id: proposalId } = body as { pending?: unknown; proposal_id?: unknown }
  return pending === true && typeof proposalId === 'string' ? proposalId : null
}

/** A plain success of a money action: 200 or 201 carrying `data`. Any other 2xx is not taken as done. */
export function isDoneAnswer(status: number, body: unknown): boolean {
  return (status === 200 || status === 201) && typeof body === 'object' && body !== null && 'data' in body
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

export interface OpenRequest { id: string; kind: string; payload: Record<string, unknown> }

/**
 * The open (`proposed`) money requests of the signed-in person of these kinds, with the payload the requester may read.
 * `/mine` gives the list; each request is then read once, at most RESTORE_LIMIT of them. `omitted` counts the rest.
 * Any failed read fails the whole restore: the caller then shows RESTORE_FAILED and keeps what it had.
 */
export async function loadOpenRequests(kinds: readonly string[]): Promise<{ requests: OpenRequest[]; omitted: number }> {
  const mine = await fetchJson<{ data: { id: string; kind: string; status: string }[] }>('/api/agent/proposals/mine')
  const open = mine.data.filter((p) => p.status === 'proposed' && kinds.includes(p.kind))
  const chosen = open.slice(0, RESTORE_LIMIT)
  const requests = await Promise.all(chosen.map((p) => fetchJson<{ data: OpenRequest }>(`/api/agent/proposals/${p.id}`).then((body) => body.data)))
  return { requests, omitted: open.length - chosen.length }
}

export function omittedText(omitted: number): string {
  return `Còn ${omitted} yêu cầu đang chờ chưa tải được chi tiết; chỉ ${RESTORE_LIMIT} yêu cầu đầu tiên được hiện ở đây.`
}
