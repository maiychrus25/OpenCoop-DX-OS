// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { base32Decode, totpCode } from '../../tests/e2e/helpers/totp'

describe('e2e totp helper', () => {
  it('matches the RFC 6238 SHA-1 vector', () => {
    expect(totpCode(Buffer.from('12345678901234567890'), 59_000)).toBe('287082')
  })

  it('decodes base32 with spaces and padding', () => {
    expect(base32Decode('GEZD GNBV GY3T QOJQ====').toString()).toBe('1234567890')
  })

  it('rejects a character outside the alphabet instead of skipping it', () => {
    expect(() => base32Decode('GEZD-GNBV')).toThrow('not a base32 secret')
    expect(() => base32Decode('GEZ1GNBV')).toThrow('not a base32 secret')
  })
})
