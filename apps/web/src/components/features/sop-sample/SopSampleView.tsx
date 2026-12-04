// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import Link from 'next/link'
import { BookOpen } from 'lucide-react'
import { AlertBar } from '@/components/ui/AlertBar'
import { PageHeader } from '@/components/ui/PageHeader'
import type { PlaybookSopVersion } from '@/domain/playbook/digital-playbook'
import styles from './sop-sample.module.css'

const SAMPLE_BANNER = 'Quy trình mẫu (dữ liệu minh hoạ). Chưa phải quy trình chính thức của hợp tác xã.'

/** One sample SOP, read-only. It never shows the feedback prompt and collects nothing. */
export function SopSampleView({ sop, backHref }: { sop: PlaybookSopVersion; backHref: string }) {
  return (
    <article className={styles.page}>
      <Link href={backHref} className={styles.back}>Quay lại Việc của tôi</Link>
      {sop.dataStatus !== 'real' && <AlertBar>{SAMPLE_BANNER}</AlertBar>}
      <PageHeader icon={<BookOpen size={28} />} title={sop.titleVi} description={sop.summaryVi} />
      <section className={styles.section} aria-labelledby="sop-steps">
        <h2 id="sop-steps" className={styles.heading}>Các bước</h2>
        <ol className={styles.steps}>
          {sop.stepsVi.map((step) => <li key={step}>{step}</li>)}
        </ol>
      </section>
      <section className={styles.section} aria-labelledby="sop-exceptions">
        <h2 id="sop-exceptions" className={styles.heading}>Ngoại lệ thường gặp</h2>
        {sop.exceptionsFaqVi.map((item) => (
          <div key={item.questionVi} className={styles.faq}>
            <h3 className={styles.question}>{item.questionVi}</h3>
            <p className={styles.answer}>{item.actionVi}</p>
          </div>
        ))}
      </section>
      <p className={styles.version}>Phiên bản {sop.version}</p>
    </article>
  )
}
