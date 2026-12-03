/** @jest-environment node */
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 OpenTea Developers

import { MinioDocumentAdapter } from '@/infrastructure/storage/minio-document.adapter'

const presignedGetObject = jest.fn().mockResolvedValue('https://files.example/signed')
jest.mock('minio', () => ({
  Client: jest.fn(() => ({ bucketExists: jest.fn().mockResolvedValue(true), presignedGetObject })),
}))

beforeEach(() => presignedGetObject.mockClear())

test('a download URL lives 900 seconds unless the caller asks for another lifetime', async () => {
  await new MinioDocumentAdapter().generateDownloadUrl('para/TC/Projects/a.pdf')
  expect(presignedGetObject).toHaveBeenCalledWith('agrimarket-private', 'para/TC/Projects/a.pdf', 900, {})
})

test('an explicit lifetime still wins (the certificate file route asks for 3600)', async () => {
  await new MinioDocumentAdapter().generateDownloadUrl('para/TC/Certificates/a.pdf', false, 3600)
  expect(presignedGetObject).toHaveBeenCalledWith('agrimarket-private', 'para/TC/Certificates/a.pdf', 3600, {})
})

test('a forced download names the file without its uuid, and an old key keeps its name', async () => {
  const uuid = '0b0e8f8e-2f4a-4c1e-9d3b-6a1f2e3d4c5b'
  await new MinioDocumentAdapter().generateDownloadUrl(`para/TC/Projects/${uuid}-a.pdf`, true)
  expect(presignedGetObject.mock.calls[0][3]).toEqual({ 'response-content-disposition': 'attachment; filename="a.pdf"' })
  await new MinioDocumentAdapter().generateDownloadUrl('para/TC/Projects/old.pdf', true)
  expect(presignedGetObject.mock.calls[1][3]).toEqual({ 'response-content-disposition': 'attachment; filename="old.pdf"' })
})
