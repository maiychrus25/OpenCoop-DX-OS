// Copyright (c) 2026 OpenTea Developers
// Licensed under the MIT License. See LICENSE file in the project root for full license information.

import { NotFoundError } from '@/domain/errors'
import type { LotTraceData } from '@/domain/entities/lot-trace-data'
import type { LotTraceRepository } from '@/domain/repositories/lot-trace-repository'
import { buildRecallDrill, DEFAULT_MAX_DEPTH, type LineageData, type LineageRootKind, type RecallDrillReport } from '@/domain/lineage/lineage-graph'
import { buildBackwardTrace, BACKWARD_MAX_DEPTH, countProofs, type BackwardData, type BackwardTrace } from '@/domain/lineage/backward-trace'
import { publicView } from '@/domain/lot/public-view'
import { signEvidenceBundle, type SignedLotEvidenceBundle } from '@/infrastructure/crypto/evidence-bundle-signer'

export interface LineageReader {
  load(htxProfileId: string): Promise<LineageData>
  loadBackward(htxProfileId: string, lotCode: string): Promise<BackwardData | null>
  lotExists(htxProfileId: string, lotCode: string): Promise<boolean>
  auditChainHead(): Promise<{ seq: number; hash: string } | null>
  /** The cooperative's `public_show_names` setting; unknown means hidden. */
  publicShowNames(htxProfileId: string): Promise<boolean>
}

export const MASKED_RETAIL_LABEL = 'Khách lẻ (tea-shop)'
const SEES_RETAIL_NAMES = new Set(['manager', 'accountant'])

interface Caller { htxProfileId: string; htxCode: string; role: string }

/** A recall drill is a dry run: it only reads, so it writes no audit row and changes no lot or order. */
export class LineageRecallUseCase {
  /** `filterTrace` reduces the certificates of a trace to what the readers of the bundle may be signed. Optional for `drill` and `backward`; `bundle` refuses to run without it. */
  constructor(
    private readonly reader: LineageReader,
    private readonly traces: LotTraceRepository,
    private readonly filterTrace?: (trace: LotTraceData, htxCode: string) => Promise<LotTraceData>,
  ) {}

  async drill(caller: Caller, root: { kind: LineageRootKind; code: string }): Promise<RecallDrillReport> {
    const started = performance.now()
    const data = await this.reader.load(caller.htxProfileId)
    const masked = SEES_RETAIL_NAMES.has(caller.role)
      ? data
      : { ...data, order_lines: data.order_lines.map(l => (l.kind === 'RETAIL' ? { ...l, recipient: MASKED_RETAIL_LABEL } : l)) }
    const report = buildRecallDrill(root, masked, DEFAULT_MAX_DEPTH)
    if (!report) throw new NotFoundError('Không tìm thấy mã cần truy vết.')
    return { ...report, elapsed_ms: Math.round(performance.now() - started) }
  }

  /** The lot's origin, read only: batches, tickets, crop cycles and journal entries, each with its audit proof. It holds no retail names, so every role that may drill sees the same trace. */
  async backward(caller: Caller, lotCode: string): Promise<BackwardTrace & { audit: { with_proof: number; total: number } }> {
    const started = performance.now()
    const data = await this.reader.loadBackward(caller.htxProfileId, lotCode)
    if (!data) throw new NotFoundError('Không tìm thấy lô hàng.')
    const trace = buildBackwardTrace(data, BACKWARD_MAX_DEPTH)
    return { ...trace, elapsed_ms: Math.round(performance.now() - started), audit: countProofs(trace.root) }
  }

  async bundle(caller: Caller, lotCode: string): Promise<SignedLotEvidenceBundle> {
    // The bundle leaves the cooperative: a caller must choose its certificate filter, so a forgotten one cannot fail open.
    if (!this.filterTrace) throw new Error('LineageRecallUseCase.bundle needs a certificate filter: pass filterTrace to the constructor')
    // The tenant check comes first: the trace reader itself is not scoped to a cooperative.
    if (!(await this.reader.lotExists(caller.htxProfileId, lotCode))) throw new NotFoundError('Không tìm thấy lô hàng.')
    const [trace, head, showNames] = await Promise.all([this.traces.getLotByCode(lotCode), this.reader.auditChainHead(), this.reader.publicShowNames(caller.htxProfileId)])
    if (!trace) throw new NotFoundError('Không tìm thấy lô hàng.')
    // The same rule as the public page: the file leaves the system, so it hides names as the page does and keeps only the certificates
    // the public may be signed. Redacted and filtered before signing, so the signature covers what is shipped.
    const shipped = publicView(await this.filterTrace(trace, caller.htxCode), showNames)
    return signEvidenceBundle({ schema: 'opentea.evidence.v1', generated_at: new Date().toISOString(), htx_code: caller.htxCode, lot_code: lotCode, audit_chain_head: head, trace: shipped })
  }
}
