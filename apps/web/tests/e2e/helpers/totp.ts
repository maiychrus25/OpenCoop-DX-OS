// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

// One-time codes for the e2e logins of the OTP-protected roles (manager, accountant, platform_admin; W3-24).
// RFC 6238 over HMAC-SHA1, 6 digits, 30 s: the otpPolicy of the realm. Node's crypto is enough, so no dependency is added.
import { createHmac } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

/** The code for `key` (the raw secret bytes) at `at` (ms). */
export function totpCode(key: Buffer, at = Date.now()): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)))
  const mac = createHmac('sha1', key).update(counter).digest()
  const offset = mac[mac.length - 1] & 0x0f
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

/** RFC 4648 base32, as Keycloak shows a secret on its "configure authenticator" page (spaces allowed). */
export function base32Decode(text: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0
  let value = 0
  const bytes: number[] = []
  for (const char of text.replace(/[\s=]/g, '').toUpperCase()) {
    const index = alphabet.indexOf(char)
    if (index < 0) throw new Error('not a base32 secret')
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes)
}

/**
 * The fixed TOTP key of the dev realm's money-role accounts (and of the smoke_ accounts the smoke scripts create with the same
 * value). It is a test fixture that lives in docker/keycloak/realm-agrimarket.json only; the production realm has none.
 */
export function devOtpKey(): Buffer {
  const file = path.resolve(process.cwd(), '../../docker/keycloak/realm-agrimarket.json')
  const realm = JSON.parse(fs.readFileSync(file, 'utf-8')) as { users: { username: string; credentials: { type: string; secretData?: string }[] }[] }
  const otp = realm.users.find((user) => user.username === 'manager_tc')?.credentials.find((credential) => credential.type === 'otp')
  if (!otp?.secretData) throw new Error('the dev realm has no OTP fixture for manager_tc')
  return Buffer.from((JSON.parse(otp.secretData) as { value: string }).value, 'utf-8')
}
