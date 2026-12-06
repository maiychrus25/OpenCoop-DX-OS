// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

export const BANK_NOTICE_CHANNELS = ['in_app', 'telegram', 'zalo', 'mobile_push'] as const
export type BankNoticeChannel = (typeof BANK_NOTICE_CHANNELS)[number]
/** The channels that can appear in `notice_channels` today. */
export const BANK_NOTICE_LIVE_CHANNELS = ['in_app', 'telegram'] as const
