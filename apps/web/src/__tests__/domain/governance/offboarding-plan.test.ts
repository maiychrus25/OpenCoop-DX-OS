/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import {
  buildOffboardingPlan,
  DEFAULT_PILOT_REVOCATION_TARGET_SECONDS,
  evaluateRevocationTarget,
  OFFBOARDING_REVOCATION_SURFACES,
  OffboardingApprovalError,
  OrphanTaskHandoffError,
  type OffboardingRequest,
} from '@/domain/governance/offboarding-plan'

describe('OffboardingPlan domain invariants (WP23-03 / QA-PF-65, QA-PF-67)', () => {
  const baseRequest: OffboardingRequest = {
    htxId: 'sbx_tea_01',
    targetScope: 'user',
    subjectId: 'user-officer-01',
    ownerHandoffUserId: 'user-manager-01',
    requestedBy: 'user-manager-01',
    approvedBy: 'security-lead-01',
    activeTaskIds: ['task-101', 'task-102'],
    activeLegalHold: false,
    dataStatus: 'synthetic',
  }

  test('rejects empty approvedBy or requestedBy with OffboardingApprovalError', () => {
    expect(() =>
      buildOffboardingPlan({ ...baseRequest, approvedBy: '' }),
    ).toThrow(OffboardingApprovalError)

    expect(() =>
      buildOffboardingPlan({ ...baseRequest, requestedBy: '   ' }),
    ).toThrow(OffboardingApprovalError)
  })

  test('rejects active tasks without valid distinct ownerHandoffUserId (OrphanTaskHandoffError)', () => {
    expect(() =>
      buildOffboardingPlan({ ...baseRequest, ownerHandoffUserId: null }),
    ).toThrow(OrphanTaskHandoffError)

    expect(() =>
      buildOffboardingPlan({ ...baseRequest, ownerHandoffUserId: '  ' }),
    ).toThrow(OrphanTaskHandoffError)

    expect(() =>
      buildOffboardingPlan({ ...baseRequest, ownerHandoffUserId: baseRequest.subjectId }),
    ).toThrow(OrphanTaskHandoffError)
  })

  test('allows empty ownerHandoffUserId when activeTaskIds is empty', () => {
    const plan = buildOffboardingPlan({
      ...baseRequest,
      activeTaskIds: [],
      ownerHandoffUserId: null,
    })

    expect(plan.orphanTasksRemaining).toBe(0)
    expect(plan.handedOffTaskIds).toEqual([])
    expect(plan.revokedSurfaces).toEqual(OFFBOARDING_REVOCATION_SURFACES)
  })

  test('builds ordered revocation steps across all 5 canonical surfaces', () => {
    const plan = buildOffboardingPlan(baseRequest)

    expect(plan.revokedSurfaces).toEqual([
      'keycloak_sessions_and_tokens',
      'messaging_channels_telegram_zalo',
      'plugin_enablements_and_webhooks',
      'ai_agent_schedules_and_autopilot',
      'task_and_step_owner_handoff',
    ])
    expect(plan.steps).toHaveLength(5)
    expect(plan.steps.map((step) => step.order)).toEqual([1, 2, 3, 4, 5])
    expect(plan.steps.map((step) => step.surface)).toEqual(OFFBOARDING_REVOCATION_SURFACES)
    expect(plan.steps.every((step) => step.executeImmediately)).toBe(true)
    expect(plan.handedOffTaskIds).toEqual(['task-101', 'task-102'])
    expect(plan.orphanTasksRemaining).toBe(0)
    expect(plan.dataRetentionAction).toBe('standard_retention_schedule')
    expect(plan.targetClassification).toBe('pilot_reference_target_not_sla')
  })

  test('revokes all 5 access surfaces immediately while preserving data under activeLegalHold', () => {
    const plan = buildOffboardingPlan({
      ...baseRequest,
      targetScope: 'tenant',
      subjectId: 'sbx_tea_01',
      activeLegalHold: true,
    })

    expect(plan.activeLegalHold).toBe(true)
    expect(plan.dataRetentionAction).toBe('preserve_under_legal_hold')
    expect(plan.allowDataPurge).toBe(false)
    expect(plan.revokedSurfaces).toEqual(OFFBOARDING_REVOCATION_SURFACES)
    expect(plan.steps.every((step) => step.executeImmediately)).toBe(true)
    expect(plan.orphanTasksRemaining).toBe(0)
  })

  test('defaults dataStatus to insufficient_evidence when omitted (PO Principle 9)', () => {
    const { dataStatus: _ignored, ...withoutStatus } = baseRequest
    const plan = buildOffboardingPlan(withoutStatus)
    expect(plan.dataStatus).toBe('insufficient_evidence')
  })
})

describe('evaluateRevocationTarget', () => {
  test('marks elapsed time within pilot target and classifies as pilot_reference_target_not_sla', () => {
    const startedAt = new Date('2026-12-04T01:00:00Z')
    const completedAt = new Date('2026-12-04T01:05:30Z')

    const result = evaluateRevocationTarget(startedAt, completedAt)
    expect(result).toEqual({
      elapsedSeconds: 330,
      pilotTargetSeconds: DEFAULT_PILOT_REVOCATION_TARGET_SECONDS,
      withinPilotTarget: true,
      targetClassification: 'pilot_reference_target_not_sla',
    })
  })

  test('marks withinPilotTarget false when exceeding custom pilotTargetSeconds', () => {
    const startedAt = new Date('2026-12-04T01:00:00Z')
    const completedAt = new Date('2026-12-04T01:20:00Z')

    const result = evaluateRevocationTarget(startedAt, completedAt, 900)
    expect(result).toEqual({
      elapsedSeconds: 1200,
      pilotTargetSeconds: 900,
      withinPilotTarget: false,
      targetClassification: 'pilot_reference_target_not_sla',
    })
  })

  test('rejects completedAt earlier than startedAt', () => {
    const startedAt = new Date('2026-12-04T01:10:00Z')
    const completedAt = new Date('2026-12-04T01:00:00Z')

    expect(() => evaluateRevocationTarget(startedAt, completedAt)).toThrow()
  })
})
