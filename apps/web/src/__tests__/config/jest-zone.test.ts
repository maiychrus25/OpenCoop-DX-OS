/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

describe('jest time zone', () => {
  it('runs at UTC so zone-dependent code cannot pass by luck of the machine zone', () => {
    expect(new Date().getTimezoneOffset()).toBe(0)
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('UTC')
  })
})
