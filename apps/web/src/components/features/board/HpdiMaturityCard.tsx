// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useState } from 'react'
import type { HpdiMaturityView, HpdiShare } from '@/domain/hpdi/hpdi-maturity'
import { BoardBlock } from './BoardBlock'
import styles from './board.module.css'

const SIZE = 260
const CENTER = SIZE / 2
const RADIUS = 80
// H at the top, then P, D and I clockwise; the scale runs 0 to 100% on every axis.
const DIRECTIONS: Record<HpdiShare['space'], [number, number]> = { H: [0, -1], P: [1, 0], D: [0, 1], I: [-1, 0] }
const point = (space: HpdiShare['space'], fraction: number) =>
  `${CENTER + DIRECTIONS[space][0] * RADIUS * fraction},${CENTER + DIRECTIONS[space][1] * RADIUS * fraction}`
const viPercent = (n: number) => `${n}`.replace('.', ',')
const SPACES: HpdiShare['space'][] = ['H', 'P', 'D', 'I']

/** Plain SVG radar of the four shares; the same figures are in the aria-label and the legend below it. */
function ShareRadar({ shares }: { shares: HpdiShare[] }) {
  const label = `Cơ cấu H-P-D-I: ${shares.map(s => `${s.space} ${viPercent(s.percent)}%`).join(', ')}`
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${SIZE} ${SIZE}`} className={styles.radar}>
      {[0.25, 0.5, 0.75, 1].map(ring => (
        <polygon key={ring} points={SPACES.map(sp => point(sp, ring)).join(' ')} className={styles.radarRing} />
      ))}
      {SPACES.map(sp => (
        <line key={sp} x1={CENTER} y1={CENTER} x2={point(sp, 1).split(',')[0]} y2={point(sp, 1).split(',')[1]} className={styles.radarRing} />
      ))}
      <polygon points={shares.map(s => point(s.space, s.percent / 100)).join(' ')} className={styles.radarShape} />
      {shares.map(s => {
        const [x, y] = point(s.space, 1.28).split(',').map(Number)
        return <text key={s.space} x={x} y={y} textAnchor="middle" dominantBaseline="middle" className={styles.radarLabel}>{s.space} {viPercent(s.percent)}%</text>
      })}
    </svg>
  )
}

interface Props {
  /** Null when the figures failed to load. */
  hpdi: HpdiMaturityView | null
  interactive?: boolean
  /** Set while the HPDI-Mini switch is on: the tea card is named as the tea figures, so it is not read as HPDI-Mini. */
  legacyNamed?: boolean
}

/** Below the six blocks: a self-assessment of the four H-P-D-I spaces, with what each figure is computed from. */
export function HpdiMaturityCard({ hpdi, interactive = false, legacyNamed = false }: Props) {
  const [axis, setAxis] = useState<HpdiShare['space'] | null>(null)
  return (
    <div className={styles.wide}>
      <BoardBlock title={legacyNamed ? 'Chỉ số vận hành chè (H-P-D-I)' : 'Mức trưởng thành H-P-D-I'} failedText={hpdi ? undefined : 'Chưa tải được chỉ số trưởng thành.'}>
        {hpdi && (
          <>
            <p className={styles.muted}>Chỉ số tự đánh giá, tính từ dữ liệu của HTX</p>
            {legacyNamed && <p className={styles.muted}>Tính từ nghiệp vụ chè, không phải HPDI-Mini</p>}
            {!hpdi.ready ? (
              <p role="status" className={styles.line}>{hpdi.nextStepVi}</p>
            ) : (
              <>
                <p className={styles.bigValue}>{hpdi.overall === null ? 'Chưa đủ dữ liệu để tính' : <>{hpdi.overall}<span className={styles.unit}> / 100</span></>}</p>
                {interactive && (
                  <div className={styles.hpdiFilters} role="group" aria-label="Lọc theo trục H-P-D-I">
                    <button type="button" aria-pressed={axis === null} onClick={() => setAxis(null)}>Toàn cảnh</button>
                    {hpdi.spaces.map((space) => (
                      <button key={space.space} type="button" aria-pressed={axis === space.space} onClick={() => setAxis(space.space)}>
                        {space.space} · {space.nameVi}
                      </button>
                    ))}
                  </div>
                )}
                <div className={interactive && hpdi.shares ? styles.hpdiOverview : styles.hpdiEvidence}>
                  {hpdi.shares && <ShareRadar shares={hpdi.shares} />}
                  <div className={styles.hpdiEvidence}>
                    <ul className={interactive ? `${styles.list} ${styles.hpdiAxisCards}` : styles.list}>
                      {hpdi.spaces.filter((space) => axis === null || space.space === axis).map(space => (
                        <li key={space.space} className={styles.hpdiSpace}>
                          <div className={styles.row}>
                            <span>{space.space} · {space.nameVi}</span>
                            <strong>{space.score === null ? 'Chưa đủ dữ liệu để tính' : `${space.score} / 100`}</strong>
                          </div>
                          {interactive && space.score !== null && (
                            <meter className={styles.hpdiMeter} min={0} max={100} value={space.score} aria-label={space.nameVi} />
                          )}
                          <ul className={styles.hpdiMetrics}>
                            {space.metrics.map(m => (
                              <li key={m.labelVi} className={styles.muted}>
                                {m.labelVi}: {m.value === null ? 'chưa tính được' : `${m.value}%`} ({m.basisVi})
                              </li>
                            ))}
                          </ul>
                        </li>
                      ))}
                    </ul>
                    {hpdi.shares && (
                      <>
                        <ul className={styles.list}>
                          {hpdi.shares.filter((share) => axis === null || share.space === axis).map(share => (
                            <li key={share.space} className={styles.hpdiSpace}>
                              <div className={styles.row}>
                                <span>{share.space} · {share.nameVi}</span>
                                <strong>{viPercent(share.percent)}%</strong>
                              </div>
                              <p className={styles.muted}>{share.sourceVi}</p>
                            </li>
                          ))}
                        </ul>
                        <p className={styles.muted}>Cơ cấu H-P-D-I tính từ dữ liệu thật (P, D, I tối đa 30% mỗi trục; H là phần còn lại)</p>
                      </>
                    )}
                  </div>
                </div>
                {hpdi.nextStepVi && <p className={styles.muted}>{hpdi.nextStepVi}</p>}
              </>
            )}
          </>
        )}
      </BoardBlock>
    </div>
  )
}
