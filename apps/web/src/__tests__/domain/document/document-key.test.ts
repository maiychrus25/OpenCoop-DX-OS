// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { documentDisplayName } from '@/domain/document/document-key'
import { levelOf } from '@/domain/document/document-classification'

const UUID = '0b0e8f8e-2f4a-4c1e-9d3b-6a1f2e3d4c5b'

test('a stored key drops its leading uuid from the display name', () => {
  expect(documentDisplayName(`${UUID}-report.pdf`)).toBe('report.pdf')
})
test('a key stored before the uuid was added keeps its name', () => {
  expect(documentDisplayName('report.pdf')).toBe('report.pdf')
  expect(documentDisplayName('.folder')).toBe('.folder')
})
test('only a full leading uuid and something after it is dropped', () => {
  expect(documentDisplayName('0b0e8f8e-2f4a-report.pdf')).toBe('0b0e8f8e-2f4a-report.pdf')
  expect(documentDisplayName(`${UUID}-`)).toBe(`${UUID}-`)
  expect(documentDisplayName(`x-${UUID}-a.pdf`)).toBe(`x-${UUID}-a.pdf`)
})

test('only the certificates prefix defaults to PUBLIC and explicit labels override it', () => {
  expect(levelOf('Certificates/report.pdf')).toBe('PUBLIC')
  expect(levelOf('para/TC/Certificates/report.pdf')).toBe('PUBLIC')
  expect(levelOf('para/TC/Certificates/report.pdf', 'SECRET')).toBe('SECRET')
  expect(levelOf('para/TC/Areas/Certificates/report.pdf')).toBe('CONFIDENTIAL')
  expect(levelOf('para/TC/Projects/report.pdf', null)).toBe('CONFIDENTIAL')
})
