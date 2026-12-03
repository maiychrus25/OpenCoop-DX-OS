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
