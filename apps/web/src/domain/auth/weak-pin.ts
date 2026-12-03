// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

/**
 * A 6-digit PIN that is easy to guess: all digits equal, a run of consecutive
 * digits (ascending or descending, no wrap-around), or one 2-digit pair repeated.
 */
// Input must already be 6 digits: callers validate the format first.
export function isWeakPin(pin: string): boolean {
  const digits = pin.split('').map(Number);
  const allEqual = digits.every((d) => d === digits[0]);
  const ascending = digits.every((d, i) => i === 0 || d === digits[i - 1] + 1);
  const descending = digits.every((d, i) => i === 0 || d === digits[i - 1] - 1);
  const repeatedPair = pin.slice(0, 2).repeat(3) === pin;
  return allEqual || ascending || descending || repeatedPair;
}

export const STAFF_PASSWORD_MIN_LENGTH = 10;

// Whole passwords, and bases once trailing digits and symbols are cut off ("Password123" is "password").
const COMMON_PASSWORDS = new Set([
  'password', 'passw0rd', 'matkhau', 'admin', 'administrator', 'qwerty', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm',
  'letmein', 'welcome', 'iloveyou', 'abc', 'opentea', 'dxos', 'hoptacxa', 'nongdan', 'vietnam', '1q2w3e4r5t', '1234567890', '0123456789',
]);

/**
 * Why a staff password (any account with a role other than farmer) is refused, as Vietnamese copy for the form, or null when it is fine.
 * `username` is the login name (the phone): a password equal to it is refused, as the realm's `notUsername` does.
 * Farmers keep the 6-digit PIN rule (isWeakPin); this is the single staff rule for members/invite and platform/htx.
 */
export function staffPasswordProblem(password: string, username?: string): string | null {
  if (password.length < STAFF_PASSWORD_MIN_LENGTH) return `Mật khẩu nhân viên phải có ít nhất ${STAFF_PASSWORD_MIN_LENGTH} ký tự`;
  const lower = password.toLowerCase();
  const codes = Array.from(lower, (c) => c.charCodeAt(0));
  const allEqual = codes.every((c) => c === codes[0]);
  const run = (step: number) => codes.every((c, i) => i === 0 || c === codes[i - 1] + step);
  // A short unit repeated to fill the whole password ("abababab", "123123123123").
  const repeated = [2, 3, 4, 5].some((n) => lower.length % n === 0 && lower.slice(0, n).repeat(lower.length / n) === lower);
  const base = lower.replace(/[0-9!@#$%^&*._-]+$/, '');
  const common = COMMON_PASSWORDS.has(lower) || COMMON_PASSWORDS.has(base);
  const sameAsUsername = !!username && lower === username.toLowerCase();
  return allEqual || run(1) || run(-1) || repeated || common || sameAsUsername ? 'Mật khẩu quá dễ đoán, hãy chọn mật khẩu khác' : null;
}
