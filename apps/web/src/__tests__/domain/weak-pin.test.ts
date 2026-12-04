// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { isWeakPin, staffPasswordProblem, STAFF_PASSWORD_MIN_LENGTH } from '@/domain/auth/weak-pin';

describe('isWeakPin', () => {
  test.each(['000000', '111111', '999999', '123456', '654321', '012345', '121212', '909090', '456789', '987654', '543210'])(
    'refuses %s',
    (pin) => {
      expect(isWeakPin(pin)).toBe(true);
    }
  );

  test.each(['482915', '903817', '890123', '135790'])('accepts %s', (pin) => {
    expect(isWeakPin(pin)).toBe(false);
  });
});

describe('staffPasswordProblem', () => {
  const TOO_SHORT = 'Mật khẩu nhân viên phải có ít nhất 10 ký tự';
  const WEAK = 'Mật khẩu quá dễ đoán, hãy chọn mật khẩu khác';

  test('the minimum is 10 characters: 9 is refused, 10 is accepted', () => {
    expect(STAFF_PASSWORD_MIN_LENGTH).toBe(10);
    expect(staffPasswordProblem('Kx7!mQ2pZ')).toBe(TOO_SHORT);
    expect(staffPasswordProblem('Kx7!mQ2pZ4')).toBeNull();
  });

  test.each(['123456', 'aaaaaa', ''])('a short value %p is refused as too short', (value) => {
    expect(staffPasswordProblem(value)).toBe(TOO_SHORT);
  });

  test.each([
    '0000000000', 'aaaaaaaaaa', '1234567890', '0123456789', '9876543210', 'abcdefghij', 'abababababab', '123123123123',
    '12345678910', '0987654321', '123456789a', 'Aa123456789', 'abcd123456', '1qaz2wsx3edc', '11111111112', 'P@ssw0rd123', '0912345679', 'abc12345678', 'tra12345678',
    'password', 'Password123', 'PASSWORD1234', 'matkhau12345', 'admin123456', 'qwertyuiop', '1q2w3e4r5t', 'opentea2026!',
  ])('refuses the weak password %s', (value) => {
    expect(staffPasswordProblem(value)).toBe(value.length < 10 ? TOO_SHORT : WEAK);
  });

  test('refuses the phone number used as the password or with added symbols/affixes', () => {
    expect(staffPasswordProblem('0912345678', '0912345678')).toBe(WEAK);
    expect(staffPasswordProblem('0912345679', '0912345678')).toBe(WEAK);
    expect(staffPasswordProblem('0912345678', '0900000000')).toBe(WEAK);
    expect(staffPasswordProblem('0912345678!', '0912345678')).toBe(WEAK);
    expect(staffPasswordProblem('!0912345678', '0912345678')).toBe(WEAK);
    expect(staffPasswordProblem('0912345678@#', '0912345678')).toBe(WEAK);
    expect(staffPasswordProblem('Abc0912345678', '0912345678')).toBe(WEAK);
    expect(staffPasswordProblem('+84912345678!', '0912345678')).toBe(WEAK);
    expect(staffPasswordProblem('84912345678!', '0912345678')).toBe(WEAK);
    expect(staffPasswordProblem('0912345678!', '+84912345678')).toBe(WEAK);
    expect(staffPasswordProblem('manager_tc!', 'manager_tc')).toBe(WEAK);
  });

  test.each(['Kx7!mQ2pZ4', 'tra-xanh-Tan-Cuong-9', '4f8a1c9e0b7d2a63e5f1', 'Gio vang 2026 mua he', 'Xanh-Tra-2026-Mua!', 'Chè Tân Cương 2026', '93!xQ#7720', '8#2kP9$41!', 'zx#1029384756', 'Đồi chè 2026', 'Tra2026!Xanh', 'ab-93847261-cd'])('accepts %s', (value) => {
    expect(staffPasswordProblem(value, '0912345678')).toBeNull();
  });

  test('the farmer PIN rule is unchanged by the staff rule', () => {
    expect(isWeakPin('482915')).toBe(false);
    expect(isWeakPin('123456')).toBe(true);
  });
});
