// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { DRAFT_ONLY_SENTENCE, opLabel } from './labels'
import styles from './WorkflowRuns.module.css'

type App = {
  appId: string
  appName: string
  appVersion: string
  enabled: boolean
  workflows: { name: string; file: string; on: string | null; ops: string[] }[]
}

/** The workflows the installed apps declare. Read only: this page imports, publishes and activates nothing. */
export function WorkflowInventory({ items }: { items: App[] }) {
  return (
    <section className={styles.section} aria-labelledby="workflow-inventory">
      <h2 id="workflow-inventory" className={styles.sectionTitle}>Workflow đã cài</h2>
      <p className={styles.notice}>{DRAFT_ONLY_SENTENCE}</p>
      {items.length === 0 ? (
        <p className={styles.empty}>Chưa có mini-app nào khai báo workflow.</p>
      ) : (
        items.map((app) => (
          <div key={app.appId} className={styles.trace}>
            <h3 className={styles.sectionTitle}>{app.appName}</h3>
            <p className={styles.hint}>Phiên bản {app.appVersion} · {app.enabled ? 'Đang bật' : 'Đang tắt'}</p>
            {app.workflows.length === 0 ? (
              <p className={styles.empty}>Không khai báo workflow nào.</p>
            ) : (
              <ul className={styles.trace}>
                {app.workflows.map((workflow) => (
                  <li key={workflow.name} className={styles.traceItem}>
                    <span className={styles.mono}>{workflow.name}</span>
                    <span>Tệp {workflow.file} · khi {workflow.on ?? '—'} · việc: {workflow.ops.map(opLabel).join(', ') || '—'}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))
      )}
    </section>
  )
}
