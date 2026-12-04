// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import Link from 'next/link'
import { DataQualityBadge } from './DataQualityBadge'
import styles from './data-quality.module.css'
import type { FigureView } from './types'

/** The address of one figure's drill-through: the page reads the selection from it, so nothing is kept on the client. */
export const figureHref = (figure: FigureView) =>
  `/manager/data-quality?${new URLSearchParams({ metric: figure.metric_id, version: String(figure.version), scope: figure.scope }).toString()}`

/** Every figure with its quality badge. Only a figure that has a published row links to its lineage; the rest have nothing to show there. */
export function MetricFigureList({ figures }: { figures: FigureView[] }) {
  return (
    <ul className={styles.list} aria-label="Các số đã ghi vào sổ chỉ số">
      {figures.map((figure) => {
        const body = (
          <>
            <h3 className={styles.name}>{figure.metric_id}</h3>
            <p className={styles.source}>{figure.badge.source}</p>
            <DataQualityBadge figure={figure} />
          </>
        )
        return (
          <li key={`${figure.metric_id}@${figure.version}|${figure.scope}`} className={styles.item}>
            {figure.published ? <Link href={figureHref(figure)} className={styles.card}>{body}</Link> : <div className={styles.card}>{body}</div>}
          </li>
        )
      })}
    </ul>
  )
}
