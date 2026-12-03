// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isWorkspaceDemoEnabled } from '@/lib/workspace-demo'

describe('isWorkspaceDemoEnabled', () => {
  const saved = { demo: process.env.DXOS_WORKSPACE_DEMO, deployment: process.env.DXOS_DEPLOYMENT }

  afterEach(() => {
    if (saved.demo === undefined) delete process.env.DXOS_WORKSPACE_DEMO
    else process.env.DXOS_WORKSPACE_DEMO = saved.demo
    if (saved.deployment === undefined) delete process.env.DXOS_DEPLOYMENT
    else process.env.DXOS_DEPLOYMENT = saved.deployment
  })

  it('is off when the flag is unset or empty', () => {
    delete process.env.DXOS_WORKSPACE_DEMO
    expect(isWorkspaceDemoEnabled()).toBe(false)
    process.env.DXOS_WORKSPACE_DEMO = ''
    expect(isWorkspaceDemoEnabled()).toBe(false)
  })

  it('is on for 1 and true, in any letter case, and off for other values', () => {
    process.env.DXOS_WORKSPACE_DEMO = '1'
    expect(isWorkspaceDemoEnabled()).toBe(true)
    process.env.DXOS_WORKSPACE_DEMO = ' TRUE '
    expect(isWorkspaceDemoEnabled()).toBe(true)
    process.env.DXOS_WORKSPACE_DEMO = '0'
    expect(isWorkspaceDemoEnabled()).toBe(false)
    process.env.DXOS_WORKSPACE_DEMO = 'yes'
    expect(isWorkspaceDemoEnabled()).toBe(false)
  })

  it('reads the flag at call time, so a new value needs no rebuild', () => {
    delete process.env.DXOS_WORKSPACE_DEMO
    expect(isWorkspaceDemoEnabled()).toBe(false)
    process.env.DXOS_WORKSPACE_DEMO = '1'
    expect(isWorkspaceDemoEnabled()).toBe(true)
  })

  it('has no effect on a production deployment, even when the flag is set', () => {
    process.env.DXOS_WORKSPACE_DEMO = '1'
    process.env.DXOS_DEPLOYMENT = 'production'
    expect(isWorkspaceDemoEnabled()).toBe(false)
    process.env.DXOS_DEPLOYMENT = ' Production '
    expect(isWorkspaceDemoEnabled()).toBe(false)
  })

  it('stays on for a demo deployment and for an unmarked development stack', () => {
    process.env.DXOS_WORKSPACE_DEMO = '1'
    process.env.DXOS_DEPLOYMENT = 'demo'
    expect(isWorkspaceDemoEnabled()).toBe(true)
    delete process.env.DXOS_DEPLOYMENT
    expect(isWorkspaceDemoEnabled()).toBe(true)
  })
})
