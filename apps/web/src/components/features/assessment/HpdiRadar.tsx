// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { HPDI_RADAR_AXIS_MAX } from '@/domain/hpdi/hpdi-mini'
import styles from './assessment.module.css'

type Axis = 'H' | 'P' | 'D' | 'I'

const SIZE = 260
const CENTER = SIZE / 2
const RADIUS = 80
// Clockwise from the top: H top, D right, I bottom, P left. The polygon keeps this order so it never crosses itself.
const CLOCKWISE: Axis[] = ['H', 'D', 'I', 'P']
const DIRECTIONS: Record<Axis, [number, number]> = { H: [0, -1], D: [1, 0], I: [0, 1], P: [-1, 0] }
const RINGS = [0.25, 0.5, 0.75, 1]
const LABEL_ANCHOR: Record<Axis, 'middle' | 'start' | 'end'> = { H: 'middle', D: 'start', I: 'middle', P: 'end' }

const clamp = (value: number) => Math.min(1, Math.max(0, value))
/** A point on an axis; `fraction` is a share of that axis's ceiling (value / ceiling). */
const point = (axis: Axis, fraction: number): [number, number] => [
  CENTER + DIRECTIONS[axis][0] * RADIUS * fraction,
  CENTER + DIRECTIONS[axis][1] * RADIUS * fraction,
]
const toPoints = (points: [number, number][]) => points.map(([x, y]) => `${x},${y}`).join(' ')

/** Four-axis radar of the HPDI-Mini scores. The numbers are in the labels, the aria-label and the legend, never colour alone. */
export function HpdiRadar({ radii, scores }: { radii: Record<Axis, number>; scores: Record<Axis, number> }) {
  const ariaLabel = `Radar HPDI-Mini: ${CLOCKWISE.map(axis => `${axis} ${scores[axis]} trên ${HPDI_RADAR_AXIS_MAX[axis]}`).join(', ')}`
  return (
    <div className={styles.radarWrap}>
      <svg role="img" aria-label={ariaLabel} viewBox={`0 0 ${SIZE} ${SIZE}`} className={styles.radar}>
        {RINGS.map(ring => (
          <polygon key={ring} points={toPoints(CLOCKWISE.map(axis => point(axis, ring)))} className={styles.radarRing} />
        ))}
        {CLOCKWISE.map(axis => {
          const [x, y] = point(axis, 1)
          return <line key={axis} x1={CENTER} y1={CENTER} x2={x} y2={y} className={styles.radarRing} />
        })}
        <polygon points={toPoints(CLOCKWISE.map(axis => point(axis, clamp(radii[axis]))))} className={styles.radarShape} />
        {CLOCKWISE.map(axis => {
          const [x, y] = point(axis, clamp(radii[axis]))
          return <circle key={axis} cx={x} cy={y} r={3.5} className={styles.radarDot} />
        })}
        {CLOCKWISE.map(axis => {
          const [x, y] = point(axis, 1.22)
          return (
            <text key={axis} x={x} y={y} textAnchor={LABEL_ANCHOR[axis]} dominantBaseline="middle" className={styles.radarLabel}>
              {`${axis} ${scores[axis]}`}
            </text>
          )
        })}
      </svg>
      <ul className={styles.legend} aria-label="Điểm HPDI-Mini theo trục">
        {CLOCKWISE.map(axis => (
          <li key={axis}>{`${axis}: ${scores[axis]} (trục tối đa ${HPDI_RADAR_AXIS_MAX[axis]})`}</li>
        ))}
      </ul>
    </div>
  )
}
