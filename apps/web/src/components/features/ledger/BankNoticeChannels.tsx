// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { Check } from 'lucide-react'
import kit from '@/components/features/farmer-web/kit.module.css'
import { BANK_NOTICE_CHANNELS, BANK_NOTICE_LIVE_CHANNELS, type BankNoticeChannel } from '@/domain/ledger/notice-channels'
import styles from './ledger.module.css'

/** `on` marks a channel that is used; `text` is the state shown for it (the reason when it is off). */
export interface BankNoticeChannelState { on: boolean; text: string }

const LABELS: Record<BankNoticeChannel, string> = {
  in_app: 'Ứng dụng',
  telegram: 'Telegram',
  zalo: 'Zalo',
  mobile_push: 'App di động',
}
const PLANNED = 'Sắp có'
const LIVE: readonly string[] = BANK_NOTICE_LIVE_CHANNELS

/** The four channels of the bank change alert. A channel that is not live yet is always shown as planned. */
export function BankNoticeChannels({ states }: { states: Partial<Record<BankNoticeChannel, BankNoticeChannelState>> }) {
  return (
    <ul className={styles.channels}>
      {BANK_NOTICE_CHANNELS.map(id => {
        const live = LIVE.includes(id)
        const state = live ? states[id] : undefined
        const on = state?.on === true
        const text = live ? state?.text : PLANNED
        return (
          <li key={id} className={styles.channel}>
            <span className={styles.channelName}>{LABELS[id]}</span>
            {text && (
              <span className={`${kit.tag} ${styles.channelState} ${on ? kit.ok : kit.mu}`}>
                {on && <Check size={14} aria-hidden="true" />}{text}
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
