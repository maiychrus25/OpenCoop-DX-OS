// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

'use client'

import React from 'react'

export type WorkspaceIconName =
  | 'grid'
  | 'chat'
  | 'panels'
  | 'focus'
  | 'files'
  | 'folder'
  | 'users'
  | 'sparkles'
  | 'store'
  | 'note'
  | 'search'
  | 'chevron'
  | 'check'
  | 'leaf'
  | 'fish'
  | 'clock'
  | 'file'
  | 'more'
  | 'x'
  | 'calendar'
  | 'shield'
  | 'lock'
  | 'unlock'
  | 'download'
  | 'bell'
  | 'sliders'
  | 'sun'
  | 'moon'
  | 'monitor'
  | 'building'
  | 'keyboard'
  | 'minimize'
  | 'maximize'
  | 'restore'
  | 'settings'
  | 'layout'
  | 'plus'
  | 'list'

export interface WorkspaceIconProps {
  name: WorkspaceIconName
  size?: number
  className?: string
}

export const WorkspaceIcon: React.FC<WorkspaceIconProps> = ({ name, size = 20, className }) => {
  const renderPaths = () => {
    switch (name) {
      case 'chat':
        return <path d="M20.5 11.5a8.5 8.5 0 0 1-8.5 8.5 8.4 8.4 0 0 1-3.4-.7L4 21l1.7-4.5a8.5 8.5 0 1 1 14.8-5Z" />
      case 'grid':
        return (
          <>
            <rect x="3" y="3" width="7" height="7" rx="1.6" />
            <rect x="14" y="3" width="7" height="7" rx="1.6" />
            <rect x="3" y="14" width="7" height="7" rx="1.6" />
            <rect x="14" y="14" width="7" height="7" rx="1.6" />
          </>
        )
      case 'panels':
        return (
          <>
            <rect x="3" y="4" width="18" height="16" rx="3" />
            <path d="M3 9h18M9 9v11" />
          </>
        )
      case 'focus':
        return (
          <>
            <path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3" />
            <circle cx="12" cy="12" r="3.5" />
          </>
        )
      case 'files':
        return (
          <>
            <path d="M3 8V6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8Z" />
            <path d="M3 10h18" />
          </>
        )
      case 'folder':
        return <path d="M3 8V6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8Z" />
      case 'users':
        return (
          <>
            <circle cx="9" cy="8" r="3" />
            <path d="M3 20v-2a6 6 0 0 1 12 0v2M16 4a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 4v2" />
          </>
        )
      case 'sparkles':
        return <path d="m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4L12 3ZM20 2v4m-2-2h4M3 19v3m-1.5-1.5h3" />
      case 'store':
        return <path d="M4 10v10h16V10M3 4h18l1 6a4 4 0 0 1-5-1 3 3 0 0 1-5 0 3 3 0 0 1-5 0 4 4 0 0 1-5 1l1-6ZM9 20v-6h6v6" />
      case 'note':
        return (
          <>
            <rect x="4" y="3" width="16" height="18" rx="3" />
            <path d="M8 8h8M8 12h8M8 16h5" />
          </>
        )
      case 'search':
        return (
          <>
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="m16 16 4 4" />
          </>
        )
      case 'chevron':
        return <path d="m7 10 5 5 5-5" />
      case 'check':
        return <path d="m5 12 4 4L19 6" />
      case 'leaf':
        return <path d="M20 3s-7-1-12 3c-5 4-5 9-2 12s8 2 11-2c4-5 3-13 3-13ZM4 21l10-11" />
      case 'fish':
        return (
          <>
            <path d="M19 12c-4-7-10-7-14-2l-3-3v10l3-3c4 5 10 5 14-2ZM19 12l3-3v6l-3-3Z" />
            <circle cx="14" cy="11" r=".6" fill="currentColor" />
          </>
        )
      case 'clock':
        return (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </>
        )
      case 'file':
        return <path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10l-7-7ZM13 3v7h7M8 14h8m-8 3h5" />
      case 'more':
        return (
          <>
            <circle cx="5" cy="12" r="1" fill="currentColor" />
            <circle cx="12" cy="12" r="1" fill="currentColor" />
            <circle cx="19" cy="12" r="1" fill="currentColor" />
          </>
        )
      case 'x':
        return <path d="m6 6 12 12M6 18 18 6" />
      case 'calendar':
        return (
          <>
            <rect x="3" y="5" width="18" height="16" rx="3" />
            <path d="M7 3v4m10-4v4M3 11h18m-13 4h2m4 0h2m-8 3h2" />
          </>
        )
      case 'shield':
        return (
          <>
            <path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z" />
            <path d="m8 12 3 3 5-6" />
          </>
        )
      case 'lock':
        return (
          <>
            <rect x="5" y="10" width="14" height="11" rx="2" />
            <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
          </>
        )
      case 'unlock':
        return (
          <>
            <rect x="5" y="10" width="14" height="11" rx="2" />
            <path d="M8 10V7a4 4 0 0 1 7.5-2M12 14v3" />
          </>
        )
      case 'download':
        return <path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4" />
      case 'bell':
        return <path d="M18 8a6 6 0 0 0-12 0c0 8-3 8-3 10h18c0-2-3-2-3-10ZM9 21h6" />
      case 'sliders':
        return (
          <>
            <path d="M4 7h7m6 0h3M4 17h3m6 0h7" />
            <circle cx="14" cy="7" r="3" />
            <circle cx="10" cy="17" r="3" />
          </>
        )
      case 'sun':
        return (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1" />
          </>
        )
      case 'moon':
        return <path d="M20 15a9 9 0 0 1-11-11 9 9 0 1 0 11 11Z" />
      case 'monitor':
        return (
          <>
            <rect x="3" y="3" width="18" height="13" rx="2" />
            <path d="M8 21h8m-4-5v5" />
          </>
        )
      case 'building':
        return <path d="m3 9 9-6 9 6H3Zm2 0v11m5-11v11m4-11v11m5-11v11M3 21h18" />
      case 'keyboard':
        return (
          <>
            <rect x="2" y="5" width="20" height="14" rx="3" />
            <path d="M6 9h1m4 0h1m4 0h1M6 12h1m4 0h1m4 0h1M7 15h10" />
          </>
        )
      case 'minimize':
        return <path d="M5 15h14" />
      case 'maximize':
        return <rect x="5" y="5" width="14" height="14" rx="1.5" />
      case 'restore':
        return (
          <>
            <path d="M9 5V3h12v12h-2" />
            <rect x="3" y="9" width="12" height="12" rx="1.5" />
          </>
        )
      case 'settings':
        return (
          <>
            <path d="m9 3-.7 3-3 1-2 3 2 2-.2 3 2 3 3-.2 2 2 3-1 1-3 3-.7V9l-3-.7-1-3-3-2-2 2L9 3Z" />
            <circle cx="12" cy="12" r="3" />
          </>
        )
      case 'layout':
        return (
          <>
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M3 10h18m-12 0v10" />
          </>
        )
      case 'plus':
        return <path d="M12 5v14M5 12h14" />
      case 'list':
        return <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    }
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {renderPaths()}
    </svg>
  )
}
