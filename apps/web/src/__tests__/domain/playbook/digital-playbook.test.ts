// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { ValidationError } from '@/domain/errors'
import {
  buildPlaybookFeedbackPayload,
  DIGITAL_PLAYBOOK_SOPS,
  getOnboardingChecklist,
  ONBOARDING_CHECKLISTS_BY_ROLE,
  PLAYBOOK_ROLES,
  type PlaybookSopVersion,
  PlaybookSopNotFoundError,
  resolveSopForWorkflowStep,
} from '@/domain/playbook/digital-playbook'

describe('digital-playbook (WP11-03 / PF-26, PF-57, PF-58)', () => {
  test('DIGITAL_PLAYBOOK_SOPS covers all 6 core pilot workflows with Vietnamese guidance and synthetic status', () => {
    const expectedStepCodes = [
      'weighing.leaf_receipt',
      'lot.qr_export',
      'payment.money_approval_stepup',
      'settlement.period_close_k3',
      'journal.daily_entry',
      'document.para_publish',
    ]

    for (const stepCode of expectedStepCodes) {
      const sop = resolveSopForWorkflowStep(stepCode, '1.0.0')
      expect(sop.version).toBe('1.0.0')
      expect(sop.stepsVi.length).toBeGreaterThanOrEqual(3)
      expect(sop.exceptionsFaqVi.length).toBeGreaterThanOrEqual(2)
      expect(sop.feedbackPromptVi.length).toBeGreaterThan(10)
      expect(sop.dataStatus).toBe('synthetic')
    }

    expect(DIGITAL_PLAYBOOK_SOPS).toHaveLength(6)
  })

  test('QA-PF-26: resolves exact pinned SOP version and throws PlaybookSopNotFoundError on unknown step or version', () => {
    const customCatalog: PlaybookSopVersion[] = [
      {
        ...DIGITAL_PLAYBOOK_SOPS[0],
        version: '1.0.0',
        titleVi: 'Bản cũ 1.0.0',
      },
      {
        ...DIGITAL_PLAYBOOK_SOPS[0],
        version: '1.1.0',
        titleVi: 'Bản mới 1.1.0',
      },
    ]

    expect(resolveSopForWorkflowStep('weighing.leaf_receipt', '1.0.0', customCatalog).titleVi).toBe(
      'Bản cũ 1.0.0',
    )
    expect(resolveSopForWorkflowStep('weighing.leaf_receipt', undefined, customCatalog).version).toBe(
      '1.1.0',
    )

    expect(() => resolveSopForWorkflowStep('weighing.leaf_receipt', '9.9.9')).toThrow(
      PlaybookSopNotFoundError,
    )
    expect(() => resolveSopForWorkflowStep('unknown.step_code')).toThrow(PlaybookSopNotFoundError)
  })

  test('QA-PF-57: returns Day-1 onboarding checklist for every role with valid linked SOPs', () => {
    expect(Object.keys(ONBOARDING_CHECKLISTS_BY_ROLE).sort()).toEqual(
      [...PLAYBOOK_ROLES].sort(),
    )

    for (const role of PLAYBOOK_ROLES) {
      const checklist = getOnboardingChecklist(role)
      expect(checklist.role).toBe(role)
      expect(checklist.items.length).toBeGreaterThanOrEqual(3)
      expect(checklist.dataStatus).toBe('synthetic')
      for (const item of checklist.items) {
        const linked = resolveSopForWorkflowStep(item.linkedWorkflowStepCode)
        expect(linked.sopId).toBe(item.linkedSopId)
        expect(item.requiresSandboxPractice).toBe(true)
        expect(item.expectedMinutes).toBeGreaterThan(0)
      }
    }

    expect(() => getOnboardingChecklist('guest' as never)).toThrow(ValidationError)
  })

  test('QA-PF-58: builds structured onboarding feedback payload measuring time, errors, and coach support', () => {
    const independent = buildPlaybookFeedbackPayload({
      sopId: 'SOP-SETTLEMENT-CLOSE-K3',
      sopVersion: '1.0.0',
      role: 'accountant',
      workflowStepCode: 'settlement.period_close_k3',
      htxProfileId: 'htx-tc-01',
      completionSeconds: 420,
      errorCount: 0,
      completedWithoutSupport: true,
      noteVi: '  Đã đối soát xong kỳ mẫu K=3.  ',
    })

    expect(independent).toEqual({
      sopId: 'SOP-SETTLEMENT-CLOSE-K3',
      sopVersion: '1.0.0',
      role: 'accountant',
      workflowStepCode: 'settlement.period_close_k3',
      htxProfileId: 'htx-tc-01',
      completionSeconds: 420,
      errorCount: 0,
      completedWithoutSupport: true,
      needsCoachFollowup: false,
      proficiencyStatus: 'independent',
      noteVi: 'Đã đối soát xong kỳ mẫu K=3.',
      dataStatus: 'synthetic',
    })

    const assisted = buildPlaybookFeedbackPayload({
      sopId: 'SOP-WEIGHING-RECEIPT',
      sopVersion: '1.0.0',
      role: 'officer',
      workflowStepCode: 'weighing.leaf_receipt',
      htxProfileId: 'htx-tc-01',
      completionSeconds: 900,
      errorCount: 2,
      completedWithoutSupport: false,
    })

    expect(assisted.needsCoachFollowup).toBe(true)
    expect(assisted.proficiencyStatus).toBe('coach_assisted')

    expect(() =>
      buildPlaybookFeedbackPayload({
        sopId: 'SOP-WRONG-ID',
        sopVersion: '1.0.0',
        role: 'officer',
        workflowStepCode: 'weighing.leaf_receipt',
        htxProfileId: 'htx-tc-01',
        completionSeconds: 100,
        errorCount: 0,
        completedWithoutSupport: true,
      }),
    ).toThrow(PlaybookSopNotFoundError)
  })
})
