// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useId } from 'react'
import { HANDOVER_REASON_CODES, type HandoverReasonCode } from '@/domain/agent/ports/StaffTaskRepository'
import { HANDOVER_REASON_LABEL } from './task-format'
import styles from './staff-tasks.module.css'

/** The fixed reason for a handover (WP05-04): one radio of the five codes, no free text, nothing chosen by default. */
export function HandoverReasonField({ value, onChange }: { value: HandoverReasonCode | ''; onChange: (code: HandoverReasonCode) => void }) {
  const name = useId()
  return (
    <fieldset className={styles.reasonGroup}>
      <legend className={styles.reasonLegend}>Lý do giao lại</legend>
      {HANDOVER_REASON_CODES.map((code) => (
        <label key={code} className={styles.choice}>
          <input type="radio" name={name} value={code} required checked={value === code} onChange={() => onChange(code)} />
          <span>{HANDOVER_REASON_LABEL[code]}</span>
        </label>
      ))}
    </fieldset>
  )
}
