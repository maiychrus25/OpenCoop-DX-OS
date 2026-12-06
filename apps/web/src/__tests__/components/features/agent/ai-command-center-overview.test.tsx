/**
 * @jest-environment jsdom
 */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import React from 'react'
import { render, screen } from '@testing-library/react'
import { AiCommandCenterOverview } from '@/components/features/agent/AiCommandCenterOverview'
import { AGENT_REGISTRY } from '@/domain/agent/agent-registry'

describe('AiCommandCenterOverview', () => {
  it('renders the 4 governance KPI cards and every registered 5-RO agent profile', () => {
    render(
      <AiCommandCenterOverview
        openProposals={3}
        autopilotEnabled={false}
        autopilotDailyCap={10}
        autopilotUnlockedCount={2}
        autopilotPendingCount={1}
        autopilotStopReason={null}
        monthlyBudget={{
          month: '2026-12',
          limit: 5000000,
          spent: 840000,
          reserved: 120000,
          level: 'ok',
        }}
        agents={AGENT_REGISTRY}
        workflowRunsHref="/manager/ai/workflow-runs"
        careQueueHref="/manager/care-queue"
      />,
    )

    expect(screen.getByRole('heading', { name: /Trung tâm điều hành AI/i })).toBeInTheDocument()
    expect(screen.getByText('3 đề xuất mở')).toBeInTheDocument()
    expect(screen.getByText('Khóa HITL 100%')).toBeInTheDocument()
    expect(screen.getByText('14 Agent chuẩn 5 RÕ')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Cấu hình & Phanh khẩn cấp' })).toHaveAttribute('href', '/manager/ai/settings')
    expect(screen.getByRole('link', { name: 'Nhật ký sự kiện' })).toHaveAttribute('href', '/manager/ai/events')
    expect(screen.getByRole('link', { name: 'Nhật ký thực thi' })).toHaveAttribute('href', '/manager/ai/workflow-runs')
    expect(screen.getByRole('link', { name: 'Phiếu chăm sóc' })).toHaveAttribute('href', '/manager/care-queue')

    for (const agent of AGENT_REGISTRY) {
      expect(screen.getByText(`${agent.agent}@${agent.profileVersion}`)).toBeInTheDocument()
    }
  })

  it('shows emergency brake reason when autopilot was stopped', () => {
    render(
      <AiCommandCenterOverview
        openProposals={0}
        autopilotEnabled={false}
        autopilotDailyCap={5}
        autopilotUnlockedCount={1}
        autopilotPendingCount={0}
        autopilotStopReason="emergency_brake"
        monthlyBudget={null}
        agents={AGENT_REGISTRY}
      />,
    )

    expect(screen.getByText('Phanh: emergency_brake')).toBeInTheDocument()
    expect(screen.getByText('Đã xử lý sạch hàng chờ')).toBeInTheDocument()
  })
})
