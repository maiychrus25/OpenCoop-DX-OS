// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isWorkspaceEntitySearchEnabled } from '@/lib/workspace-demo'

describe('isWorkspaceEntitySearchEnabled', () => {
  const saved = process.env.DXOS_WORKSPACE_ENTITY_SEARCH

  afterEach(() => {
    if (saved === undefined) delete process.env.DXOS_WORKSPACE_ENTITY_SEARCH
    else process.env.DXOS_WORKSPACE_ENTITY_SEARCH = saved
  })

  test.each([undefined, '', '0', 'no', 'yes', 'on', 'false'])('off for %p', (value) => {
    if (value === undefined) delete process.env.DXOS_WORKSPACE_ENTITY_SEARCH
    else process.env.DXOS_WORKSPACE_ENTITY_SEARCH = value
    expect(isWorkspaceEntitySearchEnabled()).toBe(false)
  })

  test.each(['1', 'true', ' TRUE ', ' 1 '])('on for %p', (value) => {
    process.env.DXOS_WORKSPACE_ENTITY_SEARCH = value
    expect(isWorkspaceEntitySearchEnabled()).toBe(true)
  })
})
