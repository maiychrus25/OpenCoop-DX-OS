// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React, { useId, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { TAG_MAX, TAGS_MAX, isTagValid } from './quick-notes-format'
import styles from './quick-notes.module.css'

interface Props {
  tags: string[]
  onChange: (tags: string[]) => void
}

/** Optional labels as plain-text chips: Enter or "Thêm nhãn" adds one, each chip has its own remove button. */
export function TagField({ tags, onChange }: Props) {
  const inputId = useId()
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')

  function add() {
    const tag = draft.trim()
    if (!tag) return
    if (tags.length >= TAGS_MAX) return setError(`Tối đa ${TAGS_MAX} nhãn.`)
    if (!isTagValid(tag)) return setError(`Mỗi nhãn có từ 1 đến ${TAG_MAX} ký tự.`)
    onChange([...tags, tag])
    setDraft('')
    setError('')
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return
    // Enter adds the label; it must not submit the note form around this field.
    event.preventDefault()
    add()
  }

  return (
    <div className={styles.tagField}>
      <label className={styles.label} htmlFor={inputId}>
        Nhãn (không bắt buộc, tối đa {TAGS_MAX} nhãn)
      </label>
      {tags.length > 0 && (
        <ul className={styles.chips} aria-label="Nhãn đã thêm">
          {tags.map((tag, index) => (
            <li key={`${tag}-${index}`} className={styles.chip}>
              <span>{tag}</span>
              <button
                type="button"
                className={styles.chipRemove}
                aria-label={`Bỏ nhãn ${tag}`}
                onClick={() => onChange(tags.filter((_, i) => i !== index))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className={styles.tagInputRow}>
        <input
          id={inputId}
          className={styles.input}
          value={draft}
          maxLength={TAG_MAX * 4}
          aria-invalid={!!error}
          aria-describedby={error ? `${inputId}-error` : undefined}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <Button variant="secondary" size="md" className={styles.touch} onClick={add} disabled={!draft.trim()}>
          Thêm nhãn
        </Button>
      </div>
      <p className={styles.hint}>Mỗi nhãn từ 1 đến {TAG_MAX} ký tự.</p>
      {error && <p id={`${inputId}-error`} role="alert" className={styles.error}>{error}</p>}
    </div>
  )
}
