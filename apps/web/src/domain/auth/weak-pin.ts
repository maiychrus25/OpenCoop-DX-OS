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

// Whole passwords and cores (the letters left once leading and trailing digits and symbols are cut off: "Password123" is "password").
const COMMON_PASSWORDS = new Set([
  'password', 'matkhau', 'admin', 'administrator', 'qwerty', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm',
  'letmein', 'welcome', 'iloveyou', 'opentea', 'dxos', 'hoptacxa', 'nongdan', 'vietnam',
  '1q2w3e4r5t', '1q2w3e4r', '1qaz2wsx', '1qaz2wsx3edc', 'qazwsxedc', 'zaq12wsx', '1234567890', '0123456789',
]);
const LEET: Record<string, string> = { '@': 'a', '0': 'o', '1': 'i', '3': 'e', '$': 's', '5': 's' };
const leet = (value: string) => Array.from(value, (c) => LEET[c] ?? c).join('');
const trimEnds = (value: string) => value.replace(/^[^a-z\u00e0-\u1ef9]+|[^a-z\u00e0-\u1ef9]+$/g, '');
// One to four letters next to digits and nothing else ("abcd123456", "123456789a"): a digit run, weak whatever the letters are.
const DIGITS_AND_FEW_LETTERS = /^[0-9]*[a-z\u00e0-\u1ef9]{1,4}[0-9]*$/;

/**
 * Why a staff password (any account with a role other than farmer) is refused, as Vietnamese copy for the form, or null when it is fine.
 * `username` is the login name (the phone): a password equal to it, or one character away from it, is refused.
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
  const allDigits = /^[0-9]+$/.test(lower);
  // The list is checked on the plain and the de-obfuscated form, cut at the ends before and after the substitution (so "P@ssw0rd123" is "password").
  const forms = [lower, trimEnds(lower), leet(trimEnds(lower)), trimEnds(leet(lower))];
  const common = forms.some((form) => COMMON_PASSWORDS.has(form));
  const shortCore = DIGITS_AND_FEW_LETTERS.test(lower);
  const matchesUsername = (pwLower: string, rawUsername?: string): boolean => {
  const user = rawUsername?.trim().toLowerCase();
  if (!user) return false;
  if (user.length === pwLower.length && Array.from(pwLower).filter((c, i) => c !== user[i]).length <= 1) return true;
  if (user.length >= 4 && pwLower.includes(user)) return true;
  const digits = user.replace(/\D/g, '');
  if (digits.length >= 6 && pwLower.includes(digits)) return true;
  // Normalize Vietnamese phone forms (09... vs +849... / 849...) so "<phone>!" is always caught.
  const national = digits.startsWith('84') && digits.length >= 10 ? digits.slice(2) : digits.startsWith('0') && digits.length >= 9 ? digits.slice(1) : '';
  return national.length >= 8 && pwLower.includes(national);
};
  return allDigits || allEqual || run(1) || run(-1) || repeated || common || shortCore || matchesUsername(lower, username) ? 'Mật khẩu quá dễ đoán, hãy chọn mật khẩu khác' : null;
}
