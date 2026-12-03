// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import Link from 'next/link'
import { Bot, ClipboardCheck, ListTree, MessagesSquare, Settings, Shapes, Workflow } from 'lucide-react'
import styles from './AgentNavigation.module.css'

interface AgentNavigationProps {
  role: 'manager' | 'officer'
  active: 'inbox' | 'settings' | 'events' | 'workflows' | 'workshop' | 'conversations'
}

export function AgentNavigation({ role, active }: AgentNavigationProps) {
  return (
    <nav className={styles.nav} aria-label="Công cụ AI">
      <Link href={`/${role}/ai`} aria-current={active === 'inbox' ? 'page' : undefined}>
        <ClipboardCheck size={17} aria-hidden="true" /> Đề xuất
      </Link>
      <Link href={`/${role}/ai/settings`} aria-current={active === 'settings' ? 'page' : undefined}>
        <Settings size={17} aria-hidden="true" /> Tự động hóa và cài đặt
      </Link>
      <Link href={`/${role}/chat`}>
        <Bot size={17} aria-hidden="true" /> Trợ lý AI
      </Link>
      <Link href={`/${role}/conversations`} aria-current={active === 'conversations' ? 'page' : undefined}>
        <MessagesSquare size={17} aria-hidden="true" /> Hội thoại khách
      </Link>
      {role === 'manager' && (
        <Link href="/manager/ai/events" aria-current={active === 'events' ? 'page' : undefined}>
          <ListTree size={17} aria-hidden="true" /> Sự kiện
        </Link>
      )}
      {role === 'manager' && (
        <Link href="/manager/ai/workflows" aria-current={active === 'workflows' ? 'page' : undefined}>
          <Workflow size={17} aria-hidden="true" /> Sơ đồ workflow
        </Link>
      )}
      {role === 'manager' && (
        <Link href="/manager/ai/apps" aria-current={active === 'workshop' ? 'page' : undefined}>
          <Shapes size={17} aria-hidden="true" /> Xưởng mini-app
        </Link>
      )}
    </nav>
  )
}
