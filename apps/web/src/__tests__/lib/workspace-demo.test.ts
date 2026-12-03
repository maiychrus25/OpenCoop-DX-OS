// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isWorkspaceDemoEnabled } from '@/lib/workspace-demo'

const setEnv = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

describe('isWorkspaceDemoEnabled', () => {
  const saved = { demo: process.env.DXOS_WORKSPACE_DEMO, deployment: process.env.DXOS_DEPLOYMENT }

  afterEach(() => {
    setEnv('DXOS_WORKSPACE_DEMO', saved.demo)
    setEnv('DXOS_DEPLOYMENT', saved.deployment)
  })

  // Truth table: the flag must be on AND the deployment exactly dev or demo.
  const deployments: Array<[string, string | undefined, boolean]> = [
    ['missing', undefined, false],
    ['empty', '', false],
    ['production', 'production', false],
    ['staging', 'staging', false],
    ['demo', 'demo', true],
    ['dev', 'dev', true],
  ]
  const flags: Array<[string, string | undefined, boolean]> = [
    ['unset', undefined, false],
    ['0', '0', false],
    ['yes', 'yes', false],
    ['1', '1', true],
    ['true', 'true', true],
  ]

  for (const [flagName, flagValue, flagOn] of flags) {
    for (const [deployName, deployValue, deployOk] of deployments) {
      const expected = flagOn && deployOk
      it(`flag ${flagName} with deployment ${deployName} is ${expected ? 'on' : 'off'}`, () => {
        setEnv('DXOS_WORKSPACE_DEMO', flagValue)
        setEnv('DXOS_DEPLOYMENT', deployValue)
        expect(isWorkspaceDemoEnabled()).toBe(expected)
      })
    }
  }

  it('accepts 1 and true in any letter case with surrounding spaces, and nothing else', () => {
    setEnv('DXOS_DEPLOYMENT', 'dev')
    setEnv('DXOS_WORKSPACE_DEMO', ' TRUE ')
    expect(isWorkspaceDemoEnabled()).toBe(true)
    setEnv('DXOS_WORKSPACE_DEMO', 'on')
    expect(isWorkspaceDemoEnabled()).toBe(false)
  })

  it('requires the deployment value exactly: a padded or differently cased marker stays off', () => {
    setEnv('DXOS_WORKSPACE_DEMO', '1')
    setEnv('DXOS_DEPLOYMENT', ' Production ')
    expect(isWorkspaceDemoEnabled()).toBe(false)
    setEnv('DXOS_DEPLOYMENT', 'DEV')
    expect(isWorkspaceDemoEnabled()).toBe(false)
  })

  it('reads the variables at call time, so a new value needs no rebuild', () => {
    setEnv('DXOS_DEPLOYMENT', 'dev')
    setEnv('DXOS_WORKSPACE_DEMO', undefined)
    expect(isWorkspaceDemoEnabled()).toBe(false)
    setEnv('DXOS_WORKSPACE_DEMO', '1')
    expect(isWorkspaceDemoEnabled()).toBe(true)
  })
})
